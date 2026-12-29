
import * as React from 'react';
import { User, AppMode, UserRole, SubscriptionPlan } from '../types';
import { useQuery, useMutation, useAction, useConvex } from "convex/react";
import { api } from "../../convex/_generated/api";
import { setSentryUser, clearSentryUser } from '../utils/sentry';
import { identifyUser, resetUser as resetAnalyticsUser, initPostHog, markAnalyticsAuthenticated, clearAnalyticsAuthenticated } from '../utils/analytics';
// D15 minimal usage telemetry (doc 04 §10): binds the module-open tracker
// to the signed-in staff session (same identity/bearer every query uses).
import { configureUsageTelemetry, clearUsageTelemetry } from '../utils/usageTelemetry';
import { configureClientErrorTelemetry, clearClientErrorTelemetry } from '../utils/clientErrorTelemetry';
import { removeAllBeforeUnloadGuards } from '../utils/tabNavigation';
import { setInMemoryApiKey, peekInMemoryApiKey, inMemoryKeyRecentlyExplicit } from '../utils/aiUtils';
import { bootGraceMs, buildOfflineFallbackUser, readCachedUserRecord } from '../utils/offlineBoot';
import { purgeAllLocalData } from '../services/offline/localDatabase';
import { getActiveAppProduct, productLandingPath } from '../utils/appProductSignal';
import { isStandaloneDisplay } from '../utils/pwaInstall';
// 2026-12-21 resource round: ONE Convex URL resolver — the session-revocation
// beacon must never fall back to a hardcoded production deployment.
import { convexUrlFromEnv } from '../utils/convexEnv';
// 2026-12-21 owner brief (Phase 5): sign-in/sign-up failures are SANITISED —
// raw backend text (e.g. Convex's free-plan/billing message while the
// deployment is disabled) never reaches the login form. Users get safe copy
// plus a stable diagnostic code; the raw detail stays in console.error.
// Registry: docs/ERROR_CODES.md.
import { sanitiseBackendError } from '../utils/backendErrors';
// UNIFIED PASS (2026-12-15): scope-aware auth storage keys — an installed
// PWA window gets ':pwa'-suffixed keys, browser tabs ':web', so signing out
// in one never wipes the other's session. Importing the module also runs
// the one-time unscoped→scoped migration for existing sessions.
import {
    scopedAuthKey,
    bearerStorageKey,
    portalTypeStorageKey,
    cachedUserStorageKey,
    sessionLockStorageKey,
} from '../utils/authStorage';

const LOCAL_STORAGE_USER_KEY = scopedAuthKey('practicepro_user_session');
const PORTAL_SESSION_KEY = scopedAuthKey('practicepro_portal_session');
// R13: bearer session token issued by the login gateway (verifyLogin →
// convex/sessions.createSession). Stored client-side; verified
// server-side by SHA-256 hash. Round 15's call-site sweep will send it on
// every Convex call so resolveCaller can trust possession instead of the
// spoofable caller-supplied email.
const BEARER_KEY = bearerStorageKey();
// The portal-type marker rides the same scope (its reads/writes are all
// through this constant — no literal drift).
const PORTAL_TYPE_KEY = portalTypeStorageKey();

// Helper to determine if we're on a portal route
// Checks both sessionStorage (same-tab) and localStorage (cross-tab/persistent)
const isPortalRoute = () => {
    try {
        return window.location.pathname.startsWith('/portal/') ||
               sessionStorage.getItem(PORTAL_TYPE_KEY) !== null ||
               localStorage.getItem(PORTAL_TYPE_KEY) !== null;
    } catch {
        return false;
    }
};

export interface AuthContextType {
    isAuthenticated: boolean;
    currentUser: User | null;
    appMode: AppMode;
    isAccountRevoked: boolean;
    /** R13: server-issued bearer token for the current login (null = legacy email session). */
    bearerToken: string | null;
    login: (email: string, password?: string, mfaCode?: string, rememberMe?: boolean, portalType?: 'tenant' | 'client') => Promise<{ success: boolean, message?: string, isLocked?: boolean, isRevoked?: boolean, requiresMfa?: boolean, mfaType?: string, portalRedirect?: string }>;
    signup: (firmName: string, fullName: string, email: string, password?: string, mode?: AppMode, inviteCode?: string, plan?: SubscriptionPlan, product?: 'legal' | 'property' | 'unified' | 'sentry' | 'shortlet') => Promise<{ success: boolean, message?: string, requiresConfirmation?: boolean, debugCode?: string, code?: string }>;
    verifyEmail: (email: string, code: string, password?: string) => Promise<{ success: boolean, message?: string }>;
    resendConfirmation: (email: string) => Promise<{ success: boolean, message?: string }>;
    logout: () => Promise<void>;
    updateCurrentUser: (data: Partial<User>) => void;
    markOnboardingComplete: (firmId: string) => void;
    isLoadingSession: boolean;
    refreshUser: () => Promise<void>;
    loginAsDemoUser: (email?: string) => Promise<{ success: boolean; message?: string }>;
    deleteAccount: () => Promise<{ success: boolean, message?: string }>;
    leaveFirm: (firmId: string) => Promise<{ success: boolean, message?: string }>;
    deleteFirm: (firmId: string) => Promise<{ success: boolean, message?: string }>;
    switchFirm: (firmId: string) => Promise<void>;
    loginAsUser: (user: User) => void;
    originalUser: User | null;
    isImpersonating: boolean;
    revertToOriginalUser: () => void;
}

export const AuthContext = React.createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
    const context = React.useContext(AuthContext);
    if (!context) throw new Error('useAuth must be used within an AuthProvider');
    return context;
};


const getInitialToken = () => {
    try {
        // B1 SHIP-BLOCKER FIX: Server-verified impersonation tokens.
        // OLD (insecure): ?impersonate=email — anyone could impersonate anyone.
        // NEW (secure): ?impersonateToken=xxx — founder calls createImpersonationToken
        // (server-verified), gets an opaque token, appends to URL. We read it
        // synchronously here, store it, and the AuthProvider effect verifies it
        // asynchronously via verifyImpersonationToken. If verification fails, the
        // session is cleared.
        try {
            const urlParams = new URLSearchParams(window.location.search);
            const impersonateToken = urlParams.get('impersonateToken');
            if (impersonateToken) {
                // Store the token for async verification by the AuthProvider effect.
                // Don't set the session yet — wait for server verification.
                try { sessionStorage.setItem(scopedAuthKey('practicepro_pending_impersonate_token'), impersonateToken); } catch {}
                // Clean the URL immediately (before App.tsx reads it)
                urlParams.delete('impersonateToken');
                const newUrl = window.location.pathname + (urlParams.toString() ? '?' + urlParams.toString() : '') + window.location.hash;
                window.history.replaceState({}, '', newUrl);
                // Return null — session will be set after async verification.
                return null;
            }

            // R16 Phase B: the legacy ?impersonate=email URL param was REMOVED.
            // It seeded the client session with a caller-chosen email — a
            // client-side identity spoof (post-cutover it could no longer read
            // any data without a bearer, but the app shell still rendered as
            // the victim and old audit links depended on it). Impersonation now
            // goes exclusively through the server-verified impersonateToken
            // flow above (admin-guarded, audited, session-minting).
            const legacyImpersonateEmail = urlParams.get('impersonate');
            if (legacyImpersonateEmail) {
                console.warn('[Auth] REJECTED: the ?impersonate=email URL param no longer logs anyone in. Use ?impersonateToken=xxx (issued via createImpersonationToken).');
                // Clean the inert param from the URL so stale deep links
                // don't leave confusing state behind.
                urlParams.delete('impersonate');
                const newUrl = window.location.pathname + (urlParams.toString() ? '?' + urlParams.toString() : '') + window.location.hash;
                window.history.replaceState({}, '', newUrl);
                // Fall through to the normal session check — no identity is seeded.
            }
        } catch { /* URL parsing failed — fall through to normal session check */ }

        // If on a portal route, prioritize portal session
        if (isPortalRoute()) {
            const portalSession = sessionStorage.getItem(PORTAL_SESSION_KEY) || localStorage.getItem(PORTAL_SESSION_KEY);
            if (portalSession) {
                const session = JSON.parse(portalSession);
                if (session && session.token) return session.token.toLowerCase();
            }
        }

        // Check app session
        const sessionStored = sessionStorage.getItem(LOCAL_STORAGE_USER_KEY);
        if (sessionStored) {
            const session = JSON.parse(sessionStored);
            if (session && session.token) return session.token.toLowerCase();
        }
        const localStored = localStorage.getItem(LOCAL_STORAGE_USER_KEY);
        if (localStored) {
            const session = JSON.parse(localStored);
            if (session && session.token) return session.token.toLowerCase();
        }

        // Fallback: check portal session even if not on portal route
        // (handles the case where isPortalRoute() returns false on initial load)
        const portalSession = sessionStorage.getItem(PORTAL_SESSION_KEY) || localStorage.getItem(PORTAL_SESSION_KEY);
        if (portalSession) {
            const session = JSON.parse(portalSession);
            if (session && session.token) return session.token.toLowerCase();
        }
    } catch (e) {
        console.error("Failed to parse session");
    }
    return null;
};

export const AuthProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const convex = useConvex();
    const [sessionToken, setSessionToken] = React.useState<string | null>(getInitialToken);
    // R13: bearer token from the login gateway. Survives refresh via storage
    // (session + localStorage when rememberMe) so it's available for logout
    // revocation and the Round 15 call-site sweep.
    const [bearerToken, setBearerToken] = React.useState<string | null>(() => {
        try {
            return sessionStorage.getItem(BEARER_KEY) || localStorage.getItem(BEARER_KEY);
        } catch { return null; }
    });
    const [isStorageLoaded, setIsStorageLoaded] = React.useState(true);

    // B1 SHIP-BLOCKER FIX: Async verification of server-issued impersonation tokens.
    // When getInitialToken() finds ?impersonateToken=xxx in the URL, it stores the
    // token in sessionStorage and returns null (no session yet). This effect runs
    // once on mount, verifies the token server-side, and sets the session if valid.
    // If verification fails (expired, used, not found), the pending token is cleared
    // and the user sees the landing page.
    const [impersonateTokenPending, setImpersonateTokenPending] = React.useState<boolean>(() => {
        try {
            return sessionStorage.getItem(scopedAuthKey('practicepro_pending_impersonate_token')) !== null;
        } catch {
            return false;
        }
    });

    React.useEffect(() => {
        if (!impersonateTokenPending) return;
        let cancelled = false;

        const verifyToken = async () => {
            try {
                const pendingToken = sessionStorage.getItem(scopedAuthKey('practicepro_pending_impersonate_token'));
                if (!pendingToken) {
                    setImpersonateTokenPending(false);
                    return;
                }

                // Call the server to verify the token and get the target email
                const result = await convex.mutation(api.impersonation.verifyImpersonationToken, {
                    token: pendingToken,
                });

                if (cancelled) return;

                if (result?.targetEmail) {
                    // Token verified — set the session
                    const token = result.targetEmail.toLowerCase().trim();
                    const sessionData = JSON.stringify({ token });
                    try { sessionStorage.setItem(LOCAL_STORAGE_USER_KEY, sessionData); } catch {}
                    try { localStorage.setItem(LOCAL_STORAGE_USER_KEY, sessionData); } catch {}
                    setSessionToken(token);
                }
            } catch (err: any) {
                console.error('[Auth] Impersonation token verification failed:', err.message);
                // Token invalid/expired/used — clear pending state, user sees landing page
            } finally {
                if (!cancelled) {
                    try { sessionStorage.removeItem(scopedAuthKey('practicepro_pending_impersonate_token')); } catch {}
                    setImpersonateTokenPending(false);
                }
            }
        };

        verifyToken();

        return () => { cancelled = true; };
    }, [convex, impersonateTokenPending]);

    // State to handle impersonation
    // RESTORE: On initial load, check if we were in the middle of an
    // impersonation session (page was refreshed). If so, restore the
    // originalSessionToken so revertToOriginalUser() works and the
    // auto-revert guard can fire if the impersonated user is not a portal user.
    const [originalSessionToken, setOriginalSessionToken] = React.useState<string | null>(() => {
        try {
            return sessionStorage.getItem(scopedAuthKey('practicepro_original_session')) || null;
        } catch {
            return null;
        }
    });

    // IMPERSONATION ROLE OVERRIDE
    // When an admin impersonates a portal user via loginAsUser(), the
    // expected role ('Tenant'/'Client') is stored here and takes precedence
    // over the target user's actual DB role in the `currentUser` memo.
    //
    // This is the critical fix for the "residents see admin dashboard" bug.
    // Previously, the currentUser memo always used userData.role (the actual
    // DB role). If the target's DB role had drifted to 'Admin' (data
    // corruption, legacy migration gap, invite sent to an existing admin
    // email), the admin would end up viewing the admin dashboard instead of
    // the TenantPortal — exactly what the user reported.
    //
    // The override is persisted to sessionStorage so it survives the route
    // change reload (App.tsx redirects impersonating admins from /settings
    // to /portal/tenant/<token>, which causes a full page reload).
    const [impersonationRoleOverride, setImpersonationRoleOverride] = React.useState<UserRole | null>(() => {
        try {
            const stored = sessionStorage.getItem(scopedAuthKey('practicepro_impersonation_role'));
            // Only restore if we're also restoring originalSessionToken —
            // otherwise the override is stale and should be ignored.
            if (stored && sessionStorage.getItem(scopedAuthKey('practicepro_original_session'))) {
                return stored as UserRole;
            }
            return null;
        } catch {
            return null;
        }
    });

    // Local overrides for UI responsiveness (e.g. defaultViewModes)
    const [localUserOverrides, setLocalUserOverrides] = React.useState<Partial<User> | null>(null);

    // Note: Founder impersonation via ?impersonate=email URL param is
    // handled synchronously in getInitialToken() above — no useEffect
    // needed. The token is set as the initial useState value, so the
    // getUser query fires immediately on mount without a landing page flash.

    const startSignupAction = useAction(api.myFunctions.startSignup);
    const verifyCodeMutation = useMutation(api.myFunctions.verifyCode);
    const deleteAccountMutation = useMutation(api.myFunctions.deleteAccount);
    const repairAccountMutation = useMutation(api.myFunctions.repairAccountConnection);
    const trackEventMutation = useMutation(api.analytics.trackEvent);
    const verifyLoginAction = useAction(api.myFunctions.verifyLogin);
    const revokeSessionMutation = useMutation(api.sessions.revokeSession);
    const startImpersonationSessionMutation = useMutation(api.myFunctions.startImpersonationSession);
    const endImpersonationSessionMutation = useMutation(api.myFunctions.endImpersonationSession);
    const leaveFirmMutation = useMutation(api.myFunctions.leaveFirm);
    const deleteFirmMutation = useMutation(api.myFunctions.deleteFirm);
    const repairAccountConnectionMutation = useMutation(api.myFunctions.repairAccountConnection);

    // Fetch user data based on the active session token (email).
    // PORTAL-FIRST, ALWAYS (2026-12-13 portal-isolation round):
    // preferPortalRole=true on EVERY session load — not only on /portal/*
    // routes. The old flag (isPortalRoute()) left a hole exactly where the
    // reported bug lived: a Resident's STALE APP session (stored before
    // the fix, or by the old main-login path) reloaded on a workspace URL
    // → getUser resolved the duplicate/first record (often the older
    // Admin twin) → the shell booted the internal workspace. With the flag
    // always on, getUser resolves the PORTAL record whenever one exists for
    // the email: currentUser.role becomes Tenant/Client, App.tsx's
    // portal-boundary guard hard-redirects to /portal/<type>, and the
    // workspace never renders. Clean staff accounts (no portal twin) are
    // unaffected — no portal record exists, so pool[0] (their own staff
    // record) is returned exactly as before.
    //
    // REQUIRES: npx convex deploy (Task 8 backend changes must be live).
    const userData = useQuery(
        api.myFunctions.getUser,
        sessionToken
            ? { tokenIdentifier: sessionToken, preferPortalRole: true }
            : "skip"
    );

    // Fetch original user data if impersonating.
    // The original admin session is NEVER a portal session.
    const originalUserData = useQuery(api.myFunctions.getUser, originalSessionToken ? { tokenIdentifier: originalSessionToken } : "skip");

    // 2. Storage is already loaded synchronously, but keep effect for any future side-effects
    React.useEffect(() => {
        setIsStorageLoaded(true);
    }, []);

    // ─── API Key Sync (server → localStorage) ──────────────────────────
    // B2 SHIP-BLOCKER FIX: Server API key is NO LONGER synced to localStorage.
    // Previously: localStorage.setItem('practicepro_custom_gemini_key', serverApiKey)
    // — any XSS could exfiltrate the key and bill the firm.
    // Now: the key stays in React state (in-memory only) and is exposed via
    // a module-level setter that aiUtils.getGeminiApiKey() reads. The key is
    // never written to localStorage, never appears in network requests from
    // the client (it's used directly in Gemini API calls), and is cleared
    // on logout.
    // (The serverApiKey query moved BELOW the session validity gate — see
    // R17/P0 block. It must not fire with an unvalidated bearer: a dead
    // token made it throw during render, the boundary replaced the
    // provider tree, and the validation verdict could never land.)

    // ─── R17/P0: session validity gate (death-loop fix, 2026-09-05) ──────
    // Strict identity (R16) rejects every guarded call without a VALID
    // bearer. Two client states used to render an authenticated shell with
    // a dead identity, so every query threw and the error boundary retried
    // forever (the splash ↔ "connection interrupted" death loop):
    //   (a) legacy email-only sessions — logins from before the R13 session
    //       system (no `practicepro_session_bearer` anywhere in storage);
    //   (b) bearers that expired/were revoked server-side (30-day TTL,
    //       10-session cap, revokeAllUserSessions).
    // The gate retires both to the login screen BEFORE the shell renders,
    // and stays live for the whole session: validateSessionToken is a
    // reactive query — when revokeSession patches the row mid-session, the
    // query re-runs, resolves null, and the effect signs the client out.
    const isDemoSession = sessionToken === 'demo@demo.invalid';
    const shouldValidateSession = !!sessionToken && !!bearerToken && !isDemoSession && !impersonateTokenPending;
    const sessionValidation = useQuery(
        api.sessions.validateSessionToken,
        shouldValidateSession ? { token: bearerToken as string } : "skip"
    );

    // Re-read the bearer straight from storage (NOT the boot-time state):
    // another tab may have logged in since this tab booted, and clearing
    // shared storage on a stale view would murder that tab's fresh session.
    const readStoredBearer = (): string | null => {
        try {
            return sessionStorage.getItem(BEARER_KEY) || localStorage.getItem(BEARER_KEY);
        } catch { return null; }
    };

    // (a) Legacy email-only session: no bearer exists, so strict-mode calls
    // can never succeed. Retire on boot. (Online only — while offline, the
    // read-only cached-user fallback keeps working; when connectivity
    // returns, the error boundary's auth handling catches it and offers a
    // clean sign-in.)
    React.useEffect(() => {
        if (!sessionToken || bearerToken || isDemoSession || impersonateTokenPending) return;
        // Cross-tab guard: a fresh login elsewhere would have stored a new
        // bearer — adopt it instead of retiring the session.
        const storedBearer = readStoredBearer();
        if (storedBearer) {
            setBearerToken(storedBearer);
            return;
        }
        if (typeof navigator !== 'undefined' && !navigator.onLine) return;
        console.warn('[Auth] Retiring legacy email-only session (no bearer token) — strict mode requires a verified session. Please sign in again.');
        try {
            sessionStorage.removeItem(LOCAL_STORAGE_USER_KEY);
            localStorage.removeItem(LOCAL_STORAGE_USER_KEY);
            sessionStorage.removeItem(PORTAL_SESSION_KEY);
            localStorage.removeItem(PORTAL_SESSION_KEY);
        } catch {}
        setSessionToken(null);
    }, [sessionToken, bearerToken, isDemoSession, impersonateTokenPending]);

    // (b) Bearer rejected by the server (invalid / expired / revoked):
    // undefined = still validating, object = valid — only a resolved null
    // means dead. Covers boot AND mid-session revocation. Cross-tab guard:
    // if storage now holds a DIFFERENT bearer, another tab re-logged-in —
    // adopt it instead of clearing.
    React.useEffect(() => {
        if (!shouldValidateSession || sessionValidation !== null) return;
        const storedBearer = readStoredBearer();
        if (storedBearer && storedBearer !== bearerToken) {
            setBearerToken(storedBearer);
            return;
        }
        console.warn('[Auth] Session token rejected by the server — retiring to the login screen.');
        try {
            sessionStorage.removeItem(BEARER_KEY);
            localStorage.removeItem(BEARER_KEY);
            sessionStorage.removeItem(LOCAL_STORAGE_USER_KEY);
            localStorage.removeItem(LOCAL_STORAGE_USER_KEY);
            sessionStorage.removeItem(PORTAL_SESSION_KEY);
            localStorage.removeItem(PORTAL_SESSION_KEY);
        } catch {}
        setBearerToken(null);
        setSessionToken(null);
    }, [sessionValidation, shouldValidateSession, bearerToken]);

    // ─── API Key Sync (server → localStorage) ──────────────────────
    // B2 SHIP-BLOCKER FIX: Server API key is NO LONGER synced to localStorage.
    // Previously: localStorage.setItem('practicepro_custom_gemini_key', serverApiKey)
    // — any XSS could exfiltrate the key and bill the firm.
    // Now: the key stays in React state (in-memory only) and is exposed via
    // a module-level setter that aiUtils.getGeminiApiKey() reads. The key is
    // never written to localStorage, never appears in network requests from
    // the client (it's used directly in Gemini API calls), and is cleared
    // on logout.
    //
    // R17/P0: gated on a VALIDATED bearer (sessionValidation truthy) — with
    // a dead token this must never fire, or it throws during render before
    // the gate can retire the session (the scenario-B smoke failure).
    const serverApiKey = useQuery(api.myFunctions.getUserApiKey,
        (bearerToken && sessionValidation) ? { tokenIdentifier: sessionToken ?? '', sessionToken: bearerToken ?? undefined } : "skip");

    React.useEffect(() => {
        if (serverApiKey && typeof serverApiKey === 'string' && serverApiKey.length > 0) {
            // STALE-EMISSION GUARD (2026-12-23): the reactive key query
            // re-emits on every Convex cache transition. In the seconds
            // after a Settings save, a re-emission can still carry the
            // PREVIOUS key — applying it would silently downgrade the
            // freshly-saved key and chat would keep using the OLD one
            // ("Settings says Key active, chat says API Key Required").
            // When the in-memory key was explicitly saved/cleared within
            // the settle window and the emission DIFFERS from it, skip:
            // the mutation's own re-emission (the saved value) lands
            // shortly and is applied normally. Identical emissions always
            // apply (harmless), and once the window expires hydration
            // behaves exactly as before.
            if (serverApiKey !== peekInMemoryApiKey() && inMemoryKeyRecentlyExplicit()) {
                return; // stale server emission — do not downgrade the explicit save
            }
            // Set the in-memory key — aiUtils.getGeminiApiKey() will read this.
            // Do NOT write to localStorage.
            setInMemoryApiKey(serverApiKey, 'hydration');
        } else if (!sessionToken) {
            // Session ended — clear the in-memory key.
            setInMemoryApiKey(null, 'clear');
        }
    }, [serverApiKey, sessionToken]);

    // ─── TASK 62: BOOT GRACE — offline engagement for "connected but dead" networks ───
    // navigator.onLine only reflects network INTERFACES, not reachability. On
    // an exhausted data plan or in a dead cell zone the Android WebView still
    // reports "online" while every Convex query hangs forever. Previously
    // that state ran the full 20s → retry → 15s safety chain below, WIPED the
    // session, and bounced the user to the login screen — the reported
    // "APKs do not open without internet". Now: if the server hasn't produced
    // user data within the boot grace AND we hold a cached user for this
    // session, engage offline mode (cached user + cached appState) and KEEP
    // the session intact. When connectivity returns, the real queries land
    // and seamlessly replace the cached views; if the bearer turns out to be
    // dead, the R17 validation retires it cleanly at that point.
    const [offlineCacheEngaged, setOfflineCacheEngaged] = React.useState(false);

    // A new session (login/logout/impersonation) resets the engagement.
    React.useEffect(() => {
        setOfflineCacheEngaged(false);
    }, [sessionToken]);

    // (The grace timer itself lives next to the safety-timeout state below,
    // because it consults hasTimedOut.)

    const currentUser: User | null = React.useMemo(() => {
        // DEMO MODE BYPASS — development builds only
        if (import.meta.env.DEV && sessionToken === 'demo@demo.invalid') {
            const demoProduct = sessionStorage.getItem('practicepro_demo_product') || 'vega';
            const isAtrium = demoProduct === 'atrium';
            return {
                id: 'demo_user_id',
                firmId: isAtrium ? 'atrium-demo-firm-id' : 'demo_firm_id',
                name: isAtrium ? 'David Atrium' : 'Demo User',
                email: 'demo@demo.invalid',
                role: UserRole.Admin,
                avatarUrl: isAtrium
                    ? 'https://ui-avatars.com/api/?name=David+Atrium&background=2563eb&color=fff'
                    : 'https://ui-avatars.com/api/?name=Demo+User&background=0D8ABC&color=fff',
                onboardingCompleted: true,
                showProTips: true,
                product: isAtrium ? 'atrium' : 'vega'
            };
        }

        const data = userData;

        if (!data) {
            // ─── OFFLINE FALLBACK ─────────────────────────────────────────
            // If the Convex query hasn't returned data (undefined), it could be
            // because we're offline. If we have a cached user in localStorage,
            // use that so the app doesn't show a blank screen.
            //
            // TASK 62: this fallback now ALSO engages when the boot grace
            // elapsed without server data (offlineCacheEngaged). The old
            // condition (`!navigator.onLine` only) never fired on
            // "connected but dead" networks — exhausted data plans, dead
            // cell zones — where the WebView still reports online while every
            // query hangs. That ran the full 20s → retry → 15s chain, WIPED
            // the session, and bounced the user to the login screen (the
            // "APK does not open without internet" report).
            //
            // SECURITY (unchanged): the cached role is NOT trusted for admin
            // access. buildOfflineFallbackUser demotes Admin/Founder → Lawyer
            // and flags the object isOfflineCache; the server re-asserts the
            // real role the moment connectivity returns, and the R17 session
            // validation still retires dead bearers on reconnect.
            if (sessionToken && (offlineCacheEngaged || (typeof navigator !== 'undefined' && !navigator.onLine))) {
                const cachedUser = buildOfflineFallbackUser(sessionToken);
                if (cachedUser) {
                    return cachedUser;
                }
            }
            return null;
        }

        if (!data.isVerified) return null;

        // Pending users: they joined a firm but haven't been approved yet.
        // Instead of returning null (which makes them look logged out and
        // bounces them to the landing page), return a user object with
        // role='Pending' so the app can show a "Waiting for approval" screen.
        if ((data as any).role === 'Pending') {
            const pendingUser: User = {
                id: (data as any)._id || (data as any).id || '',
                firmId: data.firmId || null,
                joinedFirmIds: data.joinedFirmIds || [],
                name: data.name || '',
                email: data.email || data.tokenIdentifier || '',
                role: UserRole.Pending,
                showProTips: false,
                onboardingCompleted: true,
                _id: (data as any)._id,
            } as User;
            return pendingUser;
        }

        const rawRole = (data as any).role;
        const effectiveRole: string | undefined = (originalSessionToken && impersonationRoleOverride)
            ? impersonationRoleOverride
            : rawRole;

        if (!effectiveRole || typeof effectiveRole !== 'string' || effectiveRole.trim() === '') {
            console.warn('[Auth] Rejecting user with missing/null role:', data.email);
            return null;
        }

        const combined = {
            id: data._id || data.id,
            firmId: data.firmId,
            name: data.name,
            email: data.email,
            role: effectiveRole as UserRole,
            avatarUrl: data.avatarUrl,
            onboardingCompleted: data.onboardingCompleted,
            showProTips: data.showProTips ?? true,
            defaultViewModes: data.defaultViewModes,
            product: data.product,
            barNumber: data.barNumber,
            notificationSettings: data.notificationSettings,
            accessibleMatterIds: data.accessibleMatterIds,
            isMfaEnabled: data.isMfaEnabled,
            portalPresenceHidden: data.portalPresenceHidden,
            portalAccessToken: (data as any).portalAccessToken,
            ...localUserOverrides
        };

        // ─── Cache user for offline use ──────────────────────────────────
        // Every time we successfully fetch the user from the backend, cache
        // it in localStorage. When the app loads offline, we'll use this
        // cached data instead of showing a blank screen.
        try {
            localStorage.setItem(cachedUserStorageKey(), JSON.stringify({
                token: sessionToken,
                user: combined,
                cachedAt: Date.now(),
            }));
        } catch {}

        return combined;
    }, [userData, sessionToken, localUserOverrides, impersonationRoleOverride, originalSessionToken, offlineCacheEngaged]);

    // Persist portal type to BOTH sessionStorage and localStorage so we can
    // redirect correctly on refresh/logout. localStorage ensures the portal type
    // survives tab closure and cross-tab navigation, fixing the session persistence
    // bug where portal users get kicked to the landing page on refresh.
    // This is a side-effect of currentUser changing, not part of the memo.
    React.useEffect(() => {
        if (currentUser) {
            if (currentUser.role === UserRole.Client) {
                sessionStorage.setItem(PORTAL_TYPE_KEY, 'client');
                localStorage.setItem(PORTAL_TYPE_KEY, 'client');
            } else if (currentUser.role === UserRole.Tenant) {
                sessionStorage.setItem(PORTAL_TYPE_KEY, 'tenant');
                localStorage.setItem(PORTAL_TYPE_KEY, 'tenant');
            } else {
                // Non-portal user (Admin, etc.) — clear any stale portal type flag
                // to prevent session conflicts (Bug 14)
                sessionStorage.removeItem(PORTAL_TYPE_KEY);
                localStorage.removeItem(PORTAL_TYPE_KEY);
            }
        }
    }, [currentUser?.role]);

    // Ensure portal users have an access token for token-based URLs.
    // This runs after login — the token is needed for building portal URLs
    // like /portal/tenant/{token}. Non-blocking; if it fails, the old
    // /portal/tenant URL still works.
    React.useEffect(() => {
        if (!currentUser) return;
        if (currentUser.role !== UserRole.Client && currentUser.role !== UserRole.Tenant) return;
        if ((currentUser as any).portalAccessToken) return; // Already has token

        // Use the Convex client directly to call the mutation (can't use hooks here)
        convex.mutation(api.portals.ensurePortalAccessToken, { email: currentUser.email || '', sessionToken: bearerToken ?? undefined })
            .then((token: string | null) => {
                if (token) {
                    // Update the local user object with the new token
                    setLocalUserOverrides(prev => ({ ...prev, portalAccessToken: token }));
                }
            })
            .catch(() => {
                // Non-critical — old URL format still works
            });
    }, [currentUser?.role, currentUser?.email, (currentUser as any)?.portalAccessToken]);

    const originalUser: User | null = React.useMemo(() => {
        if (!originalUserData) return null;
        // SECURITY: Same missing-role rejection as currentUser.
        // Previously this fell back to UserRole.Admin, which meant a malformed
        // original-user record would silently escalate to Admin on revert.
        const rawOrigRole = (originalUserData as any).role;
        if (!rawOrigRole || typeof rawOrigRole !== 'string' || rawOrigRole.trim() === '') {
            console.warn('[Auth] Rejecting originalUser with missing/null role:', originalUserData.email);
            return null;
        }
        return {
            id: originalUserData._id,
            firmId: originalUserData.firmId,
            name: originalUserData.name,
            email: originalUserData.email,
            role: rawOrigRole as UserRole,
            avatarUrl: originalUserData.avatarUrl,
            onboardingCompleted: originalUserData.onboardingCompleted,
            showProTips: originalUserData.showProTips ?? true,
        };
    }, [originalUserData]);

    // ── SECURITY: Auto-revert impersonation of revoked accounts ──
    // Narrower than the previous version: we ONLY auto-revert when the target
    // account is genuinely revoked (!isVerified or role === 'Pending').
    //
    // For other role mismatches (e.g. the target's DB role drifted to 'Admin'
    // due to data corruption), the impersonationRoleOverride in the currentUser
    // memo takes precedence — the admin sees the TenantPortal with the
    // expected role, instead of being silently reverted to their own admin
    // dashboard (which was the root cause of the "residents see admin
    // dashboard" bug reported by the user).
    //
    // The loginAsUser() security checks (admin-only caller, portal-user-only
    // target, cross-firm guard) still prevent privilege escalation at the
    // initiation point.
    const isImpersonating = !!originalSessionToken;
    React.useEffect(() => {
        if (!isImpersonating) return;
        if (!userData) return; // Still loading or user not found
        if (userData.isVerified && (userData as any).role !== 'Pending') return; // Account is fine

        console.warn(
            '[Auth] Impersonation auto-revert: target account is revoked or pending:',
            userData.email,
            { isVerified: userData.isVerified, role: (userData as any).role }
        );
        // Restore the original admin session
        setSessionToken(originalSessionToken);
        sessionStorage.setItem(
            LOCAL_STORAGE_USER_KEY,
            JSON.stringify({ token: originalSessionToken })
        );
        setOriginalSessionToken(null);
        sessionStorage.removeItem(scopedAuthKey('practicepro_original_session'));
        // Clear the role override too
        setImpersonationRoleOverride(null);
        sessionStorage.removeItem(scopedAuthKey('practicepro_impersonation_role'));
        // Surface a clear error to the admin via a window event that App.tsx
        // can listen for and display as a toast.
        try {
            window.dispatchEvent(
                new CustomEvent('practicepro:impersonation-rejected', {
                    detail: {
                        targetEmail: userData.email,
                        targetRole: (userData as any).role,
                        reason: 'Target account is revoked or pending.',
                    },
                })
            );
        } catch {
            // Event dispatch is best-effort
        }
    }, [isImpersonating, userData, originalSessionToken]);

    const login = async (email: string, password?: string, mfaCode?: string, rememberMe: boolean = true, portalType?: 'tenant' | 'client') => {
        const token = email.toLowerCase().trim();

        // Bypass check for demo user — DEV builds only
        if (import.meta.env.DEV && token === 'demo@demo.invalid') {
            setSessionToken(token);
            sessionStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify({ token }));
            return { success: true };
        }

        // Real User: Verify against DB before setting session
        try {
            if (!password) {
                 return { success: false, message: "Password required." };
            }

            const verifyResult: any = await verifyLoginAction({
                email: String(token || ''),
                passwordHash: "",        // No longer used client-side
                rawPassword: String(password || ''),   // Sent over TLS; hashed PBKDF2 server-side
                mfaCode: mfaCode ? String(mfaCode) : undefined,
                // Pass portalType when logging in from a portal route so the
                // backend can resolve the correct user record when the same
                // email exists as BOTH an admin record AND a portal record.
                // REQUIRES: npx convex deploy (Task 8 backend changes must be live).
                portalType,
            });

            if (!verifyResult.success) {
                // Determine if this is a lockout, MFA prompt, or just wrong password
                if (verifyResult.isLocked) {
                    return { success: false, message: verifyResult.message, isLocked: true };
                }
                if (verifyResult.requiresMfa) {
                    // Task 20: codeHint (first 2 digits) lets the login UI show
                    // "your code starts with 64" so the user can match the
                    // prompt to the correct (newest) email.
                    return { success: false, requiresMfa: true, mfaType: verifyResult.mfaType, debugCode: (verifyResult as any).debugCode, codeHint: (verifyResult as any).codeHint ?? null };
                }
                // R16 TOFU close: account has no stored password — the first
                // login must claim it with an emailed code (same UI flow as
                // MFA; the password field already holds the desired password).
                if ((verifyResult as any).requiresInitialPassword) {
                    return { success: false, requiresInitialPassword: true, mfaType: (verifyResult as any).mfaType, codeHint: (verifyResult as any).codeHint ?? null };
                }
                return { success: false, message: verifyResult.message };
            }

            // 3. Set Session
            setSessionToken(token);

            // ─── R13: persist the login-gateway's bearer session ──────────
            // verifyLogin (convex) issued an opaque 256-bit token after
            // verifying password (+ MFA). Store it: logout will REVOKE it
            // server-side, and Round 15's sweep sends it on every call so
            // the backend trusts possession, not the spoofable email string.
            const bearer = (verifyResult as any).sessionToken || null;
            setBearerToken(bearer);
            try {
                if (bearer) {
                    sessionStorage.setItem(BEARER_KEY, bearer);
                    if (rememberMe) {
                        localStorage.setItem(BEARER_KEY, bearer);
                    } else {
                        localStorage.removeItem(BEARER_KEY);
                    }
                } else {
                    // Login gateway couldn't issue one (non-blocking failure
                    // server-side) — clear any stale bearer from a previous
                    // login so we never send a dead token.
                    sessionStorage.removeItem(BEARER_KEY);
                    localStorage.removeItem(BEARER_KEY);
                }
            } catch { /* storage unavailable — bearer stays in memory only */ }

            // ─── Clear demo product flag on real login ──────────────────
            // The demo flag ('practicepro_demo_product') was written by the
            // retired LeadCaptureModal (deleted 2026-11-25 with the false
            // demo funnel); nothing writes it any more, but a stale value
            // from an old tab could still linger in sessionStorage and
            // ProductContext would read it as the product — bypassing the
            // safety net that forces Komplete firms to 'unified'. Clearing
            // it here ensures real users get their actual product from
            // firmDetails, not a stale demo flag.
            sessionStorage.removeItem('practicepro_demo_product');
            
            const sessionData = JSON.stringify({ token });
            
            // ── PORTAL ROUTING (2026-12-13 portal-isolation round) ──────────────
            // verifyLogin now returns portalRedirect when the authenticated
            // account is a Resident/Client that came through the MAIN entry
            // flow (web login modal / APK Log In — no portalType). The backend
            // resolved and authenticated their PORTAL record (never a staff
            // twin), so the session is stored as a PORTAL session and the
            // caller (Login.tsx) hard-navigates to the returned path. The
            // resident/client lands directly in their dedicated portal —
            // zero internal chrome, zero staff controls.
            const portalRedirect: string | null = (verifyResult as any).portalRedirect || null;

            // Store in appropriate key based on portal context
            const isPortal = portalRedirect ||
                sessionStorage.getItem(PORTAL_TYPE_KEY) ||
                (typeof window !== 'undefined' && window.location.pathname.startsWith('/portal/'));
            
            if (isPortal) {
                sessionStorage.setItem(PORTAL_SESSION_KEY, sessionData);
                if (rememberMe) {
                    localStorage.setItem(PORTAL_SESSION_KEY, sessionData);
                } else {
                    localStorage.removeItem(PORTAL_SESSION_KEY);
                }
                // Clear app session to prevent conflict
                sessionStorage.removeItem(LOCAL_STORAGE_USER_KEY);
                localStorage.removeItem(LOCAL_STORAGE_USER_KEY);
                // Persist the portal type so refresh/deep-link/restart boots
                // the portal session (isPortalRoute() reads this flag).
                if (portalRedirect) {
                    const type = portalRedirect.includes('client') ? 'client' : 'tenant';
                    sessionStorage.setItem(PORTAL_TYPE_KEY, type);
                    if (rememberMe) {
                        localStorage.setItem(PORTAL_TYPE_KEY, type);
                    } else {
                        localStorage.removeItem(PORTAL_TYPE_KEY);
                    }
                }
            } else {
                sessionStorage.setItem(LOCAL_STORAGE_USER_KEY, sessionData);
                if (rememberMe) {
                    localStorage.setItem(LOCAL_STORAGE_USER_KEY, sessionData);
                } else {
                    localStorage.removeItem(LOCAL_STORAGE_USER_KEY);
                }
                // Clear portal session to prevent conflict (Bug 14)
                sessionStorage.removeItem(PORTAL_SESSION_KEY);
                localStorage.removeItem(PORTAL_SESSION_KEY);
                // Also clear portal type flag from BOTH storages to prevent
                // isPortalRoute() from returning true on next refresh, which
                // would cause the app session to be ignored in getInitialToken()
                sessionStorage.removeItem(PORTAL_TYPE_KEY);
                localStorage.removeItem(PORTAL_TYPE_KEY);
            }
            
            setOriginalSessionToken(null);
            return { success: true, ...(portalRedirect ? { portalRedirect } : {}) };

        } catch (error: any) {
            // Login verification failed — TRANSPORT/BACKEND failure (the
            // auth verdict itself arrives as verifyResult.soft-failures
            // above, with its own intentional copy). SANITISED per the
            // owner's Phase-5 brief: the raw Convex message (e.g. the
            // free-plan/billing text while the deployment is disabled) used
            // to reach the sign-in form verbatim — trust poison on the one
            // surface every visitor sees. Users now get safe copy + a
            // diagnostic code; the raw detail stays in the console for
            // support. (docs/ERROR_CODES.md)
            const sanitised = sanitiseBackendError(error, { context: 'sign-in' });
            console.error(`[Auth] login failed ${sanitised.code}:`, sanitised.diagnosticHint, error);
            return { success: false, message: sanitised.userMessage, errorCode: sanitised.code };
        }
    };

    const refreshUser = async () => {
        if (!sessionToken) return;

        // Manual Refresh Requested

        try {
            // 2. Run the Repair Mutation explicitly
            // This attempts to find any firm linked to this email and reconnect it in the DB
            const repairResult = await repairAccountMutation({ email: sessionToken, sessionToken: bearerToken ?? undefined });

            if (repairResult.success) {
                // Repair Successful
                // Force a query re-fetch by toggling the token briefly? No, mutation triggers update.
            } else {
                // Repair check complete — no hidden firm found
            }

        } catch (e) {
            // Refresh/Repair failed
        }
    };

    const signup = async (firmName: string, fullName: string, email: string, password?: string, mode?: AppMode, inviteCode?: string, plan?: SubscriptionPlan, product?: 'legal' | 'property' | 'unified' | 'sentry' | 'shortlet') => {
        const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error("Connection timed out. Please check your internet.")), 15000)
        );

        try {
            // Sanitize args to guarantee only serializable primitives are passed to Convex.
            // This prevents "Converting circular structure to JSON" errors if a React
            // synthetic event or DOM element accidentally leaks into the arguments.
            const safeArgs = {
                fullName: String(fullName || ''),
                email: String(email || ''),
                password: password ? String(password) : undefined,
                product: product ? String(product) : undefined,
            };
            const result: any = await Promise.race([
                startSignupAction(safeArgs),
                timeoutPromise
            ]);

            if (!result.success) {
                return { success: false, message: result.message, code: result.code };
            }

            return { success: true, requiresConfirmation: true, debugCode: result?.debugCode };
        } catch (e: any) {
            // SANITISED (Phase 5, 2026-12-21): the fall-through `msg =
            // e.message` leaked raw backend text (Convex's free-plan/billing
            // message while the deployment is disabled) onto the signup
            // form. Known-safe specific mappings are kept; everything else
            // goes through the central sanitiser — safe copy + code, raw
            // detail console-only. (docs/ERROR_CODES.md)
            console.error("Signup error:", e);
            const sanitised = sanitiseBackendError(e, { context: 'sign-up' });
            let msg = sanitised.userMessage;
            if (typeof e?.message === 'string') {
                if (e.message.includes("circular") || e.message.includes("JSON")) msg = "A technical error occurred. Please refresh the page and try again.";
                else if (e.message.includes("Unrecognized") || e.message.includes("Invalid argument")) msg = "Invalid signup data. Please check your inputs.";
            }

            return { success: false, message: msg, errorCode: sanitised.code };
        }
    };

    const verifyEmail = async (email: string, code: string, password?: string) => {
        try {
            const result = await verifyCodeMutation({ email, code });
            if (result.success) {
                // R17/P0: mint a REAL session immediately. The old flow left
                // a code-verified but BEARER-LESS email session — under strict
                // identity every guarded query then threw and the app entered
                // the death loop. When the signup form collected a password
                // (it always does — validatePassword enforces it), run the
                // login gateway right here so the fresh user lands in the app
                // with a verified bearer. Fallback (no password / mint
                // failure): the legacy email session, which the boot gate
                // will retire to the login screen at the next load.
                if (password) {
                    try {
                        const minted = await login(email, password);
                        if (minted.success) return { success: true };
                        console.warn('[Auth] Post-verification session mint failed, falling back to email session:', minted.message);
                    } catch (e: any) {
                        console.warn('[Auth] Post-verification session mint threw, falling back to email session:', e?.message);
                    }
                }
                const token = email.toLowerCase().trim();
                setSessionToken(token);
                sessionStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify({ token }));
                // Clear any stale bearer from a previous user's login in this
                // browser so it can never be misattributed to this session.
                setBearerToken(null);
                try { sessionStorage.removeItem(BEARER_KEY); localStorage.removeItem(BEARER_KEY); } catch {}
                return { success: true };
            }
            return { success: false, message: result.message };
        } catch (e: any) {
            return { success: false, message: e.message || "Verification failed." };
        }
    };

    const resendConfirmation = async (email: string) => {
        try {
            const safeArgs = { fullName: String("User"), email: String(email || ''), password: undefined, product: undefined };
            const result: any = await startSignupAction(safeArgs);
            // startSignup now returns { success: false } for verified accounts instead of throwing
            if (result && !result.success) {
                if (result.code === 'EMAIL_EXISTS') {
                    return { success: false, message: "This account is already verified. Please log in." };
                }
                return { success: false, message: result.message || "Failed to resend." };
            }
            return { success: true };
        } catch (e) {
            return { success: false, message: "Failed to resend." };
        }
    }

    const logout = async () => {
        // Capture portal type BEFORE clearing session so we can redirect to the right login page
        const portalType = sessionStorage.getItem(PORTAL_TYPE_KEY);
        const isPortalUser = currentUser?.role === 'Client' || currentUser?.role === 'Tenant';

        // ─── R13: REVOKE the server session before clearing anything ──────
        // A stored bearer token that survives logout is exactly the kind of
        // dangling credential the identity phase exists to eliminate. Best
        // effort: send via BOTH the live mutation AND a sendBeacon POST
        // (unload-safe — logout navigates away immediately after; the beacon
        // is queued by the browser and survives the navigation). Server-side
        // revoke is idempotent, so double delivery is harmless.
        const bearerToRevoke = (() => {
            try {
                return sessionStorage.getItem(BEARER_KEY) || localStorage.getItem(BEARER_KEY);
            } catch { return null; }
        })();
        if (bearerToRevoke) {
            try {
                revokeSessionMutation({ token: bearerToRevoke }).catch(() => { /* beacon is the fallback */ });
            } catch { /* mutation not ready — beacon below still fires */ }
            try {
                const convexUrl =
                    convexUrlFromEnv();
                const payload = JSON.stringify({ path: 'sessions:revokeSession', args: { token: bearerToRevoke } });
                if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
                    navigator.sendBeacon(
                        `${convexUrl}/api/mutation`,
                        new Blob([payload], { type: 'application/json' })
                    );
                }
            } catch { /* best effort only */ }
            setBearerToken(null);
            try { sessionStorage.removeItem(BEARER_KEY); localStorage.removeItem(BEARER_KEY); } catch {}
        }

        // Suppress the browser's "Leave site?" beforeunload dialog during logout.
        // We're intentionally navigating away — the user has already confirmed
        // (or it's an automatic logout like session expiry). Without this, the
        // browser shows a "Leave site? Changes you made may not be saved" dialog
        // which is confusing because logout is intentional, not accidental.
        // We do this by temporarily removing any beforeunload listeners and
        // setting a flag that our own beforeunload handler (if any) can check.
        (window as any).__suppressBeforeUnload = true;

        // Clear Sentry + PostHog user context on logout
        try { clearSentryUser(); resetAnalyticsUser(); } catch {}

        // Fire-and-forget tracking — NEVER block logout on analytics.
        if (currentUser && currentUser.email !== 'demo@demo.invalid') {
            trackEventMutation({
                firmId: currentUser.firmId || 'none',
                userId: currentUser.id,
                event: 'User Logout',
                properties: { email: currentUser.email },
                userEmail: currentUser.email, sessionToken: (bearerToken ?? undefined) || undefined
            }).catch(e => console.warn("[Auth] Logout tracking failed:", e));
        }

        // TASK: Clear ALL matter drafts so a different user logging in doesn't
        // see the previous user's form data.
        try {
            const keysToRemove = Object.keys(localStorage).filter(k => k.startsWith('draft_newMatter_'));
            keysToRemove.forEach(k => localStorage.removeItem(k));
        } catch { /* Non-critical */ }

        // Round 19: clear Court Mode drafts + diary scope the same way —
        // endorsements a lawyer drafted in court must never leak to the
        // next user of a shared device (keys are user-scoped, purge all).
        try {
            const courtKeys = Object.keys(sessionStorage).filter(k => k.startsWith('courtmode:v1:'));
            courtKeys.forEach(k => sessionStorage.removeItem(k));
        } catch { /* Non-critical */ }

        // ALOA overhaul (defect A6): the Ask composer's unsent-draft mirrors
        // are conversation-scoped but NOT user-scoped — without this purge a
        // shared-device sign-out leaves the previous lawyer's half-written
        // message in sessionStorage for the next user to find.
        try {
            const composerKeys = Object.keys(sessionStorage).filter(k => k.startsWith('aloa:composer-draft:'));
            composerKeys.forEach(k => sessionStorage.removeItem(k));
        } catch { /* Non-critical */ }

        // OFFLINE-FIRST SECURITY (device handover): purge ALL locally
        // persisted application data — the durable IndexedDB stores
        // (snapshots, mutation queue, conflicts, offline documents) AND the
        // legacy localStorage mirrors. A shared-device user must never find
        // another firm's records, queued changes or drafts after sign-out.
        // Voice pending recordings are deliberately kept (never-lose-
        // a-recording guarantee; they carry no firm records and only upload
        // under the next valid session) — documented in
        // docs/offline-architecture.md.
        try { void purgeAllLocalData(); } catch { /* non-critical */ }

        // Clear the demo product flag so it doesn't persist into the next session
        sessionStorage.removeItem('practicepro_demo_product');

        // SECURITY: When a portal user logs out, only clear the PORTAL session.
        if (isPortalUser) {
            sessionStorage.removeItem(PORTAL_SESSION_KEY);
            localStorage.removeItem(PORTAL_SESSION_KEY);
            sessionStorage.removeItem(PORTAL_TYPE_KEY);
            localStorage.removeItem(PORTAL_TYPE_KEY);
            localStorage.removeItem(cachedUserStorageKey());
        } else {
            sessionStorage.removeItem(LOCAL_STORAGE_USER_KEY);
            localStorage.removeItem(LOCAL_STORAGE_USER_KEY);
            sessionStorage.removeItem(PORTAL_SESSION_KEY);
            localStorage.removeItem(PORTAL_SESSION_KEY);
            sessionStorage.removeItem(PORTAL_TYPE_KEY);
            localStorage.removeItem(PORTAL_TYPE_KEY);
            localStorage.removeItem(cachedUserStorageKey());
        }
        localStorage.removeItem(sessionLockStorageKey());

        // B2 FIX: Clear the in-memory Gemini API key on logout so the next
        // user (if any) doesn't inherit the previous user's key.
        setInMemoryApiKey(null, 'clear');

        // Clear in-memory React state AFTER clearing storage but BEFORE navigation.
        // This ensures the UI immediately stops rendering as authenticated.
        setSessionToken(null);
        if (originalSessionToken) {
            setOriginalSessionToken(null);
            sessionStorage.removeItem(scopedAuthKey('practicepro_original_session'));
        }
        if (impersonationRoleOverride) {
            setImpersonationRoleOverride(null);
            sessionStorage.removeItem(scopedAuthKey('practicepro_impersonation_role'));
        }

        // Use location.replace() instead of location.href to avoid the
        // browser's "Leave site?" beforeunload dialog. replace() replaces
        // the current history entry, so the user can't press Back to
        // return to the authenticated state. This is the correct behavior
        // for logout — there's no reason to keep the authenticated page
        // in history.
        //
        // We also null out window.onbeforeunload right before navigating
        // to suppress any "Leave site?" dialog that might fire from
        // the browser's default behavior during navigation.
        // R29 (owner direction): a workspace sign-out lands on the user's
        // OWN product page — a Vega firm goes to /vega, an Atrium firm to
        // /atrium — not the company hub. Komplete (unified) firms keep the
        // hub: Komplete IS the whole workspace, and there is no separate
        // Komplete landing page yet (the /komplet route serves the hub).
        // Source order: the ProductProvider signal (the fully resolved
        // product — demo switcher, firm record, Komplete safety net) → the
        // user record's own product field → the hub.
        const appProduct = getActiveAppProduct() ?? currentUser?.product ?? null;
        // PWA STANDALONE (Unified Builder Pass Chunk 2): inside an installed
        // PWA shell a sign-out must STAY on that surface's Login/Sign-Up
        // screen — never bounce back out to a marketing landing page. The
        // same product path renders the PwaAuthLanding auth screen in
        // standalone display mode (App.tsx Chunk 1 wiring); the ?signedout=1
        // marker lets that screen show a quiet "You've been signed out"
        // note. Portal users already land on their own portal login.
        const standalonePwa = isStandaloneDisplay();
        const workspacePath = productLandingPath(appProduct);
        const redirectUrl = isPortalUser
            ? (portalType === 'client' || currentUser?.role === 'Client'
                ? '/portal/client/login'
                : portalType === 'tenant' || currentUser?.role === 'Tenant'
                    ? '/portal/tenant/login'
                    : '/')
            : standalonePwa
                ? `${workspacePath}${workspacePath.includes('?') ? '&' : '?'}signedout=1`
                : workspacePath;

        // Suppress beforeunload dialog
        window.onbeforeunload = null;
        // Remove ALL beforeunload listeners registered by installBeforeUnloadGuard.
        // This is the critical fix for the double-confirm bug: the suppress flag
        // alone wasn't enough because some browsers still fire the native dialog
        // if any beforeunload listener calls preventDefault. Removing the listeners
        // entirely guarantees no "Leave site?" dialog after the user has already
        // confirmed sign-out.
        removeAllBeforeUnloadGuards();

        // SIGN-OUT LOOP FIX: Previously 50ms was too short — React could
        // re-render the portal dashboard before the navigation fired,
        // and App.tsx's /portal/tenant/login redirect (which checks
        // `currentUser`) would see the stale authenticated user and
        // redirect BACK to /portal/tenant, trapping the user in the portal.
        // Fix: Use 200ms delay + clear currentUser cache synchronously
        // by also removing the cached user key BEFORE navigation.
        setTimeout(() => {
            // Double-check: ensure all session keys are gone before navigating
            try {
                sessionStorage.removeItem(PORTAL_SESSION_KEY);
                localStorage.removeItem(PORTAL_SESSION_KEY);
                sessionStorage.removeItem(LOCAL_STORAGE_USER_KEY);
                localStorage.removeItem(LOCAL_STORAGE_USER_KEY);
                localStorage.removeItem(cachedUserStorageKey());
                sessionStorage.removeItem(PORTAL_TYPE_KEY);
                localStorage.removeItem(PORTAL_TYPE_KEY);
            } catch {}
            window.location.replace(redirectUrl);
        }, 200);
    };

    const markOnboardingComplete = (firmId: string) => {
        // Handled by mutations
    };

    const deleteAccount = async () => {
        if (!sessionToken) return { success: false };
        try {
            await deleteAccountMutation({ email: sessionToken, sessionToken: bearerToken ?? undefined });
            await logout();
            return { success: true };
        } catch (e: any) {
            return { success: false, message: e.message };
        }
    };

    const leaveFirm = async (firmId: string) => {
        if (!sessionToken) return { success: false };
        try {
            await leaveFirmMutation({ email: sessionToken, firmId, sessionToken: bearerToken ?? undefined });
            return { success: true };
        } catch (e: any) {
            return { success: false, message: e.message };
        }
    };

    const deleteFirm = async (firmId: string) => {
        try {
            await deleteFirmMutation({ firmId, confirmed: true, userEmail: currentUser?.email ?? undefined, sessionToken: bearerToken ?? undefined });
            return { success: true };
        } catch (e: any) {
            return { success: false, message: e.message };
        }
    };

    const switchFirm = async (firmId: string) => {
        if (!currentUser || !sessionToken) return;
        try {
            await repairAccountConnectionMutation({ email: sessionToken, targetFirmId: firmId, sessionToken: bearerToken ?? undefined });
            // The userData query will automatically refetch when the user's firmId changes
        } catch (e) {
            console.error("Failed to switch firm", e);
        }
    };

    // Impersonation Logic
    // SECURITY: Impersonation is an Admin/Founder-only action and can only
    // target portal users (Client/Tenant). Non-admin callers are silently
    // rejected, and attempting to impersonate a non-portal user is also
    // rejected server-side (startImpersonationSession).
    // 2026-12-13 (Settings "Log In As" rewire): the server mutation now
    // resolves the target by EMAIL — the invite rows in Settings → Portal
    // Access carry emails, not Convex ids, so the old targetUserId-only
    // signature failed args validation and killed EVERY impersonation from
    // Settings before the handler ran. The server returns the resolved
    // target's name/role/firm so the swapped portal user object reflects
    // the REAL user record, not a guessed shape.
    const loginAsUser = async (user: User) => {
        // Only Admins (and the Founder) can impersonate. If we somehow get
        // here from a non-admin session (e.g. a UI bug, an attacker calling
        // the function), bail out. The server re-verifies this too.
        if (currentUser?.role !== UserRole.Admin && currentUser?.role !== UserRole.Founder) {
            console.warn('[Auth] Impersonation blocked: caller is not an Admin.', currentUser?.email);
            return;
        }
        // Only allow impersonating portal users. Impersonating another Admin,
        // Lawyer, or Paralegal would be a privilege escalation.
        if (user.role !== UserRole.Client && user.role !== UserRole.Tenant) {
            console.warn('[Auth] Impersonation blocked: target is not a portal user.', user.email, user.role);
            return;
        }
        // Cross-firm impersonation guard: admin can only impersonate users in their own firm.
        if (user.firmId && currentUser.firmId && user.firmId !== currentUser.firmId) {
            console.warn('[Auth] Impersonation blocked: target is in a different firm.', user.email);
            return;
        }

        // ── R16 STRICT MODE: mint a REAL session for the target user ────
        // The legacy flow swapped the email identity string (dead under
        // strict mode — every guarded call would reject it). The server
        // mutation verifies: admin bearer session, portal-only target,
        // same firm; then issues a session for the target (audited in
        // securityEvents — impersonation_started) and returns its token
        // exactly once. The target is passed by Convex _id when we have
        // one, otherwise by email (the Settings invite-row case).
        let impersonationToken: string | null = null;
        let effectiveTarget = user;
        try {
            const rawId = (user as any)._id || (user as any).id;
            const looksLikeConvexId = typeof rawId === 'string' && /^[kj][a-z0-9]{17,32}$/.test(rawId);
            const result: any = await startImpersonationSessionMutation({
                sessionToken: bearerToken ?? undefined,
                // `as any` — the generated arg type is Id<"users"> while the
                // runtime value is a string that passed the Convex-id regex.
                ...(looksLikeConvexId ? { targetUserId: rawId as any } : { targetEmail: String(user.email).toLowerCase() }),
            });
            impersonationToken = result?.sessionToken || null;
            // Trust the SERVER-resolved record over the caller-supplied shape
            // (name/role/firm from the real user row — the invite row can drift).
            if (result?.targetEmail) {
                effectiveTarget = {
                    ...user,
                    email: String(result.targetEmail).toLowerCase(),
                    name: result.targetName || user.name,
                    role: (result.targetRole as any) || user.role,
                    firmId: result.targetFirmId || user.firmId,
                };
            }
        } catch (e: any) {
            console.warn('[Auth] Impersonation session could not be minted:', e?.message);
            // Surface the server's exact reason to the operator via the same
            // window event App.tsx toasts — a silent death here was exactly why
            // the Settings "Log In As" appeared dead with no explanation.
            try {
                window.dispatchEvent(new CustomEvent('practicepro:impersonation-rejected', {
                    detail: {
                        targetEmail: user.email,
                        targetRole: (user as any).role,
                        reason: e?.message || 'The portal preview session could not be started.',
                    },
                }));
            } catch {}
            return;
        }

        if (!originalSessionToken) {
            setOriginalSessionToken(sessionToken); // Save current admin session
            // PERSIST: Store the original admin token in sessionStorage so that
            // if the page is refreshed during impersonation, we can restore the
            // admin session. Without this, a refresh during a failed
            // impersonation would leave the admin permanently stuck as the
            // impersonated user with no way to revert.
            try {
                sessionStorage.setItem(scopedAuthKey('practicepro_original_session'), sessionToken || '');
                // R16: also persist the original admin BEARER so guarded calls
                // work again immediately after revert-on-refresh.
                if (bearerToken) {
                    sessionStorage.setItem(scopedAuthKey('practicepro_original_bearer'), bearerToken);
                }
            } catch {
                // sessionStorage might be unavailable (private mode) — non-critical
            }
        }
        // ROLE OVERRIDE: Persist the expected portal role. The currentUser memo
        // will use this instead of the target user's actual DB role, so the
        // admin sees the TenantPortal even if the DB role has drifted to
        // 'Admin' or is null/undefined.
        setImpersonationRoleOverride(effectiveTarget.role);
        try {
            sessionStorage.setItem(scopedAuthKey('practicepro_impersonation_role'), effectiveTarget.role);
        } catch {
            // Non-critical
        }
        setSessionToken(effectiveTarget.email.toLowerCase());
        sessionStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify({ token: effectiveTarget.email.toLowerCase() }));
        // Swap the bearer to the impersonation session (guarded calls now
        // resolve as the target user — exactly the impersonation semantics).
        if (impersonationToken) {
            setBearerToken(impersonationToken);
            try { sessionStorage.setItem(BEARER_KEY, impersonationToken); } catch {}
        }
    };

    const revertToOriginalUser = () => {
        // 2026-12-13 (owner spec: audit-log the END of every portal
        // troubleshooting session): record impersonation_ended BEFORE any
        // state swap — the call is authenticated with the ORIGINAL admin
        // bearer (persisted at start time; the current bearer at this point
        // resolves as the TARGET portal user and would be rejected). Fire-
        // and-forget: a failed audit write must never trap the admin in the
        // portal — the exit always proceeds.
        try {
            const auditBearer = sessionStorage.getItem(scopedAuthKey('practicepro_original_bearer')) || (originalSessionToken ? null : bearerToken);
            if (auditBearer && sessionToken) {
                endImpersonationSessionMutation({
                    sessionToken: auditBearer,
                    targetEmail: String(sessionToken).toLowerCase(),
                }).catch(() => {});
            }
        } catch {}

        // R16: revoke the impersonation session (it was minted for the target
        // user — leaving it live would leave a usable bearer around).
        if (bearerToken) {
            revokeSessionMutation({ token: bearerToken }).catch(() => {});
        }
        // R16: restore the original admin BEARER (guarded calls work again
        // as the admin immediately; falls back to the persisted copy when
        // reverting after a refresh).
        let originalBearer: string | null = null;
        try {
            originalBearer = sessionStorage.getItem(scopedAuthKey('practicepro_original_bearer'));
        } catch {}
        setBearerToken(originalBearer);
        try {
            if (originalBearer) {
                sessionStorage.setItem(BEARER_KEY, originalBearer);
                sessionStorage.removeItem(scopedAuthKey('practicepro_original_bearer'));
            } else {
                sessionStorage.removeItem(BEARER_KEY);
            }
        } catch {}

        if (originalSessionToken) {
            setSessionToken(originalSessionToken);
            sessionStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify({ token: originalSessionToken }));
            setOriginalSessionToken(null);
            sessionStorage.removeItem(scopedAuthKey('practicepro_original_session'));
            // Clear the role override so the admin's actual DB role is used again
            setImpersonationRoleOverride(null);
            sessionStorage.removeItem(scopedAuthKey('practicepro_impersonation_role'));
        } else {
            // FALLBACK: If originalSessionToken was lost (e.g. page refresh),
            // try to restore from sessionStorage.
            try {
                const stored = sessionStorage.getItem(scopedAuthKey('practicepro_original_session'));
                if (stored) {
                    setSessionToken(stored);
                    sessionStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify({ token: stored }));
                    setOriginalSessionToken(null);
                    sessionStorage.removeItem(scopedAuthKey('practicepro_original_session'));
                    setImpersonationRoleOverride(null);
                    sessionStorage.removeItem(scopedAuthKey('practicepro_impersonation_role'));
                }
            } catch {
                // Non-critical
            }
        }
    };

    // SAFETY TIMEOUT: Prevent splash screen hang on slow connections (e.g. Lagos mobile)
    // Strategy: First timeout triggers a silent retry; second timeout falls back to landing.
    const [retryCount, setRetryCount] = React.useState(0);
    const [hasTimedOut, setHasTimedOut] = React.useState(false);

    // ─── TASK 62: the boot-grace timer itself ─────────────────────────────
    // (Lives here — after the hasTimedOut declaration — because it consults
    // and sets that state.) If the server hasn't produced user data within
    // the boot grace AND we hold a cached user for this session, engage the
    // offline cache and KEEP the session. This is the path that makes the
    // APKs open on "connected but dead" networks (exhausted data plans, dead
    // cell zones) where navigator.onLine still reports true.
    React.useEffect(() => {
        if (!sessionToken || sessionToken === 'demo@demo.invalid') return;
        if (offlineCacheEngaged || hasTimedOut) return;
        if (userData !== undefined) return; // server answered (even a null verdict)
        // True offline is already covered instantly by the !navigator.onLine
        // paths — the grace only matters for the fake-online case.
        if (typeof navigator !== 'undefined' && !navigator.onLine) return;
        const timer = setTimeout(() => {
            if (readCachedUserRecord(sessionToken)) {
                console.warn('[Auth] Boot grace elapsed with no server data — engaging offline cache (session preserved).');
                setOfflineCacheEngaged(true);
                // Stops the splash hold and the retry toggles below WITHOUT
                // wiping the session — the decisive difference from the old
                // safety-timeout outcome on dead networks.
                setHasTimedOut(true);
            }
            // No cached user → this device has never completed a session
            // online; the existing 20s/15s safety valve stays in charge.
        }, bootGraceMs());
        return () => clearTimeout(timer);
    }, [sessionToken, userData, offlineCacheEngaged, hasTimedOut]);

    React.useEffect(() => {
        const validationPending = shouldValidateSession && sessionValidation === undefined;
        // TASK 62: while the offline cache is engaged (hasTimedOut set via the
        // boot grace WITH a cached user), never toggle the session token and
        // never wipe the session — the app is serving cached data and Convex
        // heals the queries when connectivity returns. If real data HAS
        // arrived, re-arm the safety valve for the rest of the session.
        if (hasTimedOut) {
            if (userData && !validationPending) {
                setHasTimedOut(false);
                setRetryCount(0);
            }
            return;
        }
        if (sessionToken && sessionToken !== 'demo@demo.invalid' && (!userData || validationPending)) {
            // Increase to 20s for first attempt; 15s for retries
            const timeoutMs = retryCount === 0 ? 20000 : 15000;
            const timer = setTimeout(() => {
                if (retryCount < 1) {
                    // Graceful retry: briefly clear and reset token to trigger re-fetch
                    console.warn(`[Auth] Session load timed out (attempt ${retryCount + 1}). Retrying...`);
                    setRetryCount(r => r + 1);
                    // Force Convex to retry the query by toggling
                    setSessionToken(null);
                    setTimeout(() => setSessionToken(sessionToken), 500);
                } else {
                    console.warn("[Auth] Session load timed out after retry. Falling back to landing page.");
                    setHasTimedOut(true);

                    // SECURITY: Only clear the session that belongs to the current user.
                    // If this is a portal user timeout, don't nuke the admin's session.
                    const isPortalSession = isPortalRoute();
                    if (isPortalSession) {
                        sessionStorage.removeItem(PORTAL_SESSION_KEY);
                        localStorage.removeItem(PORTAL_SESSION_KEY);
                    } else {
                        sessionStorage.removeItem(LOCAL_STORAGE_USER_KEY);
                        localStorage.removeItem(LOCAL_STORAGE_USER_KEY);
                    }
                    // Clear portal type flag regardless
                    sessionStorage.removeItem(PORTAL_TYPE_KEY);
                    localStorage.removeItem(PORTAL_TYPE_KEY);
                }
            }, timeoutMs);
            return () => clearTimeout(timer);
        } else if (userData && !(shouldValidateSession && sessionValidation === undefined)) {
            setHasTimedOut(false);
            setRetryCount(0);
        }
    }, [sessionToken, userData, retryCount, sessionValidation, shouldValidateSession, hasTimedOut]);

    // Calculate final loading state
    // We are loading if:
    // 1. LocalStorage hasn't been read yet
    // 2. OR we have a token (trying to auto-login) AND data hasn't arrived yet AND we haven't timed out yet
    //
    // OFFLINE FIX: If we're offline AND have a cached user, don't keep loading —
    // the currentUser memo will return the cached user, so we should stop loading.
    // TASK 62: same check via the shared offlineBoot helper (token-match
    // validation lives in one place now).
    const hasOfflineCache = (() => {
        if (!sessionToken || typeof navigator === 'undefined' || navigator.onLine) return false;
        return !!readCachedUserRecord(sessionToken);
    })();

    // Hold the splash while the session validity gate is pending: the shell
    // must never render with an unverified bearer (that flash is step one of
    // the death loop). The 20s/15s safety timeout (extended below) breaks
    // the wait if Convex never answers.
    const isSessionValidationPending =
        shouldValidateSession && sessionValidation === undefined && !hasTimedOut && !hasOfflineCache;
    const isLoading = !isStorageLoaded
        || (!!sessionToken && userData === undefined && sessionToken !== 'demo@demo.invalid' && !hasTimedOut && !hasOfflineCache)
        || isSessionValidationPending;

    // Detect if the user's account has been revoked (isVerified=false + role=Pending)
    // This happens when deletePortalInviteAndCleanup resets a portal user.
    // We expose this so the App can redirect them to the login page with a clear message
    // instead of showing "Loading your portal..." for 15 seconds.
    const isAccountRevoked = !!sessionToken && !!userData && !userData.isVerified && (userData as any).role === 'Pending';

    // ─── Sentry + PostHog user context ─────────────────────────────────
    // Set/clear the user identity in both crash reporting and analytics
    // whenever currentUser changes.
    React.useEffect(() => {
        if (currentUser) {
            setSentryUser({
                id: currentUser.id,
                email: currentUser.email,
                name: currentUser.name,
            });
            // OPS-12 + TRS-12 (2026-12-10 audit): analytics init is consent-gated
            // — an authenticated user accepted the ToS + Privacy Policy at
            // signup, so their session marks the consent gate and initialises
            // the (already key-gated, lazy) SDK here instead of at boot.
            markAnalyticsAuthenticated();
            initPostHog();
            // OPS-13: only a salted SHA-256 of the user id and the role are
            // sent — email/name are accepted by the signature but never leave
            // the device.
            identifyUser(currentUser.id, {
                email: currentUser.email,
                name: currentUser.name,
                role: currentUser.role,
            });
            // D15 minimal usage telemetry: staff-gated module-open events ride
            // the caller's own session (server re-verifies identity + firm).
            configureUsageTelemetry({
                firmId: (currentUser as any).firmId || '',
                userId: currentUser.id,
                sessionToken: bearerToken ?? undefined,
            });
            // Intelligence round (2026-12-23): client failures ride the same
            // verified session into error_events scope 'client' — the founder
            // SystemStatus board shows frontend errors for the first time.
            if (bearerToken) {
                configureClientErrorTelemetry({ sessionToken: bearerToken });
            }
        } else {
            clearSentryUser();
            clearAnalyticsAuthenticated();
            resetAnalyticsUser();
            clearUsageTelemetry();
            clearClientErrorTelemetry();
        }
    }, [currentUser, bearerToken]);

    const updateCurrentUser = React.useCallback((data: Partial<User>) => {
        setLocalUserOverrides(prev => ({ ...prev, ...data }));
    }, []);

    const loginAsDemoUser = React.useCallback((email?: string) => {
        // SECURITY: Demo login only works in development builds
        if (!import.meta.env.DEV) {
            console.warn("[Auth] Demo login is not available in production.");
            return Promise.resolve({ success: false, message: "Demo mode is not available in production." });
        }
        // Round 8: the pre-login 'Demo Signup' analytics event was removed —
        // analytics.trackEvent now requires a verified session (auth retrofit),
        // and this call fired before login with synthetic ids.
        return login('demo@demo.invalid');
    }, [trackEventMutation, login]);

    const value = React.useMemo(() => ({
        isAuthenticated: !!currentUser,
        currentUser,
        appMode: AppMode.Multi,
        isLoadingSession: isLoading,
        isAccountRevoked,
        // R13: server-issued bearer session token (null = legacy email session).
        bearerToken,
        login,
        signup,
        verifyEmail,
        resendConfirmation,
        logout,
        markOnboardingComplete,
        refreshUser,
        updateCurrentUser,
        loginAsDemoUser,
        deleteAccount,
        switchFirm,
        leaveFirm,
        deleteFirm,
        loginAsUser,
        originalUser,
        isImpersonating: !!originalSessionToken,
        revertToOriginalUser
    }), [
        currentUser, isLoading, isAccountRevoked, bearerToken,
        login, signup, verifyEmail, resendConfirmation, logout,
        markOnboardingComplete, refreshUser, updateCurrentUser, loginAsDemoUser,
        deleteAccount, switchFirm, leaveFirm, deleteFirm, loginAsUser,
        originalUser, originalSessionToken, revertToOriginalUser
    ]);

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

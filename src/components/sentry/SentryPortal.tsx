/**
 * SentryPortal — the standalone /sentry portal (CSO brief, 2026-12-15)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * A public route linked from the ATRIUM landing page only (never
 * PracticePro's hub, never Vega). Standalone Atrium/SentryPass branding —
 * no PracticePro double logo (the quiet footer keeps the attribution).
 *
 * Three sign-in doors (Chunk 1.2 + Chunk 3):
 *   • Gatehouse — the rotating identity
 *     gatehouse.<estate>.<random>@woosh.dpdns.org + high-entropy password.
 *     Ideal for shared gate tablets/PCs and audit trails.
 *   • Shift Quick-Login Link — /sentry?quick=<token> (signed, time-bound,
 *     CSO-minted; auto-consumed on load, invalidated the instant
 *     credentials cycle).
 *   • CSO — the registered Chief Security Officer's email/phone → 6-digit
 *     OTP → the CSO Security View.
 *
 * Plus the self-service "Request Current Shift Credentials" door
 * (non-enumerating: identical response whether or not the contact is a
 * registered CSO — nothing is exposed to unauthorized visitors).
 *
 * Authenticated surfaces (Chunk 4): BOTH roles get the focused
 * Verify Visitor Pass screen + the estate gate log; the CSO additionally
 * gets the credentials/rotation/dispatch console (SentryCsoConsole).
 *
 * Phase 2 (walk-in gate flow): both roles also get SentryWalkInPanel — when
 * the estate admin has allowed walk-ins, the signed-in operator records a
 * visitor who arrived without a pass; the fresh code is handed to the
 * verifier (prefillCode) which verifies it through the unchanged state
 * machine before the operator admits. Disabled estates see the honest line.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAction, useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Button, Input } from '../ui';
import {
    GateIcon,
    KeyIcon,
    ShieldCheckIcon,
    MailIcon,
    ClockIcon,
    XCircleIcon,
    ChevronLeftIcon,
    PhoneIcon,
} from '../../constants';
import { AtriumMark } from '../marketing/brand/ProductMarks';
import { scopedAuthKey } from '../../utils/authStorage';
// APP-SHELL EXTERNAL HANDOFF (Chunk 2, 2026-12-15): "Back to website" on
// the Sentry/Gatehouse auth screen opens the marketing site in the
// EXTERNAL browser when running inside an installed PWA or the APK — the
// shell itself never navigates to a landing page.
// PRODUCT-SCOPED PWA ROUND (Phase 8, 2026-12-22): when the current
// navigation carries the SENTRY PWA marker (?app=sentry — the dedicated
// installation's start_url), the sign-in screen presents the product
// identity "PracticePro Sentry" (title + subtitle from the canonical
// registry) so the browser title, installed app name and login screen
// agree. The plain /sentry link (from the Atrium site) keeps the
// SentryPass branding — two surfaces, one authentication architecture.
import { isAppShell, isSentrySurfaceContext, openMainSiteExternal, websiteUrlForShell } from '../../utils/pwaInstall';
import { PRODUCT_SURFACES } from '../../config/productSurfaces';
import { SentryVerifier } from './SentryVerifier';
import { SentryGateLog } from './SentryGateLog';
import { SentryCsoConsole } from './SentryCsoConsole';
import { SentryWalkInPanel } from './SentryWalkInPanel';

// ─── Session storage (scope-aware: installed-PWA vs browser tabs) ─────────
const SESSION_KEY = scopedAuthKey('practicepro_sentry_portal_session');

export interface SentryPortalSession {
    token: string;
    kind: 'gatehouse' | 'cso';
    propertyId: string;
    estateName: string | null;
    shiftLabel?: string | null;
    shiftNumber?: number | null;
    shiftEmail?: string | null;
    expiresAt: number;
}

function loadStoredSession(): SentryPortalSession | null {
    try {
        const raw = window.localStorage.getItem(SESSION_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as SentryPortalSession;
        if (!parsed?.token || !parsed?.kind || !parsed?.expiresAt) return null;
        if (parsed.expiresAt <= Date.now()) {
            window.localStorage.removeItem(SESSION_KEY);
            return null;
        }
        return parsed;
    } catch {
        return null;
    }
}

function persistSession(session: SentryPortalSession | null): void {
    try {
        if (session) window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
        else window.localStorage.removeItem(SESSION_KEY);
    } catch { /* private mode — session lives in memory for this tab */ }
}

type SignInTab = 'gatehouse' | 'quick' | 'cso';

const fmtDT = (ms?: number | null) =>
    ms ? new Date(ms).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—';

/** The /sentry standalone shell. */
export const SentryPortal: React.FC = () => {
    const [session, setSession] = useState<SentryPortalSession | null>(() => loadStoredSession());
    const [tab, setTab] = useState<SignInTab>('gatehouse');
    // PHASE 8 (brand consistency): inside the SENTRY PWA (start marker
    // ?app=sentry) the whole portal presents the product identity — wordmark,
    // sign-in title/subtitle and browser title come from the canonical
    // registry, so the manifest, the installed app name, the title bar and
    // the login screen agree. The plain /sentry link (from the Atrium site)
    // keeps the SentryPass branding — two surfaces, one authentication
    // architecture, one set of doors.
    // NOTE: this hook runs BEFORE the authenticated early return below —
    // unconditional, per the rules of hooks.
    const sentryPwaContext = isSentrySurfaceContext(window.location.search);
    React.useEffect(() => {
        if (!sentryPwaContext) return;
        const previous = document.title;
        document.title = PRODUCT_SURFACES.sentry.displayName;
        return () => { document.title = previous; };
    }, [sentryPwaContext]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [selfServiceContact, setSelfServiceContact] = useState('');

    // Gatehouse form
    const [ghEmail, setGhEmail] = useState('');
    const [ghPassword, setGhPassword] = useState('');
    // Quick-login form
    const [quickLink, setQuickLink] = useState('');
    // CSO form
    const [csoContact, setCsoContact] = useState('');
    const [csoCode, setCsoCode] = useState('');
    const [csoCodeSent, setCsoCodeSent] = useState(false);
    // Phase 2: the walk-in recorder hands its fresh code to the verifier.
    const [walkInCode, setWalkInCode] = useState<string | null>(null);

    const login = useAction(api.sentryPortal.sentryPortalLogin);
    const quickLogin = useMutation(api.sentryPortal.sentryQuickLogin);
    const requestOtp = useMutation(api.sentryPortal.requestCsoOtp);
    const verifyOtp = useMutation(api.sentryPortal.verifyCsoOtp);
    const requestCredentials = useMutation(api.sentryPortal.requestCurrentShiftCredentials);
    const signOutMutation = useMutation(api.sentryPortal.signOutSentryPortal);

    const adoptResult = useCallback((r: any) => {
        const next: SentryPortalSession = {
            token: r.portalToken,
            kind: r.kind,
            propertyId: r.estate?.propertyId ?? '',
            estateName: r.estate?.estateName ?? null,
            shiftLabel: r.shift?.label ?? null,
            shiftNumber: r.shift?.number ?? null,
            shiftEmail: r.shift?.email ?? null,
            expiresAt: r.expiresAt,
        };
        persistSession(next);
        setSession(next);
    }, []);

    // ── Shift Quick-Login Link auto-consume (/sentry?quick=<token>) ──────
    useEffect(() => {
        const quick = new URLSearchParams(window.location.search).get('quick');
        if (!quick || session) return;
        let cancelled = false;
        (async () => {
            try {
                const r = await quickLogin({ quickToken: quick });
                if (!cancelled) {
                    adoptResult(r);
                    // Clean the URL so refreshes don't replay the link.
                    window.history.replaceState({}, '', '/sentry');
                }
            } catch (err: any) {
                if (!cancelled) setError(err?.message || 'This quick-login link could not be used.');
            }
        })();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const doGatehouseSignIn = async () => {
        setError(null);
        setBusy(true);
        try {
            const r = await login({ email: ghEmail.trim(), password: ghPassword });
            adoptResult(r);
        } catch (err: any) {
            setError(err?.message || 'Sign-in failed. Try again.');
        } finally {
            setBusy(false);
        }
    };

    const doQuickLogin = async () => {
        setError(null);
        const token = quickLink.trim().replace(/^.*\?quick=/, '');
        if (!token) {
            setError('Paste the full Shift Quick-Login Link (it ends in ?quick=…).');
            return;
        }
        setBusy(true);
        try {
            const r = await quickLogin({ quickToken: token });
            adoptResult(r);
        } catch (err: any) {
            setError(err?.message || 'This link could not be used.');
        } finally {
            setBusy(false);
        }
    };

    const doSendCsoCode = async () => {
        setError(null);
        setBusy(true);
        try {
            const r = await requestOtp({ contact: csoContact.trim() });
            setCsoCodeSent(true);
            setNotice(r?.message ?? 'If this contact belongs to a registered CSO, a code has been sent.');
        } catch (err: any) {
            setError(err?.message || 'Could not request a code.');
        } finally {
            setBusy(false);
        }
    };

    const doVerifyCsoCode = async () => {
        setError(null);
        setBusy(true);
        try {
            const r = await verifyOtp({ contact: csoContact.trim(), code: csoCode });
            adoptResult(r);
        } catch (err: any) {
            setError(err?.message || 'That code did not work.');
        } finally {
            setBusy(false);
        }
    };

    const doRequestCredentials = async () => {
        setError(null);
        setNotice(null);
        setBusy(true);
        try {
            const r = await requestCredentials({
                contact: selfServiceContact.trim(),
                origin: window.location.origin,
            });
            setNotice(r?.message ?? 'Request received.');
            setSelfServiceContact('');
        } catch (err: any) {
            setError(err?.message || 'Could not submit the request.');
        } finally {
            setBusy(false);
        }
    };

    const signOut = () => {
        const token = session?.token;
        // Best-effort server revoke of ONLY this token; the local clear is
        // unconditional (signing out here never kills other devices).
        if (token) signOutMutation({ portalToken: token }).catch(() => { /* best-effort */ });
        persistSession(null);
        setSession(null);
        setGhPassword('');
        setCsoCode('');
        setCsoCodeSent(false);
    };

    // ── Authenticated chrome ─────────────────────────────────────────────
    if (session) {
        return (
            <div className="min-h-[100dvh] bg-slate-950 text-slate-100 flex flex-col">
                <SentryPortalHeader session={session} onSignOut={signOut} />
                <main className="flex-1 w-full max-w-3xl mx-auto px-4 py-6 flex flex-col gap-6">
                    <SentryVerifier portalToken={session.token} propertyId={session.propertyId} prefillCode={walkInCode} />
                    <SentryWalkInPanel
                        propertyId={session.propertyId}
                        portalToken={session.token}
                        onRecorded={setWalkInCode}
                        dark
                    />
                    {session.kind === 'cso' && (
                        <SentryCsoConsole
                            portalToken={session.token}
                            propertyId={session.propertyId}
                            estateName={session.estateName}
                        />
                    )}
                    <SentryGateLog
                        portalToken={session.token}
                        kind={session.kind}
                    />
                </main>
                <footer className="py-4 text-center">
                    <p className="text-3xs text-slate-600">Powered by PracticePro</p>
                </footer>
            </div>
        );
    }

    // ── Sign-in screen ───────────────────────────────────────────────────
    // (sentryPwaContext + the title effect are declared at the TOP of the
    // component — before the authenticated early return — per the rules of
    // hooks.)
    // WP3/F-002 (2026-12-25): the non-PWA fallback heading/subtitle carried
    // the legacy 'SentryPass Portal' name and Atrium-estate framing on the
    // STANDALONE Sentry portal. Both now use the approved identity (the
    // same strings the PWA context path already uses).
    const signInTitle = PRODUCT_SURFACES.sentry.authLanding.title;
    const signInSubtitle = PRODUCT_SURFACES.sentry.authLanding.subtitle;
    return (
        <div className="relative min-h-[100dvh] bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900 text-slate-100 flex flex-col overflow-x-hidden">
            <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] sm:w-[800px] h-[400px] rounded-full blur-[120px] bg-amber-500/10 pointer-events-none" />

            <SentryPortalHeader session={null} onSignOut={null} sentryPwaContext={sentryPwaContext} />

            <div className="flex-1 flex items-center justify-center p-4 sm:p-6">
                <div className="relative z-10 w-full max-w-md">
                    <div className="text-center mb-6">
                        <h1 className="text-xl sm:text-2xl font-bold text-white mb-2">{signInTitle}</h1>
                        <p className="text-sm text-slate-400 leading-relaxed">
                            {signInSubtitle}
                        </p>
                    </div>

                    {/* Tab row — ui/Button segmented control (no raw buttons) */}
                    <div className="flex rounded-lg bg-slate-800/70 border border-slate-800 p-1 mb-4" role="tablist">
                        {([
                            ['gatehouse', 'Gatehouse', GateIcon],
                            ['quick', 'Quick-Login', PhoneIcon],
                            ['cso', 'CSO', ShieldCheckIcon],
                        ] as const).map(([key, label, Icon]) => (
                            <Button
                                key={key}
                                role="tab"
                                aria-selected={tab === key}
                                variant={tab === key ? 'segmented-active' : 'segmented'}
                                className="flex-1 flex items-center justify-center gap-2"
                                onClick={() => { setTab(key); setError(null); setNotice(null); }}
                            >
                                <Icon className="w-4 h-4" aria-hidden="true" />
                                {label}
                            </Button>
                        ))}
                    </div>

                    <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5">
                        {error && (
                            <div className="mb-4 rounded-lg bg-rose-500/10 border border-rose-500/20 px-3 py-2.5 text-sm text-rose-300" role="alert">
                                {error}
                            </div>
                        )}
                        {notice && !error && (
                            <div className="mb-4 rounded-lg bg-emerald-500/10 border border-emerald-500/20 px-3 py-2.5 text-sm text-emerald-300" role="status">
                                {notice}
                            </div>
                        )}

                        {tab === 'gatehouse' && (
                            <form
                                className="flex flex-col gap-4"
                                onSubmit={(e) => { e.preventDefault(); doGatehouseSignIn(); }}
                            >
                                <Input
                                    label="Sign-in email"
                                    type="email"
                                    autoComplete="username"
                                    value={ghEmail}
                                    onChange={(e) => setGhEmail(e.target.value)}
                                    placeholder="gatehouse.<estate>.<random>@woosh.dpdns.org"
                                    required
                                />
                                <Input
                                    label="Shift password"
                                    type="password"
                                    autoComplete="current-password"
                                    value={ghPassword}
                                    onChange={(e) => setGhPassword(e.target.value)}
                                    placeholder="Current shift password"
                                    required
                                />
                                <Button type="submit" disabled={busy} loading={busy} className="w-full">
                                    Sign in
                                </Button>
                                <p className="text-3xs text-slate-500 leading-relaxed">
                                    The identity and password rotate with every shift change — use the
                                    newest set from the credentials email. Shared gate tablets and PCs
                                    are supported; every sign-in is auditable.
                                </p>
                            </form>
                        )}

                        {tab === 'quick' && (
                            <form
                                className="flex flex-col gap-4"
                                onSubmit={(e) => { e.preventDefault(); doQuickLogin(); }}
                            >
                                <p className="text-sm text-slate-400 leading-relaxed">
                                    Guards on mobile devices: open the <strong className="text-slate-200">Shift
                                    Quick-Login Link</strong> the CSO sent — it signs you in without typing
                                    the password. Links are short-lived and die instantly when credentials
                                    cycle.
                                </p>
                                <Input
                                    label="Paste quick-login link"
                                    value={quickLink}
                                    onChange={(e) => setQuickLink(e.target.value)}
                                    placeholder="https://…/sentry?quick=…"
                                />
                                <Button type="submit" disabled={busy} loading={busy} className="w-full">
                                    Open link
                                </Button>
                            </form>
                        )}

                        {tab === 'cso' && (
                            <form
                                className="flex flex-col gap-4"
                                onSubmit={(e) => { e.preventDefault(); csoCodeSent ? doVerifyCsoCode() : doSendCsoCode(); }}
                            >
                                <Input
                                    label="Your registered email or phone"
                                    type="text"
                                    value={csoContact}
                                    onChange={(e) => { setCsoContact(e.target.value); setCsoCodeSent(false); }}
                                    placeholder="cso@estate.example / 0801…"
                                    required
                                />
                                {csoCodeSent && (
                                    <Input
                                        label="6-digit code"
                                        type="text"
                                        inputMode="numeric"
                                        maxLength={6}
                                        value={csoCode}
                                        onChange={(e) => setCsoCode(e.target.value.replace(/\D/g, ''))}
                                        placeholder="••••••"
                                        required
                                    />
                                )}
                                <Button type="submit" disabled={busy} loading={busy} className="w-full">
                                    {csoCodeSent ? 'Verify code' : 'Send code'}
                                </Button>
                                <p className="text-3xs text-slate-500 leading-relaxed">
                                    The code goes to the Chief Security Officer's registered email — valid
                                    for 10 minutes. If the contact is not registered, nothing is sent.
                                </p>
                            </form>
                        )}
                    </div>

                    {/* Self-service: Request Current Shift Credentials */}
                    <div className="mt-4 rounded-2xl bg-slate-900/60 border border-slate-800 p-5">
                        <p className="text-sm font-semibold text-slate-200 mb-1">
                            Lost the current credentials?
                        </p>
                        <p className="text-3xs text-slate-500 leading-relaxed mb-3">
                            If you are the estate's registered CSO, we will re-send the active gatehouse
                            sign-in with a fresh one-tap link to your verified email.
                        </p>
                        <form
                            className="flex flex-col gap-3 sm:flex-row"
                            onSubmit={(e) => { e.preventDefault(); doRequestCredentials(); }}
                        >
                            <div className="flex-1">
                                <Input
                                    aria-label="Your registered email or phone"
                                    label="Your registered email or phone"
                                    value={selfServiceContact}
                                    onChange={(e) => setSelfServiceContact(e.target.value)}
                                    placeholder="cso@estate.example / 0801…"
                                    required
                                />
                            </div>
                            <div className="sm:pt-6">
                                <Button type="submit" variant="outline" disabled={busy} loading={busy}>
                                    <MailIcon className="w-4 h-4 mr-1.5" aria-hidden="true" />
                                    Request current shift credentials
                                </Button>
                            </div>
                        </form>
                    </div>
                </div>
            </div>

            <footer className="relative z-10 py-4 text-center">
                <p className="text-3xs text-slate-600">Powered by PracticePro</p>
            </footer>
        </div>
    );
};

// ─── Shared header (sign-in + authenticated states) ───────────────────────
const SentryPortalHeader: React.FC<{
    session: SentryPortalSession | null;
    onSignOut: (() => void) | null;
    /** True inside the SENTRY PWA surface — the wordmark reads the product
     *  name (PracticePro Sentry); the plain /sentry link keeps SentryPass. */
    sentryPwaContext?: boolean;
}> = ({ session, onSignOut, sentryPwaContext = false }) => (
    <div className="relative z-10 flex-shrink-0 border-b border-slate-800/60">
        <div className="container mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
                <AtriumMark className="h-7 w-7" title="Atrium" />
                <span className="text-lg font-bold tracking-tight text-white">
                    {sentryPwaContext ? 'PracticePro Sentry' : 'SentryPass'}
                </span>
                <span className="font-mono text-2xs tracking-[0.18em] text-slate-500 mt-1 hidden sm:inline">
                    GATEHOUSE SECURITY
                </span>
            </div>
            {session ? (
                <div className="flex items-center gap-3 min-w-0">
                    <div className="hidden sm:flex flex-col items-end leading-tight min-w-0">
                        <span className="text-xs font-semibold text-slate-200 truncate max-w-[260px]">
                            {session.kind === 'cso'
                                ? 'CSO Security View'
                                : session.shiftLabel || 'Gatehouse'}
                        </span>
                        <span className="text-3xs text-slate-500 truncate max-w-[260px]">
                            {session.estateName || 'Estate'} · session ends {fmtDT(session.expiresAt)}
                        </span>
                    </div>
                    <Button variant="outline" size="sm" onClick={onSignOut ?? undefined}>
                        <ChevronLeftIcon className="w-4 h-4" aria-hidden="true" />
                        Sign out
                    </Button>
                </div>
            ) : (
                <a
                    href="/atrium"
                    onClick={(e) => {
                        if (isAppShell()) {
                            e.preventDefault();
                            openMainSiteExternal(websiteUrlForShell('/atrium'));
                        }
                    }}
                    target={isAppShell() ? '_blank' : undefined}
                    rel={isAppShell() ? 'noopener noreferrer' : undefined}
                    className="text-xs text-slate-400 hover:text-slate-200 transition-colors"
                >
                    Back to website
                </a>
            )}
        </div>
    </div>
);

export default SentryPortal;

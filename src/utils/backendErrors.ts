/**
 * backendErrors.ts — centralised error sanitisation and diagnostic codes
 * (owner brief, 2026-12-21: the outstanding Phase-5 task).
 *
 * WHY THIS EXISTS
 *   Two leaks shipped raw backend failures to end users:
 *   • the sign-in catch returned `Login error: <raw Convex message>` — while
 *     the deployment was disabled that meant visitors saw Convex's internal
 *     free-plan/billing text on the login form;
 *   • the signup catch fell through to `msg = e.message` for any unmapped
 *     failure — same leak.
 *   Both erode trust exactly where the product can least afford it: the
 *   anonymous funnel.
 *
 * THE CONTRACT
 *   • Raw error detail NEVER reaches a user-facing string. It is preserved
 *     only in `diagnosticHint`, for console.error/Sentry.
 *   • Every sanitised error carries a stable diagnostic code the user can
 *     quote to support (docs/ERROR_CODES.md is the single registry):
 *       ERR-AUTH-401 — authentication failure (sign-in/verification)
 *       ERR-NET-001  — the DEVICE has no network
 *       ERR-SVC-503  — the backend service is unavailable (outage, disabled
 *                      deployment, rate limit)
 *       ERR-SYS-500  — unexpected client/system failure
 *   • Authentication copy is ENUMERATION-SAFE: it never reveals whether the
 *     email or the password was wrong.
 *   • The device-online distinction matches UIContext's health poll
 *     (2026-12-21 recovery round): navigator.onLine === false is a DEVICE
 *     problem (ERR-NET-001); a fetch failure while the device reports
 *     connectivity is a BACKEND problem (ERR-SVC-503) — never "you're
 *     offline" when the service is what's down.
 *
 * Pure module — no React, no Convex, no clock. `deviceOnline` is injected so
 * tests are deterministic.
 */

export const BACKEND_ERROR_CODES = {
    AUTH: 'ERR-AUTH-401',
    PERMISSION: 'ERR-AUTH-403',
    SESSION: 'ERR-AUTH-SESSION',
    NETWORK: 'ERR-NET-001',
    SERVICE: 'ERR-SVC-503',
    SYSTEM: 'ERR-SYS-500',
} as const;

export type BackendErrorCode = (typeof BACKEND_ERROR_CODES)[keyof typeof BACKEND_ERROR_CODES];
export type BackendErrorKind = 'auth' | 'permission' | 'session' | 'network' | 'service' | 'system';

export interface SanitisedError {
    code: BackendErrorCode;
    kind: BackendErrorKind;
    /** Safe, user-facing message. Never contains server internals. */
    userMessage: string;
    /** Console/Sentry-only detail (truncated raw message). Never rendered. */
    diagnosticHint: string;
    /**
     * Deterministic safe reference (EP-xxxxxxxx): FNV-1a over code|raw text.
     * The SAME recurring failure yields the SAME reference across users and
     * time — correlatable in protected internal logs WITHOUT exposing Convex
     * request IDs. Shown on crash/recovery diagnostics screens.
     */
    referenceId: string;
}

export interface SanitiseOptions {
    /** Where the failure surfaced — tunes the copy, not the classification. */
    context?: 'sign-in' | 'sign-up' | 'general';
    /** Device connectivity at failure time. Defaults to navigator.onLine. */
    deviceOnline?: boolean;
}

/** Raw-message signals that the failure is a BACKEND/service problem. */
const SERVICE_SIGNALS: RegExp[] = [
    /free plan limits/i,
    /deployments?\s+(have|has)\s+been\s+disabled/i,
    /upgrade to a (pro|paid) plan/i,
    /server error/i,
    /request id:/i,
    /failed to fetch/i,
    /fetch failed/i,
    /load failed/i,
    /networkerror/i,
    /econn(refused|reset|aborted)/i,
    /enotfound/i,
    /etimedout|connection timed out/i,
    /websocket\s+(closed|error|failed)/i,
    /connection\s+(closed|refused|lost|reset)/i,
    /temporarily unavailable/i,
    /service unavailable/i,
    /internal server error/i,
    /too many requests/i,
    /over its request quota/i,
];

/** Raw-message signals that the failure is AUTHENTICATION. */
const AUTH_SIGNALS: RegExp[] = [
    /unauthenticated/i,
    /not authenticated/i,
    /authentication failed/i,
    /invalid\s+(email|password|credentials|code|session)/i,
    /incorrect\s+(email|password|code)/i,
    /wrong password/i,
    /unknown user|user not found|no such user/i,
    /account is locked|locked out|too many\s+(failed\s+)?(login\s+)?attempts/i,
];

/**
 * Session-expiry signals — DISTINCT from invalid credentials (owner brief's
 * diagnostic table): the resolution is a fresh sign-in, not a retry, and the
 * copy must not say "check your email and password". NOTE: the bare
 * "Unauthenticated" wrapper stays in AUTH_SIGNALS above (committed, pinned by
 * tests and the enumeration-safe uniform-copy contract); these are the
 * messages that SAY a session expired/ended/invalidated.
 */
const SESSION_SIGNALS: RegExp[] = [
    /session (?:has )?expired/i,
    /invalid session/i,
    /session token is invalid/i,
    /session is no longer valid/i,
    /your session has (?:ended|expired)/i,
    /a verified session is required/i,
    /please (?:sign|log) in again/i,
];

/**
 * Authorisation signals — the caller is authenticated but not permitted
 * (cross-firm guards, portal-role restrictions, admin-only actions).
 * Distinct from authentication: retrying cannot help, the resolution is an
 * access decision, not a password fix.
 */
const PERMISSION_SIGNALS: RegExp[] = [
    /unauthorised|unauthorized/i,
    /not authori[sz]ed/i,
    /permission denied/i,
    /belongs to a different firm/i,
    /does not match your session/i,
    /administrator privileges/i,
    /portal users do not have access/i,
];

const firstMatch = (text: string, signals: RegExp[]): RegExp | null => {
    for (const signal of signals) {
        if (signal.test(text)) return signal;
    }
    return null;
};

/**
 * FNV-1a 32-bit over `code|raw` → 8 hex chars. Deterministic by design: the
 * same recurring failure produces the same reference, so protected logs can
 * be grouped by reference WITHOUT carrying Convex request IDs.
 */
const referenceIdFor = (code: string, raw: string): string => {
    const input = `${code}|${raw}`;
    let hash = 0x811c9dc5;
    for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return `EP-${hash.toString(16).padStart(8, '0')}`;
};

const deviceReportsOnline = (): boolean => {
    try {
        return typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
    } catch {
        return true;
    }
};

const truncate = (text: string, max = 300): string => {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max)}…` : clean;
};

/**
 * Classify a raw failure and produce the safe user-facing error.
 *
 * Priority (first match wins):
 *   1. the device reports no network        → ERR-NET-001
 *   2. the message signals authentication   → ERR-AUTH-401
 *   3. the message signals backend/service  → ERR-SVC-503
 *   4. anything else                        → ERR-SYS-500
 */
export function sanitiseBackendError(error: unknown, options: SanitiseOptions = {}): SanitisedError {
    const { context = 'general', deviceOnline } = options;
    const raw = error instanceof Error ? error.message : String(error ?? '');
    const online = typeof deviceOnline === 'boolean' ? deviceOnline : deviceReportsOnline();
    const hint = `[raw] ${truncate(raw) || '(no message)'}`;

    // 1. The device itself reports no network — a device problem, whatever
    //    the transport claimed.
    if (!online) {
        return {
            code: BACKEND_ERROR_CODES.NETWORK,
            kind: 'network',
            userMessage: 'You appear to be offline. Check your internet connection and try again — anything unsaved stays on this device.',
            diagnosticHint: `[${BACKEND_ERROR_CODES.NETWORK}] device offline · ${hint}`,
            referenceId: referenceIdFor(BACKEND_ERROR_CODES.NETWORK, raw),
        };
    }

    // 2. Session expiry — DISTINCT from invalid credentials (owner brief's
    //    diagnostic table): the resolution is a fresh sign-in, and the copy
    //    must not ask the user to "check their password". Tested BEFORE auth
    //    so "session expired" is never read as a credential problem.
    const sessionSignal = firstMatch(raw, SESSION_SIGNALS);
    if (sessionSignal) {
        return {
            code: BACKEND_ERROR_CODES.SESSION,
            kind: 'session',
            userMessage: 'Your session has expired or is no longer valid. Please sign in again to continue.',
            diagnosticHint: `[${BACKEND_ERROR_CODES.SESSION}] matched ${sessionSignal} · ${hint}`,
            referenceId: referenceIdFor(BACKEND_ERROR_CODES.SESSION, raw),
        };
    }

    const authSignal = firstMatch(raw, AUTH_SIGNALS);
    if (authSignal) {
        return {
            code: BACKEND_ERROR_CODES.AUTH,
            kind: 'auth',
            // Enumeration-safe: never say WHICH factor failed; never echo the
            // server's wording (it can distinguish email-not-found).
            userMessage: context === 'sign-in' || context === 'sign-up'
                ? 'Sign-in failed. Please check your email and password, then try again.'
                : 'Authentication failed. Please sign in again and try once more.',
            diagnosticHint: `[${BACKEND_ERROR_CODES.AUTH}] matched ${authSignal} · ${hint}`,
            referenceId: referenceIdFor(BACKEND_ERROR_CODES.AUTH, raw),
        };
    }

    // 3. Authorisation — authenticated but not permitted. Retry cannot help;
    //    the resolution is an access decision, not a credential fix.
    const permissionSignal = firstMatch(raw, PERMISSION_SIGNALS);
    if (permissionSignal) {
        return {
            code: BACKEND_ERROR_CODES.PERMISSION,
            kind: 'permission',
            userMessage: "You don't have permission to perform this action. If you believe this is a mistake, contact your administrator.",
            diagnosticHint: `[${BACKEND_ERROR_CODES.PERMISSION}] matched ${permissionSignal} · ${hint}`,
            referenceId: referenceIdFor(BACKEND_ERROR_CODES.PERMISSION, raw),
        };
    }

    const serviceSignal = firstMatch(raw, SERVICE_SIGNALS);
    if (serviceSignal) {
        return {
            code: BACKEND_ERROR_CODES.SERVICE,
            kind: 'service',
            userMessage: context === 'sign-in' || context === 'sign-up'
                ? 'The PracticePro service is temporarily unavailable, so sign-in can\u2019t complete right now. Your account is unaffected — please try again in a few minutes.'
                : 'The PracticePro service is temporarily unavailable. Your data is safe — changes resume automatically when the service returns.',
            diagnosticHint: `[${BACKEND_ERROR_CODES.SERVICE}] matched ${serviceSignal} · ${hint}`,
            referenceId: referenceIdFor(BACKEND_ERROR_CODES.SERVICE, raw),
        };
    }

    return {
        code: BACKEND_ERROR_CODES.SYSTEM,
        kind: 'system',
        userMessage: 'Something went wrong on our side. Please try again in a moment.',
        diagnosticHint: `[${BACKEND_ERROR_CODES.SYSTEM}] unclassified · ${hint}`,
        referenceId: referenceIdFor(BACKEND_ERROR_CODES.SYSTEM, raw),
    };
}

/** Append the diagnostic code to a user-facing message (support can grep it). */
export function withErrorCode(userMessage: string, code: BackendErrorCode): string {
    return `${userMessage.replace(/\s*\(ERR-[A-Z]+-\d+\)\s*$/, '')} (${code})`;
}

// ─── Connectivity-banner gating (the owner brief: "closed on landing pages") ──

export interface ConnectivityBannerInput {
    /** A user object is present (signed in — including the offline-cache user). */
    authenticated: boolean;
    /** Device connectivity (navigator.onLine). */
    deviceOnline: boolean;
    /** The backend health check / heartbeats are failing while online. */
    backendUnreachable: boolean;
    /** The auth layer is serving cached data (utils/offlineBoot.ts). */
    servingOfflineCache: boolean;
}

export interface ConnectivityBannerDecision {
    /** Show the DEVICE-offline banner. */
    offline: boolean;
    /** Show the BACKEND-unreachable banner. */
    backend: boolean;
}

/**
 * Decide which connectivity banners may render.
 *
 * OWNER BRIEF (2026-12-21): anonymous visitors on the marketing/landing
 * surfaces must NEVER see an outage banner — a prospect who hasn't signed in
 * or up reads it as the product being broken, which connotes a lack of
 * trust. The banners exist for people USING the workspace: they appear only
 * for an authenticated user, and they disappear the moment the user signs
 * out (or the condition clears).
 *
 * At most ONE banner shows: the offline (cached-data) banner outranks the
 * backend banner — "you're working on saved data" already explains that
 * nothing can sync; stacking both is noise.
 */
export function shouldShowConnectivityBanners(input: ConnectivityBannerInput): ConnectivityBannerDecision {
    if (!input.authenticated) {
        return { offline: false, backend: false };
    }
    const offline = !input.deviceOnline || input.servingOfflineCache;
    const backend = input.backendUnreachable && input.deviceOnline && !offline;
    return { offline, backend };
}

// ─── Text choke point (toasts / interpolated messages) ──────────────────────

/**
 * Fingerprints that a RAW error/exception was INTERPOLATED into an
 * otherwise-innocent template string ("Login error: [CONVEX Q(...)] …").
 * Deliberately conservative: ordinary app copy that merely contains
 * "error", "failed", "billing" or "Free plan" (the app's own product copy)
 * passes through untouched.
 */
const INFRA_INTERPOLATION_SIGNALS: RegExp[] = [
    /\[convex/i,
    /convex\.(?:cloud|dev)/i,
    /\brequest\s*id\b/i,
    /support@convex\.dev/i,
    /\bdeployments?\s+(?:have|has|are|is)\s+(?:been\s+)?(?:disabled|paused)/i,
    /\b(?:failed to fetch|networkerror|network request failed)\b/i,
    /\bthrew an exception\b/i,
    /\bunauthenticated\b/i,
    /\bincorrect password\b/i,
    /\bat\s+[a-zA-Z_$][\w$.\-]*\s*\([^)]*\)/,
    /\bat\s+\S+:\d+:\d+/,
];

/**
 * Sanitise a plain text/interpolated message destined for the screen — the
 * single choke point every toast passes through (UIContext.addToast) and the
 * helper for any `"prefix: " + err.message` template.
 *
 * Clean app copy passes through UNCHANGED (toasts stay specific); any string
 * whose fingerprints show a raw error was interpolated into it is replaced
 * wholesale by the safe, coded copy for its classified condition. Non-string
 * values (React nodes) are returned untouched.
 */
export function sanitiseUserText<T>(text: T, options?: { deviceOnline?: boolean }): T {
    if (typeof text !== 'string') return text;
    if (!INFRA_INTERPOLATION_SIGNALS.some((signal) => signal.test(text))) return text;
    const sanitised = sanitiseBackendError(text, { deviceOnline: options?.deviceOnline });
    return withErrorCode(sanitised.userMessage, sanitised.code) as unknown as T;
}

// ─── Boundary diagnostics (crash/recovery screens) ───────────────────────────

export interface BoundaryDiagnostics {
    code: BackendErrorCode;
    referenceId: string;
    /** Production-safe text: code + reference + time + URL. Never raw detail. */
    productionText: string;
    /** Development-only text: the raw message + stacks for the console audience. */
    rawDevText: string;
}

/**
 * Diagnostics block for the error boundaries. Production shows ONLY the
 * deterministic code + safe reference (correlatable to protected internal
 * logs — Sentry captures / diagnosticHint console lines — without exposing
 * Convex request IDs, stack traces or deployment identifiers); development
 * keeps the full raw log for the developer audience.
 */
export function boundaryDiagnostics(
    error: unknown,
    componentStack?: string | null,
    options?: { deviceOnline?: boolean }
): BoundaryDiagnostics {
    const sanitised = sanitiseBackendError(error, { deviceOnline: options?.deviceOnline });
    const raw = error instanceof Error ? error.message : String(error ?? '');
    const now = new Date().toISOString();
    const url = typeof window !== 'undefined' && window.location ? window.location.href : 'n/a';
    const productionText = [
        `Diagnostic code: ${sanitised.code}`,
        `Reference: ${sanitised.referenceId}`,
        `Time: ${now}`,
        `URL: ${url}`,
        componentStack ? 'Component stack is retained in protected telemetry under this reference.' : '',
    ].filter(Boolean).join('\n');
    const rawDevText = [
        raw,
        error instanceof Error && error.stack ? '\n\n' + error.stack.slice(0, 500) : '',
        componentStack ? '\n\nComponent Stack:\n' + componentStack.slice(0, 300) : '',
    ].join('');
    return { code: sanitised.code, referenceId: sanitised.referenceId, productionText, rawDevText };
}

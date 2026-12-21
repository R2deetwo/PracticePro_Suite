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
    NETWORK: 'ERR-NET-001',
    SERVICE: 'ERR-SVC-503',
    SYSTEM: 'ERR-SYS-500',
} as const;

export type BackendErrorCode = (typeof BACKEND_ERROR_CODES)[keyof typeof BACKEND_ERROR_CODES];
export type BackendErrorKind = 'auth' | 'network' | 'service' | 'system';

export interface SanitisedError {
    code: BackendErrorCode;
    kind: BackendErrorKind;
    /** Safe, user-facing message. Never contains server internals. */
    userMessage: string;
    /** Console/Sentry-only detail (truncated raw message). Never rendered. */
    diagnosticHint: string;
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
    /session expired/i,
    /invalid session/i,
];

const firstMatch = (text: string, signals: RegExp[]): RegExp | null => {
    for (const signal of signals) {
        if (signal.test(text)) return signal;
    }
    return null;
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
        };
    }

    return {
        code: BACKEND_ERROR_CODES.SYSTEM,
        kind: 'system',
        userMessage: 'Something went wrong on our side. Please try again in a moment.',
        diagnosticHint: `[${BACKEND_ERROR_CODES.SYSTEM}] unclassified · ${hint}`,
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

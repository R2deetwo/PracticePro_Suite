/**
 * clientErrorTelemetry — the frontend's voice in the SAME observability
 * channel the backend already uses (intelligence round, 2026-12-23).
 *
 * WHY: backend failures land in error_events via observability.logError
 * and the founder sees them in SystemStatus — but with no
 * VITE_SENTRY_DSN configured (a deliberate vendor-free posture), every
 * PRODUCTION CLIENT error died in the browser console and nothing else.
 * A crashing workspace looked identical to a quiet one. This module
 * closes that blind spot: window errors and unhandled promise rejections
 * flow (verified-session-gated, truncated, deduplicated) into
 * error_events scope 'client', through the observability:reportClientError
 * mutation — the founder dashboard needs ZERO changes to show them
 * (getSystemErrors already reads every scope).
 *
 * PRIVACY ENVELOPE (enforced before the send, re-enforced server-side):
 *   - error name + message + stack only. NO document/matter/record
 *     content, NO visitor/resident personal data, NO bearer tokens.
 *   - the only navigation context is the route PATHNAME (query strings
 *     and hashes stripped — they can carry tokens or search terms).
 *   - stacks are truncated to 1500 chars, messages to 600, name to 120,
 *     context JSON to 800.
 *
 * RELIABILITY POSTURE (same as usageTelemetry.ts):
 *   - fire-and-forget; failures are swallowed by design;
 *   - production-only sends (dev/test sessions never pollute the
 *     founder's error board);
 *   - bounded: max 20 reports per session, per-fingerprint 30-second
 *     throttle client-side + a 5-minute identical-fingerprint suppression
 *     server-side (a render-loop error reports once, not fifty times);
 *   - errors in the error reporter itself can never recurse or throw.
 */

import { convexUrlFromEnv } from './convexEnv';

const CONVEX_URL: string = convexUrlFromEnv();

/** Emit only in production builds (mirrors usageTelemetry.ts). */
const IS_PRODUCTION = Boolean((import.meta as any).env?.PROD);

const MAX_REPORTS_PER_SESSION = 20;
const FINGERPRINT_THROTTLE_MS = 30_000;
const MAX_FINGERPRINTS_TRACKED = 50;

interface ClientErrorConfig {
    sessionToken: string;
}

let config: ClientErrorConfig | null = null;
let sessionReportCount = 0;
const recentFingerprints = new Map<string, number>();
let installed = false;
let cleanupListeners: (() => void) | null = null;
let inFlight = false;

/** Bind to the signed-in staff session (called from AuthContext's identity
 *  effect, next to configureUsageTelemetry). Cleared on sign-out. */
export function configureClientErrorTelemetry(cfg: ClientErrorConfig): void {
    if (!cfg?.sessionToken) return;
    config = { sessionToken: cfg.sessionToken };
}

/** Drop the binding (sign-out / identity change). Errors seen while
 *  unbound are not reported. */
export function clearClientErrorTelemetry(): void {
    config = null;
}

/** Stable short fingerprint of name+message — the dedupe key both sides
 *  use. Not cryptographic: it only needs to group identical failures. */
export function fingerprintFor(name: string, message: string): string {
    const seed = `${name}|${message}`;
    let h = 5381;
    for (let i = 0; i < seed.length; i++) {
        h = ((h << 5) + h + seed.charCodeAt(i)) | 0;
    }
    return (h >>> 0).toString(36);
}

/** Route context — pathname only (query/hash stripped). */
function routePath(): string {
    try {
        return String(window.location?.pathname || '/').slice(0, 120);
    } catch {
        return '/';
    }
}

/** Core reporter. Safe by construction: every step is guarded, the send
 *  is fire-and-forget, and re-entrancy is blocked. */
function reportNow(
    name: string,
    message: string,
    stack?: string,
    extraContext?: Record<string, unknown>,
): void {
    try {
        if (!config) return;
        if (sessionReportCount >= MAX_REPORTS_PER_SESSION) return;
        const truncatedName = String(name || 'unknown').slice(0, 120);
        const truncatedMessage = String(message || '').slice(0, 600) || 'unknown error';
        const fingerprint = fingerprintFor(truncatedName, truncatedMessage);

        const last = recentFingerprints.get(fingerprint);
        const now = Date.now();
        if (last && now - last < FINGERPRINT_THROTTLE_MS) return;
        if (recentFingerprints.size > MAX_FINGERPRINTS_TRACKED) recentFingerprints.clear();
        recentFingerprints.set(fingerprint, now);
        sessionReportCount++;

        if (!IS_PRODUCTION || inFlight) return;
        inFlight = true;

        let context = '';
        try {
            context = JSON.stringify({ route: routePath(), ...(extraContext || {}) }).slice(0, 800);
        } catch {
            context = '{"contextError":"unserializable"}';
        }

        // Fire-and-forget — analytics must never break the app, and a
        // failing reporter must never make the original error worse.
        fetch(`${CONVEX_URL}/api/mutation`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                path: 'observability:reportClientError',
                args: {
                    sessionToken: config.sessionToken,
                    name: truncatedName,
                    message: truncatedMessage,
                    stack: stack ? String(stack).slice(0, 1500) : undefined,
                    context,
                    severity: 'error',
                    fingerprint,
                },
            }),
            keepalive: true,
        }).catch(() => {}).finally(() => { inFlight = false; });
    } catch {
        /* never surface telemetry failures */
    }
}

/** Manual report hook — used by GlobalErrorBoundary's componentDidCatch
 *  (React render errors often never reach window.onerror). */
export function reportClientError(
    name: string,
    error: unknown,
    extraContext?: Record<string, unknown>,
): void {
    const err = error as { message?: string; stack?: string } | null | undefined;
    reportNow(
        name,
        err?.message || String(error || 'unknown error'),
        err?.stack,
        extraContext,
    );
}

/** Install the global listeners (window error + unhandled rejection).
 *  Wired ONCE from main.tsx, next to initSentry. Idempotent: a second
 *  call returns the SAME cleanup (never a double registration).
 *  Returns the cleanup. */
export function installClientErrorTelemetry(): () => void {
    if (installed || typeof window === 'undefined') return cleanupListeners ?? (() => {});
    installed = true;

    const onError = (event: ErrorEvent) => {
        reportNow('window.error', event?.message || 'unknown error', event?.error?.stack, {
            line: typeof event?.lineno === 'number' ? event.lineno : undefined,
        });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
        const reason = event?.reason as { message?: string; stack?: string } | undefined;
        reportNow('unhandledrejection', reason?.message || String(reason || 'unhandled rejection'), reason?.stack);
    };

    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    cleanupListeners = () => {
        window.removeEventListener('error', onError);
        window.removeEventListener('unhandledrejection', onRejection);
        installed = false;
        cleanupListeners = null;
    };
    return cleanupListeners;
}

/** Test-only reset (never used by the app). */
export function __resetClientErrorTelemetryForTests(): void {
    config = null;
    sessionReportCount = 0;
    recentFingerprints.clear();
    inFlight = false;
    if (cleanupListeners) cleanupListeners();
}

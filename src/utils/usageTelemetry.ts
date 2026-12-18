/**
 * usageTelemetry — the D15 minimal usage-event set (owner-approved, doc 04
 * §10 / §13). This is the evidence engine the simplification programme was
 * missing: until now every "who uses it / how often" judgement in the
 * product docs was honestly labelled "architectural inference" because no
 * adoption signal existed. This module makes the signal exist.
 *
 * Design contract (doc 04 §10, honoured verbatim):
 *   - Events limited to: nav item opens, Settings tab opens, Financials tab
 *     opens, Help section opens. NO content, NO record ids, NO free text —
 *     the only property ever sent is the module/tab NAME.
 *   - Staff-gated: events ride the existing `analytics:trackEvent` Convex
 *     mutation (requireStaffCaller + same-firm assertion server-side), so
 *     nothing is emitted for portal users or unauthenticated visitors.
 *   - Consent posture: the sender is the signed-in staff member's own
 *     session token (the same identity the app already uses for every
 *     query); no third-party vendor, no new cookie, no PostHog dependency.
 *   - Fire-and-forget: a small in-memory queue flushes on an idle timer and
 *     on page-hide. Analytics must never break, block, or retry-storm the
 *     app — failures are swallowed by design.
 *
 * The stored rows land in `analytics_events` (firm-scoped), where the
 * founder-side `getModuleUsageSummary` query aggregates them into the
 * real "Evidence" counts the next proposal round will cite.
 */

const CONVEX_URL: string =
    (import.meta as any).env?.VITE_CONVEX_URL || 'https://gregarious-malamute-537.convex.cloud';

/** Emit only in production builds — dev/test sessions must never pollute
 *  the firm analytics ledger (same posture as utils/analytics.ts). */
const IS_PRODUCTION = Boolean((import.meta as any).env?.PROD);

/** The D15-approved nav surface allowlist — top-level destinations only.
 *  Detail views, modals, portals and marketing routes never emit. */
export const MODULE_OPEN_VIEWS: readonly string[] = [
    'dashboard', 'matters', 'documents', 'research', 'indexer',
    'properties', 'residents', 'operations',
    'tasks', 'messaging', 'calendar', 'contacts',
    'billing', 'reporting', 'archive', 'help', 'settings',
];

interface TelemetryConfig {
    firmId: string;
    userId: string;
    sessionToken?: string;
}

let config: TelemetryConfig | null = null;
const queue: { event: string; properties: Record<string, unknown> }[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

const FLUSH_DELAY_MS = 8_000;
const MAX_QUEUE = 25;

/** Bind the tracker to the current signed-in staff session. Called from
 *  AuthContext's identity effect; cleared on sign-out. */
export function configureUsageTelemetry(cfg: TelemetryConfig): void {
    if (!cfg?.firmId || !cfg?.userId) return;
    config = { firmId: cfg.firmId, userId: cfg.userId, sessionToken: cfg.sessionToken };
}

/** Drop the session binding and any queued events (sign-out / identity
 *  change). Nothing is sent for a cleared session. */
export function clearUsageTelemetry(): void {
    config = null;
    queue.length = 0;
    if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
    }
}

/**
 * Emit one `module_open` event. `module` is a NAME ONLY — either a
 * top-level view id from the allowlist (nav opens) or a dotted
 * surface-tab name (e.g. `settings.billing`, `billing.invoices`,
 * `help.troubleshooting`). Anything outside the allowlist and any dotted
 * name over 64 chars is silently dropped (defence against accidental
 * content leakage into the telemetry stream).
 */
export function trackModuleOpen(module: string): void {
    if (!config) return; // not signed in as staff — nothing to attach the event to
    if (typeof module !== 'string' || module.length === 0 || module.length > 64) return;
    if (module.includes('.') ? !/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/.test(module) : !MODULE_OPEN_VIEWS.includes(module)) return;

    queue.push({ event: 'module_open', properties: { module } });
    if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);

    if (!flushTimer) {
        flushTimer = setTimeout(flushQueue, FLUSH_DELAY_MS);
    }
}

/** Flush now (used by the page-hide hook and by tests). */
export function flushUsageTelemetry(): void {
    if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
    }
    flushQueue();
}

function flushQueue(): void {
    if (!config || queue.length === 0) return;
    const batch = queue.splice(0, queue.length);
    // Production gate sits on the SEND, not the queue, so the queueing
    // behaviour stays unit-testable in every environment.
    if (!IS_PRODUCTION) return;
    for (const item of batch) {
        try {
            // Fire-and-forget — exactly the posture App.tsx's page_view
            // tracker uses. Silent fail: analytics must never break the app.
            fetch(`${CONVEX_URL}/api/mutation`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    path: 'analytics:trackEvent',
                    args: {
                        firmId: config.firmId,
                        userId: config.userId,
                        sessionToken: config.sessionToken,
                        event: item.event,
                        properties: item.properties,
                    },
                }),
                keepalive: true,
            }).catch(() => {});
        } catch {
            /* never surface telemetry failures */
        }
    }
}

/** Page-hide flush — wired once from App.tsx so queued events survive a
 *  tab/app close inside the flush window. */
export function installUsageTelemetryFlushHooks(): () => void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
    const onHide = () => flushUsageTelemetry();
    const onVisibility = () => {
        if (document.visibilityState === 'hidden') onHide();
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
        window.removeEventListener('pagehide', onHide);
        document.removeEventListener('visibilitychange', onVisibility);
    };
}

/** Test-only reset (never used by the app). */
export function __resetUsageTelemetryForTests(): void {
    clearUsageTelemetry();
}

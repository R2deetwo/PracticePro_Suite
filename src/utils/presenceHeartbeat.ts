/**
 * presenceHeartbeat.ts — the PRESENCE heartbeat scheduler (2026-12-21
 * resource round).
 *
 * WHAT CHANGED AND WHY
 *   The old heartbeat ran every 20 seconds in every tab — ~4,320 mutations
 *   per continuously open tab per day, multiplied by the number of tabs, and
 *   every write recomputed every peer's getActivePeers subscription. This
 *   module owns the cadence instead:
 *
 *   • 60-second cadence (PRESENCE_HEARTBEAT_INTERVAL_MS), matching the
 *     server-side write-skip margin in convex/myFunctions.ts (sendHeartbeat);
 *   • hidden tabs DO NOT pulse — background tabs are not "active presence",
 *     and pulsing from them multiplied the same user's writes by tab count;
 *   • a tab that becomes visible pulses immediately (so presence returns
 *     without waiting a full interval);
 *   • visible tabs coordinate through a BroadcastChannel when available: a
 *     tab that heard a pulse from another tab of the SAME app within the
 *     dedupe window stays quiet — two side-by-side windows no longer double
 *     the writes (the server-side skip also guards this);
 *   • timers and listeners are cleaned up by stop() — no duplicate timers
 *     when the effect re-runs.
 *
 * Pure scheduling — no Convex import, no UI import — so the cadence, the
 * hidden-tab rule, the visibility kick and the cross-tab dedupe are all
 * unit-testable with fake timers and stubs.
 */

/** The heartbeat cadence (ms). One pulse per minute per active tab. */
export const PRESENCE_HEARTBEAT_INTERVAL_MS = 60_000;

/**
 * How long a tab stays quiet after hearing another tab pulse (ms). Longer
 * than the cadence, so the "one active tab" assumption holds; short enough
 * that a crashed leader is replaced within two minutes.
 */
export const PRESENCE_CROSS_TAB_DEDUPE_MS = 90_000;

export interface PresenceHeartbeatDeps {
    now(): number;
    /** True when the tab is hidden (background) — hidden tabs never pulse. */
    isHidden(): boolean;
    /** Subscribe to visibility changes; returns an unsubscribe function. */
    onVisibilityChange(handler: () => void): () => void;
    /** BroadcastChannel-like transport, or null when unavailable. */
    channel: {
        postMessage(data: unknown): void;
        close(): void;
        set onmessage(handler: ((ev: { data?: unknown }) => void) | null);
    } | null;
    setInterval(handler: () => void, ms: number): unknown;
    clearInterval(handle: unknown): void;
}

const defaultDeps = (): PresenceHeartbeatDeps => ({
    now: () => Date.now(),
    isHidden: () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
    onVisibilityChange: (handler) => {
        if (typeof document === 'undefined') return () => { };
        document.addEventListener('visibilitychange', handler);
        return () => document.removeEventListener('visibilitychange', handler);
    },
    channel: typeof BroadcastChannel !== 'undefined'
        ? (new BroadcastChannel('practicepro-presence') as unknown as PresenceHeartbeatDeps['channel'])
        : null,
    setInterval: (handler, ms) => setInterval(handler, ms),
    clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
});

export interface PresenceHeartbeatHandle {
    stop(): void;
}

/**
 * Start the presence heartbeat. The FIRST pulse fires only when the tab is
 * visible (a backgrounded tab rejoins via the visibility kick, so a hidden
 * tab starting up costs nothing). Returns a handle whose stop() undoes
 * everything — call it in the effect cleanup.
 */
export function startPresenceHeartbeat(
    pulse: () => void,
    overrides: Partial<PresenceHeartbeatDeps> = {},
): PresenceHeartbeatHandle {
    const deps: PresenceHeartbeatDeps = { ...defaultDeps(), ...overrides };
    let stopped = false;
    let lastHeardOtherTab = -Infinity;

    if (deps.channel) {
        deps.channel.onmessage = (ev) => {
            const ts = (ev?.data as any)?.t;
            if (typeof ts === 'number') lastHeardOtherTab = deps.now();
        };
    }

    const shouldPulse = (): boolean => {
        if (stopped) return false;
        if (deps.isHidden()) return false;
        if (deps.now() - lastHeardOtherTab < PRESENCE_CROSS_TAB_DEDUPE_MS) return false;
        return true;
    };

    const tick = () => {
        if (!shouldPulse()) return;
        if (deps.channel) {
            try { deps.channel.postMessage({ t: deps.now() }); } catch { /* channel closed */ }
        }
        pulse();
    };

    // Initial pulse — only from a visible tab.
    tick();

    // Visibility kick: coming back to the foreground is exactly when presence
    // must refresh immediately (the tab was silent while hidden).
    const unsubscribe = deps.onVisibilityChange(() => {
        if (!deps.isHidden()) tick();
    });

    const handle = deps.setInterval(tick, PRESENCE_HEARTBEAT_INTERVAL_MS);

    return {
        stop(): void {
            if (stopped) return;
            stopped = true;
            unsubscribe();
            deps.clearInterval(handle);
            if (deps.channel) {
                try {
                    deps.channel.onmessage = null;
                    deps.channel.close();
                } catch { /* already closed */ }
            }
        },
    };
}

export default { startPresenceHeartbeat, PRESENCE_HEARTBEAT_INTERVAL_MS, PRESENCE_CROSS_TAB_DEDUPE_MS };

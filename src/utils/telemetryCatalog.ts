/**
 * telemetryCatalog.ts — CLIENT MIRROR of convex/telemetryCatalog.ts.
 *
 * MIRROR CONTRACT: this file must stay identical to convex/telemetryCatalog.ts
 * (same pattern as src/constants/tiers.ts ↔ convex/planCatalog.ts).
 * tests/unit/telemetryCatalogParity.test.ts compares the two files textually
 * modulo the header comment, and pins the behavioural constants.
 *
 * The client uses the same gates BEFORE queueing so bad events are dropped
 * at the emitter (zero server round-trip), while the server re-validates
 * everything (the client gate is an optimization, never the security
 * boundary — the boundary is analytics:trackEvents server-side validation).
 */

/** Names already shipped before this catalog existed — frozen forever. */
export const LEGACY_EVENT_NAMES: readonly string[] = [
    'module_open',   // D15 adoption signal (usageTelemetry.ts)
    'page_view',     // public marketing funnel (App.tsx, anonymous-safe)
];

/** The one legacy PREFIX rule: admin actions are recorded as
 *  "ADMIN ACTION: <what>" by founderMetrics.logAdminAction and consumed
 *  by getAdminActionLog. Enforced as a prefix, not a full name. */
export const ADMIN_ACTION_EVENT_PREFIX = 'ADMIN ACTION:';

/** New canonical events must match: lowercase snake_case, 3–48 chars,
 *  digits allowed after the first letter (e.g. session_start, export_run). */
export const CANONICAL_EVENT_PATTERN = /^[a-z][a-z0-9_]{2,47}$/;

/** Maximum serialized size of one event's properties (defence in depth
 *  against accidental payload bloat; legitimate events stay far below). */
export const MAX_PROPERTIES_JSON_BYTES = 1024;

export const MAX_BATCH_EVENTS = 25;
export const MAX_EVENT_NAME_LENGTH = 64;

/**
 * Event-name gate (ONE text in both mirror halves — the server applies it
 * before any write, the client applies it at the emitter as an
 * optimization; the security boundary is always the server).
 * Accepts: legacy names, the admin-action prefix rule, and strict
 * canonical snake_case. Everything else is rejected.
 */
export function isValidTelemetryEventName(event: string): boolean {
    if (typeof event !== 'string' || event.length === 0) return false;
    if (event.length > MAX_EVENT_NAME_LENGTH) return false;
    if ((LEGACY_EVENT_NAMES as readonly string[]).includes(event)) return true;
    if (event.startsWith(ADMIN_ACTION_EVENT_PREFIX) && event.length <= MAX_EVENT_NAME_LENGTH) return true;
    return CANONICAL_EVENT_PATTERN.test(event);
}

/**
 * Properties gate: must be a plain object, JSON-serializable
 * within MAX_PROPERTIES_JSON_BYTES, shallow-writable keys only, and never
 * carry long free text (any string value is bounded; this is a counter
 * telemetry stream, not a content store).
 */
export function areTelemetryPropertiesValid(properties: unknown): boolean {
    if (properties === null || properties === undefined) return true;
    if (typeof properties !== 'object' || Array.isArray(properties)) return false;
    let serialized: string;
    try {
        serialized = JSON.stringify(properties);
    } catch {
        return false; // non-serializable (circular, BigInt, …) — reject
    }
    if (serialized.length > MAX_PROPERTIES_JSON_BYTES) return false;
    for (const value of Object.values(properties as Record<string, unknown>)) {
        if (typeof value === 'string' && value.length > 128) return false;
        if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
            // one nested object level is allowed (module/tab groups) — but
            // its values must be primitives; deeper structures are rejected
            for (const inner of Object.values(value as Record<string, unknown>)) {
                if (inner !== null && typeof inner === 'object') return false;
                if (typeof inner === 'string' && inner.length > 128) return false;
            }
        }
    }
    return true;
}

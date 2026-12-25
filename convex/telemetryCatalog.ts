/**
 * telemetryCatalog.ts — the unified PracticePro telemetry event catalog
 * (intelligence round, 2026-12-23).
 *
 * WHY THIS EXISTS: until this round the event ledger (analytics_events)
 * accepted any string as an event name, so the handful of emitters
 * ('module_open', 'page_view', 'User Logout', 'ADMIN ACTION:…') grew
 * organically with no contract. This catalog is the naming + validation
 * contract for the shared intelligence foundation:
 *
 *   1. LEGACY_EVENT_NAMES — the names already live in the ledger and in
 *      founder-side consumers. They stay exactly as they are (renaming
 *      them would break getModuleUsageSummary, getAdminActionLog and the
 *      D15 evidence column). New emitters must NOT add to this list.
 *   2. Canonical NEW event names use strict snake_case
 *      (CANONICAL_EVENT_PATTERN). The legacy free-form names are the
 *      documented exception.
 *   3. validateTelemetryEventName / validateTelemetryProperties are the
 *      SINGLE server-side gate for batch ingestion (analytics:trackEvents)
 *      — bounded names, shallow bounded properties, no content.
 *
 * PRIVACY ENVELOPE (mirrors doc 04 §10 / usageTelemetry.ts, now
 * enforced server-side too): events are COUNTERS about product usage —
 * names, module/tab names and small numeric/string labels only. Record
 * ids, document content, message bodies, legal-matter substance, visitor
 * personal data and free-text of any kind are forbidden in properties.
 *
 * MIRROR CONTRACT: src/utils/telemetryCatalog.ts must stay identical
 * (same pattern as src/constants/tiers.ts ↔ convex/planCatalog.ts).
 * tests/unit/telemetryCatalogParity.test.ts pins this.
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

// ─── SERVER-ONLY SECTION (below this marker the mirror intentionally
// ─── diverges; the parity test compares everything ABOVE the marker) ────

/** Server-side product attribution — resolved from the firms record,
 *  NEVER from client args (mirror of the normalized product identity
 *  used by the product-surface gate). */
export type TelemetryProduct = 'vega' | 'atrium' | 'komplete' | 'public';

export function normalizeProduct(firmsProduct: string | undefined): TelemetryProduct {
    switch (firmsProduct) {
        case 'legal':
        case 'vega':
            return 'vega';
        case 'property':
        case 'atrium':
            return 'atrium';
        case 'unified':
        case 'komplete':
            return 'komplete';
        default:
            return 'public';
    }
}

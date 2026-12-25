/**
 * telemetryCatalogParity.test.ts — the unified telemetry catalog contract
 * (intelligence round, 2026-12-23).
 *
 * Pins:
 *   1. the convex ↔ src mirror is IDENTICAL from the first export down
 *      (same pattern as tiers.ts ↔ planCatalog.ts);
 *   2. the naming gates accept exactly the legacy names + strict
 *      snake_case + the ADMIN ACTION prefix rule, reject everything else;
 *   3. the properties envelope is a COUNTER envelope — plain objects,
 *      ≤1KB serialized, bounded strings, one nesting level, no arrays as
 *      the root, no unserializable values;
 *   4. product normalization maps every firms.product spelling to the
 *      canonical product id and falls through to 'public'.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    LEGACY_EVENT_NAMES,
    ADMIN_ACTION_EVENT_PREFIX,
    CANONICAL_EVENT_PATTERN,
    MAX_PROPERTIES_JSON_BYTES,
    MAX_BATCH_EVENTS,
    MAX_EVENT_NAME_LENGTH,
    isValidTelemetryEventName,
    areTelemetryPropertiesValid,
    normalizeProduct,
} from '../../convex/telemetryCatalog';
import {
    isValidTelemetryEventName as clientIsValidName,
    areTelemetryPropertiesValid as clientArePropsValid,
} from '../../src/utils/telemetryCatalog';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(resolve(here, p), 'utf8');

const serverSource = read('../../convex/telemetryCatalog.ts');
const clientSource = read('../../src/utils/telemetryCatalog.ts');

/** The SHARED region runs from the first export to the server-only
 *  marker; the client file ends there, the server file continues with
 *  normalizeProduct (server-side product attribution has no client use).
 *  Trailing whitespace is trimmed before comparing — the shared BODY must
 *  be identical. */
const SERVER_ONLY_MARKER = '// ─── SERVER-ONLY SECTION';
const sharedRegion = (src: string) => {
    const start = src.indexOf('export const LEGACY_EVENT_NAMES');
    expect(start).toBeGreaterThan(0);
    const end = src.indexOf(SERVER_ONLY_MARKER);
    return (end > start ? src.slice(start, end) : src.slice(start)).trimEnd();
};

const serverShared = sharedRegion(serverSource);
const clientShared = sharedRegion(clientSource);

const fromFirstExport = (src: string) => {
    const idx = src.indexOf('export const LEGACY_EVENT_NAMES');
    expect(idx).toBeGreaterThan(0);
    return src.slice(idx);
};

describe('telemetry catalog: the mirror contract', () => {
    it('convex and src catalogs are identical across the shared region', () => {
        expect(clientShared).toBe(serverShared);
    });

    it('the server-only section (normalizeProduct) lives BELOW the marker and is never mirrored', () => {
        expect(serverSource).toContain(SERVER_ONLY_MARKER);
        expect(clientSource).not.toContain('normalizeProduct');
        expect(serverSource).toContain("export type TelemetryProduct = 'vega' | 'atrium' | 'komplete' | 'public'");
    });
});

describe('telemetry catalog: frozen legacy surface', () => {
    it('contains exactly the two names already live in the ledger', () => {
        expect(LEGACY_EVENT_NAMES).toEqual(['module_open', 'page_view']);
    });

    it('the admin-action prefix is the documented one', () => {
        expect(ADMIN_ACTION_EVENT_PREFIX).toBe('ADMIN ACTION:');
    });
});

describe('telemetry catalog: the name gate', () => {
    it('accepts the legacy names verbatim', () => {
        for (const name of LEGACY_EVENT_NAMES) {
            expect(isValidTelemetryEventName(name)).toBe(true);
            expect(clientIsValidName(name)).toBe(true);
        }
    });

    it('accepts the legacy admin-action prefix rule', () => {
        expect(isValidTelemetryEventName('ADMIN ACTION: suspended user u1')).toBe(true);
        expect(isValidTelemetryEventName('ADMIN ACTION:')).toBe(true);
    });

    it('accepts strict canonical snake_case', () => {
        expect(isValidTelemetryEventName('session_start')).toBe(true);
        expect(isValidTelemetryEventName('export_run')).toBe(true);
        expect(isValidTelemetryEventName('draft2pdf_conversion')).toBe(true);
    });

    it('rejects camelCase, spaces, slashes, junk and oversize names', () => {
        expect(isValidTelemetryEventName('ModuleOpen')).toBe(false);
        expect(isValidTelemetryEventName('module open')).toBe(false);
        expect(isValidTelemetryEventName('module/open')).toBe(false);
        expect(isValidTelemetryEventName('DROP TABLE users')).toBe(false);
        expect(isValidTelemetryEventName('')).toBe(false);
        expect(isValidTelemetryEventName('a'.repeat(MAX_EVENT_NAME_LENGTH + 1))).toBe(false);
        expect(isValidTelemetryEventName('x'.repeat(49))).toBe(false); // > canonical 48 max
    });

    it('rejects non-string input', () => {
        expect(isValidTelemetryEventName(undefined as any)).toBe(false);
        expect(isValidTelemetryEventName(null as any)).toBe(false);
        expect(isValidTelemetryEventName(42 as any)).toBe(false);
    });

    it('the canonical pattern itself is anchored and strict', () => {
        expect(CANONICAL_EVENT_PATTERN.test('session_start')).toBe(true);
        expect(CANONICAL_EVENT_PATTERN.test('_session')).toBe(false);
        expect(CANONICAL_EVENT_PATTERN.test('Session_Start')).toBe(false);
    });
});

describe('telemetry catalog: the properties envelope (counter, not content)', () => {
    it('accepts the real module_open payload', () => {
        expect(areTelemetryPropertiesValid({ module: 'billing.invoices' })).toBe(true);
        expect(areTelemetryPropertiesValid({})).toBe(true);
        expect(areTelemetryPropertiesValid(undefined)).toBe(true);
    });

    it('rejects oversized payloads (beyond 1KB serialized)', () => {
        const big = { pad: 'x'.repeat(MAX_PROPERTIES_JSON_BYTES) };
        expect(areTelemetryPropertiesValid(big)).toBe(false);
    });

    it('rejects long free-text string values (content leak defence)', () => {
        expect(areTelemetryPropertiesValid({ note: 'a'.repeat(129) })).toBe(false);
        expect(areTelemetryPropertiesValid({ note: 'a'.repeat(128) })).toBe(true);
    });

    it('rejects arrays as the root and nesting beyond one level', () => {
        expect(areTelemetryPropertiesValid(['module_open'])).toBe(false);
        expect(areTelemetryPropertiesValid({ a: { b: { c: 1 } } })).toBe(false);
        expect(areTelemetryPropertiesValid({ a: { b: 1 } })).toBe(true);
    });

    it('rejects unserializable values', () => {
        const circular: any = {};
        circular.self = circular;
        expect(areTelemetryPropertiesValid(circular)).toBe(false);
    });

    it('rejects non-object roots', () => {
        expect(areTelemetryPropertiesValid('module_open')).toBe(false);
        expect(areTelemetryPropertiesValid(42)).toBe(false);
    });

    it('the client mirror enforces the identical envelope', () => {
        expect(clientArePropsValid({ module: 'settings.billing' })).toBe(true);
        expect(clientArePropsValid({ note: 'a'.repeat(129) })).toBe(false);
        expect(clientArePropsValid(['x'])).toBe(false);
    });
});

describe('telemetry catalog: batch constants', () => {
    it('the batch cap is 25 (matches the client queue cap)', () => {
        expect(MAX_BATCH_EVENTS).toBe(25);
    });
});

describe('telemetry catalog: server-side product normalization', () => {
    it('maps every firms.product spelling to the canonical product id', () => {
        expect(normalizeProduct('legal')).toBe('vega');
        expect(normalizeProduct('vega')).toBe('vega');
        expect(normalizeProduct('property')).toBe('atrium');
        expect(normalizeProduct('atrium')).toBe('atrium');
        expect(normalizeProduct('unified')).toBe('komplete');
        expect(normalizeProduct('komplete')).toBe('komplete');
    });

    it('falls through to public for unknown/absent values (never trusts junk)', () => {
        expect(normalizeProduct(undefined)).toBe('public');
        expect(normalizeProduct('')).toBe('public');
        expect(normalizeProduct('PretendProduct')).toBe('public');
    });
});

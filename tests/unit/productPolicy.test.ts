/**
 * productPolicy.test.ts — the WP1/WP2 regression suite (Master Remediation
 * Programme, 2026-12-25; audit findings F-001 + F-003).
 *
 * F-001 (Komplete self-service): the backend accepted 'komplete'/'unified'
 * as public signup products and createFirm granted them unlimited caps —
 * the client-side chooser hiding was never sufficient. The policy now
 * lives in ONE canonical module (convex/productPolicy.ts) with an explicit
 * public self-service allowlist, and both ingestion paths (startSignup,
 * createFirm) must route every client-supplied product through it.
 *
 * F-003 (fail-open product resolution): createFirm defaulted a missing
 * product to 'unified', sessions.resolveProductSurfaceAccess mapped
 * unknown/empty to 'unified', and the client entitlement engine hydrated
 * as 'unified'. Every one of those defaults silently presented Komplete.
 * This suite locks:
 *   1. canonicalizeIngestProduct — the allowlist, the aliases, the Komplete
 *      refusal and the founder bypass.
 *   2. Ingestion sites actually CALL the canonicalizer (source pins — the
 *      established repo pattern for Convex functions that cannot be unit-
 *      executed without a backend).
 *   3. Fail-closed resolution — no `|| "unified"` / `?? (firm ? 'unified'
 *      : null)` fail-open default survives on any resolution path.
 *   4. Alias-mirror parity — the client mirrors (productSurfaces,
 *      entitlements, tierLimits) agree with the canonical table.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
    canonicalizeIngestProduct,
    canonicalStoredProduct,
    PUBLIC_SELF_SERVICE_PRODUCTS,
} from '../../convex/productPolicy';

const repoRoot = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf-8');

describe('canonicalizeIngestProduct — the public self-service allowlist (F-001)', () => {
    it('accepts every public self-service product in canonical and marketing spellings', () => {
        for (const raw of ['legal', 'vega', 'property', 'atrium', 'sentry']) {
            const r = canonicalizeIngestProduct(raw);
            expect(r.ok).toBe(true);
            if (r.ok) expect(PUBLIC_SELF_SERVICE_PRODUCTS).toContain(r.product);
        }
    });

    it('is case/whitespace tolerant', () => {
        expect(canonicalizeIngestProduct('  VEGA ')).toEqual({ ok: true, product: 'legal', wasKomplete: false });
        expect(canonicalizeIngestProduct('Sentry')).toEqual({ ok: true, product: 'sentry', wasKomplete: false });
    });

    it('REFUSES komplete and unified for public callers — the F-001 trust boundary', () => {
        for (const raw of ['komplete', 'unified', ' KOMPLETE ', 'Komplete']) {
            const r = canonicalizeIngestProduct(raw);
            expect(r.ok).toBe(false);
            if (!r.ok) expect(r.reason).toBe('komplete_not_self_service');
        }
    });

    it('refuses missing, non-string and unknown values (fail closed, no default)', () => {
        expect(canonicalizeIngestProduct(undefined).ok).toBe(false);
        expect(canonicalizeIngestProduct(null).ok).toBe(false);
        expect(canonicalizeIngestProduct('').ok).toBe(false);
        expect(canonicalizeIngestProduct('[object Object]').ok).toBe(false);
        expect(canonicalizeIngestProduct('pretendproduct').ok).toBe(false);
        // The 2026-09-17 live incident class: a React click event stringified.
        expect(canonicalizeIngestProduct({}).ok).toBe(false);
    });

    it('the founder-authorised path may provision Komplete — and ONLY that path', () => {
        const r = canonicalizeIngestProduct('komplete', { allowKomplete: true });
        expect(r.ok).toBe(true);
        if (r.ok) {
            expect(r.product).toBe('unified');
            expect(r.wasKomplete).toBe(true);
        }
        // The bypass is an explicit per-call option, never ambient.
        expect(canonicalizeIngestProduct('komplete').ok).toBe(false);
    });

    it('shortlet stays ingestible for internally provisioned workspaces', () => {
        const r = canonicalizeIngestProduct('shortlet');
        expect(r.ok).toBe(true);
        if (r.ok) expect(r.product).toBe('shortlet');
    });
});

describe('canonicalStoredProduct — read-path resolution never guesses (F-003)', () => {
    it('maps every historical spelling to the canonical stored value', () => {
        expect(canonicalStoredProduct('legal')).toBe('legal');
        expect(canonicalStoredProduct('vega')).toBe('legal');
        expect(canonicalStoredProduct('property')).toBe('property');
        expect(canonicalStoredProduct('atrium')).toBe('property');
        expect(canonicalStoredProduct('unified')).toBe('unified');
        expect(canonicalStoredProduct('komplete')).toBe('unified');
        expect(canonicalStoredProduct('sentry')).toBe('sentry');
        expect(canonicalStoredProduct('shortlet')).toBe('shortlet');
    });

    it('absent, empty and unknown values resolve to NULL — never to Komplete', () => {
        expect(canonicalStoredProduct(undefined)).toBeNull();
        expect(canonicalStoredProduct(null)).toBeNull();
        expect(canonicalStoredProduct('')).toBeNull();
        expect(canonicalStoredProduct('[object Object]')).toBeNull();
        expect(canonicalStoredProduct('PretendProduct')).toBeNull();
    });
});

describe('ingestion sites route through the canonical policy (source pins)', () => {
    it('startSignupLogic uses canonicalizeIngestProduct and refuses Komplete self-service', () => {
        const fns = read('convex/myFunctions.ts');
        expect(fns).toContain('canonicalizeIngestProduct(args.product)');
        expect(fns).toContain("code: 'PRODUCT_NOT_AVAILABLE'");
        expect(fns).toContain('Komplete is not available for self-service signup');
        // The old inline parse chain must be gone — no public path re-accepts
        // komplete/unified by string comparison at signup.
        expect(fns).not.toContain("rawProduct === 'unified' || rawProduct === 'komplete'");
    });

    it('createFirm requires a valid product, rejects non-founder Komplete, and persists the canonical value', () => {
        const fns = read('convex/myFunctions.ts');
        expect(fns).toContain("canonicalizeIngestProduct(args.product, { allowKomplete: true })");
        expect(fns).toContain('const isFounderCaller = String(caller.role || "") === "Founder";');
        expect(fns).toContain('if (ingest.wasKomplete && !isFounderCaller)');
        expect(fns).toContain('product: canonicalProduct,');
        // F-003 root cause must never return: no fail-open default on the
        // persisted product field.
        expect(fns).not.toContain('product: args.product || "unified"');
    });

    it('no fail-open unified default survives on any resolution path', () => {
        // Server resolver (F-003 server side).
        const sessions = read('convex/sessions.ts');
        expect(sessions).toContain('normalizeServerProduct(rawProduct) ?? null');
        expect(sessions).not.toContain("?? (firm ? 'unified' : null)");
        // Client entitlement hydration (F-003 client side).
        const entitlements = read('src/utils/entitlements.ts');
        expect(entitlements).not.toContain("if (!raw) return 'unified'");
        expect(entitlements).not.toContain("|| 'unified';");
        expect(entitlements).toContain('if (!p) return false; // WP2/F-003: unresolved identity is not capable');
        // Client organisation creation (F-003 client-side ingestion).
        const useFirm = read('src/hooks/useFirm.ts');
        expect(useFirm).not.toContain('product: product || "unified"');
        // useFeatures hydration.
        const useFeatures = read('src/hooks/useFeatures.ts');
        expect(useFeatures).not.toContain("|| 'unified'");
    });
});

describe('alias-mirror parity — one vocabulary everywhere', () => {
    it('the client mirrors agree with the canonical table on the shared spellings', () => {
        // productSurfaces mirrors the FOUR workspace products (shortlet is
        // an entitlements/tierLimits value without its own surface registry
        // entry), so the shared set excludes it there.
        const workspaceAliases = ['vega', 'legal', 'atrium', 'property', 'unified', 'komplete', 'sentry'];
        const surfaces = read('src/config/productSurfaces.ts');
        const entitlements = read('src/utils/entitlements.ts');
        const tierLimits = read('convex/tierLimits.ts');
        for (const alias of workspaceAliases) {
            // Every mirror must recognise every canonical alias (its target
            // value is asserted by the unit tests of each mirror).
            expect(surfaces).toContain(`${alias}:`);
            expect(entitlements).toContain(`${alias}:`);
            expect(tierLimits).toContain(`${alias}:`);
        }
        expect(entitlements).toContain('shortlet:');
        expect(tierLimits).toContain('shortlet:');
    });
});

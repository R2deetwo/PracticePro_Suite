/**
 * Product-scoped PWA round (2026-12-22) — AUTH STORAGE ISOLATION (Phase 3).
 *
 * A Vega PWA and an Atrium PWA installed from the same origin must never
 * reuse one another's session, cached user, cached firm, portal marker or
 * pending navigation state; browser sessions stay separate from installed
 * PWA sessions; logging out of Vega must not delete an unrelated Atrium
 * session; legacy migration must not duplicate tokens into several
 * namespaces; a stale cached product must never override the server.
 *
 * The suite runs in the node environment (the repo's unit convention), so
 * the namespace SHAPE and the migration DECISIONS are tested through the
 * pure helpers, and the window wiring is source-pinned.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
    buildAuthStorageKey,
    surfaceForStoredProduct,
    legacyPayloadConsistentWithSurface,
    AUTH_SESSION_BASE_KEYS,
} from "../../src/utils/authStorage";
import { normalizeFirmProduct } from "../../src/config/productSurfaces";

const repoRoot = resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...p: string[]) => readFileSync(resolvePath(repoRoot, ...p), 'utf8');

// ─── The namespace shape ─────────────────────────────────────────────────────

describe('storage namespaces — practicepro:{runtime}:{surface}:', () => {
    it('each installed product gets its OWN namespace', () => {
        expect(buildAuthStorageKey('practicepro_session_bearer', 'pwa', 'vega')).toBe('practicepro_session_bearer:pwa:vega');
        expect(buildAuthStorageKey('practicepro_session_bearer', 'pwa', 'atrium')).toBe('practicepro_session_bearer:pwa:atrium');
        expect(buildAuthStorageKey('practicepro_session_bearer', 'pwa', 'komplete')).toBe('practicepro_session_bearer:pwa:komplete');
        expect(buildAuthStorageKey('practicepro_session_bearer', 'pwa', 'sentry')).toBe('practicepro_session_bearer:pwa:sentry');
    });

    it('two products NEVER share a key (the Vega/Atrium isolation requirement)', () => {
        const keys = (['vega', 'atrium', 'komplete', 'sentry'] as const).map(
            (s) => buildAuthStorageKey('practicepro_user_session', 'pwa', s),
        );
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('browser tabs stay on the shared :web namespace (separate from every PWA)', () => {
        expect(buildAuthStorageKey('practicepro_user_session', 'web', null)).toBe('practicepro_user_session:web');
        expect(buildAuthStorageKey('practicepro_user_session', 'web', 'vega')).toBe('practicepro_user_session:web');
        const web = buildAuthStorageKey('practicepro_user_session', 'web', null);
        for (const s of ['vega', 'atrium', 'komplete', 'sentry'] as const) {
            expect(web).not.toBe(buildAuthStorageKey('practicepro_user_session', 'pwa', s));
        }
    });

    it('surfaceless installed contexts (the portal PWAs) keep the legacy :pwa namespace', () => {
        expect(buildAuthStorageKey('practicepro_portal_session', 'pwa', null)).toBe('practicepro_portal_session:pwa');
    });

    it('every identity-bearing base key is covered by the migration list', () => {
        // The list mirrors sessionInvalidation.ts AUTH_SESSION_KEYS — the
        // bearer, the sessions, the cached user, the portal markers, the
        // impersonation state and the session lock.
        expect(AUTH_SESSION_BASE_KEYS).toContain('practicepro_user_session');
        expect(AUTH_SESSION_BASE_KEYS).toContain('practicepro_session_bearer');
        expect(AUTH_SESSION_BASE_KEYS).toContain('practicepro_cached_user');
        expect(AUTH_SESSION_BASE_KEYS).toContain('practicepro_portal_session');
        expect(AUTH_SESSION_BASE_KEYS).toContain('practicepro_portal_type');
        expect(AUTH_SESSION_BASE_KEYS).toContain('practicepro_original_session');
        expect(AUTH_SESSION_BASE_KEYS).toContain('practicepro_original_bearer');
        expect(AUTH_SESSION_BASE_KEYS).toContain('practicepro_impersonation_role');
        expect(AUTH_SESSION_BASE_KEYS).toContain('practicepro_session_locked');
    });
});

// ─── Legacy migration safety ─────────────────────────────────────────────────

describe('legacy migration — associate, never duplicate, never mis-adopt', () => {
    const cachedUserPayload = (product: string | null) =>
        JSON.stringify({ token: 'legacy-session-token', user: { email: 'a@b.c', product }, cachedAt: 1 });

    it('a legacy PWA session is adopted by ITS OWN product\u2019s surface', () => {
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', cachedUserPayload('atrium'), 'atrium')).toBe(true);
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', cachedUserPayload('vega'), 'vega')).toBe(true);
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', cachedUserPayload('unified'), 'komplete')).toBe(true);
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', cachedUserPayload('sentry'), 'sentry')).toBe(true);
    });

    it('a legacy session is REJECTED by a different product\u2019s surface (stale marker cannot adopt)', () => {
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', cachedUserPayload('atrium'), 'vega')).toBe(false);
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', cachedUserPayload('vega'), 'komplete')).toBe(false);
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', cachedUserPayload('unified'), 'atrium')).toBe(false);
    });

    it('legacy ALIASES resolve before the consistency check (historical sessions keep working)', () => {
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', cachedUserPayload('legal'), 'vega')).toBe(true);
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', cachedUserPayload('property'), 'atrium')).toBe(true);
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', cachedUserPayload('komplete'), 'komplete')).toBe(true);
    });

    it('product-less payloads are consistent by construction (bearer/portal state rides the session)', () => {
        expect(legacyPayloadConsistentWithSurface('practicepro_session_bearer', JSON.stringify('tok'), 'vega')).toBe(true);
        expect(legacyPayloadConsistentWithSurface('practicepro_user_session', JSON.stringify({ token: 'e@x.y' }), 'atrium')).toBe(true);
    });

    it('ambiguous payloads (no product, unparseable) go through normal server validation — adopt, not strand', () => {
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', cachedUserPayload(null), 'vega')).toBe(true);
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', 'not-json{', 'atrium')).toBe(true);
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', JSON.stringify({ token: 't', user: {} }), 'komplete')).toBe(true);
    });

    it('a surfaceless context (browser tab / portal PWA) adopts unconditionally — nothing to disagree with', () => {
        expect(legacyPayloadConsistentWithSurface('practicepro_cached_user', cachedUserPayload('atrium'), null)).toBe(true);
    });
});

describe('surfaceForStoredProduct — the product ⇔ surface vocabulary', () => {
    it('maps every stored spelling to its surface', () => {
        expect(surfaceForStoredProduct('vega')).toBe('vega');
        expect(surfaceForStoredProduct('legal')).toBe('vega');
        expect(surfaceForStoredProduct('atrium')).toBe('atrium');
        expect(surfaceForStoredProduct('property')).toBe('atrium');
        expect(surfaceForStoredProduct('unified')).toBe('komplete');
        expect(surfaceForStoredProduct('komplete')).toBe('komplete');
        expect(surfaceForStoredProduct('sentry')).toBe('sentry');
        expect(surfaceForStoredProduct('unknown')).toBe(null);
        expect(surfaceForStoredProduct(undefined)).toBe(null);
    });
});

// ─── Window wiring (source pins — the suite runs in node) ───────────────────

describe('window wiring — surface resolved BEFORE any auth restore', () => {
    const authStorageSrc = read('src/utils/authStorage.ts');
    const authCtxSrc = read('src/contexts/AuthContext.tsx');
    const pwaInstallSrc = read('src/utils/pwaInstall.ts');

    it('the surface is detected at module load, before AuthContext\u2019s key constants', () => {
        expect(authStorageSrc).toContain('export const AUTH_SURFACE: AuthSurface = detectAuthSurface();');
        expect(authStorageSrc).toContain('migrateUnscopedAuthKeys();');
        // The detection order: start marker → persisted marker → route.
        expect(authStorageSrc.indexOf('surfaceMarkerFromSearch(window.location.search)'))
            .toBeLessThan(authStorageSrc.indexOf('readPersistedSurface()'));
    });

    it('the marker is written ONLY from a strong signal (never from a heuristic)', () => {
        expect(pwaInstallSrc).toContain("source !== 'marker'");
        expect(pwaInstallSrc).toContain('PWA_SURFACE_SESSION_KEY');
    });

    it('the migration MOVES legacy keys (copy then remove — no token duplication)', () => {
        expect(authStorageSrc).toContain('storage.setItem(scoped, value)');
        expect(authStorageSrc).toContain('storage.removeItem(legacy)');
        expect(authStorageSrc).toContain('if (legacy === scoped) continue');
    });

    it('logout clears exactly the ACTIVE namespace (an Atrium session survives a Vega sign-out)', () => {
        // AuthContext clears through the scoped helpers — never a wildcard.
        expect(authCtxSrc).toContain('sessionStorage.removeItem(LOCAL_STORAGE_USER_KEY)');
        expect(authCtxSrc).toContain('localStorage.removeItem(cachedUserStorageKey())');
    });

    it('logout never calls localStorage.clear() (that would wipe every product\u2019s namespace)', () => {
        expect(authCtxSrc).not.toContain('localStorage.clear()');
        expect(authCtxSrc).not.toContain('sessionStorage.clear()');
    });

    it('AuthContext resolves its identity through the surface-scoped helpers', () => {
        expect(authCtxSrc).toContain('bearerStorageKey()');
        expect(authCtxSrc).toContain('cachedUserStorageKey()');
        expect(authCtxSrc).toContain('scopedAuthKey(');
    });
});

// ─── Alias parity with the other two vocabularies ────────────────────────────

describe('alias parity — ProductContext, entitlements and productSurfaces agree', () => {
    it('all three map the same legacy spellings to the same canonical products', () => {
        const pcSrc = read('src/contexts/ProductContext.tsx');
        const entSrc = read('src/utils/entitlements.ts');
        // ProductContext aliases
        expect(pcSrc).toContain("property: 'atrium'");
        expect(pcSrc).toContain("legal: 'vega'");
        expect(pcSrc).toContain("komplete: 'unified'");
        expect(pcSrc).toContain("sentry: 'sentry'");
        // entitlements PRODUCT_ALIASES
        expect(entSrc).toContain("legal: 'vega'");
        expect(entSrc).toContain("property: 'atrium'");
        expect(entSrc).toContain("komplete: 'unified'");
        expect(entSrc).toContain("sentry: 'sentry'");
        // productSurfaces FIRM_PRODUCT_ALIASES (tested behaviourally above)
        expect(normalizeFirmProduct('legal')).toBe('vega');
        expect(normalizeFirmProduct('property')).toBe('atrium');
        expect(normalizeFirmProduct('komplete')).toBe('unified');
    });
});

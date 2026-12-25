/**
 * authStorage — scope- AND surface-aware namespacing for client auth keys
 * ═══════════════════════════════════════════════════════════════════════
 *
 * UNIFIED PASS (2026-12-15), Part 7: an installed PWA window and regular
 * browser tabs on the SAME origin share localStorage — so signing out in a
 * browser tab used to wipe the PWA's session token too (and vice versa).
 * THE FIX: every auth/session storage key gets a scope suffix derived from
 * the display mode, computed ONCE per window at module load:
 *
 *   ':pwa'  — standalone display mode (window.matchMedia('(display-mode:
 *              standalone)').matches, or the iOS navigator.standalone flag)
 *   ':web'  — every regular browser tab
 *
 * PRODUCT-SCOPED PWA ROUND (2026-12-22, Phase 3): display-mode scoping
 * alone could not keep two installed products apart — a Vega PWA and an
 * Atrium PWA installed from the same origin are BOTH ':pwa', so they used
 * to share one session, one cached user and one cached firm. The scope
 * now carries the product SURFACE for installed shells:
 *
 *   practicepro:pwa:vega:…      — the installed Vega PWA
 *   practicepro:pwa:atrium:…    — the installed Atrium PWA
 *   practicepro:pwa:komplete:…  — the installed Komplete PWA
 *   practicepro:pwa:sentry:…    — the Sentry workflows (PWA / station)
 *   practicepro:pwa:…           — surfaceless installed contexts (the two
 *                                 PORTAL PWAs keep their own identity via
 *                                 the portal-type marker, exactly as before)
 *   practicepro:web:…           — regular browser tabs (shared per origin)
 *
 * Effective key names keep the established `base:pwa[:surface]` SHAPE —
 * the isolation is equivalent to the `practicepro:{runtime}:{surface}:`
 * namespace and every existing service module keeps reading through the
 * same helpers. THE SURFACE IS RESOLVED BEFORE ANY AUTH STATE RESTORES:
 * this module computes it at import time, before AuthContext's key
 * constants exist.
 *
 * Surface resolution order (the manifest start_url marker is the install
 * identity signal):
 *   1. the start-URL marker (?shell=vega|atrium|komplete, ?app=sentry) —
 *      persisted to sessionStorage for this window;
 *   2. the persisted marker (survives client-side navigation — Komplete's
 *      start marker leaves the URL on first navigation);
 *   3. the route itself (/atrium, /vega, /sentry, /gatehouse).
 *   A surfaceless result is legitimate: browser tabs, portal installs.
 *
 * THE MARKER IS NOT AUTHORISATION. It selects the intended experience and
 * the storage namespace only — the backend independently verifies what the
 * session may access (resolveProductSurfaceAccess), and a user-editable
 * localStorage value can never grant a product (the product is never read
 * from a user-writable key as proof of anything).
 *
 * MIGRATION SAFETY (no token duplication, no wrong-product adoption):
 *   - Legacy UNSCOPED keys (pre-2026-12-15) migrate exactly as before,
 *     into this window's runtime scope.
 *   - Legacy RUNTIME-SCOPED-but-surfaceless keys (':pwa', written by the
 *     previous build) are adopted into THIS surface's namespace only when
 *     the payload is consistent with the resolved surface (the cached
 *     user's product must map to the same surface; product-less payloads
 *     are consistent by construction — one window wrote them together).
 *     Adoption MOVES the key (copy to the scoped name, remove the legacy
 *     one) — a bearer token is never duplicated into several namespaces.
 *   - An INCONSISTENT legacy key (cached product belongs to a different
 *     product's PWA) is left untouched: it is invisible to this surface
 *     and is adopted (or expires) only when its own product's shell next
 *     runs. No user is logged into the wrong product by a stale marker.
 *
 * Sign-out semantics: revokeSession revokes ONLY the presented token; the
 * client clears exactly the ACTIVE namespace's keys (scopedAuthKey), so a
 * Vega sign-out can never delete an Atrium session on the same device.
 */

import {
    readPersistedSurface,
    persistSurfaceMarker,
    surfaceMarkerFromSearch,
} from './pwaInstall';
import { normalizeFirmProduct } from '../config/productSurfaces';

/** The auth storage scopes (runtime): installed shell vs browser tab. */
export type AuthStorageScope = 'pwa' | 'web';

/** The product surface an installed shell belongs to (null = surfaceless). */
export type AuthSurface = 'vega' | 'atrium' | 'komplete' | 'sentry' | null;

/** True when this window runs as an installed standalone PWA. */
export function detectAuthStorageScope(): AuthStorageScope {
    try {
        if (typeof window === 'undefined') return 'web';
        const nav = window.navigator as any;
        if (nav?.standalone === true) return 'pwa'; // iOS Safari home-screen apps
        if (window.matchMedia?.('(display-mode: standalone)')?.matches) return 'pwa';
        return 'web';
    } catch {
        return 'web';
    }
}

/**
 * Resolve the installed product surface for THIS window — the storage
 * namespace is derived from it, so this runs before any session restore.
 * Route-based signals come LAST (a strong start marker outranks them);
 * browser tabs and portal installs resolve to null (shared/unscoped).
 */
export function detectAuthSurface(): AuthSurface {
    try {
        if (typeof window === 'undefined') return null;
        // 1. The manifest start-URL marker — the installation's identity
        //    signal (?shell=vega|atrium|komplete, ?app=sentry).
        const marker = surfaceMarkerFromSearch(window.location.search);
        if (marker) {
            persistSurfaceMarker(marker, 'marker');
            return marker;
        }
        // 2. The persisted per-window marker (survives navigation).
        const persisted = readPersistedSurface();
        if (persisted) return persisted;
        // 3. The route (pre-install product links; the Sentry workflows).
        const path = window.location.pathname;
        if (path === '/atrium' || path.startsWith('/atrium/')) return 'atrium';
        if (path === '/vega' || path.startsWith('/vega/')) return 'vega';
        if (path === '/sentry' || path.startsWith('/sentry/')) return 'sentry';
        if (path === '/gatehouse' || path.startsWith('/gatehouse/')) return 'sentry';
        // Surfaceless: browser tabs, the two portal PWAs, undetermined
        // shells. Server-side validation owns the ambiguity (spec: an
        // ambiguous legacy session goes through normal session validation
        // and product resolution).
        return null;
    } catch {
        return null;
    }
}

/** This window's runtime scope — computed once (display mode never changes mid-window). */
export const AUTH_STORAGE_SCOPE: AuthStorageScope = detectAuthStorageScope();

/** This window's product surface — computed once at module load. */
export const AUTH_SURFACE: AuthSurface = detectAuthSurface();

/** The effective namespace suffix: `:pwa[:surface]` / `:web`. */
function surfaceSuffix(): string {
    if (AUTH_STORAGE_SCOPE === 'pwa' && AUTH_SURFACE) return `:${AUTH_SURFACE}`;
    return '';
}

/** `practicepro_user_session` → `practicepro_user_session:pwa:vega` / `:web`. */
export function scopedAuthKey(base: string): string {
    return `${base}:${AUTH_STORAGE_SCOPE}${surfaceSuffix()}`;
}

/**
 * PURE key builder — the exact namespace shape `scopedAuthKey` derives from
 * the window's computed constants. Exported for the isolation tests: the
 * effective namespace is `practicepro:{runtime}:{surface}:` (web = shared,
 * surfaceless installed contexts keep the legacy `:pwa` namespace).
 */
export function buildAuthStorageKey(base: string, runtime: AuthStorageScope, surface: AuthSurface): string {
    return `${base}:${runtime}${runtime === 'pwa' && surface ? `:${surface}` : ''}`;
}

/** The legacy runtime-scoped key this build migrated FROM (no surface). */
function legacyRuntimeKey(base: string): string {
    return `${base}:${AUTH_STORAGE_SCOPE}`;
}

/** Convenience: the scoped bearer key (read by a dozen service modules). */
export function bearerStorageKey(): string {
    return scopedAuthKey('practicepro_session_bearer');
}

/** Convenience: the scoped portal-type key. */
export function portalTypeStorageKey(): string {
    return scopedAuthKey('practicepro_portal_type');
}

/** Convenience: the scoped cached-user key (offline boot). */
export function cachedUserStorageKey(): string {
    return scopedAuthKey('practicepro_cached_user');
}

/** Convenience: the scoped session-lock key. */
export function sessionLockStorageKey(): string {
    return scopedAuthKey('practicepro_session_locked');
}

/**
 * Every auth/session BASE key that carries identity state (mirrors
 * AUTH_SESSION_KEYS in sessionInvalidation.ts — keep the two lists in
 * sync; this one is the un-suffixed source).
 */
export const AUTH_SESSION_BASE_KEYS = [
    'practicepro_user_session',
    'practicepro_portal_session',
    'practicepro_session_bearer',
    'practicepro_cached_user',
    'practicepro_portal_type',
    'practicepro_original_session',
    'practicepro_original_bearer',
    'practicepro_impersonation_role',
    'practicepro_pending_impersonate_token',
    'practicepro_session_locked',
] as const;

/**
 * Base keys whose payload can carry a product field — the only ones that
 * can DISAGREE with the resolved surface. Everything else (bearer, portal
 * markers, impersonation state) is written together with the session in
 * this window, so it is consistent by construction.
 */
const PRODUCT_CARRYING_KEYS = new Set<string>([
    'practicepro_user_session',
    'practicepro_cached_user',
]);

/** Map a stored firm product value to its PWA surface (null = unknown).
 *  Pure + exported for the isolation tests ('unified' ⇔ komplete surface). */
export function surfaceForStoredProduct(product: unknown): AuthSurface {
    const p = normalizeFirmProduct(typeof product === 'string' ? product : null);
    if (!p) return null;
    // 'unified' firm product ⇔ komplete SURFACE (the two vocabularies).
    return p === 'unified' ? 'komplete' : (p as Exclude<AuthSurface, null>);
}

/**
 * Is a legacy key's payload consistent with a surface? Pure + exported for
 * the isolation tests — the migration passes THIS window's surface.
 * Keys without a product field: yes. Product-carrying keys: the payload's
 * product must map to the same surface (or be absent/unknown — an
 * ambiguous legacy session goes through normal server-side validation).
 */
export function legacyPayloadConsistentWithSurface(base: string, raw: string, surface: AuthSurface = AUTH_SURFACE): boolean {
    if (!PRODUCT_CARRYING_KEYS.has(base)) return true;
    if (surface === null) return true; // surfaceless context — nothing to disagree with
    try {
        const parsed = JSON.parse(raw);
        const product =
            base === 'practicepro_cached_user'
                ? parsed?.user?.product
                : parsed?.product;
        if (product === undefined || product === null) return true;
        return surfaceForStoredProduct(product) === surface;
    } catch {
        // Unparseable payload — treat as ambiguous (adopt; the server
        // validation gate owns the verdict).
        return true;
    }
}

/**
 * One-time upgrade migration:
 *   1. legacy UNSCOPED keys (written before 2026-12-15) → this window's
 *      runtime scope;
 *   2. legacy surfaceless RUNTIME keys (':pwa', written by the previous
 *      build) → this surface's namespace WHEN consistent (move, never
 *      duplicate); inconsistent keys stay for their own product's shell.
 * Runs at module load, guarded, never throws.
 */
export function migrateUnscopedAuthKeys(): void {
    try {
        if (typeof window === 'undefined') return;
        for (const base of AUTH_SESSION_BASE_KEYS) {
            const scoped = scopedAuthKey(base);
            const legacyRuntime = legacyRuntimeKey(base);
            // Legacy sources, oldest first: the UNSCOPED key (pre-scope era)
            // and the surfaceless RUNTIME key (':pwa', previous build). When
            // this window has no surface the runtime key IS the scoped key —
            // only the unscoped source then matters.
            const sources = Array.from(new Set<string>([base, legacyRuntime]));
            for (const storage of [window.sessionStorage, window.localStorage]) {
                try {
                    if (!storage) continue;
                    for (const legacy of sources) {
                        if (legacy === scoped) continue; // already in its final namespace
                        const value = storage.getItem(legacy);
                        if (value === null) continue;
                        const consistent = legacyPayloadConsistentWithSurface(base, value);
                        if (consistent) {
                            if (storage.getItem(scoped) === null) {
                                storage.setItem(scoped, value);
                            }
                            // MOVE: never leave the same session readable
                            // from two namespaces (no token duplication).
                            storage.removeItem(legacy);
                        }
                        // Inconsistent payloads stay where they are — this
                        // surface neither reads nor writes them.
                    }
                } catch { /* per-key best-effort */ }
            }
        }
    } catch { /* storage unavailable (private mode / SSR) — nothing to migrate */ }
}

migrateUnscopedAuthKeys();

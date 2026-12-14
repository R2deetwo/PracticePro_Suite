/**
 * authStorage — scope-aware namespacing for client auth/session storage keys
 * ═══════════════════════════════════════════════════════════════════════
 *
 * UNIFIED PASS (2026-12-15), Part 7: an installed PWA window and regular
 * browser tabs on the SAME origin share localStorage — so signing out in a
 * browser tab used to wipe the PWA's session token too (and vice versa).
 *
 * THE FIX: every auth/session storage key gets a scope suffix derived from
 * the display mode, computed ONCE per window at module load:
 *
 *   ':pwa'  — standalone display mode (window.matchMedia('(display-mode:
 *              standalone)').matches, or the iOS navigator.standalone flag)
 *   ':web'  — every regular browser tab
 *
 * The scope cannot change during a window's lifetime (installing the PWA
 * relaunches it in a new browsing context), so a module-level constant is
 * correct. Browser-tab sign-out now clears ONLY ':web' keys; the PWA's
 * ':pwa' keys — a different session token on the backend — survive.
 *
 * MIGRATION: existing logged-in sessions hold UNSCOPED keys. migrate-
 * UnscopedAuthKeys() runs once at module load and copies each unscoped key
 * to this window's scope (then removes the original), so nobody is logged
 * out by the upgrade.
 *
 * Sign-out semantics (unchanged on the backend, now isolated client-side):
 * revokeSession revokes ONLY the presented token — never all sessions — and
 * there are no cross-tab `storage` logout listeners, so a standalone PWA
 * window stays signed in when a browser tab signs out.
 */

/** The auth storage scopes. */
export type AuthStorageScope = 'pwa' | 'web';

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

/** This window's scope — computed once (display mode never changes mid-window). */
export const AUTH_STORAGE_SCOPE: AuthStorageScope = detectAuthStorageScope();

/** `practicepro_user_session` → `practicepro_user_session:pwa` / `:web`. */
export function scopedAuthKey(base: string): string {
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
 * One-time upgrade migration: copy each legacy UNSCOPED key (written before
 * 2026-12-15) into THIS window's scope, then remove the original — an
 * existing web or PWA session survives the deploy untouched. Runs at module
 * load, guarded, never throws.
 */
export function migrateUnscopedAuthKeys(): void {
    try {
        if (typeof window === 'undefined') return;
        for (const base of AUTH_SESSION_BASE_KEYS) {
            const scoped = scopedAuthKey(base);
            for (const storage of [window.sessionStorage, window.localStorage]) {
                try {
                    if (!storage) continue;
                    const legacy = storage.getItem(base);
                    if (legacy === null) continue;
                    if (storage.getItem(scoped) === null) {
                        storage.setItem(scoped, legacy);
                    }
                    storage.removeItem(base);
                } catch { /* per-key best-effort */ }
            }
        }
    } catch { /* storage unavailable (private mode / SSR) — nothing to migrate */ }
}

migrateUnscopedAuthKeys();

/**
 * sessionInvalidation — the single source of truth for wiping client-side
 * auth state when a session dies.
 *
 * BORN FROM THE DEATH-LOOP INCIDENT (2026-09-05): when a session is dead,
 * the client must retire ALL of it — email session, bearer, offline cache,
 * impersonation leftovers — or the next boot re-enters the same broken
 * state (e.g. "Return to Home" previously left `practicepro_session_bearer`
 * behind, so a revoked bearer survived the click and resurfaced on reload).
 *
 * Both ConvexErrorBoundary (outside AuthContext, works even when the
 * provider tree is crashed) and AuthContext (boot-time validation gate)
 * import this so they can never disagree about what "logged out" means.
 *
 * UNIFIED PASS (2026-12-15) — PWA ISOLATION: keys are now SCOPE-SUFFIXED
 * (`<base>:web` for browser tabs, `<base>:pwa` for installed standalone
 * PWAs — see src/utils/authStorage.ts). clearAllAuthStorage() wipes THIS
 * window's scope plus any legacy UNSCOPED leftovers — never the other
 * scope: signing out of a dead session in a browser tab must never log out
 * an independently-authenticated PWA window (and vice versa). The other
 * scope's token is a DIFFERENT server-side session; if it is dead too, its
 * own window's validation query retires it there.
 */

import { AUTH_STORAGE_SCOPE, scopedAuthKey, AUTH_SESSION_BASE_KEYS } from './authStorage';

/**
 * Every UNSCOPED base key that carries identity/session state (the source
 * list authStorage.AUTH_SESSION_BASE_KEYS mirrors).
 */
export const AUTH_SESSION_KEYS = AUTH_SESSION_BASE_KEYS;

function safeStorages(): Storage[] {
  const out: Storage[] = [];
  for (const candidate of [globalThis.sessionStorage, globalThis.localStorage]) {
    if (candidate && typeof candidate.removeItem === 'function') out.push(candidate);
  }
  return out;
}

/**
 * Remove every auth/session key for THIS window's scope (plus legacy
 * unscoped leftovers) from both storages. Never touches the other scope's
 * keys. Never throws.
 */
export function clearAllAuthStorage(): void {
  for (const storage of safeStorages()) {
    for (const key of AUTH_SESSION_KEYS) {
      try {
        storage.removeItem(key);            // legacy unscoped (pre-2026-12-15)
        storage.removeItem(scopedAuthKey(key)); // this window's scope
        // Belt-and-braces: a stale value in the OTHER scope is left alone
        // by design (PWA isolation) — never removed here.
      } catch {
        /* storage unavailable (private mode / SSR) — nothing to clear */
      }
    }
  }
}

/**
 * Where a freshly-invalidated user should land. Portal users (tenant /
 * client) are returned to THEIR login page so they don't have to hunt for
 * it; everyone else goes to the app landing page. The `expired` param lets
 * the login surfaces explain themselves (mirrors the existing `revoked=1`
 * convention used by the portal-revocation redirect in App.tsx).
 */
export function authSignInUrl(): string {
  try {
    const portalTypeKey = scopedAuthKey('practicepro_portal_type');
    const portalType =
      globalThis.sessionStorage?.getItem?.(portalTypeKey) ||
      globalThis.localStorage?.getItem?.(portalTypeKey);
    if (portalType === 'client') return '/portal/client/login?expired=1';
    if (portalType === 'tenant') return '/portal/tenant/login?expired=1';
  } catch {
    /* storage unavailable — default below */
  }
  return '/?expired=1';
}

/** This window's auth storage scope (re-exported for callers that log or
 *  branch on it — e.g. diagnostics explaining why a sign-out didn't touch
 *  the PWA session). */
export { AUTH_STORAGE_SCOPE };

/**
 * Sentry entry-point resolution (2026-12-24 decoupling round)
 * ══════════════════════════════════════════════════════════
 *
 * The ONE authoritative definition of which routes belong to the Sentry
 * product and how a Sentry entry point resolves. Every call site (the
 * App.tsx render intercept and the URL-identity effect) reads this module —
 * there is deliberately no second product-resolution mechanism.
 *
 * The reported defect (owner screenshots, 2026-12-24): an authenticated
 * firm user opening /visitormanagement fell through to the workspace view
 * resolver, where the path is an unknown view — the render ended in
 * NotFoundView inside the VEGA OS shell, and TASK 16 rewrote the URL to
 * /visitormanagement?app=vega, which bookmarks then preserved. Sentry must
 * resolve to Sentry: a Sentry entry point never becomes a 404 in the
 * workspace shell and never inherits the workspace ?app= verdict.
 */

/** Sentry's public product landing (the marketing surface, third product). */
export const SENTRY_ENTRY_ROUTE = '/visitormanagement';

/** Sentry's standalone admin console (the operational workspace). */
export const SENTRY_WORKSPACE_ROUTE = '/sentry/admin';

/**
 * Routes the Sentry product OWNS. On these, the workspace shell's product
 * identity machinery (the `?app=` query param and the "Vega — … | PracticePro"
 * tab title) must never run: Sentry surfaces carry their own identity.
 *  - /sentry            the CSO/gatehouse portal (own sign-in)
 *  - /sentry/*          the standalone admin console and any future Sentry
 *                       surfaces (startUrl marker /sentry?app=sentry keeps
 *                       the portal itself here)
 *  - /visitormanagement the public product landing
 * Note the prefix is '/sentry/' — a path like /sentry-portal is NOT Sentry's.
 */
export function isSentryOwnedRoute(pathname: string | null | undefined): boolean {
    if (!pathname) return false;
    return (
        pathname === '/sentry' ||
        pathname.startsWith('/sentry/') ||
        pathname === SENTRY_ENTRY_ROUTE
    );
}

/**
 * The redirect target for an authenticated FIRM user who lands on Sentry's
 * public entry route. The marketing page is for anonymous visitors and
 * portal users; a signed-in firm user asked for Sentry — hand them to their
 * operational console (the destination is still guarded by the same
 * server-verified entitlement verdict SentryAdminGate enforces, so an
 * unentitled user sees Sentry's honest access-required screen, never the
 * VEGA home page and never a 404).
 *
 * Returns null for every other path (no redirect). The target is the clean
 * workspace route — any stale ?app= query is dropped by the handoff, not
 * carried into Sentry.
 */
export function sentryEntryRedirectTarget(pathname: string | null | undefined): string | null {
    return pathname === SENTRY_ENTRY_ROUTE ? SENTRY_WORKSPACE_ROUTE : null;
}

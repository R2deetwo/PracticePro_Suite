/**
 * sentryStandalone.ts — the product-mode flag (standalone plan Phase 2)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * VITE_SENTRY_STANDALONE=1 turns the deployment into the standalone
 * "Sentry Access" product: the default route becomes /sentry (the portal
 * built in the CSO round — gatehouse verifier + CSO console + gate log),
 * and nobody is routed through an Atrium workspace by default.
 *
 * OFF BY DEFAULT (the plan's rule 2: "feature flags default OFF — Atrium
 * users see nothing change"). The flag only redirects the DEFAULT route;
 * every existing route keeps working, so an Atrium deployment flipping it
 * ON loses nothing — /atrium, the hub and the workspaces remain reachable
 * by direct navigation, and the flag flips back by unsetting one env var.
 *
 * Later (zero code change, per the plan): sentry.yourdomain.com → the
 * same Vercel project with a rewrite to /sentry.
 */

/** The env shape read once per module load (SSR-safe default false). */
export function isSentryStandalone(): boolean {
  try {
    const v = (import.meta as any).env?.VITE_SENTRY_STANDALONE;
    return v === '1' || v === 'true' || v === 'on';
  } catch {
    return false;
  }
}

/** Default-landing decision: where an otherwise-unrouted visit goes. */
export function standaloneDefaultRoute(): '/sentry' | null {
  return isSentryStandalone() ? '/sentry' : null;
}

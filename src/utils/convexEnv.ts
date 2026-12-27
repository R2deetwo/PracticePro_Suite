/**
 * convexEnv.ts — the ONE resolver for the Convex deployment URL
 * (2026-12-21 resource round).
 *
 * THE RULE THIS ENFORCES
 *   For years a dozen modules carried `VITE_CONVEX_URL || 'https://<prod>.convex.cloud'`.
 *   A missing environment variable therefore silently connected dev servers,
 *   preview deployments and misconfigured builds to PRODUCTION — test
 *   traffic, agent activity and development requests all landed on the live
 *   backend (and its bill). This module makes the fallback impossible:
 *
 *   • a configured URL is validated (shape-checked) and returned;
 *   • a MISSING URL throws immediately, with an actionable message naming
 *     the exact fix — the app fails loudly at boot instead of quietly
 *     touching production;
 *   • there is NO environment where silence produces a URL. Dev, staging,
 *     preview and production must each be EXPLICITLY pointed at their own
 *     deployment.
 *
 * Guard script: scripts/checkConvexFallbacks.mjs (wired into `npm run lint`)
 * fails the build if a hardcoded *.convex.cloud fallback returns anywhere.
 */

export interface ConvexEnvSource {
    /** The raw value of import.meta.env.VITE_CONVEX_URL (or equivalent). */
    raw?: string | null;
}

const CONVEX_URL_SHAPE = /^https:\/\/[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)?\.convex\.cloud\/?$/;

/**
 * Resolve the Convex deployment URL. Throws (never defaults) when the value
 * is missing or malformed.
 */
export function resolveConvexUrl(raw?: string | null): string {
    const value = (raw ?? '').trim();
    if (!value) {
        throw new Error(
            '[convexEnv] VITE_CONVEX_URL is not configured. ' +
            'Create .env.local with VITE_CONVEX_URL=https://<your-deployment>.convex.cloud ' +
            '(dev: your dev deployment; production: the production deployment configured in Vercel). ' +
            'The app never falls back to a hardcoded deployment.',
        );
    }
    if (!CONVEX_URL_SHAPE.test(value)) {
        throw new Error(
            `[convexEnv] VITE_CONVEX_URL "${value}" is not a valid Convex deployment URL ` +
            '(expected https://<deployment>.convex.cloud or the region-qualified ' +
            'https://<deployment>.<region>.convex.cloud form, e.g. *.eu-west-1.convex.cloud). ' +
            'Fix the environment configuration instead of guessing.',
        );
    }
    return value.replace(/\/$/, '');
}

/**
 * Read the URL from Vite's import.meta.env safely (works in tests and node
 * contexts where import.meta.env may be undefined) and resolve it.
 *
 * TEST-MODE EXCEPTION: unit tests (vitest) run with no VITE_CONVEX_URL and
 * make no real backend calls. Returning a clearly-fake, shape-valid sentinel
 * keeps module-scope imports from throwing in test runs. It is NOT a silent
 * production fallback: nothing listens on that host, and the name says
 * "unconfigured" on every failure surface. Outside test mode a missing value
 * throws exactly as documented above.
 */
export function convexUrlFromEnv(): string {
    let raw: string | null = null;
    try {
        // THE EXACT MEMBER EXPRESSION, not an optional chain: Vite's define
        // block replaces `import.meta.env.VITE_CONVEX_URL` verbatim — the
        // optional-chain spelling never matched, so DEV servers could not
        // resolve the deployment URL at all (boot failed with
        // "VITE_CONVEX_URL is not configured" even with .env.local present;
        // found 2026-12-26 by the DraftPro browser-acceptance round). The
        // try/catch still guards node/test contexts where import.meta.env
        // does not exist (they take the TEST-MODE path below).
        raw = import.meta.env.VITE_CONVEX_URL ?? null;
    } catch {
        raw = null;
    }
    if (!raw) {
        const mode = (import.meta as any)?.env?.MODE;
        const inVitest = typeof process !== 'undefined' && !!process.env?.VITEST;
        if (mode === 'test' || inVitest) {
            return 'https://test-unconfigured.convex.cloud';
        }
    }
    return resolveConvexUrl(raw);
}

export default { resolveConvexUrl, convexUrlFromEnv };

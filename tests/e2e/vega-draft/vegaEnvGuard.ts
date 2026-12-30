/**
 * Fail-closed environment guard for the VEGA E2E draft programme
 * (stabilisation Part E3, 2026-12-30).
 *
 * PURE logic — no Playwright import, no I/O — so the rules are unit-testable in
 * vitest (tests/unit/vegaEnvGuard.test.ts) and usable from the Playwright
 * config (playwright.vega.draft.config.ts) and, later, from a Vega seed helper.
 * VEGA E2E is a SEPARATE programme from Atrium E2E (tests/e2e/atrium/lib/
 * guards.ts is the Atrium equivalent) — the two guards share no code and no
 * environment variables.
 *
 * The guard never guesses. Unless the target can be POSITIVELY identified as an
 * isolated Vega staging environment it returns { ok: false, reason } and the
 * caller must refuse to run. Every rule below must hold:
 *
 *  • VEGA_E2E_ENV is exactly "staging" AND VEGA_E2E_DRAFT_APPROVAL is exactly
 *    "owner-approved" (see docs/testing/VEGA_E2E_DRAFT_NOT_RUN.md §7).
 *  • VEGA_E2E_BASE_URL is set (there is deliberately NO default URL), is an
 *    absolute http(s) URL, carries NO userinfo/credentials and NO path, query or
 *    fragment — a bare origin only.
 *  • https is required. Plain http is tolerated ONLY for an isolated local Vega
 *    dev server on localhost / 127.0.0.1 / [::1].
 *  • PRODUCTION origins are rejected unconditionally: the active
 *    practice-pro-suite.vercel.app, the retired (HTTP 402) practice-pro-vega.vercel.app,
 *    the staging-degraded staging-practice-pro-vega.vercel.app, their www.
 *    variants and the Cloudflare production mirror. VEGA_E2E_ISOLATED_HOST can
 *    NEVER override a production host.
 *  • Every other *.vercel.app host is suspect: accepted ONLY when the env ALSO
 *    carries VEGA_E2E_ISOLATED_HOST=<the exact same host> — the positive
 *    identification of an isolated Vercel preview deployment.
 *  • Hostnames are compared case-insensitively with trailing DNS dots
 *    stripped, so no equivalent spelling (PRACTICE-PRO-SUITE.VERCEL.APP,
 *    practice-pro-suite.vercel.app.) can slip past the production denylist; a
 *    trailing-dot host that would otherwise be accepted is refused as a
 *    non-canonical spelling rather than silently rewritten.
 */

export interface VegaEnvAccepted {
  ok: true;
  /** Normalised bare origin (no trailing slash) for Playwright's use.baseURL. */
  baseUrl: string;
}

export interface VegaEnvRefused {
  ok: false;
  /** Precise, actionable reason — surfaced verbatim by the config's throw. */
  reason: string;
}

export type VegaEnvResult = VegaEnvAccepted | VegaEnvRefused;

/**
 * Production / retired / staging-degraded hosts — never valid VEGA E2E targets.
 * Extends the Atrium FORBIDDEN_ORIGINS list with the active production host,
 * the degraded staging alias and the Cloudflare production mirror.
 */
export const VEGA_PRODUCTION_HOSTS: readonly string[] = [
  "practice-pro-suite.vercel.app", // active production
  "practice-pro-vega.vercel.app", // retired — Vercel-suspended, HTTP 402
  "staging-practice-pro-vega.vercel.app", // staging-degraded alias — not isolated
  "www.practice-pro-suite.vercel.app",
  "www.practice-pro-vega.vercel.app",
  "practicepro.vercel.app",
  "practice-pro.vercel.app",
  "practice-pro-vega.woosh-mail.workers.dev", // Cloudflare production mirror
];

const REASON_PREFIX = "VEGA E2E GUARD: ";
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

function refuse(reason: string): VegaEnvRefused {
  return { ok: false, reason: REASON_PREFIX + reason };
}

/**
 * Show a non-secret env value (env name / approval) in a reason. NEVER used for
 * VEGA_E2E_BASE_URL, which may carry credentials.
 */
function show(value: string): string {
  return value === "" ? '"" (unset or empty)' : `"${value}"`;
}

/** DNS-equivalent spelling: lowercase, trailing dot(s) removed. */
function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.+$/, "");
}

export function isLocalVegaHost(hostname: string): boolean {
  return LOCAL_HOSTS.has(normalizeHost(hostname));
}

export function isVegaProductionHost(hostname: string): boolean {
  const host = normalizeHost(hostname);
  const bare = host.startsWith("www.") ? host.slice(4) : host;
  return VEGA_PRODUCTION_HOSTS.includes(host) || VEGA_PRODUCTION_HOSTS.includes(bare);
}

/** True for vercel.app itself and every subdomain — the "suspect" family. */
export function isVercelHost(hostname: string): boolean {
  const host = normalizeHost(hostname);
  return host === "vercel.app" || host.endsWith(".vercel.app");
}

/**
 * Validate the VEGA E2E environment. Returns { ok: true, baseUrl } ONLY when
 * every rule holds; { ok: false, reason } otherwise — there is no fallback.
 */
export function parseVegaEnv(env: NodeJS.ProcessEnv): VegaEnvResult {
  const stage = (env.VEGA_E2E_ENV ?? "").trim();
  if (stage !== "staging") {
    return refuse(
      `VEGA_E2E_ENV must be exactly "staging" (got ${show(stage)}) — the target environment ` +
        "cannot be positively identified, refusing to run.",
    );
  }

  const approval = (env.VEGA_E2E_DRAFT_APPROVAL ?? "").trim();
  if (approval !== "owner-approved") {
    return refuse(
      `VEGA_E2E_DRAFT_APPROVAL must be exactly "owner-approved" (got ${show(approval)}) — the Vega ` +
        "E2E draft is not approved for execution (docs/testing/VEGA_E2E_DRAFT_NOT_RUN.md §7).",
    );
  }

  const rawBaseUrl = (env.VEGA_E2E_BASE_URL ?? "").trim();
  if (!rawBaseUrl) {
    return refuse(
      "VEGA_E2E_BASE_URL is required — there is deliberately NO default URL; name the isolated " +
        "Vega staging origin explicitly.",
    );
  }

  let url: URL;
  try {
    url = new URL(rawBaseUrl);
  } catch {
    // The raw value is deliberately NOT echoed — an unparseable URL may still
    // carry a credential, and this reason is printed in CI logs.
    return refuse("VEGA_E2E_BASE_URL is not a valid absolute http(s) URL.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return refuse(`VEGA_E2E_BASE_URL must be http(s) — got protocol "${url.protocol}".`);
  }
  if (url.username || url.password) {
    return refuse("VEGA_E2E_BASE_URL must not carry userinfo/credentials.");
  }
  if (url.pathname !== "/") {
    return refuse(`VEGA_E2E_BASE_URL must be a bare origin — path "${url.pathname}" is not allowed.`);
  }
  if (url.search || url.hash) {
    return refuse(
      `VEGA_E2E_BASE_URL must be a bare origin — ${url.search ? "query" : "fragment"} "${url.search || url.hash}" is not allowed.`,
    );
  }

  const hostname = normalizeHost(url.hostname);
  if (isVegaProductionHost(hostname)) {
    return refuse(
      `VEGA_E2E_BASE_URL host "${hostname}" is a PRODUCTION, retired or staging-degraded host — never a ` +
        "valid VEGA E2E target. VEGA_E2E_ISOLATED_HOST cannot override it.",
    );
  }

  const isolatedHost = normalizeHost(env.VEGA_E2E_ISOLATED_HOST ?? "");
  if (isVercelHost(hostname) && !isolatedHost) {
    return refuse(
      `VEGA_E2E_BASE_URL host "${hostname}" is a *.vercel.app host that is not positively identified — set ` +
        `VEGA_E2E_ISOLATED_HOST=${hostname} to confirm it is an isolated Vercel preview for Vega staging.`,
    );
  }
  if (isolatedHost && isolatedHost !== hostname) {
    return refuse(
      `VEGA_E2E_ISOLATED_HOST ("${isolatedHost}") does not match the VEGA_E2E_BASE_URL host ("${hostname}") — ` +
        "the isolated host must be identified exactly.",
    );
  }
  // The URL parser already lowercases hostnames, so a difference here is a
  // trailing DNS dot — a non-canonical spelling that would seed cookies and
  // origin-scoped state under a different host key. Refuse it (no silent rewrite).
  if (url.hostname !== hostname) {
    return refuse(
      `VEGA_E2E_BASE_URL host "${url.hostname}" is not a canonical DNS name (trailing dot) — ` +
        "spell the host exactly as it is served.",
    );
  }

  if (url.protocol === "http:" && !isLocalVegaHost(hostname)) {
    return refuse(
      `VEGA_E2E_BASE_URL must be https — plain http is allowed only for an isolated local dev server ` +
        `(localhost / 127.0.0.1), got ${url.protocol} for host "${hostname}".`,
    );
  }

  return { ok: true, baseUrl: url.origin };
}

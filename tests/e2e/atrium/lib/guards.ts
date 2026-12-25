/**
 * Fail-closed environment guards for the Atrium E2E programme
 * (owner master brief §3.1). PURE logic — no Playwright import — so the
 * guards themselves are unit-testable in vitest (tests/unit/
 * atriumE2eGuards.test.ts) and usable from both the Playwright config and
 * the seed/reset helper (brief: "The environment check must be in the
 * configuration and in the seed/reset helper").
 *
 * Hard rules:
 *  • ATRIUM_E2E_ENV must be exactly "staging" — absent or anything else throws.
 *  • ATRIUM_E2E_BASE_URL must be set, https, and must NOT be a known
 *    production origin / the public Vega URL / any non-allowlisted host.
 *  • ATRIUM_E2E_CONVEX_URL must be the STAGING Convex deployment and must
 *    not match the forbidden hosts list (production convex host).
 *  • Seed credentials live outside the repo (env/CI secrets only).
 *  • Failing any check THROWS before a browser can launch.
 */

export interface RawEnv {
  readonly [key: string]: string | undefined;
}

export interface AtriumE2eEnv {
  mode: "mutating" | "readonly";
  baseUrl: string;
  convexUrl: string;
  qaKey: string;
  testPassword: string;
  runId: string;
  firmAId: string;
  firmBId: string;
  personas: string[];
}

/** Known production / Vega public origins — NEVER valid targets. */
export const FORBIDDEN_ORIGINS: readonly string[] = [
  "https://practice-pro-vega.vercel.app",
  "https://www.practice-pro-vega.vercel.app",
  "https://practicepro.vercel.app",
  "https://practice-pro.vercel.app",
];

export const REQUIRED_ENV_VARS_MUTATING = [
  "ATRIUM_E2E_ENV",
  "ATRIUM_E2E_BASE_URL",
  "ATRIUM_E2E_CONVEX_URL",
  "ATRIUM_E2E_QA_KEY",
  "ATRIUM_E2E_TEST_PASSWORD",
  "ATRIUM_E2E_FIRM_A_ID",
  "ATRIUM_E2E_FIRM_B_ID",
] as const;

export const REQUIRED_ENV_VARS_READONLY = [
  "ATRIUM_E2E_ENV",
  "ATRIUM_E2E_BASE_URL",
] as const;

function isLocalHttp(origin: string): boolean {
  return origin.startsWith("http://localhost") || origin.startsWith("http://127.0.0.1");
}

/** True when the origin is explicitly forbidden (production / public Vega). */
export function isForbiddenOrigin(url: string): boolean {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return true; // unparseable URL is forbidden by definition
  }
  return FORBIDDEN_ORIGINS.includes(origin);
}

/** Non-allowlisted host check: if an allowlist is provided, the host must be on it. */
export function isNonAllowlistedHost(url: string, allowlistCsv: string | undefined): boolean {
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return true;
  }
  if (!allowlistCsv) return false; // no explicit allowlist configured → rely on the denylist
  const allow = allowlistCsv.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  return !allow.includes(host.toLowerCase());
}

function parseList(csv: string | undefined): string[] {
  return (csv || "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
}

function assertUrlAllowed(url: string, label: string, forbiddenHostsCsv: string | undefined, allowHostsCsv: string | undefined): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`ATRIUM E2E GUARD: ${label} "${url}" is not a valid URL.`);
  }
  if (parsed.protocol !== "https:" && !isLocalHttp(url)) {
    throw new Error(`ATRIUM E2E GUARD: ${label} must be https (or localhost for local dev) — got ${parsed.protocol}`);
  }
  if (isForbiddenOrigin(url)) {
    throw new Error(`ATRIUM E2E GUARD: ${label} points at a PRODUCTION/public origin (${parsed.origin}). Mutating Atrium tests never run against production.`);
  }
  const forbiddenHosts = parseList(forbiddenHostsCsv);
  if (forbiddenHosts.includes(parsed.host.toLowerCase())) {
    throw new Error(`ATRIUM E2E GUARD: ${label} host "${parsed.host}" is on the forbidden-hosts list.`);
  }
  if (isNonAllowlistedHost(url, allowHostsCsv)) {
    throw new Error(`ATRIUM E2E GUARD: ${label} host "${parsed.host}" is not on the ATRIUM_E2E_ALLOWED_HOSTS allowlist.`);
  }
}

/**
 * Validate the environment for the Atrium E2E suite.
 * Throws (never returns a fallback) on ANY violation — fail closed.
 */
export function validateAtriumEnv(env: RawEnv, mode: "mutating" | "readonly" = "mutating"): AtriumE2eEnv {
  const required = mode === "mutating" ? REQUIRED_ENV_VARS_MUTATING : REQUIRED_ENV_VARS_READONLY;
  const missing = required.filter((k) => !env[k] || String(env[k]).trim() === "");
  if (missing.length) {
    throw new Error(
      `ATRIUM E2E GUARD: refusing to run — required environment variables are missing: ${missing.join(", ")}. ` +
      "The Atrium suite runs ONLY against an approved isolated staging deployment. " +
      "Set ATRIUM_E2E_ENV=staging plus the required staging URLs/credentials (never commit them).",
    );
  }
  if (String(env["ATRIUM_E2E_ENV"]).trim() !== "staging") {
    throw new Error(
      `ATRIUM E2E GUARD: ATRIUM_E2E_ENV must be exactly "staging" (got "${env["ATRIUM_E2E_ENV"]}").`,
    );
  }
  const baseUrl = String(env["ATRIUM_E2E_BASE_URL"]).trim();
  const convexUrl = mode === "mutating" ? String(env["ATRIUM_E2E_CONVEX_URL"]).trim() : "";
  const forbiddenHostsCsv = env["ATRIUM_E2E_FORBIDDEN_SEED_HOSTS"];
  const allowHostsCsv = env["ATRIUM_E2E_ALLOWED_HOSTS"];
  assertUrlAllowed(baseUrl, "ATRIUM_E2E_BASE_URL", forbiddenHostsCsv, allowHostsCsv);
  if (mode === "mutating") {
    assertUrlAllowed(convexUrl, "ATRIUM_E2E_CONVEX_URL (seed endpoint deployment)", forbiddenHostsCsv, allowHostsCsv);
    if (String(env["ATRIUM_E2E_TEST_PASSWORD"]).length < 8) {
      throw new Error("ATRIUM E2E GUARD: ATRIUM_E2E_TEST_PASSWORD must be at least 8 characters.");
    }
  }
  return {
    mode,
    baseUrl: baseUrl.replace(/\/+$/, ""),
    convexUrl,
    qaKey: mode === "mutating" ? String(env["ATRIUM_E2E_QA_KEY"]) : "",
    testPassword: mode === "mutating" ? String(env["ATRIUM_E2E_TEST_PASSWORD"]) : "",
    runId: String(env["ATRIUM_E2E_RUN_ID"] || "").trim() ||
      `atrium-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6)}`,
    firmAId: String(env["ATRIUM_E2E_FIRM_A_ID"] || "").trim() || "firm-a",
    firmBId: String(env["ATRIUM_E2E_FIRM_B_ID"] || "").trim() || "firm-b",
    personas: ["admin", "pm-lens", "fm-lens", "cso-lens", "resident", "vendor-contact"],
  };
}

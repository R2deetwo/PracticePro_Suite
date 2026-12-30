/**
 * Unit tests for the VEGA E2E fail-closed environment guard (stabilisation
 * Part E3, 2026-12-30). The guard is pure logic (no Playwright import) so
 * these RUN in vitest — executable evidence that playwright.vega.draft.config.ts
 * can never load against production, the retired origin or an unidentified
 * environment.
 */
import { describe, it, expect } from "vitest";
import {
  parseVegaEnv,
  VEGA_PRODUCTION_HOSTS,
  isVegaProductionHost,
  isVercelHost,
} from "../e2e/vega-draft/vegaEnvGuard";

/** A fully-sanctioned environment: non-Vercel https staging origin. */
const approved = (over: Record<string, string | undefined> = {}): NodeJS.ProcessEnv => ({
  VEGA_E2E_ENV: "staging",
  VEGA_E2E_DRAFT_APPROVAL: "owner-approved",
  VEGA_E2E_BASE_URL: "https://vega-staging.example.com",
  ...over,
});

const PREVIEW = "vega-staging-preview.vercel.app";
const isolated = (baseUrl: string, host = PREVIEW): NodeJS.ProcessEnv =>
  approved({ VEGA_E2E_BASE_URL: baseUrl, VEGA_E2E_ISOLATED_HOST: host });

describe("vega e2e fail-closed environment guard — identification", () => {
  it("accepts a fully-sanctioned staging environment and returns a bare origin", () => {
    const parsed = parseVegaEnv(approved());
    expect(parsed).toEqual({ ok: true, baseUrl: "https://vega-staging.example.com" });
    // Trailing slash is normalised away — Playwright baseURL must be a bare origin.
    expect(parseVegaEnv(approved({ VEGA_E2E_BASE_URL: "https://vega-staging.example.com/" }))).toEqual({
      ok: true,
      baseUrl: "https://vega-staging.example.com",
    });
  });

  it("REFUSES when VEGA_E2E_ENV is unset, empty or not exactly 'staging'", () => {
    expect(parseVegaEnv(approved({ VEGA_E2E_ENV: undefined })).ok).toBe(false);
    expect(parseVegaEnv(approved({ VEGA_E2E_ENV: "" })).ok).toBe(false);
    expect(parseVegaEnv(approved({ VEGA_E2E_ENV: "production" }))).toMatchObject({
      ok: false,
      reason: expect.stringContaining('VEGA_E2E_ENV must be exactly "staging"'),
    });
    expect(parseVegaEnv(approved({ VEGA_E2E_ENV: "Staging" })).ok).toBe(false);
    expect(parseVegaEnv({}).ok).toBe(false);
  });

  it("REFUSES when the draft is not approved (unset, empty, wrong value)", () => {
    for (const approval of [undefined, "", "approved", "owner-Approved"]) {
      const result = parseVegaEnv(approved({ VEGA_E2E_DRAFT_APPROVAL: approval }));
      expect(result).toMatchObject({ ok: false, reason: expect.stringContaining("VEGA_E2E_DRAFT_APPROVAL") });
      if (!result.ok) expect(result.reason).toContain("VEGA_E2E_DRAFT_NOT_RUN.md");
    }
  });

  it("REFUSES when VEGA_E2E_BASE_URL is unset or empty — there is no default URL", () => {
    for (const baseUrl of [undefined, "", "   "]) {
      const result = parseVegaEnv(approved({ VEGA_E2E_BASE_URL: baseUrl }));
      expect(result).toMatchObject({ ok: false, reason: expect.stringContaining("VEGA_E2E_BASE_URL is required") });
    }
  });

  it("REFUSES an unparseable or non-http(s) VEGA_E2E_BASE_URL without echoing it", () => {
    for (const baseUrl of ["vega-staging.example.com", "localhost:5199", "https://", "ftp://vega-staging.example.com"]) {
      const result = parseVegaEnv(approved({ VEGA_E2E_BASE_URL: baseUrl }));
      expect(result).toMatchObject({ ok: false });
      if (!result.ok) expect(result.reason).toMatch(/^VEGA E2E GUARD: VEGA_E2E_BASE_URL/);
    }
  });
});

describe("vega e2e fail-closed environment guard — production and Vercel hosts", () => {
  it("REFUSES every production / retired / staging-degraded origin even with the isolated-host flag", () => {
    expect(VEGA_PRODUCTION_HOSTS.length).toBeGreaterThan(0);
    for (const host of VEGA_PRODUCTION_HOSTS) {
      const result = parseVegaEnv(isolated(`https://${host}`, host));
      expect(result, host).toMatchObject({ ok: false, reason: expect.stringContaining("PRODUCTION") });
      expect(isVegaProductionHost(host), host).toBe(true);
    }
  });

  it("REFUSES DNS-equivalent spellings of production hosts (www., case, trailing dot, port)", () => {
    const variants = [
      "https://www.practice-pro-suite.vercel.app",
      "https://PRACTICE-PRO-SUITE.VERCEL.APP",
      "https://practice-pro-suite.vercel.app.",
      "https://practice-pro-suite.vercel.app:8443",
      "https://practice-pro-vega.vercel.app.",
      "http://staging-practice-pro-vega.vercel.app",
    ];
    for (const baseUrl of variants) {
      const host = new URL(baseUrl).hostname;
      const result = parseVegaEnv(approved({ VEGA_E2E_BASE_URL: baseUrl, VEGA_E2E_ISOLATED_HOST: host }));
      expect(result, baseUrl).toMatchObject({ ok: false, reason: expect.stringContaining("PRODUCTION") });
    }
  });

  it("REFUSES an unidentified *.vercel.app host — the flag must be set AND match exactly", () => {
    expect(isVercelHost(PREVIEW)).toBe(true);
    expect(parseVegaEnv(approved({ VEGA_E2E_BASE_URL: `https://${PREVIEW}` }))).toMatchObject({
      ok: false,
      reason: expect.stringContaining("not positively identified"),
    });
    expect(parseVegaEnv(isolated(`https://${PREVIEW}`, "other-preview.vercel.app"))).toMatchObject({
      ok: false,
      reason: expect.stringContaining("does not match"),
    });
    // A flag naming a different host than a non-Vercel target is also a mis-identification.
    expect(parseVegaEnv(approved({ VEGA_E2E_ISOLATED_HOST: PREVIEW })).ok).toBe(false);
  });

  it("ACCEPTS an isolated *.vercel.app host when VEGA_E2E_ISOLATED_HOST names the exact same host", () => {
    expect(parseVegaEnv(isolated(`https://${PREVIEW}/`))).toEqual({ ok: true, baseUrl: `https://${PREVIEW}` });
    // Case-insensitive host comparison (DNS names are case-insensitive).
    expect(parseVegaEnv(isolated(`https://VEGA-Staging-Preview.vercel.app`)).ok).toBe(true);
    // A trailing-dot spelling is DNS-equivalent but NOT canonical — refused, never rewritten.
    expect(parseVegaEnv(isolated(`https://${PREVIEW}.`))).toMatchObject({
      ok: false,
      reason: expect.stringContaining("not a canonical DNS name"),
    });
  });
});

describe("vega e2e fail-closed environment guard — URL shape and scheme", () => {
  it("ACCEPTS localhost targets, including plain http for an isolated local dev server", () => {
    for (const baseUrl of [
      "http://localhost:5199",
      "https://localhost",
      "http://127.0.0.1:3000",
      "http://[::1]:5199",
    ]) {
      expect(parseVegaEnv(approved({ VEGA_E2E_BASE_URL: baseUrl })), baseUrl).toEqual({ ok: true, baseUrl });
    }
  });

  it("REFUSES userinfo/credentials in VEGA_E2E_BASE_URL (and does not echo the secret)", () => {
    for (const creds of ["user:pa55w0rd", "user", ":pa55w0rd"]) {
      const result = parseVegaEnv(approved({ VEGA_E2E_BASE_URL: `https://${creds}@vega-staging.example.com` }));
      expect(result).toMatchObject({ ok: false, reason: expect.stringContaining("userinfo/credentials") });
      if (!result.ok) expect(result.reason).not.toContain("pa55w0rd");
    }
    // Even on an identified Vercel preview.
    expect(parseVegaEnv(isolated(`https://user:pa55w0rd@${PREVIEW}`))).toMatchObject({ ok: false });
  });

  it("REFUSES any path, query or fragment — the base URL must be a bare origin", () => {
    for (const [suffix, word] of [
      ["/app", "path"],
      ["/login?next=/", "path"],
      ["?env=staging", "query"],
      ["#staging", "fragment"],
    ] as const) {
      const result = parseVegaEnv(approved({ VEGA_E2E_BASE_URL: `https://vega-staging.example.com${suffix}` }));
      expect(result, suffix).toMatchObject({ ok: false, reason: expect.stringContaining(`bare origin — ${word}`) });
    }
  });

  it("REFUSES plain http unless the host is localhost / 127.0.0.1 — https is required otherwise", () => {
    expect(parseVegaEnv(approved({ VEGA_E2E_BASE_URL: "http://vega-staging.example.com" }))).toMatchObject({
      ok: false,
      reason: expect.stringContaining("must be https"),
    });
    expect(parseVegaEnv(isolated(`http://${PREVIEW}`))).toMatchObject({
      ok: false,
      reason: expect.stringContaining("must be https"),
    });
    // Look-alikes are NOT localhost.
    for (const baseUrl of ["http://localhost.example.com", "http://127.0.0.1.evil.example", "http://localhost.localhost"]) {
      expect(parseVegaEnv(approved({ VEGA_E2E_BASE_URL: baseUrl })).ok, baseUrl).toBe(false);
    }
    expect(parseVegaEnv(approved({ VEGA_E2E_BASE_URL: "https://vega-staging.example.com:8443" }))).toEqual({
      ok: true,
      baseUrl: "https://vega-staging.example.com:8443",
    });
  });
});

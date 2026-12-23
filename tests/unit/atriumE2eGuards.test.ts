/**
 * Unit tests for the Atrium E2E fail-closed guards (owner master brief
 * §3.1). These RUN in this repo's vitest suite — the guard logic itself is
 * executable evidence that the suite can never point at production.
 */
import { describe, it, expect } from "vitest";
import {
  validateAtriumEnv,
  isForbiddenOrigin,
  isNonAllowlistedHost,
  FORBIDDEN_ORIGINS,
} from "../e2e/atrium/lib/guards";

const baseEnv = (over: Record<string, string | undefined> = {}) => ({
  ATRIUM_E2E_ENV: "staging",
  ATRIUM_E2E_BASE_URL: "https://staging-practice-pro-vega.vercel.app",
  ATRIUM_E2E_CONVEX_URL: "https://staging-fixture.convex.cloud",
  ATRIUM_E2E_QA_KEY: "qa-key-staging-only",
  ATRIUM_E2E_TEST_PASSWORD: "qa-synthetic-password",
  ATRIUM_E2E_FIRM_A_ID: "firm-a",
  ATRIUM_E2E_FIRM_B_ID: "firm-b",
  ...over,
});

describe("atrium e2e fail-closed guards", () => {
  it("accepts a fully-provided staging environment", () => {
    const parsed = validateAtriumEnv(baseEnv());
    expect(parsed.mode).toBe("mutating");
    expect(parsed.baseUrl).toBe("https://staging-practice-pro-vega.vercel.app");
    expect(parsed.convexUrl).toBe("https://staging-fixture.convex.cloud");
  });

  it("THROWS when ATRIUM_E2E_ENV is absent or not exactly 'staging'", () => {
    const missing = { ...baseEnv() } as Record<string, string | undefined>;
    delete missing["ATRIUM_E2E_ENV"];
    expect(() => validateAtriumEnv(missing)).toThrow(/required environment variables are missing: ATRIUM_E2E_ENV/);
    expect(() => validateAtriumEnv(baseEnv({ ATRIUM_E2E_ENV: "production" }))).toThrow(/must be exactly "staging"/);
  });

  it("THROWS when the base URL is the public Vega production origin", () => {
    expect(() =>
      validateAtriumEnv(baseEnv({ ATRIUM_E2E_BASE_URL: FORBIDDEN_ORIGINS[0] })),
    ).toThrow(/PRODUCTION\/public origin/);
    expect(isForbiddenOrigin("https://practice-pro-vega.vercel.app")).toBe(true);
    expect(isForbiddenOrigin("https://staging-practice-pro-vega.vercel.app")).toBe(false);
  });

  it("THROWS when the seed endpoint points at a forbidden (production) Convex host", () => {
    expect(() =>
      validateAtriumEnv(
        baseEnv({
          ATRIUM_E2E_CONVEX_URL: "https://prod-deployment.convex.cloud",
          ATRIUM_E2E_FORBIDDEN_SEED_HOSTS: "prod-deployment.convex.cloud",
        }),
      ),
    ).toThrow(/forbidden-hosts list/);
  });

  it("THROWS on non-allowlisted hosts when an allowlist is configured", () => {
    expect(
      isNonAllowlistedHost("https://evil.example.com", "staging-practice-pro-vega.vercel.app"),
    ).toBe(true);
    expect(
      isNonAllowlistedHost("https://staging-practice-pro-vega.vercel.app", "staging-practice-pro-vega.vercel.app"),
    ).toBe(false);
  });

  it("THROWS on non-https targets (except explicit localhost)", () => {
    expect(() => validateAtriumEnv(baseEnv({ ATRIUM_E2E_BASE_URL: "http://staging.example.com" }))).toThrow(/https/);
    const local = validateAtriumEnv(baseEnv({ ATRIUM_E2E_BASE_URL: "http://localhost:4173" }));
    expect(local.baseUrl).toBe("http://localhost:4173");
  });

  it("THROWS when the synthetic password is too short", () => {
    expect(() => validateAtriumEnv(baseEnv({ ATRIUM_E2E_TEST_PASSWORD: "short" }))).toThrow(/at least 8 characters/);
  });

  it("readonly mode needs only the staging env + base URL (no seed credentials)", () => {
    const parsed = validateAtriumEnv(
      {
        ATRIUM_E2E_ENV: "staging",
        ATRIUM_E2E_BASE_URL: "https://staging-practice-pro-vega.vercel.app",
      },
      "readonly",
    );
    expect(parsed.mode).toBe("readonly");
    expect(parsed.qaKey).toBe("");
  });
});

/**
 * Atrium E2E Playwright configuration (owner master brief §3).
 *
 * FAIL CLOSED: parseAtriumEnv() throws BEFORE any browser can launch when
 *   • ATRIUM_E2E_ENV is absent or not exactly "staging";
 *   • the base URL or the staging Convex (seed) URL is missing, non-https,
 *     a known production origin, the public Vega URL, or a non-allowlisted host;
 *   • the seed key / firm anchors / synthetic password are missing.
 * The same guard runs again inside the seed helper (global-setup + qaClient)
 * so no mutating call can ever bypass the config check.
 *
 * Projects:
 *   atrium-staging  — account-creating, state-mutating, role-based tests.
 *   atrium-readonly — read-only smoke against the SAME approved staging origin.
 * The Vega draft (tests/e2e/vega-draft/, playwright.vega.draft.config.ts) is
 * NOT part of this config and is never executed — see
 * docs/testing/VEGA_E2E_DRAFT_NOT_RUN.md.
 */
import { defineConfig, devices } from "@playwright/test";
import { parseAtriumEnv } from "./tests/e2e/atrium/lib/env";

// Throws with a precise message when the environment is not sanctioned.
const atriumEnv = parseAtriumEnv();

export default defineConfig({
  testDir: "tests/e2e/atrium",
  outputDir: "test-results/atrium",
  globalSetup: "./tests/e2e/atrium/global-setup.ts",
  fullyParallel: false, // sequential: cross-role workflows share fixture state
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report/atrium", open: "never" }],
    ["json", { outputFile: "test-results/atrium/run.json" }],
  ],
  use: {
    baseURL: atriumEnv.baseUrl,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    actionTimeout: 15_000,
  },
  projects: [
    {
      name: "atrium-staging",
      testIgnore: /\/readonly\//,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "atrium-readonly",
      testMatch: /\/readonly\//,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});

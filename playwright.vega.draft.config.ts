/**
 * VEGA E2E DRAFT CONFIG — DO NOT RUN.
 *
 * This configuration is intentionally inert: it throws at load time unless the
 * environment passes the fail-closed guard in tests/e2e/vega-draft/vegaEnvGuard.ts
 * (parseVegaEnv, unit-tested in tests/unit/vegaEnvGuard.test.ts). The guard
 * requires VEGA_E2E_ENV=staging AND VEGA_E2E_DRAFT_APPROVAL=owner-approved AND an
 * explicit, positively identified non-production VEGA_E2E_BASE_URL (a bare
 * https origin; plain http only for localhost; no credentials/path; never
 * practice-pro-suite.vercel.app, the retired practice-pro-vega.vercel.app or the
 * degraded staging-practice-pro-vega.vercel.app; any other *.vercel.app host only
 * with the matching VEGA_E2E_ISOLATED_HOST). That combination is not set
 * anywhere in CI, package scripts or documentation — execution is gated behind
 * a future owner decision and a dedicated isolated Vega staging environment (see
 * docs/testing/VEGA_E2E_DRAFT_NOT_RUN.md §7, "Execution gate — future only").
 *
 * The draft specs live in tests/e2e/vega-draft/ and are marked test.fixme —
 * they are a scaffold, not a suite. The Atrium config never discovers this
 * directory, the default playwright.config.ts ignores it, and no CI workflow
 * references this file. VEGA E2E and Atrium E2E are separate programmes with
 * separate guards and separate environment variables.
 */
import { defineConfig, devices } from "@playwright/test";
import { parseVegaEnv } from "./tests/e2e/vega-draft/vegaEnvGuard";

const vegaEnv = parseVegaEnv(process.env);
if (!vegaEnv.ok) {
  throw new Error(
    "VEGA E2E DRAFT IS NOT APPROVED FOR EXECUTION. " +
      vegaEnv.reason +
      " See docs/testing/VEGA_E2E_DRAFT_NOT_RUN.md — turning this draft into " +
      "executable tests requires an owner decision, an isolated Vega staging " +
      "frontend + separate staging Convex deployment, synthetic fixtures and " +
      "approved test email/payment/AI environments. VEGA_E2E_ENV=staging, " +
      "VEGA_E2E_DRAFT_APPROVAL=owner-approved and an identified non-production " +
      "VEGA_E2E_BASE_URL must ALL be set to override at your own risk.",
  );
}

export default defineConfig({
  testDir: "tests/e2e/vega-draft",
  outputDir: "test-results/vega-draft",
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: vegaEnv.baseUrl,
    trace: "retain-on-failure",
  },
  projects: [{ name: "vega-draft-staging", use: { ...devices["Desktop Chrome"] } }],
});

/**
 * VEGA E2E DRAFT CONFIG — DO NOT RUN.
 *
 * This configuration is intentionally inert: it throws at load time unless
 * BOTH VEGA_E2E_ENV=staging AND VEGA_E2E_DRAFT_APPROVAL=owner-approved are
 * set. That combination is not set anywhere in CI, package scripts or
 * documentation — execution is gated behind a future owner decision and a
 * dedicated isolated Vega staging environment (see
 * docs/testing/VEGA_E2E_DRAFT_NOT_RUN.md §7, "Execution gate — future only").
 *
 * The draft specs live in tests/e2e/vega-draft/ and are marked test.fixme —
 * they are a scaffold, not a suite. The Atrium config never discovers this
 * directory, the default playwright.config.ts ignores it, and no CI
 * workflow references this file.
 */
import { defineConfig, devices } from "@playwright/test";

if (process.env.VEGA_E2E_ENV !== "staging" || process.env.VEGA_E2E_DRAFT_APPROVAL !== "owner-approved") {
  throw new Error(
    "VEGA E2E DRAFT IS NOT APPROVED FOR EXECUTION. " +
      "See docs/testing/VEGA_E2E_DRAFT_NOT_RUN.md — turning this draft into " +
      "executable tests requires an owner decision, an isolated Vega staging " +
      "frontend + separate staging Convex deployment, synthetic fixtures and " +
      "approved test email/payment/AI environments. Set VEGA_E2E_ENV=staging " +
      "AND VEGA_E2E_DRAFT_APPROVAL=owner-approved to override at your own risk.",
  );
}

export default defineConfig({
  testDir: "tests/e2e/vega-draft",
  outputDir: "test-results/vega-draft",
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.VEGA_E2E_BASE_URL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "vega-draft-staging", use: { ...devices["Desktop Chrome"] } }],
});

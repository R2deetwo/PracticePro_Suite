/**
 * Demo acceptance Playwright configuration (Phase 4/WP15–18 + Phase 7,
 * Master Remediation Programme, 2026-12-25).
 *
 * Runs the three-product acceptance suite against the DEPLOYED application
 * using the PROVISIONED demo environment (convex/demoProvisioning.ts).
 *
 * FAIL CLOSED — identical philosophy to playwright.atrium.config.ts: the
 * config THROWS before any browser launches unless
 *   • DEMO_ACCEPTANCE_ENV is exactly "production" (this suite runs against
 *     the deployed app and the provisioned demo organisations — never
 *     localhost, never staging),
 *   • DEMO_ACCEPTANCE_BASE_URL is the deployed https origin,
 *   • the demo credential material is present (env-supplied by the owner —
 *     stored as GitHub Actions secrets, never committed).
 *
 * Owner workflow: trigger provisioning (demo-provision.yml / founder app),
 * set the demo passwords as repository secrets, then run
 * .github/workflows/demo-acceptance.yml (workflow_dispatch). The specs
 * cover: product resolution per role, the Vega RESTRICTED-matter denial on
 * direct URL + backend, the Sentry CSO OTP flow through the demo OTP test
 * sink, the Main Gate station PIN path, and resident-profile spot checks.
 */
import { defineConfig, devices } from "@playwright/test";

function parseDemoEnv() {
  const env = process.env.DEMO_ACCEPTANCE_ENV;
  if (env !== "production") {
    throw new Error(
      "demo-acceptance: DEMO_ACCEPTANCE_ENV must be exactly 'production' — " +
      "this suite runs against the DEPLOYED application and the provisioned demo organisations.",
    );
  }
  const baseUrl = process.env.DEMO_ACCEPTANCE_BASE_URL;
  if (!baseUrl || !baseUrl.startsWith("https://")) {
    throw new Error("demo-acceptance: DEMO_ACCEPTANCE_BASE_URL must be an https deployed origin.");
  }
  const mustHave = [
    "DEMO_ATRIUM_OWNER_EMAIL",
    "DEMO_ATRIUM_OWNER_PASSWORD",
    "DEMO_VEGA_PARALEGAL_EMAIL",
    "DEMO_VEGA_PARALEGAL_PASSWORD",
    "DEMO_SENTRY_CSO_EMAIL",
  ];
  const missing = mustHave.filter((k) => !process.env[k]);
  if (missing.length) {
    throw new Error(
      `demo-acceptance: missing demo credential material: ${missing.join(", ")}. ` +
      "Provision the demo environment and set the secrets (owner-only). Never commit credentials.",
    );
  }
  return { baseUrl };
}

const demoEnv = parseDemoEnv();

export default defineConfig({
  testDir: "tests/e2e/demo",
  outputDir: "test-results/demo",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report/demo", open: "never" }],
    ["json", { outputFile: "test-results/demo/run.json" }],
  ],
  use: {
    baseURL: demoEnv.baseUrl,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "demo-chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "demo-mobile", use: { ...devices["Pixel 7"] } },
  ],
});

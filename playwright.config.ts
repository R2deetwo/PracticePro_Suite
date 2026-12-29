import { defineConfig, devices } from '@playwright/test';

/**
 * E2E smoke suite (security review 2026-11-18, Copilot finding: "CI lacks
 * meaningful end-to-end coverage").
 *
 * Two layers:
 *  - tests/e2e/public-smoke.spec.ts — runs against ANY deployed public URL
 *    (default: production). Read-only + the rate-limited public AI panel;
 *    safe to run against production on every push.
 *  - tests/e2e/staging-*.spec.ts — account-creating flows (signup,
 *    authentication, firm isolation). These run ONLY when STAGING_URL is
 *    provided, never against production. Until the staging environment
 *    exists (see staging-deploy.yml for the one-time setup) they are
 *    skipped automatically.
 *
 * Run locally:  npx playwright test
 *   PUBLIC_BASE_URL=https://practice-pro-suite.vercel.app npx playwright test
 */
export default defineConfig({
  testDir: 'tests/e2e',
  // The Atrium programme (playwright.atrium.config.ts), the Vega draft
  // scaffold (tests/e2e/vega-draft/, playwright.vega.draft.config.ts) and
  // the DEMO ACCEPTANCE programme (tests/e2e/demo/,
  // playwright.demo.config.ts — the only config whose fail-closed
  // parseDemoEnv() guard enforces the DEMO_* credentials) are SEPARATE
  // configs with their own fail-closed guards — this default public smoke
  // config must never discover them. The demo spec has NO runtime skip of
  // its own by design (it is fail-closed at config level), so discovering
  // it here produced 7 guaranteed failures in every smoke run
  // (2026-12-25 run #544-#555 evidence).
  testIgnore: ['atrium/**', 'vega-draft/**', 'demo/**'],
  fullyParallel: false, // sequential: account flows must not race each other
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI
    ? [['github'], ['json', { outputFile: 'test-results/smoke-results.json' }]]
    : 'list',
  timeout: 60_000,
  use: {
    baseURL: process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || 'https://practice-pro-suite.vercel.app',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // The fake media stream grants the mic the Vox takes need without a
        // real device — ALWAYS on, not just for the audit binary. The Round
        // 24 busy-guard spec records real takes; on plain registry Chromium
        // (the e2e-smoke CI path) getUserMedia used to reject, the recorder
        // never started and the tests hung to their 120s timeouts.
        // Local runs can still point at a pre-installed Chromium (the audit
        // scripts' binary — PLAYWRIGHT_CHROMIUM_PATH).
        launchOptions: {
          ...(process.env.PLAYWRIGHT_CHROMIUM_PATH
            ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
            : {}),
          args: [
            '--use-fake-device-for-media-stream',
            '--use-fake-ui-for-media-stream',
            '--autoplay-policy=no-user-gesture-required',
          ],
        },
      },
    },
  ],
});

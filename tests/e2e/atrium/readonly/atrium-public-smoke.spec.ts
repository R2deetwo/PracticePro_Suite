/**
 * ATRIUM READ-ONLY SMOKE — runs against the approved Atrium STAGING origin
 * only (the fail-closed config guard already threw otherwise). No
 * account-creating, no mutating action: public surfaces + portal login
 * page states. The mutating suites live outside /readonly/.
 */
import { test, expect } from "../lib/test-fixtures";
import { primeStagingConsent } from "../lib/login";

test.describe("atrium-readonly: public surfaces", () => {
  test("A-RO1: the Atrium origin renders Atrium branding, not Vega practice-management screens", async ({ page }) => {
    await primeStagingConsent(page);
    await page.goto("/atrium", { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toContainText(/atrium/i, { timeout: 20_000 });
  });

  test("A-RO2: the residents' portal login route exists and is the Atrium portal", async ({ page }) => {
    await primeStagingConsent(page);
    await page.goto("/portal/tenant/login", { waitUntil: "domcontentloaded" });
    await expect(page.locator('input[type="email"]').first()).toBeVisible();
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
  });

  test("A-RO3: the setup-password route rejects a malformed token with the invalid state", async ({ page }) => {
    await primeStagingConsent(page);
    await page.goto("/setup-password?token=not-a-real-token-qa", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByText(/invalid|expired|not found|no_token|problem/i).first(),
    ).toBeVisible({ timeout: 20_000 });
  });

  test("A-RO4: no uncaught exceptions or console errors on public surfaces", async ({ page }) => {
    const problems: string[] = [];
    page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
    });
    await primeStagingConsent(page);
    for (const route of ["/atrium", "/portal/tenant/login", "/setup-password?token=not-a-real-token-qa"]) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1500);
    }
    expect(problems, `console/page errors: ${problems.slice(0, 8).join(" | ")}`).toEqual([]);
  });
});

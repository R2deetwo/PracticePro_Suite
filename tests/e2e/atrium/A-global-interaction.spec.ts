/**
 * SUITE A — Global app interaction and navigation coverage (brief §4.A).
 * Executed where the product's DOM is confirmed by code audit; the wider
 * interaction inventory is crawled systematically by J-interaction-inventory.
 */
import { test, expect } from "./lib/test-fixtures";
import { api as convexApi } from "../../../convex/_generated/api";
import { primeStagingConsent, staffLogin, logoutIfPossible } from "./lib/login";

test.describe("A: global interaction and navigation", () => {
  test("A1: staff login reaches the Atrium workspace (not Vega practice-management screens)", async ({ page, atrium }) => {
    const { fx, api } = atrium;
    await staffLogin(page, api.env.baseUrl, fx.staff.adminA.email, api.password);
    await page.goto(`${api.env.baseUrl}/?view=dashboard`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2000);
    const body = await page.locator("body").innerText();
    // The workspace must NOT render the Vega legal SURFACES: no matters list
    // / court screens. (The sidebar's Getting-Started checklist MENTIONS
    // "Create your first matter" as cross-product onboarding copy — that is
    // not a Vega screen; the executed classification is recorded here.)
    test.info().annotations.push({ type: "assertion", description: "no Vega matters/court views reachable in the Atrium workspace shell" });
    expect(body.toLowerCase()).not.toContain("your matters");
    expect(body.toLowerCase()).not.toContain("court dates");
    // …and the Operations workspace is reachable (Atrium's product surface gate).
    // Deep links are PATH-based (UIContext derives the view from
    // location.pathname — a ?view= query param is ignored), so the Operations
    // route is /operations.
    await page.goto(`${api.env.baseUrl}/operations`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    await expect(page.locator("body")).toContainText(/operations|estate|cadence/i);
  });

  test("A3: login form — wrong password shows an error and never yields a session", async ({ page, atrium }) => {
    const { fx, api } = atrium;
    await primeStagingConsent(page);
    await page.goto(`${api.env.baseUrl}/atrium`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /log\s?in/i }).first().click();
    await page.locator("#email").fill(fx.staff.adminA.email);
    await page.locator("#password_login").fill("definitely-wrong-password");
    // Submit is scoped to the OPEN DIALOG via the real submit element (the
    // dialog holds several buttons; getByRole cannot filter on type).
    await page
      .getByRole("dialog", { name: /sign\s?in/i })
      .locator('button[type="submit"]')
      .click();
    await expect(
      page.locator("body").getByText(/incorrect|invalid|wrong|failed|error/i).first(),
    ).toBeVisible({ timeout: 20_000 });
    const hasBearer = await page.evaluate(() =>
      [...Object.keys(localStorage), ...Object.keys(sessionStorage)].some(
        (k) => k.includes("session_bearer") && ((localStorage.getItem(k) || sessionStorage.getItem(k) || "").length > 10),
      ),
    );
    expect(hasBearer).toBe(false);
  });

  test("A4: session revocation — after logout the bearer no longer resolves", async ({ page, atrium }) => {
    const { fx, api, client } = atrium;
    await staffLogin(page, api.env.baseUrl, fx.staff.adminA.email, api.password);
    // The documented revocation contract (AuthContext.logout, R13): the
    // UI revokes THE SESSION THE BROWSER IS HOLDING — the one presented by
    // that client. Other sessions of the same user (e.g. a QA fixture token
    // minted by verifyLogin for persona API calls, or another device) are
    // deliberately untouched; wholesale revocation is the separate
    // sessions:revokeAllUserSessions mutation. So the correct backend-truth
    // assertion is: the BROWSER'S OWN bearer stops resolving after logout.
    const browserBearer: string = await page.evaluate(() => {
      const keys = [...Object.keys(localStorage), ...Object.keys(sessionStorage)];
      for (const k of keys) {
        if (k.includes("session_bearer")) {
          const v = localStorage.getItem(k) || sessionStorage.getItem(k) || "";
          if (v.length > 10) return v;
        }
      }
      return "";
    });
    expect(browserBearer.length, "a bearer token must exist after login").toBeGreaterThan(10);
    const beforeLogout: any = await client
      .query(convexApi.sessions.validateSessionToken, { token: browserBearer } as any)
      .catch(() => null);
    expect(Boolean(beforeLogout), "the browser bearer resolves BEFORE logout").toBe(true);
    await logoutIfPossible(page, api.env.baseUrl);
    const stillValid: any = await client
      .query(convexApi.sessions.validateSessionToken, { token: browserBearer } as any)
      .catch(() => null);
    test.info().annotations.push({
      type: "assertion",
      description: `validateSessionToken(browser bearer) after logout → ${JSON.stringify(stillValid ?? null).slice(0, 120)}`,
    });
    const resolvedUser = stillValid?.user ?? stillValid?.valid ?? stillValid;
    expect(Boolean(resolvedUser)).toBe(false);
  });

  test("A12: no uncaught exceptions or console errors across the key staff routes", async ({ page, atrium }) => {
    const { fx, api } = atrium;
    const problems: string[] = [];
    page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
    });
    await staffLogin(page, api.env.baseUrl, fx.staff.adminA.email, api.password);
    // PATH routes (the ?view= query param is not a routing contract — the
    // view is derived from location.pathname). "dashboard" is the / root.
    for (const route of ["/", "/properties", "/operations", "/residents"]) {
      await page.goto(`${api.env.baseUrl}${route}`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1500);
    }
    expect(problems, `errors: ${problems.slice(0, 8).join(" | ")}`).toEqual([]);
  });

  test("A10: resident portal login page fits a narrow mobile viewport without horizontal overflow", async ({ page, atrium }) => {
    const { api } = atrium;
    await page.setViewportSize({ width: 390, height: 844 });
    await primeStagingConsent(page);
    await page.goto(`${api.env.baseUrl}/portal/tenant/login`, { waitUntil: "domcontentloaded" });
    // Measure AFTER the cinematic splash detaches — the splash is a fixed
    // overlay whose exit animation transiently inflates scrollWidth.
    await page.locator(".splash-screen").waitFor({ state: "detached", timeout: 25_000 }).catch(() => {});
    await page.waitForTimeout(800);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    test.info().annotations.push({ type: "assertion", description: `horizontal overflow: ${overflow}px` });
    expect(overflow).toBeLessThanOrEqual(2);
  });

  // Brief A5 (MFA), A6 (expired/revoked session matrix), A8 (modal/drawer layering),
  // A13-A16 (deep form/list/upload matrix) are exercised inside the role suites
  // (B, C-F, G, I) where the relevant surface is actually reachable; anything the
  // product does not yet implement is marked there, not silently skipped here.
});

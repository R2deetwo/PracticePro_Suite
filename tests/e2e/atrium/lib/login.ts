/**
 * Real-UI login helpers for the Atrium E2E suite (brief §3.4: resident
 * accounts go through the SAME invitation route the product uses; no fake
 * client-side sessions). Anchored on the product's actual selectors:
 *  • staff login modal  → src/components/auth/Login.tsx (#email, #password_login)
 *  • resident portal    → /portal/tenant/login (controlled email/password inputs)
 *  • password setup     → /setup-password?token=… (verifyInviteToken flow)
 */
import type { Page } from "@playwright/test";

/** Staging convenience: accept the cookie/terms gates before any page JS runs. */
export async function primeStagingConsent(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("practicepro_cookie_consent", "true");
      localStorage.setItem("practicepro_terms_accepted_version", "2026-07-27-v4");
      localStorage.setItem("practicepro_terms_accepted_at", new Date().toISOString());
    } catch {
      /* storage disabled — the consent UI then shows and the test fails honestly */
    }
  });
}

function bearerPresentInBrowser(): boolean {
  const keys = [...Object.keys(localStorage), ...Object.keys(sessionStorage)];
  return keys.some((k) => k.includes("session_bearer") && ((localStorage.getItem(k) || sessionStorage.getItem(k) || "").length > 10));
}

/** Staff login through the public Atrium landing → login modal → workspace. */
export async function staffLogin(page: Page, baseUrl: string, email: string, password: string): Promise<void> {
  await primeStagingConsent(page);
  await page.goto(`${baseUrl}/atrium`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /log\s?in/i }).first().click();
  await page.locator("#email").fill(email);
  await page.locator("#password_login").fill(password);
  const submit = page
    .getByRole("button", { name: /log\s?in/i })
    .last();
  await submit.click();
  await page.waitForFunction(bearerPresentInBrowser, undefined, { timeout: 30_000 });
}

/** Resident login at the dedicated portal route. */
export async function portalLogin(page: Page, baseUrl: string, email: string, password: string): Promise<void> {
  await primeStagingConsent(page);
  await page.goto(`${baseUrl}/portal/tenant/login`, { waitUntil: "domcontentloaded" });
  await page.locator('input[type="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page
    .getByRole("button", { name: /sign\s?in|log\s?in/i })
    .first()
    .click();
  await page.waitForFunction(bearerPresentInBrowser, undefined, { timeout: 30_000 });
  await page.waitForURL(/\/portal\/tenant/, { timeout: 30_000 });
}

/** Invite activation: open the product's /setup-password route with the invite token. */
export async function activatePortalInvite(page: Page, baseUrl: string, token: string, password: string): Promise<void> {
  await primeStagingConsent(page);
  await page.goto(`${baseUrl}/setup-password?token=${encodeURIComponent(token)}`, { waitUntil: "domcontentloaded" });
  const passwordInputs = page.locator('input[type="password"]');
  await passwordInputs.nth(0).fill(password);
  await passwordInputs.nth(1).fill(password);
  await page
    .getByRole("button", { name: /set\s?password|activate|save|continue/i })
    .first()
    .click();
  await page
    .waitForFunction(bearerPresentInBrowser, undefined, { timeout: 30_000 })
    .catch(async () => {
      // some activation flows route back to the portal login instead of
      // signing straight in — surface the page state either way
      await page.getByText(/sign in|activated|success/i).first().waitFor({ timeout: 10_000 });
    });
}

/** Logout wherever the user is: the More sheet / settings logout clears the session. */
export async function logoutIfPossible(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/?view=settings`, { waitUntil: "domcontentloaded" }).catch(() => {});
  const logout = page.getByRole("button", { name: /log\s?out|sign\s?out/i }).first();
  if (await logout.isVisible().catch(() => false)) {
    await logout.click();
  }
  await page.waitForFunction(() => !bearerPresentInBrowser(), undefined, { timeout: 15_000 }).catch(() => {});
}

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

/** Staff login through the public Atrium landing → login modal → workspace.
 * The submit button is scoped to the OPEN DIALOG: a bare .last() name match
 * resolves to the (now overlay-covered) nav "Log In" button once the modal
 * is up and the click times out (first real execution finding, 2026-12-24). */
export async function staffLogin(page: Page, baseUrl: string, email: string, password: string): Promise<void> {
  await primeStagingConsent(page);
  await page.goto(`${baseUrl}/atrium`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /log\s?in/i }).first().click();
  const dialog = page.getByRole("dialog", { name: /sign\s?in/i });
  await dialog.locator("#email").fill(email);
  await dialog.locator("#password_login").fill(password);
  await dialog.locator('button[type="submit"]').click();
  await page.waitForFunction(bearerPresentInBrowser, undefined, { timeout: 30_000 });
}

/** The cinematic splash screen overlays the portal pages for a few seconds
 * and intercepts pointer events — wait for it to detach before interacting. */
async function waitForSplashGone(page: Page): Promise<void> {
  await page.locator(".splash-screen").waitFor({ state: "detached", timeout: 25_000 }).catch(() => {});
}

/** Resident login at the dedicated portal route.
 * Tolerant of an ALREADY-AUTHENTICATED context: the /portal/tenant/login
 * route redirects a signed-in Tenant straight to their dashboard (no login
 * form ever mounts), so when the shell is interactive this helper proceeds
 * without re-logging-in (same-user only — a different user needs an
 * explicit logout first). */
export async function portalLogin(page: Page, baseUrl: string, email: string, password: string): Promise<void> {
  await primeStagingConsent(page);
  await page.goto(`${baseUrl}/portal/tenant/login`, { waitUntil: "domcontentloaded" });
  await waitForSplashGone(page);
  const emailInput = page.locator('input[type="email"]').first();
  const signedIn = page.getByRole("button", { name: /sign\s?out/i });
  try {
    await emailInput.waitFor({ state: "visible", timeout: 30_000 });
  } catch {
    if (await signedIn.isVisible().catch(() => false)) {
      return; // already authenticated — the portal shell is live
    }
    throw new Error(`portal login form did not appear at ${baseUrl}/portal/tenant/login (and no active session detected)`);
  }
  await emailInput.fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page
    .getByRole("button", { name: /sign\s?in|log\s?in/i })
    .first()
    .click();
  await page.waitForFunction(bearerPresentInBrowser, undefined, { timeout: 30_000 });
  await page.waitForURL(/\/portal\/tenant/, { timeout: 30_000 });
}

/** Invite activation: open the product's /setup-password route with the invite token.
 * The submit stays DISABLED until the Portal-Terms checkbox is ticked
 * (SetupPassword.tsx) — the helper ticks it before submitting. */
export async function activatePortalInvite(page: Page, baseUrl: string, token: string, password: string): Promise<void> {
  await primeStagingConsent(page);
  await page.goto(`${baseUrl}/setup-password?token=${encodeURIComponent(token)}`, { waitUntil: "domcontentloaded" });
  await waitForSplashGone(page);
  const passwordInputs = page.locator('input[type="password"]');
  await passwordInputs.nth(0).fill(password);
  await passwordInputs.nth(1).fill(password);
  const terms = page.locator('input[type="checkbox"]').first();
  if (await terms.isVisible().catch(() => false)) {
    await terms.check();
  }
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

/** Logout wherever the user is. Staff workspace: "Sign out" lives inside
 * the header account menu (aria-label "User menu") — the portal exposes a
 * direct "Sign Out" button. Handles both (first-execution fix, 2026-12-24). */
export async function logoutIfPossible(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/?view=settings`, { waitUntil: "domcontentloaded" }).catch(() => {});
  const portalSignOut = page.getByRole("button", { name: /sign\s?out/i }).first();
  const userMenu = page.getByRole("button", { name: "User menu" });
  if (await userMenu.isVisible().catch(() => false)) {
    // Staff workspace: open the account menu, then click its Sign out item.
    await userMenu.click();
    const item = page.getByRole("menuitem", { name: /sign\s?out|exit\s?demo/i }).first();
    if (!(await item.isVisible().catch(() => false))) {
      await page.getByText(/sign\s?out|exit\s?demo/i).first().click().catch(() => {});
    } else {
      await item.click();
    }
  } else if (await portalSignOut.isVisible().catch(() => false)) {
    await portalSignOut.click();
  }
  await page.waitForFunction(() => !bearerPresentInBrowser(), undefined, { timeout: 15_000 }).catch(() => {});
}

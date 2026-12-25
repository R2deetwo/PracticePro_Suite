/**
 * Real-UI login helpers for the Atrium E2E suite (brief §3.4: resident
 * accounts go through the SAME invitation route the product uses; no fake
 * client-side sessions). Anchored on the product's actual selectors:
 *  • staff login modal  → src/components/auth/Login.tsx (#email, #password_login)
 *  • resident portal    → /portal/tenant/login (controlled email/password inputs)
 *  • password setup     → /setup-password?token=… (verifyInviteToken flow)
 *
 * Round r5 (2026-12-24 execution fixes):
 *  • logoutIfPossible now WAITS for a sign-out affordance and FAILS LOUD when
 *    none appears — the previous `isVisible()`-at-zero-ms probe raced the
 *    portal hydration and silently skipped logout, so the next portalLogin
 *    inherited the PREVIOUS user's session (H1 R2-isolation false leak).
 *  • portalLogin verifies WHO is signed in before taking the
 *    already-authenticated shortcut: the portal session stores the account
 *    email as its token (AuthContext PORTAL_SESSION_KEY), so a mismatched
 *    identity is signed out first. A shared browser context must never be
 *    mistaken for a different resident's session.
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

/** Browser-side NEGATION of bearerPresentInBrowser — a waitForFunction
 * predicate must be SELF-CONTAINED (Playwright evaluates its source in the
 * page; identifiers from this module do not exist there — the r5 execution
 * surfaced this as a ReferenceError when the negation was wrapped in a
 * closure). */
function bearerAbsentInBrowser(): boolean {
  const keys = [...Object.keys(localStorage), ...Object.keys(sessionStorage)];
  return !keys.some((k) => k.includes("session_bearer") && ((localStorage.getItem(k) || sessionStorage.getItem(k) || "").length > 10));
}

/** The portal session's own account email (AuthContext stores it as the
 * session token — {"token":"<email>"}). Empty string when not signed in. */
async function portalSessionEmail(page: Page): Promise<string> {
  return page.evaluate(() => {
    const keys = [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) =>
      k.toLowerCase().includes("portal_session"),
    );
    for (const k of keys) {
      const raw = localStorage.getItem(k) || sessionStorage.getItem(k) || "";
      try {
        const parsed = JSON.parse(raw) as { token?: string; email?: string };
        const v = parsed?.email || parsed?.token || "";
        if (v && v.includes("@")) return v.toLowerCase().trim();
      } catch { /* non-JSON legacy value — ignore */ }
    }
    return "";
  });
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
 * Tolerant of an ALREADY-AUTHENTICATED context — but ONLY for the SAME
 * account: the /portal/tenant/login route redirects a signed-in Tenant
 * straight to their dashboard (no login form ever mounts), so when the shell
 * is interactive this helper compares the stored portal session identity with
 * the requested email. A DIFFERENT signed-in account is signed out first —
 * without this, sequential persona tests in one browser context silently run
 * against the previous resident's session (H1 execution finding, 2026-12-24). */
export async function portalLogin(page: Page, baseUrl: string, email: string, password: string): Promise<void> {
  const requested = String(email || "").toLowerCase().trim();
  for (let attempt = 0; attempt < 3; attempt++) {
    await primeStagingConsent(page);
    await page.goto(`${baseUrl}/portal/tenant/login`, { waitUntil: "domcontentloaded" });
    await waitForSplashGone(page);
    const emailInput = page.locator('input[type="email"]').first();
    const signedIn = page.getByRole("button", { name: /sign\s?out/i });
    let formAppeared = true;
    try {
      await emailInput.waitFor({ state: "visible", timeout: 20_000 });
    } catch {
      formAppeared = false;
    }
    if (!formAppeared) {
      const active = await portalSessionEmail(page);
      if (active === requested && (await signedIn.isVisible().catch(() => false))) {
        return; // already authenticated AS THIS USER — the portal shell is live
      }
      if (active && active !== requested) {
        // A DIFFERENT resident is signed in on this shared context — sign out
        // via the product's own control, then retry the form flow.
        await logoutIfPossible(page, baseUrl);
        continue;
      }
      // No portal session at all but no form either — the shell may still be
      // hydrating; one bounded retry, then fail loud.
      if (attempt === 2) {
        throw new Error(`portal login form did not appear at ${baseUrl}/portal/tenant/login (and no active session detected)`);
      }
      continue;
    }
    await emailInput.fill(email);
    await page.locator('input[type="password"]').first().fill(password);
    await page
      .getByRole("button", { name: /sign\s?in|log\s?in/i })
      .first()
      .click();
    await page.waitForFunction(bearerPresentInBrowser, undefined, { timeout: 30_000 });
    await page.waitForURL(/\/portal\/tenant/, { timeout: 30_000 });
    // Identity guard: the session that just signed in MUST be the requested
    // account (a rejected login that still leaves a stale session would
    // otherwise masquerade as success).
    const now = await portalSessionEmail(page);
    if (now && now !== requested) {
      if (attempt === 2) {
        throw new Error(`portal login landed on account ${now} instead of ${requested}`);
      }
      await logoutIfPossible(page, baseUrl);
      continue;
    }
    return;
  }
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

/** Logout wherever the user is — and MEAN it. Staff workspace: "Sign out"
 * lives inside the header account menu (aria-label "User menu"); the portal
 * exposes a direct "Sign Out" button. Both need the shell to finish
 * hydrating first, so the affordance is WAITED FOR (15s) and a missing
 * control is a FAILURE, not a silent skip: a logout that does nothing is
 * exactly the shared-device leak the H1 isolation contract forbids. */
export async function logoutIfPossible(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/`, { waitUntil: "domcontentloaded" }).catch(() => {});
  const userMenu = page.getByRole("button", { name: "User menu" });
  const portalSignOut = page.getByRole("button", { name: /sign\s?out/i }).first();
  const staffMenuVisible = await userMenu
    .waitFor({ state: "visible", timeout: 8_000 })
    .then(() => true)
    .catch(() => false);
  if (staffMenuVisible) {
    // Staff workspace: open the account menu, then click its Sign out item.
    await userMenu.click();
    const item = page.getByRole("menuitem", { name: /sign\s?out|exit\s?demo/i }).first();
    if (!(await item.isVisible().catch(() => false))) {
      await page.getByText(/sign\s?out|exit\s?demo/i).first().click();
    } else {
      await item.click();
    }
  } else {
    const portalVisible = await portalSignOut
      .waitFor({ state: "visible", timeout: 8_000 })
      .then(() => true)
      .catch(() => false);
    if (!portalVisible) {
      throw new Error(
        "logoutIfPossible: no sign-out affordance became visible on the workspace or portal shell — " +
          `current URL: ${page.url()}`,
      );
    }
    await portalSignOut.click();
  }
  await page.waitForFunction(bearerAbsentInBrowser, undefined, { timeout: 15_000 });
}

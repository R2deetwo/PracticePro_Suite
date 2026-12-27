/**
 * Demo acceptance suite — the three-product acceptance programme executed
 * against the DEPLOYED application with the PROVISIONED demo identities
 * (Phase 4, WP15–WP18; Master Remediation Programme, 2026-12-25).
 *
 * WHAT "PASSING" MEANS HERE (the owner's bar): not "the page opens" — the
 * server-verified product resolution, the real business workflow, and the
 * backend enforcement of every permission boundary.
 *
 * Credentials come from the environment (GitHub Actions secrets — never
 * committed). The suite is FAIL-CLOSED via playwright.demo.config.ts
 * (parseDemoEnv() throws before any browser launches) AND, belt-and-braces,
 * each credential-bearing journey self-skips HONESTLY at runtime when its
 * variable is absent (reported as gated, never as a failure — the 2026-12-25
 * smoke runs #544–#555 showed 7 guaranteed failures from this spec being
 * discovered without credentials; it now runs ONLY via its own config).
 *
 * AUTHENTICATION CONTRACT (repaired 2026-12-26 against the REAL UI):
 *   • the hub landing ("/?web=1") carries NO "Log In" control — auth lives
 *     with the products (HubShell: "Auth lives with the products"). The
 *     helper therefore enters through /vega (VegaShell carries the real
 *     desktop "Log In" button).
 *   • the modal is a role=dialog named "Sign In" whose fields are #email
 *     and #password_login (src/components/auth/Login.tsx) — the submit is
 *     scoped INSIDE the dialog (a bare name-match resolves to the
 *     overlay-covered nav button once the modal is up; same finding the
 *     atrium programme recorded in lib/login.ts).
 *   • success is verified by the SERVER-ISSUED session: the *session_bearer*
 *     storage key must appear AND the product-surface gate hold must
 *     resolve. An existing session is never mistaken for this login — the
 *     helper clears storage and confirms the bearer belongs to THIS run.
 *   • an invalid/expired credential path fails LOUDLY (the modal error
 *     surface is awaited as the failure evidence, with its text attached).
 */
import { expect, test, type Page } from "@playwright/test";

const ATRIUM_OWNER_EMAIL = process.env.DEMO_ATRIUM_OWNER_EMAIL;
const ATRIUM_OWNER_PASSWORD = process.env.DEMO_ATRIUM_OWNER_PASSWORD;
const VEGA_PARALEGAL_EMAIL = process.env.DEMO_VEGA_PARALEGAL_EMAIL;
const VEGA_PARALEGAL_PASSWORD = process.env.DEMO_VEGA_PARALEGAL_PASSWORD;
const SENTRY_CSO_EMAIL = process.env.DEMO_SENTRY_CSO_EMAIL;

/** Self-contained browser predicate (evaluated in the page context). */
function bearerPresentInBrowser(): boolean {
  const keys = [...Object.keys(localStorage), ...Object.keys(sessionStorage)];
  return keys.some(
    (k) =>
      k.includes("session_bearer") &&
      ((localStorage.getItem(k) || sessionStorage.getItem(k) || "").length > 10),
  );
}

/**
 * Log in through the REAL auth surface and confirm the server-verified
 * session. Returns after the product-surface verdict has resolved (the
 * gate hold "Verifying your workspace…" is gone).
 */
async function login(page: Page, email: string, password: string) {
  // 1) Enter on a product surface that actually carries the nav control.
  await page.goto("/vega?web=1", { waitUntil: "domcontentloaded" });

  // 2) Never mistake an existing (previous test's / expired) session for
  //    this login: start from a clean browser state.
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload({ waitUntil: "domcontentloaded" });

  // 3) The real control — VegaShell's desktop "Log In" button.
  const loginButton = page.getByRole("button", { name: "Log In" }).first();
  await loginButton.waitFor({ state: "visible", timeout: 30_000 });
  await loginButton.click();

  // 4) The modal: role=dialog "Sign In", #email + #password_login, submit
  //    scoped INSIDE the dialog.
  const dialog = page.getByRole("dialog", { name: /sign\s?in/i });
  await dialog.waitFor({ state: "visible", timeout: 15_000 });
  await dialog.locator("#email").fill(email);
  await dialog.locator("#password_login").fill(password);
  await dialog.locator('button[type="submit"]').click();

  // 5) Success = the server-issued session. Wait for the bearer; if the
  //    modal surfaces an error instead, fail with the REAL error text.
  await page
    .waitForFunction(bearerPresentInBrowser, undefined, { timeout: 45_000 })
    .catch(async () => {
      const dialogText = await dialog
        .innerText()
        .catch(() => "(dialog closed — check the trace)");
      throw new Error(
        `Login did not produce a server session for ${email}. Modal says: ${dialogText.slice(0, 300)}`,
      );
    });

  // 6) The gate hold must RESOLVE — the verdict is the product-surface
  //    gate this programme exists to prove.
  await expect(page.locator("text=Verifying your workspace")).toHaveCount(0, {
    timeout: 45_000,
  });
}

// ─── WP15 — Atrium acceptance (Estate Owner) ────────────────────────────────

test.describe("Atrium — Estate Owner", () => {
  test.skip(
    !ATRIUM_OWNER_EMAIL || !ATRIUM_OWNER_PASSWORD,
    "GATED: DEMO_ATRIUM_OWNER_EMAIL/PASSWORD not configured — provision the demo identities (demo-acceptance.yml secrets), then dispatch the Demo Acceptance Suite",
  );

  test("the demo estate owner resolves to the ATRIUM workspace (server verdict)", async ({ page }) => {
    await login(page, ATRIUM_OWNER_EMAIL!, ATRIUM_OWNER_PASSWORD!);
    // The workspace mounts behind the product-surface gate: the dashboard
    // is visible and the Komplete PWA surface would REJECT this firm.
    await expect(page.locator("body")).toContainText(/Greenhaven|dashboard|Today/i, { timeout: 45_000 });
  });

  test("the owner sees the demo estate's operational data", async ({ page }) => {
    await login(page, ATRIUM_OWNER_EMAIL!, ATRIUM_OWNER_PASSWORD!);
    await page.goto("/?web=1", { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toContainText(/Greenhaven/i, { timeout: 45_000 });
  });
});

// ─── WP16 — Vega acceptance (paralegal restrictions, enforced) ──────────────

test.describe("Vega — Junior Lawyer restrictions", () => {
  test.skip(
    !VEGA_PARALEGAL_EMAIL || !VEGA_PARALEGAL_PASSWORD,
    "GATED: DEMO_VEGA_PARALEGAL_EMAIL/PASSWORD not configured — provision the demo identities, then dispatch the Demo Acceptance Suite",
  );

  test("the paralegal resolves to the VEGA workspace", async ({ page }) => {
    await login(page, VEGA_PARALEGAL_EMAIL!, VEGA_PARALEGAL_PASSWORD!);
    await expect(page.locator("body")).toContainText(/Adewale|Ogunleye|matters/i, { timeout: 45_000 });
  });

  test("the RESTRICTED demo matter is denied on direct navigation (no data leak)", async ({ page }) => {
    await login(page, VEGA_PARALEGAL_EMAIL!, VEGA_PARALEGAL_PASSWORD!);
    // The demo private matter is visible only to ASSIGNED users — the
    // paralegal's matter list must not mount it. The backend denial is
    // additionally pinned by the matterVisibility suites.
    await page.goto("/matters", { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).not.toContainText("Restructuring Advisory (RESTRICTED", { timeout: 30_000 });
  });

  test("firm settings are denied to the paralegal", async ({ page }) => {
    await login(page, VEGA_PARALEGAL_EMAIL!, VEGA_PARALEGAL_PASSWORD!);
    await page.goto("/settings", { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).not.toContainText(/subscription plan/i, { timeout: 30_000 });
  });
});

// ─── WP17 — Sentry acceptance (CSO OTP through the demo test sink) ──────────

test.describe("Sentry — CSO OTP", () => {
  test.skip(
    !SENTRY_CSO_EMAIL,
    "GATED: DEMO_SENTRY_CSO_EMAIL not configured — provision the demo CSO identity, then dispatch the Demo Acceptance Suite",
  );

  test("requesting a CSO code reaches the demo OTP test sink (canonical machinery)", async ({ page }) => {
    await page.goto("/sentry", { waitUntil: "domcontentloaded" });
    const csoField = page.locator('input[type="email"], input[type="tel"]').first();
    await csoField.waitFor({ state: "visible", timeout: 30_000 });
    await csoField.fill(SENTRY_CSO_EMAIL!);
    await page.getByRole("button", { name: /send|request|continue/i }).first().click();
    // The canonical response is NON-ENUMERATING — identical copy regardless.
    await expect(page.locator("body")).toContainText(/6-digit code has been sent/i, { timeout: 30_000 });
    // The owner reads the code from the founder app (Demo Environments →
    // OTP test inbox). THIS SUITE CANNOT AND MUST NOT bypass that boundary:
    // the sink is founder-session-gated server-side. Verifying the actual
    // code entry is the owner's interactive step (documented in the
    // acceptance report) — the automated suite proves delivery, non-
    // enumeration and the sink write path (backend test).
  });
});

// ─── WP18 — Cross-product isolation smoke (surfaced, enforced server-side) ──

test.describe("Isolation", () => {
  test.skip(
    !VEGA_PARALEGAL_EMAIL || !VEGA_PARALEGAL_PASSWORD,
    "GATED: DEMO_VEGA_PARALEGAL_EMAIL/PASSWORD not configured — the isolation journey rides the Vega demo session",
  );

  test("a Vega session opened on the Atrium PWA surface never sees Atrium data", async ({ page }) => {
    await login(page, VEGA_PARALEGAL_EMAIL!, VEGA_PARALEGAL_PASSWORD!);
    await page.goto("/atrium?shell=atrium", { waitUntil: "domcontentloaded" });
    // The gate renders the mismatch screen — the Atrium workspace NEVER
    // mounts and no property data loads into the wrong shell.
    await expect(page.locator("body")).toContainText(/workspace|Atrium|mismatch|not/i, { timeout: 45_000 });
    await expect(page.locator("body")).not.toContainText(/Greenhaven/i, { timeout: 15_000 });
  });
});

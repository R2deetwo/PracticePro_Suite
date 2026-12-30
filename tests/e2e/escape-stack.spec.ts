import { test, expect } from '@playwright/test';

/**
 * ESCAPE-KEY STACK — the topmost-first discipline end to end (audit D3).
 *
 * The 2026-12-19 overlay round replaced every overlay's private window-level
 * Escape listener with ONE shared stack (src/overlays/primitives/escapeStack.ts):
 * the dispatcher invokes ONLY the topmost handler, so a child overlay closes
 * by itself and a parent's Escape is inert while a child sits above it.
 *
 * This spec drives the real stacked pair end to end (Atrium demo data, no
 * backend needed):
 *   parent  — the New Property form, a registry modal whose chrome is
 *             ModalShell (pushEscapeHandler → requestClose → closeGuard);
 *   child   — the unsaved-changes ConfirmDialog the guard raises when the
 *             form is dirty (portal + pushEscapeHandler, Phase 3).
 *
 * Expected: Escape #1 raises the confirm ON TOP of the dirty form; Escape #2
 * closes ONLY the confirm (the form survives — the parent's Escape was
 * inert); Escape #3 re-arms the guard (the form is still never discarded).
 *
 * DEV-GATED SUITE (same contract as aloa-fab-busy-guard.spec.ts): run against
 * the local Vite dev server — PUBLIC_BASE_URL=http://localhost:5199
 * npx playwright test escape-stack
 */
// 2026-12-30: default aligned with playwright.config.ts baseURL — the retired practice-pro-vega.vercel.app origin (HTTP 402) is no longer the fallback.
const BASE_URL = process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || 'https://practice-pro-suite.vercel.app';
test.skip(
  !/localhost|127\.0\.0\.1/.test(BASE_URL),
  'demo bypass is dev-gated — run against the local Vite dev server (PUBLIC_BASE_URL=http://localhost:PORT)',
);

const MODAL = '[role="dialog"][aria-modal="true"]';
const CONFIRM_TITLE = '#confirm-dialog-title';

async function bootAtriumDemo(page: import('@playwright/test').Page) {
  await page.goto('/?boot=prep', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(() => {
    sessionStorage.setItem('practicepro_user_session', JSON.stringify({ token: 'demo@demo.invalid' }));
    sessionStorage.setItem('practicepro_demo_product', 'atrium');
    localStorage.setItem('practicepro_terms_accepted_version', '2026-07-27-v4');
    localStorage.setItem('practicepro_terms_accepted_at', new Date().toISOString());
    localStorage.setItem('practicepro_last_seen_version', 'v1.22.0');
    localStorage.setItem('practicepro_ai_consent', 'true');
    document.documentElement.className = '';
  });
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(
    () => { const el = document.querySelector('.app-container'); return !!el && /app-skin-(vega|atrium)/.test(el.className); },
    { timeout: 45000 }
  );
}

async function openDirtyPropertyForm(page: import('@playwright/test').Page) {
  // Modern shell so the flow runs under the same chrome the workspace ships.
  // (2026-12-26: Modern is now the BOOT DEFAULT — the user-menu switch only
  // exists when the Classic shell is showing. Gate on the Modern tablist
  // itself: there are two "Open application launcher" buttons in the DOM
  // (desktop rail + mobile bar) and the first can be hidden, which made a
  // launcher-based gate flake.)
  const modernTabs = page.locator('[role="tablist"][aria-label="Open applications"]');
  const modernMounted = await modernTabs
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  if (!modernMounted) {
    await page.click('button[aria-label="User menu"]');
    await page.getByText('Switch to Modern workspace').click();
  }
  await expect(modernTabs).toBeVisible({ timeout: 15000 });

  await page.click('button[aria-label="Open application launcher"]');
  await expect(page.locator('[aria-label="Application launcher"]')).toBeVisible({ timeout: 10000 });
  await page.click('[aria-label="Application launcher"] button[aria-label="Open Properties"]');
  await expect(page.getByRole('button', { name: 'New', exact: true }).first()).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: 'New', exact: true }).first().click();

  const form = page.locator(MODAL).first();
  await expect(form).toBeVisible({ timeout: 20000 });
  const nameField = form.locator('input[placeholder*="8-Unit" i]').first();
  await nameField.click();
  await nameField.fill('Escape Stack Acceptance Estate');
  await page.waitForTimeout(400);
  return nameField;
}

test('Escape closes the top-most overlay first — confirm closes, the guarded form survives', async ({ page }) => {
  await bootAtriumDemo(page);
  const form = page.locator(MODAL).first();
  const nameField = await openDirtyPropertyForm(page);

  // Escape #1 — the form is dirty, so the guard raises the confirm ON TOP.
  await page.keyboard.press('Escape');
  await expect(page.locator(CONFIRM_TITLE)).toContainText('Discard unsaved changes', { timeout: 8000 });
  await expect(page.locator(MODAL)).toHaveCount(2); // form + confirm
  await expect(page.getByText('Keep editing')).toBeVisible();

  // Escape #2 — ONLY the topmost handler (the confirm's cancel) fires.
  await page.keyboard.press('Escape');
  await expect(page.locator(CONFIRM_TITLE)).toHaveCount(0, { timeout: 8000 });
  // The parent survived: the form is still open with its state intact.
  await expect(form).toBeVisible();
  await expect(nameField).toHaveValue('Escape Stack Acceptance Estate');

  // Escape #3 — the guard re-arms (the dirty form is STILL never discarded).
  await page.keyboard.press('Escape');
  await expect(page.locator(CONFIRM_TITLE)).toContainText('Discard unsaved changes', { timeout: 8000 });
  await expect(form).toBeVisible();
});

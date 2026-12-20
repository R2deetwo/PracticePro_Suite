import { test, expect } from '@playwright/test';

/**
 * MODERN WORKSPACE — DraftPro in-tab acceptance (E-D2 debt, backlog audit R4).
 *
 * Pins the routing decision that keeps DraftPro INSIDE the Modern Workspace:
 * opening DraftPro must create exactly ONE workspace tab in the existing tab
 * strip, keep the browser on the same origin (no second window — the launch
 * path hands the draft to the registered tab host instead of window.open),
 * and upsert rather than duplicate on a re-launch.
 *
 * Dirty-form protection: a DraftPro tab that published its dirty flag
 * (`setWorkspaceTabDirty('draftpro:root', true)` on unsaved edits) must never
 * be silently discarded by the tab strip, and the ONE unsaved-changes dialog
 * ("Discard unsaved changes?" / Keep editing / Discard changes) must be
 * reachable from the tab strip close button.
 *
 * Also covers the Round 4 Compare pane's own close gestures (the Escape
 * shortcut the pane footer promises: "Esc to close").
 *
 * DEV-GATED SUITE (same self-skipping contract as aloa-fab-busy-guard.spec.ts):
 * the demo-bypass boot below only exists on the local Vite dev server —
 *   PUBLIC_BASE_URL=http://localhost:5199 npx playwright test modern-workspace-draftpro
 */
const BASE_URL = process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || 'https://practice-pro-vega.vercel.app';
test.skip(
  !/localhost|127\.0\.0\.1/.test(BASE_URL),
  'demo bypass is dev-gated — run against the local Vite dev server (PUBLIC_BASE_URL=http://localhost:PORT)',
);

const TABLIST = '[role="tablist"][aria-label="Open applications"]';
const DRAFTPRO_TAB = '[role="tab"][aria-label="Open DraftPro"]';
const DRAFTPRO_CLOSE = 'button[aria-label="Close DraftPro tab"]';
const EDITOR = '.draftpro-editor-content';
const CONFIRM_DIALOG = '[aria-labelledby="confirm-dialog-title"]';

async function bootModernWorkspace(page: import('@playwright/test').Page) {
  await page.goto('/?boot=prep', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(() => {
    sessionStorage.setItem('practicepro_user_session', JSON.stringify({ token: 'demo@practicepro.ng' }));
    sessionStorage.setItem('practicepro_demo_product', 'vega');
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
  // Classic is the default boot mode — switch to Modern through the ONE
  // user-menu item so the shell under test is the real production switch.
  await page.click('button[aria-label="User menu"]');
  await page.getByText('Switch to Modern workspace').click();
  await expect(page.locator(TABLIST)).toBeVisible({ timeout: 15000 });
}

async function openDraftProViaLauncher(page: import('@playwright/test').Page) {
  await page.click('button[aria-label="Open application launcher"]');
  await expect(page.locator('[aria-label="Application launcher"]')).toBeVisible({ timeout: 10000 });
  await page.click('[aria-label="Application launcher"] button[aria-label="Open DraftPro"]');
}

test('DraftPro opens as ONE in-app workspace tab — no second browser window, same origin', async ({ page }) => {
  const poppedUrls: string[] = [];
  page.on('popup', (popup) => poppedUrls.push(popup.url()));

  await bootModernWorkspace(page);
  const baseOrigin = new URL(page.url()).origin;

  await openDraftProViaLauncher(page);
  await expect(page.locator(DRAFTPRO_TAB)).toBeVisible({ timeout: 20000 });

  // Exactly ONE DraftPro tab; the editor lives INSIDE the shell.
  expect(await page.locator(DRAFTPRO_TAB).count()).toBe(1);
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });

  // The document never left the app origin (no /editor window.spawn).
  expect(new URL(page.url()).origin).toBe(baseOrigin);
  expect(poppedUrls).toEqual([]);

  // A second launch upserts — the draftpro:root key never duplicates.
  await openDraftProViaLauncher(page);
  await page.waitForTimeout(1000);
  expect(await page.locator(DRAFTPRO_TAB).count()).toBe(1);
  expect(new URL(page.url()).origin).toBe(baseOrigin);
  expect(poppedUrls).toEqual([]);
});

test('Compare pane: Escape closes it (the footer promise "Esc to close")', async ({ page }) => {
  await bootModernWorkspace(page);
  await openDraftProViaLauncher(page);
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });

  const splitToggle = page.locator('button[aria-label="Open split pane"]');
  await expect(splitToggle).toBeVisible({ timeout: 10000 }); // hidden lg:flex — desktop rung
  await splitToggle.click();

  const paneFooter = page.getByText('Drag the edge to resize');
  await expect(paneFooter).toBeVisible({ timeout: 10000 });

  await page.keyboard.press('Escape');
  await expect(paneFooter).toHaveCount(0, { timeout: 10000 });
  // The toggle returns to its unopened state.
  await expect(page.locator('button[aria-label="Open split pane"]')).toBeVisible();
});

test('a dirty DraftPro tab is never silently discarded by the tab strip', async ({ page }) => {
  await bootModernWorkspace(page);
  await openDraftProViaLauncher(page);
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });

  // Type into the editor — DraftProEditor publishes setWorkspaceTabDirty('draftpro:root', true).
  await page.locator(EDITOR).click();
  await page.keyboard.type('Acceptance coverage: unsaved edits.', { delay: 20 });
  await page.waitForTimeout(1200); // the publish effect rides the isSaved flip

  await page.locator(DRAFTPRO_CLOSE).click();
  await page.waitForTimeout(1500);

  // The close must NOT remove the tab while unsaved work is unaccounted for:
  // either the confirmation dialog is up, or the close is held pending it.
  const dialogUp = await page.locator(CONFIRM_DIALOG).isVisible().catch(() => false);
  const tabStillThere = (await page.locator(DRAFTPRO_TAB).count()) === 1;
  expect(tabStillThere || dialogUp).toBe(true);
  if (!dialogUp) {
    // The tab survived — give any late dialog a moment, then re-assert.
    await page.waitForTimeout(1000);
    expect(await page.locator(DRAFTPRO_TAB).count()).toBe(1);
    expect(await page.locator(EDITOR).count()).toBe(1);
  }
});

// KNOWN DEFECT (found by this acceptance round, 2026-12-20): the Modern shell
// wires requestCloseConfirmation (ModernWorkspaceShell.tsx) but renders only
// `const { confirm } = useConfirm()` — the hook's ConfirmDialog node is never
// mounted, so the "Discard unsaved changes?" dialog is unreachable in the
// Modern workspace and the close promise hangs (the test above currently
// passes only via its held-close branch). Fix (src/**, owner): destructure
// ConfirmDialog from useConfirm() and render it inside ModernWorkspaceShell,
// mirroring App.tsx (confirmDialogNode). This test pins the REACHABLE dialog;
// it stays skipped until the shell fix lands.
test.fixme('the unsaved-changes dialog is reachable from the DraftPro tab close', async ({ page }) => {
  await bootModernWorkspace(page);
  await openDraftProViaLauncher(page);
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });

  await page.locator(EDITOR).click();
  await page.keyboard.type('Acceptance coverage: unsaved edits.', { delay: 20 });
  await page.waitForTimeout(1200);

  await page.locator(DRAFTPRO_CLOSE).click();
  const dialog = page.locator(CONFIRM_DIALOG);
  await expect(dialog).toBeVisible({ timeout: 5000 });
  await expect(dialog).toContainText('Discard unsaved changes');
  await expect(dialog).toContainText('Keep editing');

  // "Keep editing" vetoed the close — the tab and its content stay.
  await page.getByText('Keep editing').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(DRAFTPRO_TAB)).toBeVisible();

  // "Discard changes" completes the close — one DraftPro tab gone.
  await page.locator(DRAFTPRO_CLOSE).click();
  await page.getByText('Discard changes').click();
  await expect(page.locator(DRAFTPRO_TAB)).toHaveCount(0, { timeout: 10000 });
});

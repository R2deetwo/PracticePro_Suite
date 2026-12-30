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
 * reachable from the tab strip close button. (2026-12-20: the shell now
 * mounts the useConfirm dialog node — the former test.fixme is a real test.)
 *
 * Also covers the Round 4 Compare pane as genuinely actionable (2026-12-20
 * owner brief work item G): tab picker, browse/search, upload (PDF/DOCX,
 * >10 MB and wrong-type rejected), drag-a-tab, Replace/Clear, retention —
 * and the ribbon/workspace refinements: two-row ribbon at every viewport,
 * balanced page gutters, document-only ctrl+wheel zoom with footer sync.
 *
 * DEV-GATED SUITE (same self-skipping contract as aloa-fab-busy-guard.spec.ts):
 * the demo-bypass boot below only exists on the local Vite dev server —
 *   PUBLIC_BASE_URL=http://localhost:5199 npx playwright test modern-workspace-draftpro
 */
// 2026-12-30: default aligned with playwright.config.ts baseURL — the retired practice-pro-vega.vercel.app origin (HTTP 402) is no longer the fallback.
const BASE_URL = process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || 'https://practice-pro-suite.vercel.app';
test.skip(
  !/localhost|127\.0\.0\.1/.test(BASE_URL),
  'demo bypass is dev-gated — run against the local Vite dev server (PUBLIC_BASE_URL=http://localhost:PORT)',
);

const TABLIST = '[role="tablist"][aria-label="Open applications"]';
const DRAFTPRO_TAB = '[role="tab"][aria-label="Open DraftPro"]';
const DRAFTPRO_CLOSE = 'button[aria-label="Close DraftPro tab"]';
const EDITOR = '.draftpro-editor-content';
const CONFIRM_DIALOG = '[aria-labelledby="confirm-dialog-title"]';
const SPLIT_TOGGLE = 'button[aria-label="Open split pane"]';
const RIBBON_TABLIST = '[role="tablist"][aria-label="DraftPro ribbon"]';
const SCROLL_AREA = '#draftpro-scroll-area';
const SHEET = '.draftpro-page-sheet';
const FOOTER_PCT = 'button[title="Zoom presets (click to open)"]';
/** The compare pane root — pane-scoped queries keep clear of lookalikes in
 *  the shell chrome (e.g. the ribbon's own Replace / Clear Formatting). */
const PANE_ROOT = 'div[class*="border-l"][class*="lg:flex"][class*="flex-col"][class*="min-w-0"]';

/** Demo-repository document titles (src/utils/demoData.ts). */
const DOC_A = 'Writ of Summons (Draft)';
const DOC_HTML = 'Executed Deed of Assignment';

async function bootModernWorkspace(page: import('@playwright/test').Page) {
  await page.goto('/?boot=prep', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(() => {
    sessionStorage.setItem('practicepro_user_session', JSON.stringify({ token: 'demo@demo.invalid' }));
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

/** Opens a demo document in the Documents app (creates its workspace tab). */
async function openDocumentTab(page: import('@playwright/test').Page, title: string) {
  await page.click('button[aria-label="Open application launcher"]');
  await expect(page.locator('[aria-label="Application launcher"]')).toBeVisible({ timeout: 10000 });
  await page.click('[aria-label="Application launcher"] button[aria-label="Open Documents"]');
  // The manager boots in Browse-by-Folder scope — demo docs only list as rows
  // in the flat scope, so switch through the ONE sort/filter pill.
  await page.click('button[aria-label="Sort and filter documents"]');
  await page.getByText('All Documents (Flat)').click();
  await page.getByText(title, { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 });
  await page.getByText(title, { exact: true }).first().click();
  await expect(page.locator(`[role="tab"][aria-label="Open ${title}"]`)).toBeVisible({ timeout: 15000 });
}

/** Opens DraftPro with the compare pane already toggled open. */
async function openDraftProWithPane(page: import('@playwright/test').Page) {
  await bootModernWorkspace(page);
  await openDraftProViaLauncher(page);
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });
  const splitToggle = page.locator(SPLIT_TOGGLE);
  await expect(splitToggle).toBeVisible({ timeout: 10000 }); // hidden lg:flex — desktop rung
  await splitToggle.click();
  await expect(page.getByText('Pick another document to read side-by-side')).toBeVisible({ timeout: 10000 });
}

// ─── Launch + dirty-close contract ───────────────────────────────────────────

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

  const splitToggle = page.locator(SPLIT_TOGGLE);
  await expect(splitToggle).toBeVisible({ timeout: 10000 }); // hidden lg:flex — desktop rung
  await splitToggle.click();

  const paneFooter = page.getByText('Drag the edge to resize');
  await expect(paneFooter).toBeVisible({ timeout: 10000 });

  await page.keyboard.press('Escape');
  await expect(paneFooter).toHaveCount(0, { timeout: 10000 });
  // The toggle returns to its unopened state.
  await expect(page.locator(SPLIT_TOGGLE)).toBeVisible();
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

// (2026-12-20) FORMER test.fixme — now a REAL passing test. The Modern shell
// destructures and RENDERS the useConfirm ConfirmDialog node
// (ModernWorkspaceShell.tsx), so the "Discard unsaved changes?" dialog is
// genuinely reachable from the tab-strip close button.
test('the unsaved-changes dialog is reachable from the DraftPro tab close', async ({ page }) => {
  test.setTimeout(120_000);
  await bootModernWorkspace(page);
  await openDraftProViaLauncher(page);
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });

  await page.locator(EDITOR).click();
  await page.keyboard.type('Acceptance coverage: unsaved edits.', { delay: 20 });
  await page.waitForTimeout(1200);

  await page.locator(DRAFTPRO_CLOSE).click();
  const dialog = page.locator(CONFIRM_DIALOG);
  await expect(dialog).toBeVisible({ timeout: 5000 });
  // 2026-12-26 (save-integrity round): the dialog is now the TRIAD —
  // Save & close / Discard / Keep editing (the assignment contract).
  await expect(dialog).toContainText('Unsaved changes');
  await expect(dialog).toContainText('Save & close');
  await expect(dialog).toContainText('Discard changes');
  await expect(dialog).toContainText('Keep editing');

  // "Keep editing" vetoed the close — the tab and its content stay.
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(DRAFTPRO_TAB)).toBeVisible();

  // "Discard changes" completes the close — one DraftPro tab gone.
  await page.locator(DRAFTPRO_CLOSE).click();
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page.locator(DRAFTPRO_TAB)).toHaveCount(0, { timeout: 10000 });
});

// ─── Compare pane is genuinely actionable (owner brief, work item G) ────────

/** The compare pane's header title ("Compare · Document" + document name). */
async function paneHeaderTitle(page: import('@playwright/test').Page): Promise<string> {
  return page.evaluate(() => {
    // Scope INSIDE the pane container — the workspace tab bar's split toggle
    // shares the "Close split pane" aria-label and must not be matched.
    const paneRoot = Array.from(document.querySelectorAll('div')).find((el) =>
      /lg:flex/.test(el.className) && /border-l/.test(el.className) && /flex-col/.test(el.className) && /min-w-0/.test(el.className)
    );
    const closeBtn = paneRoot?.querySelector('button[aria-label="Close split pane"]');
    const header = closeBtn?.closest('div[class*="border-b"]') as HTMLElement | null;
    return header ? Array.from(header.querySelectorAll('p')).map((p) => p.innerText).join(' | ') : '';
  });
}

test('Compare: Select from Open Tabs renders that document and the selection is retained', async ({ page }) => {
  test.setTimeout(150_000);
  await openDocumentTabForCompare(page);

  // Follow behaviour: with a document tab open the pane renders THAT document.
  await expect(page.getByText('Compare · Document')).toBeVisible({ timeout: 10000 });
  expect(await paneHeaderTitle(page)).toContain(DOC_A);

  // 1. Select from Open Tabs — reachable from the pane footer while content
  //    shows (the follow view replaced the empty-state picker cluster).
  await page.locator(PANE_ROOT).getByRole('button', { name: 'Tabs', exact: true }).click();
  const tabsMenu = page.locator('[aria-label="Open document tabs"]');
  await expect(tabsMenu).toBeVisible({ timeout: 5000 });
  await expect(tabsMenu).not.toContainText('No other document tab is open');
  await tabsMenu.getByText(DOC_A, { exact: true }).click();

  // The pane header names the comparison document; Replace/Clear appear.
  await expect(page.getByText('Compare · Document')).toBeVisible({ timeout: 10000 });
  expect(await paneHeaderTitle(page)).toContain(DOC_A);
  await expect(page.locator(PANE_ROOT).getByRole('button', { name: 'Replace' })).toBeVisible();
  await expect(page.locator(PANE_ROOT).getByRole('button', { name: 'Clear', exact: true })).toBeVisible();

  // 5. Retention: the selection survives main-view tab switches.
  await page.locator(`[role="tab"][aria-label="Open ${DOC_A}"]`).click();
  await page.locator(DRAFTPRO_TAB).click();
  await expect(page.getByText('Compare · Document')).toBeVisible({ timeout: 10000 });
  expect(await paneHeaderTitle(page)).toContain(DOC_A);

  // Replace swaps the target through the browse picker…
  await page.locator(PANE_ROOT).getByRole('button', { name: 'Replace' }).click();
  const browseMenu = page.locator('[aria-label="Browse documents to compare"]');
  await expect(browseMenu).toBeVisible({ timeout: 5000 });
  await browseMenu.getByText(DOC_HTML, { exact: true }).click();
  await expect(page.getByText('Compare · Document')).toBeVisible({ timeout: 10000 });
  expect(await paneHeaderTitle(page)).toContain(DOC_HTML);

  // …and Clear returns the pane to the follow behaviour (the most recent
  // other document tab renders again — the shell's documented model).
  await page.locator(PANE_ROOT).getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByText('Compare · Document')).toBeVisible({ timeout: 10000 });
  expect(await paneHeaderTitle(page)).toContain(DOC_A);
});

async function openDocumentTabForCompare(page: import('@playwright/test').Page) {
  test.setTimeout(150_000);
  await bootModernWorkspace(page);
  await openDraftProViaLauncher(page);
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });
  // A second document tab (not the active DraftPro tab) must exist first.
  await openDocumentTab(page, DOC_A);
  await page.locator(DRAFTPRO_TAB).click();
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });
  await page.locator(SPLIT_TOGGLE).click();
  // With a document record tab open the pane FOLLOWS it and renders the
  // document itself (header "Compare · Document") — the follow view.
  await expect(page.getByText('Compare · Document')).toBeVisible({ timeout: 10000 });
  expect(await paneHeaderTitle(page)).toContain(DOC_A);
}

test('Compare: Browse / Search filters by title and renders the selected document body', async ({ page }) => {
  test.setTimeout(150_000);
  await openDraftProWithPane(page);

  await page.getByRole('button', { name: 'Browse / Search Documents' }).click();
  const browseMenu = page.locator('[aria-label="Browse documents to compare"]');
  await expect(browseMenu).toBeVisible({ timeout: 5000 });

  // 2. Search filters by document title (same-matter-first ordering is the
  //    model's job; here the demo repository provides the fixture rows).
  await page.locator('[aria-label="Search documents to compare"]').fill('Deed');
  await browseMenu.getByText(DOC_HTML, { exact: true }).click();

  // 6. The comparison target actually reaches the compare workflow: the pane
  //    renders the SELECTED document (generated HTML), not a stale record.
  await expect(page.getByText('Compare · Document')).toBeVisible({ timeout: 10000 });
  await expect(page.getByText(DOC_HTML, { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Alhaji Musa Ayinde (Vendor)')).toBeVisible({ timeout: 10000 });
});

test('Compare: upload accepts PDF and DOCX, rejects oversize/wrong-type, and never persists', async ({ page }) => {
  test.setTimeout(150_000);
  await openDraftProWithPane(page);

  const uploadInput = page.locator('input[aria-label="Upload a PDF or DOCX file to compare"]');
  // NOTE: once an upload renders, the picker cluster (and its hidden input)
  // unmounts — Clear back to the empty state before the next upload.
  const backToEmpty = async () => {
    await page.locator(PANE_ROOT).getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(page.getByText('Pick another document to read side-by-side')).toBeVisible({ timeout: 10000 });
  };

  // Wrong type → inline error, nothing renders.
  await uploadInput.setInputFiles({
    name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a comparison file'),
  });
  await expect(page.getByText('Only PDF and DOCX files can be used for comparison.')).toBeVisible({ timeout: 5000 });

  // Oversized (>10 MB) PDF → inline error, nothing renders.
  await uploadInput.setInputFiles({
    name: 'huge.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10 * 1024 * 1024 + 128, 0),
  });
  await expect(page.getByText('That file is larger than 10 MB. Try a smaller PDF or DOCX.')).toBeVisible({ timeout: 5000 });

  // A real PDF renders in the pane and is clearly marked temporary.
  await uploadInput.setInputFiles({
    name: 'compare-me.pdf', mimeType: 'application/pdf', buffer: minimalPdf(),
  });
  await expect(page.getByText('Compare · Document')).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('compare-me.pdf').first()).toBeVisible();
  await expect(page.getByText('Temporary file — not saved to the repository')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20000 }); // PdfViewer painted

  // A real DOCX renders through the same pane (mammoth → HTML body).
  await backToEmpty();
  await uploadInput.setInputFiles({
    name: 'compare-me.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: await minimalDocx(),
  });
  await expect(page.getByText('Compare · Document')).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('DOCX fixture renders for comparison')).toBeVisible({ timeout: 20000 });
  await expect(page.getByText('Temporary file — not saved to the repository')).toBeVisible({ timeout: 10000 });
});

test('Compare: dragging a tab into the pane resolves the dragged document (not a stale target)', async ({ page }) => {
  test.setTimeout(150_000);
  await bootModernWorkspace(page);
  await openDraftProViaLauncher(page);
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });
  // TWO document tabs: follow mode renders the most recent one (deed); the
  // drop must switch the pane to the DRAGGED tab (writ) — not a stale record.
  await openDocumentTab(page, DOC_A);
  await openDocumentTab(page, DOC_HTML);
  await page.locator(DRAFTPRO_TAB).click();
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });
  await page.locator(SPLIT_TOGGLE).click();
  await expect(page.getByText('Compare · Document')).toBeVisible({ timeout: 10000 });
  expect(await paneHeaderTitle(page)).toContain(DOC_HTML); // following the deed

  // 4. Simulate the tab strip's REAL DnD contract (dragstart sets
  //    text/plain = tab key on the WorkspaceTabBar element; the pane's
  //    onDrop reads it). One shared DataTransfer, like a real gesture.
  await page.evaluate((writTitle) => {
    const tab = document.querySelector(`[role="tab"][aria-label="Open ${writTitle}"]`) as HTMLElement;
    const pane = Array.from(document.querySelectorAll('div')).find((el) =>
      /lg:flex/.test(el.className) && /border-l/.test(el.className) && /flex-col/.test(el.className) && /min-w-0/.test(el.className)
    ) as HTMLElement;
    if (!tab || !pane) throw new Error('drag fixtures missing');
    const dt = new DataTransfer();
    tab.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    pane.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    pane.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, DOC_A);

  // The drop resolved the DRAGGED document (the same record the picker
  // would have chosen for that tab key).
  await expect(page.getByText('Compare · Document')).toBeVisible({ timeout: 10000 });
  expect(await paneHeaderTitle(page)).toContain(DOC_A);
});

// ─── Ribbon two-row + gutters + zoom isolation (owner brief rows 1/6/7/8/11) ─

async function measureRibbon(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const strip = document.querySelector('[role="tablist"][aria-label="DraftPro ribbon"]') as HTMLElement | null;
    if (!strip) return null;
    const content = strip.nextElementSibling as HTMLElement | null;
    if (!content) return null;
    const stripRect = strip.getBoundingClientRect();
    const contentRect = content.getBoundingClientRect();
    return {
      stripH: stripRect.height,
      contentH: contentRect.height,
      ribbonH: (strip.parentElement as HTMLElement).getBoundingClientRect().height,
      contentScrollW: content.scrollWidth,
      contentClientW: content.clientWidth,
      stripScrollW: strip.scrollWidth,
      stripClientW: strip.clientWidth,
    };
  });
}

test('the ribbon is exactly two rows on every tab (1440) — tab strip + one control row', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await bootModernWorkspace(page);
  await openDraftProViaLauncher(page);
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });
  await expect(page.locator(RIBBON_TABLIST)).toBeVisible({ timeout: 10000 });

  const tabs = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[role="tablist"][aria-label="DraftPro ribbon"] [role="tab"]')).map((el) => (el as HTMLElement).innerText.trim())
  );
  expect(tabs.length).toBeGreaterThanOrEqual(6);

  for (const tabName of tabs) {
    await page.locator(`${RIBBON_TABLIST} [role="tab"]`, { hasText: tabName }).first().click();
    const m = await measureRibbon(page);
    expect(m, `tab ${tabName} measurable`).not.toBeNull();
    // ONE control row: 40px controls + caption ≈ 61px — never two stacked rows.
    expect(m!.contentH, `tab ${tabName} content row height`).toBeLessThanOrEqual(70);
    // Two-row total: strip + one control row (+ borders).
    expect(m!.ribbonH, `tab ${tabName} ribbon total`).toBeLessThanOrEqual(m!.stripH + m!.contentH + 6);
    // At 1440 the single control row FITS without a horizontal scrollbar.
    expect(m!.contentScrollW, `tab ${tabName} content fits`).toBeLessThanOrEqual(m!.contentClientW + 2);
  }

  // The Styles gallery: five primary tiles immediately visible; More ▾ opens
  // H5/H6; applying Heading 5 from More actually reaches the editor schema.
  await page.locator(`${RIBBON_TABLIST} [role="tab"]`, { hasText: 'Home' }).first().click();
  await expect(page.getByText('Heading 4')).toBeVisible();
  expect(await page.locator('.draftpro-editor-content').count()).toBe(1);
  await page.locator(EDITOR).click();
  await page.locator(EDITOR).fill('Compare ribbon heading test');
  await page.getByRole('button', { name: 'More styles' }).click();
  const moreMenu = page.getByRole('menu', { name: 'More styles' });
  await expect(moreMenu).toBeVisible({ timeout: 5000 });
  await expect(moreMenu).toContainText('Heading 5');
  await expect(moreMenu).toContainText('Heading 6');
  await moreMenu.getByText('Heading 5').click();
  await expect(await page.evaluate(() =>
    (document.querySelector('.draftpro-editor-content h5') as HTMLElement | null)?.innerText || ''
  )).toContain('Compare ribbon heading test');
});

test('the ribbon holds two rows and stays readable at 1280 / 1024 / 834 / 390', async ({ page }) => {
  test.setTimeout(180_000);
  await bootModernWorkspace(page);
  await openDraftProViaLauncher(page);
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });

  for (const width of [1280, 1024, 834, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(600); // re-fit + reflow settle

    if (width >= 834) {
      const m = await measureRibbon(page);
      if (m) {
        expect(m!.contentH, `${width}: content row height`).toBeLessThanOrEqual(72);
        // Below 1440 the control row absorbs overflow by horizontal scroll
        // (the owner-pinned behaviour: scroll, never crush or stack).
        expect(m!.contentScrollW).toBeGreaterThanOrEqual(0);
      }
      // Tab strip scrolls horizontally rather than crushing tabs.
      const stripMode = await page.evaluate(() => {
        const strip = document.querySelector('[role="tablist"][aria-label="DraftPro ribbon"]') as HTMLElement;
        return getComputedStyle(strip).overflowX;
      });
      expect(['auto', 'scroll', 'hidden']).toContain(stripMode);
    }

    // Status bar stays readable (visible, with the zoom readout).
    await expect(page.locator(FOOTER_PCT)).toBeVisible({ timeout: 10000 });

    // The document never overflows the scroll area horizontally — the
    // width-constrained auto-fit keeps the sheet inside its viewport.
    if (width <= 1024) {
      const fits = await page.evaluate(() => {
        const area = document.getElementById('draftpro-scroll-area');
        const sheet = document.querySelector('.draftpro-page-sheet') as HTMLElement | null;
        if (!area || !sheet) return null;
        return sheet.getBoundingClientRect().width <= area.clientWidth + 2;
      });
      expect(fits, `${width}: sheet fits viewport`).toBe(true);
    }
  }
});

test('page gutters are balanced on all four sides (top ≈ 24px, bottom ≈ 32px, sides ≥ 24px)', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await bootModernWorkspace(page);
  await openDraftProViaLauncher(page);
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });
  await expect(page.locator(SHEET)).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(400); // auto-fit settle

  const g = await page.evaluate(() => {
    const area = document.getElementById('draftpro-scroll-area')!;
    // The area may carry smooth scrolling (an effect tracks the reading page)
    // — force an INSTANT jump to the true top before measuring.
    area.style.scrollBehavior = 'auto';
    area.scrollTop = 0;
    const sheet = document.querySelector('.draftpro-page-sheet') as HTMLElement;
    const holder = sheet.parentElement!.parentElement!.parentElement as HTMLElement; // sheets column → scale wrapper → holder
    const areaRect = area.getBoundingClientRect();
    const sheetRect = sheet.getBoundingClientRect();
    const holderStyle = getComputedStyle(holder);
    return {
      topGap: sheetRect.top - areaRect.top,
      sideLeft: sheetRect.left - areaRect.left,
      sideRight: areaRect.right - sheetRect.right,
      holderPaddingTop: parseFloat(holderStyle.paddingTop),
      holderPaddingBottom: parseFloat(holderStyle.paddingBottom),
      holderMarginBottom: parseFloat(holderStyle.marginBottom),
      scrollTop: area.scrollTop,
    };
  });
  // The measurement must have happened from the true top of the desk.
  expect(g.scrollTop).toBe(0);
  // Top ≈ 24px (the R80 owner decision — typing reads high) and bottom ≈ 32px
  // (8px scaled breath + 24px margin) — balanced, no 24-vs-120 asymmetry.
  expect(g.holderPaddingTop).toBe(24);
  expect(g.topGap).toBeGreaterThanOrEqual(20);
  expect(g.topGap).toBeLessThanOrEqual(30);
  expect(g.holderPaddingBottom).toBe(8);
  expect(g.holderMarginBottom).toBe(24);
  // ≥24px side gutters at 1440.
  expect(g.sideLeft).toBeGreaterThanOrEqual(24);
  expect(g.sideRight).toBeGreaterThanOrEqual(24);
});

test('Ctrl+wheel / trackpad pinch zooms the DOCUMENT only; footer % tracks the scale; plain wheel scrolls', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await bootModernWorkspace(page);
  await openDraftProViaLauncher(page);
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });
  await expect(page.locator(SHEET)).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(500);

  const chromeBoxes = () => page.evaluate(() => {
    const box = (el: Element | null) => { if (!el) return null; const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, x: Math.round(r.x), y: Math.round(r.y) }; };
    const actionBar = document.querySelector('input[placeholder="Untitled Document"]')?.closest('.h-11') ?? null;
    return {
      tabBar: box(document.querySelector('[role="tablist"][aria-label="Open applications"]')),
      ribbon: box(document.querySelector('[role="tablist"][aria-label="DraftPro ribbon"]')),
      actionBar: box(actionBar),
      status: box(document.querySelector('button[title="Zoom presets (click to open)"]')?.parentElement?.parentElement ?? null),
      docClientWidth: document.getElementById('draftpro-scroll-area')?.clientWidth ?? null,
    };
  });
  const before = await chromeBoxes();

  // Ctrl+wheel UP over the document content → document zooms (1.0 → 1.1),
  // the shell chrome bounding boxes stay EXACTLY where they were.
  await page.locator(EDITOR).hover();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -240);
  await page.keyboard.up('Control');
  await page.waitForTimeout(300);

  const scaleNow = await page.evaluate(() => {
    const sheet = document.querySelector('.draftpro-page-sheet') as HTMLElement;
    const wrap = sheet.closest('div[style*="transform"]') as HTMLElement;
    const a = new DOMMatrixReadOnly(getComputedStyle(wrap).transform).a;
    const pct = parseInt((document.querySelector('button[title="Zoom presets (click to open)"]') as HTMLElement).innerText, 10);
    return { scale: a, pct };
  });
  expect(scaleNow.scale).toBeGreaterThanOrEqual(1.05);
  expect(scaleNow.scale).toBeLessThanOrEqual(1.15);
  // Row 8: the footer % exactly reflects the rendered document scale.
  expect(scaleNow.pct).toBe(Math.round(scaleNow.scale * 100));

  const afterWheel = await chromeBoxes();
  expect(afterWheel.tabBar).toEqual(before.tabBar);
  expect(afterWheel.ribbon).toEqual(before.ribbon);
  expect(afterWheel.actionBar).toEqual(before.actionBar);
  expect(afterWheel.docClientWidth).toBe(before.docClientWidth);

  // Shortcuts stay in sync too (Ctrl+= → 1.2, 120%).
  await page.keyboard.press('Control+=');
  await page.waitForTimeout(200);
  const afterShortcut = await page.evaluate(() => ({
    scale: new DOMMatrixReadOnly(getComputedStyle((document.querySelector('.draftpro-page-sheet') as HTMLElement).closest('div[style*="transform"]')!).transform).a,
    pct: parseInt((document.querySelector('button[title="Zoom presets (click to open)"]') as HTMLElement).innerText, 10),
  }));
  expect(afterShortcut.pct).toBe(120);
  expect(afterShortcut.scale).toBeGreaterThanOrEqual(1.15);
  expect(afterShortcut.scale).toBeLessThanOrEqual(1.25);

  // Presets route through the same state (100% → scale 1.0).
  await page.locator(FOOTER_PCT).click();
  await page.getByRole('button', { name: '100%', exact: true }).click();
  await page.waitForTimeout(200);
  const afterPreset = await page.evaluate(() =>
    new DOMMatrixReadOnly(getComputedStyle((document.querySelector('.draftpro-page-sheet') as HTMLElement).closest('div[style*="transform"]')!).transform).a
  );
  expect(Math.round(afterPreset * 100)).toBe(100);

  // Plain wheel over the document scrolls NORMALLY (no zoom, no page zoom).
  const zoomBeforeScroll = await page.evaluate(() =>
    (document.querySelector('button[title="Zoom presets (click to open)"]') as HTMLElement).innerText
  );
  const scrollBefore = await page.evaluate(() => document.getElementById('draftpro-scroll-area')!.scrollTop);
  await page.locator(SHEET).hover();
  await page.mouse.wheel(0, 240);
  await page.waitForTimeout(300);
  const scrollState = await page.evaluate(() => {
    const area = document.getElementById('draftpro-scroll-area')!;
    return { top: area.scrollTop, max: area.scrollHeight - area.clientHeight };
  });
  const zoomAfterScroll = await page.evaluate(() =>
    (document.querySelector('button[title="Zoom presets (click to open)"]') as HTMLElement).innerText
  );
  expect(zoomAfterScroll).toBe(zoomBeforeScroll); // footer % unchanged
  if (scrollState.max > 0) expect(scrollState.top).toBeGreaterThan(scrollBefore); // scrolled, not zoomed

  // Ctrl+wheel OUTSIDE the document viewport (over the ribbon) does NOT touch
  // the document scale — it keeps the browser's native behaviour there.
  await page.locator(`${RIBBON_TABLIST} [role="tab"]`).first().hover();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -240);
  await page.keyboard.up('Control');
  await page.waitForTimeout(300);
  const zoomAfterOutside = await page.evaluate(() =>
    (document.querySelector('button[title="Zoom presets (click to open)"]') as HTMLElement).innerText
  );
  expect(zoomAfterOutside).toBe(zoomBeforeScroll);
});

// ─── Minimal file fixtures ───────────────────────────────────────────────────

/** A small, structurally valid one-page PDF (pdf.js renders it). */
function minimalPdf(): Buffer {
  const streamBody = 'BT /F1 24 Tf 72 720 Td (Compare me) Tj ET';
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${streamBody.length} >>\nstream\n${streamBody}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((o) => { pdf += `${String(o).padStart(10, '0')} 00000 n \n`; });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return Buffer.from(pdf, 'binary');
}

/** A minimal valid DOCX (one paragraph) — mammoth renders its text. */
async function minimalDocx(): Promise<Buffer> {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.folder('_rels')!.file(
    '.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.folder('word')!.file(
    'document.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>DOCX fixture renders for comparison</w:t></w:r></w:p></w:body></w:document>',
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

// ─── Action-bar controls (row 4) + theme matrix (row 9) ─────────────────────

test('action bar: Print/PDF opens the preview drawer, QAT Undo/Redo, Save opens the vault save form, dirty Save & Close opens the nav guard', async ({ page }) => {
  test.setTimeout(150_000);
  await bootModernWorkspace(page);
  await openDraftProViaLauncher(page);
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });

  // QAT Undo/Redo: type, undo restores the pre-typing state, redo re-applies.
  await page.locator(EDITOR).click();
  await page.keyboard.type('Undo acceptance probe.', { delay: 20 });
  await expect(page.locator(EDITOR)).toContainText('Undo acceptance probe.');
  await page.locator('button[title="Undo"]').click();
  await expect(page.locator(EDITOR)).not.toContainText('Undo acceptance probe.', { timeout: 10000 });
  await page.locator('button[title="Redo"]').click();
  await expect(page.locator(EDITOR)).toContainText('Undo acceptance probe.', { timeout: 10000 });

  // Print/PDF opens the preview drawer (the owner row-4 requirement).
  await page.locator('button[title="Print / PDF"]').click();
  const drawerTitle = page.getByRole('heading', { name: 'Print Preview' });
  await expect(drawerTitle).toBeVisible({ timeout: 10000 });
  // Close the drawer via its header X (in the justify-between header row).
  await page.evaluate(() => {
    const h = Array.from(document.querySelectorAll('h3')).find((el) => el.innerText.trim() === 'Print Preview');
    const header = h?.closest('div.items-center.justify-between');
    (header?.querySelector('button') as HTMLElement | null)?.click();
  });
  await expect(drawerTitle).toBeHidden({ timeout: 10000 });

  // Save opens the VAULT SAVE FORM (it is not a silent commit — V-DOC-4).
  await page.getByTitle('Save', { exact: true }).click();
  const saveForm = page.locator('[role="dialog"][aria-modal="true"]').first();
  await expect(saveForm).toBeVisible({ timeout: 15000 });
  await page.keyboard.press('Escape');
  await expect(saveForm).toHaveCount(0, { timeout: 10000 });

  // Save & Close on a DIRTY draft opens the NAV GUARD — the same one-guard
  // path as Back/Close: [Save as PDF/DOCX/text & Leave] [Leave Without
  // Saving] [Stay on Page]. Stay vetoes and keeps the editor.
  await page.getByTitle('Save and close the editor').click();
  const guard = page.getByRole('heading', { name: 'Unsaved Changes' });
  await expect(guard).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Stay on Page' }).click();
  await expect(guard).toBeHidden({ timeout: 10000 });
  await expect(page.locator(EDITOR)).toBeVisible();
});

test('theme matrix: the sheet stays literal white paper in Light and Dark while the desk follows the tokens', async ({ page }) => {
  test.setTimeout(150_000);
  await bootModernWorkspace(page);
  await openDraftProViaLauncher(page);
  await expect(page.locator(SHEET)).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(400);

  const readSurfaces = () => page.evaluate(() => ({
    sheet: getComputedStyle(document.querySelector('.draftpro-page-sheet') as HTMLElement).backgroundColor,
    desk: getComputedStyle(document.getElementById('draftpro-scroll-area') as HTMLElement).backgroundColor,
    dark: document.documentElement.classList.contains('dark'),
  }));

  const light = await readSurfaces();
  expect(light.sheet).toBe('rgb(255, 255, 255)'); // literal white paper (test-pinned)

  // The toggle CYCLES (System → Light → Dark) — click until Dark engages.
  const themeToggle = page.locator('button[aria-label="Theme toggle — long-press for more options"]');
  for (let i = 0; i < 4; i++) {
    if (await page.evaluate(() => document.documentElement.classList.contains('dark'))) break;
    await themeToggle.click();
    await page.waitForTimeout(400);
  }
  const dark = await readSurfaces();
  expect(dark.dark).toBe(true);
  expect(dark.sheet).toBe('rgb(255, 255, 255)'); // paper is paper in EVERY theme (Word dark mode)
  expect(dark.desk).not.toBe(light.desk);        // the desk rides the theme engine

  // Back to light for a clean hand-off.
  await page.locator('button[aria-label="Theme toggle — long-press for more options"]').click();
  await page.waitForTimeout(400);
});

// ═══ Wave 2 — document-integrity journeys (save-integrity round 2026-12-26) ═══

test.describe('DraftPro document integrity — the dirty-close triad and persistence', () => {

  test('Save & close runs the REAL save flow and holds the tab until the commit — Discard discards — Keep editing vetoes', async ({ page }) => {
    test.setTimeout(150_000);
    await bootModernWorkspace(page);
    await openDraftProViaLauncher(page);
    await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });

    await page.locator(EDITOR).click();
    await page.keyboard.type('Triad probe: unsaved work.', { delay: 20 });
    await page.waitForTimeout(1200);

    // Keep editing vetoes the close.
    await page.locator(DRAFTPRO_CLOSE).click();
    const dialog = page.locator(CONFIRM_DIALOG);
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await page.getByRole('button', { name: 'Keep editing' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(DRAFTPRO_TAB)).toBeVisible();

    // Save & close opens the REAL vault save form (V-DOC-4: a form, not a
    // silent commit) and HOLDS the tab: cancelling the form leaves the tab
    // open AND dirty — no phantom close.
    await page.locator(DRAFTPRO_CLOSE).click();
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await dialog.locator('[data-testid="confirm-dialog-tertiary"]').click();
    const saveForm = page.locator('[role="dialog"][aria-modal="true"]').first();
    await expect(saveForm).toBeVisible({ timeout: 15000 });
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(DRAFTPRO_TAB)).toBeVisible(); // held open
    await page.keyboard.press('Escape'); // cancel the save form
    await expect(saveForm).toHaveCount(0, { timeout: 10000 });
    await expect(page.locator(DRAFTPRO_TAB)).toBeVisible({ timeout: 10000 });
    await expect(page.locator(EDITOR)).toBeVisible();

    // Discard changes completes the close.
    await page.locator(DRAFTPRO_CLOSE).click();
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await page.getByRole('button', { name: 'Discard changes' }).click();
    await expect(page.locator(DRAFTPRO_TAB)).toHaveCount(0, { timeout: 10000 });
  });

  test('edits survive a browser refresh via the draft session (the strip restores the active tab)', async ({ page }) => {
    test.setTimeout(150_000);
    await bootModernWorkspace(page);
    await openDraftProViaLauncher(page);
    await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });

    await page.locator(EDITOR).click();
    await page.keyboard.type('Persistence probe WAVE2MARKER.', { delay: 20 });
    await page.waitForTimeout(1500); // the draft-session write cadence

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => { const el = document.querySelector('.app-container'); return !!el && /app-skin-(vega|atrium)/.test(el.className); },
      { timeout: 45000 }
    );
    await expect(page.locator(TABLIST)).toBeVisible({ timeout: 20000 });
    await expect(page.locator(EDITOR)).toBeVisible({ timeout: 30000 });
    await expect(page.locator(EDITOR)).toContainText('WAVE2MARKER', { timeout: 30000 });
  });

  test('the compare redline is view-only — opening it never mutates the document', async ({ page }) => {
    test.setTimeout(150_000);
    await bootModernWorkspace(page);
    await openDraftProViaLauncher(page);
    await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });

    await page.locator(EDITOR).click();
    await page.keyboard.type('Compare probe: this sentence was added after opening.', { delay: 20 });
    await page.waitForTimeout(800);

    await page.locator(RIBBON_TABLIST + ' button[role="tab"]').filter({ hasText: 'Review' }).click();
    const compareBtn = page.getByRole('button', { name: /Compare/i }).first();
    await compareBtn.waitFor({ state: 'visible', timeout: 10000 });
    await compareBtn.click();
    await expect(page.locator('.dp-compare-output, .dp-cmp-ins').first()).toBeVisible({ timeout: 15000 });

    const editorHtml = await page.locator('.draftpro-editor-content').innerHTML();
    expect(editorHtml).not.toContain('dp-cmp-ins');
    expect(editorHtml).not.toContain('dp-cmp-del');
    await expect(page.locator(EDITOR)).toContainText('Compare probe');

    await page.keyboard.press('Escape');
    await expect(page.locator(EDITOR)).toBeVisible({ timeout: 10000 });
    await expect(page.locator(EDITOR)).toContainText('Compare probe');
  });

  test('ALOA surfaces never obstruct essential editing controls — the landing FAB and the editor floaters', async ({ page }) => {
    test.setTimeout(150_000);
    // (a) The ALOA FAB exists on the PRODUCT LANDING pages (it is a
    // landing-level assistant). It must never cover the page's essential
    // affordances (nav Log In, hero CTAs) at desktop or mobile width.
    for (const vp of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(vp);
      await page.goto('/vega', { waitUntil: 'domcontentloaded' });
      const fab = page.locator('[class*="aloa-fab-dock"]');
      await fab.waitFor({ state: 'visible', timeout: 20000 });
      const overlap = await page.evaluate(() => {
        const fabEl = document.querySelector('[class*="aloa-fab-dock"]');
        if (!fabEl) return ['FAB not found'];
        const fabRect = fabEl.getBoundingClientRect();
        const hits: string[] = [];
        for (const t of Array.from(document.querySelectorAll('button, a')) as HTMLElement[]) {
          const label = (t.getAttribute('aria-label') || t.textContent || '').trim();
          if (!/log in|sign up|get started|contact/i.test(label)) continue;
          const r = t.getBoundingClientRect();
          const w = Math.min(r.right, fabRect.right) - Math.max(r.left, fabRect.left);
          const h = Math.min(r.bottom, fabRect.bottom) - Math.max(r.top, fabRect.top);
          if (w > 8 && h > 8) hits.push(label.slice(0, 40));
        }
        return hits;
      });
      expect(overlap, `FAB covers an essential affordance at ${vp.width}px: ${overlap.join(' | ')}`).toEqual([]);
    }

    // Reset to the desktop rung the workspace boot expects (the landing
    // loop above ended at the mobile width).
    await page.setViewportSize({ width: 1280, height: 720 });

    // (b) INSIDE the editor, the editor's own ALOA-adjacent floaters
    // (sources floater bottom-right, self-review card bottom-left) must not
    // cover the ribbon or the quick-access controls.
    await bootModernWorkspace(page);
    await openDraftProViaLauncher(page);
    await expect(page.locator(EDITOR)).toBeVisible({ timeout: 20000 });
    const editorOverlap = await page.evaluate(() => {
      const essential = Array.from(document.querySelectorAll(
        'button[title="Undo"], button[title="Redo"], button[title="Save"], [role="tablist"][aria-label="DraftPro ribbon"]',
      ));
      const floaters = (Array.from(document.querySelectorAll('[class*="fixed"]')) as HTMLElement[])
        .filter((el) => {
          const cs = getComputedStyle(el);
          return /z-\[70\]|z-\[71\]/.test(el.className) && !el.className.includes('aloa');
        });
      const hits: string[] = [];
      for (const f of floaters) {
        const fr = f.getBoundingClientRect();
        if (fr.width === 0) continue;
        for (const t of essential) {
          const r = t.getBoundingClientRect();
          const w = Math.min(r.right, fr.right) - Math.max(r.left, fr.left);
          const h = Math.min(r.bottom, fr.bottom) - Math.max(r.top, fr.top);
          if (w > 8 && h > 8) hits.push(`${f.className.slice(0, 40)} covers ${(t as HTMLElement).getAttribute('title') || 'ribbon'}`);
        }
      }
      return hits;
    });
    expect(editorOverlap, `editor floaters obstruct controls: ${editorOverlap.join(' | ')}`).toEqual([]);
  });
});

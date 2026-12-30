import { test, expect } from '@playwright/test';

/**
 * ALOA FAB NON-OVERLAP — viewport matrix (backlog audit E-D2 / R4).
 *
 * The ALOA floater is fixed chrome (`bottom-20 md:bottom-8 right-6`) and the
 * Modern shell adds its own bottom chrome per rung: the Compare pane's footer
 * actions (Replace / Clear) live bottom-right at lg+, and the mobile app bar
 * spans the bottom edge below md. This spec runs the owner's acceptance
 * matrix — 1280×800 desktop, 834×1112 tablet, 390×844 phone — and asserts by
 * BOUNDING-BOX COMPARISON that the FAB covers neither the pane footer actions
 * nor the mobile app bar, and that it always stays inside the viewport.
 *
 * Each rung states which guards APPLY to it (the app bar only renders below
 * md; the Compare pane only opens from the tab bar at lg+), so a rung with no
 * applicable chrome still asserts that fact instead of silently passing.
 *
 * DEV-GATED SUITE (same contract as aloa-fab-busy-guard.spec.ts): run against
 * the local Vite dev server —
 *   PUBLIC_BASE_URL=http://localhost:5199 npx playwright test aloa-fab-viewport-matrix
 */
// 2026-12-30: default aligned with playwright.config.ts baseURL — the retired practice-pro-vega.vercel.app origin (HTTP 402) is no longer the fallback.
const BASE_URL = process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || 'https://practice-pro-suite.vercel.app';
test.skip(
  !/localhost|127\.0\.0\.1/.test(BASE_URL),
  'demo bypass is dev-gated — run against the local Vite dev server (PUBLIC_BASE_URL=http://localhost:PORT)',
);

// A minimal well-formed PDF — the Compare pane only accepts PDF/DOCX; the
// pane counts the upload as content (footer actions render) without needing
// a real renderer payload.
const MIN_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Size 4/Root 1 0 R>>\n%%EOF',
  'utf8',
);

const FAB = '[data-tour-id="aloa-fab"]';
const APP_BAR = 'nav[aria-label="Workspace app bar"]';

const VIEWPORTS = [
  { name: 'desktop-1280x800', width: 1280, height: 800, expectsAppBar: false, expectsPane: true },
  { name: 'tablet-834x1112', width: 834, height: 1112, expectsAppBar: false, expectsPane: false },
  { name: 'phone-390x844', width: 390, height: 844, expectsAppBar: true, expectsPane: false },
];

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
  await page.click('button[aria-label="User menu"]');
  await page.getByText('Switch to Modern workspace').click();
  await expect(page.locator('[role="tablist"][aria-label="Open applications"]')).toBeVisible({ timeout: 15000 });
}

/** Bounding boxes of the FAB, the (visible) app bar and the pane footer actions. */
const measureBoxes = (page: import('@playwright/test').Page) => page.evaluate(() => {
  const rectOf = (el: Element | null) => {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const rendered = style.display !== 'none' && style.visibility !== 'hidden' && b.width > 0 && b.height > 0;
    return rendered ? { x: b.x, y: b.y, right: b.right, bottom: b.bottom, w: b.width, h: b.height } : null;
  };
  const fabBtn = document.querySelector('[data-tour-id="aloa-fab"]');
  const fabWrap = fabBtn ? (fabBtn.closest('div.fixed') as HTMLElement | null) : null;
  const appBar = document.querySelector('nav[aria-label="Workspace app bar"]');
  const footerActions = Array.from(document.querySelectorAll('button'))
    .filter((b) => ['Replace', 'Clear'].includes((b.textContent || '').trim()))
    .map((b) => ({ label: (b.textContent || '').trim(), box: rectOf(b) }))
    .filter((b) => b.box !== null);
  return {
    fab: rectOf(fabWrap) ?? rectOf(fabBtn),
    appBar: rectOf(appBar),
    footerActions,
    vw: window.innerWidth,
    vh: window.innerHeight,
  };
});

type Box = { x: number; y: number; right: number; bottom: number; w: number; h: number };

/** Intersection beyond a 1px anti-aliasing tolerance. */
const overlapBeyond = (a: Box | null, b: Box | null, tol = 1) => {
  if (!a || !b) return null;
  const ox = Math.min(a.right, b.right) - Math.max(a.x, b.x);
  const oy = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
  if (ox <= tol || oy <= tol) return null;
  return { ox: Math.round(ox * 10) / 10, oy: Math.round(oy * 10) / 10 };
};

for (const vp of VIEWPORTS) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('the ALOA FAB covers neither the Compare pane footer actions nor the mobile app bar', async ({ page }) => {
      await bootModernWorkspace(page);

      // The FAB itself must be present and fully inside the viewport.
      await expect(page.locator(FAB)).toBeVisible({ timeout: 15000 });
      const first = await measureBoxes(page);
      expect(first.fab, 'the FAB must render a real bounding box').not.toBeNull();
      const fabBox = first.fab!;
      expect(fabBox.x, 'FAB must not overflow the left edge').toBeGreaterThanOrEqual(0);
      expect(fabBox.y, 'FAB must not overflow the top edge').toBeGreaterThanOrEqual(0);
      expect(fabBox.right, 'FAB must not overflow the right edge').toBeLessThanOrEqual(first.vw);
      expect(fabBox.bottom, 'FAB must not overflow the bottom edge').toBeLessThanOrEqual(first.vh);

      // ── Guard 1: the mobile app bar ──────────────────────────────────────
      if (vp.expectsAppBar) {
        expect(first.appBar, 'the mobile app bar must render below md').not.toBeNull();
        const hit = overlapBeyond(fabBox, first.appBar);
        expect(hit, `the FAB overlaps the mobile app bar by ${JSON.stringify(hit)} (bounding-box comparison)`).toBeNull();
      } else {
        expect(first.appBar, `no mobile app bar is expected at ${vp.width}px (md:hidden) — it must not silently render`).toBeNull();
      }

      // ── Guard 2: the Compare pane footer actions ─────────────────────────
      if (vp.expectsPane) {
        const toggle = page.locator('button[aria-label="Open split pane"]');
        await expect(toggle).toBeVisible({ timeout: 10000 });
        await toggle.click();
        await expect(page.getByText('Drag the edge to resize')).toBeVisible({ timeout: 10000 });
        // Give the pane real content so the footer ACTIONS (Replace / Clear)
        // render — actions, not the hint line, are what must stay reachable.
        await page.locator('input[type="file"]').first().setInputFiles({
          name: 'compare.pdf', mimeType: 'application/pdf', buffer: MIN_PDF,
        });
        await expect(page.getByRole('button', { name: 'Clear' })).toBeVisible({ timeout: 10000 });

        const withPane = await measureBoxes(page);
        expect(withPane.footerActions.length, 'the pane footer must expose Replace/Clear actions').toBeGreaterThanOrEqual(1);
        for (const action of withPane.footerActions) {
          const hit = overlapBeyond(fabBox, action.box);
          expect(
            hit,
            `the ALOA FAB overlaps the Compare pane footer action "${action.label}" by ${JSON.stringify(hit)} at ${vp.name}`,
          ).toBeNull();
        }
        // Close the pane the way the footer promises (Esc) for a clean exit.
        await page.keyboard.press('Escape');
        await expect(page.getByText('Drag the edge to resize')).toHaveCount(0, { timeout: 10000 });
      } else {
        // Below lg the Compare pane cannot even be opened from the tab strip —
        // assert that so the guard's non-applicability is explicit, not silent.
        const toggleVisible = await page.locator('button[aria-label="Open split pane"]').isVisible().catch(() => false);
        expect(toggleVisible, `the Compare pane toggle is hidden below lg — unexpected at ${vp.name}`).toBe(false);
      }
    });
  });
}

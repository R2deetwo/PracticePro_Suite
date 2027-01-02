/**
 * DraftPro — docked self-review surface (owner brief 2026-12-29, Phase 3 §3.1 / A5).
 *
 * Pins the replacement of the undismissable floating pill: the self-review
 * status is a status-bar CHIP that opens a DOCKED panel which never overlays
 * the page, closes by X / Escape / outside click (focus returns to the chip),
 * and can be snoozed per draft (chip collapses to a dot and stays reachable).
 *
 * Dev-only demo bypass (no backend): run against the local Vite dev server.
 *   PUBLIC_BASE_URL=http://localhost:5199 npx playwright test draftpro-self-review
 */
import { test, expect, type Page } from '@playwright/test';

const BASE_URL = process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || 'https://practice-pro-suite.vercel.app';
test.skip(!/localhost|127\.0\.0\.1/.test(BASE_URL), 'demo bypass is dev-gated — run against the local Vite dev server');

const EDITOR = '.draftpro-editor-content';
const TABLIST = '[role="tablist"][aria-label="Open applications"]';
const SHEET = '.ProseMirror';
const CHIP = 'button[aria-controls="draftpro-review-panel"]';
const PANEL = '#draftpro-review-panel';

/** Mirrors modern-workspace-draftpro.spec.ts: boot the Modern workspace with a
 *  demo session and ONE seeded self-review issue so the chip renders. */
async function bootWithReviewIssue(page: Page) {
  await page.goto('/?boot=prep', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(() => {
    const iso = new Date().toISOString();
    const seed = {
      id: 'iss-e2e-self-review', fingerprint: 'e2e-self-review-fp', severity: 'missing_fact', layer: 'deterministic',
      check: 'e2e_seed', message: 'Seeded issue for the self-review surface test', status: 'active', history: [],
      timesSeen: 1, lastSeenAt: iso, raisedAt: iso,
    };
    sessionStorage.setItem('practicepro_user_session', JSON.stringify({ token: 'demo@demo.invalid' }));
    sessionStorage.setItem('practicepro_demo_product', 'vega');
    localStorage.setItem('practicepro_terms_accepted_version', '2026-07-27-v4');
    localStorage.setItem('practicepro_terms_accepted_at', iso);
    localStorage.setItem('practicepro_last_seen_version', 'v1.22.0');
    localStorage.setItem('practicepro_ai_consent', 'true');
    // The launcher-opened draft keys its review store on the session key
    // (draft:general:untitled) with the title slug as the first-render fallback.
    for (const k of ['draft:general:untitled', 'untitled-draft']) {
      localStorage.setItem(`draftpro-review-issues:v1:${k}`, JSON.stringify([seed]));
      localStorage.removeItem(`draftpro-review-snooze:v1:${k}`);
    }
  });
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(
    () => { const el = document.querySelector('.app-container'); return !!el && /app-skin-(vega|atrium)/.test(el.className); },
    { timeout: 60000 },
  );
  const modern = await page.locator(TABLIST).first().isVisible().catch(() => false);
  if (!modern) {
    await page.click('button[aria-label="User menu"]');
    await page.getByText('Switch to Modern workspace').click();
    await page.waitForSelector(TABLIST, { timeout: 15000 });
  }
  await page.locator('button[aria-label="Open application launcher"]:visible').first().click();
  await expect(page.locator('[aria-label="Application launcher"]')).toBeVisible({ timeout: 10000 });
  await page.click('[aria-label="Application launcher"] button[aria-label="Open DraftPro"]');
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 30000 });
}

for (const [width, height] of [[1366, 768], [390, 844]] as const) {
  test(`self-review chip opens a docked panel that never overlays the page and is dismissible (${width}x${height})`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width, height });
    await bootWithReviewIssue(page);

    // The floating pill is gone; the status-bar chip is the one entry point.
    await expect(page.getByText('Self-review: 1 active issue', { exact: true })).toHaveCount(0);
    const chip = page.locator(CHIP).first();
    await expect(chip).toBeVisible({ timeout: 15000 });
    await expect(chip).toHaveAttribute('aria-expanded', 'false');

    // Open → docked panel; on md+ it must not intersect the document sheet.
    await chip.click();
    const panel = page.locator(PANEL);
    await expect(panel).toBeVisible({ timeout: 5000 });
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    if (width >= 768) {
      const overlap = await page.evaluate(([p, s]) => {
        const a = document.querySelector(p)!.getBoundingClientRect();
        const b = document.querySelector(s)!.getBoundingClientRect();
        return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
      }, [PANEL, SHEET] as const);
      expect(overlap, 'docked review panel must not overlay the page').toBe(false);
    }
    await expect(panel.getByRole('button', { name: /close review panel/i })).toHaveCount(1);

    // Close by X → focus returns to the chip.
    await panel.getByRole('button', { name: /close review panel/i }).click();
    await expect(panel).toBeHidden();
    expect(await chip.evaluate((el) => document.activeElement === el)).toBe(true);

    // Close by Escape.
    await chip.click();
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    expect(await chip.evaluate((el) => document.activeElement === el)).toBe(true);

    // Close by clicking outside (header area, away from chip and panel).
    await chip.click();
    await expect(panel).toBeVisible();
    await page.mouse.click(Math.round(width / 2), 60);
    await expect(panel).toBeHidden();

    // Snooze → panel closes, chip collapses to a dot and stays reachable.
    await chip.click();
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: /snooze/i }).click();
    await expect(panel).toBeHidden();
    await expect(chip).toBeVisible();
    await expect(chip).toHaveText('●');
    // Clicking the dot un-snoozes and re-opens the panel.
    await chip.click();
    await expect(panel).toBeVisible();
  });
}

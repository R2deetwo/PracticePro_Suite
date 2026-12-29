import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * PHASE 4 (composer context bar and touch targets, 2026-12-29) — the context
 * bar and the 44 px message chrome, end to end at 390x844 and 1440x900, light
 * and dark.
 *
 * Story: a lawyer opens ALOA on a fresh (unbound) thread and sees "General
 * thread" with an "Attach to a matter" button. They attach the thread to a
 * matter: the pill shows the matter, "What ALOA can see" lists the matter
 * record and the rules library, and a reload keeps the binding. Every button in
 * the bar and every message action measures at least 44 px square, and the bar
 * never scrolls horizontally.
 *
 * ── RUNNER REQUIREMENTS (read before running) ────────────────────────────────
 * Same contract as aloa-matter-threads.spec.ts: a REAL Vega backend and a real
 * staff session. Without them this spec self-skips (the demo user skips the
 * conversations query by design, so no thread can bind).
 *
 *   VEGA_E2E_TOKEN=<staff bearer token> \
 *   PUBLIC_BASE_URL=http://localhost:5199 \
 *   npx playwright test aloa-context-bar
 *
 * Screenshots land in docs/ui-audit/aloa-context-bar/ (light and dark).
 */

const SHOT_DIR = join(process.cwd(), 'docs/ui-audit/aloa-context-bar');
mkdirSync(SHOT_DIR, { recursive: true });

const shot = (page: Page, name: string) =>
    page.screenshot({ path: join(SHOT_DIR, `${name}.png`), fullPage: false });

const BASE_URL = process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || '';
test.skip(
    !/localhost|127\.0\.0\.1/.test(BASE_URL),
    'needs a local Vega dev server with a real backend — see the header note',
);
test.skip(!process.env.VEGA_E2E_TOKEN, 'needs VEGA_E2E_TOKEN (a real staff bearer token)');

async function openAloa(page: Page) {
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.evaluate((token) => {
        sessionStorage.setItem('practicepro_user_session', JSON.stringify({ token }));
        localStorage.setItem('practicepro_terms_accepted_version', '2026-07-27-v4');
        localStorage.setItem('practicepro_terms_accepted_at', new Date().toISOString());
        localStorage.setItem('practicepro_ai_consent', 'true');
    }, process.env.VEGA_E2E_TOKEN as string);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /open aloa|ask aloa/i }).first().click();
    await expect(page.getByRole('dialog', { name: 'ALOA' })).toBeVisible({ timeout: 20000 });
}

/** Every button under a locator measures at least 44 px square. Returns the measured boxes. */
async function expectMin44(page: Page, scopeSelector: string, label: string) {
    const boxes = await page.locator(`${scopeSelector} button`).evaluateAll((els) =>
        els.map((el) => {
            const r = (el as HTMLElement).getBoundingClientRect();
            return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, text: (el.textContent || '').trim().slice(0, 24) };
        }),
    );
    expect(boxes.length, `${label}: no buttons measured`).toBeGreaterThan(0);
    for (const b of boxes) {
        expect(b.w, `${label}: "${b.text}" is ${b.w}px wide`).toBeGreaterThanOrEqual(44);
        expect(b.h, `${label}: "${b.text}" is ${b.h}px tall`).toBeGreaterThanOrEqual(44);
    }
    console.log(`[phase4] ${label}: ${boxes.map((b) => `"${b.text}" ${b.w}x${b.h}`).join(', ')}`);
    return boxes;
}

async function expectNoHorizontalScroll(page: Page, label: string) {
    const { scrollWidth, innerWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
    }));
    expect(scrollWidth, `${label}: horizontal scroll (${scrollWidth} > ${innerWidth})`).toBeLessThanOrEqual(innerWidth);
}

async function setDark(page: Page, dark: boolean) {
    await page.evaluate((d) => {
        document.documentElement.classList.toggle('dark', d);
    }, dark);
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    test.describe(`ALOA composer context bar — ${viewport.width}x${viewport.height}`, () => {
        test.use({ viewport });

        test('unbound thread offers attach; attaching shows the matter and what ALOA can see; bindings survive reload; targets are 44 px', async ({ page }) => {
            test.setTimeout(180_000);
            await openAloa(page);
            const tag = `${viewport.width}`;

            // ── 1. Unbound thread: "General thread" + the attach button ─────────
            const bar = page.getByTestId('composer-context-bar');
            await expect(bar).toBeVisible();
            await expect(page.getByTestId('context-bar-general')).toHaveText(/General thread/i);
            const attach = page.getByTestId('context-bar-attach');
            await expect(attach).toBeVisible();
            await expectMin44(page, '[data-testid="composer-context-bar"]', `${tag} bar buttons (unbound)`);
            await expectNoHorizontalScroll(page, `${tag} unbound`);
            await shot(page, `${tag}-01-unbound-light`);

            // ── 2. The popover on an unbound thread says no matter is selected ──
            await page.getByTestId('context-bar-sources').click();
            const sourcesDialog = page.getByRole('dialog', { name: 'What ALOA can see' });
            await expect(sourcesDialog).toBeVisible();
            await expect(page.getByTestId('context-source-matter')).toContainText(/Not included: no matter selected/i);
            await expect(page.getByTestId('context-source-corpus')).toHaveCount(0); // no corpus claim without a matter
            await shot(page, `${tag}-02-sources-unbound-light`);
            await page.keyboard.press('Escape'); // the shared escape stack closes the topmost overlay
            await expect(sourcesDialog).toBeHidden();

            // ── 3. Attach to the first visible matter through the searchable picker ─
            await attach.click();
            const picker = page.getByRole('dialog', { name: 'Attach to a matter' });
            await expect(picker).toBeVisible();
            const firstMatter = picker.locator('ul li button').first();
            const matterTitle = (await firstMatter.textContent())?.trim() || '';
            expect(matterTitle.length).toBeGreaterThan(0);
            await shot(page, `${tag}-03-picker-light`);
            await firstMatter.click();
            await expect(picker).toBeHidden();
            await expect(page.getByTestId('context-bar-matter')).toContainText(matterTitle, { timeout: 15000 });

            // ── 4. The popover lists the matter record and the rules library ────
            await page.getByTestId('context-bar-sources').click();
            await expect(sourcesDialog).toBeVisible();
            await expect(page.getByTestId('context-source-matter')).toContainText(new RegExp(`Matter record: ${matterTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'));
            await expect(page.getByTestId('context-source-corpus')).toContainText(/Nigerian rules and forms library \((.+)\)/i);
            await shot(page, `${tag}-04-sources-bound-light`);
            await page.keyboard.press('Escape');
            await expect(sourcesDialog).toBeHidden();

            // ── 5. Send a message so the thread exists, then every message action is 44 px ──
            await page.getByPlaceholder(/ask|message/i).first().fill('Notes on this matter');
            await page.keyboard.press('Enter');
            await page.waitForTimeout(1500);
            await expect(page.getByTestId('message-actions').first()).toBeVisible();
            await expectMin44(page, '[data-testid="message-actions"]', `${tag} message actions`);
            await expectNoHorizontalScroll(page, `${tag} bound`);
            await shot(page, `${tag}-05-bound-thread-light`);

            // ── 6. Reload keeps the binding ───────────────────────────────────
            await page.reload({ waitUntil: 'domcontentloaded' });
            await page.getByRole('button', { name: /open aloa|ask aloa/i }).first().click();
            await expect(page.getByRole('dialog', { name: 'ALOA' })).toBeVisible({ timeout: 20000 });
            await expect(page.getByTestId('context-bar-matter')).toContainText(matterTitle, { timeout: 20000 });
            await expect(page.getByText(/Matter unavailable to you/i)).toHaveCount(0);
            await shot(page, `${tag}-06-reloaded-bound-light`);

            // ── 7. Dark mode ────────────────────────────────────────────────────
            await setDark(page, true);
            await expect(page.getByTestId('context-bar-matter')).toBeVisible();
            await page.getByTestId('context-bar-sources').click();
            await expect(sourcesDialog).toBeVisible();
            await shot(page, `${tag}-07-sources-dark`);
            await page.keyboard.press('Escape');
            await shot(page, `${tag}-08-bound-dark`);
        });
    });
}

import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * PHASE 1 (matter-bound threads, 2026-12-29) — the matter-thread history, end
 * to end at 390x844.
 *
 * Story: a lawyer opens a matter and asks ALOA about it twice (two matter
 * threads), plus one general thread. They then open the history drawer, search
 * for the matter, rename a thread, pin it, archive it, and reload — the bound
 * thread still shows its matter context.
 *
 * ── RUNNER REQUIREMENTS (read before running) ────────────────────────────────
 * This spec needs a REAL Vega backend (a Convex deployment) and a real staff
 * session. It cannot run against the local demo bypass: the demo user
 * (`demo@demo.invalid`) deliberately skips `getAloaConversations` in
 * ConversationList, so there are no rows to group. The repo's own Vega e2e
 * policy is docs/testing/VEGA_E2E_DRAFT_NOT_RUN.md — execution is gated behind
 * an owner decision and an isolated Vega staging.
 *
 *   VEGA_E2E_TOKEN=<staff bearer token> \
 *   PUBLIC_BASE_URL=http://localhost:5199 \
 *   npx playwright test aloa-matter-threads
 *
 * Screenshots land in docs/ui-audit/aloa-matter-threads/ (light and dark).
 */

const SHOT_DIR = join(process.cwd(), 'docs/ui-audit/aloa-matter-threads');
mkdirSync(SHOT_DIR, { recursive: true });

const shot = (page: Page, name: string) =>
    page.screenshot({ path: join(SHOT_DIR, `${name}.png`), fullPage: false });

const BASE_URL = process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || '';
test.skip(
    !/localhost|127\.0\.0\.1/.test(BASE_URL),
    'needs a local Vega dev server with a real backend — see the header note',
);
test.skip(!process.env.VEGA_E2E_TOKEN, 'needs VEGA_E2E_TOKEN (a real staff bearer token)');

/** Open the ALOA panel from the floating action button. */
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

/** The history drawer toggle in the ALOA header. */
async function openHistory(page: Page) {
    await page.getByRole('button', { name: 'Conversation History' }).click();
    await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
}

test.describe('ALOA matter threads — 390x844', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('matter threads are searchable, renameable, pinnable, archivable and survive a reload', async ({ page }) => {
        test.setTimeout(180_000);
        await openAloa(page);

        // ── 1. Two matter threads and one general thread ─────────────────────
        // A thread opened on a matter binds on its first send.
        for (const label of ['Okafor v Nwosu', 'Adebayo v Kaiyo']) {
            await page.getByRole('button', { name: 'Close history' }).click().catch(() => {});
            await page.evaluate(() => sessionStorage.removeItem('practicepro_aloa_thread_groups'));
            // The sidebar's "New thread for this matter" starts a bound thread.
            await openHistory(page);
            await page.getByRole('button', { name: /New thread for this matter/i }).first().click();
            await page.getByPlaceholder(/ask|message/i).first().fill(`Notes on ${label}`);
            await page.keyboard.press('Enter');
            await page.waitForTimeout(1500);
        }

        await openHistory(page);
        await expect(page.getByRole('heading', { name: /Okafor v Nwosu|Adebayo v Kaiyo/i }).first()).toBeVisible();

        // ── 2. Search: the Lekki thread in two interactions ──────────────────
        const search = page.getByLabel('Search threads');
        await search.click();
        await search.fill('nwosu');
        await expect(page.getByText(/Okafor v Nwosu/i).first()).toBeVisible();
        await shot(page, '01-search-nwosu');

        // ── 3. Rename ────────────────────────────────────────────────────────
        await page.getByRole('button', { name: /Actions for/i }).first().click();
        await page.getByRole('button', { name: 'Rename' }).click();
        const renameBox = page.getByLabel('Rename thread');
        await renameBox.fill('Lekki land dispute');
        await renameBox.press('Enter');
        await expect(page.getByText('Lekki land dispute').first()).toBeVisible();
        await shot(page, '02-renamed');

        // ── 4. Pin ───────────────────────────────────────────────────────────
        await page.getByRole('button', { name: /Actions for/i }).first().click();
        await page.getByRole('button', { name: 'Pin', exact: true }).click();
        await expect(page.getByText('Pinned', { exact: true })).toBeVisible();
        await shot(page, '03-pinned');

        // ── 5. Archive ───────────────────────────────────────────────────────
        await page.getByRole('button', { name: /Actions for/i }).first().click();
        await page.getByRole('button', { name: 'Archive', exact: true }).click();
        await page.getByRole('button', { name: 'Archived' }).click();
        await expect(page.getByText('Lekki land dispute').first()).toBeVisible();
        await shot(page, '04-archived');
        await page.getByRole('button', { name: 'Back to threads' }).click();

        // ── 6. Reload: the bound thread restores its matter context ─────────
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: /open aloa|ask aloa/i }).first().click();
        await expect(page.getByRole('dialog', { name: 'ALOA' })).toBeVisible({ timeout: 20000 });
        await openHistory(page);
        await page.getByText('Lekki land dispute').first().click();
        // The thread is bound, so the matter context is rebuilt from live data —
        // never from the stored display title.
        await expect(page.getByText(/Matter unavailable to you/i)).toHaveCount(0);
        await shot(page, '05-reloaded-bound-thread');

        // ── 7. Dark mode ─────────────────────────────────────────────────────
        await page.evaluate(() => { document.documentElement.classList.add('dark'); });
        await shot(page, '06-dark');
    });
});

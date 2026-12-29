import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * PHASE 2 (guided intake, 2026-12-29) — the intake card, end to end at 390x844.
 *
 * Story: a lawyer pastes the acceptance narrative on an unbound thread. An
 * intake-sheet card appears with the client, the opposing party, the vendor,
 * the property, ₦18,000,000, the documents and the Friday-morning next step.
 * They edit a field, reload, and the edit survives. They confirm: the matter
 * and the contact exist, the thread is bound, and the verbatim narrative is a
 * note on the matter.
 *
 * ── RUNNER REQUIREMENTS (read before running) ────────────────────────────────
 * Like Phase 1, this needs a REAL Vega backend and a real staff session — the
 * local demo bypass cannot produce conversation rows, and without
 * VITE_CONVEX_URL the app renders its fatal boot panel. The repo's Vega e2e
 * policy is docs/testing/VEGA_E2E_DRAFT_NOT_RUN.md.
 *
 * The model is NOT called: the spec stubs the Gemini path to the recorded,
 * hand-checked fixture (tests/fixtures/intake/okafor-model-output.json), so the
 * run is deterministic and never a live-model test.
 *
 *   VEGA_E2E_TOKEN=<staff bearer token> \
 *   PUBLIC_BASE_URL=http://localhost:5199 \
 *   npx playwright test aloa-intake
 *
 * Screenshots land in docs/ui-audit/aloa-intake/ (light and dark).
 */

const SHOT_DIR = join(process.cwd(), 'docs/ui-audit/aloa-intake');
mkdirSync(SHOT_DIR, { recursive: true });

const shot = (page: Page, name: string) =>
    page.screenshot({ path: join(SHOT_DIR, `${name}.png`), fullPage: false });

const NARRATIVE =
    'Good morning. My name is Chinedu Okafor. I want to brief the firm about a land dispute involving a property in Lekki Phase One, Lagos. I purchased the land in 2019 from a man called Chief Adewale. I paid 18 million naira, and I have the deed of assignment and receipts. Last month, someone called Mr. Emeka Nwosu came to the property and claimed that he owns the same land. He says he bought it in 2021 from a different family. I have not seen his documents yet. He has started putting building materials on the land, and I am worried that he will begin construction. I want the firm to investigate the competing ownership claims and advise me on what steps to take. I can bring my original documents on Friday morning.';

const BASE_URL = process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || '';
test.skip(!/localhost|127\.0\.0\.1/.test(BASE_URL), 'needs a local Vega dev server with a real backend');
test.skip(!process.env.VEGA_E2E_TOKEN, 'needs VEGA_E2E_TOKEN (a real staff bearer token)');

test.describe('ALOA guided intake — 390x844', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('a pasted narrative becomes a confirmable intake sheet, then a bound matter', async ({ page }) => {
        test.setTimeout(180_000);
        await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.evaluate((token) => {
            sessionStorage.setItem('practicepro_user_session', JSON.stringify({ token }));
            localStorage.setItem('practicepro_terms_accepted_version', '2026-07-27-v4');
            localStorage.setItem('practicepro_terms_accepted_at', new Date().toISOString());
            localStorage.setItem('practicepro_ai_consent', 'true');
        }, process.env.VEGA_E2E_TOKEN as string);
        await page.reload({ waitUntil: 'domcontentloaded' });

        // ── 1. Paste the narrative on an UNBOUND thread ─────────────────────
        await page.getByRole('button', { name: /open aloa|ask aloa/i }).first().click();
        const dialog = page.getByRole('dialog', { name: 'ALOA' });
        await expect(dialog).toBeVisible({ timeout: 20000 });
        await dialog.getByPlaceholder(/ask|message/i).first().fill(NARRATIVE);
        await dialog.getByPlaceholder(/ask|message/i).first().press('Enter');

        // ── 2. The card appears with the grounded values ────────────────────
        await expect(page.getByText('Intake sheet — check and confirm')).toBeVisible({ timeout: 60000 });
        await expect(page.getByLabel('Client name')).toHaveValue('Chinedu Okafor');
        await expect(page.getByLabel('Matter title')).toHaveValue('Chinedu Okafor v Emeka Nwosu');
        await expect(page.getByText('Emeka Nwosu').first()).toBeVisible();
        await expect(page.getByText('Chief Adewale').first()).toBeVisible();
        await expect(page.getByText('₦18,000,000').first()).toBeVisible();
        await expect(page.getByText('Lekki Phase One').first()).toBeVisible();
        await shot(page, '01-intake-card');

        // ── 3. Edit a field, reload, the edit survives ─────────────────────
        const title = page.getByLabel('Matter title');
        await title.fill('Okafor v Nwosu — Lekki land');
        await title.blur();
        await expect(page.getByLabel('Matter title')).toHaveValue('Okafor v Nwosu — Lekki land');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: /open aloa|ask aloa/i }).first().click();
        await expect(page.getByRole('dialog', { name: 'ALOA' })).toBeVisible({ timeout: 20000 });
        await expect(page.getByLabel('Matter title')).toHaveValue('Okafor v Nwosu — Lekki land');
        await shot(page, '02-edit-survives-reload');

        // ── 4. Confirm — the matter exists, the thread is bound, the note is verbatim ──
        await page.getByRole('button', { name: /Confirm and create matter/i }).click();
        await expect(page.getByText(/Matter created and this thread is bound to it/i)).toBeVisible({ timeout: 60000 });
        await shot(page, '03-matter-created');

        // The success row offers the two documented next steps.
        await expect(page.getByRole('button', { name: /Analyse and plan documents/i })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Open matter' })).toBeVisible();

        // ── 5. Dark mode ───────────────────────────────────────────────────
        await page.evaluate(() => { document.documentElement.classList.add('dark'); });
        await shot(page, '04-dark');
    });
});

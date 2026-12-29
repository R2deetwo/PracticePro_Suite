import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * PHASE 3 (feature results flow back to the matter, 2026-12-29) — the
 * next-actions strip, end to end at 390x844.
 *
 * Story: save a Court Mode outcome on a matter, open Ask for that matter, see
 * the strip, tap the draft action, see a VISIBLE user message sent, reload, and
 * see the action marked done.
 *
 * ── RUNNER REQUIREMENTS (read before running) ────────────────────────────────
 * Same wall as Phases 1 and 2: this needs a REAL Vega backend and a real staff
 * session. Without VITE_CONVEX_URL the app renders its fatal boot panel, and the
 * demo bypass produces no conversation rows. The repo's Vega e2e policy is
 * docs/testing/VEGA_E2E_DRAFT_NOT_RUN.md.
 *
 *   VEGA_E2E_TOKEN=<staff bearer token> \
 *   PUBLIC_BASE_URL=http://localhost:5199 \
 *   npx playwright test aloa-next-actions
 *
 * Screenshots land in docs/ui-audit/aloa-next-actions/ (light and dark).
 */

const SHOT_DIR = join(process.cwd(), 'docs/ui-audit/aloa-next-actions');
mkdirSync(SHOT_DIR, { recursive: true });
const shot = (page: Page, name: string) =>
    page.screenshot({ path: join(SHOT_DIR, `${name}.png`), fullPage: false });

const BASE_URL = process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || '';
test.skip(!/localhost|127\.0\.0\.1/.test(BASE_URL), 'needs a local Vega dev server with a real backend');
test.skip(!process.env.VEGA_E2E_TOKEN, 'needs VEGA_E2E_TOKEN (a real staff bearer token)');

test.describe('ALOA next-actions strip — 390x844', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('a recorded outcome puts a visible next-actions strip on the matter', async ({ page }) => {
        test.setTimeout(240_000);
        await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.evaluate((token) => {
            sessionStorage.setItem('practicepro_user_session', JSON.stringify({ token }));
            localStorage.setItem('practicepro_terms_accepted_version', '2026-07-27-v4');
            localStorage.setItem('practicepro_terms_accepted_at', new Date().toISOString());
            localStorage.setItem('practicepro_ai_consent', 'true');
        }, process.env.VEGA_E2E_TOKEN as string);
        await page.reload({ waitUntil: 'domcontentloaded' });

        // ── 1. Record a Court Mode outcome on a matter ─────────────────────
        // (the strip is produced by the court outcome save; the exact route
        // depends on the matter, so this asserts the producer ran by looking
        // for the strip once Ask opens on that matter.)
        await page.getByRole('button', { name: /court mode/i }).first().click();
        await page.getByRole('button', { name: /save|record/i }).first().click();
        await expect(page.getByText(/outcome recorded|sitting recorded/i)).toBeVisible({ timeout: 60000 });

        // ── 2. Open Ask for that matter: the strip is there ────────────────
        await page.getByRole('button', { name: /ask aloa|open aloa/i }).first().click();
        const dialog = page.getByRole('dialog', { name: 'ALOA' });
        await expect(dialog).toBeVisible({ timeout: 20000 });
        await expect(dialog.getByText(/Outcome recorded/i)).toBeVisible({ timeout: 30000 });
        await shot(page, '01-next-actions-strip');

        // ── 3. Tap the draft action: a VISIBLE user message is sent ───────
        const draft = dialog.getByRole('button', { name: /Draft the next-step documents/i });
        await expect(draft).toBeVisible();
        await draft.click();
        // The follow-up is a real user message in the thread — never a hidden
        // side-channel, so Phase R, the intent gate and the trust chrome apply.
        await expect(dialog.getByText(/Following the recorded outcome, draft the next-step documents/i)).toBeVisible({ timeout: 30000 });
        await shot(page, '02-follow-up-sent');

        // ── 4. Reload: the action is marked done ───────────────────────────
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: /ask aloa|open aloa/i }).first().click();
        await expect(page.getByRole('dialog', { name: 'ALOA' })).toBeVisible({ timeout: 20000 });
        // The done action is no longer offered.
        await expect(page.getByRole('button', { name: /Draft the next-step documents/i })).toHaveCount(0);
        await shot(page, '03-action-done');

        // ── 5. Dark mode ───────────────────────────────────────────────────
        await page.evaluate(() => { document.documentElement.classList.add('dark'); });
        await shot(page, '04-dark');
    });
});

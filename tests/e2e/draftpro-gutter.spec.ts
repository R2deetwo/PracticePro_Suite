import { test, expect, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/**
 * Phase 0 diagnostics (owner brief 2026-12-29 §0/§D1-D2): a real-editor
 * gutter-intrusion scanner plus the fixture matrix. A text line may not
 * overlap the 40px gap between painted sheets (the gutter) and may not
 * overflow a page's content bottom. The largest white gap inside a page is
 * reported; explicit page breaks are excluded.
 *
 * Dev-gated: demo-bypass boot only exists on the local Vite dev server.
 *   PUBLIC_BASE_URL=http://localhost:5199 npx playwright test draftpro-gutter
 */

// 2026-12-30: the retired practice-pro-vega origin is no longer a silent fallback — same default as playwright.config.ts.
const BASE_URL = process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || 'https://practice-pro-suite.vercel.app';
test.skip(
    !/localhost|127\.0\.0\.1/.test(BASE_URL),
    'demo bypass is dev-gated — run against the local Vite dev server (PUBLIC_BASE_URL=http://localhost:PORT)',
);

test.use({ viewport: { width: 1440, height: 1600 } });

async function boot(page: Page) {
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
        { timeout: 45000 },
    );
    await page.click('button[aria-label="User menu"]');
    await page.getByText('Switch to Modern workspace').click();
    await page.waitForSelector('[role="tablist"][aria-label="Open applications"]', { timeout: 15000 });
    await page.click('button[aria-label="Open application launcher"]');
    await page.waitForSelector('[aria-label="Application launcher"]', { timeout: 10000 });
    await page.click('[aria-label="Application launcher"] button[aria-label="Open DraftPro"]');
    await page.waitForSelector('.draftpro-editor-content', { timeout: 20000 });
    await page.waitForFunction(() => !!(window as any).__DRAFTPRO_EDITOR__, { timeout: 10000 });
}

async function setContent(page: Page, html: string, wait = 1600) {
    await page.evaluate((content) => { (window as any).__DRAFTPRO_EDITOR__?.commands.setContent(content); }, html);
    await page.waitForTimeout(wait);
}

type Scan = {
    sheets: number;
    lineCount: number;
    gutterHits: number;
    gutterSamples: Array<{ top: number; bottom: number; text: string }>;
    overflow: number;
    overflowSamples: Array<{ top: number; bottom: number; text: string }>;
    largestGapPx: number;
    largestGapIn: number;
    largestGapPage: number;
};

async function scan(page: Page): Promise<Scan> {
    return await page.evaluate(() => {
        const scaleEl = document.querySelector('[data-dp-scale]') as HTMLElement | null;
        const padded = document.querySelector('[data-dp-editor-padding]') as HTMLElement | null;
        const sheets = Array.from(document.querySelectorAll('[data-dp-page-sheet]')).map((el) => {
            const r = el.getBoundingClientRect();
            return { top: r.top, bottom: r.bottom };
        });
        const scale = scaleEl && scaleEl.offsetWidth ? scaleEl.getBoundingClientRect().width / scaleEl.offsetWidth : 1;
        const cs = padded ? getComputedStyle(padded) : null;
        const contentTop = cs ? parseFloat(cs.paddingTop) : 0;
        const contentBottom = 1123 - (cs ? parseFloat(cs.paddingBottom) : 0);
        const pageContent = sheets.map((s) => ({
            top: s.top + contentTop * scale,
            bottom: s.top + contentBottom * scale,
        }));
        const gapBands = sheets.map((s, i) => ({ top: s.bottom, bottom: s.bottom + 40 * scale }));

        const inside = (top: number, bottom: number) =>
            pageContent.some((p) => top >= p.top - 2 && bottom <= p.bottom + 2);
        const inGap = (top: number, bottom: number) =>
            gapBands.some((g) => top < g.bottom && bottom > g.top);

        const lines: Array<{ top: number; bottom: number; text: string }> = [];
        const root = document.querySelector('.ProseMirror');
        if (!root) throw new Error('DraftPro editor root not found');
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let tn: Text | null = null;
        while ((tn = walker.nextNode() as Text | null)) {
            if (!tn.nodeValue) continue;
            if (tn.parentElement?.closest('.dp-page-continuation,.dp-table-page-spacer,.dp-table-header-repeat')) continue;
            const range = document.createRange();
            range.selectNodeContents(tn);
            for (const r of Array.from(range.getClientRects())) {
                if (r.height <= 0 || r.width <= 0) continue;
                lines.push({ top: r.top, bottom: r.top + r.height, text: tn.nodeValue.trim().slice(0, 30) });
            }
        }
        const gutter = lines.filter((l) => inGap(l.top, l.bottom));
        const overflow = lines.filter((l) => !inside(l.top, l.bottom));

        // Largest white gap inside a page between consecutive top-level blocks.
        const blocks = Array.from(document.querySelectorAll('.draftpro-editor-content > *'))
            .map((el) => ({ el: el as HTMLElement, r: el.getBoundingClientRect() }))
            .filter((b) => b.r.height > 0 && b.el.getAttribute('data-type') !== 'page-break');
        let largestGapPx = 0;
        let largestGapPage = 0;
        sheets.forEach((s, page) => {
            const inPage = blocks
                .filter((b) => b.r.top >= s.top - 2 && b.r.top < s.bottom - 2)
                .sort((a, b) => a.r.top - b.r.top);
            for (let i = 1; i < inPage.length; i++) {
                const gap = inPage[i].r.top - inPage[i - 1].r.bottom;
                if (gap > largestGapPx) { largestGapPx = gap; largestGapPage = page; }
            }
        });
        return {
            sheets: sheets.length,
            lineCount: lines.length,
            gutterHits: gutter.length,
            gutterSamples: gutter.slice(0, 6).map((l) => ({ top: Math.round(l.top), bottom: Math.round(l.bottom), text: l.text })),
            overflow: overflow.length,
            overflowSamples: overflow.slice(0, 6).map((l) => ({ top: Math.round(l.top), bottom: Math.round(l.bottom), text: l.text })),
            largestGapPx: Math.round(largestGapPx),
            largestGapIn: Math.round((largestGapPx / 96) * 10) / 10,
            largestGapPage,
        };
    });
}

function expectClean(s: Scan, label: string) {
    expect(s.gutterHits, `${label}: text in the gutter: ${JSON.stringify(s.gutterSamples)}`).toBe(0);
    expect(s.overflow, `${label}: text outside a page content area: ${JSON.stringify(s.overflowSamples)}`).toBe(0);
    expect(s.largestGapIn, `${label}: white gap inside a page`).toBeLessThan(1.5);
}

const partyRow = (name: string, role: string) =>
    `<div data-type="party-row" data-designation="${role}"><div style="font-weight:600">${name}</div><div style="font-size:0.95em">${name} Address</div></div>`;
const brace = (label: string, rows: string[], presentation = 'brace') =>
    `<div data-type="legal-parties-group" data-label="${label}" data-count="${rows.length}" data-presentation="${presentation}">${rows.join('')}</div>`;
const rows = (n: number, role: string) => Array.from({ length: n }, (_, i) => partyRow(`${role} ${i + 1}`, `${role} ${i + 1}`));

const F_1V1 = `<p style="text-align:center">BETWEEN</p>${partyRow('Sole Claimant', 'CLAIMANT')}<p style="text-align:center">AND</p>${partyRow('Sole Defendant', 'DEFENDANT')}`;
const F_1V5 = `<p style="text-align:center">BETWEEN</p>${partyRow('Sole Claimant', 'CLAIMANT')}<p style="text-align:center">AND</p>${brace('1ST – 5TH DEFENDANTS', rows(5, 'Defendant'))}`;
const F_10V1 = `<p style="text-align:center">BETWEEN</p>${brace('1ST – 10TH CLAIMANTS', rows(10, 'Claimant'))}<p style="text-align:center">AND</p>${partyRow('Sole Defendant', 'DEFENDANT')}`;
const F_40V40 = `<p style="text-align:center">BETWEEN</p>${brace('1ST – 40TH CLAIMANTS', rows(40, 'Claimant'))}<p style="text-align:center">AND</p>${brace('1ST – 40TH DEFENDANTS', rows(40, 'Defendant'))}`;
const F_150V1 = `<p style="text-align:center">BETWEEN</p>${brace('Claimant 1 AND [RULE TO BE CONFIRMED: 149 OTHERS]', [partyRow('Claimant 1', '1ST CLAIMANT')], 'scheduled')}<p style="text-align:center">AND</p>${partyRow('Sole Defendant', 'DEFENDANT')}<div data-type="page-break"></div><p style="text-align:center"><strong>[RULE TO BE CONFIRMED: SCHEDULE OF PARTIES]</strong></p><table style="width:100%;border-collapse:collapse"><thead><tr><th>S/N</th><th>NAME</th><th>ADDRESS</th><th>CAPACITY</th></tr></thead><tbody>${Array.from({ length: 150 }, (_, i) => `<tr><td>${i + 1}</td><td>Claimant ${i + 1}</td><td>Claimant ${i + 1} Address</td><td>CLAIMANT</td></tr>`).join('')}</tbody></table>`;
const F_AFFIDAVIT = Array.from({ length: 60 }, (_, i) => `<p><strong>${i + 1}.</strong> The deponent states that the facts deposed to are true and correct to the best of the deponent's knowledge and belief. The deponent swears to this affidavit at the Lagos State High Court Registry this 20th day of December 2026.</p>`).join('');
const F_DEMAND = `<h1>IN THE HIGH COURT OF LAGOS STATE</h1><p>BETWEEN</p><p>ALHAJI MUSA &amp; SONS LTD — Claimant</p><p>AND</p><p>ZENITH RESOURCES NG LTD — Defendant</p><h2>LETTER OF DEMAND</h2>${Array.from({ length: 28 }, (_, i) => `<p><strong>${i + 1}.</strong> The claimant's case is that the defendant failed to pay the agreed sum of ₦${((i + 1) * 1000).toLocaleString()} despite repeated demands and acknowledged liability. The claimant pleads that the defendant's conduct caused loss and damage, and that the defendant is liable in damages, interest and costs.</p>`).join('')}`;
const F_TENANCY = `<h2>TENANCY AGREEMENT</h2>${Array.from({ length: 24 }, (_, i) => `<p><strong>${i + 1}.</strong> The tenant shall pay the rent on the first day of each month and shall keep the premises in good and tenantable repair. The landlord shall insure the premises and shall be entitled to recover possession on the grounds set out in the agreement.</p>`).join('')}`;
const F_TABLE = `<h2>SCHEDULE OF PAYMENT</h2><table style="width:100%;border-collapse:collapse"><thead><tr><th>S/N</th><th>Description</th><th>Amount</th></tr></thead><tbody>${Array.from({ length: 60 }, (_, i) => `<tr><td>${i + 1}</td><td>Item ${i + 1}</td><td>₦${((i + 1) * 500).toLocaleString()}</td></tr>`).join('')}</tbody></table>`;
const F_PLACEHOLDERS = Array.from({ length: 30 }, (_, i) => `<p>[[PLACEHOLDER ${i + 1}]]</p>`).join('');

async function shot(page: Page, name: string) {
    const dir = process.env.DP_SCREENSHOT_DIR || 'test-results/draftpro-gutter';
    mkdirSync(dir, { recursive: true });
    await page.evaluate(() => {
        document.querySelectorAll('[class*="toast" i], [role="alert"], [role="status"], [class*="whats" i]').forEach((el) => el.remove());
    });
    await page.screenshot({ path: `${dir}/${name}.png` });
}

test('D1/D2 — fixture matrix: no gutter hits, no overflow, in-page gap under 1.5in', async ({ page }) => {
    await boot(page);
    const fixtures: Array<[string, string]> = [
        ['writ 1v1', F_1V1],
        ['SoC 1v5', F_1V5],
        ['SoC 10v1', F_10V1],
        ['SoC 40v40', F_40V40],
        ['SoC 150v1', F_150V1],
        ['affidavit 60', F_AFFIDAVIT],
        ['demand', F_DEMAND],
        ['tenancy', F_TENANCY],
        ['table', F_TABLE],
        ['30 placeholders', F_PLACEHOLDERS],
    ];
    const results: Array<[string, Scan]> = [];
    for (const [name, html] of fixtures) {
        await setContent(page, html, 1800);
        const s = await scan(page);
        results.push([name, s]);
        console.log('SCAN', JSON.stringify({ fixture: name, ...s }));
        if (name === 'writ 1v1') await shot(page, 'party-1v1');
        if (name === 'SoC 1v5') await shot(page, 'party-1v5');
        if (name === 'SoC 10v1') await shot(page, 'party-10v1');
        if (name === 'SoC 40v40') await shot(page, 'party-40v40');
        if (name === 'SoC 150v1') await shot(page, 'party-150v1');
    }
    for (const [name, s] of results) expectClean(s, name);
});

test('D1/D2 — 75% zoom keeps text out of the gutter', async ({ page }) => {
    await boot(page);
    for (const [name, html] of [['writ 1v1', F_1V1], ['SoC 40v40', F_40V40], ['affidavit 60', F_AFFIDAVIT]] as Array<[string, string]>) {
        await setContent(page, html, 1600);
        await page.click('button[title="Zoom presets (click to open)"]');
        await page.locator('[aria-label="Zoom presets"]').getByText('75%', { exact: true }).click();
        await page.waitForTimeout(1200);
        const s = await scan(page);
        console.log('SCAN75', JSON.stringify({ fixture: name, ...s }));
        expectClean(s, `${name} at 75%`);
    }
});

import { test, expect, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { PAGE_CSS_PRINT } from '../../src/utils/pageFormat';

/**
 * DraftPro pagination acceptance suite (2026-12-28 rebuild).
 *
 * Dev-gated: the demo-bypass boot only exists on the local Vite dev server.
 *   PUBLIC_BASE_URL=http://localhost:5199 npx playwright test draftpro-pagination
 *
 * Every test measures the real rendered line rectangles (Range.getClientRects)
 * against every painted page sheet's content area, so it fails if ANY line
 * enters a margin or the grey gap between pages. It covers the saved demand
 * letter without typing, a paragraph longer than two pages, a 10+ page
 * document, a long table, typing/deleting at a page boundary, letterhead on
 * and off, 75/100/150% zoom, and PDF export.
 */

// 2026-12-30: the retired practice-pro-vega origin is no longer a silent fallback — same default as playwright.config.ts.
const BASE_URL = process.env.PUBLIC_BASE_URL || process.env.STAGING_URL || 'https://practice-pro-suite.vercel.app';
test.skip(
    !/localhost|127\.0\.0\.1/.test(BASE_URL),
    'demo bypass is dev-gated — run against the local Vite dev server (PUBLIC_BASE_URL=http://localhost:PORT)',
);

test.use({ viewport: { width: 1440, height: 1600 } });

const DEMAND = `<h1>IN THE HIGH COURT OF LAGOS STATE</h1><p>BETWEEN</p><p><strong>ALHAJI MUSA &amp; SONS LTD</strong> — Claimant</p><p>AND</p><p><strong>ZENITH RESOURCES NG LTD</strong> — Defendant</p><h2>LETTER OF DEMAND</h2>${Array.from({ length: 28 }, (_, i) => `<p><strong>${i + 1}.</strong> The claimant's case is that the defendant failed to pay the agreed sum of ₦${((i + 1) * 1000).toLocaleString()} despite repeated demands and acknowledged liability. The claimant pleads that the defendant's conduct caused loss and damage, and that the defendant is liable in damages, interest and costs. The claimant relies on the contract dated the ${(i + 1)}th day of January 2026 and on the correspondence pleaded in the statement of claim.</p>`).join('')}<p>SWORN TO at the Lagos State High Court Registry this 20th day of December 2026.</p><p>COMMISSIONER FOR OATHS</p>`;

const LONG_PARAGRAPH = `<p>${'The claimant pleads that the defendant failed, neglected and/or refused to pay the agreed sum despite repeated demands. '.repeat(260)}</p>`;
const TEN_PAGES = `<h1>IN THE HIGH COURT OF LAGOS STATE</h1><h2>STATEMENT OF CLAIM</h2>${Array.from({ length: 120 }, (_, i) => `<p><strong>${i + 1}.</strong> The claimant's case is that the defendant failed to pay the agreed sum of ₦${((i + 1) * 1000).toLocaleString()} despite repeated demands and acknowledged liability. The claimant pleads that the defendant's conduct caused loss and damage, and that the defendant is liable in damages, interest and costs. The claimant relies on the contract dated the ${(i + 1)}th day of January 2026 and on the correspondence pleaded in the statement of claim.</p>`).join('')}<p>SWORN TO at the Lagos State High Court Registry this 20th day of December 2026.</p><p>COMMISSIONER FOR OATHS</p>`;
const LONG_TABLE = `<h2>SCHEDULE OF PAYMENT</h2><table><thead><tr><th>S/N</th><th>Description</th><th>Amount</th><th>Status</th></tr></thead><tbody>${Array.from({ length: 100 }, (_, i) => `<tr><td>Row ${i + 1}</td><td>Item ${i + 1}</td><td>₦${((i + 1) * 500).toLocaleString()}</td><td>${i % 2 ? 'Pending' : 'Paid'}</td></tr>`).join('')}</tbody></table>`;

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

async function setContent(page: Page, html: string, wait = 1800) {
    await page.evaluate((content) => { (window as any).__DRAFTPRO_EDITOR__?.commands.setContent(content); }, html);
    await page.waitForTimeout(wait);
}

type Measure = {
    sheets: number;
    lineCount: number;
    violationCount: number;
    violations: Array<{ top: number; bottom: number; text: string }>;
    boxViolationCount: number;
    boxViolations: Array<{ tag: string; top: number; bottom: number }>;
    spacers: number;
    tableSpacers: number;
    tableHeaders: number;
    scale: number;
    contentTop: number;
    contentBottom: number;
    pageFirstLines: Record<string, string>;
};

async function measure(page: Page): Promise<Measure> {
    return await page.evaluate(() => {
        const scaleEl = document.querySelector('[data-dp-scale]') as HTMLElement | null;
        const padded = document.querySelector('[data-dp-editor-padding]') as HTMLElement | null;
        const sheets = Array.from(document.querySelectorAll('[data-dp-page-sheet]')).map((el) => {
            const r = el.getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
        });
        const scale = scaleEl && scaleEl.offsetWidth ? scaleEl.getBoundingClientRect().width / scaleEl.offsetWidth : 1;
        const cs = padded ? getComputedStyle(padded) : null;
        const contentTop = cs ? parseFloat(cs.paddingTop) : 0;
        const contentBottom = 1123 - (cs ? parseFloat(cs.paddingBottom) : 0);
        const pageContent = sheets.map((s) => ({
            top: s.top + contentTop * scale,
            bottom: s.top + contentBottom * scale,
        }));
        const inside = (top: number, bottom: number) =>
            pageContent.some((p) => top >= p.top - 2 && bottom <= p.bottom + 2);

        const lines: Array<{ top: number; bottom: number; text: string; page: number | null }> = [];
        const editorRoot = document.querySelector('.ProseMirror');
        if (!editorRoot) throw new Error('DraftPro editor root not found');
        const walker = document.createTreeWalker(editorRoot, NodeFilter.SHOW_TEXT);
        let tn: Text | null = null;
        while ((tn = walker.nextNode() as Text | null)) {
            if (!tn.nodeValue) continue;
            if (tn.parentElement?.closest('.dp-page-continuation,.dp-table-page-spacer,.dp-table-header-repeat')) continue;
            const range = document.createRange();
            range.selectNodeContents(tn);
            for (const r of Array.from(range.getClientRects())) {
                if (r.height <= 0 || r.width <= 0) continue;
                const page = pageContent.findIndex((p) => r.top >= p.top - 2 && r.top <= p.bottom + 2);
                lines.push({ top: r.top, bottom: r.top + r.height, text: tn.nodeValue.trim().slice(0, 30), page });
            }
        }
        const violations = lines.filter((l) => !inside(l.top, l.bottom));

        // Data rows and repeated header rows are content; spacer rows are empty
        // and deliberately span the gap, so they are excluded.
        const boxes: Array<{ tag: string; top: number; bottom: number }> = [];
        document.querySelectorAll('.ProseMirror tr, .ProseMirror img, .ProseMirror hr').forEach((el) => {
            if (el.classList.contains('dp-table-page-spacer')) return;
            const r = el.getBoundingClientRect();
            if (r.height <= 0 || r.width <= 0) return;
            if (!inside(r.top, r.top + r.height)) boxes.push({ tag: el.tagName, top: Math.round(r.top), bottom: Math.round(r.top + r.height) });
        });

        const pageFirstLines: Record<string, string> = {};
        for (const l of lines) {
            if (l.page !== null && l.page >= 0 && !(l.page in pageFirstLines)) pageFirstLines[l.page] = l.text;
        }
        return {
            sheets: sheets.length,
            lineCount: lines.length,
            violationCount: violations.length,
            violations: violations.slice(0, 8).map((v) => ({ top: Math.round(v.top), bottom: Math.round(v.bottom), text: v.text })),
            boxViolationCount: boxes.length,
            boxViolations: boxes.slice(0, 8),
            spacers: document.querySelectorAll('.dp-page-continuation').length,
            tableSpacers: document.querySelectorAll('.dp-table-page-spacer').length,
            tableHeaders: document.querySelectorAll('.dp-table-header-repeat').length,
            scale,
            contentTop,
            contentBottom,
            pageFirstLines,
        };
    });
}

function expectClean(m: Measure, label: string) {
    expect(m.violationCount, `${label}: text lines outside a page content area: ${JSON.stringify(m.violations)}`).toBe(0);
    expect(m.boxViolationCount, `${label}: table rows/images outside a page content area: ${JSON.stringify(m.boxViolations)}`).toBe(0);
}

async function screenshotPageBoundaries(page: Page, dir: string, prefix: string) {
    mkdirSync(dir, { recursive: true });
    const count = await page.evaluate(() => document.querySelectorAll('[data-dp-page-sheet]').length);
    for (let i = 0; i < count; i++) {
        await page.evaluate((index) => {
            const area = document.querySelector('#draftpro-scroll-area') as HTMLElement | null;
            const sheets = document.querySelectorAll('[data-dp-page-sheet]');
            const sheet = sheets[index] as HTMLElement | undefined;
            if (!area || !sheet) return;
            const a = area.getBoundingClientRect();
            const s = sheet.getBoundingClientRect();
            area.scrollTop += s.top - a.top - 24;
        }, i);
        await page.waitForTimeout(250);
        // The demo build cannot reach Convex and shows a fixed connection toast
        // over the page; hide transient overlays so the boundary is visible.
        await page.evaluate(() => {
            document.querySelectorAll('[class*="toast" i], [role="alert"], [role="status"], [class*="whats" i]').forEach((el) => el.remove());
        });
        await page.screenshot({ path: `${dir}/${prefix}-page-${i + 1}.png` });
    }
}

test('saved demand letter — opens and paginates without typing; no line in a margin or gap', async ({ page }) => {
    await boot(page);
    await setContent(page, DEMAND);
    const m = await measure(page);
    expect(m.sheets).toBeGreaterThanOrEqual(5);
    expectClean(m, 'demand letter');
    await screenshotPageBoundaries(page, process.env.DP_SCREENSHOT_DIR || 'test-results/draftpro-pagination', 'demand');
});

test('a paragraph longer than two pages splits between lines', async ({ page }) => {
    await boot(page);
    await setContent(page, LONG_PARAGRAPH, 2400);
    const m = await measure(page);
    expect(m.sheets).toBeGreaterThanOrEqual(3);
    expect(m.spacers).toBeGreaterThanOrEqual(2);
    expectClean(m, 'long paragraph');
});

test('a 10+ page document paginates every page', async ({ page }) => {
    // 19 page-boundary screenshots at 1440×1600 are slow; the default 60 s
    // test timeout is not enough for the evidence capture.
    test.setTimeout(300_000);
    await boot(page);
    await setContent(page, TEN_PAGES, 2600);
    const m = await measure(page);
    expect(m.sheets).toBeGreaterThanOrEqual(10);
    expect(m.spacers).toBeGreaterThanOrEqual(9);
    expectClean(m, '10+ page document');
    await screenshotPageBoundaries(page, process.env.DP_SCREENSHOT_DIR || 'test-results/draftpro-pagination', 'long-doc');
});

test('a long table breaks between rows and repeats the header row', async ({ page }) => {
    await boot(page);
    await setContent(page, LONG_TABLE, 2600);
    const m = await measure(page);
    expect(m.sheets).toBeGreaterThanOrEqual(3);
    expect(m.tableSpacers).toBeGreaterThan(0);
    expect(m.tableHeaders).toBeGreaterThan(0);
    expectClean(m, 'long table');
    await screenshotPageBoundaries(page, process.env.DP_SCREENSHOT_DIR || 'test-results/draftpro-pagination', 'table');
});

test('typing and deleting at a page boundary keeps every line on a page', async ({ page }) => {
    await boot(page);
    await setContent(page, DEMAND);
    const pos = await page.evaluate(() => {
        const e = (window as any).__DRAFTPRO_EDITOR__;
        const sheet0 = document.querySelector('[data-dp-page-sheet]') as HTMLElement | null;
        const padded = document.querySelector('[data-dp-editor-padding]') as HTMLElement | null;
        const scaleEl = document.querySelector('[data-dp-scale]') as HTMLElement | null;
        if (!e || !sheet0 || !padded || !scaleEl) return null;
        const scale = scaleEl.offsetWidth ? scaleEl.getBoundingClientRect().width / scaleEl.offsetWidth : 1;
        const cs = getComputedStyle(padded);
        const pageBottom = sheet0.getBoundingClientRect().top + (1123 - parseFloat(cs.paddingBottom)) * scale;
        let best: { pos: number; bottom: number } | null = null;
        const walker = document.createTreeWalker(e.view.dom, NodeFilter.SHOW_TEXT);
        let tn: Text | null = null;
        while ((tn = walker.nextNode() as Text | null)) {
            if (!tn.nodeValue) continue;
            if (tn.parentElement?.closest('.dp-page-continuation,.dp-table-page-spacer,.dp-table-header-repeat')) continue;
            for (let i = 0; i < tn.nodeValue.length; i++) {
                const r = document.createRange();
                r.setStart(tn, i);
                r.setEnd(tn, i + 1);
                const rect = r.getBoundingClientRect();
                if (rect.height <= 0 || rect.width <= 0) continue;
                const bottom = rect.top + rect.height;
                if (bottom <= pageBottom + 2 && (!best || bottom > best.bottom)) {
                    try { best = { pos: e.view.posAtDOM(tn, i), bottom }; } catch { /* ignore */ }
                }
            }
        }
        return best;
    });
    expect(pos).not.toBeNull();
    await page.locator('.ProseMirror').click({ position: { x: 500, y: 300 } });
    await page.waitForTimeout(200);
    await page.evaluate((p) => {
        const e = (window as any).__DRAFTPRO_EDITOR__;
        e?.commands.setTextSelection(p.pos + 1);
        e?.commands.focus();
    }, pos!);
    await page.waitForTimeout(200);
    await page.keyboard.type('X', { delay: 30 });
    await page.waitForTimeout(900);
    const afterType = await measure(page);
    expectClean(afterType, 'typing at the page boundary');
    expect(await page.evaluate(() => (window as any).__DRAFTPRO_EDITOR__?.getText().includes('X'))).toBe(true);
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(900);
    const afterDelete = await measure(page);
    expectClean(afterDelete, 'deleting at the page boundary');
    expect(await page.evaluate(() => !(window as any).__DRAFTPRO_EDITOR__?.getText().includes('X'))).toBe(true);
});

test('with and without the letterhead reserve, no line leaves the page', async ({ page }) => {
    await boot(page);
    await setContent(page, DEMAND);
    await page.evaluate(() => {
        const padded = document.querySelector('[data-dp-editor-padding]') as HTMLElement | null;
        if (padded) padded.style.paddingTop = '174.49px';
        (window as any).__DRAFTPRO_EDITOR__?.view.dispatch((window as any).__DRAFTPRO_EDITOR__.state.tr.setMeta('forcePagination', true));
    });
    await page.waitForTimeout(1200);
    const withLetterhead = await measure(page);
    expectClean(withLetterhead, 'with letterhead reserve');
    await page.evaluate(() => {
        const padded = document.querySelector('[data-dp-editor-padding]') as HTMLElement | null;
        if (padded) padded.style.paddingTop = '94.49px';
        (window as any).__DRAFTPRO_EDITOR__?.view.dispatch((window as any).__DRAFTPRO_EDITOR__.state.tr.setMeta('forcePagination', true));
    });
    await page.waitForTimeout(1200);
    const withoutLetterhead = await measure(page);
    expectClean(withoutLetterhead, 'without letterhead reserve');
});

test('75%, 100% and 150% zoom keep every line on a page', async ({ page }) => {
    await boot(page);
    await setContent(page, DEMAND);
    for (const pct of ['75%', '100%', '150%']) {
        await page.click('button[title="Zoom presets (click to open)"]');
        await page.locator('[aria-label="Zoom presets"]').getByText(pct, { exact: true }).click();
        await page.waitForTimeout(1300);
        const m = await measure(page);
        expectClean(m, `${pct} zoom`);
        expect(Math.abs(m.scale - parseFloat(pct) / 100)).toBeLessThan(0.03);
    }
});

test('PDF export matches the screen page count and keeps text inside the page margins', async ({ page }) => {
    await boot(page);
    await setContent(page, DEMAND, 2200);
    const screen = await measure(page);
    const printBody = await page.evaluate(() => (window as any).__DRAFTPRO_PRINT_BODY__?.() as string);
    expect(printBody).toBeTruthy();
    const printDoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${PAGE_CSS_PRINT}</style></head><body>${printBody}</body></html>`;
    const pdfPage = await page.context().newPage();
    await pdfPage.setContent(printDoc, { waitUntil: 'load' });
    const dir = process.env.DP_SCREENSHOT_DIR || 'test-results/draftpro-pagination';
    const pdfPath = `${dir}/demand.pdf`;
    mkdirSync(dir, { recursive: true });
    await pdfPage.pdf({ path: pdfPath, printBackground: true, preferCSSPageSize: true });
    await pdfPage.close();
    let pages = 0;
    try {
        const info = execFileSync('pdfinfo', [pdfPath], { encoding: 'utf8' });
        pages = Number(info.match(/Pages:\s+(\d+)/)?.[1] || 0);
    } catch {
        test.skip(true, 'pdfinfo is not installed — PDF page-count check unavailable');
    }
    expect(pages).toBe(screen.sheets);
    // No word may enter the 25 mm page margins.
    const bbox = execFileSync('pdftotext', ['-bbox', pdfPath, '-'], { encoding: 'utf8' });
    const words = [...bbox.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)]
        .map((m) => ({ xMin: Number(m[1]), yMin: Number(m[2]), xMax: Number(m[3]), yMax: Number(m[4]), t: m[5] }));
    const margin = 25 / 25.4 * 72; // 25 mm in points
    const pageWidth = 210 / 25.4 * 72;
    const pageHeight = 297 / 25.4 * 72;
    const bad = words.filter((w) => w.xMin < margin - 1 || w.xMax > pageWidth - margin + 1 || w.yMin < margin - 1 || w.yMax > pageHeight - margin + 1);
    expect(bad, `words in the PDF page margins: ${JSON.stringify(bad.slice(0, 10))}`).toHaveLength(0);
});

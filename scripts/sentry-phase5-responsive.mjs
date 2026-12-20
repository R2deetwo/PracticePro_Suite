/**
 * Phase 5 device/responsive acceptance — Sentry landing (/visitormanagement).
 *
 * Serves the BUILT dist with `vite preview` and drives it in headless Chromium
 * at three viewports: a phone (390×844), a small tablet (768×1024) and a
 * desktop (1280×900). For each it records:
 *   • horizontal overflow (document.scrollWidth > clientWidth + 1)
 *   • that the hero, the catalogue pricing cards and the comparison section
 *     actually rendered (the point of the Phase 4 redesign)
 *   • the primary CTA's label and the price text actually painted
 *   • console errors and page errors
 * plus a screenshot per viewport.
 *
 * Usage: node scripts/sentry-phase5-responsive.mjs   (after `npm run build`
 *        and `npx vite preview --port 4173` in another shell)
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173';
const OUT = process.env.OUT_DIR || '/tmp/render/sentry';
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
    { name: 'phone', width: 390, height: 844, isMobile: true, hasTouch: true },
    { name: 'tablet', width: 768, height: 1024, isMobile: true, hasTouch: true },
    { name: 'desktop', width: 1280, height: 900, isMobile: false, hasTouch: false },
];

const results = [];
const browser = await chromium.launch();

for (const vp of VIEWPORTS) {
    const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        isMobile: vp.isMobile,
        hasTouch: vp.hasTouch,
        deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
    page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)));

    const resp = await page.goto(`${BASE}/visitormanagement`, { waitUntil: 'networkidle', timeout: 90_000 });
    await page.waitForTimeout(1500);

    const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        scrollHeight: document.documentElement.scrollHeight,
        heroHeading: document.querySelector('#sentry-hero-heading')?.textContent?.trim().slice(0, 90) ?? null,
        pricingCards: document.querySelectorAll('#pricing h3').length,
        pricingPriceText: document.querySelector('#pricing .font-mono.nums-tabular')?.textContent?.trim() ?? null,
        comparisonRows: document.querySelectorAll('#compare table tbody tr').length,
        mobileComparisonCards: document.querySelectorAll('#compare .md\\:hidden .rounded-2xl').length,
        primaryCtas: [...document.querySelectorAll('button')]
            .map((b) => b.textContent?.trim())
            .filter((t) => t && /Start 30-day free trial|See plans|Book a demo/.test(t))
            .slice(0, 6),
        qrMention: /QR pass/i.test(document.body.innerText),
        staleCopy: /No self-service subscription yet|contact-led today/i.test(document.body.innerText),
        title: document.title,
        ogTitle: document.querySelector('meta[property="og:title"]')?.getAttribute('content') ?? null,
    }));

    await page.screenshot({ path: `${OUT}/${vp.name}.png`, fullPage: false });
    results.push({ viewport: vp, status: resp?.status() ?? null, ...metrics, consoleErrors, pageErrors });
    await context.close();
}

await browser.close();

let failures = 0;
for (const r of results) {
    const overflow = r.scrollWidth > r.clientWidth + 1;
    const ok = !overflow && r.pricingCards >= 3 && r.comparisonRows >= 9 && r.consoleErrors.length === 0 && r.pageErrors.length === 0 && !r.qrMention && !r.staleCopy;
    if (!ok) failures++;
    console.log(JSON.stringify({
        viewport: `${r.viewport.name} ${r.viewport.width}x${r.viewport.height}`,
        status: r.status,
        overflowPx: r.scrollWidth - r.clientWidth,
        hero: r.heroHeading,
        pricingCards: r.pricingCards,
        firstPrice: r.pricingPriceText,
        comparisonRows: r.comparisonRows,
        mobileComparisonCards: r.mobileComparisonCards,
        ctas: r.primaryCtas,
        qrMention: r.qrMention,
        staleCopy: r.staleCopy,
        title: r.title,
        ogTitle: r.ogTitle,
        consoleErrors: r.consoleErrors,
        pageErrors: r.pageErrors,
        verdict: ok ? 'PASS' : 'FAIL',
    }, null, 2));
}

console.log(`\n${failures === 0 ? 'ALL VIEWPORTS PASS' : `${failures} VIEWPORT(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);

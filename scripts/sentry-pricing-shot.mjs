/**
 * Production visual check for the Phase 4 pricing bands — screenshots the
 * #pricing and #compare sections (desktop + phone) from the LIVE deployment so
 * the catalogue table can be eyeballed, not just counted.
 *
 * Usage: node scripts/sentry-pricing-shot.mjs [baseUrl]
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.argv[2] || 'https://practice-pro-vega.vercel.app';
const OUT = '/tmp/render/sentry-sections';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
for (const vp of [
    { name: 'desktop', width: 1280, height: 900, isMobile: false, hasTouch: false },
    { name: 'phone', width: 390, height: 844, isMobile: true, hasTouch: true },
]) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile, hasTouch: vp.hasTouch, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/visitormanagement`, { waitUntil: 'networkidle', timeout: 90_000 });
    await page.waitForTimeout(1200);
    const pricing = await page.$('#pricing');
    if (pricing) await pricing.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/${vp.name}-pricing.png` });
    const compare = await page.$('#compare');
    if (compare) {
        await compare.scrollIntoViewIfNeeded();
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${OUT}/${vp.name}-compare.png` });
    }
    await ctx.close();
}
await browser.close();
console.log('screenshots in', OUT);

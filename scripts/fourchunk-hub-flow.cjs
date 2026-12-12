#!/usr/bin/env node
/** The hub's section flow at 1440px — viewport captures at each section
 *  anchor (the site is a scrollable SPA container, so fullPage can't see
 *  past the fold). Verifies the composition flows cleanly with the
 *  product-architecture register retired. */
const { chromium } = require('playwright');

const URL = process.env.VITE_URL || 'http://localhost:5199';
const EXEC = process.env.PLAYWRIGHT_CHROMIUM_PATH || '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const OUT = '/tmp/fourchunk-shots';

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: EXEC });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(URL + '/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(1000);

  const sections = ['whatWeDo', 'operations', 'ourWork', 'howWeWork', 'about'];
  for (const id of sections) {
    await page.evaluate((id) => {
      const root = document.querySelector('[data-public-page]');
      const el = document.getElementById(id);
      if (el && root) root.scrollTop = el.offsetTop - 80;
    }, id);
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/hub-flow-${id}.png` });
    console.log('captured', id);
  }
  // The ink close + footer.
  await page.evaluate(() => {
    const root = document.querySelector('[data-public-page]');
    if (root) root.scrollTop = root.scrollHeight;
  });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/hub-flow-close.png` });
  console.log('captured close');
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });

#!/usr/bin/env node
/** A focused re-capture of the Vega mobile walkthrough exhibit — the
 *  panel framed properly (chips + exhibit in view), cookie banner
 *  acknowledged, the ALOA assistant closed if it auto-opened. */
const { chromium } = require('playwright');

const URL = process.env.VITE_URL || 'http://localhost:5199';
const EXEC = process.env.PLAYWRIGHT_CHROMIUM_PATH || '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: EXEC });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(URL + '/vega', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(1200);

  // Acknowledge the cookie banner if it stands.
  const ack = await page.$('.cookie-ack');
  if (ack) { await ack.click().catch(() => {}); await page.waitForTimeout(500); }
  // Close the ALOA assistant if it is open.
  const aloaClose = await page.$('[aria-label="Close assistant"]');
  if (aloaClose) { await aloaClose.click().catch(() => {}); await page.waitForTimeout(500); }

  // Select stage 02 (a tap commits instantly).
  await page.locator('#vega-tab-court-mode').scrollIntoViewIfNeeded();
  await page.click('#vega-tab-court-mode', { timeout: 9000 });
  await page.waitForTimeout(800);

  // Frame the EXHIBIT itself (the sheet capture), not the panel top.
  await page.locator('#vega-suite-panel .vg-shot').scrollIntoViewIfNeeded({ block: 'center' });
  await page.waitForTimeout(1600);
  // The assistant fab may sit over the exhibit's corner — nudge the scroll.
  await page.evaluate(() => {
    const el = document.querySelector('#vega-suite-panel .vg-shot');
    const root = document.querySelector('[data-public-page]') || document.scrollingElement;
    if (el && root) root.scrollTop = Math.max(0, root.scrollTop - 120);
  });
  await page.waitForTimeout(600);
  await page.screenshot({ path: '/tmp/fourchunk-shots/vega-390-courtmode-exhibit.png' });
  console.log('captured vega-390-courtmode-exhibit');
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });

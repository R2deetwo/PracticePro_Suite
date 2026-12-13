#!/usr/bin/env node
/**
 * capture-phone-screens.cjs — fresh 390x844 @2x captures of the Vega demo
 * app's calendar screen (the legacy green-P capture replacement) plus
 * matters + billing for visual consistency. Saves to
 * /tmp/phone-captures/ for inspection before committing to
 * public/assets/landing/work/.
 */
const { chromium } = require('playwright');
const fs = require('fs');

const URL = process.env.VITE_URL || 'http://localhost:5199';
const EXEC = process.env.PLAYWRIGHT_CHROMIUM_PATH || '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const OUT = '/tmp/phone-captures';
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch({ executablePath: EXEC, headless: true });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();

  await page.goto(URL + '/?boot=prep', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  await page.evaluate(() => {
    sessionStorage.setItem('practicepro_user_session', JSON.stringify({ token: 'demo@practicepro.ng' }));
    sessionStorage.setItem('practicepro_demo_product', 'vega');
    localStorage.setItem('practicepro_terms_accepted_version', '2026-07-27-v4');
    localStorage.setItem('practicepro_terms_accepted_at', new Date().toISOString());
    localStorage.setItem('practicepro_last_seen_version', 'v1.22.0');
    localStorage.setItem('practicepro_ai_consent', 'true');
    document.documentElement.className = '';
  });
  await page.goto(URL + '/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  await page.waitForFunction(
    () => { const el = document.querySelector('.app-container'); return !!el && /app-skin-vega/.test(el.className); },
    { timeout: 45000 }
  );
  await page.waitForTimeout(4000); // firm data + cards
  await page.screenshot({ path: OUT + '/vega-m-home.png' });

  // Navigate to calendar via bottom nav (or keyboard shortcut)
  const navTargets = ['Calendar', 'Matters', 'Tasks', 'Documents', 'More'];
  for (const label of navTargets) {
    const btn = page.locator(`nav, [role="navigation"], .app-container`).getByText(label, { exact: true }).first();
    const ok = await btn.isVisible().catch(() => false);
    if (ok) {
      await btn.click();
      await page.waitForTimeout(2500);
      await page.screenshot({ path: `${OUT}/vega-m-${label.toLowerCase()}.png` });
      console.log('captured', label);
    } else {
      console.log('MISS nav item', label);
    }
  }

  // Try keyboard shortcuts for calendar (c?) and billing (b?)
  await page.keyboard.press('Escape');
  for (const key of ['c', 'b', 'm']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `${OUT}/vega-m-key-${key}.png` });
    await page.keyboard.press('Escape');
  }

  await browser.close();
  console.log('done');
})();

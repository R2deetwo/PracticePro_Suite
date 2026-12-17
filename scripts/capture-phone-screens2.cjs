#!/usr/bin/env node
/**
 * capture-phone-screens2.cjs — focused captures via the More sheet:
 * Calendar (the hearing diary — replaces the legacy green-P capture) and
 * Financials (the billing ledger). Saves to /tmp/phone-captures/.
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
  await page.waitForTimeout(4000);

  // Open the More sheet (the ellipsis tab)
  await page.getByText('More', { exact: true }).last().click().catch(async () => {
    // fallback: the ••• tab
    await page.locator('text=More Options').click().catch(() => {});
  });
  await page.waitForTimeout(1200);

  for (const target of ['Calendar', 'Financials', 'Messages']) {
    const item = page.getByText(target, { exact: true }).last();
    const ok = await item.isVisible().catch(() => false);
    if (!ok) { console.log('MISS', target); continue; }
    await item.click();
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${OUT}/vega-m-${target.toLowerCase()}.png` });
    console.log('captured', target);
    await page.waitForTimeout(500);
    // go back home, reopen More for the next one
    await page.goBack().catch(() => {});
    await page.waitForTimeout(1500);
    await page.getByText('More', { exact: true }).last().click().catch(() => {});
    await page.waitForTimeout(1200);
  }

  await browser.close();
  console.log('done');
})();

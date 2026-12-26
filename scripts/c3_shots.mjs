#!/usr/bin/env node
/**
 * c3_shots.mjs — Batch C3/D round visual evidence.
 * Boots the REAL Vite dev server (demo session, DEV bypass) and captures the
 * shared chrome + Atrium operational overview at the four acceptance
 * viewports, light and dark. Usage:
 *   node scripts/c3_shots.mjs <label> <port> [outDir]
 * The label lands in the filenames ("before" / "after").
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const LABEL = process.argv[2] || 'after';
const PORT = Number(process.argv[3] || 5211);
const OUT = process.argv[4] || `/tmp/render/c3-${LABEL}`;
const BASE = `http://127.0.0.1:${PORT}`;

mkdirSync(OUT, { recursive: true });
const require = createRequire(new URL('../package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(url, tries = 120) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await sleep(1000);
  }
  throw new Error(`dev server did not come up at ${url}`);
}

const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
  cwd: new URL('../', import.meta.url).pathname,
  env: { ...process.env, VITE_CONVEX_URL: 'https://unconfigured-c3demo.convex.cloud' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', (d) => process.stderr.write(`[vite] ${d}`));

const shots = [
  // Shared workspace chrome (Modern shell + tab strip + dashboard)
  { name: 'vega-dashboard', path: '/', product: 'vega', w: 1440, h: 900, theme: 'light' },
  { name: 'vega-dashboard-laptop', path: '/', product: 'vega', w: 1024, h: 768, theme: 'light' },
  { name: 'vega-dashboard-mobile', path: '/', product: 'vega', w: 390, h: 844, theme: 'light' },
  { name: 'vega-dashboard-narrow-dark', path: '/', product: 'vega', w: 360, h: 800, theme: 'dark' },
  // ATRIUM operational overview (D2 priority workflow)
  { name: 'atrium-operations', path: '/', product: 'atrium', w: 1440, h: 900, theme: 'light', operations: true },
  { name: 'atrium-operations-mobile', path: '/', product: 'atrium', w: 390, h: 844, theme: 'light', operations: true },
  // Overlay: the launcher (ModalShell-adjacent chrome)
  { name: 'app-launcher', path: '/', product: 'vega', w: 1440, h: 900, theme: 'light', launcher: true },
  { name: 'app-launcher-mobile', path: '/', product: 'vega', w: 390, h: 844, theme: 'light', launcher: true },
];

const browser = await chromium.launch();
const results = [];
try {
  await waitForServer(BASE);
  for (const shot of shots) {
    const ctx = await browser.newContext({ viewport: { width: shot.w, height: shot.h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${BASE}/?boot=prep`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.evaluate((product) => {
      sessionStorage.setItem('practicepro_user_session', JSON.stringify({ token: 'demo@demo.invalid' }));
      sessionStorage.setItem('practicepro_demo_product', product);
      localStorage.setItem('practicepro_terms_accepted_version', '2026-07-27-v4');
      localStorage.setItem('practicepro_terms_accepted_at', new Date().toISOString());
      localStorage.setItem('practicepro_last_seen_version', 'v1.22.0');
      localStorage.setItem('practicepro_ai_consent', 'true');
      if (product === 'vega') localStorage.setItem('practicepro_workspace_mode', 'modern');
      document.documentElement.className = '';
    }, shot.product);
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(
      () => { const el = document.querySelector('.app-container'); return !!el && /app-skin-(vega|atrium)/.test(el.className); },
      { timeout: 45000 }
    );
    await sleep(2500);

    if (shot.theme === 'dark') {
      await page.evaluate(() => { document.documentElement.classList.add('dark'); });
      await sleep(400);
    }

    if (shot.launcher) {
      const openBtn = page.locator('button[aria-label="Open application launcher"]').first();
      if (await openBtn.count()) {
        await openBtn.click();
        await page.locator('[aria-label="Application launcher"]').waitFor({ state: 'visible', timeout: 10000 });
        await sleep(600);
      }
    }
    if (shot.operations) {
      // Switch the ATRIUM workspace to the Operations command centre.
      const ops = page.locator('button:has-text("Operations"), [aria-label*="Operations" i]').first();
      if (await ops.count()) { await ops.click(); await sleep(2000); }
    }

    await page.screenshot({ path: join(OUT, `${LABEL}-${shot.name}.jpg`), type: 'jpeg', quality: 60 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    results.push({ name: shot.name, ok: errors.length === 0, errors, overflowX: overflow, w: shot.w });
    await ctx.close();
  }
} finally {
  await browser.close();
  server.kill('SIGTERM');
}
console.log(JSON.stringify(results, null, 2));

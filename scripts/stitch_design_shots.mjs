#!/usr/bin/env node
/**
 * stitch_design_shots.mjs — Playwright runner for the Stitch design round.
 * Serves the vite DEV server (the demo session bypass is DEV-only), seeds the
 * demo session into storage, drives the REAL app (Matters + Properties) and
 * writes JPEGs to /tmp/render/stitch/. Four responsive sizes + light/dark.
 *
 * Usage (repo root):
 *   node scripts/stitch_design_shots.mjs
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const REPO = join(import.meta.dirname, '..');
const OUT = '/tmp/render/stitch';
const PORT = 5210;
const BASE = `http://127.0.0.1:${PORT}/`;

mkdirSync(OUT, { recursive: true });
const require = createRequire(join(REPO, 'package.json'));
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
  throw new Error(`vite dev server did not come up at ${url}`);
}

const seedFor = (product, theme = 'dark') => () => {
  try {
    localStorage.setItem('practicepro_user_session:web', JSON.stringify({ token: 'demo@demo.invalid' }));
    localStorage.setItem('practicepro_user_session', JSON.stringify({ token: 'demo@demo.invalid' }));
    sessionStorage.setItem('practicepro_user_session:web', JSON.stringify({ token: 'demo@demo.invalid' }));
    sessionStorage.setItem('practicepro_user_session', JSON.stringify({ token: 'demo@demo.invalid' }));
    localStorage.setItem(`practicepro_theme_u:demo@demo.invalid`, theme);
    sessionStorage.setItem('practicepro_demo_product', product);
  } catch (e) {}
};

async function openWorkspace(page) {
  // Wait for the workspace to boot (the app chrome or a landing CTA).
  await page.waitForLoadState('domcontentloaded');
  await sleep(3500);
}

async function openApp(page, label) {
  // Classic sidebar first (text nav), then the Modern launcher by aria.
  try {
    await page.getByRole('link', { name: label, exact: false }).first().click({ timeout: 4000 });
    await sleep(2500);
    return true;
  } catch { /* fall through to the launcher */ }
  try {
    await page.getByText(label, { exact: true }).first().click({ timeout: 4000 });
    await sleep(2500);
    return true;
  } catch (e) {
    try {
      const launcher = page.locator('[aria-label="Browse all applications"]').first();
      await launcher.click({ timeout: 6000 });
      await sleep(700);
      await page.getByRole('button', { name: label, exact: false }).first().click({ timeout: 6000 });
      await sleep(2500);
      return true;
    } catch (e2) {
      console.warn(`navigation to ${label} failed:`, e2.message);
      return false;
    }
  }
}

async function shot(page, name) {
  await page.screenshot({ path: join(OUT, `${name}.jpg`), type: 'jpeg', quality: 62 });
  console.log('saved', name);
}

const serve = spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
  cwd: REPO,
  env: { ...process.env },
  stdio: 'ignore',
  detached: true,
});

let browser;
try {
  await waitForServer(BASE);
  browser = await chromium.launch();

  // ── VEGA (matters) — desktop dark ─────────────────────────────────────
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.addInitScript(seedFor('vega'));
    await page.goto(BASE);
    await openWorkspace(page);
    await openApp(page, 'Matters');
    await shot(page, 'after-vega-matters-desktop-dark');

    // Open a portfolio matter (Coralview) — the detail header + tabs.
    try {
      await page.getByText('Coralview Estates Ltd v. Okafor', { exact: false }).first().click({ timeout: 6000 });
      await sleep(3000);
      await shot(page, 'after-vega-matter-detail-desktop-dark');
    } catch (e) { console.warn('matter detail shot failed:', e.message); }
    await ctx.close();
  }

  // ── VEGA — laptop + mobile + narrow (dark) ────────────────────────────
  for (const [name, vp] of [
    ['after-vega-matters-laptop-dark', { width: 1024, height: 768 }],
    ['after-vega-matters-mobile-dark', { width: 390, height: 844 }],
    ['after-vega-matters-narrow-dark', { width: 360, height: 800 }],
  ]) {
    const ctx = await browser.newContext({ viewport: vp, colorScheme: 'dark', deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.addInitScript(seedFor('vega'));
    await page.goto(BASE);
    await openWorkspace(page);
    await openApp(page, 'Matters');
    await shot(page, name);
    await ctx.close();
  }

  // ── VEGA — desktop light (the same view proves the token-driven theme) ─
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.addInitScript(seedFor('vega', 'light'));
    await page.goto(BASE);
    await openWorkspace(page);
    await openApp(page, 'Matters');
    await shot(page, 'after-vega-matters-desktop-light');
    await ctx.close();
  }

  // ── ATRIUM (properties) — desktop dark + mobile ───────────────────────
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.addInitScript(seedFor('atrium'));
    await page.goto(BASE);
    await openWorkspace(page);
    await openApp(page, 'Properties');
    await shot(page, 'after-atrium-properties-desktop-dark');
    try {
      await page.locator('[data-item-id]').first().click({ timeout: 6000 });
      await sleep(3000);
      await shot(page, 'after-atrium-property-detail-desktop-dark');
    } catch (e) { console.warn('property detail shot failed:', e.message); }
    await ctx.close();
  }
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.addInitScript(seedFor('atrium'));
    await page.goto(BASE);
    await openWorkspace(page);
    await openApp(page, 'Properties');
    await shot(page, 'after-atrium-properties-mobile-dark');
    await ctx.close();
  }
} finally {
  if (browser) await browser.close();
  try { process.kill(-serve.pid, 'SIGTERM'); } catch { serve.kill('SIGTERM'); }
}

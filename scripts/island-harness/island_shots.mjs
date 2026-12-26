#!/usr/bin/env node
/**
 * island_shots.mjs — Playwright runner for the Activity Island visual harness.
 * Serves the BUILT harness (/tmp/island-dist — build it first with
 * `cd <repo> && npx vite build --config scripts/island-harness/vite.harness.config.ts`),
 * drives the REAL island through its URL contract, and writes low-res JPEGs
 * to /tmp/render/island/. Crops the island for desktop shots; keeps the full
 * viewport for mobile/tablet shots (the bottom position vs the viewport edge
 * is part of the design).
 *
 * Usage (from the repo root):
//   npx vite build --config scripts/island-harness/vite.harness.config.ts && node scripts/island-harness/island_shots.mjs
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const REPO = join(import.meta.dirname, '..', '..');
const OUT = '/tmp/render/island';
const PORT = 5199;
const BASE = `http://127.0.0.1:${PORT}/island-harness/index.html`;

mkdirSync(OUT, { recursive: true });
const require = createRequire(join(REPO, 'package.json'));
const { chromium } = require('@playwright/test');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(url, tries = 90) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await sleep(1000);
  }
  throw new Error(`vite dev server did not come up at ${url}`);
}

/** @type {Array<{ name: string; w: number; h: number; scenario: string; theme: string; skin: string; expand?: boolean; crop: boolean }>} */
const shots = [
  // Desktop light, Vega skin — every state, cropped to the island.
  { name: 'd-success', w: 1440, h: 900, scenario: 'success', theme: 'light', skin: 'vega', crop: true },
  { name: 'd-error', w: 1440, h: 900, scenario: 'error', theme: 'light', skin: 'vega', crop: true },
  { name: 'd-warning', w: 1440, h: 900, scenario: 'warning', theme: 'light', skin: 'vega', crop: true },
  { name: 'd-progress', w: 1440, h: 900, scenario: 'progress', theme: 'light', skin: 'vega', crop: true },
  { name: 'd-indeterminate', w: 1440, h: 900, scenario: 'indeterminate', theme: 'light', skin: 'vega', crop: true },
  { name: 'd-failed', w: 1440, h: 900, scenario: 'failed', theme: 'light', skin: 'vega', crop: true },
  { name: 'd-setup', w: 1440, h: 900, scenario: 'setup', theme: 'light', skin: 'vega', crop: true },
  { name: 'd-dictation', w: 1440, h: 900, scenario: 'dictation', theme: 'light', skin: 'vega', crop: true },
  { name: 'd-refining', w: 1440, h: 900, scenario: 'refining', theme: 'light', skin: 'vega', crop: true },
  { name: 'd-mixed', w: 1440, h: 900, scenario: 'mixed', theme: 'light', skin: 'vega', crop: true },
  { name: 'd-mixed-expanded', w: 1440, h: 900, scenario: 'mixed', theme: 'light', skin: 'vega', crop: true, expand: true },
  // Desktop dark, Atrium skin — the island under the warm estate register.
  { name: 'dk-dictation', w: 1440, h: 900, scenario: 'dictation', theme: 'dark', skin: 'atrium', crop: true },
  { name: 'dk-error', w: 1440, h: 900, scenario: 'error', theme: 'dark', skin: 'atrium', crop: true },
  { name: 'dk-progress', w: 1440, h: 900, scenario: 'progress', theme: 'dark', skin: 'atrium', crop: true },
  { name: 'dk-mixed-expanded', w: 1440, h: 900, scenario: 'mixed', theme: 'dark', skin: 'atrium', crop: true, expand: true },
  // Laptop/tablet — full frame (position relative to the viewport).
  { name: 't-failed', w: 1024, h: 768, scenario: 'failed', theme: 'light', skin: 'vega', crop: false },
  // Mobile — full frame: the island must sit above the bottom-nav clearance.
  { name: 'm390-success', w: 390, h: 844, scenario: 'success', theme: 'light', skin: 'vega', crop: false },
  { name: 'm390-dictation', w: 390, h: 844, scenario: 'dictation', theme: 'light', skin: 'atrium', crop: false },
  { name: 'm390-mixed', w: 390, h: 844, scenario: 'mixed', theme: 'light', skin: 'vega', crop: false, expand: true },
  { name: 'm360-error', w: 360, h: 800, scenario: 'error', theme: 'dark', skin: 'komplete', crop: false },
];

// The harness is BUILT (scripts/island-harness/vite.harness.config.ts →
// /tmp/island-dist) and served statically — no dev server, no module-graph
// transforms, no project command lock.
const serve = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', '/tmp/island-dist'], {
  stdio: ['ignore', 'ignore', 'ignore'],
  detached: true,
});

const results = [];
let browser;
try {
  await waitForServer(BASE);
  browser = await chromium.launch();
  // Before/after pairs at identical framing: the RETIRED pair (before.html,
  // extracted from git HEAD) vs the island, same seeds, full 1440×900 frames.
  const pairs = ['success', 'error', 'progress', 'failed'];
  for (const [kind, base, sel] of [
    ['before', BASE.replace('index.html', 'before.html'), '.fixed.bottom-0.right-0, .fixed.bottom-4'],
    ['after', BASE, '[role="status"] > div'],
  ]) {
    for (const scenario of pairs) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(`${base}?scenario=${scenario}&theme=light&skin=vega`, { waitUntil: 'networkidle' });
      await page.locator(sel).first().waitFor({ state: 'visible', timeout: 15000 });
      await sleep(500);
      await page.screenshot({ path: join(OUT, `${kind}-full-${scenario}.jpg`), type: 'jpeg', quality: 60 });
      results.push({ name: `${kind}-full-${scenario}`, box: null, scrollW: 1440, innerW: 1440, errors, ok: errors.length === 0 });
      await ctx.close();
    }
  }

  for (const s of shots) {
    const ctx = await browser.newContext({
      viewport: { width: s.w, height: s.h },
      deviceScaleFactor: 1,
      colorScheme: s.theme === 'dark' ? 'dark' : 'light',
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${BASE}?scenario=${s.scenario}&theme=${s.theme}&skin=${s.skin}`, { waitUntil: 'networkidle' });
    const island = page.locator('[role="status"] > div.rounded-full, [role="status"] > div.rounded-2xl').first();
    await island.waitFor({ state: 'visible', timeout: 20000 });
    if (s.expand) {
      const chip = page.locator('button[aria-expanded="false"]').first();
      await chip.waitFor({ state: 'visible', timeout: 5000 });
      await chip.click();
      await page.locator('div.rounded-2xl').first().waitFor({ state: 'visible', timeout: 5000 });
    }
    await sleep(450); // let the entrance transition settle
    const box = await island.boundingBox();
    const out = join(OUT, `${s.name}.jpg`);
    const clip = s.crop && box
      ? { x: Math.max(0, box.x - 24), y: Math.max(0, box.y - 24), width: Math.min(s.w, box.width + 48), height: Math.min(s.h, box.height + 48) }
      : undefined;
    await page.screenshot({ path: out, type: 'jpeg', quality: 60, clip });
    // Overflow check: no horizontal scroll, island inside the viewport.
    const m = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    results.push({ name: s.name, box, ...m, errors, ok: errors.length === 0 && m.scrollW <= m.innerW && !!box && box.x >= 0 && box.x + box.width <= s.w + 0.5 });
    await ctx.close();
  }
} finally {
  if (browser) await browser.close();
  try { process.kill(-serve.pid, 'SIGTERM'); } catch { serve.kill('SIGTERM'); }
  await sleep(300);
}

for (const r of results) {
  console.log(`${r.ok ? 'OK ' : 'BAD'} ${r.name.padEnd(20)} box=${r.box ? `${Math.round(r.box.width)}x${Math.round(r.box.height)} @(${Math.round(r.box.x)},${Math.round(r.box.y)})` : 'none'} scrollW=${r.scrollW}/${r.innerW}${r.errors.length ? ' errors=' + r.errors.join(' | ') : ''}`);
}
const bad = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - bad}/${results.length} shots OK → ${OUT}`);
process.exit(bad ? 1 : 0);

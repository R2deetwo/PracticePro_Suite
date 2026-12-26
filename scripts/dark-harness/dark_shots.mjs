#!/usr/bin/env node
/**
 * dark_shots.mjs — serves the BUILT harness (/tmp/island-dist, see
 * scripts/island-harness/vite.harness.config.ts), drives the dark-legibility
 * pages, collects WCAG contrast from computed styles and writes JPEGs +
 * contrast.json to /tmp/render/dark/. Fails if any non-decorative text in a
 * dark theme measures below 4.5:1 with the layer ON.
 *
 * Usage (repo root):
 *   npx vite build --config scripts/island-harness/vite.harness.config.ts && node scripts/dark-harness/dark_shots.mjs
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO = join(import.meta.dirname, '..', '..');
const OUT = '/tmp/render/dark';
const PORT = 5196;
const BASE = `http://127.0.0.1:${PORT}/dark-harness/index.html`;
mkdirSync(OUT, { recursive: true });
const require = createRequire(join(REPO, 'package.json'));
const { chromium } = require('@playwright/test');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const serve = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', '/tmp/island-dist'], { stdio: 'ignore', detached: true });

/** name, scenario, theme, skin, viewport, layer */
const shots = [
  { name: 'probes-light', scenario: 'probes', theme: 'light', skin: 'vega', w: 1440, h: 1000 },
  { name: 'probes-dark-before', scenario: 'probes', theme: 'dark', skin: 'vega', w: 1440, h: 1000, layer: 'off' },
  { name: 'probes-dark', scenario: 'probes', theme: 'dark', skin: 'vega', w: 1440, h: 1000 },
  { name: 'probes-oled-before', scenario: 'probes', theme: 'oled', skin: 'vega', w: 1440, h: 1000, layer: 'off' },
  { name: 'probes-oled', scenario: 'probes', theme: 'oled', skin: 'vega', w: 1440, h: 1000 },
  { name: 'probes-oled-atrium', scenario: 'probes', theme: 'oled', skin: 'atrium', w: 1440, h: 1000 },
  { name: 'probes-oled-mobile', scenario: 'probes', theme: 'oled', skin: 'atrium', w: 390, h: 844 },
  { name: 'invoice-light', scenario: 'invoice', theme: 'light', skin: 'vega', w: 1440, h: 900 },
  { name: 'invoice-oled-before', scenario: 'invoice', theme: 'oled', skin: 'atrium', w: 1440, h: 900, layer: 'off' },
  { name: 'invoice-dark', scenario: 'invoice', theme: 'dark', skin: 'atrium', w: 1440, h: 900 },
  { name: 'invoice-oled', scenario: 'invoice', theme: 'oled', skin: 'atrium', w: 1440, h: 900 },
  { name: 'htmlpage-oled-before', scenario: 'htmlpage', theme: 'oled', skin: 'vega', w: 1440, h: 900, layer: 'off' },
  { name: 'htmlpage-oled', scenario: 'htmlpage', theme: 'oled', skin: 'vega', w: 1440, h: 900 },
  { name: 'accordion-light', scenario: 'accordion', theme: 'light', skin: 'vega', w: 1024, h: 700 },
  { name: 'accordion-oled', scenario: 'accordion', theme: 'oled', skin: 'vega', w: 1024, h: 700 },
];

async function waitForServer(url) {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(url)).ok) return; } catch { /* retry */ } await sleep(1000); }
  throw new Error('static server did not start');
}

const all = {};
let browser;
let failures = 0;
try {
  await waitForServer(BASE);
  browser = await chromium.launch();
  for (const s of shots) {
    const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const q = `?scenario=${s.scenario}&theme=${s.theme}&skin=${s.skin}${s.layer ? `&layer=${s.layer}` : ''}`;
    await page.goto(BASE + q, { waitUntil: 'networkidle' });
    await sleep(900);
    const results = await page.evaluate(() => (window).__measure ? (window).__measure() : []);
    // ── axe-core accessibility pass (CDN-injected; harness-only, no repo dep).
    //    The colour-contrast rule is excluded here — contrast is measured
    //    exactly per-probe above (computed styles, not heuristics).
    let axe = null;
    try {
      await page.addScriptTag({ url: 'https://cdn.jsdelivr.net/npm/axe-core@4.10.2/axe.min.js' });
      axe = await page.evaluate(async () => {
        const r = await window.axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
          rules: { 'color-contrast': { enabled: false } },
        });
        return {
          violations: r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, summary: v.help, first: v.nodes[0]?.target?.join(' ') ?? '' })),
          passes: r.passes.length,
        };
      });
    } catch (e) { axe = { error: String(e).slice(0, 120) }; }
    all[s.name] = { theme: s.theme, skin: s.skin, layer: s.layer ?? 'on', errors, results, axe };
    // ── Keyboard pass: Tab reaches the first interactive control; on the
    //    accordion Enter/Space toggles it (aria-expanded flips).
    if (s.scenario === 'accordion') {
      const kb = await page.evaluate(() => {
        const btn = document.querySelector('.paper-surface button, button');
        if (!btn) return { firstFocusable: null };
        btn.focus();
        return { firstFocusable: btn.textContent?.trim() ?? '', tag: btn.tagName, expanded: btn.getAttribute('aria-expanded') };
      });
      await page.keyboard.press('Enter');
      await sleep(500);
      const after = await page.evaluate(() => {
        const btn = document.querySelector('button[aria-expanded]');
        return { expanded: btn?.getAttribute('aria-expanded') ?? null };
      });
      all[s.name].keyboard = { focusedBefore: kb, toggleAfter: after, toggled: kb.expanded !== after.expanded };
    } else if (s.scenario === 'probes' || s.scenario === 'invoice') {
      const tab = await page.evaluate(() => {
        const first = document.querySelector('input, select, button, [tabindex="0"]');
        first?.focus();
        return { tag: first?.tagName ?? null, labelled: !!first?.getAttribute?.('aria-label') };
      });
      all[s.name].keyboard = { firstInteractive: tab };
    }
    await page.screenshot({ path: join(OUT, `${s.name}.jpg`), type: 'jpeg', quality: 60, fullPage: false });
    const enforced = (s.theme !== 'light' && s.layer !== 'off');
    const bad = results.filter((r) => !r.ok);
    if (enforced && bad.length) failures++;
    const min = results.length ? Math.min(...results.filter((r) => !r.decorative).map((r) => r.ratio)) : null;
    console.log(`${enforced ? (bad.length ? 'FAIL' : 'OK  ') : 'info'} ${s.name.padEnd(22)} min=${min ?? '-'} ${bad.map((r) => `${r.id}=${r.ratio}`).join(' ')}${errors.length ? ' pageerrors=' + errors.length : ''}`);
    await ctx.close();
  }
} finally {
  if (browser) await browser.close();
  try { process.kill(-serve.pid, 'SIGTERM'); } catch { serve.kill('SIGTERM'); }
}
writeFileSync(join(OUT, 'contrast.json'), JSON.stringify(all, null, 1));
console.log(`\n${failures ? 'VIOLATIONS in ' + failures + ' dark-theme shot(s)' : 'all dark-theme measurements ≥ 4.5:1 (decorative ≥ 3:1)'} → ${OUT}`);
process.exit(failures ? 1 : 0);

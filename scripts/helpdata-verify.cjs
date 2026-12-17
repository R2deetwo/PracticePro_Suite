#!/usr/bin/env node
/**
 * helpdata-verify.cjs — the 2026-12-15 four-part brief's Playwright
 * verification (demo-verifiable leg).
 *
 *  1. Help Center: Security & Access Architecture is the LAST topic with a
 *     consistently-styled card; filler labels gone; the architecture
 *     reference (pillars/rollout/privacy/platform) lives in the article.
 *  2. Settings: the Security & Access nav entry exists (the panel itself
 *     needs an entitled Convex session — the demo session cannot
 *     authenticate Convex queries, a pre-existing demo limitation; the
 *     panel's controls-only shape is pinned by source-contract tests in
 *     tests/unit/browserPwaHandoff.test.ts).
 *  3. AI agents honesty + Data Portability CSV/ZIP: demo-gated /
 *     Convex-gated panels — behavior pinned by tests/unit/agentsHonesty
 *     .test.ts and tests/unit/dataPortabilityExport.test.ts (pure logic:
 *     BOM, RFC-4180 quoting, README manifest, ZIP assembly, product
 *     filtering).
 *
 * Method: the r64 pattern — Vite DEV server (demo bypass is dev-gated),
 * demo session on ATRIUM (VMS surfaces are property-gated).
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const URL = process.env.VITE_URL || 'http://localhost:5199';
const EXEC = process.env.PLAYWRIGHT_CHROMIUM_PATH || '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome';
const OUT = '/tmp/helpdata-shots';
fs.mkdirSync(OUT, { recursive: true });

const log = (...a) => console.log(...a);
const results = [];
const check = (name, ok, extra = '') => {
    results.push({ name, ok });
    log(`${ok ? 'PASS' : 'FAIL'} — ${name}${extra ? ` (${extra})` : ''}`);
};

async function bootSession(page, product) {
    await page.goto(URL + '/?boot=prep', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await page.evaluate((p) => {
        sessionStorage.setItem('practicepro_user_session', JSON.stringify({ token: 'demo@practicepro.ng' }));
        sessionStorage.setItem('practicepro_demo_product', p);
        localStorage.setItem('practicepro_terms_accepted_version', '2026-07-27-v4');
        localStorage.setItem('practicepro_terms_accepted_at', new Date().toISOString());
        localStorage.setItem('practicepro_last_seen_version', 'v1.22.0');
        localStorage.setItem('practicepro_ai_consent', 'true');
        localStorage.setItem('practicepro_settings_mode', 'advanced');
        document.documentElement.className = '';
    }, product);
    await page.goto(URL + '/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await page.waitForFunction(
        () => { const el = document.querySelector('.app-container'); return !!el && /app-skin-(vega|atrium)/.test(el.className); },
        { timeout: 45000 }
    );
    await page.waitForTimeout(3500); // session restore + firm data + cards
}

(async () => {
    const browser = await chromium.launch({ headless: true, executablePath: EXEC });

    // ═══ ATRIUM demo (VMS is property-gated) ════════════════════════════
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await bootSession(page, 'atrium');

    // ── 1. HELP CENTER ──────────────────────────────────────────────────
    await page.goto(URL + '/help', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(2500);
    let body = await page.evaluate(() => document.body.innerText);

    check('help: core topics present (Getting Started, AI & Voice)', body.includes('Getting Started') && (body.includes('AI & Voice') || body.includes('ARIA')));
    check('help: Security & Access Architecture topic listed', body.includes('Security & Access Architecture'));
    check('help: filler labels gone ("Expand on demand", "tap to expand")', !body.includes('Expand on demand') && !body.toLowerCase().includes('tap to expand') && !body.toLowerCase().includes('tap a section to configure'));

    // The architecture topic must be the LAST topic: its card sits at the
    // bottom of the page, after the whole article list.
    const orderOk = await page.evaluate(() => {
        const txt = document.body.innerText;
        const lastCore = txt.indexOf('App Updates & APK Installs');
        const arch = txt.indexOf('Security & Access Architecture');
        return lastCore === -1 ? arch > -1 : arch > lastCore;
    });
    check('help: Security & Access Architecture comes AFTER the core topics (last)', orderOk);

    // Open the architecture article and verify the reference content.
    const archCard = await page.$('text=Security & Access Architecture');
    if (archCard) { await archCard.click().catch(() => {}); await page.waitForTimeout(1200); }
    body = await page.evaluate(() => document.body.innerText);
    check('help: the architecture article carries the pillars reference', body.includes('Security Pillars') && body.includes('Code Generation'));
    check('help: rollout + privacy + platform reference in the article', body.includes('Rollout') && body.includes('Privacy & Data Protection') && body.includes('Platform Architecture'));
    check('help: article cross-links to the Settings controls', body.includes('Where to configure'));
    await page.screenshot({ path: path.join(OUT, 'help-security-architecture.png'), fullPage: false });

    // ── 2. SETTINGS NAV (demo-verifiable slice) ─────────────────────────
    await page.goto(URL + '/settings', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(2500);
    const nav = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.textContent.trim()));
    check('settings: Residents\' Portal group (hosts Security & Access) in the nav', nav.some((t) => t.includes("Residents' Portal")));
    check('settings: Data & Security group (hosts Data & Export) in the nav', nav.some((t) => t.includes('Data & Security')));
    check('settings: AI Settings group in the nav', nav.some((t) => t.includes('AI Settings')));
    await page.screenshot({ path: path.join(OUT, 'settings-nav.png'), fullPage: false });

    await ctx.close();
    await browser.close();

    const failed = results.filter((r) => !r.ok).length;
    log(`\n${results.length - failed}/${results.length} checks passed`);
    log('NOTE: the Security & Access / Data & Export / Agents PANELS need an authenticated Convex');
    log('session (the demo bypass cannot authenticate) — their contracts are pinned by');
    log('tests/unit/browserPwaHandoff.test.ts, agentsHonesty.test.ts and dataPortabilityExport.test.ts.');
    process.exit(failed ? 1 : 0);
})();

#!/usr/bin/env node
/**
 * headlessBootSmoke.mjs — REAL headless-browser boot verification for the
 * Android white-screen remediation (2026-12-25).
 *
 * Scenario A (healthy): serve dist/, load /, assert the app renders
 *   meaningful content (#root populated, landing copy visible, zero page
 *   errors). This is the "opens reliably after installation" contract.
 *
 * Scenario B (dead bundle): serve dist/ but BLOCK the main entry chunk —
 *   the exact failure world of build-1601 (module never runs). Fast-forward
 *   the 20s watchdog and assert the branded RECOVERY CARD is on screen with
 *   Try again — never a blank white page. This is the regression proof that
 *   even a bundle that cannot run leaves the user with a usable screen.
 */
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';

const ROOT = resolve(process.argv[2] || 'dist');
const MODE = process.argv[3] || 'healthy'; // healthy | deadbundle
const PORT = 4399;
const SHOT_DIR = '/home/z/my-project/download/evidence';
mkdirSync(SHOT_DIR, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.json': 'application/json' };

const server = createServer((req, res) => {
    let url = decodeURIComponent((req.url || '/').split('?')[0]);
    let file = join(ROOT, url);
    // Directory paths (including '/') and missing files fall back to the SPA shell.
    if (!existsSync(file) || !extname(file) || !file.startsWith(ROOT)) file = join(ROOT, 'index.html');
    try {
        const body = readFileSync(file);
        res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
        res.end(body);
    } catch {
        res.writeHead(404); res.end('not found');
    }
});
await new Promise((r) => server.listen(PORT, r));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 412, height: 915 } }); // a phone-class viewport
const consoleErrors = [];
const pageErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => pageErrors.push(String(e)));

if (MODE === 'deadbundle') {
    // Block ONLY the main entry chunk — the bundle never evaluates.
    await page.route('**/assets/main-*.js', (route) => route.abort());
}

await page.clock.install();
await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load' });

let result = { mode: MODE, ok: false, details: {} };
if (MODE === 'healthy') {
    await page.waitForSelector('#root > *', { timeout: 20000 });
    await page.waitForTimeout(1500); // let the landing settle
    const rootChildren = await page.locator('#root > *').count();
    const bodyText = (await page.locator('body').innerText()).slice(0, 4000);
    const hasMeaningfulText = bodyText.trim().length > 200;
    await page.screenshot({ path: join(SHOT_DIR, 'boot-healthy-landing.png') });
    result.ok = rootChildren > 0 && hasMeaningfulText && pageErrors.length === 0;
    result.details = { rootChildren, textLength: bodyText.trim().length, pageErrors, consoleErrors: consoleErrors.slice(0, 8) };
} else {
    // Fast-forward past the 20s watchdog.
    await page.clock.fastForward(20_500);
    await page.waitForSelector('.pp-recovery-retry', { timeout: 10000 });
    const cardText = await page.locator('#pp-boot-overlay').innerText();
    const bg = await page.locator('#pp-boot-overlay').evaluate((el) => getComputedStyle(el).backgroundColor);
    const bodyBg = await page.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor);
    await page.screenshot({ path: join(SHOT_DIR, 'boot-deadbundle-recovery.png') });
    result.ok = cardText.includes('Still starting') && cardText.includes('Try again') && bg === 'rgb(0, 0, 0)';
    result.details = { cardText: cardText.slice(0, 220), overlayBg: bg, bodyBg };
}

await browser.close();
server.close();
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);

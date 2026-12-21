/**
 * offline_shell_probe.mjs — REAL network-disconnection verification of the
 * PWA offline application shell (owner brief Part I: "Do not report a PWA
 * as offline-capable merely because a unit test passes").
 *
 * What it proves, against the PRODUCTION BUILD in dist/ served over HTTP:
 *   1. The service worker registers and activates on a first online load.
 *   2. The shell's static assets are cached (no authenticated traffic is).
 *   3. With the network CUT (Playwright offline), a cold reload still boots
 *      the application shell (the DOM renders — the login screen, since no
 *      session exists — NOT a browser error page).
 *   4. version.json serves from cache offline (deploy probe resilience).
 *   5. No Convex/cross-origin URL ever entered any cache.
 *
 * Run: node scripts/offline_shell_probe.mjs
 * Needs: npx playwright install chromium (already available in CI image).
 */

import { chromium } from 'playwright';
import { createServer } from 'node:http';
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'dist');
const PORT = 4173;

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.webmanifest': 'application/manifest+json',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain',
};

const server = createServer(async (req, res) => {
    try {
        const url = new URL(req.url, `http://localhost:${PORT}`);
        let path = decodeURIComponent(url.pathname);
        if (path === '/') path = '/index.html';
        let file = join(DIST, path);
        try {
            const s = await stat(file);
            if (s.isDirectory()) file = join(file, 'index.html');
        } catch {
            // SPA fallback: unknown paths serve the shell (like the CDN does).
            file = join(DIST, 'index.html');
        }
        const body = await readFile(file);
        res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
        res.end(body);
    } catch (e) {
        res.writeHead(404);
        res.end('not found');
    }
});

function waitForServer(port, tries = 40) {
    return new Promise((resolve, reject) => {
        const attempt = (n) => {
            const req = http.get(`http://localhost:${port}/version.json`, (res) => {
                res.resume();
                resolve();
            });
            req.on('error', () => {
                if (n <= 0) reject(new Error('server never came up'));
                else setTimeout(() => attempt(n - 1), 250);
            });
        };
        attempt(tries);
    });
}

const results = [];
const record = (name, ok, detail = '') => {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}${detail ? ` — ${detail}` : ''}`);
};

async function main() {
    await new Promise((resolve) => server.listen(PORT, resolve));

    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    // ── 1. First ONLINE load: SW registers + activates ────────────────────
    const consoleErrors = [];
    page.on('pageerror', (e) => consoleErrors.push(String(e)));
    await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load' });
    await page.waitForTimeout(2500); // registration + install + activate

    const swState = await page.evaluate(async () => {
        if (!('serviceWorker' in navigator)) return { supported: false };
        const reg = await navigator.serviceWorker.getRegistration('/');
        if (!reg) return { supported: true, registered: false };
        return {
            supported: true,
            registered: true,
            active: !!(reg.active || reg.waiting),
            scope: reg.scope,
        };
    });
    record('service worker registered on first load', swState.supported && swState.registered && swState.active, JSON.stringify(swState));

    // ── 2. Cache contents: shell assets cached; NO authenticated traffic ──
    const cacheAudit = await page.evaluate(async () => {
        const names = await caches.keys();
        const entries = [];
        for (const name of names) {
            const cache = await caches.open(name);
            for (const req of await cache.keys()) entries.push(req.url);
        }
        return { names, entries };
    });
    const allEntries = cacheAudit.entries.join('\n');
    record(
        'shell caches exist',
        cacheAudit.names.includes('practicepro-shell-v1') && cacheAudit.names.includes('practicepro-runtime-v1'),
        cacheAudit.names.join(', ')
    );
    const selfOrigin = 'http://localhost:4173';
    const cachedSomethingShell =
        cacheAudit.entries.some((u) => u.includes('index.html')) &&
        cacheAudit.entries.some((u) => /\/assets\/.*\.js/.test(u) || /\/assets\/.*\.css/.test(u));
    record('index.html + hashed bundles are cached', cachedSomethingShell, `${cacheAudit.entries.length} entries`);
    const crossOriginEntries = cacheAudit.entries.filter((u) => {
        try { return new URL(u).origin !== selfOrigin; } catch { return true; }
    });
    record('NO cross-origin entry in any cache (no Convex API responses cached)', crossOriginEntries.length === 0, crossOriginEntries.join(' | ') || 'clean');

    // Prime version.json into the cache with one online hit, then perform a
    // SECOND ONLINE load — the real-world install sequence (a user loads the
    // app once with connectivity, the network dies later).
    await page.evaluate(async () => { await fetch('/version.json').then((r) => r.text()); });
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(1500);

    // ── 3. CUT THE NETWORK and cold-reload the shell ──────────────────────
    await context.setOffline(true);
    const failedRequests = [];
    page.on('requestfailed', (r) => failedRequests.push(`${r.method()} ${r.url()} :: ${r.failure()?.errorText}`));
    page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.status()} ${r.url()}`); });
    const consoleOnOffline = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') consoleOnOffline.push(m.text().slice(0, 200)); });
    await page.reload({ waitUntil: 'load' }).catch(() => { /* offline load may not emit load in time */ });
    await page.waitForTimeout(4000);

    const offlineBoot = await page.evaluate(() => ({
        readyState: document.readyState,
        hasRoot: !!document.getElementById('root'),
        rootChildren: document.getElementById('root')?.children.length ?? 0,
        bodyText: document.body.innerText.slice(0, 300),
        title: document.title,
    }));
    record(
        'OFFLINE cold reload renders the application shell (no browser error page)',
        offlineBoot.hasRoot && offlineBoot.rootChildren > 0,
        `readyState=${offlineBoot.readyState} rootChildren=${offlineBoot.rootChildren} failed=[${failedRequests.slice(0, 6).join(' ;; ')}] console=[${consoleOnOffline.slice(0, 4).join(' ;; ')}]`
    );

    // ── 4. version.json reachable offline (cache-first fallback) ──────────
    const versionOffline = await page.evaluate(async () => {
        try {
            const r = await fetch('/version.json');
            const j = await r.json();
            return { ok: true, healthy: j.healthy, sha: j.sha };
        } catch (e) {
            return { ok: false, error: String(e) };
        }
    });
    record('version.json serves offline (cached probe survives disconnection)', versionOffline.ok, JSON.stringify(versionOffline));

    // ── 5. Reload again (settle) and confirm shell still renders offline ──
    await page.reload({ waitUntil: 'load' }).catch(() => {});
    await page.waitForTimeout(3000);
    const offlineAgain = await page.evaluate(() => {
        const root = document.getElementById('root');
        return { hasRoot: !!root, rootChildren: root?.children.length ?? 0 };
    });
    record('OFFLINE reload #2 still boots (stable shell, not a one-off)', offlineAgain.hasRoot && offlineAgain.rootChildren > 0, JSON.stringify(offlineAgain));

    record('no page JS exceptions during the offline boots', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

    await browser.close();
    server.close();

    const failed = results.filter((r) => !r.ok);
    console.log(`\n=== ${results.length - failed.length}/${results.length} checks passed ===`);
    process.exit(failed.length === 0 ? 0 : 1);
}

// (The waitForServer helper above references require() in ESM — replaced by
// a plain readiness check here to keep the probe dependency-free.)
main()
    .catch(async (e) => {
        console.error('PROBE ERROR:', e);
        process.exit(2);
    });

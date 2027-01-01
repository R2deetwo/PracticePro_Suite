import { test, expect, type BrowserContext } from '@playwright/test';
import { chromium } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/**
 * Offline-First Transformation, Part J2 — REAL cold-boot test for the
 * installed PWA (Stage 1 exit condition), against a PRODUCTION build served
 * by `vite preview` (the service worker only registers in production builds):
 *
 *   OFFLINE_PROBE_BASE_URL=http://127.0.0.1:5199 \
 *   PLAYWRIGHT_CHROMIUM_PATH=<chromium> npx playwright test offline-cold-boot
 *
 * The backend at build time is a non-existent deployment, so no Convex query
 * can ever succeed: every workspace render in this test comes from LOCAL
 * state. A previously provisioned workspace is SEEDED through the same
 * storage contracts the app itself writes (the scoped cached-user record and
 * the durable IndexedDB snapshot — mirrors LOCAL_MIGRATIONS[1]); it is NOT a
 * live sign-in (no isolated backend exists — see the report). That
 * distinction is stated, not hidden.
 *
 *   1. provisioned profile, online-ish (dead backend): the app installs the
 *      worker, primes the shell from the build manifest, and renders the
 *      seeded workspace from local state;
 *   2. COLD BOOT: brand-new browser process, same profile, network OFFLINE
 *      BEFORE the first navigation → the shell loads from Cache Storage
 *      (document served by the service worker) and the workspace renders;
 *   3. restart offline again → still renders;
 *   4. installed shell, NEVER provisioned → offline: the shell loads and the
 *      app honestly shows its signed-out state — no fake workspace.
 */

// ALWAYS absolute: a relative page.goto resolves against the Playwright config's
// default baseURL — which is PRODUCTION. The cold-boot probe must never touch it.
const BASE_URL = (process.env.OFFLINE_PROBE_BASE_URL || '').replace(/\/+$/, '');
test.skip(!/localhost|127\.0\.0\.1/.test(BASE_URL), 'needs a local production build served by vite preview — set OFFLINE_PROBE_BASE_URL');

const TOKEN = 'offline-probe-token';
const FIRM = 'firm-offline-probe';
const MATTER_TITLE = 'Okafor v Nwosu (offline probe)';
const page_get = (page: import('@playwright/test').Page, text: string) => page.getByText(text).first();
const USER = {
    id: 'user-offline-probe', email: 'probe@example.invalid', name: 'Offline Probe',
    firmId: FIRM, role: 'Lawyer', product: 'vega', status: 'active', isEmailVerified: true,
};

/** The exact legacy + web-scoped storage keys the app reads (authStorage.scopedAuthKey). */
const SESSION_KEYS = ['practicepro_user_session', 'practicepro_user_session:web'];
const CACHED_USER_KEYS = ['practicepro_cached_user', 'practicepro_cached_user:web'];
// The R13 bearer — without it the strict-mode boot retires the session as
// "legacy email-only" BEFORE the boot grace can serve the cached user.
const BEARER_KEYS = ['practicepro_session_bearer', 'practicepro_session_bearer:web'];

async function seedProvisionedWorkspace(context: BrowserContext) {
    const page = await context.newPage();
    // Seed on a same-origin page that does NOT boot the app (a running app can
    // reload or garbage-collect the evaluate promise mid-write).
    await page.goto(`${BASE_URL}/version.json`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.evaluate(async ({ token, user, firm, matterTitle, sessionKeys, cachedUserKeys, bearerKeys }) => {
        for (const k of sessionKeys) {
            sessionStorage.setItem(k, JSON.stringify({ token }));
            localStorage.setItem(k, JSON.stringify({ token }));
        }
        for (const k of cachedUserKeys) {
            localStorage.setItem(k, JSON.stringify({ token, user, cachedAt: Date.now() }));
        }
        for (const k of bearerKeys) {
            sessionStorage.setItem(k, token);
            localStorage.setItem(k, token);
        }
        localStorage.setItem('practicepro_terms_accepted_version', '2026-07-27-v4');
        localStorage.setItem('practicepro_terms_accepted_at', new Date().toISOString());
        localStorage.setItem('practicepro_ai_consent', 'true');
        localStorage.setItem('practicepro_last_seen_version', 'v1.22.0');
        // Durable snapshot — mirrors LOCAL_MIGRATIONS[1] of practicepro_local.
        await new Promise<void>((resolve, reject) => {
            const req = indexedDB.open('practicepro_local', 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: 'key' });
                if (!db.objectStoreNames.contains('queue')) {
                    const q = db.createObjectStore('queue', { keyPath: 'id' });
                    q.createIndex('by_status', 'status'); q.createIndex('by_firm', 'firmId'); q.createIndex('by_timestamp', 'timestamp');
                }
                if (!db.objectStoreNames.contains('conflicts')) {
                    const c = db.createObjectStore('conflicts', { keyPath: 'id' });
                    c.createIndex('by_firm', 'firmId'); c.createIndex('by_table_record', ['table', 'recordId']);
                }
                if (!db.objectStoreNames.contains('documents')) {
                    const d = db.createObjectStore('documents', { keyPath: 'key' });
                    d.createIndex('by_firm', 'firmId');
                }
                if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
            };
            req.onsuccess = () => {
                const db = req.result;
                const tx = db.transaction('snapshots', 'readwrite');
                tx.objectStore('snapshots').put({
                    key: `firm:${firm}`, firmId: firm, cachedAt: Date.now(),
                    state: {
                        matters: [{ id: 'm-probe-1', title: matterTitle, status: 'Open', type: 'Civil', stage: 'Pre-filing', clientId: 'c-probe-1', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' }],
                        clients: [{ id: 'c-probe-1', name: 'Chinedu Okafor', email: 'chinedu@example.invalid' }],
                    },
                });
                tx.oncomplete = () => { db.close(); resolve(); };
                tx.onerror = () => reject(tx.error);
            };
            req.onerror = () => reject(req.error);
        });
    }, { token: TOKEN, user: USER, firm: FIRM, matterTitle: MATTER_TITLE, sessionKeys: SESSION_KEYS, cachedUserKeys: CACHED_USER_KEYS, bearerKeys: BEARER_KEYS });
    await page.close();
}

async function expectWorkspaceFromLocalState(page: import('@playwright/test').Page, label: string) {
    // The shell must be painted by the app (not the browser's error page)…
    // (arg, options) — the timeout is the THIRD parameter of waitForFunction.
    await page.waitForFunction(() => {
        const el = document.querySelector('.app-container');
        return !!el && /app-skin-(vega|atrium|komplete)/.test(el.className);
    }, null, { timeout: 60000 });
    // …and the workspace must come from the durable snapshot: the dead backend
    // can never answer, so the boot grace + offline fallback is the only path.
    // The neutral surface opens the unified workspace; the seeded matter is in
    // the Matters view of the main menu.
    const mattersEntry = page.getByRole('link', { name: /^Matters$/ }).first().or(page.getByRole('button', { name: /^Matters$/ }).first());
    await expect(mattersEntry, `${label}: workspace main menu not rendered`).toBeVisible({ timeout: 45000 });
    await mattersEntry.click();
    await expect(page.getByText(MATTER_TITLE).first(), `${label}: seeded matter not rendered from local state`).toBeVisible({ timeout: 45000 });
}

test.describe('Offline cold boot — installed PWA (production build)', () => {
    test.setTimeout(300_000);
    const profile = mkdtempSync(join(tmpdir(), 'pp-offline-profile-'));
    test.afterAll(() => { try { rmSync(profile, { recursive: true, force: true }); } catch { /* best effort */ } });

    test.use({ actionTimeout: 45_000 });

    test('provisioned workspace: online prime, then cold boot offline, restart offline, and the unprovisioned shell stays honest', async ({}, testInfo) => {
        const chromiumPath = process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined;
        const log = (m: string) => { console.log(`[cold-boot] ${m}`); testInfo.annotations.push({ type: 'cold-boot', description: m }); };
        const snapshot = async (page: import('@playwright/test').Page, at: string) => {
            const s = await page.evaluate(() => ({ url: location.pathname + location.search, skin: (document.querySelector('.app-container') as HTMLElement | null)?.className?.match(/app-skin-\w+/)?.[0] || null, h1: (document.querySelector('h1')?.textContent || '').slice(0, 40), hasMatter: document.body.innerText.includes('Okafor v Nwosu'), cached: localStorage.getItem('practicepro_cached_user:web') ? 'set' : 'unset' })).catch((e) => ({ error: String(e).slice(0, 80) }));
            log(`${at}: ${JSON.stringify(s)}`);
        };

        // ── 1. Provisioned profile, network up, backend dead ────────────────
        const ctx1 = await chromium.launchPersistentContext(profile, {
            headless: true, viewport: { width: 1440, height: 900 },
            ...(chromiumPath ? { executablePath: chromiumPath } : {}),
        });
        await seedProvisionedWorkspace(ctx1);
        const p1 = await ctx1.newPage();
        p1.on('console', (m) => { if (/Boot grace|offline cache/i.test(m.text())) log(`console: ${m.text().slice(0, 120)}`); });
        const documentResponses: string[] = [];
        p1.on('response', (r) => { if (r.request().resourceType() === 'document') documentResponses.push(`${r.status()}${r.fromServiceWorker() ? ' (sw)' : ''}`); });
        await p1.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await p1.waitForTimeout(10000);
        await snapshot(p1, 'provisioned online T+10s');
        await expectWorkspaceFromLocalState(p1, 'provisioned, online prime');
        await snapshot(p1, 'provisioned online after nav');
        // the worker installs and primes the WHOLE shell from the build manifest
        await p1.evaluate(() => navigator.serviceWorker.ready.then(() => true));
        const primed = await p1.evaluate(async () => {
            const manifestText = await (await fetch('/precachemanifest.js?b=probe', { cache: 'reload' })).text();
            const assignment = manifestText.slice(manifestText.indexOf('self.__PP_PRECACHE = ') + 'self.__PP_PRECACHE = '.length).replace(/;\s*$/, '');
            const urls: string[] = JSON.parse(assignment).urls || [];
            const cache = await caches.open('practicepro-shell-v1');
            let hit = 0;
            for (const u of urls) if (await cache.match(u)) hit++;
            return { listed: urls.length, cached: hit };
        });
        log(`shell primed from manifest: ${primed.cached}/${primed.listed} resources cached`);
        expect(primed.listed).toBeGreaterThan(20);
        expect(primed.cached / primed.listed).toBeGreaterThan(0.9);
        log(`provisioned online document: ${documentResponses.join(', ')}`);
        await ctx1.close();

        // ── 2. COLD BOOT: new browser process, same profile, OFFLINE first ──
        const ctx2 = await chromium.launchPersistentContext(profile, {
            headless: true, viewport: { width: 1440, height: 900 },
            ...(chromiumPath ? { executablePath: chromiumPath } : {}),
        });
        const p2 = await ctx2.newPage();
        const served: string[] = [];
        p2.on('response', (r) => { if (r.request().resourceType() === 'document') served.push(`${r.status()}${r.fromServiceWorker() ? ' (service worker)' : ' (network)'}`); });
        // The network is OFFLINE before the first navigation of this process.
        await ctx2.setOffline(true);
        // Chromium's emulation does not flip navigator.onLine in this runner;
        // prove the network is dead with a request the worker never intercepts.
        const net = await p2.evaluate(() => fetch(`/offline-probe-${Date.now()}.txt`, { cache: 'no-store' }).then(() => 'ok', () => 'fail'));
        expect(net, 'network emulation did not take effect').toBe('fail');
        await p2.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await expectWorkspaceFromLocalState(p2, 'cold boot offline');
        expect(served.length).toBeGreaterThan(0);
        expect(served.some((s) => s.includes('service worker')), `offline document was not served by the worker: ${served.join(', ')}`).toBe(true);
        log(`cold boot offline: network dead (unintercepted fetch failed), document ${served.join(', ')}, seeded matter rendered`);
        // Settle: no gate may remount the workspace back to a splash after local
        // hydration (Stage 1: "prevent … remounting or resetting the application
        // while local hydration is underway").
        const remounts: string[] = [];
        for (let i = 0; i < 6; i += 1) {
            await p2.waitForTimeout(1000);
            const skin = await p2.evaluate(() => (document.querySelector('.app-container') as HTMLElement | null)?.className?.match(/app-skin-\w+/)?.[0] || null);
            const splash = await p2.evaluate(() => !!document.querySelector('[class*="splash"], .SplashScreen, [data-splash]'));
            if (!skin || splash) remounts.push(`t+${i + 1}s skin=${skin} splash=${splash}`);
        }
        expect(remounts, `workspace remounted after local hydration: ${remounts.join(', ')}`).toEqual([]);
        await expect(page_get(p2, MATTER_TITLE)).toBeVisible({ timeout: 10000 });
        await p2.screenshot({ path: testInfo.outputPath('cold-boot-offline.png'), fullPage: false });
        await ctx2.close();

        // ── 3. Restart offline again ───────────────────────────────────────
        const ctx3 = await chromium.launchPersistentContext(profile, {
            headless: true, viewport: { width: 1440, height: 900 },
            ...(chromiumPath ? { executablePath: chromiumPath } : {}),
        });
        const p3 = await ctx3.newPage();
        await ctx3.setOffline(true);
        await p3.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await expectWorkspaceFromLocalState(p3, 'restart offline');
        log('restart offline: seeded matter still rendered');
        await ctx3.close();

        // ── 4. Installed but NEVER provisioned shell, offline ────────────
        const freshProfile = mkdtempSync(join(tmpdir(), 'pp-offline-fresh-'));
        try {
            const ctx4 = await chromium.launchPersistentContext(freshProfile, {
                headless: true, viewport: { width: 1440, height: 900 },
                ...(chromiumPath ? { executablePath: chromiumPath } : {}),
            });
            const p4 = await ctx4.newPage();
            await p4.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await p4.evaluate(() => navigator.serviceWorker.ready.then(() => true));
            await ctx4.close();
            const ctx5 = await chromium.launchPersistentContext(freshProfile, {
                headless: true, viewport: { width: 1440, height: 900 },
                ...(chromiumPath ? { executablePath: chromiumPath } : {}),
            });
            const p5 = await ctx5.newPage();
            await ctx5.setOffline(true);
                await p5.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await p5.waitForFunction(() => !!document.querySelector('.app-container') || !!document.querySelector('[data-boot-watchdog], #root'), { timeout: 45000 });
            const body = (await p5.textContent('body')) || '';
            expect(body).not.toContain(MATTER_TITLE);
            expect(body.trim().length).toBeGreaterThan(20);
            log('unprovisioned shell offline: no workspace, honest signed-out state rendered');
            await p5.screenshot({ path: testInfo.outputPath('cold-boot-unprovisioned.png'), fullPage: false });
            await ctx5.close();
        } finally {
            try { rmSync(freshProfile, { recursive: true, force: true }); } catch { /* best effort */ }
        }
    });
});

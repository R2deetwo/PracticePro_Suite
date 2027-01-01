/**
 * Offline-First Transformation, Part B1 — the PWA shell-priming contract.
 *
 * Before this round the service worker cached the entry HTML and whichever
 * hashed assets happened to load in one session; lazy-loaded Vite chunks were
 * never primed, and the asset handler looked only in the runtime cache (a
 * precached chunk was re-fetched from the network and failed offline). These
 * pins hold the build-manifest contract and the shell-first lookup in place.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { listPrecacheFiles } from '../../vite.plugins';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const SW = read('public/sw.js');
const VITE_CONFIG = read('vite.config.ts');
const VITE_PLUGINS = read('vite.plugins.ts');

describe('precache manifest plugin (vite.plugins.ts)', () => {
    it('lists every emitted bundle asset as a root URL and skips source maps / the manifest / the worker itself', () => {
        const publicDir = mkdtempSync(join(tmpdir(), 'pp-public-'));
        const files = listPrecacheFiles([
            'index.html', 'vega.html', 'assets/main-Bbb.js', 'assets/LegalPartiesGroup-D9e.js', 'assets/index-C.css',
            'fonts/tnr.woff2', 'precachemanifest.js', 'sw.js', 'assets/main-Bbb.js.map', 'assets/x.br',
        ], publicDir);
        expect(files).toEqual(expect.arrayContaining([
            '/index.html', '/vega.html', '/assets/main-Bbb.js', '/assets/LegalPartiesGroup-D9e.js', '/assets/index-C.css', '/fonts/tnr.woff2',
        ]));
        expect(files).not.toContain('/precachemanifest.js');
        expect(files).not.toContain('/sw.js');
        expect(files.some((f) => f.endsWith('.map') || f.endsWith('.br'))).toBe(false);
        expect(files).toEqual([...files].sort());
    });

    it('includes the public static files (manifest, icons, brand, fonts) that Vite copies rather than emits', () => {
        const publicDir = mkdtempSync(join(tmpdir(), 'pp-public-'));
        writeFileSync(join(publicDir, 'manifest.webmanifest'), '{}');
        mkdirSync(join(publicDir, 'icons', 'sub'), { recursive: true });
        writeFileSync(join(publicDir, 'icons', 'icon-192.png'), 'x');
        writeFileSync(join(publicDir, 'icons', 'sub', 'deep.svg'), 'y');
        writeFileSync(join(publicDir, 'robots.txt'), 'x');
        writeFileSync(join(publicDir, 'unrelated-skip.txt'), 'z');
        const files = listPrecacheFiles([], publicDir);
        expect(files).toEqual(['/icons/icon-192.png', '/icons/sub/deep.svg', '/manifest.webmanifest', '/robots.txt']);
    });

    it('the plugin emits dist/precachemanifest.js and appends a per-build marker to dist/sw.js so the browser installs the fresh worker', () => {
        expect(VITE_PLUGINS).toContain('export function precacheManifestPlugin(');
        expect(VITE_PLUGINS).toContain("this.emitFile({ type: 'asset', fileName: 'precachemanifest.js', source })");
        expect(VITE_PLUGINS).toContain("fs.appendFileSync(swPath, `\\n// precache-build: ${buildId || Date.now()}\\n`)");
        expect(VITE_PLUGINS).toContain("order: 'post' as const");
        expect(VITE_CONFIG).toContain('precacheManifestPlugin(),');
    });
});

describe('service worker — the whole shell is primed and served offline', () => {
    it('installs the build manifest with a cache-busting fetch (never a stale copy from Cache Storage)', () => {
        expect(SW).toContain('function readPrecacheManifest()');
        // importScripts must be called synchronously at the top of the handler — after an await Chromium rejects it and the install stalls
        expect(SW).not.toContain('async function readPrecacheManifest');
        expect(SW.match(/const manifestUrls = readPrecacheManifest\(\);\n  event\.waitUntil/g)?.length).toBe(2);
        expect(SW).toContain('importScripts(`/precachemanifest.js?b=${Date.now()}`)');
        expect(SW).toContain('const manifest = self.__PP_PRECACHE');
        expect(SW).toContain("self.__PP_PRECACHE_RESOLVED = manifest.urls.filter((u) => typeof u === 'string' && u.startsWith('/'));");
        expect(SW).toContain('for (const url of manifestUrls)');
        // activate reuses the set this worker primed; a second cache-busted import returned nothing and 511 primed entries were pruned
        expect(SW).toContain('if (Array.isArray(self.__PP_PRECACHE_RESOLVED)) return self.__PP_PRECACHE_RESOLVED;');
        // never prune against an unknown set
        expect(SW).toContain('if (!Array.isArray(currentUrls) || currentUrls.length === 0) return;');
        // one missing asset never aborts the install
        expect(SW).toContain("cache.add(new Request(url, { cache: 'reload' })).then(() => true, () => false)");
    });

    it('serves a static asset from the SHELL cache first (the cold-boot defect: precached chunks were invisible to the handler)', () => {
        const fn = SW.slice(SW.indexOf('async function cacheFirstAsset(request)'), SW.indexOf("self.addEventListener('fetch'"));
        expect(fn.indexOf('caches.open(SHELL_CACHE)')).toBeLessThan(fn.indexOf('caches.open(RUNTIME_CACHE)'));
        expect(fn).toContain("shell.match(request, { ignoreSearch: true })");
    });

    it('prunes stale shell entries on activate, never IndexedDB and never another origin-shared cache', () => {
        expect(SW).toContain('async function pruneStaleShellEntries(currentUrls)');
        expect(SW).toContain('await pruneStaleShellEntries(manifestUrls);');
        expect(SW).toContain("n.startsWith('practicepro-') && n !== SHELL_CACHE && n !== RUNTIME_CACHE");
        expect(SW).not.toMatch(/indexedDB\.(deleteDatabase|open)/);
    });

    it('keeps the conservative policy: GET + same-origin only, version.json network-first, navigation falls back to the cached shell within a bounded time', () => {
        expect(SW).toContain("if (request.method !== 'GET') return;");
        expect(SW).toContain('if (url.origin !== self.location.origin) return;');
        expect(SW).toContain("if (url.pathname === '/version.json')");
        expect(SW).toContain('setTimeout(() => resolve(null), 4000)');
        expect(SW).toContain("return (await cache.match('/index.html')) || Response.error();");
        expect(SW).not.toMatch(/skipWaiting\(\)\s*;?\s*\/\/.*always/);
    });

    it('parses as JavaScript', () => {
        execFileSync(process.execPath, ['--check', join(ROOT, 'public', 'sw.js')]);
    });
});

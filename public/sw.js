/*
 * sw.js — the PracticePro offline application shell (Offline-First round).
 *
 * WHAT THIS IS
 * Before this file existed, an installed PWA was installable but NOT
 * offline-capable: a cold start with no network had no shell to boot from.
 * The Android APK never needed this (the shell is packaged inside the
 * WebView via Capacitor) — registration is skipped there. On the web this
 * makes the installed app start, render and navigate without connectivity
 * after one successful online load.
 *
 * CACHING POLICY (deliberately conservative — this app carries confidential
 * legal, financial and property records):
 *   - ONLY same-origin GET requests for STATIC SHELL assets are cached
 *     (index.html, hashed Vite bundles, icons, brand manifests, fonts).
 *   - Cross-origin requests (Convex API/WebSocket, Paystack, Sentry,
 *     Gemini, anything third-party) are NEVER intercepted and NEVER cached.
 *     No authenticated API response is ever written to a cache.
 *   - version.json is network-first: deploy probes must see the real
 *     deployment, not a cached one.
 *   - Navigations are network-first with a cached-shell fallback: a
 *     deployment update wins whenever the network is there; the cache only
 *     serves when it is not (that is the offline boot path).
 *   - IndexedDB (practicepro_local, practicepro_voice) is untouched by this
 *     worker: pending offline work can never be destroyed by an update or
 *     cache eviction. Cache Storage and IndexedDB are separate stores.
 *
 * UPDATE MODEL
 * A newly downloaded worker WAITS (no skipWaiting, no forced reload): the
 * running page keeps its own hashed assets, and the waiting worker takes
 * control on the next natural reload — pending work is preserved because
 * it never lived in a cache. `message: 'SKIP_WAITING'` is honoured for
 * future explicit update flows.
 */

const SHELL_CACHE = 'practicepro-shell-v1';
const RUNTIME_CACHE = 'practicepro-runtime-v1';

// SHELL PRIMING (Offline-First Transformation, Part B1): the build emits
// dist/precachemanifest.js - EVERY emitted asset (hashed bundles AND
// lazy-loaded chunks, entry HTML, CSS, fonts) plus the public static files -
// and this worker caches all of it at install. Before this, only the HTML
// entry and whatever loaded in one session was cached, so a cold offline
// launch could hit a route whose chunk had never been fetched. The manifest
// is imported with a cache-busting query so a stale copy can never prime an
// old shell; sw.js itself carries a per-build marker (appended by the build)
// so the browser installs the fresh worker on every deployment.
// The minimal set below stays as the fallback for a build without a manifest.
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/version.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
];

// Static asset namespaces eligible for cache-first (same-origin only).
const ASSET_PREFIXES = ['/assets/', '/icons/', '/brand/', '/fonts/', '/vendor/'];

self.addEventListener('install', (event) => {
  // Synchronous, before any await (importScripts rule — see readPrecacheManifest).
  const manifestUrls = readPrecacheManifest();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // Add each precache URL individually — one failure (e.g. a missing
      // icon on an older deployment) must not abort the whole install.
      await Promise.all(
        PRECACHE_URLS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => {
            /* non-fatal: served by runtime caching if present */
          })
        )
      );
      // THE WHOLE SHELL from the build manifest (hashed + lazy chunks included).
      let primed = 0;
      for (const url of manifestUrls) {
        if (await cache.match(url)) { primed++; continue; }
        if (await cache.add(new Request(url, { cache: 'reload' })).then(() => true, () => false)) primed++;
      }
      if (primed) console.log(`[sw] shell primed from build manifest: ${primed} resources`);
      // FIRST-LOAD GAP FIX: on the very first load the hashed Vite bundles
      // are fetched BEFORE this worker controls the page, so the fetch
      // handler never sees them and an immediate offline reload would miss
      // them. Parse the cached index.html and precache every local asset it
      // references — after this, one successful online load is enough to
      // make the next cold start fully offline-capable.
      await precacheShellAssetsFromIndex();
    })()
  );
});

/**
 * The build manifest (vite.plugins precacheManifestPlugin) — loaded fresh
 * (cache-busting query, never from Cache Storage) through importScripts.
 * SYNCHRONOUS ONLY: Chromium rejects importScripts() called after an
 * await inside an event handler ("must be called synchronously"), which
 * stalled the install with nothing primed (seen 2026-12-30). Call this at
 * the top of a handler, before any await, and pass the result down.
 * Empty when the build predates the manifest or the load fails; the
 * index-parsing and runtime strategies then cover the shell.
 */
function readPrecacheManifest() {
  try {
    // Reuse what THIS worker primed at install: a second importScripts of
    // the (cache-busted) manifest at activate returned nothing on 2026-12-30
    // and the prune deleted 511 freshly primed entries as "stale".
    if (Array.isArray(self.__PP_PRECACHE_RESOLVED)) return self.__PP_PRECACHE_RESOLVED;
    importScripts(`/precachemanifest.js?b=${Date.now()}`);
    const manifest = self.__PP_PRECACHE;
    if (!manifest || !Array.isArray(manifest.urls)) return [];
    self.__PP_PRECACHE_RESOLVED = manifest.urls.filter((u) => typeof u === 'string' && u.startsWith('/'));
    return self.__PP_PRECACHE_RESOLVED;
  } catch {
    return Array.isArray(self.__PP_PRECACHE_RESOLVED) ? self.__PP_PRECACHE_RESOLVED : [];
  }
}

/** Drop shell entries that belong to an older build (not in the current
 *  manifest and not the fixed precache set). The runtime cache is trimmed
 *  separately; IndexedDB is never touched here. */
async function pruneStaleShellEntries(currentUrls) {
  // Never prune against an UNKNOWN set: an empty manifest means "we could not
  // read the build", not "everything is stale" (2026-12-30: 511 primed
  // entries were evicted this way).
  if (!Array.isArray(currentUrls) || currentUrls.length === 0) return;
  try {
    const keep = new Set([...currentUrls, ...PRECACHE_URLS, '/index.html', '/']);
    const cache = await caches.open(SHELL_CACHE);
    const keys = await cache.keys();
    const stale = keys.filter((req) => {
      const url = new URL(req.url);
      if (url.origin !== self.location.origin) return false;
      return !keep.has(url.pathname) && !currentUrls.some((u) => u.split('?')[0] === url.pathname);
    });
    await Promise.all(stale.map((req) => cache.delete(req)));
    if (stale.length) console.log(`[sw] pruned ${stale.length} stale shell entries`);
  } catch {
    /* best effort */
  }
}

/** Parse the cached index.html and cache every same-origin static asset it
 *  references (hashed bundles, CSS, icons, fonts). Best-effort by design. */
async function precacheShellAssetsFromIndex() {
  try {
    const cache = await caches.open(SHELL_CACHE);
    const res =
      (await cache.match('/index.html')) ||
      (await cache.match('/')) ||
      (await fetch('/index.html', { cache: 'reload' }));
    if (!res || !res.ok) return;
    const html = await res.text();
    const urls = new Set();
    const attrRe = /(?:src|href)=['"]([^'"]+)['"]/g;
    let m;
    while ((m = attrRe.exec(html))) {
      const raw = m[1];
      if (!raw || raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('#')) continue;
      let url;
      try {
        url = new URL(raw, self.location.origin);
      } catch {
        continue;
      }
      if (url.origin !== self.location.origin) continue;
      if (!isStaticAsset(url) && url.pathname !== '/index.html') continue;
      urls.add(url.pathname + url.search);
    }
    await Promise.all(
      [...urls].map((u) =>
        cache.add(new Request(u, { cache: 'reload' })).catch(() => {
          /* one missing asset must not abort the shell */
        })
      )
    );
  } catch {
    /* best effort — runtime caching still covers later loads */
  }
}

self.addEventListener('activate', (event) => {
  // Synchronous, before any await (importScripts rule — see readPrecacheManifest).
  const manifestUrls = readPrecacheManifest();
  event.waitUntil(
    (async () => {
      // Delete obsolete caches OWNED BY THIS WORKER only (old shell
      // versions — every PracticePro cache name carries the
      // `practicepro-` prefix). Product-scoped PWA round (2026-12-22,
      // Phase 7): the old filter deleted ANY same-origin cache it did not
      // recognise; caches are origin-shared storage, so unrelated caches
      // that happen to live on this origin (a future independent worker,
      // a debugging tool) must never be destroyed by this activate.
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => n.startsWith('practicepro-') && n !== SHELL_CACHE && n !== RUNTIME_CACHE)
          .map((n) => caches.delete(n))
      );
      // Trim the runtime cache so hashed-asset churn cannot grow forever.
      const runtime = await caches.open(RUNTIME_CACHE);
      const keys = await runtime.keys();
      if (keys.length > 300) {
        for (const key of keys.slice(0, keys.length - 300)) {
          await runtime.delete(key);
        }
      }
      // Self-heal: make sure the current shell's assets are all cached
      // (covers workers activated from an older incomplete install).
      await precacheShellAssetsFromIndex();
      // Stale hashed chunks from the previous build no longer exist on the
      // server; evict them so the shell cache cannot grow across deploys.
      await pruneStaleShellEntries(manifestUrls);
      await self.clients.claim();
    })()
  );
});

function isStaticAsset(url) {
  if (url.origin !== self.location.origin) return false;
  return ASSET_PREFIXES.some((p) => url.pathname.startsWith(p));
}

async function networkFirstNavigation(request) {
  try {
    // Race the network with a timeout so dead networks fail FAST into the
    // cached shell instead of hanging the boot for the browser's default
    // fetch timeout.
    const preload = await caches.open(SHELL_CACHE);
    const cached = await preload.match(request, { ignoreSearch: request.mode === 'navigate' }) ||
      await preload.match('/index.html');
    const network = await Promise.race([
      fetch(request),
      new Promise((resolve) => setTimeout(() => resolve(null), 4000)),
    ]);
    if (network && network.ok) {
      const cache = await caches.open(SHELL_CACHE);
      cache.put('/index.html', network.clone()).catch(() => {});
      return network;
    }
    if (cached) return cached;
    return network || Response.error();
  } catch {
    const cache = await caches.open(SHELL_CACHE);
    return (await cache.match('/index.html')) || Response.error();
  }
}

async function cacheFirstAsset(request) {
  // SHELL CACHE FIRST: the build manifest primes hashed assets (including
  // lazy chunks) into the shell cache at install; this handler previously
  // looked only in the runtime cache, so a precached chunk that had never
  // been fetched at runtime was re-fetched from the network — and failed
  // offline despite sitting in Cache Storage (cold-boot defect, 2026-12-30).
  const shell = await caches.open(SHELL_CACHE);
  const primed = await shell.match(request, { ignoreSearch: true });
  if (primed) return primed;
  const cache = await caches.open(RUNTIME_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    return Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  // Never touch non-GET traffic (mutations, uploads, beacons).
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Never touch cross-origin traffic — Convex API/WebSockets, payments,
  // error tracking, AI endpoints all stay exactly as the browser handles
  // them today. No authenticated response is ever cached.
  if (url.origin !== self.location.origin) return;
  // version.json must always be FRESH (deployment probes read it).
  if (url.pathname === '/version.json') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await Promise.race([
            fetch(request),
            new Promise((resolve) => setTimeout(() => resolve(null), 3000)),
          ]);
          if (fresh && fresh.ok) {
            const cache = await caches.open(SHELL_CACHE);
            cache.put(request, fresh.clone()).catch(() => {});
            return fresh;
          }
          const cached = await caches.open(SHELL_CACHE).then((c) => c.match(request));
          return cached || (fresh || Response.error());
        } catch {
          const cached = await caches.open(SHELL_CACHE).then((c) => c.match(request));
          return cached || Response.error();
        }
      })()
    );
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request));
    return;
  }
  if (isStaticAsset(url)) {
    event.respondWith(cacheFirstAsset(request));
    return;
  }
  // Everything else same-origin (API-ish paths, dev files) — untouched.
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

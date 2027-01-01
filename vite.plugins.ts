/**
 * vite.plugins.ts — the build plugins SHARED by the workspace build
 * (vite.config.ts) and the standalone SENTRY build (vite.sentry.config.ts).
 *
 * Extracted verbatim from vite.config.ts when the Sentry standalone
 * application entry was added (2026-12-24): the product's dedicated build
 * must carry the exact same version-manifest contract (the useVersionCheck
 * runtime compares VITE_BUILD_TIMESTAMP against public/version.json) and
 * the same parse-time font preloads as the workspace build — one source of
 * truth, two consumers. The HTML entry names each build passes to the
 * font-preload plugin differ per build.
 */
import type { Plugin } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function gitSha(fallback = '') {
  // CRO AUDIT FIX — read SHA from version.json first (set by prebuild script
  // which uses GITHUB_SHA when available). This ensures the SHA baked into
  // the Vite bundle matches the SHA in version.json that the client fetches
  // at runtime. Previously both used `git rev-parse HEAD` which returned
  // the bot's version-bump commit during CI, causing a SHA mismatch.
  try {
    const versionFile = path.join(__dirname, 'public', 'version.json');
    if (fs.existsSync(versionFile)) {
      const manifest = JSON.parse(fs.readFileSync(versionFile, 'utf8'));
      if (manifest.sha && manifest.sha !== 'unknown') {
        return manifest.sha;
      }
    }
  } catch {}
  // Fallback to git rev-parse HEAD for local dev
  try {
    return execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim()
  } catch {
    // Final fallback: unique per-build timestamp so version check always works.
    // NEVER return 'unknown' — that causes useVersionCheck to skip entirely,
    // meaning users never see the "Refresh to Update" prompt.
    return fallback || `build-${Date.now()}`
  }
}

// BULLETPROOF build timestamp — read from version.json (set by prebuild).
// This is the PRIMARY version identifier used by useVersionCheck. Unlike
// SHA, a timestamp is ALWAYS available (just Date.now() at build time)
// and guaranteed unique per build. Falls back to Date.now() if version.json
// doesn't exist yet.
function buildTimestamp() {
  try {
    const versionFile = path.join(__dirname, 'public', 'version.json');
    if (fs.existsSync(versionFile)) {
      const manifest = JSON.parse(fs.readFileSync(versionFile, 'utf8'));
      if (manifest.buildTimestamp && typeof manifest.buildTimestamp === 'number') {
        return manifest.buildTimestamp;
      }
    }
  } catch {}
  return Date.now()
}

// Vite plugin that generates public/version.json BEFORE the build runs.
// This ensures version.json always exists — whether the build is triggered
// via `npm run build` (which runs prebuild) or `npx vite build` (which
// does NOT run prebuild, e.g. in the GH Actions APK workflow).
export function generateVersionManifest(command: string, env: Record<string, string>) {
  return {
    name: 'generate-version-manifest',
    buildStart() {
      // ── ROUND QA (§3): the Gemini key must NEVER ship in a build bundle.
      //    The define block pins the client-visible values to '' — this
      //    guard makes the failure LOUD if a build machine (or a future CI
      //    change) sets GEMINI_API_KEY/API_KEY, instead of silently baking
      //    a platform key into public JS. Dev mode is exempt (local
      //    experimentation with a personal key stays possible; it never
      //    reaches a deployed bundle).
      if (command === 'build' && (env.GEMINI_API_KEY || env.API_KEY)) {
        throw new Error(
          '[security] GEMINI_API_KEY/API_KEY is set in the build environment. ' +
          'Client bundles must not embed AI keys — unset it (per-firm keys ' +
          'live server-side) or build with --mode development.'
        );
      }
      const publicDir = path.join(__dirname, 'public');
      const versionFile = path.join(publicDir, 'version.json');

      // Don't overwrite if it already exists (prebuild may have created it)
      if (fs.existsSync(versionFile)) {
        console.log('[version] public/version.json already exists — skipping generation');
        return;
      }

      const sha = gitSha();
      const branch = (() => {
        try { return execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf8' }).trim(); }
        catch { return 'unknown'; }
      })();
      const timestamp = new Date().toISOString();
      const isoTimestamp = (() => {
        try { return execSync('git log -1 --format=%cI', { encoding: 'utf8' }).trim(); }
        catch { return timestamp; }
      })();

      // Read version.properties for APK version info
      const versionPropsPath = path.join(__dirname, 'android', 'app', 'version.properties');
      let apkVersion = null;
      let apkVersionCode = null;
      if (fs.existsSync(versionPropsPath)) {
        const props = fs.readFileSync(versionPropsPath, 'utf8');
        const major = parseInt((props.match(/^MAJOR=(\d+)/m) || [])[1] || '1');
        const minor = parseInt((props.match(/^MINOR=(\d+)/m) || [])[1] || '0');
        const patch = parseInt((props.match(/^PATCH=(\d+)/m) || [])[1] || '0');
        apkVersion = `${major}.${minor}.${patch}`;
        apkVersionCode = major * 10000 + minor * 100 + patch;
      }

      const manifest = {
        sha,
        branch,
        builtAt: timestamp,
        commitTime: isoTimestamp,
        status: 'building',
        stableSince: null,
        apkVersion,
        apkVersionCode,
        apkUrl: null,
        apkBuildStatus: 'building',
        apkBuiltAt: timestamp,
      };

      fs.mkdirSync(publicDir, { recursive: true });
      fs.writeFileSync(versionFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
      console.log(`[version] Generated public/version.json  sha=${sha.slice(0, 8)}  branch=${branch}`);
    },
  } satisfies Plugin;
}

// FONT PRELOAD (2026-10-29, R42): the self-hosted @fontsource families load
// with font-display: swap, and browsers only START fetching a font when
// rendered text first needs it — after CSS parse + layout. On first visits
// that gap is visible: the page paints in the fallback face, then "sorts
// itself out" (owner: "the font should already be there, not change
// midway"). The fix is <link rel="preload"> in the entry HTML so the woff2
// fetches start at HTML-PARSE time, typically landing before first paint.
//
// Vite hashes asset URLs, so the links can't be hardcoded — this plugin
// scans the emitted bundle at generateBundle time for the critical
// latin-subset woff2 files (stable @fontsource names) and injects preload
// tags into the entry HTML assets. Build-only; dev serves from memory with
// no swap.
const CRITICAL_FONTS = [
  'figtree-latin-400-normal',
  'figtree-latin-500-normal',
  'figtree-latin-600-normal',
  'figtree-latin-700-normal',
  'space-grotesk-latin-500-normal',
  'space-grotesk-latin-600-normal',
  'space-grotesk-latin-700-normal',
  'fraunces-latin-wght-normal',
  'ibm-plex-mono-latin-400-normal',
  'ibm-plex-mono-latin-500-normal',
];

/** The entry HTML file names each build wants its preloads injected into. */
export function preloadCriticalFonts(entryHtmlNames: string[]) {
  return {
    name: 'preload-critical-fonts',
    apply: 'build' as const,
    generateBundle: {
      // order: 'post' — Vite's own build-html plugin emits the entry HTML in
      // its generateBundle; run after it so the asset (and its final
      // source) is present in the bundle.
      order: 'post' as const,
      handler(_options: any, bundle: any) {
        // R76 (multi-page): the workspace build preloads index.html AND the
        // product pages (vega.html / atrium.html / visitormanagement.html /
        // sentry.html — the standalone Sentry application shell). The
        // Sentry standalone build preloads its single index.html.
        const htmlAssets: any[] = Object.values(bundle).filter(
          (a: any) =>
            a.type === 'asset' &&
            [a.fileName, a.name, ...(a.names || [])].some((n: string) =>
              entryHtmlNames.includes(n)
            )
        );
        if (htmlAssets.length === 0) {
          console.warn('[fonts] no entry html asset found — preloads skipped');
          return;
        }
        const wanted = new Map<string, string>(); // font token -> fileName
        // Asset names may be the ORIGINAL unhashed filename ('figtree-latin-
        // 400-normal.woff2') or the hashed output ('assets/figtree-latin-400-
        // normal-BXy1.woff2') — match both shapes against the tokens.
        const stemOf = (n: string) => {
          const base = n.split('/').pop() || n;
          return base.endsWith('.woff2') ? base.slice(0, -'.woff2'.length) : null;
        };
        for (const asset of Object.values(bundle) as any[]) {
          if (asset.type !== 'asset') continue;
          const names: string[] = [
            ...(asset.names || []),
            ...(asset.name ? [asset.name] : []),
            ...(asset.fileName ? [asset.fileName] : []),
          ];
          for (const n of names) {
            const stem = stemOf(n);
            if (!stem) continue;
            const token = CRITICAL_FONTS.find(
              (t) => stem === t || stem.startsWith(t + '-')
            );
            if (token && !wanted.has(token)) {
              wanted.set(token, asset.fileName);
              break;
            }
          }
        }
        if (wanted.size === 0) return;
        const links = [...wanted.values()]
          .map((f) => `<link rel="preload" href="/${f}" as="font" type="font/woff2" crossorigin>`)
          .join('\n  ');
        for (const htmlAsset of htmlAssets) {
          const src = typeof htmlAsset.source === 'string' ? htmlAsset.source : String(htmlAsset.source);
          htmlAsset.source = src.replace('</head>', `  ${links}\n</head>`);
        }
        console.log(`[fonts] preloaded ${wanted.size} critical woff2 files into ${htmlAssets.length} entry shell(s)`);
      },
    },
  } satisfies Plugin;
}

// DEV-ONLY CSP LOOSENING (2026-09-23 audit finding): `npx convex dev` runs a
// LOCAL backend at http://127.0.0.1:3210, but index.html's CSP meta only
// allows https://*.convex.cloud — every fetch/WebSocket from the dev server
// to a local backend was silently blocked (mutations hang until the client
// reports "Connection timed out. Please check your internet."). This plugin
// rewrites the CSP meta ONLY when `vite` serves (apply: 'serve'); production
// builds keep the strict CSP byte-for-byte. Extra hosts (e.g. a LAN IP when
// the browser runs on another machine) can be supplied via
// VITE_DEV_CSP_EXTRA_HOSTS=host1,host2 in the environment.
export function loosenCspForLocalConvex(extraHosts: string[] = []) {
  const localHosts = [
    'http://127.0.0.1:3210', 'ws://127.0.0.1:3210',
    'http://localhost:3210', 'ws://localhost:3210',
    'http://[::1]:3210', 'ws://[::1]:3210',
    ...extraHosts.filter(Boolean).flatMap((h) => [`http://${h}:3210`, `ws://${h}:3210`]),
  ].join(' ');
  return {
    name: 'loosen-csp-for-local-convex',
    apply: 'serve' as const,
    transformIndexHtml(html: string) {
      return html.replace(
        /(connect-src\s+[^;]+);/,
        `$1 ${localHosts};`
      );
    },
  } satisfies Plugin;
}

// Re-exports for the two build configs (the define block needs both).
export { buildTimestamp };

// ─── Offline shell priming (Offline-First Transformation, Part B1) ──────────
//
// WHY: the service worker cached the entry HTML and whichever hashed assets
// happened to load in one session. Vite's content-hashed names and
// LAZY-LOADED chunks are unknown when sw.js is hand-written, so a cold
// offline launch could hit a route whose chunk had never been fetched. This
// plugin emits dist/precachemanifest.js — EVERY asset the build produced plus
// the public/ static files — so the worker can prime the whole shell at
// install time; and it appends a per-build marker to dist/sw.js so the
// browser installs the fresh worker (and re-precaches) on every deployment.
// Without the marker the worker bytes never change and no update fires.
const PRECACHE_PUBLIC_FILES = [
  'manifest.webmanifest', 'robots.txt', 'favicon.ico', 'favicon.svg',
];
const PRECACHE_PUBLIC_DIRS = ['icons', 'brand', 'fonts', 'vendor'];

export function listPrecacheFiles(bundleFileNames: string[], publicDir: string): string[] {
  const urls = new Set<string>();
  for (const name of bundleFileNames) {
    if (name === 'precachemanifest.js' || name === 'sw.js') continue;
    if (name.endsWith('.map') || name.endsWith('.br') || name.endsWith('.gz')) continue;
    urls.add('/' + name.split(path.sep).join('/'));
  }
  const publicUrl = (rel: string) => '/' + rel.split(path.sep).join('/');
  for (const file of PRECACHE_PUBLIC_FILES) {
    if (fs.existsSync(path.join(publicDir, file))) urls.add(publicUrl(file));
  }
  for (const dir of PRECACHE_PUBLIC_DIRS) {
    const abs = path.join(publicDir, dir);
    if (!fs.existsSync(abs)) continue;
    const walk = (rel: string) => {
      for (const entry of fs.readdirSync(path.join(publicDir, rel))) {
        const childRel = path.join(rel, entry);
        if (fs.statSync(path.join(publicDir, childRel)).isDirectory()) walk(childRel);
        else urls.add(publicUrl(childRel));
      }
    };
    walk(dir);
  }
  return [...urls].sort();
}

export function precacheManifestPlugin(publicDir = path.join(__dirname, 'public')) {
  let outDir = 'dist';
  let buildId = '';
  let outDirResolver: (dir: string) => void = () => {};
  const outDirSeen = new Promise<string>((resolve) => { outDirResolver = resolve; });
  return {
    name: 'precache-manifest',
    apply: 'build' as const,
    configResolved(config: any) {
      outDir = config.build?.outDir || 'dist';
      outDirResolver(outDir);
    },
    generateBundle: {
      order: 'post' as const,
      handler(this: any, _options: any, bundle: any) {
        const urls = listPrecacheFiles(Object.keys(bundle), publicDir);
        buildId = `${gitSha('local')}-${Date.now()}`;
        const source =
          `/* Generated by vite.plugins precacheManifestPlugin — every build asset + public static file. */\n` +
          `self.__PP_PRECACHE = ${JSON.stringify({ build: buildId, urls })};\n`;
        this.emitFile({ type: 'asset', fileName: 'precachemanifest.js', source });
        console.log(`[precache] manifest: ${urls.length} resources (build ${buildId.slice(0, 24)})`);
      },
    },
    closeBundle: {
      order: 'post' as const,
      async handler() {
        const dir = await outDirSeen;
        const swPath = path.join(__dirname, dir, 'sw.js');
        if (!fs.existsSync(swPath)) return;
        // Per-build marker: the worker bytes must change for the browser to
        // install the new worker and prime the new shell.
        fs.appendFileSync(swPath, `\n// precache-build: ${buildId || Date.now()}\n`);
      },
    },
  } satisfies Plugin;
}

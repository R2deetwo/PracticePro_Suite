
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { fileURLToPath } from 'url'
import { execSync } from 'child_process'
import fs from 'fs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

function gitSha(fallback = '') {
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
function generateVersionManifest(command: string, env: Record<string, string>) {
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
  };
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
function loosenCspForLocalConvex(extraHosts: string[] = []) {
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
  };
}

// CACHE-BUST NOTE (2026-08-31): CSS asset URLs are rotated per deploy by
// scripts/bust-css-cache.cjs (run by `npm run build` AFTER vite build), NOT
// by a vite plugin — Vite's internal html/asset post-processing re-derives
// emitted filenames, so in-bundle renames do not survive. See the script for
// the full rationale (edge-cache poisoning of stable CSS URLs).

// FONT PRELOAD (2026-10-29, R42): the self-hosted @fontsource families load
// with font-display: swap, and browsers only START fetching a font when
// rendered text first needs it — after CSS parse + layout. On first visits
// that gap is visible: the page paints in the fallback face, then "sorts
// itself out" (owner: "the font should already be there, not change
// midway"). The fix is <link rel="preload"> in index.html so the woff2
// fetches start at HTML-PARSE time, typically landing before first paint.
//
// Vite hashes asset URLs, so the links can't be hardcoded — this plugin
// scans the emitted bundle at generateBundle time for the critical
// latin-subset woff2 files (stable @fontsource names) and injects preload
// tags into index.html. Build-only; dev serves from memory with no swap.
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
function preloadCriticalFonts() {
  return {
    name: 'preload-critical-fonts',
    apply: 'build' as const,
    generateBundle: {
      // order: 'post' — Vite's own build-html plugin emits index.html in
      // its generateBundle; run after it so the asset (and its final
      // source) is present in the bundle.
      order: 'post' as const,
      handler(_options: any, bundle: any) {
      // R76 (multi-page): the entry shells are index.html AND the product
      // pages (vega.html / atrium.html) — every entry gets the preloads.
      const htmlAssets: any[] = Object.values(bundle).filter(
        (a: any) =>
          a.type === 'asset' &&
          [a.fileName, a.name, ...(a.names || [])].some((n: string) =>
            n === 'index.html' || n === 'vega.html' || n === 'atrium.html'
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
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, __dirname, '');

  return {
    plugins: [
      react(),
      generateVersionManifest(command, env),
      // R42: parse-time preloads for the above-fold brand fonts (kills the
      // first-visit font swap on /, /vega and /atrium).
      preloadCriticalFonts(),
      // Dev server only (apply: 'serve') — loosens CSP so `npx convex dev`'s
      // local backend is reachable. Production builds are unaffected.
      loosenCspForLocalConvex(
        (env.VITE_DEV_CSP_EXTRA_HOSTS || '').split(',').map((h: string) => h.trim()).filter(Boolean)
      ),
    ],
    server: {
      port: 5000,
      host: true,
      allowedHosts: true,
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    build: {
      outDir: 'dist',
      // Disable sourcemaps in production to reduce build memory.
      // Sourcemaps require Vite to keep the entire AST in memory,
      // which causes OOM (Out of Memory) crashes on Vercel's 1GB limit.
      sourcemap: mode !== 'production',
      rollupOptions: {
        // R76 (2026-11-24, WhatsApp share audit): MULTI-PAGE — the product
        // shells (vega.html / atrium.html, generated by
        // scripts/generate-product-pages.cjs) are separate entries so a
        // crawler reading /vega or /atrium sees route-correct og: tags
        // WITHOUT executing the SPA. Vercel.json maps /vega → /vega.html
        // and /atrium → /atrium.html ahead of the SPA catch-all; the
        // shells are head-only variants — the SAME /src/main.tsx entry
        // boots the same app on every route.
        input: {
          main: path.resolve(__dirname, 'index.html'),
          vega: path.resolve(__dirname, 'vega.html'),
          atrium: path.resolve(__dirname, 'atrium.html'),
          // PHASE 4/5 (2026-12-20): the Sentry shell must be BUILT, not just
          // rewritten to. vercel.json maps /visitormanagement →
          // /visitormanagement.html, but without this input no such file ever
          // reached dist/ — the route only resolved through the SPA
          // catch-all, so the Sentry <title>/OG tags the shell carries were
          // never served to a crawler.
          sentry: path.resolve(__dirname, 'visitormanagement.html'),
        },
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              // ── V7 (react/jsx-runtime dedup) ─────────────────────────────
              // ALL React runtime packages must resolve to ONE chunk. The old
              // rule matched only 'react-dom'/'react-router', so bare `react`
              // — including react/jsx-runtime, which every compiled module
              // imports — had no owner. Rollup then duplicated React
              // internals (jsx-runtime, react.element/fragment symbols)
              // into vendor-react AND vendor-animation (framer-motion) AND
              // dnd.esm (@hello-pangea/dnd): three shipped copies of the
              // React runtime. The path-anchored regex (…)(/|$) claims react,
              // react-dom, react-router(-dom) and their runtime deps
              // (scheduler, use-sync-external-store) WITHOUT matching
              // react-prefixed packages like framer's react-remove-scroll.
              if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|use-sync-external-store)(\/|$)/.test(id)) {
                return 'vendor-react';
              }
              if (id.includes('@tiptap') || id.includes('prosemirror')) {
                return 'vendor-editor';
              }
              if (id.includes('convex')) {
                return 'vendor-convex';
              }
              if (id.includes('lucide-react')) {
                return 'vendor-icons';
              }
              if (id.includes('html2canvas') || id.includes('pdfjs') || id.includes('jspdf')) {
                return 'vendor-pdf';
              }
              if (id.includes('date-fns') || id.includes('dayjs') || id.includes('moment')) {
                return 'vendor-dates';
              }
              if (id.includes('@google') || id.includes('openai') || id.includes('anthropic')) {
                return 'vendor-ai';
              }
              // V7: the framer-motion manual chunk is RETIRED. Its only
              // importers are lazy view chunks (StatCard consumers, motion
              // pages); with React claimed above, automatic chunking keeps
              // framer-motion in a lazy shared chunk. The old manual chunk
              // forced a facade import into the eager entry, which
              // modulepreloaded ~123 kB of animation runtime (and a
              // duplicated React copy) for every first-time visitor.
            }

            // ── SHARED LEAF CHUNK ──────────────────────────────────────────
            // src/types.ts (the home of ALL 18 app enums) and src/constants.ts
            // must live in their own chunk. Without this rule, Rollup merged
            // types.ts into module-atrium while module-settings imported it,
            // creating a cyclic chunk pair (settings ↔ atrium). module-settings'
            // top-level constants (AUTOMATION_RECIPES priority, specialty
            // arrays, Object.values over enums) then executed while the atrium
            // chunk was still mid-evaluation and the enum bindings were
            // undefined:
            //   TypeError: Cannot read properties of undefined (reading 'High')
            //   → the entire module graph died → white screen for all visitors.
            // A dedicated leaf chunk is a dependency of BOTH module chunks, so
            // it is always fully evaluated first — enums are always ready.
            if (
              id.endsWith('/src/types.ts') ||
              id.endsWith('/src/constants.ts')
            ) {
              return 'module-shared';
            }

            // ── R73 (the silk pass) ─────────────────────────────────────
            // Vite's preload helper (\0vite/preload-helper.js — the
            // __vitePreload used by every dynamic import) must NEVER land
            // inside a lazy vendor chunk: the entry statically imports the
            // helper, and when Rollup placed it in vendor-pdf the entry
            // eagerly pulled the whole ~1MB PDF stack just for a 2KB
            // function. module-shared is always eager (the entry needs it),
            // so the helper lives there.
            if (id.includes('vite/preload-helper')) {
              return 'module-shared';
            }

            // ── R73 (the silk pass): the per-view manual chunks are RETIRED ──
            // module-research / module-atrium / module-documents /
            // module-settings existed to group those views into named
            // chunks, but the views are now DYNAMIC imports (App.tsx R73) —
            // Rollup's automatic chunking gives each its own chunk with
            // exactly its exclusive deps, and shared core (contexts, hooks,
            // utils) stays in the shared graph instead of being hoisted
            // INTO the manual chunks. That hoisting was the eager-load
            // killer: the entry statically needed the shared core, the
            // core landed inside module-settings (for example), so the
            // entry statically imported module-settings — and every
            // marketing visitor downloaded the settings/documents/atrium/
            // research/editor/pdf stacks (~4.3MB of JS) before a single
            // word of landing copy could paint. module-shared stays: the
            // types/constants leaf chunk fixes the cyclic-eval enum bug
            // (see its note above) and is legitimately needed by the entry.
          }
        }
      }
    },
    define: {
      // ── ROUND QA (§3 sensitive-information exposure): the GEMINI key
      //    channel is CLOSED at build time. The per-firm AI keys live
      //    server-side (fetched at login via getUserApiKey into memory —
      //    aiUtils.getGeminiApiKey); nothing legitimately needs a baked-in
      //    key. If a build machine ever has GEMINI_API_KEY/API_KEY in its
      //    environment, the guard in generateVersionManifest() fails the
      //    build instead of silently shipping the key to every browser.
      'process.env': {
        API_KEY: '',
        VITE_CONVEX_URL: env.VITE_CONVEX_URL || '',
        NODE_ENV: JSON.stringify(mode),
      },
      'process.env.API_KEY': JSON.stringify(''),
      'process.env.VITE_CONVEX_URL': JSON.stringify(env.VITE_CONVEX_URL || ''),
      'import.meta.env.VITE_GEMINI_API_KEY': JSON.stringify(''),
      // Bake the build SHA into the bundle so the client can compare it
      // against /version.json at runtime to detect new deploys.
      'import.meta.env.VITE_BUILD_SHA': JSON.stringify(gitSha()),
      // BULLETPROOF: Bake the build timestamp into the bundle. This is the
      // PRIMARY version identifier — always available, always unique per build.
      // The useVersionCheck hook compares this against version.json's buildTimestamp.
      'import.meta.env.VITE_BUILD_TIMESTAMP': JSON.stringify(buildTimestamp()),
    }
  }
})

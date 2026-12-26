/**
 * vite.sentry.config.ts — THE DEDICATED SENTRY PRODUCT BUILD
 * (owner brief §6: "Complete the architecture required for a dedicated
 * SENTRY deployment")
 * ═══════════════════════════════════════════════════════════════════════
 *
 * `npm run build:sentry` builds the standalone Sentry application as a
 * SELF-CONTAINED deployment artifact:
 *
 *   • ONE entry: sentry.html (the product's own HTML shell — gatehouse
 *     dark #0B1220 head, Sentry favicons/manifest/OG) mapped to the input
 *     key 'index', so the built dist/index.html IS the Sentry application.
 *     On a dedicated Sentry Vercel project the SPA catch-all (the shared
 *     vercel.json already rewrites /(.*) → /index.html) serves the Sentry
 *     app for every route — no per-project vercel.json is needed. The
 *     workspace bundle is NOT part of this output: no index/vega/atrium/
 *     visitormanagement entries are built, so a Sentry deployment
 *     literally ships without the workspace application.
 *
 *   • VITE_SENTRY_STANDALONE is baked to '1' at build time (define block):
 *     the standalone build KNOWS it is the product deployment (the sign-in
 *     screen hides the shared-deployment marketing link, and the flag
 *     documents the build mode for the existing helper contract).
 *
 *   • VITE_CONVEX_URL flows through the environment exactly like the
 *     workspace build (convexUrlFromEnv fails loudly when missing — no
 *     fallback ever). A dedicated deployment points at the SAME production
 *     Convex backend (grand-starfish-982) unless the owner provisions a
 *     dedicated one; organisation isolation is enforced server-side, so
 *     sharing the backend is safe by construction.
 *
 *   • The shared plugins (version manifest, font preloads, build-time AI
 *     key guard) come from vite.plugins.ts — the standalone build carries
 *     the identical version.json / VITE_BUILD_TIMESTAMP contract, so the
 *     runtime version check works unchanged.
 *
 * The shared workspace build (`npm run build`) is UNTOUCHED by this config.
 */
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { fileURLToPath } from 'url'
import fs from 'fs'

import {
  generateVersionManifest,
  preloadCriticalFonts,
  gitSha,
  buildTimestamp,
} from './vite.plugins'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Vite names emitted HTML by its SOURCE file name (sentry.html), whatever
// the rollup input key is. The dedicated deployment's root document is
// index.html (the shared vercel.json catch-all rewrites /(.*) → /index.html),
// so this plugin copies the built product shell to dist/index.html at the
// end of the build — the two files are byte-identical (same hashed asset
// links). The workspace build never runs this config.
function emitIndexCopy() {
  return {
    name: 'sentry-emit-index-copy',
    apply: 'build' as const,
    closeBundle() {
      const src = path.join(__dirname, 'dist', 'sentry.html');
      const dst = path.join(__dirname, 'dist', 'index.html');
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, dst);
        console.log('[sentry] dist/index.html emitted — the dedicated deployment root IS the Sentry application');
      } else {
        throw new Error('[sentry] dist/sentry.html missing after build — the product shell did not emit');
      }
    },
  } satisfies Plugin;
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, __dirname, '')

  return {
    plugins: [
      react(),
      generateVersionManifest(command, env),
      // The single entry shell gets the same parse-time font preloads.
      preloadCriticalFonts(['sentry.html', 'index.html']),
      emitIndexCopy(),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: mode !== 'production',
      rollupOptions: {
        input: {
          // The KEY is the emitted path: sentry.html builds as
          // dist/index.html — the dedicated deployment's application root.
          index: path.resolve(__dirname, 'sentry.html'),
        },
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|use-sync-external-store)(\/|$)/.test(id)) {
                return 'vendor-react';
              }
              if (id.includes('convex')) {
                return 'vendor-convex';
              }
              if (id.includes('lucide-react')) {
                return 'vendor-icons';
              }
            }
            if (id.endsWith('/src/types.ts') || id.endsWith('/src/constants.ts')) {
              return 'module-shared';
            }
            if (id.includes('vite/preload-helper')) {
              return 'module-shared';
            }
          },
        },
      },
    },
    define: {
      'process.env': {
        API_KEY: '',
        VITE_CONVEX_URL: env.VITE_CONVEX_URL || '',
        NODE_ENV: JSON.stringify(mode),
      },
      'process.env.API_KEY': JSON.stringify(''),
      'process.env.VITE_CONVEX_URL': JSON.stringify(env.VITE_CONVEX_URL || ''),
      'import.meta.env.VITE_GEMINI_API_KEY': JSON.stringify(''),
      'import.meta.env.VITE_BUILD_SHA': JSON.stringify(gitSha()),
      'import.meta.env.VITE_BUILD_TIMESTAMP': JSON.stringify(buildTimestamp()),
      // THE BUILD MODE MARKER: the standalone build IS the product
      // deployment (baked, not ambient — a dedicated deployment must never
      // depend on a build machine's env).
      'import.meta.env.VITE_SENTRY_STANDALONE': JSON.stringify('1'),
    },
  }
})

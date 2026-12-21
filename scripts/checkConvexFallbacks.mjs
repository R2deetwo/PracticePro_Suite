#!/usr/bin/env node
/**
 * checkConvexFallbacks.mjs — regression guard (2026-12-21 resource round).
 *
 * Fails the build if a silent Convex deployment fallback returns anywhere in
 * the application source or build config:
 *   1. the historical hardcoded production deployment (gregarious-malamute-537)
 *      appearing in src/, vite configs or index.html (docs/worklog/android
 *      mentions are out of scope — they document history or native config);
 *   2. any `... || 'https://<deployment>.convex.cloud'` pattern — a missing
 *      env var must THROW (src/utils/convexEnv.ts), never default.
 *
 * Wired into `npm run lint`. When a new consumer needs the Convex URL,
 * import convexUrlFromEnv from src/utils/convexEnv.ts — do not read
 * import.meta.env.VITE_CONVEX_URL directly.
 */
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, extname } from 'node:path';

const ROOTS = ['src', 'vite.config.ts', 'vite.admin.config.ts', 'index.html'];
const EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.html']);
const SKIP_DIRS = new Set(['node_modules', 'dist', '_generated', '.git']);
// The vite configs are the build-time INJECTION POINT — they legitimately
// read the raw env value to define it into the bundle. Consumers must use
// convexUrlFromEnv(); the injector passes the value through unchanged.
const DEFINE_CONFIGS = new Set(['vite.config.ts', 'vite.admin.config.ts']);

const HARDCODED_PROD = /gregarious-malamute-537/;
const FALLBACK_PATTERN = /\|\|\s*['"`]https:\/\/[a-z0-9][a-z0-9-]*\.convex\.cloud['"`]/;
const DIRECT_ENV_READ = /import\.meta\.env\.VITE_CONVEX_URL/;

const violations = [];

function* walk(dir) {
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
            if (SKIP_DIRS.has(entry)) continue;
            yield* walk(full);
        } else {
            yield full;
        }
    }
}

const files = [];
for (const root of ROOTS) {
    let st; try { st = statSync(root); } catch { continue; }
    if (st.isDirectory()) files.push(...walk(root));
    else files.push(root);
}

for (const file of files) {
    if (!EXTENSIONS.has(extname(file))) continue;
    let src; try { src = readFileSync(file, 'utf8'); } catch { continue; }
    const lines = src.split('\n');
    lines.forEach((line, i) => {
        const n = `${file}:${i + 1}`;
        if (HARDCODED_PROD.test(line)) violations.push(`${n} — hardcoded production deployment name`);
        else if (FALLBACK_PATTERN.test(line)) violations.push(`${n} — silent deployment fallback (|| 'https://….convex.cloud')`);
        else if (!DEFINE_CONFIGS.has(file) && DIRECT_ENV_READ.test(line) && !file.includes('convexEnv')) violations.push(`${n} — direct import.meta.env.VITE_CONVEX_URL read (use convexUrlFromEnv)`);
    });
}

if (violations.length) {
    console.error(`\n✗ checkConvexFallbacks: ${violations.length} violation(s)\n`);
    for (const v of violations) console.error(`  ${v}`);
    console.error('\nThe Convex deployment URL must come from convexUrlFromEnv() (src/utils/convexEnv.ts).');
    console.error('A missing VITE_CONVEX_URL must fail loudly — never fall back to a hardcoded deployment.');
    process.exit(1);
}

console.log('✓ checkConvexFallbacks: no silent Convex deployment fallbacks.');

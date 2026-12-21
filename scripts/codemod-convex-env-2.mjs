#!/usr/bin/env node
/**
 * codemod-convex-env-2.mjs — the remaining six src files + vite.admin.config.ts
 * (one-off, 2026-12-21 resource round). Same contract as codemod-convex-env.mjs.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const DOMAIN = "['\"]https://gregarious-malamute-537\\.convex\\.cloud['\"]";
// Any fallback expression → convexUrlFromEnv()
const EXPR_RE = new RegExp(
    `(\\(import\\.meta\\.env\\.VITE_CONVEX_URL as string\\)\\s*\\|\\|\\s*${DOMAIN}` +
    `|\\(\\(import\\.meta as any\\)\\.env\\?\\.VITE_CONVEX_URL\\s*\\|\\|\\s*${DOMAIN}` +
    `|import\\.meta\\.env\\.VITE_CONVEX_URL\\s*\\|\\|\\s*${DOMAIN}` +
    `|\\(import\\.meta as any\\)\\.env\\?\\.VITE_CONVEX_URL\\s*\\|\\|\\s*${DOMAIN})`,
    'g',
);

const JOBS = [
    ['src/components/aloa/AloaChat.tsx', '../../utils/convexEnv'],
    ['src/components/App.tsx', '../utils/convexEnv'],
    ['src/contexts/AuthContext.tsx', '../utils/convexEnv'],
    ['src/hooks/useResearch.ts', '../utils/convexEnv'],
    ['src/utils/usageTelemetry.ts', './convexEnv'],
    ['src/utils/convexUpload.ts', './convexEnv'],
    ['vite.admin.config.ts', null], // passthrough: remove fallback, no import needed
];

for (const [path, specifier] of JOBS) {
    let src = readFileSync(path, 'utf8');
    const domainRe = new RegExp(DOMAIN, 'g');
    if (!domainRe.test(src)) { console.log(`skip (no fallback): ${path}`); continue; }

    if (specifier === null) {
        // vite.admin.config.ts — pass the env value through UNCHANGED; the
        // admin bundle's resolveConvexUrl throws an actionable error when
        // the value is missing (no silent prod fallback anywhere).
        src = src.replace(new RegExp(`env\\.VITE_CONVEX_URL\\s*\\|\\|\\s*${DOMAIN}`, 'g'), 'env.VITE_CONVEX_URL');
        writeFileSync(path, src);
        console.log(`patched (passthrough): ${path}`);
        continue;
    }

    src = src.replace(EXPR_RE, 'convexUrlFromEnv()');
    if (new RegExp(DOMAIN).test(src)) {
        console.error(`MANUAL FIX NEEDED: ${path}`);
        process.exitCode = 1;
        continue;
    }

    const importLine = `import { convexUrlFromEnv } from '${specifier}';`;
    if (!src.includes('convexUrlFromEnv')) { /* replaced above, so always present */ }
    if (!src.includes(importLine)) {
        const lastImport = src.lastIndexOf('\nimport ');
        if (lastImport !== -1) {
            const end = src.indexOf('\n', lastImport + 1) + 1;
            src = src.slice(0, end) + importLine + '\n' + src.slice(end);
        } else {
            // No imports at all — insert after the first comment block.
            const anchor = src.indexOf('*/\n');
            if (anchor === -1) { console.error(`NO ANCHOR: ${path}`); process.exitCode = 1; continue; }
            const at = anchor + 3;
            src = src.slice(0, at) + '\n' + importLine + '\n' + src.slice(at);
        }
    }
    writeFileSync(path, src);
    console.log(`patched: ${path}`);
}
console.log('done.');

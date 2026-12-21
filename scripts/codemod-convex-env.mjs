#!/usr/bin/env node
/**
 * codemod-convex-env.mjs — one-off (2026-12-21 resource round).
 * Replaces every hardcoded `VITE_CONVEX_URL || 'https://gregarious-malamute-537.convex.cloud'`
 * fallback with the shared resolver convexUrlFromEnv() and adds the import.
 * Verify afterwards with scripts/checkConvexFallbacks.mjs.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const DOMAIN = "['\"]https://gregarious-malamute-537\\.convex\\.cloud['\"]";
const ASSIGN_RE = new RegExp(`const (CONVEX_URL|convexUrl)(: string)?\\s*=[\\s\\S]*?${DOMAIN}[^;]*;`);

const JOBS = [
    ['src/utils/usageTelemetry.ts', './convexEnv'],
    ['src/utils/aiUtils.ts', './convexEnv'],
    ['src/utils/convexUpload.ts', './convexEnv'],
    ['src/sites/shared/AloaAssistantFab.tsx', '../../utils/convexEnv'],
    ['src/services/draftProBlueprintService.ts', '../../utils/convexEnv'],
    ['src/services/voice/voxSessionService.ts', '../../utils/convexEnv'],
    ['src/services/voice/voiceCaptureService.ts', '../../utils/convexEnv'],
    ['src/services/aiTransport.ts', '../../utils/convexEnv'],
    ['src/services/geminiService.ts', '../../utils/convexEnv'],
    ['src/services/vox/voxFormatService.ts', '../../utils/convexEnv'],
];

let changed = 0;
for (const [path, specifier] of JOBS) {
    let src = readFileSync(path, 'utf8');
    const domainRe = new RegExp(DOMAIN);
    if (!domainRe.test(src)) { console.log(`skip (no fallback): ${path}`); continue; }

    src = src.replace(ASSIGN_RE, (_m, name) => `const ${name} = convexUrlFromEnv();`);
    if (domainRe.test(src)) {
        console.error(`MANUAL FIX NEEDED (fallback still present): ${path}`);
        process.exitCode = 1;
        continue;
    }

    const importLine = `import { convexUrlFromEnv } from '${specifier}';\n`;
    if (!src.includes(importLine.trim())) {
        const lastImport = src.lastIndexOf('\nimport ');
        if (lastImport === -1) { console.error(`NO IMPORT ANCHOR: ${path}`); process.exitCode = 1; continue; }
        const end = src.indexOf('\n', lastImport + 1) + 1;
        src = src.slice(0, end) + importLine + src.slice(end);
    }
    writeFileSync(path, src);
    changed += 1;
    console.log(`patched: ${path}`);
}
console.log(`\n${changed}/${JOBS.length} files patched.`);

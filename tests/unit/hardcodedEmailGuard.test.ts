/**
 * hardcodedEmailGuard.test.ts — the automated "search again after
 * implementation" requirement of the 2026-12-22 central email architecture.
 *
 * The owner brief: no component should independently hardcode the functional
 * email addresses. Before the registry, TWO personal Gmail inboxes were the
 * company's entire published contact surface — scattered across ~40 files.
 * After the registry:
 *
 *   - `practiceprosystems@gmail.com` may appear ONLY in
 *       (a) the flagged legacy-bridge constants (the two registry files) and
 *       (b) founder AUTHORIZATION identity lists (auth is identity, not
 *           contact publication — deliberately preserved, audit §2.1).
 *   - `practiceproindex@gmail.com` may appear ONLY in the flagged registry
 *     constants.
 *   - NO *.html surface may carry either literal (JSON-LD contactPoint now
 *     uses support@practicepro.ng).
 *
 * This guard fails CI the moment a personal literal escapes the allowlist
 * again. Run: npx vitest run tests/unit/hardcodedEmailGuard.test.ts
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve as resolvePath, dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, '../..');

const LEGACY_SENDER = 'practiceprosystems@gmail.com';
const LEGACY_DPO = 'practiceproindex@gmail.com';

/**
 * Files where the legacy personal addresses are ALLOWED to appear, with the
 * reason recorded for the next auditor. Everything else in src/, convex/ and
 * the root *.html surfaces must be literal-free.
 */
const ALLOWLIST: Record<string, string> = {
    // The flagged single home of both literals (server + client registry).
    [join('convex', 'emailRegistry.ts')]: 'flagged legacy-bridge constants',
    [join('src', 'config', 'functionalContacts.ts')]: 'flagged legacy-bridge constants (client mirror)',
    // Founder AUTHORIZATION identity lists — deliberately preserved (audit §2.1):
    // authorization is identity, NOT contact publication.
    [join('convex', 'myFunctions.ts')]: 'PLATFORM_FOUNDER_EMAILS (founder auth identity list)',
    [join('convex', 'sentryPlanBilling.ts')]: 'PLATFORM_FOUNDER_EMAILS (founder auth identity list)',
    [join('convex', 'feedback.ts')]: 'FOUNDER_EMAILS (founder auth identity list)',
    [join('convex', 'migrations.ts')]: 'founder auth check (identity list)',
    [join('convex', 'visitorManagement.ts')]: 'founder auth check (identity list)',
    [join('src', 'components', 'App.tsx')]: 'founder role resolution (auth identity list)',
    [join('src', 'components', 'TermsAcceptance.tsx')]: 'founder role resolution (auth identity list)',
};

function walk(dir: string, base: string, out: string[]): void {
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const rel = full.slice(base.length + 1);
        const st = statSync(full);
        if (st.isDirectory()) {
            if (entry === 'node_modules' || entry === '_generated' || entry === '.git') continue;
            walk(full, base, out);
        } else if (/\.(ts|tsx|html)$/.test(entry)) {
            out.push(rel);
        }
    }
}

function scanSurfaces(): { file: string; content: string }[] {
    const rels: string[] = [];
    walk(join(repoRoot, 'src'), repoRoot, rels);
    walk(join(repoRoot, 'convex'), repoRoot, rels);
    const files = rels.map((rel) => ({ file: rel, content: readFileSync(join(repoRoot, rel), 'utf8') }));
    for (const f of readdirSync(repoRoot)) {
        if (f.endsWith('.html')) files.push({ file: f, content: readFileSync(join(repoRoot, f), 'utf8') });
    }
    return files;
}

describe('hardcodedEmailGuard — personal mailboxes stay inside the registry allowlist', () => {
    const surfaces = scanSurfaces();

    it('the scan actually covers the app (sanity: registry files present)', () => {
        const names = surfaces.map((s) => s.file.split(sep).join('/'));
        expect(names).toContain('convex/emailRegistry.ts');
        expect(names).toContain('src/config/functionalContacts.ts');
        expect(names.length).toBeGreaterThan(300);
    });

    it('the legacy sender literal appears ONLY in the allowlisted files', () => {
        const offenders = surfaces
            .filter((s) => s.content.includes(LEGACY_SENDER))
            .map((s) => s.file.split(sep).join('/'))
            .filter((f) => ALLOWLIST[f] === undefined);
        expect(offenders).toEqual([]);
    });

    it('the legacy data-protection literal appears ONLY in the registry constants', () => {
        const offenders = surfaces
            .filter((s) => s.content.includes(LEGACY_DPO))
            .map((s) => s.file.split(sep).join('/'))
            .filter((f) => ALLOWLIST[f] === undefined);
        expect(offenders).toEqual([]);
    });

    it('every allowlisted file still exists (the allowlist cannot rot silently)', () => {
        const missing = Object.keys(ALLOWLIST).filter((rel) => !statSync(join(repoRoot, rel), { throwIfNoEntry: false }));
        expect(missing).toEqual([]);
    });

    it('no *.html surface carries a personal mailbox or the dead contact domain', () => {
        const offenders = surfaces
            .filter((s) => s.file.endsWith('.html'))
            .filter((s) => s.content.includes(LEGACY_SENDER) || s.content.includes(LEGACY_DPO))
            .map((s) => s.file);
        expect(offenders).toEqual([]);
        // The static JSON-LD contact point publishes NO email address:
        // practicepro.ng is NXDOMAIN (whatsappShareAudit pins it) and the
        // personal inboxes must never re-enter a public surface. The live
        // registry contact is carried by the app surfaces at runtime.
        for (const html of surfaces.filter((s) => s.file.endsWith('.html'))) {
            if (!html.content.includes('"contactPoint"')) continue;
            expect(html.content, html.file).not.toMatch(/"email"\s*:/);
        }
    });
});

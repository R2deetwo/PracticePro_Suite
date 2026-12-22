/**
 * hardcodedEmailGuard.test.ts — the automated "search again after
 * implementation" requirement of the 2026-12-22 central email architecture,
 * extended 2026-12-23 with the REJECTED-DOMAIN guard (owner direction).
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
 *   - NO *.html surface may carry either literal (JSON-LD contactPoint
 *     publishes NO email address).
 *
 * 2026-12-23 OWNER DIRECTION — the rejected-domain guard:
 *   `practicepro.ng` is REJECTED — NON-EXISTENT DOMAIN (NXDOMAIN, verified
 *   2026-12-22). NOT A PRACTICEPRO REQUIREMENT. DO NOT PROVISION. It must
 *   not be reintroduced into operational email configuration, contact
 *   surfaces, tests or active delivery registers. The only permitted
 *   references are rejection-marking comments (this correction must stay
 *   explainable) and negative assertions (tests that PROVE the domain is
 *   gone).
 *
 * This guard fails CI the moment a personal literal escapes the allowlist
 * again, or the rejected domain re-enters an operational surface.
 * Run: npx vitest run tests/unit/hardcodedEmailGuard.test.ts
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve as resolvePath, dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, '../..');

const LEGACY_SENDER = 'practiceprosystems@gmail.com';
const LEGACY_DPO = 'practiceproindex@gmail.com';

// ─── 2026-12-23: the REJECTED domain (owner direction) ─────────────────────
const REJECTED_DOMAIN = 'practicepro.ng';

/**
 * Test files that ARE the rejection guards themselves — they carry the
 * rejected-domain literal as a negative-assertion constant and are
 * allowlisted in full. Every OTHER file under the scanned scopes must keep
 * the literal inside rejection-marking comments or negative assertions.
 */
const REJECTION_GUARD_FILES = new Set([
    join('tests', 'unit', 'hardcodedEmailGuard.test.ts'),
    join('tests', 'unit', 'emailRegistry.test.ts'),
    join('tests', 'unit', 'whatsappShareAudit.test.ts'),
]);

/** A line counts as "rejection-marked" when it is a comment (or a negative
 *  assertion) that clearly marks the domain as rejected/non-operational —
 *  checking the line itself plus the two following lines, because these
 *  markers often close a multi-line comment sentence. Lines inside an HTML
 *  `<!-- -->` block count as comments (the opener rarely shares the line). */
function isRejectionMarked(lines: string[], i: number, inHtmlComment = false): boolean {
    const line = lines[i];
    const t = line.trim();
    const isNegativeAssertion = /\.not\.toContain|\.not\.toMatch|\.toBe\(false\)/.test(line) && line.includes(REJECTED_DOMAIN);
    if (isNegativeAssertion) return true; // the assertion itself is the rejection
    const isComment = inHtmlComment || t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.startsWith('<!--') || t.startsWith('#');
    if (!isComment) return false;
    const window = lines.slice(i, i + 3).join(' ');
    const marksRejection = /REJECTED|REJECT\b|NXDOMAIN|never[- ]registered|never appear|does not resolve|does not exist|non-existent|NOT A PRACTICEPRO REQUIREMENT|DO NOT PROVISION|was REMOVED|REMOVED|fictitious|dead domain|D-S4|CORRECTION/i.test(window);
    return marksRejection;
}

/** Track HTML comment blocks line-by-line (per file). */
function htmlCommentMask(lines: string[]): boolean[] {
    const mask: boolean[] = [];
    let inside = false;
    for (const line of lines) {
        let lineInside = inside;
        let opens = (line.match(/<!--/g) || []).length;
        let closes = (line.match(/-->/g) || []).length;
        if (!inside && opens > closes) { lineInside = true; inside = true; }
        else if (inside && closes > opens) { lineInside = true; inside = false; }
        else if (inside && closes === 0 && opens === 0) { lineInside = true; }
        else if (inside && opens > 0 && closes > 0) { lineInside = true; inside = false; }
        mask.push(lineInside);
    }
    return mask;
}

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

/** Active tooling + test scopes for the rejected-domain guard (archive is
 *  historical and exempt). */
function scanGuardScopes(): { file: string; content: string }[] {
    const rels: string[] = [];
    for (const dir of ['tests', 'scripts', 'tools']) {
        walk(join(repoRoot, dir), repoRoot, rels);
    }
    return rels
        .filter((rel) => !rel.split(sep).includes('archive'))
        .map((rel) => ({ file: rel, content: readFileSync(join(repoRoot, rel), 'utf8') }));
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

describe('hardcodedEmailGuard — the REJECTED domain (practicepro.ng) can never re-enter operational configuration', () => {
    const surfaces = scanSurfaces();
    const guardScopes = scanGuardScopes();

    it('the guard scopes actually cover the repo (sanity)', () => {
        const names = guardScopes.map((s) => s.file.split(sep).join('/'));
        expect(names.some((n) => n.startsWith('tests/'))).toBe(true);
        expect(names.some((n) => n.startsWith('scripts/'))).toBe(true);
        expect(names).toContain('tests/unit/emailRegistry.test.ts');
    });

    it('REGRESSION: every operational default resolves to the existing dpdns.org domain, never practicepro.ng', () => {
        // Import-time pin: the registry constants are the single source of
        // the domain default on both sides.
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const server = readFileSync(join(repoRoot, 'convex', 'emailRegistry.ts'), 'utf8');
        const client = readFileSync(join(repoRoot, 'src', 'config', 'functionalContacts.ts'), 'utf8');
        expect(server).toContain('export const DEFAULT_CONTACT_DOMAIN = "woosh.dpdns.org";');
        expect(client).toContain('export const DEFAULT_CONTACT_DOMAIN = "woosh.dpdns.org";');
        expect(server).not.toMatch(/DEFAULT_CONTACT_DOMAIN\s*=\s*"[^"]*practicepro\.ng"/);
        expect(client).not.toMatch(/DEFAULT_CONTACT_DOMAIN\s*=\s*"[^"]*practicepro\.ng"/);
    });

    it('REGRESSION: src/, convex/ and root *.html carry the rejected domain ONLY inside rejection-marking comments', () => {
        const offenders: string[] = [];
        for (const s of surfaces) {
            const lines = s.content.split('\n');
            const htmlMask = s.file.endsWith('.html') ? htmlCommentMask(lines) : lines.map(() => false);
            lines.forEach((line, i) => {
                if (!line.includes(REJECTED_DOMAIN)) return;
                if (isRejectionMarked(lines, i, htmlMask[i])) return;
                offenders.push(`${s.file.split(sep).join('/')}:${i + 1}: ${line.trim().slice(0, 120)}`);
            });
        }
        expect(offenders).toEqual([]);
    });

    it('REGRESSION: tests/ + active scripts/tools carry the rejected domain ONLY as rejection markers, negative assertions or guard constants', () => {
        const offenders: string[] = [];
        for (const s of guardScopes) {
            const relNorm = s.file.split(sep).join('/');
            if (REJECTION_GUARD_FILES.has(relNorm)) {
                continue; // the guard files themselves pin the negative assertions
            }
            const lines = s.content.split('\n');
            lines.forEach((line, i) => {
                if (!line.includes(REJECTED_DOMAIN)) return;
                if (isRejectionMarked(lines, i)) return;
                offenders.push(`${relNorm}:${i + 1}: ${line.trim().slice(0, 120)}`);
            });
        }
        expect(offenders).toEqual([]);
    });

    it('REGRESSION: the canonical master delivery register holds NO unmarked practicepro.ng reference', () => {
        const registerPath = join(repoRoot, 'docs', 'audits', '2026-12-22-master-delivery-register.md');
        const content = readFileSync(registerPath, 'utf8');
        const offenders: string[] = [];
        content.split('\n').forEach((line, i) => {
            if (!line.includes(REJECTED_DOMAIN)) return;
            if (/REJECTED|REMOVED|NOT A PRACTICEPRO REQUIREMENT|DO NOT PROVISION|NON-EXISTENT/i.test(line)) return;
            offenders.push(`master-register line ${i + 1}`);
        });
        expect(offenders).toEqual([]);
        // and the register must EXPLICITLY carry the rejection ruling
        expect(content).toContain('REJECTED — NON-EXISTENT DOMAIN');
    });

    it('REGRESSION: SECURITY.md publishes a real operational contact, not a rejected-domain address', () => {
        const security = readFileSync(join(repoRoot, 'SECURITY.md'), 'utf8');
        expect(security).not.toMatch(/\bdpo@practicepro\.ng\b(?!.*REJECTED)/);
        expect(security).toContain('REJECTED');
        expect(security).toContain(LEGACY_DPO);
    });
});

/**
 * aloaSelfReviewIntegration.test.ts — the self-review deterministic layer
 * with the Nigerian legal-source verification + territorial applicability
 * checks (owner direction, 2026-12-27), wired to the issue lifecycle.
 *
 * Pins: every deterministic finding carries the 'deterministic' layer (the
 * issue lifecycle may only auto-resolve what the local layer can honestly
 * re-check); a PROPOSED BILL represented as enacted law raises a
 * 'Legal sources' ERROR (never silently stripped — the draft text is
 * untouched); a tenancy document relying on the 2011 Law at an exempted
 * area raises a 'Territorial applicability' WARNING (possible exclusion);
 * unregistered statute references are flagged; and the lifecycle resolves a
 * deterministic issue only when a re-run on the UPDATED document no longer
 * trips it.
 */
import { describe, expect, it } from 'vitest';

import { reviewDraftDeterministic } from '../../src/services/geminiService';
import {
    reconcileIssues,
    seedIssues,
    activeIssueCount,
} from '../../src/agent-system/issueLifecycle';

const T0 = 1_769_500_000_000;

const findingsWith = (result: ReturnType<typeof reviewDraftDeterministic>, check: string) =>
    result.findings.filter((f) => f.check === check);

describe('reviewDraftDeterministic — layer tags', () => {
    it('tags every finding as deterministic (locally re-evaluable)', () => {
        const result = reviewDraftDeterministic(
            '<p>Dear Sir,<br><br>We act for the landlord of Flat 3, Yaba, Lagos. The tenant holds under a yearly tenancy.<br><br>Yours faithfully,<br>[NAME]</p>'
        );
        expect(result.findings.length).toBeGreaterThan(0);
        expect(result.findings.every((f) => f.layer === 'deterministic')).toBe(true);
    });
});

describe('reviewDraftDeterministic — proposed bill is never treated as enacted law', () => {
    const draft = `<p>Dear Sir,</p>
<p>NOTICE TO QUIT</p>
<p>The Lagos State Tenancy and Recovery of Premises Bill 2025 has come into force and now governs premises in Lagos State. Pursuant to the new law, you are to yield up possession within one month.</p>
<p>Yours faithfully,<br>[NAME]</p>`;

    it('raises a Legal sources ERROR when a bill is represented as law in force', () => {
        const result = reviewDraftDeterministic(draft);
        const flags = findingsWith(result, 'Legal sources').filter((f) => f.severity === 'error');
        expect(flags.length).toBeGreaterThanOrEqual(1);
        expect(flags.some((f) => /has come into force|represented as enacted law|DRAFT bill/i.test(f.message))).toBe(true);
        const anyFlag = flags[0];
        expect(anyFlag.message).toMatch(/Tenancy Law of Lagos State 2011/);
        expect(anyFlag.layer).toBe('deterministic');
    });

    it('never strips the flagged text — the draft passes through untouched', () => {
        const before = String(draft);
        reviewDraftDeterministic(draft);
        expect(draft).toBe(before);
    });

    it('the bill issue STAYS ACTIVE while the bill text remains in the document', () => {
        const first = reviewDraftDeterministic(draft);
        const issues = seedIssues(first.findings, { actor: 'ALOA self-review', at: T0 });
        expect(activeIssueCount(issues)).toBeGreaterThan(0);
        // Re-evaluation on the SAME document (the bill text still there):
        const second = reviewDraftDeterministic(draft);
        const outcome = reconcileIssues(issues, second.findings, { actor: 're-evaluation', at: T0 + 1000 });
        const billIssue = outcome.issues.find((i) => i.check === 'Legal sources' && i.severity === 'unsupported_authority')!;
        expect(billIssue.status).toBe('active');
        expect(outcome.resolvedIds).not.toContain(billIssue.id);
    });
});

describe('reviewDraftDeterministic — territorial applicability (possible exclusion)', () => {
    it('flags a tenancy document relying on the Law at an exempted area', () => {
        const result = reviewDraftDeterministic(
            `<p>Dear Sir,</p><p>NOTICE TO QUIT — Flat 4, Kingsway Road, Ikoyi, Lagos. Your yearly tenancy has expired; under the Tenancy Law of Lagos State 2011 you are to yield up possession.</p><p>Yours faithfully,<br>[NAME]</p>`
        );
        const flags = findingsWith(result, 'Territorial applicability');
        expect(flags).toHaveLength(1);
        expect(flags[0].severity).toBe('warning');
        expect(flags[0].message).toMatch(/POSSIBLE exclusion/i);
        expect(flags[0].message).toMatch(/s\. 1\(3\)/);
    });

    it('does not flag an exempted-area name outside a tenancy context', () => {
        const result = reviewDraftDeterministic(
            `<p>Dear Sir,</p><p>Please find attached the shipping schedule for the Apapa depot, as discussed.</p><p>Yours faithfully,<br>[NAME]</p>`
        );
        expect(findingsWith(result, 'Territorial applicability')).toHaveLength(0);
    });

    it('does not flag a non-exempt Lagos address', () => {
        const result = reviewDraftDeterministic(
            `<p>Dear Sir,</p><p>NOTICE TO QUIT — Flat 3, Ogombo Road, Ajah, Lagos. Under the Tenancy Law of Lagos State 2011, a yearly tenancy takes six months notice.</p><p>Yours faithfully,<br>[NAME]</p>`
        );
        expect(findingsWith(result, 'Territorial applicability')).toHaveLength(0);
        expect(findingsWith(result, 'Legal sources')).toHaveLength(0);
    });
});

describe('reviewDraftDeterministic — unregistered statutory references', () => {
    it('flags an unknown statute-shaped reference for verification', () => {
        const result = reviewDraftDeterministic(
            `<p>Dear Sir,</p><p>Pursuant to the Kaduna Recovery of Premises Edict 1997, notice is hereby served.</p><p>Yours faithfully,<br>[NAME]</p>`
        );
        const flags = findingsWith(result, 'Legal sources');
        expect(flags.some((f) => f.severity === 'warning' && f.message.match(/not in the verified legislation registry/))).toBe(true);
    });
});

describe('lifecycle integration — a fixed document resolves its deterministic issue', () => {
    it('resolves the date issue only after the [DATE] actually appears', () => {
        const before = reviewDraftDeterministic(
            `<p>Dear Sir,<br><br>We act for the landlord of Flat 3, Yaba, Lagos, and hereby serve notice to quit.<br><br>Yours faithfully,<br>[NAME]</p>`
        );
        const dateIssue = findingsWith(before, 'Structure');
        expect(dateIssue.some((f) => f.severity === 'error')).toBe(true);

        let issues = seedIssues(before.findings, { actor: 'ALOA self-review', at: T0 });
        expect(activeIssueCount(issues)).toBeGreaterThan(0);

        // The user adds the date line — the check now passes.
        const after = reviewDraftDeterministic(
            `<p>[DATE]<br><br>Dear Sir,<br><br>We act for the landlord of Flat 3, Yaba, Lagos, and hereby serve notice to quit.<br><br>Yours faithfully,<br>[NAME]</p>`
        );
        const outcome = reconcileIssues(issues, after.findings, { actor: 're-evaluation', at: T0 + 5000 });
        expect(outcome.resolvedIds.length).toBeGreaterThan(0);
        expect(activeIssueCount(outcome.issues)).toBeLessThan(activeIssueCount(issues));
    });
});

/**
 * agentIssueLifecycle.test.ts — the ALOA self-review ISSUE lifecycle
 * (owner direction, 2026-12-27).
 *
 * The bug being pinned shut: an issue stayed in the active list even after
 * the user had addressed it. The lifecycle must resolve an issue ONLY by
 * re-evaluation (the check that raised it now passes on the updated
 * document), keep overrides distinct from resolutions with a REQUIRED
 * reason, support reopening, catch reintroduced problems, preserve the
 * original description + full history, and keep the active count accurate
 * at every step.
 */
import { describe, expect, it } from 'vitest';

import {
    activeIssueCount,
    activeIssues,
    classifySeverity,
    deserializeIssues,
    fingerprintOf,
    historyIssues,
    markNotApplicable,
    overrideIssue,
    reconcileIssues,
    reopenIssue,
    seedIssues,
    serializeIssues,
    type ReviewIssue,
} from '../../src/agent-system/issueLifecycle';

const T0 = 1_769_500_000_000; // fixed epoch — timestamps are injected, never Date.now()

const citationFinding = {
    severity: 'error' as const,
    check: 'Citations',
    message: '2 citations in the draft were NOT in the researched source set: "reference". Verify before filing — these may be fabricated.',
};
const dateFinding = {
    severity: 'error' as const,
    check: 'Structure',
    message: 'Letter/notice without a date at the top — the mandatory [DATE] line is missing.',
};
const spacingFinding = {
    severity: 'warning' as const,
    check: 'Spacing',
    message: 'Empty paragraphs or doubled line breaks detected — the editor adds its own paragraph spacing.',
};
const modelFinding = {
    severity: 'warning' as const,
    check: 'Completeness',
    message: 'The jurat block is missing the Commissioner for Oaths details.',
    layer: 'model' as const,
};

const seed = (findings: any[]) => seedIssues(findings, { actor: 'ALOA self-review', at: T0 });
const apply = (issues: ReviewIssue[], findings: any[], scope: 'deterministic_only' | 'full_review' = 'deterministic_only') =>
    reconcileIssues(issues, findings, { actor: 're-evaluation', at: T0 + 60_000 }, scope);

describe('issueLifecycle — seeding', () => {
    it('seeds every finding as an ACTIVE issue; nothing starts resolved', () => {
        const issues = seed([citationFinding, dateFinding, spacingFinding]);
        expect(issues).toHaveLength(3);
        expect(issues.every((i) => i.status === 'active')).toBe(true);
        expect(activeIssueCount(issues)).toBe(3);
    });

    it('preserves the ORIGINAL finding text verbatim', () => {
        const issues = seed([citationFinding]);
        expect(issues[0].message).toBe(citationFinding.message);
    });

    it('dedupes identical findings across reviews by fingerprint', () => {
        const issues = seed([citationFinding, citationFinding]);
        expect(issues).toHaveLength(1);
        expect(issues[0].timesSeen).toBe(2);
    });

    it('classifies the six severity classes deterministically', () => {
        expect(classifySeverity(citationFinding)).toBe('unsupported_authority');
        expect(classifySeverity({ severity: 'error', check: 'Structure', message: 'no date' })).toBe('legal_procedural_blocker');
        expect(classifySeverity({ severity: 'warning', check: 'Placeholders', message: '[NAME]' })).toBe('missing_fact');
        expect(classifySeverity({ severity: 'warning', check: 'Spacing', message: 'empty paragraphs' })).toBe('drafting_defect');
        expect(classifySeverity({ severity: 'warning', check: 'Tone', message: 'style and wording', layer: 'model' })).toBe('stylistic_suggestion');
        expect(classifySeverity({ severity: 'info', check: 'Note', message: 'for your information', layer: 'model' })).toBe('informational_warning');
    });
});

describe('issueLifecycle — re-evaluation on document edits', () => {
    it('moves a genuinely addressed issue out of the active list into RESOLVED', () => {
        const issues = seed([citationFinding, spacingFinding]);
        // The updated document no longer trips the citation check.
        const outcome = apply(issues, [spacingFinding]);
        expect(outcome.resolvedIds).toHaveLength(1);
        const resolved = outcome.issues.find((i) => i.status === 'resolved')!;
        expect(resolved.check).toBe('Citations');
        expect(resolved.message).toBe(citationFinding.message); // original preserved
        expect(resolved.resolvedBy).toBe('re-evaluation');
        const lastEntry = resolved.history[resolved.history.length - 1];
        expect(lastEntry.action).toBe('resolved');
        expect(lastEntry.method).toBe('re_evaluation');
        expect(activeIssueCount(outcome.issues)).toBe(1);
    });

    it('updates the active count IMMEDIATELY and accurately through the sequence', () => {
        let issues = seed([citationFinding, dateFinding, spacingFinding]);
        expect(activeIssueCount(issues)).toBe(3);
        issues = apply(issues, [citationFinding, dateFinding, spacingFinding]).issues; // unrelated edit — all still failing
        expect(activeIssueCount(issues)).toBe(3);
        issues = apply(issues, [citationFinding, dateFinding]).issues; // spacing fixed
        expect(activeIssueCount(issues)).toBe(2);
        issues = apply(issues, []).issues; // everything fixed
        expect(activeIssueCount(issues)).toBe(0);
        expect(historyIssues(issues)).toHaveLength(3);
    });

    it('does NOT resolve an issue because the user edited an unrelated paragraph', () => {
        const issues = seed([dateFinding]);
        // The document still trips the same check after the unrelated edit.
        const outcome = apply(issues, [dateFinding]);
        expect(outcome.resolvedIds).toHaveLength(0);
        expect(outcome.issues[0].status).toBe('active');
        expect(outcome.issues[0].timesSeen).toBe(2);
    });

    it('does NOT resolve a model-layer issue on a deterministic-only re-evaluation', () => {
        const issues = seed([modelFinding]);
        const outcome = apply(issues, []);
        expect(outcome.resolvedIds).toHaveLength(0);
        expect(outcome.issues[0].status).toBe('active');
        expect(outcome.issues[0].awaitingFullReview).toBe(true);
        // A FULL re-review that no longer reports it settles it honestly.
        const fullOutcome = apply(outcome.issues, [], 'full_review');
        expect(fullOutcome.resolvedIds).toHaveLength(1);
        expect(fullOutcome.issues[0].status).toBe('resolved');
    });

    it('reopens a RESOLVED issue when the problem is reintroduced (history preserved)', () => {
        const issues = seed([dateFinding]);
        const resolved = apply(issues, []).issues; // addressed
        expect(resolved[0].status).toBe('resolved');
        // The date is deleted again — the check fails again.
        const outcome = apply(resolved, [dateFinding]);
        expect(outcome.reopenedIds).toHaveLength(1);
        const reopened = outcome.issues[0];
        expect(reopened.status).toBe('reopened');
        expect(activeIssueCount(outcome.issues)).toBe(1);
        const actions = reopened.history.map((h) => h.action);
        expect(actions).toEqual(['raised', 'resolved', 'reopened']);
        // The full trail survives: original message + resolution record.
        expect(reopened.message).toBe(dateFinding.message);
        expect(reopened.history[1].method).toBe('re_evaluation');
    });

    it('does NOT auto-resolve a MANUALLY reopened issue on the next edit (the reopen is honoured)', () => {
        const issues = seed([dateFinding]);
        const resolved = apply(issues, []).issues;
        const reopened = reopenIssue(resolved[0], { actor: 'Counsel A', at: T0 + 120_000 }, 'the notice date matters for service — look again');
        expect(reopened.ok).toBe(true);
        if (!reopened.ok) return;
        const outcome = apply([reopened.issue], []); // deterministic pass still clean
        expect(outcome.issues[0].status).toBe('reopened');
        expect(outcome.resolvedIds).toHaveLength(0);
        // Only a full re-review settles it.
        const full = apply(outcome.issues, [], 'full_review');
        expect(full.issues[0].status).toBe('resolved');
    });

    it('raises a NEW issue when the finding text materially changes (old one resolved)', () => {
        const issues = seed([citationFinding]);
        const updated = {
            ...citationFinding,
            message: '1 citation in the draft was NOT in the researched source set: "reference". Verify before filing — these may be fabricated.',
        };
        const outcome = apply(issues, [updated]);
        expect(outcome.resolvedIds).toHaveLength(1);
        expect(outcome.raisedIds).toHaveLength(1);
        expect(activeIssueCount(outcome.issues)).toBe(1);
        expect(outcome.issues.find((i) => i.id !== issues[0].id)!.message).toBe(updated.message);
    });
});

describe('issueLifecycle — overrides', () => {
    it('REJECTS an override without a reason', () => {
        const issues = seed([citationFinding]);
        const rejected = overrideIssue(issues[0], '   ', { actor: 'Counsel A', at: T0 + 1 });
        expect(rejected.ok).toBe(false);
        if (rejected.ok) return;
        expect(rejected.error).toMatch(/reason/i);
        const untouched = seed([citationFinding])[0];
        expect(untouched.status).toBe('active');
        expect(activeIssueCount([untouched])).toBe(1);
    });

    it('REJECTS an override with only whitespace or a too-short reason', () => {
        const issues = seed([citationFinding]);
        expect(overrideIssue(issues[0], undefined, { actor: 'Counsel A', at: T0 }).ok).toBe(false);
        expect(overrideIssue(issues[0], 'no', { actor: 'Counsel A', at: T0 }).ok).toBe(false);
        expect(overrideIssue(issues[0], 'ab', { actor: 'Counsel A', at: T0 }).ok).toBe(false);
    });

    it('records a VALID override with reason, user and timestamp — distinct from resolved', () => {
        const issues = seed([citationFinding]);
        const outcome = overrideIssue(issues[0], 'Counsel verified both citations against the law reports on record; the cross-check set is stale.', {
            actor: 'Counsel A',
            at: T0 + 5000,
        });
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) return;
        const overridden = outcome.issue;
        expect(overridden.status).toBe('overridden');
        expect(overridden.status).not.toBe('resolved');
        expect(overridden.overrideNote).toContain('Counsel verified both citations');
        expect(overridden.overriddenBy).toBe('Counsel A');
        expect(overridden.overriddenAt).toBe(T0 + 5000);
        const lastEntry = overridden.history[overridden.history.length - 1];
        expect(lastEntry.action).toBe('overridden');
        expect(lastEntry.actor).toBe('Counsel A');
        expect(lastEntry.at).toBe(T0 + 5000);
        expect(lastEntry.note).toBe(overridden.overrideNote);
        // Not in the active count, but NOT a resolution either.
        expect(activeIssueCount([overridden])).toBe(0);
        expect(historyIssues([overridden])).toHaveLength(1);
        expect(historyIssues([overridden])[0].status).toBe('overridden');
        // The underlying risk statement is preserved verbatim.
        expect(overridden.message).toBe(citationFinding.message);
    });

    it('does NOT reopen an override merely because the same finding is seen again', () => {
        const issues = seed([citationFinding]);
        const overridden = overrideIssue(issues[0], 'Counsel confirmed the citation directly.', { actor: 'Counsel A', at: T0 + 1 });
        if (!overridden.ok) throw new Error('override should succeed');
        const outcome = apply([overridden.issue], [citationFinding]); // same finding re-raised by a later review
        expect(outcome.reopenedIds).toHaveLength(0);
        expect(outcome.issues[0].status).toBe('overridden');
        expect(activeIssueCount(outcome.issues)).toBe(0);
        expect(outcome.issues[0].timesSeen).toBe(2);
    });

    it('allows counsel to REOPEN an overridden issue', () => {
        const issues = seed([citationFinding]);
        const overridden = overrideIssue(issues[0], 'Not applicable to this filing.', { actor: 'Counsel A', at: T0 + 1 });
        if (!overridden.ok) throw new Error('override should succeed');
        const reopened = reopenIssue(overridden.issue, { actor: 'Counsel B', at: T0 + 2 }, 'senior partner disagrees');
        expect(reopened.ok).toBe(true);
        if (!reopened.ok) return;
        expect(reopened.issue.status).toBe('reopened');
        expect(activeIssueCount([reopened.issue])).toBe(1);
        const actions = reopened.issue.history.map((h) => h.action);
        expect(actions).toEqual(['raised', 'overridden', 'reopened']);
        expect(reopened.issue.overrideNote).toContain('Not applicable to this filing.'); // prior state preserved
    });
});

describe('issueLifecycle — not applicable + reopen', () => {
    it('marks an issue NOT APPLICABLE with a required note', () => {
        const issues = seed([spacingFinding]);
        const rejected = markNotApplicable(issues[0], '', { actor: 'Counsel A', at: T0 });
        expect(rejected.ok).toBe(false);
        const outcome = markNotApplicable(issues[0], 'The document is a pleading — the editor renders pleading spacing.', { actor: 'Counsel A', at: T0 + 9 });
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) return;
        expect(outcome.issue.status).toBe('not_applicable');
        expect(outcome.issue.overrideNote).toContain('pleading');
        expect(activeIssueCount([outcome.issue])).toBe(0);
    });

    it('refuses double-override and double-not-applicable', () => {
        const issues = seed([citationFinding]);
        const first = overrideIssue(issues[0], 'Reason recorded on the file.', { actor: 'Counsel A', at: T0 });
        if (!first.ok) throw new Error('should succeed');
        const second = overrideIssue(first.issue, 'Another reason.', { actor: 'Counsel A', at: T0 + 1 });
        expect(second.ok).toBe(false);
        const na = markNotApplicable(first.issue, 'Does not apply.', { actor: 'Counsel A', at: T0 + 2 });
        expect(na.ok).toBe(false);
    });
});

describe('issueLifecycle — persistence round-trip', () => {
    it('serializes and restores the issue set with history intact', () => {
        let issues = seed([citationFinding, dateFinding]);
        issues = apply(issues, [dateFinding]).issues;
        const restored = deserializeIssues(serializeIssues(issues));
        expect(restored).toHaveLength(2);
        expect(restored.find((i) => i.status === 'resolved')!.history).toHaveLength(2);
        expect(restored.find((i) => i.status === 'resolved')!.message).toBe(citationFinding.message);
        expect(activeIssueCount(restored)).toBe(1);
    });

    it('ignores malformed persisted data instead of throwing', () => {
        expect(deserializeIssues('not json')).toEqual([]);
        expect(deserializeIssues('{"a":1}')).toEqual([]);
        expect(deserializeIssues(null)).toEqual([]);
    });
});

describe('issueLifecycle — fingerprints', () => {
    it('normalises whitespace and case so a reformatted finding keeps its identity', () => {
        const a = fingerprintOf('Citations', 'Two  citations\n were NOT in the  set.');
        const b = fingerprintOf('citations', 'two citations were NOT in the set.');
        expect(a).toBe(b);
    });
});

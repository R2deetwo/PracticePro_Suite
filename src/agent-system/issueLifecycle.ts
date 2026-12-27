/**
 * issueLifecycle — the ALOA self-review ISSUE lifecycle (Layer 4, alongside
 * qualityReview.ts).
 *
 * THE PROBLEM IT FIXES (owner direction, 2026-12-27): after a draft is
 * reviewed, an issue could stay in the active list even after the user had
 * actually addressed it — the Self-Review card was a frozen snapshot of the
 * moment the draft completed. There was no notion of an issue being
 * resolved, overridden, reopened or not applicable, no resolution history,
 * and the count never moved again.
 *
 * THE LIFECYCLE (pure, deterministic, testable):
 *
 *   raised (seed/reconcile) ─► ACTIVE ─┬─► RESOLVED     (re-evaluation:
 *        ▲                             │    the check that raised it now
 *        │                             │    passes on the updated document)
 *        │        reintroduced ────────┤─► OVERRIDDEN   (counsel chose not
 *        │        (reopened)           │    to follow it — REQUIRES a note,
 *        │                             │    user + timestamp; an override
 *        │                             │    never implies the legal risk
 *        │                             │    disappeared)
 *        │                             ├─► NOT APPLICABLE (counsel, with a
 *        │                             │    note — where appropriate)
 *        │                             └─► REOPENED (counsel reopens, or the
 *        │                                  problem is reintroduced and a
 *        │                                  re-evaluation re-raises it —
 *        │                                  counts as ACTIVE again)
 *        └────────────────────────────────────────┘
 *
 * HONESTY CONTRACTS (each one pinned by tests):
 *   · An issue is resolved ONLY by re-evaluation — the deterministic check
 *     that produced it must now PASS on the updated document. Clicking,
 *     dismissing, or editing an unrelated paragraph can never resolve it.
 *   · The ORIGINAL issue description is preserved verbatim; every state
 *     change appends to a history trail (actor, action, timestamp, note).
 *   · An override requires a reason and is recorded with user + timestamp;
 *     it stays visually and structurally distinct from a resolution and can
 *     be reopened.
 *   · Model-layer findings (the flash re-read) are NOT auto-resolved by a
 *     local deterministic re-evaluation — the local layer cannot verify
 *     them. They stay active (flagged for full re-review) until a full
 *     review re-runs. Deterministic findings auto-resolve on either scope.
 *   · Identical findings across reviews dedupe by fingerprint (check +
 *     normalised message core) — no duplicate issues, no lost history.
 *
 * SEVERITY TAXONOMY (owner direction — six distinguishable classes):
 *   legal_procedural_blocker · missing_fact · unsupported_authority ·
 *   drafting_defect · stylistic_suggestion · informational_warning
 *
 * Pure module: no React, no imports — mirrors the agent-system convention
 * (authority.ts) so it unit-tests without harness setup.
 */

// ─── Types ──────────────────────────────────────────────────────────────────

/** The five lifecycle states (owner spec). `reopened` counts as ACTIVE. */
export type IssueStatus = 'active' | 'resolved' | 'overridden' | 'reopened' | 'not_applicable';

/** The six severity classes (owner spec) — see classifySeverity. */
export type IssueSeverity =
    | 'legal_procedural_blocker'
    | 'missing_fact'
    | 'unsupported_authority'
    | 'drafting_defect'
    | 'stylistic_suggestion'
    | 'informational_warning';

/** Which review layer produced the finding — governs re-evaluability. */
export type IssueLayer = 'deterministic' | 'model';

export type IssueAction = 'raised' | 'resolved' | 'overridden' | 'reopened' | 'not_applicable' | 're_elevated';

export interface IssueHistoryEntry {
    action: IssueAction;
    /** Epoch ms of the change. */
    at: number;
    /** Who made the change ('re-evaluation' for automatic transitions). */
    actor: string;
    /** How the change was established. */
    method: 'seed' | 're_evaluation' | 'full_review' | 'user';
    /** Optional note (override reason, resolution context, reopen reason). */
    note?: string;
}

export interface ReviewIssue {
    id: string;
    /** Stable dedupe key across reviews — check + normalised message core. */
    fingerprint: string;
    severity: IssueSeverity;
    layer: IssueLayer;
    /** The review check area, e.g. 'Citations', 'Structure', 'Legal sources'. */
    check: string;
    /** The ORIGINAL finding text — never rewritten by reconciliation. */
    message: string;
    status: IssueStatus;
    history: IssueHistoryEntry[];
    /** How many reviews have (re)confirmed this issue. */
    timesSeen: number;
    lastSeenAt: number;
    raisedAt: number;
    resolvedAt?: number;
    resolvedBy?: string;
    /** Override record — reason is REQUIRED (owner spec). */
    overrideNote?: string;
    overriddenBy?: string;
    overriddenAt?: number;
    /** True when a deterministic re-evaluation cannot verify this issue
     *  (model layer) and it must wait for a full re-review. */
    awaitingFullReview?: boolean;
}

/** Minimal finding shape accepted by the lifecycle — matches
 *  geminiService's DraftReviewFinding (severity + check + message). */
export interface IssueFindingInput {
    severity: 'error' | 'warning' | 'info';
    check: string;
    message: string;
    /** Layer that produced the finding. Default 'deterministic'. */
    layer?: IssueLayer;
    /** PRE-CLASSIFIED severity (2026-12-27): the deterministic QC gate knows
     *  its own six-class severity (critical structural checks ARE legal/
     *  procedural blockers, major ones are drafting defects, minor ones are
     *  stylistic). When present it is honoured verbatim — the keyword
     *  classifier below stays the fallback for findings that carry only the
     *  coarse error/warning/info triad. */
    exactSeverity?: IssueSeverity;
}

export interface LifecycleActor {
    actor: string;
    at: number;
}

// ─── Fingerprinting ─────────────────────────────────────────────────────────

/**
 * Stable dedupe key: the check plus the normalised message core. The same
 * finding raised by two reviews maps to ONE issue (no duplicates, history
 * preserved); a materially different message (e.g. the citation count
 * dropped) is a DIFFERENT issue — the old one resolves via re-evaluation
 * and the new one is raised, so the trail stays honest.
 */
export function fingerprintOf(check: string, message: string): string {
    const norm = String(message || '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 90);
    return `${String(check || '').toLowerCase().trim()}::${norm}`;
}

// ─── Severity classification ────────────────────────────────────────────────

const SEVERITY_LABELS: Record<IssueSeverity, string> = {
    legal_procedural_blocker: 'Legal / procedural blocker',
    missing_fact: 'Missing fact',
    unsupported_authority: 'Unsupported authority',
    drafting_defect: 'Drafting defect',
    stylistic_suggestion: 'Stylistic suggestion',
    informational_warning: 'Informational warning',
};

export function severityLabel(severity: IssueSeverity): string {
    return SEVERITY_LABELS[severity] ?? severity;
}

/**
 * Map a review finding to the six-class severity taxonomy. Deterministic
 * checks classify by their known check area; model findings classify by
 * keyword, then fall back to their review severity. The mapping is
 * deterministic and pinned by tests.
 */
export function classifySeverity(finding: IssueFindingInput): IssueSeverity {
    // The producer already knows the class (e.g. the QC gate's critical/
    // major/minor structural checks) — never re-derive what is stated.
    if (finding.exactSeverity) return finding.exactSeverity;
    const check = String(finding.check || '').toLowerCase();
    const message = String(finding.message || '').toLowerCase();
    const layer = finding.layer || 'deterministic';

    // Deterministic check areas — the app's own verified checks.
    if (check === 'citations' || check === 'legal sources' || check === 'authorities') return 'unsupported_authority';
    if (check === 'placeholders' || check === 'missing facts') return 'missing_fact';
    if (check === 'territorial applicability') return 'legal_procedural_blocker';
    if (check === 'structure') return finding.severity === 'error' ? 'legal_procedural_blocker' : 'drafting_defect';
    if (check === 'spacing' || check === 'format') return 'drafting_defect';

    if (layer === 'model') {
        if (/cit(?:ation|e)|authorit|case|statute|precedent/.test(check + ' ' + message)) return 'unsupported_authority';
        if (/placeholder|missing|fact|insert/.test(check + ' ' + message)) return 'missing_fact';
        if (/section|procedur|jurisdiction|filing|service|deadline/.test(check + ' ' + message)) return 'legal_procedural_blocker';
        if (/style|tone|wording|phras|punctuation/.test(check + ' ' + message)) return 'stylistic_suggestion';
        return finding.severity === 'info' ? 'informational_warning' : 'drafting_defect';
    }

    return finding.severity === 'info' ? 'informational_warning' : 'drafting_defect';
}

// ─── Seeding ────────────────────────────────────────────────────────────────

let issueSeq = 0;

function makeId(at: number): string {
    issueSeq += 1;
    return `iss-${at.toString(36)}-${issueSeq.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Build the initial issue set from a review result's findings. All issues
 * start ACTIVE — nothing is resolved merely because it was listed.
 */
export function seedIssues(findings: readonly IssueFindingInput[], seed: LifecycleActor): ReviewIssue[] {
    const issues: ReviewIssue[] = [];
    for (const finding of findings) {
        const fingerprint = fingerprintOf(finding.check, finding.message);
        // Seed-time dedupe (a review result should never carry the same
        // finding twice, but the lifecycle defends anyway).
        const existing = issues.find((i) => i.fingerprint === fingerprint);
        if (existing) {
            existing.timesSeen += 1;
            continue;
        }
        const layer = finding.layer || 'deterministic';
        issues.push({
            id: makeId(seed.at),
            fingerprint,
            severity: classifySeverity({ ...finding, layer }),
            layer,
            check: String(finding.check || 'Review'),
            message: String(finding.message || ''),
            status: 'active',
            history: [{ action: 'raised', at: seed.at, actor: seed.actor, method: 'seed' }],
            timesSeen: 1,
            lastSeenAt: seed.at,
            raisedAt: seed.at,
        });
    }
    return issues;
}

// ─── Reconciliation (the re-evaluation step) ────────────────────────────────

export type ReconcileScope = 'deterministic_only' | 'full_review';

export interface ReconcileResult {
    issues: ReviewIssue[];
    changed: boolean;
    resolvedIds: string[];
    reopenedIds: string[];
    raisedIds: string[];
}

/**
 * Re-evaluate the issue set against a NEW review of the UPDATED document.
 *
 *  · An ACTIVE/REOPENED issue whose fingerprint is still present stays
 *    active — editing an unrelated paragraph never resolves anything.
 *  · An ACTIVE/REOPENED DETERMINISTIC issue that is absent from the new
 *    review is genuinely addressed (its check now passes) → RESOLVED with a
 *    re-evaluation history entry. A MODEL issue under a deterministic-only
 *    re-evaluation is NOT resolved (the local layer cannot verify it) — it
 *    stays active, flagged awaitingFullReview.
 *  · A RESOLVED/OVERRIDDEN/NOT-APPLICABLE issue that REAPPEARS is
 *    reintroduced → REOPENED (history preserves the resolution+override
 *    trail).
 *  · A never-seen fingerprint is a new ACTIVE issue.
 */
export function reconcileIssues(
    existing: readonly ReviewIssue[],
    nextFindings: readonly IssueFindingInput[],
    ctx: LifecycleActor,
    scope: ReconcileScope = 'deterministic_only'
): ReconcileResult {
    const nextByFingerprint = new Map<string, IssueFindingInput>();
    for (const f of nextFindings) {
        const fp = fingerprintOf(f.check, f.message);
        if (!nextByFingerprint.has(fp)) nextByFingerprint.set(fp, f);
    }

    const result: ReconcileResult = { issues: [], changed: false, resolvedIds: [], reopenedIds: [], raisedIds: [] };

    for (const issue of existing) {
        const seen = nextByFingerprint.has(issue.fingerprint);
        const clone: ReviewIssue = { ...issue, history: [...issue.history] };

        if (seen) {
            clone.timesSeen += 1;
            clone.lastSeenAt = ctx.at;
            if (clone.awaitingFullReview && scope === 'full_review') {
                clone.awaitingFullReview = false;
                result.changed = true;
            }
            // Counsel decisions on the EXACT same finding stand — a repeated
            // override does not reopen itself (that would defeat the
            // override on every subsequent review). Only a RESOLVED issue
            // whose check fails again was wrongly resolved and reopens.
            if (clone.status === 'resolved') {
                clone.status = 'reopened';
                clone.resolvedAt = undefined;
                clone.resolvedBy = undefined;
                clone.history.push({
                    action: 'reopened',
                    at: ctx.at,
                    actor: ctx.actor,
                    method: scope === 'full_review' ? 'full_review' : 're_evaluation',
                    note: 'Reintroduced — the check failed again on the updated document.',
                });
                result.reopenedIds.push(clone.id);
                result.changed = true;
            }
            nextByFingerprint.delete(issue.fingerprint);
            result.issues.push(clone);
            continue;
        }

        // Not seen in the new review.
        const isActive = clone.status === 'active' || clone.status === 'reopened';
        // A MANUALLY reopened issue (counsel asked for another look) is not
        // settled back by the DETERMINISTIC layer — only a full re-review
        // (which re-reads the whole document) or counsel settles it. A
        // system-side reintroduced reopen may re-resolve when its check
        // passes again.
        const lastEntry = clone.history[clone.history.length - 1];
        const manualReopen = clone.status === 'reopened' && lastEntry?.method === 'user';
        const canAutoResolve =
            (scope === 'full_review' || !manualReopen) &&
            (clone.layer === 'deterministic' || (clone.layer === 'model' && scope === 'full_review'));
        if (isActive && canAutoResolve) {
            clone.status = 'resolved';
            clone.resolvedAt = ctx.at;
            clone.resolvedBy = 're-evaluation';
            clone.awaitingFullReview = undefined;
            clone.history.push({
                action: 'resolved',
                at: ctx.at,
                actor: 're-evaluation',
                method: scope === 'full_review' ? 'full_review' : 're_evaluation',
                note: 'Genuinely addressed — the check that raised this issue now passes on the updated document.',
            });
            result.resolvedIds.push(clone.id);
            result.changed = true;
        } else if (isActive && clone.layer === 'model' && scope === 'deterministic_only') {
            if (!clone.awaitingFullReview) {
                clone.awaitingFullReview = true;
                result.changed = true;
            }
        }
        result.issues.push(clone);
    }

    // New fingerprints → new active issues.
    for (const [, finding] of nextByFingerprint) {
        const layer = finding.layer || 'deterministic';
        const issue: ReviewIssue = {
            id: makeId(ctx.at),
            fingerprint: fingerprintOf(finding.check, finding.message),
            severity: classifySeverity({ ...finding, layer }),
            layer,
            check: String(finding.check || 'Review'),
            message: String(finding.message || ''),
            status: 'active',
            history: [{ action: 'raised', at: ctx.at, actor: ctx.actor, method: 'seed' }],
            timesSeen: 1,
            lastSeenAt: ctx.at,
            raisedAt: ctx.at,
        };
        result.issues.push(issue);
        result.raisedIds.push(issue.id);
        result.changed = true;
    }

    return result;
}

// ─── Counsel actions ────────────────────────────────────────────────────────

export type LifecycleActionOutcome =
    | { ok: true; issue: ReviewIssue }
    | { ok: false; error: string };

const MIN_REASON_LENGTH = 3;

function validateReason(reason: string | undefined | null): string | null {
    const trimmed = String(reason ?? '').trim().replace(/\s+/g, ' ');
    if (!trimmed) return 'A reason is required — an override without a recorded reason is rejected.';
    if (trimmed.length < MIN_REASON_LENGTH) return `The reason is too short — say why the recommendation is not being followed (at least ${MIN_REASON_LENGTH} characters).`;
    return null;
}

/**
 * OVERRIDE (owner spec): counsel chooses not to follow the recommendation.
 * Requires a reason; records user + timestamp; the issue moves to
 * 'overridden' — structurally distinct from a resolution, and reopenable.
 * An override NEVER implies the underlying legal risk has disappeared.
 */
export function overrideIssue(issue: ReviewIssue, reason: string | undefined | null, who: LifecycleActor): LifecycleActionOutcome {
    if (issue.status === 'overridden') return { ok: false, error: 'This issue is already overridden.' };
    if (issue.status !== 'active' && issue.status !== 'reopened') {
        return { ok: false, error: `Only an active issue can be overridden (current state: ${issue.status}).` };
    }
    const reasonError = validateReason(reason);
    if (reasonError) return { ok: false, error: reasonError };
    const note = String(reason).trim().replace(/\s+/g, ' ').slice(0, 800);
    const next: ReviewIssue = {
        ...issue,
        history: [...issue.history],
        status: 'overridden',
        overrideNote: note,
        overriddenBy: who.actor,
        overriddenAt: who.at,
        awaitingFullReview: undefined,
    };
    next.history.push({ action: 'overridden', at: who.at, actor: who.actor, method: 'user', note });
    return { ok: true, issue: next };
}

/**
 * NOT APPLICABLE (owner spec: "where appropriate") — counsel records that
 * the check does not bear on this document. Also requires a note, also
 * reopenable, also distinct from a resolution.
 */
export function markNotApplicable(issue: ReviewIssue, reason: string | undefined | null, who: LifecycleActor): LifecycleActionOutcome {
    if (issue.status === 'not_applicable') return { ok: false, error: 'This issue is already marked not applicable.' };
    if (issue.status !== 'active' && issue.status !== 'reopened') {
        return { ok: false, error: `Only an active issue can be marked not applicable (current state: ${issue.status}).` };
    }
    const reasonError = validateReason(reason);
    if (reasonError) return { ok: false, error: reasonError };
    const note = String(reason).trim().replace(/\s+/g, ' ').slice(0, 800);
    const next: ReviewIssue = {
        ...issue,
        history: [...issue.history],
        status: 'not_applicable',
        overrideNote: note,
        overriddenBy: who.actor,
        overriddenAt: who.at,
        awaitingFullReview: undefined,
    };
    next.history.push({ action: 'not_applicable', at: who.at, actor: who.actor, method: 'user', note });
    return { ok: true, issue: next };
}

/**
 * REOPEN — counsel reopens a resolved, overridden or not-applicable issue;
 * it returns to the active set (status 'reopened', counted as active).
 * Reopening does not erase the prior state's record — the trail keeps it.
 */
export function reopenIssue(issue: ReviewIssue, who: LifecycleActor, note?: string): LifecycleActionOutcome {
    if (issue.status === 'active' || issue.status === 'reopened') {
        return { ok: false, error: 'This issue is already active.' };
    }
    const cleanNote = String(note ?? '').trim().replace(/\s+/g, ' ').slice(0, 800);
    const next: ReviewIssue = {
        ...issue,
        history: [...issue.history],
        status: 'reopened',
        awaitingFullReview: undefined,
    };
    next.history.push({
        action: 'reopened',
        at: who.at,
        actor: who.actor,
        method: 'user',
        note: cleanNote || 'Reopened by counsel — the point needs another look.',
    });
    return { ok: true, issue: next };
}

// ─── Views ──────────────────────────────────────────────────────────────────

/** Issues currently demanding counsel attention: active + reopened. */
export function activeIssues(issues: readonly ReviewIssue[]): ReviewIssue[] {
    return issues.filter((i) => i.status === 'active' || i.status === 'reopened');
}

/** The IMMEDIATELY accurate active count (owner spec #4). */
export function activeIssueCount(issues: readonly ReviewIssue[]): number {
    return activeIssues(issues).length;
}

/** The review history: resolved, overridden, not-applicable (most recent first). */
export function historyIssues(issues: readonly ReviewIssue[]): ReviewIssue[] {
    return issues
        .filter((i) => i.status === 'resolved' || i.status === 'overridden' || i.status === 'not_applicable')
        .sort((a, b) => (b.history[b.history.length - 1]?.at ?? 0) - (a.history[a.history.length - 1]?.at ?? 0));
}

/** True when the issue is a genuine resolution (never an override). */
export function isResolved(issue: ReviewIssue): boolean {
    return issue.status === 'resolved';
}

/**
 * Persistence helper — serialize/deserialize the issue set for the editor's
 * draft-scoped store (resolution history survives a page reload).
 */
export function serializeIssues(issues: readonly ReviewIssue[]): string {
    return JSON.stringify(issues);
}

export function deserializeIssues(raw: string | null | undefined): ReviewIssue[] {
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((i: any) => i && typeof i.fingerprint === 'string' && typeof i.status === 'string');
    } catch {
        return [];
    }
}

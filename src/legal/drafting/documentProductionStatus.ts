/**
 * documentProductionStatus — the ONE definition of a packet document's
 * production status, derived from the shared pipeline's quality result.
 *
 * WHY THIS EXISTS (the QC bypass): the packet pre-drafting path checked only
 * for a general pipeline failure and then recorded the document as "ready". It
 * never read `evaluation` or `requiresRevision`, so a draft with CRITICAL
 * findings — one the deterministic QC had explicitly refused — was presented to
 * the lawyer exactly like a clean draft. A model returning text is not a
 * quality pass.
 *
 * The rule, in one place:
 *   • the draft is never discarded because QC found a problem — useful work
 *     stays available and stays editable in DraftPro;
 *   • but its STATUS tells the truth: critical findings BLOCK readiness, major
 *     findings mark it as needing review, and only a passing review (or one with
 *     no findings at all) may be called ready for a lawyer;
 *   • "ready for lawyer review" is NOT legal approval, and NOT readiness to file
 *     or serve — the vocabulary keeps those apart on purpose.
 *
 * Pure: no React, no Convex, unit-testable under Node.
 */

export type DocumentProductionStatus =
    /** The pipeline returned no usable draft. */
    | 'failed'
    /** A draft exists but a critical QC finding blocks any readiness claim. */
    | 'blocked_by_critical_issue'
    /** A draft exists with major (non-critical) findings — a lawyer must look. */
    | 'needs_review'
    /** QC passed with no findings — the lawyer still reviews before reliance. */
    | 'ready_for_lawyer_review';

export interface ProductionStatusResult {
    status: DocumentProductionStatus;
    /** True when the document may be presented as ready for a lawyer. */
    readyForLawyer: boolean;
    /** One-line, honest summary for the card / island / ledger. */
    summary: string;
    /** The QC findings, preserved for the lawyer (never discarded). */
    findings: Array<{ severity: string; message: string }>;
    score: number | null;
}

/** The pipeline result shape this module reads (structural, so tests stay light). */
export interface PipelineQualityLike {
    status?: string;
    evaluation?: {
        score?: number;
        passed?: boolean;
        failedCritical?: number;
        summary?: string;
        findings?: Array<{ severity?: string; message?: string; rule?: string }>;
    } | null;
    requiresRevision?: boolean;
    error?: string;
}

/**
 * Derive the authoritative production status from a pipeline result.
 *
 * Order matters: a failed pipeline is failed regardless of anything else; a
 * critical finding outranks a passing score; otherwise the review's own verdict
 * decides between "needs review" and "ready for lawyer review".
 */
export function deriveProductionStatus(result: PipelineQualityLike | null | undefined): ProductionStatusResult {
    if (!result || result.status === 'failed') {
        return {
            status: 'failed',
            readyForLawyer: false,
            summary: result?.error ? `Generation failed: ${result.error}` : 'Generation failed.',
            findings: [],
            score: null,
        };
    }

    const evaluation = result.evaluation ?? null;
    const findings = (evaluation?.findings ?? [])
        .map((f) => ({ severity: String(f?.severity || 'minor'), message: String(f?.message || f?.rule || 'Finding') }))
        .slice(0, 12);
    const score = typeof evaluation?.score === 'number' ? evaluation.score : null;
    const critical = Number(evaluation?.failedCritical ?? 0);

    if (critical > 0) {
        return {
            status: 'blocked_by_critical_issue',
            readyForLawyer: false,
            summary: `Blocked by ${critical} critical quality finding${critical === 1 ? '' : 's'} — correct these before relying on the draft.`,
            findings,
            score,
        };
    }

    const hasFindings = findings.length > 0;
    // Distinguish "the review ran and did not pass" from "the review never ran":
    // a document whose quality was never assessed has not earned readiness either.
    const reviewVerdict = evaluation ? (evaluation.passed === true ? 'pass' : 'fail') : 'none';

    if (hasFindings || reviewVerdict === 'fail' || result.requiresRevision === true) {
        return {
            status: 'needs_review',
            readyForLawyer: false,
            summary: `Drafted — needs review (${findings.length} finding${findings.length === 1 ? '' : 's'}${score !== null ? `, QC ${score}/100` : ''}).`,
            findings,
            score,
        };
    }

    if (reviewVerdict === 'none') {
        return {
            status: 'needs_review',
            readyForLawyer: false,
            summary: 'Drafted — the quality review did not run, so the document needs a lawyer\'s review.',
            findings,
            score,
        };
    }

    return {
        status: 'ready_for_lawyer_review',
        readyForLawyer: true,
        summary: `Drafted and quality-checked${score !== null ? ` (QC ${score}/100)` : ''} — ready for a lawyer's review.`,
        findings,
        score,
    };
}

/** The status the packet job ledger records for a document. */
export function ledgerStatusFor(status: DocumentProductionStatus): 'ready' | 'needs_review' | 'blocked' | 'failed' {
    if (status === 'ready_for_lawyer_review') return 'ready';
    if (status === 'needs_review') return 'needs_review';
    if (status === 'blocked_by_critical_issue') return 'blocked';
    return 'failed';
}

/**
 * legal/bundleWorkflow.ts — the PERSISTENT BUNDLE WORKFLOW (PracticePro
 * VEGA, Procedural Bundle Persistence round, 2026-12-24).
 *
 * WHY THIS EXISTS: the planner (legal/proceduralBundle.ts) decided WHAT a
 * proceeding consists of and what satisfaction means (bundleCompleteness,
 * neverDropRequired) — but it is explicitly storage-agnostic ("the caller
 * owns persistence"). This module is the deterministic half of that owner:
 * the document-lifecycle vocabulary, the legal transition table, the
 * permission/decision predicates and the completion snapshot the Convex
 * layer (convex/proceduralBundles.ts) persists. NO Convex imports, NO
 * React, NO model calls — the same discipline as the planner itself, so
 * every rule here is unit-testable (tests/unit/bundleWorkflow.test.ts).
 *
 * THE INVARIANTS THIS FILE ENFORCES (owner brief 2026-12-24, Part A):
 *   1. Generation ≠ approval. A produced document is NEVER approved by
 *      having been generated — approval is its own recorded lawyer act.
 *   2. neverDropRequired carries into persistence: excluding a REQUIRED
 *      document is a recorded lawyer OVERRIDE that requires a substantive
 *      justification, and it NEVER satisfies bundle completeness — the
 *      bundle stays honestly incomplete.
 *   3. Dependencies gate approval: a document whose required dependency is
 *      unapproved cannot be approved (production order is not optional).
 *   4. Revision invalidates: a revision request bumps the bundle's QC
 *      version and marks the stored QC result stale, so a stale approval
 *      or validation is never presented as current.
 *   5. Every decision is attributable: approver/excluder/reopener identity
 *      + timestamp are part of the persisted state, never UI-local.
 */

import {
  bundleCompleteness,
  type BundleDocumentSpec,
  type BundleProgress,
  type ProceduralBundlePlan,
} from './proceduralBundle.ts';

// ─── Lifecycle vocabulary ───────────────────────────────────────────────────

/**
 * The canonical lifecycle of ONE document in a PERSISTED bundle. The
 * planner's five storage states (pending | drafted | qc_passed | approved |
 * excluded) map onto this at the persistence boundary — see
 * plannerStatusOf() — so bundleCompleteness() keeps its exact meaning.
 */
export type BundleDocumentStatus =
  | 'pending_generation'   // required/conditional slot with no content yet
  | 'generating'           // a DraftPro generation run is in flight
  | 'generated'            // content produced — NOT yet reviewable (deps/QC pending)
  | 'awaiting_review'      // ready for the lawyer's decision
  | 'approved'             // recorded lawyer approval (identity + timestamp)
  | 'excluded'             // recorded lawyer exclusion (reason / justification)
  | 'needs_revision';      // lawyer requested revisions — approval voided

export const BUNDLE_DOCUMENT_STATUSES: readonly BundleDocumentStatus[] = [
  'pending_generation', 'generating', 'generated', 'awaiting_review',
  'approved', 'excluded', 'needs_revision',
];

/** The two bundle-level states. 'completed' is DERIVED, never declared. */
export type BundleWorkflowStatus = 'active' | 'completed';

/** The generation axis, persisted beside the canonical status. */
export type BundleGenerationStatus =
  | 'not_started' | 'queued' | 'in_progress' | 'generated' | 'failed';

/** Actions a lawyer (or the drafting pipeline) can perform on a document. */
export type BundleDocumentAction =
  | 'generation_started'
  | 'generation_succeeded'
  | 'generation_failed'
  | 'review_opened'
  | 'approve'
  | 'exclude'
  | 'request_revision'
  | 'reopen';

/** Who may drive which action — enforced again server-side; this is the contract. */
export type BundleActor = 'lawyer' | 'system';

// ─── Persisted document state (the Convex row shape, mirrored purely) ───────

export interface BundleDocumentState {
  docKey: string;
  /** The canonical registry document type (src/legal/drafting/documentTypes.ts). */
  documentType?: string | null;
  status: BundleDocumentStatus;
  generationStatus: BundleGenerationStatus;
  /** Version of the document content — bumped on every regeneration. */
  version: number;
  /** True when the document is required by the plan (denormalised for query). */
  requirement: 'required' | 'conditional' | 'optional';
  /** Keys this document depends on (from the plan spec). */
  dependsOn: string[];
  /** Linked generated document (the existing documents table) — never a copy. */
  documentId?: string | null;
  draftKey?: string | null;
  approvedBy?: string | null;
  approvedById?: string | null;
  approvedAt?: number | null;
  excludedBy?: string | null;
  excludedById?: string | null;
  excludedAt?: number | null;
  exclusionReason?: string | null;
  /** Required only: the recorded lawyer override justification. */
  overrideJustification?: string | null;
  revisionNote?: string | null;
  revisionHistory: Array<{
    at: number; by: string; byId?: string | null;
    action: 'revision_requested' | 'reopened' | 'regenerated' | 'excluded' | 'reinstated';
    note?: string | null;
  }>;
  /** QC version the document was last validated at (stale-detection). */
  qcVersionAtReview?: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface BundleHeaderState {
  bundleId: string;
  firmId: string;
  matterId: string;
  status: BundleWorkflowStatus;
  qcVersion: number;
  qcStale: boolean;
  createdAt: number;
  updatedAt: number;
  completedAt?: number | null;
}

// ─── Exclusion policy ───────────────────────────────────────────────────────

/**
 * The minimum substantive justification for excluding a REQUIRED document.
 * The owner brief: exclusion of required documents must be blocked unless
 * the architecture supports a lawful exception AND the user supplies the
 * required justification. The architecture's position (neverDropRequired)
 * is that an excluded required document NEVER satisfies completeness — so
 * this override records counsel's reasoned basis while the bundle stays
 * honestly incomplete. 40 chars ≈ one real sentence, not "n/a".
 */
export const REQUIRED_EXCLUSION_JUSTIFICATION_MIN = 40;

export type ExclusionDecision =
  | { allowed: true; override: boolean }
  | { allowed: false; reason: string };

/**
 * May this document be excluded, with this reason?
 *  - conditional/optional: a reason is required (what is recorded is shown
 *    in the UI — "View the reason for an exclusion").
 *  - required: blocked outright UNLESS a substantive overrideJustification
 *    is supplied; even then the bundle remains incomplete (invariant 2).
 */
export function decideExclusion(
  doc: Pick<BundleDocumentState, 'requirement' | 'status'>,
  input: { reason?: string | null; overrideJustification?: string | null },
): ExclusionDecision {
  if (doc.status === 'excluded') return { allowed: false, reason: 'This document is already excluded.' };
  const reason = String(input.reason || '').trim();
  if (doc.requirement === 'required') {
    const justification = String(input.overrideJustification || '').trim();
    if (justification.length < REQUIRED_EXCLUSION_JUSTIFICATION_MIN) {
      return {
        allowed: false,
        reason:
          `A REQUIRED document cannot be excluded to make the bundle appear complete. ` +
          `The procedural architecture carries no lawful exception for "${doc.requirement}" documents by default ` +
          `— supply a substantive justification (at least ${REQUIRED_EXCLUSION_JUSTIFICATION_MIN} characters) in ` +
          `overrideJustification to record counsel's reasoned basis. Even then the bundle stays incomplete: ` +
          `the excluded required document is reported as outstanding, never as satisfied.`,
      };
    }
    if (reason.length < 5 && justification.length >= REQUIRED_EXCLUSION_JUSTIFICATION_MIN) {
      // The justification IS the reason of record.
      return { allowed: true, override: true };
    }
    return { allowed: true, override: true };
  }
  if (reason.length < 5) {
    return { allowed: false, reason: 'An exclusion needs a stated reason — it is recorded and shown to whoever resumes this bundle.' };
  }
  return { allowed: true, override: false };
}

// ─── Dependency gate ────────────────────────────────────────────────────────

export type DependencyGate =
  | { satisfied: true }
  | { satisfied: false; unmet: string[] };

/**
 * Are this document's dependencies satisfied for APPROVAL? Mirrors the
 * planner's satisfaction rule exactly: approved satisfies; excluded
 * satisfies only for a NON-required dependency (neverDropRequired).
 */
export function dependenciesSatisfied(
  doc: Pick<BundleDocumentState, 'dependsOn'>,
  all: BundleDocumentState[],
): DependencyGate {
  const byKey = new Map(all.map((d) => [d.docKey, d]));
  const unmet = doc.dependsOn.filter((dep) => {
    const depDoc = byKey.get(dep);
    if (!depDoc) return true; // unknown dependency — fail closed
    if (depDoc.status === 'approved') return false;
    if (depDoc.status === 'excluded') return depDoc.requirement !== 'required';
    return true;
  });
  return unmet.length ? { satisfied: false, unmet } : { satisfied: true };
}

// ─── The transition table ───────────────────────────────────────────────────

export type TransitionDecision =
  | {
      allowed: true;
      nextStatus: BundleDocumentStatus;
      nextGenerationStatus?: BundleGenerationStatus;
      /** Approval bookkeeping to apply (approve only). */
      approval?: { approvedBy: string; approvedById?: string | null; approvedAt: number };
      /** Exclusion bookkeeping to apply (exclude only). */
      exclusion?: { excludedBy: string; excludedById?: string | null; excludedAt: number; reason: string; override: boolean };
      /** true when the prior approval bookkeeping must be cleared (revision/exclusion void it). */
      clearsApproval?: boolean;
      /** true when this transition must bump the bundle QC version. */
      invalidatesQc: boolean;
      /** Revision-history entry to append (action + note), when applicable. */
      history?: { action: BundleDocumentState['revisionHistory'][number]['action']; note?: string | null };
    }
  | { allowed: false; reason: string };

/**
 * The single legal transition table. The Convex mutation consults this,
 * applies the returned bookkeeping, and persists — the UI never decides.
 */
export function decideTransition(
  doc: BundleDocumentState,
  action: BundleDocumentAction,
  actor: { name: string; id?: string | null; kind: BundleActor },
  now: number,
  input: { reason?: string | null; overrideJustification?: string | null; all?: BundleDocumentState[] } = {},
): TransitionDecision {
  switch (action) {
    case 'generation_started': {
      if (actor.kind !== 'system') {
        return { allowed: false, reason: 'Generation state is driven by the drafting pipeline, not by lawyer action.' };
      }
      if (doc.status === 'approved' || doc.status === 'excluded') {
        return { allowed: false, reason: `A ${doc.status} document is not regenerated; reopen it first.` };
      }
      return {
        allowed: true, nextStatus: 'generating', nextGenerationStatus: 'in_progress', invalidatesQc: false,
      };
    }
    case 'generation_succeeded': {
      if (actor.kind !== 'system') {
        return { allowed: false, reason: 'Generation state is driven by the drafting pipeline, not by lawyer action.' };
      }
      if (doc.status !== 'generating') {
        return { allowed: false, reason: `generation_succeeded requires a generating document (current: ${doc.status}).` };
      }
      return {
        allowed: true,
        nextStatus: 'generated',
        nextGenerationStatus: 'generated',
        // Produced (or re-produced) content invalidates any stored QC
        // result: the review's facts come from document content.
        invalidatesQc: true,
        history: { action: 'regenerated', note: input.reason || undefined },
      };
    }
    case 'generation_failed': {
      if (actor.kind !== 'system') {
        return { allowed: false, reason: 'Generation state is driven by the drafting pipeline, not by lawyer action.' };
      }
      if (doc.status !== 'generating') {
        return { allowed: false, reason: `generation_failed requires a generating document (current: ${doc.status}).` };
      }
      return {
        allowed: true, nextStatus: doc.version > 1 ? 'needs_revision' : 'pending_generation',
        nextGenerationStatus: 'failed', invalidatesQc: false,
      };
    }
    case 'review_opened': {
      if (actor.kind !== 'system') return { allowed: false, reason: 'Review readiness is a system determination.' };
      if (doc.status !== 'generated') {
        return { allowed: false, reason: `review_opened applies to a generated document (current: ${doc.status}).` };
      }
      if (input.all) {
        const gate = dependenciesSatisfied(doc, input.all);
        if (!gate.satisfied) {
          return { allowed: false, reason: `Dependencies not yet satisfied: ${gate.unmet.join(', ')}.` };
        }
      }
      return { allowed: true, nextStatus: 'awaiting_review', invalidatesQc: false };
    }
    case 'approve': {
      if (actor.kind !== 'lawyer') return { allowed: false, reason: 'Only a lawyer can approve a bundle document.' };
      if (doc.status === 'approved') return { allowed: false, reason: 'Already approved — reopen it to review again.' };
      if (doc.status === 'excluded') return { allowed: false, reason: 'This document is excluded — reinstate it first (request a revision to bring it back into the workflow).' };
      if (doc.status !== 'generated' && doc.status !== 'awaiting_review') {
        return {
          allowed: false,
          reason:
            doc.status === 'needs_revision'
              ? 'A revision was requested on this document — regenerate it before approval. A document is never approved merely because it was generated.'
              : `Nothing to approve yet: the document is ${humanStatus(doc.status)}. Generation is not approval.`,
        };
      }
      if (input.all) {
        const gate = dependenciesSatisfied(doc, input.all);
        if (!gate.satisfied) {
          return {
            allowed: false,
            reason: `Its dependency document (${gate.unmet.join(', ')}) is not approved yet — the production order governs finalisation.`,
          };
        }
      }
      return {
        allowed: true,
        nextStatus: 'approved',
        // Approval is a DECISION the bundle QC reads (its completeness
        // check counts approved required documents), so the stored result
        // is stale until the next refresh re-runs it.
        invalidatesQc: true,
        approval: { approvedBy: actor.name, approvedById: actor.id ?? null, approvedAt: now },
      };
    }
    case 'exclude': {
      if (actor.kind !== 'lawyer') return { allowed: false, reason: 'Only a lawyer can exclude a bundle document.' };
      const decision = decideExclusion(doc, input);
      if (!decision.allowed) return { allowed: false, reason: decision.reason };
      const reason = String(input.reason || '').trim() || String(input.overrideJustification || '').trim();
      return {
        allowed: true,
        nextStatus: 'excluded',
        invalidatesQc: true,
        // An exclusion supersedes any earlier approval of this document.
        clearsApproval: true,
        exclusion: {
          excludedBy: actor.name, excludedById: actor.id ?? null, excludedAt: now,
          reason, override: decision.override,
        },
        history: { action: 'excluded', note: reason },
      };
    }
    case 'request_revision': {
      if (actor.kind !== 'lawyer') return { allowed: false, reason: 'Only a lawyer can request revisions.' };
      if (doc.status === 'pending_generation' || doc.status === 'generating') {
        return { allowed: false, reason: `Nothing produced to revise yet: the document is ${humanStatus(doc.status)}.` };
      }
      const note = String(input.reason || '').trim();
      if (note.length < 5) {
        return { allowed: false, reason: 'A revision request must say WHAT to revise — it becomes the revision history the next drafter reads.' };
      }
      // An EXCLUDED document is reinstated through the same door: the
      // revision request carries the reinstatement note (bundleReview's
      // "reinstate it" path) and the document re-enters the workflow at
      // needs_revision — its exclusion record stays in the history.
      const reinstated = doc.status === 'excluded';
      return {
        allowed: true,
        nextStatus: 'needs_revision',
        invalidatesQc: true,
        // A revision request voids approval: the document is no longer in
        // an approved state, so the approval bookkeeping must not survive.
        clearsApproval: true,
        history: reinstated ? { action: 'reinstated', note } : { action: 'revision_requested', note },
      };
    }
    case 'reopen': {
      if (actor.kind !== 'lawyer') return { allowed: false, reason: 'Only a lawyer can reopen an approved document.' };
      if (doc.status !== 'approved') {
        return { allowed: false, reason: `Reopen applies to an approved document (current: ${humanStatus(doc.status)}).` };
      }
      return {
        allowed: true,
        nextStatus: 'awaiting_review',
        invalidatesQc: true,
        history: { action: 'reopened', note: input.reason || undefined },
      };
    }
    default:
      return { allowed: false, reason: `Unknown bundle document action: ${action as string}` };
  }
}

export function humanStatus(status: BundleDocumentStatus): string {
  switch (status) {
    case 'pending_generation': return 'pending generation';
    case 'generating': return 'generating';
    case 'generated': return 'generated (not yet reviewable)';
    case 'awaiting_review': return 'awaiting lawyer review';
    case 'approved': return 'approved';
    case 'excluded': return 'excluded';
    case 'needs_revision': return 'awaiting revision';
  }
}

// ─── Planner mapping (the persistence boundary) ─────────────────────────────

/**
 * The planner's five-state vocabulary, derived from the persisted state.
 * bundleCompleteness() consumes EXACTLY this — its semantics (excluded
 * never satisfies a required document; approval without an approver is not
 * an approval) are preserved verbatim at the persistence boundary.
 */
export function plannerStatusOf(doc: BundleDocumentState): 'pending' | 'drafted' | 'approved' | 'excluded' {
  switch (doc.status) {
    case 'approved': return 'approved';
    case 'excluded': return 'excluded';
    case 'generated': case 'awaiting_review': case 'needs_revision': return 'drafted';
    default: return 'pending';
  }
}

export function toPlannerProgress(docs: BundleDocumentState[]): BundleProgress {
  const progress: BundleProgress = {};
  for (const doc of docs) {
    const plannerStatus = plannerStatusOf(doc);
    progress[doc.docKey] = {
      status: plannerStatus,
      draftKey: doc.draftKey || undefined,
      version: doc.version,
      approvedBy: doc.status === 'approved' ? (doc.approvedBy || undefined) : undefined,
      approvedAt: doc.status === 'approved' && doc.approvedAt ? new Date(doc.approvedAt).toISOString() : undefined,
      excludedBy: doc.status === 'excluded' ? (doc.excludedBy || undefined) : undefined,
      excludedReason: doc.status === 'excluded' ? (doc.exclusionReason || undefined) : undefined,
    };
  }
  return progress;
}

// ─── Completion snapshot ────────────────────────────────────────────────────

export interface BundleCompletionSnapshot {
  /** Planner truth: every required document APPROVED (excluded ≠ satisfied). */
  complete: boolean;
  missingRequired: string[];
  /** Required documents carrying a recorded exclusion override (still outstanding). */
  requiredExcluded: Array<{ key: string; justification: string; by: string; at: number }>;
  unapproved: string[];
  outstandingConditional: string[];
  counts: {
    total: number;
    required: number;
    conditional: number;
    optional: number;
    generated: number;        // generated + awaiting_review (content exists, undecided)
    awaitingReview: number;
    approved: number;
    excluded: number;
    needsRevision: number;
    outstandingMandatory: number; // required docs not approved (incl. excluded-required)
  };
  computedAt: number;
}

/** The persistent progress calculation — the one source the UI and the Convex layer share.
 *  The satisfaction truth (missingRequired / unapproved / outstandingConditional) comes from
 *  the planner's OWN bundleCompleteness() — this module never re-derives it. */
export function computeCompletion(
  plan: Pick<ProceduralBundlePlan, 'requiredKeys' | 'conditionalKeys' | 'optionalKeys'>,
  docs: BundleDocumentState[],
  now: number,
): BundleCompletionSnapshot {
  const byKey = new Map(docs.map((d) => [d.docKey, d]));
  // bundleCompleteness() reads only requiredKeys/conditionalKeys off the plan —
  // cast to its own parameter type rather than pretending we have the full plan.
  const plannerTruth = bundleCompleteness(
    plan as unknown as Parameters<typeof bundleCompleteness>[0],
    toPlannerProgress(docs),
  );
  const missingRequired = plannerTruth.missingRequired;
  const unapproved = docs
    .filter((d) => plannerStatusOf(d) === 'drafted')
    .map((d) => d.docKey);
  const outstandingConditional = (plan.conditionalKeys || []).filter((key) => {
    const d = byKey.get(key);
    return !d || (d.status !== 'approved' && d.status !== 'excluded');
  });
  const requiredExcluded = docs
    .filter((d) => d.requirement === 'required' && d.status === 'excluded')
    .map((d) => ({
      key: d.docKey,
      justification: d.overrideJustification || d.exclusionReason || '',
      by: d.excludedBy || '',
      at: d.excludedAt || 0,
    }));

  const count = (fn: (d: BundleDocumentState) => boolean) => docs.filter(fn).length;
  const counts = {
    total: docs.length,
    required: count((d) => d.requirement === 'required'),
    conditional: count((d) => d.requirement === 'conditional'),
    optional: count((d) => d.requirement === 'optional'),
    generated: count((d) => d.status === 'generated' || d.status === 'awaiting_review'),
    awaitingReview: count((d) => d.status === 'awaiting_review'),
    approved: count((d) => d.status === 'approved'),
    excluded: count((d) => d.status === 'excluded'),
    needsRevision: count((d) => d.status === 'needs_revision'),
    outstandingMandatory: missingRequired.length,
  };

  return {
    complete: missingRequired.length === 0,
    missingRequired,
    requiredExcluded,
    unapproved,
    outstandingConditional,
    counts,
    computedAt: now,
  };
}

/**
 * Bundle status is DERIVED (never declared): completed only when the
 * completion snapshot says complete AND no required document carries an
 * unresolved exclusion override (invariant: "the bundle must not be marked
 * complete if a mandatory document remains outstanding or unresolved").
 */
export function deriveBundleStatus(snapshot: BundleCompletionSnapshot): BundleWorkflowStatus {
  return snapshot.complete && snapshot.requiredExcluded.length === 0 ? 'completed' : 'active';
}

// ─── QC invalidation ────────────────────────────────────────────────────────

/**
 * The bundle's stored QC result is stale when any lawyer decision after the
 * QC run changed a document (revision/reopen/exclude). The Convex layer
 * bumps qcVersion on such transitions and stamps qcVersionAtReview at the
 * next QC run; the UI presents a stale result as PENDING RE-RUN, never as
 * current.
 */
export function qcIsStale(header: Pick<BundleHeaderState, 'qcVersion' | 'qcStale'>, docs: BundleDocumentState[]): boolean {
  if (header.qcStale) return true;
  return docs.some((d) => (d.qcVersionAtReview ?? 0) < header.qcVersion);
}

/** Which documents were touched since the QC run — the targeted re-run scope. */
export function qcAffectedDocuments(header: Pick<BundleHeaderState, 'qcVersion'>, docs: BundleDocumentState[]): string[] {
  return docs.filter((d) => (d.qcVersionAtReview ?? 0) < header.qcVersion).map((d) => d.docKey);
}

// ─── Plan → persisted rows ──────────────────────────────────────────────────

export interface SpecRowInput {
  spec: BundleDocumentSpec;
  now: number;
}

/** Flatten a plan spec into the initial persisted document row (pure).
 *  Production/filing positions are carried by the Convex row itself. */
export function initialDocumentState(input: SpecRowInput): BundleDocumentState {
  const { spec, now } = input;
  return {
    docKey: spec.key,
    documentType: spec.documentType,
    status: 'pending_generation',
    generationStatus: 'not_started',
    version: 0,
    requirement: spec.requirement,
    dependsOn: [...spec.dependsOn],
    documentId: null,
    draftKey: null,
    approvedBy: null,
    approvedById: null,
    approvedAt: null,
    excludedBy: null,
    excludedById: null,
    excludedAt: null,
    exclusionReason: null,
    overrideJustification: null,
    revisionNote: null,
    revisionHistory: [],
    qcVersionAtReview: null,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * The next documents that may be GENERATED, in production order — mirrors
 * the planner's nextDraftable() over the PERSISTED state (dependencies
 * satisfied; excluded non-required deps satisfy; approved/excluded docs are
 * done).
 */
export function nextGeneratable(docs: BundleDocumentState[], specs: readonly BundleDocumentSpec[]): string[] {
  const specByKey = new Map(specs.map((s) => [s.key, s]));
  const satisfied = (key: string): boolean => {
    const d = docs.find((x) => x.docKey === key);
    if (!d) return false;
    if (d.status === 'approved') return true;
    if (d.status === 'excluded') return d.requirement !== 'required';
    return false;
  };
  const ordered = specs
    .slice()
    .sort((a, b) => {
      // Stable topological order by dependency depth, declaration order as tiebreak.
      const depth = (s: BundleDocumentSpec, seen = new Set<string>()): number => {
        if (!s.dependsOn.length || seen.has(s.key)) return 0;
        seen.add(s.key);
        return 1 + Math.max(0, ...s.dependsOn.map((k) => {
          const dep = specByKey.get(k);
          return dep ? depth(dep, seen) : 0;
        }));
      };
      return depth(a) - depth(b);
    });
  return ordered
    .filter((s) => {
      const d = docs.find((x) => x.docKey === s.key);
      if (!d) return false;
      if (d.status === 'approved' || d.status === 'excluded') return false;
      if (d.status === 'generating') return false;
      // generated/awaiting_review content exists and awaits a decision; a
      // needs_revision document is explicitly awaiting REGENERATION and
      // must stay in the production queue (otherwise a revision request
      // would strand it).
      if (d.status === 'generated' || d.status === 'awaiting_review') return false;
      return s.dependsOn.every(satisfied);
    })
    .map((s) => s.key);
}

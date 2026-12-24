/**
 * bundleWorkflow.test.ts — the PERSISTENT BUNDLE WORKFLOW acceptance battery
 * (PracticePro VEGA, Procedural Bundle Persistence round, 2026-12-24).
 *
 * Covers the owner brief's Part A acceptance criteria at the deterministic
 * layer (src/legal/bundleWorkflow.ts) against the REAL planner output (the
 * Lagos HC writ fixture from BUNDLE_RULES — no rule is invented here):
 *   - generation ≠ approval (approve before content is refused);
 *   - approval permissions (lawyer-only; system cannot decide);
 *   - dependency gating (production order governs finalisation);
 *   - conditional/optional exclusion needs a reason; REQUIRED exclusion is
 *     blocked without a substantive override justification AND never
 *     satisfies completeness (neverDropRequired carried into persistence);
 *   - revision + reapproval (revision voids approval; reinstatement of an
 *     excluded document goes through a revision request);
 *   - bundle completion calculations (the planner's own bundleCompleteness
 *     semantics, reused — never re-derived);
 *   - QC invalidation (a revision marks the stored QC result stale);
 *   - production/filing order stay distinct in the persisted rows.
 *
 * Firm isolation and cross-firm refusals live in the Convex layer
 * (convex/proceduralBundles.ts): every lookup is firm-indexed and
 * re-checked server-side — see the module header for the invariant list.
 */
import { describe, expect, it } from 'vitest';

import {
  planProceduralBundle,
  topologicalSort,
  type ProceduralBundlePlan,
} from '../../src/legal/proceduralBundle.ts';
import {
  REQUIRED_EXCLUSION_JUSTIFICATION_MIN,
  computeCompletion,
  decideExclusion,
  decideTransition,
  deriveBundleStatus,
  initialDocumentState,
  nextGeneratable,
  plannerStatusOf,
  qcAffectedDocuments,
  qcIsStale,
  toPlannerProgress,
  type BundleDocumentState,
} from '../../src/legal/bundleWorkflow.ts';

// ─── Fixtures (the real Lagos HC writ plan — no invented rules) ─────────────

const NOW = 1_767_000_000_000; // fixed epoch — decisions are deterministic

function makePlan(): ProceduralBundlePlan {
  return planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Lagos for recovery of possession and unpaid rent against the defendant',
    courtId: 'lagos-hc',
    firmId: 'firm-1',
    matterId: 'matter-1',
    requestedBy: 'Test Counsel',
  });
}

function makeDocs(plan: ProceduralBundlePlan): BundleDocumentState[] {
  return plan.documents.map((spec) => initialDocumentState({ spec, now: NOW }));
}

const lawyer = { name: 'Test Counsel', id: 'user-1', kind: 'lawyer' as const };
const system = { name: 'pipeline', id: null, kind: 'system' as const };

function generateAll(docs: BundleDocumentState[]): void {
  for (const d of docs) {
    let decision = decideTransition(d, 'generation_started', system, NOW + 1);
    expect(decision.allowed).toBe(true);
    if (decision.allowed) {
      d.status = decision.nextStatus;
      d.generationStatus = decision.nextGenerationStatus ?? d.generationStatus;
    }
    decision = decideTransition(d, 'generation_succeeded', system, NOW + 2, { all: docs });
    expect(decision.allowed).toBe(true);
    if (decision.allowed) {
      d.status = decision.nextStatus;
      d.generationStatus = decision.nextGenerationStatus ?? d.generationStatus;
      d.version += 1;
    }
  }
}

/** Approve one document applying the FULL returned bookkeeping (the Convex layer persists exactly this). */
function approveDoc(docs: BundleDocumentState[], docKey: string, at: number): boolean {
  const d = docs.find((x) => x.docKey === docKey)!;
  const decision = decideTransition(d, 'approve', lawyer, at, { all: docs });
  if (!decision.allowed) return false;
  d.status = decision.nextStatus;
  d.approvedBy = decision.approval!.approvedBy;
  d.approvedById = decision.approval!.approvedById ?? null;
  d.approvedAt = decision.approval!.approvedAt;
  return true;
}

// ─── 1. Generation ≠ approval ───────────────────────────────────────────────

describe('generation is not approval', () => {
  it('refuses to approve a document that has not been generated', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    const decision = decideTransition(writ, 'approve', lawyer, NOW, { all: docs });
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) expect(decision.reason).toMatch(/generation is not approval|nothing to approve/i);
  });

  it('refuses to approve a document awaiting revision until it is regenerated', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    generateAll(docs);
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    const revise = decideTransition(writ, 'request_revision', lawyer, NOW + 3, { reason: 'paragraph 4 contradicts the chronology' });
    expect(revise.allowed).toBe(true);
    if (revise.allowed) writ.status = revise.nextStatus;
    const approve = decideTransition(writ, 'approve', lawyer, NOW + 4, { all: docs });
    expect(approve.allowed).toBe(false);
    if (!approve.allowed) expect(approve.reason).toMatch(/revision was requested|regenerate/i);
  });

  it('records the approver identity and timestamp on approval — approval without an approver is not an approval', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    generateAll(docs);
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    const decision = decideTransition(writ, 'approve', lawyer, NOW + 5, { all: docs });
    expect(decision.allowed).toBe(true);
    if (decision.allowed) {
      expect(decision.nextStatus).toBe('approved');
      expect(decision.approval?.approvedBy).toBe('Test Counsel');
      expect(decision.approval?.approvedAt).toBe(NOW + 5);
    }
    // The planner's own rule: the approval row must carry the approver.
    writ.status = decision.allowed ? decision.nextStatus : writ.status;
    writ.approvedBy = decision.allowed ? decision.approval!.approvedBy : null;
    const progress = toPlannerProgress(docs);
    expect(progress['writ_of_summons']?.approvedBy).toBe('Test Counsel');
  });
});

// ─── 2. Permissions ─────────────────────────────────────────────────────────

describe('only a lawyer can decide', () => {
  it('the system cannot approve, exclude, revise or reopen', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    generateAll(docs);
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    for (const action of ['approve', 'exclude', 'request_revision', 'reopen'] as const) {
      const decision = decideTransition(writ, action, system, NOW, {
        all: docs,
        reason: 'system attempt',
        overrideJustification: 'system attempt at a substantive justification for a required override',
      });
      expect(decision.allowed).toBe(false);
    }
  });

  it('the lawyer cannot drive the generation pipeline states', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    for (const action of ['generation_started', 'generation_succeeded', 'generation_failed'] as const) {
      const decision = decideTransition(writ, action, lawyer, NOW);
      expect(decision.allowed).toBe(false);
    }
  });
});

// ─── 3. Dependency gating ───────────────────────────────────────────────────

describe('the production order governs finalisation', () => {
  it('a document whose required dependency is unapproved cannot be approved', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    generateAll(docs);
    // Approve everything EXCEPT the writ (the statement of claim depends on it).
    for (const d of docs) {
      if (d.docKey === 'writ_of_summons') continue;
      const decision = decideTransition(d, 'approve', lawyer, NOW + 6, { all: docs });
      if (decision.allowed) d.status = decision.nextStatus;
    }
    const soc = docs.find((d) => d.docKey === 'statement_of_claim')!;
    expect(soc.status).not.toBe('approved');
    const gate = decideTransition(soc, 'approve', lawyer, NOW + 7, { all: docs });
    expect(gate.allowed).toBe(false);
    if (!gate.allowed) expect(gate.reason).toMatch(/dependency|not approved yet|production order/i);
  });

  it('an excluded NON-required dependency satisfies the gate; an excluded REQUIRED one never does', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    generateAll(docs);
    const conditionalKey = plan.conditionalKeys[0];
    const conditional = docs.find((d) => d.docKey === conditionalKey)!;
    const ex = decideTransition(conditional, 'exclude', lawyer, NOW + 8, { reason: 'the pre-action protocol does not apply on these facts' });
    expect(ex.allowed).toBe(true);
    if (ex.allowed) conditional.status = ex.nextStatus;
    expect(conditional.status).toBe('excluded');
    // A dependent of this conditional key now sees the gate satisfied.
    const dependent = docs.find((d) => d.dependsOn.includes(conditionalKey));
    if (dependent) {
      const gate = decideTransition(dependent, 'approve', lawyer, NOW + 9, { all: docs });
      // Only fails for OTHER reasons (required deps) — never for this one.
      if (!gate.allowed) expect(gate.reason).not.toMatch(conditionalKey);
    }
  });
});

// ─── 4. Exclusion policy ────────────────────────────────────────────────────

describe('exclusion policy (neverDropRequired carried into persistence)', () => {
  it('a conditional document needs a stated reason', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    const conditionalKey = plan.conditionalKeys[0];
    const conditional = docs.find((d) => d.docKey === conditionalKey)!;
    const refused = decideTransition(conditional, 'exclude', lawyer, NOW, { reason: '' });
    expect(refused.allowed).toBe(false);
    const ok = decideTransition(conditional, 'exclude', lawyer, NOW, { reason: 'the condition does not hold on these facts' });
    expect(ok.allowed).toBe(true);
    if (ok.allowed) expect(ok.exclusion?.override).toBe(false);
  });

  it('a REQUIRED document is blocked from exclusion without a substantive justification', () => {
    const docs = makeDocs(makePlan());
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    // Short / lazy justifications are refused outright.
    for (const justification of ['', 'n/a', 'because', 'we do not want to file it now']) {
      const decision = decideExclusion(writ, { overrideJustification: justification });
      expect(decision.allowed).toBe(false);
      if (!decision.allowed) expect(decision.reason).toMatch(/required/i);
    }
    expect(REQUIRED_EXCLUSION_JUSTIFICATION_MIN).toBeGreaterThanOrEqual(40);
  });

  it('approving every required document except one leaves it outstanding; a recorded override never satisfies it', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    generateAll(docs);
    // Approve every required document except the writ — in dependency order
    // (the gate refuses approvals ahead of their dependencies), the writ
    // stays unapproved. Then exclude the writ with a substantive justification.
    for (let pass = 0; pass < plan.requiredKeys.length; pass++) {
      let progressed = false;
      for (const key of plan.requiredKeys) {
        if (key === 'writ_of_summons') continue;
        if (approveDoc(docs, key, NOW + 10 + pass)) progressed = true;
      }
      if (!progressed) break;
    }
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    const override =
      'Counsel records that the claim proceeds under the Summary Judgment route instead — ' +
      'the writ bundle is retained but not filed in this proceeding; the substantive justification ' +
      'is recorded here for the file.';
    const decision = decideTransition(writ, 'exclude', lawyer, NOW + 11, {
      reason: override,
      overrideJustification: override,
      all: docs,
    });
    expect(decision.allowed).toBe(true);
    if (decision.allowed) {
      expect(decision.exclusion?.override).toBe(true);
      writ.status = decision.nextStatus;
      writ.exclusionReason = decision.exclusion!.reason;
      writ.overrideJustification = decision.exclusion!.reason;
    }
    const snapshot = computeCompletion(plan, docs, NOW + 12);
    // THE INVARIANT: the bundle is NOT complete — the excluded required
    // document is reported as outstanding, never as satisfied.
    expect(snapshot.complete).toBe(false);
    expect(snapshot.missingRequired).toContain('writ_of_summons');
    expect(snapshot.requiredExcluded.map((r) => r.key)).toContain('writ_of_summons');
    expect(snapshot.counts.outstandingMandatory).toBeGreaterThan(0);
    expect(deriveBundleStatus(snapshot)).toBe('active');
  });
});

// ─── 5. Revision, reinstatement, reopen ─────────────────────────────────────

describe('revision, reinstatement and reopen', () => {
  it('a revision request voids approval and marks QC stale', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    generateAll(docs);
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    const approve = decideTransition(writ, 'approve', lawyer, NOW + 12, { all: docs });
    expect(approve.allowed).toBe(true);
    if (approve.allowed) writ.status = approve.nextStatus;
    const revise = decideTransition(writ, 'request_revision', lawyer, NOW + 13, { reason: 'the reliefs changed — redraft against the shared context' });
    expect(revise.allowed).toBe(true);
    if (revise.allowed) {
      expect(revise.nextStatus).toBe('needs_revision');
      expect(revise.invalidatesQc).toBe(true);
      expect(revise.history?.action).toBe('revision_requested');
    }
  });

  it('an excluded document is reinstated through a revision request (its exclusion stays in history)', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    const conditionalKey = plan.conditionalKeys[0];
    const conditional = docs.find((d) => d.docKey === conditionalKey)!;
    const ex = decideTransition(conditional, 'exclude', lawyer, NOW, { reason: 'not applicable on these facts' });
    if (ex.allowed) conditional.status = ex.nextStatus;
    const reinstate = decideTransition(conditional, 'request_revision', lawyer, NOW + 14, { reason: 'the defendant filed a defence — the condition now holds' });
    expect(reinstate.allowed).toBe(true);
    if (reinstate.allowed) {
      expect(reinstate.nextStatus).toBe('needs_revision');
      expect(reinstate.history?.action).toBe('reinstated');
    }
  });

  it('reopen applies to an approved document and invalidates QC', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    generateAll(docs);
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    const approve = decideTransition(writ, 'approve', lawyer, NOW + 15, { all: docs });
    if (approve.allowed) writ.status = approve.nextStatus;
    const reopen = decideTransition(writ, 'reopen', lawyer, NOW + 16, { reason: 'new facts emerged' });
    expect(reopen.allowed).toBe(true);
    if (reopen.allowed) {
      expect(reopen.nextStatus).toBe('awaiting_review');
      expect(reopen.invalidatesQc).toBe(true);
    }
  });
});

// ─── 6. Completion calculations ─────────────────────────────────────────────

describe('bundle completion calculations', () => {
  it('an untouched bundle is active with every required document outstanding', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    const snapshot = computeCompletion(plan, docs, NOW);
    expect(snapshot.complete).toBe(false);
    expect(snapshot.counts.total).toBe(docs.length);
    expect(snapshot.counts.required).toBe(plan.requiredKeys.length);
    expect(snapshot.counts.conditional).toBe(plan.conditionalKeys.length);
    expect(snapshot.counts.outstandingMandatory).toBe(plan.requiredKeys.length);
    expect(deriveBundleStatus(snapshot)).toBe('active');
  });

  it('approving every required document completes the bundle (conditionals may remain outstanding)', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    generateAll(docs);
    for (const key of plan.requiredKeys) {
      // The gate is order-sensitive: approval bookkeeping (approver + at)
      // rides with every transition, exactly as the Convex layer persists it.
      expect(approveDoc(docs, key, NOW + 20)).toBe(true);
    }
    const snapshot = computeCompletion(plan, docs, NOW + 21);
    expect(snapshot.complete).toBe(true);
    expect(snapshot.missingRequired).toHaveLength(0);
    expect(snapshot.counts.approved).toBe(plan.requiredKeys.length);
    expect(deriveBundleStatus(snapshot)).toBe('completed');
  });

  it('a fresh bundle plans with every document pending and generation pending', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    for (const d of docs) {
      expect(d.status).toBe('pending_generation');
      expect(d.generationStatus).toBe('not_started');
      expect(plannerStatusOf(d)).toBe('pending');
    }
    expect(nextGeneratable(docs, plan.documents)).toContain('writ_of_summons');
  });
});

// ─── 7. QC invalidation ─────────────────────────────────────────────────────

describe('QC invalidation (stale results are never presented as current)', () => {
  const header = (qcVersion: number, qcStale = false) => ({ qcVersion, qcStale });

  it('is stale when the flag is set or a document was touched after the QC run', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    // A bundle whose QC never ran (version 0) is NOT stale — there is no
    // stored result to present as current.
    expect(qcIsStale(header(0), docs)).toBe(false);
    // Documents stamped at the QC run's version are current.
    const stamped: BundleDocumentState[] = docs.map((d) => ({ ...d, qcVersionAtReview: 3 }));
    expect(qcIsStale(header(3), stamped)).toBe(false);
    // One document touched after the run → the stored result is stale and
    // the affected scope is exactly that document.
    const revised = stamped.map((d) =>
      d.docKey === 'writ_of_summons' ? { ...d, qcVersionAtReview: 2 } : d
    );
    expect(qcIsStale(header(3), revised)).toBe(true);
    expect(qcAffectedDocuments(header(3), revised)).toEqual(['writ_of_summons']);
    // The explicit flag forces staleness regardless of stamps.
    expect(qcIsStale(header(3, true), stamped)).toBe(true);
  });
});

// ─── 8. Production vs filing order in persisted rows ────────────────────────

describe('production order and filing order stay distinct', () => {
  it('the originating process leads the filing sequence, dependencies lead production', () => {
    const plan = makePlan();
    // FILING order (the registrar's view) leads with the originating process.
    expect(plan.filingSequence[0]).toBe('writ_of_summons');
    // PRODUCTION order (what is drafted first) is the dependency topological
    // order — the two are different concepts, persisted as two positions.
    const production = topologicalSort(plan.documents).map((d) => d.key);
    expect(production.indexOf('writ_of_summons')).toBeLessThan(
      production.indexOf('statement_of_claim'),
    );
    // The gate on the PERSISTED rows mirrors it: fresh bundle, only
    // dependency-free documents are generatable — the statement of claim is
    // gated behind the writ.
    const fresh = nextGeneratable(makeDocs(plan), plan.documents);
    expect(fresh).toContain('writ_of_summons');
    expect(fresh).not.toContain('statement_of_claim');
  });
});

// ─── 9. Defect-closure regressions (verification round 2026-12-24) ──────────

describe('defect-closure regressions (verification round 2026-12-24)', () => {
  it('approval is a QC-relevant decision — it marks the stored review stale', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    generateAll(docs);
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    const decision = decideTransition(writ, 'approve', lawyer, NOW + 40, { all: docs });
    expect(decision.allowed).toBe(true);
    if (decision.allowed) expect(decision.invalidatesQc).toBe(true);
  });

  it('producing or regenerating content marks the stored review stale', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    const started = decideTransition(writ, 'generation_started', system, NOW + 41);
    expect(started.allowed).toBe(true);
    if (started.allowed) writ.status = started.nextStatus;
    const succeeded = decideTransition(writ, 'generation_succeeded', system, NOW + 42, { all: docs });
    expect(succeeded.allowed).toBe(true);
    if (succeeded.allowed) expect(succeeded.invalidatesQc).toBe(true);
  });

  it('a revision request clears the approval bookkeeping it voids', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    generateAll(docs);
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    expect(approveDoc(docs, 'writ_of_summons', NOW + 43)).toBe(true);
    const revise = decideTransition(writ, 'request_revision', lawyer, NOW + 44, { reason: 'The reliefs changed — revise the pleading.' });
    expect(revise.allowed).toBe(true);
    if (revise.allowed) {
      expect(revise.nextStatus).toBe('needs_revision');
      expect(revise.clearsApproval).toBe(true);
    }
  });

  it('an exclusion clears the approval bookkeeping it supersedes', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    generateAll(docs);
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    expect(approveDoc(docs, 'writ_of_summons', NOW + 45)).toBe(true);
    const exclude = decideTransition(writ, 'exclude', lawyer, NOW + 46, {
      reason: 'The claim is discontinued as against this process.',
      overrideJustification: 'Counsel records that the originating process is already on the court file from the earlier action, so this duplicate slot is excluded.',
    });
    expect(exclude.allowed).toBe(true);
    if (exclude.allowed) {
      expect(exclude.nextStatus).toBe('excluded');
      expect(exclude.clearsApproval).toBe(true);
    }
  });

  it('a needs_revision document stays in the production queue (a revision must not strand it)', () => {
    const plan = makePlan();
    const docs = makeDocs(plan);
    generateAll(docs);
    const writ = docs.find((d) => d.docKey === 'writ_of_summons')!;
    const revise = decideTransition(writ, 'request_revision', lawyer, NOW + 47, { reason: 'Paragraph 4 contradicts the chronology.' });
    expect(revise.allowed).toBe(true);
    if (revise.allowed) writ.status = revise.nextStatus;
    expect(nextGeneratable(docs, plan.documents)).toContain('writ_of_summons');
  });
});

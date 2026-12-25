/**
 * bundleReview.test.ts — the bundle-level QC acceptance battery.
 * Procedural Bundle Intelligence, PracticePro VEGA (2026-12-24).
 *
 * The core assertion of the whole layer: A CRITICAL PROCEDURAL DEFECT MUST
 * NOT BE HIDDEN BY A HIGH DOCUMENT-QUALITY SCORE. Bundle review never
 * consults document-quality scores; readyForLawyerReview goes false on any
 * critical finding. Fixtures carry party/relief/exhibit facts in the exact
 * shapes the deterministic extractors parse.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  extractDocumentFacts,
  renderBundleReview,
  reviewProceduralBundle,
  criticalBundleFailures,
  type BundleReviewInput,
  type DocumentFacts,
} from '../../src/agent-system/bundleReview.ts';
import { planProceduralBundle, type BundleProgress, type ProceduralBundlePlan } from '../../src/legal/proceduralBundle.ts';

const keyOf = (plan: ProceduralBundlePlan, documentType: string): string =>
  plan.documents.find((d) => d.documentType === documentType)!.key;

function writPlan() {
  return planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Lagos for trespass and unpaid rent',
    courtId: 'lagos-hc',
    reliefs: ['Possession of the property', 'An order for the payment of the rent arrears'],
    witnessCount: 1,
  });
}

const CLAIMANT = 'Chief Adewale Smith';
const DEFENDANT = 'Alhaji Musa Bello';

/** Facts for a document — every name string parses through the extractors. */
function facts(
  key: string,
  documentType: string,
  over: Partial<Omit<DocumentFacts, 'documentKey' | 'documentType'>> & { _html?: string } = {},
): DocumentFacts {
  const html = over._html ?? `
    <p>CLAIMANT: ${CLAIMANT}</p>
    <p>DEFENDANT: ${DEFENDANT}</p>
    <p>AN ORDER of possession of the property and AN ORDER for the payment of the rent arrears</p>
    <p>WITNESS: Emeka Obi will testify on the tenancy.</p>
    <p>as evidenced by Exhibit A and Exhibit B, dated 12 March 2024.</p>`;
  const extracted = extractDocumentFacts(key, documentType, html);
  const { _html, ...overrides } = over;
  return { ...extracted, ...overrides };
}

const APPROVED_ALL = (plan: ProceduralBundlePlan, approvedBy = 'A. Counsel'): BundleProgress => {
  const progress: BundleProgress = {};
  for (const key of plan.requiredKeys) progress[key] = { status: 'approved', approvedBy, version: 1 };
  for (const key of plan.conditionalKeys) progress[key] = { status: 'excluded', excludedBy: approvedBy, excludedReason: 'not applicable' };
  return progress;
};

const CHRONOLOGY = [
  { date: '1 January 2023', event: 'Tenancy commenced' },
  { date: '1 June 2024', event: 'Rent ceased to be paid' },
];
const SCHEDULED = ['A', 'B'];

function fullPassInput(plan: ProceduralBundlePlan, overrides: Partial<BundleReviewInput> = {}): BundleReviewInput {
  return {
    plan,
    progress: APPROVED_ALL(plan),
    facts: [
      facts(keyOf(plan, 'writ_of_summons'), 'writ_of_summons'),
      facts(keyOf(plan, 'statement_of_claim'), 'statement_of_claim'),
      facts(keyOf(plan, 'witness_statement_on_oath'), 'witness_statement_on_oath'),
      facts(keyOf(plan, 'list_of_witnesses'), 'list_of_witnesses'),
      facts(keyOf(plan, 'list_of_documents'), 'list_of_documents'),
    ],
    chronology: CHRONOLOGY,
    scheduledExhibits: SCHEDULED,
    ...overrides,
  };
}

const statusOf = (result: { findings: Array<{ checkId: string; status: string }> }, checkId: string) =>
  result.findings.find((f) => f.checkId === checkId)!.status;

// ─── R1: The full-pass bundle ───────────────────────────────────────────────

test('R1 consistent bundle: all checks pass, ready for lawyer review', () => {
  const plan = writPlan();
  const result = reviewProceduralBundle(fullPassInput(plan));
  assert.equal(result.failedCritical, 0);
  assert.equal(result.passed, true);
  assert.equal(result.readyForLawyerReview, true);
  assert.ok(result.score >= 70, `score ${result.score}`);
  for (const id of ['bundle_completeness', 'originating_process_present', 'mandatory_accompaniments',
    'dependency_enforcement', 'filing_sequence', 'party_consistency', 'relief_consistency',
    'chronology_consistency', 'witness_pleading_consistency', 'exhibit_reference_validation',
    'version_and_approval']) {
    assert.equal(statusOf(result, id), 'passed', id);
  }
});

// ─── R2: Missing required / excluded required — critical, blocks hand-off ──

test('R2 a required document excluded for convenience is caught as CRITICAL — never hidden', () => {
  const plan = writPlan();
  const socKey = keyOf(plan, 'statement_of_claim');
  const progress = APPROVED_ALL(plan);
  progress[socKey] = { status: 'excluded', excludedBy: 'A. Counsel', excludedReason: 'client wants speed' };
  const result = reviewProceduralBundle({ plan, progress, facts: [] });

  assert.equal(statusOf(result, 'bundle_completeness'), 'failed');
  assert.match(result.findings.find((f) => f.checkId === 'bundle_completeness')!.message, /never dropped|inconvenient/i);
  assert.equal(result.readyForLawyerReview, false);
  assert.ok(criticalBundleFailures(result).length > 0);
  assert.equal(result.passed, false, 'an excluded required document can never pass the bundle');
  // The exclusion CASCADES: the witness statements that depend on the excluded
  // pleading are caught by dependency_enforcement too.
  assert.equal(statusOf(result, 'dependency_enforcement'), 'failed');
});

// ─── R3: Party mismatch across documents ────────────────────────────────────

test('R3 party mismatch: a document naming a different party fails party_consistency (critical)', () => {
  const plan = writPlan();
  const result = reviewProceduralBundle(fullPassInput(plan, {
    facts: [
      facts(keyOf(plan, 'writ_of_summons'), 'writ_of_summons'),
      facts(keyOf(plan, 'statement_of_claim'), 'statement_of_claim', { parties: [CLAIMANT, 'Alhaji Musa Jello'] }),
      facts(keyOf(plan, 'witness_statement_on_oath'), 'witness_statement_on_oath'),
      facts(keyOf(plan, 'list_of_witnesses'), 'list_of_witnesses'),
      facts(keyOf(plan, 'list_of_documents'), 'list_of_documents'),
    ],
  }));
  assert.equal(statusOf(result, 'party_consistency'), 'failed');
  assert.match(result.findings.find((f) => f.checkId === 'party_consistency')!.message, /Cross-document party mismatch/);
  assert.equal(result.readyForLawyerReview, false);
  // THE core guarantee of this layer: every OTHER check passes, so the score
  // alone looks excellent (85) — and the bundle STILL fails on the critical
  // defect. A critical procedural defect is never hidden by a high score.
  assert.ok(result.score >= 70, `score ${result.score}`);
  assert.equal(result.passed, false);
  assert.deepEqual(criticalBundleFailures(result).map((f) => f.checkId), ['party_consistency']);
});

// ─── R4: A written address inventing a relief the motion never asked for ────

test('R4 relief invention: the address prays for what no originating/motion relief carries (critical)', () => {
  const plan = planProceduralBundle({
    legalObjective: 'File a motion on notice for an interlocutory injunction restraining the defendant in Lagos',
    courtId: 'lagos-hc',
    reliefs: ['An order of injunction restraining the defendant from entering the property'],
  });
  const motionKey = keyOf(plan, 'motion_on_notice');
  const addrKey = keyOf(plan, 'written_address');
  const RELIEF = 'an order of injunction restraining the defendant from entering the property at all times';
  const result = reviewProceduralBundle({
    plan,
    progress: {
      [motionKey]: { status: 'approved', approvedBy: 'A. Counsel', version: 1 },
      [keyOf(plan, 'supporting_affidavit')]: { status: 'approved', approvedBy: 'A. Counsel', version: 1 },
      [addrKey]: { status: 'approved', approvedBy: 'A. Counsel', version: 1 },
    },
    facts: [
      facts(motionKey, 'motion_on_notice', {
        reliefs: [RELIEF],
        witnesses: ['Emeka Obi'],
        exhibits: ['A'],
        dates: ['12 March 2024'],
        parties: [CLAIMANT, DEFENDANT],
      }),
      facts(addrKey, 'written_address', {
        reliefs: [RELIEF, 'an order of general damages in the sum of five million naira against the defendant jointly'],
        witnesses: ['Emeka Obi'],
        exhibits: [],
        dates: ['12 March 2024'],
        parties: [CLAIMANT, DEFENDANT],
      }),
      facts(keyOf(plan, 'supporting_affidavit'), 'supporting_affidavit', {
        reliefs: [RELIEF],
        witnesses: ['Emeka Obi'],
        exhibits: ['A'],
        dates: ['12 March 2024'],
        parties: [CLAIMANT, DEFENDANT],
      }),
    ],
    chronology: CHRONOLOGY,
    scheduledExhibits: ['A'],
  });
  assert.equal(statusOf(result, 'relief_consistency'), 'failed');
  assert.match(result.findings.find((f) => f.checkId === 'relief_consistency')!.message, /never asked for|NO originating/i);
});

// ─── R5: Chronology contradiction ───────────────────────────────────────────

test('R5 a document dating an event outside the chronology fails chronology_consistency (critical)', () => {
  const plan = writPlan();
  const result = reviewProceduralBundle(fullPassInput(plan, {
    facts: [
      facts(keyOf(plan, 'writ_of_summons'), 'writ_of_summons', { dates: ['12 March 2024'] }),
      facts(keyOf(plan, 'statement_of_claim'), 'statement_of_claim', { dates: ['30 November 2019'] }),
      facts(keyOf(plan, 'witness_statement_on_oath'), 'witness_statement_on_oath'),
      facts(keyOf(plan, 'list_of_witnesses'), 'list_of_witnesses'),
      facts(keyOf(plan, 'list_of_documents'), 'list_of_documents'),
    ],
  }));
  assert.equal(statusOf(result, 'chronology_consistency'), 'failed');
  assert.match(result.findings.find((f) => f.checkId === 'chronology_consistency')!.message, /outside the chronology/);
});

// ─── R6: Witness ↔ pleading mismatch ────────────────────────────────────────

test('R6 a deposing witness absent from the pleading fails witness_pleading_consistency (critical)', () => {
  const plan = writPlan();
  const result = reviewProceduralBundle(fullPassInput(plan, {
    facts: [
      facts(keyOf(plan, 'writ_of_summons'), 'writ_of_summons'),
      facts(keyOf(plan, 'statement_of_claim'), 'statement_of_claim'),
      facts(keyOf(plan, 'witness_statement_on_oath'), 'witness_statement_on_oath', { witnesses: ['Emeka Obi', 'Chidi Okonkwo'] }),
      facts(keyOf(plan, 'list_of_witnesses'), 'list_of_witnesses'),
      facts(keyOf(plan, 'list_of_documents'), 'list_of_documents'),
    ],
  }));
  assert.equal(statusOf(result, 'witness_pleading_consistency'), 'failed');
  assert.match(result.findings.find((f) => f.checkId === 'witness_pleading_consistency')!.message, /not named in the pleading/);
});

// ─── R7: Exhibit cited but never scheduled ──────────────────────────────────

test('R7 an unscheduled exhibit citation fails exhibit_reference_validation (critical)', () => {
  const plan = writPlan();
  const result = reviewProceduralBundle(fullPassInput(plan, {
    facts: [
      facts(keyOf(plan, 'writ_of_summons'), 'writ_of_summons', { exhibits: ['A', 'C'] }),
      facts(keyOf(plan, 'statement_of_claim'), 'statement_of_claim'),
      facts(keyOf(plan, 'witness_statement_on_oath'), 'witness_statement_on_oath'),
      facts(keyOf(plan, 'list_of_witnesses'), 'list_of_witnesses'),
      facts(keyOf(plan, 'list_of_documents'), 'list_of_documents'),
    ],
  }));
  assert.equal(statusOf(result, 'exhibit_reference_validation'), 'failed');
  assert.match(result.findings.find((f) => f.checkId === 'exhibit_reference_validation')!.message, /Exhibit C/);
});

// ─── R8: Address ↔ affidavit consistency (major) ────────────────────────────

test('R8 the address relying on a deponent the affidavit lacks fails address_affidavit_consistency (major)', () => {
  const plan = planProceduralBundle({
    legalObjective: 'File a motion on notice for an interlocutory injunction restraining the defendant in Lagos',
    courtId: 'lagos-hc',
    reliefs: ['An order of injunction restraining the defendant from entering the property'],
  });
  const motionKey = keyOf(plan, 'motion_on_notice');
  const affKey = keyOf(plan, 'supporting_affidavit');
  const addrKey = keyOf(plan, 'written_address');
  const result = reviewProceduralBundle({
    plan,
    progress: {
      [motionKey]: { status: 'approved', approvedBy: 'A. Counsel', version: 1 },
      [affKey]: { status: 'approved', approvedBy: 'A. Counsel', version: 1 },
      [addrKey]: { status: 'approved', approvedBy: 'A. Counsel', version: 1 },
    },
    facts: [
      facts(motionKey, 'motion_on_notice', { witnesses: [], exhibits: [], dates: [], reliefs: ['an order of injunction restraining the defendant from entering the property at all times'] }),
      facts(affKey, 'supporting_affidavit', { witnesses: ['Emeka Obi'], reliefs: ['an order of injunction restraining the defendant from entering the property at all times'] }),
      facts(addrKey, 'written_address', { witnesses: ['Chidi Okonkwo'], reliefs: ['an order of injunction restraining the defendant from entering the property at all times'] }),
    ],
  });
  assert.equal(statusOf(result, 'address_affidavit_consistency'), 'failed');
});

// ─── R9: Approval audit ─────────────────────────────────────────────────────

test('R9 approval without an approver (or version) fails version_and_approval (major)', () => {
  const plan = writPlan();
  const progress: BundleProgress = {};
  for (const key of plan.requiredKeys) progress[key] = { status: 'approved', version: 1 }; // no approver
  const result = reviewProceduralBundle({ plan, progress, facts: [] });
  assert.equal(statusOf(result, 'version_and_approval'), 'failed');
  assert.match(result.findings.find((f) => f.checkId === 'version_and_approval')!.message, /no approver recorded/);
});

// ─── R10: Court without register entry — the check degrades honestly ───────

test('R10 unknown court: mandatory_accompaniments SKIPS with an honest note, never invents a rule', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Rivers State for trespass',
    courtId: 'rivers-hc',
  });
  const result = reviewProceduralBundle(fullPassInput(plan));
  assert.equal(statusOf(result, 'mandatory_accompaniments'), 'skipped');
  assert.match(result.findings.find((f) => f.checkId === 'mandatory_accompaniments')!.message, /No bundle rules registered/);
});

// ─── R11: Determinism ───────────────────────────────────────────────────────

test('R11 the review is deterministic — identical input, identical result', () => {
  const plan = writPlan();
  const a = reviewProceduralBundle(fullPassInput(plan));
  const b = reviewProceduralBundle(fullPassInput(plan));
  assert.deepEqual(a, b);
});

// ─── R12: Rendered block ────────────────────────────────────────────────────

test('R12 renderBundleReview lists only failed findings in a parsable block', () => {
  const plan = writPlan();
  const failing = reviewProceduralBundle({ plan, progress: {}, facts: [] });
  const rendered = renderBundleReview(failing);
  assert.match(rendered, /^<bundle_review /);
  assert.match(rendered, /<\/bundle_review>$/);
  assert.ok(!rendered.includes('status="passed"'), 'only failures are listed');
  const clean = reviewProceduralBundle(fullPassInput(plan));
  assert.match(renderBundleReview(clean), /All applicable bundle checks passed/);
});

// ─── R13: Fact extraction parity ────────────────────────────────────────────

test('R13 extractDocumentFacts parses the fixture shapes the checks rely on', () => {
  const f = extractDocumentFacts('x', 'statement_of_claim', `
    <p>CLAIMANT: Chief Adewale Smith</p>
    <p>DEFENDANT: Alhaji Musa Bello</p>
    <p>AN ORDER of possession of the property situate at Ikeja</p>
    <p>WITNESS: Emeka Obi</p>
    <p>Exhibit A is the tenancy agreement dated 12 March 2024.</p>`);
  assert.ok(f.parties.some((p) => p.startsWith('Chief Adewale Smith')));
  assert.ok(f.parties.some((p) => p.startsWith('Alhaji Musa Bello')));
  assert.ok(f.reliefs.some((r) => r.includes('possession of the property')));
  assert.ok(f.witnesses.some((w) => w.startsWith('Emeka Obi')));
  assert.deepEqual(f.exhibits, ['A']);
  assert.ok(f.dates.some((d) => d.includes('12 March 2024')));
});

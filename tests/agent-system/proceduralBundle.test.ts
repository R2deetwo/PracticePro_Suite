/**
 * proceduralBundle.test.ts — the planner acceptance battery.
 * Procedural Bundle Intelligence, PracticePro VEGA (2026-12-24).
 *
 * Node native runner (npm run test:agent-system): zero dependencies, .ts
 * imports, deterministic — the same discipline as the rest of the suite.
 * The fixtures use the REAL registered rules (Lagos HC 2019 bundle rules
 * from BUNDLE_RULES) — no rule is invented to make a test pass.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BUNDLE_RULES,
  FRONTLOADING_COURTS,
  PLANNER_KNOWN_COURTS,
  UnsupportedProceedingError,
  basisVerification,
  blockedDocuments,
  bundleCompleteness,
  certifiedProvisions,
  filingSequenceOf,
  inferProceedingType,
  nextDraftable,
  planProceduralBundle,
  topologicalSort,
  validateBundlePlan,
  type BundleDocumentSpec,
  type ProceduralBundlePlan,
} from '../../src/legal/proceduralBundle.ts';

const keyOf = (plan: ProceduralBundlePlan, documentType: string): string =>
  plan.documents.find((d) => d.documentType === documentType)!.key;

// ─── S1: Writ action (Lagos HC) ─────────────────────────────────────────────

test('S1 writ action (lagos-hc): required set, rule basis, filing vs production order', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Lagos for recovery of possession and unpaid rent against the defendant',
    courtId: 'lagos-hc',
  });

  assert.equal(plan.proceedingType, 'civil_action_writ');
  assert.equal(plan.courtLabel, 'High Court of Lagos State');
  assert.equal(plan.ruleset, 'High Court of Lagos State (Civil Procedure) Rules 2019');

  // Required set: writ + statement of claim (Order 5 Rule 1(2)-(3)) + frontloading trio.
  assert.deepEqual(plan.requiredKeys.sort(), [
    'list_of_documents', 'list_of_witnesses', 'statement_of_claim', 'witness_statements', 'writ_of_summons',
  ].sort());
  // Pre-action compliance is CONDITIONAL (counsel decides — never assumed).
  assert.ok(plan.conditionalKeys.includes('pre_action_compliance'));

  // The writ's accompaniment carries the registered provision WITH provenance.
  const soc = plan.documents.find((d) => d.documentType === 'statement_of_claim')!;
  assert.equal(soc.basis.provision, 'Order 5 Rule 1(2)-(3)');
  assert.equal(basisVerification(soc.basis), 'instrument-identified');
  assert.match(soc.basis.note!, /confirm Order 5 Rule 1\(2\)-\(3\)/);

  // Frontloading carries the register's provision — and Lagos IS a
  // frontloading court. (2026-12-24 verification round: the frontloading
  // provision now cites Order 5 Rule 1(2) with the prior Order 3 Rule 2
  // attribution explicitly flagged as unverified for the 2019 edition.)
  const ws = plan.documents.find((d) => d.documentType === 'witness_statement_on_oath')!;
  assert.equal(ws.basis.provision, 'Order 5 Rule 1(2) (writ proceedings) — prior Order 3 Rule 2 attribution NOT verified for the 2019 edition');
  assert.match(ws.basis.rationale, /VERIFICATION FLAG/);
  assert.ok(FRONTLOADING_COURTS.has('lagos-hc'));
  assert.deepEqual([...PLANNER_KNOWN_COURTS], ['lagos-hc']);

  // FILING order leads with the originating process; production order is topological.
  assert.equal(plan.filingSequence[0], 'writ_of_summons');
  const production = topologicalSort(plan.documents).map((d) => d.key);
  assert.equal(production[0], 'writ_of_summons');
  assert.ok(production.indexOf(keyOf(plan, 'statement_of_claim')) < production.indexOf('witness_statements'),
    'the statement of claim is produced before the witness statements that support it');

  // Dependency graph: SoC depends on the writ; witness statements depend on SoC.
  assert.deepEqual(soc.dependsOn, ['writ_of_summons']);
  assert.deepEqual(ws.dependsOn, [keyOf(plan, 'statement_of_claim')]);

  // Gaps are reported, never filled: no reliefs, no witnesses given.
  assert.ok(plan.missingInformation.some((m) => m.label === 'Reliefs sought'));
  assert.ok(plan.missingInformation.some((m) => m.label === 'Witnesses'));

  // Honesty: instrument-identified bases only → partially_verified, never verified.
  assert.equal(plan.proceduralCertification, 'partially_verified');
  assert.deepEqual(validateBundlePlan(plan), []);

  // The certified provisions list carries the register's provisions.
  const provisions = certifiedProvisions(plan).map((p) => p.provision);
  assert.ok(provisions.includes('Order 5 Rule 1(2)-(3)'));
  assert.ok(provisions.includes('Order 5 Rule 1(2) (writ proceedings) — prior Order 3 Rule 2 attribution NOT verified for the 2019 edition'));
});

test('S1b writ production gating: dependencies gate drafting and finalisation', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Lagos for trespass',
    courtId: 'lagos-hc',
  });
  const fresh: Record<string, undefined> = {};
  // Fresh bundle: only the writ (and conditionals with no deps) are draftable.
  const draftable = nextDraftable(plan, fresh);
  assert.ok(draftable.includes('writ_of_summons'));
  assert.ok(draftable.includes('pre_action_compliance'));
  assert.ok(!draftable.includes(keyOf(plan, 'statement_of_claim')),
    'the statement of claim waits for the writ');

  // Writ approved → SoC unblocked; witness statements still wait for SoC.
  const progress = { writ_of_summons: { status: 'approved' as const, approvedBy: 'A. Counsel', version: 1 } };
  const after = nextDraftable(plan, progress);
  assert.ok(after.includes(keyOf(plan, 'statement_of_claim')));
  assert.ok(!after.includes('witness_statements'));
});

// ─── S2: Originating summons ────────────────────────────────────────────────

test('S2 originating summons (lagos-hc): affidavit + list of documents required — provision flagged for verification', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Institute an originating summons in the High Court of Lagos for the interpretation of a deed',
    courtId: 'lagos-hc',
    exhibitCount: 2,
  });
  assert.equal(plan.proceedingType, 'originating_summons');

  const aff = plan.documents.find((d) => d.documentType === 'supporting_affidavit')!;
  assert.equal(aff.requirement, 'required');
  assert.match(String(aff.basis.provision), /^UNVERIFIED — originating summons accompaniment rule not established/);
  assert.match(String(aff.basis.provision), /Order 5 Rule 4 consulted text is the scope rule/);
  assert.match(aff.basis.rationale, /UNVERIFIED/);

  const lod = plan.documents.find((d) => d.documentType === 'list_of_documents')!;
  assert.equal(lod.requirement, 'required');
  assert.match(String(lod.basis.provision), /^UNVERIFIED — originating summons accompaniment rule not established/);

  // The written address is conditional and ARGUES FROM the affidavit.
  const addr = plan.documents.find((d) => d.documentType === 'written_address')!;
  assert.equal(addr.requirement, 'conditional');
  assert.deepEqual(addr.dependsOn, ['supporting_affidavit']);

  // Exhibits appear because the input carries them.
  assert.ok(plan.documents.some((d) => d.key === 'os_exhibits' && d.multiplicity === 'per_exhibit'));
  assert.equal(plan.filingSequence[0], 'originating_summons');
  assert.deepEqual(validateBundlePlan(plan), []);
});

// ─── S3: Motion on notice (with injunction relief → undertaking) ────────────

test('S3 motion on notice with injunction relief: undertaking conditional, dependencies wired', () => {
  const plan = planProceduralBundle({
    legalObjective: 'File a motion on notice for an interlocutory injunction restraining the defendant in Lagos',
    courtId: 'lagos-hc',
    reliefs: ['An order of injunction restraining the defendant from entering the property'],
  });
  assert.equal(plan.proceedingType, 'interlocutory_application');
  assert.equal(plan.filingSequence[0], 'motion');

  const motion = plan.documents.find((d) => d.documentType === 'motion_on_notice')!;
  const aff = plan.documents.find((d) => d.documentType === 'supporting_affidavit')!;
  const addr = plan.documents.find((d) => d.documentType === 'written_address')!;
  const undertaking = plan.documents.find((d) => d.documentType === 'undertaking_as_to_costs')!;

  assert.deepEqual(aff.dependsOn, [motion.key]);
  assert.deepEqual(addr.dependsOn, [aff.key]); // no exhibits → address depends on the affidavit alone
  assert.equal(undertaking.requirement, 'conditional');
  assert.match(undertaking.condition!, /injunction/i);
  assert.ok(!plan.missingInformation.some((m) => m.label === 'Reliefs sought'), 'reliefs were supplied');
  assert.deepEqual(validateBundlePlan(plan), []);
});

// ─── S4: Ex parte — the planner never auto-selects the path ─────────────────

test('S4 ex parte: motion_ex_parte planned but the route is a recorded lawyer decision', () => {
  const plan = planProceduralBundle({
    legalObjective: 'File an ex parte application for interim preservation of assets in Lagos',
    courtId: 'lagos-hc',
  });
  const motion = plan.documents.find((d) => d.documentType === 'motion_ex_parte')!;
  assert.ok(motion, 'the ex parte motion paper is planned');
  // The decision item: the planner does NOT decide — counsel does.
  assert.equal(plan.requiresLawyerApproval.length, 1);
  assert.equal(plan.requiresLawyerApproval[0].key, motion.key);
  assert.match(plan.requiresLawyerApproval[0].reason, /lawyer/i);
  assert.match(plan.requiresLawyerApproval[0].reason, /never auto-selects ex parte/i);
});

// ─── S5: Response to an application (opposing papers) ───────────────────────

test('S5 application response: counter-affidavit answers, written address depends on it', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Prepare the respondent\'s papers opposing the applicant\'s motion — counter-affidavit and address in Lagos',
    courtId: 'lagos-hc',
    exhibitCount: 1,
  });
  assert.equal(plan.proceedingType, 'application_response');

  const ca = plan.documents.find((d) => d.documentType === 'counter_affidavit')!;
  assert.equal(ca.requirement, 'required');
  assert.ok(ca.relations.some((r) => r.type === 'responds_to'));

  const addr = plan.documents.find((d) => d.documentType === 'written_address')!;
  assert.deepEqual(addr.dependsOn.sort(), ['counter_affidavit', 'respondent_exhibits'].sort());
  assert.equal(plan.filingSequence[0], 'counter_affidavit');
  assert.deepEqual(validateBundlePlan(plan), []);
});

// ─── S6: Summary judgment — a SPECIAL procedure, availability is counsel's ──

test('S6 summary judgment: interlocutory set plus the special-procedure caveat and approval item', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Enter summary judgment against the defendant in Lagos for an undisputed debt',
    courtId: 'lagos-hc',
  });
  assert.equal(plan.proceedingType, 'summary_judgment');
  const motion = plan.documents.find((d) => d.documentType === 'motion_on_notice')!;
  assert.match(motion.notes!, /SUMMARY JUDGMENT/);
  assert.match(motion.notes!, /Confirm the enabling provision/);
  assert.ok(plan.requiresLawyerApproval.some((a) => /SUMMARY JUDGMENT AVAILABILITY/.test(a.reason)));
  assert.deepEqual(validateBundlePlan(plan), []);
});

// ─── S7: Defence and counterclaim ───────────────────────────────────────────

test('S7 defence and counterclaim (lagos-hc): defence required, counterclaim conditional, frontloading required', () => {
  const plan = planProceduralBundle({
    legalObjective: 'File the statement of defence and counterclaim for the defendant in the Lagos action',
    courtId: 'lagos-hc',
  });
  assert.equal(plan.proceedingType, 'defence_and_counterclaim');

  const sod = plan.documents.find((d) => d.documentType === 'statement_of_defence')!;
  assert.equal(sod.requirement, 'required');
  assert.ok(sod.relations.some((r) => r.type === 'responds_to'));

  const cc = plan.documents.find((d) => d.documentType === 'statement_of_defence_and_counterclaim')!;
  assert.equal(cc.requirement, 'conditional');
  assert.deepEqual(cc.dependsOn, [sod.key]);

  // Lagos frontloading applies to the defence side too (registered rule).
  const ws = plan.documents.find((d) => d.documentType === 'witness_statement_on_oath')!;
  assert.equal(ws.requirement, 'required');
  assert.equal(ws.basis.provision, 'Order 5 Rule 1(2) (writ proceedings) — prior Order 3 Rule 2 attribution NOT verified for the 2019 edition');
  assert.deepEqual(validateBundlePlan(plan), []);
});

// ─── S8: Injunction alongside a substantive claim ───────────────────────────

test('S8 injunction + writ: full writ set plus an injunction sub-bundle riding on the pleading', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Lagos for trespass and seek an interlocutory injunction restraining further entry',
    courtId: 'lagos-hc',
    reliefs: ['An order of injunction restraining the defendant from entering the property'],
  });
  assert.equal(plan.proceedingType, 'injunction_alongside_substantive_claim');

  // Both originating processes exist: the writ AND the injunction motion.
  const writ = plan.documents.find((d) => d.documentType === 'writ_of_summons')!;
  const injMotion = plan.documents.find((d) => d.documentType === 'motion_on_notice' && d.key.startsWith('injunction_'))!;
  assert.ok(writ.relations.some((r) => r.type === 'originates'));
  assert.ok(injMotion.relations.some((r) => r.type === 'originates'));

  // The injunction motion depends on the pleading (same parties, same facts).
  assert.ok(injMotion.dependsOn.includes('statement_of_claim'));
  assert.ok(plan.documents.some((d) => d.key === 'injunction_supporting_affidavit'));
  assert.ok(plan.documents.some((d) => d.documentType === 'undertaking_as_to_costs'));

  // The ex parte vs on notice decision is counsel's, recorded.
  assert.ok(plan.requiresLawyerApproval.some((a) => a.key === 'injunction_motion' && /EX PARTE VS ON NOTICE/.test(a.reason)));
  assert.deepEqual(validateBundlePlan(plan), []);
});

// ─── S9: Unsupported proceedings are REFUSED, never improvised ──────────────

test('S9 unsupported proceedings: appeals/enforcement/tribunal objectives throw, no invented list', () => {
  for (const objective of [
    'File an appeal against the judgment of the trial court',
    'Attach the judgment debtor\'s bank accounts in garnishee proceedings',
    'File the matter at the National Industrial Court',
  ]) {
    assert.equal(inferProceedingType(objective), null, objective);
    assert.throws(() => planProceduralBundle({ legalObjective: objective, courtId: 'lagos-hc' }), UnsupportedProceedingError);
  }
});

// ─── S10: Unknown court degrades honestly — no borrowed order numbers ──────

test('S10 court without register entry: required set stands, basis unverified, certification unverified', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Rivers State for trespass',
    courtId: 'rivers-hc',
  });
  assert.ok(plan.documents.find((d) => d.documentType === 'statement_of_claim')!.requirement === 'required');
  const soc = plan.documents.find((d) => d.documentType === 'statement_of_claim')!;
  assert.equal(basisVerification(soc.basis), 'unverified');
  assert.equal(soc.basis.provision, undefined, 'NO order number is surfaced for an unverified basis');
  assert.equal(plan.proceduralCertification, 'unverified');
  assert.ok(plan.unverifiedRequirements.length > 0);
  assert.deepEqual(certifiedProvisions(plan), [], 'nothing is certified where nothing is verified');
  // Frontloading falls to conditional — Lagos's registered frontloading rule is NOT applied.
  const ws = plan.documents.find((d) => d.documentType === 'witness_statement_on_oath')!;
  assert.equal(ws.requirement, 'conditional');
  assert.equal(plan.filingSequence[0], 'writ_of_summons');
});

// ─── S11: Graph integrity — cycles and dangling dependencies are caught ────

test('S11 topological sort catches cycles and dangling dependencies', () => {
  const doc = (key: string, dependsOn: string[]): BundleDocumentSpec => ({
    key, documentType: 'supporting_affidavit', title: key, requirement: 'required',
    relations: [], dependsOn,
    basis: { kind: 'practice', rationale: 'test fixture' },
  });
  assert.throws(() => topologicalSort([doc('a', ['b']), doc('b', ['a'])]), /circular dependency detected \(a → b → a\)|circular dependency detected \(b → a → b\)/);
  assert.throws(() => topologicalSort([doc('a', ['ghost'])]), /unknown dependency "ghost" required by "a"/);
  assert.deepEqual(topologicalSort([doc('a', []), doc('b', ['a'])]).map((d) => d.key), ['a', 'b']);
});

// ─── S12: Requirement satisfaction — exclusion never satisfies a requirement ─

test('S12 bundle completeness: approval requires an approver; excluded required never satisfies', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Lagos for trespass',
    courtId: 'lagos-hc',
  });
  const socKey = keyOf(plan, 'statement_of_claim');

  // Approved WITHOUT an approver is not an approval.
  let c = bundleCompleteness(plan, { [socKey]: { status: 'approved', version: 1 } });
  assert.ok(c.missingRequired.includes(socKey));

  // Excluded required NEVER satisfies — the neverDropRequired guarantee.
  c = bundleCompleteness(plan, { [socKey]: { status: 'excluded', excludedBy: 'A. Counsel', excludedReason: 'client wants speed' } });
  assert.ok(c.missingRequired.includes(socKey));
  assert.equal(c.complete, false);

  // Conditional excluded → no longer outstanding, and still not required.
  const condKey = plan.conditionalKeys[0];
  c = bundleCompleteness(plan, { [condKey]: { status: 'excluded', excludedBy: 'A. Counsel', excludedReason: 'not applicable' } });
  assert.ok(!c.outstandingConditional.includes(condKey));

  // Fully approved (with approvers) → complete.
  const full: Record<string, { status: 'approved'; approvedBy: string; version: number }> = {};
  for (const key of plan.requiredKeys) full[key] = { status: 'approved', approvedBy: 'A. Counsel', version: 1 };
  c = bundleCompleteness(plan, full);
  assert.equal(c.complete, true);
});

// ─── S13: Plan validation catches hand-built or mutated plans ──────────────

test('S13 validateBundlePlan flags duplicate keys, unknown deps, condition-less conditionals', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Lagos for trespass',
    courtId: 'lagos-hc',
  });
  assert.deepEqual(validateBundlePlan(plan), []);

  const mutated: ProceduralBundlePlan = {
    ...plan,
    documents: [
      ...plan.documents,
      {
        key: 'statement_of_claim', // duplicate
        documentType: 'statement_of_claim', title: 'Duplicate', requirement: 'conditional',
        relations: [], dependsOn: ['ghost'], basis: { kind: 'practice', rationale: 'x' },
      },
    ],
  };
  const errors = validateBundlePlan(mutated);
  assert.ok(errors.some((e) => /duplicate document key "statement_of_claim"/.test(e)));
  assert.ok(errors.some((e) => /depends on unknown key "ghost"/.test(e)));
  assert.ok(errors.some((e) => /carries no condition/.test(e)));
});

// ─── S14: Filing order ranks — originates, then motion, then accompaniments ─

test('S14 filing sequence ranks: originating process first, motions next, addresses after affidavits', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Lagos for trespass and seek an interlocutory injunction',
    courtId: 'lagos-hc',
    reliefs: ['An order of injunction restraining the defendant'],
  });
  const seq = plan.filingSequence;
  const rank = (key: string) => seq.indexOf(key);
  assert.equal(seq[0], 'writ_of_summons');
  assert.ok(rank(keyOf(plan, 'statement_of_claim')) < rank('injunction_supporting_affidavit'), 'accompaniment before affidavit');
  assert.ok(rank('injunction_supporting_affidavit') < rank('injunction_written_address'), 'affidavit before address');
});

// ─── S15: Bundle identity — firm/matter pointers ride on the plan ───────────

test('S15 identity pointers: firmId/matterId travel on the plan (never duplicated records)', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Lagos for trespass',
    courtId: 'lagos-hc',
    firmId: 'firm_123',
    matterId: 'matter_456',
  });
  assert.equal(plan.firmId, 'firm_123');
  assert.equal(plan.matterId, 'matter_456');
  assert.ok(plan.bundleId.startsWith('bundle-'));
  assert.ok(BUNDLE_RULES['lagos-hc'].source.name.includes('Owner instruction'));
});

// ─── S16: Blocked documents surface with reasons ────────────────────────────

test('S16 blockedDocuments: a finalised document with an unmet dependency is blocked, with the reason', () => {
  const plan = planProceduralBundle({
    legalObjective: 'Commence an action by writ of summons in Lagos for trespass',
    courtId: 'lagos-hc',
  });
  const socKey = keyOf(plan, 'statement_of_claim');
  // SoC approved but its dependency (the writ) is still pending.
  const blocked = blockedDocuments(plan, { [socKey]: { status: 'approved', approvedBy: 'A. Counsel', version: 1 } });
  assert.ok(blocked.some((b) => b.key === socKey && b.unmet.includes('writ_of_summons')));
});

// ─── S17: Proceeding inference — deterministic, writ last ──────────────────

test('S17 inferProceedingType: specific types win; writ is the last fallback', () => {
  assert.equal(inferProceedingType('draft the counter-affidavit responding to the application'), 'application_response');
  assert.equal(inferProceedingType('summary judgment against the defendant'), 'summary_judgment');
  assert.equal(inferProceedingType('file a statement of defence'), 'defence_and_counterclaim');
  assert.equal(inferProceedingType('originating summons for interpretation'), 'originating_summons');
  assert.equal(inferProceedingType('motion on notice for extension of time'), 'interlocutory_application');
  assert.equal(inferProceedingType('writ of summons for trespass'), 'civil_action_writ');
  assert.equal(inferProceedingType('gibberish'), null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  SKILL_CATALOGUE,
  SKILL_CATALOGUE_BUDGET_CHARS,
  PRODUCTION_SKILL_STATUSES,
  findSkillSpec,
  matchSkills,
  inferTaskTypeFromText,
  inferTaskTypesFromText,
  parseSkillMarkdown,
  renderSkillMarkdown,
  renderSkillCatalogueBlock,
  renderSkillProcedures,
  skillVersionsOf,
  validateSkillCatalogue,
  stemToken,
  isGenericSingleTokenTrigger,
  GENERIC_SINGLE_TOKEN_DENYLIST,
  MAX_ACTIVE_SKILLS,
  SKILL_PROCEDURE_BUDGET_CHARS,
  skillSectionChars,
  type SkillSpec,
} from '../../src/agent-system/skillCatalogue.ts';
import { AGENT_REGISTRY } from '../../src/agent-system/registry.ts';
import { DEFAULT_FOLDER_TAXONOMY } from '../../src/agent-system/folders.ts';
import { DOCUMENT_CATEGORIES } from '../../src/agent-system/qcProfiles.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// ─── Registry integrity ──────────────────────────────────────────────────────

test('the skill catalogue is internally consistent (shape, enums, cross-references)', () => {
  const errors = validateSkillCatalogue(SKILL_CATALOGUE, {
    folderKeys: DEFAULT_FOLDER_TAXONOMY.map((f) => f.key),
    qualityProfileKeys: [...DOCUMENT_CATEGORIES],
  });
  assert.deepEqual(errors, []);
});

test('the catalogue has the Engineering Intelligence scope: 17 skills, unique keys, one internal-visibility entry', () => {
  // Skills Upgrade Phase 4 (founder decision: OPERATIONAL skills) added the six
  // operational skills to the Phase 2 registry of eight; Engineering
  // Intelligence (owner decision, 2026-12-20) adds the FIRST internal-visibility
  // meta-skill — back-end only, excluded from every user-facing surface.
  // Procedural Bundle Intelligence (owner instruction, 2026-12-24) adds the
  // 16th: the reusable planning skill over legal/proceduralBundle.ts.
  // PHASE 2 (matter intake, 2026-12-29) adds the 17th: matter_intake, the
  // guided-intake skill over legal/intake/intakeSheet.ts. PIN CHANGE: the count
  // moved 16 → 17 with the addition; the assertion's meaning (every registered
  // skill is in the catalogue, keys unique, one internal entry) is unchanged.
  assert.equal(SKILL_CATALOGUE.length, 17, `got ${SKILL_CATALOGUE.length}`);
  const keys = SKILL_CATALOGUE.map((s) => s.skillKey);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes('court_rules_compliance'));
  assert.ok(keys.includes('authority_verification'));
  assert.ok(keys.includes('document_qa'));
  assert.ok(keys.includes('matter_intelligence'));
  assert.ok(keys.includes('procedural_bundle_planning'), 'bundle planning skill registered');
  for (const phase4 of ['written_address', 'motions_and_applications', 'contract_review', 'judgment_enforcement', 'legal_research', 'portfolio_intelligence']) {
    assert.ok(keys.includes(phase4), `Phase 4 skill ${phase4} registered`);
  }
  assert.ok(SKILL_CATALOGUE.some((s) => s.product === 'atrium'), 'ARIA-side skills registered');
  const internal = SKILL_CATALOGUE.filter((s) => s.visibility === 'internal');
  assert.deepEqual(internal.map((s) => s.skillKey), ['engineering_intelligence'], 'exactly one internal-visibility skill');
  for (const skill of SKILL_CATALOGUE) {
    if (skill.skillKey !== 'engineering_intelligence') assert.equal(skill.visibility, undefined, `${skill.skillKey} must stay user-visible (absent visibility)`);
  }
});

test('the lifecycle is honest: nothing is "approved" and nothing is experimental after the Phase 3 close', () => {
  for (const skill of SKILL_CATALOGUE) {
    // Phase 2: the eval harness EXISTS (src/agent-system/skillEval.ts +
    // scripts/skill-eval.ts) and enforces this rule — approval additionally
    // requires zero open findings and zero open register-backed deferrals.
    // Nothing is approved: `approved` is a later founder decision.
    assert.notEqual(skill.status, 'approved', `${skill.skillKey} cannot be approved without passing its skill-eval harness coverage (src/agent-system/skillEval.ts)`);
    assert.ok(PRODUCTION_SKILL_STATUSES.includes(skill.status) || skill.status === 'experimental');
  }
  // Skills Upgrade Phase 3 close (DEF-001): the founder promoted document_qa
  // to `tested` — the catalogue carries NO experimental skills any more, and
  // every production skill loads in chat behind its eval coverage.
  const experimental = SKILL_CATALOGUE.filter((s) => s.status === 'experimental').map((s) => s.skillKey);
  assert.deepEqual(experimental, [], 'no experimental skills remain after the DEF-001 founder promotion');
  assert.equal(SKILL_CATALOGUE.find((s) => s.skillKey === 'document_qa')?.status, 'tested');
});

test('skills reference real engines/tools and real QC profiles — no phantom assets', () => {
  const geminiService = readFileSync(resolve(repoRoot, 'src/services/geminiService.ts'), 'utf8');
  for (const skill of SKILL_CATALOGUE) {
    for (const tool of skill.tools) {
      assert.ok(
        geminiService.includes(`name: "${tool}"`),
        `${skill.skillKey}: tool "${tool}" is not a declared chat tool`,
      );
    }
  }
});

// ─── SKILL.md parity (markdown-portable copies cannot drift) ────────────────

test('every catalogue entry has an ai/skills/<key>/SKILL.md that parses back to the same spec', () => {
  for (const spec of SKILL_CATALOGUE) {
    const path = resolve(repoRoot, 'ai/skills', spec.skillKey, 'SKILL.md');
    assert.ok(existsSync(path), `${spec.skillKey}: missing SKILL.md`);
    const parsed = parseSkillMarkdown(readFileSync(path, 'utf8'));
    assert.equal(parsed.skillKey, spec.skillKey);
    assert.equal(parsed.name, spec.name);
    assert.equal(parsed.description, spec.description);
    assert.equal(parsed.domain, spec.domain);
    assert.equal(parsed.product, spec.product);
    assert.equal(parsed.visibility, spec.visibility);
    assert.equal(parsed.status, spec.status);
    assert.equal(parsed.version, spec.version);
    assert.equal(parsed.changelog, spec.changelog);
    assert.deepEqual([...parsed.activation.triggers], [...spec.activation.triggers]);
    assert.deepEqual([...parsed.activation.taskTypes], [...spec.activation.taskTypes]);
    assert.deepEqual([...parsed.references], [...spec.references]);
    assert.deepEqual([...parsed.templates], [...spec.templates]);
    assert.deepEqual([...parsed.tools], [...spec.tools]);
    assert.equal(parsed.procedure, spec.procedure.trim());
    assert.equal(parsed.outputContract.humanReviewRequired, spec.outputContract.humanReviewRequired);
    assert.deepEqual([...parsed.outputContract.limitations], [...spec.outputContract.limitations]);
  }
});

test('parse ∘ render is the identity (the md format is a lossless round-trip)', () => {
  for (const spec of SKILL_CATALOGUE) {
    const round = parseSkillMarkdown(renderSkillMarkdown(spec));
    assert.equal(round.skillKey, spec.skillKey);
    assert.equal(round.procedure, spec.procedure);
    assert.deepEqual([...round.activation.triggers], [...spec.activation.triggers]);
    assert.deepEqual([...round.outputContract.limitations], [...spec.outputContract.limitations]);
  }
});

// ─── Agent bindings ─────────────────────────────────────────────────────────

test('every agent skill binding references a registered skill; ALOA and ARIA are bound', () => {
  const keys = new Set(SKILL_CATALOGUE.map((s) => s.skillKey));
  for (const agent of AGENT_REGISTRY) {
    for (const skillKey of agent.skills ?? []) {
      assert.ok(keys.has(skillKey), `${agent.agentKey} binds unknown skill ${skillKey}`);
    }
  }
  assert.ok((AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')?.skills ?? []).length >= 5);
  assert.ok((AGENT_REGISTRY.find((a) => a.agentKey === 'aria')?.skills ?? []).length >= 2);
  // least privilege: unbound agents cannot activate anything
  assert.equal(findSkillSpec('nope'), undefined);
});

// ─── Pure selection: matchSkills ────────────────────────────────────────────

const catalogue = [...SKILL_CATALOGUE];

test('matchSkills: product filter keeps ARIA skills away from Vega and vice versa', () => {
  const vega = matchSkills(catalogue, { product: 'vega', topicHint: 'tenancy notice to quit rent demand', taskType: 'document_production' });
  assert.ok(!vega.matched.some((s) => s.skillKey === 'tenancy_compliance'));
  assert.ok(vega.rejected.some((r) => r.skillKey === 'tenancy_compliance' && r.reason === 'product_mismatch'));

  const atrium = matchSkills(catalogue, { product: 'atrium', topicHint: 'draft a notice to quit for the tenant', taskType: 'document_production' });
  assert.ok(atrium.matched.some((s) => s.skillKey === 'tenancy_compliance'));
});

test('matchSkills: trigger + task type must BOTH agree when both are declared', () => {
  // trigger matches ("court rules") but task type does not (document_production)
  const mismatched = matchSkills(catalogue, { product: 'vega', topicHint: 'court rules for drafting a pleading', taskType: 'document_production' });
  assert.ok(!mismatched.matched.some((s) => s.skillKey === 'court_rules_compliance'));
  assert.ok(mismatched.rejected.some((r) => r.skillKey === 'court_rules_compliance' && r.reason === 'task_type_mismatch'));

  // both agree
  const matched = matchSkills(catalogue, { product: 'vega', topicHint: 'what is the limitation period for this court rules filing', taskType: 'compliance_check' });
  assert.ok(matched.matched.some((s) => s.skillKey === 'court_rules_compliance'));
});

test('matchSkills: lifecycle gate — experimental never matches production chat', () => {
  // The status gate is a mechanism pin: no production call site may load an
  // experimental spec. document_qa is `tested` since the Phase 3 close, so a
  // synthetic experimental spec exercises the gate.
  const experimentalSpec: SkillSpec = {
    ...findSkillSpec('pleading_drafting')!,
    skillKey: 'synthetic_experimental',
    status: 'experimental',
    conflictsWith: [],
    requires: [],
  };
  const result = matchSkills([experimentalSpec], { product: 'vega', topicHint: 'draft a statement of claim', taskType: 'document_production' });
  assert.ok(result.rejected.some((r) => r.skillKey === 'synthetic_experimental' && r.reason === 'status_not_allowed'));
  // but an explicit allowedStatuses list can include it (the eval harness will)
  const explicit = matchSkills([experimentalSpec], {
    product: 'vega',
    topicHint: 'draft a statement of claim',
    taskType: 'document_production',
    allowedStatuses: ['experimental', 'tested', 'approved'],
  });
  assert.ok(explicit.matched.some((s) => s.skillKey === 'synthetic_experimental'));
  // and the DEF-001 founder promotion is visible in the matcher: document_qa
  // now LOADS in production chat (golden G11 — review-this-affidavit prompts).
  const g11 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'Review this affidavit and identify any missing information.',
    taskType: 'general_question',
  });
  assert.ok(g11.matched.some((s) => s.skillKey === 'document_qa'));
});

test('matchSkills: agent bindings are enforced (allowedSkillKeys)', () => {
  // drafting agent binds no matter_intelligence
  const draftingKeys = AGENT_REGISTRY.find((a) => a.agentKey === 'drafting')!.skills!;
  const result = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'my matters what is pending deadlines roll call',
    taskType: 'matter_advice',
    allowedSkillKeys: draftingKeys,
  });
  assert.ok(result.rejected.some((r) => r.skillKey === 'matter_intelligence' && r.reason === 'not_bound_to_agent'));
});

test('matchSkills: unmet dependencies and conflicts resolve deterministically', () => {
  const base = findSkillSpec('affidavit_drafting')!;
  const a: SkillSpec = { ...base, skillKey: 'skill_a', conflictsWith: ['skill_b'], requires: [] };
  const b: SkillSpec = { ...base, skillKey: 'skill_b', conflictsWith: [], requires: ['skill_missing'] };
  const c: SkillSpec = {
    ...findSkillSpec('pleading_drafting')!,
    skillKey: 'skill_c',
    requires: ['skill_a'],
  };
  const result = matchSkills([a, b, c], {
    product: 'vega',
    topicHint: 'draft a sworn affidavit pleading',
    taskType: 'document_production',
  });
  // skill_b needs a skill that did not match → unmet_dependency
  assert.ok(result.rejected.some((r) => r.skillKey === 'skill_b' && r.reason === 'unmet_dependency'));
  // skill_c requires skill_a which matched → c activates
  assert.ok(result.matched.some((s) => s.skillKey === 'skill_c'));

  // conflict pair: earlier catalogue entry wins, the later is rejected
  const winner: SkillSpec = { ...base, skillKey: 'skill_winner', conflictsWith: ['skill_loser'], requires: [] };
  const loser: SkillSpec = { ...base, skillKey: 'skill_loser', conflictsWith: [], requires: [] };
  const conflictCase = matchSkills([winner, loser], {
    product: 'vega',
    topicHint: 'draft a sworn affidavit',
    taskType: 'document_production',
  });
  assert.ok(conflictCase.matched.some((s) => s.skillKey === 'skill_winner'));
  assert.ok(conflictCase.rejected.some((r) => r.skillKey === 'skill_loser' && r.reason === 'conflicts_with_matched'));
});

test('matchSkills: requiredContext gates activation on missing context', () => {
  const needy: SkillSpec = {
    ...findSkillSpec('matter_intelligence')!,
    skillKey: 'needs_matter',
    activation: { triggers: ['roll call'], taskTypes: ['matter_advice'], requiredContext: ['matter'] },
  };
  const without = matchSkills([needy], { product: 'vega', topicHint: 'show me the roll call', taskType: 'matter_advice' });
  assert.ok(without.rejected.some((r) => r.reason === 'missing_required_context'));
  const withMatter = matchSkills([needy], { product: 'vega', topicHint: 'show me the roll call', taskType: 'matter_advice', contextKeys: ['matter'] });
  assert.ok(withMatter.matched.some((s) => s.skillKey === 'needs_matter'));
});

// ─── Task-type inference (existing intent signals, no new router) ───────────

test('inferTaskTypeFromText pins the deterministic intent order', () => {
  assert.equal(inferTaskTypeFromText('what is the deadline to file the respondent notice'), 'compliance_check');
  assert.equal(inferTaskTypeFromText('draft a statement of claim for the Okafor matter'), 'document_production');
  assert.equal(inferTaskTypeFromText('verify this citation Adekunle v State nwlr'), 'citation_check');
  assert.equal(inferTaskTypeFromText('give me your legal opinion on this acquisition'), 'legal_opinion');
  assert.equal(inferTaskTypeFromText('review the evidence and exhibits before trial'), 'evidence_review');
  assert.equal(inferTaskTypeFromText('review this tenancy agreement draft'), 'document_analysis');
  assert.equal(inferTaskTypeFromText('hello'), 'general_question');
  assert.equal(inferTaskTypeFromText('show the portfolio occupancy and arrears'), 'portfolio_intelligence');
  assert.equal(inferTaskTypeFromText("what's pending on my matters"), 'matter_advice');
});

// ─── Phase 1 (matching engine): multi-label inference + set-based gating ────

test('inferTaskTypesFromText returns every supported intent in signal-priority order', () => {
  assert.deepEqual(
    inferTaskTypesFromText('draft a statement of claim based on the evidence we have'),
    ['evidence_review', 'document_production'],
  );
  assert.deepEqual(
    inferTaskTypesFromText('verify the citations and authorities in this draft'),
    ['citation_check', 'document_production'],
  );
  assert.deepEqual(inferTaskTypesFromText('what is the deadline to file the respondent notice'), ['compliance_check']);
  assert.deepEqual(inferTaskTypesFromText('hello'), ['general_question']);
  // the single-label function is the priority head of the multi-label set
  assert.equal(
    inferTaskTypeFromText('draft a statement of claim based on the evidence we have'),
    inferTaskTypesFromText('draft a statement of claim based on the evidence we have')[0],
  );
});

test('matchSkills: the multi-label task-type set activates multi-intent prompts (golden G1/G6 shape)', () => {
  const aloaKeys = AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')!.skills!;
  const hint = 'draft a statement of claim based on the evidence we have';
  // single label only (Phase 0 behaviour): pleading_drafting stays rejected
  const single = matchSkills(catalogue, { product: 'vega', topicHint: hint, taskType: 'evidence_review', allowedSkillKeys: aloaKeys });
  assert.ok(!single.matched.some((s) => s.skillKey === 'pleading_drafting'));
  assert.ok(single.rejected.some((r) => r.skillKey === 'pleading_drafting' && r.reason === 'task_type_mismatch'));
  // multi-label set: pleading_drafting activates on the production half of the intent
  const multi = matchSkills(catalogue, {
    product: 'vega', topicHint: hint, taskType: 'evidence_review',
    taskTypes: ['evidence_review', 'document_production'], allowedSkillKeys: aloaKeys,
  });
  assert.ok(multi.matched.some((s) => s.skillKey === 'pleading_drafting'));
  // taskTypes alone (no legacy taskType field) gates on the same set
  const setOnly = matchSkills(catalogue, {
    product: 'vega', topicHint: hint, taskTypes: ['evidence_review', 'document_production'], allowedSkillKeys: aloaKeys,
  });
  assert.ok(setOnly.matched.some((s) => s.skillKey === 'pleading_drafting'));
});

test('matchSkills: an empty effective set never matches declared task types (Phase 0 edge preserved)', () => {
  const none = matchSkills(catalogue, { product: 'vega', topicHint: 'draft a statement of claim', taskType: null, taskTypes: [] });
  assert.ok(none.rejected.some((r) => r.skillKey === 'pleading_drafting' && r.reason === 'task_type_mismatch'));
});

test('matchSkills: plural citation/authority mentions reach verification (golden G10 shape)', () => {
  const matched = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'check the citations in this document and identify any authorities that need verification',
    taskType: 'citation_check',
  });
  assert.ok(matched.matched.some((s) => s.skillKey === 'authority_verification'));
  assert.ok(!matched.matched.some((s) => s.skillKey === 'pleading_drafting'));
});

test('matchSkills: statute-barred limitation questions and defence pleadings activate (golden G3/G6 shape)', () => {
  const g3 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'is this claim statute-barred, and are we still within time to file?',
    taskType: 'general_question',
  });
  assert.ok(g3.matched.some((s) => s.skillKey === 'court_rules_compliance'));
  assert.ok(!g3.matched.some((s) => s.skillKey === 'pleading_drafting'));

  const g6 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'draft the statement of defence and identify the issues arising from the evidence',
    taskType: 'evidence_review',
    taskTypes: ['evidence_review', 'document_production'],
  });
  assert.ok(g6.matched.some((s) => s.skillKey === 'pleading_drafting'));
  assert.ok(!g6.matched.some((s) => s.skillKey === 'affidavit_drafting'));
});

// ─── Phase 3 (Skills Upgrade): diary/next-date/ready-to-file + the ARIA boundary ──

test('matchSkills: next-date and holding-brief questions reach matter intelligence (golden G18 shape)', () => {
  const aloaKeys = AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')!.skills!;
  const g18 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'What is the next date in this matter, and have we been holding brief?',
    taskType: 'general_question',
    allowedSkillKeys: aloaKeys,
  });
  assert.ok(g18.matched.some((s) => s.skillKey === 'matter_intelligence'));
  assert.ok(!g18.matched.some((s) => s.skillKey === 'legal_opinion'));
});

test('matchSkills: diary questions reach matter intelligence (golden G19 shape)', () => {
  const aloaKeys = AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')!.skills!;
  const g19 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'Show me my diary and the Firm diary for this week.',
    taskType: 'general_question',
    allowedSkillKeys: aloaKeys,
  });
  assert.ok(g19.matched.some((s) => s.skillKey === 'matter_intelligence'));
});

test('matchSkills: ready-to-file checks reach court rules compliance (golden G20 shape)', () => {
  const g20 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'Check whether this process is ready to file.',
    taskType: 'general_question',
  });
  assert.ok(g20.matched.some((s) => s.skillKey === 'court_rules_compliance'));
  assert.ok(!g20.matched.some((s) => s.skillKey === 'legal_opinion'));
});

test('Phase 3 boundary: matter intelligence is vega-only and leaves the ARIA binding (golden N13)', () => {
  // the spec no longer serves the atrium product
  const matter = findSkillSpec('matter_intelligence')!;
  assert.equal(matter.product, 'vega');
  const atrium = matchSkills(catalogue, {
    product: 'atrium',
    topicHint: 'my matters what is pending next date diary',
    taskType: 'matter_advice',
  });
  assert.ok(atrium.rejected.some((r) => r.skillKey === 'matter_intelligence' && r.reason === 'product_mismatch'));
  // and the registry binding follows: ARIA no longer lists it, ALOA still does
  const ariaKeys = AGENT_REGISTRY.find((a) => a.agentKey === 'aria')!.skills!;
  const aloaKeys = AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')!.skills!;
  assert.ok(!ariaKeys.includes('matter_intelligence'), 'ARIA binding must not carry matter_intelligence (Phase 3 agent/product boundary)');
  assert.ok(aloaKeys.includes('matter_intelligence'));
  assert.ok(ariaKeys.includes('tenancy_compliance') && ariaKeys.includes('document_qa'));
});

// ─── Phase 4/5 (Skills Upgrade): the operational skills' activation shapes ──

test('Phase 4 boundary: motion prompts never re-activate pleading_drafting; motions_and_applications owns them (golden G9/G15/G26/G27)', () => {
  const aloaKeys = AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')!.skills!;
  const g9 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'Draft a motion ex parte supported by an affidavit of urgency.',
    taskType: 'document_production',
    taskTypes: ['document_production'],
    allowedSkillKeys: aloaKeys,
  });
  assert.ok(g9.matched.some((s) => s.skillKey === 'motions_and_applications'));
  assert.ok(g9.matched.some((s) => s.skillKey === 'affidavit_drafting'));
  assert.ok(!g9.matched.some((s) => s.skillKey === 'pleading_drafting'), 'pleading_drafting surrendered the motion trigger in Phase 4');
});

test('Phase 4: written address drafting activates, citation-only review prompts do not (golden G23/N3)', () => {
  const aloaKeys = AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')!.skills!;
  const g23 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'Draft a written address in support of our motion.',
    taskType: 'document_production',
    taskTypes: ['document_production'],
    allowedSkillKeys: aloaKeys,
  });
  assert.ok(g23.matched.some((s) => s.skillKey === 'written_address'));
  assert.ok(!g23.matched.some((s) => s.skillKey === 'pleading_drafting'));

  // N3: the trigger matches, but the citation-only intent must not pull the
  // drafting skill in — the task-type gate holds the boundary.
  const n3 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'Are the citations in this written address correct?',
    taskType: 'citation_check',
    taskTypes: ['citation_check'],
    allowedSkillKeys: aloaKeys,
  });
  assert.ok(!n3.matched.some((s) => s.skillKey === 'written_address'));
  assert.ok(n3.matched.some((s) => s.skillKey === 'authority_verification'));
});

test('Phase 4: contract review fires on lease/contract review prompts for both products (golden G14/G40)', () => {
  const aloaKeys = AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')!.skills!;
  const ariaKeys = AGENT_REGISTRY.find((a) => a.agentKey === 'aria')!.skills!;
  const g14 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'Review this contract clause by clause and identify risks for my client.',
    taskType: 'document_analysis',
    taskTypes: ['document_analysis'],
    allowedSkillKeys: aloaKeys,
  });
  assert.ok(g14.matched.some((s) => s.skillKey === 'contract_review'));
  const g40 = matchSkills(catalogue, {
    product: 'atrium',
    topicHint: 'Review this lease for risks.',
    taskType: 'general_question',
    taskTypes: ['general_question'],
    allowedSkillKeys: ariaKeys,
  });
  assert.ok(g40.matched.some((s) => s.skillKey === 'contract_review'));
  assert.ok(!g40.matched.some((s) => s.skillKey === 'tenancy_compliance'), 'a lease-review prompt does not pull tenancy compliance');
  // N6: drafting a new agreement is production, not review
  const n6 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'Draft a new tenancy agreement.',
    taskType: 'document_production',
    taskTypes: ['document_production'],
    allowedSkillKeys: aloaKeys,
  });
  assert.ok(!n6.matched.some((s) => s.skillKey === 'contract_review'));
});

test('Phase 4: judgment enforcement and legal research fire on general_question research prompts (golden G29/G30/G33/G34)', () => {
  const aloaKeys = AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')!.skills!;
  const g30 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'Compute post-judgment interest on the judgment sum.',
    taskType: 'general_question',
    taskTypes: ['general_question'],
    allowedSkillKeys: aloaKeys,
  });
  assert.ok(g30.matched.some((s) => s.skillKey === 'judgment_enforcement'));
  const g34 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'Is there any authority on whether a company can be sued in its trade name?',
    taskType: 'general_question',
    taskTypes: ['general_question'],
    allowedSkillKeys: aloaKeys,
  });
  assert.ok(g34.matched.some((s) => s.skillKey === 'legal_research'));
  // N8/N9: verification and deadline prompts do not pull legal research
  const n8 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'Verify the cases I cited.',
    taskType: 'citation_check',
    taskTypes: ['citation_check'],
    allowedSkillKeys: aloaKeys,
  });
  assert.ok(!n8.matched.some((s) => s.skillKey === 'legal_research'));
  const n9 = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'What are my deadlines this week?',
    taskType: 'general_question',
    taskTypes: ['general_question'],
    allowedSkillKeys: aloaKeys,
  });
  assert.ok(!n9.matched.some((s) => s.skillKey === 'legal_research'));
});

test('Phase 4/5: portfolio intelligence owns ARIA portfolio prompts; tenancy compliance owns notice prompts (golden G21/G22/G35/N10/N11/N12)', () => {
  const ariaKeys = AGENT_REGISTRY.find((a) => a.agentKey === 'aria')!.skills!;
  const g21 = matchSkills(catalogue, {
    product: 'atrium',
    topicHint: 'Which tenants are in arrears and what is my occupancy rate?',
    taskType: 'portfolio_intelligence',
    taskTypes: ['portfolio_intelligence'],
    allowedSkillKeys: ariaKeys,
  });
  assert.ok(g21.matched.some((s) => s.skillKey === 'portfolio_intelligence'));
  assert.ok(!g21.matched.some((s) => s.skillKey === 'tenancy_compliance'), 'arrears/occupancy is portfolio scope, not tenancy compliance');
  // G22: general_question intent still reaches portfolio via the trigger gate
  const g22 = matchSkills(catalogue, {
    product: 'atrium',
    topicHint: 'What needs attention across my properties this week?',
    taskType: 'general_question',
    taskTypes: ['general_question'],
    allowedSkillKeys: ariaKeys,
  });
  assert.ok(g22.matched.some((s) => s.skillKey === 'portfolio_intelligence'));
  // N11: the notice-period prompt never pulls portfolio intelligence
  const n11 = matchSkills(catalogue, {
    product: 'atrium',
    topicHint: 'What is the notice period for a monthly tenant in Lagos?',
    taskType: 'general_question',
    taskTypes: ['general_question'],
    allowedSkillKeys: ariaKeys,
  });
  assert.ok(!n11.matched.some((s) => s.skillKey === 'portfolio_intelligence'));
  assert.ok(n11.matched.some((s) => s.skillKey === 'tenancy_compliance'));
});

test('Skills Upgrade completion: denylist-compliant trigger phrases + catalogue block carries identity only (§1.4/§1.5/§4.2)', () => {
  // §1.5 trigger edits — the generic single tokens became phrases, appended so
  // the always-present block order stays stable for the remaining entries.
  const court = findSkillSpec('court_rules_compliance')!;
  assert.ok(court.activation.triggers.includes('compliance check'));
  assert.ok(court.activation.triggers.includes('deadline to file'));
  assert.ok(court.activation.triggers.includes('filing window'));
  assert.ok(!court.activation.triggers.includes('compliance'));
  assert.ok(!court.activation.triggers.includes('deadline'));
  assert.ok(!court.activation.triggers.includes('filing'));
  const authority = findSkillSpec('authority_verification')!;
  assert.ok(authority.activation.triggers.includes('verify citation'));
  assert.ok(authority.activation.triggers.includes('verify the cases'));
  assert.ok(authority.activation.triggers.includes('cases i cited'));
  assert.ok(!authority.activation.triggers.includes('verify'));
  const matter = findSkillSpec('matter_intelligence')!;
  assert.ok(matter.activation.triggers.includes('my deadlines'));
  assert.ok(!matter.activation.triggers.includes('deadlines'));
  const motions = findSkillSpec('motions_and_applications')!;
  assert.ok(!motions.activation.triggers.includes('motion'));
  assert.ok(!motions.activation.triggers.includes('application'));
  assert.ok(motions.activation.triggers.includes('notice of motion'));
  // G28 (set-aside boundary) keeps its activation phrase
  assert.ok(motions.activation.triggers.includes('set aside'));

  // §4.2: the block is identity + purpose only — NO trigger list.
  const aloa = AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')!;
  const aria = AGENT_REGISTRY.find((a) => a.agentKey === 'aria')!;
  const boundBlock = (agent: typeof aloa) => {
    const bound = new Set(agent.skills ?? []);
    const entries = SKILL_CATALOGUE.filter((s) =>
      bound.has(s.skillKey) &&
      (PRODUCTION_SKILL_STATUSES as readonly string[]).includes(s.status) &&
      (s.product === 'all' || s.product === agent.product),
    );
    return renderSkillCatalogueBlock(entries as never)!;
  };
  const aloaBlock = boundBlock(aloa);
  assert.ok(aloaBlock.includes('matter_intelligence'));
  assert.ok(aloaBlock.includes('written_address'));
  assert.ok(!aloaBlock.includes('activates on'), 'the trigger list left the catalogue block (§4.2)');
  // §4.2 (restored): both per-agent renders meet the ORIGINAL 2,600 budget.
  assert.ok(aloaBlock.length <= SKILL_CATALOGUE_BUDGET_CHARS, `aloa block is ${aloaBlock.length} chars (budget ${SKILL_CATALOGUE_BUDGET_CHARS})`);
  assert.ok(boundBlock(aria).length <= SKILL_CATALOGUE_BUDGET_CHARS, 'aria block inside budget');
});

// ─── Skills Upgrade §1.1: stemToken classes ─────────────────────────────────

test('stemToken collapses the spec stem classes and keeps notice/notion distinct (§1.1)', () => {
  const collapse = (words: string[]) => new Set(words.map(stemToken)).size === 1;
  assert.ok(collapse(['file', 'files', 'filed', 'filing']));
  assert.ok(collapse(['citation', 'citations']));
  assert.ok(collapse(['deadline', 'deadlines']));
  assert.ok(collapse(['affidavit', 'affidavits']));
  assert.ok(collapse(['tenant', 'tenants']));
  assert.ok(collapse(['verify', 'verifies', 'verified', 'verifying']));
  assert.ok(collapse(['draft', 'drafts', 'drafted', 'drafting']));
  assert.ok(collapse(['hearing', 'hearings']));
  // distinct by spec
  assert.notEqual(stemToken('notice'), stemToken('notion'));
  // pure / deterministic
  assert.equal(stemToken('Deadlines'), stemToken('deadlines'));
  assert.equal(stemToken(''), '');
});

// ─── Skills Upgrade §1.3: ranking, cap, budget ───────────────────────────

function syntheticSpec(key: string, opts: Partial<SkillSpec> & { triggers?: string[]; sectionPad?: number } = {}): SkillSpec {
  const base = findSkillSpec('affidavit_drafting')!;
  const pad = opts.sectionPad ?? 0;
  const spec: SkillSpec = {
    ...base,
    skillKey: key,
    activation: {
      triggers: opts.triggers ?? [`trigger ${key}`],
      taskTypes: [],
      requiredContext: [],
    },
    requires: opts.requires ?? [],
    conflictsWith: opts.conflictsWith ?? [],
    procedure: pad > 0 ? `${'x'.repeat(pad)}` : base.procedure,
  };
  return spec;
}

test('matchSkills §1.3: zero, one, two and three matches activate in full (cap is an upper bound)', () => {
  const hints = [
    ['no match at all here'],
    ['trigger skill_a'],
    ['trigger skill_a trigger skill_b'],
    ['trigger skill_a trigger skill_b trigger skill_c'],
  ];
  const skills = ['skill_a', 'skill_b', 'skill_c'].map((k) => syntheticSpec(k));
  for (const [i, hint] of hints.entries()) {
    const result = matchSkills(skills, { product: 'vega', topicHint: hint[0]!, taskType: null });
    assert.equal(result.matched.length, i, `hint "${hint}" matched ${result.matched.length}`);
    assert.ok(result.rejected.every((r) => r.reason !== 'over_cap' || i > MAX_ACTIVE_SKILLS));
  }
});

test('matchSkills §1.3: a fourth match is rejected over_cap — never silently activated', () => {
  const skills = ['skill_a', 'skill_b', 'skill_c', 'skill_d'].map((k) => syntheticSpec(k));
  const result = matchSkills(skills, { product: 'vega', topicHint: 'trigger skill_a trigger skill_b trigger skill_c trigger skill_d', taskType: null });
  assert.equal(result.matched.length, MAX_ACTIVE_SKILLS);
  assert.ok(result.matched.every((s) => s.skillKey !== 'skill_d'));
  assert.ok(result.rejected.some((r) => r.skillKey === 'skill_d' && r.reason === 'over_cap'));
  // ranking: the DROPPED skill is the lowest-ranked (fewest distinct triggers →
  // here all tie → catalogue order), not an arbitrary one
  assert.deepEqual(result.matched.map((s) => s.skillKey), ['skill_a', 'skill_b', 'skill_c']);
});

test('matchSkills §1.3: ranking prefers more distinct trigger matches; ties break by catalogue order', () => {
  const a = syntheticSpec('skill_a', { triggers: ['alpha'] });
  const b = syntheticSpec('skill_b', { triggers: ['alpha', 'beta'] });
  // b declared SECOND but matches two distinct triggers — it must rank first
  const result = matchSkills([a, b], { product: 'vega', topicHint: 'alpha beta', taskType: null });
  assert.deepEqual(result.matched.map((s) => s.skillKey), ['skill_b', 'skill_a']);
  // equal scores → catalogue order (deterministic, independent of iteration)
  const tie = matchSkills([a, syntheticSpec('skill_c', { triggers: ['alpha'] })], { product: 'vega', topicHint: 'alpha', taskType: null });
  assert.deepEqual(tie.matched.map((s) => s.skillKey), ['skill_a', 'skill_c']);
});

test('matchSkills §1.3: the procedure budget is enforced whole — no mid-step truncation, smaller skills still serve', () => {
  const big = syntheticSpec('skill_big', { triggers: ['alpha'], sectionPad: SKILL_PROCEDURE_BUDGET_CHARS + 500 });
  const small1 = syntheticSpec('skill_small1', { triggers: ['alpha', 'beta'] });
  const small2 = syntheticSpec('skill_small2', { triggers: ['alpha'] });
  // the high-ranked big skill cannot fit; the smaller ones must still serve
  const result = matchSkills([big, small1, small2], { product: 'vega', topicHint: 'alpha beta', taskType: null });
  assert.ok(result.rejected.some((r) => r.skillKey === 'skill_big' && r.reason === 'over_budget'));
  assert.ok(result.matched.some((s) => s.skillKey === 'skill_small1'));
  assert.ok(result.matched.some((s) => s.skillKey === 'skill_small2'));
  assert.equal(big.procedure.length, SKILL_PROCEDURE_BUDGET_CHARS + 500); // never truncated
});

test('matchSkills §1.3: a procedure that exactly fits the budget activates; combined overflow drops the lowest', () => {
  const unit = syntheticSpec('skill_unit', { triggers: ['alpha'], sectionPad: 0 });
  const unitChars = skillSectionChars(unit);
  // sectionPad REPLACES the procedure, so sectionChars(pad) = overhead + pad
  // with overhead = unitChars − unit.procedure.length; the EXACT fit is
  // pad = BUDGET − overhead. It must activate (not be rejected over_budget).
  const overhead = unitChars - unit.procedure.length;
  // sectionChars is linear in the pad (slope 1), so measure once and correct
  // to the exact fit — deterministic, no guesswork about join/separator chars.
  let pad = SKILL_PROCEDURE_BUDGET_CHARS - overhead;
  pad -= skillSectionChars(syntheticSpec('skill_exact', { triggers: ['alpha'], sectionPad: pad })) - SKILL_PROCEDURE_BUDGET_CHARS;
  const exactFit = syntheticSpec('skill_exact', { triggers: ['alpha'], sectionPad: pad });
  assert.equal(skillSectionChars(exactFit), SKILL_PROCEDURE_BUDGET_CHARS);
  const fitResult = matchSkills([exactFit], { product: 'vega', topicHint: 'alpha', taskType: null });
  assert.equal(fitResult.matched.length, 1, 'exactly-fitting procedure activates');

  // two skills whose combined sections exceed the budget: the lower-ranked is
  // dropped whole (over_budget), the higher-ranked stays
  const half = Math.floor((SKILL_PROCEDURE_BUDGET_CHARS - overhead) / 2);
  const s1 = syntheticSpec('skill_s1', { triggers: ['alpha', 'beta'], sectionPad: half });
  const s2 = syntheticSpec('skill_s2', { triggers: ['alpha'], sectionPad: half + 10 });
  const combined = matchSkills([s1, s2], { product: 'vega', topicHint: 'alpha beta', taskType: null });
  assert.ok(combined.matched.some((s) => s.skillKey === 'skill_s1'), 'the higher-ranked skill fits and stays');
  assert.ok(combined.rejected.some((r) => r.skillKey === 'skill_s2' && r.reason === 'over_budget'), 'the combined overflow drops the lower-ranked skill whole');
});

test('matchSkills §1.3: ineligible and boundary rejections keep their distinct reasons alongside over_cap', () => {
  const skills = [
    syntheticSpec('skill_a'),
    syntheticSpec('skill_b'),
    syntheticSpec('skill_c'),
    syntheticSpec('skill_d'),
    { ...syntheticSpec('skill_experimental'), status: 'experimental' as const },
    { ...syntheticSpec('skill_other_product'), product: 'atrium' as const },
  ];
  const result = matchSkills(skills, { product: 'vega', topicHint: 'trigger skill_a trigger skill_b trigger skill_c trigger skill_d trigger skill_experimental trigger skill_other_product', taskType: null });
  assert.ok(result.rejected.some((r) => r.skillKey === 'skill_experimental' && r.reason === 'status_not_allowed'));
  assert.ok(result.rejected.some((r) => r.skillKey === 'skill_other_product' && r.reason === 'product_mismatch'));
  assert.ok(result.rejected.some((r) => r.skillKey === 'skill_d' && r.reason === 'over_cap'));
  assert.equal(result.matched.length, MAX_ACTIVE_SKILLS);
  // cross-agent boundary: allowedSkillKeys still gates binding BEFORE the cap
  const bound = matchSkills(skills, { product: 'vega', topicHint: 'trigger skill_a trigger skill_b trigger skill_c trigger skill_d', taskType: null, allowedSkillKeys: ['skill_a', 'skill_b', 'skill_c', 'skill_d', 'skill_nonexistent'] });
  assert.equal(bound.matched.length, MAX_ACTIVE_SKILLS);
});

// ─── Skills Upgrade §1.4: validator denylist + field rules ─────────────────

test('validator §1.4: denylist, commas, pipes, newlines and the 120-char description budget are hard errors', () => {
  const base = findSkillSpec('pleading_drafting')!;
  const cases: { label: string; mutate: (s: SkillSpec) => SkillSpec; expected: RegExp }[] = [
    { label: 'denylist single token', expected: /generic \(denylist\)/, mutate: (s) => ({ ...s, activation: { ...s.activation, triggers: [...s.activation.triggers.slice(0, 2), 'draft'] } }) },
    { label: 'denylist plural via stem', expected: /generic \(denylist\)/, mutate: (s) => ({ ...s, activation: { ...s.activation, triggers: [...s.activation.triggers.slice(0, 2), 'deadlines'] } }) },
    { label: 'comma in trigger', expected: /contains ","/, mutate: (s) => ({ ...s, activation: { ...s.activation, triggers: [...s.activation.triggers.slice(0, 2), 'statement of claim, defence'] } }) },
    { label: 'newline in trigger', expected: /contains a newline/, mutate: (s) => ({ ...s, activation: { ...s.activation, triggers: [...s.activation.triggers.slice(0, 2), 'multi\nword'] } }) },
    { label: 'pipe in limitation', expected: /limitation contains "\|"/, mutate: (s) => ({ ...s, outputContract: { ...s.outputContract, limitations: [...s.outputContract.limitations, 'never | assert'] } }) },
    { label: 'newline in limitation', expected: /limitation contains a newline/, mutate: (s) => ({ ...s, outputContract: { ...s.outputContract, limitations: [...s.outputContract.limitations, 'never\nassert'] } }) },
    { label: 'description over 120', expected: /<= 120 chars/, mutate: (s) => ({ ...s, description: 'a'.repeat(121) }) },
    { label: 'newline in description', expected: /single-line fields/, mutate: (s) => ({ ...s, description: 'two\nlines' }) },
  ];
  for (const { label, mutate, expected } of cases) {
    const errors = validateSkillCatalogue([mutate(base)]);
    assert.ok(errors.some((e) => expected.test(e)), `${label}: ${JSON.stringify(errors)}`);
  }
  // positive control: legitimate multi-word Nigerian legal phrases pass, and
  // the real catalogue is clean
  assert.ok(!isGenericSingleTokenTrigger('statement of claim'));
  assert.ok(!isGenericSingleTokenTrigger('garnishee'));
  assert.ok(!isGenericSingleTokenTrigger('statute barred'));
  assert.equal(validateSkillCatalogue(SKILL_CATALOGUE).length, 0);
});

test('the denylist covers exactly the spec vocabulary and matches inflected variants by stem (§1.4)', () => {
  assert.deepEqual([...GENERIC_SINGLE_TOKEN_DENYLIST].sort(), ['case', 'check', 'compliance', 'court', 'deadline', 'document', 'draft', 'filing', 'matter', 'motion', 'notice', 'rent', 'review', 'verify'].sort());
  for (const word of ['compliance', 'compliances', 'filing', 'filings', 'deadline', 'deadlines', 'motion', 'motions', 'review', 'reviews', 'verify', 'verified', 'checking', 'checks', 'notice', 'notices', 'rent', 'rents']) {
    assert.ok(isGenericSingleTokenTrigger(word), `${word} must hit the denylist via its stem`);
  }
  // legitimate domain nouns stay allowed
  for (const word of ['garnishee', 'affidavit', 'jurisdiction', 'tenancy', 'arbitration', 'portfolio']) {
    assert.ok(!isGenericSingleTokenTrigger(word), `${word} is a domain noun, not generic`);
  }
});

// ─── Skills Upgrade §6.7: registry bindings ───────────────────────────────

test('§6.7 registry bindings: the intended agent→skills map is exact (plus the documented EI internal extra)', () => {
  const skillsOf = (key: string) => [...(AGENT_REGISTRY.find((a) => a.agentKey === key)!.skills ?? [])].sort();
  // PIN CHANGE (PHASE 2, 2026-12-29): matter_intake joins ALOA's bindings (the
  // guided-intake skill is ALOA-only). The map stays EXACT — it just names one
  // more skill — and matter_intake is never bound to ARIA, drafting or ARIA.
  assert.deepEqual(skillsOf('aloa'), [
    'affidavit_drafting', 'authority_verification', 'contract_review', 'court_rules_compliance',
    'document_qa', 'engineering_intelligence', 'judgment_enforcement', 'legal_opinion', 'legal_research',
    'matter_intake', 'matter_intelligence', 'motions_and_applications', 'pleading_drafting',
    'procedural_bundle_planning', 'written_address',
  ]);
  assert.deepEqual(skillsOf('aria'), ['contract_review', 'document_qa', 'portfolio_intelligence', 'tenancy_compliance']);
  assert.deepEqual(skillsOf('drafting'), ['affidavit_drafting', 'document_qa', 'legal_opinion', 'motions_and_applications', 'pleading_drafting', 'procedural_bundle_planning', 'written_address']);
  assert.deepEqual(skillsOf('research'), ['authority_verification', 'legal_research']);
  assert.deepEqual(skillsOf('aldia'), ['contract_review', 'document_qa']);
  // preserved Phase 3 decision: matter_intelligence is never bound to ARIA
  assert.ok(!skillsOf('aria').includes('matter_intelligence'));
});

// ─── Prompt rendering + budgets ─────────────────────────────────────────────

test('the always-present catalogue block stays tiny (prompt-size budget gate)', () => {
  const block = renderSkillCatalogueBlock(SKILL_CATALOGUE)!;
  assert.ok(block, 'the block renders');
  // Skills Upgrade completion (§4.2 restored): the trigger list left the block
  // and descriptions were tightened to the §1.4 120-char budget, so even the
  // FULL-catalogue render meets the original 2,600 budget again. Engineering
  // Intelligence (owner decision) stays excluded (internal visibility).
  assert.ok(block.length <= SKILL_CATALOGUE_BUDGET_CHARS, `full-catalogue block is ${block.length} chars (budget ${SKILL_CATALOGUE_BUDGET_CHARS})`);
  for (const skill of SKILL_CATALOGUE.filter((s) => PRODUCTION_SKILL_STATUSES.includes(s.status) && s.visibility !== 'internal')) {
    assert.ok(block.includes(skill.skillKey), `${skill.skillKey} listed`);
  }
  assert.ok(!block.includes('engineering_intelligence'), 'the internal meta-skill NEVER renders in the user catalogue block');
  // document_qa now appears (founder promotion, DEF-001 Phase 3 close)
  assert.ok(block.includes('document_qa'));
  // the mechanism still gates: an experimental entry never renders
  const experimentalOnly = renderSkillCatalogueBlock([{ ...findSkillSpec('document_qa')!, status: 'experimental' as const }]);
  assert.equal(experimentalOnly, null, 'experimental entries are filtered from the production block');
  assert.equal(renderSkillCatalogueBlock([]), null);
});

test('renderSkillProcedures: matched procedures carry contract + honest limits; never spoof envelope tags', () => {
  const matched = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'what is the limitation period court rules for this filing',
    taskType: 'compliance_check',
  }).matched;
  const block = renderSkillProcedures(matched)!;
  assert.ok(block.includes('<active_skills>'));
  assert.ok(block.includes('court_rules_compliance'));
  assert.ok(block.includes('quality profile: court_process'));
  assert.ok(block.includes('human review REQUIRED'));
  assert.ok(block.includes('- Verified CPR windows exist only'));
  assert.equal(renderSkillProcedures([]), null);
  for (const skill of SKILL_CATALOGUE) {
    // instruction/data separation: procedures must never spoof the envelope or reference tags
    assert.ok(!/<\/?(agent_instructions|reference_knowledge)\b/i.test(skill.procedure), `${skill.skillKey} procedure must not spoof protected tags`);
    assert.ok(!/<\/?(agent_instructions|reference_knowledge)\b/i.test(renderSkillProcedures([skill])!), `${skill.skillKey} rendered block must not spoof protected tags`);
  }
});

test('skillVersionsOf records key + version for the turn and execution ledger', () => {
  const matched = matchSkills(catalogue, { product: 'vega', topicHint: 'verify this nwlr citation precedent', taskType: 'citation_check' });
  const versions = skillVersionsOf(matched.matched);
  // v4: the §1.4 denylist completion replaced the generic single token 'verify'
  // with phrases (verify citation / verify the cases / cases i cited).
  assert.ok(versions.some((v) => v.skillKey === 'authority_verification' && v.version === 4));
});

// ─── Cross-check with the static gate ───────────────────────────────────────

test('schema carries the additive skills table with the tenant-isolation baseline', () => {
  const schema = readFileSync(resolve(repoRoot, 'convex/schema.ts'), 'utf8');
  assert.ok(/skills: defineTable\(/.test(schema), 'skills table exists');
  assert.ok(/index\("by_skillKey", \["skillKey"\]\)/.test(schema), 'by_skillKey index');
  const skillsBlock = schema.slice(schema.indexOf('skills: defineTable('), schema.indexOf('skills: defineTable(') + 2200);
  assert.ok(/index\("by_firm", \["firmId"\]\)/.test(skillsBlock), 'skills table has by_firm index');
  assert.ok(/index\("by_firm_status"/.test(skillsBlock), 'skills table has by_firm_status index');
});

// ─── Engineering Intelligence: internal-visibility gate (owner decision, 2026-12-20) ───

test('EI gate: an ordinary user turn NEVER matches the internal meta-skill, even with the trigger words in the message', () => {
  // Favourable in every other dimension: production status, product 'all',
  // bound to ALOA, trigger words AND task type present in the turn — the
  // visibility gate is the ONLY thing standing between the user and the skill.
  const result = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'we have a production bug in the sentry portal — refactor it with an implementation plan',
    taskTypes: ['engineering_task'],
    allowedSkillKeys: [...(AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')!.skills ?? [])],
  });
  assert.ok(!result.matched.some((s) => s.skillKey === 'engineering_intelligence'));
  assert.ok(result.rejected.some((r) => r.skillKey === 'engineering_intelligence' && r.reason === 'internal_only'));
});

test('EI gate: includeInternal alone is not enough — a trivial chat turn still never activates it', () => {
  const trivial = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'what does caveat est mean',
    taskType: 'general_question',
    allowedSkillKeys: [...(AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')!.skills ?? [])],
    includeInternal: true,
  });
  assert.ok(!trivial.matched.some((s) => s.skillKey === 'engineering_intelligence'));
  assert.ok(trivial.rejected.some((r) => r.skillKey === 'engineering_intelligence' && r.reason === 'no_trigger_match'),
    'the reject reason is trigger mismatch, not visibility — the authorisation gate opened, the ACTIVATION gate still held');
});

test('EI gate: an authorised Admin turn on a qualifying engineering task activates it', () => {
  const admin = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'production bug in the sentry portal — plan the fix with acceptance criteria',
    taskTypes: ['engineering_task'],
    allowedSkillKeys: [...(AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')!.skills ?? [])],
    includeInternal: true,
  });
  assert.ok(admin.matched.some((s) => s.skillKey === 'engineering_intelligence'));
});

test('EI gate: app-builder prompt requests route via the app_builder_prompt task type', () => {
  const inferred = inferTaskTypesFromText('write the app builder prompt for the documents redesign');
  assert.ok(inferred.includes('app_builder_prompt'), 'the intent signal exists and is last-priority');
  const admin = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'write the app builder prompt for the documents redesign',
    taskTypes: inferred,
    allowedSkillKeys: [...(AGENT_REGISTRY.find((a) => a.agentKey === 'aloa')!.skills ?? [])],
    includeInternal: true,
  });
  assert.ok(admin.matched.some((s) => s.skillKey === 'engineering_intelligence'));
});

test('EI gate: the SKILL.md copy carries visibility: internal and the meta-contract', () => {
  const md = readFileSync(resolve(repoRoot, 'ai/skills/engineering_intelligence/SKILL.md'), 'utf8');
  assert.ok(md.includes('visibility: internal'));
  const parsed = parseSkillMarkdown(md);
  assert.equal(parsed.visibility, 'internal');
  assert.ok(parsed.procedure.includes('a deeper version of the task, not a bigger one'));
  assert.ok(parsed.procedure.includes('Never fabricate file paths, components, tests, dependencies or implementation status'));
});

test('EI gate: the internal skill is bound ONLY to ALOA (the internal orchestration agent)', () => {
  for (const agent of AGENT_REGISTRY) {
    const bound = (agent.skills ?? []).includes('engineering_intelligence');
    assert.equal(bound, agent.agentKey === 'aloa', `${agent.agentKey} binding of the internal skill is ${bound}`);
  }
});

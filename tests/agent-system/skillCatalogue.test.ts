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

test('the catalogue has the Engineering Intelligence scope: 15 skills, unique keys, one internal-visibility entry', () => {
  // Skills Upgrade Phase 4 (founder decision: OPERATIONAL skills) added the six
  // operational skills to the Phase 2 registry of eight; Engineering
  // Intelligence (owner decision, 2026-12-20) adds the FIRST internal-visibility
  // meta-skill — back-end only, excluded from every user-facing surface.
  assert.equal(SKILL_CATALOGUE.length, 15, `got ${SKILL_CATALOGUE.length}`);
  const keys = SKILL_CATALOGUE.map((s) => s.skillKey);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes('court_rules_compliance'));
  assert.ok(keys.includes('authority_verification'));
  assert.ok(keys.includes('document_qa'));
  assert.ok(keys.includes('matter_intelligence'));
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

test('Phase 3 D2 stability: catalogue block triggers stay appended (first-5 pinned, per-agent budget held)', () => {
  const matter = findSkillSpec('matter_intelligence')!;
  assert.deepEqual(
    matter.activation.triggers.slice(0, 5),
    ['my matters', 'what is pending', 'status of', 'deadlines', 'who is on'],
    'new Phase 3 triggers must be appended AFTER the existing entries (always-present block byte-stability)',
  );
  const court = findSkillSpec('court_rules_compliance')!;
  assert.deepEqual(
    court.activation.triggers.slice(0, 5),
    ['court rules', 'compliance', 'deadline', 'limitation', 'filing'],
  );
  // Phase 4: the REAL renders are per-agent (bound ∩ product) — AloaChat
  // never renders the whole catalogue at once. Both stay inside the budget
  // with the six operational skills listed.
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
  assert.ok(aloaBlock.length <= SKILL_CATALOGUE_BUDGET_CHARS, `aloa block is ${aloaBlock.length} chars`);
  assert.ok(boundBlock(aria).length <= SKILL_CATALOGUE_BUDGET_CHARS, 'aria block inside budget');
});

// ─── Prompt rendering + budgets ─────────────────────────────────────────────

test('the always-present catalogue block stays tiny (prompt-size budget gate)', () => {
  const block = renderSkillCatalogueBlock(SKILL_CATALOGUE)!;
  assert.ok(block, 'the block renders');
  // Phase 4 raised the budget 2600 → 3600 for the six operational skills;
  // the real per-agent renders (the D2 stability pin above) stay well inside.
  // Engineering Intelligence (owner decision): internal-visibility skills are
  // excluded from the block, so the budget did NOT move for this addition.
  assert.ok(block.length <= SKILL_CATALOGUE_BUDGET_CHARS + 1200, `full-catalogue block is ${block.length} chars (per-agent renders are the production surfaces)`);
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
  assert.ok(versions.some((v) => v.skillKey === 'authority_verification' && v.version === 3));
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

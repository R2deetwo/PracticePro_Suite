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

test('the catalogue has the Phase 2 scope: 6–8 first skills incl. one ARIA skill, unique keys', () => {
  assert.ok(SKILL_CATALOGUE.length >= 6 && SKILL_CATALOGUE.length <= 8, `got ${SKILL_CATALOGUE.length}`);
  const keys = SKILL_CATALOGUE.map((s) => s.skillKey);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes('court_rules_compliance'));
  assert.ok(keys.includes('authority_verification'));
  assert.ok(keys.includes('document_qa'));
  assert.ok(keys.includes('matter_intelligence'));
  assert.ok(SKILL_CATALOGUE.some((s) => s.product === 'atrium'), 'one ARIA-side skill');
});

test('the lifecycle is honest: nothing is "approved" without the Phase 6 eval gates', () => {
  for (const skill of SKILL_CATALOGUE) {
    // Phase 2: the eval harness EXISTS (src/agent-system/skillEval.ts +
    // scripts/skill-eval.ts) and enforces this rule — approval additionally
    // requires zero open findings and zero open register-backed deferrals.
    assert.notEqual(skill.status, 'approved', `${skill.skillKey} cannot be approved without passing its skill-eval harness coverage (src/agent-system/skillEval.ts)`);
    assert.ok(PRODUCTION_SKILL_STATUSES.includes(skill.status) || skill.status === 'experimental');
  }
  // the experimental skill is exactly the one whose capability is not yet on live paths
  const experimental = SKILL_CATALOGUE.filter((s) => s.status === 'experimental').map((s) => s.skillKey);
  assert.deepEqual(experimental, ['document_qa']);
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
  const result = matchSkills(catalogue, { product: 'vega', topicHint: 'quality check review this draft proofread', taskType: 'document_analysis' });
  assert.ok(result.rejected.some((r) => r.skillKey === 'document_qa' && r.reason === 'status_not_allowed'));
  // but an explicit allowedStatuses list can include it (the eval harness will)
  const explicit = matchSkills(catalogue, {
    product: 'vega',
    topicHint: 'quality check review this draft proofread',
    taskType: 'document_analysis',
    allowedStatuses: ['experimental', 'tested', 'approved'],
  });
  assert.ok(explicit.matched.some((s) => s.skillKey === 'document_qa'));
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

test('Phase 3 D2 stability: catalogue block triggers stay appended (first-5 pinned, budget held)', () => {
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
  // the vega catalogue block still renders within budget with matter intelligence listed
  const block = renderSkillCatalogueBlock(SKILL_CATALOGUE)!;
  assert.ok(block.includes('matter_intelligence'));
  assert.ok(block.length <= SKILL_CATALOGUE_BUDGET_CHARS);
});

// ─── Prompt rendering + budgets ─────────────────────────────────────────────

test('the always-present catalogue block stays tiny (prompt-size budget gate)', () => {
  const block = renderSkillCatalogueBlock(SKILL_CATALOGUE)!;
  assert.ok(block, 'the block renders');
  assert.ok(block.length <= SKILL_CATALOGUE_BUDGET_CHARS, `catalogue block is ${block.length} chars (budget ${SKILL_CATALOGUE_BUDGET_CHARS})`);
  for (const skill of SKILL_CATALOGUE.filter((s) => PRODUCTION_SKILL_STATUSES.includes(s.status))) {
    assert.ok(block.includes(skill.skillKey), `${skill.skillKey} listed`);
  }
  // experimental skills never appear in the production catalogue block
  assert.ok(!block.includes('document_qa'));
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
  assert.ok(versions.some((v) => v.skillKey === 'authority_verification' && v.version === 2));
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

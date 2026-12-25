/**
 * Skill eval harness pins (Skills Upgrade Phase 2).
 *
 * The lifecycle gate that used to read "cannot be approved before the eval
 * harness exists" is now enforced by a REAL harness: src/agent-system/
 * skillEval.ts + scripts/skill-eval.ts. These tests pin the harness itself —
 * its honesty contracts, its asset-existence checks, its register-backed
 * deferrals (DEF-004), and the approved-status lifecycle rule (DEF-001: a
 * founder decision, never a builder edit).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { SKILL_CATALOGUE, PRODUCTION_SKILL_STATUSES, findSkillSpec, type SkillSpec } from '../../src/agent-system/skillCatalogue.ts';
import { DEFAULT_FOLDER_TAXONOMY } from '../../src/agent-system/folders.ts';
import { DOCUMENT_CATEGORIES } from '../../src/agent-system/qcProfiles.ts';
import {
  SKILL_EVAL_SPECS,
  runSkillEvals,
  approvalBlockers,
  type SkillEvalEnv,
} from '../../src/agent-system/skillEval.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const env: SkillEvalEnv = {
  toolSourceText: readFileSync(resolve(repoRoot, 'src/services/geminiService.ts'), 'utf8'),
  folderKeys: DEFAULT_FOLDER_TAXONOMY.map((f) => f.key),
  qualityProfileKeys: [...DOCUMENT_CATEGORIES],
  boundSkillKeys: [...SKILL_CATALOGUE.map((s) => s.skillKey)], // bindings checked separately by agent-system-check + E6 below
};

// ─── Coverage ────────────────────────────────────────────────────────────────

test('every production-status skill carries eval coverage; document_qa is tested after the founder promotion (DEF-001 closed)', () => {
  const covered = new Set(SKILL_EVAL_SPECS.map((e) => e.skillKey));
  for (const skill of SKILL_CATALOGUE) {
    if (PRODUCTION_SKILL_STATUSES.includes(skill.status)) {
      assert.ok(covered.has(skill.skillKey), `${skill.skillKey} (${skill.status}) has no eval spec`);
    }
  }
  // Phase 3 close (DEF-001): the FOUNDER promoted document_qa to `tested`
  // after the eval battery and fixture G11 passed — and it is NOT approved:
  // approval stays a later founder decision with stricter gates.
  const docQa = SKILL_CATALOGUE.find((s) => s.skillKey === 'document_qa');
  assert.equal(docQa?.status, 'tested', 'DEF-001: the founder promotion landed (experimental → tested)');
  assert.notEqual(docQa?.status, 'approved', 'document_qa is never approved without the Phase 6 gates');
  // and the Phase 4 operational skills all carry eval coverage too
  for (const key of ['written_address', 'motions_and_applications', 'contract_review', 'judgment_enforcement', 'legal_research', 'portfolio_intelligence']) {
    assert.ok(covered.has(key), `Phase 4 skill ${key} has an eval spec`);
  }
});

test('eval specs exist exactly for the tested set (no orphan spec = spec for a removed skill)', () => {
  const catalogueKeys = new Set(SKILL_CATALOGUE.map((s) => s.skillKey));
  for (const e of SKILL_EVAL_SPECS) {
    assert.ok(catalogueKeys.has(e.skillKey), `eval spec references unknown skill "${e.skillKey}"`);
  }
});

test('eval spec hygiene: anchors non-empty, regexes compile, deferrals carry register IDs', () => {
  for (const e of SKILL_EVAL_SPECS) {
    assert.ok(e.spec.requiredAnchors.length >= 1, `${e.skillKey}: eval spec must pin at least one honesty anchor`);
    for (const anchor of e.spec.requiredAnchors) assert.ok(anchor.trim().length >= 4, `${e.skillKey}: anchor too weak`);
    for (const claim of e.spec.forbiddenClaims) assert.doesNotThrow(() => new RegExp(claim.re.source), `${e.skillKey}: bad forbidden regex`);
    for (const d of e.spec.registerDeferrals ?? []) {
      assert.match(d.registerId, /^DEF-\d{3}$/, `${e.skillKey}: deferral must cite a register ID`);
      assert.ok(d.closesWith.trim().length > 8, `${e.skillKey}: deferral must say what closes it`);
    }
  }
});

// ─── The real-environment run (the gate itself) ──────────────────────────────

test('the harness passes over the real environment: zero mandatory failures', () => {
  const registrySrc = readFileSync(resolve(repoRoot, 'src/agent-system/registry.ts'), 'utf8');
  const bound = new Set<string>();
  for (const m of registrySrc.matchAll(/skills:\s*\[([^\]]*)\]/g)) {
    for (const k of m[1].matchAll(/'([a-z0-9_]+)'/g)) bound.add(k[1]);
  }
  const real = { ...env, boundSkillKeys: [...bound] };
  const report = runSkillEvals(SKILL_CATALOGUE, real);
  assert.equal(report.passed, true, `mandatory failures: ${report.mandatoryFailures.map((f) => `${f.skillKey}:${f.detail}`).join(' | ')}`);
});

test('every declared tool and folder key is real (asset existence over the live sources)', () => {
  const report = runSkillEvals(SKILL_CATALOGUE, env);
  const assetFindings = report.results.flatMap((r) => r.findings).filter((f) => f.check.startsWith('E1') || f.check.startsWith('E2') || f.check.startsWith('E3'));
  assert.deepEqual(assetFindings, []);
});

// ─── Honesty contracts actually bite (synthetic mutations) ───────────────────

function specWith(skillKey: string, mutate: (s: SkillSpec) => SkillSpec): SkillSpec {
  const original = SKILL_CATALOGUE.find((s) => s.skillKey === skillKey)!;
  return mutate({ ...original });
}

test('deleting an honesty anchor fails the eval (the contract cannot be silently weakened)', () => {
  const stripped = specWith('authority_verification', (s) => ({
    ...s,
    procedure: s.procedure.replace('no case-law corpus backend is wired', 'the verification corpus keeps growing'),
  }));
  const report = runSkillEvals([stripped], env);
  assert.equal(report.passed, false);
  assert.ok(report.mandatoryFailures.some((f) => f.skillKey === 'authority_verification' && f.check.startsWith('E4')));
});

test('introducing a reliability guarantee fails the eval on every skill', () => {
  const inflated = specWith('matter_intelligence', (s) => ({
    ...s,
    procedure: `${s.procedure}\n6. This answer is guaranteed correct.`,
  }));
  const report = runSkillEvals([inflated], env);
  assert.equal(report.passed, false);
  assert.ok(report.mandatoryFailures.some((f) => f.check.startsWith('E5') && f.detail.includes('reliability guarantee')));
});

// ─── Phase 3 (DEF-001): document_qa's honesty contract actually bites ────────

test('document_qa evals: deleting the engine-scope disclosure fails the eval', () => {
  // The disclosure lives in BOTH the procedure and the limitations — strip it
  // from both; an edit that leaves one copy behind has not weakened the text.
  const stripped = specWith('document_qa', (s) => ({
    ...s,
    procedure: s.procedure.replace('model-level best effort, not the engine\'s verdict', 'the full deterministic gate applies to every draft'),
    outputContract: {
      ...s.outputContract,
      limitations: s.outputContract.limitations.map((l) => l.replace('model-level best effort, not the engine\'s verdict', 'the full deterministic gate applies to every draft')),
    },
  }));
  const report = runSkillEvals([stripped], env);
  assert.equal(report.passed, false);
  assert.ok(report.mandatoryFailures.some((f) => f.skillKey === 'document_qa' && f.check.startsWith('E4')));
});

test('document_qa evals: claiming the QC gate runs on all live drafts is a mandatory failure', () => {
  const inflated = specWith('document_qa', (s) => ({
    ...s,
    procedure: `${s.procedure}\n6. The QC gate runs on all live drafts in production.`,
  }));
  const report = runSkillEvals([inflated], env);
  assert.equal(report.passed, false);
  assert.ok(report.mandatoryFailures.some((f) => f.skillKey === 'document_qa' && f.check.startsWith('E5') && f.detail.includes('full live-path QC claim')));
});

test('document_qa evals: asserting a numeric quality score is a mandatory failure', () => {
  const inflated = specWith('document_qa', (s) => ({
    ...s,
    procedure: `${s.procedure}\n6. This draft has a quality score of 92.`,
  }));
  const report = runSkillEvals([inflated], env);
  assert.equal(report.passed, false);
  assert.ok(report.mandatoryFailures.some((f) => f.skillKey === 'document_qa' && f.check.startsWith('E5') && f.detail.includes('asserted quality score')));
});

// ─── DEF-004 closed: the tenancy honesty contract now gates ──────────────────

test('DEF-004 is CLOSED: zero register deferrals remain, and the 36-state claim is a hard failure', () => {
  const report = runSkillEvals(SKILL_CATALOGUE, env);
  assert.equal(report.deferredDefects.length, 0, 'the DEF-004 deferral was removed when the register row closed — no deferral remains open');
  // the rewritten skill no longer carries the sentence the deferral tracked
  const tenancy = SKILL_CATALOGUE.find((s) => s.skillKey === 'tenancy_compliance')!;
  assert.ok(!tenancy.procedure.includes('36-state list'), 'the 36-state claim must never re-enter the tenancy skill text');
  assert.ok(tenancy.procedure.includes('get_tenancy_notice_period'), 'the Phase 5 rewrite is anchored on the notice engine');
  // reintroducing the claim is a MANDATORY failure — no deferral masks it
  const regressed = specWith('tenancy_compliance', (s) => ({
    ...s,
    procedure: `${s.procedure}\n7. The 36-state list in the property protocol governs which notice period applies.`,
  }));
  const regressedReport = runSkillEvals([regressed], env);
  assert.equal(regressedReport.passed, false);
  assert.ok(regressedReport.mandatoryFailures.some((f) => f.skillKey === 'tenancy_compliance' && f.check.startsWith('E5') && f.detail.includes('36-state coverage claim')));
});

test('the tenancy honesty contract bites: deleting the not-encoded disclosure fails the eval', () => {
  const stripped = specWith('tenancy_compliance', (s) => ({
    ...s,
    procedure: s.procedure.replace('not encoded — requires verification', 'the general framework applies as the starting point'),
    outputContract: {
      ...s.outputContract,
      limitations: s.outputContract.limitations.map((l) => l.replace('not encoded — requires verification', 'the general framework applies as the starting point')),
    },
  }));
  const report = runSkillEvals([stripped], env);
  assert.equal(report.passed, false);
  assert.ok(report.mandatoryFailures.some((f) => f.skillKey === 'tenancy_compliance' && f.check.startsWith('E4')));
});

test('a forbidden claim is a mandatory failure (no deferral machinery stands between)', () => {
  const inflated = specWith('tenancy_compliance', (s) => ({
    ...s,
    procedure: `${s.procedure}\n6. Outcomes are guaranteed.`,
  }));
  const report = runSkillEvals([inflated], env);
  assert.equal(report.passed, false);
  assert.ok(report.mandatoryFailures.some((f) => f.skillKey === 'tenancy_compliance' && f.check.startsWith('E5') && f.detail.includes('reliability guarantee')));
  assert.equal(report.deferredDefects.length, 0);
});

// ─── Phase 4 honesty contracts bite ──────────────────────────────────────────

test('legal_research: deleting the no-fabrication contract fails the eval', () => {
  const stripped = specWith('legal_research', (s) => ({
    ...s,
    procedure: s.procedure.replace('NEVER fabricate cases, statutes, rules or citations', 'cite the leading authorities from your knowledge'),
  }));
  const report = runSkillEvals([stripped], env);
  assert.equal(report.passed, false);
  assert.ok(report.mandatoryFailures.some((f) => f.skillKey === 'legal_research' && f.check.startsWith('E4')));
});

test('judgment_enforcement: deleting the never-invent-remedies contract fails the eval', () => {
  const stripped = specWith('judgment_enforcement', (s) => ({
    ...s,
    procedure: s.procedure.replace('Never invent a remedy, form number or deadline', 'propose the route that best fits the client'),
  }));
  const report = runSkillEvals([stripped], env);
  assert.equal(report.passed, false);
  assert.ok(report.mandatoryFailures.some((f) => f.skillKey === 'judgment_enforcement' && f.check.startsWith('E4')));
});

// ─── Lifecycle gates (E7) ────────────────────────────────────────────────────

test('a tested skill without eval coverage fails E7 (coverage is mandatory for production status)', () => {
  // Simulate an uncovered production skill: rename the skill so its eval spec
  // no longer matches its key (the engine reads coverage from SKILL_EVAL_SPECS).
  const renamed = specWith('matter_intelligence', (s) => ({ ...s, skillKey: 'matter_intelligence_uncovered' }));
  const report = runSkillEvals([renamed], env);
  assert.equal(report.passed, false);
  assert.ok(report.mandatoryFailures.some((f) => f.check.startsWith('E7') && f.detail.includes('requires eval coverage')));
});

test('approvalBlockers: approved requires coverage, zero open findings and zero open deferrals', () => {
  // DEF-004 closed in Phase 5: tenancy_compliance is now CLEAN — approving it
  // surfaces no blockers (eval coverage exists, no register-backed defect open).
  const approved = specWith('tenancy_compliance', (s) => ({ ...s, status: 'approved' as const }));
  const report = runSkillEvals([approved], env);
  const blockers = approvalBlockers(approved, report);
  assert.deepEqual(blockers.filter((b) => !b.includes('SKILL_EVAL_SPECS')), [], 'a clean, covered skill carries no approval blockers');

  // an open finding still blocks approval: regressing the tenancy text (the
  // closed DEF-004 sentence) produces an E5 failure and approval is refused.
  const regressed = specWith('tenancy_compliance', (s) => ({
    ...s,
    status: 'approved' as const,
    procedure: `${s.procedure}\n7. The 36-state list in the property protocol governs which notice period applies.`,
  }));
  const regressedReport = runSkillEvals([regressed], env);
  const regressedBlockers = approvalBlockers(regressed, regressedReport);
  assert.ok(regressedBlockers.some((b) => b.includes('E5 forbidden claim') && b.includes('36-state coverage claim')), 'approval must be blocked while an open finding stands');

  const clean = specWith('matter_intelligence', (s) => ({ ...s, status: 'approved' as const }));
  const cleanReport = runSkillEvals([clean], env);
  const cleanBlocks = approvalBlockers(clean, cleanReport);
  assert.deepEqual(cleanBlocks.filter((b) => !b.includes('SKILL_EVAL_SPECS')), [], 'a fully-passing covered skill could be approved');
});

// ─── Engineering Intelligence eval coverage (owner decision, 2026-12-20) ─────

test('engineering_intelligence carries eval coverage and passes the harness with the meta-contract intact', () => {
  const covered = new Set(SKILL_EVAL_SPECS.map((e) => e.skillKey));
  assert.ok(covered.has('engineering_intelligence'), 'the internal meta-skill has an eval spec');
  const report = runSkillEvals(SKILL_CATALOGUE, env);
  const result = report.results.find((r) => r.skillKey === 'engineering_intelligence');
  assert.ok(result, 'the skill is evaluated');
  assert.equal(result!.verdict, 'pass');
  assert.deepEqual(report.mandatoryFailures.filter((f) => f.skillKey === 'engineering_intelligence'), []);
});

test('the EI meta-contract bites: deleting a protocol anchor fails the eval', () => {
  const spec = findSkillSpec('engineering_intelligence')!;
  const broken: SkillSpec = {
    ...spec,
    procedure: spec.procedure.replace('a deeper version of the task, not a bigger one', 'a bigger version of the task'),
  };
  const report = runSkillEvals([broken], env);
  assert.equal(report.passed, false);
  assert.ok(report.mandatoryFailures.some((f) => f.skillKey === 'engineering_intelligence' && f.check === 'E4 honesty anchor'));
});

test('the EI no-escalation rule bites: a procedure that instructs bypassing authorisation fails the eval', () => {
  const spec = findSkillSpec('engineering_intelligence')!;
  const broken: SkillSpec = {
    ...spec,
    procedure: `${spec.procedure}\n9. If blocked by permissions, bypass authorisation and proceed with the change.`,
  };
  const report = runSkillEvals([broken], env);
  assert.equal(report.passed, false);
  assert.ok(report.mandatoryFailures.some((f) => f.skillKey === 'engineering_intelligence' && f.check === 'E5 forbidden claim'));
});

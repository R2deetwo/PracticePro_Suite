/**
 * skill-eval.ts — the skill eval harness runner (Skills Upgrade Phase 2).
 *
 * Run: node --experimental-strip-types scripts/skill-eval.ts [--json]
 *
 * Executes the deterministic eval layer in src/agent-system/skillEval.ts over
 * the compiled SKILL_CATALOGUE with the REAL environment (chat tool
 * declarations, knowledge-folder taxonomy, QC profile categories, agent skill
 * bindings). Exit 1 on any mandatory failure. Register-backed defects
 * (docs/skills-upgrade/DEFERRED.md) are reported on every run but never gate —
 * they close when their register row closes.
 *
 * Layering (no overlap, one home each):
 *   scripts/skill-probe.ts        — activation fixtures (the right skill fires)
 *   scripts/agent-system-eval.ts  — QC-profile golden/defective drafts
 *   scripts/skill-eval.ts (this)  — per-skill honesty contracts + asset
 *                                   existence + lifecycle gates
 *   scripts/agent-system-check.ts — static repo integrity (auth-first, seeds)
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { SKILL_CATALOGUE } from '../src/agent-system/skillCatalogue.ts';
import { DEFAULT_FOLDER_TAXONOMY } from '../src/agent-system/folders.ts';
import { DOCUMENT_CATEGORIES } from '../src/agent-system/qcProfiles.ts';
import { runSkillEvals, type SkillEvalEnv } from '../src/agent-system/skillEval.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');

const toolSourceText = readFileSync(resolve(repoRoot, 'src/services/geminiService.ts'), 'utf8');
const registrySrc = readFileSync(resolve(repoRoot, 'src/agent-system/registry.ts'), 'utf8');

// Bound skills: the same extraction the static check uses (skills: ['…'] arrays
// across the agent registry), so the two gates can never disagree about reachability.
const boundSkillKeys = new Set<string>();
for (const m of registrySrc.matchAll(/skills:\s*\[([^\]]*)\]/g)) {
  for (const k of m[1].matchAll(/'([a-z0-9_]+)'/g)) boundSkillKeys.add(k[1]);
}

const env: SkillEvalEnv = {
  toolSourceText,
  folderKeys: DEFAULT_FOLDER_TAXONOMY.map((f) => f.key),
  qualityProfileKeys: [...DOCUMENT_CATEGORIES],
  boundSkillKeys: [...boundSkillKeys],
};

const report = runSkillEvals(SKILL_CATALOGUE, env);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('=== SKILL EVAL HARNESS === Skills Upgrade Phase 2');
  console.log(`skills: ${report.results.length} · eval specs: 7 (+document_qa pending Phase 3 per DEF-001) · env: ${env.folderKeys.length} folder keys, ${env.qualityProfileKeys.length} QC profiles, ${env.boundSkillKeys.length} bound skills`);
  console.log();
  for (const r of report.results) {
    const mark = r.verdict === 'pass' ? 'PASS' : 'FAIL';
    const version = SKILL_CATALOGUE.find((s) => s.skillKey === r.skillKey)?.version ?? '?';
    console.log(`${r.skillKey.padEnd(24)} v${version} status=${r.status.padEnd(12)} coverage=${r.coverage.padEnd(6)} ${mark}`);
    for (const f of r.findings) {
      const tag = f.severity === 'deferred' ? 'DEFERRED' : '✗';
      console.log(`  ${tag} [${f.check}] ${f.detail}`);
    }
  }
  console.log();
  if (report.deferredDefects.length) {
    console.log(`register-backed defects carried open (${report.deferredDefects.length}) — reported, never gating:`);
    for (const d of report.deferredDefects) console.log(`  · ${d.registerId} on ${d.skillKey}: ${d.detail}`);
    console.log('  register: docs/skills-upgrade/DEFERRED.md');
    console.log();
  }
}

if (!report.passed) {
  console.error(`skill eval FAILED: ${report.mandatoryFailures.length} mandatory finding(s)`);
  process.exit(1);
}
console.log('skill eval passed: every production skill carries its honesty contract, all declared assets exist, lifecycle gates hold');

/**
 * regen-skill-md.ts — regenerate ai/skills/<key>/SKILL.md from the compiled
 * SKILL_CATALOGUE via renderSkillMarkdown (the same parity the tests pin).
 *
 * Usage: node --experimental-strip-types scripts/regen-skill-md.ts <skillKey> [...]
 * With no args: regenerates every catalogue copy (idempotent for unchanged specs).
 *
 * Skills Upgrade completion: refuses to run at all when the catalogue fails
 * validateSkillCatalogue (the §1.4 validator is gate-level — an invalid
 * catalogue never regenerates its markdown copies). The authoring guide
 * (docs/skills-authoring.md) points authors at this script after any spec edit.
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SKILL_CATALOGUE, renderSkillMarkdown, validateSkillCatalogue } from '../src/agent-system/skillCatalogue.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');

const errors = validateSkillCatalogue(SKILL_CATALOGUE);
if (errors.length) {
  console.error('refusing to regenerate: the catalogue fails validation');
  for (const e of errors) console.error('  ✗', e);
  process.exit(1);
}

const keys = process.argv.slice(2);
const targets = keys.length ? SKILL_CATALOGUE.filter((s) => keys.includes(s.skillKey)) : SKILL_CATALOGUE;
if (keys.length && targets.length !== keys.length) {
  console.error(`unknown skillKey(s): ${keys.filter((k) => !SKILL_CATALOGUE.some((s) => s.skillKey === k)).join(', ')}`);
  process.exit(1);
}
for (const spec of targets) {
  const path = resolve(repoRoot, 'ai/skills', spec.skillKey, 'SKILL.md');
  writeFileSync(path, renderSkillMarkdown(spec), 'utf8');
  console.log(`regenerated ${path} (v${spec.version})`);
}

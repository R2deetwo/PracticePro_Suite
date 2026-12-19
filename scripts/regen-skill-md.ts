/**
 * regen-skill-md.ts — regenerate ai/skills/<key>/SKILL.md from the compiled
 * SKILL_CATALOGUE via renderSkillMarkdown (the same parity the tests pin).
 *
 * Usage: node --experimental-strip-types scripts/regen-skill-md.ts <skillKey> [...]
 * With no args: regenerates every catalogue copy (idempotent for unchanged specs).
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { SKILL_CATALOGUE, renderSkillMarkdown } from '../src/agent-system/skillCatalogue.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');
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

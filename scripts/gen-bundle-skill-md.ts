/**
 * One-shot generator: writes ai/skills/procedural_bundle_planning/SKILL.md
 * from the catalogue spec (renderSkillMarkdown) and pins the round-trip
 * (parse(render(spec)) deep-equals the spec). Run:
 *   node --experimental-strip-types scripts/gen-bundle-skill-md.ts
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert';
import { SKILL_CATALOGUE, renderSkillMarkdown, parseSkillMarkdown } from '../src/agent-system/skillCatalogue.ts';

const spec = SKILL_CATALOGUE.find((s) => s.skillKey === 'procedural_bundle_planning');
if (!spec) throw new Error('procedural_bundle_planning spec missing from SKILL_CATALOGUE');
const md = renderSkillMarkdown(spec);
mkdirSync('ai/skills/procedural_bundle_planning', { recursive: true });
writeFileSync('ai/skills/procedural_bundle_planning/SKILL.md', md, 'utf8');
const parsed = parseSkillMarkdown(md);
// Field-by-field pinning (same discipline as skillCatalogue.test.ts — the
// parse carries empty requires/conflictsWith arrays for absent fields).
deepStrictEqual(parsed.skillKey, spec.skillKey);
deepStrictEqual(parsed.name, spec.name);
deepStrictEqual(parsed.description, spec.description);
deepStrictEqual(parsed.domain, spec.domain);
deepStrictEqual(parsed.jurisdiction, spec.jurisdiction);
deepStrictEqual(parsed.product, spec.product);
deepStrictEqual(parsed.procedure, spec.procedure);
deepStrictEqual(parsed.status, spec.status);
deepStrictEqual(parsed.version, spec.version);
deepStrictEqual(parsed.changelog, spec.changelog);
deepStrictEqual([...parsed.activation.triggers], [...spec.activation.triggers]);
deepStrictEqual([...parsed.activation.taskTypes], [...spec.activation.taskTypes]);
deepStrictEqual([...parsed.activation.requiredContext ?? []], [...spec.activation.requiredContext ?? []]);
deepStrictEqual([...parsed.references], [...spec.references]);
deepStrictEqual([...parsed.templates], [...spec.templates]);
deepStrictEqual([...parsed.tools], [...spec.tools]);
deepStrictEqual(parsed.outputContract.shape, spec.outputContract.shape);
deepStrictEqual(parsed.outputContract.qualityProfile, spec.outputContract.qualityProfile);
deepStrictEqual([...parsed.outputContract.limitations], [...spec.outputContract.limitations]);
deepStrictEqual(parsed.outputContract.humanReviewRequired, spec.outputContract.humanReviewRequired);
console.log('SKILL.md written + round-trip pinned:', 'ai/skills/procedural_bundle_planning/SKILL.md');

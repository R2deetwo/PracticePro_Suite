/**
 * skill-probe — golden activation fixture runner (Skills Upgrade Phase 0, D1).
 *
 * Runs every fixture in tests/agent-system/fixtures/skillActivation.golden.json
 * through the REAL matching stack — inferTaskTypeFromText (and, once Phase 1
 * ships it, inferTaskTypesFromText) + matchSkills with the AGENT REGISTRY
 * bindings (findAgentSpec(agent)?.skills) — and reports per fixture:
 *
 *   id · agent · phase · inferred task type(s) · matched skills ·
 *   rejected skills with their matcher reasons · PASS / FAIL / PENDING.
 *
 * Rules implemented (Skills Upgrade §8.2 / §8.5):
 *   - every mustMatch skill present, every mustNotMatch skill absent;
 *   - a fixture whose target phase has not been reached is PENDING — never
 *     a pass and never a failure;
 *   - product_mismatch / not_bound_to_agent / status_not_allowed are
 *     boundary rejections, NOT activation failures: they are reported on a
 *     separate line (the probe must still surface the actual reason) and a
 *     mustNotMatch skill that was boundary-rejected did not activate, so the
 *     negative expectation holds;
 *   - exit code 1 when any FAIL belongs to a fixture whose phase is at or
 *     below --phase N (default 99 — everything mandatory, e.g. the final
 *     full-suite run).
 *
 * Usage:
 *   node --experimental-strip-types scripts/skill-probe.ts [--phase N] [--quiet]
 *
 * Phase 0 baseline: run with --phase 0 to see every fixture PENDING with its
 * actual behaviour (the "Today" column), and with the default to see the full
 * mandatory set fail while the target skills do not exist yet.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import * as catalogue from '../src/agent-system/skillCatalogue.ts';
import { findAgentSpec, type AgentSpec } from '../src/agent-system/registry.ts';

const {
    SKILL_CATALOGUE,
    matchSkills,
    inferTaskTypeFromText,
    renderSkillCatalogueBlock,
    PRODUCTION_SKILL_STATUSES,
} = catalogue as typeof import('../src/agent-system/skillCatalogue.ts');

// Phase 1 introduces inferTaskTypesFromText; feature-detect so the same probe
// runs unchanged at the Phase 0 baseline (multi-label falls back to the single
// label, which is exactly what the production call site does via
// `args.taskTypes ?? [taskType]`).
const inferTaskTypesFromText = (catalogue as Record<string, unknown>).inferTaskTypesFromText as
    | ((text: string) => string[])
    | undefined;

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');
const fixturePath = resolve(repoRoot, 'tests/agent-system/fixtures/skillActivation.golden.json');

interface GoldenFixture {
    id: string;
    kind: 'activation' | 'negative';
    phase: number;
    agent: string;
    prompt: string;
    expectedTaskTypes: string[];
    mustMatch: string[];
    mustNotMatch: string[];
    softMatch?: string[];
    notes?: string;
}

interface FixtureFile {
    fixtures: GoldenFixture[];
}

const args = process.argv.slice(2);
const phaseArg = args.indexOf('--phase');
const effectivePhase = phaseArg >= 0 ? Number(args[phaseArg + 1]) : 99;
const quiet = args.includes('--quiet');

const file: FixtureFile = JSON.parse(readFileSync(fixturePath, 'utf8'));
const fixtures = file.fixtures;

const knownKeys = new Set(SKILL_CATALOGUE.map((s) => s.skillKey));
const catalogueByKey = new Map(SKILL_CATALOGUE.map((s) => [s.skillKey, s]));

interface ProbeResult {
    id: string;
    phase: number;
    agent: string;
    status: 'PASS' | 'FAIL' | 'PENDING';
    mandatory: boolean;
    matched: string[];
    matcherRejections: { skillKey: string; reason: string }[];
    boundaryRejections: { skillKey: string; reason: string }[];
    missingMustMatch: string[];
    notInCatalogue: string[];
    mustNotMatchViolations: string[];
    softMisses: string[];
    taskTypes: string[];
}

const results: ProbeResult[] = [];

for (const fixture of fixtures) {
    const agent: AgentSpec | undefined = findAgentSpec(fixture.agent);
    const product = agent?.product ?? 'vega';
    const allowedSkillKeys = agent?.skills ?? [];

    const singleType = inferTaskTypeFromText(fixture.prompt);
    const taskTypes = inferTaskTypesFromText ? inferTaskTypesFromText(fixture.prompt) : [singleType];

    const { matched, rejected } = matchSkills(SKILL_CATALOGUE, {
        product,
        taskType: singleType,
        // Passed as soon as the matcher supports it; at the Phase 0 baseline the
        // matcher reads taskType only, which is the pre-Phase-1 behaviour.
        taskTypes,
        topicHint: fixture.prompt,
        contextKeys: [],
        allowedSkillKeys,
    });

    const matchedKeys = matched.map((s) => s.skillKey);
    const matchedSet = new Set(matchedKeys);
    const matcherRejections = rejected.filter((r) => !['product_mismatch', 'not_bound_to_agent', 'status_not_allowed'].includes(r.reason));
    const boundaryRejections = rejected.filter((r) => ['product_mismatch', 'not_bound_to_agent', 'status_not_allowed'].includes(r.reason));

    const missingMustMatch = fixture.mustMatch.filter((key) => !matchedSet.has(key));
    const notInCatalogue = fixture.mustMatch.filter((key) => !knownKeys.has(key));
    const mustNotMatchViolations = fixture.mustNotMatch.filter((key) => matchedSet.has(key));
    const softMisses = (fixture.softMatch ?? []).filter((key) => !matchedSet.has(key));

    const mandatory = fixture.phase <= effectivePhase;
    const pass = missingMustMatch.length === 0 && mustNotMatchViolations.length === 0;
    const status: ProbeResult['status'] = mandatory ? (pass ? 'PASS' : 'FAIL') : 'PENDING';

    results.push({
        id: fixture.id,
        phase: fixture.phase,
        agent: fixture.agent,
        status,
        mandatory,
        matched: matchedKeys,
        matcherRejections,
        boundaryRejections,
        missingMustMatch,
        notInCatalogue,
        mustNotMatchViolations,
        softMisses,
        taskTypes,
    });
}

// ─── Report ──────────────────────────────────────────────────────────────────
const pad = (s: string, n: number) => (s.length >= n ? s : s + ' '.repeat(n - s.length));

console.log('skill-probe — golden activation fixtures');
console.log(`fixtures: ${fixtures.length} · effective phase: ${effectivePhase === 99 ? '99 (all mandatory)' : effectivePhase} · catalogue skills: ${SKILL_CATALOGUE.length}`);
console.log(`task-type inference: ${inferTaskTypesFromText ? 'multi-label (inferTaskTypesFromText)' : 'single-label (Phase 0 baseline: inferTaskTypeFromText)'}`);
console.log('');

let pass = 0;
let fail = 0;
let pending = 0;
const failingIds: string[] = [];

for (const r of results) {
    if (r.status === 'PASS') pass++;
    else if (r.status === 'FAIL') { fail++; failingIds.push(r.id); }
    else pending++;

    if (quiet && r.status !== 'FAIL') continue;

    console.log(`${pad(r.id, 5)} phase ${r.phase} · ${pad(r.agent, 5)} · ${r.status}${r.status === 'PENDING' ? ' (target phase not reached)' : ''}`);
    console.log(`      prompt:    ${r.taskTypes.length ? '' : ''}${fixturePrompt(r.id)}`);
    console.log(`      taskType:  ${r.taskTypes.join(' → ')}`);
    console.log(`      matched:   ${r.matched.length ? r.matched.join(', ') : '(none)'}`);
    if (r.matcherRejections.length) {
        console.log(`      rejected:  ${r.matcherRejections.map((x) => `${x.skillKey}=${x.reason}`).join(', ')}`);
    }
    if (r.boundaryRejections.length) {
        console.log(`      boundary (not activation failures): ${r.boundaryRejections.map((x) => `${x.skillKey}=${x.reason}`).join(', ')}`);
    }
    if (r.notInCatalogue.length) {
        console.log(`      not yet in catalogue: ${r.notInCatalogue.join(', ')}`);
    }
    if (r.status !== 'PENDING') {
        if (r.missingMustMatch.length) console.log(`      MISSING mustMatch: ${r.missingMustMatch.join(', ')}`);
        if (r.mustNotMatchViolations.length) console.log(`      mustNotMatch ACTIVATED: ${r.mustNotMatchViolations.join(', ')}`);
    }
    if (r.softMisses.length) console.log(`      soft (informational, not gating): ${r.softMisses.join(', ')} did not match`);
}

console.log('');
console.log(`SUMMARY: ${pass} pass · ${fail} fail · ${pending} pending (of ${fixtures.length})`);
if (failingIds.length) console.log(`FAILING: ${failingIds.join(', ')}`);
const gateFailures = results.filter((r) => r.status === 'FAIL' && r.phase <= effectivePhase);
console.log(`gate failures (phase <= ${effectivePhase}): ${gateFailures.length}`);
process.exitCode = gateFailures.length ? 1 : 0;

function fixturePrompt(id: string): string {
    const f = fixtures.find((x) => x.id === id);
    return f ? `"${f.prompt}"` : '(prompt not found)';
}

// ─── D2 evidence (catalogue block sizes as they are today) ───────────────────
// Printed after the probe summary so one command returns both artifacts.
console.log('');
console.log('catalogue block sizes (renderSkillCatalogueBlock, tested/approved only):');
for (const agentKey of ['aloa', 'aria']) {
    const agent = findAgentSpec(agentKey);
    const bound = new Set(agent?.skills ?? []);
    const product = agent?.product ?? 'vega';
    const entries = SKILL_CATALOGUE.filter((s) =>
        bound.has(s.skillKey) &&
        (PRODUCTION_SKILL_STATUSES as readonly string[]).includes(s.status) &&
        (s.product === 'all' || s.product === product),
    );
    const block = renderSkillCatalogueBlock(entries as never);
    console.log(`  ${agentKey} (${product}): skills ${entries.map((s) => s.skillKey).join(', ') || '(none)'}`);
    console.log(`  ${agentKey} block length: ${block ? block.length : 0} chars`);
}

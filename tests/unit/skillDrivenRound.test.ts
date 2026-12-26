/**
 * skillDrivenRound — Skill-Driven Intelligence Architecture, Phase 3 pins
 * (progressive loading + chat orchestration; owner-approved 2026-12-20).
 *
 * Phase 2 registered the skills (commit 663ce264: catalogue unconsumed).
 * Phase 3 is the wiring this suite pins:
 *   1. Per-turn progressive loading — the PII-stripped last user message is
 *      the topic hint (the same signal BRAIN / Rules & Forms already use);
 *      matched procedures load inside the instruction envelope, matched
 *      folder references load outside it, budget-capped.
 *   2. Instruction/data separation — renderInstructionEnvelope (built and
 *      tested since 2026-12-17, unwired until now) wraps the instructions in
 *      BOTH chat paths; reference data stays outside.
 *   3. The sanitisation asymmetry is closed — BRAIN snippets, Rules & Forms
 *      text and ALOA-X titles all pass the sanitiser like folder knowledge.
 *   4. Skill versions are tracked on turns (aloaMessages.metadata) and runs
 *      (agentExecutions.skillVersions), and chat-originated streamDraft runs
 *      land in the execution ledger (the zero-caller finding).
 *   5. The admin skills tab lives in the EXISTING panel — no new navigation,
 *      no skill pickers anywhere (non-goals §8).
 * The pure selection/matching/budget logic is pinned by the Node suite
 * (tests/agent-system/skillCatalogue.test.ts); this file pins the wiring.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const count = (src: string, needle: string) => src.split(needle).length - 1;

describe('Phase 3 — progressive loading: the per-turn skill context', () => {
  it('getSkillContext exists, reuses the pure selection + existing retrieval rules', () => {
    const backend = read('convex/knowledgeSystem.ts');
    expect(backend).toContain('export const getSkillContext');
    // pure, deterministic matching (Phase 2 module)
    expect(backend).toContain('matchSkills(specs, {');
    expect(backend).toContain('renderSkillProcedures(match.matched)');
    expect(backend).toContain('skillVersionsOf(match.matched)');
    // the existing selection rules stay THE rules (folder allow-list ∩ agent assignments)
    expect(backend).toContain('allowedFolderIds: skillFolderIds');
    expect(backend).toContain('assigned.has(id)');
    // per-turn re-ranking uses the shared tested helper
    expect(backend).toContain('rankByTopicHint(selection.selected, args.topicHint)');
  });

  it('AloaChat fetches the per-turn context with the PII-stripped hint and infers the task type', () => {
    const chat = read('src/components/aloa/AloaChat.tsx');
    expect(chat).toContain('api.knowledgeSystem.getSkillContext');
    expect(chat).toContain('topicHint: stripPII(content).slice(0, 600)');
    expect(chat).toContain('taskType: inferTaskTypeFromText(content)');
    // degrade-to-plain-chat contract: a fetch failure never blocks the turn
    expect(chat).toContain("'[SkillContext] selection skipped — degrading to plain chat:'");
  });

  it('the always-present catalogue is fetched, rendered and budget-capped', () => {
    const chat = read('src/components/aloa/AloaChat.tsx');
    expect(chat).toContain('api.skillDirectory.getSkillCatalogue');
    expect(chat).toContain('renderSkillCatalogueBlock(skillCatalogueQuery as any)');
    const catalogue = read('src/agent-system/skillCatalogue.ts');
    // Skills Upgrade completion (§4.2 restored): the budget is back to the
    // spec's 2,600 — the trigger list left the block (matching is server-side)
    // and descriptions were tightened to the §1.4 120-char one-line budget.
    expect(catalogue).toContain('SKILL_CATALOGUE_BUDGET_CHARS = 2600');
    const hub = read('src/agents/AgencyHub.ts');
    expect(hub).toContain('skillCatalogueBlock'); // injected with the protocol blocks
  });
});

describe('Phase 3 — instruction/data separation in BOTH chat paths', () => {
  it('the envelope wraps the instructions; procedures ride inside, references outside', () => {
    const svc = read('src/services/geminiService.ts');
    expect(count(svc, 'renderInstructionEnvelope(')).toBeGreaterThanOrEqual(2); // sendMessage + streamMessage
    expect(count(svc, 'const knowledgeBlock = context.skillContext?.references ?? context.knowledgeContext ?? null;')).toBe(2);
    expect(count(svc, '`${envelopedInstruction}\\n\\n${knowledgeBlock}`')).toBe(2);
    // procedures are INSTRUCTION content — inside the envelope, before it closes
    expect(svc).toContain('skillProcedures ? `${systemInstructionBase}\\n\\n${skillProcedures}` : systemInstructionBase');
    // the three outgoing payloads are byte-identical in shape to pre-Phase-3
    expect(count(svc, 'stripPII(systemInstructionWithKnowledge + researchSuffix)')).toBe(3);
  });

  it('the sanitisation asymmetry is closed: every injected reference channel is neutralised', () => {
    const svc = read('src/services/geminiService.ts');
    expect(count(svc, 'sanitiseReferenceData(await context.searchBrain')).toBe(2); // both paths
    expect(count(svc, 'sanitiseReferenceData(await context.searchLegalRepo')).toBe(2); // both paths
    const hub = read('src/agents/AgencyHub.ts');
    expect(hub).toContain("sanitiseReferenceData(String(d.fileName || '')).text"); // ALOA-X titles
  });
});

describe('Phase 3 — skill-version tracking and the execution ledger', () => {
  it('turns record active skill versions on the aloaMessages row', () => {
    const chat = read('src/components/aloa/AloaChat.tsx');
    expect(chat).toContain('metadata: skillVersionsForTurn && skillVersionsForTurn.length ? { skills: skillVersionsForTurn } : undefined');
    expect(chat).toContain("skillVersionsForTurn = (perTurnSkillContext as any)?.skillVersions ?? null;");
    const schema = read('convex/schema.ts');
    expect(schema).toContain('metadata: v.optional(v.any())'); // aloaMessages (additive)
    // the server-side patch allowlist accepts it (scoped, not open-ended)
    expect(read('convex/myFunctions.ts')).toContain('"metadata",');
  });

  it('runs record skill versions and chat-originated streamDraft runs land in the ledger', () => {
    const schema = read('convex/schema.ts');
    expect(schema).toContain('skillVersions: v.optional(v.any())'); // agentExecutions (additive)
    const exec = read('convex/agentExecution.ts');
    expect(exec).toContain('skillVersions: args.skillVersions');
    const svc = read('src/services/geminiService.ts');
    expect(svc).toContain('export interface ExecutionLedger');
    expect(svc).toContain('ledgerExecutionId'); // start/complete/fail wiring
    expect(svc).toContain('never break drafting on ledger errors');
    const chat = read('src/components/aloa/AloaChat.tsx');
    // MERGE NOTE (2026-12-27): chat-originated drafting now runs through the
    // shared seven-stage pipeline (generationRouting.test.ts pins that); the
    // client execution ledger still wraps the run — start → complete/fail
    // around the pipeline call — so chat-originated runs stay visible on the
    // founder's execution board exactly as the intelligence round intended.
    expect(chat).toContain('draftExecutionLedger.start(');
    expect(chat).toContain('api.agentExecution.startExecution');
    expect(chat).toContain('api.agentExecution.completeExecution');
    expect(chat).toContain('api.agentExecution.failExecution');
  });
});

describe('Phase 3 — governance surfaces (existing panel, lifecycle gates)', () => {
  it('the skills tab lives in the existing admin panel — no new navigation', () => {
    const panel = read('src/components/settings/AgentSystemPanel.tsx');
    expect(panel).toContain('api.skillDirectory.listSkills');
    expect(panel).toContain('api.skillDirectory.seedSkillDirectory');
    expect(panel).toContain('api.skillDirectory.setSkillStatusForFirm');
    expect(panel).toContain('Initialise skill registry');
    // seeded-state is observable in the panel (the audit's §10 note)
    expect(panel).toContain('skillsUpserted');
  });

  it('the production lifecycle + product gates hold at the chat boundary', () => {
    const dir = read('convex/skillDirectory.ts');
    expect(dir).toContain('(PRODUCTION_SKILL_STATUSES as readonly string[]).includes(s.status)');
    expect(dir).toContain('s.product === "all" || s.product === args.product');
    // per-firm disable is enforced on the chat catalogue too
    expect(dir).toContain('s.status === "disabled"');
  });
});

/**
 * Workflow Intelligence & Orchestration — blueprint task-generation tests
 * (convex/matterOrchestration.ts, 2026-12-17).
 *
 * THE GAP THIS CLOSES (audit A §2): the firm-authored `workflows` table was
 * UI-ONLY — the Workflow Builder / Workflow Form / practice-profile library
 * all write starter tasks and per-stage checklists into it, and NO server
 * code ever consumed them. Matter creation ignored the blueprint's starter
 * tasks; entering a stage ignored its bound checklists.
 *
 * These tests pin the deterministic orchestration contract:
 *   - kickoff plan: ProfileTaskSuggestion[] → bounded, validated task plans
 *   - stage-entry plan: per-stage buckets (checklistTemplateIds + literal
 *     tasks), with the library's `processes`/`tasks` keys never mistaken
 *     for stage buckets
 *   - idempotency: stable slugs, ledger keys (once per matter per step),
 *     tasks.idempotencyKey
 *   - wiring: matter_created runs kickoff, matter_stage_change runs stage
 *     entry, created tasks carry creatorId "orchestration" and the ledger
 *     workflowKey is "orchestration" (visible in activity, never silent).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolve(here, '../../convex/matterOrchestration.ts'))
    ? resolve(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

import {
    buildKickoffTaskPlan,
    buildStageEntryTaskPlan,
    readStageSuggestions,
    orchestrationSlug,
    orchestrationIdempotencyKey,
    orchestrationLedgerKey,
    describePlan,
} from '../../convex/matterOrchestration';

describe('readStageSuggestions', () => {
    it('reads the per-stage buckets the board UI already consumes', () => {
        const def = {
            stages: ['Intake', 'Trial'],
            suggestions: {
                Trial: { checklistTemplateIds: ['tpl-1'], tasks: ['Serve processes', 'Book court registry'] },
            },
        };
        const map = readStageSuggestions(def);
        expect(map.Trial).toBeDefined();
        expect(map.Trial.checklistTemplateIds).toEqual(['tpl-1']);
        expect(map.Trial.tasks).toEqual(['Serve processes', 'Book court registry']);
    });

    it('never mistakes the practice-profile library keys for stage buckets', () => {
        const def = {
            stages: ['Intake'],
            suggestions: {
                processes: ['Letter of Engagement', 'Statement of Claim'],
                tasks: [{ title: 'Open client file', dueInDays: 2 }],
            },
        };
        expect(readStageSuggestions(def)).toEqual({});
    });

    it('tolerates every legacy shape', () => {
        expect(readStageSuggestions(undefined)).toEqual({});
        expect(readStageSuggestions(null)).toEqual({});
        expect(readStageSuggestions(['Intake', 'Drafting'])).toEqual({}); // legacy bare stage array
        expect(readStageSuggestions({ stages: ['Intake'] })).toEqual({}); // no suggestions at all
        expect(readStageSuggestions({ suggestions: { Trial: 'junk' } })).toEqual({});
    });

    it('drops empty buckets and junk entries inside buckets', () => {
        const map = readStageSuggestions({
            suggestions: {
                Trial: { checklistTemplateIds: [' ', 'tpl-2'], tasks: ['', 'Real task', { title: '  Object task  ' }] },
                Review: {},
                Appeal: { checklistTemplateIds: [], tasks: [] },
            },
        });
        expect(map.Trial.checklistTemplateIds).toEqual(['tpl-2']);
        expect(map.Trial.tasks).toEqual(['Real task', 'Object task']);
        expect(map.Review).toBeUndefined();
        expect(map.Appeal).toBeUndefined();
    });
});

describe('buildKickoffTaskPlan', () => {
    it('expands the practice-profile starter-task shape (title/priority/dueInDays/description)', () => {
        const plan = buildKickoffTaskPlan({
            tasks: [
                { title: 'Open client file', priority: 'High', dueInDays: 1, description: 'Conflict check complete' },
                { title: 'Send engagement letter' },
            ],
        });
        expect(plan).toHaveLength(2);
        expect(plan[0]).toMatchObject({ title: 'Open client file', priority: 'High', dueInDays: 1, description: 'Conflict check complete' });
        expect(plan[1]).toMatchObject({ title: 'Send engagement letter', priority: 'Medium', dueInDays: 7 }); // defaults
    });

    it('accepts bare string tasks and clamps junk', () => {
        const plan = buildKickoffTaskPlan({ tasks: ['Call the client', { title: '   ' }, 42] });
        expect(plan.map((p) => p.title)).toEqual(['Call the client']);
    });

    it('bounds dueInDays and validates priority (deterministic, never invents)', () => {
        const plan = buildKickoffTaskPlan({
            tasks: [
                { title: 'A', priority: 'URGENT!!!', dueInDays: 9999 },
                { title: 'B', priority: 'low', dueInDays: -3 },
            ],
        });
        expect(plan[0].priority).toBe('Medium'); // invalid priority → Medium
        expect(plan[0].dueInDays).toBe(7); // out-of-range → default
        expect(plan[1].priority).toBe('Medium');
        expect(plan[1].dueInDays).toBe(7);
    });

    it('caps the plan at 20 tasks and tolerates missing suggestions', () => {
        const many = Array.from({ length: 40 }, (_, i) => ({ title: `Task ${i}` }));
        expect(buildKickoffTaskPlan({ tasks: many })).toHaveLength(20);
        expect(buildKickoffTaskPlan(undefined)).toEqual([]);
        expect(buildKickoffTaskPlan(null)).toEqual([]);
        expect(buildKickoffTaskPlan({})).toEqual([]);
    });
});

describe('buildStageEntryTaskPlan', () => {
    it('binds checklist templates and literal tasks', () => {
        const plan = buildStageEntryTaskPlan({ checklistTemplateIds: ['tpl-1', 'tpl-2'], tasks: ['File at registry'] });
        expect(plan.filter((p) => p.fromTemplate)).toHaveLength(2);
        expect(plan.find((p) => !p.fromTemplate)).toMatchObject({ title: 'File at registry', dueInDays: 7 });
    });
    it('handles absence', () => {
        expect(buildStageEntryTaskPlan(undefined)).toEqual([]);
        expect(buildStageEntryTaskPlan({ checklistTemplateIds: [], tasks: [] })).toEqual([]);
    });
});

describe('idempotency keys', () => {
    it('slugs are stable and safe', () => {
        expect(orchestrationSlug('Serve Processes — Lagos!')).toBe('serve-processes-lagos');
        expect(orchestrationSlug('   ')).toBe('task'); // never empty
        expect(orchestrationSlug('ÀÉÎ word')).toBe('word'); // non-alnum stripped
    });
    it('idempotency keys isolate firm + matter + step + task', () => {
        const a = orchestrationIdempotencyKey('f1', 'm1', 'kickoff', 'Open file');
        expect(a).toBe(orchestrationIdempotencyKey('f1', 'm1', 'kickoff', 'Open file')); // stable
        expect(orchestrationIdempotencyKey('f2', 'm1', 'kickoff', 'Open file')).not.toBe(a);
        expect(orchestrationIdempotencyKey('f1', 'm2', 'kickoff', 'Open file')).not.toBe(a);
        expect(orchestrationIdempotencyKey('f1', 'm1', 'stage:Trial', 'Open file')).not.toBe(a);
    });
    it('ledger keys mirror the shared automation_dispatch_log contract', () => {
        expect(orchestrationLedgerKey('f1', 'm1', 'kickoff')).toEqual({
            firmId: 'f1', workflowKey: 'orchestration', stepKey: 'kickoff', tenantKey: 'm1', periodKey: 'once',
        });
        expect(orchestrationLedgerKey('f1', 'm1', 'stage:Trial').stepKey).toBe('stage:Trial');
    });
    it('describePlan is auditable', () => {
        expect(describePlan([
            { title: 'Open file', priority: 'Medium', dueInDays: 7, checklistTemplateId: 'tpl-1', fromTemplate: true },
            { title: 'Serve Processes!', priority: 'Medium', dueInDays: 7 },
        ])).toBe('template:tpl-1,serve-processes');
    });
});

describe('matterOrchestration wiring contracts', () => {
    const orchestration = read('convex/matterOrchestration.ts');
    const backbone = read('convex/workflowEvents.ts');

    it('kickoff runs on matter_created and stage entry on matter_stage_change', () => {
        expect(backbone).toContain('runKickoffOrchestration');
        expect(backbone).toContain('runStageEntryOrchestration');
        expect(backbone).toContain('type === "matter_created"');
        expect(backbone).toContain('type === "matter_stage_change"');
    });

    it('created tasks are system tasks with the orchestration creator + idempotency key', () => {
        expect(orchestration).toContain('creatorId: "orchestration"');
        expect(orchestration).toContain('isSystem: true');
        expect(orchestration).toContain('idempotencyKey: orchestrationIdempotencyKey(');
    });

    it('every run is ledger-gated once per matter per step', () => {
        expect(orchestration).toContain('hasOrchestrationRun');
        expect(orchestration).toContain('workflowKey: "orchestration"');
        expect(orchestration).toContain('periodKey: "once"');
        expect((orchestration.match(/hasOrchestrationRun\(ctx, ledger\)/g) || []).length).toBe(2);
    });

    it('the no-surprise guarantee: no workflow row or empty plan means a pure no-op', () => {
        expect(orchestration).toContain('if (!workflow) return');
        expect(orchestration).toContain('if (plan.length === 0) return');
    });

    it('checklist expansion mirrors the manual StageChecklistForm task shape', () => {
        expect(orchestration).toContain('expandChecklistTemplate');
        expect(orchestration).toContain('query("checklistTemplates")');
    });
});

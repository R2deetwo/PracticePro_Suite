/**
 * Workflow Intelligence & Orchestration — event backbone contract tests
 * (convex/workflowEvents.ts, 2026-12-17).
 *
 * THE GAP THIS CLOSES: PracticePro had four real orchestration systems
 * (Automation Studio rules, the Atrium engine, proactive scans, the matter
 * lifecycle) but no single place where a lifecycle transition is RECORDED
 * and FANNED OUT — and several transitions (matter close/reopen/archive/
 * restore, task completion, proceedings-created events, tenancy
 * transitions) fired NOTHING at all.
 *
 * These tests pin:
 *   PART 1 — pure backbone logic: the event catalog, the day-keyed dedup
 *     key, event→trigger mapping integrity, and the task-completion
 *     predicate (single open-status vocabulary shared with the rule engine).
 *   PART 2 — wiring contracts (source-scanned so removal fails CI):
 *     every previously-silent transition now emits through
 *     dispatchWorkflowEvent; the legacy createItem/updateItem hooks route
 *     through the backbone (not straight to dispatchRulesForEvent); the
 *     emission sites are non-blocking (try/catch — a backbone failure can
 *     never fail the user's save).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolve(here, '../../convex/workflowEvents.ts'))
    ? resolve(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

import {
    WORKFLOW_EVENT_TYPES,
    WORKFLOW_ENTITY_TYPES,
    EVENT_RULE_TRIGGER,
    EVENT_ORCHESTRATION,
    buildWorkflowEventDedupKey,
    isWorkflowEventType,
    isWorkflowEntityType,
    isTaskCompletionEvent,
} from '../../convex/workflowEvents';
import { RULE_TRIGGER_TYPES, TASK_OPEN_STATUSES } from '../../convex/automationRules';

// ─────────────────────────────────────────────────────────────────────────────
// PART 1 — pure backbone logic
// ─────────────────────────────────────────────────────────────────────────────

describe('workflowEvents catalog', () => {
    it('covers every lifecycle transition the audit found silent', () => {
        for (const t of [
            'matter_created', 'matter_stage_change', 'matter_closed', 'matter_reopened',
            'matter_archived', 'matter_restored', 'task_completed', 'lead_created',
            'lead_converted', 'event_created', 'document_uploaded', 'invoice_issued',
            'tenancy_allocated', 'tenancy_renewed', 'tenancy_ended',
        ]) {
            expect(WORKFLOW_EVENT_TYPES, `missing event ${t}`).toContain(t);
        }
    });

    it('maps at most one rule trigger per event, and archival stays rule-free', () => {
        expect(Object.keys(EVENT_RULE_TRIGGER).sort()).toEqual([...WORKFLOW_EVENT_TYPES].sort());
        // Archive/restore are admin housekeeping — recorded, never rule-fired.
        expect(EVENT_RULE_TRIGGER.matter_archived).toBeNull();
        expect(EVENT_RULE_TRIGGER.matter_restored).toBeNull();
        // Everything else points at a (current or upcoming) rule trigger.
        for (const [evt, trigger] of Object.entries(EVENT_RULE_TRIGGER)) {
            if (trigger !== null) expect(typeof trigger, `${evt}`).toBe('string');
        }
        // Events the rules engine already executes must point at its catalog.
        for (const t of ['matter_created', 'matter_stage_change', 'lead_created', 'event_created', 'document_uploaded'] as const) {
            expect(RULE_TRIGGER_TYPES).toContain(EVENT_RULE_TRIGGER[t] as any);
        }
    });

    it('drives blueprint orchestration for matter kickoff + stage entry only', () => {
        expect([...EVENT_ORCHESTRATION].sort()).toEqual(['matter_created', 'matter_stage_change'].sort());
    });

    it('entity types stay narrow', () => {
        expect([...WORKFLOW_ENTITY_TYPES].sort()).toEqual(
            ['document', 'event', 'invoice', 'lead', 'matter', 'task', 'tenancy'].sort(),
        );
    });

    it('type guards accept catalog members and reject junk', () => {
        expect(isWorkflowEventType('matter_closed')).toBe(true);
        expect(isWorkflowEventType('matter_exploded')).toBe(false);
        expect(isWorkflowEntityType('matter')).toBe(true);
        expect(isWorkflowEntityType('contact')).toBe(false);
    });
});

describe('workflowEvents dedup key', () => {
    it('is day-keyed: a retried mutation the same day cannot double-record', () => {
        const ms = Date.UTC(2026, 11, 17, 9, 30, 0); // 2026-12-17
        const a = buildWorkflowEventDedupKey('firm1', 'matter_closed', 'M-1', 'Closed', ms);
        const b = buildWorkflowEventDedupKey('firm1', 'matter_closed', 'M-1', 'Closed', ms + 60_000);
        expect(a).toBe(b);
        expect(a).toContain('2026-12-17');
        expect(a).toContain('firm1|matter_closed|M-1|Closed');
    });

    it('separates firms, events, entities, details and days', () => {
        const ms = Date.UTC(2026, 11, 17, 23, 59, 0);
        const next = Date.UTC(2026, 11, 18, 0, 1, 0);
        const base = buildWorkflowEventDedupKey('f', 'matter_closed', 'M-1', 'Closed', ms);
        expect(buildWorkflowEventDedupKey('g', 'matter_closed', 'M-1', 'Closed', ms)).not.toBe(base);
        expect(buildWorkflowEventDedupKey('f', 'matter_reopened', 'M-1', 'Closed', ms)).not.toBe(base);
        expect(buildWorkflowEventDedupKey('f', 'matter_closed', 'M-2', 'Closed', ms)).not.toBe(base);
        expect(buildWorkflowEventDedupKey('f', 'matter_closed', 'M-1', 'Closed with note', ms)).not.toBe(base);
        expect(buildWorkflowEventDedupKey('f', 'matter_closed', 'M-1', 'Closed', next)).not.toBe(base);
        // A genuinely recurring transition (closed again next week) records anew.
        expect(buildWorkflowEventDedupKey('f', 'matter_closed', 'M-1', '', next)).toBeTruthy();
    });
});

describe('isTaskCompletionEvent', () => {
    it('fires only on a real open→closed transition', () => {
        expect(isTaskCompletionEvent('todo', 'done')).toBe(true);
        expect(isTaskCompletionEvent('in progress', 'completed')).toBe(true);
        expect(isTaskCompletionEvent('todo', 'Done')).toBe(true); // case-insensitive
    });
    it('never fires on same-status saves, reopen, or junk writes', () => {
        expect(isTaskCompletionEvent('done', 'done')).toBe(false);
        expect(isTaskCompletionEvent('done', 'todo')).toBe(false); // reopen
        expect(isTaskCompletionEvent('', '')).toBe(false);
        expect(isTaskCompletionEvent('todo', null)).toBe(false);
    });
    it('treats a legacy no-status task closing as completion (vocabulary parity)', () => {
        // TASK_OPEN_STATUSES includes "" (the rule sweep treats a missing
        // status as open) — so a legacy task gaining a closed status IS an
        // open→closed transition by the shared definition.
        expect(isTaskCompletionEvent(null, 'done')).toBe(true);
    });
    it('shares the rule engine open-status vocabulary (no drift)', () => {
        // Any status the rule sweep treats as OPEN must also be "open" here.
        for (const open of TASK_OPEN_STATUSES) {
            if (!open) continue; // '' handled explicitly above
            expect(isTaskCompletionEvent(open, 'done'),
                `open status "${open}" must be able to complete`).toBe(true);
        }
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// PART 2 — wiring contracts (source-scanned)
// ─────────────────────────────────────────────────────────────────────────────

describe('workflowEvents wiring contracts', () => {
    const myFunctions = read('convex/myFunctions.ts');
    const lifecycle = read('convex/matterLifecycle.ts');
    const backbone = read('convex/workflowEvents.ts');

    it('createItem/updateItem/portals route through the backbone, not the rules engine directly', () => {
        expect(myFunctions).toContain('import { dispatchWorkflowEvent, emitTaskCompletedIfClosed } from "./workflowEvents"');
        expect(myFunctions).not.toContain('await dispatchRulesForEvent(ctx,');
        expect(myFunctions).toContain('type: "matter_created"');
        expect(myFunctions).toContain('type: "matter_stage_change"');
        expect(myFunctions).toContain('type: "lead_created"');
        expect(myFunctions).toContain('type: "event_created"');
        expect(myFunctions).toContain('type: "document_uploaded"');
    });

    it('every previously-silent matter transition now emits (non-blocking)', () => {
        for (const t of ['matter_closed', 'matter_reopened', 'matter_archived', 'matter_restored'] as const) {
            expect(lifecycle).toContain(`type: "${t}"`);
        }
        // The non-blocking contract: each emission site is wrapped in try/catch.
        const catches = lifecycle.match(/evtErr: any/g) || [];
        expect(catches.length).toBeGreaterThanOrEqual(4);
    });

    it('task completion emits through the shared helper on all three paths', () => {
        expect(backbone).toContain('export async function emitTaskCompletedIfClosed');
        expect(myFunctions).toContain('emitTaskCompletedIfClosed(ctx,');
        expect((myFunctions.match(/emitTaskCompletedIfClosed\(ctx,/g) || []).length).toBe(3);
        // Self-loop guard: automation-created tasks never emit.
        expect(backbone).toContain('creatorId || "") === "automation"');
    });

    it('the backbone records to the workflow_events ledger with a dedup key', () => {
        expect(backbone).toContain('ctx.db.insert("workflow_events"');
        expect(backbone).toContain('by_firm_dedup');
        expect(backbone).toContain('buildWorkflowEventDedupKey(');
        // History read is staff-gated (identity audit — no anonymous ledger reads).
        expect(backbone).toContain('requireStaffCaller');
    });

    it('each backbone leg is isolated — one failing consumer cannot starve the others', () => {
        // record / rules / orchestration each guarded
        expect((backbone.match(/console.warn\(`\[workflowEvents\]/g) || []).length).toBeGreaterThanOrEqual(3);
    });
});

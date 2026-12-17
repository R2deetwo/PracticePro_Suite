/**
 * Workflow Intelligence & Orchestration — AI approval-boundary tests
 * (2026-12-17).
 *
 * THE BOUNDARY THESE PIN: legal and financial decisions are never executed
 * merely because an AI model recommends them.
 *   - A matter's legal-file status (Active/Closed/Archived) is a LEGAL
 *     decision — update_status/archive on matters now require the explicit
 *     human Confirm click (previously only properties were gated).
 *   - The matter-archive quick action runs through the audited
 *     archiveMatter mutation (ghost-guard + priorStatus snapshot), never a
 *     generic patch.
 *   - get_workflow_history is READ-ONLY — it must never join the mutating
 *     tool set.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolve(here, '../../src/utils/quickActionPolicy.ts'))
    ? resolve(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

import {
    requiresQuickActionConfirmation,
    describeQuickAction,
    confirmButtonLabel,
} from '../../src/utils/quickActionPolicy';
import { MUTATING_TOOLS } from '../../src/utils/intentGate';

describe('the AI approval boundary', () => {
    it('matter status changes are LEGAL decisions — confirm first', () => {
        expect(requiresQuickActionConfirmation('update_status', 'matters')).toBe(true);
        expect(requiresQuickActionConfirmation('archive', 'matters')).toBe(true);
    });

    it('portfolio state stays gated; day-to-day task tweaks stay immediate', () => {
        expect(requiresQuickActionConfirmation('update_status', 'properties')).toBe(true);
        expect(requiresQuickActionConfirmation('archive', 'properties')).toBe(true);
        expect(requiresQuickActionConfirmation('delete_item', 'tasks')).toBe(true);
        expect(requiresQuickActionConfirmation('update_status', 'tasks')).toBe(false);
        expect(requiresQuickActionConfirmation('set_priority', 'tasks')).toBe(false);
        expect(requiresQuickActionConfirmation('assign_user', 'tasks')).toBe(false);
    });

    it('the confirm card names the real consequence, not a vague proceed', () => {
        const text = describeQuickAction('update_status', 'matters', 'Closed', 'abc123');
        expect(text).toContain('legal-file status');
        expect(text).toContain('Closed');
        expect(text.toLowerCase()).toContain('deadlines');
        expect(describeQuickAction('archive', 'matters', undefined, 'abc123')).toContain('Archive this matter');
    });

    it('the confirm button stays human', () => {
        expect(confirmButtonLabel('update_status')).toBe('Yes, apply it');
        expect(confirmButtonLabel('delete_item')).toBe('Yes, delete it');
    });
});

describe('the workflow-history tool is read-only', () => {
    const chat = read('src/components/aloa/AloaChat.tsx');
    const gate = read('src/utils/intentGate.ts');
    const service = read('src/services/geminiService.ts');

    it('declares the tool and reads the ledger through the staff-gated query', () => {
        expect(service).toContain('name: "get_workflow_history"');
        expect(chat).toContain("api.workflowEvents.getWorkflowEvents");
        expect(chat).toContain("entityType: 'matter'");
    });

    it('never mutates: not in MUTATING_TOOLS, and the handler only queries', () => {
        expect(MUTATING_TOOLS.has('get_workflow_history')).toBe(false);
        const handlerIdx = chat.indexOf("name === 'get_workflow_history'");
        const handlerEnd = chat.indexOf("} else if (name === 'query_firm_data')", handlerIdx);
        const handler = chat.slice(handlerIdx, handlerEnd);
        expect(handler).toContain('convex.query(');
        expect(handler).not.toContain('convex.mutation(');
        expect(handler).not.toContain('updateItem');
        expect(handler).not.toContain('deleteItem');
    });

    it('the tool prompt forbids inventing dates or stages', () => {
        expect(service).toContain('Every entry you cite MUST come from this tool');
        expect(service).toContain('never invent dates or stages');
    });
});

describe('the per-firm agent switch is enforced', () => {
    it('runDraftingPipeline refuses when the firm disabled the agent', () => {
        const src = read('convex/agentExecution.ts');
        expect(src).toContain('const effectiveStatus = String(firmOverride?.status ?? systemAgent?.status ?? "active")');
        expect(src).toContain('agent is disabled for this firm');
        // The disabled-agent gate fires BEFORE any matter loading — no
        // window where a disabled agent still runs. (2026-12-17: the strict
        // "Matter not found" throw became a graceful degradation — a stale
        // id proceeds without record facts, via resolveMatterAnyId — the
        // gate ordering assertion now pins the resolution call instead.)
        const loadIdx = src.indexOf('export const loadPipelineInputs');
        const gateIdx = src.indexOf('effectiveStatus === "disabled"', loadIdx);
        const resolveIdx = src.indexOf('resolveMatterAnyId(ctx, firmId, args.matterId)', loadIdx);
        expect(gateIdx).toBeGreaterThan(0);
        expect(resolveIdx).toBeGreaterThan(gateIdx);
    });
});

describe('matter archiving through the audited mutation', () => {
    it('the AI archive path uses archiveMatter, never a generic patch', () => {
        const chat = read('src/components/aloa/AloaChat.tsx');
        expect(chat).toContain('api.matterLifecycle.archiveMatter');
        // The generic update_status path must not archive matters by patch.
        const runnerIdx = chat.indexOf('const runQuickActionMutation = async');
        const runnerEnd = chat.indexOf('// Confirm click on a major-action card', runnerIdx);
        const runner = chat.slice(runnerIdx, runnerEnd);
        expect(runner).toContain("action === 'archive' && targetType === 'matters'");
        expect(runner).not.toMatch(/table: 'matters', id: targetId, data: \{ status: value \}/);
    });
});

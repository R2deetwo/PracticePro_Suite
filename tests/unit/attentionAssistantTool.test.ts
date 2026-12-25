/**
 * attentionAssistantTool.test.ts — Intelligent Workspace round (2026-12-21).
 *
 * Pins the closed loop: the assistant must answer "what needs my attention?"
 * from the SAME deterministic model the dashboard renders, not from a model
 * summary of the firm payload.
 *
 *   1. The tool is declared once, in the SHARED roster (both assistants), and
 *      is described as read-only.
 *   2. The chat executor calls buildAttentionFeed — never a second derivation.
 *   3. ARIA's estate operations come from the existing overview model.
 *   4. The tool is NOT in the mutating set, so the intent gate leaves it alone.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tools } from '../../src/services/geminiService';
import { MUTATING_TOOLS } from '../../src/utils/intentGate';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf-8');

describe('get_attention_items — declaration', () => {
    it('is declared exactly once in the shared tool roster', () => {
        const matches = tools.filter((t: any) => t.name === 'get_attention_items');
        expect(matches).toHaveLength(1);
        expect(matches[0].description).toMatch(/prioritised attention list/i);
        expect(matches[0].description).toMatch(/read-only/i);
        // Only a limit argument — the tool takes no record ids to fabricate from.
        expect(Object.keys(matches[0].parameters?.properties ?? {})).toEqual(['limit']);
        expect(matches[0].parameters?.required ?? []).toEqual([]);
    });

    it('is read-only, so the intent gate never blocks it', () => {
        expect(MUTATING_TOOLS.has('get_attention_items')).toBe(false);
    });
});

describe('get_attention_items — executor wiring', () => {
    const chat = read('src/components/aloa/AloaChat.tsx');

    it('AloaChat imports the one attention model and executes the tool', () => {
        expect(chat).toContain("from '../../utils/attentionCentre'");
        expect(chat).toContain("name === 'get_attention_items'");
        expect(chat).toContain('buildAttentionFeed({');
    });

    it('reuses the estate overview model for ARIA instead of a second query shape', () => {
        expect(chat).toContain("from '../atrium/estateOps/overviewModel'");
        expect(chat).toContain('api.estateOperations.getEstateOpsOverview');
        expect(chat).toContain('derivePriorityActions(');
    });

    it('caps the payload and labels insights as recommendations', () => {
        expect(chat).toContain('Math.min(12, Math.trunc(limitRaw))');
        expect(chat).toContain('generated recommendations, not records');
    });

    it('reports failure honestly instead of claiming an empty list', () => {
        expect(chat).toContain('Could not read the attention list');
    });
});

describe('get_attention_items — dashboard parity', () => {
    it('the dashboard renders the same model the tool reads', () => {
        const dashboard = read('src/components/Dashboard.tsx');
        expect(dashboard).toContain("from '../utils/attentionCentre'");
        expect(dashboard).toContain('buildAttentionFeed({');
        expect(dashboard).toContain('<AttentionCentre');
    });

    it('the daily-focus strip is no longer the dashboard\'s attention surface', () => {
        const dashboard = read('src/components/Dashboard.tsx');
        expect(dashboard).not.toContain('DailyFocusView');
        // ...and the AI toggle no longer gates deadline awareness.
        expect(dashboard).not.toContain('aiEnabled');
    });
});

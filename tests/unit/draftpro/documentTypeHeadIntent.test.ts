/**
 * Phase 1 (owner brief 2026-12-29) — routing correctness.
 *  §1.2 head-intent resolver + companions; §1.1 structured type wins;
 *  §1.4 a templated litigation instrument can never reach the prose path.
 */
import { describe, it, expect } from 'vitest';
import {
    resolveDocumentTypeByAlias,
    resolveDocumentTypeWithCompanions,
    instructionHead,
    DOCUMENT_TYPE_CATEGORIES,
} from '../../../src/legal/drafting/documentTypes';
import { runDraftingPipeline } from '../../../src/agent-system/draftingPipeline';
import { minimalBlueprint } from '../../../src/legal/drafting/blueprint';
import { collectProseSlotSpecs } from '../../../src/legal/drafting/assemble';
import { buildDraftProTask } from '../../../src/agent-system/client';

describe('§1.2 head-intent resolver', () => {
    it('resolves the exact phrases from the defect report', () => {
        expect(resolveDocumentTypeByAlias('sample writ of summons')).toBe('writ_of_summons');
        expect(resolveDocumentTypeByAlias('writ')).toBe('writ_of_summons');
        expect(resolveDocumentTypeByAlias('Draft a sample writ of summons in Lagos')).toBe('writ_of_summons');
    });

    it('two instruments named: the first is primary, the second a companion (never a swap)', () => {
        const r = resolveDocumentTypeWithCompanions('draft a writ of summons and statement of claim');
        expect(r.primary).toBe('writ_of_summons');
        expect(r.companions).toEqual(['statement_of_claim']);
    });

    it('a purpose clause naming the statement of claim no longer hijacks a writ request', () => {
        const aloaPrompt = [
            'Draft a Writ of Summons to commence an action in the High Court of Lagos State.',
            "Purpose: to command the Defendant to appear; the Claimant's statement of claim is to be delivered with the writ.",
        ].join('\n');
        expect(resolveDocumentTypeByAlias(aloaPrompt)).toBe('writ_of_summons');
    });

    it('statement of claim stays primary when a later playbook paragraph mentions the writ', () => {
        const text = 'Draft a statement of claim for the claimant in the matter Chukwu v. First Bank of Nigeria Ltd, claiming the sum of ₦18m as outstanding loan repayment.\n\n--- FIRM PLAYBOOK ---\nUndefended list track: Demand Letter → Writ of Summons → Statement of Claim → Judgment.';
        const r = resolveDocumentTypeWithCompanions(text);
        expect(r.primary).toBe('statement_of_claim');
        expect(r.companions).not.toContain('writ_of_summons');
    });

    it('a trailing citation block containing "statement of claim" leaves the primary unchanged', () => {
        const text = 'Draft a writ of summons commencing an action for recovery of land in Lagos.\n\n--- CITATION INSTRUCTIONS ---\nYou have access to the following researched sources. The statement of claim procedure is governed by the rules below.\n--- END CITATION INSTRUCTIONS ---';
        expect(resolveDocumentTypeByAlias(text)).toBe('writ_of_summons');
        expect(instructionHead(text)).not.toMatch(/statement of claim/i);
    });

    it('keeps the letter, review and opinion intent gates', () => {
        // Letter head: only letter-category types may match — the mentioned
        // tenancy agreement must not hijack (DEB-01 TEST-01).
        expect(resolveDocumentTypeByAlias('Draft a letter to the client confirming receipt of his tenancy agreement')).toBe('formal_demand_letter');
        expect(resolveDocumentTypeWithCompanions('Draft a letter to the client confirming receipt of his tenancy agreement').companions).toEqual([]);
        expect(resolveDocumentTypeByAlias('Review this draft tenancy agreement and tell me what is missing')).toBeNull();
        expect(resolveDocumentTypeByAlias('Write a legal opinion for the board on whether the tenancy was validly terminated')).toBeNull();
        expect(resolveDocumentTypeByAlias('Draft a letter of demand to the tenant for arrears of rent')).toBe('formal_demand_letter');
    });

    it('longest alias still wins at the same position', () => {
        expect(resolveDocumentTypeByAlias('Draft a statement of defence and counterclaim')).toBe('statement_of_defence_and_counterclaim');
        expect(resolveDocumentTypeByAlias('Draft a reply to the statement of defence')).toBe('reply_to_statement_of_defence');
        expect(resolveDocumentTypeByAlias('Prepare a motion on notice for an order staying execution')).toBe('motion_on_notice');
    });
});

describe('§1.1 / §1.4 structured type and router-mandatory routing', () => {
    const slots = (t: string) =>
        collectProseSlotSpecs({ ...minimalBlueprint(''), documents: [{ documentCategory: DOCUMENT_TYPE_CATEGORIES[t as keyof typeof DOCUMENT_TYPE_CATEGORIES], documentType: t as any, order: 1 }] }).map((s) => s.spec.key);

    function deps(resolve: (i: string) => string | null) {
        const calls = { blueprint: 0, prose: 0 };
        return {
            calls,
            d: {
                buildProtocol: () => 'protocol',
                generate: async () => { calls.prose++; return { html: '<p>prose</p>', model: 'test' }; },
                resolveDocumentType: resolve,
                listBlueprintSlots: slots,
                generateViaBlueprint: async ({ plan }: any) => { calls.blueprint++; return { html: `<p>${plan.upstreamDocumentType}</p>`, model: 'test' }; },
            } as any,
        };
    }

    it('a valid structured documentType wins even when alias resolution is blind', async () => {
        const { calls, d } = deps(() => null);
        const task = buildDraftProTask({ instructions: 'Draft the originating process discussed above.', product: 'vega', documentType: 'writ_of_summons' });
        expect(task.documentType).toBe('writ_of_summons');
        const result = await runDraftingPipeline(task, d);
        expect(result.status).toBe('completed');
        expect(result.plan?.upstreamDocumentType).toBe('writ_of_summons');
        expect(result.plan?.generationPath).toBe('blueprint');
        expect(calls.blueprint).toBe(1);
        expect(calls.prose).toBe(0);
    });

    it('an invalid structured documentType is ignored (falls back to the head resolver)', async () => {
        const { d } = deps((i) => resolveDocumentTypeByAlias(i));
        const result = await runDraftingPipeline({ instructions: 'Draft a sample writ of summons in Lagos', product: 'vega', documentType: 'writ_of_summonss' }, d);
        expect(result.plan?.upstreamDocumentType).toBe('writ_of_summons');
    });

    it('writ_of_summons can never reach the prose path when the head names it', async () => {
        const { calls, d } = deps((i) => resolveDocumentTypeByAlias(i));
        const result = await runDraftingPipeline({ instructions: 'Draft a sample writ of summons in Lagos. The statement of claim will follow.', product: 'vega' }, d);
        expect(result.plan?.generationPath).toBe('blueprint');
        expect(calls.blueprint).toBe(1);
        expect(calls.prose).toBe(0);
    });
});

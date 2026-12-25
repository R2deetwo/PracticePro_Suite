import { describe, expect, it } from 'vitest';
import { buildAloaSuggestions, aloaEmptyStateNotice } from '../../src/components/aloa/askSuggestions';
import { buildAloaHandoff, describeHandoff, isUsableHandoff, MAX_HANDOFF_TEXT_CHARS } from '../../src/components/aloa/handoff';

/**
 * ALOA OVERHAUL (2026-12-21):
 *  - Ask's empty state is context-aware (owner Part 3.1: prioritise upcoming
 *    court dates, matters needing attention, pending tasks — never fabricated
 *    stats, never dependent on a successful load);
 *  - cross-mode transitions ride the ONE typed AloaHandoff contract.
 */
const NOW = new Date('2026-12-21T09:00:00');
const iso = (dayOffset: number) => new Date(NOW.getTime() + dayOffset * 86400000).toISOString();

describe('Ask empty state — context-aware suggestions', () => {
    it('leads with the injected entity, then hearings, matters, tasks, drafting', () => {
        const out = buildAloaSuggestions({
            isAtrium: false,
            matters: [{ id: 'm1', title: 'Chinedu & Sons', status: 'Active' }],
            events: [{ id: 'e1', title: 'Hearing — Chinedu', date: iso(3) }],
            tasks: [{ id: 't1', title: 'File defence', dueDate: iso(2), status: 'todo' }],
            injectedContext: { entityType: 'matter', entityName: 'Chinedu & Sons' },
            now: NOW,
        });
        expect(out.map(s => s.key)).toEqual(['entity', 'hearings', 'matters', 'tasks']);
        expect(out[0].prompt).toContain('Chinedu & Sons');
        expect(out[1].kicker).toBe('Hearings');
        expect(out[3].prompt).toContain('seven days');
    });

    it('caps at four and always keeps a drafting action', () => {
        const many = Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, title: `Matter ${i}`, status: 'Active' }));
        const out = buildAloaSuggestions({ matters: many, now: NOW });
        expect(out.length).toBeLessThanOrEqual(4);
        expect(out.some(s => s.key === 'drafting')).toBe(true);
    });

    it('closed/archived/done records are never suggested', () => {
        const out = buildAloaSuggestions({
            matters: [{ id: 'm1', title: 'Closed matter', status: 'Closed' }],
            tasks: [{ id: 't1', title: 'Done task', dueDate: iso(1), status: 'completed' }],
            now: NOW,
        });
        expect(out.map(s => s.key)).toEqual(['drafting']);
    });

    it('events older than 14 days never surface', () => {
        const out = buildAloaSuggestions({
            events: [{ id: 'e1', title: 'Old hearing', date: iso(-30) }],
            now: NOW,
        });
        expect(out.map(s => s.key)).toEqual(['drafting']);
    });

    it('the empty workspace shows the honest fallback notice, not fabricated stats', () => {
        expect(aloaEmptyStateNotice({ matters: [], events: [], dataLoaded: true })).toContain('No workspace records yet');
        expect(aloaEmptyStateNotice({ dataLoaded: false })).toContain('Loading your workspace');
        expect(aloaEmptyStateNotice({ matters: [{ id: 'm1', title: 'X' }], dataLoaded: true })).toBeNull();
    });
});

describe('AloaHandoff — the one typed cross-mode contract', () => {
    it('builds a complete handoff with ids, bounded text and return mode', () => {
        const h = buildAloaHandoff({
            sourceMode: 'court',
            destinationMode: 'ask',
            matterId: 'm1',
            matterTitle: 'Chinedu & Sons',
            text: 'x'.repeat(5000),
            returnTo: 'court',
        });
        expect(h.sourceMode).toBe('court');
        expect(h.destinationMode).toBe('ask');
        expect(h.matterId).toBe('m1');
        expect(h.text!.length).toBe(MAX_HANDOFF_TEXT_CHARS);
        expect(h.returnTo).toBe('court');
        expect(isUsableHandoff(h)).toBe(true);
    });

    it('rejects handoffs with no anchor and unknown modes', () => {
        expect(isUsableHandoff(buildAloaHandoff({ sourceMode: 'ask', destinationMode: 'vox' }))).toBe(false);
        expect(isUsableHandoff(null)).toBe(false);
        const bad = buildAloaHandoff({ sourceMode: 'court', destinationMode: 'ask', text: 'hi' }) as any;
        bad.destinationMode = 'nowhere';
        expect(isUsableHandoff(bad)).toBe(false);
    });

    it('describeHandoff names both ends and the matter', () => {
        expect(describeHandoff(buildAloaHandoff({
            sourceMode: 'court', destinationMode: 'ask', matterTitle: 'Chinedu & Sons',
        }))).toBe('Court Mode → Ask · Chinedu & Sons');
        expect(describeHandoff(buildAloaHandoff({ sourceMode: 'vox', destinationMode: 'ask' }))).toBe('Vox → Ask');
    });

    it('empty/whitespace text is dropped, not carried', () => {
        const h = buildAloaHandoff({ sourceMode: 'vox', destinationMode: 'ask', matterId: 'm1', text: '   ' });
        expect(h.text).toBeUndefined();
        expect(isUsableHandoff(h)).toBe(true); // matterId anchors it
    });
});

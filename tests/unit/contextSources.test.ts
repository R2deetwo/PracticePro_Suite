/**
 * PHASE 4.1 (composer context bar, 2026-12-29) — the pure describer behind
 * "What ALOA can see".
 *
 * Add-only: nothing here weakens an existing pin. Every case pins the rule the
 * bar depends on — a line exists ONLY because a flag in the input says so, in
 * a stable order, in plain words, with no invented claim.
 */
import { describe, it, expect } from 'vitest';
import { describeContextSources, matterJurisdiction, type ContextSourceState } from '../../src/components/aloa/contextSources';

const EMPTY: ContextSourceState = { attachments: [], firmMemoryOn: false };

describe('describeContextSources — the matter line', () => {
    it('a bound matter reads as a matter record, with the court as detail only when present', () => {
        const lines = describeContextSources({ ...EMPTY, matter: { id: 'm1', title: 'Okafor v Nwosu', court: 'High Court of Lagos State' } });
        expect(lines[0]).toEqual({
            id: 'matter', kind: 'included', label: 'Matter record: Okafor v Nwosu', detail: 'Court: High Court of Lagos State',
        });
    });

    it('omits the court detail when the matter record has no court', () => {
        const lines = describeContextSources({ ...EMPTY, matter: { id: 'm1', title: 'Doe v Roe' } });
        expect(lines[0].detail).toBeUndefined();
        expect(lines).toHaveLength(1); // no other source claimed
    });

    it('an unavailable matter says so and never names a stored title', () => {
        const lines = describeContextSources({ ...EMPTY, matterUnavailable: true });
        expect(lines).toEqual([{ id: 'matter', label: 'Matter unavailable to you', kind: 'unavailable' }]);
    });

    it('unavailable wins over a matter object (nothing is injected for a matter the caller cannot see)', () => {
        const lines = describeContextSources({ ...EMPTY, matterUnavailable: true, matter: { id: 'm1', title: 'Should not show' } });
        expect(lines[0].kind).toBe('unavailable');
        expect(lines[0].label).not.toContain('Should not show');
    });

    it('no matter at all reads as "Not included: no matter selected"', () => {
        const lines = describeContextSources({ ...EMPTY, matter: null });
        expect(lines).toEqual([{ id: 'matter', label: 'Not included: no matter selected', kind: 'not_included' }]);
    });
});

describe('describeContextSources — a source whose flag is false produces no line', () => {
    it('firm notes off, no corpus, no attachments, no skills → only the matter line', () => {
        const lines = describeContextSources(EMPTY);
        expect(lines.map((l) => l.id)).toEqual(['matter']);
    });

    it('firm memory on adds the saved-notes line; off adds nothing', () => {
        expect(describeContextSources({ ...EMPTY, firmMemoryOn: true }).map((l) => l.id)).toEqual(['matter', 'firm_notes']);
        expect(describeContextSources({ ...EMPTY, firmMemoryOn: false }).some((l) => l.id === 'firm_notes')).toBe(false);
    });

    it('corpus line appears only when a jurisdiction is passed', () => {
        expect(describeContextSources({ ...EMPTY, corpusJurisdiction: null }).some((l) => l.id === 'corpus')).toBe(false);
        expect(describeContextSources({ ...EMPTY, corpusJurisdiction: 'Lagos' }).map((l) => l.label)).toContain('Nigerian rules and forms library (Lagos)');
    });

    it('skills line appears only for real activations', () => {
        expect(describeContextSources({ ...EMPTY, activeSkills: [] }).some((l) => l.id === 'skills')).toBe(false);
        const lines = describeContextSources({ ...EMPTY, activeSkills: [{ skillKey: 'pleading_drafting', name: 'Pleading Drafting' }] });
        expect(lines.find((l) => l.id === 'skills')).toEqual({ id: 'skills', label: 'Skills used in the last turn', detail: 'Pleading Drafting', kind: 'included' });
    });

    it('an activation without a skillKey is dropped (nothing invented)', () => {
        const lines = describeContextSources({ ...EMPTY, activeSkills: [{ skillKey: '', name: 'Ghost' } as any] });
        expect(lines.some((l) => l.id === 'skills')).toBe(false);
    });
});

describe('describeContextSources — attachments', () => {
    it('singular and plural labels count the real attachments', () => {
        expect(describeContextSources({ ...EMPTY, attachments: [{ name: 'deed.pdf' }] }).find((l) => l.id === 'attachments')?.label).toBe('1 attached document');
        const two = describeContextSources({ ...EMPTY, attachments: [{ name: 'deed.pdf' }, { name: 'receipt.pdf' }] }).find((l) => l.id === 'attachments');
        expect(two?.label).toBe('2 attached documents');
        expect(two?.detail).toBe('deed.pdf, receipt.pdf');
    });

    it('lists at most three names and counts the rest', () => {
        const line = describeContextSources({
            ...EMPTY,
            attachments: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }, { name: 'e' }],
        }).find((l) => l.id === 'attachments');
        expect(line?.detail).toBe('a, b, c +2 more');
    });

    it('a nameless attachment is still counted as a file', () => {
        const line = describeContextSources({ ...EMPTY, attachments: [{} as any] }).find((l) => l.id === 'attachments');
        expect(line?.label).toBe('1 attached document');
        expect(line?.detail).toBe('file');
    });
});

describe('describeContextSources — order and words', () => {
    it('every source in play is listed in the fixed order matter → notes → corpus → attachments → skills', () => {
        const lines = describeContextSources({
            matter: { id: 'm1', title: 'Okafor v Nwosu' },
            attachments: [{ name: 'deed.pdf' }],
            firmMemoryOn: true,
            corpusJurisdiction: 'Lagos',
            activeSkills: [{ skillKey: 'k', name: 'Pleading Drafting' }],
        });
        expect(lines.map((l) => l.id)).toEqual(['matter', 'firm_notes', 'corpus', 'attachments', 'skills']);
    });

    it('speaks in plain words a non-lawyer can read — no ids, no token names, no raw class strings', () => {
        const lines = describeContextSources({
            matter: { id: 'abc123', title: 'Okafor v Nwosu', court: 'High Court of Lagos State' },
            attachments: [{ name: 'deed.pdf' }],
            firmMemoryOn: true,
            corpusJurisdiction: 'Lagos',
        });
        const text = lines.map((l) => `${l.label} ${l.detail || ''}`).join(' ');
        expect(text).not.toContain('abc123');
        expect(text).not.toMatch(/--|slate-|zinc-|px-|include/);
        expect(text).toContain('Matter record: Okafor v Nwosu');
        expect(text).toContain('Your firm’s saved notes');
        expect(text).toContain('Nigerian rules and forms library (Lagos)');
        expect(text).toContain('1 attached document');
    });

    it('every line carries a kind from the closed set and a stable id', () => {
        for (const l of describeContextSources({ ...EMPTY, matterUnavailable: true, firmMemoryOn: true })) {
            expect(['included', 'not_included', 'unavailable']).toContain(l.kind);
            expect(['matter', 'firm_notes', 'corpus', 'attachments', 'skills']).toContain(l.id);
        }
    });
});

describe('matterJurisdiction — the corpus scope for a bound thread', () => {
    it('resolves the Nigerian state named in the court, else the firm state, else nothing', () => {
        expect(matterJurisdiction({ court: 'High Court of Lagos State' }, 'Delta')).toBe('Lagos');
        expect(matterJurisdiction({ court: 'high court of justice, delta state' }, 'Lagos')).toBe('Delta');
        expect(matterJurisdiction({ court: 'Customary Court' }, 'Kano')).toBe('Kano');
        expect(matterJurisdiction({ court: '' }, null)).toBeNull();
        expect(matterJurisdiction(null, undefined)).toBeNull();
    });

    it('never invents a jurisdiction beyond the registry', () => {
        expect(matterJurisdiction({ court: 'High Court of Atlantis' }, '')).toBeNull();
    });
});

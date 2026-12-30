/**
 * partyLayout — deterministic caption group presentation (owner brief
 * 2026-12-29 §1). Thresholds are structural; the "and others" wording and
 * the schedule heading are DEFERRED-OWNER and stay as explicit slots.
 */
import { describe, it, expect } from 'vitest';
import {
    composeParties, ordinalText, pluralRole, PARTY_LAYOUT,
} from '../../../src/legal/drafting/partyLayout';
import { partiesBlockFromCtx } from '../../../src/legal/drafting/templates/shared';
import { astToHtml } from '../../../src/legal/drafting/astToHtml';
import type { PartyLine } from '../../../src/legal/drafting/types';

function line(n: number, side: 'claim' | 'defend' = 'claim'): PartyLine {
    const role = side === 'defend' ? 'DEFENDANT' : 'CLAIMANT';
    return {
        name: `${side === 'defend' ? 'Defendant' : 'Claimant'} ${n}`,
        capacity: `${ordinalText(n)} ${role}`,
        ordinal: n,
        side,
        capacityKey: side === 'defend' ? 'defendant' : 'claimant',
        roleLabel: role,
        address: `${n} Example Street`,
    };
}

const lines = (n: number, side: 'claim' | 'defend' = 'claim') =>
    Array.from({ length: n }, (_, i) => line(i + 1, side));

describe('composeParties — thresholds (1, 2, 15, 16, 40, 41)', () => {
    it('N=1 is single (no brace)', () => {
        const out = composeParties(lines(1));
        expect(out.groups).toHaveLength(1);
        expect(out.groups[0].presentation).toBe('single');
        expect(out.schedule).toHaveLength(0);
    });

    it('2–15 is a brace; 16–40 is a compact brace', () => {
        expect(composeParties(lines(2)).groups[0].presentation).toBe('brace');
        expect(composeParties(lines(PARTY_LAYOUT.braceMax)).groups[0].presentation).toBe('brace');
        expect(composeParties(lines(PARTY_LAYOUT.braceMax)).groups[0].compact).toBe(false);
        expect(composeParties(lines(PARTY_LAYOUT.braceMax + 1)).groups[0].presentation).toBe('brace');
        expect(composeParties(lines(PARTY_LAYOUT.braceMax + 1)).groups[0].compact).toBe(true);
        expect(composeParties(lines(PARTY_LAYOUT.compactMax)).groups[0].compact).toBe(true);
    });

    it('N>40 is the scheduled form with a DEFERRED-OWNER wording slot', () => {
        const out = composeParties(lines(PARTY_LAYOUT.compactMax + 1));
        expect(out.groups[0].presentation).toBe('scheduled');
        expect(out.groups[0].scheduleRef).toBe('Schedule 1');
        expect(out.groups[0].label).toContain('[RULE TO BE CONFIRMED');
        expect(out.schedule).toHaveLength(1);
    });

    it('never loses or duplicates a member', () => {
        const input = [...lines(7, 'claim'), ...lines(5, 'defend')];
        const out = composeParties(input);
        const members = out.groups.flatMap((g) => g.members);
        expect(members).toHaveLength(input.length);
        expect(new Set(members.map((m) => m.name)).size).toBe(input.length);
    });

    it('is deterministic', () => {
        const input = [...lines(4, 'claim'), ...lines(3, 'defend')];
        expect(JSON.stringify(composeParties(input))).toBe(JSON.stringify(composeParties(input)));
    });
});

describe('composeParties — ordinals and representative actions', () => {
    it('ordinal text runs through 101ST', () => {
        expect(ordinalText(1)).toBe('1ST');
        expect(ordinalText(2)).toBe('2ND');
        expect(ordinalText(3)).toBe('3RD');
        expect(ordinalText(4)).toBe('4TH');
        expect(ordinalText(11)).toBe('11TH');
        expect(ordinalText(21)).toBe('21ST');
        expect(ordinalText(101)).toBe('101ST');
    });

    it('group label is the ordinal range plus the plural role', () => {
        const out = composeParties(lines(5, 'defend'));
        expect(out.groups[0].label).toBe('1ST – 5TH DEFENDANTS');
        expect(pluralRole('CLAIMANT')).toBe('CLAIMANTS');
        expect(pluralRole('PARTY')).toBe('PARTIES');
    });

    it('a representative action renders one row and no brace', () => {
        const input = [line(1)];
        const out = composeParties(input, {
            representatives: {
                [input[0].name]: {
                    kind: 'for-himself-and-on-behalf',
                    description: { kind: 'placeholder', key: 'representative.description', label: 'REPRESENTATIVE DESCRIPTION' },
                },
            },
        });
        expect(out.groups[0].presentation).toBe('representative');
        expect(out.groups[0].members).toHaveLength(1);
        expect(out.groups[0].representative?.kind).toBe('for-himself-and-on-behalf');
    });
});

describe('AST parties block — auto-fill from the matter', () => {
    const party = (i: number, role: 'claimant' | 'defendant') => ({
        id: `p${i}`,
        name: `${role === 'defendant' ? 'Defendant' : 'Claimant'} ${i}`,
        role,
        address: `${i} Example Street`,
    });

    it('a matter with 12 parties renders two brace groups with no manual typing', () => {
        const rawParties = [
            ...Array.from({ length: 6 }, (_, i) => party(i + 1, 'claimant')),
            ...Array.from({ length: 6 }, (_, i) => party(i + 1, 'defendant')),
        ];
        const block = partiesBlockFromCtx({ rawParties } as never, 'claim');
        expect(block.t).toBe('partiesBlock');
        if (block.t !== 'partiesBlock') throw new Error('not a parties block');
        expect(block.groups).toHaveLength(2);
        expect(block.groups?.[0].label).toBe('1ST – 6TH CLAIMANTS');
        expect(block.groups?.[1].label).toBe('1ST – 6TH DEFENDANTS');
        expect(block.groups?.[0].members[0].address).toBe('1 Example Street');
    });

    it('adding a 13th party updates the ordinals and the label', () => {
        const rawParties = [
            ...Array.from({ length: 7 }, (_, i) => party(i + 1, 'claimant')),
            ...Array.from({ length: 6 }, (_, i) => party(i + 1, 'defendant')),
        ];
        const block = partiesBlockFromCtx({ rawParties } as never, 'claim');
        if (block.t !== 'partiesBlock') throw new Error('not a parties block');
        expect(block.groups?.[0].label).toBe('1ST – 7TH CLAIMANTS');
        expect(block.groups?.[0].members).toHaveLength(7);
    });
});

describe('astToHtml — brace and schedule output', () => {
    it('a brace group emits the group node with the label/count and the rows', () => {
        const { groups } = composeParties(lines(5, 'defend'));
        const html = astToHtml({
            blocks: [{ t: 'partiesBlock', parties: [], groups, connectors: 'BETWEEN' }],
        });
        expect(html).toContain('data-type="legal-parties-group"');
        expect(html).toContain('data-presentation="brace"');
        expect(html).toContain('data-count="5"');
        expect(html).toContain('1ST – 5TH DEFENDANTS');
        expect(html).toContain('data-type="party-row"');
    });

    it('a scheduled group emits a page break and the Schedule of Parties table', () => {
        const { groups, schedule } = composeParties(lines(150, 'claim'));
        const html = astToHtml({
            blocks: [{ t: 'partiesBlock', parties: [], groups, schedule, connectors: 'BETWEEN' }],
        });
        expect(html).toContain('data-type="page-break"');
        expect(html).toContain('[RULE TO BE CONFIRMED: SCHEDULE OF PARTIES]');
        expect(html).toContain('<table');
        expect(html).toContain('Claimant 150');
    });
});

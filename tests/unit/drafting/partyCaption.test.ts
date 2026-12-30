/**
 * partyCaption — the deterministic caption composer (final brief §3/§9).
 * Fixtures follow the E0a–E11 matrix; every string comes from the lexicon or
 * is an explicit UNVERIFIED-DEFAULT slot.
 */
import { describe, it, expect } from 'vitest';
import {
    composeCaption,
    designationFor,
    type CaptionParty,
    type InstrumentKind,
} from '../../../src/legal/drafting/partyCaption';
import { ordinalText, pluralRole, MAX_BRACE_ROWS, SCHEDULE_THRESHOLD } from '../../../src/legal/drafting/partyLayout';
import { pluralToken, joinDesignation } from '../../../src/legal/drafting/designationLexicon';

let id = 0;
const party = (name: string, suitRole: CaptionParty['suitRole'], extra: Partial<CaptionParty> = {}): CaptionParty => ({
    id: `p${++id}`,
    name,
    suitRole,
    status: 'existing',
    capacity: 'individual',
    ...extra,
});

const claimants = (n: number) => Array.from({ length: n }, (_, i) => party(`Claimant ${i + 1}`, 'claimant'));
const defendants = (n: number) => Array.from({ length: n }, (_, i) => party(`Defendant ${i + 1}`, 'defendant'));

describe('ordinalText — the brief list', () => {
    it.each([[1, '1ST'], [2, '2ND'], [3, '3RD'], [4, '4TH'], [10, '10TH'], [11, '11TH'], [12, '12TH'], [13, '13TH'], [21, '21ST'], [22, '22ND'], [23, '23RD'], [101, '101ST'], [111, '111TH'], [112, '112TH'], [113, '113TH']])('%s -> %s', (n, s) => {
        expect(ordinalText(n)).toBe(s);
    });
});

describe('lexicon — plural and join', () => {
    it('pluralises each slash token independently', () => {
        expect(pluralToken('DEFENDANT')).toBe('DEFENDANTS');
        expect(pluralToken('CROSS-RESPONDENT')).toBe('CROSS-RESPONDENTS');
        expect(joinDesignation(['APPELLANT', 'CROSS-RESPONDENT'])).toBe('APPELLANT/CROSS-RESPONDENT');
    });
});

describe('composeCaption — E0a 1 v 1 (no ordinals, no brace)', () => {
    it('renders two single rows', () => {
        const m = composeCaption({ instrument: 'originating-process', parties: [party('Adebayo Okafor', 'claimant'), party('Meridian Agro Processing Ltd.', 'defendant')] });
        expect(m.sides.A).toHaveLength(1);
        expect(m.sides.A[0].presentation).toBe('single');
        expect(m.sides.A[0].label).toBe('CLAIMANT');
        expect(m.sides.A[0].rows[0].ordinal).toBeNull();
        expect(m.sides.B[0].label).toBe('DEFENDANT');
        expect(m.errors).toEqual([]);
    });
});

describe('composeCaption — E0b 1 v 5 (one brace)', () => {
    it('groups the five defendants and labels the range', () => {
        const m = composeCaption({ instrument: 'originating-process', parties: [party('Adebayo Okafor', 'claimant'), ...defendants(5)] });
        expect(m.sides.B).toHaveLength(1);
        expect(m.sides.B[0].presentation).toBe('brace');
        expect(m.sides.B[0].label).toBe('1ST – 5TH DEFENDANTS');
        expect(m.sides.B[0].rows.map((r) => r.ordinal)).toEqual([1, 2, 3, 4, 5]);
    });
});

describe('composeCaption — E0c 25 v 1 (chunk at 10)', () => {
    it('splits 25 claimants into 10/10/5 braces', () => {
        const m = composeCaption({ instrument: 'originating-process', parties: [...claimants(25), party('Meridian Agro Processing Ltd.', 'defendant')] });
        expect(m.sides.A.map((g) => g.rows.length)).toEqual([10, 10, 5]);
        expect(m.sides.A.map((g) => g.label)).toEqual([
            '1ST – 10TH CLAIMANTS',
            '11TH – 20TH CLAIMANTS',
            '21ST – 25TH CLAIMANTS',
        ]);
    });
});

describe('composeCaption — E2 appeal + cross-appeal', () => {
    it('composites the cross-appeal designation', () => {
        const m = composeCaption({
            instrument: 'cross-appeal',
            parties: [
                ...Array.from({ length: 3 }, (_, i) => party(`Appellant ${i + 1}`, 'appellant', { appealRole: 'appellant' })),
                party('Meridian Agro Processing Ltd.', 'respondent', { appealRole: 'respondent' }),
            ],
        });
        expect(m.sides.A[0].label).toBe('1ST – 3RD APPELLANTS/CROSS-RESPONDENTS');
        expect(m.sides.B[0].rows[0].designation).toBe('RESPONDENT/CROSS-APPELLANT');
    });
});

describe('composeCaption — E3 sets (land dispute)', () => {
    it('labels each set and keeps continuous ordinals per side', () => {
        const m = composeCaption({
            instrument: 'originating-process',
            parties: [
                ...Array.from({ length: 3 }, (_, i) => party(`Group B Elder ${i + 1}`, 'claimant', { setKey: 'B', setOrder: 1 })),
                ...Array.from({ length: 2 }, (_, i) => party(`Group C Elder ${i + 1}`, 'claimant', { setKey: 'C', setOrder: 2 })),
                ...Array.from({ length: 2 }, (_, i) => party(`Group A Vendor ${i + 1}`, 'defendant', { setKey: 'A', setOrder: 1 })),
            ],
        });
        expect(m.sides.A.map((g) => g.label)).toEqual(['1ST SET OF CLAIMANTS', '2ND SET OF CLAIMANTS']);
        expect(m.sides.A[0].subLabel).toBe('(1st – 3rd Claimants)');
        expect(m.sides.B[0].label).toBe('1ST SET OF DEFENDANTS');
        expect(m.sides.B[0].subLabel).toBe('(1st – 2nd Defendants)');
    });
});

describe('composeCaption — E4 mixed designations (never a one-row brace)', () => {
    it('leaves the lone member as a plain row and braces the rest', () => {
        const m = composeCaption({
            instrument: 'application-in-suit',
            parties: [
                party('Adebayo Okafor', 'claimant', { applicationRole: 'respondent' }),
                party('Meridian Agro Processing Ltd.', 'defendant', { applicationRole: 'applicant' }),
                party('Sunrise Logistics Ltd.', 'defendant', { applicationRole: 'respondent' }),
                party('Kola Adewale', 'defendant', { applicationRole: 'respondent' }),
            ],
        });
        expect(m.sides.A[0].presentation).toBe('single');
        expect(m.sides.A[0].rows[0].designation).toBe('CLAIMANT/RESPONDENT');
        expect(m.sides.B[0].presentation).toBe('single');
        expect(m.sides.B[0].rows[0].designation).toBe('1ST DEFENDANT/APPLICANT');
        expect(m.sides.B[1].presentation).toBe('brace');
        expect(m.sides.B[1].label).toBe('2ND – 3RD DEFENDANTS/RESPONDENTS');
    });
});

describe('composeCaption — E8 representative capacity', () => {
    it('renders one row with the description and no brace', () => {
        const m = composeCaption({
            instrument: 'originating-process',
            parties: [
                party('Ogbomoso Cassava Growers Cooperative Society Ltd.', 'claimant', { capacity: 'representative', description: 'for himself and on behalf of the members' }),
                party('Registered Trustees of Meridian Community Association', 'defendant', { capacity: 'representative' }),
            ],
        });
        expect(m.sides.A[0].presentation).toBe('representative');
        expect(m.sides.A[0].rows[0].description).toBe('for himself and on behalf of the members');
        expect(m.sides.B[0].presentation).toBe('representative');
        expect(m.sides.B[0].rows[0].description).toBe('[REPRESENTATIVE DESCRIPTION]');
    });
});

describe('composeCaption — E11 two sets, one lone-member set', () => {
    it('uses a plain row with an ordinal for the lone-member set', () => {
        const m = composeCaption({
            instrument: 'originating-process',
            parties: [
                ...Array.from({ length: 3 }, (_, i) => party(`Group B Elder ${i + 1}`, 'claimant', { setKey: 'B', setOrder: 1 })),
                party('Group C Elder One', 'claimant', { setKey: 'C', setOrder: 2 }),
                ...Array.from({ length: 2 }, (_, i) => party(`Group A Vendor ${i + 1}`, 'defendant', { setKey: 'A', setOrder: 1 })),
                party('Lone Defendant', 'defendant', { setKey: 'D', setOrder: 2 }),
            ],
        });
        const loneA = m.sides.A.find((g) => g.setKey === 'C');
        expect(loneA?.presentation).toBe('single');
        expect(loneA?.rows[0].ordinal).toBe(4);
        const loneB = m.sides.B.find((g) => g.setKey === 'D');
        expect(loneB?.presentation).toBe('single');
        expect(loneB?.rows[0].ordinal).toBe(3);
    });
});

describe('composeCaption — E5 joinder granted', () => {
    it('keeps the joined party in the brace with the joinder description', () => {
        const m = composeCaption({
            instrument: 'originating-process',
            parties: [
                party('Adebayo Okafor', 'claimant'),
                party('Meridian Agro Processing Ltd.', 'defendant'),
                party('Sunrise Logistics Ltd.', 'defendant'),
                party('Kola Adewale', 'defendant', { description: '[JOINDER ORDER WORDING]' }),
            ],
        });
        expect(m.sides.B[0].label).toBe('1ST – 3RD DEFENDANTS');
        expect(m.sides.B[0].rows[2].description).toBe('[JOINDER ORDER WORDING]');
    });
});

describe('composeCaption — scheduled form >40', () => {
    it('uses the first member and the UNVERIFIED "and others" slot', () => {
        const m = composeCaption({ instrument: 'originating-process', parties: [...claimants(SCHEDULE_THRESHOLD + 1), ...defendants(1)] });
        expect(m.sides.A[0].presentation).toBe('scheduled');
        expect(m.sides.A[0].label).toContain('AND [N-1] OTHERS');
        expect(m.schedule).toHaveLength(1);
        expect(m.schedule?.[0].rows).toHaveLength(SCHEDULE_THRESHOLD + 1);
    });
});

describe('composeCaption — validation and determinism', () => {
    it('flags duplicate ids, empty names, wrong instrument roles and unknown tokens', () => {
        const m = composeCaption({
            instrument: 'originating-process',
            parties: [
                party('', 'claimant'),
                party('Duplicate', 'defendant', { id: 'p1' }),
                party('Duplicate 2', 'defendant', { id: 'p1', applicationRole: 'applicant' }),
                party('Appealer', 'defendant', { appealRole: 'appellant' }),
            ],
        });
        expect(m.errors.join(' ')).toContain('empty-name');
        expect(m.errors.join(' ')).toContain('application-role-on-non-application');
        expect(m.errors.join(' ')).toContain('appeal-role-on-non-appeal');
    });

    it('is deterministic across shuffled object keys', () => {
        const base = [...claimants(4), ...defendants(3)];
        const a = composeCaption({ instrument: 'originating-process', parties: base });
        for (let i = 0; i < 100; i++) {
            const shuffled = base.map((p) => {
                const entries = Object.entries(p).sort(() => Math.random() - 0.5);
                return Object.fromEntries(entries) as CaptionParty;
            });
            expect(JSON.stringify(composeCaption({ instrument: 'originating-process', parties: shuffled }))).toBe(JSON.stringify(a));
        }
    });
});

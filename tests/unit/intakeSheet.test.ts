/**
 * PHASE 2 (guided intake, 2026-12-29) — pins for the pure intake engine
 * (src/legal/intake/intakeSheet.ts).
 *
 * The whole point of this module is that THE MODEL PROPOSES and DETERMINISTIC
 * CODE GROUNDS: every extracted value must be tied to the narrative the user
 * actually typed, every amount to an amount literally present, and anything
 * that cannot be tied is dropped rather than invented. These tests run on
 * RECORDED model output only — never a live model (the fixtures are
 * hand-checked and committed).
 *
 * Fixtures:
 *   tests/fixtures/intake/okafor-narrative.txt      — the owner's acceptance narrative
 *   tests/fixtures/intake/okafor-model-output.json   — a correct model output
 *   tests/fixtures/intake/okafor-tampered.json      — the same, with an invented
 *                                                      amount and an invented party
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    detectIntakeNarrative,
    parseNairaAmounts,
    resolveRelativeDay,
    groundIntakeSheet,
    intakeToMatterInput,
    formatKoboAsNaira,
} from '../../src/legal/intake/intakeSheet';

const FIX = join(__dirname, '..', 'fixtures', 'intake');
const narrative = readFileSync(join(FIX, 'okafor-narrative.txt'), 'utf8');
const modelOutput = JSON.parse(readFileSync(join(FIX, 'okafor-model-output.json'), 'utf8'));
const tampered = JSON.parse(readFileSync(join(FIX, 'okafor-tampered.json'), 'utf8'));

describe('parseNairaAmounts — integer kobo from what the text literally says', () => {
    it('reads "18 million naira" as 1_800_000_000 kobo', () => {
        expect(parseNairaAmounts('I paid 18 million naira, and I have the deed of assignment')).toEqual([1_800_000_000]);
    });

    it('reads the currency symbol forms (N and ₦) with magnitudes', () => {
        expect(parseNairaAmounts('He paid N18,000,000 for it')).toContain(1_800_000_000);
        expect(parseNairaAmounts('He paid ₦18m for it')).toContain(1_800_000_000);
        expect(parseNairaAmounts('A fee of ₦50,000 was charged')).toContain(5_000_000);
    });

    it('reads "3 billion naira"', () => {
        expect(parseNairaAmounts('The contract was worth 3 billion naira')).toContain(300_000_000_000);
    });

    it('returns integer kobo, never a float', () => {
        for (const kobo of parseNairaAmounts(narrative)) {
            expect(Number.isInteger(kobo)).toBe(true);
        }
    });

    it('does NOT invent an amount from a bare year or a bare count', () => {
        expect(parseNairaAmounts('I purchased the land in 2019 and I have 3 receipts')).toEqual([]);
    });

    it('finds the narrative amount only once (no duplicates)', () => {
        expect(parseNairaAmounts(narrative).filter((k) => k === 1_800_000_000)).toHaveLength(1);
    });
});

describe('resolveRelativeDay — Africa/Lagos, null when unsure', () => {
    it('resolves "Friday morning" to the coming Lagos Friday', () => {
        // 2026-12-29 is a Tuesday.
        const now = Date.parse('2026-12-29T10:00:00.000Z'); // 29 Dec 11:00 Lagos
        expect(resolveRelativeDay('Friday morning', now)).toBe('2027-01-01');
    });

    it('resolves "today" and "tomorrow" on the Lagos day, across a Lagos midnight', () => {
        // 2026-12-29T23:30Z is 30 Dec 00:30 Lagos — "today" is the 30th in Lagos.
        const now = Date.parse('2026-12-29T23:30:00.000Z');
        expect(resolveRelativeDay('today', now)).toBe('2026-12-30');
        expect(resolveRelativeDay('tomorrow', now)).toBe('2026-12-31');
    });

    it('returns null for anything it cannot resolve honestly', () => {
        const now = Date.parse('2026-12-29T10:00:00.000Z');
        expect(resolveRelativeDay('next week', now)).toBeNull();
        expect(resolveRelativeDay('soon', now)).toBeNull();
        expect(resolveRelativeDay('', now)).toBeNull();
        // A year, or a date phrase it did not write, is never trusted.
        expect(resolveRelativeDay('2027', now)).toBeNull();
    });

    it('resolves a weekday that is today to today, deterministically', () => {
        const now = Date.parse('2026-12-29T10:00:00.000Z'); // Tuesday
        expect(resolveRelativeDay('Tuesday', now)).toBe('2026-12-29');
    });
});

describe('detectIntakeNarrative — regex and counting, no model', () => {
    it('is TRUE for the acceptance narrative', () => {
        const result = detectIntakeNarrative(narrative, { hasMatter: false });
        expect(result.isIntake).toBe(true);
        expect(result.signals).toContain('first_person_instruction');
        expect(result.signals).toContain('money');
        expect(result.signals).toContain('property_or_asset');
        expect(result.signals).toContain('dispute');
    });

    it('is FALSE for a short drafting request', () => {
        expect(detectIntakeNarrative('Draft a tenancy agreement for my client.', { hasMatter: false }).isIntake).toBe(false);
    });

    it('is FALSE for a pasted legal instrument, however long', () => {
        const pasted = `WHEREAS the vendor has agreed to sell. THIS AGREEMENT is made on 2026-01-01 for 18 million naira. IN THE HIGH COURT of Lagos. `.repeat(3);
        expect(detectIntakeNarrative(pasted, { hasMatter: false }).isIntake).toBe(false);
    });

    it('is FALSE when the thread is already bound to a matter', () => {
        expect(detectIntakeNarrative(narrative, { hasMatter: true }).isIntake).toBe(false);
        expect(detectIntakeNarrative(narrative, { kind: 'matter', hasMatter: false }).isIntake).toBe(false);
    });

    it('needs at least three signal groups', () => {
        const longButThin = 'I want to brief the firm about a land dispute in Lekki Phase One, Lagos, involving a property I purchased from a man called Chief Adewale, and I have receipts and a deed of assignment.';
        const result = detectIntakeNarrative(longButThin, { hasMatter: false });
        expect(result.isIntake).toBe(false);
        expect(result.signals.length).toBeLessThan(3);
    });
});

describe('groundIntakeSheet — the recorded correct output', () => {
    const grounded = groundIntakeSheet(narrative, modelOutput);

    it('keeps every value the narrative actually supports', () => {
        expect(grounded.sheet.clientName).toBe('Chinedu Okafor');
        expect(grounded.sheet.matterTitle).toBe('Chinedu Okafor v Emeka Nwosu');
        expect(grounded.sheet.opposingParties.map((p) => p.name)).toEqual(['Emeka Nwosu']);
        expect(grounded.sheet.otherParties).toEqual([{ name: 'Chief Adewale', role: 'vendor' }]);
        expect(grounded.sheet.property?.location).toBe('Lekki Phase One');
        expect(grounded.sheet.property?.state).toBe('Lagos');
    });

    it('keeps the amount in integer kobo and the documents held', () => {
        expect(grounded.sheet.amounts).toEqual([{ label: 'Purchase price', kobo: 1_800_000_000 }]);
        expect(grounded.sheet.documentsHeld.map((d) => d.status)).toEqual(['held', 'held', 'not_held']);
    });

    it('keeps the urgency, the relief and the client next step with its resolved day', () => {
        expect(grounded.sheet.urgency?.reason).toContain('building materials');
        expect(grounded.sheet.reliefSought).toContain('investigate the competing ownership claims');
        expect(grounded.sheet.clientNextStep?.dueText).toBe('Friday morning');
        // The resolved date is CODE's, from the narrative text — never a model date.
        expect(grounded.sheet.clientNextStep?.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('has NO ungrounded fields', () => {
        expect(grounded.ungrounded).toEqual([]);
    });

    it('carries the model\'s gaps through (they are questions, not assertions)', () => {
        expect(grounded.sheet.gaps.length).toBeGreaterThan(0);
        expect(grounded.sheet.gaps[0].question).toContain('registered title');
    });
});

describe('groundIntakeSheet — the tampered output', () => {
    const grounded = groundIntakeSheet(narrative, tampered);

    it('drops an INVENTED amount and reports it ungrounded', () => {
        expect(grounded.sheet.amounts.map((a) => a.kobo)).toEqual([1_800_000_000]);
        expect(grounded.ungrounded).toContain('amounts[1].kobo');
    });

    it('drops an INVENTED party and reports it ungrounded', () => {
        expect(grounded.sheet.otherParties.map((p) => p.name)).toEqual(['Chief Adewale']);
        expect(grounded.ungrounded).toContain('otherParties[1].name');
    });

    it('keeps the values that DO survive — tampering never discards the good with the bad', () => {
        expect(grounded.sheet.clientName).toBe('Chinedu Okafor');
        expect(grounded.sheet.opposingParties.map((p) => p.name)).toEqual(['Emeka Nwosu']);
    });
});

describe('groundIntakeSheet — masks, unknown keys and dates', () => {
    it('drops a value carrying a PII-shield mask and turns it into a gap', () => {
        const masked = {
            ...modelOutput,
            clientName: '[PHONE_REDACTED] Okafor',
        };
        const grounded = groundIntakeSheet(narrative, masked);
        expect(grounded.sheet.clientName).toBe('');
        expect(grounded.ungrounded).toContain('clientName');
        expect(grounded.sheet.gaps.some((g) => /redacted/i.test(g.question))).toBe(true);
    });

    it('rejects UNKNOWN root keys instead of silently keeping them', () => {
        const withExtra = { ...modelOutput, inventedTopLevel: 'anything' };
        const grounded = groundIntakeSheet(narrative, withExtra);
        expect(grounded.ungrounded).toContain('inventedTopLevel');
        expect((grounded.sheet as any).inventedTopLevel).toBeUndefined();
    });

    it('grounds a value present only in the SHIELDED text (the text the model received)', () => {
        // The shield replaces a phone number; the model can only have seen the mask.
        const text = 'My client is Mr Tunde Adeyemi and he paid 5 million naira for a plot in Ikeja. He claims the seller refused to hand over the receipt, and I have the deed of assignment and the survey plan, and the matter has dragged since 2022.';
        const raw = { clientName: 'Mr Tunde Adeyemi' };
        const grounded = groundIntakeSheet(text, raw);
        expect(grounded.sheet.clientName).toBe('Mr Tunde Adeyemi');
        expect(grounded.ungrounded).toEqual([]);
    });

    it('drops an ungrounded dueText and never resolves a date from it', () => {
        // "at some point" is not in the narrative, so the phrase itself is dropped —
        // and no date is ever computed from a phrase the client did not use.
        const withBadDue = { ...modelOutput, clientNextStep: { text: 'I can bring my original documents', dueText: 'at some point' } };
        const grounded = groundIntakeSheet(narrative, withBadDue);
        expect(grounded.sheet.clientNextStep?.dueText).toBeUndefined();
        expect(grounded.sheet.clientNextStep?.dueDate).toBeUndefined();
        expect(grounded.ungrounded).toContain('clientNextStep.dueText');
    });

    it('drops a model-supplied dueDate it cannot justify, even when the phrase resolves', () => {
        const withModelDate = { ...modelOutput, clientNextStep: { text: 'I can bring my original documents', dueText: 'Friday morning', dueDate: '2099-01-01' } };
        const grounded = groundIntakeSheet(narrative, withModelDate);
        // The model's date is ignored; code resolves its own from the phrase.
        expect(grounded.sheet.clientNextStep?.dueDate).not.toBe('2099-01-01');
        expect(grounded.sheet.clientNextStep?.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
});

describe('intakeToMatterInput — only grounded or user-edited fields', () => {
    it('shapes the sheet to the create path without inventing anything', () => {
        const input = intakeToMatterInput(groundIntakeSheet(narrative, modelOutput).sheet);
        expect(input.title).toBe('Chinedu Okafor v Emeka Nwosu');
        expect(input.status).toBe('Active');
        expect(input.opposingCounsel).toBe('Emeka Nwosu');
        // No clientId: the confirm hook links the contact after creating/picking it.
        expect(input.clientId).toBeUndefined();
        expect(input.referenceNumber).toBeUndefined();
    });

    it('carries no amount into the matter input (money lives on the sheet, kobo-exact)', () => {
        const input = intakeToMatterInput(groundIntakeSheet(narrative, modelOutput).sheet);
        expect(JSON.stringify(input)).not.toContain('kobo');
    });

    it('omits practiceArea when the sheet has none', () => {
        const noArea = { ...groundIntakeSheet(narrative, modelOutput).sheet, practiceArea: undefined };
        expect(intakeToMatterInput(noArea).type).toBeUndefined();
    });
});

describe('formatKoboAsNaira — display only', () => {
    it('renders integer kobo as naira with the naira sign', () => {
        expect(formatKoboAsNaira(1_800_000_000)).toBe('₦18,000,000');
        expect(formatKoboAsNaira(5_000_000)).toBe('₦50,000');
    });
});

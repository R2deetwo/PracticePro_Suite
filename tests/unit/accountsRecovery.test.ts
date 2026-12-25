/**
 * Recovery classification + queue (brief §4.1–4.3, §7-E).
 *
 * Pins the operational stages, the exclusions and the invariant that a
 * follow-up state never moves money: only the due date and the current
 * outstanding balance decide a row's stage.
 */
import { describe, it, expect } from 'vitest';
import {
    classifyRecoveryStage,
    buildRecoveryItems,
    countRecoveryItems,
    daysOverdueOn,
    reminderStagesFor,
    RECOVERY_THRESHOLD_DAYS,
    UPCOMING_WINDOW_DAYS,
} from '../../src/utils/accountsRecovery';
import { Invoice, InvoiceStatus } from '../../src/types';

const NOW = new Date('2026-12-26T12:00:00.000Z');

/** A date `days` days from NOW (negative = past). */
const offset = (days: number) => {
    const d = new Date(NOW);
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
};

const invoice = (over: Partial<Invoice> & { id: string }): Invoice => ({
    firmId: 'firm_A',
    invoiceNumber: `INV-${over.id}`,
    client: { id: 'c1', name: 'Client' },
    matter: { id: 'm1', title: 'Matter' },
    lineItems: [],
    status: InvoiceStatus.Unpaid,
    issueDate: offset(-30),
    dueDate: offset(10),
    subTotal: 100_000,
    taxAmount: 0,
    ...over,
} as Invoice);

describe('classifyRecoveryStage', () => {
    it('returns null when nothing is outstanding', () => {
        expect(classifyRecoveryStage({ dueDate: offset(-30), outstanding: 0, now: NOW })).toBeNull();
        expect(classifyRecoveryStage({ dueDate: offset(-30), outstanding: -5, now: NOW })).toBeNull();
    });

    it('returns null when the due date is missing or unparseable', () => {
        expect(classifyRecoveryStage({ dueDate: '', outstanding: 100, now: NOW })).toBeNull();
        expect(classifyRecoveryStage({ dueDate: 'not-a-date', outstanding: 100, now: NOW })).toBeNull();
    });

    it('ignores obligations that are not yet due and outside the upcoming window', () => {
        expect(classifyRecoveryStage({ dueDate: offset(30), outstanding: 100, now: NOW })).toBeNull();
    });

    it('marks the 7-day pre-due window as upcoming', () => {
        expect(classifyRecoveryStage({ dueDate: offset(UPCOMING_WINDOW_DAYS), outstanding: 100, now: NOW })).toBe('upcoming');
        expect(classifyRecoveryStage({ dueDate: offset(1), outstanding: 100, now: NOW })).toBe('upcoming');
    });

    it('distinguishes due-today from overdue (no invented grace period)', () => {
        expect(classifyRecoveryStage({ dueDate: offset(0), outstanding: 100, now: NOW })).toBe('due');
        expect(classifyRecoveryStage({ dueDate: offset(-1), outstanding: 100, now: NOW })).toBe('early_overdue');
    });

    it('escalates to recovery at the threshold, not before', () => {
        expect(classifyRecoveryStage({ dueDate: offset(-(RECOVERY_THRESHOLD_DAYS - 1)), outstanding: 100, now: NOW })).toBe('early_overdue');
        expect(classifyRecoveryStage({ dueDate: offset(-RECOVERY_THRESHOLD_DAYS), outstanding: 100, now: NOW })).toBe('recovery');
    });

    it('honours a firm-configured grace period without inventing one', () => {
        expect(classifyRecoveryStage({ dueDate: offset(-5), outstanding: 100, now: NOW })).toBe('early_overdue');
        expect(classifyRecoveryStage({ dueDate: offset(-5), outstanding: 100, now: NOW, graceDays: 7 })).toBe('due');
    });
});

describe('daysOverdueOn', () => {
    it('is positive once the due date has passed', () => {
        expect(daysOverdueOn(offset(-3), NOW)).toBe(3);
    });

    it('is negative before the due date', () => {
        expect(daysOverdueOn(offset(3), NOW)).toBe(-3);
    });

    it('is NaN for a missing due date', () => {
        expect(daysOverdueOn('', NOW)).toBeNaN();
    });
});

describe('reminderStagesFor — 7/3/1-day advance reminders', () => {
    it('offers the 7-day reminder inside the window', () => {
        expect(reminderStagesFor(-7, 'upcoming')).toContain('advance_7');
    });

    it('narrows to 3 and then 1 day as the due date approaches', () => {
        expect(reminderStagesFor(-3, 'upcoming')).toEqual(['advance_7', 'advance_3']);
        expect(reminderStagesFor(-1, 'upcoming')).toEqual(['advance_7', 'advance_3', 'advance_1']);
    });

    it('offers the overdue reminder once due', () => {
        expect(reminderStagesFor(2, 'early_overdue')).toEqual(['overdue']);
    });

    it('adds recovery follow-up at the recovery stage', () => {
        expect(reminderStagesFor(20, 'recovery')).toEqual(['overdue', 'recovery']);
    });
});

describe('buildRecoveryItems — the defaulter queue', () => {
    it('includes overdue and partially paid obligations, excluding paid/voided/zero rows', () => {
        const items = buildRecoveryItems({
            invoices: [
                invoice({ id: 'overdue', dueDate: offset(-15) }),
                invoice({ id: 'partial', status: InvoiceStatus.PartiallyPaid, amountPaid: 40_000, dueDate: offset(-2) }),
                invoice({ id: 'paid', status: InvoiceStatus.Paid, amountPaid: 100_000, dueDate: offset(-15) }),
                invoice({ id: 'voided', recordStatus: 'voided', dueDate: offset(-15) }),
                invoice({ id: 'test', recordStatus: 'test', dueDate: offset(-15) }),
                invoice({ id: 'future', dueDate: offset(40) }),
            ],
            now: NOW,
        });
        const ids = items.map((i) => i.recordId);
        expect(ids).toContain('overdue');
        expect(ids).toContain('partial');
        expect(ids).not.toContain('paid');
        expect(ids).not.toContain('voided');
        expect(ids).not.toContain('test');
        expect(ids).not.toContain('future');
    });

    it('a partially paid row contributes only its remaining balance', () => {
        const [partial] = buildRecoveryItems({
            invoices: [invoice({ id: 'partial', status: InvoiceStatus.PartiallyPaid, amountPaid: 40_000, dueDate: offset(-2) })],
            now: NOW,
        });
        expect(partial.outstanding).toBe(60_000);
        expect(partial.amountPaid).toBe(40_000);
    });

    it('keeps an unpaid invoice out of the collected figures (it is never "paid")', () => {
        const [row] = buildRecoveryItems({
            invoices: [invoice({ id: 'unpaid', status: InvoiceStatus.Unpaid, dueDate: offset(-1) })],
            now: NOW,
        });
        expect(row.amountPaid).toBe(0);
        expect(row.outstanding).toBe(100_000);
    });

    it('sorts the most urgent obligations first', () => {
        const items = buildRecoveryItems({
            invoices: [
                invoice({ id: 'upcoming', dueDate: offset(3) }),
                invoice({ id: 'recovery', dueDate: offset(-40) }),
                invoice({ id: 'early', dueDate: offset(-2) }),
            ],
            now: NOW,
        });
        expect(items.map((i) => i.recordId)).toEqual(['recovery', 'early', 'upcoming']);
    });

    it('counts with the same definition the KPI card uses', () => {
        const items = buildRecoveryItems({
            invoices: [invoice({ id: 'a', dueDate: offset(-15) }), invoice({ id: 'b', dueDate: offset(-1) })],
            now: NOW,
        });
        expect(countRecoveryItems(items)).toBe(2);
    });

    it('includes outstanding service charges and skips paid ones', () => {
        const items = buildRecoveryItems({
            invoices: [],
            serviceCharges: [
                { _id: 'sc1', firmId: 'firm_A', unitId: 'u1', category: 'security', amount: 50_000, cycle: 'monthly', nextDueDate: Date.parse(offset(-20)), isDefaulter: true, outstandingBalance: 50_000, serviceChargeStatus: 'UNPAID' } as any,
                { _id: 'sc2', firmId: 'firm_A', unitId: 'u1', category: 'security', amount: 50_000, cycle: 'monthly', nextDueDate: Date.parse(offset(-20)), isDefaulter: false, serviceChargeStatus: 'PAID_FULLY' } as any,
            ],
            now: NOW,
        });
        expect(items.map((i) => i.recordId)).toEqual(['sc1']);
    });

    it('restricts the queue to the active Accounts scope', () => {
        const legalOnly = buildRecoveryItems({
            invoices: [
                invoice({ id: 'legal', dueDate: offset(-5), product: 'legal' }),
                invoice({ id: 'prop', dueDate: offset(-5), product: 'property' }),
            ],
            origin: 'legal',
            now: NOW,
        });
        expect(legalOnly.map((i) => i.recordId)).toEqual(['legal']);
    });
});

/**
 * Atrium Financials programme — the accounting foundation test battery
 * (master spec Phase Twelve §14.1/§14.2/§14.4, 2026-12-26).
 *
 * Pure-function tests over the REAL contract functions (no Convex context):
 *   • journal balancing: balanced posts, unbalanced REFUSED, one-sided lines
 *     refused, both-sided lines refused, zero journals refused.
 *   • fiscal-year resolution: Jan-start and April-start firms, FY boundaries.
 *   • period keys and month windows.
 *   • CoA seed: client-money accounts are LIABILITIES (deposits, estate
 *     funds, owner funds are never income), the chart covers the master
 *     spec §3.2 structure.
 *   • VAT price modes: exclusive vs inclusive arithmetic in kobo, WHT base.
 *   • credit-aware outstanding contract.
 *   • follow-up resurfacing (snooze expiry, promise expiry, disputed never
 *     hides) and the accounting-status separation.
 */
import { describe, it, expect } from 'vitest';
import {
    assertJournalBalanced,
    NG_PROPERTY_COA,
    fiscalYearForDate,
    periodKeyForDate,
    monthWindowForPeriod,
} from '../../convex/generalLedger';
import {
    computeInvoiceTotals,
    normalizeVatPriceMode,
    invoiceOutstanding,
    invoiceTotalAmount,
} from '../../convex/invoiceFinancials';
import {
    resolveFollowUpSurface,
    type FollowUpLike,
} from '../../convex/invoiceFollowUps';
import { parseStatementCsv } from '../../convex/bankReconciliation';
import { ageBucketFor } from '../../convex/financialStatements';

describe('double-entry foundation: journal balance gate', () => {
    it('accepts a balanced journal', () => {
        const r = assertJournalBalanced([
            { accountCode: '1100', debitKobo: 115_000 },
            { accountCode: '4000', creditKobo: 100_000 },
            { accountCode: '2400', creditKobo: 15_000 },
        ]);
        expect(r.debitKobo).toBe(115_000);
        expect(r.creditKobo).toBe(115_000);
    });

    it('REFUSES an unbalanced journal (master spec principle 1)', () => {
        expect(() => assertJournalBalanced([
            { accountCode: '1100', debitKobo: 100_000 },
            { accountCode: '4000', creditKobo: 90_000 },
        ])).toThrow(/Unbalanced journal REFUSED/);
    });

    it('refuses a single-line journal (double entry needs two accounts)', () => {
        expect(() => assertJournalBalanced([
            { accountCode: '4000', creditKobo: 100_000 },
        ])).toThrow(/at least two lines/);
    });

    it('refuses a line with both debit AND credit', () => {
        expect(() => assertJournalBalanced([
            { accountCode: '1100', debitKobo: 50_000, creditKobo: 50_000 },
            { accountCode: '4000', creditKobo: 50_000 },
        ])).toThrow(/cannot carry both/);
    });

    it('refuses a zero line and a zero journal', () => {
        expect(() => assertJournalBalanced([
            { accountCode: '1100', debitKobo: 0 },
            { accountCode: '4000', creditKobo: 0 },
        ])).toThrow(/must carry a debit or a credit|non-zero/);
        expect(() => assertJournalBalanced([
            { accountCode: '1100', debitKobo: 5_000 },
            { accountCode: '4000', creditKobo: 5_000 },
        ])).not.toThrow();
    });

    it('refuses fractional kobo (integer kobo only)', () => {
        expect(() => assertJournalBalanced([
            { accountCode: '1100', debitKobo: 100.5 },
            { accountCode: '4000', creditKobo: 100.5 },
        ])).toThrow(/integer kobo/);
    });
});

describe('chart of accounts: client-money policy encoded in the chart', () => {
    it('treats tenant deposits, estate funds and owner funds as client-money LIABILITIES', () => {
        for (const code of ['2100', '2200', '2210', '2300', '2310', '2110']) {
            const account = NG_PROPERTY_COA.find((a) => a.code === code);
            expect(account, `account ${code} must exist`).toBeTruthy();
            expect(account!.accountClass, `${code} must be a liability`).toBe('liability');
            expect(account!.clientMoney, `${code} must be client money`).toBe(true);
        }
    });

    it('never books rent collected or service charges as income accounts', () => {
        const income = NG_PROPERTY_COA.filter((a) => a.accountClass === 'income');
        // Management-company income only — every income account is firm revenue.
        for (const a of income) expect(a.clientMoney ?? false).toBe(false);
        expect(income.map((i) => i.code).sort()).toEqual(['4000', '4010', '4020']);
    });

    it('has expense accounts for estate operations (master spec §3.2)', () => {
        for (const name of ['Repairs & Maintenance', 'Security', 'Cleaning & Waste Management', 'Utilities — Estate', 'Insurance']) {
            expect(NG_PROPERTY_COA.some((a) => a.name === name), `${name} must exist`).toBe(true);
        }
    });

    it('has equity accounts (capital, retained earnings, current-year earnings)', () => {
        expect(NG_PROPERTY_COA.filter((a) => a.accountClass === 'equity').map((a) => a.code).sort())
            .toEqual(['3000', '3100', '3200']);
    });
});

describe('fiscal years and periods', () => {
    it('resolves a January-start financial year', () => {
        const fy = fiscalYearForDate('2026-06-15', 1);
        expect(fy.fiscalYear).toBe('FY2026');
        expect(fy.startISO).toBe('2026-01-01');
        expect(fy.endISO).toBe('2026-12-31');
    });

    it('resolves an April-start financial year across the calendar boundary', () => {
        const fy = fiscalYearForDate('2026-06-15', 4);
        expect(fy.fiscalYear).toBe('FY2026');
        expect(fy.startISO).toBe('2026-04-01');
        expect(fy.endISO).toBe('2027-03-31');
        // A date BEFORE the start month belongs to the prior FY.
        const prior = fiscalYearForDate('2026-02-10', 4);
        expect(prior.fiscalYear).toBe('FY2025');
        expect(prior.endISO).toBe('2026-03-31');
    });

    it('derives period keys and month windows', () => {
        expect(periodKeyForDate('2026-12-26T10:00:00Z')).toBe('2026-12');
        expect(monthWindowForPeriod('2026-02')).toEqual({ startDate: '2026-02-01', endDate: '2026-02-28' });
        expect(monthWindowForPeriod('2028-02')).toEqual({ startDate: '2028-02-01', endDate: '2028-02-29' });
        expect(() => monthWindowForPeriod('2026-13')).toThrow(/month must be 01–12/);
    });
});

describe('VAT price modes (configurable, master spec §6.1)', () => {
    const lines = [{ total: 10_750 }]; // ₦10,750 stated

    it('normalises the mode; unknown/absent = exclusive', () => {
        expect(normalizeVatPriceMode(undefined)).toBe('exclusive');
        expect(normalizeVatPriceMode('inclusive')).toBe('inclusive');
        expect(normalizeVatPriceMode('INCLUSIVE ')).toBe('inclusive');
        expect(normalizeVatPriceMode('banana')).toBe('exclusive');
    });

    it('exclusive: VAT adds on top of the fee (legacy behaviour preserved)', () => {
        const t = computeInvoiceTotals(lines, { applicable: true, ratePct: 7.5 }, { applicable: false, ratePct: 0 }, 'exclusive');
        expect(t.subTotal).toBe(10_750);
        expect(t.taxAmount).toBe(806.25);
        expect(t.total_amount).toBe(11_556.25);
        expect(t.taxPriceMode).toBe('exclusive');
    });

    it('inclusive: VAT is SPLIT OUT of the stated amount; total stays gross', () => {
        const t = computeInvoiceTotals(lines, { applicable: true, ratePct: 7.5 }, { applicable: false, ratePct: 0 }, 'inclusive');
        // stated 10,750 kobo-inclusive: VAT = 1075000×750/10750 = 74,775 kobo? No:
        // VAT = stated × 7.5 / 107.5 = ₦749.42 (rounded half-up), fee = 10,000.58
        const statedKobo = 1_075_000;
        const expectedVat = Math.floor((statedKobo * 750 + Math.floor(10750 / 2)) / 10750);
        expect(Math.round(t.taxAmount * 100)).toBe(expectedVat);
        expect(t.total_amount).toBe(10_750); // unchanged stated gross
        expect(t.subTotal + t.taxAmount).toBe(10_750); // the invariant holds
        expect(t.taxPriceMode).toBe('inclusive');
    });

    it('inclusive: WHT base is the net-of-VAT fee', () => {
        const t = computeInvoiceTotals(
            lines,
            { applicable: true, ratePct: 7.5 },
            { applicable: true, ratePct: 5 },
            'inclusive',
        );
        const feeKobo = Math.round(t.subTotal * 100);
        const expectedWht = Math.floor((feeKobo * 500 + 5_000) / 10_000);
        expect(Math.round(t.withholdingAmount * 100)).toBe(expectedWht);
    });

    it('explicit zero-rating persists as taxApplicable=true, rate 0 (never silently exempted)', () => {
        const t = computeInvoiceTotals(lines, { applicable: true, ratePct: 0 });
        expect(t.taxApplicable).toBe(true);
        expect(t.taxAmount).toBe(0);
    });
});

describe('outstanding contract: payments AND credits (no double counting)', () => {
    it('outstanding = total − paid − credited, floored at 0', () => {
        const inv = { total_amount: 11_556.25, amountPaid: 5_000, creditedAmount: 1_000 };
        expect(invoiceOutstanding(inv)).toBe(5_556.25);
        expect(invoiceOutstanding({ ...inv, amountPaid: 20_000 })).toBe(0);
    });

    it('falls back to subTotal + tax when total_amount is absent', () => {
        const inv = { subTotal: 10_750, taxAmount: 806.25, amountPaid: 1_000, creditedAmount: 556.25 };
        expect(invoiceTotalAmount(inv)).toBe(11_556.25);
        expect(invoiceOutstanding(inv)).toBe(10_000);
    });
});

describe('follow-up states vs accounting status (master spec §10.3–10.4)', () => {
    const day = (iso: string): FollowUpLike & { _d: string } => ({ status: 'open', _d: iso } as any);

    it('a snoozed item hides until the wake-up date, then resurfaces', () => {
        const f: FollowUpLike = { status: 'snoozed', snoozedUntil: '2026-03-10' };
        expect(resolveFollowUpSurface(f, '2026-03-09')).toEqual({ visible: false, surface: 'waiting', reason: 'snoozed' });
        expect(resolveFollowUpSurface(f, '2026-03-10').visible).toBe(true);
        expect(resolveFollowUpSurface(f, '2026-03-10').surface).toBe('resurface');
    });

    it('a promise to pay hides until the promised date passes, then resurfaces flagged', () => {
        const f: FollowUpLike = { status: 'promise_to_pay', promisedPayDate: '2026-03-10' };
        expect(resolveFollowUpSurface(f, '2026-03-10').visible).toBe(false);
        const after = resolveFollowUpSurface(f, '2026-03-11');
        expect(after.visible).toBe(true);
        expect(after.surface).toBe('resurface');
        expect(after.reason).toBe('promise_expired');
    });

    it('disputed items NEVER hide — they stay in the review queue', () => {
        const f: FollowUpLike = { status: 'disputed', disputeReason: 'duplicate demand' };
        for (const d of ['2026-03-09', '2026-04-01', '2027-01-01']) {
            const r = resolveFollowUpSurface(f, d);
            expect(r.visible).toBe(true);
            expect(r.reason).toBe('disputed');
        }
    });

    it('resolved items hide — but the accounting balance is a separate concern', () => {
        expect(resolveFollowUpSurface({ status: 'resolved' }, '2026-03-10').visible).toBe(false);
        // And an invoice with a resolved follow-up keeps its outstanding:
        expect(invoiceOutstanding({ total_amount: 5_000, amountPaid: 0 })).toBe(5_000);
    });

    it('no follow-up at all = fully visible', () => {
        expect(resolveFollowUpSurface(null, '2026-03-10')).toEqual({ visible: true, surface: 'visible', reason: 'open' });
    });
});

describe('bank statement CSV import (master spec §7.2)', () => {
    it('parses the standard date/description/amount header shape', () => {
        const csv = [
            'Date,Description,Reference,Amount',
            '2026-12-01,Transfer from tenant A,TRF-1,150000.00',
            '2026-12-02,Bank charges,CHG-9,-1250.50',
        ].join('\n');
        const { rows, skipped } = parseStatementCsv(csv);
        expect(skipped).toHaveLength(0);
        expect(rows).toHaveLength(2);
        expect(rows[0]).toMatchObject({ txnDate: '2026-12-01', amountKobo: 15_000_000, direction: 'money_in' });
        expect(rows[1]).toMatchObject({ amountKobo: -125_050, direction: 'money_out' });
    });

    it('parses debit/credit column statements and ₦-formatted amounts', () => {
        const csv = [
            'Transaction Date;Narration;Debit;Credit',
            '01/12/2026;TRANSFER FROM A TENANT;;₦150,000.00',
            '02/12/2026;SMS ALERTS;50.00;',
        ].join('\n');
        const { rows, skipped } = parseStatementCsv(csv);
        expect(skipped).toHaveLength(0);
        expect(rows[0]).toMatchObject({ txnDate: '2026-12-01', amountKobo: 15_000_000 });
        expect(rows[1].amountKobo).toBe(-5_000);
    });

    it('flags unreadable lines instead of guessing', () => {
        const csv = ['Date,Description,Amount', 'not-a-date,Mystery,100', '2026-12-03,No amount here,'].join('\n');
        const { rows, skipped } = parseStatementCsv(csv);
        expect(rows).toHaveLength(0);
        expect(skipped.length).toBeGreaterThanOrEqual(2);
    });
});

describe('AR ageing buckets (configurable standard buckets)', () => {
    it('buckets by days overdue', () => {
        expect(ageBucketFor(0)).toBe('current');
        expect(ageBucketFor(1)).toBe('1_30');
        expect(ageBucketFor(45)).toBe('31_60');
        expect(ageBucketFor(75)).toBe('61_90');
        expect(ageBucketFor(120)).toBe('over_90');
    });
});

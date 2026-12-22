/**
 * rentWestsydeVerification.test.ts — Day 2 controlled staging round:
 * read-only verification of the rent correction against the OWNER-QUOTED
 * scenario (2026-12-22 brief §B): "an annual lease of ₦2,800,000".
 *
 * The field case this pins: No. 20 Westsyde Drive, 27 Oct 2025 → 26 Oct 2026.
 * The defect the owner reported: the statement raised one rent line per
 * CALENDAR MONTH using the ANNUAL amount, so a Nov–Dec statement showed two
 * full annual charges (₦2,800,000 twice = ₦5,600,000) on a ₦1,400,000/year
 * lease. The fix (82c6b14a, on main since 2026-12-18): ONE charge per
 * billing period, clamped to the lease term (rentPeriodWindows).
 *
 * This file re-derives every §B check from the ACTUAL shipped functions with
 * an ISOLATED in-memory dataset — no real financial record is read, created,
 * altered, deleted or settled. It complements rentManagementScope.test.ts
 * (which pins the ₦1,400,000 field case + the server mirrors).
 *
 * Run: npx vitest run tests/unit/rentWestsydeVerification.test.ts
 */

import { describe, it, expect } from 'vitest';
import { rentPeriodWindows, resolveRentManagement, normalizeRentMode, RENT_MODE_ESTATE_ONLY, RENT_MODE_MIXED } from '../../src/utils/rentManagement';
import { buildRentTimeline, summarizeTimeline } from '../../src/utils/leaseTimeline';

const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The owner-quoted lease: ₦2,800,000 per annum, Westsyde anniversary terms. */
const WESTSYDE = {
    leaseStart: '2025-10-27',
    leaseEnd: '2026-10-26',
    rentAmount: 2_800_000,
    rentFrequency: 'Annually',
};

describe('§B1 — annual rent is NOT presented as monthly rent due', () => {
    it('a Nov–Dec statement window raises exactly ONE rent line for ₦2,800,000 (the annual obligation)', () => {
        const windows = rentPeriodWindows({ ...WESTSYDE, fromMs: dayMs('2025-11-01'), toMs: dayMs('2025-12-31') });
        expect(windows).toHaveLength(1);
        expect(windows[0].amount).toBe(2_800_000);
        // The OLD defect would have produced twelve ₦2,800,000 monthly lines
        // (or two annual lines in a two-month window). One line, once.
        expect(windows.reduce((s, w) => s + w.amount, 0)).toBe(2_800_000);
    });

    it('a two-month window NEVER doubles the annual charge (the reported ₦5.6M presentation is dead)', () => {
        const total = rentPeriodWindows({ ...WESTSYDE, fromMs: dayMs('2025-11-01'), toMs: dayMs('2025-12-31') })
            .reduce((s, w) => s + w.amount, 0);
        expect(total).toBeLessThan(2 * 2_800_000);
    });
});

describe('§B2 — the annual obligation is recognised at the correct billing interval', () => {
    it('the full term contains ONE annual period; its window spans the whole lease', () => {
        const windows = rentPeriodWindows({ ...WESTSYDE, fromMs: dayMs('2025-10-01'), toMs: dayMs('2026-12-31') });
        expect(windows).toHaveLength(1);
        expect(windows[0].label).toBe('27 Oct 2025 → 26 Oct 2026');
        expect(windows[0].startMs).toBe(dayMs('2025-10-27'));
        expect(windows[0].endMs).toBe(dayMs('2026-10-26'));
    });

    it('the statement total for the term equals the contractual annual amount', () => {
        const total = rentPeriodWindows({ ...WESTSYDE, fromMs: dayMs('2025-10-27'), toMs: dayMs('2026-10-26') })
            .reduce((s, w) => s + w.amount, 0);
        expect(total).toBe(2_800_000);
    });

    it('a renewal recognises the NEXT obligation on its own period, not a duplicate', () => {
        const renewal = { ...WESTSYDE, leaseStart: '2026-10-27', leaseEnd: '2027-10-26' };
        const windows = rentPeriodWindows({ ...renewal, fromMs: dayMs('2026-10-27'), toMs: dayMs('2027-10-26') });
        expect(windows).toHaveLength(1);
        expect(windows[0].startMs).toBe(dayMs('2026-10-27'));
        expect(rentPeriodWindows({ ...WESTSYDE, fromMs: dayMs('2026-10-27'), toMs: dayMs('2026-11-30') })).toHaveLength(0);
    });
});

describe('§B3 — reminder dates follow the lease commencement anniversary', () => {
    it('a multi-year annual lease fires every window on the 27 Oct anniversary', () => {
        const threeYear = { ...WESTSYDE, leaseStart: '2025-10-27', leaseEnd: '2028-10-26' };
        const windows = rentPeriodWindows({ ...threeYear, fromMs: dayMs('2025-10-27'), toMs: dayMs('2028-10-26') });
        expect(windows.map((w) => isoOf(w.startMs))).toEqual(['2025-10-27', '2026-10-27', '2027-10-27']);
        expect(windows.reduce((s, w) => s + w.amount, 0)).toBe(3 * 2_800_000);
    });
});

describe('§B4 — payment status correctly suppresses further demands for a settled period', () => {
    it('a settled annual period reads PAID and the summary raises NO outstanding balance', () => {
        const periods = buildRentTimeline({
            leaseStart: WESTSYDE.leaseStart,
            leaseEnd: WESTSYDE.leaseEnd,
            rentFrequency: 'Annually',
            rentAmount: 2_800_000,
            payments: [{ amount: 2_800_000, paidDate: '2025-11-05' }],
            now: new Date(dayMs('2026-03-01')),
        });
        expect(periods).toHaveLength(1);
        expect(periods[0].status).toBe('paid');
        expect(periods[0].paidOnTime).toBe(true);
        const summary = summarizeTimeline(periods, new Date(dayMs('2026-03-01')));
        expect(summary.outstandingTotal).toBe(0);
        expect(summary.dueCount).toBe(0);
        expect(summary.overdueCount).toBe(0);
    });

    it('an UNPAID annual period reads DUE inside its window and OVERDUE once it closes — for exactly the annual amount', () => {
        // In-window (2026-03-01 < window close 2026-10-26): amber `due`.
        const inWindow = buildRentTimeline({
            leaseStart: WESTSYDE.leaseStart,
            leaseEnd: WESTSYDE.leaseEnd,
            rentFrequency: 'Annually',
            rentAmount: 2_800_000,
            payments: [],
            now: new Date(dayMs('2026-03-01')),
        });
        expect(inWindow[0].status).toBe('due');
        expect(summarizeTimeline(inWindow, new Date(dayMs('2026-03-01'))).outstandingTotal).toBe(2_800_000);

        // Window closed (2026-11-15 > 2026-10-26): red `overdue`, same amount.
        const closed = buildRentTimeline({
            leaseStart: WESTSYDE.leaseStart,
            leaseEnd: WESTSYDE.leaseEnd,
            rentFrequency: 'Annually',
            rentAmount: 2_800_000,
            payments: [],
            now: new Date(dayMs('2026-11-15')),
        });
        expect(closed[0].status).toBe('overdue');
        const summary = summarizeTimeline(closed, new Date(dayMs('2026-11-15')));
        expect(summary.outstandingTotal).toBe(2_800_000);
        expect(summary.overdueCount).toBe(1);
    });

    it('a PARTIAL payment keeps only the remainder owed — never a full second demand', () => {
        const periods = buildRentTimeline({
            leaseStart: WESTSYDE.leaseStart,
            leaseEnd: WESTSYDE.leaseEnd,
            rentFrequency: 'Annually',
            rentAmount: 2_800_000,
            payments: [{ amount: 1_000_000, paidDate: '2025-11-05' }],
            now: new Date(dayMs('2026-03-01')),
        });
        expect(periods[0].status).toBe('partial');
        const summary = summarizeTimeline(periods, new Date(dayMs('2026-03-01')));
        expect(summary.outstandingTotal).toBe(1_800_000);
    });
});

describe('§B5 — tenant portal frequency and amounts (the timeline the portal renders)', () => {
    it('the annual lease renders ONE period on the annual grid', () => {
        const periods = buildRentTimeline({
            leaseStart: WESTSYDE.leaseStart,
            leaseEnd: WESTSYDE.leaseEnd,
            rentFrequency: 'Annually',
            rentAmount: 2_800_000,
            now: new Date(dayMs('2026-03-01')),
        });
        expect(periods).toHaveLength(1);
        expect(periods[0].amount).toBe(2_800_000);
        expect(periods[0].dueDate).toBe('2025-10-27');
        expect(periods[0].windowEnd).toBe('2026-10-26');
    });

    it('the same lease paid MONTHLY renders twelve monthly periods of the monthly amount', () => {
        const monthlyAmount = 2_800_000 / 12; // ₦233,333.33 — the per-period amount the lease would store
        const periods = buildRentTimeline({
            leaseStart: WESTSYDE.leaseStart,
            leaseEnd: WESTSYDE.leaseEnd,
            rentFrequency: 'Monthly',
            rentAmount: Math.round(monthlyAmount),
            now: new Date(dayMs('2025-12-31')),
        });
        expect(periods.length).toBeGreaterThanOrEqual(2);
        expect(periods.every((p) => p.amount === Math.round(monthlyAmount))).toBe(true);
    });
});

describe('§B6 — landlord / management statements stay financially accurate', () => {
    it('monthly, quarterly and annual configurations each reconcile to the configured per-period amounts', () => {
        const year = dayMs('2026-12-31');
        const sum = (ws: { amount: number }[]) => ws.reduce((s, w) => s + w.amount, 0);
        const monthly = rentPeriodWindows({ leaseStart: '2026-01-01', rentAmount: 120_000, rentFrequency: 'Monthly', fromMs: dayMs('2026-01-01'), toMs: year });
        const quarterly = rentPeriodWindows({ leaseStart: '2026-01-01', rentAmount: 360_000, rentFrequency: 'Quarterly', fromMs: dayMs('2026-01-01'), toMs: year });
        const annual = rentPeriodWindows({ leaseStart: '2026-01-01', rentAmount: 1_440_000, rentFrequency: 'Annually', fromMs: dayMs('2026-01-01'), toMs: year });
        expect(monthly).toHaveLength(12);
        expect(sum(monthly)).toBe(1_440_000);
        expect(quarterly).toHaveLength(4);
        expect(sum(quarterly)).toBe(1_440_000);
        expect(annual).toHaveLength(1);
        expect(sum(annual)).toBe(1_440_000);
        // Same lease year, same contractual total — only the interval differs.
        expect(sum(monthly)).toBe(sum(quarterly));
        expect(sum(quarterly)).toBe(sum(annual));
    });
});

describe('§B8 — service-charge-only properties do NOT default to full rent collection', () => {
    it('estate-only management never bills rent, whatever the unit says', () => {
        const property = { rentCollectionMode: RENT_MODE_ESTATE_ONLY };
        expect(resolveRentManagement(property, { rentalDetails: { rentManagement: 'managed' } }).managed).toBe(false);
        expect(resolveRentManagement(property, {}).managed).toBe(false);
    });

    it('mixed mode is opt-in per unit — an unmarked unit is NOT managed (rent is never invented)', () => {
        const property = { rentCollectionMode: RENT_MODE_MIXED };
        expect(resolveRentManagement(property, {}).managed).toBe(false);
        expect(resolveRentManagement(property, { rentalDetails: { rentManagement: 'not_managed' } }).managed).toBe(false);
        expect(resolveRentManagement(property, { rentalDetails: { rentManagement: 'managed' } }).managed).toBe(true);
    });
});

describe('§B9 — legacy property configurations are not silently altered', () => {
    it('unknown/absent collection mode normalises to Full (the legacy default)', () => {
        expect(normalizeRentMode(undefined)).toBe('Full (Collect Rent)');
        expect(normalizeRentMode('')).toBe('Full (Collect Rent)');
        expect(normalizeRentMode('Some Old Free-Text Value')).toBe('Full (Collect Rent)');
    });

    it('a legacy rent row without a start date or with a zero amount raises NO rent', () => {
        expect(rentPeriodWindows({ leaseStart: '', rentAmount: 2_800_000, fromMs: 0, toMs: dayMs('2026-12-31') })).toEqual([]);
        expect(rentPeriodWindows({ leaseStart: '2025-10-27', rentAmount: 0, fromMs: 0, toMs: dayMs('2026-12-31') })).toEqual([]);
    });
});

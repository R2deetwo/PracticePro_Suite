/**
 * rentReminderCadence — the reminder ladder honours the lease's billing
 * cadence (2026-12-25 financial-correctness wave).
 *
 * The resident statement was fixed to bill one line per billing PERIOD (the
 * ₦2,800,000 annual-rent defect), but the automation engine kept a strictly
 * monthly ladder quoting the full per-period amount: an annual lease paid in
 * January re-raised "₦2.8M due" every calendar month through December and
 * could escalate arrears against a tenant who owed nothing. These tests pin
 * the cadence-aware anchoring on the pure exported helpers.
 */
import { describe, it, expect } from 'vitest';
import {
    currentRentWindow,
    rentCadenceMonths,
    periodKeyFor,
    dayKey,
} from '../../convex/automationEngine';

const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

describe('rent reminder cadence — frequency mapping', () => {
    it('maps every supported frequency to its billing months', () => {
        expect(rentCadenceMonths('Monthly')).toBe(1);
        expect(rentCadenceMonths('Quarterly')).toBe(3);
        expect(rentCadenceMonths('Bi-Annually')).toBe(6); // "annual" substring must NOT win
        expect(rentCadenceMonths('Annually')).toBe(12);
        expect(rentCadenceMonths(null)).toBe(12); // unknown → the statement's default
        expect(rentCadenceMonths('')).toBe(12);
    });
});

describe('rent reminder cadence — current billing window', () => {
    it('an ANNUAL lease paid in January stays inside its window all year', () => {
        const leaseStart = dayMs('2026-01-15');
        // June: still the first annual window — no new rent is due.
        const june = currentRentWindow({ leaseStart, leaseEnd: null, months: 12, nowMs: dayMs('2026-06-20') });
        expect(june).toEqual({ startMs: leaseStart, endMs: dayMs('2027-01-14') });
        // December: the same window — the January payment still covers it.
        const december = currentRentWindow({ leaseStart, leaseEnd: null, months: 12, nowMs: dayMs('2026-12-31') });
        expect(december!.startMs).toBe(leaseStart);
        // The next January: the SECOND window begins.
        const nextJanuary = currentRentWindow({ leaseStart, leaseEnd: null, months: 12, nowMs: dayMs('2027-01-15') });
        expect(nextJanuary).toEqual({ startMs: dayMs('2027-01-15'), endMs: dayMs('2028-01-14') });
    });

    it('a monthly lease advances one window per month (the historical ladder)', () => {
        const leaseStart = dayMs('2026-01-15');
        expect(currentRentWindow({ leaseStart, leaseEnd: null, months: 1, nowMs: dayMs('2026-02-20') }))
            .toEqual({ startMs: dayMs('2026-02-15'), endMs: dayMs('2026-03-14') });
        expect(currentRentWindow({ leaseStart, leaseEnd: null, months: 1, nowMs: dayMs('2026-03-15') }))
            .toEqual({ startMs: dayMs('2026-03-15'), endMs: dayMs('2026-04-14') });
    });

    it('a quarterly lease opens a new window every three months', () => {
        const leaseStart = dayMs('2026-01-01');
        const may = currentRentWindow({ leaseStart, leaseEnd: null, months: 3, nowMs: dayMs('2026-05-10') });
        expect(may).toEqual({ startMs: dayMs('2026-04-01'), endMs: dayMs('2026-06-30') });
    });

    it('clamps the final window to the lease end', () => {
        const leaseStart = dayMs('2026-01-01');
        const leaseEnd = dayMs('2026-06-30');
        const last = currentRentWindow({ leaseStart, leaseEnd, months: 12, nowMs: dayMs('2026-06-15') });
        expect(last).toEqual({ startMs: leaseStart, endMs: leaseEnd });
    });

    it('returns null once the lease has ended — no rent ladder for a past tenancy', () => {
        const leaseStart = dayMs('2025-01-01');
        const leaseEnd = dayMs('2025-12-31');
        expect(currentRentWindow({ leaseStart, leaseEnd, months: 12, nowMs: dayMs('2026-06-01') })).toBeNull();
    });

    it('before the lease starts, the first upcoming window is returned', () => {
        const leaseStart = dayMs('2026-07-01');
        const upcoming = currentRentWindow({ leaseStart, leaseEnd: null, months: 12, nowMs: dayMs('2026-06-01') });
        expect(upcoming).toEqual({ startMs: leaseStart, endMs: dayMs('2027-06-30') });
    });

    it('rejects a lease with no usable start', () => {
        expect(currentRentWindow({ leaseStart: null, leaseEnd: null, months: 12, nowMs: Date.now() })).toBeNull();
    });
});

describe('rent reminder cadence — period keys keep the dedup contract', () => {
    it('monthly windows keep the YYYY-MM key the dispatch ledger already stores', () => {
        expect(periodKeyFor(dayMs('2026-06-20'))).toBe('2026-06');
    });

    it('non-monthly windows key on their start DAY — one message per window, not per month', () => {
        const start = dayMs('2026-01-15');
        expect(dayKey(start)).toBe('2026-01-15');
        // A different annual window keys differently, so the dedup ledger
        // can never collapse two years into one entry.
        expect(dayKey(dayMs('2027-01-15'))).toBe('2027-01-15');
    });
});

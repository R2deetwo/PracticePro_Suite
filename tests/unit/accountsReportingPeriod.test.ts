/**
 * Reporting-period contract for the Accounts KPIs (brief §3.3, §7-E).
 *
 * THE DEFECT: legal collections were month-scoped while property collections
 * summed every cleared ledger entry ever. Both sides must use one period.
 */
import { describe, it, expect } from 'vitest';
import { isInCurrentMonth, CURRENT_MONTH_PERIOD_LABEL } from '../../src/utils/reportingPeriod';

const NOW = new Date('2026-12-26T12:00:00.000Z');

describe('isInCurrentMonth', () => {
    it('accepts a date inside the current month', () => {
        expect(isInCurrentMonth('2026-12-01', NOW)).toBe(true);
        expect(isInCurrentMonth('2026-12-31', NOW)).toBe(true);
        expect(isInCurrentMonth(new Date(2026, 11, 15), NOW)).toBe(true);
    });

    it('rejects a date from another month or year', () => {
        expect(isInCurrentMonth('2026-11-30', NOW)).toBe(false);
        expect(isInCurrentMonth('2025-12-15', NOW)).toBe(false);
        expect(isInCurrentMonth('2027-01-01', NOW)).toBe(false);
    });

    it('rejects empty and unparseable values rather than counting them', () => {
        expect(isInCurrentMonth('', NOW)).toBe(false);
        expect(isInCurrentMonth(null, NOW)).toBe(false);
        expect(isInCurrentMonth(undefined, NOW)).toBe(false);
        expect(isInCurrentMonth('not-a-date', NOW)).toBe(false);
    });

    it('accepts a ledger timestamp (number) — the property receipt date', () => {
        const ts = Date.parse('2026-12-10T08:00:00.000Z');
        expect(isInCurrentMonth(ts, NOW)).toBe(true);
        const lastMonth = Date.parse('2026-11-10T08:00:00.000Z');
        expect(isInCurrentMonth(lastMonth, NOW)).toBe(false);
    });

    it('labels the period so the figure is never ambiguous', () => {
        expect(CURRENT_MONTH_PERIOD_LABEL).toBe('Collected this month');
    });
});

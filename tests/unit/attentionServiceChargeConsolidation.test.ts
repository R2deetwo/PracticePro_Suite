/**
 * WAVE 4 ①A (2026-12-26) — Attention Centre service-charge consolidation.
 *
 * The unpaid component rows of ONE service-charge assessment (same unit +
 * resident + billing period — the legacy per-component generator writes
 * Cleaning/Security/Waste as separate rows) must appear in the feed as ONE
 * obligation carrying the component breakdown — never as N fragments, and
 * NEVER merged across units, residents, assessments or periods. A single-row
 * assessment keeps its historical item shape (key, title, detail) so every
 * follow-up target and deep link is unchanged.
 */
import { describe, it, expect } from 'vitest';
import { buildAttentionFeed, type AttentionInput } from '../../src/utils/attentionCentre';

const DAY = 24 * 60 * 60 * 1000;
const TODAY = new Date('2026-01-15T12:00:00Z').getTime();

const charge = (over: Record<string, unknown>) => ({
    serviceChargeStatus: 'UNPAID',
    nextDueDate: TODAY - 10 * DAY,
    isDefaulter: true,
    ...over,
});

const baseInput = (serviceCharges: unknown[]): AttentionInput => ({
    todayDayKey: '2026-01-15',
    userId: 'user-1',
    isFirmWide: true,
    canViewBilling: true,
    hasPropertyFeatures: true,
    serviceCharges: serviceCharges as any,
}) as unknown as AttentionInput;

const itemsOf = (input: AttentionInput) => {
    const feed = buildAttentionFeed(input);
    return feed.items.filter((i) => i.kind === 'service_charge_overdue');
};

describe('service-charge assessment consolidation', () => {
    it('one assessment with several unpaid components appears as ONE item with a breakdown', () => {
        const items = itemsOf(baseInput([
            charge({ _id: 'sc-1', unitId: 'unit-1', category: 'Cleaning', amount: 5000 }),
            charge({ _id: 'sc-2', unitId: 'unit-1', category: 'Security', amount: 8000 }),
            charge({ _id: 'sc-3', unitId: 'unit-1', category: 'Waste', amount: 3000 }),
        ]));
        expect(items).toHaveLength(1);
        const item = items[0];
        expect(item.key).not.toBe('service_charge:sc-1'); // not a fragment
        expect(item.title).toContain('3 components');
        expect(item.breakdown).toHaveLength(3);
        // The breakdown sums EXACTLY to the outstanding total (kobo-exact).
        const sum = item.breakdown!.reduce((s, b) => s + b.amount, 0);
        expect(sum).toBe(16000);
        expect(item.detail).toContain('₦16,000');
    });

    it('never merges across PERIODS — two assessments of the same unit stay two items', () => {
        const items = itemsOf(baseInput([
            charge({ _id: 'sc-1', unitId: 'unit-1', category: 'Cleaning', amount: 5000, billingPeriod: 'December 2025' }),
            charge({ _id: 'sc-2', unitId: 'unit-1', category: 'Security', amount: 8000, billingPeriod: 'December 2025' }),
            charge({ _id: 'sc-3', unitId: 'unit-1', category: 'Cleaning', amount: 5000, billingPeriod: 'January 2026' }),
            charge({ _id: 'sc-4', unitId: 'unit-1', category: 'Security', amount: 8000, billingPeriod: 'January 2026' }),
        ]));
        expect(items).toHaveLength(2);
        for (const item of items) {
            expect(item.breakdown).toHaveLength(2);
            expect(item.breakdown!.reduce((s, b) => s + b.amount, 0)).toBe(13000);
        }
    });

    it('never merges across UNITS — the same period on two units stays two items', () => {
        const items = itemsOf(baseInput([
            charge({ _id: 'sc-1', unitId: 'unit-1', category: 'Cleaning', amount: 5000, billingPeriod: 'January 2026' }),
            charge({ _id: 'sc-2', unitId: 'unit-2', category: 'Cleaning', amount: 5000, billingPeriod: 'January 2026' }),
        ]));
        expect(items).toHaveLength(2);
        expect(items.every((i) => i.breakdown === undefined)).toBe(true); // singles keep the legacy shape
    });

    it('never merges across RESIDENTS — same unit, different tenants stay apart', () => {
        const items = itemsOf(baseInput([
            charge({ _id: 'sc-1', unitId: 'unit-1', tenantId: 'tenant-A', category: 'Cleaning', amount: 5000, billingPeriod: 'January 2026' }),
            charge({ _id: 'sc-2', unitId: 'unit-1', tenantId: 'tenant-B', category: 'Cleaning', amount: 5000, billingPeriod: 'January 2026' }),
        ]));
        expect(items).toHaveLength(2);
    });

    it('a single-row assessment keeps the historical item (key, title, detail, no breakdown)', () => {
        const items = itemsOf(baseInput([
            charge({ _id: 'sc-9', unitId: 'unit-1', category: 'Security', amount: 8000 }),
        ]));
        expect(items).toHaveLength(1);
        const item = items[0];
        expect(item.key).toBe('service_charge:sc-9'); // follow-up target unchanged
        expect(item.title).toBe('Service charge — Security');
        expect(item.detail).toBe('Estate service charge');
        expect(item.breakdown).toBeUndefined();
        expect(item.record?.view).toBe('billing');
    });

    it('rows without billingPeriod group by their due-date period (legacy rows)', () => {
        const items = itemsOf(baseInput([
            charge({ _id: 'sc-1', unitId: 'unit-1', category: 'Cleaning', amount: 5000, nextDueDate: TODAY - 10 * DAY }),
            charge({ _id: 'sc-2', unitId: 'unit-1', category: 'Security', amount: 8000, nextDueDate: TODAY - 10 * DAY }),
            charge({ _id: 'sc-3', unitId: 'unit-1', category: 'Waste', amount: 3000, nextDueDate: TODAY - 40 * DAY }), // a different period
        ]));
        expect(items).toHaveLength(2);
        const pair = items.find((i) => i.breakdown?.length === 2);
        expect(pair).toBeTruthy();
        expect(pair!.breakdown!.reduce((s, b) => s + b.amount, 0)).toBe(13000);
    });

    it('a paid component row never joins the assessment', () => {
        const items = itemsOf(baseInput([
            charge({ _id: 'sc-1', unitId: 'unit-1', category: 'Cleaning', amount: 5000, billingPeriod: 'January 2026' }),
            charge({ _id: 'sc-2', unitId: 'unit-1', category: 'Security', amount: 8000, billingPeriod: 'January 2026', serviceChargeStatus: 'PAID_FULLY' }),
        ]));
        // Only the unpaid row survives — and as a SINGLE-row assessment it
        // keeps the historical shape (no breakdown, legacy key).
        expect(items).toHaveLength(1);
        expect(items[0].key).toBe('service_charge:sc-1');
        expect(items[0].breakdown).toBeUndefined();
        expect(items[0].title).toBe('Service charge — Cleaning');
    });
});

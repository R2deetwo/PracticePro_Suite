/**
 * shortletPricing.test.ts — pure pricing-engine tests (brief §10 list).
 */

import { describe, it, expect } from 'vitest';
import {
  computeQuote,
  resolveNightRate,
  resolveStayRules,
  computeCancellationRefund,
  QuoteValidationError,
  DEFAULT_CANCELLATION_POLICY,
  type PricingRuleLike,
} from '../../convex/shortlet/pricing';
import { enumerateNights, diffNights, isValidDate, addDays, isWeekendNight } from '../../convex/shortlet/nights';

const LISTING = {
  baseNightlyKobo: 8_500_000,
  weekendNightlyKobo: 9_500_000,
  cleaningFeeKobo: 1_000_000,
  extraGuestFeeKobo: 500_000,
  extraGuestThreshold: 2,
  refundableDepositKobo: 5_000_000,
  minStayNights: 1,
  maxGuests: 4,
};

describe('night helpers', () => {
  it('enumerates check-in → night BEFORE checkout', () => {
    expect(enumerateNights('2027-01-10', '2027-01-13')).toEqual(['2027-01-10', '2027-01-11', '2027-01-12']);
    expect(diffNights('2027-01-10', '2027-01-13')).toBe(3);
  });
  it('rejects inverted or same-day ranges', () => {
    expect(() => enumerateNights('2027-01-13', '2027-01-13')).toThrow(/INVALID_STAY/);
    expect(() => enumerateNights('2027-01-14', '2027-01-13')).toThrow(/INVALID_STAY/);
  });
  it('validates dates strictly (no off-by-one drift)', () => {
    expect(isValidDate('2027-02-28')).toBe(true);
    expect(isValidDate('2027-02-29')).toBe(false);
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(isWeekendNight('2027-01-08')).toBe(true); // Friday
    expect(isWeekendNight('2027-01-10')).toBe(false); // Sunday
  });
});

describe('rate resolution', () => {
  it('falls back to the listing base rate with no rules', () => {
    expect(resolveNightRate(LISTING, [], '2027-01-10').rateKobo).toBe(8_500_000);
    expect(resolveNightRate(LISTING, [], '2027-01-08').rateKobo).toBe(9_500_000); // Friday
  });
  it('priority wins over the listing, then specificity breaks ties deterministically', () => {
    const rules: PricingRuleLike[] = [
      { startDate: '2027-01-10', endDate: '2027-01-10', nightlyKobo: 10_000_000, priority: 10, label: 'detty-december' },
      { startDate: '2027-01-10', endDate: '2027-01-12', nightlyKobo: 7_000_000, priority: 20, label: 'jan-promo' },
    ];
    // The higher-priority Jan promo wins even though it is less specific.
    expect(resolveNightRate(LISTING, rules, '2027-01-10').rateKobo).toBe(7_000_000);
    expect(resolveNightRate(LISTING, rules, '2027-01-10').source).toContain('jan-promo');
  });
});

describe('stay rules', () => {
  it('strictest value wins (min stay, closed arrival)', () => {
    const rules: PricingRuleLike[] = [
      { startDate: '2027-12-20', endDate: '2027-12-31', minStayNights: 3, closedToArrival: true, priority: 5, label: 'xmas' },
      { minStayNights: 2, priority: 1, label: 'baseline' },
    ];
    const stay = resolveStayRules(LISTING, rules, '2027-12-24', '2027-12-26', 2);
    expect(stay.minStayNights).toBe(3);
    expect(stay.closedToArrival).toBe(true);
  });
});

describe('quote computation', () => {
  it('computes the full itemised quote and separates the deposit', () => {
    const q = computeQuote(LISTING, [], '2027-01-08', '2027-01-11', 4);
    expect(q.accommodationKobo).toBe(9_500_000 + 9_500_000 + 8_500_000);
    expect(q.extrasKobo).toBe(2 * 3 * 500_000);
    expect(q.cleaningKobo).toBe(1_000_000);
    expect(q.totalKobo).toBe(q.accommodationKobo + q.extrasKobo + q.cleaningKobo);
    expect(q.refundableDepositKobo).toBe(5_000_000);
    expect(q.depositIncludedInTotal).toBe(false);
    expect(q.lines.some((l) => l.kind === 'accommodation')).toBe(true);
    expect(q.lines.some((l) => l.kind === 'extra_guest')).toBe(true);
    expect(q.lines.some((l) => l.kind === 'cleaning')).toBe(true);
  });
  it('applies a weekly discount for a 7+ night stay', () => {
    const rules: PricingRuleLike[] = [{ weeklyDiscountPct: 10, priority: 1, label: 'weekly' }];
    const q = computeQuote(LISTING, rules, '2027-01-01', '2027-01-08', 2); // exactly 7 nights
    const weekAccommodation = 8_500_000 * 5 + 9_500_000 * 2; // Fri 1, Sat 2 weekend nights
    expect(q.discountKobo).toBe(Math.floor((weekAccommodation * 10) / 100));
    expect(q.totalKobo).toBe(q.accommodationKobo - q.discountKobo + q.cleaningKobo);
  });
  it('enforces min/max stay, closed arrival, max guests and guest sanity with stable codes', () => {
    expect(() => computeQuote({ ...LISTING, minStayNights: 3 }, [], '2027-01-10', '2027-01-11', 2))
      .toThrow(QuoteValidationError);
    try {
      computeQuote({ ...LISTING, minStayNights: 3 }, [], '2027-01-10', '2027-01-11', 2);
    } catch (e: any) { expect(e.code).toBe('MIN_STAY'); }
    try {
      computeQuote(LISTING, [], '2027-01-10', '2027-01-12', 6);
      expect.unreachable('MAX_GUESTS should throw');
    } catch (e: any) { expect(e.code).toBe('MAX_GUESTS'); }
    try {
      computeQuote({ ...LISTING }, [{ closedToArrival: true, priority: 1, startDate: '2027-01-10', endDate: '2027-01-12' }], '2027-01-10', '2027-01-12', 2);
      expect.unreachable('CLOSED_ARRIVAL should throw');
    } catch (e: any) { expect(e.code).toBe('CLOSED_ARRIVAL'); }
    expect(() => computeQuote(LISTING, [], '2027-01-10', '2027-01-13', 0)).toThrow(/guest/i);
  });
});

describe('cancellation refund calculation', () => {
  const quote = { accommodationKobo: 10_000_000, checkIn: '2027-06-10' };
  it('full refund inside the free window with night release', () => {
    const r = computeCancellationRefund(quote, DEFAULT_CANCELLATION_POLICY, '2027-06-01');
    expect(r.refundAccommodationKobo).toBe(10_000_000);
    expect(r.releaseNights).toBe(true);
    expect(r.reason).toBe('free_cancellation_window');
  });
  it('late cancellation retains per policy and keeps nights blocked', () => {
    const r = computeCancellationRefund(quote, { freeCancellationDays: 2, lateCancellationRetainedPct: 50, nonRefundable: false }, '2027-06-09');
    expect(r.refundAccommodationKobo).toBe(5_000_000);
    expect(r.retainAccommodationKobo).toBe(5_000_000);
    expect(r.releaseNights).toBe(false);
  });
  it('non-refundable rates retain everything; operator override releases nights', () => {
    const policy = { freeCancellationDays: 2, lateCancellationRetainedPct: 100, nonRefundable: true };
    const r = computeCancellationRefund(quote, policy, '2027-06-01');
    expect(r.refundAccommodationKobo).toBe(0);
    expect(r.releaseNights).toBe(false);
    const overridden = computeCancellationRefund(quote, policy, '2027-06-01', { operatorReleaseOverride: true });
    expect(overridden.releaseNights).toBe(true);
  });
});

describe('deposit and rounding integrity', () => {
  it('kobo arithmetic stays integral for awkward rates', () => {
    const listing = { ...LISTING, baseNightlyKobo: 33_333, cleaningFeeKobo: 7, extraGuestFeeKobo: 1, extraGuestThreshold: 1 };
    const q = computeQuote(listing, [], '2027-01-10', '2027-01-14', 3);
    expect(Number.isInteger(q.accommodationKobo)).toBe(true);
    expect(Number.isInteger(q.totalKobo)).toBe(true);
    expect(q.totalKobo).toBe(q.accommodationKobo + q.extrasKobo + q.cleaningKobo);
  });
});

/**
 * shortletTiers.test.ts — catalogue integrity + fail-closed pricing gate
 * (ADR-0008 D5/D6; brief §8). Mirrors sentryPhase3Tiers.test.ts style.
 */

import { describe, it, expect } from 'vitest';
import {
  SHORTLET_TIERS,
  SHORTLET_PLAN_NAMES,
  isShortletPlanName,
  shortletPricingApproved,
  resolveShortletExpectedKobo,
  shortletCapacityFor,
} from '../../convex/shortletTiers';
import { resolveExpectedPlanKobo } from '../../convex/planCatalog';

describe('Shortlet plan catalogue', () => {
  it('exposes exactly the four tiers of the discovery report', () => {
    expect(SHORTLET_PLAN_NAMES.sort()).toEqual(['Enterprise', 'Growth', 'Portfolio', 'Starter']);
    expect(isShortletPlanName('Starter')).toBe(true);
    expect(isShortletPlanName('Komplete')).toBe(false);
  });

  it('matches the discovery report’s INDICATIVE figures (PP-DS-2026-012 §9.3)', () => {
    expect(SHORTLET_TIERS.Starter.monthlyNgn).toBe(45000);
    expect(SHORTLET_TIERS.Starter.annualNgn).toBe(450000);
    expect(SHORTLET_TIERS.Growth.monthlyNgn).toBe(95000);
    expect(SHORTLET_TIERS.Growth.annualNgn).toBe(950000);
    expect(SHORTLET_TIERS.Portfolio.monthlyNgn).toBe(190000);
    expect(SHORTLET_TIERS.Portfolio.annualNgn).toBe(1900000);
    expect(SHORTLET_TIERS.Enterprise.monthlyNgn).toBeNull();
    expect(SHORTLET_TIERS.Starter.units).toBe(5);
    expect(SHORTLET_TIERS.Growth.units).toBe(20);
    expect(SHORTLET_TIERS.Portfolio.units).toBe(60);
  });

  it('pricing is UNPUBLISHED and fail-closed while unapproved', () => {
    for (const tier of Object.values(SHORTLET_TIERS)) {
      expect(tier.published).toBe(false);
    }
    // In this test environment SHORTLET_PRICING_APPROVED is unset → null.
    expect(shortletPricingApproved()).toBe(false);
    expect(resolveShortletExpectedKobo('Starter', 'monthly')).toBeNull();
    expect(resolveShortletExpectedKobo('Starter', 'annual')).toBeNull();
    expect(resolveShortletExpectedKobo('Unknown', 'monthly')).toBeNull();
  });

  it('planCatalog rejects Shortlet card payment while pricing is unapproved (fail-closed)', () => {
    expect(resolveExpectedPlanKobo('shortlet', 'Starter', 'annual')).toBeNull();
    expect(resolveExpectedPlanKobo('shortlet', 'Growth', 'monthly')).toBeNull();
    // Unknown plan → null too (never "any amount is fine").
    expect(resolveExpectedPlanKobo('shortlet', 'Nonsense', 'annual')).toBeNull();
  });

  it('internal dogfood capacity is generous but bounded; unapproved pricing never blocks engineering', () => {
    const cap = shortletCapacityFor('Core');
    expect(cap.listings).toBeGreaterThan(0);
    expect(cap.staffSeats).toBeGreaterThan(0);
  });
});

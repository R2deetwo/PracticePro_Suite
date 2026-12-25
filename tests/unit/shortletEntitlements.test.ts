/**
 * shortletEntitlements.test.ts — product vocabulary + entitlement keys
 * (ADR-0008 D1/D6). Extends the existing entitlements suite (which already
 * pins the sentry precedent) with the shortlet product.
 */

import { describe, it, expect } from 'vitest';
import { normalizeProduct, computeEntitlements, isPropertyCapableProduct } from '../../src/utils/entitlements';
import { normalizeServerProduct } from '../../convex/tierLimits';
import { normalizeSignupProduct, isInternalProduct, PRODUCT_DISPLAY_NAMES } from '../../src/utils/signupProduct';
import { SubscriptionPlan } from '../../src/types';

const baseInput = {
  plan: SubscriptionPlan.Core,
  billingPlan: SubscriptionPlan.Core,
  product: 'shortlet' as any,
};

describe('shortlet product normalisation (end-to-end vocabulary)', () => {
  it('frontend entitlements normalisation resolves shortlet to ITSELF', () => {
    expect(normalizeProduct('shortlet')).toBe('shortlet');
    expect(normalizeProduct('Shortlet')).toBe('shortlet');
    // WP2/F-003 (2026-12-25): the hydration default is FAIL-CLOSED — an
    // absent or unknown product resolves to NULL (never to unified); only
    // REAL shortlet values resolve to shortlet.
    expect(normalizeProduct(undefined)).toBeNull();
    expect(normalizeProduct('nonsense')).toBeNull();
    expect(normalizeProduct('shortlet')).toBe('shortlet');
  });
  it('server-side normalisation resolves shortlet', () => {
    expect(normalizeServerProduct('shortlet')).toBe('shortlet');
  });
  it('signup vocabulary accepts shortlet internally (public chooser stays hidden)', () => {
    expect(normalizeSignupProduct('shortlet')).toBe('shortlet');
    expect(isInternalProduct('shortlet')).toBe(true);
    expect(PRODUCT_DISPLAY_NAMES.shortlet).toBe('Atrium Shortlet');
  });
  it('shortlet is NOT property-capable and never inherits Atrium Estate surfaces', () => {
    expect(isPropertyCapableProduct('shortlet')).toBe(false);
  });
});

describe('shortlet entitlement keys', () => {
  it('a shortlet firm gets the complete core loop keys (dogfood, pricing unapproved)', () => {
    const e = computeEntitlements(baseInput);
    expect(e.product).toBe('shortlet');
    expect(e.canUseShortlet).toBe(true);
    expect(e.canUseShortletOwnerStatements).toBe(true);
    expect(e.canUseShortletBookingWidget).toBe(true);
    expect(e.canUseShortletGuestPortal).toBe(true);
    // And it must NOT inherit Atrium surfaces.
    expect(e.canUseTenantPortal).toBe(false);
    expect(e.canUseEstateCommunity).toBe(false);
    expect(e.isPropertyFirm).toBe(false);
  });
  it('an atrium firm does NOT get shortlet keys (no leakage into Estate)', () => {
    const e = computeEntitlements({ ...baseInput, product: 'atrium' as any });
    expect(e.canUseShortlet).toBe(false);
    expect(e.canUseShortletOwnerStatements).toBe(false);
  });
});

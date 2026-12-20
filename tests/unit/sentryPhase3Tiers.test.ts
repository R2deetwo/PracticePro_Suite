/**
 * sentryPhase3Tiers.test.ts — SENTRY STANDALONE PRODUCTISATION PHASE 3
 * ═══════════════════════════════════════════════════════════════════════
 *
 * S-ARCH-2 — the ONE server-authoritative plan catalogue (convex/sentryTiers.ts)
 * with the founder-ruled figures (S-DEC-2): Starter ₦19,500 · Growth ₦39,500 ·
 * Pro ₦79,500 · Enterprise custom. NOTHING is published: the catalogue is
 * internal truth only (backend enforcement + the admin usage query) — this
 * file pins the publication rule on every public Sentry surface.
 *
 * S-ARCH-4 completion — the Phase 2 capacity codes (ESTATES / GATES /
 * STAFF_ACCOUNTS / UNITS) now resolve from the catalogue's tier dimensions
 * instead of the interim defaults, through tierLimits.SENTRY_LIMITS +
 * capacity.sentryCapacityFor (plan-blob aware).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SENTRY_TIERS,
  SENTRY_PLAN_NAMES,
  SENTRY_PURCHASABLE_PLAN_NAMES,
  sentryTierForPlan,
  expectedSentryPlanAmount,
  isSentryPlanName,
  sentryPlanStateOf,
  sentryPlanIsActive,
  sentryActivePlanName,
  sentryTierRank,
  SENTRY_PLAN_PERIOD_DAYS,
  SENTRY_PLAN_GRACE_MS,
  SENTRY_PLAN_RENEWAL_WINDOW_MS,
} from '../../convex/sentryTiers';
import {
  SENTRY_LIMITS,
  sentryCapacityForPlan,
  isKnownPlanForProduct,
  CORE_PLAN_NAMES,
} from '../../convex/tierLimits';
import { sentryCapacityFor } from '../../convex/capacity';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();

// ═══ S-ARCH-2 — the catalogue itself ═══════════════════════════════════════

describe('S-ARCH-2 — the SENTRY_TIERS catalogue (founder-ruled figures)', () => {
  it('carries exactly the four tiers with the founder-approved prices', () => {
    expect(SENTRY_PLAN_NAMES).toEqual(['Starter', 'Growth', 'Pro', 'Enterprise']);
    expect(SENTRY_TIERS.starter.priceNgn).toBe(19500);
    expect(SENTRY_TIERS.growth.priceNgn).toBe(39500);
    expect(SENTRY_TIERS.pro.priceNgn).toBe(79500);
    expect(SENTRY_TIERS.enterprise.priceNgn).toBeNull(); // custom
    for (const tier of Object.values(SENTRY_TIERS)) {
      expect(tier.billingInterval).toBe('monthly'); // annual defers to S-DEC-5
    }
  });

  it('Enterprise is never self-serve purchasable; the other three are', () => {
    expect(SENTRY_PURCHASABLE_PLAN_NAMES).toEqual(['Starter', 'Growth', 'Pro']);
    expect(SENTRY_TIERS.enterprise.purchasable).toBe(false);
    expect(expectedSentryPlanAmount('Enterprise')).toBeNull();
    expect(expectedSentryPlanAmount('Starter')).toBe(19500);
    expect(expectedSentryPlanAmount('Growth')).toBe(39500);
    expect(expectedSentryPlanAmount('Pro')).toBe(79500);
    expect(expectedSentryPlanAmount('Ultra')).toBeNull();
  });

  it('every tier carries the full founder-ruled dimension set', () => {
    for (const tier of Object.values(SENTRY_TIERS)) {
      for (const key of ['estates', 'gates', 'adminAccounts', 'securityPersonnelAccounts', 'units', 'retentionDays'] as const) {
        expect(tier.dimensions[key] === null || Number.isFinite(tier.dimensions[key])).toBe(true);
        if (tier.dimensions[key] !== null) expect(tier.dimensions[key] as number).toBeGreaterThan(0);
      }
      expect(['included', 'single']).toContain(tier.dimensions.reusablePasses);
      expect(Object.keys(tier.flags).sort()).toEqual(['walkIns', 'webhooks']);
    }
  });

  it('the differentiation axis is CAPACITY (never weaker than the ₦7,500 add-on on units)', () => {
    // The one figure the product has ever published — "up to 50 units" —
    // stays the FLOOR for any plan: a standalone plan must never be weaker
    // than the add-on it replaces.
    const units = (t: keyof typeof SENTRY_TIERS): number => SENTRY_TIERS[t].dimensions.units as number;
    expect(units('starter')).toBe(50);
    expect(units('growth')).toBeGreaterThan(units('starter'));
    expect(units('pro')).toBeGreaterThan(units('growth'));
    // Team size scales: Starter 2+3 seats, Growth 5+10, Pro 10+25, Enterprise unlimited.
    const seats = (t: keyof typeof SENTRY_TIERS): number =>
      ((SENTRY_TIERS[t].dimensions.adminAccounts as number) +
       (SENTRY_TIERS[t].dimensions.securityPersonnelAccounts as number));
    expect(seats('starter')).toBe(5);
    expect(seats('growth')).toBe(15);
    expect(seats('pro')).toBe(35);
    expect(SENTRY_TIERS.enterprise.dimensions.adminAccounts).toBeNull();
    // Retention never exceeds the platform clamp (180).
    for (const tier of Object.values(SENTRY_TIERS)) {
      if (tier.dimensions.retentionDays !== null) {
        expect(tier.dimensions.retentionDays).toBeLessThanOrEqual(180);
      }
    }
    // Starter gates webhooks off; Growth/Pro/Enterprise carry integrations.
    expect(SENTRY_TIERS.starter.flags.webhooks).toBe(false);
    expect(SENTRY_TIERS.growth.flags.webhooks).toBe(true);
    expect(SENTRY_TIERS.pro.flags.webhooks).toBe(true);
  });

  it('the catalogue is dependency-free and self-contained (one-way wiring)', () => {
    const src = read('convex/sentryTiers.ts');
    // sentryTiers must NOT import tierLimits/capacity (tierLimits imports it).
    expect(src).not.toMatch(/from\s+["']\.\/tierLimits["']/);
    expect(src).not.toMatch(/from\s+["']\.\/capacity["']/);
    // the price home is singular: tierLimits derives, never re-declares
    const tl = read('convex/tierLimits.ts');
    expect(tl).toMatch(/from ["']\.\/sentryTiers["']/);
    expect(tl).not.toMatch(/SENTRY_LIMITS\s*=\s*\{[^}]*Starter\s*:\s*\{/); // not hand-declared
  });

  it('the lifecycle constants mirror the existing machinery', () => {
    expect(SENTRY_PLAN_PERIOD_DAYS).toBe(30);
    expect(SENTRY_PLAN_GRACE_MS).toBe(14 * DAY);   // = dunning GRACE_PERIOD_DAYS
    expect(SENTRY_PLAN_RENEWAL_WINDOW_MS).toBe(7 * DAY);
  });

  it('tier helpers resolve exactly and rank for upgrade/downgrade direction', () => {
    expect(sentryTierForPlan('Starter')?.id).toBe('starter');
    expect(sentryTierForPlan(' starter ')).toBeNull(); // exact vocabulary only
    expect(isSentryPlanName('Growth')).toBe(true);
    expect(isSentryPlanName('Core')).toBe(false);
    expect(sentryTierRank('Starter')).toBeLessThan(sentryTierRank('Growth'));
    expect(sentryTierRank('Growth')).toBeLessThan(sentryTierRank('Pro'));
    expect(sentryTierRank('Pro')).toBeLessThan(sentryTierRank('Enterprise'));
    expect(sentryTierRank('Core')).toBe(-1);
  });

  it('the pure plan-state resolver: blob + subscription fallback, never cross-product', () => {
    const DAYV = 24 * 60 * 60 * 1000;
    const blobActive = { sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - 10 * DAYV, periodEndsAt: NOW + 20 * DAYV } };
    // blob-active sentry firm
    const sentryFirm = { product: 'sentry', subscriptionPlan: 'Starter', subscriptionAddons: blobActive };
    expect(sentryPlanStateOf(sentryFirm).activePlan).toBe('Starter');
    expect(sentryPlanIsActive(sentryFirm)).toBe(true);
    // subscription fallback: product sentry + tier-name plan WITHOUT a blob
    const subscriptionOnly = { product: 'sentry', subscriptionPlan: 'Growth', subscriptionAddons: {} };
    expect(sentryPlanStateOf(subscriptionOnly).activePlan).toBe('Growth');
    // CROSS-PRODUCT GUARD: an Atrium firm on the Atrium 'Growth' plan is NOT
    // a standalone plan holder — the plan arm must never fire for it.
    const atriumGrowth = { product: 'atrium', subscriptionPlan: 'Growth', subscriptionAddons: {} };
    expect(sentryPlanStateOf(atriumGrowth).activePlan).toBeNull();
    expect(sentryPlanIsActive(atriumGrowth)).toBe(false);
    // an expired blob blocks a stale subscription row
    const expiredBlob = {
      product: 'sentry', subscriptionPlan: 'Starter',
      subscriptionAddons: { sentryPlan: { plan: 'Starter', status: 'expired', startedAt: NOW - 60 * DAYV, periodEndsAt: NOW - 40 * DAYV } },
    };
    expect(sentryPlanIsActive(expiredBlob)).toBe(false);
    expect(sentryActivePlanName(expiredBlob)).toBeNull();
    // permanent (founder) row: no periodEndsAt
    const permanent = { product: 'sentry', subscriptionPlan: 'Enterprise', subscriptionAddons: { sentryPlan: { plan: 'Enterprise', status: 'active', startedAt: NOW } } };
    expect(sentryPlanStateOf(permanent).permanent).toBe(true);
    expect(sentryPlanStateOf(permanent).lapsed).toBe(false);
  });
});

// ═══ S-ARCH-4 — the capacity wiring ════════════════════════════════════════

describe('S-ARCH-4 completion — the capacity codes resolve from the tier dimensions', () => {
  it('SENTRY_LIMITS carries a row per tier derived from the catalogue', () => {
    for (const tier of Object.values(SENTRY_TIERS)) {
      const cap = SENTRY_LIMITS[tier.name];
      expect(cap, `${tier.name} row`).toBeTruthy();
      expect(cap.estates).toBe(tier.dimensions.estates);
      expect(cap.gates).toBe(tier.dimensions.gates);
      expect(cap.units).toBe(tier.dimensions.units);
      // staffAccounts = adminAccounts + securityPersonnelAccounts (the SUM —
      // both seat pools live in `users` as non-portal accounts; audit §2 row 4)
      expect(cap.staffAccounts).toBe(
        tier.dimensions.adminAccounts === null || tier.dimensions.securityPersonnelAccounts === null
          ? null
          : tier.dimensions.adminAccounts + tier.dimensions.securityPersonnelAccounts,
      );
    }
    // the Phase 2 interim defaults remain the Core/unassigned capacity
    expect(SENTRY_LIMITS.default).toEqual({ estates: 3, gates: 4, staffAccounts: 10, units: 50 });
  });

  it('sentryCapacityForPlan resolves tiers by name and falls back to the default — never "unlimited"', () => {
    expect(sentryCapacityForPlan('Starter')).toBe(SENTRY_LIMITS.Starter);
    expect(sentryCapacityForPlan('Growth')).toBe(SENTRY_LIMITS.Growth);
    expect(sentryCapacityForPlan('Pro')).toBe(SENTRY_LIMITS.Pro);
    expect(sentryCapacityForPlan('Enterprise')).toBe(SENTRY_LIMITS.Enterprise);
    expect(sentryCapacityForPlan('Core')).toBe(SENTRY_LIMITS.default);
    expect(sentryCapacityForPlan('Something-New')).toBe(SENTRY_LIMITS.default);
    expect(sentryCapacityForPlan('')).toBe(SENTRY_LIMITS.default);
    expect(sentryCapacityForPlan(null)).toBe(SENTRY_LIMITS.default);
  });

  it('sentryCapacityFor resolves the active plan blob FIRST (converted Atrium workspaces), then the subscription fallback', () => {
    const blobFirm = {
      product: 'atrium', subscriptionPlan: 'Core',
      subscriptionAddons: { sentryPlan: { plan: 'Growth', status: 'active', startedAt: NOW - DAY, periodEndsAt: NOW + 20 * DAY } },
    };
    // An Atrium workspace that bought the standalone plan (the §13.4
    // migration) resolves the TIER capacity through the blob.
    expect(sentryCapacityFor(blobFirm)).toBe(SENTRY_LIMITS.Growth);
    // a product-'sentry' firm without a blob falls back to its subscriptionPlan
    const subscriptionOnly = { product: 'sentry', subscriptionPlan: 'Pro', subscriptionAddons: {} };
    expect(sentryCapacityFor(subscriptionOnly)).toBe(SENTRY_LIMITS.Pro);
    // Core standalone organisation → the Phase 2 interim defaults
    expect(sentryCapacityFor({ product: 'sentry', subscriptionPlan: 'Core', subscriptionAddons: {} })).toBe(SENTRY_LIMITS.default);
    // plain Atrium firm without a plan → null (never reads the Sentry table)
    expect(sentryCapacityFor({ product: 'atrium', subscriptionPlan: 'Growth', subscriptionAddons: {} })).toBeNull();
    expect(sentryCapacityFor(null)).toBeNull();
  });

  it('the allow-list vocabulary: Sentry tiers for sentry product, stored plan ids otherwise', () => {
    expect(CORE_PLAN_NAMES).toEqual(['Core', 'Growth', 'Pro', 'Enterprise', 'Komplete']);
    expect(isKnownPlanForProduct('sentry', 'Starter')).toBe(true);
    expect(isKnownPlanForProduct('sentry', 'Growth')).toBe(true);
    expect(isKnownPlanForProduct('sentry', 'Enterprise')).toBe(true);
    // 'Starter' is a SENTRY plan name ONLY — Atrium/Vega store 'Core'
    expect(isKnownPlanForProduct('atrium', 'Starter')).toBe(false);
    expect(isKnownPlanForProduct('legal', 'Starter')).toBe(false);
    expect(isKnownPlanForProduct('atrium', 'Growth')).toBe(true);
    expect(isKnownPlanForProduct('atrium', 'Komplete')).toBe(true);
    // invented plan strings never activate
    expect(isKnownPlanForProduct('atrium', 'Ultra')).toBe(false);
    expect(isKnownPlanForProduct('sentry', 'Ultra')).toBe(false);
    expect(isKnownPlanForProduct('sentry', '')).toBe(false);
  });
});

// ═══ THE PUBLICATION RULE (Phase 4, S-DEC-9) — the catalogue is published,
// ══════════════════════════════════════════════════════════════════════════
// ─── and it is the ONLY source of those figures ═══════════════════════════

describe('S-DEC-2 publication rule (Phase 4) — published from the catalogue only', () => {
  const priceStrings = ['19,500', '39,500', '79,500', '₦19,500', '₦39,500', '₦79,500'];

  it('the self-serve tiers are published; Enterprise (custom) is not', () => {
    for (const tier of Object.values(SENTRY_TIERS)) {
      expect(tier.published).toBe(tier.purchasable);
    }
    expect(SENTRY_TIERS.starter.published).toBe(true);
    expect(SENTRY_TIERS.growth.published).toBe(true);
    expect(SENTRY_TIERS.pro.published).toBe(true);
    expect(SENTRY_TIERS.enterprise.published).toBe(false);
    // The usage payload carries the catalogue flag rather than a hardcoded false.
    const usageModule = read('convex/sentryPlanBilling.ts');
    expect(usageModule).toContain('published: tier ? tier.published : false');
  });

  /** Source with comments removed — assertions target real copy, not prose. */
  const stripComments = (src: string) =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  it('the public Sentry surfaces publish EXACTLY the catalogue prices — no annual figure', () => {
    // The React surfaces must READ the catalogue through the one funnel.
    for (const p of ['src/sites/sentry/index.tsx', 'src/sites/sentry/SentryLanding.tsx']) {
      expect(read(p), `${p} must read prices from the catalogue`).toMatch(/constants\/sentryPlans/);
    }
    // No surface — including the static HTML shell — may carry a price literal.
    for (const p of ['src/sites/sentry/index.tsx', 'src/sites/sentry/SentryLanding.tsx', 'visitormanagement.html']) {
      let raw = '';
      try { raw = read(p); } catch { continue; }
      const src = stripComments(raw);
      for (const price of ['19,500', '39,500', '79,500']) {
        // A surface may show the catalogue price only via the catalogue import;
        // a literal copy of the figure is forbidden (single home for a price).
        expect(src, `${p} must not hardcode ${price}`).not.toContain(price);
      }
      // S-DEC-5: Sentry is monthly-only — no annual price, no annual discount.
      expect(src, `${p} must not quote an annual Sentry price`).not.toMatch(/\/\s*year|\/yr\b|per year|annual price/i);
      // No tier may be advertised as a bundled bundle name.
      for (const tier of ['Sentry Starter', 'Sentry Growth', 'Sentry Pro']) {
        expect(src, `${p} must not advertise "${tier}"`).not.toContain(tier);
      }
    }
  });

  it('the Atrium add-on surfaces never sell the standalone tiers', () => {
    for (const p of [
      'src/components/settings/SubscriptionSettings.tsx',
      'src/components/SecurityAccessView.tsx',
    ]) {
      const src = read(p);
      for (const price of priceStrings) {
        expect(src, `${p} must not repeat the plan price ${price}`).not.toContain(price);
      }
    }
  });

  it('every Sentry price surface goes through src/constants/sentryPlans (one funnel)', () => {
    for (const p of [
      'src/sites/sentry/SentryLanding.tsx',
      'src/sites/sentry/index.tsx',
      'src/components/sentry/SentryPlansPanel.tsx',
    ]) {
      expect(read(p)).toMatch(/constants\/sentryPlans/);
    }
    // The funnel itself must not declare a price of its own.
    const funnel = read('src/constants/sentryPlans.ts');
    for (const price of priceStrings) {
      expect(funnel).not.toContain(price);
    }
    expect(funnel).not.toContain('7,500'); // the add-on price lives in addonCatalog
  });

  it('the read-only usage panel still reads the usage query, never the raw catalogue', () => {
    const adminPanel = read('src/components/sentry/SentryPlanUsagePanel.tsx');
    expect(adminPanel).toMatch(/api\.sentryPlanBilling\.getSentryPlanUsage/);
    expect(adminPanel).not.toMatch(/from ["'].*convex\/sentryTiers/);
  });
});

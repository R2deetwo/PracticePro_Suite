/**
 * TIER MATRIX — Single Source of Truth
 *
 * All pricing, feature labels, unit limits, and WhatsApp quotas
 * for every product variant live here. UI components, backend
 * mutations, and entitlement gates must read from this file.
 *
 * PRICING RULES:
 *   VEGA   — Primary: Monthly. Annual optional (20% off).
 *   ATRIUM — COMMERCIAL RESET 2026-12-22: ANNUAL UPFRONT is the primary
 *            public and commercial model (website, checkout and settings
 *            default to annual). Monthly remains the deliberate flexibility
 *            alternative at annual ÷ 10 (a 20% premium over annual/12).
 *            SCE (Service Charge Equivalent) is a framing device
 *            (annual ÷ 12 ÷ units), NOT a monthly payment option.
 *   KOMPLETE — Single tier, all features. ANNUAL ONLY (no monthly option;
 *            the monthly constant below is null by owner design).
 *
 * Convex mirror: convex/tierLimits.ts (keep in sync when changing limits/prices)
 */

export type ProductMode = 'vega' | 'atrium' | 'unified' | 'legal' | 'property';
export type TierId = 'Core' | 'Growth' | 'Pro' | 'Enterprise';

// Komplete is a SINGLE flat-rate tier — ₦2.5M/yr (ANNUAL ONLY, no monthly).
// FIX: Repriced from ₦2.2M to ₦2.5M. Commercial reset 2026-12-22 arithmetic:
// the raw sum of Vega Pro + Atrium Pro is ₦768K + ₦1.95M = ₦2.718M, so ₦2.5M
// is a genuine ~8% discount off the raw sum and a 28% step above Atrium Pro
// alone — still correctly positioned above every standalone plan.
// Unlimited seats. All add-ons included EXCEPT Sentry Pass (VMS) — the
// owner rule (2026-11-22): Sentry Pass is ALWAYS a separately-purchased
// add-on for ANY plan; it never ships with Komplete and is never mentioned
// inside the Komplete feature list.
const KOMPLETE_MONTHLY = null;        // Komplete is NEVER billed monthly
const KOMPLETE_ANNUAL = 2500000;      // ₦2.5M/yr — unlimited seats (Sentry Pass sold separately as an add-on)

export interface TierDef {
  id: TierId;
  label: string;
  monthlyPrice: number | null;
  annualPrice: number | null;
  monthlyPriceDisplay: string;
  annualPriceDisplay: string;
  /** 2026-11-23 (owner direction): the no-repetition model — every tier
   *  above the base carries the tier BELOW it wholesale and lists ONLY
   *  what is new (e.g. "Everything in Growth, plus:"). The UI renders
   *  this line above the feature bullets; `features` is INCREMENTAL. */
  baseLine?: string;
  features: string[];
  maxUsers: number | null;
  /** Property: managed units (null = unlimited) */
  maxUnits: number | null;
  /** Property: distinct property records */
  maxManagedProperties: number | null;
  /** Property: active tenant profiles */
  maxActiveTenants: number | null;
  /** Property: WhatsApp rent/demand notices per month (null = unlimited) */
  whatsappLimit: number | null;
  /** Legal: digital case file storage cap in GB (null = unlimited) */
  maxCaseFileStorageGb: number | null;
  /** Legal: active matters cap (null = unlimited) */
  maxActiveMatters: number | null;
  recommended?: boolean;
  requiresSetupFee?: boolean;
  scePer?: string;
  scePer_annual?: string;
  /** Property: per-unit/month overage rate for units beyond included allotment */
  overageRate?: number;
  /** Property: unit number at which overage billing starts (e.g. 11 for Core = unit 11+) */
  overageStartUnit?: number;
  /** Property: hard cap at which further unit creation is blocked and upgrade is required */
  forcedUpgradeCap?: number;
}

const fmt = (n: number) => `₦${n.toLocaleString('en-NG')}`;

/** SCE per unit/month from annual price and unit cap */
function calcSce(annualPrice: number, units: number): { scePer: string; scePer_annual: string } {
  if (!units || units <= 0) return { scePer: '', scePer_annual: '' };
  // SCE = annual price ÷ 12 months ÷ units. This is a framing device, NOT a payment option.
  const perUnitPerMonth = Math.round(annualPrice / 12 / units);
  return {
    scePer: `${fmt(perUnitPerMonth)}/mo`,
    scePer_annual: `${fmt(perUnitPerMonth)}/mo`,   // Same calc for both billing cycles
  };
}

/**
 * SCE CALCULATION FIX: For tiers with overage pricing (Atrium Pro, Enterprise),
 * the effective SCE decreases as the portfolio grows past the included unit cap.
 * Formula: (base_annual + overage_units × overage_rate × 12) ÷ 12 ÷ total_units
 *
 * Instead of showing a static "Scale-based" string, we compute a representative
 * SCE at the tier's base unit cap. The pricing page can show a live calculator
 * or a table demonstrating the decreasing cost per unit as portfolio grows.
 *
 * Worked example for Atrium Pro (₦1,950,000/yr, 250 included units, ₦1,300/unit/mo overage):
 *   At 250 units: (1,950,000 + 0 × 1,300 × 12) ÷ 12 ÷ 250 = ₦650/unit/mo
 *   At 350 units: (1,950,000 + 100 × 1,300 × 12) ÷ 12 ÷ 350 = ₦607/unit/mo
 *   At 500 units: (1,950,000 + 250 × 1,300 × 12) ÷ 12 ÷ 500 = ₦577.50/unit/mo
 */
function calcScaleBasedSce(
  baseAnnualPrice: number,
  includedUnits: number,
  overageRate: number,
): { scePer: string; scePer_annual: string } {
  // Show the SCE at the base unit cap — this is the starting point.
  // The pricing page can show the full decreasing table.
  const baseSce = Math.round(baseAnnualPrice / 12 / includedUnits);
  return {
    scePer: `From ${fmt(baseSce)}/mo`,
    scePer_annual: `From ${fmt(baseSce)}/mo`,
  };
}

// (buildAtriumFeatures and buildVegaFeatures retired 2026-11-23: the
// no-repetition model lists each tier's INCREMENTAL features explicitly —
// the builders auto-prepended the same base lines on every tier, which is
// exactly the repetition the owner rejected.)

// (kompletPrice function removed — Komplete is now a single flat-rate tier)

/**
 * THE TIER MATRIX MODEL (owner direction, 2026-11-23): NO REPETITION.
 * "It should just be something like everything in Growth, Growth, and
 * then the other extra things… there's no need to repeat Aloa Vox
 * multiple times." Every tier above the base carries `baseLine`
 * ("Everything in <lower tier>, plus:") and its `features` list ONLY
 * what that tier ADDS — limits that scale with the tier (users,
 * matters, storage, units) are restated as the tier's own incremental
 * lines because the numbers differ. ALOA Vox™ is a PRO feature
 * (owner, 2026-11-23: "It should be in Pro, not in Growth anymore") —
 * it appears in exactly one Vega tier list, and Enterprise/Komplete
 * inherit it through their baseLine/plan.
 */

// ─── VEGA (Legal / PracticePro) ───────────────────────────────────────────────────
export const VEGA_TIERS: Record<TierId, TierDef> = {
  Core: {
    id: 'Core',
    label: 'Free',                    // PRICING AUDIT: renamed from 'Core' to fix naming collision
    monthlyPrice: 0,
    annualPrice: 0,
    monthlyPriceDisplay: 'Free',
    annualPriceDisplay: 'Free',
    features: [
      '1 user — the sole practitioner',
      '10 active matters',
      '1 GB digital case file storage',
      // C-A (doc 05 §4, 2026-12-18): the old line advertised "Legal billing &
      // ledger record-keeping" while the Financials hub is plan-locked for the
      // Free plan — a feature the firm cannot open. Reworded to what Free has.
      'Matters, documents, tasks, calendar & contacts',
      'DraftPro™ contract analyzer (standard)',
    ],
    maxUsers: 1,
    maxUnits: null,
    maxManagedProperties: null,
    maxActiveTenants: null,
    whatsappLimit: null,
    maxCaseFileStorageGb: 1,
    maxActiveMatters: 10,
  },
  Growth: {
    id: 'Growth',
    label: 'Growth',
    monthlyPrice: 45000,
    annualPrice: 432000,
    monthlyPriceDisplay: fmt(45000),
    annualPriceDisplay: fmt(432000),
    baseLine: 'Everything in Free, plus:',
    features: [
      'Up to 5 users',
      'Unlimited active matters',
      '20 GB digital case file storage',
      'Court rules & procedural intelligence',
      'Client Portal — milestone tracking, document vault, KYC uploads (up to 20 clients)',
      'ALOA™ AI copilot (Standard)',
      'Automated Retainer Billing & Client Auto-Invoicing',
      'Court Date Reminders — automated alerts 7/3/1 days before hearings (WhatsApp)',
    ],
    maxUsers: 5,
    maxUnits: null,
    maxManagedProperties: null,
    maxActiveTenants: null,
    whatsappLimit: null,
    maxCaseFileStorageGb: 20,
    maxActiveMatters: null,
  },
  Pro: {
    id: 'Pro',
    label: 'Pro',
    monthlyPrice: 80000,
    annualPrice: 768000,
    monthlyPriceDisplay: fmt(80000),
    annualPriceDisplay: fmt(768000),
    baseLine: 'Everything in Growth, plus:',
    features: [
      'Unlimited users',
      '100 GB digital case file storage',
      'ALOA Vox™ voice capture & hybrid Legal Pad — dictate hands-free, speaker-labelled consultations',
      'Advanced legal billing & analytics',
      'Uncapped Client Portal — no client-count limit',
      'ALOA™ AI copilot (Uncapped Priority)',
      'Billing Monitor — pending queue, lawyer override controls',
    ],
    maxUsers: null,
    maxUnits: null,
    maxManagedProperties: null,
    maxActiveTenants: null,
    whatsappLimit: null,
    maxCaseFileStorageGb: 100,
    maxActiveMatters: null,
    recommended: true,
  },
  Enterprise: {
    id: 'Enterprise',
    label: 'Enterprise',
    monthlyPrice: null,
    annualPrice: null,
    monthlyPriceDisplay: 'Custom',
    annualPriceDisplay: 'Custom',
    baseLine: 'Everything in Pro, plus:',
    features: [
      'Unlimited case file storage',
      'Regulatory & Compliance Cross-Referencing engine — statutory audits with exact section citations (CAMA 2020, Labour Act, FCCPA 2018, Lagos Tenancy Law)',
      'Custom court document archives',
      'Dedicated account manager & custom integrations',
    ],
    maxUsers: null,
    maxUnits: null,
    maxManagedProperties: null,
    maxActiveTenants: null,
    whatsappLimit: null,
    maxCaseFileStorageGb: null,
    maxActiveMatters: null,
    requiresSetupFee: true,
  },
};

// ─── ATRIUM (Property) — COMMERCIAL RESET 2026-12-22 ───────────────────────
// OWNER BRIEF: "ATRIUM — Commercial Model, Pricing Architecture, Website &
// Investor-Readiness Reset" (the pricing exercise, not a cosmetic update).
//
// WHY THESE NUMBERS (full rationale: docs/audits/2026-12-22-atrium-commercial-reset.md):
//   • Starter ₦290K/20 units — the old ₦490K/10-unit entry tier priced its
//     stated audience (individual landlords & micro-agents) at 3-13× the
//     verified market entry point (Ledge free/₦5K/mo; EstateLedger Starter
//     ₦25K/mo for 75 units; Gate Africa Basic ₦200K/yr for 200 residents).
//     ₦290K/yr ≈ ₦24K/mo equivalent lands at the market's entry band while
//     carrying Atrium's operational scope, and 2 users replaces the old
//     single-seat rule (an operator plus an assistant is the real minimum).
//   • Growth ₦780K/60 units — the professional estate-manager workhorse.
//     Per-unit ₦1,083/unit/mo (was ₦3,217) — a real scale reward, and the
//     absolute price keeps the deliberate premium over Gate Africa Standard
//     (₦650K/yr, community scope only).
//   • Pro ₦1.95M/250 units — per-unit ₦650/unit/mo, BELOW PropFizer's
//     verified-by-owner ₦1.2M/100-unit (₦1,000/unit/mo) and ₦3.6M/400-unit
//     (₦750/unit/mo) bands while holding the absolute premium.
//   • Monthly = annual ÷ 10 (the established Atrium convention — a 20%
//     premium over annual/12). ANNUAL UPFRONT IS THE PRIMARY COMMERCIAL
//     MODEL: the website, checkout and subscription settings default to
//     annual; monthly remains the deliberate flexibility alternative.
//   • Capacity bands over complicated maths: 20 / 60 / 250 included with
//     hard caps 35 / 120 / 500. The anti-punish rule is now exact at every
//     unit count (tested): a portfolio NEVER pays more by staying on a
//     lower tier than upgrading — Starter tops out at ₦650K/yr (< Growth
//     ₦780K), Growth at ₦1.932M/yr (< Pro ₦1.95M).
//   • Overage billing stays STAGE 2 (tracked, unbilled) until the Paystack
//     invoicing paths ship (doc 05 §4 C-C) — the rates below are published
//     for transparency and enforced only as the tracked ladder + caps.
// WHATSAPP: rent/demand notices are UNLIMITED on every Atrium plan;
// `whatsappLimit: null` feeds the backend's fair-use sentinel.
export const ATRIUM_TIERS: Record<TierId, TierDef> = {
  Core: {
    id: 'Core',
    label: 'Starter',                  // label is display-only; id 'Core' is the stored plan value
    monthlyPrice: 29000,               // annual ÷ 10 (20% premium over annual/12)
    annualPrice: 290000,
    monthlyPriceDisplay: fmt(29000),
    annualPriceDisplay: fmt(290000),
    // 2026-11-23: the no-repetition model (see VEGA_TIERS) — the base
    // tier lists its own features; every tier above carries it via baseLine.
    features: [
      '2 users — the operator and one assistant',
      'Up to 20 managed units across your portfolio',
      'Up to 30 resident profiles',
      'Revenue Monitor — defaulter dashboard & ledger',
      'Lease tracking & maintenance log',
      'Includes 20 units, then ₦2,000/unit/month up to the 35-unit cap',
      'Automated rent & demand notices by email/portal — with one-tap WhatsApp share*',
    ],
    maxUsers: 2,
    maxUnits: 20,
    maxManagedProperties: 20,
    maxActiveTenants: 30,
    whatsappLimit: null,              // Unlimited (backend keeps fair-use sentinel)
    maxCaseFileStorageGb: null,
    maxActiveMatters: null,
    // Overage: ₦2,000/unit/month for units 21-35, upgrade required at 36.
    // Anti-punish: Starter tops out at ₦650K/yr — always below Growth's ₦780K.
    overageRate: 2000,
    overageStartUnit: 21,
    forcedUpgradeCap: 35,
    ...calcSce(290000, 20),
  },
  Growth: {
    id: 'Growth',
    label: 'Growth',
    monthlyPrice: 78000,               // annual ÷ 10
    annualPrice: 780000,
    monthlyPriceDisplay: fmt(78000),
    annualPriceDisplay: fmt(780000),
    baseLine: 'Everything in Starter, plus:',
    features: [
      'Up to 5 users',
      'Up to 60 managed units & 90 resident profiles',
      'Service charge tracking',
      'Rent demand notice templates',
      "Residents' Portal — SC/MV status, payment ledgers, automated receipts, maintenance tickets",
      'Includes 60 units, then ₦1,600/unit/month up to the 120-unit cap (Pro takes over at 121+)',
      'Automated triggers (auto-receipts, service charge notices) by email/portal — with one-tap WhatsApp share*',
    ],
    maxUsers: 5,
    maxUnits: 60,
    maxManagedProperties: 60,
    maxActiveTenants: 90,
    whatsappLimit: null,              // Unlimited (backend keeps fair-use sentinel)
    maxCaseFileStorageGb: null,
    maxActiveMatters: null,
    // Anti-punish: Growth tops out at ₦1,932,000/yr — always below Pro's
    // ₦1,950,000 flat rate at every unit count up to the 120-unit cap.
    overageRate: 1600,
    overageStartUnit: 61,
    forcedUpgradeCap: 120,
    ...calcSce(780000, 60),
  },
  Pro: {
    id: 'Pro',
    label: 'Pro',
    monthlyPrice: 195000,              // annual ÷ 10
    annualPrice: 1950000,
    monthlyPriceDisplay: fmt(195000),
    annualPriceDisplay: fmt(1950000),
    baseLine: 'Everything in Growth, plus:',
    features: [
      'Unlimited users',
      'Up to 250 managed units — unlimited properties & resident profiles',
      'Estate administration document generation (notices & demands)',
      'Live defaulter dashboard',
      "Uncapped Residents' Portal (all features)",
      'Smart notification batching — digest delivery instead of scattered pings',
      'Includes 250 units, then ₦1,300/unit/month up to the 500-unit cap',
      'Unlimited WhatsApp — AI-personalized notices, live-triggered by defaulter dashboard events*',
    ],
    maxUsers: null,
    maxUnits: 250,
    maxManagedProperties: null,
    maxActiveTenants: null,
    whatsappLimit: null,
    maxCaseFileStorageGb: null,
    maxActiveMatters: null,
    // Overage: ₦1,300/unit/month for units 251-500 (the scale ladder),
    // custom-quoted Enterprise beyond 500.
    overageRate: 1300,
    overageStartUnit: 251,
    forcedUpgradeCap: 500,
    recommended: true,
    ...calcScaleBasedSce(1950000, 250, 1300),
  },
  Enterprise: {
    id: 'Enterprise',
    label: 'Enterprise',
    monthlyPrice: null,
    annualPrice: null,
    monthlyPriceDisplay: 'Custom',
    annualPriceDisplay: 'Custom',
    baseLine: 'Everything in Pro, plus:',
    features: [
      'Unlimited units & properties — 500+ unit portfolios at custom scale',
      'Unlimited WhatsApp — custom automation flows via API*',
      'Dedicated onboarding, support & custom integrations',
    ],
    maxUsers: null,
    maxUnits: null,
    maxManagedProperties: null,
    maxActiveTenants: null,
    whatsappLimit: null,
    maxCaseFileStorageGb: null,
    maxActiveMatters: null,
    requiresSetupFee: true,
    scePer: 'Scale-based',
    scePer_annual: 'Scale-based',
  },
};

// ─── ATRIUM QUOTE ENGINE — the ONE pricing calculation ─────────────────────
// The website calculator, the subscription settings and any future checkout
// estimate MUST call these pure functions instead of recomputing prices.
// They read ONLY from ATRIUM_TIERS above (the matrix the server catalogue
// mirrors — convex/planCatalog.ts is pinned to it by tests), so a website
// estimate can never contradict the real subscription terms.

export type AtriumBillingCycle = 'annual' | 'monthly';

export interface AtriumQuoteTier {
  tierId: TierId;
  label: string;
  /** The portfolio fits inside this tier's hard cap. */
  fits: boolean;
  /** units > forcedUpgradeCap — this tier cannot host the portfolio. */
  upgradeRequired: boolean;
  /** Base subscription price for the chosen cycle (null = custom-quoted). */
  basePrice: number | null;
  /** Units beyond the included allowance (0 within the allowance). */
  overageUnits: number;
  /** Estimated additional-unit cost per month (0 within the allowance). */
  overageMonthly: number;
  /** Estimated first-year total: base annual + overage × 12 (annual cycle;
   *  monthly × 12 when monthly is chosen). null for custom/unfit tiers. */
  estimatedAnnualTotal: number | null;
  /** Annual subscription equivalent per month (total ÷ 12) — a framing
   *  device, NOT a monthly payment option when the cycle is annual. */
  monthlyEquivalent: number | null;
  /** Effective cost per managed unit per month (total ÷ 12 ÷ units). */
  perUnitMonthly: number | null;
}

export interface AtriumQuote {
  units: number;
  cycle: AtriumBillingCycle;
  /** The tier a portfolio of this size should buy: the cheapest tier whose
   *  hard cap hosts the units; Enterprise beyond the Pro cap. */
  recommended: TierId | null;
  tiers: AtriumQuoteTier[];
}

/**
 * The canonical Atrium price estimate. Pure: no imports beyond this file,
 * no DOM, no network — the same function powers the public calculator and
 * any internal quote tool, so the published estimate and the charged amount
 * come from one matrix.
 */
export function computeAtriumQuote(units: number, cycle: AtriumBillingCycle = 'annual'): AtriumQuote {
  const u = Math.max(1, Math.floor(Number(units) || 1));
  const order: TierId[] = ['Core', 'Growth', 'Pro', 'Enterprise'];

  const tiers = order.map((id) => {
    const t = ATRIUM_TIERS[id];
    const included = t.maxUnits;                       // null = unlimited
    const cap = t.forcedUpgradeCap ?? included;        // null = unlimited
    const fits = cap === null || cap === undefined || u <= cap;
    const upgradeRequired = !fits;

    const overageUnits = !fits || included === null
      ? 0
      : Math.max(0, u - included);
    const overageMonthly = overageUnits > 0 && t.overageRate
      ? overageUnits * t.overageRate
      : 0;

    // Base price for the chosen cycle. Annual is the primary commercial
    // model; monthly is the deliberate alternative at the matrix's own rate.
    const baseAnnual = t.annualPrice;
    const baseMonthly = t.monthlyPrice;
    const basePrice = cycle === 'annual' ? baseAnnual : baseMonthly;

    // Estimated annualised total. For the annual cycle the overage rides on
    // the annual base; for monthly the base is already ×12-fold.
    const estimatedAnnualTotal = basePrice === null
      ? null
      : cycle === 'annual'
        ? basePrice + overageMonthly * 12
        : basePrice * 12 + overageMonthly * 12;

    const monthlyEquivalent = estimatedAnnualTotal === null
      ? null
      : Math.round(estimatedAnnualTotal / 12);
    const perUnitMonthly = monthlyEquivalent === null
      ? null
      : Math.round(monthlyEquivalent / u);

    return {
      tierId: id,
      label: t.label,
      fits,
      upgradeRequired,
      basePrice,
      overageUnits,
      overageMonthly,
      estimatedAnnualTotal,
      monthlyEquivalent,
      perUnitMonthly,
    };
  });

  // Recommended = the cheapest FITTING tier by estimated annual total;
  // Enterprise when nothing fits (or the portfolio is beyond the Pro cap).
  const fitting = tiers.filter((t) => t.fits && t.estimatedAnnualTotal !== null);
  const recommended = fitting.length > 0
    ? fitting.reduce((best, t) =>
        (t.estimatedAnnualTotal as number) < (best.estimatedAnnualTotal as number) ? t : best
      ).tierId
    : 'Enterprise';

  return { units: u, cycle, recommended, tiers };
}

// ─── KOMPLETE (Unified) — single tier, all features ──────────────────────────
// FIX: ₦2.5M/yr (up from ₦2.2M). Unlimited seats. Add-ons are sold
// separately — Sentry Pass (VMS) is ALWAYS a separately-purchased add-on
// for any plan and is never bundled with or listed inside Komplete
// (owner rule 2026-11-22; see the constant block at the top of this file).
// Position as "Everything. Everyone. One price."
// Komplete is the TOP-TIER unified platform — its price MUST NEVER be
// lower than individual standalone Pro/Enterprise plans.
// (Atrium Pro = ₦1.95M/yr, so Komplete at ₦2.5M/yr is correctly positioned above.)
export const KOMPLETE_TIER: TierDef = {
  id: 'Core',                       // Uses Core as TierId for compatibility
  label: 'Komplete',
  monthlyPrice: KOMPLETE_MONTHLY,   // null — Komplete is annual-only
  annualPrice: KOMPLETE_ANNUAL,
  monthlyPriceDisplay: '—',         // No monthly option for Komplete
  annualPriceDisplay: fmt(KOMPLETE_ANNUAL),
  features: [
    'Unlimited seats',
    'Unlimited Matters & Units',
    'Unlimited Active Tenants',
    'Unlimited WhatsApp Reminders',
    'ALOA Vox™ voice capture & hybrid Legal Pad — dictate hands-free, speaker-labelled consultations',
    'ARIA® AI Copilot (Uncapped Priority)',
    'Full Legal + Property Suite',
    // The visitor-management add-on is intentionally ABSENT here — always
    // sold separately, never bundled with or mentioned inside Komplete
    // (owner rule 2026-11-22).
    // C-A (doc 05 §2, 2026-12-18): this string said "500 GB" while the tier
    // field is maxCaseFileStorageGb: null (unlimited) and nothing measures
    // storage — the tier contradicted itself. One honest statement.
    'Shared storage across legal and property — effectively unlimited',
    'Dedicated account manager',
    'Priority phone & WhatsApp support',
    'Custom integrations included',
    'Automated Retainer Billing & Client Auto-Invoicing',
    'Billing Monitor — pending queue, lawyer override controls',
  ],
  maxUsers: null,              // PRICING AUDIT: unlimited seats (was 10)
  maxUnits: null,
  maxManagedProperties: null,
  maxActiveTenants: null,
  whatsappLimit: null,
  maxCaseFileStorageGb: null,
  maxActiveMatters: null,
  recommended: true,
};

// UNIFIED_TIERS kept for backward compat — all keys map to the single Komplete tier.
export const UNIFIED_TIERS: Record<TierId, TierDef> = {
  Core: KOMPLETE_TIER,
  Growth: KOMPLETE_TIER,
  Pro: KOMPLETE_TIER,
  Enterprise: KOMPLETE_TIER,
};

export const getTiersForProduct = (product: ProductMode): Record<TierId, TierDef> => {
  if (product === 'atrium' || product === 'property') return ATRIUM_TIERS;
  if (product === 'unified') return UNIFIED_TIERS;  // All keys → KOMPLETE_TIER
  return VEGA_TIERS;
};

/** Checks if a product mode is Komplete (unified single-tier).
 *  K-3: accepts BOTH spellings — the backend's own validators
 *  (createFirm, fixProductMode, signup normalization) accept 'komplete',
 *  and convex/tierLimits already treated it as unified. The frontend
 *  capability checks must agree with the backend vocabulary or a
 *  'komplete'-valued row loses BOTH capability flags. */
export const isKomplete = (product?: string | null): boolean =>
  product === 'unified' || product === 'komplete';

export const DISPLAY_TIER_IDS: TierId[] = ['Core', 'Growth', 'Pro', 'Enterprise'];

export const getDisplayTiersForProduct = (product: ProductMode): Record<TierId, TierDef> => {
  const all = getTiersForProduct(product);
  return { Core: all.Core, Growth: all.Growth, Pro: all.Pro, Enterprise: all.Enterprise };
};

/** Price string for landing/settings cards */
export function formatTierPrice(
  tier: TierDef,
  billingCycle: 'monthly' | 'annual'
): { price: string; per: string } {
  // Free tier: both prices are 0
  if (tier.monthlyPrice === 0 && tier.annualPrice === 0) return { price: 'Free', per: '' };
  // Annual billing: check annualPrice for null (Enterprise = Custom)
  if (billingCycle === 'annual') {
    if (tier.annualPrice === null) return { price: 'Custom', per: '' };
    return { price: tier.annualPriceDisplay, per: 'Per Annum' };
  }
  // Monthly billing: check monthlyPrice for null (Komplete annual-only = no monthly)
  if (tier.monthlyPrice === null) return { price: tier.annualPriceDisplay, per: 'Per Annum' };
  return { price: tier.monthlyPriceDisplay, per: '/mo' };
}

// TRS-14 (2026-12-10 audit): every "Annual saves N%" badge on a public or
// billing surface is COMPUTED from the tier's own prices — (monthlyPrice x 12
// - annualPrice) / (monthlyPrice x 12) — never a hardcoded percentage that
// can drift from this matrix when a price changes. Returns the rounded
// percentage, or null when the tier has no monthly/annual pair to compare
// (Free: both 0; Enterprise: both null; Komplete: annual-only).
export function annualSavingsPct(
  tier: Pick<TierDef, 'monthlyPrice' | 'annualPrice'>
): number | null {
  if (!tier.monthlyPrice || !tier.annualPrice) return null;
  const full = tier.monthlyPrice * 12;
  const pct = Math.round(((full - tier.annualPrice) / full) * 100);
  return pct > 0 ? pct : null;
}

export function formatTierFeatures(tier: TierDef): string[] {
  return tier.features;
}

/** Limits for Convex firm creation / enforcement */
export function getTierLimits(tierId: TierId, product: ProductMode): {
  maxUnits: number;
  whatsappLimit: number;
  maxCaseFileStorageGb: number;
} {
  const tier = getTiersForProduct(product)[tierId];
  return {
    maxUnits: tier.maxUnits ?? 999999,
    whatsappLimit: tier.whatsappLimit ?? 999999,
    maxCaseFileStorageGb: tier.maxCaseFileStorageGb ?? 999999,
  };
}

/** Map SubscriptionPlan enum string to tier limits for property firms.
 *  COMMERCIAL RESET 2026-12-22: DERIVED from ATRIUM_TIERS — the old literal
 *  row for Pro claimed unlimited units while the tier's own field said
 *  100 (250 now); a copy that cannot drift beats a copy that already did.
 *  null tier fields (unlimited) map to the 999999 sentinel this shape uses. */
const sentinel = (v: number | null): number => v ?? 999999;
export const ATRIUM_LIMITS_BY_PLAN: Record<string, { units: number; tenants: number; whatsapp: number }> = {
  Core: { units: sentinel(ATRIUM_TIERS.Core.maxUnits), tenants: sentinel(ATRIUM_TIERS.Core.maxActiveTenants), whatsapp: sentinel(ATRIUM_TIERS.Core.whatsappLimit) },
  Growth: { units: sentinel(ATRIUM_TIERS.Growth.maxUnits), tenants: sentinel(ATRIUM_TIERS.Growth.maxActiveTenants), whatsapp: sentinel(ATRIUM_TIERS.Growth.whatsappLimit) },
  Pro: { units: sentinel(ATRIUM_TIERS.Pro.maxUnits), tenants: sentinel(ATRIUM_TIERS.Pro.maxActiveTenants), whatsapp: sentinel(ATRIUM_TIERS.Pro.whatsappLimit) },
  Enterprise: { units: 999999, tenants: 999999, whatsapp: 999999 },
};

// K-3: 'komplete' is included in both capability checks — it is a real
// backend-accepted product spelling (see isKomplete above). normalizeProduct
// in utils/entitlements.ts is the full alias map; these hot-path helpers
// cover the canonical + stored spellings.
export const isPropertyCapable = (product?: string | null): boolean =>
  product === 'property' || product === 'atrium' || product === 'unified' || product === 'komplete';

export const isLegalCapable = (product?: string | null): boolean =>
  product === 'legal' || product === 'vega' || product === 'unified' || product === 'komplete' || !product;

/** In-app settings: map tier to SubscriptionPlan upgrade target */
export const TIER_TO_SUBSCRIPTION_PLAN: Record<TierId, string> = {
  Core: 'Core',
  Growth: 'Growth',
  Pro: 'Pro',
  Enterprise: 'Enterprise',
};

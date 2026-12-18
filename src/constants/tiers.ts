/**
 * TIER MATRIX — Single Source of Truth
 *
 * All pricing, feature labels, unit limits, and WhatsApp quotas
 * for every product variant live here. UI components, backend
 * mutations, and entitlement gates must read from this file.
 *
 * PRICING RULES:
 *   VEGA   — Primary: Monthly. Annual optional (20% off).
 *   ATRIUM — Monthly or Annual (annual gets ~20% discount). PRICING AUDIT: was annual-only.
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
// FIX: Repriced from ₦2.2M to ₦2.5M. The old price was 23% below the raw sum
// of Vega Pro + Atrium Pro (₦768K + ₦2.1M = ₦2.868M). At ₦2.5M, Komplete is
// still a genuine ~13% discount off the raw sum, but positioned as a clear
// step above Atrium Pro alone (19% premium, not 5%).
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
 * Worked example for Atrium Pro (₦2,100,000/yr, 100 included units, ₦1,600/unit/mo overage):
 *   At 100 units: (2,100,000 + 0 × 1,600 × 12) ÷ 12 ÷ 100 = ₦1,750/unit/mo
 *   At 200 units: (2,100,000 + 100 × 1,600 × 12) ÷ 12 ÷ 200 = ₦1,675/unit/mo
 *   At 300 units: (2,100,000 + 200 × 1,600 × 12) ÷ 12 ÷ 300 = ₦1,656/unit/mo
 *   At 400 units: (2,100,000 + 300 × 1,600 × 12) ÷ 12 ÷ 400 = ₦1,637.50/unit/mo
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

// ─── ATRIUM (Property) — 2× baseline pricing, operational limits only ─────────
// PRICING AUDIT: Added monthly billing (20% premium over annual/12)
// PRICING AUDIT: Renamed 'Core' label to 'Starter' (id stays 'Core' for DB compat)
// WHATSAPP (corrected 2026-12-18 — the old "100→250" note drifted from the
// code): WhatsApp rent/demand notices are UNLIMITED on every Atrium plan;
// `whatsappLimit: null` below feeds the backend's fair-use sentinel.
export const ATRIUM_TIERS: Record<TierId, TierDef> = {
  Core: {
    id: 'Core',
    label: 'Starter',                  // PRICING AUDIT: renamed from 'Core' to fix naming collision with Vega Free
    monthlyPrice: 49000,               // PRICING AUDIT: N49,000/mo (20% premium over N490K/yr ÷ 12)
    annualPrice: 490000,
    monthlyPriceDisplay: fmt(49000),
    annualPriceDisplay: fmt(490000),
    // 2026-11-23: the no-repetition model (see VEGA_TIERS) — the base
    // tier lists its own features; every tier above carries it via baseLine.
    features: [
      '1 user — the single operator',
      'Up to 10 managed units across portfolio',
      'Up to 15 total tenant capacity',
      'Revenue Monitor — defaulter dashboard & ledger',
      'Lease tracking & maintenance log',
      'Includes 10 units, then ₦2,700/unit/month',
      'Automated rent & demand notices by email/portal — with one-tap WhatsApp share*',
    ],
    maxUsers: 1,
    maxUnits: 10,
    maxManagedProperties: 10,
    maxActiveTenants: 15,
    whatsappLimit: null,              // FIX: Unlimited (backend keeps fair-use sentinel)
    maxCaseFileStorageGb: null,
    maxActiveMatters: null,
    // Overage pricing: ₦2,700/unit/month for units 11-25, forced upgrade at 25
    overageRate: 2700,
    overageStartUnit: 11,
    forcedUpgradeCap: 25,
    ...calcSce(490000, 10),
  },
  Growth: {
    id: 'Growth',
    label: 'Growth',
    monthlyPrice: 96500,               // PRICING AUDIT: N96,500/mo (20% premium)
    annualPrice: 965000,
    monthlyPriceDisplay: fmt(96500),
    annualPriceDisplay: fmt(965000),
    baseLine: 'Everything in Starter, plus:',
    features: [
      'Up to 5 users',
      'Up to 25 managed units & 40 tenants',
      'Service charge tracking',
      'Rent demand notice templates',
      "Residents' Portal — SC/MV status, payment ledgers, automated receipts, maintenance tickets",
      'Includes 25 units, then ₦2,100/unit/month (upgrade to Pro at 70 units)',
      'Automated triggers (auto-receipts, service charge notices) by email/portal — with one-tap WhatsApp share*',
    ],
    maxUsers: 5,
    maxUnits: 25,
    maxManagedProperties: 25,
    maxActiveTenants: 40,
    whatsappLimit: null,              // FIX: Unlimited (backend keeps fair-use sentinel)
    maxCaseFileStorageGb: null,
    maxActiveMatters: null,
    // FIX: Lowered from 100 to 70. At 70+ units, Growth+overage costs
    // more than Pro's flat rate (₦2,100,000/yr). The old cap of 100 meant
    // firms at 85-100 units were silently overpaying by ₦277K-₦755K/yr.
    overageRate: 2100,
    overageStartUnit: 26,
    forcedUpgradeCap: 70,
    ...calcSce(965000, 25),
  },
  Pro: {
    id: 'Pro',
    label: 'Pro',
    monthlyPrice: 210000,              // FIX: Corrected to match ×10 pattern (210,000×10=2,100,000). Starter and Growth both use monthly×10=annual.
    annualPrice: 2100000,
    monthlyPriceDisplay: fmt(210000),
    annualPriceDisplay: fmt(2100000),
    baseLine: 'Everything in Growth, plus:',
    features: [
      'Unlimited users',
      'Up to 100 managed units — unlimited properties & tenants',
      'Estate administration document generation (notices & demands)',
      'Live defaulter dashboard',
      "Uncapped Residents' Portal (all features)",
      'Smart notification batching — digest delivery instead of scattered pings',
      'Includes 100 units, then ₦1,600/unit/month',
      'Unlimited WhatsApp — AI-personalized notices, live-triggered by defaulter dashboard events*',
    ],
    maxUsers: null,
    maxUnits: 100,
    maxManagedProperties: null,
    maxActiveTenants: null,
    whatsappLimit: null,
    maxCaseFileStorageGb: null,
    maxActiveMatters: null,
    // Overage pricing: ₦1,600/unit/month for units 101-400, forced upgrade at 400
    overageRate: 1600,
    overageStartUnit: 101,
    forcedUpgradeCap: 400,
    recommended: true,
    ...calcScaleBasedSce(2100000, 100, 1600),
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
      'Unlimited units & properties — 400+ estates at custom scale',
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

// ─── KOMPLETE (Unified) — single tier, all features ──────────────────────────
// FIX: ₦2.5M/yr (up from ₦2.2M). Unlimited seats. Add-ons are sold
// separately — Sentry Pass (VMS) is ALWAYS a separately-purchased add-on
// for any plan and is never bundled with or listed inside Komplete
// (owner rule 2026-11-22; see the constant block at the top of this file).
// Position as "Everything. Everyone. One price."
// Komplete is the TOP-TIER unified platform — its price MUST NEVER be
// lower than individual standalone Pro/Enterprise plans.
// (Atrium Pro = ₦2.1M/yr, so Komplete at ₦2.5M/yr is correctly positioned above.)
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

/** Map SubscriptionPlan enum string to tier limits for property firms */
export const ATRIUM_LIMITS_BY_PLAN: Record<string, { units: number; tenants: number; whatsapp: number }> = {
  Core: { units: ATRIUM_TIERS.Core.maxUnits!, tenants: ATRIUM_TIERS.Core.maxActiveTenants!, whatsapp: ATRIUM_TIERS.Core.whatsappLimit! },
  Growth: { units: ATRIUM_TIERS.Growth.maxUnits!, tenants: ATRIUM_TIERS.Growth.maxActiveTenants!, whatsapp: ATRIUM_TIERS.Growth.whatsappLimit! },
  Pro: { units: 999999, tenants: 999999, whatsapp: 999999 },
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

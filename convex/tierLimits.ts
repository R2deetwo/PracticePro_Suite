/**
 * Convex mirror of src/constants/tiers.ts — keep in sync when changing limits/prices.
 *
 * This is the SINGLE SOURCE OF TRUTH for tier limits in the Convex backend.
 * The frontend has its own copy in src/constants/tiers.ts and the pure
 * entitlement decision in src/utils/entitlements.ts — all must stay in sync.
 * (2026-12-22 commercial reset: parity is PINNED by tests —
 * tests/unit/atriumCommercialReset.test.ts asserts this table equals
 * ATRIUM_TIERS' ladder field-by-field.)
 *
 * Atrium property firm limits keyed by subscriptionPlan.
 * Both "Core" and "Starter" keys map to the same limits for backward compat.
 * COMMERCIAL RESET 2026-12-22: included units 20/60/250, hard caps
 * 35/120/500, overage ₦2,000/₦1,600/₦1,300 — the anti-punish rule is exact
 * at every unit count (Starter tops out at ₦650K/yr < Growth ₦780K; Growth
 * tops out at ₦1.932M/yr < Pro ₦1.95M).
 */

// One-way import: this module reads the S-ARCH-2 catalogue; sentryTiers.ts
// imports nothing from here (the catalogue stays dependency-free).
import { SENTRY_TIERS, type SentryTierDef } from "./sentryTiers";

export const ATRIUM_LIMITS: Record<string, { units: number; tenants: number; whatsapp: number; overageRate?: number; overageStartUnit?: number; forcedUpgradeCap?: number }> = {
  Starter:    { units: 20,  tenants: 30,   whatsapp: 999999, overageRate: 2000, overageStartUnit: 21,  forcedUpgradeCap: 35 },
  Core:       { units: 20,  tenants: 30,   whatsapp: 999999, overageRate: 2000, overageStartUnit: 21,  forcedUpgradeCap: 35 },
  Growth:     { units: 60,  tenants: 90,   whatsapp: 999999, overageRate: 1600, overageStartUnit: 61,  forcedUpgradeCap: 120 },
  Pro:        { units: 250, tenants: 999999, whatsapp: 999999, overageRate: 1300, overageStartUnit: 251, forcedUpgradeCap: 500 },
  Enterprise: { units: 999999, tenants: 999999, whatsapp: 999999 },
};

/**
 * Vega (Legal) tier limits — mirrors src/constants/tiers.ts VEGA_TIERS.
 * maxUsers is the user seat limit (null = unlimited).
 * maxActiveMatters is the active matter cap (null = unlimited).
 * maxCaseFileStorageGb is the storage cap in GB (null = unlimited).
 */
export const VEGA_LIMITS: Record<string, { maxUsers: number | null; maxActiveMatters: number | null; maxCaseFileStorageGb: number | null }> = {
  Core:       { maxUsers: 1,   maxActiveMatters: 10,   maxCaseFileStorageGb: 1 },
  Growth:     { maxUsers: 5,   maxActiveMatters: null, maxCaseFileStorageGb: 20 },
  Pro:        { maxUsers: null, maxActiveMatters: null, maxCaseFileStorageGb: 100 },
  Enterprise: { maxUsers: null, maxActiveMatters: null, maxCaseFileStorageGb: null },
};

// ════════════════════════════════════════════════════════════════════════
// SENTRY CAPACITY (Sentry standalone productisation Phase 2, 2026-12-20 —
// audit §12 S-ARCH-4 + decision S-DEC-3 "station-count semantics"; per-tier
// rows wired to the catalogue in Phase 3, S-ARCH-2).
//
// Backend-enforced CREATION caps for STANDALONE Sentry organisations only
// (firms.product === 'sentry' OR firms holding an active standalone Sentry
// plan blob — see sentryPlanIsActive). The choke point is
// capacity.assertCreationAllowed (the existing capacity gate); the
// dimensions are the brief's §6A list:
//   estates       — facilities (`properties` rows)
//   gates         — gatehouse stations / access points (`gatehouse_accounts`,
//                   ACTIVE rows — a station IS the gate under S-DEC-3)
//   staffAccounts — non-portal team seats (`users`) — the SUM of the
//                   catalogue's adminAccounts + securityPersonnelAccounts
//                   (there are no separate security-personnel records yet;
//                   audit §2 row 4)
//   units         — units under management (roster tenancies)
//
// PUBLICATION RULE (the repo's own rule, capacity.ts header): publish only
// what is enforced, enforce only what is published. `units` on the DEFAULT
// row honours the ONE figure the product has already published — the
// ₦7,500 add-on's "up to 50 units". The PER-TIER rows are derived from the
// server-authoritative catalogue (convex/sentryTiers.ts, S-ARCH-2) — one
// home for price + limits. NOTHING from that catalogue is published to any
// public surface in this phase; the numbers here are internal truth only.
//
// Atrium / Vega / Komplete firms NEVER read this table — their ladders are
// the ATRIUM_LIMITS / VEGA_LIMITS / KOMPLETE_LIMITS sets above, untouched.
// ════════════════════════════════════════════════════════════════════════

export interface SentryCapacity {
  /** Facilities (estates) the organisation may stand up. null = unlimited. */
  estates: number | null;
  /** Active gatehouse stations — the gates/access points of the plan. */
  gates: number | null;
  /** Non-portal team accounts (admins, supervisors, CSO staff seats) — the
   *  SUM of the tier's adminAccounts + securityPersonnelAccounts. */
  staffAccounts: number | null;
  /** Units under management across all facilities. */
  units: number | null;
}

/** The one published Sentry figure: the ₦7,500 add-on's "up to 50 units". */
export const SENTRY_ADDON_UNIT_CAP = 50;

/** Unpublished enforcement defaults — the capacity a Sentry organisation
 *  holds before it buys a plan (Core / signup trial). Unchanged from
 *  Phase 2; the per-tier rows below come from the catalogue instead. */
const SENTRY_DEFAULT_CAPACITY: SentryCapacity = {
  estates: 3,
  gates: 4,
  staffAccounts: 10,
  units: SENTRY_ADDON_UNIT_CAP,
};

/**
 * S-ARCH-2 → S-ARCH-4 wiring: derive the enforceable SentryCapacity from a
 * catalogue tier's dimensions. The staff-seat cap is the SUM of the tier's
 * adminAccounts + securityPersonnelAccounts (both pools live in `users` as
 * non-portal accounts — see sentryTiers.ts). nulls propagate (unlimited).
 */
function sentryCapacityFromTier(tier: SentryTierDef): SentryCapacity {
  const { adminAccounts, securityPersonnelAccounts } = tier.dimensions;
  const sumSeats =
    adminAccounts === null || securityPersonnelAccounts === null
      ? null
      : adminAccounts + securityPersonnelAccounts;
  return {
    estates: tier.dimensions.estates,
    gates: tier.dimensions.gates,
    staffAccounts: sumSeats,
    units: tier.dimensions.units,
  };
}

/**
 * Per-plan Sentry capacity. Phase 3 (S-ARCH-2) filled the plan keys from
 * the catalogue: a Sentry organisation on 'Starter'/'Growth'/'Pro'/
 * 'Enterprise' resolves that tier's dimensions; every other plan (Core,
 * unknown, unlisted) resolves to the default — never to "unlimited" (a
 * missing key must not become a silent bypass).
 */
export const SENTRY_LIMITS: Record<string, SentryCapacity> = {
  default: SENTRY_DEFAULT_CAPACITY,
  ...Object.values(SENTRY_TIERS).reduce<Record<string, SentryCapacity>>((acc, tier) => {
    acc[tier.name] = sentryCapacityFromTier(tier);
    return acc;
  }, {}),
};

/**
 * The Sentry capacity for a (trial-resolved) plan. Pass effectiveFirmPlan's
 * result. Unknown / unlisted plans resolve to the default — never to
 * "unlimited" (a missing key must not become a silent bypass).
 */
export function sentryCapacityForPlan(plan: string | null | undefined): SentryCapacity {
  const key = (plan || "").trim();
  return SENTRY_LIMITS[key] ?? SENTRY_LIMITS.default;
}

// ─── S-ARCH-6: THE PLAN ALLOW-LIST (payment integrity) ──────────────────────
// Before Phase 3, ANY plan string passed request validation and
// activateFirmSubscription flipped the firm to it — a spoofable/underchargeable
// hole the audit (§7 residual 2) required closed before a paid tier could ship.
// The allow-list is the one vocabulary the activation paths trust:
//   • standalone Sentry organisations (product 'sentry'): the SENTRY_TIERS
//     catalogue names — 'Starter'/'Growth'/'Pro'/'Enterprise'. NOTE: 'Starter'
//     is a SENTRY plan name ONLY — Atrium/Vega store their entry plan as
//     'Core' (the 'Starter' label is display-only per tiers.ts), so 'Starter'
//     is rejected for every non-Sentry product.
//   • every other product: the long-standing stored plan ids — Core / Growth /
//     Pro / Enterprise / Komplete.
export const CORE_PLAN_NAMES = ['Core', 'Growth', 'Pro', 'Enterprise', 'Komplete'] as const;

export function isKnownPlanForProduct(product: string | null | undefined, plan: string | null | undefined): boolean {
  const p = String(plan || '').trim();
  if (!p) return false;
  const prod = String(product || '').toLowerCase().trim();
  if (prod === 'sentry') return SENTRY_LIMITS[p] !== undefined && p !== 'default';
  return (CORE_PLAN_NAMES as readonly string[]).includes(p);
}

/**
 * Komplete (Unified) tier — single flat plan, all limits null (unlimited).
 */
export const KOMPLETE_LIMITS = {
  maxUsers: null as number | null,
  maxUnits: null as number | null,
  maxManagedProperties: null as number | null,
  maxActiveTenants: null as number | null,
  maxActiveMatters: null as number | null,
};

// ════════════════════════════════════════════════════════════════════════
// K-3 (KOMPLETE unified-product integrity): THE AUTHORITATIVE PLAN RULE.
//
// DEFECT this fixes: every function below treated product === 'unified'
// as "unlimited everything" REGARDLESS of the plan. A unified firm whose
// Komplete trial expired (subscriptionPlan reverted to Core by the
// scanExpiredTrials cron) — or that was downgraded to a single-product
// plan without the product field flipping (the founderMetrics D5 leak:
// ~₦400K+/yr per firm) — kept unlimited seats, units and matters forever.
// The product field says which SURFACES exist; only the Komplete plan
// (or Enterprise, its equivalent — or an active trial of either) confers
// unlimited DEPTH. A unified product on any other plan gets that plan's
// limits across BOTH dimension sets: seats/matters/storage from the Vega
// table, units/tenants/WhatsApp from the Atrium table.
// ════════════════════════════════════════════════════════════════════════

/** Trial-aware effective plan for a firm record (mirrors useFeatures). */
export function effectiveFirmPlan(firm: {
  subscriptionPlan?: string | null;
  trialPlan?: string | null;
  trialEndsAt?: number | null;
}): string {
  const now = Date.now();
  if (
    firm.trialEndsAt &&
    firm.trialPlan &&
    firm.trialEndsAt > now
  ) {
    return firm.trialPlan;
  }
  return firm.subscriptionPlan || 'Core';
}

/** A plan (already trial-resolved) at Komplete/Enterprise depth. */
export function isUnifiedEntitledPlan(plan: string | null | undefined): boolean {
  const p = (plan || '').trim();
  return p === 'Komplete' || p === 'Enterprise';
}

// ─── VOX ENTITLEMENT (owner direction, 2026-11-23) ───────────────────────────
// Vox — voice capture, multi-speaker diarization and the hybrid Legal Pad —
// is a PRO feature: it rides with Pro, Enterprise and Komplete (and a live
// trial of any of those). Free (Core / legacy Starter) AND Growth cannot
// use it — the pricing matrix sells Vox on the Pro card ("It should be in
// Pro, not in Growth anymore"). Enforced on every Vox audio upload /
// transcription / diarization / Legal Pad action (UPGRADE_REQUIRED_FOR_VOX)
// — mirrors src/utils/entitlements.ts canUseVox.
const VOX_ENTITLED_PLANS = new Set(['Pro', 'Enterprise', 'Komplete']);

export function canUseVox(plan: string | null | undefined): boolean {
  return VOX_ENTITLED_PLANS.has((plan || '').trim());
}

// ─── RETAINER AUTO-BILLING ENTITLEMENT (C-A, 2026-12-18) ──────────────────────
// Automated retainer billing is a LEGAL-capable feature on Growth and above
// (incl. Komplete). Mirrors src/utils/entitlements.ts
// canUseRetainerAutoBilling EXACTLY. The server used to disagree with the
// client three ways (doc 05 §2): a unified firm on Core passed the server
// but failed the client; a Komplete plan on a vega product row passed the
// client but failed the server; and a trialing firm's plan resolved on the
// client but not on the server — so the UI enabled the toggle and the
// server force-cleared it.
const RETAINER_ENTITLED_PLANS = new Set(['Growth', 'Pro', 'Enterprise', 'Komplete']);

/** @param plan trial-resolved plan (pass effectiveFirmPlan(firm)). */
export function canUseRetainerAutoBilling(
  plan: string | null | undefined,
  product: string | null | undefined,
): boolean {
  // WP2/F-003 (2026-12-25): same FAIL-CLOSED normalization as the client —
  // accepted spellings canonicalise; an empty or unknown product resolves
  // to null and is legal-capable to NOBODY (the old `!isPropertyOnly` form
  // silently treated every unknown spelling as legal-capable). The parity
  // suite (entitlements.test.ts) pins both mirrors cell-by-cell.
  const canonical = normalizeServerProduct(product);
  const legalCapable = canonical === 'vega' || canonical === 'unified';
  return legalCapable && RETAINER_ENTITLED_PLANS.has((plan || '').trim());
}

function isUnifiedProduct(product: string | null | undefined): boolean {
  const prod = (product || '').toLowerCase().trim();
  return prod === 'unified' || prod === 'komplete';
}

function isVegaProduct(product: string | null | undefined): boolean {
  const prod = (product || '').toLowerCase().trim();
  return prod === 'legal' || prod === 'vega';
}

function isAtriumProduct(product: string | null | undefined): boolean {
  const prod = (product || '').toLowerCase().trim();
  return prod === 'property' || prod === 'atrium';
}

/**
 * Get the max user seats for a firm based on its plan and product.
 *
 * This is the authoritative seat-limit lookup used by the founder dashboard.
 * Returns null for "unlimited" (Pro/Enterprise/Komplete).
 *
 * MIRRORS src/utils/entitlements.ts — keep in sync.
 *
 * KOMPLETE = ENTERPRISE — but only when ENTITLED: a unified firm needs the
 * Komplete (or Enterprise) plan for unlimited seats. A unified firm on any
 * other plan (e.g. Core after trial expiry) gets that plan's seat limit.
 */
export function getMaxUsersForFirm(plan: string | undefined | null, product: string | undefined | null): number | null {
  const p = (plan || 'Core').trim();
  const prod = (product || 'legal').toLowerCase().trim();

  // Billed Komplete (or Enterprise-equivalent) — unlimited regardless of product
  if (isUnifiedEntitledPlan(p)) {
    return null;
  }

  // Komplete (unified) product WITHOUT the Komplete plan (post-trial /
  // downgraded): apply the plan's limits — same seats as Vega/Atrium at
  // that plan. Legal and property dimensions both come from the same plan.
  if (isUnifiedProduct(prod)) {
    const vega = VEGA_LIMITS[p] || VEGA_LIMITS.Core;
    return vega.maxUsers;
  }

  // Vega (legal) tiers
  if (isVegaProduct(prod)) {
    const limits = VEGA_LIMITS[p];
    if (limits) return limits.maxUsers;
    return VEGA_LIMITS.Core.maxUsers;
  }

  // Atrium (property) tiers — COMMERCIAL RESET 2026-12-22: 2 seats on
  // Starter/Core (the operator plus one assistant), 5 on Growth, unlimited
  // from Pro. Mirrors ATRIUM_TIERS.maxUsers — pinned by tests.
  if (isAtriumProduct(prod)) {
    if (p === 'Pro' || p === 'Enterprise') return null;
    if (p === 'Growth') return 5;
    return 2; // Core / Starter / default
  }

  return 1;
}

/**
 * Get the display plan label for a firm.
 *
 * KOMPLETE = ENTERPRISE — but only when ENTITLED: a unified firm on the
 * Komplete/Enterprise plan displays as "Enterprise" (the brand rule); a
 * unified firm on any other plan displays its REAL plan (the honest state
 * that also nudges the owner to fix the plan/product mismatch).
 */
export function getDisplayPlan(plan: string | undefined | null, product: string | undefined | null): string {
  const p = (plan || 'Core').trim();

  // Billed Komplete/Enterprise displays as "Enterprise" — the brand rule —
  // for ANY product (a Vega row awaiting Fix Product Mode still paid the
  // Komplete price). Everything else, including a unified product on a
  // lower plan, displays its REAL plan.
  if (isUnifiedEntitledPlan(p)) {
    return 'Enterprise';
  }

  return p;
}

/**
 * Get all tier limits for a firm based on its plan and product.
 * Used by the founder dashboard to show usage vs. limits for multiple metrics.
 *
 * Returns an object with:
 *   maxUsers           — user seat limit (null = unlimited)
 *   maxUnits           — Atrium property units (null = unlimited, Atrium only)
 *   maxManagedProperties — Atrium property records (null = unlimited, Atrium only)
 *   maxActiveTenants   — Atrium tenant profiles (null = unlimited, Atrium only)
 *   maxActiveMatters   — Vega active matters (null = unlimited, Vega only)
 *   maxCaseFileStorageGb — Vega storage in GB (null = unlimited, Vega only)
 *   whatsappLimit      — Atrium WhatsApp messages/month (null = unlimited, Atrium only)
 *
 * K-3: callers holding a firm RECORD should prefer resolveTierLimitsForFirm
 * (trial-aware). This pure (plan, product) form assumes the plan is already
 * trial-resolved.
 */
export function getTierLimitsForFirm(plan: string | undefined | null, product: string | undefined | null) {
  const p = (plan || 'Core').trim();
  const prod = (product || 'legal').toLowerCase().trim();

  const maxUsers = getMaxUsersForFirm(p, prod);

  // Billed Komplete (or Enterprise-equivalent) — unlimited everything,
  // regardless of the product field (a Vega row awaiting Fix Product Mode
  // still paid the Komplete price).
  if (isUnifiedEntitledPlan(p)) {
    return {
      maxUsers,
      maxUnits: KOMPLETE_LIMITS.maxUnits,
      maxManagedProperties: KOMPLETE_LIMITS.maxManagedProperties,
      maxActiveTenants: KOMPLETE_LIMITS.maxActiveTenants,
      maxActiveMatters: KOMPLETE_LIMITS.maxActiveMatters,
      maxCaseFileStorageGb: null,
      whatsappLimit: null,
    };
  }

  // Komplete (unified) product WITHOUT the Komplete plan (post-trial /
  // downgraded): the firm keeps both SURFACES but gets the plan's DEPTH on
  // each side — seats/matters/storage from the Vega table, units/tenants/
  // WhatsApp from the Atrium table. No dimension is unlimited unless that
  // plan makes it unlimited for the single-product firm.
  if (isUnifiedProduct(prod)) {
    const vega = VEGA_LIMITS[p] || VEGA_LIMITS.Core;
    const atrium = ATRIUM_LIMITS[p] || ATRIUM_LIMITS.Core;
    const atriumUnlimited = atrium.units === 999999;
    return {
      maxUsers,
      maxUnits: atriumUnlimited ? null : atrium.units,
      maxManagedProperties: atriumUnlimited ? null : atrium.units, // same as maxUnits
      maxActiveTenants: atrium.tenants === 999999 ? null : atrium.tenants,
      maxActiveMatters: vega.maxActiveMatters,
      maxCaseFileStorageGb: vega.maxCaseFileStorageGb,
      whatsappLimit: atrium.whatsapp === 999999 ? null : atrium.whatsapp,
    };
  }

  // Vega (legal) — matters + storage
  if (isVegaProduct(prod)) {
    const limits = VEGA_LIMITS[p] || VEGA_LIMITS.Core;
    return {
      maxUsers,
      maxUnits: null as number | null,           // N/A for Vega
      maxManagedProperties: null as number | null,
      maxActiveTenants: null as number | null,
      maxActiveMatters: limits.maxActiveMatters,
      maxCaseFileStorageGb: limits.maxCaseFileStorageGb,
      whatsappLimit: null as number | null,
    };
  }

  // Atrium (property) — units + tenants + properties + whatsapp
  if (isAtriumProduct(prod)) {
    const atrium = ATRIUM_LIMITS[p] || ATRIUM_LIMITS.Core;
    const isUnlimited = atrium.units === 999999;
    return {
      maxUsers,
      maxUnits: isUnlimited ? null : atrium.units,
      maxManagedProperties: isUnlimited ? null : atrium.units, // same as maxUnits
      maxActiveTenants: atrium.tenants === 999999 ? null : atrium.tenants,
      maxActiveMatters: null as number | null,  // N/A for Atrium
      maxCaseFileStorageGb: null as number | null,
      whatsappLimit: atrium.whatsapp === 999999 ? null : atrium.whatsapp,
    };
  }

  // Default
  return {
    maxUsers,
    maxUnits: null as number | null,
    maxManagedProperties: null as number | null,
    maxActiveTenants: null as number | null,
    maxActiveMatters: null as number | null,
    maxCaseFileStorageGb: null as number | null,
    whatsappLimit: null as number | null,
  };
}

/**
 * Trial-aware tier limits for a firm RECORD: resolves the effective plan
 * (trialPlan while the trial window is open, else subscriptionPlan) and
 * delegates to getTierLimitsForFirm. Every caller that holds the firm doc
 * should use this so a firm trialing Komplete keeps unlimited limits for
 * the trial window — and honestly loses them the moment it expires.
 */
export function resolveTierLimitsForFirm(firm: {
  subscriptionPlan?: string | null;
  product?: string | null;
  trialPlan?: string | null;
  trialEndsAt?: number | null;
}) {
  return getTierLimitsForFirm(effectiveFirmPlan(firm), firm.product);
}

// ════════════════════════════════════════════════════════════════════════
// PRODUCT-SURFACE ACCESS (product-scoped PWA round, 2026-12-22)
// ════════════════════════════════════════════════════════════════════════

/**
 * Server-side canonical firm product — the SAME vocabulary and aliases the
 * client mirror uses (src/config/productSurfaces.ts normalizeFirmProduct;
 * src/utils/entitlements.ts PRODUCT_ALIASES). All three must agree; the
 * mapping is pinned by tests on both sides.
 *   'vega' | 'atrium' | 'unified' (= Komplete) | 'sentry'
 * Unknown/absent resolves to null — the CALLER owns the historical
 * hydration default (the app treats an empty product as unified; see
 * resolveProductSurfaceAccess in sessions.ts, which applies that default
 * explicitly rather than silently).
 */
export type ServerNormalizedProduct = 'vega' | 'atrium' | 'unified' | 'sentry' | 'shortlet';

const SERVER_PRODUCT_ALIASES: Record<string, ServerNormalizedProduct> = {
  vega: 'vega',
  legal: 'vega',
  atrium: 'atrium',
  property: 'atrium',
  unified: 'unified',
  komplete: 'unified',
  sentry: 'sentry',
  // ATRIUM SHORTLET (ADR-0008 D1): a first-class product, never an atrium alias.
  shortlet: 'shortlet',
};

export function normalizeServerProduct(raw?: string | null): ServerNormalizedProduct | null {
  if (!raw) return null;
  return SERVER_PRODUCT_ALIASES[String(raw).toLowerCase().trim()] ?? null;
}

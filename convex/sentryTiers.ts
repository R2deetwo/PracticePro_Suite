/**
 * sentryTiers.ts — S-ARCH-2: the ONE server-authoritative Sentry plan
 * catalogue (Sentry standalone productisation Phase 3, 2026-12-20).
 * ═════════════════════════════════════════════════════════════════════════
 *
 * The founder-approved figures (S-DEC-2): Starter ₦19,500 · Growth ₦39,500 ·
 * Pro ₦79,500 · Enterprise custom. This module is the single home for the
 * Sentry plan's price + limits (the lesson from the three-copy Atrium/Vega
 * price split: src/constants/tiers.ts / convex/tierLimits.ts /
 * convex/founderMetrics.ts). NO OTHER MODULE may carry a Sentry plan price.
 *
 * PUBLICATION RULE (Phase 3 → Phase 4): this catalogue is the ONLY home for
 * a Sentry plan price. From Phase 4 (audit §14-PH4, S-DEC-9) the self-serve
 * purchasable tiers ARE published — but only by reading THIS module. No other
 * module may carry a Sentry plan price and no surface may invent a figure
 * (annual prices do not exist: S-DEC-5 keeps Sentry monthly-only until
 * measured, so the catalogue publishes no annual number). `published: true`
 * marks a tier the pricing surface may show; Enterprise is custom-quoted and
 * stays unpublished. Tests pin both the published set and that every public
 * price equals the catalogue.
 * Enforcement remains the publication gate: a tier is published only because
 * its capacity is backend-enforced (Phase 3, S-ARCH-4) — publication never
 * outruns enforcement.
 *
 * D im e n s i o n s (the brief's §6A list, founder-ruled as binding):
 *   estates                  — facilities (`properties` rows)
 *   gates                    — gatehouse stations / access points (S-DEC-3:
 *                              station-count semantics; `gatehouse_accounts`)
 *   adminAccounts            — admin team seats
 *   securityPersonnelAccounts— security-personnel seats (CSO/supervisor
 *                              shift accounts). NOTE (audit §2 row 4): there
 *                              are no named security-personnel records yet —
 *                              both seat pools live in `users` as non-portal
 *                              accounts, so the BACKEND enforces their SUM
 *                              through the capacity STAFF_ACCOUNTS code
 *                              (sentryCapacityForPlan → SentryCapacity
 *                              .staffAccounts). The split is catalogue truth;
 *                              the enforced number is the combined seat count.
 *   units                    — units under management (roster tenancies);
 *                              Starter honours the ONE figure the product
 *                              has ever published ("up to 50 units" on the
 *                              ₦7,500 add-on) so a plan is never weaker than
 *                              the add-on it replaces.
 *   retentionDays            — MAX gate-log retention the tier allows
 *                              (sentry_estate_settings.logRetentionDays is
 *                              clamped 30–180; the tier caps it further,
 *                              prospectively — existing settings untouched).
 *   reusablePasses           — 'included' | 'single' multi-entry pass policy.
 *
 * FEATURE FLAGS: walkIns (the Phase 2 walk-in gate flow) and webhooks (the
 * outbound gate-event integration, S-2). Both are enforced where their
 * machinery already lives (recordWalkInVisitor / setSentryWalkInPolicy /
 * saveSentryEstateSettings) — enforce only what the catalogue carries.
 *
 * NO CONVEX FUNCTIONS in this module — plain data + pure helpers (the
 * addonCatalog.ts / tierLimits.ts pattern; non-function exports in convex/
 * modules are legal and ignored by the function registry). It imports
 * NOTHING from tierLimits/capacity (one-way: they import THIS module), so
 * the catalogue stays dependency-free and testable in isolation.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export type SentryTierId = 'starter' | 'growth' | 'pro' | 'enterprise';

export interface SentryTierDimensions {
  /** Facilities (estates) the organisation may stand up. null = unlimited. */
  estates: number | null;
  /** Active gatehouse stations — the gates/access points of the plan. */
  gates: number | null;
  /** Admin team seats. */
  adminAccounts: number | null;
  /** Security-personnel seats (CSO / supervisors). Backend enforces the SUM. */
  securityPersonnelAccounts: number | null;
  /** Units under management across all facilities. */
  units: number | null;
  /** MAX gate-log retention (days) the tier allows. null = unlimited. */
  retentionDays: number | null;
  /** Multi-entry (reusable) pass policy. */
  reusablePasses: 'included' | 'single';
}

export interface SentryTierFlags {
  /** The walk-in gate flow (Phase 2 machinery). */
  walkIns: boolean;
  /** Outbound gate-event webhooks (S-2 machinery). */
  webhooks: boolean;
}

export interface SentryTierDef {
  id: SentryTierId;
  /** The plan name as stored on firms.subscriptionPlan / the plan blob. */
  name: 'Starter' | 'Growth' | 'Pro' | 'Enterprise';
  /** Monthly price in NGN (kobo-free integer). null = custom-quoted. */
  priceNgn: number | null;
  /** Sentry plans are monthly-only (annual defers to S-DEC-5 measurement). */
  billingInterval: 'monthly';
  /** Self-serve purchasable. Enterprise is custom — founder-assigned only. */
  purchasable: boolean;
  /** Phase 4 publication: may a public pricing surface show this tier? */
  published: boolean;
  dimensions: SentryTierDimensions;
  flags: SentryTierFlags;
}

/**
 * THE CATALOGUE. Capacity/team-size is the real differentiation axis (audit
 * §9: reporting, verification, records and webhooks already exist for
 * everyone — tiering must restrict capacity, never promise unshipped
 * features). Numbers below are INTERNAL enforcement targets; nothing here
 * is user-visible in this phase.
 */
export const SENTRY_TIERS: Record<SentryTierId, SentryTierDef> = {
  starter: {
    id: 'starter',
    name: 'Starter',
    priceNgn: 19500,
    billingInterval: 'monthly',
    purchasable: true,
    published: true,
    dimensions: {
      estates: 1,
      gates: 1,
      adminAccounts: 2,
      securityPersonnelAccounts: 3,   // combined staff seats: 5
      units: 50,                       // never weaker than the ₦7,500 add-on
      retentionDays: 30,
      reusablePasses: 'included',
    },
    flags: { walkIns: true, webhooks: false },
  },
  growth: {
    id: 'growth',
    name: 'Growth',
    priceNgn: 39500,
    billingInterval: 'monthly',
    purchasable: true,
    published: true,
    dimensions: {
      estates: 3,
      gates: 3,
      adminAccounts: 5,
      securityPersonnelAccounts: 10,  // combined staff seats: 15
      units: 150,
      retentionDays: 90,               // the platform default window
      reusablePasses: 'included',
    },
    flags: { walkIns: true, webhooks: true },
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    priceNgn: 79500,
    billingInterval: 'monthly',
    purchasable: true,
    published: true,
    dimensions: {
      estates: 10,
      gates: 10,
      adminAccounts: 10,
      securityPersonnelAccounts: 25,  // combined staff seats: 35
      units: 500,
      retentionDays: 180,              // the platform's hard clamp
      reusablePasses: 'included',
    },
    flags: { walkIns: true, webhooks: true },
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    priceNgn: null,                    // custom-quoted — never self-serve
    billingInterval: 'monthly',
    purchasable: false,                // founder-assigned only
    published: false,
    dimensions: {
      estates: null,
      gates: null,
      adminAccounts: null,
      securityPersonnelAccounts: null,
      units: null,
      retentionDays: null,
      reusablePasses: 'included',
    },
    flags: { walkIns: true, webhooks: true },
  },
};

/** The plan-name vocabulary the entitlement gate + allow-list resolve. */
export const SENTRY_PLAN_NAMES: string[] = Object.values(SENTRY_TIERS).map((t) => t.name);

/** Self-serve purchasable plans (Enterprise is custom — founder-assigned). */
export const SENTRY_PURCHASABLE_PLAN_NAMES: string[] =
  Object.values(SENTRY_TIERS).filter((t) => t.purchasable).map((t) => t.name);

/** The tiers a public pricing surface may show, in catalogue order. */
export const SENTRY_PUBLISHED_TIERS: SentryTierDef[] =
  Object.values(SENTRY_TIERS).filter((t) => t.published);

/** True when the string names a Sentry plan (exact, trimmed). */
export function isSentryPlanName(plan: string | null | undefined): boolean {
  const p = String(plan ?? '').trim();
  return SENTRY_PLAN_NAMES.includes(p);
}

/** Catalogue lookup by plan name (trimmed). null when unknown. */
export function sentryTierForPlan(plan: string | null | undefined): SentryTierDef | null {
  const p = String(plan ?? '').trim();
  return (Object.values(SENTRY_TIERS) as SentryTierDef[]).find((t) => t.name === p) ?? null;
}

/**
 * The catalogue price a purchase must cover (monthly, NGN). null = unknown
 * plan or custom-quoted tier (Enterprise has no self-serve price to check).
 */
export function expectedSentryPlanAmount(plan: string | null | undefined): number | null {
  const tier = sentryTierForPlan(plan);
  if (!tier || tier.priceNgn === null) return null;
  return tier.priceNgn;
}

// ─── Plan period lifecycle constants (the add-on's shapes, plan-sized) ────

/** The standalone plan's billing period (monthly self-serve, S-DEC-4 trial 30d). */
export const SENTRY_PLAN_PERIOD_DAYS = 30;
export const SENTRY_PLAN_PERIOD_MS = SENTRY_PLAN_PERIOD_DAYS * DAY_MS;

/**
 * Grace after a lapsed plan period before the gate expires it — mirrors the
 * dunning GRACE_PERIOD_DAYS (14) so the cron's downgrade and the gate's
 * lazy-expiry agree, and the renewal-window purchase below can rescue a
 * lapsed period without a founder round-trip.
 */
export const SENTRY_PLAN_GRACE_MS = 14 * DAY_MS;

/** A same-tier repurchase inside this window before expiry is a RENEWAL. */
export const SENTRY_PLAN_RENEWAL_WINDOW_MS = 7 * DAY_MS;

// ─── The plan state blob (rides firms.subscriptionAddons.sentryPlan) ──────
//
// The plan's ENTITLEMENT state lives as an inline blob on the firm record —
// the exact pattern the ₦7,500 vms add-on blob already uses (no schema
// change; firms.subscriptionAddons is `v.any()`). The BILLING machinery
// (subscriptionPlan / nextBillingDate / dunning) rides the firm's existing
// plan fields, so renewals and expiry notices run through the EXISTING
// dunning cron. Precedence (S-ARCH-3) resolves the blob first.
//
//   { plan: 'Starter', status: 'active', startedAt, periodEndsAt?,      //
//     cancelledAt?, paymentReference?, renewedAt?, previousPlan?,        //
//     overLimit?, flaggedAt? }
//
//   status 'active'     — entitled (within period, or founder-permanent
//                         when periodEndsAt is absent)
//   status 'cancelled'  — cancel-at-period-end requested; entitled until
//                         the period lapses, then the gate expires it
//   status 'expired'    — the lazy-write arm flipped it (lapsed past grace)
//   status 'superseded' — a higher-precedence entitlement replaced it
//                         (e.g. the add-on→plan migration marks the OLD
//                         state; or a founder plan change) — never deleted
export interface SentryPlanBlob {
  plan: string;
  status: 'active' | 'cancelled' | 'expired' | 'superseded';
  startedAt: number;
  periodEndsAt?: number | null;       // absent = founder-permanent
  cancelledAt?: number | null;        // cancel-at-period-end requested at
  paymentReference?: string | null;
  renewedAt?: number | null;
  previousPlan?: string | null;       // tier change audit (changeSentryPlan)
  changedAt?: number | null;
  overLimit?: Record<string, number> | null;  // downgrade flags (see below)
  flaggedAt?: number | null;
}

/** Read the raw plan blob off a firm record (null when absent/malformed). */
export function sentryPlanBlobOf(firm: any): SentryPlanBlob | null {
  const blob = (firm as any)?.subscriptionAddons?.sentryPlan;
  if (!blob || typeof blob !== 'object' || !isSentryPlanName(blob.plan)) return null;
  return blob as SentryPlanBlob;
}

export interface SentryPlanState {
  blob: SentryPlanBlob | null;
  /** The entitlement-active plan name (subscription fallback included), or null. */
  activePlan: string | null;
  /** The tier definition for activePlan, or null. */
  tier: SentryTierDef | null;
  status: 'active' | 'cancelled' | 'expired' | 'superseded' | 'none';
  /** Founder/renewal-managed row: no periodEndsAt — never lazily expires. */
  permanent: boolean;
  /** The period ended more than SENTRY_PLAN_GRACE_MS ago (gate expires it). */
  lapsed: boolean;
  /** The period ended but grace has not run out yet (entitled, notices ride dunning). */
  inGrace: boolean;
  /** Within SENTRY_PLAN_RENEWAL_WINDOW_MS of expiry (repurchase = renewal). */
  withinRenewalWindow: boolean;
  periodEndsAt: number | null;
  overLimit: Record<string, number> | null;
}

/**
 * Pure resolver over a firm record: the plan arm of the entitlement
 * precedence (S-ARCH-3). Two activation shapes resolve:
 *   1. the plan blob (written by the self-serve purchase + lifecycle
 *      mutations — the entitlement truth, with the lazy-expiry period), and
 *   2. the legacy founder/admin path that set firms.subscriptionPlan to a
 *      Sentry tier name on a product-'sentry' organisation WITHOUT a blob
 *      (that path is dunning-managed: subscriptionPlan → 'Core' ends it).
 * A non-sentry product firm NEVER resolves a plan from its subscriptionPlan
 * alone — 'Growth' on an Atrium firm is the Atrium plan, not a Sentry plan.
 */
export function sentryPlanStateOf(firm: any, now: number = Date.now()): SentryPlanState {
  const blob = sentryPlanBlobOf(firm);
  const product = String(firm?.product ?? '').toLowerCase();
  const subscriptionPlan = String(firm?.subscriptionPlan ?? '').trim();
  const viaSubscription = product === 'sentry' && isSentryPlanName(subscriptionPlan);

  // A terminal blob (expired/superseded) blocks the subscription fallback —
  // the gate's lazy expiry must win over a stale subscriptionPlan row.
  const blobBlocksSubscription =
    !!blob && (blob.status === 'expired' || blob.status === 'superseded');

  const status: SentryPlanState['status'] = blob ? blob.status : viaSubscription ? 'active' : 'none';
  const activePlan = blob && !blobBlocksSubscription
    ? blob.plan
    : !blobBlocksSubscription && viaSubscription
      ? subscriptionPlan
      : null;

  if (!activePlan) {
    return {
      blob, activePlan: null, tier: null, status: blob ? blob.status : 'none',
      permanent: false, lapsed: false, inGrace: false, withinRenewalWindow: false,
      periodEndsAt: null, overLimit: null,
    };
  }

  const periodEndsAt = typeof blob?.periodEndsAt === 'number' ? blob.periodEndsAt : null;
  const permanent = periodEndsAt === null;
  const lapsed = periodEndsAt !== null && periodEndsAt < now - SENTRY_PLAN_GRACE_MS;
  const inGrace = periodEndsAt !== null && !lapsed && periodEndsAt < now;
  const withinRenewalWindow =
    periodEndsAt !== null && periodEndsAt > now &&
    periodEndsAt - now <= SENTRY_PLAN_RENEWAL_WINDOW_MS;

  return {
    blob,
    activePlan,
    tier: sentryTierForPlan(activePlan),
    status: blob ? blob.status : 'active',
    permanent,
    lapsed,
    inGrace,
    withinRenewalWindow,
    periodEndsAt,
    overLimit: (blob?.overLimit as Record<string, number> | undefined) ?? null,
  };
}

/** Does the firm hold a LIVE standalone Sentry plan right now? (grace included) */
export function sentryPlanIsActive(firm: any, now: number = Date.now()): boolean {
  const state = sentryPlanStateOf(firm, now);
  if (!state.activePlan) return false;
  if (state.status === 'expired' || state.status === 'superseded') return false;
  return true;
}

/** The live plan name for a firm, or null (resolver used by billing guards). */
export function sentryActivePlanName(firm: any, now: number = Date.now()): string | null {
  return sentryPlanIsActive(firm, now) ? sentryPlanStateOf(firm, now).activePlan : null;
}

/** Tier order for upgrade/downgrade direction checks. */
export function sentryTierRank(plan: string | null | undefined): number {
  const tier = sentryTierForPlan(plan);
  return tier ? ['starter', 'growth', 'pro', 'enterprise'].indexOf(tier.id) : -1;
}

/**
 * shortletTiers.ts — the ONE server-authoritative Atrium Shortlet plan catalogue.
 *
 * Follows the rule established by the Sentry standalone productisation
 * (S-ARCH-2, docs/audits/2026-12-20-sentry-standalone-productisation-audit.md):
 * one home for price + limits. No other module may carry a Shortlet plan price.
 *
 * PRICING STATUS (brief §8): pricing is NOT approved. The figures below are the
 * discovery report's INDICATIVE validation numbers (PP-DS-2026-012 §9.3). They are
 * recorded here so the catalogue exists and can be enforced when approved, but:
 *   - `published` is false → no surface may display them,
 *   - `resolveShortletExpectedKobo` returns null while pricing is unapproved →
 *     the self-serve card path REJECTS Shortlet plan payment (fail-closed),
 *   - activation requires SHORTLET_PRICING_APPROVED=true in the Convex env AND
 *     a management decision recorded outside this file.
 */

export type ShortletTierId = "Starter" | "Growth" | "Portfolio" | "Enterprise";

export interface ShortletTierDef {
  id: ShortletTierId;
  /** Monthly price in integer Naira (null = not self-serve). */
  monthlyNgn: number | null;
  /** Annual price in integer Naira (null = not self-serve). */
  annualNgn: number | null;
  /** Accommodation listings/units included (null = unlimited / custom). */
  units: number | null;
  /** Staff seats included (null = unlimited). */
  staffSeats: number | null;
  /** Owner statements / multi-owner management included. */
  ownerStatements: boolean;
  /** Booking widget included. */
  bookingWidget: boolean;
  /** Guest portal included. */
  guestPortal: boolean;
  /** Publishable on any pricing surface (requires enforcement + approval). */
  published: boolean;
}

const DRAFT = false; // PRICING NOT APPROVED — flip only with management sign-off.

export const SHORTLET_TIERS: Record<ShortletTierId, ShortletTierDef> = {
  Starter: {
    id: "Starter",
    monthlyNgn: 45000,
    annualNgn: 450000,
    units: 5,
    staffSeats: 3,
    ownerStatements: false,
    bookingWidget: true,
    guestPortal: true,
    published: DRAFT,
  },
  Growth: {
    id: "Growth",
    monthlyNgn: 95000,
    annualNgn: 950000,
    units: 20,
    staffSeats: 10,
    ownerStatements: true,
    bookingWidget: true,
    guestPortal: true,
    published: DRAFT,
  },
  Portfolio: {
    id: "Portfolio",
    monthlyNgn: 190000,
    annualNgn: 1900000,
    units: 60,
    staffSeats: null,
    ownerStatements: true,
    bookingWidget: true,
    guestPortal: true,
    published: DRAFT,
  },
  Enterprise: {
    id: "Enterprise",
    monthlyNgn: null,
    annualNgn: null,
    units: null,
    staffSeats: null,
    ownerStatements: true,
    bookingWidget: true,
    guestPortal: true,
    published: false, // custom-quoted, never self-serve
  },
};

/** Plan names accepted by the Shortlet payment/activation paths. */
export const SHORTLET_PLAN_NAMES = Object.keys(SHORTLET_TIERS) as ShortletTierId[];

export function isShortletPlanName(plan: string): boolean {
  return SHORTLET_PLAN_NAMES.includes(plan as ShortletTierId);
}

/**
 * Fail-closed pricing approval gate (pattern: payments.ts ACTIVE_PROVIDER).
 * While false, Shortlet has NO verifiable self-serve price and card payment
 * must be rejected rather than charged at any amount.
 */
export function shortletPricingApproved(): boolean {
  return process.env.SHORTLET_PRICING_APPROVED === "true";
}

/**
 * Minimum acceptable settlement amount in KOBO for a Shortlet plan, or null
 * when there is no verifiable price (unapproved pricing, unknown plan,
 * custom-quoted Enterprise). Callers must treat null as REJECT.
 */
export function resolveShortletExpectedKobo(
  plan: string,
  billingInterval: string | null | undefined
): number | null {
  const tier = SHORTLET_TIERS[plan as ShortletTierId];
  if (!tier) return null;
  if (!shortletPricingApproved() || !tier.published) return null;
  const ngn = billingInterval === "monthly" ? tier.monthlyNgn : tier.annualNgn;
  if (ngn === null || ngn === undefined || !Number.isInteger(ngn)) return null;
  return ngn * 100;
}

export interface ShortletCapacity {
  listings: number | null;
  staffSeats: number | null;
}

/**
 * Capacity for a Shortlet firm. While pricing is unapproved the product runs on
 * an internal (dogfood) allowance so engineering is not blocked; the published
 * tier ladder activates with the approval gate. Enforced creation-time only by
 * convex/capacity.ts — nothing retroactive, per the capacity stance rules.
 */
export function shortletCapacityFor(plan: string | null | undefined): ShortletCapacity {
  if (!shortletPricingApproved()) {
    // Internal dogfood allowance — deliberately generous, never published.
    return { listings: 100, staffSeats: 25 };
  }
  const tier = SHORTLET_TIERS[(plan || "") as ShortletTierId];
  if (!tier) return { listings: 5, staffSeats: 3 };
  return { listings: tier.units, staffSeats: tier.staffSeats };
}

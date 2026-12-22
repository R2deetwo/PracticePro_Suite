/**
 * pricing.ts — deterministic, server-authoritative Shortlet quote engine.
 *
 * RULES (brief §10):
 *  - Money is INTEGER KOBO. No floats touch financial truth.
 *  - Overlapping pricing rules resolve by priority (higher wins), then by
 *    specificity (a rule with both bounds beats a one-bound rule, which beats
 *    a rule with neither) — deterministic and explainable.
 *  - The quote carries a full snapshot: which rules applied, per-night rates,
 *    every charge component, the stay rules that were enforced and the policy
 *    snapshot used for cancellation.
 *  - A refundable deposit is NEVER part of the total due: it is a liability.
 *
 * All functions are pure and exported for unit tests.
 */

import { diffNights, enumerateNights, isWeekendNight, inRange } from "./nights";

export interface PricingRuleLike {
  startDate?: string | null;
  endDate?: string | null;
  nightlyKobo?: number | null;
  weekendNightlyKobo?: number | null;
  weeklyDiscountPct?: number | null;
  minStayNights?: number | null;
  maxStayNights?: number | null;
  extraGuestFeeKobo?: number | null;
  cleaningFeeKobo?: number | null;
  closedToArrival?: boolean | null;
  closedToDeparture?: boolean | null;
  priority: number;
  label?: string | null;
}

export interface ListingPricingLike {
  baseNightlyKobo?: number | null;
  weekendNightlyKobo?: number | null;
  cleaningFeeKobo?: number | null;
  extraGuestFeeKobo?: number | null;
  extraGuestThreshold?: number | null;
  refundableDepositKobo?: number | null;
  minStayNights?: number | null;
  maxStayNights?: number | null;
  maxGuests?: number | null;
}

export interface QuoteLine {
  kind: "accommodation" | "extra_guest" | "cleaning" | "other" | "discount";
  label: string;
  amountKobo: number;
}

export interface QuoteSnapshot {
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  currency: "NGN";
  accommodationKobo: number;
  extrasKobo: number;
  cleaningKobo: number;
  discountKobo: number;
  totalKobo: number;
  refundableDepositKobo: number;
  depositIncludedInTotal: false;
  perNight: Array<{ night: string; rateKobo: number; source: string }>;
  lines: QuoteLine[];
  appliedRules: Array<{ label: string; priority: number }>;
  stayRules: { minStayNights: number; maxStayNights: number | null };
}

export interface CancellationPolicy {
  /** Days before check-in during which free cancellation applies. */
  freeCancellationDays: number;
  /** Percent of accommodation retained when cancelled after the free window. */
  lateCancellationRetainedPct: number;
  /** When true, no refund of accommodation at all after the free window. */
  nonRefundable: boolean;
}

export const DEFAULT_CANCELLATION_POLICY: CancellationPolicy = {
  freeCancellationDays: 2,
  lateCancellationRetainedPct: 100,
  nonRefundable: false,
};

const KOBO_PER_NIGHT_FALLBACK = 0;

function specificity(rule: PricingRuleLike): number {
  const hasStart = Boolean(rule.startDate);
  const hasEnd = Boolean(rule.endDate);
  if (hasStart && hasEnd) return 2;
  if (hasStart || hasEnd) return 1;
  return 0;
}

function ruleAppliesToNight(rule: PricingRuleLike, night: string): boolean {
  return inRange(night, rule.startDate ?? null, rule.endDate ?? null);
}

function ruleHasRate(rule: PricingRuleLike): boolean {
  return (
    (typeof rule.nightlyKobo === "number" && rule.nightlyKobo >= 0) ||
    (typeof rule.weekendNightlyKobo === "number" && rule.weekendNightlyKobo >= 0)
  );
}

/**
 * Resolve the nightly rate for one night. Deterministic: among applicable
 * rules that carry a rate, the highest priority wins; ties break on
 * specificity, then on the lexicographically smaller label for stability.
 */
export function resolveNightRate(
  listing: ListingPricingLike,
  rules: PricingRuleLike[],
  night: string
): { rateKobo: number; source: string } {
  const weekend = isWeekendNight(night);
  const applicable = rules.filter((r) => ruleAppliesToNight(r, night) && ruleHasRate(r));
  applicable.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    const s = specificity(b) - specificity(a);
    if (s !== 0) return s;
    return String(a.label ?? "").localeCompare(String(b.label ?? ""));
  });
  for (const rule of applicable) {
    const rate = weekend ? rule.weekendNightlyKobo : rule.nightlyKobo;
    if (typeof rate === "number" && rate >= 0) {
      return { rateKobo: rate, source: `rule:${rule.label ?? rule.priority}` };
    }
  }
  const base = weekend
    ? (listing.weekendNightlyKobo ?? listing.baseNightlyKobo ?? KOBO_PER_NIGHT_FALLBACK)
    : (listing.baseNightlyKobo ?? KOBO_PER_NIGHT_FALLBACK);
  return { rateKobo: base, source: weekend ? "listing:weekend" : "listing:base" };
}

export interface StayRuleOutcome {
  minStayNights: number;
  maxStayNights: number | null;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  extraGuestFeeKobo: number;
  cleaningFeeKobo: number;
}

/**
 * Resolve the stay rules for a stay: the STRICTEST applicable value wins
 * (highest minStay, lowest maxStay, any closed flag, highest fees).
 */
export function resolveStayRules(
  listing: ListingPricingLike,
  rules: PricingRuleLike[],
  checkIn: string,
  checkOut: string,
  nights: number
): StayRuleOutcome {
  let minStay = listing.minStayNights ?? 1;
  let maxStay: number | null = listing.maxStayNights ?? null;
  let closedArrival = false;
  let closedDeparture = false;
  let extraGuestFee = listing.extraGuestFeeKobo ?? 0;
  let cleaning = listing.cleaningFeeKobo ?? 0;

  for (const rule of rules) {
    const touchesStay =
      inRange(checkIn, rule.startDate ?? null, rule.endDate ?? null) ||
      inRange(checkOut, rule.startDate ?? null, rule.endDate ?? null) ||
      // A rule whose window overlaps any occupied night also applies.
      enumerateNights(checkIn, checkOut).some((n) => ruleAppliesToNight(rule, n));
    if (!touchesStay) continue;
    if (typeof rule.minStayNights === "number" && rule.minStayNights > minStay) {
      minStay = rule.minStayNights;
    }
    if (typeof rule.maxStayNights === "number") {
      maxStay = maxStay === null ? rule.maxStayNights : Math.min(maxStay, rule.maxStayNights);
    }
    if (rule.closedToArrival === true) closedArrival = true;
    if (rule.closedToDeparture === true) closedDeparture = true;
    if (typeof rule.extraGuestFeeKobo === "number" && rule.extraGuestFeeKobo > extraGuestFee) {
      extraGuestFee = rule.extraGuestFeeKobo;
    }
    if (typeof rule.cleaningFeeKobo === "number" && rule.cleaningFeeKobo > cleaning) {
      cleaning = rule.cleaningFeeKobo;
    }
  }
  void nights;
  return {
    minStayNights: minStay,
    maxStayNights: maxStay,
    closedToArrival: closedArrival,
    closedToDeparture: closedDeparture,
    extraGuestFeeKobo: extraGuestFee,
    cleaningFeeKobo: cleaning,
  };
}

export class QuoteValidationError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/**
 * Compute the full quote for a stay. Throws QuoteValidationError with a stable
 * code the UI can map to a safe guest-facing message.
 */
export function computeQuote(
  listing: ListingPricingLike,
  rules: PricingRuleLike[],
  checkIn: string,
  checkOut: string,
  guests: number,
  policy: CancellationPolicy = DEFAULT_CANCELLATION_POLICY
): QuoteSnapshot {
  if (!Number.isInteger(guests) || guests <= 0) {
    throw new QuoteValidationError("INVALID_GUESTS", "Guest count must be a positive whole number.");
  }
  let nights: number;
  let nightList: string[];
  try {
    nights = diffNights(checkIn, checkOut);
    nightList = enumerateNights(checkIn, checkOut);
  } catch (e) {
    throw new QuoteValidationError("INVALID_STAY", (e as Error).message);
  }
  const stay = resolveStayRules(listing, rules, checkIn, checkOut, nights);
  if (nights < stay.minStayNights) {
    throw new QuoteValidationError("MIN_STAY", `This stay requires at least ${stay.minStayNights} night(s).`);
  }
  if (stay.maxStayNights !== null && nights > stay.maxStayNights) {
    throw new QuoteValidationError("MAX_STAY", `This stay allows at most ${stay.maxStayNights} night(s).`);
  }
  if (stay.closedToArrival) {
    throw new QuoteValidationError("CLOSED_ARRIVAL", "Arrivals are closed for these dates.");
  }
  if (stay.closedToDeparture) {
    throw new QuoteValidationError("CLOSED_DEPARTURE", "Departures are closed for these dates.");
  }
  if (listing.maxGuests !== null && listing.maxGuests !== undefined && guests > listing.maxGuests) {
    throw new QuoteValidationError("MAX_GUESTS", `This accommodation hosts up to ${listing.maxGuests} guests.`);
  }

  const perNight = nightList.map((night) => resolveNightRate(listing, rules, night));
  const accommodationKobo = perNight.reduce((sum, n) => sum + n.rateKobo, 0);

  const lines: QuoteLine[] = [
    {
      kind: "accommodation",
      label: `${nights} night${nights === 1 ? "" : "s"} accommodation`,
      amountKobo: accommodationKobo,
    },
  ];

  // Weekly discount: applied when the stay is a whole multiple of 7 nights and
  // a rule (or none) carries a percentage — deterministic, rounded down to kobo.
  const discountRule = rules
    .filter((r) => typeof r.weeklyDiscountPct === "number" && (r.weeklyDiscountPct as number) > 0)
    .sort((a, b) => b.priority - a.priority)[0];
  let discountKobo = 0;
  if (discountRule && nights >= 7) {
    const weeks = Math.floor(nights / 7);
    // Weekly discount: the percentage applies to the accommodation cost of the
    // FULL weeks only — computed proportionally on the exact accommodation
    // kobo (no per-night rounding drift): pct × (weeks×7/nights).
    const fullWeekNights = weeks * 7;
    discountKobo = Math.floor((accommodationKobo * (discountRule.weeklyDiscountPct as number) * fullWeekNights) / (nights * 100));
    if (discountKobo > 0) {
      lines.push({
        kind: "discount",
        label: `Weekly discount (${discountRule.weeklyDiscountPct}%, ${weeks} week${weeks === 1 ? "" : "s"})`,
        amountKobo: -discountKobo,
      });
    }
  }

  const threshold = listing.extraGuestThreshold ?? 1;
  const chargeableGuests = Math.max(0, guests - threshold);
  const extraGuestKobo = chargeableGuests > 0 ? stay.extraGuestFeeKobo * chargeableGuests * nights : 0;
  if (extraGuestKobo > 0) {
    lines.push({
      kind: "extra_guest",
      label: `Extra guest (${chargeableGuests} × ${nights} night${nights === 1 ? "" : "s"})`,
      amountKobo: extraGuestKobo,
    });
  }

  let cleaningKobo = stay.cleaningFeeKobo;
  if (cleaningKobo > 0) {
    lines.push({ kind: "cleaning", label: "Cleaning fee", amountKobo: cleaningKobo });
  }

  const extrasKobo = extraGuestKobo;
  const totalKobo = Math.max(0, accommodationKobo - discountKobo + extrasKobo + cleaningKobo);
  const refundableDepositKobo = listing.refundableDepositKobo ?? 0;

  return {
    checkIn,
    checkOut,
    nights,
    guests,
    currency: "NGN",
    accommodationKobo,
    extrasKobo,
    cleaningKobo,
    discountKobo,
    totalKobo,
    refundableDepositKobo,
    depositIncludedInTotal: false,
    perNight: perNight.map((p, i) => ({ night: nightList[i], rateKobo: p.rateKobo, source: p.source })),
    lines,
    appliedRules: rules
      .filter((r) => nightList.some((n) => ruleAppliesToNight(r, n)))
      .map((r) => ({ label: String(r.label ?? ""), priority: r.priority })),
    stayRules: { minStayNights: stay.minStayNights, maxStayNights: stay.maxStayNights },
  };
}

export interface RefundOutcome {
  refundAccommodationKobo: number;
  retainAccommodationKobo: number;
  releaseNights: boolean;
  reason: string;
}

/**
 * Cancellation refund calculation. Deposits are handled separately by the
 * deposit workflow — this function only deals with accommodation money.
 */
export function computeCancellationRefund(
  quote: Pick<QuoteSnapshot, "accommodationKobo" | "checkIn">,
  policy: CancellationPolicy,
  todayISO: string,
  opts: { operatorReleaseOverride?: boolean } = {}
): RefundOutcome {
  const nightsToArrival = diffNights(todayISO, quote.checkIn);
  const paidAccommodation = quote.accommodationKobo;
  if (policy.nonRefundable) {
    return {
      refundAccommodationKobo: 0,
      retainAccommodationKobo: paidAccommodation,
      releaseNights: opts.operatorReleaseOverride === true,
      reason: "non_refundable_rate",
    };
  }
  if (nightsToArrival >= policy.freeCancellationDays) {
    return {
      refundAccommodationKobo: paidAccommodation,
      retainAccommodationKobo: 0,
      releaseNights: true,
      reason: "free_cancellation_window",
    };
  }
  const retain = Math.floor((paidAccommodation * policy.lateCancellationRetainedPct) / 100);
  const refund = paidAccommodation - retain;
  return {
    refundAccommodationKobo: refund,
    retainAccommodationKobo: retain,
    // Retained-charge cancellations keep the nights blocked until closeout so
    // the operator is protected; an operator override may release them.
    releaseNights:
      retain === 0 || opts.operatorReleaseOverride === true,
    reason:
      retain === 0
        ? "late_cancellation_no_retention"
        : "late_cancellation_retained",
  };
}

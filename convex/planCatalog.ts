import { resolveShortletExpectedKobo } from "./shortletTiers";

/**
 * SERVER-SIDE PLAN PRICE CATALOGUE — the single money-truth for card payments.
 *
 * SECURITY CONTEXT (security-hardening programme, workstream "money integrity"):
 * before this file existed, the Paystack card path (initiateClientPayment →
 * subscriptionRequests row → completePaystackPayment webhook →
 * activateFirmSubscription) trusted the CALLER-SUPPLIED amount end to end.
 * A tampered client could ask Paystack to charge ₦1 with plan:'Enterprise'
 * and the signature-verified webhook would still flip the firm's tier,
 * because NOTHING in the settlement chain knew what a plan actually costs.
 *
 * The add-on settlement path (myFunctions.expectedAddonAmount) has had a
 * server-side catalogue with an underpayment guard since its launch; this
 * file gives the invoice + subscription paths the same guarantee.
 *
 * SOURCES OF TRUTH — the prices below MIRROR the user-facing definitions in
 * `src/constants/tiers.ts` (Vega: Growth ₦45,000/mo ₦432,000/yr; Pro
 * ₦80,000/mo ₦768,000/yr — Atrium COMMERCIAL RESET 2026-12-22: Starter
 * ₦29,000/mo ₦290,000/yr; Growth ₦78,000/mo ₦780,000/yr; Pro ₦195,000/mo
 * ₦1,950,000/yr — Komplete: ₦2,500,000/yr annual-only). If marketing
 * reprices, BOTH files change in the same commit; the webhook enforces THIS
 * file, not the frontend. The parity is PINNED by
 * tests/unit/atriumCommercialReset.test.ts — a drift fails CI, not a customer.
 *
 * MONEY UNITS: every figure is an exact integer in Naira. Comparison
 * against Paystack happens in KOBO (×100 — exact in float64 for these
 * magnitudes). No floats, no rounding, no string parsing.
 */

type PlanPrices = { monthly: number | null; annual: number | null };

// Plan strings are the DB `subscriptionPlan` / `requestedPlan` values
// (Vega and Atrium share the Core/Growth/Pro ids — the firm's `product`
// field disambiguates which price matrix applies).
const VEGA_PLANS: Record<string, PlanPrices> = {
  Core: { monthly: 0, annual: 0 },
  Growth: { monthly: 45000, annual: 432000 },
  Pro: { monthly: 80000, annual: 768000 },
  // Enterprise is CUSTOM-QUOTED (tiers.ts: monthlyPrice/annualPrice null,
  // requiresSetupFee). It must never be self-serve payable: there is no
  // catalogue price a webhook could verify, so both the initiate path and
  // the webhook reject it and route the buyer to the founder-approved
  // bank-transfer path instead.
  Enterprise: { monthly: null, annual: null },
};

const ATRIUM_PLANS: Record<string, PlanPrices> = {
  // COMMERCIAL RESET 2026-12-22: annual upfront is the PRIMARY commercial
  // model; monthly remains the deliberate alternative at annual ÷ 10.
  Core: { monthly: 29000, annual: 290000 },
  Growth: { monthly: 78000, annual: 780000 },
  Pro: { monthly: 195000, annual: 1950000 },
};

// Komplete is a single flat-rate tier — ₦2.5M/yr, ANNUAL ONLY (tiers.ts:32).
const KOMPLETE_PLANS: Record<string, PlanPrices> = {
  Komplete: { monthly: null, annual: 2500000 },
};

export type ProductHint = 'legal' | 'property' | 'unified' | 'komplete' | 'shortlet' | null | undefined;

// ATRIUM SHORTLET (ADR-0008 D5/D6): the figures mirror convex/shortletTiers.ts
// (the single home) and are DRAFT — pricing is not approved. resolveShortlet-
// ExpectedKobo returns null while SHORTLET_PRICING_APPROVED is unset, so the
// self-serve card path fail-closes for Shortlet plans. These constants exist so
// the catalogue shape is complete; they are NOT sellable.
const SHORTLET_PLANS: Record<string, PlanPrices> = {
  Starter: { monthly: 45000, annual: 450000 },
  Growth: { monthly: 95000, annual: 950000 },
  Portfolio: { monthly: 190000, annual: 1900000 },
  Enterprise: { monthly: null, annual: null },
};

function matrixFor(product: ProductHint, plan: string): Record<string, PlanPrices> {
  if (plan === 'Komplete') return KOMPLETE_PLANS;
  if (product === 'shortlet') return SHORTLET_PLANS;
  if (product === 'property') return ATRIUM_PLANS;
  if (product === 'unified' || product === 'komplete') return KOMPLETE_PLANS;
  return VEGA_PLANS;
}

/**
 * Resolve the minimum acceptable settlement amount (in KOBO) for a plan.
 *
 * Returns null when the plan/interval combination has NO verifiable price
 * (unknown plan, unknown product, custom-quoted Enterprise, Komplete on
 * monthly billing). Callers must treat null as REJECT — never as "any
 * amount is fine".
 */
export function resolveExpectedPlanKobo(
  product: ProductHint,
  plan: string,
  billingInterval: string | null | undefined
): number | null {
  // SHORTLET PRICING GATE: while pricing is unapproved there is NO verifiable
  // Shortlet price — reject rather than trust any amount (fail-closed).
  if (product === 'shortlet') {
    return resolveShortletExpectedKobo(plan, billingInterval);
  }
  const matrix = matrixFor(product, String(plan || ''));
  const prices = matrix[String(plan || '')];
  if (!prices) return null;
  const interval = billingInterval === 'monthly' ? 'monthly' : 'annual';
  const ngn = prices[interval];
  if (ngn === null || ngn === undefined || !Number.isInteger(ngn)) return null;
  return ngn * 100; // kobo — exact integer arithmetic
}

/**
 * Naira convenience for the INITIATE path: the amount the client must be
 * charged, straight from the catalogue. Null ⇒ reject at initiation.
 */
export function resolveExpectedPlanNgn(
  product: ProductHint,
  plan: string,
  billingInterval: string | null | undefined
): number | null {
  const kobo = resolveExpectedPlanKobo(product, plan, billingInterval);
  return kobo === null ? null : kobo / 100;
}

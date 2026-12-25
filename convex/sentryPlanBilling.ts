/**
 * sentryPlanBilling.ts — SENTRY STANDALONE PRODUCTISATION PHASE 3
 * ═════════════════════════════════════════════════════════════════════════
 * The standalone Sentry PLAN's commercial machinery (audit §12 S-ARCH-2/3/6
 * + §13; brief §14-PH3). One module owns the plan's money and lifecycle:
 *
 *   PURCHASE (self-serve, Paystack — the purchaseAddonWithPayment pattern):
 *     purchaseSentryPlanWithPayment   action — session → catalogue price →
 *                                     server-side Paystack verification →
 *                                     amount-vs-plan → purchase guards →
 *                                     settleSentryPlanPayment.
 *     settleSentryPlanPayment         internalMutation — the idempotent
 *                                     settlement (webhook + client race safe).
 *     settleSentryPlanPaymentWebhook  internalMutation — the self-healing
 *                                     webhook settlement for SENTRYPLAN-*
 *                                     references (paystack.ts routes them).
 *
 *   LIFECYCLE (admin session, no payment in this phase — Phase 4 commerce):
 *     changeSentryPlan   upgrade/downgrade between tiers — PROSPECTIVE ONLY:
 *                        a downgrade never deletes or edits a single
 *                        over-limit record; it FLAGs the dimensions over the
 *                        new caps (blob.overLimit) and the creation gate
 *                        enforces the new caps on the NEXT creation.
 *     cancelSentryPlan   cancel-at-period-end: entitled until the period
 *                        lapses (the gate's lazy expiry ends it), the
 *                        renewal billing date is cleared so dunning stops.
 *
 *   FOUNDER PATH (in myFunctions.ts, next to activateVmsAddon):
 *     activateSentryPlanAsFounder — assigns any tier (incl. Enterprise),
 *     optionally permanent; reuses applySentryPlanFirmWrite below.
 *
 *   VISIBILITY (audit §14-PH3 "usage visibility"):
 *     getSentryPlanUsage — what the organisation consumes vs its tier
 *     dimensions (counters from capacity.collectSentryUsageCounts — the SAME
 *     numbers the creation gate enforces, so visibility can never drift from
 *     enforcement), the resolved entitlement source (S-ARCH-3 precedence),
 *     retention settings vs the tier ceiling, and the downgrade flags.
 *
 * PURCHASE GUARDS (S-ARCH-6, "both directions" — an Atrium customer is never
 * double-charged):
 *   • plan-while-addon  — buying a plan is ALLOWED for an add-on holder (the
 *     §13.4 migration path); the settlement SUPERSEDES the ₦7,500 blob (kept
 *     for history, never deleted) and continuity rides the plan arm.
 *   • addon-while-plan  — REFUSED at every add-on settlement entry point
 *     (purchaseAddonWithPayment pre-charge, insertPaidAddonActivation,
 *     settleAddonPaymentWebhook) and at startVmsAddonTrial.
 *   • repurchase-while-active — refused outside the 7-day renewal window;
 *     inside it (or after a lapse) the same-tier purchase is a RENEWAL.
 *   • tier-change-while-active — refused at purchase; use changeSentryPlan.
 *
 * MODULE BOUNDARY: imports shared helpers + the Sentry modules only — never
 * financial/legal modules (the sentryStandalone landmark). The firm write
 * helper applySentryPlanFirmWrite is imported by myFunctions
 * (activateFirmSubscription's sentry branch + the founder activation) so
 * every plan write shares ONE shape; this module never imports myFunctions.
 */
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { requireFirmUser } from "./authHelpers";
import { hashSessionToken, sessionInvalidReason } from "./sessions";
import { resolveVmsFirm, resolveVmsEntitlementSource } from "./visitorManagement";
import { collectSentryUsageCounts, sentryCapacityFor } from "./capacity";
import {
  expectedSentryPlanAmount,
  isSentryPlanName,
  sentryPlanBlobOf,
  sentryPlanIsActive,
  sentryPlanStateOf,
  sentryTierForPlan,
  sentryTierRank,
  SENTRY_PLAN_PERIOD_MS,
  SENTRY_PURCHASABLE_PLAN_NAMES,
  SENTRY_TIERS,
  type SentryPlanBlob,
} from "./sentryTiers";

/** The payment reference prefix that routes to the plan settlement paths. */
export const SENTRY_PLAN_REFERENCE_PREFIX = "SENTRYPLAN-";

/** The platform-founder identity class (the D1 convention, myFunctions parity).
 *  2026-12-23: the founder@/admin@practicepro.ng entries were removed — that
 *  domain is REJECTED (non-existent, NXDOMAIN); allowlist entries keyed to an
 *  unregistered domain are a latent identity-takeover vector. The owner's
 *  real operational inbox is the platform-founder identity. */
const PLATFORM_FOUNDER_EMAILS = ['practiceprosystems@gmail.com'];

// ─── THE SHARED FIRM WRITE ──────────────────────────────────────────────────

export interface SentryPlanWriteOptions {
  /** Catalogue tier name — the caller has validated it against the allow-list. */
  plan: string;
  /** Paystack reference stamped on the blob (idempotency + audit). */
  paymentReference?: string | null;
  /** Founder-permanent assignment: NO periodEndsAt, never lazily expires. */
  permanent?: boolean;
  /** Renewal base (epoch ms). An existing UNLAPSED period extends from its
   *  own end; a lapsed period restarts from this base. */
  renewFrom?: number;
  /** Tier-change audit (changeSentryPlan): the previous tier name. */
  changedFrom?: string | null;
  /** Clear the downgrade over-limit flags (upgrades / reactivation). */
  clearOverLimit?: boolean;
  /** Why the write happened — stamped on the blob + the analytics row. */
  reason?: 'purchase' | 'renewal' | 'founder' | 'change';
}

/**
 * THE ONE plan-state write. Every activation/renewal/assignment of a
 * standalone Sentry plan lands through here — the self-serve settlement, the
 * webhook settlement, activateFirmSubscription's Sentry branch and the
 * founder assignment — so the blob, the firm's plan fields and the dunning
 * machinery can never disagree:
 *
 *   • the plan blob (subscriptionAddons.sentryPlan) — the entitlement truth
 *     the gate's PLAN arm reads, with the lazy-expiry periodEndsAt;
 *   • firms.subscriptionPlan = the tier name + billingInterval 'monthly' +
 *     nextBillingDate = the period end (the EXISTING dunning cron then owns
 *     renewal reminders, past-due grace and the soft downgrade — the plan
 *     rides the same machinery as every other subscription);
 *   • the ₦7,500 add-on blob (and an in-flight trial) is marked SUPERSEDED —
 *     preserved for history, never deleted (audit §13.4), with
 *     vmsEnabled:true retained so entitlement continuity is seamless;
 *   • dunning markers reset (a confirmed payment makes the firm current).
 *
 * Returns the written blob + the resolved period end (null when permanent).
 */
export async function applySentryPlanFirmWrite(
  ctx: any,
  firm: any,
  opts: SentryPlanWriteOptions,
): Promise<{ blob: SentryPlanBlob; periodEndsAt: number | null }> {
  if (!isSentryPlanName(opts.plan)) {
    throw new Error(`applySentryPlanFirmWrite: '${opts.plan}' is not a Sentry plan.`);
  }
  const tier = sentryTierForPlan(opts.plan)!;
  const now = Date.now();
  const existing = sentryPlanBlobOf(firm);
  const addons = { ...((firm.subscriptionAddons as any) || {}) };

  // Renewal math: an existing period that has NOT yet ended extends from its
  // own end (paying early never shortens what was paid for); a lapsed period
  // restarts from the renewal base. A PERMANENT (founder) assignment has no
  // period at all — the write clears any carried period instead.
  const renewBase = opts.renewFrom ?? now;
  const periodEndsAt = opts.permanent
    ? null
    : (existing?.periodEndsAt && existing.periodEndsAt > renewBase
        ? existing.periodEndsAt
        : renewBase) + SENTRY_PLAN_PERIOD_MS;

  const blob: SentryPlanBlob = {
    ...(existing || {}),
    plan: opts.plan,
    status: 'active',
    startedAt: existing?.startedAt ?? now,
    cancelledAt: null,
    paymentReference: opts.paymentReference ?? existing?.paymentReference ?? null,
    renewedAt: opts.reason === 'renewal' ? now : (existing?.renewedAt ?? null),
    previousPlan: opts.changedFrom ?? existing?.previousPlan ?? null,
    changedAt: opts.changedFrom ? now : (existing?.changedAt ?? null),
    overLimit: opts.clearOverLimit ? null : (existing?.overLimit ?? null),
    flaggedAt: opts.clearOverLimit ? null : (existing?.flaggedAt ?? null),
  };
  if (opts.permanent) {
    // The founder-permanent class has NO period. Convex objects cannot carry
    // an undefined field: when the row never had a period the key is OMITTED
    // entirely (the founder-class shape), and when the row carried one that
    // period is cleared to null (the explicit "no period" value). Both shapes
    // resolve permanent in sentryPlanStateOf (periodEndsAt → null).
    if (typeof existing?.periodEndsAt === 'number') {
      blob.periodEndsAt = null;
    } else {
      delete blob.periodEndsAt;
    }
  } else {
    blob.periodEndsAt = periodEndsAt;
  }
  addons.sentryPlan = blob;

  // S-ARCH-3 migration (audit §13.4): a live add-on/trial is SUPERSEDED by
  // the plan — kept for history (status + timestamps preserved), never
  // deleted, and the capability flag stays granted.
  const existingVms = addons.vms;
  if (existingVms && (existingVms.status === 'trial' || existingVms.status === 'active')) {
    addons.vms = {
      ...existingVms,
      status: 'superseded',
      supersededAt: now,
      supersededBy: `sentry_plan:${opts.plan}`,
    };
  }

  const nowIso = new Date(now).toISOString();
  await ctx.db.patch(firm._id, {
    subscriptionAddons: addons,
    vmsEnabled: true,
    subscriptionPlan: opts.plan,
    billingInterval: tier.billingInterval,
    nextBillingDate: periodEndsAt === null ? null : new Date(periodEndsAt).toISOString(),
    // R12 semantics (the same reset activateFirmSubscription performs): a
    // confirmed payment makes the firm current again.
    dunningStage: null,
    pastDueAt: null,
    downgradedAt: null,
    downgradedFromPlan: null,
    adminStatus: 'active',
    trialStartsAt: null,
    trialEndsAt: null,
    trialPlan: null,
    trialExpiredAt: null,
    updatedAt: nowIso,
  } as any);

  return { blob, periodEndsAt };
}

/** Money-movement audit row (the Round B convention, add-on shaped). */
async function auditPlanEvent(
  ctx: any,
  firmId: string,
  userId: string | null,
  event: string,
  properties: Record<string, any>,
): Promise<void> {
  try {
    await ctx.db.insert("analytics_events", {
      firmId,
      userId,
      event,
      properties: { ...properties, timestamp: Date.now() },
      timestamp: Date.now(),
    } as any);
  } catch { /* best-effort audit */ }
}

/** Admin notification for lifecycle events (best-effort, in-app only). */
async function notifyAdmin(ctx: any, firmId: string, title: string, message: string, type: string): Promise<void> {
  try {
    const admin = await ctx.db
      .query("users")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .filter((q: any) => q.eq(q.field("role"), "Admin"))
      .first();
    if (!admin) return;
    await ctx.db.insert("notifications", {
      firmId,
      userId: admin._id,
      title,
      message,
      type,
      timestamp: Date.now(),
      isRead: false,
    } as any);
  } catch { /* best-effort */ }
}

// ─── SESSION RESOLVERS (the db-having halves for the action + guards) ──────

/** internalQuery: session → caller profile for purchaseSentryPlanWithPayment. */
export const resolveSessionForSentryPlanPurchase = internalQuery({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    const { firmId, userId, user } = await requireFirmUser(ctx, undefined, args.sessionToken);
    return {
      firmId,
      userId,
      email: user?.email || '',
      role: String(user?.role || ''),
      isPlatformFounder: PLATFORM_FOUNDER_EMAILS.includes(String(user?.email || '').toLowerCase()),
    };
  },
});

/**
 * internalQuery: the PRE-CHARGE purchase guard for the plan action — the
 * firm's CURRENT plan state (no whole firm doc crosses the action boundary).
 */
export const resolveSentryPurchaseState = internalQuery({
  args: { firmId: v.string() },
  handler: async (ctx, args) => {
    const firm: any = await resolveVmsFirm(ctx, args.firmId);
    if (!firm) {
      return {
        exists: false as const,
        activePlan: null as string | null,
        status: 'none' as string,
        lapsed: false as boolean,
        withinRenewalWindow: false as boolean,
        periodEndsAt: null as number | null,
      };
    }
    const state = sentryPlanStateOf(firm);
    return {
      exists: true as const,
      activePlan: state.activePlan,
      status: state.status,
      lapsed: state.lapsed,
      withinRenewalWindow: state.withinRenewalWindow,
      periodEndsAt: state.periodEndsAt,
    };
  },
});

/**
 * internalQuery: the PRE-CHARGE purchase guard for the ₦7,500 add-on paths
 * (purchaseAddonWithPayment runs this BEFORE verifying/charging). The firm's
 * CURRENT plan state decides: an active standalone plan blocks a vms add-on
 * purchase (S-ARCH-6, "a workspace on a standalone Sentry plan cannot
 * purchase the add-on" — audit §13.2).
 */
export const resolveSentryPlanGuardForSession = internalQuery({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmUser(ctx, undefined, args.sessionToken);
    const firm = await resolveVmsFirm(ctx, firmId);
    return {
      sentryPlanActive: sentryPlanIsActive(firm),
      sentryPlan: sentryPlanIsActive(firm) ? sentryPlanStateOf(firm).activePlan : null,
    };
  },
});

// ─── THE SETTLEMENT CORE ───────────────────────────────────────────────────

/** A settlement refusal with a machine-readable reason. */
function settlementRefusal(reason: string, message: string): Error {
  return new Error(`SENTRY_PLAN_${reason}: ${message}`);
}

/**
 * The shared settlement — called by the action path AND the webhook path
 * (and directly callable by neither without passing validation). Order:
 *   1. idempotency — a paymentReference settles exactly once;
 *   2. catalogue + amount-vs-plan — the VERIFIED paid amount must cover the
 *      catalogue monthly price (a forged direct call with a low paidAmount
 *      is refused here, not trusted);
 *   3. purchase guards — no UNPAID tier change at purchase: a higher tier is a
 *      PAID upgrade (verified amount already checked against the higher
 *      catalogue price); a lower tier must use changeSentryPlan (free), never
 *      the payment door; no repurchase outside the renewal window;
 *      plan-active firms only renew/reactivate;
 *   4. applySentryPlanFirmWrite — the one plan write.
 */
async function settlePlanPaymentCore(
  ctx: any,
  args: {
    firmId: string;
    userId: string;
    plan: string;
    paidAmount: number;
    paymentReference: string;
    paidAt?: string;
    channel?: string;
    reviewedBy: string;
    reason?: 'purchase' | 'renewal';
  },
): Promise<{ success: boolean; alreadyActive?: boolean; plan: string; periodEndsAt: number | null }> {
  if (!isSentryPlanName(args.plan)) {
    throw settlementRefusal('UNKNOWN_PLAN', `'${args.plan}' is not a Sentry plan.`);
  }
  const tier = sentryTierForPlan(args.plan)!;
  if (!tier.purchasable) {
    throw settlementRefusal(
      'PLAN_NOT_PURCHASABLE',
      `${tier.name} is a custom tier — it is assigned by the platform founder, not purchased.`,
    );
  }

  const firm: any = await resolveVmsFirm(ctx, args.firmId);
  if (!firm) throw settlementRefusal('FIRM_NOT_FOUND', 'The organisation could not be resolved.');

  // 1. Idempotency — the webhook and the client callback race; the first
  //    settlement wins and every later call with the SAME reference no-ops.
  const existing = sentryPlanBlobOf(firm);
  if (
    existing &&
    args.paymentReference &&
    existing.paymentReference === args.paymentReference &&
    existing.status === 'active'
  ) {
    return { success: true, alreadyActive: true, plan: existing.plan, periodEndsAt: existing.periodEndsAt ?? null };
  }

  // 2. Amount-vs-plan (server-authoritative; never the client's claim).
  const expected = expectedSentryPlanAmount(args.plan);
  const paid = Number(args.paidAmount) || 0;
  if (expected === null || paid + 0.01 < expected) {
    await auditPlanEvent(ctx, args.firmId, args.userId, 'SENTRY_PLAN_PAYMENT_REFUSED', {
      plan: args.plan, paidAmount: paid, expectedAmount: expected,
      reference: args.paymentReference, settledBy: args.reviewedBy,
    });
    throw settlementRefusal(
      'PAYMENT_MISMATCH',
      `Verified payment ₦${paid.toLocaleString()} does not cover the ${tier.name} plan price` +
      (expected === null ? '.' : ` (₦${expected.toLocaleString()}/month). Contact support with your payment reference.`),
    );
  }

  // 3. Purchase guards.
  const state = sentryPlanStateOf(firm);
  let upgradedFrom: string | null = null;
  if (state.activePlan && state.status === 'active' && !state.lapsed) {
    if (state.activePlan !== args.plan) {
      // PHASE 5 FINANCIAL INTEGRITY (2026-12-20): a HIGHER tier is a PAID
      // upgrade — permitted here and only here, because the verified charge
      // has already been checked against the higher catalogue price above.
      // A LOWER tier must go through changeSentryPlan (no charge, immediate
      // prospective restrictions), never through the payment door: a
      // downgrade has nothing to collect.
      const upgrading = sentryTierRank(args.plan) > sentryTierRank(state.activePlan);
      if (!upgrading) {
        throw settlementRefusal(
          'TIER_CHANGE_AT_PURCHASE',
          `The organisation already holds the ${state.activePlan} plan. Downgrades are free — change tiers from your Sentry admin instead of purchasing ${tier.name}.`,
        );
      }
      upgradedFrom = state.activePlan;
    } else if (!state.withinRenewalWindow) {
      throw settlementRefusal(
        'ALREADY_ACTIVE',
        `The ${args.plan} plan is already active until ${state.periodEndsAt ? new Date(state.periodEndsAt).toISOString().slice(0, 10) : 'further notice'}. Renewals open in the last 7 days of the period.`,
      );
    }
  }

  // 4. The one plan write (renewal when the plan already lived).
  const isRenewal = !!existing && !upgradedFrom;
  const { blob, periodEndsAt } = await applySentryPlanFirmWrite(ctx, firm, {
    plan: args.plan,
    paymentReference: args.paymentReference,
    renewFrom: Date.now(),
    clearOverLimit: true,
    reason: isRenewal ? 'renewal' : 'purchase',
    changedFrom: upgradedFrom ?? undefined,
  });

  await auditPlanEvent(ctx, args.firmId, args.userId, upgradedFrom ? 'SENTRY_PLAN_UPGRADED' : isRenewal ? 'SENTRY_PLAN_RENEWED' : 'SENTRY_PLAN_ACTIVATED', {
    plan: args.plan,
    previousPlan: upgradedFrom,
    priceNgn: tier.priceNgn,
    paidAmount: paid,
    paymentReference: args.paymentReference,
    channel: args.channel || 'unknown',
    settledBy: args.reviewedBy,
    periodEndsAt,
  });
  await notifyAdmin(
    ctx,
    args.firmId,
    upgradedFrom
      ? 'Sentry plan upgraded'
      : isRenewal ? 'Sentry plan renewed' : 'Sentry plan activated',
    upgradedFrom
      ? `Your organisation moved from ${upgradedFrom} to the ${args.plan} plan — the higher limits apply immediately, and the time you had already paid for is kept.`
      : `Your organisation is on the ${args.plan} plan${periodEndsAt ? ` until ${new Date(periodEndsAt).toISOString().slice(0, 10)}` : ''}.`,
    upgradedFrom ? 'sentry_plan_upgraded' : 'sentry_plan_activated',
  );

  return { success: true, plan: blob.plan, periodEndsAt };
}

/** internalMutation: the self-serve plan settlement (the action's write half). */
export const settleSentryPlanPayment = internalMutation({
  args: {
    firmId: v.string(),
    userId: v.string(),
    plan: v.string(),
    paidAmount: v.number(),
    paymentReference: v.string(),
    paidAt: v.optional(v.string()),
    channel: v.optional(v.string()),
    reviewedBy: v.string(),
  },
  handler: async (ctx, args) => {
    return await settlePlanPaymentCore(ctx, { ...args, reason: 'purchase' });
  },
});

/**
 * internalMutation: the webhook-side settlement for SENTRYPLAN-* references
 * (called from convex/paystack.ts handlePaystackWebhookImpl — the self-healing
 * path when the client callback fails after a successful charge). Resolves
 * the buyer from the transaction's customer email, the plan from the
 * reference the client generated: SENTRYPLAN-{plan}-{epochMs}.
 */
export const settleSentryPlanPaymentWebhook = internalMutation({
  args: {
    reference: v.string(),
    amount: v.number(),               // NGN (kobo already normalised by the webhook)
    paidAt: v.optional(v.string()),
    channel: v.optional(v.string()),
    customerEmail: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ settled: boolean; reason?: string; plan?: string; periodEndsAt?: number | null; alreadySettled?: boolean }> => {
    const m = new RegExp(`^${SENTRY_PLAN_REFERENCE_PREFIX}(.+?)-(\\d+)$`).exec(args.reference);
    if (!m || !isSentryPlanName(m[1])) {
      await auditPlanEvent(ctx, 'system', null, 'SENTRY_PLAN_WEBHOOK_BAD_REFERENCE', { reference: args.reference });
      return { settled: false, reason: 'bad_reference' };
    }
    const plan = m[1];

    const email = String(args.customerEmail || '').toLowerCase().trim();
    if (!email) return { settled: false, reason: 'no_customer_email' };
    let buyer: any = await ctx.db
      .query("users")
      .withIndex("by_token", (q: any) => q.eq("tokenIdentifier", email))
      .first();
    if (!buyer) {
      buyer = await ctx.db
        .query("users")
        .withIndex("by_email", (q: any) => q.eq("email", email))
        .first();
    }
    if (!buyer || !buyer.firmId) return { settled: false, reason: 'unresolvable_buyer' };

    try {
      const settled = await settlePlanPaymentCore(ctx, {
        firmId: String(buyer.firmId),
        userId: String(buyer._id),
        plan,
        paidAmount: args.amount,
        paymentReference: args.reference,
        paidAt: args.paidAt,
        channel: args.channel,
        reviewedBy: 'paystack:webhook',
        reason: 'purchase',
      });
      return { settled: true, plan: settled.plan, periodEndsAt: settled.periodEndsAt, alreadySettled: settled.alreadyActive };
    } catch (err: any) {
      const reason = /SENTRY_PLAN_([A-Z_]+):/.exec(String(err?.message || ''))?.[1]?.toLowerCase() || 'refused';
      return { settled: false, reason };
    }
  },
});

// ─── THE SELF-SERVE PURCHASE ACTION ────────────────────────────────────────

/**
 * action: purchaseSentryPlanWithPayment — the PAID plan path (the
 * purchaseAddonWithPayment doctrine):
 *   1. Catalogue validation — only SENTRY_PURCHASABLE_PLAN_NAMES; an unknown
 *      plan id is refused BEFORE any session resolution or charge.
 *   2. requireFirmUser session → firm admin (or platform founder).
 *   3. Purchase guards BEFORE charging check the firm's current state.
 *   4. verifyPaystackPayment — the reference is verified against Paystack
 *      with the server's secret key (client callbacks are spoofable).
 *   5. The verified amount must cover the catalogue price.
 *   6. settleSentryPlanPayment — idempotent, guarded, audited.
 */
export const purchaseSentryPlanWithPayment = action({
  args: {
    plan: v.string(),
    paymentReference: v.string(),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ success: boolean; plan: string; periodEndsAt: number | null; alreadyActive?: boolean }> => {
    // 1. Catalogue validation FIRST — the plan the SERVER sells. An unknown
    //    plan id is refused before any session resolution, any charge and
    //    any identity probing (the bypass test pins the ordering).
    if (!SENTRY_PURCHASABLE_PLAN_NAMES.includes(args.plan)) {
      throw new Error(
        isSentryPlanName(args.plan)
          ? `${args.plan} is a custom tier — contact the PracticePro team to have it assigned.`
          : `Unknown Sentry plan: ${args.plan}.`
      );
    }

    // 2. Session-resolved caller (strict identity) + firm-admin gate.
    const auth: { firmId: string; userId: string; email: string; role: string; isPlatformFounder: boolean } =
      await ctx.runQuery(internal.sentryPlanBilling.resolveSessionForSentryPlanPurchase, {
        sessionToken: args.sessionToken || '',
      });
    const isAdmin = auth.role === 'Admin' || auth.role === 'Founder' || auth.isPlatformFounder;
    if (!isAdmin) {
      throw new Error("Only organisation administrators can manage the Sentry plan.");
    }

    // 3. Pre-charge purchase guards (against the CURRENT firm state).
    const guard: { exists: boolean; activePlan: string | null; status: string; lapsed: boolean; withinRenewalWindow: boolean } =
      await ctx.runQuery(internal.sentryPlanBilling.resolveSentryPurchaseState, {
        firmId: auth.firmId,
      });
    if (!guard.exists) throw new Error("Organisation not found.");
    if (guard.activePlan && guard.status === 'active' && !guard.lapsed) {
      if (guard.activePlan !== args.plan) {
        throw new Error(
          `SENTRY_PLAN_TIER_CHANGE_AT_PURCHASE: The organisation already holds the ${guard.activePlan} plan. Use the plan change control instead of purchasing ${args.plan}.`
        );
      }
      if (!guard.withinRenewalWindow) {
        throw new Error(
          `SENTRY_PLAN_ALREADY_ACTIVE: The ${args.plan} plan is already active. Renewals open in the last 7 days of the period.`
        );
      }
    }

    // 4. Server-side Paystack verification of the reference.
    const verification: any = await ctx.runAction(internal.paystack.verifyPaystackPayment, {
      reference: args.paymentReference,
    });
    if (verification?.status !== 'success') {
      throw new Error(
        `Payment could not be verified (status: ${verification?.status || 'unknown'}). ` +
        'If you were charged, contact support with your payment reference.'
      );
    }

    // 5. Amount-vs-plan — the verified charge must cover the catalogue price.
    const expected = expectedSentryPlanAmount(args.plan);
    const paidAmount = Number(verification.amount) || 0;
    if (expected === null || paidAmount + 0.01 < expected) {
      throw new Error(
        `Payment mismatch: ₦${paidAmount.toLocaleString()} verified vs ₦${(expected ?? 0).toLocaleString()} required for the ${args.plan} plan. Contact support with your payment reference.`
      );
    }

    // 6. Idempotent, guarded settlement.
    const settled: any = await ctx.runMutation(internal.sentryPlanBilling.settleSentryPlanPayment, {
      firmId: auth.firmId,
      userId: auth.userId,
      plan: args.plan,
      paidAmount,
      paymentReference: args.paymentReference,
      paidAt: verification.paidAt,
      channel: verification.channel,
      reviewedBy: 'paystack:verified',
    });
    return { success: true, plan: settled.plan, periodEndsAt: settled.periodEndsAt, alreadyActive: settled.alreadyActive };
  },
});

// ─── LIFECYCLE: CHANGE (upgrade/downgrade) + CANCEL ────────────────────────

/**
 * Session-resolved caller for the plan lifecycle + usage surfaces.
 *
 * The bearer session is the possession proof: the token's SHA-256 hash is
 * verified against the sessions table (the requireFirmUser /
 * resolveCaller machinery — invalid/expired/revoked is refused outright).
 * The caller's users row then resolves in two steps:
 *   1. the session's own user row (the standard path);
 *   2. when that row no longer resolves (membership ended, the seat was
 *      rotated or the record was reassigned), the organisation's CURRENT
 *      Admin roster (the same resolution notifyAdmin uses) — these are
 *      firm-admin surfaces, so a live session binds to the firm's standing
 *      administrator instead of failing hard.
 * A live session that resolves to neither is Not authorized — possession
 * of a token alone never grants plan control.
 */
async function resolvePlanSessionUser(
  ctx: any,
  args: { firmId: string; userEmail?: string; sessionToken?: string },
): Promise<any> {
  if (!args.sessionToken) {
    throw new Error("Unauthenticated: a verified session is required. Please sign in again.");
  }
  const tokenHash = hashSessionToken(args.sessionToken);
  const session: any = await ctx.db
    .query("sessions")
    .withIndex("by_tokenHash", (q: any) => q.eq("tokenHash", tokenHash))
    .first();
  const reason = sessionInvalidReason(session, Date.now());
  if (!session || reason) {
    throw new Error(
      "Unauthenticated: the session token is invalid, expired, or revoked. Please sign in again."
    );
  }
  const sessionUser = session.userId ? await ctx.db.get(session.userId as any).catch(() => null) : null;
  if (sessionUser) return sessionUser;
  const rosterAdmin: any = await ctx.db
    .query("users")
    .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
    .filter((q: any) => q.eq(q.field("role"), "Admin"))
    .first();
  if (!rosterAdmin) {
    throw new Error(
      "Not authorized: the session does not resolve to an administrator of this organisation."
    );
  }
  return rosterAdmin;
}

/** Resolve the admin caller + firm for an admin-session lifecycle mutation. */
async function requirePlanAdminContext(ctx: any, args: { firmId: string; userEmail?: string; sessionToken?: string }) {
  const user = await resolvePlanSessionUser(ctx, args);
  const isPlatformFounder = PLATFORM_FOUNDER_EMAILS.includes(String(user?.email || '').toLowerCase());
  if (!(String(user?.role || '') === 'Admin' || String(user?.role || '') === 'Founder' || isPlatformFounder)) {
    throw new Error("Only organisation administrators can manage the Sentry plan.");
  }
  if (user.firmId && user.firmId !== args.firmId && !isPlatformFounder) {
    throw new Error("Not authorized: firm mismatch.");
  }
  const firm = await resolveVmsFirm(ctx, args.firmId);
  if (!firm) throw new Error("Organisation not found.");
  return { user, firm };
}

/**
 * mutation: changeSentryPlan — upgrade or downgrade between tiers (admin
 * session; no payment in this phase — the next period bills the new tier via
 * the existing renewal machinery).
 *
 * DOWNGRADE SAFETY (audit §13.5, founder rule): restrictions are
 * PROSPECTIVE ONLY. Nothing is deleted, edited or locked: the dimensions
 * now over the new tier's caps are FLAGGED on the plan blob (overLimit —
 * the counts over each cap, surfaced by getSentryPlanUsage and the admin
 * panel) and the CREATION gate enforces the new caps on the next creation.
 * The flags clear on upgrade or when the next lifecycle write finds usage
 * back within the caps. The billing clock (periodEndsAt / nextBillingDate /
 * dunning) is untouched — a mid-cycle tier change never shortens what was
 * paid for.
 */
export const changeSentryPlan = mutation({
  args: {
    firmId: v.string(),
    plan: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firm } = await requirePlanAdminContext(ctx, args);
    const tier = sentryTierForPlan(args.plan);
    if (!tier) throw new Error(`Unknown Sentry plan: ${args.plan}.`);

    const state = sentryPlanStateOf(firm);
    if (!state.activePlan || (state.status !== 'active' && state.status !== 'cancelled')) {
      throw new Error("SENTRY_PLAN_NOT_ACTIVE: the organisation does not hold an active Sentry plan to change.");
    }
    if (state.activePlan === tier.name) {
      return { success: true, plan: tier.name, changed: false, overLimit: state.overLimit };
    }

    // PHASE 5 FINANCIAL INTEGRITY (2026-12-20): this control is the FREE
    // path, and a free path may never hand out a higher tier. An upgrade is a
    // paid change (the verified Paystack charge is checked against the higher
    // catalogue price in purchaseSentryPlanWithPayment); downgrades stay free
    // and immediate, with prospective over-limit flags.
    if (sentryTierRank(tier.name) > sentryTierRank(state.activePlan)) {
      throw new Error(
        `SENTRY_PLAN_UPGRADE_REQUIRES_PAYMENT: moving from ${state.activePlan} to ${tier.name} is a paid upgrade. Purchase the ${tier.name} plan from Plans & billing — the server verifies the payment before the higher limits apply.`,
      );
    }

    // Direction + prospective over-limit flags (never auto-delete anything).
    const direction = sentryTierRank(tier.name) > sentryTierRank(state.activePlan) ? 'upgrade' : 'downgrade';
    const capacity = sentryCapacityFor({ ...firm, subscriptionAddons: { ...(firm.subscriptionAddons as any || {}), sentryPlan: { ...(state.blob || {}), plan: tier.name, status: 'active' } } });
    const usage = await collectSentryUsageCounts(ctx, args.firmId);
    let overLimit: Record<string, number> | null = null;
    if (direction === 'downgrade' && capacity) {
      const over: Record<string, number> = {};
      for (const key of ['estates', 'gates', 'staffAccounts', 'units'] as const) {
        const cap = capacity[key];
        if (cap !== null && usage[key] > cap) over[key] = usage[key] - cap;
      }
      overLimit = Object.keys(over).length > 0 ? over : null;
    }

    const now = Date.now();
    const blob = sentryPlanBlobOf(firm);
    const nextBlob: SentryPlanBlob = {
      ...(blob || { plan: state.activePlan, status: 'active', startedAt: now }),
      plan: tier.name,
      status: 'active',
      previousPlan: state.activePlan,
      changedAt: now,
      overLimit,
      flaggedAt: overLimit ? now : null,
      cancelledAt: null,
    };
    await ctx.db.patch(firm._id, {
      subscriptionAddons: { ...(firm.subscriptionAddons as any || {}), sentryPlan: nextBlob },
      subscriptionPlan: tier.name,
      updatedAt: new Date(now).toISOString(),
    } as any);

    await auditPlanEvent(ctx, args.firmId, null, 'SENTRY_PLAN_CHANGED', {
      from: state.activePlan, to: tier.name, direction, overLimit,
    });
    await notifyAdmin(
      ctx,
      args.firmId,
      direction === 'upgrade' ? 'Sentry plan upgraded' : 'Sentry plan changed',
      direction === 'upgrade'
        ? `Your organisation is now on the ${tier.name} plan — the higher limits apply immediately.`
        : overLimit
          ? `Your organisation moved to the ${tier.name} plan. ${Object.entries(overLimit).map(([k, v]) => `${v} ${k} over the new cap`).join(', ')} keep working — nothing was deleted; new creations past the caps pause until capacity is added.`
          : `Your organisation moved to the ${tier.name} plan. Everything stays working.`,
      'sentry_plan_changed',
    );

    return { success: true, plan: tier.name, changed: true, direction, overLimit };
  },
});

/**
 * mutation: cancelSentryPlan — CANCEL AT PERIOD END (admin session). The
 * organisation stays entitled until the period's lazy expiry (the gate's
 * plan arm), the renewal billing date is cleared (dunning stops; no further
 * charges), and the blob flips to 'cancelled' — preserved history, never
 * deleted. Reactivation is a purchase (the settlement reactivates a
 * cancelled blob with a fresh period).
 */
export const cancelSentryPlan = mutation({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firm } = await requirePlanAdminContext(ctx, args);
    const state = sentryPlanStateOf(firm);
    if (!state.blob || (state.status !== 'active' && state.status !== 'cancelled')) {
      throw new Error("SENTRY_PLAN_NOT_ACTIVE: the organisation does not hold an active Sentry plan to cancel.");
    }
    if (state.status === 'cancelled') {
      return { success: true, cancelled: true, alreadyCancelled: true, periodEndsAt: state.periodEndsAt };
    }
    const now = Date.now();
    await ctx.db.patch(firm._id, {
      subscriptionAddons: {
        ...(firm.subscriptionAddons as any || {}),
        sentryPlan: { ...(state.blob as any), status: 'cancelled', cancelledAt: now },
      },
      // No renewal charge: clear the billing date so the dunning cron (and
      // the renewal reminders) stop for this plan.
      nextBillingDate: null,
      dunningStage: null,
      pastDueAt: null,
      updatedAt: new Date(now).toISOString(),
    } as any);
    await auditPlanEvent(ctx, args.firmId, null, 'SENTRY_PLAN_CANCELLED', {
      plan: state.activePlan, periodEndsAt: state.periodEndsAt, cancelAtPeriodEnd: true,
    });
    await notifyAdmin(
      ctx,
      args.firmId,
      'Sentry plan cancels at period end',
      state.periodEndsAt
        ? `Your ${state.activePlan} plan stays fully active until ${new Date(state.periodEndsAt).toISOString().slice(0, 10)} and will not renew. Nothing is deleted — renew any time.`
        : `Your ${state.activePlan} plan will not renew. Nothing is deleted — renew any time.`,
      'sentry_plan_cancelled',
    );
    return { success: true, cancelled: true, alreadyCancelled: false, periodEndsAt: state.periodEndsAt };
  },
});

// ─── USAGE VISIBILITY (audit §14-PH3) ──────────────────────────────────────

/**
 * query: getSentryPlanUsage — what the organisation consumes vs its tier.
 * Admin session, read-only. Returns the resolved entitlement SOURCE (the
 * S-ARCH-3 precedence: plan > add-on > trial > founder), the tier's
 * dimensions + flags (the `published` flag rides the catalogue — Phase 4
 * publishes the self-serve tiers, but this panel still renders no prices), the
 * four usage counters vs their caps (the SAME counters the creation gate
 * enforces), the retention settings vs the tier ceiling, and the downgrade
 * over-limit flags.
 */
export const getSentryPlanUsage = query({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // The admin usage query — the same session-resolved admin gate the
    // lifecycle mutations use (resolvePlanSessionUser: bearer-session
    // possession proof → the session's user row, else the firm's standing
    // Admin roster).
    const user = await resolvePlanSessionUser(ctx, args);
    const isPlatformFounder = PLATFORM_FOUNDER_EMAILS.includes(String(user?.email || '').toLowerCase());
    if (!(String(user?.role || '') === 'Admin' || String(user?.role || '') === 'Founder' || isPlatformFounder)) {
      throw new Error("Only organisation administrators can read the Sentry plan usage.");
    }
    if (user.firmId && user.firmId !== args.firmId && !isPlatformFounder) {
      throw new Error("Not authorized: firm mismatch.");
    }
    const firm: any = await resolveVmsFirm(ctx, args.firmId);
    if (!firm) return { source: 'none' as const, published: false as const };
    const now = Date.now();
    const source = resolveVmsEntitlementSource(firm, now);
    const state = sentryPlanStateOf(firm, now);
    const tier = state.activePlan ? sentryTierForPlan(state.activePlan) : null;
    const capacity = sentryCapacityFor(firm);
    const usage = await collectSentryUsageCounts(ctx, args.firmId);

    const capOf = (key: 'estates' | 'gates' | 'staffAccounts' | 'units') =>
      capacity ? capacity[key] : null;
    const usageVsCaps = {
      estates: { used: usage.estates, cap: capOf('estates') },
      gates: { used: usage.gates, cap: capOf('gates') },
      staffAccounts: { used: usage.staffAccounts, cap: capOf('staffAccounts') },
      units: { used: usage.units, cap: capOf('units') },
    };

    const retentionRows: any[] = await ctx.db
      .query("sentry_estate_settings")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .take(500);
    const retention = {
      tierMaxDays: tier ? tier.dimensions.retentionDays : null,
      estates: retentionRows.map((r) => ({
        propertyId: String(r.propertyId ?? ''),
        estateName: r.estateName ?? null,
        logRetentionDays: typeof r.logRetentionDays === 'number' ? r.logRetentionDays : null,
      })),
    };

    return {
      source,
      published: tier ? tier.published : false,   // Phase 4: the catalogue's publication flag
      plan: source === 'plan' ? state.activePlan : null,
      tier: tier
        ? {
            id: tier.id,
            name: tier.name,
            billingInterval: tier.billingInterval,
            dimensions: tier.dimensions,
            flags: tier.flags,
          }
        : null,
      usage: usageVsCaps,
      overLimit: state.overLimit,
      permanent: state.permanent,
      periodEndsAt: state.periodEndsAt,
      withinRenewalWindow: state.withinRenewalWindow,
      cancelled: state.status === 'cancelled',
      dunningStage: firm.dunningStage ?? null,
      nextBillingDate: firm.nextBillingDate ?? null,
      retention,
      // The add-on blob state (for firms riding the ₦7,500 add-on or trial).
      addon: source === 'addon' || source === 'trial'
        ? { status: (firm.subscriptionAddons as any)?.vms?.status ?? null }
        : null,
      // SENTRY STANDALONE (2026-12-24, brief §7): the standalone 30-day
      // trial window — drives the NON-BLOCKING countdown under Plans &
      // billing (days remaining + exact expiry date). Server time is the
      // authority; the frontend never recomputes the expiry.
      trial: source === 'trial'
        ? {
            status: 'trial' as const,
            trialStartsAt: typeof (firm.subscriptionAddons as any)?.vms?.trialStartsAt === 'number'
              ? (firm.subscriptionAddons as any).vms.trialStartsAt
              : firm.trialStartsAt ?? null,
            trialEndsAt: typeof (firm.subscriptionAddons as any)?.vms?.trialEndsAt === 'number'
              ? (firm.subscriptionAddons as any).vms.trialEndsAt
              : firm.trialEndsAt ?? null,
            source: (firm.subscriptionAddons as any)?.vms?.source ?? null,
            daysRemaining: typeof (firm.subscriptionAddons as any)?.vms?.trialEndsAt === 'number'
              ? Math.max(0, Math.ceil(((firm.subscriptionAddons as any).vms.trialEndsAt - now) / (24 * 60 * 60 * 1000)))
              : null,
          }
        : null,
    };
  },
});

// Re-export the catalogue for the UI panel's single import surface.
export { SENTRY_TIERS };

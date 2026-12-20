/**
 * Payment Provider Abstraction — Paystack-Ready Billing Architecture
 *
 * GOAL: restructure billing so a Paystack integration can be dropped in
 * later with minimal changes, WITHOUT changing any current manual-billing
 * behavior today. This is a refactor for extensibility, not a feature launch.
 *
 * ARCHITECTURE:
 *   - PaymentProvider interface defines the contract
 *   - ManualPaymentProvider reproduces EXACTLY the current behavior (lawyer
 *     marks invoice as paid manually, no processor involved) as the DEFAULT
 *   - PaystackPaymentProvider implements the same interface but is DORMANT
 *     until PAYSTACK_ENABLED=true AND PAYSTACK_SECRET_KEY is set in env
 *
 * ACTIVATION:
 *   The active provider is determined by env vars:
 *     - PAYSTACK_ENABLED unset/false → ManualPaymentProvider (current behavior)
 *     - PAYSTACK_ENABLED=true + PAYSTACK_SECRET_KEY set → PaystackPaymentProvider
 *
 * This file defines the interface and provider selection logic.
 * The actual Paystack implementation lives in convex/paystack.ts.
 */

import { internalMutation, internalAction, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { logError } from "./observability";
// S-ARCH-6 (Phase 3): the plan allow-list + the Sentry catalogue price.
import { isKnownPlanForProduct } from "./tierLimits";
import { isSentryPlanName, sentryTierForPlan } from "./sentryTiers";
// S-ARCH-6 (Phase 3): the ONE activation core, run INLINE by the webhook
// settlement (no runMutation hop — validation and activation share a context).
import { activateFirmSubscriptionCore } from "./myFunctions";
// SECURITY HARDENING (money integrity): the server-side plan price catalogue
// flooring the Core/Growth/Pro/Komplete matrix (Sentry is floored above).
import { resolveExpectedPlanKobo, type ProductHint } from "./planCatalog";

// ─── SECURITY: settlement-time amount verification ──────────────────────────
// Tolerance: Paystack occasionally settles fees-adjusted amounts; the add-on
// path (myFunctions.settleAddonPaymentWebhook) already accepts a 1-kobo
// slack — mirror that idiom so one rule covers the whole money spine.
const AMOUNT_SLACK_KOBO = 1;

/**
 * SECURITY HARDENING (cross-firm isolation): one internal query that hands
 * the initiate action exactly the facts it is allowed to see about an
 * invoice + firm — WITHOUT exposing the invoice to the caller.
 *
 * `initiateClientPayment` is an ACTION (it fetches Paystack over HTTP) so it
 * cannot touch ctx.db directly. It previously shipped the caller's amount
 * and invoiceId straight to Paystack with NO invoice load and NO ownership
 * check (the doc comment claimed "verifies the invoice belongs to their
 * firm" — it never did). This query is the missing server-side load.
 */
export const resolvePaymentContext = internalQuery({
  args: {
    invoiceId: v.optional(v.string()),
    firmId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    let invoice: {
      firmId: string | null;
      status: string | null;
      totalAmount: number | null;
      amountPaid: number | null;
      clientEmail: string | null;
    } | null = null;
    if (args.invoiceId) {
      const inv: any = await ctx.db.get(args.invoiceId as any);
      if (inv) {
        const client: any = inv.client ?? null;
        invoice = {
          firmId: inv.firmId ?? null,
          status: inv.status ?? null,
          totalAmount: typeof inv.total_amount === 'number' ? inv.total_amount : null,
          amountPaid: typeof inv.amountPaid === 'number' ? inv.amountPaid : null,
          clientEmail: typeof client?.email === 'string' ? client.email : null,
        };
      }
    }
    let firmProduct: ProductHint = null;
    if (args.firmId) {
      const firm: any = await ctx.db.get(args.firmId as any);
      firmProduct = (firm?.product as ProductHint) ?? null;
    }
    return { invoice, firmProduct };
  },
});

// ─── PROVIDER SELECTION ─────────────────────────────────────────────────────

// Determines which payment provider is active.
// Returns 'paystack' ONLY if PAYSTACK_ENABLED is explicitly 'true' AND
// PAYSTACK_SECRET_KEY is set. Otherwise returns 'manual'.
// Inlined (not exported) to avoid Convex module parsing issues.
const ACTIVE_PROVIDER = (
  process.env.PAYSTACK_ENABLED === 'true' &&
  !!process.env.PAYSTACK_SECRET_KEY &&
  process.env.PAYSTACK_SECRET_KEY.length > 0
) ? 'paystack' : 'manual';

// ─── MANUAL PAYMENT PROVIDER (DEFAULT — reproduces current behavior) ────────

/**
 * ManualPaymentProvider — reproduces EXACTLY the current behavior:
 * lawyer marks invoice as paid manually, no processor involved.
 *
 * This is a pure refactor of existing logic into the new interface shape.
 * Behavior must be byte-for-byte identical to what exists today.
 *
 * The actual mark-as-paid flow still goes through the generic updateItem
 * mutation (convex/myFunctions.ts:2301-2346) — this provider just wraps
 * the frontend hook logic into a server-side function for consistency.
 */

export const manualMarkAsPaid = internalMutation({
  args: {
    invoiceId: v.string(),
    firmId: v.string(),
    markedBy: v.string(),
  },
  handler: async (ctx, args) => {
    // This reproduces the current behavior: just flip the status to Paid
    // and set paidDate. No provider call, no verification.
    const now = new Date().toISOString();
    await ctx.db.patch(args.invoiceId as any, {
      status: 'Paid',
      paidDate: now,
      provider: 'manual',
      paymentMethod: 'manual',
      updatedAt: now,
    } as any);

    return { success: true, provider: 'manual' };
  },
});

export const manualRevertPayment = internalMutation({
  args: {
    invoiceId: v.string(),
    firmId: v.string(),
  },
  handler: async (ctx, args) => {
    // Reproduces current revert behavior: flip status to Reversed, clear paidDate
    const now = new Date().toISOString();
    await ctx.db.patch(args.invoiceId as any, {
      status: 'Reversed',
      paidDate: undefined,
      updatedAt: now,
    } as any);

    return { success: true, provider: 'manual' };
  },
});

// ─── PROVIDER STATUS QUERY (for frontend) ───────────────────────────────────

export const getPaymentProviderStatus = internalAction({
  args: {},
  handler: async (ctx) => {
    const provider = ACTIVE_PROVIDER;
    return {
      activeProvider: provider,
      onlinePaymentEnabled: provider === 'paystack',
    };
  },
});

// ─── PAYSTACK SUPPORT MUTATIONS ─────────────────────────────────────────────
// These are called by the Paystack provider (paystack.ts) to update invoice
// records. They are safe to exist even when Paystack is dormant — they're
// just never called unless Paystack is active.

/**
 * Called when a Paystack transaction is initiated. Stores the provider
 * reference on the invoice so the webhook can find it later.
 */
export const markInvoiceProviderReference = internalMutation({
  args: {
    invoiceId: v.string(),
    provider: v.string(),
    providerReference: v.string(),
    // SECURITY HARDENING (cross-firm isolation): the authenticated caller's
    // firm. The patch happens ONLY if the invoice actually belongs to that
    // firm — previously this internal mutation patched ANY invoice id it
    // was handed (status rewrite across tenants).
    firmId: v.string(),
  },
  handler: async (ctx, args) => {
    const invoice: any = await ctx.db.get(args.invoiceId as any);
    if (!invoice) {
      throw new Error("Invoice not found for provider-reference binding.");
    }
    if (String(invoice.firmId || '') !== args.firmId) {
      await ctx.db.insert("securityEvents", {
        eventType: "payment_reference_binding_denied",
        details: `markInvoiceProviderReference: invoice ${args.invoiceId} does not belong to caller firm`,
        timestamp: Date.now(),
      } as any);
      throw new Error("Invoice does not belong to the authenticated firm.");
    }
    const now = new Date().toISOString();
    await ctx.db.patch(args.invoiceId as any, {
      provider: args.provider,
      providerReference: args.providerReference,
      status: 'Sent', // mark as sent (pending payment)
      updatedAt: now,
    } as any);
    return { success: true };
  },
});

/**
 * Called by the Paystack webhook when payment is confirmed.
 * This is the ONLY path that sets invoice status to 'Paid' for Paystack
 * transactions. NOT the client-side auto-flip.
 *
 * CRO AUDIT FIX (Track B — B7): if the payment metadata includes firmId + plan
 * (i.e. this is a subscription payment, not an invoice payment), also call
 * activateFirmSubscription to flip the firm's subscriptionPlan. Previously
 * the webhook only updated the invoice and never touched the firm tier.
 */
export const completePaystackPayment = internalMutation({
  args: {
    reference: v.string(),
    paidAt: v.string(),
    channel: v.string(),
    amount: v.number(),
  },
  handler: async (ctx, args) => {
    // Find the invoice by providerReference
    const invoice = await ctx.db
      .query("invoices")
      .withIndex("by_provider_reference", (q) => q.eq("providerReference", args.reference))
      .first();

    let invoiceId: any = null;
    if (invoice) {
      // ── SECURITY HARDENING (money integrity): verify the SETTLED amount ──
      // The webhook is signature-verified (Paystack really received this
      // money) but that says nothing about WHETHER IT IS ENOUGH. Before the
      // check below, a ₦1 charge against any reference flipped a ₦5M
      // invoice to 'Paid'. Outstanding is computed from the server-side
      // money truth (total_amount − amountPaid), never from the caller.
      const total = typeof invoice.total_amount === 'number' ? invoice.total_amount : 0;
      const paidSoFar = typeof invoice.amountPaid === 'number' ? invoice.amountPaid : 0;
      const outstandingNgn = Math.max(0, total - paidSoFar);
      const paidKobo = Math.round(args.amount * 100);
      const expectedKobo = Math.round(outstandingNgn * 100);
      if (expectedKobo > 0 && paidKobo + AMOUNT_SLACK_KOBO < expectedKobo) {
        await logError(ctx, {
          scope: "payment", name: "payments:completePaystackPayment:underpaid",
          error: new Error(`Underpayment for ${args.reference}: settled ₦${args.amount}, outstanding ₦${outstandingNgn}`),
          severity: "error",
          context: { reference: args.reference, paid: args.amount, outstanding: outstandingNgn },
        });
        await ctx.db.insert("securityEvents", {
          eventType: "payment_amount_mismatch",
          details: `Webhook settled ₦${args.amount} against an outstanding ₦${outstandingNgn} (invoice ${invoice._id}, ref ${args.reference}) — status NOT flipped to Paid.`,
          timestamp: Date.now(),
        } as any);
        return { success: false, error: "AMOUNT_BELOW_OUTSTANDING" };
      }
      // Already-settled guard (webhook redeliveries are common — the
      // paystackEvents dedupe usually catches these, but the invoice may
      // also have been marked Paid through the audited manual lifecycle).
      if (invoice.status === 'Paid') {
        return { success: true, invoiceId: invoice._id, alreadyPaid: true };
      }
      // Update invoice — this is the trusted path
      await ctx.db.patch(invoice._id, {
        status: 'Paid',
        paidDate: args.paidAt,
        provider: 'paystack',
        paymentMethod: args.channel,
        updatedAt: new Date().toISOString(),
      } as any);
      invoiceId = invoice._id;
    } else {
      await logError(ctx, {
        scope: "payment", name: "payments:completePaystackPayment:noInvoice",
        error: new Error(`No invoice found for reference ${args.reference}`),
        severity: "warning",
        context: { reference: args.reference },
      });
    }

    // ─── CRO AUDIT FIX (B7): also check subscriptionRequests for this reference ──
    // If found, activate the firm's subscription via activateFirmSubscription.
    const subRequest = await ctx.db
      .query("subscriptionRequests")
      .withIndex("by_reference", (q: any) => q.eq("transactionReference", args.reference))
      .first();

    if (subRequest && subRequest.status === 'pending_review') {
      // ─── S-ARCH-6 (Phase 3): PAYMENT INTEGRITY before any activation ──
      // The audit's §7 residual 2 ("Plan-payment activation is client-
      // trusted") closed here: the webhook's HMAC-verified amount must
      // actually buy the requested plan before the firm is flipped.
      const targetPlan = String(subRequest.requestedPlan || '').trim();
      const targetFirm: any = subRequest.firmId
        ? await ctx.db.get(subRequest.firmId as any).catch(() => null)
        : null;
      const targetProduct = String(targetFirm?.product || '').toLowerCase();

      // 1. PLAN ALLOW-LIST — only known plans for the firm's product
      //    activate (Sentry tiers for standalone Sentry organisations;
      //    Core/Growth/Pro/Enterprise/Komplete otherwise). A forged
      //    request row naming an invented plan can no longer mint it.
      if (!isKnownPlanForProduct(targetProduct, targetPlan)) {
        await logError(ctx, {
          scope: "payment", name: "payments:completePaystackPayment:planNotAllowed",
          error: new Error(`Subscription payment for a non-allow-listed plan: ${targetPlan}`),
          severity: "error",
          context: { reference: args.reference, plan: targetPlan, product: targetProduct },
        });
        return { success: false, error: "PLAN_NOT_ALLOWED" };
      }

      // 2. AMOUNT-VS-PLAN — the verified webhook amount must cover what the
      //    request itself recorded (anti-tamper: a manipulated popup that
      //    charged less than the row's own amount is refused), and a SENTRY
      //    tier must additionally cover its catalogue monthly price (there
      //    are no Sentry discounts — the catalogue is the exact price).
      const requestedAmount = Number(subRequest.amount) || 0;
      if (requestedAmount > 0 && args.amount + 0.01 < requestedAmount) {
        await logError(ctx, {
          scope: "payment", name: "payments:completePaystackPayment:amountMismatch",
          error: new Error(`Underpayment for ${args.reference}: paid ₦${args.amount}, request recorded ₦${requestedAmount}`),
          severity: "error",
          context: { reference: args.reference, paid: args.amount, requested: requestedAmount, plan: targetPlan },
        });
        return { success: false, error: "PAYMENT_AMOUNT_MISMATCH" };
      }
      if (targetProduct === 'sentry' && isSentryPlanName(targetPlan)) {
        const expected = sentryTierForPlan(targetPlan)?.priceNgn ?? null;
        if (expected !== null && args.amount + 0.01 < expected) {
          await logError(ctx, {
            scope: "payment", name: "payments:completePaystackPayment:sentryUnderpaid",
            error: new Error(`Sentry plan underpayment for ${args.reference}: paid ₦${args.amount}, ${targetPlan} costs ₦${expected}`),
            severity: "error",
            context: { reference: args.reference, paid: args.amount, expected, plan: targetPlan },
          });
          return { success: false, error: "PAYMENT_AMOUNT_MISMATCH" };
        }
      }

      // ── SECURITY HARDENING (money integrity): catalogue-price verification ──
      // Closes the ₦1 → Enterprise hole for the Core/Growth/Pro/Komplete
      // matrix: the webhook compares the signature-verified settled amount
      // against the SERVER-side plan catalogue (convex/planCatalog.ts) before
      // activation. A founder-set discount (discountedAmount on the pending
      // row) can only LOWER the expected floor — honoured when present.
      // Sentry standalone plans are skipped here: the sentryTierForPlan check
      // above already floors them at the exact catalogue price (no Sentry
      // discounts exist), and planCatalog deliberately does not price them.
      if (!(targetProduct === 'sentry' && isSentryPlanName(targetPlan))) {
        const product = (subRequest.requestedProduct as ProductHint)
          ?? ((targetFirm?.product as ProductHint) ?? null);
        const expectedKobo = resolveExpectedPlanKobo(product, subRequest.requestedPlan || '', subRequest.billingInterval);
        const discounted = typeof subRequest.discountedAmount === 'number' && subRequest.discountedAmount > 0
          ? subRequest.discountedAmount
          : null;
        const floorKobo = discounted !== null ? Math.round(discounted * 100) : expectedKobo;
        const paidKobo = Math.round(args.amount * 100);
        if (floorKobo === null) {
          // No verifiable price (custom-quoted plan / unknown tier): a webhook
          // must never invent one. Route to founder review instead.
          await logError(ctx, {
            scope: "payment", name: "payments:completePaystackPayment:unpricedPlan",
            error: new Error(`No catalogue price for plan ${subRequest.requestedPlan} (${product ?? 'unknown product'}) on reference ${args.reference}`),
            severity: "error",
            context: { reference: args.reference, plan: subRequest.requestedPlan, product: product ?? null },
          });
          await ctx.db.patch(subRequest._id, {
            status: 'refund_review',
            reviewedAt: new Date().toISOString(),
            reviewedBy: 'paystack_webhook:unpriced_plan',
            updatedAt: new Date().toISOString(),
          } as any);
          return { success: false, error: "PLAN_NOT_PRICEABLE" };
        }
        if (paidKobo + AMOUNT_SLACK_KOBO < floorKobo) {
          await logError(ctx, {
            scope: "payment", name: "payments:completePaystackPayment:underpaidSubscription",
            error: new Error(`Underpaid subscription for ${args.reference}: settled ₦${args.amount}, floor ₦${floorKobo / 100} (${subRequest.requestedPlan})`),
            severity: "error",
            context: { reference: args.reference, paid: args.amount, floor: floorKobo / 100, plan: subRequest.requestedPlan },
          });
          await ctx.db.insert("securityEvents", {
            eventType: "payment_amount_mismatch",
            details: `Webhook settled ₦${args.amount} below the ${subRequest.requestedPlan} floor ₦${floorKobo / 100} (ref ${args.reference}) — subscription NOT activated.`,
            timestamp: Date.now(),
          } as any);
          return { success: false, error: "AMOUNT_BELOW_PLAN_FLOOR" };
        }
      }

      // Activate the firm's subscription INLINE (the validated amount rides
      // along for the Sentry amount-vs-plan check inside the activation
      // itself). Direct core call — no runMutation hop: the webhook's
      // validation and the activation it validates share one context, and
      // the Sentry tier lands through the ONE shared plan write.
      await activateFirmSubscriptionCore(ctx, {
        firmId: subRequest.firmId || '',
        plan: targetPlan,
        billingInterval: subRequest.billingInterval || undefined,
        reference: args.reference,
        amount: args.amount,
      });

      // Mark the request as approved (by webhook)
      await ctx.db.patch(subRequest._id, {
        status: 'approved',
        reviewedAt: new Date().toISOString(),
        reviewedBy: 'paystack_webhook',
        updatedAt: new Date().toISOString(),
      } as any);
    }

    if (!invoice && !subRequest) {
      return { success: false, error: "INVOICE_NOT_FOUND" };
    }

    return { success: true, invoiceId };
  },
});

// ─── CRO AUDIT Track B — Subscription payment reference persistence ──────
/**
 * Called by paystack.initiateClientPayment when a subscription payment is
 * initiated (firmId + plan provided). Either creates a new pending
 * subscriptionRequest row or updates an existing one with the Paystack
 * reference, so the webhook can find it and activate the firm subscription.
 */
export const markSubscriptionRequestReference = internalMutation({
  args: {
    firmId: v.string(),
    plan: v.string(),
    billingInterval: v.string(),
    providerReference: v.string(),
    amount: v.number(),
    // SECURITY HARDENING (cross-firm isolation): the authenticated caller's
    // firm, asserted equal to args.firmId so a tampered client cannot bind
    // its payment reference onto ANOTHER firm's pending subscription row
    // (which would let the webhook activate someone else's plan).
    callerFirmId: v.string(),
  },
  handler: async (ctx, args) => {
    if (args.firmId !== args.callerFirmId) {
      await ctx.db.insert("securityEvents", {
        eventType: "payment_reference_binding_denied",
        details: `markSubscriptionRequestReference: caller firm ${args.callerFirmId} attempted to bind a reference onto firm ${args.firmId}`,
        timestamp: Date.now(),
      } as any);
      throw new Error("Subscription request firm does not match the authenticated firm.");
    }
    const now = new Date();
    const AUTO_REVERT_HOURS = 72;

    // Look for an existing pending request for this firm with the same plan
    const existing = await ctx.db
      .query("subscriptionRequests")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .filter((q: any) =>
        q.and(
          q.eq(q.field("status"), "pending_review"),
          q.eq(q.field("requestedPlan"), args.plan)
        )
      )
      .first();

    if (existing) {
      // Update the existing request with the new reference
      await ctx.db.patch(existing._id, {
        transactionReference: args.providerReference,
        amount: args.amount,
        billingInterval: args.billingInterval,
        updatedAt: now.toISOString(),
      } as any);
      return { success: true, requestId: existing._id };
    }

    // Otherwise create a new pending request — the webhook will activate it
    const firm: any = await ctx.db.get(args.firmId as any);
    const requestId = await ctx.db.insert("subscriptionRequests", {
      firmId: args.firmId,
      currentPlan: firm?.subscriptionPlan || 'Core',
      requestedPlan: args.plan,
      billingInterval: args.billingInterval,
      amount: args.amount,
      transactionReference: args.providerReference,
      status: 'pending_review',
      requestedAt: now.toISOString(),
      autoRevertAt: now.getTime() + AUTO_REVERT_HOURS * 60 * 60 * 1000,
      reviewedBy: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    return { success: true, requestId };
  },
});

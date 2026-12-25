/**
 * payments.ts — the Shortlet payment domain (Stage 2A).
 *
 * STATE SEPARATION (brief §16/§17): reservation state and payment state are
 * independent. Payment rows carry purpose (accommodation/deposit/extra/refund),
 * provider reference and verification method. `provider_verified` and
 * `operator_manual` are NEVER conflated — the UI and reports distinguish them.
 *
 * GATE G3 (brief §17): the Paystack split/subaccount arrangement is NOT
 * approved. The provider adapter below is an interface with an explicit
 * NotImplemented guard; the manual fallback (authorised staff recording a
 * bank transfer) is the only enabled path, audit-logged and clearly labelled.
 * `shortletPayments` stays flag-OFF until G3; nothing here charges anyone.
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { requireShortletStaff } from "./shortlet/guards";

export interface ShortletPaymentProvider {
  readonly id: "paystack" | "manual";
  /** Create a provider transaction for the guest. Unapproved → throws. */
  initiateCharge(input: {
    reservationId: string;
    guestEmail: string;
    amountKobo: number;
    purpose: string;
    reference: string;
  }): Promise<{ providerReference: string; checkoutUrl?: string }>;
  /** Verify a reference against the provider. Unapproved → throws. */
  verifyCharge(reference: string): Promise<{ paid: boolean; amountKobo: number }>;
  /** Refund a settled charge. Unapproved → throws. */
  refundCharge(reference: string, amountKobo: number): Promise<{ refundReference: string }>;
}

/**
 * Manual provider: records operator-side money movement WITHOUT pretending it
 * is provider-verified. This is the G3 pilot fallback and is always labelled
 * `operator_manual` in verificationMethod.
 */
export const manualProvider: ShortletPaymentProvider = {
  id: "manual",
  async initiateCharge() {
    throw new Error(
      "PAYMENT_GATE_NOT_SATISFIED: online guest collection is disabled until the Paystack arrangement (gate G3) is approved. Use the manual bank-transfer path."
    );
  },
  async verifyCharge() {
    throw new Error("PAYMENT_GATE_NOT_SATISFIED: no provider verification is available (gate G3).");
  },
  async refundCharge() {
    throw new Error("PAYMENT_GATE_NOT_SATISFIED: provider refunds are disabled until gate G3.");
  },
};

export function activeProvider(): ShortletPaymentProvider {
  return manualProvider;
}

/** Current settlement truth for a reservation (server-derived, kobo sums). */
export function computePaymentStateFromRows(
  rows: Array<{ purpose: string; status: string; amountKobo?: number }>,
  totalKobo: number
): { state: string; paidKobo: number; outstandingKobo: number } {
  const paid = rows
    .filter((r) => r.status === "paid" && r.purpose !== "refund")
    .reduce((s, r) => s + (r.amountKobo ?? 0), 0);
  const refunds = rows
    .filter((r) => r.status === "paid" && r.purpose === "refund")
    .reduce((s, r) => s + (r.amountKobo ?? 0), 0);
  const netPaid = Math.max(0, paid - refunds);
  const outstanding = Math.max(0, totalKobo - netPaid);
  const state =
    refunds > 0 && netPaid === 0
      ? "refunded"
      : outstanding === 0
        ? netPaid > 0
          ? "paid"
          : "unpaid"
        : netPaid > 0
          ? "partial"
          : "unpaid";
  return { state, paidKobo: netPaid, outstandingKobo: outstanding };
}

export const getReservationPayments = query({
  args: {
    sessionToken: v.optional(v.string()),
    reservationId: v.id("shortlet_reservations"),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    const reservation: any = await ctx.db.get(args.reservationId);
    if (!reservation || reservation.firmId !== staff.firmId) {
      throw new Error("Reservation not found in your workspace.");
    }
    const rows = await ctx.db
      .query("shortlet_payments")
      .withIndex("by_reservation", (q: any) => q.eq("reservationId", args.reservationId))
      .collect();
    const settlement = computePaymentStateFromRows(rows as any[], reservation.totalKobo ?? 0);
    return { rows, settlement };
  },
});

/**
 * Authorised operator records a bank transfer / POS payment (manual fallback).
 * Requires the finance capability, an amount, a reference and an evidence note.
 * The payment is labelled `operator_manual` and the reservation's payment state
 * is recomputed server-side. It NEVER marks a reservation provider-verified.
 */
export const recordManualPayment = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    reservationId: v.id("shortlet_reservations"),
    amountKobo: v.number(),
    purpose: v.union(
      v.literal("accommodation"),
      v.literal("deposit"),
      v.literal("extra")
    ),
    reference: v.string(),
    evidenceNote: v.string(),
    paidAtISO: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "finance",
    });
    const reservation: any = await ctx.db.get(args.reservationId);
    if (!reservation || reservation.firmId !== staff.firmId) {
      throw new Error("Reservation not found in your workspace.");
    }
    if (!Number.isInteger(args.amountKobo) || args.amountKobo <= 0) {
      throw new Error("INVALID_AMOUNT: amounts are integer kobo.");
    }
    if (args.idempotencyKey) {
      const existing = await ctx.db
        .query("shortlet_payments")
        .withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", args.idempotencyKey))
        .first();
      if (existing && (existing as any).firmId === staff.firmId) {
        return { paymentId: existing._id, replay: true };
      }
    }
    const now = Date.now();
    const paymentId = await ctx.db.insert("shortlet_payments", {
      firmId: staff.firmId,
      reservationId: args.reservationId,
      purpose: args.purpose,
      amountKobo: args.amountKobo,
      currency: "NGN",
      provider: "manual",
      providerReference: args.reference,
      status: "paid",
      verificationMethod: "operator_manual",
      amountReceivedKobo: args.amountKobo,
      recordedBy: staff.userId,
      evidenceNote: args.evidenceNote,
      paidAt: args.paidAtISO ? new Date(args.paidAtISO).getTime() : now,
      idempotencyKey: args.idempotencyKey,
      createdAt: now,
      updatedAt: now,
    });
    const rows = await ctx.db
      .query("shortlet_payments")
      .withIndex("by_reservation", (q: any) => q.eq("reservationId", args.reservationId))
      .collect();
    const settlement = computePaymentStateFromRows(rows as any[], reservation.totalKobo ?? 0);
    await ctx.db.patch(args.reservationId, { paymentState: settlement.state, updatedAt: now });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "payment_manual_recorded",
      actor: staff.userId,
      payload: { paymentId, amountKobo: args.amountKobo, purpose: args.purpose, reference: args.reference },
    });
    return { paymentId, settlement, replay: false };
  },
});

/**
 * Record an approved refund settlement (manual path). The refund AMOUNT was
 * already computed by cancelReservation; this records that the operator
 * actually returned the money. Deposits are handled through the same purpose
 * field with `deposit` refunds — never mixed into accommodation revenue.
 */
export const recordManualRefund = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    reservationId: v.id("shortlet_reservations"),
    amountKobo: v.number(),
    purpose: v.union(v.literal("accommodation"), v.literal("deposit")),
    reference: v.string(),
    evidenceNote: v.string(),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "finance",
    });
    const reservation: any = await ctx.db.get(args.reservationId);
    if (!reservation || reservation.firmId !== staff.firmId) {
      throw new Error("Reservation not found in your workspace.");
    }
    if (!Number.isInteger(args.amountKobo) || args.amountKobo <= 0) {
      throw new Error("INVALID_AMOUNT: amounts are integer kobo.");
    }
    const pending = await ctx.db
      .query("shortlet_payments")
      .withIndex("by_reservation", (q: any) => q.eq("reservationId", args.reservationId))
      .collect();
    const openRefund = (pending as any[]).find(
      (p) => p.purpose === "refund" && p.status === "refund_pending"
    );
    const now = Date.now();
    let paymentId: string;
    if (openRefund) {
      await ctx.db.patch(openRefund._id, {
        status: "refunded",
        amountKobo: args.amountKobo,
        refundReference: args.reference,
        refundedAt: now,
        evidenceNote: args.evidenceNote,
        updatedAt: now,
      });
      paymentId = openRefund._id;
    } else {
      paymentId = await ctx.db.insert("shortlet_payments", {
        firmId: staff.firmId,
        reservationId: args.reservationId,
        purpose: "refund",
        amountKobo: args.amountKobo,
        provider: "manual",
        providerReference: args.reference,
        status: "refunded",
        verificationMethod: "operator_manual",
        refundReference: args.reference,
        refundedAt: now,
        recordedBy: staff.userId,
        evidenceNote: args.evidenceNote,
        idempotencyKey: args.idempotencyKey,
        createdAt: now,
        updatedAt: now,
      });
    }
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "refund_manual_recorded",
      actor: staff.userId,
      payload: { paymentId, amountKobo: args.amountKobo, purpose: args.purpose },
    });
    return { paymentId };
  },
});

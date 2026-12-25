/**
 * reservations.ts — the reservation state machine (brief §15).
 *
 * Every transition has: a validated actor, a permitted source state, a
 * server-side guard, the required side effects and an audit event. The UI
 * NEVER patches reservation state directly; these functions are the only
 * writers.
 *
 * Confirmation is DUAL-TRACKED and never conflated (brief §15/§17):
 *   - provider_verified: a provider-settled accommodation payment exists.
 *   - operator_manual: an authorised staff member recorded a manual payment or
 *     approved the booking under the operator's policy. Audit-logged, clearly
 *     labelled, and NEVER presented as provider-verified.
 */

import { internalMutation, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { requireShortletStaff } from "./shortlet/guards";
import { enumerateNights } from "./shortlet/nights";
import { computeCancellationRefund, DEFAULT_CANCELLATION_POLICY, type CancellationPolicy } from "./shortlet/pricing";
import { upsertGuestInternal } from "./shortletGuests";

async function touchAnchor(ctx: any, listingId: string) {
  const anchor: any = await ctx.db
    .query("shortlet_inventory_anchors")
    .withIndex("by_listing", (q: any) => q.eq("listingId", listingId))
    .first();
  if (anchor) await ctx.db.patch(anchor._id, { version: (anchor.version ?? 0) + 1, updatedAt: Date.now() });
}

async function recordEvent(
  ctx: any,
  firmId: string,
  eventType: string,
  opts: { reservationId?: string; actor?: string; payload?: any; idempotencyKey?: string } = {}
) {
  await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
    firmId,
    reservationId: opts.reservationId,
    eventType,
    actor: opts.actor,
    payload: opts.payload,
    idempotencyKey: opts.idempotencyKey,
  });
}

/** Convert an active hold into a reserved reservation (the hold → reserve step). */
export const reserveFromHold = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    holdId: v.id("shortlet_holds"),
    guestName: v.optional(v.string()),
    guestEmail: v.optional(v.string()),
    guestPhone: v.optional(v.string()),
    adults: v.optional(v.number()),
    children: v.optional(v.number()),
    notes: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_bookings",
    });
    const hold: any = await ctx.db.get(args.holdId);
    if (!hold || hold.firmId !== staff.firmId) throw new Error("Hold not found in your workspace.");
    if (hold.status === "converted") {
      const existing = await ctx.db
        .query("shortlet_reservations")
        .withIndex("by_hold", (q: any) => q.eq("holdId", args.holdId))
        .first();
      if (existing) return { reservationId: existing._id, replay: true };
    }
    if (hold.status !== "active") throw new Error("HOLD_NOT_ACTIVE: this hold is no longer usable.");
    if ((hold.expiresAt as number) < Date.now()) throw new Error("HOLD_EXPIRED: request a new hold.");

    const guestId = await upsertGuestInternal(ctx, staff.firmId, {
      name: args.guestName,
      email: args.guestEmail ?? hold.guestEmail,
      phone: args.guestPhone,
    });
    const now = Date.now();
    const quote = hold.quote ?? {};
    const reservationId = await ctx.db.insert("shortlet_reservations", {
      firmId: staff.firmId,
      listingId: hold.listingId,
      guestId,
      status: "reserved",
      checkIn: hold.checkIn,
      checkOut: hold.checkOut,
      nights: quote.nights ?? 0,
      adults: args.adults,
      children: args.children,
      source: hold.source ?? "staff",
      quoteSnapshot: quote,
      accommodationKobo: quote.accommodationKobo,
      extrasKobo: quote.extrasKobo,
      cleaningKobo: quote.cleaningKobo,
      depositKobo: quote.refundableDepositKobo,
      totalKobo: quote.totalKobo,
      paymentState: "unpaid",
      holdId: args.holdId,
      cancellationPolicySnapshot: DEFAULT_CANCELLATION_POLICY,
      notes: args.notes,
      idempotencyKey: args.idempotencyKey,
      createdBy: staff.userId,
      createdAt: now,
      updatedAt: now,
    });

    // Nights: held → reserved (same rows; the reservation takes ownership).
    await touchAnchor(ctx, hold.listingId);
    const heldNights = await ctx.db
      .query("shortlet_availability_nights")
      .withIndex("by_hold", (q: any) => q.eq("holdId", args.holdId))
      .collect();
    for (const row of heldNights as any[]) {
      if (row.state !== "held") throw new Error("NIGHT_STATE_CONFLICT: inventory changed during reservation.");
      await ctx.db.patch(row._id, {
        state: "reserved",
        reservationId,
        updatedAt: now,
      });
    }
    await ctx.db.patch(args.holdId, { status: "converted" });

    await recordEvent(ctx, staff.firmId, "reservation_reserved", {
      reservationId,
      actor: staff.userId,
      payload: { holdId: args.holdId, listingId: hold.listingId, nights: quote.nights },
    });
    return { reservationId, replay: false };
  },
});

/**
 * Manual / external booking (WhatsApp, phone, Airbnb, walk-in…). Creates the
 * reservation AND its nights in one transaction; the nights are blocked the
 * moment the booking is accepted (brief §11).
 */
export const createManualReservation = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    listingId: v.id("shortlet_listings"),
    checkIn: v.string(),
    checkOut: v.string(),
    guests: v.number(),
    guestName: v.optional(v.string()),
    guestEmail: v.optional(v.string()),
    guestPhone: v.optional(v.string()),
    source: v.string(),
    externalRef: v.optional(v.string()),
    markPaid: v.optional(v.boolean()),
    notes: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_bookings",
    });
    if (args.idempotencyKey) {
      const existing = await ctx.db
        .query("shortlet_reservations")
        .withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", args.idempotencyKey))
        .first();
      if (existing && (existing as any).firmId === staff.firmId) {
        return { reservationId: existing._id, replay: true };
      }
    }
    const listing: any = await ctx.db.get(args.listingId);
    if (!listing || listing.firmId !== staff.firmId) throw new Error("Listing not found in your workspace.");
    const nights = enumerateNights(args.checkIn, args.checkOut);
    const now = Date.now();
    const guestId = await upsertGuestInternal(ctx, staff.firmId, {
      name: args.guestName,
      email: args.guestEmail,
      phone: args.guestPhone,
    });
    const baseKobo = listing.baseNightlyKobo ?? 0;
    const reservationId = await ctx.db.insert("shortlet_reservations", {
      firmId: staff.firmId,
      listingId: args.listingId,
      guestId,
      status: "confirmed",
      checkIn: args.checkIn,
      checkOut: args.checkOut,
      nights: nights.length,
      source: args.source,
      externalRef: args.externalRef,
      quoteSnapshot: { nights: nights.length, guests: args.guests, perNight: nights.map((n) => ({ night: n, rateKobo: baseKobo, source: "manual" })) },
      accommodationKobo: baseKobo * nights.length,
      totalKobo: baseKobo * nights.length,
      paymentState: args.markPaid ? "paid" : "unpaid",
      confirmationMethod: "operator_manual",
      confirmedBy: staff.userId,
      cancellationPolicySnapshot: DEFAULT_CANCELLATION_POLICY,
      notes: args.notes,
      idempotencyKey: args.idempotencyKey,
      createdBy: staff.userId,
      createdAt: now,
      updatedAt: now,
    });
    const anchor: any = await ctx.db
      .query("shortlet_inventory_anchors")
      .withIndex("by_listing", (q: any) => q.eq("listingId", args.listingId))
      .first();
    if (!anchor) throw new Error("Inventory anchor missing — re-create the listing.");
    await ctx.db.patch(anchor._id, { version: (anchor.version ?? 0) + 1, updatedAt: now });
    for (const night of nights) {
      const existing = await ctx.db
        .query("shortlet_availability_nights")
        .withIndex("by_listing_night", (q: any) =>
          q.eq("listingId", args.listingId).eq("nightDate", night)
        )
        .first();
      if (existing) {
        const state = String((existing as any).state);
        // OCCUPYING_STATES (convex/shortlet/nights.ts): every state except
        // "available" holds the night. The old check listed only
        // held/reserved/confirmed, so a manual booking silently OVERWROTE a
        // blocked or maintenance night into "confirmed" (2026-12-25 defect —
        // inconsistent with the hold/public paths, which refuse correctly).
        if (state !== "available") {
          throw new Error(`NIGHT_UNAVAILABLE: ${night} is already ${state}.`);
        }
        await ctx.db.patch(existing._id, {
          state: "confirmed",
          reservationId,
          updatedAt: now,
        });
      } else {
        await ctx.db.insert("shortlet_availability_nights", {
          firmId: staff.firmId,
          listingId: args.listingId,
          nightDate: night,
          state: "confirmed",
          reservationId,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    await recordEvent(ctx, staff.firmId, "reservation_manual_created", {
      reservationId,
      actor: staff.userId,
      payload: { listingId: args.listingId, source: args.source, nights: nights.length, markPaid: !!args.markPaid },
    });
    return { reservationId, replay: false };
  },
});

function isProviderVerifiedPaid(payment: any): boolean {
  return (
    payment &&
    payment.purpose === "accommodation" &&
    payment.status === "paid" &&
    payment.verificationMethod === "provider_verified"
  );
}

/**
 * Confirm a reserved reservation. The `method` decides the guard:
 *  - provider_verified requires a provider-settled accommodation payment,
 *  - operator_manual requires finance/bookings capability and an audit note.
 */
export const confirmReservation = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    reservationId: v.id("shortlet_reservations"),
    method: v.union(v.literal("provider_verified"), v.literal("operator_manual")),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_bookings",
    });
    const reservation: any = await ctx.db.get(args.reservationId);
    if (!reservation || reservation.firmId !== staff.firmId) {
      throw new Error("Reservation not found in your workspace.");
    }
    if (reservation.status !== "reserved") {
      throw new Error(`INVALID_TRANSITION: reserved → confirmed required, current state is ${reservation.status}.`);
    }
    if (args.method === "provider_verified") {
      const payments = await ctx.db
        .query("shortlet_payments")
        .withIndex("by_reservation", (q: any) => q.eq("reservationId", args.reservationId))
        .collect();
      const settled = (payments as any[]).some((p) => isProviderVerifiedPaid(p));
      if (!settled) {
        throw new Error(
          "PROVIDER_PAYMENT_REQUIRED: a provider-verified accommodation payment must exist before provider confirmation."
        );
      }
    } else {
      // operator_manual: the manage_bookings capability is already enforced at
      // the top of this mutation; the audit note is mandatory so every manual
      // confirmation carries a human reason (brief §17).
      if (!args.note || args.note.trim().length < 3) {
        throw new Error("AUDIT_NOTE_REQUIRED: manual confirmation requires a reason (e.g. bank transfer reference).");
      }
    }
    const now = Date.now();
    await touchAnchor(ctx, reservation.listingId);
    const nightRows = await ctx.db
      .query("shortlet_availability_nights")
      .withIndex("by_reservation", (q: any) => q.eq("reservationId", args.reservationId))
      .collect();
    for (const row of nightRows as any[]) {
      await ctx.db.patch(row._id, { state: "confirmed", updatedAt: now });
    }
    await ctx.db.patch(args.reservationId, {
      status: "confirmed",
      confirmationMethod: args.method,
      confirmedBy: staff.userId,
      updatedAt: now,
    });
    await recordEvent(ctx, staff.firmId, "reservation_confirmed", {
      reservationId: args.reservationId,
      actor: staff.userId,
      payload: { method: args.method, note: args.note },
    });
    return { ok: true };
  },
});

/**
 * Cancel with a policy-computed refund decision (brief §18). Nights are
 * released ONLY when the policy permits (or an operator override is given).
 * Retained-charge cancellations keep the nights blocked until closeout.
 */
export const cancelReservation = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    reservationId: v.id("shortlet_reservations"),
    reason: v.string(),
    operatorReleaseOverride: v.optional(v.boolean()),
    todayISO: v.optional(v.string()), // injectable for tests; defaults to Lagos today
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_bookings",
    });
    const reservation: any = await ctx.db.get(args.reservationId);
    if (!reservation || reservation.firmId !== staff.firmId) {
      throw new Error("Reservation not found in your workspace.");
    }
    if (reservation.status !== "reserved" && reservation.status !== "confirmed") {
      throw new Error(`INVALID_TRANSITION: cannot cancel a ${reservation.status} reservation.`);
    }
    const policy: CancellationPolicy = reservation.cancellationPolicySnapshot ?? DEFAULT_CANCELLATION_POLICY;
    const today = args.todayISO ?? new Date(Date.now() + 3600000).toISOString().slice(0, 10);
    const refund = computeCancellationRefund(
      { accommodationKobo: reservation.accommodationKobo ?? 0, checkIn: reservation.checkIn },
      policy,
      today,
      { operatorReleaseOverride: args.operatorReleaseOverride }
    );
    const now = Date.now();
    await touchAnchor(ctx, reservation.listingId);
    const nightRows = await ctx.db
      .query("shortlet_availability_nights")
      .withIndex("by_reservation", (q: any) => q.eq("reservationId", args.reservationId))
      .collect();
    for (const row of nightRows as any[]) {
      if (refund.releaseNights) {
        await ctx.db.delete(row._id);
      } else {
        await ctx.db.patch(row._id, {
          state: "blocked",
          blockedReason: `cancelled:${refund.reason}`,
          updatedAt: now,
        });
      }
    }
    await ctx.db.patch(args.reservationId, {
      status: "cancelled",
      cancelledReason: `${refund.reason}:${args.reason}`,
      updatedAt: now,
    });
    if (refund.refundAccommodationKobo > 0) {
      await ctx.db.insert("shortlet_payments", {
        firmId: staff.firmId,
        reservationId: args.reservationId,
        purpose: "refund",
        amountKobo: refund.refundAccommodationKobo,
        status: "refund_pending",
        verificationMethod: "provider_refund",
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.patch(args.reservationId, { paymentState: "refund_pending", updatedAt: now });
    }
    await recordEvent(ctx, staff.firmId, "reservation_cancelled", {
      reservationId: args.reservationId,
      actor: staff.userId,
      payload: { cancelReason: args.reason, ...refund },
    });
    return { ok: true, refund };
  },
});

/** Arrival. Guarded: only a confirmed reservation may check in. */
export const checkIn = mutation({
  args: { sessionToken: v.optional(v.string()), reservationId: v.id("shortlet_reservations") },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_bookings",
    });
    const reservation: any = await ctx.db.get(args.reservationId);
    if (!reservation || reservation.firmId !== staff.firmId) {
      throw new Error("Reservation not found in your workspace.");
    }
    if (reservation.status !== "confirmed") {
      throw new Error(`INVALID_TRANSITION: confirmed → checked_in required, current state is ${reservation.status}.`);
    }
    const now = Date.now();
    await ctx.db.patch(args.reservationId, { status: "checked_in", updatedAt: now });
    await recordEvent(ctx, staff.firmId, "guest_checked_in", {
      reservationId: args.reservationId,
      actor: staff.userId,
    });
    return { ok: true };
  },
});

/**
 * Departure. Creates the turnover/inspection task (Stage 4 hook) and moves the
 * reservation to checked_out. Checkout is NOT availability — the unit becomes
 * ready only when the housekeeping task completes.
 */
export const checkOut = mutation({
  args: { sessionToken: v.optional(v.string()), reservationId: v.id("shortlet_reservations") },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_bookings",
    });
    const reservation: any = await ctx.db.get(args.reservationId);
    if (!reservation || reservation.firmId !== staff.firmId) {
      throw new Error("Reservation not found in your workspace.");
    }
    if (reservation.status !== "checked_in") {
      throw new Error(`INVALID_TRANSITION: checked_in → checked_out required, current state is ${reservation.status}.`);
    }
    const now = Date.now();
    await ctx.db.patch(args.reservationId, { status: "checked_out", updatedAt: now });
    await ctx.db.insert("tasks", {
      firmId: staff.firmId,
      title: `Turnover: ${String(reservation.checkOut)} — inspect, clean, restock`,
      description: `Checkout inspection and turnover for reservation ${args.reservationId}. Log damage with photos; mark ready only after the checklist completes.`,
      status: "pending",
      priority: "high",
      assigneeType: "team",
      isSystem: true,
      shortletReservationId: args.reservationId,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    });
    await recordEvent(ctx, staff.firmId, "guest_checked_out", {
      reservationId: args.reservationId,
      actor: staff.userId,
      payload: { turnoverTaskCreated: true },
    });
    return { ok: true };
  },
});

/**
 * Closeout: releases the nights for resale (final step of the turnover) and
 * closes the reservation. Deposits are settled by the deposit workflow, never
 * automatically here.
 */
export const closeReservation = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    reservationId: v.id("shortlet_reservations"),
    releaseNights: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_bookings",
    });
    const reservation: any = await ctx.db.get(args.reservationId);
    if (!reservation || reservation.firmId !== staff.firmId) {
      throw new Error("Reservation not found in your workspace.");
    }
    if (reservation.status !== "checked_out" && reservation.status !== "cancelled" && reservation.status !== "no_show") {
      throw new Error(`INVALID_TRANSITION: cannot close from ${reservation.status}.`);
    }
    const now = Date.now();
    await touchAnchor(ctx, reservation.listingId);
    const nightRows = await ctx.db
      .query("shortlet_availability_nights")
      .withIndex("by_reservation", (q: any) => q.eq("reservationId", args.reservationId))
      .collect();
    for (const row of nightRows as any[]) {
      if (args.releaseNights !== false) await ctx.db.delete(row._id);
    }
    await ctx.db.patch(args.reservationId, { status: "closed", updatedAt: now });
    await recordEvent(ctx, staff.firmId, "reservation_closed", {
      reservationId: args.reservationId,
      actor: staff.userId,
      payload: { releasedNights: args.releaseNights !== false },
    });
    return { ok: true };
  },
});

export const getReservations = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(v.string()),
    listingId: v.optional(v.id("shortlet_listings")),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    if (args.status) {
      return await ctx.db
        .query("shortlet_reservations")
        .withIndex("by_firm_status", (q: any) => q.eq("firmId", staff.firmId).eq("status", args.status as string))
        .collect();
    }
    if (args.listingId) {
      const listing: any = await ctx.db.get(args.listingId);
      if (!listing || listing.firmId !== staff.firmId) return [];
      return await ctx.db
        .query("shortlet_reservations")
        .withIndex("by_listing", (q: any) => q.eq("listingId", args.listingId as any))
        .collect();
    }
    return await ctx.db
      .query("shortlet_reservations")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .take(500);
  },
});

/**
 * INTERNAL: provider settlement hook. A future webhook (gate G3) calls this
 * after signature + amount verification. It is NOT reachable from the client.
 */
export const settleProviderPaymentInternal = internalMutation({
  args: {
    reservationId: v.id("shortlet_reservations"),
    providerReference: v.string(),
    amountKobo: v.number(),
    purpose: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const reservation: any = await ctx.db.get(args.reservationId);
    if (!reservation) throw new Error("Reservation not found.");
    const now = Date.now();
    // Amount truth: sum the settled accommodation payments, compute the
    // outstanding from the server-side total, and reject underpayment.
    const payments = await ctx.db
      .query("shortlet_payments")
      .withIndex("by_reservation", (q: any) => q.eq("reservationId", args.reservationId))
      .collect();
    const received = (payments as any[])
      .filter((p) => p.purpose === "accommodation" && p.status === "paid")
      .reduce((sum, p) => sum + (p.amountKobo ?? 0), 0);
    const total = reservation.totalKobo ?? 0;
    const outstanding = Math.max(0, total - received);
    if (args.amountKobo < outstanding) {
      // The webhook's verified amount must cover the outstanding; underpayment
      // is rejected, never partially confirmed (payments.ts convention).
      throw new Error("AMOUNT_BELOW_OUTSTANDING");
    }
    const paymentId = await ctx.db.insert("shortlet_payments", {
      firmId: reservation.firmId,
      reservationId: args.reservationId,
      purpose: args.purpose ?? "accommodation",
      amountKobo: args.amountKobo,
      provider: "paystack",
      providerReference: args.providerReference,
      status: "paid",
      verificationMethod: "provider_verified",
      amountReceivedKobo: args.amountKobo,
      outstandingKobo: Math.max(0, (reservation.totalKobo ?? args.amountKobo) - args.amountKobo),
      paidAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.patch(args.reservationId, { paymentState: "paid", updatedAt: now });
    await recordEvent(ctx, reservation.firmId, "payment_provider_settled", {
      reservationId: args.reservationId,
      payload: { paymentId, providerReference: args.providerReference, amountKobo: args.amountKobo },
    });
    return { paymentId };
  },
});


/**
 * services.ts — operator-configured optional services and guest requests
 * (brief §21). A request NEVER becomes a charge by itself: the operator
 * approves the service AND its price first; charging is a separate step that
 * records a payment against the correct reservation.
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { requireShortletStaff } from "./shortlet/guards";

export const upsertServiceItem = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    serviceItemId: v.optional(v.id("shortlet_service_items")),
    listingId: v.optional(v.id("shortlet_listings")),
    name: v.string(),
    description: v.optional(v.string()),
    priceKobo: v.number(),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_listings",
    });
    if (args.listingId) {
      const l: any = await ctx.db.get(args.listingId);
      if (!l || l.firmId !== staff.firmId) throw new Error("Listing not found in your workspace.");
    }
    const now = Date.now();
    if (!Number.isInteger(args.priceKobo) || args.priceKobo < 0) {
      throw new Error("INVALID_AMOUNT: prices are integer kobo.");
    }
    if (args.serviceItemId) {
      const item: any = await ctx.db.get(args.serviceItemId);
      if (!item || item.firmId !== staff.firmId) throw new Error("Service item not found in your workspace.");
      await ctx.db.patch(args.serviceItemId, {
        name: args.name,
        description: args.description,
        priceKobo: args.priceKobo,
        isActive: args.isActive ?? item.isActive,
        listingId: args.listingId ?? item.listingId,
        updatedAt: now,
      });
      return { serviceItemId: args.serviceItemId, updated: true };
    }
    const id = await ctx.db.insert("shortlet_service_items", {
      firmId: staff.firmId,
      listingId: args.listingId,
      name: args.name,
      description: args.description,
      priceKobo: args.priceKobo,
      isActive: args.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    });
    return { serviceItemId: id, updated: false };
  },
});

export const getServiceItems = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    return await ctx.db
      .query("shortlet_service_items")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
  },
});

/** Guest or staff requests a service — creates a request, not a charge. */
export const requestService = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    reservationId: v.id("shortlet_reservations"),
    serviceItemId: v.id("shortlet_service_items"),
    requestedAtISO: v.optional(v.string()),
    notes: v.optional(v.string()),
    requestedByPortal: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    // Guests requesting through the portal arrive without a session; staff use
    // their session. Public portal requests are enabled with the portal flag.
    let actor = "portal_guest";
    let firmId: string | null = null;
    if (args.sessionToken) {
      const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
      actor = staff.userId;
      firmId = staff.firmId;
    }
    const reservation: any = await ctx.db.get(args.reservationId);
    if (!reservation) throw new Error("Reservation not found.");
    if (firmId && reservation.firmId !== firmId) {
      throw new Error("Reservation not found in your workspace.");
    }
    if (!args.requestedByPortal) {
      // Staff path already authenticated; portal path is gated below.
    } else {
      const row = await ctx.db
        .query("feature_flags")
        .withIndex("by_firm_flag", (q: any) =>
          q.eq("firmId", String(reservation.firmId)).eq("flagKey", "shortletGuestPortal")
        )
        .first();
      if (!row || !(row as any).enabled) {
        throw new Error("PORTAL_DISABLED: the guest portal is not enabled for this operator yet.");
      }
    }
    const item: any = await ctx.db.get(args.serviceItemId);
    if (!item || item.firmId !== reservation.firmId || !item.isActive) {
      throw new Error("SERVICE_UNAVAILABLE: this service is not offered.");
    }
    const now = Date.now();
    const id = await ctx.db.insert("shortlet_service_requests", {
      firmId: String(reservation.firmId),
      reservationId: args.reservationId,
      serviceItemId: args.serviceItemId,
      serviceName: item.name,
      requestedAt: now,
      requestedBy: actor,
      requestedPriceKobo: item.priceKobo,
      status: "requested",
      notes: args.notes,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: String(reservation.firmId),
      eventType: "service_requested",
      actor,
      payload: { reservationId: args.reservationId, serviceItemId: args.serviceItemId },
    });
    return { serviceRequestId: id };
  },
});

/** Operator approves the request AND its price — the price snapshot is binding. */
export const decideServiceRequest = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    serviceRequestId: v.id("shortlet_service_requests"),
    decision: v.union(v.literal("approved"), v.literal("rejected")),
    approvedPriceKobo: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_bookings",
    });
    const req: any = await ctx.db.get(args.serviceRequestId);
    if (!req || req.firmId !== staff.firmId) throw new Error("Service request not found in your workspace.");
    if (req.status !== "requested") throw new Error(`INVALID_TRANSITION: cannot ${args.decision} a ${req.status} request.`);
    const now = Date.now();
    const approvedPrice =
      args.decision === "approved"
        ? (args.approvedPriceKobo ?? req.requestedPriceKobo ?? 0)
        : undefined;
    await ctx.db.patch(args.serviceRequestId, {
      status: args.decision,
      approvedPriceKobo: approvedPrice,
      approvedBy: staff.userId,
      updatedAt: now,
    });
    if (args.decision === "approved" && (approvedPrice ?? 0) > 0) {
      await ctx.db.insert("shortlet_payments", {
        firmId: staff.firmId,
        reservationId: req.reservationId,
        purpose: "extra",
        amountKobo: approvedPrice as number,
        status: "unpaid",
        verificationMethod: "operator_manual",
        recordedBy: staff.userId,
        evidenceNote: `Approved service: ${req.serviceName}`,
        createdAt: now,
        updatedAt: now,
      });
    }
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "service_decided",
      actor: staff.userId,
      payload: { serviceRequestId: args.serviceRequestId, decision: args.decision, approvedPrice },
    });
    return { ok: true };
  },
});

export const getServiceRequests = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    if (args.status) {
      return await ctx.db
        .query("shortlet_service_requests")
        .withIndex("by_firm_status", (q: any) => q.eq("firmId", staff.firmId).eq("status", args.status as string))
        .collect();
    }
    return await ctx.db
      .query("shortlet_service_requests")
      .withIndex("by_firm_status", (q: any) => q.eq("firmId", staff.firmId).eq("status", "requested"))
      .collect();
  },
});

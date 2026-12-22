/**
 * events.ts — append-only Shortlet event/outbox record.
 *
 * Every reservation state transition, payment movement and portal-token action
 * writes an event. Events are the audit trail for the brief's "validated actor,
 * guard, side effects, audit event" requirement. They are append-only: nothing
 * in the product updates or deletes them.
 */

import { internalMutation } from "./_generated/server";
import { v } from "convex/values";

export const recordShortletEvent = internalMutation({
  args: {
    firmId: v.string(),
    reservationId: v.optional(v.string()),
    eventType: v.string(),
    actor: v.optional(v.string()),
    payload: v.optional(v.any()),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.idempotencyKey) {
      const existing = await ctx.db
        .query("shortlet_events")
        .withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", args.idempotencyKey))
        .first();
      if (existing) return existing._id;
    }
    return await ctx.db.insert("shortlet_events", {
      firmId: args.firmId,
      reservationId: args.reservationId,
      eventType: args.eventType,
      actor: args.actor,
      payload: args.payload,
      idempotencyKey: args.idempotencyKey,
      createdAt: Date.now(),
    });
  },
});

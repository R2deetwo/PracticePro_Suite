/**
 * guests.ts — the Shortlet guest entity.
 *
 * A guest is NOT a tenant (ADR-0008 D7). Records are firm-scoped, keyed by
 * email within the firm, and carry the minimum information required. Erasure
 * is a documented workflow (soft delete now; hard purge with the privacy
 * review, gate G5).
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireShortletStaff } from "./shortlet/guards";

async function upsertGuestInternal(
  ctx: any,
  firmId: string,
  data: { name?: string; email?: string; phone?: string; consentAt?: number }
): Promise<string> {
  const email = data.email ? String(data.email).toLowerCase().trim() : undefined;
  if (email) {
    const existing = await ctx.db
      .query("shortlet_guests")
      .withIndex("by_firm_email", (q: any) => q.eq("firmId", firmId).eq("email", email))
      .first();
    if (existing) {
      const patch: Record<string, any> = { updatedAt: Date.now() };
      if (data.name && !(existing as any).name) patch.name = data.name;
      if (data.phone && !(existing as any).phone) patch.phone = data.phone;
      if (data.consentAt && !(existing as any).consentAt) patch.consentAt = data.consentAt;
      await ctx.db.patch(existing._id, patch);
      return existing._id;
    }
  }
  const now = Date.now();
  return await ctx.db.insert("shortlet_guests", {
    firmId,
    name: data.name,
    email,
    phone: data.phone,
    consentAt: data.consentAt,
    createdAt: now,
    updatedAt: now,
  });
}

export const upsertGuest = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    consentAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_bookings",
    });
    const guestId = await upsertGuestInternal(ctx, staff.firmId, args);
    return { guestId };
  },
});

export const getGuests = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    return await ctx.db
      .query("shortlet_guests")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
  },
});

export { upsertGuestInternal };

/**
 * availability.ts — operator-facing availability and calendar reads.
 *
 * The night rows are the source of truth; "available" is the ABSENCE of an
 * occupying row (held/reserved/confirmed/blocked/maintenance). The calendar is
 * a projection, never an input.
 */

import { query } from "./_generated/server";
import { v } from "convex/values";
import { requireShortletStaff } from "./shortlet/guards";
import { enumerateNights, OCCUPYING_STATES } from "./shortlet/nights";

export const getAvailability = query({
  args: {
    sessionToken: v.optional(v.string()),
    listingId: v.id("shortlet_listings"),
    from: v.string(),
    to: v.string(),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    const listing: any = await ctx.db.get(args.listingId);
    if (!listing || listing.firmId !== staff.firmId) {
      throw new Error("Listing not found in your workspace.");
    }
    const nights = enumerateNights(args.from, args.to);
    const rows = await ctx.db
      .query("shortlet_availability_nights")
      .withIndex("by_listing_night", (q: any) => q.eq("listingId", args.listingId))
      .collect();
    const byDate = new Map<string, any>();
    for (const row of rows as any[]) byDate.set(row.nightDate, row);
    return nights.map((night) => {
      const row = byDate.get(night);
      const state = row ? String(row.state) : "available";
      return {
        nightDate: night,
        state,
        available: !OCCUPYING_STATES.includes(state as any),
        reservationId: row?.reservationId ?? undefined,
        blockedReason: row?.blockedReason ?? undefined,
      };
    });
  },
});

/** Operator calendar across all listings (bounded: one month window per call). */
export const getFirmCalendar = query({
  args: {
    sessionToken: v.optional(v.string()),
    from: v.string(),
    to: v.string(),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    const listings = await ctx.db
      .query("shortlet_listings")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const nights = enumerateNights(args.from, args.to);
    const rows = await ctx.db
      .query("shortlet_availability_nights")
      .withIndex("by_firm_state", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const byListing = new Map<string, Map<string, any>>();
    for (const row of rows as any[]) {
      let m = byListing.get(row.listingId);
      if (!m) { m = new Map(); byListing.set(row.listingId, m); }
      m.set(row.nightDate, row);
    }
    return (listings as any[]).map((l) => ({
      listingId: l._id,
      title: l.title,
      slug: l.slug,
      status: l.status,
      nights: nights.map((n) => {
        const row = byListing.get(l._id)?.get(n);
        const state = row ? String(row.state) : "available";
        return { nightDate: n, state, available: !OCCUPYING_STATES.includes(state as any) };
      }),
    }));
  },
});

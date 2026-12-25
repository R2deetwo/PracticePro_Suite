/**
 * listings.ts — Shortlet accommodation inventory (Stage 1).
 *
 * The existing `properties` table remains the source of ownership/address data;
 * shortlet listings reference a property and carry their own bookable identity,
 * policies and publication state (ADR-0008 D2; brief §9). The untyped embedded
 * property unit array is explicitly NOT the booking inventory.
 *
 * Every write is firm-scoped through requireShortletStaff; the caller's firm is
 * the only firm a listing may be created in.
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireShortletStaff } from "./shortlet/guards";
import { internal } from "./_generated/api";
import { shortletCapacityFor } from "./shortletTiers";
import { enumerateNights } from "./shortlet/nights";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,60}$/;

function normaliseSlug(title: string, fallbackSeed: string): string {
  const base = String(title || fallbackSeed)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "listing";
}

export const createListing = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    propertyId: v.optional(v.string()),
    unitRef: v.optional(v.string()),
    title: v.string(),
    slug: v.optional(v.string()),
    description: v.optional(v.string()),
    accommodationType: v.optional(v.string()),
    maxGuests: v.optional(v.number()),
    bedrooms: v.optional(v.number()),
    bathrooms: v.optional(v.number()),
    amenities: v.optional(v.array(v.string())),
    locationNote: v.optional(v.string()),
    directions: v.optional(v.string()),
    photos: v.optional(v.array(v.object({
      storageId: v.optional(v.string()),
      url: v.optional(v.string()),
      caption: v.optional(v.string()),
      order: v.optional(v.number()),
    }))),
    checkInTime: v.optional(v.string()),
    checkOutTime: v.optional(v.string()),
    houseRules: v.optional(v.array(v.string())),
    baseNightlyKobo: v.optional(v.number()),
    weekendNightlyKobo: v.optional(v.number()),
    cleaningFeeKobo: v.optional(v.number()),
    extraGuestFeeKobo: v.optional(v.number()),
    extraGuestThreshold: v.optional(v.number()),
    refundableDepositKobo: v.optional(v.number()),
    minStayNights: v.optional(v.number()),
    maxStayNights: v.optional(v.number()),
    ownerId: v.optional(v.string()),
    timezone: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_listings",
    });
    const now = Date.now();

    // Capacity gate: creation-time only, never retroactive (capacity.ts rules).
    const firm: any = await ctx.db.get(staff.firmId as any);
    const cap = shortletCapacityFor(firm?.subscriptionPlan);
    const existing = await ctx.db
      .query("shortlet_listings")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const activeCount = existing.filter((l: any) => l.status !== "suspended").length;
    if (cap.listings !== null && activeCount >= cap.listings) {
      throw new Error(
        `CAPACITY_LIMIT SHORTLET_LISTINGS: your plan includes ${cap.listings} listings. Upgrade to add more.`
      );
    }

    let slug = (args.slug || normaliseSlug(args.title, "listing")).toLowerCase();
    if (!SLUG_RE.test(slug)) slug = normaliseSlug(args.title, "listing");
    // Slug uniqueness within the firm: checked inside this transaction. A
    // conflicting create retries with the same snapshot and fails cleanly.
    const slugTaken = existing.some((l: any) => l.slug === slug);
    if (slugTaken) slug = `${slug}-${Math.abs(now % 100000)}`;

    const listingId = await ctx.db.insert("shortlet_listings", {
      firmId: staff.firmId,
      propertyId: args.propertyId,
      unitRef: args.unitRef,
      title: args.title,
      slug,
      description: args.description,
      accommodationType: args.accommodationType,
      maxGuests: args.maxGuests,
      bedrooms: args.bedrooms,
      bathrooms: args.bathrooms,
      amenities: args.amenities,
      locationNote: args.locationNote,
      directions: args.directions,
      photos: args.photos,
      checkInTime: args.checkInTime ?? "14:00",
      checkOutTime: args.checkOutTime ?? "11:00",
      houseRules: args.houseRules,
      baseNightlyKobo: args.baseNightlyKobo,
      weekendNightlyKobo: args.weekendNightlyKobo,
      cleaningFeeKobo: args.cleaningFeeKobo,
      extraGuestFeeKobo: args.extraGuestFeeKobo,
      extraGuestThreshold: args.extraGuestThreshold ?? 1,
      refundableDepositKobo: args.refundableDepositKobo,
      minStayNights: args.minStayNights ?? 1,
      maxStayNights: args.maxStayNights,
      status: "draft",
      ownerId: args.ownerId,
      timezone: args.timezone ?? "Africa/Lagos",
      createdAt: now,
      updatedAt: now,
      createdBy: staff.userId,
    });

    // The inventory anchor is created WITH the listing so every later hold/
    // reserve/release mutates an existing row — the OCC serialization point
    // exists before any concurrency can happen (ADR-0008 D3).
    await ctx.db.insert("shortlet_inventory_anchors", {
      firmId: staff.firmId,
      listingId: listingId as any,
      version: 1,
      updatedAt: now,
    });

    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "listing_created",
      actor: staff.userId,
      payload: { listingId, slug, title: args.title },
    });

    return { listingId, slug };
  },
});

export const updateListing = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    listingId: v.id("shortlet_listings"),
    patch: v.object({
      title: v.optional(v.string()),
      description: v.optional(v.string()),
      accommodationType: v.optional(v.string()),
      maxGuests: v.optional(v.number()),
      bedrooms: v.optional(v.number()),
      bathrooms: v.optional(v.number()),
      amenities: v.optional(v.array(v.string())),
      locationNote: v.optional(v.string()),
      directions: v.optional(v.string()),
      photos: v.optional(v.array(v.object({
        storageId: v.optional(v.string()),
        url: v.optional(v.string()),
        caption: v.optional(v.string()),
        order: v.optional(v.number()),
      }))),
      checkInTime: v.optional(v.string()),
      checkOutTime: v.optional(v.string()),
      houseRules: v.optional(v.array(v.string())),
      baseNightlyKobo: v.optional(v.number()),
      weekendNightlyKobo: v.optional(v.number()),
      cleaningFeeKobo: v.optional(v.number()),
      extraGuestFeeKobo: v.optional(v.number()),
      extraGuestThreshold: v.optional(v.number()),
      refundableDepositKobo: v.optional(v.number()),
      minStayNights: v.optional(v.number()),
      maxStayNights: v.optional(v.number()),
      ownerId: v.optional(v.string()),
      timezone: v.optional(v.string()),
    }),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_listings",
    });
    const listing: any = await ctx.db.get(args.listingId);
    if (!listing || listing.firmId !== staff.firmId) {
      throw new Error("Listing not found in your workspace.");
    }
    await ctx.db.patch(args.listingId, { ...args.patch, updatedAt: Date.now() });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "listing_updated",
      actor: staff.userId,
      payload: { listingId: args.listingId, fields: Object.keys(args.patch) },
    });
    return { ok: true };
  },
});

export const setListingStatus = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    listingId: v.id("shortlet_listings"),
    status: v.union(
      v.literal("draft"),
      v.literal("published"),
      v.literal("blocked"),
      v.literal("suspended")
    ),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_listings",
    });
    const listing: any = await ctx.db.get(args.listingId);
    if (!listing || listing.firmId !== staff.firmId) {
      throw new Error("Listing not found in your workspace.");
    }
    await ctx.db.patch(args.listingId, { status: args.status, updatedAt: Date.now() });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "listing_status_changed",
      actor: staff.userId,
      payload: { listingId: args.listingId, status: args.status },
    });
    return { ok: true };
  },
});

export const getListing = query({
  args: {
    sessionToken: v.optional(v.string()),
    listingId: v.id("shortlet_listings"),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    const listing: any = await ctx.db.get(args.listingId);
    if (!listing || listing.firmId !== staff.firmId) return null;
    return listing;
  },
});

export const getListings = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    return await ctx.db
      .query("shortlet_listings")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
  },
});

/** Upsert a date block (maintenance / owner use) — an inventory event, not a reservation. */
export const blockNights = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    listingId: v.id("shortlet_listings"),
    checkIn: v.string(),
    checkOut: v.string(),
    reason: v.string(),
    kind: v.optional(v.union(v.literal("blocked"), v.literal("maintenance"))),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: args.kind === "maintenance" ? "maintenance" : "manage_listings",
    });
    const listing: any = await ctx.db.get(args.listingId);
    if (!listing || listing.firmId !== staff.firmId) {
      throw new Error("Listing not found in your workspace.");
    }
    const nights = enumerateNights(args.checkIn, args.checkOut);
    const anchor: any = await ctx.db
      .query("shortlet_inventory_anchors")
      .withIndex("by_listing", (q: any) => q.eq("listingId", args.listingId))
      .first();
    if (!anchor) throw new Error("Inventory anchor missing for listing — re-create the listing.");
    const now = Date.now();
    const kind = args.kind ?? "blocked";
    for (const night of nights) {
      const existing = await ctx.db
        .query("shortlet_availability_nights")
        .withIndex("by_listing_night", (q: any) =>
          q.eq("listingId", args.listingId).eq("nightDate", night)
        )
        .first();
      if (existing) {
        const state = String((existing as any).state);
        if (state === "held" || state === "reserved" || state === "confirmed") {
          throw new Error(
            `NIGHT_UNAVAILABLE: ${night} is already ${state}. Cancel the booking or pick other dates.`
          );
        }
        await ctx.db.patch(existing._id, { state: kind, blockedReason: args.reason, updatedAt: now });
      } else {
        await ctx.db.insert("shortlet_availability_nights", {
          firmId: staff.firmId,
          listingId: args.listingId,
          nightDate: night,
          state: kind,
          blockedReason: args.reason,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    await ctx.db.patch(anchor._id, { version: (anchor.version ?? 0) + 1, updatedAt: now });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "nights_blocked",
      actor: staff.userId,
      payload: { listingId: args.listingId, nights: nights.length, kind, reason: args.reason },
    });
    return { nights: nights.length };
  },
});

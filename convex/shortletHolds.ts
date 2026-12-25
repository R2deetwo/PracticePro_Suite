/**
 * holds.ts — temporary holds and the night-inventory serialization core.
 *
 * THE DOUBLE-BOOKING GUARANTEE (ADR-0008 D3; brief §11):
 * Convex has NO unique indexes. An index on (listingId, nightDate) is a lookup,
 * NOT a constraint. Uniqueness is enforced with the per-listing
 * `shortlet_inventory_anchors` row: every mutation that changes inventory
 * READS the anchor and PATCHES it inside the same transaction. When two
 * writers race on the same listing, Convex optimistic concurrency makes one
 * of them retry; on the retry it sees the winner's night rows and fails with
 * a structured NIGHT_UNAVAILABLE error. Only one writer can ever win.
 *
 * Holds are idempotent by client key and expire after a configurable window
 * (default 15 minutes, env SHORTLET_HOLD_MINUTES). The expiry cron never
 * touches nights that belong to a reservation (state held + matching holdId).
 */

import { internalMutation, mutation } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { requireShortletStaff } from "./shortlet/guards";
import { enumerateNights, OCCUPYING_STATES } from "./shortlet/nights";
import { computeQuote, QuoteValidationError, DEFAULT_CANCELLATION_POLICY } from "./shortlet/pricing";

export const HOLD_MINUTES_DEFAULT = 15;

function holdMinutes(): number {
  const raw = Number(process.env.SHORTLET_HOLD_MINUTES);
  if (Number.isFinite(raw) && raw > 0 && raw <= 120) return raw;
  return HOLD_MINUTES_DEFAULT;
}

/** Shared quote+validation core for staff and public hold creation. */
export async function validateHoldRequest(
  ctx: any,
  listingId: string,
  checkIn: string,
  checkOut: string,
  guests: number
) {
  const listing: any = await ctx.db.get(listingId as any);
  if (!listing) throw new Error("Listing not found.");
  const rules = await ctx.db
    .query("shortlet_pricing_rules")
    .withIndex("by_listing", (q: any) => q.eq("listingId", listingId))
    .collect();
  let quote;
  try {
    quote = computeQuote(listing, rules, checkIn, checkOut, guests);
  } catch (e) {
    if (e instanceof QuoteValidationError) throw e;
    throw new QuoteValidationError("INVALID_STAY", (e as Error).message);
  }
  return { listing, quote, policy: DEFAULT_CANCELLATION_POLICY };
}

/**
 * Ensure the nights are free (no occupying row) — must be called INSIDE the
 * transaction that also patched the anchor, so the retry-after-OCC sees the
 * winner's rows.
 */
async function assertNightsFree(ctx: any, listingId: string, nights: string[]) {
  const taken: string[] = [];
  for (const night of nights) {
    const existing = await ctx.db
      .query("shortlet_availability_nights")
      .withIndex("by_listing_night", (q: any) =>
        q.eq("listingId", listingId).eq("nightDate", night)
      )
      .first();
    if (existing && OCCUPYING_STATES.includes((existing as any).state as any)) {
      taken.push(`${night}:${(existing as any).state}`);
    }
  }
  if (taken.length > 0) {
    throw new Error(
      `NIGHT_UNAVAILABLE: the following nights are no longer available — ${taken.join(", ")}.`
    );
  }
}

async function touchAnchor(ctx: any, listingId: string) {
  const anchor: any = await ctx.db
    .query("shortlet_inventory_anchors")
    .withIndex("by_listing", (q: any) => q.eq("listingId", listingId))
    .first();
  if (!anchor) {
    // Legacy safety net: listings created before the anchor existed. The
    // primary path (createListing) inserts the anchor WITH the listing, so
    // this branch is for backward compatibility only.
    return await ctx.db.insert("shortlet_inventory_anchors", {
      firmId: "",
      listingId: listingId as any,
      version: 1,
      updatedAt: Date.now(),
    });
  }
  await ctx.db.patch(anchor._id, { version: (anchor.version ?? 0) + 1, updatedAt: Date.now() });
  return anchor._id;
}

async function insertHeldNights(
  ctx: any,
  firmId: string,
  listingId: string,
  nights: string[],
  holdId: string
) {
  const now = Date.now();
  for (const night of nights) {
    await ctx.db.insert("shortlet_availability_nights", {
      firmId,
      listingId: listingId as any,
      nightDate: night,
      state: "held",
      holdId,
      createdAt: now,
      updatedAt: now,
    });
  }
}

/** STAFF hold (manual bookings, operator-created holds). */
export const createHold = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    listingId: v.id("shortlet_listings"),
    checkIn: v.string(),
    checkOut: v.string(),
    guests: v.number(),
    source: v.optional(v.union(
      v.literal("staff"),
      v.literal("hosted"),
      v.literal("widget"),
      v.literal("api")
    )),
    guestEmail: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_bookings",
    });
    if (args.idempotencyKey) {
      // G4 fix (2026-12-22): replay ONLY a hold that is still LIVE — released,
      // expired or converted keys fall through and a fresh hold is created.
      // The previous `.first()` replay returned dead holds as usable.
      const existingRows = await ctx.db
        .query("shortlet_holds")
        .withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", args.idempotencyKey))
        .collect();
      const nowMs = Date.now();
      const live = (existingRows as any[]).find(
        (r) => r.firmId === staff.firmId && r.status === "active" && (r.expiresAt as number) > nowMs
      );
      if (live) {
        return { holdId: live._id, expiresAt: (live as any).expiresAt, quote: (live as any).quote, replay: true };
      }
    }
    // FIRM BINDING (G4 fix, 2026-12-22): the listing MUST belong to the
    // caller's own firm. Without this check a Shortlet staff member could
    // hold nights on ANOTHER firm's listing (listing IDs are exposed on
    // public surfaces), blocking the victim firm's inventory — the hold row
    // would carry the attacker's firmId, so the victim could not release it
    // either. Same convention and message as createManualReservation,
    // blockNights and getAvailability.
    const listingOwned: any = await ctx.db.get(args.listingId as any);
    if (!listingOwned || (listingOwned as any).firmId !== staff.firmId) {
      throw new Error("Listing not found in your workspace.");
    }
    const { listing, quote } = await validateHoldRequest(
      ctx, args.listingId, args.checkIn, args.checkOut, args.guests
    );
    const nights = enumerateNights(args.checkIn, args.checkOut);
    const now = Date.now();
    const expiresAt = now + holdMinutes() * 60000;

    const holdId = await ctx.db.insert("shortlet_holds", {
      firmId: staff.firmId,
      listingId: args.listingId,
      checkIn: args.checkIn,
      checkOut: args.checkOut,
      status: "active",
      expiresAt,
      quote,
      guestEmail: args.guestEmail,
      source: args.source ?? "staff",
      idempotencyKey: args.idempotencyKey,
      createdAt: now,
    });

    // Serialize + validate + write, in one transaction (OCC retry on conflict).
    await touchAnchor(ctx, args.listingId);
    await assertNightsFree(ctx, args.listingId, nights);
    await insertHeldNights(ctx, staff.firmId, args.listingId, nights, holdId as string);

    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "hold_created",
      actor: staff.userId,
      payload: { holdId, listingId: args.listingId, nights: nights.length, expiresAt },
    });
    void listing;
    return { holdId, expiresAt, quote, replay: false };
  },
});

/**
 * Release a hold (operator side). Only the owning firm may release; nights in
 * state `held` linked to this hold are removed. Confirmed inventory is never
 * released here.
 */
export const releaseHold = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    holdId: v.id("shortlet_holds"),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_bookings",
    });
    const hold: any = await ctx.db.get(args.holdId);
    if (!hold || hold.firmId !== staff.firmId) throw new Error("Hold not found in your workspace.");
    if (hold.status !== "active") return { ok: true, alreadyReleased: true };
    const anchor: any = await ctx.db
      .query("shortlet_inventory_anchors")
      .withIndex("by_listing", (q: any) => q.eq("listingId", hold.listingId))
      .first();
    if (anchor) await ctx.db.patch(anchor._id, { version: (anchor.version ?? 0) + 1, updatedAt: Date.now() });
    const heldNights = await ctx.db
      .query("shortlet_availability_nights")
      .withIndex("by_hold", (q: any) => q.eq("holdId", args.holdId))
      .collect();
    for (const row of heldNights as any[]) {
      if (row.state === "held") await ctx.db.delete(row._id);
    }
    await ctx.db.patch(args.holdId, { status: "released" });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "hold_released",
      actor: staff.userId,
      payload: { holdId: args.holdId },
    });
    return { ok: true };
  },
});

/**
 * CRON (registered in convex/crons.ts): expire overdue holds and release ONLY
 * their own held nights. Never touches rows belonging to a reservation — those
 * carry state reserved/confirmed/blocked and a reservationId.
 */
export const expireHolds = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const overdue = await ctx.db
      .query("shortlet_holds")
      .withIndex("by_status_expiry", (q: any) => q.eq("status", "active").lt("expiresAt", now))
      .take(100);
    let expired = 0;
    for (const hold of overdue as any[]) {
      const anchor: any = await ctx.db
        .query("shortlet_inventory_anchors")
        .withIndex("by_listing", (q: any) => q.eq("listingId", hold.listingId))
        .first();
      if (anchor) await ctx.db.patch(anchor._id, { version: (anchor.version ?? 0) + 1, updatedAt: now });
      const heldNights = await ctx.db
        .query("shortlet_availability_nights")
        .withIndex("by_hold", (q: any) => q.eq("holdId", hold._id))
        .collect();
      for (const row of heldNights as any[]) {
        if (row.state === "held" && !row.reservationId) await ctx.db.delete(row._id);
      }
      await ctx.db.patch(hold._id, { status: "expired" });
      await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
        firmId: hold.firmId,
        eventType: "hold_expired",
        payload: { holdId: hold._id, listingId: hold.listingId },
      });
      expired++;
    }
    return { expired };
  },
});

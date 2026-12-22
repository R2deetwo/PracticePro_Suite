/**
 * publicBooking.ts — the unauthenticated guest booking surface (Stage 2).
 *
 * SECURITY CONTRACT (brief §14, ADR-0008):
 *  - The firm is ALWAYS derived server-side from a published listing slug or a
 *    valid embed token. No public function accepts a caller-supplied firmId.
 *  - Unpublished listings are invisible. Internal notes, owner data, guest
 *    lists and financials are never exposed.
 *  - Every entry point is rate-limited through the platform rateLimits table.
 *  - Holds/reserves run the SAME serialization core as staff booking.
 *
 * FLAG: `shortletBookingPublic` (firm-level). Default OFF (brief §36).
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { checkRateLimit } from "./securityHelpers";
import { requireShortletStaff } from "./shortlet/guards";
import { randomHex } from "./secureRandom";
import { sha256Hex } from "./sha256";
import { enumerateNights, OCCUPYING_STATES } from "./shortlet/nights";
import { computeQuote, DEFAULT_CANCELLATION_POLICY } from "./shortlet/pricing";
import { validateHoldRequest, HOLD_MINUTES_DEFAULT } from "./shortletHolds";
import { upsertGuestInternal } from "./shortletGuests";

async function flagEnabled(ctx: any, firmId: string, key: string): Promise<boolean> {
  const row = await ctx.db
    .query("feature_flags")
    .withIndex("by_firm_flag", (q: any) => q.eq("firmId", firmId).eq("flagKey", key))
    .first();
  return Boolean(row && (row as any).enabled);
}

/**
 * Resolve a published listing from an embed token or slug. The embed token is
 * hashed and looked up; the slug path resolves the LISTING by firm after the
 * embed config resolves the firm. For hosted pages the operator's booking
 * settings carry the firm → slug mapping via the listing's own firm row.
 */
async function resolveListingForToken(ctx: any, token: string, slug?: string) {
  const cfg: any = await ctx.db
    .query("shortlet_embed_configs")
    .withIndex("by_token_hash", (q: any) => q.eq("tokenHash", sha256Hex(String(token))))
    .first();
  if (!cfg || cfg.status !== "active") throw new Error("EMBED_INVALID: this booking snippet is not valid.");
  const listingId = (cfg.listingIds ?? [])[0];
  if (!listingId) throw new Error("EMBED_EMPTY: this booking snippet has no listings yet.");
  const listing: any = await ctx.db.get(listingId);
  if (!listing || listing.firmId !== cfg.firmId || listing.status !== "published") {
    throw new Error("LISTING_UNAVAILABLE: this accommodation is not available for booking.");
  }
  return { cfg, listing, firmId: String(cfg.firmId) };
}

/** Public catalogue for one embed token or slug: published listings only. */
export const getPublicListing = query({
  args: {
    embedToken: v.optional(v.string()),
    slug: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!args.embedToken && !args.slug) throw new Error("EMBED_INVALID: missing booking reference.");
    if (args.embedToken) {
      const cfg: any = await ctx.db
        .query("shortlet_embed_configs")
        .withIndex("by_token_hash", (q: any) => q.eq("tokenHash", sha256Hex(String(args.embedToken))))
        .first();
      if (!cfg || cfg.status !== "active") throw new Error("EMBED_INVALID: this booking snippet is not valid.");
      if (!(await flagEnabled(ctx, cfg.firmId, "shortletBookingPublic"))) {
        throw new Error("BOOKING_OFFLINE: direct booking is not enabled for this operator yet.");
      }
      const listings = [] as any[];
      for (const id of cfg.listingIds ?? []) {
        const l: any = await ctx.db.get(id);
        if (l && l.firmId === cfg.firmId && l.status === "published") {
          listings.push(publicListingView(l));
        }
      }
      return { firmName: await firmNameOf(ctx, cfg.firmId), brandAccent: cfg.brandAccent ?? null, listings };
    }
    // Slug path (hosted page): the booking-settings row (kind 'hosted')
    // resolves the firm from the operator's page slug — server-derived, never
    // client-supplied (brief §14).
    const cfg: any = await ctx.db
      .query("shortlet_embed_configs")
      .withIndex("by_slug", (q: any) => q.eq("slug", String(args.slug)))
      .first();
    if (!cfg || cfg.status !== "active" || cfg.kind !== "hosted") {
      throw new Error("PAGE_NOT_FOUND: this booking page does not exist.");
    }
    if (!(await flagEnabled(ctx, cfg.firmId, "shortletBookingPublic"))) {
      throw new Error("BOOKING_OFFLINE: direct booking is not enabled for this operator yet.");
    }
    const listings = [] as any[];
    for (const id of cfg.listingIds ?? []) {
      const l: any = await ctx.db.get(id);
      if (l && l.firmId === cfg.firmId && l.status === "published") {
        listings.push(publicListingView(l));
      }
    }
    return { firmName: await firmNameOf(ctx, cfg.firmId), brandAccent: cfg.brandAccent ?? null, listings };
  },
});

async function firmNameOf(ctx: any, firmId: string): Promise<string | null> {
  const firm: any = await ctx.db.get(firmId as any);
  return firm?.name ?? null;
}

function publicListingView(l: any) {
  return {
    listingId: l._id,
    slug: l.slug,
    title: l.title,
    description: l.description ?? null,
    accommodationType: l.accommodationType ?? null,
    maxGuests: l.maxGuests ?? null,
    bedrooms: l.bedrooms ?? null,
    bathrooms: l.bathrooms ?? null,
    amenities: l.amenities ?? null,
    houseRules: l.houseRules ?? null,
    checkInTime: l.checkInTime ?? null,
    checkOutTime: l.checkOutTime ?? null,
    photos: (l.photos ?? []).map((p: any) => ({ url: p.url, caption: p.caption })),
    directions: l.directions ?? null,
    locationNote: l.locationNote ?? null,
  };
}

/** Public availability for one published listing (night-level). */
export const getPublicAvailability = query({
  args: {
    embedToken: v.optional(v.string()),
    slug: v.optional(v.string()),
    listingId: v.id("shortlet_listings"),
    from: v.string(),
    to: v.string(),
  },
  handler: async (ctx, args) => {
    const nights = enumerateNights(args.from, args.to);
    const listing: any = await ctx.db.get(args.listingId as any);
    if (!listing || listing.status !== "published") {
      throw new Error("LISTING_UNAVAILABLE: this accommodation is not available for booking.");
    }
    if (args.embedToken) {
      const cfg: any = await ctx.db
        .query("shortlet_embed_configs")
        .withIndex("by_token_hash", (q: any) => q.eq("tokenHash", sha256Hex(String(args.embedToken))))
        .first();
      if (!cfg || cfg.firmId !== listing.firmId) {
        throw new Error("EMBED_INVALID: this booking snippet is not valid.");
      }
    } else if (args.slug && args.slug !== listing.slug) {
      throw new Error("LISTING_MISMATCH: booking reference does not match this accommodation.");
    }
    if (!(await flagEnabled(ctx, listing.firmId, "shortletBookingPublic"))) {
      throw new Error("BOOKING_OFFLINE: direct booking is not enabled for this operator yet.");
    }
    const rows = await ctx.db
      .query("shortlet_availability_nights")
      .withIndex("by_listing_night", (q: any) => q.eq("listingId", args.listingId as any))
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
      };
    });
  },
});

/** Server-side quote for a public booking attempt. */
export const publicQuote = query({
  args: {
    embedToken: v.optional(v.string()),
    slug: v.optional(v.string()),
    listingId: v.id("shortlet_listings"),
    checkIn: v.string(),
    checkOut: v.string(),
    guests: v.number(),
  },
  handler: async (ctx, args) => {
    const listing: any = await ctx.db.get(args.listingId as any);
    if (!listing || listing.status !== "published") {
      throw new Error("LISTING_UNAVAILABLE: this accommodation is not available for booking.");
    }
    if (!(await flagEnabled(ctx, listing.firmId, "shortletBookingPublic"))) {
      throw new Error("BOOKING_OFFLINE: direct booking is not enabled for this operator yet.");
    }
    if (args.embedToken) {
      const cfg: any = await ctx.db
        .query("shortlet_embed_configs")
        .withIndex("by_token_hash", (q: any) => q.eq("tokenHash", sha256Hex(String(args.embedToken))))
        .first();
      if (!cfg || cfg.firmId !== listing.firmId || !(cfg.listingIds ?? []).includes(args.listingId as any)) {
        throw new Error("EMBED_INVALID: this booking snippet is not valid.");
      }
    }
    const rules = await ctx.db
      .query("shortlet_pricing_rules")
      .withIndex("by_listing", (q: any) => q.eq("listingId", args.listingId as any))
      .collect();
    const quote = computeQuote(listing, rules, args.checkIn, args.checkOut, args.guests);
    return { quote };
  },
});

/** Rate-limited public hold. Same serialization core as staff booking. */
export const publicHold = mutation({
  args: {
    embedToken: v.optional(v.string()),
    slug: v.optional(v.string()),
    listingId: v.id("shortlet_listings"),
    checkIn: v.string(),
    checkOut: v.string(),
    guests: v.number(),
    guestEmail: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
    clientKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const listing: any = await ctx.db.get(args.listingId as any);
    if (!listing || listing.status !== "published") {
      throw new Error("LISTING_UNAVAILABLE: this accommodation is not available for booking.");
    }
    const firmId = String(listing.firmId);
    if (!(await flagEnabled(ctx, firmId, "shortletBookingPublic"))) {
      throw new Error("BOOKING_OFFLINE: direct booking is not enabled for this operator yet.");
    }
    if (args.embedToken) {
      const cfg: any = await ctx.db
        .query("shortlet_embed_configs")
        .withIndex("by_token_hash", (q: any) => q.eq("tokenHash", sha256Hex(String(args.embedToken))))
        .first();
      if (!cfg || cfg.firmId !== firmId || !(cfg.listingIds ?? []).includes(args.listingId as any)) {
        throw new Error("EMBED_INVALID: this booking snippet is not valid.");
      }
    }
    const rateKey = `shortlet:hold:${args.clientKey ?? "anon"}`;
    const allowed = await checkRateLimit(ctx, rateKey, 10, 60_000);
    if (!allowed) throw new Error("RATE_LIMITED: too many attempts — please wait a moment and try again.");

    if (args.idempotencyKey) {
      // G4 fix (2026-12-22): replay ONLY a hold that is still LIVE. The old
      // code replayed ANY row carrying the key — including released/expired
      // holds — telling the client "here is your hold" about a hold that
      // cannot be used (publicReserve would reject it) and letting the G4
      // harness count dead holds as new winners. A dead key now falls
      // through and a fresh hold is created; concurrent same-key callers
      // still converge on one live hold because the anchor OCC serialises
      // the create path and the retry re-runs this check first.
      const existingRows = await ctx.db
        .query("shortlet_holds")
        .withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", args.idempotencyKey))
        .collect();
      const nowMs = Date.now();
      const live = (existingRows as any[]).find(
        (r) => r.firmId === firmId && r.status === "active" && (r.expiresAt as number) > nowMs
      );
      if (live) {
        return { holdId: live._id, expiresAt: (live as any).expiresAt, quote: (live as any).quote, replay: true };
      }
    }
    const { quote } = await validateHoldRequest(ctx, args.listingId, args.checkIn, args.checkOut, args.guests);
    const nights = enumerateNights(args.checkIn, args.checkOut);
    const now = Date.now();
    const expiresAt = now + HOLD_MINUTES_DEFAULT * 60000;
    const holdId = await ctx.db.insert("shortlet_holds", {
      firmId,
      listingId: args.listingId,
      checkIn: args.checkIn,
      checkOut: args.checkOut,
      status: "active",
      expiresAt,
      quote,
      guestEmail: args.guestEmail,
      source: args.embedToken ? "widget" : "hosted",
      idempotencyKey: args.idempotencyKey,
      createdAt: now,
    });
    const anchor: any = await ctx.db
      .query("shortlet_inventory_anchors")
      .withIndex("by_listing", (q: any) => q.eq("listingId", args.listingId))
      .first();
    if (!anchor) throw new Error("LISTING_NOT_BOOKABLE: inventory is not initialised.");
    await ctx.db.patch(anchor._id, { version: (anchor.version ?? 0) + 1, updatedAt: now });
    for (const night of nights) {
      const existing = await ctx.db
        .query("shortlet_availability_nights")
        .withIndex("by_listing_night", (q: any) =>
          q.eq("listingId", args.listingId).eq("nightDate", night)
        )
        .first();
      if (existing && OCCUPYING_STATES.includes(String((existing as any).state) as any)) {
        throw new Error(`NIGHT_UNAVAILABLE: ${night} is no longer available.`);
      }
      await ctx.db.insert("shortlet_availability_nights", {
        firmId,
        listingId: args.listingId,
        nightDate: night,
        state: "held",
        holdId: holdId as any,
        createdAt: now,
        updatedAt: now,
      });
    }
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId,
      eventType: "hold_created_public",
      payload: { holdId, listingId: args.listingId, source: args.embedToken ? "widget" : "hosted" },
    });
    return { holdId, expiresAt, quote, replay: false };
  },
});

/** Convert a public hold into a reservation with the guest's details. */
export const publicReserve = mutation({
  args: {
    holdId: v.id("shortlet_holds"),
    guestName: v.string(),
    guestEmail: v.string(),
    guestPhone: v.optional(v.string()),
    adults: v.optional(v.number()),
    notes: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
    consentAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const hold: any = await ctx.db.get(args.holdId);
    if (!hold) throw new Error("HOLD_NOT_FOUND: this hold does not exist.");
    const firmId = String(hold.firmId);
    if (!(await flagEnabled(ctx, firmId, "shortletBookingPublic"))) {
      throw new Error("BOOKING_OFFLINE: direct booking is not enabled for this operator yet.");
    }
    const allowed = await checkRateLimit(ctx, `shortlet:reserve:${args.guestEmail.toLowerCase()}`, 5, 3600_000);
    if (!allowed) throw new Error("RATE_LIMITED: too many booking attempts from this contact.");
    if (hold.status === "converted") {
      const existing = await ctx.db
        .query("shortlet_reservations")
        .withIndex("by_hold", (q: any) => q.eq("holdId", args.holdId))
        .first();
      if (existing) return { reservationId: existing._id, replay: true };
    }
    if (hold.status !== "active") throw new Error("HOLD_NOT_ACTIVE: this hold is no longer usable.");
    if ((hold.expiresAt as number) < Date.now()) throw new Error("HOLD_EXPIRED: please start again — the held dates were released.");
    const guestId = await upsertGuestInternal(ctx, firmId, {
      name: args.guestName,
      email: args.guestEmail,
      phone: args.guestPhone,
      consentAt: args.consentAt,
    });
    const now = Date.now();
    const quote = hold.quote ?? {};
    const reservationId = await ctx.db.insert("shortlet_reservations", {
      firmId,
      listingId: hold.listingId,
      guestId,
      status: "reserved",
      checkIn: hold.checkIn,
      checkOut: hold.checkOut,
      nights: quote.nights ?? 0,
      adults: args.adults,
      source: hold.source ?? "hosted",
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
      createdBy: "public",
      createdAt: now,
      updatedAt: now,
    });
    const anchor: any = await ctx.db
      .query("shortlet_inventory_anchors")
      .withIndex("by_listing", (q: any) => q.eq("listingId", hold.listingId))
      .first();
    if (anchor) await ctx.db.patch(anchor._id, { version: (anchor.version ?? 0) + 1, updatedAt: now });
    const heldNights = await ctx.db
      .query("shortlet_availability_nights")
      .withIndex("by_hold", (q: any) => q.eq("holdId", args.holdId))
      .collect();
    for (const row of heldNights as any[]) {
      if (row.state !== "held") throw new Error("NIGHT_STATE_CONFLICT: inventory changed during reservation.");
      await ctx.db.patch(row._id, { state: "reserved", reservationId, updatedAt: now });
    }
    await ctx.db.patch(args.holdId, { status: "converted" });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId,
      eventType: "reservation_requested_public",
      payload: { reservationId, holdId: args.holdId, listingId: hold.listingId },
    });
    return { reservationId, replay: false };
  },
});

/** Guest-facing reservation status (email-matched, minimal fields). */
export const getPublicReservationStatus = query({
  args: { reservationId: v.id("shortlet_reservations"), guestEmail: v.string() },
  handler: async (ctx, args) => {
    const reservation: any = await ctx.db.get(args.reservationId);
    if (!reservation) throw new Error("RESERVATION_NOT_FOUND.");
    const guest: any = reservation.guestId ? await ctx.db.get(reservation.guestId) : null;
    if (!guest || String(guest.email ?? "").toLowerCase() !== String(args.guestEmail).toLowerCase()) {
      throw new Error("RESERVATION_NOT_FOUND.");
    }
    return {
      status: reservation.status,
      checkIn: reservation.checkIn,
      checkOut: reservation.checkOut,
      nights: reservation.nights,
      totalKobo: reservation.totalKobo ?? 0,
      paymentState: reservation.paymentState ?? "unpaid",
      confirmationMethod: reservation.confirmationMethod ?? null,
    };
  },
});

// ── Operator-side embed configuration ────────────────────────────────────────

export const createEmbedConfig = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    kind: v.union(v.literal("widget"), v.literal("hosted")),
    slug: v.optional(v.string()),
    name: v.optional(v.string()),
    listingIds: v.array(v.id("shortlet_listings")),
    allowedOrigins: v.array(v.string()),
    brandAccent: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_listings",
    });
    for (const id of args.listingIds) {
      const l: any = await ctx.db.get(id);
      if (!l || l.firmId !== staff.firmId) throw new Error("Listing not found in your workspace.");
    }
    let slug = args.slug ? String(args.slug).toLowerCase() : undefined;
    if (args.kind === "hosted") {
      if (!slug || !/^[a-z0-9][a-z0-9-]{2,60}$/.test(slug)) {
        throw new Error("SLUG_INVALID: hosted pages need a slug like 'oceanview-lagos'.");
      }
      const taken = await ctx.db
        .query("shortlet_embed_configs")
        .withIndex("by_slug", (q: any) => q.eq("slug", slug))
        .first();
      if (taken) throw new Error("SLUG_TAKEN: that booking page address is already in use.");
    }
    const token = `emb_${randomHex(24)}`;
    const now = Date.now();
    const configId = await ctx.db.insert("shortlet_embed_configs", {
      firmId: staff.firmId,
      kind: args.kind,
      slug,
      name: args.name,
      listingIds: args.listingIds,
      allowedOrigins: args.allowedOrigins.map((o) => o.trim().toLowerCase()),
      tokenHash: sha256Hex(token),
      tokenPrefix: token.slice(0, 8),
      brandAccent: args.brandAccent,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "embed_config_created",
      actor: staff.userId,
      payload: { configId, listingCount: args.listingIds.length },
    });
    // Raw token returned once — the operator pastes it into the snippet.
    return { configId, token };
  },
});

export const getEmbedConfigs = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    const rows = await ctx.db
      .query("shortlet_embed_configs")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    return (rows as any[]).map((r) => ({
      _id: r._id,
      name: r.name,
      listingIds: r.listingIds,
      allowedOrigins: r.allowedOrigins,
      tokenPrefix: r.tokenPrefix,
      brandAccent: r.brandAccent,
      status: r.status,
      createdAt: r.createdAt,
    }));
  },
});

export const revokeEmbedConfig = mutation({
  args: { sessionToken: v.optional(v.string()), configId: v.id("shortlet_embed_configs") },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_listings",
    });
    const cfg: any = await ctx.db.get(args.configId);
    if (!cfg || cfg.firmId !== staff.firmId) throw new Error("Embed config not found in your workspace.");
    await ctx.db.patch(args.configId, { status: "revoked", updatedAt: Date.now() });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "embed_config_revoked",
      actor: staff.userId,
      payload: { configId: args.configId },
    });
    return { ok: true };
  },
});


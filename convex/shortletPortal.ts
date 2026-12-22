/**
 * portal.ts — the secure guest portal (Stage 3).
 *
 * Token design (brief §20): cryptographically random token, stored HASHED,
 * reservation-scoped, revocable, expiring, audited. The raw token is returned
 * ONCE at issue time and delivered through the operator's channel; nothing in
 * the database can reconstruct it.
 *
 * The portal exposes ONLY the guest's own reservation and the operator-published
 * listing information. Sensitive access information (Wi-Fi, door codes) is
 * revealed on demand inside the authorised window, and every reveal is logged.
 *
 * GUEST PORTAL FLAG: every public query checks the `shortletGuestPortal`
 * feature flag (firm-level feature_flags row). Default OFF (brief §36).
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { requireShortletStaff } from "./shortlet/guards";
import { randomHex } from "./secureRandom";
import { sha256Hex } from "./sha256";
import { todayFor } from "./shortlet/nights";

async function flagEnabled(ctx: any, firmId: string, key: string): Promise<boolean> {
  const row = await ctx.db
    .query("feature_flags")
    .withIndex("by_firm_flag", (q: any) => q.eq("firmId", firmId).eq("flagKey", key))
    .first();
  return Boolean(row && (row as any).enabled);
}

export const PORTAL_TOKEN_TTL_DAYS_AFTER_CHECKOUT = 30;

/** Issue (or reuse) the active portal token for a confirmed reservation. */
export const issuePortalToken = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    reservationId: v.id("shortlet_reservations"),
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
    const existing = await ctx.db
      .query("shortlet_portal_tokens")
      .withIndex("by_reservation", (q: any) => q.eq("reservationId", args.reservationId))
      .collect();
    const active = (existing as any[]).find(
      (t) => !t.revokedAt && t.expiresAt > Date.now()
    );
    if (active) {
      return { issued: false, tokenPrefix: active.tokenPrefix, expiresAt: active.expiresAt };
    }
    const token = `gst_${randomHex(32)}`;
    const checkout = String(reservation.checkOut);
    const expiresAt = new Date(`${checkout}T23:59:59Z`).getTime() +
      PORTAL_TOKEN_TTL_DAYS_AFTER_CHECKOUT * 86400000;
    await ctx.db.insert("shortlet_portal_tokens", {
      firmId: staff.firmId,
      reservationId: args.reservationId,
      tokenHash: sha256Hex(token),
      tokenPrefix: token.slice(0, 8),
      expiresAt,
      createdAt: Date.now(),
    });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "portal_token_issued",
      actor: staff.userId,
      payload: { reservationId: args.reservationId, tokenPrefix: token.slice(0, 8) },
    });
    // Raw token is returned exactly once; it is never stored in plaintext.
    return { issued: true, token, tokenPrefix: token.slice(0, 8), expiresAt };
  },
});

export const revokePortalToken = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    reservationId: v.id("shortlet_reservations"),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "manage_bookings",
    });
    // SLICE-2 FIX (D1, 2026-12-22): the firm check was MISSING here — any
    // Shortlet staff member could revoke ANOTHER firm's guest portal tokens
    // given a reservationId (IDs are exposed on public surfaces), cutting a
    // victim firm's guests off from their portal. issuePortalToken already
    // verified ownership; revoke does too now, same convention and message.
    const reservation: any = await ctx.db.get(args.reservationId);
    if (!reservation || reservation.firmId !== staff.firmId) {
      throw new Error("Reservation not found in your workspace.");
    }
    const rows = await ctx.db
      .query("shortlet_portal_tokens")
      .withIndex("by_reservation", (q: any) => q.eq("reservationId", args.reservationId))
      .collect();
    for (const row of rows as any[]) {
      if (!row.revokedAt) await ctx.db.patch(row._id, { revokedAt: Date.now() });
    }
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "portal_token_revoked",
      actor: staff.userId,
      payload: { reservationId: args.reservationId },
    });
    return { ok: true };
  },
});

interface PortalReservationView {
  reservationId: string;
  status: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  confirmationMethod: string | null;
  amounts: { totalKobo: number; depositKobo: number; paidKobo: number; outstandingKobo: number; paymentState: string };
  listing: {
    title: string;
    description: string | null;
    amenities: string[] | null;
    houseRules: string[] | null;
    checkInTime: string | null;
    checkOutTime: string | null;
    directions: string | null;
    locationNote: string | null;
    photos: Array<{ url?: string; caption?: string }> | null;
  };
  duringStay: {
    visible: boolean;
    wifiNote: string | null;
    emergencyContact: string | null;
  };
}

async function loadPortalReservation(ctx: any, token: string): Promise<any> {
  const row = await ctx.db
    .query("shortlet_portal_tokens")
    .withIndex("by_token_hash", (q: any) => q.eq("tokenHash", sha256Hex(String(token))))
    .first();
  if (!row) throw new Error("PORTAL_INVALID: this link is not valid.");
  const t = row as any;
  if (t.revokedAt) throw new Error("PORTAL_REVOKED: this link has been revoked.");
  if (t.expiresAt < Date.now()) throw new Error("PORTAL_EXPIRED: this link has expired.");
  const reservation = await ctx.db.get(t.reservationId);
  if (!reservation) throw new Error("PORTAL_INVALID: this link is not valid.");
  return { tokenRow: t, reservation };
}

/** Guest portal data — token-authenticated, strictly scoped to ONE reservation. */
export const getPortalData = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const { tokenRow, reservation } = await loadPortalReservation(ctx, args.token);
    const firmId = String((reservation as any).firmId);
    if (!(await flagEnabled(ctx, firmId, "shortletGuestPortal"))) {
      throw new Error("PORTAL_DISABLED: the guest portal is not enabled for this operator yet.");
    }
    const listing: any = await ctx.db.get((reservation as any).listingId);
    const payments = await ctx.db
      .query("shortlet_payments")
      .withIndex("by_reservation", (q: any) => q.eq("reservationId", tokenRow.reservationId))
      .collect();
    const totalKobo = (reservation as any).totalKobo ?? 0;
    const received = (payments as any[])
      .filter((p) => p.status === "paid" && p.purpose !== "refund")
      .reduce((sum, p) => sum + (p.amountKobo ?? 0), 0);
    const status = String((reservation as any).status);
    const today = todayFor((listing as any)?.timezone);
    const duringStayVisible = status === "checked_in" || (today >= String((reservation as any).checkIn) && today <= String((reservation as any).checkOut));
    const view: PortalReservationView = {
      reservationId: String(tokenRow.reservationId),
      status,
      checkIn: (reservation as any).checkIn,
      checkOut: (reservation as any).checkOut,
      nights: (reservation as any).nights,
      confirmationMethod: (reservation as any).confirmationMethod ?? null,
      amounts: {
        totalKobo,
        depositKobo: (reservation as any).depositKobo ?? 0,
        paidKobo: received,
        outstandingKobo: Math.max(0, totalKobo - received),
        paymentState: (reservation as any).paymentState ?? "unpaid",
      },
      listing: {
        title: (listing as any)?.title ?? "",
        description: (listing as any)?.description ?? null,
        amenities: (listing as any)?.amenities ?? null,
        houseRules: (listing as any)?.houseRules ?? null,
        checkInTime: (listing as any)?.checkInTime ?? null,
        checkOutTime: (listing as any)?.checkOutTime ?? null,
        directions: (listing as any)?.directions ?? null,
        locationNote: (listing as any)?.locationNote ?? null,
        photos: ((listing as any)?.photos ?? []).map((p: any) => ({ url: p.url, caption: p.caption })),
      },
      duringStay: {
        visible: duringStayVisible,
        wifiNote: duringStayVisible ? ((listing as any)?.wifiNote ?? null) : null,
        emergencyContact: duringStayVisible ? ((listing as any)?.emergencyContact ?? null) : null,
      },
    };
    return view;
  },
});

/**
 * Reveal sensitive access information (Wi-Fi / door codes) — on demand, inside
 * the authorised window, and ALWAYS logged (brief §20, §22).
 */
export const revealAccessInfo = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const { tokenRow, reservation } = await loadPortalReservation(ctx, args.token);
    const firmId = String((reservation as any).firmId);
    if (!(await flagEnabled(ctx, firmId, "shortletGuestPortal"))) {
      throw new Error("PORTAL_DISABLED: the guest portal is not enabled for this operator yet.");
    }
    const status = String((reservation as any).status);
    if (status !== "confirmed" && status !== "checked_in") {
      throw new Error("REVEAL_WINDOW_CLOSED: access details are available from check-in day.");
    }
    const listing: any = await ctx.db.get((reservation as any).listingId);
    const now = Date.now();
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId,
      eventType: "access_info_revealed",
      payload: {
        reservationId: String(tokenRow.reservationId),
        tokenPrefix: tokenRow.tokenPrefix,
        at: now,
      },
    });
    return {
      wifi: (listing as any)?.wifiNote ?? null,
      access: (listing as any)?.accessNote ?? null,
    };
  },
});

/**
 * reports.ts — server-derived Shortlet reporting (brief §26).
 *
 * ALL figures are computed from the reservation/night/payment records inside
 * Convex. The browser never computes financial truth. Deposits are reported
 * separately from revenue; refunds reduce revenue; they are never merged.
 *
 * BOUNDING POLICY (intelligence round, 2026-12-23): the reservations,
 * payments and availability-nights reads here are deliberately NOT
 * take-capped — every figure they feed is financial or occupancy truth,
 * and a silent cap would corrupt sums the product reports to owners.
 * Capping those requires period/compound indexes first (registered as the
 * follow-up in docs/intelligence/06-convex-cost-optimisation.md). The
 * listings read IS capped: a firm's shortlet listings are a bounded
 * directory (tens, not thousands), so take(500) is truncation only in a
 * pathological future, and it feeds counts (denominators) that a
 * 500-listing firm would already be reporting as broken in every other
 * surface.
 */

import { query } from "./_generated/server";
import { v } from "convex/values";
import { requireShortletStaff } from "./shortlet/guards";
import { todayFor } from "./shortlet/nights";

export const getShortletOverview = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    const today = todayFor("Africa/Lagos");
    const listings = await ctx.db
      .query("shortlet_listings")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .take(500);
    const reservations = await ctx.db
      .query("shortlet_reservations")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const nights = await ctx.db
      .query("shortlet_availability_nights")
      .withIndex("by_firm_state", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const payments = await ctx.db
      .query("shortlet_payments")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();

    const arrivalsToday = (reservations as any[]).filter(
      (r) => r.checkIn === today && (r.status === "confirmed" || r.status === "reserved")
    );
    const departuresToday = (reservations as any[]).filter(
      (r) => r.checkOut === today && (r.status === "checked_in" || r.status === "confirmed")
    );
    const todaysNightRows = (nights as any[]).filter(
      (r) => r.nightDate === today && (r.state === "confirmed" || r.state === "reserved")
    );
    const occupiedListingIds = new Set(todaysNightRows.map((r) => String(r.listingId)));
    const maintenanceToday = (nights as any[]).filter(
      (r) => r.nightDate === today && r.state === "maintenance"
    );
    const blockedToday = (nights as any[]).filter(
      (r) => r.nightDate === today && r.state === "blocked"
    );
    const pendingRequests = (reservations as any[]).filter((r) => r.status === "reserved");
    const outstandingKobo = (payments as any[])
      .filter((p) => p.status === "unpaid" || p.status === "partial")
      .reduce((s, p) => s + (p.amountKobo ?? 0), 0);
    const depositsHeldKobo = (payments as any[])
      .filter((p) => p.purpose === "deposit" && p.status === "paid")
      .reduce((s, p) => s + (p.amountKobo ?? 0), 0);
    const activeListings = (listings as any[]).filter((l) => l.status === "published" || l.status === "draft");

    // SLICE-2 FIX (D3, 2026-12-22): the overview used to return
    // `guestName: String(r.guestId)` — an internal ID mislabeled as a name and
    // leaked into the UI. Resolve the guest's real name instead.
    const guestNameOf = async (guestId: any): Promise<string | null> => {
      if (!guestId) return null;
      const g: any = await ctx.db.get(guestId as any);
      return g?.name ?? g?.email ?? null;
    };

    return {
      today,
      listings: {
        total: listings.length,
        published: (listings as any[]).filter((l) => l.status === "published").length,
      },
      arrivalsToday: await Promise.all(arrivalsToday.map(async (r) => ({
        reservationId: r._id,
        guestName: await guestNameOf(r.guestId),
        checkIn: r.checkIn,
        status: r.status,
      }))),
      departuresToday: await Promise.all(departuresToday.map(async (r) => ({
        reservationId: r._id,
        guestName: await guestNameOf(r.guestId),
        checkOut: r.checkOut,
      }))),
      occupancyPct:
        activeListings.length === 0
          ? 0
          : Math.round((occupiedListingIds.size / activeListings.length) * 100),
      availableUnits: Math.max(0, activeListings.length - occupiedListingIds.size),
      pendingRequests: pendingRequests.map((r) => ({ reservationId: r._id, checkIn: r.checkIn })),
      outstandingKobo,
      depositsHeldKobo,
      blockedUnits: blockedToday.length,
      maintenanceUnits: maintenanceToday.length,
    };
  },
});

export interface PeriodReport {
  availableNights: number;
  bookedNights: number;
  occupancyPct: number;
  accommodationRevenueKobo: number;
  extrasRevenueKobo: number;
  refundsKobo: number;
  adrKobo: number;
  revpauKobo: number;
  reservations: number;
  cancellations: number;
  cancellationRatePct: number;
  averageLengthOfStayNights: number;
  sources: Record<string, number>;
  outstandingKobo: number;
  depositsHeldKobo: number;
}

export const getPeriodReport = query({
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
      .take(500);
    const reservations = await ctx.db
      .query("shortlet_reservations")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const payments = await ctx.db
      .query("shortlet_payments")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();

    const inPeriod = (reservations as any[]).filter(
      (r) => r.checkIn >= args.from && r.checkIn <= args.to
    );
    const stayed = inPeriod.filter((r) =>
      ["confirmed", "checked_in", "checked_out", "closed"].includes(r.status)
    );
    const cancelled = inPeriod.filter((r) => r.status === "cancelled");
    const accommodationRevenueKobo = stayed.reduce((s, r) => s + (r.accommodationKobo ?? 0), 0);
    const extrasRevenueKobo = (payments as any[])
      .filter((p) => p.purpose === "extra" && p.status === "paid")
      .reduce((s, p) => s + (p.amountKobo ?? 0), 0);
    const refundsKobo = (payments as any[])
      .filter((p) => p.purpose === "refund" && (p.status === "paid" || p.status === "refund_pending"))
      .reduce((s, p) => s + (p.amountKobo ?? 0), 0);
    const bookedNights = stayed.reduce((s, r) => s + (r.nights ?? 0), 0);
    const activeListings = Math.max(1, (listings as any[]).filter((l) => l.status !== "suspended").length);
    // Available nights: calendar days in period × active listings.
    const dayMs = 86400000;
    const days = Math.max(1, Math.round((new Date(args.to).getTime() - new Date(args.from).getTime()) / dayMs) + 1);
    const availableNights = days * activeListings;
    const sources: Record<string, number> = {};
    for (const r of inPeriod) {
      const key = String(r.source ?? "unknown");
      sources[key] = (sources[key] ?? 0) + 1;
    }
    const report: PeriodReport = {
      availableNights,
      bookedNights,
      occupancyPct: availableNights === 0 ? 0 : Math.round((bookedNights / availableNights) * 100),
      accommodationRevenueKobo,
      extrasRevenueKobo,
      refundsKobo,
      adrKobo: bookedNights === 0 ? 0 : Math.round(accommodationRevenueKobo / bookedNights),
      revpauKobo: Math.round(accommodationRevenueKobo / availableNights),
      reservations: inPeriod.length,
      cancellations: cancelled.length,
      cancellationRatePct:
        inPeriod.length === 0 ? 0 : Math.round((cancelled.length / inPeriod.length) * 100),
      averageLengthOfStayNights:
        stayed.length === 0 ? 0 : Math.round((bookedNights / stayed.length) * 10) / 10,
      sources,
      outstandingKobo: (payments as any[])
        .filter((p) => p.status === "unpaid" || p.status === "partial")
        .reduce((s, p) => s + (p.amountKobo ?? 0), 0),
      depositsHeldKobo: (payments as any[])
        .filter((p) => p.purpose === "deposit" && p.status === "paid")
        .reduce((s, p) => s + (p.amountKobo ?? 0), 0),
    };
    return report;
  },
});

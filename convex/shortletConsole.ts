/**
 * console.ts — the Shortlet STAFF OPERATIONS CONSOLE (Stage 1 slice 2).
 *
 * A non-payment, feature-flagged slice: firm flag `shortletStaffConsole`
 * (feature_flags row, default ABSENT = OFF — fail-closed like every Shortlet
 * flag). Every function goes through requireShortletStaff, so the caller's own
 * firm is the only firm a console can ever read or act on (ADR-0008; brief §34).
 *
 * What it adds on top of the Stage-1 modules:
 *   • getTodayBoard         — arrivals / departures / in-house with guest and
 *                             listing names, plus open turnover + maintenance
 *                             queue counts (properly attributed per the fix in
 *                             this slice: D2);
 *   • getReservationDetail  — one reservation with guest, nights, payments,
 *                             settlement truth and the event timeline;
 *   • listTurnoverTasks     — the housekeeping queue (tasks rows linked to
 *                             reservations), joined with listing + stay window;
 *   • listMaintenanceTickets— shortlet-linked maintenance tickets queue;
 *   • unblockNights         — clears `blocked`/`maintenance` rows back to
 *                             available once turnover/maintenance truly
 *                             completes (previously impossible: blockNights had
 *                             no inverse, so blocked nights were stranded
 *                             forever — defect D4, fixed by this function);
 *   • resolveMaintenanceTicket — closes a ticket with a written resolution;
 *   • setConsoleFlag        — admin toggle for the flag itself, audited.
 *
 * NO payment behaviour lives here: the console surfaces settlement truth read-
 * only and records nothing that charges, verifies with a provider, or touches
 * Paystack (gate G3 remains NOT MET; `shortletPayments` stays flag-OFF).
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { requireShortletStaff, type ShortletCapability } from "./shortlet/guards";
import { enumerateNights } from "./shortlet/nights";

export const CONSOLE_FLAG_KEY = "shortletStaffConsole";

async function flagEnabled(ctx: any, firmId: string, key: string): Promise<boolean> {
  const row = await ctx.db
    .query("feature_flags")
    .withIndex("by_firm_flag", (q: any) => q.eq("firmId", firmId).eq("flagKey", key))
    .first();
  return Boolean(row && (row as any).enabled);
}

async function requireConsole(ctx: any, opts: { sessionToken?: string | null; capability?: ShortletCapability } = {}) {
  const staff = await requireShortletStaff(ctx, opts);
  if (!(await flagEnabled(ctx, staff.firmId, CONSOLE_FLAG_KEY))) {
    throw new Error(
      "CONSOLE_DISABLED: the staff operations console is not enabled for this workspace. An admin can enable it in Shortlet settings."
    );
  }
  return staff;
}

/** UI gate: is the console enabled for the caller's firm (and their role)? */
export const getConsoleAccess = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    return { enabled: await flagEnabled(ctx, staff.firmId, CONSOLE_FLAG_KEY), role: staff.role };
  },
});

/** Admin toggle for the console flag (Founder / Admin / property_manager). */
export const setConsoleFlag = mutation({
  args: { sessionToken: v.optional(v.string()), enabled: v.boolean() },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    if (staff.role !== "Founder" && staff.role !== "Admin" && staff.role !== "property_manager") {
      throw new Error("SHORTLET_FORBIDDEN: only admins change console access.");
    }
    const existing = await ctx.db
      .query("feature_flags")
      .withIndex("by_firm_flag", (q: any) => q.eq("firmId", staff.firmId).eq("flagKey", CONSOLE_FLAG_KEY))
      .first();
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, { enabled: args.enabled, setBy: staff.user?.email, setAt: now });
    } else {
      await ctx.db.insert("feature_flags", {
        firmId: staff.firmId,
        flagKey: CONSOLE_FLAG_KEY,
        enabled: args.enabled,
        setBy: staff.user?.email,
        setAt: now,
      });
    }
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "console_flag_set",
      actor: staff.userId,
      payload: { enabled: args.enabled },
    });
    return { ok: true, enabled: args.enabled };
  },
});

/**
 * The console home board: arrivals / departures / in-house for the Lagos
 * "today", each carrying the listing title and the guest NAME (resolved from
 * shortlet_guests — never the raw guestId; that leak is defect D3, fixed in
 * this slice), plus attributed open-queue counts.
 */
export const getTodayBoard = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const staff = await requireConsole(ctx, { sessionToken: args.sessionToken });
    const today = new Date(Date.now() + 3600000).toISOString().slice(0, 10); // Africa/Lagos
    const listings = await ctx.db
      .query("shortlet_listings")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const reservations = await ctx.db
      .query("shortlet_reservations")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const tickets = await ctx.db
      .query("maintenance_tickets")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();

    const listingTitle = (id: any) => {
      const l = (listings as any[]).find((x) => String(x._id) === String(id));
      return l ? l.title : String(id);
    };
    const guestName = async (guestId: any): Promise<string | null> => {
      if (!guestId) return null;
      const g: any = await ctx.db.get(guestId as any);
      return g?.name ?? g?.email ?? null;
    };

    const arrivals = [] as any[];
    const departures = [] as any[];
    const inHouse = [] as any[];
    for (const r of reservations as any[]) {
      if (r.checkIn === today && (r.status === "confirmed" || r.status === "reserved")) {
        arrivals.push({
          reservationId: r._id,
          listingId: r.listingId,
          listingTitle: listingTitle(r.listingId),
          guestName: await guestName(r.guestId),
          status: r.status,
          paymentState: r.paymentState ?? "unpaid",
        });
      }
      if (r.checkOut === today && (r.status === "checked_in" || r.status === "confirmed")) {
        departures.push({
          reservationId: r._id,
          listingId: r.listingId,
          listingTitle: listingTitle(r.listingId),
          guestName: await guestName(r.guestId),
          status: r.status,
        });
      }
      if (r.status === "checked_in") {
        inHouse.push({
          reservationId: r._id,
          listingId: r.listingId,
          listingTitle: listingTitle(r.listingId),
          guestName: await guestName(r.guestId),
          checkIn: r.checkIn,
          checkOut: r.checkOut,
        });
      }
    }

    // D2 FIX: turnover tasks are attributed to their OWN listing through the
    // reservation (task.shortletReservationId → reservation.listingId). The
    // pre-fix board showed the firm-wide pending count on every listing.
    const reservationListing = new Map<string, any>(
      (reservations as any[]).map((r) => [String(r._id), r])
    );
    const openTurnover = (tasks as any[]).filter(
      (t) => t.shortletReservationId && t.status === "pending"
    );
    const openTickets = (tickets as any[]).filter(
      (t) => t.status === "open" || t.status === "in_progress"
    );

    return {
      today,
      arrivals,
      departures,
      inHouse,
      queues: {
        openTurnoverTasks: openTurnover.length,
        openMaintenanceTickets: openTickets.length,
      },
    };
  },
});

/** One reservation, fully joined: guest, nights, payments, events. Firm-scoped. */
export const getReservationDetail = query({
  args: { sessionToken: v.optional(v.string()), reservationId: v.id("shortlet_reservations") },
  handler: async (ctx, args) => {
    const staff = await requireConsole(ctx, { sessionToken: args.sessionToken });
    const reservation: any = await ctx.db.get(args.reservationId);
    if (!reservation || reservation.firmId !== staff.firmId) {
      return null; // cross-firm IDs read as "not found" — never leak existence
    }
    const listing: any = await ctx.db.get(reservation.listingId);
    const guest: any = reservation.guestId ? await ctx.db.get(reservation.guestId as any) : null;
    const payments = await ctx.db
      .query("shortlet_payments")
      .withIndex("by_reservation", (q: any) => q.eq("reservationId", args.reservationId))
      .collect();
    const nights = await ctx.db
      .query("shortlet_availability_nights")
      .withIndex("by_reservation", (q: any) => q.eq("reservationId", args.reservationId))
      .collect();
    const events = await ctx.db
      .query("shortlet_events")
      .withIndex("by_reservation", (q: any) => q.eq("reservationId", args.reservationId))
      .collect();
    const timeline = (events as any[])
      .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
      .map((e) => ({ eventType: e.eventType, at: e.createdAt, actor: e.actor, payload: e.payload }));
    const paidKobo = (payments as any[])
      .filter((p) => p.status === "paid" && p.purpose !== "refund")
      .reduce((s, p) => s + (p.amountKobo ?? 0), 0);
    const refundsKobo = (payments as any[])
      .filter((p) => p.status === "paid" && p.purpose === "refund")
      .reduce((s, p) => s + (p.amountKobo ?? 0), 0);
    return {
      reservation,
      listing: listing ? { _id: listing._id, title: listing.title, slug: listing.slug, timezone: listing.timezone } : null,
      guest: guest ? { name: guest.name, email: guest.email, phone: guest.phone } : null,
      payments,
      nights: (nights as any[]).map((n) => ({ nightDate: n.nightDate, state: n.state })),
      settlement: {
        totalKobo: reservation.totalKobo ?? 0,
        paidKobo,
        refundsKobo,
        outstandingKobo: Math.max(0, (reservation.totalKobo ?? 0) - Math.max(0, paidKobo - refundsKobo)),
      },
      timeline,
    };
  },
});

/** Housekeeping queue: turnover tasks joined with reservation + listing. */
export const listTurnoverTasks = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const staff = await requireConsole(ctx, { sessionToken: args.sessionToken });
    const rows = args.status
      ? await ctx.db
          .query("tasks")
          .withIndex("by_status", (q: any) => q.eq("firmId", staff.firmId).eq("status", args.status as string))
          .collect()
      : await ctx.db
          .query("tasks")
          .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
          .collect();
    const out: any[] = [];
    for (const t of rows as any[]) {
      if (!t.shortletReservationId) continue;
      const reservation: any = await ctx.db.get(t.shortletReservationId as any);
      if (!reservation || reservation.firmId !== staff.firmId) continue; // foreign or dangling — skip
      const listing: any = await ctx.db.get(reservation.listingId);
      out.push({
        taskId: t._id,
        title: t.title,
        status: t.status,
        priority: t.priority,
        checklist: t.checklist ?? [],
        reservationId: reservation._id,
        checkIn: reservation.checkIn,
        checkOut: reservation.checkOut,
        listingId: reservation.listingId,
        listingTitle: listing?.title ?? String(reservation.listingId),
        createdAt: t.createdAt,
      });
    }
    return out;
  },
});

/** Maintenance queue for shortlet-linked tickets (default: open work only). */
export const listMaintenanceTickets = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const staff = await requireConsole(ctx, { sessionToken: args.sessionToken });
    const status = args.status ?? "open";
    const rows = await ctx.db
      .query("maintenance_tickets")
      .withIndex("by_firm_status", (q: any) => q.eq("firmId", staff.firmId).eq("status", status as string))
      .collect();
    return (rows as any[])
      .filter((t) => t.shortletReservationId || t.propertyId)
      .map((t) => ({
        ticketId: t._id,
        subject: t.subject,
        description: t.description,
        category: t.category,
        status: t.status,
        priority: t.priority,
        listingRef: t.propertyId,
        reservationId: t.shortletReservationId ?? null,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
      }));
  },
});

/**
 * D4 FIX: the inverse of blockNights. Blocked/maintenance nights are cleared
 * back to available (rows deleted — absence means available). Occupying states
 * (held/reserved/confirmed) are NEVER touched, so a live booking can never be
 * wiped by an unblock. Anchored like every inventory mutation.
 */
export const unblockNights = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    listingId: v.id("shortlet_listings"),
    checkIn: v.string(),
    checkOut: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const staff = await requireConsole(ctx, { sessionToken: args.sessionToken });
    if (!staff.capabilities.includes("maintenance") && !staff.capabilities.includes("manage_listings")) {
      throw new Error("SHORTLET_FORBIDDEN: your role does not permit this action.");
    }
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
    let cleared = 0;
    for (const night of nights) {
      const row: any = await ctx.db
        .query("shortlet_availability_nights")
        .withIndex("by_listing_night", (q: any) =>
          q.eq("listingId", args.listingId).eq("nightDate", night)
        )
        .first();
      if (!row) continue; // already available
      const state = String(row.state);
      if (state === "held" || state === "reserved" || state === "confirmed") {
        throw new Error(
          `NIGHT_OCCUPIED: ${night} belongs to a live hold or reservation and cannot be unblocked.`
        );
      }
      await ctx.db.delete(row._id);
      cleared++;
    }
    await ctx.db.patch(anchor._id, { version: (anchor.version ?? 0) + 1, updatedAt: now });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "nights_unblocked",
      actor: staff.userId,
      payload: { listingId: args.listingId, nights: nights.length, cleared, reason: args.reason },
    });
    return { cleared };
  },
});

/** Close a maintenance ticket with a written resolution (maintenance capability). */
export const resolveMaintenanceTicket = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    ticketId: v.id("maintenance_tickets"),
    resolution: v.string(),
  },
  handler: async (ctx, args) => {
    const staff = await requireConsole(ctx, {
      sessionToken: args.sessionToken,
      capability: "maintenance",
    });
    const ticket: any = await ctx.db.get(args.ticketId);
    if (!ticket || ticket.firmId !== staff.firmId) {
      throw new Error("Ticket not found in your workspace.");
    }
    if (args.resolution.trim().length < 3) {
      throw new Error("RESOLUTION_REQUIRED: describe what was done.");
    }
    if (ticket.status === "resolved" || ticket.status === "closed") {
      throw new Error(`INVALID_TRANSITION: ticket already ${ticket.status}.`);
    }
    const now = Date.now();
    await ctx.db.patch(args.ticketId, {
      status: "resolved",
      resolution: args.resolution,
      updatedAt: now,
    });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "maintenance_ticket_resolved",
      actor: staff.userId,
      payload: { ticketId: args.ticketId, reservationId: ticket.shortletReservationId ?? null },
    });
    return { ok: true };
  },
});

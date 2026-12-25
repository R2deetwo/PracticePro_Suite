/**
 * ops.ts — housekeeping / turnover orchestration (Stage 4).
 *
 * The unit-state ladder (brief §23): occupied → vacating → awaiting_inspection
 * → cleaning → (maintenance) → ready → available. Checkout creates the task;
 * completion by housekeeping marks the listing ready. Existing task/maintenance
 * infrastructure is reused (tasks rows carry optional shortletReservationId).
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { requireShortletStaff } from "./shortlet/guards";
import { todayFor } from "./shortlet/nights";

/** Operator turnover board: units and their readiness state for a given day. */
export const getTurnoverBoard = query({
  args: {
    sessionToken: v.optional(v.string()),
    dayISO: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    const listings = await ctx.db
      .query("shortlet_listings")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const today = args.dayISO ?? todayFor("Africa/Lagos");
    const nightRows = await ctx.db
      .query("shortlet_availability_nights")
      .withIndex("by_firm_state", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const byListing = new Map<string, any[]>();
    for (const row of nightRows as any[]) {
      const arr = byListing.get(String(row.listingId)) ?? [];
      arr.push(row);
      byListing.set(String(row.listingId), arr);
    }
    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const turnoverTasks = (tasks as any[]).filter((t) => t.shortletReservationId);
    // SLICE-2 FIX (D2, 2026-12-22): attribute each turnover task to its OWN
    // listing through the reservation (task.shortletReservationId →
    // reservation.listingId). The pre-fix board showed the firm-wide pending
    // count on EVERY listing card, which misdirected the housekeeping queue.
    const reservationIds = new Set(turnoverTasks.map((t) => String(t.shortletReservationId)));
    const reservations = await ctx.db
      .query("shortlet_reservations")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const listingOfReservation = new Map<string, string>();
    for (const r of reservations as any[]) {
      if (reservationIds.has(String(r._id))) {
        listingOfReservation.set(String(r._id), String(r.listingId));
      }
    }
    const openTasksByListing = new Map<string, number>();
    for (const t of turnoverTasks) {
      if (t.status !== "pending") continue;
      const listingId = listingOfReservation.get(String(t.shortletReservationId));
      if (!listingId) continue;
      openTasksByListing.set(listingId, (openTasksByListing.get(listingId) ?? 0) + 1);
    }
    return (listings as any[]).map((l) => {
      const rows = (byListing.get(String(l._id)) ?? []).filter((r) => r.nightDate === today);
      const states = rows.map((r) => String(r.state));
      const state = states.includes("confirmed") || states.includes("reserved")
        ? "occupied"
        : states.includes("maintenance")
          ? "maintenance"
          : states.includes("blocked")
            ? "blocked"
            : "available";
      return {
        listingId: l._id,
        title: l.title,
        state,
        today,
        openTasks: openTasksByListing.get(String(l._id)) ?? 0,
      };
    });
  },
});

/**
 * Housekeeping completes the turnover: marks the task done and re-opens the
 * unit. Requires the housekeeping capability. Damage notes route to a
 * maintenance ticket when provided (existing maintenance_tickets rows).
 */
export const completeTurnover = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    taskId: v.id("tasks"),
    notes: v.optional(v.string()),
    damageReported: v.optional(v.boolean()),
    damageDescription: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "housekeeping",
    });
    const task: any = await ctx.db.get(args.taskId);
    if (!task || task.firmId !== staff.firmId) throw new Error("Task not found in your workspace.");
    if (!task.shortletReservationId) throw new Error("NOT_A_TURNOVER_TASK.");
    const now = Date.now();
    await ctx.db.patch(args.taskId, {
      status: "done",
      updatedAt: new Date(now).toISOString(),
      checklist: [...(task.checklist ?? []), { text: `Completed by ${staff.role}`, completed: true }],
    });
    const reservation: any = await ctx.db.get(task.shortletReservationId);
    if (reservation) {
      if (args.damageReported) {
        await ctx.db.insert("maintenance_tickets", {
          firmId: staff.firmId,
          propertyId: String(reservation.listingId),
          subject: `Damage reported at checkout — reservation ${task.shortletReservationId}`,
          description: args.damageDescription ?? "Damage documented during turnover.",
          category: "other",
          status: "open",
          shortletReservationId: task.shortletReservationId,
          createdAt: now,
          updatedAt: now,
        });
      }
      await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
        firmId: staff.firmId,
        eventType: "turnover_completed",
        actor: staff.userId,
        payload: {
          reservationId: task.shortletReservationId,
          damageReported: !!args.damageReported,
          notes: args.notes,
        },
      });
    }
    return { ok: true };
  },
});

/** Set the shortlet role of a staff member (admin action, server-enforced). */
export const setStaffRole = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    userId: v.id("users"),
    role: v.union(
      v.literal("property_manager"),
      v.literal("reservation_manager"),
      v.literal("finance"),
      v.literal("housekeeping"),
      v.literal("maintenance")
    ),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, { sessionToken: args.sessionToken });
    if (staff.role !== "Founder" && staff.role !== "Admin" && staff.role !== "property_manager") {
      throw new Error("SHORTLET_FORBIDDEN: only admins assign roles.");
    }
    const target: any = await ctx.db.get(args.userId);
    if (!target || target.firmId !== staff.firmId) throw new Error("User not found in your workspace.");
    await ctx.db.patch(args.userId, { shortletRole: args.role });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "staff_role_set",
      actor: staff.userId,
      payload: { userId: args.userId, role: args.role },
    });
    return { ok: true };
  },
});

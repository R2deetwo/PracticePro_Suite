/**
 * convex/invoiceFollowUps.ts — FINANCIAL FOLLOW-UP STATES
 * (Atrium Financials programme, master-spec §10.2–10.5, 2026-12-26).
 *
 * Follow-up states (promise to pay / disputed / snoozed / resolved) are
 * OPERATIONAL state about HOW THE TEAM IS CHASING an unpaid item. They are
 * stored in their own table and NEVER touch the accounting fields:
 * amountPaid, creditedAmount, status, recordStatus — an unpaid invoice can
 * never become "paid" because someone snoozed it (master spec §10.3, and
 * non-negotiable principle 6).
 *
 * RESURFACING (§10.4) is pure logic in resolveFollowUpSurface (imported by
 * the Attention Centre and by the unit tests):
 *   • snoozed        → hidden until snoozedUntil, then resurfaces.
 *   • promise_to_pay → hidden until promisedPayDate passes; if the item is
 *                      still unpaid then, it resurfaces flagged.
 *   • disputed       → stays visible in the review queue (never hidden).
 *   • resolved       → hidden (the accounting balance is unaffected).
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";
import { Id } from "./_generated/dataModel";

export type FollowUpStatus = "open" | "promise_to_pay" | "disputed" | "snoozed" | "resolved";

export interface FollowUpLike {
  status: FollowUpStatus | string;
  snoozedUntil?: string | null;
  promisedPayDate?: string | null;
  disputeReason?: string | null;
  resolvedAt?: number | null;
}

export interface FollowUpSurfaceResult {
  /** Show in the attention feed right now? */
  visible: boolean;
  /** 'waiting' = legitimately deferred; 'resurface' = the deferral expired. */
  surface: "visible" | "waiting" | "resurface" | "hidden";
  /** Why, in one machine-readable token (drives the UI badge). */
  reason?: "snoozed" | "promised" | "promise_expired" | "disputed" | "resolved" | "open";
}

function dateOnly(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(iso));
  return m ? m[1] : null;
}

/**
 * THE resurfacing contract. nowISO is a date (yyyy-mm-dd) so the logic is
 * timezone-honest and testable. Disputed items NEVER hide.
 */
export function resolveFollowUpSurface(followUp: FollowUpLike | null | undefined, nowISO: string): FollowUpSurfaceResult {
  if (!followUp) return { visible: true, surface: "visible", reason: "open" };
  const status = String(followUp.status ?? "open");
  const today = dateOnly(nowISO) ?? nowISO.slice(0, 10);
  switch (status) {
    case "resolved":
      return { visible: false, surface: "hidden", reason: "resolved" };
    case "snoozed": {
      const until = dateOnly(followUp.snoozedUntil);
      if (!until) return { visible: true, surface: "visible", reason: "open" };
      if (today >= until) return { visible: true, surface: "resurface", reason: "snoozed" };
      return { visible: false, surface: "waiting", reason: "snoozed" };
    }
    case "promise_to_pay": {
      const promised = dateOnly(followUp.promisedPayDate);
      if (!promised) return { visible: true, surface: "visible", reason: "promised" };
      if (today > promised) return { visible: true, surface: "resurface", reason: "promise_expired" };
      return { visible: false, surface: "waiting", reason: "promised" };
    }
    case "disputed":
      return { visible: true, surface: "visible", reason: "disputed" };
    default:
      return { visible: true, surface: "visible", reason: "open" };
  }
}

async function latestFollowUpForTarget(ctx: any, firmId: string, targetType: string, targetId: string) {
  const rows = await ctx.db
    .query("invoice_follow_ups")
    .withIndex("by_target", (q: any) => q.eq("firmId", firmId).eq("targetType", targetType).eq("targetId", targetId))
    .collect();
  if (rows.length === 0) return null;
  rows.sort((a: any, b: any) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  return rows[0];
}

async function writeFollowUpAudit(ctx: any, args: {
  firmId: string; recordId: string; action: string; actorEmail?: string | null;
  reason: string; beforeState?: any; afterState?: any; metadata?: any;
}): Promise<string> {
  return String(await ctx.db.insert("financial_audit_log", {
    firmId: args.firmId,
    tableName: "invoice_follow_ups",
    recordId: args.recordId,
    action: args.action,
    actorEmail: args.actorEmail ?? null,
    reason: args.reason,
    ...(args.beforeState !== undefined ? { beforeState: args.beforeState } : {}),
    ...(args.afterState !== undefined ? { afterState: args.afterState } : {}),
    ...(args.metadata !== undefined ? { metadata: args.metadata } : {}),
    createdAt: Date.now(),
  }));
}

/**
 * setFollowUpStatus — the ONE mutation for promise-to-pay / dispute /
 * snooze / resolve / reopen. The accounting record of the target is
 * VERIFIED UNTOUCHED: this mutation writes only to invoice_follow_ups and
 * financial_audit_log. (The schema fence in myFunctions would reject any
 * patch to money tables here anyway; this module never attempts one.)
 */
export const setFollowUpStatus = mutation({
  args: {
    firmId: v.string(),
    targetType: v.union(v.literal("invoice"), v.literal("service_charge")),
    targetId: v.string(),
    targetNumber: v.optional(v.string()),
    status: v.union(v.literal("open"), v.literal("promise_to_pay"), v.literal("disputed"), v.literal("snoozed"), v.literal("resolved")),
    note: v.optional(v.string()),
    promisedPayDate: v.optional(v.string()),
    snoozedUntil: v.optional(v.string()),
    disputeReason: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });

    if (args.status === "promise_to_pay" && !args.promisedPayDate) {
      throw new Error("A promise to pay needs the promised date — that is what makes it resurface when it is broken.");
    }
    if (args.status === "snoozed" && !args.snoozedUntil) {
      throw new Error("A snooze needs the wake-up date — a snooze with no end would hide a debt forever.");
    }
    if (args.status === "disputed" && !args.disputeReason && !args.note) {
      throw new Error("A disputed item needs a reason — the review queue must say what is being disputed.");
    }

    const existing = await latestFollowUpForTarget(ctx, args.firmId, args.targetType, args.targetId);
    const now = Date.now();
    let recordId: string;
    if (existing) {
      // UPDATE the active row — the follow-up state is one per target.
      await ctx.db.patch(existing._id, {
        status: args.status,
        note: args.note ?? existing.note ?? null,
        promisedPayDate: args.status === "promise_to_pay" ? args.promisedPayDate : (args.promisedPayDate ?? existing.promisedPayDate ?? null),
        snoozedUntil: args.status === "snoozed" ? args.snoozedUntil : (args.snoozedUntil ?? existing.snoozedUntil ?? null),
        disputeReason: args.status === "disputed" ? (args.disputeReason ?? args.note ?? null) : (args.disputeReason ?? existing.disputeReason ?? null),
        updatedAt: now,
        ...(args.status === "resolved" ? { resolvedAt: now, resolvedByEmail: user.email ?? null } : {}),
      });
      recordId = String(existing._id);
    } else {
      const id = await ctx.db.insert("invoice_follow_ups", {
        firmId: args.firmId,
        targetType: args.targetType,
        targetId: args.targetId,
        targetNumber: args.targetNumber ?? null,
        status: args.status,
        note: args.note ?? null,
        ...(args.promisedPayDate ? { promisedPayDate: args.promisedPayDate } : {}),
        ...(args.snoozedUntil ? { snoozedUntil: args.snoozedUntil } : {}),
        ...(args.disputeReason ? { disputeReason: args.disputeReason } : {}),
        createdBy: String(user._id ?? ""),
        createdByEmail: user.email ?? null,
        createdAt: now,
        updatedAt: now,
        ...(args.status === "resolved" ? { resolvedAt: now, resolvedByEmail: user.email ?? null } : {}),
      });
      recordId = String(id);
    }

    await writeFollowUpAudit(ctx, {
      firmId: args.firmId, recordId,
      action: `follow_up_${args.status}`,
      actorEmail: user.email ?? null,
      reason: args.note || args.disputeReason || `Follow-up set to ${args.status}.`,
      beforeState: existing ? { status: existing.status } : undefined,
      afterState: { status: args.status, promisedPayDate: args.promisedPayDate ?? null, snoozedUntil: args.snoozedUntil ?? null },
      // The guarantee, stated in the audit row itself:
      metadata: { accountingFieldsTouched: false, targetType: args.targetType, targetId: args.targetId },
    });

    return { followUpId: recordId, status: args.status };
  },
});

/** The active follow-up for one target (null = never followed up). */
export const getFollowUp = query({
  args: {
    firmId: v.string(),
    targetType: v.union(v.literal("invoice"), v.literal("service_charge")),
    targetId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const row = await latestFollowUpForTarget(ctx, args.firmId, args.targetType, args.targetId);
    return row ? { ...row, _id: String(row._id) } : null;
  },
});

/**
 * Follow-ups enriched with resurfacing, for the Attention Centre feed.
 * `hidden` rows are returned too (with visible:false) so the UI can show
 * "N snoozed" counts without revealing stale detail unnecessarily.
 */
export const listFollowUps = query({
  args: {
    firmId: v.string(),
    status: v.optional(v.string()),
    todayISO: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const rows = await ctx.db
      .query("invoice_follow_ups")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const nowISO = args.todayISO || new Date().toISOString().slice(0, 10);
    return rows
      .filter((r: any) => (args.status ? r.status === args.status : true))
      .sort((a: any, b: any) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0))
      .map((r: any) => {
        const surface = resolveFollowUpSurface(r, nowISO);
        return { ...r, _id: String(r._id), ...surface };
      });
  },
});

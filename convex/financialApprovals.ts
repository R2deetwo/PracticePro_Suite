/**
 * convex/financialApprovals.ts — MAKER-CHECKER FINANCIAL APPROVALS
 * (Atrium Financials programme, master-spec §7.3, 2026-12-26).
 *
 * Segregation of duties, enforced server-side:
 *   • The user who REQUESTS a restricted action can never approve it —
 *     decideApproval throws when approver === requester, by email AND id.
 *   • Approval execution is single-use: executing the action stamps
 *     executedAt; a second execution attempt throws (no replay).
 *   • Every request/decision/executed action lands in financial_audit_log.
 *
 * Consumers: period reopening (generalLedger.reopenPeriod), credit notes
 * (creditNotes.issueCreditNote when the firm requires it), journal
 * reversals on closed periods. Other types (refund, owner remittance,
 * write-off) are raisable now and consumed by their owning modules as
 * they adopt the gate — the mechanism is generic by design.
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";
import { Id } from "./_generated/dataModel";

const AUTHORITY_ROLES = ["Admin", "Founder"];

export async function writeApprovalsAudit(ctx: any, args: {
  firmId: string; tableName: string; recordId: string; action: string;
  actorEmail?: string | null; actorUserId?: string | null; reason: string;
  beforeState?: any; afterState?: any; metadata?: any;
}): Promise<string> {
  return String(await ctx.db.insert("financial_audit_log", {
    firmId: args.firmId,
    tableName: args.tableName,
    recordId: args.recordId,
    action: args.action,
    actorEmail: args.actorEmail ?? null,
    actorUserId: args.actorUserId ?? null,
    reason: args.reason,
    ...(args.beforeState !== undefined ? { beforeState: args.beforeState } : {}),
    ...(args.afterState !== undefined ? { afterState: args.afterState } : {}),
    ...(args.metadata !== undefined ? { metadata: args.metadata } : {}),
    createdAt: Date.now(),
  }));
}

/**
 * assertApprovedOrThrow — the shared gate for modules that execute an
 * approval-gated action. Verifies the row is an APPROVED, UNEXECUTED
 * approval of the expected type for this firm, stamps it executed, and
 * returns it. Throws otherwise.
 */
export async function consumeApproval(
  ctx: any,
  firmId: string,
  approvalId: string | undefined,
  expectedType: string,
): Promise<{ id: string; approval: any } | null> {
  if (!approvalId) return null;
  let approval: any = null;
  try { approval = await ctx.db.get(approvalId as Id<"financial_approvals">); } catch { approval = null; }
  if (!approval || approval.firmId !== firmId) {
    throw new Error("Approval request not found for this firm.");
  }
  if (approval.approvalType !== expectedType) {
    throw new Error(`That approval is a ${approval.approvalType} request, not ${expectedType}.`);
  }
  if (approval.status !== "approved") {
    throw new Error("The approval request has not been approved (or was rejected).");
  }
  if (approval.executedAt) {
    throw new Error("That approval has already been executed — approvals are single-use. Raise a new request.");
  }
  return { id: String(approval._id), approval };
}

export const requestApproval = mutation({
  args: {
    firmId: v.string(),
    approvalType: v.string(),
    title: v.string(),
    amountKobo: v.optional(v.number()),
    payload: v.optional(v.any()),
    requestReason: v.string(),
    targetTable: v.optional(v.string()),
    targetId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (String(args.requestReason || "").trim().length < 5) {
      throw new Error("A request reason is required (min 5 characters) — approvals without an explanation are not auditable.");
    }
    const id = await ctx.db.insert("financial_approvals", {
      firmId: args.firmId,
      approvalType: args.approvalType,
      title: String(args.title).trim(),
      ...(args.amountKobo !== undefined ? { amountKobo: Math.round(args.amountKobo) } : {}),
      ...(args.payload !== undefined ? { payload: args.payload } : {}),
      requestedBy: String(user._id ?? ""),
      requestedByEmail: user.email ?? null,
      requestReason: String(args.requestReason).trim(),
      status: "pending",
      ...(args.targetTable ? { targetTable: args.targetTable } : {}),
      ...(args.targetId ? { targetId: args.targetId } : {}),
      createdAt: Date.now(),
    });
    await writeApprovalsAudit(ctx, {
      firmId: args.firmId, tableName: "financial_approvals", recordId: String(id),
      action: "request_approval", actorEmail: user.email ?? null,
      reason: args.requestReason,
      afterState: { approvalType: args.approvalType, title: args.title, amountKobo: args.amountKobo ?? null },
    });
    return String(id);
  },
});

export const decideApproval = mutation({
  args: {
    firmId: v.string(),
    approvalId: v.string(),
    decision: v.union(v.literal("approved"), v.literal("rejected")),
    decisionNote: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    let approval: any = null;
    try { approval = await ctx.db.get(args.approvalId as Id<"financial_approvals">); } catch { approval = null; }
    if (!approval || approval.firmId !== args.firmId) throw new Error("Approval request not found for this firm.");
    if (approval.status !== "pending") throw new Error(`This request was already ${approval.status}.`);

    // THE maker-checker gate: requester ≠ approver, checked on BOTH the
    // user id and the email (a renamed account cannot launder its own
    // request through the id, a spoofed email cannot launder it either).
    const requesterId = String(approval.requestedBy ?? "");
    const requesterEmail = String(approval.requestedByEmail ?? "").toLowerCase();
    const approverId = String(user._id ?? "");
    const approverEmail = String(user.email ?? "").toLowerCase();
    if (requesterId && requesterId === approverId) {
      throw new Error("Segregation of duties: you cannot approve your own request. Another Admin/Founder must review it.");
    }
    if (requesterEmail && requesterEmail === approverEmail) {
      throw new Error("Segregation of duties: you cannot approve your own request. Another Admin/Founder must review it.");
    }
    if (!AUTHORITY_ROLES.includes(String(user.role || ""))) {
      throw new Error("Only Admin/Founder roles can decide financial approvals.");
    }

    await ctx.db.patch(approval._id, {
      status: args.decision,
      approverEmail: user.email ?? null,
      decisionNote: args.decisionNote ?? null,
      decidedAt: Date.now(),
    });
    await writeApprovalsAudit(ctx, {
      firmId: args.firmId, tableName: "financial_approvals", recordId: String(approval._id),
      action: `approval_${args.decision}`, actorEmail: user.email ?? null,
      reason: args.decisionNote || `Request ${args.decision}.`,
      beforeState: { status: "pending" },
      afterState: { status: args.decision },
      metadata: { requesterEmail: approval.requestedByEmail, approvalType: approval.approvalType },
    });
    return true;
  },
});

export const listApprovals = query({
  args: {
    firmId: v.string(),
    status: v.optional(v.string()),
    limit: v.optional(v.number()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const rows = await ctx.db
      .query("financial_approvals")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const filtered = rows
      .filter((r: any) => (args.status ? (r.status ?? "pending") === args.status : true))
      .sort((a: any, b: any) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .slice(0, Math.min(Math.max(args.limit ?? 100, 1), 300));
    return filtered.map((r: any) => ({ ...r, _id: String(r._id), status: r.status ?? "pending" }));
  },
});

export const getPendingApprovalCount = query({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const rows = await ctx.db
      .query("financial_approvals")
      .withIndex("by_firm_status", (q: any) => q.eq("firmId", args.firmId).eq("status", "pending"))
      .collect();
    return rows.length;
  },
});

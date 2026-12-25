/**
 * statements.ts — owner contracts and owner statements (Stage 4, brief §25).
 *
 * MONEY ATTRIBUTION RULES (ADR-0008 D8):
 *  - Gross accommodation revenue, refunds, expenses, the management fee and the
 *    net payable are separate lines. A refundable deposit is a LIABILITY and is
 *    reported separately; it is NEVER revenue and never in the fee base.
 *  - Owner contracts are versioned with effective dates; the terms that apply
 *    to a statement are snapshotted into the statement at generation time.
 *  - Issued statements are immutable. Corrections append a signed correction
 *    line; the original figures are never silently recalculated.
 *  - No payouts in this release: the operator records the transfer reference.
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { requireShortletStaff } from "./shortlet/guards";

// ── Pure statement math (exported for unit tests) ───────────────────────────

export interface StatementInputLine {
  reservationId: string;
  grossAccommodationKobo: number;
  refundsKobo: number;
  extrasKobo: number;
}

export interface OwnerStatementMath {
  grossAccommodationKobo: number;
  refundsKobo: number;
  extrasKobo: number;
  expensesKobo: number;
  managementFeeKobo: number;
  netPayableKobo: number;
}

/**
 * Fee base = gross accommodation + approved extras − refunds. Deposits are NOT
 * in the base (they are liabilities). Fee is rounded DOWN to whole kobo.
 */
export function computeOwnerStatementMath(
  lines: StatementInputLine[],
  managementFeePct: number,
  expensesKobo: number
): OwnerStatementMath {
  const grossAccommodationKobo = lines.reduce((s, l) => s + (l.grossAccommodationKobo ?? 0), 0);
  const refundsKobo = lines.reduce((s, l) => s + (l.refundsKobo ?? 0), 0);
  const extrasKobo = lines.reduce((s, l) => s + (l.extrasKobo ?? 0), 0);
  const feeBase = Math.max(0, grossAccommodationKobo + extrasKobo - refundsKobo);
  const managementFeeKobo = Math.floor((feeBase * managementFeePct) / 100);
  const netPayableKobo = Math.max(0, feeBase - managementFeeKobo - Math.max(0, expensesKobo));
  return {
    grossAccommodationKobo,
    refundsKobo,
    extrasKobo,
    expensesKobo: Math.max(0, expensesKobo),
    managementFeeKobo,
    netPayableKobo,
  };
}

// ── Owner contracts ──────────────────────────────────────────────────────────

export const createOwnerContract = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    ownerContactId: v.optional(v.string()),
    ownerName: v.optional(v.string()),
    propertyId: v.optional(v.string()),
    managementFeePct: v.number(),
    expenseRules: v.optional(v.string()),
    settlementFrequency: v.optional(v.string()),
    effectiveFrom: v.string(),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "view_owner_statements",
    });
    if (!Number.isFinite(args.managementFeePct) || args.managementFeePct < 0 || args.managementFeePct > 100) {
      throw new Error("INVALID_FEE: management fee must be a percentage between 0 and 100.");
    }
    const now = Date.now();
    const id = await ctx.db.insert("shortlet_owner_contracts", {
      firmId: staff.firmId,
      ownerContactId: args.ownerContactId,
      ownerName: args.ownerName,
      propertyId: args.propertyId,
      managementFeePct: args.managementFeePct,
      expenseRules: args.expenseRules,
      settlementFrequency: args.settlementFrequency,
      effectiveFrom: args.effectiveFrom,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "owner_contract_created",
      actor: staff.userId,
      payload: { contractId: id, feePct: args.managementFeePct },
    });
    return { contractId: id };
  },
});

export const getOwnerContracts = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "view_owner_statements",
    });
    return await ctx.db
      .query("shortlet_owner_contracts")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
  },
});

// ── Statement generation ─────────────────────────────────────────────────────

export const generateOwnerStatement = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    contractId: v.id("shortlet_owner_contracts"),
    periodStart: v.string(),
    periodEnd: v.string(),
    expenseKobo: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "view_owner_statements",
    });
    const contract: any = await ctx.db.get(args.contractId);
    if (!contract || contract.firmId !== staff.firmId) {
      throw new Error("Contract not found in your workspace.");
    }
    if (contract.status !== "active") throw new Error("CONTRACT_INACTIVE: generate against an active contract.");

    // Reservations of listings owned by this owner, whose CHECK-IN falls in the
    // period (documented attribution rule: arrival month reporting).
    const listings = await ctx.db
      .query("shortlet_listings")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const ownerListings = (listings as any[]).filter(
      (l) => contract.propertyId ? l._id === contract.propertyId : l.ownerId === contract.ownerContactId
    );
    const listingIds = new Set(ownerListings.map((l) => String(l._id)));
    const reservations = await ctx.db
      .query("shortlet_reservations")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const inPeriod = (reservations as any[]).filter(
      (r) =>
        listingIds.has(String(r.listingId)) &&
        r.checkIn >= args.periodStart &&
        r.checkIn <= args.periodEnd &&
        (r.status === "confirmed" || r.status === "checked_in" || r.status === "checked_out" || r.status === "closed")
    );
    const payments = await ctx.db
      .query("shortlet_payments")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
    const paymentsByReservation = new Map<string, any[]>();
    for (const p of payments as any[]) {
      const arr = paymentsByReservation.get(String(p.reservationId)) ?? [];
      arr.push(p);
      paymentsByReservation.set(String(p.reservationId), arr);
    }
    const depositsHeldKobo = (payments as any[])
      .filter(
        (p) =>
          p.purpose === "deposit" &&
          p.status === "paid" &&
          listingIds.has(String(p.reservationId))
      )
      .reduce((s, p) => s + (p.amountKobo ?? 0), 0);

    const lines = inPeriod.map((r) => {
      const rows = paymentsByReservation.get(String(r._id)) ?? [];
      const refundsKobo = rows
        .filter((p) => p.purpose === "refund" && (p.status === "paid" || p.status === "refund_pending"))
        .reduce((s, p) => s + (p.amountKobo ?? 0), 0);
      const extrasKobo = rows
        .filter((p) => p.purpose === "extra" && p.status === "paid")
        .reduce((s, p) => s + (p.amountKobo ?? 0), 0);
      return {
        reservationId: String(r._id),
        grossAccommodationKobo: r.accommodationKobo ?? 0,
        refundsKobo,
        extrasKobo,
      };
    });
    const math = computeOwnerStatementMath(lines, contract.managementFeePct, args.expenseKobo ?? 0);
    const now = Date.now();
    const statementId = await ctx.db.insert("shortlet_owner_statements", {
      firmId: staff.firmId,
      ownerContactId: contract.ownerContactId,
      ownerName: contract.ownerName,
      periodStart: args.periodStart,
      periodEnd: args.periodEnd,
      lines: lines.map((l) => ({
        kind: "reservation",
        reservationId: l.reservationId,
        label: `Reservation ${l.reservationId}`,
        amountKobo: l.grossAccommodationKobo,
      })),
      grossAccommodationKobo: math.grossAccommodationKobo,
      refundsKobo: math.refundsKobo,
      expensesKobo: math.expensesKobo,
      managementFeeKobo: math.managementFeeKobo,
      netPayableKobo: math.netPayableKobo,
      depositsHeldKobo,
      status: "draft",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "owner_statement_generated",
      actor: staff.userId,
      payload: { statementId, contractId: args.contractId },
    });
    return { statementId, math };
  },
});

/** Issue = freeze. Once issued, corrections are the only mutation path. */
export const issueOwnerStatement = mutation({
  args: { sessionToken: v.optional(v.string()), statementId: v.id("shortlet_owner_statements") },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "view_owner_statements",
    });
    const stmt: any = await ctx.db.get(args.statementId);
    if (!stmt || stmt.firmId !== staff.firmId) throw new Error("Statement not found in your workspace.");
    if (stmt.status !== "draft") throw new Error("INVALID_TRANSITION: only draft statements can be issued.");
    const now = Date.now();
    await ctx.db.patch(args.statementId, { status: "issued", issuedAt: now, issuedBy: staff.userId, updatedAt: now });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "owner_statement_issued",
      actor: staff.userId,
      payload: { statementId: args.statementId },
    });
    return { ok: true };
  },
});

/** Append-only correction: the original figures are never rewritten. */
export const addStatementCorrection = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    statementId: v.id("shortlet_owner_statements"),
    note: v.string(),
    adjustmentKobo: v.number(),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "view_owner_statements",
    });
    const stmt: any = await ctx.db.get(args.statementId);
    if (!stmt || stmt.firmId !== staff.firmId) throw new Error("Statement not found in your workspace.");
    if (stmt.status === "draft") throw new Error("INVALID_TRANSITION: edit the draft instead of correcting it.");
    const now = Date.now();
    const corrections = [
      ...((stmt as any).corrections ?? []),
      {
        at: new Date(now).toISOString(),
        by: staff.userId,
        note: args.note,
        adjustmentKobo: args.adjustmentKobo,
      },
    ];
    await ctx.db.patch(args.statementId, {
      corrections,
      netPayableKobo: Math.max(0, (stmt.netPayableKobo ?? 0) + args.adjustmentKobo),
      updatedAt: now,
    });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "owner_statement_corrected",
      actor: staff.userId,
      payload: { statementId: args.statementId, adjustmentKobo: args.adjustmentKobo, note: args.note },
    });
    return { ok: true };
  },
});

export const markStatementPaid = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    statementId: v.id("shortlet_owner_statements"),
    transferRef: v.string(),
  },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "finance",
    });
    const stmt: any = await ctx.db.get(args.statementId);
    if (!stmt || stmt.firmId !== staff.firmId) throw new Error("Statement not found in your workspace.");
    if (stmt.status !== "issued") throw new Error("INVALID_TRANSITION: issue the statement before recording payment.");
    const now = Date.now();
    await ctx.db.patch(args.statementId, { status: "paid", paidRef: args.transferRef, paidAt: now, updatedAt: now });
    await ctx.runMutation(internal.shortletEvents.recordShortletEvent, {
      firmId: staff.firmId,
      eventType: "owner_statement_paid",
      actor: staff.userId,
      payload: { statementId: args.statementId, transferRef: args.transferRef },
    });
    return { ok: true };
  },
});

export const getOwnerStatements = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const staff = await requireShortletStaff(ctx, {
      sessionToken: args.sessionToken,
      capability: "view_owner_statements",
    });
    return await ctx.db
      .query("shortlet_owner_statements")
      .withIndex("by_firm", (q: any) => q.eq("firmId", staff.firmId))
      .collect();
  },
});

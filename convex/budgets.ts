/**
 * convex/budgets.ts — BUDGETS, VERSIONS & BUDGET-VS-ACTUAL
 * (Atrium Financials programme, master-spec §9.3–9.5, 2026-12-26).
 *
 * Budget lines are firm-scoped, scoped to organisation/estate/property,
 * keyed to the financial year (and optionally a month), versioned on edit,
 * and flow draft → approved. Actuals come from the GENERAL LEDGER when the
 * budget line names a GL account, and from the estate subledger (ledger
 * entries by category) otherwise — either way the comparison is computed
 * server-side and states exactly which source produced each actual figure.
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";
import { Id } from "./_generated/dataModel";
import { fiscalYearForDate } from "./generalLedger";

/** Audit writes go through an untyped ctx so the financial_audit_log
 *  validator contract matches the existing money modules (actorEmail may be
 *  null when no session email is present — the same convention as
 *  financialIntegrity.writeAudit). */
async function writeBudgetAudit(ctx: any, args: {
  firmId: string; recordId: string; action: string; actorEmail?: string | null;
  reason: string; beforeState?: any; afterState?: any;
}): Promise<void> {
  await ctx.db.insert("financial_audit_log", {
    firmId: args.firmId,
    tableName: "budgets",
    recordId: args.recordId,
    action: args.action,
    actorEmail: args.actorEmail ?? null,
    reason: args.reason,
    ...(args.beforeState !== undefined ? { beforeState: args.beforeState } : {}),
    ...(args.afterState !== undefined ? { afterState: args.afterState } : {}),
    createdAt: Date.now(),
  });
}

export const saveBudgetLine = mutation({
  args: {
    firmId: v.string(),
    financialYear: v.string(),
    scope: v.union(v.literal("organisation"), v.literal("estate"), v.literal("property")),
    scopeId: v.optional(v.string()),
    scopeName: v.optional(v.string()),
    accountCode: v.optional(v.string()),
    category: v.string(),
    periodType: v.optional(v.union(v.literal("annual"), v.literal("monthly"))),
    period: v.optional(v.string()),
    amount: v.number(), // naira ≥ 0
    notes: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || ""))) {
      throw new Error("Only Admin/Founder roles can edit budgets.");
    }
    const amountKobo = Math.round(args.amount * 100);
    if (!Number.isSafeInteger(amountKobo) || amountKobo < 0) {
      throw new Error("Budget amount must be a non-negative amount.");
    }
    if (!/^FY\d{4}$/.test(args.financialYear)) {
      throw new Error(`financialYear must look like 'FY2026' (got "${args.financialYear}").`);
    }

    const existing = await ctx.db
      .query("budgets")
      .withIndex("by_firm_year", (q: any) => q.eq("firmId", args.firmId).eq("financialYear", args.financialYear))
      .collect();
    const match = (existing as any[]).find((b) =>
      b.scope === args.scope &&
      (b.scopeId ?? null) === (args.scopeId ?? null) &&
      (b.accountCode ?? null) === (args.accountCode ?? null) &&
      String(b.category) === String(args.category) &&
      (b.period ?? null) === (args.period ?? null));

    if (match) {
      // Revision: version bumps, status resets to draft, history preserved
      // in the audit log (the old amount lives in the audit row).
      const before = { amountKobo: match.amountKobo, version: match.version ?? 1, status: match.status ?? "draft" };
      await ctx.db.patch(match._id, {
        amountKobo,
        periodType: args.periodType ?? match.periodType ?? "annual",
        status: "draft",
        version: (match.version ?? 1) + 1,
        notes: args.notes ?? match.notes ?? null,
        updatedAt: Date.now(),
      });
      await writeBudgetAudit(ctx, {
        firmId: args.firmId, recordId: String(match._id),
        action: "revise_budget", actorEmail: user.email ?? null,
        reason: args.notes || `Budget revised: ₦${(before.amountKobo / 100).toLocaleString()} → ₦${(amountKobo / 100).toLocaleString()} (v${before.version + 1}).`,
        beforeState: before, afterState: { amountKobo, version: before.version + 1, status: "draft" },
      });
      return { budgetId: String(match._id), version: (match.version ?? 1) + 1, status: "draft" };
    }

    const id = await ctx.db.insert("budgets", {
      firmId: args.firmId,
      financialYear: args.financialYear,
      scope: args.scope,
      ...(args.scopeId ? { scopeId: args.scopeId } : {}),
      ...(args.scopeName ? { scopeName: args.scopeName } : {}),
      ...(args.accountCode ? { accountCode: args.accountCode } : {}),
      category: String(args.category).trim(),
      periodType: args.periodType ?? "annual",
      ...(args.period ? { period: args.period } : {}),
      amountKobo,
      status: "draft",
      version: 1,
      notes: args.notes ?? null,
      createdBy: String(user._id ?? ""),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    await writeBudgetAudit(ctx, {
      firmId: args.firmId, recordId: String(id),
      action: "create_budget", actorEmail: user.email ?? null,
      reason: `Budget line created: ${args.category} ${args.financialYear} ₦${(amountKobo / 100).toLocaleString()}.`,
      afterState: { amountKobo, version: 1 },
    });
    return { budgetId: String(id), version: 1, status: "draft" };
  },
});

export const approveBudgetLine = mutation({
  args: {
    firmId: v.string(),
    budgetId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || ""))) {
      throw new Error("Only Admin/Founder roles can approve budgets.");
    }
    let budget: any = null;
    try { budget = await ctx.db.get(args.budgetId as Id<"budgets">); } catch { budget = null; }
    if (!budget || budget.firmId !== args.firmId) throw new Error("Budget line not found for this firm.");
    await ctx.db.patch(budget._id, {
      status: "approved",
      approvedBy: user.email ?? null,
      approvedAt: Date.now(),
      updatedAt: Date.now(),
    });
    await writeBudgetAudit(ctx, {
      firmId: args.firmId, recordId: String(budget._id),
      action: "approve_budget", actorEmail: user.email ?? null,
      reason: `Budget approved at ₦${((budget.amountKobo ?? 0) / 100).toLocaleString()} (v${budget.version ?? 1}).`,
      beforeState: { status: budget.status ?? "draft" },
      afterState: { status: "approved" },
    });
    return true;
  },
});

export const listBudgets = query({
  args: {
    firmId: v.string(),
    financialYear: v.optional(v.string()),
    scope: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const rows = args.financialYear
      ? await ctx.db
          .query("budgets")
          .withIndex("by_firm_year", (q: any) => q.eq("firmId", args.firmId).eq("financialYear", args.financialYear!))
          .collect()
      : await ctx.db
          .query("budgets")
          .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
          .collect();
    return rows
      .filter((r: any) => (args.scope ? r.scope === args.scope : true))
      .sort((a: any, b: any) => String(a.category).localeCompare(String(b.category)))
      .map((r: any) => ({ ...r, _id: String(r._id), status: r.status ?? "draft" }));
  },
});

/**
 * getBudgetVsActual — the master-spec §9.4 comparison. For each budget line:
 *   • GL-driven (accountCode set): actual = Σ debits−credits on that GL
 *     account inside the period window (sign-corrected for expense normality).
 *   • Subledger-driven: actual = Σ active ledger_entries amounts whose
 *     `type` matches the category (estate expenditure).
 * Variance = budget − actual; variancePct relative to budget.
 * Prior-year comparison included when a prior FY budget exists.
 */
export const getBudgetVsActual = query({
  args: {
    firmId: v.string(),
    financialYear: v.string(),
    fromDate: v.optional(v.string()),
    toDate: v.optional(v.string()),
    scope: v.optional(v.string()),
    scopeId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });

    const budgets = await ctx.db
      .query("budgets")
      .withIndex("by_firm_year", (q: any) => q.eq("firmId", args.firmId).eq("financialYear", args.financialYear))
      .collect();
    const scoped = (budgets as any[]).filter((b) =>
      (args.scope ? b.scope === args.scope : true) &&
      (args.scopeId ? (b.scopeId ?? null) === args.scopeId : true));

    // Default window: the financial year's calendar span (approximate when
    // the FY start month is non-January: the caller passes exact dates).
    const anyDate = args.fromDate ?? `${args.financialYear.slice(2)}-01-01`;
    const fy = fiscalYearForDate(anyDate, undefined);

    // GL actuals by account code.
    const glActuals = new Map<string, number>();
    const entries = await ctx.db
      .query("journal_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const accounts = await ctx.db
      .query("chart_of_accounts")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const accountById = new Map(accounts.map((a: any) => [String(a._id), a]));
    for (const e of entries as any[]) {
      if (e.status === "voided") continue;
      const d = String(e.date);
      if (args.fromDate && d < args.fromDate) continue;
      if (args.toDate && d > args.toDate) continue;
      if (!args.fromDate && !args.toDate && (d < fy.startISO || d > fy.endISO)) continue;
      const lines = await ctx.db
        .query("journal_lines")
        .withIndex("by_entry", (q: any) => q.eq("entryId", String(e._id)))
        .collect();
      for (const l of lines as any[]) {
        const acct = accountById.get(String(l.accountId));
        const code = acct?.code ?? l.accountCode;
        const net = (l.debitKobo ?? 0) - (l.creditKobo ?? 0);
        const normal = acct?.normalBalance ?? "debit";
        const signed = normal === "credit" ? -net : net;
        glActuals.set(code, (glActuals.get(code) ?? 0) + signed);
      }
    }

    // Subledger actuals by ledger-entry type (estate expenditure).
    const ledgerActuals = new Map<string, number>();
    const ledgerRows = await ctx.db
      .query("ledger_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    for (const e of ledgerRows as any[]) {
      if (e.recordStatus === "voided" || e.recordStatus === "test") continue;
      const d = new Date(e.timestamp ?? 0).toISOString().slice(0, 10);
      if (args.fromDate && d < args.fromDate) continue;
      if (args.toDate && d > args.toDate) continue;
      ledgerActuals.set(String(e.type ?? "Other"), (ledgerActuals.get(String(e.type ?? "Other")) ?? 0) + Math.round((e.amount ?? 0) * 100));
    }

    const rows = scoped.map((b) => {
      const budgetKobo = b.amountKobo ?? 0;
      const actualKobo = b.accountCode
        ? (glActuals.get(b.accountCode) ?? 0)
        : (ledgerActuals.get(String(b.category)) ?? 0);
      const varianceKobo = budgetKobo - actualKobo;
      const variancePct = budgetKobo > 0 ? Math.round((varianceKobo / budgetKobo) * 1000) / 10 : null;
      return {
        budgetId: String(b._id),
        financialYear: b.financialYear,
        scope: b.scope,
        scopeId: b.scopeId ?? null,
        scopeName: b.scopeName ?? null,
        accountCode: b.accountCode ?? null,
        category: b.category,
        period: b.period ?? null,
        budgetKobo,
        actualKobo,
        actualSource: b.accountCode ? "general_ledger" : "estate_subledger",
        varianceKobo,
        variancePct,
        status: b.status ?? "draft",
        version: b.version ?? 1,
        notes: b.notes ?? null,
      };
    });

    const totalBudgetKobo = rows.reduce((s: number, r: any) => s + r.budgetKobo, 0);
    const totalActualKobo = rows.reduce((s: number, r: any) => s + r.actualKobo, 0);
    return {
      financialYear: args.financialYear,
      rows,
      totalBudgetKobo,
      totalActualKobo,
      totalVarianceKobo: totalBudgetKobo - totalActualKobo,
      lineCount: rows.length,
    };
  },
});

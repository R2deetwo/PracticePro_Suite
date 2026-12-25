/**
 * convex/financialStatements.ts — THE REPORTING SUITE
 * (Atrium Financials programme, master-spec Phase Six, 2026-12-26).
 *
 * Server-side reports generated from the accounting records, not from
 * disconnected client-side sums (master spec §8). Two sources, honestly
 * labelled on every report:
 *   • general_ledger   — the double-entry journals (generalLedger.ts), the
 *                        source for P&L, balance sheet and cash-flow.
 *   • subledgers       — invoices / ledger_entries / service_charges, the
 *                        source for AR ageing, tenant balances, deposit
 *                        liability and estate statements.
 *
 * NOTHING here claims IFRS/FRC compliance (master-spec principle 12): the
 * statements provide the accounting DATA and structure a Nigerian
 * accountant needs to prepare statutory financial statements; the
 * reporting framework (IFRS vs IFRS for SMEs) is a firm-level
 * configuration label, not an assertion.
 */

import { query } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";
import { monthWindowForPeriod } from "./generalLedger";
import { invoiceTotalAmount, invoiceAmountPaid, isOpenInvoiceStatus } from "./invoiceFinancials";

const KOBA = (n: number): number => Math.round((Number(n) || 0) * 100);
const CASH_RE = /bank|cash|petty/i;

async function loadAccounts(ctx: any, firmId: string) {
  return await ctx.db
    .query("chart_of_accounts")
    .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
    .collect();
}

async function loadActiveLines(ctx: any, firmId: string, fromDate?: string, toDate?: string) {
  const entries = await ctx.db
    .query("journal_entries")
    .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
    .collect();
  const inWindow = (entries as any[]).filter((e) => {
    if (e.status === "voided") return false;
    if (fromDate && String(e.date) < fromDate) return false;
    if (toDate && String(e.date) > toDate) return false;
    return true;
  });
  const lines: any[] = [];
  for (const e of inWindow) {
    const rowLines = await ctx.db
      .query("journal_lines")
      .withIndex("by_entry", (q: any) => q.eq("entryId", String(e._id)))
      .collect();
    for (const l of rowLines as any[]) lines.push(l);
  }
  return lines;
}

/** Aggregate GL lines into per-account balances (net debit-positive). */
function aggregateByAccount(lines: any[], accounts: any[]) {
  const byId = new Map<string, { debitKobo: number; creditKobo: number }>();
  for (const l of lines) {
    const cur = byId.get(String(l.accountId)) ?? { debitKobo: 0, creditKobo: 0 };
    cur.debitKobo += l.debitKobo ?? 0;
    cur.creditKobo += l.creditKobo ?? 0;
    byId.set(String(l.accountId), cur);
  }
  return accounts.map((a: any) => {
    const agg = byId.get(String(a._id)) ?? { debitKobo: 0, creditKobo: 0 };
    const net = agg.debitKobo - agg.creditKobo;
    return {
      accountId: String(a._id), code: a.code, name: a.name,
      accountClass: a.accountClass, normalBalance: a.normalBalance,
      clientMoney: a.clientMoney === true, cashFlowSection: a.cashFlowSection ?? null,
      debitKobo: agg.debitKobo, creditKobo: agg.creditKobo, netKobo: net,
      balanceKobo: a.normalBalance === "credit" ? -net : net,
    };
  }).filter((r) => r.debitKobo !== 0 || r.creditKobo !== 0);
}

// ─── Statement of profit or loss (from the GL) ──────────────────────────────

export const getProfitAndLoss = query({
  args: {
    firmId: v.string(),
    fromDate: v.string(),
    toDate: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const accounts = await loadAccounts(ctx, args.firmId);
    const lines = await loadActiveLines(ctx, args.firmId, args.fromDate, args.toDate);
    const rows = aggregateByAccount(lines, accounts);

    const income = rows.filter((r) => r.accountClass === "income")
      .map((r) => ({ code: r.code, name: r.name, amountKobo: r.normalBalance === "credit" ? r.netKobo : -r.netKobo }));
    const expenses = rows.filter((r) => r.accountClass === "expense")
      .map((r) => ({ code: r.code, name: r.name, amountKobo: r.normalBalance === "debit" ? r.netKobo : -r.netKobo, clientMoney: r.clientMoney }));
    const totalIncomeKobo = income.reduce((s, r) => s + r.amountKobo, 0);
    const totalExpenseKobo = expenses.reduce((s, r) => s + r.amountKobo, 0);
    return {
      fromDate: args.fromDate, toDate: args.toDate,
      income, expenses,
      totalIncomeKobo, totalExpenseKobo,
      netSurplusKobo: totalIncomeKobo - totalExpenseKobo,
      // Client-funded expenditure is shown separately so the P&L cannot
      // present estate money spent as management profit (spec §4.3).
      clientFundedExpenseKobo: expenses.filter((e) => e.clientMoney).reduce((s, e) => s + e.amountKobo, 0),
      managementCompanyExpenseKobo: expenses.filter((e) => !e.clientMoney).reduce((s, e) => s + e.amountKobo, 0),
    };
  },
});

// ─── Statement of financial position (from the GL) ──────────────────────────

export const getBalanceSheet = query({
  args: {
    firmId: v.string(),
    asOfDate: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const accounts = await loadAccounts(ctx, args.firmId);
    const lines = await loadActiveLines(ctx, args.firmId, undefined, args.asOfDate);
    const rows = aggregateByAccount(lines, accounts);

    const assets = rows.filter((r) => r.accountClass === "asset")
      .map((r) => ({ code: r.code, name: r.name, balanceKobo: r.balanceKobo, clientMoney: r.clientMoney }));
    const liabilities = rows.filter((r) => r.accountClass === "liability")
      .map((r) => ({ code: r.code, name: r.name, balanceKobo: r.balanceKobo, clientMoney: r.clientMoney }));
    const equityAccounts = rows.filter((r) => r.accountClass === "equity")
      .map((r) => ({ code: r.code, name: r.name, balanceKobo: r.balanceKobo }));

    // Current-year earnings: all-time income − expenses up to the date.
    const incomeKobo = rows.filter((r) => r.accountClass === "income").reduce((s, r) => s + (r.normalBalance === "credit" ? r.netKobo : -r.netKobo), 0);
    const expenseKobo = rows.filter((r) => r.accountClass === "expense").reduce((s, r) => s + (r.normalBalance === "debit" ? r.netKobo : -r.netKobo), 0);
    const currentEarningsKobo = incomeKobo - expenseKobo;

    const totalAssetsKobo = assets.reduce((s, r) => s + r.balanceKobo, 0);
    const totalLiabilitiesKobo = liabilities.reduce((s, r) => s + r.balanceKobo, 0);
    const equityContributedKobo = equityAccounts.reduce((s, r) => s + r.balanceKobo, 0);
    const totalEquityKobo = equityContributedKobo + currentEarningsKobo;

    return {
      asOfDate: args.asOfDate,
      assets, liabilities, equityAccounts,
      currentEarningsKobo,
      totalAssetsKobo, totalLiabilitiesKobo, totalEquityKobo,
      balances: totalAssetsKobo === totalLiabilitiesKobo + totalEquityKobo,
      differenceKobo: totalAssetsKobo - (totalLiabilitiesKobo + totalEquityKobo),
      clientMoneyLiabilitiesKobo: liabilities.filter((l) => l.clientMoney).reduce((s, l) => s + l.balanceKobo, 0),
    };
  },
});

// ─── Cash-flow classification (IAS 7 structure, GL-derived) ─────────────────

export const getCashFlowStatement = query({
  args: {
    firmId: v.string(),
    fromDate: v.string(),
    toDate: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const accounts = await loadAccounts(ctx, args.firmId);
    const accountById = new Map<string, any>(accounts.map((a: any) => [String(a._id), a] as [string, any]));
    const cashAccounts: any[] = accounts.filter((a: any) =>
      a.accountClass === "asset" && (a.cashFlowSection === "cash" || CASH_RE.test(String(a.name))));
    const cashIds = new Set(cashAccounts.map((a: any) => String(a._id)));

    const entries = await ctx.db
      .query("journal_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const inWindow = (entries as any[]).filter((e) => e.status !== "voided"
      && String(e.date) >= args.fromDate && String(e.date) <= args.toDate);

    const buckets = { operating: 0, investing: 0, financing: 0, uncategorized: 0 };
    let netCashMovementKobo = 0;
    for (const e of inWindow) {
      const lines = await ctx.db
        .query("journal_lines")
        .withIndex("by_entry", (q: any) => q.eq("entryId", String(e._id)))
        .collect();
      const cashNet = (lines as any[]).filter((l) => cashIds.has(String(l.accountId)))
        .reduce((s, l) => s + (l.debitKobo ?? 0) - (l.creditKobo ?? 0), 0);
      if (cashNet === 0) continue;
      netCashMovementKobo += cashNet;
      // Classify by the COUNTERPART account's cashFlowSection / class.
      const counter = (lines as any[]).filter((l) => !cashIds.has(String(l.accountId)));
      const section = counter.find((l) => {
        const a = accountById.get(String(l.accountId));
        return a && a.cashFlowSection && a.cashFlowSection !== "cash";
      });
      const counterpart = section ? accountById.get(String((section as any).accountId)) : null;
      if (counterpart?.cashFlowSection === "operating" || counterpart?.accountClass === "income" || counterpart?.accountClass === "expense") buckets.operating += cashNet;
      else if (counterpart?.cashFlowSection === "investing") buckets.investing += cashNet;
      else if (counterpart?.cashFlowSection === "financing" || counterpart?.accountClass === "equity") buckets.financing += cashNet;
      else buckets.uncategorized += cashNet;
    }
    return {
      fromDate: args.fromDate, toDate: args.toDate,
      cashAccounts: cashAccounts.map((a: any) => ({ code: a.code, name: a.name })),
      operatingKobo: buckets.operating,
      investingKobo: buckets.investing,
      financingKobo: buckets.financing,
      uncategorizedKobo: buckets.uncategorized,
      netCashMovementKobo,
    };
  },
});

// ─── Accounts receivable ageing (from invoices) ─────────────────────────────

const AGE_BUCKETS = [
  { key: "current", label: "Current (not yet due)", minDays: -100000, maxDays: 0 },
  { key: "1_30", label: "1–30 days", minDays: 1, maxDays: 30 },
  { key: "31_60", label: "31–60 days", minDays: 31, maxDays: 60 },
  { key: "61_90", label: "61–90 days", minDays: 61, maxDays: 90 },
  { key: "over_90", label: "Over 90 days", minDays: 91, maxDays: 1000000 },
];

export function ageBucketFor(daysOverdue: number): string {
  for (const b of AGE_BUCKETS) {
    if (daysOverdue >= b.minDays && daysOverdue <= b.maxDays) return b.key;
  }
  return "current";
}

export const getAccountsReceivableAging = query({
  args: {
    firmId: v.string(),
    asOfDate: v.optional(v.string()),
    product: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const asOf = args.asOfDate || new Date().toISOString().slice(0, 10);
    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();

    const rows: any[] = [];
    const buckets: Record<string, { count: number; outstandingKobo: number }> = {};
    for (const b of AGE_BUCKETS) buckets[b.key] = { count: 0, outstandingKobo: 0 };

    for (const inv of invoices as any[]) {
      if (inv.recordStatus === "voided" || inv.recordStatus === "test") continue;
      if (String(inv.status ?? "").toLowerCase() === "void") continue;
      if (args.product && (inv.product ?? "legal") !== args.product) continue;
      if (!isOpenInvoiceStatus(inv.status) && String(inv.status ?? "").toLowerCase() !== "credited") continue;
      const totalKobo = KOBA(invoiceTotalAmount(inv as any));
      const paidKobo = KOBA(invoiceAmountPaid(inv as any));
      const creditedRaw = typeof inv.creditedAmount === "number" ? inv.creditedAmount : 0;
      const creditedKobo = KOBA(creditedRaw);
      const outstandingKobo = Math.max(0, totalKobo - paidKobo - creditedKobo);
      if (outstandingKobo <= 0) continue;
      const due = inv.dueDate ? Date.parse(String(inv.dueDate)) : NaN;
      const daysOverdue = isNaN(due) ? 0 : Math.floor((Date.parse(asOf) - due) / 86400000);
      const bucket = ageBucketFor(daysOverdue);
      buckets[bucket].count += 1;
      buckets[bucket].outstandingKobo += outstandingKobo;
      rows.push({
        invoiceId: String(inv.id || inv._id),
        invoiceNumber: inv.invoiceNumber ?? null,
        client: inv.client?.name ?? null,
        dueDate: inv.dueDate ?? null,
        daysOverdue,
        bucket,
        outstandingKobo,
        product: inv.product ?? "legal",
      });
    }
    const totalOutstandingKobo = Object.values(buckets).reduce((s, b) => s + b.outstandingKobo, 0);
    return { asOfDate: asOf, buckets, rows: rows.slice(0, 200), totalOutstandingKobo, bucketDefinitions: AGE_BUCKETS.map((b) => ({ key: b.key, label: b.label })) };
  },
});

// ─── Tenant balances (from the estate subledger) ────────────────────────────

export const getTenantBalancesReport = query({
  args: {
    firmId: v.string(),
    propertyId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const charges = await ctx.db
      .query("service_charges")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const byUnit = new Map<string, { unitId: string; billedKobo: number; paidKobo: number; outstandingKobo: number; categories: Set<string>; defaulter: boolean }>();
    for (const c of charges as any[]) {
      if (args.propertyId && c.propertyId !== args.propertyId) continue;
      const key = String(c.unitId);
      const cur = byUnit.get(key) ?? { unitId: key, billedKobo: 0, paidKobo: 0, outstandingKobo: 0, categories: new Set<string>(), defaulter: false };
      const amountKobo = KOBA(c.amount ?? 0);
      const paid = KOBA(c.amountPaidThisCycle ?? 0);
      const credit = KOBA(c.creditCarriedForward ?? 0);
      const outstanding = Math.max(0, amountKobo - paid - credit);
      cur.billedKobo += amountKobo;
      cur.paidKobo += paid;
      cur.outstandingKobo += outstanding;
      cur.categories.add(String(c.category ?? "Other"));
      cur.defaulter = cur.defaulter || c.isDefaulter === true;
      byUnit.set(key, cur);
    }
    const rows = [...byUnit.values()]
      .map((r) => ({ ...r, categories: [...r.categories] }))
      .sort((a, b) => b.outstandingKobo - a.outstandingKobo)
      .slice(0, 200);
    return {
      unitCount: byUnit.size,
      rows,
      totalBilledKobo: rows.reduce((s, r) => s + r.billedKobo, 0),
      totalCollectedKobo: rows.reduce((s, r) => s + r.paidKobo, 0),
      totalOutstandingKobo: rows.reduce((s, r) => s + r.outstandingKobo, 0),
      defaulterCount: rows.filter((r) => r.defaulter).length,
    };
  },
});

// ─── Deposit liability report (refundable balances ≠ revenue) ───────────────

export const getDepositLiabilityReport = query({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    // GL-first: the deposit liability account balance…
    const accounts = await loadAccounts(ctx, args.firmId);
    const depositAccounts = accounts.filter((a: any) =>
      a.clientMoney === true && (String(a.code).startsWith("21") || /deposit/i.test(String(a.name))));
    const lines = await loadActiveLines(ctx, args.firmId);
    const glByCode = new Map<string, number>();
    for (const l of lines) {
      const acct = accounts.find((a: any) => String(a._id) === String(l.accountId));
      if (!acct || !depositAccounts.some((d: any) => String(d._id) === String(acct._id))) continue;
      const net = (l.debitKobo ?? 0) - (l.creditKobo ?? 0);
      glByCode.set(String(acct.code), (glByCode.get(String(acct.code)) ?? 0) + -net);
    }
    // …cross-checked against the subledger: refundable-type ledger entries.
    const chargeTypes = await ctx.db
      .query("charge_types")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const refundableTypes = new Set((chargeTypes as any[]).filter((t) => t.refundable === true).map((t) => String(t.name)));
    const ledgerRows = await ctx.db
      .query("ledger_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    let subledgerDepositKobo = 0;
    let depositMovementCount = 0;
    const byType = new Map<string, number>();
    for (const e of ledgerRows as any[]) {
      if (e.recordStatus === "voided" || e.recordStatus === "test") continue;
      if (!refundableTypes.has(String(e.type))) continue;
      subledgerDepositKobo += KOBA(e.amount ?? 0);
      depositMovementCount++;
      byType.set(String(e.type), (byType.get(String(e.type)) ?? 0) + KOBA(e.amount ?? 0));
    }
    return {
      glDepositLiabilityKobo: [...glByCode.values()].reduce((s, v) => s + v, 0),
      glByAccount: [...glByCode.entries()].map(([code, kobo]) => ({ code, balanceKobo: kobo })),
      subledgerRefundableKobo: subledgerDepositKobo,
      subledgerByType: [...byType.entries()].map(([type, kobo]) => ({ type, amountKobo: kobo })),
      refundableTypeCount: refundableTypes.size,
      depositMovementCount,
      // An honest note the UI must render, not hide:
      note: "GL balances include refundable deposits held as liabilities. The subledger figure is the sum of refundable-type collections; differences are reconciling items for the accountant (e.g. deposits recorded as invoices).",
    };
  },
});

// ─── Expense analysis (estate + management, by category) ────────────────────

export const getExpenseAnalysis = query({
  args: {
    firmId: v.string(),
    fromDate: v.optional(v.string()),
    toDate: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const ledgerRows = await ctx.db
      .query("ledger_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const byType = new Map<string, { amountKobo: number; count: number }>();
    for (const e of ledgerRows as any[]) {
      if (e.recordStatus === "voided" || e.recordStatus === "test") continue;
      const d = new Date(e.timestamp ?? 0).toISOString().slice(0, 10);
      if (args.fromDate && d < args.fromDate) continue;
      if (args.toDate && d > args.toDate) continue;
      const type = String(e.type ?? "Other");
      const cur = byType.get(type) ?? { amountKobo: 0, count: 0 };
      cur.amountKobo += KOBA(e.amount ?? 0);
      cur.count += 1;
      byType.set(type, cur);
    }
    const rows = [...byType.entries()]
      .map(([type, v]) => ({ category: type, amountKobo: v.amountKobo, movementCount: v.count }))
      .sort((a, b) => b.amountKobo - a.amountKobo);
    // GL expense accounts in the same window.
    const accounts = await loadAccounts(ctx, args.firmId);
    const glLines = await loadActiveLines(ctx, args.firmId, args.fromDate, args.toDate);
    const glExpenses = aggregateByAccount(glLines, accounts)
      .filter((r) => r.accountClass === "expense")
      .map((r) => ({ code: r.code, name: r.name, amountKobo: r.normalBalance === "debit" ? r.netKobo : -r.netKobo, clientMoney: r.clientMoney }));
    return {
      subledgerRows: rows,
      subledgerTotalKobo: rows.reduce((s, r) => s + r.amountKobo, 0),
      glExpenseAccounts: glExpenses,
      glExpenseTotalKobo: glExpenses.reduce((s, r) => s + r.amountKobo, 0),
    };
  },
});

// ─── Estate service-charge statement (master spec §4.3) ─────────────────────

export const getEstateStatement = query({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    fromDate: v.optional(v.string()),
    toDate: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const charges = await ctx.db
      .query("service_charges")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const inScope = (charges as any[]).filter((c) => c.propertyId === args.propertyId);
    const billedKobo = inScope.reduce((s, c) => s + KOBA(c.amount ?? 0), 0);
    const collectedKobo = inScope.reduce((s, c) => s + KOBA(c.amountPaidThisCycle ?? 0), 0);
    const outstandingKobo = inScope.reduce((s, c) => s + Math.max(0, KOBA((c.amount ?? 0)) - KOBA(c.amountPaidThisCycle ?? 0) - KOBA(c.creditCarriedForward ?? 0)), 0);

    // Estate expenditure: ledger entries (expenses) attributed to this property.
    const ledgerRows = await ctx.db
      .query("ledger_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const expenditureRows = (ledgerRows as any[]).filter((e) => {
      if (e.recordStatus === "voided" || e.recordStatus === "test") return false;
      if (e.propertyId && e.propertyId !== args.propertyId) return false;
      const d = new Date(e.timestamp ?? 0).toISOString().slice(0, 10);
      if (args.fromDate && d < args.fromDate) return false;
      if (args.toDate && d > args.toDate) return false;
      return true;
    });
    const expenditureByType = new Map<string, number>();
    for (const e of expenditureRows) {
      expenditureByType.set(String(e.type), (expenditureByType.get(String(e.type)) ?? 0) + KOBA(e.amount ?? 0));
    }
    const expenditureKobo = [...expenditureByType.values()].reduce((s, v) => s + v, 0);

    // GL view: service-charge funds held (2300) movements for this property.
    const accounts = await loadAccounts(ctx, args.firmId);
    const fundsAccount = accounts.find((a: any) => a.code === "2300");
    let fundsHeldKobo = 0;
    if (fundsAccount) {
      const glLines = await loadActiveLines(ctx, args.firmId, args.fromDate, args.toDate);
      for (const l of glLines) {
        if (String(l.accountId) !== String(fundsAccount._id)) continue;
        if (l.propertyId && l.propertyId !== args.propertyId) continue;
        fundsHeldKobo += (l.creditKobo ?? 0) - (l.debitKobo ?? 0);
      }
    }

    const property: any = await (ctx.db as any).get(args.propertyId).catch(() => null);
    return {
      propertyId: args.propertyId,
      propertyName: property?.name ?? property?.title ?? null,
      fromDate: args.fromDate ?? null, toDate: args.toDate ?? null,
      contributionBilledKobo: billedKobo,
      contributionsCollectedKobo: collectedKobo,
      outstandingContributionsKobo: outstandingKobo,
      expenditureByType: [...expenditureByType.entries()].map(([type, kobo]) => ({ type, amountKobo: kobo })),
      expenditureKobo,
      closingPositionKobo: collectedKobo - expenditureKobo,
      glFundsHeldMovementKobo: fundsHeldKobo,
      // The accountability note the master spec demands (§4.3):
      note: "Closing position = contributions collected − approved estate expenditure in the window. Unspent service-charge contributions are funds held for the estate (account 2300), NOT management-company profit. The accounting treatment (liability vs fund) follows the estate's actual legal arrangement — flag for the accountant where the arrangement is not documented.",
      unitCount: new Set(inScope.map((c) => String(c.unitId))).size,
    };
  },
});

// ─── Owner / landlord statement (master spec §4.2) ──────────────────────────

export const getOwnerStatement = query({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    fromDate: v.optional(v.string()),
    toDate: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const property: any = await (ctx.db as any).get(args.propertyId).catch(() => null);
    if (!property || property.firmId !== args.firmId) {
      throw new Error("Property not found in this firm.");
    }

    // Rent collected on this property (rent rail = invoices with product
    // 'property' + estate ledger entries), management fee income recognised,
    // expenses paid, and what is still held for the owner (GL 2200/2210).
    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const propertyInvoices = (invoices as any[]).filter((i) => {
      if (i.recordStatus === "voided" || i.recordStatus === "test") return false;
      if (i.product !== "property") return false;
      if (i.propertyId && i.propertyId !== args.propertyId) return false;
      const d = String(i.issueDate ?? i.createdAt ?? "").slice(0, 10);
      if (args.fromDate && d < args.fromDate) return false;
      if (args.toDate && d > args.toDate) return false;
      return true;
    });
    const invoicedKobo = propertyInvoices.reduce((s, i) => s + KOBA(invoiceTotalAmount(i as any)), 0);
    const collectedOnInvoicesKobo = propertyInvoices.reduce((s, i) => s + KOBA(invoiceAmountPaid(i as any)), 0);
    const vatKobo = propertyInvoices.reduce((s, i) => s + KOBA(i.taxAmount ?? 0), 0);

    const ledgerRows = await ctx.db
      .query("ledger_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const ownerCollections = (ledgerRows as any[]).filter((e) => {
      if (e.recordStatus === "voided" || e.recordStatus === "test") return false;
      if (e.propertyId && e.propertyId !== args.propertyId) return false;
      if (e.propertyId === args.propertyId) return true;
      return e.unitId && !e.propertyId; // legacy rows without property link
    }).filter((e) => {
      const d = new Date(e.timestamp ?? 0).toISOString().slice(0, 10);
      if (args.fromDate && d < args.fromDate) return false;
      if (args.toDate && d > args.toDate) return false;
      return true;
    });
    const collectionsKobo = ownerCollections.reduce((s, e) => s + KOBA(e.amount ?? 0), 0);
    const expenditureKobo = ownerCollections
      .filter((e) => e.status === "cleared" && e.tenantId === undefined)
      .reduce((s, e) => s + KOBA(e.amount ?? 0), 0);

    // Funds held for THIS owner per the GL (2200 owner funds + 2210 unremitted).
    const accounts = await loadAccounts(ctx, args.firmId);
    const ownerAccounts = accounts.filter((a: any) => a.code === "2200" || a.code === "2210");
    let heldForOwnerKobo = 0;
    if (ownerAccounts.length > 0) {
      const glLines = await loadActiveLines(ctx, args.firmId, args.fromDate, args.toDate);
      const ownerIds = new Set(ownerAccounts.map((a: any) => String(a._id)));
      for (const l of glLines) {
        if (!ownerIds.has(String(l.accountId))) continue;
        if (l.propertyId && l.propertyId !== args.propertyId) continue;
        heldForOwnerKobo += (l.creditKobo ?? 0) - (l.debitKobo ?? 0);
      }
    }

    return {
      propertyId: args.propertyId,
      propertyName: property.name ?? property.title ?? null,
      ownerId: property.ownerId ?? property.owner?.id ?? null,
      ownerName: property.owner?.name ?? property.landlordName ?? null,
      fromDate: args.fromDate ?? null, toDate: args.toDate ?? null,
      rentInvoicedKobo: invoicedKobo,
      rentCollectedKobo: collectedOnInvoicesKobo + collectionsKobo,
      vatComponentKobo: vatKobo,
      expenditureKobo,
      heldForOwnerKobo,
      // The statement's governing principle, on the document itself:
      note: "Rent collected on behalf of the landlord is CLIENT MONEY (GL 2200/2210 — a liability), not management income. Management fees are income only when earned and invoiced. Deductions shown require approval records — this statement is the data layer for the formal owner statement document.",
      supportingTransactions: propertyInvoices.slice(0, 50).map((i) => ({
        invoiceNumber: i.invoiceNumber ?? null, date: String(i.issueDate ?? i.createdAt ?? "").slice(0, 10),
        totalKobo: KOBA(invoiceTotalAmount(i as any)), paidKobo: KOBA(invoiceAmountPaid(i as any)),
      })),
    };
  },
});

// ─── VAT return summary (from invoices + tax evidence) ──────────────────────

export const getVatReturnSummary = query({
  args: {
    firmId: v.string(),
    period: v.string(), // 'YYYY-MM'
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const { startDate, endDate } = monthWindowForPeriod(args.period);
    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    let outputVatKobo = 0;
    let zeroRatedKobo = 0;
    let exemptSalesKobo = 0;
    let taxableSalesKobo = 0;
    const byInvoice: any[] = [];
    for (const inv of invoices as any[]) {
      if (inv.recordStatus === "voided" || inv.recordStatus === "test") continue;
      const d = String(inv.issueDate ?? inv.createdAt ?? "").slice(0, 10);
      if (d < startDate || d > endDate) continue;
      const vat = KOBA(inv.taxAmount ?? 0);
      if (inv.taxApplicable === true && vat > 0) {
        outputVatKobo += vat;
        taxableSalesKobo += KOBA(inv.subTotal ?? 0);
        byInvoice.push({ invoiceNumber: inv.invoiceNumber ?? null, date: d, vatKobo: vat, subTotalKobo: KOBA(inv.subTotal ?? 0), priceMode: inv.taxPriceMode ?? "exclusive" });
      } else if (inv.taxApplicable === true && vat === 0) {
        zeroRatedKobo += KOBA(inv.subTotal ?? 0);
      } else {
        exemptSalesKobo += KOBA(inv.subTotal ?? 0);
      }
    }
    // Input VAT: from the firm's tax evidence ledger (tax_entries kobo rows).
    const taxEntries = await ctx.db
      .query("tax_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    let inputVatKobo = 0;
    for (const t of taxEntries as any[]) {
      const d = String(t.transactionDate ?? t.date ?? t.createdAt ?? "").slice(0, 10);
      if (d < startDate || d > endDate) continue;
      const taxType = String(t.taxType ?? t.type ?? "").toLowerCase();
      if (!taxType.includes("vat")) continue;
      if (String(t.direction ?? "output").toLowerCase() === "input") {
        inputVatKobo += Number(t.amountKobo ?? 0);
      }
    }
    return {
      period: args.period,
      startDate, endDate,
      outputVatKobo,
      inputVatKobo,
      netVatPayableKobo: outputVatKobo - inputVatKobo,
      taxableSalesKobo, zeroRatedKobo, exemptSalesKobo,
      invoiceCount: byInvoice.length,
      byInvoice: byInvoice.slice(0, 100),
      note: "Output VAT is derived from issued invoices' server-computed VAT. Input VAT comes from tax_entries classified as input. CLASSIFICATION OF EACH SUPPLY (taxable / zero-rated / exempt) REMAINS AN ACCOUNTANT'S DETERMINATION — this summary reports what the records say, not a filed return.",
    };
  },
});

// ─── Withholding schedule (vendor- and client-side WHT) ─────────────────────

export const getWithholdingSchedule = query({
  args: {
    firmId: v.string(),
    fromDate: v.optional(v.string()),
    toDate: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const rows: any[] = [];
    for (const inv of invoices as any[]) {
      if (inv.recordStatus === "voided" || inv.recordStatus === "test") continue;
      if (inv.withholdingApplicable !== true) continue;
      const d = String(inv.issueDate ?? inv.createdAt ?? "").slice(0, 10);
      if (args.fromDate && d < args.fromDate) continue;
      if (args.toDate && d > args.toDate) continue;
      rows.push({
        invoiceNumber: inv.invoiceNumber ?? null,
        date: d,
        client: inv.client?.name ?? null,
        subTotalKobo: KOBA(inv.subTotal ?? 0),
        withholdingRatePct: inv.withholdingRate ?? 0,
        withholdingKobo: KOBA(inv.withholdingAmount ?? 0),
        netReceivableKobo: KOBA(inv.netReceivable ?? 0),
      });
    }
    const totalWithheldKobo = rows.reduce((s, r) => s + r.withholdingKobo, 0);
    // WHT credit-note ledger reconciliation data.
    const whtNotes = await ctx.db
      .query("wht_credit_notes")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const reconciledKobo = (whtNotes as any[])
      .filter((n) => n.status === "reconciled")
      .reduce((s, n) => s + Number(n.amountKobo ?? 0), 0);
    return {
      fromDate: args.fromDate ?? null, toDate: args.toDate ?? null,
      rows: rows.slice(0, 200),
      count: rows.length,
      totalWithheldKobo,
      creditNotesReconciledKobo: reconciledKobo,
      outstandingToReconcileKobo: totalWithheldKobo - reconciledKobo,
      note: "Withholding deducted at source by corporate clients is a receivable credit (GL 1300) until reconciled against FIRS credit. WHT the firm deducts from vendor payments is a remittance liability (GL 2410). Certificate documents are issued per FIRS practice — the schedule here is the data source for them.",
    };
  },
});

// ─── ATRIUM §5 — the Financials dashboard KPI aggregate ─────────────────────
//
// THE one server-side KPI source for the Financials dashboard (brief §5.2:
// "Do not calculate competing dashboard figures on the client"). Every
// figure is derived from the SAME records the statements use — GL journals
// for money-movement figures, the invoice subledger for receivables — so a
// KPI card, its drill-down and the accounting reports can never disagree.

export const getFinancialKpis = query({
  args: {
    firmId: v.string(),
    fromDate: v.string(),
    toDate: v.string(),
    asOfDate: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const asOf = args.asOfDate || args.toDate;

    const accounts = await loadAccounts(ctx, args.firmId);
    const cashAccounts: any[] = accounts.filter((a: any) =>
      a.accountClass === "asset" && (a.cashFlowSection === "cash" || CASH_RE.test(String(a.name))));
    const cashIds = new Set(cashAccounts.map((a: any) => String(a._id)));

    // GL figures — same loaders/aggregators as the P&L and balance sheet,
    // so the dashboard KPIs reconcile with those reports by construction.
    const windowLines = await loadActiveLines(ctx, args.firmId, args.fromDate, args.toDate);
    const upToDateLines = await loadActiveLines(ctx, args.firmId, undefined, asOf);
    const windowRows = aggregateByAccount(windowLines, accounts);
    const upToDateRows = aggregateByAccount(upToDateLines, accounts);

    const incomeKobo = windowRows.filter((r) => r.accountClass === "income")
      .reduce((s, r) => s + (r.normalBalance === "credit" ? r.netKobo : -r.netKobo), 0);
    const expensesKobo = windowRows.filter((r) => r.accountClass === "expense")
      .reduce((s, r) => s + (r.normalBalance === "debit" ? r.netKobo : -r.netKobo), 0);
    const clientFundedExpenseKobo = windowRows.filter((r) => r.accountClass === "expense" && r.clientMoney)
      .reduce((s, r) => s + (r.normalBalance === "debit" ? r.netKobo : -r.netKobo), 0);
    const netSurplusKobo = incomeKobo - expensesKobo;

    // Collected = gross cash RECEIPTS in the window (debits to bank/cash
    // accounts across every source — invoice payments, estate collections).
    // Reconciles with the cash-flow statement's inflow side.
    const collectedKobo = windowRows.filter((r) => cashIds.has(String(r.accountId)))
      .reduce((s, r) => s + r.debitKobo, 0);

    // Cash position = the cash accounts' balance as of the date (same
    // definition as the balance sheet's cash accounts).
    const cashPositionKobo = upToDateRows.filter((r) => cashIds.has(String(r.accountId)))
      .reduce((s, r) => s + r.balanceKobo, 0);

    // Receivables — the invoice subledger, credit-aware, exactly the AR
    // ageing's arithmetic (so Outstanding reconciles with that report).
    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    let outstandingKobo = 0;
    let overdueKobo = 0;
    let overdueCount = 0;
    let issuedCount = 0;
    let issuedTotalKobo = 0;
    const asOfMs = Date.parse(asOf);
    for (const inv of invoices as any[]) {
      if (inv.recordStatus === "voided" || inv.recordStatus === "test") continue;
      if (String(inv.status ?? "").toLowerCase() === "void") continue;
      const totalKobo = KOBA(invoiceTotalAmount(inv as any));
      const paidKobo = KOBA(invoiceAmountPaid(inv as any));
      const creditedKobo = KOBA(typeof inv.creditedAmount === "number" ? inv.creditedAmount : 0);
      const invOutstanding = Math.max(0, totalKobo - paidKobo - creditedKobo);
      if (isOpenInvoiceStatus(inv.status) || String(inv.status ?? "").toLowerCase() === "credited") {
        if (invOutstanding > 0) {
          outstandingKobo += invOutstanding;
          const due = inv.dueDate ? Date.parse(String(inv.dueDate)) : NaN;
          if (!isNaN(due) && due < asOfMs) {
            overdueKobo += invOutstanding;
            overdueCount += 1;
          }
        }
      }
      // Issued in the window (accrual view — reconciles with GL income for
      // non-VAT firms; VAT firms see the VAT-exclusive fee accounts plus
      // 2400 output VAT, which the P&L view breaks out).
      const issue = inv.issueDate ? String(inv.issueDate) : null;
      if (issue && issue >= args.fromDate && issue <= args.toDate && totalKobo > 0) {
        issuedCount += 1;
        issuedTotalKobo += totalKobo;
      }
    }

    return {
      fromDate: args.fromDate,
      toDate: args.toDate,
      asOfDate: asOf,
      // GL-derived
      incomeKobo,
      expensesKobo,
      clientFundedExpenseKobo,
      netSurplusKobo,
      collectedKobo,
      cashPositionKobo,
      cashAccountCount: cashAccounts.length,
      // Subledger-derived
      outstandingKobo,
      overdueKobo,
      overdueCount,
      invoicesIssuedCount: issuedCount,
      invoicesIssuedTotalKobo: issuedTotalKobo,
      // Provenance labels so the UI can never show an ambiguous figure.
      sources: {
        collectedKobo: "general_ledger",
        cashPositionKobo: "general_ledger",
        incomeKobo: "general_ledger",
        expensesKobo: "general_ledger",
        outstandingKobo: "invoices_subledger",
        overdueKobo: "invoices_subledger",
        invoicesIssuedTotalKobo: "invoices_subledger",
      } as Record<string, string>,
    };
  },
});

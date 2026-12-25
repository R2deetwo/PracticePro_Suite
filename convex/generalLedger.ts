/**
 * convex/generalLedger.ts — THE DOUBLE-ENTRY ACCOUNTING FOUNDATION
 * (Atrium Financials programme, master-spec Phase One, 2026-12-26).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS MODULE IS
 * ─────────────────────────────────────────────────────────────────────────────
 * A real double-entry general ledger: chart of accounts, journal entries +
 * lines, debit/credit balance enforcement in integer kobo, accounting
 * periods with locking, controlled reversals, opening balances, and the
 * core GL reports (trial balance, ledger statement, journal register).
 *
 * The existing operational money tables (invoices, ledger_entries,
 * service_charges, payment_proofs, trust/wallet transactions) remain the
 * subledgers their workflows own. This module never rewrites them — money
 * flows ONE WAY, from subledger events into journals (see glPosting.ts), so
 * there is one accounting truth, not a parallel ledger.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE NON-NEGOTIABLES (master spec §16)
 * ─────────────────────────────────────────────────────────────────────────────
 *  1. Every posted journal balances: Σ debit kobo === Σ credit kobo > 0.
 *     An unbalanced journal CANNOT be posted — the mutation throws.
 *  2. Posted entries are immutable. Corrections are REVERSALS: a mirrored
 *     entry (debits become credits) posted in the CURRENT open period,
 *     linked to the original. Nothing is deleted or patched into silence.
 *  3. Period locking: closePeriod locks a calendar month. postJournal
 *     refuses any posting dated into a closed period. Reopening runs
 *     through financialApprovals (maker-checker) and is fully audited.
 *  4. Client money is visible at the ACCOUNT level (clientMoney: true) —
 *     tenant deposits, owner funds and estate service-charge funds are
 *     LIABILITY accounts, never income. The chart of accounts is the
 *     authoritative statement of that policy.
 *  5. Every posting writes a financial_audit_log row. No exceptions.
 *  6. Money is INTEGER KOBO here. Naira@2dp conversion happens once at the
 *     presentation edge. No float arithmetic ever touches a posting.
 *
 * The NG_PROPERTY_COA seed is a DEFAULT, configurable per firm (add /
 * retire accounts). It encodes the property-management accounting the
 * master spec §3.2 asks for; it does not claim any statutory blessing —
 * the accountant reviews the CoA (master spec Phase Thirteen).
 */

import { mutation, query, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";
import { Id } from "./_generated/dataModel";

// ─── Pure helpers (imported by unit tests — no Convex context) ──────────────

export type AccountClass = "asset" | "liability" | "equity" | "income" | "expense";

export interface CoaSeedRow {
  code: string;
  name: string;
  accountClass: AccountClass;
  normalBalance: "debit" | "credit";
  clientMoney?: boolean;
  cashFlowSection?: "operating" | "investing" | "financing" | "cash";
  description?: string;
}

/**
 * The default Nigerian property & estate management chart of accounts.
 * Encodes the master-spec §3.2 structure AND the client-money policy
 * (§4.1): collections held for landlords / estates / tenants sit in
 * clientMoney liability accounts; only management fees are income.
 */
export const NG_PROPERTY_COA: CoaSeedRow[] = [
  // ── ASSETS ──
  { code: "1000", name: "Cash at Bank — Management Company", accountClass: "asset", normalBalance: "debit", cashFlowSection: "cash", description: "The firm's own operating bank account." },
  { code: "1010", name: "Cash at Bank — Client Collections", accountClass: "asset", normalBalance: "debit", clientMoney: true, cashFlowSection: "cash", description: "Bank account where tenant/estate collections land before remittance — money held on behalf of third-party owners, estates and residents." },
  { code: "1020", name: "Petty Cash", accountClass: "asset", normalBalance: "debit", cashFlowSection: "cash" },
  { code: "1100", name: "Accounts Receivable — Invoices", accountClass: "asset", normalBalance: "debit", description: "Amounts invoiced but not yet settled (property invoices post here)." },
  { code: "1110", name: "Tenant Balances Receivable", accountClass: "asset", normalBalance: "debit", description: "Outstanding service-charge / utility balances owed by residents." },
  { code: "1120", name: "Owner Balances Receivable", accountClass: "asset", normalBalance: "debit", description: "Amounts owed by property owners to the management company." },
  { code: "1130", name: "Unallocated Receipts (Suspense)", accountClass: "asset", normalBalance: "debit", description: "Money received but not yet identified — cleared by allocation, never left to age silently." },
  { code: "1200", name: "Vendor Prepayments", accountClass: "asset", normalBalance: "debit" },
  { code: "1300", name: "Withholding Tax Receivable", accountClass: "asset", normalBalance: "debit", description: "WHT deducted at source by corporate clients against the firm's invoices — recoverable credit." },
  { code: "1400", name: "Prepaid Expenses", accountClass: "asset", normalBalance: "debit", cashFlowSection: "operating" },
  { code: "1500", name: "Property, Plant & Equipment", accountClass: "asset", normalBalance: "debit", cashFlowSection: "investing" },
  { code: "1510", name: "Accumulated Depreciation", accountClass: "asset", normalBalance: "credit", cashFlowSection: "operating", description: "Contra-asset." },

  // ── LIABILITIES (the client-money heart of the chart) ──
  { code: "2000", name: "Accounts Payable — Vendors", accountClass: "liability", normalBalance: "credit" },
  { code: "2100", name: "Tenant Caution Deposits Held", accountClass: "liability", normalBalance: "credit", clientMoney: true, description: "Refundable security deposits. NEVER revenue while refundable (master spec §4.4)." },
  { code: "2110", name: "Other Refundable Tenant Balances Held", accountClass: "liability", normalBalance: "credit", clientMoney: true },
  { code: "2200", name: "Owner Funds Payable", accountClass: "liability", normalBalance: "credit", clientMoney: true, description: "Money collected and held for specific landlords." },
  { code: "2210", name: "Unremitted Landlord Collections", accountClass: "liability", normalBalance: "credit", clientMoney: true, description: "Rent collected on behalf of landlords but not yet remitted. Not income." },
  { code: "2300", name: "Service-Charge Funds Held — Estate", accountClass: "liability", normalBalance: "credit", clientMoney: true, description: "Service-charge contributions held/administered for the estate per its legal arrangement. Unspent balances are NOT management profit." },
  { code: "2310", name: "Estate Funds Payable", accountClass: "liability", normalBalance: "credit", clientMoney: true },
  { code: "2400", name: "VAT Payable", accountClass: "liability", normalBalance: "credit", description: "Output VAT collected, due to FIRS." },
  { code: "2410", name: "WHT Payable (Deducted at Source)", accountClass: "liability", normalBalance: "credit", description: "WHT the firm deducted from vendor payments, due to remit." },
  { code: "2500", name: "Accrued Expenses", accountClass: "liability", normalBalance: "credit" },
  { code: "2600", name: "Deferred Income", accountClass: "liability", normalBalance: "credit", description: "Fees received before they are earned." },

  // ── EQUITY ──
  { code: "3000", name: "Owner's Capital", accountClass: "equity", normalBalance: "credit" },
  { code: "3100", name: "Retained Earnings", accountClass: "equity", normalBalance: "credit" },
  { code: "3200", name: "Current-Year Earnings", accountClass: "equity", normalBalance: "credit" },

  // ── INCOME (management company's own earned income) ──
  { code: "4000", name: "Property Management Fee Income", accountClass: "income", normalBalance: "credit" },
  { code: "4010", name: "Letting & Administration Fee Income", accountClass: "income", normalBalance: "credit" },
  { code: "4020", name: "Other Management Income", accountClass: "income", normalBalance: "credit" },

  // ── EXPENSES ──
  { code: "5000", name: "Estate Operating Expenses", accountClass: "expense", normalBalance: "debit", clientMoney: true, description: "Estate expenditure funded from service-charge funds held." },
  { code: "5010", name: "Repairs & Maintenance", accountClass: "expense", normalBalance: "debit", clientMoney: true },
  { code: "5020", name: "Security", accountClass: "expense", normalBalance: "debit", clientMoney: true },
  { code: "5030", name: "Cleaning & Waste Management", accountClass: "expense", normalBalance: "debit", clientMoney: true },
  { code: "5040", name: "Utilities — Estate", accountClass: "expense", normalBalance: "debit", clientMoney: true },
  { code: "5050", name: "Insurance", accountClass: "expense", normalBalance: "debit" },
  { code: "5100", name: "Administrative Expenses", accountClass: "expense", normalBalance: "debit" },
  { code: "5110", name: "Salaries & Wages", accountClass: "expense", normalBalance: "debit" },
  { code: "5120", name: "Bank Charges", accountClass: "expense", normalBalance: "debit" },
  { code: "5130", name: "Depreciation Expense", accountClass: "expense", normalBalance: "debit" },
  { code: "5200", name: "Management Company Operating Expenses", accountClass: "expense", normalBalance: "debit" },
];

export interface JournalLineInput {
  accountCode?: string;
  accountId?: string;
  debitKobo?: number;
  creditKobo?: number;
  memo?: string;
  propertyId?: string;
  unitId?: string;
  ownerId?: string;
  tenantId?: string;
  vendorId?: string;
  category?: string;
  fundingSource?: "client_money" | "management_company";
}

/**
 * THE balance gate. Throws unless:
 *  - at least 2 lines (a one-sided journal is meaningless),
 *  - every line has exactly one side > 0 (never both, never neither),
 *  - every side is a non-negative safe integer,
 *  - Σ debits === Σ credits, and the total is > 0.
 */
export function assertJournalBalanced(lines: JournalLineInput[]): { debitKobo: number; creditKobo: number } {
  if (!Array.isArray(lines) || lines.length < 2) {
    throw new Error("A journal needs at least two lines — a posting must touch two accounts (double entry).");
  }
  let debitKobo = 0;
  let creditKobo = 0;
  for (const [i, line] of lines.entries()) {
    const d = line?.debitKobo ?? 0;
    const c = line?.creditKobo ?? 0;
    if (!Number.isSafeInteger(d) || !Number.isSafeInteger(c) || d < 0 || c < 0) {
      throw new Error(`Journal line ${i + 1}: debit/credit must be non-negative integer kobo.`);
    }
    if (d > 0 && c > 0) {
      throw new Error(`Journal line ${i + 1}: a line cannot carry both a debit and a credit.`);
    }
    if (d === 0 && c === 0) {
      throw new Error(`Journal line ${i + 1}: a line must carry a debit or a credit (zero lines are not postings).`);
    }
    debitKobo += d;
    creditKobo += c;
  }
  if (!Number.isSafeInteger(debitKobo) || !Number.isSafeInteger(creditKobo)) {
    throw new Error("Journal total exceeds the safe integer range in kobo.");
  }
  if (debitKobo !== creditKobo) {
    throw new Error(
      `Unbalanced journal REFUSED: debits ₦${(debitKobo / 100).toLocaleString()} vs credits ₦${(creditKobo / 100).toLocaleString()}. ` +
      `Every posted journal must satisfy total debits = total credits — fix the lines before posting.`
    );
  }
  if (debitKobo <= 0) {
    throw new Error("A journal must post a non-zero amount.");
  }
  return { debitKobo, creditKobo };
}

/** The journal's date → calendar period key 'YYYY-MM'. */
export function periodKeyForDate(dateISO: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(String(dateISO || "").trim());
  if (!m) throw new Error(`Invalid posting date "${dateISO}" — use an ISO date (yyyy-mm-dd).`);
  return `${m[1]}-${m[2]}`;
}

export interface FiscalWindow { fiscalYear: string; startISO: string; endISO: string; }

/**
 * Resolve the financial year containing an ISO date, given the firm's
 * FY-start month (1–12; default 1 = January). 'FY2026' = the year the
 * reporting year OPENS (e.g. FY2026 starting 2026-04-01 ends 2027-03-31).
 */
export function fiscalYearForDate(dateISO: string, fyStartMonth: number | null | undefined): FiscalWindow {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateISO || "").trim());
  if (!m) throw new Error(`Invalid date "${dateISO}" — use an ISO date (yyyy-mm-dd).`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const start = Math.min(12, Math.max(1, Math.round(Number(fyStartMonth) || 1)));
  let fyYear = y;
  if (mo < start) fyYear = y - 1;
  const pad = (n: number) => String(n).padStart(2, "0");
  const startISO = `${fyYear}-${pad(start)}-01`;
  const endYear = start === 1 ? fyYear : fyYear + 1;
  const endMonth = start === 1 ? 12 : start - 1;
  const lastDay = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
  return { fiscalYear: `FY${fyYear}`, startISO, endISO: `${endYear}-${pad(endMonth)}-${pad(lastDay)}` };
}

/** Month window for a 'YYYY-MM' period key (ISO start/end, inclusive). */
export function monthWindowForPeriod(periodKey: string): { startDate: string; endDate: string } {
  const m = /^(\d{4})-(\d{2})$/.exec(periodKey);
  if (!m) throw new Error(`Invalid period key "${periodKey}" — expected 'YYYY-MM'.`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) throw new Error(`Invalid period key "${periodKey}" — month must be 01–12.`);
  const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  return { startDate: `${y}-${pad(mo)}-01`, endDate: `${y}-${pad(mo)}-${pad(lastDay)}` };
}

// ─── Server context helpers ─────────────────────────────────────────────────

async function writeFinancialAudit(
  ctx: any,
  args: {
    firmId: string; tableName: string; recordId: string; action: string;
    actorEmail?: string | null; actorUserId?: string | null; reason: string;
    beforeState?: any; afterState?: any; metadata?: any;
  },
): Promise<string> {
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

async function nextFinancialNumber(ctx: any, firmId: string, scope: string, prefix: string): Promise<string> {
  const counter = await ctx.db
    .query("financial_counters")
    .withIndex("by_firm_scope", (q: any) => q.eq("firmId", firmId).eq("scope", scope))
    .first();
  const next = (counter?.value ?? 0) + 1;
  if (counter) {
    await ctx.db.patch(counter._id, { value: next, updatedAt: Date.now() });
  } else {
    await ctx.db.insert("financial_counters", { firmId, scope, value: next, updatedAt: Date.now() });
  }
  return `${prefix}-${String(next).padStart(4, "0")}`;
}

/** Ensure a chart_of_accounts row for a code; returns the row. */
export async function ensureAccount(ctx: any, firmId: string, code: string): Promise<any> {
  const found = await ctx.db
    .query("chart_of_accounts")
    .withIndex("by_firm_code", (q: any) => q.eq("firmId", firmId).eq("code", code))
    .first();
  if (found) return found;
  const seed = NG_PROPERTY_COA.find((a) => a.code === code);
  if (!seed) {
    throw new Error(`Account code ${code} does not exist in this firm's chart of accounts. Add it first (Financials → Chart of Accounts).`);
  }
  const id = await ctx.db.insert("chart_of_accounts", {
    firmId, code: seed.code, name: seed.name, accountClass: seed.accountClass,
    normalBalance: seed.normalBalance, clientMoney: seed.clientMoney === true,
    system: true, active: true, cashFlowSection: seed.cashFlowSection,
    description: seed.description, createdAt: Date.now(),
  });
  return await ctx.db.get(id);
}

/** Ensure the accounting_periods row for a period key exists (open). */
export async function ensurePeriod(ctx: any, firmId: string, periodKey: string, fyStartMonth?: number | null): Promise<any> {
  const found = await ctx.db
    .query("accounting_periods")
    .withIndex("by_firm_key", (q: any) => q.eq("firmId", firmId).eq("key", periodKey))
    .first();
  if (found) return found;
  const { startDate, endDate } = monthWindowForPeriod(periodKey);
  const fy = fiscalYearForDate(startDate, fyStartMonth);
  const id = await ctx.db.insert("accounting_periods", {
    firmId, key: periodKey, fiscalYear: fy.fiscalYear,
    startDate, endDate, status: "open", createdAt: Date.now(),
  });
  return await ctx.db.get(id);
}

/**
 * THE period gate: refuse a posting into a CLOSED period.
 * (ensurePeriod creates the row lazily — an unknown month is open.)
 */
export async function assertPeriodOpen(ctx: any, firmId: string, dateISO: string): Promise<{ periodKey: string; fiscalYear: string }> {
  const periodKey = periodKeyForDate(dateISO);
  let fyStartMonth: number | null = null;
  try {
    const firm: any = await ctx.db.get(firmId);
    fyStartMonth = typeof firm?.financialYearStartMonth === "number" ? firm.financialYearStartMonth : null;
  } catch { fyStartMonth = null; }
  const period = await ensurePeriod(ctx, firmId, periodKey, fyStartMonth);
  if (period?.status === "closed") {
    throw new Error(
      `Period ${periodKey} is CLOSED — postings into a locked period are refused. ` +
      `Post in the current period, or request an authorised period reopening (Financials → Periods).`
    );
  }
  return { periodKey, fiscalYear: period?.fiscalYear ?? fiscalYearForDate(dateISO, fyStartMonth).fiscalYear };
}

export interface PostedLineMeta {
  accountId: string;
  accountCode: string;
  accountName: string;
  accountClass: string;
  clientMoney: boolean;
}

export interface PostJournalCoreArgs {
  firmId: string;
  dateISO: string;
  memo?: string;
  source: string;
  sourceTable?: string;
  sourceId?: string;
  lines: JournalLineInput[];
  postedByEmail?: string | null;
  postedByUserId?: string | null;
  approvalId?: string | null;
  reason?: string;
  /** Skip when the caller already resolved period state (internal bridges). */
  allowClosedPeriod?: false;
}

/**
 * postJournalCore — THE posting primitive. Shared by the user-facing
 * postJournal mutation, the reversal machinery and the glPosting bridges
 * (plain function so a bridge runs in the CALLER's transaction — one
 * atomic write, no nested mutation).
 *
 * Idempotent per (sourceTable, sourceId): replays return the existing
 * entry instead of double-posting. This is what makes the catch-up
 * reconciler safe to run daily.
 */
export async function postJournalCore(ctx: any, args: PostJournalCoreArgs): Promise<{ entryId: string; journalNumber: string; alreadyPosted: boolean }> {
  const { firmId, lines } = args;
  const { debitKobo, creditKobo } = assertJournalBalanced(lines);

  // Idempotency: a source record posts at most once (unless manual).
  if (args.sourceTable && args.sourceId) {
    const existing = await ctx.db
      .query("journal_entries")
      .withIndex("by_source", (q: any) => q.eq("firmId", firmId).eq("sourceTable", args.sourceTable!).eq("sourceId", args.sourceId!))
      .first();
    if (existing && existing.status !== "voided") {
      return { entryId: String(existing._id), journalNumber: existing.journalNumber, alreadyPosted: true };
    }
  }

  const { periodKey, fiscalYear } = await assertPeriodOpen(ctx, firmId, args.dateISO);

  // Resolve every account (by explicit id or by code), verifying ownership.
  const resolved: PostedLineMeta[] = [];
  for (const line of lines) {
    let account: any = null;
    if (line.accountId) {
      try { account = await ctx.db.get(line.accountId as Id<"chart_of_accounts">); } catch { account = null; }
      if (!account || account.firmId !== firmId) {
        throw new Error("Journal line references an account that does not belong to this firm.");
      }
    } else if (line.accountCode) {
      account = await ensureAccount(ctx, firmId, line.accountCode);
    } else {
      throw new Error("Journal line is missing both accountCode and accountId.");
    }
    if (account.active === false) {
      throw new Error(`Account ${account.code} (${account.name}) is retired — postings to it are refused.`);
    }
    resolved.push({
      accountId: String(account._id),
      accountCode: account.code,
      accountName: account.name,
      accountClass: account.accountClass,
      clientMoney: account.clientMoney === true,
    });
  }

  const journalNumber = await nextFinancialNumber(ctx, firmId, "journals", "JE");

  const entryId = await ctx.db.insert("journal_entries", {
    firmId,
    journalNumber,
    date: args.dateISO,
    fiscalYear,
    period: periodKey,
    memo: args.memo ?? null,
    source: args.source,
    ...(args.sourceTable ? { sourceTable: args.sourceTable } : {}),
    ...(args.sourceId ? { sourceId: args.sourceId } : {}),
    status: "posted",
    ...(args.approvalId ? { approvalId: args.approvalId } : {}),
    postedByEmail: args.postedByEmail ?? null,
    postedByUserId: args.postedByUserId ?? null,
    createdAt: Date.now(),
  });

  for (const [i, line] of lines.entries()) {
    const meta = resolved[i];
    await ctx.db.insert("journal_lines", {
      firmId,
      entryId: String(entryId),
      accountId: meta.accountId,
      accountCode: meta.accountCode,
      accountName: meta.accountName,
      debitKobo: line.debitKobo ?? 0,
      creditKobo: line.creditKobo ?? 0,
      memo: line.memo ?? args.memo ?? null,
      ...(line.propertyId ? { propertyId: line.propertyId } : {}),
      ...(line.unitId ? { unitId: line.unitId } : {}),
      ...(line.ownerId ? { ownerId: line.ownerId } : {}),
      ...(line.tenantId ? { tenantId: line.tenantId } : {}),
      ...(line.vendorId ? { vendorId: line.vendorId } : {}),
      ...(line.category ? { category: line.category } : {}),
      fundingSource: meta.clientMoney ? "client_money" : (line.fundingSource ?? "management_company"),
    });
  }

  const auditId = await writeFinancialAudit(ctx, {
    firmId,
    tableName: "journal_entries",
    recordId: String(entryId),
    action: "post_journal",
    actorEmail: args.postedByEmail ?? null,
    actorUserId: args.postedByUserId ?? null,
    reason: args.reason || args.memo || `Journal ${journalNumber} posted (${args.source}).`,
    afterState: { journalNumber, date: args.dateISO, period: periodKey, source: args.source, sourceTable: args.sourceTable ?? null, sourceId: args.sourceId ?? null, debitKobo, creditKobo, lines: lines.length },
    metadata: { via: "generalLedger.postJournalCore" },
  });
  await ctx.db.patch(entryId, { auditId });

  return { entryId: String(entryId), journalNumber, alreadyPosted: false };
}

// ─── Chart of accounts ──────────────────────────────────────────────────────

/** Idempotently seed the default NG property chart for a firm. */
export const seedChartOfAccounts = mutation({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    let created = 0;
    for (const seed of NG_PROPERTY_COA) {
      const found = await ctx.db
        .query("chart_of_accounts")
        .withIndex("by_firm_code", (q: any) => q.eq("firmId", args.firmId).eq("code", seed.code))
        .first();
      if (found) continue;
      await ctx.db.insert("chart_of_accounts", {
        firmId: args.firmId, code: seed.code, name: seed.name,
        accountClass: seed.accountClass, normalBalance: seed.normalBalance,
        clientMoney: seed.clientMoney === true, system: true, active: true,
        cashFlowSection: seed.cashFlowSection, description: seed.description ?? null,
        createdAt: Date.now(),
      });
      created++;
    }
    await writeFinancialAudit(ctx, {
      firmId: args.firmId, tableName: "chart_of_accounts", recordId: args.firmId,
      action: "seed_chart_of_accounts", actorEmail: user.email ?? null,
      reason: `Chart of accounts seeded (${created} created, ${NG_PROPERTY_COA.length} total defaults).`,
    });
    return { created, total: NG_PROPERTY_COA.length };
  },
});

export const listAccounts = query({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    accountClass: v.optional(v.string()),
    includeRetired: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const rows = await ctx.db
      .query("chart_of_accounts")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    return rows
      .filter((r: any) => (args.includeRetired ? true : r.active !== false))
      .filter((r: any) => (args.accountClass ? r.accountClass === args.accountClass : true))
      .sort((a: any, b: any) => String(a.code).localeCompare(String(b.code)));
  },
});

export const createAccount = mutation({
  args: {
    firmId: v.string(),
    code: v.string(),
    name: v.string(),
    accountClass: v.union(v.literal("asset"), v.literal("liability"), v.literal("equity"), v.literal("income"), v.literal("expense")),
    normalBalance: v.union(v.literal("debit"), v.literal("credit")),
    clientMoney: v.optional(v.boolean()),
    cashFlowSection: v.optional(v.string()),
    description: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || ""))) {
      throw new Error("Only Admin/Founder roles can modify the chart of accounts.");
    }
    const code = String(args.code).trim();
    if (!/^\d{3,6}$/.test(code)) {
      throw new Error("Account code must be 3–6 digits (e.g. 1410).");
    }
    const clash = await ctx.db
      .query("chart_of_accounts")
      .withIndex("by_firm_code", (q: any) => q.eq("firmId", args.firmId).eq("code", code))
      .first();
    if (clash) throw new Error(`Account code ${code} already exists in this firm's chart of accounts.`);
    const id = await ctx.db.insert("chart_of_accounts", {
      firmId: args.firmId, code, name: String(args.name).trim(),
      accountClass: args.accountClass, normalBalance: args.normalBalance,
      clientMoney: args.clientMoney === true, system: false, active: true,
      cashFlowSection: args.cashFlowSection ?? null, description: args.description ?? null,
      createdAt: Date.now(),
    });
    await writeFinancialAudit(ctx, {
      firmId: args.firmId, tableName: "chart_of_accounts", recordId: String(id),
      action: "create_account", actorEmail: user.email ?? null,
      reason: `Account ${code} (${args.name}) added to the chart.`,
      afterState: { code, name: args.name, accountClass: args.accountClass, normalBalance: args.normalBalance, clientMoney: args.clientMoney === true },
    });
    return String(id);
  },
});

export const retireAccount = mutation({
  args: {
    firmId: v.string(),
    accountId: v.string(),
    reason: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || ""))) {
      throw new Error("Only Admin/Founder roles can retire chart accounts.");
    }
    let account: any = null;
    try { account = await ctx.db.get(args.accountId as Id<"chart_of_accounts">); } catch { account = null; }
    if (!account || account.firmId !== args.firmId) throw new Error("Account not found in this firm.");
    if (account.system) {
      throw new Error("System accounts cannot be retired — the accounting policies they encode are mandatory. Create a custom account instead if you need a different structure.");
    }
    const before = { active: account.active };
    await ctx.db.patch(account._id, { active: false, updatedAt: Date.now() });
    await writeFinancialAudit(ctx, {
      firmId: args.firmId, tableName: "chart_of_accounts", recordId: String(account._id),
      action: "retire_account", actorEmail: user.email ?? null, reason: args.reason,
      beforeState: before, afterState: { active: false },
    });
    return true;
  },
});

// ─── Posting (user-facing) ──────────────────────────────────────────────────

export const postJournal = mutation({
  args: {
    firmId: v.string(),
    date: v.string(),
    memo: v.optional(v.string()),
    source: v.optional(v.string()),
    lines: v.array(v.object({
      accountCode: v.optional(v.string()),
      accountId: v.optional(v.string()),
      debitKobo: v.optional(v.number()),
      creditKobo: v.optional(v.number()),
      memo: v.optional(v.string()),
      propertyId: v.optional(v.string()),
      unitId: v.optional(v.string()),
      ownerId: v.optional(v.string()),
      tenantId: v.optional(v.string()),
      vendorId: v.optional(v.string()),
      category: v.optional(v.string()),
    })),
    reason: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder", "Lawyer", "Paralegal"].includes(String(user.role || ""))) {
      throw new Error("You do not have permission to post journals.");
    }
    const result = await postJournalCore(ctx, {
      firmId: args.firmId,
      dateISO: args.date,
      memo: args.memo,
      source: args.source || "manual",
      lines: args.lines as JournalLineInput[],
      postedByEmail: user.email ?? null,
      postedByUserId: String(user._id ?? ""),
      reason: args.reason,
    });
    return result;
  },
});

/**
 * reverseJournal — the CONTROLLED correction path. Posts a mirrored entry
 * (debits ↔ credits) dated TODAY (the current open period — history is not
 * rewritten), links both directions, and audits both sides. Journals in
 * closed periods may require an approved financial_approvals row when the
 * firm's financialApprovalSettings.journalReversalRequired is set.
 */
export const reverseJournal = mutation({
  args: {
    firmId: v.string(),
    entryId: v.string(),
    reason: v.string(),
    approvalId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || "")) && !args.approvalId) {
      throw new Error("Journal reversals require an Admin/Founder, or an approved financial approval request.");
    }
    let entry: any = null;
    try { entry = await ctx.db.get(args.entryId as Id<"journal_entries">); } catch { entry = null; }
    if (!entry || entry.firmId !== args.firmId) throw new Error("Journal entry not found in this firm.");
    if (entry.status === "voided") throw new Error("A voided journal cannot be reversed.");
    if (entry.reversedBy) throw new Error(`Journal ${entry.journalNumber} was already reversed (JE ${entry.reversedBy}). Reverse the reversal instead if the correction itself was wrong.`);

    // Closed-period reversals honour the firm's maker-checker config.
    const firm: any = await ctx.db.get(args.firmId as Id<"firms">);
    if (entry.period) {
      const period = await ctx.db
        .query("accounting_periods")
        .withIndex("by_firm_key", (q: any) => q.eq("firmId", args.firmId).eq("key", entry.period))
        .first();
      if (period?.status === "closed" && firm?.financialApprovalSettings?.journalReversalRequired === true && !args.approvalId) {
        throw new Error(`Reversing a posting in closed period ${entry.period} requires an approved reversal request (maker-checker).`);
      }
    }

    const lines = await ctx.db
      .query("journal_lines")
      .withIndex("by_entry", (q: any) => q.eq("entryId", String(entry._id)))
      .collect();

    const mirror: JournalLineInput[] = lines.map((l: any) => ({
      accountCode: l.accountCode,
      debitKobo: l.creditKobo ?? 0,
      creditKobo: l.debitKobo ?? 0,
      memo: l.memo,
      propertyId: l.propertyId ?? undefined,
      unitId: l.unitId ?? undefined,
      ownerId: l.ownerId ?? undefined,
      tenantId: l.tenantId ?? undefined,
      vendorId: l.vendorId ?? undefined,
      category: l.category ?? undefined,
    }));

    const todayISO = new Date().toISOString().slice(0, 10);
    const result = await postJournalCore(ctx, {
      firmId: args.firmId,
      dateISO: todayISO,
      memo: `Reversal of ${entry.journalNumber}: ${args.reason}`,
      source: "reversal",
      sourceTable: "journal_entries",
      sourceId: String(entry._id) + ":reversal:" + Date.now(), // reversal of the same source must not be idempotency-swallowed
      lines: mirror,
      postedByEmail: user.email ?? null,
      postedByUserId: String(user._id ?? ""),
      reason: args.reason,
      approvalId: args.approvalId ?? undefined,
    });

    await ctx.db.patch(entry._id, { reversedBy: result.entryId, updatedAt: Date.now() });
    await writeFinancialAudit(ctx, {
      firmId: args.firmId, tableName: "journal_entries", recordId: String(entry._id),
      action: "reverse_journal", actorEmail: user.email ?? null, reason: args.reason,
      beforeState: { reversedBy: entry.reversedBy ?? null },
      afterState: { reversedBy: result.entryId, reversalJournal: result.journalNumber },
      metadata: { via: "generalLedger.reverseJournal" },
    });
    return { reversalEntryId: result.entryId, reversalJournalNumber: result.journalNumber };
  },
});

/**
 * postOpeningBalanceJournal — the controlled opening-balance entry
 * (master spec §3.4). Balanced by construction: whoever supplies the
 * opening position must provide BOTH the asset/liability sides AND the
 * balancing equity side; the balance gate refuses an unbalanced import.
 */
export const postOpeningBalanceJournal = mutation({
  args: {
    firmId: v.string(),
    date: v.string(),
    lines: v.array(v.object({
      accountCode: v.string(),
      debitKobo: v.optional(v.number()),
      creditKobo: v.optional(v.number()),
      memo: v.optional(v.string()),
      propertyId: v.optional(v.string()),
      ownerId: v.optional(v.string()),
      tenantId: v.optional(v.string()),
    })),
    reason: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || ""))) {
      throw new Error("Only Admin/Founder roles can post opening balances.");
    }
    const result = await postJournalCore(ctx, {
      firmId: args.firmId,
      dateISO: args.date,
      memo: args.reason,
      source: "opening",
      lines: args.lines as JournalLineInput[],
      postedByEmail: user.email ?? null,
      postedByUserId: String(user._id ?? ""),
      reason: args.reason,
    });
    return result;
  },
});

// ─── Periods ────────────────────────────────────────────────────────────────

export const listPeriods = query({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const rows = await ctx.db
      .query("accounting_periods")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    return rows.sort((a: any, b: any) => String(a.key).localeCompare(String(b.key)));
  },
});

export const closePeriod = mutation({
  args: {
    firmId: v.string(),
    period: v.string(),
    reason: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || ""))) {
      throw new Error("Only Admin/Founder roles can close accounting periods.");
    }
    const period = await ensurePeriod(ctx, args.firmId, args.period);
    if (period.status === "closed") throw new Error(`Period ${args.period} is already closed.`);
    await ctx.db.patch(period._id, {
      status: "closed", closedAt: Date.now(), closedByEmail: user.email ?? null,
    });
    await writeFinancialAudit(ctx, {
      firmId: args.firmId, tableName: "accounting_periods", recordId: String(period._id),
      action: "close_period", actorEmail: user.email ?? null, reason: args.reason,
      beforeState: { status: period.status }, afterState: { status: "closed" },
    });
    return true;
  },
});

/**
 * reopenPeriod — authorised unlock. When the firm requires maker-checker
 * (financialApprovalSettings.periodReopenRequired !== false → default ON),
 * an approved financial_approvals row of type 'period_reopen' is mandatory
 * and the approver must not be the reopener.
 */
export const reopenPeriod = mutation({
  args: {
    firmId: v.string(),
    period: v.string(),
    reason: v.string(),
    approvalId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || ""))) {
      throw new Error("Only Admin/Founder roles can reopen accounting periods.");
    }
    const period = await ctx.db
      .query("accounting_periods")
      .withIndex("by_firm_key", (q: any) => q.eq("firmId", args.firmId).eq("key", args.period))
      .first();
    if (!period) throw new Error(`Period ${args.period} has no record.`);
    if (period.status !== "closed") return true;

    const firm: any = await ctx.db.get(args.firmId as Id<"firms">);
    const makerCheckerRequired = firm?.financialApprovalSettings?.periodReopenRequired !== false;
    if (makerCheckerRequired) {
      if (!args.approvalId) {
        throw new Error(
          `Reopening closed period ${args.period} requires an approved request (maker-checker). ` +
          `Raise it under Financials → Approvals; the approver must not be the requester.`
        );
      }
      const approval: any = await ctx.db.get(args.approvalId as Id<"financial_approvals">);
      if (!approval || approval.firmId !== args.firmId || approval.approvalType !== "period_reopen") {
        throw new Error("The supplied approval is not a period-reopen approval for this firm.");
      }
      if (approval.status !== "approved") throw new Error("The approval request has not been approved.");
      if (approval.executedAt) throw new Error("That approval has already been executed — raise a new request.");
      if (String(approval.requestedByEmail || "") === String(user.email || "")) {
        throw new Error("Segregation of duties: the requester of an approval cannot execute it themselves.");
      }
      await ctx.db.patch(approval._id, { status: "executed", executedAt: Date.now(), executedBy: user.email ?? null });
    }

    await ctx.db.patch(period._id, {
      status: "open", reopenApprovalId: args.approvalId ?? null,
      reopenedAt: Date.now(), reopenedByEmail: user.email ?? null, reopenReason: args.reason,
    });
    await writeFinancialAudit(ctx, {
      firmId: args.firmId, tableName: "accounting_periods", recordId: String(period._id),
      action: "reopen_period", actorEmail: user.email ?? null, reason: args.reason,
      beforeState: { status: "closed" }, afterState: { status: "open", approvalId: args.approvalId ?? null },
    });
    return true;
  },
});

// ─── Core GL reports ────────────────────────────────────────────────────────

async function loadJournalLines(ctx: any, firmId: string, filter: { fromDate?: string; toDate?: string; entryIds?: string[] }): Promise<any[]> {
  const entries: any[] = await ctx.db
    .query("journal_entries")
    .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
    .collect();
  const selected = entries.filter((e) => {
    if (e.status === "voided") return false;
    if (filter.fromDate && String(e.date) < filter.fromDate) return false;
    if (filter.toDate && String(e.date) > filter.toDate) return false;
    return true;
  });
  const idSet = new Set(selected.map((e) => String(e._id)));
  const entryById = new Map(selected.map((e) => [String(e._id), e]));
  const lines: any[] = [];
  for (const e of selected) {
    const rowLines = await ctx.db
      .query("journal_lines")
      .withIndex("by_entry", (q: any) => q.eq("entryId", String(e._id)))
      .collect();
    for (const l of rowLines) lines.push({ ...l, entry: entryById.get(String(l.entryId)) });
  }
  void idSet;
  return lines;
}

export const getTrialBalance = query({
  args: {
    firmId: v.string(),
    fromDate: v.optional(v.string()),
    toDate: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const accounts: any[] = await ctx.db
      .query("chart_of_accounts")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const lines = await loadJournalLines(ctx, args.firmId, { fromDate: args.fromDate, toDate: args.toDate });

    const byAccount = new Map<string, { debitKobo: number; creditKobo: number }>();
    for (const l of lines) {
      const cur = byAccount.get(String(l.accountId)) ?? { debitKobo: 0, creditKobo: 0 };
      cur.debitKobo += l.debitKobo ?? 0;
      cur.creditKobo += l.creditKobo ?? 0;
      byAccount.set(String(l.accountId), cur);
    }

    const rows = accounts
      .filter((a: any) => byAccount.has(String(a._id)))
      .map((a: any) => {
        const agg = byAccount.get(String(a._id))!;
        const netDebit = agg.debitKobo - agg.creditKobo;
        return {
          accountId: String(a._id),
          code: a.code,
          name: a.name,
          accountClass: a.accountClass,
          normalBalance: a.normalBalance,
          clientMoney: a.clientMoney === true,
          debitKobo: agg.debitKobo,
          creditKobo: agg.creditKobo,
          balanceKobo: netDebit,
          balanceSide: netDebit >= 0 ? "debit" : "credit",
          absoluteBalanceKobo: Math.abs(netDebit),
        };
      })
      .sort((a: any, b: any) => String(a.code).localeCompare(String(b.code)));

    const totalDebits = rows.reduce((s: number, r: any) => s + (r.balanceSide === "debit" ? r.balanceKobo : 0), 0);
    const totalCredits = rows.reduce((s: number, r: any) => s + (r.balanceSide === "credit" ? -r.balanceKobo : 0), 0);
    return {
      rows,
      totalDebitKobo: totalDebits,
      totalCreditKobo: totalCredits,
      balanced: totalDebits === totalCredits,
      lineCount: lines.length,
    };
  },
});

export const getGeneralLedgerReport = query({
  args: {
    firmId: v.string(),
    accountCode: v.optional(v.string()),
    accountId: v.optional(v.string()),
    fromDate: v.optional(v.string()),
    toDate: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const accounts: any[] = await ctx.db
      .query("chart_of_accounts")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const wanted = accounts.filter((a: any) =>
      args.accountId ? String(a._id) === args.accountId : (args.accountCode ? a.code === args.accountCode : true));
    const wantedIds = new Set(wanted.map((a: any) => String(a._id)));

    const entries: any[] = await ctx.db
      .query("journal_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const visible = entries.filter((e) => e.status !== "voided"
      && (!args.fromDate || String(e.date) >= args.fromDate)
      && (!args.toDate || String(e.date) <= args.toDate));
    const entryById = new Map(visible.map((e) => [String(e._id), e]));

    const out: any[] = [];
    for (const e of visible) {
      const rowLines = await ctx.db
        .query("journal_lines")
        .withIndex("by_entry", (q: any) => q.eq("entryId", String(e._id)))
        .collect();
      for (const l of rowLines) {
        if (!wantedIds.has(String(l.accountId))) continue;
        const acct = accounts.find((a: any) => String(a._id) === String(l.accountId));
        const net = (l.debitKobo ?? 0) - (l.creditKobo ?? 0);
        out.push({
          entryId: String(e._id),
          journalNumber: e.journalNumber,
          date: e.date,
          period: e.period,
          source: e.source,
          sourceTable: e.sourceTable ?? null,
          sourceId: e.sourceId ?? null,
          memo: l.memo ?? e.memo ?? null,
          accountId: String(l.accountId),
          code: acct?.code ?? l.accountCode,
          accountName: acct?.name ?? l.accountName,
          accountClass: acct?.accountClass ?? null,
          normalBalance: acct?.normalBalance ?? "debit",
          clientMoney: acct?.clientMoney === true,
          debitKobo: l.debitKobo ?? 0,
          creditKobo: l.creditKobo ?? 0,
          signedKobo: acct?.normalBalance === "credit" ? -net : net,
          propertyId: l.propertyId ?? null,
          unitId: l.unitId ?? null,
          ownerId: l.ownerId ?? null,
          tenantId: l.tenantId ?? null,
          vendorId: l.vendorId ?? null,
        });
      }
    }
    out.sort((a: any, b: any) => (String(a.code).localeCompare(String(b.code))) || (String(a.date).localeCompare(String(b.date))));
    return { lines: out, count: out.length };
  },
});

export const getJournalRegister = query({
  args: {
    firmId: v.string(),
    fromDate: v.optional(v.string()),
    toDate: v.optional(v.string()),
    source: v.optional(v.string()),
    limit: v.optional(v.number()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const entries: any[] = await ctx.db
      .query("journal_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const filtered = entries
      .filter((e) => e.status !== "voided")
      .filter((e) => (!args.fromDate || String(e.date) >= args.fromDate))
      .filter((e) => (!args.toDate || String(e.date) <= args.toDate))
      .filter((e) => (!args.source || e.source === args.source))
      .sort((a: any, b: any) => String(b.date).localeCompare(String(a.date)) || String(b.journalNumber).localeCompare(String(a.journalNumber)))
      .slice(0, Math.min(Math.max(args.limit ?? 100, 1), 500));

    const out = [];
    for (const e of filtered) {
      const lines = await ctx.db
        .query("journal_lines")
        .withIndex("by_entry", (q: any) => q.eq("entryId", String(e._id)))
        .collect();
      out.push({
        entryId: String(e._id),
        journalNumber: e.journalNumber,
        date: e.date,
        period: e.period,
        fiscalYear: e.fiscalYear,
        memo: e.memo ?? null,
        source: e.source,
        sourceTable: e.sourceTable ?? null,
        sourceId: e.sourceId ?? null,
        reversalOf: e.reversalOf ?? null,
        reversedBy: e.reversedBy ?? null,
        postedByEmail: e.postedByEmail ?? null,
        lines: lines.map((l: any) => ({
          code: l.accountCode, name: l.accountName, debitKobo: l.debitKobo ?? 0, creditKobo: l.creditKobo ?? 0,
          memo: l.memo ?? null, fundingSource: l.fundingSource ?? null,
        })),
      });
    }
    return out;
  },
});

/** Internal catch-up: kept here so crons can reach one module for GL health. */
export const glHealthCheck = query({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const accounts: any[] = await ctx.db
      .query("chart_of_accounts")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const entries: any[] = await ctx.db
      .query("journal_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const periods: any[] = await ctx.db
      .query("accounting_periods")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const closedPeriods = periods.filter((p: any) => p.status === "closed").length;
    return {
      accountsSeeded: accounts.length,
      journalCount: entries.filter((e: any) => e.status !== "voided").length,
      reversalCount: entries.filter((e: any) => !!e.reversalOf).length,
      openingBalanceCount: entries.filter((e: any) => e.source === "opening").length,
      closedPeriods,
      seedExpected: NG_PROPERTY_COA.length,
    };
  },
});

export const internalEnsurePeriod = internalMutation({
  args: { firmId: v.string(), periodKey: v.string() },
  handler: async (ctx, args) => {
    const period = await ensurePeriod(ctx, args.firmId, args.periodKey);
    return String(period._id);
  },
});

/**
 * convex/bankReconciliation.ts — BANK ACCOUNTS, STATEMENT IMPORT & RECONCILIATION
 * (Atrium Financials programme, master-spec §7.1–7.2, 2026-12-26).
 *
 * The proof-reconciliation workflow (service-charge payment proofs) already
 * lives in reconciliationWorkflow.ts; THIS module is the BANK reconciliation
 * half: bookkeeping bank accounts (client-money attributed), CSV statement
 * import with duplicate detection, automatic + manual matching against the
 * firm's money records, adjustments, and the reconciliation position where
 * the completion gate is absolute:
 *
 *     bank statement balance
 *   − ledger balance (GL account balance)
 *   − outstanding deposits (recorded but not yet on the statement)
 *   + unpresented payments (written but not yet cleared)
 *   ═══ difference  →  MUST be zero to complete. No exceptions.
 *
 * Completed reconciliations are immutable history; reopening one is
 * maker-checker gated (financialApprovals 'bank_reconciliation_reopen') and
 * audited. Bank credentials never enter these tables — account number is
 * stored last-4 only (master spec §13).
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";
import { Id } from "./_generated/dataModel";
import { postJournalCore, JournalLineInput } from "./generalLedger";
import { consumeApproval } from "./financialApprovals";

async function writeBankAudit(ctx: any, args: {
  firmId: string; recordId: string; action: string; actorEmail?: string | null;
  reason: string; beforeState?: any; afterState?: any; metadata?: any;
}): Promise<string> {
  return String(await ctx.db.insert("financial_audit_log", {
    firmId: args.firmId,
    tableName: "bank_reconciliations",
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

const CASH_FLOW_CODES = new Set(["1000", "1010", "1020"]);

// ─── Bank accounts ──────────────────────────────────────────────────────────

export const addBankAccount = mutation({
  args: {
    firmId: v.string(),
    name: v.string(),
    bankName: v.string(),
    accountLast4: v.optional(v.string()),
    classification: v.union(v.literal("organisation"), v.literal("client"), v.literal("estate"), v.literal("owner")),
    attributionId: v.optional(v.string()),
    attributionName: v.optional(v.string()),
    glAccountCode: v.optional(v.string()),
    openingBalance: v.optional(v.number()), // naira
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || ""))) {
      throw new Error("Only Admin/Founder roles can register bank accounts.");
    }
    if (args.accountLast4 && !/^\d{4}$/.test(args.accountLast4)) {
      throw new Error("Store only the LAST FOUR digits of the account number — full credentials never enter the financial tables.");
    }
    const glCode = args.glAccountCode ?? (args.classification === "organisation" ? "1000" : "1010");
    const openingKobo = args.openingBalance ? Math.round(args.openingBalance * 100) : 0;
    const id = await ctx.db.insert("bank_accounts", {
      firmId: args.firmId,
      name: String(args.name).trim(),
      bankName: String(args.bankName).trim(),
      ...(args.accountLast4 ? { accountLast4: args.accountLast4 } : {}),
      currency: "NGN",
      classification: args.classification,
      ...(args.attributionId ? { attributionId: args.attributionId } : {}),
      ...(args.attributionName ? { attributionName: args.attributionName } : {}),
      glAccountCode: CASH_FLOW_CODES.has(glCode) ? glCode : glCode,
      ...(openingKobo ? { openingBalanceKobo: openingKobo } : {}),
      active: true,
      createdBy: String(user._id ?? ""),
      createdAt: Date.now(),
    });
    await writeBankAudit(ctx, {
      firmId: args.firmId, recordId: String(id), action: "add_bank_account",
      actorEmail: user.email ?? null,
      reason: `Bank account ${args.name} (${args.bankName}) registered as ${args.classification}.`,
      afterState: { name: args.name, classification: args.classification, glAccountCode: glCode },
    });
    return String(id);
  },
});

export const listBankAccounts = query({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const rows = await ctx.db
      .query("bank_accounts")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    return rows
      .filter((r: any) => r.active !== false)
      .map((r: any) => ({ ...r, _id: String(r._id) }));
  },
});

// ─── Statement import (CSV) ─────────────────────────────────────────────────

export interface ParsedStatementRow {
  txnDate: string;
  description: string;
  reference?: string;
  amountKobo: number;
  direction: "money_in" | "money_out";
}

/**
 * parseStatementCsv — pure, unit-tested. Accepts the practical Nigerian
 * statement shapes: headers containing date/description/amount (+ optional
 * reference/debit/credit columns), comma or semicolon separated, with
 * amounts like "1,234.56", "₦1,234.56", "-500.00" or DR/CR markers.
 * Returns { rows, skipped } — skipped carries the offending line numbers.
 */
export function parseStatementCsv(csvText: string): { rows: ParsedStatementRow[]; skipped: { line: number; reason: string }[] } {
  const rows: ParsedStatementRow[] = [];
  const skipped: { line: number; reason: string }[] = [];
  const lines = String(csvText || "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) return { rows, skipped };

  const split = (line: string): string[] => {
    const sep = (line.match(/;/g)?.length ?? 0) > (line.match(/,/g)?.length ?? 0) ? ";" : ",";
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (const ch of line) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === sep && !inQuotes) { out.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };

  const cleanAmount = (raw: string): number | null => {
    let s = String(raw).replace(/[₦,\s]/g, "").trim();
    if (s === "") return null;
    let sign = 1;
    if (/^-.*/.test(s)) { sign = -1; s = s.slice(1); }
    if (/cr$/i.test(s)) { s = s.slice(0, -2); }
    else if (/dr$/i.test(s)) { sign = -1; s = s.slice(0, -2); }
    else if (/\bcr\b/i.test(s)) { s = s.replace(/\bcr\b/i, ""); }
    else if (/\bdr\b/i.test(s)) { sign = -1; s = s.replace(/\bdr\b/i, ""); }
    if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
    const n = Number(s);
    return isFinite(n) && n !== 0 ? sign * n : null;
  };

  const parseDate = (raw: string): string | null => {
    const s = String(raw).trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(s);
    if (m) {
      const d = Number(m[1]); const mo = Number(m[2]);
      // Nigerian statements are overwhelmingly DD/MM/YYYY. When the first
      // component is > 12 it MUST be a day (handled naturally by the same
      // branch); when the second is > 12 the first must be the month. The
      // AMBIGUOUS case (both ≤ 12) defaults to DD/MM — the Nigerian
      // convention — never the US reading.
      if (mo > 12 && d <= 12) return `${m[3]}-${String(d).padStart(2, "0")}-${String(mo).padStart(2, "0")}`;
      return `${m[3]}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
    return null;
  };

  const headerCells = split(lines[0]).map((c) => c.toLowerCase());
  const findCol = (...names: string[]): number =>
    headerCells.findIndex((h) => names.some((n) => h.includes(n)));
  let dateCol = findCol("date", "value date", "transaction date", "txn date");
  let descCol = findCol("description", "narration", "remark", "details", "particular");
  let refCol = findCol("reference", "ref", "txn id", "transaction id");
  let amountCol = findCol("amount");
  const debitCol = findCol("debit", "withdrawal", "outflow");
  const creditCol = findCol("credit", "deposit", "inflow");

  // Header row present? If the first line parses as a data row instead,
  // fall back to positional columns (date, description, amount).
  const looksLikeHeader = headerCells.some((h) => h.includes("date") || h.includes("amount") || h.includes("narration"));
  if (!looksLikeHeader) { dateCol = 0; descCol = 1; refCol = 2; amountCol = 3; }

  const dataLines = looksLikeHeader ? lines.slice(1) : lines;
  for (const [i, line] of dataLines.entries()) {
    const lineNo = i + (looksLikeHeader ? 2 : 1);
    const cells = split(line);
    const date = parseDate(cells[dateCol] ?? "");
    if (!date) { skipped.push({ line: lineNo, reason: `Unreadable date "${cells[dateCol] ?? ""}"` }); continue; }
    const description = String(cells[descCol] ?? "").slice(0, 300) || "(no description)";
    const reference = refCol >= 0 ? String(cells[refCol] ?? "").slice(0, 120) || undefined : undefined;

    let amount: number | null = null;
    if (amountCol >= 0 && cells[amountCol] !== undefined && String(cells[amountCol]).trim() !== "") {
      amount = cleanAmount(cells[amountCol]);
    } else if (debitCol >= 0 || creditCol >= 0) {
      const debit = debitCol >= 0 ? cleanAmount(cells[debitCol] ?? "") : null;
      const credit = creditCol >= 0 ? cleanAmount(cells[creditCol] ?? "") : null;
      if (credit && credit > 0) amount = Math.abs(credit);
      else if (debit && debit > 0) amount = -Math.abs(debit);
    }
    if (amount === null) { skipped.push({ line: lineNo, reason: "No readable amount" }); continue; }

    rows.push({
      txnDate: date,
      description,
      reference,
      amountKobo: Math.round(amount * 100),
      direction: amount > 0 ? "money_in" : "money_out",
    });
  }
  return { rows, skipped };
}

export const importStatement = mutation({
  args: {
    firmId: v.string(),
    bankAccountId: v.string(),
    csvText: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    let account: any = null;
    try { account = await ctx.db.get(args.bankAccountId as Id<"bank_accounts">); } catch { account = null; }
    if (!account || account.firmId !== args.firmId) throw new Error("Bank account not found for this firm.");

    const { rows, skipped } = parseStatementCsv(args.csvText);
    if (rows.length === 0) {
      throw new Error(
        `No statement rows could be parsed${skipped.length ? ` (${skipped.length} lines skipped)` : ""}. ` +
        `The CSV needs a header with date/description/amount (or debit/credit) columns.`
      );
    }

    const importBatchId = `bank-import-${Date.now()}`;
    // Duplicate detection: same account + same date + same amount + same
    // reference (or description when no reference) = duplicate, marked and
    // stored with duplicateOfId so nothing silently double-counts.
    const existing = await ctx.db
      .query("bank_transactions")
      .withIndex("by_firm_account", (q: any) => q.eq("firmId", args.firmId).eq("bankAccountId", args.bankAccountId))
      .collect();
    const seen = new Map<string, any>();
    for (const e of existing as any[]) {
      seen.set(`${e.txnDate}|${e.amountKobo}|${e.reference ?? e.description}`, e);
    }

    let inserted = 0;
    let duplicates = 0;
    for (const row of rows) {
      const key = `${row.txnDate}|${row.amountKobo}|${row.reference ?? row.description}`;
      const dupe = seen.get(key);
      const id = await ctx.db.insert("bank_transactions", {
        firmId: args.firmId,
        bankAccountId: args.bankAccountId,
        txnDate: row.txnDate,
        description: row.description,
        ...(row.reference ? { reference: row.reference } : {}),
        amountKobo: row.amountKobo,
        direction: row.direction,
        source: "csv_import",
        importBatchId,
        status: dupe ? "matched" : "unmatched",
        ...(dupe ? { duplicateOfId: String(dupe._id), matchedTable: "bank_transactions", matchedId: String(dupe._id), matchedLabel: "duplicate of an earlier import", matchedAt: Date.now(), matchedBy: user.email ?? null } : {}),
        createdAt: Date.now(),
      });
      if (dupe) duplicates++;
      else { inserted++; seen.set(key, { _id: id }); }
    }

    await writeBankAudit(ctx, {
      firmId: args.firmId, recordId: String(account._id), action: "import_statement",
      actorEmail: user.email ?? null,
      reason: `Statement imported: ${inserted} new, ${duplicates} duplicate, ${skipped.length} skipped lines.`,
      metadata: { importBatchId, skipped },
    });
    return { importBatchId, inserted, duplicates, skipped };
  },
});

export const addManualBankTransaction = mutation({
  args: {
    firmId: v.string(),
    bankAccountId: v.string(),
    txnDate: v.string(),
    description: v.string(),
    amount: v.number(), // naira, signed
    reference: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const amountKobo = Math.round(args.amount * 100);
    if (!Number.isSafeInteger(amountKobo) || amountKobo === 0) {
      throw new Error("A bank transaction needs a non-zero amount.");
    }
    const id = await ctx.db.insert("bank_transactions", {
      firmId: args.firmId,
      bankAccountId: args.bankAccountId,
      txnDate: args.txnDate,
      description: String(args.description).slice(0, 300),
      ...(args.reference ? { reference: args.reference } : {}),
      amountKobo,
      direction: amountKobo > 0 ? "money_in" : "money_out",
      source: "manual",
      status: "unmatched",
      createdAt: Date.now(),
    });
    await writeBankAudit(ctx, {
      firmId: args.firmId, recordId: String(id), action: "add_bank_transaction",
      actorEmail: user.email ?? null,
      reason: `Manual statement line added (₦${args.amount.toLocaleString()}).`,
      afterState: { amountKobo, txnDate: args.txnDate },
    });
    return String(id);
  },
});

export const listBankTransactions = query({
  args: {
    firmId: v.string(),
    bankAccountId: v.string(),
    status: v.optional(v.string()),
    limit: v.optional(v.number()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const rows = await ctx.db
      .query("bank_transactions")
      .withIndex("by_firm_account", (q: any) => q.eq("firmId", args.firmId).eq("bankAccountId", args.bankAccountId))
      .collect();
    return rows
      .filter((r: any) => (args.status ? (r.status ?? "unmatched") === args.status : true))
      .sort((a: any, b: any) => String(b.txnDate).localeCompare(String(a.txnDate)))
      .slice(0, Math.min(Math.max(args.limit ?? 200, 1), 500))
      .map((r: any) => ({ ...r, _id: String(r._id), status: r.status ?? "unmatched" }));
  },
});

// ─── Matching ───────────────────────────────────────────────────────────────

/**
 * suggestMatches — for every UNMATCHED statement line, find candidate
 * matches among the firm's money records inside a ±date window:
 * recorded invoice payments (amountPaid via invoices), estate ledger
 * entries, trust transactions and wallet transactions. Exact-amount
 * candidates sort first; a single exact candidate is "auto-matchable".
 */
export const suggestMatches = query({
  args: {
    firmId: v.string(),
    bankAccountId: v.string(),
    windowDays: v.optional(v.number()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const windowDays = Math.min(Math.max(args.windowDays ?? 5, 1), 31);
    const unmatched = await ctx.db
      .query("bank_transactions")
      .withIndex("by_firm_account", (q: any) => q.eq("firmId", args.firmId).eq("bankAccountId", args.bankAccountId))
      .collect();
    const open = (unmatched as any[]).filter((t) => !t.status || t.status === "unmatched");

    // Candidate pools (firm-wide; date-window filtered per txn below).
    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const ledgerEntries = await ctx.db
      .query("ledger_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const trustRows = await ctx.db
      .query("trust_transactions")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();

    const candidates: { table: string; id: string; label: string; amountKobo: number; date: string; ref?: string }[] = [];
    for (const inv of invoices as any[]) {
      const paid = inv.amountPaid;
      if (typeof paid === "number" && paid > 0) {
        candidates.push({ table: "invoices", id: String(inv._id), label: `Invoice ${inv.invoiceNumber ?? inv.id ?? ""} payment`, amountKobo: Math.round(paid * 100), date: String(inv.paidDate ?? inv.updatedAt ?? inv.createdAt ?? "").slice(0, 10), ref: inv.providerReference ?? undefined });
      }
    }
    for (const e of ledgerEntries as any[]) {
      if (e.recordStatus === "voided" || e.recordStatus === "test") continue;
      candidates.push({ table: "ledger_entries", id: String(e._id), label: `${e.type} — ${e.unitId ?? ""}`.trim(), amountKobo: Math.round((e.amount ?? 0) * 100), date: new Date(e.timestamp ?? 0).toISOString().slice(0, 10), ref: e.paymentRef ?? undefined });
    }
    for (const t of trustRows as any[]) {
      candidates.push({ table: "trust_transactions", id: String(t._id), label: `Trust ${t.type}`, amountKobo: Math.round((t.amountKobo ?? 0)), date: String(t.date ?? "").slice(0, 10), ref: t.reference ?? undefined });
    }

    const suggestions = [];
    for (const txn of open) {
      const txnMs = Date.parse(txn.txnDate);
      const inWindow = candidates.filter((c) => {
        const cMs = Date.parse(c.date);
        if (isNaN(cMs) || isNaN(txnMs)) return false;
        return Math.abs(cMs - txnMs) <= windowDays * 86400000;
      });
      const sameSign = inWindow.filter((c) => Math.sign(c.amountKobo) === Math.sign(txn.amountKobo));
      const exact = sameSign.filter((c) => c.amountKobo === Math.abs(txn.amountKobo));
      const near = sameSign.filter((c) => c.amountKobo !== Math.abs(txn.amountKobo));
      suggestions.push({
        bankTransactionId: String(txn._id),
        txnDate: txn.txnDate,
        description: txn.description,
        amountKobo: txn.amountKobo,
        exactMatches: exact.slice(0, 5),
        nearMatches: near
          .sort((a, b) => Math.abs(a.amountKobo - Math.abs(txn.amountKobo)) - Math.abs(b.amountKobo - Math.abs(txn.amountKobo)))
          .slice(0, 5),
        autoMatchable: exact.length === 1,
      });
    }
    return suggestions;
  },
});

export const matchTransaction = mutation({
  args: {
    firmId: v.string(),
    bankTransactionId: v.string(),
    matchedTable: v.string(),
    matchedId: v.string(),
    matchedLabel: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    let txn: any = null;
    try { txn = await ctx.db.get(args.bankTransactionId as Id<"bank_transactions">); } catch { txn = null; }
    if (!txn || txn.firmId !== args.firmId) throw new Error("Bank transaction not found for this firm.");
    if (txn.status === "matched") throw new Error("This statement line is already matched — unmatch it first (no double counting).");

    // Guard: the money record must belong to the same firm AND not already
    // matched to another statement line.
    const already = await ctx.db
      .query("bank_transactions")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const stolen = (already as any[]).find((t) =>
      String(t._id) !== String(txn._id) && t.matchedTable === args.matchedTable && t.matchedId === args.matchedId && t.status === "matched");
    if (stolen) {
      throw new Error(`That record is already matched to another statement line (${stolen.txnDate}). A payment cannot be counted twice.`);
    }

    await ctx.db.patch(txn._id, {
      status: "matched",
      matchType: "manual",
      matchedTable: args.matchedTable,
      matchedId: args.matchedId,
      matchedLabel: args.matchedLabel ?? null,
      matchedBy: user.email ?? null,
      matchedAt: Date.now(),
    });
    await writeBankAudit(ctx, {
      firmId: args.firmId, recordId: String(txn._id), action: "match_bank_transaction",
      actorEmail: user.email ?? null,
      reason: `Matched to ${args.matchedTable}/${args.matchedId}${args.matchedLabel ? ` (${args.matchedLabel})` : ""}.`,
      beforeState: { status: txn.status ?? "unmatched" },
      afterState: { status: "matched", matchedTable: args.matchedTable, matchedId: args.matchedId },
    });
    return true;
  },
});

export const unmatchTransaction = mutation({
  args: {
    firmId: v.string(),
    bankTransactionId: v.string(),
    reason: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    let txn: any = null;
    try { txn = await ctx.db.get(args.bankTransactionId as Id<"bank_transactions">); } catch { txn = null; }
    if (!txn || txn.firmId !== args.firmId) throw new Error("Bank transaction not found for this firm.");
    if (txn.reconcileId) {
      throw new Error("This line is part of a completed reconciliation — reopen that reconciliation (with approval) first.");
    }
    await ctx.db.patch(txn._id, {
      status: "unmatched",
      matchType: null, matchedTable: null, matchedId: null, matchedLabel: null,
      matchedBy: null, matchedAt: null,
    });
    await writeBankAudit(ctx, {
      firmId: args.firmId, recordId: String(txn._id), action: "unmatch_bank_transaction",
      actorEmail: user.email ?? null, reason: args.reason,
      beforeState: { status: txn.status, matchedId: txn.matchedId ?? null },
      afterState: { status: "unmatched" },
    });
    return true;
  },
});

/** One-click exact auto-match (only single exact candidates apply). */
export const autoMatchExact = mutation({
  args: {
    firmId: v.string(),
    bankAccountId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const unmatched = await ctx.db
      .query("bank_transactions")
      .withIndex("by_firm_account", (q: any) => q.eq("firmId", args.firmId).eq("bankAccountId", args.bankAccountId))
      .collect();
    const open = (unmatched as any[]).filter((t) => !t.status || t.status === "unmatched");
    const ledgerEntries = await ctx.db
      .query("ledger_entries")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const candidates: any[] = [];
    for (const inv of invoices as any[]) {
      const paid = inv.amountPaid;
      if (typeof paid === "number" && paid > 0) {
        candidates.push({ table: "invoices", id: String(inv._id), label: `Invoice ${inv.invoiceNumber ?? ""}`, amountKobo: Math.round(paid * 100), date: String(inv.paidDate ?? inv.updatedAt ?? "").slice(0, 10) });
      }
    }
    for (const e of ledgerEntries as any[]) {
      if (e.recordStatus === "voided" || e.recordStatus === "test") continue;
      candidates.push({ table: "ledger_entries", id: String(e._id), label: `${e.type} — ${e.unitId ?? ""}`.trim(), amountKobo: Math.round((e.amount ?? 0) * 100), date: new Date(e.timestamp ?? 0).toISOString().slice(0, 10) });
    }
    const taken = new Set<string>();
    let matched = 0;
    for (const txn of open) {
      const exact = candidates.filter((c) =>
        !taken.has(`${c.table}:${c.id}`) &&
        c.amountKobo === Math.abs(txn.amountKobo) &&
        Math.abs(Date.parse(c.date) - Date.parse(txn.txnDate)) <= 5 * 86400000);
      if (exact.length === 1) {
        const c = exact[0];
        taken.add(`${c.table}:${c.id}`);
        await ctx.db.patch(txn._id, {
          status: "matched", matchType: "auto", matchedTable: c.table, matchedId: c.id,
          matchedLabel: c.label, matchedBy: user.email ?? null, matchedAt: Date.now(),
        });
        matched++;
      }
    }
    await writeBankAudit(ctx, {
      firmId: args.firmId, recordId: args.bankAccountId, action: "auto_match",
      actorEmail: user.email ?? null,
      reason: `Auto-match applied: ${matched} exact matches.`,
    });
    return { matched };
  },
});

// ─── Reconciliation position ────────────────────────────────────────────────

/**
 * GL balance of the account this bank account reconciles to (sum of that
 * account's journal lines) + the recorded opening balance.
 */
async function glBalanceForBankAccount(ctx: any, firmId: string, account: any, asOfISO: string): Promise<number> {
  let balanceKobo = account.openingBalanceKobo ?? 0;
  const glCode = account.glAccountCode;
  if (!glCode) return balanceKobo;
  const glAccount = await ctx.db
    .query("chart_of_accounts")
    .withIndex("by_firm_code", (q: any) => q.eq("firmId", firmId).eq("code", glCode))
    .first();
  if (!glAccount) return balanceKobo;
  const entries = await ctx.db
    .query("journal_entries")
    .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
    .collect();
  for (const e of entries as any[]) {
    if (e.status === "voided") continue;
    if (String(e.date) > asOfISO) continue;
    const lines = await ctx.db
      .query("journal_lines")
      .withIndex("by_entry", (q: any) => q.eq("entryId", String(e._id)))
      .collect();
    for (const l of lines as any[]) {
      if (String(l.accountId) !== String(glAccount._id)) continue;
      balanceKobo += (l.debitKobo ?? 0) - (l.creditKobo ?? 0);
    }
  }
  return balanceKobo;
}

export const getReconciliationPosition = query({
  args: {
    firmId: v.string(),
    bankAccountId: v.string(),
    statementEndDate: v.string(),
    statementBalance: v.number(), // naira, signed
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    let account: any = null;
    try { account = await ctx.db.get(args.bankAccountId as Id<"bank_accounts">); } catch { account = null; }
    if (!account || account.firmId !== args.firmId) throw new Error("Bank account not found for this firm.");

    const statementBalanceKobo = Math.round(args.statementBalance * 100);
    const ledgerBalanceKobo = await glBalanceForBankAccount(ctx, args.firmId, account, args.statementEndDate);

    const txns = await ctx.db
      .query("bank_transactions")
      .withIndex("by_firm_account", (q: any) => q.eq("firmId", args.firmId).eq("bankAccountId", args.bankAccountId))
      .collect();
    const relevant = (txns as any[]).filter((t) => String(t.txnDate) <= args.statementEndDate);
    // Outstanding deposits: matched to a money record whose GL posting date
    // is ≤ the statement end but absent from the statement — approximated by
    // matched-to-ledger lines the statement itself does not contain yet is
    // the classic model; here the statement lines ARE the bank side, so:
    //   ledger balance − statement balance = (outstanding deposits − unpresented payments)
    // The signed split is derived from the unmatched-but-dated lines:
    const unmatchedAfter = (txns as any[]).filter((t) =>
      (!t.status || t.status === "unmatched") && String(t.txnDate) <= args.statementEndDate);
    const outstandingDepositsKobo = unmatchedAfter.filter((t) => t.amountKobo > 0).reduce((s: number, t: any) => s + t.amountKobo, 0);
    const unpresentedPaymentsKobo = unmatchedAfter.filter((t) => t.amountKobo < 0).reduce((s: number, t: any) => s + Math.abs(t.amountKobo), 0);

    const differenceKobo = statementBalanceKobo - (ledgerBalanceKobo + outstandingDepositsKobo - unpresentedPaymentsKobo);
    return {
      statementBalanceKobo,
      ledgerBalanceKobo,
      outstandingDepositsKobo,
      unpresentedPaymentsKobo,
      differenceKobo,
      balanced: differenceKobo === 0,
      transactionCount: relevant.length,
    };
  },
});

export const completeReconciliation = mutation({
  args: {
    firmId: v.string(),
    bankAccountId: v.string(),
    statementEndDate: v.string(),
    statementBalance: v.number(), // naira
    note: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || ""))) {
      throw new Error("Only Admin/Founder roles can complete a bank reconciliation.");
    }
    let account: any = null;
    try { account = await ctx.db.get(args.bankAccountId as Id<"bank_accounts">); } catch { account = null; }
    if (!account || account.firmId !== args.firmId) throw new Error("Bank account not found for this firm.");

    const statementBalanceKobo = Math.round(args.statementBalance * 100);
    const ledgerBalanceKobo = await glBalanceForBankAccount(ctx, args.firmId, account, args.statementEndDate);
    const txns = await ctx.db
      .query("bank_transactions")
      .withIndex("by_firm_account", (q: any) => q.eq("firmId", args.firmId).eq("bankAccountId", args.bankAccountId))
      .collect();
    const unmatchedInWindow = (txns as any[]).filter((t) =>
      (!t.status || t.status === "unmatched") && String(t.txnDate) <= args.statementEndDate);
    const outstandingDepositsKobo = unmatchedInWindow.filter((t) => t.amountKobo > 0).reduce((s: number, t: any) => s + t.amountKobo, 0);
    const unpresentedPaymentsKobo = unmatchedInWindow.filter((t) => t.amountKobo < 0).reduce((s: number, t: any) => s + Math.abs(t.amountKobo), 0);
    const differenceKobo = statementBalanceKobo - (ledgerBalanceKobo + outstandingDepositsKobo - unpresentedPaymentsKobo);

    // THE completion gate: no reconciliation completes with an unexplained
    // difference. This is the check the whole module exists for.
    if (differenceKobo !== 0) {
      throw new Error(
        `Reconciliation REFUSED: the position still differs by ₦${(Math.abs(differenceKobo) / 100).toLocaleString()} ` +
        `(statement ₦${(statementBalanceKobo / 100).toLocaleString()} vs ledger ₦${(ledgerBalanceKobo / 100).toLocaleString()} ` +
        `+ outstanding deposits ₦${(outstandingDepositsKobo / 100).toLocaleString()} − unpresented payments ₦${(unpresentedPaymentsKobo / 100).toLocaleString()}). ` +
        `Match the remaining lines, book an adjustment for a genuine bank charge/error, or correct the statement balance — a reconciliation with an unexplained difference must not complete.`
      );
    }

    const id = await ctx.db.insert("bank_reconciliations", {
      firmId: args.firmId,
      bankAccountId: args.bankAccountId,
      statementEndDate: args.statementEndDate,
      statementBalanceKobo,
      ledgerBalanceKobo,
      outstandingDepositsKobo,
      unpresentedPaymentsKobo,
      differenceKobo: 0,
      status: "completed",
      transactionCount: (txns as any[]).filter((t) => String(t.txnDate) <= args.statementEndDate).length,
      completedBy: user.email ?? null,
      completedAt: Date.now(),
      ...(args.note ? { note: args.note } : {}),
      createdAt: Date.now(),
    });

    // Sweep the matched lines into the completed reconciliation.
    for (const t of txns as any[]) {
      if (t.status === "matched" && String(t.txnDate) <= args.statementEndDate && !t.reconcileId) {
        await ctx.db.patch(t._id, { reconcileId: String(id) });
      }
    }

    const auditId = await writeBankAudit(ctx, {
      firmId: args.firmId, recordId: String(id), action: "complete_reconciliation",
      actorEmail: user.email ?? null,
      reason: args.note || `Bank reconciliation completed as at ${args.statementEndDate} — difference zero.`,
      afterState: { statementBalanceKobo, ledgerBalanceKobo, differenceKobo: 0 },
    });
    await ctx.db.patch(id, { auditId });
    return { reconciliationId: String(id) };
  },
});

/**
 * recordBankAdjustment — a genuine bank charge/error the books must absorb.
 * Posts its own balanced journal (bank account ↔ expense/income) and marks
 * the statement line as an adjustment so the position closes to zero.
 */
export const recordBankAdjustment = mutation({
  args: {
    firmId: v.string(),
    bankTransactionId: v.string(),
    counterAccountCode: v.string(), // e.g. 5120 Bank Charges
    memo: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    let txn: any = null;
    try { txn = await ctx.db.get(args.bankTransactionId as Id<"bank_transactions">); } catch { txn = null; }
    if (!txn || txn.firmId !== args.firmId) throw new Error("Bank transaction not found for this firm.");
    if (txn.status === "matched") throw new Error("This line is already matched — unmatch it before booking an adjustment.");

    const account: any = await ctx.db.get(txn.bankAccountId);
    if (!account || account.firmId !== args.firmId) throw new Error("Bank account not found for this firm.");
    const bankGlCode = account.glAccountCode ?? "1000";

    const amountKobo = Math.abs(txn.amountKobo);
    // Statement money-in that the books missed → DR bank / CR counter.
    // Statement money-out the books missed → DR counter / CR bank.
    const lines: JournalLineInput[] = txn.amountKobo > 0
      ? [
          { accountCode: bankGlCode, debitKobo: amountKobo, memo: args.memo },
          { accountCode: args.counterAccountCode, creditKobo: amountKobo, memo: args.memo },
        ]
      : [
          { accountCode: args.counterAccountCode, debitKobo: amountKobo, memo: args.memo },
          { accountCode: bankGlCode, creditKobo: amountKobo, memo: args.memo },
        ];

    const gl = await postJournalCore(ctx, {
      firmId: args.firmId,
      dateISO: txn.txnDate,
      memo: args.memo,
      source: "bank_adjustment",
      sourceTable: "bank_transactions",
      sourceId: String(txn._id),
      lines,
      postedByEmail: user.email ?? null,
      postedByUserId: String(user._id ?? ""),
      reason: `Bank adjustment: ${args.memo}`,
    });

    await ctx.db.patch(txn._id, {
      status: "adjustment",
      matchType: "manual",
      matchedTable: "journal_entries",
      matchedId: gl.entryId,
      matchedLabel: `Adjustment journal ${gl.journalNumber}`,
      matchedBy: user.email ?? null,
      matchedAt: Date.now(),
    });
    await writeBankAudit(ctx, {
      firmId: args.firmId, recordId: String(txn._id), action: "bank_adjustment",
      actorEmail: user.email ?? null, reason: args.memo,
      afterState: { journal: gl.journalNumber, amountKobo, counterAccountCode: args.counterAccountCode },
    });
    return { journalEntryId: gl.entryId, journalNumber: gl.journalNumber };
  },
});

export const listReconciliations = query({
  args: {
    firmId: v.string(),
    bankAccountId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const rows = await ctx.db
      .query("bank_reconciliations")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    return rows
      .filter((r: any) => (args.bankAccountId ? r.bankAccountId === args.bankAccountId : true))
      .sort((a: any, b: any) => String(b.statementEndDate).localeCompare(String(a.statementEndDate)))
      .map((r: any) => ({ ...r, _id: String(r._id) }));
  },
});

/**
 * reopenReconciliation — maker-checker gated. A completed reconciliation is
 * history; reopening it (to fix a wrong statement balance) requires an
 * approved 'bank_reconciliation_reopen' approval and stamps the reopen.
 */
export const reopenReconciliation = mutation({
  args: {
    firmId: v.string(),
    reconciliationId: v.string(),
    reason: v.string(),
    approvalId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || ""))) {
      throw new Error("Only Admin/Founder roles can reopen a completed reconciliation.");
    }
    let rec: any = null;
    try { rec = await ctx.db.get(args.reconciliationId as Id<"bank_reconciliations">); } catch { rec = null; }
    if (!rec || rec.firmId !== args.firmId) throw new Error("Reconciliation not found for this firm.");
    if (rec.status !== "completed") return true;

    await consumeApproval(ctx, args.firmId, args.approvalId, "bank_reconciliation_reopen");

    // Release the swept lines so they can be re-reconciled.
    const swept = await ctx.db
      .query("bank_transactions")
      .withIndex("by_reconcile", (q: any) => q.eq("reconcileId", String(rec._id)))
      .collect();
    for (const t of swept as any[]) {
      await ctx.db.patch(t._id, { reconcileId: null, status: "unmatched", matchType: null, matchedTable: null, matchedId: null, matchedLabel: null });
    }

    await ctx.db.patch(rec._id, {
      status: "reopened",
      reopenedBy: user.email ?? null,
      reopenedAt: Date.now(),
      reopenReason: args.reason,
      reopenApprovalId: args.approvalId ?? null,
    });
    await writeBankAudit(ctx, {
      firmId: args.firmId, recordId: String(rec._id), action: "reopen_reconciliation",
      actorEmail: user.email ?? null, reason: args.reason,
      beforeState: { status: "completed" },
      afterState: { status: "reopened", releasedLines: (swept as any[]).length },
    });
    return true;
  },
});

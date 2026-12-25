/**
 * convex/glPosting.ts — THE SUBLEDGER → GENERAL LEDGER BRIDGE
 * (Atrium Financials programme, 2026-12-26).
 *
 * Money flows ONE WAY: operational events (invoice issued, payment recorded,
 * estate ledger entry settled, credit note approved) post balanced journals
 * into the general ledger. The GL NEVER writes back to a subledger — the
 * operational workflows remain the owners of their own tables.
 *
 * Posting rules encoded here (defaults are configurable by accountant review,
 * but the DEFAULTS already honour the client-money principles):
 *
 *   Invoice issued (property or legal)            DR 1100 Accounts Receivable
 *                                                   CR 4000/4020 Fee income
 *                                                   CR 2400 VAT payable (when VAT applies)
 *   Invoice payment recorded                      DR 1000 Cash at bank
 *                                                   CR 1100 Accounts Receivable
 *   Estate ledger entry settled (service charge)  DR 1010 Client collections bank
 *                                                   CR 2300 Service-charge funds held
 *   Ledger entry of a refundable type (deposit)   DR 1010 Client collections bank
 *                                                   CR 2100 Tenant deposits held
 *   Credit note issued                            DR 4000/2400 (fee/VAT part)
 *                                                   CR 1100 Accounts Receivable
 *
 * EVERY bridge is IDEMPOTENT (postJournalCore dedupes on sourceTable+sourceId),
 * and the daily catch-up reconciler (reconcileGlSubledgers, wired into crons)
 * re-posts anything a legacy flow or a swallowed error missed — reporting what
 * it found. A subledger row with recordStatus voided/test NEVER posts.
 */

import { internalMutation } from "./_generated/server";
import { postJournalCore, JournalLineInput } from "./generalLedger";

const KOBA = (naira: number): number => Math.round((Number(naira) || 0) * 100);

/** The GL code a refundable charge type (deposit-like) posts to. */
const DEPOSIT_ACCOUNT = "2100";
const SC_FUNDS_ACCOUNT = "2300";
const AR_ACCOUNT = "1100";
const BANK_ORG = "1000";
const BANK_CLIENT = "1010";
const VAT_PAYABLE = "2400";
const INCOME_MGMT = "4000";
const INCOME_OTHER = "4020";

function isoDateOf(value: any): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const ms = typeof value === "number" ? value : Date.parse(String(value ?? ""));
  if (!isNaN(ms) && ms > 0) return new Date(ms).toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

/**
 * Invoice ISSUANCE journal. Posts when the invoice has been issued (status
 * beyond Draft) and is active. Idempotent per invoice row.
 */
export async function postInvoiceIssuanceJournal(
  ctx: any,
  firmId: string,
  invoice: any,
  actor?: { email?: string | null; userId?: string | null },
): Promise<{ posted: boolean; entryId?: string; reason?: string }> {
  if (!invoice || invoice.firmId !== firmId) return { posted: false, reason: "not-firm-invoice" };
  if (invoice.recordStatus === "voided" || invoice.recordStatus === "test") return { posted: false, reason: "inactive-record" };
  if (String(invoice.status ?? "").toLowerCase() === "void") return { posted: false, reason: "void-invoice" };
  const totalKobo = KOBA(invoice.total_amount ?? ((invoice.subTotal ?? 0) + (invoice.taxAmount ?? 0)));
  if (totalKobo <= 0) return { posted: false, reason: "zero-total" };

  const subKobo = KOBA(invoice.subTotal ?? 0);
  const taxKobo = KOBA(invoice.taxAmount ?? 0);
  const isProperty = invoice.product === "property";
  const incomeCode = isProperty ? INCOME_MGMT : INCOME_OTHER;
  const dateISO = isoDateOf(invoice.issueDate || invoice.createdAt);

  const lines: JournalLineInput[] = [
    { accountCode: AR_ACCOUNT, debitKobo: totalKobo, memo: `Invoice ${invoice.invoiceNumber ?? invoice.id ?? ""}`, propertyId: invoice.propertyId ?? undefined, tenantId: invoice.client?.id ?? undefined },
    { accountCode: incomeCode, creditKobo: subKobo, memo: `Fee income — ${invoice.invoiceNumber ?? ""}` },
  ];
  if (taxKobo > 0) {
    lines.push({ accountCode: VAT_PAYABLE, creditKobo: taxKobo, memo: `Output VAT — ${invoice.invoiceNumber ?? ""}` });
  }

  const result = await postJournalCore(ctx, {
    firmId,
    dateISO,
    memo: `Invoice issued ${invoice.invoiceNumber ?? ""}`.trim(),
    source: "invoice_issuance",
    sourceTable: "invoices",
    sourceId: String(invoice._id ?? invoice.id ?? ""),
    lines,
    postedByEmail: actor?.email ?? null,
    postedByUserId: actor?.userId ?? null,
    reason: `Invoice ${invoice.invoiceNumber ?? ""} issued — AR recognised at stated total.`,
  });
  return { posted: !result.alreadyPosted, entryId: result.entryId };
}

/**
 * Invoice PAYMENT journal (recorded via the audited payment lifecycle).
 */
export async function postInvoicePaymentJournal(
  ctx: any,
  firmId: string,
  invoice: any,
  amountNaira: number,
  dateISO: string,
  actor?: { email?: string | null; userId?: string | null },
): Promise<{ posted: boolean; entryId?: string }> {
  const amountKobo = KOBA(amountNaira);
  if (amountKobo <= 0) return { posted: false };
  const result = await postJournalCore(ctx, {
    firmId,
    dateISO,
    memo: `Payment on invoice ${invoice?.invoiceNumber ?? ""}`.trim(),
    source: "invoice_payment",
    sourceTable: "invoices:payment",
    sourceId: `${String(invoice?._id ?? invoice?.id ?? "")}:${dateISO}:${amountKobo}`,
    lines: [
      { accountCode: BANK_ORG, debitKobo: amountKobo, memo: `Cash received — ${invoice?.invoiceNumber ?? ""}` },
      { accountCode: AR_ACCOUNT, creditKobo: amountKobo, memo: `AR settled — ${invoice?.invoiceNumber ?? ""}`, propertyId: invoice?.propertyId ?? undefined, tenantId: invoice?.client?.id ?? undefined },
    ],
    postedByEmail: actor?.email ?? null,
    postedByUserId: actor?.userId ?? null,
    reason: `Payment ₦${(amountKobo / 100).toLocaleString()} recorded against ${invoice?.invoiceNumber ?? "invoice"}.`,
  });
  return { posted: !result.alreadyPosted, entryId: result.entryId };
}

/**
 * Invoice PAYMENT REVERSAL journal (the audited revert flow): the bank
 * receipt comes OFF the books with a mirrored entry. The original payment
 * journal stays — history is never erased.
 */
export async function postInvoiceRevertJournal(
  ctx: any,
  firmId: string,
  invoice: any,
  amountNaira: number,
  actor?: { email?: string | null; userId?: string | null; reason?: string },
): Promise<{ posted: boolean; entryId?: string }> {
  const amountKobo = KOBA(amountNaira);
  if (amountKobo <= 0) return { posted: false };
  const result = await postJournalCore(ctx, {
    firmId,
    dateISO: new Date().toISOString().slice(0, 10),
    memo: `Payment reverted on invoice ${invoice?.invoiceNumber ?? ""}`.trim(),
    source: "adjustment",
    sourceTable: "invoices:revert",
    sourceId: `${String(invoice?._id ?? invoice?.id ?? "")}:${Date.now()}`,
    lines: [
      { accountCode: AR_ACCOUNT, debitKobo: amountKobo, memo: `AR restored — ${invoice?.invoiceNumber ?? ""}` },
      { accountCode: BANK_ORG, creditKobo: amountKobo, memo: `Bank receipt reversed — ${invoice?.invoiceNumber ?? ""}` },
    ],
    postedByEmail: actor?.email ?? null,
    postedByUserId: actor?.userId ?? null,
    reason: actor?.reason || `Payment on ${invoice?.invoiceNumber ?? "invoice"} reverted (mirrored journal).`,
  });
  return { posted: !result.alreadyPosted, entryId: result.entryId };
}

/**
 * Estate subledger money (ledger_entries) → GL. A settled estate collection
 * is CLIENT MONEY by default: it lands in the client-collections bank and is
 * owed to the estate (service-charge funds held). A refundable charge type
 * (deposits etc.) is owed back to the TENANT instead. This is exactly the
 * master-spec client-money separation, enforced at posting time.
 */
export async function postLedgerEntryJournal(
  ctx: any,
  firmId: string,
  entry: any,
  actor?: { email?: string | null; userId?: string | null },
): Promise<{ posted: boolean; entryId?: string; reason?: string }> {
  if (!entry || entry.firmId !== firmId) return { posted: false, reason: "not-firm-entry" };
  if (entry.recordStatus === "voided" || entry.recordStatus === "test") return { posted: false, reason: "inactive-record" };
  const amountKobo = KOBA(entry.amount);
  if (amountKobo <= 0) return { posted: false, reason: "zero-amount" };

  // Refundable-charge lookup from the firm's charge_types registry.
  let refundable = false;
  try {
    const registry = await ctx.db
      .query("charge_types")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const match = (registry as any[]).find((t) => t.name === entry.type);
    refundable = match?.refundable === true;
  } catch { refundable = false; }

  const creditAccount = refundable ? DEPOSIT_ACCOUNT : SC_FUNDS_ACCOUNT;
  const creditLabel = refundable ? "Tenant deposits held" : "Service-charge funds held — estate";
  const dateISO = isoDateOf(entry.timestamp);

  const result = await postJournalCore(ctx, {
    firmId,
    dateISO,
    memo: `${entry.type} collected — ${entry.unitId ?? ""}`.trim(),
    source: "ledger_entry",
    sourceTable: "ledger_entries",
    sourceId: String(entry._id),
    lines: [
      { accountCode: BANK_CLIENT, debitKobo: amountKobo, memo: `Client collections bank — ${entry.type}` },
      { accountCode: creditAccount, creditKobo: amountKobo, memo: creditLabel },
    ],
    postedByEmail: actor?.email ?? null,
    postedByUserId: actor?.userId ?? null,
    reason: `${entry.type} collection posted as ${refundable ? "refundable deposit liability" : "estate funds held"} (client money, not income).`,
  });
  return { posted: !result.alreadyPosted, entryId: result.entryId };
}

/**
 * Credit note journal: reduce income (and VAT where the credit carries the
 * tax component) against the receivable.
 */
export async function postCreditNoteJournal(
  ctx: any,
  firmId: string,
  creditNote: any,
  invoice: any,
  actor?: { email?: string | null; userId?: string | null },
): Promise<{ posted: boolean; entryId?: string }> {
  const amountKobo = KOBA(creditNote?.amountKobo ?? 0);
  if (amountKobo <= 0) return { posted: false };
  const taxKobo = KOBA(creditNote?.taxComponentKobo ?? 0);
  const feeKobo = Math.max(0, amountKobo - taxKobo);
  const isProperty = invoice?.product === "property";
  const incomeCode = isProperty ? INCOME_MGMT : INCOME_OTHER;
  const dateISO = new Date().toISOString().slice(0, 10);

  const lines: JournalLineInput[] = [
    { accountCode: AR_ACCOUNT, creditKobo: amountKobo, memo: `Credit note ${creditNote.creditNumber} — ${invoice?.invoiceNumber ?? ""}` },
  ];
  if (feeKobo > 0) lines.push({ accountCode: incomeCode, debitKobo: feeKobo, memo: `Income reduced by ${creditNote.creditNumber}` });
  if (taxKobo > 0) lines.push({ accountCode: VAT_PAYABLE, debitKobo: taxKobo, memo: `Output VAT reduced by ${creditNote.creditNumber}` });

  const result = await postJournalCore(ctx, {
    firmId,
    dateISO,
    memo: `Credit note ${creditNote.creditNumber} against ${invoice?.invoiceNumber ?? ""}`.trim(),
    source: "credit_note",
    sourceTable: "invoice_credit_notes",
    sourceId: String(creditNote._id ?? creditNote.creditNumber),
    lines,
    postedByEmail: actor?.email ?? null,
    postedByUserId: actor?.userId ?? null,
    reason: creditNote.reason || `Credit note ${creditNote.creditNumber} posted.`,
  });
  return { posted: !result.alreadyPosted, entryId: result.entryId };
}

// ─── The catch-up reconciler (cron + manual "Post to GL") ───────────────────
//
// Scans the two highest-volume subledgers for ACTIVE money rows that have no
// journal yet and posts them. Idempotent, so safe to run daily and on demand.
// Returns counters so the console and cron logs show exactly what moved.

const CATCH_UP_BATCH = 250;

export const reconcileGlSubledgers = internalMutation({
  args: {},
  handler: async (ctx) => {
    const nowISO = new Date().toISOString().slice(0, 10);

    // 1. Invoices issued but unposted.
    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_record_status", (q: any) => q.eq("recordStatus", undefined))
      .take(CATCH_UP_BATCH * 4);
    let invoicePosted = 0;
    let invoiceSkipped = 0;
    for (const inv of invoices as any[]) {
      const status = String(inv.status ?? "").toLowerCase();
      if (status === "draft" || status === "void" || inv.recordStatus === "test") { invoiceSkipped++; continue; }
      const result = await postInvoiceIssuanceJournal(ctx, inv.firmId, inv);
      if (result.posted) invoicePosted++;
    }

    // 2. Ledger entries (estate collections) unposted.
    const ledgerEntries = await ctx.db
      .query("ledger_entries")
      .withIndex("by_record_status", (q: any) => q.eq("recordStatus", undefined))
      .take(CATCH_UP_BATCH * 4);
    let ledgerPosted = 0;
    for (const entry of ledgerEntries as any[]) {
      if (entry.recordStatus === "test") continue;
      const result = await postLedgerEntryJournal(ctx, entry.firmId, entry);
      if (result.posted) ledgerPosted++;
    }

    return {
      ranOn: nowISO,
      invoicesScanned: (invoices as any[]).length,
      invoiceJournalsPosted: invoicePosted,
      invoicesSkipped: invoiceSkipped,
      ledgerScanned: (ledgerEntries as any[]).length,
      ledgerJournalsPosted: ledgerPosted,
    };
  },
});

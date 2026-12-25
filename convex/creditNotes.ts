/**
 * convex/creditNotes.ts — INVOICE CREDIT NOTES
 * (Atrium Financials programme, master-spec §5.4 / §10.2, 2026-12-26).
 *
 * A credit note is a SEPARATE, individually numbered document linked to
 * the original invoice. It never rewrites the invoice's stated total or
 * payment history — it reduces the invoice's OUTSTANDING through
 * `invoices.creditedAmount` and posts its own balanced journal (DR income /
 * DR VAT payable, CR Accounts Receivable). Cancelling/crediting never
 * erases accounting history (master spec §5.4).
 *
 * Controls:
 *   • Reason REQUIRED (min 5 chars) — "why" is part of the audit trail.
 *   • Amount cannot exceed the invoice's outstanding balance.
 *   • When the firm's financialApprovalSettings.creditNotesRequired is ON,
 *     issuance requires an APPROVED financial_approvals row of type
 *     'credit_note' — raised by the requester, approved by a DIFFERENT
 *     Admin/Founder (financialApprovals.decideApproval).
 *   • Every issue/void writes financial_audit_log rows.
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";
import { Id } from "./_generated/dataModel";
import { invoiceTotalAmount, invoiceAmountPaid } from "./invoiceFinancials";
import { postCreditNoteJournal } from "./glPosting";
import { consumeApproval, writeApprovalsAudit } from "./financialApprovals";

async function nextCreditNumber(ctx: any, firmId: string): Promise<string> {
  const counter = await ctx.db
    .query("financial_counters")
    .withIndex("by_firm_scope", (q: any) => q.eq("firmId", firmId).eq("scope", "credit_notes"))
    .first();
  const next = (counter?.value ?? 0) + 1;
  if (counter) await ctx.db.patch(counter._id, { value: next, updatedAt: Date.now() });
  else await ctx.db.insert("financial_counters", { firmId, scope: "credit_notes", value: next, updatedAt: Date.now() });
  return `CN-${String(next).padStart(4, "0")}`;
}

async function loadFirmInvoice(ctx: any, firmId: string, invoiceId: string) {
  // Resolve BOTH id conventions (custom `id` UUID or the Convex row id) —
  // the same dual resolution the rest of the money code uses.
  let row: any = null;
  try { row = await ctx.db.get(invoiceId as Id<"invoices">); } catch { row = null; }
  if (!row || row.firmId !== firmId) {
    row = await ctx.db
      .query("invoices")
      .withIndex("by_custom_id", (q: any) => q.eq("id", invoiceId))
      .first();
  }
  if (!row || row.firmId !== firmId) {
    throw new Error("Invoice not found or does not belong to this firm.");
  }
  return row;
}

/** The credit-aware outstanding contract (mirrors invoiceFinancials). */
export function invoiceOutstandingAfterCredits(inv: {
  total_amount?: number | null; subTotal?: number | null; taxAmount?: number | null;
  amountPaid?: number | null; creditedAmount?: number | null;
}): { outstandingNaira: number; totalKobo: number; paidKobo: number; creditedKobo: number } {
  const totalKobo = Math.round(invoiceTotalAmount(inv as any) * 100);
  const paidKobo = Math.round(invoiceAmountPaid(inv as any) * 100);
  const creditedRaw = inv?.creditedAmount;
  const creditedKobo = typeof creditedRaw === "number" && isFinite(creditedRaw) && creditedRaw > 0
    ? Math.round(creditedRaw * 100) : 0;
  const outstanding = Math.max(0, totalKobo - paidKobo - creditedKobo);
  return { outstandingNaira: outstanding / 100, totalKobo, paidKobo, creditedKobo };
}

export const issueCreditNote = mutation({
  args: {
    firmId: v.string(),
    invoiceId: v.string(),
    amount: v.number(),               // naira @2dp
    reason: v.string(),
    category: v.union(
      v.literal("billing_error"), v.literal("goodwill"), v.literal("service_failure"),
      v.literal("waiver"), v.literal("write_off"), v.literal("other"),
    ),
    taxComponent: v.optional(v.number()), // naira — the VAT portion of this credit
    approvalId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || "")) && !args.approvalId) {
      throw new Error("Credit notes require an Admin/Founder, or an approved credit-note request (Financials → Approvals).");
    }
    const reason = String(args.reason || "").trim();
    if (reason.length < 5) {
      throw new Error("A credit note requires a reason (min 5 characters) — it is the audit trail explaining why revenue was reduced.");
    }
    const amountKobo = Math.round(args.amount * 100);
    if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) {
      throw new Error("Credit amount must be a positive amount.");
    }
    const taxKobo = args.taxComponent ? Math.round(args.taxComponent * 100) : 0;
    if (taxKobo < 0 || taxKobo > amountKobo) {
      throw new Error("The VAT component of a credit cannot be negative or exceed the credit amount.");
    }

    const invoice = await loadFirmInvoice(ctx, args.firmId, args.invoiceId);
    if (invoice.recordStatus === "voided" || invoice.status === "Void") {
      throw new Error("This invoice is voided — credit notes apply to live invoices. (A voided invoice's totals are already out of every aggregate.)");
    }

    // Maker-checker when the firm requires it.
    const firm: any = await ctx.db.get(args.firmId as Id<"firms">);
    if (firm?.financialApprovalSettings?.creditNotesRequired === true) {
      if (!args.approvalId) {
        throw new Error("This firm requires maker-checker approval for credit notes. Raise a credit_note approval request first.");
      }
      const consumed = await consumeApproval(ctx, args.firmId, args.approvalId, "credit_note");
      if (consumed && String(consumed.approval.requestedByEmail || "").toLowerCase() === String(user.email || "").toLowerCase()) {
        throw new Error("Segregation of duties: the requester of a credit note cannot issue it themselves.");
      }
    }

    const { outstandingNaira } = invoiceOutstandingAfterCredits(invoice);
    const outstandingKobo = Math.round(outstandingNaira * 100);
    if (amountKobo > outstandingKobo) {
      throw new Error(
        `Credit of ₦${args.amount.toLocaleString()} exceeds this invoice's outstanding balance of ₦${outstandingNaira.toLocaleString()}. ` +
        `A credit note cannot exceed what is still owed on the invoice.`
      );
    }

    const creditNumber = await nextCreditNumber(ctx, args.firmId);
    const creditId = await ctx.db.insert("invoice_credit_notes", {
      firmId: args.firmId,
      invoiceId: String(invoice.id || invoice._id),
      invoiceNumber: invoice.invoiceNumber ?? null,
      creditNumber,
      amountKobo,
      ...(taxKobo > 0 ? { taxComponentKobo: taxKobo } : {}),
      reason,
      category: args.category,
      status: "issued",
      ...(args.approvalId ? { approvalId: args.approvalId } : {}),
      issuedBy: String(user._id ?? ""),
      issuedByEmail: user.email ?? null,
      createdAt: Date.now(),
    });

    // The credit's balanced journal (income/VAT reduced, receivable reduced).
    const gl = await postCreditNoteJournal(
      ctx,
      args.firmId,
      { _id: creditId, creditNumber, amountKobo, taxComponentKobo: taxKobo, reason },
      invoice,
      { email: user.email ?? null, userId: String(user._id ?? "") },
    );

    // Update the invoice's credited position (additive, never total-rewriting).
    const priorCredited = typeof invoice.creditedAmount === "number" && isFinite(invoice.creditedAmount) ? invoice.creditedAmount : 0;
    const newCredited = Math.round((priorCredited * 100 + amountKobo)) / 100;
    const totalKobo = Math.round(invoiceTotalAmount(invoice as any) * 100);
    const paidKobo = Math.round(invoiceAmountPaid(invoice as any) * 100);
    const fullyCredited = totalKobo - paidKobo - Math.round(newCredited * 100) <= 0;
    const nextStatus = fullyCredited ? "Credited" : invoice.status;

    const auditId = await writeApprovalsAudit(ctx, {
      firmId: args.firmId, tableName: "invoice_credit_notes", recordId: String(creditId),
      action: "issue_credit_note", actorEmail: user.email ?? null,
      reason,
      afterState: { creditNumber, invoiceNumber: invoice.invoiceNumber, amountKobo, taxKobo, category: args.category },
      metadata: {
        via: "creditNotes.issueCreditNote",
        invoicePriorCredited: priorCredited,
        invoiceNewCredited: newCredited,
        invoiceStatusAfter: nextStatus,
        glJournal: gl.entryId ?? null,
        approvalId: args.approvalId ?? null,
      },
    });
    await ctx.db.patch(creditId, { auditId, ...(gl.entryId ? { journalEntryId: gl.entryId } : {}) });

    await ctx.db.patch(invoice._id, {
      creditedAmount: newCredited,
      creditNoteCount: (invoice.creditNoteCount ?? 0) + 1,
      ...(nextStatus !== invoice.status ? { status: nextStatus } : {}),
      updatedAt: new Date().toISOString(),
    });

    return {
      creditId: String(creditId),
      creditNumber,
      invoiceCreditedAmount: newCredited,
      invoiceOutstanding: Math.max(0, (totalKobo - paidKobo - Math.round(newCredited * 100)) / 100),
      journalEntryId: gl.entryId ?? null,
    };
  },
});

export const voidCreditNote = mutation({
  args: {
    firmId: v.string(),
    creditNoteId: v.string(),
    reason: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || ""))) {
      throw new Error("Only Admin/Founder roles can void a credit note.");
    }
    let note: any = null;
    try { note = await ctx.db.get(args.creditNoteId as Id<"invoice_credit_notes">); } catch { note = null; }
    if (!note || note.firmId !== args.firmId) throw new Error("Credit note not found for this firm.");
    if (note.status === "voided") throw new Error("This credit note is already voided.");
    const reason = String(args.reason || "").trim();
    if (reason.length < 5) throw new Error("A reason (min 5 characters) is required to void a credit note.");

    // Void = annotation on the credit note + reversal of its invoice effect.
    await ctx.db.patch(note._id, { status: "voided", updatedAt: Date.now() });
    const invoice = await loadFirmInvoice(ctx, args.firmId, note.invoiceId);
    const priorCredited = typeof invoice.creditedAmount === "number" ? invoice.creditedAmount : 0;
    const restored = Math.max(0, Math.round(priorCredited * 100) - note.amountKobo) / 100;
    await ctx.db.patch(invoice._id, {
      creditedAmount: restored,
      creditNoteCount: Math.max(0, (invoice.creditNoteCount ?? 1) - 1),
      updatedAt: new Date().toISOString(),
    });
    const auditId = await writeApprovalsAudit(ctx, {
      firmId: args.firmId, tableName: "invoice_credit_notes", recordId: String(note._id),
      action: "void_credit_note", actorEmail: user.email ?? null,
      reason,
      beforeState: { status: note.status },
      afterState: { status: "voided", invoiceCreditedRestoredTo: restored },
    });
    await ctx.db.patch(note._id, { auditId });
    return true;
  },
});

export const listCreditNotes = query({
  args: {
    firmId: v.string(),
    invoiceId: v.optional(v.string()),
    limit: v.optional(v.number()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const rows = args.invoiceId
      ? await ctx.db
          .query("invoice_credit_notes")
          .withIndex("by_invoice", (q: any) => q.eq("firmId", args.firmId).eq("invoiceId", args.invoiceId!))
          .collect()
      : await ctx.db
          .query("invoice_credit_notes")
          .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
          .collect();
    return rows
      .filter((r: any) => r.status !== "voided")
      .sort((a: any, b: any) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .slice(0, Math.min(Math.max(args.limit ?? 100, 1), 300))
      .map((r: any) => ({ ...r, _id: String(r._id) }));
  },
});

/**
 * convex/whtLedger.ts — WHT Credit Note Ledger (Master Blueprint CHUNK 3).
 *
 * Corporate clients deduct withholding tax at source when they pay a law
 * firm's professional fees (5% with TIN / 10% without — see
 * src/legal/taxEngine.ts). That deducted WHT is NOT lost: it is a
 * receivable credit the firm reconciles against its own tax liabilities.
 * This module is the ledger for those credit notes and the reconciliation
 * summary the partner dashboard reads.
 *
 * Security: strict-identity callers only (requireStaffCaller), every row
 * firm-scoped, money in kobo integers. Recording is additive; status
 * transitions recorded → reconciled are one-way and audited.
 */

import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireStaffCaller } from './callerAuth';

const CREDIT_STATUSES = ['recorded', 'reconciled', 'disputed'] as const;

function isIsoPeriod(value: string): boolean {
  return /^\d{4}-\d{2}$/.test(value);
}

/** Record a WHT credit note deducted by a client at source. */
export const recordCreditNote = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    invoiceId: v.string(),
    clientId: v.string(),
    clientName: v.string(),
    amountKobo: v.number(),
    creditNoteNumber: v.string(),
    taxAuthority: v.union(v.literal('FIRS'), v.literal('State IRS')),
    product: v.union(v.literal('legal'), v.literal('property')),
    period: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requireStaffCaller(ctx, {
      firmId: args.firmId,
      sessionToken: args.sessionToken,
      userEmail: undefined,
    });

    if (!Number.isSafeInteger(args.amountKobo) || args.amountKobo <= 0) {
      throw new Error('WHT credit amount must be a positive safe integer number of kobo.');
    }
    const number = args.creditNoteNumber.trim();
    const invoiceId = args.invoiceId.trim();
    const clientId = args.clientId.trim();
    if (!number || !invoiceId || !clientId) {
      throw new Error('creditNoteNumber, invoiceId and clientId are required.');
    }
    if (args.period !== undefined && !isIsoPeriod(args.period)) {
      throw new Error('period must be an ISO YYYY-MM period.');
    }

    // One credit note number per firm, ever (duplicate numbers corrupt the reconciliation).
    const existing = await ctx.db
      .query('wht_credit_notes')
      .withIndex('by_firm', (q) => q.eq('firmId', args.firmId))
      .collect();
    if (existing.some((r: any) => r.creditNoteNumber === number)) {
      throw new Error(`WHT credit note number "${number}" is already recorded for this firm.`);
    }

    const now = Date.now();
    const id = await ctx.db.insert('wht_credit_notes', {
      firmId: args.firmId,
      invoiceId,
      clientId,
      clientName: args.clientName.trim(),
      amountKobo: args.amountKobo,
      creditNoteNumber: number,
      taxAuthority: args.taxAuthority,
      product: args.product,
      status: 'recorded',
      period: args.period,
      note: args.note?.trim(),
      createdAt: now,
      createdBy: String(caller._id),
    });
    return { creditNoteId: id };
  },
});

/** Mark a recorded credit note as reconciled against a tax liability. */
export const reconcileCreditNote = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    creditNoteId: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requireStaffCaller(ctx, {
      firmId: args.firmId,
      sessionToken: args.sessionToken,
      userEmail: undefined,
    });
    const row = await ctx.db.get(args.creditNoteId as any);
    if (!row || (row as any).firmId !== args.firmId) {
      throw new Error('WHT credit note not found for this firm.');
    }
    if ((row as any).status !== 'recorded') {
      throw new Error(`Only a recorded credit note can be reconciled (current status: ${(row as any).status}).`);
    }
    await ctx.db.patch(args.creditNoteId as any, {
      status: 'reconciled',
      reconciledAt: Date.now(),
      reconciledBy: String(caller._id),
      ...(args.note?.trim() ? { note: args.note.trim() } : {}),
    });
    return { ok: true as const };
  },
});

/** Flag a credit note as disputed (client deducted WHT but did not remit). */
export const disputeCreditNote = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    creditNoteId: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, {
      firmId: args.firmId,
      sessionToken: args.sessionToken,
      userEmail: undefined,
    });
    const row = await ctx.db.get(args.creditNoteId as any);
    if (!row || (row as any).firmId !== args.firmId) {
      throw new Error('WHT credit note not found for this firm.');
    }
    if ((row as any).status !== 'recorded') {
      throw new Error(`Only a recorded credit note can be disputed (current status: ${(row as any).status}).`);
    }
    await ctx.db.patch(args.creditNoteId as any, {
      status: 'disputed',
      note: `DISPUTED: ${args.reason.trim()}`,
    });
    return { ok: true as const };
  },
});

/** List the firm's WHT credit notes, newest first (partner dashboard). */
export const listCreditNotes = query({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    product: v.optional(v.union(v.literal('legal'), v.literal('property'))),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, {
      firmId: args.firmId,
      sessionToken: args.sessionToken,
      userEmail: undefined,
    });
    let rows = await ctx.db
      .query('wht_credit_notes')
      .withIndex('by_firm', (q) => q.eq('firmId', args.firmId))
      .collect();
    if (args.product) rows = rows.filter((r: any) => r.product === args.product);
    if (args.status) rows = rows.filter((r: any) => r.status === args.status);
    return rows
      .sort((a: any, b: any) => b.createdAt - a.createdAt)
      .slice(0, 200)
      .map((r: any) => ({
        _id: r._id,
        invoiceId: r.invoiceId,
        clientId: r.clientId,
        clientName: r.clientName,
        amountKobo: r.amountKobo,
        creditNoteNumber: r.creditNoteNumber,
        taxAuthority: r.taxAuthority,
        product: r.product,
        status: r.status,
        period: r.period ?? null,
        note: r.note ?? null,
        reconciledAt: r.reconciledAt ?? null,
        createdAt: r.createdAt,
      }));
  },
});

/**
 * Partner reconciliation summary: recorded vs reconciled WHT credits for
 * a period, with per-client breakdown — what the partner dashboard renders.
 */
export const reconciliationSummary = query({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    period: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, {
      firmId: args.firmId,
      sessionToken: args.sessionToken,
      userEmail: undefined,
    });
    let rows = await ctx.db
      .query('wht_credit_notes')
      .withIndex('by_firm', (q) => q.eq('firmId', args.firmId))
      .collect();
    if (args.period) rows = rows.filter((r: any) => r.period === args.period);

    const totalRecordedKobo = rows
      .filter((r: any) => r.status === 'recorded')
      .reduce((a: number, r: any) => a + r.amountKobo, 0);
    const totalReconciledKobo = rows
      .filter((r: any) => r.status === 'reconciled')
      .reduce((a: number, r: any) => a + r.amountKobo, 0);
    const totalDisputedKobo = rows
      .filter((r: any) => r.status === 'disputed')
      .reduce((a: number, r: any) => a + r.amountKobo, 0);

    const byClient = new Map<string, { clientId: string; clientName: string; recordedKobo: number; reconciledKobo: number; disputedKobo: number; count: number }>();
    for (const r of rows as any[]) {
      const key = String(r.clientId);
      const entry = byClient.get(key) || {
        clientId: key,
        clientName: r.clientName,
        recordedKobo: 0,
        reconciledKobo: 0,
        disputedKobo: 0,
        count: 0,
      };
      if (r.status === 'recorded') entry.recordedKobo += r.amountKobo;
      else if (r.status === 'reconciled') entry.reconciledKobo += r.amountKobo;
      else entry.disputedKobo += r.amountKobo;
      entry.count += 1;
      byClient.set(key, entry);
    }

    return {
      period: args.period ?? null,
      totalRecordedKobo,
      totalReconciledKobo,
      totalDisputedKobo,
      outstandingReconciliationKobo: totalRecordedKobo,
      byClient: Array.from(byClient.values()).sort((a, b) => b.recordedKobo - a.recordedKobo),
      count: rows.length,
    };
  },
});

export { CREDIT_STATUSES };

/**
 * convex/atrs.ts — FIRS ATRS 2026 fiscalization state machine (Master
 * Blueprint CHUNK 5, data + queue layer).
 *
 * This file owns the FIRM-SIDE state: settings (vat_number,
 * business_place, business_device), the bill queue and fiscalization
 * results. The actual network work (OAuth2 token, MD5 SID signing,
 * POST /v1/bills/report) happens in atrsNode.ts — a "use node" action
 * file, because the client_secret must never leave the server and the
 * SID hash needs node:crypto.
 *
 * Dormant-provider pattern (mirrors Paystack): the module is inert until
 * ATRS_ENABLED=true and the FIRS credentials exist in the Convex env.
 * Until then enqueue is allowed (transactions are queued for later
 * fiscalization) but submit is a no-op that keeps the queue intact —
 * offline-tolerance is a statutory requirement, not a nice-to-have
 * (₦200,000 + 100% tax due + CBN interest exposure per the blueprint).
 */

import { mutation, query, internalMutation, internalQuery } from './_generated/server';
import { v } from 'convex/values';
import { requireStaffCaller } from './callerAuth';
import { internal } from './_generated/api';

function validateKobo(name: string, value: number) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative safe integer number of kobo.`);
  }
}

/** Save (or upsert) the firm's ATRS signing configuration. Admin only. */
export const saveSettings = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.string(),
    environment: v.union(v.literal('production'), v.literal('sandbox')),
    vatNumber: v.string(),
    businessPlace: v.string(),
    businessDevice: v.string(),
  },
  handler: async (ctx, args) => {
    const caller = await requireStaffCaller(ctx, {
      firmId: args.firmId,
      sessionToken: args.sessionToken,
      userEmail: undefined,
    });
    if (caller.role !== 'Admin') {
      throw new Error('Only a firm Admin can change the FIRS ATRS configuration.');
    }
    const vatNumber = args.vatNumber.trim();
    const businessPlace = args.businessPlace.trim();
    const businessDevice = args.businessDevice.trim();
    if (!vatNumber || !businessPlace || !businessDevice) {
      throw new Error('vat_number, business_place and business_device are all required.');
    }
    const existing = await ctx.db
      .query('atrs_settings')
      .withIndex('by_firm', (q) => q.eq('firmId', args.firmId))
      .first();
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        environment: args.environment,
        vatNumber,
        businessPlace,
        businessDevice,
        updatedAt: now,
        updatedBy: String(caller._id),
      });
      return { settingsId: existing._id };
    }
    const id = await ctx.db.insert('atrs_settings', {
      firmId: args.firmId,
      environment: args.environment,
      vatNumber,
      businessPlace,
      businessDevice,
      updatedAt: now,
      updatedBy: String(caller._id),
    });
    return { settingsId: id };
  },
});

/** Non-secret settings for the UI (never exposes credentials). */
export const getSettings = query({
  args: { firmId: v.string(), sessionToken: v.string() },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, {
      firmId: args.firmId,
      sessionToken: args.sessionToken,
      userEmail: undefined,
    });
    const row = await ctx.db
      .query('atrs_settings')
      .withIndex('by_firm', (q) => q.eq('firmId', args.firmId))
      .first();
    return row
      ? {
          environment: (row as any).environment as string,
          vatNumber: (row as any).vatNumber as string,
          businessPlace: (row as any).businessPlace as string,
          businessDevice: (row as any).businessDevice as string,
          updatedAt: (row as any).updatedAt as number,
        }
      : null;
  },
});

/** Is ATRS live for this deployment (env-configured credentials)? */
export const isActive = query({
  args: {},
  handler: async () => ({
    active: process.env.ATRS_ENABLED === 'true' && !!process.env.ATRS_CLIENT_ID && !!process.env.ATRS_CLIENT_SECRET,
  }),
});

/**
 * Queue a bill for fiscalization (offline-tolerant entry point). The bill
 * is stored verbatim and submitted by the queue drainer; if ATRS or the
 * network is down the queue holds the transaction — nothing is lost.
 */
export const enqueueBill = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.string(),
    appContext: v.union(
      v.literal('vega_legal_fee_note'),
      v.literal('atrium_rent_demand'),
      v.literal('atrium_service_charge_receipt'),
    ),
    sourceId: v.string(),
    sourceNumber: v.string(),
    buyerName: v.string(),
    buyerTin: v.optional(v.string()),
    lines: v.array(v.object({
      id: v.string(),
      description: v.string(),
      subtotalKobo: v.number(),
      vatKobo: v.number(),
    })),
    issuedAt: v.string(),
  },
  handler: async (ctx, args) => {
    const caller = await requireStaffCaller(ctx, {
      firmId: args.firmId,
      sessionToken: args.sessionToken,
      userEmail: undefined,
    });
    if (args.lines.length === 0) throw new Error('An ATRS bill needs at least one line.');
    for (const line of args.lines) {
      validateKobo(`Line "${line.description}" subtotal`, line.subtotalKobo);
      validateKobo(`Line "${line.description}" vat`, line.vatKobo);
    }
    const totalSubtotalKobo = args.lines.reduce((a, l) => a + l.subtotalKobo, 0);
    const totalVatKobo = args.lines.reduce((a, l) => a + l.vatKobo, 0);

    // One in-flight fiscalization per source document.
    const existing = await ctx.db
      .query('atrs_bills')
      .withIndex('by_firm_source', (q) => q.eq('firmId', args.firmId).eq('sourceId', args.sourceId))
      .collect();
    const live = existing.find((r: any) => r.status !== 'failed');
    if (live) {
      return { billId: live._id, alreadyQueued: true as const };
    }

    const now = Date.now();
    const id = await ctx.db.insert('atrs_bills', {
      firmId: args.firmId,
      appContext: args.appContext,
      sourceId: args.sourceId,
      sourceNumber: args.sourceNumber.trim() || args.sourceId,
      buyerName: args.buyerName.trim(),
      buyerTin: args.buyerTin?.trim(),
      lines: args.lines,
      totalSubtotalKobo,
      totalVatKobo,
      issuedAt: args.issuedAt,
      status: 'queued',
      attempts: 0,
      createdAt: now,
      updatedAt: now,
      createdBy: String(caller._id),
    });
    return { billId: id, alreadyQueued: false as const };
  },
});

/** Bill status incl. the IRN/QR payload once fiscalized. */
export const getBillStatus = query({
  args: { firmId: v.string(), sessionToken: v.string(), sourceId: v.string() },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, {
      firmId: args.firmId,
      sessionToken: args.sessionToken,
      userEmail: undefined,
    });
    const rows = await ctx.db
      .query('atrs_bills')
      .withIndex('by_firm_source', (q) => q.eq('firmId', args.firmId).eq('sourceId', args.sourceId))
      .collect();
    const latest = rows.sort((a: any, b: any) => b.createdAt - a.createdAt)[0];
    if (!latest) return null;
    const r = latest as any;
    return {
      status: r.status as string,
      attempts: r.attempts as number,
      irn: (r.irn ?? null) as string | null,
      qrPayload: (r.qrPayload ?? null) as string | null,
      lastError: (r.lastError ?? null) as string | null,
      updatedAt: r.updatedAt as number,
    };
  },
});

/** Queue health for the compliance guard (drain rate + failures). */
export const queueHealth = query({
  args: { firmId: v.string(), sessionToken: v.string() },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, {
      firmId: args.firmId,
      sessionToken: args.sessionToken,
      userEmail: undefined,
    });
    const rows = await ctx.db
      .query('atrs_bills')
      .withIndex('by_firm', (q) => q.eq('firmId', args.firmId))
      .collect();
    const queued = rows.filter((r: any) => r.status === 'queued').length;
    const failed = rows.filter((r: any) => r.status === 'failed').length;
    const fiscalized = rows.filter((r: any) => r.status === 'fiscalized').length;
    return { queued, failed, fiscalized, healthy: failed === 0 };
  },
});

// ─── INTERNAL STATE TRANSITIONS (called from atrsNode.ts) ────────────────

export const markSubmitting = internalMutation({
  args: { billId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.billId as any);
    if (!row) throw new Error('ATRS bill disappeared before submit.');
    await ctx.db.patch(args.billId as any, {
      status: 'submitting',
      attempts: ((row as any).attempts ?? 0) + 1,
      updatedAt: Date.now(),
    });
    return { ok: true as const };
  },
});

export const markFiscalized = internalMutation({
  args: { billId: v.string(), irn: v.string(), qrPayload: v.string(), responseJson: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.billId as any, {
      status: 'fiscalized',
      irn: args.irn,
      qrPayload: args.qrPayload,
      responseJson: args.responseJson,
      lastError: undefined,
      updatedAt: Date.now(),
    });
    return { ok: true as const };
  },
});

export const markFailed = internalMutation({
  args: { billId: v.string(), error: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.billId as any);
    if (!row) throw new Error('ATRS bill disappeared before failure handling.');
    const attempts = (row as any).attempts ?? 0;
    await ctx.db.patch(args.billId as any, {
      // Retry limit 3 (blueprint): after the third failure the bill parks
      // as 'failed' for manual review instead of looping forever.
      status: attempts >= 3 ? 'failed' : 'queued',
      lastError: args.error,
      updatedAt: Date.now(),
    });
    return { status: attempts >= 3 ? 'failed' : 'queued' as const };
  },
});

/**
 * Internal settings read for the node action (server-internal only — no
 * caller auth, never exposed to the browser; secrets stay in env vars).
 */
export const getSettingsInternal = internalQuery({
  args: { firmId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query('atrs_settings')
      .withIndex('by_firm', (q) => q.eq('firmId', args.firmId))
      .first();
    return row
      ? {
          environment: (row as any).environment as string,
          vatNumber: (row as any).vatNumber as string,
          businessPlace: (row as any).businessPlace as string,
          businessDevice: (row as any).businessDevice as string,
        }
      : null;
  },
});

/**
 * Queued bills for the drainer (node action reads this, then submits
 * each through OAuth + MD5-signed /v1/bills/report).
 */
export const listQueuedBills = internalQuery({
  args: { firmId: v.optional(v.string()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 10;
    const rows = args.firmId
      ? await ctx.db
          .query('atrs_bills')
          .withIndex('by_firm_status', (q: any) => q.eq('firmId', args.firmId).eq('status', 'queued'))
          .collect()
      : await ctx.db
          .query('atrs_bills')
          .filter((q: any) => q.eq(q.field('status'), 'queued'))
          .collect();
    return rows
      .sort((a: any, b: any) => a.updatedAt - b.updatedAt)
      .slice(0, limit)
      .map((r: any) => ({
        billId: r._id,
        firmId: r.firmId,
        appContext: r.appContext,
        sourceId: r.sourceId,
        sourceNumber: r.sourceNumber,
        buyerName: r.buyerName,
        buyerTin: r.buyerTin ?? null,
        lines: r.lines,
        totalSubtotalKobo: r.totalSubtotalKobo,
        totalVatKobo: r.totalVatKobo,
        issuedAt: r.issuedAt,
        attempts: r.attempts,
        updatedAtMs: r.updatedAt,
      }));
  },
});

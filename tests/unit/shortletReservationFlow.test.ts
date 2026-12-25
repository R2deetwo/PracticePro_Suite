/**
 * shortletReservationFlow.test.ts — Stage 1 behavioural tests for the Shortlet
 * reservation engine (ADR-0008 D3/D5; brief §11, §15).
 *
 * Harness: the Round A/B fixture-backed mock ctx pattern — REAL Convex handlers
 * executed via `_handler(ctx, args)` against a fixture db, with eq/gte/lte
 * range-query semantics. What is proven here:
 *   • hold → reserve → confirm(manual) → check-in → check-out → close lifecycle;
 *   • OVERLAPPING HOLDS CANNOT BOTH SUCCEED (the OCC-anchor contract, proven at
 *     the handler level; the representative 1,000-attempt load test is gate G4
 *     and is a separate, still-pending activity — see docs/shortlet/GATES.md);
 *   • expired holds release ONLY their own nights (expiry never touches a
 *     reservation's inventory);
 *   • manual confirmation requires an audit note and is labelled
 *     `operator_manual`; provider confirmation requires a provider-verified
 *     payment row and REJECTS when none exists (no conflation);
 *   • cancellation computes the refund, releases nights only when permitted,
 *     and records a refund_pending payment for the refundable part.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { hashSessionToken } from '../../convex/sessions';
import { createHold, releaseHold, expireHolds } from '../../convex/shortletHolds';
import {
  reserveFromHold,
  createManualReservation,
  confirmReservation,
  cancelReservation,
  checkIn,
  checkOut,
  closeReservation,
  settleProviderPaymentInternal,
} from '../../convex/shortletReservations';
import { computeOwnerStatementMath } from '../../convex/shortletStatements';

type Row = Record<string, any>;

interface Fixtures {
  user?: Row;
  firm?: Row;
  tables?: Record<string, Row[]>;
}

function makeCtx(fix: Fixtures = {}) {
  const callerUser = fix.user ?? null;
  const tables: Record<string, Row[]> = {
    sessions: callerUser
      ? [{ tokenHash: hashSessionToken('tok-staff'), userId: callerUser._id, userEmail: callerUser.email, createdAt: Date.now(), lastSeenAt: Date.now(), expiresAt: Date.now() + 86400000 }]
      : [],
    users: callerUser ? [callerUser] : [],
    firms: fix.firm ? [fix.firm] : [],
    suspendedUsers: [],
    securityEvents: [],
    feature_flags: [],
    rateLimits: [],
    shortlet_listings: [],
    shortlet_pricing_rules: [],
    shortlet_availability_nights: [],
    shortlet_inventory_anchors: [],
    shortlet_holds: [],
    shortlet_reservations: [],
    shortlet_guests: [],
    shortlet_payments: [],
    shortlet_events: [],
    shortlet_portal_tokens: [],
    tasks: [],
    maintenance_tickets: [],
    shortlet_owner_contracts: [],
    shortlet_owner_statements: [],
    ...(fix.tables ?? {}),
  };

  const CMP: Record<string, (a: any, b: any) => boolean> = {
    eq: (a, b) => String(a) === String(b),
    neq: (a, b) => String(a) !== String(b),
    lt: (a, b) => (typeof a === 'number' && typeof b === 'number') ? a < b : String(a) < String(b),
    lte: (a, b) => (typeof a === 'number' && typeof b === 'number') ? a <= b : String(a) <= String(b),
    gt: (a, b) => (typeof a === 'number' && typeof b === 'number') ? a > b : String(a) > String(b),
    gte: (a, b) => (typeof a === 'number' && typeof b === 'number') ? a >= b : String(a) >= String(b),
  };

  const findRows = (table: string, conds: Array<[string, string, any]>) =>
    (tables[table] ?? []).filter((r) => conds.every(([f, op, v]) => {
      const rv = r[f];
      if (rv === undefined) return false;
      return CMP[op](rv, v);
    }));

  const chainFor = (rows: Row[]) => {
    const chain: any = {
      first: async () => rows[0] ?? null,
      unique: async () => rows[0] ?? null,
      collect: async () => rows,
      take: async (n: number) => rows.slice(0, n),
      order: (_d: string) => chain,
      filter: (_fn: any) => chain,
    };
    return chain;
  };

  let insertCounter = 0;
  const db: any = {
    query: (table: string) => ({
      withIndex: (_name: string, fn: (q: any) => any) => {
        const conds: Array<[string, string, any]> = [];
        const q: any = {
          eq: (f: string, v: any) => { conds.push([f, 'eq', v]); return q; },
          lt: (f: string, v: any) => { conds.push([f, 'lt', v]); return q; },
          lte: (f: string, v: any) => { conds.push([f, 'lte', v]); return q; },
          gte: (f: string, v: any) => { conds.push([f, 'gte', v]); return q; },
          gt: (f: string, v: any) => { conds.push([f, 'gt', v]); return q; },
          neq: (f: string, v: any) => { conds.push([f, 'neq', v]); return q; },
        };
        fn(q);
        return chainFor(findRows(table, conds));
      },
      filter: (_fn: any) => chainFor(tables[table] ?? []),
      order: (_d: string) => chainFor(tables[table] ?? []),
      collect: async () => tables[table] ?? [],
      take: async (n: number) => (tables[table] ?? []).slice(0, n),
      first: async () => (tables[table] ?? [])[0] ?? null,
    }),
    get: async (id: any) => {
      const idStr = String(id);
      for (const rows of Object.values(tables)) {
        const hit = rows.find((r) => String(r._id) === idStr);
        if (hit) return hit;
      }
      return null;
    },
    insert: async (table: string, value: any) => {
      insertCounter += 1;
      const _id = `${table}_${insertCounter}`;
      (tables[table] = tables[table] ?? []).push({ _id, ...value });
      return _id as any;
    },
    patch: async (id: any, value: any) => {
      const idStr = String(id);
      for (const rows of Object.values(tables)) {
        const hit = rows.find((r) => String(r._id) === idStr);
        if (hit) Object.assign(hit, value);
      }
      return null;
    },
    delete: async (id: any) => {
      const idStr = String(id);
      for (const [t, rows] of Object.entries(tables)) {
        const idx = rows.findIndex((r) => String(r._id) === idStr);
        if (idx >= 0) { rows.splice(idx, 1); void t; }
      }
      return null;
    },
  };

  const ctx: any = {
    db,
    runMutation: vi.fn(async (_ref: any, args: any) => {
      // internal.shortletEvents.recordShortletEvent — shape dispatch.
      if (args && args.firmId && typeof args.eventType === 'string') {
        return await ctx.db.insert('shortlet_events', {
          firmId: args.firmId,
          reservationId: args.reservationId,
          eventType: args.eventType,
          actor: args.actor,
          payload: args.payload,
          idempotencyKey: args.idempotencyKey,
          createdAt: Date.now(),
        });
      }
      return { success: true };
    }),
    runAction: vi.fn(async () => ({ success: true })),
    runQuery: vi.fn(async () => null),
    scheduler: { runAfter: vi.fn(async () => null) },
    auth: { getUserIdentity: async () => null },
  };
  return { ctx, tables };
}

const STAFF = {
  _id: 'u-shortlet-1',
  email: 'ops@shortlet.test',
  tokenIdentifier: 'ops@shortlet.test',
  name: 'Ada Operator',
  role: 'Admin',
  firmId: 'firm-shortlet-1',
  product: 'shortlet',
};
const SESSION = { token: 'tok-staff' };

const FIRM = { _id: 'firm-shortlet-1', name: 'Oceanview Hospitality', product: 'shortlet', subscriptionPlan: 'Core' };

function listingFixture(overrides: Row = {}): Row {
  return {
    _id: 'shortlet_listings_l1',
    firmId: 'firm-shortlet-1',
    title: 'Ocean-view 2-bed, Lekki',
    slug: 'oceanview-lekki',
    status: 'published',
    baseNightlyKobo: 8_500_000, // ₦85,000 in kobo
    weekendNightlyKobo: 9_500_000,
    cleaningFeeKobo: 1_000_000,
    extraGuestFeeKobo: 500_000,
    extraGuestThreshold: 2,
    refundableDepositKobo: 5_000_000,
    minStayNights: 1,
    maxGuests: 4,
    ...overrides,
  };
}

async function seedListing(ctx: any, overrides: Row = {}) {
  const listing = listingFixture(overrides);
  ctx.db.insert('shortlet_listings', listing);
  await ctx.db.insert('shortlet_inventory_anchors', {
    firmId: listing.firmId,
    listingId: listing._id,
    version: 1,
    updatedAt: Date.now(),
  });
  return listing;
}

const STAFF_ARGS = { sessionToken: SESSION.token };

describe('Shortlet reservation lifecycle (Stage 1)', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('holds → reserves → confirms (manual) → checks in → checks out → closes, releasing nights on close', async () => {
    const { ctx, tables } = makeCtx({ user: STAFF, firm: FIRM });
    await seedListing(ctx);

    const hold = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-01-10', checkOut: '2027-01-13', guests: 2, source: 'staff',
    });
    expect(hold.replay).toBe(false);
    expect((hold.quote as any).totalKobo).toBeGreaterThan(0);
    // Quote math: 3 nights — Fri 10th? 2027-01-10 is a Sunday, so base rates.
    expect((hold.quote as any).accommodationKobo).toBe(8_500_000 * 3);
    expect((hold.quote as any).cleaningKobo).toBe(1_000_000);
    expect((hold.quote as any).refundableDepositKobo).toBe(5_000_000);

    const res = await (reserveFromHold as any)._handler(ctx, {
      ...STAFF_ARGS, holdId: hold.holdId, guestName: 'Chidi O.', guestEmail: 'chidi@example.com', adults: 2,
    });
    expect(res.replay).toBe(false);

    // Idempotent reserve: the second call replays the same reservation.
    const res2 = await (reserveFromHold as any)._handler(ctx, {
      ...STAFF_ARGS, holdId: hold.holdId, guestName: 'Chidi O.', guestEmail: 'chidi@example.com',
    });
    expect(res2.replay).toBe(true);
    expect(String(res2.reservationId)).toBe(String(res.reservationId));

    await (confirmReservation as any)._handler(ctx, {
      ...STAFF_ARGS, reservationId: res.reservationId, method: 'operator_manual', note: 'Bank transfer ref TRF-8891 confirmed by operator.',
    });
    const confirmed = tables.shortlet_reservations.find((r) => String(r._id) === String(res.reservationId));
    expect(confirmed?.status).toBe('confirmed');
    expect(confirmed?.confirmationMethod).toBe('operator_manual');

    await (checkIn as any)._handler(ctx, { ...STAFF_ARGS, reservationId: res.reservationId });
    await (checkOut as any)._handler(ctx, { ...STAFF_ARGS, reservationId: res.reservationId });
    // Checkout creates a turnover task linked to the reservation (Stage 4 hook).
    expect(tables.tasks.some((t) => t.shortletReservationId === res.reservationId)).toBe(true);

    await (closeReservation as any)._handler(ctx, { ...STAFF_ARGS, reservationId: res.reservationId });
    expect(tables.shortlet_availability_nights.filter((n) => String(n.reservationId) === String(res.reservationId)).length).toBe(0);
    const closed = tables.shortlet_reservations.find((r) => String(r._id) === String(res.reservationId));
    expect(closed?.status).toBe('closed');
  });

  it('REJECTS a second overlapping hold for the same listing (double-booking guard)', async () => {
    const { ctx } = makeCtx({ user: STAFF, firm: FIRM });
    await seedListing(ctx);
    const first = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-02-10', checkOut: '2027-02-12', guests: 2,
    });
    expect(first.holdId).toBeTruthy();
    await expect((createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-02-11', checkOut: '2027-02-14', guests: 2,
    })).rejects.toThrow(/NIGHT_UNAVAILABLE/);
    // Non-overlapping dates on the SAME listing are fine.
    const second = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-02-20', checkOut: '2027-02-21', guests: 2,
    });
    expect(second.holdId).toBeTruthy();
  });

  it('expiry releases ONLY the expired hold nights, never reservation inventory', async () => {
    const { ctx, tables } = makeCtx({ user: STAFF, firm: FIRM });
    await seedListing(ctx);
    const soon = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-03-01', checkOut: '2027-03-02', guests: 1,
    });
    // Force expiry.
    await ctx.db.patch(soon.holdId, { expiresAt: Date.now() - 1000 });
    const summary = await (expireHolds as any)._handler(ctx, {});
    expect(summary.expired).toBe(1);
    expect(tables.shortlet_availability_nights.filter((n) => n.state === 'held').length).toBe(0);
    const holdRow = tables.shortlet_holds.find((h) => String(h._id) === String(soon.holdId));
    expect(holdRow?.status).toBe('expired');

    // A confirmed reservation's nights are NEVER touched by expiry.
    const hold2 = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-03-10', checkOut: '2027-03-12', guests: 2,
    });
    const res = await (reserveFromHold as any)._handler(ctx, { ...STAFF_ARGS, holdId: hold2.holdId, guestName: 'A', guestEmail: 'a@example.com' });
    await (confirmReservation as any)._handler(ctx, { ...STAFF_ARGS, reservationId: res.reservationId, method: 'operator_manual', note: 'paid by transfer ref X1' });
    const before = tables.shortlet_availability_nights.filter((n) => String(n.reservationId) === String(res.reservationId)).length;
    await (expireHolds as any)._handler(ctx, {});
    const after = tables.shortlet_availability_nights.filter((n) => String(n.reservationId) === String(res.reservationId)).length;
    expect(after).toBe(before);
    expect(after).toBe(2);
  });

  it('manual confirmation WITHOUT an audit note is rejected; provider confirmation WITHOUT a provider payment is rejected', async () => {
    const { ctx } = makeCtx({ user: STAFF, firm: FIRM });
    await seedListing(ctx);
    const hold = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-04-01', checkOut: '2027-04-02', guests: 1,
    });
    const res = await (reserveFromHold as any)._handler(ctx, { ...STAFF_ARGS, holdId: hold.holdId, guestName: 'B', guestEmail: 'b@example.com' });
    await expect((confirmReservation as any)._handler(ctx, {
      ...STAFF_ARGS, reservationId: res.reservationId, method: 'operator_manual',
    })).rejects.toThrow(/AUDIT_NOTE_REQUIRED/);
    await expect((confirmReservation as any)._handler(ctx, {
      ...STAFF_ARGS, reservationId: res.reservationId, method: 'provider_verified',
    })).rejects.toThrow(/PROVIDER_PAYMENT_REQUIRED/);
  });

  it('provider settlement + provider confirmation works; underpayment is rejected', async () => {
    const { ctx } = makeCtx({ user: STAFF, firm: FIRM });
    await seedListing(ctx);
    const hold = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-05-01', checkOut: '2027-05-03', guests: 2,
    });
    const res = await (reserveFromHold as any)._handler(ctx, { ...STAFF_ARGS, holdId: hold.holdId, guestName: 'C', guestEmail: 'c@example.com' });
    const total = (hold.quote as any).totalKobo;
    await expect((settleProviderPaymentInternal as any)._handler(ctx, {
      reservationId: res.reservationId, providerReference: 'ps_1', amountKobo: total - 1,
    })).rejects.toThrow(/AMOUNT_BELOW_OUTSTANDING/);
    await (settleProviderPaymentInternal as any)._handler(ctx, {
      reservationId: res.reservationId, providerReference: 'ps_2', amountKobo: total,
    });
    // Now the provider-verified confirmation path succeeds.
    await (confirmReservation as any)._handler(ctx, { ...STAFF_ARGS, reservationId: res.reservationId, method: 'provider_verified' });
    const confirmed = await ctx.db.get(res.reservationId);
    expect(confirmed?.confirmationMethod).toBe('provider_verified');
  });

  it('cancellation in the free window releases nights and records a full refund; late cancellation retains per policy', async () => {
    const { ctx, tables } = makeCtx({ user: STAFF, firm: FIRM });
    await seedListing(ctx);
    const hold = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-06-10', checkOut: '2027-06-12', guests: 2,
    });
    const res = await (reserveFromHold as any)._handler(ctx, { ...STAFF_ARGS, holdId: hold.holdId, guestName: 'D', guestEmail: 'd@example.com' });
    const outcome = await (cancelReservation as any)._handler(ctx, {
      ...STAFF_ARGS, reservationId: res.reservationId, reason: 'guest changed plans', todayISO: '2027-06-01',
    });
    expect(outcome.refund.releaseNights).toBe(true);
    expect(outcome.refund.refundAccommodationKobo).toBe((hold.quote as any).accommodationKobo);
    expect(tables.shortlet_availability_nights.filter((n) => String(n.reservationId) === String(res.reservationId)).length).toBe(0);
    expect(tables.shortlet_payments.some((p) => p.purpose === 'refund' && p.status === 'refund_pending')).toBe(true);

    // Late cancellation: inside the free window (2 days) → retention keeps nights blocked.
    const hold2 = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-07-01', checkOut: '2027-07-03', guests: 2,
    });
    const res2 = await (reserveFromHold as any)._handler(ctx, { ...STAFF_ARGS, holdId: hold2.holdId, guestName: 'E', guestEmail: 'e@example.com' });
    const late = await (cancelReservation as any)._handler(ctx, {
      ...STAFF_ARGS, reservationId: res2.reservationId, reason: 'no-show risk', todayISO: '2027-06-30',
    });
    expect(late.refund.reason).toBe('late_cancellation_retained');
    expect(late.refund.releaseNights).toBe(false);
    const blocked = tables.shortlet_availability_nights.filter((n) => n.state === 'blocked' && String(n.reservationId) === String(res2.reservationId));
    expect(blocked.length).toBe(2);
  });

  it('manual/external booking blocks the nights immediately and records the source', async () => {
    const { ctx, tables } = makeCtx({ user: STAFF, firm: FIRM });
    await seedListing(ctx);
    const res = await (createManualReservation as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-08-01', checkOut: '2027-08-04', guests: 3,
      guestName: 'Airbnb guest', source: 'airbnb', externalRef: 'HM-9911', markPaid: true,
    });
    const rows = tables.shortlet_availability_nights.filter((n) => String(n.reservationId) === String(res.reservationId));
    expect(rows.length).toBe(3);
    expect(rows.every((n) => n.state === 'confirmed')).toBe(true);
    const r = await ctx.db.get(res.reservationId);
    expect(r?.source).toBe('airbnb');
    expect(r?.confirmationMethod).toBe('operator_manual');
    // A subsequent hold for those nights fails.
    await expect((createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-08-02', checkOut: '2027-08-05', guests: 2,
    })).rejects.toThrow(/NIGHT_UNAVAILABLE/);
  });

  // 2026-12-25: a manual booking used to overwrite BLOCKED and MAINTENANCE
  // nights into "confirmed" (only held/reserved/confirmed were refused) —
  // inconsistent with the hold/public paths and with OCCUPYING_STATES.
  it('a manual booking NEVER overwrites a blocked or maintenance night', async () => {
    const { ctx, tables } = makeCtx({ user: STAFF, firm: FIRM });
    await seedListing(ctx);
    // One night under maintenance, one blocked by the operator.
    await ctx.db.insert('shortlet_availability_nights', {
      firmId: FIRM._id, listingId: 'shortlet_listings_l1', nightDate: '2027-09-01',
      state: 'maintenance', createdAt: Date.now(), updatedAt: Date.now(),
    } as any);
    await ctx.db.insert('shortlet_availability_nights', {
      firmId: FIRM._id, listingId: 'shortlet_listings_l1', nightDate: '2027-09-02',
      state: 'blocked', createdAt: Date.now(), updatedAt: Date.now(),
    } as any);

    await expect((createManualReservation as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-09-01', checkOut: '2027-09-03', guests: 2,
      guestName: 'Walkover guest', source: 'manual',
    })).rejects.toThrow(/NIGHT_UNAVAILABLE/);

    // The occupying states survive untouched.
    const nights = tables.shortlet_availability_nights.filter((n) => n.nightDate === '2027-09-01' || n.nightDate === '2027-09-02');
    expect(nights.map((n) => n.state).sort()).toEqual(['blocked', 'maintenance']);
    expect(nights.every((n) => !n.reservationId)).toBe(true);
  });

  it('weekend + extra-guest + deposit math is exact (no float drift)', async () => {
    const { ctx } = makeCtx({ user: STAFF, firm: FIRM });
    await seedListing(ctx);
    // 2027-01-08 is a Friday, 09 Saturday, 10 Sunday → weekend rates on 2 nights.
    const hold = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-01-08', checkOut: '2027-01-11', guests: 4,
    });
    const q = hold.quote as any;
    // Guests 4 > threshold 2 → 2 chargeable guests × 3 nights × ₦5,000.
    expect(q.extrasKobo).toBe(2 * 3 * 500_000);
    expect(q.accommodationKobo).toBe(9_500_000 + 9_500_000 + 8_500_000);
    expect(q.cleaningKobo).toBe(1_000_000);
    expect(q.totalKobo).toBe(q.accommodationKobo + q.extrasKobo + q.cleaningKobo);
    expect(q.totalKobo).toBe(Number.isInteger(q.totalKobo) ? q.totalKobo : NaN);
    expect(q.refundableDepositKobo).toBe(5_000_000);
    // Deposit is NEVER inside the total.
    expect(q.totalKobo).not.toBe(q.totalKobo + q.refundableDepositKobo);
  });

  it('owner statement math: deposits excluded from the fee base, fee rounds down, refunds reduce it', async () => {
    const math = computeOwnerStatementMath(
      [
        { reservationId: 'r1', grossAccommodationKobo: 10_000_000, refundsKobo: 1_000_000, extrasKobo: 500_000 },
        { reservationId: 'r2', grossAccommodationKobo: 5_000_000, refundsKobo: 0, extrasKobo: 0 },
      ],
      15,
      250_000
    );
    // Fee base = (10m + 0.5m − 1m) + 5m = 14.5m → fee 2.175m → net 12.075m.
    expect(math.managementFeeKobo).toBe(2_175_000);
    expect(math.netPayableKobo).toBe(14_500_000 - 2_175_000 - 250_000);
    expect(math.grossAccommodationKobo).toBe(15_000_000);
    expect(math.refundsKobo).toBe(1_000_000);
  });

  it('firm scoping: a staff member of another shortlet firm cannot read or touch this inventory', async () => {
    const { ctx } = makeCtx({ user: STAFF, firm: FIRM });
    await seedListing(ctx);
    const hold = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-09-01', checkOut: '2027-09-02', guests: 1,
    });
    const OTHER = { ...STAFF, _id: 'u-other', email: 'other@shortlet.test', firmId: 'firm-other', tokenIdentifier: 'other@shortlet.test' };
    const { ctx: ctx2 } = makeCtx({ user: OTHER, firm: { ...FIRM, _id: 'firm-other', product: 'shortlet' } });
    await expect((releaseHold as any)._handler(ctx2, {
      sessionToken: SESSION.token, holdId: hold.holdId,
    })).rejects.toThrow(/not found in your workspace|Hold not found/);
  });

  it('G4 REGRESSION: staff of another firm CANNOT hold nights on this firm\'s listing (cross-firm injection)', async () => {
    // Found by the executed G4 harness round (2026-12-22): createHold accepted
    // a foreign listingId, letting one firm block another firm's inventory.
    // The hold row carried the ATTACKER's firmId, so the victim firm could not
    // even release it — inventory was hostage until hold expiry.
    const { ctx, tables } = makeCtx({ user: STAFF, firm: FIRM });
    await seedListing(ctx);
    const OTHER = { ...STAFF, _id: 'u-other', email: 'other@shortlet.test', firmId: 'firm-other', tokenIdentifier: 'other@shortlet.test' };
    const { ctx: ctx2 } = makeCtx({ user: OTHER, firm: { ...FIRM, _id: 'firm-other', product: 'shortlet' } });
    await expect((createHold as any)._handler(ctx2, {
      sessionToken: SESSION.token, listingId: 'shortlet_listings_l1',
      checkIn: '2027-10-01', checkOut: '2027-10-04', guests: 2, source: 'staff',
    })).rejects.toThrow(/Listing not found in your workspace/);
    // Nothing was written anywhere: no hold, no night rows, no anchor bump.
    expect(tables.shortlet_holds.filter((h) => h.firmId === 'firm-other').length).toBe(0);
    expect(tables.shortlet_availability_nights.filter((n) => n.listingId === 'shortlet_listings_l1').length).toBe(0);
  });

  it('G4 REGRESSION: a released hold\'s idempotency key must NOT replay as a usable hold — a fresh hold is created', async () => {
    // Found by the executed G4 harness (2026-12-22): replaying the key of a
    // RELEASED hold returned the dead hold as if usable ("replay: true"),
    // so client retries believed a hold existed while none did, and the
    // harness counted dead rows as new winners.
    const { ctx, tables } = makeCtx({ user: STAFF, firm: FIRM });
    await seedListing(ctx);
    const key = 'g4-regression-key';
    const first = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-11-01', checkOut: '2027-11-04', guests: 2,
      idempotencyKey: key,
    });
    expect(first.replay).toBe(false);
    await (releaseHold as any)._handler(ctx, { ...STAFF_ARGS, holdId: first.holdId });

    const second = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-11-01', checkOut: '2027-11-04', guests: 2,
      idempotencyKey: key,
    });
    expect(second.replay).toBe(false); // a NEW hold, not a replay of the dead one
    expect(String(second.holdId)).not.toBe(String(first.holdId));

    // While the new hold is LIVE, the same key replays IT (idempotency intact).
    const third = await (createHold as any)._handler(ctx, {
      ...STAFF_ARGS, listingId: 'shortlet_listings_l1', checkIn: '2027-11-01', checkOut: '2027-11-04', guests: 2,
      idempotencyKey: key,
    });
    expect(third.replay).toBe(true);
    expect(String(third.holdId)).toBe(String(second.holdId));
    // Exactly ONE live hold owns the window's nights.
    expect(tables.shortlet_holds.filter((h) => h.status === 'active' && h.idempotencyKey === key).length).toBe(1);
    expect(tables.shortlet_availability_nights.filter((n) => n.state === 'held' && n.nightDate === '2027-11-01').length).toBe(1);
  });
});

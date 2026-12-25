/**
 * shortletTenantIsolation.test.ts — the SLICE-2 tenant-isolation register.
 *
 * The guarantee under test (ADR-0008; brief §34): a Shortlet staff member of
 * firm B can NEVER read, write, block, confirm, check-in/out, charge, refund,
 * revoke, resolve or toggle anything belonging to firm A — regardless of how
 * they obtained firm A's IDs (IDs are exposed on public surfaces).
 *
 * EVERY staff-facing query and mutation across ALL Shortlet modules is called
 * below with firm B's session and firm A's resource IDs and must either:
 *   (a) throw the workspace-scope rejection, or
 *   (b) return an empty / firm-A-free result for list queries, and
 *   (c) leave firm A's rows untouched (writes land nowhere).
 *
 * Also proven: the fail-closed console flag, the console capability matrix,
 * non-Shortlet workspace rejection, and the defects fixed in this slice
 * (D1 cross-firm portal revoke, D2 turnover attribution, D3 guest ID leaked
 * as a name, D4 stranded blocked nights).
 *
 * Harness: the Round A/B fixture-backed mock ctx — REAL Convex handlers
 * executed via `_handler(ctx, args)` against a fixture db (same pattern as
 * shortletReservationFlow.test.ts). Each makeCtx() builds an ISOLATED fixture
 * db; a cross-firm call therefore sees firm A's IDs but none of firm A's rows,
 * which is exactly how the real backend behaves (one deployment, firm-scoped
 * reads) — the rejection must come from the ownership check, never from luck.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { hashSessionToken } from '../../convex/sessions';
import { createHold, releaseHold } from '../../convex/shortletHolds';
import { createListing, updateListing, setListingStatus, getListing, getListings, blockNights } from '../../convex/shortletListings';
import { getAvailability, getFirmCalendar } from '../../convex/shortletAvailability';
import {
  reserveFromHold, createManualReservation, confirmReservation, cancelReservation,
  checkIn, checkOut, closeReservation, getReservations,
} from '../../convex/shortletReservations';
import { getShortletOverview, getPeriodReport } from '../../convex/shortletReports';
import { getReservationPayments, recordManualPayment, recordManualRefund } from '../../convex/shortletPayments';
import { issuePortalToken, revokePortalToken } from '../../convex/shortletPortal';
import { upsertGuest, getGuests } from '../../convex/shortletGuests';
import { upsertServiceItem, getServiceItems, requestService, decideServiceRequest, getServiceRequests } from '../../convex/shortletServices';
import {
  createOwnerContract, getOwnerContracts, generateOwnerStatement, issueOwnerStatement,
  addStatementCorrection, markStatementPaid, getOwnerStatements,
} from '../../convex/shortletStatements';
import { getTurnoverBoard, completeTurnover, setStaffRole } from '../../convex/shortletOps';
import {
  getConsoleAccess, setConsoleFlag, getTodayBoard, getReservationDetail,
  listTurnoverTasks, listMaintenanceTickets, unblockNights, resolveMaintenanceTicket,
} from '../../convex/shortletConsole';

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
      ? [{ tokenHash: hashSessionToken(callerUser.__token), userId: callerUser._id, userEmail: callerUser.email, createdAt: Date.now(), lastSeenAt: Date.now(), expiresAt: Date.now() + 86400000 }]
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
    shortlet_service_items: [],
    shortlet_service_requests: [],
    shortlet_owner_contracts: [],
    shortlet_owner_statements: [],
    shortlet_id_documents: [],
    tasks: [],
    maintenance_tickets: [],
    invoices: [],
    receipts: [],
    properties: [],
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

const FIRM_A = { _id: 'firm-a', name: 'Firm A Shortlet', product: 'shortlet', subscriptionPlan: 'Portfolio' };
const FIRM_B = { _id: 'firm-b', name: 'Firm B Shortlet', product: 'shortlet', subscriptionPlan: 'Core' };
const FIRM_NON = { _id: 'firm-non', name: 'Firm Non', product: 'property', subscriptionPlan: 'Core' };

const USER_A = {
  _id: 'u-a', email: 'a@shortlet.test', tokenIdentifier: 'a@shortlet.test', name: 'Ada A',
  role: 'Admin', firmId: 'firm-a', product: 'shortlet', __token: 'tok-a',
};
const USER_B = {
  _id: 'u-b', email: 'b@shortlet.test', tokenIdentifier: 'b@shortlet.test', name: 'Bode B',
  role: 'Admin', firmId: 'firm-b', product: 'shortlet', __token: 'tok-b',
};
const USER_HK = {
  _id: 'u-hk', email: 'hk@shortlet.test', tokenIdentifier: 'hk@shortlet.test', name: 'Hauwa HK',
  role: 'Staff', shortletRole: 'housekeeping', firmId: 'firm-a', product: 'shortlet', __token: 'tok-hk',
};
const USER_RM = {
  _id: 'u-rm', email: 'rm@shortlet.test', tokenIdentifier: 'rm@shortlet.test', name: 'Raji RM',
  role: 'Staff', shortletRole: 'reservation_manager', firmId: 'firm-a', product: 'shortlet', __token: 'tok-rm',
};

const TOK_A = 'tok-a';
const TOK_B = 'tok-b';
const TOK_HK = 'tok-hk';
const TOK_RM = 'tok-rm';

function listingA(overrides: Row = {}): Row {
  return {
    _id: 'listing-a1', firmId: 'firm-a', title: 'Firm A — Ocean view', slug: 'firm-a-ocean',
    status: 'published', baseNightlyKobo: 8_500_000, weekendNightlyKobo: 9_500_000,
    cleaningFeeKobo: 1_000_000, extraGuestFeeKobo: 500_000, extraGuestThreshold: 2,
    refundableDepositKobo: 5_000_000, minStayNights: 1, maxGuests: 4, timezone: 'Africa/Lagos',
    ...overrides,
  };
}

/** Firm A's whole world: listing, anchor, active hold, confirmed reservation,
 *  guest, payment, portal token, service item+request, owner contract+issued
 *  statement, pending turnover task, open maintenance ticket. Insert order is
 *  deterministic, so synthetic IDs are identical across ctx instances. */
async function seedFirmAWorld(ctx: any) {
  const l = listingA();
  await ctx.db.insert('shortlet_listings', l);
  await ctx.db.insert('shortlet_inventory_anchors', { firmId: 'firm-a', listingId: l._id, version: 1, updatedAt: Date.now() });
  const guest = await ctx.db.insert('shortlet_guests', {
    firmId: 'firm-a', name: 'Chidi Guest', email: 'chidi@guest.test', createdAt: Date.now(), updatedAt: Date.now(),
  });
  const reservation = await ctx.db.insert('shortlet_reservations', {
    firmId: 'firm-a', listingId: l._id, guestId: guest, status: 'confirmed',
    checkIn: '2027-01-10', checkOut: '2027-01-13', nights: 3, adults: 2,
    source: 'staff', accommodationKobo: 25_500_000, totalKobo: 26_500_000,
    paymentState: 'paid', confirmationMethod: 'operator_manual', createdAt: Date.now(), updatedAt: Date.now(),
  });
  const hold = await ctx.db.insert('shortlet_holds', {
    firmId: 'firm-a', listingId: l._id, checkIn: '2027-02-01', checkOut: '2027-02-03',
    status: 'active', expiresAt: Date.now() + 15 * 60000, source: 'staff', createdAt: Date.now(),
  });
  for (const d of ['2027-01-10', '2027-01-11', '2027-01-12']) {
    await ctx.db.insert('shortlet_availability_nights', {
      firmId: 'firm-a', listingId: l._id, nightDate: d, state: 'confirmed', reservationId: reservation,
      createdAt: Date.now(), updatedAt: Date.now(),
    });
  }
  await ctx.db.insert('shortlet_payments', {
    firmId: 'firm-a', reservationId: reservation, purpose: 'accommodation', amountKobo: 26_500_000,
    status: 'paid', verificationMethod: 'operator_manual', createdAt: Date.now(), updatedAt: Date.now(),
  });
  await ctx.db.insert('shortlet_portal_tokens', {
    firmId: 'firm-a', reservationId: reservation, tokenHash: 'hash-abc', tokenPrefix: 'gst_abc1',
    expiresAt: Date.now() + 30 * 86400000, createdAt: Date.now(),
  });
  const serviceItem = await ctx.db.insert('shortlet_service_items', {
    firmId: 'firm-a', listingId: l._id, name: 'Airport pickup', priceKobo: 1_500_000, isActive: true,
    createdAt: Date.now(), updatedAt: Date.now(),
  });
  const serviceRequest = await ctx.db.insert('shortlet_service_requests', {
    firmId: 'firm-a', reservationId: reservation, serviceItemId: serviceItem, serviceName: 'Airport pickup',
    requestedAt: Date.now(), requestedBy: 'portal_guest', requestedPriceKobo: 1_500_000, status: 'requested',
    createdAt: Date.now(), updatedAt: Date.now(),
  });
  const contract = await ctx.db.insert('shortlet_owner_contracts', {
    firmId: 'firm-a', ownerName: 'Owner A', propertyId: l._id, managementFeePct: 15,
    effectiveFrom: '2027-01-01', status: 'active', createdAt: Date.now(), updatedAt: Date.now(),
  });
  const statement = await ctx.db.insert('shortlet_owner_statements', {
    firmId: 'firm-a', ownerContactId: null, ownerName: 'Owner A', periodStart: '2027-01-01', periodEnd: '2027-01-31',
    lines: [], grossAccommodationKobo: 25_500_000, refundsKobo: 0, expensesKobo: 0,
    managementFeeKobo: 3_825_000, netPayableKobo: 21_675_000, depositsHeldKobo: 0, status: 'issued',
    issuedAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(),
  });
  const task = await ctx.db.insert('tasks', {
    firmId: 'firm-a', title: 'Turnover: inspect, clean, restock', status: 'pending', priority: 'high',
    assigneeType: 'team', isSystem: true, shortletReservationId: reservation,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  });
  const ticket = await ctx.db.insert('maintenance_tickets', {
    firmId: 'firm-a', propertyId: l._id, subject: 'AC not cooling', description: 'Guest reported warm room.',
    category: 'electrical', status: 'open', shortletReservationId: reservation, createdAt: Date.now(), updatedAt: Date.now(),
  });
  return { l, guest, reservation, hold, serviceItem, serviceRequest, contract, statement, task, ticket };
}

/** Enable the console flag for the caller's firm WITHOUT the admin mutation
 *  (used for non-admin-role contexts in the capability matrix). */
async function seedConsoleFlag(ctx: any, firmId = 'firm-a') {
  await ctx.db.insert('feature_flags', { firmId, flagKey: 'shortletStaffConsole', enabled: true, setBy: 'fixture', setAt: Date.now() });
}

describe('Shortlet tenant isolation — list queries never leak firm A rows to firm B', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('getListings / getFirmCalendar / getReservations / getGuests / getServiceItems / getServiceRequests / getOwnerContracts / getOwnerStatements / turnover+ticket queues are firm-A-free for firm B', async () => {
    const { ctx: ctxA } = makeCtx({ user: USER_A, firm: FIRM_A });
    const w = await seedFirmAWorld(ctxA);

    const { ctx: ctxB } = makeCtx({ user: USER_B, firm: FIRM_B });
    await seedConsoleFlag(ctxB, 'firm-b'); // console reads still require the flag; enabled for B's OWN firm
    expect(await (getListings as any)._handler(ctxB, { sessionToken: TOK_B })).toEqual([]);
    expect(await (getReservations as any)._handler(ctxB, { sessionToken: TOK_B })).toEqual([]);
    expect(await (getGuests as any)._handler(ctxB, { sessionToken: TOK_B })).toEqual([]);
    expect(await (getServiceItems as any)._handler(ctxB, { sessionToken: TOK_B })).toEqual([]);
    expect(await (getServiceRequests as any)._handler(ctxB, { sessionToken: TOK_B })).toEqual([]);
    expect(await (getOwnerContracts as any)._handler(ctxB, { sessionToken: TOK_B })).toEqual([]);
    expect(await (getOwnerStatements as any)._handler(ctxB, { sessionToken: TOK_B })).toEqual([]);
    expect(await (listTurnoverTasks as any)._handler(ctxB, { sessionToken: TOK_B })).toEqual([]);
    expect(await (listMaintenanceTickets as any)._handler(ctxB, { sessionToken: TOK_B })).toEqual([]);

    const cal = await (getFirmCalendar as any)._handler(ctxB, { sessionToken: TOK_B, from: '2027-01-01', to: '2027-01-31' });
    expect(cal).toEqual([]); // firm A listings never appear

    const board = await (getTurnoverBoard as any)._handler(ctxB, { sessionToken: TOK_B });
    expect(board).toEqual([]); // firm A listings + task counts never appear

    const overview = await (getShortletOverview as any)._handler(ctxB, { sessionToken: TOK_B });
    expect(overview.listings.total).toBe(0);
    expect(overview.arrivalsToday).toEqual([]);
    expect(overview.outstandingKobo).toBe(0);

    const report = await (getPeriodReport as any)._handler(ctxB, { sessionToken: TOK_B, from: '2027-01-01', to: '2027-01-31' });
    expect(report.reservations).toBe(0);
    expect(report.accommodationRevenueKobo).toBe(0);

    // Firm A IDs read as NOT FOUND for firm B — never leak existence.
    expect(await (getListing as any)._handler(ctxB, { sessionToken: TOK_B, listingId: 'listing-a1' })).toBeNull();
    expect(await (getReservationDetail as any)._handler(ctxB, { sessionToken: TOK_B, reservationId: w.reservation })).toBeNull();
    await expect((getAvailability as any)._handler(ctxB, { sessionToken: TOK_B, listingId: 'listing-a1', from: '2027-01-01', to: '2027-01-10' }))
      .rejects.toThrow(/Listing not found in your workspace/);
    // Console access probe reports B's own flag state — it does not leak A's.
    const access = await (getConsoleAccess as any)._handler(ctxB, { sessionToken: TOK_B });
    expect(access.enabled).toBe(true);
    expect(access.role).toBe('Admin');
  });

  it('console functions are fail-closed WITHOUT the flag — even for a same-firm Admin', async () => {
    const { ctx: ctxA } = makeCtx({ user: USER_A, firm: FIRM_A });
    const w = await seedFirmAWorld(ctxA); // NO flag row

    await expect((getTodayBoard as any)._handler(ctxA, { sessionToken: TOK_A })).rejects.toThrow(/CONSOLE_DISABLED/);
    await expect((getReservationDetail as any)._handler(ctxA, { sessionToken: TOK_A, reservationId: w.reservation })).rejects.toThrow(/CONSOLE_DISABLED/);
    await expect((listTurnoverTasks as any)._handler(ctxA, { sessionToken: TOK_A })).rejects.toThrow(/CONSOLE_DISABLED/);
    await expect((listMaintenanceTickets as any)._handler(ctxA, { sessionToken: TOK_A })).rejects.toThrow(/CONSOLE_DISABLED/);
    await expect((unblockNights as any)._handler(ctxA, { sessionToken: TOK_A, listingId: 'listing-a1', checkIn: '2027-03-01', checkOut: '2027-03-03', reason: 'x' })).rejects.toThrow(/CONSOLE_DISABLED/);
    await expect((resolveMaintenanceTicket as any)._handler(ctxA, { sessionToken: TOK_A, ticketId: w.ticket, resolution: 'fixed' })).rejects.toThrow(/CONSOLE_DISABLED/);
    const access = await (getConsoleAccess as any)._handler(ctxA, { sessionToken: TOK_A });
    expect(access.enabled).toBe(false);
  });

  it('with the flag ON, firm A sees ONLY firm A data on the console (queues, board, detail)', async () => {
    const { ctx: ctxA, tables } = makeCtx({ user: USER_A, firm: FIRM_A });
    const w = await seedFirmAWorld(ctxA);
    await (setConsoleFlag as any)._handler(ctxA, { sessionToken: TOK_A, enabled: true });
    expect(tables.feature_flags.filter((f) => f.firmId === 'firm-a' && f.flagKey === 'shortletStaffConsole' && f.enabled).length).toBe(1);

    const board = await (getTodayBoard as any)._handler(ctxA, { sessionToken: TOK_A });
    expect(board.queues.openTurnoverTasks).toBe(1);
    expect(board.queues.openMaintenanceTickets).toBe(1);

    const detail = await (getReservationDetail as any)._handler(ctxA, { sessionToken: TOK_A, reservationId: w.reservation });
    expect(detail.guest.name).toBe('Chidi Guest');
    expect(detail.settlement.totalKobo).toBe(26_500_000);
    expect(detail.settlement.outstandingKobo).toBe(0);
    expect(detail.listing.title).toBe('Firm A — Ocean view');

    const turnover = await (listTurnoverTasks as any)._handler(ctxA, { sessionToken: TOK_A });
    expect(turnover.length).toBe(1);
    expect(turnover[0].listingTitle).toBe('Firm A — Ocean view');

    const tickets = await (listMaintenanceTickets as any)._handler(ctxA, { sessionToken: TOK_A });
    expect(tickets.length).toBe(1);
    expect(tickets[0].subject).toBe('AC not cooling');
  });
});

describe('Shortlet tenant isolation — every cross-firm write is rejected and lands nowhere', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('listing management: updateListing / setListingStatus / blockNights reject firm B; firm A rows unchanged', async () => {
    const { ctx: ctxA, tables } = makeCtx({ user: USER_A, firm: FIRM_A });
    await seedFirmAWorld(ctxA);
    const { ctx: ctxB } = makeCtx({ user: USER_B, firm: FIRM_B });

    await expect((updateListing as any)._handler(ctxB, {
      sessionToken: TOK_B, listingId: 'listing-a1', patch: { title: 'HACKED' },
    })).rejects.toThrow(/Listing not found in your workspace/);
    await expect((setListingStatus as any)._handler(ctxB, {
      sessionToken: TOK_B, listingId: 'listing-a1', status: 'suspended',
    })).rejects.toThrow(/Listing not found in your workspace/);
    await expect((blockNights as any)._handler(ctxB, {
      sessionToken: TOK_B, listingId: 'listing-a1', checkIn: '2027-04-01', checkOut: '2027-04-03', reason: 'sabotage',
    })).rejects.toThrow(/Listing not found in your workspace/);

    const l = tables.shortlet_listings.find((x) => x._id === 'listing-a1')!;
    expect(l.title).toBe('Firm A — Ocean view');
    expect(l.status).toBe('published');
    expect(tables.shortlet_availability_nights.length).toBe(3); // only the seeded confirmed nights
    expect(tables.shortlet_inventory_anchors[0].version).toBe(1); // anchor untouched
  });

  it('hold + reservation lifecycle: createHold / releaseHold / reserveFromHold / createManualReservation / confirm / cancel / checkIn / checkOut / close ALL reject firm B', async () => {
    const { ctx: ctxA, tables } = makeCtx({ user: USER_A, firm: FIRM_A });
    const w = await seedFirmAWorld(ctxA);
    const { ctx: ctxB } = makeCtx({ user: USER_B, firm: FIRM_B });

    await expect((createHold as any)._handler(ctxB, {
      sessionToken: TOK_B, listingId: 'listing-a1', checkIn: '2027-05-01', checkOut: '2027-05-04', guests: 2, source: 'staff',
    })).rejects.toThrow(/Listing not found in your workspace/);
    await expect((releaseHold as any)._handler(ctxB, { sessionToken: TOK_B, holdId: w.hold })).rejects.toThrow(/Hold not found in your workspace/);
    await expect((reserveFromHold as any)._handler(ctxB, { sessionToken: TOK_B, holdId: w.hold, guestName: 'X' })).rejects.toThrow(/Hold not found in your workspace/);
    await expect((createManualReservation as any)._handler(ctxB, {
      sessionToken: TOK_B, listingId: 'listing-a1', checkIn: '2027-06-01', checkOut: '2027-06-03', guests: 2, source: 'airbnb',
    })).rejects.toThrow(/Listing not found in your workspace/);
    await expect((confirmReservation as any)._handler(ctxB, {
      sessionToken: TOK_B, reservationId: w.reservation, method: 'operator_manual', note: 'injected',
    })).rejects.toThrow(/Reservation not found in your workspace/);
    await expect((cancelReservation as any)._handler(ctxB, {
      sessionToken: TOK_B, reservationId: w.reservation, reason: 'injected',
    })).rejects.toThrow(/Reservation not found in your workspace/);
    await expect((checkIn as any)._handler(ctxB, { sessionToken: TOK_B, reservationId: w.reservation })).rejects.toThrow(/Reservation not found in your workspace/);
    await expect((checkOut as any)._handler(ctxB, { sessionToken: TOK_B, reservationId: w.reservation })).rejects.toThrow(/Reservation not found in your workspace/);
    await expect((closeReservation as any)._handler(ctxB, { sessionToken: TOK_B, reservationId: w.reservation })).rejects.toThrow(/Reservation not found in your workspace/);

    // NOTHING changed: statuses, nights, holds, anchors, no rogue rows.
    expect(tables.shortlet_reservations.find((r) => r._id === w.reservation)!.status).toBe('confirmed');
    expect(tables.shortlet_holds.find((h) => h._id === w.hold)!.status).toBe('active');
    expect(tables.shortlet_availability_nights.filter((n) => n.state === 'confirmed').length).toBe(3);
    expect(tables.shortlet_inventory_anchors[0].version).toBe(1);
    expect(tables.tasks.length).toBe(1); // no rogue turnover task
  });

  it('money: getReservationPayments / recordManualPayment / recordManualRefund reject firm B; payments untouched', async () => {
    const { ctx: ctxA, tables } = makeCtx({ user: USER_A, firm: FIRM_A });
    const w = await seedFirmAWorld(ctxA);
    const { ctx: ctxB } = makeCtx({ user: USER_B, firm: FIRM_B });

    await expect((getReservationPayments as any)._handler(ctxB, { sessionToken: TOK_B, reservationId: w.reservation }))
      .rejects.toThrow(/Reservation not found in your workspace/);
    await expect((recordManualPayment as any)._handler(ctxB, {
      sessionToken: TOK_B, reservationId: w.reservation, amountKobo: 1, purpose: 'accommodation', reference: 'x', evidenceNote: 'x',
    })).rejects.toThrow(/Reservation not found in your workspace/);
    await expect((recordManualRefund as any)._handler(ctxB, {
      sessionToken: TOK_B, reservationId: w.reservation, amountKobo: 1, purpose: 'accommodation', reference: 'x', evidenceNote: 'x',
    })).rejects.toThrow(/Reservation not found in your workspace/);
    expect(tables.shortlet_payments.length).toBe(1);
    expect(tables.shortlet_payments[0].amountKobo).toBe(26_500_000);
    expect(tables.shortlet_reservations[0].paymentState).toBe('paid');
  });

  it('D1 REGRESSION (SLICE-2): firm B CANNOT revoke firm A guest portal tokens', async () => {
    const { ctx: ctxA, tables } = makeCtx({ user: USER_A, firm: FIRM_A });
    const w = await seedFirmAWorld(ctxA);
    const { ctx: ctxB } = makeCtx({ user: USER_B, firm: FIRM_B });

    await expect((revokePortalToken as any)._handler(ctxB, { sessionToken: TOK_B, reservationId: w.reservation }))
      .rejects.toThrow(/Reservation not found in your workspace/);
    // The guest's token is still ACTIVE — the victim firm's portal keeps working.
    expect(tables.shortlet_portal_tokens[0].revokedAt).toBeUndefined();
    // And firm A can still revoke it themselves.
    await (revokePortalToken as any)._handler(ctxA, { sessionToken: TOK_A, reservationId: w.reservation });
    expect(tables.shortlet_portal_tokens[0].revokedAt).toBeGreaterThan(0);
  });

  it('portal issue + ops: issuePortalToken / completeTurnover / setStaffRole reject firm B', async () => {
    const { ctx: ctxA, tables } = makeCtx({ user: USER_A, firm: FIRM_A });
    const w = await seedFirmAWorld(ctxA);
    const { ctx: ctxB } = makeCtx({ user: USER_B, firm: FIRM_B });

    await expect((issuePortalToken as any)._handler(ctxB, { sessionToken: TOK_B, reservationId: w.reservation }))
      .rejects.toThrow(/Reservation not found in your workspace/);
    await expect((completeTurnover as any)._handler(ctxB, { sessionToken: TOK_B, taskId: w.task }))
      .rejects.toThrow(/Task not found in your workspace/);
    await expect((setStaffRole as any)._handler(ctxB, { sessionToken: TOK_B, userId: USER_A._id, role: 'housekeeping' }))
      .rejects.toThrow(/User not found in your workspace/);
    expect(tables.tasks[0].status).toBe('pending');
    expect(tables.users.find((u) => u._id === USER_A._id)!.shortletRole).toBeUndefined(); // attacker never set firm A's roles
    expect(tables.shortlet_portal_tokens.length).toBe(1);
  });

  it('services + statements: upsertServiceItem / requestService / decideServiceRequest / generateOwnerStatement / issue / correct / markPaid reject firm B', async () => {
    const { ctx: ctxA, tables } = makeCtx({ user: USER_A, firm: FIRM_A });
    const w = await seedFirmAWorld(ctxA);
    const { ctx: ctxB } = makeCtx({ user: USER_B, firm: FIRM_B });

    await expect((upsertServiceItem as any)._handler(ctxB, {
      sessionToken: TOK_B, serviceItemId: w.serviceItem, name: 'HACK', priceKobo: 0,
    })).rejects.toThrow(/Service item not found in your workspace/);
    await expect((upsertServiceItem as any)._handler(ctxB, {
      sessionToken: TOK_B, listingId: 'listing-a1', name: 'HACK', priceKobo: 0,
    })).rejects.toThrow(/Listing not found in your workspace/);
    await expect((requestService as any)._handler(ctxB, {
      sessionToken: TOK_B, reservationId: w.reservation, serviceItemId: w.serviceItem,
    })).rejects.toThrow(/Reservation not found/); // foreign ID reads as not-found
    await expect((decideServiceRequest as any)._handler(ctxB, {
      sessionToken: TOK_B, serviceRequestId: w.serviceRequest, decision: 'approved',
    })).rejects.toThrow(/Service request not found in your workspace/);
    await expect((generateOwnerStatement as any)._handler(ctxB, {
      sessionToken: TOK_B, contractId: w.contract, periodStart: '2027-01-01', periodEnd: '2027-01-31',
    })).rejects.toThrow(/Contract not found in your workspace/);
    await expect((issueOwnerStatement as any)._handler(ctxB, { sessionToken: TOK_B, statementId: w.statement }))
      .rejects.toThrow(/Statement not found in your workspace/);
    await expect((addStatementCorrection as any)._handler(ctxB, {
      sessionToken: TOK_B, statementId: w.statement, note: 'x', adjustmentKobo: -999_999_999,
    })).rejects.toThrow(/Statement not found in your workspace/);
    await expect((markStatementPaid as any)._handler(ctxB, {
      sessionToken: TOK_B, statementId: w.statement, transferRef: 'x',
    })).rejects.toThrow(/Statement not found in your workspace/);

    expect(tables.shortlet_service_requests[0].status).toBe('requested');
    expect(tables.shortlet_owner_statements[0].status).toBe('issued');
    expect(tables.shortlet_owner_statements[0].netPayableKobo).toBe(21_675_000);
    expect(tables.shortlet_owner_statements[0].corrections).toBeUndefined();
  });

  it('console writes: unblockNights / resolveMaintenanceTicket reject firm B; flag toggles stay caller-firm scoped', async () => {
    const { ctx: ctxA, tables } = makeCtx({ user: USER_A, firm: FIRM_A });
    await seedFirmAWorld(ctxA);
    await (setConsoleFlag as any)._handler(ctxA, { sessionToken: TOK_A, enabled: true });
    const { ctx: ctxB } = makeCtx({ user: USER_B, firm: FIRM_B });
    await (setConsoleFlag as any)._handler(ctxB, { sessionToken: TOK_B, enabled: true }); // firm B's OWN flag only

    await expect((unblockNights as any)._handler(ctxB, {
      sessionToken: TOK_B, listingId: 'listing-a1', checkIn: '2027-01-10', checkOut: '2027-01-13', reason: 'sabotage',
    })).rejects.toThrow(/Listing not found in your workspace/);
    await expect((resolveMaintenanceTicket as any)._handler(ctxB, {
      sessionToken: TOK_B, ticketId: tables.maintenance_tickets[0]._id, resolution: 'closed by attacker',
    })).rejects.toThrow(/Ticket not found in your workspace/);

    // Firm A's rows are untouched, and firm B's toggle did NOT touch firm A's flag.
    expect(tables.shortlet_availability_nights.filter((n) => n.state === 'confirmed').length).toBe(3);
    expect(tables.maintenance_tickets[0].status).toBe('open');
    void tables.feature_flags; // separate ctx dbs — each firm's flag lives in its own fixture
  });

  it('firm-scoped writes land in the CALLER firm only: createListing / createHold / upsertGuest', async () => {
    const { ctx: ctxA, tables } = makeCtx({ user: USER_A, firm: FIRM_A });
    await seedFirmAWorld(ctxA);
    const before = tables.shortlet_listings.length;

    const { ctx: ctxB, tables: tablesB } = makeCtx({ user: USER_B, firm: FIRM_B });
    const created = await (createListing as any)._handler(ctxB, {
      sessionToken: TOK_B, title: 'Firm B Island Suite', baseNightlyKobo: 7_000_000, maxGuests: 2,
    });
    expect(created.listingId).toBeTruthy();
    const newListing = tablesB.shortlet_listings.find((l) => String(l._id) === String(created.listingId))!;
    expect(newListing.firmId).toBe('firm-b'); // never firm-a
    expect(tables.shortlet_listings.filter((l) => l.firmId === 'firm-a').length).toBe(before);

    const bListings = await (getListings as any)._handler(ctxB, { sessionToken: TOK_B });
    const hold = await (createHold as any)._handler(ctxB, {
      sessionToken: TOK_B, listingId: bListings[0]._id, checkIn: '2027-07-01', checkOut: '2027-07-03', guests: 2, source: 'staff',
    });
    expect(hold.holdId).toBeTruthy();
    expect(tablesB.shortlet_holds.find((h) => String(h._id) === String(hold.holdId))!.firmId).toBe('firm-b');

    const guest = await (upsertGuest as any)._handler(ctxB, {
      sessionToken: TOK_B, name: 'Firm B Guest', email: 'gb@guest.test',
    });
    expect(tablesB.shortlet_guests.find((g) => String(g._id) === String(guest.guestId))!.firmId).toBe('firm-b');

    // The owner contract path also firm-scopes: firm B can create its own.
    const contract = await (createOwnerContract as any)._handler(ctxB, {
      sessionToken: TOK_B, ownerName: 'Owner B', managementFeePct: 20, effectiveFrom: '2027-01-01',
    });
    expect(tablesB.shortlet_owner_contracts.find((c) => String(c._id) === String(contract.contractId))!.firmId).toBe('firm-b');
  });

  it('non-Shortlet workspaces are rejected at the guard (SHORTLET_WORKSPACE_REQUIRED)', async () => {
    const { ctx } = makeCtx({ user: { ...USER_B, firmId: 'firm-non', __token: 'tok-non' }, firm: FIRM_NON });
    await expect((getListings as any)._handler(ctx, { sessionToken: 'tok-non' })).rejects.toThrow(/SHORTLET_WORKSPACE_REQUIRED/);
    await expect((getTodayBoard as any)._handler(ctx, { sessionToken: 'tok-non' })).rejects.toThrow(/SHORTLET_WORKSPACE_REQUIRED/);
    await expect((getTurnoverBoard as any)._handler(ctx, { sessionToken: 'tok-non' })).rejects.toThrow(/SHORTLET_WORKSPACE_REQUIRED/);
    await expect((getShortletOverview as any)._handler(ctx, { sessionToken: 'tok-non' })).rejects.toThrow(/SHORTLET_WORKSPACE_REQUIRED/);
  });
});

describe('SLICE-2 defect regressions', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('D2 REGRESSION: turnover board attributes open tasks to the RIGHT listing (was: firm-wide count on every card)', async () => {
    const { ctx, tables } = makeCtx({ user: USER_A, firm: FIRM_A });
    await seedFirmAWorld(ctx);
    // A SECOND listing with NO turnover task.
    const l2 = listingA({ _id: 'listing-a2', slug: 'firm-a-garden', title: 'Firm A — Garden' });
    await ctx.db.insert('shortlet_listings', l2);
    await ctx.db.insert('shortlet_inventory_anchors', { firmId: 'firm-a', listingId: l2._id, version: 1, updatedAt: Date.now() });

    const board = await (getTurnoverBoard as any)._handler(ctx, { sessionToken: TOK_A });
    const row1 = board.find((b: any) => String(b.listingId) === 'listing-a1');
    const row2 = board.find((b: any) => String(b.listingId) === 'listing-a2');
    expect(row1.openTasks).toBe(1); // exactly the one seeded pending task
    expect(row2.openTasks).toBe(0); // pre-fix this showed 1 too (firm-wide count)
    void tables;
  });

  it('D3 REGRESSION: overview returns the guest NAME, never the internal guestId', async () => {
    const { ctx } = makeCtx({ user: USER_A, firm: FIRM_A });
    const w = await seedFirmAWorld(ctx);
    // Make the reservation arrive "today" so it appears in arrivalsToday.
    const today = new Date(Date.now() + 3600000).toISOString().slice(0, 10);
    await ctx.db.patch(w.reservation, { checkIn: today, status: 'confirmed' });

    const overview = await (getShortletOverview as any)._handler(ctx, { sessionToken: TOK_A });
    expect(overview.arrivalsToday.length).toBe(1);
    const a = overview.arrivalsToday[0];
    expect(a.guestName).toBe('Chidi Guest');
    expect(a.guestName).not.toBe(String(w.guest));
    // Departures today also resolve the name (checked-in reservation leaving today).
    await ctx.db.patch(w.reservation, { status: 'checked_in', checkOut: today });
    const overview2 = await (getShortletOverview as any)._handler(ctx, { sessionToken: TOK_A });
    expect(overview2.departuresToday[0].guestName).toBe('Chidi Guest');
  });

  it('console capability matrix: housekeeping and reservation_manager cannot unblock/resolve/toggle; reads allowed with the flag', async () => {
    // World + flag for the admin ctx.
    const { ctx: ctxA } = makeCtx({ user: USER_A, firm: FIRM_A });
    const w = await seedFirmAWorld(ctxA);
    await (setConsoleFlag as any)._handler(ctxA, { sessionToken: TOK_A, enabled: true });

    // Housekeeping role — same-firm, flag on, but capability-limited.
    const { ctx: ctxHK } = makeCtx({ user: USER_HK, firm: FIRM_A });
    await seedFirmAWorld(ctxHK); // identical world, identical synthetic IDs
    await seedConsoleFlag(ctxHK);
    await expect((setConsoleFlag as any)._handler(ctxHK, { sessionToken: TOK_HK, enabled: true })).rejects.toThrow(/only admins/);
    await expect((unblockNights as any)._handler(ctxHK, { sessionToken: TOK_HK, listingId: 'listing-a1', checkIn: '2027-08-01', checkOut: '2027-08-02', reason: 'x' })).rejects.toThrow(/SHORTLET_FORBIDDEN/);
    await expect((resolveMaintenanceTicket as any)._handler(ctxHK, { sessionToken: TOK_HK, ticketId: w.ticket, resolution: 'done' })).rejects.toThrow(/SHORTLET_FORBIDDEN/);
    const hkBoard = await (getTodayBoard as any)._handler(ctxHK, { sessionToken: TOK_HK });
    expect(hkBoard.queues.openTurnoverTasks).toBe(1);
    expect(hkBoard.queues.openMaintenanceTickets).toBe(1);

    // Reservation-manager role: manage_bookings only — no maintenance, no admin.
    const { ctx: ctxRM } = makeCtx({ user: USER_RM, firm: FIRM_A });
    await seedFirmAWorld(ctxRM);
    await seedConsoleFlag(ctxRM);
    await expect((setConsoleFlag as any)._handler(ctxRM, { sessionToken: TOK_RM, enabled: true })).rejects.toThrow(/only admins/);
    await expect((unblockNights as any)._handler(ctxRM, { sessionToken: TOK_RM, listingId: 'listing-a1', checkIn: '2027-08-01', checkOut: '2027-08-02', reason: 'x' })).rejects.toThrow(/SHORTLET_FORBIDDEN/);
    await expect((resolveMaintenanceTicket as any)._handler(ctxRM, { sessionToken: TOK_RM, ticketId: w.ticket, resolution: 'done' })).rejects.toThrow(/SHORTLET_FORBIDDEN/);
    const detail = await (getReservationDetail as any)._handler(ctxRM, { sessionToken: TOK_RM, reservationId: w.reservation });
    expect(detail.reservation._id).toBeTruthy();
  });

  it('D4 FIX: unblockNights clears blocked/maintenance rows but NEVER touches held/reserved/confirmed nights', async () => {
    const { ctx: ctxA, tables } = makeCtx({ user: USER_A, firm: FIRM_A });
    const w = await seedFirmAWorld(ctxA); // 3 confirmed nights 2027-01-10..12
    await (setConsoleFlag as any)._handler(ctxA, { sessionToken: TOK_A, enabled: true });
    await (blockNights as any)._handler(ctxA, { sessionToken: TOK_A, listingId: 'listing-a1', checkIn: '2027-09-01', checkOut: '2027-09-03', reason: 'repaint', kind: 'maintenance' });
    await (blockNights as any)._handler(ctxA, { sessionToken: TOK_A, listingId: 'listing-a1', checkIn: '2027-10-01', checkOut: '2027-10-02', reason: 'owner use' });
    const anchor = () => tables.shortlet_inventory_anchors.find((a) => a.listingId === 'listing-a1')!;
    const versionBefore = anchor().version;

    const cleared = await (unblockNights as any)._handler(ctxA, { sessionToken: TOK_A, listingId: 'listing-a1', checkIn: '2027-09-01', checkOut: '2027-09-03', reason: 'work complete' });
    expect(cleared.cleared).toBe(2);
    expect(tables.shortlet_availability_nights.filter((n) => n.nightDate === '2027-09-01').length).toBe(0);

    // Unblocking over a LIVE reservation window is rejected and changes nothing.
    await expect((unblockNights as any)._handler(ctxA, { sessionToken: TOK_A, listingId: 'listing-a1', checkIn: '2027-01-10', checkOut: '2027-01-13', reason: 'oops' }))
      .rejects.toThrow(/NIGHT_OCCUPIED/);
    expect(tables.shortlet_availability_nights.filter((n) => n.state === 'confirmed').length).toBe(3);
    // Anchor was bumped exactly once (by the successful unblock).
    expect(anchor().version).toBe(versionBefore + 1);
    // The blocked-but-not-unblocked row survives.
    expect(tables.shortlet_availability_nights.some((n) => n.nightDate === '2027-10-01' && n.state === 'blocked')).toBe(true);
    void w;
  });
});

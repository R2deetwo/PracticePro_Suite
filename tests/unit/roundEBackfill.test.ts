/**
 * roundEBackfill.test.ts — the ONE-CLICK firm-level tenancy backfill
 * (owner request 2026-12-18: the Residents roster was EMPTY because the
 * ledger only had rows created after Round E; every pre-ledger sitting
 * resident lived solely in the unit's denormalized fields — the manual
 * per-unit bridge existed but nobody had run it, and nobody should have
 * to run it 20 times).
 *
 * PINNED INVARIANTS:
 *
 * BF(a) AUTH TRUTH: staff-only, firm-scoped — the same requireStaffCaller
 *   quartet as every Round E surface (no session / dead token / portal /
 *   cross-firm).
 *
 * BF(b) IDEMPOTENT: a second run records nothing new — units with an
 *   active ledger row are counted (already_recorded), never duplicated.
 *
 * BF(c) SHAPE-PROOF: standalone property rows AND embedded units are both
 *   walked; the composite unitId the resolver's shape 3 matches is written;
 *   a multi-unit property NEVER bleeds its property-level tenant into the
 *   siblings (only a single-embedded-unit property may fall back).
 *
 * BF(d) VACANT UNITS ARE SKIPPED: no resolvable tenantName on the unit
 *   record → no row, no throw.
 *
 * BF(e) FIRM ISOLATION: a foreign firm's occupied property at any address
 *   is never scanned by another firm's backfill.
 *
 * BF(f) OPEN MAINTENANCE TRUTH: getResidentDirectory reports open tickets
 *   (open | in_progress) with the age of the oldest — closed tickets stop
 *   counting as "open maintenance" (the KPI chip reads openMaintenance now).
 */
import { describe, it, expect, vi } from 'vitest';

import {
  backfillTenanciesFromUnits,
  getResidentDirectory,
} from '../../convex/tenancyLifecycle';
import { hashSessionToken } from '../../convex/sessions';

// ── Fixture-backed mock ctx (Round A/B/D/E harness) ─────────────────────────
type Row = Record<string, any>;

interface Fixtures {
  session?: { token: string; userId: string };
  user?: Row;
  users?: Row[];
  tables?: Record<string, Row[]>;
}

const CMP: Record<string, (a: any, b: any) => boolean> = {
  eq: (a, b) => String(a) === String(b),
  neq: (a, b) => String(a) !== String(b),
};

function makeCtx(fix: Fixtures = {}, overrides: Record<string, any> = {}) {
  const callerUser = fix.user ?? null;
  const sessionRow = fix.session
    ? [{
        tokenHash: hashSessionToken(fix.session.token),
        userId: fix.session.userId,
        userEmail: 'fixture',
        createdAt: Date.now(),
        lastSeenAt: Date.now(),
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      }]
    : [];
  const tables: Record<string, Row[]> = {
    sessions: sessionRow,
    users: [...(callerUser ? [callerUser] : []), ...(fix.users ?? [])],
    tenancies: [],
    maintenance_tickets: [],
    ...(fix.tables ?? {}),
  };
  const writes = { patches: [] as any[], inserts: [] as any[], deletes: [] as any[] };

  const findRows = (table: string, conds: Array<[string, string, any]>) =>
    (tables[table] ?? []).filter((r) => conds.every(([f, op, v]) => {
      const rv = r[f];
      if (rv === undefined) return false;
      return CMP[op](rv, v);
    }));

  const chainFor = (rows: Row[]) => {
    const chain: any = {
      first: async () => (rows[0] ?? null),
      unique: async () => (rows[0] ?? null),
      collect: async () => rows,
      take: async (n: number) => rows.slice(0, n),
      order: (_dir: string) => chain,
      filter: (_fn: any) => chain,
    };
    return chain;
  };

  const db: any = {
    query: (table: string) => ({
      withIndex: (_name: string, fn: (q: any) => any) => {
        const conds: Array<[string, string, any]> = [];
        const q: any = {
          eq: (field: string, value: any) => { conds.push([field, 'eq', value]); return q; },
          lt: (field: string, value: any) => { conds.push([field, 'lt', value]); return q; },
          lte: (field: string, value: any) => { conds.push([field, 'lte', value]); return q; },
          gte: (field: string, value: any) => { conds.push([field, 'gte', value]); return q; },
          gt: (field: string, value: any) => { conds.push([field, 'gt', value]); return q; },
          neq: (field: string, value: any) => { conds.push([field, 'neq', value]); return q; },
        };
        fn(q);
        return chainFor(findRows(table, conds));
      },
      filter: (fn: (q: any) => any) => {
        const conds: Array<[string, any]> = [];
        const q: any = {
          field: (f: string) => f,
          eq: (field: any, value: any) => { conds.push([String(field), value]); return q; },
        };
        try { fn(q); } catch { /* fall through with no conditions */ }
        const rows = (tables[table] ?? []).filter((r) =>
          conds.every(([f, v]) => r[f] !== undefined && String(r[f]) === String(v)));
        return chainFor(rows);
      },
      order: (_dir: string) => chainFor(tables[table] ?? []),
      collect: async () => (tables[table] ?? []),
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
      writes.inserts.push({ table, value });
      const _id = `${table}_${tables[table]?.length ?? 0}_${writes.inserts.length}`;
      (tables[table] = tables[table] ?? []).push({ _id, ...value });
      return _id as any;
    },
    patch: async (id: any, value: any) => {
      writes.patches.push({ id: String(id), value });
      const idStr = String(id);
      for (const rows of Object.values(tables)) {
        const hit = rows.find((r) => String(r._id) === idStr);
        if (hit) Object.assign(hit, value);
      }
      return null;
    },
    delete: async (id: any) => {
      writes.deletes.push(String(id));
      const idStr = String(id);
      for (const rows of Object.values(tables)) {
        const idx = rows.findIndex((r) => String(r._id) === idStr);
        if (idx >= 0) rows.splice(idx, 1);
      }
      return null;
    },
  };

  const ctx: any = {
    db,
    runMutation: vi.fn(async () => ({ success: true })),
    runAction: vi.fn(async () => ({ success: true })),
    runQuery: vi.fn(async () => null),
    scheduler: { runAfter: vi.fn(async () => null) },
    auth: { getUserIdentity: async () => null },
    ...overrides,
  };
  return { ctx, writes, tables };
}

const call = (fn: any, ctx: any, args: any) => (fn as any)._handler(ctx, args);

// ── Standard callers ────────────────────────────────────────────────────────
const ADMIN = { _id: 'u-admin-1', email: 'admin@firm1.com', tokenIdentifier: 'admin@firm1.com', name: 'Ada Admin', role: 'Admin', firmId: 'firm-1' };
const ADMIN_SESSION = { token: 'tok-admin-xyz', userId: 'u-admin-1' };
const FIRM2_ADMIN = { _id: 'u-f2-admin', email: 'admin@firm2.com', tokenIdentifier: 'admin@firm2.com', name: 'Bisi Firm2', role: 'Admin', firmId: 'firm-2' };
const FIRM2_ADMIN_SESSION = { token: 'tok-f2-admin', userId: 'u-f2-admin' };
const TENANT = { _id: 'u-tenant-1', email: 'resident@firm1.com', tokenIdentifier: 'resident@firm1.com', name: 'Tunde Tenant', role: 'Tenant', firmId: 'firm-1' };
const TENANT_SESSION = { token: 'tok-tenant-1', userId: 'u-tenant-1' };
const SITTING_USER = { _id: 'u-sitting-1', email: 'sitting@firm1.com', tokenIdentifier: 'sitting@firm1.com', name: 'Sitting Tenant', role: 'Tenant', firmId: 'firm-1' };

const ADMIN_AUTH = { sessionToken: 'tok-admin-xyz', userEmail: 'admin@firm1.com' };
const FIRM2_AUTH = { sessionToken: 'tok-f2-admin', userEmail: 'admin@firm2.com' };

// ── Property fixtures (the two unit shapes the E1 resolver knows) ───────────
const PROP1_OCCUPIED = {
  _id: 'prop-conv-1',
  id: 'prop-custom-1',
  firmId: 'firm-1',
  address: '12 Marina Rd, Lagos',
  status: 'Occupied',
  contactId: 'owner-1',
  currentTenantId: null,
  tenantId: null,
  rentalDetails: {
    rentAmount: 1200000,
    rentFrequency: 'Annually',
    leaseStart: '2026-01-01',
    leaseEnd: '2026-12-31',
    tenantName: 'Sitting Tenant',
    tenantPhone: '08030000001',
    tenantEmail: 'sitting@firm1.com',
    cautionDeposit: 200000,
  },
  rentPaymentHistory: [],
  trackingTimeline: [],
};
const PROP2_VACANT = {
  _id: 'prop-conv-2',
  id: 'prop-custom-2',
  firmId: 'firm-1',
  address: '14 Marina Rd, Lagos',
  status: 'Vacant',
  currentTenantId: null,
  tenantId: null,
  rentalDetails: { rentAmount: 800000, rentFrequency: 'Annually' },
  rentPaymentHistory: [],
  trackingTimeline: [],
};
// Multi-unit embedded: unit A carries its OWN tenant; unit B is vacant; the
// property-level rentalDetails carries a THIRD name that must NOT bleed.
const PROP4_MULTI_EMBEDDED = {
  _id: 'prop-conv-4',
  id: 'prop-custom-4',
  firmId: 'firm-1',
  address: '22 Ekwe St, Lagos',
  status: 'Partially Occupied',
  currentTenantId: null,
  tenantId: null,
  rentalDetails: { tenantName: 'Ghost Bleed Tenant', rentAmount: 100000, rentFrequency: 'Monthly' },
  units: [
    { id: 'unit-a', unitName: 'Flat A', status: 'Occupied', tenantName: 'Ada Okonkwo', tenantPhone: '08011122233', rentAmount: 500000, rentFrequency: 'Monthly' },
    { id: 'unit-b', unitName: 'Flat B', status: 'Vacant', rentAmount: 600000, rentFrequency: 'Monthly' },
  ],
  rentPaymentHistory: [],
  trackingTimeline: [],
};
// Single embedded unit: the property-level identity IS the unit's (the
// snapshot's unambiguity rule).
const PROP5_SINGLE_EMBEDDED = {
  _id: 'prop-conv-5',
  id: 'prop-custom-5',
  firmId: 'firm-1',
  address: '24 Ekwe St, Lagos',
  status: 'Occupied',
  currentTenantId: null,
  tenantId: null,
  rentalDetails: { tenantName: 'Emeka Single', tenantEmail: 'emeka@firm1.com', rentAmount: 900000, rentFrequency: 'Annually', leaseStart: '2026-03-01' },
  units: [
    { id: 'unit-s', unitName: 'Duplex', status: 'Occupied', rentAmount: 900000 },
  ],
  rentPaymentHistory: [],
  trackingTimeline: [],
};
const FIRM2_PROP_OCCUPIED = {
  _id: 'prop-conv-f2',
  id: 'prop-custom-f2',
  firmId: 'firm-2',
  address: '99 Other St, Abuja',
  status: 'Occupied',
  rentalDetails: { tenantName: 'Firm Two Tenant', rentAmount: 700000, rentFrequency: 'Annually' },
  rentPaymentHistory: [],
  trackingTimeline: [],
};

const firm1Props = () => [
  { ...PROP1_OCCUPIED, rentalDetails: { ...PROP1_OCCUPIED.rentalDetails }, trackingTimeline: [] },
  { ...PROP2_VACANT, rentalDetails: { ...PROP2_VACANT.rentalDetails }, trackingTimeline: [] },
  { ...PROP4_MULTI_EMBEDDED, rentalDetails: { ...PROP4_MULTI_EMBEDDED.rentalDetails }, units: PROP4_MULTI_EMBEDDED.units.map((u: any) => ({ ...u })), trackingTimeline: [] },
  { ...PROP5_SINGLE_EMBEDDED, rentalDetails: { ...PROP5_SINGLE_EMBEDDED.rentalDetails }, units: PROP5_SINGLE_EMBEDDED.units.map((u: any) => ({ ...u })), trackingTimeline: [] },
];

const backfillArgs = () => ({ ...ADMIN_AUTH, firmId: 'firm-1' });

describe('backfillTenanciesFromUnits — BF(a) auth truth', () => {
  it('refuses an unauthenticated caller', async () => {
    const { ctx } = makeCtx({ user: ADMIN, tables: { properties: firm1Props() } });
    await expect(call(backfillTenanciesFromUnits, ctx, { firmId: 'firm-1' }))
      .rejects.toThrow(/Unauthenticated: a verified session is required/);
  });

  it('refuses a dead session token', async () => {
    const { ctx } = makeCtx({ user: ADMIN, tables: { properties: firm1Props() } });
    await expect(call(backfillTenanciesFromUnits, ctx, { ...ADMIN_AUTH, firmId: 'firm-1', sessionToken: 'tok-dead-1' }))
      .rejects.toThrow(/the session token is invalid/);
  });

  it('refuses a portal user (Tenant role)', async () => {
    const { ctx } = makeCtx({
      user: TENANT,
      session: TENANT_SESSION,
      tables: { properties: firm1Props() },
    });
    await expect(call(backfillTenanciesFromUnits, ctx, { sessionToken: 'tok-tenant-1', userEmail: 'resident@firm1.com', firmId: 'firm-1' }))
      .rejects.toThrow(/Portal users do not have access/i);
  });

  it('refuses a firm mismatch (staff touching another firm)', async () => {
    const { ctx } = makeCtx({ user: ADMIN, session: ADMIN_SESSION, tables: { properties: firm1Props() } });
    await expect(call(backfillTenanciesFromUnits, ctx, { ...ADMIN_AUTH, firmId: 'firm-2' }))
      .rejects.toThrow(/different firm/i);
  });
});

describe('backfillTenanciesFromUnits — BF(c)/(d) shape-proof registration', () => {
  it('registers the standalone occupied unit with its lease terms + resolves the portal user', async () => {
    const { ctx, tables, writes } = makeCtx({
      user: ADMIN,
      session: ADMIN_SESSION,
      users: [SITTING_USER],
      tables: { properties: firm1Props() },
    });
    const res = await call(backfillTenanciesFromUnits, ctx, backfillArgs());
    expect(res.recorded).toBe(3); // standalone + embedded A + single embedded
    expect(res.vacant).toBe(2); // PROP2_VACANT + embedded Flat B
    expect(res.alreadyRecorded).toBe(0);

    const rows = tables.tenancies;
    const standalone = rows.find((r) => r.unitId === 'prop-custom-1');
    expect(standalone).toBeTruthy();
    expect(standalone!.tenantName).toBe('Sitting Tenant');
    expect(standalone!.tenantEmail).toBe('sitting@firm1.com');
    expect(standalone!.tenantUserId).toBe('u-sitting-1'); // resolved via userByEmail
    expect(standalone!.status).toBe('active');
    expect(standalone!.startDate).toBe('2026-01-01');
    expect(standalone!.endDate).toBe('2026-12-31');
    expect(standalone!.rentAmount).toBe(1200000);
    expect(standalone!.paymentFrequency).toBe('Annually');
    expect(standalone!.source).toBe('record_existing');
    expect(standalone!.unitKey).toBe('prop-conv-1');

    // The property timeline records how the row came to exist.
    const timelinePatch = writes.patches.find((p) => p.id === 'prop-conv-1');
    expect(timelinePatch).toBeTruthy();
    expect(String(timelinePatch.value.trackingTimeline.at(-1).description)).toContain('backfilled from the unit record');

    // Sample reports what happened, for the toast.
    expect(res.sample.some((s: any) => s.unitLabel.includes('12 Marina'))).toBe(true);
  });

  it('NEVER bleeds a multi-unit property-level tenant into the siblings; writes the composite unitId', async () => {
    const { ctx, tables } = makeCtx({
      user: ADMIN,
      session: ADMIN_SESSION,
      tables: { properties: firm1Props() },
    });
    const res = await call(backfillTenanciesFromUnits, ctx, backfillArgs());

    const flatA = tables.tenancies.find((r) => r.unitKey === 'prop-conv-4_unit-a');
    expect(flatA).toBeTruthy();
    expect(flatA!.tenantName).toBe('Ada Okonkwo'); // the unit's own identity
    expect(flatA!.unitId).toBe('prop-custom-4_unit-a'); // resolver shape 3

    const flatB = tables.tenancies.find((r) => r.unitKey === 'prop-conv-4_unit-b');
    expect(flatB).toBeUndefined(); // vacant — skipped
    expect(tables.tenancies.some((r) => r.tenantName === 'Ghost Bleed Tenant')).toBe(false); // no bleed
    expect(res.vacant).toBeGreaterThanOrEqual(1);
  });

  it('a single embedded unit inherits the property-level identity (unambiguity rule)', async () => {
    const { ctx, tables } = makeCtx({
      user: ADMIN,
      session: ADMIN_SESSION,
      users: [{ _id: 'u-emeka', email: 'emeka@firm1.com', tokenIdentifier: 'emeka@firm1.com', role: 'Tenant', firmId: 'firm-1' }],
      tables: { properties: firm1Props() },
    });
    await call(backfillTenanciesFromUnits, ctx, backfillArgs());
    const duplex = tables.tenancies.find((r) => r.unitKey === 'prop-conv-5_unit-s');
    expect(duplex).toBeTruthy();
    expect(duplex!.tenantName).toBe('Emeka Single');
    expect(duplex!.startDate).toBe('2026-03-01');
    expect(duplex!.tenantUserId).toBe('u-emeka');
  });

  it('skips vacant units without throwing', async () => {
    const { ctx, tables } = makeCtx({
      user: ADMIN,
      session: ADMIN_SESSION,
      tables: { properties: [{ ...PROP2_VACANT, rentalDetails: { ...PROP2_VACANT.rentalDetails } }] },
    });
    const res = await call(backfillTenanciesFromUnits, ctx, backfillArgs());
    expect(res.scanned).toBe(1);
    expect(res.vacant).toBe(1);
    expect(res.recorded).toBe(0);
    expect(tables.tenancies).toHaveLength(0);
  });
});

describe('backfillTenanciesFromUnits — BF(b) idempotency + BF(e) firm isolation', () => {
  it('a unit with an active ledger row is counted, never duplicated', async () => {
    const { ctx, tables } = makeCtx({
      user: ADMIN,
      session: ADMIN_SESSION,
      tables: {
        properties: firm1Props(),
        tenancies: [{
          _id: 't-existing',
          firmId: 'firm-1',
          unitKey: 'prop-conv-1', // the standalone unit already has its row
          tenantName: 'Sitting Tenant',
          status: 'active',
          startDate: '2026-01-01',
        }],
      },
    });
    const res = await call(backfillTenanciesFromUnits, ctx, backfillArgs());
    expect(res.alreadyRecorded).toBe(1);
    expect(res.recorded).toBe(2);
    expect(tables.tenancies.filter((r) => r.unitKey === 'prop-conv-1')).toHaveLength(1);
  });

  it('a second run records nothing new (idempotent)', async () => {
    const { ctx } = makeCtx({
      user: ADMIN,
      session: ADMIN_SESSION,
      users: [SITTING_USER],
      tables: { properties: firm1Props() },
    });
    const first = await call(backfillTenanciesFromUnits, ctx, backfillArgs());
    expect(first.recorded).toBe(3);
    const second = await call(backfillTenanciesFromUnits, ctx, backfillArgs());
    expect(second.recorded).toBe(0);
    expect(second.alreadyRecorded).toBe(3);
    expect(second.vacant).toBe(2);
  });

  it("never scans another firm's properties — each firm backfills only its own units", async () => {
    const { ctx } = makeCtx({
      user: ADMIN,
      session: ADMIN_SESSION,
      tables: {
        properties: [...firm1Props(), { ...FIRM2_PROP_OCCUPIED, rentalDetails: { ...FIRM2_PROP_OCCUPIED.rentalDetails } }],
      },
    });
    // firm-1's run: the firm-2 property is invisible to the by_firm scan.
    // Scanned counts UNITS: 2 standalone + 2 embedded + 1 single-embedded = 5.
    const firm1Run = await call(backfillTenanciesFromUnits, ctx, backfillArgs());
    expect(firm1Run.scanned).toBe(5);
    expect(firm1Run.recorded).toBe(3);

    // firm-2's run: records ONLY the firm-2 property.
    const { ctx: ctx2 } = makeCtx({
      user: FIRM2_ADMIN,
      session: FIRM2_ADMIN_SESSION,
      tables: {
        properties: [...firm1Props(), { ...FIRM2_PROP_OCCUPIED, rentalDetails: { ...FIRM2_PROP_OCCUPIED.rentalDetails } }],
      },
    });
    const firm2Run = await call(backfillTenanciesFromUnits, ctx2, { ...FIRM2_AUTH, firmId: 'firm-2' });
    expect(firm2Run.scanned).toBe(1);
    expect(firm2Run.recorded).toBe(1);
  });
});

describe('getResidentDirectory — BF(f) open maintenance truth', () => {
  const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString();

  it('counts only open/in_progress tickets and reports the oldest age', async () => {
    const { ctx } = makeCtx({
      user: ADMIN,
      session: ADMIN_SESSION,
      tables: {
        properties: firm1Props(),
        tenancies: [{
          _id: 't-1', firmId: 'firm-1', unitKey: 'prop-conv-1', tenantName: 'Sitting Tenant',
          tenantEmail: 'sitting@firm1.com', tenantUserId: 'u-sitting-1', status: 'active', startDate: '2026-01-01',
        }],
        maintenance_tickets: [
          { _id: 'mt-open-old', firmId: 'firm-1', tenantName: 'Sitting Tenant', status: 'open', createdAt: day(30) },
          { _id: 'mt-progress', firmId: 'firm-1', tenantName: 'Sitting Tenant', status: 'in_progress', createdAt: day(5) },
          { _id: 'mt-resolved', firmId: 'firm-1', tenantName: 'Sitting Tenant', status: 'resolved', createdAt: day(2) },
        ],
      },
    });
    const dir = await call(getResidentDirectory, ctx, { ...ADMIN_AUTH, firmId: 'firm-1' });
    expect(dir.residents).toHaveLength(1);
    const r = dir.residents[0];
    expect(r.totals.maintenanceCount).toBe(3); // ALL tickets (pinned legacy semantics)
    expect(r.openMaintenance.count).toBe(2); // open + in_progress only
    expect(r.openMaintenance.oldestDays).toBeGreaterThanOrEqual(29);
    expect(r.openMaintenance.oldestDays).toBeLessThanOrEqual(31);
  });

  it('a resident with no tickets reports a zero open count', async () => {
    const { ctx } = makeCtx({
      user: ADMIN,
      session: ADMIN_SESSION,
      tables: {
        properties: firm1Props(),
        tenancies: [{
          _id: 't-1', firmId: 'firm-1', unitKey: 'prop-conv-1', tenantName: 'Sitting Tenant', status: 'active', startDate: '2026-01-01',
        }],
        maintenance_tickets: [],
      },
    });
    const dir = await call(getResidentDirectory, ctx, { ...ADMIN_AUTH, firmId: 'firm-1' });
    expect(dir.residents[0].openMaintenance).toEqual({ count: 0, oldestDays: null });
  });
});

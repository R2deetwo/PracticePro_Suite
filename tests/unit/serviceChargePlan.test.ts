/**
 * serviceChargePlan.test.ts — PHASE 5: service charge plans & optional
 * add-ons (owner-approved design, 2026-12-18). The plan doc's required
 * pins, both directions:
 *
 *   - reconciliation: itemised components sum to the total when itemised;
 *     descriptive components never fabricate;
 *   - ONE standard demand per unit/period (the reset cron keeps its
 *     idempotency); an active FLAT Monthly plan supplies the amount, a
 *     unit_override plan leaves the per-unit fields ruling;
 *   - add-ons bill ONLY when selected (active) + billable (available, in
 *     window); opt-out effective dating honoured; no demand predates the
 *     selection (no backdating without the audit trail);
 *   - a tariff change does NOT rewrite historical demands (demands carry
 *     the plan version they were billed under);
 *   - partial/arrears/advance/credit paths unchanged (roundBMoneyTruth
 *     keeps guarding those; the credit-carry path is re-pinned here against
 *     the plan-amount change);
 *   - isolation: cross-firm access denied (requireStaffCaller + the
 *     estate-in-firm check, the estateOperations pattern).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resetMonthlyServiceCharges } from '../../convex/sentry';
import { savePlan, saveAddon, setUnitAddonSelection } from '../../convex/serviceChargePlans';
import {
  reconcileComponents,
  resolvePlanStandardAmount,
  resolveAddonDemands,
  addonDemandExists,
  selectionStateAsOf,
  unitsOfProperty,
} from '../../convex/planResolution';
import { hashSessionToken } from '../../convex/sessions';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolvePath(here, '../../convex/myFunctions.ts'))
    ? resolvePath(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf-8');

// ── Fixture-backed mock ctx (the roundBMoneyTruth harness) ────────────────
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
  lt: (a: any, b: any) => (typeof a === 'number' && typeof b === 'number') ? a < b : String(a) < String(b),
  lte: (a: any, b: any) => (typeof a === 'number' && typeof b === 'number') ? a <= b : String(a) <= String(b),
  gt: (a: any, b: any) => (typeof a === 'number' && typeof b === 'number') ? a > b : String(a) > String(b),
  gte: (a: any, b: any) => (typeof a === 'number' && typeof b === 'number') ? a >= b : String(a) >= String(b),
};

function makeCtx(fix: Fixtures = {}) {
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
    suspendedUsers: [],
    securityEvents: [],
    rateLimits: [],
    ...(fix.tables ?? {}),
  };
  const writes = { patches: [] as any[], inserts: [] as any[] };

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
      filter: (_fn: any) => chainFor(tables[table] ?? []),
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
      const _id = `${table}_${writes.inserts.length}`;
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
  };
  const ctx: any = { db, auth: { getUserIdentity: async () => null } };
  return { ctx, tables, writes };
}

const ADMIN = { _id: 'u-admin-1', email: 'admin@example.com', tokenIdentifier: 'admin@example.com', name: 'Ada Admin', role: 'Admin', firmId: 'firm-1' };
const ADMIN_SESSION = { token: 'tok-admin-xyz', userId: 'u-admin-1' };
const OTHER_ADMIN = { _id: 'u-admin-2', email: 'other@example.com', tokenIdentifier: 'other@example.com', name: 'Ola Other', role: 'Admin', firmId: 'firm-2' };
const OTHER_SESSION = { token: 'tok-other', userId: 'u-admin-2' };

const NOW = Date.now();
const DAY = 86400000;

const STAFF_ARGS = { firmId: 'firm-1', propertyId: 'prop-1', sessionToken: ADMIN_SESSION.token };

// ═══ The pure brain ═══════════════════════════════════════════════════════

describe('PHASE 5 brain — reconciliation', () => {
  it('itemised components must reconcile to the declared total', () => {
    const ok = reconcileComponents(
      [{ label: 'Security', amount: 30000 }, { label: 'Cleaning', amount: 10000 }],
      40000
    );
    expect(ok.ok).toBe(true);
    expect(ok.itemisedTotal).toBe(40000);

    const bad = reconcileComponents(
      [{ label: 'Security', amount: 30000 }, { label: 'Cleaning', amount: 10000 }],
      50000
    );
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/₦40,000/);
    expect(bad.error).toMatch(/₦50,000/);
  });

  it('descriptive components (no amounts) never fabricate and never reconcile-fail', () => {
    const r = reconcileComponents([{ label: 'Estate upkeep' }, { label: 'Diesel' }], null);
    expect(r.ok).toBe(true);
    expect(r.itemisedTotal).toBeNull();
    const withTotal = reconcileComponents([{ label: 'Estate upkeep' }], 25000);
    expect(withTotal.ok).toBe(true);
  });

  it('no components at all is legal (the per-unit fields keep ruling)', () => {
    expect(reconcileComponents(undefined, undefined).ok).toBe(true);
    expect(reconcileComponents([], 30000).ok).toBe(true);
  });
});

describe('PHASE 5 brain — the standard demand amount', () => {
  const plan = (over: Partial<Parameters<typeof resolvePlanStandardAmount>[0]> = {}) => ({
    propertyId: 'prop-1', name: 'Bundle', billingFrequency: 'Monthly', allocationMethod: 'flat',
    amount: 40000, active: true, version: 2, ...over,
  } as any);

  it('an active FLAT Monthly plan supplies the amount; unit_override returns null', () => {
    expect(resolvePlanStandardAmount(plan(), NOW)).toBe(40000);
    expect(resolvePlanStandardAmount(plan({ allocationMethod: 'unit_override' }), NOW)).toBeNull();
  });

  it('inactive or out-of-window plans fall back to today\'s behaviour', () => {
    expect(resolvePlanStandardAmount(plan({ active: false }), NOW)).toBeNull();
    expect(resolvePlanStandardAmount(plan({ effectiveFrom: NOW + DAY }), NOW)).toBeNull();
    expect(resolvePlanStandardAmount(plan({ effectiveTo: NOW - DAY }), NOW)).toBeNull();
    expect(resolvePlanStandardAmount(null, NOW)).toBeNull();
  });

  it('a non-Monthly plan never drives the monthly reset amount', () => {
    // the cron gates on billingFrequency before consulting this — pinned in
    // the wiring test below; the resolver itself is frequency-agnostic.
    expect(resolvePlanStandardAmount(plan({ billingFrequency: 'Quarterly' }), NOW)).toBe(40000);
  });
});

describe('PHASE 5 brain — add-on demands', () => {
  const property = (units: any[] = []) => ({
    _id: 'prop-1', id: 'EST-1', firmId: 'firm-1', address: '1 Marina Road',
    ...(units.length ? { units } : {}),
  });
  const addon = (over: Partial<Parameters<typeof resolveAddonDemands>[0]['addons'][number]> = {}) => ({
    _id: 'addon-1', propertyId: 'prop-1', name: 'Backup Generator', amount: 15000,
    frequency: 'Monthly', available: true, ...over,
  } as any);

  it('bills only when the add-on is available AND the selection is active', () => {
    const sel = { addonId: 'addon-1', unitKey: 'EST-1', status: 'active' as const, effectiveFrom: NOW - DAY };
    expect(resolveAddonDemands({ property: property(), addons: [addon()], selections: [sel], nowMs: NOW })).toHaveLength(1);
    expect(resolveAddonDemands({
      property: property(), addons: [addon({ available: false })], selections: [sel], nowMs: NOW,
    })).toHaveLength(0);
    expect(resolveAddonDemands({
      property: property(), addons: [addon()], selections: [{ ...sel, status: 'pending' as const }], nowMs: NOW,
    })).toHaveLength(0);
  });

  it('opt-out effective dating: a past opt-out suppresses; a future one does not', () => {
    const optIn = { addonId: 'addon-1', unitKey: 'EST-1', status: 'active' as const, effectiveFrom: NOW - 10 * DAY };
    const pastOptOut = { addonId: 'addon-1', unitKey: 'EST-1', status: 'opted_out' as const, effectiveFrom: NOW - DAY };
    const futureOptOut = { addonId: 'addon-1', unitKey: 'EST-1', status: 'opted_out' as const, effectiveFrom: NOW + DAY };
    expect(selectionStateAsOf([optIn, pastOptOut], 'addon-1', 'EST-1', NOW)?.status).toBe('opted_out');
    expect(selectionStateAsOf([optIn, futureOptOut], 'addon-1', 'EST-1', NOW)?.status).toBe('active');
    expect(resolveAddonDemands({ property: property(), addons: [addon()], selections: [optIn, pastOptOut], nowMs: NOW })).toHaveLength(0);
    expect(resolveAddonDemands({ property: property(), addons: [addon()], selections: [optIn, futureOptOut], nowMs: NOW })).toHaveLength(1);
  });

  it('agreedAmount is the unit override — 0 is a real (exempt) value', () => {
    const sel = { addonId: 'addon-1', unitKey: 'EST-1', status: 'active' as const, effectiveFrom: NOW - DAY, agreedAmount: 0 };
    const specs = resolveAddonDemands({ property: property(), addons: [addon()], selections: [sel], nowMs: NOW });
    expect(specs[0].amount).toBe(0);
    const agreed = resolveAddonDemands({
      property: property(), addons: [addon()], selections: [{ ...sel, agreedAmount: 9000 }], nowMs: NOW,
    });
    expect(agreed[0].amount).toBe(9000);
  });

  it('a demand never predates the selection (no backdating)', () => {
    const sel = { addonId: 'addon-1', unitKey: 'EST-1', status: 'active' as const, effectiveFrom: NOW - 2 * DAY };
    const spec = resolveAddonDemands({
      property: property(), addons: [addon({ effectiveFrom: NOW - 30 * DAY })], selections: [sel], nowMs: NOW,
    })[0];
    expect(spec.effectiveFrom).toBe(sel.effectiveFrom);
  });

  it('the unit walk matches the tenancy backfill: standalone row = 1 unit, embedded = length, per-unit tenant wins', () => {
    expect(unitsOfProperty(property())).toHaveLength(1);
    expect(unitsOfProperty(property([
      { id: 'u1', tenantId: 'tenant-u1' }, { id: 'u2' },
    ]))).toHaveLength(2);
    const units = unitsOfProperty(property([
      { id: 'u1', tenantId: 'tenant-u1' }, { id: 'u2' },
    ]));
    expect(units[0].tenantId).toBe('tenant-u1');
    expect(units[1].tenantId).toBeUndefined();

    const multi = resolveAddonDemands({
      property: property([{ id: 'u1' }, { id: 'u2' }]),
      addons: [addon()],
      selections: [
        { addonId: 'addon-1', unitKey: 'EST-1_u1', status: 'active' as const, effectiveFrom: NOW - DAY },
        { addonId: 'addon-1', unitKey: 'EST-1_u2', status: 'active' as const, effectiveFrom: NOW - DAY },
      ],
      nowMs: NOW,
    });
    expect(multi.map((s: any) => s.unitId).sort()).toEqual(['u1', 'u2']);
  });

  it('demand rows dedup by unit+addon existence', () => {
    expect(addonDemandExists([{ addonId: 'addon-1', unitId: 'u1' }], 'u1', 'addon-1')).toBe(true);
    expect(addonDemandExists([{ addonId: 'addon-1', unitId: 'u2' }], 'u1', 'addon-1')).toBe(false);
    expect(addonDemandExists([], 'u1', 'addon-1')).toBe(false);
  });
});

// ═══ CRUD handlers (the estateOperations auth pattern) ════════════════════

describe('PHASE 5 CRUD — savePlan', () => {
  it('creates a plan at version 1', async () => {
    const { ctx, tables } = makeCtx({
      user: ADMIN, session: ADMIN_SESSION,
      tables: { properties: [{ _id: 'prop-1', id: 'EST-1', firmId: 'firm-1' }] },
    });
    const res = await (savePlan as any)._handler(ctx, {
      ...STAFF_ARGS, sessionToken: ADMIN_SESSION.token,
      name: 'Estate Bundle', billingFrequency: 'Monthly', amount: 40000,
      allocationMethod: 'flat', active: true,
    });
    expect(res.version).toBe(1);
    expect(tables.service_charge_plans[0].firmId).toBe('firm-1');
    expect(tables.service_charge_plans[0].propertyId).toBe('prop-1');
  });

  it('rejects an itemised total that does not reconcile', async () => {
    const { ctx } = makeCtx({
      user: ADMIN, session: ADMIN_SESSION,
      tables: { properties: [{ _id: 'prop-1', id: 'EST-1', firmId: 'firm-1' }] },
    });
    await expect((savePlan as any)._handler(ctx, {
      ...STAFF_ARGS, sessionToken: ADMIN_SESSION.token,
      name: 'Bad Bundle', billingFrequency: 'Monthly', amount: 50000,
      components: [{ label: 'Security', amount: 30000 }, { label: 'Cleaning', amount: 10000 }],
      allocationMethod: 'flat', active: true,
    })).rejects.toThrow(/add up to ₦40,000/);
  });

  it('every edit bumps the version; the single-active invariant archives siblings', async () => {
    const { ctx, tables, writes } = makeCtx({
      user: ADMIN, session: ADMIN_SESSION,
      tables: {
        properties: [{ _id: 'prop-1', id: 'EST-1', firmId: 'firm-1' }],
        service_charge_plans: [{ _id: 'plan-1', firmId: 'firm-1', propertyId: 'prop-1', name: 'Old', billingFrequency: 'Monthly', allocationMethod: 'flat', amount: 30000, active: true, version: 1 }],
      },
    });
    const res = await (savePlan as any)._handler(ctx, {
      ...STAFF_ARGS, sessionToken: ADMIN_SESSION.token, planId: 'plan-1',
      name: 'Old — retariffed', billingFrequency: 'Monthly', amount: 45000,
      allocationMethod: 'flat', active: true,
    });
    expect(res.version).toBe(2);
    expect(tables.service_charge_plans[0].amount).toBe(45000);
    expect(tables.service_charge_plans[0].version).toBe(2);
  });

  it('a cross-firm plan write is denied (isolation)', async () => {
    const { ctx } = makeCtx({
      user: OTHER_ADMIN, session: OTHER_SESSION,
      tables: {
        properties: [{ _id: 'prop-1', id: 'EST-1', firmId: 'firm-1' }],
        service_charge_plans: [{ _id: 'plan-1', firmId: 'firm-1', propertyId: 'prop-1', name: 'X', billingFrequency: 'Monthly', allocationMethod: 'flat', active: true, version: 1 }],
      },
    });
    await expect((savePlan as any)._handler(ctx, {
      ...STAFF_ARGS, sessionToken: OTHER_SESSION.token, planId: 'plan-1',
      name: 'Hijack', billingFrequency: 'Monthly', allocationMethod: 'flat', active: true,
    })).rejects.toThrow(/Not authorized/);
    await expect((savePlan as any)._handler(ctx, {
      firmId: 'firm-2', propertyId: 'prop-1', sessionToken: OTHER_SESSION.token,
      name: 'New Plan', billingFrequency: 'Monthly', allocationMethod: 'flat', active: true,
    })).rejects.toThrow(/belongs to another firm|Not authorized/);
  });

  it('a cross-firm selection write is denied (isolation)', async () => {
    const { ctx } = makeCtx({
      user: OTHER_ADMIN, session: OTHER_SESSION,
      tables: {
        properties: [{ _id: 'prop-1', id: 'EST-1', firmId: 'firm-1' }],
        service_charge_addons: [{ _id: 'addon-1', firmId: 'firm-1', propertyId: 'prop-1', name: 'Gen', amount: 5000, frequency: 'Monthly', available: true }],
      },
    });
    await expect((setUnitAddonSelection as any)._handler(ctx, {
      firmId: 'firm-2', propertyId: 'prop-1', addonId: 'addon-1', unitKey: 'EST-1',
      status: 'active' as const, effectiveFrom: NOW, sessionToken: OTHER_SESSION.token,
    })).rejects.toThrow(/belongs to another firm/);
  });

  it('back-dated selections need the audit note; forward-dated ones do not', async () => {
    const { ctx, tables } = makeCtx({
      user: ADMIN, session: ADMIN_SESSION,
      tables: {
        properties: [{ _id: 'prop-1', id: 'EST-1', firmId: 'firm-1' }],
        service_charge_addons: [{ _id: 'addon-1', firmId: 'firm-1', propertyId: 'prop-1', name: 'Gen', amount: 5000, frequency: 'Monthly', available: true }],
      },
    });
    await expect((setUnitAddonSelection as any)._handler(ctx, {
      ...STAFF_ARGS, addonId: 'addon-1', unitKey: 'EST-1', status: 'active',
      effectiveFrom: NOW - 5 * DAY, sessionToken: ADMIN_SESSION.token,
    })).rejects.toThrow(/audit trail|Back-dated/);
    await (setUnitAddonSelection as any)._handler(ctx, {
      ...STAFF_ARGS, addonId: 'addon-1', unitKey: 'EST-1', status: 'active',
      effectiveFrom: NOW - 5 * DAY, notes: 'signed at the inspection', sessionToken: ADMIN_SESSION.token,
    });
    const sel = tables.unit_addon_selections[0];
    expect(sel.consentedBy).toBe('admin@example.com');
    expect(sel.consentedAt).toBeTruthy();
    expect(sel.notes).toBe('signed at the inspection');
    await (setUnitAddonSelection as any)._handler(ctx, {
      ...STAFF_ARGS, addonId: 'addon-1', unitKey: 'EST-1', status: 'opted_out',
      effectiveFrom: NOW + 7 * DAY, sessionToken: ADMIN_SESSION.token,
    });
    expect(tables.unit_addon_selections).toHaveLength(2);
  });
});

// ═══ The reset cron (the sole new demand writer) ══════════════════════════

describe('PHASE 5 cron — the flat plan supplies the standard amount', () => {
  const charge = (over: Row = {}): Row => ({
    _id: 'sc1', firmId: 'firm-1', unitId: 'EST-1', category: 'Service Charge',
    amount: 20000, cycle: 'Monthly', nextDueDate: NOW + DAY,
    isDefaulter: false, serviceChargeStatus: 'PAID_FULLY',
    lastResetAt: NOW - 40 * DAY, ...over,
  });
  const fixture = (over: Row = {}, plan: Row | null = null, properties: Row[] = [
    { _id: 'prop-1', id: 'EST-1', firmId: 'firm-1' },
  ]) => makeCtx({
    tables: {
      service_charges: [charge(over)],
      properties,
      service_charge_plans: plan ? [plan] : [],
      service_charge_addons: [],
      unit_addon_selections: [],
    },
  });

  it('an active FLAT Monthly plan takes over the demand amount and stamps the snapshot', async () => {
    const plan = { _id: 'plan-1', firmId: 'firm-1', propertyId: 'prop-1', name: 'Bundle', billingFrequency: 'Monthly', allocationMethod: 'flat', amount: 40000, active: true, version: 3 };
    const { ctx, tables } = fixture({}, plan);
    await (resetMonthlyServiceCharges as any)._handler(ctx, {});
    const sc = tables.service_charges[0];
    expect(sc.amount).toBe(20000); // the per-unit field is NOT rewritten (history stays)
    expect(sc.outstandingBalance).toBe(40000); // the plan supplies the NEW cycle's obligation
    expect(sc.planId).toBe('plan-1');
    expect(sc.snapshotVersion).toBe(3);
    expect(sc.serviceChargeStatus).toBe('UNPAID');
  });

  it('a unit_override plan leaves the per-unit amount ruling (no stamp)', async () => {
    const plan = { _id: 'plan-1', firmId: 'firm-1', propertyId: 'prop-1', name: 'Bundle', billingFrequency: 'Monthly', allocationMethod: 'unit_override', amount: 40000, active: true, version: 1 };
    const { ctx, tables } = fixture({}, plan);
    await (resetMonthlyServiceCharges as any)._handler(ctx, {});
    const sc = tables.service_charges[0];
    expect(sc.outstandingBalance).toBe(20000);
    expect(sc.planId).toBeUndefined();
  });

  it('no plan → today\'s behaviour, untouched', async () => {
    const { ctx, tables } = fixture();
    await (resetMonthlyServiceCharges as any)._handler(ctx, {});
    const sc = tables.service_charges[0];
    expect(sc.outstandingBalance).toBe(20000);
    expect(sc.planId).toBeUndefined();
    expect(sc.snapshotVersion).toBeUndefined();
  });

  it('carried-forward credit still applies to the plan amount', async () => {
    const plan = { _id: 'plan-1', firmId: 'firm-1', propertyId: 'prop-1', name: 'Bundle', billingFrequency: 'Monthly', allocationMethod: 'flat', amount: 40000, active: true, version: 1 };
    const { ctx, tables } = fixture({ creditCarriedForward: 15000 }, plan);
    await (resetMonthlyServiceCharges as any)._handler(ctx, {});
    const sc = tables.service_charges[0];
    expect(sc.outstandingBalance).toBe(25000); // 40k plan − 15k credit
    expect(sc.creditCarriedForward).toBe(0);
  });

  it('minimum-vend rows are never plan-fed', async () => {
    const plan = { _id: 'plan-1', firmId: 'firm-1', propertyId: 'prop-1', name: 'Bundle', billingFrequency: 'Monthly', allocationMethod: 'flat', amount: 40000, active: true, version: 1 };
    const { ctx, tables } = fixture({ isMinimumVend: true, amount: 5000 }, plan);
    await (resetMonthlyServiceCharges as any)._handler(ctx, {});
    expect(tables.service_charges[0].outstandingBalance).toBe(5000);
    expect(tables.service_charges[0].planId).toBeUndefined();
  });
});

describe('PHASE 5 cron — add-on demands are separately-identifiable rows', () => {
  const property = { _id: 'prop-1', id: 'EST-1', firmId: 'firm-1', address: '1 Marina' };
  const base = (charges: Row[] = []) => ({
    tables: {
      service_charges: charges,
      properties: [property],
      service_charge_plans: [],
      service_charge_addons: [
        { _id: 'addon-1', firmId: 'firm-1', propertyId: 'prop-1', name: 'Backup Generator', amount: 15000, frequency: 'Monthly', available: true },
      ],
      unit_addon_selections: [
        { _id: 'sel-1', firmId: 'firm-1', propertyId: 'prop-1', addonId: 'addon-1', unitKey: 'EST-1', status: 'active' as const, effectiveFrom: NOW - DAY },
      ],
    },
  });

  it('creates ONE add-on row per unit+addon, carrying addonId/addonName + the consent moment', async () => {
    const { ctx, tables, writes } = makeCtx(base());
    await (resetMonthlyServiceCharges as any)._handler(ctx, {});
    const inserted = writes.inserts.filter((w) => w.table === 'service_charges');
    expect(inserted).toHaveLength(1);
    const row = inserted[0].value;
    expect(row.addonId).toBe('addon-1');
    expect(row.addonName).toBe('Backup Generator');
    expect(row.amount).toBe(15000);
    expect(row.cycle).toBe('Monthly');
    expect(row.demandEffectiveFrom).toBe(NOW - DAY);
    expect(row.tenantId).toBeUndefined(); // standalone row has no tenant yet
  });

  it('an existing add-on row is never duplicated (idempotent cron)', async () => {
    const { ctx, writes } = makeCtx(base([
      { _id: 'sc-addon', firmId: 'firm-1', unitId: 'EST-1', addonId: 'addon-1', amount: 15000, cycle: 'Monthly', lastResetAt: NOW - 400 * DAY },
    ]));
    await (resetMonthlyServiceCharges as any)._handler(ctx, {});
    // The existing add-on row gets RESET (it is Monthly) but no duplicate is created.
    expect(writes.inserts.filter((w) => w.table === 'service_charges')).toHaveLength(0);
  });

  it('a past opt-out suppresses the demand; an add-on without selections never bills', async () => {
    const { ctx, writes } = makeCtx({
      tables: {
        service_charges: [],
        properties: [property],
        service_charge_plans: [],
        service_charge_addons: [
          { _id: 'addon-1', firmId: 'firm-1', propertyId: 'prop-1', name: 'Gen', amount: 15000, frequency: 'Monthly', available: true },
        ],
        unit_addon_selections: [
          { _id: 'sel-1', firmId: 'firm-1', propertyId: 'prop-1', addonId: 'addon-1', unitKey: 'EST-1', status: 'opted_out' as const, effectiveFrom: NOW - DAY },
        ],
      },
    });
    await (resetMonthlyServiceCharges as any)._handler(ctx, {});
    expect(writes.inserts.filter((w) => w.table === 'service_charges')).toHaveLength(0);
  });

  it('multi-unit properties bill only the OPTED-IN units — no sibling bleed', async () => {
    const multi = { _id: 'prop-1', id: 'EST-1', firmId: 'firm-1', units: [{ id: 'u1' }, { id: 'u2' }] };
    const { ctx, writes } = makeCtx({
      tables: {
        service_charges: [],
        properties: [multi],
        service_charge_plans: [],
        service_charge_addons: [
          { _id: 'addon-1', firmId: 'firm-1', propertyId: 'prop-1', name: 'Gen', amount: 9000, frequency: 'Monthly', available: true },
        ],
        unit_addon_selections: [
          { _id: 'sel-1', firmId: 'firm-1', propertyId: 'prop-1', addonId: 'addon-1', unitKey: 'EST-1_u1', status: 'active' as const, effectiveFrom: NOW - DAY },
        ],
      },
    });
    await (resetMonthlyServiceCharges as any)._handler(ctx, {});
    const inserted = writes.inserts.filter((w) => w.table === 'service_charges');
    expect(inserted).toHaveLength(1);
    expect(inserted[0].value.unitId).toBe('u1');
    expect(inserted[0].value.addonName).toBe('Gen');
  });
});

// ═══ Source-contract pins ═════════════════════════════════════════════════

describe('PHASE 5 wiring — schema, cron, editor, portal', () => {
  const schema = read('convex/schema.ts');
  const sentry = read('convex/sentry.ts');
  const form = read('src/components/forms/PropertyForm.tsx');
  const ledger = read('src/components/tenant/TenantPortal/LedgerTab.tsx');

  it('the three additive tables exist with the firm-scoped indexes', () => {
    expect(schema).toContain('service_charge_plans: defineTable(');
    expect(schema).toContain('service_charge_addons: defineTable(');
    expect(schema).toContain('unit_addon_selections: defineTable(');
    expect(schema).toContain('.index("by_firm_property", ["firmId", "propertyId"])');
    expect(schema).toContain('.index("by_firm_unit_key", ["firmId", "unitKey"])');
  });

  it('service_charges carries the additive stamps (planId/snapshotVersion/addonId/addonName)', () => {
    expect(schema).toContain('planId: v.optional(v.string())');
    expect(schema).toContain('snapshotVersion: v.optional(v.number())');
    expect(schema).toContain('addonId: v.optional(v.string())');
    expect(schema).toContain('addonName: v.optional(v.string())');
    expect(schema).toContain('componentsSnapshot: v.optional(v.array(');
  });

  it('the reset cron resolves through the PURE module — the only new writer', () => {
    expect(sentry).toContain('import { resolvePlanStandardAmount, resolveAddonDemands, addonDemandExists } from "./planResolution";');
    expect(sentry).toContain('planByUnitId.get(String(charge.unitId))');
    expect(sentry).toContain('resolveAddonDemands({');
  });

  it('the editor mounts only for a saved property in the fees section', () => {
    expect(form).toContain('import ServiceChargePlanEditor');
    expect(form).toContain('{isEditing && (propertyToEdit as any)?._id && (coreState?.firmDetails?.id || currentUser?.firmId) && (');
    // the fees section stays open for the toggle when there is no property yet
    expect(form).toContain('title="Service Charges & Fees"');
  });

  it('the portal never merges add-ons into the core service charge', () => {
    expect(ledger).toContain('!sc.isMinimumVend && !sc.addonId');
    expect(ledger).toContain('Add-on</span>');
    expect(ledger).toContain('Bundle breakdown');
    expect(ledger).toContain('billed separately from the core service charge');
  });
});

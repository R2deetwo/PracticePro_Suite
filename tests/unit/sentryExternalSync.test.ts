/**
 * sentryExternalSync.test.ts — SENTRY ACCESS STANDALONE PLAN, PHASE 1
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Backend decoupling + external PMS/FM hooks (no UI yet). The plan's
 * Phase-1 verification clause: "npx tsc -p convex --noEmit + existing
 * Convex tests pass unchanged" — plus these pins for the NEW behaviour:
 *
 *   1. Inbound sync — externalUnitId / unitId / externalResidentId
 *      resolve to tenancies + contacts; accessStatus flips.
 *   2. Enforcement  — enforceActiveUnitStatus + 'suspended' blocks NEW
 *      pass creation; verification of EXISTING passes stays fast.
 *   3. Outbound     — check-in/check-out schedule the gate-event webhook;
 *      the payload carries externalUnitId / externalResidentId when the
 *      tenancy has them (and omits them otherwise).
 *   4. Module rule  — sentry modules never import financial/legal.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildGateEventPayload, syncExternalUnitStatusInternal } from '../../convex/sentryExternalSync';
import { generateVisitorToken, verifyToken, checkInVisitor, checkOutVisitor } from '../../convex/visitorManagement';
import { hashSessionToken } from '../../convex/sessions';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolvePath(here, '../../convex/sentryExternalSync.ts'))
    ? resolvePath(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf8');

type Row = Record<string, any>;

// ─── Harness (the sentryPortal.test.ts makeCtx, verbatim) ──────────────────
function makeCtx(tables: Record<string, Row[]>) {
  const CMP: Record<string, (a: any, b: any) => boolean> = {
    eq: (a, b) => String(a) === String(b),
    gte: (a, b) => Number(a) >= Number(b),
    lte: (a, b) => Number(a) <= Number(b),
    lt: (a, b) => Number(a) < Number(b),
    gt: (a, b) => Number(a) > Number(b),
    neq: (a, b) => String(a) !== String(b),
  };
  const findRows = (table: string, conds: Array<[string, string, any]>) =>
    (tables[table] ?? []).filter((r) =>
      conds.every(([f, op, v]) => {
        if (r[f] === undefined || r[f] === null) return false;
        return CMP[op](r[f], v);
      }));
  const qFor = (r: Row) => {
    const q: any = { field: (name: string) => r[name] };
    for (const op of Object.keys(CMP)) q[op] = (a: any, b: any) => CMP[op](a, b);
    q.and = (...args: any[]) => args.every(Boolean);
    q.or = (...args: any[]) => args.some(Boolean);
    return q;
  };
  const chainFor = (rows: Row[]) => {
    const chain: any = {
      first: async () => rows[0] ?? null,
      unique: async () => rows[0] ?? null,
      collect: async () => rows,
      take: async (n: number) => rows.slice(0, n),
      order: (_dir: string) => chain,
      filter: (fn: any) => chainFor(rows.filter((r) => fn(qFor(r)) !== false)),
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
          gt: (field: string, value: any) => { conds.push([field, 'gt', value]); return q; },
          gte: (field: string, value: any) => { conds.push([field, 'gte', value]); return q; },
        };
        fn(q);
        return chainFor(findRows(table, conds));
      },
      filter: (fn: any) => chainFor((tables[table] ?? []).filter((r) => fn(qFor(r)) !== false)),
      order: (_dir: string) => chainFor(tables[table] ?? []),
      collect: async () => tables[table] ?? [],
      take: async (n: number) => (tables[table] ?? []).slice(0, n),
      first: async () => (tables[table] ?? [])[0] ?? null,
    }),
    get: async (id: any) => {
      for (const rows of Object.values(tables)) {
        const hit = rows.find((r) => String(r._id) === String(id));
        if (hit) return hit;
      }
      return null;
    },
    insert: async (table: string, value: any) => {
      const _id = `${table}_${(tables[table] ?? []).length + 1}_${Math.random().toString(36).slice(2, 7)}`;
      (tables[table] = tables[table] ?? []).push({ _id, ...value });
      return _id as any;
    },
    patch: async (id: any, patch: any) => {
      for (const rows of Object.values(tables)) {
        const hit = rows.find((r) => String(r._id) === String(id));
        if (hit) {
          for (const [k, v] of Object.entries(patch)) {
            if (v === undefined) delete (hit as any)[k];
            else (hit as any)[k] = v;
          }
          return null;
        }
      }
      return null;
    },
    delete: async () => null,
  };
  const ctx: any = {
    db,
    runQuery: vi.fn(),
    runAction: vi.fn(),
    scheduler: { runAfter: vi.fn() },
    auth: { getUserIdentity: async () => null },
  };
  return { ctx, tables };
}

const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const h = (fn: any) => (fn as any)._handler ?? fn;

const ESTATE = 'prop_1';
const RESIDENT = 'users_1';

function baseTables(): Record<string, Row[]> {
  return {
    firms: [
      { _id: 'firm_1', id: 'firm-1', name: 'Atrium Estates', email: 'admin@atrium.ng', subscriptionPlan: 'Komplete',
        subscriptionAddons: { vms: { status: 'active' } }, vmsEnabled: true, vmsRequestStatus: 'approved' },
    ],
    users: [
      { _id: RESIDENT, id: RESIDENT, name: 'Ada Resident', email: 'ada@res.ng', role: 'Tenant', firmId: 'firm-1',
        phone: '+2348010000001', tokenIdentifier: 'ada@res.ng' },
    ],
    sessions: [
      { _id: 'sess_1', tokenHash: hashSessionToken('sess-resident-1111'), userId: RESIDENT, userEmail: 'ada@res.ng',
        expiresAt: NOW + DAY, revokedAt: null },
    ],
    suspendedUsers: [],
    portal_settings: [{ _id: 'ps_1', firmId: 'firm-1', vmsGracePeriodMinutes: 30, vmsDefaultExpiryHours: 6 }],
    properties: [
      { _id: ESTATE, id: ESTATE, firmId: 'firm-1', name: 'Palm Grove', address: '12 Marina Rd' },
    ],
    contacts: [
      { _id: 'contact_1', firmId: 'firm-1', name: 'Ada Resident', phone: '+2348010000001' },
    ],
    tenancies: [
      { _id: 'ten_1', firmId: 'firm-1', propertyId: ESTATE, unitId: 'unit_1', unitKey: 'B14', unitName: 'B14',
        tenantUserId: RESIDENT, tenantContactId: 'contact_1', tenantName: 'Ada Resident', status: 'active',
        createdAt: '2026-01-01' },
    ],
    visitor_tokens: [],
    sentry_estate_settings: [],
    sentry_shifts: [],
    sentry_portal_sessions: [],
    gatehouse_accounts: [],
    securityEvents: [],
    audit_logs: [],
    rateLimits: [],
    app_notifications: [],
    sentry_arrival_requests: [],
    communicationsOutbox: [],
  };
}

const mintArgs = (over: Partial<Row> = {}) => ({
  firmId: 'firm-1',
  propertyId: ESTATE,
  unitId: 'unit_1',
  residentId: RESIDENT,
  visitorName: 'Tunde Visitor',
  visitorPhone: '+2348020000009',
  visitDate: new Date(NOW).toISOString().split('T')[0],
  expiryWindowHours: 6,
  deliveryMethod: 'client_share' as const,
  sessionToken: 'sess-resident-1111',
  ...over,
});

// ═══ 1. Inbound sync ══════════════════════════════════════════════════════

describe('sentry external sync — inbound', () => {
  it('flips accessStatus on tenancies (by external id AND by internal id) + the contact', async () => {
    const t = baseTables();
    t.tenancies[0].externalUnitId = 'PMS-U-12';
    t.tenancies.push({
      _id: 'ten_2', firmId: 'firm-1', propertyId: ESTATE, unitId: 'unit_7', unitKey: 'C3', unitName: 'C3',
      tenantUserId: 'users_2', tenantContactId: null, tenantName: 'Other Resident', status: 'active',
      createdAt: '2026-02-02',
    });
    const { ctx } = makeCtx(t);

    // By the PMS's unit id: hits ten_1 (and its contact).
    const r1: any = await h(syncExternalUnitStatusInternal)(ctx, {
      propertyId: ESTATE,
      externalUnitId: 'PMS-U-12',
      accessStatus: 'suspended',
      source: 'webhook',
    });
    expect(r1.tenancies).toBe(1);
    expect(t.tenancies[0].accessStatus).toBe('suspended');
    expect(t.contacts[0].accessStatus).toBe('suspended');
    expect(t.tenancies[1].accessStatus).toBeUndefined();

    // By the internal unitKey shape: hits ten_2.
    const r2: any = await h(syncExternalUnitStatusInternal)(ctx, {
      propertyId: ESTATE,
      unitId: 'C3',
      accessStatus: 'suspended',
      source: 'webhook',
    });
    expect(r2.tenancies).toBe(1);
    expect(t.tenancies[1].accessStatus).toBe('suspended');

    // Re-activating clears it everywhere it touched.
    await h(syncExternalUnitStatusInternal)(ctx, {
      propertyId: ESTATE,
      externalUnitId: 'PMS-U-12',
      accessStatus: 'active',
      source: 'webhook',
    });
    expect(t.tenancies[0].accessStatus).toBe('active');
    expect(t.contacts[0].accessStatus).toBe('active');

    // The audit trail row landed.
    expect(t.audit_logs.some((a) => a.resource === 'sentry_external_sync')).toBe(true);
  });
});

// ═══ 2. Enforcement (the Gemini spec split) ═══════════════════════════════

describe('sentry external sync — enforcement', () => {
  it('suspended + enforceActiveUnitStatus blocks NEW pass creation; verification stays fast', async () => {
    const t = baseTables();
    t.tenancies[0].externalUnitId = 'PMS-U-12';
    t.properties[0].enforceActiveUnitStatus = true;
    const { ctx } = makeCtx(t);

    // Suspend via the sync.
    await h(syncExternalUnitStatusInternal)(ctx, {
      propertyId: ESTATE, externalUnitId: 'PMS-U-12', accessStatus: 'suspended', source: 'webhook',
    });

    // NEW pass creation is blocked with the clear error.
    await expect(h(generateVisitorToken)(ctx, mintArgs()))
      .rejects.toThrow(/UNIT_ACCESS_SUSPENDED/);

    // Verification of an EXISTING pass stays fast — unaffected.
    t.visitor_tokens = [{
      _id: 'vt_1', firmId: 'firm-1', propertyId: ESTATE, propertyName: 'Palm Grove',
      unitId: 'unit_1', unitName: 'B14', residentId: RESIDENT, residentName: 'Ada Resident',
      visitorName: 'Tunde Visitor', visitorPhone: '+2348020000009', tokenCode: '482917',
      passRef: 'A7K2M9P4Q6R8', deliveryMethod: 'client_share', status: 'active',
      visitDate: new Date(NOW).toISOString().split('T')[0], expiresAt: NOW + 2 * 60 * 60 * 1000,
      expiryWindowHours: 6, gracePeriodMinutes: 30, createdAt: NOW - 3_600_000, updatedAt: NOW - 3_600_000,
    }];
    const v: any = await h(verifyToken)(ctx, { tokenCode: '482917', propertyId: ESTATE });
    expect(v.valid).toBe(true);
    expect(v.visitorName).toBe('Tunde Visitor');

    // Re-activate → minting works again.
    await h(syncExternalUnitStatusInternal)(ctx, {
      propertyId: ESTATE, externalUnitId: 'PMS-U-12', accessStatus: 'active', source: 'webhook',
    });
    const minted: any = await h(generateVisitorToken)(ctx, mintArgs());
    expect(minted.tokenCode).toBeTruthy();
  });

  it('flag OFF (the default) never blocks minting, whatever the sync says', async () => {
    const t = baseTables();
    t.tenancies[0].accessStatus = 'suspended'; // synced but the estate never opted in
    const { ctx } = makeCtx(t);
    const minted: any = await h(generateVisitorToken)(ctx, mintArgs());
    expect(minted.tokenCode).toBeTruthy();
  });
});

// ═══ 3. Outbound gate-event webhook ═══════════════════════════════════════

describe('sentry external sync — outbound webhook', () => {
  it('payload builder carries external ids ONLY when present', () => {
    const withExternal = buildGateEventPayload({
      event: 'check_in',
      estateId: ESTATE,
      estateName: 'Palm Grove',
      unitId: 'unit_1',
      unitName: 'B14',
      externalUnitId: 'PMS-U-12',
      externalResidentId: 'PMS-R-77',
      residentId: RESIDENT,
      residentName: 'Ada Resident',
      visitorName: 'Tunde Visitor',
      visitType: 'business',
      timestamp: 1000,
      shiftLabel: 'Shift #14 · gatehouse.chancery.8k2m',
    });
    expect(withExternal.event).toBe('check_in');
    expect(withExternal.externalUnitId).toBe('PMS-U-12');
    expect(withExternal.externalResidentId).toBe('PMS-R-77');
    expect(withExternal.visitType).toBe('business');
    expect(withExternal.admittedByShiftLabel).toBe('Shift #14 · gatehouse.chancery.8k2m');

    const withoutExternal = buildGateEventPayload({
      event: 'check_out', estateId: ESTATE, visitorName: 'Tunde Visitor', timestamp: 1000,
    });
    expect(withoutExternal.externalUnitId).toBeUndefined();
    expect(withoutExternal.externalResidentId).toBeUndefined();
    expect(withoutExternal.visitType).toBe('personal');
  });

  it('check-in and check-out both schedule the webhook with external ids on the payload', async () => {
    const t = baseTables();
    t.tenancies[0].externalUnitId = 'PMS-U-12';
    t.tenancies[0].externalResidentId = 'PMS-R-77';
    t.visitor_tokens = [{
      _id: 'vt_1', firmId: 'firm-1', propertyId: ESTATE, propertyName: 'Palm Grove',
      unitId: 'unit_1', unitName: 'B14', residentId: RESIDENT, residentName: 'Ada Resident',
      visitorName: 'Tunde Visitor', visitorPhone: '+2348020000009', tokenCode: '482917',
      passRef: 'A7K2M9P4Q6R8', deliveryMethod: 'client_share', status: 'active',
      visitType: 'personal', visitDate: new Date(NOW).toISOString().split('T')[0],
      expiresAt: NOW + 2 * 60 * 60 * 1000, expiryWindowHours: 6, gracePeriodMinutes: 30,
      createdAt: NOW - 3_600_000, updatedAt: NOW - 3_600_000,
    }];
    const { ctx } = makeCtx(t);

    const cin: any = await h(checkInVisitor)(ctx, { tokenCode: '482917', propertyId: ESTATE });
    expect(cin.success).toBe(true);
    expect(ctx.scheduler.runAfter).toHaveBeenCalled();
    // runAfter(delay, REF, args) — the args object is index 2 (index 1 is
    // the opaque Convex function reference).
    const calls = (ctx.scheduler.runAfter as any).mock.calls;
    const sched = calls[0][2] as any;
    const payload = sched.payload;
    expect(payload.event).toBe('check_in');
    expect(payload.externalUnitId).toBe('PMS-U-12');
    expect(payload.externalResidentId).toBe('PMS-R-77');
    expect(payload.unitName).toBe('B14');

    (ctx.scheduler.runAfter as any).mockClear();
    const cout: any = await h(checkOutVisitor)(ctx, { tokenCode: '482917', propertyId: ESTATE });
    expect(cout.success).toBe(true);
    expect(ctx.scheduler.runAfter).toHaveBeenCalled();
    const calls2 = (ctx.scheduler.runAfter as any).mock.calls;
    const sched2 = calls2[0][2] as any;
    expect(sched2.payload.event).toBe('check_out');
    expect(sched2.payload.externalUnitId).toBe('PMS-U-12');
  });
});

// ═══ 4. Module boundary (plan Phase 1 rule 1) ═════════════════════════════

describe('sentry external sync — module boundary', () => {
  it('never imports Atrium financial/legal modules; the sync webhook route is registered', () => {
    for (const f of ['convex/sentryExternalSync.ts', 'convex/sentryPortal.ts', 'convex/sentryPortalCore.ts']) {
      const src = read(f);
      expect(src).not.toMatch(/from "\.\/(billing|invoices|dunning|matters|courtOrders|fees|mattersPortal)/);
    }
    const http = read('convex/http.ts');
    expect(http).toContain('path: "/sentry/sync"');
    expect(http).toContain('handleSentrySyncWebhook');
    const vm = read('convex/visitorManagement.ts');
    expect(vm).toContain('dispatchGateEventWebhook');
    expect(vm).toContain('enforceActiveUnitStatus');
  });
});

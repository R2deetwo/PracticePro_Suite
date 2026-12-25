/**
 * sentryAccessSelfServe.test.ts — SENTRY ACCESS independent-product round
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Pins the three pillars that make Sentry Access a standalone product
 * (audit 2026-12-20 §2, phases 2–3), plus the multi-entry pass:
 *
 *   1. SELF-SERVE BILLING — the `vms` catalog entry exists (₦7,500/mo,
 *      never applicable to Vega), a paid purchase activates the firm's
 *      inline add-on + capability with a 30-day period, a trial start
 *      grants the capability itself, and a lapsed period auto-expires
 *      after the 7-day grace.
 *   2. STANDALONE ESTATE JOURNEY — createSentryEstate stands up an estate
 *      + settings row without ANY Atrium flow (no rent/lease fields),
 *      roster import lands units+residents on it, cross-firm creation is
 *      refused, and re-invoking the same name returns the SAME estate.
 *   3. REUSABLE PASSES — a multi-entry pass re-opens at check-out and
 *      verifies again until expiry; single-use semantics are unchanged.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ADDON_CATALOG, getAddonById, expectedAddonAmount } from '../../convex/addonCatalog';
import { insertPaidAddonActivation } from '../../convex/myFunctions';
import { startVmsAddonTrial } from '../../convex/myFunctions';
import { generateVisitorToken, verifyToken, checkInVisitor, checkOutVisitor, VMS_PERIOD_GRACE_MS } from '../../convex/visitorManagement';
import { createSentryEstate, importEstateRoster } from '../../convex/sentryOnboarding';
import { getSentryEstateSettingsRow } from '../../convex/sentryPortalCore';
import { hashSessionToken } from '../../convex/sessions';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolvePath(here, '../../convex/sentrySyncSecurity.ts'))
    ? resolvePath(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf8');

type Row = Record<string, any>;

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
    runQuery: async () => null,
    runAction: async () => null,
    runMutation: async () => null,
    scheduler: { runAfter: () => null },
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
      { _id: 'firm_1', id: 'firm-1', name: 'Lagoon Estates', email: 'admin@lagoon.ng', subscriptionPlan: 'Komplete',
        subscriptionAddons: {}, vmsEnabled: false },
    ],
    users: [
      { _id: RESIDENT, id: RESIDENT, name: 'Ada Resident', email: 'ada@res.ng', role: 'Tenant', firmId: 'firm-1',
        phone: '2348010000001', tokenIdentifier: 'ada@res.ng' },
      { _id: 'users_admin', id: 'users_admin', name: 'Ada Admin', email: 'admin@lagoon.ng', role: 'Admin', firmId: 'firm-1',
        tokenIdentifier: 'admin@lagoon.ng' },
    ],
    sessions: [
      { _id: 'sess_1', tokenHash: hashSessionToken('sess-resident-1111'), userId: RESIDENT, userEmail: 'ada@res.ng',
        expiresAt: NOW + DAY, revokedAt: null },
      { _id: 'sess_2', tokenHash: hashSessionToken('sess-admin-2222'), userId: 'users_admin', userEmail: 'admin@lagoon.ng',
        expiresAt: NOW + DAY, revokedAt: null },
    ],
    suspendedUsers: [],
    portal_settings: [{ _id: 'ps_1', firmId: 'firm-1', vmsGracePeriodMinutes: 30, vmsDefaultExpiryHours: 6 }],
    properties: [
      { _id: ESTATE, id: ESTATE, firmId: 'firm-1', name: 'Palm Grove', address: '12 Marina Rd' },
    ],
    contacts: [],
    tenancies: [],
    visitor_tokens: [],
    sentry_estate_settings: [],
    sentry_shifts: [],
    sentry_portal_sessions: [],
    gatehouse_accounts: [],
    securityEvents: [],
    audit_logs: [],
    rateLimits: [],
    app_notifications: [],
    subscriptionAddons: [],
    analytics_events: [],
  };
}

const mintArgs = (over: Partial<Row> = {}) => ({
  firmId: 'firm-1',
  propertyId: ESTATE,
  unitId: 'unit_1',
  residentId: RESIDENT,
  visitorName: 'Tunde Visitor',
  visitorPhone: '2348020000009',
  visitDate: new Date(NOW).toISOString().split('T')[0],
  expiryWindowHours: 6,
  deliveryMethod: 'client_share' as const,
  sessionToken: 'sess-resident-1111',
  ...over,
});

function entitle(firmStatus: string, extra: Row = {}) {
  return { vms: { status: firmStatus, ...extra } };
}

// ═══ 1. SELF-SERVE BILLING ════════════════════════════════════════════════

describe('self-serve billing: the vms add-on is purchasable end-to-end', () => {
  it('the catalog carries Sentry Access at ₦7,500/month, never applicable to Vega', () => {
    const vms = getAddonById('vms');
    expect(vms).toBeTruthy();
    expect(vms!.billingInterval).toBe('monthly');
    expect(vms!.amount).toBe(7500);
    expect(expectedAddonAmount('vms', 1)).toBe(7500);
    expect(vms!.applicableProducts).not.toContain('legal');
    expect(vms!.applicableProducts).not.toContain('vega');
    expect(vms!.applicableProducts).toContain('property');
    expect(vms!.applicableProducts).toContain('komplete');
  });

  it('a paid purchase lands BOTH the catalog row and the firm capability + period', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    const r: any = await h(insertPaidAddonActivation)(ctx, {
      firmId: 'firm-1',
      userId: 'users_admin',
      userEmail: 'admin@lagoon.ng',
      addonId: 'vms',
      quantity: 1,
      amount: 7500,
      paidAmount: 7500,
      paymentReference: 'ADDON-vms-1766200000000',
      reviewedBy: 'paystack:verified',
    });
    expect(r.requestId).toBeTruthy();
    // The catalog row.
    const row = t.subscriptionAddons.find((s: any) => s.addonId === 'vms');
    expect(row?.status).toBe('active');
    // The firm's inline blob + capability (what the entitlement gate reads).
    const firm = t.firms[0];
    expect(firm.vmsEnabled).toBe(true);
    expect(firm.subscriptionAddons.vms.status).toBe('active');
    expect(firm.subscriptionAddons.vms.periodEndsAt).toBeGreaterThan(NOW + 29 * DAY);
    expect(firm.subscriptionAddons.vms.paymentReference).toBe('ADDON-vms-1766200000000');
    // Idempotent on the payment reference.
    const again: any = await h(insertPaidAddonActivation)(ctx, {
      firmId: 'firm-1', userId: 'users_admin', userEmail: 'admin@lagoon.ng',
      addonId: 'vms', quantity: 1, amount: 7500, paidAmount: 7500,
      paymentReference: 'ADDON-vms-1766200000000', reviewedBy: 'paystack:webhook',
    });
    expect(again.alreadyActive).toBe(true);
    expect(t.subscriptionAddons.filter((s: any) => s.addonId === 'vms').length).toBe(1);
  });

  it('starting the 30-day trial grants the capability itself (no founder round-trip)', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    const r: any = await h(startVmsAddonTrial)(ctx, {
      firmId: 'firm-1',
      userEmail: 'admin@lagoon.ng',
      sessionToken: 'sess-admin-2222',
    });
    expect(r.success).toBe(true);
    expect(t.firms[0].vmsEnabled).toBe(true);
    expect(t.firms[0].subscriptionAddons.vms.status).toBe('trial');
    // The entitled trial firm can mint immediately.
    const minted: any = await h(generateVisitorToken)(ctx, mintArgs());
    expect(minted.tokenCode).toBeTruthy();
  });

  it('a lapsed period auto-expires at the gate after the grace window', async () => {
    const t = baseTables();
    t.firms[0].subscriptionAddons = entitle('active', { periodEndsAt: NOW - VMS_PERIOD_GRACE_MS - DAY, vmsEnabled: undefined as any });
    t.firms[0].vmsEnabled = true;
    const { ctx } = makeCtx(t);
    await expect(h(generateVisitorToken)(ctx, mintArgs()))
      .rejects.toThrow(/VMS_SUBSCRIPTION_EXPIRED/);
    expect(t.firms[0].subscriptionAddons.vms.status).toBe('expired');
  });

  it('within the grace window the add-on still works (no false expiry)', async () => {
    const t = baseTables();
    t.firms[0].subscriptionAddons = entitle('active', { periodEndsAt: NOW - DAY });
    t.firms[0].vmsEnabled = true;
    const { ctx } = makeCtx(t);
    const minted: any = await h(generateVisitorToken)(ctx, mintArgs());
    expect(minted.tokenCode).toBeTruthy();
    expect(t.firms[0].subscriptionAddons.vms.status).toBe('active');
  });

  it('founder-managed rows without a periodEndsAt keep the permanent behaviour', async () => {
    const t = baseTables();
    t.firms[0].subscriptionAddons = entitle('active');
    t.firms[0].vmsEnabled = true;
    const { ctx } = makeCtx(t);
    const minted: any = await h(generateVisitorToken)(ctx, mintArgs());
    expect(minted.tokenCode).toBeTruthy();
  });
});

// ═══ 2. THE STANDALONE ESTATE JOURNEY ═════════════════════════════════════

describe('the standalone estate journey works without any Atrium flow', () => {
  it('create → settings row → roster import → passes live (no rent/lease fields anywhere)', async () => {
    const t = baseTables();
    t.firms[0].subscriptionAddons = entitle('active');
    t.firms[0].vmsEnabled = true;
    const { ctx } = makeCtx(t);

    const created: any = await h(createSentryEstate)(ctx, {
      firmId: 'firm-1',
      estateName: 'Palm Grove Court',
      address: '24 Assembly Way, Lekki',
      sessionToken: 'sess-admin-2222',
    });
    expect(created.propertyId).toBeTruthy();

    // The estate row: name + address + status, ZERO Atrium money/lease fields.
    const estate = t.properties.find((p: any) => p._id === created.propertyId);
    expect(estate).toBeTruthy();
    if (!estate) return;
    expect(String(estate.firmId)).toBe('firm-1');
    expect(estate.name).toBe('Palm Grove Court');
    expect(estate.status).toBe('active');
    expect(estate.rentAmount).toBeUndefined();
    expect(estate.rentalDetails).toBeUndefined();

    // The engine's settings row (CSO portal, rotation, gate log) exists.
    const settings = await getSentryEstateSettingsRow(ctx, created.propertyId);
    expect(String(settings.firmId)).toBe('firm-1');
    expect(settings.estateName).toBe('Palm Grove Court');
    expect(settings.estateSlug).toBe('palm-grove-court');

    // Roster import lands units + residents on the new estate.
    const roster: any = await h(importEstateRoster)(ctx, {
      firmId: 'firm-1',
      propertyId: created.propertyId,
      csv: 'unit,residentName,phone\nA1,Ada New,08011234567\nA2,Bode New,08022234567',
      sessionToken: 'sess-admin-2222',
    });
    expect(roster.success).toBe(true);
    expect(roster.tenanciesCreated).toBe(2);

    // The journey is audited at both steps.
    expect(t.audit_logs.some((a: any) => a.resource === 'sentry_estate_create')).toBe(true);
    expect(t.audit_logs.some((a: any) => a.resource === 'sentry_onboarding_csv')).toBe(true);
  });

  it('re-invoking the same estate name returns the SAME estate (double-click guard)', async () => {
    const t = baseTables();
    t.firms[0].subscriptionAddons = entitle('active');
    t.firms[0].vmsEnabled = true;
    const { ctx } = makeCtx(t);
    const first: any = await h(createSentryEstate)(ctx, {
      firmId: 'firm-1', estateName: 'Palm Grove Court', sessionToken: 'sess-admin-2222',
    });
    const second: any = await h(createSentryEstate)(ctx, {
      firmId: 'firm-1', estateName: 'palm grove court ', sessionToken: 'sess-admin-2222',
    });
    expect(String(second.propertyId)).toBe(String(first.propertyId));
    expect(t.properties.filter((p: any) => p.name === 'Palm Grove Court').length).toBe(1);
  });

  it('another firm cannot create, and an unentitled firm cannot either', async () => {
    const t = baseTables();
    t.firms[0].subscriptionAddons = entitle('active');
    t.firms[0].vmsEnabled = true;
    // A second admin session belonging to firm-2.
    t.firms.push({ _id: 'firm_2', id: 'firm-2', name: 'Ikoyi Gardens', email: 'admin@ikoyi.ng', subscriptionPlan: 'Komplete',
      subscriptionAddons: entitle('active'), vmsEnabled: true });
    t.users.push({ _id: 'users_admin2', id: 'users_admin2', name: 'Ikoyi Admin', email: 'admin@ikoyi.ng', role: 'Admin', firmId: 'firm-2' });
    t.sessions.push({ _id: 'sess_3', tokenHash: hashSessionToken('sess-admin-3333'), userId: 'users_admin2', userEmail: 'admin@ikoyi.ng', expiresAt: NOW + DAY, revokedAt: null });
    const { ctx } = makeCtx(t);
    // firm-2 admin passes firmId firm-1 → firm mismatch.
    await expect(h(createSentryEstate)(ctx, {
      firmId: 'firm-1', estateName: 'Foreign Estate', sessionToken: 'sess-admin-3333',
    })).rejects.toThrow(/firm mismatch/i);
    expect(t.properties.length).toBe(1);

    // No entitlement → blocked by the gate (a firm without Sentry cannot mint estates).
    t.firms[0].subscriptionAddons = {};
    t.firms[0].vmsEnabled = false;
    await expect(h(createSentryEstate)(ctx, {
      firmId: 'firm-1', estateName: 'Unentitled Estate', sessionToken: 'sess-admin-2222',
    })).rejects.toThrow(/VMS_/);
    expect(t.properties.length).toBe(1);
  });
});

// ═══ 3. REUSABLE PASSES ═══════════════════════════════════════════════════

describe('reusable (multi-entry) passes', () => {
  const mint = async (t: Record<string, Row[]>, over: Partial<Row> = {}) => {
    t.firms[0].subscriptionAddons = entitle('active');
    t.firms[0].vmsEnabled = true;
    const { ctx } = makeCtx(t);
    const minted: any = await h(generateVisitorToken)(ctx, mintArgs(over));
    return { ctx, minted };
  };
  const seeded = (t: Record<string, Row[]>, code: string, reusable: boolean) => {
    // The gate path (assertVmsEntitlementForProperty) needs the entitlement.
    t.firms[0].subscriptionAddons = entitle('active');
    t.firms[0].vmsEnabled = true;
    t.visitor_tokens = [{
      _id: 'vt_1', firmId: 'firm-1', propertyId: ESTATE, propertyName: 'Palm Grove',
      unitId: 'unit_1', unitName: 'B14', residentId: RESIDENT, residentName: 'Ada Resident',
      visitorName: 'Tunde Visitor', visitorPhone: '2348020000009', tokenCode: code,
      passRef: 'A7K2M9P4Q6R8', deliveryMethod: 'client_share', status: 'active',
      reusable, visitDate: new Date(NOW).toISOString().split('T')[0],
      expiresAt: NOW + 6 * 60 * 60 * 1000, expiryWindowHours: 6, gracePeriodMinutes: 30,
      createdAt: NOW - 3_600_000, updatedAt: NOW - 3_600_000,
    }];
  };

  it('a multi-entry pass re-opens at check-out and verifies again until expiry', async () => {
    const t = baseTables();
    const code = '246813';
    seeded(t, code, true);
    const { ctx } = makeCtx(t);

    expect((await h(verifyToken)(ctx, { tokenCode: code, propertyId: ESTATE })).valid).toBe(true);
    expect((await h(checkInVisitor)(ctx, { tokenCode: code, propertyId: ESTATE })).success).toBe(true);
    expect((await h(verifyToken)(ctx, { tokenCode: code, propertyId: ESTATE })).reason).toBe('already_inside');
    expect((await h(checkOutVisitor)(ctx, { tokenCode: code, propertyId: ESTATE })).success).toBe(true);

    // The pass is OPEN again — active, verifiable, re-entrant.
    const afterOut: any = await h(verifyToken)(ctx, { tokenCode: code, propertyId: ESTATE });
    expect(afterOut.valid).toBe(true);
    const row1 = t.visitor_tokens[0];
    expect(row1.status).toBe('active');

    // Second cycle lands cleanly (the stale exit stamp is cleared).
    expect((await h(checkInVisitor)(ctx, { tokenCode: code, propertyId: ESTATE })).success).toBe(true);
    expect(t.visitor_tokens[0].checkedOutAt).toBeUndefined();
    expect((await h(checkOutVisitor)(ctx, { tokenCode: code, propertyId: ESTATE })).success).toBe(true);
    expect(t.visitor_tokens[0].status).toBe('active');
    expect(t.visitor_tokens[0].checkedInAt).toBeTruthy();
    expect(t.visitor_tokens[0].checkedOutAt).toBeTruthy();
  });

  it('a single-use pass still closes for good after check-out', async () => {
    const t = baseTables();
    const code = '135792';
    seeded(t, code, false);
    const { ctx } = makeCtx(t);
    expect((await h(checkInVisitor)(ctx, { tokenCode: code, propertyId: ESTATE })).success).toBe(true);
    expect((await h(checkOutVisitor)(ctx, { tokenCode: code, propertyId: ESTATE })).success).toBe(true);
    expect(t.visitor_tokens[0].status).toBe('used');
    const v: any = await h(verifyToken)(ctx, { tokenCode: code, propertyId: ESTATE });
    expect(v.valid).toBe(false);
    expect(v.reason).toBe('used');
  });

  it('minting a reusable pass stores the flag; the UI arg rides the mint args', async () => {
    const t = baseTables();
    const { minted } = await mint(t, { reusable: true });
    expect(minted.tokenCode).toBeTruthy();
    expect(t.visitor_tokens[0].reusable).toBe(true);
  });
});

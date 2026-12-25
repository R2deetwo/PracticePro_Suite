/**
 * founderAuditTrail.test.ts — Phase 1 of the 2026-12-10 platform audit
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Closes three audit findings against the REAL Convex handlers
 * (fixture-backed ctx, `(fn as any)._handler ?? fn`, zero reimplementation):
 *
 *   1. ADM-01 — the founder "Audit Logs" view previously rendered the last
 *      50 ANALYTICS events (product telemetry), while the append-only
 *      `audit_logs` table had no founder-readable query at all. Now:
 *      getAuditTrail is the founder-gated reader over audit_logs, and the
 *      sensitive founder mutations (logAdminAction here) write audit_logs
 *      rows SERVER-SIDE — the trail exists even when no client remembers
 *      to log.
 *
 *   2. ADM-03 — platform MRR/revenue summed EVERY firm at plan list price,
 *      so active trials (billingPlan stays 'Core' during trial, K-3) and
 *      suspended/churned accounts inflated the platform's revenue picture.
 *      Now: revenue sums run over PAYING firms only; the unfiltered sum is
 *      a separately-labelled plan-value metric.
 *
 *   3. ATR-08 residual — the gatehouse logs endpoint returned ACTIVE token
 *      codes to any caller who knew a propertyId (rate-limited but
 *      anonymous for legacy properties). Now: full codes flow only through
 *      a VERIFIED station session; the anonymous legacy surface gets a
 *      recognisable prefix+mask, and verification goes through the
 *      rate-limited verifyVisitorToken path.
 */
import { describe, it, expect, vi } from 'vitest';

import {
  getFounderMetrics,
  getAuditTrail,
  logAdminAction,
} from '../../convex/founderMetrics';
import { getGatehouseLogs } from '../../convex/visitorManagement';
import { hashSessionToken } from '../../convex/sessions';
import { sha256Hex } from '../../convex/sha256';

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
    (tables[table] ?? []).filter((r) => conds.every(([f, op, v]) => r[f] !== undefined && CMP[op](r[f], v)));
  const qFor = (r: Row) => {
    const q: any = { field: (name: string) => r[name] };
    for (const op of Object.keys(CMP)) q[op] = (a: any, b: any) => CMP[op](a, b);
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
        const q: any = { eq: (field: string, value: any) => { conds.push([field, 'eq', value]); return q; } };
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
        if (hit) { Object.assign(hit, patch); return null; }
      }
      return null;
    },
    delete: async () => null,
  };
  return {
    ctx: {
      db,
      runMutation: vi.fn(),
      runAction: vi.fn(),
      runQuery: vi.fn(),
      scheduler: { runAfter: vi.fn() },
      auth: { getUserIdentity: async () => null },
    },
    tables,
  };
}

const h = (fn: any) => (fn as any)._handler ?? fn;

const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const FOUNDER_ID = 'users_1_founder';
const FOUNDER_TOKEN = 'sess-founder-plain';
const FOUNDER_HASH = hashSessionToken(FOUNDER_TOKEN);

function baseTables(): Record<string, Row[]> {
  return {
    sessions: [
      { _id: 'sessions_1', tokenHash: FOUNDER_HASH, userId: FOUNDER_ID, expiresAt: NOW + DAY, revokedAt: null },
    ],
    users: [
      { _id: FOUNDER_ID, id: FOUNDER_ID, name: 'Platform Founder', email: 'founder@fixture.example', role: 'Founder', firmId: 'firm_founder' },
    ],
    firms: [],
    matters: [],
    analytics_events: [],
    audit_logs: [],
    notifications: [],
  };
}

// ═══════════════════════════════════════════════════════════════════════
// 1. ADM-03 — MRR counts PAYING firms only
// ═══════════════════════════════════════════════════════════════════════

describe('ADM-03: getFounderMetrics revenue excludes trials and suspended firms', () => {
  it('with one paying, one trial, one suspended firm on the SAME plan, MRR is exactly one third of the plan-value sum', async () => {
    const { ctx } = makeCtx({
      ...baseTables(),
      firms: [
        { _id: 'firm_1', name: 'Paying Chambers', product: 'legal', subscriptionPlan: 'Pro', billingInterval: 'monthly', adminStatus: 'active' },
        // Trial firm: billingPlan/subscriptionPlan stays at the base tier (K-3);
        // the trial itself is Enterprise — the old sum counted the firm at its
        // plan list price anyway.
        { _id: 'firm_2', name: 'Trial Chambers', product: 'legal', subscriptionPlan: 'Pro', billingInterval: 'monthly', adminStatus: 'active', trialStartsAt: NOW - 3 * DAY, trialEndsAt: NOW + 25 * DAY, trialPlan: 'Enterprise' },
        { _id: 'firm_3', name: 'Churned Chambers', product: 'legal', subscriptionPlan: 'Pro', billingInterval: 'monthly', adminStatus: 'suspended' },
      ],
    });

    const metrics: any = await h(getFounderMetrics)(ctx, { tokenIdentifier: 'founder@fixture.example', sessionToken: FOUNDER_TOKEN });
    expect(metrics).toBeTruthy();

    // The classifier saw exactly one firm per state.
    expect(metrics.payingFirmCount).toBe(1);
    expect(metrics.trialFirmCount).toBe(1);
    expect(metrics.suspendedFirmCount).toBe(1);

    const monthly = Number(metrics.monthlyRecurringRevenue);
    const planValue = Number(metrics.planValueAllFirms);
    // 'Pro' monthly is a non-zero plan price — the plan-value sum counts all
    // three firms, MRR counts only the paying one.
    expect(monthly).toBeGreaterThan(0);
    expect(planValue).toBeGreaterThan(monthly);
    // Same plan across all three firms ⇒ MRR is exactly 1/3 of plan value.
    expect(planValue).toBeCloseTo(monthly * 3, 6);
    // Annualised platform revenue follows the same paying-only rule.
    expect(Number(metrics.platformRevenue)).toBeCloseTo(monthly * 12, -1);
  });

  it('an expired trial does NOT count as a trial and a paying-only platform keeps MRR === plan value', async () => {
    const { ctx } = makeCtx({
      ...baseTables(),
      firms: [
        { _id: 'firm_1', name: 'Paying Chambers', product: 'legal', subscriptionPlan: 'Pro', billingInterval: 'monthly', adminStatus: 'active' },
        // trialEndsAt in the past — the trial window is OVER, the firm is
        // honestly back at its base plan (paying, not trial).
        { _id: 'firm_2', name: 'Expired Trial', product: 'legal', subscriptionPlan: 'Pro', billingInterval: 'monthly', adminStatus: 'active', trialEndsAt: NOW - DAY, trialPlan: 'Enterprise' },
      ],
    });

    const metrics: any = await h(getFounderMetrics)(ctx, { tokenIdentifier: 'founder@fixture.example', sessionToken: FOUNDER_TOKEN });
    expect(metrics.trialFirmCount).toBe(0);
    expect(metrics.payingFirmCount).toBe(2);
    expect(Number(metrics.monthlyRecurringRevenue)).toBeCloseTo(Number(metrics.planValueAllFirms), 6);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// 2. ADM-01 — the real audit trail is readable and founder-gated
// ═══════════════════════════════════════════════════════════════════════

describe('ADM-01: getAuditTrail reads audit_logs, founder-gated', () => {
  it('projects audit_logs rows with firm names and the System scope', async () => {
    const { ctx } = makeCtx({
      ...baseTables(),
      firms: [
        { _id: 'firm_1', name: 'Paying Chambers', product: 'legal' },
      ],
      audit_logs: [
        { _id: 'audit_1', firmId: 'firm_1', actorId: 'users_9', actorName: 'Estate Admin', actorRole: 'Administrator', action: 'create', resource: 'gatehouse_account', resourceId: 'acct_1', metadata: { stationName: 'Main Gate' }, timestamp: NOW - 1000 },
        { _id: 'audit_2', firmId: 'system', actorId: FOUNDER_ID, actorName: 'Platform Founder', actorRole: 'Founder', action: 'subscription_request_approved', resource: 'subscription_request', resourceId: 'req_7', metadata: { planChange: 'Core → Pro' }, timestamp: NOW },
      ],
    });

    const trail: any = await h(getAuditTrail)(ctx, { tokenIdentifier: 'founder@fixture.example', sessionToken: FOUNDER_TOKEN });
    expect(trail.rows.length).toBe(2);
    expect(trail.count).toBe(2);
    expect(trail.complete).toBe(true); // 2 rows < the 200 default limit

    const row1 = trail.rows.find((r: any) => r._id === 'audit_1');
    const row2 = trail.rows.find((r: any) => r._id === 'audit_2');
    expect(row1.firmName).toBe('Paying Chambers');
    expect(row1.action).toBe('create');
    expect(row1.resource).toBe('gatehouse_account');
    expect(row2.firmName).toBe('System');
    expect(row2.actorRole).toBe('Founder');
    expect(row2.metadata).toEqual({ planChange: 'Core → Pro' });
  });

  it('refuses a non-founder session and an absent session', async () => {
    const { ctx, tables } = makeCtx(baseTables());
    tables.sessions.push({ _id: 'sessions_2', tokenHash: hashSessionToken('sess-admin-plain'), userId: 'users_2_admin', expiresAt: NOW + DAY, revokedAt: null });
    tables.users.push({ _id: 'users_2_admin', name: 'Firm Admin', email: 'admin@firm.ng', role: 'Administrator', firmId: 'firm_1' });

    await expect(h(getAuditTrail)(ctx, { tokenIdentifier: 'admin@firm.ng', sessionToken: 'sess-admin-plain' }))
      .rejects.toThrow(/founder access required/i);
    await expect(h(getAuditTrail)(ctx, { tokenIdentifier: 'founder@fixture.example' }))
      .rejects.toThrow(/verified session is required/i);
  });
});

describe('ADM-01: founder admin actions land in the server-side trail', () => {
  it('logAdminAction writes BOTH the analytics event and an audit_logs row', async () => {
    const { ctx, tables } = makeCtx({
      ...baseTables(),
      firms: [{ _id: 'firm_1', name: 'Paying Chambers', product: 'legal', subscriptionPlan: 'Pro', adminStatus: 'active' }],
    });

    const res: any = await h(logAdminAction)(ctx, {
      tokenIdentifier: 'founder@fixture.example',
      sessionToken: FOUNDER_TOKEN,
      action: 'SUSPEND FIRM',
      targetFirmId: 'firm_1',
      details: 'Chargeback investigation',
    });
    expect(res.success).toBe(true);

    // The legacy analytics row still exists (dashboards keep working).
    const analytics = tables.analytics_events.filter((e: any) => (e.event || '').startsWith('ADMIN ACTION:'));
    expect(analytics.length).toBe(1);

    // AND the append-only audit trail row exists — written SERVER-SIDE,
    // attributed to the verified founder.
    const auditRows = tables.audit_logs.filter((r: any) => r.action === 'founder_admin_action');
    expect(auditRows.length).toBe(1);
    expect(auditRows[0].firmId).toBe('firm_1');
    expect(auditRows[0].actorRole).toBe('Founder');
    expect(auditRows[0].actorName).toBe('Platform Founder');
    expect(auditRows[0].resource).toBe('platform');
    expect(auditRows[0].metadata.adminAction).toBe('SUSPEND FIRM');
    expect(auditRows[0].metadata.details).toBe('Chargeback investigation');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// 3. ATR-08 residual — gatehouse logs only expose codes to a verified station
// ═══════════════════════════════════════════════════════════════════════

describe('ATR-08 residual: getGatehouseLogs code visibility', () => {
  const PROPERTY_ID = 'prop_1';
  const CODE = '482913';

  function vmsTables(): Record<string, Row[]> {
    return {
      ...baseTables(),
      firms: [
        { _id: 'firm_1', name: 'Atrium Estates', product: 'property', subscriptionPlan: 'Komplete',
          subscriptionAddons: { vms: { status: 'active' } }, vmsEnabled: true, vmsRequestStatus: 'approved' },
      ],
      properties: [
        { _id: PROPERTY_ID, firmId: 'firm_1', name: 'Marina Court' },
      ],
      visitor_tokens: [
        { _id: 'token_1', propertyId: PROPERTY_ID, tokenCode: CODE, visitorName: 'Ada Obi', passCategory: 'visitor', status: 'active', createdAt: NOW - 60_000, checkedInAt: null, checkedOutAt: null },
      ],
      gatehouse_accounts: [],
      gatehouse_sessions: [],
      rateLimits: [],
      securityEvents: [],
    };
  }

  it('LEGACY (anonymous) mode masks the token code', async () => {
    const { ctx } = makeCtx(vmsTables());
    const logs: any[] = await h(getGatehouseLogs)(ctx, { propertyId: PROPERTY_ID });
    expect(logs.length).toBe(1);
    expect(logs[0].visitorName).toBe('Ada Obi');
    // Recognisable prefix + suffix, middle hidden — the full code is NOT
    // harvestable from the anonymous surface.
    expect(logs[0].tokenCode).toBe('48••••3');
    expect(logs[0].tokenCode).not.toBe(CODE);
  });

  it('STATION mode (verified station session) shows the full code', async () => {
    const tables = vmsTables();
    tables.gatehouse_accounts = [
      { _id: 'acct_1', propertyId: PROPERTY_ID, stationName: 'Main Gate', status: 'active' },
    ];
    tables.gatehouse_sessions = [
      { _id: 'gsess_1', tokenHash: sha256Hex('station-token-plain'), accountId: 'acct_1', propertyId: PROPERTY_ID, expiresAt: NOW + DAY },
    ];
    const { ctx } = makeCtx(tables);

    const logs: any[] = await h(getGatehouseLogs)(ctx, { propertyId: PROPERTY_ID, stationToken: 'station-token-plain' });
    expect(logs.length).toBe(1);
    expect(logs[0].tokenCode).toBe(CODE);
  });

  it('a LOCKED property (station exists) refuses the anonymous surface entirely', async () => {
    const tables = vmsTables();
    tables.gatehouse_accounts = [
      { _id: 'acct_1', propertyId: PROPERTY_ID, stationName: 'Main Gate', status: 'active' },
    ];
    const { ctx } = makeCtx(tables);

    await expect(h(getGatehouseLogs)(ctx, { propertyId: PROPERTY_ID }))
      .rejects.toThrow(/gatehouse/i);
  });
});

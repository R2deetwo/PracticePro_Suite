/**
 * sentryPhase2VisitorFlow.test.ts — SENTRY STANDALONE PRODUCTISATION PHASE 2
 * ═══════════════════════════════════════════════════════════════════════
 *
 * ADMIN-AUTHORED VISITOR AUTHORISATION + THE WALK-IN GATE FLOW (brief §7C,
 * audit §10 item 3) against the REAL Convex handlers (fixture-backed ctx,
 * `_handler(ctx, args)`, the sentryOnboarding.test.ts makeCtx verbatim).
 *
 * Before Phase 2 the ONLY pass author was a signed-in resident (the tenant
 * portal). A standalone Sentry organisation has no tenant portal, so its
 * hosts could never mint. Two new authors now feed the ONE pass pipeline:
 *
 *   • issueVisitorPass   — an estate ADMIN pre-authorises a visitor for a
 *     host from the directory (the SHARED mintVisitorPass core: unique
 *     code/passRef, validity window, duplicate-pass guard, WhatsApp leg).
 *   • recordWalkInVisitor — a signed-in gate OPERATOR (station PIN or
 *     /sentry portal) records a visitor who arrived without a pass, when
 *     the estate allows walk-ins. Same core, passCategory 'walk_in'.
 *
 * Both verify → check in → check out through the UNCHANGED gate state
 * machine. THE ACCEPTANCE (audit §14-PH2): a standalone customer completes
 * authorise → verify → record at function level — both journeys below.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  issueVisitorPass,
  recordWalkInVisitor,
  verifyToken,
  checkInVisitor,
  checkOutVisitor,
  getEstateWalkInPolicy,
  listEstateHostsForGate,
  getGatehouseLogs,
  WALK_IN_WINDOW_HOURS,
  walkInAllowed,
} from '../../convex/visitorManagement';
import { setSentryWalkInPolicy } from '../../convex/sentryPortal';
import { assertVmsEntitlement } from '../../convex/visitorManagement';
import { hashSessionToken } from '../../convex/sessions';
import { sha256Hex } from '../../convex/sha256';

type Row = Record<string, any>;

// ─── Harness (the sentryOnboarding.test.ts makeCtx, verbatim) ────────────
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
  const scheduler = { runAfter: vi.fn() };
  const ctx: any = {
    db,
    scheduler,
    runQuery: vi.fn(),
    runAction: vi.fn(),
    auth: { getUserIdentity: async () => null },
  };
  return { ctx, tables, scheduler };
}

const h = (fn: any) => (fn as any)._handler ?? fn;

// ─── A STANDALONE Sentry organisation with a LOCKED gate (one station) ───
const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const FIRM = 'firm_s1';
const ADMIN = { userEmail: 'adaeze@blueharbour.ng', sessionToken: 'sess-admin-3333' };
const STATION_TOKEN = 'station-token-1';
const PORTAL_TOKEN = 'portal-token-1';

function sentryFirm(extra: Row = {}): Row {
  return {
    _id: FIRM, id: FIRM, name: 'Blue Harbour Security Ltd', email: 'ops@blueharbour.ng',
    product: 'sentry', subscriptionPlan: 'Core', vmsEnabled: true,
    subscriptionAddons: { vms: { status: 'trial', trialEndsAt: NOW + 20 * DAY, source: 'standalone-signup' } },
    ...extra,
  };
}

function rosterHost(overrides: Row = {}): Row {
  return {
    _id: 'ten_b14', firmId: FIRM, propertyId: 'prop_1', propertyName: 'Blue Harbour Estate',
    unitId: 'prop_1:b14', unitKey: 'b14', unitName: 'B14',
    tenantId: null, tenantUserId: null, tenantContactId: 'contacts_ada',
    tenantName: 'Ada Resident', tenantPhone: '2348031234567', tenantEmail: null,
    status: 'active', startDate: null, endDate: null, rentAmount: null, paymentFrequency: null,
    cautionDeposit: null, legalFee: null, agencyFee: null, notes: null,
    source: 'sentry_onboarding', idempotencyKey: null, externalUnitId: 'PMS-U-12', accessStatus: 'active',
    ...overrides,
  };
}

function baseTables(extra: Partial<Record<string, Row[]>> = {}): Record<string, Row[]> {
  return {
    firms: [sentryFirm()],
    users: [
      { _id: 'users_admin', id: 'users_admin', name: 'Adaeze Okafor', email: 'adaeze@blueharbour.ng', role: 'Administrator', firmId: FIRM },
    ],
    sessions: [
      { _id: 'sess_admin', tokenHash: hashSessionToken('sess-admin-3333'), userId: 'users_admin', userEmail: 'adaeze@blueharbour.ng', expiresAt: NOW + DAY, revokedAt: null },
    ],
    suspendedUsers: [],
    properties: [
      { _id: 'prop_1', id: 'prop_1', firmId: FIRM, name: 'Blue Harbour Estate', address: '1 Marina Way', status: 'active', category: 'Estate' },
      { _id: 'prop_2', id: 'prop_2', firmId: FIRM, name: 'Harbour Annex', address: '2 Marina Way', status: 'active', category: 'Estate' },
      { _id: 'prop_other', id: 'prop_other', firmId: 'firm_other', name: 'Other Org Estate', address: 'Elsewhere' },
    ],
    contacts: [
      { _id: 'contacts_ada', firmId: FIRM, name: 'Ada Resident', phone: '2348031234567', contactType: 'Resident', category: 'Resident' },
    ],
    tenancies: [rosterHost()],
    visitor_tokens: [],
    audit_logs: [],
    rateLimits: [],
    securityEvents: [],
    portal_settings: [{ _id: 'ps_1', firmId: FIRM, vmsGracePeriodMinutes: 30 }],
    sentry_estate_settings: [],
    sentry_shifts: [],
    // A station on prop_1 → the gate is LOCKED (sessions required)
    gatehouse_accounts: [
      { _id: 'ga_1', firmId: FIRM, propertyId: 'prop_1', propertyName: 'Blue Harbour Estate', stationName: 'Main Gate', pinHash: 'x', pinSalt: 's', status: 'active' },
    ],
    gatehouse_sessions: [
      { _id: 'gs_1', accountId: 'ga_1', propertyId: 'prop_1', tokenHash: sha256Hex(STATION_TOKEN), createdAt: NOW - 1000, lastSeenAt: NOW - 1000, expiresAt: NOW + DAY },
    ],
    sentry_portal_sessions: [],
    app_notifications: [],
    communicationsOutbox: [],
    sentry_arrival_requests: [],
    ...extra,
  };
}

// The LAGOS (WAT, UTC+1) day — the day key the visitor flows use (visitDate,
// walk-in validity, the "not valid yet" window). A UTC day key disagreed with it
// for one hour every day (23:00–00:00 UTC) and the walk-in acceptance journey
// failed on CI (run 53214494183, 23:14 UTC) while passing locally.
const TODAY = new Date(NOW + 60 * 60 * 1000).toISOString().slice(0, 10);
const ISSUE = {
  firmId: FIRM, propertyId: 'prop_1', hostTenancyId: 'ten_b14',
  visitorName: 'Tunde Visitor', visitorPhone: '08030000007', visitDate: TODAY, expiryWindowHours: 6,
  deliveryMethod: 'client_share' as const, ...ADMIN,
};
const portalSession = (propertyId = 'prop_1') => ({
  _id: 'sps_1', tokenHash: sha256Hex(PORTAL_TOKEN), kind: 'cso', firmId: FIRM, propertyId,
  csoEmail: 'cso@blueharbour.ng', createdAt: NOW - 1000, lastSeenAt: NOW - 1000, expiresAt: NOW + DAY,
});
const walkInSettings = (policy: 'allowed' | 'disabled' = 'allowed') => ({
  _id: 'ses_1', firmId: FIRM, propertyId: 'prop_1', estateName: 'Blue Harbour Estate', estateSlug: 'blue-harbour-estate', walkInPolicy: policy,
});

// ═══ Mutation: issueVisitorPass — the admin pre-authorisation ═════════════

describe('issueVisitorPass — an administrator pre-authorises a visitor for a directory host (the SHARED mint)', () => {
  it('mints an ordinary VISITOR pass through the one pipeline, anchored on the host, naming the authorising admin', async () => {
    const { ctx, tables, scheduler } = makeCtx(baseTables());
    const out: any = await h(issueVisitorPass)(ctx, ISSUE);
    const row = tables.visitor_tokens.find((t) => t._id === out.tokenId)!;
    expect(row).toMatchObject({
      firmId: FIRM, propertyId: 'prop_1', propertyName: 'Blue Harbour Estate',
      unitId: 'prop_1:b14', unitName: 'B14',
      // residentId = the host's portal user when one exists, else the issuing admin
      residentId: 'users_admin', residentName: 'Ada Resident', residentPhone: '2348031234567',
      visitorName: 'Tunde Visitor', visitorPhone: '2348030000007',
      status: 'active', deliveryMethod: 'client_share', visitType: 'personal', visitDate: TODAY,
      passCategory: 'visitor', issuedBy: 'users_admin', issuedByName: 'Adaeze Okafor',
    });
    expect(out.tokenCode).toMatch(/^\d{6}$/);
    expect(out.passRef).toMatch(/^[A-HJ-KM-NP-Z2-9]{12}$/);
    expect(String(row.passRef)).toBe(out.passRef);
    // the window anchors at NOW for a same-day pass (the Unified Pass rule)
    expect(out.expiresAt - NOW).toBeGreaterThanOrEqual(6 * 60 * 60 * 1000 - 5000);
    expect(out.expiresAt - NOW).toBeLessThanOrEqual(6 * 60 * 60 * 1000 + 5000);
    // client_share → pass text for the admin to forward; nothing dispatched
    expect(out.message).toContain('SENTRYPASS');
    expect(out.message).toContain(out.tokenCode);
    expect(out.whatsappScheduled).toBe(false);
    expect(scheduler.runAfter).not.toHaveBeenCalled();
    // the result names the host for the admin's pass card
    expect(out).toMatchObject({ visitorName: 'Tunde Visitor', hostName: 'Ada Resident', unitName: 'B14', issuedByName: 'Adaeze Okafor' });
    expect(out.reused).toBeUndefined();
    // NO PII on the verify projection, by the resident's own rules
    expect(Object.keys(out)).not.toContain('residentPhone');
    // audited
    expect(tables.audit_logs.find((a) => a.resource === 'sentry_visitor_pass_admin')).toMatchObject({
      actorName: 'Adaeze Okafor', action: 'create', resourceId: String(out.tokenId),
      metadata: { visitorName: 'Tunde Visitor', propertyId: 'prop_1', hostTenancyId: 'ten_b14', unitName: 'B14', visitDate: TODAY, reused: false },
    });
  });

  it('residentId is the host’s portal user when the host has one; portal_api schedules the WhatsApp leg', async () => {
    const withUser = makeCtx(baseTables({ tenancies: [rosterHost({ tenantUserId: 'users_tenant' })] }));
    const out: any = await h(issueVisitorPass)(withUser.ctx, { ...ISSUE, deliveryMethod: 'portal_api', visitorPhone: '+234 803 000 0007' });
    expect(withUser.tables.visitor_tokens[0]).toMatchObject({ residentId: 'users_tenant', visitorPhone: '2348030000007', deliveryMethod: 'portal_api' });
    expect(out.whatsappScheduled).toBe(true);
    expect(out.message).toBeUndefined();
    expect(withUser.scheduler.runAfter).toHaveBeenCalledTimes(1);
  });

  it('THE DUPLICATE-PASS GUARD: a second active pass for the same visitor + estate + visit date is REUSED, never split into two records', async () => {
    const { ctx, tables } = makeCtx(baseTables());
    const first: any = await h(issueVisitorPass)(ctx, ISSUE);
    const again: any = await h(issueVisitorPass)(ctx, ISSUE);
    expect(again.reused).toBe(true);
    expect(again.tokenId).toBe(first.tokenId);
    expect(again.tokenCode).toBe(first.tokenCode);
    expect(tables.visitor_tokens).toHaveLength(1);
  });

  it('business passes cap at the estate tight window; a future visit date anchors at that day; display-only extras are validated', async () => {
    const { ctx, tables } = makeCtx(baseTables());
    const business: any = await h(issueVisitorPass)(ctx, {
      ...ISSUE, visitorPhone: '08031111111', expiryWindowHours: 24, visitType: 'business',
      expectedArrival: '14:30', accessNote: 'Gate 2, call on arrival', visitDate: '2099-01-15',
    });
    // A future visit date anchors at THAT DAY'S LAGOS MIDNIGHT (the day key is a Lagos day; it was
    // previously parsed in the server's local zone, which shifted the window by an hour).
    expect(business.expiresAt).toBe(Date.UTC(2099, 0, 15) - 60 * 60 * 1000 + 2 * 60 * 60 * 1000); // vmsBusinessExpiryHours default 2
    expect(tables.visitor_tokens[0]).toMatchObject({ visitType: 'business', expiryWindowHours: 2, expectedArrival: '14:30', accessNote: 'Gate 2, call on arrival' });
    await expect(h(issueVisitorPass)(ctx, { ...ISSUE, visitorPhone: '08032222222', expectedArrival: '25:00' })).rejects.toThrow(/Invalid expected arrival time/);
    await expect(h(issueVisitorPass)(ctx, { ...ISSUE, visitorPhone: '08032222222', visitDate: 'not-a-date' })).rejects.toThrow(/Invalid visit date/);
  });

  it("H-1 estate binding + the host rules: another firm's estate, a deactivated host, a host at another estate, a cross-firm host — nothing mints", async () => {
    const { ctx, tables } = makeCtx(baseTables());
    await expect(h(issueVisitorPass)(ctx, { ...ISSUE, propertyId: 'prop_other' })).rejects.toThrow(/Property not found in this firm/);
    await expect(h(issueVisitorPass)(ctx, { ...ISSUE, hostTenancyId: 'ten_missing' })).rejects.toThrow(/no longer exists/);
    const inactive = makeCtx(baseTables({ tenancies: [rosterHost({ status: 'ended', endReason: 'move_out' })] }));
    await expect(h(issueVisitorPass)(inactive.ctx, ISSUE)).rejects.toThrow(/deactivated — reactivate them in the directory first/);
    const elsewhere = makeCtx(baseTables({ tenancies: [rosterHost({ propertyId: 'prop_2' })] }));
    await expect(h(issueVisitorPass)(elsewhere.ctx, ISSUE)).rejects.toThrow(/lives at another estate/);
    const foreign = makeCtx(baseTables({ tenancies: [rosterHost({ firmId: 'firm_other' })] }));
    await expect(h(issueVisitorPass)(foreign.ctx, ISSUE)).rejects.toThrow(/another organisation/);
    expect(tables.visitor_tokens).toHaveLength(0);
  });

  it('the suspended-unit guard applies to the NAMED host exactly as it does to a resident caller', async () => {
    const suspended = makeCtx(baseTables({
      properties: [{ _id: 'prop_1', id: 'prop_1', firmId: FIRM, name: 'Blue Harbour Estate', address: '1 Marina Way', enforceActiveUnitStatus: true }],
      tenancies: [rosterHost({ accessStatus: 'suspended' })],
    }));
    await expect(h(issueVisitorPass)(suspended.ctx, ISSUE)).rejects.toThrow(/UNIT_ACCESS_SUSPENDED/);
    const viaContact = makeCtx(baseTables({
      properties: [{ _id: 'prop_1', id: 'prop_1', firmId: FIRM, name: 'Blue Harbour Estate', address: '1 Marina Way', enforceActiveUnitStatus: true }],
      contacts: [{ _id: 'contacts_ada', firmId: FIRM, name: 'Ada Resident', phone: '2348031234567', accessStatus: 'suspended' }],
    }));
    await expect(h(issueVisitorPass)(viaContact.ctx, ISSUE)).rejects.toThrow(/UNIT_ACCESS_SUSPENDED/);
    // without the estate's enforcement flag the same host mints normally
    const lax = makeCtx(baseTables({ tenancies: [rosterHost({ accessStatus: 'suspended' })] }));
    expect((await h(issueVisitorPass)(lax.ctx, ISSUE) as any).tokenCode).toMatch(/^\d{6}$/);
  });

  it('canonical phone validation at INSERT time (TASK 94) and a required visitor name', async () => {
    const { ctx, tables } = makeCtx(baseTables());
    await expect(h(issueVisitorPass)(ctx, { ...ISSUE, visitorPhone: 'not-a-phone' })).rejects.toThrow(/VISITOR_PHONE_INVALID/);
    await expect(h(issueVisitorPass)(ctx, { ...ISSUE, visitorName: '   ' })).rejects.toThrow(/Visitor name is required/);
    expect(tables.visitor_tokens).toHaveLength(0);
  });

  it('auth + entitlement: no session, another firm’s admin, a firm without the add-on and a mint throttle all refuse', async () => {
    const anon = makeCtx(baseTables());
    await expect(h(issueVisitorPass)(anon.ctx, { ...ISSUE, sessionToken: undefined })).rejects.toThrow(/Unauthenticated/);
    const other = makeCtx({
      ...baseTables(),
      users: [{ _id: 'users_x', id: 'users_x', name: 'Other Admin', email: 'x@other.ng', role: 'Administrator', firmId: 'firm_other' }],
      sessions: [{ _id: 'sess_x', tokenHash: hashSessionToken('sess-x-1'), userId: 'users_x', expiresAt: NOW + DAY, revokedAt: null }],
    });
    await expect(h(issueVisitorPass)(other.ctx, { ...ISSUE, sessionToken: 'sess-x-1' })).rejects.toThrow(/firm mismatch/);
    const noAddon = makeCtx({ ...baseTables(), firms: [sentryFirm({ subscriptionAddons: { vms: { status: 'none' } } })] });
    await expect(h(issueVisitorPass)(noAddon.ctx, ISSUE)).rejects.toThrow(/VMS_ADDON_REQUIRED/);
    // the administrator's mint budget: 30/hour (identity-keyed on the signed-in admin)
    const throttled = makeCtx({ ...baseTables(), rateLimits: [{ _id: 'rl_1', key: 'vms-mint-hour:admin:users_admin', count: 30, windowStart: NOW }] });
    await expect(h(issueVisitorPass)(throttled.ctx, ISSUE)).rejects.toThrow(/several visitor passes in the last hour/);
    expect(throttled.tables.visitor_tokens).toHaveLength(0);
  });
});

// ═══ Mutation: recordWalkInVisitor — the walk-in gate flow ═══════════════

describe('recordWalkInVisitor — a signed-in gate operator records a walk-in (when the estate allows it)', () => {
  const WALK = { propertyId: 'prop_1', stationToken: STATION_TOKEN, visitorName: 'Ngozi Walkin', visitorPhone: '08031234567', hostTenancyId: 'ten_b14', purpose: 'Parcel for B14', visitType: 'business' as const };

  it('a DISABLED estate (no policy row / disabled) refuses with WALK_IN_DISABLED — the pre-Phase-2 default', async () => {
    const none = makeCtx(baseTables());
    await expect(h(recordWalkInVisitor)(none.ctx, WALK)).rejects.toThrow(/WALK_IN_DISABLED/);
    const disabled = makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('disabled')] });
    await expect(h(recordWalkInVisitor)(disabled.ctx, WALK)).rejects.toThrow(/WALK_IN_DISABLED/);
    expect(none.tables.visitor_tokens).toHaveLength(0);
  });

  it('NEVER anonymous: no session, a bad token, another estate’s station or a revoked station all refuse — even on an allowed estate', async () => {
    const allowed = () => makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')] });
    await expect(h(recordWalkInVisitor)(allowed().ctx, { ...WALK, stationToken: undefined })).rejects.toThrow(/GATEHOUSE_SESSION_REQUIRED/);
    await expect(h(recordWalkInVisitor)(allowed().ctx, { ...WALK, stationToken: 'wrong' })).rejects.toThrow(/GATEHOUSE_SESSION_REQUIRED/);
    const annex = makeCtx({
      ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')],
      gatehouse_sessions: [{ _id: 'gs_2', accountId: 'ga_1', propertyId: 'prop_2', tokenHash: sha256Hex(STATION_TOKEN), createdAt: NOW, lastSeenAt: NOW, expiresAt: NOW + DAY }],
    });
    await expect(h(recordWalkInVisitor)(annex.ctx, WALK)).rejects.toThrow(/GATEHOUSE_SESSION_REQUIRED/);
    const revoked = makeCtx({
      ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')],
      gatehouse_accounts: [{ _id: 'ga_1', firmId: FIRM, propertyId: 'prop_1', propertyName: 'Blue Harbour Estate', stationName: 'Main Gate', pinHash: 'x', pinSalt: 's', status: 'revoked' }],
    });
    await expect(h(recordWalkInVisitor)(revoked.ctx, WALK)).rejects.toThrow(/GATEHOUSE_SESSION_REQUIRED/);
  });

  it('STATION session on an allowed estate → a short walk_in VISITOR pass through the same mint (code, Pass ID, Lagos visit date, nothing dispatched)', async () => {
    const { ctx, tables, scheduler } = makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')] });
    const out: any = await h(recordWalkInVisitor)(ctx, WALK);
    const row = tables.visitor_tokens.find((t) => t._id === out.tokenId)!;
    expect(row).toMatchObject({
      firmId: FIRM, propertyId: 'prop_1', unitId: 'prop_1:b14', unitName: 'B14',
      residentName: 'Ada Resident', residentPhone: '2348031234567',
      visitorName: 'Ngozi Walkin', visitorPhone: '2348031234567',
      passCategory: 'walk_in', deliveryMethod: 'none', visitType: 'business', status: 'active',
      accessNote: 'Parcel for B14',
      // a BUSINESS walk-in still caps at the estate's tight delivery window
      // (default 2h) — the same rule the admin and resident paths apply
      expiryWindowHours: 2,
      issuedBy: 'station:ga_1', issuedByName: 'Main Gate',
    });
    expect(row.visitDate).toBe(new Date(NOW + 60 * 60 * 1000).toISOString().slice(0, 10)); // WAT (UTC+1)
    expect(out.tokenCode).toMatch(/^\d{6}$/);
    expect(out).toMatchObject({ walkIn: true, visitorName: 'Ngozi Walkin', hostName: 'Ada Resident', unitName: 'B14', recordedBy: 'Main Gate' });
    expect(out.whatsappScheduled).toBe(false);
    expect(scheduler.runAfter).not.toHaveBeenCalled();
    // the session was touched
    expect(tables.gatehouse_sessions[0].lastSeenAt).toBeGreaterThanOrEqual(NOW);
    // audited as a gatehouse action
    expect(tables.audit_logs.find((a) => a.resource === 'sentry_walk_in')).toMatchObject({
      actorRole: 'gatehouse', actorName: 'Main Gate', actorId: 'station:ga_1', action: 'create', resourceId: String(out.tokenId),
    });
  });

  it('PORTAL session (CSO / shift) on an allowed estate mints too; host and phone are OPTIONAL', async () => {
    const { ctx, tables } = makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')], sentry_portal_sessions: [portalSession()] });
    const out: any = await h(recordWalkInVisitor)(ctx, { propertyId: 'prop_1', portalToken: PORTAL_TOKEN, visitorName: 'Courier' });
    expect(tables.visitor_tokens[0]).toMatchObject({
      passCategory: 'walk_in', deliveryMethod: 'none', visitorPhone: '', residentId: 'walk-in:prop_1', residentName: 'Walk-in (no host)',
      issuedBy: 'portal', issuedByName: 'Gatehouse portal',
      // a PERSONAL walk-in carries the short walk-in window
      expiryWindowHours: WALK_IN_WINDOW_HOURS, visitType: 'personal',
    });
    expect(out).toMatchObject({ hostName: null, unitName: null, recordedBy: 'Gatehouse portal' });
    // a portal session scoped to ANOTHER estate is not proof for this one
    const other = makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')], sentry_portal_sessions: [portalSession('prop_2')] });
    await expect(h(recordWalkInVisitor)(other.ctx, { propertyId: 'prop_1', portalToken: PORTAL_TOKEN, visitorName: 'Courier' })).rejects.toThrow(/GATEHOUSE_SESSION_REQUIRED/);
  });

  it('a PHONE-LESS pass never joins the duplicate guard (two phone-less walk-ins = two records); a present-but-bad phone refuses', async () => {
    const { ctx, tables } = makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')], sentry_portal_sessions: [portalSession()] });
    await h(recordWalkInVisitor)(ctx, { propertyId: 'prop_1', portalToken: PORTAL_TOKEN, visitorName: 'Courier' });
    await h(recordWalkInVisitor)(ctx, { propertyId: 'prop_1', portalToken: PORTAL_TOKEN, visitorName: 'Courier' });
    expect(tables.visitor_tokens).toHaveLength(2);
    await expect(h(recordWalkInVisitor)(ctx, { propertyId: 'prop_1', portalToken: PORTAL_TOKEN, visitorName: 'Courier', visitorPhone: 'oops' })).rejects.toThrow(/VISITOR_PHONE_INVALID/);
    // a host at the gate follows the SAME host rules as the admin path
    const inactive = makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')], tenancies: [rosterHost({ status: 'ended' })] });
    await expect(h(recordWalkInVisitor)(inactive.ctx, WALK)).rejects.toThrow(/deactivated/);
  });

  it('a bad name refuses; the gate stays entitled and throttled (30/min per estate)', async () => {
    const allowed = () => makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')] });
    await expect(h(recordWalkInVisitor)(allowed().ctx, { ...WALK, visitorName: ' ' })).rejects.toThrow(/Visitor name is required/);
    const expired = () => makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')], firms: [sentryFirm({ subscriptionAddons: { vms: { status: 'trial', trialEndsAt: NOW - DAY } } })] });
    await expect(h(recordWalkInVisitor)(expired().ctx, WALK)).rejects.toThrow(/VMS_TRIAL_EXPIRED/);
    const throttled = makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')], rateLimits: [{ _id: 'rl_1', key: 'vms-walkin:prop_1', count: 30, windowStart: NOW }] });
    await expect(h(recordWalkInVisitor)(throttled.ctx, WALK)).rejects.toThrow(/Too many walk-in recordings/);
  });
});

// ═══ Queries: the policy read + the gate's host pick ═════════════════════

describe('walk-in configuration reads + the gate host list', () => {
  it('walkInAllowed is pure over the settings row; getEstateWalkInPolicy reads allowed/disabled + the window; an unknown estate reads disabled', async () => {
    expect(walkInAllowed(null)).toBe(false);
    expect(walkInAllowed({ walkInPolicy: 'disabled' })).toBe(false);
    expect(walkInAllowed({ walkInPolicy: 'allowed' })).toBe(true);
    const { ctx } = makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')] });
    expect(await h(getEstateWalkInPolicy)(ctx, { propertyId: 'prop_1' })).toEqual({ walkInPolicy: 'allowed', windowHours: WALK_IN_WINDOW_HOURS });
    expect(WALK_IN_WINDOW_HOURS).toBe(4);
    const off = makeCtx(baseTables());
    expect(await h(getEstateWalkInPolicy)(off.ctx, { propertyId: 'prop_1' })).toEqual({ walkInPolicy: 'disabled', windowHours: 4 });
    expect(await h(getEstateWalkInPolicy)(off.ctx, { propertyId: 'nope' })).toEqual({ walkInPolicy: 'disabled', windowHours: 4 });
  });

  it('listEstateHostsForGate needs a session scoped to the estate and returns names + units ONLY (no phones) for ACTIVE hosts', async () => {
    const tables = baseTables({
      tenancies: [rosterHost(), rosterHost({ _id: 'ten_c3', unitKey: 'c3', unitName: 'C3', tenantName: 'Ola Bode', tenantPhone: '2347012345678' }), rosterHost({ _id: 'ten_gone', unitKey: 'g1', unitName: 'G1', tenantName: 'Gone Host', status: 'ended' })],
    });
    const { ctx } = makeCtx(tables);
    await expect(h(listEstateHostsForGate)(ctx, { propertyId: 'prop_1' })).rejects.toThrow(/GATEHOUSE_SESSION_REQUIRED/);
    await expect(h(listEstateHostsForGate)(ctx, { propertyId: 'prop_2', stationToken: STATION_TOKEN })).rejects.toThrow(/GATEHOUSE_SESSION_REQUIRED/);
    const out: any = await h(listEstateHostsForGate)(ctx, { propertyId: 'prop_1', stationToken: STATION_TOKEN });
    expect(out).toEqual([
      { tenancyId: 'ten_b14', tenantName: 'Ada Resident', unitName: 'B14' },
      { tenancyId: 'ten_c3', tenantName: 'Ola Bode', unitName: 'C3' },
    ]);
    expect(JSON.stringify(out)).not.toContain('phone');
    const portal = makeCtx({ ...tables, sentry_portal_sessions: [portalSession()] });
    expect(await h(listEstateHostsForGate)(portal.ctx, { propertyId: 'prop_1', portalToken: PORTAL_TOKEN })).toHaveLength(2);
  });
});

// ═══ Mutation: setSentryWalkInPolicy — the admin-only estate switch ══════

describe('setSentryWalkInPolicy — the estate admin flips walk-ins; the gate never can', () => {
  const CALL = { firmId: FIRM, propertyId: 'prop_1', walkInPolicy: 'allowed' as const, ...ADMIN };

  it('creates the settings row when none exists (name + slug so the engine invariants hold), flips the gate policy, and audits', async () => {
    const { ctx, tables } = makeCtx(baseTables());
    const out: any = await h(setSentryWalkInPolicy)(ctx, CALL);
    expect(out).toEqual({ success: true, walkInPolicy: 'allowed' });
    expect(tables.sentry_estate_settings[0]).toMatchObject({ firmId: FIRM, propertyId: 'prop_1', estateName: 'Blue Harbour Estate', estateSlug: 'blue-harbour-estate', walkInPolicy: 'allowed' });
    expect(await h(getEstateWalkInPolicy)(ctx, { propertyId: 'prop_1' })).toMatchObject({ walkInPolicy: 'allowed' });
    // back off again → the SAME row is patched (one settings row per estate)
    await h(setSentryWalkInPolicy)(ctx, { ...CALL, walkInPolicy: 'disabled' });
    expect(tables.sentry_estate_settings).toHaveLength(1);
    expect(await h(getEstateWalkInPolicy)(ctx, { propertyId: 'prop_1' })).toMatchObject({ walkInPolicy: 'disabled' });
    expect(tables.audit_logs.filter((a) => a.resource === 'sentry_walk_in_policy').map((a) => a.metadata.walkInPolicy)).toEqual(['allowed', 'disabled']);
  });

  it('patches ONLY the policy on an existing settings row (the CSO / rotation / webhook configuration survives)', async () => {
    const existing = { ...walkInSettings('disabled'), csoName: 'Tunde Cso', csoEmail: 'cso@blueharbour.ng', rotationSchedule: '12h', logRetentionDays: 90, outboundWebhookUrl: 'https://pms.example/hook' };
    const { ctx, tables } = makeCtx({ ...baseTables(), sentry_estate_settings: [existing] });
    await h(setSentryWalkInPolicy)(ctx, CALL);
    expect(tables.sentry_estate_settings[0]).toMatchObject({ walkInPolicy: 'allowed', csoName: 'Tunde Cso', csoEmail: 'cso@blueharbour.ng', rotationSchedule: '12h', logRetentionDays: 90, outboundWebhookUrl: 'https://pms.example/hook' });
  });

  it('admin-only and firm-bound: no session, another firm’s admin, another firm’s estate and an unentitled firm are all refused', async () => {
    const anon = makeCtx(baseTables());
    await expect(h(setSentryWalkInPolicy)(anon.ctx, { firmId: FIRM, propertyId: 'prop_1', walkInPolicy: 'allowed' })).rejects.toThrow(/Unauthenticated/);
    const other = makeCtx({
      ...baseTables(),
      users: [{ _id: 'users_x', id: 'users_x', name: 'Other Admin', email: 'x@other.ng', role: 'Administrator', firmId: 'firm_other' }],
      sessions: [{ _id: 'sess_x', tokenHash: hashSessionToken('sess-x-1'), userId: 'users_x', expiresAt: NOW + DAY, revokedAt: null }],
    });
    await expect(h(setSentryWalkInPolicy)(other.ctx, { ...CALL, sessionToken: 'sess-x-1' })).rejects.toThrow(/firm mismatch/);
    const foreign = makeCtx(baseTables());
    await expect(h(setSentryWalkInPolicy)(foreign.ctx, { ...CALL, propertyId: 'prop_other' })).rejects.toThrow(/Estate not found in this firm/);
    const noAddon = makeCtx({ ...baseTables(), firms: [sentryFirm({ subscriptionAddons: { vms: { status: 'none' } } })] });
    await expect(h(setSentryWalkInPolicy)(noAddon.ctx, CALL)).rejects.toThrow(/VMS_ADDON_REQUIRED/);
    expect(foreign.tables.sentry_estate_settings).toHaveLength(0);
  });
});

// ═══ THE ACCEPTANCE: authorise → verify → record, for BOTH new authors ════
// "a standalone customer can complete authorise → verify → record" — with
// no TenantPortal, no Atrium workspace: the admin surface + the gate.

describe('ACCEPTANCE (§14-PH2) — the standalone visitor journey, admin-authored', () => {
  it('authorise (issueVisitorPass) → verify (verifyToken) → record (checkInVisitor → checkOutVisitor → the gate log)', async () => {
    const { ctx, tables } = makeCtx(baseTables());
    // 1. AUTHORISE — the administrator, for a directory host
    const pass: any = await h(issueVisitorPass)(ctx, { ...ISSUE, expectedArrival: '14:30', accessNote: 'Gate 2, call on arrival' });
    // 2. VERIFY — the operator's proof is the CODE at this estate (station session: the gate is locked)
    const verified: any = await h(verifyToken)(ctx, { tokenCode: pass.tokenCode, propertyId: 'prop_1', stationToken: STATION_TOKEN });
    expect(verified).toMatchObject({
      valid: true, visitorName: 'Tunde Visitor', estateName: 'Blue Harbour Estate', unitName: 'B14', residentName: 'Ada Resident',
      passCategory: 'visitor', issuedByName: 'Adaeze Okafor', expectedArrival: '14:30', accessNote: 'Gate 2, call on arrival', visitType: 'personal',
    });
    expect(verified.visitorPhone).toBeUndefined();
    // a verified pass alone never admits twice: duplicate entry is a state, not an error
    // 3. RECORD — arrival, then departure, through the unchanged state machine
    const inRow: any = await h(checkInVisitor)(ctx, { tokenCode: pass.tokenCode, propertyId: 'prop_1', stationToken: STATION_TOKEN, gatekeeperName: 'Main Gate' });
    expect(inRow.success).toBe(true);
    const stored = tables.visitor_tokens[0];
    expect(stored).toMatchObject({ status: 'used', checkedInBy: 'Main Gate', passCategory: 'visitor', issuedBy: 'users_admin' });
    expect(stored.checkedInAt).toBeTypeOf('number');
    const again: any = await h(verifyToken)(ctx, { tokenCode: pass.tokenCode, propertyId: 'prop_1', stationToken: STATION_TOKEN });
    expect(again).toMatchObject({ valid: false, reason: 'already_inside' });
    const outRow: any = await h(checkOutVisitor)(ctx, { tokenCode: pass.tokenCode, propertyId: 'prop_1', stationToken: STATION_TOKEN });
    expect(outRow.success).toBe(true);
    expect(tables.visitor_tokens[0].checkedOutAt).toBeTypeOf('number');
    // the gate log carries the record
    const log: any = await h(getGatehouseLogs)(ctx, { propertyId: 'prop_1', stationToken: STATION_TOKEN });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ visitorName: 'Tunde Visitor', tokenCode: pass.tokenCode, passCategory: 'visitor', status: 'used' });
    expect(log[0].checkedInAt).toBeTypeOf('number');
    expect(log[0].checkedOutAt).toBeTypeOf('number');
    // the anonymous terminal (no session) could never have done any of this on a locked estate
    await expect(h(verifyToken)(ctx, { tokenCode: pass.tokenCode, propertyId: 'prop_1' })).rejects.toThrow(/GATEHOUSE_SESSION_REQUIRED/);
  });

  // 2027-01-01 defect closure (CI run 53214494183): every visitor day key is a
  // LAGOS day, but its "T00:00:00" was parsed in the SERVER'S LOCAL ZONE (UTC on
  // CI/Vercel). In the daily 23:00-00:00 UTC window (= 00:00-01:00 Lagos) a
  // same-day pass read as future-dated (expiry anchored at the next UTC
  // midnight) and as "not valid yet" at the gate. Day keys now resolve to Lagos
  // midnight wherever the server runs.
  it('in the Lagos-midnight hour (23:00-00:00 UTC) a same-day pass is live immediately - no dead zone', async () => {
    const { ctx, tables } = makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')] });
    const realNow = Date.now();
    // 23:30 UTC of the CURRENT UTC day (always within the admin session's 24h
    // validity): the Lagos day is already TOMORROW (00:30 WAT).
    const utcToday = new Date(NOW).toISOString().slice(0, 10);
    const deadZone = new Date(`${utcToday}T23:30:00Z`).getTime();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(deadZone);
      const lagosDay = new Date(deadZone + 60 * 60 * 1000).toISOString().slice(0, 10);
      expect(lagosDay > utcToday).toBe(true); // the premise: Lagos is a day ahead of UTC
      const staff: any = await h(issueVisitorPass)(ctx, { ...ISSUE, visitDate: lagosDay });
      expect(staff.expiresAt - deadZone).toBeLessThanOrEqual(6 * 60 * 60 * 1000 + 1000); // same-day anchor = NOW
      expect(staff.expiresAt - deadZone).toBeGreaterThanOrEqual(6 * 60 * 60 * 1000 - 1000);
      const walkIn: any = await h(recordWalkInVisitor)(ctx, { propertyId: 'prop_1', stationToken: STATION_TOKEN, visitorName: 'Late Guest', hostTenancyId: 'ten_b14', purpose: 'Parcel' });
      const verified: any = await h(verifyToken)(ctx, { tokenCode: walkIn.tokenCode, propertyId: 'prop_1', stationToken: STATION_TOKEN });
      expect(verified.valid).toBe(true);
      expect((await h(checkInVisitor)(ctx, { tokenCode: walkIn.tokenCode, propertyId: 'prop_1', stationToken: STATION_TOKEN, gatekeeperName: 'Main Gate' }) as any).success).toBe(true);
      expect(tables.visitor_tokens.find((t: any) => t.tokenCode === walkIn.tokenCode)?.status).toBe('used'); // the staff pass minted first is row 0
      // the day AFTER the Lagos day is still a future-dated pass: not valid yet
      const [y, m, d] = lagosDay.split('-').map(Number);
      const nextDay = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
      const future: any = await h(issueVisitorPass)(ctx, { ...ISSUE, visitDate: nextDay, visitorPhone: '08032222222' });
      const futureVerify: any = await h(verifyToken)(ctx, { tokenCode: future.tokenCode, propertyId: 'prop_1', stationToken: STATION_TOKEN });
      expect(futureVerify.valid).toBe(false);
      expect(String(futureVerify.reason)).toMatch(/not_yet_valid|valid_from|not valid/i);
    } finally {
      vi.useRealTimers();
      void realNow;
    }
  });

  // 2026-12-25 defect closure (found in LIVE production verification): the
  // gate's CHECK-IN write never applied the pass's validity window — only
  // `status === "active"` — so an expired pass was admitted at the gate
  // while the public verifyToken refused it. The gate now enforces the SAME
  // window (visit date − grace … expiresAt + grace) and persists refusals
  // as security events like every other denied path.
  it('the GATE refuses an expired pass (not just verifyToken) and logs the refusal', async () => {
    const { ctx, tables } = makeCtx(baseTables());
    // Anchor the clock INSIDE the pass's validity window for the issue.
    const realNow = Date.now();
    const fixedNow = new Date(`${TODAY}T12:00:00Z`).getTime();
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);
    try {
      const pass: any = await h(issueVisitorPass)(ctx, { ...ISSUE, visitDate: TODAY, expiryWindowHours: 2 });
      // The window closes; the pass row stays "active" (no sweeper ran).
      vi.setSystemTime(fixedNow + 10 * 60 * 60 * 1000); // 10h later > 2h window + 30m grace
      await expect(h(checkInVisitor)(ctx, { tokenCode: pass.tokenCode, propertyId: 'prop_1', stationToken: STATION_TOKEN, gatekeeperName: 'Main Gate' }))
        .rejects.toThrow(/expired/i);
      expect(tables.visitor_tokens[0].status).toBe('active'); // not admitted
      const denied = tables.securityEvents.find((e: any) => String(e.details).includes('checkin_expired'));
      expect(denied).toBeTruthy(); // the refusal is auditable
      // Well before the visit date: not valid yet.
      vi.setSystemTime(new Date(`${TODAY}T00:00:00Z`).getTime() - 24 * 60 * 60 * 1000);
      await expect(h(checkInVisitor)(ctx, { tokenCode: pass.tokenCode, propertyId: 'prop_1', stationToken: STATION_TOKEN, gatekeeperName: 'Main Gate' }))
        .rejects.toThrow(/not valid yet/i);
    } finally {
      vi.useRealTimers();
      void realNow;
    }
  });
});

describe('ACCEPTANCE (§14-PH2) — the walk-in journey, gate-authored', () => {
  it('record walk-in (recordWalkInVisitor) → verify (verifyToken) → check in → check out; the log shows a walk_in pass', async () => {
    const { ctx, tables } = makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')] });
    // 1. RECORD AT THE GATE — the signed-in station
    const pass: any = await h(recordWalkInVisitor)(ctx, { propertyId: 'prop_1', stationToken: STATION_TOKEN, visitorName: 'Late Guest', hostTenancyId: 'ten_b14', purpose: 'Delivering a parcel' });
    // 2. VERIFY — the fresh code, same verifier
    const verified: any = await h(verifyToken)(ctx, { tokenCode: pass.tokenCode, propertyId: 'prop_1', stationToken: STATION_TOKEN });
    expect(verified).toMatchObject({ valid: true, visitorName: 'Late Guest', residentName: 'Ada Resident', passCategory: 'walk_in', issuedByName: 'Main Gate', accessNote: 'Delivering a parcel' });
    // 3. ADMIT + DEPART
    expect((await h(checkInVisitor)(ctx, { tokenCode: pass.tokenCode, propertyId: 'prop_1', stationToken: STATION_TOKEN, gatekeeperName: 'Main Gate' }) as any).success).toBe(true);
    expect((await h(checkOutVisitor)(ctx, { tokenCode: pass.tokenCode, propertyId: 'prop_1', stationToken: STATION_TOKEN }) as any).success).toBe(true);
    const row = tables.visitor_tokens[0];
    expect(row).toMatchObject({ passCategory: 'walk_in', status: 'used' });
    expect(row.checkedOutAt).toBeTypeOf('number');
    // via the /sentry portal session too (the other operator proof)
    const portal = makeCtx({ ...baseTables(), sentry_estate_settings: [walkInSettings('allowed')], sentry_portal_sessions: [portalSession()] });
    const p2: any = await h(recordWalkInVisitor)(portal.ctx, { propertyId: 'prop_1', portalToken: PORTAL_TOKEN, visitorName: 'Portal Guest' });
    expect((await h(verifyToken)(portal.ctx, { tokenCode: p2.tokenCode, propertyId: 'prop_1', portalToken: PORTAL_TOKEN }) as any).valid).toBe(true);
    expect((await h(checkInVisitor)(portal.ctx, { tokenCode: p2.tokenCode, propertyId: 'prop_1', portalToken: PORTAL_TOKEN }) as any).success).toBe(true);
    expect(portal.tables.visitor_tokens[0]).toMatchObject({ checkedInBy: 'Gatekeeper device', passCategory: 'walk_in' });
    // the gate board takes a station session (its only session arg) — codes visible in station mode
    const log: any = await h(getGatehouseLogs)(portal.ctx, { propertyId: 'prop_1', stationToken: STATION_TOKEN });
    expect(log.map((l: any) => l.visitorName)).toEqual(['Portal Guest']);
  });
});

// ═══ Source contracts — the "no forked pipeline" promise ═════════════════

describe('source contracts — ONE mint, ONE verification, no forked pass pipeline', () => {
  const read = (p: string) => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../..', p), 'utf8');
  it('all three authors call the shared mintVisitorPass and the resident path still owns identity + H-1 + the suspended-unit guard', () => {
    const src = read('convex/visitorManagement.ts');
    expect(src.match(/return mintVisitorPass\(ctx, \{/g)).toHaveLength(1);   // generateVisitorToken
    expect(src.match(/const minted = await mintVisitorPass\(ctx, \{/g)).toHaveLength(2); // issueVisitorPass + recordWalkInVisitor
    for (const fn of ['issueVisitorPass', 'recordWalkInVisitor', 'getEstateWalkInPolicy', 'listEstateHostsForGate']) {
      expect(src).toContain(`export const ${fn} = `);
    }
    // the walk-in recorder never writes visitor_tokens directly — only the mint inserts
    expect(src).not.toMatch(/recordWalkInVisitor[\s\S]{0,400}ctx\.db\.insert\("visitor_tokens"/);
    // the schema accepts the one new visitor-side category and the per-estate policy
    const schema = read('convex/schema.ts');
    expect(schema).toContain('walkInPolicy: v.optional(v.union(v.literal("disabled"), v.literal("allowed")))');
    expect(schema).toContain("'visitor' | 'staff' | 'walk_in'");
  });
  it('assertVmsEntitlement stays the single gate (the new paths reuse it; no product-scope bypass was added)', async () => {
    const src = read('convex/visitorManagement.ts');
    expect(src).toMatch(/issueVisitorPass = mutation\([\s\S]*?await assertVmsEntitlement\(ctx, args\.firmId\)/);
    expect(src).toMatch(/recordWalkInVisitor = mutation\([\s\S]*?await assertVmsEntitlementForProperty\(ctx, args\.propertyId, true\)/);
    // an unentitled standalone organisation is refused through the same door
    const { ctx } = makeCtx({ ...baseTables(), firms: [sentryFirm({ vmsEnabled: false })] });
    await expect(assertVmsEntitlement(ctx, FIRM)).rejects.toThrow(/VMS_NOT_ENABLED/);
  });
});

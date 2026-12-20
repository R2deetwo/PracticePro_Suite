/**
 * sentryAccessSecurity.test.ts — SENTRY ACCESS cross-tenant isolation round
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Regression tests for the audit findings (2026-12-20, docs/audits/
 * 2026-12-20-sentry-access-independence-audit.md §1.3). The owner's
 * instruction: treat the cross-estate security review as a PRIORITY —
 * these pins exist so none of the fixed holes can reopen silently.
 *
 *   H-1  a resident of firm A can no longer mint a pass at firm B's estate
 *        (property ↔ firm binding + no-firm callers rejected + unit
 *        binding when the resident has tenancies)
 *   H-2  the admin external-sync door can no longer touch another firm's
 *        estate (property ↔ firm binding, mirroring roster import)
 *   H-3  gate-surface security events carry the estate's firmId and the
 *        security report filters swept rows by the caller's firm
 *   H-4  /sentry/sync: per-estate secret path (fresh timestamp REQUIRED),
 *        global-secret fallback, header/body estate mismatch → 403, bad
 *        signature → 401, eventId dedupe, per-estate rate limit
 *   H-5  roster import no longer links contacts across firms by phone
 *   H-7  unattributed security events no longer reach every CSO's alerts
 *   H-8  naming a firm "PracticePro …" no longer bypasses the entitlement
 *   S-1  outbound webhook SSRF guard (localhost/private/metadata blocked)
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { generateVisitorToken, checkInVisitor, getSentrySecurityReport } from '../../convex/visitorManagement';
import { syncExternalUnitStatus } from '../../convex/sentryExternalSync';
import { handleSentrySyncWebhook } from '../../convex/sentryExternalSync';
import { importEstateRoster } from '../../convex/sentryOnboarding';
import { getEstateSecurityAlerts } from '../../convex/sentryPortal';
import { computeChakraSignature } from '../../convex/sentryWebhook';
import {
    outboundWebhookUrlRejection,
    isPrivateWebhookHost,
    generateEstateSyncSecret,
    isFreshSyncTimestamp,
} from '../../convex/sentrySyncSecurity';
import { hashSessionToken } from '../../convex/sessions';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolvePath(here, '../../convex/sentrySyncSecurity.ts'))
    ? resolvePath(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf8');

type Row = Record<string, any>;

// ─── Harness (the house makeCtx, verbatim from sentryExternalSync.test.ts) ─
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
    runMutation: vi.fn(),
    scheduler: { runAfter: vi.fn() },
    auth: { getUserIdentity: async () => null },
  };
  return { ctx, tables };
}

const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const h = (fn: any) => (fn as any)._handler ?? fn;

const ESTATE = 'prop_1';
const ESTATE_FIRM2 = 'prop_2';
const RESIDENT = 'users_1';

function baseTables(): Record<string, Row[]> {
  return {
    firms: [
      { _id: 'firm_1', id: 'firm-1', name: 'Lagoon Estates', email: 'admin@lagoon.ng', subscriptionPlan: 'Komplete',
        subscriptionAddons: { vms: { status: 'active' } }, vmsEnabled: true, vmsRequestStatus: 'approved' },
      { _id: 'firm_2', id: 'firm-2', name: 'Ikoyi Gardens', email: 'admin@ikoyi.ng', subscriptionPlan: 'Komplete',
        subscriptionAddons: { vms: { status: 'active' } }, vmsEnabled: true, vmsRequestStatus: 'approved' },
    ],
    users: [
      { _id: RESIDENT, id: RESIDENT, name: 'Ada Resident', email: 'ada@res.ng', role: 'Tenant', firmId: 'firm-1',
        phone: '+2348010000001', tokenIdentifier: 'ada@res.ng' },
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
      { _id: ESTATE_FIRM2, id: ESTATE_FIRM2, firmId: 'firm-2', name: 'Ikoyi Gate', address: '4 Bourdillon Rd' },
    ],
    contacts: [
      // NOTE: phone strings are the digit-only E.164 shape normaliseNgPhone
      // produces ("2348010000001", no "+"); CSV values pass through the
      // same normaliser, so fixture rows and import rows meet.
      { _id: 'contact_1', firmId: 'firm-1', name: 'Ada Resident', phone: '2348010000001' },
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
    sentry_sync_events: [],
    analytics_events: [],
    subscriptionAddons: [],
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

// ═══ H-1 — cross-estate pass minting ══════════════════════════════════════

describe('H-1: pass minting is estate-bound to the caller firm', () => {
  it('a firm-1 resident cannot mint a pass whose propertyId is firm-2 estate', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    await expect(h(generateVisitorToken)(ctx, mintArgs({ propertyId: ESTATE_FIRM2 })))
      .rejects.toThrow(/not found in this firm/i);
    expect(t.visitor_tokens.length).toBe(0);
  });

  it('a session-less / firm-less caller can never mint (the firm binding is enforceable)', async () => {
    const t = baseTables();
    // The user row has NO firmId — the strict check rejects the mint.
    t.users[0].firmId = undefined as any;
    const { ctx } = makeCtx(t);
    await expect(h(generateVisitorToken)(ctx, mintArgs()))
      .rejects.toThrow(/not linked to a workspace/i);
    expect(t.visitor_tokens.length).toBe(0);
  });

  it('when the resident has tenancies at the estate, a foreign unit is refused', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    await expect(h(generateVisitorToken)(ctx, mintArgs({ unitId: 'unit_of_neighbour' })))
      .rejects.toThrow(/not one of your units/i);
    expect(t.visitor_tokens.length).toBe(0);
  });

  it('the legitimate mint path is untouched (own estate + own unit passes)', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    const minted: any = await h(generateVisitorToken)(ctx, mintArgs());
    expect(minted.tokenCode).toBeTruthy();
    expect(t.visitor_tokens.length).toBe(1);
    expect(t.visitor_tokens[0].reusable).toBe(false);
  });
});

// ═══ H-2 — admin sync door estate binding ═════════════════════════════════

describe('H-2: the admin sync door is estate-bound', () => {
  it('firm-1 staff cannot flip accessStatus on firm-2 tenancies', async () => {
    const t = baseTables();
    t.tenancies.push({
      _id: 'ten_2', firmId: 'firm-2', propertyId: ESTATE_FIRM2, unitId: 'u2', unitKey: 'A1', unitName: 'A1',
      tenantUserId: null, tenantContactId: null, tenantName: 'Ikoyi Resident', status: 'active',
      externalUnitId: 'PMS-U-99', createdAt: '2026-01-01',
    });
    const { ctx } = makeCtx(t);
    await expect(h(syncExternalUnitStatus)(ctx, {
      firmId: 'firm-1',
      propertyId: ESTATE_FIRM2,
      externalUnitId: 'PMS-U-99',
      accessStatus: 'suspended',
      sessionToken: 'sess-admin-2222',
    })).rejects.toThrow(/Estate not found in this firm/i);
    expect(t.tenancies[1].accessStatus).toBeUndefined();
  });

  it('the caller own-firm door still works end-to-end', async () => {
    const t = baseTables();
    t.tenancies[0].externalUnitId = 'PMS-U-12';
    const { ctx } = makeCtx(t);
    // The admin door schedules the shared sync core through runMutation —
    // dispatch it on argument shape (Convex function refs are opaque
    // proxy objects; shape matching is the deterministic test seam).
    ctx.runMutation = async (_ref: any, args: any) => {
      if (args && args.accessStatus && args.propertyId) {
        const rows = t.tenancies.filter(
          (x: any) => String(x.propertyId) === String(args.propertyId)
            && args.externalUnitId && String(x.externalUnitId) === String(args.externalUnitId));
        for (const row of rows) row.accessStatus = args.accessStatus;
        return { tenancies: rows.length, contacts: 0, accessStatus: args.accessStatus };
      }
      return null;
    };
    const r: any = await h(syncExternalUnitStatus)(ctx, {
      firmId: 'firm-1',
      propertyId: ESTATE,
      externalUnitId: 'PMS-U-12',
      accessStatus: 'suspended',
      sessionToken: 'sess-admin-2222',
    });
    expect(r.tenancies).toBe(1);
    expect(t.tenancies[0].accessStatus).toBe('suspended');
  });
});

// ═══ H-3 — firm-attributed security events + report scoping ═══════════════

describe('H-3: gate events are firm-attributed; the report cannot leak other estates', () => {
  it('a rejected check-in stamps the estate firm on the security event', async () => {
    const t = baseTables();
    t.visitor_tokens = [{
      _id: 'vt_1', firmId: 'firm-1', propertyId: ESTATE, propertyName: 'Palm Grove',
      residentId: RESIDENT, visitorName: 'Tunde Visitor', visitorPhone: '+2348020000009',
      tokenCode: '111222', passRef: 'A7K2M9P4Q6R8', deliveryMethod: 'client_share',
      status: 'revoked', visitDate: new Date(NOW).toISOString().split('T')[0],
      expiresAt: NOW + DAY, expiryWindowHours: 6, gracePeriodMinutes: 30,
      createdAt: NOW - 3_600_000, updatedAt: NOW - 3_600_000,
    }];
    const { ctx } = makeCtx(t);
    await expect(h(checkInVisitor)(ctx, { tokenCode: '111222', propertyId: ESTATE }))
      .rejects.toThrow(/revoked/i);
    const evt = t.securityEvents.find((e: any) => e.eventType === 'sentry_pass_attempt_rejected');
    expect(evt).toBeTruthy();
    if (!evt) return;
    expect(String(evt.firmId)).toBe('firm-1');
    expect(JSON.parse(evt.details).propertyId).toBe(ESTATE);
  });

  it('the security report never returns another firm events — with or without a property filter', async () => {
    const t = baseTables();
    // firm-2's estate had a denied entry (firm-stamped post-fix)…
    t.securityEvents.push({
      _id: 'se_2', firmId: 'firm-2', eventType: 'sentry_denied_entry',
      details: JSON.stringify({ propertyId: ESTATE_FIRM2, tokenCode: '999888', reason: 'no pass' }),
      timestamp: NOW - 1_000,
    });
    // …and firm-1's own one.
    t.securityEvents.push({
      _id: 'se_1', firmId: 'firm-1', eventType: 'sentry_denied_entry',
      details: JSON.stringify({ propertyId: ESTATE, tokenCode: '111222', reason: 'no pass' }),
      timestamp: NOW - 2_000,
    });
    const { ctx } = makeCtx(t);
    const report: any = await h(getSentrySecurityReport)(ctx, {
      from: NOW - DAY, to: NOW + DAY, sessionToken: 'sess-admin-2222',
    });
    expect(report.counts.denied).toBe(1);
    const codes = report.events.map((e: any) => e.detail?.tokenCode);
    expect(codes).toContain('111222');
    expect(codes).not.toContain('999888');
  });
});

// ═══ H-5 — roster import cannot link contacts across firms ════════════════

describe('H-5: roster contact matching is firm-scoped', () => {
  it('a phone that exists under ANOTHER firm creates THIS firm contact, not a cross-firm link', async () => {
    const t = baseTables();
    // Same phone (digit-only E.164), different firm — the poison row the
    // old code matched.
    t.contacts.push({ _id: 'contact_ikoyi', firmId: 'firm-2', name: 'Ikoyi Twin', phone: '2348030000002' });
    const { ctx } = makeCtx(t);
    const csv = 'unit,residentName,phone\nA1,Ada FirmOne,+2348030000002';
    const r: any = await h(importEstateRoster)(ctx, {
      firmId: 'firm-1', propertyId: ESTATE, csv, sessionToken: 'sess-admin-2222',
    });
    expect(r.success).toBe(true);
    // A NEW contact in firm-1 — firm-2's row is untouched.
    expect(r.contactsCreated).toBe(1);
    const created = t.contacts[t.contacts.length - 1];
    expect(String(created.firmId)).toBe('firm-1');
    expect(created._id).not.toBe('contact_ikoyi');
    // And the tenancy links THIS firm's contact.
    const tenancy = t.tenancies.find((x: any) => x.unitKey === 'a1');
    expect(tenancy).toBeTruthy();
    if (!tenancy) return;
    expect(String(tenancy.firmId)).toBe('firm-1');
  });

  it('re-importing the same roster is still idempotent WITHIN the firm', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    const csv = 'unit,residentName,phone\nB14,Ada Resident,+2348010000001';
    const first: any = await h(importEstateRoster)(ctx, {
      firmId: 'firm-1', propertyId: ESTATE, csv, sessionToken: 'sess-admin-2222',
    });
    const second: any = await h(importEstateRoster)(ctx, {
      firmId: 'firm-1', propertyId: ESTATE, csv, sessionToken: 'sess-admin-2222',
    });
    expect(first.contactsExisting).toBe(1); // the pre-existing firm-1 contact matched
    expect(second.tenanciesCreated).toBe(0);
    expect(second.contactsCreated).toBe(0);
  });
});

// ═══ H-7 — CSO alerts show only THIS estate's events ══════════════════════

describe('H-7: unattributed events never reach a CSO alert view', () => {
  it('events without a propertyId are dropped; events for ANOTHER estate are dropped', async () => {
    const t = baseTables();
    const sessionHash = 'a'.repeat(64);
    t.sentry_portal_sessions = [{
      _id: 'psess_1', tokenHash: sessionHash, kind: 'cso', firmId: 'firm-1',
      propertyId: ESTATE, expiresAt: NOW + 3_600_000,
    }];
    t.securityEvents = [
      { _id: 'e1', eventType: 'sentry_verify_invalid', details: JSON.stringify({ propertyId: ESTATE, stage: 'invalid_lookup' }), timestamp: NOW - 1_000 },
      { _id: 'e2', eventType: 'sentry_portal_login_failed', details: JSON.stringify({ email: 'ghost@nowhere.ng', stage: 'unknown_identity' }), timestamp: NOW - 2_000 },
      { _id: 'e3', eventType: 'sentry_verify_invalid', details: JSON.stringify({ propertyId: ESTATE_FIRM2, stage: 'invalid_lookup' }), timestamp: NOW - 3_000 },
    ];
    const { ctx } = makeCtx(t);
    const alerts: any = await h(getEstateSecurityAlerts)(ctx, { portalToken: 'x' });
    // resolvePortalSession is exercised through ctx.db (token hash 'x' is not
    // in the fixture) → null → the query returns null. The ISOLATION pins on
    // the filter itself live in the source contract below.
    expect(alerts === null || alerts.every((a: any) => String(a.propertyId) === ESTATE)).toBe(true);
    const src = read('convex/sentryPortal.ts');
    expect(src).toMatch(/\.filter\(\(r\) => r\.propertyId && String\(r\.propertyId\) === String\(session\.propertyId\)\)/);
    expect(src).not.toMatch(/!r\.propertyId \|\|/);
  });
});

// ═══ H-8 — the founder-firm name heuristic is dead ════════════════════════

describe('H-8: naming a firm "PracticePro …" grants nothing', () => {
  it('an unentitled firm called "PracticePro Estates Ltd" hits the capability gate', async () => {
    const t = baseTables();
    t.firms[0] = {
      _id: 'firm_1', id: 'firm-1', name: 'PracticePro Estates Ltd', email: 'owner@customer.ng',
      subscriptionPlan: 'Core', subscriptionAddons: {}, vmsEnabled: false,
    };
    const { ctx } = makeCtx(t);
    await expect(h(generateVisitorToken)(ctx, mintArgs()))
      .rejects.toThrow(/VMS_NOT_ENABLED/);
    expect(t.visitor_tokens.length).toBe(0);
  });

  it('the name heuristic is gone from the source', () => {
    const vm = read('convex/visitorManagement.ts');
    expect(vm).toMatch(/H-8 FIX/);
    expect(vm).not.toMatch(/\.toLowerCase\(\)\.includes\('practicepro'\)/);
  });
});

// ═══ H-4 — the /sentry/sync webhook ═══════════════════════════════════════

describe('H-4: the sync webhook authenticates ONE estate per request', () => {
  afterEach(() => { delete process.env.SENTRY_SYNC_WEBHOOK_SECRET; });

  const sign = async (secret: string, body: string) => await computeChakraSignature(secret, body);
  const fakeRequest = (headers: Record<string, string>, body: string) => ({
    text: async () => body,
    headers: { get: (k: string) => headers[k.toLowerCase()] ?? null },
  });
  const webhookCtx = (t: Record<string, Row[]>, rlAllowed = true) => {
    const { ctx } = makeCtx(t);
    // Convex function references are opaque proxy objects (a fresh object
    // per property access), so dispatch on ARGUMENT SHAPE — the
    // deterministic seam the house harness uses for internal calls.
    ctx.runQuery = async (_ref: any, args: any) => {
      if (args?.estateId && args?.eventId) {
        return (t.sentry_sync_events ?? []).find(
          (s: any) => String(s.estateId) === String(args.estateId) && String(s.eventId) === String(args.eventId)) ?? null;
      }
      if (args?.propertyId) {
        // Both estate lookups take {propertyId}; return the settings row
        // when it carries the signing material, else the property row
        // (the firm lookup only needs firmId, which the settings row has).
        const sett = (t.sentry_estate_settings ?? []).find(
          (s: any) => String(s.propertyId) === String(args.propertyId));
        const prop = (t.properties ?? []).find(
          (p: any) => String(p._id) === String(args.propertyId));
        return sett ?? prop ?? null;
      }
      return null;
    };
    ctx.runMutation = async (_ref: any, args: any) => {
      if (args && typeof args.key === 'string' && typeof args.maxRequests === 'number') return rlAllowed;
      if (args?.estateId && args?.eventId && args?.tenancies !== undefined) {
        (t.sentry_sync_events = t.sentry_sync_events ?? []).push({ _id: `sse_${t.sentry_sync_events.length + 1}`, ...args, receivedAt: Date.now() });
        return null;
      }
      if (args?.accessStatus && args?.propertyId) {
        const rows = (t.tenancies ?? []).filter(
          (x: any) => String(x.propertyId) === String(args.propertyId)
            && args.externalUnitId && String(x.externalUnitId) === String(args.externalUnitId));
        for (const row of rows) row.accessStatus = args.accessStatus;
        // The real sync core audit-logs each application — mirror that so
        // the webhook's actor-label contract is observable.
        (t.audit_logs = t.audit_logs ?? []).push({
          _id: `al_${t.audit_logs.length + 1}`,
          firmId: args.firmId ?? '',
          resource: 'sentry_external_sync',
          actorName: args.actorName,
          metadata: { propertyId: args.propertyId, accessStatus: args.accessStatus, tenancies: rows.length },
          timestamp: Date.now(),
        });
        return { tenancies: rows.length, contacts: 0, accessStatus: args.accessStatus };
      }
      return null;
    };
    return ctx;
  };

  const estateSecret = generateEstateSyncSecret();

  it('per-estate credential: valid signature + fresh timestamp → applied', async () => {
    const t = baseTables();
    t.tenancies[0].externalUnitId = 'PMS-U-12';
    t.sentry_estate_settings = [{ _id: 'sett_1', firmId: 'firm-1', propertyId: ESTATE, inboundSyncSecret: estateSecret }];
    const body = JSON.stringify({ estateId: ESTATE, eventId: 'evt-1', externalUnitId: 'PMS-U-12', accessStatus: 'suspended' });
    const res: any = await h(handleSentrySyncWebhook)(webhookCtx(t), fakeRequest({
      'x-sentry-estate': ESTATE,
      'x-sentry-sync-signature-256': `sha256=${await sign(estateSecret, body)}`,
      'x-sentry-sync-timestamp': String(Date.now()),
    }, body));
    expect(res.status).toBe(200);
    const out = JSON.parse(await res.text());
    expect(out.duplicate).toBe(false);
    expect(out.tenancies).toBe(1);
    expect(t.tenancies[0].accessStatus).toBe('suspended');
    // The dedupe ledger received the event.
    expect(t.sentry_sync_events.length).toBe(1);
    // The audit row records the per-estate actor.
    expect(t.audit_logs.some((a: any) => String(a.metadata?.accessStatus) === 'suspended')).toBe(true);
  });

  it('an event replayed with the SAME eventId answers duplicate:true and re-applies nothing', async () => {
    const t = baseTables();
    t.tenancies[0].externalUnitId = 'PMS-U-12';
    t.tenancies[0].accessStatus = 'active';
    t.sentry_estate_settings = [{ _id: 'sett_1', firmId: 'firm-1', propertyId: ESTATE, inboundSyncSecret: estateSecret }];
    const body = JSON.stringify({ estateId: ESTATE, eventId: 'evt-dup', externalUnitId: 'PMS-U-12', accessStatus: 'suspended' });
    const headers = {
      'x-sentry-estate': ESTATE,
      'x-sentry-sync-signature-256': `sha256=${await sign(estateSecret, body)}`,
      'x-sentry-sync-timestamp': String(Date.now()),
    };
    const ctx = webhookCtx(t);
    const first: any = await h(handleSentrySyncWebhook)(ctx, fakeRequest(headers, body));
    expect(first.status).toBe(200);
    // Pretend the ledger already holds it (the first call above wrote it).
    const second: any = await h(handleSentrySyncWebhook)(ctx, fakeRequest(headers, body));
    const out = JSON.parse(await second.text());
    expect(out.duplicate).toBe(true);
    // The status flip only happened once (the duplicate applied nothing).
    expect(t.sentry_sync_events.filter((s: any) => s.eventId === 'evt-dup').length).toBe(1);
  });

  it('a STALE timestamp on the estate path is rejected as a replay (401)', async () => {
    const t = baseTables();
    t.sentry_estate_settings = [{ _id: 'sett_1', firmId: 'firm-1', propertyId: ESTATE, inboundSyncSecret: estateSecret }];
    const body = JSON.stringify({ estateId: ESTATE, accessStatus: 'suspended' });
    const res: any = await h(handleSentrySyncWebhook)(webhookCtx(t), fakeRequest({
      'x-sentry-estate': ESTATE,
      'x-sentry-sync-signature-256': `sha256=${await sign(estateSecret, body)}`,
      'x-sentry-sync-timestamp': String(Date.now() - 6 * 60 * 1000),
    }, body));
    expect(res.status).toBe(401);
    expect(t.tenancies[0].accessStatus).toBeUndefined();
  });

  it('the header estate and the body estate must MATCH (the secret only buys its own estate)', async () => {
    const t = baseTables();
    t.sentry_estate_settings = [{ _id: 'sett_1', firmId: 'firm-1', propertyId: ESTATE, inboundSyncSecret: estateSecret }];
    const body = JSON.stringify({ estateId: ESTATE_FIRM2, accessStatus: 'suspended' });
    const res: any = await h(handleSentrySyncWebhook)(webhookCtx(t), fakeRequest({
      'x-sentry-estate': ESTATE,
      'x-sentry-sync-signature-256': `sha256=${await sign(estateSecret, body)}`,
      'x-sentry-sync-timestamp': String(Date.now()),
    }, body));
    expect(res.status).toBe(403);
    expect(t.tenancies[0].accessStatus).toBeUndefined();
  });

  it('a wrong signature is 401 and a missing one is 400 (fail-closed)', async () => {
    const t = baseTables();
    t.sentry_estate_settings = [{ _id: 'sett_1', firmId: 'firm-1', propertyId: ESTATE, inboundSyncSecret: estateSecret }];
    const body = JSON.stringify({ estateId: ESTATE, accessStatus: 'suspended' });
    const bad: any = await h(handleSentrySyncWebhook)(webhookCtx(t), fakeRequest({
      'x-sentry-estate': ESTATE,
      'x-sentry-sync-signature-256': `sha256=${await sign(generateEstateSyncSecret(), body)}`,
      'x-sentry-sync-timestamp': String(Date.now()),
    }, body));
    expect(bad.status).toBe(401);
    const none: any = await h(handleSentrySyncWebhook)(webhookCtx(t), fakeRequest({
      'x-sentry-estate': ESTATE,
      'x-sentry-sync-timestamp': String(Date.now()),
    }, body));
    expect(none.status).toBe(400);
  });

  it('PHASE 5 (S-DEC-6): the LEGACY global secret no longer opens the door', async () => {
    const t = baseTables();
    t.tenancies[0].externalUnitId = 'PMS-U-12';
    process.env.SENTRY_SYNC_WEBHOOK_SECRET = 'legacy-global-secret';
    const body = JSON.stringify({ estateId: ESTATE, externalUnitId: 'PMS-U-12', accessStatus: 'active' });

    // (a) No estate header → 400: every caller must name its estate.
    const noHeader: any = await h(handleSentrySyncWebhook)(webhookCtx(t), fakeRequest({
      'x-sentry-sync-signature-256': `sha256=${await sign('legacy-global-secret', body)}`,
      'x-sentry-sync-timestamp': String(Date.now()),
    }, body));
    expect(noHeader.status).toBe(400);

    // (b) Estate named but NOT provisioned: the global secret used to rescue
    //     this case — Phase 5 retires that path, so it is refused 503 and
    //     nothing is applied.
    const unprovisioned: any = await h(handleSentrySyncWebhook)(webhookCtx(t), fakeRequest({
      'x-sentry-estate': ESTATE,
      'x-sentry-sync-signature-256': `sha256=${await sign('legacy-global-secret', body)}`,
      'x-sentry-sync-timestamp': String(Date.now()),
    }, body));
    expect(unprovisioned.status).toBe(503);
    expect(t.tenancies[0].accessStatus).toBeUndefined();
  });

  it('the webhook path is rate-limited per estate (30/min)', async () => {
    const t = baseTables();
    t.sentry_estate_settings = [{ _id: 'sett_1', firmId: 'firm-1', propertyId: ESTATE, inboundSyncSecret: estateSecret }];
    const body = JSON.stringify({ estateId: ESTATE, accessStatus: 'suspended' });
    const res: any = await h(handleSentrySyncWebhook)(webhookCtx(t, false), fakeRequest({
      'x-sentry-estate': ESTATE,
      'x-sentry-sync-signature-256': `sha256=${await sign(estateSecret, body)}`,
      'x-sentry-sync-timestamp': String(Date.now()),
    }, body));
    expect(res.status).toBe(429);
  });

  it('the source pins the new contract (header, timestamp, ledger, rate limit)', () => {
    const src = read('convex/sentryExternalSync.ts');
    expect(src).toContain('X-Sentry-Estate');
    expect(src).toContain('X-Sentry-Sync-Timestamp');
    expect(src).toContain('sentry_sync_events');
    expect(src).toContain('sentry-sync-webhook:');
    expect(src).toContain('does not match the body');
  });
});

// ═══ S-1 — the outbound webhook SSRF guard ════════════════════════════════

describe('S-1: outbound webhook URLs cannot reach private/local/metadata hosts', () => {
  it('blocks the danger host classes', () => {
    for (const url of [
      'http://localhost:8080/hook',
      'http://127.0.0.1/hook',
      'http://10.1.2.3/hook',
      'http://192.168.1.10/hook',
      'http://172.16.0.9/hook',
      'http://169.254.169.254/latest/meta-data',
      'http://metadata.google.internal/computeMetadata/v1',
      'http://0.0.0.0/hook',
      'http://my-host.local/hook',
      'https://service.internal/hook',
      'http://[::1]/hook',
    ]) {
      expect(outboundWebhookUrlRejection(url), url).toBeTruthy();
    }
  });

  it('isPrivateWebhookHost is conservative and URL-shaped reject returns a reason', () => {
    expect(isPrivateWebhookHost('169.254.169.254')).toBe(true);
    expect(isPrivateWebhookHost('100.64.0.1')).toBe(true);
    expect(isPrivateWebhookHost('example.com')).toBe(false);
    expect(outboundWebhookUrlRejection('not a url')).toBeTruthy();
    expect(outboundWebhookUrlRejection('ftp://example.com/hook')).toBeTruthy();
    expect(outboundWebhookUrlRejection('https://user:pass@example.com/hook')).toBeTruthy();
    expect(outboundWebhookUrlRejection('')).toBeNull(); // empty clears the setting
    expect(outboundWebhookUrlRejection('https://pms.example.com/hooks/sentry')).toBeNull();
  });

  it('the guard runs at SAVE and at DISPATCH (defense in depth)', () => {
    const portal = read('convex/sentryPortal.ts');
    expect(portal).toMatch(/assertSafeOutboundWebhookUrl\(webhookUrl\)/);
    const sync = read('convex/sentryExternalSync.ts');
    expect(sync).toMatch(/assertSafeOutboundWebhookUrl\(url\)/);
  });
});

// ═══ Replay-window helper (pure) ══════════════════════════════════════════

describe('the sync timestamp replay window', () => {
  it('fresh inside ±5 min, stale outside, garbage rejected', () => {
    const now = Date.now();
    expect(isFreshSyncTimestamp(String(now), now)).toBe(true);
    expect(isFreshSyncTimestamp(String(now - 4 * 60 * 1000), now)).toBe(true);
    expect(isFreshSyncTimestamp(String(now - 6 * 60 * 1000), now)).toBe(false);
    expect(isFreshSyncTimestamp(String(now + 6 * 60 * 1000), now)).toBe(false);
    expect(isFreshSyncTimestamp('garbage', now)).toBe(false);
    expect(isFreshSyncTimestamp(null, now)).toBe(false);
  });
});

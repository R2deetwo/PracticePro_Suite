/**
 * sentryPhase2Directory.test.ts — SENTRY STANDALONE PRODUCTISATION PHASE 2
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The STANDALONE host / resident / authorised-person directory (brief §7B,
 * audit §10 item 2) against the REAL Convex handlers (fixture-backed ctx,
 * `_handler(ctx, args)`, the sentryOnboarding.test.ts makeCtx verbatim).
 *
 * The directory works WITHOUT the TenantPortal / Atrium context and reuses
 * the roster machinery — the rows ARE the `tenancies` rows that
 * sentryOnboarding.importRows writes (source 'sentry_onboarding'):
 *
 *   • LIST / SEARCH — firm-scoped, roster rows only, server-side filter.
 *   • CREATE — through importRows (find-by-phone contact, find-by-unit
 *     tenancy, never duplicates); capacity-gated as units-under-management.
 *   • UPDATE — tenancy + linked contact patched in place; a unit relabel may
 *     not collide with another active host.
 *   • DEACTIVATE / REACTIVATE — the roster's 'active' ↔ Atrium's canonical
 *     'ended' (move_out) vocabulary; nothing is ever deleted; an EXISTING
 *     record is never retroactively gated.
 *   • SCOPE GUARD — Atrium lease tenancies are never managed through here.
 *   • Every function: admin session, firm binding, the Sentry entitlement gate.
 *
 * Plus the roster capacity arm (S-ARCH-4, code UNITS) on the two existing
 * creation paths (importEstateRoster / quickAddResident) — the cap counts
 * CREATIONS, never a re-import of rows that already exist.
 */
import { describe, it, expect, vi } from 'vitest';

import {
  listSentryHosts,
  upsertSentryHost,
  setSentryHostStatus,
  filterDirectoryRows,
  directoryStatusOf,
  ROSTER_SOURCE,
  type DirectoryRow,
} from '../../convex/sentryDirectory';
import {
  importEstateRoster,
  quickAddResident,
  countNewRosterUnits,
  rosterUnitKey,
} from '../../convex/sentryOnboarding';
import { CAPACITY_LIMIT, SENTRY_CAPACITY_TABLES } from '../../convex/capacity';
import { SENTRY_ADDON_UNIT_CAP, SENTRY_LIMITS, sentryCapacityForPlan } from '../../convex/tierLimits';
import { hashSessionToken } from '../../convex/sessions';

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
  const ctx: any = {
    db,
    runQuery: vi.fn(),
    runAction: vi.fn(),
    scheduler: { runAfter: vi.fn() },
    auth: { getUserIdentity: async () => null },
  };
  return { ctx, tables };
}

const h = (fn: any) => (fn as any)._handler ?? fn;
/** A finite published cap (null would mean unlimited — not expected in the default table). */
const num = (v: number | null): number => {
  if (v === null) throw new Error('expected a finite Sentry cap');
  return v;
};

// ─── A STANDALONE Sentry organisation (Phase 1 signup shape) ──────────────
const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const FIRM = 'firm_s1';           // Convex _id and custom id are the same string here
const ADMIN = { userEmail: 'adaeze@blueharbour.ng', sessionToken: 'sess-admin-3333' };

function sentryFirm(extra: Row = {}): Row {
  return {
    _id: FIRM, id: FIRM, name: 'Blue Harbour Security Ltd', email: 'ops@blueharbour.ng',
    product: 'sentry', subscriptionPlan: 'Core', vmsEnabled: true,
    subscriptionAddons: { vms: { status: 'trial', trialEndsAt: NOW + 20 * DAY, source: 'standalone-signup' } },
    ...extra,
  };
}

function baseTables(): Record<string, Row[]> {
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
    contacts: [],
    tenancies: [],
    visitor_tokens: [],
    audit_logs: [],
    rateLimits: [],
    securityEvents: [],
    portal_settings: [{ _id: 'ps_1', firmId: FIRM, vmsGracePeriodMinutes: 30 }],
    sentry_estate_settings: [],
    sentry_shifts: [],
    sentry_portal_sessions: [],
    gatehouse_accounts: [],
    gatehouse_sessions: [],
    app_notifications: [],
    communicationsOutbox: [],
    sentry_arrival_requests: [],
  };
}

/** A roster row exactly as importRows writes it. */
let seq = 0;
function rosterRow(overrides: Row = {}): Row {
  seq += 1;
  const n = seq;
  return {
    _id: `ten_${n}`, firmId: FIRM, propertyId: 'prop_1', propertyName: 'Blue Harbour Estate',
    unitId: `prop_1:u${n}`, unitKey: `u${n}`, unitName: `U${n}`,
    tenantId: null, tenantUserId: null, tenantContactId: `contacts_${n}`,
    tenantName: `Host ${n}`, tenantPhone: `23480300000${String(n).padStart(2, '0')}`, tenantEmail: null,
    status: 'active', startDate: null, endDate: null, rentAmount: null, paymentFrequency: null,
    cautionDeposit: null, legalFee: null, agencyFee: null, notes: null,
    source: ROSTER_SOURCE, idempotencyKey: null, externalUnitId: `PMS-U${n}`, accessStatus: 'active',
    ...overrides,
  };
}

const withRows = (rows: Row[], extra: Partial<Record<string, Row[]>> = {}) =>
  makeCtx({ ...baseTables(), tenancies: rows, ...extra });

// ═══ Pure: the status vocabulary + the directory filter ═══════════════════

describe('sentryDirectory — directoryStatusOf (the roster ↔ Atrium status vocabulary)', () => {
  it("'active' (or an absent status) is active; every other value — Atrium's 'ended' — is inactive", () => {
    expect(directoryStatusOf('active')).toBe('active');
    expect(directoryStatusOf(null)).toBe('active');
    expect(directoryStatusOf(undefined)).toBe('active');
    expect(directoryStatusOf('ended')).toBe('inactive');
    expect(directoryStatusOf('move_out')).toBe('inactive');
  });
});

describe('sentryDirectory — filterDirectoryRows (pure: roster-only, estate, status, search, sort)', () => {
  const ada = rosterRow({ _id: 'ten_b14', unitKey: 'b14', unitName: 'B14', tenantName: 'Ada Resident', tenantPhone: '2348031234567', externalUnitId: 'PMS-U-12' });
  const ola = rosterRow({ _id: 'ten_c3', unitKey: 'c3', unitName: 'C3', tenantName: 'Ola Bode', tenantPhone: '+234 701 234 5678', status: 'ended', endReason: 'move_out' });
  const annex = rosterRow({ _id: 'ten_x1', propertyId: 'prop_2', unitKey: 'x1', unitName: 'X1', tenantName: 'Annex Host' });
  const lease = rosterRow({ _id: 'ten_lease', unitKey: 'l1', unitName: 'L1', tenantName: 'Lease Tenant', source: 'atrium_lease', rentAmount: 1200000 });
  const all = [ada, ola, annex, lease] as DirectoryRow[];

  it('lists only roster rows for the estate, ACTIVE by default, mapped to the directory shape', () => {
    const out = filterDirectoryRows(all, { propertyId: 'prop_1' });
    expect(out.map((r) => r.tenancyId)).toEqual(['ten_b14']);
    expect(out[0]).toEqual({
      tenancyId: 'ten_b14', propertyId: 'prop_1', propertyName: 'Blue Harbour Estate',
      unitName: 'B14', residentName: 'Ada Resident', phone: '2348031234567',
      externalUnitId: 'PMS-U-12', status: 'active', hasPortalAccount: false, updatedAt: null,
    });
  });

  it('the scope guard: an Atrium lease tenancy (its own lifecycle) never appears, whatever the filter', () => {
    expect(filterDirectoryRows(all, { propertyId: 'prop_1', status: 'all' }).map((r) => r.tenancyId)).toEqual(['ten_b14', 'ten_c3']);
    expect(filterDirectoryRows(all, { status: 'all', q: 'lease tenant' })).toEqual([]);
  });

  it("status: 'inactive' surfaces the deactivated (ended) rows; 'all' carries both", () => {
    const inactive = filterDirectoryRows(all, { propertyId: 'prop_1', status: 'inactive' });
    expect(inactive.map((r) => r.tenancyId)).toEqual(['ten_c3']);
    expect(inactive[0].status).toBe('inactive');
    expect(filterDirectoryRows(all, { propertyId: 'prop_1', status: 'all' })).toHaveLength(2);
  });

  it('search matches name, unit label and external unit id (case-insensitive) and phone by digits only', () => {
    const f = (q: string) => filterDirectoryRows(all, { propertyId: 'prop_1', status: 'all', q }).map((r) => r.tenancyId);
    expect(f('ada res')).toEqual(['ten_b14']);
    expect(f('b14')).toEqual(['ten_b14']);
    expect(f('pms-u-12')).toEqual(['ten_b14']);
    // "701234" finds "+234 701 234 5678" despite the formatting; a 3-digit needle never phone-matches
    expect(f('701234')).toEqual(['ten_c3']);
    expect(f('8031234567')).toEqual(['ten_b14']);
    expect(f('123')).toEqual([]);
    expect(f('   ')).toEqual(['ten_b14', 'ten_c3']);
  });

  it('sorts by unit label then resident name, and flags a linked portal account', () => {
    const a = rosterRow({ _id: 'a', unitName: 'B2', tenantName: 'Zed' });
    const b = rosterRow({ _id: 'b', unitName: 'B1', tenantName: 'Amy', tenantUserId: 'users_t' });
    const c = rosterRow({ _id: 'c', unitName: 'B1', tenantName: 'Al' });
    const out = filterDirectoryRows([a, b, c] as DirectoryRow[], { propertyId: 'prop_1' });
    expect(out.map((r) => r.tenancyId)).toEqual(['c', 'b', 'a']);
    expect(out[1].hasPortalAccount).toBe(true);
    expect(out[0].hasPortalAccount).toBe(false);
  });
});

// ═══ Query: listSentryHosts ═══════════════════════════════════════════════

describe('sentryDirectory — listSentryHosts (admin session, firm-scoped, entitlement-gated)', () => {
  const rows = [rosterRow({ _id: 'ten_b14', unitKey: 'b14', unitName: 'B14', tenantName: 'Ada Resident' }), rosterRow({ _id: 'ten_c3', unitKey: 'c3', unitName: 'C3', tenantName: 'Ola Bode', status: 'ended' })];

  it('requires a verified session — a missing token is unauthenticated, no identity fallback', async () => {
    const { ctx } = makeCtx(baseTables());
    await expect(h(listSentryHosts)(ctx, { firmId: FIRM, propertyId: 'prop_1', userEmail: ADMIN.userEmail })).rejects.toThrow(/Unauthenticated/);
  });

  it('a signed-in admin of ANOTHER organisation is refused on the firm binding', async () => {
    const { ctx } = makeCtx({
      ...baseTables(),
      users: [{ _id: 'users_x', id: 'users_x', name: 'Other Admin', email: 'x@other.ng', role: 'Administrator', firmId: 'firm_other' }],
      sessions: [{ _id: 'sess_x', tokenHash: hashSessionToken('sess-x-1'), userId: 'users_x', expiresAt: NOW + DAY, revokedAt: null }],
    });
    await expect(h(listSentryHosts)(ctx, { firmId: FIRM, propertyId: 'prop_1', sessionToken: 'sess-x-1' })).rejects.toThrow(/firm mismatch/);
  });

  it('runs the Sentry entitlement gate (query-safe: an expired trial surfaces VMS_TRIAL_EXPIRED and never writes)', async () => {
    const expired = sentryFirm({ subscriptionAddons: { vms: { status: 'trial', trialEndsAt: NOW - DAY } } });
    const { ctx, tables } = makeCtx({ ...baseTables(), firms: [expired], tenancies: rows });
    await expect(h(listSentryHosts)(ctx, { firmId: FIRM, propertyId: 'prop_1', ...ADMIN })).rejects.toThrow(/VMS_TRIAL_EXPIRED/);
    // read-only: the query never flipped the blob to 'expired'
    expect(tables.firms[0].subscriptionAddons.vms.status).toBe('trial');
  });

  it("lists THIS firm's roster rows for the estate (default active) with the filter echo; other firms' rows never leak", async () => {
    const foreign = rosterRow({ _id: 'ten_fk', firmId: 'firm_other', propertyId: 'prop_other', tenantName: 'Foreign Host' });
    const lease = rosterRow({ _id: 'ten_lease', source: 'atrium_lease', tenantName: 'Lease Tenant' });
    const { ctx } = makeCtx({ ...baseTables(), tenancies: [...rows, foreign, lease] });
    const out: any = await h(listSentryHosts)(ctx, { firmId: FIRM, propertyId: 'prop_1', ...ADMIN });
    expect(out.total).toBe(1);
    expect(out.hosts[0]).toMatchObject({ tenancyId: 'ten_b14', residentName: 'Ada Resident', unitName: 'B14', status: 'active' });
    expect(out.filters).toEqual({ propertyId: 'prop_1', status: 'active', q: '' });

    const all: any = await h(listSentryHosts)(ctx, { firmId: FIRM, propertyId: 'prop_1', status: 'all', q: 'ola', ...ADMIN });
    expect(all.total).toBe(1);
    expect(all.hosts[0]).toMatchObject({ tenancyId: 'ten_c3', status: 'inactive' });
  });
});

// ═══ Mutation: upsertSentryHost — CREATE (through the roster write path) ═══

describe('sentryDirectory — upsertSentryHost · create reuses the roster write path (importRows)', () => {
  const NEW = { firmId: FIRM, propertyId: 'prop_1', unit: 'B7', residentName: 'Ngozi New', phone: '08031234567', externalUnitId: 'PMS-B7', ...ADMIN };

  it('creates the tenancy row importRows writes (source sentry_onboarding, no lease/rent fields) + its contact, and audits', async () => {
    const { ctx, tables } = makeCtx(baseTables());
    const out: any = await h(upsertSentryHost)(ctx, NEW);
    expect(out).toMatchObject({ success: true, mode: 'created', tenanciesCreated: 1, contactsCreated: 1, errors: [] });
    const tenancy = tables.tenancies[0];
    expect(out.tenancyId).toBe(String(tenancy._id));
    expect(tenancy).toMatchObject({
      firmId: FIRM, propertyId: 'prop_1', propertyName: 'Blue Harbour Estate',
      unitKey: 'b7', unitName: 'B7', unitId: 'prop_1:b7',
      tenantName: 'Ngozi New', tenantPhone: '2348031234567', source: ROSTER_SOURCE,
      status: 'active', externalUnitId: 'PMS-B7', accessStatus: 'active',
    });
    // no rent ledger / lease workflow rides the row
    expect(tenancy.rentAmount).toBeNull();
    expect(tenancy.endDate).toBeNull();
    expect(tables.contacts[0]).toMatchObject({ name: 'Ngozi New', phone: '2348031234567', firmId: FIRM, contactType: 'Resident' });
    expect(String(tenancy.tenantContactId)).toBe(String(tables.contacts[0]._id));
    const audit = tables.audit_logs.find((a) => a.resource === 'sentry_host_directory');
    expect(audit).toMatchObject({ action: 'create', resourceId: String(tenancy._id), actorName: 'Adaeze Okafor' });
  });

  it("the resident already has a contact (same phone) → the contact is reused, never duplicated", async () => {
    const { ctx, tables } = makeCtx({ ...baseTables(), contacts: [{ _id: 'contacts_9', firmId: FIRM, name: 'Ngozi New', phone: '2348031234567', contactType: 'Resident', category: 'Resident' }] });
    const out: any = await h(upsertSentryHost)(ctx, NEW);
    expect(out).toMatchObject({ mode: 'created', contactsCreated: 0, contactsExisting: 1 });
    expect(tables.contacts).toHaveLength(1);
    expect(String(tables.tenancies[0].tenantContactId)).toBe('contacts_9');
  });

  it("the unit already has an ACTIVE host → 'exists' (nothing duplicated, the existing row is left alone)", async () => {
    const existing = rosterRow({ _id: 'ten_b7', unitKey: 'b7', unitName: 'B7', tenantName: 'Somebody Else', tenantPhone: '2348099999999' });
    const { ctx, tables } = makeCtx({ ...baseTables(), tenancies: [existing] });
    const out: any = await h(upsertSentryHost)(ctx, NEW);
    expect(out).toMatchObject({ success: true, mode: 'exists', tenancyId: 'ten_b7', tenanciesCreated: 0 });
    expect(tables.tenancies).toHaveLength(1);
    expect(tables.tenancies[0].tenantName).toBe('Somebody Else');
  });

  it("a DEACTIVATED host's unit is free — the next resident of that unit is a fresh creation", async () => {
    const gone = rosterRow({ _id: 'ten_b7', unitKey: 'b7', unitName: 'B7', status: 'ended', endReason: 'move_out' });
    const { ctx, tables } = makeCtx({ ...baseTables(), tenancies: [gone] });
    const out: any = await h(upsertSentryHost)(ctx, NEW);
    expect(out.mode).toBe('created');
    expect(tables.tenancies.filter((t) => t.status === 'active')).toHaveLength(1);
    expect(tables.tenancies.filter((t) => t.status === 'ended')).toHaveLength(1);
  });

  it('refuses an unusable phone and a blank unit / name up front (the roster rules, not a second copy)', async () => {
    const { ctx, tables } = makeCtx(baseTables());
    await expect(h(upsertSentryHost)(ctx, { ...NEW, phone: 'not-a-phone' })).rejects.toThrow(/not a usable phone number/);
    await expect(h(upsertSentryHost)(ctx, { ...NEW, unit: '   ' })).rejects.toThrow(/Unit and resident name are required/);
    await expect(h(upsertSentryHost)(ctx, { ...NEW, residentName: '' })).rejects.toThrow(/Unit and resident name are required/);
    expect(tables.tenancies).toHaveLength(0);
  });

  it("refuses an estate that is not this organisation's (and never touches the other org's rows)", async () => {
    const { ctx, tables } = makeCtx(baseTables());
    await expect(h(upsertSentryHost)(ctx, { ...NEW, propertyId: 'prop_other' })).rejects.toThrow(/Estate not found in this firm/);
    expect(tables.tenancies).toHaveLength(0);
  });

  it('is entitlement-gated (no add-on, not a founder firm → VMS_ADDON_REQUIRED) and session-gated', async () => {
    const noAddon = makeCtx({ ...baseTables(), firms: [sentryFirm({ subscriptionAddons: { vms: { status: 'none' } } })] });
    await expect(h(upsertSentryHost)(noAddon.ctx, NEW)).rejects.toThrow(/VMS_ADDON_REQUIRED/);
    const anon = makeCtx(baseTables());
    await expect(h(upsertSentryHost)(anon.ctx, { ...NEW, sessionToken: undefined })).rejects.toThrow(/Unauthenticated/);
    expect(anon.tables.tenancies).toHaveLength(0);
  });

  it('UNITS capacity (S-ARCH-4): a fresh unit at the published cap is refused with CAPACITY_LIMIT[UNITS]; a dedupe at the cap is not a creation and passes', async () => {
    const cap = num(SENTRY_LIMITS.default.units);
    expect(cap).toBe(SENTRY_ADDON_UNIT_CAP); // the ONE published Sentry figure ("up to 50 units")
    const full = Array.from({ length: cap }, (_, i) => rosterRow({ unitKey: `u${i}`, unitName: `U${i}` }));
    // a fresh unit label → creation → over the cap
    const atCap = withRows(full);
    await expect(h(upsertSentryHost)(atCap.ctx, NEW)).rejects.toThrow(new RegExp(`${CAPACITY_LIMIT}\\[UNITS\\]`));
    expect(atCap.tables.tenancies).toHaveLength(cap);
    // an EXISTING unit label at the cap → dedupe → allowed (nothing is created)
    const existingLabel = { ...NEW, unit: 'U3', externalUnitId: undefined };
    const dedupe = withRows(full);
    const out: any = await h(upsertSentryHost)(dedupe.ctx, existingLabel);
    expect(out.mode).toBe('exists');
    // one below the cap → the creation passes
    const below = withRows(full.slice(1));
    const ok: any = await h(upsertSentryHost)(below.ctx, NEW);
    expect(ok.mode).toBe('created');
  });
});

// ═══ Mutation: upsertSentryHost — UPDATE (patch in place, relabel guard) ══

describe('sentryDirectory — upsertSentryHost · update patches the tenancy + its contact in place', () => {
  // FRESH fixtures per test — the harness patches rows in place, so a
  // shared row would carry one test's edit into the next.
  const ada = (extra: Row = {}) => rosterRow({ _id: 'ten_b14', unitKey: 'b14', unitName: 'B14', tenantName: 'Ada Resident', tenantPhone: '2348031234567', tenantContactId: 'contacts_ada', ...extra });
  const adaContact = () => ({ _id: 'contacts_ada', firmId: FIRM, name: 'Ada Resident', phone: '2348031234567', contactType: 'Resident', category: 'Resident' });
  const UPDATE = { firmId: FIRM, propertyId: 'prop_1', tenancyId: 'ten_b14', unit: 'B14', residentName: 'Ada Resident-Eze', phone: '08031234567', externalUnitId: 'PMS-B14', ...ADMIN };

  const seeded = (rows?: Row[], contacts: Row[] = [adaContact()]) =>
    makeCtx({ ...baseTables(), tenancies: rows ?? [ada()], contacts });

  it("patches the row (name, phone, PMS id) and keeps the linked contact in step; mode 'updated'", async () => {
    const { ctx, tables } = seeded();
    const out: any = await h(upsertSentryHost)(ctx, UPDATE);
    expect(out).toMatchObject({ success: true, mode: 'updated', tenancyId: 'ten_b14', tenanciesCreated: 0, tenanciesExisting: 1, errors: [] });
    expect(tables.tenancies).toHaveLength(1); // never a second row
    expect(tables.tenancies[0]).toMatchObject({ tenantName: 'Ada Resident-Eze', tenantPhone: '2348031234567', externalUnitId: 'PMS-B14', status: 'active', source: ROSTER_SOURCE });
    expect(tables.contacts[0]).toMatchObject({ name: 'Ada Resident-Eze', phone: '2348031234567' });
    expect(tables.audit_logs.find((a) => a.resource === 'sentry_host_directory')).toMatchObject({ action: 'update', resourceId: 'ten_b14' });
  });

  it('a unit relabel rewrites unitKey + unitId and frees the old label for the next host', async () => {
    const { ctx, tables } = seeded();
    await h(upsertSentryHost)(ctx, { ...UPDATE, unit: 'B15' });
    expect(tables.tenancies[0]).toMatchObject({ unitName: 'B15', unitKey: 'b15', unitId: 'prop_1:b15' });
    const next: any = await h(upsertSentryHost)(ctx, { firmId: FIRM, propertyId: 'prop_1', unit: 'B14', residentName: 'Next Host', phone: '08032222222', ...ADMIN });
    expect(next.mode).toBe('created');
  });

  it('a relabel onto ANOTHER active host’s unit is refused (one active host per unit)', async () => {
    const other = rosterRow({ _id: 'ten_c3', unitKey: 'c3', unitName: 'C3', tenantName: 'Ola Bode' });
    const { ctx, tables } = seeded([ada(), other]);
    await expect(h(upsertSentryHost)(ctx, { ...UPDATE, unit: 'C3' })).rejects.toThrow(/Unit C3 already has an active host/);
    expect(tables.tenancies[0].unitName).toBe('B14');
    // …but a DEACTIVATED host's unit can be taken over by a relabel
    const gone = rosterRow({ _id: 'ten_c3', unitKey: 'c3', unitName: 'C3', status: 'ended' });
    const ok = seeded([ada(), gone]);
    const out: any = await h(upsertSentryHost)(ok.ctx, { ...UPDATE, unit: 'C3' });
    expect(out.mode).toBe('updated');
  });

  it('an EXISTING record is never retroactively gated: an edit at the units cap succeeds', async () => {
    const cap = num(SENTRY_LIMITS.default.units);
    const full = Array.from({ length: cap - 1 }, (_, i) => rosterRow({ unitKey: `u${i}`, unitName: `U${i}` }));
    const { ctx } = seeded([ada(), ...full]);
    const out: any = await h(upsertSentryHost)(ctx, UPDATE);
    expect(out.mode).toBe('updated');
  });

  it('scope guards: a host at another estate, a lease-workflow tenancy and a cross-firm row are all refused', async () => {
    const atAnnex = seeded([ada({ propertyId: 'prop_2' })]);
    await expect(h(upsertSentryHost)(atAnnex.ctx, UPDATE)).rejects.toThrow(/lives at another estate/);
    const lease = seeded([ada({ source: 'atrium_lease', rentAmount: 900000 })]);
    await expect(h(upsertSentryHost)(lease.ctx, UPDATE)).rejects.toThrow(/Only roster hosts are managed here/);
    const foreign = seeded([ada({ firmId: 'firm_other' })]);
    await expect(h(upsertSentryHost)(foreign.ctx, UPDATE)).rejects.toThrow(/another organisation/);
    const missing = seeded([]);
    await expect(h(upsertSentryHost)(missing.ctx, UPDATE)).rejects.toThrow(/no longer exists/);
  });
});

// ═══ Mutation: setSentryHostStatus — deactivate / reactivate ═════════════

describe('sentryDirectory — setSentryHostStatus (never deletes; the roster ↔ Atrium vocabulary)', () => {
  // A FRESH fixture per call — the harness patches rows in place, so a
  // shared row would carry one test's 'ended' state into the next.
  const ada = (extra: Row = {}) => rosterRow({ _id: 'ten_b14', unitKey: 'b14', unitName: 'B14', tenantName: 'Ada Resident', ...extra });
  const CALL = { firmId: FIRM, tenancyId: 'ten_b14', ...ADMIN };

  it('deactivate → status ended (move_out) with end stamps; the row survives and leaves the default directory listing', async () => {
    const { ctx, tables } = withRows([ada()]);
    const out: any = await h(setSentryHostStatus)(ctx, { ...CALL, status: 'inactive' });
    expect(out).toEqual({ success: true, tenancyId: 'ten_b14', status: 'inactive', changed: true });
    expect(tables.tenancies).toHaveLength(1);
    expect(tables.tenancies[0]).toMatchObject({ status: 'ended', endReason: 'move_out' });
    expect(tables.tenancies[0].endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(tables.tenancies[0]).toHaveProperty('endedAt');
    // every existing reader of "is this unit occupied?" now says no
    const active: any = await h(listSentryHosts)(ctx, { firmId: FIRM, propertyId: 'prop_1', ...ADMIN });
    expect(active.total).toBe(0);
    const inactive: any = await h(listSentryHosts)(ctx, { firmId: FIRM, propertyId: 'prop_1', status: 'inactive', ...ADMIN });
    expect(inactive.hosts[0]).toMatchObject({ tenancyId: 'ten_b14', status: 'inactive' });
    // a deactivated host can never be named on a NEW pass (resolveActiveHostTenancy)
    expect(await h(upsertSentryHost)(ctx, { firmId: FIRM, propertyId: 'prop_1', unit: 'B14', residentName: 'Next Host', phone: '08032222222', ...ADMIN })).toMatchObject({ mode: 'created' });
  });

  it('reactivate → a fresh active occupancy (the end stamps clear); creation capacity never blocks an EXISTING record', async () => {
    const cap = num(SENTRY_LIMITS.default.units);
    const ended = ada({ status: 'ended', endReason: 'move_out', endDate: '2026-12-01', endedAt: '2026-12-01' });
    const others = Array.from({ length: cap }, (_, i) => rosterRow({ unitKey: `u${i}`, unitName: `U${i}` })); // already AT the cap
    const { ctx, tables } = withRows([ended, ...others]);
    const out: any = await h(setSentryHostStatus)(ctx, { ...CALL, status: 'active' });
    expect(out).toEqual({ success: true, tenancyId: 'ten_b14', status: 'active', changed: true });
    expect(tables.tenancies[0].status).toBe('active');
    expect(tables.tenancies[0]).not.toHaveProperty('endReason');
    expect(tables.tenancies[0]).not.toHaveProperty('endDate');
    expect(tables.tenancies[0]).not.toHaveProperty('endedAt');
  });

  it('is idempotent (no write, changed:false) and audited on real flips', async () => {
    const { ctx, tables } = withRows([ada()]);
    const same: any = await h(setSentryHostStatus)(ctx, { ...CALL, status: 'active' });
    expect(same).toEqual({ success: true, tenancyId: 'ten_b14', status: 'active', changed: false });
    expect(tables.audit_logs.filter((a) => a.resource === 'sentry_host_directory')).toHaveLength(0);
    await h(setSentryHostStatus)(ctx, { ...CALL, status: 'inactive' });
    expect(tables.audit_logs.find((a) => a.resource === 'sentry_host_directory')).toMatchObject({ action: 'update', metadata: { status: 'inactive' } });
  });

  it('refuses lease-workflow rows, cross-firm rows and unauthenticated callers', async () => {
    const lease = withRows([ada({ source: 'atrium_lease' })]);
    await expect(h(setSentryHostStatus)(lease.ctx, { ...CALL, status: 'inactive' })).rejects.toThrow(/Only roster hosts are managed here/);
    const foreign = withRows([ada({ firmId: 'firm_other' })]);
    await expect(h(setSentryHostStatus)(foreign.ctx, { ...CALL, status: 'inactive' })).rejects.toThrow(/another organisation/);
    const anon = withRows([ada()]);
    await expect(h(setSentryHostStatus)(anon.ctx, { firmId: FIRM, tenancyId: 'ten_b14', status: 'inactive' })).rejects.toThrow(/Unauthenticated/);
  });
});

// ═══ Roster capacity (S-ARCH-4, code UNITS) on the existing creation paths ═

describe('S-ARCH-4 — roster imports count CREATIONS (countNewRosterUnits) and gate through the ONE choke point', () => {
  const CSV_2 = 'unit,residentName,phone\nB1,Host One,08031111111\nB2,Host Two,08032222222\n';
  const IMPORT = { firmId: FIRM, propertyId: 'prop_1', ...ADMIN };

  it('countNewRosterUnits counts only NEW unit labels (deduped within the file, key-normalised)', () => {
    const existing = new Set([rosterUnitKey('B1')]);
    expect(countNewRosterUnits(existing, [
      { unit: 'B1', residentName: 'A', phone: '2348030000001', externalUnitId: null },   // exists
      { unit: ' b1 ', residentName: 'B', phone: '2348030000002', externalUnitId: null }, // same label, normalised → dup
      { unit: 'B9', residentName: 'C', phone: '2348030000003', externalUnitId: null },   // new
      { unit: 'B9', residentName: 'D', phone: '2348030000004', externalUnitId: null },   // dup within file
    ])).toBe(1);
    expect(countNewRosterUnits(new Set(), [])).toBe(0);
  });

  it('importEstateRoster at the units cap: a re-import of the same roster passes (0 new); one more NEW unit is CAPACITY_LIMIT[UNITS]', async () => {
    const cap = num(SENTRY_LIMITS.default.units);
    const rowsCsv = Array.from({ length: cap }, (_, i) => `U${i},Host ${i},08031234${String(i).padStart(3, '0')}`).join('\n');
    const full = withRows(Array.from({ length: cap }, (_, i) => rosterRow({ unitKey: `u${i}`, unitName: `U${i}`, tenantPhone: `2348031234${String(i).padStart(3, '0')}` })));
    const reImport: any = await h(importEstateRoster)(full.ctx, { ...IMPORT, csv: 'unit,residentName,phone\n' + rowsCsv });
    expect(reImport.success).toBe(true);
    expect(reImport).toMatchObject({ tenanciesCreated: 0, tenanciesExisting: cap });
    await expect(h(importEstateRoster)(full.ctx, { ...IMPORT, csv: CSV_2.replace('B1', 'U0') /* U0 exists, B2 is new */ })).rejects.toThrow(new RegExp(`${CAPACITY_LIMIT}\\[UNITS\\]`));
    expect(full.tables.tenancies).toHaveLength(cap);
  });

  it('importEstateRoster one below the cap: ONE new + one existing passes; TWO new are refused (the gate receives the NEW count)', async () => {
    const cap = num(SENTRY_LIMITS.default.units);
    const rows = Array.from({ length: cap - 1 }, (_, i) => rosterRow({ unitKey: `u${i}`, unitName: `U${i}`, tenantPhone: `2348031234${String(i).padStart(3, '0')}` }));
    const one = withRows([...rows]);
    const ok: any = await h(importEstateRoster)(one.ctx, { ...IMPORT, csv: 'unit,residentName,phone\nU0,X,08039999999\nB2,Host Two,08032222222' });
    expect(ok).toMatchObject({ success: true, tenanciesCreated: 1, tenanciesExisting: 1 });
    const two = withRows([...rows]);
    await expect(h(importEstateRoster)(two.ctx, { ...IMPORT, csv: CSV_2 })).rejects.toThrow(new RegExp(`${CAPACITY_LIMIT}\\[UNITS\\]`));
    expect(two.tables.tenancies).toHaveLength(cap - 1); // atomic refusal: nothing partial
  });

  it('quickAddResident: a fresh unit at the cap is refused; an existing unit (dedupe) is not a creation and passes', async () => {
    const cap = num(SENTRY_LIMITS.default.units);
    const full = withRows(Array.from({ length: cap }, (_, i) => rosterRow({ unitKey: `u${i}`, unitName: `U${i}` })));
    await expect(h(quickAddResident)(full.ctx, { ...IMPORT, unit: 'B7', residentName: 'Ngozi New', phone: '08031234567' })).rejects.toThrow(new RegExp(`${CAPACITY_LIMIT}\\[UNITS\\]`));
    const ok: any = await h(quickAddResident)(full.ctx, { ...IMPORT, unit: 'U3', residentName: 'Host 3', phone: '08039999999' });
    expect(ok.success).toBe(true);
    expect(full.tables.tenancies).toHaveLength(cap);
  });

  it('Atrium / Vega firms never read the Sentry table: a property firm’s roster import is untouched by the Sentry units cap', async () => {
    const cap = num(SENTRY_LIMITS.default.units);
    expect(SENTRY_CAPACITY_TABLES).toContain('tenancies');
    const atrium = makeCtx({
      ...baseTables(),
      firms: [{ _id: FIRM, id: FIRM, name: 'Atrium Estates', email: 'admin@atrium.ng', product: 'atrium', subscriptionPlan: 'Core', vmsEnabled: true, subscriptionAddons: { vms: { status: 'active' } } }],
      tenancies: Array.from({ length: cap }, (_, i) => rosterRow({ unitKey: `u${i}`, unitName: `U${i}` })),
    });
    const out: any = await h(importEstateRoster)(atrium.ctx, { ...IMPORT, csv: CSV_2 });
    expect(out).toMatchObject({ success: true, tenanciesCreated: 2 });
    expect(sentryCapacityForPlan('Core')).toBe(SENTRY_LIMITS.default);
  });
});

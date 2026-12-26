/**
 * sentryPhase2Capacity.test.ts — SENTRY STANDALONE PRODUCTISATION PHASE 2
 * ═══════════════════════════════════════════════════════════════════════
 *
 * GATES AS OBJECTS (decision S-DEC-3, station-count semantics) + the Sentry
 * capacity codes (audit §12 S-ARCH-4), against the REAL Convex handlers
 * (fixture-backed ctx, the capacityGate.test.ts handler-invocation pattern):
 *
 *   • A gatehouse STATION IS the estate's gate / access point — no second
 *     access-point table. The plan carries an explicit gate capacity
 *     (tierLimits.SENTRY_LIMITS.gates) that counts ACTIVE stations; a revoked
 *     station frees its slot; existing stations are never touched.
 *   • capacity.assertCreationAllowed — the ONE choke point — gains four
 *     Sentry codes for standalone Sentry organisations only:
 *       ESTATES (properties) · GATES (active gatehouse_accounts) ·
 *       STAFF_ACCOUNTS (non-portal users) · UNITS (active roster tenancies).
 *   • Enforcement points: createSentryEstate (ESTATES), BOTH station
 *     provisioning paths (GATES — PIN-only here, Woosh by source pin),
 *     importEstateRoster / quickAddResident / upsertSentryHost (UNITS —
 *     covered in sentryPhase2Directory.test.ts).
 *   • Creation only. Atrium / Vega / Komplete firms never read the Sentry
 *     table — their ladders are byte-identical to before.
 *   • Backend only: no price, tier name or limit is published anywhere.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertCreationAllowed,
  CAPACITY_LIMIT,
  isSentryProduct,
  sentryCapacityFor,
  SENTRY_CAPACITY_TABLES,
  TRIAL_GRACE_DAYS,
} from '../../convex/capacity';
import {
  SENTRY_LIMITS,
  SENTRY_ADDON_UNIT_CAP,
  sentryCapacityForPlan,
  getTierLimitsForFirm,
} from '../../convex/tierLimits';
import { provisionGatehouseAccount, revokeGatehouseAccount, propertyHasActiveStations } from '../../convex/gatehouseAccounts';
import { createSentryEstate } from '../../convex/sentryOnboarding';
import { hashSessionToken } from '../../convex/sessions';

type Row = Record<string, any>;
const read = (p: string) => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../..', p), 'utf8');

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
/** ctx-only shorthand for the pure capacity-gate assertions. */
const mk = (tables: Record<string, Row[]>) => makeCtx(tables).ctx;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const FIRM = 'firm_s1';
const ADMIN = { userEmail: 'adaeze@blueharbour.ng', sessionToken: 'sess-admin-3333' };

/** The Phase 1 standalone signup shape: product 'sentry' + the trial blob. */
function sentryFirm(extra: Row = {}): Row {
  return {
    _id: FIRM, id: FIRM, name: 'Blue Harbour Security Ltd', email: 'ops@blueharbour.ng',
    product: 'sentry', subscriptionPlan: 'Core', vmsEnabled: true,
    subscriptionAddons: { vms: { status: 'trial', trialEndsAt: NOW + 20 * DAY } },
    ...extra,
  };
}
const atriumFirm = (extra: Row = {}): Row => ({
  _id: 'firm_a1', id: 'firm_a1', name: 'Atrium Estates', email: 'admin@atrium.ng', product: 'atrium', subscriptionPlan: 'Core', vmsEnabled: true,
  subscriptionAddons: { vms: { status: 'active' } }, ...extra,
});

const estate = (i: number, firmId = FIRM): Row => ({ _id: `prop_${i}`, id: `prop_${i}`, firmId, name: `Estate ${i}`, address: `${i} Way`, status: 'active', category: 'Estate' });
const station = (i: number, status = 'active', firmId = FIRM): Row => ({ _id: `ga_${i}`, firmId, propertyId: 'prop_1', stationName: `Gate ${i}`, status, pinHash: 'x', pinSalt: 's' });
const rosterUnit = (i: number, status = 'active', firmId = FIRM): Row => ({ _id: `ten_${i}`, firmId, propertyId: 'prop_1', unitKey: `u${i}`, unitName: `U${i}`, status, source: 'sentry_onboarding' });
const staff = (i: number, role = 'Admin', firmId = FIRM): Row => ({ _id: `users_${i}`, firmId, role, name: `Staff ${i}` });

const baseTables = (extra: Partial<Record<string, Row[]>> = {}): Record<string, Row[]> => ({
  firms: [sentryFirm()],
  users: [
    { _id: 'users_admin', id: 'users_admin', name: 'Adaeze Okafor', email: 'adaeze@blueharbour.ng', role: 'Administrator', firmId: FIRM },
  ],
  sessions: [{ _id: 'sess_admin', tokenHash: hashSessionToken('sess-admin-3333'), userId: 'users_admin', expiresAt: NOW + DAY, revokedAt: null }],
  suspendedUsers: [],
  properties: [estate(1)],
  contacts: [],
  tenancies: [],
  visitor_tokens: [],
  audit_logs: [],
  rateLimits: [],
  securityEvents: [],
  portal_settings: [{ _id: 'ps_1', firmId: FIRM }],
  sentry_estate_settings: [],
  gatehouse_accounts: [],
  gatehouse_sessions: [],
  ...extra,
});

const expectCapacity = (fn: () => Promise<unknown>, code: string) =>
  expect(fn()).rejects.toThrow(new RegExp(`${CAPACITY_LIMIT}\\[${code}\\]`));

// ═══ tierLimits — the Sentry capacity table ═══════════════════════════════

describe('S-ARCH-4 — the Sentry capacity table (tierLimits.SENTRY_LIMITS)', () => {
  it('every entry carries the four dimensions as number-or-null (null = unlimited)', () => {
    for (const [plan, cap] of Object.entries(SENTRY_LIMITS)) {
      for (const key of ['estates', 'gates', 'staffAccounts', 'units'] as const) {
        expect(cap[key] === null || Number.isFinite(cap[key])).toBe(true);
        if (cap[key] !== null) expect((cap[key] as number) as unknown).toBeGreaterThan(0);
      }
      expect(plan).toBeTypeOf('string');
    }
  });

  it('units honours the ONE published Sentry figure (the ₦7,500 add-on’s "up to 50 units"); the rest are unpublished enforcement defaults', () => {
    expect(SENTRY_LIMITS.default.units).toBe(SENTRY_ADDON_UNIT_CAP);
    expect(SENTRY_ADDON_UNIT_CAP).toBe(50);
    // no price, tier name or limit is published in any Sentry surface (see the
    // publication-guard block below for the component-level pins)
    expect(SENTRY_LIMITS.default).not.toHaveProperty('price');
  });

  it('sentryCapacityForPlan resolves by the SAME plan vocabulary and falls back to the default — never to "unlimited" (a missing key is not a bypass)', () => {
    // Phase 3 fills the SENTRY catalogue plan keys; every UNKNOWN plan still
    // falls back to the default — never to "unlimited" (a missing key is not a bypass).
    for (const plan of ['Core', '  ', '', null, undefined, 'Something-New']) {
      expect(sentryCapacityForPlan(plan)).toBe(SENTRY_LIMITS.default);
    }
    for (const plan of ['Starter', 'Growth', 'Pro', 'Enterprise']) {
      const cap = sentryCapacityForPlan(plan);
      expect(cap).toBe(SENTRY_LIMITS[plan]);
      // every dimension is either a positive number or an explicit unlimited (null) — never undefined
      for (const v of Object.values(cap)) expect(v === null || (typeof v === 'number' && v > 0)).toBe(true);
    }
    expect(Object.keys(SENTRY_LIMITS).sort()).toEqual(['Enterprise','Growth','Pro','Starter','default'].sort());
  });

  it('isSentryProduct / sentryCapacityFor: only a standalone Sentry organisation reads the table (case-insensitive product, trial-aware plan)', () => {
    expect(isSentryProduct({ product: 'sentry' })).toBe(true);
    expect(isSentryProduct({ product: 'Sentry' })).toBe(true);
    expect(isSentryProduct({ product: 'atrium' })).toBe(false);
    expect(isSentryProduct({ product: 'unified' })).toBe(false);
    expect(isSentryProduct({})).toBe(false);
    expect(isSentryProduct(null)).toBe(false);
    expect(sentryCapacityFor(sentryFirm())).toBe(SENTRY_LIMITS.default);
    const trialing = sentryFirm({ trialPlan: 'Pro', trialEndsAt: NOW + 10 * DAY });
    expect(sentryCapacityFor(trialing)).toBe(sentryCapacityForPlan('Pro'));
    expect(sentryCapacityFor(atriumFirm())).toBeNull();
    expect(sentryCapacityFor(null)).toBeNull();
    // the Atrium / Vega limit sets carry no Sentry dimension
    for (const product of ['atrium', 'legal', 'unified', 'sentry']) {
      const limits = getTierLimitsForFirm('Core', product) as Record<string, any>;
      expect(limits).not.toHaveProperty('gates');
      expect(limits).not.toHaveProperty('estates');
      expect(limits).not.toHaveProperty('staffAccounts');
    }
  });

  it('the Sentry tables are the four creation paths (properties, tenancies, gatehouse_accounts, users)', () => {
    expect([...SENTRY_CAPACITY_TABLES]).toEqual(['properties', 'tenancies', 'gatehouse_accounts', 'users']);
  });
});

// ═══ capacity.assertCreationAllowed — the four Sentry codes ═════════════

describe('S-ARCH-4 — capacity.assertCreationAllowed gains the Sentry codes (standalone Sentry organisations only)', () => {
  const cap = SENTRY_LIMITS.default;
  const CAP = { estates: num(cap.estates), gates: num(cap.gates), staffAccounts: num(cap.staffAccounts), units: num(cap.units) };

  it('ESTATES: the facilities count stops at the plan capacity; `additional` counts a batch; nothing existing is touched', async () => {
    expect(cap.estates).toBeGreaterThan(0);
    const atEdge = mk({ ...baseTables({ properties: [estate(1), estate(2)] }) });
    await expect(assertCreationAllowed(atEdge, FIRM, 'properties', { category: 'Estate' })).resolves.toBeUndefined();
    const full = mk({ ...baseTables({ properties: [estate(1), estate(2), estate(3)] }) });
    await expectCapacity(() => assertCreationAllowed(full, FIRM, 'properties', {}), 'ESTATES');
    await expect(assertCreationAllowed(full, FIRM, 'properties', {})).rejects.toThrow(/3 of its 3 facilities/);
    await expectCapacity(() => assertCreationAllowed(atEdge, FIRM, 'properties', {}, 2), 'ESTATES'); // 2 + 2 > 3
  });

  it('GATES: ACTIVE stations are the gates; a revoked station frees its slot; a different estate’s station still counts for the organisation', async () => {
    expect(cap.gates).toBeGreaterThan(0);
    const three = mk({ ...baseTables({ gatehouse_accounts: [station(1), station(2), station(3), station(4, 'revoked')] }) });
    await expect(assertCreationAllowed(three, FIRM, 'gatehouse_accounts', {})).resolves.toBeUndefined();
    const four = mk({ ...baseTables({ gatehouse_accounts: [station(1), station(2), station(3), { ...station(9), propertyId: 'prop_2' }] }) });
    await expectCapacity(() => assertCreationAllowed(four, FIRM, 'gatehouse_accounts', {}), 'GATES');
    await expect(assertCreationAllowed(four, FIRM, 'gatehouse_accounts', {})).rejects.toThrow(/4 of its 4 gate stations \(access points\) active/);
  });

  it('STAFF_ACCOUNTS: non-portal seats count; portal roles (Client / Tenant / External Counsel / Pending) never consume one', async () => {
    expect(cap.staffAccounts).toBeGreaterThan(0);
    const portalRoles = ['Client', 'Tenant', 'External Counsel', 'Pending'];
    // the fixture admin is itself one staff seat → 8 more (9 seats) leaves one
    // open, and the 4 portal roles in the fixture never consume one
    const atEdge = mk({ ...baseTables({ users: [...baseTables().users, ...portalRoles.map((role, i) => staff(2 + i, role)), ...Array.from({ length: CAP.staffAccounts - 2 }, (_, i) => staff(10 + i))] }) });
    await expect(assertCreationAllowed(atEdge, FIRM, 'users', {})).resolves.toBeUndefined();
    const full = mk({ ...baseTables({ users: [...baseTables().users, ...Array.from({ length: CAP.staffAccounts - 1 }, (_, i) => staff(10 + i))] }) });
    await expectCapacity(() => assertCreationAllowed(full, FIRM, 'users', {}), 'STAFF_ACCOUNTS');
    await expect(assertCreationAllowed(full, FIRM, 'users', {})).rejects.toThrow(new RegExp(`${cap.staffAccounts} of its ${cap.staffAccounts} staff accounts`));
  });

  it('UNITS: active roster tenancies count (ended ones do not); `additional` is the number of NEW units; 0 new is never a creation', async () => {
    expect(cap.units).toBe(SENTRY_ADDON_UNIT_CAP);
    const full = mk({ ...baseTables({ tenancies: [...Array.from({ length: CAP.units }, (_, i) => rosterUnit(i)), rosterUnit(99, 'ended')] }) });
    await expectCapacity(() => assertCreationAllowed(full, FIRM, 'tenancies', {}), 'UNITS');
    await expect(assertCreationAllowed(full, FIRM, 'tenancies', {}, 0)).resolves.toBeUndefined(); // a pure re-import
    await expect(assertCreationAllowed(full, FIRM, 'tenancies', {}, -3)).rejects.toThrow(/CAPACITY_LIMIT/); // a caller bug is never a bypass
    const edge = mk({ ...baseTables({ tenancies: Array.from({ length: CAP.units - 1 }, (_, i) => rosterUnit(i)) }) });
    await expect(assertCreationAllowed(edge, FIRM, 'tenancies', {}, 1)).resolves.toBeUndefined();
    await expectCapacity(() => assertCreationAllowed(edge, FIRM, 'tenancies', {}, 2), 'UNITS');
  });

  it('the trial grace window speaks in the Sentry messages exactly as it does in every other branch (doc 05 §4)', async () => {
    const graced = sentryFirm({ trialExpiredAt: NOW - 2 * DAY });
    const ctx = mk({ ...baseTables({ firms: [graced], properties: [estate(1), estate(2), estate(3)] }) });
    await expect(assertCreationAllowed(ctx, FIRM, 'properties', {})).rejects.toThrow(new RegExp(`${TRIAL_GRACE_DAYS - 2} days? left in the grace window`));
    const old = sentryFirm({ trialExpiredAt: NOW - (TRIAL_GRACE_DAYS + 1) * DAY });
    const late = mk({ ...baseTables({ firms: [old], properties: [estate(1), estate(2), estate(3)] }) });
    await expect(assertCreationAllowed(late, FIRM, 'properties', {})).rejects.toThrow(/^CAPACITY_LIMIT\[ESTATES\] This Sentry organisation holds 3 of its 3 facilities\. Every existing facility keeps working — only the next one is paused until capacity is added\.$/);
  });

  it('the two-form firm lookup (custom firms.id OR the Convex _id) is honoured only on the Sentry branch; an unknown firm is left to the auth layers', async () => {
    const firm = { ...sentryFirm(), _id: 'convex_id_1', id: 'blue-harbour' };
    // rows are counted by the SAME id the caller passes (how rows store firmId)
    const byCustom = mk({ ...baseTables({ firms: [firm], properties: [estate(1, 'blue-harbour'), estate(2, 'blue-harbour'), estate(3, 'blue-harbour')] }) });
    await expectCapacity(() => assertCreationAllowed(byCustom, 'blue-harbour', 'properties', {}), 'ESTATES');
    const byConvexId = mk({ ...baseTables({ firms: [firm], properties: [estate(1, 'convex_id_1'), estate(2, 'convex_id_1'), estate(3, 'convex_id_1')] }) });
    await expectCapacity(() => assertCreationAllowed(byConvexId, 'convex_id_1', 'properties', {}), 'ESTATES');
    // an unknown firm is left to the auth layers (no firm record → nothing to enforce against)
    const unknown = mk({ ...baseTables({ firms: [] }) });
    await expect(assertCreationAllowed(unknown, 'nope', 'properties', {})).resolves.toBeUndefined();
  });

  it('Atrium / Vega / Komplete firms NEVER read the Sentry table — their ladders are untouched (no ESTATES / GATES / STAFF_ACCOUNTS / UNITS-as-Sentry codes)', async () => {
    const atrium = mk({
      ...baseTables({ firms: [atriumFirm()], properties: Array.from({ length: 35 }, (_, i) => estate(i, 'firm_a1')) }),
    });
    // the Atrium unit ladder still answers 'properties' with its own UNITS code
    // (commercial reset 2026-12-22: Core forced cap 35) — never the Sentry
    // ESTATES code
    await expectCapacity(() => assertCreationAllowed(atrium, 'firm_a1', 'properties', {}), 'UNITS');
    await expect(assertCreationAllowed(atrium, 'firm_a1', 'properties', {})).rejects.toThrow(/unit hard cap on the Core plan/);
    // stations and roster tenancies carry no Sentry cap for an Atrium firm
    const stations = mk({ ...baseTables({ firms: [atriumFirm()], gatehouse_accounts: Array.from({ length: 40 }, (_, i) => station(i, 'active', 'firm_a1')) }) });
    await expect(assertCreationAllowed(stations, 'firm_a1', 'gatehouse_accounts', {})).resolves.toBeUndefined();
    const units = mk({ ...baseTables({ firms: [atriumFirm()], tenancies: Array.from({ length: 400 }, (_, i) => rosterUnit(i, 'active', 'firm_a1')) }) });
    await expect(assertCreationAllowed(units, 'firm_a1', 'tenancies', {})).resolves.toBeUndefined();
    // Atrium staff seats keep THEIR rule (Core 2 seats since 2026-12-22 →
    // SEATS, not STAFF_ACCOUNTS)
    const seats = mk({ ...baseTables({ firms: [atriumFirm()], users: [staff(1, 'Admin', 'firm_a1'), staff(2, 'Admin', 'firm_a1')] }) });
    await expectCapacity(() => assertCreationAllowed(seats, 'firm_a1', 'users', {}), 'SEATS');
  });

  it('a standalone Sentry organisation is gated ONLY by its own four codes — the Atrium / Vega ladders resolve to no cap for product sentry', async () => {
    // 'contacts' is not a Sentry table → the generic branch; for product sentry
    // every legacy dimension resolves null (the default table) — a Sentry
    // organisation is never an Atrium tenant-ladder or Vega seat customer
    const legacy = getTierLimitsForFirm('Core', 'sentry') as Record<string, any>;
    expect(legacy.maxActiveTenants).toBeNull();
    expect(legacy.maxActiveMatters).toBeNull();
    // (the legacy seat figure exists but is SHADOWED: the Sentry branch answers
    // 'users' with STAFF_ACCOUNTS before the generic SEATS branch is reached)
    expect(legacy.maxUsers).toBe(1);
    const ctx = mk({ ...baseTables({ contacts: Array.from({ length: 500 }, (_, i) => ({ _id: `c_${i}`, firmId: FIRM, category: 'Tenant' })), matters: Array.from({ length: 500 }, (_, i) => ({ _id: `m_${i}`, firmId: FIRM, status: 'Active' })) }) });
    await expect(assertCreationAllowed(ctx, FIRM, 'contacts', { category: 'Tenant' })).resolves.toBeUndefined();
    await expect(assertCreationAllowed(ctx, FIRM, 'matters', {})).resolves.toBeUndefined();
    // …while its four OWN codes still bite on the same organisation
    const full = mk({ ...baseTables({ properties: [estate(1), estate(2), estate(3)] }) });
    await expectCapacity(() => assertCreationAllowed(full, FIRM, 'properties', {}), 'ESTATES');
  });
});

// ═══ GATES AS OBJECTS — the enforcement points (S-DEC-3 station-count) ════

describe('Gates as objects (S-DEC-3) — both provisioning paths run through the ONE gate-capacity choke point', () => {
  const cap = SENTRY_LIMITS.default;
  const CAP = { estates: num(cap.estates), gates: num(cap.gates), staffAccounts: num(cap.staffAccounts), units: num(cap.units) };
  const PROVISION = { firmId: FIRM, propertyId: 'prop_1', stationName: 'Main Gate', ...ADMIN };

  it('provisionGatehouseAccount: the 5th active station over a 4-gate capacity is refused with CAPACITY_LIMIT[GATES]; nothing is written', async () => {
    expect(cap.gates).toBe(4);
    const { ctx, tables } = makeCtx({ ...baseTables({ gatehouse_accounts: [station(1), station(2), station(3), station(4)] }) });
    await expectCapacity(() => h(provisionGatehouseAccount)(ctx, PROVISION), 'GATES');
    expect(tables.gatehouse_accounts).toHaveLength(4);
    expect(tables.gatehouse_accounts.every((s) => s.status === 'active')).toBe(true); // existing stations untouched
  });

  it('a REVOKED station frees its slot: revoke → provision succeeds → the gate is active again (propertyHasActiveStations stays true)', async () => {
    const tables = baseTables({ gatehouse_accounts: [station(1), station(2), station(3), station(4)] });
    const { ctx } = makeCtx(tables);
    // the real revoke handler (admin session) — the ONLY way a slot frees
    await h(revokeGatehouseAccount)(ctx, { firmId: FIRM, accountId: 'ga_4', reason: 'tablet replaced', ...ADMIN });
    expect(tables.gatehouse_accounts.find((s) => s._id === 'ga_4')!.status).toBe('revoked');
    // provisioning now passes and the new station is ACTIVE
    const out: any = await h(provisionGatehouseAccount)(ctx, PROVISION);
    expect(out.pin).toMatch(/^\d{6}$/);
    const created = tables.gatehouse_accounts.find((s) => s.stationName === 'Main Gate');
    expect(created).toMatchObject({ firmId: FIRM, propertyId: 'prop_1', status: 'active', createdByName: 'Adaeze Okafor' });
    expect(tables.gatehouse_accounts.filter((s) => s.status === 'active')).toHaveLength(CAP.gates);
    // 4 active again → the next one is over capacity once more
    await expectCapacity(() => h(provisionGatehouseAccount)(ctx, { ...PROVISION, stationName: 'Gate 5' }), 'GATES');
    // the shared access-mode helper (the lock-flip) still reads the estate as station-locked
    expect(await propertyHasActiveStations(ctx, 'prop_1')).toBe(true);
  });

  it('the capacity check runs AFTER the estate binding — a cross-firm probe at the cap is an estate error, not a capacity oracle', async () => {
    const ctx = mk({ ...baseTables({ properties: [estate(1), { ...estate(2), firmId: 'firm_other' }], gatehouse_accounts: [station(1), station(2), station(3), station(4)] }) });
    await expect(h(provisionGatehouseAccount)(ctx, { ...PROVISION, propertyId: 'prop_2' })).rejects.toThrow(/Property not found in this firm/);
  });

  it('non-Sentry firms keep today’s behaviour: an Atrium organisation provisions a 5th station unhindered', async () => {
    const tables = baseTables({ firms: [atriumFirm()], properties: [estate(1, 'firm_a1')], gatehouse_accounts: Array.from({ length: 4 }, (_, i) => station(i, 'active', 'firm_a1')), users: [{ _id: 'users_a', name: 'A Admin', email: 'admin@atrium.ng', role: 'Administrator', firmId: 'firm_a1' }], sessions: [{ _id: 'sess_a', tokenHash: hashSessionToken('sess-admin-3333'), userId: 'users_a', expiresAt: NOW + DAY, revokedAt: null }] });
    const { ctx } = makeCtx(tables);
    const out: any = await h(provisionGatehouseAccount)(ctx, { ...PROVISION, firmId: 'firm_a1', propertyId: 'prop_1' });
    expect(out.pin).toMatch(/^\d{6}$/);
    expect(tables.gatehouse_accounts).toHaveLength(5);
  });

  it('the Woosh provisioning path runs the SAME choke point before it writes (source pin — the path needs live Woosh credentials)', () => {
    const src = read('convex/wooshGatehouse.ts');
    const gateAt = src.indexOf('await assertCreationAllowed(ctx, args.firmId, "gatehouse_accounts"');
    const insertAt = src.indexOf('await ctx.db.insert("gatehouse_accounts"');
    expect(gateAt).toBeGreaterThan(0);
    expect(insertAt).toBeGreaterThan(gateAt);
    // the PIN-only path too
    const pinSrc = read('convex/gatehouseAccounts.ts');
    expect(pinSrc.indexOf('await assertCreationAllowed(ctx, args.firmId, "gatehouse_accounts"')).toBeLessThan(pinSrc.indexOf('await ctx.db.insert("gatehouse_accounts"'));
    // no second access-point table was introduced
    const schema = read('convex/schema.ts');
    expect(schema).not.toMatch(/^\s+(access_points|gates|accessPoints): defineTable/m);
    expect(schema).toMatch(/GATES AS OBJECTS \(Sentry Phase 2, decision S-DEC-3/);
  });

  it('STAFF_ACCOUNTS is enforced through the generic team-seat path: createItem hands the choke point the raw table ("users"), which the Sentry branch answers before SEATS', async () => {
    const src = read('convex/myFunctions.ts');
    expect(src).toContain('await assertCreationAllowed(ctx, effectiveFirmId, table, sanitizedData);');
    const full = mk({ ...baseTables({ users: [...baseTables().users, ...Array.from({ length: CAP.staffAccounts - 1 }, (_, i) => staff(10 + i))] }) });
    await expectCapacity(() => assertCreationAllowed(full, FIRM, 'users', { role: 'Admin' }), 'STAFF_ACCOUNTS');
    const atEdge = mk({ ...baseTables({ users: [...baseTables().users, ...Array.from({ length: CAP.staffAccounts - 2 }, (_, i) => staff(10 + i))] }) });
    await expect(assertCreationAllowed(atEdge, FIRM, 'users', { role: 'Admin' })).resolves.toBeUndefined();
  });

  it('createSentryEstate runs the ESTATES code: the 4th estate over a 3-facility capacity is refused; below it, the estate + settings row are written', async () => {
    expect(cap.estates).toBe(3);
    const full = baseTables({ properties: [estate(1), estate(2), estate(3)] });
    const ctx = mk(full);
    await expectCapacity(() => h(createSentryEstate)(ctx, { firmId: FIRM, estateName: 'Fourth Estate', ...ADMIN }), 'ESTATES');
    expect(full.properties).toHaveLength(3);
    const room = baseTables({ properties: [estate(1), estate(2)] });
    const out: any = await h(createSentryEstate)(mk(room), { firmId: FIRM, estateName: 'Third Estate', address: '3 Way', ...ADMIN });
    expect(out.estateName).toBe('Third Estate');
    expect(room.properties).toHaveLength(3);
    expect(room.properties.find((p) => p._id === out.propertyId)).toMatchObject({ firmId: FIRM, name: 'Third Estate', category: 'Estate' });
    expect(room.sentry_estate_settings[0]).toMatchObject({ propertyId: out.propertyId, estateSlug: 'third-estate' });
    expect(full.sentry_estate_settings).toHaveLength(0);
  });
});

// ═══ Publication guard — backend enforcement only ═════════════════════════

describe('Phase 2 scope — capacity is backend-enforced only; no pricing, tiers or limits are published', () => {
  it('the Sentry capacity constants never reach a client component (no imports of tierLimits.SENTRY_LIMITS / capacity codes in src/)', () => {
    const files = [
      'src/sentry/SentryShell.tsx',
      'src/sentry/navigation.tsx',
      'src/sentry/views/LiveOperationsHome.tsx',
      'src/components/sentry/SentryHostDirectoryPanel.tsx',
      'src/components/sentry/SentryVisitorAuthorisationPanel.tsx',
      'src/components/sentry/SentryWalkInPanel.tsx',
      'src/components/sentry/SentryPassCard.tsx',
      'src/components/settings/GatehouseAccountsPanel.tsx',
      'src/components/settings/SentryCsoPanel.tsx',
    ];
    for (const f of files) {
      expect(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../..', f), 'utf8')).not.toMatch(/SENTRY_LIMITS|sentryCapacityForPlan|STAFF_ACCOUNTS|"ESTATES"|'ESTATES'/);
    }
    // the structured code still parses on the client through the existing brain
    const brain = read('src/utils/capacityGate.ts');
    expect(brain).toContain('CAPACITY_LIMIT');
  });

  it('every Sentry surface stays behind the entitlement gate the directory and pass paths reuse (source pin)', () => {
    const dir = read('convex/sentryDirectory.ts');
    // the mutation gate is ONE shared helper (assertDirectoryContext) that both
    // mutations run through; the query uses the read-only variant
    expect(dir).toContain('await assertVmsEntitlement(ctx, args.firmId);');
    expect(dir.match(/assertDirectoryContext\(ctx, args/g)).toHaveLength(2);   // upsert + status
    expect(dir).toContain('await assertVmsEntitlementReadOnly(ctx, args.firmId)');           // list (query-safe)
    expect(dir).toContain('import { assertCreationAllowed } from "./capacity"');             // the ONE choke point
    expect(dir).not.toMatch(/from "\.\/(billing|payments|tenancyLifecycle)/);               // module boundary
  });
});

/**
 * sentryOnboarding.test.ts — SENTRY ACCESS STANDALONE PLAN, PHASE 3
 * ═══════════════════════════════════════════════════════════════════════
 *
 * CSV import + quick add. The plan's Phase-3 clauses:
 *   • columns unit, residentName, phone (+ optional externalUnitId —
 *     "generate externalUnitId from the PMS unit code if given");
 *   • quick add fallback for estates with no roster file;
 *   • onboarding ends with passes live — NO rent ledger, NO service
 *     charge, NO lease workflow touched (the tenancy rows carry no
 *     amounts and never route through tenancyLifecycle.ts);
 *   • re-importing the same roster never duplicates.
 */
import { describe, it, expect, vi } from 'vitest';

import {
  parseRosterCsv,
  rosterUnitKey,
  importEstateRoster,
  quickAddResident,
} from '../../convex/sentryOnboarding';
import { hashSessionToken } from '../../convex/sessions';

type Row = Record<string, any>;

// ─── Harness (the sentryExternalSync.test.ts makeCtx, verbatim) ────────────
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
const h = (fn: any) => (fn as any)._handler ?? fn;

function baseTables(): Record<string, Row[]> {
  return {
    firms: [
      { _id: 'firm_1', id: 'firm-1', name: 'Atrium Estates', email: 'admin@atrium.ng', subscriptionAddons: { vms: { status: 'active' } }, vmsEnabled: true },
    ],
    users: [
      { _id: 'users_9', id: 'users_9', name: 'Estate Admin', email: 'admin@atrium.ng', role: 'Administrator', firmId: 'firm-1', tokenIdentifier: 'admin@atrium.ng' },
    ],
    sessions: [
      { _id: 'sess_admin', tokenHash: hashSessionToken('sess-admin-3333'), userId: 'users_9', userEmail: 'admin@atrium.ng', expiresAt: NOW + 86400000, revokedAt: null },
    ],
    suspendedUsers: [],
    properties: [{ _id: 'prop_1', id: 'prop_1', firmId: 'firm-1', name: 'Palm Grove', address: '12 Marina Rd' }],
    contacts: [],
    tenancies: [],
    visitor_tokens: [],
    audit_logs: [],
    rateLimits: [],
    securityEvents: [],
    portal_settings: [{ _id: 'ps_1', firmId: 'firm-1', vmsGracePeriodMinutes: 30 }],
    sentry_estate_settings: [],
    sentry_shifts: [],
    sentry_portal_sessions: [],
    gatehouse_accounts: [],
    app_notifications: [],
    communicationsOutbox: [],
    sentry_arrival_requests: [],
  };
}

const ADMIN = { userEmail: 'admin@atrium.ng', sessionToken: 'sess-admin-3333' };

// ═══ CSV parsing (pure) ════════════════════════════════════════════════════

describe('sentry onboarding — roster CSV parsing', () => {
  it('parses canonical + alias headers, quoted values, CRLF; flags bad rows', () => {
    const canonical = parseRosterCsv(
      'unit,residentName,phone,externalUnitId\n' +
      'B14,Ada Resident,08031234567,PMS-U-12\n' +
      '"C 3","Ola, Bode",+234 701 234 5678\n' +
      'D9,Missing Phone\n',
    );
    expect(canonical.rows).toHaveLength(2);
    expect(canonical.rows[0]).toMatchObject({ unit: 'B14', residentName: 'Ada Resident', externalUnitId: 'PMS-U-12' });
    expect(canonical.rows[0].phone).toBe('2348031234567'); // normalised E.164
    expect(canonical.rows[1].unit).toBe('C 3');            // quoted, contains comma in name
    expect(canonical.rows[1].residentName).toBe('Ola, Bode');
    expect(canonical.rows[1].externalUnitId).toBeNull();
    expect(canonical.errors).toEqual([{ line: 4, reason: expect.stringMatching(/Missing unit/) }]);

    // Alias headers (the PMS's own naming).
    const aliases = parseRosterCsv('UnitID,Name,WhatsApp,PMSUnitID\nB14,Ada,08031234567,U-12\n');
    expect(aliases.rows).toHaveLength(1);
    expect(aliases.rows[0]).toMatchObject({ unit: 'B14', residentName: 'Ada', externalUnitId: 'U-12' });

    // CRLF + no header → clear error, zero rows.
    const crlf = parseRosterCsv('unit,residentName,phone\r\nB14,Ada,08031234567\r\n');
    expect(crlf.rows).toHaveLength(1);
    const noHeader = parseRosterCsv('col1,col2,col3\nx,y,z\n');
    expect(noHeader.rows).toHaveLength(0);
    expect(noHeader.errors[0].reason).toMatch(/Header must include/);

    // Unusable phone → flagged, skipped.
    const badPhone = parseRosterCsv('unit,residentName,phone\nB14,Ada,0099123456\n');
    expect(badPhone.rows).toHaveLength(0);
    expect(badPhone.errors[0].reason).toMatch(/not a usable phone/);
  });

  it('rosterUnitKey normalizes labels for dedupe', () => {
    expect(rosterUnitKey('  B14 ')).toBe('b14');
    expect(rosterUnitKey('C 3')).toBe('c 3');
    expect(rosterUnitKey('')).toBe('unit');
  });
});

// ═══ Import + quick add (real handlers) ═══════════════════════════════════

describe('sentry onboarding — import + quick add', () => {
  it('imports a roster: contacts + tenancies with externalUnitId; re-import never duplicates', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    const csv = 'unit,residentName,phone,externalUnitId\n' +
      'B14,Ada Resident,08031234567,PMS-U-12\n' +
      'C3,Bode Ola,07012345678\n';

    const r1: any = await h(importEstateRoster)(ctx, {
      firmId: 'firm-1', propertyId: 'prop_1', csv, ...ADMIN,
    });
    expect(r1.success).toBe(true);
    expect(r1.tenanciesCreated).toBe(2);
    expect(r1.contactsCreated).toBe(2);

    const tenancy = t.tenancies[0];
    expect(tenancy.source).toBe('sentry_onboarding');
    expect(tenancy.externalUnitId).toBe('PMS-U-12');
    expect(tenancy.accessStatus).toBe('active');
    expect(tenancy.tenantName).toBe('Ada Resident');
    expect(tenancy.tenantContactId).toBe(t.contacts[0]._id);
    // NO lease workflow: the money fields are all null.
    expect(tenancy.rentAmount).toBeNull();
    expect(tenancy.cautionDeposit).toBeNull();
    expect(tenancy.startDate).toBeNull();
    // Unit 2 without a PMS code: the label doubles as the external id.
    expect(t.tenancies[1].externalUnitId).toBe('c3');

    // Re-import the SAME roster: zero new rows, zero duplicates.
    const r2: any = await h(importEstateRoster)(ctx, {
      firmId: 'firm-1', propertyId: 'prop_1', csv, ...ADMIN,
    });
    expect(r2.tenanciesCreated).toBe(0);
    expect(r2.tenanciesExisting).toBe(2);
    expect(r2.contactsCreated).toBe(0);
    expect(r2.contactsExisting).toBe(2);
    expect(t.tenancies).toHaveLength(2);
    expect(t.contacts).toHaveLength(2);
  });

  it('quick add: one resident + unit; bad phone rejected with a clear error', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);

    const r: any = await h(quickAddResident)(ctx, {
      firmId: 'firm-1', propertyId: 'prop_1',
      unit: 'B14', residentName: 'Ada Resident', phone: '08031234567',
      externalUnitId: 'PMS-U-12', ...ADMIN,
    });
    expect(r.tenanciesCreated).toBe(1);
    expect(t.tenancies[0].externalUnitId).toBe('PMS-U-12');

    // Same unit again → no duplicate.
    const r2: any = await h(quickAddResident)(ctx, {
      firmId: 'firm-1', propertyId: 'prop_1',
      unit: 'B14', residentName: 'Ada Resident', phone: '08031234567', ...ADMIN,
    });
    expect(r2.tenanciesCreated).toBe(0);
    expect(r2.tenanciesExisting).toBe(1);
    expect(t.tenancies).toHaveLength(1);

    // Unusable phone → clear rejection.
    await expect(h(quickAddResident)(ctx, {
      firmId: 'firm-1', propertyId: 'prop_1',
      unit: 'D9', residentName: 'X', phone: '0099123456', ...ADMIN,
    })).rejects.toThrow(/not a usable phone/);
  });
});

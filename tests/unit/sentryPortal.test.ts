/**
 * sentryPortal.test.ts — the SENTRY PORTAL + CSO acceptance suite (2026-12-15)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The six-chunk brief's verification checklist, exercised against the REAL
 * Convex handlers (the Round A/B/F/G house harness pattern: fixture-backed
 * ctx, `(fn as any)._handler(ctx, args)`, zero reimplementation).
 *
 *   1.  Identity format  — gatehouse.<estate-slug>.<rand>@woosh.dpdns.org
 *   2.  Password policy  — 12 chars, upper+lower+digit+symbol, crypto-secure
 *   3.  Shift audit label — "Shift #14 · gatehouse.<slug>.<rand>"
 *   4.  Rotation         — old shift + ALL sessions + quick-login links die
 *                          INSTANTLY; a fresh row is minted (sequential #)
 *   5.  Quick-login      — expired/rotated links rejected; live ones mint
 *                          gatehouse sessions bound to the active shift
 *   6.  Cross-estate     — a portal session for estate B never verifies at
 *                          estate A; invalid lookups are recorded + counted
 *   7.  Shift-tagging    — portal check-ins stamp admittedByShiftLabel
 *   8.  Non-enumeration  — CSO OTP + self-service respond identically for
 *                          unknown contacts; nothing is dispatched then
 *   9.  Cron sweep       — due estates get a rotation scheduled
 *  10.  Least privilege  — estate gate log is session-gated
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  preRotateSentryShift,
  finalizeSentryShift,
  sentryQuickLogin,
  requestCsoOtp,
  requestCurrentShiftCredentials,
  sweepDueRotations,
  getEstateGateLogs,
} from '../../convex/sentryPortal';
import {
  mintPortalSession,
  resolvePortalSession,
  generateShiftPassword,
  shiftPasswordPolicyOk,
  shiftLocalPart,
  shiftEmailAddress,
  shiftAuditLabel,
  rotationIntervalMs,
  nextRotationAtFor,
  contactMatches,
} from '../../convex/sentryPortalCore';
import { verifyToken, checkInVisitor, generateVisitorToken } from '../../convex/visitorManagement';
import { hashSessionToken } from '../../convex/sessions';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolvePath(here, '../../convex/sentryPortal.ts'))
    ? resolvePath(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf8');

type Row = Record<string, any>;

// ─── Fixture-backed mock ctx (roundSentry harness, extended) ──────────────
// EXTENSIONS this suite needs:
//   1. withIndex supports lt/lte/gt/gte (the rotation sweep + security-alert
//      windows ride range scans), plus multi-eq chains.
//   2. ctx.runMutation is a REAL dispatcher for the session-minting path
//      (sentryQuickLogin → mintPortalSession must actually insert rows).
//   3. scheduler.runAfter stays a vi.fn() (assert scheduled, never run).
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
        // Convex optional-field index semantics: absent (undefined) and
        // null values are never in an index — skip those rows for every
        // operator (a null nextRotationAt must not count as "due").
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
  // REAL dispatcher for the one internal mutation the login path makes:
  // minting the portal session row. (sentryQuickLogin → mintPortalSession.)
  ctx.runMutation = async (_ref: any, args: any) => {
    if (args && (args.kind === 'gatehouse' || args.kind === 'cso')) {
      return h(mintPortalSession)(ctx, args);
    }
    throw new Error(`test shim: unmocked runMutation ${String(args)}`);
  };
  return { ctx, tables };
}

const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const h = (fn: any) => (fn as any)._handler ?? fn;

// ─── Shared fixtures ──────────────────────────────────────────────────────
const ESTATE_A = 'prop_1'; // Palm Grove
const ESTATE_B = 'prop_2'; // Chancery Gardens (the brief's label example estate)

function baseTables(): Record<string, Row[]> {
  return {
    firms: [
      { _id: 'firm_1', id: 'firm-1', name: 'Atrium Estates', email: 'admin@atrium.ng', subscriptionPlan: 'Komplete',
        subscriptionAddons: { vms: { status: 'active' } },
        vmsEnabled: true, vmsRequestStatus: 'approved' },
    ],
    users: [
      { _id: 'users_1', id: 'users_1', name: 'Ada Resident', email: 'ada@res.ng', role: 'Tenant', firmId: 'firm-1', phone: '+2348010000001' },
    ],
    sessions: [],
    suspendedUsers: [],
    portal_settings: [{ _id: 'ps_1', firmId: 'firm-1', vmsGracePeriodMinutes: 30, vmsDefaultExpiryHours: 6 }],
    properties: [
      { _id: ESTATE_A, id: ESTATE_A, firmId: 'firm-1', name: 'Palm Grove', address: '12 Marina Rd' },
      { _id: ESTATE_B, id: ESTATE_B, firmId: 'firm-1', name: 'Chancery Gardens', address: '5 Chancery Close' },
    ],
    tenancies: [
      { _id: 'ten_1', firmId: 'firm-1', propertyId: ESTATE_A, unitId: 'unit_1', unitKey: 'B14', unitName: 'B14', tenantUserId: 'users_1', tenantName: 'Ada Resident', status: 'active', createdAt: '2026-01-01' },
    ],
    visitor_tokens: [],
    sentry_arrival_requests: [],
    gatehouse_accounts: [],
    app_notifications: [],
    securityEvents: [],
    audit_logs: [],
    rateLimits: [],
    communicationsOutbox: [],
    sentry_estate_settings: [],
    sentry_shifts: [],
    sentry_portal_sessions: [],
  };
}

/** An ACTIVE shift row (rotating credential set) for an estate. */
function activeShift(overrides: Partial<Row> = {}): Row {
  return {
    _id: 'shift_14',
    firmId: 'firm-1',
    propertyId: ESTATE_B,
    estateName: 'Chancery Gardens',
    estateSlug: 'chancery-gardens',
    shiftNumber: 14,
    email: 'gatehouse.chancery-gardens.8k2m@woosh.dpdns.org',
    localPart: 'gatehouse.chancery-gardens.8k2m',
    passwordHash: 'sha512$600000$abc$def',
    status: 'active',
    quickLoginTokenHash: null,
    quickLoginExpiresAt: null,
    createdAt: NOW - 60 * 60 * 1000,
    updatedAt: NOW - 60 * 60 * 1000,
    ...overrides,
  };
}

/** A live portal session bound to a shift. */
function portalSession(overrides: Partial<Row> = {}): Row {
  return {
    _id: 'sps_1',
    tokenHash: null, // filled by the helper below
    kind: 'gatehouse',
    firmId: 'firm-1',
    propertyId: ESTATE_B,
    shiftId: 'shift_14',
    createdAt: NOW - 30 * 60 * 1000,
    lastSeenAt: NOW - 30 * 60 * 1000,
    expiresAt: NOW + 11 * 60 * 60 * 1000,
    revokedAt: null,
    ...overrides,
  };
}

// ═══ 1-3. Credential material (pure) ══════════════════════════════════════

describe('sentry portal — credential material (pure)', () => {
  it('identity format: gatehouse.<estate-slug>.<rand-alphanumeric>@woosh.dpdns.org', () => {
    for (let i = 0; i < 50; i++) {
      const local = shiftLocalPart('Chancery Gardens!');
      expect(local).toMatch(/^gatehouse\.chancery-gardens\.[a-z0-9]{4}$/);
      expect(shiftEmailAddress('Chancery Gardens')).toMatch(
        /^gatehouse\.chancery-gardens\.[a-z0-9]{4}@woosh\.dpdns\.org$/,
      );
    }
    // The brief's example label derives from the local part verbatim.
    expect(shiftAuditLabel({ shiftNumber: 14, localPart: 'gatehouse.chancery.8k2m' }))
      .toBe('Shift #14 · gatehouse.chancery.8k2m');
    expect(shiftAuditLabel(null)).toBeNull();
  });

  it('password policy: 12 chars, guaranteed upper+lower+digit+symbol, crypto-secure', () => {
    for (let i = 0; i < 300; i++) {
      const pw = generateShiftPassword();
      expect(pw.length).toBe(12);
      expect(shiftPasswordPolicyOk(pw), `generated password must pass policy: ${pw}`).toBe(true);
      expect(/[A-Z]/.test(pw)).toBe(true);
      expect(/[a-z]/.test(pw)).toBe(true);
      expect(/\d/.test(pw)).toBe(true);
      expect(/[^A-Za-z0-9]/.test(pw)).toBe(true);
    }
    // Policy rejects the brief's failure modes.
    expect(shiftPasswordPolicyOk('Ab1!')).toBe(false);        // < 10 chars
    expect(shiftPasswordPolicyOk('alllowercase1!')).toBe(false); // no upper
    expect(shiftPasswordPolicyOk('ALLUPPERCASE1!')).toBe(false); // no lower
    expect(shiftPasswordPolicyOk('NoSymbols12345')).toBe(false);  // no symbol
    expect(shiftPasswordPolicyOk('NoDigitsHere!!')).toBe(false);  // no digit
    expect(shiftPasswordPolicyOk('A'.repeat(80) + 'a1!')).toBe(false); // > 72
  });

  it('rotation schedule maths (manual never auto-arms)', () => {
    expect(rotationIntervalMs('manual')).toBeNull();
    expect(rotationIntervalMs(undefined)).toBeNull();
    expect(rotationIntervalMs('12h')).toBe(12 * 60 * 60 * 1000);
    expect(rotationIntervalMs('24h')).toBe(24 * 60 * 60 * 1000);
    expect(rotationIntervalMs('weekly')).toBe(7 * 24 * 60 * 60 * 1000);
    expect(nextRotationAtFor('weekly', 1000)).toBe(1000 + 7 * DAY);
    expect(nextRotationAtFor('manual', 1000)).toBeNull();
  });

  it('CSO contact matching: exact email, normalised phone (+234 vs 0801)', () => {
    expect(contactMatches('cso@estate.example', 'cso@estate.example', null)).toBe(true);
    expect(contactMatches('CSO@Estate.Example ', 'cso@estate.example', null)).toBe(true);
    expect(contactMatches('other@example.com', 'cso@estate.example', null)).toBe(false);
    expect(contactMatches('08031234567', null, '+2348031234567')).toBe(true);
    expect(contactMatches('+234 803 123 4567', null, '08031234567')).toBe(true);
    expect(contactMatches('08039999999', null, '+2348031234567')).toBe(false);
    expect(contactMatches('', 'cso@estate.example', null)).toBe(false);
  });
});

// ═══ 4. Rotation pipeline (real handlers) ═════════════════════════════════

describe('sentry portal — rotation pipeline', () => {
  it('preRotate: old shift dies, ALL estate sessions revoked, fresh row inserted (sequential #)', async () => {
    const t = baseTables();
    t.sentry_shifts = [
      activeShift(),
      activeShift({ _id: 'shift_stale', status: 'provisioning', shiftNumber: 13, createdAt: NOW - 60 * 60 * 1000, propertyId: ESTATE_A, quickLoginTokenHash: null }),
    ];
    t.sentry_portal_sessions = [
      portalSession(),
      portalSession({ _id: 'sps_2', kind: 'cso', shiftId: undefined, csoEmail: 'cso@estate.example' }),
    ];
    const { ctx } = makeCtx(t);

    const pre: any = await h(preRotateSentryShift)(ctx, {
      propertyId: ESTATE_B,
      actorKind: 'cso',
      actorName: 'cso@estate.example',
    });

    // Fresh identity minted for the NEXT shift.
    expect(pre.shiftNumber).toBe(15);
    expect(pre.email).toMatch(/^gatehouse\.chancery-gardens\.[a-z0-9]{4}@woosh\.dpdns\.org$/);
    expect(pre.revokedSessions).toBe(2);

    const old = t.sentry_shifts.find((s) => s._id === 'shift_14')!;
    expect(old.status).toBe('rotated_out');
    expect(old.rotatedOutAt).toBeGreaterThan(0);
    // The old quick-login link dies NOW (hash cleared).
    expect(old.quickLoginTokenHash).toBeUndefined();

    // Every estate session is revoked instantly — including the CSO console.
    for (const s of t.sentry_portal_sessions) {
      expect(s.revokedAt).toBeGreaterThan(0);
    }

    // The new row exists in provisioning until the action finalizes it.
    const fresh = t.sentry_shifts.find((s) => s._id === pre.shiftId)!;
    expect(fresh.status).toBe('provisioning');
    expect(fresh.shiftNumber).toBe(15);
  });

  it('finalize: stamps hash + quick token + active, and re-arms the schedule', async () => {
    const t = baseTables();
    t.sentry_shifts = [activeShift({ status: 'provisioning', _id: 'shift_new' })];
    t.sentry_estate_settings = [
      { _id: 'set_1', firmId: 'firm-1', propertyId: ESTATE_B, estateName: 'Chancery Gardens', rotationSchedule: '12h', createdAt: NOW, updatedAt: NOW },
    ];
    const { ctx } = makeCtx(t);

    await h(finalizeSentryShift)(ctx, {
      shiftId: 'shift_new',
      passwordHash: 'sha512$600000$salt$hash',
      quickLoginTokenHash: 'deadbeef',
      quickLoginExpiresAt: NOW + 12 * 60 * 60 * 1000,
      nextRotationAt: NOW + 12 * 60 * 60 * 1000,
      lastRotationAt: NOW,
    });

    const shift = t.sentry_shifts[0];
    expect(shift.status).toBe('active');
    expect(shift.passwordHash).toBe('sha512$600000$salt$hash');
    expect(shift.quickLoginTokenHash).toBe('deadbeef');
    expect(t.sentry_estate_settings[0].nextRotationAt).toBe(NOW + 12 * 60 * 60 * 1000);
    expect(t.sentry_estate_settings[0].lastRotationAt).toBe(NOW);
  });

  it('rotation invalidates bound sessions INSTANTLY (resolvePortalSession checks the shift row)', async () => {
    const t = baseTables();
    t.sentry_shifts = [activeShift()];
    const { ctx } = makeCtx(t);
    const minted = await h(mintPortalSession)(ctx, {
      kind: 'gatehouse', firmId: 'firm-1', propertyId: ESTATE_B, shiftId: 'shift_14',
    });
    t.sentry_shifts[0].tokenHashForTest = undefined;

    // Live shift → session resolves with the audit label.
    const live = await resolvePortalSession(ctx, minted.token);
    expect(live?.kind).toBe('gatehouse');
    expect(live?.shiftLabel).toBe('Shift #14 · gatehouse.chancery-gardens.8k2m');
    expect(live?.shiftEmail).toBe('gatehouse.chancery-gardens.8k2m@woosh.dpdns.org');

    // Rotation flips the shift row (not the session row) — the session must
    // STILL die: the shift is the source of truth.
    t.sentry_shifts[0].status = 'rotated_out';
    expect(await resolvePortalSession(ctx, minted.token)).toBeNull();

    // And an explicitly revoked session row is dead too.
    t.sentry_shifts[0].status = 'active';
    const row = t.sentry_portal_sessions[0];
    row.revokedAt = NOW;
    expect(await resolvePortalSession(ctx, minted.token)).toBeNull();
  });
});

// ═══ 5. Quick-login links ═════════════════════════════════════════════════

describe('sentry portal — shift quick-login links', () => {
  it('expired and rotated-out links are rejected; a live link mints a session', async () => {
    const QUICK = 'q'.repeat(64);
    const t = baseTables();
    t.sentry_shifts = [
      activeShift({
        quickLoginTokenHash: (await import('../../convex/sha256')).sha256Hex(QUICK),
        quickLoginExpiresAt: NOW + 60 * 60 * 1000,
      }),
    ];
    const { ctx } = makeCtx(t);

    // Live → mints a gatehouse session bound to the shift.
    const r: any = await h(sentryQuickLogin)(ctx, { quickToken: QUICK });
    expect(r.kind).toBe('gatehouse');
    expect(r.shift.number).toBe(14);
    expect(r.shift.label).toBe('Shift #14 · gatehouse.chancery-gardens.8k2m');
    expect(typeof r.portalToken).toBe('string');
    expect(t.sentry_portal_sessions.length).toBe(1);

    // Expired → hard reject.
    t.sentry_shifts[0].quickLoginExpiresAt = NOW - 1000;
    await expect(h(sentryQuickLogin)(ctx, { quickToken: QUICK })).rejects.toThrow(/expired/i);

    // Rotated out → the link is dead even within its TTL.
    t.sentry_shifts[0].quickLoginExpiresAt = NOW + 60 * 60 * 1000;
    t.sentry_shifts[0].status = 'rotated_out';
    await expect(h(sentryQuickLogin)(ctx, { quickToken: QUICK })).rejects.toThrow(/rotated out/i);

    // Unknown token → rejected.
    await expect(h(sentryQuickLogin)(ctx, { quickToken: 'z'.repeat(64) })).rejects.toThrow();
  });
});

// ═══ 6-7. Verifier hardening (portal sessions) ════════════════════════════

describe('sentry portal — verifier hardening', () => {
  const TOKEN_CODE = '482917';
  const tokenRow = (): Row => ({
    _id: 'vt_1', firmId: 'firm-1', propertyId: ESTATE_B, propertyName: 'Chancery Gardens',
    propertyAddress: '5 Chancery Close', unitId: 'unit_1', unitName: 'B14',
    residentId: 'users_1', residentName: 'Ada Resident', residentPhone: '+2348010000001',
    visitorName: 'Tunde Visitor', visitorPhone: '+2348020000009',
    tokenCode: TOKEN_CODE, passRef: 'A7K2M9P4Q6R8', deliveryMethod: 'client_share',
    status: 'active', visitDate: new Date(NOW).toISOString().split('T')[0],
    expiresAt: NOW + 2 * 60 * 60 * 1000, expiryWindowHours: 6, gracePeriodMinutes: 30,
    visitType: 'personal', createdAt: NOW - 60 * 60 * 1000, updatedAt: NOW - 60 * 60 * 1000,
  });

  async function portalCtxWith(t: Record<string, Row[]>) {
    const { ctx } = makeCtx(t);
    const minted = await h(mintPortalSession)(ctx, {
      kind: 'gatehouse', firmId: 'firm-1', propertyId: ESTATE_B, shiftId: 'shift_14',
    });
    return { ctx, portalToken: minted.token };
  }

  it('cross-estate: a portal session for estate B never verifies at estate A', async () => {
    const t = baseTables();
    t.sentry_shifts = [activeShift()];
    const { ctx, portalToken } = await portalCtxWith(t);

    const r: any = await h(verifyToken)(ctx, {
      tokenCode: TOKEN_CODE,
      propertyId: ESTATE_A, // the session is scoped to ESTATE_B — must not verify here
      portalToken,
    });
    expect(r.valid).toBe(false);
    // The attempt is recorded (no enumeration of WHY to the caller).
    expect(t.securityEvents.some((e) => e.eventType === 'sentry_verify_invalid')).toBe(true);
  });

  it('valid code at the right estate verifies; invalid codes are recorded and counted', async () => {
    const t = baseTables();
    t.sentry_shifts = [activeShift()];
    t.visitor_tokens = [tokenRow()];
    const { ctx, portalToken } = await portalCtxWith(t);

    const ok: any = await h(verifyToken)(ctx, { tokenCode: TOKEN_CODE, propertyId: ESTATE_B, portalToken });
    expect(ok.valid).toBe(true);
    expect(ok.visitorName).toBe('Tunde Visitor');
    expect(ok.visitType).toBe('personal');
    expect(ok.estateName).toBe('Chancery Gardens');
    expect(ok.unitName).toBe('B14');

    // Invalid code → recorded; the response shape matches the legacy terminal.
    const bad: any = await h(verifyToken)(ctx, { tokenCode: '000000', propertyId: ESTATE_B, portalToken });
    expect(bad.valid).toBe(false);
    expect(bad.reason).toBe('invalid');
    const invalids = t.securityEvents.filter((e) => e.eventType === 'sentry_verify_invalid');
    expect(invalids.length).toBe(1); // cross-estate was the earlier test; this one has its own tables
  });

  it('portal check-ins are tagged with the shift credential on the audit row', async () => {
    const t = baseTables();
    t.sentry_shifts = [activeShift()];
    t.visitor_tokens = [tokenRow()];
    const { ctx, portalToken } = await portalCtxWith(t);

    const r: any = await h(checkInVisitor)(ctx, {
      tokenCode: TOKEN_CODE,
      propertyId: ESTATE_B,
      portalToken,
    });
    expect(r.success).toBe(true);

    const row = t.visitor_tokens[0];
    expect(row.status).toBe('used');
    expect(row.checkedInAt).toBeGreaterThan(0);
    expect(row.admittedByShiftLabel).toBe('Shift #14 · gatehouse.chancery-gardens.8k2m');
    expect(row.admittedByShiftId).toBe('shift_14');
    expect(row.checkedInBy).toBe('Shift #14 · gatehouse.chancery-gardens.8k2m');
  });

  it('mint rate limits ride the RESIDENT identity (5/hour, 20/day)', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    const args = (over: Partial<Row>) => ({
      firmId: 'firm-1', propertyId: ESTATE_A, unitId: 'unit_1', residentId: 'users_1',
      visitorName: 'Tunde Visitor', visitorPhone: '+2348020000009',
      visitDate: new Date(NOW).toISOString().split('T')[0], expiryWindowHours: 6,
      deliveryMethod: 'client_share' as const,
      sessionToken: 'sess-resident-1111',
      ...over,
    });
    // Seed a sessions row so resolveCaller authenticates the resident.
    t.sessions = [{ _id: 'sess_x', tokenHash: hashSessionToken('sess-resident-1111'), userId: 'users_1', userEmail: 'ada@res.ng', expiresAt: NOW + DAY, revokedAt: null }];
    t.users[0].tokenIdentifier = 'ada@res.ng';

    // 5 within the hour are fine…
    for (let i = 0; i < 5; i++) {
      const r = await h(generateVisitorToken)(ctx, args({ visitorPhone: '+23480200000' + (10 + i) }));
      expect(r.tokenCode).toBeTruthy();
    }
    // …the 6th in the same hour is blocked.
    await expect(h(generateVisitorToken)(ctx, args({ visitorPhone: '+2348020999999' })))
      .rejects.toThrow(/several visitor passes in the last hour/i);
  });
});

// ═══ 8. Non-enumeration (CSO OTP + self-service) ══════════════════════════

describe('sentry portal — non-enumerating self-service', () => {
  it('requestCsoOtp: identical response for known and unknown contacts; only known ones get a code', async () => {
    const t = baseTables();
    t.sentry_estate_settings = [
      { _id: 'set_1', firmId: 'firm-1', propertyId: ESTATE_B, estateName: 'Chancery Gardens',
        csoName: 'Wale', csoEmail: 'cso@estate.example', csoPhone: '+2348031234567',
        rotationSchedule: 'manual', createdAt: NOW, updatedAt: NOW },
    ];
    const { ctx } = makeCtx(t);

    // UNKNOWN contact: same shape, nothing dispatched, nothing stored.
    const unknown: any = await h(requestCsoOtp)(ctx, { contact: 'nobody@example.com' });
    expect(unknown.dispatched).toBe(true);
    expect(unknown.message).toMatch(/registered Chief Security Officer/);
    expect(ctx.scheduler.runAfter).not.toHaveBeenCalled();
    expect(t.sentry_estate_settings[0].csoOtpHash).toBeUndefined();

    // KNOWN contact: a code is hashed + stored + the email leg scheduled.
    const known: any = await h(requestCsoOtp)(ctx, { contact: 'cso@estate.example' });
    expect(known.dispatched).toBe(true);
    expect(known.message).toBe(unknown.message); // identical — no enumeration
    expect(t.sentry_estate_settings[0].csoOtpHash).toBeTruthy();
    expect(t.sentry_estate_settings[0].csoOtpIssuedAt).toBeGreaterThan(0);
    expect(ctx.scheduler.runAfter).toHaveBeenCalled();

    // Phone form reaches the same CSO (normalised match).
    const viaPhone: any = await h(requestCsoOtp)(ctx, { contact: '08031234567' });
    expect(viaPhone.dispatched).toBe(true);
  });

  it('requestCurrentShiftCredentials: non-enumerating; known CSO gets a FRESH quick link', async () => {
    const t = baseTables();
    t.sentry_estate_settings = [
      { _id: 'set_1', firmId: 'firm-1', propertyId: ESTATE_B, estateName: 'Chancery Gardens',
        csoEmail: 'cso@estate.example', rotationSchedule: 'manual', createdAt: NOW, updatedAt: NOW },
    ];
    t.sentry_shifts = [activeShift({ quickLoginTokenHash: 'oldhash', quickLoginExpiresAt: NOW + DAY })];
    const { ctx } = makeCtx(t);

    const unknown: any = await h(requestCurrentShiftCredentials)(ctx, { contact: 'nobody@example.com', origin: 'https://x.example' });
    expect(unknown.dispatched).toBe(true);
    expect(ctx.scheduler.runAfter).not.toHaveBeenCalled();
    expect(t.sentry_shifts[0].quickLoginTokenHash).toBe('oldhash'); // untouched

    const known: any = await h(requestCurrentShiftCredentials)(ctx, { contact: 'cso@estate.example', origin: 'https://x.example' });
    expect(known.dispatched).toBe(true);
    expect(known.message).toBe(unknown.message);
    // The previous link died instantly; a fresh hash is stamped.
    expect(t.sentry_shifts[0].quickLoginTokenHash).toBeTruthy();
    expect(t.sentry_shifts[0].quickLoginTokenHash).not.toBe('oldhash');
    expect(t.sentry_shifts[0].quickLoginExpiresAt).toBeGreaterThan(NOW);
    expect(ctx.scheduler.runAfter).toHaveBeenCalled();
  });
});

// ═══ 9-10. Cron sweep + least-privilege log reads ══════════════════════════

describe('sentry portal — cron sweep + session-gated reads', () => {
  it('sweepDueRotations schedules rotations for due estates only', async () => {
    const t = baseTables();
    t.sentry_estate_settings = [
      { _id: 'set_due', firmId: 'firm-1', propertyId: ESTATE_B, estateName: 'Chancery Gardens', rotationSchedule: '12h', nextRotationAt: NOW - 5 * 60 * 1000, createdAt: NOW, updatedAt: NOW },
      { _id: 'set_later', firmId: 'firm-1', propertyId: ESTATE_A, estateName: 'Palm Grove', rotationSchedule: 'weekly', nextRotationAt: NOW + 6 * DAY, createdAt: NOW, updatedAt: NOW },
      { _id: 'set_manual', firmId: 'firm-1', propertyId: 'prop_3', estateName: 'Manual', rotationSchedule: 'manual', nextRotationAt: null, createdAt: NOW, updatedAt: NOW },
    ];
    const { ctx } = makeCtx(t);
    const r: any = await h(sweepDueRotations)(ctx, {});
    expect(r.due).toBe(1);
    expect(r.scheduled).toBe(1);
    expect(ctx.scheduler.runAfter).toHaveBeenCalledTimes(1);
  });

  it('getEstateGateLogs is session-gated and carries the shift tag', async () => {
    const t = baseTables();
    t.sentry_shifts = [activeShift()];
    const { ctx } = makeCtx(t);

    // No session → nothing.
    expect(await h(getEstateGateLogs)(ctx, { portalToken: 'garbage' })).toBeNull();

    // Valid session → rows with the shift tag.
    const minted = await h(mintPortalSession)(ctx, {
      kind: 'cso', firmId: 'firm-1', propertyId: ESTATE_B, csoEmail: 'cso@estate.example',
    });
    t.visitor_tokens = [{
      _id: 'vt_9', firmId: 'firm-1', propertyId: ESTATE_B, propertyName: 'Chancery Gardens',
      visitorName: 'Tunde Visitor', visitType: 'business', status: 'used',
      checkedInAt: NOW - 30 * 60 * 1000, checkedInBy: 'Shift #14 · gatehouse.chancery-gardens.8k2m',
      checkedOutAt: null, admittedByShiftLabel: 'Shift #14 · gatehouse.chancery-gardens.8k2m',
      unitName: 'B14', residentName: 'Ada Resident', expiresAt: NOW + 60 * 60 * 1000,
      createdAt: NOW - 60 * 60 * 1000,
    }];
    const logs: any = await h(getEstateGateLogs)(ctx, { portalToken: minted.token });
    expect(Array.isArray(logs)).toBe(true);
    expect(logs[0].visitorName).toBe('Tunde Visitor');
    expect(logs[0].visitType).toBe('business');
    expect(logs[0].admittedByShiftLabel).toBe('Shift #14 · gatehouse.chancery-gardens.8k2m');
  });
});

// ═══ Source-contract pins (awkward to drive through fixtures) ═════════════

describe('sentry portal — source contracts', () => {
  it('the gate endpoints accept portal sessions (wired, not just declared)', () => {
    const vm = read('convex/visitorManagement.ts');
    expect(vm).toContain('portalToken: v.optional(v.string())');
    expect(vm).toContain('resolvePortalSession');
    // Cross-estate + invalid-attempt recording present.
    expect(vm).toContain('cross_estate_portal_session');
    expect(vm).toContain('sentry_verify_invalid');
    // Shift tagging on the check-in patch.
    expect(vm).toContain('admittedByShiftLabel: shiftLabel ?? undefined');
  });

  it('the /sentry route is public + linked from Atrium ONLY (isolation)', () => {
    const app = read('src/components/App.tsx');
    expect(app).toContain("location.pathname === '/sentry'");
    expect(app).toContain("'/gatehouse', '/sentry', '/apply'");
    const atrium = read('src/sites/atrium/AtriumShell.tsx');
    expect(atrium).toContain('href="/sentry"');
    // WP3/F-002 (2026-12-25): the footer link uses the APPROVED standalone
    // identity — the legacy 'SentryPass Portal' label is retired on the
    // standalone portal's entry points (the Atrium ADD-ON surfaces inside
    // SecurityAccessView keep the established SentryPass substance name).
    expect(atrium).toContain('Sentry Portal (sign-in)');
    expect(atrium).not.toContain('SentryPass Portal');
    // Vega + the hub must NOT link it.
    const vega = read('src/sites/vega/VegaShell.tsx');
    expect(vega).not.toContain('/sentry');
    const seo = read('src/utils/seo.ts');
    expect(seo).toContain("path: '/sentry'");
    expect(seo).toContain("title: 'PracticePro Sentry — Sign In'");
    expect(seo).not.toContain('SentryPass Portal | Atrium');
  });

  it('sentry modules never import Atrium financial/legal surfaces (module boundary)', () => {
    for (const f of ['convex/sentryPortal.ts', 'convex/sentryPortalCore.ts']) {
      const src = read(f);
      expect(src).not.toMatch(/from "\.\/(billing|invoices|dunning|matters|courtOrders|fees)/);
    }
  });
});

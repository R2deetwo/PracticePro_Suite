/**
 * sentryPhase5Privacy.test.ts — SENTRY STANDALONE PRODUCTISATION PHASE 5
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Phase 5 (audit §14-PH5, S-DEC-7) — SUBJECT-LEVEL ERASURE + EXPORT.
 *
 * The NDPA-aware contract this file pins (convex/sentryPrivacy.ts):
 *   1. EXPORT — an organisation administrator can produce every record the
 *      organisation holds about a named visitor: the passes with their gate
 *      stamps, the arrival requests raised at the gate, and the fact of any
 *      earlier erasure.
 *   2. REQUEST — the ledger stores a SHA-256 HASH of the normalised contact,
 *      never the name or number, so the audit trail cannot reconstruct a person.
 *   3. APPLY — personal data is removed (name, phone, pass reference, code,
 *      notes, WhatsApp error echo), the passes are revoked so a deleted
 *      subject can never be verified at a gate again, and the audit metadata
 *      that echoes the number is redacted.
 *   4. FACTS SURVIVE — the estate, unit, issuance and check-in/out timestamps
 *      and the status are retained: a security log that cannot show a visit
 *      happened is not a security log.
 *   5. THE HASH GUARDS THE TARGET — a contact that does not hash to the
 *      request changes nothing (a mistyped number cannot erase the wrong
 *      person), and an applied request is idempotent.
 *   6. REFUSAL — a lawful retention hold is recorded with its reason, and
 *      nothing is scrubbed.
 *   7. AUTHORITY — admins only, firm-bound; another organisation's request
 *      cannot be applied.
 */
import { describe, it, expect } from 'vitest';
import {
  exportSentrySubjectData,
  requestSentrySubjectErasure,
  applySentrySubjectErasure,
  refuseSentrySubjectErasure,
  listSentryErasureRequests,
  sentrySubjectKey,
  SENTRY_ERASED,
} from '../../convex/sentryPrivacy';
import { hashSessionToken } from '../../convex/sessions';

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
    return q;
  };
  const chainFor = (rows: Row[]) => ({
    first: async () => rows[0] ?? null,
    unique: async () => rows[0] ?? null,
    collect: async () => rows,
    take: async (n: number) => rows.slice(0, n),
    order: () => chainFor(rows),
    filter: (fn: any) => chainFor(rows.filter((r) => fn(qFor(r)) !== false)),
  });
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
      order: () => chainFor(tables[table] ?? []),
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
const h = (fn: any) => (fn as any)._handler ?? fn;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const FIRM = 'firm_privacy_1';
const ADMIN_EMAIL = 'adaeze@estate.ng';
const ADMIN_TOKEN = 'sess-privacy-admin-1';
const STAFF_TOKEN = 'sess-privacy-staff-1';
const PHONE = '08020000009';
const OTHER_FIRM = 'firm_other_2';
const SESSION = { userEmail: ADMIN_EMAIL, sessionToken: ADMIN_TOKEN };

function pass(overrides: Row = {}): Row {
  return {
    _id: 'vt_1', firmId: FIRM, propertyId: 'prop_1', propertyName: 'Palm Grove',
    unitId: 'unit_1', unitName: 'B14', residentId: 'user_res', residentName: 'Ada Resident',
    visitorName: 'Tunde Visitor', visitorPhone: PHONE,
    tokenCode: '482917', passRef: 'A7K2M9P4Q6R8',
    status: 'used', visitDate: '2026-12-20', createdAt: NOW - 3 * DAY,
    expiresAt: NOW + DAY, expiryWindowHours: 6,
    checkedInAt: NOW - 2 * DAY, checkedOutAt: NOW - 2 * DAY + 60 * 60 * 1000,
    updatedAt: NOW - 2 * DAY,
    ...overrides,
  };
}

function tables(extra: Partial<Record<string, Row[]>> = {}): Record<string, Row[]> {
  return {
    firms: [{
      _id: FIRM, id: FIRM, name: 'Palm Grove', email: ADMIN_EMAIL, product: 'sentry',
      subscriptionPlan: 'Core', vmsEnabled: true,
      subscriptionAddons: { vms: { status: 'trial', trialStartsAt: NOW - DAY, trialEndsAt: NOW + 25 * DAY } },
    }],
    users: [
      { _id: 'u_admin', id: 'u_admin', name: 'Adaeze Okafor', email: ADMIN_EMAIL, role: 'Admin', firmId: FIRM, tokenIdentifier: ADMIN_EMAIL },
      { _id: 'u_staff', id: 'u_staff', name: 'Bola Staff', email: 'bola@estate.ng', role: 'Security', firmId: FIRM, tokenIdentifier: 'bola@estate.ng' },
    ],
    sessions: [
      { _id: 'sess_admin', tokenHash: hashSessionToken(ADMIN_TOKEN), userId: 'u_admin', expiresAt: NOW + DAY, revokedAt: null },
      { _id: 'sess_staff', tokenHash: hashSessionToken(STAFF_TOKEN), userId: 'u_staff', expiresAt: NOW + DAY, revokedAt: null },
    ],
    suspendedUsers: [],
    properties: [{ _id: 'prop_1', id: 'prop_1', firmId: FIRM, name: 'Palm Grove', status: 'active', category: 'Estate' }],
    sentry_estate_settings: [{ _id: 'sett_1', firmId: FIRM, propertyId: 'prop_1', estateName: 'Palm Grove', walkInPolicy: 'disabled' }],
    gatehouse_accounts: [],
    tenancies: [],
    contacts: [],
    visitor_tokens: [
      pass(),
      // the same person, another pass (a second visit)
      pass({ _id: 'vt_2', visitorPhone: '+2348020000009', status: 'active', checkedInAt: undefined, checkedOutAt: undefined }),
      // a DIFFERENT person — must never be touched
      pass({ _id: 'vt_3', visitorName: 'Someone Else', visitorPhone: '08030000003', tokenCode: '111222', passRef: 'ZZZZZZZZZZZZ' }),
    ],
    sentry_arrival_requests: [
      { _id: 'ar_1', firmId: FIRM, propertyId: 'prop_1', residentId: 'user_res', visitorName: 'Tunde Visitor', visitorPhone: PHONE, status: 'approved', requestedBy: 'Gate 1', requestedAt: NOW - 2 * DAY, createdAt: NOW - 2 * DAY, updatedAt: NOW - 2 * DAY },
      { _id: 'ar_2', firmId: OTHER_FIRM, propertyId: 'prop_x', residentId: 'user_x', visitorName: 'Tunde Visitor', visitorPhone: PHONE, status: 'approved', requestedBy: 'Gate 1', requestedAt: NOW - 2 * DAY, createdAt: NOW - 2 * DAY, updatedAt: NOW - 2 * DAY },
    ],
    audit_logs: [
      { _id: 'al_1', firmId: FIRM, actorName: 'Gatehouse', resource: 'sentry_check_in', metadata: { visitorName: 'Tunde Visitor', phone: PHONE, status: 'checked in' }, timestamp: NOW - 2 * DAY },
      { _id: 'al_2', firmId: FIRM, actorName: 'System', resource: 'sentry_retention_purge', metadata: { purged: 12 }, timestamp: NOW - DAY },
    ],
    rateLimits: [],
    securityEvents: [],
    notifications: [],
    analytics_events: [],
    error_events: [],
    portal_settings: [{ _id: 'ps_1', firmId: FIRM }],
    sentry_erasure_requests: [],
    gatehouse_sessions: [],
    subscriptionAddons: [],
    subscriptionRequests: [],
    invoices: [],
    paystackEvents: [],
    ...extra,
  };
}

describe('Phase 5 (NDPA) — export', () => {
  it('produces every record for the subject, scoped to the organisation', async () => {
    const { ctx } = makeCtx(tables());
    const out: any = await h(exportSentrySubjectData)(ctx, { firmId: FIRM, contact: PHONE, ...SESSION });
    expect(out.counts.passes).toBe(2);           // the two passes for this person
    expect(out.counts.arrivalRequests).toBe(1);  // only THIS firm's request
    expect(out.arrivalRequests[0].id).toBe('ar_1');
    expect(out.passes.map((p: any) => p.visitorName).every((n: string) => n === 'Tunde Visitor')).toBe(true);
    expect(out.exportedAt).toBeTruthy();
  });

  it('refuses a non-admin and another organisation', async () => {
    const { ctx } = makeCtx(tables());
    await expect(h(exportSentrySubjectData)(ctx, {
      firmId: FIRM, contact: PHONE, userEmail: 'bola@estate.ng', sessionToken: STAFF_TOKEN,
    })).rejects.toThrow(/Only organisation administrators/);
    await expect(h(exportSentrySubjectData)(ctx, {
      firmId: OTHER_FIRM, contact: PHONE, ...SESSION,
    })).rejects.toThrow(/firm mismatch/);
  });
});

describe('Phase 5 (NDPA) — request → apply', () => {
  it('the request ledger stores a HASH, never the contact', async () => {
    const { ctx, tables: t } = makeCtx(tables());
    const r: any = await h(requestSentrySubjectErasure)(ctx, { firmId: FIRM, contact: PHONE, ...SESSION });
    expect(r.status).toBe('requested');
    expect(r.subjectKey).toMatch(/^[0-9a-f]{64}$/);
    expect(r.subjectKey).toBe(sentrySubjectKey(PHONE));
    // Nothing in the ledger row carries the number.
    const row = t.sentry_erasure_requests[0]!;
    expect(JSON.stringify(row)).not.toContain(PHONE);
    expect(JSON.stringify(row)).not.toContain('Tunde');
  });

  it('apply scrubs the person, keeps the facts, revokes the passes, and is idempotent', async () => {
    const { ctx, tables: t } = makeCtx(tables());
    const req: any = await h(requestSentrySubjectErasure)(ctx, { firmId: FIRM, contact: PHONE, ...SESSION });

    const applied: any = await h(applySentrySubjectErasure)(ctx, {
      firmId: FIRM, requestId: req.id, contact: PHONE, ...SESSION,
    });
    expect(applied.success).toBe(true);
    expect(applied.recordsScrubbed).toBe(3); // 2 passes + 1 arrival request

    // Personal data gone; facts kept.
    const vt1 = t.visitor_tokens.find((x) => x._id === 'vt_1')!;
    expect(vt1.visitorName).toBe(SENTRY_ERASED);
    expect(vt1.visitorPhone).toBe(SENTRY_ERASED);
    expect(vt1.tokenCode).toBe('ERASED');
    expect(vt1.status).toBe('revoked');
    expect(vt1.revokedReason).toBe('subject_erasure');
    expect(vt1.subjectErasedAt).toBeTruthy();
    expect(vt1.unitName).toBe('B14');
    expect(vt1.checkedInAt).toBe(NOW - 2 * DAY);
    expect(vt1.propertyName).toBe('Palm Grove');
    expect(vt1.passRef).toBeUndefined();

    // The second pass for the same person went too.
    const vt2 = t.visitor_tokens.find((x) => x._id === 'vt_2')!;
    expect(vt2.visitorName).toBe(SENTRY_ERASED);

    // A DIFFERENT person is untouched.
    const vt3 = t.visitor_tokens.find((x) => x._id === 'vt_3')!;
    expect(vt3.visitorName).toBe('Someone Else');
    expect(vt3.visitorPhone).toBe('08030000003');
    expect(vt3.status).toBe('used');

    // The arrival request lost the person, kept the fact.
    const ar1 = t.sentry_arrival_requests.find((x) => x._id === 'ar_1')!;
    expect(ar1.visitorName).toBe(SENTRY_ERASED);
    expect(ar1.visitorPhone).toBeUndefined();
    expect(ar1.status).toBe('approved');
    expect(ar1.subjectErasedAt).toBeTruthy();
    // The other organisation's arrival request is untouched.
    expect(t.sentry_arrival_requests.find((x) => x._id === 'ar_2')!.visitorName).toBe('Tunde Visitor');

    // The audit row that echoed the number was redacted; the unrelated one kept.
    const al1 = t.audit_logs.find((x) => x._id === 'al_1')!;
    expect(al1.metadata.phone).toBe(SENTRY_ERASED);
    expect(t.audit_logs.find((x) => x._id === 'al_2')!.metadata.purged).toBe(12);

    // The ledger row is applied with the count.
    const row = t.sentry_erasure_requests[0]!;
    expect(row.status).toBe('applied');
    expect(row.recordsScrubbed).toBe(3);
    expect(JSON.stringify(row)).not.toContain(PHONE);

    // Idempotent: a second apply changes nothing more.
    const again: any = await h(applySentrySubjectErasure)(ctx, {
      firmId: FIRM, requestId: req.id, contact: PHONE, ...SESSION,
    });
    expect(again.alreadyApplied).toBe(true);
    expect(again.recordsScrubbed).toBe(3);
  });

  it('a contact that does not hash to the request erases NOTHING (the wrong-person guard)', async () => {
    const { ctx, tables: t } = makeCtx(tables());
    const req: any = await h(requestSentrySubjectErasure)(ctx, { firmId: FIRM, contact: PHONE, ...SESSION });
    await expect(h(applySentrySubjectErasure)(ctx, {
      firmId: FIRM, requestId: req.id, contact: '08030000003', ...SESSION, // Someone Else's number
    })).rejects.toThrow(/does not match the erasure request/);
    expect(t.visitor_tokens.find((x) => x._id === 'vt_1')!.visitorName).toBe('Tunde Visitor');
    expect(t.visitor_tokens.find((x) => x._id === 'vt_3')!.visitorName).toBe('Someone Else');
  });

  it('a refusal records a lawful hold and scrubs nothing', async () => {
    const { ctx, tables: t } = makeCtx(tables());
    const req: any = await h(requestSentrySubjectErasure)(ctx, { firmId: FIRM, contact: PHONE, ...SESSION });
    const r: any = await h(refuseSentrySubjectErasure)(ctx, {
      firmId: FIRM, requestId: req.id, reason: 'Open incident investigation — hold until it closes.', ...SESSION,
    });
    expect(r.status).toBe('refused');
    expect(t.visitor_tokens.find((x) => x._id === 'vt_1')!.visitorName).toBe('Tunde Visitor');
    expect(t.sentry_erasure_requests[0]!.retentionBasis).toMatch(/incident investigation/);
    // An applied refusal cannot be applied afterwards.
    await expect(h(applySentrySubjectErasure)(ctx, {
      firmId: FIRM, requestId: req.id, contact: PHONE, ...SESSION,
    })).rejects.toThrow(/refused with a retention hold/);
  });

  it('authority: non-admins and other organisations cannot apply a request', async () => {
    const { ctx } = makeCtx(tables());
    const req: any = await h(requestSentrySubjectErasure)(ctx, { firmId: FIRM, contact: PHONE, ...SESSION });
    await expect(h(applySentrySubjectErasure)(ctx, {
      firmId: FIRM, requestId: req.id, contact: PHONE, userEmail: 'bola@estate.ng', sessionToken: STAFF_TOKEN,
    })).rejects.toThrow(/Only organisation administrators/);
    await expect(h(applySentrySubjectErasure)(ctx, {
      firmId: OTHER_FIRM, requestId: req.id, contact: PHONE, ...SESSION,
    })).rejects.toThrow(/firm mismatch/);
  });

  it('the ledger lists requests with no personal data', async () => {
    const { ctx } = makeCtx(tables());
    await h(requestSentrySubjectErasure)(ctx, { firmId: FIRM, contact: PHONE, ...SESSION });
    const list: any[] = await h(listSentryErasureRequests)(ctx, { firmId: FIRM, ...SESSION });
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(PHONE);
    expect(JSON.stringify(list)).not.toContain('Tunde');
    expect(list[0].subjectKey).toHaveLength(12); // a truncated hash reference only
  });
});

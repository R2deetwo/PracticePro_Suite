/**
 * sentryIncidents.test.ts — SENTRY INCIDENT MANAGEMENT (decoupling round
 * 2026-12-24, owner brief Phase 5F)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Function-level journey tests against the REAL Convex handlers
 * (fixture-backed ctx, `_handler(ctx, args)` — the sentryPhase2VisitorFlow
 * harness verbatim). The acceptance is the brief's Phase 9 item 13 plus the
 * security contract around it:
 *
 *   • an estate admin logs an incident; it starts OPEN with a history entry;
 *   • the full workflow: investigate → escalate → resolve (note REQUIRED) →
 *     reopen — each transition audit-logged (row history + audit_logs);
 *   • ONLY Admins transition/assign — a non-admin firm user is refused
 *     server-side (Phase 8: never rely on hidden buttons);
 *   • resolution without a note is refused; the note lands on the record;
 *   • assignment validates the assignee is a user of the SAME organisation;
 *   • cross-estate/cross-firm is denied on create, list, transition;
 *   • the Sentry entitlement gate holds (no capability flag → refused);
 *   • a gate operator (station session) can report an incident for their
 *     estate — the walk-in authorisation proof, reused;
 *   • the gate awareness feed is scoped to the operator's own estate.
 */
import { describe, it, expect, vi } from 'vitest';

import {
  createIncident,
  listIncidentsForFirm,
  listIncidentsForGate,
  updateIncidentStatus,
  assignIncident,
} from '../../convex/sentryIncidents';
import { hashSessionToken } from '../../convex/sessions';
import { sha256Hex } from '../../convex/sha256';

type Row = Record<string, any>;

// ─── Harness (the sentryPhase2VisitorFlow.test.ts makeCtx, verbatim) ──────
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

// ─── Fixture data ───────────────────────────────────────────────────────────
const NOW = Date.now();

function firmSessions(tables: Record<string, Row[]>, emails: string[]) {
  let n = 0;
  tables.sessions = emails.map((email) => {
    const user = tables.users.find((u) => u.email === email)!;
    return {
      _id: `session-${++n}`,
      userId: String(user._id),
      tokenHash: hashSessionToken(`tok-${email}`),
      createdAt: NOW,
      expiresAt: NOW + 86400_000,
    };
  });
}

const BASE: Record<string, Row[]> = {
  users: [
    { _id: 'user-admin-1', email: 'admin@estate.test', name: 'Ada Admin', role: 'Admin', firmId: 'firm-1' },
    { _id: 'user-staff-1', email: 'staff@estate.test', name: 'Sam Staff', role: 'staff', firmId: 'firm-1' },
    { _id: 'user-admin-2', email: 'admin@other.test', name: 'Ola Other', role: 'Admin', firmId: 'firm-2' },
  ],
  firms: [
    // firm-1: an Atrium estate organisation holding Sentry (the capability
    // flag). firm-2: an Atrium organisation WITHOUT the flag — the
    // entitlement gate must refuse it.
    { _id: 'firm-1', id: 'firm-1', name: 'Gregory Estate', product: 'atrium', vmsEnabled: true,
      subscriptionAddons: { vms: { status: 'active' } } },
    { _id: 'firm-2', id: 'firm-2', name: 'Other Estate', product: 'atrium' },
  ],
  properties: [
    { _id: 'prop-1', firmId: 'firm-1', name: 'Gregory Estate Phase 1' },
    { _id: 'prop-2', firmId: 'firm-2', name: 'Not Your Estate' },
  ],
  visitor_tokens: [
    { _id: 'token-1', propertyId: 'prop-1', tokenCode: '482913' },
    { _id: 'token-2', propertyId: 'prop-2', tokenCode: '111111' },
  ],
  audit_logs: [],
  sentry_incidents: [],
  suspendedUsers: [],
  securityEvents: [],
  rateLimits: [],
  // Gatehouse: one ACTIVE station at prop-1 with a live session
  // (token 'station-tok-1', sha256-hashed the same way the resolver does).
  gatehouse_accounts: [
    { _id: 'station-1', propertyId: 'prop-1', stationName: 'Main Gate', status: 'active' },
  ],
  gatehouse_sessions: [
    {
      _id: 'gsess-1',
      accountId: 'station-1',
      propertyId: 'prop-1',
      tokenHash: sha256Hex('station-tok-1'),
      createdAt: NOW,
      lastSeenAt: NOW,
      expiresAt: NOW + 3600_000,
    },
  ],
  sentry_shifts: [],
  sentry_portal_sessions: [],
};

const adminArgs = { userEmail: 'admin@estate.test', sessionToken: 'tok-admin@estate.test' };
const staffArgs = { userEmail: 'staff@estate.test', sessionToken: 'tok-staff@estate.test' };
const otherArgs = { userEmail: 'admin@other.test', sessionToken: 'tok-admin@other.test' };

describe('sentry incidents — creation', () => {
  it('an estate admin logs an incident; it starts OPEN with a created history entry', async () => {
    const tables = structuredClone(BASE);
    firmSessions(tables, ['admin@estate.test']);
    const { ctx } = makeCtx(tables);

    const r = await h(createIncident)(ctx, {
      propertyId: 'prop-1',
      category: 'suspicious_activity',
      severity: 'medium',
      title: 'Unknown man probing the rear gate',
      description: 'A visitor without a pass tried three rear-gate codes at dusk and left on foot towards the service road.',
      visitorCode: '482913',
      ...adminArgs,
    });
    expect(r.status).toBe('open');

    const rows = tables.sentry_incidents;
    expect(rows).toHaveLength(1);
    expect(rows[0].firmId).toBe('firm-1');
    expect(rows[0].status).toBe('open');
    expect(rows[0].reportedByName).toBe('Ada Admin');
    expect(rows[0].history).toHaveLength(1);
    expect(rows[0].history[0].action).toBe('created');
    // Firm-level audit row written.
    expect(tables.audit_logs).toHaveLength(1);
    expect(tables.audit_logs[0].resource).toBe('sentry_incident');
    expect(tables.audit_logs[0].action).toBe('create');
  });

  it('a signed-in gate operator (station session) reports for their own estate', async () => {
    const tables = structuredClone(BASE);
    const { ctx } = makeCtx(tables);
    const r = await h(createIncident)(ctx, {
      propertyId: 'prop-1',
      category: 'disturbance',
      severity: 'low',
      title: 'Noise complaint at Block B',
      description: 'Loud generator noise reported by B14 resident at 22:40; operator warned the contractor.',
      stationToken: 'station-tok-1',
    });
    expect(r.status).toBe('open');
    expect(tables.sentry_incidents[0].reportedBySession).toBe('station:station-1');
    expect(tables.sentry_incidents[0].reportedByUserId).toBeUndefined();
  });

  it('refuses an anonymous author, a cross-firm estate, and an unknown estate', async () => {
    const tables = structuredClone(BASE);
    firmSessions(tables, ['admin@estate.test']);
    const { ctx } = makeCtx(tables);

    // No session at all.
    await expect(h(createIncident)(ctx, {
      propertyId: 'prop-1', category: 'other', severity: 'low',
      title: 'No author', description: 'nobody is reporting this',
    })).rejects.toThrow(/session|Unauthenticated/i);

    // Estate of ANOTHER firm: firm mismatch for the firm-session author.
    await expect(h(createIncident)(ctx, {
      propertyId: 'prop-2', category: 'other', severity: 'low',
      title: 'Not my estate', description: 'cross-firm reporting attempt',
      ...adminArgs,
    })).rejects.toThrow(/different organisation/i);

    // Unknown property.
    await expect(h(createIncident)(ctx, {
      propertyId: 'prop-x', category: 'other', severity: 'low',
      title: 'Ghost estate', description: 'property does not exist',
      ...adminArgs,
    })).rejects.toThrow(/Estate not found/);
  });

  it('refuses an organisation that does not hold Sentry (capability gate)', async () => {
    const tables = structuredClone(BASE);
    firmSessions(tables, ['admin@other.test']);
    const { ctx } = makeCtx(tables);
    await expect(h(createIncident)(ctx, {
      propertyId: 'prop-2', category: 'other', severity: 'low',
      title: 'No Sentry here', description: 'firm-2 holds no Sentry capability',
      ...otherArgs,
    })).rejects.toThrow(/VMS_NOT_ENABLED/i);
  });

  it('validates title/description/category and the pass-linkage estate', async () => {
    const tables = structuredClone(BASE);
    firmSessions(tables, ['admin@estate.test']);
    const { ctx } = makeCtx(tables);

    await expect(h(createIncident)(ctx, {
      propertyId: 'prop-1', category: 'suspicious_activity', severity: 'low',
      title: 'ab', description: 'too short a title',
      ...adminArgs,
    })).rejects.toThrow(/title/i);

    await expect(h(createIncident)(ctx, {
      propertyId: 'prop-1', category: 'not_a_category', severity: 'low',
      title: 'Valid title here', description: 'valid description here',
      ...adminArgs,
    })).rejects.toThrow(/category/i);

    // Pass of ANOTHER estate may not be linked.
    await expect(h(createIncident)(ctx, {
      propertyId: 'prop-1', category: 'pass_issue', severity: 'low',
      title: 'Wrong estate pass', description: 'linking prop-2 pass into prop-1',
      visitorTokenId: 'token-2',
      ...adminArgs,
    })).rejects.toThrow(/different estate/i);
  });
});

describe('sentry incidents — the workflow', () => {
  async function seeded(tables: Record<string, Row[]>) {
    firmSessions(tables, ['admin@estate.test', 'staff@estate.test', 'admin@other.test']);
    const { ctx } = makeCtx(tables);
    const r = await h(createIncident)(ctx, {
      propertyId: 'prop-1', category: 'pass_issue', severity: 'medium',
      title: 'Visitor pass reported cloned', description: 'A second person presented the same six-digit code at the gate.',
      ...adminArgs,
    });
    return { ctx, incidentId: String(r.incidentId) };
  }

  it('investigate → escalate → resolve(note) → reopen, each step audited', async () => {
    const tables = structuredClone(BASE);
    const { ctx, incidentId } = await seeded(tables);

    await h(updateIncidentStatus)(ctx, { incidentId, action: 'investigate', ...adminArgs });
    expect(tables.sentry_incidents[0].status).toBe('investigating');
    expect(tables.sentry_incidents[0].assignedToName).toBe('Ada Admin');

    await h(updateIncidentStatus)(ctx, { incidentId, action: 'escalate', note: 'Escalated to the estate chairman.', ...adminArgs });
    expect(tables.sentry_incidents[0].status).toBe('escalated');
    expect(tables.sentry_incidents[0].escalatedAt).toBeTruthy();

    await h(updateIncidentStatus)(ctx, { incidentId, action: 'resolve', note: 'Pass rotated, gate log reviewed, no further entry.', ...adminArgs });
    expect(tables.sentry_incidents[0].status).toBe('resolved');
    expect(tables.sentry_incidents[0].resolutionNote).toContain('rotated');

    await h(updateIncidentStatus)(ctx, { incidentId, action: 'reopen', ...adminArgs });
    expect(tables.sentry_incidents[0].status).toBe('open');

    const hist = tables.sentry_incidents[0].history.map((x: any) => x.action);
    expect(hist).toEqual(['created', 'investigating', 'escalated', 'resolved', 'reopened']);
    const auditActions = tables.audit_logs.map((a: any) => a.action);
    expect(auditActions).toContain('update');
    expect(tables.audit_logs.length).toBeGreaterThanOrEqual(5);
  });

  it('resolution WITHOUT a note is refused; a too-short note is refused', async () => {
    const tables = structuredClone(BASE);
    const { ctx, incidentId } = await seeded(tables);
    await expect(h(updateIncidentStatus)(ctx, { incidentId, action: 'resolve', ...adminArgs }))
      .rejects.toThrow(/resolution note is required/i);
    await expect(h(updateIncidentStatus)(ctx, { incidentId, action: 'resolve', note: 'ok', ...adminArgs }))
      .rejects.toThrow(/resolution note is required/i);
    // The record is untouched.
    expect(tables.sentry_incidents[0].status).toBe('open');
  });

  it('enforces the status machine (no double escalation, no reopen before resolve)', async () => {
    const tables = structuredClone(BASE);
    const { ctx, incidentId } = await seeded(tables);
    await h(updateIncidentStatus)(ctx, { incidentId, action: 'escalate', ...adminArgs });
    await expect(h(updateIncidentStatus)(ctx, { incidentId, action: 'escalate', ...adminArgs }))
      .rejects.toThrow(/cannot escalate/i);
    await expect(h(updateIncidentStatus)(ctx, { incidentId, action: 'reopen', ...adminArgs }))
      .rejects.toThrow(/only a resolved incident/i);
  });

  it('ONLY admins transition — a non-admin firm user is refused server-side', async () => {
    const tables = structuredClone(BASE);
    const { ctx, incidentId } = await seeded(tables);
    await expect(h(updateIncidentStatus)(ctx, { incidentId, action: 'investigate', ...staffArgs }))
      .rejects.toThrow(/Administrator privileges/i);
    expect(tables.sentry_incidents[0].status).toBe('open');
    await expect(h(updateIncidentStatus)(ctx, { incidentId, action: 'resolve', note: 'Staff tried to close it.', ...staffArgs }))
      .rejects.toThrow(/Administrator privileges/i);
    expect(tables.sentry_incidents[0].status).toBe('open');
  });

  it('an admin of ANOTHER firm cannot touch the incident (cross-estate denied)', async () => {
    const tables = structuredClone(BASE);
    const { ctx, incidentId } = await seeded(tables);
    await expect(h(updateIncidentStatus)(ctx, { incidentId, action: 'investigate', ...otherArgs }))
      .rejects.toThrow(/different organisation/i);
    expect(tables.sentry_incidents[0].status).toBe('open');
  });

  it('assignment validates the assignee belongs to the same organisation', async () => {
    const tables = structuredClone(BASE);
    const { ctx, incidentId } = await seeded(tables);

    // Own staff: allowed.
    const r = await h(assignIncident)(ctx, {
      incidentId, assignedToUserId: 'user-staff-1', ...adminArgs,
    });
    expect(r.assignedToName).toBe('Sam Staff');
    expect(tables.sentry_incidents[0].assignedToUserId).toBe('user-staff-1');

    // An outsider user is refused.
    await expect(h(assignIncident)(ctx, {
      incidentId, assignedToUserId: 'user-admin-2', ...adminArgs,
    })).rejects.toThrow(/assignee must be a user of this organisation/i);
  });
});

describe('sentry incidents — reads are scoped', () => {
  it('listIncidentsForFirm returns only the caller firm, newest first', async () => {
    const tables = structuredClone(BASE);
    firmSessions(tables, ['admin@estate.test']);
    const { ctx } = makeCtx(tables);
    await h(createIncident)(ctx, {
      propertyId: 'prop-1', category: 'disturbance', severity: 'low',
      title: 'Firm one incident', description: 'belongs to firm-1', ...adminArgs,
    });
    // A firm-2 incident via direct insert (their capability flag is absent,
    // so the API path would refuse — the row simply exists in the fixture).
    tables.sentry_incidents.push({
      _id: 'inc-f2', firmId: 'firm-2', propertyId: 'prop-2', category: 'other',
      severity: 'low', title: 'Firm two incident', description: 'x', status: 'open',
      createdAt: NOW + 5000, updatedAt: NOW + 5000,
    });

    const mine = await h(listIncidentsForFirm)(ctx, {
      userEmail: 'admin@estate.test', sessionToken: 'tok-admin@estate.test',
    });
    expect(mine).toHaveLength(1);
    expect(mine[0].title).toBe('Firm one incident');

    // Status filter contract.
    const resolvedOnly = await h(listIncidentsForFirm)(ctx, {
      userEmail: 'admin@estate.test', sessionToken: 'tok-admin@estate.test',
      status: 'resolved',
    });
    expect(resolvedOnly).toHaveLength(0);
  });

  // 2026-12-24 defect closure: the admin console sends its firmId with the
  // read (every other panel does). The validator must ACCEPT it, cross-check
  // it against the session's firm, and never let it change the scoping.
  it('listIncidentsForFirm accepts the console firmId, cross-checks it, still scopes by session', async () => {
    const tables = structuredClone(BASE);
    firmSessions(tables, ['admin@estate.test']);
    const { ctx } = makeCtx(tables);
    await h(createIncident)(ctx, {
      propertyId: 'prop-1', category: 'disturbance', severity: 'low',
      title: 'Console read incident', description: 'console read', ...adminArgs,
    });

    // The exact shape the Sentry admin console sends (SentryIncidentsPanel).
    const mine = await h(listIncidentsForFirm)(ctx, {
      firmId: 'firm-1', userEmail: 'admin@estate.test',
      sessionToken: 'tok-admin@estate.test', limit: 100,
    });
    expect(mine).toHaveLength(1);

    // A foreign firmId is refused even with a valid session — the session's
    // firm remains the only scoping authority.
    await expect(h(listIncidentsForFirm)(ctx, {
      firmId: 'firm-2', userEmail: 'admin@estate.test',
      sessionToken: 'tok-admin@estate.test', limit: 100,
    })).rejects.toThrow(/firm mismatch/i);
  });

  it('the gate awareness feed is scoped to the operator estate and projects minimal fields', async () => {
    const tables = structuredClone(BASE);
    firmSessions(tables, ['admin@estate.test']);
    const { ctx } = makeCtx(tables);
    await h(createIncident)(ctx, {
      propertyId: 'prop-1', category: 'disturbance', severity: 'low',
      title: 'Gate visible incident', description: 'should be readable at the gate', ...adminArgs,
    });

    const feed = await h(listIncidentsForGate)(ctx, {
      propertyId: 'prop-1', stationToken: 'station-tok-1',
    });
    expect(feed).toHaveLength(1);
    expect(feed[0].title).toBe('Gate visible incident');
    expect(Object.keys(feed[0])).not.toContain('description'); // minimal projection
    expect(Object.keys(feed[0])).not.toContain('history');

    // The prop-1 station session cannot read another estate's feed (the
    // requireGatehouseOperator proof is estate-scoped).
    await expect(h(listIncidentsForGate)(ctx, {
      propertyId: 'prop-2', stationToken: 'station-tok-1',
    })).rejects.toThrow(/GATEHOUSE_SESSION_REQUIRED/i);
  });
});

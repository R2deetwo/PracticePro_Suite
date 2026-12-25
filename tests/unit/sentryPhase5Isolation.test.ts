/**
 * sentryPhase5Isolation.test.ts — SENTRY STANDALONE PRODUCTISATION PHASE 5
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Phase 5 (audit §14-PH5) — the CROSS-TENANT ISOLATION BATTERY.
 *
 * The rule (brief: "tenant isolation > UI > performance"): an authenticated
 * administrator of organisation A must never read or write organisation B's
 * estate settings, integration secrets, hosts or plan — whether they pass
 * B's firmId directly (the obvious attack) or their OWN firmId with B's
 * propertyId (the confused-deputy attack).
 *
 * Every case below is run against the REAL handlers with a fixture-backed
 * ctx. The attacker is a fully entitled Admin of firm A (so failures cannot
 * be blamed on entitlement), the victim is firm B.
 *
 * Covered surfaces:
 *   • estate settings writes (setSentryWalkInPolicy)
 *   • integration secrets (rotateSentrySyncSecret — the credential that opens
 *     the /sentry/sync door, so a cross-tenant write here is a tenant-takeover)
 *   • plan lifecycle (changeSentryPlan, cancelSentryPlan, getSentryPlanUsage)
 *   • estate creation (createSentryEstate — cross-firm creation was already
 *     refused; pinned here in the same battery)
 *
 * Plus a source-level contract: every Sentry public function that takes a
 * firmId/propertyId resolves the caller's firm server-side and compares it
 * BEFORE touching data (no function may trust the argument alone).
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  setSentryWalkInPolicy,
  rotateSentrySyncSecret,
} from '../../convex/sentryPortal';
import {
  changeSentryPlan,
  cancelSentryPlan,
  getSentryPlanUsage,
} from '../../convex/sentryPlanBilling';
import { createSentryEstate } from '../../convex/sentryOnboarding';
import { hashSessionToken } from '../../convex/sessions';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

type Row = Record<string, any>;

// ─── Harness (the sentryPhase3Billing.test.ts makeCtx, verbatim) ──────────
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
const h = (fn: any) => (fn as any)._handler ?? fn;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();

// ─── Two organisations, one attacker ──────────────────────────────────────
const FIRM_A = 'firm_attacker';
const FIRM_B = 'firm_victim';
const ATTACKER_EMAIL = 'adaeze@attacker.ng';
const ATTACKER_TOKEN = 'sess-attacker-1';

function firmA(): Row {
  return {
    _id: FIRM_A, id: FIRM_A, name: 'Attacker Security Ltd', email: ATTACKER_EMAIL,
    product: 'sentry', subscriptionPlan: 'Core', vmsEnabled: true,
    subscriptionAddons: {
      vms: { status: 'trial', trialStartsAt: NOW - DAY, trialEndsAt: NOW + 25 * DAY },
    },
  };
}

function firmB(): Row {
  return {
    _id: FIRM_B, id: FIRM_B, name: 'Victim Estates Ltd', email: 'ops@victim.ng',
    product: 'sentry', subscriptionPlan: 'Growth', vmsEnabled: true,
    subscriptionAddons: {
      sentryPlan: { plan: 'Growth', status: 'active', startedAt: NOW - 5 * DAY, periodEndsAt: NOW + 25 * DAY },
    },
  };
}

function estateTables() {
  return {
    firms: [firmA(), firmB()],
    users: [
      { _id: 'u_attacker', id: 'u_attacker', name: 'Adaeze Attacker', email: ATTACKER_EMAIL, role: 'Admin', firmId: FIRM_A, tokenIdentifier: ATTACKER_EMAIL },
    ],
    sessions: [
      { _id: 'sess_attacker', tokenHash: hashSessionToken(ATTACKER_TOKEN), userId: 'u_attacker', expiresAt: NOW + DAY, revokedAt: null },
    ],
    suspendedUsers: [],
    properties: [
      { _id: 'prop_victim', id: 'prop_victim', firmId: FIRM_B, name: 'Victim Estate', status: 'active', category: 'Estate' },
      { _id: 'prop_attacker', id: 'prop_attacker', firmId: FIRM_A, name: 'Attacker Estate', status: 'active', category: 'Estate' },
    ],
    sentry_estate_settings: [
      { _id: 'sett_victim', firmId: FIRM_B, propertyId: 'prop_victim', estateName: 'Victim Estate', walkInPolicy: 'disabled' },
      { _id: 'sett_attacker', firmId: FIRM_A, propertyId: 'prop_attacker', estateName: 'Attacker Estate', walkInPolicy: 'disabled' },
    ],
    gatehouse_accounts: [],
    tenancies: [],
    contacts: [],
    visitor_tokens: [],
    audit_logs: [],
    rateLimits: [],
    securityEvents: [],
    notifications: [],
    analytics_events: [],
    error_events: [],
    portal_settings: [{ _id: 'ps_a', firmId: FIRM_A }, { _id: 'ps_b', firmId: FIRM_B }],
    gatehouse_sessions: [],
    subscriptionAddons: [],
    subscriptionRequests: [],
    invoices: [],
    paystackEvents: [],
  };
}

const SESSION = { userEmail: ATTACKER_EMAIL, sessionToken: ATTACKER_TOKEN };

describe('Phase 5 — cross-tenant isolation battery (firm A admin vs firm B)', () => {
  it('estate settings: B\'s firmId is refused on the firm binding', async () => {
    const { ctx } = makeCtx(estateTables());
    await expect(h(setSentryWalkInPolicy)(ctx, {
      firmId: FIRM_B, propertyId: 'prop_victim', walkInPolicy: 'allowed', ...SESSION,
    })).rejects.toThrow(/Not authorized: firm mismatch/);
  });

  it('estate settings: A\'s OWN firmId with B\'s propertyId is refused (confused deputy)', async () => {
    const { ctx, tables } = makeCtx(estateTables());
    await expect(h(setSentryWalkInPolicy)(ctx, {
      firmId: FIRM_A, propertyId: 'prop_victim', walkInPolicy: 'allowed', ...SESSION,
    })).rejects.toThrow(/Estate not found in this firm/);
    // The victim's settings were not touched.
    expect(tables.sentry_estate_settings.find((s) => s.propertyId === 'prop_victim')!.walkInPolicy).toBe('disabled');
  });

  it('integration secrets: A cannot rotate or revoke B\'s sync secret (that would open B\'s /sentry/sync door)', async () => {
    const { ctx, tables } = makeCtx(estateTables());
    await expect(h(rotateSentrySyncSecret)(ctx, {
      firmId: FIRM_B, propertyId: 'prop_victim', ...SESSION,
    })).rejects.toThrow(/Not authorized: firm mismatch/);
    await expect(h(rotateSentrySyncSecret)(ctx, {
      firmId: FIRM_A, propertyId: 'prop_victim', ...SESSION,
    })).rejects.toThrow(/Estate not found in this firm/);
    const victimSettings = tables.sentry_estate_settings.find((s) => s.propertyId === 'prop_victim')!;
    expect(victimSettings.inboundSyncSecret).toBeUndefined();
    expect(tables.audit_logs.filter((a: any) => a.firmId === FIRM_B)).toHaveLength(0);
  });

  it('plan lifecycle: A cannot read, change or cancel B\'s plan', async () => {
    const { ctx, tables } = makeCtx(estateTables());
    await expect(h(getSentryPlanUsage)(ctx, { firmId: FIRM_B, ...SESSION }))
      .rejects.toThrow(/Not authorized: firm mismatch/);
    await expect(h(changeSentryPlan)(ctx, { firmId: FIRM_B, plan: 'Starter', ...SESSION }))
      .rejects.toThrow();
    await expect(h(cancelSentryPlan)(ctx, { firmId: FIRM_B, ...SESSION }))
      .rejects.toThrow();
    // B's plan is untouched.
    expect(tables.firms.find((f) => f._id === FIRM_B)!.subscriptionAddons.sentryPlan.status).toBe('active');
  });

  it('estate creation: A cannot stand an estate up inside B (cross-firm creation refused)', async () => {
    const { ctx, tables } = makeCtx(estateTables());
    await expect(h(createSentryEstate)(ctx, {
      firmId: FIRM_B, estateName: 'Hijacked Estate', city: 'Lagos', ...SESSION,
    })).rejects.toThrow();
    expect(tables.properties.filter((p) => p.firmId === FIRM_B && p.name === 'Hijacked Estate')).toHaveLength(0);
  });

  it('the same calls SUCCEED for the attacker\'s OWN estate (the battery is not a blanket refusal)', async () => {
    const { ctx, tables } = makeCtx(estateTables());
    const r: any = await h(setSentryWalkInPolicy)(ctx, {
      firmId: FIRM_A, propertyId: 'prop_attacker', walkInPolicy: 'allowed', ...SESSION,
    });
    expect(r.success).toBe(true);
    expect(tables.sentry_estate_settings.find((s) => s.propertyId === 'prop_attacker')!.walkInPolicy).toBe('allowed');
  });
});

describe('Phase 5 — the tenancy contract scan (every Sentry public function binds the caller)', () => {
  const MODULES = [
    'convex/sentryPortal.ts',
    'convex/sentryDirectory.ts',
    'convex/sentryOnboarding.ts',
    'convex/sentryPlanBilling.ts',
    'convex/sentryRequests.ts',
  ];

  /** Public (non-internal) functions that take a firmId or propertyId argument. */
  const PUBLIC_WITH_SCOPE = /export const (\w+) = (query|mutation|action)\(\{[\s\S]*?args: \{([^}]*)\}/g;

  it('every public Sentry function carrying firmId/propertyId resolves the caller server-side and compares the firm', () => {
    for (const mod of MODULES) {
      const src = read(mod);
      const matches = [...src.matchAll(PUBLIC_WITH_SCOPE)];
      for (const m of matches) {
        const name = m[1];
        const args = m[3];
        if (!/firmId|propertyId/.test(args)) continue;
        // The handler body — from this function to the next export.
        const start = m.index! + m[0].length;
        const nextExport = src.indexOf('\nexport const ', start);
        const body = src.slice(start, nextExport === -1 ? undefined : nextExport);
        const authenticates =
          /requireFirmUser|requirePlanAdminContext|resolvePlanSessionUser|resolvePortalSession|assertSyncSecretAuthority|assertDirectoryContext|requirePlanAdminContext/.test(body);
        // The binding: either the caller's firm vs the requested firm/property's
        // firm, or the portal session's property vs the requested property.
        const binds =
          /user\.firmId !== args\.firmId/.test(body) ||
          /property\.firmId\) !== String\((args|user)\.firmId\)/.test(body) ||
          /String\(property\.firmId\) !== String\(args\.firmId\)/.test(body) ||
          /String\(session\.propertyId\) !== String\(args\.propertyId\)/.test(body) ||
          /estate belongs to another firm|Estate not found in this firm|firm mismatch/.test(body);
        expect(
          authenticates,
          `${mod}:${name} must authenticate the session (requireFirmUser / plan admin / portal session)`,
        ).toBe(true);
        expect(
          binds || /resolvePlanSessionUser|assertSyncSecretAuthority|assertDirectoryContext|requirePlanAdminContext/.test(body),
          `${mod}:${name} must bind the caller's firm to the requested scope`,
        ).toBe(true);
      }
    }
  });

  it('no Sentry public function takes a caller-supplied firmId without a session credential', () => {
    for (const mod of MODULES) {
      const src = read(mod);
      for (const m of src.matchAll(/export const (\w+) = (query|mutation|action)\(\{[\s\S]*?args: \{([^}]*)\}/g)) {
        const name = m[1];
        const args = m[3];
        // Only the ARGUMENTS count: a handler that READS a firmId off a settings
        // row (e.g. the OTP dispatcher) takes nothing from the caller.
        if (!/firmId/.test(args)) continue;
        expect(
          /userEmail|sessionToken|portalToken/.test(args),
          `${mod}:${name} takes a firmId but no session credential`,
        ).toBe(true);
      }
    }
  });
});

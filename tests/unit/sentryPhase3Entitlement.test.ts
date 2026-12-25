/**
 * sentryPhase3Entitlement.test.ts — S-ARCH-3 ENTITLEMENT PRECEDENCE + the
 * S-ARCH-2 tier enforcement, against the REAL gate handlers
 * (fixture-backed ctx, the sentryPhase2Capacity.test.ts pattern).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * THE PRECEDENCE (founder-ruled, audit §12 S-ARCH-3):
 *     standalone plan  >  ₦7,500 add-on blob  >  trial  >  founder-permanent
 *
 * Enforced in the ONE choke point (visitorManagement.assertVmsEntitlementCore
 * — the gate every ~16 Sentry query/mutation already routes through). A
 * standalone plan holder passes REGARDLESS of its trial/superseded add-on
 * blob; plan expiry rides the SAME lazy-write machinery as the add-on arms
 * (a lapsed period is flipped 'expired' in place by the mutation gate).
 *
 * Also pinned: the tier feature flags (webhooks on Starter), the retention
 * ceiling, and the ESTATES cap following the tier — capacity follows the
 * entitlement, prospectively, never touching existing records.
 */
import { describe, it, expect } from 'vitest';

import { assertVmsEntitlement, assertVmsEntitlementReadOnly, resolveVmsEntitlementSource } from '../../convex/visitorManagement';
import { assertSentryTierFeature, sentryTierRetentionMax } from '../../convex/visitorManagement';
import { assertCreationAllowed, CAPACITY_LIMIT, collectSentryUsageCounts } from '../../convex/capacity';
import { saveSentryEstateSettings } from '../../convex/sentryPortal';
import { SENTRY_TIERS, SENTRY_PLAN_GRACE_MS } from '../../convex/sentryTiers';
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
const mk = (tables: Record<string, Row[]>) => makeCtx(tables).ctx;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const FIRM = 'firm_p3';
const ADMIN_TOKEN = 'sess-plan-admin-77';

function sentryPlanFirm(extra: Row = {}): Row {
  return {
    _id: FIRM, id: FIRM, name: 'Blue Harbour Security Ltd', email: 'ops@blueharbour.ng',
    product: 'sentry', subscriptionPlan: 'Starter', vmsEnabled: true,
    subscriptionAddons: {
      // the 30-day signup trial, EXPIRED — the plan outranks it
      vms: { status: 'trial', trialStartsAt: NOW - 40 * DAY, trialEndsAt: NOW - 10 * DAY },
      sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - 10 * DAY, periodEndsAt: NOW + 20 * DAY, paymentReference: 'SENTRYPLAN-Starter-1' },
    },
    ...extra,
  };
}
const estate = (i: number, firmId = FIRM): Row => ({ _id: `prop_${i}`, id: `prop_${i}`, firmId, name: `Estate ${i}`, address: `${i} Way`, status: 'active', category: 'Estate' });

function baseTables(extra: Partial<Record<string, Row[]>> = {}, firm: Row = sentryPlanFirm()): Record<string, Row[]> {
  return {
    firms: [firm],
    users: [
      { _id: 'users_admin', id: 'users_admin', name: 'Adaeze Okafor', email: 'adaeze@blueharbour.ng', role: 'Admin', firmId: FIRM },
    ],
    sessions: [
      { _id: 'sess_admin', tokenHash: hashSessionToken(ADMIN_TOKEN), userId: 'users_admin', expiresAt: NOW + DAY, revokedAt: null },
    ],
    suspendedUsers: [],
    properties: [],
    contacts: [],
    tenancies: [],
    visitor_tokens: [],
    audit_logs: [],
    rateLimits: [],
    securityEvents: [],
    notifications: [],
    analytics_events: [],
    portal_settings: [{ _id: 'ps_1', firmId: FIRM }],
    sentry_estate_settings: [],
    gatehouse_accounts: [],
    gatehouse_sessions: [],
    subscriptionAddons: [],
    subscriptionRequests: [],
    ...extra,
  };
}

// ═══ THE PRECEDENCE LADDER ═════════════════════════════════════════════════

describe('S-ARCH-3 — plan > add-on > trial > founder-permanent (the real gate)', () => {
  it('a plan holder passes the gate even with an EXPIRED trial blob (plan outranks trial)', async () => {
    const { ctx } = makeCtx(baseTables());
    // signup trial expired 10 days ago; plan active — no VMS_TRIAL_EXPIRED
    await expect(assertVmsEntitlement(ctx, FIRM)).resolves.toBeUndefined();
  });

  it('a plan holder passes with a SUPERSEDED add-on blob (plan outranks the add-on)', async () => {
    const firm = sentryPlanFirm({
      subscriptionAddons: {
        vms: { status: 'superseded', supersededAt: NOW - 10 * DAY, supersededBy: 'sentry_plan:Starter' },
        sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - 10 * DAY, periodEndsAt: NOW + 20 * DAY },
      },
    });
    const { ctx } = makeCtx(baseTables({}, firm));
    // no VMS_ADDON_REQUIRED — the PLAN arm returned first
    await expect(assertVmsEntitlement(ctx, FIRM)).resolves.toBeUndefined();
  });

  it('a plan holder inside the dunning grace window (lapsed period, not yet expired) stays entitled', async () => {
    const firm = sentryPlanFirm({
      subscriptionAddons: { sentryPlan: { plan: 'Growth', status: 'active', startedAt: NOW - 40 * DAY, periodEndsAt: NOW - DAY } },
    });
    const { ctx } = makeCtx(baseTables({}, firm));
    await expect(assertVmsEntitlement(ctx, FIRM)).resolves.toBeUndefined();
    expect(resolveVmsEntitlementSource(firm)).toBe('plan');
  });

  it('a plan LAPSED beyond the grace window is lazily expired + refused with VMS_SUBSCRIPTION_EXPIRED', async () => {
    const firm = sentryPlanFirm({
      subscriptionAddons: {
        vms: { status: 'superseded', supersededAt: NOW - 40 * DAY },
        sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - 60 * DAY, periodEndsAt: NOW - SENTRY_PLAN_GRACE_MS - DAY },
      },
    });
    const t = baseTables({}, firm);
    const { ctx } = makeCtx(t);
    await expect(assertVmsEntitlement(ctx, FIRM)).rejects.toThrow(/VMS_SUBSCRIPTION_EXPIRED/);
    // the lazy write flipped the blob (mutation gate)
    expect(t.firms[0].subscriptionAddons.sentryPlan.status).toBe('expired');
    // and the entitlement is GONE: the superseded add-on cannot rescue it
    await expect(assertVmsEntitlementReadOnly(ctx, FIRM)).rejects.toThrow(/VMS_ADDON_REQUIRED/);
  });

  it('the QUERY gate refuses a lapsed plan WITHOUT writing (queries cannot patch)', async () => {
    const firm = sentryPlanFirm({
      subscriptionAddons: { sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - 60 * DAY, periodEndsAt: NOW - SENTRY_PLAN_GRACE_MS - DAY } },
    });
    const t = baseTables({}, firm);
    const { ctx } = makeCtx(t);
    await expect(assertVmsEntitlementReadOnly(ctx, FIRM)).rejects.toThrow(/VMS_SUBSCRIPTION_EXPIRED/);
    expect(t.firms[0].subscriptionAddons.sentryPlan.status).toBe('active'); // untouched
  });

  it('a cancelled (cancel-at-period-end) plan stays entitled until its period lapses', async () => {
    const firm = sentryPlanFirm({
      subscriptionAddons: { sentryPlan: { plan: 'Starter', status: 'cancelled', startedAt: NOW - 10 * DAY, periodEndsAt: NOW + 20 * DAY, cancelledAt: NOW } },
    });
    const { ctx } = makeCtx(baseTables({}, firm));
    await expect(assertVmsEntitlement(ctx, FIRM)).resolves.toBeUndefined();
  });

  it('the subscription fallback: product-sentry subscriptionPlan resolves WITHOUT a blob (admin machinery path)', async () => {
    const firm = { _id: FIRM, id: FIRM, product: 'sentry', subscriptionPlan: 'Growth', vmsEnabled: true, subscriptionAddons: {} };
    const { ctx } = makeCtx(baseTables({}, firm));
    await expect(assertVmsEntitlement(ctx, FIRM)).resolves.toBeUndefined();
  });

  it('CROSS-PRODUCT GUARD: an Atrium firm on the Atrium Growth plan is NOT a plan holder', async () => {
    const firm = { _id: 'firm_a9', id: 'firm_a9', product: 'atrium', subscriptionPlan: 'Growth', vmsEnabled: true, subscriptionAddons: {} };
    const { ctx } = makeCtx(baseTables({}, firm));
    // no plan arm, no add-on → the owner-rule add-on gate (unchanged)
    await expect(assertVmsEntitlementReadOnly(ctx, 'firm_a9')).rejects.toThrow(/VMS_ADDON_REQUIRED/);
  });

  it('the pure resolver mirrors the ladder exactly (plan > addon > trial > founder)', () => {
    const planFirm = sentryPlanFirm();
    expect(resolveVmsEntitlementSource(planFirm)).toBe('plan');
    // an active PAID add-on with a period → 'addon'
    expect(resolveVmsEntitlementSource({
      product: 'atrium', vmsEnabled: true,
      subscriptionAddons: { vms: { status: 'active', periodEndsAt: NOW + 10 * DAY } },
    })).toBe('addon');
    // an in-window trial → 'trial'
    expect(resolveVmsEntitlementSource({
      product: 'atrium', vmsEnabled: true,
      subscriptionAddons: { vms: { status: 'trial', trialEndsAt: NOW + 10 * DAY } },
    })).toBe('trial');
    // a paid add-on WITHOUT a periodEndsAt = the founder-permanent class
    expect(resolveVmsEntitlementSource({
      product: 'atrium', vmsEnabled: true,
      subscriptionAddons: { vms: { status: 'active' } },
    })).toBe('founder');
    // the platform founder's own firm with nothing else (2026-12-23: the
    // founder identity is the owner's real operational inbox)
    expect(resolveVmsEntitlementSource({
      product: 'atrium', vmsEnabled: false, email: 'practiceprosystems@gmail.com', subscriptionAddons: {},
    })).toBe('founder');
    // nothing at all
    expect(resolveVmsEntitlementSource({ product: 'atrium', vmsEnabled: true, subscriptionAddons: {} })).toBe('none');
    expect(resolveVmsEntitlementSource(null)).toBe('none');
    // PRECEDENCE: plan beats an ACTIVE add-on blob on the same firm
    expect(resolveVmsEntitlementSource({
      product: 'sentry', vmsEnabled: true,
      subscriptionAddons: {
        vms: { status: 'active', periodEndsAt: NOW + 10 * DAY },
        sentryPlan: { plan: 'Pro', status: 'active', startedAt: NOW - DAY, periodEndsAt: NOW + 29 * DAY },
      },
    })).toBe('plan');
  });
});

// ═══ S-ARCH-2 — the tier dimensions enforce ════════════════════════════════

describe('S-ARCH-2 enforcement — tier feature flags, retention ceiling, capacity follows the tier', () => {
  it('webhooks flag: a Starter plan holder cannot CONFIGURE an outbound webhook (prospective)', async () => {
    const { ctx, tables } = makeCtx(baseTables({
      properties: [estate(1)],
    }));
    await expect(h(saveSentryEstateSettings)(ctx, {
      firmId: FIRM, propertyId: 'prop_1', outboundWebhookUrl: 'https://pms.example.com/hook',
      userEmail: 'adaeze@blueharbour.ng', sessionToken: ADMIN_TOKEN,
    })).rejects.toThrow(/SENTRY_TIER_LIMIT.*webhook/i);
    expect(tables.sentry_estate_settings.length).toBe(0); // nothing written
    // Growth carries the integration — the same save succeeds
    const growthFirm = sentryPlanFirm({
      subscriptionPlan: 'Growth',
      subscriptionAddons: { sentryPlan: { plan: 'Growth', status: 'active', startedAt: NOW - DAY, periodEndsAt: NOW + 29 * DAY } },
    });
    const g = makeCtx(baseTables({ properties: [estate(1)] }, growthFirm));
    const ok: any = await h(saveSentryEstateSettings)(g.ctx, {
      firmId: FIRM, propertyId: 'prop_1', outboundWebhookUrl: 'https://pms.example.com/hook',
      userEmail: 'adaeze@blueharbour.ng', sessionToken: ADMIN_TOKEN,
    });
    expect(ok.success).toBe(true);
  });

  it('retention ceiling: a Starter plan holder cannot save a 90-day window (the tier caps at 30)', async () => {
    const { ctx, tables } = makeCtx(baseTables({ properties: [estate(1)] }));
    await expect(h(saveSentryEstateSettings)(ctx, {
      firmId: FIRM, propertyId: 'prop_1', logRetentionDays: 90,
      userEmail: 'adaeze@blueharbour.ng', sessionToken: ADMIN_TOKEN,
    })).rejects.toThrow(/SENTRY_TIER_LIMIT.*30 days/);
    expect(tables.sentry_estate_settings.length).toBe(0);
    // within the tier ceiling — the same save succeeds
    const ok: any = await h(saveSentryEstateSettings)(ctx, {
      firmId: FIRM, propertyId: 'prop_1', logRetentionDays: 30,
      userEmail: 'adaeze@blueharbour.ng', sessionToken: ADMIN_TOKEN,
    });
    expect(ok.success).toBe(true);
    expect(tables.sentry_estate_settings[0].logRetentionDays).toBe(30);
  });

  it('firms WITHOUT a live plan keep the exact pre-plan behaviour (no tier refusal)', async () => {
    const atrium = { _id: FIRM, id: FIRM, product: 'atrium', subscriptionPlan: 'Core', vmsEnabled: true, subscriptionAddons: { vms: { status: 'active' } } };
    const { ctx } = makeCtx(baseTables({ properties: [estate(1)] }, atrium));
    // a non-plan firm: the 30–180 platform clamp applies unchanged
    const ok: any = await h(saveSentryEstateSettings)(ctx, {
      firmId: FIRM, propertyId: 'prop_1', outboundWebhookUrl: 'https://pms.example.com/hook', logRetentionDays: 180,
      userEmail: 'adaeze@blueharbour.ng', sessionToken: ADMIN_TOKEN,
    });
    expect(ok.success).toBe(true);
  });

  it('sentryTierRetentionMax resolves the tier ceiling (null for non-plan firms)', async () => {
    const { ctx } = makeCtx(baseTables());
    expect(await sentryTierRetentionMax(ctx, FIRM)).toBe(SENTRY_TIERS.starter.dimensions.retentionDays);
    const atriumCtx = makeCtx(baseTables({}, { _id: FIRM, id: FIRM, product: 'atrium', subscriptionPlan: 'Core', subscriptionAddons: { vms: { status: 'active' } } })).ctx;
    expect(await sentryTierRetentionMax(atriumCtx, FIRM)).toBeNull();
  });

  it('the ESTATES creation cap follows the TIER (Starter: 1 facility), prospectively', async () => {
    const { ctx } = makeCtx(baseTables({ properties: [estate(1)] }));
    await expect(assertCreationAllowed(ctx, FIRM, 'properties', { category: 'Estate' }))
      .rejects.toThrow(new RegExp(`${CAPACITY_LIMIT}\\[ESTATES\\]`));
    await expect(assertCreationAllowed(ctx, FIRM, 'properties', { category: 'Estate' }))
      .rejects.toThrow(/1 of its 1 facilities/);
    // the Pro tier: 10 estates — the same firm shape on Pro passes
    const proFirm = sentryPlanFirm({
      subscriptionPlan: 'Pro',
      subscriptionAddons: { sentryPlan: { plan: 'Pro', status: 'active', startedAt: NOW - DAY, periodEndsAt: NOW + 29 * DAY } },
    });
    const proCtx = makeCtx(baseTables({ properties: [estate(1), estate(2)] }, proFirm)).ctx;
    await expect(assertCreationAllowed(proCtx, FIRM, 'properties', { category: 'Estate' })).resolves.toBeUndefined();
  });

  it('a CONVERTED Atrium workspace (product atrium + plan blob) routes to the Sentry branch', async () => {
    const converted = {
      _id: FIRM, id: FIRM, product: 'atrium', subscriptionPlan: 'Core', vmsEnabled: true,
      subscriptionAddons: { sentryPlan: { plan: 'Growth', status: 'active', startedAt: NOW - DAY, periodEndsAt: NOW + 29 * DAY } },
    };
    const { ctx } = makeCtx(baseTables({ properties: [estate(1), estate(2), estate(3)] }, converted));
    // Growth carries 3 estates — the 4th is refused by the TIER, prospectively
    await expect(assertCreationAllowed(ctx, FIRM, 'properties', { category: 'Estate' }))
      .rejects.toThrow(new RegExp(`${CAPACITY_LIMIT}\\[ESTATES\\]`));
  });

  it('collectSentryUsageCounts returns the same counters the gate enforces', async () => {
    const station = (i: number) => ({ _id: `ga_${i}`, firmId: FIRM, propertyId: 'prop_1', status: 'active', pinHash: 'x' });
    const roster = (i: number) => ({ _id: `ten_${i}`, firmId: FIRM, propertyId: 'prop_1', status: 'active', source: 'sentry_onboarding' });
    const { ctx } = makeCtx(baseTables({
      properties: [estate(1), estate(2)],
      gatehouse_accounts: [station(1), station(2), { ...station(3), status: 'revoked' }],
      tenancies: [roster(1), roster(2), { ...roster(3), status: 'ended' }],
      users: [{ _id: 'u1', firmId: FIRM, role: 'Admin' }, { _id: 'u2', firmId: FIRM, role: 'Tenant' }],
    }));
    const usage = await collectSentryUsageCounts(ctx, FIRM);
    expect(usage).toEqual({ estates: 2, gates: 2, staffAccounts: 1, units: 2 });
  });
});

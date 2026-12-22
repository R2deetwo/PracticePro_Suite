/**
 * sentryPhase3Billing.test.ts — S-ARCH-6 PAYMENT INTEGRITY + the plan
 * LIFECYCLE + USAGE VISIBILITY, against the REAL handlers
 * (fixture-backed ctx, the sentryPhase2Capacity.test.ts pattern).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * THE BYPASS RULE (brief §14-PH3 acceptance: "direct-API bypass attempts
 * fail"): a user must NOT obtain paid functionality by calling a backend
 * function directly. Pinned here with forged/absent payment state:
 *   • settleSentryPlanPayment with a low paidAmount → refused (amount-vs-plan
 *     validated INSIDE the settlement, never trusted from the caller);
 *   • activateFirmSubscription with an invented plan / an underpriced Sentry
 *     tier → refused (plan allow-list + catalogue amount floor);
 *   • completePaystackPayment with an underpaid webhook → no activation;
 *   • purchaseAddonWithPayment / insertPaidAddonActivation /
 *     settleAddonPaymentWebhook / startVmsAddonTrial on a plan holder →
 *     refused both directions (never double-charged, never double-held);
 *   • activateSentryPlanAsFounder without a founder session → refused.
 *
 * Lifecycle pinned end-to-end: purchase → upgrade/downgrade (prospective,
 * flags, never deletes) → cancel-at-period-end → renewal → lazy expiry.
 */
import { describe, it, expect, vi } from 'vitest';

import {
  settleSentryPlanPayment,
  settleSentryPlanPaymentWebhook,
  purchaseSentryPlanWithPayment,
  resolveSessionForSentryPlanPurchase,
  resolveSentryPurchaseState,
  resolveSentryPlanGuardForSession,
  changeSentryPlan,
  cancelSentryPlan,
  getSentryPlanUsage,
  applySentryPlanFirmWrite,
} from '../../convex/sentryPlanBilling';
import { insertPaidAddonActivation, purchaseAddonWithPayment, settleAddonPaymentWebhook, startVmsAddonTrial, activateFirmSubscription, activateSentryPlanAsFounder, resolveSessionForAddonPurchase } from '../../convex/myFunctions';
import { completePaystackPayment } from '../../convex/payments';
import { assertVmsEntitlement } from '../../convex/visitorManagement';
import { SENTRY_TIERS, sentryPlanStateOf, SENTRY_PLAN_GRACE_MS } from '../../convex/sentryTiers';
import { hashSessionToken } from '../../convex/sessions';

type Row = Record<string, any>;

function makeCtx(tables: Record<string, Row[]>, wire: { runQuery?: any; runAction?: any; runMutation?: any } = {}) {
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
    runQuery: wire.runQuery ?? (async () => null),
    runAction: wire.runAction ?? (async () => null),
    runMutation: wire.runMutation ?? (async () => null),
    scheduler: { runAfter: () => null },
    auth: { getUserIdentity: async () => null },
  };
  return { ctx, tables };
}
const h = (fn: any) => (fn as any)._handler ?? fn;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const FIRM = 'firm_b1';
const ADMIN_EMAIL = 'adaeze@blueharbour.ng';
const ADMIN_TOKEN = 'sess-plan-admin-88';
const FOUNDER_TOKEN = 'sess-founder-99';

function planFirm(extra: Row = {}): Row {
  return {
    _id: FIRM, id: FIRM, name: 'Blue Harbour Security Ltd', email: 'ops@blueharbour.ng',
    product: 'sentry', subscriptionPlan: 'Core', vmsEnabled: true, subscriptionAddons: {},
    ...extra,
  };
}

function baseTables(extra: Partial<Record<string, Row[]>> = {}, firm: Row = planFirm()): Record<string, Row[]> {
  return {
    firms: [firm],
    users: [
      { _id: 'users_admin', id: 'users_admin', name: 'Adaeze Okafor', email: ADMIN_EMAIL, role: 'Admin', firmId: FIRM, tokenIdentifier: ADMIN_EMAIL },
      { _id: 'users_staff', id: 'users_staff', name: 'Bola Staff', email: 'bola@blueharbour.ng', role: 'Security', firmId: FIRM, tokenIdentifier: 'bola@blueharbour.ng' },
      // 2026-12-23: the fixture founder identity IS the owner's real operational inbox.
      { _id: 'users_founder', id: 'users_founder', name: 'The Founder', email: 'practiceprosystems@gmail.com', role: 'Founder', firmId: null, tokenIdentifier: 'practiceprosystems@gmail.com' },
    ],
    sessions: [
      { _id: 'sess_admin', tokenHash: hashSessionToken(ADMIN_TOKEN), userId: 'users_admin', expiresAt: NOW + DAY, revokedAt: null },
      { _id: 'sess_founder', tokenHash: hashSessionToken(FOUNDER_TOKEN), userId: 'users_founder', expiresAt: NOW + DAY, revokedAt: null },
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
    error_events: [],
    portal_settings: [{ _id: 'ps_1', firmId: FIRM }],
    sentry_estate_settings: [],
    gatehouse_accounts: [],
    gatehouse_sessions: [],
    subscriptionAddons: [],
    subscriptionRequests: [],
    invoices: [],
    paystackEvents: [],
    ...extra,
  };
}

/** Wire the action ctx: the two runQuery hops + the Paystack verify mock +
 *  the real settlement mutation. */
function wirePlanActionCtx(tables: Record<string, Row[]>, verify: { status: string; amount: number } | null) {
  const { ctx } = makeCtx(tables);
  let queryCalls = 0;
  ctx.runQuery = async (_ref: any, args: any) => {
    queryCalls++;
    if (queryCalls === 1) return h(resolveSessionForSentryPlanPurchase)(ctx, args);
    return h(resolveSentryPurchaseState)(ctx, args);
  };
  ctx.runAction = vi.fn(async () => verify ?? { status: 'failed', amount: 0 });
  ctx.runMutation = async (_ref: any, args: any) => h(settleSentryPlanPayment)(ctx, args);
  return { ctx, tables };
}

/** Wire the ADD-ON action ctx: session resolver (+ plan guard for vms) +
 *  the Paystack verify mock + the real insertPaidAddonActivation. */
function wireAddonActionCtx(tables: Record<string, Row[]>, verify: { status: string; amount: number } | null) {
  const { ctx } = makeCtx(tables);
  ctx.runQuery = async (_ref: any, args: any) => {
    // 1st call: the session resolver; 2nd (vms only): the plan guard.
    if (!ctx.__sessionResolved) {
      ctx.__sessionResolved = true;
      return h(resolveSessionForAddonPurchase)(ctx, args);
    }
    return h(resolveSentryPlanGuardForSession)(ctx, args);
  };
  ctx.runAction = vi.fn(async () => verify ?? { status: 'failed', amount: 0 });
  ctx.runMutation = async (_ref: any, args: any) => h(insertPaidAddonActivation)(ctx, args);
  return { ctx, tables };
}

const settleArgs = (over: Partial<Row> = {}) => ({
  firmId: FIRM,
  userId: 'users_admin',
  plan: 'Starter',
  paidAmount: SENTRY_TIERS.starter.priceNgn as number,
  paymentReference: 'SENTRYPLAN-Starter-1766000000000',
  reviewedBy: 'paystack:verified',
  channel: 'card',
  ...over,
});

// ═══ THE SETTLEMENT CORE (S-ARCH-6) ════════════════════════════════════════

describe('S-ARCH-6 — settleSentryPlanPayment: amount-vs-plan + guards + idempotency', () => {
  it('a verified, catalogue-priced payment activates the plan (blob + subscriptionPlan + dunning reset)', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    const r: any = await h(settleSentryPlanPayment)(ctx, settleArgs());
    expect(r.success).toBe(true);
    expect(r.plan).toBe('Starter');
    expect(r.periodEndsAt).toBeGreaterThan(NOW + 29 * DAY);
    const firm = t.firms[0];
    const blob = firm.subscriptionAddons.sentryPlan;
    expect(blob.plan).toBe('Starter');
    expect(blob.status).toBe('active');
    expect(blob.paymentReference).toBe('SENTRYPLAN-Starter-1766000000000');
    expect(firm.subscriptionPlan).toBe('Starter');
    expect(firm.billingInterval).toBe('monthly');
    expect(new Date(firm.nextBillingDate).getTime()).toBe(r.periodEndsAt);
    expect(firm.dunningStage).toBeNull();
    expect(firm.vmsEnabled).toBe(true);
    // the money trail + the admin notice landed
    expect(t.analytics_events.some((e: any) => e.event === 'SENTRY_PLAN_ACTIVATED')).toBe(true);
    expect(t.notifications.length).toBeGreaterThan(0);
  });

  it('BYPASS: a direct settlement call with a FORGED (low) paidAmount is refused — the amount is re-validated against the catalogue', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    await expect(h(settleSentryPlanPayment)(ctx, settleArgs({ paidAmount: 100 })))
      .rejects.toThrow(/SENTRY_PLAN_PAYMENT_MISMATCH/);
    // nothing was granted
    expect(t.firms[0].subscriptionAddons.sentryPlan).toBeUndefined();
    expect(t.firms[0].subscriptionPlan).toBe('Core');
    expect(t.analytics_events.some((e: any) => e.event === 'SENTRY_PLAN_PAYMENT_REFUSED')).toBe(true);
  });

  it('BYPASS: an unknown plan name and the custom Enterprise tier are refused at settlement', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    await expect(h(settleSentryPlanPayment)(ctx, settleArgs({ plan: 'Ultra' })))
      .rejects.toThrow(/SENTRY_PLAN_UNKNOWN_PLAN/);
    await expect(h(settleSentryPlanPayment)(ctx, settleArgs({ plan: 'Enterprise', paidAmount: 500000 })))
      .rejects.toThrow(/SENTRY_PLAN_PLAN_NOT_PURCHASABLE/);
    expect(t.firms[0].subscriptionPlan).toBe('Core');
  });

  it('BYPASS: no repurchase while active — outside the renewal window the settlement refuses', async () => {
    const firm = planFirm({
      subscriptionPlan: 'Starter',
      subscriptionAddons: { sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - 5 * DAY, periodEndsAt: NOW + 25 * DAY } },
    });
    const t = baseTables({}, firm);
    const { ctx } = makeCtx(t);
    await expect(h(settleSentryPlanPayment)(ctx, settleArgs({ paymentReference: 'SENTRYPLAN-Starter-2' })))
      .rejects.toThrow(/SENTRY_PLAN_ALREADY_ACTIVE/);
    // the original period and reference are untouched
    expect(t.firms[0].subscriptionAddons.sentryPlan.paymentReference).toBeUndefined();
    expect(t.firms[0].subscriptionAddons.sentryPlan.periodEndsAt).toBe(NOW + 25 * DAY);
  });

  it('RENEWAL: a same-tier purchase inside the 7-day window extends from the current period end', async () => {
    const inWindow = NOW + 3 * DAY;
    const firm = planFirm({
      subscriptionPlan: 'Starter',
      subscriptionAddons: { sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - 27 * DAY, periodEndsAt: inWindow } },
    });
    const t = baseTables({}, firm);
    const { ctx } = makeCtx(t);
    const r: any = await h(settleSentryPlanPayment)(ctx, settleArgs({ paymentReference: 'SENTRYPLAN-Starter-3' }));
    expect(r.periodEndsAt).toBe(inWindow + 30 * DAY); // extended, not from now
    expect(t.firms[0].subscriptionAddons.sentryPlan.renewedAt).toBeGreaterThan(0);
    expect(t.analytics_events.some((e: any) => e.event === 'SENTRY_PLAN_RENEWED')).toBe(true);
  });

  it('REACTIVATION: a lapsed plan re-purchases from now; a DOWNGRADE at purchase is refused (use the free change control), an UPGRADE is a PAID change', async () => {
    const lapsedFirm = planFirm({
      subscriptionPlan: 'Starter',
      subscriptionAddons: { sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - 60 * DAY, periodEndsAt: NOW - SENTRY_PLAN_GRACE_MS - DAY } },
    });
    const t = baseTables({}, lapsedFirm);
    const { ctx } = makeCtx(t);
    const r: any = await h(settleSentryPlanPayment)(ctx, settleArgs({ paymentReference: 'SENTRYPLAN-Starter-4' }));
    expect(r.periodEndsAt).toBeGreaterThan(NOW + 29 * DAY);
    expect(t.firms[0].subscriptionAddons.sentryPlan.status).toBe('active');

    // PHASE 5 FINANCIAL INTEGRITY: a LOWER tier must never come through the
    // payment door — downgrades are free, so there is nothing to collect.
    const activePro = planFirm({
      subscriptionPlan: 'Pro',
      subscriptionAddons: { sentryPlan: { plan: 'Pro', status: 'active', startedAt: NOW - 5 * DAY, periodEndsAt: NOW + 25 * DAY } },
    });
    const tDown = baseTables({}, activePro);
    const { ctx: ctxDown } = makeCtx(tDown);
    await expect(h(settleSentryPlanPayment)(ctxDown, settleArgs({ plan: 'Starter', paidAmount: SENTRY_TIERS.starter.priceNgn as number, paymentReference: 'SENTRYPLAN-Starter-6' })))
      .rejects.toThrow(/SENTRY_PLAN_TIER_CHANGE_AT_PURCHASE/);
    expect(tDown.firms[0].subscriptionPlan).toBe('Pro');

    // A HIGHER tier IS a paid change: the verified charge must cover the
    // higher catalogue price, and the write records the tier change.
    const activeGrowth = planFirm({
      subscriptionPlan: 'Growth',
      subscriptionAddons: { sentryPlan: { plan: 'Growth', status: 'active', startedAt: NOW - 5 * DAY, periodEndsAt: NOW + 25 * DAY } },
    });
    const tUp = baseTables({}, activeGrowth);
    const { ctx: ctxUp } = makeCtx(tUp);
    const before = tUp.firms[0].subscriptionAddons.sentryPlan.periodEndsAt;
    const up: any = await h(settleSentryPlanPayment)(ctxUp, settleArgs({ plan: 'Pro', paidAmount: SENTRY_TIERS.pro.priceNgn as number, paymentReference: 'SENTRYPLAN-Pro-5' }));
    expect(up.success).toBe(true);
    expect(tUp.firms[0].subscriptionPlan).toBe('Pro');
    expect(tUp.firms[0].subscriptionAddons.sentryPlan.previousPlan).toBe('Growth');
    expect(tUp.firms[0].subscriptionAddons.sentryPlan.periodEndsAt).toBe(before + 30 * DAY); // paid time kept
    expect(tUp.analytics_events.some((e: any) => e.event === 'SENTRY_PLAN_UPGRADED')).toBe(true);
  });

  it('IDEMPOTENT: the same payment reference settles exactly once (webhook + client race)', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    const first: any = await h(settleSentryPlanPayment)(ctx, settleArgs());
    expect(first.alreadyActive).toBeFalsy();
    const second: any = await h(settleSentryPlanPayment)(ctx, settleArgs());
    expect(second.alreadyActive).toBe(true);
    expect(t.firms[0].subscriptionAddons.sentryPlan.periodEndsAt).toBe(first.periodEndsAt);
  });

  it('TRIAL → PLAN CONVERSION (defined): buying a plan during the trial supersedes the trial blob — no reset, no double charge', async () => {
    const trialing = planFirm({
      subscriptionAddons: { vms: { status: 'trial', trialStartsAt: NOW - 5 * DAY, trialEndsAt: NOW + 25 * DAY } },
    });
    const t = baseTables({}, trialing);
    const { ctx } = makeCtx(t);
    const r: any = await h(settleSentryPlanPayment)(ctx, settleArgs());
    expect(r.success).toBe(true);
    const vms = t.firms[0].subscriptionAddons.vms;
    expect(vms.status).toBe('superseded');                     // preserved, never deleted
    expect(vms.supersededBy).toBe('sentry_plan:Starter');
    expect(vms.trialEndsAt).toBe(NOW + 25 * DAY);              // history intact
    expect(t.firms[0].subscriptionAddons.sentryPlan.status).toBe('active');
    // the gate passes through the PLAN arm
    await expect(assertVmsEntitlement(ctx, FIRM)).resolves.toBeUndefined();
  });

  it('ADD-ON → PLAN MIGRATION (audit §13.4): an active ₦7,500 blob is superseded, entitlement continuity preserved', async () => {
    const addonHolder = planFirm({
      subscriptionAddons: { vms: { status: 'active', activatedAt: NOW - 40 * DAY, periodEndsAt: NOW + 10 * DAY, paymentReference: 'ADDON-vms-1' } },
    });
    const t = baseTables({}, addonHolder);
    const { ctx } = makeCtx(t);
    const r: any = await h(settleSentryPlanPayment)(ctx, settleArgs());
    expect(r.success).toBe(true);
    const vms = t.firms[0].subscriptionAddons.vms;
    expect(vms.status).toBe('superseded');
    expect(vms.paymentReference).toBe('ADDON-vms-1');          // historical record untouched
    expect(t.firms[0].subscriptionAddons.sentryPlan.status).toBe('active');
    await expect(assertVmsEntitlement(ctx, FIRM)).resolves.toBeUndefined();
  });
});

// ═══ THE WEBHOOK SETTLEMENT (self-healing) ═════════════════════════════════

describe('S-ARCH-6 — settleSentryPlanPaymentWebhook: the SENTRYPLAN-* reference path', () => {
  it('resolves the buyer from the customer email and settles with the same validations', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    const r: any = await h(settleSentryPlanPaymentWebhook)(ctx, {
      reference: 'SENTRYPLAN-Growth-1766000000001',
      amount: SENTRY_TIERS.growth.priceNgn as number,
      paidAt: new Date(NOW).toISOString(),
      channel: 'card',
      customerEmail: ADMIN_EMAIL,
    });
    expect(r.settled).toBe(true);
    expect(r.plan).toBe('Growth');
    expect(t.firms[0].subscriptionPlan).toBe('Growth');
  });

  it('an underpaid webhook is refused; a bad reference and an unresolvable buyer never settle', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    const under: any = await h(settleSentryPlanPaymentWebhook)(ctx, {
      reference: 'SENTRYPLAN-Starter-1766000000002',
      amount: 500,
      customerEmail: ADMIN_EMAIL,
    });
    expect(under.settled).toBe(false);
    expect(under.reason).toBe('payment_mismatch');
    expect(t.firms[0].subscriptionPlan).toBe('Core');

    const bad: any = await h(settleSentryPlanPaymentWebhook)(ctx, {
      reference: 'SENTRYPLAN-Ultra-1766000000003',
      amount: 19500,
      customerEmail: ADMIN_EMAIL,
    });
    expect(bad.settled).toBe(false);
    expect(bad.reason).toBe('bad_reference');

    const noBuyer: any = await h(settleSentryPlanPaymentWebhook)(ctx, {
      reference: 'SENTRYPLAN-Starter-1766000000004',
      amount: 19500,
      customerEmail: 'ghost@nowhere.ng',
    });
    expect(noBuyer.settled).toBe(false);
    expect(noBuyer.reason).toBe('unresolvable_buyer');
  });
});

// ═══ THE SELF-SERVE PURCHASE ACTION ════════════════════════════════════════

describe('S-ARCH-6 — purchaseSentryPlanWithPayment: session gate + verification + guards', () => {
  it('the happy path: admin session → Paystack verified at the catalogue price → plan active', async () => {
    const t = baseTables();
    const { ctx } = wirePlanActionCtx(t, { status: 'success', amount: SENTRY_TIERS.starter.priceNgn as number });
    const r: any = await h(purchaseSentryPlanWithPayment)(ctx, {
      plan: 'Starter', paymentReference: 'SENTRYPLAN-Starter-1766000000005', sessionToken: ADMIN_TOKEN,
    });
    expect(r.success).toBe(true);
    expect(r.plan).toBe('Starter');
    expect(t.firms[0].subscriptionAddons.sentryPlan.status).toBe('active');
  });

  it('BYPASS: a non-admin session cannot purchase; an unknown plan is refused before charging', async () => {
    const staffToken = 'sess-staff-11';
    const t = baseTables({
      sessions: [
        { _id: 's1', tokenHash: hashSessionToken(ADMIN_TOKEN), userId: 'users_admin', expiresAt: NOW + DAY, revokedAt: null },
        { _id: 's2', tokenHash: hashSessionToken(staffToken), userId: 'users_staff', expiresAt: NOW + DAY, revokedAt: null },
      ],
    });
    const { ctx } = wirePlanActionCtx(t, { status: 'success', amount: 19500 });
    await expect(h(purchaseSentryPlanWithPayment)(ctx, {
      plan: 'Starter', paymentReference: 'SENTRYPLAN-Starter-6', sessionToken: staffToken,
    })).rejects.toThrow(/Only organisation administrators/);
    await expect(h(purchaseSentryPlanWithPayment)(ctx, {
      plan: 'Ultra', paymentReference: 'SENTRYPLAN-Ultra-7', sessionToken: ADMIN_TOKEN,
    })).rejects.toThrow(/Unknown Sentry plan/);
    // the Paystack verification was never reached for either
    expect((ctx.runAction as any).mock.calls.length).toBe(0);
    expect(t.firms[0].subscriptionPlan).toBe('Core');
  });

  it('BYPASS: an unverified / failed Paystack reference and an underpaid verified charge activate nothing', async () => {
    const t = baseTables();
    const { ctx } = wirePlanActionCtx(t, { status: 'failed', amount: 0 });
    await expect(h(purchaseSentryPlanWithPayment)(ctx, {
      plan: 'Starter', paymentReference: 'SENTRYPLAN-Starter-8', sessionToken: ADMIN_TOKEN,
    })).rejects.toThrow(/Payment could not be verified/);
    expect(t.firms[0].subscriptionPlan).toBe('Core');

    const t2 = baseTables();
    const { ctx: ctx2 } = wirePlanActionCtx(t2, { status: 'success', amount: 1950 });
    await expect(h(purchaseSentryPlanWithPayment)(ctx2, {
      plan: 'Starter', paymentReference: 'SENTRYPLAN-Starter-9', sessionToken: ADMIN_TOKEN,
    })).rejects.toThrow(/Payment mismatch/);
    expect(t2.firms[0].subscriptionPlan).toBe('Core');
  });

  it('BYPASS: an already-active plan refuses a second purchase before verification', async () => {
    const firm = planFirm({
      subscriptionPlan: 'Starter',
      subscriptionAddons: { sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - 5 * DAY, periodEndsAt: NOW + 25 * DAY } },
    });
    const t = baseTables({}, firm);
    const { ctx } = wirePlanActionCtx(t, { status: 'success', amount: 19500 });
    await expect(h(purchaseSentryPlanWithPayment)(ctx, {
      plan: 'Starter', paymentReference: 'SENTRYPLAN-Starter-10', sessionToken: ADMIN_TOKEN,
    })).rejects.toThrow(/SENTRY_PLAN_ALREADY_ACTIVE/);
    expect((ctx.runAction as any).mock.calls.length).toBe(0);
  });
});

// ═══ BOTH DIRECTIONS: the add-on guards ════════════════════════════════════

describe('S-ARCH-6 — a plan holder can NEVER be sold the ₦7,500 add-on (or trial)', () => {
  it('insertPaidAddonActivation refuses the vms add-on for a plan-active firm (no catalog row)', async () => {
    const firm = planFirm({
      subscriptionPlan: 'Starter',
      subscriptionAddons: { sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - DAY, periodEndsAt: NOW + 29 * DAY } },
    });
    const t = baseTables({}, firm);
    const { ctx } = makeCtx(t);
    await expect(h(insertPaidAddonActivation)(ctx, {
      firmId: FIRM, userId: 'users_admin', userEmail: ADMIN_EMAIL,
      addonId: 'vms', quantity: 1, amount: 7500, paidAmount: 7500,
      paymentReference: 'ADDON-vms-1766200000000', reviewedBy: 'paystack:verified',
    })).rejects.toThrow(/SENTRY_PLAN_ACTIVE/);
    expect(t.subscriptionAddons.length).toBe(0);
    // other add-ons are unaffected
    const ok: any = await h(insertPaidAddonActivation)(ctx, {
      firmId: FIRM, userId: 'users_admin', userEmail: ADMIN_EMAIL,
      addonId: 'extra_seats_5', quantity: 1, amount: 20000, paidAmount: 20000,
      paymentReference: 'ADDON-extra_seats_5-1766200000000', reviewedBy: 'paystack:verified',
    });
    expect(ok.requestId).toBeTruthy();
    expect(t.subscriptionAddons.length).toBe(1);
  });

  it('purchaseAddonWithPayment refuses BEFORE Paystack verification (pre-charge guard)', async () => {
    const firm = planFirm({
      subscriptionPlan: 'Starter',
      subscriptionAddons: { sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - DAY, periodEndsAt: NOW + 29 * DAY } },
    });
    const t = baseTables({}, firm);
    const { ctx } = wireAddonActionCtx(t, { status: 'success', amount: 7500 });
    await expect(h(purchaseAddonWithPayment)(ctx, {
      addonId: 'vms', quantity: 1, paymentReference: 'ADDON-vms-1766200000001', sessionToken: ADMIN_TOKEN,
    })).rejects.toThrow(/SENTRY_PLAN_ACTIVE/);
    // the verification action was never reached
    expect((ctx.runAction as any).mock.calls.length).toBe(0);
    expect(t.subscriptionAddons.length).toBe(0);
  });

  it('settleAddonPaymentWebhook refuses with reason sentry_plan_active (the self-healing path too)', async () => {
    const firm = planFirm({
      subscriptionPlan: 'Starter',
      subscriptionAddons: { sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - DAY, periodEndsAt: NOW + 29 * DAY } },
    });
    const t = baseTables({}, firm);
    const { ctx } = makeCtx(t);
    const r: any = await h(settleAddonPaymentWebhook)(ctx, {
      reference: 'ADDON-vms-1766200000002', amount: 7500, customerEmail: ADMIN_EMAIL,
    });
    expect(r.settled).toBe(false);
    expect(r.reason).toBe('sentry_plan_active');
    expect(t.subscriptionAddons.length).toBe(0);
  });

  it('startVmsAddonTrial refuses for a plan holder (the plan already grants the capability)', async () => {
    const firm = planFirm({
      subscriptionPlan: 'Starter',
      subscriptionAddons: { sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - DAY, periodEndsAt: NOW + 29 * DAY } },
    });
    const t = baseTables({}, firm);
    const { ctx } = makeCtx(t);
    await expect(h(startVmsAddonTrial)(ctx, {
      firmId: FIRM, userEmail: ADMIN_EMAIL, sessionToken: ADMIN_TOKEN,
    })).rejects.toThrow(/SENTRY_PLAN_ACTIVE/);
    expect(t.firms[0].subscriptionAddons.vms).toBeUndefined();
  });
});

// ═══ THE ACTIVATION CHOKE POINT (allow-list + amount floor) ════════════════

describe('S-ARCH-6 — activateFirmSubscription: plan allow-list + amount-vs-plan + the one plan write', () => {
  it('BYPASS: an INVENTED plan string is refused (it used to activate)', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    await expect(h(activateFirmSubscription)(ctx, { firmId: FIRM, plan: 'Ultra' }))
      .rejects.toThrow(/PLAN_NOT_ALLOWED/);
    expect(t.firms[0].subscriptionPlan).toBe('Core');
  });

  it("BYPASS: 'Starter' on a NON-Sentry product is refused (Atrium stores 'Core'; 'Starter' is a Sentry plan name)", async () => {
    const atrium = { _id: 'firm_a2', id: 'firm_a2', product: 'atrium', subscriptionPlan: 'Core', subscriptionAddons: {} };
    const t = baseTables({}, atrium);
    const { ctx } = makeCtx(t);
    await expect(h(activateFirmSubscription)(ctx, { firmId: 'firm_a2', plan: 'Starter' }))
      .rejects.toThrow(/PLAN_NOT_ALLOWED/);
    expect(t.firms[0].subscriptionPlan).toBe('Core');
    // but the stored vocabulary still activates (Atrium regression preserved)
    const ok: any = await h(activateFirmSubscription)(ctx, { firmId: 'firm_a2', plan: 'Growth', billingInterval: 'monthly' });
    expect(ok.success).toBe(true);
    expect(t.firms[0].subscriptionPlan).toBe('Growth');
    expect(t.firms[0].subscriptionAddons.sentryPlan).toBeUndefined(); // no sentry blob for Atrium plans
  });

  it('BYPASS: a Sentry tier with an UNDERPRICED verified amount is refused', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    await expect(h(activateFirmSubscription)(ctx, { firmId: FIRM, plan: 'Growth', amount: 500 }))
      .rejects.toThrow(/PAYMENT_AMOUNT_MISMATCH/);
    expect(t.firms[0].subscriptionPlan).toBe('Core');
    // at the catalogue price it activates and writes the plan blob
    const ok: any = await h(activateFirmSubscription)(ctx, { firmId: FIRM, plan: 'Growth', amount: SENTRY_TIERS.growth.priceNgn as number });
    expect(ok.success).toBe(true);
    expect(t.firms[0].subscriptionPlan).toBe('Growth');
    expect(t.firms[0].subscriptionAddons.sentryPlan.status).toBe('active');
    await expect(assertVmsEntitlement(ctx, FIRM)).resolves.toBeUndefined();
  });

  it('completePaystackPayment: a forged request row naming an invented plan does NOT activate', async () => {
    const firm = planFirm();
    const t = baseTables({
      subscriptionRequests: [{
        _id: 'req_1', firmId: FIRM, currentPlan: 'Core', requestedPlan: 'Ultra',
        billingInterval: 'monthly', amount: 19500, transactionReference: 'PP-x-1', status: 'pending_review',
      }],
    }, firm);
    const { ctx } = makeCtx(t);
    const r: any = await h(completePaystackPayment)(ctx, {
      reference: 'PP-x-1', paidAt: new Date(NOW).toISOString(), channel: 'card', amount: 19500,
    });
    expect(r.success).toBe(false);
    expect(r.error).toBe('PLAN_NOT_ALLOWED');
    expect(t.firms[0].subscriptionPlan).toBe('Core');
    expect(t.subscriptionRequests[0].status).toBe('pending_review'); // not approved
  });

  it('completePaystackPayment: an underpaid webhook (below the request amount / the Sentry catalogue) does NOT activate', async () => {
    const firm = planFirm();
    const t = baseTables({
      subscriptionRequests: [{
        _id: 'req_2', firmId: FIRM, currentPlan: 'Core', requestedPlan: 'Starter',
        billingInterval: 'monthly', amount: 19500, transactionReference: 'PP-x-2', status: 'pending_review',
      }],
    }, firm);
    const { ctx } = makeCtx(t);
    const under: any = await h(completePaystackPayment)(ctx, {
      reference: 'PP-x-2', paidAt: new Date(NOW).toISOString(), channel: 'card', amount: 19000,
    });
    expect(under.success).toBe(false);
    expect(under.error).toBe('PAYMENT_AMOUNT_MISMATCH');
    expect(t.firms[0].subscriptionPlan).toBe('Core');

    // a valid webhook amount activates through the shared machinery
    const ok: any = await h(completePaystackPayment)(ctx, {
      reference: 'PP-x-2', paidAt: new Date(NOW).toISOString(), channel: 'card', amount: 19500,
    });
    expect(ok.success).toBe(true);
    expect(t.firms[0].subscriptionPlan).toBe('Starter');
    expect(t.firms[0].subscriptionAddons.sentryPlan.status).toBe('active');
    expect(t.subscriptionRequests[0].status).toBe('approved');
  });
});

// ═══ THE FOUNDER PATH ══════════════════════════════════════════════════════

describe('S-ARCH-2/6 — activateSentryPlanAsFounder: founder-gated, Enterprise-capable, permanent rows', () => {
  it('BYPASS: a non-founder session gets nothing', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    await expect(h(activateSentryPlanAsFounder)(ctx, {
      firmId: FIRM, plan: 'Enterprise', sessionToken: ADMIN_TOKEN,
    })).rejects.toThrow(/Only the platform founder/);
    expect(t.firms[0].subscriptionPlan).toBe('Core');
  });

  it('the founder assigns the custom Enterprise tier PERMANENTLY (no periodEndsAt — the plan-arm founder class)', async () => {
    const t = baseTables();
    const { ctx } = makeCtx(t);
    const r: any = await h(activateSentryPlanAsFounder)(ctx, {
      firmId: FIRM, plan: 'Enterprise', sessionToken: FOUNDER_TOKEN, permanent: true,
    });
    expect(r.success).toBe(true);
    expect(r.permanent).toBe(true);
    expect(r.periodEndsAt).toBeNull();
    expect(t.firms[0].subscriptionPlan).toBe('Enterprise');
    expect(t.firms[0].subscriptionAddons.sentryPlan.status).toBe('active');
    expect(t.firms[0].subscriptionAddons.sentryPlan.periodEndsAt).toBeUndefined();
    await expect(assertVmsEntitlement(ctx, FIRM)).resolves.toBeUndefined();
    // a permanent plan never lazily expires
    expect(sentryPlanStateOf(t.firms[0]).permanent).toBe(true);
    expect(sentryPlanStateOf(t.firms[0]).lapsed).toBe(false);
  });
});

// ═══ THE LIFECYCLE: change (prospective) + cancel + usage ══════════════════

describe('Plan lifecycle — changeSentryPlan (prospective downgrade), cancelSentryPlan, getSentryPlanUsage', () => {
  const planBlob = (plan: string) => ({ plan, status: 'active', startedAt: NOW - 5 * DAY, periodEndsAt: NOW + 25 * DAY });
  const estate = (i: number) => ({ _id: `prop_${i}`, id: `prop_${i}`, firmId: FIRM, name: `Estate ${i}`, status: 'active', category: 'Estate' });

  it('PHASE 5: the FREE change control refuses an upgrade; the paid door performs it', async () => {
    const firm = planFirm({
      subscriptionPlan: 'Growth',
      subscriptionAddons: {
        sentryPlan: { ...planBlob('Growth'), overLimit: { estates: 1 }, flaggedAt: NOW - DAY },
      },
    });
    const t = baseTables({ properties: [estate(1), estate(2)] }, firm);
    const { ctx } = makeCtx(t);
    const before = t.firms[0].subscriptionAddons.sentryPlan.periodEndsAt;

    // (a) the free path may never hand out a higher tier
    await expect(h(changeSentryPlan)(ctx, {
      firmId: FIRM, plan: 'Pro', userEmail: ADMIN_EMAIL, sessionToken: ADMIN_TOKEN,
    })).rejects.toThrow(/SENTRY_PLAN_UPGRADE_REQUIRES_PAYMENT/);
    expect(t.firms[0].subscriptionPlan).toBe('Growth');

    // (b) the PAID path performs the upgrade: verified amount vs the higher
    //     catalogue price, previousPlan recorded, flags cleared, paid time kept
    const r: any = await h(settleSentryPlanPayment)(ctx, settleArgs({
      plan: 'Pro', paidAmount: SENTRY_TIERS.pro.priceNgn as number, paymentReference: 'SENTRYPLAN-Pro-9',
    }));
    expect(r.success).toBe(true);
    expect(t.firms[0].subscriptionPlan).toBe('Pro');
    expect(t.firms[0].subscriptionAddons.sentryPlan.previousPlan).toBe('Growth');
    expect(t.firms[0].subscriptionAddons.sentryPlan.overLimit).toBeNull();
    expect(t.firms[0].subscriptionAddons.sentryPlan.periodEndsAt).toBe(before + 30 * DAY); // clock kept + 30d
    // nothing was deleted
    expect(t.properties.length).toBe(2);
  });

  it('DOWNGRADE Pro → Starter: over-limit dimensions are FLAGGED, nothing deleted or edited', async () => {
    const firm = planFirm({
      subscriptionPlan: 'Pro',
      subscriptionAddons: { sentryPlan: planBlob('Pro') },
    });
    // 4 estates, 1 station, 2 staff — Starter caps: 1 estate / 1 gate / 5 staff / 50 units
    const t = baseTables({
      properties: [estate(1), estate(2), estate(3), estate(4)],
      gatehouse_accounts: [{ _id: 'ga_1', firmId: FIRM, propertyId: 'prop_1', status: 'active', pinHash: 'x' }],
      tenancies: [{ _id: 'ten_1', firmId: FIRM, propertyId: 'prop_1', status: 'active', source: 'sentry_onboarding' }],
      users: [{ _id: 'u_admin', firmId: FIRM, role: 'Admin' }, { _id: 'u_cso', firmId: FIRM, role: 'CSO' }],
    }, firm);
    const { ctx } = makeCtx(t);
    const r: any = await h(changeSentryPlan)(ctx, {
      firmId: FIRM, plan: 'Starter', userEmail: ADMIN_EMAIL, sessionToken: ADMIN_TOKEN,
    });
    expect(r.success).toBe(true);
    expect(r.direction).toBe('downgrade');
    // precise flags: estates 4 vs cap 1 → 3 over; gates 1 vs cap 1 → NOT over;
    // staff 2 vs cap 5 and units 1 vs cap 50 → not over
    expect(r.overLimit).toEqual({ estates: 3 });
    // NOTHING was deleted or edited — all four estates keep existing
    expect(t.properties.length).toBe(4);
    for (const p of t.properties) expect(p.status).toBe('active');
    // the flags live on the blob for the usage surface
    expect(t.firms[0].subscriptionAddons.sentryPlan.overLimit).toEqual({ estates: 3 });
    expect(t.firms[0].subscriptionPlan).toBe('Starter');
    // the entitlement holds through the downgrade
    await expect(assertVmsEntitlement(ctx, FIRM)).resolves.toBeUndefined();
  });

  it('changeSentryPlan refuses non-admins and non-plan firms; cancelSentryPlan cancels at period end', async () => {
    const staffToken = 'sess-staff-22';
    const firm = planFirm({
      subscriptionPlan: 'Starter',
      subscriptionAddons: { sentryPlan: planBlob('Starter') },
    });
    const t = baseTables({
      sessions: [
        { _id: 's1', tokenHash: hashSessionToken(ADMIN_TOKEN), userId: 'users_admin', expiresAt: NOW + DAY, revokedAt: null },
        { _id: 's2', tokenHash: hashSessionToken(staffToken), userId: 'users_staff', expiresAt: NOW + DAY, revokedAt: null },
      ],
    }, firm);
    const { ctx } = makeCtx(t);
    await expect(h(changeSentryPlan)(ctx, {
      firmId: FIRM, plan: 'Growth', userEmail: 'bola@blueharbour.ng', sessionToken: staffToken,
    })).rejects.toThrow(/Only organisation administrators/);
    // a firm with no plan cannot "change"
    const noPlan = makeCtx(baseTables()).ctx;
    await expect(h(changeSentryPlan)(noPlan, {
      firmId: FIRM, plan: 'Growth', userEmail: ADMIN_EMAIL, sessionToken: ADMIN_TOKEN,
    })).rejects.toThrow(/SENTRY_PLAN_NOT_ACTIVE/);

    // CANCEL at period end: entitled until the period lapses, renewal cleared
    const r: any = await h(cancelSentryPlan)(ctx, {
      firmId: FIRM, userEmail: ADMIN_EMAIL, sessionToken: ADMIN_TOKEN,
    });
    expect(r.success).toBe(true);
    expect(t.firms[0].subscriptionAddons.sentryPlan.status).toBe('cancelled');
    expect(t.firms[0].nextBillingDate).toBeNull(); // no renewal charge, dunning stops
    await expect(assertVmsEntitlement(ctx, FIRM)).resolves.toBeUndefined(); // still entitled NOW
  });

  it('getSentryPlanUsage: usage vs the tier caps, the entitlement source, and the downgrade flags', async () => {
    const firm = planFirm({
      subscriptionPlan: 'Starter',
      subscriptionAddons: { sentryPlan: { ...planBlob('Starter'), overLimit: { estates: 2 }, flaggedAt: NOW - DAY } },
    });
    const t = baseTables({
      properties: [estate(1), estate(2), estate(3)],
      gatehouse_accounts: [{ _id: 'ga_1', firmId: FIRM, propertyId: 'prop_1', status: 'active', pinHash: 'x' }],
      tenancies: [{ _id: 'ten_1', firmId: FIRM, propertyId: 'prop_1', status: 'active', source: 'sentry_onboarding' }],
      users: [{ _id: 'u_admin', firmId: FIRM, role: 'Admin' }, { _id: 'u_tenant', firmId: FIRM, role: 'Tenant' }],
      sentry_estate_settings: [{ _id: 'ses_1', firmId: FIRM, propertyId: 'prop_1', estateName: 'Estate 1', logRetentionDays: 30 }],
    }, firm);
    const { ctx } = makeCtx(t);
    const usage: any = await h(getSentryPlanUsage)(ctx, {
      firmId: FIRM, userEmail: ADMIN_EMAIL, sessionToken: ADMIN_TOKEN,
    });
    expect(usage.source).toBe('plan');
    expect(usage.published).toBe(true);                        // Phase 4: Starter is published
    expect(usage.plan).toBe('Starter');
    expect(usage.tier.name).toBe('Starter');
    expect(usage.usage.estates).toEqual({ used: 3, cap: 1 });
    expect(usage.usage.gates).toEqual({ used: 1, cap: 1 });
    expect(usage.usage.staffAccounts).toEqual({ used: 1, cap: 5 });
    expect(usage.usage.units).toEqual({ used: 1, cap: 50 });
    expect(usage.overLimit).toEqual({ estates: 2 });
    expect(usage.retention.tierMaxDays).toBe(30);
    expect(usage.retention.estates[0].logRetentionDays).toBe(30);
    expect(usage.withinRenewalWindow).toBe(false);
    // cross-firm reads are refused
    await expect(h(getSentryPlanUsage)(ctx, {
      firmId: 'firm_other', userEmail: ADMIN_EMAIL, sessionToken: ADMIN_TOKEN,
    })).rejects.toThrow(/Not authorized/);
  });

  it('getSentryPlanUsage reports the OTHER sources honestly (add-on / trial / none)', async () => {
    const addonFirm = planFirm({
      product: 'atrium',
      subscriptionAddons: { vms: { status: 'active', periodEndsAt: NOW + 10 * DAY } },
    });
    const t = baseTables({}, addonFirm);
    const { ctx } = makeCtx(t);
    const usage: any = await h(getSentryPlanUsage)(ctx, {
      firmId: FIRM, userEmail: ADMIN_EMAIL, sessionToken: ADMIN_TOKEN,
    });
    expect(usage.source).toBe('addon');
    expect(usage.plan).toBeNull();
    expect(usage.tier).toBeNull();
    expect(usage.addon.status).toBe('active');

    const noneUsage: any = await h(getSentryPlanUsage)(makeCtx(baseTables({}, { _id: FIRM, id: FIRM, product: 'atrium', subscriptionPlan: 'Core', subscriptionAddons: {} })).ctx, {
      firmId: FIRM, userEmail: ADMIN_EMAIL, sessionToken: ADMIN_TOKEN,
    });
    expect(noneUsage.source).toBe('none');
  });

  it('applySentryPlanFirmWrite is the ONE write: renewal extends an unexpired period, never shortens it', async () => {
    const firm = planFirm({
      subscriptionPlan: 'Starter',
      subscriptionAddons: { sentryPlan: { plan: 'Starter', status: 'active', startedAt: NOW - 20 * DAY, periodEndsAt: NOW + 10 * DAY } },
    });
    const t = baseTables({}, firm);
    const { ctx } = makeCtx(t);
    const r = await applySentryPlanFirmWrite(ctx, t.firms[0], { plan: 'Starter', renewFrom: NOW, reason: 'renewal' });
    expect(r.periodEndsAt).toBe(NOW + 10 * DAY + 30 * DAY); // extended from the period end
    // a permanent write clears the period entirely
    const r2 = await applySentryPlanFirmWrite(ctx, t.firms[0], { plan: 'Enterprise', permanent: true, reason: 'founder' });
    expect(r2.periodEndsAt).toBeNull();
    expect(t.firms[0].subscriptionAddons.sentryPlan.periodEndsAt).toBeNull();
    expect(t.firms[0].nextBillingDate).toBeNull();
  });
});

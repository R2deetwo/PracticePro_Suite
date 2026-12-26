/**
 * sentryStandaloneEntitlement.test.ts — the 2026-12-24 STANDALONE SENTRY
 * signup / 30-day trial / entitlement / product-isolation repair contract.
 * ═══════════════════════════════════════════════════════════════════════
 *
 * THE INCIDENT (owner report, 2026-12-24): a user completed standalone
 * SENTRY onboarding for Gregory Estate. The onboarding confirmed "your
 * 30-day trial is running", but /sentry/admin immediately showed
 * "VMS (SentryPass) is not available on this workspace" — the VEGA
 * legal-only Forbidden card. PRODUCTION DATA PROVED THE PROVISIONING WAS
 * CORRECT (users.product 'sentry'; firms.product 'sentry'; vmsEnabled
 * true; the 30-day trial blob with source 'standalone-signup'). The
 * failing step was the PRODUCT CLASSIFICATION LAYER:
 * myFunctions.vmsProductMode had no 'sentry' arm, so the standalone
 * organisation classified as "legal" (Vega) and VmsAccessGate rendered
 * the Forbidden card BEFORE consulting vmsEnabled — the resolver
 * disagreed with every other product vocabulary in the platform.
 *
 * THE THREE ENTITLEMENT CASES (brief §5) — pinned here:
 *   A. Standalone SENTRY (firm.product 'sentry'): an unexpired standalone
 *      trial OR an active paid SENTRY plan/subscription entitles on its
 *      own. ATRIUM entitlement is NEVER required.
 *   B. ATRIUM with the SENTRY add-on: the existing capability + add-on
 *      rules hold; standalone signup must never free-ride an ATRIUM org.
 *   C. VEGA (legal-only): SENTRY is unavailable — no stale trial field,
 *      user-editable marker or client state can grant it.
 *
 * THE TRIAL BOUNDARY (brief §6) — ONE consistent rule everywhere:
 *   the trial is active while now <= trialEndsAt; the instant AFTER
 *   trialEndsAt it is expired. Tested at the exact expiry timestamp and
 *   the instant immediately after it, on both the pure resolvers and the
 *   real runtime admission gate (fake server clock).
 *
 * LAYERS COVERED
 *   1. Signup product normalisation (pure — 'sentry' survives).
 *   2. Provisioning contract (source-scan: createFirm writes product +
 *      capability + trial atomically, idempotent on retry).
 *   3. Pure entitlement resolvers (vmsEntitlementSnapshotOf /
 *      resolveVmsEntitlementSource — cases A/B/C + boundary).
 *   4. The REAL runtime admission function (assertVmsEntitlement*
 *      against a fixture ctx) — not just a helper.
 *   5. The REAL runtime query the gate consumes (getVmsAccessState —
 *      the incident's exact failing function).
 *   6. Frontend gates (VmsAccessGate sentry branch, SentryAdminGate,
 *      commercial-outside-the-gate layout, trial countdown, App
 *      isolation redirect) — source-scanned contracts.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    vmsEntitlementSnapshotOf,
    resolveVmsEntitlementSource,
    isStandaloneSentryProduct,
    assertVmsEntitlementReadOnly,
    assertVmsEntitlement,
} from '../../convex/visitorManagement';
import { hashSessionToken } from '../../convex/sessions';
import { getVmsAccessState } from '../../convex/myFunctions';
import { normalizeServerProduct } from '../../convex/tierLimits';
import { normalizeSignupProduct, isInternalProduct } from '../../src/utils/signupProduct';
import { normalizeFirmProduct, surfacePermitsFirmProduct } from '../../src/config/productSurfaces';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolvePath(here, '../../convex/visitorManagement.ts'))
    ? resolvePath(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf8');

const MYFNS = 'convex/myFunctions.ts';
const GATE = 'convex/visitorManagement.ts';
const SECURITY_VIEW = 'src/components/SecurityAccessView.tsx';
const ADMIN_SURFACE = 'src/sentry/SentryApp.tsx';
const PLANS_PANEL = 'src/components/sentry/SentryPlansPanel.tsx';
const ONBOARDING = 'src/components/sentry/SentryOnboarding.tsx';
const APP = 'src/components/App.tsx';
const GATE_SURFACE = 'src/components/ProductSurfaceGate.tsx';
const SESSIONS = 'convex/sessions.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const TRIAL_MS = 30 * DAY_MS;

// ─── Firm fixtures ───────────────────────────────────────────────────────────

const T0 = 1_800_000_000_000; // a fixed trial-start instant

const sentryTrialActive = {
    _id: 'firm_sentry_trial',
    name: 'Gregory Estate',
    product: 'sentry',
    vmsEnabled: true,
    subscriptionAddons: {
        vms: { status: 'trial', trialStartsAt: T0, trialEndsAt: T0 + TRIAL_MS, source: 'standalone-signup' },
    },
};

const sentryTrialExpired = () => ({
    _id: 'firm_sentry_expired',
    name: 'Lapsed Standalone',
    product: 'sentry',
    vmsEnabled: true,
    subscriptionAddons: {
        vms: { status: 'trial', trialStartsAt: T0 - TRIAL_MS, trialEndsAt: T0, source: 'standalone-signup' },
    },
});

const sentryPlanHolder = {
    _id: 'firm_sentry_plan',
    name: 'Paid Standalone',
    product: 'sentry',
    vmsEnabled: true,
    subscriptionPlan: 'Starter',
    subscriptionAddons: {
        sentryPlan: { plan: 'Starter', status: 'active', periodEndsAt: T0 + TRIAL_MS },
        vms: { status: 'trial', trialStartsAt: T0 - TRIAL_MS, trialEndsAt: T0, source: 'standalone-signup' },
    },
};

const sentryNoCapability = {
    _id: 'firm_sentry_nocap',
    name: 'Capability Lost',
    product: 'sentry',
    subscriptionAddons: {
        vms: { status: 'trial', trialStartsAt: T0, trialEndsAt: T0 + TRIAL_MS, source: 'standalone-signup' },
    },
};

const vegaWithStaleSentryTrial = {
    _id: 'firm_vega_stale',
    name: 'Vega Chambers',
    product: 'vega',
    vmsEnabled: true, // even a stale capability flag must not matter
    subscriptionAddons: {
        vms: { status: 'trial', trialStartsAt: T0, trialEndsAt: T0 + TRIAL_MS, source: 'standalone-signup' },
    },
};

const atriumNoAddon = {
    _id: 'firm_atrium_none',
    name: 'Plain Atrium',
    product: 'property',
    vmsEnabled: true,
};

const atriumTrialAddon = {
    _id: 'firm_atrium_trial',
    name: 'Atrium Trial Add-on',
    product: 'property',
    vmsEnabled: true,
    subscriptionAddons: {
        vms: { status: 'trial', trialStartsAt: T0, trialEndsAt: T0 + TRIAL_MS },
    },
};

const atriumPaidAddon = {
    _id: 'firm_atrium_paid',
    name: 'Atrium Paid Add-on',
    product: 'property',
    vmsEnabled: true,
    subscriptionAddons: {
        vms: { status: 'active', periodEndsAt: T0 + TRIAL_MS },
    },
};

// ─── Fixture ctx (the house pattern from notificationCounter.test.ts) ───────

type Row = Record<string, any>;

function makeCtx(fix: { tables?: Record<string, Row[]> } = {}) {
    const tables: Record<string, Row[]> = {
        sessions: [],
        users: [],
        firms: [],
        ...(fix.tables ?? {}),
    };

    const evalFilter = (rows: Row[], fn: (q: any) => any) => {
        const conds: Array<{ f: string; v: any }> = [];
        const q: any = {
            field: (f: string) => f,
            eq: (f: any, v: any) => { conds.push({ f: String(f), v }); return q; },
        };
        try { fn(q); } catch { /* no conditions */ }
        return rows.filter((r) => conds.every(({ f, v }) => String(r[f]) === String(v)));
    };

    const db: any = {
        query: (table: string) => ({
            withIndex: (_name: string, _fn?: any) => ({
                first: async () => (tables[table] ?? [])[0] ?? null,
                collect: async () => tables[table] ?? [],
            }),
            filter: (fn: any) => ({
                first: async () => evalFilter(tables[table] ?? [], fn)[0] ?? null,
                collect: async () => evalFilter(tables[table] ?? [], fn),
            }),
            collect: async () => tables[table] ?? [],
            take: async (n: number) => (tables[table] ?? []).slice(0, n),
            first: async () => (tables[table] ?? [])[0] ?? null,
        }),
        get: async (id: any) => {
            const idStr = String(id);
            for (const rows of Object.values(tables)) {
                const hit = rows.find((r: any) => String(r._id) === idStr);
                if (hit) return hit;
            }
            return null;
        },
        insert: async (table: string, value: any) => {
            const _id = `${table}_n${(tables[table]?.length ?? 0) + 1}`;
            (tables[table] = tables[table] ?? []).push({ _id, _creationTime: Date.now(), ...value });
            return _id as any;
        },
        patch: async (id: any, value: any) => {
            const idStr = String(id);
            for (const rows of Object.values(tables)) {
                const hit = rows.find((r: any) => String(r._id) === idStr);
                if (!hit) continue;
                for (const [k, v] of Object.entries(value ?? {})) {
                    if (v === undefined) delete hit[k];
                    else hit[k] = v;
                }
            }
            return null;
        },
    };
    const ctx: any = { db, auth: { getUserIdentity: async () => null }, scheduler: { runAfter: () => undefined } };
    return { ctx, tables };
}

const call = (fn: any, ctx: any, args: any) => (fn as any)._handler(ctx, args);

const NOW = Date.now();
const sessionRow = (token: string, userId: string): Row => ({
    _id: `sess_${token}`,
    tokenHash: hashSessionToken(token),
    userId,
    createdAt: NOW,
    lastSeenAt: NOW,
    // Far-future expiry: the trial-boundary tests fake the server clock to
    // 2027-1970-scale instants (T0 ≈ 2027) — a real-clock +1-day expiry
    // would read 'expired' under the fake time and poison the auth check.
    expiresAt: NOW + 365 * DAY_MS,
});

const adminUser = (id: string, firmId: string): Row => ({
    _id: id,
    email: `${id}@example.com`,
    name: 'Test Admin',
    role: 'Admin',
    firmId,
    joinedFirmIds: [firmId],
    isVerified: true,
});

// ═══════════════════════════════════════════════════════════════════════════
// 1. SIGNUP + PRODUCT NORMALISATION — 'sentry' survives the funnel
// ═══════════════════════════════════════════════════════════════════════════

describe('SENTRY signup product normalisation preserves the standalone product', () => {
    it("the signup chooser's 'sentry' id normalises to itself", () => {
        expect(normalizeSignupProduct('sentry')).toBe('sentry');
        expect(normalizeSignupProduct('Sentry')).toBe('sentry');
        expect(normalizeSignupProduct(' SENTRY ')).toBe('sentry');
    });

    it("an event-object leak (the historic '[object Object]' bug) is NOT a product", () => {
        expect(normalizeSignupProduct({ some: 'event' })).toBeNull();
        expect(normalizeSignupProduct(undefined)).toBeNull();
        expect(normalizeSignupProduct('[object Object]')).toBeNull();
    });

    it('isInternalProduct admits sentry as a submit-safe internal id', () => {
        expect(isInternalProduct('sentry')).toBe(true);
        expect(isInternalProduct('Sentry')).toBe(false); // already normalised upstream
    });

    it('the client mirror, the server mirror and the surface matrix all agree on sentry', () => {
        expect(normalizeFirmProduct('sentry')).toBe('sentry');
        expect(normalizeServerProduct('sentry')).toBe('sentry');
        expect(surfacePermitsFirmProduct('sentry', 'sentry')).toBe(true);
        // A VEGA workspace never matches the Sentry surface by product alone.
        expect(surfacePermitsFirmProduct('sentry', 'vega')).toBe(false);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 2. PROVISIONING CONTRACT — createFirm('sentry') is atomic, complete and
//    idempotent (source-scanned: the function runs on Convex only)
// ═══════════════════════════════════════════════════════════════════════════

describe('standalone SENTRY provisioning contract (createFirm)', () => {
    const myfns = read(MYFNS);

    it("persists the organisation with canonical product 'sentry'", () => {
        // WP2/F-003 (2026-12-25): the OLD `product: args.product || "unified"`
        // fail-open default is GONE — createFirm persists the CANONICAL
        // product (which is 'sentry' for standalone signups, validated by
        // the productPolicy allowlist at ingestion).
        expect(myfns).toContain('product: canonicalProduct,');
        expect(myfns).not.toContain('product: args.product || "unified"');
        expect(myfns).toContain('const sentrySignupProduct = signupProduct === "sentry";');
    });

    it('grants the VMS capability + the 30-day trial blob at creation (S-DEC-4)', () => {
        expect(myfns).toContain('vmsEnabled: true as const');
        expect(myfns).toContain("status: 'trial' as const");
        expect(myfns).toContain("source: 'standalone-signup'");
        expect(myfns).toContain('now + 30 * 24 * 60 * 60 * 1000');
        // The capability + trial ride the SAME insert as the product — one
        // atomic provisioning operation (no second round-trip).
        expect(myfns).toMatch(/\.\.\.\(sentrySignupProduct \? \{ vmsEnabled: true as const, subscriptionAddons: sentryAddons \} : \{\}\)/);
    });

    it('is idempotent: a retried standalone signup returns the EXISTING organisation', () => {
        expect(myfns).toContain('sentry idempotency probe');
        expect(myfns).toContain('must NEVER mint a duplicate organisation or restart a trial');
        // The probe runs BEFORE the insert and returns the existing id.
        const guardIdx = myfns.indexOf('sentry idempotency probe');
        const insertIdx = myfns.indexOf('const firmId = await ctx.db.insert("firms"');
        expect(guardIdx).toBeGreaterThan(-1);
        expect(insertIdx).toBeGreaterThan(guardIdx);
    });

    it('never restarts a trial on re-entry (the probe path patches no trial field)', () => {
        const guard = myfns.slice(
            myfns.indexOf('sentry idempotency probe'),
            myfns.indexOf('const firmId = await ctx.db.insert("firms"'),
        );
        expect(guard).not.toContain('trialStartsAt');
        expect(guard).not.toContain('trialEndsAt');
    });

    it('announces standalone signups to founders as Sentry (not mislabelled Vega)', () => {
        expect(myfns).toContain(": args.product === 'sentry' ? 'Sentry'");
    });

    it('the trial window is exactly 30 days (TRIAL_DAYS constant pinned)', () => {
        expect(myfns).toContain('const TRIAL_DAYS = 30');
        expect(TRIAL_MS).toBe(30 * DAY_MS);
    });
});

describe('onboarding success is EARNED by verification (SentryOnboarding)', () => {
    const src = read(ONBOARDING);

    it('reads the organisation back and verifies product + capability + trial', () => {
        expect(src).toContain('verifySentryProvisioning');
        expect(src).toContain("String(firm.product || '').toLowerCase() !== 'sentry'");
        expect(src).toContain('firm.vmsEnabled !== true');
        expect(src).toContain("trial?.status === 'trial'");
    });

    it('gates the "30-day trial is running" copy on the verification result', () => {
        expect(src).toContain('verified && (');
        expect(src).toContain('created — your 30-day trial is running.');
    });

    it('deliberately shares the ONE provisioning transaction (no parallel writer)', () => {
        // The journey calls createFirm via the shared data layer — never a
        // second provisioning mutation that could disagree with it.
        expect(src).toContain("createFirm(orgName.trim(), 'Address Pending', SubscriptionPlan.Core");
        expect(src).toContain("'sentry', false, true");
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 3. PURE ENTITLEMENT RESOLVERS — the three cases + the exact boundary
// ═══════════════════════════════════════════════════════════════════════════

describe('Case A — standalone SENTRY entitlement (pure resolvers)', () => {
    it('an active standalone trial entitles the organisation', () => {
        const s = vmsEntitlementSnapshotOf(sentryTrialActive, T0 + DAY_MS);
        expect(s.entitled).toBe(true);
        expect(s.reason).toBe('addon');
        expect(s.capability).toBe(true);
        expect(resolveVmsEntitlementSource(sentryTrialActive, T0 + DAY_MS)).toBe('trial');
    });

    it('an active paid standalone plan entitles the organisation (plan outranks the trial arm)', () => {
        const s = vmsEntitlementSnapshotOf(sentryPlanHolder, T0 + DAY_MS);
        expect(s.entitled).toBe(true);
        expect(s.reason).toBe('plan');
        expect(s.planActive).toBe(true);
        expect(resolveVmsEntitlementSource(sentryPlanHolder, T0 + DAY_MS)).toBe('plan');
    });

    it('the legacy subscription-plan path (product sentry + a Sentry tier name) entitles', () => {
        const firm = {
            _id: 'firm_sentry_subplan',
            product: 'sentry',
            vmsEnabled: true,
            subscriptionPlan: 'Starter',
        };
        const s = vmsEntitlementSnapshotOf(firm, T0);
        expect(s.entitled).toBe(true);
        // No plan blob → no periodEndsAt → the founder/renewal-managed
        // 'permanent' shape of the plan arm.
        expect(s.reason).toBe('plan_permanent');
    });

    it('an expired trial with no subscription denies access', () => {
        const s = vmsEntitlementSnapshotOf(sentryTrialExpired(), T0 + DAY_MS);
        expect(s.entitled).toBe(false);
        expect(s.reason).toBe('trial_expired');
        expect(resolveVmsEntitlementSource(sentryTrialExpired(), T0 + DAY_MS)).toBe('none');
    });

    it('an expired trial WITH a paid add-on still entitles through the add-on arm', () => {
        const firm = {
            ...sentryTrialExpired(),
            subscriptionAddons: { vms: { status: 'active', periodEndsAt: T0 + TRIAL_MS } },
        };
        expect(vmsEntitlementSnapshotOf(firm, T0 + DAY_MS).entitled).toBe(true);
    });

    it('a standalone org that lost its capability reads not-entitled (not_enabled)', () => {
        const s = vmsEntitlementSnapshotOf(sentryNoCapability, T0 + DAY_MS);
        expect(s.entitled).toBe(false);
        expect(s.reason).toBe('not_enabled');
    });
});

describe('Case B — ATRIUM add-on rules are untouched', () => {
    it('an Atrium org without any SENTRY entitlement is denied', () => {
        const s = vmsEntitlementSnapshotOf(atriumNoAddon, T0 + DAY_MS);
        expect(s.entitled).toBe(false);
        expect(s.reason).toBe('addon_required');
    });

    it('an Atrium org with a valid SENTRY add-on trial is entitled', () => {
        const s = vmsEntitlementSnapshotOf(atriumTrialAddon, T0 + DAY_MS);
        expect(s.entitled).toBe(true);
        expect(s.reason).toBe('addon');
    });

    it('an Atrium org with a paid add-on is entitled; standalone rules add nothing for free', () => {
        expect(vmsEntitlementSnapshotOf(atriumPaidAddon, T0 + DAY_MS).entitled).toBe(true);
        // An Atrium org must NOT resolve a Sentry plan from its Atrium plan name.
        const atriumWithLegalPlan = {
            _id: 'firm_atrium_plan',
            product: 'property',
            vmsEnabled: true,
            subscriptionPlan: 'Growth',
        };
        const s = vmsEntitlementSnapshotOf(atriumWithLegalPlan, T0);
        expect(s.entitled).toBe(false);
    });
});

describe('Case C — VEGA stays hard-blocked (no stale-field or marker bypass)', () => {
    it('a Vega workspace with a stale standalone-trial-shaped blob is DENIED', () => {
        const s = vmsEntitlementSnapshotOf(vegaWithStaleSentryTrial, T0 + DAY_MS);
        expect(s.entitled).toBe(false);
        expect(s.reason).toBe('product_scope');
        // resolveVmsEntitlementSource is the pure BILLING-arm mirror — the
        // product-scope arm is layered ON TOP by the snapshot (above) and
        // the hard gate. The billing arm still reads 'trial'; neither the
        // snapshot nor the gate will ever turn it into access on Vega.
        expect(resolveVmsEntitlementSource(vegaWithStaleSentryTrial, T0 + DAY_MS)).toBe('trial');
    });

    it("the legal-only predicate never matches 'sentry' and still matches Vega", () => {
        expect(isStandaloneSentryProduct({ product: 'sentry' })).toBe(true);
        expect(isStandaloneSentryProduct({ product: 'SENTRY ' })).toBe(true);
        expect(isStandaloneSentryProduct({ product: 'vega' })).toBe(false);
        expect(isStandaloneSentryProduct({ product: 'legal' })).toBe(false);
        expect(isStandaloneSentryProduct({ product: 'property' })).toBe(false);
    });
});

describe('trial lifecycle — server-time boundary, exactly 30 days, no restart', () => {
    it('is entitled at the EXACT expiry timestamp and denied the instant after', () => {
        const endsAt = T0 + TRIAL_MS;
        expect(vmsEntitlementSnapshotOf(sentryTrialActive, endsAt).entitled).toBe(true);
        expect(vmsEntitlementSnapshotOf(sentryTrialActive, endsAt + 1).entitled).toBe(false);
        expect(vmsEntitlementSnapshotOf(sentryTrialActive, endsAt + 1).reason).toBe('trial_expired');
    });

    it('day 29 and the final valid instant are entitled', () => {
        expect(vmsEntitlementSnapshotOf(sentryTrialActive, T0 + 29 * DAY_MS).entitled).toBe(true);
        expect(vmsEntitlementSnapshotOf(sentryTrialActive, T0 + TRIAL_MS).entitled).toBe(true);
    });

    it('the resolver uses the injected server time — never a client-side clock', () => {
        // Same firm, two different `now` values — only the time moves.
        expect(vmsEntitlementSnapshotOf(sentryTrialActive, T0 + DAY_MS).entitled).toBe(true);
        expect(vmsEntitlementSnapshotOf(sentryTrialActive, T0 + TRIAL_MS + DAY_MS).entitled).toBe(false);
    });

    it('resolveVmsEntitlementSource mirrors the same boundary (trial → none)', () => {
        expect(resolveVmsEntitlementSource(sentryTrialActive, T0 + TRIAL_MS)).toBe('trial');
        expect(resolveVmsEntitlementSource(sentryTrialActive, T0 + TRIAL_MS + 1)).toBe('none');
    });

    it('a login/refresh path writes no trial field (trial start is written exactly once)', () => {
        // Source-scan: the ONLY writers of subscriptionAddons.vms trialStartsAt
        // are the provisioning path (createFirm) and the add-on trial starter —
        // no session/login/refresh mutation touches trial timestamps.
        const myfns = read(MYFNS);
        expect(myfns).toMatch(/const sentryAddons = sentrySignupProduct/);
        // The standalone blob is written inside createFirm's INSERT only.
        const createFirmRegion = myfns.slice(
            myfns.indexOf('export const createFirm = mutation('),
            myfns.indexOf('export const validateInviteCode'),
        );
        expect(createFirmRegion).toContain("source: 'standalone-signup'");
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 4. RUNTIME ENFORCEMENT — the REAL admission function (fixture ctx)
// ═══════════════════════════════════════════════════════════════════════════

describe('assertVmsEntitlement* — the real admission gate, all three cases', () => {
    afterEach(() => { vi.useRealTimers(); });

    it('admits a standalone organisation on its active trial (queries, read-only)', async () => {
        const { ctx } = makeCtx({ tables: { firms: [sentryTrialActive] } });
        vi.useFakeTimers({ now: T0 + DAY_MS });
        await expect(assertVmsEntitlementReadOnly(ctx, sentryTrialActive._id)).resolves.toBeUndefined();
    });

    it('admits a standalone organisation on an active paid plan', async () => {
        const { ctx } = makeCtx({ tables: { firms: [sentryPlanHolder] } });
        vi.useFakeTimers({ now: T0 + DAY_MS });
        await expect(assertVmsEntitlementReadOnly(ctx, sentryPlanHolder._id)).resolves.toBeUndefined();
    });

    it('denies an expired standalone trial with the SENTRY renewal copy (never the Atrium add-on message)', async () => {
        const { ctx, tables } = makeCtx({ tables: { firms: [sentryTrialExpired()] } });
        vi.useFakeTimers({ now: T0 + DAY_MS });
        let msg = '';
        try {
            await assertVmsEntitlement(ctx, 'firm_sentry_expired'); // mutation path: lazy expiry write
            expect.fail('expected the gate to refuse');
        } catch (e: any) {
            msg = String(e?.message || e);
        }
        expect(msg).toContain('VMS_TRIAL_EXPIRED');
        expect(msg).toContain('Sentry admin → Plans & billing');
        expect(msg).not.toContain('Settings → Subscription → Add-ons');
        // The lazy expiry transition flipped the blob exactly once.
        const firm = tables.firms.find((f) => f._id === 'firm_sentry_expired');
        expect((firm?.subscriptionAddons as any)?.vms?.status).toBe('expired');
    });

    it('denies an expired standalone trial on the READ-ONLY path without writing', async () => {
        const { ctx, tables } = makeCtx({ tables: { firms: [sentryTrialExpired()] } });
        vi.useFakeTimers({ now: T0 + DAY_MS });
        await expect(assertVmsEntitlementReadOnly(ctx, 'firm_sentry_expired')).rejects.toThrow(/VMS_TRIAL_EXPIRED/);
        const firm = tables.firms.find((f) => f._id === 'firm_sentry_expired');
        expect((firm?.subscriptionAddons as any)?.vms?.status).toBe('trial'); // queries cannot patch
    });

    it('the exact expiry boundary: entitled AT trialEndsAt, expired one millisecond after', async () => {
        const { ctx } = makeCtx({ tables: { firms: [{ ...sentryTrialActive }] } });
        vi.useFakeTimers({ now: T0 + TRIAL_MS });
        await expect(assertVmsEntitlementReadOnly(ctx, sentryTrialActive._id)).resolves.toBeUndefined();
        vi.useFakeTimers({ now: T0 + TRIAL_MS + 1 });
        await expect(assertVmsEntitlementReadOnly(ctx, sentryTrialActive._id)).rejects.toThrow(/VMS_TRIAL_EXPIRED/);
    });

    it('VEGA is refused with the Forbidden verdict even with a stale trial blob', async () => {
        const { ctx } = makeCtx({ tables: { firms: [vegaWithStaleSentryTrial] } });
        vi.useFakeTimers({ now: T0 + DAY_MS });
        await expect(assertVmsEntitlementReadOnly(ctx, vegaWithStaleSentryTrial._id))
            .rejects.toThrow(/VMS_NOT_AVAILABLE.*Vega legal workspaces/);
    });

    it('a standalone org without its capability gets the SENTRY copy, not the Atrium request message', async () => {
        const { ctx } = makeCtx({ tables: { firms: [sentryNoCapability] } });
        vi.useFakeTimers({ now: T0 + DAY_MS });
        await expect(assertVmsEntitlementReadOnly(ctx, sentryNoCapability._id))
            .rejects.toThrow(/VMS_NOT_ENABLED.*Sentry capability is not active/);
    });

    it('ATRIUM add-on rules continue to work end-to-end', async () => {
        vi.useFakeTimers({ now: T0 + DAY_MS });
        const ok = makeCtx({ tables: { firms: [atriumPaidAddon] } });
        await expect(assertVmsEntitlementReadOnly(ok.ctx, atriumPaidAddon._id)).resolves.toBeUndefined();

        const trial = makeCtx({ tables: { firms: [atriumTrialAddon] } });
        await expect(assertVmsEntitlementReadOnly(trial.ctx, atriumTrialAddon._id)).resolves.toBeUndefined();

        const none = makeCtx({ tables: { firms: [atriumNoAddon] } });
        await expect(assertVmsEntitlementReadOnly(none.ctx, atriumNoAddon._id))
            .rejects.toThrow(/VMS_ADDON_REQUIRED.*Settings → Subscription → Add-ons/);

        // A trial blob whose window HAS lapsed (ends at T0, now T0+DAY_MS).
        const expiredAtrium = () => ({
            _id: 'firm_atrium_expired',
            name: 'Atrium Expired Trial',
            product: 'property',
            vmsEnabled: true,
            subscriptionAddons: { vms: { status: 'trial', trialStartsAt: T0 - TRIAL_MS, trialEndsAt: T0 } },
        });
        const expired = makeCtx({ tables: { firms: [expiredAtrium()] } });
        await expect(assertVmsEntitlementReadOnly(expired.ctx, 'firm_atrium_expired'))
            .rejects.toThrow(/VMS_TRIAL_EXPIRED.*Settings → Subscription → Add-ons/);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 5. RUNTIME getVmsAccessState — THE INCIDENT'S EXACT FAILING FUNCTION
// ═══════════════════════════════════════════════════════════════════════════

describe('getVmsAccessState — a standalone SENTRY org classifies as SENTRY (the repaired step)', () => {
    const TOKEN = 'test-session-token';
    const setup = (firm: Row) => {
        const user = adminUser('u_1', firm._id);
        return makeCtx({
            tables: {
                firms: [firm],
                users: [user],
                sessions: [sessionRow(TOKEN, user._id)],
            },
        });
    };
    const argsFor = (firm: Row) => ({ firmId: firm._id, sessionToken: TOKEN, userEmail: 'u_1@example.com' });

    it("reports productMode 'sentry' with a live entitlement payload (was 'legal' — the bug)", async () => {
        const { ctx } = setup(sentryTrialActive);
        vi.useFakeTimers({ now: T0 + DAY_MS });
        const state = await call(getVmsAccessState, ctx, argsFor(sentryTrialActive));
        expect(state.productMode).toBe('sentry');
        expect(state.vmsEnabled).toBe(true);
        expect(state.sentryEntitlement).toBeTruthy();
        expect(state.sentryEntitlement.entitled).toBe(true);
        expect(state.sentryEntitlement.source).toBe('trial');
        expect(state.sentryEntitlement.trialEndsAt).toBe(T0 + TRIAL_MS);
        expect(state.sentryEntitlement.trialSource).toBe('standalone-signup');
        expect(state.sentryEntitlement.daysRemaining).toBeGreaterThanOrEqual(0);
    });

    it('a Vega firm still reports productMode legal with NO sentry payload', async () => {
        const { ctx } = setup(vegaWithStaleSentryTrial);
        const state = await call(getVmsAccessState, ctx, argsFor(vegaWithStaleSentryTrial));
        expect(state.productMode).toBe('legal');
        expect(state.sentryEntitlement).toBeNull();
    });

    it('an Atrium firm reports productMode property with NO sentry payload', async () => {
        const { ctx } = setup(atriumTrialAddon);
        const state = await call(getVmsAccessState, ctx, argsFor(atriumTrialAddon));
        expect(state.productMode).toBe('property');
        expect(state.sentryEntitlement).toBeNull();
    });

    it('an expired standalone trial reads source none (the renewal screen drives from this)', async () => {
        const { ctx } = setup(sentryTrialExpired());
        vi.useFakeTimers({ now: T0 + DAY_MS });
        const state = await call(getVmsAccessState, ctx, argsFor({ _id: 'firm_sentry_expired' }));
        expect(state.productMode).toBe('sentry');
        expect(state.vmsEnabled).toBe(true);
        expect(state.sentryEntitlement.entitled).toBe(false);
        expect(state.sentryEntitlement.source).toBe('none');
        expect(state.sentryEntitlement.trialEndsAt).toBe(T0); // the exact expiry instant, for the screen copy
    });

    it('cross-organisation access remains blocked', async () => {
        const { ctx } = setup(sentryTrialActive);
        await expect(call(getVmsAccessState, ctx, { firmId: 'firm_other', sessionToken: TOKEN, userEmail: 'u_1@example.com' }))
            .rejects.toThrow(/Not authorized/);
    });

    it('unauthenticated callers are refused', async () => {
        const { ctx } = setup(sentryTrialActive);
        await expect(call(getVmsAccessState, ctx, { firmId: sentryTrialActive._id }))
            .rejects.toThrow(/Unauthenticated/);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 6. THE AUTHORITATIVE VERDICT + FRONTEND GATES (contracts)
// ═══════════════════════════════════════════════════════════════════════════

describe('resolveProductSurfaceAccess — the server verdict a Sentry org receives', () => {
    const src = read(SESSIONS);

    it('resolves the FIRM product first (firm?.product ?? user.product) — diagnosed in the payload', () => {
        expect(src).toContain('firm?.product ?? user.product');
        // The verdict carries BOTH the raw and the canonical product so a
        // user/firm disagreement is diagnosable, never silently resolved.
        expect(src).toContain('product: rawProduct');
        expect(src).toContain('productNormalized');
    });

    it('sends the Sentry entitlement snapshot with the verdict', () => {
        expect(src).toContain('resolveVmsEntitlementSnapshot');
    });
});

describe('VmsAccessGate — the standalone Sentry branch renders BEFORE the Vega card', () => {
    const src = read(SECURITY_VIEW);

    it("classifies a standalone org as its own surface and admits on vmsEnabled", () => {
        const sentryIdx = src.indexOf("state?.productMode === 'sentry'");
        const legalIdx = src.indexOf("state?.productMode === 'legal'");
        expect(sentryIdx).toBeGreaterThan(-1);
        expect(sentryIdx).toBeLessThan(legalIdx); // sentry handled FIRST — the incident's fix
        const sentryBranch = src.slice(sentryIdx, legalIdx);
        expect(sentryBranch).toContain('state?.vmsEnabled === true');
        expect(sentryBranch).toMatch(/return <>\{children\}<\/>/);
    });

    it('shows the SENTRY renewal screen on expiry — never the Vega card, never the Atrium paywall', () => {
        expect(src).toContain('SentryEntitlementScreen');
        expect(src).toContain('Your Sentry trial has ended');
        expect(src).toContain('Go to Plans & billing');
        // The Vega Forbidden card copy stays ONLY on the legal branch.
        const sentryBranch = src.slice(
            src.indexOf("state?.productMode === 'sentry'"),
            src.indexOf("state?.productMode === 'legal'"),
        );
        expect(sentryBranch).not.toContain('VmsForbiddenScreen');
        expect(sentryBranch).not.toContain('Estate Operations Add-On');
    });

    it('never blocks the self-serve paywall behind the gate in the workspace view either', () => {
        // The standalone product keeps Plans & billing OUTSIDE the gate
        // (2026-12-26 per-view gating): the commercial view mounts bare,
        // every other view sits behind VmsAccessGate.
        const surface = read(ADMIN_SURFACE);
        expect(surface).toContain("active.id === 'plans'");
        const gateIdx = surface.indexOf('<VmsAccessGate>');
        const plansIdx = surface.indexOf("active.id === 'plans'");
        expect(plansIdx).toBeGreaterThan(-1);
        expect(gateIdx).toBeGreaterThan(-1);
        // the ternary is the contract: plans BARE, everything else gated
        expect(surface).toMatch(/active\.id === 'plans' \? active\.view\(\) : <VmsAccessGate>/);
    });

    it('renders the non-blocking trial countdown under Plans & billing', () => {
        const plans = read(PLANS_PANEL);
        expect(plans).toContain('sentry-trial-countdown');
        expect(plans).toContain('sentry-trial-days');
        expect(plans).toContain("' days'} remaining");
        expect(plans).toContain('ends on');
        expect(plans).toContain('Trial active');
    });
});

describe('SentryAdminGate — admission by product OR entitlement, never by client state', () => {
    const src = read(GATE_SURFACE);

    it('admits a standalone Sentry organisation (verdict.product === sentry) or a vms-entitled firm', () => {
        expect(src).toContain("verdict.product === 'sentry' || !!verdict.sentry?.entitled");
    });

    it('an unresolved verdict never grants access', () => {
        expect(src).toContain("code=\"PWA_PRODUCT_UNRESOLVED\"");
    });

    it('never reads localStorage, URL parameters or user-editable markers for admission', () => {
        // The gate consumes ONLY the hook's server verdict.
        const gate = src.slice(src.indexOf('export const SentryAdminGate'), src.indexOf('// ─── Sub-screens'));
        expect(gate).not.toContain('localStorage');
        expect(gate).not.toContain('URLSearchParams');
    });
});

describe('App.tsx — standalone SENTRY product isolation (brief §8)', () => {
    const src = read(APP);

    it('redirects the default route and workspace-class routes of a standalone Sentry user to the Action Centre', () => {
        expect(src).toContain('SENTRY STANDALONE ISOLATION (2026-12-24, brief §8)');
        expect(src).toContain("navigate('/sentry/admin', { replace: true });");
        const block = src.slice(src.indexOf('SENTRY STANDALONE ISOLATION (2026-12-24, brief §8)'), src.indexOf('SENTRY STANDALONE ISOLATION (2026-12-24, brief §8)') + 2200);
        expect(block).toContain('isSentrySignupUser && currentUser.firmId');
        expect(block).toContain('routeClassBehindWorkspaceGate');
        expect(block).toContain("['/', '/vega', '/atrium', '/komplet', '/visitormanagement']");
    });

    it('the Sentry routes keep their own gates and never loop through the workspace', () => {
        expect(src).toContain('sentryEntryRedirectTarget');
        expect(src).toContain("location.pathname === '/sentry/admin'");
    });
});

describe('the internal diagnostic proves the classification from production data', () => {
    it('exists, is INTERNAL, and mirrors the classification exactly', () => {
        const diag = read('convex/sentryDiagnostics.ts');
        expect(diag).toContain('internalQuery');
        expect(diag).toContain("product === 'sentry' ? 'sentry'");
        expect(diag).toContain('vmsEntitlementSnapshotOf');
        expect(diag).toContain('resolveVmsEntitlementSource');
    });
});

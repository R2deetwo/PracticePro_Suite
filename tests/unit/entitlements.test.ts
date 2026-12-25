/**
 * entitlements.test.ts — the K-3 authoritative entitlement contract
 * (KOMPLETE unified-product integrity round).
 *
 * Covers the required test list:
 *   1. Unified firm resolution (product normalization — every accepted
 *      spelling resolves ONE way).
 *   2. Legal-only, property-only and unified entitlements.
 *   3. Core-plan unified firms (the corrected behaviour).
 *   4. Trial activation, expiry and downgrade paths (frontend + the
 *      convex tierLimits mirror).
 *   12. Cross-product permissions (staffCanViewBilling).
 *
 * Plus the client-manipulation guarantee: computeEntitlements is pure and
 * derives every decision from the firm/user records — a caller cannot
 * flip a feature by mutating React state, only by changing what the
 * SERVER loaded (and actual data access is enforced session-side in
 * every Convex function).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    computeEntitlements,
    normalizeProduct,
    isPropertyCapableProduct,
    isLegalCapableProduct,
    staffCanViewBilling,
} from '../../src/utils/entitlements';
// convex/tierLimits.ts is dependency-free pure TS — testable directly.
import {
    getMaxUsersForFirm,
    getTierLimitsForFirm,
    getDisplayPlan,
    effectiveFirmPlan,
    resolveTierLimitsForFirm,
    canUseVox,
    canUseRetainerAutoBilling as canUseRetainerAutoBillingServer,
} from '../../convex/tierLimits';
import { isPropertyCapable, isLegalCapable, isKomplete } from '../../src/constants/tiers';

const NOW = 1_700_000_000_000;
// convex/tierLimits' effectiveFirmPlan reads the REAL clock (no injectable
// now), so the server-side trial tests use real-time-relative dates.
const REAL_NOW = Date.now();
const TRIAL_END = REAL_NOW + 86_400_000 * 15; // 15 days out
const TRIAL_EXPIRED = REAL_NOW - 86_400_000; // yesterday
// The pure frontend computation takes an injectable clock — fixed dates.
const FX_NOW = NOW;
const FX_TRIAL_END = FX_NOW + 86_400_000 * 15;
const FX_TRIAL_EXPIRED = FX_NOW - 86_400_000;

describe('1. Unified firm resolution — one vocabulary, every spelling', () => {
    it('canonical spellings resolve to themselves', () => {
        expect(normalizeProduct('vega')).toBe('vega');
        expect(normalizeProduct('atrium')).toBe('atrium');
        expect(normalizeProduct('unified')).toBe('unified');
        // SENTRY STANDALONE PHASE 1: property-capable for legacy continuity
        // (the removed sentry→atrium alias made 'sentry' rows atrium-capable;
        // removing the alias must never strip a live estate admin's surfaces).
        expect(isPropertyCapableProduct('sentry')).toBe(true);
        expect(isPropertyCapableProduct('atrium')).toBe(true);
        expect(isLegalCapableProduct('sentry')).toBe(false);
    });

    it('backend-accepted aliases resolve to the canonical product', () => {
        // createFirm accepts legal/property/unified/vega/atrium/sentry;
        // fixProductMode accepts 'komplete'. The K-8 interaction defect was
        // these reaching the entitlement layer un-normalized.
        expect(normalizeProduct('legal')).toBe('vega');
        expect(normalizeProduct('property')).toBe('atrium');
        expect(normalizeProduct('komplete')).toBe('unified');
        // SENTRY STANDALONE PHASE 1 (S-ARCH-1): the sentry→atrium alias is
        // GONE — 'sentry' is a real product value (the standalone Sentry
        // Access organisation).
        expect(normalizeProduct('sentry')).toBe('sentry');
        expect(normalizeProduct('  KOMPLETE ')).toBe('unified'); // case + whitespace tolerant
    });

    it('missing product resolves to NULL — fail closed (WP2/F-003, 2026-12-25)', () => {
        // The old hydration default silently presented Komplete capability
        // while firm data loaded — the same fail-open class the server
        // resolver carried (the Atrium demo organisation defect). Now an
        // unresolved product is null and every capability helper answers
        // NOT-CAPABLE until the server-verified identity lands.
        expect(normalizeProduct(undefined)).toBeNull();
        expect(normalizeProduct(null)).toBeNull();
        expect(normalizeProduct('')).toBeNull();
        expect(isPropertyCapableProduct(undefined)).toBe(false);
        expect(isLegalCapableProduct(undefined)).toBe(false);
    });

    it('a komplete-valued firm row keeps BOTH capability flags (the K-8 defect)', () => {
        // Before K-3/K-8: ProductContext aliased 'komplete' → unified for
        // navigation, but tiers.ts's raw checks stripped both capabilities,
        // hiding Matters AND Properties from such a firm.
        expect(isPropertyCapable('komplete')).toBe(true);
        expect(isLegalCapable('komplete')).toBe(true);
        expect(isKomplete('komplete')).toBe(true);
        expect(isPropertyCapableProduct('komplete')).toBe(true);
        expect(isLegalCapableProduct('komplete')).toBe(true);
        const e = computeEntitlements({ product: 'komplete', billingPlan: 'Komplete' });
        expect(e.isLegalFirm).toBe(true);
        expect(e.isPropertyFirm).toBe(true);
        expect(e.isKompleteFirm).toBe(true);
    });
});

describe('2. Legal-only / property-only / unified entitlements (same plan, different products)', () => {
    const growth = { billingPlan: 'Growth' };

    it('Vega-only firm: legal surfaces on, property surfaces off', () => {
        const e = computeEntitlements({ ...growth, product: 'vega' });
        expect(e.isLegalFirm).toBe(true);
        expect(e.isPropertyFirm).toBe(false);
        expect(e.canUseResearchStudio).toBe(true);
        expect(e.canUseContractAnalyzer).toBe(true);
        expect(e.canUseCourtIntelligence).toBe(true);
        expect(e.canUseTenantPortal).toBe(false);
        expect(e.canUseEstateCommunity).toBe(false);
    });

    it('Atrium-only firm: property surfaces on, legal surfaces off', () => {
        const e = computeEntitlements({ ...growth, product: 'atrium' });
        expect(e.isPropertyFirm).toBe(true);
        expect(e.isLegalFirm).toBe(false);
        expect(e.canUsePropertyManager).toBe(true);
        expect(e.canUseTenantPortal).toBe(true);
        expect(e.canUseResearchStudio).toBe(false);
        expect(e.canUseRetainerAutoBilling).toBe(false);
        expect(e.canUseContractAnalyzer).toBe(false);
    });

    it('Unified firm: BOTH product surfaces (Komplete = Vega + Atrium at the same plan)', () => {
        const e = computeEntitlements({ ...growth, product: 'unified' });
        expect(e.isLegalFirm).toBe(true);
        expect(e.isPropertyFirm).toBe(true);
        expect(e.canUsePropertyManager).toBe(true);
        expect(e.canUseTenantPortal).toBe(true);
        expect(e.canUseResearchStudio).toBe(true);
        expect(e.canUseRetainerAutoBilling).toBe(true);
        expect(e.canUseContractAnalyzer).toBe(true);
    });

    it('the property-manager hybrid rule: Vega Pro+ unlocks property; Vega Core does not', () => {
        expect(computeEntitlements({ billingPlan: 'Core', product: 'vega' }).canUsePropertyManager).toBe(false);
        expect(computeEntitlements({ billingPlan: 'Growth', product: 'vega' }).canUsePropertyManager).toBe(false);
        expect(computeEntitlements({ billingPlan: 'Pro', product: 'vega' }).canUsePropertyManager).toBe(true);
        expect(computeEntitlements({ billingPlan: 'Komplete', product: 'vega' }).canUsePropertyManager).toBe(true);
    });
});

describe('3. Core-plan unified firms — the corrected behaviour', () => {
    // A unified firm on Core is the post-trial-expiry state (the cron reverts
    // subscriptionPlan to Core and clears the trial fields). The authoritative
    // model: BOTH product surfaces survive (property management is a surface,
    // not a tier perk — Atrium Core has it), but every plan-gated premium
    // feature locks exactly as it does for single-product Core firms, and the
    // SERVER-side limits are Core-depth — never unlimited.
    const coreUnified = { billingPlan: 'Core', product: 'unified' };

    it('keeps both product surfaces', () => {
        const e = computeEntitlements(coreUnified);
        expect(e.canUsePropertyManager).toBe(true); // surface, not perk
        expect(e.canUseContractAnalyzer).toBe(true); // standard on every plan
    });

    it('locks every Core-tier premium feature exactly like Vega/Atrium Core', () => {
        const e = computeEntitlements(coreUnified);
        expect(e.canUseAI).toBe(false);
        expect(e.canUseClientPortal).toBe(false);
        expect(e.canUseTenantPortal).toBe(false);
        expect(e.canUseResearchStudio).toBe(false);
        expect(e.canUseAdvancedBilling).toBe(false);
        expect(e.canUseReportGenerator).toBe(false);
        expect(e.canUseRetainerAutoBilling).toBe(false);
        expect(e.canUseAuditLogs).toBe(false);
        expect(e.maxUsers).toBe(1); // Core seat limit — NOT unlimited
    });

    it('server-side: a unified product alone NEVER grants unlimited limits (the revenue leak)', () => {
        // Before the fix, getTierLimitsForFirm treated ANY unified-product firm
        // as all-unlimited regardless of plan — the founderMetrics D5 leak.
        // (2026-12-22 commercial reset: Core = 20 units / 30 tenants.)
        const limits = getTierLimitsForFirm('Core', 'unified');
        expect(limits.maxUsers).toBe(1);              // Vega Core seats
        expect(limits.maxUnits).toBe(20);             // Atrium Core units
        expect(limits.maxActiveTenants).toBe(30);     // Atrium Core tenants
        expect(limits.maxActiveMatters).toBe(10);     // Vega Core matters
        expect(getMaxUsersForFirm('Core', 'unified')).toBe(1);
    });

    it('server-side: unified + Growth/Pro get that plan\u2019s depth on BOTH sides', () => {
        const growth = getTierLimitsForFirm('Growth', 'unified');
        expect(growth.maxUsers).toBe(5);              // Vega Growth seats
        expect(growth.maxUnits).toBe(60);             // Atrium Growth units
        expect(growth.maxActiveMatters).toBeNull();   // Vega Growth: unlimited matters
        const pro = getTierLimitsForFirm('Pro', 'unified');
        expect(pro.maxUsers).toBeNull();
        expect(pro.maxUnits).toBe(250);
    });

    it('server-side: only the Komplete/Enterprise plan is unlimited everything', () => {
        for (const plan of ['Komplete', 'Enterprise']) {
            const limits = getTierLimitsForFirm(plan, 'unified');
            expect(limits.maxUsers).toBeNull();
            expect(limits.maxUnits).toBeNull();
            expect(limits.maxActiveTenants).toBeNull();
            expect(limits.maxActiveMatters).toBeNull();
        }
        // ...for ANY product field (a Vega row billed Komplete paid the price)
        const vegaBilledKomplete = getTierLimitsForFirm('Komplete', 'vega');
        expect(vegaBilledKomplete.maxUsers).toBeNull();
    });

    it('display plan is honest: unified + Core shows Core, not the Enterprise brand', () => {
        expect(getDisplayPlan('Core', 'unified')).toBe('Core');
        expect(getDisplayPlan('Growth', 'unified')).toBe('Growth');
        // Entitled (or billed) Komplete/Enterprise keeps the Enterprise brand rule
        expect(getDisplayPlan('Komplete', 'unified')).toBe('Enterprise');
        expect(getDisplayPlan('Enterprise', 'unified')).toBe('Enterprise');
        expect(getDisplayPlan('Komplete', 'vega')).toBe('Enterprise');
    });
});

describe('4. Trial activation, expiry and downgrade paths', () => {
    it('activation: the trial plan grants entitlements while the window is open', () => {
        const e = computeEntitlements({
            billingPlan: 'Core',
            trialPlan: 'Komplete',
            trialEndsAt: FX_TRIAL_END,
            product: 'unified',
            now: FX_NOW,
        });
        expect(e.isOnTrial).toBe(true);
        expect(e.currentPlan).toBe('Komplete');
        expect(e.billingPlan).toBe('Core'); // billing basis unchanged
        expect(e.canUseAI).toBe(true);
        expect(e.canUsePropertyManager).toBe(true);
        expect(e.maxUsers).toBeNull();
    });

    it('expiry: entitlements fall back to the billing plan the moment the window closes', () => {
        const e = computeEntitlements({
            billingPlan: 'Core',
            trialPlan: 'Komplete',
            trialEndsAt: FX_TRIAL_EXPIRED,
            product: 'unified',
            now: FX_NOW,
        });
        expect(e.isOnTrial).toBe(false);
        expect(e.currentPlan).toBe('Core');
        expect(e.canUseAI).toBe(false);
        expect(e.maxUsers).toBe(1);
        // Surfaces survive expiry (product decides surfaces)
        expect(e.canUsePropertyManager).toBe(true);
    });

    it('downgrade: a Growth-trial unified firm lands on Core depth after expiry (frontend)', () => {
        const e = computeEntitlements({
            billingPlan: 'Core',
            trialPlan: 'Growth',
            trialEndsAt: FX_TRIAL_EXPIRED,
            product: 'unified',
            now: FX_NOW,
        });
        expect(e.currentPlan).toBe('Core');
        expect(e.canUseResearchStudio).toBe(false);
        expect(e.canUseClientPortal).toBe(false);
    });

    it('server-side: effectiveFirmPlan is trial-aware for the same firm record', () => {
        const trialing = { subscriptionPlan: 'Core', trialPlan: 'Komplete', trialEndsAt: TRIAL_END };
        expect(effectiveFirmPlan(trialing as any)).toBe('Komplete');
        const expired = { subscriptionPlan: 'Core', trialPlan: 'Komplete', trialEndsAt: TRIAL_EXPIRED };
        expect(effectiveFirmPlan(expired as any)).toBe('Core');
        const paid = { subscriptionPlan: 'Pro', trialPlan: null, trialEndsAt: null };
        expect(effectiveFirmPlan(paid as any)).toBe('Pro');
    });

    it('server-side: a firm trialing Komplete keeps unlimited limits for the window, then loses them', () => {
        const trialing = resolveTierLimitsForFirm({
            subscriptionPlan: 'Core', trialPlan: 'Komplete', trialEndsAt: TRIAL_END, product: 'unified',
        } as any);
        expect(trialing.maxUsers).toBeNull();
        expect(trialing.maxUnits).toBeNull();

        const expired = resolveTierLimitsForFirm({
            subscriptionPlan: 'Core', trialPlan: 'Komplete', trialEndsAt: TRIAL_EXPIRED, product: 'unified',
        } as any);
        expect(expired.maxUsers).toBe(1);
        expect(expired.maxUnits).toBe(20); // commercial reset 2026-12-22
    });
});

describe('client-state manipulation cannot grant entitlements', () => {
    it('every input combination that should NOT have a feature does not have it', () => {
        // A caller cannot get property manager without either a
        // property-capable product, Vega Pro+, or the Komplete plan —
        // no other argument combination grants it.
        const denials = [
            { billingPlan: 'Core', product: 'vega' },
            { billingPlan: 'Growth', product: 'vega' },
            { billingPlan: 'Core', product: 'legal' },
        ];
        for (const input of denials) {
            expect(computeEntitlements(input as any).canUsePropertyManager).toBe(false);
        }
    });

    it('the hydration default (product undefined) holds EVERY gate — fail closed (WP2/F-003)', () => {
        // 2026-12-25 (WP2/F-003): the old provisional-unified boot default
        // presented Komplete surfaces before the firm record landed. The
        // workspace itself is gated server-side (resolveProductSurfaceAccess
        // + ProductSurfaceGate), so an unresolved product now holds every
        // product-surface gate until the verified identity arrives. Nothing
        // wrong-product can flash during hydration.
        const e = computeEntitlements({ billingPlan: 'Core', product: undefined, now: NOW });
        expect(e.product).toBeNull();
        expect(e.isPropertyFirm).toBe(false);
        expect(e.isLegalFirm).toBe(false);
        expect(e.canUsePropertyManager).toBe(false);
        expect(e.canUseResearchStudio).toBe(false); // plan gate holds
        expect(e.canUseAI).toBe(false);
        expect(e.maxUsers).toBe(1);
    });

    it('unknown product spellings resolve to null and grant NO product surfaces (WP2/F-003)', () => {
        const e = computeEntitlements({ billingPlan: 'Core', product: 'garbage-value', now: NOW });
        // Fail closed: an unknown spelling is NEVER silently re-branded
        // unified (the old behaviour). Product-derived surfaces stay off.
        expect(e.product).toBeNull();
        expect(e.canUsePropertyManager).toBe(false);
        expect(e.canUseResearchStudio).toBe(false);   // plan gate holds
        expect(e.maxUsers).toBe(1);
    });
});

describe('12. Cross-product permissions — staffCanViewBilling', () => {
    it('Vega-only firms: Financials is admin/solo (firm billing is sensitive)', () => {
        expect(staffCanViewBilling({ role: 'Admin', isSolo: false, product: 'vega' })).toBe(true);
        expect(staffCanViewBilling({ role: 'Lawyer', isSolo: false, product: 'vega' })).toBe(false);
        expect(staffCanViewBilling({ role: 'Paralegal', isSolo: false, product: 'legal' })).toBe(false);
        expect(staffCanViewBilling({ role: 'Lawyer', isSolo: true, product: 'vega' })).toBe(true);
    });

    it('Atrium firms: Financials is the operational revenue hub — all team members', () => {
        expect(staffCanViewBilling({ role: 'Lawyer', isSolo: false, product: 'atrium' })).toBe(true);
        expect(staffCanViewBilling({ role: 'Paralegal', isSolo: false, product: 'property' })).toBe(true);
        expect(staffCanViewBilling({ role: 'Admin', isSolo: false, product: 'atrium' })).toBe(true);
    });

    it('Unified firms follow the property rule (rent ledger is operational for the whole team)', () => {
        expect(staffCanViewBilling({ role: 'Lawyer', isSolo: false, product: 'unified' })).toBe(true);
        expect(staffCanViewBilling({ role: 'Paralegal', isSolo: false, product: 'komplete' })).toBe(true);
    });
});

// ─── VOX ENTITLEMENT (owner direction, 2026-11-23) ────────────────────────────────
//
// Vox — voice capture, multi-speaker diarization and the hybrid Legal Pad —
// is a PRO feature: Free (Core / legacy Starter) AND Growth are locked;
// Pro, Enterprise and Komplete unlock it; a LIVE trial of any entitled
// plan unlocks it for the trial window (the 2026-11-23 move from Growth+
// to Pro+ matches the pricing matrix, where Vox is sold on the Pro card:
// "It should be in Pro, not in Growth anymore"). Both mirrors (frontend
// computeEntitlements and the convex tierLimits canUseVox the backend
// enforces with UPGRADE_REQUIRED_FOR_VOX) must agree.

describe('canUseVox — Vox is Pro-and-above on BOTH mirrors', () => {
    const entitled = ['Pro', 'Enterprise', 'Komplete'];
    const locked = ['Core', 'Starter', 'Growth', '', undefined as any, null];

    it.each(entitled)('unlocks Vox on the %s plan (frontend)', (plan) => {
        const e = computeEntitlements({ billingPlan: plan });
        expect(e.canUseVox).toBe(true);
        expect(e.checkFeatureAccess('vox')).toBe(true);
    });

    it.each(locked)('locks Vox on the %s plan (frontend)', (plan) => {
        const e = computeEntitlements({ billingPlan: plan });
        expect(e.canUseVox).toBe(false);
        expect(e.checkFeatureAccess('vox')).toBe(false);
    });

    it.each(entitled)('unlocks Vox on the %s plan (convex mirror)', (plan) => {
        expect(canUseVox(plan)).toBe(true);
    });

    it.each(['Core', 'Starter', 'Growth'])('locks Vox on the %s plan (convex mirror)', (plan) => {
        expect(canUseVox(plan)).toBe(false);
    });

    it('a LIVE Pro trial unlocks Vox (trial-aware, both mirrors)', () => {
        const future = Date.now() + 86_400_000;
        expect(computeEntitlements({ billingPlan: 'Core', trialPlan: 'Pro', trialEndsAt: future }).canUseVox).toBe(true);
        expect(canUseVox(effectiveFirmPlan({ subscriptionPlan: 'Core', trialPlan: 'Pro', trialEndsAt: future }))).toBe(true);
    });

    it('a LIVE Growth trial does NOT unlock Vox (Vox moved to Pro+, 2026-11-23)', () => {
        const future = Date.now() + 86_400_000;
        expect(computeEntitlements({ billingPlan: 'Core', trialPlan: 'Growth', trialEndsAt: future }).canUseVox).toBe(false);
        expect(canUseVox(effectiveFirmPlan({ subscriptionPlan: 'Core', trialPlan: 'Growth', trialEndsAt: future }))).toBe(false);
    });

    it('an EXPIRED Pro trial re-locks Vox (both mirrors)', () => {
        const past = Date.now() - 86_400_000;
        expect(computeEntitlements({ billingPlan: 'Core', trialPlan: 'Pro', trialEndsAt: past }).canUseVox).toBe(false);
        expect(canUseVox(effectiveFirmPlan({ subscriptionPlan: 'Core', trialPlan: 'Pro', trialEndsAt: past }))).toBe(false);
    });
});

// ── C-A (doc 05 §4 "VEGA", 2026-12-18): the Financials money hub ──────────────
// A PAYING Growth firm must never be locked out of its own money hub. The
// Financials lock is its own entitlement (Growth+ for Vega firms, always on
// for property-capable firms); `canUseAdvancedBilling` keeps meaning Pro+.
describe('canUseFinancials — the money hub opens at Growth for Vega firms (C-A)', () => {
    const vega = { product: 'vega' as const };

    it.each(['Core'] as const)('locks Financials only on the Free plan (%s) for a Vega firm', (plan) => {
        const e = computeEntitlements({ ...vega, billingPlan: plan });
        expect(e.canUseFinancials).toBe(false);
        expect(e.canUseAdvancedBilling).toBe(false); // advanced billing stays Pro+
    });

    it.each(['Growth', 'Pro', 'Enterprise'] as const)('opens Financials for a Vega firm on %s', (plan) => {
        const e = computeEntitlements({ ...vega, billingPlan: plan });
        expect(e.canUseFinancials).toBe(true);
        // Only Pro+ carries the ADVANCED billing surface — Growth gets the
        // hub, not the Pro-only advanced tier.
        expect(e.canUseAdvancedBilling).toBe(plan !== 'Growth');
    });

    it('property-capable firms (Atrium, Komplete) always have Financials — even on Core', () => {
        expect(computeEntitlements({ product: 'atrium', billingPlan: 'Core' }).canUseFinancials).toBe(true);
        expect(computeEntitlements({ product: 'unified', billingPlan: 'Core' }).canUseFinancials).toBe(true);
    });

    it('is trial-aware: a LIVE Growth trial opens the hub, an EXPIRED one re-locks it', () => {
        const future = Date.now() + 86_400_000;
        const past = Date.now() - 86_400_000;
        expect(computeEntitlements({ ...vega, billingPlan: 'Core', trialPlan: 'Growth', trialEndsAt: future }).canUseFinancials).toBe(true);
        expect(computeEntitlements({ ...vega, billingPlan: 'Core', trialPlan: 'Growth', trialEndsAt: past }).canUseFinancials).toBe(false);
    });
});

// ── C-A (doc 05 §2): the retainer gate agrees on BOTH mirrors ───────────────────
// The server used to disagree three ways: a unified firm on Core passed the
// server but failed the client; a Komplete plan on a vega product row passed
// the client but failed the server; trials resolved only on the client — so
// the toggle enabled and the server silently force-cleared it.
describe('canUseRetainerAutoBilling — one rule on the client AND the server (C-A)', () => {
    const future = Date.now() + 86_400_000;

    // Every product × plan cell must give the same answer on both mirrors.
    const products: Array<[string | undefined, string]> = [
        ['legal', 'Vega'], ['vega', 'Vega'], ['unified', 'Komplete'], ['komplete', 'Komplete'],
        ['property', 'Atrium'], ['atrium', 'Atrium'], ['sentry', 'Sentry'], [undefined, '(no product)'],
    ];
    const plans = ['Core', 'Growth', 'Pro', 'Enterprise', 'Komplete'];

    it.each(products)('product %s (%s): client and server agree for every plan', (product) => {
        for (const plan of plans) {
            const client = computeEntitlements({ product, billingPlan: plan }).canUseRetainerAutoBilling;
            const server = canUseRetainerAutoBillingServer(plan, product);
            expect(server, `server ${product}/${plan}`).toBe(client);
        }
    });

    it('the three historical drifts are closed', () => {
        // (1) Unified firm on Core: both say NO (the old server said yes).
        expect(canUseRetainerAutoBillingServer('Core', 'unified')).toBe(false);
        // (2) Komplete plan on a vega product row: both say YES (the old server said no).
        expect(canUseRetainerAutoBillingServer('Komplete', 'legal')).toBe(true);
        expect(computeEntitlements({ product: 'legal', billingPlan: 'Komplete' }).canUseRetainerAutoBilling).toBe(true);
        // (3) A live Growth trial: the trial-aware plan resolves on BOTH mirrors.
        const firm = { subscriptionPlan: 'Core', trialPlan: 'Growth', trialEndsAt: future, product: 'legal' };
        const resolved = effectiveFirmPlan(firm);
        expect(resolved).toBe('Growth');
        expect(canUseRetainerAutoBillingServer(resolved, firm.product)).toBe(true);
        expect(computeEntitlements({ product: 'legal', billingPlan: 'Core', trialPlan: 'Growth', trialEndsAt: future }).canUseRetainerAutoBilling).toBe(true);
    });

    it('the retainer mutation gate reads the shared rule (source contract)', () => {
        const src = readFileSync(resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..', 'convex/retainerBilling.ts'), 'utf8');
        expect(src).toContain('return canUseRetainerAutoBilling(effectiveFirmPlan(firm), firm.product);');
        expect(src).not.toContain('if (product === "unified") return true;');
    });
});

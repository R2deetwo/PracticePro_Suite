/**
 * entitlements — the ONE authoritative frontend interpretation of what a
 * firm can use (KOMPLETE unified-product integrity round, K-3).
 *
 * Before this module, the entitlement decision lived inline inside the
 * useFeatures hook and mixed two vocabularies:
 *   - the PLAN (Core/Growth/Pro/Enterprise/Komplete, trial-aware) decides
 *     the DEPTH of what is available (tier limits, premium gates);
 *   - the PRODUCT (vega/atrium/unified) decides which SURFACES exist.
 * Several backend gates (tierLimits, estateCommunity) and a second flag
 * engine (productConfig) re-derived the same answer with drifting rules —
 * the "split-brain" this round closes.
 *
 * THE AUTHORITATIVE MODEL (mirrored server-side in convex/tierLimits.ts):
 *   1. PRODUCT decides surfaces. Legal surfaces (Matters, Research,
 *      DraftPro, Retainer Billing) need a legal-capable product; property
 *      surfaces (Properties, rent ledger, service charges) need a
 *      property-capable product. A unified (Komplete) firm has BOTH.
 *   2. PLAN decides depth. Trial-aware: while trialEndsAt is in the future
 *      and trialPlan is set, the trial plan grants entitlements even though
 *      billingPlan stays Core.
 *   3. A unified firm on a non-Komplete plan (e.g. after trial expiry) is
 *      an inconsistent-but-tolerated state: it keeps BOTH product surfaces
 *      (property management is a surface, not a tier perk — Atrium Core
 *      has it) but every plan-gated premium feature locks exactly as it
 *      does for single-product firms on the same plan. The server applies
 *      the same plan to both dimension sets (seats/matters/storage per the
 *      Vega table; units/tenants/WhatsApp per the Atrium table).
 *   4. Only the Komplete plan (or Enterprise, its equivalent) confers
 *      "unlimited everything" — never the product field alone.
 *
 * This module is PURE: it takes primitives, returns decisions, and is
 * unit-tested (tests/unit/entitlements.test.ts). useFeatures is a thin
 * wrapper — client-side state manipulation cannot alter it because it
 * derives everything from the server-loaded firm/user records.
 */

import { SubscriptionPlan } from '../types';

// ─── Product normalization ───────────────────────────────────────────────────
// The backend accepts several product spellings (createFirm validator,
// fixProductMode's valid list, signup normalization all accept 'komplete';
// legacy rows may store 'sentry'). The canonical runtime values are
// 'vega' | 'atrium' | 'unified'. ProductContext aliases the same set; this
// module MUST agree with it so entitlements and UI surfaces never diverge
// (the K-8 interaction defect: ProductContext resolved 'komplete' →
// 'unified' for navigation, while the raw value reached useFeatures and
// stripped BOTH capability flags).
export type NormalizedProduct = 'vega' | 'atrium' | 'unified' | 'sentry' | 'shortlet';

const PRODUCT_ALIASES: Record<string, NormalizedProduct> = {
    vega: 'vega',
    legal: 'vega',
    atrium: 'atrium',
    property: 'atrium',
    // SENTRY STANDALONE PHASE 1 (S-ARCH-1): the sentry→atrium alias is
    // GONE — 'sentry' is a real product value (the standalone Sentry Access
    // organisation; docs/audits/2026-12-20-sentry-standalone-productisation-
    // audit.md §12). Legacy rows that already store 'sentry' now resolve to
    // the real product and keep every property-capable entitlement they had
    // under the alias (isPropertyFirm below includes 'sentry' — the alias
    // made them atrium-capable, and removing it must never strip a live
    // estate admin's surfaces).
    sentry: 'sentry',
    unified: 'unified',
    komplete: 'unified',
    // ATRIUM SHORTLET (ADR-0008 D1): resolves to ITSELF — the operator
    // workspace is its own product surface, never an atrium alias.
    shortlet: 'shortlet',
};

export function normalizeProduct(raw?: string | null): NormalizedProduct | null {
    // WP2/F-003 (Master Remediation Programme, 2026-12-25): FAIL CLOSED.
    // The hydration default was 'unified' — a missing or unknown product
    // silently presented Komplete capability while the firm record loaded
    // (the same fail-open class the server resolver carried). Now: an
    // absent/unknown value resolves to null; the capability helpers below
    // treat null as not-capable, and the workspace identity itself is
    // governed server-side by resolveProductSurfaceAccess (also fail-closed
    // now) + ProductSurfaceGate. A mounted workspace always holds a
    // server-verified product, so this only narrows the PRE-verdict window
    // — no wrong-product capability can flash during hydration.
    if (!raw) return null;
    return PRODUCT_ALIASES[String(raw).toLowerCase().trim()] ?? null;
}

export function isPropertyCapableProduct(raw?: string | null): boolean {
    const p = normalizeProduct(raw);
    if (!p) return false; // WP2/F-003: unresolved identity is not capable
    // 'sentry' is property-capable for LEGACY continuity: under the removed
    // alias every 'sentry' row was treated as atrium. The NEW standalone
    // journey routes Sentry organisations to their own admin surface
    // (/sentry/admin) — it does not need the Atrium workspace shell.
    return p === 'atrium' || p === 'unified' || p === 'sentry';
}

export function isLegalCapableProduct(raw?: string | null): boolean {
    const p = normalizeProduct(raw);
    if (!p) return false; // WP2/F-003: unresolved identity is not capable
    return p === 'vega' || p === 'unified';
}

// ─── Inputs ──────────────────────────────────────────────────────────────────

export interface EntitlementInput {
    /** The firm's actual subscription plan (billing basis). */
    billingPlan?: string | null;
    /** The plan being trialed, if any. */
    trialPlan?: string | null;
    /** Epoch ms when the trial ends. */
    trialEndsAt?: number | null;
    /** The firm's product field — any accepted spelling. */
    product?: string | null;
    /** The firm's add-on subscriptions (regulatoryCrossReference, estateCommunity, …). */
    subscriptionAddons?: any;
    /** Current time (injectable for tests). */
    now?: number;
}

export interface Entitlements {
    currentPlan: string;
    billingPlan: string;
    isOnTrial: boolean;
    trialPlan: string | null;
    trialEndsAt: number | null;
    product: NormalizedProduct | null;
    isPropertyFirm: boolean;
    isLegalFirm: boolean;
    isKompleteFirm: boolean;
    isGrowthOrAbove: boolean;
    isKompletePlan: boolean;

    canUseAI: boolean;
    canUseAutomation: boolean;
    canUseVox: boolean;
    canUseAdvancedReporting: boolean;
    canUsePropertyManager: boolean;
    canUseClientPortal: boolean;
    canUseTenantPortal: boolean;
    canUseCourtIntelligence: boolean;
    canUseAdvancedBilling: boolean;
    /** The Financials money hub (invoices, payments, receipts, reports).
     *  C-A (doc 05 §4 "VEGA", 2026-12-18): a PAYING Growth firm must not be
     *  locked out of its own money hub — Vega-only firms on Growth and above
     *  open Financials; Core (Free) stays locked, which is what its card now
     *  says. Property-capable firms (Atrium, Komplete) treat Financials as
     *  their operational revenue hub and never lock. `canUseAdvancedBilling`
     *  keeps its meaning: the Pro-and-above advanced billing surface. */
    canUseFinancials: boolean;
    canUseReportGenerator: boolean;
    canUseRetainerAutoBilling: boolean;
    canUseResearchStudio: boolean;
    canUseContractAnalyzer: boolean;
    canUseRegulatoryEngine: boolean;
    canAddUsers: boolean;
    canUseAuditLogs: boolean;
    canUseExternalCounsel: boolean;
    canUseAdvancedSecurity: boolean;
    canUseEstateCommunity: boolean;
    // ATRIUM SHORTLET keys (ADR-0008 D6). While pricing is unapproved these
    // resolve for shortlet-product firms only (internal dogfood); plan gating
    // activates with the pricing approval gate (shortletTiers.ts).
    canUseShortlet: boolean;
    canUseShortletOwnerStatements: boolean;
    canUseShortletBookingWidget: boolean;
    canUseShortletGuestPortal: boolean;
    estateCommunityStatus: string;
    estateCommunityTrialEndsAt: number | null;
    estateCommunityIncludedInPlan: boolean;
    maxUsers: number | null;
    supportLevel: string;
    checkFeatureAccess: (feature: string) => boolean;
}

/**
 * The single entitlement computation. Pure — same inputs, same outputs,
 * no React, no context. Everything the UI gates on comes from here.
 */
export function computeEntitlements(input: EntitlementInput): Entitlements {
    const now = input.now ?? Date.now();

    // ── Trial-aware plan resolution (billing stays Core during trials) ──
    const billingPlan = input.billingPlan || SubscriptionPlan.Core;
    const trialEndsAt = input.trialEndsAt ?? null;
    const trialPlan = input.trialPlan ?? null;
    const isOnTrial = !!(trialEndsAt && trialPlan && trialEndsAt > now);
    const plan = isOnTrial ? trialPlan : billingPlan;

    // ── Product surfaces (normalized — one vocabulary everywhere) ──
    const product = normalizeProduct(input.product);
    // 'sentry' is property-capable (legacy continuity under the removed
    // sentry→atrium alias — see isPropertyCapableProduct above).
    const isPropertyFirm = product === 'atrium' || product === 'unified' || product === 'sentry';
    // ATRIUM SHORTLET (ADR-0008 D1): NOT property-capable — the Shortlet
    // workspace never inherits the Atrium Estate surfaces.
    const isShortletFirm = product === 'shortlet';
    const isLegalFirm = product === 'vega' || product === 'unified';
    const isKompleteFirm = product === 'unified';

    // ── Plan hierarchy ──
    const isCore = plan === SubscriptionPlan.Core;
    const isGrowth = plan === SubscriptionPlan.Growth;
    const isPro = plan === SubscriptionPlan.Pro;
    const isEnterprise = plan === SubscriptionPlan.Enterprise;
    const isKompletePlan = plan === SubscriptionPlan.Komplete;

    const isGrowthOrAbove = isGrowth || isPro || isEnterprise || isKompletePlan;
    const isProOrAbove = isPro || isEnterprise || isKompletePlan;
    const isEnterpriseOrAbove = isEnterprise || isKompletePlan;

    // ── The property-manager hybrid rule (unchanged semantics, documented) ──
    // Atrium/Unified firms: property management is a product SURFACE — every
    // plan includes it (depth limited by the plan's unit/tenant limits).
    // Vega Pro+: unlocks property management as a cross-sell feature.
    // The Komplete plan: always unlocked.
    const canUsePropertyManager =
        isPropertyFirm
        || isProOrAbove
        || isKompletePlan;

    const addons = input.subscriptionAddons || {};
    const regulatoryActive = addons.regulatoryCrossReference?.status === 'active';
    const regulatoryTrial =
        addons.regulatoryCrossReference?.status === 'trial' &&
        addons.regulatoryCrossReference?.trialEndsAt > now;
    const estateActive = addons.estateCommunity?.status === 'active';
    const estateTrial =
        addons.estateCommunity?.status === 'trial' &&
        addons.estateCommunity?.trialEndsAt > now;

    const canUseRegulatoryEngine = isLegalFirm && (isEnterpriseOrAbove || regulatoryActive || regulatoryTrial);
    const canUseEstateCommunity = isPropertyFirm && (isProOrAbove || estateActive || estateTrial);

    // ATRIUM SHORTLET (ADR-0008 D6): a Shortlet-product firm gets the complete
    // core loop while pricing is unapproved (internal dogfood). The plan gate
    // becomes real with SHORTLET_PRICING_APPROVED — the server enforces it.
    const canUseShortlet = isShortletFirm;
    const canUseShortletOwnerStatements = isShortletFirm;
    const canUseShortletBookingWidget = isShortletFirm;
    const canUseShortletGuestPortal = isShortletFirm;

    const entitlements: Entitlements = {
        currentPlan: plan,
        billingPlan,
        isOnTrial,
        trialPlan: isOnTrial ? trialPlan : null,
        trialEndsAt: isOnTrial ? trialEndsAt : null,
        product,
        isPropertyFirm,
        isLegalFirm,
        isKompleteFirm,
        isGrowthOrAbove,
        isKompletePlan,

        canUseAI: isGrowthOrAbove,
        canUseAutomation: isEnterpriseOrAbove,
        // VOX (owner direction, 2026-11-23): voice capture, multi-speaker
        // diarization and the hybrid Legal Pad are PRO AND ABOVE —
        // Pro / Enterprise / Komplete (a live trial of any of those
        // counts). Vox is sold as a Pro feature on the pricing matrix
        // ("It should be in Pro, not in Growth anymore") and the gate
        // now matches. Mirrors convex/tierLimits.ts canUseVox, which the
        // backend enforces on every Vox action (UPGRADE_REQUIRED_FOR_VOX).
        canUseVox: isProOrAbove,
        canUseAdvancedReporting: isProOrAbove,
        canUsePropertyManager,
        canUseClientPortal: isGrowthOrAbove,
        canUseTenantPortal: isGrowthOrAbove && isPropertyFirm,
        canUseCourtIntelligence: isGrowthOrAbove && isLegalFirm,
        canUseAdvancedBilling: isProOrAbove,
        canUseFinancials: isPropertyFirm || isGrowthOrAbove,
        canUseReportGenerator: isGrowthOrAbove,
        canUseRetainerAutoBilling: isLegalFirm && isGrowthOrAbove,
        canUseResearchStudio: isLegalFirm && isGrowthOrAbove,
        canUseContractAnalyzer: isLegalFirm,
        canUseRegulatoryEngine,
        canAddUsers: isGrowthOrAbove,
        canUseAuditLogs: isEnterpriseOrAbove,
        canUseExternalCounsel: isEnterpriseOrAbove,
        canUseAdvancedSecurity: isEnterpriseOrAbove,
        canUseEstateCommunity,
        canUseShortlet,
        canUseShortletOwnerStatements,
        canUseShortletBookingWidget,
        canUseShortletGuestPortal,
        estateCommunityStatus: addons.estateCommunity?.status || 'none',
        estateCommunityTrialEndsAt: addons.estateCommunity?.trialEndsAt || null,
        estateCommunityIncludedInPlan: isPropertyFirm && isProOrAbove,
        maxUsers: isEnterpriseOrAbove || isKompletePlan ? null : (isProOrAbove ? null : (isGrowth ? 5 : 1)),
        supportLevel: isEnterprise
            ? 'Dedicated Account Manager'
            : (isKompletePlan ? 'Priority Phone & Email'
            : (isPro ? 'Priority Email' : 'Standard')),

        checkFeatureAccess: (feature: string) => {
            switch (feature) {
                case 'ai': return isGrowthOrAbove;
                case 'vox': return isProOrAbove;
                case 'automation': return isEnterpriseOrAbove;
                case 'team': return isGrowthOrAbove;
                case 'bi': return isProOrAbove;
                case 'property': return canUsePropertyManager;
                case 'research': return isLegalFirm;
                case 'researchStudio': return isLegalFirm && isGrowthOrAbove;
                case 'audit': return isEnterpriseOrAbove;
                case 'security': return isEnterpriseOrAbove;
                case 'clientPortal': return isGrowthOrAbove;
                case 'tenantPortal': return isGrowthOrAbove && isPropertyFirm;
                case 'courtIntelligence': return isGrowthOrAbove && isLegalFirm;
                case 'advancedBilling': return isProOrAbove;
                case 'reportGenerator': return isGrowthOrAbove;
                case 'externalCounsel': return isEnterpriseOrAbove;
                case 'retainerAutoBilling': return isLegalFirm && isGrowthOrAbove;
                case 'contractAnalyzer': return isLegalFirm;
                case 'regulatoryEngine': return canUseRegulatoryEngine;
                case 'estateCommunity': return canUseEstateCommunity;
                case 'shortlet': return canUseShortlet;
                case 'shortletOwnerStatements': return canUseShortletOwnerStatements;
                case 'shortletBookingWidget': return canUseShortletBookingWidget;
                case 'shortletGuestPortal': return canUseShortletGuestPortal;
                default: return true;
            }
        },
    };

    // isCore referenced for parity with the original hook computation
    void isCore;
    return entitlements;
}

// ─── Cross-product role permissions (K-3 / required test 12) ────────────────
//
// Financials visibility for staff. The split that existed:
//   - Vega-only firms: firm billing/profitability is sensitive → admin/solo.
//   - Atrium firms: Financials is the operational revenue hub (rent ledger,
//     service charges, payment proofs, reconciliation) every team member
//     works in → all team members.
// A UNIFIED firm is half property business: its rent ledger and service
// charges are exactly the operational surfaces the Atrium rule exists for,
// so unified firms follow the property rule. (Firm-management actions stay
// admin-only in usePermissions; this only decides the Financials VIEW.)
export function staffCanViewBilling(input: {
    role: string;
    isSolo: boolean;
    /** The firm's product field — any accepted spelling. */
    product?: string | null;
}): boolean {
    if (input.isSolo) return true;
    if (input.role === 'Admin') return true;
    return isPropertyCapableProduct(input.product);
}

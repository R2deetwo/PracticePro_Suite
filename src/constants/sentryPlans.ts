/**
 * src/constants/sentryPlans.ts — the app-side PRESENTATION of the Sentry plan
 * catalogue (Sentry standalone productisation Phase 4, 2026-12-20).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The single source of truth for a Sentry plan's price + limits is
 * convex/sentryTiers.ts (S-ARCH-2). This module re-exports that catalogue —
 * the same pattern src/constants/addons.ts uses for convex/addonCatalog — and
 * adds ONLY presentation helpers (naira formatting, dimension labels).
 *
 * RULE (pinned by tests): this file must never declare a Sentry price, an
 * annual figure, or a tier dimension of its own. Every number a public
 * surface shows is read from the catalogue, so a price change has exactly
 * one home and can never drift between the backend and the website.
 *
 * Annual prices deliberately do not exist here: S-DEC-5 keeps Sentry
 * monthly-only until annual unit economics are measured, so no surface may
 * invent an annual figure or an annual discount.
 */
import {
    SENTRY_TIERS,
    SENTRY_PUBLISHED_TIERS,
    SENTRY_PURCHASABLE_PLAN_NAMES,
    sentryTierForPlan,
    expectedSentryPlanAmount,
    isSentryPlanName,
    sentryTierRank,
} from '../../convex/sentryTiers';
import type { SentryTierDef, SentryTierDimensions, SentryTierId } from '../../convex/sentryTiers';

export {
    SENTRY_TIERS,
    SENTRY_PUBLISHED_TIERS,
    SENTRY_PURCHASABLE_PLAN_NAMES,
    sentryTierForPlan,
    expectedSentryPlanAmount,
    isSentryPlanName,
    sentryTierRank,
};
export type { SentryTierDef, SentryTierDimensions, SentryTierId };

/** Naira formatting for a catalogue price (the figure comes from the tier). */
export const formatSentryNgn = (n: number): string => `\u20A6${n.toLocaleString('en-NG')}`;

/** '<formatted price> / month' — the one billing interval the catalogue carries. */
export function sentryPlanPriceLabel(tier: SentryTierDef): string {
    return tier.priceNgn === null ? 'Custom quote' : `${formatSentryNgn(tier.priceNgn)} / month`;
}

/** The catalogue order of the comparison columns (Enterprise last). */
export const SENTRY_COMPARISON_ORDER: SentryTierId[] = ['starter', 'growth', 'pro', 'enterprise'];

/** A dimension's display value — null means the tier does not cap it. */
export function sentryDimensionLabel(
    tier: SentryTierDef,
    key: keyof SentryTierDimensions,
): string {
    const value = tier.dimensions[key];
    if (value === null || value === undefined) return 'Unlimited';
    if (key === 'reusablePasses') return value === 'included' ? 'Included' : 'Single entry';
    if (key === 'retentionDays') return `${value} days`;
    return String(value);
}

/**
 * The comparison table's row definitions — labels and the dimension each row
 * reads. The VALUES always come from the tier definition; this list only says
 * which dimension each row displays and how it is captioned.
 */
export const SENTRY_COMPARISON_ROWS: Array<{
    id: string;
    label: string;
    hint: string;
    kind: 'dimension' | 'flag';
    key: string;
}> = [
    { id: 'estates', label: 'Facilities', hint: 'Estates or sites you can stand up', kind: 'dimension', key: 'estates' },
    { id: 'gates', label: 'Gates', hint: 'Active gatehouse stations', kind: 'dimension', key: 'gates' },
    { id: 'admin', label: 'Admin seats', hint: 'Organisation administrators', kind: 'dimension', key: 'adminAccounts' },
    { id: 'security', label: 'Security-personnel seats', hint: 'CSO and supervisor shift accounts', kind: 'dimension', key: 'securityPersonnelAccounts' },
    { id: 'units', label: 'Units under management', hint: 'Roster tenancies across all facilities', kind: 'dimension', key: 'units' },
    { id: 'retention', label: 'Gate-log retention', hint: 'Maximum retention window the plan allows', kind: 'dimension', key: 'retentionDays' },
    { id: 'passes', label: 'Multi-entry passes', hint: 'Reusable visitor passes', kind: 'dimension', key: 'reusablePasses' },
    { id: 'walkins', label: 'Walk-in gate flow', hint: 'Record an unannounced visitor at the gate', kind: 'flag', key: 'walkIns' },
    { id: 'webhooks', label: 'Outbound gate-event webhooks', hint: 'Push gate events to an external system', kind: 'flag', key: 'webhooks' },
];

/** Value cell for a comparison row (flags render Included/Not included). */
export function sentryComparisonCellValue(tier: SentryTierDef, row: (typeof SENTRY_COMPARISON_ROWS)[number]): string {
    if (row.kind === 'flag') {
        const flags = tier.flags as unknown as Record<string, boolean>;
        return flags[row.key] ? 'Included' : 'Not included';
    }
    return sentryDimensionLabel(tier, row.key as keyof SentryTierDimensions);
}

/**
 * The comparison table's tier columns, in catalogue order. Enterprise has no
 * published price — its cell reads "Custom" and never invents a figure.
 */
export const SENTRY_COMPARISON_TIERS: SentryTierDef[] = SENTRY_COMPARISON_ORDER
    .map((id) => SENTRY_TIERS[id]);

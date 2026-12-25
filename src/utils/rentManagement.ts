/**
 * rentManagement — the single answer to "does this firm collect rent here?"
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS (property-management scope, 2026-12-18):
 * Not every estate manager collects rent. Three legitimate arrangements
 * exist in the field and the app must not force the rent workflow onto any
 * of them:
 *
 *   A. Full property management  — the manager collects rent (and service
 *      charges) on the landlord's behalf.
 *   B. Estate / facilities only  — the manager runs shared services and
 *      service charges; rent is collected separately by the landlord or
 *      another agent.
 *   C. Mixed                     — rent is collected for some units and not
 *      for others inside the same property.
 *
 * The property-level `rentCollectionMode` field already carried A and B
 * ('Full (Collect Rent)' / 'Management Only (No Rent)'). This module EXTENDS
 * that existing setting with the third arrangement instead of inventing a
 * parallel configuration:
 *
 *   - 'Mixed (Varies by Unit)' opts a property into per-unit decisions.
 *   - A unit then carries `rentalDetails.rentManagement` = 'managed' |
 *     'not_managed'. A unit with no override in a mixed property is treated
 *     as NOT managed — rent is never billed unless somebody said so.
 *   - Outside mixed mode the unit override is ignored, so a property-level
 *     choice can never be silently contradicted by a stale unit field.
 *
 * The decision is PURE and shared by the client (unit health, resident
 * panels, forms) and the server (billing, automation, tenancy writes). The
 * server keeps its own copy of the same three rules in
 * convex/tenancyLifecycle.ts because Convex functions bundle separately;
 * tests pin both copies to the same truth.
 */

export const RENT_MODE_FULL = 'Full (Collect Rent)' as const;
export const RENT_MODE_ESTATE_ONLY = 'Management Only (No Rent)' as const;
export const RENT_MODE_MIXED = 'Mixed (Varies by Unit)' as const;

export type RentCollectionMode = typeof RENT_MODE_FULL | typeof RENT_MODE_ESTATE_ONLY | typeof RENT_MODE_MIXED;

export const RENT_COLLECTION_MODES: readonly RentCollectionMode[] = [
    RENT_MODE_FULL,
    RENT_MODE_ESTATE_ONLY,
    RENT_MODE_MIXED,
];

export type RentScope = 'full' | 'estate_only' | 'mixed';
export type UnitRentOverride = 'managed' | 'not_managed';

export interface RentManagementDecision {
    /** Whether this firm bills and collects rent for this unit. */
    managed: boolean;
    /** Which of the three arrangements applies. */
    scope: RentScope;
    /** The unit-level override in a mixed property (null outside mixed mode). */
    unitOverride: UnitRentOverride | null;
    /** The raw property-level mode (null on legacy rows). */
    mode: RentCollectionMode | null;
}

/** Normalize any stored mode string; unknown/absent → Full (legacy default). */
export function normalizeRentMode(value: unknown): RentCollectionMode {
    const s = String(value ?? '').trim();
    if (s === RENT_MODE_ESTATE_ONLY) return RENT_MODE_ESTATE_ONLY;
    if (s === RENT_MODE_MIXED) return RENT_MODE_MIXED;
    return RENT_MODE_FULL;
}

/** Read a unit's override without trusting the stored shape. */
export function unitRentOverride(unit: any): UnitRentOverride | null {
    const raw = String((unit as any)?.rentalDetails?.rentManagement ?? '').trim();
    if (raw === 'managed') return 'managed';
    if (raw === 'not_managed') return 'not_managed';
    return null;
}

/**
 * The one decision function. Never throws, never reads the ledger — the
 * ledger stores the decision that was in force when the tenancy was signed
 * (tenancies.rentManaged) and that snapshot wins for historical rows.
 */
export function resolveRentManagement(property: any, unit: any): RentManagementDecision {
    const mode = normalizeRentMode((property as any)?.rentCollectionMode);
    if (mode === RENT_MODE_ESTATE_ONLY) {
        return { managed: false, scope: 'estate_only', unitOverride: null, mode };
    }
    if (mode === RENT_MODE_MIXED) {
        const override = unitRentOverride(unit);
        return {
            managed: override === 'managed',
            scope: 'mixed',
            unitOverride: override,
            mode,
        };
    }
    return { managed: true, scope: 'full', unitOverride: null, mode };
}

/** Convenience wrapper for call sites that only need the boolean. */
export function rentManagedFor(property: any, unit: any): boolean {
    return resolveRentManagement(property, unit).managed;
}

/** Frequency label → calendar months per billing period (mirrors leaseTimeline). */
export function monthsForFrequency(freq: unknown): number {
    const f = String(freq ?? '').toLowerCase();
    if (!f) return 12;
    if (f.includes('bi') || f.includes('6-month') || f.includes('semi')) return 6;
    if (f.includes('year') || f.includes('annual')) return 12;
    if (f.includes('quarter')) return 3;
    if (f.includes('month')) return 1;
    return 12;
}

export interface RentPeriodWindow {
    /** Inclusive period start (ms). */
    startMs: number;
    /** Inclusive period end (ms). */
    endMs: number;
    /** Statement label, e.g. "Nov 2026" or "27 Nov 2025 → 26 Nov 2026". */
    label: string;
    /** The rent due for this period (the stored per-period amount). */
    amount: number;
}

const DAY_MS = 86_400_000;

function parseDay(value: unknown): number | null {
    const s = String(value ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    const t = Date.parse(`${s}T00:00:00Z`);
    return Number.isFinite(t) ? t : null;
}

function addMonths(dayMs: number, months: number): number {
    const d = new Date(dayMs);
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + months);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
    return d.getTime();
}

function shortDate(dayMs: number): string {
    const d = new Date(dayMs);
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * The billing-period windows for one lease, derived from the lease terms —
 * the same cadence math the Units tab timeline uses. This is the fix for the
 * "₦2,800,000 annual rent" defect: the statement used to raise one rent line
 * per CALENDAR MONTH using the annual amount, so an annual lease showed two
 * full annual charges inside a two-month window. One charge per billing
 * period, clamped to the lease term, is the rule.
 *
 * Rules:
 *   - monthly → one window per month; quarterly → 3; half-yearly → 6;
 *     annually → 12. The stored rent amount is the PER-PERIOD amount.
 *   - windows start at the lease start and never extend past the lease end.
 *   - only windows intersecting [fromMs, toMs] are returned.
 *   - a lease with no start date or a zero amount yields no windows (rent is
 *     never invented).
 */
export function rentPeriodWindows(args: {
    leaseStart: unknown;
    leaseEnd?: unknown;
    rentAmount: number;
    rentFrequency?: unknown;
    fromMs: number;
    toMs: number;
}): RentPeriodWindow[] {
    const amount = Number(args.rentAmount) || 0;
    const start = parseDay(args.leaseStart);
    if (!start || amount <= 0) return [];
    const leaseEnd = parseDay(args.leaseEnd);
    const months = monthsForFrequency(args.rentFrequency);
    const out: RentPeriodWindow[] = [];

    for (let k = 0; k < 600; k++) {
        const periodStart = addMonths(start, k * months);
        if (leaseEnd && periodStart > leaseEnd) break;
        const rawEnd = addMonths(periodStart, months) - DAY_MS;
        const periodEnd = leaseEnd ? Math.min(rawEnd, leaseEnd) : rawEnd;
        if (periodStart > args.toMs) break;
        if (periodEnd < args.fromMs) continue;

        const label = months === 1
            ? `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][new Date(periodStart).getUTCMonth()]} ${new Date(periodStart).getUTCFullYear()}`
            : `${shortDate(periodStart)} → ${shortDate(periodEnd)}`;
        out.push({ startMs: periodStart, endMs: periodEnd, label, amount });
        if (leaseEnd && periodEnd >= leaseEnd) break;
        if (!leaseEnd && periodStart > args.toMs) break;
    }
    return out;
}

/** True when [aStart, aEnd] and [bStart, bEnd] overlap (inclusive bounds). */
export function periodsOverlap(
    aStart: number,
    aEnd: number | null,
    bStart: number,
    bEnd: number | null
): boolean {
    const aLast = aEnd ?? Number.MAX_SAFE_INTEGER;
    const bLast = bEnd ?? Number.MAX_SAFE_INTEGER;
    return aStart <= bLast && bStart <= aLast;
}

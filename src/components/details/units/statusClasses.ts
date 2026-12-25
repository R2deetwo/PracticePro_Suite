/**
 * statusClasses — the shared soft occupancy-chip palette (unchanged
 * vocabulary from the old card, minus the keyline washes).
 *
 * Phase 2 (brief §7): the TENANCY dimension gets its own badge vocabulary.
 * Amber for missing/unverified ("Not recorded" is missing information, never
 * a confirmed breach); red is reserved for the confirmed expired condition.
 */
import type { TenancyDim } from './useUnitHealth';

export const STATUS_CLASS: Record<string, string> = {
    'Occupied': 'bg-green-50 text-green-700 border-green-200 dark:bg-green-900/20 dark:text-green-400 dark:border-green-800',
    'Vacant': 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-600',
    'Maintenance': 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/20 dark:text-amber-400 dark:border-amber-800',
    'Listed': 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/20 dark:text-blue-400 dark:border-blue-800',
};

export const TENANCY_LABEL: Record<TenancyDim, string> = {
    active: 'Tenancy active',
    expiring: 'Expiring soon',
    expired: 'Lease expired',
    not_recorded: 'Not recorded',
};

export const TENANCY_CLASS: Record<TenancyDim, string> = {
    active: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/20 dark:text-emerald-400 dark:border-emerald-800',
    expiring: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/20 dark:text-amber-400 dark:border-amber-800',
    expired: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-900/20 dark:text-rose-400 dark:border-rose-800',
    not_recorded: 'bg-amber-50/70 text-amber-700 border-amber-300 dark:bg-amber-900/20 dark:text-amber-400 dark:border-amber-700',
};

/** The tooltip line each tenancy badge carries (readable labels + icons rule). */
export const TENANCY_HINT: Record<TenancyDim, string> = {
    active: 'Tenancy ledger active — lease within its term',
    expiring: 'Lease past 75% of its term — statutory notice window compressed',
    expired: 'Lease end date passed with the resident in place — review the tenancy',
    not_recorded: 'No tenancy-ledger row for this unit yet — record the tenancy',
};

/**
 * Phase 3 (brief §9c, missing ≠ overdue): the service-charge badge vocabulary
 * for the detail band's Financial Overview. `no_record` is NEUTRAL — periods
 * with no demand record are missing information, never a red overdue claim;
 * red stays reserved for a RECORDED demand past due. `partial` is amber —
 * money is in, the remainder is owed.
 */
export type ScBadgeState = 'clear' | 'due' | 'overdue' | 'partial' | 'no_record';

export const SC_BADGE_LABEL: Record<ScBadgeState, string> = {
    clear: 'Clear',
    due: 'Due',
    overdue: 'Overdue',
    partial: 'Partial',
    no_record: 'No record',
};

export const SC_BADGE_CLASS: Record<ScBadgeState, string> = {
    clear: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
    due: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
    overdue: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400',
    partial: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
    no_record: 'bg-slate-100 text-slate-600 dark:bg-zinc-700 dark:text-zinc-300',
};

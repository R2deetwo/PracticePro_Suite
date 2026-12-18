/**
 * residentAttention — the Residents "who needs me next?" brain (owner
 * request 2026-12-18: "some visual cues that will let the user know what
 * action to take… intelligent enough for someone to easily breeze through
 * and address residents on the fly").
 *
 * PURE module: no React, no Convex — a directory row in, named flags and
 * a deterministic attention score out. The UI renders the chips; the
 * tests pin the semantics.
 *
 * What counts as attention (each flag names the action a manager takes):
 *   - balanceDue     → collect (outstanding service-charge amount > 0)
 *   - defaulters     → follow up on flagged defaulter charges
 *   - openTickets    → dispatch/chase maintenance (with the AGE of the
 *                      oldest open ticket — "been there for a while" is
 *                      the actionable part, not just the count)
 *   - leaseExpired   → renew or vacate NOW (lease end date in the past on
 *                      an active tenancy)
 *   - leaseEndingSoon→ start renewal conversations (≤60 days to end date)
 *   - leaseDatesMissing → review the tenancy (active lease with no dates
 *                      recorded — the ledger row was backfilled from a
 *                      unit record without lease windows)
 *   - noPortalAccount → invite the resident to the portal (self-service
 *                      dues/maintenance reduce the office's queue)
 */

export interface ResidentOutstanding {
    amount: number;
    charges: number;
    unpaid: number;
    partial: number;
    paid: number;
    defaulters: number;
}

export interface ResidentDirectoryLike {
    active: boolean;
    outstanding?: ResidentOutstanding | null;
    openMaintenance?: { count: number; oldestDays: number | null } | null;
    totals?: { tenancies: number; maintenanceCount?: number };
    currentTenancy?: {
        startDate?: string | null;
        endDate?: string | null;
        rentAmount?: number | null;
    } | null;
    hasPortalAccount?: boolean;
}

export interface AttentionFlags {
    balanceDue: boolean;
    balanceAmount: number;
    defaulters: boolean;
    openTickets: boolean;
    openTicketCount: number;
    oldestTicketDays: number | null;
    ticketAged: boolean;
    leaseExpired: boolean;
    leaseEndingSoon: boolean;
    leaseDatesMissing: boolean;
    noPortalAccount: boolean;
}

export const LEASE_ENDING_SOON_DAYS = 60;
/** A ticket open longer than this is "been there for a while". */
export const AGED_TICKET_DAYS = 14;

const DAY_MS = 86_400_000;

const toTime = (v: string | null | undefined): number | null => {
    if (!v) return null;
    const t = Date.parse(String(v));
    return Number.isNaN(t) ? null : t;
};

/**
 * Compute the named attention flags for one directory row. `now` is
 * injectable for deterministic tests (defaults to the real clock).
 */
export function attentionFlags(r: ResidentDirectoryLike, now: number = Date.now()): AttentionFlags {
    const outstanding = r.outstanding ?? null;
    const balanceAmount = Math.max(0, Number(outstanding?.amount ?? 0) || 0);
    const open = r.openMaintenance ?? null;
    const openTicketCount = Math.max(0, Number(open?.count ?? 0) || 0);
    const oldestTicketDays = openTicketCount > 0 && open?.oldestDays != null && Number.isFinite(open.oldestDays)
        ? Math.max(0, open.oldestDays)
        : null;

    // Lease windows — only meaningful on an ACTIVE tenancy; a past
    // resident's stale end date is history, not an action.
    const endT = r.active ? toTime(r.currentTenancy?.endDate ?? null) : null;
    const startT = r.active ? toTime(r.currentTenancy?.startDate ?? null) : null;
    const daysToEnd = endT !== null ? Math.ceil((endT - now) / DAY_MS) : null;
    const leaseExpired = daysToEnd !== null && daysToEnd < 0;
    const leaseEndingSoon = daysToEnd !== null && daysToEnd >= 0 && daysToEnd <= LEASE_ENDING_SOON_DAYS;
    // An active lease with NEITHER window recorded cannot be scheduled,
    // renewed or enforced — the "review tenancy" state the unit cards show.
    const leaseDatesMissing = r.active === true && endT === null && startT === null;

    return {
        balanceDue: balanceAmount > 0,
        balanceAmount,
        defaulters: (Number(outstanding?.defaulters ?? 0) || 0) > 0,
        openTickets: openTicketCount > 0,
        openTicketCount,
        oldestTicketDays,
        ticketAged: oldestTicketDays !== null && oldestTicketDays > AGED_TICKET_DAYS,
        leaseExpired,
        leaseEndingSoon,
        leaseDatesMissing,
        noPortalAccount: r.active === true && r.hasPortalAccount === false,
    };
}

/** True when at least one action-flag fires — drives the roster filter. */
export function hasAttention(flags: AttentionFlags): boolean {
    return (
        flags.balanceDue ||
        flags.defaulters ||
        flags.openTickets ||
        flags.leaseExpired ||
        flags.leaseEndingSoon ||
        flags.leaseDatesMissing ||
        flags.noPortalAccount
    );
}

/**
 * Deterministic "who first" score — HIGHER means act sooner. Weights are
 * monotone and simple so the order is explainable:
 *   expired lease (3) > defaulter charges (2.5) > balance due (2) >
 *   aged ticket (2) > any open ticket (1) > ending soon (1) >
 *   missing dates (0.5) > no portal (0.25). Ties break on the larger
 *   money amount, then the older ticket.
 */
export function attentionScore(r: ResidentDirectoryLike, now: number = Date.now()): number {
    const f = attentionFlags(r, now);
    let score = 0;
    if (f.leaseExpired) score += 3;
    if (f.defaulters) score += 2.5;
    if (f.balanceDue) score += 2;
    if (f.ticketAged) score += 2;
    else if (f.openTickets) score += 1;
    if (f.leaseEndingSoon) score += 1;
    if (f.leaseDatesMissing) score += 0.5;
    if (f.noPortalAccount) score += 0.25;
    // Deterministic tie-breakers (bounded so they never outrank a weight).
    score += Math.min(f.balanceAmount / 1_000_000_000, 0.1);
    score += f.oldestTicketDays !== null ? Math.min(f.oldestTicketDays / 10_000, 0.1) : 0;
    return score;
}

/** The chips a roster row renders, in display order (label + tone). */
export type AttentionChipTone = 'danger' | 'warning' | 'neutral';

export interface AttentionChip {
    key: string;
    label: string;
    tone: AttentionChipTone;
}

export function attentionChips(r: ResidentDirectoryLike, now: number = Date.now()): AttentionChip[] {
    const f = attentionFlags(r, now);
    const chips: AttentionChip[] = [];
    if (f.leaseExpired) chips.push({ key: 'leaseExpired', label: 'Lease expired — renew or vacate', tone: 'danger' });
    if (f.balanceDue) {
        chips.push({
            key: 'balanceDue',
            label: f.defaulters ? 'Balance due · defaulter charge' : 'Balance due',
            tone: 'danger',
        });
    }
    if (f.openTickets) {
        chips.push({
            key: 'openTickets',
            label: f.ticketAged && f.oldestTicketDays !== null
                ? `${f.openTicketCount} open ticket${f.openTicketCount === 1 ? '' : 's'} · oldest ${f.oldestTicketDays}d`
                : `${f.openTicketCount} open ticket${f.openTicketCount === 1 ? '' : 's'}`,
            tone: f.ticketAged ? 'danger' : 'warning',
        });
    }
    if (f.leaseEndingSoon) chips.push({ key: 'leaseEndingSoon', label: `Lease ends within ${LEASE_ENDING_SOON_DAYS}d — start renewal`, tone: 'warning' });
    if (f.leaseDatesMissing) chips.push({ key: 'leaseDatesMissing', label: 'Lease dates missing — review tenancy', tone: 'warning' });
    if (f.noPortalAccount) chips.push({ key: 'noPortalAccount', label: 'No portal account — invite', tone: 'neutral' });
    return chips;
}

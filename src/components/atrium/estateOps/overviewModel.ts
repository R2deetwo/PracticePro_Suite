/**
 * overviewModel — the Operational Overview's pure derivation layer
 * (Command Centre Phase 2, estate-ops audit §6 "Operational Overview" +
 * §7.3). The Convex query returns RAW counters; this module maps them onto
 * the five indicator buckets and the Priority Actions list with ZERO
 * re-interpretation of the cadence clock — cadence due/active/done comes
 * from the SAME operationsCadence pure functions the workspace page uses
 * (single-clock discipline, audit §8.7), so the overview and the workspace
 * can never disagree about what a period means.
 *
 * Buckets (audit §6):
 *   • Needs Attention — work waiting on a decision: received tickets,
 *     pending booking approvals, unread resident threads, urgent notices.
 *   • In Progress     — accepted work moving: in-progress tickets, live
 *     cadence dispatches (tasks created and not done), visitors on-site.
 *   • Overdue         — work that missed its clock: stale tickets
 *     (>24h untouched), cadence items whose period due date has passed
 *     with nothing done.
 *   • Upcoming        — dated work ahead: today's approved bookings,
 *     visitors expected today, cadence items due before the period ends.
 *   • Completed       — satisfied this period: cadence items done,
 *     tickets resolved/closed.
 */
import {
    CYCLE_ORDER,
    cadenceRowState,
    cycleItems,
    cycleProgress,
    periodWindow,
    type CadenceDispatch,
    type CadenceKey,
    type CadenceProgressEntry,
    type CadenceTemplate,
} from '../../../utils/operationsCadence';

// ── Types mirrored from the Convex return shape ─────────────────────────

export interface EstateTicketCounts {
    open: number;
    in_progress: number;
    resolved: number;
    closed: number;
    cancelled: number;
    stale: number;
}

export interface EstateCadenceIngredients {
    templates: CadenceTemplate[];
    dispatches: CadenceDispatch[];
    ticks: CadenceProgressEntry[];
}

export interface EstateOverviewRow {
    propertyId: string;
    label: string;
    tickets: EstateTicketCounts;
    cadence: EstateCadenceIngredients;
    visitorsOnSite: number;
    expectedVisitorsToday: number;
    urgentNotices: number;
    unreadThreads: number;
}

export interface FirmOverview {
    tickets: EstateTicketCounts;
    pendingBookings: number;
    todaysBookings: number;
    upcomingBookings: number;
    urgentNotices: number;
    unreadThreads: number;
    visitorsOnSite: number;
    expectedVisitorsToday: number;
}

export interface OverviewQueryResult {
    vmsEntitled: boolean;
    estateCommunityEntitled: boolean;
    firm: FirmOverview;
    estates: EstateOverviewRow[];
}

// ── Per-estate cadence computation (the workspace's own math) ───────────

export interface EstateCadenceCounts {
    due: number;
    active: number;
    done: number;
    /** Due items whose period due date (YYYY-MM-DD) is before `today`. */
    overdue: number;
    /** Due items whose period due date is today — the last honest moment. */
    dueToday: number;
}

/** One estate's cadence counts, computed with the workspace's own
 *  row-state machine. `now` defaults to Date.now() — tests pin it. */
export function estateCadenceCounts(
    cadence: EstateCadenceIngredients,
    today: string,
    now: number = Date.now(),
): EstateCadenceCounts {
    const counts: EstateCadenceCounts = { due: 0, active: 0, done: 0, overdue: 0, dueToday: 0 };
    for (const cycle of CYCLE_ORDER as CadenceKey[]) {
        const own = cadence.templates
            .filter(t => t.cycle === cycle)
            .map(t => ({ title: t.title, detail: t.detail, domain: t.domain, templateId: t.id }));
        const items = [...cycleItems(cycle, 'all'), ...own];
        const dueDate = periodWindow(cycle, now).dueDate;
        for (const item of items) {
            const state = cadenceRowState(cycle, item, cadence.ticks, cadence.dispatches, now).state;
            if (state === 'done') counts.done++;
            else if (state === 'active') counts.active++;
            else {
                counts.due++;
                if (dueDate < today) counts.overdue++;
                else if (dueDate === today) counts.dueToday++;
            }
        }
    }
    return counts;
}

// ── The five buckets ────────────────────────────────────────────────────

export type BucketKey = 'needsAttention' | 'inProgress' | 'overdue' | 'upcoming' | 'completed';

export interface BucketItem {
    key: string;
    label: string;
    count: number;
    /** The work area the item routes to ('maintenance' | 'inspections' |
     *  'amenities' | 'security' | 'comms' | 'messages' | 'tasks'). */
    target: string;
    tone: 'danger' | 'warning' | 'info' | 'success' | 'neutral';
}

export interface Buckets {
    needsAttention: BucketItem[];
    inProgress: BucketItem[];
    overdue: BucketItem[];
    upcoming: BucketItem[];
    completed: BucketItem[];
}

/** Map an overview result (firm totals + per-estate cadence) onto the five
 *  buckets. `scopeEstateId` narrows ticket/thread/notice rows to ONE
 *  estate (its per-estate slice); absent = firm-wide totals. Cadence is
 *  always summed across the result's estate rows (already the right scope
 *  — the caller passes either all estates or just the one). */
export function deriveBuckets(
    overview: OverviewQueryResult,
    today: string,
    scopeEstateId?: string | null,
    now: number = Date.now(),
): Buckets {
    const estateRows = overview.estates;
    const tickets: EstateTicketCounts = scopeEstateId
        ? (estateRows.find(e => e.propertyId === scopeEstateId)?.tickets ?? zeroTickets())
        : overview.firm.tickets;
    const urgentNotices = scopeEstateId
        ? (estateRows.find(e => e.propertyId === scopeEstateId)?.urgentNotices ?? 0)
        : overview.firm.urgentNotices;
    const unreadThreads = scopeEstateId
        ? (estateRows.find(e => e.propertyId === scopeEstateId)?.unreadThreads ?? 0)
        : overview.firm.unreadThreads;
    const visitorsOnSite = scopeEstateId
        ? (estateRows.find(e => e.propertyId === scopeEstateId)?.visitorsOnSite ?? 0)
        : overview.firm.visitorsOnSite;
    const expectedVisitorsToday = scopeEstateId
        ? (estateRows.find(e => e.propertyId === scopeEstateId)?.expectedVisitorsToday ?? 0)
        : overview.firm.expectedVisitorsToday;

    // Cadence: sum the same per-estate computation the workspace performs.
    let cadence: EstateCadenceCounts = { due: 0, active: 0, done: 0, overdue: 0, dueToday: 0 };
    const scopedRows = scopeEstateId
        ? estateRows.filter(e => e.propertyId === scopeEstateId)
        : estateRows;
    for (const row of scopedRows) {
        const c = estateCadenceCounts(row.cadence, today, now);
        cadence = {
            due: cadence.due + c.due,
            active: cadence.active + c.active,
            done: cadence.done + c.done,
            overdue: cadence.overdue + c.overdue,
            dueToday: cadence.dueToday + c.dueToday,
        };
    }

    const needsAttention: BucketItem[] = [
        { key: 'tickets-open', label: 'Maintenance received, waiting to move', count: tickets.open, target: 'maintenance', tone: 'warning' },
        { key: 'bookings-pending', label: 'Amenity bookings awaiting approval', count: overview.estateCommunityEntitled ? overview.firm.pendingBookings : 0, target: 'amenities', tone: 'warning' },
        { key: 'threads-unread', label: 'Unread resident threads', count: unreadThreads, target: 'messaging', tone: 'danger' },
        { key: 'notices-urgent', label: 'Urgent notices live', count: urgentNotices, target: 'comms', tone: 'danger' },
    ];

    const inProgress: BucketItem[] = [
        { key: 'tickets-in-progress', label: 'Maintenance in progress', count: tickets.in_progress, target: 'maintenance', tone: 'info' },
        { key: 'cadence-active', label: 'Cadence tasks running', count: cadence.active, target: 'inspections', tone: 'info' },
        { key: 'visitors-onsite', label: 'Visitors on-site now', count: overview.vmsEntitled ? visitorsOnSite : 0, target: 'security', tone: 'info' },
    ];

    const overdue: BucketItem[] = [
        { key: 'tickets-stale', label: 'Tickets untouched for 24h+', count: tickets.stale, target: 'maintenance', tone: 'danger' },
        { key: 'cadence-overdue', label: 'Cadence duties past their due date', count: cadence.overdue, target: 'inspections', tone: 'danger' },
    ];

    const upcoming: BucketItem[] = [
        { key: 'bookings-today', label: "Approved amenity bookings today", count: overview.estateCommunityEntitled ? overview.firm.todaysBookings : 0, target: 'amenities', tone: 'neutral' },
        { key: 'visitors-expected', label: 'Visitors expected today', count: overview.vmsEntitled ? expectedVisitorsToday : 0, target: 'security', tone: 'neutral' },
        { key: 'cadence-due-today', label: 'Cadence duties due today', count: cadence.dueToday, target: 'inspections', tone: 'warning' },
        { key: 'cadence-due', label: 'Cadence duties due this period', count: cadence.due - cadence.overdue - cadence.dueToday, target: 'inspections', tone: 'neutral' },
    ];

    const completed: BucketItem[] = [
        { key: 'cadence-done', label: 'Cadence duties done this period', count: cadence.done, target: 'inspections', tone: 'success' },
        { key: 'tickets-resolved', label: 'Tickets addressed or closed', count: tickets.resolved + tickets.closed, target: 'maintenance', tone: 'success' },
    ];

    return {
        needsAttention: needsAttention.filter(i => i.count > 0),
        inProgress: inProgress.filter(i => i.count > 0),
        overdue: overdue.filter(i => i.count > 0),
        upcoming: upcoming.filter(i => i.count > 0),
        completed: completed.filter(i => i.count > 0),
    };
}

function zeroTickets(): EstateTicketCounts {
    return { open: 0, in_progress: 0, resolved: 0, closed: 0, cancelled: 0, stale: 0 };
}

// ── Priority Actions ────────────────────────────────────────────────────

export interface PriorityAction {
    key: string;
    /** Plain imperative, e.g. "Approve 3 amenity bookings". */
    label: string;
    count: number;
    target: string;
    tone: 'danger' | 'warning' | 'info';
}

/** The ordered "what needs me" list: attention first, then overdue, then
 *  due-today. Derived ONLY from the buckets — never a second opinion. */
export function derivePriorityActions(buckets: Buckets): PriorityAction[] {
    const actions: PriorityAction[] = [];
    const from = (items: BucketItem[], verb: string, tone: PriorityAction['tone']) => {
        for (const item of items) {
            actions.push({
                key: item.key,
                label: `${verb} ${item.count} — ${item.label}`,
                count: item.count,
                target: item.target,
                tone,
            });
        }
    };
    from(buckets.needsAttention.filter(i => i.tone === 'danger'), 'Handle', 'danger');
    from(buckets.overdue, 'Chase', 'danger');
    from(buckets.needsAttention.filter(i => i.tone !== 'danger'), 'Review', 'warning');
    from(buckets.upcoming.filter(i => i.key === 'cadence-due-today'), 'Do', 'warning');
    return actions.slice(0, 8);
}

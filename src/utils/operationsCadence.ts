/**
 * operationsCadence — the content + clock for the Estate Operations page.
 *
 * WHY THIS FILE EXISTS (2026-12-16, owner direction):
 * The Estate Operations page used to open with four cards of explanation
 * ("Who's lens is this?", the operating-model essay, the CSO paragraph, the
 * PM/FM duty matrix, notification routing) before the user reached anything
 * they could act on. The owner's verdict: "I don't understand it and I am
 * certain every other person will not understand it." So the page was
 * rebuilt cadence-first, and the reference material moved below the work,
 * collapsed, in plain language.
 *
 * Splitting the data out of the component buys three things:
 *   1. the cadence clock (when does a tick "count" for a period?) is pure
 *      logic and gets real unit tests instead of string matching;
 *   2. the copy lives next to the domain labels, so a wording change cannot
 *      silently drift from the Help Centre description;
 *   3. the view stays a view — layout, not content.
 *
 * Domain vocabulary (kept deliberately plain in the UI copy):
 *   PM     — Property Manager: the money and the leases.
 *   FM     — Facilities Manager: the estate itself — plant, vendors, safety.
 *   CSO    — Chief Security Officer / the security reporting line.
 *   Shared — cross-domain duties both PM and FM own together.
 */

export type Lens = 'all' | 'pm' | 'fm' | 'cso' | 'shared';
export type Domain = 'pm' | 'fm' | 'shared' | 'cso';
export type CadenceKey = 'weekly' | 'monthly' | 'quarterly' | 'annual';

export interface CadenceItem {
    /** Stable key — the item title doubles as the progress-map key. */
    title: string;
    detail: string;
    domain: Domain;
    /** Present when the item comes from an estate's OWN custom template
     *  (2026-12-16, owner brief §1.1) rather than the built-in cadence. */
    templateId?: string;
}

/** A custom recurring checklist template (estate_cadence_templates). */
export interface CadenceTemplate {
    id: string;
    title: string;
    detail: string;
    domain: Domain;
    cycle: CadenceKey;
}

/** One dispatch row as the workspace reads it (estate_cadence_dispatches,
 *  joined with the linked task's status at read time). */
export interface CadenceDispatch {
    key: string;
    cycle: CadenceKey;
    itemKey: string;
    periodStart: number;
    source: 'builtin' | 'template';
    templateId: string | null;
    taskId: string | null;
    /** null = the linked task no longer exists → the item reads as due. */
    taskStatus: string | null;
    taskTitle: string | null;
}

export interface CadenceCycle {
    key: CadenceKey;
    /** "This week" — how the cycle is named on the page. */
    label: string;
    /** "Week" — the short prefix used when a cadence item becomes a task. */
    short: string;
    /** One line, plain words: what this cycle is for. */
    blurb: string;
    items: CadenceItem[];
}

/** One tick on a cadence item, stored per estate in
 *  estate_operations_settings.cadenceProgress. */
export interface CadenceProgressEntry {
    key: string;
    cycle: CadenceKey;
    itemKey: string;
    doneAt: number;
    doneBy?: string;
}

// ─── The cadence (owner brief 2026-12-15, duties rewritten in plain words
//     2026-12-16 — same obligations, no governance vocabulary) ────────────
export const CADENCE: Record<CadenceKey, CadenceCycle> = {
    weekly: {
        key: 'weekly',
        label: 'This week',
        short: 'Week',
        blurb: 'The checks that keep the estate running.',
        items: [
            {
                title: 'Generator runtime & diesel/power reconciliation',
                detail: 'Check diesel purchases and generator hours against the power bill. Flag leaks, unusual burn or a refill that is due.',
                domain: 'fm',
            },
            {
                title: 'Common-area & waste inspection',
                detail: 'Walk the estate: cleaning, waste collection, landscaping, parking and common-area lighting.',
                domain: 'fm',
            },
            {
                title: 'Open maintenance ticket SLA review',
                detail: 'Go through every open ticket against its SLA. Chase vendors on anything late or about to be late.',
                domain: 'fm',
            },
            {
                title: 'Security / gatehouse incident log review',
                detail: "Read the week's gate log with the CSO: incidents, overstayed visitors, staff pass anomalies, CCTV gaps.",
                domain: 'cso',
            },
        ],
    },
    monthly: {
        key: 'monthly',
        label: 'This month',
        short: 'Month',
        blurb: 'Money, vendors and the plant.',
        items: [
            {
                title: 'Service charge & utility collection / arrears audit',
                detail: 'Check collections against bills, age the arrears, and send reminders to accounts that are behind.',
                domain: 'pm',
            },
            {
                title: 'Vendor performance & invoice sign-off',
                detail: 'Score each vendor on the month (SLAs, rework, response time) and sign off invoices only for work you have verified.',
                domain: 'fm',
            },
            {
                title: 'Water treatment & MEP preventive service checks',
                detail: 'Scheduled servicing: water treatment, pumps, HVAC, lifts, transformers and panels.',
                domain: 'fm',
            },
            {
                title: 'Resident notices & feedback summary',
                detail: "Summarise the month's resident feedback and notices served, then brief the exco on sentiment and follow-ups.",
                domain: 'pm',
            },
        ],
    },
    quarterly: {
        key: 'quarterly',
        label: 'This quarter',
        short: 'Quarter',
        blurb: "Readiness and the quarter's numbers.",
        items: [
            {
                title: 'Fire safety & HSE / security readiness audit',
                detail: 'Extinguishers and hydrants, drill records, electrical and fuel safety, perimeter lighting and CCTV coverage.',
                domain: 'shared',
            },
            {
                title: 'Preventive servicing of major plant',
                detail: 'Generators, HVAC and lifts: the quarterly major service, with vendor sign-off logged against each plant.',
                domain: 'fm',
            },
            {
                title: 'Budget-vs-actual variance report',
                detail: 'Service-charge budget against actuals for the quarter, with commentary, for owners and the exco.',
                domain: 'pm',
            },
            {
                title: 'Lease expiry & renewal pipeline (90-day lookahead)',
                detail: 'Every lease ending in the next 90 days: renewal conversations, rent review position, vacancy risk.',
                domain: 'pm',
            },
        ],
    },
    annual: {
        key: 'annual',
        label: 'This year',
        short: 'Year',
        blurb: 'Budget, certifications and the full audit.',
        items: [
            {
                title: 'Annual estate service-charge budget & tariff review',
                detail: "Set next year's service charge, tariffs and budget with the exco, then publish the breakdown to residents.",
                domain: 'pm',
            },
            {
                title: 'Statutory insurance & safety certifications renewal',
                detail: 'Fire certificates, statutory insurance and safety certificates — renew before they lapse.',
                domain: 'fm',
            },
            {
                title: 'Comprehensive structural / MEP condition audit',
                detail: 'Full condition survey of structures and MEP plant; feed the findings into the CapEx plan.',
                domain: 'fm',
            },
            {
                title: 'Annual owner / estate general meeting operational report',
                detail: "The year's operational report for the AGM: financials, maintenance, security and next year's plan.",
                domain: 'shared',
            },
        ],
    },
};

/** Page order: the shortest cycle first — it is the one that is due now. */
export const CYCLE_ORDER: CadenceKey[] = ['weekly', 'monthly', 'quarterly', 'annual'];

export const DOMAIN_LABELS: Record<Domain, { label: string; short: string }> = {
    pm: { label: 'Property Manager', short: 'PM' },
    fm: { label: 'Facilities Manager', short: 'FM' },
    shared: { label: 'Shared', short: 'Shared' },
    cso: { label: 'Security (CSO)', short: 'CSO' },
};

/** Every cadence item in page order, tagged with its cycle. */
export interface FlatCadenceItem extends CadenceItem {
    cycle: CadenceKey;
}

export function allCadenceItems(): FlatCadenceItem[] {
    return CYCLE_ORDER.flatMap(cycle =>
        CADENCE[cycle].items.map(item => ({ ...item, cycle })),
    );
}

/** Does an item show under a lens? Shared and CSO items are cross-domain
 *  handoffs, so they appear under PM, FM and All; the Shared lens shows
 *  ONLY them, for inspecting cross-domain obligations. The Security lens
 *  (Command Centre Phase 2, estate-ops audit §7.4) mirrors it from the CSO's
 *  side: security duties plus the shared handoffs, nothing else. */
export function itemVisible(item: CadenceItem, lens: Lens): boolean {
    if (lens === 'all') return true;
    if (lens === 'shared') return item.domain === 'shared' || item.domain === 'cso';
    if (lens === 'cso') return item.domain === 'cso' || item.domain === 'shared';
    if (lens === 'pm') return item.domain === 'pm' || item.domain === 'shared' || item.domain === 'cso';
    if (lens === 'fm') return item.domain === 'fm' || item.domain === 'shared' || item.domain === 'cso';
    return true;
}

/** Items for one cycle under a lens (empty result hides the cycle card). */
export function cycleItems(cycle: CadenceKey, lens: Lens): CadenceItem[] {
    return CADENCE[cycle].items.filter(item => itemVisible(item, lens));
}

export function lensCounts(lens: Lens): Record<Lens, number> {
    const items = allCadenceItems();
    return {
        all: items.length,
        pm: items.filter(i => itemVisible(i, 'pm')).length,
        fm: items.filter(i => itemVisible(i, 'fm')).length,
        cso: items.filter(i => itemVisible(i, 'cso')).length,
        shared: items.filter(i => itemVisible(i, 'shared')).length,
    };
}

// ─── The cadence clock ───────────────────────────────────────────────────
// A tick counts for the CURRENT period only: tick "generator reconciliation"
// on Monday and it stays ticked until Sunday night, then clears on Monday.
// That is what makes this a recurring checklist rather than a to-do list —
// and it is why the stored doneAt is compared against the period start
// instead of being deleted by a cron.

/** Local-time start of the current cycle (weeks start on Monday). */
export function cycleStart(cycle: CadenceKey, now: number = Date.now()): number {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    if (cycle === 'weekly') {
        // JS getDay(): Sunday = 0. Monday-start offset: Mon 0 … Sun 6.
        const mondayOffset = (d.getDay() + 6) % 7;
        d.setDate(d.getDate() - mondayOffset);
        return d.getTime();
    }
    if (cycle === 'monthly') {
        d.setDate(1);
        return d.getTime();
    }
    if (cycle === 'quarterly') {
        d.setMonth(d.getMonth() - (d.getMonth() % 3), 1);
        return d.getTime();
    }
    d.setMonth(0, 1);
    return d.getTime();
}

export function cadenceProgressKey(cycle: CadenceKey, itemKey: string): string {
    return `${cycle}::${itemKey}`;
}

/** Is this stored tick still inside the current period? */
export function isDoneInCycle(
    entry: CadenceProgressEntry | undefined,
    cycle: CadenceKey,
    now: number = Date.now(),
): boolean {
    if (!entry) return false;
    return entry.cycle === cycle && entry.doneAt >= cycleStart(cycle, now);
}

export interface CycleProgress {
    done: number;
    total: number;
}


// ─── The period window (2026-12-16, owner brief §1.2) ───────────────────
// A cadence task must never look vague or identical week after week: the
// exact window it covers rides in the task title, description and due date.

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const QUARTER_MONTHS: Record<number, string> = { 0: 'Jan–Mar', 3: 'Apr–Jun', 6: 'Jul–Sep', 9: 'Oct–Dec' };

function isoDate(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

/** Human window for one day: "14 Dec" / "3 Jan". */
function dayMonth(d: Date): string {
    return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
}

export interface PeriodWindow {
    /** Same value as cycleStart() — the dispatch key. */
    start: number;
    /** Last millisecond of the period (inclusive). */
    end: number;
    /** "Week of 14–20 Dec" · "December 2026" · "Q4 2026 (Oct–Dec)" · "2026". */
    label: string;
    /** The concrete due date a cadence task carries (YYYY-MM-DD). */
    dueDate: string;
    /** One sentence naming the covered window in full. */
    sentence: string;
}

export function periodWindow(cycle: CadenceKey, now: number = Date.now()): PeriodWindow {
    const start = cycleStart(cycle, now);
    const startDate = new Date(start);
    const endDate = new Date(start);
    const year = startDate.getFullYear();

    if (cycle === 'weekly') {
        endDate.setDate(endDate.getDate() + 6); // Sunday
        const sameMonth = startDate.getMonth() === endDate.getMonth();
        const range = sameMonth
            ? `${startDate.getDate()}–${endDate.getDate()} ${MONTHS_SHORT[endDate.getMonth()]}`
            : `${dayMonth(startDate)} – ${dayMonth(endDate)}`;
        const label = `Week of ${range}`;
        return {
            start,
            end: endDate.getTime() + 24 * 60 * 60 * 1000 - 1,
            label,
            dueDate: isoDate(endDate),
            sentence: `This task covers the week beginning Monday ${dayMonth(startDate)} ${year} — complete it by Sunday ${dayMonth(endDate)} ${year}.`,
        };
    }
    if (cycle === 'monthly') {
        endDate.setMonth(endDate.getMonth() + 1, 0); // last day of the month
        const label = `${MONTHS_LONG[startDate.getMonth()]} ${year}`;
        return {
            start,
            end: endDate.getTime() + 24 * 60 * 60 * 1000 - 1,
            label,
            dueDate: isoDate(endDate),
            sentence: `This task covers ${label} — complete it before the month ends (${dayMonth(endDate)}).`,
        };
    }
    if (cycle === 'quarterly') {
        endDate.setMonth(endDate.getMonth() + 3, 0); // last day of the quarter
        const label = `Q${Math.floor(startDate.getMonth() / 3) + 1} ${year} (${QUARTER_MONTHS[startDate.getMonth()]})`;
        return {
            start,
            end: endDate.getTime() + 24 * 60 * 60 * 1000 - 1,
            label,
            dueDate: isoDate(endDate),
            sentence: `This task covers ${label} — complete it before the quarter ends (${dayMonth(endDate)} ${year}).`,
        };
    }
    endDate.setMonth(11, 31); // 31 December
    return {
        start,
        end: endDate.getTime() + 24 * 60 * 60 * 1000 - 1,
        label: String(year),
        dueDate: isoDate(endDate),
        sentence: `This task covers the ${year} operating year — complete it before the year ends.`,
    };
}

/** All four current period starts, keyed for the cadence-state query. */
export function currentPeriodStarts(now: number = Date.now()): Record<CadenceKey, number> {
    return {
        weekly: cycleStart('weekly', now),
        monthly: cycleStart('monthly', now),
        quarterly: cycleStart('quarterly', now),
        annual: cycleStart('annual', now),
    };
}

// ─── Row state: tick ∪ dispatch (owner brief §1.4) ──────────────────────
// What the operator sees for one checklist item in the CURRENT period:
//   • 'done'   — ticked by hand for this period, OR its task is done;
//   • 'active' — a real task exists for this period and is not yet done
//                (the item leaves the due queue: no duplicate tasks);
//   • 'due'    — nothing yet. A dispatch whose task was deleted also
//                reads as due (the next Create task relinks it).

export type CadenceRowState = 'due' | 'active' | 'done';

export interface CadenceRowInfo {
    state: CadenceRowState;
    /** The linked task, when the state is 'active' or 'done'-via-task. */
    taskId: string | null;
    taskStatus: string | null;
    taskTitle: string | null;
}

const TASK_DONE_STATUSES = new Set(['done', 'completed']);

export function cadenceRowState(
    cycle: CadenceKey,
    item: CadenceItem,
    progress: CadenceProgressEntry[] | undefined,
    dispatches: CadenceDispatch[] | undefined,
    now: number = Date.now(),
): CadenceRowInfo {
    const key = cadenceProgressKey(cycle, item.title);
    const ticked = isDoneInCycle(
        (progress ?? []).find(entry => entry.key === key),
        cycle,
        now,
    );
    const dispatch = (dispatches ?? []).find(d => d.key === key && d.periodStart === cycleStart(cycle, now));
    if (dispatch?.taskStatus && TASK_DONE_STATUSES.has(dispatch.taskStatus)) {
        return { state: 'done', taskId: dispatch.taskId, taskStatus: dispatch.taskStatus, taskTitle: dispatch.taskTitle };
    }
    if (ticked) {
        return { state: 'done', taskId: dispatch?.taskId ?? null, taskStatus: dispatch?.taskStatus ?? null, taskTitle: dispatch?.taskTitle ?? null };
    }
    if (dispatch?.taskId && dispatch.taskStatus) {
        return { state: 'active', taskId: dispatch.taskId, taskStatus: dispatch.taskStatus, taskTitle: dispatch.taskTitle };
    }
    return { state: 'due', taskId: null, taskStatus: null, taskTitle: null };
}

/** How much of a cycle is ticked off right now — counting BOTH manual ticks
 *  and periods satisfied by a completed task (owner brief §1.4). */
export function cycleProgress(
    cycle: CadenceKey,
    items: CadenceItem[],
    progress: CadenceProgressEntry[] | undefined,
    now: number = Date.now(),
    dispatches?: CadenceDispatch[],
): CycleProgress {
    const done = items.filter(item =>
        cadenceRowState(cycle, item, progress, dispatches, now).state === 'done',
    ).length;
    return { done, total: items.length };
}

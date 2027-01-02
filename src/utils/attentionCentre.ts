/**
 * attentionCentre — THE one prioritised "what needs my attention" model
 * (Intelligent Workspace round, 2026-12-21 — audit defects D2–D6).
 *
 * WHY THIS EXISTS: the dashboard answered the brief's first question with a
 * one-item strip (DailyFocusView) that was gated behind an AI toggle although
 * it contained no AI; the server's proactive insights never reached the
 * dashboard at all; ARIA's estate attention model lived only inside the
 * Operations command centre; and the assistant had no way to read any of it.
 * Five capabilities, five silos, no shared answer.
 *
 * WHAT THIS IS: a pure, deterministic aggregation over records the application
 * already holds. It creates NO new source of truth — every item is derived
 * from a task, event, matter, invoice, service charge, estate bucket or
 * proactive insight, and carries a reference back to that record.
 *
 * THE RULES (pinned by tests/unit/attentionCentre.test.ts):
 *   1. Two sources, never blurred: `verified` (a workspace record) and
 *      `insight` (a server-generated recommendation). A recommendation is
 *      never rendered as though it were a record.
 *   2. Priority is an ORDINAL score with a documented base per kind and
 *      bounded modifiers. It orders a list; it is not a probability and must
 *      never be shown to a user as one.
 *   3. Every item carries `reasons` — the human explanation of why it ranks
 *      where it does ("due 3 days ago", "hearing in 2 days", "assigned to you").
 *   4. Visibility is applied inside the model, not by the caller: workload
 *      records pass through workloadScope, money items require billing rights,
 *      estate items require property features, and entity-bound insights are
 *      hidden unless the entity itself is visible.
 *   5. Nothing is invented. An absent due date, an unknown status or a record
 *      without an id produces no item.
 *
 * Pure module: no React, no Convex, no clock side effects (the caller supplies
 * `todayDayKey`, defaulting to the Lagos day).
 */

import type { View } from '../types';
import { lagosDayKeyOf, lagosToday } from './lagosDate';
import { HEARING_IMMINENT_DAYS, deriveReviewState } from '../legal/matterStatusEngine';
import { taskDeadlineState, isTaskDone, describeDeadline, type DeadlineBearing } from './taskDeadline';
import { canSeeAssignedRecord, isFirmWideRole } from './workloadScope';

// ─── Public vocabulary ───────────────────────────────────────────────────────

export type AttentionUrgency = 'critical' | 'warning' | 'notice' | 'info';

export type AttentionKind =
    | 'task_overdue'
    | 'task_due'
    | 'hearing_due'
    | 'review_due'
    | 'invoice_overdue'
    | 'service_charge_overdue'
    | 'tenancy_expiry'
    | 'maintenance_issue'
    | 'pending_approval'
    | 'estate_operations'
    | 'insight';

export type AttentionSource = 'verified' | 'insight';

/** ATRIUM OPERATIONAL CONTROL PANEL (brief §1.2): the four questions the
 *  Attention Centre must answer — what needs attention NOW, what is already
 *  BEING HANDLED, what is COMING DUE, and what has been COMPLETED. The state
 *  is DERIVED from the source record (follow-up state, ticket status, lease
 *  dates) — it is never a free visual toggle, and an item may never read
 *  'completed' while its underlying obligation is still open. */
export type AttentionOperationalState = 'needs_attention' | 'in_progress' | 'upcoming' | 'completed';

export interface AttentionRecordRef {
    /** The workspace view the item routes to. */
    view: View;
    /** Record id where the destination accepts one. */
    id?: string | null;
    /** Extra navigation context (e.g. an open-task hint for the Tasks view). */
    context?: any;
}

export interface AttentionItem {
    /** Deterministic key — one item per underlying obligation. */
    key: string;
    kind: AttentionKind;
    title: string;
    /** Why it matters / the record context, in one line. */
    detail: string;
    urgency: AttentionUrgency;
    /** Ordinal priority score. Ordering only — never display as a percentage. */
    score: number;
    /** The explainable factors behind the score. */
    reasons: string[];
    dueDayKey: string | null;
    /** Positive = days until due, 0 = today, negative = days overdue, null = undated. */
    daysUntil: number | null;
    dueLabel: string;
    record: AttentionRecordRef | null;
    assigneeIds: string[];
    source: AttentionSource;
    /** The recommended next action, in plain language. */
    recommendedAction: string;
    /** ATRIUM §1.2: derived operational state (see AttentionOperationalState). */
    operationalState: AttentionOperationalState;
    /** WAVE 4 ①A (2026-12-26): for a consolidated service-charge obligation
     *  — the unpaid component rows of ONE assessment (same unit + resident
     *  + billing period) — the itemised components behind the total. Never
     *  merged across units, residents, assessments or periods. Absent on
     *  single-row obligations. */
    breakdown?: Array<{ label: string; amount: number }>;
    /** For completed rows: the would-be ACTIVE key this row supersedes
     *  (e.g. 'invoice:INV-1'). When that active row exists the completed row
     *  is dropped — a paid obligation and its settlement note must never
     *  both appear. Null for completed rows with no active counterpart. */
    completedFor?: string | null;
    /** For completed rows: when it was completed (day key), for 'N days ago'. */
    completedDayKey?: string | null;
}

export interface AttentionCounts {
    critical: number;
    warning: number;
    notice: number;
    info: number;
}

export interface AttentionFeed {
    items: AttentionItem[];
    counts: AttentionCounts;
    byKind: Partial<Record<AttentionKind, number>>;
    total: number;
    /** Items that still ask something of the user (everything but the
     *  Completed section) — the number the section badge shows. */
    actionableTotal: number;
    /** Rows in the Completed section. */
    completedCount: number;
}

// ─── Inputs (loose on purpose: the model reads records, it does not own them) ─

export interface AttentionTask extends DeadlineBearing {
    id?: string;
    title?: string;
    priority?: string | null;
    assignedUsers?: string[] | null;
    matterId?: string | null;
}

export interface AttentionEvent {
    id?: string;
    title?: string;
    type?: string;
    date?: string | number | null;
    matterId?: string | null;
    status?: string | null;
    assignedUsers?: string[] | null;
}

export interface AttentionMatter {
    id?: string;
    title?: string;
    status?: string | null;
    assignedUsers?: string[] | null;
    nextAdjournedDate?: string | null;
    onAppeal?: boolean | null;
    reviewReminder?: { remindAt: string; dismissed?: boolean; completedAt?: string } | null;
    archivedAt?: string | null;
}

export interface AttentionInvoice {
    id?: string;
    invoiceNumber?: string;
    status?: string | null;
    dueDate?: string | number | null;
    paidDate?: string | number | null;
    matter?: { id?: string; title?: string } | null;
    recordStatus?: string | null;
    total_amount?: number;
    amountPaid?: number;
    creditedAmount?: number;
}

/** ATRIUM FINANCIALS: the follow-up state of a money item (promise to pay,
 *  disputed, snoozed). OPERATIONAL state only — it never changes the
 *  accounting record; here it only decides whether/when the item resurfaces.
 *  Mirrors the server contract in convex/invoiceFollowUps.ts. */
export interface AttentionFollowUp {
    targetType: 'invoice' | 'service_charge' | string;
    targetId: string;
    status: 'open' | 'promise_to_pay' | 'disputed' | 'snoozed' | 'resolved' | string;
    snoozedUntil?: string | null;
    promisedPayDate?: string | null;
    disputeReason?: string | null;
    note?: string | null;
    /** Completion timestamp (epoch ms or ISO) — drives the Completed section. */
    resolvedAt?: number | string | null;
    updatedAt?: number | string | null;
}

export interface AttentionServiceCharge {
    _id?: string;
    id?: string;
    unitId?: string;
    category?: string;
    amount?: number;
    nextDueDate?: number | string | null;
    lastPaidDate?: number | string | null;
    isDefaulter?: boolean;
    daysOverdue?: number;
    serviceChargeStatus?: 'PAID_FULLY' | 'PARTIALLY_PAID' | 'UNPAID' | string;
    outstandingBalance?: number;
    /** ATRIUM FINANCIALS (Wave 4 ①A): grouping inputs — the rows of ONE
     *  assessment share unit + tenant + billing period. Additive/optional:
     *  legacy records without them fall back to the due-date day key. */
    tenantId?: string | null;
    billingPeriod?: string | null;
    cycle?: string | null;
}

/** ATRIUM §1.1 — tenancy rows (lease expiry lane). Only the fields the
 *  expiry collector reads; anything else on the record is ignored. */
export interface AttentionTenancy {
    id?: string;
    _id?: string;
    propertyId?: string | null;
    propertyCustomId?: string | null;
    unitName?: string | null;
    unitKey?: string | null;
    tenantName?: string | null;
    status?: string | null;
    endDate?: string | number | null;
}

/** ATRIUM §1.1 — pending financial approvals (maker-checker queue). */
export interface AttentionPendingApproval {
    _id?: string;
    id?: string;
    approvalType?: string;
    title?: string;
    amountKobo?: number | null;
    requestedByEmail?: string | null;
    requestReason?: string | null;
    createdAt?: number | null;
}

/** One row of the estate-ops buckets (overviewModel.deriveBuckets), passed
 *  through so the feed can place estate work in the correct OPERATIONAL
 *  state instead of flattening everything into "needs attention". */
export interface AttentionBucketRow {
    key: string;
    label: string;
    count: number;
    target: string;
    tone: 'danger' | 'warning' | 'info' | 'neutral' | 'success';
}

export interface AttentionEstateBuckets {
    needsAttention?: AttentionBucketRow[] | null;
    overdue?: AttentionBucketRow[] | null;
    inProgress?: AttentionBucketRow[] | null;
    upcoming?: AttentionBucketRow[] | null;
    completed?: AttentionBucketRow[] | null;
}

export interface AttentionInsight {
    _id?: string;
    category?: string;
    severity?: string;
    title?: string;
    body?: string;
    entityType?: string;
    entityId?: string;
}

/** One row of the ATRIUM priority list produced by overviewModel.derivePriorityActions. */
export interface AttentionEstateAction {
    key: string;
    label: string;
    count: number;
    target: string;
    tone: 'danger' | 'warning' | 'info';
}

export interface AttentionInput {
    todayDayKey?: string;
    userId: string | null | undefined;
    isFirmWide: boolean;
    canViewBilling?: boolean;
    hasPropertyFeatures?: boolean;
    tasks?: AttentionTask[] | null;
    matters?: AttentionMatter[] | null;
    events?: AttentionEvent[] | null;
    invoices?: AttentionInvoice[] | null;
    serviceCharges?: AttentionServiceCharge[] | null;
    insights?: AttentionInsight[] | null;
    estateActions?: AttentionEstateAction[] | null;
    /** ATRIUM §1.2 — richer estate input: bands map to operational states.
     *  When present it REPLACES the flattened estateActions (which carry no
     *  state) — the same deriveBuckets output feeds both, so there is no
     *  second opinion and no duplicate row. */
    estateBuckets?: AttentionEstateBuckets | null;
    tenancies?: AttentionTenancy[] | null;
    pendingApprovals?: AttentionPendingApproval[] | null;
    followUps?: AttentionFollowUp[] | null;
}

export interface AttentionScope {
    todayDayKey: string;
    userId: string;
    isFirmWide: boolean;
    canViewBilling: boolean;
    hasPropertyFeatures: boolean;
    matterTitleById: Map<string, string>;
    visibleMatterIds: Set<string>;
    followUpByTarget: Map<string, AttentionFollowUp>;
}

// ─── Follow-up resurfacing (mirrors convex/invoiceFollowUps.ts) ────────────

export type FollowUpSurface = 'visible' | 'waiting' | 'resurface' | 'hidden';

/**
 * THE resurfacing contract, day-key edition: a snoozed item hides until its
 * wake-up date, a promise to pay hides until the promised date passes
 * unpaid, a disputed item NEVER hides (it waits in review). Accounting
 * status is untouched — this only controls VISIBILITY in the feed.
 */
export function followUpSurfaceFor(
    followUp: AttentionFollowUp | null | undefined,
    todayDayKey: string,
): { visible: boolean; surface: FollowUpSurface; reason?: string } {
    if (!followUp) return { visible: true, surface: 'visible' };
    switch (followUp.status) {
        case 'resolved':
            return { visible: false, surface: 'hidden', reason: 'resolved' };
        case 'snoozed': {
            const until = dayKeyOfDate(followUp.snoozedUntil);
            if (!until) return { visible: true, surface: 'visible' };
            if (todayDayKey >= until) return { visible: true, surface: 'resurface', reason: 'snooze ended' };
            return { visible: false, surface: 'waiting', reason: 'snoozed' };
        }
        case 'promise_to_pay': {
            const promised = dayKeyOfDate(followUp.promisedPayDate);
            if (!promised) return { visible: true, surface: 'visible', reason: 'promise to pay' };
            if (todayDayKey > promised) return { visible: true, surface: 'resurface', reason: 'promise to pay broken' };
            return { visible: false, surface: 'waiting', reason: 'promise to pay' };
        }
        case 'disputed':
            return { visible: true, surface: 'visible', reason: 'disputed — in review' };
        default:
            return { visible: true, surface: 'visible' };
    }
}

// ─── Priority: documented ordinal bases + bounded modifiers ───────────────────

/** Base rank per kind. Higher = more urgent.
 *
 *  The hierarchy is a product decision, stated once: lapsed assigned work
 *  first (a task is the unit of action and may itself carry a filing
 *  deadline), then a court appearance, then money, then a review reminder,
 *  then work that is merely approaching. Generated insights always rank below
 *  a record — a recommendation never outranks the obligation it describes.
 *
 *  NOTE: court-order compliance deadlines are NOT in this table. The posture
 *  engine can derive them, but court orders are not part of the dashboard's
 *  client state (they live on the orders surfaces), so no collector can
 *  honestly produce that item today. It is added when the firm-wide read
 *  wires `activeOrderDeadlines` through — never before. */
export const ATTENTION_BASE_SCORE: Record<AttentionKind, number> = {
    task_overdue: 100,
    hearing_due: 94,
    service_charge_overdue: 88,
    maintenance_issue: 84,
    invoice_overdue: 82,
    pending_approval: 78,
    review_due: 76,
    tenancy_expiry: 72,
    task_due: 66,
    estate_operations: 58,
    insight: 40,
};

/** Bounded modifiers — no single factor can reorder the list on its own. */
const MOD_OVERDUE_PER_DAY = 2;
const MOD_OVERDUE_MAX = 20;
const MOD_DUE_TODAY = 12;
const MOD_HIGH_PRIORITY = 10;
const MOD_ASSIGNED_TO_ME = 6;
const MOD_MONEY_AT_RISK = 8;

/** How many days ahead a due task still counts as actionable rather than upcoming. */
export const TASK_DUE_SOON_DAYS = 3;

/** ATRIUM §1.1: a lease inside this window is "coming due"; past it while
 *  the tenancy row is still active, the lease has lapsed and needs action. */
export const TENANCY_EXPIRY_WINDOW_DAYS = 60;

/** ATRIUM §1.2: how recent a settlement/resolution must be to answer
 *  "what has been completed?" — older history lives in the records, not here. */
export const ATTENTION_COMPLETED_WINDOW_DAYS = 14;

/** The event types the practice treats as a court appearance. */
export const HEARING_EVENT_TYPES: readonly string[] = [
    'Court Hearing',
    'Mention',
    'Trial',
    'Judgement',
    'Ruling',
    'Motion',
];

const URGENCY_ORDER: Record<AttentionUrgency, number> = {
    critical: 0,
    warning: 1,
    notice: 2,
    info: 3,
};

function pushItem(items: AttentionItem[], item: AttentionItem): void {
    if (!item.record) return;
    items.push(item);
}

function dayKeyOfDate(value: string | number | Date | null | undefined): string {
    if (value == null || value === '') return '';
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) return '';
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? '' : lagosDayKeyOf(d);
    }
    return lagosDayKeyOf(value);
}

function dayDiff(dayKey: string, todayDayKey: string): number | null {
    if (!dayKey) return null;
    const a = Date.parse(`${dayKey}T00:00:00Z`);
    const b = Date.parse(`${todayDayKey}T00:00:00Z`);
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    return Math.round((a - b) / 86_400_000);
}

/** 'Due today', 'In 3 days', '2 days overdue' — from a signed day count. */
export function describeDaysUntil(daysUntil: number | null): string {
    if (daysUntil == null || !Number.isFinite(daysUntil)) return '';
    if (daysUntil === 0) return 'Due today';
    if (daysUntil === 1) return 'Due tomorrow';
    if (daysUntil > 1) return `In ${daysUntil} days`;
    const late = Math.abs(daysUntil);
    return late === 1 ? '1 day overdue' : `${late} days overdue`;
}

// ─── Collectors ──────────────────────────────────────────────────────────────

function collectTasks(input: AttentionInput, scope: AttentionScope): AttentionItem[] {
    const items: AttentionItem[] = [];
    for (const task of input.tasks || []) {
        if (!task || !task.id || !task.title) continue;
        if (isTaskDone(task.status)) continue;
        if (!canSeeAssignedRecord(task, scope.userId, scope.isFirmWide)) continue;

        const state = taskDeadlineState(task, scope.todayDayKey);
        if (state.state !== 'overdue' && state.state !== 'due_today' && state.state !== 'due_soon') continue;

        const overdue = state.state === 'overdue';
        const kind: AttentionKind = overdue ? 'task_overdue' : 'task_due';
        const daysUntil = overdue ? -state.daysOverdue : state.state === 'due_today' ? 0 : state.daysUntil;
        const matterTitle = task.matterId ? scope.matterTitleById.get(String(task.matterId)) : undefined;

        const reasons: string[] = [];
        let score = ATTENTION_BASE_SCORE[kind];
        if (overdue) {
            reasons.push(`${state.daysOverdue} day(s) overdue`);
            score += Math.min(MOD_OVERDUE_MAX, state.daysOverdue * MOD_OVERDUE_PER_DAY);
        } else if (daysUntil === 0) {
            reasons.push('due today');
            score += MOD_DUE_TODAY;
        } else {
            reasons.push(`due in ${daysUntil} day(s)`);
        }
        if ((task.priority || '').toLowerCase() === 'high') {
            reasons.push('high priority');
            score += MOD_HIGH_PRIORITY;
        }
        const assignees = Array.isArray(task.assignedUsers) ? task.assignedUsers : [];
        if (scope.userId && assignees.includes(scope.userId)) {
            reasons.push('assigned to you');
            score += MOD_ASSIGNED_TO_ME;
        }
        if (matterTitle) reasons.push(`matter: ${matterTitle}`);

        pushItem(items, {
            key: `task:${task.id}`,
            kind,
            title: task.title,
            detail: matterTitle ? `Task on ${matterTitle}` : 'Task',
            urgency: overdue ? 'critical' : daysUntil === 0 ? 'warning' : 'notice',
            score,
            reasons,
            dueDayKey: 'dayKey' in state ? state.dayKey : null,
            daysUntil,
            dueLabel: describeDeadline(state),
            record: { view: 'tasks', id: task.id, context: { openTask: task.id, openedFrom: 'dashboard' } },
            assigneeIds: assignees,
            source: 'verified',
            recommendedAction: overdue ? 'Review and complete or reassign' : 'Complete before the due date',
            operationalState: overdue || daysUntil === 0 ? 'needs_attention' : 'upcoming',
        });
    }
    return items;
}

function collectHearings(input: AttentionInput, scope: AttentionScope): AttentionItem[] {
    const items: AttentionItem[] = [];
    for (const event of input.events || []) {
        if (!event || !event.id || !event.title) continue;
        if ((event.status || '').toLowerCase() === 'cancelled') continue;
        if (!HEARING_EVENT_TYPES.includes(event.type || '')) continue;
        if (event.matterId && !scope.visibleMatterIds.has(String(event.matterId))) continue;
        if (!event.matterId && !scope.isFirmWide) continue;

        const dayKey = dayKeyOfDate(event.date);
        const diff = dayDiff(dayKey, scope.todayDayKey);
        if (diff == null || diff < 0 || diff > HEARING_IMMINENT_DAYS) continue;

        const reasons: string[] = [];
        let score = ATTENTION_BASE_SCORE.hearing_due;
        if (diff === 0) {
            reasons.push('hearing today');
            score += MOD_DUE_TODAY;
        } else {
            reasons.push(`hearing in ${diff} day(s)`);
        }
        const matterTitle = event.matterId ? scope.matterTitleById.get(String(event.matterId)) : undefined;
        if (matterTitle) reasons.push(`matter: ${matterTitle}`);

        pushItem(items, {
            key: `hearing:${event.id}`,
            kind: 'hearing_due',
            title: event.title,
            detail: matterTitle ? `Court date on ${matterTitle}` : 'Court date',
            urgency: diff === 0 ? 'critical' : 'warning',
            score,
            reasons,
            dueDayKey: dayKey,
            daysUntil: diff,
            dueLabel: describeDaysUntil(diff),
            record: {
                view: event.matterId ? 'matterDetail' : 'calendar',
                id: event.matterId ? String(event.matterId) : event.id,
                context: event.matterId ? { openedFrom: 'dashboard' } : { date: dayKey },
            },
            assigneeIds: Array.isArray(event.assignedUsers) ? event.assignedUsers : [],
            source: 'verified',
            recommendedAction: 'Confirm appearance and case file',
            operationalState: diff === 0 ? 'needs_attention' : 'upcoming',
        });
    }
    return items;
}

/**
 * Matter review reminders, derived with the posture engine's own review ladder.
 *
 * WHY deriveReviewState AND NOT deriveMatterPosture: the posture engine returns
 * the SINGLE most severe leg per matter. A matter with a hearing tomorrow and a
 * review overdue by a week would report only the hearing — the overdue review
 * would vanish from the attention feed. The review ladder is its own exported
 * pure helper, so the feed reports the review independently while the events
 * collector owns the hearing. No second definition, no duplicated item.
 *
 * Court-order compliance legs are intentionally absent: court orders are not in
 * client state, so no collector can ground that item today.
 */
function collectMatterPostures(input: AttentionInput, scope: AttentionScope): AttentionItem[] {
    const items: AttentionItem[] = [];
    for (const matter of input.matters || []) {
        if (!matter || !matter.id || !matter.title) continue;
        if (matter.archivedAt) continue;
        if (!canSeeAssignedRecord(matter, scope.userId, scope.isFirmWide)) continue;

        const review = deriveReviewState(matter.reviewReminder, scope.todayDayKey);
        if (review.state === 'none') continue;

        const overdue = review.state === 'overdue';
        const dayKey = matter.reviewReminder?.remindAt
            ? dayKeyOfDate(matter.reviewReminder.remindAt)
            : '';
        const daysUntil = overdue ? -review.daysOverdue : review.state === 'due' ? 0 : review.daysUntil;

        const reasons: string[] = [];
        let score = ATTENTION_BASE_SCORE.review_due;
        if (overdue) {
            reasons.push(`review overdue by ${review.daysOverdue} day(s)`);
            score += Math.min(MOD_OVERDUE_MAX, review.daysOverdue * MOD_OVERDUE_PER_DAY);
        } else if (daysUntil === 0) {
            reasons.push('review due today');
            score += MOD_DUE_TODAY;
        } else {
            reasons.push(`review due in ${daysUntil} day(s)`);
        }
        reasons.push(`matter: ${matter.title}`);

        pushItem(items, {
            key: `posture:${matter.id}:review`,
            kind: 'review_due',
            title: matter.title,
            detail: 'Matter review reminder',
            urgency: overdue || daysUntil === 0 ? 'critical' : 'warning',
            score,
            reasons,
            dueDayKey: dayKey || null,
            daysUntil,
            dueLabel: describeDaysUntil(daysUntil),
            record: { view: 'matterDetail', id: String(matter.id), context: { openedFrom: 'dashboard' } },
            assigneeIds: Array.isArray(matter.assignedUsers) ? matter.assignedUsers : [],
            source: 'verified',
            recommendedAction: 'Complete or reschedule the review',
            operationalState: overdue || daysUntil === 0 ? 'needs_attention' : 'upcoming',
        });
    }
    return items;
}

function collectInvoices(input: AttentionInput, scope: AttentionScope): AttentionItem[] {
    if (!scope.canViewBilling) return [];
    const items: AttentionItem[] = [];
    for (const invoice of input.invoices || []) {
        if (!invoice || !invoice.id) continue;
        if (invoice.recordStatus === 'voided' || invoice.recordStatus === 'test') continue;
        const status = (invoice.status || '').toLowerCase();
        if (status !== 'unpaid' && status !== 'overdue' && status !== 'sent' && status !== 'partially paid') continue;

        const dayKey = dayKeyOfDate(invoice.dueDate);
        const diff = dayDiff(dayKey, scope.todayDayKey);
        if (diff == null || diff >= 0) continue;

        const total = Number(invoice.total_amount ?? 0);
        const paid = Number(invoice.amountPaid ?? 0);
        const credited = Number(invoice.creditedAmount ?? 0);
        const outstanding = Math.max(0, total - paid - credited);
        const hasMoney = Number.isFinite(outstanding) && outstanding > 0;

        // ATRIUM FINANCIALS: follow-up states gate VISIBILITY only.
        const followUp = scope.followUpByTarget.get(`invoice:${String(invoice.id)}`) ?? null;
        const surface = followUpSurfaceFor(followUp, scope.todayDayKey);
        // ATRIUM §4.3 GUARD: a RESOLVED follow-up must never bury an unpaid
        // obligation. Snoozes and promises hide until their date BY DESIGN
        // (they return automatically); "resolved" has no date to return on,
        // so if money is still outstanding the row stays visible.
        const resolvedButOwing = !!followUp && String(followUp.status || '').toLowerCase() === 'resolved' && hasMoney;
        if (!surface.visible && !resolvedButOwing) continue;

        const reasons: string[] = [`${Math.abs(diff)} day(s) past the due date`];
        let score = ATTENTION_BASE_SCORE.invoice_overdue;
        score += Math.min(MOD_OVERDUE_MAX, Math.abs(diff) * MOD_OVERDUE_PER_DAY);
        if (hasMoney) {
            reasons.push('payment outstanding');
            score += MOD_MONEY_AT_RISK;
        }
        if (surface.reason === 'promise to pay broken') reasons.push('promised payment date passed unpaid');
        if (followUp?.status === 'disputed') reasons.push('disputed — awaiting review resolution');
        if (resolvedButOwing) reasons.push('follow-up was resolved but the balance is still outstanding');

        pushItem(items, {
            key: `invoice:${invoice.id}`,
            kind: 'invoice_overdue',
            title: invoice.invoiceNumber ? `Invoice ${invoice.invoiceNumber}` : 'Overdue invoice',
            detail: invoice.matter?.title ? `Billing on ${invoice.matter.title}` : 'Billing',
            urgency: 'warning',
            score,
            reasons,
            dueDayKey: dayKey,
            daysUntil: diff,
            dueLabel: describeDaysUntil(diff),
            record: { view: 'invoiceDetail', id: invoice.id },
            assigneeIds: [],
            source: 'verified',
            recommendedAction: resolvedButOwing
                ? 'The follow-up was closed without settlement — record the payment or reopen the follow-up'
                : surface.surface === 'resurface'
                    ? 'The deferral expired — follow up, record the payment or re-snooze with a new date'
                    : 'Follow up on payment or record a payment',
            // ATRIUM §1.2/§4.2: a disputed invoice is BEING HANDLED (it sits in
            // the review queue) — but it is never completed while money is owed.
            operationalState: followUp?.status === 'disputed' ? 'in_progress' : 'needs_attention',
        });
    }
    return items;
}

function collectServiceCharges(input: AttentionInput, scope: AttentionScope): AttentionItem[] {
    if (!scope.hasPropertyFeatures) return [];
    const items: AttentionItem[] = [];

    // WAVE 4 ①A (2026-12-26): first pass — evaluate every unpaid, surfaced
    // charge row; second pass — group the rows by ASSESSMENT (same unit +
    // resident + billing period) so one obligation appears ONCE with its
    // component breakdown instead of N fragments. The group identity never
    // merges across units, residents, assessments or periods; a group of
    // one renders exactly like the single-row item did before (same key,
    // same shape — follow-up targets and deep links are unchanged).
    const eligible: Array<{
        charge: AttentionServiceCharge;
        id: string;
        balance: number;
        daysLate: number;
        diff: number | null;
        dayKey: string | null;
        reasons: string[];
        score: number;
        operationalState: AttentionOperationalState;
        resolvedButOwing: boolean;
    }> = [];

    for (const charge of input.serviceCharges || []) {
        if (!charge) continue;
        const id = String(charge._id ?? charge.id ?? '');
        if (!id) continue;

        const status = (charge.serviceChargeStatus || '').toUpperCase();
        if (status === 'PAID_FULLY') continue;

        const dayKey = dayKeyOfDate(charge.nextDueDate);
        const diff = dayKey ? dayDiff(dayKey, scope.todayDayKey) : null;
        const isDefaulter = charge.isDefaulter === true;
        const storedOverdue = Number(charge.daysOverdue ?? 0) > 0;
        // A charge with no usable date can still be a defaulter on record.
        if (!(isDefaulter || storedOverdue || (diff != null && diff < 0))) continue;

        const daysLate = diff != null && diff < 0 ? Math.abs(diff) : Math.max(1, Number(charge.daysOverdue ?? 0));
        const balance = Number(charge.outstandingBalance ?? charge.amount ?? 0);
        const hasMoney = Number.isFinite(balance) && balance > 0;

        // ATRIUM FINANCIALS: follow-up states gate VISIBILITY only.
        const followUp = scope.followUpByTarget.get(`service_charge:${id}`) ?? null;
        const surface = followUpSurfaceFor(followUp, scope.todayDayKey);
        // ATRIUM §4.3 GUARD (mirrors the invoice collector): a resolved
        // follow-up never buries money that is still owed.
        const resolvedButOwing = !!followUp && String(followUp.status || '').toLowerCase() === 'resolved' && hasMoney;
        if (!surface.visible && !resolvedButOwing) continue;

        const reasons: string[] = [`${daysLate} day(s) overdue`];
        let score = ATTENTION_BASE_SCORE.service_charge_overdue;
        score += Math.min(MOD_OVERDUE_MAX, daysLate * MOD_OVERDUE_PER_DAY);
        if (hasMoney) {
            reasons.push('balance outstanding');
            score += MOD_MONEY_AT_RISK;
        }
        if (isDefaulter) reasons.push('flagged as defaulter');
        if (surface.reason === 'promise to pay broken') reasons.push('promised payment date passed unpaid');
        if (followUp?.status === 'disputed') reasons.push('disputed — awaiting review resolution');

        eligible.push({
            charge,
            id,
            balance: hasMoney ? balance : 0,
            daysLate,
            diff,
            dayKey,
            reasons,
            score,
            operationalState: followUp?.status === 'disputed' ? 'in_progress' : 'needs_attention',
            resolvedButOwing,
        });
    }

    // Second pass — group by assessment identity. The group key IS the
    // obligation identity: unit + resident + billing period (the due-date
    // day key + cycle as the legacy fallback). It must never merge across
    // units, residents, assessments or periods — and it feeds the item key,
    // so two assessments of the same unit can never collide.
    const groups = new Map<string, typeof eligible>();
    for (const row of eligible) {
        const c = row.charge;
        const periodId = String(c.billingPeriod || '').trim()
            || (row.dayKey ? `${row.dayKey}${c.cycle ? `|${c.cycle}` : ''}` : `undated|${c.category || ''}`);
        const groupKey = `unit:${String(c.unitId ?? '')}|tenant:${String(c.tenantId ?? '')}|period:${periodId}`;
        const bucket = groups.get(groupKey);
        if (bucket) bucket.push(row);
        else groups.set(groupKey, [row]);
    }

    for (const [groupKey, rows] of groups) {
        const naira = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;

        if (rows.length === 1) {
            // ─── SINGLE-ROW OBLIGATION — the historical shape, unchanged. ───
            const row = rows[0];
            const charge = row.charge;
            pushItem(items, {
                key: `service_charge:${row.id}`,
                kind: 'service_charge_overdue',
                title: charge.category ? `Service charge — ${charge.category}` : 'Service charge',
                detail: 'Estate service charge',
                urgency: 'critical',
                score: row.score,
                reasons: row.reasons,
                dueDayKey: row.dayKey || null,
                daysUntil: row.diff != null ? row.diff : -row.daysLate,
                dueLabel: describeDaysUntil(row.diff != null ? row.diff : -row.daysLate),
                record: { view: 'billing' },
                assigneeIds: [],
                source: 'verified',
                recommendedAction: 'Follow up with the resident or record a payment',
                operationalState: row.operationalState,
            });
            continue;
        }

        // ─── CONSOLIDATED ASSESSMENT — one obligation with a breakdown. ───
        // The worst member drives urgency/score/date; the money is the sum
        // of the members' outstanding balances (each member's follow-up
        // semantics were already evaluated in the first pass).
        const worst = rows.reduce((a, b) => (b.score > a.score ? b : a));
        const total = rows.reduce((s, r) => s + (Number.isFinite(r.balance) ? r.balance : 0), 0);
        const breakdown = rows.map((r) => ({
            label: r.charge.category || 'Component',
            amount: Number.isFinite(r.balance) ? Math.round(r.balance) : 0,
        }));
        const sortedByAge = [...rows].sort((a, b) => (a.diff ?? -a.daysLate) - (b.diff ?? -b.daysLate));
        const oldest = sortedByAge[0];
        const disputed = rows.some((r) => r.charge && (scope.followUpByTarget.get(`service_charge:${r.id}`)?.status) === 'disputed');

        pushItem(items, {
            key: `service_charge_assessment:${groupKey}`,
            kind: 'service_charge_overdue',
            title: `Service charge assessment — ${rows.length} components`,
            detail: `Estate service charge · one assessment, ${rows.length} unpaid components · ${naira(total)} outstanding`,
            breakdown,
            urgency: 'critical',
            score: worst.score,
            reasons: [
                ...new Set(rows.flatMap((r) => r.reasons)),
                `components: ${breakdown.map((b) => `${b.label} ${naira(b.amount)}`).join(', ')}`,
            ],
            dueDayKey: oldest.dayKey || null,
            daysUntil: oldest.diff != null ? oldest.diff : -oldest.daysLate,
            dueLabel: describeDaysUntil(oldest.diff != null ? oldest.diff : -oldest.daysLate),
            record: { view: 'billing' },
            assigneeIds: [],
            source: 'verified',
            recommendedAction: 'Follow up with the resident or record a payment',
            operationalState: disputed ? 'in_progress' : worst.operationalState,
        });
    }
    return items;
}

function collectEstateActions(input: AttentionInput, scope: AttentionScope): AttentionItem[] {
    if (!scope.hasPropertyFeatures) return [];
    const items: AttentionItem[] = [];

    // ATRIUM §1.2 — the bucket bands CARRY the operational state: what is
    // waiting (needs attention), what is moving (in progress), what is on the
    // calendar (upcoming) and what has been dealt with (completed). One
    // deriveBuckets output feeds both this lane and the operations command
    // centre — there is no second opinion and no duplicated row.
    const buckets = input.estateBuckets;
    if (buckets) {
        const bands: Array<[AttentionBucketRow[] | null | undefined, AttentionOperationalState]> = [
            [buckets.overdue, 'needs_attention'],
            [buckets.needsAttention, 'needs_attention'],
            [buckets.inProgress, 'in_progress'],
            [buckets.upcoming, 'upcoming'],
            [buckets.completed, 'completed'],
        ];
        for (const [rows, state] of bands) {
            for (const row of rows || []) {
                if (!row || !row.key || !row.label || !(row.count > 0)) continue;
                const kind: AttentionKind = row.target === 'maintenance' ? 'maintenance_issue' : 'estate_operations';
                const urgency: AttentionUrgency = row.tone === 'danger'
                    ? 'critical'
                    : row.tone === 'warning'
                        ? 'warning'
                        : row.tone === 'success'
                            ? 'info'
                            : 'notice';
                const score = ATTENTION_BASE_SCORE[kind] + (row.tone === 'danger' ? MOD_HIGH_PRIORITY : 0);
                pushItem(items, {
                    key: `estate:${row.key}`,
                    kind,
                    title: row.label,
                    detail: row.target === 'maintenance' ? 'Maintenance & repairs' : 'Estate operations',
                    urgency,
                    score,
                    reasons: [`${row.count} item(s) waiting`, `area: ${row.target}`],
                    dueDayKey: null,
                    daysUntil: null,
                    dueLabel: '',
                    record: { view: 'operations', context: { target: row.target } },
                    assigneeIds: [],
                    source: 'verified',
                    recommendedAction: state === 'completed'
                        ? 'Nothing to do — handled in Estate Operations'
                        : 'Open Estate Operations to action it',
                    operationalState: state,
                });
            }
        }
        return items;
    }

    // Legacy fallback (assistant parity + callers that only pass the
    // flattened priority actions): everything reads as needing attention.
    for (const action of input.estateActions || []) {
        if (!action || !action.key || !(action.count > 0)) continue;
        const urgency: AttentionUrgency = action.tone === 'danger' ? 'critical' : action.tone === 'warning' ? 'warning' : 'notice';
        const score = ATTENTION_BASE_SCORE.estate_operations + (action.tone === 'danger' ? MOD_HIGH_PRIORITY : 0);

        pushItem(items, {
            key: `estate:${action.key}`,
            kind: 'estate_operations',
            title: action.label,
            detail: 'Estate operations',
            urgency,
            score,
            reasons: [`${action.count} item(s) waiting`, `area: ${action.target}`],
            dueDayKey: null,
            daysUntil: null,
            dueLabel: '',
            record: { view: 'operations', context: { target: action.target } },
            assigneeIds: [],
            source: 'verified',
            recommendedAction: 'Open Estate Operations to action it',
            operationalState: 'needs_attention',
        });
    }
    return items;
}

/**
 * Server-generated insights. Entity-bound rows are shown only when the entity
 * is visible to this user; firm-scoped rows are shown to firm-wide roles only.
 * This is what stops a deadline insight about another lawyer's matter reaching
 * a paralegal's dashboard.
 */
/**
 * Filter out generated insights whose linked task is already completed/done.
 * Morning briefings (category === 'briefing' or non-task entities) are
 * preserved as point-in-time snapshots.
 */
export function filterLiveInsights<T extends AttentionInsight>(
    insights: readonly T[] | null | undefined,
    tasks: readonly AttentionTask[] | null | undefined,
): T[] {
    if (!insights || insights.length === 0) return [];
    const taskList = tasks || [];
    return insights.filter((insight) => {
        if (!insight) return false;
        const entityType = String(insight.entityType || '').toLowerCase();
        if (entityType !== 'task') return true;
        const entityId = insight.entityId ? String(insight.entityId) : '';
        if (!entityId) return true;
        const linkedTask = taskList.find(
            (t) => String(t?.id ?? '') === entityId || String((t as any)?._id ?? '') === entityId,
        );
        if (linkedTask && isTaskDone(linkedTask.status)) {
            return false;
        }
        return true;
    });
}

function collectInsights(input: AttentionInput, scope: AttentionScope): AttentionItem[] {
    const items: AttentionItem[] = [];
    for (const insight of filterLiveInsights(input.insights, input.tasks)) {
        if (!insight || !insight._id || !insight.title) continue;

        const entityType = (insight.entityType || '').toLowerCase();
        const entityId = insight.entityId ? String(insight.entityId) : '';
        if (entityType) {
            if (entityType === 'matter') {
                if (!entityId || !scope.visibleMatterIds.has(entityId)) continue;
            } else if (entityType === 'task') {
                const task = (input.tasks || []).find(
                    (t) => String(t?.id ?? '') === entityId || String((t as any)?._id ?? '') === entityId,
                );
                if (!task || !canSeeAssignedRecord(task, scope.userId, scope.isFirmWide)) continue;
                if (isTaskDone(task.status)) continue;
            } else if (entityType === 'event') {
                const event = (input.events || []).find((e) => String(e?.id ?? '') === entityId);
                if (!event) continue;
                if (event.matterId && !scope.visibleMatterIds.has(String(event.matterId))) continue;
                if (!event.matterId && !scope.isFirmWide) continue;
            } else if (!scope.isFirmWide) {
                // Unknown or firm-level entity type (e.g. 'service_charge', 'firm'):
                // only firm-wide roles may read a firm-scoped finding.
                continue;
            }
        } else if (!scope.isFirmWide) {
            continue;
        }

        const severity = (insight.severity || 'info').toLowerCase();
        const urgency: AttentionUrgency = severity === 'critical' ? 'critical' : severity === 'warning' ? 'warning' : 'notice';

        pushItem(items, {
            key: `insight:${insight._id}`,
            kind: 'insight',
            title: insight.title,
            detail: insight.body || 'Generated by the practice intelligence engine',
            urgency,
            score: ATTENTION_BASE_SCORE.insight,
            reasons: [`${insight.category || 'insight'} insight`, 'generated recommendation'],
            dueDayKey: null,
            daysUntil: null,
            dueLabel: '',
            record: insightRecordRef(insight, input, scope),
            assigneeIds: [],
            source: 'insight',
            recommendedAction: 'Review the underlying record',
            operationalState: 'needs_attention',
        });
    }
    return items;
}

function insightRecordRef(
    insight: AttentionInsight,
    input: AttentionInput,
    scope: AttentionScope,
): AttentionRecordRef {
    const entityType = (insight.entityType || '').toLowerCase();
    const entityId = insight.entityId ? String(insight.entityId) : null;
    if (entityType === 'task' && entityId) {
        return { view: 'tasks', id: entityId, context: { openTask: entityId, openedFrom: 'dashboard' } };
    }
    if (entityType === 'matter' && entityId) {
        return { view: 'matterDetail', id: entityId, context: { openedFrom: 'dashboard' } };
    }
    if (entityType === 'event' && entityId) {
        const event = (input.events || []).find((e) => String(e?.id ?? '') === entityId);
        return event?.matterId && scope.visibleMatterIds.has(String(event.matterId))
            ? { view: 'matterDetail', id: String(event.matterId), context: { openedFrom: 'dashboard' } }
            : { view: 'calendar', id: entityId };
    }
    return { view: 'dashboard' };
}

// ─── ATRIUM §1.1 — lease expiry, approvals, completions ───────────────────

function collectTenancies(input: AttentionInput, scope: AttentionScope): AttentionItem[] {
    if (!scope.hasPropertyFeatures) return [];
    const items: AttentionItem[] = [];
    for (const tenancy of input.tenancies || []) {
        if (!tenancy) continue;
        const id = String(tenancy.id ?? tenancy._id ?? '');
        if (!id) continue;
        const status = (tenancy.status || '').toLowerCase();
        // An ended tenancy is history — its lease date cannot expire again.
        if (status && status !== 'active' && status !== 'suspended') continue;

        const dayKey = dayKeyOfDate(tenancy.endDate);
        const diff = dayDiff(dayKey, scope.todayDayKey);
        if (diff == null) continue;
        if (diff > TENANCY_EXPIRY_WINDOW_DAYS) continue;

        const expired = diff < 0;
        const who = tenancy.unitName || tenancy.tenantName || tenancy.unitKey || '';
        const reasons: string[] = expired
            ? [`lease expired ${Math.abs(diff)} day(s) ago — the tenancy row is still active`]
            : [`lease ends in ${diff} day(s)`];
        let score = ATTENTION_BASE_SCORE.tenancy_expiry;
        if (expired) {
            score += Math.min(MOD_OVERDUE_MAX, Math.abs(diff) * MOD_OVERDUE_PER_DAY);
        } else if (diff <= 14) {
            reasons.push('renewal decision needed soon');
            score += MOD_DUE_TODAY;
        }

        pushItem(items, {
            key: `tenancy:${id}`,
            kind: 'tenancy_expiry',
            title: expired ? `Lease expired${who ? ` — ${who}` : ''}` : `Lease expiring${who ? ` — ${who}` : ''}`,
            detail: 'Tenancy lease',
            urgency: expired ? 'warning' : diff <= 14 ? 'warning' : 'notice',
            score,
            reasons,
            dueDayKey: dayKey,
            daysUntil: diff,
            dueLabel: describeDaysUntil(diff),
            record: tenancy.propertyId || tenancy.propertyCustomId
                ? {
                    view: 'propertyDetail',
                    id: String(tenancy.propertyId || tenancy.propertyCustomId),
                    context: { tab: 'units', reason: 'lease_expired', openedFrom: 'attentionCentre' },
                }
                : { view: 'properties' },
            assigneeIds: [],
            source: 'verified',
            recommendedAction: expired
                ? 'Renew, transfer or formally end the tenancy'
                : 'Open the lease and start the renewal decision',
            operationalState: expired ? 'needs_attention' : 'upcoming',
        });
    }
    return items;
}

function collectPendingApprovals(input: AttentionInput, scope: AttentionScope): AttentionItem[] {
    if (!scope.canViewBilling) return [];
    const items: AttentionItem[] = [];
    for (const approval of input.pendingApprovals || []) {
        if (!approval) continue;
        const id = String(approval._id ?? approval.id ?? '');
        if (!id) continue;
        const type = approval.approvalType || 'approval';
        const kobo = Number(approval.amountKobo ?? 0);
        const reasons: string[] = [`type: ${type.replace(/_/g, ' ')}`];
        if (Number.isFinite(kobo) && kobo > 0) reasons.push('money gated behind this decision');
        if (approval.requestedByEmail) reasons.push(`requested by ${approval.requestedByEmail}`);

        pushItem(items, {
            key: `approval:${id}`,
            kind: 'pending_approval',
            title: approval.title || `${type.replace(/_/g, ' ')} awaiting decision`,
            detail: 'Financial approval queue',
            urgency: 'warning',
            score: ATTENTION_BASE_SCORE.pending_approval,
            reasons,
            dueDayKey: null,
            daysUntil: null,
            dueLabel: '',
            record: {
                view: 'billing',
                context: { billingTab: 'reports', approvalsPanel: true, openedFrom: 'attentionCentre' },
            },
            assigneeIds: [],
            source: 'verified',
            recommendedAction: 'Approve or reject the request',
            operationalState: 'needs_attention',
        });
    }
    return items;
}

/** ATRIUM §1.2 "What has been completed?" — recent, REAL settlements and
 *  resolutions read straight off the source records. A row appears here ONLY
 *  because the underlying record says it is done (follow-up resolved with a
 *  timestamp, invoice fully paid with a paid date, service charge PAID_FULLY
 *  with a payment date) — never because someone toggled a card. */
function collectCompletedWork(input: AttentionInput, scope: AttentionScope): AttentionItem[] {
    const items: AttentionItem[] = [];

    const withinWindow = (dayKey: string): number | null => {
        const diff = dayDiff(dayKey, scope.todayDayKey);
        if (diff == null) return null;
        if (diff > 0 || diff < -ATTENTION_COMPLETED_WINDOW_DAYS) return null;
        return Math.abs(diff);
    };

    // Resolved follow-ups — the audited, accounting-safe "handled" record.
    if (scope.canViewBilling) {
        for (const followUp of input.followUps || []) {
            if (!followUp || !followUp.targetId) continue;
            if ((followUp.status || '').toLowerCase() !== 'resolved') continue;
            const resolvedOn = dayKeyOfDate(followUp.resolvedAt ?? followUp.updatedAt);
            const ago = withinWindow(resolvedOn);
            if (ago == null) continue;
            const isInvoice = String(followUp.targetType) === 'invoice';
            const activeKey = `${isInvoice ? 'invoice' : 'service_charge'}:${String(followUp.targetId)}`;
            pushItem(items, {
                key: `followup-resolved:${followUp.targetType}:${followUp.targetId}`,
                kind: isInvoice ? 'invoice_overdue' : 'service_charge_overdue',
                title: isInvoice ? `Invoice ${followUp.targetId} follow-up resolved` : 'Service charge follow-up resolved',
                detail: 'Marked resolved in the follow-up workflow',
                urgency: 'info',
                score: 20,
                reasons: [`resolved ${ago === 0 ? 'today' : `${ago} day(s) ago`}`],
                dueDayKey: null,
                daysUntil: null,
                dueLabel: '',
                record: isInvoice
                    ? { view: 'invoiceDetail', id: String(followUp.targetId) }
                    : { view: 'billing' },
                assigneeIds: [],
                source: 'verified',
                recommendedAction: 'Nothing further to do',
                operationalState: 'completed',
                completedFor: activeKey,
                completedDayKey: resolvedOn || null,
            });
        }
    }

    // Invoices settled in full — a REAL paid record, recent only.
    if (scope.canViewBilling) {
        for (const invoice of input.invoices || []) {
            if (!invoice || !invoice.id) continue;
            if (invoice.recordStatus === 'voided' || invoice.recordStatus === 'test') continue;
            const status = (invoice.status || '').toLowerCase();
            if (status !== 'paid') continue;
            const paidOn = dayKeyOfDate(invoice.paidDate);
            const ago = withinWindow(paidOn);
            if (ago == null) continue;
            pushItem(items, {
                key: `invoice-paid:${invoice.id}`,
                kind: 'invoice_overdue',
                title: invoice.invoiceNumber ? `Invoice ${invoice.invoiceNumber} paid in full` : 'Invoice paid in full',
                detail: invoice.matter?.title ? `Billing on ${invoice.matter.title}` : 'Billing',
                urgency: 'info',
                score: 20,
                reasons: [`paid ${ago === 0 ? 'today' : `${ago} day(s) ago`}`],
                dueDayKey: null,
                daysUntil: null,
                dueLabel: '',
                record: { view: 'invoiceDetail', id: invoice.id },
                assigneeIds: [],
                source: 'verified',
                recommendedAction: 'Nothing further to do',
                operationalState: 'completed',
                completedFor: `invoice:${String(invoice.id)}`,
                completedDayKey: paidOn || null,
            });
        }
    }

    // Service charges settled in full this window.
    if (scope.hasPropertyFeatures) {
        for (const charge of input.serviceCharges || []) {
            if (!charge) continue;
            const id = String(charge._id ?? charge.id ?? '');
            if (!id) continue;
            if ((charge.serviceChargeStatus || '').toUpperCase() !== 'PAID_FULLY') continue;
            const paidOn = dayKeyOfDate(charge.lastPaidDate);
            const ago = withinWindow(paidOn);
            if (ago == null) continue;
            pushItem(items, {
                key: `service_charge-paid:${id}`,
                kind: 'service_charge_overdue',
                title: charge.category ? `Service charge — ${charge.category} — settled` : 'Service charge settled',
                detail: 'Estate service charge',
                urgency: 'info',
                score: 20,
                reasons: [`paid ${ago === 0 ? 'today' : `${ago} day(s) ago`}`],
                dueDayKey: null,
                daysUntil: null,
                dueLabel: '',
                record: { view: 'billing' },
                assigneeIds: [],
                source: 'verified',
                recommendedAction: 'Nothing further to do',
                operationalState: 'completed',
                completedFor: `service_charge:${id}`,
                completedDayKey: paidOn || null,
            });
        }
    }

    // Tasks completed this window — only when the record carries a real
    // completion timestamp (updateTaskStatus stamps completedAt).
    for (const task of input.tasks || []) {
        if (!task || !task.id || !task.title) continue;
        if (!isTaskDone(task.status)) continue;
        const completedOn = dayKeyOfDate((task as any).completedAt);
        const ago = withinWindow(completedOn);
        if (ago == null) continue;
        pushItem(items, {
            key: `task-done:${task.id}`,
            kind: 'task_overdue',
            title: task.title,
            detail: 'Task completed',
            urgency: 'info',
            score: 20,
            reasons: [`completed ${ago === 0 ? 'today' : `${ago} day(s) ago`}`],
            dueDayKey: null,
            daysUntil: null,
            dueLabel: '',
            record: { view: 'tasks', id: task.id, context: { openTask: task.id, openedFrom: 'dashboard' } },
            assigneeIds: Array.isArray(task.assignedUsers) ? task.assignedUsers : [],
            source: 'verified',
            recommendedAction: 'Nothing further to do',
            operationalState: 'completed',
            completedFor: `task:${String(task.id)}`,
            completedDayKey: completedOn || null,
        });
    }

    return items;
}

// ─── The feed ────────────────────────────────────────────────────────────────

/** Build the scope the collectors share (one place where visibility is resolved). */
export function buildAttentionScope(input: AttentionInput): AttentionScope {
    const todayDayKey = input.todayDayKey || lagosToday();
    const visibleMatterIds = new Set<string>();
    const matterTitleById = new Map<string, string>();
    for (const matter of input.matters || []) {
        if (!matter || !matter.id) continue;
        matterTitleById.set(String(matter.id), matter.title || '');
        if (matter.archivedAt) continue;
        if (canSeeAssignedRecord(matter, input.userId, input.isFirmWide)) {
            visibleMatterIds.add(String(matter.id));
        }
    }
    // ATRIUM FINANCIALS: index follow-up states by their target so the money
    // collectors can honour promise-to-pay / snooze / dispute visibility.
    const followUpByTarget = new Map<string, AttentionFollowUp>();
    for (const f of input.followUps || []) {
        if (!f || !f.targetId) continue;
        followUpByTarget.set(`${f.targetType}:${String(f.targetId)}`, f);
    }
    return {
        todayDayKey,
        userId: String(input.userId ?? ''),
        isFirmWide: input.isFirmWide,
        canViewBilling: input.canViewBilling === true,
        hasPropertyFeatures: input.hasPropertyFeatures === true,
        matterTitleById,
        visibleMatterIds,
        followUpByTarget,
    };
}

/**
 * The one attention feed. Deterministic for a given input: same records, same
 * order. Items are sorted by score, then by proximity of their date, then by
 * title, so the list never shuffles between renders.
 */
export function buildAttentionFeed(input: AttentionInput): AttentionFeed {
    const scope = buildAttentionScope(input);
    let items: AttentionItem[] = [
        ...collectTasks(input, scope),
        ...collectHearings(input, scope),
        ...collectMatterPostures(input, scope),
        ...collectInvoices(input, scope),
        ...collectServiceCharges(input, scope),
        ...collectTenancies(input, scope),
        ...collectPendingApprovals(input, scope),
        ...collectEstateActions(input, scope),
        ...collectInsights(input, scope),
        ...collectCompletedWork(input, scope),
    ];

    // ATRIUM §1.2 DEDUP GUARD: a completed row whose obligation is STILL
    // represented by an active row is dropped (e.g. a resolved follow-up on
    // an invoice that is again overdue), and of two completed rows for the
    // same obligation (a paid invoice AND its resolved follow-up) the first
    // wins. An obligation may never appear in two states at once.
    const activeKeys = new Set<string>(
        items.filter((i) => i.operationalState !== 'completed').map((i) => i.key),
    );
    const seenCompletedFor = new Set<string>();
    items = items.filter((item) => {
        if (item.operationalState !== 'completed') return true;
        const target = item.completedFor || null;
        if (target) {
            if (activeKeys.has(target)) return false;
            if (seenCompletedFor.has(target)) return false;
            seenCompletedFor.add(target);
        }
        return true;
    });

    // Deduplicate defensively (a malformed record could produce the same key).
    // Insight rows ALSO collapse on headline (case/whitespace folded): the
    // server regenerates the same advisory row on later scans (the owner's
    // 2026-12-21 screenshot shows the same "Past Event" advice three times),
    // and three identical headlines are one obligation wearing three ids. The
    // FIRST occurrence wins — getInsights returns newest first, so the
    // freshest advice survives, the stale repeats disappear.
    const byKey = new Map<string, AttentionItem>();
    const seenInsightTitles = new Set<string>();
    for (const item of items) {
        if (item.kind === 'insight') {
            const titleKey = item.title.trim().toLowerCase().replace(/\s+/g, ' ');
            if (seenInsightTitles.has(titleKey)) continue;
            seenInsightTitles.add(titleKey);
            byKey.set(item.key, item);
        } else if (!byKey.has(item.key)) {
            byKey.set(item.key, item);
        }
    }

    const ordered = [...byKey.values()].sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const ad = a.daysUntil == null ? Number.POSITIVE_INFINITY : Math.abs(a.daysUntil);
        const bd = b.daysUntil == null ? Number.POSITIVE_INFINITY : Math.abs(b.daysUntil);
        if (ad !== bd) return ad - bd;
        return a.title.localeCompare(b.title);
    });

    const counts: AttentionCounts = { critical: 0, warning: 0, notice: 0, info: 0 };
    const byKind: Partial<Record<AttentionKind, number>> = {};
    let actionableTotal = 0;
    let completedCount = 0;
    for (const item of ordered) {
        counts[item.urgency] = (counts[item.urgency] ?? 0) + 1;
        byKind[item.kind] = (byKind[item.kind] ?? 0) + 1;
        if (item.operationalState === 'completed') completedCount += 1;
        else actionableTotal += 1;
    }

    return {
        items: ordered,
        counts,
        byKind,
        total: ordered.length,
        // ATRIUM §1.2: the badge counts WORK, not settlement history.
        actionableTotal,
        completedCount,
    };
}

/** The subset worth showing by default: the most urgent items first. */
export function topAttentionItems(feed: AttentionFeed, limit = 6): AttentionItem[] {
    return feed.items.slice(0, Math.max(0, limit));
}

// ─── Accordion grouping (the NEEDS ATTENTION section's model layer) ─────

/** Accordion group labels — one group per kind, in the documented ladder
 *  order (the same hierarchy as ATTENTION_BASE_SCORE, most urgent kind
 *  first, generated advice last). The UI renders these strings verbatim so
 *  the section reads the same on every surface. */
export const ATTENTION_GROUP_LABELS: Record<AttentionKind, string> = {
    task_overdue: 'Overdue tasks',
    hearing_due: 'Hearings & court dates',
    service_charge_overdue: 'Service charge arrears',
    invoice_overdue: 'Overdue invoices',
    tenancy_expiry: 'Expiring & expired tenancies',
    maintenance_issue: 'Maintenance issues',
    pending_approval: 'Pending approvals',
    review_due: 'File reviews',
    task_due: 'Due & upcoming tasks',
    estate_operations: 'Estate operations',
    insight: 'AI insights',
};

export interface AttentionGroup {
    key: AttentionKind;
    label: string;
    /** The WORST urgency in the group — drives the header dot and badge. */
    urgency: AttentionUrgency;
    items: AttentionItem[];
}

/** Group the feed for the accordion: non-empty groups only, ladder order
 *  (base score descending), each group keeping the feed's deterministic
 *  item order (score, then date proximity, then title). Pure — the
 *  component renders this; nothing re-groups or re-sorts on its own. */
export function groupAttentionItems(items: AttentionItem[]): AttentionGroup[] {
    const byKind = new Map<AttentionKind, AttentionItem[]>();
    for (const item of items || []) {
        const list = byKind.get(item.kind);
        if (list) list.push(item);
        else byKind.set(item.kind, [item]);
    }
    const kinds = [...byKind.keys()].sort(
        (a, b) => ATTENTION_BASE_SCORE[b] - ATTENTION_BASE_SCORE[a]
    );
    return kinds.map((kind) => {
        const groupItems = byKind.get(kind)!;
        let worst: AttentionUrgency = 'info';
        for (const item of groupItems) {
            if (URGENCY_ORDER[item.urgency] < URGENCY_ORDER[worst]) worst = item.urgency;
        }
        return {
            key: kind,
            label: ATTENTION_GROUP_LABELS[kind],
            urgency: worst,
            items: groupItems,
        };
    });
}

// ─── ATRIUM §1.2 — operational-state sections (the control panel lanes) ───

export const ATTENTION_STATE_LABELS: Record<AttentionOperationalState, string> = {
    needs_attention: 'Needs attention',
    in_progress: 'In progress',
    upcoming: 'Upcoming',
    completed: 'Completed',
};

const ATTENTION_STATE_ORDER: AttentionOperationalState[] = ['needs_attention', 'in_progress', 'upcoming', 'completed'];

export interface AttentionStateSection {
    state: AttentionOperationalState;
    label: string;
    /** Kind lanes for the three active sections. */
    groups: AttentionGroup[];
    /** The Completed section renders a flat, most-recent-first list. */
    items: AttentionItem[];
}

/** Partition the feed into the four operational-state sections. The active
 *  sections keep the kind lanes; Completed is one flat history list — it is
 *  an answer ("what has been done"), not a work queue. Pure and
 *  deterministic: fixed section order, fixed lane ladder inside. */
export function groupAttentionByState(items: AttentionItem[]): AttentionStateSection[] {
    const byState = new Map<AttentionOperationalState, AttentionItem[]>();
    for (const item of items || []) {
        const state = item.operationalState || 'needs_attention';
        const list = byState.get(state);
        if (list) list.push(item);
        else byState.set(state, [item]);
    }
    return ATTENTION_STATE_ORDER
        .filter((state) => (byState.get(state) || []).length > 0)
        .map((state) => {
            const stateItems = byState.get(state)!;
            return {
                state,
                label: ATTENTION_STATE_LABELS[state],
                groups: state === 'completed' ? [] : groupAttentionItems(stateItems),
                items:
                    state === 'completed'
                        ? [...stateItems].sort((a, b) => {
                            const ak = a.completedDayKey || '';
                            const bk = b.completedDayKey || '';
                            if (ak !== bk) return bk.localeCompare(ak);
                            return b.score - a.score;
                        })
                        : [],
            };
        });
}

/** True when the feed has anything at or above warning urgency. */
export function hasUrgentAttention(feed: AttentionFeed): boolean {
    return feed.counts.critical > 0 || feed.counts.warning > 0;
}

/** Ordering helper for UI chips. */
export function urgencyRank(urgency: AttentionUrgency): number {
    return URGENCY_ORDER[urgency];
}

/** The role predicate the model expects, re-exported so call sites do not import two modules. */
export { isFirmWideRole };

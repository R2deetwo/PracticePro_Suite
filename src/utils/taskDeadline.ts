/**
 * taskDeadline — THE one definition of "is this task overdue, and by how much?"
 * (Intelligent Workspace round, 2026-12-21 — audit defect D1).
 *
 * WHY THIS EXISTS: before this module the product answered that question four
 * different ways —
 *   • dashboardKpis.overdueTasksCount  compared raw timestamps (< now)
 *   • TasksWidget                     floored to local midnight (parseDateString)
 *   • DailyFocusView                  compared Date objects, High priority only
 *   • convex/proactive#scanDeadlines   compared timestamps, server clock
 * They disagreed on timezone flooring, on the casing of the done status
 * ('done' vs 'Done') and on scope, so a user could read "0 overdue" in the
 * KPI card while the widget beside it listed three overdue rows.
 *
 * THE RULES (pinned by tests/unit/taskDeadline.test.ts):
 *   1. Day arithmetic is LAGOS-ANCHORED. A stored value is reduced to its
 *      Lagos day key ('YYYY-MM-DD') with lagosDayKeyOf — the same anchor every
 *      court/diary surface uses — then compared with postureDayDiff, the same
 *      strict day-key math the matter posture engine uses. A bare day key is
 *      never re-interpreted through the device timezone.
 *   2. 'done' is case-insensitive and accepts the legacy 'completed' spelling.
 *      Status drift must never resurrect finished work.
 *   3. An absent or unparseable due date is NOT a deadline. It never becomes
 *      overdue and never crashes a list.
 *   4. Overdue is a DAY comparison, not an instant comparison: a task due
 *      today is due today until the Lagos day ends, everywhere on earth.
 *
 * Pure module: no React, no Convex, no Date-now side effects (the caller
 * supplies `now`/`todayDayKey`, defaulting to the Lagos clock).
 */

import { lagosDayKeyOf, lagosToday } from './lagosDate';
import { postureDayDiff } from '../legal/matterStatusEngine';

/** A due date as stored anywhere in the product. */
export type DueDateValue = string | number | Date | null | undefined;

export interface DeadlineBearing {
    id?: string;
    status?: string | null;
    dueDate?: DueDateValue;
    [key: string]: any;
}

/** How far ahead a task still counts as "due soon" rather than merely upcoming. */
export const DUE_SOON_DAYS = 3;

/** Statuses that mean the work is finished. Lowercase, trimmed. */
const DONE_STATUSES = new Set(['done', 'completed', 'complete']);

/**
 * The canonical lowercase status. 'Done' → 'done', ' completed ' → 'completed'.
 * An absent status normalises to '' (never 'done' — an unknown task is open).
 */
export function normaliseTaskStatus(status?: string | null): string {
    return typeof status === 'string' ? status.trim().toLowerCase() : '';
}

/** True when the record's status means the work is finished. */
export function isTaskDone(status?: string | null): boolean {
    return DONE_STATUSES.has(normaliseTaskStatus(status));
}

/** The Lagos day key of any stored due-date shape, or '' when unparseable. */
export function dueDayKeyOf(value: DueDateValue): string {
    if (value == null || value === '') return '';
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) return '';
        return lagosDayKeyOf(new Date(value));
    }
    return lagosDayKeyOf(value);
}

export type DeadlineState =
    | { state: 'none' }
    | { state: 'done' }
    | { state: 'overdue'; dayKey: string; daysOverdue: number }
    | { state: 'due_today'; dayKey: string }
    | { state: 'due_soon'; dayKey: string; daysUntil: number }
    | { state: 'upcoming'; dayKey: string; daysUntil: number };

/**
 * The one deadline state for a task-like record.
 *
 * `todayDayKey` defaults to the Lagos calendar day; tests inject a fixed key so
 * the derivation never depends on the machine clock.
 */
export function taskDeadlineState(
    task: DeadlineBearing | null | undefined,
    todayDayKey: string = lagosToday(),
): DeadlineState {
    if (!task) return { state: 'none' };
    if (isTaskDone(task.status)) return { state: 'done' };
    const dayKey = dueDayKeyOf(task.dueDate);
    if (!dayKey) return { state: 'none' };

    const diff = postureDayDiff(dayKey, todayDayKey);
    if (!Number.isFinite(diff)) return { state: 'none' };
    if (diff < 0) return { state: 'overdue', dayKey, daysOverdue: Math.abs(diff) };
    if (diff === 0) return { state: 'due_today', dayKey };
    if (diff <= DUE_SOON_DAYS) return { state: 'due_soon', dayKey, daysUntil: diff };
    return { state: 'upcoming', dayKey, daysUntil: diff };
}

/** True when the task is open and its Lagos due day has passed. */
export function isTaskOverdue(
    task: DeadlineBearing | null | undefined,
    todayDayKey: string = lagosToday(),
): boolean {
    return taskDeadlineState(task, todayDayKey).state === 'overdue';
}

/**
 * Days until (positive) or since (negative) the due day, or null when the
 * record carries no usable deadline. Used for sorting and compact labels.
 */
export function daysRelativeToDue(
    task: DeadlineBearing | null | undefined,
    todayDayKey: string = lagosToday(),
): number | null {
    const state = taskDeadlineState(task, todayDayKey);
    if (state.state === 'overdue') return -state.daysOverdue;
    if (state.state === 'due_soon' || state.state === 'upcoming') return state.daysUntil;
    if (state.state === 'due_today') return 0;
    return null;
}

/** A human label for the deadline ('3 days overdue', 'Due today', 'In 2 days'). */
export function describeDeadline(state: DeadlineState): string {
    switch (state.state) {
        case 'overdue':
            return state.daysOverdue === 1 ? '1 day overdue' : `${state.daysOverdue} days overdue`;
        case 'due_today':
            return 'Due today';
        case 'due_soon':
        case 'upcoming':
            return state.daysUntil === 1 ? 'Due tomorrow' : `In ${state.daysUntil} days`;
        default:
            return '';
    }
}

/**
 * taskDeadline.test.ts — Intelligent Workspace round (2026-12-21), audit D1.
 *
 * Pins THE one overdue definition:
 *   1. Lagos day-key comparison (a due-today task is never "overdue" at 23:00).
 *   2. Case-insensitive done status, including the legacy 'completed'.
 *   3. Missing / malformed due dates are not deadlines.
 *   4. Day-key, ISO-instant, epoch-number and Date inputs all resolve.
 *   5. Labels are human and stable.
 */
import { describe, it, expect } from 'vitest';
import {
    taskDeadlineState,
    isTaskOverdue,
    isTaskDone,
    normaliseTaskStatus,
    dueDayKeyOf,
    describeDeadline,
    daysRelativeToDue,
    DUE_SOON_DAYS,
} from '../../src/utils/taskDeadline';

const TODAY = '2026-12-21';

describe('taskDeadline — status normalisation', () => {
    it('accepts done in any casing and the legacy "completed" spelling', () => {
        expect(normaliseTaskStatus('Done')).toBe('done');
        expect(normaliseTaskStatus('  DONE  ')).toBe('done');
        expect(normaliseTaskStatus('Completed')).toBe('completed');
        expect(isTaskDone('Done')).toBe(true);
        expect(isTaskDone('completed')).toBe(true);
        expect(isTaskDone('in_progress')).toBe(false);
        expect(isTaskDone(undefined)).toBe(false);
    });

    it('never treats an unknown status as done', () => {
        expect(isTaskDone('')).toBe(false);
        expect(isTaskDone(null)).toBe(false);
        expect(isTaskDone('pending_verification')).toBe(false);
    });
});

describe('taskDeadline — the four deadline shapes', () => {
    it('day key, ISO instant, epoch number and Date all resolve to a Lagos day key', () => {
        expect(dueDayKeyOf('2026-12-21')).toBe('2026-12-21');
        expect(dueDayKeyOf('2026-12-21T09:00:00+01:00')).toBe('2026-12-21');
        expect(dueDayKeyOf(new Date('2026-12-21T09:00:00+01:00'))).toBe('2026-12-21');
        expect(dueDayKeyOf(Date.parse('2026-12-21T09:00:00+01:00'))).toBe('2026-12-21');
    });

    it('missing, empty and malformed values are not deadlines', () => {
        expect(dueDayKeyOf(null)).toBe('');
        expect(dueDayKeyOf('')).toBe('');
        expect(dueDayKeyOf('not-a-date')).toBe('');
        expect(taskDeadlineState({ id: 't', status: 'todo', dueDate: 'not-a-date' }, TODAY)).toEqual({ state: 'none' });
        expect(taskDeadlineState({ id: 't', status: 'todo' }, TODAY)).toEqual({ state: 'none' });
    });
});

describe('taskDeadline — states', () => {
    it('yesterday is overdue by one day', () => {
        expect(taskDeadlineState({ id: 't', status: 'todo', dueDate: '2026-12-20' }, TODAY))
            .toEqual({ state: 'overdue', dayKey: '2026-12-20', daysOverdue: 1 });
        expect(isTaskOverdue({ id: 't', status: 'todo', dueDate: '2026-12-20' }, TODAY)).toBe(true);
    });

    it('today is due today, not overdue', () => {
        expect(taskDeadlineState({ id: 't', status: 'todo', dueDate: '2026-12-21' }, TODAY))
            .toEqual({ state: 'due_today', dayKey: '2026-12-21' });
        expect(isTaskOverdue({ id: 't', status: 'todo', dueDate: '2026-12-21' }, TODAY)).toBe(false);
    });

    it('the next three days are due soon; further out is upcoming', () => {
        expect(taskDeadlineState({ id: 't', status: 'todo', dueDate: '2026-12-22' }, TODAY))
            .toEqual({ state: 'due_soon', dayKey: '2026-12-22', daysUntil: 1 });
        expect(taskDeadlineState({ id: 't', status: 'todo', dueDate: `2026-12-${21 + DUE_SOON_DAYS}` }, TODAY).state).toBe('due_soon');
        expect(taskDeadlineState({ id: 't', status: 'todo', dueDate: '2027-01-15' }, TODAY).state).toBe('upcoming');
    });

    it('a done task is never overdue, whatever its date', () => {
        expect(taskDeadlineState({ id: 't', status: 'Done', dueDate: '2020-01-01' }, TODAY)).toEqual({ state: 'done' });
        expect(isTaskOverdue({ id: 't', status: 'Done', dueDate: '2020-01-01' }, TODAY)).toBe(false);
    });

    it('an instant later today is still due today (day comparison, not clock comparison)', () => {
        // 23:30 Lagos on the due day — the old timestamp comparison called this overdue at 23:31.
        expect(taskDeadlineState({ id: 't', status: 'todo', dueDate: '2026-12-21T23:30:00+01:00' }, TODAY).state)
            .toBe('due_today');
    });
});

describe('taskDeadline — labels and relative days', () => {
    it('describes each state in plain language', () => {
        expect(describeDeadline(taskDeadlineState({ id: 't', status: 'todo', dueDate: '2026-12-18' }, TODAY))).toBe('3 days overdue');
        expect(describeDeadline(taskDeadlineState({ id: 't', status: 'todo', dueDate: '2026-12-20' }, TODAY))).toBe('1 day overdue');
        expect(describeDeadline(taskDeadlineState({ id: 't', status: 'todo', dueDate: '2026-12-21' }, TODAY))).toBe('Due today');
        expect(describeDeadline(taskDeadlineState({ id: 't', status: 'todo', dueDate: '2026-12-22' }, TODAY))).toBe('Due tomorrow');
        expect(describeDeadline(taskDeadlineState({ id: 't', status: 'todo', dueDate: '2026-12-24' }, TODAY))).toBe('In 3 days');
        expect(describeDeadline({ state: 'none' })).toBe('');
    });

    it('relative days are signed and null when undated', () => {
        expect(daysRelativeToDue({ id: 't', status: 'todo', dueDate: '2026-12-19' }, TODAY)).toBe(-2);
        expect(daysRelativeToDue({ id: 't', status: 'todo', dueDate: '2026-12-21' }, TODAY)).toBe(0);
        expect(daysRelativeToDue({ id: 't', status: 'todo', dueDate: '2026-12-25' }, TODAY)).toBe(4);
        expect(daysRelativeToDue({ id: 't', status: 'todo' }, TODAY)).toBeNull();
    });
});

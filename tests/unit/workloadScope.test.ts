/**
 * workloadScope.test.ts — Intelligent Workspace round (2026-12-21), audit D4.
 *
 * Pins THE one workload visibility rule so the KPI card, the task widget and
 * the attention feed can never disagree about whose work a user sees.
 */
import { describe, it, expect } from 'vitest';
import {
    isFirmWideRole,
    canSeeAssignedRecord,
    canSeeTask,
    canSeeMatter,
    workloadScopeLabel,
} from '../../src/utils/workloadScope';
import { UserRole } from '../../src/types';

describe('workloadScope — firm-wide roles', () => {
    it('Admin and Founder see the firm workload; every other role does not', () => {
        expect(isFirmWideRole(UserRole.Admin)).toBe(true);
        expect(isFirmWideRole(UserRole.Founder)).toBe(true);
        expect(isFirmWideRole(UserRole.Lawyer)).toBe(false);
        expect(isFirmWideRole(UserRole.Paralegal)).toBe(false);
        expect(isFirmWideRole(UserRole.Client)).toBe(false);
        expect(isFirmWideRole(UserRole.Tenant)).toBe(false);
        expect(isFirmWideRole(null)).toBe(false);
    });

    it('the scope label follows the role', () => {
        expect(workloadScopeLabel(true)).toBe('Firm');
        expect(workloadScopeLabel(false)).toBe('My');
    });
});

describe('workloadScope — record visibility', () => {
    const task = { id: 't1', assignedUsers: ['u1', 'u2'] };

    it('firm-wide roles see everything, including unassigned work', () => {
        expect(canSeeTask(task, 'u9', true)).toBe(true);
        expect(canSeeTask({ id: 't2', assignedUsers: [] }, 'u9', true)).toBe(true);
    });

    it('an assignee sees their own record', () => {
        expect(canSeeTask(task, 'u1', false)).toBe(true);
        expect(canSeeTask(task, 'u2', false)).toBe(true);
    });

    it('a non-assignee does not see someone else\'s record', () => {
        expect(canSeeTask(task, 'u3', false)).toBe(false);
    });

    it('an unassigned record is firm-only work, never a junior\'s guess', () => {
        expect(canSeeTask({ id: 't3', assignedUsers: [] }, 'u1', false)).toBe(false);
        expect(canSeeTask({ id: 't4' }, 'u1', false)).toBe(false);
    });

    it('a record without an id is never visible (ghost rows)', () => {
        expect(canSeeTask({ assignedUsers: ['u1'] } as any, 'u1', true)).toBe(false);
        expect(canSeeAssignedRecord(null, 'u1', true)).toBe(false);
        expect(canSeeAssignedRecord(undefined, 'u1', true)).toBe(false);
    });

    it('a missing user id sees nothing unless firm-wide', () => {
        expect(canSeeMatter({ id: 'm1', assignedUsers: ['u1'] }, null, false)).toBe(false);
        expect(canSeeMatter({ id: 'm1', assignedUsers: ['u1'] }, null, true)).toBe(true);
    });
});

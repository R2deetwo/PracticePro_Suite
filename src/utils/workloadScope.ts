/**
 * workloadScope — THE one rule for whose work appears in a work list
 * (Intelligent Workspace round, 2026-12-21 — audit defect D4).
 *
 * WHY THIS EXISTS: four surfaces each re-derived "can this user see this
 * record?" — TasksWidget (`role === 'Admin'`), FocusMatterWidget
 * (`role === 'Admin'`), DailyFocusView (assignee filter only) and the
 * dashboard KPI card (no filter at all). The result was a paralegal seeing a
 * firm-wide "overdue" total they could not act on, while the task list beside
 * it showed only their own rows.
 *
 * THE RULES (pinned by tests/unit/workloadScope.test.ts):
 *   1. Firm-wide roles are Admin and Founder. Both already receive the
 *      firm-setup surfaces on the dashboard; treating the owner role as
 *      firm-wide for workload is the same decision, stated once.
 *   2. Everyone else sees a workload record when they are assigned to it.
 *      `assignedUsers` is the product's existing assignment field on both
 *      tasks and matters.
 *   3. A record with no assignees is visible to firm-wide roles only. An
 *      unassigned task is the firm's to allocate, not a junior's to guess at.
 *   4. Portal roles never reach this module: `usePermissions` short-circuits
 *      Client/Tenant, and the assistant tool re-checks the caller. This is a
 *      WORKLOAD VISIBILITY rule — it decides what appears in a list, never
 *      what a user may action (that stays with usePermissions + the server).
 *
 * Pure module: no React, no Convex, no imports beyond the role enum.
 */

import { UserRole } from '../types';

export interface AssignedRecord {
    id?: string;
    assignedUsers?: string[] | null;
    [key: string]: any;
}

/** Roles that see the firm's whole workload. */
export function isFirmWideRole(role?: string | null): boolean {
    return role === UserRole.Admin || role === UserRole.Founder;
}

/** True when the user may see this record in a workload list. */
export function canSeeAssignedRecord(
    record: AssignedRecord | null | undefined,
    userId: string | null | undefined,
    isFirmWide: boolean,
): boolean {
    if (!record || !record.id) return false;
    if (isFirmWide) return true;
    if (!userId) return false;
    const assigned = Array.isArray(record.assignedUsers) ? record.assignedUsers : [];
    return assigned.includes(userId);
}

/** Convenience wrappers so call sites read as intent, not implementation. */
export function canSeeTask(
    task: AssignedRecord | null | undefined,
    userId: string | null | undefined,
    isFirmWide: boolean,
): boolean {
    return canSeeAssignedRecord(task, userId, isFirmWide);
}

export function canSeeMatter(
    matter: AssignedRecord | null | undefined,
    userId: string | null | undefined,
    isFirmWide: boolean,
): boolean {
    return canSeeAssignedRecord(matter, userId, isFirmWide);
}

/** The scope label a work list should carry ('Firm' for owners, 'My' otherwise). */
export function workloadScopeLabel(isFirmWide: boolean): 'Firm' | 'My' {
    return isFirmWide ? 'Firm' : 'My';
}

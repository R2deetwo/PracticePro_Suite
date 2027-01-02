import { User, UserRole } from '../types';

/**
 * ACTIVE-MEMBER LAW (2027-01-02, single-member smart-assignment brief).
 *
 * A member is "active/assignable" only while their record is LIVE:
 * client and resident (tenant) roles, external counsel, pending invites
 * and DEACTIVATED records are excluded — exactly the rule the Assign
 * Users picker already applies (post-polish round 2026-12-16, see
 * AssignUsersForm.tsx). Duplicate rows for the same id are collapsed so
 * "the firm has exactly one active member" can never be voted twice by
 * a stale double-projection.
 *
 * ONE list, THREE consumers in the task form (TaskForm.tsx):
 *   1. the team-segment assignee picker rows,
 *   2. the honest empty state,
 *   3. the SMART SOLE-MEMBER DEFAULT — when this list has length 1, a
 *      task that would open unassigned is auto-assigned to that member
 *      (chip visible + removable; save-time validation passes without a
 *      manual pick). Firms with 2+ active members keep the normal flow.
 *
 * Pure and dependency-free on purpose: the unit suite pins the rule
 * directly (tests/unit/taskAssignmentPicker.test.ts).
 */
export const activeInternalMembersOf = (users: User[]): User[] => {
  const seen = new Set<string>();
  return users
    .filter(u => (seen.has(u.id) ? false : (seen.add(u.id), true)))
    .filter(u =>
      u.role !== UserRole.Client
      && u.role !== UserRole.Tenant
      && u.role !== UserRole.ExternalCounsel
      && u.role !== UserRole.Pending
      && !(u as any).deactivatedAt
    )
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
};

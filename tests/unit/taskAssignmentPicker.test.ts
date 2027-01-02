/**
 * taskAssignmentPicker — pins for the 2027-01-02 Edit-Task round.
 *
 * §1  DARK-MODE CONTRAST: the assignee picker is a CUSTOM listbox on the
 *     shared Menu system — the native <select>/<option> is GONE from the
 *     assignment block, because native popup rows are painted by the OS
 *     and rendered white-on-white in dark mode (owner report: unreadable
 *     options under "+ Assign Team Member" in the Edit Task modal). The
 *     placeholder is the trigger's own label — it is NOT an option row,
 *     so it can never be picked.
 *
 * §2  THE ACTIVE-MEMBER LAW (pure rule, pinned behaviorally): client/
 *     resident roles, external counsel, pending invites and DEACTIVATED
 *     records are never assignable; duplicate rows collapse; the result
 *     is name-sorted so the picker (and the sole-member decision) is
 *     deterministic.
 *
 * §3  SMART SOLE-MEMBER ASSIGNMENT (source pins on the form): in a firm
 *     with exactly ONE active member, a task that opens with no assignee
 *     is auto-assigned to that member — the chip is visible and removable
 *     like any other, and the mandatory-assignment validation passes on
 *     save with no manual pick. Firms with 2+ active members keep the
 *     normal picker flow untouched.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { activeInternalMembersOf } from '../../src/utils/activeMembers';
import { UserRole } from '../../src/types';

const repoRoot = join(__dirname, '..', '..');
const form = readFileSync(join(repoRoot, 'src/components/forms/TaskForm.tsx'), 'utf8');

const u = (id: string, role: UserRole, extra: { deactivatedAt?: string; name?: string } = {}) =>
  ({ id, role, name: extra.name ?? `Name ${id}`, email: `${id}@firm.test`, showProTips: false, ...(extra.deactivatedAt ? { deactivatedAt: extra.deactivatedAt } : {}) } as any);

describe('§1 — the assignee picker is a custom listbox (never OS-painted options)', () => {
    it('the native assignment <select> is gone; the shared Menu listbox is in', () => {
        // The custom picker: trigger button + shared Menu/MenuItem rows.
        expect(form).toContain('aria-haspopup="menu"');
        expect(form).toContain('<Menu');
        expect(form).toContain('<MenuItem');
        // The assignment block no longer renders a native select — the only
        // selects left in the form are Matter Association and Status, which
        // carry the explicit option hardening below.
        expect(form).not.toContain('+ Assign {assigneeType === \'team\' ? \'Team Member\' : assigneeType === \'client\' ? \'Client\' : \'Resident\'}</option>');
    });

    it('the picker rows carry EXPLICIT light+dark colors (no OS defaults anywhere)', () => {
        // Trigger: the shared Button primitive (ADR-0004) with an explicit
        // surface + text pair in both themes…
        expect(form).toContain('import { Button } from \'../ui/Button\';');
        expect(form).toContain('variant="bare"');
        expect(form).toContain('bg-white dark:bg-zinc-900');
        expect(form).toContain('text-slate-800 dark:text-zinc-100');
        // …with visible interactive states (hover ring/shadow; Button's BASE
        // supplies the standard focus-visible ring).
        expect(form).toContain('hover:ring-primary-600');
        // Native popup rows that remain (Matter/Status selects) are hardened
        // the same way: explicit background-color + color per option.
        const optionRuns = form.match(/<option [^>]*className="[^"]*"/g) || [];
        expect(optionRuns.length).toBeGreaterThanOrEqual(4);
        for (const run of optionRuns) {
            expect(run).toContain('bg-white');
            expect(run).toContain('text-slate-800');
            expect(run).toContain('dark:bg-zinc-900');
            expect(run).toContain('dark:text-zinc-100');
        }
    });

    it('the placeholder is the trigger label — never a selectable option row', () => {
        // The old row was <option value="" disabled>+ Assign …</option>.
        expect(form).not.toContain('<option value="" disabled>');
        // The label now lives on the button, so it cannot be picked.
        expect(form).toMatch(/\+ Assign \{assigneeType === 'team' \? 'Team Member'/);
    });

    it('the listbox rides the shared glass Menu (portal + edge ring + elevation), not a bespoke panel', () => {
        const menu = readFileSync(join(repoRoot, 'src/components/ui/Menu.tsx'), 'utf8');
        expect(menu).toContain('surface-glass-elevated');
        expect(menu).toContain('createPortal');
        // Rows: explicit light+dark text with hover + disabled states.
        expect(menu).toContain('text-slate-700 dark:text-zinc-200');
        expect(menu).toContain('hover:bg-slate-50 dark:hover:bg-zinc-700');
        expect(menu).toContain('cursor-not-allowed opacity-50');
    });
});

describe('§2 — the active-member law (behavioral)', () => {
    it('client, resident, external counsel and pending roles are never assignable', () => {
        const staff = activeInternalMembersOf([
            u('lawyer', UserRole.Lawyer),
            u('client', UserRole.Client),
            u('tenant', UserRole.Tenant),
            u('counsel', UserRole.ExternalCounsel),
            u('invite', UserRole.Pending),
        ]);
        expect(staff.map(m => m.id)).toEqual(['lawyer']);
    });

    it('deactivated records are excluded — a deactivated-only firm has NO active member', () => {
        const staff = activeInternalMembersOf([
            u('left', UserRole.Admin, { deactivatedAt: '2026-12-01T00:00:00Z' }),
            u('active', UserRole.Founder),
        ]);
        expect(staff.map(m => m.id)).toEqual(['active']);
        expect(activeInternalMembersOf([u('left', UserRole.Lawyer, { deactivatedAt: '2026-12-01T00:00:00Z' })])).toEqual([]);
    });

    it('exactly-one-active-member firms resolve to that member; duplicate rows never double-count', () => {
        const sole = u('solo', UserRole.Lawyer, { name: 'Ada Obi' });
        expect(activeInternalMembersOf([sole, u('c1', UserRole.Client)])).toHaveLength(1);
        // Same person listed twice (stale projection) collapses to one.
        expect(activeInternalMembersOf([sole, { ...sole }])).toHaveLength(1);
    });

    it('the result is deterministic (name-sorted) so the sole-member decision is stable', () => {
        const staff = activeInternalMembersOf([
            u('b', UserRole.Paralegal, { name: 'Bisi Ade' }),
            u('a', UserRole.Admin, { name: 'Chuka Eze' }),
            u('c', UserRole.Founder, { name: 'Ada Obi' }),
        ]);
        expect(staff.map(m => m.name)).toEqual(['Ada Obi', 'Bisi Ade', 'Chuka Eze']);
    });
});

describe('§3 — smart sole-member assignment (source pins on the form)', () => {
    it('an unassigned task opens with the sole active member pre-assigned (edit + create paths)', () => {
        // Edit path: empty taskToEdit.assignedUsers gains the sole member.
        expect(form).toContain('if (initial.size === 0 && soleActiveId) initial.add(soleActiveId);');
        // Fresh-task path and context path honor the same rule.
        expect(form).toContain("setAssignedUsers(new Set([soleActiveId || currentUser.id]));");
        expect(form).toContain("const smartId = contextType === 'team' ? soleActiveId : null;");
    });

    it('the smart default reads the SAME active list as the picker (one law, no drift)', () => {
        expect(form).toContain("const activeStaff = activeInternalMembersOf(users);");
        expect(form).toContain("const activeInternalTeamMembers = useMemo(() => activeInternalMembersOf(users), [users]);");
        expect(form).toContain("const soleActiveMember = activeInternalTeamMembers.length === 1 ? activeInternalTeamMembers[0] : null;");
    });

    it('the chip stays visible and removable — explicit removal restores the mandatory guard', () => {
        // The removable chip (X button) and the save-time guard both remain.
        expect(form).toContain('onClick={() => handleUserToggle(user.id)}');
        expect(form).toContain('At least one assignee is required. Please select a team member or external stakeholder.');
    });

    it('2+ member firms keep the normal flow (no auto-assign beyond the sole-member case)', () => {
        // The rule is gated on length === 1 — never "first member".
        expect(form).toContain('activeStaff.length === 1 ? activeStaff[0].id : null');
        expect(form).toContain('activeInternalTeamMembers.length === 1 ? activeInternalTeamMembers[0] : null');
    });

    it('picker rows show skin-aware role labels (never "Paralegal" for an Admin)', () => {
        expect(form).toContain("case UserRole.Admin: return isProperty ? 'Portfolio Manager' : 'Admin';");
        expect(form).toContain("case UserRole.Founder: return isProperty ? 'Owner' : 'Founder';");
        expect(form).toContain('description={roleLabel(user)}');
    });
});

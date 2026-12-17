

import React, { useState, useEffect } from 'react';
import { Matter, User, UserRole, CalendarEvent } from '../../types';
import { useProduct } from '../../contexts/ProductContext';
import { getInitials, getUserColor } from '../../utils/colorUtils';

interface AssignUsersFormProps {
    item: { id: string; assignedUsers?: string[] };
    itemType: 'Matter' | 'Event';
    itemTitle: string;
    users: User[];
    onUpdate: (itemId: string, assignedUserIds: string[]) => void;
    onClose: () => void;
    /** V3 (V-MATTER-15): when present, this is a BULK assignment across
     *  several matters — the titles are shown so the user can see exactly
     *  what their selection applies to (the old modal showed no context). */
    bulkMatterTitles?: string[];
}

const AssignUsersForm: React.FC<AssignUsersFormProps> = ({ item, itemType, itemTitle, users, onUpdate, onClose, bulkMatterTitles }) => {
    const { isProperty } = useProduct();
    const [assigned, setAssigned] = useState(() => new Set(item.assignedUsers || []));
    // UX-04 (double-submit guard): a second click while the assignment
    // write is in flight re-fired the update — the button disables itself.
    const [isSubmitting, setIsSubmitting] = useState(false);

    const handleToggle = (userId: string) => {
        setAssigned(prev => {
            const newSet = new Set(prev);
            if (newSet.has(userId)) newSet.delete(userId);
            else newSet.add(userId);
            return newSet;
        });
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isSubmitting) return;
        // Post-polish round (2026-12-16): saving with NOTHING ticked is a
        // legitimate "remove all assignments" action — the old
        // "At least one user must be assigned" guard made it impossible to
        // unassign a whole team from a matter. The count is surfaced on the
        // button instead so the intent is unambiguous.
        setIsSubmitting(true);
        try {
            await onUpdate(item.id, Array.from(assigned));
            onClose();
        } finally {
            setIsSubmitting(false);
        }
    };

    // Post-polish round (2026-12-16) — THE EMPTY PICKER BUG.
    // The old filter kept ONLY Lawyer/Paralegal roles, so firms whose
    // members are Founder/Admin (a very common single/small-firm shape —
    // the matter list showed their initials CU/UC/CT) opened "Assign
    // Users" to a blank bar. TaskForm already uses the correct rule:
    // every firm member EXCEPT client-side and pending/external records.
    // We match that rule (deactivated members still excluded) so the
    // picker lists exactly the people the rest of the app considers
    // assignable staff, on desktop AND mobile (same prop source).
    const assignableUsers = users
        .filter(u =>
            u.role !== UserRole.Client
            && u.role !== UserRole.Tenant
            && u.role !== UserRole.Pending
            && u.role !== UserRole.ExternalCounsel
            && !(u as any).deactivatedAt
        )
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

    // Skin-aware, ACCURATE role label for every member role (the old
    // ternary rendered Admins and Founders as "Paralegal").
    const roleLabel = (u: User): string => {
        switch (u.role) {
            case UserRole.Admin: return isProperty ? 'Portfolio Manager' : 'Admin';
            case UserRole.Founder: return isProperty ? 'Owner' : 'Founder';
            case UserRole.Lawyer: return isProperty ? 'Manager' : 'Lawyer';
            default: return isProperty ? 'Staff' : 'Paralegal';
        }
    };

    return (
        <form onSubmit={handleSave} className="space-y-3">
            {bulkMatterTitles && bulkMatterTitles.length > 0 && (
                <div className="p-3 bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-100 dark:border-indigo-900/40 rounded-md">
                    <p className="text-xs font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider mb-1">
                        Assigning to {bulkMatterTitles.length} matter{bulkMatterTitles.length === 1 ? '' : 's'}
                    </p>
                    <p className="text-xs text-indigo-600 dark:text-indigo-400 line-clamp-3">
                        {bulkMatterTitles.slice(0, 5).join(', ')}
                        {bulkMatterTitles.length > 5 ? ` … and ${bulkMatterTitles.length - 5} more` : ''}
                    </p>
                    <p className="text-2xs text-indigo-500 dark:text-indigo-400 mt-1">The selected team replaces the current assignment on each matter.</p>
                </div>
            )}
            <div className="space-y-2 max-h-60 overflow-y-auto pr-2 border rounded-md p-2 border-slate-200 dark:border-zinc-700">
                {assignableUsers.length === 0 ? (
                    // Honest empty state instead of the silent blank bar.
                    <div className="py-6 px-3 text-center">
                        <p className="text-sm font-semibold text-slate-700 dark:text-dim-200">No assignable team members</p>
                        <p className="text-xs text-slate-500 dark:text-dim-400 mt-1">
                            Add staff to your firm under Settings {isProperty ? '· User Management' : '· Team'} first — then they will appear here for assignment.
                        </p>
                    </div>
                ) : assignableUsers.map(user => (
                    <label key={user.id} className="flex items-center space-x-3 p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-zinc-800 dark:hover:bg-zinc-700/50 cursor-pointer">
                        <input autoComplete="off" data-lpignore="true" 
                            type="checkbox"
                            checked={assigned.has(user.id)}
                            onChange={() => handleToggle(user.id)}
                            className="h-5 w-5 rounded border-slate-300 text-primary-600 dark:text-primary-300 focus:ring-primary-500"
                        />
                        <div className={`w-8 h-8 rounded-full flex-shrink-0 flex items-center justify-center text-white font-bold text-xs ${getUserColor(user.name)}`}>
                           {getInitials(user.name)}
                        </div>
                        <div>
                            <span className="text-sm font-semibold text-slate-900 dark:text-dim-200">{user.name}</span>
                            <span className="text-xs text-slate-500 dark:text-dim-400 ml-2">
                                {roleLabel(user)}
                            </span>
                        </div>
                        {assigned.has(user.id) && (
                            <span className="ml-auto text-2xs font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">Assigned</span>
                        )}
                    </label>
                ))}
            </div>
            <div className="mt-4 flex items-center justify-between space-x-2">
                <span className="text-xs text-slate-500 dark:text-dim-400">
                    {assigned.size === 0 ? 'No members selected — saving removes all assignments.' : `${assigned.size} member${assigned.size === 1 ? '' : 's'} assigned`}
                </span>
                <div className="flex space-x-2">
                    <button type="button" onClick={onClose} className="px-6 py-2 text-sm bg-slate-200 dark:bg-dim-600 rounded-lg font-semibold">Cancel</button>
                    <button type="submit" disabled={isSubmitting} className="px-6 py-2 text-sm bg-primary-600 text-white rounded-lg font-semibold disabled:opacity-50 disabled:cursor-not-allowed">{isSubmitting ? 'Saving…' : 'Save'}</button>
                </div>
            </div>
        </form>
    );
};

export default AssignUsersForm;

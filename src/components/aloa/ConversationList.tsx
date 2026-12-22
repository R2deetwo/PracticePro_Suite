/**
 * ConversationList — shows the user's ALOA conversation history.
 *
 * CRITICAL FIX: Previously used imperative `convex.query()` + `setInterval(5000)`
 * (polling). This meant:
 *   1. New conversations didn't appear in the list until up to 5s after creation
 *   2. When the sidebar unmounted (user clicked "New Search"), polling stopped
 *      entirely — so reopening the sidebar showed a stale/empty list
 *   3. The user concluded previous conversations were "lost" even though they
 *      were safely stored in Convex
 *
 * Now uses Convex's reactive `useQuery` hook, which subscribes to the
 * `aloaConversations` table. The instant a conversation is created or
 * updated, Convex pushes the new list to the client — no polling, no
 * remount delay, no silent staleness.
 */
import React from 'react';
import { useQuery } from 'convex/react';
import { useAuth } from '../../contexts/AuthContext';
import { api } from '../../../convex/_generated/api';
import { MessagingIcon as MessageSquareIcon, TrashIcon } from '../../constants';

interface ConversationListProps {
    activeId: string | null;
    onSelect: (id: string) => void;
    onDelete: (id: string) => void;
}

export const ConversationList: React.FC<ConversationListProps> = ({ activeId, onSelect, onDelete }) => {
    const { currentUser, bearerToken } = useAuth();

    // Reactive query — automatically re-runs whenever the underlying
    // `aloaConversations` table changes in Convex. No polling needed.
    // Pass 'skip' when we don't have the required args yet so the hook
    // doesn't fire with empty strings.
    //
    // IMPORTANT: Use `currentUser.firmId` (not `coreState.firmDetails.id`)
    // because the `firms` Convex table has `_id` but NOT `id` — so
    // `firmDetails.id` is undefined for real admin/staff users, which
    // silently skips the query and shows "Loading history…" forever.
    // `currentUser.firmId` is reliably populated from the user document.
    const isDemoUser = currentUser?.email === 'demo@demo.invalid';
    const conversations = useQuery(
        api.myFunctions.getAloaConversations,
        !isDemoUser && currentUser?.id && currentUser?.firmId
            ? { userId: currentUser.id, firmId: currentUser.firmId, sessionToken: (bearerToken ?? undefined) }
            : 'skip'
    );

    // Loading state — only show briefly on first load
    if (conversations === undefined) {
        return <div className="p-4 text-center text-xs text-slate-400 italic">Loading history…</div>;
    }

    if (conversations.length === 0) {
        return <div className="p-4 text-center text-xs text-slate-400 italic">No history yet</div>;
    }

    return (
        <>
            {conversations.map(conv => (
                <div
                    key={conv._id}
                    className={`group relative flex items-center gap-3 p-3 rounded-lg cursor-pointer transition-colors duration-150 active:scale-[0.98] ${activeId === conv._id ? 'bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300' : 'hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-400'}`}
                    onClick={() => onSelect(conv._id)}
                >
                    <MessageSquareIcon className="w-4 h-4 flex-shrink-0" />
                    <div className="flex-1 min-w-0">
                        <div className="text-xs font-bold truncate">{conv.title}</div>
                        <div className="text-2xs opacity-50">{new Date(conv.updatedAt).toLocaleDateString('en-GB')}</div>
                    </div>
                    <button
                        onClick={(e) => {
                            e.stopPropagation();
                            onDelete(conv._id);
                        }}
                        className="p-1 opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-500 transition-colors duration-150 rounded-md"
                    >
                        <TrashIcon className="w-3.5 h-3.5" />
                    </button>
                </div>
            ))}
        </>
    );
};

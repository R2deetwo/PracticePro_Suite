/**
 * useThreadActions — PHASE 1: the sidebar's thread actions in one place.
 *
 * Keeping these out of AloaChat.tsx is the point: that file has a hard line
 * budget for this phase (the new logic belongs in new modules). Every action is
 * a thin, session-token-carrying wrapper over the Phase 1 mutations — the
 * server re-derives the caller and re-checks ownership, so nothing here decides
 * who may act.
 *
 * `startForMatter` starts a FRESH thread on a matter: it clears the active
 * thread and injects that matter's context, and the thread binds on its first
 * send (nothing is written yet).
 */

import { useCallback, useMemo } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useMatterState } from '../../contexts/MatterContext';
import { useAloa } from '../../contexts/AloaProvider';
import { buildMatterChatContext } from './matterContext';

export interface ThreadActions {
    rename: (id: string, title: string) => void;
    setPinned: (id: string, pinned: boolean) => void;
    setArchived: (id: string, archived: boolean) => void;
    startForMatter: (matterId: string) => void;
    /** Live matter titles by id, from the caller's visible set. */
    matterTitleById: Record<string, string | null | undefined>;
}

export function useThreadActions(): ThreadActions {
    const { currentUser, bearerToken } = useAuth();
    const { matterState } = useMatterState();
    const { setInjectedContext, setInjectedContextSource, setActiveConversationId, setMessages } = useAloa();

    const updateConversationMutation = useMutation(api.myFunctions.updateAloaConversation);

    const auth = useMemo(
        () => ({
            sessionToken: (bearerToken ?? undefined) || undefined,
            userEmail: currentUser?.email,
        }),
        [bearerToken, currentUser?.email],
    );

    const rename = useCallback(
        (id: string, title: string) => void updateConversationMutation({ conversationId: id, title, ...auth }),
        [updateConversationMutation, auth],
    );
    const setPinned = useCallback(
        (id: string, pinned: boolean) => void updateConversationMutation({ conversationId: id, pinned, ...auth }),
        [updateConversationMutation, auth],
    );
    const setArchived = useCallback(
        (id: string, archived: boolean) => void updateConversationMutation({ conversationId: id, archived, ...auth }),
        [updateConversationMutation, auth],
    );

    // A bound thread whose matter is gone renders "(unavailable)" rather than
    // impersonating a record that no longer exists.
    const matterTitleById = useMemo(() => {
        const map: Record<string, string> = {};
        for (const m of matterState.matters || []) map[m.id] = m.title;
        return map;
    }, [matterState.matters]);

    const startForMatter = useCallback(
        (matterId: string) => {
            const matter = matterState.matters.find((m) => m.id === matterId);
            setActiveConversationId(null);
            setMessages([]);
            if (matter) {
                setInjectedContext(buildMatterChatContext(matter));
                setInjectedContextSource('deeplink');
            }
        },
        [matterState.matters, setActiveConversationId, setMessages, setInjectedContext, setInjectedContextSource],
    );

    return { rename, setPinned, setArchived, startForMatter, matterTitleById };
}

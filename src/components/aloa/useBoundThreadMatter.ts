/**
 * useBoundThreadMatter — PHASE 1: a bound thread rebuilds its matter context
 * from LIVE data whenever it is opened.
 *
 * Before this hook `injectedContext` was plain React state that a deep-link
 * set and nothing ever rebuilt: reopening an old thread, or reloading the page,
 * dropped the matter entirely and the model answered a matter question with no
 * matter in play.
 *
 * Rules this hook enforces:
 *   • The context is rebuilt from `matterState.matters` — the caller's VISIBLE
 *     set — never from the `matterTitle` stored on the thread. A stored title
 *     is display copy only.
 *   • A bound thread whose matter is NOT in the visible set injects NOTHING and
 *     reports it, so the UI can show the muted "Matter unavailable to you"
 *     chip instead of quietly grounding the answer in a record the caller may
 *     not see.
 *   • Opening an UNBOUND thread clears only what a THREAD binding injected. A
 *     deep-link's context (matter detail, Court Mode) belongs to that screen
 *     and is left alone — that is what `injectedContextSource` is for.
 *
 * The conversations query mirrors the sidebar's exactly (same query + args), so
 * Convex dedupes them into one subscription rather than two.
 */

import { useQuery } from 'convex/react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useMatterState } from '../../contexts/MatterContext';
import { useAloa } from '../../contexts/AloaProvider';
import { buildMatterChatContext } from './matterContext';

export interface BoundThreadMatterState {
    /** The stored title of a bound thread whose matter is not visible. */
    unavailableMatterTitle: string | null;
    /**
     * PHASE 1.4.4: a matter deep-link resumes the caller's newest non-archived
     * thread bound to that matter, updated within 7 days. Reported, never
     * executed here — the switch must respect a streaming turn and unsent
     * composer text, which only the chat surface knows.
     */
    deeplinkResumeId: string | null;
}

/** How far back a bound thread still counts as "current" for a deep-link resume. */
export const DEEPLINK_RESUME_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export function useBoundThreadMatter(activeConversationId: string | null): BoundThreadMatterState {
    const { currentUser, bearerToken } = useAuth();
    const { matterState } = useMatterState();
    const { injectedContext, injectedContextSource, setInjectedContext, setInjectedContextSource } = useAloa();
    const [unavailableMatterTitle, setUnavailableMatterTitle] = useState<string | null>(null);

    // Same query + args as the history sidebar, so Convex shares the
    // subscription instead of opening a second one for the same rows.
    const isDemoUser = currentUser?.email === 'demo@demo.invalid';
    const rows = useQuery(
        api.myFunctions.getAloaConversations,
        !isDemoUser && currentUser?.id && currentUser?.firmId
            ? { userId: currentUser.id, firmId: currentUser.firmId, sessionToken: (bearerToken ?? undefined) }
            : 'skip',
    );

    useEffect(() => {
        const row: any = (rows || []).find((r: any) => r._id === activeConversationId);

        // No thread, or an unbound one: nothing to ground. Only a THREAD-sourced
        // context is cleared here (a deep-link's context survives).
        if (!activeConversationId || !row || !row.matterId) {
            setUnavailableMatterTitle(null);
            if (injectedContextSource === 'thread') {
                setInjectedContext(null);
                setInjectedContextSource(null);
            }
            return;
        }

        const matter = (matterState.matters || []).find((m: any) => m.id === row.matterId);

        // The matter is not in the caller's visible set: inject NOTHING (never
        // the stored title) and let the UI say so.
        if (!matter) {
            setUnavailableMatterTitle(String(row.matterTitle || '').trim() || null);
            if (injectedContextSource !== null) {
                setInjectedContext(null);
                setInjectedContextSource(null);
            }
            return;
        }

        setUnavailableMatterTitle(null);
        // Already grounded in THIS matter by a thread binding: leave it. The
        // conversation row changes on every message (updatedAt), and
        // re-injecting a new object each time would churn every memoised
        // context downstream for no informational gain.
        if (injectedContextSource === 'thread' && injectedContext?.entityId === row.matterId) return;
        setInjectedContext(buildMatterChatContext(matter));
        setInjectedContextSource('thread');
    }, [
        activeConversationId,
        rows,
        matterState.matters,
        injectedContext,
        injectedContextSource,
        setInjectedContext,
        setInjectedContextSource,
    ]);

    // PHASE 1.4.4: only when the context came from a DEEP-LINK and no thread is
    // open — an explicit deep-link beats the 24 h restore, and an already-open
    // thread is never yanked away from the user.
    const deeplinkResumeId = useMemo(() => {
        if (injectedContextSource !== 'deeplink') return null;
        if (!injectedContext || injectedContext.entityType !== 'matter') return null;
        if (activeConversationId) return null;
        const cutoff = Date.now() - DEEPLINK_RESUME_WINDOW_MS;
        const candidates = (rows || [])
            .filter(
                (r: any) =>
                    r.matterId === injectedContext.entityId &&
                    !r.archivedAt &&
                    Number(r.updatedAt) >= cutoff,
            )
            .sort((a: any, b: any) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
        return (candidates[0]?._id as string | undefined) ?? null;
    }, [injectedContextSource, injectedContext, activeConversationId, rows]);

    return { unavailableMatterTitle, deeplinkResumeId };
}

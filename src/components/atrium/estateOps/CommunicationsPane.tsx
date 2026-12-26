/**
 * CommunicationsPane — the Command Centre's resident-communications pane
 * (Command Centre Phase 2, estate-ops audit §7.2 E / §6 Area E).
 *
 * Deliberately READ-ONLY + deep links: two announcement surfaces already
 * exist (operational portal_notices vs community estate_bulletins) and the
 * audit's duplication rule for Area E is "a third [surface] must not
 * appear". So this pane shows the estate's live operational notices (pinned
 * and urgent first, via the SAME staff-gated getAllNotices read the
 * property view uses), the unread resident-thread pulse, and links to the
 * existing composer surfaces (Messages → Notice board) — it does not
 * re-implement composing, scheduling or sending.
 */
import React, { useMemo } from 'react';
import { Megaphone } from 'lucide-react';
import { useQuery } from 'convex/react';
import { currentPeriodStarts } from '../../../utils/operationsCadence';
import { api } from '../../../../convex/_generated/api';
import { useAuth } from '../../../contexts/AuthContext';
import { useUI } from '../../../contexts/UIContext';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import EmptyState from '../../EmptyState';
import { CARD_ELEVATED, BORDER_STANDARD } from '../../../utils/designTokens';
import type { EstateOption } from './useEstates';

interface NoticeRow {
    _id: string;
    title: string;
    body: string;
    priority: 'normal' | 'important' | 'urgent';
    isPinned?: boolean;
    propertyId?: string;
    status: 'active' | 'archived';
    expiresAt?: number;
    authorName?: string;
    createdAt: number;
}

const PRIORITY_TONE: Record<NoticeRow['priority'], 'neutral' | 'warning' | 'danger'> = {
    normal: 'neutral',
    important: 'warning',
    urgent: 'danger',
};

export const CommunicationsPane: React.FC<{
    /** '' = all estates; an estate id = that estate's notices only. */
    estateFilter: string;
    estates: EstateOption[];
}> = ({ estateFilter, estates }) => {
    const { currentUser, bearerToken } = useAuth();
    const { navigateTo } = useUI();
    const firmId = currentUser?.firmId || '';
    // Demo sessions are DEV-only synthetic identities with no verified bearer
    // token — the server's strict caller auth rightly rejects them. Skip the
    // subscriptions client-side so the demo pane renders its honest empty
    // state instead of throwing inside useQuery.
    const isDemoSession = currentUser?.email === 'demo@demo.invalid';

    const allNotices = useQuery(
        api.portals.getAllNotices,
        firmId && !isDemoSession ? { firmId, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined } : 'skip',
    ) as NoticeRow[] | undefined;

    // The unread pulse rides the Command Centre's ONE aggregation query
    // (estate-sliced the same way the Overview pane slices it). The pane
    // runs it only while it is the active work area — a pane switch
    // unmounts this subscription.
    const periodStarts = useMemo(() => currentPeriodStarts(), []);
    const today = useMemo(() => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }, []);
    const overview = useQuery(
        api.estateOperations.getEstateOpsOverview,
        firmId && !isDemoSession
            ? {
                firmId,
                propertyIds: estates.map(e => e.id),
                periodStarts,
                today,
                userEmail: currentUser?.email,
                sessionToken: bearerToken ?? undefined,
            }
            : 'skip',
    ) as any;
    const unreadThreads = overview
        ? (estateFilter
            ? (overview.estates.find((e: any) => e.propertyId === estateFilter)?.unreadThreads ?? 0)
            : overview.firm.unreadThreads)
        : 0;

    // Estate slice + honest expiry filtering, pinned/urgent first — the
    // same ordering the resident-facing getActiveNotices applies.
    const notices = useMemo(() => {
        if (!allNotices) return undefined;
        const now = Date.now();
        const scoped = estateFilter
            ? allNotices.filter(n => !n.propertyId || n.propertyId === estateFilter)
            : allNotices;
        return scoped
            .filter(n => n.status === 'active' && (!n.expiresAt || n.expiresAt > now))
            .sort((a, b) => {
                const pin = (a.isPinned ? 0 : 1) - (b.isPinned ? 0 : 1);
                if (pin !== 0) return pin;
                const pri = (a.priority === 'urgent' ? 0 : a.priority === 'important' ? 1 : 2)
                    - (b.priority === 'urgent' ? 0 : b.priority === 'important' ? 1 : 2);
                if (pri !== 0) return pri;
                return b.createdAt - a.createdAt;
            });
    }, [allNotices, estateFilter]);

    const scopeLabel = estateFilter
        ? (estates.find(e => e.id === estateFilter)?.label ?? 'this estate')
        : 'all estates';

    return (
        <div className="space-y-4 max-w-5xl w-full mx-auto">
            <section className={`rounded-md ${CARD_ELEVATED} p-4 space-y-3`} aria-label="Resident threads">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">Resident threads</h3>
                        <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-0.5">
                            Unread replies waiting on a human answer, across {scopeLabel}.
                        </p>
                    </div>
                    <Badge tone={unreadThreads > 0 ? 'danger' : 'neutral'}>{unreadThreads} unread</Badge>
                </div>
                <div>
                    <Button variant="secondary" size="sm" onClick={() => navigateTo('messaging')}>
                        Open Messages
                    </Button>
                </div>
            </section>

            <section className={`rounded-md border ${BORDER_STANDARD} bg-white dark:bg-zinc-800/60 p-4 space-y-3`} aria-label="Operational notices">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">Operational notices</h3>
                        <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-0.5">
                            The firm→resident notice board as it stands on {scopeLabel}.
                        </p>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => navigateTo('messaging')}>
                        Post a notice (Messages → Notice board)
                    </Button>
                </div>
                {notices === undefined ? (
                    <p className="text-xs text-slate-400 dark:text-zinc-500 py-4">Loading notices…</p>
                ) : notices.length === 0 ? (
                    <EmptyState
                        title="No live notices"
                        description="Nothing is published for this scope right now. Post one from Messages → Notice board."
                        icon={<Megaphone className="w-12 h-12 text-slate-400" aria-hidden="true" />}
                    />
                ) : (
                    <ul className="space-y-2">
                        {notices.slice(0, 12).map(n => (
                            <li
                                key={n._id}
                                className={`rounded-sm border ${BORDER_STANDARD} px-3 py-2.5 flex items-start justify-between gap-3`}
                            >
                                <div className="min-w-0">
                                    <p className="text-sm font-semibold text-slate-800 dark:text-zinc-100 truncate">
                                        {n.isPinned ? '📌 ' : ''}{n.title}
                                    </p>
                                    <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-0.5">
                                        {new Date(n.createdAt).toLocaleDateString()}
                                        {n.authorName ? ` · ${n.authorName}` : ''}
                                    </p>
                                </div>
                                <Badge tone={PRIORITY_TONE[n.priority] ?? 'neutral'}>{n.priority}</Badge>
                            </li>
                        ))}
                    </ul>
                )}
            </section>
        </div>
    );
};

export default CommunicationsPane;

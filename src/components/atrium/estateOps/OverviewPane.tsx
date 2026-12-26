/**
 * OverviewPane — the Operational Overview landing (Command Centre Phase 2,
 * estate-ops audit §6/§7.3). One honest snapshot of the estate operations:
 * the five indicator buckets (Needs Attention / In Progress / Overdue /
 * Upcoming / Completed) plus the ordered Priority Actions, all derived by
 * overviewModel.ts from the single getEstateOpsOverview aggregation — the
 * query reads tables directly and never polls the VMS report mutations
 * (audit §8.3), and the cadence math reuses the workspace's own pure
 * functions (single clock, audit §8.7).
 *
 * Design tokens per ADR-0004/§7.5: ui/ primitives only, CARD_ELEVATED /
 * BORDER_STANDARD, Badge semantic tones, kpiTile pattern from
 * EstateOperationsAnalytics. No new z-index, no gray palette, no raw px.
 */
import React, { useMemo } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../../convex/_generated/api';
import { useAuth } from '../../../contexts/AuthContext';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { SkeletonCard } from '../../ui/Skeleton';
import { CARD_ELEVATED, BORDER_STANDARD } from '../../../utils/designTokens';
import { currentPeriodStarts } from '../../../utils/operationsCadence';
import { lagosToday } from '../../../utils/lagosDate';
import type { EstateOption } from './useEstates';
import {
    deriveBuckets,
    derivePriorityActions,
    type BucketItem,
    type Buckets,
} from './overviewModel';



const BUCKET_META: { key: keyof Buckets; title: string; hint: string; tone: 'danger' | 'info' | 'warning' | 'neutral' | 'success' }[] = [
    { key: 'needsAttention', title: 'Needs Attention', hint: 'Waiting on a decision from you', tone: 'warning' },
    { key: 'inProgress', title: 'In Progress', hint: 'Accepted work that is moving', tone: 'info' },
    { key: 'overdue', title: 'Overdue', hint: 'Missed its clock — chase today', tone: 'danger' },
    { key: 'upcoming', title: 'Upcoming', hint: 'Dated work ahead of you', tone: 'neutral' },
    { key: 'completed', title: 'Completed', hint: 'Satisfied this period', tone: 'success' },
];

export const OverviewPane: React.FC<{
    /** '' = firm-wide totals; an estate id = that estate's slice. */
    estateFilter: string;
    estates: EstateOption[];
    /** Switch the centre to another work area. */
    onNavigate: (target: string) => void;
}> = ({ estateFilter, estates, onNavigate }) => {
    const { currentUser, bearerToken } = useAuth();
    const firmId = currentUser?.firmId || '';
    // Demo sessions are DEV-only synthetic identities with no verified
    // bearer token — the server's strict caller auth (callerAuth.ts Phase B)
    // rightly rejects them. Skip the subscription client-side so the demo
    // estate workspace renders its honest empty state instead of throwing
    // inside useQuery and tripping the tab's error boundary.
    const isDemoSession = currentUser?.email === 'demo@demo.invalid';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    // One aggregation query (the audit's single-biggest-build item): the
    // client passes its OWN derived estate ids + its local clock — the
    // server never invents a second clock.
    const periodStarts = useMemo(() => currentPeriodStarts(), []);
    const today = useMemo(() => lagosToday(), []);
    const propertyIds = useMemo(() => estates.map(e => e.id), [estates]);

    const overview = useQuery(
        api.estateOperations.getEstateOpsOverview,
        firmId && !isDemoSession
            ? { firmId, propertyIds, periodStarts, today, userEmail, sessionToken }
            : 'skip',
    ) as any;

    const buckets = useMemo<Buckets | null>(() => {
        if (!overview) return null;
        return deriveBuckets(overview, today, estateFilter || null);
    }, [overview, today, estateFilter]);

    const actions = useMemo(() => (buckets ? derivePriorityActions(buckets) : []), [buckets]);

    // Loading parity: the skeleton mirrors the loaded layout (the KPI pulse
    // row, the priority-actions card, the five buckets) so the pane does
    // not jump when the aggregation lands.
    if (!overview || !buckets) {
        return (
            <div className="space-y-5">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    {Array.from({ length: 4 }).map((_, i) => (
                        <div key={i} className={`rounded-md border ${BORDER_STANDARD} bg-slate-50/60 dark:bg-zinc-800/40 px-4 py-3`}>
                            <SkeletonCard />
                        </div>
                    ))}
                </div>
                <div className={`rounded-md ${CARD_ELEVATED} p-4`}>
                    <SkeletonCard />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <SkeletonCard />
                    <SkeletonCard />
                    <SkeletonCard />
                    <SkeletonCard />
                    <SkeletonCard className="md:col-span-2" />
                </div>
            </div>
        );
    }

    const scopeLabel = estateFilter
        ? (estates.find(e => e.id === estateFilter)?.label ?? 'this estate')
        : 'all estates';

    const kpiTile = (title: string, value: string | number, hint: string) => (
        <div className={`rounded-md border ${BORDER_STANDARD} bg-slate-50/60 dark:bg-zinc-800/40 px-4 py-3`}>
            <p className="text-2xs font-black uppercase tracking-widest text-slate-500 dark:text-zinc-400">{title}</p>
            <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">{value}</p>
            <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-0.5">{hint}</p>
        </div>
    );

    const go = (target: string) => {
        // 'messages' routes to the real Messages view; everything else
        // switches the centre's work area.
        onNavigate(target);
    };

    return (
        <div className="space-y-5">
            {/* The pulse — the four numbers that matter right now */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {kpiTile('Open tickets', overview.firm.tickets.open + overview.firm.tickets.in_progress, `across ${scopeLabel}`)}
                {kpiTile('Visitors on-site', overview.vmsEntitled ? overview.firm.visitorsOnSite : '—', overview.vmsEntitled ? 'checked in, not out' : 'VMS add-on not active')}
                {kpiTile('Unread threads', overview.firm.unreadThreads, 'residents waiting on a reply')}
                {kpiTile('Pending approvals', overview.estateCommunityEntitled ? overview.firm.pendingBookings : '—', overview.estateCommunityEntitled ? 'amenity bookings' : 'Estate Community not active')}
            </div>

            {/* Priority Actions — the ordered "what needs me" list */}
            {actions.length > 0 && (
                <section className={`rounded-md ${CARD_ELEVATED} p-4`} aria-label="Priority actions">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">Priority actions</h3>
                    <ul className="mt-3 space-y-2">
                        {actions.map(action => (
                            <li key={action.key}>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className="!justify-start w-full text-left"
                                    onClick={() => go(action.target)}
                                >
                                    <Badge tone={action.tone}>{action.count}</Badge>
                                    <span className="ml-2 text-sm font-medium text-slate-700 dark:text-zinc-200">{action.label.split(` — `)[0]}</span>
                                    <span className="ml-1 text-sm text-slate-400 dark:text-zinc-500">{action.label.split(` — `).slice(1).join(` — `) || undefined}</span>
                                </Button>
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            {/* The five buckets */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {BUCKET_META.map(meta => {
                    const items = buckets[meta.key];
                    const total = items.reduce((s: number, i: BucketItem) => s + i.count, 0);
                    return (
                        <section
                            key={meta.key}
                            className={`rounded-md border ${BORDER_STANDARD} bg-white dark:bg-zinc-800/60 p-4 ${meta.key === 'overdue' && total > 0 ? 'ring-1 ring-status-danger/40 dark:ring-status-danger/40' : ''} ${meta.key === 'completed' ? 'md:col-span-2' : ''}`}
                            aria-label={meta.title}
                        >
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">{meta.title}</h3>
                                <Badge tone={items.length === 0 ? 'neutral' : meta.tone}>{total}</Badge>
                            </div>
                            <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-0.5">{meta.hint}</p>
                            <ul className="mt-3 space-y-1.5">
                                {items.length === 0 && (
                                    <li className="text-xs text-slate-400 dark:text-zinc-500 py-2">
                                        {meta.key === 'completed'
                                            ? 'Nothing completed this period yet — tick a cadence duty or resolve a ticket.'
                                            : 'Nothing here — that is good news.'}
                                    </li>
                                )}
                                {items.map(item => (
                                    <li key={item.key}>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className="!justify-start w-full text-left"
                                            onClick={() => go(item.target)}
                                        >
                                            <span className="w-8 flex-shrink-0 text-sm font-black tabular-nums text-slate-700 dark:text-zinc-200">{item.count}</span>
                                            <span className="text-sm text-slate-600 dark:text-zinc-300">{item.label}</span>
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    );
                })}
            </div>
        </div>
    );
};

export default OverviewPane;

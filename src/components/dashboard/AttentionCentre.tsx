/**
 * AttentionCentre — the dashboard's answer to "what needs my attention?"
 * (Intelligent Workspace round, 2026-12-21 — audit defects D2–D5).
 *
 * WHY THIS EXISTS: the dashboard's only attention surface was DailyFocusView,
 * a one-item strip gated behind an AI toggle although it contained no AI.
 * Everything else on the page was a statistic. This component renders the ONE
 * prioritised feed produced by utils/attentionCentre.ts — the same model the
 * assistant reads through its `get_attention_items` tool, so the dashboard and
 * ALOA/ARIA can never disagree about what matters.
 *
 * DESIGN RULES (product brief §16 — functional clarity, not a redesign):
 *   • No charts, no score dials. A score orders the list; it is never shown.
 *   • Every row answers: what, why it matters, when, and what to do next.
 *   • A workspace record and a generated insight look different (`source`),
 *     so a recommendation is never mistaken for a fact.
 *   • One list. The widgets below keep their depth; this is the prioritisation
 *     layer above them, not a second copy of them.
 *   • Empty is a real state, not a blank card.
 */
import React, { useMemo, useState } from 'react';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Skeleton';
import {
    AttentionItem,
    AttentionFeed,
    AttentionUrgency,
    topAttentionItems,
} from '../../utils/attentionCentre';
import { BellIcon, CheckCircleIcon, ChevronDownIcon, SparklesIcon } from '../../constants';

export interface AttentionCentreProps {
    /** The prioritised feed; null while the workspace is still loading. */
    feed: AttentionFeed | null;
    isLoading?: boolean;
    /** Open the underlying record (the dashboard owns navigation). */
    onOpen: (item: AttentionItem) => void;
    /** Dismiss a generated insight. Records are never dismissable here. */
    onDismissInsight?: (insightId: string) => void;
}

/** How many rows are visible before "Show more". */
const DEFAULT_VISIBLE = 5;
const MAX_VISIBLE = 12;

const URGENCY_META: Record<AttentionUrgency, { dot: string; bar: string }> = {
    critical: { dot: 'bg-status-danger', bar: 'border-l-status-danger' },
    warning: { dot: 'bg-status-warning', bar: 'border-l-status-warning' },
    notice: { dot: 'bg-status-info', bar: 'border-l-status-info' },
    info: { dot: 'bg-dim-400', bar: 'border-l-dim-300' },
};

export const AttentionCentre: React.FC<AttentionCentreProps> = ({
    feed,
    isLoading = false,
    onOpen,
    onDismissInsight,
}) => {
    const [expanded, setExpanded] = useState(false);

    const visible = useMemo(
        () => (feed ? topAttentionItems(feed, expanded ? MAX_VISIBLE : DEFAULT_VISIBLE) : []),
        [feed, expanded],
    );

    if (isLoading) {
        return (
            <section className="card-premium border-hairline/60 dark:border-zinc-800/60 shadow-xl" aria-busy="true" aria-label="Needs attention">
                <div className="p-4 sm:p-5 space-y-3">
                    <Skeleton height={16} width="40%" />
                    <Skeleton height={44} width="100%" />
                    <Skeleton height={44} width="100%" />
                </div>
            </section>
        );
    }

    if (!feed || feed.total === 0) {
        return (
            <section
                className="rounded-2xl border border-hairline/60 dark:border-zinc-800/60 bg-white dark:bg-zinc-900/60 px-4 sm:px-5 py-4 flex items-center gap-3"
                aria-label="Needs attention"
            >
                <span className="p-2 rounded-lg bg-status-success/10 text-status-success flex-shrink-0">
                    <CheckCircleIcon className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-800 dark:text-white">Nothing needs your attention</p>
                    <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">
                        No overdue work, approaching court dates or open obligations in your scope.
                    </p>
                </div>
            </section>
        );
    }

    const remaining = feed.total - visible.length;

    return (
        <section
            className="card-premium border-hairline/60 dark:border-zinc-800/60 shadow-xl overflow-hidden"
            aria-label="Needs attention"
        >
            <header className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3 sm:py-4 border-b border-slate-100 dark:border-zinc-800/50 bg-surface/50 dark:bg-zinc-900/50">
                <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                    <div className="p-1.5 rounded-lg bg-status-danger/10 text-status-danger flex-shrink-0">
                        <BellIcon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                        <h3 className="text-xs sm:text-sm font-black uppercase tracking-widest text-slate-800 dark:text-white leading-none">
                            Needs attention
                        </h3>
                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-1 truncate">
                            {feed.counts.critical > 0
                                ? `${feed.counts.critical} need action · ${feed.counts.warning} approaching`
                                : feed.counts.warning > 0
                                    ? `${feed.counts.warning} approaching · nothing overdue`
                                    : `${feed.total} upcoming in your scope`}
                        </p>
                    </div>
                </div>
                {feed.items.some((i) => i.source === 'insight') && (
                    <span className="hidden sm:inline-flex items-center gap-1 text-2xs font-bold uppercase tracking-widest text-slate-500 dark:text-zinc-400">
                        <SparklesIcon className="w-3 h-3" />
                        includes insights
                    </span>
                )}
            </header>

            <ul className="divide-y divide-slate-50 dark:divide-zinc-900/50">
                {visible.map((item) => {
                    const meta = URGENCY_META[item.urgency];
                    const dismissable = item.source === 'insight' && onDismissInsight;
                    return (
                        <li key={item.key} className={`border-l-2 ${meta.bar} flex items-stretch`}>
                            <Button
                                variant="ghost"
                                size="sm"
                                className="!justify-start !flex-1 !min-w-0 !px-4 sm:!px-5 !py-3 !h-auto !rounded-none"
                                onClick={() => onOpen(item)}
                                aria-label={`${item.title}${item.dueLabel ? ` — ${item.dueLabel}` : ''}`}
                            >
                                <span className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${meta.dot}`} aria-hidden="true" />
                                <span className="min-w-0 flex-1 text-left">
                                    <span className="flex items-start justify-between gap-3">
                                        <span className="text-sm font-bold text-slate-800 dark:text-white truncate">
                                            {item.title}
                                        </span>
                                        {item.dueLabel && (
                                            <span className="text-2xs font-black text-slate-500 dark:text-zinc-400 uppercase tracking-tight flex-shrink-0">
                                                {item.dueLabel}
                                            </span>
                                        )}
                                    </span>
                                    <span className="block text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                                        {item.detail}
                                        {item.source === 'insight' && (
                                            <span className="ml-1.5 inline-flex items-center gap-1 text-status-info">
                                                <SparklesIcon className="w-2.5 h-2.5" />
                                                insight
                                            </span>
                                        )}
                                    </span>
                                    <span className="block text-2xs text-slate-400 dark:text-zinc-500 mt-0.5 truncate">
                                        {item.recommendedAction}
                                    </span>
                                </span>
                            </Button>
                            {dismissable && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className="!px-3 flex-shrink-0 text-2xs font-black uppercase tracking-widest text-slate-400 hover:!text-status-danger"
                                    onClick={() => onDismissInsight(item.key.replace(/^insight:/, ''))}
                                    aria-label="Dismiss this insight"
                                >
                                    Dismiss
                                </Button>
                            )}
                        </li>
                    );
                })}
            </ul>

            {remaining > 0 && (
                <div className="px-4 sm:px-5 py-2.5 border-t border-slate-100 dark:border-zinc-800/50 bg-surface/30 dark:bg-zinc-900/30">
                    <Button
                        variant="ghost"
                        size="sm"
                        className="!w-full !justify-center"
                        onClick={() => setExpanded(true)}
                    >
                        <ChevronDownIcon className="w-3.5 h-3.5" />
                        Show {remaining} more
                    </Button>
                </div>
            )}
        </section>
    );
};

export default AttentionCentre;

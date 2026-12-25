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
 * ACCORDION (owner brief, 2026-12-21, refined same day: "closed ALWAYS on
 * start up"): the flat feed became unwieldy past a handful of items — the
 * more lanes a firm works, the longer the scroll. The section now collapses
 * in TWO levels via ui/CollapsibleAccordion:
 *   • the WHOLE SECTION starts CLOSED on every load — on startup all the
 *     owner sees is the heading row (title, count badge, summary line); one
 *     click opens the feed. It never auto-opens, not even for critical
 *     items — the dot colour, the badge tone and the summary carry the
 *     urgency instead of stealing the screen;
 *   • inside, the feed renders GROUPED via groupAttentionItems — one lane
 *     per kind, in the documented ladder order (overdue work first,
 *     generated advice last); when the section is expanded the most urgent
 *     lane starts open, every other lane is one click away behind a count
 *     badge carrying its WORST urgency;
 *   • each lane shows its first rows plus an honest "…and N more" line —
 *     no fake pagination, no silent truncation.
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
import React, { useMemo } from 'react';
import { Button } from '../ui/Button';
import { Badge } from '../ui';
import { Skeleton } from '../ui/Skeleton';
import {
    Accordion,
    AccordionItem,
    AccordionTrigger,
    AccordionContent,
} from '../ui/CollapsibleAccordion';
import {
    AttentionItem,
    AttentionFeed,
    AttentionGroup,
    AttentionUrgency,
    groupAttentionItems,
} from '../../utils/attentionCentre';
import { BellIcon, CheckCircleIcon, SparklesIcon } from '../../constants';

export interface AttentionCentreProps {
    /** The prioritised feed; null while the workspace is still loading. */
    feed: AttentionFeed | null;
    isLoading?: boolean;
    /** Open the underlying record (the dashboard owns navigation). */
    onOpen: (item: AttentionItem) => void;
    /** Dismiss a generated insight. Records are never dismissable here. */
    onDismissInsight?: (insightId: string) => void;
}

/** Rows shown inside one accordion group before the honest "…and N more" line. */
const MAX_PER_GROUP = 8;

const URGENCY_META: Record<AttentionUrgency, { dot: string; bar: string }> = {
    critical: { dot: 'bg-status-danger', bar: 'border-l-status-danger' },
    warning: { dot: 'bg-status-warning', bar: 'border-l-status-warning' },
    notice: { dot: 'bg-status-info', bar: 'border-l-status-info' },
    info: { dot: 'bg-dim-400', bar: 'border-l-dim-300' },
};

const URGENCY_BADGE: Record<AttentionUrgency, 'danger' | 'warning' | 'info' | 'neutral'> = {
    critical: 'danger',
    warning: 'warning',
    notice: 'info',
    info: 'neutral',
};

export const AttentionCentre: React.FC<AttentionCentreProps> = ({
    feed,
    isLoading = false,
    onOpen,
    onDismissInsight,
}) => {
    const groups: AttentionGroup[] = useMemo(
        () => (feed ? groupAttentionItems(feed.items) : []),
        [feed],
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

    // Inside the closed-on-startup section: when the owner expands it, the
    // most urgent lane (first in ladder order) starts open; every other lane
    // is one click away. type="multiple" — a lawyer works several lanes at
    // once and can hold two open side by side.
    const defaultOpen = groups.length > 0 ? [groups[0].key] : [];

    const renderRow = (item: AttentionItem) => {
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
    };

    return (
        <section
            className="card-premium border-hairline/60 dark:border-zinc-800/60 shadow-xl overflow-hidden"
            aria-label="Needs attention"
        >
            {/* SECTION ACCORDION — always closed on startup (owner brief,
                2026-12-21: "closed ALWAYS on start up, all we have is the
                heading"). The heading row IS the trigger: bell, title, count
                badge and the summary line stay visible while collapsed, so
                the state of the practice is still one glance away. No auto-
                open, ever — urgency is carried by the dot colour, the badge
                tone and the summary, not by screen space. */}
            <Accordion type="single">
                <AccordionItem value="attention-feed">
                    <AccordionTrigger className="px-4 sm:px-5 py-3 sm:py-4 rounded-none bg-surface/50 dark:bg-zinc-900/50 hover:bg-surface/80 dark:hover:bg-zinc-900">
                        <span className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                            <span
                                className={`p-1.5 rounded-lg flex-shrink-0 ${
                                    feed.counts.critical > 0
                                        ? 'bg-status-danger/10 text-status-danger'
                                        : feed.counts.warning > 0
                                            ? 'bg-status-warning/10 text-status-warning'
                                            : 'bg-status-info/10 text-status-info'
                                }`}
                                aria-hidden="true"
                            >
                                <BellIcon className="w-4 h-4" />
                            </span>
                            <span className="min-w-0">
                                <span className="flex items-center gap-2">
                                    <span className="text-xs sm:text-sm font-black uppercase tracking-widest text-slate-800 dark:text-white leading-none">
                                        Needs attention
                                    </span>
                                    <Badge
                                        tone={
                                            feed.counts.critical > 0
                                                ? 'danger'
                                                : feed.counts.warning > 0
                                                    ? 'warning'
                                                    : 'neutral'
                                        }
                                        size="xs"
                                    >
                                        {feed.total}
                                    </Badge>
                                </span>
                                <span className="block text-2xs text-slate-500 dark:text-zinc-400 mt-1 truncate">
                                    {feed.counts.critical > 0
                                        ? `${feed.counts.critical} need action · ${feed.counts.warning} approaching`
                                        : feed.counts.warning > 0
                                            ? `${feed.counts.warning} approaching · nothing overdue`
                                            : `${feed.total} upcoming in your scope`}
                                </span>
                            </span>
                        </span>
                        {feed.items.some((i) => i.source === 'insight') && (
                            <span className="hidden sm:inline-flex items-center gap-1 text-2xs font-bold uppercase tracking-widest text-slate-500 dark:text-zinc-400 flex-shrink-0">
                                <SparklesIcon className="w-3 h-3" />
                                includes insights
                            </span>
                        )}
                    </AccordionTrigger>
                    <AccordionContent className="p-0">
                        {/* LANE ACCORDION — grouped by kind, ladder order. The
                            most urgent lane opens with the section; the rest
                            stay one click away. type="multiple" — a lawyer
                            works several lanes at once. */}
                        <Accordion
                            type="multiple"
                            defaultValue={defaultOpen}
                            className="divide-y divide-slate-100 dark:divide-zinc-800/50"
                        >
                            {groups.map((group) => (
                                <AccordionItem key={group.key} value={group.key}>
                                    <AccordionTrigger className="px-4 sm:px-5 py-3 rounded-none hover:bg-surface/50 dark:hover:bg-zinc-900/50">
                                        <span className="flex items-center gap-2.5 min-w-0 flex-1 text-left">
                                            <span
                                                className={`w-2 h-2 rounded-full flex-shrink-0 ${URGENCY_META[group.urgency].dot}`}
                                                aria-hidden="true"
                                            />
                                            <span className="text-sm font-bold text-slate-800 dark:text-white truncate">
                                                {group.label}
                                            </span>
                                            <Badge tone={URGENCY_BADGE[group.urgency]} size="xs">
                                                {group.items.length}
                                            </Badge>
                                        </span>
                                    </AccordionTrigger>
                                    <AccordionContent className="px-0 pb-2 pt-0">
                                        <ul className="divide-y divide-slate-50 dark:divide-zinc-900/50">
                                            {group.items.slice(0, MAX_PER_GROUP).map(renderRow)}
                                        </ul>
                                        {group.items.length > MAX_PER_GROUP && (
                                            <p className="px-4 sm:px-5 py-2 text-2xs text-slate-500 dark:text-zinc-400">
                                                …and {group.items.length - MAX_PER_GROUP} more in{' '}
                                                {group.label.toLowerCase()} — see the related work area below
                                                for the full list.
                                            </p>
                                        )}
                                    </AccordionContent>
                                </AccordionItem>
                            ))}
                        </Accordion>
                    </AccordionContent>
                </AccordionItem>
            </Accordion>
        </section>
    );
};

export default AttentionCentre;

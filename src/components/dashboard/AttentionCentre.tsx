/**
 * AttentionCentre — the dashboard's answer to "what needs my attention?"
 * (Intelligent Workspace round, 2026-12-21 — audit defects D2–D5; ATRIUM
 * operational control panel round, 2026-12-25, brief §1).
 *
 * WHAT CHANGED (ATRIUM §1.2): the panel now answers the FOUR questions —
 * what needs attention NOW, what is already BEING HANDLED, what is COMING
 * DUE, and what has been COMPLETED — via the operational state every item
 * carries from the model (`operationalState`, derived from the source
 * record: follow-up status, ticket status, lease dates, payment records).
 * The four sections render in that fixed order; the three active sections
 * keep the kind lanes; Completed is one flat, most-recent-first list.
 *
 * ACTIONS (ATRIUM §1.3): rows can carry real, record-writing actions —
 *   • an assigned/firm-wide user can COMPLETE a task from the row (writes
 *     the source task via updateTaskStatus — who, when, note, transition —
 *     never a visual-only toggle);
 *   • an overdue-invoice row can open the invoice RESOLUTION workflow
 *     (payments, credit notes, disputes, promises — brief §4) instead of
 *     a dismiss button. An unpaid obligation can never be made to
 *     disappear from here: there is no "mark handled" on money items.
 *
 * ACCORDION (owner brief, 2026-12-21, refined same day: "closed ALWAYS on
 * start up"): the section collapses in TWO levels via ui/CollapsibleAccordion
 * — the WHOLE SECTION starts CLOSED on every load; inside, the state
 * sections open with their lanes. No auto-open, ever — the dot colour, the
 * badge tone and the summary carry the urgency instead of stealing screen.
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
    groupAttentionByState,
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
    /** ATRIUM §1.3 — mark an actionable task complete (writes the SOURCE
     *  record: who, when, note, status transition). Absent → no button. */
    onCompleteTask?: (item: AttentionItem) => void;
    /** ATRIUM §1.3 — permission predicate: who may complete this task row
     *  (assignee or an authorised role). Default: nobody. */
    canCompleteTask?: (item: AttentionItem) => boolean;
    /** ATRIUM §4 — open the invoice resolution workflow for a money row. */
    onResolveInvoice?: (item: AttentionItem) => void;
    /** Wave 4 (2026-12-26) — open the WORK AREA a truncated group belongs
     *  to (Financials → Invoices, Tasks, Operations…), with the dashboard's
     *  navigation contract carried so the right tab/filter lands. Only the
     *  "See the related work area below" phrase is clickable — never the
     *  whole sentence. Absent (or an insight group) → plain text. */
    onOpenWorkArea?: (group: AttentionGroup) => void;
}

/** Rows shown inside one accordion lane before the honest "…and N more" line. */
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

/** Completed rows are history: a neutral chip, not an urgency dot. */
const COMPLETED_BADGE_TONE: 'neutral' = 'neutral';

export const AttentionCentre: React.FC<AttentionCentreProps> = ({
    feed,
    isLoading = false,
    onOpen,
    onDismissInsight,
    onCompleteTask,
    canCompleteTask,
    onResolveInvoice,
    onOpenWorkArea,
}) => {
    const sections = useMemo(
        () => (feed ? groupAttentionByState(feed.items) : []),
        [feed],
    );

    const renderRow = (item: AttentionItem) => {
        const meta = URGENCY_META[item.urgency];
        const isCompleted = item.operationalState === 'completed';
        const dismissable = item.source === 'insight' && onDismissInsight && !isCompleted;
        const isTask = item.kind === 'task_overdue' || item.kind === 'task_due';
        const completable =
            !isCompleted &&
            isTask &&
            !!onCompleteTask &&
            (!canCompleteTask || canCompleteTask(item));
        const resolvable =
            !isCompleted &&
            (item.kind === 'invoice_overdue' || item.kind === 'service_charge_overdue') &&
            !!onResolveInvoice;
        return (
            <li key={item.key} className={`border-l-2 ${isCompleted ? 'border-l-dim-300' : meta.bar} flex items-stretch`}>
                <Button
                    variant="ghost"
                    size="sm"
                    className="!justify-start !flex-1 !min-w-0 !px-4 sm:!px-5 !py-3 !h-auto !rounded-none"
                    onClick={() => onOpen(item)}
                    aria-label={`${item.title}${item.dueLabel ? ` — ${item.dueLabel}` : ''}`}
                >
                    {isCompleted ? (
                        <span className="p-1 rounded bg-status-success/10 text-status-success flex-shrink-0" aria-hidden="true">
                            <CheckCircleIcon className="w-3.5 h-3.5" />
                        </span>
                    ) : (
                        <span className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${meta.dot}`} aria-hidden="true" />
                    )}
                    <span className="min-w-0 flex-1 text-left">
                        <span className="flex items-start justify-between gap-3">
                            <span className={`text-sm font-bold truncate ${isCompleted ? 'text-slate-500 dark:text-zinc-400' : 'text-slate-800 dark:text-white'}`}>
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
                        {/* WAVE 4 ①A — a consolidated service-charge assessment
                            shows its component breakdown right on the row: one
                            obligation, itemised. Never a second ledger line. */}
                        {item.breakdown && item.breakdown.length > 0 && (
                            <span className="block text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                                {item.breakdown.map((b) => `₦${Math.round(b.amount).toLocaleString('en-NG')} ${b.label}`).join(' · ')}
                            </span>
                        )}
                        <span className="block text-2xs text-slate-400 dark:text-zinc-500 mt-0.5 truncate">
                            {item.recommendedAction}
                        </span>
                    </span>
                </Button>
                {completable && (
                    <Button
                        variant="ghost"
                        size="sm"
                        className="!px-3 flex-shrink-0 text-2xs font-black uppercase tracking-widest text-status-success hover:!text-status-success"
                        onClick={() => onCompleteTask!(item)}
                        aria-label={`Mark "${item.title}" complete — this updates the task record`}
                    >
                        Complete
                    </Button>
                )}
                {resolvable && (
                    <Button
                        variant="ghost"
                        size="sm"
                        className="!px-3 flex-shrink-0 text-2xs font-black uppercase tracking-widest text-slate-500 hover:!text-slate-800 dark:hover:!text-white"
                        onClick={() => onResolveInvoice!(item)}
                        aria-label={`Open the payment and resolution workflow for ${item.title}`}
                    >
                        Resolve
                    </Button>
                )}
                {dismissable && (
                    <Button
                        variant="ghost"
                        size="sm"
                        className="!px-3 flex-shrink-0 text-2xs font-black uppercase tracking-widest text-slate-400 hover:!text-status-danger"
                        onClick={() => onDismissInsight!(item.key.replace(/^insight:/, ''))}
                        aria-label="Dismiss this insight"
                    >
                        Dismiss
                    </Button>
                )}
            </li>
        );
    };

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

    // ATRIUM §1.2: the badge counts WORK (actionable rows), never settlement
    // history — a pile of paid invoices must not make the alarm look louder.
    const actionableTotal = feed.actionableTotal ?? feed.total;

    return (
        <section
            className="card-premium border-hairline/60 dark:border-zinc-800/60 shadow-xl overflow-hidden"
            aria-label="Needs attention"
        >
            {/* SECTION ACCORDION — always closed on startup (owner brief,
                2026-12-21: "closed ALWAYS on start up, all we have is the
                heading"). The heading row IS the trigger: bell, title, count
                badge and the summary line stay visible while collapsed. */}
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
                                        {actionableTotal}
                                    </Badge>
                                </span>
                                <span className="block text-2xs text-slate-500 dark:text-zinc-400 mt-1 truncate">
                                    {feed.counts.critical > 0
                                        ? `${feed.counts.critical} need action · ${feed.counts.warning} approaching`
                                        : feed.counts.warning > 0
                                            ? `${feed.counts.warning} approaching · nothing overdue`
                                            : `${actionableTotal} upcoming in your scope`}
                                    {feed.completedCount > 0
                                        ? ` · ${feed.completedCount} completed`
                                        : ''}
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
                        {/* STATE SECTIONS — the four answers in fixed order:
                            Needs attention → In progress → Upcoming →
                            Completed. The active sections keep the kind
                            lanes; Completed is one flat history list. */}
                        <div className="divide-y divide-slate-100 dark:divide-zinc-800/50">
                            {sections.map((section) => (
                                <div key={section.state}>
                                    <div className="px-4 sm:px-5 pt-3 pb-1.5 flex items-center gap-2">
                                        <span className="text-2xs font-black uppercase tracking-widest text-slate-500 dark:text-zinc-400">
                                            {section.label}
                                        </span>
                                        <Badge
                                            tone={section.state === 'completed' ? COMPLETED_BADGE_TONE : 'neutral'}
                                            size="xs"
                                        >
                                            {section.state === 'completed'
                                                ? section.items.length
                                                : section.groups.reduce((n, g) => n + g.items.length, 0)}
                                        </Badge>
                                    </div>
                                    {section.state === 'completed' ? (
                                        <ul className="divide-y divide-slate-50 dark:divide-zinc-900/50 pb-2">
                                            {section.items.slice(0, MAX_PER_GROUP).map(renderRow)}
                                        </ul>
                                    ) : (
                                        <Accordion
                                            type="multiple"
                                            defaultValue={section.groups.length ? [`${section.state}:${section.groups[0].key}`] : []}
                                            className="divide-y divide-slate-100 dark:divide-zinc-800/50"
                                        >
                                            {section.groups.map((group: AttentionGroup) => (
                                                <AccordionItem key={`${section.state}:${group.key}`} value={`${section.state}:${group.key}`}>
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
                                                                {group.label.toLowerCase()} —{' '}
                                                                {onOpenWorkArea && group.key !== 'insight' ? (
                                                                    /* A link, not a control row: the ONE clickable
                                                                       phrase in the sentence. A plain anchor keeps
                                                                       native link semantics (keyboard, contrast)
                                                                       without fighting the Button tokens — and adds
                                                                       no raw form element (ADR-0004). */
                                                                    <a
                                                                        href="#related-work-area"
                                                                        onClick={(e) => {
                                                                            e.preventDefault();
                                                                            onOpenWorkArea(group);
                                                                        }}
                                                                        className="underline decoration-slate-300 dark:decoration-zinc-600 underline-offset-2 font-bold text-slate-600 dark:text-zinc-300 hover:text-slate-800 dark:hover:text-white hover:decoration-slate-500 dark:hover:decoration-zinc-400 transition-colors"
                                                                        aria-label={`Open the ${group.label} work area for the full list`}
                                                                    >
                                                                        See the related work area below
                                                                    </a>
                                                                ) : (
                                                                    <span>see the related work area below</span>
                                                                )}
                                                                {' '}for the full list.
                                                            </p>
                                                        )}
                                                    </AccordionContent>
                                                </AccordionItem>
                                            ))}
                                        </Accordion>
                                    )}
                                </div>
                            ))}
                        </div>
                    </AccordionContent>
                </AccordionItem>
            </Accordion>
        </section>
    );
};

export default AttentionCentre;

/**
 * UnitsAttentionBar — the work queue (brief §8; UNITS_PAGE_REDESIGN.md §3.3).
 * ─────────────────────────────────────────────────────────────────────────
 * The old red banner collapsed "10 units · 3 expired · 10 in arrears · 10
 * unrecorded · 7 incomplete" into one alarming sentence that neither said
 * how much WORK there was nor let the manager act on it. The Phase 2 queue:
 *
 *   • Affected units vs outstanding issues are counted SEPARATELY (§8
 *     counting rule — a unit may carry several issues; the header says so).
 *   • ONE selectable chip per data-supported category, ordered by SEVERITY
 *     (not by count), built by the shared buildAttentionQueue engine so
 *     chips === filtered rows === underlying records by construction.
 *   • Selecting a chip filters the console to exactly the affected units
 *     (drives the existing activeFilters deep-link machinery); selecting it
 *     again clears the focus.
 *   • Red is reserved for confirmed overdue/expired/serious (eviction,
 *     expired leases, arrears); the amber tail is missing or watch-grade
 *     information — never classified as a breach (§8 priority rules).
 *   • No duplicate notifications: the queue counts, it does not create
 *     tasks — the work still lives in its authoritative surface.
 *
 * "Inspection overdue" is deliberately absent: inspections live in the
 * cadence system with no per-unit feed here yet (§8: categories "only where
 * supported by actual data").
 */
import React from 'react';
import { Button } from '../../ui';
import { AlertCircle, X } from 'lucide-react';
import type { AttentionCategory, AttentionQueue } from './useUnitHealth';

const CHIP_LABEL: Record<AttentionCategory, string> = {
    eviction: 'In eviction',
    expired: 'Expired leases',
    arrears: 'Confirmed arrears',
    tickets: 'Maintenance open',
    expiring: 'Expiring soon',
    unrecorded: 'Tenancy records missing',
    incomplete: 'Incomplete records',
};

/** What selecting the chip filters to, and why the units are included. */
const CHIP_TITLE: Record<AttentionCategory, string> = {
    eviction: 'Statutory notices in flight — review each legal file',
    expired: 'Lease ended with the resident in place — review the tenancy',
    arrears: 'Billing cycles confirmed overdue — view the arrears',
    tickets: 'Open maintenance tickets — open the request thread',
    expiring: 'Lease past 75% of its term — review before the notice window closes',
    unrecorded: 'Occupied without a tenancy-ledger row — record the tenancy',
    incomplete: 'Unit records incomplete — complete the unit record',
};

/** Red for confirmed overdue/expired/serious; amber for missing or watch-grade. */
const CHIP_TONE: Record<AttentionCategory, string> = {
    eviction: 'border-rose-300 dark:border-rose-800 bg-rose-100/80 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200',
    expired: 'border-rose-300 dark:border-rose-800 bg-rose-100/80 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200',
    arrears: 'border-rose-300 dark:border-rose-800 bg-rose-100/80 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200',
    tickets: 'border-amber-300 dark:border-amber-800 bg-amber-100/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200',
    expiring: 'border-amber-300 dark:border-amber-800 bg-amber-100/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200',
    unrecorded: 'border-amber-300 dark:border-amber-800 bg-amber-100/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200',
    incomplete: 'border-amber-300 dark:border-amber-800 bg-amber-100/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200',
};

interface UnitsAttentionBarProps {
    /** The severity-ordered queue from buildAttentionQueue (UnitsConsole). */
    queue: AttentionQueue;
    /** The currently applied attention filter (chip highlight), if any. */
    activeCategory: AttentionCategory | null;
    /** Select (or re-select to clear) a category chip → filters the console. */
    onSelectCategory: (cat: AttentionCategory) => void;
    /** Keep the existing "Review →" jump: action filter + cursor on first. */
    onReview: () => void;
    onDismiss: () => void;
}

const UnitsAttentionBar: React.FC<UnitsAttentionBarProps> = ({ queue, activeCategory, onSelectCategory, onReview, onDismiss }) => {
    if (queue.affectedUnits === 0) return null;
    return (
        <div
            className="rounded-2xl border border-rose-200 dark:border-rose-900/40 bg-rose-50/70 dark:bg-rose-950/20 px-4 py-2.5 space-y-2"
            role="status"
            aria-live="polite"
        >
            <div className="flex items-center gap-3">
                <AlertCircle className="w-4 h-4 text-rose-500 flex-shrink-0" aria-hidden="true" />
                <p className="text-xs sm:text-sm text-rose-800 dark:text-rose-200 font-semibold min-w-0 flex-1">
                    {queue.affectedUnits} unit{queue.affectedUnits > 1 ? 's' : ''} need{queue.affectedUnits > 1 ? '' : 's'} attention
                    <span className="font-normal text-rose-600/90 dark:text-rose-300/90">
                        {' '}· {queue.outstandingIssues} outstanding issue{queue.outstandingIssues > 1 ? 's' : ''} — a unit can carry more than one
                    </span>
                </p>
                <Button size="sm" variant="primary" onClick={onReview} className="flex-shrink-0">
                    Review →
                </Button>
                <Button
                    size="sm"
                    variant="ghost"
                    iconOnly
                    icon={X}
                    onClick={onDismiss}
                    aria-label="Dismiss for this session"
                    title="Dismiss for this session"
                    className="flex-shrink-0 text-rose-400 hover:text-rose-600"
                />
            </div>
            {/* Severity-ordered category chips — the selectable work queue. */}
            <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Attention categories — select one to filter the units list">
                {queue.categories.map(({ key, count }) => {
                    const active = activeCategory === key;
                    return (
                        <Button
                            key={key}
                            size="sm"
                            variant="bare"
                            aria-pressed={active}
                            onClick={() => onSelectCategory(key)}
                            title={CHIP_TITLE[key]}
                            className={`px-2.5 py-1 rounded-full text-2xs font-bold border transition-shadow ${active ? 'ring-2 ring-primary-500' : ''} ${CHIP_TONE[key]}`}
                        >
                            {CHIP_LABEL[key]}
                            <span className="opacity-70"> · {count}</span>
                        </Button>
                    );
                })}
            </div>
        </div>
    );
};

export default UnitsAttentionBar;

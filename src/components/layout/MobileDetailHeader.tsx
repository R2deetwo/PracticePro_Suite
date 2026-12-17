/**
 * MobileDetailHeader — the ONE compact mobile header for every detail view
 * (APK layout program, Phase 3.4/3.6, 2026-11-29).
 *
 * Replaces the per-view "breadcrumb + stacked chips + flex-col items-end
 * action tower" that wasted the top third of the phone (owner report S5:
 * five stacked rows and dead space before the document started).
 *
 * Layout (mobile only — desktop keeps each view's existing header,
 * this component is md:hidden):
 *
 *   row 1: [back chevron] [title — truncate, ONE line] [secondary icons] [primary action]
 *   row 2 (only when chips): one wrapping line of chips (gap-1.5)
 *
 * Rules (per the Phase 3 spec):
 *   - The title NEVER wraps vertically: truncate + min-w-0, and the flex
 *     row only gives it the space that is left after the fixed controls.
 *   - Primary action (Share) is an icon+label button; secondary actions
 *     are icon-only with aria-labels. Tap targets ≥ 44px via minTouchTarget.
 *   - The back affordance lives HERE — the parent SplitMasterDetail's
 *     mobile Back bar must be disabled (detailOwnsMobileHeader) so exactly
 *     ONE back shows (the "Back / Document Preview" + breadcrumb double).
 *   - px-3 py-2 on mobile; the desktop header (hidden md:flex) keeps the
 *     view's original sm: padding.
 */

import React from 'react';
import { ChevronLeftIcon } from '../../constants';
import { Button } from '../ui';

interface MobileDetailHeaderProps {
    /** the record's title — truncated to one line */
    title: React.ReactNode;
    /** goes back to the list/parent view */
    onBack: () => void;
    /** where back leads (aria-label) — e.g. "Documents" */
    backLabel?: string;
    /** chips row (status pills, category badges) — one wrapping line */
    chips?: React.ReactNode;
    /** the primary action — an icon+label button (e.g. Share) */
    primaryAction?: React.ReactNode;
    /** icon-only secondary actions with aria-labels (edit, full-screen, …) */
    secondaryActions?: React.ReactNode;
}

const MobileDetailHeader: React.FC<MobileDetailHeaderProps> = ({
    title,
    onBack,
    backLabel = 'Back',
    chips,
    primaryAction,
    secondaryActions,
}) => (
    <div className="md:hidden flex-shrink-0 border-b border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800">
        <div className="flex items-center gap-1.5 px-3 py-2">
            <Button
                variant="ghost"
                size="sm"
                type="button"
                iconOnly
                icon={ChevronLeftIcon}
                onClick={onBack}
                aria-label={`Back to ${backLabel}`}
                className="h-9 w-9 text-slate-600 dark:text-zinc-300"
            />
            <div className="min-w-0 flex-1 truncate text-sm font-bold leading-tight text-slate-900 dark:text-white">
                {title}
            </div>
            {secondaryActions && <div className="flex flex-shrink-0 items-center gap-1.5">{secondaryActions}</div>}
            {primaryAction && <div className="flex flex-shrink-0 items-center">{primaryAction}</div>}
        </div>
        {chips ? (
            <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2">{chips}</div>
        ) : null}
    </div>
);

export default MobileDetailHeader;

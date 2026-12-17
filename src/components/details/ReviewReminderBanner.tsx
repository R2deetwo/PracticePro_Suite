/**
 * UI polish round (owner spec): the REVIEW REMINDER BANNER — the
 * unmistakable alert on the Matter Detail header.
 *
 * A review reminder that is OVERDUE (or due within 3 days) renders as a
 * full-width banner above the matter's tabs: red when the review has
 * lapsed, amber when it is imminent — impossible to miss next to the
 * quiet list-row chip. Resolving it is explicit and explained:
 *
 *   • Mark as reviewed — COMPLETES the reminder (dismissed + a
 *     completedAt stamp) and clears the banner, with toast feedback;
 *   • Clear — deletes the reminder entirely (no completion record);
 *
 * The caption states the difference, so nobody is left guessing why a
 * review badge stays put or what made it disappear. Pure display + the
 * same updateItem path the InlineMatterReview bell uses — no new server
 * surface, no invented data.
 */
import React from 'react';
import { BellIcon, CheckCircleIcon, TrashIcon } from '../../constants';
import { Matter } from '../../types';
import { Button } from '../ui';
import { useDataActions } from '../../contexts/DataContext';
import { useUI } from '../../contexts/UIContext';

interface ReviewReminderBannerProps {
    matter: Matter;
}

const ReviewReminderBanner: React.FC<ReviewReminderBannerProps> = ({ matter }) => {
    const { updateItem } = useDataActions();
    const { addToast } = useUI();
    const reminder = matter.reviewReminder;

    if (!reminder || reminder.dismissed) return null;

    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const target = new Date(reminder.remindAt);
    target.setHours(0, 0, 0, 0);
    const daysUntil = Math.round((target.getTime() - now.getTime()) / 86_400_000);
    // Only the imminent/overdue states banner — a review set for next month
    // stays a quiet chip on the list row (unmistakable ≠ noisy).
    if (daysUntil > 3) return null;

    const overdue = daysUntil <= 0;
    const dueLabel = new Date(reminder.remindAt).toLocaleDateString('en-GB', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });

    const headline = overdue
        ? 'Review overdue'
        : daysUntil === 1
            ? 'File review due tomorrow'
            : `File review due in ${daysUntil} days`;
    const detail = overdue
        ? `This file was set for review on ${dueLabel}${daysUntil < 0 ? ` — ${Math.abs(daysUntil)} day${Math.abs(daysUntil) === 1 ? '' : 's'} ago` : ''}.`
        : `This file's review comes up on ${dueLabel}.`;

    const markReviewed = () => {
        updateItem('matters', {
            ...matter,
            reviewReminder: { ...reminder, dismissed: true, completedAt: new Date().toISOString() },
        }, matter.title);
        addToast(`Marked as reviewed — the review badge clears for “${matter.title}”.`, { type: 'success' });
    };

    const clearReminder = () => {
        updateItem('matters', { ...matter, reviewReminder: undefined }, matter.title);
        addToast('Review reminder cleared — no completion record kept.', { type: 'info' });
    };

    return (
        <div
            className={`mb-2 rounded-lg border px-3 py-2.5 sm:flex sm:items-center sm:justify-between sm:gap-3 ${
                overdue
                    ? 'bg-rose-50 dark:bg-rose-900/20 border-rose-200 dark:border-rose-800'
                    : 'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800'
            }`}
            role="alert"
        >
            <div className="flex items-start gap-2 min-w-0">
                <BellIcon className={`w-4 h-4 mt-0.5 shrink-0 ${overdue ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'}`} />
                <div className="min-w-0">
                    <p className={`text-sm font-bold ${overdue ? 'text-rose-700 dark:text-rose-300' : 'text-amber-700 dark:text-amber-300'}`}>
                        {headline}
                    </p>
                    <p className={`text-xs mt-0.5 ${overdue ? 'text-rose-600/90 dark:text-rose-400/90' : 'text-amber-700/90 dark:text-amber-400/90'}`}>
                        {detail}
                    </p>
                    <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-1">
                        “Mark as reviewed” completes the reminder and clears this banner; “Clear” removes it without a completion record.
                    </p>
                </div>
            </div>
            <div className="flex items-center gap-2 mt-2 sm:mt-0 shrink-0">
                <Button
                    variant="success"
                    size="sm"
                    type="button"
                    icon={CheckCircleIcon}
                    onClick={markReviewed}
                    title="Mark as reviewed — completes this reminder (the badge clears)"
                    aria-label={`Mark ${matter.title} as reviewed`}
                >
                    Mark as reviewed
                </Button>
                <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    icon={TrashIcon}
                    onClick={clearReminder}
                    title="Clear — removes the reminder entirely (no completion record)"
                    aria-label={`Clear the review reminder on ${matter.title}`}
                >
                    Clear
                </Button>
            </div>
        </div>
    );
};

export default ReviewReminderBanner;

import React from 'react';
import { ChevronRight, Info } from 'lucide-react';
import { Button } from './Button';

/**
 * HelpLinkRow — the P3 fix of the settings redesign brief (§4.3):
 * Settings pages contain SETTINGS ONLY. Long reference/rollout prose
 * moves to the Help Center; in its place a single compact row:
 * info icon + one-line contextual note + a "Learn more in Help →"
 * text button that deep-links into the guide
 * (caller wires navigateTo('help', null, { activeSection })).
 *
 * Pure presentational — navigation is injected via onClick so the
 * primitive stays context-free (ADR-0004 discipline).
 */
export const HelpLinkRow: React.FC<{
    /** The single concise line that stays in Settings. */
    note?: string;
    /** Link label (default "Learn more in Help"). */
    linkLabel?: string;
    /** Deep-link handler — opens the relevant Help Center section. */
    onClick?: () => void;
    className?: string;
}> = ({ note, linkLabel = 'Learn more in Help', onClick, className = '' }) => (
    <div
        className={`flex items-center justify-between gap-3 rounded-md border border-slate-100 bg-slate-50/60 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-800/40 ${className}`}
    >
        <div className="flex min-w-0 items-start gap-2">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-zinc-500" aria-hidden="true" />
            {note && (
                <p className="min-w-0 text-xs leading-snug text-slate-500 dark:text-zinc-400">{note}</p>
            )}
        </div>
        <Button
            variant="bare"
            size="sm"
            onClick={onClick}
            className="shrink-0 rounded-sm px-2 py-1 text-xs font-bold text-primary-600 transition-colors hover:bg-primary-50 hover:text-primary-700 dark:text-primary-400 dark:hover:bg-primary-900/20 dark:hover:text-primary-300"
        >
            {linkLabel}
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
    </div>
);

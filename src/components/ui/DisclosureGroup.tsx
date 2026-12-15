import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { CARD_ELEVATED } from '../../utils/designTokens';

/**
 * DisclosureGroup — the collapsible list card that the settings redesign
 * brief (§4.1) makes THE pattern for every management list, dense
 * reference section and log block (Chunk 5: Security Pillars, Code
 * Generation / Verification, Data Isolation, portal users, …).
 *
 *   • summary header row — always visible: title + optional count badge /
 *     status chip + optional one-line description + chevron;
 *   • hairline-divided body revealed on expand (aria-expanded wiring);
 *   • CARD_ELEVATED structure, slim p-4/p-5 padding, zinc dark palette.
 *
 * Multiple groups on one page each keep their own open state — this is a
 * disclosure, not an exclusive accordion.
 *
 * CONTROLLED MODE (Pass 2 §4): pass `open` (+ `onOpenChange`) when a parent
 * needs to drive the state — e.g. the Portal Access accordions whose
 * header-trailing “Invite” button must expand the group. Uncontrolled
 * callers keep using `defaultOpen`.
 */
export const DisclosureGroup: React.FC<{
    title: string;
    /** Optional small badge after the title (count, status). */
    badge?: React.ReactNode;
    description?: string;
    /** Icon shown in a compact chip before the title (color as accent). */
    icon?: React.ReactNode;
    defaultOpen?: boolean;
    /** Controlled open state — when set, the group stops managing itself. */
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    children: React.ReactNode;
    className?: string;
    /** Extra node pinned to the header's right edge, before the chevron. */
    headerTrailing?: React.ReactNode;
}> = ({ title, badge, description, icon, defaultOpen = false, open: controlledOpen, onOpenChange, children, className = '', headerTrailing }) => {
    const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
    const open = controlledOpen ?? uncontrolledOpen;
    const toggle = () => {
        const next = !open;
        if (controlledOpen === undefined) setUncontrolledOpen(next);
        onOpenChange?.(next);
    };
    return (
        <div className={`${CARD_ELEVATED} overflow-hidden ${className}`}>
            <button
                type="button"
                onClick={toggle}
                aria-expanded={open}
                className="flex w-full items-center justify-between gap-3 p-4 text-left transition-colors hover:bg-slate-50 sm:p-5 dark:hover:bg-zinc-800/50"
            >
                <span className="flex min-w-0 items-center gap-2.5">
                    {icon && (
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md [&>svg]:h-4 [&>svg]:w-4">
                            {icon}
                        </span>
                    )}
                    <span className="min-w-0">
                        <span className="flex items-center gap-2">
                            <span className="truncate text-sm font-bold text-slate-900 dark:text-white">{title}</span>
                            {badge}
                        </span>
                        {description && (
                            <span className="mt-0.5 block truncate text-2xs text-slate-500 dark:text-zinc-400">
                                {description}
                            </span>
                        )}
                    </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                    {headerTrailing}
                    <ChevronDown
                        className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 dark:text-zinc-500 ${
                            open ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                    />
                </span>
            </button>
            {open && (
                <div className="border-t border-slate-200 p-4 sm:p-5 dark:border-zinc-700">{children}</div>
            )}
        </div>
    );
};

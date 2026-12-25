import React from 'react';
import { CARD_ELEVATED } from '../../utils/designTokens';

/**
 * SettingsSectionCard — the slim, standardized card of the redesigned
 * Settings surfaces (settings redesign brief §4.1 + Chunk 5).
 *
 *   • CARD_ELEVATED structure (rounded-md, shadow-md, zinc dark palette);
 *   • slim padding: p-4 mobile / p-5 desktop (was p-6);
 *   • small bold title (text-sm) with an optional 2xs description on one
 *     line — replacing the old text-xl card titles;
 *   • color stays an ACCENT: an optional tinted header chip (icon square +
 *     label) instead of large tinted background wrappers (P4 fix);
 *   • optional actions footer — right-aligned on desktop, full-width on
 *     mobile, one primary action per card (P5 fix).
 */
export const SettingsSectionCard: React.FC<{
    title: string;
    description?: string;
    /** Small colored header chip (icon) — color as accent, not background. */
    icon?: React.ReactNode;
    /** Extra node on the header's right edge (badge, toggle, button). */
    headerTrailing?: React.ReactNode;
    id?: string;
    children: React.ReactNode;
    /** Right-aligned action footer (desktop) / full-width (mobile). */
    actions?: React.ReactNode;
    className?: string;
    bodyClassName?: string;
}> = ({ title, description, icon, headerTrailing, id, children, actions, className = '', bodyClassName = '' }) => (
    <div id={id} className={`${CARD_ELEVATED} overflow-hidden p-4 sm:p-5 ${className}`}>
        <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
                {icon && (
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md [&>svg]:h-4 [&>svg]:w-4">
                        {icon}
                    </span>
                )}
                <div className="min-w-0">
                    <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">{title}</h3>
                    {description && (
                        <p className="mt-0.5 truncate text-2xs text-slate-500 dark:text-zinc-400">{description}</p>
                    )}
                </div>
            </div>
            {headerTrailing && <div className="flex shrink-0 items-center gap-2">{headerTrailing}</div>}
        </div>
        <div className={`mt-3 ${bodyClassName}`}>{children}</div>
        {actions && (
            <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-end dark:border-zinc-800">
                {actions}
            </div>
        )}
    </div>
);

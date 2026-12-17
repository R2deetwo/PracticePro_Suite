/**
 * draftpro/components/ToolbarPrimitives.tsx — the toolbar button/group
 * primitives, extracted verbatim from DraftProEditor.tsx (rebuild Phase 1)
 * so the rebuilt tabbed ribbon (DraftProRibbon) and the Classic toolbar
 * share one implementation.
 *
 * ADR-0004: built on the ui/Button primitive ('bare' + verbatim class
 * string — zero visual change) rather than a raw <button>, so the
 * ui-primitives ratchet never grows.
 */
import React from 'react';
import { Button } from '../../../ui';

/** Ultra-slim toolbar group with STRICT label baseline alignment.
 *  Structure: [buttons area (flex-1, items-end)] + [fixed-height label row]
 *  so every group's label sits on the exact same horizontal line. */
export const ToolbarGroup: React.FC<{
    label?: string;
    children: React.ReactNode;
    className?: string;
    variant?: 'default' | 'ai';
}> = ({ label, children, className = '', variant = 'default' }) => {
    const variantClass = variant === 'ai'
        ? 'bg-gradient-to-b from-blue-50 to-indigo-50 dark:from-blue-950/40 dark:to-indigo-950/40 border-l border-blue-200/50 dark:border-blue-800/30'
        : '';
    const labelClass = variant === 'ai'
        ? 'text-3xs uppercase font-bold text-blue-600 dark:text-blue-400 tracking-tight leading-none h-[11px] flex items-center justify-center pb-0.5'
        : 'text-3xs uppercase font-bold text-slate-400 dark:text-zinc-500 tracking-tight leading-none h-[11px] flex items-center justify-center pb-0.5';
    return (
        <div className={`flex flex-col border-r border-slate-200 dark:border-zinc-800 px-1 last:border-r-0 ${variantClass} ${className}`}>
            <div className="flex items-end gap-0 py-0.5 flex-1 min-h-[24px]">
                {children}
            </div>
            {label && <span className={labelClass}>{label}</span>}
            {!label && <span className="h-[11px] block" />}
        </div>
    );
};

const TOOLBAR_BTN_CLASSES = `
        flex items-center justify-center rounded transition-all
        p-1.5 sm:p-1
        cursor-pointer
      `;

export const ToolbarBtn: React.FC<{
    icon: any;
    label?: string;
    onClick: () => void;
    active?: boolean;
    disabled?: boolean;
    size?: 'sm' | 'md' | 'lg';
    className?: string;
}> = ({ icon: Icon, label, onClick, active, disabled, size = 'md', className = '' }) => {
    const lg = size === 'lg';
    return (
        <Button
            variant="bare"
            onMouseDown={(e) => { e.preventDefault(); onClick(); }}
            disabled={disabled}
            title={label}
            className={`
        ${TOOLBAR_BTN_CLASSES}
        ${lg ? 'flex-col gap-0 min-w-[30px] sm:min-w-[34px]' : ''}
        ${active
                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                    : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'}
        ${disabled ? 'opacity-30 cursor-not-allowed' : ''}
        ${className}
      `}
        >
            <Icon className="w-3.5 h-3.5" />
            {lg && label && <span className="text-3xs font-medium leading-none">{label}</span>}
        </Button>
    );
};

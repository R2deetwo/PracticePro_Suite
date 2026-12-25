/**
 * draftpro/components/ToolbarPrimitives.tsx — the toolbar button/group
 * primitives shared by the tabbed ribbon (DraftProRibbon) and the Classic
 * toolbar (single implementation, the two modes can never drift).
 *
 * Corrective redesign (owner brief: Microsoft Word desktop as the reference):
 *  - Controls are sized at Word desktop proportions (28px square small
 *    buttons, 18px icons, readable 10px labels under large buttons) — the
 *    previous postage-stamp sizing is what bunched the ribbon into the left
 *    sixth of the screen.
 *  - ToolbarGroup accepts `grow`: ribbon groups flex to distribute the full
 *    ribbon width (Word groups share the row; no dead space at the right).
 *    The Classic toolbar keeps the compact non-growing behaviour.
 *
 * TWO-ROW COMPACTION (owner brief 2026-12-20: the ribbon must read as TWO
 * rows total — tab strip + ONE control row — with no group stacking internal
 * sub-rows): large buttons drop 46px → 40px (still a full 18px icon + 10px
 * label — nothing microscopic), group paddings tighten, and every group
 * renders one horizontal control row. Labels stay ≥10px; states unchanged.
 *
 * ADR-0004: built on the ui/Button primitive ('bare') rather than a raw
 * <button>, so the ui-primitives ratchet never grows.
 */
import React from 'react';
import { Button } from '../../../ui';

/** Ribbon group with a fixed-height caption row so every group's label
 *  sits on the exact same horizontal line. `grow` distributes width. */
export const ToolbarGroup: React.FC<{
    label?: string;
    children: React.ReactNode;
    className?: string;
    variant?: 'default' | 'ai';
    /** Flex to share the ribbon row's full width (ribbon mode). */
    grow?: boolean;
}> = ({ label, children, className = '', variant = 'default', grow = false }) => {
    const variantClass = variant === 'ai'
        ? 'bg-gradient-to-b from-blue-50 to-indigo-50 dark:from-blue-950/40 dark:to-indigo-950/40 border-l border-blue-200/50 dark:border-blue-800/30'
        : '';
    const labelClass = variant === 'ai'
        ? 'text-2xs uppercase font-bold text-blue-600 dark:text-blue-400 tracking-tight leading-none h-[13px] flex items-center justify-center pb-0.5'
        : 'text-2xs uppercase font-bold text-slate-400 dark:text-zinc-500 tracking-tight leading-none h-[13px] flex items-center justify-center pb-0.5';
    return (
        <div className={`${grow ? 'flex-1 min-w-fit' : ''} flex flex-col justify-between border-r border-slate-200 dark:border-zinc-800 px-1.5 pt-0.5 pb-0.5 last:border-r-0 ${variantClass} ${className}`}>
            <div className={`flex items-center gap-1 py-0.5 flex-1 min-h-[28px]`}>
                {children}
            </div>
            {label && <span className={labelClass}>{label}</span>}
            {!label && <span className="h-[13px] block" />}
        </div>
    );
};

const TOOLBAR_BTN_CLASSES = `
        flex items-center justify-center rounded transition-all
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
    /** Optional inline label (e.g. a live spacing value) rendered after the icon. */
    children?: React.ReactNode;
}> = ({ icon: Icon, label, onClick, active, disabled, size = 'md', className = '', children }) => {
    const lg = size === 'lg';
    return (
        <Button
            variant="bare"
            onMouseDown={(e) => { e.preventDefault(); onClick(); }}
            disabled={disabled}
            title={label}
            className={`
        ${TOOLBAR_BTN_CLASSES}
        ${lg
                ? 'flex-col gap-0.5 min-w-[40px] h-[40px] !px-1.5 !py-1 shrink-0'
                : 'w-7 h-7 !p-1 !gap-0 shrink-0'}
        ${active
                ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-zinc-700'}
        ${disabled ? 'opacity-30 cursor-not-allowed' : ''}
        ${className}
      `}
        >
            <Icon className={lg ? 'w-[18px] h-[18px]' : 'w-4 h-4'} />
            {children}
            {lg && label && <span className="text-2xs font-medium leading-none whitespace-nowrap">{label}</span>}
        </Button>
    );
};

import React from 'react';
import {
    ChevronLeft,
    ChevronRight,
    ZoomIn,
    ZoomOut,
    LayoutGrid,
    Keyboard,
} from 'lucide-react';
import Tooltip from '../Tooltip';
import { Menu, MenuLabel } from '../ui';

// ─────────────────────────────────────────────────────────────────────────────
// Viewer controls — the ONE compact control grammar shared by the document
// header (split-pane) and the expanded reader bar.
//
// Why this file exists: the PDF viewer used to own every control inside its
// own nested chrome (title row + Tools strip + hint bar). Moving the controls
// into the document header means the same buttons must render in two places
// (detail header, expanded reader) without forking their styling or their
// tooltips. Everything here is stateless: values + callbacks in, pixels out.
//
// Sizing law: 28px square hit boxes (h-7 w-7), 4px radius, 16px icons. Icon
// buttons ALWAYS carry an accessible name and a hover tooltip.
// ─────────────────────────────────────────────────────────────────────────────

/** Shared icon-button class — rest, hover, focus-visible and disabled. */
export const VIEWER_ICON_BTN =
    'h-7 w-7 rounded-md text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent transition-colors flex items-center justify-center flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/60';

export const ViewerIconButton: React.FC<{
    /** Accessible name + tooltip copy. */
    label: string;
    active?: boolean;
    className?: string;
    children: React.ReactNode;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'className' | 'children'>> = ({
    label,
    active = false,
    className = '',
    children,
    ...rest
}) => (
    <Tooltip text={label}>
        <button
            type="button"
            aria-label={label}
            title={label}
            aria-pressed={rest['aria-pressed'] ?? (active ? true : undefined)}
            className={`${VIEWER_ICON_BTN} ${active ? 'bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300 hover:bg-primary-100 dark:hover:bg-primary-900/40' : ''} ${className}`}
            {...rest}
        >
            {children}
        </button>
    </Tooltip>
);

/** ─── Page navigation ─────────────────────────────────────────────────── */
export const ViewerPageNav: React.FC<{
    page: number;
    totalPages: number;
    onPrev: () => void;
    onNext: () => void;
    className?: string;
    /** Hide the numeric indicator (very narrow panes) — the buttons stay. */
    hideIndicator?: boolean;
}> = ({ page, totalPages, onPrev, onNext, className = '', hideIndicator = false }) => (
    <div className={`flex items-center gap-0.5 ${className}`} role="group" aria-label="Page navigation">
        <ViewerIconButton label="Previous page (←)" onClick={onPrev} disabled={page <= 1}>
            <ChevronLeft className="w-4 h-4" />
        </ViewerIconButton>
        {!hideIndicator && (
            <span
                className="min-w-[3.5rem] text-center text-[11px] font-medium tabular-nums text-slate-600 dark:text-zinc-300 select-none"
                aria-live="polite"
            >
                {page} / {totalPages || '–'}
            </span>
        )}
        <ViewerIconButton label="Next page (→)" onClick={onNext} disabled={page >= totalPages}>
            <ChevronRight className="w-4 h-4" />
        </ViewerIconButton>
    </div>
);

/** ─── Zoom ────────────────────────────────────────────────────────────── */
export type ViewerFitMode = 'fit-width' | 'fit-page' | 'actual' | 'custom';

export const fitModeLabel = (mode: ViewerFitMode, percent: number): string => {
    if (mode === 'fit-width') return 'Fit to width';
    if (mode === 'fit-page') return 'Fit to page';
    if (mode === 'actual') return 'Actual size';
    return `${percent}%`;
};

export const ViewerZoom: React.FC<{
    percent: number;
    fitMode: ViewerFitMode;
    onZoomOut: () => void;
    onZoomIn: () => void;
    /** Cycles fit-width → fit-page → actual size → fit-width. */
    onCycleFit: () => void;
    className?: string;
}> = ({ percent, fitMode, onZoomOut, onZoomIn, onCycleFit, className = '' }) => (
    <div className={`flex items-center gap-0.5 ${className}`} role="group" aria-label="Zoom">
        <ViewerIconButton label="Zoom out (Ctrl −)" onClick={onZoomOut}>
            <ZoomOut className="w-4 h-4" />
        </ViewerIconButton>
        <Tooltip text={`${fitModeLabel(fitMode, percent)} — click to change fit`}>
            <button
                type="button"
                onClick={onCycleFit}
                className="h-7 min-w-[3.25rem] px-1 rounded-md text-[11px] font-medium tabular-nums text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/60"
                aria-label={`Zoom ${percent}%, ${fitModeLabel(fitMode, percent)}. Activate to change fit mode.`}
            >
                {percent}%
            </button>
        </Tooltip>
        <ViewerIconButton label="Zoom in (Ctrl +)" onClick={onZoomIn}>
            <ZoomIn className="w-4 h-4" />
        </ViewerIconButton>
    </div>
);

/** ─── Thumbnails toggle ───────────────────────────────────────────────── */
export const ViewerThumbnailsButton: React.FC<{
    open: boolean;
    onClick: () => void;
    disabled?: boolean;
}> = ({ open, onClick, disabled }) => (
    <ViewerIconButton
        label={open ? 'Hide thumbnails (F)' : 'Show thumbnails (F)'}
        active={open}
        onClick={onClick}
        disabled={disabled}
    >
        <LayoutGrid className="w-4 h-4" />
    </ViewerIconButton>
);

/** ─── Keyboard shortcut reference ─────────────────────────────────────── */
/**
 * The old viewer printed a permanent hint bar at the bottom of every page
 * ("← → navigate • Ctrl +/− zoom …"), which cost vertical space on every
 * document. The reference now lives behind this help control.
 */
export const ViewerShortcutsHelp: React.FC<{
    anchorRef: React.RefObject<HTMLElement | null>;
    open: boolean;
    onClose: () => void;
}> = ({ anchorRef, open, onClose }) => (
    <Menu anchorRef={anchorRef} open={open} onClose={onClose} align="end" minWidth={264} ariaLabel="Keyboard shortcuts">
        <MenuLabel>Keyboard shortcuts</MenuLabel>
        <div className="px-3 pb-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[11px] text-slate-600 dark:text-zinc-300">
            {[
                ['← / →', 'Previous / next page'],
                ['Home / End', 'First / last page'],
                ['Ctrl + / −', 'Zoom in / out'],
                ['Ctrl 0', 'Reset fit'],
                ['F', 'Thumbnails'],
                ['R', 'Reading mode'],
                ['Esc', 'Close panel / exit'],
            ].map(([keys, label]) => (
                <React.Fragment key={keys}>
                    <kbd className="justify-self-start rounded border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:text-zinc-200">
                        {keys}
                    </kbd>
                    <span className="py-0.5">{label}</span>
                </React.Fragment>
            ))}
        </div>
    </Menu>
);

/** The help trigger — an unobtrusive keyboard glyph in the header. */
export const ViewerHelpButton: React.FC<{
    onClick: () => void;
    className?: string;
}> = ({ onClick, className = '' }) => (
    <Tooltip text="Keyboard shortcuts">
        <button
            type="button"
            onClick={onClick}
            aria-label="Keyboard shortcuts"
            className={`${VIEWER_ICON_BTN} ${className}`}
        >
            <Keyboard className="w-4 h-4" />
        </button>
    </Tooltip>
);

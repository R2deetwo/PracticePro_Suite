
import React, { useState, useEffect, useRef } from 'react';
import { Button } from '../ui';
import { BORDER_STANDARD, DIVIDER_HANDLE, TEXT_MUTED } from '../../utils/designTokens';

// ─────────────────────────────────────────────────────────────────────────────
// INLINE COLLAPSE CONTROLS (Round 47, owner bug report 2026-12-03 — the
// floating controls overlapped the DraftPro button in the Documents header).
//
// The floating `absolute top-1 right-1` block painted the collapse chevron
// and the focus-preview eye ON TOP of whatever the sidebar's own header had
// in its top-right corner (Documents: the cloud/local toggle + DraftPro
// button; Properties: the New button). Views opt in with
// `collapseControlsInline` — the controls are then provided through
// `SplitControlsContext` and the view mounts them as a REAL flex item in
// its own header row (its own slot, explicit gap, shrink-0), where overlap
// is structurally impossible. Views that don't opt in keep the floating
// block — opt-in by design, same law as `resizable` itself.
interface SplitControlsApi {
    rail: boolean;
    focusPreview: boolean;
    onToggleRail: () => void;
    onToggleFocusPreview: () => void;
    /** CHUNK P (owner spec 2026-12-08): one-click Reset Layout — snaps the
     *  split back to its default balanced width (same as double-clicking
     *  the resize handle, but discoverable). */
    onResetLayout: () => void;
}

const SplitControlsContext = React.createContext<SplitControlsApi | null>(null);

export const useSplitControls = () => React.useContext(SplitControlsContext);

/** The pair of pane collapse/focus-preview buttons, ready to drop into a
 * header's flex row. Renders null outside an inline-controls split (or on
 * mobile, where the split shell swaps panes — `hidden md:flex`). */
export const SplitCollapseControls: React.FC<{ className?: string }> = ({ className = '' }) => {
    const api = React.useContext(SplitControlsContext);
    if (!api) return null;
    return (
        <div className={`hidden md:flex items-center gap-0.5 shrink-0 ${className}`}>
            <Button
                variant="ghost" size="sm" iconOnly
                onClick={api.onToggleRail}
                aria-label={api.rail ? 'Expand list pane' : 'Collapse list pane to rail'}
                title={api.rail ? 'Expand list pane' : 'Collapse list pane to rail'}
            >
                {api.rail ? (
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                        <path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" />
                    </svg>
                ) : (
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                        <path fillRule="evenodd" d="M12.707 5.293a1 1 0 010 1.414L9.414 10l3.293 3.293a1 1 0 01-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clipRule="evenodd" />
                    </svg>
                )}
            </Button>
            <Button
                variant="ghost" size="sm" iconOnly
                onClick={api.onResetLayout}
                aria-label="Reset Layout — snap the split panes back to their default widths"
                title="Reset Layout — snap the split panes back to their default widths"
            >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m12.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2" />
                </svg>
            </Button>
            <Button
                variant="ghost" size="sm" iconOnly
                onClick={api.onToggleFocusPreview}
                aria-label="Focus preview — hide the list pane"
                title="Focus preview — hide the list pane"
            >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                    <path fillRule="evenodd" d="M3.707 2.293a1 1 0 00-1.414 1.414l14 14a1 1 0 001.414-1.414l-1.473-1.473A10.014 10.014 0 0019.542 10C18.268 5.757 14.575 3 10 3c-1.545 0-3.007.39-4.278 1.072L3.707 2.293zM5 11a5 5 0 015-5c1.06 0 2.05.33 2.874.893L7.5 11H5zm7.316 3.182A5 5 0 015 11h2.5l4.816-4.818a5 5 0 01-5.196 8.196z" clipRule="evenodd" />
                </svg>
            </Button>
        </div>
    );
};

// ─────────────────────────────────────────────────────────────────────────────
// SplitMasterDetail — the shared master/detail shell (Documents, Properties,
// Matters, Contacts).
//
// ROUND 46 (Phase 2, 2026-12-03) — OPT-IN resizable master pane, per the
// owner's Documents-workspace build prompt: "fluid, resizable, Drive/
// Notion-like … every control visibly working; NO clipping ever."
//
//   * Drag the 8px handle (1px divider line → 3px primary on hover/drag,
//     setPointerCapture, width applied via the `--master-w` CSS variable
//     on a requestAnimationFrame — no React render per drag frame).
//   * Keyboard on the separator (role="separator"): ←/→ ±16px,
//     Shift ±64px, Home/End to the bounds, Enter/double-click reset.
//   * Collapse the master to a 56px icon rail (sidebar content stays
//     MOUNTED but hidden — search text, folder path and scroll positions
//     survive the round-trip).
//   * "Focus preview": master to 0px, detail full-width, with a floating
//     "Show list" pill at the split's bottom-left corner.
//   * Width persists at `pp:split:<storageKey>` in localStorage
//     (try/catch — private mode never throws), clamped on load AND live:
//     never above 60% of the container, never wider than container − 360
//     (the detail pane never starves), never below `minMaster`.
//
// OPT-IN by design: views that do not pass `resizable` keep the exact
// fixed responsive widths they had before. Mobile is untouched — the
// handle, the rail controls and the floating pill are `hidden md:*`;
// the APK keeps its swap-pane grammar from the 2026-11-29 layout round.
// ─────────────────────────────────────────────────────────────────────────────

/** Rail width when the master is collapsed (px). */
export const MASTER_RAIL_W = 56;
/** localStorage prefix for persisted pane widths. */
export const SPLIT_STORAGE_PREFIX = 'pp:split:';

/**
 * Clamp a master-pane width against its container. Rules (the owner's
 * no-starvation law): never above 60% of the container, never wider than
 * container − 360 (detail keeps ≥360px), never below `min` — except in the
 * degenerate case where the container itself is narrower than `min`, where
 * the container wins (a master can never exceed its own container).
 */
export const clampMasterWidth = (
    width: number,
    containerW = 0,
    min = 300,
    max = 720,
    detailFloor = 360,
): number => {
    const floor = containerW > 0 ? Math.min(min, containerW) : min;
    let upper = max;
    if (containerW > 0) {
        const pct = Math.floor(containerW * 0.6);
        const room = Math.max(floor, containerW - detailFloor);
        upper = Math.min(max, pct, room, containerW);
    }
    if (upper < floor) upper = floor;
    return Math.min(Math.max(width, floor), upper);
};

/** Read a persisted pane width; any miss (absent, malformed, throwing
 *  storage) falls back to the caller's default. */
export const loadStoredMasterWidth = (key: string, fallback: number): number => {
    try {
        const raw = localStorage.getItem(`${SPLIT_STORAGE_PREFIX}${key}`);
        const parsed = raw === null ? NaN : Number(raw);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
    } catch {
        return fallback;
    }
};

/** Persist a pane width; storage failures (private mode, quota) are
 *  swallowed — losing a width preference must never break a view. */
export const storeMasterWidth = (key: string, width: number): void => {
    try {
        localStorage.setItem(`${SPLIT_STORAGE_PREFIX}${key}`, String(Math.round(width)));
    } catch { /* non-fatal by contract */ }
};

interface SplitMasterDetailProps {
    sidebarContent: React.ReactNode;
    detailContent: React.ReactNode;
    isDetailVisible: boolean;
    onCloseDetail: () => void;
    title: string;
    /** APK layout (2026-11-29, Phase 3.4): set when the DETAIL VIEW renders
     * its own compact MobileDetailHeader (with the back affordance). The
     * generic mobile "Back / title" bar is then suppressed so exactly ONE
     * back shows — the old pairing stacked the bar + the view's breadcrumb
     * and wasted the top of the phone. */
    detailOwnsMobileHeader?: boolean;
    /** Round 46 Phase 2: opt in to the resizable master pane (see header).
     *  Requires `storageKey`; width persists per view. */
    resizable?: boolean;
    /** localStorage key under `pp:split:` — one remembered width per view. */
    storageKey?: string;
    /** Lower bound while dragging (px). Default 300. */
    minMaster?: number;
    /** Upper bound while dragging (px, further capped by the container
     *  rules in clampMasterWidth). Default 720. */
    maxMaster?: number;
    /** Starting width and the Enter/double-click reset target. Default 400. */
    defaultMaster?: number;
    /** Minimum width the detail pane keeps while resizing (px). Default 360;
     *  document-heavy views pass a larger floor so the preview never starves
     *  when the list pane is dragged wide. */
    detailFloor?: number;
    /** Round 47: mount the collapse/focus-preview controls INSIDE the
     * sidebar header's own flex row (via <SplitCollapseControls />) instead
     * of the floating absolute top-right block that overlapped the view's
     * own header buttons. Opt-in, like `resizable`. */
    collapseControlsInline?: boolean;
    /** Master-detail standardisation (Phase 3.4): 'workspace' dresses the
     *  SAME split in the Modern Workspace token layer (MW surface ladder,
     *  hairline lines, accent resize handle) so Properties/Units matches
     *  the Stitch design. Default keeps the measured slate/zinc chrome the
     *  Document Manager and every other adopter were migrated against —
     *  zero visual change for them. */
    appearance?: 'default' | 'workspace';
}

/** Conceptual alias for the Modern Workspace master/detail primitive — the
 *  existing SplitMasterDetail (Round 46/47) with the optional
 *  `appearance="workspace"` token skin. One implementation, no second
 *  master/detail architecture. */
export type MasterDetailSplitProps = SplitMasterDetailProps;

export const SplitMasterDetail: React.FC<SplitMasterDetailProps> = ({
    sidebarContent,
    detailContent,
    isDetailVisible,
    onCloseDetail,
    title,
    detailOwnsMobileHeader = false,
    resizable = false,
    storageKey,
    minMaster = 300,
    maxMaster = 720,
    defaultMaster = 400,
    detailFloor = 360,
    collapseControlsInline = false,
    appearance = 'default',
}) => {
    const workspace = appearance === 'workspace';
    const surfaceClass = workspace
        ? { root: 'bg-mw-base', master: 'bg-mw-surface-1', detail: 'bg-mw-base', border: 'border-mw-line', divider: 'bg-mw-line' }
        : { root: 'bg-white dark:bg-zinc-900', master: 'bg-slate-50 dark:bg-zinc-900/50', detail: 'bg-white dark:bg-zinc-900', border: BORDER_STANDARD, divider: DIVIDER_HANDLE };
    const effectiveKey = resizable ? (storageKey || 'default') : undefined;

    const [masterW, setMasterW] = useState<number>(() =>
        effectiveKey ? loadStoredMasterWidth(effectiveKey, defaultMaster) : defaultMaster);
    const [containerW, setContainerW] = useState(0);
    const [rail, setRail] = useState(false);
    const [focusPreview, setFocusPreview] = useState(false);
    const [dragging, setDragging] = useState(false);

    const containerRef = useRef<HTMLDivElement | null>(null);
    const dragRef = useRef<{ startX: number; startW: number } | null>(null);
    const pendingWRef = useRef<number | null>(null);
    const rafRef = useRef<number | null>(null);

    // Measure the split container — the clamp needs the live width (the
    // viewport, the left nav and the detail state all move it).
    useEffect(() => {
        if (!resizable) return;
        const el = containerRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver((entries) => {
            const w = entries[0]?.contentRect.width ?? el.getBoundingClientRect().width;
            setContainerW((prev) => (Math.abs(prev - w) < 1 ? prev : w));
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, [resizable]);

    // Live re-clamp when the container resizes (window resize, nav toggle).
    // Deliberately NOT persisted — the user's stored intent survives a
    // temporary small window; the next explicit drag re-stores the clamped
    // value.
    useEffect(() => {
        if (!resizable || containerW <= 0) return;
        setMasterW((w) => {
            const c = clampMasterWidth(w, containerW, minMaster, maxMaster, detailFloor);
            return Math.abs(c - w) < 1 ? w : c;
        });
    }, [containerW, resizable, minMaster, maxMaster, detailFloor]);

    // Cancel any in-flight drag frame on unmount.
    useEffect(() => () => {
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    }, []);

    const commitWidth = (next: number, persist: boolean) => {
        const clamped = clampMasterWidth(next, containerW, minMaster, maxMaster, detailFloor);
        setMasterW(clamped);
        if (persist && effectiveKey) storeMasterWidth(effectiveKey, clamped);
    };

    const resetToDefault = () => {
        setRail(false);
        setFocusPreview(false);
        commitWidth(defaultMaster, true);
    };

    // ── Drag (pointer-captured, rAF-batched, zero renders per frame) ──────
    const onHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        const el = e.currentTarget;
        if (typeof el.setPointerCapture === 'function') {
            try { el.setPointerCapture(e.pointerId); } catch { /* best effort */ }
        }
        dragRef.current = { startX: e.clientX, startW: rail ? MASTER_RAIL_W : masterW };
        pendingWRef.current = null;
        setDragging(true);
    };

    const onHandlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag) return;
        const next = Math.round(clampMasterWidth(
            drag.startW + (e.clientX - drag.startX), containerW, minMaster, maxMaster, detailFloor));
        pendingWRef.current = next;
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
            containerRef.current?.style.setProperty('--master-w', `${next}px`);
        });
    };

    const onHandlePointerUp = () => {
        if (!dragRef.current) return;
        dragRef.current = null;
        setDragging(false);
        const next = pendingWRef.current;
        pendingWRef.current = null;
        if (next === null) return;
        if (rail && next > MASTER_RAIL_W) setRail(false);
        if (focusPreview && next > 0) setFocusPreview(false);
        commitWidth(next, true);
    };

    // ── Keyboard on the separator (role="separator") ──────────────────────
    const onHandleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        const step = e.shiftKey ? 64 : 16;
        let next: number | null = null;
        if (e.key === 'ArrowLeft') {
            next = clampMasterWidth(masterW - step, containerW, minMaster, maxMaster, detailFloor);
        } else if (e.key === 'ArrowRight') {
            next = clampMasterWidth(masterW + step, containerW, minMaster, maxMaster, detailFloor);
        } else if (e.key === 'Home') {
            next = clampMasterWidth(minMaster, containerW, minMaster, maxMaster, detailFloor);
        } else if (e.key === 'End') {
            next = clampMasterWidth(maxMaster, containerW, minMaster, maxMaster, detailFloor);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            resetToDefault();
            return;
        } else {
            return;
        }
        e.preventDefault();
        setRail(false);
        setFocusPreview(false);
        setMasterW(next);
        if (effectiveKey) storeMasterWidth(effectiveKey, next);
    };

    // ── Derived geometry ────────────────────────────────────────────────────
    const effectiveW = rail ? MASTER_RAIL_W : focusPreview ? 0 : masterW;
    const rootStyle = resizable
        ? ({ '--master-w': `${effectiveW}px` } as React.CSSProperties)
        : undefined;

    // Inline-controls API (Round 47): the view's own header renders
    // <SplitCollapseControls /> in a real flex slot; the floating overlay is
    // suppressed so the two can never double-render.
    const inlineControlsApi: SplitControlsApi = {
        rail,
        focusPreview,
        onToggleRail: () => setRail(r => !r),
        onToggleFocusPreview: () => setFocusPreview(p => !p),
        onResetLayout: resetToDefault,
    };

    const widthClasses = resizable
        ? 'md:w-[var(--master-w)] lg:w-[var(--master-w)] xl:w-[var(--master-w)]'
        : 'md:w-[340px] lg:w-[400px] xl:w-[440px] landscape:md:w-[320px] landscape:lg:w-[380px]';

    const masterCollapsed = rail || focusPreview;

    return (
        <div ref={containerRef}
            style={rootStyle}
            className={`flex h-full w-full overflow-hidden ${surfaceClass.root} relative`}>
            {/* Inline collapse controls (Round 47) — provided to the sidebar
                header through context; the floating block below is skipped so
                the pane controls and the view's own header buttons can never
                paint on top of each other. */}
            <SplitControlsContext.Provider value={collapseControlsInline ? inlineControlsApi : null}>

            {/* --- MASTER PANE (Sidebar) --- */}
            <div
                data-testid="master-pane"
                className={`
                    flex-col h-full flex-shrink-0
                    ${surfaceClass.master}
                    ${resizable
                        ? (focusPreview ? 'md:border-r-0' : `border-r ${surfaceClass.border}`)
                        : `border-r ${surfaceClass.border}`}
                    overflow-hidden relative
                    ${isDetailVisible ? 'hidden md:flex' : 'flex w-full md:w-auto'}
                    ${widthClasses}
                `}
            >
                {/* Content Container — `hidden` (not unmounted!) while the
                    pane is rail- or focus-collapsed so the sidebar's state
                    (search text, folder path, scroll) survives. */}
                <div className={`h-full flex flex-col opacity-100 visible ${masterCollapsed ? 'hidden' : ''}`}>
                    {/* Header that contains the toggle */}
                    <div className="relative flex-grow flex flex-col overflow-hidden">
                        {sidebarContent}
                    </div>
                </div>

                {/* 56px icon rail — the expand affordance lives here while the
                    sidebar stays mounted-but-hidden above. */}
                {rail && (
                    <div className="absolute inset-0 flex flex-col items-center pt-2 gap-3">
                        <Button
                            variant="ghost" size="sm" iconOnly
                            onClick={() => setRail(false)}
                            aria-label="Expand list pane"
                            title="Expand list pane"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" />
                            </svg>
                        </Button>
                        <svg xmlns="http://www.w3.org/2000/svg" className={`h-4 w-4 ${TEXT_MUTED}`} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                            <path fillRule="evenodd" d="M3 5a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM3 10a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM3 15a1 1 0 011-1h6a1 1 0 110 2H4a1 1 0 01-1-1z" clipRule="evenodd" />
                        </svg>
                    </div>
                )}

                {/* Collapse controls — DEFAULT placement (opt-in views moved
                    them into their own header via collapseControlsInline).
                    Desktop only, opt-in only. */}
                {resizable && !collapseControlsInline && !masterCollapsed && (
                    <div className="hidden md:flex absolute top-1 right-1 z-40 items-center gap-0.5">
                        <Button
                            variant="ghost" size="sm" iconOnly
                            onClick={() => setRail(true)}
                            aria-label="Collapse list pane to rail"
                            title="Collapse list pane to rail"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                                <path fillRule="evenodd" d="M12.707 5.293a1 1 0 010 1.414L9.414 10l3.293 3.293a1 1 0 01-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clipRule="evenodd" />
                            </svg>
                        </Button>
                        <Button
                            variant="ghost" size="sm" iconOnly
                            onClick={() => setFocusPreview(true)}
                            aria-label="Focus preview — hide the list pane"
                            title="Focus preview — hide the list pane"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                                <path fillRule="evenodd" d="M3.707 2.293a1 1 0 00-1.414 1.414l14 14a1 1 0 001.414-1.414l-1.473-1.473A10.014 10.014 0 0019.542 10C18.268 5.757 14.575 3 10 3c-1.545 0-3.007.39-4.278 1.072L3.707 2.293zM5 11a5 5 0 015-5c1.06 0 2.05.33 2.874.893L7.5 11H5zm7.316 3.182A5 5 0 015 11h2.5l4.816-4.818a5 5 0 01-5.196 8.196z" clipRule="evenodd" />
                            </svg>
                        </Button>
                        {/* CHUNK P: the discoverable Reset Layout control (same
                            effect as double-clicking the resize handle). */}
                        <Button
                            variant="ghost" size="sm" iconOnly
                            onClick={resetToDefault}
                            aria-label="Reset Layout — snap the split panes back to their default widths"
                            title="Reset Layout — snap the split panes back to their default widths"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m12.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2" />
                            </svg>
                        </Button>
                    </div>
                )}
            </div>

            {/* --- RESIZE HANDLE (Round 46 Phase 2) --- 8px hit area carrying
                a 1px divider line that thickens to 3px primary on hover/drag.
                The line IS the divider — the master drops its own border-r
                when resizable so exactly one hairline shows. role=separator
                gives keyboard users ←/→ ±16 (Shift ±64), Home/End, Enter reset. */}
            {resizable && !focusPreview && (
                <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize list pane"
                    aria-valuenow={Math.round(masterW)}
                    aria-valuemin={minMaster}
                    aria-valuemax={maxMaster}
                    tabIndex={0}
                    data-testid="master-resize-handle"
                    onPointerDown={onHandlePointerDown}
                    onPointerMove={onHandlePointerMove}
                    onPointerUp={onHandlePointerUp}
                    onPointerCancel={onHandlePointerUp}
                    onDoubleClick={resetToDefault}
                    onKeyDown={onHandleKeyDown}
                    className={`
                        hidden md:flex items-center justify-center
                        w-2 flex-shrink-0 h-full
                        cursor-col-resize select-none touch-none
                        focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500
                        group
                    `}
                >
                    <span aria-hidden="true" className={`
                        h-full transition-[width] duration-100
                        ${dragging
                            ? `w-[3px] ${workspace ? 'bg-mw-accent' : 'bg-primary-500'}`
                            : `w-px ${surfaceClass.divider} group-hover:w-[3px] ${workspace ? 'group-hover:bg-mw-accent' : 'group-hover:bg-primary-400'}`}
                    `} />
                </div>
            )}

            {/* --- DETAIL PANE --- */}
            <div
                className={`
                    flex-col h-full flex-1 min-w-0 relative
                    ${surfaceClass.detail}
                    ${isDetailVisible ? `flex w-full fixed inset-0 z-20 ${detailOwnsMobileHeader ? '' : 'pt-16'} md:pt-0 md:static md:z-0` : 'hidden md:flex'}
                `}
            >
                {/* Mobile Header (Back Button) — suppressed when the detail
                    view owns its mobile header (MobileDetailHeader). */}
                {/* Presence indicator removed as it now lives in the Global Header */}
                {!detailOwnsMobileHeader && (
                <div className="md:hidden flex-shrink-0 flex items-center justify-between px-4 h-16 border-b border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 shadow-sm absolute top-0 left-0 right-0 z-30">
                    <div className="flex items-center">
                        <button
                            onClick={onCloseDetail}
                            className="flex items-center text-slate-600 dark:text-slate-300 mr-3 active:text-primary-600"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M12.707 5.293a1 1 0 010 1.414L9.414 10l3.293 3.293a1 1 0 01-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clipRule="evenodd" />
                            </svg>
                            <span className="ml-1 text-sm font-semibold">Back</span>
                        </button>
                        <span className="font-bold truncate text-sm text-slate-900 dark:text-white">{title}</span>
                    </div>
                </div>
                )}

                {/* Desktop Content Container */}
                <div className="relative flex-1 overflow-hidden flex flex-col">
                    {/* Detail Content */}
                    <div className="flex-1 flex flex-col min-h-0">
                        {detailContent ? detailContent : (
                            <div className="h-full flex flex-col items-center justify-center text-slate-300 dark:text-zinc-700 animate-fade-in p-8 text-center">
                                <div className="mb-6 opacity-50 text-slate-400 dark:text-zinc-600">
                                    <svg className="w-16 h-16" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                    </svg>
                                </div>
                                <p className="text-xl font-medium text-slate-500 dark:text-zinc-500">Select an item to view details</p>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* --- FOCUS-PREVIEW RESTORE PILL (Round 46 Phase 2) --- the
                master is at 0px and the handle is gone with it, so the only
                way back is this floating pill at the split's bottom-left —
                desktop only. */}
            {resizable && focusPreview && (
                <div className="hidden md:flex absolute bottom-4 left-4 z-40 animate-fade-in">
                    <Button
                        variant="outline" size="sm"
                        onClick={() => setFocusPreview(false)}
                        aria-label="Show list pane"
                        title="Show list pane"
                        className="shadow-lg"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                            <path fillRule="evenodd" d="M3 5a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM3 10a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM3 15a1 1 0 011-1h6a1 1 0 110 2H4a1 1 0 01-1-1z" clipRule="evenodd" />
                        </svg>
                        Show list
                    </Button>
                </div>
            )}
            </SplitControlsContext.Provider>
        </div>
    );
};

/** The Modern Workspace's conceptual master/detail API (Phase 3.4) —
 *  the one SplitMasterDetail, exported under the shared name the master-
 *  detail standard specifies.  */
export const MasterDetailSplit = SplitMasterDetail;

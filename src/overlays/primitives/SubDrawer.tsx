/**
 * SubDrawer — the CANONICAL drawer-from-a-drawer surface (owner brief
 * 2026-12-19, §1 "Unified Sub-Drawer Surface, Motion & Backdrop").
 *
 * Standardises the pull-out behaviour the unit-scoped New Message composer
 * already used, so EVERY sub-drawer over a host drawer (Unit Detail →
 * Quick Payment, Unit Detail → New Message, and the next ones after those)
 * shares one cohesive, non-jarring interaction model:
 *
 *   • EDGE-TO-EDGE — the panel portals to document.body. A `fixed` panel
 *     rendered inline inside a drawer subtree can be silently re-contained
 *     by ANY ancestor that carries a transform, backdrop-filter, GPU
 *     compositing hint (the desktop shell applies several of these), ending
 *     up as an inset box below the host's sticky header. Portalling makes
 *     that failure structurally impossible: the panel always reaches the
 *     top edge of the screen, exactly like the New Message pull-out.
 *
 *   • SMOOTH — the same top-aligned slide-in/ease as the canonical drawer:
 *     `animate-in slide-in-from-right duration-300` (tailwindcss-animate),
 *     resolved instantly under prefers-reduced-motion via the
 *     `.sub-drawer-panel` rule in index.css.
 *
 *   • FOCUS & DISMISS — a dimmed + blurred veil behind the active sub-drawer
 *     keeps focus on the open task; clicking the veil dismisses cleanly
 *     (guarded by `closeOnBackdropClick` for in-flight critical work).
 *
 *   • STACKING — named rungs from Z_CLASS (UX-18): `tier="nestedDrawer"`
 *     (4700/4701 — strictly above the host drawer at 4501, below
 *     modalPeak) and `tier="drawer"` (4500/4501 — opened from a page or a
 *     modal context). Same ladder, no raw z literals.
 *
 *   • BEHAVIOUR — the shared overlay contract (focus trap + body scroll
 *     lock + topmost-first stacked Escape via escapeStack) is owned HERE,
 *     so a caller can never double-register an Escape handler against the
 *     same panel.
 *
 * Callers keep full control of the panel's inner anatomy (their own pinned
 * header, scroll body, footer); this primitive owns only the surface,
 * motion, veil, stacking and behaviour.
 */
import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
import { Z_CLASS } from '../constants';
import { useOverlayBehavior } from './useOverlayBehavior';

export interface SubDrawerProps {
    /** Close request — Escape (topmost), veil click, or the caller's own close button. */
    onClose: () => void;
    /** Accessible dialog name (aria-label). */
    label: string;
    /** Stacking rung: 'nestedDrawer' when opened FROM inside a host drawer
     *  (unit detail → sub-drawer); 'drawer' when opened from a page/modal. */
    tier?: 'drawer' | 'nestedDrawer';
    /** Allow click-outside (veil) dismissal. Pass `false` while a critical
     *  flow is in flight (e.g. a message send). Default true. */
    closeOnBackdropClick?: boolean;
    /** Panel width utility. Default 'w-full sm:max-w-md' — the canonical
     *  New Message / Quick Payment width. */
    widthClass?: string;
    children: React.ReactNode;
}

export const SubDrawer: React.FC<SubDrawerProps> = ({
    onClose,
    label,
    tier = 'drawer',
    closeOnBackdropClick = true,
    widthClass = 'w-full sm:max-w-md',
    children,
}) => {
    const panelRef = useRef<HTMLDivElement>(null);
    // The behaviour contract is owned here: focus trap, body scroll lock and
    // stacked Escape (a child of this sub-drawer closes alone — never this
    // panel, and never the host drawer beneath it).
    useOverlayBehavior({ isOpen: true, onClose, panelRef });

    const veilClass = tier === 'nestedDrawer' ? Z_CLASS.nestedDrawerVeil : Z_CLASS.drawerVeil;
    const panelClass = tier === 'nestedDrawer' ? Z_CLASS.nestedDrawer : Z_CLASS.drawer;

    return createPortal(
        <div
            className={`fixed inset-0 ${veilClass} bg-black/50 backdrop-blur-sm`}
            onClick={closeOnBackdropClick ? onClose : undefined}
        >
            <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-label={label}
                data-sub-drawer={label}
                className={`sub-drawer-panel absolute right-0 top-0 bottom-0 ${panelClass} ${widthClass} bg-white dark:bg-zinc-900 border-l border-slate-200 dark:border-zinc-700 shadow-2xl flex flex-col text-slate-900 dark:text-white animate-in slide-in-from-right duration-300`}
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
            >
                {children}
            </div>
        </div>,
        document.body,
    );
};

export default SubDrawer;

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Z_CLASS } from '../../overlays/constants';
import { Button } from './Button';
import { CheckIcon } from '../../constants';
import { useAccentSkinClass } from '../../contexts/AccentThemeContext';

/**
 * Menu / MenuItem / MenuLabel — the ONE shared dropdown-menu standard
 * (Round 45, owner report 2026-12-02: "we're still having menus clipped …
 * inconsistent dropdowns … I like consistency").
 *
 * SPEC — the dropdown twin of the Round 43 viewport-safe Tooltip:
 *
 *   - PORTAL: the panel renders through createPortal(document.body), so NO
 *     ancestor clipping container can ever cut it — the root causes behind
 *     this round's reports were (a) the ALOA side panel's `overflow-hidden`
 *     clipping the AUTO model menu at its left edge and (b) the Documents
 *     toolbar's `overflow-x-auto` cluster clipping the "New" menu.
 *
 *   - MEASURED placement: prefer BELOW the anchor; flip ABOVE when there is
 *     no room below; clamp on ALL FOUR sides with COLLISION_PADDING (12px);
 *     re-measure on window resize + scroll (capture phase) while open; the
 *     panel is height-capped (viewport − 24px, internal scroll) so a long
 *     menu can never run off-screen either.
 *
 *   - ONE VISUAL GRAMMAR: rounded-lg GLASS-ELEVATED panel — the shared
 *     material system (src/index.css GLASS MATERIAL SYSTEM;
 *     docs/design/TOKENS.md §8) owns the surface: theme-tracked tint,
 *     backdrop blur + saturation, the 1px edge ring, inner highlight and
 *     elevation. No bg/border/shadow utilities here — dropdown panels are
 *     a glass-appropriate surface (STYLE_GUIDE §7), and one material for
 *     every menu is the point of the shared grammar. py-1 — z-tier
 *     Z_CLASS.systemAlert.
 *
 *   - Round 47 (APK audit, owner report 2026-12-03): the tier moved from the
 *     LOCAL panelMenu rung (z-61) to systemAlert (z-9999). The panel is
 *     body-level (portaled), so a z-61 panel layered UNDER the mobile bottom
 *     nav (1000), the ALOA side panel (2000) and every modal backdrop (3000)
 *     — menus opened near those surfaces painted BEHIND them on the Android
 *     WebView. systemAlert is the same rung the classic ContextMenu already
 *     rides; toasts/banner stay above by DOM order + higher rungs.
 *
 *   - ROWS: MenuItem carries the Round 44 left-alignment law (w-full
 *     justify-start text-left — Button's BASE justify-center must NEVER leak
 *     into a menu row), px-3 py-2 text-sm, a FIXED-WIDTH w-4 icon slot at a
 *     consistent gap-3 (Round 47: every leading icon shares one x-coordinate,
 *     every label a second), optional description sub-line, active ✓ slot.
 *
 *   - CLOSE: outside mousedown EXCLUDING the anchor (clicking the trigger
 *     toggles via its own handler — a menu-level close there would
 *     double-fire and instantly reopen), plus Escape.
 */

/** Viewport-safe margin on every side. */
const COLLISION_PADDING = 12;
/** Gap between the anchor's edge and the panel. */
const ANCHOR_GAP = 6;

export interface MenuProps {
  /** The element the panel is anchored to (its rect is measured live). */
  anchorRef: React.RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  /** Which edge of the anchor the panel aligns with. Default 'start'. */
  align?: 'start' | 'end';
  /** Minimum panel width in px (content may grow it). CHUNK 5 (owner spec
   *  2026-12-08): the app-wide default is 200 — compact, proportional. */
  minWidth?: number;
  /** Cap the panel width — a long description must never balloon the panel
   *  across a phone screen. Default 280 (CHUNK 5), clamped to
   *  `calc(100vw - 2rem)` on small screens so menus never clip off-screen. */
  maxWidth?: number;
  /** Accessible name for the menu (role="menu" aria-label). */
  ariaLabel?: string;
  children: React.ReactNode;
  className?: string;
}

export const Menu: React.FC<MenuProps> = ({
  anchorRef,
  open,
  onClose,
  align = 'start',
  minWidth = 200,
  maxWidth = 280,
  ariaLabel,
  children,
  className = '',
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  // `left` is the panel's LEFT edge; `top` its TOP edge — no transforms, the
  // box is placed exactly where the measurement says it fits.
  const [coords, setCoords] = useState({ top: -9999, left: -9999 });
  // Portaled to document.body — OUTSIDE the .app-container that carries
  // the accent skin class. Read the resolved skin BEFORE any early return
  // (rules of hooks) and re-apply it on the portal root below so accent
  // states (checked items' text-primary-600) keep the workspace register
  // (Vega/Komplete blue, Atrium jade) instead of the corporate green :root
  // fallback — the same mismatch the DocumentPreviewModal fix retired (R89).
  const skinClass = useAccentSkinClass();

  /** Place + clamp against the REAL rendered panel and the live anchor rect. */
  const place = useCallback(() => {
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    if (!anchor || !panel) return;
    const rect = anchor.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.left === 0) {
      // jsdom / not-laid-out guard: keep the panel off-screen rather than
      // half-rendered at the viewport origin.
      return;
    }
    const width = box.width || minWidth;
    const height = box.height || 160;

    // Horizontal: align to the chosen anchor edge, then clamp both sides.
    let left = align === 'end' ? rect.right - width : rect.left;
    if (left + width > vw - COLLISION_PADDING) left = vw - COLLISION_PADDING - width;
    if (left < COLLISION_PADDING) left = COLLISION_PADDING;

    // Vertical: prefer BELOW; flip above when there is no room below.
    let top = rect.bottom + ANCHOR_GAP;
    if (top + height > vh - COLLISION_PADDING) {
      top = rect.top - height - ANCHOR_GAP;
    }
    if (top < COLLISION_PADDING) top = COLLISION_PADDING;
    // Never past the bottom edge (tall panels: the max-height + internal
    // scroll keep it usable rather than clipped).
    if (top + height > vh - COLLISION_PADDING) {
      top = Math.max(COLLISION_PADDING, vh - COLLISION_PADDING - height);
    }

    setCoords({ top, left });
  }, [align, minWidth, anchorRef]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const onViewport = () => place();
    window.addEventListener('resize', onViewport);
    window.addEventListener('scroll', onViewport, true);
    return () => {
      window.removeEventListener('resize', onViewport);
      window.removeEventListener('scroll', onViewport, true);
    };
  }, [open, place, children]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target)) return;
      // EXCLUDE the anchor (and everything inside it): the trigger's own
      // click handler toggles the menu — a close here would race it and
      // instantly reopen.
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;

  return createPortal(
    <div
      ref={panelRef}
      role="menu"
      // PORTAL MARKER (click-outside contract): the panel renders through a
      // portal to document.body, so it sits OUTSIDE any hosting panel's DOM
      // subtree. useClickOutsideDismiss treats [data-overlay-portal] as
      // "inside" — clicking a menu item never dismisses the panel that
      // opened it.
      data-overlay-portal="keep"
      aria-label={ariaLabel}
      className={`fixed ${skinClass} w-max rounded-lg surface-glass-elevated py-1 overflow-y-auto custom-scrollbar ${Z_CLASS.systemAlert} ${className}`}
      style={{
        top: coords.top,
        left: coords.left,
        minWidth,
        // CHUNK 5: compact + proportional — never wider than 280px by
        // default, and never past the screen edge on small mobile
        // (max-w-[calc(100vw-2rem)] expressed as a clamped length).
        maxWidth: `min(${maxWidth}px, calc(100vw - 2rem))`,
        maxHeight: 'calc(100vh - 24px)',
      }}
    >
      {children}
    </div>,
    document.body
  );
};

export interface MenuItemProps {
  /** Leading icon slot (any ReactNode; typically a w-4 icon). */
  icon?: React.ReactNode;
  /** Sub-line under the label (the ModelMenu-style description). */
  description?: React.ReactNode;
  /** Marks the selected row (renders the trailing ✓). */
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
  /** Extra classes for the ROW (e.g. the caution amber tier). */
  className?: string;
}

export const MenuItem: React.FC<MenuItemProps> = ({
  icon,
  description,
  active = false,
  danger = false,
  disabled = false,
  onClick,
  children,
  className = '',
}) => (
  <Button
    variant="bare"
    type="button"
    disabled={disabled}
    role="menuitem"
    aria-checked={active ? true : undefined}
    onClick={onClick}
    className={`w-full flex items-center justify-start text-left gap-3 px-3 py-2 rounded-none transition-colors ${
      danger
        ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/20 focus-visible:bg-rose-50 dark:focus-visible:bg-rose-900/20'
        : 'text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-700'
    } ${active ? 'font-semibold' : ''} ${disabled ? 'cursor-not-allowed opacity-50' : ''} ${className}`}
  >
    {/* CHUNK 5: crisp left-aligned 16px stroke icons — every icon passed to
        a menu is normalized to h-4 w-4 with strokeWidth 1.75 so rows align
        on a shared optical axis regardless of the source icon set. */}
    {icon && <span className="flex-shrink-0 w-4 flex items-center justify-center [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0 [&_svg]:stroke-[1.75]">{icon}</span>}
    <span className="flex-1 min-w-0">
      <span className="block text-sm font-medium leading-none">{children}</span>
      {description && (
        <span className="block text-2xs text-slate-400 dark:text-zinc-500 mt-1 leading-snug">{description}</span>
      )}
    </span>
    {active && <CheckIcon className="w-3.5 h-3.5 flex-shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />}
  </Button>
);

/** Small uppercase section label inside a Menu. */
export const MenuLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="px-3 pt-2 pb-1 text-2xs font-black uppercase tracking-widest text-slate-400 dark:text-zinc-500">
    {children}
  </p>
);

/** Hairline separator inside a Menu. */
export const MenuSeparator: React.FC = () => (
  <div className="my-1 border-t border-slate-100 dark:border-zinc-700/60" role="separator" />
);

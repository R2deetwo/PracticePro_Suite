
import React, { useState, useRef, useLayoutEffect, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Z_CLASS } from '../overlays/constants';

interface TooltipProps {
  text: string;
  children: React.ReactNode;
  className?: string;
  checkForTruncation?: boolean;
  /** Kept for API compatibility — the standard now ALWAYS wraps when the
   *  copy exceeds the viewport-safe max width (long labels wrap and break
   *  words instead of overflowing off-screen). */
  allowWrap?: boolean;
}

/**
 * Tooltip — the ONE shared, viewport-safe hover tooltip (app standard,
 * 2026-12-01 anti-clipping round).
 *
 * SPEC — Immersive/tooltip clipping fix (owner report, image_8ad733 /
 * 8ad74c / 8ad74f) plus the app-wide standard so edge clipping stops
 * recurring one screen at a time:
 *   - Renders as a clean, detached popover through a React portal to
 *     document.body — NO ancestor `overflow-hidden / overflow-x-auto /
 *     overflow-y-auto` container can ever clip it.
 *   - MEASURED collision-aware placement: the rendered popover is measured
 *     after mount (before paint) and clamped on ALL FOUR sides with
 *     COLLISION_PADDING (12px) from the viewport edges — no estimation-only
 *     left/right offsets that drift off-screen on edge controls (top bar,
 *     right-hand action bars, drawers, mobile/APK viewports).
 *   - Prefers ABOVE the anchor, flips below when there is no room, and
 *     never passes the bottom edge either.
 *   - Re-clamps on window resize and scroll while visible.
 *   - Width standard: `max-w-[min(280px,calc(100vw-24px))]` with
 *     `whitespace-normal break-words` — short labels render as a single
 *     line exactly as before; long copy wraps inside the safe box instead
 *     of forcing an awkward single line off-screen.
 *   - Z-tier: Z_CLASS.tooltip — above the document-preview overlay (the
 *     top of the modal ladder) so tooltips inside modals stay visible,
 *     below system chrome (toasts/banners).
 *   - Appears ONLY on mouse hover (not focus/touch) so it never gets stuck
 *     visible on mobile/touch devices.
 */

/** Viewport-safe margin on every side (collision padding). */
const COLLISION_PADDING = 12;
/** Gap between anchor and tooltip box. */
const ANCHOR_GAP = 8;
/** Tooltip copy stays this narrow at most, and never within 12px of edges. */
const MAX_WIDTH_CLASS = 'max-w-[min(280px,calc(100vw-24px))]';

const Tooltip: React.FC<TooltipProps> = ({ text, children, className, checkForTruncation = false, allowWrap = false }) => {
  const [isVisible, setIsVisible] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const portalRef = useRef<HTMLDivElement>(null);
  // `left` is the tooltip's LEFT EDGE (no translateX transform — the box is
  // placed exactly where the measurement says it fits).
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const [isTruncated, setIsTruncated] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
      if (checkForTruncation && contentRef.current) {
          const el = contentRef.current.firstChild as HTMLElement;
          if (el && el.scrollWidth > el.clientWidth) {
              setIsTruncated(true);
          } else {
              setIsTruncated(false);
          }
      }
  }, [children, checkForTruncation]);

  /** Place + clamp against the REAL rendered box and the live anchor rect.
   *  `box` may be null on the pre-mount pass (estimate-based fallback). */
  const place = useCallback(() => {
      const anchor = anchorRef.current;
      const box = portalRef.current;
      if (!anchor) return;

      const rect = anchor.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      // Real dimensions once mounted; estimates before the first paint pass.
      const realWidth = box ? box.getBoundingClientRect().width : 0;
      const realHeight = box ? box.getBoundingClientRect().height : 0;
      const estWidth = Math.min(text.length * 7 + 16, 280);
      const estHeight = text.length * 7 + 16 > 280 ? 56 : 32;
      const width = realWidth || estWidth;
      const height = realHeight || estHeight;

      // Prefer ABOVE the anchor (spec §4 — appears directly above the
      // control); flip below when there isn't room above.
      let top = rect.top - height - ANCHOR_GAP;
      if (top < COLLISION_PADDING) {
          top = rect.bottom + ANCHOR_GAP;
      }
      // Never past the bottom edge (flipped-below case on short viewports).
      if (top + height > viewportHeight - COLLISION_PADDING) {
          top = Math.max(COLLISION_PADDING, viewportHeight - COLLISION_PADDING - height);
      }

      // Center on the anchor, then clamp into [padding, vw − padding − width]
      // so no tooltip ever crosses the left or right viewport edge.
      let left = rect.left + rect.width / 2 - width / 2;
      const maxLeft = viewportWidth - COLLISION_PADDING - width;
      if (maxLeft < COLLISION_PADDING) {
          // Box wider than viewport−2×padding (cannot happen with the
          // max-w standard, but kept as a hard guarantee): pin at padding.
          left = COLLISION_PADDING;
      } else {
          left = Math.min(Math.max(left, COLLISION_PADDING), maxLeft);
      }

      setCoords({ top, left });
  }, [text]);

  const handleMouseEnter = () => {
    if (checkForTruncation && !isTruncated) return;
    if (!text) return;
    place();
    setIsVisible(true);
  };

  // Post-mount measurement pass: runs BEFORE paint, so the user never sees
  // the estimate — the box lands measured-and-clamped in one frame.
  useLayoutEffect(() => {
      if (isVisible) place();
  }, [isVisible, place, text]);

  // While visible, keep the box clamped as the viewport moves/changes.
  useEffect(() => {
      if (!isVisible) return;
      const onMove = () => place();
      window.addEventListener('resize', onMove);
      window.addEventListener('scroll', onMove, true);
      return () => {
          window.removeEventListener('resize', onMove);
          window.removeEventListener('scroll', onMove, true);
      };
  }, [isVisible, place]);

  // SPEC §4.2: "appearing only on mouse hover" — NO onFocus/onBlur handlers.
  // Previously, onFocus/onBlur caused the tooltip to get stuck visible on
  // touch devices (tap → focus → tooltip shows, but no blur event fires
  // because there's no mouse leaving). Removing focus handlers ensures the
  // tooltip is purely mouse-driven and never gets stuck.
  // Keyboard users still get the text via the anchor element's own title
  // attribute or aria-label, set by the parent component.

  return (
    <>
      <div
        ref={anchorRef}
        className={`relative inline-block ${className || ''}`}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={() => setIsVisible(false)}
      >
        <div ref={contentRef}>{children}</div>
      </div>
      {isVisible && createPortal(
        <div
          ref={portalRef}
          className={`fixed ${Z_CLASS.tooltip} pointer-events-none px-2.5 py-1 text-xs font-medium text-white bg-slate-900 dark:bg-slate-900 border border-slate-700 dark:border-slate-700 rounded-md shadow-xl animate-fade-in ${MAX_WIDTH_CLASS} whitespace-normal break-words`}
          style={{
            top: coords.top,
            left: coords.left
          }}
        >
          {text}
        </div>,
        document.body
      )}
    </>
  );
};

export default Tooltip;

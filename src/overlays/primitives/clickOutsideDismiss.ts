/**
 * useClickOutsideDismiss — the reliable click-outside contract for drawers,
 * pullouts and popovers (overlay-interaction round 2026-12-26).
 *
 * The naive pattern this replaces — `document.addEventListener('mousedown',
 * () => if (!panel.contains(target)) close())` — misfires in four real
 * situations, all of which this primitive handles:
 *
 *   1. CLICKS INSIDE NEVER DISMISS. Containment is checked on the pointer
 *      DOWN target AND the pointer UP target, so a drag that starts inside
 *      the panel and ends outside (splitters, text selection, scrollbar
 *      drags, native drag-and-drop) can never dismiss.
 *   2. TEXT SELECTION AND DRAGGING NEVER DISMISS. If a selection is active
 *      at pointerdown, or the pointer moved between down and up beyond a
 *      drag threshold, dismissal is skipped — resizing and dragging the
 *      mouse across the page is not a click.
 *   3. PORTALED SUB-SURFACES COUNT AS INSIDE. The shared ui/Menu renders
 *      through a portal to document.body; a click on a menu item is a click
 *      inside the hosting panel. Any element inside a portal marked
 *      `data-overlay-portal` is treated as inside (ui/Menu carries the
 *      marker; other portal owners may opt in with the same attribute).
 *   4. PINNED PANELS NEVER DISMISS. `isPinned` is checked at pointer-up —
 *      the caller owns whatever pins the panel (state, a prop, a setting).
 *
 * Pointer events only (no mouse/touch duplication — pointerdown/up covers
 * both); listeners attach while open and are removed on close/unmount
 * (cleanup verified by the overlay reliability suite's stack-depth pin).
 * `onDismiss` identity changes never re-attach listeners: the latest
 * callback is carried in a ref, so re-renders cannot churn the listeners
 * (the same stabilisation the escape stack applies to onClose).
 */
import { useEffect, useRef, type RefObject } from 'react';

export interface ClickOutsideDismissOptions {
  /** Whether the overlay is currently open. */
  isOpen: boolean;
  /** Called when a genuine outside click is detected. */
  onDismiss: () => void;
  /** The panel element — containment root. */
  panelRef: RefObject<HTMLElement | null>;
  /** Enable the listeners. Default true. */
  enabled?: boolean;
  /** When true, outside clicks never dismiss (the caller owns closing). */
  isPinned?: () => boolean;
  /**
   * Extra selector treated as "inside" even though it sits outside the
   * panel element (portaled pickers, date popovers that do not carry the
   * shared `data-overlay-portal` marker, …).
   */
  ignoreSelector?: string;
}

/** Movement beyond this distance between pointerdown and pointerup is a
 *  drag/selection gesture, not a click. */
const DRAG_SLOP_PX = 6;

export function useClickOutsideDismiss({
  isOpen,
  onDismiss,
  panelRef,
  enabled = true,
  isPinned,
  ignoreSelector,
}: ClickOutsideDismissOptions): void {
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  const isPinnedRef = useRef(isPinned);
  useEffect(() => {
    isPinnedRef.current = isPinned;
  }, [isPinned]);

  const ignoreRef = useRef(ignoreSelector);
  useEffect(() => {
    ignoreRef.current = ignoreSelector;
  }, [ignoreSelector]);

  useEffect(() => {
    if (!isOpen || !enabled) return;

    // Pointer-down state for the gesture in flight.
    let down: { x: number; y: number; outside: boolean } | null = null;

    const isInside = (target: EventTarget | null): boolean => {
      if (!(target instanceof Element)) return false;
      // Portaled sub-surfaces count as inside (ui/Menu panels, pickers).
      if (target.closest('[data-overlay-portal]')) return true;
      const ignore = ignoreRef.current;
      if (ignore && target.closest(ignore)) return true;
      const panel = panelRef.current;
      return !!panel && panel.contains(target);
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      const outside = !isInside(target);
      // An active text selection at pointer-down means the user is mid
      // drag-select (or re-selecting) — never a dismissal gesture.
      let selecting = false;
      try {
        const sel = document.getSelection?.();
        selecting = !!sel && !sel.isCollapsed && !!target && sel.containsNode(target as Node, true);
      } catch { /* engines without Selection.containsNode */ }
      down = { x: e.clientX, y: e.clientY, outside: outside && !selecting };
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!down || !down.outside) {
        down = null;
        return;
      }
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > DRAG_SLOP_PX;
      const upOutside = !isInside(e.target);
      const wasDown = down;
      down = null;
      if (wasDown.outside && upOutside && !moved && !isPinnedRef.current?.()) {
        onDismissRef.current();
      }
    };

    // Capture phase: the panel's own stopPropagation() on synthetic clicks
    // must not hide outside pointer events from this listener.
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerup', onPointerUp, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointerup', onPointerUp, true);
      down = null;
    };
  }, [isOpen, enabled, panelRef]);
}

export default useClickOutsideDismiss;

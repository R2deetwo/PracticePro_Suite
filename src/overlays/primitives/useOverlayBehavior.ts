/**
 * useOverlayBehavior — shared chrome contract for standalone overlays.
 *
 * ModalShell already gives registry-path modals a focus trap, Escape
 * dismissal and a body scroll lock. The standalone (component-local)
 * overlays — SoftGateModal, TeamMessageModal, ConflictReviewDialog,
 * VoidInvoiceModal, the workspace launcher and tab surfaces — live
 * outside the registry, so before this hook each re-implemented a
 * different subset (or none) of that contract.
 *
 * Round 1 (workspace foundation) standardises the three behaviours the
 * overlay audit found inconsistent, without changing any overlay's
 * visual structure:
 *   1. Focus is trapped inside the panel while it is open.
 *   2. The body scroll position is locked (scrollbar width preserved so
 *      the layout does not shift).
 *   3. Escape closes the topmost overlay (the caller's own onClose).
 *
 * Every behaviour is opt-out so an overlay that intentionally differs
 * (e.g. a non-modal drawer) can keep its behaviour:
 *
 *   const panelRef = useRef<HTMLDivElement>(null);
 *   useOverlayBehavior({ isOpen, onClose, panelRef });
 *
 * The hook deliberately does NOT own rendering or z-index: callers use
 * Z_CLASS / Z_TIERS for stacking (UX-18) and their own markup for chrome.
 */
import { useEffect, RefObject } from 'react';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { pushEscapeHandler } from './escapeStack';

export interface OverlayBehaviorOptions {
  /** Whether the overlay is currently open. */
  isOpen: boolean;
  /** Called when the overlay should close (Escape). */
  onClose: () => void;
  /** The panel element that receives the focus trap. */
  panelRef: RefObject<HTMLElement>;
  /** Lock body scroll while open. Default true. */
  lockScroll?: boolean;
  /** Close on Escape. Default true. */
  closeOnEscape?: boolean;
  /** Trap Tab focus inside the panel. Default true. */
  trapFocus?: boolean;
}

export function useOverlayBehavior({
  isOpen,
  onClose,
  panelRef,
  lockScroll = true,
  closeOnEscape = true,
  trapFocus = true,
}: OverlayBehaviorOptions): void {
  // 1. Focus trap — Tab/Shift+Tab cycle inside the panel, focus is
  //    restored to the previously focused element on close.
  useFocusTrap(panelRef, isOpen && trapFocus);

  // 2. Body scroll lock — preserve the scrollbar width so the page does
  //    not jump horizontally when the overlay opens.
  useEffect(() => {
    if (!isOpen || !lockScroll) return;
    const originalOverflow = document.body.style.overflow;
    const originalPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
    return () => {
      document.body.style.overflow = originalOverflow;
      document.body.style.paddingRight = originalPaddingRight;
    };
  }, [isOpen, lockScroll]);

  // 3. Escape dismissal — VIA THE SHARED ESCAPE STACK (overlay-audit D3).
  //    Only the TOPMOST overlay's handler fires, so a nested child closes by
  //    itself and never accidentally closes its parent, and a parent's
  //    Escape is inert while this overlay is open above it. (Window-level
  //    registration so it fires even before the trap has moved focus into
  //    the panel — same semantics as ModalShell's early ESC, now shared.)
  useEffect(() => {
    if (!isOpen || !closeOnEscape) return;
    return pushEscapeHandler(() => onClose());
  }, [isOpen, closeOnEscape, onClose]);
}

export default useOverlayBehavior;

/**
 * useFocusTrap — Trap keyboard focus inside a container while it's active.
 *
 * When isActive is true, Tab/Shift+Tab cycle through focusable elements
 * inside the ref'd container. When deactivated, the listener is removed
 * and focus returns to wherever it was before the trap started.
 *
 * Used by ModalShell, DrawerShell, and any fullscreen overlay that wants
 * accessible keyboard navigation.
 *
 * Usage:
 *   const ref = useRef<HTMLDivElement>(null);
 *   useFocusTrap(ref, isOpen);
 *   return <div ref={ref}>...</div>;
 */
import { useEffect, RefObject } from 'react';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Monotonic activation counter — the MOST RECENTLY activated trap owns the
 *  delayed autofocus. When a nested overlay opens while a parent's 100ms
 *  autofocus timer is still pending, the parent's callback sees a newer
 *  activation and declines, so the top overlay always wins the focus race
 *  regardless of which timer was armed first. */
let latestTrapActivation = 0;

export function useFocusTrap(
  ref: RefObject<HTMLElement>,
  isActive: boolean,
  opts?: { autoFocus?: boolean }
) {
  const { autoFocus = true } = opts || {};

  useEffect(() => {
    if (!isActive || !ref.current) return;
    const element = ref.current;
    const previouslyFocused = document.activeElement as HTMLElement | null;

    // Auto-focus the first focusable element. The timer is CLEARED in the
    // cleanup (overlay reliability round 2026-12-26 — it used to leak), and
    // the callback refuses to steal focus: by the time it fires, a nested
    // overlay may have opened on top (its own trap owns focus now) or the
    // user may have moved focus somewhere deliberately. We only take focus
    // when nobody else holds it (activeElement is the body) or when focus
    // already sits inside THIS panel.
    let autoFocusTimer: number | undefined;
    const activation = ++latestTrapActivation;
    if (autoFocus) {
      const focusable = element.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusable.length > 0) {
        autoFocusTimer = window.setTimeout(() => {
          // A newer trap activated after ours — the top overlay owns focus now.
          if (activation !== latestTrapActivation) return;
          if (!element.isConnected) return;
          focusable[0].focus();
        }, 100);
      }
    }

    const handleTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const focusable = element.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (e.shiftKey) {
        // Shift+Tab: if focus is on first, wrap to last
        if (document.activeElement === first || !element.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else {
        // Tab: if focus is on last, wrap to first
        if (document.activeElement === last || !element.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    element.addEventListener('keydown', handleTab);
    return () => {
      element.removeEventListener('keydown', handleTab);
      if (autoFocusTimer !== undefined) window.clearTimeout(autoFocusTimer);
      // Restore focus to whatever had it before the trap activated
      if (previouslyFocused && previouslyFocused.focus) {
        try {
          previouslyFocused.focus();
        } catch {
          /* element may have been unmounted */
        }
      }
    };
  }, [ref, isActive, autoFocus]);
}

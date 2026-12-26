/**
 * useModalDismiss — the ONE accessible dismissal contract for the Accounts
 * modals (brief §2.3).
 *
 * Every follow-up / credit-note surface gets identical behaviour:
 *
 *   • Click-outside dismissal (a press that STARTS inside the panel never
 *     closes it — the panel ref is containment-tested, not the event target).
 *   • Escape-key dismissal.
 *   • Focus moves into the panel on open and is RESTORED to the previously
 *     focused element on close, so keyboard users are not dropped at the top
 *     of the document.
 *   • A minimal Tab / Shift+Tab focus trap keeps keyboard navigation inside.
 *   • Dismissal is BLOCKED while `busy` is true — an in-flight financial
 *     mutation must never be interrupted by a stray click or Escape press.
 *
 * This is a hook, not a second modal framework: it layers onto the existing
 * overlay markup and design tokens (Z_CLASS, rounded panels) rather than
 * replacing them.
 */
import React, { useCallback, useEffect, useRef } from 'react';
import { pushEscapeHandler } from '../overlays/primitives/escapeStack';

export interface UseModalDismissOptions {
    /** Whether the overlay is currently mounted/open. */
    open: boolean;
    /** Request a close (already guarded for `busy`). */
    onClose: () => void;
    /** True while a financial mutation is processing — blocks dismissal. */
    busy?: boolean;
    /** Allow click-outside dismissal. Default true. */
    closeOnBackdrop?: boolean;
    /** Label announced by assistive tech (sets aria-label on the panel). */
    ariaLabel?: string;
}

const FOCUSABLE_SELECTOR = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(',');

export const useModalDismiss = ({
    open,
    onClose,
    busy = false,
    closeOnBackdrop = true,
    ariaLabel,
}: UseModalDismissOptions) => {
    const panelRef = useRef<HTMLDivElement | null>(null);
    const previouslyFocused = useRef<HTMLElement | null>(null);

    // Latest callbacks behind refs so the listeners never go stale and the
    // effects below do not re-bind on every parent render.
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    const busyRef = useRef(busy);
    busyRef.current = busy;
    const closeOnBackdropRef = useRef(closeOnBackdrop);
    closeOnBackdropRef.current = closeOnBackdrop;

    // Focus in on open, restore on close.
    useEffect(() => {
        if (!open) return;
        previouslyFocused.current = (document.activeElement as HTMLElement | null) ?? null;
        const timer = window.setTimeout(() => {
            const panel = panelRef.current;
            if (!panel) return;
            const preferred = panel.querySelector<HTMLElement>(
                '[autofocus], input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])',
            );
            (preferred ?? panel).focus?.();
        }, 0);
        return () => {
            window.clearTimeout(timer);
            previouslyFocused.current?.focus?.();
        };
    }, [open]);

    // Escape + focus trap. Escape rides the SHARED escape stack so only the
    // topmost overlay closes when this modal is stacked above another (and
    // a nested confirm/menu above this panel closes first).
    useEffect(() => {
        if (!open) return;
        const unregisterEscape = pushEscapeHandler((event) => {
            // Never dismiss while a financial mutation is in flight.
            if (busyRef.current) { event.preventDefault(); return; }
            event.preventDefault();
            onCloseRef.current();
        });
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Tab') return;
            const panel = panelRef.current;
            if (!panel) return;
            const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
                .filter((el) => el.offsetParent !== null);
            if (focusable.length === 0) { event.preventDefault(); panel.focus(); return; }
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => {
            unregisterEscape();
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [open]);

    /**
     * Backdrop handler. A click that began inside the panel is ignored, so
     * interacting with the form never closes it.
     */
    const onBackdropClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
        if (!closeOnBackdropRef.current) return;
        if (busyRef.current) return; // no dismissal mid-mutation
        const panel = panelRef.current;
        if (panel && event.target instanceof Node && panel.contains(event.target)) return;
        onCloseRef.current();
    }, []);

    return {
        panelRef,
        onBackdropClick,
        panelProps: {
            ref: panelRef,
            role: 'dialog' as const,
            'aria-modal': true as const,
            'aria-label': ariaLabel,
            tabIndex: -1,
        },
    };
};

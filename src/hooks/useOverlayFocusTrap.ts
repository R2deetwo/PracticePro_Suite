import { useEffect, useRef } from 'react';

/**
 * useOverlayFocusTrap — AUDIT REMEDIATION P2-12 (2026-12-18): the public overlays
 * (the three product mobile menus, the contact-sales drawer, the
 * legal-directories drawer and the hub system-preview modal) all closed on
 * Escape but none TRAPPED focus, so keyboard users could tab straight into
 * the page behind the sheet. One shared behaviour, wired everywhere:
 *
 *   - while `active`, Tab / Shift+Tab cycle inside the container;
 *   - focus moves to the container's first focusable element on open
 *     (the container itself when it has none — give it tabIndex={-1});
 *   - focus returns to the element that opened the overlay on close;
 *   - the page's inner scroll container ([data-public-page] — the sites
 *     scroll there, not on <body>) is locked while the overlay is open.
 *
 * Pure client behaviour: no focus management is imposed on pointer users,
 * and reduced-motion / screen-reader semantics are unchanged.
 */
export function useOverlayFocusTrap(
    ref: React.RefObject<HTMLElement | null>,
    active: boolean,
): void {
    const returnFocusRef = useRef<HTMLElement | null>(null);

    useEffect(() => {
        if (!active) return;
        returnFocusRef.current = document.activeElement as HTMLElement | null;

        const focusables = (): HTMLElement[] => {
            const container = ref.current;
            if (!container) return [];
            return Array.from(
                container.querySelectorAll<HTMLElement>(
                    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
                ),
            ).filter((el) => el.getClientRects().length > 0);
        };

        const container = ref.current;
        if (container) {
            const first = focusables()[0] || container;
            first.focus();
        }

        // Background scroll lock — the public pages scroll INSIDE
        // [data-public-page], so hiding body overflow is a no-op there.
        const scroller = document.querySelector<HTMLElement>('[data-public-page]');
        const prevOverflow = scroller?.style.overflow ?? '';
        if (scroller) scroller.style.overflow = 'hidden';

        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Tab' || !ref.current) return;
            const els = focusables();
            if (els.length === 0) return;
            const firstEl = els[0];
            const lastEl = els[els.length - 1];
            const current = document.activeElement as HTMLElement | null;
            const inside = current ? ref.current!.contains(current) : false;
            if (e.shiftKey) {
                if (current === firstEl || !inside) {
                    e.preventDefault();
                    lastEl.focus();
                }
            } else if (current === lastEl || !inside) {
                e.preventDefault();
                firstEl.focus();
            }
        };
        document.addEventListener('keydown', onKey, true);

        return () => {
            document.removeEventListener('keydown', onKey, true);
            if (scroller) scroller.style.overflow = prevOverflow;
            const to = returnFocusRef.current;
            if (to && document.contains(to)) to.focus();
        };
    }, [active, ref]);
}

import * as React from 'react';
import { useUI } from '../contexts/UIContext';
import { View } from '../types';

/**
 * Deep-link highlight engine (ATRIUM §2).
 *
 * CONTRACT: when a highlight target is set for this view, find the row with
 * the matching `[data-item-id]`, scroll the correct nested scroll container
 * so the row is in view, pulse it visibly, then remove the highlight and
 * clean up every timer. Hard requirements from the brief:
 *
 *   1. WORKS ON ASYNC LISTS — the row may not exist yet (getFirmData still
 *      in flight). The old hook gave up after ONE 50 ms retry and silently
 *      cleared the target. Now it polls on a bounded interval until the row
 *      renders or a deadline expires.
 *   2. FINDS THE VISIBLE ROW — desktop table and mobile card can BOTH carry
 *      the same data-item-id with one hidden by CSS. querySelector returns
 *      document order (the hidden one first on mobile), scrollIntoView
 *      no-ops on a display:none element and the pulse never fires. Now
 *      candidates are filtered to actually-laid-out elements.
 *   3. REDUCED MOTION — `scrollIntoView({ behavior: 'smooth' })` is a JS
 *      option the CSS `prefers-reduced-motion` override does NOT govern.
 *      The scroll behaviour and the pulse both honour the media query
 *      (same pattern as utils/helpScroll.ts).
 *   4. CLEANUP — every timer (poll, settle, pulse, z-index) is cleared on
 *      unmount and when the target changes; no leaked observers.
 */

const isElementInViewport = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    return (
        rect.top >= 0 &&
        rect.left >= 0 &&
        rect.bottom <= (window.innerHeight || document.documentElement.clientHeight) &&
        rect.right <= (window.innerWidth || document.documentElement.clientWidth)
    );
};

/** True when the element is actually laid out (not display:none / hidden). */
const isElementLaidOut = (el: Element): boolean => {
    if (!(el instanceof HTMLElement)) return false;
    // offsetParent is null for display:none subtrees (and fixed elements,
    // which never occur for list rows). getClientRects is the belt to that
    // suspenders: a hidden row reports zero rects.
    if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
    return el.getClientRects().length > 0;
};

const prefersReducedMotion = (): boolean => {
    try {
        return !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
        return false;
    }
};

const FIND_INTERVAL_MS = 120;
const FIND_DEADLINE_MS = 5000;
const PULSE_MS = 5000;

export const useHighlight = (
    containerRef: React.RefObject<HTMLElement>,
    view: View,
    type: 'bg' | 'ring' = 'bg'
) => {
    const { highlightTarget, setHighlightTarget } = useUI();
    const animationTimeoutRef = React.useRef<number | null>(null);
    const zIndexTimeoutRef = React.useRef<number | null>(null);
    const pollIntervalRef = React.useRef<number | null>(null);
    const observerRef = React.useRef<IntersectionObserver | null>(null);

    React.useEffect(() => {
        // Cleanup any previous run when the target changes or the effect re-runs.
        if (animationTimeoutRef.current) clearTimeout(animationTimeoutRef.current);
        if (zIndexTimeoutRef.current) clearTimeout(zIndexTimeoutRef.current);
        if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
        observerRef.current?.disconnect();
        observerRef.current = null;

        const clearAllTimers = () => {
            if (animationTimeoutRef.current) clearTimeout(animationTimeoutRef.current);
            if (zIndexTimeoutRef.current) clearTimeout(zIndexTimeoutRef.current);
            if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
            observerRef.current?.disconnect();
            observerRef.current = null;
            animationTimeoutRef.current = null;
            zIndexTimeoutRef.current = null;
            pollIntervalRef.current = null;
        };

        if (highlightTarget && highlightTarget.view === view && highlightTarget.filter?.id && containerRef.current) {
            const targetId = highlightTarget.filter.id;
            const highlightColor = highlightTarget.color || 'blue';
            const reduced = prefersReducedMotion();

            const isShimmer = highlightColor === 'shimmer';
            const pulseClass = isShimmer ? 'animate-shimmer' : (type === 'bg' ? `animate-pulse-bg-${highlightColor}` : `animate-pulse-ring-${highlightColor}`);

            const runHighlight = (element: HTMLElement) => {
                // 1. Scroll the correct container so the row is in view.
                //    scrollIntoView walks ALL ancestor scroll containers —
                //    the BillingView root scroller and any inner wrapper —
                //    so the row is centred even in deep layouts.
                element.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center', inline: 'nearest' });

                // 2. Pulse when the row has actually arrived (the smooth
                //    scroll takes frames). Under reduced motion the pulse
                //    class still toggles — the app-wide CSS override makes
                //    it a static highlight for the same duration, which is
                //    exactly what non-animated feedback should be.
                const observer = new IntersectionObserver(
                    (entries) => {
                        if (entries[0].isIntersecting) {
                            if (type === 'ring') {
                                element.style.zIndex = '10';
                                element.style.position = 'relative';
                            }

                            element.classList.add(pulseClass);

                            animationTimeoutRef.current = window.setTimeout(() => {
                                element.classList.remove(pulseClass);
                                setHighlightTarget(null);
                            }, PULSE_MS);

                            if (type === 'ring') {
                                zIndexTimeoutRef.current = window.setTimeout(() => {
                                    element.style.zIndex = '';
                                    element.style.position = '';
                                }, PULSE_MS + 100);
                            }

                            observer.disconnect();
                            observerRef.current = null;
                        }
                    },
                    { threshold: 0.1 }
                );
                observer.observe(element);
                observerRef.current = observer;
            };

            const startedAt = Date.now();
            const findAndHighlight = () => {
                // The hook may have been re-targeted or unmounted mid-poll.
                if (pollIntervalRef.current === null) return;
                const container = containerRef.current;
                if (!container) return;
                // Only VISIBLE candidates — a display:none desktop-table row
                // must never win over the rendered mobile card.
                const candidates = Array.from(
                    container.querySelectorAll<HTMLElement>(`[data-item-id="${targetId}"]`),
                );
                const element = candidates.find(isElementLaidOut);
                if (element) {
                    clearAllTimers();
                    runHighlight(element);
                } else if (Date.now() - startedAt > FIND_DEADLINE_MS) {
                    // Bounded give-up: the record may be filtered out of this
                    // list (scope toggle, voided row). Never leave the target
                    // stuck — clear it so a later navigation can re-trigger.
                    clearAllTimers();
                    setHighlightTarget(null);
                }
            };

            pollIntervalRef.current = window.setInterval(findAndHighlight, FIND_INTERVAL_MS);
        }

        // Cleanup on unmount
        return () => {
            if (animationTimeoutRef.current) clearTimeout(animationTimeoutRef.current);
            if (zIndexTimeoutRef.current) clearTimeout(zIndexTimeoutRef.current);
            if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
            observerRef.current?.disconnect();
            observerRef.current = null;
            animationTimeoutRef.current = null;
            zIndexTimeoutRef.current = null;
            pollIntervalRef.current = null;
        };
    }, [highlightTarget, setHighlightTarget, view, containerRef, type]);
};

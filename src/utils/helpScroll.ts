/**
 * helpScroll.ts — the Help Center sticky-aware scroll coordinator.
 *
 * WHY (owner report 2026-12-23): opening an accordion below an already-open
 * one collapsed the section above at the same moment; the old two-stage
 * scroll (immediate pass + fixed 380ms retry) measured mid-animation, issued
 * two competing smooth scrolls and could still park the clicked heading
 * under the sticky Help Center header.
 *
 * This coordinator is the ONE scroll path for every Help Center navigation
 * action (accordion headers, quick-access cards, category navigation, search
 * results, deep links). It:
 *   1. waits for the accordion height transitions to settle — each
 *      `transitionend` inside the scroll container resets a short settle
 *      window, a fallback timer covers the case where no event fires, and a
 *      hard cap bounds the total wait;
 *   2. measures ONCE on the settled layout via requestAnimationFrame, using
 *      the LIVE sticky-header height (+ breathing room) — never a fixed
 *      offset — so responsive header changes are always accounted for;
 *   3. issues at most ONE scroll, and only when the heading is not already
 *      properly visible in the sticky-aware band;
 *   4. uses the actual Help Center scroll container (never the window);
 *   5. honours prefers-reduced-motion (instant instead of smooth).
 *
 * Pure DOM math + timing — no React, no imports — so unit tests drive it
 * with element-like doubles and the Playwright browser spec runs the real
 * module against real Chromium layout.
 */

/** Breathing room between the sticky header and an anchored heading. */
export const HELP_STICKY_BREATHING_ROOM_PX = 14;
/** Quiet window after the last transitionend before the final measurement. */
export const HELP_SETTLE_DEBOUNCE_MS = 90;
/** Fallback: the accordion transition is 300ms — measure even with no event. */
export const HELP_SETTLE_FALLBACK_MS = 380;
/** Hard cap: other transitions (hover colour etc.) must not postpone forever. */
export const HELP_SETTLE_CAP_MS = 650;
/** A heading resting this far below the sticky band is already visible — no scroll. */
export const HELP_VISIBLE_SLACK_PX = 48;

export interface HelpScrollEnv {
    /** The actual Help Center scroll container (h-full overflow-y-auto). */
    container: HTMLElement;
    /** The sticky Help Center header — measured live at scroll time. */
    header: HTMLElement | null;
    /** DOM id of the target accordion section anchor. */
    sectionId: string;
    /** Reduced-motion probe (defaults to matchMedia). */
    prefersReducedMotion?: () => boolean;
}

/** Sticky header height + breathing room; 0 when no header is present. */
export function measureStickyOffset(header: HTMLElement | null): number {
    if (!header || typeof header.offsetHeight !== 'number' || !isFinite(header.offsetHeight)) return 0;
    return header.offsetHeight + HELP_STICKY_BREATHING_ROOM_PX;
}

/**
 * Container scrollTop that would rest the section heading just below the
 * sticky header. Negative results clamp to 0 (nothing above the fold to skip).
 */
export function computeAnchorTop(
    container: HTMLElement,
    sectionEl: HTMLElement,
    stickyOffset: number,
): number {
    const rel = sectionEl.getBoundingClientRect().top - container.getBoundingClientRect().top;
    return Math.max(0, container.scrollTop + rel - stickyOffset);
}

/** True when the heading already sits in the sticky-aware visibility band. */
export function isProperlyVisible(topInViewport: number, stickyOffset: number): boolean {
    return topInViewport >= stickyOffset - 4 && topInViewport <= stickyOffset + HELP_VISIBLE_SLACK_PX;
}

/**
 * The one coordinated scroll. Returns a cancel function (HelpView calls it on
 * unmount / re-invocation so a rapid second click never produces two races).
 */
export function scrollToHelpSection(env: HelpScrollEnv): () => void {
    const { container, header, sectionId } = env;
    const prefersReducedMotion =
        env.prefersReducedMotion ??
        (() =>
            typeof window !== 'undefined' &&
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    let cancelled = false;
    let settled = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let capTimer: ReturnType<typeof setTimeout> | null = null;

    const clearTimers = () => {
        if (debounceTimer) clearTimeout(debounceTimer);
        if (fallbackTimer) clearTimeout(fallbackTimer);
        if (capTimer) clearTimeout(capTimer);
        debounceTimer = fallbackTimer = capTimer = null;
    };

    const finish = () => {
        if (cancelled || settled) return;
        settled = true;
        clearTimers();
        container.removeEventListener('transitionend', onTransition);
        const run = () => {
            if (cancelled) return;
            const el = document.getElementById(sectionId);
            if (!el) return;
            const stickyOffset = measureStickyOffset(header);
            const topNow = el.getBoundingClientRect().top - container.getBoundingClientRect().top;
            // One controlled adjustment, only when necessary.
            if (isProperlyVisible(topNow, stickyOffset)) return;
            const target = computeAnchorTop(container, el, stickyOffset);
            container.scrollTo({
                top: target,
                behavior: prefersReducedMotion() ? 'auto' : 'smooth',
            });
        };
        // Settled layout first, then measure — one rAF, one measurement.
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
        else run();
    };

    const onTransition = () => {
        if (cancelled || settled) return;
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(finish, HELP_SETTLE_DEBOUNCE_MS);
    };

    container.addEventListener('transitionend', onTransition);
    fallbackTimer = setTimeout(finish, HELP_SETTLE_FALLBACK_MS);
    capTimer = setTimeout(finish, HELP_SETTLE_CAP_MS);

    return () => {
        cancelled = true;
        clearTimers();
        container.removeEventListener('transitionend', onTransition);
    };
}

/**
 * Write the sticky-aware anchor offset onto the Help scroll container as a
 * CSS custom property (scroll-margin-top var — consumed by the accordion
 * anchors). Returns the offset applied, so callers/tests can pin it.
 */
export function applyStickyAnchorVar(container: HTMLElement, header: HTMLElement | null): number {
    const offset = measureStickyOffset(header);
    container.style.setProperty('--help-sticky-top', `${offset}px`);
    return offset;
}

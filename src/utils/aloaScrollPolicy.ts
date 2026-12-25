/**
 * aloaScrollPolicy.ts — the ONE authoritative scroll-follow policy for the
 * ARIA/ALOA copilot conversation (AloaChat owns the scroll container; the
 * shared MessageThread runs in embedded mode and deliberately owns nothing
 * scroll-related).
 *
 * THE RULE (2026-12-23 owner spec): "stay pinned when the user is already
 * following the conversation; preserve their reading position when they
 * deliberately scroll up." "Always scroll to the bottom" is NOT the rule.
 *
 * This module is PURE so the policy is unit-testable without a DOM
 * (vitest environment is node). The component (AloaChat) owns:
 *   - a ref to the actual scroll container (<main>, `overflow-y-auto`),
 *   - a content-wrapper ref observed by a ResizeObserver (content height
 *     changes when markdown, citations, tool output, error cards, draft
 *     previews or expandable panels finish rendering — not just when a
 *     message is appended),
 *   - a bottom sentinel after the last message,
 *   - rAF-coalesced scroll + resize handling, and
 *   - full observer/listener cleanup on unmount.
 */

/** Distance (px) at-or-below which the user counts as "following the latest
 *  message". Small tolerance for fractional pixels is added by the caller. */
export const BOTTOM_FOLLOW_THRESHOLD_PX = 80;

/** Distance (px) beyond which a floating chevron has a meaningful
 *  destination (matches the existing 200px affordance behaviour). */
export const FLOATING_BUTTON_THRESHOLD_PX = 200;

export interface ScrollViewportSnapshot {
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
}

/** scrollHeight − scrollTop − clientHeight (the bottom-distance contract). */
export function distanceFromBottom(s: ScrollViewportSnapshot): number {
    return s.scrollHeight - s.scrollTop - s.clientHeight;
}

/**
 * Is the user at/near the bottom? A distance of ~80px or less counts as
 * "following". A 1px epsilon absorbs fractional-pixel rounding (zoomed
 * browsers report fractional scrollHeights).
 */
export function isFollowingLatest(s: ScrollViewportSnapshot, tolerance: number = BOTTOM_FOLLOW_THRESHOLD_PX): boolean {
    return distanceFromBottom(s) <= tolerance + 1e-6;
}

/** Should the "jump to latest" (down chevron) be visible? */
export function shouldShowJumpToLatest(s: ScrollViewportSnapshot, tolerance: number = BOTTOM_FOLLOW_THRESHOLD_PX): boolean {
    return !isFollowingLatest(s, tolerance);
}

/** Should the "jump to start" (up chevron) be visible? Hidden at the top —
 *  no meaningful destination. */
export function shouldShowJumpToStart(s: ScrollViewportSnapshot): boolean {
    return s.scrollTop > FLOATING_BUTTON_THRESHOLD_PX;
}

/**
 * Content grew while the viewport wasn't re-pinned. When the user IS
 * following, the correct post-resize scrollTop is the new bottom (browsers
 * clamp — `el.scrollTop = el.scrollHeight` lands exactly on the bottom).
 */
export function pinnedScrollTop(s: ScrollViewportSnapshot): number {
    return s.scrollHeight;
}

/**
 * PREPEND anchor restore — "Load earlier messages" inserts rows ABOVE the
 * viewport. Without compensation the reading position drifts by exactly the
 * inserted height. Returns the scrollTop that keeps the previously-visible
 * content under the user's eyes.
 */
export function anchorAfterPrepend(
    before: { scrollTop: number; scrollHeight: number },
    after: { scrollHeight: number },
): number {
    const inserted = after.scrollHeight - before.scrollHeight;
    return Math.max(0, before.scrollTop + Math.max(0, inserted));
}

/**
 * NOT following + content changed below the fold (a card expanded, an
 * attachment preview loaded): the correct behaviour is to leave scrollTop
 * untouched — the text the user is reading stays exactly where it is, and
 * the growth pushes later content down. (The component implements this by
 * simply not scrolling; the function documents the contract and is used in
 * tests to pin the decision table.)
 */
export function preserveReadingPosition(s: ScrollViewportSnapshot): number {
    return s.scrollTop;
}

/** How to scroll: streaming/content growth uses IMMEDIATE positioning (a
 *  smooth animation per streamed token piles up animations and jitters);
 *  deliberate navigation (chevrons, jump-to-latest) uses smooth. */
export type ScrollMode = 'immediate' | 'smooth';

export function scrollModeFor(following: boolean, deliberate: boolean): ScrollMode {
    if (deliberate) return 'smooth';
    return following ? 'immediate' : 'immediate';
}

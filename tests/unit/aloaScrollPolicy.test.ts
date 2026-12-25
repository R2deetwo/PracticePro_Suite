/**
 * aloaScrollPolicy — the authoritative scroll-follow policy for the
 * ARIA/ALOA copilot conversation (2026-12-23 master repair).
 *
 * THE RULE: stay pinned when the user is already following the conversation;
 * preserve their reading position when they deliberately scroll up.
 * "Always scroll to the bottom" is NOT the rule.
 *
 * The policy module is pure (no DOM) so the decision table is pinned here.
 * The component contract is asserted against the AloaChat source: ONE scroll
 * owner (<main>), container-level scrolling, ResizeObserver on the content
 * wrapper + container, rAF coalescing, and full observer/listener cleanup.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    BOTTOM_FOLLOW_THRESHOLD_PX,
    distanceFromBottom,
    isFollowingLatest,
    shouldShowJumpToLatest,
    shouldShowJumpToStart,
    pinnedScrollTop,
    anchorAfterPrepend,
    preserveReadingPosition,
    scrollModeFor,
} from '../../src/utils/aloaScrollPolicy';

const repoRoot = join(__dirname, '..', '..');
const chatSrc = readFileSync(join(repoRoot, 'src', 'components', 'aloa', 'AloaChat.tsx'), 'utf-8');

const snap = (scrollTop: number, scrollHeight: number, clientHeight: number) => ({ scrollTop, scrollHeight, clientHeight });

describe('aloaScrollPolicy — bottom detection', () => {
    it('computes the bottom-distance contract (scrollHeight − scrollTop − clientHeight)', () => {
        expect(distanceFromBottom(snap(0, 2000, 500))).toBe(1500);
        expect(distanceFromBottom(snap(1500, 2000, 500))).toBe(0);
        expect(distanceFromBottom(snap(1497.5, 2000, 500))).toBeCloseTo(2.5);
    });

    it('treats ≤80px from the bottom as following', () => {
        expect(BOTTOM_FOLLOW_THRESHOLD_PX).toBe(80);
        expect(isFollowingLatest(snap(1500, 2000, 500))).toBe(true);      // exactly at bottom
        expect(isFollowingLatest(snap(1440, 2000, 500))).toBe(true);      // 60px away
        expect(isFollowingLatest(snap(1420.0000001, 2000, 500))).toBe(true); // 79.9999999px away
        expect(isFollowingLatest(snap(1419.99, 2000, 500))).toBe(false);  // 80.01px away — just past
        expect(isFollowingLatest(snap(1400, 2000, 500))).toBe(false);     // 100px away
    });

    it('absorbs fractional-pixel rounding at the threshold', () => {
        // Zoomed browsers report fractional scrollHeights: 80.0000001px of
        // distance must still read as "following".
        expect(isFollowingLatest(snap(1419.9999999, 2000, 500))).toBe(true);
    });

    it('down chevron appears only when NOT following', () => {
        expect(shouldShowJumpToLatest(snap(1440, 2000, 500))).toBe(false);
        expect(shouldShowJumpToLatest(snap(1400, 2000, 500))).toBe(true);
    });

    it('up chevron hidden at the top (no meaningful destination)', () => {
        expect(shouldShowJumpToStart(snap(0, 20000, 500))).toBe(false);
        expect(shouldShowJumpToStart(snap(150, 20000, 500))).toBe(false);
        expect(shouldShowJumpToStart(snap(300, 20000, 500))).toBe(true);
    });
});

describe('aloaScrollPolicy — pinning and anchor math', () => {
    it('pinnedScrollTop targets the (clamped) bottom', () => {
        expect(pinnedScrollTop(snap(0, 2000, 500))).toBe(2000);
    });

    it('preserveReadingPosition leaves scrollTop untouched (contract)', () => {
        expect(preserveReadingPosition(snap(731, 20000, 500))).toBe(731);
    });

    it('prepend anchor restores the reading position after rows are inserted above', () => {
        const before = { scrollTop: 1200, scrollHeight: 8000 };
        expect(anchorAfterPrepend(before, { scrollHeight: 9500 })).toBe(2700);
        expect(anchorAfterPrepend(before, { scrollHeight: 8000 })).toBe(1200); // nothing inserted
    });

    it('a content SHRINK (not a prepend) leaves the reading position untouched', () => {
        expect(anchorAfterPrepend({ scrollTop: 5, scrollHeight: 100 }, { scrollHeight: 10 })).toBe(5);
    });

    it('prepend anchor never returns a negative scrollTop', () => {
        expect(anchorAfterPrepend({ scrollTop: 0, scrollHeight: 100 }, { scrollHeight: 300 })).toBe(200);
    });

    it('streaming/content growth scrolls IMMEDIATELY; deliberate navigation glides', () => {
        expect(scrollModeFor(true, false)).toBe('immediate');  // following + token growth
        expect(scrollModeFor(false, false)).toBe('immediate'); // not following → no scroll anyway
        expect(scrollModeFor(true, true)).toBe('smooth');      // chevron click
        expect(scrollModeFor(false, true)).toBe('smooth');
    });
});

describe('AloaChat source contract — ONE authoritative scroll controller', () => {
    it('never uses scrollIntoView for conversation scrolling (container scrollTo only)', () => {
        // scrollIntoView climbs the ancestor chain and scrolls the app shell
        // behind the drawer — the desync/jump defect.
        expect(chatSrc).not.toMatch(/scrollIntoView\(/);
        expect(chatSrc).toContain('el.scrollTo({');
        expect(chatSrc).toContain('chatScrollRef as any');
    });

    it('observes the content wrapper AND the container with a ResizeObserver, with full cleanup', () => {
        expect(chatSrc).toContain('new ResizeObserver(onGrowth)');
        expect(chatSrc).toContain('roContent.observe(wrap)');
        expect(chatSrc).toContain('roViewport.observe(el)');
        expect(chatSrc).toContain('roContent.disconnect()');
        expect(chatSrc).toContain('roViewport.disconnect()');
        expect(chatSrc).toContain("window.removeEventListener('resize', onWindowResize)");
    });

    it('coalesces scroll + resize work through requestAnimationFrame', () => {
        expect(chatSrc).toContain('scrollSyncRafRef');
        expect(chatSrc).toContain('resizeRafRef');
        expect(chatSrc).not.toMatch(/behavior: 'smooth' \}\);\s*\n\s*\}, \[displayMessages/);
    });

    it('imports the 80px policy instead of a magic local threshold', () => {
        expect(chatSrc).toContain("from '../../utils/aloaScrollPolicy'");
        expect(chatSrc).toContain('isFollowingLatest as isFollowingLatestSnapshot');
    });

    it('the follow-aware effect keys on the PRIMITIVE last message id (not the array identity)', () => {
        expect(chatSrc).toContain('const lastDisplayId = displayMessages.length > 0');
        expect(chatSrc).toContain('}, [lastDisplayId, pinToBottom]);');
        // The old forced effect must be gone.
        expect(chatSrc).not.toContain('}, [displayMessages, isLoading]);');
    });

    it('conversation switch resets following and lands on the latest position', () => {
        expect(chatSrc).toContain('prevConvRef.current === activeConversationId');
        expect(chatSrc).toContain('isFollowingLatestRef.current = true');
        expect(chatSrc).toContain("pinToBottom('immediate')");
    });

    it('"Load earlier messages" restores the reading anchor (prepend compensation)', () => {
        expect(chatSrc).toContain('handleLoadEarlier');
        expect(chatSrc).toContain('anchorAfterPrepend(before');
    });

    it('down chevron re-enables following; up chevron enters reading mode', () => {
        expect(chatSrc).toContain('aria-label="Jump to the latest message"');
        expect(chatSrc).toContain('aria-label="Scroll to the beginning of the conversation"');
        expect(chatSrc).toContain("pinToBottom('smooth')");
        expect(chatSrc).toContain('isFollowingLatestRef.current = false');
    });

    it('the shared MessageThread stays EMBEDDED (no competing scroll controller)', () => {
        expect(chatSrc).toContain('<MessageThread');
        expect(chatSrc).toMatch(/<MessageThread\s*\n\s*embedded/);
        const threadSrc = readFileSync(join(repoRoot, 'src', 'components', 'messaging', 'MessageThread.tsx'), 'utf-8');
        expect(threadSrc).toContain('embedded = false,');
        expect(threadSrc).toContain('if (embedded) {');
    });
});

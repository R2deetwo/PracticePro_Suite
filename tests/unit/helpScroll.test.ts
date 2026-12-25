/**
 * helpScroll.test.ts — the Help Center sticky-aware scroll coordinator.
 *
 * Behaviour coverage for the 2026-12-23 scroll-stability round (owner
 * report: opening an accordion below an open one measured mid-animation,
 * issued two competing smooth scrolls and parked the heading under the
 * sticky header). The coordinator is pure DOM math + timing, so these tests
 * drive it with element-like doubles, fake timers and an immediate rAF —
 * the REAL browser layout behaviour is covered separately by
 * tests/e2e/help-center-visual.spec.ts (Playwright, real Chromium).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    HELP_STICKY_BREATHING_ROOM_PX,
    HELP_SETTLE_DEBOUNCE_MS,
    HELP_SETTLE_FALLBACK_MS,
    HELP_SETTLE_CAP_MS,
    HELP_VISIBLE_SLACK_PX,
    measureStickyOffset,
    computeAnchorTop,
    isProperlyVisible,
    scrollToHelpSection,
    applyStickyAnchorVar,
} from '../../src/utils/helpScroll';

type Rect = { top: number; height?: number };

function elDouble(rect: Rect, props: Record<string, unknown> = {}) {
    return {
        offsetHeight: rect.height ?? 0,
        getBoundingClientRect: () => ({
            top: rect.top, bottom: rect.top + (rect.height ?? 0), height: rect.height ?? 0,
            left: 0, right: 0, width: 0, x: 0, y: rect.top,
        }),
        ...props,
    };
}

function containerDouble(opts: { rect?: Rect; scrollTop?: number } = {}) {
    const c = {
        scrollTop: opts.scrollTop ?? 0,
        getBoundingClientRect: () => {
            const r = opts.rect ?? { top: 0, height: 500 };
            return { top: r.top, bottom: r.top + (r.height ?? 500), height: r.height ?? 500, left: 0, right: 0, width: 0, x: 0, y: r.top };
        },
        scrollTo: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        style: { setProperty: vi.fn() },
    };
    return c;
}

const SECTION = { id: 'revenue-engine', top: 420, height: 44 };

function envFor(container: ReturnType<typeof containerDouble>, overrides: Record<string, unknown> = {}) {
    return {
        container: container as unknown as HTMLElement,
        header: elDouble({ top: 0, height: 88 }) as unknown as HTMLElement,
        sectionId: SECTION.id,
        ...overrides,
    };
}

beforeEach(() => {
    vi.useFakeTimers();
    // Immediate rAF: the final measurement runs synchronously after settle.
    vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) => { cb(0); return 0; }) as typeof requestAnimationFrame);
    // jsdom/node has no matchMedia by default — the coordinator must degrade
    // to smooth scrolling when the probe is absent.
    (globalThis as any).window = (globalThis as any).window ?? {};
    delete (globalThis as any).window.matchMedia;
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('measureStickyOffset — header height + breathing room', () => {
    it('adds the 12–16px breathing room band to the live header height', () => {
        expect(HELP_STICKY_BREATHING_ROOM_PX).toBeGreaterThanOrEqual(12);
        expect(HELP_STICKY_BREATHING_ROOM_PX).toBeLessThanOrEqual(16);
        expect(measureStickyOffset(elDouble({ top: 0, height: 88 }) as unknown as HTMLElement)).toBe(88 + HELP_STICKY_BREATHING_ROOM_PX);
    });

    it('is 0 without a header (degrades to no offset, never NaN)', () => {
        expect(measureStickyOffset(null)).toBe(0);
    });
});

describe('computeAnchorTop — sticky-aware target math', () => {
    it('lands the heading just below header height + breathing room', () => {
        const container = containerDouble({ scrollTop: 500 });
        const section = elDouble({ top: 300 }) as unknown as HTMLElement;
        expect(computeAnchorTop(container as unknown as HTMLElement, section, 102)).toBe(500 + 300 - 102);
    });

    it('clamps negative results to 0 (never scrolls above the top)', () => {
        const container = containerDouble({ scrollTop: 0 });
        const section = elDouble({ top: -50 }) as unknown as HTMLElement;
        expect(computeAnchorTop(container as unknown as HTMLElement, section, 102)).toBe(0);
    });
});

describe('isProperlyVisible — the no-unnecessary-scroll band', () => {
    it('accepts a heading resting within the sticky band plus slack', () => {
        expect(isProperlyVisible(102, 102)).toBe(true);
        expect(isProperlyVisible(102 + HELP_VISIBLE_SLACK_PX, 102)).toBe(true);
        expect(isProperlyVisible(102 - 4, 102)).toBe(true);
    });

    it('rejects headings tucked under the header or drifted far below it', () => {
        expect(isProperlyVisible(101 - 5, 102)).toBe(false);   // under the sticky banner
        expect(isProperlyVisible(102 + HELP_VISIBLE_SLACK_PX + 1, 102)).toBe(false);
    });
});

describe('scrollToHelpSection — one coordinated scroll', () => {
    it('issues exactly ONE scroll after the settle fallback when no transitionend fires', () => {
        const container = containerDouble();
        const section = elDouble({ top: 420 }) as unknown as HTMLElement;
        vi.stubGlobal('document', { getElementById: vi.fn(() => section) });
        const cancel = scrollToHelpSection(envFor(container));
        container.scrollTo.mockClear();
        vi.advanceTimersByTime(HELP_SETTLE_FALLBACK_MS + 10);
        expect(container.scrollTo).toHaveBeenCalledTimes(1);
        expect(container.scrollTo).toHaveBeenCalledWith({
            top: 0 + 420 - (88 + HELP_STICKY_BREATHING_ROOM_PX),
            behavior: 'smooth',
        });
        cancel();
        expect(container.removeEventListener).toHaveBeenCalledWith('transitionend', expect.any(Function));
    });

    it('waits for the accordion transition: transitionend resets the settle window', () => {
        const container = containerDouble();
        const section = elDouble({ top: 420 }) as unknown as HTMLElement;
        vi.stubGlobal('document', { getElementById: vi.fn(() => section) });
        scrollToHelpSection(envFor(container));
        // Simulate the expand of the clicked section + collapse of the one
        // above: two bubbling transitionend events ~300ms apart.
        vi.advanceTimersByTime(150);
        container.addEventListener.mock.calls
            .filter(([type]) => type === 'transitionend')
            .forEach(([, handler]) => handler({}));
        vi.advanceTimersByTime(HELP_SETTLE_DEBOUNCE_MS - 10);
        expect(container.scrollTo).not.toHaveBeenCalled();
        vi.advanceTimersByTime(20);
        expect(container.scrollTo).toHaveBeenCalledTimes(1); // debounce expiry, before the 380ms fallback
    });

    it('does NOT scroll when the heading is already properly visible', () => {
        const container = containerDouble();
        // Heading 40px below the sticky band → inside the slack window.
        const section = elDouble({ top: 88 + HELP_STICKY_BREATHING_ROOM_PX + 40 }) as unknown as HTMLElement;
        vi.stubGlobal('document', { getElementById: vi.fn(() => section) });
        scrollToHelpSection(envFor(container));
        vi.advanceTimersByTime(HELP_SETTLE_FALLBACK_MS + 10);
        expect(container.scrollTo).not.toHaveBeenCalled();
    });

    it('scrolls the actual container, never window.scrollTo', () => {
        const container = containerDouble();
        const section = elDouble({ top: 420 }) as unknown as HTMLElement;
        vi.stubGlobal('document', { getElementById: vi.fn(() => section) });
        const windowScroll = vi.fn();
        vi.stubGlobal('window', Object.assign((globalThis as any).window ?? {}, { scrollTo: windowScroll }));
        scrollToHelpSection(envFor(container));
        vi.advanceTimersByTime(HELP_SETTLE_FALLBACK_MS + 10);
        expect(container.scrollTo).toHaveBeenCalledTimes(1);
        expect(windowScroll).not.toHaveBeenCalled();
    });

    it('honours prefers-reduced-motion with an instant (auto) scroll', () => {
        const container = containerDouble();
        const section = elDouble({ top: 420 }) as unknown as HTMLElement;
        vi.stubGlobal('document', { getElementById: vi.fn(() => section) });
        scrollToHelpSection(envFor(container, { prefersReducedMotion: () => true }));
        vi.advanceTimersByTime(HELP_SETTLE_FALLBACK_MS + 10);
        expect(container.scrollTo).toHaveBeenCalledTimes(1);
        expect(container.scrollTo.mock.calls[0][0]).toMatchObject({ behavior: 'auto' });
    });

    it('a hard cap ends the wait even if other transitions keep firing', () => {
        const container = containerDouble();
        const section = elDouble({ top: 420 }) as unknown as HTMLElement;
        vi.stubGlobal('document', { getElementById: vi.fn(() => section) });
        scrollToHelpSection(envFor(container));
        const handler = container.addEventListener.mock.calls.find(([t]) => t === 'transitionend')![1];
        for (let t = 0; t < HELP_SETTLE_CAP_MS; t += 50) {
            vi.advanceTimersByTime(50);
            handler({});
        }
        expect(container.scrollTo).toHaveBeenCalledTimes(1); // cap fired exactly once
        vi.advanceTimersByTime(2000);
        expect(container.scrollTo).toHaveBeenCalledTimes(1); // and never again
    });

    it('cancel() prevents any scroll and removes the listener (rapid re-click safety)', () => {
        const container = containerDouble();
        vi.stubGlobal('document', { getElementById: vi.fn(() => elDouble({ top: 420 }) as unknown as HTMLElement) });
        const cancel = scrollToHelpSection(envFor(container));
        cancel();
        vi.advanceTimersByTime(2000);
        expect(container.scrollTo).not.toHaveBeenCalled();
        expect(container.removeEventListener).toHaveBeenCalledWith('transitionend', expect.any(Function));
    });

    it('a missing section is a no-op, not a crash', () => {
        const container = containerDouble();
        vi.stubGlobal('document', { getElementById: vi.fn(() => null) });
        expect(() => scrollToHelpSection(envFor(container))).not.toThrow();
        vi.advanceTimersByTime(HELP_SETTLE_CAP_MS + 10);
        expect(container.scrollTo).not.toHaveBeenCalled();
    });
});

describe('applyStickyAnchorVar — the CSS custom property contract', () => {
    it('publishes header height + breathing room as --help-sticky-top', () => {
        const container = containerDouble();
        const offset = applyStickyAnchorVar(container as unknown as HTMLElement, elDouble({ top: 0, height: 64 }) as unknown as HTMLElement);
        expect(offset).toBe(64 + HELP_STICKY_BREATHING_ROOM_PX);
        expect(container.style.setProperty).toHaveBeenCalledWith('--help-sticky-top', `${64 + HELP_STICKY_BREATHING_ROOM_PX}px`);
    });
});

/**
 * bootGuard.test.ts — pins the APP half of the bootGuard contract
 * (src/boot/bootGuard.ts) in a Node environment with a minimal DOM stub.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { bootGuard, recoveryCardHtml } from '../../src/boot/bootGuard';

interface StubElement {
    id: string;
    innerHTML: string;
    style: Record<string, string>;
    attrs: Record<string, string>;
    removed: boolean;
    retryButton: { onclick: ((e?: unknown) => void) | null };
    setAttribute(name: string, value: string): void;
    querySelector(selector: string): { onclick: ((e?: unknown) => void) | null } | null;
    remove(): void;
}

function makeOverlay(): StubElement {
    const el: StubElement = {
        id: 'pp-boot-overlay',
        innerHTML: '',
        style: {},
        attrs: {},
        removed: false,
        retryButton: { onclick: null },
        setAttribute(name, value) { el.attrs[name] = value; },
        querySelector(selector) {
            if (selector === '.pp-recovery-retry') return el.retryButton;
            return null;
        },
        remove() { el.removed = true; },
    };
    return el;
}

interface StubWindow {
    listeners: Record<string, Array<(e?: unknown) => void>>;
    __PP_BOOTED?: boolean;
    __ppBootRecovery?: (detail?: { source?: string; message?: string }) => void;
    location: { reload: () => void };
    addEventListener(type: string, fn: (e?: unknown) => void): void;
}

function installStubs() {
    const overlay = makeOverlay();
    const win: StubWindow = {
        listeners: {},
        location: { reload: vi.fn() },
        addEventListener(type, fn) { (win.listeners[type] ||= []).push(fn); },
    };
    (globalThis as any).window = win;
    (globalThis as any).document = { getElementById: (id: string) => (id === 'pp-boot-overlay' ? overlay : null) };
    return { overlay, win };
}

describe('bootGuard — app half of the white-screen contract', () => {
    beforeEach(() => {
        bootGuard._resetForTest();
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
        delete (globalThis as any).window;
        delete (globalThis as any).document;
    });

    it('arms a 20s watchdog that fires the recovery card when React never commits', () => {
        const { overlay } = installStubs();
        bootGuard.install();
        bootGuard.armWatchdog();
        expect(overlay.innerHTML).toBe('');
        vi.advanceTimersByTime(20_500);
        expect(overlay.innerHTML).toContain('Still starting…');
        expect(overlay.innerHTML).toContain('Try again');
        expect(overlay.style.background).toBe('#000');
        expect((overlay.attrs as any)['aria-hidden']).toBe('false');
    });

    it('markBooted cancels the watchdog and removes the overlay (healthy boot)', () => {
        const { overlay, win } = installStubs();
        bootGuard.install();
        bootGuard.armWatchdog();
        bootGuard.markBooted();
        expect(win.__PP_BOOTED).toBe(true);
        expect(overlay.removed).toBe(true);
        vi.advanceTimersByTime(30_000);
        expect(overlay.innerHTML).toBe(''); // no recovery card on a healthy boot
    });

    it('renders the recovery card on a captured module failure', () => {
        const { overlay } = installStubs();
        bootGuard.install();
        bootGuard.showStartupFailure({ source: 'module', message: 'VITE_CONVEX_URL is not configured.' });
        expect(overlay.innerHTML).toContain('Still starting…');
        expect(overlay.innerHTML).toContain('VITE_CONVEX_URL is not configured.');
        vi.advanceTimersByTime(30_000);
        expect(overlay.innerHTML).not.toBe(''); // card stays up (never fades to white)
    });

    it('error/unhandledrejection listeners route to the recovery card pre-boot', () => {
        const { overlay, win } = installStubs();
        bootGuard.install();
        expect(win.listeners['error']?.length).toBe(1);
        expect(win.listeners['unhandledrejection']?.length).toBe(1);
        win.listeners['unhandledrejection']![0]({ reason: 'boom at module scope' });
        expect(overlay.innerHTML).toContain('boom at module scope');
    });

    it('ignores failures after a healthy boot (app boundaries own them)', () => {
        const { overlay, win } = installStubs();
        bootGuard.install();
        bootGuard.markBooted();
        win.listeners['error']![0]({ message: 'post-boot crash' });
        expect(overlay.innerHTML).toBe('');
    });

    it('the Try again button reloads the page', () => {
        const { overlay, win } = installStubs();
        bootGuard.install();
        bootGuard.armWatchdog();
        vi.advanceTimersByTime(20_500);
        const button = overlay.querySelector('.pp-recovery-retry');
        button!.onclick!();
        expect(win.location.reload).toHaveBeenCalledTimes(1);
    });

    it('recoveryCardHtml is the single markup source for both halves', () => {
        const card = recoveryCardHtml({ source: 'watchdog' });
        expect(card).toContain('Still starting…');
        expect(card).toContain('pp-recovery-retry');
        expect(card).toContain('Try again');
        expect(card).toContain('slow or interrupted connection');
        const failureCard = recoveryCardHtml({ source: 'module', message: 'x' });
        expect(failureCard).toContain('hit a problem while starting');
        expect(failureCard).toContain('x');
    });
});

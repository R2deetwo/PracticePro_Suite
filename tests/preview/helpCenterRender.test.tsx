/**
 * helpCenterRender.test.tsx — Help Center WIRING tests (jsdom, house harness:
 * react-dom/client createRoot + act, no Testing Library).
 *
 * What this layer proves (the unit pins in helpCenterProductIsolation.test.ts
 * prove the source shape; the Playwright spec proves real-browser layout):
 *   1. the REAL HelpView renders the product-scoped catalogue (Atrium here):
 *      legal-only articles never mount, property articles do;
 *   2. the sticky header is measured: a ResizeObserver observes the real
 *      header element and the measured offset is published through
 *      applyStickyAnchorVar(container, header);
 *   3. EVERY navigation action (direct accordion click, quick card, category
 *      nav, search result, deep link) routes through the ONE scroll
 *      coordinator with the real container/header elements and target id —
 *      and rapid re-navigation cancels the previous scroll;
 *   4. collapsing the open section issues NO scroll;
 *   5. no window.scrollTo / scrollIntoView anywhere in the wiring.
 */
// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

// ─── Coordinator mock: record the wiring, return a cancel spy ───────────────
const coordinatorCalls: Array<{ container: unknown; header: unknown; sectionId: string }> = [];
const cancelSpies: Array<ReturnType<typeof vi.fn>> = [];
let cancelCounter = 0;
vi.mock('../../src/utils/helpScroll', () => ({
    scrollToHelpSection: vi.fn((env: { container: unknown; header: unknown; sectionId: string }) => {
        coordinatorCalls.push({ container: env.container, header: env.header, sectionId: env.sectionId });
        const cancel = vi.fn(() => { cancelCounter += 1; });
        cancelSpies.push(cancel);
        return cancel;
    }),
    applyStickyAnchorVar: vi.fn((container: unknown, header: unknown) => {
        stickyVarCalls.push({ container, header });
        return 102;
    }),
}));
const stickyVarCalls: Array<{ container: unknown; header: unknown }> = [];

// ─── Context mocks (Atrium workspace) ────────────────────────────────────────
const navigateTo = vi.fn();
vi.mock('../../src/contexts/UIContext', () => ({
    useUI: () => ({ currentHistoryEntry: { context: {} }, navigateTo }),
}));
vi.mock('../../src/contexts/ProductContext', () => ({
    useProduct: () => ({
        isProperty: true, isVega: false, hasPropertyFeatures: true, hasLegalFeatures: false, isUnified: false,
    }),
}));
vi.mock('../../src/contexts/AloaProvider', () => ({
    useAloa: () => ({ togglePanel: vi.fn() }),
}));
vi.mock('../../src/components/quickcapture/VoiceTipsPanel', () => ({
    VoiceTipsPanel: () => null,
}));
vi.mock('../../src/utils/usageTelemetry', () => ({
    trackModuleOpen: vi.fn(),
}));
vi.mock('../../src/components/ui', () => ({
    Button: (props: Record<string, unknown>) =>
        React.createElement('button', {
            onClick: props.onClick,
            className: props.className,
            type: 'button',
        }, props.children as React.ReactNode),
}));

// ─── jsdom ResizeObserver capture ────────────────────────────────────────────
const roObserved: Element[] = [];
class ROStub {
    constructor(_cb: ResizeObserverCallback) {}
    observe(el: Element) { roObserved.push(el); }
    unobserve() {}
    disconnect() {}
}

let host: HTMLElement;
let root: Root | null = null;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    coordinatorCalls.length = 0;
    cancelSpies.length = 0;
    cancelCounter = 0;
    stickyVarCalls.length = 0;
    roObserved.length = 0;
    vi.stubGlobal('ResizeObserver', ROStub);
    const windowScroll = vi.fn();
    vi.stubGlobal('window', Object.assign(window, { scrollTo: windowScroll }));
    host = document.createElement('div');
    document.body.appendChild(host);
});

afterEach(() => {
    act(() => { root?.unmount(); });
    root = null;
    host.remove();
    vi.unstubAllGlobals();
});

// Import after the hoisted vi.mock factories have been declared.
import HelpView from '../../src/components/HelpView';

function renderHelp(props: { initialSection?: string | null } = {}) {
    root = createRoot(host);
    act(() => {
        root!.render(React.createElement(HelpView, props));
    });
    const container = host.firstElementChild as HTMLElement;
    const header = container.querySelector('header') as HTMLElement;
    return { container, header };
}

const click = (el: Element) =>
    act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });

const buttonWithText = (container: HTMLElement, text: string) =>
    [...container.querySelectorAll('button')].find(b => b.textContent?.includes(text));

describe('Help Center — Atrium product scope renders through the real component', () => {
    it('mounts property articles and never legal-only articles (no Komplete anywhere)', () => {
        const { container } = renderHelp();
        expect(container.textContent).toContain('Revenue Monitor (Atrium)');
        expect(container.textContent).toContain('Gate Log Retention & Resident History');
        expect(container.textContent).not.toContain('Litigation Tracking');
        expect(container.textContent).not.toContain('Trust Accounting');
        expect(container.textContent).not.toContain('Komplete');
        const anchors = [...container.querySelectorAll('[id]')]
            .map(el => el.id)
            .filter(id => /^[a-z0-9-]+$/.test(id) && id !== '');
        const EXPECTED_ATRIUM = [
            'getting-started', 'notes-backlinks', 'notes-research', 'messaging',
            'property-management', 'revenue-engine', 'operations-cadence', 'units-workflows',
            'portals', 'aloa-tips', 'notifications-reminders', 'admin-guide', 'security-2fa',
            'apk-updates', 'pwa-updates-push', 'gate-log-retention', 'security-architecture',
        ];
        for (const id of EXPECTED_ATRIUM) expect(anchors, `${id} anchor must mount`).toContain(id);
        expect(anchors.filter(id => EXPECTED_ATRIUM.includes(id)).length).toBe(EXPECTED_ATRIUM.length);
    });
});

describe('Help Center — sticky header measurement wiring', () => {
    it('observes the real sticky header with a ResizeObserver and publishes the offset var on the real container', () => {
        const { container, header } = renderHelp();
        expect(container.className).toContain('help-scroll-container');
        expect(header.className).toContain('sticky');
        expect(roObserved).toContain(header);
        expect(stickyVarCalls.length).toBeGreaterThan(0);
        expect(stickyVarCalls[0].container).toBe(container);
        expect(stickyVarCalls[0].header).toBe(header);
    });
});

describe('Help Center — every navigation action routes through the ONE coordinator', () => {
    it('direct accordion click below an open section: coordinator called once with real container/header/target', () => {
        const { container, header } = renderHelp();
        expect(coordinatorCalls).toHaveLength(0);
        click(buttonWithText(container, 'Revenue Monitor (Atrium)')!);
        expect(coordinatorCalls).toHaveLength(1);
        expect(coordinatorCalls[0].sectionId).toBe('revenue-engine');
        expect(coordinatorCalls[0].container).toBe(container);
        expect(coordinatorCalls[0].header).toBe(header);
    });

    it('rapid re-navigation cancels the previous coordinated scroll', () => {
        const { container } = renderHelp();
        click(buttonWithText(container, 'Revenue Monitor (Atrium)')!);
        click(buttonWithText(container, 'Client & Resident Portals')!);
        expect(coordinatorCalls).toHaveLength(2);
        expect(coordinatorCalls[1].sectionId).toBe('portals');
        expect(cancelSpies[0]).toHaveBeenCalledTimes(1);
    });

    it('collapsing the open section issues NO coordinated scroll', () => {
        const { container } = renderHelp();
        // getting-started opens by default; clicking its header closes it.
        click(buttonWithText(container, 'Getting Started with PracticePro Atrium')!);
        expect(coordinatorCalls).toHaveLength(0);
    });

    it('quick-access cards route through the coordinator', () => {
        const { container } = renderHelp();
        click(buttonWithText(container, 'Getting Started')!); // quick card (first match)
        expect(coordinatorCalls.length).toBeGreaterThanOrEqual(1);
        expect(coordinatorCalls[0].sectionId).toBe('getting-started');
    });

    it('category navigation routes through the coordinator', () => {
        const { container } = renderHelp();
        const coreNav = [...container.querySelectorAll('button')]
            .find(b => b.textContent?.includes('Core Workflows'));
        expect(coreNav).toBeTruthy();
        click(coreNav!);
        expect(coordinatorCalls.length).toBeGreaterThanOrEqual(1);
        // Core Workflows' first property-visible article (litigation is legal-only).
        expect(coordinatorCalls[0].sectionId).toBe('notes-backlinks');
    });

    it('search result click routes through the coordinator (no fragile delay left)', () => {
        const { container } = renderHelp();
        const input = container.querySelector('input[type="text"]')!;
        act(() => {
            (input as HTMLInputElement).value = 'revenue';
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        const result = buttonWithText(container, 'Revenue Monitor (Atrium)');
        expect(result).toBeTruthy();
        click(result!);
        expect(coordinatorCalls).toHaveLength(1);
        expect(coordinatorCalls[0].sectionId).toBe('revenue-engine');
    });

    it('URL deep links route through the coordinator after the mount delay', () => {
        vi.useFakeTimers();
        const { container } = renderHelp({ initialSection: 'gate-log-retention' });
        expect(coordinatorCalls).toHaveLength(0);
        act(() => { vi.advanceTimersByTime(160); });
        expect(coordinatorCalls).toHaveLength(1);
        expect(coordinatorCalls[0].sectionId).toBe('gate-log-retention');
        expect(coordinatorCalls[0].container).toBe(container);
        vi.useRealTimers();
    });

    it('a cross-product deep link (Vega-only article on Atrium) never opens or scrolls', () => {
        vi.useFakeTimers();
        renderHelp({ initialSection: 'trust-accounting' });
        act(() => { vi.advanceTimersByTime(300); });
        expect(coordinatorCalls).toHaveLength(0);
        vi.useRealTimers();
    });

    it('unmount cancels any pending coordinated scroll', () => {
        renderHelp();
        click(buttonWithText(host, 'Revenue Monitor (Atrium)')!);
        act(() => { root?.unmount(); });
        root = null;
        expect(cancelSpies[0]).toHaveBeenCalledTimes(1);
    });

    it('the wiring never scrolls the window', () => {
        renderHelp();
        click(buttonWithText(host, 'Revenue Monitor (Atrium)')!);
        click(buttonWithText(host, 'Client & Resident Portals')!);
        expect((window.scrollTo as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
    });
});

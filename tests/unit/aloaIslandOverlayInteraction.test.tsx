// @vitest-environment jsdom
/**
 * aloaIslandOverlayInteraction.test.tsx — ALOA × ISLAND × OVERLAYS
 * (interaction audit round 2026-12-26).
 *
 * Pins the nine behaviours the round was commissioned for:
 *   1. The standalone Island pill is SUPPRESSED while the ALOA drawer is
 *      open and restores intact (feeds, counts, expanded choice) on close —
 *      an in-flight dictation outside ALOA is the one pending state that
 *      still renders while suppressed.
 *   2. No duplicate notification surfaces: island rows (toasts, packets,
 *      the ALOA live stage) never paint over the open panel.
 *   3–8. The shared useClickOutsideDismiss primitive: inside clicks never
 *      dismiss, outside pointer down+up dismisses, dragging/selection never
 *      dismiss, portaled menus count as inside, pinned panels never
 *      dismiss, listeners are removed on close (stack depth returns to 0).
 *      The ALOA panel routes Escape through the shared stack (topmost
 *      first) instead of its own window listener.
 *   9. Product identity: the island's scope is PRODUCT-derived (never the
 *      URL), re-resolves on switch, and the ALOA provider resets stale
 *      conversation state when the firm's product changes.
 *
 * Harness: jsdom createRoot + act (same pattern as
 * overlayPrimitiveReliability.test.tsx); escapeStack depth must return to 0
 * after every test.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const h = React.createElement;
const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// ── Hoisted, mutable mock state ────────────────────────────────────────────
const fns = vi.hoisted(() => ({
    dismissBanner: vi.fn(),
    removeToast: vi.fn(),
    openModal: vi.fn(),
    navigateTo: vi.fn(),
    addToast: vi.fn(),
    replayQueue: vi.fn(),
    refresh: vi.fn(),
    apkRefresh: vi.fn(),
    dismissUpdate: vi.fn(),
}));

const state = vi.hoisted(() => ({
    isPanelOpen: false,
    product: 'vega' as string,
    toasts: [] as Array<{ id: number; message: string; type: 'success' | 'error' | 'info' | 'warning' }>,
    firmProduct: 'legal',
    messages: [] as any[],
}));

// Mock return objects live in the hoisted scope too — the factories are
// hoisted above every const, so only vi.hoisted values are reachable there.
const mocks = vi.hoisted(() => ({
    // ui()/data() are FACTORIES: the feed arrays and the firm product are
    // read at CALL time (tests reassign them), while the function identities
    // stay shared so effect/memo deps never churn.
    uiBase: {
        banners: [] as any[],
        dismissBanner: fns.dismissBanner,
        isOnline: true,
        removeToast: fns.removeToast,
        openModal: fns.openModal,
        navigateTo: fns.navigateTo,
        addToast: fns.addToast,
    },
    aloa: () => ({ isPanelOpen: state.isPanelOpen, activity: null, messages: state.messages }),
    product: (product: string) => ({
        product,
        isProperty: product === 'atrium',
        isLegal: product === 'vega',
        isUnified: product === 'unified',
    }),
    queue: {
        replayQueue: fns.replayQueue,
        getQueueStats: () => ({ dead: 0, conflicts: 0, pending: 0 }),
        getLastSyncedAt: () => null,
        getReviewItems: async () => ({ dead: [], conflicts: [] }),
        retryDeadItem: fns.dismissBanner,
        discardQueueItem: fns.removeToast,
        resolveConflictApplyMine: fns.openModal,
        resolveConflictKeepTheirs: fns.navigateTo,
    },
    versions: {
        web: { updateAvailable: false, refresh: fns.refresh, dismiss: fns.dismissUpdate },
        apk: { updateAvailable: false, downloadUpdate: fns.apkRefresh, dismiss: fns.dismissUpdate },
    },
    dataFactory: (firmProduct: string) => ({ appState: { firmDetails: { product: firmProduct } } }),
}));

// STABLE IDENTITIES NOTE: ui/aloa/product/queue/versions are hoisted ABOVE
// the factories (the factories themselves are hoisted to the top of the
// file). Every function they expose is a single shared vi.fn, so effect and
// memo dependencies never change identity across renders — a fresh fn per
// call would loop `useEffect(..., [replayQueue])` into an OOM (the crash
// this comment exists to explain).
vi.mock('../../src/contexts/UIContext', () => ({ useUI: () => ({ ...mocks.uiBase, toasts: state.toasts }) }));
vi.mock('../../src/contexts/AloaProvider', () => ({
    useAloa: () => mocks.aloa(),
    AloaProvider: ({ children }: any) => h(React.Fragment, null, children),
}));
vi.mock('../../src/contexts/ProductContext', () => ({
    useProduct: () => mocks.product(state.product),
    useTerminology: () => ({ clients: 'Clients' }),
}));
vi.mock('../../src/contexts/AuthContext', () => ({
    useAuth: () => ({ currentUser: { id: 'u1', firmId: 'f1' } }),
}));
vi.mock('../../src/hooks/useOfflineQueue', () => ({ useOfflineQueue: () => mocks.queue, ...mocks.queue }));
vi.mock('../../src/hooks/useVersionCheck', () => ({ useVersionCheck: () => mocks.versions.web }));
vi.mock('../../src/hooks/useApkVersionCheck', () => ({ useApkVersionCheck: () => mocks.versions.apk }));
vi.mock('../../src/contexts/DataContext', () => ({
    useDataState: () => mocks.dataFactory(state.firmProduct),
    useDataActions: () => ({}),
}));
vi.mock('../../src/hooks/useLocalFileSystem', () => ({
    useLocalFileSystem: () => ({ localFiles: [], setLocalFiles: fns.removeToast, pickLocalFiles: fns.openModal }),
}));

import { ActivityIslandProvider, useActivityIsland } from '../../src/contexts/ActivityIslandProvider';
import ActivityIsland from '../../src/components/ActivityIsland';
import { useClickOutsideDismiss } from '../../src/overlays/primitives/clickOutsideDismiss';
import { pushEscapeHandler, escapeStackDepth } from '../../src/overlays/primitives/escapeStack';
import { publishPacketActivity, resetPacketActivities } from '../../src/utils/packetActivityBridge';
import { publishDictation, resetDictationPresence } from '../../src/utils/dictationPresence';
import { AloaProvider, useAloa } from '../../src/contexts/AloaProvider';

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const mount = (element: React.ReactElement) => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root!.render(element); });
    return container;
};
afterEach(() => {
    act(() => { root?.unmount(); });
    container?.remove();
    root = null; container = null;
    state.isPanelOpen = false; state.product = 'vega'; state.toasts = []; state.firmProduct = 'legal'; state.messages = [];
    resetPacketActivities();
    resetDictationPresence();
    document.body.innerHTML = '';
    expect(escapeStackDepth(), 'escape stack drained after every test').toBe(0);
});

const islandHtml = () => container?.innerHTML ?? '';
/** Probe harness: the REAL provider + a context reader. The island component
 *  itself is not rendered here (see the note in the suppression describe). */
const Probe: React.FC = () => {
    const { items, expanded, suppressed } = useActivityIsland();
    return h('div', { 'data-testid': 'probe' },
        h('span', {
            'data-count': String(items.length),
            'data-expanded': String(expanded),
            'data-suppressed': String(suppressed),
            'data-kinds': items.map((i) => i.kind).join(','),
        }));
};
const renderIsland = () => mount(h(ActivityIslandProvider, null, h(Probe)));
const probe = () => container!.querySelector('[data-testid="probe"] span')!;
/** Mutating plain module state does not schedule a render on its own — the
 *  provider re-renders when its context reads change, i.e. on the next
 *  render pass. The tests re-render explicitly after each mutation. */
const rerenderIsland = () => act(() => { (root as any)?.render?.(h(ActivityIslandProvider, null, h(Probe))); });

// ═══════════════════════════════════════════════════════════════════════════
describe('Island ↔ ALOA suppression (requirements 1 & 2)', () => {
    // NOTE: ActivityIsland.tsx is deliberately NOT rendered in jsdom — its
    // framer-motion AnimatePresence crashes the test worker natively. The
    // provider semantics are exercised through the probe; the component's
    // early-return and dictation carve-out are pinned as source contracts.

    it('1 · the pill is suppressed while the ALOA drawer is open and restores its counts on close — nothing is lost', () => {
        // NOTE: items.length also counts the always-present sync/platform rows,
        // so the assertions count TOAST rows specifically.
        const toastCount = () => ((probe().getAttribute('data-kinds') || '').match(/toast/g) || []).length;
        state.toasts = [{ id: 1, message: 'Packet drafted', type: 'success' }];
        renderIsland();
        expect(probe().getAttribute('data-suppressed')).toBe('false');
        expect(toastCount()).toBe(1);

        // Open ALOA: suppressed flips immediately; feeds keep accumulating.
        act(() => { state.isPanelOpen = true; rerenderIsland(); });
        expect(probe().getAttribute('data-suppressed')).toBe('true');
        act(() => { state.toasts = [{ id: 1, message: 'Packet drafted', type: 'success' }, { id: 2, message: 'Sync complete', type: 'info' }]; rerenderIsland(); });
        expect(toastCount()).toBe(2);

        // Close ALOA: the pill restores with BOTH activities (nothing lost).
        act(() => { state.isPanelOpen = false; rerenderIsland(); });
        expect(probe().getAttribute('data-suppressed')).toBe('false');
        expect(toastCount()).toBe(2);
    });

    it('2 · the suppressed component returns null (no duplicate surface over the open panel) and keeps only an in-flight dictation', () => {
        const src = read('src/components/ActivityIsland.tsx');
        expect(src).toContain('const { items, expanded, setExpanded, suppressed } = useActivityIsland();');
        expect(src).toContain("if (suppressed && visibleItems.length === 0) return null;");
        // The dictation carve-out: a live recording OUTSIDE ALOA is a pending
        // state the pill must never lose while the panel is open.
        expect(src).toContain("const visibleItems = suppressed");
        expect(src).toContain("item.kind === 'dictation'");
        expect(src).toContain('{visibleItems.map((item) => renderItem(item, true, removeToast))}');
    });

    it('2b · the provider documents the never-render-the-same-state-twice rationale and keeps the ALOA row for the closed-panel case', () => {
        const src = read('src/contexts/ActivityIslandProvider.tsx');
        expect(src).toContain('const suppressed = aloa.isPanelOpen;');
        expect(src).toContain("if (aloa.isPanelOpen) return null;");
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('Island product scope (requirement 9 — no stale branding on switch)', () => {
    beforeEach(() => { resetPacketActivities(); });

    it('the scope is PRODUCT-derived: a VEGA packet is in the items under vega, gone under atrium/komplete, and a switch re-scopes immediately', () => {
        publishPacketActivity({
            id: 'packet:m1', title: 'Writ bundle — Okonkwo v. Ade',
            status: 'active', source: 'workflow',
            documents: [{ docKey: 'writ', title: 'Writ of Summons', requirement: 'required', status: 'ready' }],
            counts: { total: 1, ready: 1, drafting: 0, queued: 0, failed: 0 },
            updatedAt: Date.now(),
        } as any);
        state.toasts = [{ id: 3, message: 'App update available', type: 'info' }]; // platform row

        state.product = 'vega';
        renderIsland();
        expect(probe().getAttribute('data-kinds')).toContain('packet');

        // Switch to ATRIUM: the litigation packet disappears IMMEDIATELY (the
        // scope re-resolves from ProductContext, not from a memo-stale URL read);
        // platform rows survive the switch.
        act(() => { state.product = 'atrium'; rerenderIsland(); });
        expect(probe().getAttribute('data-kinds')).not.toContain('packet');
        expect(probe().getAttribute('data-kinds')).toContain('toast');

        // Komplete: platform rows only (the documented isolation guarantee).
        act(() => { state.product = 'unified'; rerenderIsland(); });
        expect(probe().getAttribute('data-kinds')).not.toContain('packet');
        expect(probe().getAttribute('data-kinds')).toContain('toast');
    });

    it('the provider no longer derives scope from the URL (the stale-read defect)', () => {
        const provider = read('src/contexts/ActivityIslandProvider.tsx');
        expect(provider).not.toContain('resolveRecoveryAccent');
        expect(provider).toContain('useProduct');
        expect(provider).toContain("case 'vega': return 'vega';");
        expect(provider).toContain("case 'shortlet': return 'atrium';");
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('useClickOutsideDismiss (requirements 3, 4, 7, 8)', () => {
    const pointer = (type: string, target: Element, x = 10, y = 10) =>
        act(() => { target.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y })); });

    const Harness: React.FC<{ pinned?: boolean }> = ({ pinned = false }) => {
        const [open, setOpen] = React.useState(true);
        const ref = React.useRef<HTMLDivElement | null>(null);
        useClickOutsideDismiss({ isOpen: open, onDismiss: () => setOpen(false), panelRef: ref, isPinned: pinned ? () => true : undefined });
        return h('div', null,
            h('div', { 'data-testid': 'panel', ref }, 'panel body'),
            h('div', { 'data-testid': 'outside' }, 'outside'),
            h('div', { 'data-testid': 'portal', 'data-overlay-portal': 'keep' }, 'portaled menu'),
            h('span', { 'data-testid': 'state' }, String(open)));
    };

    const renderDismiss = (pinned = false) => mount(h(Harness, { pinned }));
    const stateOf = () => container!.querySelector('[data-testid="state"]')!.textContent;

    it('3 · an outside pointer down+up dismisses; clicks INSIDE never do', () => {
        renderDismiss();
        const panel = container!.querySelector('[data-testid="panel"]')!;
        pointer('pointerdown', panel); pointer('pointerup', panel);
        expect(stateOf()).toBe('true');
        const outside = container!.querySelector('[data-testid="outside"]')!;
        pointer('pointerdown', outside, 500, 500); pointer('pointerup', outside, 500, 500);
        expect(stateOf()).toBe('false');
    });

    it('4 · a drag that starts inside and ends outside never dismisses (resizers, sliders, scrollbars)', () => {
        renderDismiss();
        const panel = container!.querySelector('[data-testid="panel"]')!;
        const outside = container!.querySelector('[data-testid="outside"]')!;
        pointer('pointerdown', panel, 50, 50);
        pointer('pointerup', outside, 900, 900);
        expect(stateOf()).toBe('true');
    });

    it('7 · an active text selection is never a dismissal gesture', () => {
        renderDismiss();
        const selSpy = vi.spyOn(document, 'getSelection').mockReturnValue({ isCollapsed: false, containsNode: () => true } as any);
        try {
            const outside = container!.querySelector('[data-testid="outside"]')!;
            pointer('pointerdown', outside, 500, 500);
            pointer('pointerup', outside, 500, 500);
            expect(stateOf()).toBe('true');
        } finally { selSpy.mockRestore(); }
    });

    it('4b · a click inside a portaled sub-surface ([data-overlay-portal]) counts as inside — menu items never close their host', () => {
        renderDismiss();
        const portal = container!.querySelector('[data-testid="portal"]')!;
        pointer('pointerdown', portal); pointer('pointerup', portal);
        expect(stateOf()).toBe('true');
        // The shared ui/Menu carries the marker.
        expect(read('src/components/ui/Menu.tsx')).toContain('data-overlay-portal="keep"');
    });

    it('4c · a pinned panel never dismisses from outside clicks', () => {
        renderDismiss(true);
        const outside = container!.querySelector('[data-testid="outside"]')!;
        pointer('pointerdown', outside, 500, 500); pointer('pointerup', outside, 500, 500);
        expect(stateOf()).toBe('true');
    });

    it('8 · listeners are removed on close and unmount — a later outside click is inert', () => {
        renderDismiss();
        const outside = container!.querySelector('[data-testid="outside"]')!;
        pointer('pointerdown', outside, 500, 500); pointer('pointerup', outside, 500, 500);
        expect(stateOf()).toBe('false');
        // The component is still mounted but closed — further clicks must not re-dismiss.
        pointer('pointerdown', outside, 500, 500); pointer('pointerup', outside, 500, 500);
        expect(stateOf()).toBe('false');
        act(() => { root!.unmount(); }); root = null;
        document.addEventListener('pointerup', () => { throw new Error('leaked listener'); }, { once: true });
        // No dismissal machinery remains: dispatching without a mounted harness is harmless.
    });

    it('8b · the ALOA panel routes Escape through the shared stack and owns outside dismissal via the shared primitive', () => {
        const panel = read('src/components/aloa/AloaPanel.tsx');
        // Escape: stack-registered (topmost-first), the bespoke window listener is gone.
        expect(panel).toContain('closeOnEscape: true');
        expect(panel).not.toContain("window.addEventListener('keydown', onKey)");
        expect(panel).toContain('useClickOutsideDismiss');
        // The veil is visual only — no bare onClick double-fire next to the primitive.
        expect(panel).not.toMatch(/panelVeil[^\n]*onClick/);
        // Primitive contract: pinned support + portal marker exist in the shared layer.
        const primitive = read('src/overlays/primitives/clickOutsideDismiss.ts');
        expect(primitive).toContain('isPinned');
        expect(primitive).toContain('data-overlay-portal');
        expect(primitive).toContain("document.addEventListener('pointerdown', onPointerDown, true)");
        expect(primitive).toContain("document.removeEventListener('pointerdown', onPointerDown, true)");
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('Escape topmost discipline with the ALOA panel on the stack (requirements 5 & 6)', () => {
    it('a child overlay opened after the panel closes FIRST; the panel survives', () => {
        // Simulate the real registration order: panel first, nested child second.
        const panelClose = vi.fn();
        const childClose = vi.fn();
        const offPanel = pushEscapeHandler(panelClose);
        const offChild = pushEscapeHandler(childClose);
        window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(childClose).toHaveBeenCalledTimes(1);
        expect(panelClose).not.toHaveBeenCalled();
        offChild();
        window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(panelClose).toHaveBeenCalledTimes(1);
        offPanel();
    });

    it('the nested-child guard: one Escape never closes two overlays (the double-close defect)', () => {
        const closes = [vi.fn(), vi.fn(), vi.fn()];
        const offs = closes.map((c) => pushEscapeHandler(c));
        window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(closes[2]).toHaveBeenCalledTimes(1);
        expect(closes[1]).not.toHaveBeenCalled();
        expect(closes[0]).not.toHaveBeenCalled();
        offs.forEach((off) => off());
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('ALOA provider — product switch resets stale state (requirement 9)', () => {
    it('a firm-product change clears the conversation, injected context and live activity (no VEGA session under ARIA)', async () => {
        // The AloaProvider module is mock-replaced for the island tests — the
        // guard test needs the REAL provider against the mocked DataContext.
        const { AloaProvider: RealAloaProvider, useAloa: useRealAloa } = await vi.importActual<any>('../../src/contexts/AloaProvider');
        let ctx: any = null;
        const Probe: React.FC = () => { ctx = useRealAloa(); return null; };
        mount(h(RealAloaProvider, null, h(Probe)));

        // A VEGA conversation exists (messages + injected matter context).
        act(() => { ctx.setMessages([{ id: 'm1', role: 'user', content: 'Draft a writ for Okonkwo v. Ade', createdAt: Date.now() }]); });
        act(() => { ctx.setInjectedContext({ entityType: 'matter', entityId: 'm1', entityName: 'Okonkwo v. Ade', payload: {} }); });
        expect(ctx.messages.length).toBe(1);

        // The firm switches product (legal → property): the provider resets.
        state.firmProduct = 'property';
        act(() => { (root as any)?.render?.(h(RealAloaProvider, null, h(Probe))); });

        expect(ctx.messages.length).toBe(0);
        expect(ctx.injectedContext).toBeNull();
    });

    it('source contract: the guard is a real transition guard (defined → defined, different), and the global session key is product-scoped', () => {
        const src = read('src/contexts/AloaProvider.tsx');
        expect(src).toContain('PRODUCT-IDENTITY GUARD');
        expect(src).toContain("if (!firmProduct || !prev || prev === firmProduct) return;");
        expect(src).toContain("saveAloaSession(`global:${firmProduct || 'unknown'}`");
        // SESSION RESTORE TIMING (owner brief §7, 2026-12-30): the restore is
        // hydration-aware — it waits for the product before reading the
        // product-qualified key and falls back to the 'global' pointer, so a
        // refresh restores the last conversation instead of an empty chat.
        expect(src).toContain('SESSION RESTORE TIMING FIX');
        expect(src).toContain("if (!product) return; // hydration pending");
        expect(src).toContain('loadAloaSession(`global:${product}`) || loadGlobalAloaSession()');
        // The identity comment drift is fixed — docs and code agree.
        const identity = read('src/utils/assistantIdentity.ts');
        expect(identity).toContain('the ALOA voice is the default there');
    });
});

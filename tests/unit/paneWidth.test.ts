// @vitest-environment jsdom
/**
 * paneWidth.test.ts — ROUND 46 Phase 1 pins (2026-12-03).
 *
 * The owner's Documents-workspace build prompt named the root cause
 * verbatim: `sm:`/`md:` viewport variants INSIDE a narrow master pane
 * laid the toolbar out as if the pane had the whole window — "search
 * with real width; every control visibly working; NO clipping ever".
 *
 * Phase 1's contract, pinned here in two halves:
 *
 *   1. BEHAVIOR — usePaneWidth measures the pane via ResizeObserver
 *      (0 until the first observation → the safe narrow fallback; 0.5px
 *      snapping so sub-pixel observer churn does not re-render; without
 *      ResizeObserver it stays at the narrow fallback and never throws).
 *
 *   2. SOURCE CONTRACT — the Documents pane chrome carries ZERO viewport
 *      variants: the toolbar row/column switch, paddings, crumb clamp and
 *      grid columns all branch on the MEASURED pane width (or intrinsic
 *      auto-fill), never on the viewport.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { usePaneWidth } from '../../src/hooks/usePaneWidth';

const h = React.createElement;

// ─── 1. Behavior: the hook measures, snaps, and degrades safely ────────────

describe('usePaneWidth — measured pane width, zero viewport guesses', () => {
    let container: HTMLDivElement | null = null;
    let root: Root | null = null;
    let observerInstances: MockedObserver[] = [];

    class MockedObserver {
        cb: ResizeObserverCallback;
        constructor(cb: ResizeObserverCallback) { this.cb = cb; observerInstances.push(this); }
        observe = vi.fn();
        disconnect = vi.fn();
        unobserve = vi.fn();
    }

    const probe = (results: number[]) => {
        const Probe = () => {
            const [ref, width] = usePaneWidth<HTMLDivElement>();
            results.push(width);
            return h('div', { ref, 'data-width': String(width) });
        };
        return h(Probe);
    };

    afterEach(() => {
        if (root) root.unmount();
        container?.remove();
        container = null; root = null; observerInstances = [];
        // (restore the global we patched — jsdom does not define ResizeObserver)
        delete (globalThis as Record<string, unknown>).ResizeObserver;
    });

    it('starts at 0 (narrow-safe) until the first observation lands', () => {
        (globalThis as Record<string, unknown>).ResizeObserver = MockedObserver;
        const seen: number[] = [];
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        act(() => { root!.render(probe(seen)); });
        expect(seen[0]).toBe(0);
        expect(observerInstances.length).toBe(1);
        expect(observerInstances[0].observe).toHaveBeenCalled();
    });

    it('reports the observed content-box width and follows changes', () => {
        (globalThis as Record<string, unknown>).ResizeObserver = MockedObserver;
        const seen: number[] = [];
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        act(() => { root!.render(probe(seen)); });

        const fire = (w: number) => act(() => {
            observerInstances[0].cb(
                [{ contentRect: { width: w } } as unknown as ResizeObserverEntry],
                observerInstances[0] as unknown as ResizeObserver,
            );
        });
        fire(340); expect(seen[seen.length - 1]).toBe(340);
        fire(560); expect(seen[seen.length - 1]).toBe(560);
        fire(720); expect(seen[seen.length - 1]).toBe(720);
    });

    it('snaps to 0.5px — sub-pixel observer churn must not re-render', () => {
        (globalThis as Record<string, unknown>).ResizeObserver = MockedObserver;
        const seen: number[] = [];
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        act(() => { root!.render(probe(seen)); });
        const fire = (w: number) => act(() => {
            observerInstances[0].cb(
                [{ contentRect: { width: w } } as unknown as ResizeObserverEntry],
                observerInstances[0] as unknown as ResizeObserver,
            );
        });
        fire(420);
        expect(seen[seen.length - 1]).toBe(420);
        fire(420.2);            // sub-pixel churn — no DISTINCT value, stays 420
        expect(seen[seen.length - 1]).toBe(420);
        expect(seen).not.toContain(420.2);
        fire(420.75);           // past the snap threshold — snaps to 421
        expect(seen[seen.length - 1]).toBe(421);
    });

    it('degrades to the narrow fallback when ResizeObserver is absent', () => {
        (globalThis as Record<string, unknown>).ResizeObserver = undefined;
        const seen: number[] = [];
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        expect(() => act(() => { root!.render(probe(seen)); })).not.toThrow();
        expect(seen[seen.length - 1]).toBe(0);
    });

    it('disconnects its observer on unmount', () => {
        (globalThis as Record<string, unknown>).ResizeObserver = MockedObserver;
        const seen: number[] = [];
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        act(() => { root!.render(probe(seen)); });
        act(() => { root!.unmount(); });
        expect(observerInstances[0].disconnect).toHaveBeenCalled();
    });
});

// ─── 2. Source contract: zero viewport variants inside the pane ────────────

const read = (rel: string): string =>
    readFileSync(resolvePath(process.cwd(), rel), 'utf8');

const manager = read('src/components/documents/DocumentsFileManager.tsx');
const parts = read('src/components/documents/fileManagerParts.tsx');
const hookSrc = read('src/hooks/usePaneWidth.ts');

// Negative pins guard CLASS USAGE, not prose: strip comments so the pins
// fail on real `sm:` variants, never on a comment that names the bug.
const stripComments = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const managerCode = stripComments(manager);
const partsCode = stripComments(parts);

describe('Documents pane chrome — pane-measured, never viewport-measured', () => {
    it('the manager measures its pane with usePaneWidth and drives the layout off it', () => {
        expect(manager).toContain('usePaneWidth<HTMLDivElement>()');
        expect(manager).toMatch(/const paneWide = paneWidth >= 560/);
    });

    it('the toolbar is a dedicated search row — full-pill search flexes to the pane, sort/filter cluster keeps a shrink-0 slot', () => {
        // Round 92 declutter: the old fluid-WRAP row (search + controls
        // jostling in one line, 240px search floor) is gone. Search now OWNS
        // its row as a flexing full pill — flex-1 min-w-0 — so it stays
        // usable at any pane width without a hardcoded floor.
        expect(manager).toContain('Single Clean Search & Filter Bar');
        expect(manager).toContain('relative flex-1 min-w-0 h-9');
        // The sort/filter pill sits BESIDE search in a real shrink-0 flex
        // slot — a sibling, never an overlay, never crushed.
        expect(manager).toContain('className="flex-shrink-0"');
        expect(managerCode).not.toContain('self-start');
    });

    it('the pane root carries min-w-0 — the flex min-content floor was the 436px clip', () => {
        expect(manager).toContain('flex flex-col h-full min-w-0 min-h-0');
    });

    it('the toolbar row/column switch carries NO viewport variant (the root bug)', () => {
        expect(managerCode).not.toContain('sm:flex-row');
        expect(managerCode).not.toContain('sm:items-center');
        expect(managerCode).not.toContain('sm:px-4');
        expect(managerCode).not.toContain('sm:p-4');
    });

    it('crumb clamps are pane-proportional, never viewport-relative', () => {
        expect(managerCode).not.toContain('36vw');
        expect(managerCode).not.toContain('sm:max-w');
        expect(manager).toContain('max-w-[42%] truncate');
    });

    it('the grid column count is intrinsic to the pane (auto-fill minmax), not the viewport', () => {
        expect(partsCode).not.toContain('sm:grid-cols-2');
        expect(partsCode).not.toContain('lg:grid-cols-3');
        expect(partsCode).not.toContain('xl:grid-cols-4');
        expect(parts).toContain('grid-cols-[repeat(auto-fill,minmax(210px,1fr))]');
    });

    it('the hook documents the narrow-safe fallback contract', () => {
        expect(hookSrc).toContain('typeof ResizeObserver === \'undefined\'');
        expect(hookSrc).toContain('useState(0)');
    });
});

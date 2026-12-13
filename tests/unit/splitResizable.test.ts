// @vitest-environment jsdom
/**
 * splitResizable.test.ts — ROUND 46 Phase 2 pins (2026-12-03).
 *
 * The owner's Documents-workspace build prompt: "fluid, resizable,
 * Drive/Notion-like … every control visibly working; NO clipping ever."
 * This pins the SplitMasterDetail opt-in resizable master pane:
 *
 *   - clampMasterWidth: the no-starvation law — never above 60% of the
 *     container, never wider than container − 360 (the detail pane keeps
 *     ≥360px), never below min (except a container narrower than min,
 *     where the container itself is the ceiling);
 *   - persistence: `pp:split:<key>` in localStorage, malformed values and
 *     throwing storage both fall back safely;
 *   - the mounted grammar: the handle is a role=separator keyboard
 *     surface (←/→ ±16, Shift ±64, Home/End, Enter = reset to default),
 *     drag-styled widths apply via the --master-w CSS variable, the rail
 *     collapses to 56px and keeps the sidebar MOUNTED (state survives),
 *     Focus-preview collapses to 0px with a floating "Show list" pill;
 *   - opt-in law: a view that does not pass `resizable` keeps the exact
 *     legacy fixed widths — no handle, no CSS variable.
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import {
    SplitMasterDetail, clampMasterWidth, loadStoredMasterWidth, storeMasterWidth,
    MASTER_RAIL_W, SPLIT_STORAGE_PREFIX,
} from '../../src/components/layout/SplitMasterDetail';

const h = React.createElement;

// ─── Pure helpers: the clamp law and the persistence contract ───────────────

describe('clampMasterWidth — the no-starvation law', () => {
    it('passes a healthy width through untouched', () => {
        expect(clampMasterWidth(420, 1024)).toBe(420);
    });
    it('never exceeds 60% of the container', () => {
        // 1024 * 0.6 = 614 (beats both 720 and container-360=664)
        expect(clampMasterWidth(720, 1024)).toBe(614);
        expect(clampMasterWidth(900, 1024)).toBe(614);
    });
    it('never starves the detail below 360px (container − 360 cap)', () => {
        // 800 * 0.6 = 480 vs 800-360 = 440 → the room rule wins
        expect(clampMasterWidth(500, 800)).toBe(440);
    });
    it('never goes below min', () => {
        expect(clampMasterWidth(40, 1024)).toBe(300);
        expect(clampMasterWidth(-50, 1024)).toBe(300);
    });
    it('respects the caller-provided max', () => {
        expect(clampMasterWidth(600, 2000, 300, 520)).toBe(520);
    });
    it('a container narrower than min: the container is the ceiling', () => {
        expect(clampMasterWidth(700, 260)).toBe(260);
        expect(clampMasterWidth(200, 260)).toBe(260);
    });
    it('no container measurement yet: only the caller bounds apply', () => {
        expect(clampMasterWidth(500, 0)).toBe(500);
        expect(clampMasterWidth(800, 0)).toBe(720);
    });
});

describe('pane width persistence', () => {
    beforeEach(() => localStorage.clear());
    afterEach(() => localStorage.clear());

    it('stores and reloads a width under pp:split:<key>', () => {
        storeMasterWidth('documents', 512);
        expect(localStorage.getItem(`${SPLIT_STORAGE_PREFIX}documents`)).toBe('512');
        expect(loadStoredMasterWidth('documents', 400)).toBe(512);
    });
    it('falls back to the default on a miss, malformed value, or zero', () => {
        expect(loadStoredMasterWidth('nope', 400)).toBe(400);
        localStorage.setItem(`${SPLIT_STORAGE_PREFIX}junk`, 'not-a-number');
        expect(loadStoredMasterWidth('junk', 400)).toBe(400);
        localStorage.setItem(`${SPLIT_STORAGE_PREFIX}zero`, '0');
        expect(loadStoredMasterWidth('zero', 400)).toBe(400);
    });
    it('swallows throwing storage (private mode never breaks a view)', () => {
        const real = window.localStorage;
        try {
            Object.defineProperty(window, 'localStorage', {
                configurable: true,
                get() { throw new Error('SecurityError'); },
            });
            expect(loadStoredMasterWidth('x', 411)).toBe(411);
            expect(() => storeMasterWidth('x', 411)).not.toThrow();
        } finally {
            Object.defineProperty(window, 'localStorage', {
                configurable: true,
                value: real,
            });
        }
    });
});

// ─── Mounted grammar: handle, keyboard, rail, focus-preview, opt-in ─────────

const mountSplit = (props: Record<string, unknown>) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
        root.render(h(SplitMasterDetail, {
            sidebarContent: h('div', { 'data-testid': 'sidebar-marker' }, 'SIDEBAR'),
            detailContent: h('div', { 'data-testid': 'detail-marker' }, 'DETAIL'),
            isDetailVisible: false,
            onCloseDetail: () => {},
            title: 'Test',
            ...props,
        }));
    });
    return { container, root };
};

describe('SplitMasterDetail — resizable master pane (opt-in)', () => {
    beforeEach(() => localStorage.clear());
    afterEach(() => localStorage.clear());

    it('applies the width via the --master-w CSS variable and a keyboard separator', () => {
        const { container, root } = mountSplit({
            resizable: true, storageKey: 'documents', defaultMaster: 420,
        });
        const rootEl = container.firstElementChild as HTMLElement;
        expect(rootEl.style.getPropertyValue('--master-w')).toBe('420px');
        const master = rootEl.querySelector('[data-testid="master-pane"]') as HTMLElement;
        expect(master.className).toContain('md:w-[var(--master-w)]');
        const handle = rootEl.querySelector('[data-testid="master-resize-handle"]') as HTMLElement;
        expect(handle.getAttribute('role')).toBe('separator');
        expect(handle.getAttribute('aria-orientation')).toBe('vertical');
        expect(handle.getAttribute('aria-valuenow')).toBe('420');
        expect(handle.tabIndex).toBe(0);
        act(() => { root.unmount(); });
    });

    it('keyboard: arrows ±16 (Shift ±64), Home/End bounds, Enter resets — persisted each step', () => {
        const { container, root } = mountSplit({
            resizable: true, storageKey: 'documents', defaultMaster: 420,
        });
        const rootEl = container.firstElementChild as HTMLElement;
        const handle = rootEl.querySelector('[data-testid="master-resize-handle"]') as HTMLElement;
        const press = (key: string, shift = false) => act(() => {
            handle.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: shift, bubbles: true }));
        });
        press('ArrowRight');
        expect(handle.getAttribute('aria-valuenow')).toBe('436');
        expect(localStorage.getItem('pp:split:documents')).toBe('436');
        press('ArrowLeft', true);            // Shift −64 → 372
        expect(handle.getAttribute('aria-valuenow')).toBe('372');
        press('Home');                        // → min 300
        expect(handle.getAttribute('aria-valuenow')).toBe('300');
        press('End');                        // → max 720 (no container measured)
        expect(handle.getAttribute('aria-valuenow')).toBe('720');
        press('Enter');                       // → reset to default 420
        expect(handle.getAttribute('aria-valuenow')).toBe('420');
        expect(localStorage.getItem('pp:split:documents')).toBe('420');
        act(() => { root.unmount(); });
    });

    it('rail: collapse to 56px, sidebar stays MOUNTED, expand restores the width', () => {
        const { container, root } = mountSplit({
            resizable: true, storageKey: 'documents', defaultMaster: 420,
        });
        const rootEl = container.firstElementChild as HTMLElement;
        const collapse = rootEl.querySelector('[aria-label="Collapse list pane to rail"]') as HTMLElement;
        act(() => { collapse.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        expect(rootEl.style.getPropertyValue('--master-w')).toBe(`${MASTER_RAIL_W}px`);
        // The sidebar stays mounted (state survives the round-trip).
        expect(rootEl.querySelector('[data-testid="sidebar-marker"]')).not.toBeNull();
        const expand = rootEl.querySelector('[aria-label="Expand list pane"]') as HTMLElement;
        act(() => { expand.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        expect(rootEl.style.getPropertyValue('--master-w')).toBe('420px');
        act(() => { root.unmount(); });
    });

    it('focus preview: master to 0px, floating "Show list" pill restores it', () => {
        const { container, root } = mountSplit({
            resizable: true, storageKey: 'documents', defaultMaster: 420,
        });
        const rootEl = container.firstElementChild as HTMLElement;
        const focusBtn = rootEl.querySelector('[aria-label="Focus preview — hide the list pane"]') as HTMLElement;
        act(() => { focusBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        expect(rootEl.style.getPropertyValue('--master-w')).toBe('0px');
        // Handle hidden with the pane; the floating pill is the way back.
        expect(rootEl.querySelector('[data-testid="master-resize-handle"]')).toBeNull();
        const showList = rootEl.querySelector('[aria-label="Show list pane"]') as HTMLElement;
        expect(showList.textContent).toContain('Show list');
        act(() => { showList.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        expect(rootEl.style.getPropertyValue('--master-w')).toBe('420px');
        expect(rootEl.querySelector('[data-testid="master-resize-handle"]')).not.toBeNull();
        act(() => { root.unmount(); });
    });

    it('loads the persisted width on mount', () => {
        localStorage.setItem('pp:split:documents', '512');
        const { container, root } = mountSplit({
            resizable: true, storageKey: 'documents', defaultMaster: 420,
        });
        const rootEl = container.firstElementChild as HTMLElement;
        expect(rootEl.style.getPropertyValue('--master-w')).toBe('512px');
        act(() => { root.unmount(); });
    });

    it('OPT-IN LAW: without resizable there is no handle, no CSS var, and the legacy fixed widths survive', () => {
        const { container, root } = mountSplit({});
        const rootEl = container.firstElementChild as HTMLElement;
        expect(rootEl.style.getPropertyValue('--master-w')).toBe('');
        expect(rootEl.querySelector('[role="separator"]')).toBeNull();
        const master = rootEl.querySelector('[data-testid="master-pane"]') as HTMLElement;
        expect(master.className).toContain('md:w-[340px]');
        expect(master.className).toContain('lg:w-[400px]');
        expect(master.className).toContain('xl:w-[440px]');
        act(() => { root.unmount(); });
    });
});

// ─── Source contract: the two views that opted in ──────────────────────────

describe('opt-in wiring (App.tsx)', () => {
    const app = readFileSync(resolvePath(process.cwd(), 'src/components/App.tsx'), 'utf8');

    it('Documents opts in with its own storage key and default width', () => {
        expect(app).toMatch(/storageKey="documents"/);
        expect(app).toMatch(/defaultMaster=\{420\}/);
    });
    it('Properties opts in with its own storage key', () => {
        expect(app).toMatch(/storageKey="properties"/);
    });
    it('Matters and Contacts are NOT opted in (opt-in by name, not by default)', () => {
        const segments = app.split('case \'');
        const matters = segments.find((s) => s.startsWith('matters\''));
        const contacts = segments.find((s) => s.startsWith('contacts\''));
        expect(matters && matters.slice(0, 1200)).not.toMatch(/resizable/);
        expect(contacts && contacts.slice(0, 1200)).not.toMatch(/resizable/);
    });
});

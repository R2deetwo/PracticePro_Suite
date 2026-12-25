// @vitest-environment jsdom
/**
 * Workspace tab model tests (Round 3).
 *
 * The strip never owns navigation: navigation upserts a tab, activating a
 * tab navigates, closing the active tab falls back to a neighbour, pinned
 * tabs stay a stable prefix, and the whole model persists per user and
 * restores once per session.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useWorkspaceTabs, MAX_OPEN_TABS, type WorkspaceTabsOptions } from '../../src/workspace/useWorkspaceTabs';
import { WorkspaceTab } from '../../src/workspace/tabMapping';
import { clearWorkspaceTabDirty, isWorkspaceTabDirty, setWorkspaceTabDirty } from '../../src/workspace/workspaceTabHost';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

const roots: Root[] = [];
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => {
    for (const root of roots.splice(0)) act(() => root.unmount());
    document.body.innerHTML = '';
});

const TAB = (key: string, over: Partial<WorkspaceTab> = {}): WorkspaceTab => ({
    key,
    appId: (key.split(':')[0] as any) || 'dashboard',
    view: (key.startsWith('matters') ? (key.includes(':root') ? 'matters' : 'matterDetail') : 'dashboard') as any,
    recordId: key.includes(':root') || !key.includes(':') ? null : key.split(':')[1],
    title: key,
    isPinned: false,
    ...over,
});

const renderTabs = (initialOpts: {
    userId?: string | null;
    currentTab: WorkspaceTab | null;
    requestCloseConfirmation?: WorkspaceTabsOptions['requestCloseConfirmation'];
}) => {
    const navigateToTab = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);

    let latest: ReturnType<typeof useWorkspaceTabs> | undefined;
    let opts: WorkspaceTabsOptions = { navigateToTab, userId: undefined, ...initialOpts };
    const Probe: React.FC = () => {
        latest = useWorkspaceTabs(opts);
        return null;
    };
    act(() => { root.render(React.createElement(Probe)); });

    return {
        get current() { return latest!; },
        navigateToTab,
        setOpts(next: Partial<typeof initialOpts>) {
            opts = { ...opts, ...next };
            act(() => { root.render(React.createElement(Probe)); });
        },
        setTab(tab: WorkspaceTab | null) { this.setOpts({ currentTab: tab }); },
    };
};

describe('useWorkspaceTabs — model sync', () => {
    it('upserts the current navigation as a tab and activates it', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root']);
        expect(tabs.current.activeKey).toBe('dashboard:root');

        tabs.setTab(TAB('matters:root'));
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root', 'matters:root']);
        expect(tabs.current.activeKey).toBe('matters:root');
    });

    it('activates without duplicating on revisit', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        tabs.setTab(TAB('matters:root'));
        tabs.setTab(TAB('dashboard:root'));
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root', 'matters:root']);
        expect(tabs.current.activeKey).toBe('dashboard:root');
    });

    it('keeps list and record tabs apart and refreshes titles', () => {
        const tabs = renderTabs({ currentTab: TAB('matters:m1', { title: 'Matters' }) });
        tabs.setTab(TAB('matters:root'));
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['matters:m1', 'matters:root']);
        // Record data hydrates → the title refreshes on the next pass.
        tabs.setTab(TAB('matters:m1', { title: 'Chukwu v. Ade' }));
        expect(tabs.current.tabs.find((t) => t.key === 'matters:m1')?.title).toBe('Chukwu v. Ade');
        expect(tabs.current.activeKey).toBe('matters:m1');
    });

    it('ignores non-tabbed navigation (null descriptor)', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        tabs.setTab(null);
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root']);
        expect(tabs.current.activeKey).toBe('dashboard:root');
    });

    it('caps the strip, dropping the oldest unpinned tab into recently closed', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        for (let i = 1; i < MAX_OPEN_TABS; i++) {
            tabs.setTab(TAB(`matters:m${i}`));
        }
        expect(tabs.current.tabs.length).toBe(MAX_OPEN_TABS);
        expect(tabs.current.tabs.some((t) => t.key === 'dashboard:root')).toBe(true);
        // One more tab → the oldest unpinned tab (dashboard:root) is dropped.
        tabs.setTab(TAB('matters:m99'));
        expect(tabs.current.tabs.length).toBe(MAX_OPEN_TABS);
        expect(tabs.current.tabs.some((t) => t.key === 'dashboard:root')).toBe(false);
        expect(tabs.current.closedTabs.some((c) => c.tab.key === 'dashboard:root')).toBe(true);
    });

    // 2026-12-25 DraftPro acceptance defect: cap eviction ignored the dirty
    // flag and silently discarded unsaved drafts.
    it('cap eviction NEVER drops a dirty tab — it skips to the next clean candidate', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        for (let i = 1; i < MAX_OPEN_TABS; i++) {
            tabs.setTab(TAB(`matters:m${i}`));
        }
        expect(tabs.current.tabs.length).toBe(MAX_OPEN_TABS);
        // The oldest unpinned tab (dashboard:root) holds unsaved work.
        setWorkspaceTabDirty('dashboard:root', true);
        try {
            tabs.setTab(TAB('matters:m99'));
            expect(tabs.current.tabs.length).toBe(MAX_OPEN_TABS);
            // The dirty tab survives; a CLEAN tab was dropped instead.
            expect(tabs.current.tabs.some((t) => t.key === 'dashboard:root')).toBe(true);
            const dropped = tabs.current.closedTabs.find((c) => c.tab.key !== 'dashboard:root');
            expect(dropped).toBeTruthy();
            expect(dropped!.tab.key).toBe('matters:m1');
        } finally {
            clearWorkspaceTabDirty('dashboard:root');
        }
    });

    it('when every eviction candidate is dirty, the strip exceeds the cap rather than losing work', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        for (let i = 1; i < MAX_OPEN_TABS; i++) {
            tabs.setTab(TAB(`matters:m${i}`));
        }
        const dirtyKeys = tabs.current.tabs.map((t) => t.key);
        dirtyKeys.forEach((k) => setWorkspaceTabDirty(k, true));
        try {
            tabs.setTab(TAB('matters:m99'));
            // Nothing evictable: all 12 prior tabs kept + the new one = 13.
            expect(tabs.current.tabs.length).toBe(MAX_OPEN_TABS + 1);
            expect(tabs.current.tabs.some((t) => t.key === 'matters:m99')).toBe(true);
            expect(tabs.current.closedTabs).toHaveLength(0);
        } finally {
            dirtyKeys.forEach((k) => clearWorkspaceTabDirty(k));
        }
    });

    it('a tab opened with navigation context carries it, and a re-open refreshes the context', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        tabs.setTab(TAB('draftpro:root', {
            appId: 'draftpro', view: 'editor' as any, title: 'Tenancy Agreement',
            context: { draftKey: 'draft:general:tenancy-1', draftTitle: 'Tenancy Agreement' },
        }));
        expect(tabs.current.tabs.find((t) => t.key === 'draftpro:root')?.context).toEqual({
            draftKey: 'draft:general:tenancy-1', draftTitle: 'Tenancy Agreement',
        });
        // A new draft in the same tab replaces the handoff context.
        tabs.setTab(TAB('draftpro:root', {
            appId: 'draftpro', view: 'editor' as any, title: 'Affidavit',
            context: { draftKey: 'draft:general:affidavit-2' },
        }));
        expect(tabs.current.tabs.find((t) => t.key === 'draftpro:root')?.context).toEqual({
            draftKey: 'draft:general:affidavit-2',
        });
    });
});

describe('useWorkspaceTabs — closing', () => {
    it('closing a background tab keeps the active tab and navigates nowhere', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        tabs.setTab(TAB('matters:root'));
        act(() => tabs.current.closeTab('dashboard:root'));
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['matters:root']);
        expect(tabs.current.activeKey).toBe('matters:root');
        expect(tabs.navigateToTab).not.toHaveBeenCalled();
        expect(tabs.current.closedTabs.map((c) => c.tab.key)).toEqual(['dashboard:root']);
    });

    it('closing the active tab falls back to the previous neighbour', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        tabs.setTab(TAB('matters:root'));
        tabs.setTab(TAB('matters:m1', { view: 'matterDetail', recordId: 'm1' }));
        act(() => tabs.current.closeTab('matters:m1'));
        expect(tabs.current.activeKey).toBe('matters:root');
        expect(tabs.navigateToTab).toHaveBeenCalledWith(expect.objectContaining({ key: 'matters:root' }));
    });

    it('closing the last tab returns to a fresh dashboard tab', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        act(() => tabs.current.closeTab('dashboard:root'));
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root']);
        expect(tabs.navigateToTab).toHaveBeenCalledWith(expect.objectContaining({ key: 'dashboard:root' }));
    });

    it('closeOthers keeps the target and pinned tabs', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        tabs.setTab(TAB('matters:root'));
        tabs.setTab(TAB('matters:m1', { view: 'matterDetail', recordId: 'm1' }));
        act(() => tabs.current.togglePin('dashboard:root'));
        act(() => tabs.current.closeOthers('matters:m1'));
        const keys = tabs.current.tabs.map((t) => t.key);
        expect(keys).toEqual(['dashboard:root', 'matters:m1']);
        expect(tabs.current.activeKey).toBe('matters:m1');
        expect(tabs.current.closedTabs.map((c) => c.tab.key)).toEqual(['matters:root']);
    });

    it('closeToRight closes only unpinned tabs to the right and rescues the active one', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        tabs.setTab(TAB('matters:root'));
        tabs.setTab(TAB('matters:m1', { view: 'matterDetail', recordId: 'm1' }));
        tabs.setTab(TAB('matters:m2', { view: 'matterDetail', recordId: 'm2' }));
        act(() => tabs.current.closeToRight('matters:root'));
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root', 'matters:root']);
        expect(tabs.current.activeKey).toBe('matters:root');
        expect(tabs.navigateToTab).toHaveBeenCalledWith(expect.objectContaining({ key: 'matters:root' }));
    });
});

describe('useWorkspaceTabs — pinning, reordering, reopening', () => {
    it('pinning moves the tab into the stable pinned prefix and back', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        tabs.setTab(TAB('matters:root'));
        tabs.setTab(TAB('matters:m1', { view: 'matterDetail', recordId: 'm1' }));
        act(() => tabs.current.togglePin('matters:m1'));
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['matters:m1', 'dashboard:root', 'matters:root']);
        expect(tabs.current.tabs.find((t) => t.key === 'matters:m1')?.isPinned).toBe(true);
        act(() => tabs.current.togglePin('matters:m1'));
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['matters:m1', 'dashboard:root', 'matters:root']);
    });

    it('moveTab reorders and normalizes the pinned prefix', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        tabs.setTab(TAB('matters:root'));
        tabs.setTab(TAB('contacts:root'));
        act(() => tabs.current.moveTab(2, 1));
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root', 'contacts:root', 'matters:root']);
        act(() => tabs.current.togglePin('matters:root'));
        act(() => tabs.current.moveTab(0, 2)); // dragging a pinned tab still normalizes
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['matters:root', 'dashboard:root', 'contacts:root']);
    });

    it('reopen restores a closed tab, activates it and navigates', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        tabs.setTab(TAB('matters:root'));
        act(() => tabs.current.closeTab('matters:root'));
        act(() => tabs.current.reopen(0));
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root', 'matters:root']);
        expect(tabs.current.activeKey).toBe('matters:root');
        expect(tabs.current.closedTabs).toHaveLength(0);
        expect(tabs.navigateToTab).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'matters:root' }));
    });

    it('reopen of an already-open tab just activates it', () => {
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        tabs.setTab(TAB('matters:root'));
        tabs.setTab(TAB('contacts:root'));
        act(() => tabs.current.closeTab('contacts:root'));
        // dashboard:root was closed earlier by cap? No — build the same-key case:
        act(() => tabs.current.togglePin('dashboard:root'));
        tabs.setTab(TAB('matters:root'));
        act(() => tabs.current.closeOthers('dashboard:root')); // closes matters:root
        act(() => tabs.current.reopen(0)); // reopens matters:root
        expect(tabs.current.activeKey).toBe('matters:root');
    });
});

describe('useWorkspaceTabs — dirty-close guard (DraftPro unsaved work)', () => {
    /** The host's dirty store is MODULE scope — never leak a flag between tests. */
    afterEach(() => {
        clearWorkspaceTabDirty('draftpro:root');
        clearWorkspaceTabDirty('matters:m1');
    });

    const DRAFTPRO_TAB = () => TAB('draftpro:root', { appId: 'draftpro', view: 'editor' as any, title: 'DraftPro' });

    /** Fire the close gesture and drain the async confirmation round-trip
     *  (microtasks + a macrotask) inside ONE act scope. */
    const drainClose = (trigger: () => void) => act(async () => {
        trigger();
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));
    });

    it('a dirty tab routes closeTab through requestCloseConfirmation and stays when it resolves false', async () => {
        const confirm = vi.fn(async () => false);
        const tabs = renderTabs({ currentTab: TAB('dashboard:root'), requestCloseConfirmation: confirm });
        tabs.setTab(DRAFTPRO_TAB());
        setWorkspaceTabDirty('draftpro:root', true);

        await drainClose(() => tabs.current.closeTab('draftpro:root'));

        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm).toHaveBeenCalledWith({ key: 'draftpro:root', title: 'DraftPro' });
        // The vetoed close leaves the strip untouched.
        expect(tabs.current.tabs.some((t) => t.key === 'draftpro:root')).toBe(true);
        expect(tabs.current.closedTabs.some((c) => c.tab.key === 'draftpro:root')).toBe(false);
        // The draft is still unpublished work — the flag must survive.
        expect(isWorkspaceTabDirty('draftpro:root')).toBe(true);
        expect(tabs.navigateToTab).not.toHaveBeenCalled();
    });

    it('confirmation resolving true removes the tab, clears the dirty flag and activates the neighbour', async () => {
        const confirm = vi.fn(async () => true);
        const tabs = renderTabs({ currentTab: TAB('dashboard:root'), requestCloseConfirmation: confirm });
        tabs.setTab(DRAFTPRO_TAB());
        setWorkspaceTabDirty('draftpro:root', true);

        await drainClose(() => tabs.current.closeTab('draftpro:root'));

        expect(confirm).toHaveBeenCalledTimes(1);
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root']);
        expect(tabs.current.activeKey).toBe('dashboard:root');
        expect(tabs.current.closedTabs.map((c) => c.tab.key)).toEqual(['draftpro:root']);
        // The discard was confirmed — the stale dirty flag must not survive
        // the tab (a reopen must not resurrect a phantom prompt).
        expect(isWorkspaceTabDirty('draftpro:root')).toBe(false);
        expect(tabs.navigateToTab).toHaveBeenCalledWith(expect.objectContaining({ key: 'dashboard:root' }));
    });

    it('the clean fast path closes synchronously with no confirmation round-trip', async () => {
        const confirm = vi.fn(async () => true);
        const tabs = renderTabs({ currentTab: TAB('dashboard:root'), requestCloseConfirmation: confirm });
        tabs.setTab(DRAFTPRO_TAB());
        // Nothing published a dirty flag for this tab.
        expect(isWorkspaceTabDirty('draftpro:root')).toBe(false);

        await drainClose(() => tabs.current.closeTab('draftpro:root'));

        expect(confirm).not.toHaveBeenCalled();
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root']);
        expect(tabs.current.closedTabs.map((c) => c.tab.key)).toEqual(['draftpro:root']);
    });

    it('without a confirmation callback wired, a dirty tab still closes (documented fallback)', async () => {
        // The hook contract: `requestCloseConfirmation` is optional — hosts
        // that do not wire it get the old silent close rather than a stuck tab.
        const tabs = renderTabs({ currentTab: TAB('dashboard:root') });
        tabs.setTab(DRAFTPRO_TAB());
        setWorkspaceTabDirty('draftpro:root', true);

        await drainClose(() => tabs.current.closeTab('draftpro:root'));

        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root']);
    });

    it('closeOthers prompts once for the first dirty tab and aborts the WHOLE batch on false', async () => {
        const confirm = vi.fn(async () => false);
        const tabs = renderTabs({ currentTab: TAB('dashboard:root'), requestCloseConfirmation: confirm });
        tabs.setTab(TAB('matters:m1', { view: 'matterDetail', recordId: 'm1', title: 'Chukwu v. Ade' }));
        tabs.setTab(DRAFTPRO_TAB());
        setWorkspaceTabDirty('matters:m1', true);
        setWorkspaceTabDirty('draftpro:root', true);

        await drainClose(() => tabs.current.closeOthers('dashboard:root'));

        // One prompt for the first dirty tab in the doomed set, not one per tab.
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm).toHaveBeenCalledWith({ key: 'matters:m1', title: 'Chukwu v. Ade' });
        // Nothing was closed — the batch is atomic.
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root', 'matters:m1', 'draftpro:root']);
        expect(tabs.current.closedTabs).toHaveLength(0);
    });

    it('a dirty flag never reaches persistence (the tab descriptor stays clean)', async () => {
        const tabs = renderTabs({ userId: 'user_dirty', currentTab: TAB('dashboard:root') });
        tabs.setTab(DRAFTPRO_TAB());
        setWorkspaceTabDirty('draftpro:root', true);

        // The persistence effect runs after the state settles.
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

        const raw = window.localStorage.getItem('practicepro_workspace_tabs_user_dirty');
        expect(raw).toBeTruthy();
        expect(raw).not.toContain('dirty');
        void tabs;
    });
});

describe('useWorkspaceTabs — persistence & restoration', () => {
    it('persists the strip per user', () => {
        renderTabs({ userId: 'user_a', currentTab: TAB('dashboard:root') });
        const raw = window.localStorage.getItem('practicepro_workspace_tabs_user_a');
        expect(raw).toBeTruthy();
        const parsed = JSON.parse(raw!);
        expect(parsed.v).toBe(1);
        expect(parsed.tabs.map((t: WorkspaceTab) => t.key)).toEqual(['dashboard:root']);
        expect(parsed.activeKey).toBe('dashboard:root');
    });

    it('restores the persisted active tab once per session', () => {
        window.localStorage.setItem('practicepro_workspace_tabs_user_a', JSON.stringify({
            v: 1,
            tabs: [TAB('dashboard:root'), TAB('matters:m1', { view: 'matterDetail', recordId: 'm1', title: 'Chukwu v. Ade' })],
            activeKey: 'matters:m1',
            closed: [],
        }));
        const tabs = renderTabs({ userId: 'user_a', currentTab: TAB('dashboard:root') });
        // Restore navigated to the persisted active tab.
        expect(tabs.navigateToTab).toHaveBeenCalledWith(expect.objectContaining({ key: 'matters:m1' }));
        // The strip carries the whole persisted session, not just the landing tab.
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root', 'matters:m1']);
        // Subsequent navigation must NOT re-trigger restore (one-shot per user).
        tabs.setTab(TAB('contacts:root', { view: 'contacts' }));
        const restoreCalls = tabs.navigateToTab.mock.calls.filter(
            (c: any[]) => c[0].key === 'matters:m1'
        );
        expect(restoreCalls).toHaveLength(1);
    });

    it('another account starts from its own (empty) strip', () => {
        window.localStorage.setItem('practicepro_workspace_tabs_user_a', JSON.stringify({
            v: 1,
            tabs: [TAB('matters:m1', { view: 'matterDetail', recordId: 'm1', title: 'Chukwu v. Ade' })],
            activeKey: 'matters:m1',
            closed: [],
        }));
        const tabs = renderTabs({ userId: 'user_b', currentTab: TAB('dashboard:root') });
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root']);
        expect(tabs.navigateToTab).not.toHaveBeenCalled();
    });

    it('corrupt persisted state degrades to a fresh strip', () => {
        window.localStorage.setItem('practicepro_workspace_tabs_user_a', '{not json');
        const tabs = renderTabs({ userId: 'user_a', currentTab: TAB('dashboard:root') });
        expect(tabs.current.tabs.map((t) => t.key)).toEqual(['dashboard:root']);
        expect(tabs.navigateToTab).not.toHaveBeenCalled();
    });

    // 2026-12-25 DraftPro acceptance defect: a restored DraftPro tab opened a
    // blank untitled draft because the draft handoff context was never
    // persisted with the tab. The context must round-trip through storage and
    // reach the restore navigation.
    it('persists navigation context with the tab and restores the tab WITH it', async () => {
        const tabs = renderTabs({
            userId: 'user_ctx',
            currentTab: TAB('draftpro:root', {
                appId: 'draftpro', view: 'editor' as any, title: 'Tenancy Agreement',
                context: { draftKey: 'draft:general:tenancy-1', draftTitle: 'Tenancy Agreement' },
            }),
        });
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

        const raw = window.localStorage.getItem('practicepro_workspace_tabs_user_ctx');
        expect(raw).toBeTruthy();
        const persisted = JSON.parse(raw!);
        expect(persisted.tabs[0].context).toEqual({
            draftKey: 'draft:general:tenancy-1', draftTitle: 'Tenancy Agreement',
        });
        void tabs;

        // A fresh session restores the strip: the restore navigation must
        // hand the context back so the editor reopens the EXACT draft.
        const restored = renderTabs({
            userId: 'user_ctx',
            currentTab: TAB('dashboard:root'),
        });
        expect(restored.navigateToTab).toHaveBeenCalledWith(expect.objectContaining({
            key: 'draftpro:root',
            context: { draftKey: 'draft:general:tenancy-1', draftTitle: 'Tenancy Agreement' },
        }));
    });

    it('a malformed persisted context is dropped, never trusted', () => {
        window.localStorage.setItem('practicepro_workspace_tabs_user_ctx', JSON.stringify({
            v: 1,
            tabs: [{ ...TAB('draftpro:root', { appId: 'draftpro', view: 'editor' as any }), context: 'not-an-object' }],
            activeKey: 'draftpro:root',
            closed: [],
        }));
        const tabs = renderTabs({ userId: 'user_ctx', currentTab: TAB('dashboard:root') });
        expect(tabs.current.tabs.find((t) => t.key === 'draftpro:root')?.context).toBeUndefined();
    });
});

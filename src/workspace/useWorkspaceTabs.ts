/**
 * useWorkspaceTabs — the Modern Workspace tab model (Round 3).
 *
 * One tab per open context: an app root (`matters:root`) or a single
 * record (`matters:m1`). The strip is a model of the user's session, and
 * the model — never the strip — owns navigation: activating a tab calls
 * the app's own `navigateTo`, and navigation upserts/activates a tab.
 *
 * Round 3 additions over Round 2:
 *   - record-level tabs (detail views get their own tab),
 *   - pinning (pinned tabs are a stable prefix and survive capping),
 *   - drag-and-drop reordering,
 *   - close / close-others / close-to-right with recently-closed restore,
 *   - per-user persistence + context restoration after reload/login.
 *
 * Persistence is per-user localStorage (guardrail 1: no schema change).
 * A corrupt or absent value simply yields a fresh strip; nothing here can
 * break navigation. The strip never keeps views mounted — activating a
 * tab navigates, exactly like the Classic sidebar.
 */
import React from 'react';
import { ClosedTab, normalizeTabOrder, WorkspaceTab } from './tabMapping';
import { clearWorkspaceTabDirty, isWorkspaceTabDirty } from './workspaceTabHost';

const MAX_OPEN_TABS = 12;
const MAX_CLOSED_TABS = 8;

export { MAX_OPEN_TABS, MAX_CLOSED_TABS };

interface PersistedTabState {
  v: 1;
  tabs: WorkspaceTab[];
  activeKey: string | null;
  closed: ClosedTab[];
}

const TABS_KEY_PREFIX = 'practicepro_workspace_tabs_';

/**
 * The neutral landing tab — closing the LAST open tab returns here rather
 * than leaving the strip empty above orphaned view content.
 */
const DASHBOARD_TAB: WorkspaceTab = {
  key: 'dashboard:root',
  appId: 'dashboard',
  view: 'dashboard',
  recordId: null,
  title: 'Home',
  isPinned: false,
};

const EMPTY: PersistedTabState = { v: 1, tabs: [], activeKey: null, closed: [] };

const storageKey = (userId?: string | null) => `${TABS_KEY_PREFIX}${userId || 'anonymous'}`;

const loadTabState = (userId?: string | null): PersistedTabState => {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return { ...EMPTY, tabs: [], closed: [] };
    const parsed = JSON.parse(raw) as PersistedTabState;
    if (parsed?.v !== 1 || !Array.isArray(parsed.tabs)) return { ...EMPTY, tabs: [], closed: [] };
    return {
      v: 1,
      tabs: parsed.tabs
        .filter((t) => t && typeof t.key === 'string' && typeof t.view === 'string')
        // Persisted contexts ride the tab (DraftPro draft handoff). Only plain
        // objects survive — anything else is dropped, never trusted.
        .map((t) => (t.context && typeof t.context === 'object' && !Array.isArray(t.context)
          ? t
          : (({ context: _dropped, ...rest }) => rest)(t))),
      activeKey: typeof parsed.activeKey === 'string' ? parsed.activeKey : null,
      closed: Array.isArray(parsed.closed) ? parsed.closed.slice(0, MAX_CLOSED_TABS) : [],
    };
  } catch {
    return { ...EMPTY, tabs: [], closed: [] };
  }
};

const saveTabState = (userId: string | null | undefined, state: PersistedTabState) => {
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(state));
  } catch {
    /* storage unavailable — tab state is session-only */
  }
};

export type { ClosedTab };

export interface WorkspaceTabsOptions {
  userId: string | null | undefined;
  /** Descriptor for the CURRENT navigation (null for non-tabbed views). */
  currentTab: WorkspaceTab | null;
  /** Navigate to a tab (view + selectedId). The ONLY way a tab activates. */
  navigateToTab: (tab: WorkspaceTab) => void;
  /**
   * Confirm closing a tab that holds unsaved work (DraftPro publishes its
   * dirty flag through the workspace tab host). Returning false aborts the
   * close. Optional — without it, dirty tabs close without a prompt.
   */
  requestCloseConfirmation?: (tab: { key: string; title: string }) => Promise<boolean>;
}

export interface WorkspaceTabsResult {
  tabs: WorkspaceTab[];
  activeKey: string | null;
  closedTabs: ClosedTab[];
  closeTab: (key: string) => void;
  closeOthers: (key: string) => void;
  closeToRight: (key: string) => void;
  togglePin: (key: string) => void;
  moveTab: (fromIndex: number, toIndex: number) => void;
  reopen: (index: number) => void;
  /** Insert a tab WITHOUT activating it (packet multi-document opening). */
  openBackgroundTab: (tab: WorkspaceTab) => void;
}

export function useWorkspaceTabs({ userId, currentTab, navigateToTab, requestCloseConfirmation }: WorkspaceTabsOptions): WorkspaceTabsResult {
  const [state, setState] = React.useState<PersistedTabState>(() => loadTabState(userId));
  const stateRef = React.useRef(state);
  stateRef.current = state;
  const restoredFor = React.useRef<string | null>(null);

  // Re-hydrate when the signed-in account changes.
  React.useEffect(() => {
    setState(loadTabState(userId));
  }, [userId]);

  // Context restoration — once per user per session, return to the tab the
  // user actually had open. Runs only when a navigation context exists so
  // the restore navigation cannot fight the shell's boot sequence.
  React.useEffect(() => {
    const userKey = userId || 'anonymous';
    if (restoredFor.current === userKey) return;
    if (!currentTab) return;
    restoredFor.current = userKey;
    const persisted = loadTabState(userId);
    const target = persisted.activeKey
      ? persisted.tabs.find((t) => t.key === persisted.activeKey)
      : undefined;
    if (target && target.key !== currentTab.key) navigateToTab(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, currentTab?.key]);

  // Navigation → model: upsert the current tab and activate it.
  React.useEffect(() => {
    if (!currentTab) return;
    setState((prev) => {
      const existing = prev.tabs.find((t) => t.key === currentTab.key);
      if (existing) {
        // Refresh the title (record data can hydrate after restore) and the
        // navigation context (a re-opened DraftPro tab carries its new draft
        // handoff), then activate. No-op when nothing changed to avoid churn.
        const titleChanged = existing.title !== currentTab.title;
        const contextChanged = (currentTab.context ?? null) !== (existing.context ?? null);
        const alreadyActive = prev.activeKey === currentTab.key;
        if (!titleChanged && !contextChanged && alreadyActive) return prev;
        return {
          ...prev,
          tabs: prev.tabs.map((t) => (t.key === currentTab.key
            ? { ...t, title: currentTab.title, ...(currentTab.context ? { context: currentTab.context } : {}) }
            : t)),
          activeKey: currentTab.key,
        };
      }
      let tabs = normalizeTabOrder([
        ...prev.tabs,
        { ...currentTab, isPinned: false },
      ]);
      let closed = prev.closed.filter((c) => c.tab.key !== currentTab.key);
      // Cap open tabs: drop the OLDEST unpinned non-active CLEAN tab first
      // (the stalest context; the user can always reopen it). A tab holding
      // unsaved work is NEVER evicted silently — if every candidate is dirty
      // the strip simply exceeds the cap for this navigation (2026-12-25
      // DraftPro acceptance defect: cap eviction discarded unsaved drafts).
      while (tabs.length > MAX_OPEN_TABS) {
        const dropIdx = [...tabs.keys()].find((i) =>
          !tabs[i].isPinned && tabs[i].key !== currentTab.key && !isWorkspaceTabDirty(tabs[i].key));
        if (dropIdx === undefined) break;
        const [dropped] = tabs.splice(dropIdx, 1);
        closed = [{ tab: dropped, closedAt: Date.now() }, ...closed].slice(0, MAX_CLOSED_TABS);
      }
      return { ...prev, tabs, activeKey: currentTab.key, closed };
    });
  }, [currentTab?.key, currentTab?.title]);

  // ── Close guards ──────────────────────────────────────────────────────
  // A tab that published a dirty flag (DraftPro: unsaved edits) must not be
  // closed silently. The prompt runs through the shell's existing confirm
  // dialog, so there is ONE unsaved-changes flow in the app.
  const confirmDirtyClose = React.useCallback(async (tabsToClose: WorkspaceTab[]): Promise<boolean> => {
    const dirty = tabsToClose.filter((t) => isWorkspaceTabDirty(t.key));
    if (dirty.length === 0) return true;
    if (!requestCloseConfirmation) return true;
    const ok = await requestCloseConfirmation({ key: dirty[0].key, title: dirty[0].title });
    if (ok) dirty.forEach((t) => clearWorkspaceTabDirty(t.key));
    return ok;
  }, [requestCloseConfirmation]);

  const applyCloseTab = React.useCallback((key: string) => {
    const prev = stateRef.current;
    const idx = prev.tabs.findIndex((t) => t.key === key);
    if (idx === -1) return;
    const dropped = prev.tabs[idx];
    const tabs = prev.tabs.filter((t) => t.key !== key);
    const closed = [{ tab: dropped, closedAt: Date.now() }, ...prev.closed.filter((c) => c.tab.key !== key)]
      .slice(0, MAX_CLOSED_TABS);
    if (prev.activeKey === key) {
      const fallback = tabs[Math.max(0, idx - 1)] ?? tabs[0] ?? DASHBOARD_TAB;
      setState({
        ...prev,
        tabs: tabs.length > 0 ? tabs : [DASHBOARD_TAB],
        activeKey: fallback.key,
        closed,
      });
      navigateToTab(fallback);
      return;
    }
    setState({ ...prev, tabs, closed });
  }, [navigateToTab]);

  const closeTab = React.useCallback((key: string) => {
    const target = stateRef.current.tabs.find((t) => t.key === key);
    if (!target) return;
    if (!isWorkspaceTabDirty(key)) {
      applyCloseTab(key);
      return;
    }
    void confirmDirtyClose([target]).then((ok) => {
      if (!ok) return;
      applyCloseTab(key);
    });
  }, [applyCloseTab, confirmDirtyClose]);

  const applyCloseOthers = React.useCallback((key: string) => {
    const prev = stateRef.current;
    const target = prev.tabs.find((t) => t.key === key);
    if (!target) return;
    const kept = prev.tabs.filter((t) => t.key === key || t.isPinned);
    const dropped = prev.tabs.filter((t) => t.key !== key && !t.isPinned);
    const closed = [...dropped.map((tab) => ({ tab, closedAt: Date.now() })), ...prev.closed]
      .slice(0, MAX_CLOSED_TABS);
    setState({ ...prev, tabs: kept, activeKey: key, closed });
    if (prev.activeKey !== key) navigateToTab(target);
  }, [navigateToTab]);

  const closeOthers = React.useCallback((key: string) => {
    const doomed = stateRef.current.tabs.filter((t) => t.key !== key && !t.isPinned);
    if (doomed.length === 0) return;
    // Fast path: nothing is dirty, so apply synchronously (no confirm round-trip).
    if (!doomed.some((t) => isWorkspaceTabDirty(t.key))) {
      applyCloseOthers(key);
      return;
    }
    void confirmDirtyClose(doomed).then((ok) => {
      if (ok) applyCloseOthers(key);
    });
  }, [applyCloseOthers, confirmDirtyClose]);

  const applyCloseToRight = React.useCallback((key: string) => {
    const prev = stateRef.current;
    const idx = prev.tabs.findIndex((t) => t.key === key);
    if (idx === -1) return;
    const doomed = prev.tabs.slice(idx + 1).filter((t) => !t.isPinned);
    if (doomed.length === 0) return;
    const doomedKeys = new Set(doomed.map((t) => t.key));
    const tabs = prev.tabs.filter((t) => !doomedKeys.has(t.key));
    const closed = [...doomed.map((tab) => ({ tab, closedAt: Date.now() })), ...prev.closed]
      .slice(0, MAX_CLOSED_TABS);
    const wasActive = prev.activeKey ? doomedKeys.has(prev.activeKey) : false;
    setState({ ...prev, tabs, activeKey: wasActive ? key : prev.activeKey, closed });
    if (wasActive) navigateToTab(prev.tabs[idx]);
  }, [navigateToTab]);

  const closeToRight = React.useCallback((key: string) => {
    const prev = stateRef.current;
    const idx = prev.tabs.findIndex((t) => t.key === key);
    if (idx === -1) return;
    const doomed = prev.tabs.slice(idx + 1).filter((t) => !t.isPinned);
    if (doomed.length === 0) return;
    // Fast path: nothing is dirty, so apply synchronously (no confirm round-trip).
    if (!doomed.some((t) => isWorkspaceTabDirty(t.key))) {
      applyCloseToRight(key);
      return;
    }
    void confirmDirtyClose(doomed).then((ok) => {
      if (ok) applyCloseToRight(key);
    });
  }, [applyCloseToRight, confirmDirtyClose]);

  const togglePin = React.useCallback((key: string) => {
    setState((prev) => ({
      ...prev,
      tabs: normalizeTabOrder(
        prev.tabs.map((t) => (t.key === key ? { ...t, isPinned: !t.isPinned } : t))
      ),
    }));
  }, []);

  const moveTab = React.useCallback((fromIndex: number, toIndex: number) => {
    setState((prev) => {
      if (
        fromIndex === toIndex ||
        fromIndex < 0 || toIndex < 0 ||
        fromIndex >= prev.tabs.length || toIndex >= prev.tabs.length
      ) return prev;
      const next = [...prev.tabs];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return { ...prev, tabs: normalizeTabOrder(next) };
    });
  }, []);

  const reopen = React.useCallback((index: number) => {
    const prev = stateRef.current;
    const entry = prev.closed[index];
    if (!entry) return;
    const closed = prev.closed.filter((_, i) => i !== index);
    const open = prev.tabs.find((t) => t.key === entry.tab.key);
    if (open) {
      setState({ ...prev, closed, activeKey: open.key });
    } else {
      setState({
        ...prev,
        tabs: normalizeTabOrder([...prev.tabs, { ...entry.tab, isPinned: false }]),
        activeKey: entry.tab.key,
        closed,
      });
    }
    navigateToTab(entry.tab);
  }, [navigateToTab]);

  // Model → persistence (per user, best-effort).
  React.useEffect(() => {
    saveTabState(userId, state);
  }, [userId, state]);

  // ─── Background tab opening (resource-control round, 2026-12-27) ────────
  // Packet multi-document opening: every READY document becomes a tab in the
  // strip WITHOUT activating it — the user stays on the chat screen and
  // clicks a tab when they want it. Insertion reuses the same cap-eviction
  // rule (dirty tabs are never evicted silently) and the same upsert
  // semantics (same key = same tab, duplicate-safe by draftKey).
  const openBackgroundTab = React.useCallback((tab: WorkspaceTab) => {
    setState((prev) => {
      const existing = prev.tabs.find((t) => t.key === tab.key);
      if (existing) {
        const titleChanged = existing.title !== tab.title;
        const contextChanged = (tab.context ?? null) !== (existing.context ?? null);
        if (!titleChanged && !contextChanged) return prev;
        return {
          ...prev,
          tabs: prev.tabs.map((t) => (t.key === tab.key
            ? { ...t, title: tab.title, ...(tab.context ? { context: tab.context } : {}) }
            : t)),
        };
      }
      let tabs = normalizeTabOrder([...prev.tabs, { ...tab, isPinned: false }]);
      let closed = prev.closed;
      while (tabs.length > MAX_OPEN_TABS) {
        const dropIdx = [...tabs.keys()].find((i) =>
          !tabs[i].isPinned && tabs[i].key !== tab.key && !isWorkspaceTabDirty(tabs[i].key));
        if (dropIdx === undefined) break;
        const [dropped] = tabs.splice(dropIdx, 1);
        closed = [{ tab: dropped, closedAt: Date.now() }, ...closed].slice(0, MAX_CLOSED_TABS);
      }
      return { ...prev, tabs, closed, activeKey: prev.activeKey };
    });
  }, []);

  return {
    tabs: state.tabs,
    activeKey: state.activeKey,
    closedTabs: state.closed,
    closeTab,
    closeOthers,
    closeToRight,
    togglePin,
    moveTab,
    reopen,
    openBackgroundTab,
  };
}

export default useWorkspaceTabs;

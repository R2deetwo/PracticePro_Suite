/**
 * useWorkspaceTabs — the Modern Workspace tab model.
 *
 * Round 2 keeps the model deliberately small and predictable: one tab per
 * application, opened in the order the user visits them, closed from the
 * tab strip, and always in sync with the app's existing `navigateTo`
 * navigation (the tab bar never owns navigation — the view does).
 *
 * Record-level tabs, pinning, drag reordering, recently-closed restore and
 * reload persistence arrive in Round 3; this hook is the seam they extend.
 */
import React from 'react';
import { WorkspaceAppId } from './appRegistry';

interface WorkspaceTabsOptions {
  /** The app that owns the current view (derived by the shell). */
  activeAppId: WorkspaceAppId | null;
  /** Navigate to an app's root view. */
  navigateToApp: (id: WorkspaceAppId) => void;
}

interface WorkspaceTabsResult {
  openAppIds: WorkspaceAppId[];
  closeTab: (id: WorkspaceAppId) => void;
  openTab: (id: WorkspaceAppId) => void;
}

export function useWorkspaceTabs({ activeAppId, navigateToApp }: WorkspaceTabsOptions): WorkspaceTabsResult {
  // Seed the strip with the app the user landed on so the first paint
  // already shows the active tab (the effect below keeps it in sync).
  const [openAppIds, setOpenAppIds] = React.useState<WorkspaceAppId[]>(() =>
    activeAppId && activeAppId !== 'dashboard' ? ['dashboard', activeAppId] : ['dashboard']
  );

  // Keep the strip in sync with navigation: whatever app the user is in
  // must have a tab. Existing tabs are never reordered (that is Round 3).
  React.useEffect(() => {
    if (!activeAppId) return;
    setOpenAppIds((prev) => (prev.includes(activeAppId) ? prev : [...prev, activeAppId]));
  }, [activeAppId]);

  const openTab = React.useCallback((id: WorkspaceAppId) => {
    navigateToApp(id);
  }, [navigateToApp]);

  const closeTab = React.useCallback((id: WorkspaceAppId) => {
    setOpenAppIds((prev) => {
      if (!prev.includes(id)) return prev;
      const index = prev.indexOf(id);
      const next = prev.filter((existing) => existing !== id);
      if (id === activeAppId) {
        const fallback = next[Math.max(0, index - 1)] ?? next[0] ?? 'dashboard';
        navigateToApp(fallback);
      }
      return next.length > 0 ? next : ['dashboard'];
    });
  }, [activeAppId, navigateToApp]);

  return { openAppIds, closeTab, openTab };
}

export default useWorkspaceTabs;

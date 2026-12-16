/**
 * WorkspaceTabBar — the Modern Workspace's persistent application tabs.
 *
 * One tab per open application. Clicking a tab navigates to that app's
 * root view; closing removes it and, when the active tab is closed, falls
 * back to the neighbouring tab. The bar derives the active tab from the
 * current view (never from its own click state) so in-app navigation and
 * the tab strip can never disagree.
 *
 * Round 3 adds pinning, drag reordering and recently-closed restore.
 */
import React from 'react';
import { X } from 'lucide-react';
import type { ResolvedWorkspaceApp, WorkspaceAppId } from './appRegistry';

interface WorkspaceTabBarProps {
  apps: ResolvedWorkspaceApp[];
  openAppIds: WorkspaceAppId[];
  activeAppId: WorkspaceAppId | null;
  labelOverrides?: Partial<Record<WorkspaceAppId, string>>;
  onActivate: (id: WorkspaceAppId) => void;
  onClose: (id: WorkspaceAppId) => void;
}

export const WorkspaceTabBar: React.FC<WorkspaceTabBarProps> = ({
  apps, openAppIds, activeAppId, labelOverrides = {}, onActivate, onClose,
}) => {
  const byId = React.useMemo(() => new Map(apps.map((app) => [app.id, app])), [apps]);
  const tabs = openAppIds
    .map((id) => byId.get(id))
    .filter((app): app is ResolvedWorkspaceApp => Boolean(app));

  if (tabs.length === 0) return null;

  return (
    <div
      role="tablist"
      aria-label="Open applications"
      className="flex h-10 items-stretch gap-1 overflow-x-auto border-b border-slate-200/70 dark:border-zinc-800/80 bg-white/60 dark:bg-zinc-900/60 px-2 custom-scrollbar"
    >
      {tabs.map((app) => {
        const isActive = app.id === activeAppId;
        const label = labelOverrides[app.id] ?? app.label;
        return (
          <div
            key={app.id}
            className={`group flex items-center gap-1.5 rounded-t-lg border-b-2 px-3 text-xs font-semibold transition-colors ${
              isActive
                ? 'border-primary-600 text-primary-700 dark:text-primary-300 bg-primary-50/60 dark:bg-primary-950/20'
                : 'border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200 hover:bg-slate-100/70 dark:hover:bg-zinc-800/60'
            }`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-label={`Open ${label}`}
              onClick={() => onActivate(app.id)}
              className="flex h-full items-center gap-1.5 focus:outline-none"
            >
              <span>{label}</span>
            </button>
            <button
              type="button"
              onClick={() => onClose(app.id)}
              aria-label={`Close ${label} tab`}
              className={`flex h-5 w-5 items-center justify-center rounded-md transition-colors ${
                isActive
                  ? 'text-primary-500 hover:bg-primary-100 dark:hover:bg-primary-900/40'
                  : 'text-slate-400 hover:bg-slate-200/70 dark:hover:bg-zinc-700 hover:text-slate-600 dark:hover:text-zinc-300'
              }`}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
};

export default WorkspaceTabBar;

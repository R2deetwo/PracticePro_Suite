/**
 * ModernWorkspaceShell — the Modern presentation layer.
 *
 * Layout:
 *   [icon rail]  [existing Header]
 *                [workspace tab bar]
 *                [the same view content Classic renders]
 *
 * The shell owns navigation chrome only. It does NOT remount, wrap or
 * duplicate any product view: `children` is the exact content node the
 * Classic shell renders, so Convex subscriptions, lazy chunks and view
 * state behave identically in both modes (guardrails 2, 3, 5).
 *
 * The existing Header is reused verbatim — search, notifications, ALOA
 * mic and the account menu keep working; only the Sidebar is replaced by
 * the launcher rail. The Header's sidebar toggle is hidden because there
 * is no sidebar to retract in this mode.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { LayoutGrid, ChevronDown } from 'lucide-react';
import { useUI } from '../contexts/UIContext';
import { useCoreState } from '../contexts/CoreContext';
import { useProduct } from '../contexts/ProductContext';
import type { View } from '../types';
import { formatFirmLegalName } from '../utils/professionalIdentity';
import {
  appForView,
  ResolvedWorkspaceApp,
  WorkspaceAppId,
} from './appRegistry';
import { AppLauncher } from './AppLauncher';
import { APP_ICONS } from './appIcons';
import { WorkspaceTabBar } from './WorkspaceTabBar';
import { useWorkspaceTabs } from './useWorkspaceTabs';
import {
  loadPinnedApps,
  loadRecentApps,
  pushRecentApp,
  savePinnedApps,
  saveRecentApps,
} from './workspacePreferences';

interface ModernWorkspaceShellProps {
  children: React.ReactNode;
  apps: ResolvedWorkspaceApp[];
  currentView: View;
  navigateTo: (view: View, id?: string | null, context?: any) => void;
  currentUser: any;
  contactsLabel: string;
  /** The existing Header, rendered above the tab bar. */
  header?: React.ReactNode;
}

export const ModernWorkspaceShell: React.FC<ModernWorkspaceShellProps> = ({
  children, apps, currentView, navigateTo, currentUser, contactsLabel, header,
}) => {
  const { openModal } = useUI();
  const { coreState } = useCoreState();
  const { isUnified, isProperty } = useProduct();
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [pinnedIds, setPinnedIds] = useState<WorkspaceAppId[]>(() => loadPinnedApps(currentUser?.id));
  const [recentIds, setRecentIds] = useState<WorkspaceAppId[]>(() => loadRecentApps(currentUser?.id));

  // Hidden apps never reach the rail, the tab strip or the launcher.
  const visibleApps = useMemo(() => apps.filter((app) => !app.hidden), [apps]);
  const activeApp = appForView(currentView);
  const activeAppId = activeApp?.id ?? null;

  const navigateToApp = React.useCallback((id: WorkspaceAppId) => {
    const app = visibleApps.find((candidate) => candidate.id === id);
    if (app) navigateTo(app.view, null);
  }, [visibleApps, navigateTo]);

  const { openAppIds, closeTab } = useWorkspaceTabs({ activeAppId, navigateToApp });

  // Re-read per-user preferences when the account changes.
  useEffect(() => {
    setPinnedIds(loadPinnedApps(currentUser?.id));
    setRecentIds(loadRecentApps(currentUser?.id));
  }, [currentUser?.id]);

  const labelOverrides = useMemo<Partial<Record<WorkspaceAppId, string>>>(() => ({ contacts: contactsLabel }), [contactsLabel]);

  const handleOpenApp = (app: ResolvedWorkspaceApp) => {
    setLauncherOpen(false);
    if (app.locked) {
      openModal('upgradePlan');
      return;
    }
    setRecentIds((prev) => {
      const next = pushRecentApp(prev, app.id);
      saveRecentApps(currentUser?.id, next);
      return next;
    });
    navigateTo(app.view, null);
  };

  const handleTogglePin = (id: WorkspaceAppId) => {
    setPinnedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((existing) => existing !== id) : [...prev, id];
      savePinnedApps(currentUser?.id, next);
      return next;
    });
  };

  const firmName = formatFirmLegalName({
    name: coreState.firmDetails.name || (isProperty ? 'My Agency' : 'My Firm'),
    legalEntityType: (coreState.firmDetails as any).legalEntityType,
    legalEntityCustom: (coreState.firmDetails as any).legalEntityCustom,
  });
  const firmInitials = (coreState.firmDetails.name || 'F').substring(0, 2).toUpperCase();
  const logoUrl = coreState.firmDetails.logoUrl;
  const pinnedApps = pinnedIds
    .map((id) => visibleApps.find((app) => app.id === id))
    .filter((app): app is ResolvedWorkspaceApp => app != null && !app.locked);

  return (
    <div className="flex h-full w-full min-w-0">
      {/* ── Icon rail ─────────────────────────────────────────────── */}
      <aside className="hidden md:flex w-14 shrink-0 flex-col items-center border-r border-slate-200/60 dark:border-zinc-800/70 bg-white/80 dark:bg-zinc-950/60 backdrop-blur-sm py-3 gap-2">
        <div
          className="mb-1 flex h-9 w-9 items-center justify-center overflow-hidden rounded-lg bg-primary-600 text-xs font-bold text-white shadow-sm"
          title={firmName}
          aria-label={firmName}
        >
          {logoUrl ? <img src={logoUrl} alt="Logo" className="h-full w-full object-cover" /> : firmInitials}
        </div>

        <button
          type="button"
          onClick={() => setLauncherOpen(true)}
          aria-label="Open application launcher"
          aria-expanded={launcherOpen}
          className={`flex h-10 w-10 items-center justify-center rounded-lg transition-colors ${
            launcherOpen
              ? 'bg-primary-600 text-white shadow-md shadow-primary-600/20'
              : 'text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-800 dark:hover:text-zinc-100'
          }`}
        >
          <LayoutGrid className="h-5 w-5" />
        </button>

        <div className="my-1 h-px w-8 bg-slate-200 dark:bg-zinc-800" aria-hidden="true" />

        {pinnedApps.map((app) => {
          const isActive = app.id === activeAppId;
          return (
            <button
              key={app.id}
              type="button"
              onClick={() => handleOpenApp(app)}
              aria-label={`Open ${labelOverrides[app.id] ?? app.label}`}
              title={labelOverrides[app.id] ?? app.label}
              className={`flex h-10 w-10 items-center justify-center rounded-lg transition-colors ${
                isActive
                  ? 'bg-primary-50 text-primary-700 dark:bg-primary-950/40 dark:text-primary-300'
                  : 'text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-800 dark:hover:text-zinc-100'
              }`}
            >
              {APP_ICONS[app.id]}
            </button>
          );
        })}

        <div className="flex-1" aria-hidden="true" />

        <button
          type="button"
          onClick={() => setLauncherOpen(true)}
          aria-label="Browse all applications"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-600 dark:hover:text-zinc-300"
        >
          <ChevronDown className="h-4 w-4" />
        </button>
      </aside>

      {/* ── Content column ───────────────────────────────────────── */}
      <div className="flex min-w-0 flex-1 flex-col">
        {header}
        <WorkspaceTabBar
          apps={visibleApps}
          openAppIds={openAppIds}
          activeAppId={activeAppId}
          labelOverrides={labelOverrides}
          onActivate={navigateToApp}
          onClose={closeTab}
        />
        <main id="main-content" className="relative min-h-0 flex-1 overflow-hidden">
          {children}
        </main>
      </div>

      <AppLauncher
        isOpen={launcherOpen}
        onClose={() => setLauncherOpen(false)}
        apps={visibleApps}
        pinnedIds={pinnedIds}
        recentIds={recentIds}
        onTogglePin={handleTogglePin}
        onOpen={handleOpenApp}
        labelOverrides={labelOverrides}
      />
    </div>
  );
};


export default ModernWorkspaceShell;

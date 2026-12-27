/**
 * ModernWorkspaceShell — the Modern presentation layer.
 *
 * Layout (Stitch master-detail standardisation, Phase 2):
 *   [slim horizontal top bar]   ← the existing Header, Modern layout
 *   [browser-style tab strip]   ← WorkspaceTabBar
 *   [the same view content Classic renders]
 *
 * The shell owns navigation chrome only. It does NOT remount, wrap or
 * duplicate any product view: `children` is the exact content node the
 * Classic shell renders, so Convex subscriptions, lazy chunks and view
 * state behave identically in both modes (guardrails 2, 3, 5).
 *
 * Round 3: the tab strip carries RECORD tabs (a matter, property, contact,
 * document or invoice detail gets its own tab, separate from its app's
 * list tab). The descriptor is derived from the current navigation here;
 * record titles are resolved by the caller (`resolveRecordTitle`) with
 * graceful fallbacks until record data hydrates — the tab model refreshes
 * titles on every navigation pass.
 *
 * Round 6: the shell is responsive. Phones get a fixed h-14 bottom app bar
 * (launcher + up to four pinned/recent app slots) with the EXACT geometry
 * the Classic BottomNav contract reserves, so the shared content node's
 * mobile bottom padding stays pixel-exact. No second shell, no duplicated
 * views — one component, CSS-selected chrome.
 *
 * Phase 2 (Stitch): the 56px icon rail is RETIRED. Its workspace switcher
 * and launcher trigger moved into the horizontal top bar (Header) and the
 * rail's pinned-app shortcuts are handed to the header through
 * WorkspaceChromeContext — the shell stays the single owner of the app
 * registry, pinned/recent state and the launcher (launcherState). The
 * root carries `data-mw`, the scope of the Modern Workspace token layer
 * (surface ladder, type register, product accent) in index.css.
 */
import React, { useCallback, useEffect, useMemo, useState , useRef } from 'react';
import { LayoutGrid } from 'lucide-react';
import { useUI } from '../contexts/UIContext';
import type { View } from '../types';
import { WorkspaceSwitcher } from '../components/workspace/WorkspaceSwitcher';
import {
  appForView,
  ResolvedWorkspaceApp,
  WorkspaceAppId,
} from './appRegistry';
import { AppLauncher } from './AppLauncher';
import { APP_ICONS } from './appIcons';
import { RecordSummaryPane, type RecordSummary, type CompareDocumentContent, type CompareDocumentOption, type CompareTabOption } from './SplitViewPane';
import { registerWorkspaceTabOpener, isWorkspaceTabDirty, clearWorkspaceTabDirty, requestWorkspaceTabSave, WORKSPACE_TAB_SAVED_EVENT } from './workspaceTabHost';
import { useConfirm } from '../components/ui';
import { LAUNCHER_OPEN_EVENT } from './workspaceMode';
import { Z_CLASS } from '../overlays/constants';
import { pushEscapeHandler } from '../overlays/primitives/escapeStack';
import { loadSplitRatio, saveSplitRatio } from './workspacePreferences';
import { WorkspaceTabBar } from './WorkspaceTabBar';
import { useWorkspaceTabs } from './useWorkspaceTabs';
import { buildTabDescriptor, WorkspaceTab } from './tabMapping';
import { useLauncherOpen } from './launcherState';
import { isEditorFullscreen, setEditorFullscreen, useEditorFullscreen } from './editorFullscreen';
import { WorkspaceChromeContext } from './WorkspaceChromeContext';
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
  /** The selected record id (detail views) — drives record tabs. */
  selectedId?: string | null;
  navigateTo: (view: View, id?: string | null, context?: any) => void;
  currentUser: any;
  contactsLabel: string;
  /** Resolve a record title for the tab strip (falls back to the app label). */
  resolveRecordTitle?: (appId: WorkspaceAppId, recordId: string) => string | undefined;
  /** Read-only record summary for the Round 4 compare pane (existing subscriptions only). */
  describeRecord?: (appId: WorkspaceAppId, recordId: string) => RecordSummary | null;
  /** The firm's documents (already subscribed via getFirmData) for the Compare pane pickers. */
  documents?: any[];
  /** Resolve a matter title for the Compare pane's matter prioritisation. */
  matterTitleOf?: (matterId: string) => string | undefined;
  /** The existing Header, rendered above the tab bar. */
  header?: React.ReactNode;
  /**
   * The current navigation's context (UIContext history entry context) —
   * persisted onto the matching workspace tab so a restored DraftPro tab
   * reopens its exact draft instead of a blank untitled session.
   */
  navigationContext?: Record<string, any> | null;
}

export const ModernWorkspaceShell: React.FC<ModernWorkspaceShellProps> = ({
  children, apps, currentView, selectedId, navigateTo, currentUser, contactsLabel, resolveRecordTitle, describeRecord, header,
  documents, matterTitleOf, navigationContext,
}) => {
  const { openModal } = useUI();
  // Launcher open/closed lives in the shared launcherState store so the
  // header's AppTrayLauncher trigger (and the phone bar) can both toggle the
  // ONE AppLauncher overlay with a truthful aria-expanded.
  const [launcherOpen, setLauncherOpen] = useLauncherOpen();
  const [pinnedIds, setPinnedIds] = useState<WorkspaceAppId[]>(() => loadPinnedApps(currentUser?.id));
  const [recentIds, setRecentIds] = useState<WorkspaceAppId[]>(() => loadRecentApps(currentUser?.id));
  // Round 4: split compare pane (open/closed is session state; the ratio persists).
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitRatio, setSplitRatioState] = useState<number>(() => loadSplitRatio(currentUser?.id));

  // Hidden apps never reach the rail, the tab strip or the launcher.
  const visibleApps = useMemo(() => apps.filter((app) => !app.hidden), [apps]);
  const activeApp = appForView(currentView);

  // ── DraftPro FULL-SCREEN (2026-12-27) ────────────────────────────────
  // A genuine full-screen mode for document work: the outer application
  // chrome (app header + mobile app bar) hides while the editing surface,
  // the workspace tab strip (useful with several packet documents open),
  // the save status and an obvious exit control remain. Nothing unmounts —
  // unsaved changes, cursor, selection and scroll all survive, and exiting
  // restores the previous application context exactly. Escape exits through
  // the SHARED escape stack: any active modal/dialog sits above this
  // handler and closes first, so Escape never fights a native dialog.
  const editorFullscreen = useEditorFullscreen();
  useEffect(() => {
    if (!editorFullscreen) return;
    const exit = (e: KeyboardEvent) => {
      e.preventDefault();
      setEditorFullscreen(false);
    };
    return pushEscapeHandler(exit);
  }, [editorFullscreen]);
  // Defensive restore: full-screen is EDITOR-scoped — navigating to any
  // other view (or unmounting the shell) returns the application chrome.
  useEffect(() => () => { setEditorFullscreen(false); }, []);
  useEffect(() => {
    if (editorFullscreen && currentView !== 'editor') setEditorFullscreen(false);
  }, [editorFullscreen, currentView]);

  const labelOverrides = useMemo<Partial<Record<WorkspaceAppId, string>>>(() => ({ contacts: contactsLabel }), [contactsLabel]);

  // ── Current navigation → tab descriptor ─────────────────────────────
  const currentTab = useMemo<WorkspaceTab | null>(() => {
    if (!activeApp) return null;
    const isRecord = !!selectedId &&
      (currentView === 'matterDetail' || currentView === 'contactDetail' ||
       currentView === 'documentDetail' || currentView === 'propertyDetail' ||
       currentView === 'invoiceDetail');
    const recordId = isRecord ? String(selectedId) : null;
    const fallbackTitle = labelOverrides[activeApp.id] ?? activeApp.label;
    const title = recordId && resolveRecordTitle
      ? (resolveRecordTitle(activeApp.id, recordId) ?? fallbackTitle)
      : fallbackTitle;
    return buildTabDescriptor(activeApp, currentView, recordId ? selectedId : null, title, navigationContext ?? null);
  }, [activeApp, currentView, selectedId, resolveRecordTitle, labelOverrides, navigationContext]);

  // Navigation IS tab creation in this model: the shell's navigateTo is the only
  // tab-opening mechanism. DraftPro launch paths hand their draft over through
  // the workspace tab host — no window.open, no second tab manager.
  const navigateToTab = useCallback((tab: WorkspaceTab) => {
    // A tab navigates with ITS persisted context: restoring a DraftPro tab
    // after a reload hands the draftKey back to the editor, so the exact
    // document reopens (previously the context died with the in-memory
    // history and the tab fell back to a blank untitled draft).
    navigateTo(tab.view, tab.recordId ?? null, tab.context ?? undefined);
  }, [navigateTo]);

  // ── Unsaved-work protection ─────────────────────────────────
  // DraftPro publishes a dirty flag through the tab host; closing or leaving
  // such a tab gets the SAME confirm dialog the rest of the app uses, so there
  // is one unsaved-changes flow, not a tab-specific one.
  // DEFECT FIXED (2026-12-20, found by the DraftPro acceptance round): the
  // hook's ConfirmDialog node was never mounted here, so the
  // "Discard unsaved changes?" dialog was UNREACHABLE in the Modern workspace
  // and the close promise hung. The node now renders below (mirroring
  // App.tsx's confirmDialogNode) — one dialog system, now actually reachable.
  const { confirm, ConfirmDialog: confirmDialogNode } = useConfirm();

  // ── The dirty-close TRIAD (Wave-2 document-integrity round 2026-12-26):
  // a tab holding unsaved work now offers Save & close / Discard / Keep
  // editing — the assignment's contract ("must offer the appropriate Save,
  // Discard and Cancel behaviour"). "Save & close" VETS the close (the
  // promise resolves false, so the tab and its amber dot stay), requests
  // the save through the tab host, and the shell COMPLETES the close the
  // moment the editor reports the real vault commit (the listener below).
  // The decision applies to the exact tab captured at dialog-open time.
  const pendingSaveCloseKeyRef = useRef<string | null>(null);
  const requestCloseConfirmation = useCallback(async (tab: { key: string; title: string }) => {
    const outcome = await confirm({
      title: 'Unsaved changes',
      message: `“${tab.title}” has unsaved changes. Save them, discard them, or keep editing.`,
      confirmLabel: 'Discard changes',
      cancelLabel: 'Keep editing',
      tertiaryLabel: 'Save & close',
      onTertiary: () => {
        pendingSaveCloseKeyRef.current = tab.key;
        requestWorkspaceTabSave(tab.key);
      },
      danger: true,
    });
    return outcome;
  }, [confirm]);

  // The commit report: clear the (now genuinely saved) dirty flag and
  // complete the deferred close. Only a matching pending key triggers this —
  // a manual save somewhere else must not close anything.
  useEffect(() => {
    const onSaved = (e: Event) => {
      const tabKey = (e as CustomEvent<{ tabKey?: string }>).detail?.tabKey;
      if (!tabKey || pendingSaveCloseKeyRef.current !== tabKey) return;
      pendingSaveCloseKeyRef.current = null;
      clearWorkspaceTabDirty(tabKey);
      closeTabRef.current?.(tabKey);
    };
    window.addEventListener(WORKSPACE_TAB_SAVED_EVENT, onSaved);
    return () => window.removeEventListener(WORKSPACE_TAB_SAVED_EVENT, onSaved);
  }, []);

  // Round 5: the command palette can open the launcher.
  useEffect(() => {
    const open = () => setLauncherOpen(true);
    window.addEventListener(LAUNCHER_OPEN_EVENT, open);
    return () => window.removeEventListener(LAUNCHER_OPEN_EVENT, open);
  }, []);

  const {
    tabs, activeKey, closedTabs, closeTab, closeOthers, closeToRight, togglePin, moveTab, reopen, openBackgroundTab,
  } = useWorkspaceTabs({ userId: currentUser?.id, currentTab, navigateToTab, requestCloseConfirmation });

  // ── Tab host registration (foreground + background opens) ───────────
  // Registered AFTER useWorkspaceTabs: the background path needs the hook's
  // openBackgroundTab (packet multi-document opening, resource-control round
  // 2026-12-27 — ready documents land in the strip WITHOUT navigating, so the
  // user stays on the chat screen).
  useEffect(() => registerWorkspaceTabOpener((target, opts) => {
    if (opts?.background) {
      const app = appForView(target.view);
      if (app) {
        const tab = buildTabDescriptor(
          app,
          target.view,
          target.recordId ?? null,
          target.context?.draftTitle || app.label,
          target.context ?? null,
        );
        if (tab) openBackgroundTab(tab);
      }
      return;
    }
    navigateTo(target.view, target.recordId ?? null, target.context);
  }), [navigateTo, openBackgroundTab]);
  // The saved-commit listener (above) needs the LATEST closeTab without
  // re-subscribing on every render.
  const closeTabRef = useRef(closeTab);
  closeTabRef.current = closeTab;

  // Switching away from a dirty tab is guarded the same way closing it is.
  const activateTab = useCallback(async (tab: WorkspaceTab) => {
    const active = tabs.find((t) => t.key === activeKey);
    if (active && active.key !== tab.key && isWorkspaceTabDirty(active.key)) {
      const ok = await confirm({
        title: 'Unsaved changes',
        message: `“${active.title}” has unsaved changes. Leave this tab without saving?`,
        confirmLabel: 'Leave without saving',
        cancelLabel: 'Stay on this tab',
        danger: true,
      });
      if (!ok) return;
    }
    navigateToTab(tab);
  }, [tabs, activeKey, confirm, navigateToTab]);

  // ── Split compare pane ──────────────────────────────────────────────
  // The pane follows the most recent OTHER record tab (Round 4 behaviour) until
  // the user pins a comparison explicitly; the pin then wins and Clear returns
  // to the follow behaviour. The pane never replaces the main document.
  type CompareTarget =
    | { kind: 'tab'; key: string }
    | { kind: 'document'; documentId: string }
    | { kind: 'upload'; file: File; url: string; name: string };
  const [explicitCompare, setExplicitCompare] = useState<CompareTarget | null>(null);

  const paneTarget = useMemo<WorkspaceTab | null>(() => {
    if (!splitOpen) return null;
    if (explicitCompare?.kind === 'tab') {
      return tabs.find((t) => t.key === explicitCompare.key) ?? null;
    }
    const activeKey = currentTab?.key ?? null;
    for (let i = tabs.length - 1; i >= 0; i--) {
      const candidate = tabs[i];
      if (candidate.recordId && candidate.key !== activeKey) return candidate;
    }
    return null;
  }, [splitOpen, tabs, currentTab?.key, explicitCompare]);

  const paneSummary = useMemo<RecordSummary | null>(() => {
    if (!paneTarget?.recordId) return null;
    return describeRecord?.(paneTarget.appId, paneTarget.recordId)
      ?? { title: paneTarget.title, appLabel: paneTarget.title, rows: [] };
  }, [paneTarget, describeRecord]);

  const compareDocument = useMemo<CompareDocumentContent | null>(() => {
    if (!splitOpen) return null;
    if (explicitCompare?.kind === 'upload') {
      return {
        title: explicitCompare.name,
        upload: { file: explicitCompare.file, url: explicitCompare.url, name: explicitCompare.name },
      };
    }
    const resolveDoc = (id: string | null) => documents?.find((d: any) => d.id === id || d._id === id);
    if (explicitCompare?.kind === 'document') {
      const doc = resolveDoc(explicitCompare.documentId);
      return doc ? { title: doc.title || 'Untitled', document: doc, html: doc.content || null } : null;
    }
    if (paneTarget?.appId === 'documents' && paneTarget.recordId) {
      const doc = resolveDoc(paneTarget.recordId);
      return doc ? { title: doc.title || 'Untitled', document: doc, html: doc.content || null } : null;
    }
    return null;
  }, [splitOpen, explicitCompare, paneTarget, documents]);

  // Eligible tabs: open DOCUMENT tabs only, minus the document in the main
  // view (comparing a document with itself is pointless).
  const activeDocumentId = currentView === 'documentDetail' ? (selectedId ?? null) : null;
  const activeDocument = activeDocumentId
    ? documents?.find((d: any) => d.id === activeDocumentId || d._id === activeDocumentId)
    : undefined;
  const activeMatterId: string | null = activeDocument?.matterId ?? null;

  const openCompareTabs = useMemo<CompareTabOption[]>(() => {
    const seen = new Set<string>();
    const out: CompareTabOption[] = [];
    for (const tab of tabs) {
      const isDocumentTab = tab.appId === 'documents' || tab.view === 'documentDetail';
      if (!isDocumentTab || !tab.recordId) continue;
      if (tab.recordId === activeDocumentId) continue;
      if (seen.has(tab.recordId)) continue;
      seen.add(tab.recordId);
      out.push({ key: tab.key, title: tab.title, isActive: tab.key === currentTab?.key });
    }
    return out;
  }, [tabs, activeDocumentId, currentTab?.key]);

  // Browse/Search: the SAME repository the app already subscribes to (firm-
  // scoped by getFirmData + matter visibility) — no new query, no new permission
  // surface. Same-matter documents sort first.
  const compareDocuments = useMemo<CompareDocumentOption[]>(() => {
    return (documents ?? [])
      .filter((d: any) => (d.id ?? d._id) !== activeDocumentId)
      .map((d: any) => ({
        id: d.id ?? d._id,
        title: d.title || 'Untitled document',
        matterId: d.matterId ?? null,
        matterTitle: d.matterId ? (matterTitleOf?.(String(d.matterId)) ?? null) : null,
        fileType: d.file?.type ?? null,
        dateFiled: d.dateFiled ?? null,
      }))
      .sort((a, b) => {
        const aSame = !!(a.matterId && activeMatterId && a.matterId === activeMatterId);
        const bSame = !!(b.matterId && activeMatterId && b.matterId === activeMatterId);
        if (aSame !== bSame) return aSame ? -1 : 1;
        return (b.dateFiled || '').localeCompare(a.dateFiled || '');
      });
  }, [documents, activeDocumentId, activeMatterId, matterTitleOf]);

  const revokeCompareUpload = useCallback((target: CompareTarget | null) => {
    if (target?.kind === 'upload') URL.revokeObjectURL(target.url);
  }, []);

  const clearCompare = useCallback(() => {
    revokeCompareUpload(explicitCompare);
    setExplicitCompare(null);
  }, [explicitCompare, revokeCompareUpload]);

  const selectCompareTab = useCallback((key: string) => {
    revokeCompareUpload(explicitCompare);
    setExplicitCompare({ kind: 'tab', key });
  }, [explicitCompare, revokeCompareUpload]);

  const selectCompareDocument = useCallback((documentId: string) => {
    revokeCompareUpload(explicitCompare);
    setExplicitCompare({ kind: 'document', documentId });
  }, [explicitCompare, revokeCompareUpload]);

  const uploadCompareFile = useCallback((file: File) => {
    revokeCompareUpload(explicitCompare);
    setExplicitCompare({ kind: 'upload', file, url: URL.createObjectURL(file), name: file.name });
  }, [explicitCompare, revokeCompareUpload]);

  // Release the temporary object URL when the pane changes or unmounts.
  useEffect(() => () => {
    if (explicitCompare?.kind === 'upload') URL.revokeObjectURL(explicitCompare.url);
  }, [explicitCompare]);

  // Split compare pane closes through the SHARED escape stack — if a menu
  // or confirm sits above the pane, it closes first instead of the pane
  // (and the active document context behind it) vanishing in one press.
  useEffect(() => {
    if (!splitOpen) return;
    return pushEscapeHandler((e: KeyboardEvent) => { e.preventDefault(); setSplitOpen(false); });
  }, [splitOpen]);


  // Recent apps follow navigation (one source of truth for launcher + tabs).
  useEffect(() => {
    const appId = activeApp?.id;
    if (!appId) return;
    setRecentIds((prev) => {
      const next = pushRecentApp(prev, appId);
      if (next === prev) return prev;
      saveRecentApps(currentUser?.id, next);
      return next;
    });
  }, [activeApp?.id, currentUser?.id]);

  // Re-read per-user preferences when the account changes.
  useEffect(() => {
    setPinnedIds(loadPinnedApps(currentUser?.id));
    setRecentIds(loadRecentApps(currentUser?.id));
  }, [currentUser?.id]);

  // Opening an app from the rail, the launcher or the phone app bar leaves
  // the current tab — a tab holding unsaved work gets the SAME confirmation
  // switching away via the strip gets (2026-12-25 DraftPro acceptance defect:
  // these paths navigated directly and silently discarded unsaved drafts).
  const guardDirtyNavigation = useCallback(async (): Promise<boolean> => {
    const active = tabs.find((t) => t.key === activeKey);
    if (!active || !isWorkspaceTabDirty(active.key)) return true;
    return confirm({
      title: 'Unsaved changes',
      message: `“${active.title}” has unsaved changes. Leave this tab without saving?`,
      confirmLabel: 'Leave without saving',
      cancelLabel: 'Stay on this tab',
      danger: true,
    });
  }, [tabs, activeKey, confirm]);

  const handleOpenApp = async (app: ResolvedWorkspaceApp) => {
    if (!(await guardDirtyNavigation())) return;
    setLauncherOpen(false);
    if (app.locked && app.lockedView) {
      // Data-driven funnel override (Sentry): the generic upgrade-plan modal
      // would be the WRONG destination — the in-workspace surface states the
      // true add-on status itself. Still never a grant: the destination is
      // entitlement-gated on its own.
      navigateTo(app.lockedView, null);
      return;
    }
    if (app.locked) {
      openModal('upgradePlan');
      return;
    }
    if (app.href) {
      // External surface handoff (Sentry → /sentry/admin): a full navigation,
      // not a workspace tab — the destination lives outside the view system
      // and its own surface gate re-asserts admission server-side.
      window.location.assign(app.href);
      return;
    }
    if (app.view) navigateTo(app.view, null);
  };

  const handleTogglePinApp = (id: WorkspaceAppId) => {
    setPinnedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((existing) => existing !== id) : [...prev, id];
      savePinnedApps(currentUser?.id, next);
      return next;
    });
  };

  const pinnedApps = pinnedIds
    .map((id) => visibleApps.find((app) => app.id === id))
    .filter((app): app is ResolvedWorkspaceApp => app != null && !app.locked);
  const activeAppId = activeApp?.id ?? null;

  // ROUND 6: the phone app bar's slots — pinned first, then recent, then
  // the remaining visible apps, capped at three so the bar stays five
  // slots wide (workspace + Apps + three apps) on a 360px viewport. The
  // workspace switcher takes the slot the fourth app used to occupy —
  // parity with Classic, where the sidebar header is always reachable.
  // Locked apps stay OUT of the bar (the launcher owns the upgrade
  // affordance); hidden apps never get this far (visibleApps is filtered).
  const barApps = useMemo<ResolvedWorkspaceApp[]>(() => {
    const recentApps = recentIds
      .map((id) => visibleApps.find((app) => app.id === id))
      .filter((app): app is ResolvedWorkspaceApp => app != null && !app.locked);
    const seen = new Set<WorkspaceAppId>();
    const out: ResolvedWorkspaceApp[] = [];
    for (const app of [...pinnedApps, ...recentApps, ...visibleApps]) {
      if (seen.has(app.id)) continue;
      seen.add(app.id);
      out.push(app);
      if (out.length >= 3) break;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pinnedApps derives from pinnedIds + visibleApps, both listed
  }, [pinnedIds, recentIds, visibleApps]);

  // Chrome facts the shared Header renders inside this shell (pinned
  // shortcuts + product labels). Null outside → the header renders none.
  const chromeValue = useMemo(() => ({
    pinnedApps,
    onOpenApp: handleOpenApp,
    labelOverrides,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- labelOverrides is memoised upstream
  }), [pinnedApps, labelOverrides]);

  return (
    <div data-mw className="flex h-full w-full min-w-0 bg-mw-base text-mw-fg">
      {/* ── Icon rail — RETIRED (Phase 2, Stitch): the workspace switcher
          and the launcher trigger live in the horizontal top bar (Header);
          the rail's pinned-app shortcuts ride WorkspaceChromeContext. */}

      {/* ── Content column ───────────────────────────────────────── */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* FULL-SCREEN (2026-12-27): the app header hides while the
            document editing surface, the tab strip and the exit control
            remain. Exiting restores the header — nothing remounts. */}
        <WorkspaceChromeContext.Provider value={chromeValue}>
          {!editorFullscreen && header}
        </WorkspaceChromeContext.Provider>
        <WorkspaceTabBar
          tabs={tabs}
          activeKey={activeKey}
          closedTabs={closedTabs}
          labelOverrides={labelOverrides}
          onActivate={activateTab}
          onClose={closeTab}
          onTogglePin={togglePin}
          onMove={moveTab}
          onReopen={reopen}
          splitOpen={splitOpen}
          onToggleSplit={() => setSplitOpen((open) => !open)}
          fullscreen={editorFullscreen}
        />
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <main id="main-content" className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
            {children}
          </main>
          {splitOpen && (
            <RecordSummaryPane
              summary={compareDocument ? null : paneSummary}
              ratio={splitRatio}
              onRatioChange={(r) => { setSplitRatioState(r); saveSplitRatio(currentUser?.id, r); }}
              onClose={() => setSplitOpen(false)}
              onSwap={() => paneTarget && activateTab(paneTarget)}
              userId={currentUser?.id}
              compareDocument={compareDocument}
              openTabs={openCompareTabs}
              documents={compareDocuments}
              onSelectTab={selectCompareTab}
              onSelectDocument={selectCompareDocument}
              onUploadFile={uploadCompareFile}
              onClearCompare={clearCompare}
              onDropTabKey={(key) => { if (tabs.some((t) => t.key === key)) selectCompareTab(key); }}
            />
          )}
        </div>
      </div>

      {/* ── Mobile app bar (Round 6) ─────────────────────────────────
          The icon rail's phone counterpart: thumb-reachable launcher +
          up to four pinned/recent app slots. It borrows the EXACT h-14 +
          pb-safe geometry the BottomNav contract reserves, so the shared
          content node's mobile bottom padding
          (pb-[calc(3.5rem+var(--safe-bottom))]) stays pixel-exact and no
          product view needs a Modern-specific spacing rule. Same z rung
          as the Classic bottom nav — the two never render together. */}
      {/* GLASS MATERIAL SYSTEM adopter: the mobile app bar is global
          navigation chrome → GLASS_STANDARD. The hand-rolled
          per-surface tint/blur/border utilities that lived on this nav
          are retired — the material class owns tint, blur, edge and
          elevation from the shared tokens. */}
      {/* FULL-SCREEN: outer navigation chrome — hidden while the editor
          owns the viewport; the obvious Exit control sits in the tab bar. */}
      {!editorFullscreen && (
      <nav
        aria-label="Workspace app bar"
        className={`fixed bottom-0 left-0 right-0 md:hidden flex items-stretch ${Z_CLASS.bottomNav} surface-glass-standard pb-safe pt-1`}
      >
        {/* Workspace switcher — mobile counterpart of the rail monogram.
            Reuses the SAME component (mobile variant: menu opens upward)
            so switching is reachable on phones without a second mechanism. */}
        <WorkspaceSwitcher variant="mobile" currentUser={currentUser} />

        <button
          type="button"
          onClick={() => setLauncherOpen(true)}
          aria-label="Open application launcher"
          aria-expanded={launcherOpen}
          className="flex h-14 flex-1 flex-col items-center justify-center gap-0.5 pt-1.5 pb-1 text-mw-fg-muted transition-colors"
        >
          <span className="flex h-5 w-5 items-center justify-center" aria-hidden="true">
            <LayoutGrid className="h-5 w-5" />
          </span>
          <span className="text-2xs font-medium whitespace-nowrap">Apps</span>
        </button>
        {barApps.map((app) => {
          const isActive = app.id === activeAppId;
          const label = labelOverrides[app.id] ?? app.label;
          return (
            <button
              key={app.id}
              type="button"
              onClick={() => { void handleOpenApp(app); }}
              aria-label={`Open ${label}`}
              aria-current={isActive ? 'page' : undefined}
              className={`active-press flex h-14 flex-1 flex-col items-center justify-center gap-0.5 pt-1.5 pb-1 transition-colors ${
                isActive
                  ? 'text-mw-accent-text'
                  : 'text-mw-fg-muted'
              }`}
            >
              <span className="flex h-5 w-5 items-center justify-center" aria-hidden="true">
                {APP_ICONS[app.id]}
              </span>
              <span className="text-2xs font-medium whitespace-nowrap max-w-full truncate px-0.5">{label}</span>
            </button>
          );
        })}
      </nav>
      )}

      <AppLauncher
        isOpen={launcherOpen}
        onClose={() => setLauncherOpen(false)}
        apps={visibleApps}
        pinnedIds={pinnedIds}
        recentIds={recentIds}
        onTogglePin={handleTogglePinApp}
        onOpen={handleOpenApp}
        labelOverrides={labelOverrides}
      />

      {/* THE one unsaved-changes dialog (useConfirm) — portal-mounted by the
          primitive itself, so closing a dirty tab from anywhere in the Modern
          workspace resolves through the same dialog as the rest of the app. */}
      {confirmDialogNode}
    </div>
  );
};

export default ModernWorkspaceShell;

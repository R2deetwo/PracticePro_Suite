/**
 * Tab mapping — descriptor helpers that translate the app's navigation
 * (view + selectedId) into a stable workspace tab, and a tab back into
 * navigation.
 *
 * A record tab is a SEPARATE tab from its app's list tab (Odoo model):
 *   matters:root   → the Matters list
 *   matters:m1     → Matter m1's detail
 * The key encodes both, so the tab strip can never confuse them, and the
 * stored `view` is the exact navigation target (no re-derivation on
 * restore — Round 3 persistence round-trips through this struct).
 */
import type { View } from '../types';
import { WorkspaceApp, WorkspaceAppId } from './appRegistry';

/** Views that show ONE record (selectedId). Everything else is a root. */
const DETAIL_VIEWS = new Set<View>([
  'matterDetail',
  'contactDetail',
  'documentDetail',
  'propertyDetail',
  'invoiceDetail',
]);

/** The detail view each app opens when a record tab is activated. */
const DETAIL_VIEW_BY_APP: Partial<Record<WorkspaceAppId, View>> = {
  matters: 'matterDetail',
  contacts: 'contactDetail',
  documents: 'documentDetail',
  properties: 'propertyDetail',
  billing: 'invoiceDetail',
};

/** A closed tab, kept for the recently-closed restore menu. */
export interface ClosedTab {
  tab: WorkspaceTab;
  closedAt: number;
}

export interface WorkspaceTab {
  /** Stable identity: `${appId}:${recordId ?? 'root'}` */
  key: string;
  appId: WorkspaceAppId;
  /** The exact navigation target for this tab. */
  view: View;
  recordId: string | null;
  title: string;
  isPinned: boolean;
  /**
   * The navigation context this tab was opened with (DraftPro's draftKey /
   * title / matterId handoff). Persisted WITH the tab so a restored tab
   * reopens the exact draft the user had open — without it a reloaded
   * DraftPro tab resolved to the blank `draft:general:untitled` session
   * (2026-12-25 DraftPro acceptance defect: restoration lost the document).
   * Contexts are plain serialisable data; a dirty flag never rides here.
   */
  context?: Record<string, any> | null;
}

/** True when the view shows a single record (detail view + selectedId). */
export function isRecordView(view: View, selectedId: string | null | undefined): boolean {
  return DETAIL_VIEWS.has(view) && !!selectedId;
}

/**
 * Build the tab descriptor for the CURRENT navigation. Returns null for
 * views the workspace does not tab (quickCapture, portals, …).
 *
 * VEGA MULTI-DOCUMENT OPENING (2026-12-27): the editor view now DOES tab —
 * per DRAFT. The old `draftpro:root` identity collapsed every document into
 * ONE tab, so opening a 5-document packet just re-navigated a single tab
 * (the "Draft all opens only the first document" defect). When the context
 * carries a draftKey, the tab key is `draftpro:<draftKey>` and the title is
 * the document title: the same draftKey upserts the SAME tab (duplicate-safe
 * by identity), different packet documents get distinct tabs with their own
 * dirty/save/close state.
 */
export function buildTabDescriptor(
  app: WorkspaceApp,
  view: View,
  selectedId: string | null | undefined,
  title: string,
  context?: Record<string, any> | null
): WorkspaceTab | null {
  // href-handoff apps (Sentry) live outside the view system — they never
  // become tabs, exactly like the quickCapture/portals views below.
  if (!app.view) return null;
  // Per-draft editor tabs: identity from the draft session key.
  if (view === 'editor' && context && typeof context.draftKey === 'string' && context.draftKey.trim()) {
    const draftKey = context.draftKey.trim();
    return {
      key: `draftpro:${draftKey}`,
      appId: app.id,
      view: 'editor',
      recordId: null,
      title: (typeof context.draftTitle === 'string' && context.draftTitle.trim())
        ? context.draftTitle.trim().slice(0, 80)
        : title,
      isPinned: false,
      context: context ?? undefined,
    };
  }
  // Editor WITHOUT a draftKey (e.g. a bare /editor visit) keeps the generic
  // DraftPro tab it always had.
  if (view === 'editor') {
    return {
      key: `${app.id}:root`,
      appId: app.id,
      view: 'editor',
      recordId: null,
      title,
      isPinned: false,
      ...(context && typeof context === 'object' ? { context } : {}),
    };
  }
  const isRecord = isRecordView(view, selectedId);
  const recordId = isRecord ? String(selectedId) : null;
  const tabView: View = isRecord ? (DETAIL_VIEW_BY_APP[app.id] ?? app.view) : app.view;
  return {
    key: `${app.id}:${recordId ?? 'root'}`,
    appId: app.id,
    view: tabView,
    recordId,
    title,
    isPinned: false,
    ...(context && typeof context === 'object' ? { context } : {}),
  };
}

/** Map a tab back into navigation (view + selectedId + persisted context). */
export function tabToNavigation(tab: WorkspaceTab): { view: View; selectedId: string | null; context?: Record<string, any> } {
  return { view: tab.view, selectedId: tab.recordId ?? null, ...(tab.context ? { context: tab.context } : {}) };
}

/** Keep pinned tabs a stable prefix, preserving relative order per group. */
export function normalizeTabOrder(tabs: WorkspaceTab[]): WorkspaceTab[] {
  return [...tabs.filter((t) => t.isPinned), ...tabs.filter((t) => !t.isPinned)];
}

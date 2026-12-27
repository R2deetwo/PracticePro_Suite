/**
 * Workspace tab host — the bridge between the DraftPro launch paths and the
 * Modern Workspace tab strip.
 *
 * The Modern Workspace owns ONE tab model (tabMapping + useWorkspaceTabs). A
 * DraftPro launch must therefore not spawn a browser window when that shell is
 * active: `openDraftProNewTab` (the single source of truth in
 * utils/tabNavigation) asks this module whether a workspace tab host is
 * mounted, and if it is, hands the draft over as an in-app tab instead of
 * calling window.open().
 *
 * The bridge is deliberately tiny: a registered opener + a dirty-key store.
 * No second tab manager, no parallel navigation state — the shell's own
 * `navigateTo` remains the only thing that creates a tab (navigation IS tab
 * creation in this model).
 */
import type { View } from '../types';

/** What the workspace needs to open an in-app tab. */
export interface WorkspaceTabTarget {
  view: View;
  recordId?: string | null;
  context?: any;
}

export interface OpenTabOptions {
  /**
   * Open the tab WITHOUT activating it (resource-control round, 2026-12-27).
   * Used by packet multi-document opening: every ready document appears in
   * the tab strip while the user stays on the chat screen — opening N
   * documents must not yank the user through N screens.
   */
  background?: boolean;
}

type WorkspaceTabOpener = (target: WorkspaceTabTarget, opts?: OpenTabOptions) => void;

let opener: WorkspaceTabOpener | null = null;

/**
 * Register the shell's tab opener. Returns an unregister function. Only the
 * Modern shell registers, so Classic keeps its existing behaviour.
 */
export function registerWorkspaceTabOpener(fn: WorkspaceTabOpener): () => void {
  opener = fn;
  return () => {
    if (opener === fn) opener = null;
  };
}

/** True when the Modern Workspace tab strip is mounted and can host a tab. */
export function hasWorkspaceTabHost(): boolean {
  return opener != null;
}

/** Open an in-app workspace tab. Returns false when no host is mounted. */
export function openInWorkspaceTab(target: WorkspaceTabTarget, opts?: OpenTabOptions): boolean {
  if (!opener) return false;
  opener(target, opts);
  return true;
}

// ─── Dirty state ────────────────────────────────────────────────────────────
// The tab strip needs to know whether a tab holds unsaved work so closing or
// switching away can be confirmed. The flag lives here (module scope) rather
// than in the tab model because the publisher (DraftPro) and the consumer (the
// shell) are far apart and the tab descriptor is persisted — a dirty flag
// must never be persisted.
const dirtyKeys = new Set<string>();
const dirtyListeners = new Set<() => void>();

function emitDirty() {
  dirtyListeners.forEach((l) => l());
}

/** Publish/clear a tab's unsaved-work flag. */
export function setWorkspaceTabDirty(key: string, dirty: boolean): void {
  if (!key) return;
  const had = dirtyKeys.has(key);
  if (dirty && !had) {
    dirtyKeys.add(key);
    emitDirty();
  } else if (!dirty && had) {
    dirtyKeys.delete(key);
    emitDirty();
  }
}

export function isWorkspaceTabDirty(key: string): boolean {
  return dirtyKeys.has(key);
}

export function clearWorkspaceTabDirty(key: string): void {
  setWorkspaceTabDirty(key, false);
}

export function subscribeWorkspaceTabDirty(listener: () => void): () => void {
  dirtyListeners.add(listener);
  return () => {
    dirtyListeners.delete(listener);
  };
}

/** Stable snapshot for useSyncExternalStore. */
export function getWorkspaceTabDirtySnapshot(): string {
  return [...dirtyKeys].sort().join('|');
}

// ─── Classic-mode DraftPro launch notice ────────────────────────────────────
// Classic has no tab strip, so a DraftPro launch must not silently open a
// window: the app raises this event and a single notice component offers
// "Switch to Modern Workspace" (opens the draft as a workspace tab) or an
// explicit "Open in Separate Window" fallback.
export const DRAFTPRO_CLASSIC_LAUNCH_EVENT = 'practicepro:draftpro-classic-launch';

export interface DraftProLaunchRequest {
  draftKey: string;
  title: string;
  prompt?: string;
  context?: Record<string, any>;
}

export function requestClassicDraftProLaunch(request: DraftProLaunchRequest): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(DRAFTPRO_CLASSIC_LAUNCH_EVENT, { detail: request }));
}


// ── The dirty-tab close triad: save request / commit confirmation ────────
// The tab-close dialog's "Save & close" choice must reach the DOCUMENT
// EDITOR (only it holds the live TipTap content) and the commit must come
// back to the shell (only it can complete the close). Module-scope event
// names + two tiny dispatch helpers — the same pattern as the Classic
// launch notice above.

/** Fired BY the shell (dirty-close dialog, "Save & close") TO the editor:
 *  "open the save flow for this tab now". detail: { tabKey: string }. */
export const WORKSPACE_TAB_SAVE_REQUEST_EVENT = 'practicepro:workspace-tab-save-request';

/** Fired BY the editor TO the shell: "the vault commit for this tab
 *  actually succeeded" (the reliable-commit callback, not a UI state).
 *  detail: { tabKey: string }. */
export const WORKSPACE_TAB_SAVED_EVENT = 'practicepro:workspace-tab-saved';

export function requestWorkspaceTabSave(tabKey: string): void {
    try {
        window.dispatchEvent(new CustomEvent(WORKSPACE_TAB_SAVE_REQUEST_EVENT, { detail: { tabKey } }));
    } catch { /* non-DOM environment — the triad simply cannot run */ }
}

export function notifyWorkspaceTabSaved(tabKey: string): void {
    try {
        window.dispatchEvent(new CustomEvent(WORKSPACE_TAB_SAVED_EVENT, { detail: { tabKey } }));
    } catch { /* non-DOM environment */ }
}

/**
 * WorkspaceChromeContext — read-only chrome facts the Modern shell owns and
 * the shared Header renders when it sits inside the Modern workspace.
 *
 * The shell is the single source of truth for the resolved application list,
 * the user's pinned apps and the label overrides (Contacts → the product's
 * terminology). The header's pinned-app shortcuts read from here instead of
 * re-deriving apps or re-reading localStorage — no duplicated registry, no
 * second Convex query (the pinned list is per-user preference state, never
 * server data). Outside the Modern shell (Classic) the context is null and
 * the header simply renders nothing from it.
 */
import React, { createContext, useContext } from 'react';
import type { ResolvedWorkspaceApp, WorkspaceAppId } from './appRegistry';

export interface WorkspaceChromeValue {
  /** Pinned apps in the user's order, already filtered to visible + unlocked. */
  pinnedApps: ResolvedWorkspaceApp[];
  /** Open an app the way the shell does (locked → upgrade modal path lives in the shell). */
  onOpenApp: (app: ResolvedWorkspaceApp) => void;
  /** Product terminology overrides (e.g. contacts → clients). */
  labelOverrides: Partial<Record<WorkspaceAppId, string>>;
}

export const WorkspaceChromeContext = createContext<WorkspaceChromeValue | null>(null);

export const useWorkspaceChrome = (): WorkspaceChromeValue | null => useContext(WorkspaceChromeContext);

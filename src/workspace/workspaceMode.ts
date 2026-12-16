/**
 * Workspace mode — the Classic / Modern presentation layer switch.
 *
 * Classic is the existing Sidebar + Header shell and remains the default.
 * Modern is the new launcher + tabs shell (Round 2 of the PracticePro
 * Workspace plan). The preference is per-user (the same storage discipline
 * as themeStorage: a cross-account leak would show one firm's workspace
 * choice to another) and is stored locally so it survives reloads without
 * a schema change.
 *
 * No backend state: this is a presentation preference only (guardrail 1 —
 * no schema changes for navigation/workspace UI).
 */

export type WorkspaceMode = 'classic' | 'modern';

const MODE_KEY_PREFIX = 'practicepro_workspace_mode_';

const storageKey = (userId?: string | null) =>
  `${MODE_KEY_PREFIX}${userId || 'anonymous'}`;

const readStorage = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeStorage = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable (private mode / quota) — preference is session-only */
  }
};

export const loadWorkspaceMode = (userId?: string | null): WorkspaceMode => {
  const stored = readStorage(storageKey(userId));
  return stored === 'modern' ? 'modern' : 'classic';
};

export const saveWorkspaceMode = (userId: string | null | undefined, mode: WorkspaceMode) => {
  writeStorage(storageKey(userId), mode);
};

/** True when the Modern shell may render. Desktop only — the mobile shell
 *  keeps the proven BottomNav experience (Round 6 handles responsive
 *  verification; until then a phone always gets Classic). */
export const canUseModernWorkspace = (isMobile: boolean) => !isMobile;

/** Cross-component event: the command palette opens the launcher (Round 5). */
export const LAUNCHER_OPEN_EVENT = 'practicepro:open-launcher';

export const WORKSPACE_MODE_LABEL: Record<WorkspaceMode, string> = {
  classic: 'Classic workspace',
  modern: 'Modern workspace',
};

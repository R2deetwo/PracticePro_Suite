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

/**
 * ATRIUM §8 — which products default to the Modern tabbed workspace when a
 * user has never made an explicit choice. Atrium (property/shortlet) only:
 * "new Atrium users default to Modern … Do not change VEGA defaults
 * unintentionally" — Vega, Komplete and Sentry keep the Classic default,
 * and a STORED preference (Classic or Modern) always wins over any default.
 */
export const isModernDefaultProduct = (raw?: string | null): boolean => {
  const p = String(raw || '').toLowerCase().trim();
  return p === 'property' || p === 'atrium' || p === 'shortlet';
};

export const loadWorkspaceMode = (
  userId?: string | null,
  opts?: { defaultForProduct?: string | null }
): WorkspaceMode => {
  const stored = readStorage(storageKey(userId));
  // An explicit stored choice ALWAYS wins — existing users never see an
  // unwanted interface change, and an explicit Classic selection is sticky.
  if (stored === 'modern' || stored === 'classic') return stored;
  // ATRIUM §8: brand-new Atrium users (no stored key) get the Modern shell.
  if (opts?.defaultForProduct && isModernDefaultProduct(opts.defaultForProduct)) return 'modern';
  return 'classic';
};

export const saveWorkspaceMode = (userId: string | null | undefined, mode: WorkspaceMode) => {
  writeStorage(storageKey(userId), mode);
};

/** True when the Modern shell may render. ROUND 6 (mobile cutover): the
 *  shell is responsive — the icon rail shows at `md` and up, and phones
 *  get a thumb-friendly h-14 app bar with the same launcher + tabs model —
 *  so Modern is available on EVERY viewport and Classic stays the default
 *  mode. This stays a named policy function (not an inline `true`) so a
 *  future staged rollout can re-tighten eligibility in exactly one place. */
export const canUseModernWorkspace = (isMobile: boolean) => {
  void isMobile;
  return true;
};

/** Cross-component event: the command palette opens the launcher (Round 5). */
export const LAUNCHER_OPEN_EVENT = 'practicepro:open-launcher';

export const WORKSPACE_MODE_LABEL: Record<WorkspaceMode, string> = {
  classic: 'Classic workspace',
  modern: 'Modern workspace',
};

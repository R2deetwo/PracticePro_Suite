/**
 * Workspace launcher preferences — pinned and recently used apps.
 *
 * Per-user, localStorage-backed, best-effort. These are presentation
 * preferences only (no schema change). A corrupt or absent value simply
 * falls back to the defaults; nothing here can break navigation.
 */
import type { WorkspaceAppId } from './appRegistry';

const PINNED_PREFIX = 'practicepro_workspace_pinned_';
const RECENT_PREFIX = 'practicepro_workspace_recent_';
export const MAX_RECENT_APPS = 6;

const readJson = (key: string): unknown => {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const writeJson = (key: string, value: unknown) => {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable — preference is session-only */
  }
};

const asIdList = (value: unknown): WorkspaceAppId[] =>
  Array.isArray(value)
    ? value.filter((id): id is WorkspaceAppId => typeof id === 'string')
    : [];

export const loadPinnedApps = (userId?: string | null): WorkspaceAppId[] =>
  asIdList(readJson(`${PINNED_PREFIX}${userId || 'anonymous'}`));

export const savePinnedApps = (userId: string | null | undefined, ids: WorkspaceAppId[]) =>
  writeJson(`${PINNED_PREFIX}${userId || 'anonymous'}`, ids);

export const loadRecentApps = (userId?: string | null): WorkspaceAppId[] =>
  asIdList(readJson(`${RECENT_PREFIX}${userId || 'anonymous'}`)).slice(0, MAX_RECENT_APPS);

export const saveRecentApps = (userId: string | null | undefined, ids: WorkspaceAppId[]) =>
  writeJson(`${RECENT_PREFIX}${userId || 'anonymous'}`, ids.slice(0, MAX_RECENT_APPS));

/** Move an id to the front of a recent list, de-duplicated and capped. */
export const pushRecentApp = (recent: WorkspaceAppId[], id: WorkspaceAppId): WorkspaceAppId[] =>
  [id, ...recent.filter((existing) => existing !== id)].slice(0, MAX_RECENT_APPS);

// ── Split view persistence (Round 4) ─────────────────────────────────────
// Only the PANE RATIO persists — which records are compared is session
// state (it follows the open tabs), so a stale key can never point at a
// closed or foreign record.

const SPLIT_PREFIX = 'practicepro_workspace_split_';
export const MIN_SPLIT_RATIO = 20;
export const MAX_SPLIT_RATIO = 60;

export const loadSplitRatio = (userId?: string | null): number => {
  try {
    const raw = window.localStorage.getItem(`${SPLIT_PREFIX}${userId || 'anonymous'}`);
    const value = raw ? Number(raw) : NaN;
    if (!Number.isFinite(value)) return 32;
    return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, value));
  } catch {
    return 32;
  }
};

export const saveSplitRatio = (userId: string | null | undefined, ratio: number) => {
  try {
    const clamped = Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, Math.round(ratio)));
    window.localStorage.setItem(`${SPLIT_PREFIX}${userId || 'anonymous'}`, String(clamped));
  } catch {
    /* storage unavailable — ratio is session-only */
  }
};

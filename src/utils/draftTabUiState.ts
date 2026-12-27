/**
 * draftTabUiState — per-document DraftPro WORKSPACE TAB UI state
 * (2026-12-27, DraftPro multi-tab workspace round).
 *
 * REQUIREMENT (multi-tab #3/#4): users switch between document tabs without
 * losing document state, and each document keeps its OWN editing state and
 * scroll position. The DOCUMENT content already persists per draftKey
 * (utils/draftSession.ts); this store completes the picture for the UI
 * state that a keyed editor instance loses on remount:
 *   • scroll position (scaled canvas scrollTop)
 *   • the zoom it was viewed at
 *   • the ProseMirror selection (cursor position "where practical")
 *   • ribbon/outline/focus-mode preferences
 *
 * Module-scope Map, like the workspace dirty-key store — deliberately NOT
 * persisted (a stale scroll offset has no value across sessions) and NEVER
 * document content (content lives only in draft sessions).
 */

export interface DraftTabUiState {
    /** #draftpro-scroll-area scrollTop at the moment of switch. */
    scrollTop?: number;
    /** Canvas zoom in force when scrollTop was captured. */
    zoom?: number;
    /** ProseMirror selection (anchor/head) — restored when practical. */
    selection?: { anchor: number; head: number };
    /** Editor chrome preferences. */
    focusMode?: boolean;
    outlineOpen?: boolean;
}

const store = new Map<string, DraftTabUiState>();

export function saveDraftTabUiState(key: string, state: DraftTabUiState): void {
    if (!key) return;
    store.set(key, { ...store.get(key), ...state });
}

export function loadDraftTabUiState(key: string): DraftTabUiState | null {
    if (!key) return null;
    return store.get(key) ?? null;
}

export function clearDraftTabUiState(key: string): void {
    store.delete(key);
}

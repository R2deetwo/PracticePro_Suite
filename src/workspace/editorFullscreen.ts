/**
 * editorFullscreen — the DraftPro FULL-SCREEN mode store (2026-12-27).
 *
 * A genuine full-screen mode for document work: the outer application chrome
 * (app header, mobile app bar) hides, while the document editing surface,
 * the workspace tab strip (useful when several packet documents are open),
 * the save status and an obvious exit control remain. Module store +
 * useSyncExternalStore, the same pattern as launcherState — the editor (deep
 * inside the tree) can toggle it and the shell reacts without prop drilling.
 *
 * Escape exits (the shell registers on the shared escape stack, so active
 * modals sit ABOVE this handler and never conflict), and exiting restores
 * the previous application context untouched — nothing unmounts.
 */

import { useSyncExternalStore } from 'react';

let open = false;
const listeners = new Set<() => void>();

function emit(): void {
    for (const l of listeners) l();
}

export function isEditorFullscreen(): boolean {
    return open;
}

export function setEditorFullscreen(next: boolean): void {
    if (open === next) return;
    open = next;
    emit();
}

export function toggleEditorFullscreen(): void {
    setEditorFullscreen(!open);
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function getSnapshot(): boolean {
    return open;
}

/** Reactive read for components. */
export function useEditorFullscreen(): boolean {
    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

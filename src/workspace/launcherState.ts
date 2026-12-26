/**
 * launcherState — the ONE open/closed state of the Modern Workspace's
 * application launcher (AppLauncher overlay).
 *
 * Why a store and not component state: the launcher is now opened from TWO
 * pieces of chrome — the four-square AppTrayLauncher in the horizontal top
 * bar (Header) and the phone app bar (ModernWorkspaceShell) — while the
 * AppLauncher overlay itself stays mounted by the shell. A single
 * module-level store (useSyncExternalStore) lets the header trigger carry a
 * truthful aria-expanded and TOGGLE the real launcher closed again, without
 * threading callbacks through App.tsx and without a second tab/launcher
 * manager. The command palette's LAUNCHER_OPEN_EVENT path keeps working —
 * it routes through setLauncherOpen(true) in ModernWorkspaceShell.
 *
 * Backend-free by construction: plain module state, no Convex, no storage.
 */
import { useSyncExternalStore } from 'react';

let open = false;
const listeners = new Set<() => void>();

const emit = () => { listeners.forEach((l) => l()); };

export const getLauncherOpen = (): boolean => open;

export const setLauncherOpen = (next: boolean): void => {
  if (next === open) return;
  open = next;
  emit();
};

export const toggleLauncher = (): void => setLauncherOpen(!open);

export const subscribeLauncher = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** Reactive pair for any chrome that opens/closes the launcher. */
export function useLauncherOpen(): [boolean, (next: boolean) => void] {
  const isOpen = useSyncExternalStore(subscribeLauncher, getLauncherOpen, getLauncherOpen);
  return [isOpen, setLauncherOpen];
}

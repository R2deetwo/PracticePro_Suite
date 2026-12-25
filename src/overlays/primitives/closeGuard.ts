/**
 * closeGuard — shared unsaved-change guard registry (Phase 3).
 *
 * The interaction standard says: in-progress operations prevent accidental
 * dismissal, and a dismissal must never silently destroy unsaved work. For
 * big forms (PropertyForm, MatterForm) the form — not the shell — knows
 * whether it is dirty, so the form registers a guard here while it is
 * mounted and every shell dismissal path (Escape via the escape stack,
 * backdrop click, header close, the shell's `confirmClose` prop default)
 * consults the topmost guard first.
 *
 * Contract:
 *   - `registerCloseGuard(fn)` while the form is mounted (call with `null`
 *     in the unmount cleanup to unregister).
 *   - `runCloseGuard()` returns true when the close may proceed (no guard,
 *     or the topmost guard approves). Returning false cancels the close —
 *     the guard is expected to surface its own confirmation.
 *   - Registrations form a stack: when two guarded overlays coexist (e.g. a
 *     registry modal opened above the dock), the LAST registered wins until
 *     it unmounts. Registration/unregistration is symmetric (mount effect /
 *     cleanup), so the stack discipline holds.
 *
 * Pure module — no React import — so it is unit-testable in isolation.
 */

export type CloseGuardFn = () => boolean;

const guardStack: CloseGuardFn[] = [];

/** Register the active guard. Pass `null` to unregister (cleanup). */
export function registerCloseGuard(fn: CloseGuardFn | null): void {
  if (fn) {
    guardStack.push(fn);
  } else {
    guardStack.pop();
  }
}

/** true = close may proceed; false = a guard vetoed it (it shows its own prompt). */
export function runCloseGuard(): boolean {
  const top = guardStack[guardStack.length - 1];
  return top ? top() : true;
}

/** Test/inspection helper — number of currently registered guards. */
export function closeGuardDepth(): number {
  return guardStack.length;
}

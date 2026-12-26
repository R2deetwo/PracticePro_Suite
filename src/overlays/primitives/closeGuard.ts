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
 *   - `registerCloseGuard(fn)` while the form is mounted; the returned
 *     function unregisters BY IDENTITY (call it in the unmount cleanup).
 *     Identity-based unregistration keeps the stack correct even when two
 *     guarded overlays unmount out of registration order — the old
 *     pop-on-null contract silently removed the WRONG guard in that case.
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

/** Register the active guard. Returns the identity-based unregister
 *  function for the cleanup path (order-independent — see
 *  removeCloseGuard below). Passing `null` is still accepted (legacy call
 *  sites) and yields a no-op unregister. */
export function registerCloseGuard(fn: CloseGuardFn | null): () => void {
  if (fn) {
    guardStack.push(fn);
    return () => {
      const idx = guardStack.indexOf(fn);
      if (idx !== -1) guardStack.splice(idx, 1);
    };
  }
  return () => {};
}

/**
 * Remove a SPECIFIC guard by identity (overlay reliability round
 * 2026-12-26). The legacy `registerCloseGuard(null)` pop is only correct
 * when guards unmount in exact LIFO order; when a parent form unmounts
 * while a nested guarded form stays mounted, the pop removes the LIVE
 * guard and leaves the unmounted one registered — a zombie guard then
 * either vetoes closes forever or (worse) approves them, silently
 * discarding the live form's unsaved edits. Identity-based removal makes
 * unregister order-independent.
 */
export function removeCloseGuard(fn: CloseGuardFn): void {
  const idx = guardStack.lastIndexOf(fn);
  if (idx >= 0) guardStack.splice(idx, 1);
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

/**
 * Test/diagnostic reset — clears the whole registry (the identity-based
 * contract removed the legacy `registerCloseGuard(null)` pop, so a suite
 * that needs a clean slate between tests calls THIS instead: draining by
 * re-registering placeholder guards would never decrement (each register
 * pushes; the unregister happens only after the loop — an infinite loop
 * that OOMs the worker). Production code must never call this; tests use
 * it in beforeEach/afterEach exactly like escapeStackDepth().
 */
export function resetCloseGuards(): void {
  guardStack.length = 0;
}

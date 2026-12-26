/**
 * bodyScrollLock — reference-counted body scroll lock for stacked overlays.
 *
 * OVERLAY RELIABILITY ROUND (2026-12-26): ModalShell and useOverlayBehavior
 * each saved/restored `document.body.style.overflow` independently. With a
 * stacked pair (registry modal → unsaved-changes confirm, docked panel →
 * sub-drawer) the SECOND overlay saved "hidden" as ITS original value, so
 * whichever overlay's effect cleaned up last decided the final body state:
 *
 *   • close the top overlay alone  → the bottom overlay stayed locked (ok by
 *     accident, because the top's saved "original" was "hidden"), but
 *   • unmount both together (tab switch, navigation) → cleanup order decided
 *     between "hidden" and the real original — the body could stay
 *     scroll-locked FOREVER after every overlay was gone (the reported
 *     "page won't scroll after closing the confirm" class), or unlock while
 *     the bottom overlay was still open.
 *
 * A reference count makes the state a function of HOW MANY overlays are
 * open, not of effect teardown order: the first lock captures and applies
 * the real original, every further lock is a no-op, and the body is
 * restored exactly when the LAST lock is released. Scrollbar-width padding
 * is likewise applied once and restored once.
 *
 * Both consumers (ModalShell, useOverlayBehavior) call acquireBodyScrollLock
 * from their open-effect and return the release function as the cleanup.
 */
let lockCount = 0;
let savedOverflow: string = '';
let savedPaddingRight: string = '';

/** Acquire one body scroll lock. Returns the release function (idempotent
 *  per acquisition — call it exactly once from the effect cleanup). */
export function acquireBodyScrollLock(): () => void {
  if (lockCount === 0) {
    savedOverflow = document.body.style.overflow;
    savedPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
  }
  lockCount++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    lockCount = Math.max(0, lockCount - 1);
    if (lockCount === 0) {
      document.body.style.overflow = savedOverflow;
      document.body.style.paddingRight = savedPaddingRight;
    }
  };
}

/** Test/diagnostic hook: how many overlays currently hold the body lock. */
export function bodyScrollLockDepth(): number {
  return lockCount;
}

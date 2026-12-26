/**
 * useUnsavedFormGuard — Phase 3 unsaved-change protection for the big forms.
 *
 * The interaction standard says: in-progress operations prevent accidental
 * dismissal, and a dismissal must never silently destroy unsaved work. The
 * two highest-traffic forms (PropertyForm, MatterForm) host long, mostly
 * unsaved editing sessions — before this hook, Escape / backdrop / header
 * close went straight to onClose and a stray click destroyed the session
 * (the same defect class the Phase-1 escape stack fixed for nested chains).
 *
 * Mechanics:
 *   - The form reports dirtiness via `markDirty` (wire to the root
 *     <form onChange>) or by passing an existing touched ref (PropertyForm's
 *     formTouched) — one source of truth either way.
 *   - The hook registers a guard in the shared closeGuard registry
 *     (closeGuard.ts) for as long as the form is mounted; ModalLayer and
 *     DockedModal route their ModalShell dismissals through that registry.
 *   - `guardedClose()` is the ONE guarded close attempt: clean (or clean-up
 *     after a successful save — the caller clears the ref) → true and the
 *     caller closes; dirty → an in-product confirm ("Discard changes?") and
 *     false (the prompt's Discard performs the real close itself).
 *   - While a submit is in flight the guard vetoes dismissal without a
 *     prompt — an interrupted save must never be dismissed blind.
 *
 * `confirm` may be supplied when the form already owns a useConfirm()
 * instance (PropertyForm does); the hook then renders no dialog of its own.
 */
import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { registerCloseGuard, removeCloseGuard } from './closeGuard';

export interface UnsavedFormGuardOptions {
  /** The form's real close (unguarded) — called by the prompt's Discard. */
  onClose: () => void;
  /** True while a submit is in flight — dismissal is vetoed, not prompted. */
  isSubmitting?: boolean;
  /** Reuse an existing touched ref (single source of truth). */
  dirtyRef?: MutableRefObject<boolean>;
  /** Reuse an existing confirm() (single ConfirmDialog instance). */
  confirm?: (opts: {
    title?: string;
    message?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
  }) => Promise<boolean>;
}

export function useUnsavedFormGuard({ onClose, isSubmitting = false, dirtyRef: externalDirtyRef, confirm: externalConfirm }: UnsavedFormGuardOptions) {
  const ownConfirm = useConfirm();
  const confirmFn = externalConfirm ?? ownConfirm.confirm;
  const ConfirmDialog = externalConfirm ? null : ownConfirm.ConfirmDialog;

  const dirtyRef = externalDirtyRef ?? useRef(false);
  const submittingRef = useRef(isSubmitting);
  submittingRef.current = isSubmitting;

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // The single guarded close attempt. true = caller may close; false = a
  // prompt (or an in-flight submit veto) owns the outcome.
  const guardedClose = useCallback((): boolean => {
    if (submittingRef.current) return false; // never dismiss an in-flight save
    if (!dirtyRef.current) return true;
    void (async () => {
      const discard = await confirmFn({
        title: 'Discard unsaved changes?',
        message: 'This form has changes that are not saved yet. Closing now loses them.',
        confirmLabel: 'Discard changes',
        cancelLabel: 'Keep editing',
        danger: true,
      });
      if (discard) {
        dirtyRef.current = false;
        onCloseRef.current();
      }
    })();
    return false;
  }, [confirmFn, dirtyRef]);

  // Registered for the form's whole mounted lifetime. Removed BY IDENTITY
  // (not the legacy LIFO pop): when a parent form unmounts while a nested
  // guarded form stays mounted, the pop would remove the LIVE guard and
  // leave a zombie one registered — the nested form's unsaved edits could
  // then be discarded without a prompt (closeGuard.ts, 2026-12-26).
  useEffect(() => {
    registerCloseGuard(guardedClose);
    return () => removeCloseGuard(guardedClose);
  }, [guardedClose]);

  const markDirty = useCallback(() => {
    dirtyRef.current = true;
  }, [dirtyRef]);

  return { guardedClose, markDirty, dirtyRef, ConfirmDialog };
}

/**
 * escapeStack — topmost-first Escape discipline for stacked overlays.
 *
 * OVERLAY-AUDIT D3 (2026-12-19): every overlay owned its own window-level
 * Escape listener, so an open chain (registry modal → nested gate → receipt
 * drawer) closed ALL AT ONCE on one Escape press — including unsaved form
 * state in the parent. Nested overlays with no listener at all (ReceiptModal,
 * OnboardUnitLedgerModal) let the PARENT's Escape fire instead, closing the
 * entire chain behind the user's back.
 *
 * The fix is one shared stack: overlays register a close handler while open
 * and unregister on close; the dispatcher invokes ONLY the topmost handler.
 * A child overlay therefore closes by itself and never accidentally closes
 * its parent, and a parent's Escape is inert while a child sits above it.
 *
 * Adoption:
 *   - ModalShell (the registry modal chrome) registers here.
 *   - useOverlayBehavior (the standalone-overlay contract) registers here.
 *   - Bespoke overlays that previously wired their own window/document
 *     listeners (ComposeModal, QuickPaymentDrawer) register here so they
 *     stack correctly with everything above and below them.
 *
 * Deliberately NOT adopted: DocumentPreviewModal — it layers Escape through
 * the viewer containers and the history sentinel by design (reading mode
 * exits first, then the preview); it does not fight other overlays because
 * it sits at modalPeak, above everything else.
 *
 * Portals/menu primitives that stop Escape propagation (the shared Menu,
 * date pickers) keep working: they intercept the key before this
 * bubble-phase window listener sees it.
 */
type EscapeHandler = (e: KeyboardEvent) => void;

const stack: EscapeHandler[] = [];
let listenerAttached = false;

function handleKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  const top = stack[stack.length - 1];
  if (top) top(e);
}

function ensureListener() {
  if (listenerAttached) return;
  window.addEventListener('keydown', handleKeyDown);
  listenerAttached = true;
}

/** Register a close handler. Returns the unregister function. The handler
 *  fires only while it is the TOPMOST entry — later-opened overlays shadow
 *  earlier ones until they close (LIFO). */
export function pushEscapeHandler(handler: EscapeHandler): () => void {
  stack.push(handler);
  ensureListener();
  return () => {
    const idx = stack.lastIndexOf(handler);
    if (idx >= 0) stack.splice(idx, 1);
    if (stack.length === 0 && listenerAttached) {
      window.removeEventListener('keydown', handleKeyDown);
      listenerAttached = false;
    }
  };
}

/** Test/diagnostic hook: how many overlays currently hold Escape. */
export function escapeStackDepth(): number {
  return stack.length;
}

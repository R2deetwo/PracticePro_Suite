/**
 * ModalShell — Standardized modal wrapper for ALL modals in PracticePro.
 *
 * This is the new source of truth for modal presentation. It mirrors the
 * existing `<Modal>` component's accessibility/keyboard behavior (focus trap,
 * ESC close, body scroll lock, brand accent bar) and adds:
 *   - `position: 'center' | 'right' | 'left'` for docked variants
 *   - `presentation: 'center' | 'fullscreen'` for full-screen overlays
 *   - Z_TIERS reference instead of hardcoded z-index literals
 *
 * The legacy `<Modal>` component still exists for backward compat — new
 * modals should use `<ModalShell>` and add themselves to modalRegistry.tsx.
 *
 * Usage:
 *   <ModalShell isOpen={true} onClose={close} title="Edit Matter" size="lg">
 *     <MatterForm ... />
 *   </ModalShell>
 */
import React, { useEffect, useState, useRef, useCallback } from 'react';
import { XIcon } from '../../constants';
import { Z_TIERS } from '../constants';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { pushEscapeHandler } from './escapeStack';
import { acquireBodyScrollLock } from './bodyScrollLock';

// PHASE 3 (interaction polish round): overlays that host long forms can
// register an unsaved-change guard — ModalShell routes EVERY dismissal path
// (Escape, backdrop, header close) through it. Returning false cancels the
// close; the guard is expected to surface its own confirmation. The default
// guard (ModalLayer / DockedModal pass runCloseGuard) consults the shared
// closeGuard registry that the mounted form controls.
import { runCloseGuard } from './closeGuard';

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl' | 'full';
export type ModalPosition = 'center' | 'right' | 'left';

interface ModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  /** PHASE 3 (form anatomy): context line rendered under the title — the
   *  record identity ("20 Westsyde Drive · Owner: C. Obi") or the task's
   *  scope. One muted line, never wraps the header into two rows on mobile. */
  subtitle?: React.ReactNode;
  size?: ModalSize;
  hideHeader?: boolean;
  position?: ModalPosition;
  /** When true, the modal fills the viewport (no backdrop, no rounded card). Used for full-screen overlays like MatterIngestionWizard. */
  fullscreen?: boolean;
  /** Render without the gradient accent bar at the top. */
  hideAccentBar?: boolean;
  children: React.ReactNode;
  /** PHASE 3 (DockedModal unification): explicit z rung override for shells
   *  that MUST keep their governed ladder position (the ALOA dock stays at
   *  `docked` 2101). Defaults to Z_TIERS.modal — nothing else changes. */
  zTier?: number;
  /** PHASE 3 (unsaved-change protection): every dismissal path (Escape via
   *  the stack, backdrop click, header close) runs this first — return false
   *  to cancel the close (the guard shows its own confirmation). */
  confirmClose?: () => boolean;
  /** Optional element to render in the header's right side (next to the close button). */
  headerActions?: React.ReactNode;
  /** C3 (overlay anatomy): optional footer action row — the PRIMARY and
   *  SECONDARY actions live here, pinned under the scrolling body so they
   *  stay reachable without scrolling long forms. Rendered only when
   *  supplied; modals that draw their own action rows are untouched. */
  footer?: React.ReactNode;
  /** UX-01: chrome overrides ported from the legacy Modal so the themed
   *  auth surfaces (AUTH_THEMES) keep their product skins through the
   *  unified render path. Defaults match the previous Modal defaults. */
  overlayClass?: string;
  cardClass?: string;
  accentBarClass?: string;
}

const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: 'sm:max-w-lg',
  md: 'sm:max-w-2xl',
  lg: 'sm:max-w-4xl',
  xl: 'sm:max-w-5xl lg:max-w-6xl xl:max-w-7xl',
  full: 'sm:max-w-[95vw]',
};

export const ModalShell: React.FC<ModalShellProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  size = 'md',
  hideHeader = false,
  position = 'center',
  fullscreen = false,
  hideAccentBar = false,
  children,
  footer,
  zTier,
  confirmClose,
  headerActions,
  overlayClass,
  cardClass,
  accentBarClass,
}) => {
  const [isMounted, setIsMounted] = useState(false);
  const [isAnimatingIn, setIsAnimatingIn] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);

  // Focus trap (Tab/Shift+Tab cycles inside the modal, ESC closes)
  useFocusTrap(modalRef, isOpen && isMounted);

  // Lock body scroll when open — REFERENCE-COUNTED via the shared primitive
  // (bodyScrollLock.ts): stacked overlays (registry modal → unsaved-changes
  // confirm, docked panel → sub-drawer) must not fight over the restore.
  // The body unlocks exactly when the LAST overlay closes, under any effect
  // teardown order.
  useEffect(() => {
    if (!isOpen) return;
    return acquireBodyScrollLock();
  }, [isOpen]);

  // PHASE 3: one guarded dismissal path for Escape, backdrop and header
  // close. confirmClose (default: the shared closeGuard registry) may cancel
  // the close — e.g. when a form holds unsaved edits it shows its own
  // "Discard changes?" prompt instead of silently destroying them.
  //
  // Overlay reliability round (2026-12-26): the dismissal path reads the
  // CURRENT props through refs, so requestClose's identity is stable. The
  // Escape-stack registration below depends on requestClose — an unstable
  // identity (inline onClose/confirmClose from the parent) re-registered on
  // EVERY parent re-render, which popped and re-pushed this modal's handler
  // and MOVED IT TO THE TOP of the shared stack even while a nested child
  // (soft gate, receipt drawer, confirm) sat above it. One Escape then
  // closed this modal — and its unsaved form state — instead of the child.
  const onCloseRef = useRef(onClose);
  const confirmCloseRef = useRef(confirmClose);
  useEffect(() => {
    onCloseRef.current = onClose;
    confirmCloseRef.current = confirmClose;
  });

  const requestClose = useCallback(() => {
    const guard = confirmCloseRef.current ?? runCloseGuard;
    if (!guard()) return;
    onCloseRef.current();
  }, []);

  // ESC key closes — VIA THE SHARED ESCAPE STACK (overlay-audit D3).
  // The old window-level listener stayed live while nested overlays (soft
  // gate, receipt drawer, document preview) sat above the modal, so one
  // Escape closed the ENTIRE chain including unsaved form state. The stack
  // invokes only the topmost handler: a child overlay closes alone; this
  // modal's Escape is inert while anything registered later is still open.
  // Registered ONCE per open — requestClose is identity-stable (refs above).
  useEffect(() => {
    if (!isOpen) return;
    return pushEscapeHandler(requestClose);
  }, [isOpen, requestClose]);

  // Mount/unmount with animation
  useEffect(() => {
    let unmountTimer: number;
    if (isOpen) {
      setIsMounted(true);
      requestAnimationFrame(() => setIsAnimatingIn(true));
    } else {
      setIsAnimatingIn(false);
      unmountTimer = window.setTimeout(() => setIsMounted(false), 200);
    }
    return () => window.clearTimeout(unmountTimer);
  }, [isOpen]);

  // ─── Keyboard-aware resizing (mobile) ────────────────────────────────
  // On Android/iOS WebView, the soft keyboard shrinks visualViewport.
  // We track its height and cap the modal's maxHeight so it stays visible
  // above the keyboard. This is the most reliable cross-device approach —
  // it works even when CSS dvh units don't update (a known Android bug).
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    if (!isOpen) {
      setKeyboardHeight(0);
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;

    const update = () => {
      const potentialKeyboard = window.innerHeight - vv.height;
      setKeyboardHeight(potentialKeyboard > 150 ? potentialKeyboard : 0);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [isOpen]);

  // MOBILE SCROLL FIX (atrium brief §4): the cap above clears only when
  // visualViewport fires resize/scroll — and some WebViews skip the final
  // event on keyboard-close (the same class of bug the comment above cites),
  // leaving the sheet permanently capped so expanded accordion content
  // cannot fit or scroll. Safety net: when focus leaves a field, re-run the
  // SAME computation shortly after — a pure recompute that is idempotent
  // when the viewport data is fresh and self-corrects when a late event
  // lands. The cap's semantics themselves are untouched.
  useEffect(() => {
    if (!isOpen) return;
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const potentialKeyboard = window.innerHeight - vv.height;
      setKeyboardHeight(potentialKeyboard > 150 ? potentialKeyboard : 0);
    };
    const handleFocusOut = () => {
      window.setTimeout(update, 350);
    };
    window.addEventListener('focusout', handleFocusOut);
    return () => window.removeEventListener('focusout', handleFocusOut);
  }, [isOpen]);

  // ─── Keyboard-aware field scrolling (owner polish round 2026-12-16) ───
  // With the soft keyboard open, Android/iOS frequently FAIL to scroll a
  // fixed-position overflow container to the focused field — the classic
  // "Edit Matter → Suit Number hidden behind the keyboard" defect (the
  // keyboard-aware maxHeight cap above shrinks the sheet, but nothing
  // scrolls the field into the shrunken viewport). Track the focused
  // element and re-center it on focusin and on every visualViewport
  // resize while the keyboard is up. Desktop is untouched: the handler
  // only engages when keyboardHeight > 0.
  const focusScrollTimerRef = useRef<number | null>(null);

  const scrollFocusedIntoView = useCallback(() => {
    const card = modalRef.current;
    const el = document.activeElement as HTMLElement | null;
    if (!card || !el || !card.contains(el)) return;
    const tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && !(el as any).isContentEditable) return;
    if (focusScrollTimerRef.current) window.clearTimeout(focusScrollTimerRef.current);
    focusScrollTimerRef.current = window.setTimeout(() => {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 150);
  }, []);

  useEffect(() => {
    if (!isOpen || keyboardHeight <= 0) return;
    const card = modalRef.current;
    card?.addEventListener('focusin', scrollFocusedIntoView);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', scrollFocusedIntoView);
    vv?.addEventListener('scroll', scrollFocusedIntoView);
    return () => {
      card?.removeEventListener('focusin', scrollFocusedIntoView);
      vv?.removeEventListener('resize', scrollFocusedIntoView);
      vv?.removeEventListener('scroll', scrollFocusedIntoView);
      if (focusScrollTimerRef.current) {
        window.clearTimeout(focusScrollTimerRef.current);
        focusScrollTimerRef.current = null;
      }
    };
  }, [isOpen, keyboardHeight, scrollFocusedIntoView]);

  if (!isMounted) return null;

  // ─── Position classes ────────────────────────────────────────────────
  // CENTER (overlay-audit D15): the wrapper is overflow-hidden — the CARD
  // BODY is the single scroll owner. The old wrapper overflow-y-auto made
  // two competing scroll containers whenever content exceeded the card cap
  // (nested scrollbars, double-scrollbar jump). Mobile keeps items-end:
  // the card is h-full there, so the wrapper never needs to scroll.
  const wrapperClasses = fullscreen
    ? 'fixed inset-0'
    : position === 'center'
      ? 'fixed inset-0 flex items-end sm:items-center justify-center sm:p-4 overflow-hidden'
      : position === 'right'
        ? 'fixed inset-0 flex items-stretch justify-end'
        : 'fixed inset-0 flex items-stretch justify-start';

  // PHASE 3 (DockedModal unification): right/left surfaces are REPLACED by
  // cardClass when one is supplied — the dock needs its exact 480px surface
  // recipe (blur + 95% opacity) and a width override; a composed max-w-md
  // would fight the override at the CSS layer. Center keeps the auth-theme
  // replace semantics it already had.
  const dockedSurface =
    position === 'right'
      ? 'relative bg-white dark:bg-zinc-900 shadow-xl flex flex-col overflow-hidden h-full w-full max-w-md border-l border-slate-200 dark:border-zinc-700'
      : 'relative bg-white dark:bg-zinc-900 shadow-xl flex flex-col overflow-hidden h-full w-full max-w-md border-r border-slate-200 dark:border-zinc-700';

  // UX-01: cardClass overrides the surface colour/border chunk (mirrors
  // the legacy Modal's override semantics — themed auth skins supply
  // their own card look; everything else keeps the default card).
  const cardClasses = cardClass
    ? (fullscreen
        ? `w-full h-full flex flex-col overflow-hidden ${cardClass}`
        : position === 'center'
          ? `relative rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col overflow-hidden w-full ${cardClass} ${SIZE_CLASSES[size]} h-full sm:h-auto sm:max-h-[90vh]`
          : dockedSurface.replace('max-w-md', '').replace(/\s+/g, ' ') + ' ' + cardClass)
    : fullscreen
    ? 'w-full h-full bg-white dark:bg-zinc-900 flex flex-col overflow-hidden'
    : position === 'center'
      ? `relative bg-white dark:bg-zinc-900 rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col overflow-hidden border border-slate-200 dark:border-zinc-700 w-full ${SIZE_CLASSES[size]} h-full sm:h-auto sm:max-h-[90vh]`
      : dockedSurface;

  const enterAnim =
    position === 'center' && !fullscreen
      ? isAnimatingIn
        ? 'opacity-100 translate-y-0 scale-100'
        : 'opacity-0 translate-y-4 scale-[0.99]'
      : position === 'right'
        ? isAnimatingIn
          ? 'translate-x-0'
          : 'translate-x-full'
        : position === 'left'
          ? isAnimatingIn
            ? 'translate-x-0'
            : '-translate-x-full'
          : 'opacity-100';

  const transitionClass =
    position === 'center' && !fullscreen
      ? 'transition-all duration-150 ease-out'
      : 'transition-transform duration-200 ease-out';

  return (
    <div
      className={wrapperClasses}
      style={{ zIndex: zTier ?? Z_TIERS.modal }}
      // V7 (E: accessible naming): hideHeader modals (confirmations, themed
      // auth) never render the #modal-title element, so aria-labelledby
      // would dangle. Fall back to an aria-label built from the same title
      // prop — ported from the legacy Modal (UX-01).
      {...(hideHeader ? { 'aria-label': title } : { 'aria-labelledby': 'modal-title' })}
      role="dialog"
      aria-modal="true"
    >
      {/* Backdrop — hidden for fullscreen modals (they ARE the viewport) */}
      {!fullscreen && (
        <div
          className={`fixed inset-0 transition-opacity duration-150 ease-out ${overlayClass ?? 'bg-slate-900/60 sm:backdrop-blur-sm'} ${
            isAnimatingIn ? 'opacity-100' : 'opacity-0'
          }`}
          aria-hidden="true"
          onClick={requestClose}
        />
      )}

      <div
        ref={modalRef}
        tabIndex={-1}
        className={`${cardClasses} ${enterAnim} ${transitionClass}`}
        onClick={e => e.stopPropagation()}
        style={
          keyboardHeight > 0 && !fullscreen
            ? {
                maxHeight: `calc(100% - ${keyboardHeight}px)`,
                paddingBottom: `${Math.min(keyboardHeight, 40)}px`,
              }
            : undefined
        }
      >
        {/* Brand Accent Bar */}
        {!hideAccentBar && (
          <div className={`h-1 sm:h-1.5 w-full ${accentBarClass ?? 'bg-gradient-to-r from-primary-600 via-primary-500 to-indigo-600'} flex-shrink-0`} />
        )}

        {!hideHeader && (
          <div
            className="flex-shrink-0 flex justify-between items-center px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-100 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/80 sm:backdrop-blur-md z-10"
            style={{ paddingTop: 'calc(var(--safe-area-top, env(safe-area-inset-top, 0px)) + 0.75rem)' }}
          >
            <div className="flex flex-col min-w-0">
              {title && (
                <h2
                  id="modal-title"
                  className="text-base sm:text-lg font-black text-slate-800 dark:text-zinc-100 tracking-tight leading-tight truncate pr-4"
                >
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-snug truncate pr-4 mt-0.5">
                  {subtitle}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              {headerActions}
              <button
                onClick={requestClose}
                className="active-press touch-target group flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300 dark:text-zinc-400 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-all flex-shrink-0"
                aria-label="Close modal"
              >
                <XIcon className="h-5 w-5 transition-transform group-hover:rotate-90 duration-300" />
              </button>
            </div>
          </div>
        )}

        <div
          className={`flex-1 overflow-y-auto custom-scrollbar overscroll-contain no-nav-pad ${
            size === 'xl' || fullscreen ? 'p-0' : 'px-3 py-3 sm:px-6 sm:py-5'
          }`}
        >
          {children}
        </div>

        {/* C3 (overlay anatomy): pinned action row. flex-shrink-0 keeps it
            under the scroll owner; the safe-area padding keeps it reachable
            above the home indicator on phones. */}
        {footer && (
          <div
            className="flex-shrink-0 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 px-3 py-3 sm:px-6 sm:py-4 border-t border-slate-100 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/80"
            style={{ paddingBottom: 'calc(0.75rem + var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)))' }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

export default ModalShell;

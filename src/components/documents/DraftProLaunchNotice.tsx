/**
 * DraftProLaunchNotice — the Classic-mode DraftPro fallback.
 *
 * Classic has no workspace tab strip, so a DraftPro launch must not silently
 * spawn a separate browser window. `openDraftProNewTab` raises
 * DRAFTPRO_CLASSIC_LAUNCH_EVENT and this notice offers two explicit actions:
 * switch to Modern Workspace (the draft then opens as a workspace tab) or
 * open DraftPro in a separate window — only after the user chooses it.
 *
 * QUEUE FIX (2026-12-27, VEGA multi-document round): this component used to
 * hold ONE request state, so a "Draft all" run of 4-5 documents overwrote
 * itself four times and only the LAST document was ever reachable — the
 * "Draft all only opens the first document" defect on Classic shells.
 * Launches now queue (deduplicated per draftKey) and are worked one at a
 * time; the header shows how many are waiting. Nothing is silently
 * discarded: skipping one queued draft advances to the next, and "Skip
 * remaining" is an explicit action.
 *
 * Nothing here silently discards work: switching modes only swaps the chrome
 * around the SAME content node, and cancelling keeps the current view.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '../ui';
import { useWorkspaceMode } from '../../workspace/WorkspaceModeContext';
import { useUI } from '../../contexts/UIContext';
import { Z_CLASS } from '../../overlays/constants';
import {
  DRAFTPRO_CLASSIC_LAUNCH_EVENT,
  type DraftProLaunchRequest,
} from '../../workspace/workspaceTabHost';
import {
  buildDraftProContext,
  openDraftProSeparateWindow,
} from '../../utils/tabNavigation';

export const DraftProLaunchNotice: React.FC = () => {
  const { setMode } = useWorkspaceMode();
  const { navigateTo } = useUI();
  const [queue, setQueue] = useState<DraftProLaunchRequest[]>([]);
  const [blocked, setBlocked] = useState(false);
  const titleRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const onLaunch = (event: Event) => {
      const detail = (event as CustomEvent<DraftProLaunchRequest>).detail;
      if (!detail?.draftKey) return;
      setBlocked(false);
      // Dedupe per draftKey: a re-launch of the SAME draft replaces its
      // queue entry instead of piling up a duplicate request.
      setQueue((prev) => {
        const withoutSameKey = prev.filter((r) => r.draftKey !== detail.draftKey);
        return [...withoutSameKey, detail];
      });
    };
    window.addEventListener(DRAFTPRO_CLASSIC_LAUNCH_EVENT, onLaunch);
    return () => window.removeEventListener(DRAFTPRO_CLASSIC_LAUNCH_EVENT, onLaunch);
  }, []);

  const request = queue[0] ?? null;

  useEffect(() => {
    if (!request) return;
    titleRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') skipCurrent(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  /** Drop the current request; the next queued one (if any) becomes current. */
  const skipCurrent = useCallback(() => {
    setQueue((prev) => prev.slice(1));
  }, []);

  if (!request) return null;

  const close = skipCurrent;

  const switchToModern = () => {
    // The mode swap does not remount the content node, so nothing is lost; the
    // editor then opens as a workspace tab through normal navigation.
    setMode('modern');
    navigateTo('editor', null, buildDraftProContext(request.draftKey, request.title, request.prompt, request.context));
    skipCurrent();
  };

  const openSeparateWindow = () => {
    const result = openDraftProSeparateWindow(request.draftKey, request.title, request.prompt, request.context);
    if (result === 'blocked') {
      setBlocked(true);
      return;
    }
    skipCurrent();
  };

  const waiting = queue.length - 1;

  return (
    <div
      className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center bg-slate-900/40 dark:bg-black/60 p-4`}
      role="presentation"
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="draftpro-launch-title"
        aria-describedby="draftpro-launch-body"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-xl p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="draftpro-launch-title" ref={titleRef} tabIndex={-1} className="text-base font-bold text-slate-900 dark:text-zinc-100">
            DraftPro works best inside Modern Workspace
          </h2>
          <Button variant="ghost" size="sm" onClick={close} aria-label="Skip this draft and show the next" className="shrink-0">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <p id="draftpro-launch-body" className="mt-2 text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
          DraftPro&apos;s embedded tab experience requires Modern Workspace. Switch to open
          {request.title ? ` “${request.title}”` : ' this draft'} as a workspace tab, or open DraftPro in a separate window.
        </p>
        {waiting > 0 && (
          <p className="mt-2 text-xs font-bold text-primary-600 dark:text-primary-400" role="status">
            {waiting} more drafted document{waiting === 1 ? ' is' : 's are'} waiting in this notice —
            they stay queued, nothing is lost.
          </p>
        )}
        {blocked && (
          <p role="alert" className="mt-2 text-xs text-rose-600 dark:text-rose-400">
            Your browser blocked the separate window. Allow pop-ups for this site, or switch to Modern Workspace.
          </p>
        )}
        <div className="mt-4 flex flex-col gap-2">
          <Button variant="primary" onClick={switchToModern}>
            Switch to Modern Workspace
          </Button>
          <Button variant="secondary" onClick={openSeparateWindow}>
            Open in Separate Window
          </Button>
          <div className="flex items-center justify-between">
            <Button variant="ghost" onClick={close}>
              Skip this draft
            </Button>
            {waiting > 0 && (
              <Button
                variant="bare"
                size="sm"
                onClick={() => setQueue([])}
                className="text-xs font-bold text-slate-500 hover:text-slate-700 dark:text-zinc-500 dark:hover:text-zinc-300 transition-colors"
              >
                Skip remaining ({waiting})
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default DraftProLaunchNotice;

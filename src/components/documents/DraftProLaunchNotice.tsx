/**
 * DraftProLaunchNotice — the Classic-mode DraftPro fallback.
 *
 * Classic has no workspace tab strip, so a DraftPro launch must not silently
 * spawn a separate browser window. `openDraftProNewTab` raises
 * DRAFTPRO_CLASSIC_LAUNCH_EVENT and this single notice offers two explicit
 * actions: switch to Modern Workspace (the draft then opens as a workspace
 * tab) or open DraftPro in a separate window — only after the user chooses it.
 *
 * Nothing here silently discards work: switching modes only swaps the chrome
 * around the SAME content node, and cancelling keeps the current view.
 */
import React, { useEffect, useRef, useState } from 'react';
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
  const [request, setRequest] = useState<DraftProLaunchRequest | null>(null);
  const [blocked, setBlocked] = useState(false);
  const titleRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const onLaunch = (event: Event) => {
      const detail = (event as CustomEvent<DraftProLaunchRequest>).detail;
      if (detail?.draftKey) {
        setBlocked(false);
        setRequest(detail);
      }
    };
    window.addEventListener(DRAFTPRO_CLASSIC_LAUNCH_EVENT, onLaunch);
    return () => window.removeEventListener(DRAFTPRO_CLASSIC_LAUNCH_EVENT, onLaunch);
  }, []);

  useEffect(() => {
    if (!request) return;
    titleRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setRequest(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [request]);

  if (!request) return null;

  const close = () => setRequest(null);

  const switchToModern = () => {
    // The mode swap does not remount the content node, so nothing is lost; the
    // editor then opens as a workspace tab through normal navigation.
    setMode('modern');
    navigateTo('editor', null, buildDraftProContext(request.draftKey, request.title, request.prompt, request.context));
    setRequest(null);
  };

  const openSeparateWindow = () => {
    const result = openDraftProSeparateWindow(request.draftKey, request.title, request.prompt, request.context);
    if (result === 'blocked') {
      setBlocked(true);
      return;
    }
    setRequest(null);
  };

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
          <Button variant="ghost" size="sm" onClick={close} aria-label="Close this notice" className="shrink-0">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <p id="draftpro-launch-body" className="mt-2 text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
          DraftPro&apos;s embedded tab experience requires Modern Workspace. Switch to open this draft as a
          workspace tab, or open DraftPro in a separate window.
        </p>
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
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
};

export default DraftProLaunchNotice;

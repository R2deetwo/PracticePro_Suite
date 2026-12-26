/**
 * ActivityIsland — the ONE floating interaction surface of the PracticePro
 * apps (design-system phase 2, 2026-12-26).
 *
 * The principle: one intelligent, unobtrusive component that changes with
 * what the application is doing. It is HIDDEN when nothing deserves
 * attention, shows the highest-priority activity, and disappears when the
 * work is done.
 *
 *   dictation (Vox / Court)  live ring + elapsed + REAL analyser spectrum + Stop
 *   successful action         compact confirmation, auto-dismisses
 *   failure                   unmistakable error, Retry where supported
 *   background operation      honest progress (determinate only with a real total)
 *   several at once           the head + a "+N" affordance that expands the list
 *
 * BUILT ON EXISTING INFRASTRUCTURE — nothing is re-owned here:
 *   - toasts      UIContext.toasts — addToast / useToastFeedback keep working
 *                 for every caller (sanitisation, debounce, cap, haptics).
 *   - progress    utils/setupProgress — the onboarding slot AND the keyed
 *                 import/export/backup task registry, with Retry/Dismiss.
 *   - dictation   utils/dictationPresence — the engines' published snapshot.
 * It REPLACES the three competing presentations (bottom-right glass
 * ToastContainer, bottom-centre SetupProgressIndicator, their separate
 * visual languages). ToastRefreshNotification — the persistent update prompt
 * with its own Refresh/Dismiss contract — deliberately stays separate.
 *
 * TIMERS: a toast's countdown starts when it is RENDERED (the head, or any
 * row in the expanded list). Queued toasts never expire unseen, and a row
 * that leaves the screen re-arms later (ToastAutoDismiss.destroy semantics).
 *
 * Z-INDEX (overlays/constants): passive activity (tasks, setup, review-ready)
 * takes the setupProgress rung — above docked chrome, BELOW the modal tier,
 * so a passive pill never covers focused modal work. Transient feedback
 * (toasts) and live dictation take the toast rung — system chrome above
 * modals, because an in-modal save's confirmation must stay visible and a
 * recording must be stoppable from anywhere.
 *
 * ACCESS: role="status" with polite/assertive live behaviour, sr-only phase
 * announcements for dictation (never the ticking timer), 44px touch
 * targets, Escape collapses the expanded list, and every motion class is
 * motion-safe (prefers-reduced-motion collapses to instant state changes).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, Check, Info, Loader2, Square, X, ChevronDown, RefreshCw } from 'lucide-react';
import { useUI } from '../contexts/UIContext';
import type { Toast } from '../types';
import { ToastAutoDismiss } from '../utils/toastAutoDismiss';
import {
  dismissProgressTask,
  retryProgressTask,
  subscribeProgressTasks,
  subscribeSetupProgress,
  type ProgressTask,
  type SetupProgressState,
} from '../utils/setupProgress';
import {
  DICTATION_COMPLETE_VISIBLE_MS,
  subscribeDictation,
  subscribeDictationCompletion,
  type DictationCompletion,
  type DictationPresence,
} from '../utils/dictationPresence';
import {
  buildIslandItems,
  isPassiveItem,
  othersCount,
  selectHead,
  taskLabel,
  taskProgress,
  type IslandItem,
} from '../utils/activityIslandModel';
import { Z_CLASS } from '../overlays/constants';
import { AudioSpectrum, Button } from './ui';

// ─── Visual vocabulary ─────────────────────────────────────────────────
// Restrained material: a translucent working surface, ONE hairline border,
// neutral elevation, a brand-aware accent carried only by the status colour
// of the icon. No gradients, no glow — the same face under every product
// skin (the status tokens and `primary-*` utilities resolve per skin).
const SURFACE = 'bg-white/95 dark:bg-zinc-800/95 backdrop-blur-sm border shadow-elevation-4';
const BORDER_NEUTRAL = 'border-slate-200 dark:border-zinc-700';
/** Functional accent — the status vocabulary, never a brand hue. */
const TOAST_ACCENT: Record<Toast['type'], string> = {
  success: 'border-status-success/30',
  error: 'border-status-danger/30',
  warning: 'border-status-warning/30',
  info: 'border-status-info/30',
};
const TOAST_ICON_TONE: Record<Toast['type'], string> = {
  success: 'bg-status-success/10 text-status-success',
  error: 'bg-status-danger/10 text-status-danger',
  warning: 'bg-status-warning/10 text-status-warning',
  info: 'bg-status-info/10 text-status-info',
};
// ElementType (not ComponentType<{…}>) — lucide icons carry a wider prop
// surface (strokeWidth string|number, aria-hidden); only className /
// strokeWidth / aria-hidden are ever passed here.
const ICON: Record<Toast['type'], React.ElementType> = {
  success: Check,
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
};
const ENTER = 'motion-safe:transition-all motion-safe:duration-200 motion-safe:ease-out motion-reduce:transition-none';
/** Clears the mobile bottom nav + device safe-area, like the retired toast stack. */
const POSITION = 'fixed left-1/2 -translate-x-1/2 bottom-[calc(env(safe-area-inset-bottom,0px)+5rem)] sm:bottom-6 w-[calc(100vw-2rem)] sm:w-auto sm:max-w-md';

const formatElapsed = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const dictationVerb = (p: DictationPresence): string => {
  if (p.phase === 'recording') return 'Dictating';
  if (p.phase === 'transcribing') return p.source === 'vox' ? 'Refining' : 'Transcribing';
  return 'Queued';
};

// ─── Toast dismissal (hover-hold + swipe + graceful exit) ──────────────
// The retired Toast.tsx behaviours, kept verbatim in spirit: the countdown
// is fixed at `duration`, a hovered toast is held past expiry and removed on
// the next mouse-leave, the [X] always closes, and a touch swipe dismisses.
function useToastDismiss(toast: Toast, onRemove: (id: number) => void) {
  const duration = toast.duration || 3500;
  const [exiting, setExiting] = useState(false);
  const [swipeX, setSwipeX] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const startX = useRef(0);
  const startTime = useRef(0);
  const exitingRef = useRef(false);
  const onRemoveRef = useRef(onRemove);
  onRemoveRef.current = onRemove;

  const canHoverRef = useRef<boolean | null>(null);
  if (canHoverRef.current === null) {
    canHoverRef.current =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(hover: hover)').matches
        : false;
  }
  const canHover = canHoverRef.current;

  const beginExitRef = useRef<() => void>(() => {});
  beginExitRef.current = () => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    setExiting(true);
    window.setTimeout(() => onRemoveRef.current(toast.id), 300);
  };

  const controllerRef = useRef<ToastAutoDismiss | null>(null);
  if (controllerRef.current === null) {
    controllerRef.current = new ToastAutoDismiss(duration, () => beginExitRef.current());
  }
  useEffect(() => {
    controllerRef.current?.start();
    return () => { controllerRef.current?.destroy(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = useCallback(() => {
    try { controllerRef.current?.dismiss(); } catch { /* controller may be stale */ }
    beginExitRef.current(); // belt-and-braces: always closes
  }, []);

  const onTouchStart = (e: React.TouchEvent) => {
    startX.current = e.touches[0].clientX;
    startTime.current = Date.now();
    setSwiping(true);
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (!swiping) return;
    const delta = e.touches[0].clientX - startX.current;
    if (delta > 0) setSwipeX(delta);
  };
  const onTouchEnd = () => {
    if (!swiping) return;
    const delta = swipeX;
    const elapsed = Date.now() - startTime.current;
    setSwiping(false);
    if (delta > 80 || (delta > 40 && elapsed < 300)) {
      setSwipeX(400);
      window.setTimeout(() => onRemoveRef.current(toast.id), 200);
    } else {
      setSwipeX(0);
    }
  };

  return {
    exiting,
    style: {
      transform: `translateX(${swipeX}px)`,
      transition: swiping ? 'none' : 'transform 0.2s ease-out, opacity 0.2s ease-out',
      opacity: swipeX > 200 ? 0 : exiting ? 0 : 1,
    },
    handlers: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onMouseEnter: canHover ? () => controllerRef.current?.mouseEnter() : undefined,
      onMouseLeave: canHover ? () => controllerRef.current?.mouseLeave() : undefined,
    },
    close,
  };
}

// ─── Rows ─────────────────────────────────────────────────────────────

const StatusGlyph: React.FC<{ type: Toast['type']; className?: string }> = ({ type, className = '' }) => {
  const Icon = ICON[type] || Info;
  return (
    <span className={`flex-shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-sm ${TOAST_ICON_TONE[type] || TOAST_ICON_TONE.info} ${className}`}>
      <Icon className="w-3.5 h-3.5" strokeWidth={2.25} aria-hidden="true" />
    </span>
  );
};

interface ToastRowProps {
  toast: Toast;
  onRemove: (id: number) => void;
  /** Full-width row inside the expanded list (adds its own padding). */
  expanded: boolean;
}

const ToastRow: React.FC<ToastRowProps> = ({ toast, onRemove, expanded }) => {
  const { style, handlers, close, exiting } = useToastDismiss(toast, onRemove);
  const handleLink = () => {
    if (toast.link) {
      toast.link.onClick();
      close();
    }
  };
  return (
    <div
      {...handlers}
      style={style}
      className={`pointer-events-auto flex items-center gap-2.5 min-w-0 ${expanded ? 'px-3 py-2.5' : 'pl-3.5 pr-1.5 py-1.5'} ${ENTER} ${exiting ? 'translate-y-1' : 'translate-y-0'}`}
    >
      <StatusGlyph type={toast.type} />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-slate-900 dark:text-zinc-100 leading-snug break-words">{toast.message}</p>
        {toast.link && (
          <Button
            variant="ghost"
            size="sm"
            onClick={handleLink}
            className="!px-0 !py-0 !h-auto !text-xs !font-semibold !text-primary-600 dark:!text-primary-400 hover:!bg-transparent hover:!underline"
          >
            {toast.link.text}
          </Button>
        )}
      </div>
      <Button
        variant="ghost"
        size="sm"
        iconOnly
        icon={X}
        aria-label="Dismiss"
        minTouchTarget
        onClick={close}
        className="-mr-2 text-slate-400 hover:text-slate-700 dark:text-zinc-500 dark:hover:text-zinc-200"
      />
    </div>
  );
};

const DictationRow: React.FC<{ presence: DictationPresence; expanded: boolean }> = ({ presence, expanded }) => {
  const recording = presence.phase === 'recording';
  return (
    <div
      className={`pointer-events-auto flex items-center gap-2.5 min-w-0 ${expanded ? 'px-3 py-2.5' : 'pl-3.5 pr-1.5 py-1.5'}`}
    >
      <span className="relative flex items-center justify-center flex-shrink-0 w-6 h-6" aria-hidden="true">
        {recording ? (
          <>
            <span className="absolute inset-1 rounded-full bg-red-500/25 motion-safe:animate-ping" />
            <span className="relative w-2 h-2 rounded-full bg-red-500 dark:bg-red-400" />
          </>
        ) : (
          <Loader2 className="w-4 h-4 text-primary-600 dark:text-primary-400 motion-safe:animate-spin" />
        )}
      </span>
      <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100 whitespace-nowrap">{dictationVerb(presence)}</p>
      {presence.phase !== 'queued' && (
        <span className="text-sm tabular-nums font-medium text-slate-500 dark:text-zinc-400" aria-hidden="true">
          {formatElapsed(presence.elapsedMs)}
        </span>
      )}
      {recording && <AudioSpectrum energy={presence.energy} />}
      {expanded && (
        <span className="text-xs text-slate-500 dark:text-zinc-400 truncate">
          {presence.phase === 'queued'
            ? presence.queuedReason === 'offline' ? 'Saved on this device; will transcribe when you are back online' : 'Transcribing in the background'
            : presence.label}
        </span>
      )}
      {presence.stop && (
        <Button
          variant="danger"
          size="sm"
          iconOnly
          icon={Square}
          aria-label="Stop dictation"
          minTouchTarget
          onClick={presence.stop}
          className="ml-auto flex-shrink-0 !rounded-full"
        />
      )}
    </div>
  );
};

const DictationCompleteRow: React.FC<{ expanded: boolean }> = ({ expanded }) => (
  <div className={`flex items-center gap-2.5 min-w-0 ${expanded ? 'px-3 py-2.5' : 'pl-3.5 pr-4 py-1.5'}`}>
    <StatusGlyph type="success" />
    <p className="text-sm font-medium text-slate-900 dark:text-zinc-100">Dictation ready to review</p>
  </div>
);

const TaskRow: React.FC<{ task: ProgressTask; expanded: boolean }> = ({ task, expanded }) => {
  const progress = taskProgress(task);
  const pct = progress !== null && task.total >= 20 ? `${Math.round(progress * 100)}%` : null;
  return (
    <div className={`flex items-center gap-2.5 min-w-0 ${expanded ? 'px-3 py-2.5' : 'pl-3.5 pr-4 py-1.5'} ${task.status === 'failed' ? 'pr-1.5' : ''}`}>
      {task.status === 'active' ? (
        <Loader2 className="w-4 h-4 flex-shrink-0 text-primary-600 dark:text-primary-400 motion-safe:animate-spin" aria-hidden="true" />
      ) : (
        <span
          className={`flex-shrink-0 inline-flex items-center justify-center w-5 h-5 rounded-full ${
            task.status === 'failed' ? 'bg-status-warning text-white' : 'bg-status-success text-white'
          }`}
          aria-hidden="true"
        >
          {task.status === 'failed' ? (
            <span className="text-2xs font-bold leading-none">!</span>
          ) : (
            <Check className="w-3 h-3" strokeWidth={3} />
          )}
        </span>
      )}
      <p className="text-sm font-medium text-slate-900 dark:text-zinc-100 leading-snug break-words min-w-0">
        {taskLabel(task)}
      </p>
      {progress !== null && (
        <span className="flex items-center gap-2 flex-shrink-0" aria-hidden="true">
          <span className="w-24 h-1 rounded-full bg-slate-200 dark:bg-zinc-700 overflow-hidden">
            <span
              className="block h-full bg-primary-500 dark:bg-primary-400 motion-safe:transition-[width] motion-safe:duration-300 motion-safe:ease-out motion-reduce:transition-none"
              style={{ width: `${progress * 100}%` }}
            />
          </span>
          {pct && <span className="text-xs tabular-nums text-slate-500 dark:text-zinc-400">{pct}</span>}
        </span>
      )}
      {task.status === 'failed' && (
        <span className="pointer-events-auto flex items-center gap-1.5 flex-shrink-0 ml-auto">
          <Button size="sm" variant="secondary" icon={RefreshCw} minTouchTarget onClick={() => retryProgressTask(task.id)}>
            Retry
          </Button>
          <Button size="sm" variant="ghost" minTouchTarget onClick={() => dismissProgressTask(task.id)}>
            Dismiss
          </Button>
        </span>
      )}
    </div>
  );
};

const setupCopy = (progress: SetupProgressState): React.ReactNode => {
  if (progress.active) {
    return (
      <>
        Setting up your office
        {progress.total > 0 && (
          <span className="text-slate-500 dark:text-zinc-400 font-medium">
            {' '}— {progress.label || 'working'} ({progress.done}/{progress.total})
          </span>
        )}
        <span className="text-slate-500 dark:text-zinc-400"> · you can keep working</span>
      </>
    );
  }
  if (progress.failed) {
    return <>Workspace setup will finish shortly — you can re-run it anytime from Settings → Firm Configuration.</>;
  }
  return <>Your office is ready</>;
};

const SetupRow: React.FC<{ progress: SetupProgressState; expanded: boolean }> = ({ progress, expanded }) => (
  <div className={`flex items-center gap-2.5 min-w-0 ${expanded ? 'px-3 py-2.5' : 'px-4 py-1.5'}`}>
    {progress.active ? (
      <Loader2 className="w-4 h-4 flex-shrink-0 text-primary-600 dark:text-primary-400 motion-safe:animate-spin" aria-hidden="true" />
    ) : (
      <span
        className={`flex-shrink-0 inline-flex items-center justify-center w-5 h-5 rounded-full ${
          progress.failed ? 'bg-status-warning text-white' : 'bg-status-success text-white'
        }`}
        aria-hidden="true"
      >
        <Check className="w-3 h-3" strokeWidth={3} />
      </span>
    )}
    <p className="text-sm font-medium text-slate-900 dark:text-zinc-100 leading-snug break-words">{setupCopy(progress)}</p>
  </div>
);

const renderItem = (item: IslandItem, expanded: boolean, removeToast: (id: number) => void): React.ReactNode => {
  switch (item.kind) {
    case 'dictation':
      return <DictationRow key={item.key} presence={item.presence} expanded={expanded} />;
    case 'dictation-complete':
      return <DictationCompleteRow key={item.key} expanded={expanded} />;
    case 'toast':
      return <ToastRow key={item.key} toast={item.toast} onRemove={removeToast} expanded={expanded} />;
    case 'task':
      return <TaskRow key={item.key} task={item.task} expanded={expanded} />;
    case 'setup':
      return <SetupRow key={item.key} progress={item.progress} expanded={expanded} />;
  }
};

// ─── The island ───────────────────────────────────────────────────────

const ActivityIsland: React.FC = () => {
  const { toasts, removeToast } = useUI();
  const [tasks, setTasks] = useState<ProgressTask[]>([]);
  const [setup, setSetup] = useState<SetupProgressState | null>(null);
  const [dictation, setDictation] = useState<DictationPresence | null>(null);
  const [completion, setCompletion] = useState<DictationCompletion | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [mounted, setMounted] = useState(false);
  // sr-only phase announcement for dictation — changes only on phase
  // transitions, never with the ticking timer or the live bars.
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => subscribeProgressTasks(setTasks), []);
  useEffect(() => subscribeSetupProgress(setSetup), []);
  useEffect(() => subscribeDictation(setDictation), []);
  useEffect(() => subscribeDictationCompletion(setCompletion), []);

  // The review-ready note is time-boxed (the registry has no timer of its own).
  useEffect(() => {
    if (!completion) return;
    const remaining = Math.max(0, DICTATION_COMPLETE_VISIBLE_MS - (Date.now() - completion.at));
    const t = window.setTimeout(() => setCompletion(null), remaining);
    return () => window.clearTimeout(t);
  }, [completion]);

  useEffect(() => {
    if (!dictation) return;
    const phase = dictation.phase;
    setAnnouncement(
      phase === 'recording'
        ? `Dictation started — ${dictation.label}`
        : phase === 'transcribing'
          ? (dictation.source === 'vox' ? 'Refining dictation' : 'Transcribing dictation')
          : 'Dictation queued — will transcribe when you are back online',
    );
    // Announce on phase changes only — not on every energy tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dictation?.source, dictation?.phase]);

  useEffect(() => {
    const r = window.requestAnimationFrame(() => setMounted(true));
    return () => window.cancelAnimationFrame(r);
  }, []);

  const items = useMemo(
    () => buildIslandItems({ toasts, tasks, setup, dictation, dictationCompletion: completion }),
    [toasts, tasks, setup, dictation, completion],
  );
  const head = selectHead(items);
  const others = othersCount(items, head);

  // Nothing to show → nothing on screen (no decorative chrome).
  useEffect(() => {
    if (!head && expanded) setExpanded(false);
  }, [head, expanded]);

  if (!head) return null;

  const passive = isPassiveItem(head);
  const tier = passive ? Z_CLASS.setupProgress : Z_CLASS.toast;
  const isAssertive = head.kind === 'toast' && head.toast.type === 'error';

  const countChip = (collapse: boolean) => (
    <Button
      variant="ghost"
      size="sm"
      minTouchTarget
      aria-label={collapse ? `Collapse ${others + 1} activities` : `Show ${others} more ${others === 1 ? 'activity' : 'activities'}`}
      aria-expanded={collapse}
      onClick={() => setExpanded((v) => !v)}
      className={`pointer-events-auto flex-shrink-0 !px-2.5 !py-1 !h-auto !min-h-0 !text-xs !font-semibold rounded-full text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-zinc-700/70 hover:bg-slate-200 dark:hover:bg-zinc-700`}
    >
      {collapse ? (
        <>
          {items.length} activities <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
        </>
      ) : (
        <>+{others}</>
      )}
    </Button>
  );

  return (
    <>
      <span className="sr-only" role="status">{announcement}</span>
      <div
        role="status"
        aria-live={head.kind === 'dictation' ? 'off' : isAssertive ? 'assertive' : 'polite'}
        aria-atomic="true"
        onKeyDown={(e) => { if (e.key === 'Escape' && expanded) setExpanded(false); }}
        className={`${POSITION} ${tier} pointer-events-none flex justify-center ${ENTER} ${mounted ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'}`}
      >
        <div
          className={`relative w-full sm:w-auto sm:min-w-[16rem] sm:max-w-md ${SURFACE} ${
            head.kind === 'toast' && !expanded ? TOAST_ACCENT[head.toast.type] : BORDER_NEUTRAL
          } ${expanded ? 'rounded-2xl' : 'rounded-full'} overflow-hidden`}
        >
          {expanded ? (
            <>
              <div className="flex items-center gap-2 pl-4 pr-1.5 pt-1.5 pb-1">
                <span className="font-mono text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500">Activity</span>
                <span className="ml-auto">{countChip(true)}</span>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-700 pb-1">
                {items.map((item) => renderItem(item, true, removeToast))}
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2">
              {others > 0 && <div className="ml-1">{countChip(false)}</div>}
              <div className="flex-1 min-w-0">{renderItem(head, false, removeToast)}</div>
            </div>
          )}
        </div>
      </div>
    </>
  );
};

export default ActivityIsland;

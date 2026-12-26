/**
 * ActivityIsland — the ONE floating interaction surface of the PracticePro
 * apps (design-system phase 2, 2026-12-26; glassmorphic live-activity
 * upgrade, 2026-12-26).
 *
 * The principle: one intelligent, unobtrusive component that changes with
 * what the application is doing. It is HIDDEN when nothing deserves
 * attention, shows the highest-priority activity, and disappears when the
 * work is done. Expanded, it exposes every current activity with its real
 * status, honest progress and available actions — never a notification feed
 * of duplicates.
 *
 *   dictation (Vox / Court)   live ring + elapsed + REAL analyser spectrum + Stop
 *   successful action          compact confirmation, auto-dismisses
 *   failure                    unmistakable error, Retry where supported
 *   background operation       honest progress (determinate only with a real total)
 *   web / APK update           persistent prompt with the hooks' own actions
 *   sync / offline             REAL queue stats — offline, queued, needs attention
 *   ALOA execution             the live turn stage (+ real applied skills)
 *   litigation packet          manifest, requirement levels, generation progress
 *   several at once            the head + a "+N" affordance that expands the list
 *
 * MATERIAL — the shared GLASS MATERIAL SYSTEM (docs/design/TOKENS.md §8):
 * `surface-glass-modal`, the modal strength (near-solid 0.97 tint, 24px
 * backdrop blur + controlled saturation, hairline rim in box-shadow, lit
 * inner edge, elevation shadow mirroring elevation-4). Fallbacks are owned
 * by the CSS layer (@supports not backdrop-filter and
 * prefers-reduced-transparency render a solid tinted surface — contrast
 * survives; coarse-pointer devices get reduced blur). The material consumes
 * only neutral variables — VEGA's blue, Atrium's emerald and Komplete's blue
 * stay in their app-skin scopes; functional accents are the status colours.
 *
 * MOTION — the existing framer-motion dependency (no new animation library):
 * spring entry (fade + short rise + scale settle, no bounce), layout morph
 * between the capsule and the working panel, keyed rows that reorder with
 * layout animation. prefers-reduced-motion collapses every path to instant
 * state changes. The island is NEVER animated while idle — it is hidden.
 *
 * STATE (provider-owned): feeds and arbitration live in
 * contexts/ActivityIslandProvider (a presentation coordinator over the
 * EXISTING stores — nothing is re-owned here); this component renders the
 * selected head + the expanded list.
 *
 * Z-INDEX (overlays/constants): passive activity (tasks, setup, sync,
 * updates, workflows, packets, banners) takes the setupProgress rung — above
 * docked chrome, BELOW the modal tier, so a passive pill never covers
 * focused modal work. Transient feedback (toasts) and live dictation take
 * the toast rung — system chrome above modals, because an in-modal save's
 * confirmation must stay visible and a recording must be stoppable from
 * anywhere.
 *
 * ACCESS: role="status" with polite/assertive live behaviour, sr-only phase
 * announcements for dictation (never the ticking timer), a dedicated
 * keyboard-reachable expander with aria-expanded, Escape collapses, 44px
 * touch targets, and dismissal never cancels an underlying operation.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AlertCircle, AlertTriangle, Check, ChevronDown, FileText, Info, Loader2, RefreshCw, Square, WifiOff, X } from 'lucide-react';
import { useUI } from '../contexts/UIContext';
import { useActivityIsland } from '../contexts/ActivityIslandProvider';
import type { Toast } from '../types';
import { ToastAutoDismiss } from '../utils/toastAutoDismiss';
import {
  dismissProgressTask,
  retryProgressTask,
  type ProgressTask,
  type SetupProgressState,
} from '../utils/setupProgress';
import {
  type DictationPresence,
} from '../utils/dictationPresence';
import type { PacketActivitySnapshot } from '../utils/packetActivityBridge';
import {
  isPassiveItem,
  othersCount,
  selectHead,
  taskLabel,
  taskProgress,
  type IslandItem,
} from '../utils/activityIslandModel';
import { Z_CLASS } from '../overlays/constants';
import { GLASS_MODAL } from '../utils/designTokens';
import { AudioSpectrum, Button } from './ui';

// ─── Visual vocabulary ─────────────────────────────────────────────────
// The shared glass material (modal strength) owns tint, blur + saturation,
// edge, inner highlight and elevation. No gradients, no glow, no coloured
// borders — the same face under every product skin; functional accents
// live only in the status glyph chips.
const SURFACE = GLASS_MODAL; // 'surface-glass-modal'
const TEXT_STRONG = 'text-slate-900 dark:text-zinc-100';
const TEXT_MUTED = 'text-slate-500 dark:text-zinc-400';

/** Functional accent — the status vocabulary, never a brand hue. */
const TOAST_ACCENT: Record<Toast['type'], string> = {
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
/** Spring choreography — restrained, no bounce (owner brief §3C). */
const SPRING = { type: 'spring' as const, stiffness: 380, damping: 30, mass: 0.9 };
/** Clears the mobile bottom nav + device safe-area, like the retired toast stack.
 *  Centering is flex-based (no CSS transform) so framer-motion owns the
 *  entry/exit transforms without fighting the centring. */
const POSITION = 'fixed left-0 right-0 bottom-[calc(env(safe-area-inset-bottom,0px)+5rem)] sm:bottom-6 flex justify-center pointer-events-none';
const PANEL_WIDTH = 'w-[calc(100vw-2rem)] sm:w-auto sm:max-w-md';

const formatElapsed = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const formatLastSynced = (at: number | null): string => {
  if (!at) return 'Never synced';
  const mins = Math.floor((Date.now() - at) / 60000);
  if (mins < 1) return 'Last synced just now';
  if (mins === 1) return 'Last synced 1 minute ago';
  if (mins < 60) return `Last synced ${mins} minutes ago`;
  const hours = Math.floor(mins / 60);
  if (hours === 1) return 'Last synced 1 hour ago';
  if (hours < 24) return `Last synced ${hours} hours ago`;
  return `Last synced ${Math.floor(hours / 24)} days ago`;
};

const dictationVerb = (p: DictationPresence): string => {
  if (p.phase === 'recording') return 'Dictating';
  if (p.phase === 'transcribing') return p.source === 'vox' ? 'Refining' : 'Transcribing';
  return 'Queued';
};

/** Honest aggregate copy for a packet snapshot (real counts only). */
const packetHeadline = (p: PacketActivitySnapshot): string => {
  const c = p.counts;
  if (p.status === 'completed') return `All ${c.total} documents ready for review`;
  if (c.failed > 0) return `${c.failed} of ${c.total} documents need attention`;
  if (c.ready > 0) return `${c.ready} of ${c.total} documents ready`;
  return `${c.total} documents planned`;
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

// ─── Shared row scaffolding ────────────────────────────────────────────

const StatusGlyph: React.FC<{ type: Toast['type']; className?: string }> = ({ type, className = '' }) => {
  const Icon = ICON[type] || Info;
  return (
    <span className={`flex-shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-sm ${TOAST_ACCENT[type] || TOAST_ACCENT.info} ${className}`}>
      <Icon className="w-3.5 h-3.5" strokeWidth={2.25} aria-hidden="true" />
    </span>
  );
};

/** Requirement chip for the packet manifest — the planner's three levels.
 *  A lawyer-proposed addition keeps its own level; the island NEVER upgrades
 *  a proposal into a system requirement. */
const REQUIREMENT_CHIP: Record<string, { label: string; cls: string }> = {
  required: { label: 'Required', cls: 'bg-status-danger/10 text-status-danger' },
  conditional: { label: 'Conditional', cls: 'bg-status-warning/10 text-status-warning' },
  optional: { label: 'Optional', cls: 'bg-slate-100 dark:bg-zinc-700/60 text-slate-600 dark:text-zinc-300' },
};

const DOCUMENT_STATUS_LABEL: Record<string, string> = {
  idle: 'Not started', opening: 'Opening', queued: 'Queued', drafting: 'Drafting',
  ready: 'Ready', opened: 'Opened', error: 'Failed',
  pending_generation: 'Pending', generating: 'Generating', generated: 'Generated',
  awaiting_review: 'Awaiting review', approved: 'Approved', excluded: 'Excluded',
  needs_revision: 'Needs revision', not_started: 'Not started', in_progress: 'Generating', failed: 'Failed',
};

interface RowFrameProps { children: React.ReactNode; className?: string; expanded: boolean; }

const RowFrame: React.FC<RowFrameProps> = ({ children, className = '', expanded }) => (
  <div className={`flex items-center gap-2.5 min-w-0 ${expanded ? 'px-3 py-2.5' : 'pl-3.5 pr-1.5 py-1.5'} ${className}`}>
    {children}
  </div>
);

// ─── Rows ─────────────────────────────────────────────────────────────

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
      className={`pointer-events-auto flex items-center gap-2.5 min-w-0 ${expanded ? 'px-3 py-2.5' : 'pl-3.5 pr-1.5 py-1.5'} ${exiting ? 'translate-y-1' : 'translate-y-0'}`}
    >
      <StatusGlyph type={toast.type} />
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-medium ${TEXT_STRONG} leading-snug break-words`}>{toast.message}</p>
        {(toast.links?.length || toast.link) && (
          <div className="flex items-center gap-3 flex-wrap">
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
            {(toast.links ?? []).map((l, i) => (
              <Button
                key={`${i}-${l.text}`}
                variant="ghost"
                size="sm"
                onClick={() => { l.onClick(); close(); }}
                className="!px-0 !py-0 !h-auto !text-xs !font-semibold !text-primary-600 dark:!text-primary-400 hover:!bg-transparent hover:!underline"
              >
                {l.text}
              </Button>
            ))}
          </div>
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
    <RowFrame expanded={expanded} className="pointer-events-auto">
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
      <p className={`text-sm font-semibold ${TEXT_STRONG} whitespace-nowrap`}>{dictationVerb(presence)}</p>
      {presence.phase !== 'queued' && (
        <span className={`text-sm tabular-nums font-medium ${TEXT_MUTED}`} aria-hidden="true">
          {formatElapsed(presence.elapsedMs)}
        </span>
      )}
      {recording && <AudioSpectrum energy={presence.energy} />}
      {expanded && (
        <span className={`text-xs ${TEXT_MUTED} truncate`}>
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
    </RowFrame>
  );
};

const DictationCompleteRow: React.FC<{ expanded: boolean }> = ({ expanded }) => (
  <RowFrame expanded={expanded} className="pointer-events-auto">
    <StatusGlyph type="success" />
    <p className={`text-sm font-medium ${TEXT_STRONG}`}>Dictation ready to review</p>
  </RowFrame>
);

const TaskRow: React.FC<{ task: ProgressTask; expanded: boolean }> = ({ task, expanded }) => {
  const progress = taskProgress(task);
  const pct = progress !== null && task.total >= 20 ? `${Math.round(progress * 100)}%` : null;
  return (
    <RowFrame expanded={expanded} className={`pointer-events-auto ${task.status === 'failed' ? 'pr-1.5' : ''}`}>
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
      <p className={`text-sm font-medium ${TEXT_STRONG} leading-snug break-words min-w-0`}>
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
          {pct && <span className={`text-xs tabular-nums ${TEXT_MUTED}`}>{pct}</span>}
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
    </RowFrame>
  );
};

const SetupRow: React.FC<{ progress: SetupProgressState; expanded: boolean }> = ({ progress, expanded }) => {
  const copy = progress.active ? (
    <>
      Setting up your office
      {progress.total > 0 && (
        <span className={`${TEXT_MUTED} font-medium`}>
          {' '}— {progress.label || 'working'} ({progress.done}/{progress.total})
        </span>
      )}
      <span className={TEXT_MUTED}> · you can keep working</span>
    </>
  ) : progress.failed ? (
    <>Workspace setup will finish shortly — you can re-run it anytime from Settings → Firm Configuration.</>
  ) : (
    <>Your office is ready</>
  );
  return (
    <RowFrame expanded={expanded} className="pointer-events-auto">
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
      <p className={`text-sm font-medium ${TEXT_STRONG} leading-snug break-words`}>{copy}</p>
    </RowFrame>
  );
};

const UpdateRow: React.FC<{ item: Extract<IslandItem, { kind: 'update' }>; expanded: boolean }> = ({ item: { update }, expanded }) => (
  <RowFrame expanded={expanded} className="pointer-events-auto">
    <span className="flex-shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-sm bg-status-info/10 text-status-info" aria-hidden="true">
      <RefreshCw className="w-3.5 h-3.5" strokeWidth={2.25} />
    </span>
    <div className="flex-1 min-w-0">
      {/* One line, always — the collapsed capsule must never wrap (§7):
          nowrap + ellipsis keeps the pill a pill at every width. */}
      <p className={`text-sm font-medium ${TEXT_STRONG} leading-snug whitespace-nowrap overflow-hidden text-ellipsis`}>
        {update.title}
      </p>
      {expanded && update.summary && <p className={`text-xs ${TEXT_MUTED} leading-snug break-words mt-0.5`}>{update.summary}</p>}
    </div>
    <span className="pointer-events-auto flex items-center gap-1.5 flex-shrink-0 ml-auto">
      {update.onPrimary && (
        <Button size="sm" variant="secondary" icon={RefreshCw} minTouchTarget onClick={update.onPrimary} className="whitespace-nowrap">
          {update.primaryLabel}
        </Button>
      )}
      {update.onDismiss && (
        <Button size="sm" variant="ghost" minTouchTarget onClick={update.onDismiss} aria-label="Dismiss the update prompt" className="whitespace-nowrap">
          Dismiss
        </Button>
      )}
    </span>
  </RowFrame>
);

const SyncRow: React.FC<{ item: Extract<IslandItem, { kind: 'sync' }>; expanded: boolean }> = ({ item: { sync }, expanded }) => {
  const { stats, online } = sync;
  const attention = stats.dead + stats.conflicts;
  // Everything not yet synced — queued now, or queued and blocked on sign-in
  // (getQueueStats classifies auth-blocked items out of pending).
  const outstanding = stats.pending + stats.requiresAuth;
  const headline = !online
    ? outstanding > 0 ? `Offline · ${outstanding} change${outstanding === 1 ? '' : 's'} queued` : 'Offline — changes will sync when you reconnect'
    : attention > 0
      ? `${attention} item${attention === 1 ? '' : 's'} need attention`
      : outstanding > 0
        ? `${outstanding} change${outstanding === 1 ? '' : 's'} waiting to sync`
        : 'All changes synced';
  const subline = expanded ? (
    <>
      {stats.requiresAuth > 0 && <span>{stats.requiresAuth} awaiting sign-in · </span>}
      <span>{formatLastSynced(sync.lastSyncedAt)}</span>
      {!online && <span> · changes are kept safely on this device</span>}
    </>
  ) : null;
  return (
    <div className="pointer-events-auto">
      <RowFrame expanded={expanded}>
        <span
          className={`flex-shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-sm ${
            attention > 0 ? 'bg-status-warning/10 text-status-warning' : !online || outstanding > 0 ? 'bg-slate-100 dark:bg-zinc-700/60 text-slate-500 dark:text-zinc-400' : 'bg-status-success/10 text-status-success'
          }`}
          aria-hidden="true"
        >
          <WifiOff className="w-3.5 h-3.5" strokeWidth={2.25} />
        </span>
        <div className="flex-1 min-w-0">
          <p className={`text-sm font-medium ${TEXT_STRONG} leading-snug`}>{headline}</p>
          {subline && <p className={`text-xs ${TEXT_MUTED} leading-snug mt-0.5`}>{subline}</p>}
        </div>
        {sync.actions.syncNow && online && stats.pending > 0 && (
          <span className="pointer-events-auto flex-shrink-0 ml-auto">
            <Button size="sm" variant="secondary" minTouchTarget onClick={sync.actions.syncNow}>Sync Now</Button>
          </span>
        )}
      </RowFrame>
      {expanded && attention > 0 && (
        <div className="px-3 pb-2.5 space-y-1.5">
          {sync.review.conflicts.map((c) => (
            <div key={`conflict-${c.id}`} className="rounded-sm bg-slate-100/80 dark:bg-zinc-700/40 px-2.5 py-1.5">
              <p className={`text-xs font-medium ${TEXT_STRONG} truncate`}>{c.label || 'Conflicting change'}</p>
              <div className="flex items-center gap-1.5 mt-1">
                {sync.actions.applyMine && <Button size="sm" variant="secondary" className="!text-xs" minTouchTarget onClick={() => sync.actions.applyMine?.(c.id)}>Apply mine</Button>}
                {sync.actions.keepTheirs && <Button size="sm" variant="ghost" className="!text-xs" minTouchTarget onClick={() => sync.actions.keepTheirs?.(c.id)}>Keep theirs</Button>}
              </div>
            </div>
          ))}
          {sync.review.dead.map((d) => (
            <div key={`dead-${d.id}`} className="rounded-sm bg-slate-100/80 dark:bg-zinc-700/40 px-2.5 py-1.5">
              <p className={`text-xs font-medium ${TEXT_STRONG} truncate`}>{d.label || 'Failed change'}</p>
              {d.lastError && <p className={`text-2xs ${TEXT_MUTED} truncate mt-0.5`}>{d.lastError}</p>}
              <div className="flex items-center gap-1.5 mt-1">
                {sync.actions.retryDead && <Button size="sm" variant="secondary" className="!text-xs" icon={RefreshCw} minTouchTarget onClick={() => sync.actions.retryDead?.(d.id)}>Retry</Button>}
                {sync.actions.discard && <Button size="sm" variant="ghost" className="!text-xs" minTouchTarget onClick={() => sync.actions.discard?.(d.id)}>Discard</Button>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const AloaRow: React.FC<{ item: Extract<IslandItem, { kind: 'aloa' }>; expanded: boolean }> = ({ item: { aloa }, expanded }) => (
  <RowFrame expanded={expanded} className="pointer-events-auto">
    <Loader2 className="w-4 h-4 flex-shrink-0 text-primary-600 dark:text-primary-400 motion-safe:animate-spin" aria-hidden="true" />
    <div className="flex-1 min-w-0">
      <p className={`text-sm font-medium ${TEXT_STRONG} leading-snug break-words`}>{aloa.activity.label}</p>
      {expanded && (
        <>
          {aloa.activity.detail && <p className={`text-xs ${TEXT_MUTED} leading-snug break-words mt-0.5`}>{aloa.activity.detail}</p>}
          {aloa.skills.length > 0 && (
            <p className={`text-xs ${TEXT_MUTED} leading-snug mt-0.5`}>
              {aloa.skills.length} skill{aloa.skills.length === 1 ? '' : 's'} applied{expanded && aloa.skills.length > 0 ? ` — ${aloa.skills.map((s) => s.name).join(', ')}` : ''}
            </p>
          )}
        </>
      )}
    </div>
  </RowFrame>
);

const PacketRow: React.FC<{ item: Extract<IslandItem, { kind: 'packet' }>; expanded: boolean }> = ({ item: { packet }, expanded }) => {
  const headline = packetHeadline(packet);
  const statusLabel = packet.status === 'completed' ? 'Ready for review' : packet.status === 'failed' ? 'Needs attention' : 'In progress';
  return (
    <div className="pointer-events-auto">
      <RowFrame expanded={expanded}>
        <span className={`flex-shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-sm ${
          packet.status === 'completed' ? 'bg-status-success/10 text-status-success' : packet.status === 'failed' ? 'bg-status-danger/10 text-status-danger' : 'bg-primary-500/10 text-primary-600 dark:text-primary-400'
        }`} aria-hidden="true">
          <FileText className="w-3.5 h-3.5" strokeWidth={2.25} />
        </span>
        <div className="flex-1 min-w-0">
          <p className={`text-sm font-semibold ${TEXT_STRONG} leading-snug break-words`}>{packet.title}</p>
          <p className={`text-xs ${TEXT_MUTED} mt-0.5`}>
            {statusLabel} · {headline}
            {packet.counts.drafting + packet.counts.queued > 0 && (
              <span> · {packet.counts.drafting > 0 ? `${packet.counts.drafting} drafting` : ''}{packet.counts.drafting > 0 && packet.counts.queued > 0 ? ', ' : ''}{packet.counts.queued > 0 ? `${packet.counts.queued} queued` : ''}</span>
            )}
          </p>
          {expanded && packet.skills && packet.skills.length > 0 && (
            <p className={`text-xs ${TEXT_MUTED} mt-0.5`}>
              {packet.skills.length} skill{packet.skills.length === 1 ? '' : 's'} applied — {packet.skills.map((s) => s.name).join(', ')}
            </p>
          )}
          {expanded && packet.qcStale && (
            <p className="text-xs text-status-warning mt-0.5">Bundle review pending re-run — a document changed after the last review.</p>
          )}
        </div>
        {expanded && packet.onOpenWorkflow && (
          <span className="pointer-events-auto flex-shrink-0 ml-auto">
            <Button size="sm" variant="secondary" minTouchTarget onClick={packet.onOpenWorkflow}>Open workflow</Button>
          </span>
        )}
      </RowFrame>
      {expanded && packet.documents.length > 0 && (
        <div className="px-3 pb-2.5">
          <p className={`font-mono text-2xs font-bold uppercase tracking-widest ${TEXT_MUTED} px-0.5 pb-1`}>Document manifest</p>
          <div className="rounded-sm bg-slate-100/70 dark:bg-zinc-700/40 divide-y divide-slate-200/60 dark:divide-zinc-600/40">
            {packet.documents.map((doc) => {
              const chip = REQUIREMENT_CHIP[doc.requirement] ?? REQUIREMENT_CHIP.optional;
              return (
                <div key={doc.docKey} className="flex items-center gap-2 px-2.5 py-1.5 min-w-0">
                  <p className={`text-xs font-medium ${TEXT_STRONG} truncate flex-1 min-w-0`}>{doc.title}</p>
                  <span className={`flex-shrink-0 text-2xs font-semibold px-1.5 py-0.5 rounded-full ${chip.cls}`}>{chip.label}</span>
                  <span className={`flex-shrink-0 text-2xs ${TEXT_MUTED} w-20 text-right`}>{DOCUMENT_STATUS_LABEL[doc.status] ?? doc.status}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

const BannerRow: React.FC<{ item: Extract<IslandItem, { kind: 'banner' }>; expanded: boolean }> = ({ item: { banner }, expanded }) => (
  <RowFrame expanded={expanded} className="pointer-events-auto">
    <StatusGlyph type={banner.kind === 'offline' || banner.kind === 'info' ? 'info' : banner.kind === 'critical' ? 'error' : 'warning'} />
    <div className="flex-1 min-w-0">
      <p className={`text-sm font-medium ${TEXT_STRONG} leading-snug break-words`}>{banner.message}</p>
    </div>
    {banner.dismissible && banner.onDismiss && (
      <Button
        variant="ghost"
        size="sm"
        iconOnly
        icon={X}
        aria-label="Dismiss"
        minTouchTarget
        onClick={banner.onDismiss}
        className="-mr-2 text-slate-400 hover:text-slate-700 dark:text-zinc-500 dark:hover:text-zinc-200"
      />
    )}
  </RowFrame>
);

const renderItem = (item: IslandItem, expanded: boolean, removeToast: (id: number) => void): React.ReactNode => {
  switch (item.kind) {
    case 'dictation': return <DictationRow key={item.key} presence={item.presence} expanded={expanded} />;
    case 'dictation-complete': return <DictationCompleteRow key={item.key} expanded={expanded} />;
    case 'toast': return <ToastRow key={item.key} toast={item.toast} onRemove={removeToast} expanded={expanded} />;
    case 'task': return <TaskRow key={item.key} task={item.task} expanded={expanded} />;
    case 'setup': return <SetupRow key={item.key} progress={item.progress} expanded={expanded} />;
    case 'update': return <UpdateRow key={item.key} item={item} expanded={expanded} />;
    case 'sync': return <SyncRow key={item.key} item={item} expanded={expanded} />;
    case 'aloa': return <AloaRow key={item.key} item={item} expanded={expanded} />;
    case 'packet': return <PacketRow key={item.key} item={item} expanded={expanded} />;
    case 'banner': return <BannerRow key={item.key} item={item} expanded={expanded} />;
  }
};

// ─── The island ───────────────────────────────────────────────────────

const ActivityIsland: React.FC = () => {
  const { items, expanded, setExpanded, suppressed } = useActivityIsland();
  const { removeToast } = useUI();
  const reducedMotion = useReducedMotion();
  // sr-only phase announcement for dictation — changes only on phase
  // transitions, never with the ticking timer or the live bars.
  const [announcement, setAnnouncement] = useState('');
  const dictation = useMemo(
    () => items.find((item): item is Extract<IslandItem, { kind: 'dictation' }> => item.kind === 'dictation')?.presence ?? null,
    [items],
  );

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

  // While suppressed, ONLY an in-flight dictation still renders — a live
  // recording outside the ALOA panel (Legal Pad, DraftPro, note fields) is a
  // pending state the pill must never lose, and the panel does not display
  // it. Every other row is the panel's to show.
  const visibleItems = suppressed
    ? items.filter((item): item is Extract<IslandItem, { kind: 'dictation' }> => item.kind === 'dictation')
    : items;

  const head = selectHead(visibleItems);
  const others = othersCount(visibleItems, head);

  // The head expander appears only when expansion actually adds something:
  // more activities (the +N chip handles that) or a head with real details
  // (sync review, update info, workflow stage, packet manifest). A single
  // transient toast has nothing to expand — no decorative chevron.
  const headHasDetail = head !== null && (head.kind === 'sync' || head.kind === 'update' || head.kind === 'packet' || head.kind === 'aloa');
  const motionTransition = reducedMotion ? { duration: 0 } : SPRING;

  const countChip = (collapse: boolean) => (
    <Button
      variant="ghost"
      size="sm"
      minTouchTarget
      aria-label={collapse ? `Collapse ${others + 1} activities` : `Show ${others} more ${others === 1 ? 'activity' : 'activities'}`}
      aria-expanded={collapse}
      onClick={() => setExpanded((v) => !v)}
      className={`pointer-events-auto flex-shrink-0 !px-3 !py-1.5 !h-auto !min-h-[28px] !text-xs !font-semibold rounded-full text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-zinc-700/70 border border-slate-200/70 dark:border-zinc-600/60 leading-none whitespace-nowrap shadow-sm hover:bg-slate-200 dark:hover:bg-zinc-700`}
    >
      {collapse ? (
        <>
          {visibleItems.length} activities <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
        </>
      ) : (
        <>+{others}</>
      )}
    </Button>
  );

  // ALOA SUPPRESSION (interaction round 2026-12-26): while the ALOA drawer
  // is open the panel owns the assistant's presentation — with no dictation
  // in flight the pill returns null so the two surfaces can never duplicate
  // each other. Everything the pill shows (feeds, counts, the expanded
  // choice) lives in the provider and is untouched: the pill restores
  // intact the moment ALOA closes or the user navigates away.
  if (suppressed && visibleItems.length === 0) return null;

  return (
    <>
      <span className="sr-only" role="status">{announcement}</span>
      <AnimatePresence>
        {head && (() => {
          const passive = isPassiveItem(head);
          const tier = passive ? Z_CLASS.setupProgress : Z_CLASS.toast;
          const isAssertive = head.kind === 'toast' && head.toast.type === 'error';
          return (
            <motion.div
              key="island-shell"
              role="status"
              aria-live={head.kind === 'dictation' ? 'off' : isAssertive ? 'assertive' : 'polite'}
              aria-atomic="true"
              onKeyDown={(e) => { if (e.key === 'Escape' && expanded) setExpanded(false); }}
              className={`${POSITION} ${tier}`}
              initial={reducedMotion ? false : { opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: 10, scale: 0.98 }}
              transition={motionTransition}
            >
              <motion.div
                layout={reducedMotion ? false : true}
                transition={motionTransition}
                className={`relative pointer-events-auto ${PANEL_WIDTH} ${SURFACE} ${expanded ? 'rounded-2xl' : 'rounded-full'} overflow-hidden`}
              >
                {expanded ? (
                  <>
                    <div className="flex items-center gap-2 pl-4 pr-1.5 pt-1.5 pb-1">
                      <span className={`font-mono text-2xs font-bold uppercase tracking-widest ${TEXT_MUTED}`}>Activity</span>
                      <span className="ml-auto">{countChip(true)}</span>
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100/70 dark:divide-zinc-700/50 pb-1">
                      {visibleItems.map((item) => renderItem(item, true, removeToast))}
                    </div>
                  </>
                ) : (
                  <div className="flex items-center gap-2">
                    {others > 0 && <div className="ml-1.5 my-0.5">{countChip(false)}</div>}
                    <div className="flex-1 min-w-0">{renderItem(head, false, removeToast)}</div>
                    {headHasDetail && (
                      <div className="pr-1.5 flex-shrink-0">
                        <Button
                          variant="ghost"
                          size="sm"
                          iconOnly
                          icon={ChevronDown}
                          minTouchTarget
                          aria-expanded={false}
                          aria-label="Show activity details"
                          onClick={() => setExpanded(true)}
                          className="!rounded-full text-slate-400 hover:text-slate-700 dark:text-zinc-500 dark:hover:text-zinc-200"
                        />
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>
    </>
  );
};

export default ActivityIsland;

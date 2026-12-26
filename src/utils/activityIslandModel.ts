/**
 * activityIslandModel — the pure decision layer behind the PracticePro
 * Activity Island (design-system phase 2, 2026-12-26; live-activity
 * extension 2026-12-26).
 *
 * The island shows ONE thing at a time: the highest-priority activity,
 * with a count of the others. This module owns that arbitration so the
 * component stays presentational and the rules stay unit-testable.
 *
 * Sources — all EXISTING stores; nothing is duplicated or re-owned here:
 *   - toasts        UIContext.toasts (addToast / useToastFeedback, unchanged)
 *   - progress      setupProgress keyed tasks + the onboarding slot
 *   - dictation     dictationPresence (the engines' published snapshot)
 *   - updates       useVersionCheck / useApkVersionCheck (web + APK prompts)
 *   - sync          offline queue module getters (stats, review items)
 *   - execution     AloaProvider activity (the ALOA turn's live stage)
 *   - packet        packetActivityBridge (DocumentPacketCard / BundleWorkflowPanel)
 *   - banners       UIContext.banners (offline / backend-unreachable move here)
 *
 * PRIORITY LADDER (live-activity extension; higher wins; ties go to the most
 * recent item). Deterministic and unit-tested:
 *   120 live dictation              — a recording has a Stop control; it outranks all
 *   115 payment undo (RESERVED)     — no producer exists in the codebase yet;
 *                                     the rung is defined so a real server-
 *                                     controlled countdown can claim it safely
 *   105 critical system banner      — security / service-outage surfaces that
 *                                     demand attention
 *    95 failed operation            — task failed / error toast; persists
 *                                     until answered
 *    85 needs attention             — sync dead-letter/conflicts, warning
 *                                     toast, attention banners
 *    75 persistent update prompt    — web refresh / APK download, until handled
 *    70 active workflow             — ALOA execution stage / litigation packet
 *    60 background operation        — task active, setup run, queued sync
 *    50 success confirmation        — completed work, brief confirmation
 *    40 informational               — info toast, setup complete
 *
 * SYNC VISIBILITY: the sync row is never a resting status light. Anything
 * outstanding — offline, queued changes, items awaiting sign-in, dead-letter
 * or conflicts — keeps the row up for as long as it lasts; the idle-healthy
 * state ("All changes synced") is a CONFIRMATION anchored on the queue
 * module's real lastSyncedAt stamp: it shows briefly after a real sync
 * (SYNC_HEALTHY_VISIBLE_MS) and then the island hides. A device that was
 * synced long ago shows nothing — the top-bar status pill owns the resting
 * sync status, the island only owns exceptions and fresh confirmations.
 *
 * Channel de-duplication: when a tracked task and a success toast report
 * the same operation (e.g. the exporter both completes its task and fires
 * "Export complete"), the toast carries the confirmation and the done-task
 * row is dropped — one confirmation, never two.
 *
 * PRODUCT SCOPE: every island item may carry a product scope ('vega' |
 * 'atrium' | 'sentry' | 'platform'). Platform activities are visible
 * everywhere; product-scoped activities only render inside their product
 * (a VEGA litigation packet must not appear in ATRIUM or Komplete).
 */

import type { Toast } from '../types';
import {
  SETUP_COMPLETE_VISIBLE_MS,
  type ProgressTask,
  type SetupProgressState,
} from './setupProgress';
import {
  DICTATION_COMPLETE_VISIBLE_MS,
  type DictationCompletion,
  type DictationPresence,
} from './dictationPresence';
import type { AloaActivity } from '../assistant/core/activity';
import type { PacketActivitySnapshot } from './packetActivityBridge';

/** How long the idle-healthy sync row ("All changes synced") stays after a
 *  real sync, measured from the queue module's lastSyncedAt stamp. Same
 *  family as the other completion windows (setup 7s, dictation 5s); the
 *  provider's 4s poll re-evaluates it, so the row drops within one poll of
 *  expiry. */
export const SYNC_HEALTHY_VISIBLE_MS = 5000;

// ─── Producer shapes (presentation snapshots from the owner systems) ────────

/** A web/APK update prompt — published by ActivityIslandProvider from the
 *  existing version-check hooks (their logic is untouched). */
export interface IslandUpdateActivity {
  id: string; // 'web-update' | 'apk-update'
  channel: 'web' | 'apk';
  title: string;
  summary?: string;
  /** The hook's own action — Refresh Now / Download Update. */
  onPrimary?: () => void;
  primaryLabel: string;
  /** The hook's own dismissal (session-scoped for web, until next poll for APK). */
  onDismiss?: () => void;
  detectedAt: number;
}

/** The offline queue / connectivity presentation. Built from the REAL
 *  module getters (getQueueStats / getLastSyncedAt / getReviewItems) —
 *  no fabricated percentages, no invented sync state. */
export interface IslandSyncActivity {
  id: 'sync:offline-queue';
  online: boolean;
  stats: { pending: number; requiresAuth: number; dead: number; conflicts: number };
  lastSyncedAt: number | null;
  /** Bounded detail for the expanded panel (≤5 each, newest first). */
  review: {
    dead: Array<{ id: string; label: string; lastError?: string | null }>;
    conflicts: Array<{ id: string; label: string }>;
  };
  actions: {
    syncNow?: () => void;
    retryDead?: (id: string) => void;
    discard?: (id: string) => void;
    applyMine?: (id: string) => void;
    keepTheirs?: (id: string) => void;
  };
}

/** An ALOA execution stage + the REAL matched skills of the current turn. */
export interface IslandAloaActivity {
  activity: AloaActivity;
  /** Resolved catalogue names — only turns that actually recorded skill
   *  context (aloaMessages.metadata.skills) carry these. */
  skills: Array<{ key: string; name: string; version: number }>;
}

/** A connectivity/system banner from the unified banner queue (offline,
 *  backend-unreachable). Blocking acceptance gates NEVER come through here. */
export interface IslandBannerActivity {
  id: string;
  kind: 'offline' | 'backend-unreachable' | 'critical' | 'info';
  message: string;
  dismissible: boolean;
  onDismiss?: () => void;
}

export type IslandItem =
  | { kind: 'dictation'; key: string; presence: DictationPresence }
  | { kind: 'dictation-complete'; key: string; completion: DictationCompletion }
  | { kind: 'toast'; key: string; toast: Toast }
  | { kind: 'task'; key: string; task: ProgressTask }
  | { kind: 'setup'; key: string; progress: SetupProgressState }
  | { kind: 'update'; key: string; update: IslandUpdateActivity }
  | { kind: 'sync'; key: string; sync: IslandSyncActivity }
  | { kind: 'aloa'; key: string; aloa: IslandAloaActivity }
  | { kind: 'packet'; key: string; packet: PacketActivitySnapshot }
  | { kind: 'banner'; key: string; banner: IslandBannerActivity };

export type IslandKind = IslandItem['kind'];

export type ProductScope = 'vega' | 'atrium' | 'sentry' | 'platform';

export const ISLAND_PRIORITY: Record<IslandKind, number> = {
  'dictation': 120,
  'banner': 105, // critical banners; offline/info downgraded in priorityOf()
  'toast': 50, // success baseline; error 95 / warning 85 / info 40 in priorityOf()
  'task': 50, // done baseline; failed 95 / active 60 in priorityOf()
  'setup': 40, // complete baseline; active 60 in priorityOf()
  'dictation-complete': 50,
  'update': 75,
  'sync': 60, // queued/in-flight baseline; dead/conflicts 85 in priorityOf()
  'aloa': 70,
  'packet': 70,
};

/** The reserved payment-undo rung (115): no producer exists in the codebase
 *  yet — the rung is defined + documented so a real server-controlled
 *  countdown can claim it without renegotiating the ladder. */
export const PAYMENT_UNDO_PRIORITY = 115;

export function priorityOf(item: IslandItem): number {
  switch (item.kind) {
    case 'dictation':
      return ISLAND_PRIORITY.dictation;
    case 'banner':
      if (item.banner.kind === 'critical' || item.banner.kind === 'backend-unreachable') return 105;
      if (item.banner.kind === 'offline') return 85;
      return 40;
    case 'toast':
      if (item.toast.type === 'error') return 95;
      if (item.toast.type === 'warning') return 85;
      if (item.toast.type === 'info') return 40;
      return ISLAND_PRIORITY.toast;
    case 'task':
      if (item.task.status === 'failed') return 95;
      if (item.task.status === 'active') return 60;
      return ISLAND_PRIORITY.task;
    case 'setup':
      return item.progress.active ? 60 : ISLAND_PRIORITY.setup;
    case 'dictation-complete':
      return ISLAND_PRIORITY['dictation-complete'];
    case 'update':
      return ISLAND_PRIORITY.update;
    case 'sync':
      return item.sync.stats.dead > 0 || item.sync.stats.conflicts > 0 ? 85 : ISLAND_PRIORITY.sync;
    case 'aloa':
      return ISLAND_PRIORITY.aloa;
    case 'packet':
      return item.packet.status === 'failed' ? 95 : item.packet.status === 'completed' ? 50 : ISLAND_PRIORITY.packet;
  }
}

/** Passive activity rides the setupProgress tier (below modals); transient
 *  feedback and live dictation ride the toast tier (system chrome, above
 *  modals — an in-modal save's confirmation must stay visible). Every NEW
 *  activity kind is passive: an update prompt, a sync note, a workflow
 *  stage or a packet must never obstruct focused modal work. */
export function isPassiveItem(item: IslandItem): boolean {
  return item.kind !== 'toast' && item.kind !== 'dictation';
}

/** Highest priority wins; equal priority goes to the most recent (latest
 *  position — toasts append, the task store orders active-first). */
export function selectHead(items: IslandItem[]): IslandItem | null {
  let head: IslandItem | null = null;
  for (const item of items) {
    if (!head || priorityOf(item) >= priorityOf(head)) head = item;
  }
  return head;
}

export function othersCount(items: IslandItem[], head: IslandItem | null): number {
  if (!head) return 0;
  return items.filter((item) => item.key !== head.key).length;
}

/** Port of the retired TaskPill copy — one label vocabulary for tasks. */
export function taskLabel(task: ProgressTask): string {
  if (task.status === 'active') {
    return `${task.label}${task.total > 0 ? ` (${task.done}/${task.total})` : ''}`;
  }
  if (task.status === 'failed') {
    return `${task.label} failed${task.error ? ` — ${task.error}` : ''}`;
  }
  return `${task.label} complete`;
}

/** A done task is shown briefly after completion (the store also prunes it). */
export function isTaskVisible(task: ProgressTask, now: number = Date.now()): boolean {
  if (task.status !== 'done') return true;
  return task.completedAt !== null && now - task.completedAt < SETUP_COMPLETE_VISIBLE_MS;
}

/** Port of the retired setup pill's visibility rule. */
export function isSetupVisible(progress: SetupProgressState, now: number = Date.now()): boolean {
  if (progress.active) return true;
  return progress.completedAt !== null && now - progress.completedAt < SETUP_COMPLETE_VISIBLE_MS;
}

/** Fully idle + healthy: online, nothing queued, nothing awaiting sign-in,
 *  nothing failed. requiresAuth counts as OUTSTANDING (those changes have
 *  not synced — they wait for the user to sign in), matching getQueueStats,
 *  which classifies auth-blocked items out of pending. */
export function isSyncHealthy(sync: IslandSyncActivity): boolean {
  return sync.online
    && sync.stats.pending === 0
    && sync.stats.requiresAuth === 0
    && sync.stats.dead === 0
    && sync.stats.conflicts === 0;
}

/** The sync row's visibility rule (see the header — SYNC VISIBILITY):
 *  outstanding states persist; the healthy state is a brief confirmation
 *  anchored on the REAL lastSyncedAt stamp. No stamp → no confirmation
 *  ("All changes synced" is never claimed without a sync having happened). */
export function isSyncVisible(sync: IslandSyncActivity, now: number = Date.now()): boolean {
  if (!isSyncHealthy(sync)) return true;
  return sync.lastSyncedAt !== null && now - sync.lastSyncedAt < SYNC_HEALTHY_VISIBLE_MS;
}

export function isDictationCompletionVisible(c: DictationCompletion, now: number = Date.now()): boolean {
  return now - c.at < DICTATION_COMPLETE_VISIBLE_MS;
}

/** Determinate progress only when the operation reports a real total. */
export function taskProgress(task: ProgressTask): number | null {
  if (task.status !== 'active' || task.total <= 0 || task.done < 0) return null;
  return Math.max(0, Math.min(1, task.done / task.total));
}

function normalise(s: unknown): string {
  if (typeof s !== 'string') return '';
  return s.toLowerCase().replace(/\s+/g, ' ').replace(/[.!]+$/g, '').trim();
}

/** Two messages report the same operation when one contains the other
 *  (normalised) and the shorter is long enough to be meaningful. */
export function sameMessage(a: unknown, b: unknown): boolean {
  const na = normalise(a);
  const nb = normalise(b);
  if (!na || !nb) return false;
  const shorter = na.length <= nb.length ? na : nb;
  const longer = shorter === na ? nb : na;
  return shorter.length >= 6 && longer.includes(shorter);
}

/** Drop a done task when a visible success toast already confirms it. */
export function dedupeItems(items: IslandItem[]): IslandItem[] {
  const successToasts = items.flatMap((item) =>
    item.kind === 'toast' && item.toast.type === 'success' && typeof item.toast.message === 'string'
      ? [item.toast.message as string]
      : []);
  if (successToasts.length === 0) return items;
  return items.filter(
    (item) =>
      !(item.kind === 'task' && item.task.status === 'done' && successToasts.some((m) => sameMessage(m, taskLabel(item.task)) || sameMessage(m, item.task.label))),
  );
}

// ─── Product scope ─────────────────────────────────────────────────────────

/** An item's product scope, for the cross-product isolation guarantee:
 *  platform activities are globally visible; VEGA litigation packets must
 *  never appear inside ATRIUM or Komplete. */
export function scopeOf(item: IslandItem): ProductScope {
  switch (item.kind) {
    case 'packet':
      return 'vega'; // litigation packets are VEGA legal work
    case 'update':
    case 'sync':
    case 'banner':
      return 'platform';
    case 'aloa':
      return 'platform'; // the assistant serves every product
    default:
      return 'platform';
  }
}

/** Filter items to the active product's scope. `activeScope` is the resolved
 *  product of the current URL (null/'platform' = the hub/shared surface). */
export function filterByScope(items: IslandItem[], activeScope: ProductScope | null): IslandItem[] {
  return items.filter((item) => {
    const scope = scopeOf(item);
    return scope === 'platform' || scope === activeScope;
  });
}

/** Build the island's item list from the existing stores' snapshots. */
export function buildIslandItems(input: {
  toasts: Toast[];
  tasks: ProgressTask[];
  setup: SetupProgressState | null;
  dictation: DictationPresence | null;
  dictationCompletion: DictationCompletion | null;
  updates?: IslandUpdateActivity[];
  sync?: IslandSyncActivity | null;
  aloa?: IslandAloaActivity | null;
  packets?: PacketActivitySnapshot[];
  banners?: IslandBannerActivity[];
  activeScope?: ProductScope | null;
  now?: number;
}): IslandItem[] {
  const now = input.now ?? Date.now();
  const items: IslandItem[] = [];
  if (input.dictation) items.push({ kind: 'dictation', key: `dictation:${input.dictation.source}`, presence: input.dictation });
  for (const toast of input.toasts) items.push({ kind: 'toast', key: `toast:${toast.id}`, toast });
  for (const task of input.tasks) {
    if (isTaskVisible(task, now)) items.push({ kind: 'task', key: `task:${task.id}`, task });
  }
  if (input.setup && isSetupVisible(input.setup, now)) items.push({ kind: 'setup', key: 'setup', progress: input.setup });
  if (input.dictationCompletion && isDictationCompletionVisible(input.dictationCompletion, now)) {
    items.push({ kind: 'dictation-complete', key: 'dictation-complete', completion: input.dictationCompletion });
  }
  for (const update of input.updates ?? []) items.push({ kind: 'update', key: update.id, update });
  if (input.sync && isSyncVisible(input.sync, now)) items.push({ kind: 'sync', key: input.sync.id, sync: input.sync });
  if (input.aloa) items.push({ kind: 'aloa', key: `aloa:${input.aloa.activity.id}`, aloa: input.aloa });
  for (const packet of input.packets ?? []) items.push({ kind: 'packet', key: packet.id, packet });
  for (const banner of input.banners ?? []) items.push({ kind: 'banner', key: `banner:${banner.id}`, banner });
  return dedupeItems(filterByScope(items, input.activeScope ?? 'platform'));
}

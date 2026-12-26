/**
 * activityIslandModel — the pure decision layer behind the PracticePro
 * Activity Island (design-system phase 2, 2026-12-26).
 *
 * The island shows ONE thing at a time: the highest-priority activity,
 * with a count of the others. This module owns that arbitration so the
 * component stays presentational and the rules stay unit-testable.
 *
 * Sources — all EXISTING stores; nothing is duplicated or re-owned here:
 *   - toasts        UIContext.toasts (addToast / useToastFeedback, unchanged)
 *   - progress      setupProgress keyed tasks + the onboarding slot
 *   - dictation     dictationPresence (the engines' published snapshot)
 *
 * Priority (higher wins; ties go to the most recent item):
 *   100 live dictation        — a recording has a Stop control; it outranks all
 *    90 task failed            — needs Retry/Dismiss; persists until answered
 *    80 toast error            — 8s by default; must be read
 *    70 toast warning          — 6s by default
 *    60 task active            — persistent while the operation runs
 *    55 setup active           — "Setting up your office…"
 *    50 toast success / info   — glanceable confirmations
 *    46 dictation complete     — "Dictation ready to review"
 *    45 task done              — brief completion
 *    40 setup complete         — "Your office is ready"
 *
 * Channel de-duplication: when a tracked task and a success toast report
 * the same operation (e.g. the exporter both completes its task and fires
 * "Export complete"), the toast carries the confirmation and the done-task
 * row is dropped — one confirmation, never two.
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

export type IslandItem =
  | { kind: 'dictation'; key: string; presence: DictationPresence }
  | { kind: 'dictation-complete'; key: string; completion: DictationCompletion }
  | { kind: 'toast'; key: string; toast: Toast }
  | { kind: 'task'; key: string; task: ProgressTask }
  | { kind: 'setup'; key: string; progress: SetupProgressState };

export type IslandKind = IslandItem['kind'];

export const ISLAND_PRIORITY: Record<IslandKind, number> = {
  'dictation': 100,
  'toast': 50, // success/info baseline; error/warning raised in priorityOf()
  'task': 45, // done baseline; active/failed raised in priorityOf()
  'setup': 40,
  'dictation-complete': 46,
};

export function priorityOf(item: IslandItem): number {
  switch (item.kind) {
    case 'dictation':
      return ISLAND_PRIORITY.dictation;
    case 'toast':
      if (item.toast.type === 'error') return 80;
      if (item.toast.type === 'warning') return 70;
      return ISLAND_PRIORITY.toast;
    case 'task':
      if (item.task.status === 'failed') return 90;
      if (item.task.status === 'active') return 60;
      return ISLAND_PRIORITY.task;
    case 'setup':
      return item.progress.active ? 55 : ISLAND_PRIORITY.setup;
    case 'dictation-complete':
      return ISLAND_PRIORITY['dictation-complete'];
  }
}

/** Passive activity rides the setupProgress tier (below modals); transient
 *  feedback and live dictation ride the toast tier (system chrome, above
 *  modals — an in-modal save's confirmation must stay visible). */
export function isPassiveItem(item: IslandItem): boolean {
  return item.kind === 'task' || item.kind === 'setup' || item.kind === 'dictation-complete';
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

/** Build the island's item list from the existing stores' snapshots. */
export function buildIslandItems(input: {
  toasts: Toast[];
  tasks: ProgressTask[];
  setup: SetupProgressState | null;
  dictation: DictationPresence | null;
  dictationCompletion: DictationCompletion | null;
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
  return dedupeItems(items);
}

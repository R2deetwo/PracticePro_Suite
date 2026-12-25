/**
 * PracticePro — background progress store (non-blocking onboarding + tasks)
 * ===========================================================================
 * OWNER BRIEF §4 (2026-12-16): "Don't Block Entry on Heavy Seeding."
 * The onboarding wizard used to AWAIT the practice-blueprint engine
 * (dozens of sequential addItem mutations) before calling onComplete() —
 * the user stared at "Configuring your workspace…" for up to a minute.
 *
 * Now the wizard completes immediately and hands the seeding task to this
 * module-level runner. Because the runner lives OUTSIDE the React tree,
 * the wizard can unmount the moment the user enters the workspace while
 * the async task keeps running against the DataContext closures it was
 * given. Progress is published through a tiny subscribe/emit store that
 * <SetupProgressIndicator/> (mounted in App) renders as a compact,
 * non-intrusive bottom status pill:
 *
 *   "Setting up your office…  Contact types (3/9)"  →  "Your office is ready"
 *
 * Non-blocking by contract: the pill is pointer-events-none, never traps
 * navigation, and auto-clears a few seconds after completion.
 *
 * DATA-PORTABILITY UPGRADE (2026-12-23)
 * -------------------------------
 * The single onboarding slot is preserved exactly (its source-pin tests and
 * behaviour are unchanged). A keyed task registry is added beside it so
 * imports, exports, backups and outbox flushes can report through the SAME
 * bottom pill instead of growing competing floating indicators:
 *
 *   startProgressTask('import-xyz', 'Importing contacts')
 *     → update(done, total) → complete() | fail(message)
 *
 *   Dismissing a task never cancels the underlying operation; a failed task
 *   keeps Retry/Dismiss actions visible in the pill.
 */

export interface SetupProgressState {
  /** A background setup run is in flight. */
  active: boolean;
  /** Human stage label ("Contact types", "Document folders", …). */
  label: string | null;
  done: number;
  total: number;
  /** Completion timestamp (ms) — drives the completed pill's fade-out. */
  completedAt: number | null;
  /** true when the run failed — the pill offers the Settings retry path. */
  failed: boolean;
}

const IDLE: SetupProgressState = {
  active: false,
  label: null,
  done: 0,
  total: 0,
  completedAt: null,
  failed: false,
};

let state: SetupProgressState = IDLE;
const listeners = new Set<(s: SetupProgressState) => void>();

function emit(): void {
  for (const l of listeners) {
    try { l(state); } catch { /* a broken listener never kills the run */ }
  }
}

export function subscribeSetupProgress(
  listener: (s: SetupProgressState) => void,
): () => void {
  listeners.add(listener);
  listener(state);
  return () => { listeners.delete(listener); };
}

export function getSetupProgress(): SetupProgressState {
  return state;
}

/** How long the completed (or failed) pill stays before auto-clearing. */
export const SETUP_COMPLETE_VISIBLE_MS = 7000;

type Reporter = (label: string, done: number, total: number) => void;

/**
 * Run the heavy seeding work in the background. Resolves when the task
 * finishes (the caller does NOT await this — fire-and-forget by design).
 */
export function runSetupInBackground(task: (report: Reporter) => Promise<void>): void {
  if (state.active) {
    // A run is already in flight (double-click on finish, resumed wizard).
    // Blueprint application is additive + idempotent, so a second run is
    // harmless — but one is enough; skip the duplicate.
    return;
  }
  state = { ...IDLE, active: true, label: 'Preparing your workspace…' };
  emit();
  void (async () => {
    try {
      await task((label, done, total) => {
        state = { ...state, label, done, total };
        emit();
      });
      state = { ...state, active: false, completedAt: Date.now(), failed: false };
      emit();
    } catch (e) {
      console.warn('[setupProgress] background setup failed (non-blocking):', e);
      state = { ...state, active: false, completedAt: Date.now(), failed: true };
      emit();
    } finally {
      // Auto-clear the pill after the completed window.
      if (typeof window !== 'undefined') {
        window.setTimeout(() => {
          if (!state.active && state.completedAt !== null) {
            state = IDLE;
            emit();
          }
        }, SETUP_COMPLETE_VISIBLE_MS + 800);
      }
    }
  })();
}

// ─── Keyed task registry (imports, exports, backups, outbox flushes) ────────

export type ProgressTaskStatus = 'active' | 'done' | 'failed';

export interface ProgressTask {
  id: string;
  label: string;
  status: ProgressTaskStatus;
  done: number;
  total: number;
  error: string | null;
  completedAt: number | null;
}

export interface ProgressTaskHandle {
  update: (done: number, total: number, label?: string) => void;
  complete: (label?: string) => void;
  fail: (error?: string) => void;
}

const tasks = new Map<string, ProgressTask>();
const retryHandlers = new Map<string, () => void>();
const taskListeners = new Set<(tasks: ProgressTask[]) => void>();

function emitTasks(): void {
  const snapshot = Array.from(tasks.values()).sort((a, b) => {
    // Active first, then newest completion.
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    return (b.completedAt ?? 0) - (a.completedAt ?? 0);
  });
  for (const listener of taskListeners) {
    try { listener(snapshot); } catch { /* never block progress */ }
  }
}

export function subscribeProgressTasks(listener: (tasks: ProgressTask[]) => void): () => void {
  taskListeners.add(listener);
  listener(Array.from(tasks.values()));
  return () => { taskListeners.delete(listener); };
}

export function getProgressTasks(): ProgressTask[] {
  return Array.from(tasks.values());
}

/**
 * Start (or replace) a keyed progress task. The caller keeps the returned
 * handle and reports progress; the task survives outside the React tree.
 */
export function startProgressTask(id: string, label: string, onRetry?: () => void): ProgressTaskHandle {
  if (onRetry) retryHandlers.set(id, onRetry);
  tasks.set(id, { id, label, status: 'active', done: 0, total: 0, error: null, completedAt: null });
  emitTasks();

  const finish = (status: ProgressTaskStatus, error?: string) => {
    const current = tasks.get(id);
    if (!current || current.status !== 'active') return;
    tasks.set(id, { ...current, status, error: error ?? null, completedAt: Date.now() });
    emitTasks();
    if (status === 'done' && typeof window !== 'undefined') {
      window.setTimeout(() => {
        const done = tasks.get(id);
        if (done && done.status === 'done') {
          tasks.delete(id);
          retryHandlers.delete(id);
          emitTasks();
        }
      }, SETUP_COMPLETE_VISIBLE_MS);
    }
  };

  return {
    update: (done, total, nextLabel) => {
      const current = tasks.get(id);
      if (!current || current.status !== 'active') return;
      tasks.set(id, { ...current, done, total, label: nextLabel ?? current.label });
      emitTasks();
    },
    complete: (nextLabel) => {
      const current = tasks.get(id);
      if (current && nextLabel) tasks.set(id, { ...current, label: nextLabel });
      finish('done');
    },
    fail: (error) => finish('failed', error),
  };
}

export function dismissProgressTask(id: string): void {
  tasks.delete(id);
  retryHandlers.delete(id);
  emitTasks();
}

export function retryProgressTask(id: string): boolean {
  const retry = retryHandlers.get(id);
  if (!retry) return false;
  try { retry(); } catch { /* the task's own failure path reports it */ }
  return true;
}

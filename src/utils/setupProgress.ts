/**
 * PracticePro — background setup-progress store (non-blocking onboarding)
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
      window.setTimeout(() => {
        if (!state.active && state.completedAt !== null) {
          state = IDLE;
          emit();
        }
      }, SETUP_COMPLETE_VISIBLE_MS + 800);
    }
  })();
}

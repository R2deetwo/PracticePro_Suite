/**
 * SetupProgressIndicator — the non-blocking bottom progress pill.
 *
 * OWNER BRIEF §4 (2026-12-16): after the onboarding wizard hands the user
 * into the workspace, heavy seeding (practice blueprint: contact types,
 * document folders, checklists, templates) runs IN THE BACKGROUND. This
 * pill is its only surface: compact, bottom-centre, pointer-events-none
 * (it can never block navigation or interaction), auto-fades ~7s after
 * completion.
 *
 * DATA-PORTABILITY UPGRADE (2026-12-23): the same pill now also renders the
 * keyed progress tasks registered by imports, exports, local backups and
 * outbox flushes — ONE unified bottom indicator instead of competing floating
 * widgets. A failed task exposes Retry/Dismiss in a pointer-events-auto
 * action group; dismissing never cancels the underlying operation.
 *
 * Z-INDEX: Z_TIERS.setupProgress (2950) — above docked panels / bottom
 * chrome so it stays visible while browsing, BELOW the modal tier (3000):
 * a passive status pill must never cover focused modal work (same rule as
 * the What's-New pill, R89).
 *
 * BEFORE SNAPSHOT (design-system phase 2 round): this file is the retired
 * component EXACTLY as it shipped, kept only so scripts/island-harness can render
 * real BEFORE screenshots. Imports repointed to the live tree; never imported
 * by the app.
 */
import React, { useEffect, useState } from 'react';
import {
  subscribeSetupProgress,
  subscribeProgressTasks,
  SETUP_COMPLETE_VISIBLE_MS,
  dismissProgressTask,
  retryProgressTask,
  type SetupProgressState,
  type ProgressTask,
} from '../../../../../src/utils/setupProgress';
import { CheckIcon } from '../../../../../src/constants';
import { Z_CLASS } from '../../../../../src/overlays/constants';
import { Button } from '../../../../../src/components/ui';

const TaskPill: React.FC<{ task: ProgressTask }> = ({ task }) => {
    const label = task.status === 'active'
        ? `${task.label}${task.total > 0 ? ` (${task.done}/${task.total})` : ''}`
        : task.status === 'failed'
            ? `${task.label} failed${task.error ? ` — ${task.error}` : ''}`
            : `${task.label} complete`;
    return (
        <div
            aria-live="polite"
            className={`fixed bottom-4 left-1/2 -translate-x-1/2 pointer-events-none ${Z_CLASS.setupProgress}`}
        >
            <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 shadow-lg shadow-slate-200/60 dark:shadow-black/40 max-w-[calc(100vw-2rem)]">
                {task.status === 'active' ? (
                    <div className="w-4 h-4 border-2 border-primary-600 border-t-transparent rounded-full animate-spin flex-shrink-0" />
                ) : (
                    <div className={`w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0 ${task.status === 'failed' ? 'bg-amber-500' : 'bg-emerald-500'}`}>
                        {task.status === 'failed' ? (
                            <span className="text-white text-2xs font-bold leading-none">!</span>
                        ) : (
                            <CheckIcon className="w-2.5 h-2.5 text-white" />
                        )}
                    </div>
                )}
                <p className="text-2xs font-bold text-slate-600 dark:text-zinc-300 leading-tight truncate">
                    {label}
                </p>
                {task.status === 'failed' && (
                    <span className="pointer-events-auto flex items-center gap-1.5 flex-shrink-0">
                        <Button size="sm" variant="secondary" onClick={() => retryProgressTask(task.id)}>
                            Retry
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => dismissProgressTask(task.id)}>
                            Dismiss
                        </Button>
                    </span>
                )}
            </div>
        </div>
    );
};

const SetupProgressIndicator: React.FC = () => {
  const [progress, setProgress] = useState<SetupProgressState | null>(null);
  const [tasks, setTasks] = useState<ProgressTask[]>([]);

  useEffect(() => subscribeSetupProgress(setProgress), []);
  useEffect(() => subscribeProgressTasks(setTasks), []);

  // A tracked task wins the pill while it is active or failed; a completed
  // task is shown briefly, then the onboarding state may take over again.
  const task = tasks[0];
  if (task && (task.status === 'active' || task.status === 'failed')) {
    return <TaskPill task={task} />;
  }
  if (task && task.status === 'done' && task.completedAt !== null
      && Date.now() - task.completedAt < SETUP_COMPLETE_VISIBLE_MS) {
    return <TaskPill task={task} />;
  }

  if (!progress || (!progress.active && progress.completedAt === null)) return null;

  const justCompleted =
    !progress.active &&
    progress.completedAt !== null &&
    Date.now() - progress.completedAt < SETUP_COMPLETE_VISIBLE_MS;
  if (!progress.active && !justCompleted) return null;

  const showCheck = !progress.active;

  return (
    <div
      aria-live="polite"
      className={`fixed bottom-4 left-1/2 -translate-x-1/2 pointer-events-none ${Z_CLASS.setupProgress}`}
    >
      <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 shadow-lg shadow-slate-200/60 dark:shadow-black/40 max-w-[calc(100vw-2rem)]">
        {showCheck ? (
          <div className={`w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0 ${progress.failed ? 'bg-amber-500' : 'bg-emerald-500'}`}>
            <CheckIcon className="w-2.5 h-2.5 text-white" />
          </div>
        ) : (
          <div className="w-4 h-4 border-2 border-primary-600 border-t-transparent rounded-full animate-spin flex-shrink-0" />
        )}
        <p className="text-2xs font-bold text-slate-600 dark:text-zinc-300 leading-tight truncate">
          {progress.active ? (
            <>
              Setting up your office
              {progress.total > 0 && (
                <span className="text-slate-400 dark:text-zinc-500 font-semibold">
                  {' '}— {progress.label || 'working'} ({progress.done}/{progress.total})
                </span>
              )}
              <span className="text-slate-400 dark:text-zinc-500 font-medium"> · you can keep working</span>
            </>
          ) : progress.failed ? (
            <>Workspace setup will finish shortly — you can re-run it anytime from Settings → Firm Configuration.</>
          ) : (
            <>Your office is ready</>
          )}
        </p>
      </div>
    </div>
  );
};

export default SetupProgressIndicator;

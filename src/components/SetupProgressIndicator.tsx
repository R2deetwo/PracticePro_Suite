/**
 * SetupProgressIndicator — the non-blocking "Setting up your office…" pill.
 *
 * OWNER BRIEF §4 (2026-12-16): after the onboarding wizard hands the user
 * into the workspace, heavy seeding (practice blueprint: contact types,
 * document folders, checklists, templates) runs IN THE BACKGROUND. This
 * pill is its only surface: compact, bottom-centre, pointer-events-none
 * (it can never block navigation or interaction), auto-fades ~7s after
 * completion.
 *
 * Z-INDEX: Z_TIERS.setupProgress (2950) — above docked panels / bottom
 * chrome so it stays visible while browsing, BELOW the modal tier (3000):
 * a passive status pill must never cover focused modal work (same rule as
 * the What's-New pill, R89).
 */
import React, { useEffect, useState } from 'react';
import {
  subscribeSetupProgress,
  SETUP_COMPLETE_VISIBLE_MS,
  type SetupProgressState,
} from '../utils/setupProgress';
import { CheckIcon } from '../constants';
import { Z_CLASS } from '../overlays/constants';

const SetupProgressIndicator: React.FC = () => {
  const [progress, setProgress] = useState<SetupProgressState | null>(null);

  useEffect(() => subscribeSetupProgress(setProgress), []);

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

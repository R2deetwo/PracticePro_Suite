import React from 'react';
import { Badge, Button } from '../ui';
import { Check, Circle, AlertTriangle, ChevronRight, Sparkles, X } from 'lucide-react';

/**
 * GuidedWalkthrough — the shared "walk them through it" engine (owner
 * direction 2026-12-17: "they should have the option of either they walk
 * through the process … and you guide them through it, or it's a much
 * simpler process").
 *
 * ONE generic stepper, reused by every guided surface (reconciliation,
 * tax review, …). Steps are DATA, derived by each caller from live server
 * state — the walkthrough never invents status, it renders what the
 * queries returned. Every body is plain language: what this step is for,
 * what happens when you act, and what is safe about it.
 *
 * Conventions honoured here:
 *  - ui/ primitives only (Button, Badge) — no raw interactive elements.
 *  - Card-consistent surfaces: rounded-2xl on outer shells, rounded-lg
 *    inner; never rounded-xl (design-token ratchet).
 *  - The walkthrough is presentational: mutations/queries stay in the
 *    caller so tests can pin each surface's behaviour independently.
 */

export type GuidedStepStatus = 'done' | 'current' | 'upcoming' | 'attention';

export interface GuidedStep {
  id: string;
  title: string;
  /** One plain-language sentence: what this step is about. */
  plain: string;
  /** Optional deeper guidance rendered under the plain sentence. */
  detail?: string;
  status: GuidedStepStatus;
  /** The interactive body (forms, verdicts, summaries) for this step. */
  body?: React.ReactNode;
}

export interface GuidedWalkthroughProps {
  title: string;
  /** Plain-language intro line under the title. */
  intro: string;
  steps: GuidedStep[];
  /** Exit the guided mode (back to the express tools). */
  onExit: () => void;
  exitLabel?: string;
}

const STATUS_META: Record<GuidedStepStatus, { tone: 'success' | 'neutral' | 'info' | 'warning'; label: string }> = {
  done: { tone: 'success', label: 'done' },
  current: { tone: 'info', label: 'you are here' },
  upcoming: { tone: 'neutral', label: 'up next' },
  attention: { tone: 'warning', label: 'needs you' },
};

const StepIcon: React.FC<{ status: GuidedStepStatus }> = ({ status }) => {
  if (status === 'done') return <Check className="w-4 h-4" />;
  if (status === 'attention') return <AlertTriangle className="w-4 h-4" />;
  if (status === 'current') return <Circle className="w-4 h-4 fill-current" />;
  return <Circle className="w-4 h-4" />;
};

export const GuidedWalkthrough: React.FC<GuidedWalkthroughProps> = ({
  title,
  intro,
  steps,
  onExit,
  exitLabel = 'Switch to the quick tools',
}) => {
  const currentIndex = Math.max(
    0,
    steps.findIndex((s) => s.status === 'current' || s.status === 'attention'),
  );
  const current = steps[currentIndex];
  const allDone = steps.every((s) => s.status === 'done');
  const doneCount = steps.filter((s) => s.status === 'done').length;

  return (
    <div className="rounded-2xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 shadow-sm">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap p-4 border-b border-slate-100 dark:border-zinc-700/60">
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-sky-600 dark:text-sky-400" /> {title}
            <Badge tone="info">guided</Badge>
          </p>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">{intro}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onExit} title="Leave the walkthrough and use the tools directly">
          <X className="w-3.5 h-3.5" /> {exitLabel}
        </Button>
      </div>

      {/* Progress rail */}
      <ol className="flex flex-wrap gap-x-4 gap-y-2 px-4 py-3 border-b border-slate-100 dark:border-zinc-700/60 text-xs">
        {steps.map((s, i) => (
          <li
            key={s.id}
            className={`flex items-center gap-1.5 ${
              s.status === 'done'
                ? 'text-emerald-700 dark:text-emerald-400'
                : s.status === 'attention'
                  ? 'text-amber-700 dark:text-amber-400 font-semibold'
                  : s.status === 'current'
                    ? 'text-sky-700 dark:text-sky-400 font-semibold'
                    : 'text-slate-400 dark:text-zinc-500'
            }`}
          >
            <StepIcon status={s.status} />
            <span>
              {i + 1}. {s.title}
            </span>
          </li>
        ))}
      </ol>

      {/* Body */}
      <div className="p-4">
        {allDone ? (
          <div className="text-center py-6 space-y-3">
            <div className="mx-auto w-10 h-10 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Check className="w-5 h-5" />
            </div>
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              Walkthrough complete — {doneCount} of {steps.length} steps done.
            </p>
            <p className="text-xs text-slate-500 dark:text-zinc-400 max-w-md mx-auto">
              Everything on this list is in a good state. Use the quick tools any time for day-to-day work; the
              walkthrough is here whenever you want to be guided again.
            </p>
            <Button variant="secondary" size="sm" onClick={onExit}>
              Open the quick tools
            </Button>
          </div>
        ) : current ? (
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <Badge tone={STATUS_META[current.status].tone}>{STATUS_META[current.status].label}</Badge>
              <span className="text-2xs uppercase tracking-wide text-slate-400 dark:text-zinc-500">
                step {currentIndex + 1} of {steps.length}
              </span>
            </div>
            <p className="text-sm font-bold text-slate-900 dark:text-white">{current.title}</p>
            <p className="text-sm text-slate-600 dark:text-zinc-300 mt-1">{current.plain}</p>
            {current.detail && <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1.5">{current.detail}</p>}
            {current.body && <div className="mt-4">{current.body}</div>}
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default GuidedWalkthrough;

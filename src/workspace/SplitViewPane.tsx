/**
 * RecordSummaryPane — the Round 4 split view.
 *
 * A resizable preview pane beside the main view that summarises the OTHER
 * record the user most recently had open (never the active one), so two
 * records can be compared side-by-side without navigating away.
 *
 * DELIBERATE SCOPE (Round 4): the pane renders a READ-ONLY summary built
 * from context state the app ALREADY subscribes to (via `describeRecord`)
 * — it mounts NO new view tree, so there are no duplicate Convex
 * subscriptions and no second selectedId context to fork. Full second-view
 * routing (document + ALOA, matter + matter documents) requires a
 * per-pane workspace state manager and is queued for the next round.
 *
 * Controls: drag the divider to resize (20–60%, persisted per user),
 * Swap promotes the previewed record into the main view, Escape and ✕
 * close the pane. Hidden below `lg` — phones keep the single-pane layout.
 */
import React, { useCallback, useEffect, useRef } from 'react';
import { ArrowLeftRight, X } from 'lucide-react';
import { MAX_SPLIT_RATIO, MIN_SPLIT_RATIO } from './workspacePreferences';

export interface RecordSummary {
  title: string;
  /** The tab strip label this record belongs to (e.g. 'Matters'). */
  appLabel: string;
  rows: Array<[string, string]>;
}

interface SplitViewPaneProps {
  summary: RecordSummary | null;
  ratio: number;
  onRatioChange: (ratio: number) => void;
  onClose: () => void;
  onSwap: () => void;
  userId?: string | null;
}

export const RecordSummaryPane: React.FC<SplitViewPaneProps> = ({
  summary, ratio, onRatioChange, onClose, onSwap,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const onMouseMove = useCallback((e: MouseEvent) => {
    if (!dragging.current || !containerRef.current) return;
    const rect = containerRef.current.parentElement?.getBoundingClientRect();
    if (!rect) return;
    const pct = ((rect.right - e.clientX) / rect.width) * 100;
    onRatioChange(Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, pct)));
  }, [onRatioChange]);

  const stopDrag = useCallback(() => { dragging.current = false; }, []);

  useEffect(() => {
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', stopDrag);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', stopDrag);
    };
  }, [onMouseMove, stopDrag]);

  return (
    <div ref={containerRef} style={{ width: `${ratio}%` }} className="relative hidden lg:flex flex-col min-w-0 border-l border-slate-200/70 dark:border-zinc-800/80 bg-white/70 dark:bg-zinc-950/40 backdrop-blur-sm">
      {/* Drag handle strip */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize split pane"
        onMouseDown={() => { dragging.current = true; }}
        className="absolute left-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary-400/40 transition-colors"
      />
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 dark:border-zinc-800/80 px-4 py-2.5">
        <div className="min-w-0">
          <p className="text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500">
            {summary ? `Compare · ${summary.appLabel}` : 'Compare'}
          </p>
          {summary && (
            <p className="text-sm font-bold text-slate-900 dark:text-zinc-100 truncate mt-0.5">{summary.title}</p>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {summary && (
            <button
              type="button"
              onClick={onSwap}
              aria-label="Swap this record into the main view"
              title="Swap — open this record in the main view"
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-primary-600 dark:hover:text-primary-400"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close split pane"
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-600 dark:hover:text-zinc-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 custom-scrollbar">
        {summary ? (
          <dl className="space-y-3">
            {summary.rows.map(([label, value]) => (
              <div key={label} className="flex items-start justify-between gap-3">
                <dt className="text-2xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500 shrink-0 pt-0.5">{label}</dt>
                <dd className="text-xs text-slate-700 dark:text-zinc-200 text-right leading-snug break-words">{value || '—'}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="h-full flex items-center justify-center px-4 text-center">
            <p className="text-xs text-slate-400 dark:text-zinc-500 leading-relaxed">
              Open a second record tab to compare it here, side-by-side with the main view.
            </p>
          </div>
        )}
      </div>
      <p className="border-t border-slate-200/70 dark:border-zinc-800/80 px-4 py-1.5 text-2xs text-slate-400 dark:text-zinc-500">
        Drag the edge to resize · Esc to close
      </p>
    </div>
  );
};

export default RecordSummaryPane;

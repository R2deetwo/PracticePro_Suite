import { useCallback, useEffect, useState } from 'react';
import { Button } from '../ui';
import { Compass, Zap } from 'lucide-react';

/**
 * useGuidedMode + ModeToggle — the dual-mode switch (owner direction
 * 2026-12-17): every workflow surface offers BOTH a guided walkthrough
 * ("walk me through it") and an express/quick mode ("just the tools"),
 * and the choice persists per signed-in user per surface.
 *
 * Default is GUIDED — the product walks people through workflows by
 * default, per the owner's "simplify things, it should be like you're
 * walking them through" brief. Power users switch once and stay switched
 * (localStorage, per surface + user id, best-effort under private
 * browsing where the in-memory state still works for the session).
 */

export type GuidedMode = 'guided' | 'express';

const STORAGE_PREFIX = 'practicepro.guidedMode';

function storageKey(surface: string, userId?: string): string {
  return `${STORAGE_PREFIX}.${surface}.${userId || 'anonymous'}`;
}

function readStored(surface: string, userId?: string): GuidedMode {
  if (typeof window === 'undefined') return 'guided';
  try {
    const raw = window.localStorage.getItem(storageKey(surface, userId));
    return raw === 'express' ? 'express' : 'guided';
  } catch {
    return 'guided';
  }
}

export function useGuidedMode(
  surface: string,
  userId?: string,
): [GuidedMode, (mode: GuidedMode) => void] {
  const [mode, setMode] = useState<GuidedMode>(() => readStored(surface, userId));

  // Re-read when the surface or the signed-in user changes (account switch).
  useEffect(() => {
    setMode(readStored(surface, userId));
  }, [surface, userId]);

  const write = useCallback(
    (next: GuidedMode) => {
      try {
        window.localStorage.setItem(storageKey(surface, userId), next);
      } catch {
        /* private browsing — in-memory state still covers the session */
      }
      setMode(next);
    },
    [surface, userId],
  );

  return [mode, write];
}

/**
 * ModeToggle — the two-choice segmented control rendered by every guided
 * surface. ui/ primitives only; never a raw button pair.
 */
export const ModeToggle: React.FC<{
  mode: GuidedMode;
  onChange: (mode: GuidedMode) => void;
  guidedLabel?: string;
  expressLabel?: string;
}> = ({ mode, onChange, guidedLabel = 'Guide me', expressLabel = 'Quick tools' }) => (
  <div
    className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-zinc-900 p-0.5 border border-slate-200 dark:border-zinc-700"
    role="group"
    aria-label="Workflow style: guided walkthrough or quick tools"
  >
    <Button
      variant={mode === 'guided' ? 'secondary' : 'ghost'}
      size="sm"
      onClick={() => onChange('guided')}
      aria-pressed={mode === 'guided'}
      title="Step-by-step walkthrough with plain-language explanations"
    >
      <Compass className="w-3.5 h-3.5" /> {guidedLabel}
    </Button>
    <Button
      variant={mode === 'express' ? 'secondary' : 'ghost'}
      size="sm"
      onClick={() => onChange('express')}
      aria-pressed={mode === 'express'}
      title="All tools visible at once, no walkthrough"
    >
      <Zap className="w-3.5 h-3.5" /> {expressLabel}
    </Button>
  </div>
);

export default ModeToggle;

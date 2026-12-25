import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { Button } from '../components/ui';
import { useAuth } from './AuthContext';

export type SettingsMode = 'simple' | 'advanced';

/** The pre-D12 device-global key. Kept ONLY as a one-time migration seed —
 * never written again, never deleted. */
const LEGACY_STORAGE_KEY = 'practicepro_settings_mode';

/** D12 (doc 04 §13, S2): settings mode is a PERSONAL preference. The live
 * store is keyed by the signed-in user, so two accounts on one device no
 * longer share one Simple/Advanced choice. (The old store was device-global;
 * the per-user hook that documented this contract had zero importers.) */
const storageKeyFor = (userId?: string | null): string | null =>
  userId ? `${LEGACY_STORAGE_KEY}_${userId}` : null;

function readInitialMode(userId?: string | null): SettingsMode {
  try {
    const perUserKey = storageKeyFor(userId);
    const raw = perUserKey ? localStorage.getItem(perUserKey) : null;
    if (raw === 'advanced' || raw === 'simple') return raw;
    // Migration: the first read for a user on this device inherits whatever
    // the old device-global store already held.
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy === 'advanced' || legacy === 'simple') return legacy;
  } catch {
    // ignore storage errors
  }
  return 'simple';
}

interface SettingsModeContextValue {
  mode: SettingsMode;
  isAdvanced: boolean;
  setMode: (mode: SettingsMode) => void;
}

const SettingsModeContext = createContext<SettingsModeContextValue>({
  mode: 'simple',
  isAdvanced: false,
  setMode: () => {},
});

export const SettingsModeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser } = useAuth();
  const userId = currentUser?.id ?? null;
  const [mode, setModeState] = useState<SettingsMode>(() => readInitialMode(userId));

  // Follow the signed-in user (account switch on one device).
  useEffect(() => {
    setModeState(readInitialMode(userId));
    // readInitialMode reads only userId + storage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const setMode = useCallback((next: SettingsMode) => {
    setModeState(next);
    try {
      // With no signed-in user (not expected inside Settings) the legacy
      // device key is used so the choice still persists for this device.
      localStorage.setItem(storageKeyFor(userId) ?? LEGACY_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, [userId]);

  return (
    <SettingsModeContext.Provider value={{ mode, isAdvanced: mode === 'advanced', setMode }}>
      {children}
    </SettingsModeContext.Provider>
  );
};

export function useSettingsMode() {
  return useContext(SettingsModeContext);
}

/**
 * Helpful hint shown when granular controls or sections are hidden in Simple mode.
 */
export const AdvancedModeHint: React.FC<{
  description?: string;
  className?: string;
}> = ({
  description = 'Granular configuration, API keys, webhooks, and low-level overrides are available in Advanced mode.',
  className = '',
}) => {
  const { isAdvanced, setMode } = useSettingsMode();
  if (isAdvanced) return null;
  return (
    <div
      className={`rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50/80 dark:bg-zinc-900/60 p-4 flex flex-wrap items-center justify-between gap-3 ${className}`}
    >
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold text-slate-800 dark:text-zinc-200">
          Simple mode is active
        </p>
        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
          {description}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setMode('advanced')}
        className="flex-shrink-0"
      >
        Switch to Advanced
      </Button>
    </div>
  );
};

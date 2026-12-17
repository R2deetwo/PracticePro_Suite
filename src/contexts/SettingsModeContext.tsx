import React, { createContext, useContext, useState, useCallback } from 'react';
import { Button } from '../components/ui';

export type SettingsMode = 'simple' | 'advanced';

const STORAGE_KEY = 'practicepro_settings_mode';

function readInitialMode(): SettingsMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === 'advanced' || raw === 'simple') return raw;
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
  const [mode, setModeState] = useState<SettingsMode>(readInitialMode);

  const setMode = useCallback((next: SettingsMode) => {
    setModeState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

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

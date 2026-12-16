/**
 * WorkspaceModeContext — reactive Classic / Modern preference.
 *
 * Mounted once inside AppProvider (after AuthProvider so it can scope the
 * stored preference to the signed-in user). The shell reads `isModern` and
 * decides which chrome to render; the account menu flips `setMode`.
 *
 * The provider re-reads storage whenever the user changes so switching
 * accounts never carries another user's workspace choice across.
 */
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
  loadWorkspaceMode,
  saveWorkspaceMode,
  WorkspaceMode,
} from './workspaceMode';

interface WorkspaceModeContextValue {
  mode: WorkspaceMode;
  isModern: boolean;
  setMode: (mode: WorkspaceMode) => void;
}

const WorkspaceModeContext = createContext<WorkspaceModeContextValue | undefined>(undefined);

export const WorkspaceModeProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const { currentUser } = useAuth();
  const [mode, setModeState] = useState<WorkspaceMode>(() => loadWorkspaceMode(currentUser?.id));

  useEffect(() => {
    setModeState(loadWorkspaceMode(currentUser?.id));
  }, [currentUser?.id]);

  const value = useMemo<WorkspaceModeContextValue>(() => ({
    mode,
    isModern: mode === 'modern',
    setMode: (next: WorkspaceMode) => {
      setModeState(next);
      saveWorkspaceMode(currentUser?.id, next);
    },
  }), [mode, currentUser?.id]);

  return (
    <WorkspaceModeContext.Provider value={value}>
      {children}
    </WorkspaceModeContext.Provider>
  );
};

export const useWorkspaceMode = (): WorkspaceModeContextValue => {
  const context = useContext(WorkspaceModeContext);
  if (!context) {
    throw new Error('useWorkspaceMode must be used within a WorkspaceModeProvider');
  }
  return context;
};

export default WorkspaceModeProvider;

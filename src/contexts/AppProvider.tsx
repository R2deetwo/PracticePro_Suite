
import * as React from 'react';
import { AuthProvider } from './AuthContext';
import { UIProvider } from './UIContext';
import { AppContextProvider } from './AppContext';
import { DataProvider } from './DataProvider';
import { ProductProvider } from './ProductContext';
import { AccentThemeProvider } from './AccentThemeContext';
import { CoreProvider } from './CoreContext';
import { MatterProvider } from './MatterContext';
import { FinanceProvider } from './FinanceContext';
import { ExecutionProvider } from './ExecutionContext';
import { DocumentProvider } from './DocumentContext';
// TOUR RETIREMENT (owner brief 2026-12-23): the generic spotlight tour's
// context provider is retired COMPLETELY — no dormant auto-start, no CSS
// hiding. The stale tour storage keys are scrubbed one-shot in App.tsx.
import { AloaProvider } from './AloaProvider';
import { ActivityIslandProvider } from './ActivityIslandProvider';
import { WorkspaceModeProvider } from '../workspace/WorkspaceModeContext';
import { ProviderComposer } from '../utils/providerUtils';

/**
 * Unified AppProvider that flattens all domain contexts.
 */
export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  return (
    <ProviderComposer
      providers={[
        <AuthProvider />,
        <UIProvider />,
        <AppContextProvider />,
        <DataProvider />,
        <ProductProvider />,
        <AccentThemeProvider />,
        <CoreProvider />,
        <MatterProvider />,
        <FinanceProvider />,
        <ExecutionProvider />,
        <DocumentProvider />,
        <AloaProvider />,
        // The island's presentation coordinator — after UI + Aloa, the two
        // producers it bridges (toasts/banners + execution stage/skills).
        <ActivityIslandProvider />,
        <WorkspaceModeProvider />
      ]}
    >
      {children}
    </ProviderComposer>
  );
};

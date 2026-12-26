/**
 * Sentry nav context — how views inside the standalone shell navigate.
 *
 * The shell owns the history API (the same pathname-based routing contract
 * the workspace App uses — no react-router). Views receive `navigate`
 * through this context instead of reaching into window.history directly,
 * so the SAME view code works on every deployment shape:
 *   dedicated domain  →  base ''
 *   shared preview    →  base /sentry/app
 *   shared admin      →  base /sentry/admin
 */
import React from 'react';

export interface SentryNavApi {
    /** Navigate to a nav-registry path (e.g. '/operations/incidents'). */
    navigate: (path: string) => void;
    /** The app base path this deployment mounts the shell under. */
    basePath: string;
}

export const SentryNavContext = React.createContext<SentryNavApi>({
    navigate: () => {},
    basePath: '',
});

export const useSentryNav = (): SentryNavApi => React.useContext(SentryNavContext);

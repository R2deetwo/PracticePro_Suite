/**
 * Sentry scope context — the shell-level estate (site) selector state.
 *
 * The shell's sidebar carries the organisation/site selector; the Live
 * Operations home consumes the chosen scope for its status band and
 * attention feed. Deep views keep their own scope controls where a
 * different lens is the point (history ranges, report tabs) — the context
 * makes the shell selector REAL without pretending every view needs it.
 */
import React from 'react';

export interface SentryScopeApi {
    /** 'all' or a property id. */
    estateId: string;
    setEstateId: (id: string) => void;
    /** The estates available to the organisation (id → name). */
    estates: Array<{ id: string; name: string }>;
}

export const SentryScopeContext = React.createContext<SentryScopeApi>({
    estateId: 'all',
    setEstateId: () => {},
    estates: [],
});

export const useSentryScope = (): SentryScopeApi => React.useContext(SentryScopeContext);

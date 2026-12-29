/**
 * useFeatureResult — PHASE 3: the ONE way a feature reports what it produced
 * on a matter.
 *
 * Every producer (Court Mode, Vox, the packet save, the intake confirm) calls
 * `record` AFTER its own success. The call is wrapped in try/catch and logs on
 * failure: a failed record must NEVER break the feature that produced the
 * result — the bundle is still saved, the sitting still stands.
 *
 * The actions come from `buildNextActions`, a deterministic lookup — no model
 * call decides what a lawyer is offered next.
 */

import { useCallback } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { buildNextActions, type FeatureSource, type NextAction, type NextActionFacts } from '../../legal/nextActions';

export interface FeatureResultInput {
    matterId: string;
    source: FeatureSource;
    artifactType: 'vox_session' | 'proceeding' | 'bundle' | 'matter';
    artifactId: string;
    facts?: NextActionFacts;
}

export function useFeatureResult() {
    const { currentUser, bearerToken } = useAuth();
    const recordMutation = useMutation(api.aloaNextActions.recordFeatureResult);

    /** Non-blocking by contract: a failed record logs and moves on. */
    const record = useCallback(
        async (input: FeatureResultInput): Promise<void> => {
            try {
                const actions: NextAction[] = buildNextActions(input.source, input.facts || {});
                if (actions.length === 0) return;
                await recordMutation({
                    matterId: input.matterId,
                    source: input.source,
                    artifactType: input.artifactType,
                    artifactId: input.artifactId,
                    actions,
                    sessionToken: (bearerToken ?? undefined) || undefined,
                    userEmail: currentUser?.email,
                });
            } catch (e) {
                // Never break the feature that produced the result.
                console.warn('[aloa] feature result not recorded:', e);
            }
        },
        [recordMutation, bearerToken, currentUser?.email],
    );

    return { record };
}

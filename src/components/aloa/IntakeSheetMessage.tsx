/**
 * IntakeSheetMessage — PHASE 2: renders the intake card from a saved message row.
 *
 * Wrapping the card here (rather than inline in AloaChat) keeps that file's line
 * budget for wiring only, and gives the card a place to own its own persistence:
 * the lawyer's edits are patched onto the SAME message row (`toolAction`), the
 * way the packet card persists its `bundleId`, so a reload keeps them.
 *
 * `activeConversationId` can legitimately be null mid-create (the thread is
 * created on first send), so persistence degrades silently instead of throwing
 * — the card still works, it just cannot save edits until the row exists.
 */
import React from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { IntakeSheetCard } from './IntakeSheetCard';
import type { IntakeSheet } from '../../legal/intake/intakeSheet';

/** The fixed, user-visible follow-up that triggers analysis + packet planning. */
export const ANALYSE_AND_PLAN_PROMPT =
    'Analyse this matter and plan the documents the firm should prepare, in the order they should be produced.';

export interface IntakeSheetMessageProps {
    action: { intakeSheet: IntakeSheet; ungrounded?: string[]; narrative?: string };
    conversationId: string | null;
    messageId: string;
    onAnalyseAndPlan: (prompt: string, matterId: string) => void;
    onOpenMatter: (matterId: string) => void;
    onDismiss?: () => void;
}

export const IntakeSheetMessage: React.FC<IntakeSheetMessageProps> = ({
    action,
    conversationId,
    messageId,
    onAnalyseAndPlan,
    onOpenMatter,
    onDismiss,
}) => {
    const { currentUser, bearerToken } = useAuth();
    const updateMessageMutation = useMutation(api.myFunctions.updateAloaMessage);

    const persist = (sheet: IntakeSheet, _editedPaths: string[]) => {
        if (!conversationId) return;
        void updateMessageMutation({
            conversationId,
            messageId,
            // The whole toolAction is patched (the same whitelist path the packet
            // card uses for bundleId) so the edits survive a reload.
            patch: { toolAction: { ...action, intakeSheet: sheet } },
            sessionToken: (bearerToken ?? undefined) || undefined,
        }).catch(() => { /* persistence is best-effort; the card still works */ });
    };

    return (
        <IntakeSheetCard
            initialSheet={action.intakeSheet}
            ungrounded={action.ungrounded || []}
            narrative={action.narrative || ''}
            conversationId={conversationId}
            onPersistEdits={persist}
            onDismiss={onDismiss}
            onAnalyseAndPlan={(matterId) => onAnalyseAndPlan(ANALYSE_AND_PLAN_PROMPT, matterId)}
            onOpenMatter={onOpenMatter}
        />
    );
};

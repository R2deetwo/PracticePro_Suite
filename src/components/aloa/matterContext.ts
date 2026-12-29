/**
 * matterContext — PHASE 1: the ONE builder for a matter `AriaChatContext`.
 *
 * Before this module the same intent was built in three places with three
 * different shapes (the Phase 0 D4 audit):
 *   • MatterDetailView.tsx — the only real matter payload (six fields);
 *   • Court Mode → Ask — an EMPTY payload (`{}`), so the model knew the
 *     matter's name and nothing else;
 *   • DraftProEditor.tsx — a placeholder-help payload that wrongly declared
 *     `entityType: 'matter'`.
 *
 * Phase 1 extracts the MatterDetailView shape verbatim, so every surface that
 * grounds a thread in a matter sends the SAME six fields. The shape is pinned
 * field-for-field by a golden test: this builder may not drift without the
 * test saying so.
 *
 * Deterministic by construction — it reads the matter row the caller already
 * holds. No model call decides what a matter contributes.
 */

import type { AriaChatContext, Matter } from '../../types';

/**
 * Reserved for later grounding rounds (retrieval scope, visible-team facts).
 * Today the builder is a pure matter-row mapping and ignores it — the golden
 * test pins exactly that.
 */
export type MatterContextState = Record<string, unknown>;

/**
 * Build the chat context for a matter thread.
 *
 * Field-for-field identical to the builder MatterDetailView used before this
 * phase: entityType/entityId/entityName plus a six-field payload. Callers
 * pass a matter they have ALREADY resolved against the caller's visible set —
 * an unavailable matter must never reach this function (the caller shows the
 * muted "Matter unavailable to you" chip instead).
 */
export function buildMatterChatContext(matter: Matter, _state?: MatterContextState): AriaChatContext {
    return {
        entityType: 'matter',
        entityId: matter.id,
        entityName: matter.title,
        payload: {
            title: matter.title,
            type: matter.type,
            stage: matter.stage,
            status: matter.status,
            court: matter.court,
            clientId: matter.clientId,
        },
    };
}

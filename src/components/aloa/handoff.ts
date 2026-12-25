/**
 * AloaHandoff — the ONE typed context contract between Ask · Vox · Court
 * (and DraftPro).
 *
 * Before this module every cross-mode transition was ad hoc:
 *   • Ask → Vox / Court carried nothing (a plain mode switch);
 *   • Court → Vox was an untyped `string` appended with ALDIA prompt text,
 *     bound to `panelInitialMatterId` instead of the matter actually open;
 *   • Vox → Ask and Court → Ask did not exist (only the segmented toggle).
 *
 * The contract carries only validated identifiers and a BOUNDED text seed —
 * never arbitrary objects. Matter/record access is still enforced server-side
 * by the firm-scoped queries and the bearer session: a handoff cannot expose
 * another firm's data, and no source record is duplicated to make it work.
 */

export type AloaHandoffMode = 'ask' | 'vox' | 'court' | 'draftpro';

export interface AloaHandoff {
    id: string;
    sourceMode: AloaHandoffMode;
    destinationMode: AloaHandoffMode;
    matterId?: string;
    matterTitle?: string;
    documentId?: string;
    captureId?: string;
    sessionId?: string;
    /** The bounded relevant text/reference — a transcript seed, a matter
     *  summary, a draft excerpt. Trimmed to MAX_HANDOFF_TEXT_CHARS. */
    text?: string;
    /** True when the destination must confirm before creating anything. */
    requiresConfirmation?: boolean;
    /** Where the user returns when they finish in the destination mode. */
    returnTo?: AloaHandoffMode;
    createdAt: number;
}

/** Keep a handoff payload small and safe — never a whole transcript dump. */
export const MAX_HANDOFF_TEXT_CHARS = 2000;

const sanitizeText = (text?: string | null): string | undefined => {
    if (!text) return undefined;
    const trimmed = text.trim();
    if (!trimmed) return undefined;
    return trimmed.slice(0, MAX_HANDOFF_TEXT_CHARS);
};

let handoffSeq = 0;
const nextHandoffId = () =>
    `handoff-${Date.now().toString(36)}-${(handoffSeq++).toString(36)}`;

export const buildAloaHandoff = (
    partial: Omit<AloaHandoff, 'id' | 'createdAt' | 'text'> & { text?: string | null },
): AloaHandoff => ({
    id: nextHandoffId(),
    createdAt: Date.now(),
    sourceMode: partial.sourceMode,
    destinationMode: partial.destinationMode,
    matterId: partial.matterId || undefined,
    matterTitle: sanitizeText(partial.matterTitle),
    documentId: partial.documentId || undefined,
    captureId: partial.captureId || undefined,
    sessionId: partial.sessionId || undefined,
    text: sanitizeText(partial.text),
    requiresConfirmation: partial.requiresConfirmation ?? false,
    returnTo: partial.returnTo,
});

/** Reject malformed handoffs at the boundary — a handoff must name both
 *  modes and carry at least one anchor (matter/document/capture/session/text). */
export const isUsableHandoff = (handoff: AloaHandoff | null | undefined): handoff is AloaHandoff => {
    if (!handoff) return false;
    const modes: AloaHandoffMode[] = ['ask', 'vox', 'court', 'draftpro'];
    if (!modes.includes(handoff.sourceMode) || !modes.includes(handoff.destinationMode)) return false;
    return Boolean(
        handoff.matterId ||
        handoff.documentId ||
        handoff.captureId ||
        handoff.sessionId ||
        (handoff.text && handoff.text.trim().length > 0)
    );
};

/** The label shown on the handoff card so the user knows where they came
 *  from and what will happen next. */
export const describeHandoff = (handoff: AloaHandoff): string => {
    const source = handoff.sourceMode === 'court' ? 'Court Mode' : handoff.sourceMode === 'vox' ? 'Vox' : handoff.sourceMode === 'ask' ? 'Ask' : 'DraftPro';
    const destination = handoff.destinationMode === 'ask' ? 'Ask' : handoff.destinationMode === 'vox' ? 'Vox' : handoff.destinationMode === 'court' ? 'Court Mode' : 'DraftPro';
    const matter = handoff.matterTitle ? ` · ${handoff.matterTitle}` : '';
    return `${source} → ${destination}${matter}`;
};

/**
 * matterFactsContext — PHASE C: render the Matter Facts Ledger for a draft.
 *
 * The pipeline used to receive a matter's title, type, court and suit number —
 * and nothing else. The Matter Facts Ledger existed but never reached the
 * drafting engine, so a document was drafted from whatever the conversation
 * happened to contain.
 *
 * The rendering rule is the ledger's own verification model, made visible:
 *   • VERIFIED facts may be used as established, within the limits of their evidence;
 *   • UNREVIEWED / EXTRACTED / REQUIRES_CONFIRMATION stay visibly unconfirmed —
 *     an AI-extracted statement is never promoted to a verified fact by being
 *     placed in a prompt;
 *   • DISPUTED facts are never presented as established;
 *   • CORRECTED and SUPERSEDED facts are excluded entirely, so they can never
 *     silently replace their approved successors;
 *   • a fact's source reference is kept where it materially supports a legal
 *     assertion.
 *
 * Pure: no React, no Convex. The caller (a firm-scoped server query) supplies
 * only the records it is authorised to read.
 */

export interface MatterFactLike {
    statement?: string | null;
    status?: string | null;
    category?: string | null;
    evidentialStatus?: string | null;
    sourceRef?: string | null;
    entityName?: string | null;
    entityRole?: string | null;
    eventDateISO?: string | null;
    disputed?: boolean | null;
    supersededByFactId?: string | null;
    correctionReason?: string | null;
}

/** The statuses that must NEVER appear as current fact. */
const EXCLUDED_STATUSES = new Set(['CORRECTED', 'SUPERSEDED', 'REJECTED']);

/** Cap the block so a long ledger cannot crowd out the instruction. */
export const MAX_FACTS_IN_CONTEXT = 24;

const STATUS_LABEL: Record<string, string> = {
    VERIFIED: 'VERIFIED',
    UNREVIEWED: 'UNREVIEWED',
    EXTRACTED: 'EXTRACTED',
    REQUIRES_CONFIRMATION: 'REQUIRES CONFIRMATION',
    DISPUTED: 'DISPUTED',
};

/**
 * Render the ledger into a reference-data block the drafting prompt can carry.
 * Records are sorted so the most trustworthy come first, and every line carries
 * its status so the model can neither lose nor upgrade it.
 */
export function renderMatterFactsContext(facts: readonly MatterFactLike[]): string | null {
    const usable = (facts || []).filter((f) => f && !EXCLUDED_STATUSES.has(String(f.status || '').toUpperCase()));
    if (usable.length === 0) return null;

    const rank = (f: MatterFactLike): number => {
        const s = String(f.status || '').toUpperCase();
        if (s === 'VERIFIED') return 0;
        if (s === 'DISPUTED') return 1; // disputed facts come early so they are seen, but labelled
        return 2;
    };
    const ordered = [...usable].sort((a, b) => rank(a) - rank(b)).slice(0, MAX_FACTS_IN_CONTEXT);

    const lines = ordered.map((f) => {
        const status = STATUS_LABEL[String(f.status || '').toUpperCase()] || String(f.status || 'UNREVIEWED');
        const category = f.category ? `[${String(f.category)}] ` : '';
        const entity = f.entityName ? `${f.entityName}${f.entityRole ? ` (${f.entityRole})` : ''}: ` : '';
        const date = f.eventDateISO ? ` (date: ${f.eventDateISO})` : '';
        const source = f.sourceRef ? ` — source: ${String(f.sourceRef).slice(0, 120)}` : '';
        return `- ${category}${entity}${String(f.statement || '').trim().slice(0, 400)}${date} — ${status}${source}`;
    });

    return [
        'MATTER FACTS LEDGER (the firm\'s own record; each fact carries its verification status):',
        ...lines,
        'Rules: use VERIFIED facts as established within the limits of their evidence. Treat UNREVIEWED, EXTRACTED and REQUIRES CONFIRMATION facts as unconfirmed — never state them as established. Never present a DISPUTED fact as established. Corrected and superseded facts are excluded above and must not be reintroduced.',
    ].join('\n');
}

/** The count of usable facts, for telemetry. */
export function countUsableFacts(facts: readonly MatterFactLike[]): number {
    return (facts || []).filter((f) => f && !EXCLUDED_STATUSES.has(String(f.status || '').toUpperCase())).length;
}

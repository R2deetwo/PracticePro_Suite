/**
 * actionValidation — the phantom-action guard (owner directive §4).
 *
 * ── WHY THIS EXISTS ───────────────────────────────────────────────────────
 * The triggering defect: a FAILED web search rendered a generic
 * `System Action Available → Open Item` card even though nothing had been
 * created. The card was built straight from raw model tool args with no
 * validation that a real, persisted entity — or even a meaningful result —
 * stood behind it, and ActionCard carried a literal `"Open Item"` generic
 * fallback label for anything unmapped.
 *
 * THE CONTRACT (owner §4.1–4.2):
 *   • A system action must represent a REAL, COMPLETED, PERSISTED operation.
 *     Never render one merely because an agent intended / started / proposed
 *     something, or because an operation failed.
 *   • NEVER render `Open Item` / `Open Document` / `Open Draft` as generic
 *     fallbacks. Where a real document exists, show its real name; where no
 *     persisted entity exists, render NO action card.
 *   • A manifest entry is not a persisted document; a generated draft is not
 *     an approved document; a failed operation never produces a successful
 *     navigation action.
 *
 * Pure and synchronous — every check is unit-testable without Convex, the
 * DOM or a model. AloaChat gates the ActionCard render through
 * `validateSystemAction`; per-document pending/failed states continue to be
 * rendered by DocumentPacketCard's own status rows (honest statuses, not
 * actions).
 */

// ─── Banned generic labels (owner §4.2 — hard ban) ──────────────────────────

/** Labels that must never appear as an action button. BANNED GENERIC FORMS. */
export const BANNED_GENERIC_LABELS: readonly string[] = [
    'open item',
    'open document',
    'open draft',
];

const isBannedLabel = (label: string): boolean => {
    const l = label.trim().toLowerCase();
    if (!l) return false;
    // Bare generic forms are banned. "Open Draft: Pre-Action Demand Letter"
    // names its real object and is the owner-approved shape — the ban is the
    // nameless fallback, not a named draft. "Open Item" (with or without a
    // suffix) is ALWAYS the generic form — nothing legitimately names an
    // item that way.
    if (l === 'open item' || l.startsWith('open item:') || l.startsWith('open item —')) return true;
    return BANNED_GENERIC_LABELS.includes(l);
};

/** A concrete label names its object ("Open Draft: Pre-Action Demand Letter"). */
export const hasConcreteLabel = (label: string | undefined | null): boolean =>
    !!label && label.trim().length > 0 && !isBannedLabel(label);

// ─── The shared label derivation (ONE mapping, two consumers) ───────────────

/**
 * Derive the action button label from the action name. Used by BOTH the
 * ActionCard renderer and the phantom-action gate so the two can never
 * disagree about concreteness. Returns '' when the action family is
 * unmapped — an unmapped action with no explicit label renders NOTHING.
 */
export function deriveActionLabel(actionName: string | undefined | null): string {
    const lowerName = String(actionName || '').toLowerCase();
    if (lowerName.includes('matter')) return 'Open Matter Form';
    if (lowerName.includes('contact')) return 'Open Contact Form';
    if (lowerName.includes('task')) return 'Open Task Form';
    if (lowerName.includes('event')) return 'Open Event Form';
    if (lowerName.includes('drafting') || lowerName === 'draft') return 'Open Editor';
    if (lowerName.includes('workflow')) return 'Review Workflow';
    if (lowerName.includes('ingestion')) return 'Start Ingestion';
    if (lowerName === 'note') return 'Open Note';
    if (lowerName.includes('web_search') || lowerName.includes('web search')) return 'View Web Results';
    if (lowerName.includes('analysis')) return 'View Analysis';
    return '';
}

// ─── Known action types ─────────────────────────────────────────────────────

/**
 * The action types the chat may render as ActionCards. Anything outside this
 * set is not a recognised system action and must never render one.
 */
export const KNOWN_ACTION_TYPES: readonly string[] = [
    'draft',                 // persisted draft session exists (start_drafting)
    'web_search',            // COMPLETED search with results
    'analysis',              // completed document analysis
    'note',                  // opened note with a real id
    'modal',                 // a form opens (real destination; no entity claimed)
    'jurisdictionAnalysis',
    'confirmQuickAction',
];

// ─── Validation ─────────────────────────────────────────────────────────────

export interface SystemActionInput {
    /** Discriminator on msg.toolAction.type. */
    type?: string;
    /** The resolved card name (modalType || type). */
    actionName?: string;
    /** Explicit button label when the producer supplies one. */
    label?: string;
    /**
     * The operation's execution status. 'pending' | 'failed' → NEVER a
     * completed action card (the status is shown instead, upstream).
     */
    status?: 'completed' | 'pending' | 'failed' | string;
    /** For web_search: the number of results actually retrieved. */
    resultCount?: number;
    /** For entity-bearing actions: the persisted entity facts. */
    entity?: {
        id?: string;
        type?: string;
        title?: string;
        /** Existence confirmed by the producer (persisted + resolvable). */
        exists?: boolean;
    };
    /** For payload-bearing actions (document_packet / analysis): payload present + usable. */
    payloadCount?: number;
    /** Workspace/tenant ownership of the entity, when known. */
    ownership?: { entityFirmId?: string; callerFirmId?: string };
}

export type SystemActionVerdict =
    | { valid: true }
    | { valid: false; reason: string };

const INVALID = (reason: string): SystemActionVerdict => ({ valid: false, reason });

/**
 * Validate one system action BEFORE any card renders. Every rejected action
 * renders NOTHING — no phantom card, no generic fallback button. The
 * completion status (pending / failed) is surfaced by the status UI, never
 * as a navigation action.
 */
export function validateSystemAction(input: SystemActionInput): SystemActionVerdict {
    // 1. A valid action type.
    if (!input.type || !KNOWN_ACTION_TYPES.includes(input.type)) {
        return INVALID(`unknown action type "${input.type ?? ''}"`);
    }

    // 2. Execution status permitting the action.
    if (input.status && input.status !== 'completed') {
        return INVALID(`operation is ${input.status} — a ${input.status} operation never renders a completed action`);
    }

    // 3. The web_search card exists only for a COMPLETED search with results.
    //    Zero results is a successful-but-empty retrieval, NOT an action.
    if (input.type === 'web_search') {
        const n = input.resultCount ?? 0;
        if (n <= 0) return INVALID('web search produced no results — no action card');
    }

    // 4. Payload-bearing actions must carry a usable payload.
    if (input.type === 'analysis' || input.type === 'confirmQuickAction' || input.type === 'jurisdictionAnalysis') {
        if ((input.payloadCount ?? 0) <= 0) return INVALID('action payload is empty — no action card');
    }

    // 5. Draft actions require the persisted draft session reference
    //    (start_drafting saves the session BEFORE the card is built).
    if (input.type === 'draft') {
        const cfg = input.entity;
        if (!cfg?.id && !cfg?.exists) return INVALID('draft action without a persisted draft key');
        if (cfg.exists === false) return INVALID('draft session no longer exists — stale action suppressed');
    }

    // 6. Entity-bearing actions: a valid persisted entity id + resolvable
    //    destination + ownership. A missing entity id is an instant reject.
    if (input.entity && input.type !== 'draft' && input.type !== 'modal') {
        const e = input.entity;
        if (!e.id) return INVALID('entity action without a persisted entity id');
        if (e.exists === false) return INVALID('entity no longer exists — stale action suppressed');
        if (e.title !== undefined && !String(e.title).trim()) return INVALID('entity action with an empty title');
        // 7. Workspace ownership — cross-tenant entities are access-denied.
        if (input.ownership?.entityFirmId && input.ownership?.callerFirmId
            && String(input.ownership.entityFirmId) !== String(input.ownership.callerFirmId)) {
            return INVALID('cross-workspace entity — access denied');
        }
    }

    // 8. The button label must be concrete. The generic fallbacks are BANNED:
    //    no concrete label → no action card (never "Open Item"). The label is
    //    either the producer's explicit one or the SHARED derivation — the
    //    same mapping ActionCard renders.
    const effectiveLabel = input.label
        || (input.entity?.title ? `Open ${input.entity.title}` : '')
        || deriveActionLabel(input.actionName || input.type);
    if (!hasConcreteLabel(effectiveLabel) && input.type !== 'modal') {
        return INVALID('no concrete action label — generic fallbacks are banned, rendering nothing');
    }

    return { valid: true };
}

// ─── Grounded titles ────────────────────────────────────────────────────────

/**
 * A display title for an action that MUST NOT invent information (owner
 * §4.3 last case): when a real persisted document exists but its optional
 * metadata is missing, ground the title in what IS known.
 */
export function groundedActionTitle(opts: { title?: string; entityType?: string; fallbackKind?: string }): string {
    const t = String(opts.title || '').trim();
    if (t) return t;
    const kind = String(opts.fallbackKind || opts.entityType || 'document').trim();
    // Grounded, non-generic, non-inventive: "Saved document" / "Saved note".
    return `Saved ${kind}`;
}

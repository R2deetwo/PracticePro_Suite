/**
 * Pre-finalisation review (DraftPro rebuild, Phase 5 §12.4).
 *
 * Before a document is exported, printed or marked final, DraftPro runs a
 * deterministic review and shows what still needs a decision:
 *   - placeholders: unresolved · requires-confirmation (auto-fill is
 *     available from the matter/firm records but a lawyer must confirm it) ·
 *     optional · resolved (filled during this session)
 *   - tracked changes still pending
 *   - comment threads still open
 * Nothing is ever silently replaced with invented information: an
 * unresolved placeholder is reported, never filled with a guess.
 */
import { openThreadCount, type CommentThread } from './comments/commentStore';

export type PlaceholderState = 'unresolved' | 'requires-confirmation' | 'optional';

export interface PlaceholderFinding {
    label: string;
    category: string;
    state: PlaceholderState;
    /** Auto-filled value the system can propose (requires-confirmation only). */
    suggestion?: string;
    /** 1-based ordinal of the placeholder in reading order, for navigation. */
    index: number;
}

export interface ReviewInput {
    html: string;
    /** Auto-fill resolver from the placeholder registry (matter/property/firm data). */
    resolveAutoFill?: (label: string) => string | null;
    /** Placeholders filled during the current editing session. */
    filledThisSession?: number;
    threads?: CommentThread[];
    trackedChanges?: { insertions: number; deletions: number };
    /** User preference: allow saving/exporting with unfilled placeholders. */
    allowUnfilledPlaceholders?: boolean;
}

export interface ReviewResult {
    status: 'ready' | 'attention' | 'blocked';
    placeholders: {
        unresolved: PlaceholderFinding[];
        requiresConfirmation: PlaceholderFinding[];
        optional: PlaceholderFinding[];
        resolved: number;
    };
    tracked: { insertions: number; deletions: number };
    openComments: number;
    blockers: string[];
    warnings: string[];
}

/** Labels that are legitimately optional in Nigerian practice documents. */
export const OPTIONAL_PLACEHOLDER_LABELS = new Set([
    'GUARANTOR NAME',
    'EXHIBIT REFERENCE',
    'OATH COMMISSIONER',
    'JUDGE NAME',
    'COURT ADDRESS',
    'REGISTERED OFFICE ADDRESS',
    'WITNESS NAME',
]);

export function classifyPlaceholder(label: string, resolveAutoFill?: (label: string) => string | null): { state: PlaceholderState; suggestion?: string } {
    const normalized = label.replace(/^\[|\]$/g, '').trim();
    const upper = normalized.toUpperCase();
    if (upper.includes('OPTIONAL') || OPTIONAL_PLACEHOLDER_LABELS.has(upper)) return { state: 'optional' };
    if (resolveAutoFill) {
        const suggestion = resolveAutoFill(normalized);
        if (suggestion && suggestion.trim()) return { state: 'requires-confirmation', suggestion };
    }
    return { state: 'unresolved' };
}

/** Scan HTML for DraftPro placeholder atoms. */
export function findPlaceholdersInHtml(html: string): { label: string; category: string }[] {
    const container = document.createElement('div');
    container.innerHTML = html || '';
    const out: { label: string; category: string }[] = [];
    container.querySelectorAll('span[data-type="legal-placeholder"]').forEach((el) => {
        out.push({
            label: el.getAttribute('data-label') || el.getAttribute('label') || 'PLACEHOLDER',
            category: el.getAttribute('data-category') || 'freetext',
        });
    });
    return out;
}

export function reviewDocument(input: ReviewInput): ReviewResult {
    const placeholders = findPlaceholdersInHtml(input.html);
    const result: ReviewResult = {
        status: 'ready',
        placeholders: { unresolved: [], requiresConfirmation: [], optional: [], resolved: input.filledThisSession ?? 0 },
        tracked: input.trackedChanges ?? { insertions: 0, deletions: 0 },
        openComments: input.threads ? openThreadCount(input.threads) : 0,
        blockers: [],
        warnings: [],
    };
    placeholders.forEach((p, i) => {
        const { state, suggestion } = classifyPlaceholder(p.label, input.resolveAutoFill);
        const finding: PlaceholderFinding = { label: p.label, category: p.category, state, index: i + 1 };
        if (suggestion) finding.suggestion = suggestion;
        if (state === 'unresolved') result.placeholders.unresolved.push(finding);
        else if (state === 'requires-confirmation') result.placeholders.requiresConfirmation.push(finding);
        else result.placeholders.optional.push(finding);
    });

    const mustFill = result.placeholders.unresolved.length + result.placeholders.requiresConfirmation.length;
    if (mustFill > 0) {
        const msg = `${mustFill} placeholder${mustFill === 1 ? '' : 's'} still need${mustFill === 1 ? 's' : ''} a value`;
        if (input.allowUnfilledPlaceholders) result.warnings.push(`${msg} (you allowed unfilled placeholders).`);
        else result.blockers.push(`${msg}.`);
    }
    if (result.placeholders.optional.length > 0) {
        result.warnings.push(`${result.placeholders.optional.length} optional field${result.placeholders.optional.length === 1 ? '' : 's'} left blank.`);
    }
    const pending = result.tracked.insertions + result.tracked.deletions;
    if (pending > 0) {
        result.warnings.push(`${pending} tracked change${pending === 1 ? '' : 's'} pending — accept or reject before finalising.`);
    }
    if (result.openComments > 0) {
        result.warnings.push(`${result.openComments} open comment${result.openComments === 1 ? '' : 's'}.`);
    }
    if (result.blockers.length > 0) result.status = 'blocked';
    else if (result.warnings.length > 0) result.status = 'attention';
    return result;
}

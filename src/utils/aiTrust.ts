/**
 * aiTrust — trust signals for ALOA / ARIA (and every AI output surface).
 *
 * WHY THIS EXISTS: ALOA/ARIA answers arrived as polished prose with zero
 * signaling about reliability. A hedged guess, a statute hallucination and
 * a well-sourced answer all rendered identically, and nothing was recorded
 * anywhere — so there was no audit trail of what the AI told users, and no
 * visual cue that the output requires professional review.
 *
 * Item 3 delivers five signals, all derived from the response text itself
 * (deterministic + unit-tested — no extra API calls, no latency):
 *
 *   1. "Review Required" — a non-dismissible red header on every AI output
 *      (rendered by the UI; the copy lives here).
 *   2. Confidence indicator — assessConfidence() scores hedging language,
 *      verification refusals, statutory specificity and citation coverage
 *      into HIGH / MODERATE / LOW with the evidence listed.
 *   3. Per-session disclaimer banner — copy constant + the sessionStorage
 *      key that scopes it to one appearance per session.
 *   4. "⚠ Unverified citation" — findUnverifiedCitationNumbers() finds
 *      inline [n] markers with no matching source entry; the UI injects a
 *      warning marker next to each one in the rendered HTML.
 *   5. Audit log — buildAiAuditPayload() normalizes the record every
 *      finalized AI output writes to the `ai_output_logs` Convex table.
 */

// V1-D (AI privacy truth): the audit preview is redacted with the same
// value-class strip the chat payload uses (see aiUtils.stripPII).
import { stripPII } from './aiUtils';

// ─── Copy constants ─────────────────────────────────────────────────────────
export const REVIEW_REQUIRED_TITLE = 'Review Required';
export const REVIEW_REQUIRED_HINT =
    'AI-generated output. Verify every fact, citation, and legal position before relying on it or filing it.';

export const AI_DISCLAIMER_TEXT =
    'AI responses can be wrong, incomplete, or outdated. Nothing here is legal advice — review every output before acting on it.';

/** sessionStorage key — the disclaimer banner shows once per browser session. */
export const AI_DISCLAIMER_SESSION_KEY = 'ai_disclaimer_acknowledged';

// ─── Confidence assessment ──────────────────────────────────────────────────
export type ConfidenceLevel = 'high' | 'moderate' | 'low';

/**
 * Execution-outcome input (owner directive §5.1 — "Confidence must not be
 * calculated independently of retrieval and generation status"). Carried by
 * the retrieval dossier (src/assistant/core/retrieval.ts) and by the tool
 * loop; the score is CAPPED from these facts — a failed retrieval can never
 * independently produce HIGH, and a pure failure/empty response can never
 * display confidence at all (the chip is suppressed upstream).
 */
export interface ConfidenceExecutionOutcome {
    corpusState?: 'results' | 'empty' | 'unavailable' | 'timeout' | 'partial' | 'skipped';
    webState?: 'results' | 'empty' | 'unavailable' | 'timeout' | 'partial' | 'skipped';
    corpusHitCount?: number;
    webResultCount?: number;
    /** Tool invocations that returned an error this turn. */
    toolErrors?: number;
    /** Citation numbers that resolved to a parsed source entry. */
    verifiedCount?: number;
    /** The turn is a pure error card — confidence must be suppressed. */
    isErrorCard?: boolean;
    /** The model returned an empty response. */
    emptyResponse?: boolean;
}

export interface ConfidenceAssessment {
    level: ConfidenceLevel;
    /** 0..100 — deterministic heuristic score, NOT a probability. */
    score: number;
    /** Human-readable evidence lines (shown in the chip tooltip). */
    indicators: string[];
    /** What grounded this score: 'heuristic' (text only) or
     *  'execution-gated' (text + real retrieval/tool outcomes). */
    basis?: 'heuristic' | 'execution-gated';
}

/** Hedging phrases — each hit lowers the score. */
const HEDGING_PATTERNS: Array<[RegExp, string]> = [
    [/\b(i think| i believe|i'm not sure|it seems|it appears|perhaps|possibly|potentially)\b/gi, 'hedging language'],
    [/\b(may|might|could)\s+(be|mean|apply|suggest)\b/gi, 'tentative phrasing'],
    [/\b(generally|typically|usually|in most cases|as far as i know)\b/gi, 'qualifier language'],
    [/\b(approximately|roughly|around|about)\s+\d/gi, 'approximate figures'],
];

/** Self-reported uncertainty — strong signal the output is NOT verified. */
const UNCERTAINTY_PATTERNS: Array<[RegExp, string]> = [
    [/\b(i cannot verify|cannot verify|unable to verify|could not verify|i don't (?:have|know)|not able to confirm)\b/gi, 'states it cannot verify'],
    [/\b(as an ai|i am an ai|language model)\b/gi, 'AI self-reference'],
    [/\b(i was unable to (?:find|locate|access)|no (?:record|source|document) (?:was )?found)\b/gi, 'source not found'],
    [/\b(unverified|unconfirmed|not (?:yet )?confirmed|unclear whether)\b/gi, 'explicit unverified flag'],
];

/** Specificity — statutory anchors raise confidence. */
const SPECIFICITY_PATTERNS: Array<[RegExp, string]> = [
    [/\b(?:section|s\.?)\s?\d+[a-z]?\b/gi, 'statutory section reference'],
    [/\b(?:cap\.|ch\.|chapter|vol\.)\s?\d+/gi, 'volume/chapter reference'],
    [/\b(?:laws? of (?:the federation|nigeria)|LFN|constitution)\b/gi, 'named statute'],
    [/\b(?:act|decree|regulation|rules)\s+(?:of|no\.?)?\s*\d{2,4}\b/gi, 'named enactment'],
    [/\b(?:19|20)\d{2}\b/g, 'specific year'],
    [/\b(?:supra|infra|ibid|at\s+\d+)\b/gi, 'pin-point reference'],
];

export interface AssessConfidenceArgs {
    /** Inline citation markers found in the text (e.g. from [1], [2]). */
    citationMarkers?: number[];
    /** Citation numbers that actually resolve to a parsed source entry. */
    verifiedCitationNumbers?: number[];
    /** Whether the response carried a "## Sources" block. */
    hasSourcesBlock?: boolean;
    /** Real execution outcomes (retrieval dossier + tool errors) — §5.1. */
    outcome?: ConfidenceExecutionOutcome;
}

/**
 * Execution-outcome gating (owner directive §5.1). The text heuristic never
 * sees these facts, so they are applied as HARD CAPS after the text score:
 *
 *   HIGH   requires the answer to stand on retrieved/verified material —
 *          corpus results or resolved citations. Never on a failed search.
 *   MEDIUM ceiling when the answer is substantially supported but aspects
 *          need confirmation (empty web with no corpus hits, tool errors).
 *   LOW    when retrieval largely failed and the answer leans on general
 *          reasoning with no sources.
 *   SUPPRESSED entirely for pure error/empty responses (the caller checks
 *          isErrorCard/emptyResponse FIRST — a failure message never shows a
 *          confidence chip; it also returns level 'low' here so a misrouted
 *          call can never render HIGH).
 *
 * An unavailable external source is NOT proof the law is unavailable — web
 * failure alone never caps the score when the corpus answered the question.
 */
export function applyConfidenceOutcomeCaps(
    score: number,
    indicators: string[],
    outcome?: ConfidenceExecutionOutcome,
): { score: number; indicators: string[] } {
    const out = { score, indicators };
    if (!outcome) return out;

    // Pure failure / empty response: confidence is MEANINGLESS — floor it so
    // even a misrouted call can never render HIGH (display is suppressed).
    if (outcome.isErrorCard || outcome.emptyResponse) {
        out.score = Math.min(out.score, 20);
        out.indicators.push('execution failed — confidence suppressed');
        return out;
    }

    const corpusOk = outcome.corpusState === 'results' && (outcome.corpusHitCount ?? 0) > 0;
    const webOk = outcome.webState === 'results' && (outcome.webResultCount ?? 0) > 0;
    const toolErrors = Math.max(0, outcome.toolErrors ?? 0);

    if (toolErrors > 0) {
        out.indicators.push(`${toolErrors} tool execution${toolErrors > 1 ? 's' : ''} failed`);
    }

    // HIGH gate: substantive material must exist. No corpus results and no
    // resolved sources → the answer leans on general reasoning → cap LOW.
    if (!corpusOk && !webOk && (outcome.verifiedCount ?? 0) === 0) {
        out.score = Math.min(out.score, 39);
        out.indicators.push('no retrieved authority backs this answer — unverified propositions must be qualified');
    }

    // Tool errors with no successful retrieval channel → cap MODERATE.
    if (toolErrors > 0 && !corpusOk && !webOk) {
        out.score = Math.min(out.score, 69);
    }

    // Failed retrieval cannot independently produce HIGH — when BOTH channels
    // failed/were empty, the answer is qualified reasoning at best.
    const corpusFailed = outcome.corpusState === 'unavailable' || outcome.corpusState === 'timeout' || outcome.corpusState === 'empty';
    const webFailed = outcome.webState === 'unavailable' || outcome.webState === 'timeout' || outcome.webState === 'empty';
    if (corpusFailed && webFailed) {
        out.score = Math.min(out.score, 55);
        out.indicators.push('both retrieval channels returned nothing usable — answer relies on qualified base reasoning');
    }

    // Web failure alone NEVER caps: the corpus may have answered the question.
    return out;
}

/**
 * Deterministic confidence heuristic. Score starts at 60 and moves:
 *   − hedging/uncertainty signals lower it; specificity anchors and
 *   citation coverage raise it. Execution outcomes (args.outcome) are then
 *   applied as hard caps. Level: ≥70 HIGH, ≥40 MODERATE, else LOW.
 */
export function assessConfidence(text: string, args: AssessConfidenceArgs = {}): ConfidenceAssessment {
    const indicators: string[] = [];
    let score = 60;

    for (const [pattern, label] of UNCERTAINTY_PATTERNS) {
        const hits = (text.match(pattern) || []).length;
        if (hits > 0) {
            score -= Math.min(24, hits * 12);
            indicators.push(`${label} (×${hits})`);
        }
    }
    for (const [pattern, label] of HEDGING_PATTERNS) {
        const hits = (text.match(pattern) || []).length;
        if (hits > 0) {
            score -= Math.min(12, hits * 3);
            indicators.push(`${label} (×${hits})`);
        }
    }
    let specificHits = 0;
    for (const [pattern, label] of SPECIFICITY_PATTERNS) {
        const hits = (text.match(pattern) || []).length;
        if (hits > 0) {
            specificHits += hits;
            if (!indicators.includes(`${label} (×${hits})`)) indicators.push(`${label} (×${hits})`);
        }
    }
    if (specificHits >= 2) score += Math.min(18, specificHits * 5);
    else if (specificHits === 1) score += 4;

    const markers = args.citationMarkers?.length ?? 0;
    const verified = args.verifiedCitationNumbers?.length ?? 0;
    if (markers > 0) {
        const coverage = verified / markers;
        if (coverage >= 0.999) {
            score += 12;
            indicators.push(`all ${markers} citation markers resolve to sources`);
        } else if (coverage > 0) {
            score += Math.round(8 * coverage);
            indicators.push(`${verified}/${markers} citation markers resolve to sources`);
        } else {
            score -= 8;
            indicators.push('citation markers present but no sources given');
        }
    } else if (args.hasSourcesBlock && verified > 0) {
        score += 6;
        indicators.push(`${verified} source${verified > 1 ? 's' : ''} listed`);
    } else {
        indicators.push('no citations provided');
    }

    // Execution-outcome caps (§5.1) — applied AFTER the text score, BEFORE
    // the level cut. `verifiedCount` rides the outcome so the HIGH gate can
    // also see resolved citations.
    const capped = applyConfidenceOutcomeCaps(score, indicators, args.outcome
        ? { ...args.outcome, verifiedCount: args.verifiedCitationNumbers?.length ?? 0 }
        : undefined);
    score = capped.score;

    score = Math.max(0, Math.min(100, score));
    const level: ConfidenceLevel = score >= 70 ? 'high' : score >= 40 ? 'moderate' : 'low';
    if (indicators.length === 0) indicators.push('plain expository response, no risk markers');
    return {
        level,
        score,
        indicators,
        basis: args.outcome ? 'execution-gated' : 'heuristic',
    };
}

// ─── Unverified citations ───────────────────────────────────────────────────
/** Inline [n] citation markers used in the text, in order. */
export function findCitationMarkers(text: string): number[] {
    const out: number[] = [];
    const re = /\[(\d{1,3})\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        const n = parseInt(m[1], 10);
        if (!out.includes(n)) out.push(n);
    }
    return out;
}

/** Marker numbers with no matching parsed source — the "⚠ Unverified" set. */
export function findUnverifiedCitationNumbers(
    text: string,
    verifiedNumbers: number[],
): number[] {
    const verified = new Set(verifiedNumbers);
    return findCitationMarkers(text).filter(n => !verified.has(n));
}

/**
 * Inject a "⚠" warning marker after each unverified [n] in RENDERED HTML.
 * Only touches plain `[n]` text occurrences — never attributes, tags or
 * URLs — and HTML-escapes nothing new (the marker is a fixed safe string).
 */
const UNVERIFIED_SUP = '<sup data-unverified-citation="true" class="ai-unverified-cite" title="Unverified citation — no source was provided for this reference.">⚠</sup>';

export function markUnverifiedCitationsInHtml(html: string, unverifiedNumbers: number[]): string {
    if (!html || unverifiedNumbers.length === 0) return html;
    let out = html;
    for (const n of unverifiedNumbers) {
        // Only replace the bare bracketed number (not inside tags/attrs):
        // followed by a non-"[" boundary and NOT already wrapped by our sup.
        const marker = `[${n}]`;
        // Build a safe replacement one occurrence at a time, skipping
        // occurrences that live inside an HTML tag (<...>).
        let idx = out.indexOf(marker);
        while (idx !== -1) {
            const before = out.lastIndexOf('<', idx);
            const after = out.lastIndexOf('>', idx);
            const insideTag = before > after;
            if (!insideTag) {
                out = out.slice(0, idx) + marker + UNVERIFIED_SUP + out.slice(idx + marker.length);
                idx = out.indexOf(marker, idx + marker.length + UNVERIFIED_SUP.length);
            } else {
                idx = out.indexOf(marker, idx + marker.length);
            }
        }
    }
    return out;
}

// ─── Audit log payload ──────────────────────────────────────────────────────
export interface AiAuditInput {
    assistant: string;            // 'ARIA' | 'ALOA' | 'ALDIA' | ...
    text: string;
    model?: string;
    conversationId?: string;
    confidence?: ConfidenceAssessment;
    citationCount?: number;
    unverifiedCitationCount?: number;
    messageKind?: string;         // 'chat' | 'research' | 'draft'
}

export interface AiAuditPayload {
    assistant: string;
    model: string;
    conversationId: string;
    messageKind: string;
    confidenceLevel: string;
    confidenceScore: number;
    citationCount: number;
    unverifiedCitationCount: number;
    charCount: number;
    /** First 400 chars — enough to identify the output, never the whole PII. */
    preview: string;
}

export function buildAiAuditPayload(input: AiAuditInput): AiAuditPayload {
    const text = input.text || '';
    return {
        assistant: String(input.assistant || 'AI').slice(0, 24),
        model: String(input.model || 'unknown').slice(0, 80),
        conversationId: String(input.conversationId || '').slice(0, 80),
        messageKind: String(input.messageKind || 'chat').slice(0, 24),
        confidenceLevel: input.confidence?.level ?? 'unassessed',
        confidenceScore: Math.round(input.confidence?.score ?? -1),
        citationCount: Math.max(0, Math.min(999, Number(input.citationCount) || 0)),
        unverifiedCitationCount: Math.max(0, Math.min(999, Number(input.unverifiedCitationCount) || 0)),
        charCount: text.length,
        // V1-D (AI privacy truth): the preview is an AI-audit record — it
        // must never carry original sensitive values (a model response can
        // echo PII from tool results). Redact the same value classes the
        // chat payload redacts before the preview is stored.
        preview: stripPII(text).slice(0, 400).replace(/\s+/g, ' ').trim(),
    };
}

// ─── Trust presentation policy (2026-12-23, proportionate safeguards) ──────
// The red Review Required BANNER on every ordinary reply pushed useful
// answers below the fold and read as a stream of system warnings. The trust
// CONTRACT is unchanged — AI output still requires professional review —
// but the presentation is now proportionate to the output:
//
//   'full'    → formal legal documents, court processes, filings, legal
//               opinions AND interactive tool forms (the user is about to
//               ACT on the output): keep the prominent Review Required
//               header + confidence chip. Vega drafting and Atrium
//               operational actions both land here.
//   'compact' → ordinary conversational answers: one quiet metadata row —
//               AI attribution, "review required" wording, heuristic
//               confidence chip, served-by model. Detail stays reachable
//               via tooltips; nothing is removed, only de-escalated.
//   'none'    → error cards (the card itself explains what happened —
//               stacking a generic warning banner above it is noise) and
//               anything that isn't a model bubble.
export type TrustPresentation = 'full' | 'compact' | 'none';

export function trustPresentationFor(raw: any): TrustPresentation {
    if (!raw || String(raw.role) !== 'model') return 'none';
    // Error cards explain themselves — never stack a generic banner above.
    if (raw.isError) return 'none';
    const hasContent = typeof raw.content === 'string' && raw.content.trim().length > 0;
    if (!hasContent && !raw.interactiveForm) return 'none';
    // Interactive tool forms propose ACTIONS (create task, draft document,
    // send message) — the prominent warning stays at the point of action.
    if (raw.interactiveForm) return 'full';
    if (typeof raw.content === 'string' && isFormalLegalDocumentText(raw.content)) return 'full';
    return 'compact';
}

/**
 * Lightweight formal-document detector for trust presentation ONLY (the
 * DraftPro pipeline keeps its own richer detector in formalDocumentDetector).
 * A response is formal when it is structured as a court process / filing /
 * instrument: title-case headings like "IN THE HIGH COURT", origin motions,
 * affidavit/judgment/instrument keywords, or signature-and-witness blocks.
 */
export function isFormalLegalDocumentText(text: string): boolean {
    if (!text) return false;
    const head = text.slice(0, 1200);
    const patterns: RegExp[] = [
        /\bIN\s+THE\s+(HIGH\s+COURT|COURT\s+OF\s+APPEAL|SUPREME\s+COURT|FEDERAL\s+HIGH\s+COURT|MAGISTRATES?\s+COURT|CUSTOMARY\s+COURT|SHARIA[A-Z\s]*COURT|INDUSTRIAL\s+COURT|NATIONAL\s+INDUSTRIAL\s+COURT)\b/i,
        /\b(GENERAL|SPECIAL|ALTERNATIVE)\s+FORM\s+OF\s+(CLAIM|SUMMONS|APPLICATION|MOTION)\b/i,
        /\b(ORIGINATING\s+(SUMMONS|PROCESS|MOTION)|WRIT\s+OF\s+SUMMONS|STATEMENT\s+OF\s+(CLAIM|DEFENCE)|MOTION\s+ON\s+NOTICE|EX\s+PARTE|AFFIDAVIT\s+IN\s+SUPPORT|FURTHER\s+AFFIDAVIT)\b/i,
        /\b(DEED|LEASE|TENANCY\s+AGREEMENT|POWER\s+OF\s+ATTORNEY|ASSIGNMENT|MORTGAGE|LEGAL\s+OPINION|MEMORANDUM\s+OF\s+UNDERSTANDING|NON[-\s]?DISCLOSURE\s+AGREEMENT|SERVICE\s+CHARGE\s+NOTICE|NOTICE\s+TO\s+QUIT)\b/i,
        /\bBETWEEN\b.{0,120}\bAND\b.{0,200}\b(OF\s+THE\s+OTHER\s+PART|hereinafter)/i,
        /\bSIGNED\b.{0,60}\b(UNSIGNED|WITNESS|BEFORE\s+ME|IN\s+THE\s+PRESENCE\s+OF)\b/is,
    ];
    return patterns.some(p => p.test(head) || p.test(text.slice(-600)));
}

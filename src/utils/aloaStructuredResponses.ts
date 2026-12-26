/**
 * aloaStructuredResponses — parse/validate/hide structured model output
 * (interaction round B, 2026-12-26).
 *
 * ## The problem
 *
 * ALOA/ARIA answers reach the chat as raw Gemini text. When the model
 * answers a structured request in JSON (a fenced ```json block, a bare
 * object, or — mid-stream — HALF of one), that payload used to flow
 * straight into the markdown renderer and appear in the conversation as
 * raw JSON, arrays and internal metadata. Users must never see model
 * plumbing.
 *
 * ## The rules this module implements
 *
 * 1. A ```json fenced block is NEVER legitimate conversation prose — every
 *    `json`-tagged fence is stripped from the rendered text (complete or,
 *    during streaming, unterminated). A fence WITHOUT the `json` tag is
 *    left alone: it may be a legitimate code snippet.
 * 2. A paragraph that is ENTIRELY a JSON object or array (it parses) is
 *    internal metadata — stripped. Legal prose that merely CONTAINS braces
 *    ("the parties {A} and {B}...") is never touched: only a paragraph
 *    that parses as pure JSON goes.
 * 3. INTERACTIVE_FORM payloads are NOT stripped here: the chat pipeline
 *    consumes them separately (tryParseInteractiveForm → DynamicChatForm)
 *    and the form protocol depends on the fenced text staying in the
 *    stored message.
 * 4. Packet-shaped payloads are EXTRACTED, not discarded: a JSON object
 *    carrying a documents array (or type DOCUMENT_PACKET) is validated
 *    through normalizePacketArgs and returned so the chat can render a
 *    real Document Packet card instead of the raw payload.
 * 5. Nothing is ever stripped for being merely long, bracketed or
 *    unfamiliar — legitimate legal text survives untouched. The stripping
 *    tests pin prose-with-braces, statutes with [BRACKETED PLACEHOLDERS]
 *    and partial-draft HTML as survivors.
 *
 * Render-time use only: the stored message keeps the raw text (trust
 * tooling, copy-out and error forensics stay intact); the CHAT hides what
 * the rules above reject.
 */
import { DocumentPacket, normalizePacketArgs } from './documentPacket';

/** Largest payload we will even attempt to parse (per candidate block). */
const MAX_PARSE_LENGTH = 60_000;

const JSON_TAG = '```json';

interface FencedBlock {
    raw: string;
    body: string;
    /** The fence had the explicit `json` tag. */
    tagged: boolean;
    /** The fence never closed — a stream still in flight. */
    unterminated: boolean;
    start: number;
    end: number; // exclusive
}

/** Find ``` fences (tagged or not), tolerating an unterminated tail. */
function findFences(text: string): FencedBlock[] {
    const blocks: FencedBlock[] = [];
    const fence = /```([a-zA-Z0-9_-]*)[^\S\n]*\n?([\s\S]*?)(```|$)/g;
    let m: RegExpExecArray | null;
    while ((m = fence.exec(text)) !== null) {
        const tag = (m[1] || '').toLowerCase();
        const body = m[2] ?? '';
        const start = m.index;
        const end = m.index + m[0].length;
        blocks.push({
            raw: m[0],
            body,
            tagged: tag === 'json',
            unterminated: m[3] !== '```',
            start,
            end,
        });
        // Guard against pathological zero-length matches.
        if (m[0].length === 0) fence.lastIndex += 1;
    }
    return blocks;
}

function tryParse(candidate: string): any | undefined {
    if (!candidate || candidate.length > MAX_PARSE_LENGTH) return undefined;
    try {
        return JSON.parse(candidate);
    } catch {
        return undefined;
    }
}

/** True when the parsed value is plain structured data (object or array). */
function isPlainStructured(value: any): boolean {
    return Array.isArray(value) || (value !== null && typeof value === 'object');
}

/** True when a parsed JSON value is the interactive-form protocol. */
function isInteractiveForm(value: any): boolean {
    return !!value && typeof value === 'object' && !Array.isArray(value)
        && String((value as any).type || '').toUpperCase() === 'INTERACTIVE_FORM';
}

export interface StripResult {
    /** Text with the structured payloads removed (whitespace collapsed). */
    text: string;
    /** Human-readable kinds of what was removed (for tests/telemetry). */
    stripped: Array<'fenced-json' | 'unterminated-json' | 'bare-json'>;
}

/**
 * Strip structured model payloads from a chat message before rendering.
 * See the module header for the exact rules.
 */
export function stripStructuredPayloads(input: string): StripResult {
    const text = String(input ?? '');
    if (!text) return { text, stripped: [] };
    const stripped: StripResult['stripped'] = [];

    // Collect the spans to remove, then cut them in one pass (stable offsets).
    const spans: Array<{ start: number; end: number }> = [];

    for (const block of findFences(text)) {
        if (!block.tagged) continue; // a plain ``` fence may be legitimate code
        const parsed = tryParse(block.body.trim());
        if (parsed !== undefined && isInteractiveForm(parsed)) continue; // form protocol owns this block
        spans.push({ start: block.start, end: block.end });
        stripped.push(block.unterminated ? 'unterminated-json' : 'fenced-json');
    }

    // Bare JSON paragraphs: a paragraph that parses as pure JSON is plumbing.
    const paragraph = /(^|\n\n)(\s*\{[\s\S]*?\}|\s*\[[\s\S]*?\])(?=\n\n|$)/g;
    let m: RegExpExecArray | null;
    while ((m = paragraph.exec(text)) !== null) {
        const candidate = m[2];
        const parsed = tryParse(candidate.trim());
        if (parsed === undefined || !isPlainStructured(parsed)) continue;
        if (isInteractiveForm(parsed)) continue;
        const lead = m[1] ?? '';
        spans.push({ start: m.index + lead.length, end: m.index + m[0].length });
        stripped.push('bare-json');
        // Restart the scan after this span (the regex is non-overlapping but
        // the replacement shifts offsets — we cut AFTER collecting, so just
        // keep scanning; overlapping spans are guarded by the cut pass).
        if (paragraph.lastIndex <= m.index) paragraph.lastIndex = m.index + 1;
    }

    if (spans.length === 0) return { text, stripped: [] };

    spans.sort((a, b) => a.start - b.start);
    let out = '';
    let cursor = 0;
    for (const span of spans) {
        if (span.start < cursor) continue; // overlapping match — already removed
        out += text.slice(cursor, span.start);
        cursor = span.end;
    }
    out += text.slice(cursor);

    // Collapse the whitespace the removals left behind (max one blank line).
    const cleaned = out
        .replace(/\n{3,}/g, '\n\n')
        .replace(/^\s+\n/, '')
        .trim();
    return { text: cleaned, stripped };
}

// ─── Packet extraction ───────────────────────────────────────────────────────

export interface PacketExtraction {
    packet: DocumentPacket;
    /** The message text with the packet payload removed. */
    prose: string;
}

/** True when a parsed JSON payload is shaped like a document packet. */
function looksLikePacketPayload(value: any): boolean {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const type = String((value as any).type ?? '').toLowerCase();
    if (type === 'document_packet' || type === 'documentpacket') return true;
    const docs = (value as any).documents;
    return Array.isArray(docs)
        && docs.length > 0
        && docs.every((d: any) => d && typeof d === 'object' && typeof d.name === 'string');
}

/** Collect every parse-able JSON candidate span in the text. */
function jsonCandidateSpans(text: string): Array<{ body: string; start: number; end: number }> {
    const spans: Array<{ body: string; start: number; end: number }> = [];
    for (const block of findFences(text)) {
        if (!block.tagged) continue;
        const parsed = tryParse(block.body.trim());
        if (parsed === undefined || isInteractiveForm(parsed)) continue;
        spans.push({ body: block.body.trim(), start: block.start, end: block.end });
    }
    const paragraph = /(^|\n\n)(\s*\{[\s\S]*?\}|\s*\[[\s\S]*?\])(?=\n\n|$)/g;
    let m: RegExpExecArray | null;
    while ((m = paragraph.exec(text)) !== null) {
        const candidate = m[2].trim();
        const parsed = tryParse(candidate);
        if (parsed === undefined || !isPlainStructured(parsed) || isInteractiveForm(parsed)) continue;
        const lead = m[1] ?? '';
        spans.push({ body: candidate, start: m.index + lead.length, end: m.index + m[0].length });
        if (paragraph.lastIndex <= m.index) paragraph.lastIndex = m.index + 1;
    }
    return spans;
}

/**
 * Find the FIRST packet-shaped JSON payload in a model message and validate
 * it into a DocumentPacket. Returns null when the message carries no packet
 * payload (ordinary answers and every non-packet JSON are untouched — the
 * caller keeps rendering them as prose via stripStructuredPayloads).
 */
export function extractDocumentPacketPayload(input: string): PacketExtraction | null {
    const text = String(input ?? '');
    if (!text) return null;
    for (const span of jsonCandidateSpans(text)) {
        let parsed: any;
        try {
            parsed = JSON.parse(span.body);
        } catch {
            continue; // malformed structured payload — hidden by the stripper, never a card
        }
        if (!looksLikePacketPayload(parsed)) continue;
        // The model may write `title`/`documents[].description` — map the
        // common aliases before validation, then let normalizePacketArgs
        // decide (it returns null for unusable payloads).
        const args = {
            jobTitle: parsed.jobTitle ?? parsed.title ?? parsed.packetTitle,
            processSummary: parsed.processSummary ?? parsed.summary,
            legalRequirements: parsed.legalRequirements ?? parsed.requirements,
            documents: (parsed.documents ?? []).map((d: any) => ({
                name: d.name ?? d.title,
                purpose: d.purpose ?? d.description,
                legalBasis: d.legalBasis ?? d.basis,
                notes: d.notes,
                dependsOn: d.dependsOn ?? d.dependencies,
                requirement: d.requirement,
            })),
            citations: parsed.citations ?? parsed.sources,
            matterTitle: parsed.matterTitle ?? parsed.matter?.title ?? parsed.matter,
            matterId: parsed.matterId ?? parsed.matter?.id,
            matterCourt: parsed.matterCourt ?? parsed.matter?.court,
            matterNumber: parsed.matterNumber ?? parsed.matter?.matterNumber,
            parties: parsed.parties ?? parsed.matter?.parties,
            recommendedSequence: parsed.recommendedSequence ?? parsed.filingSequence ?? parsed.sequence,
            missingInformation: parsed.missingInformation ?? parsed.outstandingInformation,
        };
        const packet = normalizePacketArgs(args);
        if (!packet) continue;
        const prose = stripStructuredPayloads(text).text;
        return { packet, prose };
    }
    return null;
}

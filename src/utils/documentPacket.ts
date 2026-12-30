/**
 * documentPacket — the DOCUMENT PACKET system for ALOA/ARIA (Task 69).
 *
 * ## Why this module exists
 *
 * 2026-09-24 user report: the user asked ALOA to "draft the documents
 * necessary" for a process. ALOA drafted ONE document; when the user said
 * "there are others", it drafted the next one *weakly* (a bare instruction
 * with none of the process context). The user's expectation — any lawyer's
 * expectation — is that the assistant ITEMISES the full set of documents
 * the job requires (ideally research-backed), gets a confirmation, and then
 * drafts each one with the full process context. That is a "document
 * packet".
 *
 * This module holds the packet data model and the prompt builder that makes
 * every packet draft a rich, context-carrying draft — no more thin
 * "draft the next document" prompts.
 */

// The explicit `.ts` extension matters: this module is imported by tests that
// run under Node's native TypeScript loader, which does not resolve extensionless
// specifiers (the same convention convex/agentExecution.ts already uses).
import { DOCUMENT_TYPES, resolveDocumentTypeByAlias, type DocumentType } from '../legal/drafting/documentTypes.ts';

// ─── Data model ─────────────────────────────────────────────────────────────

/** Safe packet size ceiling (resource-control round, 2026-12-27). A plan
 *  larger than this is rejected by normalizePacketArgs: every extra document
 *  multiplies drafting API calls, in-memory draft objects, localStorage
 *  writes and tab-state persistence. 12 comfortably covers realistic
 *  procedural bundles while keeping a run inside one browser session. */
export const MAX_PACKET_DOCS = 12;

export interface PacketDocument {
    /** Document title, e.g. "Notice of Owner's Intention to Recover Possession". */
    name: string;
    /** What this document does in the process and why it is needed. */
    purpose: string;
    /** Statute/rule/section this document rests on (optional). */
    legalBasis?: string;
    /** Drafting notes: parties, timing, sequencing dependencies (optional). */
    notes?: string;
    /** Bundle requirement class (Procedural Bundle Intelligence, 2026-12-24).
     *  Absent for ordinary (non-bundle) packets. */
    requirement?: 'required' | 'conditional' | 'optional';
    /** The bundle document key this row carries (production-order identity). */
    docKey?: string;
    /** Documents this one DEPENDS on, by docKey or title (structured-response
     *  round 2026-12-26). Rendered as "Prepared after: …" on the card. */
    dependsOn?: string[];
    /**
     * The NORMALIZED document type from the 52-type taxonomy — the document's
     * permanent identity, distinct from `name` (its human-readable title) and
     * from `docKey` (its production-order identity).
     *
     * Written by `resolvePacketDocumentType` during normalization: an explicit
     * type the planner supplied wins (validated against DOCUMENT_TYPES); the
     * deterministic alias resolver over the document's own name is the fallback.
     * The drafting pipeline then takes the AST blueprint path for this type
     * instead of inferring it from a long packet instruction.
     */
    documentType?: DocumentType;
}

/** The matter a packet belongs to — carried from the tool args or the
 *  injected entity context, so every card shows whose matter it serves and
 *  every draft carries the same association (interaction round B). */
export interface PacketMatterRef {
    id?: string;
    title: string;
    court?: string;
    matterNumber?: string;
    parties?: Array<{ name: string; role: string }>;
}

export interface PacketSource {
    type?: string;
    text: string;
    url?: string;
    jurisdiction?: string;
}

export interface DocumentPacket {
    /** Stable id for this packet instance. */
    jobId: string;
    /** Short name of the job/process, e.g. "Recovering possession of a tenanted flat in Lagos". */
    jobTitle: string;
    /** What the process is and the key steps, in order. */
    processSummary?: string;
    /** What the law requires of the person in this situation. */
    legalRequirements?: string;
    /** The itemised documents, in the order they are needed. */
    documents: PacketDocument[];
    /** Research sources backing the plan (optional). */
    sources?: PacketSource[];
    /** The matter this packet serves (optional — absent when the model did
     *  not supply one and no matter context was injected). */
    matter?: PacketMatterRef;
    /** Information the lawyer must still supply or confirm — the packet
     *  NEVER invents these (placeholders instead). */
    outstandingInformation?: Array<{ label: string; detail: string }>;
    /** The recommended order of use/service/filing when the model supplied
     *  one explicitly (bundle packets keep their planner-computed
     *  filingSequence in bundle meta and need no override). */
    recommendedSequence?: string[];
    createdAt: string;
    /** Procedural bundle meta — present when the packet was produced from (or
     *  upgraded by) the deterministic bundle planner. Drives the DraftPro
     *  bundle overview; ordinary packets carry no bundle and look unchanged. */
    bundle?: DocumentPacketBundleMeta;
}

/** Bundle overview meta (Procedural Bundle Intelligence, Phase 9).
 *  Defined HERE (not in the agent-system) so this module stays
 *  dependency-free; bundleProduction fills it in. */
export interface DocumentPacketBundleMeta {
    bundleId: string;
    proceedingType: string;
    proceedingLabel: string;
    courtId: string;
    courtLabel: string;
    ruleset: string;
    /** 'verified' | 'partially_verified' | 'unverified' — honest, never inflated. */
    certification: string;
    requiredKeys: string[];
    conditionalKeys: string[];
    optionalKeys: string[];
    /** FILING/SERVICE order (registrar's view) — rows stay in PRODUCTION order. */
    filingSequence: string[];
    /** Decisions only the lawyer may make (ex parte path, summary-judgment availability…). */
    requiresLawyerApproval: Array<{ key: string; reason: string }>;
    /** Gaps the lawyer must fill — the planner reports them, never fills them. */
    missingInformation: Array<{ label: string; detail: string }>;
    /** Requirement bases below instrument-identified — disclosed, never presented as rules. */
    unverifiedRequirements: string[];
}

/** Result of preparing + opening one packet document in DraftPro.
 *  'ready' = the document is fully drafted and persisted (background
 *  pre-draft) — opening it loads the saved draft instantly. */
export interface PacketDraftResult {
    /** `needs_review` = the draft EXISTS and stays editable, but its quality
     *  review found problems a lawyer must look at. It is never "ready". */
    status: 'opened' | 'blocked' | 'ready' | 'needs_review' | 'error';
    draftKey: string;
    draftUrl: string;
    /** True when an existing saved draft was found (never re-drafted over). */
    hadContent: boolean;
    error?: string;
    /** PHASE D: the authoritative quality outcome, so the card can show the
     *  same status the ledger and the Activity Island show. */
    quality?: {
        status: 'failed' | 'blocked_by_critical_issue' | 'needs_review' | 'ready_for_lawyer_review';
        summary: string;
        score: number | null;
        findings: Array<{ severity: string; message: string }>;
    };
}

// ─── Detection heuristic ────────────────────────────────────────────────────

/**
 * True when a user message asks for a SET of documents for a process/job
 * ("the documents necessary", "all the documents to...", "paperwork for...").
 *
 * Used only for UX sugar (smarter status lines / research nudges) — the
 * decision to plan a packet is made by the model, guided by the identity
 * prompts. Keeping the heuristic loose is fine for that purpose.
 */
const DOCUMENT_SET_RE =
    /\b(documents?|paperwork|packets?|forms?)\b[^.?!]{0,40}\b(necessary|needed|required|need|to\s+(file|serve|submit|draft|prepare|process|complete|apply))|(all|every)\s+(the\s+)?(documents?|paperwork|forms?)|paperwork\s+for\b|what\s+do\s+i\s+need\b.{0,30}\b(file|serve|submit|apply|process|court|cac|probate|recover)/i;

export function mentionsDocumentSet(text: string): boolean {
    return DOCUMENT_SET_RE.test(text || '');
}

// ─── Prompt builder ─────────────────────────────────────────────────────────

/**
 * Build the rich, packet-aware drafting prompt for ONE document of a packet.
 *
 * This is the fix for the "rather weakly" second draft: every packet draft
 * carries the job, the process, the legal requirements, the document's own
 * purpose + legal basis, its position in the sequence, and the facts the
 * user has given in the conversation — so no packet document is ever drafted
 * from a bare instruction.
 */
export function buildPacketDraftPrompt(
    packet: DocumentPacket,
    docIndex: number,
    opts: {
        /** Recent user messages carrying the facts/parties. */
        conversationContext?: string;
        /** Atrium/property mode — the principal is a property manager. */
        isProperty?: boolean;
        /** Firm research knowledge from past web research (playbooks) —
         *  process order, legal requirements, document lists. Injected so
         *  the firm's accumulated research makes every draft sharper
         *  (2026-09-24 “learn from the web, never from user data”). */
        playbookContext?: string;
        /** Shared BUNDLE process context (Procedural Bundle Intelligence):
         *  the one controlled block every bundle document draws its facts
         *  from — rendered once by the bundle layer, carried by every
         *  draft. Present only for bundle-produced packets. */
        bundleContext?: string;
        /** The matter the packet serves (interaction round B): title, court,
         *  number and parties — threaded into EVERY packet draft so the
         *  document lands inside its matter context, not beside it. */
        matterContext?: PacketMatterRef;
        /** The ORIGINAL assistant briefing for this job (the user's request
         *  and the assistant's plan summary) — preserved through generation
         *  so a late document in a long packet is still drafted against the
         *  instructions that started the work. */
        briefingContext?: string;
    } = {}
): string {
    const doc = packet.documents[docIndex];
    if (!doc) throw new Error(`buildPacketDraftPrompt: no document at index ${docIndex}`);

    const total = packet.documents.length;
    const lines: string[] = [];

    lines.push(`You are drafting ONE document from an approved document packet.`);
    lines.push('');
    if (opts.matterContext?.title) {
        const m = opts.matterContext;
        const parties = m.parties?.length
            ? ` PARTIES: ${m.parties.map((p) => `${p.name}${p.role ? ` (${p.role})` : ''}`).join('; ')}.`
            : '';
        lines.push(`THE MATTER: ${m.title}${m.matterNumber ? ` [${m.matterNumber}]` : ''}${m.court ? ` — ${m.court}` : ''}.${parties}`);
    }
    if (opts.briefingContext && opts.briefingContext.trim()) {
        lines.push(`THE ORIGINAL BRIEFING (preserve its intent — do not contradict it): ${opts.briefingContext.trim().slice(0, 1200)}`);
    }
    lines.push(`THE JOB: ${packet.jobTitle}`);
    if (packet.processSummary) {
        lines.push(`THE PROCESS: ${packet.processSummary}`);
    }
    if (packet.legalRequirements) {
        lines.push(`WHAT THE LAW REQUIRES: ${packet.legalRequirements}`);
    }
    lines.push('');
    lines.push(`THIS DOCUMENT (${docIndex + 1} of ${total}): ${doc.name}`);
    if (doc.purpose) {
        lines.push(`PURPOSE IN THE PROCESS: ${doc.purpose}`);
    }
    if (doc.legalBasis) {
        lines.push(`LEGAL BASIS: ${doc.legalBasis}`);
    }
    if (doc.notes) {
        lines.push(`NOTES: ${doc.notes}`);
    }
    if (doc.dependsOn && doc.dependsOn.length > 0) {
        lines.push(`PREPARED AFTER: ${doc.dependsOn.join('; ')} — respect any dependency those documents create (definitions, exhibits, references).`);
    }
    lines.push('');
    lines.push('INSTRUCTIONS:');
    lines.push(`- Draft the "${doc.name}" to fulfil the purpose stated above, as document ${docIndex + 1} of ${total} in the process described.`);
    lines.push('- Use [BRACKETED PLACEHOLDERS] for any fact not supplied below — never invent parties, dates, amounts, or addresses.');
    lines.push('- Apply the legal basis above; where you are not certain of an exact section number, cite the statute by name only — never fabricate a section.');
    lines.push(opts.isProperty
        ? '- The user is the property manager (drafting on the landlord/owner side) unless the facts below say otherwise.'
        : '- The user is the lawyer/solicitor (drafting for their client) unless the facts below say otherwise.');
    lines.push('- Structure the document according to its type (letter, notice, agreement, court process) — no court captions on non-court documents, no decorative recitals.');
    // PHASE E (composition): the old instruction demanded ZERO vertical gaps and
    // a fixed 1.5 spacing, which flattened distinct provisions into one visual
    // block and fought the document's own style profile. The instruction is now
    // SEMANTIC — it says what a paragraph IS, and leaves the spacing to the
    // document-type profile that owns it.
    lines.push('- Compose in distinct semantic blocks: a heading for each section, ONE paragraph per proposition or operative provision, and separate blocks for the operative words, the execution block and any schedule. Never merge separate provisions into a single paragraph.');
    lines.push('- Do not insert empty paragraphs, <br><br> or spacer lines to create spacing — paragraph, heading and line spacing come from the document\'s own style profile, not from blank lines.');
    lines.push('');
    if (opts.bundleContext && opts.bundleContext.trim()) {
        lines.push(opts.bundleContext.trim());
        lines.push('');
    }
    if (opts.playbookContext && opts.playbookContext.trim()) {
        lines.push(opts.playbookContext.trim());
        lines.push('');
    }
    lines.push('FACTS FROM THE CONVERSATION:');
    lines.push(opts.conversationContext?.trim()
        ? opts.conversationContext.trim()
        : '(none supplied — use descriptive [BRACKETED PLACEHOLDERS] for every party, date, amount, and address.)');

    return lines.join('\n');
}

// ─── Keys ───────────────────────────────────────────────────────────────────

/**
 * Stable, collision-free draft-session key for one document of a packet.
 * Includes the packet job id so two different packets containing a document
 * with the same name never overwrite each other, and the doc name so two
 * documents within one packet never collide.
 */
export function packetDocDraftKey(packet: DocumentPacket, docIndex: number): string {
    const doc = packet.documents[docIndex];
    const jobToken = (packet.jobId || 'pkt').replace(/[^a-z0-9]/gi, '').slice(0, 10).toLowerCase();
    const docToken = (doc?.name || `doc-${docIndex}`)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);
    return `draft:pkt-${jobToken}:${docToken || `doc-${docIndex}`}`;
}

/** Editor URL for a packet document draft (query params only — hash-free). */
export function packetDocDraftUrl(draftKey: string, title: string): string {
    return `/editor?draftKey=${encodeURIComponent(draftKey)}&title=${encodeURIComponent(title)}`;
}

// ─── Normalisation ──────────────────────────────────────────────────────────

/**
 * Normalise the raw `plan_document_packet` tool args into a DocumentPacket.
 * Returns null when the args carry no usable documents (caller should
 * reject the tool call with a corrective message).
 */
/**
 * The document's PERMANENT identity, resolved once at normalization.
 *
 * An explicit `documentType` the planner supplied wins, but only when it is one
 * of the 52 taxonomy types — an invented type is discarded rather than passed
 * through. Otherwise the deterministic alias resolver runs over the document's
 * OWN name (a short, document-shaped string), never over the long packet
 * instruction.
 *
 * `docKey` (production-order identity), `name` (display title) and
 * `documentType` (the taxonomy identity) are three separate concepts and are
 * never substituted for one another.
 */
export function resolvePacketDocumentType(doc: any): DocumentType | undefined {
    const explicit = String(doc?.documentType || '').trim();
    if (explicit && (DOCUMENT_TYPES as readonly string[]).includes(explicit)) {
        return explicit as DocumentType;
    }
    const fromName = resolveDocumentTypeByAlias(String(doc?.name || ''));
    return fromName ?? undefined;
}

export function normalizePacketArgs(args: any): DocumentPacket | null {
    if (!args || typeof args !== 'object') return null;
    const rawDocs = Array.isArray(args.documents) ? args.documents : [];
    // RESOURCE CAP (resource-control round, 2026-12-27): a packet larger than
    // MAX_PACKET_DOCS is rejected outright — the caller surfaces a clear
    // "split it" message instead of accepting a run that would multiply the
    // drafting API calls, the in-memory drafts and the localStorage writes
    // beyond what a browser session can carry.
    if (rawDocs.length > MAX_PACKET_DOCS) return null;
    // DEDUPE (interaction round B, requirement 10): a packet never lists the
    // same document twice — the key is the normalised name, first occurrence
    // wins, and the survivor absorbs any extra dependsOn references.
    const seen = new Map<string, PacketDocument>();
    for (const d of rawDocs) {
        if (!d || typeof d.name !== 'string' || !d.name.trim()) continue;
        const key = String(d.name).trim().toLowerCase().replace(/\s+/g, ' ');
        const dependsOn = Array.isArray(d.dependsOn)
            ? (d.dependsOn as any[]).filter((x) => typeof x === 'string' && x.trim()).map((x) => String(x).trim().slice(0, 200)).slice(0, 8)
            : undefined;
        const existing = seen.get(key);
        if (existing) {
            if (dependsOn && dependsOn.length > 0) {
                existing.dependsOn = Array.from(new Set([...(existing.dependsOn ?? []), ...dependsOn]));
            }
            continue;
        }
        seen.set(key, {
            name: String(d.name).trim().slice(0, 200),
            documentType: resolvePacketDocumentType(d),
            // PHASE B: `docKey` is the PRODUCTION-ORDER identity. It used to be
            // declared on the contract but silently dropped here, so a bundle
            // document lost its production-order key the moment the packet was
            // normalised. It is a third concept, distinct from the display
            // title (`name`) and the taxonomy identity (`documentType`).
            docKey: String(d.docKey || '').trim().slice(0, 120) || undefined,
            requirement: (d.requirement === 'required' || d.requirement === 'conditional' || d.requirement === 'optional')
                ? d.requirement
                : undefined,
            purpose: String(d.purpose || '').trim().slice(0, 600),
            legalBasis: String(d.legalBasis || '').trim().slice(0, 400) || undefined,
            notes: String(d.notes || '').trim().slice(0, 600) || undefined,
            dependsOn: dependsOn && dependsOn.length > 0 ? dependsOn : undefined,
        });
    }
    const documents: PacketDocument[] = Array.from(seen.values());
    if (documents.length === 0) return null;

    const sources: PacketSource[] | undefined = Array.isArray(args.citations)
        ? (args.citations as any[])
            .filter((c: any) => c && typeof c.text === 'string' && c.text.trim())
            .slice(0, 12)
            .map((c: any) => ({
                type: String(c.type || 'other'),
                text: String(c.text).trim().slice(0, 400),
                url: c.url ? String(c.url).slice(0, 500) : undefined,
                jurisdiction: c.jurisdiction ? String(c.jurisdiction).slice(0, 80) : undefined,
            }))
        : undefined;

    // Matter association (optional, never invented): only present when the
    // model supplied it or the caller injected a matter context.
    const matterTitle = String(args.matterTitle || '').trim().slice(0, 300);
    const matter = matterTitle
        ? {
            id: String(args.matterId || '').trim().slice(0, 80) || undefined,
            title: matterTitle,
            court: String(args.matterCourt || '').trim().slice(0, 200) || undefined,
            matterNumber: String(args.matterNumber || '').trim().slice(0, 80) || undefined,
            parties: Array.isArray(args.parties)
                ? (args.parties as any[])
                    .filter((p: any) => p && typeof p.name === 'string' && p.name.trim())
                    .slice(0, 12)
                    .map((p: any) => ({ name: String(p.name).trim().slice(0, 200), role: String(p.role || '').trim().slice(0, 80) }))
                    .filter((p) => p.name)
                : undefined,
        }
        : undefined;

    const outstandingInformation = Array.isArray(args.missingInformation)
        ? (args.missingInformation as any[])
            .filter((x: any) => x && typeof x.label === 'string' && x.label.trim())
            .slice(0, 12)
            .map((x: any) => ({ label: String(x.label).trim().slice(0, 200), detail: String(x.detail || '').trim().slice(0, 600) }))
        : undefined;

    const recommendedSequence = Array.isArray(args.recommendedSequence)
        ? (args.recommendedSequence as any[]).filter((x) => typeof x === 'string' && x.trim()).map((x) => String(x).trim().slice(0, 200)).slice(0, 24)
        : undefined;

    return {
        jobId: `pkt${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        jobTitle: String(args.jobTitle || 'Document Packet').trim().slice(0, 200) || 'Document Packet',
        processSummary: String(args.processSummary || '').trim().slice(0, 1500) || undefined,
        legalRequirements: String(args.legalRequirements || '').trim().slice(0, 2000) || undefined,
        documents,
        sources: sources && sources.length > 0 ? sources : undefined,
        matter,
        outstandingInformation: outstandingInformation && outstandingInformation.length > 0 ? outstandingInformation : undefined,
        recommendedSequence: recommendedSequence && recommendedSequence.length > 0 ? recommendedSequence : undefined,
        createdAt: new Date().toISOString(),
    };
}

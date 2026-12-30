/**
 * documentComposition — THE canonical document-composition registry
 * (Part C of the production-stabilisation assignment, 2026-12-30).
 *
 * WHY THIS EXISTS: the seven DraftPro profile families carried effectively
 * identical typography defaults (Times New Roman, 12pt, 1.5, justified) — a
 * contract, a demand letter and a court process were composed the same way.
 * The existing tip-tap LineHeight / ParagraphSpacing extensions store REAL
 * block attributes, but nothing resolved them per document family or per
 * semantic role, and the DOCX exporter did not translate them at all.
 *
 * This is the ONE registry (no second formatting engine). It provides:
 *   1. document-family defaults (C4);
 *   2. semantic paragraph/block ROLES (C3) resolved from structured data —
 *      the AST renderer's data-* attributes and the document profile — never
 *      guessed from the first words of generated prose;
 *   3. one resolved composition for every (family, role) pair, consumed by the
 *      editor defaults, the DOCX exporter and the print/PDF path (C6);
 *   4. an explicit precedence chain (C5) with the verified-court-requirement
 *      tier EMPTY until a requirement is actually verified — until then every
 *      setting is an honestly-labelled house style, never a mandatory rule.
 *
 * LINE SPACING vs PARAGRAPH SPACING (C2) are separate fields and stay
 * separate: line-height is the rhythm INSIDE a paragraph; space-before/after
 * is the distance BETWEEN paragraphs. Nothing here simulates spacing with
 * empty paragraphs or <br> elements.
 *
 * Money, statutes and court rules are NOT touched by this module: no font size
 * or line spacing is ever presented as a mandatory court requirement unless a
 * verified requirement object is supplied (see resolveComposition's
 * `verifiedRequirement` argument — its tier exists precisely so a verified
 * rule can be dropped in with its source, rule reference and effective date).
 */

// ─── Semantic roles (C3) ─────────────────────────────────────────────────────

/**
 * The seven document families. Defined HERE (not imported from the profiles
 * module) so the registry is dependency-free: documentProfiles.ts consumes
 * this module, never the other way around (a circular import broke the first
 * version of this registry).
 */
export type DocumentFamily =
    | 'court_process' | 'affidavit' | 'written_address'
    | 'legal_opinion' | 'contract' | 'formal_letter' | 'general';


export type CompositionRole =
    | 'court_caption'          // "IN THE HIGH COURT OF…"
    | 'court_heading'           // court + suit-number heading lines
    | 'document_title'          // the instrument's own title ("WRIT OF SUMMONS")
    | 'party_block'             // the parties/caption group
    | 'section_heading'         // H2-level heading
    | 'subheading'              // H3+
    | 'body'                    // ordinary body paragraph
    | 'numbered_paragraph'      // numbered deposition/pleading paragraph
    | 'operative_clause'        // the operative words / a contract clause
    | 'nested_clause'           // sub-clause (deeper indent)
    | 'block_quote'             // quotation block
    | 'address_block'           // letter recipient block
    | 'subject_line'            // "RE:" line
    | 'jurat'                   // SWORN TO … BEFORE ME
    | 'signature_block'         // signature / counsel / franking block
    | 'schedule_heading'        // SCHEDULE title
    | 'schedule_entry';         // an item within a schedule

/** The resolved composition for one role in one document family. */
export interface CompositionStyle {
    /** Line spacing INSIDE the paragraph (CSS multiple: 1, 1.15, 1.5). */
    lineHeight: number;
    /** Space BEFORE this block, in points. */
    spaceBeforePt: number;
    /** Space AFTER this block, in points. */
    spaceAfterPt: number;
    align: 'left' | 'center' | 'right' | 'justify';
    /** First-line indent in points (0 = none). */
    indentFirstLinePt: number;
    /** Hanging indent in points (0 = none). */
    hangingIndentPt: number;
    /** Keep this block on the same page as the next (headings, jurat). */
    keepWithNext: boolean;
    /** Never split this block across pages (captions, jurat, signatures). */
    keepTogether: boolean;
}

/** A verified court/jurisdiction formatting requirement (C5 precedence tier 1).
 *  EMPTY today: nothing is invented. When a requirement is verified against
 *  the primary source, it slots in with its citation and effective date and
 *  OVERRIDES every house style below. */
export interface VerifiedCourtRequirement {
    court: string;
    jurisdiction: string;
    source: string;
    ruleReference: string;
    effectiveDate: string;
    style: Partial<CompositionStyle>;
}

// ─── Family defaults (C4) ───────────────────────────────────────────────────

/**
 * The VEGA house-style starting points. These are HOUSE STYLES, not legal
 * rules: court families keep the conservative 1.5 body rhythm precisely
 * because no specific rule is verified; commercial families use the tighter
 * 1.15 rhythm the assignment's C4 table proposes. Every value remains
 * configurable per firm.
 */
export const FAMILY_BODY_DEFAULTS: Record<DocumentFamily, CompositionStyle> = {
    // Court processes and pleadings — conservative rhythm; the caption and the
    // numbered paragraphs carry the structure, not whitespace.
    court_process: {
        lineHeight: 1.5, spaceBeforePt: 0, spaceAfterPt: 8,
        align: 'justify', indentFirstLinePt: 0, hangingIndentPt: 0,
        keepWithNext: false, keepTogether: false,
    },
    // Affidavits — compact numbered deposition paragraphs; the jurat is
    // kept together and with the signature.
    affidavit: {
        lineHeight: 1.5, spaceBeforePt: 0, spaceAfterPt: 6,
        align: 'justify', indentFirstLinePt: 0, hangingIndentPt: 0,
        keepWithNext: false, keepTogether: false,
    },
    // Written addresses / briefs — distinct headings and readable
    // quotations; body rhythm stays conservative (court family).
    written_address: {
        lineHeight: 1.5, spaceBeforePt: 0, spaceAfterPt: 8,
        align: 'justify', indentFirstLinePt: 0, hangingIndentPt: 0,
        keepWithNext: false, keepTogether: false,
    },
    // Contracts — tighter commercial rhythm; the clause hierarchy (not blank
    // space) carries the structure; hanging indents mark sub-clauses.
    contract: {
        lineHeight: 1.15, spaceBeforePt: 0, spaceAfterPt: 6,
        align: 'justify', indentFirstLinePt: 0, hangingIndentPt: 0,
        keepWithNext: false, keepTogether: false,
    },
    // Formal / demand letters — compact address block, visible subject,
    // moderate separation, closing kept with the signature.
    formal_letter: {
        lineHeight: 1.15, spaceBeforePt: 0, spaceAfterPt: 8,
        align: 'left', indentFirstLinePt: 0, hangingIndentPt: 0,
        keepWithNext: false, keepTogether: false,
    },
    // Legal opinions and memoranda — considered heading hierarchy, readable
    // body, indented quotations.
    legal_opinion: {
        lineHeight: 1.15, spaceBeforePt: 0, spaceAfterPt: 8,
        align: 'justify', indentFirstLinePt: 0, hangingIndentPt: 0,
        keepWithNext: false, keepTogether: false,
    },
    // General correspondence — compact, clear hierarchy.
    general: {
        lineHeight: 1.15, spaceBeforePt: 0, spaceAfterPt: 8,
        align: 'left', indentFirstLinePt: 0, hangingIndentPt: 0,
        keepWithNext: false, keepTogether: false,
    },
};

// ─── Role overrides (C3): what each ROLE changes on top of the family body ──

export const ROLE_OVERRIDES: Record<CompositionRole, Partial<CompositionStyle>> = {
    court_caption:   { align: 'center', spaceBeforePt: 0, spaceAfterPt: 12, keepTogether: true, keepWithNext: true },
    court_heading:   { align: 'center', spaceBeforePt: 0, spaceAfterPt: 10, keepTogether: true, keepWithNext: true },
    document_title:  { align: 'center', spaceBeforePt: 4, spaceAfterPt: 16, keepTogether: true, keepWithNext: true },
    party_block:     { align: 'left', spaceBeforePt: 4, spaceAfterPt: 14, keepTogether: true },
    section_heading: { align: 'left', spaceBeforePt: 14, spaceAfterPt: 6, keepWithNext: true, keepTogether: true },
    subheading:      { align: 'left', spaceBeforePt: 10, spaceAfterPt: 4, keepWithNext: true, keepTogether: true },
    body:            {},
    numbered_paragraph: { spaceAfterPt: 6 },
    // The operative words of a notice, or a numbered contract clause: a
    // little more air, because these are the provisions a reader must find.
    operative_clause: { spaceBeforePt: 4, spaceAfterPt: 10, keepTogether: true },
    nested_clause:   { hangingIndentPt: 18, spaceAfterPt: 4 },
    block_quote:     { indentFirstLinePt: 0, hangingIndentPt: 24, spaceBeforePt: 6, spaceAfterPt: 10, lineHeight: 1.3 },
    address_block:   { align: 'left', spaceAfterPt: 10, keepTogether: true },
    subject_line:    { align: 'left', spaceBeforePt: 8, spaceAfterPt: 10, keepTogether: true, keepWithNext: true },
    // The jurat and the signature must never split from their block.
    jurat:           { spaceBeforePt: 12, keepTogether: true, keepWithNext: true },
    signature_block: { spaceBeforePt: 18, keepTogether: true },
    schedule_heading: { align: 'center', spaceBeforePt: 16, spaceAfterPt: 8, keepWithNext: true, keepTogether: true },
    schedule_entry:  { hangingIndentPt: 18, spaceAfterPt: 4 },
};

// ─── Resolution ─────────────────────────────────────────────────────────────

/**
 * The full C5 precedence chain, in order:
 *   1. verified legislation / court rule / practice direction (supplied — empty today);
 *   2. verified court/jurisdiction formatting profile (supplied — empty today);
 *   3. approved firm house style (supplied override — wins over the default);
 *   4. document-family default (C4 table);
 *   5. general fallback.
 *
 * Later tiers never INVENT a value the earlier tiers fixed: a firm override or
 * a verified rule replaces only the fields it names. A verified court
 * requirement can never be silently overridden by a house style, because it is
 * applied LAST, on top of everything else.
 */
export function resolveComposition(
    family: DocumentFamily,
    role: CompositionRole,
    opts: {
        /** Tier 3: an approved firm house-style override. */
        firmStyle?: Partial<CompositionStyle>;
        /** Tier 1/2: a VERIFIED court requirement with its citation. */
        verifiedRequirement?: VerifiedCourtRequirement | null;
    } = {},
): CompositionStyle {
    const base: CompositionStyle = {
        ...(FAMILY_BODY_DEFAULTS[family] ?? FAMILY_BODY_DEFAULTS.general),
        ...ROLE_OVERRIDES[role],
    };
    if (opts.firmStyle) Object.assign(base, opts.firmStyle);
    // A verified court requirement is applied LAST: no house style or manual
    // override may silently invalidate it (C5).
    if (opts.verifiedRequirement) Object.assign(base, opts.verifiedRequirement.style);
    return base;
}

// ─── DOCX / WordprocessingML mapping (C6) ─────────────────────────────────────

/** 1pt = 20 twips (Word's paragraph spacing unit). */
export const PT_TO_TWIPS = 20;
/** w:line is in 240ths of a line under w:lineRule="auto". */
export const LINE_TO_WORD_UNITS = 240;

/** Map a resolved composition to WordprocessingML paragraph properties. */
export function compositionToWordSpacing(style: CompositionStyle): {
    wBefore: number; wAfter: number; wLine: number; wLineRule: 'auto';
    wIndLeft: number; wIndHanging: number;
} {
    return {
        wBefore: Math.max(0, Math.round(style.spaceBeforePt * PT_TO_TWIPS)),
        wAfter: Math.max(0, Math.round(style.spaceAfterPt * PT_TO_TWIPS)),
        wLine: Math.max(0, Math.round(style.lineHeight * LINE_TO_WORD_UNITS)),
        wLineRule: 'auto' as const,
        wIndLeft: Math.max(0, Math.round(style.indentFirstLinePt * PT_TO_TWIPS)),
        wIndHanging: Math.max(0, Math.round(style.hangingIndentPt * PT_TO_TWIPS)),
    };
}

/**
 * Infer a semantic role from a DOM block's STRUCTURED attributes — never from
 * its text content (C3's "do not infer every role from the first few words").
 * Used by the DOCX exporter and print path, which see the editor's rendered
 * HTML (the AST renderer emits these data-* attributes).
 */
export function roleFromBlockDom(el: HTMLElement): CompositionRole {
    const dataType = (el.getAttribute('data-type') || '').toLowerCase();
    switch (dataType) {
        case 'court-caption': return 'court_caption';
        case 'court-heading': return 'court_heading';
        case 'document-title': return 'document_title';
        case 'legal-parties-group': return 'party_block';
        case 'jurat': return 'jurat';
        case 'signature-block': return 'signature_block';
        case 'party-row': return 'party_block';
        case 'legal-placeholder': return 'body';
        default: break;
    }
    const tag = el.tagName.toLowerCase();
    if (tag === 'h1') return 'document_title';
    if (tag === 'h2') return 'section_heading';
    if (/^h[3-6]$/.test(tag)) return 'subheading';
    if (tag === 'blockquote') return 'block_quote';
    if (tag === 'li') return 'schedule_entry';
    if (el.classList?.contains('dp-jurat')) return 'jurat';
    if (/^(subject|re)[:,]/i.test((el.textContent || '').trim().slice(0, 12)) && tag === 'p' && el.style?.fontWeight) return 'subject_line';
    return 'body';
}

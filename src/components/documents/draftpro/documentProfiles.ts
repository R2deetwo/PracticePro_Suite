/**
 * draftpro/documentProfiles.ts — document profiles for the DraftPro rebuild
 * (master brief §12.1): a document should KNOW what kind of document it is,
 * and that knowledge drives its formatting defaults and structural tools —
 * without restricting the lawyer.
 *
 * This module is CONFIG + deterministic snippet builders (the "deterministic
 * before generative" house rule): every snippet uses the same HTML shapes
 * astToHtml emits, so what the button inserts is exactly what the structured
 * pipeline renders — including legal-placeholder pills, which export as
 * bracketed [LABEL] text and print as bracketed text.
 *
 * Profiles are data, not hardcoded behaviour: extend the registry, don't fork
 * it. No court rule references are invented here (AGENTS.md "no invented
 * legal specifics"): jurisdiction furniture comes from
 * src/legal/drafting/jurisdictionProfiles.ts, which keeps its
 * verify-by-counsel discipline.
 */

/** PART C (2026-12-30): each family's typography defaults now come from the
 *  canonical composition registry (src/legal/drafting/documentComposition.ts)
 *  — the seven families were effectively IDENTICAL (TNR 12 / 1.5 / justify)
 *  before it. `bodyComposition` is the resolved body style for the family;
 *  `defaults` keeps the same fields (font/size/align) for the editor UI. */
import { FAMILY_BODY_DEFAULTS, type CompositionStyle, type DocumentFamily } from '../../../legal/drafting/documentComposition';

/** The family ids come from the composition registry (its DocumentFamily) —
 *  the profile IS a named view of one registry family. */
export type DocumentProfileId = DocumentFamily;

export interface DocumentProfile {
    id: DocumentProfileId;
    label: string;
    description: string;
    /** Formatting defaults applied when a document of this profile is created. */
    defaults: {
        fontFamily: string;
        fontSizePt: number;
        lineHeight: number;
        /** Nigerian legal practice default: justified body text. */
        textAlign: 'left' | 'justify';
    };
    /** PART C: the resolved body composition (line + PARAGRAPH spacing as
     *  separate fields). One registry drives editor, print and DOCX. */
    bodyComposition: CompositionStyle;
    /** Which structural snippet tools the Insert tab offers for this profile. */
    structuralTools: Array<'courtCaption' | 'partiesGroup' | 'signatureBlock' | 'juratBlock' | 'schedule'>;
}

export const DOCUMENT_PROFILES: Record<DocumentProfileId, DocumentProfile> = {
    court_process: {
        id: 'court_process',
        label: 'Court Process',
        description: 'Court caption, parties, suit number, numbered paragraphs, franking and service',
        defaults: { fontFamily: "'Times New Roman', serif", fontSizePt: 12, lineHeight: 1.5, textAlign: 'justify' },
        bodyComposition: FAMILY_BODY_DEFAULTS.court_process,
        structuralTools: ['courtCaption', 'partiesGroup', 'signatureBlock'],
    },
    affidavit: {
        id: 'affidavit',
        label: 'Affidavit',
        description: 'Deposition paragraphs, jurat and commissioner details',
        defaults: { fontFamily: "'Times New Roman', serif", fontSizePt: 12, lineHeight: 1.5, textAlign: 'justify' },
        bodyComposition: FAMILY_BODY_DEFAULTS.affidavit,
        structuralTools: ['courtCaption', 'juratBlock'],
    },
    written_address: {
        id: 'written_address',
        label: 'Written Address',
        description: 'Structured headings, numbered issues, arguments and authorities',
        defaults: { fontFamily: "'Times New Roman', serif", fontSizePt: 12, lineHeight: 1.5, textAlign: 'justify' },
        bodyComposition: FAMILY_BODY_DEFAULTS.written_address,
        structuralTools: ['courtCaption', 'signatureBlock'],
    },
    legal_opinion: {
        id: 'legal_opinion',
        label: 'Legal Opinion',
        description: 'Executive summary, analysis, conclusions and recommendations',
        // PART C: opinions take the tighter 1.15 commercial rhythm (house
        // style) — they are not court filings.
        defaults: { fontFamily: "'Times New Roman', serif", fontSizePt: 12, lineHeight: 1.15, textAlign: 'justify' },
        bodyComposition: FAMILY_BODY_DEFAULTS.legal_opinion,
        structuralTools: ['signatureBlock'],
    },
    contract: {
        id: 'contract',
        label: 'Contract / Agreement',
        description: 'Clauses, subclauses, definitions, schedules, execution blocks',
        // PART C: contracts take the tighter 1.15 commercial rhythm (house
        // style) — clause hierarchy, not whitespace, carries the structure.
        defaults: { fontFamily: "'Times New Roman', serif", fontSizePt: 12, lineHeight: 1.15, textAlign: 'justify' },
        bodyComposition: FAMILY_BODY_DEFAULTS.contract,
        structuralTools: ['signatureBlock', 'schedule'],
    },
    formal_letter: {
        id: 'formal_letter',
        label: 'Formal Letter',
        description: 'Letterhead, recipient, subject, date and signature',
        // PART C: letters take the tighter 1.15 rhythm and LEFT alignment —
        // justified text in a one-page letter stretches the last lines.
        defaults: { fontFamily: "'Times New Roman', serif", fontSizePt: 12, lineHeight: 1.15, textAlign: 'left' },
        bodyComposition: FAMILY_BODY_DEFAULTS.formal_letter,
        structuralTools: ['signatureBlock'],
    },
    general: {
        id: 'general',
        label: 'General Document',
        description: 'Flexible professional word-processing layout',
        defaults: { fontFamily: "'Times New Roman', serif", fontSizePt: 12, lineHeight: 1.15, textAlign: 'left' },
        bodyComposition: FAMILY_BODY_DEFAULTS.general,
        structuralTools: ['signatureBlock'],
    },
};

export const DOCUMENT_PROFILE_LIST = Object.values(DOCUMENT_PROFILES);

/**
 * Guess a document profile from a document title/type token (snake_case
 * DocumentType or free title). Deliberately conservative: unknown → general.
 */
export function guessDocumentProfile(input: string | null | undefined): DocumentProfile {
    const s = (input || '').toLowerCase();
    if (/affidavit|deponent|jurat/.test(s)) return DOCUMENT_PROFILES.affidavit;
    if (/address|brief|argument/.test(s)) return DOCUMENT_PROFILES.written_address;
    if (/opinion|advice|memorandum/.test(s)) return DOCUMENT_PROFILES.legal_opinion;
    if (/agreement|contract|tenancy|lease|deed|covenant/.test(s)) return DOCUMENT_PROFILES.contract;
    if (/letter|correspond|demand|engagement|notice/.test(s)) return DOCUMENT_PROFILES.formal_letter;
    if (/suit|motion|claim|defence|summons|petition|originating|pleading|court/.test(s)) return DOCUMENT_PROFILES.court_process;
    return DOCUMENT_PROFILES.general;
}

// ─── Structural snippet builders (deterministic, AST-shaped HTML) ────────────

const ph = (label: string) =>
    `<span data-type="legal-placeholder" data-label="${label}"></span>`;

/** Nigerian court caption: centred heading lines + right-aligned suit number
 *  + parties group. Same shapes astToHtml emits. */
export function courtCaptionHtml(): string {
    return (
        `<p data-align="center" data-role="caption" style="text-align: center;"><strong>IN THE ${ph('COURT')} OF ${ph('STATE')}</strong></p>` +
        `<p data-align="center" data-role="caption" style="text-align: center;"><strong>IN THE ${ph('DIVISION')} JUDICIAL DIVISION</strong></p>` +
        `<p data-align="center" data-role="caption" style="text-align: center;"><strong>HOLDEN AT ${ph('JUDICIAL DIVISION')}</strong></p>` +
        `<p data-align="right" data-role="caption" style="text-align: right;">${ph('SUIT NO')}</p>` +
        `<div data-type="legal-parties-group"><p data-role="party">${ph('CLAIMANT NAME')}</p><p data-role="party">AND</p><p data-role="party">${ph('DEFENDANT NAME')}</p></div>`
    );
}

/** Letter/notice signature block (right-aligned). */
export function signatureBlockHtml(): string {
    return (
        `<p data-role="signature" style="text-align: right;"><br></p>` +
        `<p data-role="signature" style="text-align: right;"><strong>Yours faithfully,</strong></p>` +
        `<p data-role="signature" style="text-align: right;"><br></p>` +
        `<p data-role="signature" style="text-align: right;">_______________________________</p>` +
        `<p data-role="signature" style="text-align: right;"><strong>${ph('SIGNATORY NAME')}</strong></p>` +
        `<p data-role="signature" style="text-align: right;">${ph('SIGNATORY TITLE')}</p>` +
        `<p data-role="signature" style="text-align: right;">${ph('FIRM NAME')}</p>`
    );
}

/** Affidavit jurat — the block AutoPagination keeps together (see
 *  draftpro/pagination/flow.ts markers). */
export function juratBlockHtml(): string {
    return (
        `<p data-role="jurat">SWORN TO at ${ph('PLACE')} this _____ day of _______________, 20___</p>` +
        `<p data-align="center" data-role="jurat" style="text-align: center;">BEFORE ME</p>` +
        `<p data-align="center" data-role="jurat" style="text-align: center;">________________________</p>` +
        `<p data-align="center" data-role="jurat" style="text-align: center;"><strong>COMMISSIONER FOR OATHS</strong></p>`
    );
}

/** Numbered schedule with a title heading. */
export function scheduleHtml(title = 'SCHEDULE'): string {
    return (
        `<h3 data-role="heading">${title}</h3>` +
        `<ol><li><p data-role="body">${ph('SCHEDULE ITEM')}</p></li><li><p data-role="body">${ph('SCHEDULE ITEM')}</p></li></ol>`
    );
}

/**
 * legal/procedural/jurisdiction.ts — jurisdiction-aware PROCEDURAL BASIS
 * lookup (civil-procedure foundation, 2026-12-21).
 *
 * THE HOUSE DISCIPLINE (AGENTS.md "no invented legal specifics", and the
 * precedent of legal/courtRules.ts which quotes Supreme Court Rules 2024
 * Order 4 Rule 15 VERBATIM from a verified source):
 *
 *   A procedural rule reference is either VERIFIED — carried with its quoted
 *   text and source — or it is marked `verified: false` with an explicit note
 *   that the provision must be confirmed against the applicable instrument
 *   before counsel relies on it. Nothing here invents an order number, a
 *   filing deadline or a form across courts.
 *
 * Procedural LOGIC (a proposed party is not an existing party; substitution is
 * not addition; a third party is not a defendant) is jurisdiction-independent
 * and lives in parties.ts. What varies by court — the instrument, the order
 * numbers, the forms, the timelines — is looked up HERE, and where this module
 * cannot verify it, the caller sees the uncertainty instead of a confident
 * fabrication.
 */

export type Verification = 'verified' | 'instrument-identified' | 'unverified';

export interface CourtProfile {
    id: string;
    court: string;
    /** The caption's first line as the court styles itself. */
    captionLine: string;
    /** The civil-procedure instrument that governs, as far as it is identified. */
    civilProcedureInstrument: string;
    /** Rules actually verified in this repository (quoted text in code). */
    verifiedProvisions: string[];
    /** The court's own rules may differ — never assume another court's. */
    note: string;
}

export const COURT_PROFILES: Record<string, CourtProfile> = {
    'lagos-hc': {
        id: 'lagos-hc',
        court: 'High Court of Lagos State',
        captionLine: 'IN THE HIGH COURT OF LAGOS STATE',
        civilProcedureInstrument: 'High Court of Lagos State (Civil Procedure) Rules 2019',
        verifiedProvisions: [],
        note: 'Joinder, addition/striking out, substitution and third-party provisions exist in the 2019 Rules, but their order numbers are NOT verified in this repository — confirm against the instrument before citing a provision in a filed process.',
    },
    'federal-hc': {
        id: 'federal-hc',
        court: 'Federal High Court of Nigeria',
        captionLine: 'IN THE FEDERAL HIGH COURT OF NIGERIA',
        civilProcedureInstrument: 'Federal High Court (Civil Procedure) Rules — edition in force to be confirmed',
        verifiedProvisions: [],
        note: 'The FHC applies its own rules and specialist regimes (e.g. admiralty, revenue). Lagos State rules DO NOT apply. Confirm the instrument and provisions before drafting.',
    },
    'nicn': {
        id: 'nicn',
        court: 'National Industrial Court of Nigeria',
        captionLine: 'IN THE NATIONAL INDUSTRIAL COURT OF NIGERIA',
        civilProcedureInstrument: 'NICN (Civil Procedure) Rules 2017 (and subsequent practice directions, if any)',
        verifiedProvisions: [],
        note: 'The NICN has its own rules and practice directions with distinct timelines. Confirm the provision before citing it.',
    },
    'fct-hc': {
        id: 'fct-hc',
        court: 'High Court of the Federal Capital Territory, Abuja',
        captionLine: 'IN THE HIGH COURT OF THE FEDERAL CAPITAL TERRITORY, ABUJA',
        civilProcedureInstrument: 'FCT High Court (Civil Procedure) Rules — edition in force to be confirmed',
        verifiedProvisions: [],
        note: 'Distinct from the Lagos rules; confirm the instrument and provisions.',
    },
    'court-of-appeal': {
        id: 'court-of-appeal',
        court: 'Court of Appeal of Nigeria',
        captionLine: 'IN THE COURT OF APPEAL OF NIGERIA',
        civilProcedureInstrument: 'Court of Appeal Rules 2021 (and subsequent amendments, if any)',
        verifiedProvisions: [],
        note: 'Appeal timelines depend on the decision type (interlocutory vs final) and the route — never compute an appeal deadline without the verified provision.',
    },
    'supreme-court': {
        id: 'supreme-court',
        court: 'Supreme Court of Nigeria',
        captionLine: 'IN THE SUPREME COURT OF NIGERIA',
        civilProcedureInstrument: 'Supreme Court Rules 2024',
        // Verified in this repository — see legal/courtRules.ts, which quotes
        // the provision verbatim.
        verifiedProvisions: ['Order 4 Rule 15 (filing windows: three automatic windows, then foreclosure)'],
        note: 'Only the provisions quoted in legal/courtRules.ts are verified; confirm anything else against the 2024 Rules.',
    },
};

export interface ProcedureBasis {
    court: string;
    procedure: string;
    instrument: string;
    /** VERIFIED only where this repository quotes the provision verbatim. */
    verified: Verification;
    /** The order/section number ONLY when verified — otherwise absent. */
    provision?: string;
    /** What counsel must confirm. */
    counselNote: string;
}

/** The party-composition procedures the caption engine drives. */
export type PartyProcedure =
    | 'joinder'
    | 'addition-or-striking-out'
    | 'third-party'
    | 'substitution'
    | 'continuation-after-death'
    | 'representation-under-disability'
    | 'correction-of-name'
    | 'intervention';

/**
 * The procedural basis for a party procedure in a court.
 *
 * The LOGIC is universal; the CITATION is per-court and only surfaced when
 * verified. Where unverified, the caller must show the uncertainty — never
 * render "Order X Rule Y" that this repository cannot substantiate.
 */
export function proceduralBasis(courtId: string, procedure: PartyProcedure): ProcedureBasis {
    const profile = COURT_PROFILES[courtId];
    if (!profile) {
        return {
            court: courtId,
            procedure,
            instrument: 'unknown',
            verified: 'unverified',
            counselNote:
                `No court profile is configured for "${courtId}". Confirm the court, the governing rules and the applicable provisions with counsel before drafting — DraftPro will not assume another court's rules.`,
        };
    }
    const procedureNames: Record<PartyProcedure, string> = {
        joinder: 'Joinder of parties',
        'addition-or-striking-out': 'Addition / striking out of parties',
        'third-party': 'Third-party proceedings',
        substitution: 'Substitution of parties',
        'continuation-after-death': 'Continuation of proceedings after death',
        'representation-under-disability': 'Representation of persons under legal disability',
        'correction-of-name': 'Correction of party name / description',
        intervention: 'Intervention / participation',
    };
    return {
        court: profile.court,
        procedure: procedureNames[procedure],
        instrument: profile.civilProcedureInstrument,
        verified: 'unverified',
        counselNote:
            `Confirm the governing provision of the ${profile.civilProcedureInstrument} before citing it in a filed process. ` + profile.note,
    };
}

/**
 * The one rule this repository has VERIFIED (quoted verbatim in
 * legal/courtRules.ts): the Supreme Court's three automatic filing windows.
 * Surfaced here so the workflow engine can distinguish a verified legal
 * deadline from an estimated one.
 */
export const VERIFIED_PROVISIONS = [
    {
        court: 'Supreme Court of Nigeria',
        instrument: 'Supreme Court Rules 2024',
        provision: 'Order 4 Rule 15',
        source: 'legal/courtRules.ts (rule text quoted verbatim, effective 1 August 2024)',
    },
];

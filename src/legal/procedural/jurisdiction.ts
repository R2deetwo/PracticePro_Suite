/**
 * legal/procedural/jurisdiction.ts — jurisdiction-aware PROCEDURAL BASIS
 * lookup (civil-procedure foundation, 2026-12-21; rule-verification
 * programme round 2, 2026-12-21).
 *
 * THE HOUSE DISCIPLINE (AGENTS.md "no invented legal specifics", and the
 * precedent of legal/courtRules.ts which quotes Supreme Court Rules 2024
 * Order 4 Rule 15 VERBATIM from a verified source):
 *
 *   A procedural rule reference is carried at one of three levels:
 *     - VERIFIED — the text is quoted verbatim in this repository, with the
 *       source that was actually consulted;
 *     - INSTRUMENT-IDENTIFIED — the instrument and provision number were
 *       identified from a named professional source consulted on a stated
 *       date (see legal/procedural/courtProvisions.ts); the number may be
 *       shown WITH its provenance, and counsel must still confirm it against
 *       the instrument before filing;
 *     - UNVERIFIED — nothing reliable is known, and NO number is surfaced.
 *
 * Nothing here invents an order number, a filing deadline or a form across
 * courts. Procedural LOGIC (a proposed party is not an existing party;
 * substitution is not addition; a third party is not a defendant) is
 * jurisdiction-independent and lives in parties.ts. What varies by court —
 * the instrument, the order numbers, the forms, the timelines — is looked up
 * HERE, and where this module cannot verify it, the caller sees the
 * uncertainty instead of a confident fabrication.
 */

import { COURT_PROVISIONS, provisionFor, type ProvisionEntry } from './courtProvisions';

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
        // Round 2: the add-a-party accompaniment provision was identified
        // from a named professional source (courtProvisions.ts) — the 2019
        // renumbering of the 2012 Rules' Order 13 parties block to Order 15.
        verifiedProvisions: [],
        note: 'The 2019 Rules renumbered the 2012 parties block (Order 13) to Order 15; the add-a-party accompaniment rule is identified as Order 15 Rule 17 (instrument-identified, see courtProvisions.ts). Third-party, substitution, death, disability and name-correction provisions are NOT verified in this repository — confirm against the instrument before citing a provision in a filed process.',
    },
    'federal-hc': {
        id: 'federal-hc',
        court: 'Federal High Court of Nigeria',
        captionLine: 'IN THE FEDERAL HIGH COURT OF NIGERIA',
        // Round 2: edition CONFIRMED — the 2019 Rules are in force (they
        // superseded the 2009 Rules; the court's own rules listing and the
        // consulted full text both carry the 2019 edition).
        civilProcedureInstrument: 'Federal High Court (Civil Procedure) Rules 2019 (in force; superseded the 2009 Rules)',
        verifiedProvisions: [
            'Order 3 Rule 15 (validity of a writ for service: twelve months; extensions not exceeding six months at any one time)',
            'Order 3 Rule 17 (two renewals for good cause; two-year total cap)',
            'Order 3 Rule 31 (personal service is the default mode)',
        ],
        note: 'The FHC applies its own rules and specialist regimes (e.g. admiralty, revenue). Lagos State rules DO NOT apply — never apply a Lagos provision to the FHC. Order 3 Rules 15, 17 and 31 are quoted verbatim in this repository (courtProvisions.ts); everything else must be confirmed before drafting.',
    },
    'nicn': {
        id: 'nicn',
        court: 'National Industrial Court of Nigeria',
        captionLine: 'IN THE NATIONAL INDUSTRIAL COURT OF NIGERIA',
        civilProcedureInstrument: 'NICN (Civil Procedure) Rules 2017 (and subsequent practice directions, if any)',
        verifiedProvisions: [],
        note: 'The NICN has its own rules and practice directions with distinct timelines. Order 13 is the parties block (confirmed from the 2017 full-text contents); the add-a-party accompaniment rule is identified as Order 13 Rule 15 (instrument-identified, see courtProvisions.ts). Confirm the provision before citing it.',
    },
    'fct-hc': {
        id: 'fct-hc',
        court: 'High Court of the Federal Capital Territory, Abuja',
        captionLine: 'IN THE HIGH COURT OF THE FEDERAL CAPITAL TERRITORY, ABUJA',
        // Round 2: edition CONFIRMED — the 2025 Rules commenced 3 March 2025
        // and replaced the 2018 Rules (professional sources consulted).
        civilProcedureInstrument: 'High Court of the Federal Capital Territory, Abuja (Civil Procedure) Rules 2025 (commenced 3 March 2025, replacing the 2018 Rules)',
        verifiedProvisions: [],
        note: 'Distinct from the Lagos rules — never apply a Lagos provision here. The add-a-party accompaniment rule is identified as Order 13 Rule 19 (instrument-identified, same numbering under the 2018 and 2025 Rules — see courtProvisions.ts). Confirm the instrument and provisions before drafting.',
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
    /** The order/section number ONLY when identified or verified — otherwise absent. */
    provision?: string;
    /** Where the citation came from, when it exists. */
    source?: { name: string; url: string; consultedOn: string };
    /** The verbatim rule text, ONLY when verified. */
    verbatimText?: string;
    /** What counsel must confirm — precise, never generic. */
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

const PROCEDURE_NAMES: Record<PartyProcedure, string> = {
    joinder: 'Joinder of parties',
    'addition-or-striking-out': 'Addition / striking out of parties',
    'third-party': 'Third-party proceedings',
    substitution: 'Substitution of parties',
    'continuation-after-death': 'Continuation of proceedings after death',
    'representation-under-disability': 'Representation of persons under legal disability',
    'correction-of-name': 'Correction of party name / description',
    intervention: 'Intervention / participation',
};

/**
 * The procedural basis for a party procedure in a court.
 *
 * The LOGIC is universal; the CITATION is per-court and only surfaced at the
 * level this repository can substantiate:
 *   - `verified` — text quoted verbatim in this repository;
 *   - `instrument-identified` — number identified from a named source; shown
 *     WITH its provenance, still counsel's duty to confirm against the
 *     instrument;
 *   - `unverified` — no number exists in this codebase for that
 *     procedure + court. The caller must show the uncertainty — never render
 *     "Order X Rule Y" that this repository cannot substantiate.
 */
export function proceduralBasis(courtId: string, procedure: PartyProcedure): ProcedureBasis {
    const profile = COURT_PROFILES[courtId];
    if (!profile) {
        return {
            court: courtId,
            procedure: PROCEDURE_NAMES[procedure],
            instrument: 'unknown',
            verified: 'unverified',
            counselNote:
                `No court profile is configured for "${courtId}". Confirm the court, the governing rules and the applicable provisions with counsel before drafting — DraftPro will not assume another court's rules.`,
        };
    }

    const entry: ProvisionEntry | undefined = provisionFor(courtId, procedure);
    const base = {
        court: profile.court,
        procedure: PROCEDURE_NAMES[procedure],
        instrument: profile.civilProcedureInstrument,
    };

    if (entry && entry.verification === 'verified') {
        return {
            ...base,
            verified: 'verified',
            provision: entry.provision,
            source: entry.source,
            verbatimText: entry.verbatimText,
            counselNote: `Provision quoted VERBATIM in this repository from ${entry.source?.name} (consulted ${entry.source?.consultedOn}). Confirm the text against the current edition before filing.`,
        };
    }

    if (entry && entry.verification === 'instrument-identified') {
        return {
            ...base,
            verified: 'instrument-identified',
            provision: entry.provision,
            source: entry.source,
            counselNote: `${entry.summary || ''} Provision identified from ${entry.source?.name} (consulted ${entry.source?.consultedOn}); the text is NOT yet quoted in this repository — ${entry.note || 'confirm the provision against the instrument before citing it in a filed process.'}`,
        };
    }

    return {
        ...base,
        verified: 'unverified',
        counselNote:
            `No provision of the ${profile.civilProcedureInstrument} is verified in this repository for this procedure — DraftPro will not surface an order number. Confirm the governing provision with counsel before citing it in a filed process. ` + profile.note,
    };
}

/**
 * The provisions this repository carries VERIFIED (quoted verbatim, with the
 * source actually consulted) — the explicit allow-list the workflow engine
 * may compute from. Instrument-identified citations are NOT on this list.
 */
export const VERIFIED_PROVISIONS = [
    {
        court: 'Supreme Court of Nigeria',
        instrument: 'Supreme Court Rules 2024',
        provision: 'Order 4 Rule 15',
        source: 'legal/courtRules.ts (rule text quoted verbatim, effective 1 August 2024)',
    },
    {
        court: 'Federal High Court of Nigeria',
        instrument: 'Federal High Court (Civil Procedure) Rules 2019',
        provision: 'Order 3 Rule 15',
        source: 'src/legal/procedural/courtProvisions.ts (rule text quoted verbatim from the consulted full text, 2026-12-21)',
    },
    {
        court: 'Federal High Court of Nigeria',
        instrument: 'Federal High Court (Civil Procedure) Rules 2019',
        provision: 'Order 3 Rule 17',
        source: 'src/legal/procedural/courtProvisions.ts (rule text quoted verbatim from the consulted full text, 2026-12-21)',
    },
    {
        court: 'Federal High Court of Nigeria',
        instrument: 'Federal High Court (Civil Procedure) Rules 2019',
        provision: 'Order 3 Rule 31',
        source: 'src/legal/procedural/courtProvisions.ts (rule text quoted verbatim from the consulted full text, 2026-12-21)',
    },
];

export { COURT_PROVISIONS };

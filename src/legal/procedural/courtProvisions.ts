/**
 * legal/procedural/courtProvisions.ts — the per-court PROVISION REGISTRY
 * for the party procedures and the first lifecycle provisions
 * (rule-verification programme, round 2, 2026-12-21).
 *
 * THE HOUSE DISCIPLINE (AGENTS.md "no invented legal specifics"; the
 * legal/courtRules.ts precedent — Supreme Court Rules 2024 Order 4 Rule 15
 * quoted verbatim):
 *
 *   A provision reference is carried at exactly one of three levels:
 *
 *   1. `verified` — the provision's TEXT is quoted verbatim in this
 *      repository, from a source this round actually consulted. The text is
 *      carried on the entry's face.
 *   2. `instrument-identified` — the instrument AND the provision NUMBER
 *      were identified from a named professional source consulted on a
 *      stated date, but the text is not yet quoted verbatim in this
 *      repository. The number may be SHOWN to counsel with its provenance;
 *      it is still counsel's duty to confirm it against the instrument
 *      before it appears in a filed process.
 *   3. `unverified` — nothing reliable is known. No number exists anywhere
 *      in this codebase for that topic + court. The UI shows the
 *      uncertainty; it never shows a guess.
 *
 * Every entry carries the source actually consulted and the date. Nothing
 * here hardcodes one court's rules onto another: a Lagos order number is
 * never suggested for the FHC, and a provision this programme has not
 * verified simply does not exist yet.
 */

import type { Verification } from './jurisdiction';

export interface ProvisionSource {
    /** What was consulted — the human-readable name of the source. */
    name: string;
    /** Where it was consulted. */
    url: string;
    /** ISO date the source was actually consulted (2026-12-21 round). */
    consultedOn: string;
}

export interface ProvisionEntry {
    /** Display title for the panel ("Applications to add a party — accompaniments"). */
    title: string;
    /** The citation ("Order 15 Rule 17(1)-(2)"). Present only above `unverified`. */
    provision?: string;
    /** The wider order block, where only the block (not the rule) is known. */
    block?: string;
    verification: Verification;
    /** The source actually consulted for THIS entry. */
    source?: ProvisionSource;
    /** What the provision requires, stated without pretending to quote. */
    summary?: string;
    /** Verbatim rule text — present ONLY when verification === 'verified'. */
    verbatimText?: string;
    /** Honest caveats: renumberings, artefacts of the source, scope limits. */
    note?: string;
}

const LEGAL500_JOINDER_SOURCE: ProvisionSource = {
    name: 'Legal 500 Nigeria intelligence — "Failure to accompany a motion for joinder with necessary supporting documentation: fatal or pardonable?" (cross-court rule comparison)',
    url: 'https://www.legal500.com/intelligence/nigeria/litigation-mediation-arbitration/failure-to-accompany-a-motion-for-joinder-with-necessary-supporting-documentation-fatal-or-pardonable',
    consultedOn: '2026-12-21',
};

const LEARNEDSILK_FHC_SOURCE: ProvisionSource = {
    name: 'LearnedSilk — Federal High Court (Civil Procedure) Rules 2019, full text',
    url: 'https://thelearnedsilk.com/statutes/federal-high-court-civil-procedure-rules-2019',
    consultedOn: '2026-12-21',
};

// ─── FHC Order 3 — quoted verbatim from the consulted full text ─────────────

/**
 * Federal High Court (Civil Procedure) Rules 2019, Order 3 Rule 15 — the
 * validity of a writ for the purpose of service. Quoted verbatim from the
 * consulted full text (spacing normalised: the extraction printed "at
 * anyone time" for "at any one time").
 */
export const FEDERAL_HC_ORDER3_RULE15_TEXT =
    '(1) For the purpose of service a — (a) writ other than a concurrent writ is valid in the first instance for twelve months commencing from the date of its issue; and (b) concurrent writ is valid in the first instance for the period of validity of the original writ which is unexpired at the date of issue of the concurrent writ. (2) Where a writ has not been served on a defendant, the Court may by order extend the validity of the writ from time to time for a period not exceeding six months at any one time, commencing from the day next following that on which it would otherwise expire, as may be specified in the order where an application for extension is made to the Court before that day or such later day, if any, as the Court may allow.';

/** Order 3 Rule 17 — renewals: two, for good cause, and the two-year cap. */
export const FEDERAL_HC_ORDER3_RULE17_TEXT =
    'A Judge may order two renewals in each case strictly for good cause and upon prompt application, provided that no originating process shall be in force for longer than a total of two years and the Registrar shall state the fact, date and duration of renewal on every renewed originating process.';

/** Order 3 Rule 31 — the default mode of service of an originating process. */
export const FEDERAL_HC_ORDER3_RULE31_TEXT =
    'Save as otherwise prescribed by any of these Rules, an originating process shall be served personally by delivering to the person to be served a copy of the document, duly certified by the Registrar as being a true copy of the original process filed, without exhibiting the original.';

// ─── The registry ───────────────────────────────────────────────────────────

export const COURT_PROVISIONS: Record<string, Record<string, ProvisionEntry>> = {
    'lagos-hc': {
        'addition-or-striking-out': {
            title: 'Application to add a party — motion accompaniments',
            provision: 'Order 15 Rule 17(1)-(2)',
            verification: 'instrument-identified',
            source: LEGAL500_JOINDER_SOURCE,
            summary:
                'An application to add the name of a claimant or defendant is made to a Judge by motion on notice, accompanied by the statement of claim or defence (as the case may be), all exhibits intended to be used and the depositions of all the witnesses.',
            note:
                'The same source quotes the 2012 predecessor VERBATIM (Order 13 Rule 17(2) of the 2012 Rules); the 2019 renumbering to Order 15 is asserted by that source, not yet quoted from the 2019 instrument in this repository. Confirm the text of Order 15 Rule 17 against the 2019 Rules before citing it in a filed process.',
        },
    },

    'federal-hc': {
        'writ-validity': {
            title: 'Validity of an originating writ for the purpose of service',
            provision: 'Order 3 Rule 15',
            verification: 'verified',
            source: LEARNEDSILK_FHC_SOURCE,
            verbatimText: FEDERAL_HC_ORDER3_RULE15_TEXT,
            summary:
                'A writ is valid for service for TWELVE MONTHS from issue; where it has not been served, the Court may extend validity from time to time for periods not exceeding six months at any one time.',
        },
        'writ-renewal': {
            title: 'Renewals of an originating writ — two, with a two-year cap',
            provision: 'Order 3 Rule 17',
            verification: 'verified',
            source: LEARNEDSILK_FHC_SOURCE,
            verbatimText: FEDERAL_HC_ORDER3_RULE17_TEXT,
            summary:
                'At most TWO renewals, strictly for good cause and on prompt application; no originating process stays in force longer than TWO YEARS in total.',
        },
        'service': {
            title: 'Default mode of service of an originating process',
            provision: 'Order 3 Rule 31',
            verification: 'verified',
            source: LEARNEDSILK_FHC_SOURCE,
            verbatimText: FEDERAL_HC_ORDER3_RULE31_TEXT,
            summary: 'Personal service is the default; a defendant may accept service in writing through its legal practitioner (Order 3 Rule 28, same source).',
        },
        'addition-or-striking-out': {
            title: 'Application to add a party — motion accompaniments',
            provision: 'Order 9 Rule 15(1)-(2)',
            verification: 'instrument-identified',
            source: LEGAL500_JOINDER_SOURCE,
            summary:
                'The joinder/addition application must be accompanied by the pleading and supporting documents the rule prescribes (the same accompaniment scheme as Lagos, NICN and the FCT).',
            note:
                'Provision number identified from the cross-court comparison only. The FHC 2019 Arrangement of Orders places Orders 3-9 within "Form and Commencement of Action", which is consistent with an Order 9 parties provision — confirm the exact text against the 2019 instrument before filing.',
        },
    },

    'nicn': {
        'addition-or-striking-out': {
            title: 'Application to add a party — motion accompaniments',
            provision: 'Order 13 Rule 15(1)-(2)',
            verification: 'instrument-identified',
            source: LEGAL500_JOINDER_SOURCE,
            summary: 'The NICN follows the same accompaniment scheme for applications to add a party.',
            note:
                'Corroborated by the NICN (Civil Procedure) Rules 2017 full-text contents consulted this round (LearnedSilk), where Order 13 is the parties block. Confirm the exact text against the 2017 Rules and any practice directions before filing.',
        },
    },

    'fct-hc': {
        'addition-or-striking-out': {
            title: 'Application to add a party — motion accompaniments',
            provision: 'Order 13 Rule 19(1)-(2)',
            verification: 'instrument-identified',
            source: LEGAL500_JOINDER_SOURCE,
            summary: 'The accompaniment scheme applies; the source cites the SAME numbering (Order 13 Rule 19) for the 2018 Rules and for the 2025 Rules.',
            note:
                'The 2025 Rules commenced on 3 March 2025 and replaced the 2018 Rules (same source). Confirm Order 13 Rule 19 against the 2025 instrument before citing it in a filed process.',
        },
    },
};

/** Topics this programme has NOT verified for any court yet — the honest gap list. */
export const UNVERIFIED_TOPICS = [
    'third-party proceedings (per-court provision)',
    'substitution of parties (per-court provision)',
    'continuation after death (per-court provision)',
    'representation under disability (per-court provision)',
    'correction of party name/description (per-court provision)',
    'intervention (per-court provision)',
    'appearance window and defence window (per-court provision)',
    'case management / pre-trial conference triggers (per-court provision)',
];

export function provisionFor(courtId: string, topic: string): ProvisionEntry | undefined {
    return COURT_PROVISIONS[courtId]?.[topic];
}

export default { COURT_PROVISIONS, provisionFor, UNVERIFIED_TOPICS };

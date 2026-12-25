/**
 * ─── Nigerian Legal Nomenclature Matrix (ROUND 49, owner spec 2026-12-03) ───
 *
 * Dynamically adapts the New Matter form (party labels, Firm Reps toggles,
 * quick-add suggestions and placeholders) to the matter type / court /
 * originating process the user selected — following Nigerian civil and
 * criminal procedure nomenclature (ACJA/ACJL practice for criminal matters):
 *
 *  • Criminal:        Prosecution / Complainant  vs  Defendants
 *                     (Firm Reps defaults to Defendants — private firms
 *                     typically defend; quick-add prosecution presets:
 *                     Commissioner of Police, State/AG, FRN, private
 *                     complainant. Originating process: Charge Sheet /
 *                     Information.)
 *  • Civil:           Claimants vs Defendants (Writ of Summons).
 *  • Matrimonial /
 *    Petition:        Petitioners vs Respondents (Petition).
 *  • Application /
 *    Fundamental Rights / Judicial Review:  Applicants vs Respondents
 *                     (Originating Motion / Originating Summons).
 *  • Appellate:       Appellants vs Respondents (Notice of Appeal).
 *
 * NOTE (AGENTS.md rule 2): these are court-usage LABELS and document NAMES
 * only — no statutory periods, sections or figures are invented here.
 *
 * Pure module: no React, no Convex imports — fully unit-testable.
 */

export type MatterFamily =
    | 'criminal'
    | 'civil'
    | 'matrimonial'
    | 'application'
    | 'appellate';

export interface MatterNomenclature {
    family: MatterFamily;
    /** Canonical role string stored on a party of the initiating side. */
    sideARole: string;
    /** Section header / Firm-Reps button text for the initiating side. */
    sideAPlural: string;
    /** Canonical role string stored on a party of the responding side. */
    sideBRole: string;
    /** Section header / Firm-Reps button text for the responding side. */
    sideBPlural: string;
    /** Firm Reps default for this family ('A' = initiating side, 'B' = responding side). */
    defaultFirmReps: 'A' | 'B';
    /** Firm-Reps toggle values, [initiating, responding]. */
    firmRepsOptions: [string, string];
    /** Placeholder for the Originating Process input. */
    originatingProcessPlaceholder: string;
    /** Placeholder for the Court Room input. */
    courtRoomPlaceholder: string;
    /** Optional helper note under the Firm Reps row. */
    firmRepsHint?: string;
    /** One-tap quick-add party-name suggestions for the initiating side. */
    sideAPresets?: string[];
    /** True when the initiating side is the prosecution side of a criminal cause. */
    isCriminal: boolean;
}

/** Criminal prosecution presets — common Nigerian prosecuting parties. */
export const CRIMINAL_PROSECUTION_PRESETS: readonly string[] = [
    'Commissioner of Police',
    'State / Attorney-General',
    'Federal Republic of Nigeria (FRN)',
    'Private Complainant / Prosecutor',
];

const has = (haystack: string | undefined | null, needle: string): boolean =>
    !!haystack && haystack.toLowerCase().includes(needle);

/**
 * Classify the matter family from the matter type, court and (if already
 * entered) originating process. The most specific statutory signal wins:
 * a Charge Sheet implies criminal even under a generic matter type, a
 * Notice of Appeal implies appellate, an Originating Motion/Summons implies
 * an application, a Petition implies the petition family.
 */
export function classifyMatterFamily(
    matterType: string | undefined | null,
    court: string | undefined | null,
    originatingProcess?: string | undefined | null
): MatterFamily {
    const type = (matterType || '').toLowerCase();
    const proc = (originatingProcess || '').toLowerCase();
    const ct = (court || '').toLowerCase();

    // ROUND 57 (owner spec 2026-12-09): the COURT is the strongest appellate
    // signal and outranks every other family check — a matter filed at the
    // Court of Appeal or the Supreme Court is appellate (Appellant vs
    // Respondent) even when the matter type is a trial-level name ("Civil
    // Litigation", "Criminal Defence"…). Checked BEFORE criminal so a
    // criminal appeal is not relabelled Prosecution/Complainant.
    if (ct.includes('court of appeal') || ct.includes('supreme court')) {
        return 'appellate';
    }

    // 1. Criminal — matter type text, charge-sheet/information process, or a
    //    criminal-named matter type (e.g. "Criminal Defence/Litigation").
    if (
        type.includes('criminal') ||
        type.includes('criminal defence') ||
        type.includes('criminal defense') ||
        proc.includes('charge sheet') ||
        proc.includes('charge no') ||
        proc.includes('information') ||
        ct.includes('magistrate') && (type.includes('defen') || type.includes('prosecut'))
    ) {
        return 'criminal';
    }

    // 2. Appellate — Notice of Appeal / Cross-Appeal / appeal-ish types.
    if (
        proc.includes('appeal') ||
        type.includes('appeal') ||
        type.includes('appellate')
    ) {
        return 'appellate';
    }

    // 3. Application — Originating Motion / Originating Summons / judicial
    //    review / fundamental rights (enforcement) matters.
    if (
        proc.includes('originating motion') ||
        proc.includes('originating summons') ||
        proc.includes('judicial review') ||
        proc.includes('fundamental rights') ||
        proc.includes('enforcement of rights') ||
        type.includes('fundamental rights') ||
        type.includes('judicial review') ||
        type.includes('human rights') ||
        type.includes('enforcement')
    ) {
        return 'application';
    }

    // 4. Matrimonial / Petition — family/matrimonial types and Petitions.
    if (
        type.includes('family') ||
        type.includes('matrimonial') ||
        type.includes('divorce') ||
        type.includes('custody') ||
        proc.includes('petition') ||
        type.includes('petition')
    ) {
        return 'matrimonial';
    }

    // 5. Default — general civil litigation.
    return 'civil';
}

/**
 * Resolve the full nomenclature for the current form state. Callers re-run
 * this on every matter-type / court / originating-process change so labels,
 * toggles and placeholders follow the user's selection with no stale text.
 */
export function matterNomenclatureFor(
    matterType: string | undefined | null,
    court: string | undefined | null,
    originatingProcess?: string | undefined | null
): MatterNomenclature {
    const family = classifyMatterFamily(matterType, court, originatingProcess);

    switch (family) {
        case 'criminal':
            return {
                family,
                sideARole: 'Prosecution / Complainant',
                sideAPlural: 'Prosecution / Complainant',
                sideBRole: 'Defendant',
                sideBPlural: 'Defendants',
                // Private firms defend; a prosecutor can still flip the toggle.
                defaultFirmReps: 'B',
                firmRepsOptions: ['Prosecution / Complainant', 'Defendant'],
                originatingProcessPlaceholder: 'e.g. Charge Sheet / Information',
                courtRoomPlaceholder: 'e.g. Court 4, Floor 1',
                firmRepsHint: 'Representing the defendant / accused',
                sideAPresets: [...CRIMINAL_PROSECUTION_PRESETS],
                isCriminal: true,
            };
        case 'matrimonial':
            return {
                family,
                sideARole: 'Petitioner',
                sideAPlural: 'Petitioners',
                sideBRole: 'Respondent',
                sideBPlural: 'Respondents',
                defaultFirmReps: 'A',
                firmRepsOptions: ['Petitioner', 'Respondent'],
                originatingProcessPlaceholder: 'e.g. Petition (e.g. Divorce Petition)',
                courtRoomPlaceholder: 'e.g. Court 4, Floor 1',
                isCriminal: false,
            };
        case 'application':
            return {
                family,
                sideARole: 'Applicant',
                sideAPlural: 'Applicants',
                sideBRole: 'Respondent',
                sideBPlural: 'Respondents',
                defaultFirmReps: 'A',
                firmRepsOptions: ['Applicant', 'Respondent'],
                originatingProcessPlaceholder: 'e.g. Originating Motion / Originating Summons',
                courtRoomPlaceholder: 'e.g. Court 4, Floor 1',
                isCriminal: false,
            };
        case 'appellate':
            return {
                family,
                sideARole: 'Appellant',
                sideAPlural: 'Appellants',
                sideBRole: 'Respondent',
                sideBPlural: 'Respondents',
                defaultFirmReps: 'A',
                firmRepsOptions: ['Appellant', 'Respondent'],
                originatingProcessPlaceholder: 'e.g. Notice of Appeal',
                courtRoomPlaceholder: 'e.g. Court 5',
                isCriminal: false,
            };
        case 'civil':
        default:
            return {
                family: 'civil',
                sideARole: 'Claimant',
                sideAPlural: 'Claimants',
                sideBRole: 'Defendant',
                sideBPlural: 'Defendants',
                defaultFirmReps: 'A',
                firmRepsOptions: ['Claimant', 'Defendant'],
                originatingProcessPlaceholder: 'e.g. Writ of Summons',
                courtRoomPlaceholder: 'e.g. Court 4, Floor 1',
                isCriminal: false,
            };
    }
}

/**
 * Map a stored firmRepresentingRole back onto the binary side the form uses
 * ('A' initiating side, 'B' responding side). Side-B labels: Defendant,
 * Respondent, Co-Defendant — everything else (Claimant, Petitioner,
 * Applicant, Appellant, "Prosecution / Complainant", Complainant,
 * Prosecution) is the initiating side.
 */
export function firmRepresentingSide(storedRole: string | undefined | null): 'A' | 'B' {
    const role = (storedRole || '').trim();
    if (['Defendant', 'Respondent', 'Co-Defendant'].includes(role)) return 'B';
    return 'A';
}

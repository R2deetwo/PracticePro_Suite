/**
 * tenancyTerritory — territorial applicability of the Tenancy Law of Lagos
 * State 2011 (owner direction, 2026-12-27: "Preserve territorial checks for
 * Ikoyi, Victoria Island, Ikeja GRA and Apapa … Do not assume a location
 * name alone conclusively determines the applicable legal regime.
 * Distinguish a POSSIBLE exclusion from a CONFIRMED exclusion").
 *
 * THE VERIFIED LAW THIS MODULE ENCODES (checked 2026-12-27 against the
 * official Lagos State Ministry of Justice text of the Law):
 *
 *   Section 1(3): "The following areas: (i) Apapa; (ii) Ikeja GRA;
 *   (iii) Ikoyi; and (iv) Victoria Island are exempted from the application
 *   of this Law, however, the Governor may from time to time by Order
 *   published in the State Gazette extend the application of this Law to
 *   any such area."
 *
 * CONSEQUENCES THE ENGINE ENFORCES:
 *   · A name match in an address is a POSSIBLE exclusion — never a
 *     conclusion. Only counsel's verification converts it to CONFIRMED.
 *   · "Ikeja" alone is NOT an exempted area — only Ikeja GRA is. The
 *     matcher requires the GRA qualifier (including "G.R.A." shapes).
 *   · The Governor may have extended the Law to an exempted area by Order —
 *     so even a confirmed district name requires the Order question to be
 *     answered before the exclusion is treated as conclusive.
 *   · Outside Lagos the 2011 Law does not apply at all — the applicable
 *     state statute must be verified (the boundary tenancyNoticePeriods
 *     already draws: Lagos encoded, everything else requires verification).
 *
 * Pure module: no imports.
 */

// ─── The verified exemption ─────────────────────────────────────────────────

/** The four areas exempted by s. 1(3) of the Tenancy Law of Lagos State 2011. */
export const LAGOS_2011_EXEMPT_AREAS: readonly string[] = ['Apapa', 'Ikeja GRA', 'Ikoyi', 'Victoria Island'];

/** Verified citation for the exemption — printed on every assessment. */
export const LAGOS_2011_EXEMPTION_CITATION = 'Tenancy Law of Lagos State 2011, s. 1(3)';

/** Verified source of the exemption text. */
export const LAGOS_2011_EXEMPTION_SOURCE =
    'Tenancy Law of Lagos State 2011 — official text published by the Lagos State Ministry of Justice (lagosministryofjustice.org), verified 2026-12-27.';

/**
 * The Governor's-order caveat from s. 1(3): the exemption is not
 * necessarily the last word — an Order published in the State Gazette may
 * extend the Law to an exempted area. Every exclusion flow carries this
 * question in its verification checklist.
 */
export const LAGOS_2011_GOVERNOR_ORDER_CAVEAT =
    'The Governor may by Order published in the State Gazette extend the application of the Law to an exempted area (s. 1(3)) — check whether such an Order exists before treating the exclusion as conclusive.';

/** The exact verification checklist a POSSIBLE exclusion imposes. */
export const EXCLUSION_VERIFICATION_CHECKLIST: readonly string[] = [
    'Confirm the premises actually sit within the exempted district (a place-name match alone is not conclusive — verify the property address against the district boundaries).',
    'Confirm whether the Governor has extended the Law to the area by Order published in the State Gazette (s. 1(3) caveat).',
    'Identify and verify the legal regime that governs the premises if the Law does not apply (the pre-existing regime for the exempted areas must be verified from an authoritative source — never assumed).',
    'Have counsel confirm, on the record, whether the exemption applies to THIS tenancy before any notice period, deadline or drafting position is fixed.',
];

// ─── Detection ──────────────────────────────────────────────────────────────

/**
 * Match an exempt area in free text. Word-boundary matched on the AREA
 * names:
 *   · 'Apapa', 'Ikoyi', 'Victoria Island' — matched as whole words/phrases.
 *   · 'Ikeja GRA' — the GRA qualifier is REQUIRED (plain 'Ikeja' is a
 *     normal Lagos district the Law applies to; 'Ikeja GRA' is the exempted
 *     one). 'G.R.A.' / 'GRA' / 'Government Reservation Area' spellings all
 *     count when adjacent to 'Ikeja'.
 * Returns the canonical area name, or null when nothing matches.
 */
export function detectLagosExemptArea(addressText: string | null | undefined): string | null {
    const text = String(addressText || '');
    if (!text.trim()) return null;
    if (/\bikeja\b[\s,.]{0,3}(?:g\.?\s*r\.?\s*a\.?|government\s+reservation\s+area)\b/i.test(text)) return 'Ikeja GRA';
    if (/\bvictoria\s+island\b/i.test(text)) return 'Victoria Island';
    if (/\bikoyi\b/i.test(text)) return 'Ikoyi';
    if (/\bapapa\b/i.test(text)) return 'Apapa';
    return null;
}

// ─── Assessment ─────────────────────────────────────────────────────────────

export type TerritorialApplicability =
    | 'applicable'
    | 'possible_exclusion'
    | 'confirmed_exclusion'
    | 'outside_state'
    | 'state_unverified';

export interface TerritorialAssessment {
    /** The state the assessment ran for (normalised, or '' when unverified). */
    state: string;
    /** The matched exempt-area name, or null. */
    area: string | null;
    applicability: TerritorialApplicability;
    /** Verified citation the assessment rests on. */
    basis: string;
    /** True only when counsel has confirmed the exclusion for THIS tenancy. */
    confirmedByCounsel: boolean;
    /** The verification checklist when the applicability is not settled. */
    verificationRequired: string[];
    /** The human-facing conclusion the caller must surface verbatim. */
    note: string;
}

function isLagosState(state?: string | null): boolean {
    const s = String(state || '').trim().toLowerCase().replace(/\s+state$/, '');
    return s === 'lagos' || s === 'ng-la';
}

/**
 * Assess whether the Tenancy Law of Lagos State 2011 applies to a tenancy.
 *
 *  · state missing            → 'state_unverified' (identify the state first).
 *  · state not Lagos          → 'outside_state' (the Law does not apply; the
 *    state's own statute must be verified — never assumed).
 *  · Lagos, no name match     → 'applicable' (baseline stands; note the s.1(3)
 *    exemption still needs counsel's eye when the address is ambiguous).
 *  · Lagos, name match, not
 *    counsel-confirmed        → 'possible_exclusion' + full verification
 *    checklist. This is deliberately NOT 'excluded'.
 *  · Lagos, name match,
 *    counsel-confirmed        → 'confirmed_exclusion' (the Law does not
 *    apply; the governing regime must still be identified and verified).
 */
export function assessTerritorialApplicability(input: {
    state?: string | null;
    address?: string | null;
    /** Counsel's explicit confirmation that the premises sit in an exempted area. */
    counselConfirmedExemption?: boolean;
}): TerritorialAssessment {
    const state = String(input.state || '').trim();
    const address = String(input.address || '');

    if (!state) {
        return {
            state: '',
            area: null,
            applicability: 'state_unverified',
            basis: LAGOS_2011_EXEMPTION_CITATION,
            confirmedByCounsel: false,
            verificationRequired: [
                'Identify the state where the premises are located — the applicable tenancy statute is state-specific.',
            ],
            note: 'The state is not established; no statutory applicability can be assessed yet.',
        };
    }

    if (!isLagosState(state)) {
        return {
            state,
            area: null,
            applicability: 'outside_state',
            basis: LAGOS_2011_EXEMPTION_CITATION,
            confirmedByCounsel: false,
            verificationRequired: [
                `Verify the tenancy/recovery-of-premises statute that governs "${state}" from an authoritative source before fixing any notice period or deadline — the Tenancy Law of Lagos State 2011 does not apply there.`,
            ],
            note: `"${state}" is outside the Tenancy Law of Lagos State 2011 — the Law does not apply there. Its own Recovery of Premises / tenancy law governs and must be verified — never filled from memory.`,
        };
    }

    const area = detectLagosExemptArea(address);
    if (!area) {
        return {
            state,
            area: null,
            applicability: 'applicable',
            basis: LAGOS_2011_EXEMPTION_CITATION,
            confirmedByCounsel: false,
            verificationRequired: [],
            note: 'No exempted-area name was detected in the address, so the Tenancy Law of Lagos State 2011 applies as the baseline. If counsel knows the premises fall within an exempted district, record the confirmation — the address text alone cannot conclusively settle applicability.',
        };
    }

    if (input.counselConfirmedExemption === true) {
        return {
            state,
            area,
            applicability: 'confirmed_exclusion',
            basis: LAGOS_2011_EXEMPTION_CITATION,
            confirmedByCounsel: true,
            verificationRequired: [
                `Identify and verify the legal regime that governs the premises now that the 2011 Law does not apply (${area}) — never assumed.`,
                LAGOS_2011_GOVERNOR_ORDER_CAVEAT,
            ],
            note: `Counsel confirmed the premises sit in ${area} — an area exempted by ${LAGOS_2011_EXEMPTION_CITATION}. The 2011 Law does NOT apply to this tenancy; the governing regime must be identified and verified before any period or deadline is computed.`,
        };
    }

    return {
        state,
        area,
        applicability: 'possible_exclusion',
        basis: LAGOS_2011_EXEMPTION_CITATION,
        confirmedByCounsel: false,
        verificationRequired: [...EXCLUSION_VERIFICATION_CHECKLIST],
        note: `The address mentions ${area} — one of the areas exempted by ${LAGOS_2011_EXEMPTION_CITATION}. This is a POSSIBLE exclusion, not a confirmed one: counsel must verify the premises' location, the Governor's-Order caveat, and the governing regime before any notice period, deadline or drafting position is fixed.`,
    };
}

/**
 * Gate for downstream computation: when the territorial applicability is not
 * settled ('possible_exclusion', 'confirmed_exclusion', 'outside_state',
 * 'state_unverified'), no 2011-based deadline may be computed. Returns null
 * when computation may proceed, or the refusal reasons.
 */
export function territorialRefusals(assessment: TerritorialAssessment): string[] | null {
    if (assessment.applicability === 'applicable') return null;
    const refusals = [
        `No deadline computed — territorial applicability is not settled (${assessment.applicability}).`,
        assessment.note,
    ];
    return [...refusals, ...assessment.verificationRequired];
}

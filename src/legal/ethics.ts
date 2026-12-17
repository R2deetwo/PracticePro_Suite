/**
 * legal/ethics.ts — the professional-ethics gate (Master Blueprint CHUNK
 * 2.5, 2026-12-17): deterministic checks the app runs before a court
 * filing or client-facing document leaves the building. Nothing here
 * replaces counsel's judgement; every verdict carries the governing rule
 * so the lawyer decides with the rule in front of them.
 *
 * Encoded framework (owner-grounded brief, 2026-12):
 *   - NBA Stamp & Seal: court processes must carry the lawyer's NBA
 *     stamp and seal — the gate REFUSES to mark a filing ready without it.
 *   - NIN: the firm's regulatory/identity records require the lawyer's
 *     National Identification Number on file (NBA mandatory NIN
 *     verification).
 *   - CPD: a minimum of 5 CPD hours per year to remain on the roll in
 *     good standing — tracked, surfaced, never fabricated.
 */

export const ETHICS_SOURCES = {
  stampSeal: {
    sourceName: 'NBA professional practice requirements',
    sourceReference: 'Court processes carry the lawyer\u2019s NBA stamp and seal (Blueprint rule: filing readiness hard-gated on the stamp)',
  },
  nin: {
    sourceName: 'NBA mandatory NIN verification',
    sourceReference: 'The lawyer\u2019s National Identification Number is on file with the firm\u2019s regulatory records',
  },
  cpd: {
    sourceName: 'NBA CPD requirements',
    sourceReference: 'Minimum 5 CPD hours per professional year, tracked by the firm',
  },
} as const;

export const CPD_MINIMUM_HOURS_PER_YEAR = 5;

export interface LawyerComplianceInput {
  lawyerName: string;
  /** Does the firm hold the lawyer's NBA stamp & seal on record? */
  hasStampAndSeal: boolean;
  /** Is the lawyer's NIN on file? */
  hasNinOnFile: boolean;
  /** CPD hours logged in the current professional year. */
  cpdHoursThisYear: number;
}

export interface LawyerComplianceVerdict {
  lawyerName: string;
  readyToFiling: boolean;
  blockers: Array<{ rule: string; detail: string; source: string }>;
  advisories: Array<{ rule: string; detail: string; source: string }>;
  source: typeof ETHICS_SOURCES;
}

/**
 * Filing-readiness gate for one lawyer. `readyToFiling` is TRUE only
 * when every hard blocker (stamp & seal, NIN) passes; CPD shortfall is
 * an advisory (it bars good standing over time, not today's filing —
 * counsel decides with the rule).
 */
export function checkLawyerFilingCompliance(input: LawyerComplianceInput): LawyerComplianceVerdict {
  const blockers: LawyerComplianceVerdict['blockers'] = [];
  const advisories: LawyerComplianceVerdict['advisories'] = [];

  if (!input.hasStampAndSeal) {
    blockers.push({
      rule: 'NBA Stamp & Seal',
      detail: `No NBA stamp and seal on record for ${input.lawyerName}. The app will not mark a court process filing-ready until it is recorded.`,
      source: ETHICS_SOURCES.stampSeal.sourceReference,
    });
  }
  if (!input.hasNinOnFile) {
    blockers.push({
      rule: 'NIN on file',
      detail: `${input.lawyerName}'s National Identification Number is not on file — NBA mandatory NIN verification.`,
      source: ETHICS_SOURCES.nin.sourceReference,
    });
  }
  if (!Number.isFinite(input.cpdHoursThisYear) || input.cpdHoursThisYear < 0) {
    throw new Error('CPD hours must be a non-negative number.');
  }
  if (input.cpdHoursThisYear < CPD_MINIMUM_HOURS_PER_YEAR) {
    advisories.push({
      rule: 'CPD',
      detail: `${input.cpdHoursThisYear} of the ${CPD_MINIMUM_HOURS_PER_YEAR} CPD hours logged this professional year — top up to remain in good standing.`,
      source: ETHICS_SOURCES.cpd.sourceReference,
    });
  }

  return {
    lawyerName: input.lawyerName,
    readyToFiling: blockers.length === 0,
    blockers,
    advisories,
    source: ETHICS_SOURCES,
  };
}

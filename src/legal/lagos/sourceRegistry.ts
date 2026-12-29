/**
 * src/legal/lagos/sourceRegistry.ts — Authoritative Legal Source Management
 * for Lagos Civil Procedure Intelligence (ALOA X).
 *
 * Implements:
 *   1. Five-tier legal source hierarchy (legislation/gazettes -> commentary).
 *   2. Deterministic review & approval state machine:
 *      DETECTED -> UNDER_REVIEW -> VERIFIED_PENDING_APPROVAL -> ACTIVE
 *      with REJECTED / SUPERSEDED / ARCHIVED terminal/historical states.
 *   3. Deduplication by sourceId or (officialSourceUrl + fileHash).
 *   4. Effective-date, commencement, repeal, supersession & transitional
 *      applicability evaluation so pending matters are never blindly bound
 *      to future or repealed rules.
 *
 * Pure TypeScript — zero Convex/React/LLM imports; unit-testable under Node
 * and Vitest.
 */

export type SourceHierarchyLevel = 1 | 2 | 3 | 4 | 5;

export const SOURCE_HIERARCHY_LABELS: Record<SourceHierarchyLevel, string> = {
  1: 'Official legislation, gazettes, signed rules and amendments',
  2: 'Official court and government publications',
  3: 'Official institutional publications',
  4: 'Reputable legal databases and publishers',
  5: 'Legal commentary and professional publications',
};

export type SourceInstrumentType =
  | 'constitution'
  | 'statute'
  | 'rules_of_court'
  | 'practice_direction'
  | 'subsidiary_legislation'
  | 'court_notice'
  | 'administrative_guidance'
  | 'case_law'
  | 'commentary';

export type SourceReviewState =
  | 'DETECTED'
  | 'UNDER_REVIEW'
  | 'VERIFIED_PENDING_APPROVAL'
  | 'ACTIVE'
  | 'REJECTED'
  | 'SUPERSEDED'
  | 'ARCHIVED';

export const SOURCE_REVIEW_STATES: readonly SourceReviewState[] = [
  'DETECTED',
  'UNDER_REVIEW',
  'VERIFIED_PENDING_APPROVAL',
  'ACTIVE',
  'REJECTED',
  'SUPERSEDED',
  'ARCHIVED',
] as const;

export type SourceVerificationStatus = 'unverified' | 'corroborated' | 'verified_official';

export interface LegalSourceRecord {
  sourceId: string;
  instrumentTitle: string;
  instrumentType: SourceInstrumentType;
  issuingAuthority: string;
  hierarchyLevel: SourceHierarchyLevel;
  jurisdiction: 'NG-LA' | 'NG';
  applicableCourt: string;
  instrumentNumber?: string | null;
  publicationDate?: string | null;
  commencementDate?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  repealStatus: 'in_force' | 'amended' | 'repealed' | 'superseded' | 'unknown';
  repealDate?: string | null;
  supersessionDate?: string | null;
  transitionalProvisions?: string | null;
  officialSourceUrl: string;
  originalDocumentRef?: string | null;
  retrievalDate: string;
  fileHash: string;
  verificationStatus: SourceVerificationStatus;
  approvalStatus: SourceReviewState;
  reviewer?: string | null;
  version: number;
  relatedInstruments: string[];
  supersededSourceId?: string | null;
  authenticityNotes?: string | null;
  domainFolderKey: string;
  bindingInstrument: boolean;
}

const VALID_TRANSITIONS: Record<SourceReviewState, readonly SourceReviewState[]> = {
  DETECTED: ['UNDER_REVIEW', 'REJECTED', 'ARCHIVED'],
  UNDER_REVIEW: ['VERIFIED_PENDING_APPROVAL', 'REJECTED', 'ARCHIVED'],
  VERIFIED_PENDING_APPROVAL: ['ACTIVE', 'UNDER_REVIEW', 'REJECTED'],
  ACTIVE: ['SUPERSEDED', 'ARCHIVED'],
  REJECTED: ['UNDER_REVIEW', 'ARCHIVED'],
  SUPERSEDED: ['ARCHIVED'],
  ARCHIVED: [],
};

/**
 * Only tiers 1-3 (official legislation, official court/gov publications,
 * official institutional publications) may become ACTIVE legal authorities.
 * Tiers 4-5 (third-party databases & commentary) are non-authoritative
 * supporting references and cannot be promoted to ACTIVE.
 */
export function canBecomeActiveAuthority(source: Pick<LegalSourceRecord, 'hierarchyLevel' | 'verificationStatus'>): {
  allowed: boolean;
  reason?: string;
} {
  if (source.hierarchyLevel > 3) {
    return {
      allowed: false,
      reason: `Hierarchy level ${source.hierarchyLevel} (${SOURCE_HIERARCHY_LABELS[source.hierarchyLevel]}) cannot become an ACTIVE primary legal authority.`,
    };
  }
  if (source.verificationStatus !== 'verified_official') {
    return {
      allowed: false,
      reason: 'Source must have verificationStatus "verified_official" before activation.',
    };
  }
  return { allowed: true };
}

export function transitionSourceState(
  source: LegalSourceRecord,
  nextState: SourceReviewState,
  actor: string,
  note?: string,
): LegalSourceRecord {
  const allowedNext = VALID_TRANSITIONS[source.approvalStatus];
  if (!allowedNext.includes(nextState)) {
    throw new Error(`Invalid source state transition: ${source.approvalStatus} -> ${nextState}`);
  }
  if (!actor || !actor.trim()) {
    throw new Error('Reviewer/approver identity is required for source state transitions.');
  }
  if (nextState === 'ACTIVE') {
    const check = canBecomeActiveAuthority(source);
    if (!check.allowed) {
      throw new Error(check.reason);
    }
  }
  return {
    ...source,
    approvalStatus: nextState,
    reviewer: actor.trim(),
    authenticityNotes: note ? `${source.authenticityNotes ? `${source.authenticityNotes} | ` : ''}${note}` : source.authenticityNotes,
  };
}

export interface UpsertSourceOutcome {
  action: 'deduplicated_noop' | 'created_initial' | 'created_new_version';
  record: LegalSourceRecord;
  supersededRecord?: LegalSourceRecord;
}

/**
 * Registers or versions a legal source without creating duplicate rows when the
 * exact same document (URL + fileHash) is re-retrieved. When the fileHash
 * changes for an existing sourceId or URL, creates version + 1 in DETECTED
 * state so it never silently becomes ACTIVE.
 */
export function registerOrUpdateSource(
  existingRecords: readonly LegalSourceRecord[],
  incoming: Omit<LegalSourceRecord, 'version' | 'approvalStatus' | 'verificationStatus'> & {
    verificationStatus?: SourceVerificationStatus;
  },
): UpsertSourceOutcome {
  const exactMatch = existingRecords.find(
    (r) =>
      (r.sourceId === incoming.sourceId || r.officialSourceUrl === incoming.officialSourceUrl) &&
      r.fileHash === incoming.fileHash,
  );
  if (exactMatch) {
    return { action: 'deduplicated_noop', record: exactMatch };
  }

  const family = existingRecords
    .filter((r) => r.sourceId === incoming.sourceId || r.officialSourceUrl === incoming.officialSourceUrl)
    .sort((a, b) => b.version - a.version);

  const latest = family[0];
  if (!latest) {
    const record: LegalSourceRecord = {
      ...incoming,
      version: 1,
      verificationStatus: incoming.verificationStatus ?? 'unverified',
      approvalStatus: 'DETECTED',
    };
    return { action: 'created_initial', record };
  }

  const nextVersion: LegalSourceRecord = {
    ...incoming,
    sourceId: `${latest.sourceId.replace(/@v\d+$/, '')}@v${latest.version + 1}`,
    version: latest.version + 1,
    supersededSourceId: latest.sourceId,
    verificationStatus: incoming.verificationStatus ?? 'unverified',
    approvalStatus: 'DETECTED',
  };

  return {
    action: 'created_new_version',
    record: nextVersion,
    supersededRecord: latest,
  };
}

export interface ApplicabilityResult {
  applicable: boolean;
  reason: string;
  transitionalNote?: string | null;
}

/**
 * Evaluates whether a source applies on a given procedural event date
 * (YYYY-MM-DD), respecting commencement, effectiveFrom/To, repeal,
 * supersession, and transitional provisions.
 */
export function isSourceApplicableOnDate(
  source: LegalSourceRecord,
  eventDateISO: string,
): ApplicabilityResult {
  if (source.approvalStatus !== 'ACTIVE' && source.approvalStatus !== 'SUPERSEDED') {
    return {
      applicable: false,
      reason: `Source "${source.instrumentTitle}" is in ${source.approvalStatus} state and is not an active legal authority.`,
    };
  }
  const start = source.effectiveFrom || source.commencementDate;
  if (start && eventDateISO < start) {
    return {
      applicable: false,
      reason: `Event date ${eventDateISO} precedes effective date ${start}.`,
      transitionalNote: source.transitionalProvisions ?? null,
    };
  }
  const end = source.effectiveTo || source.repealDate || source.supersessionDate;
  if (end && eventDateISO >= end) {
    return {
      applicable: false,
      reason: `Source ceased to apply on ${end} (event date ${eventDateISO}).`,
      transitionalNote: source.transitionalProvisions ?? null,
    };
  }
  return {
    applicable: true,
    reason: `Source is applicable on ${eventDateISO}.`,
    transitionalNote: source.transitionalProvisions ?? null,
  };
}

/**
 * Curated priority source register for Lagos Civil Procedure.
 * Note: Only instruments whose rules/citations are verified in this repository
 * carry `verified_official` / `ACTIVE`; instruments awaiting full-text acquisition
 * or gazette confirmation stay honestly in `DETECTED` or `VERIFIED_PENDING_APPROVAL`.
 */
export const LAGOS_PRIORITY_SOURCES: readonly LegalSourceRecord[] = [
  {
    sourceId: 'ng-la-hcls-cpr-2019',
    instrumentTitle: 'High Court of Lagos State (Civil Procedure) Rules 2019',
    instrumentType: 'rules_of_court',
    issuingAuthority: 'Chief Judge of Lagos State',
    hierarchyLevel: 1,
    jurisdiction: 'NG-LA',
    applicableCourt: 'lagos-hc',
    publicationDate: '2019-01-31',
    commencementDate: '2019-01-31',
    effectiveFrom: '2019-01-31',
    repealStatus: 'in_force',
    transitionalProvisions: 'Repeals the High Court of Lagos State (Civil Procedure) Rules 2012; pending actions transition subject to Order 1 saving/transitional directions.',
    officialSourceUrl: 'https://lagosjudiciary.gov.ng',
    retrievalDate: '2026-12-29',
    fileHash: 'catalog-seed-hcls-cpr-2019',
    verificationStatus: 'corroborated',
    approvalStatus: 'VERIFIED_PENDING_APPROVAL',
    version: 1,
    relatedInstruments: ['ng-la-hc-law', 'ng-la-pd-pre-action-2019', 'ng-fed-scpa-2004'],
    authenticityNotes: 'Order 17 Rule 1(2) (42-day defence) and Order 15 Rule 17(1)-(2) (joinder) corroborated in repo; full gazette text queued for verification.',
    domainFolderKey: 'lagos-cp-01-high-court-civil-procedure',
    bindingInstrument: true,
  },
  {
    sourceId: 'ng-la-pd-backlog-fasttrack-efiling',
    instrumentTitle: 'Lagos State Practice Directions (Pre-Action Protocol, Fast Track, E-Filing & Backlog)',
    instrumentType: 'practice_direction',
    issuingAuthority: 'Chief Judge of Lagos State',
    hierarchyLevel: 2,
    jurisdiction: 'NG-LA',
    applicableCourt: 'lagos-hc',
    repealStatus: 'unknown',
    officialSourceUrl: 'https://lagosjudiciary.gov.ng/practice-directions',
    retrievalDate: '2026-12-29',
    fileHash: 'catalog-seed-lagos-pd',
    verificationStatus: 'unverified',
    approvalStatus: 'DETECTED',
    version: 1,
    relatedInstruments: ['ng-la-hcls-cpr-2019'],
    authenticityNotes: 'Queued for official Lagos Judiciary retrieval and distinction from administrative notices.',
    domainFolderKey: 'lagos-cp-02-practice-directions',
    bindingInstrument: true,
  },
  {
    sourceId: 'ng-la-magistrates-cpr-2009',
    instrumentTitle: 'Magistrates’ Courts Law of Lagos State & Magistrates’ Courts (Civil Procedure) Rules 2009',
    instrumentType: 'rules_of_court',
    issuingAuthority: 'Lagos State House of Assembly / Chief Judge of Lagos State',
    hierarchyLevel: 1,
    jurisdiction: 'NG-LA',
    applicableCourt: 'lagos-mc',
    commencementDate: '2009-01-01',
    effectiveFrom: '2009-01-01',
    repealStatus: 'in_force',
    officialSourceUrl: 'https://laws.lagosstate.gov.ng',
    retrievalDate: '2026-12-29',
    fileHash: 'catalog-seed-lagos-mc-2009',
    verificationStatus: 'unverified',
    approvalStatus: 'DETECTED',
    version: 1,
    relatedInstruments: ['ng-la-hcls-cpr-2019'],
    authenticityNotes: 'Monetary ceiling and subsequent amendments must be verified from official Lagos State Law Reform Commission text.',
    domainFolderKey: 'lagos-cp-03-magistrates-courts',
    bindingInstrument: true,
  },
  {
    sourceId: 'ng-fed-scpa-2004',
    instrumentTitle: 'Sheriffs and Civil Process Act (Cap. S6 LFN 2004) & Judgments (Enforcement) Rules',
    instrumentType: 'statute',
    issuingAuthority: 'National Assembly (Federal)',
    hierarchyLevel: 1,
    jurisdiction: 'NG',
    applicableCourt: 'all',
    instrumentNumber: 'Cap. S6 LFN 2004',
    repealStatus: 'in_force',
    officialSourceUrl: 'https://placng.org/lawsofnigeria/laws/S6.pdf',
    retrievalDate: '2026-12-29',
    fileHash: 'catalog-seed-scpa-s6',
    verificationStatus: 'verified_official',
    approvalStatus: 'ACTIVE',
    reviewer: 'system:verified-repo-corpus',
    version: 1,
    relatedInstruments: ['ng-la-hcls-cpr-2019'],
    authenticityNotes: 'Federal enactment governing inter-state service (ss. 96-99) and judgment enforcement (FiFa, Garnishee, Committal, Judgment Summons) in Lagos.',
    domainFolderKey: 'lagos-cp-04-sheriffs-and-civil-process',
    bindingInstrument: true,
  },
  {
    sourceId: 'ng-fed-cfrn-1999',
    instrumentTitle: 'Constitution of the Federal Republic of Nigeria 1999 (as altered)',
    instrumentType: 'constitution',
    issuingAuthority: 'National Assembly',
    hierarchyLevel: 1,
    jurisdiction: 'NG',
    applicableCourt: 'all',
    commencementDate: '1999-05-29',
    effectiveFrom: '1999-05-29',
    repealStatus: 'amended',
    officialSourceUrl: 'https://placng.org/i/wp-content/uploads/2023/05/Constitution-of-the-Federal-Republic-of-Nigeria-2023.pdf',
    retrievalDate: '2026-12-29',
    fileHash: 'catalog-seed-cfrn-1999',
    verificationStatus: 'verified_official',
    approvalStatus: 'ACTIVE',
    reviewer: 'system:verified-repo-corpus',
    version: 1,
    relatedInstruments: ['ng-la-hcls-cpr-2019', 'ng-fed-fhc-cpr-2019'],
    authenticityNotes: 'Sections 6(6), 251(1), and 254C govern subject-matter jurisdiction boundaries in Lagos.',
    domainFolderKey: 'lagos-cp-00-governance-and-source-registry',
    bindingInstrument: true,
  },
  {
    sourceId: 'ng-fed-evidence-act-2011-2023',
    instrumentTitle: 'Evidence Act 2011 (as amended by Evidence (Amendment) Act 2023)',
    instrumentType: 'statute',
    issuingAuthority: 'National Assembly',
    hierarchyLevel: 1,
    jurisdiction: 'NG',
    applicableCourt: 'all',
    commencementDate: '2011-06-03',
    effectiveFrom: '2023-06-12',
    repealStatus: 'amended',
    officialSourceUrl: 'https://placng.org/lawsofnigeria/laws/E14.pdf',
    retrievalDate: '2026-12-29',
    fileHash: 'catalog-seed-evidence-2011-2023',
    verificationStatus: 'verified_official',
    approvalStatus: 'ACTIVE',
    reviewer: 'system:verified-repo-corpus',
    version: 1,
    relatedInstruments: ['ng-la-hcls-cpr-2019'],
    authenticityNotes: 'Governs affidavits, oaths, electronic evidence (s. 84), and admissibility in Lagos civil proceedings.',
    domainFolderKey: 'lagos-cp-07-interlocutory-proceedings',
    bindingInstrument: true,
  },
  {
    sourceId: 'ng-la-limitation-law',
    instrumentTitle: 'Limitation Law of Lagos State (Cap. L84 Laws of Lagos State)',
    instrumentType: 'statute',
    issuingAuthority: 'Lagos State House of Assembly',
    hierarchyLevel: 1,
    jurisdiction: 'NG-LA',
    applicableCourt: 'lagos-hc',
    repealStatus: 'in_force',
    officialSourceUrl: 'https://laws.lagosstate.gov.ng',
    retrievalDate: '2026-12-29',
    fileHash: 'catalog-seed-lagos-limitation',
    verificationStatus: 'corroborated',
    approvalStatus: 'VERIFIED_PENDING_APPROVAL',
    version: 1,
    relatedInstruments: ['ng-la-hcls-cpr-2019'],
    authenticityNotes: 'Core contract/tort/land limitation periods encoded in limitationEngine.ts; full statutory text queued for official confirmation.',
    domainFolderKey: 'lagos-cp-14-deadlines-and-time-computation',
    bindingInstrument: true,
  },
] as const;

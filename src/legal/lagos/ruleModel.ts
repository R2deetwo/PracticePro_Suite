/**
 * src/legal/lagos/ruleModel.ts — Structured Legal Rule Model & Authority
 * Relationship Graph for Lagos Civil Procedure (ALOA X).
 *
 * Every procedural rule consulted by the deterministic engines is represented
 * in a structured, traceable record that separates verbatim legal text from
 * AI-generated commentary and links back to an authorityId in sourceRegistry.ts.
 *
 * Pure TypeScript — zero Convex/React/LLM imports.
 */

import type { SourceReviewState, SourceVerificationStatus } from './sourceRegistry.ts';

export type RuleType =
  | 'mandatory'
  | 'discretionary'
  | 'permissive'
  | 'prohibitory'
  | 'interpretative'
  | 'administrative_guidance';

export type AuthorityRelationType =
  | 'AMENDS'
  | 'REPEALS'
  | 'REPLACES'
  | 'SUPPLEMENTS'
  | 'INTERPRETS'
  | 'QUALIFIES'
  | 'IMPLEMENTS'
  | 'APPLIES_TO'
  | 'SUPERSEDES';

export interface DeadlineSpecification {
  periodValue: number;
  unit: 'days' | 'business_days' | 'months' | 'years';
  excludeFirstDay: boolean;
  shiftWeekendOrHolidayToNextBusinessDay: boolean;
  courtVacationExcluded?: boolean;
  extendableByCourt: boolean;
}

export interface StructuredLegalRule {
  authorityId: string;
  provisionId: string;
  jurisdiction: 'NG-LA' | 'NG';
  courtId: string;
  legalTopic: string;
  ruleType: RuleType;
  requirement: string;
  /** Verbatim statutory/rule text where verified; null when not yet quoted verbatim. */
  verbatimSourceText: string | null;
  /** Clearly separated explanatory note — never treated as primary law. */
  aiExplanation?: string | null;
  trigger: string;
  deadlineSpecification?: DeadlineSpecification | null;
  processTypes: string[];
  dependencies: string[];
  exceptions: string[];
  discretionaryPowers: string[];
  consequences: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  sourceReference: string;
  verificationStatus: SourceVerificationStatus;
  approvalStatus: SourceReviewState;
  version: number;
  relatedRules: string[];
  interpretationReferences: string[];
}

export interface AuthorityRelationship {
  fromId: string;
  relation: AuthorityRelationType;
  toId: string;
  note?: string;
}

export const LAGOS_AUTHORITY_RELATIONSHIPS: readonly AuthorityRelationship[] = [
  { fromId: 'ng-fed-cfrn-1999', relation: 'QUALIFIES', toId: 'ng-la-hcls-cpr-2019', note: 'Constitutional subject-matter jurisdiction (ss. 251, 254C) overrides state civil procedure rules.' },
  { fromId: 'ng-la-pd-backlog-fasttrack-efiling', relation: 'SUPPLEMENTS', toId: 'ng-la-hcls-cpr-2019', note: 'Practice directions supplement HCLS (CP) Rules 2019 on Fast Track, Pre-Action Protocol, and e-filing.' },
  { fromId: 'ng-fed-scpa-2004', relation: 'APPLIES_TO', toId: 'ng-la-hcls-cpr-2019', note: 'Governs inter-state service endorsements (ss. 96-99) and judgment execution in Lagos.' },
  { fromId: 'ng-fed-evidence-act-2011-2023', relation: 'APPLIES_TO', toId: 'ng-la-hcls-cpr-2019', note: 'Governs affidavits, oaths, and admissibility of electronic evidence.' },
];

export const LAGOS_STRUCTURED_RULES: readonly StructuredLegalRule[] = [
  {
    authorityId: 'ng-fed-cfrn-1999',
    provisionId: 'cfrn-1999-s251-1',
    jurisdiction: 'NG',
    courtId: 'federal-hc',
    legalTopic: 'jurisdiction_federal_exclusive',
    ruleType: 'mandatory',
    requirement: 'Federal High Court exercises exclusive civil jurisdiction over enumerated federal subject matters (taxation, banking, admiralty, IP, CAMA companies, aviation, customs).',
    verbatimSourceText: null,
    trigger: 'filing_originating_process',
    processTypes: ['writ_of_summons', 'originating_summons', 'originating_motion'],
    dependencies: [],
    exceptions: ['Simple banker-customer disputes outside s. 251(1)(d) proviso'],
    discretionaryPowers: [],
    consequences: 'Proceedings commenced in the Lagos State High Court on an exclusive FHC head are liable to be struck out for want of jurisdiction.',
    effectiveFrom: '1999-05-29',
    sourceReference: 'Constitution of the Federal Republic of Nigeria 1999 (as altered), s. 251(1)',
    verificationStatus: 'verified_official',
    approvalStatus: 'ACTIVE',
    version: 1,
    relatedRules: ['cfrn-1999-s254c', 'cfrn-1999-s6-6'],
    interpretationReferences: [],
  },
  {
    authorityId: 'ng-fed-cfrn-1999',
    provisionId: 'cfrn-1999-s254c',
    jurisdiction: 'NG',
    courtId: 'nicn',
    legalTopic: 'jurisdiction_labour_exclusive',
    ruleType: 'mandatory',
    requirement: 'National Industrial Court of Nigeria exercises exclusive civil jurisdiction over labour, employment, trade union, and workplace disputes.',
    verbatimSourceText: null,
    trigger: 'filing_originating_process',
    processTypes: ['complaint', 'originating_summons'],
    dependencies: [],
    exceptions: [],
    discretionaryPowers: [],
    consequences: 'Employment claims filed in Lagos State High Court are liable to be struck out for want of jurisdiction.',
    effectiveFrom: '2011-03-04',
    sourceReference: 'Constitution of the Federal Republic of Nigeria 1999 (Third Alteration), s. 254C',
    verificationStatus: 'verified_official',
    approvalStatus: 'ACTIVE',
    version: 1,
    relatedRules: ['cfrn-1999-s251-1'],
    interpretationReferences: [],
  },
  {
    authorityId: 'ng-la-hcls-cpr-2019',
    provisionId: 'lagos-hcls-2019-o17-r1-2',
    jurisdiction: 'NG-LA',
    courtId: 'lagos-hc',
    legalTopic: 'defence_filing_window',
    ruleType: 'mandatory',
    requirement: 'Defendant must file Statement of Defence (with set-off or counterclaim and frontloaded documents) within 42 days after service of originating process.',
    verbatimSourceText: null,
    trigger: 'service_of_originating_process',
    deadlineSpecification: {
      periodValue: 42,
      unit: 'days',
      excludeFirstDay: true,
      shiftWeekendOrHolidayToNextBusinessDay: true,
      extendableByCourt: true,
    },
    processTypes: ['statement_of_defence', 'statement_of_defence_and_counterclaim'],
    dependencies: ['service_of_originating_process'],
    exceptions: ['Extension of time granted by order of Court on motion on notice'],
    discretionaryPowers: ['Court may extend time upon terms as to costs'],
    consequences: 'Default exposes defendant to default judgment or strike-out of out-of-time defence absent leave.',
    effectiveFrom: '2019-01-31',
    sourceReference: 'Order 17 Rule 1(2), High Court of Lagos State (Civil Procedure) Rules 2019',
    verificationStatus: 'corroborated',
    approvalStatus: 'ACTIVE',
    version: 1,
    relatedRules: ['lagos-hcls-2019-o15-r17'],
    interpretationReferences: [],
  },
  {
    authorityId: 'ng-la-hcls-cpr-2019',
    provisionId: 'lagos-hcls-2019-o15-r17',
    jurisdiction: 'NG-LA',
    courtId: 'lagos-hc',
    legalTopic: 'joinder_of_parties',
    ruleType: 'mandatory',
    requirement: 'Application to add a claimant or defendant is made by motion on notice accompanied by the statement of claim/defence, all intended exhibits, and witness depositions.',
    verbatimSourceText: null,
    trigger: 'interlocutory_joinder_application',
    processTypes: ['motion_on_notice'],
    dependencies: ['affidavit_in_support', 'written_address'],
    exceptions: [],
    discretionaryPowers: ['Judge may grant or refuse joinder upon terms'],
    consequences: 'Failure to accompany the motion with the prescribed frontloaded processes renders the application incompetent or defective.',
    effectiveFrom: '2019-01-31',
    sourceReference: 'Order 15 Rule 17(1)-(2), High Court of Lagos State (Civil Procedure) Rules 2019',
    verificationStatus: 'corroborated',
    approvalStatus: 'ACTIVE',
    version: 1,
    relatedRules: [],
    interpretationReferences: [],
  },
  {
    authorityId: 'ng-fed-scpa-2004',
    provisionId: 'scpa-garnishee-14d',
    jurisdiction: 'NG',
    courtId: 'all',
    legalTopic: 'garnishee_order_nisi_service',
    ruleType: 'mandatory',
    requirement: 'Garnishee Order Nisi (Form 26) must be served on the garnishee and judgment debtor at least 14 days before the hearing for Order Absolute.',
    verbatimSourceText: null,
    trigger: 'service_of_garnishee_nisi',
    deadlineSpecification: {
      periodValue: 14,
      unit: 'days',
      excludeFirstDay: true,
      shiftWeekendOrHolidayToNextBusinessDay: true,
      extendableByCourt: false,
    },
    processTypes: ['garnishee_nisi', 'garnishee_absolute'],
    dependencies: ['affidavit_in_support', 'enrolled_judgment'],
    exceptions: [],
    discretionaryPowers: [],
    consequences: 'Hearing for Order Absolute before 14 days from service is jurisdictionally defective.',
    effectiveFrom: '2004-01-01',
    sourceReference: 'Sheriffs and Civil Process Act (Cap. S6 LFN 2004), Garnishee Forms 25/26',
    verificationStatus: 'verified_official',
    approvalStatus: 'ACTIVE',
    version: 1,
    relatedRules: ['scpa-committal-2d'],
    interpretationReferences: [],
  },
  {
    authorityId: 'ng-fed-scpa-2004',
    provisionId: 'scpa-committal-2d',
    jurisdiction: 'NG',
    courtId: 'all',
    legalTopic: 'committal_penal_notice',
    ruleType: 'mandatory',
    requirement: 'Form 49 (notice of committal application) must be served not less than 2 clear days after service of the enrolled order endorsed with Form 48 (penal notice).',
    verbatimSourceText: null,
    trigger: 'service_of_form_48',
    deadlineSpecification: {
      periodValue: 2,
      unit: 'business_days',
      excludeFirstDay: true,
      shiftWeekendOrHolidayToNextBusinessDay: true,
      extendableByCourt: false,
    },
    processTypes: ['committal_application'],
    dependencies: ['form_48_penal_notice', 'form_49_notice'],
    exceptions: [],
    discretionaryPowers: [],
    consequences: 'Committal proceedings are liable to be set aside if Form 48/49 sequencing or 2 clear days gap is breached.',
    effectiveFrom: '2004-01-01',
    sourceReference: 'Judgments (Enforcement) Rules / Sheriffs and Civil Process Act (Forms 48 & 49)',
    verificationStatus: 'verified_official',
    approvalStatus: 'ACTIVE',
    version: 1,
    relatedRules: ['scpa-garnishee-14d'],
    interpretationReferences: [],
  },
] as const;

export function resolveActiveRulesForTopic(
  rules: readonly StructuredLegalRule[],
  opts: { legalTopic?: string; courtId?: string; asOfDateISO?: string; includeUnapproved?: boolean },
): StructuredLegalRule[] {
  return rules.filter((r) => {
    if (!opts.includeUnapproved && r.approvalStatus !== 'ACTIVE') return false;
    if (opts.legalTopic && r.legalTopic !== opts.legalTopic) return false;
    if (opts.courtId && r.courtId !== 'all' && r.courtId !== opts.courtId) return false;
    if (opts.asOfDateISO) {
      if (r.effectiveFrom > opts.asOfDateISO) return false;
      if (r.effectiveTo && opts.asOfDateISO >= r.effectiveTo) return false;
    }
    return true;
  });
}

export function traceRuleToSource(
  provisionId: string,
  rules: readonly StructuredLegalRule[] = LAGOS_STRUCTURED_RULES,
  relations: readonly AuthorityRelationship[] = LAGOS_AUTHORITY_RELATIONSHIPS,
): { rule: StructuredLegalRule | null; relatedAuthorities: AuthorityRelationship[] } {
  const rule = rules.find((r) => r.provisionId === provisionId) ?? null;
  if (!rule) return { rule: null, relatedAuthorities: [] };
  const relatedAuthorities = relations.filter(
    (rel) => rel.fromId === rule.authorityId || rel.toId === rule.authorityId,
  );
  return { rule, relatedAuthorities };
}

/**
 * src/legal/lagos/engines.ts — Six Deterministic Procedural Engines for
 * Lagos Civil Procedure Intelligence (ALOA X).
 *
 * Reuses and extends the existing PracticePro deterministic engines:
 *   - Engine 1: Jurisdiction & Court Selection (extends jurisdictionMatrix.ts)
 *   - Engine 2: Procedural Process Selection
 *   - Engine 3: Process Composition & Document Requirements (extends proceduralBundle.ts)
 *   - Engine 4: Deadline & Time Computation (extends courtCalculator.ts & cprWindows.ts)
 *   - Engine 5: Service & Enforcement (extends enforcement.ts & SCPA)
 *   - Engine 6: Procedural Compliance & Validation (extends complianceGate.ts)
 *
 * Pure TypeScript — zero Convex/React/LLM calls.
 */

import { routeJurisdiction, type CourtForum, type JurisdictionRouting } from '../jurisdictionMatrix.ts';
import { planProceduralBundle, type BundleProceedingType, type ProceduralBundlePlan } from '../proceduralBundle.ts';
import { CPR_WINDOWS } from '../cprWindows.ts';
import { calculateCourtDeadline } from '../../utils/courtCalculator.ts';
import {
  computeCommittalPlan,
  computeFifaPlan,
  computeGarnisheePlan,
  computePostJudgmentInterest,
  ENFORCEMENT_SOURCES,
} from '../enforcement.ts';
import { runComplianceGate, type ComplianceGateInput } from '../complianceGate.ts';
import { LAGOS_STRUCTURED_RULES, resolveActiveRulesForTopic, type StructuredLegalRule } from './ruleModel.ts';
import { isSourceApplicableOnDate, LAGOS_PRIORITY_SOURCES } from './sourceRegistry.ts';

// ─── ENGINE 1: JURISDICTION & COURT SELECTION ───────────────────────────────

export type LagosCourtId =
  | 'federal-hc'
  | 'nicn'
  | 'lagos-hc'
  | 'lagos-mc'
  | 'INSUFFICIENT_INFORMATION';

export type LagosDivision =
  | 'Commercial Division'
  | 'Land Division'
  | 'Probate & Family Division'
  | 'General Civil / Fast Track'
  | 'Magistrates Civil'
  | 'Federal / Specialised';

export interface LagosJurisdictionInput {
  subjectMatter?: string;
  text?: string;
  claimValueNaira?: number;
  partyIsFederalAgency?: boolean;
  involvesLandTitle?: boolean;
  involvesEmployment?: boolean;
  state?: string;
}

export interface LagosJurisdictionResult {
  status: 'DETERMINED' | 'INSUFFICIENT_INFORMATION';
  courtId: LagosCourtId;
  courtLabel: string;
  division: LagosDivision | null;
  forumRouting?: JurisdictionRouting;
  legalBasis: string[];
  applicableRules: StructuredLegalRule[];
  missingInformation: string[];
  notes: string[];
}

export function evaluateLagosJurisdiction(input: LagosJurisdictionInput): LagosJurisdictionResult {
  const state = input.state || 'Lagos';
  if (!input.subjectMatter && !input.text && input.claimValueNaira === undefined) {
    return {
      status: 'INSUFFICIENT_INFORMATION',
      courtId: 'INSUFFICIENT_INFORMATION',
      courtLabel: 'Insufficient information to determine court',
      division: null,
      legalBasis: ['Constitution of the Federal Republic of Nigeria 1999 (as altered), ss. 6(6), 251(1), 254C'],
      applicableRules: [],
      missingInformation: [
        'Describe the nature of the dispute / cause of action.',
        'Specify the relief sought and estimated monetary claim (if liquidated).',
        'Identify whether any party is a federal agency or whether employment/land title is involved.',
      ],
      notes: ['Cannot assume Lagos State High Court without subject-matter and party facts.'],
    };
  }

  const routing = routeJurisdiction({
    subjectMatter: input.subjectMatter,
    text: input.text,
    state,
  });

  if (input.involvesEmployment || routing.recommendedForum === 'NICN') {
    return {
      status: 'DETERMINED',
      courtId: 'nicn',
      courtLabel: 'National Industrial Court of Nigeria (Lagos Judicial Division)',
      division: 'Federal / Specialised',
      forumRouting: routing,
      legalBasis: [routing.citation],
      applicableRules: resolveActiveRulesForTopic(LAGOS_STRUCTURED_RULES, { legalTopic: 'jurisdiction_labour_exclusive' }),
      missingInformation: [],
      notes: ['Exclusive jurisdiction under s. 254C CFRN 1999 — do not file in Lagos State High Court.'],
    };
  }

  if (input.partyIsFederalAgency || routing.recommendedForum === 'FEDERAL_HIGH_COURT') {
    return {
      status: 'DETERMINED',
      courtId: 'federal-hc',
      courtLabel: 'Federal High Court (Lagos Judicial Division)',
      division: 'Federal / Specialised',
      forumRouting: routing,
      legalBasis: [routing.citation],
      applicableRules: resolveActiveRulesForTopic(LAGOS_STRUCTURED_RULES, { legalTopic: 'jurisdiction_federal_exclusive' }),
      missingInformation: [],
      notes: [
        ...routing.notes,
        'Exclusive federal heads under s. 251(1) CFRN 1999 — Lagos State High Court lacks jurisdiction.',
      ],
    };
  }

  if (routing.confidence === 'NEEDS_REVIEW' && !input.involvesLandTitle && input.claimValueNaira === undefined) {
    return {
      status: 'INSUFFICIENT_INFORMATION',
      courtId: 'INSUFFICIENT_INFORMATION',
      courtLabel: 'Court selection requires additional facts',
      division: null,
      forumRouting: routing,
      legalBasis: [routing.citation],
      applicableRules: [],
      missingInformation: [
        'Clarify the specific subject matter (e.g., land title, commercial contract, tenancy, probate, or federal statutory claim).',
        'Provide the monetary value of the claim to evaluate High Court vs Magistrates’ Court jurisdiction.',
      ],
      notes: routing.notes,
    };
  }

  const isLand = input.involvesLandTitle || routing.subject === 'land_dispute';
  const isProbateOrFamily = routing.subject === 'probate_estate' || routing.subject === 'family';
  const isCommercial = routing.subject === 'commercial_contract';

  // Magistrates' Court candidate for non-title, non-probate/family, lower-value claims
  if (!isLand && !isProbateOrFamily && typeof input.claimValueNaira === 'number' && input.claimValueNaira > 0 && input.claimValueNaira <= 10_000_000) {
    return {
      status: 'DETERMINED',
      courtId: 'lagos-mc',
      courtLabel: 'Magistrates’ Court of Lagos State',
      division: 'Magistrates Civil',
      forumRouting: routing,
      legalBasis: [
        'Magistrates’ Courts Law of Lagos State & Magistrates’ Courts (Civil Procedure) Rules 2009',
        routing.citation,
      ],
      applicableRules: [],
      missingInformation: [],
      notes: [
        'Claim value falls within potential Magistrates’ Court civil jurisdiction; confirm the current statutory monetary ceiling under the Lagos Magistrates’ Courts Law before filing.',
      ],
    };
  }

  const division: LagosDivision = isLand
    ? 'Land Division'
    : isProbateOrFamily
      ? 'Probate & Family Division'
      : isCommercial
        ? 'Commercial Division'
        : 'General Civil / Fast Track';

  return {
    status: 'DETERMINED',
    courtId: 'lagos-hc',
    courtLabel: 'High Court of Lagos State',
    division,
    forumRouting: routing,
    legalBasis: [
      'Constitution of the Federal Republic of Nigeria 1999 (as altered), s. 6(6) & s. 272',
      'High Court of Lagos State (Civil Procedure) Rules 2019',
    ],
    applicableRules: [],
    missingInformation: [],
    notes: [
      ...(division === 'Commercial Division'
        ? ['Check whether the claim qualifies for the Lagos Fast Track / Commercial Division practice directions.']
        : []),
      ...routing.notes,
    ],
  };
}

// ─── ENGINE 2: PROCEDURAL PROCESS SELECTION ─────────────────────────────────

export type LagosProcessRoute =
  | 'writ_of_summons'
  | 'originating_summons'
  | 'originating_motion'
  | 'petition'
  | 'motion_on_notice'
  | 'motion_ex_parte'
  | 'notice_of_appeal'
  | 'judgment_enforcement'
  | 'INSUFFICIENT_INFORMATION';

export interface LagosProcessSelectionInput {
  disputeNature?: string;
  reliefSought?: string;
  materialFactsDisputed?: boolean | 'unknown';
  isConstructionOfInstrumentOnly?: boolean;
  isFundamentalRightsOrPrerogative?: boolean;
  isMatrimonialOrWindingUp?: boolean;
  isInterlocutory?: boolean;
  isUrgentExParte?: boolean;
  isAppeal?: boolean;
  isEnforcement?: boolean;
  priorLeaveRequired?: boolean;
}

export interface LagosProcessSelectionResult {
  status: 'SELECTED' | 'INSUFFICIENT_INFORMATION';
  recommendedProcess: LagosProcessRoute;
  alternatives: Array<{ process: LagosProcessRoute; consequence: string }>;
  prerequisites: string[];
  legalBasis: string[];
  missingInformation: string[];
  reasoning: string;
}

export function selectLagosProcess(input: LagosProcessSelectionInput): LagosProcessSelectionResult {
  if (input.isEnforcement) {
    return {
      status: 'SELECTED',
      recommendedProcess: 'judgment_enforcement',
      alternatives: [],
      prerequisites: ['Enrolled copy of judgment/order', 'Check whether stay of execution is pending'],
      legalBasis: ['Sheriffs and Civil Process Act (Cap. S6 LFN 2004)', 'Judgments (Enforcement) Rules'],
      missingInformation: [],
      reasoning: 'Post-judgment recovery proceeds via the appropriate SCPA execution route (FiFa, Garnishee, Possession, Committal, or Judgment Summons).',
    };
  }

  if (input.isAppeal) {
    return {
      status: 'SELECTED',
      recommendedProcess: 'notice_of_appeal',
      alternatives: [{ process: 'motion_on_notice', consequence: 'Required where leave to appeal or extension of time is needed before filing the Notice of Appeal.' }],
      prerequisites: input.priorLeaveRequired ? ['Leave to appeal (where appeal is not as of right)'] : [],
      legalBasis: ['Court of Appeal Act, s. 24(2)-(3)', 'Constitution 1999, ss. 241–242'],
      missingInformation: [],
      reasoning: 'Challenges to final or interlocutory decisions proceed by Notice of Appeal within the statutory window.',
    };
  }

  if (input.isInterlocutory) {
    if (input.isUrgentExParte) {
      return {
        status: 'SELECTED',
        recommendedProcess: 'motion_ex_parte',
        alternatives: [{ process: 'motion_on_notice', consequence: 'Required unless real urgency/irreparable harm or rules expressly permit ex parte (e.g., substituted service, interim injunction).' }],
        prerequisites: ['Affidavit of urgency / supporting affidavit', 'Written address'],
        legalBasis: ['High Court of Lagos State (Civil Procedure) Rules 2019 (Interlocutory Applications / Motions)'],
        missingInformation: [],
        reasoning: 'Ex parte procedure applies strictly where permitted by the Rules or urgent irreparable harm justifies interim relief pending a motion on notice.',
      };
    }
    return {
      status: 'SELECTED',
      recommendedProcess: 'motion_on_notice',
      alternatives: [{ process: 'motion_ex_parte', consequence: 'Only appropriate for interim urgent relief or strictly ex parte procedural steps (e.g., substituted service).' }],
      prerequisites: ['Supporting affidavit', 'Written address', 'Service on opposing party'],
      legalBasis: ['High Court of Lagos State (Civil Procedure) Rules 2019'],
      missingInformation: [],
      reasoning: 'Interlocutory applications affecting opposing parties proceed by Motion on Notice with affidavit and written address.',
    };
  }

  if (input.isFundamentalRightsOrPrerogative) {
    return {
      status: 'SELECTED',
      recommendedProcess: 'originating_motion',
      alternatives: [],
      prerequisites: ['Statement setting out name/description, reliefs, and grounds', 'Supporting affidavit', 'Written address'],
      legalBasis: ['Fundamental Rights (Enforcement Procedure) Rules 2009 / HCLS (CP) Rules 2019'],
      missingInformation: [],
      reasoning: 'Fundamental rights and prerogative/judicial review reliefs commence by Originating Motion.',
    };
  }

  if (input.isMatrimonialOrWindingUp) {
    return {
      status: 'SELECTED',
      recommendedProcess: 'petition',
      alternatives: [],
      prerequisites: ['Verifying affidavit', 'Statutory accompanying notices'],
      legalBasis: ['Matrimonial Causes Act / Companies Winding-Up Rules'],
      missingInformation: [],
      reasoning: 'Matrimonial causes and statutory winding-up proceedings commence by Petition.',
    };
  }

  if (!input.disputeNature && !input.reliefSought && input.materialFactsDisputed === undefined) {
    return {
      status: 'INSUFFICIENT_INFORMATION',
      recommendedProcess: 'INSUFFICIENT_INFORMATION',
      alternatives: [],
      prerequisites: [],
      legalBasis: ['High Court of Lagos State (Civil Procedure) Rules 2019'],
      missingInformation: [
        'Describe the dispute and relief sought.',
        'Confirm whether material facts are likely to be substantially disputed.',
      ],
      reasoning: 'Originating process selection depends on whether material facts are disputed.',
    };
  }

  if (input.materialFactsDisputed === true || (input.materialFactsDisputed !== false && !input.isConstructionOfInstrumentOnly)) {
    return {
      status: 'SELECTED',
      recommendedProcess: 'writ_of_summons',
      alternatives: [
        {
          process: 'originating_summons',
          consequence: 'Inappropriate where material facts are substantially in dispute; risk of strike-out or court ordering pleadings.',
        },
      ],
      prerequisites: ['Pre-Action Protocol compliance', 'Frontloaded Statement of Claim, witness statements on oath, list of witnesses, and copies of documents'],
      legalBasis: ['High Court of Lagos State (Civil Procedure) Rules 2019 (Commencement of Action & Frontloading)'],
      missingInformation: [],
      reasoning: 'Contentious factual disputes (e.g., land title, tort, contested contract breach) must commence by Writ of Summons with full frontloading.',
    };
  }

  if (input.isConstructionOfInstrumentOnly && input.materialFactsDisputed === false) {
    return {
      status: 'SELECTED',
      recommendedProcess: 'originating_summons',
      alternatives: [
        {
          process: 'writ_of_summons',
          consequence: 'Safer fallback if any material factual dispute emerges.',
        },
      ],
      prerequisites: ['Affidavit in support exhibiting the instrument/enactment', 'Written address'],
      legalBasis: ['High Court of Lagos State (Civil Procedure) Rules 2019'],
      missingInformation: [],
      reasoning: 'Questions solely of construction of a deed, will, enactment, or written instrument without substantial dispute of fact proceed by Originating Summons.',
    };
  }

  return {
    status: 'INSUFFICIENT_INFORMATION',
    recommendedProcess: 'INSUFFICIENT_INFORMATION',
    alternatives: [],
    prerequisites: [],
    legalBasis: ['High Court of Lagos State (Civil Procedure) Rules 2019'],
    missingInformation: ['Confirm whether material facts are in dispute between the parties.'],
    reasoning: 'Cannot choose between Writ of Summons and Originating Summons without knowing whether facts are contested.',
  };
}

// ─── ENGINE 3: PROCESS COMPOSITION & DOCUMENT REQUIREMENTS ──────────────────

export interface LagosProcessSpecification {
  processId: string;
  courtId: string;
  governingAuthority: string;
  prescribedForm: string;
  mandatoryContents: string[];
  supportingDocuments: string[];
  affidavitRequired: boolean;
  exhibitsRequired: boolean;
  writtenAddressRequired: boolean;
  partyAndCapacityRequirements: string[];
  signatureAndEndorsementRequirements: string[];
  filingRequirements: string[];
  serviceRequirements: string[];
  dependencies: string[];
  validationChecks: string[];
  sourceVersion: string;
  bundlePlan?: ProceduralBundlePlan | null;
}

const PROCESS_TO_OBJECTIVE: Partial<Record<LagosProcessRoute, string>> = {
  writ_of_summons: 'Commence civil action by writ of summons',
  originating_summons: 'Commence action by originating summons',
  motion_on_notice: 'File interlocutory application by motion on notice',
  motion_ex_parte: 'File interlocutory application ex parte',
};

export function getLagosProcessSpecification(
  processRoute: LagosProcessRoute,
  courtId: LagosCourtId = 'lagos-hc',
): LagosProcessSpecification {
  const legalObjective = PROCESS_TO_OBJECTIVE[processRoute];
  const bundlePlan = legalObjective
    ? planProceduralBundle({ legalObjective, courtId: courtId === 'INSUFFICIENT_INFORMATION' ? 'lagos-hc' : courtId })
    : null;

  const docs = bundlePlan ? bundlePlan.documents.map((d) => d.title) : [];

  return {
    processId: processRoute,
    courtId,
    governingAuthority:
      courtId === 'federal-hc'
        ? 'Federal High Court (Civil Procedure) Rules 2019'
        : courtId === 'lagos-mc'
          ? 'Magistrates’ Courts (Civil Procedure) Rules 2009 (Lagos)'
          : 'High Court of Lagos State (Civil Procedure) Rules 2019',
    prescribedForm:
      processRoute === 'writ_of_summons'
        ? 'Form 1 (Writ of Summons)'
        : processRoute === 'originating_summons'
          ? 'Originating Summons Form'
          : processRoute === 'motion_on_notice' || processRoute === 'motion_ex_parte'
            ? 'Notice of Motion'
            : 'Prescribed Court Form',
    mandatoryContents: [
      'Full court heading and judicial division',
      'Suit / Motion / Appeal number block',
      'Full names and capacities of all parties',
      'Clear statement of reliefs/prayers sought',
      'Address for service within jurisdiction',
    ],
    supportingDocuments: docs.length > 0 ? docs : ['Supporting affidavit / statement of facts', 'Written address (where required)'],
    affidavitRequired: processRoute !== 'writ_of_summons',
    exhibitsRequired: processRoute === 'originating_summons' || processRoute === 'motion_on_notice' || processRoute === 'motion_ex_parte',
    writtenAddressRequired: processRoute === 'originating_summons' || processRoute === 'motion_on_notice' || processRoute === 'motion_ex_parte' || processRoute === 'originating_motion',
    partyAndCapacityRequirements: ['Verify legal personality of corporate parties (CAC name)', 'State representative capacity where suing/sued in representative capacity'],
    signatureAndEndorsementRequirements: [
      'Dated and signed by legal practitioner with NBA Stamp & Seal',
      'Franking block with firm name and address for service',
      ...(processRoute === 'writ_of_summons' ? ['Endorsement of claim and SCPA s. 97 endorsement if for service outside Lagos'] : []),
    ],
    filingRequirements: ['Assess and pay court filing fees', 'Upload/submit frontloaded bundle at Lagos Registry / e-filing portal'],
    serviceRequirements: processRoute === 'motion_ex_parte' ? ['No prior service on respondent; serve enrolled order after grant'] : ['Serve sealed copy on opposing party/counsel and obtain Affidavit of Service'],
    dependencies: bundlePlan ? bundlePlan.documents.map((d) => d.key) : [],
    validationChecks: [
      'court_and_jurisdiction',
      'parties_and_capacities',
      'prescribed_form',
      'signatures_and_endorsements',
      'supporting_documents',
    ],
    sourceVersion: 'lagos-cp-spec-v1',
    bundlePlan,
  };
}

// ─── ENGINE 4: DEADLINE & TIME COMPUTATION ──────────────────────────────────

export type TriggerDateKind =
  | 'filing_date'
  | 'issuance_date'
  | 'service_date'
  | 'deemed_service_date'
  | 'order_date'
  | 'receipt_date'
  | 'knowledge_date';

export interface LagosDeadlineInput {
  triggerEvent: string;
  triggerKind: TriggerDateKind;
  triggerDateISO: string;
  ruleId?: string;
  counselSuppliedDays?: number;
  counselSuppliedUnit?: 'days' | 'business_days' | 'months';
  counselAuthorityNote?: string;
  customHolidays?: string[];
  serviceMethod?: 'personal' | 'substituted' | 'electronic' | 'interstate_scpa';
  asOfRuleDateISO?: string;
}

export interface LagosDeadlineResult {
  status: 'COMPUTED' | 'NEEDS_LEGAL_REVIEW';
  triggerEvent: string;
  triggerKind: TriggerDateKind;
  startingDateISO: string;
  excludedOrIncludedDays: string;
  calendarAdjustments: string[];
  finalDeadlineISO: string | null;
  governingAuthority: string;
  ruleVersion: string;
  confidence: 'VERIFIED_RULE' | 'COUNSEL_SUPPLIED' | 'NEEDS_LEGAL_REVIEW';
  note: string;
}

export function computeLagosDeadline(input: LagosDeadlineInput): LagosDeadlineResult {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.triggerDateISO)) {
    throw new Error('triggerDateISO must be YYYY-MM-DD');
  }

  const cprWin = input.ruleId ? CPR_WINDOWS.find((w) => w.id === input.ruleId) : undefined;
  const structuredRule = input.ruleId
    ? LAGOS_STRUCTURED_RULES.find((r) => r.provisionId === input.ruleId)
    : undefined;

  let periodDays: number | null = null;
  let unit: 'days' | 'business_days' | 'months' = 'days';
  let governingAuthority = '';
  let confidence: LagosDeadlineResult['confidence'] = 'NEEDS_LEGAL_REVIEW';
  let ruleVersion = 'unverified';

  if (cprWin) {
    periodDays = cprWin.windowDays;
    unit = cprWin.counting;
    governingAuthority = cprWin.citation;
    confidence = 'VERIFIED_RULE';
    ruleVersion = cprWin.verifiedOn;
  } else if (structuredRule?.deadlineSpecification) {
    periodDays = structuredRule.deadlineSpecification.periodValue;
    unit = structuredRule.deadlineSpecification.unit === 'years' ? 'months' : structuredRule.deadlineSpecification.unit;
    governingAuthority = structuredRule.sourceReference;
    confidence = 'VERIFIED_RULE';
    ruleVersion = `v${structuredRule.version}`;
  } else if (typeof input.counselSuppliedDays === 'number' && input.counselSuppliedDays > 0) {
    periodDays = input.counselSuppliedDays;
    unit = input.counselSuppliedUnit || 'days';
    governingAuthority = input.counselAuthorityNote || 'Counsel-supplied procedural period';
    confidence = 'COUNSEL_SUPPLIED';
    ruleVersion = 'counsel-supplied';
  }

  if (periodDays === null) {
    return {
      status: 'NEEDS_LEGAL_REVIEW',
      triggerEvent: input.triggerEvent,
      triggerKind: input.triggerKind,
      startingDateISO: input.triggerDateISO,
      excludedOrIncludedDays: 'Not computed — missing verified legal rule.',
      calendarAdjustments: [],
      finalDeadlineISO: null,
      governingAuthority: 'No verified Lagos procedural rule matched.',
      ruleVersion,
      confidence: 'NEEDS_LEGAL_REVIEW',
      note: 'Returned NEEDS_LEGAL_REVIEW rather than guessing an unverified statutory or rule period.',
    };
  }

  const start = new Date(`${input.triggerDateISO}T12:00:00Z`);
  const adjustments: string[] = ['First day (trigger date) excluded from count.'];
  if (input.serviceMethod === 'interstate_scpa') {
    adjustments.push('Inter-state service under SCPA s. 99: verify minimum 30-day appearance window if applicable.');
  }

  if (unit === 'business_days') {
    // Business-day counting via courtCalculator (< 6 days triggers business-day mode, or explicit step loop)
    let cur = new Date(start);
    let added = 0;
    const holidays = input.customHolidays || [];
    while (added < periodDays) {
      cur.setUTCDate(cur.getUTCDate() + 1);
      const day = cur.getUTCDay();
      const iso = cur.toISOString().slice(0, 10);
      if (day !== 0 && day !== 6 && !holidays.includes(iso)) {
        added++;
      }
    }
    adjustments.push(`Counted ${periodDays} clear business days excluding weekends/holidays.`);
    return {
      status: 'COMPUTED',
      triggerEvent: input.triggerEvent,
      triggerKind: input.triggerKind,
      startingDateISO: input.triggerDateISO,
      excludedOrIncludedDays: 'Weekends and listed public holidays excluded.',
      calendarAdjustments: adjustments,
      finalDeadlineISO: cur.toISOString().slice(0, 10),
      governingAuthority,
      ruleVersion,
      confidence,
      note: `Computed deterministically (${confidence}).`,
    };
  }

  const calc = calculateCourtDeadline(start, periodDays, input.customHolidays || []);
  if (calc.note) adjustments.push(calc.note);

  return {
    status: 'COMPUTED',
    triggerEvent: input.triggerEvent,
    triggerKind: input.triggerKind,
    startingDateISO: input.triggerDateISO,
    excludedOrIncludedDays: calc.isBusinessDays ? 'Business days only (weekends/holidays excluded).' : 'Calendar days counted; last day shifted if weekend/holiday.',
    calendarAdjustments: adjustments,
    finalDeadlineISO: calc.deadline.toISOString().slice(0, 10),
    governingAuthority,
    ruleVersion,
    confidence,
    note: `Computed deterministically (${confidence}).`,
  };
}

export function computeConcurrentLagosDeadlines(inputs: readonly LagosDeadlineInput[]): LagosDeadlineResult[] {
  return inputs.map((item) => computeLagosDeadline(item));
}

// ─── ENGINE 5: SERVICE & ENFORCEMENT ────────────────────────────────────────

export type ServiceMode =
  | 'personal'
  | 'substituted'
  | 'outside_lagos_interstate'
  | 'corporate_cama'
  | 'electronic';

export interface LagosServicePlanInput {
  mode: ServiceMode;
  processType: LagosProcessRoute;
  targetState?: string;
}

export interface LagosServicePlanResult {
  mode: ServiceMode;
  authorityToIssue: string;
  authorityToServe: string;
  authorityToExecute: string;
  prerequisites: string[];
  proofOfServiceRequired: string[];
  legalBasis: string[];
}

export function planLagosService(input: LagosServicePlanInput): LagosServicePlanResult {
  const base = {
    authorityToIssue: 'Registrar of the issuing Court (sealing and signing the process)',
    authorityToServe: 'Court Bailiff / Sheriff / Authorised Process Server (distinct from execution)',
    authorityToExecute: 'Sheriff of the Court (only upon enforceable writ/order — never conflated with service)',
  };

  switch (input.mode) {
    case 'substituted':
      return {
        ...base,
        mode: input.mode,
        prerequisites: [
          'Documented prior unsuccessful attempts at personal service',
          'Motion Ex Parte for leave for substituted service supported by affidavit',
          'Court order specifying substituted mode (pasting at last known address, courier, or electronic)',
        ],
        proofOfServiceRequired: ['Affidavit of Substituted Service exhibiting court order and proof of dispatch/pasting'],
        legalBasis: ['High Court of Lagos State (Civil Procedure) Rules 2019 (Service of Process)'],
      };
    case 'outside_lagos_interstate':
      return {
        ...base,
        mode: input.mode,
        prerequisites: [
          'Leave to issue/serve outside Lagos where required under HCLS (CP) Rules 2019',
          'Mandatory SCPA s. 97 endorsement ("This summons [or process] is to be served out of Lagos State and in the ... State")',
          'Minimum appearance period of 30 days (or longer as fixed by rules) under SCPA s. 99',
        ],
        proofOfServiceRequired: ['Affidavit of Service sworn before an authorised officer / return of service'],
        legalBasis: ['Sheriffs and Civil Process Act (Cap. S6 LFN 2004), ss. 96–99', 'High Court of Lagos State (Civil Procedure) Rules 2019'],
      };
    case 'corporate_cama':
      return {
        ...base,
        mode: input.mode,
        prerequisites: ['Verify registered office address from CAC records', 'Deliver to director, secretary, or principal officer at registered office'],
        proofOfServiceRequired: ['Affidavit of Service stating name/designation of officer served or delivery at registered office'],
        legalBasis: ['Companies and Allied Matters Act 2020 (corporate service)', 'High Court of Lagos State (Civil Procedure) Rules 2019'],
      };
    case 'electronic':
      return {
        ...base,
        mode: input.mode,
        prerequisites: [
          'Confirm express authorisation under Lagos E-Filing / Electronic Service Practice Directions or specific court order',
          'Verify target email / WhatsApp / electronic address in pleadings or agreement',
        ],
        proofOfServiceRequired: ['Affidavit of Electronic Service exhibiting transmission log / delivery confirmation'],
        legalBasis: ['Lagos State Electronic Service / E-Filing Practice Directions', 'Evidence Act 2011 (as amended 2023), s. 84'],
      };
    case 'personal':
    default:
      return {
        ...base,
        mode: 'personal',
        prerequisites: ['Certified true copy of sealed process for each party to be served'],
        proofOfServiceRequired: ['Affidavit of Personal Service by Bailiff/Process Server filed in the court file'],
        legalBasis: ['High Court of Lagos State (Civil Procedure) Rules 2019'],
      };
  }
}

export type EnforcementMechanism = 'garnishee' | 'fifa' | 'committal' | 'judgment_summons' | 'possession';

export function planLagosEnforcement(input: {
  mechanism: EnforcementMechanism;
  referenceDateISO: string;
  judgmentAmountKobo?: number;
  daysElapsed?: number;
}) {
  const interest =
    typeof input.judgmentAmountKobo === 'number' && typeof input.daysElapsed === 'number'
      ? computePostJudgmentInterest({ judgmentDebtKobo: input.judgmentAmountKobo, days: input.daysElapsed })
      : null;

  if (input.mechanism === 'garnishee') {
    return { mechanism: 'garnishee', plan: computeGarnisheePlan({ nisiServedOn: input.referenceDateISO }), interest };
  }
  if (input.mechanism === 'fifa') {
    return { mechanism: 'fifa', plan: computeFifaPlan({ attachedOn: input.referenceDateISO }), interest };
  }
  if (input.mechanism === 'committal') {
    return { mechanism: 'committal', plan: computeCommittalPlan({ form48ServedOn: input.referenceDateISO }), interest };
  }
  if (input.mechanism === 'judgment_summons') {
    return {
      mechanism: 'judgment_summons',
      plan: {
        entries: [
          { step: 'Issue Judgment Summons (Forms 13/14/15) on default of instalment order', form: 'Forms 13/14/15', dueOn: input.referenceDateISO, counselVerify: false, note: 'Maximum committal term on default is 6 weeks under SCPA.' },
        ],
        source: ENFORCEMENT_SOURCES.judgmentSummons,
      },
      interest,
    };
  }
  return {
    mechanism: 'possession',
    plan: {
      entries: [
        { step: 'Apply for Writ of Possession after enrolled judgment for recovery of premises/land expires', form: 'Writ of Possession', dueOn: input.referenceDateISO, counselVerify: true, note: 'Executed exclusively by the Sheriff/Bailiff.' },
      ],
      source: ENFORCEMENT_SOURCES.fifa,
    },
    interest,
  };
}

// ─── ENGINE 6: PROCEDURAL COMPLIANCE & VALIDATION ───────────────────────────

export type ComplianceVerdict = 'PASS' | 'REVIEW' | 'BLOCK';

export interface ComplianceCheckItem {
  dimension: string;
  status: ComplianceVerdict;
  reason: string;
  authority: string;
}

export interface LagosComplianceValidationResult {
  verdict: ComplianceVerdict;
  checks: ComplianceCheckItem[];
  baseGate: ReturnType<typeof runComplianceGate>;
  summary: string;
}

export function validateLagosCompliance(input: ComplianceGateInput & {
  courtId?: LagosCourtId;
  processRoute?: LagosProcessRoute;
  leaveRequired?: boolean;
  leaveObtained?: boolean;
  sourceId?: string;
  asOfDateISO?: string;
  serviceCompleted?: boolean;
  dependenciesSatisfied?: boolean;
  documentsConsistent?: boolean;
}): LagosComplianceValidationResult {
  const baseGate = runComplianceGate({
    ...input,
    state: input.state || 'Lagos',
  });

  const checks: ComplianceCheckItem[] = [];

  // 1. Court & Jurisdiction
  if (input.courtId === 'INSUFFICIENT_INFORMATION') {
    checks.push({
      dimension: 'court_and_jurisdiction',
      status: 'BLOCK',
      reason: 'Court and subject-matter jurisdiction have not been established.',
      authority: 'CFRN 1999 (as altered), ss. 6(6), 251(1), 254C',
    });
  } else if (baseGate.checks.jurisdiction) {
    checks.push({
      dimension: 'court_and_jurisdiction',
      status: baseGate.checks.jurisdiction.confidence === 'DETERMINISTIC' ? 'PASS' : 'REVIEW',
      reason: `Forum routed to ${baseGate.checks.jurisdiction.forumLabel}.`,
      authority: baseGate.checks.jurisdiction.citation,
    });
  } else {
    checks.push({
      dimension: 'court_and_jurisdiction',
      status: 'REVIEW',
      reason: 'Jurisdiction check was not supplied with subject-matter inputs; confirm forum before filing.',
      authority: 'CFRN 1999 (as altered), ss. 6(6), 251(1), 254C',
    });
  }

  // 2. Process selection
  if (input.processRoute === 'INSUFFICIENT_INFORMATION') {
    checks.push({
      dimension: 'process_selection',
      status: 'BLOCK',
      reason: 'Originating or interlocutory process route is unresolved.',
      authority: 'High Court of Lagos State (Civil Procedure) Rules 2019',
    });
  } else if (input.processRoute) {
    checks.push({
      dimension: 'process_selection',
      status: 'PASS',
      reason: `Process route "${input.processRoute}" selected.`,
      authority: 'High Court of Lagos State (Civil Procedure) Rules 2019',
    });
  }

  // 3. Limitation / Deadlines
  if (baseGate.safeStop) {
    checks.push({
      dimension: 'deadlines',
      status: 'BLOCK',
      reason: baseGate.safeStopReasons.join(' '),
      authority: baseGate.checks.limitation?.citation || 'Limitation Law of Lagos State',
    });
  } else if (baseGate.checks.limitation) {
    checks.push({
      dimension: 'deadlines',
      status: baseGate.checks.limitation.status === 'NEEDS_REVIEW' ? 'REVIEW' : 'PASS',
      reason: `Limitation status: ${baseGate.checks.limitation.status}.`,
      authority: baseGate.checks.limitation.citation,
    });
  }

  // 4. Supporting / Frontloading documents
  if (baseGate.checks.frontloading) {
    checks.push({
      dimension: 'supporting_documents',
      status: baseGate.checks.frontloading.missing.length > 0 ? 'BLOCK' : 'PASS',
      reason:
        baseGate.checks.frontloading.missing.length > 0
          ? `Missing mandatory frontloaded documents: ${baseGate.checks.frontloading.missing.join(', ')}`
          : 'All required frontloaded documents present.',
      authority: baseGate.checks.frontloading.citation,
    });
  }

  // 5. Signatures & Endorsements
  if (baseGate.checks.signature) {
    checks.push({
      dimension: 'signatures_and_endorsements',
      status: baseGate.checks.signature.missing.length > 0 ? 'REVIEW' : 'PASS',
      reason:
        baseGate.checks.signature.missing.length > 0
          ? `Signature/endorsement elements missing: ${baseGate.checks.signature.missing.join(', ')}`
          : 'Signature, franking, and NBA seal block present.',
      authority: baseGate.checks.signature.citation,
    });
  }

  // 6. Required Leave / Permission
  if (input.leaveRequired && !input.leaveObtained) {
    checks.push({
      dimension: 'required_leave',
      status: 'BLOCK',
      reason: 'Prior leave of Court is required for this step and has not been obtained.',
      authority: 'High Court of Lagos State (Civil Procedure) Rules 2019 / SCPA',
    });
  }

  // 7. Procedural Dependencies & Consistency
  if (input.dependenciesSatisfied === false) {
    checks.push({
      dimension: 'procedural_dependencies',
      status: 'BLOCK',
      reason: 'Prerequisite procedural dependencies are unsatisfied.',
      authority: 'High Court of Lagos State (Civil Procedure) Rules 2019',
    });
  }
  if (input.documentsConsistent === false) {
    checks.push({
      dimension: 'document_consistency',
      status: 'REVIEW',
      reason: 'Cross-document inconsistencies detected across bundle items.',
      authority: 'PracticePro Procedural Bundle Integrity Rule',
    });
  }

  // 8. Source Currency
  if (input.sourceId) {
    const src = LAGOS_PRIORITY_SOURCES.find((s) => s.sourceId === input.sourceId);
    if (!src) {
      checks.push({
        dimension: 'source_currency',
        status: 'REVIEW',
        reason: `Source "${input.sourceId}" is not in the verified priority register.`,
        authority: 'Lagos Legal Source Governance Policy',
      });
    } else {
      const app = isSourceApplicableOnDate(src, input.asOfDateISO || new Date().toISOString().slice(0, 10));
      checks.push({
        dimension: 'source_currency',
        status: app.applicable ? 'PASS' : 'REVIEW',
        reason: app.reason,
        authority: src.instrumentTitle,
      });
    }
  }

  const hasBlock = checks.some((c) => c.status === 'BLOCK');
  const hasReview = checks.some((c) => c.status === 'REVIEW');
  const verdict: ComplianceVerdict = hasBlock ? 'BLOCK' : hasReview ? 'REVIEW' : 'PASS';

  return {
    verdict,
    checks,
    baseGate,
    summary: `Compliance verdict: ${verdict} (${checks.filter((c) => c.status === 'PASS').length} passed, ${checks.filter((c) => c.status === 'REVIEW').length} review, ${checks.filter((c) => c.status === 'BLOCK').length} blocked).`,
  };
}

/**
 * DraftPro integration helper: attaches Lagos procedural specification and
 * ensures firm drafting preferences remain strictly subordinate to statutory
 * and Rules of Court requirements.
 */
export function resolveDraftProLagosGuidance(input: {
  processRoute: LagosProcessRoute;
  courtId?: LagosCourtId;
  firmStylePreference?: string;
}): {
  specification: LagosProcessSpecification;
  statutoryOverridesFirmPreference: boolean;
  appliedFirmStylePreference: string | null;
  sources: string[];
} {
  const specification = getLagosProcessSpecification(input.processRoute, input.courtId || 'lagos-hc');
  return {
    specification,
    statutoryOverridesFirmPreference: true,
    appliedFirmStylePreference: input.firmStylePreference ? input.firmStylePreference.trim() : null,
    sources: [
      specification.governingAuthority,
      ...specification.signatureAndEndorsementRequirements,
    ],
  };
}

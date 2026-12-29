/**
 * src/legal/strategicReasoning.ts — Universal 10-Dimension Strategic Reasoning
 * Framework, Strategy-to-Action Matrix, and Strategy Brief Builder for ALOA™.
 *
 * Connects:
 *   - Client objective & commercial reality
 *   - Nigerian Practice Matrix (nigerianPracticeMatrix.ts)
 *   - P4 Matter Facts Ledger (matterFacts.ts) — separating established facts
 *     from unverified assertions and disputed claims
 *   - Existing ALOA Skills (skillCatalogue.ts) — coordinating specialist skills
 *     without duplicating them
 *
 * Pure TypeScript — zero React/Convex/LLM imports.
 */

import { identifyPracticeArea, type PracticeMatrixEntry } from './nigerianPracticeMatrix.ts';
import type { MatterFactRecord } from './matterFacts.ts';

export type StrategicEngagementLevel =
  | 'immediate_guidance'
  | 'legal_assessment'
  | 'strategic_analysis'
  | 'matter_strategy';

export interface StrategicEvaluationInput {
  requestText: string;
  matterTitle?: string;
  matterState?: string;
  matterStage?: string;
  facts?: readonly MatterFactRecord[];
  hasUploadedDocuments?: boolean;
  engagementLevel?: StrategicEngagementLevel;
}

export interface StrategicOption {
  label: string;
  type: 'investigation' | 'correspondence' | 'negotiation' | 'adr' | 'regulatory' | 'litigation' | 'interim_relief' | 'enforcement';
  rationale: string;
  pros: string[];
  risks: string[];
  isLitigationDefault: boolean;
}

export interface StrategicEvaluation {
  engagementLevel: StrategicEngagementLevel;
  practiceArea: PracticeMatrixEntry;
  clientObjective: {
    immediateRequest: string;
    underlyingLegalObjective: string;
    commercialObjective: string;
  };
  legalPosition: {
    jurisdictionGuidance: string;
    coreIssues: string[];
    unresolvedLegalQuestions: string[];
  };
  factsAndEvidence: {
    establishedFacts: string[];
    unverifiedAssertions: string[];
    disputedClaims: string[];
    evidentialGaps: string[];
  };
  opposingPartyAnalysis: {
    provisionalNote: string;
    likelyDefencesOrResponses: string[];
  };
  proceduralPosition: string;
  availableOptions: StrategicOption[];
  riskAssessment: {
    legalRisk: string;
    evidentialRisk: string;
    commercialAndRecoverabilityRisk: string;
    provisional: boolean;
  };
  strategicLeverage: string[];
  recommendedCourse: {
    approach: string;
    reasoning: string;
    whatCouldChangeRecommendation: string[];
  };
  executionPlan: {
    recommendedSkills: string[];
    immediateNextStep: {
      actionType: 'clarify' | 'research' | 'review_document' | 'gather_evidence' | 'draft_correspondence' | 'draft_process' | 'negotiate';
      label: string;
      description: string;
    };
    requiredWorkProducts: string[];
    missingInformation: string[];
  };
}

export function inferEngagementLevel(text: string): StrategicEngagementLevel {
  const l = (text || '').toLowerCase();
  if (/\b(full strategy|strategy brief|comprehensive plan|matter strategy|litigation strategy)\b/.test(l)) {
    return 'matter_strategy';
  }
  if (/\b(compare options|strategic|strategy|best approach|what should we do|advise|options)\b/.test(l)) {
    return 'strategic_analysis';
  }
  if (/\b(assess|review|evaluate|position|risks)\b/.test(l)) {
    return 'legal_assessment';
  }
  return 'immediate_guidance';
}

export function evaluateStrategicPosition(input: StrategicEvaluationInput): StrategicEvaluation {
  const combined = `${input.matterTitle || ''} ${input.requestText}`.trim();
  const practiceArea = identifyPracticeArea(combined);
  const engagementLevel = input.engagementLevel || inferEngagementLevel(input.requestText);
  const facts = input.facts || [];

  const establishedFacts = facts
    .filter((f) => f.status === 'VERIFIED' || f.evidentialStatus === 'admitted')
    .map((f) => `${f.statement} (${f.sourceRef})`);
  const disputedClaims = facts
    .filter((f) => f.status === 'DISPUTED' || f.disputed || f.evidentialStatus === 'contested')
    .map((f) => `${f.statement} [Source: ${f.sourceType} — ${f.sourceRef}]`);
  const unverifiedAssertions = facts
    .filter((f) => f.status !== 'VERIFIED' && f.status !== 'DISPUTED' && f.status !== 'REJECTED' && f.status !== 'SUPERSEDED' && f.status !== 'CORRECTED')
    .map((f) => `${f.statement} [${f.status}]`);

  const evidentialGaps = [...practiceArea.typicalMissingInfo];
  if (facts.length === 0 && !input.hasUploadedDocuments) {
    evidentialGaps.unshift('No verified matter facts or supporting documents are attached to the ledger yet.');
  }

  const lower = input.requestText.toLowerCase();
  const isUrgent = /\b(urgent|construction|building materials|demolish|dissipate|freeze|restrain|detention|bail|injunction)\b/.test(lower);
  const isDebt = practiceArea.area === 'debt_recovery_financial';
  const isTenancy = practiceArea.area === 'tenancy_landlord_tenant';
  const isLand = practiceArea.area === 'land_property_real_estate';

  const availableOptions: StrategicOption[] = [
    {
      label: 'Verify documents & close evidential gaps first',
      type: 'investigation',
      rationale: 'Establish documentary proof and statutory compliance before committing to formal demands or filing.',
      pros: ['Prevents defective pleadings or premature notices', 'Clarifies actual legal leverage'],
      risks: ['Short upfront delay while records are assembled'],
      isLitigationDefault: false,
    },
    {
      label: isDebt ? 'Formal demand + negotiated repayment' : 'Formal notice / without-prejudice engagement',
      type: isDebt ? 'correspondence' : 'negotiation',
      rationale: 'Tests opposing party position, preserves commercial value, and creates a clean evidentiary record.',
      pros: ['Lower cost and faster resolution than contested trial', 'Demonstrates reasonableness if litigation follows'],
      risks: ['May alert an uncooperative opponent if urgent interim restraint is needed'],
      isLitigationDefault: false,
    },
    {
      label: isUrgent ? 'Urgent protective / interim application alongside substantive claim' : 'Commence formal proceedings',
      type: isUrgent ? 'interim_relief' : 'litigation',
      rationale: 'Secures binding judicial relief where negotiation fails or ongoing harm requires court intervention.',
      pros: ['Binding enforceable orders', 'Stops ongoing interference where interim relief is granted'],
      risks: ['Higher legal costs, court timelines, and evidential burden on claimant'],
      isLitigationDefault: false,
    },
  ];

  let immediateNextStep: StrategicEvaluation['executionPlan']['immediateNextStep'];
  if (isTenancy && !input.matterState && !/\b(lagos|abuja|fct|rivers|ogun|kano|oyo)\b/i.test(lower)) {
    immediateNextStep = {
      actionType: 'clarify',
      label: 'Confirm property state & tenancy terms',
      description: 'State tenancy laws differ across Nigeria — confirm the property state, tenancy interval, and any notices already served before drafting.',
    };
  } else if (isLand && isUrgent) {
    immediateNextStep = {
      actionType: 'gather_evidence',
      label: 'Verify title & document ongoing interference',
      description: 'Confirm root of title, survey details, and photographic/witness proof of ongoing construction to support urgent protective steps.',
    };
  } else if (isDebt && !/\b(draft|write|prepare)\b/.test(lower)) {
    immediateNextStep = {
      actionType: 'review_document',
      label: 'Review supply agreement & payment ledger',
      description: 'Confirm delivery acknowledgements, dispute-resolution clauses, and exact balance before issuing a formal demand letter.',
    };
  } else if (/\b(draft|prepare|write)\b/.test(lower)) {
    immediateNextStep = {
      actionType: isDebt ? 'draft_correspondence' : 'draft_process',
      label: isDebt ? 'Draft formal demand letter' : `Prepare ${practiceArea.label} draft`,
      description: 'Proceed with structured drafting grounded in verified matter facts and applicable rules.',
    };
  } else {
    immediateNextStep = {
      actionType: 'research',
      label: 'Assess legal position & options',
      description: `Review applicable ${practiceArea.label} rules, evidential gaps, and non-litigation vs litigation routes.`,
    };
  }

  return {
    engagementLevel,
    practiceArea,
    clientObjective: {
      immediateRequest: input.requestText.trim().slice(0, 240),
      underlyingLegalObjective: `Protect and enforce client rights under ${practiceArea.label}`,
      commercialObjective: isDebt
        ? 'Maximise net recovery speed and certainty while controlling enforcement costs.'
        : 'Achieve practical protection of client interests with proportionate cost and risk.',
    },
    legalPosition: {
      jurisdictionGuidance: practiceArea.jurisdictionNotes,
      coreIssues: [...practiceArea.coreConcepts],
      unresolvedLegalQuestions: evidentialGaps.slice(0, 3),
    },
    factsAndEvidence: {
      establishedFacts,
      unverifiedAssertions,
      disputedClaims,
      evidentialGaps,
    },
    opposingPartyAnalysis: {
      provisionalNote: 'Provisional assessment — opposing party intentions and defences are not established facts.',
      likelyDefencesOrResponses: [
        'Procedural or jurisdictional objections (limitation, pre-action notice, proper parties).',
        'Evidential challenge to unverified documents or disputed factual assertions.',
      ],
    },
    proceduralPosition: input.matterStage || 'Pre-action / Advisory stage',
    availableOptions,
    riskAssessment: {
      legalRisk: practiceArea.strategicConsiderations[0] || 'Confirm statutory and procedural prerequisites.',
      evidentialRisk: establishedFacts.length === 0
        ? 'High evidential gap: material assertions are not yet verified in the Matter Facts Ledger.'
        : 'Verify admissibility and completeness of documentary exhibits.',
      commercialAndRecoverabilityRisk: 'Weigh litigation duration and counterparty solvency against negotiated settlement.',
      provisional: true,
    },
    strategicLeverage: [
      'Authenticated documentary records and clear chronological proof.',
      'Contractual/statutory notice compliance creating an unimpeachable procedural foundation.',
    ],
    recommendedCourse: {
      approach: availableOptions[isUrgent ? 2 : 1].label,
      reasoning: practiceArea.strategicConsiderations.slice(0, 2).join(' '),
      whatCouldChangeRecommendation: [
        'Discovery of a binding arbitration or ADR clause.',
        'Missing or defective statutory/pre-action notice.',
        'New documentary evidence contradicting client instructions.',
      ],
    },
    executionPlan: {
      recommendedSkills: [...practiceArea.recommendedSkills],
      immediateNextStep,
      requiredWorkProducts: [...practiceArea.availableRoutes],
      missingInformation: evidentialGaps,
    },
  };
}

export interface StrategyBriefSection {
  title: string;
  content: string;
}

export function buildStrategyBrief(evaluation: StrategicEvaluation): {
  level: StrategicEngagementLevel;
  sections: StrategyBriefSection[];
} {
  const sections: StrategyBriefSection[] = [
    {
      title: '1. Matter Overview & Client Objective',
      content: `${evaluation.practiceArea.label}: ${evaluation.clientObjective.underlyingLegalObjective}. Commercial aim: ${evaluation.clientObjective.commercialObjective}`,
    },
    {
      title: '2. Current Legal Position & Jurisdiction',
      content: `${evaluation.legalPosition.jurisdictionGuidance} Core concepts: ${evaluation.legalPosition.coreIssues.join(', ')}.`,
    },
    {
      title: '3. Factual & Evidential Position',
      content: `Verified facts: ${evaluation.factsAndEvidence.establishedFacts.length}; Unverified assertions: ${evaluation.factsAndEvidence.unverifiedAssertions.length}; Disputed claims: ${evaluation.factsAndEvidence.disputedClaims.length}.`,
    },
    {
      title: '4. Opposing Party Analysis (Provisional)',
      content: `${evaluation.opposingPartyAnalysis.provisionalNote} Likely responses: ${evaluation.opposingPartyAnalysis.likelyDefencesOrResponses.join(' ')}`,
    },
    {
      title: '5. Available Options & Comparative Assessment',
      content: evaluation.availableOptions.map((o) => `• ${o.label}: ${o.rationale}`).join('\n'),
    },
    {
      title: '6. Recommended Approach & Immediate Next Step',
      content: `${evaluation.recommendedCourse.approach} — ${evaluation.recommendedCourse.reasoning} Next step: ${evaluation.executionPlan.immediateNextStep.label}.`,
    },
    {
      title: '7. Outstanding Questions & Review Triggers',
      content: evaluation.executionPlan.missingInformation.join(' | '),
    },
  ];
  return { level: evaluation.engagementLevel, sections };
}

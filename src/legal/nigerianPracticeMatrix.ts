/**
 * src/legal/nigerianPracticeMatrix.ts — Extensible Nigerian Legal Practice
 * Strategy Matrix for ALOA™ (Part II).
 *
 * Encodes real Nigerian legal practice realities across 10 core practice areas:
 * legal frameworks, strategic considerations, evidential realities, common
 * missing information, default non-litigation & litigation options, and
 * professional safeguards.
 *
 * Pure TypeScript — zero React/Convex/LLM imports.
 */

export type NigerianPracticeArea =
  | 'civil_commercial_litigation'
  | 'land_property_real_estate'
  | 'tenancy_landlord_tenant'
  | 'debt_recovery_financial'
  | 'contract_commercial_advisory'
  | 'corporate_company_law'
  | 'employment_labour'
  | 'family_matrimonial_succession'
  | 'regulatory_administrative'
  | 'criminal_litigation_defence';

export interface PracticeMatrixEntry {
  area: NigerianPracticeArea;
  label: string;
  keywords: readonly string[];
  coreConcepts: readonly string[];
  strategicConsiderations: readonly string[];
  typicalMissingInfo: readonly string[];
  availableRoutes: readonly string[];
  jurisdictionNotes: string;
  safeguards: readonly string[];
  recommendedSkills: readonly string[];
}

export const NIGERIAN_PRACTICE_MATRIX: readonly PracticeMatrixEntry[] = [
  {
    area: 'civil_commercial_litigation',
    label: 'Civil & Commercial Litigation',
    keywords: ['lawsuit', 'writ of summons', 'originating summons', 'pleadings', 'injunction', 'written address', 'appeal', 'enforcement', 'judgment', 'claimant', 'defendant'],
    coreConcepts: ['cause of action', 'parties & capacity', 'jurisdiction', 'limitation', 'pre-action protocol', 'frontloading', 'affidavit & documentary evidence', 'enforcement'],
    strategicConsiderations: [
      'Whether litigation is proportionate to claim value and timeline.',
      'Whether urgent interim/protective relief is required to preserve the res.',
      'Evidential sufficiency and admissibility under the Evidence Act 2011 (as amended 2023).',
      'Practical enforceability of an eventual judgment against identifiable assets.',
    ],
    typicalMissingInfo: ['Applicable state/court jurisdiction', 'Accrual date for limitation check', 'Documentary proof of claim', 'Whether pre-action notice is required'],
    availableRoutes: ['Pre-action correspondence / ADR', 'Writ of Summons (contentious facts)', 'Originating Summons (document construction)', 'Interlocutory / protective application', 'Judgment enforcement'],
    jurisdictionNotes: 'Distinguish State High Court (residual), Federal High Court (s. 251 CFRN), NICN (s. 254C CFRN), and Magistrates’ Courts.',
    safeguards: ['Never file in a court lacking subject-matter jurisdiction.', 'Never suppress material facts on an ex parte application.'],
    recommendedSkills: ['court_rules_compliance', 'legal_research', 'litigation_process_drafting', 'pleading_drafting', 'written_address', 'judgment_enforcement'],
  },
  {
    area: 'land_property_real_estate',
    label: 'Land, Property & Real Estate',
    keywords: ['land', 'title', 'certificate of occupancy', 'c of o', 'deed of assignment', 'encroachment', 'trespass', 'boundary', 'survey', 'governor consent', 'lekki', 'building materials', 'possession'],
    coreConcepts: ['root of title', 'chain of title', 'Governor’s consent (Land Use Act)', 'registration/perfection', 'possession', 'trespass', 'survey plan', 'competing claims'],
    strategicConsiderations: [
      'Distinguish declaration of title, recovery of possession, trespass, and specific performance.',
      'Check whether construction/encroachment creates urgency for interim preservation.',
      'Verify whether a Land Registry search and survey verification are required before filing.',
      'Assess whether litigation could cloud title if documentation is incomplete.',
    ],
    typicalMissingInfo: ['Exact location/state of the land', 'Root of title and perfection status (Governor’s consent/registration)', 'Survey plan and current physical possession', 'Identity and title basis of opposing claimant'],
    availableRoutes: ['Land Registry & survey verification', 'Cease-and-desist / formal title notice', 'Negotiated boundary/title resolution', 'Writ of Summons + Motion for interlocutory injunction'],
    jurisdictionNotes: 'State High Court has residual jurisdiction over land title; Land Use Act applies nationwide with state-level consent/registration registries.',
    safeguards: ['Verify root of title before pleading ownership.', 'Distinguish client assertions of purchase from perfected legal title.'],
    recommendedSkills: ['legal_research', 'court_rules_compliance', 'litigation_process_drafting', 'pleading_drafting', 'motions_and_applications'],
  },
  {
    area: 'tenancy_landlord_tenant',
    label: 'Tenancy & Landlord-Tenant Disputes',
    keywords: ['tenant', 'landlord', 'quit notice', 'seven days notice', 'recovery of premises', 'rent arrears', 'eviction', 'tenancy', 'lease', 'service charge'],
    coreConcepts: ['nature of tenancy', 'statutory vs contractual notice', 'recovery of premises', 'rent arrears', 'breach of covenant', 'commercial vs residential'],
    strategicConsiderations: [
      'Do NOT treat Nigerian tenancy law as uniform across states (e.g. Lagos Tenancy Law 2011 vs other state Recovery of Premises laws).',
      'Verify whether valid statutory/contractual notices have already been served before issuing recovery steps.',
      'Assess whether negotiated surrender is faster and cheaper than contested recovery proceedings.',
    ],
    typicalMissingInfo: ['State where the property is located', 'Written tenancy agreement terms', 'Rent payment interval / nature of tenancy', 'Dates and proof of any notices already served'],
    availableRoutes: ['Verify state tenancy statute & agreement', 'Serve valid statutory Notice to Quit / 7 Days’ Notice', 'Negotiated surrender & arrears settlement', 'Recovery of Premises proceedings'],
    jurisdictionNotes: 'Tenancy statutes are strictly state-specific; never apply Lagos notice periods to another state without verification.',
    safeguards: ['Never generate a defective notice to quit when state or tenancy cycle is unverified.'],
    recommendedSkills: ['legal_research', 'contract_review', 'litigation_process_drafting'],
  },
  {
    area: 'debt_recovery_financial',
    label: 'Debt Recovery & Financial Disputes',
    keywords: ['owed', 'debt', 'loan', 'supply agreement', 'unpaid', 'invoice', 'repayment', 'guarantee', 'indebtedness', 'default', 'demand letter'],
    coreConcepts: ['contractual debt', 'invoices & delivery acknowledgement', 'part payments', 'interest', 'security/guarantees', 'dispute-resolution clause', 'recoverability'],
    strategicConsiderations: [
      'Evaluate strength of documentary proof (contract, waybills, invoices, acknowledgements).',
      'Assess whether the debt is genuinely disputed or pure liquidity default.',
      'Evaluate debtor solvency/assets and commercial viability of a structured repayment plan vs litigation.',
    ],
    typicalMissingInfo: ['Written agreement & dispute-resolution clause', 'Proof of delivery/performance & part-payments', 'Whether debtor disputes quality/liability', 'Known assets or security'],
    availableRoutes: ['Document & balance reconciliation', 'Formal Letter of Demand', 'Structured repayment / settlement agreement', 'Summary judgment / Undefended List / Writ', 'Garnishee / FiFa enforcement'],
    jurisdictionNotes: 'Check arbitration/ADR clauses first; banking/BOFIA matters may implicate Federal High Court s. 251(1)(d).',
    safeguards: ['Check limitation period and contractual notice prerequisites before threatening proceedings.'],
    recommendedSkills: ['contract_review', 'legal_research', 'litigation_process_drafting', 'judgment_enforcement'],
  },
  {
    area: 'contract_commercial_advisory',
    label: 'Contract & Commercial Advisory',
    keywords: ['contract', 'agreement', 'breach', 'termination', 'indemnity', 'warranty', 'liability', 'negotiation', 'renegotiate', 'commercial'],
    coreConcepts: ['formation', 'interpretation', 'performance', 'breach', 'termination', 'indemnities', 'limitation of liability', 'dispute resolution'],
    strategicConsiderations: [
      'Align legal advice with the client’s commercial objective (exit, cure, renegotiation, or damages).',
      'Evaluate termination risk (wrongful termination exposure) before serving termination notices.',
    ],
    typicalMissingInfo: ['Executed contract text', 'Notice and cure provisions', 'Quantified commercial exposure'],
    availableRoutes: ['Contract review & risk matrix', 'Cure / variation notice', 'Commercial renegotiation / ADR', 'Litigation or arbitration'],
    jurisdictionNotes: 'Confirm governing law and arbitration/forum-selection clauses.',
    safeguards: ['Distinguish mandatory statutory implied terms from negotiable commercial terms.'],
    recommendedSkills: ['contract_review', 'legal_opinion', 'legal_research'],
  },
  {
    area: 'corporate_company_law',
    label: 'Corporate & Company Law',
    keywords: ['cama', 'shareholder', 'director', 'board', 'incorporation', 'cac', 'winding up', 'insolvency', 'share transfer', 'corporate governance'],
    coreConcepts: ['CAMA 2020', 'corporate authority', 'shareholder rights', 'directors’ duties', 'CAC filings', 'insolvency/rescue'],
    strategicConsiderations: [
      'Verify corporate authority (MEMART, board/shareholder resolutions) under CAMA 2020.',
      'Assess business continuity and minority-protection remedies vs winding-up escalation.',
    ],
    typicalMissingInfo: ['CAC status / MEMART', 'Shareholding & board resolution records', 'Whether company is solvent'],
    availableRoutes: ['Corporate records & due diligence review', 'Shareholder/board resolution & negotiation', 'FHC petition / derivative or oppression relief'],
    jurisdictionNotes: 'Federal High Court exercises exclusive jurisdiction over CAMA company operations and winding-up (s. 251(1)(e) CFRN).',
    safeguards: ['Check CAMA 2020 statutory thresholds and subsequent amendments.'],
    recommendedSkills: ['legal_research', 'contract_review', 'legal_opinion'],
  },
  {
    area: 'employment_labour',
    label: 'Employment & Labour',
    keywords: ['employment', 'dismissal', 'termination', 'redundancy', 'salary', 'unpaid wages', 'employee', 'employer', 'nicn', 'disciplinary'],
    coreConcepts: ['employment contract', 'disciplinary procedure', 'termination vs dismissal', 'terminal benefits', 'NICN exclusive jurisdiction'],
    strategicConsiderations: [
      'National Industrial Court of Nigeria (NICN) holds exclusive jurisdiction under s. 254C CFRN.',
      'Assess compliance with contractual notice/disciplinary procedures and international best practices.',
    ],
    typicalMissingInfo: ['Letter of employment & staff handbook', 'Disciplinary / termination letters', 'Unpaid entitlements breakdown'],
    availableRoutes: ['Internal grievance / appeal review', 'Without-prejudice settlement negotiation', 'NICN Complaint / Originating process'],
    jurisdictionNotes: 'Exclusive jurisdiction: National Industrial Court of Nigeria (s. 254C CFRN 1999).',
    safeguards: ['Never route employment claims to State High Court or Federal High Court.'],
    recommendedSkills: ['legal_research', 'contract_review', 'litigation_process_drafting'],
  },
  {
    area: 'family_matrimonial_succession',
    label: 'Family, Matrimonial & Succession',
    keywords: ['divorce', 'custody', 'maintenance', 'matrimonial', 'probate', 'will', 'letters of administration', 'estate', 'deceased', 'succession'],
    coreConcepts: ['matrimonial reliefs', 'custody/welfare of child', 'probate & letters of administration', 'estate preservation', 'personal law'],
    strategicConsiderations: [
      'Prioritise protection of vulnerable interests and preservation of estate assets.',
      'Consider mediation/settlement where appropriate to avoid destructive escalation.',
    ],
    typicalMissingInfo: ['Marriage/birth/death certificates', 'Existence of a valid Will', 'Location and inventory of estate assets'],
    availableRoutes: ['Estate asset inventory & preservation', 'Mediation / family settlement', 'Probate / Letters of Administration application', 'Matrimonial Causes Petition'],
    jurisdictionNotes: 'High Court / Family Court for statutory marriages and probate; verify personal/customary law applicability.',
    safeguards: ['Maintain strict confidentiality and child-welfare primacy.'],
    recommendedSkills: ['legal_opinion', 'legal_research', 'affidavit_drafting'],
  },
  {
    area: 'regulatory_administrative',
    label: 'Regulatory & Administrative Law',
    keywords: ['regulator', 'licensing', 'statutory notice', 'administrative', 'judicial review', 'agency', 'permit', 'compliance', 'sanction'],
    coreConcepts: ['statutory vires', 'fair hearing', 'internal administrative appeal', 'judicial review', 'pre-action notice'],
    strategicConsiderations: [
      'Check mandatory pre-action notices and statutory internal appeal exhaustion before judicial review.',
      'Avoid self-incriminating admissions in regulatory correspondence.',
    ],
    typicalMissingInfo: ['Enabling statute & regulatory notice text', 'Deadlines for internal administrative appeal', 'Prior correspondence with regulator'],
    availableRoutes: ['Regulatory compliance & response letter', 'Internal administrative appeal', 'Judicial review (Originating Motion) / FHC review'],
    jurisdictionNotes: 'Federal regulatory agencies generally implicate Federal High Court (s. 251(1)(p)-(r) CFRN).',
    safeguards: ['Verify statutory limitation (e.g. Public Officers Protection Act) and pre-action notice periods.'],
    recommendedSkills: ['legal_research', 'legal_opinion', 'motions_and_applications'],
  },
  {
    area: 'criminal_litigation_defence',
    label: 'Criminal Litigation & Defence Support',
    keywords: ['arrest', 'detention', 'bail', 'police', 'efcc', 'charge', 'arraignment', 'criminal', 'prosecution', 'defence'],
    coreConcepts: ['constitutional rights on arrest/detention', 'bail', 'proof of evidence', 'fundamental rights enforcement', 'trial defence'],
    strategicConsiderations: [
      'Protect constitutional liberty (bail / s. 35 CFRN detention limits) and fair-hearing rights.',
      'Preserve lawful defence evidence and scrutinise prosecution proof of evidence.',
    ],
    typicalMissingInfo: ['Detaining agency and duration of detention', 'Charge sheet / proof of evidence', 'Court where matter is pending'],
    availableRoutes: ['Administrative bail / surety engagement', 'Formal bail application', 'Fundamental Rights Enforcement (FREP 2009)', 'Defence preparation & trial'],
    jurisdictionNotes: 'Match court to offence (Magistrates’, State High Court, or Federal High Court).',
    safeguards: ['Strict prohibition against obstruction of justice, witness tampering, or evidence manipulation.'],
    recommendedSkills: ['legal_research', 'motions_and_applications', 'affidavit_drafting', 'written_address'],
  },
] as const;

export function identifyPracticeArea(text: string): PracticeMatrixEntry {
  const lower = (text || '').toLowerCase();
  let best: PracticeMatrixEntry = NIGERIAN_PRACTICE_MATRIX[0];
  let bestScore = 0;

  for (const entry of NIGERIAN_PRACTICE_MATRIX) {
    let score = 0;
    for (const kw of entry.keywords) {
      if (lower.includes(kw)) score += kw.includes(' ') ? 2 : 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }

  return best;
}

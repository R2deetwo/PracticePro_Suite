/**
 * Folder taxonomy (classes A–F) and metadata inheritance — Layer 2.
 *
 * A folder carries metadata: product, jurisdiction, authorityFloor (minimum
 * acceptable source authority for items it may contain) and inheritanceMode.
 * A child folder inherits every parent value it does not itself set. In
 * "strict" mode (the default) a child may only TIGHTEN the authority floor
 * (raise the minimum rank) — it can never loosen it, so a permissive
 * sub-folder cannot be used to smuggle weak sources into a strict folder.
 *
 * No imports: unit-tested with Node's native TypeScript runner.
 */

export type FolderClass =
  | 'A_agent_instructions'
  | 'B_knowledge_reference'
  | 'C_templates_examples'
  | 'D_procedures_workflows'
  | 'E_approved_institutional'
  | 'F_evaluation_testing';

export interface FolderClassSpec {
  key: FolderClass;
  label: string;
  description: string;
  /** Default minimum authority for items allowed in this class (1 strongest … 8 unverified). */
  defaultAuthorityFloor: number;
}

export const FOLDER_CLASSES: readonly FolderClassSpec[] = [
  {
    key: 'A_agent_instructions',
    label: 'A — Agent Instructions',
    description: 'System instructions and protocol fragments that tell an agent how to behave. Never mixed with reference data.',
    defaultAuthorityFloor: 7,
  },
  {
    key: 'B_knowledge_reference',
    label: 'B — Knowledge & Reference',
    description: 'Legislation, rules, case law, guidance and commentary an agent may cite.',
    defaultAuthorityFloor: 6,
  },
  {
    key: 'C_templates_examples',
    label: 'C — Templates & Examples',
    description: 'Document skeletons, precedent drafts and worked examples used as formatting/structure references.',
    defaultAuthorityFloor: 7,
  },
  {
    key: 'D_procedures_workflows',
    label: 'D — Procedures & Workflows',
    description: 'Step-by-step practice procedures (filing steps, notices, timelines) an agent follows.',
    defaultAuthorityFloor: 6,
  },
  {
    key: 'E_approved_institutional',
    label: 'E — Approved Institutional Knowledge',
    description: 'Firm-specific know-how explicitly approved by a partner. Confidential — never shared across firms.',
    defaultAuthorityFloor: 7,
  },
  {
    key: 'F_evaluation_testing',
    label: 'F — Evaluation & Testing',
    description: 'Golden examples, rubrics and regression fixtures used to evaluate agent output.',
    defaultAuthorityFloor: 8,
  },
] as const;

export function isFolderClass(value: string): value is FolderClass {
  return FOLDER_CLASSES.some((c) => c.key === value);
}

export function folderClassSpec(key: string): FolderClassSpec {
  return FOLDER_CLASSES.find((c) => c.key === key) || FOLDER_CLASSES[1];
}

export type InheritanceMode = 'strict' | 'open';

export interface FolderLike {
  _id?: string;
  id?: string;
  key: string;
  name: string;
  folderClass: string;
  parentId?: string | null;
  product: string;
  jurisdiction: string;
  authorityFloor?: number | null;
  inheritanceMode?: string | null;
  description?: string | null;
  sortOrder?: number | null;
}

export interface ResolvedFolderMetadata {
  product: string;
  jurisdiction: string;
  authorityFloor: number;
  inheritanceMode: InheritanceMode;
  /** Root → leaf ids used to resolve the metadata (for audit/UI breadcrumbs). */
  pathIds: string[];
  /** Set when a child tried to loosen a strict parent's floor (the parent value is kept). */
  floorClamped: boolean;
}

export const MAX_FOLDER_DEPTH = 16;

function folderIdOf(folder: FolderLike): string {
  return String(folder._id || folder.id || folder.key);
}

/**
 * Resolve a folder's effective metadata by walking from the root to the folder.
 * Child values override parents; in strict mode the authority floor can only rise.
 * Throws on a parent cycle or excessive depth.
 */
export function resolveFolderMetadata(
  folder: FolderLike,
  foldersById: ReadonlyMap<string, FolderLike>,
): ResolvedFolderMetadata {
  // Build the chain leaf → root.
  const chain: FolderLike[] = [];
  const seen = new Set<string>();
  let current: FolderLike | undefined = folder;
  while (current) {
    const id = folderIdOf(current);
    if (seen.has(id)) throw new Error(`Folder inheritance cycle detected at "${current.key}"`);
    seen.add(id);
    chain.push(current);
    if (chain.length > MAX_FOLDER_DEPTH) throw new Error(`Folder nesting exceeds ${MAX_FOLDER_DEPTH} levels`);
    current = current.parentId ? foldersById.get(current.parentId) : undefined;
  }
  chain.reverse(); // root → leaf

  const root = chain[0];
  const spec = folderClassSpec(root.folderClass);
  let product = root.product || 'all';
  let jurisdiction = root.jurisdiction || 'all';
  let authorityFloor = root.authorityFloor ?? spec.defaultAuthorityFloor;
  let inheritanceMode: InheritanceMode = root.inheritanceMode === 'open' ? 'open' : 'strict';
  let floorClamped = false;

  for (const node of chain.slice(1)) {
    if (node.product && node.product !== 'inherit') product = node.product;
    if (node.jurisdiction && node.jurisdiction !== 'inherit') jurisdiction = node.jurisdiction;
    if (node.inheritanceMode === 'open' || node.inheritanceMode === 'strict') inheritanceMode = node.inheritanceMode;
    if (node.authorityFloor !== undefined && node.authorityFloor !== null) {
      if (inheritanceMode === 'strict' && node.authorityFloor < authorityFloor) {
        // Child tried to loosen the floor — keep the stricter parent value.
        floorClamped = true;
      } else {
        authorityFloor = node.authorityFloor;
      }
    }
  }

  return {
    product,
    jurisdiction,
    authorityFloor,
    inheritanceMode,
    pathIds: chain.map(folderIdOf),
    floorClamped,
  };
}

/** Validate an item against its folder's resolved metadata. Returns violation reasons (empty = ok). */
export function validateItemAgainstFolder(
  item: { authorityRank: number; jurisdiction: string; product: string },
  meta: ResolvedFolderMetadata,
): string[] {
  const violations: string[] = [];
  if (item.authorityRank > meta.authorityFloor) {
    violations.push(`Authority rank ${item.authorityRank} is weaker than the folder floor (${meta.authorityFloor}).`);
  }
  if (meta.product !== 'all' && item.product !== 'all' && item.product !== meta.product) {
    violations.push(`Item product "${item.product}" does not match folder product "${meta.product}".`);
  }
  return violations;
}

// ─── Default (system) taxonomy ──────────────────────────────────────────────

export interface DefaultFolderSeed {
  key: string;
  name: string;
  folderClass: FolderClass;
  parentKey?: string;
  product: string;
  jurisdiction: string;
  authorityFloor?: number;
  description: string;
}

/**
 * Global default folders seeded under firmId "system". Firms see them and can
 * add firm-scoped folders alongside them. Seeds are deliberately few: they
 * establish the taxonomy, they do not pretend to hold knowledge the firm
 * has not supplied.
 */
export const DEFAULT_FOLDER_TAXONOMY: readonly DefaultFolderSeed[] = [
  { key: 'agent-instructions', name: 'Agent Instructions', folderClass: 'A_agent_instructions', product: 'all', jurisdiction: 'all', description: 'System instruction fragments (identity guardrails, protocols). Reference data is never stored here.' },
  { key: 'knowledge-reference', name: 'Knowledge & Reference', folderClass: 'B_knowledge_reference', product: 'all', jurisdiction: 'NG', description: 'Legislation, court rules, case law, official guidance and commentary.' },
  { key: 'templates-examples', name: 'Templates & Examples', folderClass: 'C_templates_examples', product: 'all', jurisdiction: 'NG', description: 'Precedent drafts and document skeletons.' },
  { key: 'templates-vega', name: 'Vega Legal Templates', folderClass: 'C_templates_examples', parentKey: 'templates-examples', product: 'vega', jurisdiction: 'NG', description: 'Litigation and corporate precedent drafts for legal practitioners.' },
  { key: 'templates-atrium', name: 'Atrium Property Templates', folderClass: 'C_templates_examples', parentKey: 'templates-examples', product: 'atrium', jurisdiction: 'NG', description: 'Tenancy, notices and property management precedent drafts.' },
  { key: 'procedures-workflows', name: 'Procedures & Workflows', folderClass: 'D_procedures_workflows', product: 'all', jurisdiction: 'NG', description: 'Filing steps, notice timelines and practice procedures.' },
  { key: 'approved-institutional', name: 'Approved Institutional Knowledge', folderClass: 'E_approved_institutional', product: 'all', jurisdiction: 'all', authorityFloor: 7, description: 'Firm know-how approved by a partner. Confidential to the firm.' },
  { key: 'evaluation-testing', name: 'Evaluation & Testing', folderClass: 'F_evaluation_testing', product: 'all', jurisdiction: 'all', authorityFloor: 8, description: 'Golden examples and regression fixtures for quality review.' },

  // ── Lagos Civil Procedure Intelligence Domain (ALOA X) ──────────────────
  { key: 'lagos-civil-procedure', name: 'Lagos Civil Procedure', folderClass: 'B_knowledge_reference', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 4, description: 'Authoritative Lagos State civil procedure knowledge domain for ALOA X (strictly scoped to Lagos civil litigation and applicable federal procedural statutes).' },
  { key: 'lagos-cp-00-governance-and-source-registry', name: '00 — Governance & Source Registry', folderClass: 'D_procedures_workflows', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 2, description: 'Source hierarchy, verification states, monitoring logs, and amendment approval rules for Lagos civil procedure.' },
  { key: 'lagos-cp-01-high-court-civil-procedure', name: '01 — High Court Civil Procedure', folderClass: 'B_knowledge_reference', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 2, description: 'High Court of Lagos State (Civil Procedure) Rules 2019, Orders, Rules, and amendments.' },
  { key: 'lagos-cp-02-practice-directions', name: '02 — Practice Directions', folderClass: 'B_knowledge_reference', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 2, description: 'Lagos State practice directions: Pre-Action Protocol, Fast Track, Commercial, E-Filing, Remote Hearings, Court Vacations, and Backlog.' },
  { key: 'lagos-cp-03-magistrates-courts', name: '03 — Magistrates’ Courts', folderClass: 'B_knowledge_reference', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 2, description: 'Magistrates’ Courts Law of Lagos State and Magistrates’ Courts (Civil Procedure) Rules 2009.' },
  { key: 'lagos-cp-04-sheriffs-and-civil-process', name: '04 — Sheriffs & Civil Process', folderClass: 'B_knowledge_reference', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG', authorityFloor: 2, description: 'Federal Sheriffs and Civil Process Act (Cap. S6 LFN 2004) and Judgments (Enforcement) Rules applicable in Lagos.' },
  { key: 'lagos-cp-05-originating-processes', name: '05 — Originating Processes', folderClass: 'D_procedures_workflows', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 3, description: 'Writ of Summons, Originating Summons, Originating Motion, Petition, and frontloading requirements.' },
  { key: 'lagos-cp-06-pleadings-and-responses', name: '06 — Pleadings & Responses', folderClass: 'D_procedures_workflows', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 3, description: 'Memorandum of Appearance, Statement of Claim, Statement of Defence, Counterclaim, Reply, and Set-Off.' },
  { key: 'lagos-cp-07-interlocutory-proceedings', name: '07 — Interlocutory Proceedings', folderClass: 'D_procedures_workflows', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 3, description: 'Motions on Notice, Ex Parte Applications, Injunctions, Summary Judgment, Joinder, and Extension of Time.' },
  { key: 'lagos-cp-08-service-and-notice', name: '08 — Service & Notice', folderClass: 'D_procedures_workflows', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 3, description: 'Personal service, substituted service, service outside Lagos (SCPA s. 96–99), corporate service, electronic service, and proof of service.' },
  { key: 'lagos-cp-09-case-management-and-trial', name: '09 — Case Management & Trial', folderClass: 'D_procedures_workflows', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 3, description: 'Pre-Trial Conference / Case Management Conference, ADR referral, subpoenas, trial sequence, and final written addresses.' },
  { key: 'lagos-cp-10-judgments-and-enforcement', name: '10 — Judgments & Enforcement', folderClass: 'D_procedures_workflows', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 3, description: 'Writ of FiFa, Garnishee proceedings, Possession, Committal (Forms 48/49), Judgment Summons, and post-judgment interest.' },
  { key: 'lagos-cp-11-appeals-and-post-judgment', name: '11 — Appeals & Post-Judgment', folderClass: 'D_procedures_workflows', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 3, description: 'Notices of Appeal, leave to appeal, stay of execution, compilation of records, and appellate timelines.' },
  { key: 'lagos-cp-12-probate-family-and-specialised', name: '12 — Probate, Family & Specialised', folderClass: 'B_knowledge_reference', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 3, description: 'Probate and administration, Family Court, Commercial Division, Land, and statutory special procedures in Lagos.' },
  { key: 'lagos-cp-13-forms-formatting-and-filing', name: '13 — Forms, Formatting & Filing', folderClass: 'C_templates_examples', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 4, description: 'Prescribed court forms, captioning, jurat, franking, signature compliance, and registry filing requirements.' },
  { key: 'lagos-cp-14-deadlines-and-time-computation', name: '14 — Deadlines & Time Computation', folderClass: 'D_procedures_workflows', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 2, description: 'Deterministic computation of response windows, limitation periods, court vacations, weekends, and public holidays.' },
  { key: 'lagos-cp-15-caselaw-and-interpretation', name: '15 — Case Law & Interpretation', folderClass: 'B_knowledge_reference', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 3, description: 'Appellate and High Court judicial interpretations of Lagos civil procedure rules and SCPA.' },
  { key: 'lagos-cp-16-validation-and-evaluation', name: '16 — Validation & Evaluation', folderClass: 'F_evaluation_testing', parentKey: 'lagos-civil-procedure', product: 'vega', jurisdiction: 'NG-LA', authorityFloor: 8, description: 'Compliance rubrics, golden civil litigation workflows, and regression evaluation fixtures.' },
] as const;

export interface LagosDomainUnitMetadata {
  folderKey: string;
  logicalCode: string;
  purpose: string;
  jurisdictionScope: 'NG-LA' | 'NG';
  authorityTypes: readonly string[];
  retrievalMaxItems: number;
  linkedEngines: readonly string[];
  linkedSkills: readonly string[];
  boundaryRule: string;
}

export const LAGOS_CP_DOMAIN_METADATA: readonly LagosDomainUnitMetadata[] = [
  { folderKey: 'lagos-cp-00-governance-and-source-registry', logicalCode: '00_GOVERNANCE_AND_SOURCE_REGISTRY', purpose: 'Source register, hierarchy, and approval state governance', jurisdictionScope: 'NG-LA', authorityTypes: ['legislation', 'gazette', 'practice_direction'], retrievalMaxItems: 4, linkedEngines: ['sourceRegistry', 'ruleModel'], linkedSkills: ['authority_verification'], boundaryRule: 'Excludes unverified or non-Lagos sources.' },
  { folderKey: 'lagos-cp-01-high-court-civil-procedure', logicalCode: '01_HIGH_COURT_CIVIL_PROCEDURE', purpose: 'HCLS (Civil Procedure) Rules 2019 Orders and Rules', jurisdictionScope: 'NG-LA', authorityTypes: ['rules_of_court', 'amendment'], retrievalMaxItems: 10, linkedEngines: ['jurisdiction', 'processSelection', 'compliance'], linkedSkills: ['court_rules_compliance', 'litigation_process_drafting'], boundaryRule: 'Applies strictly to Lagos State High Court civil proceedings.' },
  { folderKey: 'lagos-cp-02-practice-directions', logicalCode: '02_PRACTICE_DIRECTIONS', purpose: 'Official Lagos Judiciary Practice Directions', jurisdictionScope: 'NG-LA', authorityTypes: ['practice_direction', 'court_notice'], retrievalMaxItems: 8, linkedEngines: ['processSelection', 'deadlines', 'compliance'], linkedSkills: ['court_rules_compliance'], boundaryRule: 'Distinguishes binding practice directions from administrative guidance.' },
  { folderKey: 'lagos-cp-03-magistrates-courts', logicalCode: '03_MAGISTRATES_COURTS', purpose: 'Lagos Magistrates Courts Law and 2009 Rules', jurisdictionScope: 'NG-LA', authorityTypes: ['legislation', 'rules_of_court'], retrievalMaxItems: 8, linkedEngines: ['jurisdiction', 'processSelection'], linkedSkills: ['court_rules_compliance'], boundaryRule: 'Applies strictly to Lagos Magistrates Courts within statutory monetary/subject limits.' },
  { folderKey: 'lagos-cp-04-sheriffs-and-civil-process', logicalCode: '04_SHERIFFS_AND_CIVIL_PROCESS', purpose: 'Federal SCPA & Judgments (Enforcement) Rules in Lagos', jurisdictionScope: 'NG', authorityTypes: ['legislation', 'subsidiary_legislation'], retrievalMaxItems: 8, linkedEngines: ['serviceAndEnforcement'], linkedSkills: ['judgment_enforcement'], boundaryRule: 'Federal statute applicable across Nigeria including Lagos; never conflated with state rules.' },
  { folderKey: 'lagos-cp-05-originating-processes', logicalCode: '05_ORIGINATING_PROCESSES', purpose: 'Commencement routes and frontloading', jurisdictionScope: 'NG-LA', authorityTypes: ['rules_of_court', 'prescribed_form'], retrievalMaxItems: 8, linkedEngines: ['processSelection', 'processComposition', 'compliance'], linkedSkills: ['litigation_process_drafting', 'procedural_bundle_planning'], boundaryRule: 'Requires verified court/route compatibility before drafting.' },
  { folderKey: 'lagos-cp-06-pleadings-and-responses', logicalCode: '06_PLEADINGS_AND_RESPONSES', purpose: 'Appearance, Statement of Claim, Defence, Counterclaim, Reply', jurisdictionScope: 'NG-LA', authorityTypes: ['rules_of_court'], retrievalMaxItems: 8, linkedEngines: ['processComposition', 'deadlines'], linkedSkills: ['pleading_drafting'], boundaryRule: 'Lagos High Court / Magistrates pleadings only.' },
  { folderKey: 'lagos-cp-07-interlocutory-proceedings', logicalCode: '07_INTERLOCUTORY_PROCEEDINGS', purpose: 'Motions on notice, ex parte, summary judgment, joinder', jurisdictionScope: 'NG-LA', authorityTypes: ['rules_of_court', 'case_law'], retrievalMaxItems: 8, linkedEngines: ['processSelection', 'processComposition'], linkedSkills: ['motions_and_applications', 'affidavit_drafting', 'written_address'], boundaryRule: 'Excludes non-civil criminal motions.' },
  { folderKey: 'lagos-cp-08-service-and-notice', logicalCode: '08_SERVICE_AND_NOTICE', purpose: 'Service modes, inter-state endorsements, proof of service', jurisdictionScope: 'NG-LA', authorityTypes: ['rules_of_court', 'legislation'], retrievalMaxItems: 8, linkedEngines: ['serviceAndEnforcement', 'deadlines'], linkedSkills: ['court_rules_compliance'], boundaryRule: 'Distinguishes service authority from execution authority.' },
  { folderKey: 'lagos-cp-09-case-management-and-trial', logicalCode: '09_CASE_MANAGEMENT_AND_TRIAL', purpose: 'CMC, ADR referral, trial sequence, final addresses', jurisdictionScope: 'NG-LA', authorityTypes: ['rules_of_court', 'practice_direction'], retrievalMaxItems: 6, linkedEngines: ['processComposition', 'deadlines'], linkedSkills: ['written_address', 'matter_intelligence'], boundaryRule: 'Lagos CMC / trial procedure only.' },
  { folderKey: 'lagos-cp-10-judgments-and-enforcement', logicalCode: '10_JUDGMENTS_AND_ENFORCEMENT', purpose: 'Garnishee, FiFa, Committal, Possession, Judgment Summons', jurisdictionScope: 'NG-LA', authorityTypes: ['legislation', 'rules_of_court'], retrievalMaxItems: 8, linkedEngines: ['serviceAndEnforcement', 'deadlines'], linkedSkills: ['judgment_enforcement'], boundaryRule: 'SCPA + Judgments (Enforcement) Rules.' },
  { folderKey: 'lagos-cp-11-appeals-and-post-judgment', logicalCode: '11_APPEALS_AND_POST_JUDGMENT', purpose: 'Appeals from Magistrates to High Court and High Court to Court of Appeal', jurisdictionScope: 'NG-LA', authorityTypes: ['legislation', 'rules_of_court'], retrievalMaxItems: 6, linkedEngines: ['processSelection', 'deadlines'], linkedSkills: ['litigation_process_drafting', 'written_address'], boundaryRule: 'Distinguishes High Court appellate rules from Court of Appeal Act.' },
  { folderKey: 'lagos-cp-12-probate-family-and-specialised', logicalCode: '12_PROBATE_FAMILY_AND_SPECIALISED', purpose: 'Probate, Family Court, Commercial & Land divisions', jurisdictionScope: 'NG-LA', authorityTypes: ['legislation', 'rules_of_court', 'practice_direction'], retrievalMaxItems: 6, linkedEngines: ['jurisdiction', 'processSelection'], linkedSkills: ['litigation_process_drafting'], boundaryRule: 'Specialised Lagos statutory regimes only.' },
  { folderKey: 'lagos-cp-13-forms-formatting-and-filing', logicalCode: '13_FORMS_FORMATTING_AND_FILING', purpose: 'Prescribed forms, jurat, franking, e-filing', jurisdictionScope: 'NG-LA', authorityTypes: ['prescribed_form', 'practice_direction'], retrievalMaxItems: 6, linkedEngines: ['processComposition', 'compliance'], linkedSkills: ['litigation_process_drafting', 'affidavit_drafting'], boundaryRule: 'Templates never override statutory/rule requirements.' },
  { folderKey: 'lagos-cp-14-deadlines-and-time-computation', logicalCode: '14_DEADLINES_AND_TIME_COMPUTATION', purpose: 'Deterministic court time computation and limitation', jurisdictionScope: 'NG-LA', authorityTypes: ['rules_of_court', 'legislation'], retrievalMaxItems: 6, linkedEngines: ['deadlines'], linkedSkills: ['court_rules_compliance'], boundaryRule: 'Only verified rule windows; missing rules return NEEDS_LEGAL_REVIEW.' },
  { folderKey: 'lagos-cp-15-caselaw-and-interpretation', logicalCode: '15_CASELAW_AND_INTERPRETATION', purpose: 'Binding appellate & High Court interpretations', jurisdictionScope: 'NG-LA', authorityTypes: ['case_law'], retrievalMaxItems: 6, linkedEngines: ['compliance'], linkedSkills: ['legal_research', 'authority_verification'], boundaryRule: 'Verified citations only; never overrides primary legislation.' },
  { folderKey: 'lagos-cp-16-validation-and-evaluation', logicalCode: '16_VALIDATION_AND_EVALUATION', purpose: 'Compliance rubrics and regression evaluation fixtures', jurisdictionScope: 'NG-LA', authorityTypes: ['evaluation_fixture'], retrievalMaxItems: 4, linkedEngines: ['compliance'], linkedSkills: ['court_rules_compliance'], boundaryRule: 'Evaluation fixtures never enter active legal corpus.' },
] as const;

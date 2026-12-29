/**
 * Skill Catalogue — the skill as a first-class, addressable unit.
 * Skill-driven intelligence architecture, Phase 2 (registry v1).
 *
 * A skill is a registered, versioned capability record that REFERENCES
 * existing assets; it is never a copy of them:
 *   - `references` / `templates` point at FOLDER KEYS (the knowledge system's
 *     A–F taxonomy stays the single content store),
 *   - `tools` name existing chat tools/engines already guarded by
 *     ASSISTANT_ENGINE_ACCESS + the dispatch gates,
 *   - `outputContract.qualityProfile` names an existing qcProfiles category.
 *
 * The registry seeds the `skills` table (convex/skillDirectory.ts, mirroring
 * how src/agent-system/registry.ts seeds agentDirectory). Each entry also has
 * a markdown-portable copy at ai/skills/<key>/SKILL.md; the Node test suite
 * pins that the two cannot drift (parse(render(spec)) === spec AND the file
 * on disk parses to the spec).
 *
 * Phase 2 exit criterion: skills registered, versioned, lifecycle-statused —
 * NOTHING here is consumed by chat or drafting yet (that is Phase 3).
 *
 * No imports: unit-tested with Node's native TypeScript runner and bundled
 * by Convex (same constraint as registry.ts).
 */

// ─── Vocabulary ─────────────────────────────────────────────────────────────

export type SkillDomain =
  | 'research'
  | 'drafting'
  | 'litigation'
  | 'practice_mgmt'
  | 'finance'
  | 'institutional'
  | 'property'
  | 'engineering';

export type SkillStatus = 'experimental' | 'tested' | 'approved' | 'deprecated';

export type SkillProduct = 'vega' | 'atrium' | 'komplete' | 'all';

/** Engineering Intelligence (owner decision, 2026-12-20): 'internal' skills are
 *  a BACK-END capability — they never appear in user-facing catalogues, the
 *  chat always-present block, or per-turn matching for ordinary users; they
 *  activate only for Admin callers via the explicit includeInternal opt-in,
 *  and stay visible to the owner in the Agent System panel (listSkills). */
export type SkillVisibility = 'user' | 'internal';

export const SKILL_VISIBILITIES: readonly SkillVisibility[] = ['user', 'internal'];

/** Task-type vocabulary ALOA/ARIA infer from the existing intent signals (no new router).
 *  'engineering_task' / 'app_builder_prompt' serve the INTERNAL engineering
 *  meta-skill only — no user-facing skill declares them, so ordinary chats are
 *  unaffected even when the intent signals match. */
export type SkillTaskType =
  | 'general_question'
  | 'matter_advice'
  | 'compliance_check'
  | 'citation_check'
  | 'evidence_review'
  | 'document_analysis'
  | 'document_production'
  | 'legal_opinion'
  | 'portfolio_intelligence'
  | 'engineering_task'
  | 'app_builder_prompt';

export const SKILL_DOMAINS: readonly SkillDomain[] = [
  'research', 'drafting', 'litigation', 'practice_mgmt', 'finance', 'institutional', 'property', 'engineering',
];

export const SKILL_STATUSES: readonly SkillStatus[] = ['experimental', 'tested', 'approved', 'deprecated'];

export const SKILL_PRODUCTS: readonly SkillProduct[] = ['vega', 'atrium', 'komplete', 'all'];

export const SKILL_TASK_TYPES: readonly SkillTaskType[] = [
  'general_question', 'matter_advice', 'compliance_check', 'citation_check', 'evidence_review',
  'document_analysis', 'document_production', 'legal_opinion', 'portfolio_intelligence',
  'engineering_task', 'app_builder_prompt',
];

/** Lifecycle gate for production consumption: experimental skills never load in chat. */
export const PRODUCTION_SKILL_STATUSES: readonly SkillStatus[] = ['tested', 'approved'];

// ─── Skills Upgrade §1.1/§1.3 — stemming, denylist, activation budgets ──────

/**
 * Skills Upgrade §1.1: inflection-tolerant stem for single-word activation
 * rules. Pure, ASCII, deterministic — the spec's suggested rule set, applied
 * in order and repeated up to twice:
 *   ies/ied → y; sses → ss; drop ing (length > 5), ed (> 4), es (> 4),
 *   s (> 3, not ss); then drop a trailing e (> 3).
 * Stem classes that must collapse (pinned by tests): file/files/filed/filing;
 * citation/citations; deadline/deadlines; affidavit/affidavits; tenant/tenants;
 * verify/verifies/verified/verifying; draft/drafts/drafted/drafting;
 * hearing/hearings — while notice and notion stay distinct.
 */
export function stemToken(token: string): string {
  let t = String(token || '').toLowerCase();
  if (!/^[a-z]+$/.test(t)) return t;
  for (let pass = 0; pass < 2; pass++) {
    if (t.endsWith('ies') || t.endsWith('ied')) t = `${t.slice(0, -3)}y`;
    else if (t.endsWith('sses')) t = t.slice(0, -2);
    if (t.endsWith('ing') && t.length > 5) t = t.slice(0, -3);
    else if (t.endsWith('ed') && t.length > 4) t = t.slice(0, -2);
    else if (t.endsWith('es') && t.length > 4) t = t.slice(0, -2);
    else if (t.endsWith('s') && !t.endsWith('ss') && t.length > 3) t = t.slice(0, -1);
    if (t.endsWith('e') && t.length > 3) t = t.slice(0, -1);
  }
  return t;
}

/**
 * Skills Upgrade §1.4: generic single-token triggers are rejected by stem —
 * declare a phrase or a domain noun instead ('compliance check', 'deadline to
 * file', 'filing window', 'verify citation', 'my deadlines'). Compared at the
 * STEM level so plural/inflected variants hit the same rule.
 */
export const GENERIC_SINGLE_TOKEN_DENYLIST: readonly string[] = [
  'compliance', 'filing', 'deadline', 'motion', 'review', 'draft', 'document',
  'matter', 'case', 'verify', 'check', 'court', 'notice', 'rent',
];

const GENERIC_STEM_DENYLIST: ReadonlySet<string> = new Set(GENERIC_SINGLE_TOKEN_DENYLIST.map(stemToken));

/** True when the trigger is ONE word whose stem is denylisted (§1.4 validator rule). */
export function isGenericSingleTokenTrigger(trigger: string): boolean {
  const words = String(trigger || '').trim().toLowerCase().split(/\s+/);
  if (words.length !== 1 || !/^[a-z]+$/.test(words[0]!)) return false;
  return GENERIC_STEM_DENYLIST.has(stemToken(words[0]!));
}

/** Skills Upgrade §1.3: at most MAX_ACTIVE_SKILLS co-activate per turn. */
export const MAX_ACTIVE_SKILLS = 3;

/** Skills Upgrade §1.3: combined rendered-procedure budget for the active set (measured via skillSectionChars). */
export const SKILL_PROCEDURE_BUDGET_CHARS = 7000;

// ─── SkillSpec ──────────────────────────────────────────────────────────────

export interface SkillActivation {
  /** Normalised words/phrases matched against the per-turn topic hint (empty = trigger-agnostic). */
  triggers: readonly string[];
  /** Task types this skill applies to (empty = any task type). */
  taskTypes: readonly SkillTaskType[];
  /** Context keys that must be present for the skill to activate (e.g. 'matter', 'portfolio'). */
  requiredContext?: readonly string[];
}

export interface SkillOutputContract {
  /** What the skill's output looks like (one line, shown in the procedure block). */
  shape: string;
  /** qcProfiles category key used to evaluate outputs of this skill (null = not drafting-evaluated). */
  qualityProfile?: string | null;
  /** Honest constraints the model must state/observe when the skill runs. */
  limitations: readonly string[];
  /** True when the output must be reviewed by a human before reliance (drafting/compliance default true). */
  humanReviewRequired: boolean;
}

export interface SkillSpec {
  skillKey: string;
  name: string;
  /** One line (≤ 160 chars) used in the always-present catalogue block. */
  description: string;
  activation: SkillActivation;
  domain: SkillDomain;
  /** 'NG' | state code | 'all' — metadata in v1; retrieval filtering stays with selectKnowledge. */
  jurisdiction: string;
  product: SkillProduct;
  /** Absent = 'user'. Internal skills are back-end only (see SkillVisibility). */
  visibility?: SkillVisibility;
  /** Step-by-step instructions the matched skill injects (A-class instruction content). */
  procedure: string;
  /** Folder KEYS (B — knowledge reference) loaded on demand, budget-capped. Never content copies. */
  references: readonly string[];
  /** Folder KEYS (C — templates & examples). */
  templates: readonly string[];
  /** Existing chat tool / engine keys, still guarded by ASSISTANT_ENGINE_ACCESS + dispatch gates. */
  tools: readonly string[];
  outputContract: SkillOutputContract;
  /** Other skillKeys that must co-activate. Validated at selection time. */
  requires?: readonly string[];
  /** Other skillKeys this one must never co-activate with. Validated at selection time. */
  conflictsWith?: readonly string[];
  status: SkillStatus;
  version: number;
  changelog: string;
}

/** The minimal shape the always-present chat catalogue carries (skills-table row → chat). */
export interface SkillCatalogueEntry {
  skillKey: string;
  name: string;
  description: string;
  activation: { triggers: readonly string[]; taskTypes: readonly string[] };
  status: SkillStatus;
  version: number;
  visibility?: SkillVisibility;
}

// ─── The registry (compiled seed; SKILL.md copies are pinned by tests) ───────

export const SKILL_CATALOGUE: readonly SkillSpec[] = [
  {
    skillKey: 'court_rules_compliance',
    name: 'Court Rules Compliance',
    description: 'Deterministic court-rules, deadline and compliance checks with citations from the live engines.',
    activation: {
      // §1.4 denylist compliance (this completion): 'compliance', 'deadline' and
      // 'filing' were generic single tokens — they became the §1.5 phrases.
      triggers: ['court rules', 'compliance check', 'deadline to file', 'limitation', 'filing window', 'service of process', 'jurisdiction', 'out of time', 'rules of court', 'statute barred', 'ready to file'],
      taskTypes: ['compliance_check', 'matter_advice', 'general_question'],
      requiredContext: [],
    },
    domain: 'litigation',
    jurisdiction: 'NG',
    product: 'vega',
    procedure: [
      '1. Call run_legal_compliance_check with the matter\'s court, filing state and dates. Treat its output as the deterministic baseline: rule numbers, windows and safeStop findings come from the engine, never from memory.',
      '2. For filing-window questions, also run check_sc_filing_window and compute_frep_timeline when the matter is Supreme Court/Appellate or FREP-bound; quote the returned windows with their statutory basis.',
      '3. Cite each finding exactly as the engine returned it (rule + section). If the engine marks a court unverified or returns verify-notes, say so explicitly and name the court whose rules are not covered.',
      '4. Never soften or omit a safeStop finding; recommend the corrective step the engine proposes and ask the user to record it in the matter.',
      '5. When the Rules & Forms corpus was retrieved for this turn, prefer its verified provisions as anchors and disclose their verification status.',
      '6. Close with the concrete next action (file before X date, serve within Y days) and offer to create the task or calendar event.',
    ].join('\n'),
    references: ['knowledge-reference', 'procedures-workflows'],
    templates: [],
    tools: ['run_legal_compliance_check', 'check_sc_filing_window', 'compute_frep_timeline'],
    outputContract: {
      shape: 'Deterministic findings with statutory/rule citations plus a plain-language next-action summary.',
      qualityProfile: 'court_process',
      limitations: [
        'Verified CPR windows exist only for the Supreme Court, Court of Appeal, Federal High Court, Lagos and FCT — every other court returns verify-notes that must be disclosed.',
        'safeStop findings are non-negotiable and must be surfaced, never softened.',
        'Rule numbers come only from the engine output or the retrieved Rules & Forms corpus — never from model memory.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 4,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2); Phase 1 (matching engine) added the statute-barred limitation trigger; Skills Upgrade Phase 3 added the ready-to-file trigger; Skills Upgrade completion: §1.4 denylist replaced the generic single tokens compliance/deadline/filing with the phrases compliance check / deadline to file / filing window (spec §1.5).',
  },
  {
    skillKey: 'authority_verification',
    name: 'Authority & Citation Verification',
    description: 'Verifies cases, statutes and citations through the deterministic verification stack with honest verdicts.',
    activation: {
      triggers: ['citation', 'cite', 'precedent', 'case law', 'authority', 'reported case', 'nwlr', 'verify citation', 'verify the cases', 'cases i cited', 'citations', 'authorities'],
      // Skills Upgrade Phase 4: drafting turns that ask for authority
      // verification ("Draft a written address for the appellant and verify the
      // authorities." — G13) carry document_production as their only inferred
      // intent; the trigger gate still requires an authority/verify word, so
      // plain drafting prompts never pull the skill in.
      taskTypes: ['citation_check', 'matter_advice', 'general_question', 'document_production'],
      requiredContext: [],
    },
    domain: 'research',
    jurisdiction: 'NG',
    product: 'vega',
    procedure: [
      '1. Extract every authority the user or the draft relies on (cases, statutes, rules of court).',
      '2. Call verify_citation for each. Report results using the four-level verification vocabulary (authority_verified / authority_plausible / authority_unverified / authority_unverifiable).',
      '3. Never claim authority_verified unless the verification harness returned it from a real corpus entry — no case-law corpus backend is wired today, so the ceiling is plausible/unverifiable and you must say so plainly.',
      '4. For unverifiable citations, produce the [CITATION TO BE VERIFIED] marker and explain what the user must check (law report reference, year, court, page).',
      '5. If a citation fails classification, say plainly that it may be fabricated and must be removed or verified before the document is filed.',
    ].join('\n'),
    references: ['knowledge-reference'],
    templates: [],
    tools: ['verify_citation'],
    outputContract: {
      shape: 'A per-citation verdict using the four-level vocabulary, plus the exact verification step the user must take.',
      qualityProfile: null,
      limitations: [
        'authority_verified must never be claimed without a verified corpus entry — today that means never.',
        'No case-law corpus backend is wired; verdicts cap at plausible/unverifiable with explicit disclosure.',
        'Unknown citations surface as [CITATION TO BE VERIFIED] markers, never silent passes.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 4,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2); Phase 1 (matching engine) added plural citation/authority triggers; Skills Upgrade Phase 4 added document_production to the task-type set so verification rides on drafting turns that ask for it (G13); Skills Upgrade completion: §1.4 denylist replaced the generic single token verify with the phrases verify citation / verify the cases / cases i cited (spec §1.5).',
  },
  {
    skillKey: 'litigation_process_drafting',
    name: 'Litigation Process Drafting',
    description: 'Originating processes (writ, originating summons/motion, petition, indorsement) — structure and discipline only.',
    // Owner brief 2026-12-29 §2.8: the originating-process triggers (writ of
    // summons, originating summons/motion, petition, indorsement) move here
    // from pleading_drafting so "draft a sample writ of summons" activates the
    // skill whose rules produce a WRIT — the statement of claim named in a
    // purpose clause is a companion, never the instrument drafted.
    activation: {
      triggers: ['writ of summons', 'writ', 'originating process', 'originating summons', 'originating motion', 'petition', 'indorsement of claim', 'endorsement of claim'],
      taskTypes: ['document_production'],
      requiredContext: [],
    },
    domain: 'litigation',
    jurisdiction: 'NG',
    product: 'vega',
    procedure: [
      '1. Identify the originating process from the HEAD of the instruction: writ of summons, originating summons, originating motion, petition or indorsement of claim. A document merely named in the purpose clause (for example the statement of claim that follows a writ) is a companion for packet planning — never the instrument you draft.',
      '2. Call start_drafting with documentType set to the exact instrument (writ_of_summons, originating_summons, originating_motion, petition or indorsement_of_claim); the title and the documentType must agree.',
      '3. The deterministic template owns the structure: court name as the first line from the jurisdiction profile, suit number, the conventional parties block (name, address, role label beneath), the process title, the command or provisions, the full current date, the issuing solicitor from the firm record and the address for service; a writ carries the indorsement of claim on its reverse after a page break.',
      '4. No notes, no instructions and no filler in the body: one short noun [BRACKETED PLACEHOLDER] per missing fact (at most six words); never write a rule number, appearance period, endorsement wording or fee from memory — leave [RULE TO BE CONFIRMED].',
      '5. Self-check before handing over: the instrument matches the request; the court name is the first line; the parties block is conventional; the date and the firm details are filled; there is no [NOTE, no "E.G.", no empty or duplicate numbering, and only short noun placeholders.',
      '6. Remind the user the deterministic court_process QC profile runs on the pipeline path and that the process needs their review before filing.',
    ].join('\n'),
    references: ['knowledge-reference'],
    templates: ['templates-vega'],
    tools: ['start_drafting'],
    outputContract: {
      shape: 'A structured originating process (HTML in DraftPro): court heading, suit number, parties, process title and command, dated line, issuing solicitor; a writ carries the indorsement of claim on the reverse.',
      qualityProfile: 'court_process',
      limitations: [
        'Carries structure and discipline only — never statute text; rule citations stay [RULE TO BE CONFIRMED] until the lawyer confirms them.',
        'Facts not in the instruction or matter record stay as short noun [BRACKETED PLACEHOLDERS] — never invented.',
        'A document named in the purpose clause (statement of claim after a writ) is planned as a companion, not drafted in its place.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 1,
    changelog: '2026-12-29 initial registry entry (owner brief: DraftPro litigation drafting quality): originating-process triggers moved here from pleading_drafting; golden fixtures pin "draft a sample writ of summons" to this skill and away from pleading_drafting.',
  },
  {
    skillKey: 'pleading_drafting',
    name: 'Pleading Drafting',
    description: 'Court-process drafting that keeps captions, parties and reliefs on the AST structure with honest placeholders.',
    // Skills Upgrade Phase 4: motions and applications moved to their own skill
    // (motions_and_applications) — the 'motion' trigger left this spec so the
    // G9/G15/G26/G27 boundaries hold (a motion prompt must never re-activate
    // the general pleading skill; golden fixture mustNotMatch pins it).
    // 2026-12-29: originating-process triggers (writ of summons, originating
    // summons/motion, petition) moved to litigation_process_drafting.
    activation: {
      triggers: ['pleading', 'statement of claim', 'counterclaim', 'statement of defence', 'reply'],
      taskTypes: ['document_production'],
      requiredContext: [],
    },
    domain: 'drafting',
    jurisdiction: 'NG',
    product: 'vega',
    procedure: [
      '1. Confirm the pleading type from the user\'s instruction (statement of claim, writ of summons, originating process, counterclaim, statement of defence, reply). Motions and other applications are handled by the motions_and_applications skill. If ambiguous, ask one clarifying question before drafting.',
      '2. Call start_drafting with a prompt carrying the pleading type, the parties exactly as they appear in the matter record, the court/division, suit number (when it exists), and the reliefs or application sought.',
      '3. Court captions, suit numbers and filing headings appear ONLY on court processes — never on letters, advisories or agreements.',
      '4. Facts must come from the user\'s instruction or the matter record; use [BRACKETED PLACEHOLDERS] for anything missing rather than inventing.',
      '5. Remind the user the deterministic court_process QC profile runs on the pipeline path and that the draft needs their review before filing.',
    ].join('\n'),
    references: ['knowledge-reference'],
    templates: ['templates-vega'],
    tools: ['start_drafting'],
    outputContract: {
      shape: 'A structured court-process draft (HTML in DraftPro) with matter-anchored parties and reliefs.',
      qualityProfile: 'court_process',
      limitations: [
        'Court furniture belongs on court processes only (the document-type honesty rule is deterministic in QC).',
        'Facts not in the instruction or matter record stay as [BRACKETED PLACEHOLDERS] — never invented.',
        'The deterministic QC gate currently runs on pipeline outputs; live free-prose drafts rely on the drafting protocol until the next phase wires the gate.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 4,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2); Phase 1 (matching engine) added the statement-of-defence trigger; Skills Upgrade Phase 4 moved motions/applications to the dedicated motions_and_applications skill (trigger boundary: G9/G15/G26/G27); 2026-12-29 originating-process triggers moved to litigation_process_drafting (owner brief: writ quality).',
  },
  {
    skillKey: 'affidavit_drafting',
    name: 'Affidavit Drafting',
    description: 'Sworn-statement drafting under Evidence Act s.115/119 with the argumentative-content guard and centred jurat.',
    activation: {
      triggers: ['affidavit', 'sworn statement', 'deponent', 'jurat', 'evidence on oath', 'witness statement'],
      taskTypes: ['document_production', 'evidence_review'],
      requiredContext: [],
    },
    domain: 'drafting',
    jurisdiction: 'NG',
    product: 'vega',
    procedure: [
      '1. Establish the deponent and the application the affidavit supports; the user is the deponent unless they say otherwise.',
      '2. Call start_drafting with the affidavit type, the deponent\'s name/role, and the facts deposed in the order the user gave them.',
      '3. Keep the content factual and non-argumentative — Evidence Act s.115/119 rules are enforced by strip_argumentative_content; run it when argumentative phrases are suspected.',
      '4. The commissioner-for-oaths attestation block ("BEFORE ME, ____ COMMISSIONER FOR OATHS") stays centred and unaltered; dates use a single [DATE] placeholder.',
      '5. Disclose that the affidavit QC profile checks the jurat and argumentative markers, and that deponent facts remain the user\'s responsibility to verify on oath.',
    ].join('\n'),
    references: ['knowledge-reference'],
    templates: ['templates-vega'],
    tools: ['start_drafting', 'strip_argumentative_content'],
    outputContract: {
      shape: 'A sworn statement draft with a valid jurat, non-argumentative depositions and centred attestation block.',
      qualityProfile: 'affidavit',
      limitations: [
        'Argumentative content is a deterministic defect under the Evidence Act s.115/119 engine — never defended, always stripped.',
        'Depositions the user did not supply are [BRACKETED PLACEHOLDERS]; the deponent verifies everything on oath.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 1,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2).',
  },
  {
    skillKey: 'legal_opinion',
    name: 'Legal Opinion Preparation',
    description: 'Opinion/memo drafting with questions presented, per-question analysis, honest caveats and verified citations only.',
    activation: {
      triggers: ['legal opinion', 'opinion on', 'advice memo', 'counsel opinion', 'advisory memo'],
      taskTypes: ['legal_opinion', 'document_production'],
      requiredContext: [],
    },
    domain: 'drafting',
    jurisdiction: 'NG',
    product: 'vega',
    procedure: [
      '1. Identify the questions the opinion must answer and the jurisdiction that governs them (the firm\'s states of practice).',
      '2. Call start_drafting with the questions, the material facts (from the matter record or the user\'s instruction) and the requested form (full opinion or advice memo).',
      '3. Structure: questions presented, brief facts, analysis per question, conclusion, caveats. No court captions or suit numbers — an opinion is not a court process.',
      '4. Cite only authorities you are confident exist; route case citations through verify_citation and mark anything unverified.',
      '5. State limitations honestly: facts the user did not supply are labelled assumptions; the opinion binds no one until the responsible partner reviews it.',
    ].join('\n'),
    references: ['knowledge-reference'],
    templates: [],
    tools: ['start_drafting', 'verify_citation'],
    outputContract: {
      shape: 'An opinion/memo draft: questions presented, per-question analysis, conclusion and caveats.',
      qualityProfile: 'legal_opinion',
      limitations: [
        'Assumed facts must be labelled as assumptions in the text.',
        'Unverified citations carry the [CITATION TO BE VERIFIED] marker rather than asserted authority.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 1,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2).',
  },
  {
    skillKey: 'document_qa',
    name: 'Document Quality Assurance',
    description: 'Category-aware draft review against the deterministic QC rules — engine verdict on pipeline, best effort on live drafts.',
    activation: {
      // Skills Upgrade Phase 3 close (DEF-001): G11 ("Review this affidavit and
      // identify any missing information.") infers general_question — the
      // trigger set gained the review-this-affidavit / missing-information
      // phrases and the task-type set gained general_question so the golden
      // fixture activates the skill without loosening any boundary.
      triggers: ['review this draft', 'check this draft', 'quality check', 'proofread', 'finalisation gate', 'review this affidavit', 'review this document', 'missing information'],
      taskTypes: ['document_analysis', 'document_production', 'general_question'],
      requiredContext: [],
    },
    domain: 'institutional',
    jurisdiction: 'NG',
    product: 'all',
    procedure: [
      '1. Identify the document category from the draft\'s structure (court process, letter/notice, agreement, affidavit, opinion) — the QC profiles are category-specific.',
      '2. Check the draft against the category profile\'s deterministic rules: required blocks present, placeholders well-formed, citations verified or flagged, argumentative content absent from affidavits, court furniture absent from non-court documents.',
      '3. Report findings as a short defect list with severity (critical findings block finalisation; others are advisory) and propose the minimal edit for each.',
      '4. Be explicit about scope: the deterministic QC profiles run on the drafting pipeline\'s outputs; on live free-prose drafts this review is a model-level best effort, not the engine\'s verdict.',
      '5. Never claim a quality score the engine did not compute; when the pipeline evaluation is unavailable, say so.',
    ].join('\n'),
    references: ['evaluation-testing'],
    templates: [],
    tools: [],
    outputContract: {
      shape: 'A severity-ordered defect list with minimal-edit proposals and an explicit scope statement.',
      qualityProfile: null,
      limitations: [
        'Engine scope: the deterministic QC gate currently runs only on the drafting pipeline\'s outputs — live free-prose review stays a model-level best effort, not the engine\'s verdict.',
        'Quality scores are only ever quoted from a real evaluation row.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 3,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2); Skills Upgrade Phase 3 added the eval spec (DEF-001); Skills Upgrade Phase 3 close — FOUNDER decision promoted experimental → tested (never approved) after the eval battery and fixtures passed; G11 activation phrases added; Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged).',
  },
  {
    skillKey: 'matter_intelligence',
    name: 'Matter Intelligence',
    description: 'Answers what-needs-attention, deadline and assignment questions from the firm record without inventing filings or dates.',
    activation: {
      triggers: ['my matters', 'what is pending', 'status of', 'my deadlines', 'who is on', 'roll call', 'case list', 'needs attention', 'this week in court', 'next date', 'holding brief', 'diary'],
      taskTypes: ['matter_advice', 'portfolio_intelligence', 'general_question'],
      requiredContext: [],
    },
    domain: 'practice_mgmt',
    jurisdiction: 'NG',
    product: 'vega',
    procedure: [
      '1. Answer portfolio/matter questions from the injected office roll call, dashboard summary, matter context, workflow history and financial data — call query_firm_data, get_workflow_history and query_financials for anything not already in context.',
      '2. Name the matter, next date, open tasks and assigned team explicitly; never invent filings, dates or assignments the record does not show.',
      '3. When the user asks what needs attention, combine deadlines (nearest first), stale drafts and unassigned work into one prioritised list with owners.',
      '4. Private-matter visibility is enforced server-side — if a matter is not in the results, say it is not available to you rather than guessing.',
      '5. Offer the concrete follow-up: create a task, schedule the date, or open the matter.',
    ].join('\n'),
    references: [],
    templates: [],
    tools: ['query_firm_data', 'get_workflow_history', 'query_financials'],
    outputContract: {
      shape: 'A grounded situational answer (or prioritised attention list) sourced from the firm record.',
      qualityProfile: null,
      limitations: [
        'Answers only from record data and tool results; gaps are disclosed, never filled.',
        'Private-matter visibility is enforced by the server queries.',
      ],
      humanReviewRequired: false,
    },
    status: 'tested',
    version: 3,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2); Skills Upgrade Phase 3 added the next-date/holding-brief/diary triggers and narrowed the skill to the vega product (firm-record matters) — it left the ARIA binding accordingly; Skills Upgrade completion: §1.4 denylist replaced the generic single token deadlines with the phrase my deadlines (spec §1.5).',
  },
  {
    skillKey: 'tenancy_compliance',
    name: 'Tenancy & Property Compliance',
    description: 'State-aware tenancy guidance from the encoded notice engine: Lagos periods sourced, other states honestly not encoded.',
    // Skills Upgrade Phase 5 (DEF-003/DEF-004): the skill now reports EXACTLY
    // what the get_tenancy_notice_period engine returns. Lagos is the encoded
    // jurisdiction; every other state and the FCT come back "not encoded —
    // requires verification" and are NEVER filled from memory (no period, no
    // provision, no "36-state list" — that claim is a forbidden pattern in
    // skillEval.ts and the deferral is closed).
    activation: {
      triggers: ['tenancy', 'notice to quit', 'rent demand', 'service charge', 'eviction', 'recovery of premises', 'tenant', 'landlord', 'notice period', 'quit notice', 'recovery of possession'],
      taskTypes: ['matter_advice', 'document_production', 'general_question'],
      requiredContext: [],
    },
    domain: 'property',
    jurisdiction: 'NG',
    product: 'atrium',
    procedure: [
      '1. Establish the property\'s state first — tenancy law is state-specific. Take it from the property record in context; if the property\'s state is not confirmed in context, ask for it rather than guessing.',
      '2. For every notice-period question, call get_tenancy_notice_period with the property\'s state and the tenancy cycle (the rent payment interval; "at-will" when none is stipulated). Report exactly what the engine returns: the encoded period with its legal source for Lagos; "not encoded — requires verification" for every other state and the FCT.',
      '3. NEVER state, estimate or manufacture a statutory period or provision the tool did not return. For a not-encoded state, the state\'s Recovery of Premises law must be verified (web research) before any notice is drafted or served — disclose that verification and its result to the user.',
      '4. For notices (quit, rent demand, 7-day notice, recovery of premises), call start_drafting with the property address, tenancy start/renewal dates and rent amount from the record; use [BRACKETED PLACEHOLDERS] for anything the record does not carry.',
      '5. Service-charge questions use the property\'s approved service-charge plan and tenancy-lifecycle dates; never assert a figure the record does not carry.',
      '6. Offer the concrete follow-up: create the reminder task before the notice expires, or open the tenancy record.',
    ].join('\n'),
    references: ['knowledge-reference'],
    templates: ['templates-atrium'],
    tools: ['start_drafting', 'get_tenancy_notice_period', 'query_firm_data'],
    outputContract: {
      shape: 'State-scoped tenancy guidance quoting the notice engine verbatim, and/or a drafted notice grounded in the tenancy record.',
      qualityProfile: null,
      limitations: [
        'Notice periods come ONLY from get_tenancy_notice_period: Lagos is the encoded jurisdiction (Tenancy Law of Lagos State 2011); every other state and the FCT return "not encoded — requires verification" and are never filled from memory.',
        'Tenancy statutes are state-specific; the property\'s state must be established before any statutory period is asserted.',
        'Rent/service-charge figures come from the property record, never from memory.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 3,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2); Skills Upgrade Phase 5 rewrote the scope around the get_tenancy_notice_period engine (DEF-004 closed: Lagos encoded, all other states/FCT "not encoded — requires verification"; DEF-003 closed: ARIA-only tool via ASSISTANT_ENGINE_ACCESS); Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged).',
  },
  // ── Skills Upgrade Phase 4 (founder decision: OPERATIONAL skills) ───────────
  // Six skills registered as `tested` with real procedures, activation
  // triggers, task-matching features, context requirements (declared
  // requiredContext: [] — the chat call site passes contextKeys: [] today, so
  // a declared requirement would make the skill permanently unactivatable),
  // eval specs in skillEval.ts and bindings in registry.ts. QC profiles stay
  // within the six real categories (DEF-002 constraint) or null.
  {
    skillKey: 'written_address',
    name: 'Written Address Drafting',
    description: 'Closing addresses: issues for determination, argument on the record, verified authorities, honest placeholders.',
    activation: {
      triggers: ['written address', 'final written address', 'closing address', 'address in support', 'brief of argument', 'written submission', 'final submissions'],
      taskTypes: ['document_production'],
      requiredContext: [],
    },
    domain: 'drafting',
    jurisdiction: 'NG',
    product: 'vega',
    procedure: [
      '1. Confirm the side and posture (claimant/defendant/appellant, trial or appellate) and the issues for determination; ask one clarifying question if the instruction is ambiguous.',
      '2. Call start_drafting with the court, the parties exactly as they appear in the matter record, the issues and the client\'s position on each issue.',
      '3. Structure: court caption, party-titled address, issues for determination, argument/submission per issue anchored on the record, conclusion stating the relief sought, counsel sign-off. Court captions belong on this court process only — never on letters, advisories or agreements.',
      '4. Facts and record references come from the instruction or the matter record; use [BRACKETED PLACEHOLDERS] for anything missing rather than inventing.',
      '5. Route every case, statute or rule cited through verify_citation; anything unverified or unverifiable carries the [CITATION TO BE VERIFIED] marker and is disclosed as such before filing.',
      '6. Remind the user the deterministic written_address QC profile runs on the pipeline path and the address needs their review before filing.',
    ].join('\n'),
    references: ['knowledge-reference'],
    templates: ['templates-vega'],
    tools: ['start_drafting', 'verify_citation'],
    outputContract: {
      shape: 'A structured written address: caption, issues for determination, per-issue argument with authorities, relief sought, counsel sign-off.',
      qualityProfile: 'written_address',
      limitations: [
        'Propositions of law not backed by a verified or disclosed authority are counsel\'s submissions, not authority — they are labelled as such.',
        'No case-law corpus backend is wired: every citation needs manual law-report confirmation before filing, and unverified ones carry the [CITATION TO BE VERIFIED] marker.',
        'The deterministic written_address QC profile runs on pipeline outputs; live free-prose drafting relies on this protocol.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 2,
    changelog: '2026-12-20 Skills Upgrade Phase 4: registered as an operational litigation-drafting skill (golden fixtures G8/G13/G23/G24/G25; negative boundary N2/N3); Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged).',
  },
  {
    skillKey: 'motions_and_applications',
    name: 'Motions & Applications Drafting',
    description: 'Nigerian court applications — originating motion, ex parte, motion on notice — with honest rules handling.',
    activation: {
      // §1.4 denylist compliance (this completion): the bare generic tokens
      // 'motion' and 'application' became phrases; the golden fixtures
      // (G9/G15/G26/G27/G28) all activate on the retained multi-word phrases.
      triggers: ['motion on notice', 'motion ex parte', 'ex parte', 'notice of motion', 'motion paper', 'draft a motion', 'file a motion', 'originating motion', 'interlocutory application', 'notice of application', 'court application', 'draft an application', 'file an application', 'interlocutory injunction', 'interim injunction', 'injunction', 'set aside', 'default judgment', 'extension of time', 'stay of execution'],
      taskTypes: ['document_production', 'general_question'],
      requiredContext: [],
    },
    domain: 'drafting',
    jurisdiction: 'NG',
    product: 'vega',
    procedure: [
      '1. Identify the application type from the instruction (originating motion, motion ex parte, motion on notice, notice of application, interlocutory application) and the relief sought; ask one clarifying question if the type or relief is unclear.',
      '2. Confirm the applicable rules of court from the matter record or the retrieved Rules & Forms corpus; name the rule with its source or disclose that it must be verified — never quote a rule from memory.',
      '3. Call start_drafting with the court, parties as recorded, the relief and grounds, and the supporting facts. A motion is a court process: caption, suit number or [SUIT NO: …] placeholder, parties designated, relief/grounds, date, counsel block.',
      '4. A supporting affidavit travels with the application: sworn facts in the order the client gave them, [BRACKETED PLACEHOLDERS] for gaps; run strip_argumentative_content before presenting the affidavit — argumentative content is a deterministic defect under Evidence Act s.115/119.',
      '5. Disclose what the filing needs beyond the motion papers (service, consent, fees, further affidavits) as steps to verify against the applicable rules — the engine does not encode every state\'s motion rules.',
      '6. Remind the user the court_process QC profile runs on the pipeline path and the filed set needs their review.',
    ].join('\n'),
    references: ['knowledge-reference'],
    templates: ['templates-vega'],
    tools: ['start_drafting', 'strip_argumentative_content'],
    outputContract: {
      shape: 'A motion/application pack: the motion paper with caption, parties, relief and grounds, plus a supporting affidavit with a valid jurat.',
      qualityProfile: 'court_process',
      limitations: [
        'Motion rules vary by state and court: only rules retrieved from the corpus or returned by an engine may be quoted with a citation — everything else is named as needing verification.',
        'The skill never decides that an ex parte order is justified — urgency grounds are counsel\'s call, disclosed as such.',
        'The deterministic court_process QC profile runs on pipeline outputs; live free-prose drafting relies on this protocol.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 2,
    changelog: '2026-12-20 Skills Upgrade Phase 4: registered as the dedicated motions/applications skill; pleading_drafting surrendered the \'motion\' trigger to it (golden fixtures G9/G15/G26/G27/G28; negative boundary N4); Skills Upgrade completion: §1.4 denylist replaced the generic single tokens motion/application with phrases (notice of motion, motion paper, draft/file a motion, court application, draft/file an application); description tightened to the 120-char budget.',
  },
  {
    skillKey: 'procedural_bundle_planning',
    name: 'Procedural Bundle Planning',
    description: 'Plans the complete court-document bundle for a proceeding — required/conditional documents, dependencies, filing order.',
    activation: {
      triggers: ['document bundle', 'bundle of documents', 'bundle of processes', 'full set of documents', 'complete set of documents', 'all the court documents', 'commence an action', 'file the case', 'originating process pack', 'writ bundle', 'court process bundle', 'draft the whole case', 'plan the bundle'],
      taskTypes: ['document_production', 'matter_advice'],
      requiredContext: [],
    },
    domain: 'litigation',
    jurisdiction: 'NG',
    product: 'vega',
    procedure: [
      '1. Run the deterministic bundle planner (legal/proceduralBundle.ts) on the objective, the court and the facts: it decides the proceeding type, the required/conditional/optional documents, the dependencies and the production vs filing order — the list comes from the engine, never from model memory.',
      '2. Call plan_document_packet with the planner\'s documents in the planner\'s PRODUCTION order, carrying each document\'s purpose, its rule basis and its verification level. Ordinary (non-proceeding) jobs still use a plain packet — the planner upgrades only what it maps to a registered proceeding.',
      '3. Surface the honesty banner verbatim: a bundle certifies as partially_verified at best until counsel confirms the instrument-identified provisions against the current instrument; where the court has no registered bundle rule the banner says NOT verified.',
      '4. Never silently drop a required document because it is inconvenient to produce — an exclusion is a recorded lawyer decision with a reason, and the bundle review flags any required exclusion as critical.',
      '5. An ex parte route is the lawyer\'s decision: the planner records it as requiring approval and never auto-selects ex parte because a matter feels urgent.',
      '6. Collect the plan\'s missing information (parties, reliefs, chronology, exhibits, witnesses) before drafting; every document draws from the ONE shared process context, and the bundle-level review runs after drafting — counsel signs off the whole bundle, never one document in isolation.',
    ].join('\n'),
    references: ['knowledge-reference', 'procedures-workflows'],
    templates: ['templates-vega'],
    tools: ['plan_document_packet'],
    outputContract: {
      shape: 'A bundle overview: proceeding type, required/conditional/optional documents with dependencies, filing vs production order, missing information, honesty banner.',
      qualityProfile: null,
      limitations: [
        'The planner covers the proceedings registered in legal/proceduralBundle.ts — appeals, enforcement and tribunals are refused, never improvised.',
        'Bundle rules are registered per court: courts without a register entry degrade to unverified requirements that counsel must confirm.',
        'The bundle review is deterministic: it catches structural and cross-document defects, not the merits — counsel judges the case.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 1,
    changelog: '2026-12-24 Procedural Bundle Intelligence (VEGA): registered as the reusable planning skill over legal/proceduralBundle.ts + agent-system/bundleReview.ts.',
  },
  {
    skillKey: 'contract_review',
    name: 'Contract & Agreement Review',
    description: 'Clause-by-clause risk review for the client\'s side of an agreement, with minimal redlines and honest gaps.',
    activation: {
      triggers: ['review this contract', 'review this agreement', 'review this lease', 'review this tenancy agreement', 'clause by clause', 'risks', 'risk', 'enforceability', 'loophole', 'ambiguity'],
      taskTypes: ['document_analysis', 'general_question'],
      requiredContext: [],
    },
    domain: 'drafting',
    jurisdiction: 'NG',
    product: 'all',
    procedure: [
      '1. Establish the document\'s type, which party the client is, and what the review is for (signing decision, negotiation, risk audit).',
      '2. Call analyze_document when a document is attached, then review clause by clause: commercial risk (price, payment, termination, liability caps, indemnities), legal risk (capacity, authority, illegality), drafting risk (ambiguity, conflicting clauses, undefined terms, unbalanced obligations) and enforceability risk (unenforceable terms, missing statutory formalities).',
      '3. For each finding give: the clause, the risk, why it matters for the client\'s side, and the minimal redline or question that fixes it — severity-ordered.',
      '4. Facts and figures come from the document and the client\'s instruction only; anything the document does not say is a gap to flag, never an assumption to fill silently.',
      '5. The review is model-level analysis — it is NOT the deterministic contract QC verdict, and it is not advice that the contract is safe to sign; the client decides with counsel.',
    ].join('\n'),
    references: ['knowledge-reference'],
    templates: [],
    tools: ['analyze_document'],
    outputContract: {
      shape: 'A severity-ordered risk register: clause, risk, impact for the client\'s side, minimal redline or clarifying question.',
      qualityProfile: 'contract',
      limitations: [
        'The review identifies risks; it does not clear the contract for signature and never certifies it risk-free.',
        'Missing formalities (stamp duty, consent, registration) are flagged for verification against current requirements, not asserted.',
        'The deterministic contract QC profile runs on pipeline outputs; live reviews rely on this protocol.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 2,
    changelog: '2026-12-20 Skills Upgrade Phase 4: registered as the operational contract/lease risk-review skill for both products (golden fixtures G14/G31/G32/G40; negative boundary N6/N7); Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged).',
  },
  {
    skillKey: 'judgment_enforcement',
    name: 'Judgment Enforcement',
    description: 'Post-judgment recovery through encoded chains (garnishee, fieri facias, committal) plus exact post-judgment interest.',
    activation: {
      triggers: ['enforce the judgment', 'enforce judgment', 'enforcement of judgment', 'garnishee', 'garnishee proceedings', 'writ of fifa', 'fieri facias', 'judgment debtor', 'charging order', 'post judgment interest', 'judgment interest', 'recover the judgment', 'execute the judgment', 'sheriff'],
      // DEB-01 (2026-12-25): enforcement instructions are DOCUMENT-PRODUCTION
      // turns ('prepare the garnishee enforcement documentation') — without
      // document_production the trigger matched but the task-type gate
      // rejected the skill on exactly the turns that need it.
      taskTypes: ['general_question', 'matter_advice', 'document_production'],
      requiredContext: [],
    },
    domain: 'litigation',
    jurisdiction: 'NG',
    product: 'vega',
    procedure: [
      '1. Confirm what is being enforced: the judgment sum, the debtor, and what the debtor owns (bank accounts, goods, immovable property, rent receivable) — ask what is known rather than assuming assets.',
      '2. Call plan_enforcement for the deterministic routes the engine encodes — garnishee (Form 25/26 with the 14-day service gate before the order-absolute hearing), writ of fieri facias (attachment → 14-day sale notice → 21-day absolute-sale window for immovables) and committal (Form 48 → Form 49 with the strict two-clear-days gate) — and quote the returned steps, forms and gates with their citations.',
      '3. Call compute_post_judgment_interest for interest on the judgment sum; the money comes back in exact kobo and is never estimated.',
      '4. Routes the engine does not encode — judgment debtor summons, charging order, appointment of a receiver, sequestration — may be NAMED only as candidate routes to research and verify with counsel; never present steps, forms or statutory gates for them beyond what this skill text states.',
      '5. Never invent a remedy, form number or deadline: if the engine returned no chain for the route the user wants, say so plainly and route the user to verify that route\'s requirements.',
    ].join('\n'),
    references: ['knowledge-reference', 'procedures-workflows'],
    templates: ['templates-vega'],
    tools: ['plan_enforcement', 'compute_post_judgment_interest'],
    outputContract: {
      shape: 'An enforcement route answer: the engine-computed chain steps with forms, dates and statutory gates, plus exact interest where computed.',
      qualityProfile: null,
      limitations: [
        'Only garnishee, writ of fieri facias and committal chains are engine-encoded; every other enforcement route is a named candidate for verification, not a planned chain.',
        'Interest comes only from compute_post_judgment_interest at the encoded statutory rate; no other rate is asserted.',
        'Enforcement is court-supervised: the skill never advises seizing property or debiting accounts outside the engine-returned chains.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 3,
    changelog: '2026-12-20 Skills Upgrade Phase 4: registered as the operational enforcement skill over the existing plan_enforcement/compute_post_judgment_interest engines (golden fixtures G29/G30; negative boundary N5); Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged); DEB-01 2026-12-25: document_production added to taskTypes — enforcement instructions are document-production turns and the task-type gate was rejecting the skill on exactly those turns (version 3).',
  },
  {
    skillKey: 'legal_research',
    name: 'Legal Research',
    description: 'Law research separating verified authorities from unverified suggestions — never fabricating cases or citations.',
    activation: {
      triggers: ['research the law', 'legal research', 'research whether', 'any authority', 'authority on', 'find authority', 'state of the law', 'what does the law say', 'position of the law'],
      // DEB-01 (2026-12-25): limitation and procedural research questions
      // infer compliance_check from the existing signals ('limitation',
      // 'jurisdiction', 'time limit') — without it the research skill was
      // gated OFF exactly those research turns ('research whether ... is
      // statute barred').
      taskTypes: ['general_question', 'compliance_check'],
      requiredContext: [],
    },
    domain: 'research',
    jurisdiction: 'NG',
    product: 'vega',
    procedure: [
      '1. Restate the research question as an issue of Nigerian law and the jurisdiction it arises in (federal or the specific state).',
      '2. Distinguish verified authorities from unverified suggestions in the answer itself: a proposition is stated as verified only when it comes from an encoded engine output, the retrieved Rules & Forms corpus, or a citation verify_citation returns as authority_verified — everything else is an unverified suggestion, labelled as such in the answer.',
      '3. Route every case citation through verify_citation; mark anything unverified or unverifiable with [CITATION TO BE VERIFIED] and say what must be checked (law report, year, court, page). NEVER fabricate cases, statutes, rules or citations — if no authority surfaces, say that none was found rather than producing one.',
      '4. Use search_web and fetch_web_page for open research and disclose what the sources are; retrieved firm knowledge outranks open-web material, and its verification status is disclosed either way.',
      '5. Close with the honest state of the research: what is verified, what is only suggested, and what only a law report (NWLR, All FWLR, LPELR or an approved equivalent) can settle.',
    ].join('\n'),
    references: ['knowledge-reference'],
    templates: [],
    tools: ['verify_citation', 'search_web', 'fetch_web_page'],
    outputContract: {
      shape: 'A research answer that separates verified authorities from unverified suggestions, with the honest gaps named.',
      qualityProfile: null,
      limitations: [
        'No case-law corpus backend is wired: the research cannot confirm a case exists — every citation needs manual law-report confirmation.',
        'Unverified suggestions are labelled unverified in the answer itself, never presented as settled law.',
        'The research covers only what the engines, the corpus and open web returned — it is never asserted to be the whole law on the issue.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 3,
    changelog: '2026-12-20 Skills Upgrade Phase 4: registered as the operational research skill with the explicit no-fabrication honesty contract (golden fixtures G33/G34; negative boundary N8/N9); Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged); DEB-01 2026-12-25: compliance_check added to taskTypes — limitation/procedural research questions infer compliance_check and were gating the research skill off (version 3).',
  },
  {
    skillKey: 'portfolio_intelligence',
    name: 'Portfolio Intelligence',
    description: 'Atrium property intelligence: occupancy, vacancies, expiring leases, service-charge collection, arrears and priorities.',
    activation: {
      triggers: ['portfolio', 'occupancy', 'vacancy', 'vacant', 'arrears', 'rent roll', 'across my properties', 'properties this week', 'needs attention', 'leases expiring', 'expiring leases', 'voids'],
      taskTypes: ['portfolio_intelligence', 'general_question'],
      requiredContext: [],
    },
    domain: 'property',
    jurisdiction: 'NG',
    product: 'atrium',
    procedure: [
      '1. Answer estate and property intelligence questions — occupancy, vacant units, expiring leases, service-charge collection, arrears, operational performance and portfolio insights — from the injected property context; call query_firm_data for anything not already in context.',
      '2. Name the property, unit, tenant and figure explicitly; never assert a figure the record does not carry, and disclose gaps as gaps.',
      '3. When the user asks what needs attention, combine arrears, expiring leases, vacant units and overdue maintenance into one prioritised list, naming the property for each item.',
      '4. Portfolio reviews and investor-facing summaries drafted from this data follow the business-report structure (title, summary, findings, numbered recommendations, next steps); rent and service-charge figures come from the property record, never from memory.',
      '5. This is Atrium estate/property intelligence: it does not cover law-firm matter management (matters, hearings, billings) — route those questions to the legal-side assistant.',
    ].join('\n'),
    references: ['knowledge-reference'],
    templates: ['templates-atrium'],
    tools: ['query_firm_data'],
    outputContract: {
      shape: 'A grounded property-portfolio answer or prioritised attention list, every figure sourced from the property record.',
      qualityProfile: null,
      limitations: [
        'Answers only from property-record data and tool results; gaps are disclosed, never filled.',
        'Financial figures are read from the record: no rate, escalation or projection is computed in the answer.',
        'Bound to estate and property operations — no legal advice on tenancy disputes (that is the tenancy compliance skill\'s scope).',
      ],
      humanReviewRequired: false,
    },
    status: 'tested',
    version: 2,
    changelog: '2026-12-20 Skills Upgrade Phase 4: registered as Atrium estate/property intelligence — occupancy, units, service charges, arrears, operational performance; explicitly NOT law-firm matter management (golden fixtures G21/G22/G35/G36; negative boundary N10/N11/N12); Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged).',
  },
  {
    // ── Engineering Intelligence (owner decision, 2026-12-20) ──────────────
    // The FIRST internal-visibility skill: a back-end quality/meta capability
    // that deepens a task before execution. It is never advertised to users,
    // never enters the user catalogue block, and only activates for Admin
    // callers (includeInternal opt-in + the AloaChat selection path gates on
    // the caller's role). Owner visibility: Agent System panel (listSkills).
    skillKey: 'engineering_intelligence',
    name: 'Engineering Intelligence',
    description: 'Internal meta-skill: deepen the task — evidence first, smallest solution, acceptance criteria, honest verification.',
    activation: {
      triggers: [
        'production bug', 'engineering task', 'refactor', 'architecture review',
        'implementation plan', 'acceptance criteria', 'app builder', 'builder prompt', 'tech debt',
      ],
      taskTypes: ['engineering_task', 'app_builder_prompt'],
    },
    domain: 'engineering',
    jurisdiction: 'all',
    product: 'all',
    visibility: 'internal',
    procedure: [
      '1. Restate the task in one sentence, separating the OUTCOME the requester needs from the solution they proposed. Apply the standing rule: a deeper version of the task, not a bigger one — never expand scope because more functionality is technically possible.',
      '2. List what an experienced professional in the relevant discipline would require that the request does not mention, ONLY where it materially affects this task (security, privacy, data integrity, accessibility, statutory duties, financial controls, operational consequences, performance, maintainability, testing).',
      '3. Inspect ORIGINAL evidence before accepting any summary: real source files, schemas, functions, tests, commits and deployment configuration — or, for legal and operational questions, the governing statutes, rules, records and financial rules. Mark every fact as verified (with its source named) or as a labelled ASSUMPTION. Never claim to have inspected a source that was not opened.',
      '4. Decide the smallest effective solution: name the approach, the exact files, components and data it touches, and the regressions it must not cause. If the requested capability already exists in the codebase, say so instead of building it again.',
      '5. Write the acceptance criteria BEFORE implementation: observable, testable statements of done (user journeys, commands, expected outputs), each mapped to the check that will prove it.',
      '6. Execute when implementation is authorised, then verify against the criteria with real runs. Compilation is not correctness; passing unit tests are not production readiness; a prompt refusing an attack is not backend security; a local commit is not a deployment. Record each criterion pass/fail honestly.',
      '7. On failure: diagnose the actual cause, correct the responsible implementation, rerun the failed check plus its regression neighbours, and reassess the criteria. Repeat until the criteria pass or a genuine blocker (missing credential, authority or dependency) is reached — then stop and state exactly what is missing.',
      '8. For app-builder prompts: produce ONE implementation-ready instruction grounded in the actual codebase — intended outcome, what already works and must be preserved, the precise deficiencies, constraints, the minimum necessary changes, expected behaviour, acceptance criteria and the required tests. Never fabricate file paths, components, tests, dependencies or implementation status; where source access is unavailable, instruct the builder to inspect the relevant implementation before changing it.',
    ].join('\n'),
    references: [],
    templates: [],
    tools: [],
    outputContract: {
      shape: 'An evidence-cited task definition with acceptance criteria and the smallest effective plan, or ONE implementation-ready app-builder prompt; verification results only from real runs.',
      qualityProfile: null,
      limitations: [
        'Internal-only: this skill never appears in user-facing catalogues and is never advertised to users.',
        'It plans, verifies and drafts instructions; it grants no additional permissions and never bypasses authentication, authorisation or approval gates.',
        'Verification claims come only from real runs against the actual implementation; unverified work is labelled as such, never presented as complete.',
        'It does not replace domain skills: legal and property outputs still follow their own procedures and review requirements.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 2,
    changelog: '2026-12-20 Engineering Intelligence (owner decision): registered as the first internal-visibility meta-skill — task deepening, original-evidence investigation, smallest effective solution, acceptance-criteria-first execution, honest verification loop, app-builder prompt contract. Admin-only activation via the includeInternal gate; Skills Upgrade completion: description tightened to the §1.4 120-char one-line budget (meaning unchanged).',
  },
] as const;

export function findSkillSpec(skillKey: string): SkillSpec | undefined {
  return SKILL_CATALOGUE.find((s) => s.skillKey === skillKey);
}

// ─── Markdown portability (ai/skills/<key>/SKILL.md) ─────────────────────────

/** Render a SkillSpec to the canonical ai/skills/<key>/SKILL.md format (round-trips through parseSkillMarkdown). */
export function renderSkillMarkdown(spec: SkillSpec): string {
  const line = (key: string, value: string) => `${key}: ${value ?? ''}`;
  const list = (key: string, values: readonly string[] | undefined) => line(key, (values ?? []).join(', '));
  return [
    '---',
    line('skillKey', spec.skillKey),
    line('name', spec.name),
    line('description', spec.description),
    line('domain', spec.domain),
    line('jurisdiction', spec.jurisdiction),
    line('product', spec.product),
    ...(spec.visibility ? [line('visibility', spec.visibility)] : []),
    line('status', spec.status),
    `version: ${spec.version}`,
    line('changelog', spec.changelog),
    list('triggers', spec.activation.triggers),
    list('taskTypes', spec.activation.taskTypes),
    list('requiredContext', spec.activation.requiredContext),
    list('references', spec.references),
    list('templates', spec.templates),
    list('tools', spec.tools),
    list('requires', spec.requires),
    list('conflictsWith', spec.conflictsWith),
    line('outputShape', spec.outputContract.shape),
    line('qualityProfile', spec.outputContract.qualityProfile ?? ''),
    line('limitations', spec.outputContract.limitations.join(' | ')),
    line('humanReviewRequired', String(spec.outputContract.humanReviewRequired)),
    '---',
    '',
    '# ' + spec.name,
    '',
    '## Procedure',
    '',
    spec.procedure.trim(),
    '',
  ].join('\n');
}

/** Parse the canonical SKILL.md format back into a SkillSpec-shaped object (pure; used by tests + drift checks). */
export function parseSkillMarkdown(md: string): SkillSpec {
  const text = String(md || '');
  const fences = [...text.matchAll(/^---\s*$/gm)];
  if (fences.length < 2) throw new Error('SKILL.md must open with a --- front-matter block');
  const fm = text.slice(fences[0].index! + 4, fences[1].index);
  const fields = new Map<string, string>();
  for (const raw of fm.split('\n')) {
    const idx = raw.indexOf(':');
    if (idx <= 0) continue;
    fields.set(raw.slice(0, idx).trim(), raw.slice(idx + 1).trim());
  }
  const get = (k: string) => fields.get(k) ?? '';
  const arr = (k: string) => get(k) ? get(k).split(',').map((s) => s.trim()).filter(Boolean) : [];
  const taskTypes = arr('taskTypes') as SkillTaskType[];
  const procedureMatch = text.match(/^## Procedure\s*$/m);
  const procedure = procedureMatch ? text.slice(procedureMatch.index! + procedureMatch[0].length).trim() : '';
  return {
    skillKey: get('skillKey'),
    name: get('name'),
    description: get('description'),
    activation: { triggers: arr('triggers'), taskTypes, requiredContext: arr('requiredContext') },
    domain: get('domain') as SkillDomain,
    jurisdiction: get('jurisdiction'),
    product: get('product') as SkillProduct,
    // Visibility round-trips only when present — user skills (absent field)
    // stay byte-identical to their pre-visibility SKILL.md copies.
    ...(fields.has('visibility') ? { visibility: get('visibility') as SkillVisibility } : {}),
    procedure,
    references: arr('references'),
    templates: arr('templates'),
    tools: arr('tools'),
    requires: arr('requires'),
    conflictsWith: arr('conflictsWith'),
    outputContract: {
      shape: get('outputShape'),
      qualityProfile: get('qualityProfile') || null,
      limitations: get('limitations') ? get('limitations').split('|').map((s) => s.trim()).filter(Boolean) : [],
      humanReviewRequired: get('humanReviewRequired') === 'true',
    },
    status: get('status') as SkillStatus,
    version: Number(get('version')) || 1,
    changelog: get('changelog'),
  };
}

// ─── Validation ──────────────────────────────────────────────────────────────

/** Cross-reference + shape validation. Returns violation strings (empty = the catalogue is consistent). */
export function validateSkillCatalogue(
  catalogue: readonly SkillSpec[],
  opts: { folderKeys?: readonly string[]; qualityProfileKeys?: readonly string[] } = {},
): string[] {
  const errors: string[] = [];
  const keys = new Set(catalogue.map((s) => s.skillKey));
  for (const skill of catalogue) {
    const p = `skill "${skill.skillKey}"`;
    if (!skill.skillKey || !skill.name) errors.push(`${p}: missing skillKey or name`);
    if (!SKILL_STATUSES.includes(skill.status)) errors.push(`${p}: invalid status "${skill.status}"`);
    if (skill.visibility !== undefined && !SKILL_VISIBILITIES.includes(skill.visibility)) errors.push(`${p}: invalid visibility "${skill.visibility}"`);
    if (!SKILL_DOMAINS.includes(skill.domain)) errors.push(`${p}: invalid domain "${skill.domain}"`);
    if (!SKILL_PRODUCTS.includes(skill.product)) errors.push(`${p}: invalid product "${skill.product}"`);
    if (!(skill.version >= 1)) errors.push(`${p}: version must be >= 1`);
    if (!skill.changelog) errors.push(`${p}: changelog is required (versioned records must say what changed)`);
    if (!skill.procedure.trim()) errors.push(`${p}: procedure text is required`);
    // Skills Upgrade §1.4: the one-line description budget is 120 characters.
    if (skill.description.length > 120) errors.push(`${p}: description must stay one line (<= 120 chars, spec §1.4)`);
    if (/\n/.test(skill.description) || /\n/.test(skill.name) || /\n/.test(skill.changelog) || /\n/.test(skill.outputContract.shape)) {
      errors.push(`${p}: name/description/changelog/outputShape are single-line fields (spec §1.4)`);
    }
    // Skills Upgrade §1.4: triggers may not contain commas (SKILL.md splits the
    // list on ','), may not carry a newline, and a SINGLE-TOKEN trigger whose
    // stem is denylisted is generic — use a phrase or a domain noun instead.
    for (const trigger of skill.activation.triggers) {
      if (trigger.includes(',')) errors.push(`${p}: trigger "${trigger}" contains "," (spec §1.4)`);
      if (/\n/.test(trigger)) errors.push(`${p}: trigger "${trigger}" contains a newline (spec §1.4)`);
      if (isGenericSingleTokenTrigger(trigger)) {
        errors.push(`${p}: single-token trigger "${trigger}" is generic (denylist) — use a phrase or a domain noun (spec §1.4)`);
      }
    }
    // Skills Upgrade §1.4: limitations and eval strings may not contain "|"
    // (SKILL.md joins limitations with ' | ' — a pipe corrupts the parse).
    for (const limitation of skill.outputContract.limitations) {
      if (limitation.includes('|')) errors.push(`${p}: limitation contains "|" (spec §1.4)`);
      if (/\n/.test(limitation)) errors.push(`${p}: limitation contains a newline (single-line field, spec §1.4)`);
    }
    for (const tool of skill.tools) {
      if (/\n/.test(tool)) errors.push(`${p}: tool name contains a newline (single-line field, spec §1.4)`);
    }
    if (!skill.activation.triggers.length && !skill.activation.taskTypes.length) {
      errors.push(`${p}: activation needs at least one trigger or task type (an always-on skill is not a skill)`);
    }
    for (const taskType of skill.activation.taskTypes) {
      if (!SKILL_TASK_TYPES.includes(taskType)) errors.push(`${p}: unknown task type "${taskType}"`);
    }
    for (const dep of skill.requires ?? []) {
      if (!keys.has(dep)) errors.push(`${p}: requires unknown skill "${dep}"`);
      if (dep === skill.skillKey) errors.push(`${p}: cannot require itself`);
    }
    for (const other of skill.conflictsWith ?? []) {
      if (!keys.has(other)) errors.push(`${p}: conflictsWith unknown skill "${other}"`);
      if (other === skill.skillKey) errors.push(`${p}: cannot conflict with itself`);
    }
    if (opts.folderKeys) {
      for (const key of [...skill.references, ...skill.templates]) {
        if (!opts.folderKeys.includes(key)) errors.push(`${p}: references unknown folder key "${key}"`);
      }
    }
    if (opts.qualityProfileKeys && skill.outputContract.qualityProfile) {
      if (!opts.qualityProfileKeys.includes(skill.outputContract.qualityProfile)) {
        errors.push(`${p}: qualityProfile "${skill.outputContract.qualityProfile}" is not a qcProfiles category`);
      }
    }
    if (!skill.outputContract.shape.trim()) errors.push(`${p}: outputContract.shape is required`);
    if (!skill.outputContract.limitations.length) errors.push(`${p}: at least one honest limitation is required`);
  }
  const seen = new Set<string>();
  for (const skill of catalogue) {
    if (seen.has(skill.skillKey)) errors.push(`duplicate skillKey "${skill.skillKey}"`);
    seen.add(skill.skillKey);
  }
  return errors;
}

// ─── Pure selection (Phase 3 consumes; unit-tested now) ─────────────────────

function normaliseForMatch(input: string | null | undefined): string {
  return String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type SkillRejectReason =
  | 'status_not_allowed'
  | 'internal_only'
  | 'product_mismatch'
  | 'not_bound_to_agent'
  | 'no_trigger_match'
  | 'task_type_mismatch'
  | 'missing_required_context'
  | 'unmet_dependency'
  | 'conflicts_with_matched'
  | 'over_cap'
  | 'over_budget';

export interface SkillMatchInput {
  product: string;
  /** Inferred from the existing intent signals via inferTaskTypeFromText (no new router). */
  taskType?: string | null;
  /**
   * Skills Upgrade Phase 1 (matching engine): the FULL multi-label set inferred
   * via inferTaskTypesFromText — a legal prompt routinely carries more than one
   * intent ("draft the defence and identify the issues from the evidence"), and
   * a skill activates when ANY of its declared task types intersects the set.
   * When omitted the set is [taskType]: the Phase 0 single-label behaviour,
   * unchanged for existing callers.
   */
  taskTypes?: readonly string[] | null;
  /** Last user message, PII-stripped — the same signal BRAIN / Rules & Forms already use. */
  topicHint?: string | null;
  /** Context keys present this turn ('matter', 'portfolio', 'document', …). */
  contextKeys?: readonly string[];
  /** Skill keys the agent is allowed to use (from the agent registry bindings). null = no binding filter. */
  allowedSkillKeys?: readonly string[] | null;
  /** Lifecycle gate — defaults to the production set (experimental never loads in chat). */
  allowedStatuses?: readonly SkillStatus[];
  /**
   * Engineering Intelligence gate: internal-visibility skills match ONLY when
   * this is true AND the caller is authorised. Defaults to FALSE, so every
   * existing caller (user catalogue, per-turn chat selection, probes) is
   * protected by default — the internal skill cannot leak into an ordinary
   * user's turn even if its triggers appear in their message.
   */
  includeInternal?: boolean;
}

export interface SkillMatchResult {
  matched: readonly SkillSpec[];
  rejected: readonly { skillKey: string; reason: SkillRejectReason }[];
}

/**
 * Deterministic skill selection. Surviving skills are RANKED by the number of
 * distinct triggers they matched (spec §1.3); ties break by catalogue order —
 * the documented conflict rule ("earlier entry wins") therefore means earlier
 * IN RANK ORDER, and the selection never depends on object iteration order.
 *
 * Skills Upgrade Phase 1: the task-type gate accepts the multi-label set
 * (input.taskTypes) alongside the single legacy label (input.taskType) —
 * the effective set is the union of both, so callers that pass only
 * taskType behave exactly as they did before Phase 1.
 *
 * Skills Upgrade §1.3 (this completion): at most MAX_ACTIVE_SKILLS co-activate
 * (the rest are rejected 'over_cap'); the ranked walk then keeps a skill only
 * while its rendered section fits the remaining SKILL_PROCEDURE_BUDGET_CHARS
 * (a non-fitting skill is rejected whole — 'over_budget' — and the walk
 * CONTINUES, so a smaller lower-ranked skill may still serve the turn; a
 * lower-ranked match can never displace a kept higher-ranked one and no
 * procedure is ever truncated mid-step).
 */
export function matchSkills(catalogue: readonly SkillSpec[], input: SkillMatchInput): SkillMatchResult {
  const allowedStatuses = input.allowedStatuses ?? PRODUCTION_SKILL_STATUSES;
  const allowedKeys = input.allowedSkillKeys ? new Set(input.allowedSkillKeys) : null;
  const contextKeys = new Set(input.contextKeys ?? []);
  const hint = ` ${normaliseForMatch(input.topicHint)} `;
  const taskType = input.taskType ?? null;
  const taskTypeSet = new Set<string>([...(input.taskTypes ?? []), ...(taskType ? [taskType] : [])]);

  const rejected: { skillKey: string; reason: SkillRejectReason }[] = [];
  const candidates: SkillSpec[] = [];

  for (const skill of catalogue) {
    if (skill.visibility === 'internal' && !input.includeInternal) { rejected.push({ skillKey: skill.skillKey, reason: 'internal_only' }); continue; }
    if (!allowedStatuses.includes(skill.status)) { rejected.push({ skillKey: skill.skillKey, reason: 'status_not_allowed' }); continue; }
    if (skill.product !== 'all' && skill.product !== input.product) { rejected.push({ skillKey: skill.skillKey, reason: 'product_mismatch' }); continue; }
    if (allowedKeys && !allowedKeys.has(skill.skillKey)) { rejected.push({ skillKey: skill.skillKey, reason: 'not_bound_to_agent' }); continue; }

    const triggerMatched = skill.activation.triggers.length === 0
      || skill.activation.triggers.some((t) => hint.includes(` ${normaliseForMatch(t)} `));
    if (!triggerMatched) { rejected.push({ skillKey: skill.skillKey, reason: 'no_trigger_match' }); continue; }

    const taskTypeOk = skill.activation.taskTypes.length === 0
      || (taskTypeSet.size > 0 && skill.activation.taskTypes.some((t) => taskTypeSet.has(t)));
    if (!taskTypeOk) { rejected.push({ skillKey: skill.skillKey, reason: 'task_type_mismatch' }); continue; }

    const missingContext = (skill.activation.requiredContext ?? []).filter((k) => !contextKeys.has(k));
    if (missingContext.length) { rejected.push({ skillKey: skill.skillKey, reason: 'missing_required_context' }); continue; }

    candidates.push(skill);
  }

  // ── Skills Upgrade §1.3: rank → cap → dependencies → conflicts → budget ────
  const orderOf = new Map(catalogue.map((s, i) => [s.skillKey, i] as const));
  const byKey = new Map(catalogue.map((s) => [s.skillKey, s] as const));
  const ranked = candidates
    .map((skill) => ({
      skill,
      order: orderOf.get(skill.skillKey) ?? 0,
      score: skill.activation.triggers.length
        ? skill.activation.triggers.filter((t) => hint.includes(` ${normaliseForMatch(t)} `)).length
        : 0,
    }))
    .sort((a, b) => b.score - a.score || a.order - b.order);

  // Cap: only the top MAX_ACTIVE_SKILLS stay in play; the rest are over_cap.
  const capSlice = ranked.slice(0, MAX_ACTIVE_SKILLS);
  for (const r of ranked.slice(MAX_ACTIVE_SKILLS)) {
    rejected.push({ skillKey: r.skill.skillKey, reason: 'over_cap' });
  }
  const capKeys = new Set(capSlice.map((r) => r.skill.skillKey));

  // Dependency viability (order-free): a `requires` partner outside the cap
  // slice can never rescue its requester. Iterate until every surviving skill's
  // dependencies are satisfied by other survivors.
  const viable = new Set<string>(capKeys);
  let viabilityChanged = true;
  while (viabilityChanged) {
    viabilityChanged = false;
    for (const key of [...viable]) {
      const skill = byKey.get(key)!;
      if ((skill.requires ?? []).some((dep) => !viable.has(dep))) {
        viable.delete(key);
        viabilityChanged = true;
      }
    }
  }

  // Rank-ordered resolution: dependency (unmet_dependency) → conflict
  // (self-declared or declared by an EARLIER-IN-RANK kept skill — the earlier
  // entry wins) → budget (a section that does not fit the remaining budget is
  // rejected whole, never truncated; the walk continues to smaller candidates).
  const resolve = (): { kept: Map<string, SkillSpec>; dropped: Map<string, SkillRejectReason> } => {
    const kept = new Map<string, SkillSpec>();
    const dropped = new Map<string, SkillRejectReason>();
    let budgetLeft = SKILL_PROCEDURE_BUDGET_CHARS;
    for (const { skill } of capSlice) {
      if (!viable.has(skill.skillKey)) {
        dropped.set(skill.skillKey, 'unmet_dependency');
        continue;
      }
      const conflictSelf = (skill.conflictsWith ?? []).some((other) => kept.has(other));
      const conflictEarlier = [...kept.values()].some((f) => (f.conflictsWith ?? []).includes(skill.skillKey));
      if (conflictSelf || conflictEarlier) {
        dropped.set(skill.skillKey, 'conflicts_with_matched');
        continue;
      }
      const sectionChars = skillSectionChars(skill);
      if (sectionChars > budgetLeft) {
        dropped.set(skill.skillKey, 'over_budget');
        continue;
      }
      kept.set(skill.skillKey, skill);
      budgetLeft -= sectionChars;
    }
    return { kept, dropped };
  };

  let resolution = resolve();
  // A kept skill whose `requires` partner fell to conflict/budget must fall
  // too (requires means co-activation) — re-resolve until stable. Today no
  // catalogue skill declares requires/conflicts, so this loop converges in
  // one pass for every real input; the tests exercise it with synthetic specs.
  for (let guard = 0; guard <= MAX_ACTIVE_SKILLS; guard++) {
    const unmetAfter = [...resolution.kept.values()].filter((s) => (s.requires ?? []).some((dep) => !resolution.kept.has(dep)));
    if (!unmetAfter.length) break;
    for (const skill of unmetAfter) viable.delete(skill.skillKey);
    resolution = resolve();
  }

  for (const [key, reason] of resolution.dropped) rejected.push({ skillKey: key, reason });
  // Return in RANK order (the documented contract: matched is returned in rank order).
  const matched = capSlice.filter((r) => resolution.kept.has(r.skill.skillKey)).map((r) => r.skill);
  return { matched, rejected };
}

/** Infer the task type from the existing intent signals. Deterministic; the order is the contract. */
const TASK_TYPE_SIGNALS: readonly { type: SkillTaskType; re: RegExp }[] = [
  { type: 'citation_check', re: /\b(cite|cited|citation|citations|precedent|nwlr|reported case|authority for)\b/i },
  { type: 'compliance_check', re: /\b(compliance|comply|deadline|limitation|time[- ]limit|out of time|filing window|service of process|jurisdiction|rules of court)\b/i },
  { type: 'legal_opinion', re: /\blegal opinion\b|\bopinion (?:on|letter)\b/i },
  { type: 'evidence_review', re: /\b(evidence|exhibit|witness statement|burden of proof)\b/i },
  { type: 'document_analysis', re: /\b(review|analy[sz]e|summar[iy][sz]e?|redline|compare)\b[\s\S]{0,60}\b(document|contract|agreement|draft|exhibit|deed|tenancy)\b/i },
  { type: 'document_production', re: /\b(draft|drafting|prepare|write|draw up|generate)\b/i },
  { type: 'portfolio_intelligence', re: /\b(portfolio|occupancy|vacan\w*|arrears|rent roll|revenue)\b/i },
  { type: 'matter_advice', re: /\bmy (?:matters?|cases?|files?)\b|\b(?:matter|case) status\b|\bwhat(?:'s| is) (?:pending|happening|due)\b/i },
  // Engineering Intelligence signals — LAST in priority so domain intents win
  // whenever both match; only the internal skill declares these task types,
  // so ordinary user chats are unaffected by these signals.
  { type: 'app_builder_prompt', re: /\bapp[\s-]?builder\b|\bbuilder\s+prompt\b/i },
  { type: 'engineering_task', re: /\b(?:production\s+bug|regression|refactor(?:ing)?|architecture|tech(?:nical)?\s+debt|acceptance\s+criteria|implementation\s+plan)\b/i },
];

export function inferTaskTypeFromText(text: string): SkillTaskType {
  const value = String(text || '');
  for (const signal of TASK_TYPE_SIGNALS) {
    if (signal.re.test(value)) return signal.type;
  }
  return 'general_question';
}

/**
 * Skills Upgrade Phase 1 (matching engine): multi-label task-type inference.
 * Legal prompts routinely carry more than one intent ("draft the statement of
 * defence and identify the issues arising from the evidence" = production AND
 * evidence review), so the engine returns EVERY task type the existing intent
 * signals support, in the SAME deterministic priority order as
 * inferTaskTypeFromText (whose first match is the head of this set). No match
 * falls back to ['general_question']. No new router, no model call — the same
 * signals, evaluated exhaustively instead of first-match-wins.
 */
export function inferTaskTypesFromText(text: string): SkillTaskType[] {
  const value = String(text || '');
  const types: SkillTaskType[] = [];
  for (const signal of TASK_TYPE_SIGNALS) {
    if (signal.re.test(value) && !types.includes(signal.type)) types.push(signal.type);
  }
  return types.length ? types : ['general_question'];
}

// ─── Prompt rendering ────────────────────────────────────────────────────────

/** Hard budget for the always-present catalogue block (prompt-size gate).
 *  Skills Upgrade §4.2 (restored): the catalogue block budget is 2,600 characters.
 *  The Phase 4 completion had raised it to 3,600; the trigger list left the
 *  block (matching is server-side — §4.2) and descriptions were tightened to
 *  the §1.4 120-char one-line budget, so the original limit is met again
 *  WITHOUT dropping any skill or capability. Tests pin the per-agent renders. */
export const SKILL_CATALOGUE_BUDGET_CHARS = 2600;

function entryOf(spec: SkillSpec | SkillCatalogueEntry): SkillCatalogueEntry {
  const activation = spec.activation as SkillActivation;
  return {
    skillKey: spec.skillKey,
    name: spec.name,
    description: spec.description,
    activation: { triggers: activation?.triggers ?? [], taskTypes: activation?.taskTypes ?? [] },
    status: spec.status,
    version: spec.version,
    ...(spec.visibility ? { visibility: spec.visibility } : {}),
  };
}

/**
 * The always-present, tiny catalogue block: "available capabilities and when
 * to use them". Injected inside the instruction envelope by the chat prompt
 * assembly; per-turn activation loads procedures separately.
 */
export function renderSkillCatalogueBlock(entries: readonly (SkillSpec | SkillCatalogueEntry)[]): string | null {
  // Engineering Intelligence gate: internal-visibility entries never render in
  // the user-facing block — the catalogue stays a USER capability list.
  const usable = entries.filter((e) => PRODUCTION_SKILL_STATUSES.includes(e.status) && e.visibility !== 'internal');
  if (!usable.length) return null;
  const lines: string[] = [
    '<available_skills>',
    'Registered capabilities that may apply to this conversation. When the task matches one, follow its procedure when provided; when none matches, answer normally.',
    'If the user asks what you can do, describe capabilities from this list honestly.',
  ];
  // Skills Upgrade §4.2: the block carries identity + purpose only — matching
  // is server-side, so the per-entry trigger list adds prompt weight the model
  // cannot act on. Each line is `- key (vN): description`.
  for (const entry of usable.map(entryOf)) {
    lines.push(`- ${entry.skillKey} (v${entry.version}): ${entry.description}`);
  }
  lines.push('</available_skills>');
  return lines.join('\n');
}

/**
 * The per-turn procedure block for MATCHED skills (progressive loading step 3:
 * only the matched skills' procedures enter the prompt). Instruction content —
 * rides inside the agent_instructions envelope, never with reference data.
 */
/** One matched skill's section inside <active_skills> (display position = 1-based). */
function renderSkillSection(skill: SkillSpec, displayIndex: number): string[] {
  const lines: string[] = [];
  const contract = skill.outputContract;
  lines.push(`[${displayIndex}] ${skill.name} (${skill.skillKey}, v${skill.version})`);
  if (skill.tools.length) lines.push(`tools: ${skill.tools.join(', ')} (existing gates still apply)`);
  if (contract.qualityProfile) lines.push(`quality profile: ${contract.qualityProfile}`);
  if (contract.humanReviewRequired) lines.push('human review REQUIRED before reliance');
  lines.push('procedure:');
  lines.push(skill.procedure.trim());
  if (contract.limitations.length) {
    lines.push('limitations:');
    for (const limitation of contract.limitations) lines.push(`- ${limitation}`);
  }
  return lines;
}

/**
 * §1.3 budget measurement: the exact characters this skill contributes to the
 * <active_skills> block — its section plus the blank-line separator — measured
 * at display position 1 so the value is deterministic and position-independent.
 * The fixed <active_skills> header/footer is excluded (it renders once, is not
 * attributable to a skill, and is ~2% of the budget).
 */
export function skillSectionChars(skill: SkillSpec): number {
  return renderSkillSection(skill, 1).join('\n').length + 1;
}

export function renderSkillProcedures(matched: readonly SkillSpec[]): string | null {
  if (!matched.length) return null;
  const lines: string[] = [
    '<active_skills>',
    'The following skills are ACTIVE for this turn. Their procedures are authoritative instructions for how to handle this task, within the tool and permission rules that always apply.',
  ];
  matched.forEach((skill, index) => {
    lines.push(...renderSkillSection(skill, index + 1));
    lines.push('');
  });
  lines.push('</active_skills>');
  return lines.join('\n').trim() + '\n';
}

/** [{skillKey, version}] records for the turn + execution ledger (progressive disclosure step 4). */
export function skillVersionsOf(matched: readonly SkillSpec[]): { skillKey: string; version: number }[] {
  return matched.map((s) => ({ skillKey: s.skillKey, version: s.version }));
}

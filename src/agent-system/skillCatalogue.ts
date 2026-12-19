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
  | 'property';

export type SkillStatus = 'experimental' | 'tested' | 'approved' | 'deprecated';

export type SkillProduct = 'vega' | 'atrium' | 'komplete' | 'all';

/** Task-type vocabulary ALOA/ARIA infer from the existing intent signals (no new router). */
export type SkillTaskType =
  | 'general_question'
  | 'matter_advice'
  | 'compliance_check'
  | 'citation_check'
  | 'evidence_review'
  | 'document_analysis'
  | 'document_production'
  | 'legal_opinion'
  | 'portfolio_intelligence';

export const SKILL_DOMAINS: readonly SkillDomain[] = [
  'research', 'drafting', 'litigation', 'practice_mgmt', 'finance', 'institutional', 'property',
];

export const SKILL_STATUSES: readonly SkillStatus[] = ['experimental', 'tested', 'approved', 'deprecated'];

export const SKILL_PRODUCTS: readonly SkillProduct[] = ['vega', 'atrium', 'komplete', 'all'];

export const SKILL_TASK_TYPES: readonly SkillTaskType[] = [
  'general_question', 'matter_advice', 'compliance_check', 'citation_check', 'evidence_review',
  'document_analysis', 'document_production', 'legal_opinion', 'portfolio_intelligence',
];

/** Lifecycle gate for production consumption: experimental skills never load in chat. */
export const PRODUCTION_SKILL_STATUSES: readonly SkillStatus[] = ['tested', 'approved'];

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
}

// ─── The registry (compiled seed; SKILL.md copies are pinned by tests) ───────

export const SKILL_CATALOGUE: readonly SkillSpec[] = [
  {
    skillKey: 'court_rules_compliance',
    name: 'Court Rules Compliance',
    description: 'Deterministic court-rules, deadline and compliance checks with citations from the live engines.',
    activation: {
      triggers: ['court rules', 'compliance', 'deadline', 'limitation', 'filing', 'service of process', 'jurisdiction', 'out of time', 'rules of court', 'statute barred', 'ready to file'],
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
    version: 3,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2); Phase 1 (matching engine) added the statute-barred limitation trigger; Skills Upgrade Phase 3 added the ready-to-file trigger.',
  },
  {
    skillKey: 'authority_verification',
    name: 'Authority & Citation Verification',
    description: 'Verifies cases, statutes and citations through the deterministic verification stack with honest verdicts.',
    activation: {
      triggers: ['citation', 'cite', 'precedent', 'case law', 'authority', 'reported case', 'nwlr', 'verify', 'citations', 'authorities'],
      taskTypes: ['citation_check', 'matter_advice', 'general_question'],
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
    version: 2,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2); Phase 1 (matching engine) added plural citation/authority triggers.',
  },
  {
    skillKey: 'pleading_drafting',
    name: 'Pleading Drafting',
    description: 'Court-process drafting that keeps captions, parties and reliefs on the AST structure with honest placeholders.',
    activation: {
      triggers: ['pleading', 'statement of claim', 'writ of summons', 'originating process', 'motion', 'court process', 'counterclaim', 'petition', 'statement of defence'],
      taskTypes: ['document_production'],
      requiredContext: [],
    },
    domain: 'drafting',
    jurisdiction: 'NG',
    product: 'vega',
    procedure: [
      '1. Confirm the pleading type from the user\'s instruction (statement of claim, writ of summons, motion/notice, counterclaim, reply). If ambiguous, ask one clarifying question before drafting.',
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
    version: 2,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2); Phase 1 (matching engine) added the statement-of-defence trigger.',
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
    description: 'Category-aware draft review against the deterministic QC rules; experimental until the gate runs on all live paths.',
    activation: {
      triggers: ['review this draft', 'check this draft', 'quality check', 'proofread', 'finalisation gate'],
      taskTypes: ['document_analysis', 'document_production'],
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
        'Experimental: the deterministic QC gate currently runs only on pipeline outputs (Phase 4 wires the live paths).',
        'Quality scores are only ever quoted from a real evaluation row.',
      ],
      humanReviewRequired: true,
    },
    status: 'experimental',
    version: 1,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2).',
  },
  {
    skillKey: 'matter_intelligence',
    name: 'Matter Intelligence',
    description: 'Answers what-needs-attention, deadline and assignment questions from the firm record without inventing filings or dates.',
    activation: {
      triggers: ['my matters', 'what is pending', 'status of', 'deadlines', 'who is on', 'roll call', 'case list', 'needs attention', 'this week in court', 'next date', 'holding brief', 'diary'],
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
    version: 2,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2); Skills Upgrade Phase 3 added the next-date/holding-brief/diary triggers and narrowed the skill to the vega product (firm-record matters) — it left the ARIA binding accordingly.',
  },
  {
    skillKey: 'tenancy_compliance',
    name: 'Tenancy & Property Compliance',
    description: 'ARIA-side state-aware tenancy law, notice and rent-recovery guidance plus notice drafting.',
    activation: {
      triggers: ['tenancy', 'notice to quit', 'rent demand', 'service charge', 'eviction', 'recovery of premises', 'tenant', 'landlord'],
      taskTypes: ['matter_advice', 'document_production', 'general_question'],
      requiredContext: [],
    },
    domain: 'property',
    jurisdiction: 'NG',
    product: 'atrium',
    procedure: [
      '1. Identify the property\'s state first — tenancy law is state-specific; the 36-state list in the property protocol governs which statute and notice period apply.',
      '2. For notices (quit, rent demand, recovery of premises), call start_drafting with the property address, tenancy start/renewal dates, rent amount and the state\'s statutory notice period.',
      '3. For compliance questions, name the applicable statute and the notice period it prescribes; if the property\'s state is not confirmed in context, ask for it rather than guessing.',
      '4. Service-charge questions use the property\'s approved service-charge plan and tenancy-lifecycle dates; never assert a figure the record does not carry.',
      '5. Remind the user that rent-recovery proceedings require the exact statutory notice and period; offer to create the reminder task before the notice expires.',
    ].join('\n'),
    references: ['knowledge-reference'],
    templates: ['templates-atrium'],
    tools: ['start_drafting', 'query_firm_data'],
    outputContract: {
      shape: 'State-scoped tenancy guidance and/or a drafted notice grounded in the tenancy record.',
      qualityProfile: null,
      limitations: [
        'Tenancy statutes are state-specific; the property\'s state must be established before any statutory period is asserted.',
        'Rent/service-charge figures come from the property record, never from memory.',
      ],
      humanReviewRequired: true,
    },
    status: 'tested',
    version: 1,
    changelog: '2026-12-20 initial registry entry (skill-driven architecture Phase 2).',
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
    if (!SKILL_DOMAINS.includes(skill.domain)) errors.push(`${p}: invalid domain "${skill.domain}"`);
    if (!SKILL_PRODUCTS.includes(skill.product)) errors.push(`${p}: invalid product "${skill.product}"`);
    if (!(skill.version >= 1)) errors.push(`${p}: version must be >= 1`);
    if (!skill.changelog) errors.push(`${p}: changelog is required (versioned records must say what changed)`);
    if (!skill.procedure.trim()) errors.push(`${p}: procedure text is required`);
    if (skill.description.length > 160) errors.push(`${p}: description must stay one line (<= 160 chars)`);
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
  | 'product_mismatch'
  | 'not_bound_to_agent'
  | 'no_trigger_match'
  | 'task_type_mismatch'
  | 'missing_required_context'
  | 'unmet_dependency'
  | 'conflicts_with_matched';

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
}

export interface SkillMatchResult {
  matched: readonly SkillSpec[];
  rejected: readonly { skillKey: string; reason: SkillRejectReason }[];
}

/**
 * Deterministic skill selection. Order is the catalogue order; when two
 * matched skills declare a conflict, the earlier catalogue entry wins and
 * the later is rejected (documented rule, unit-tested).
 *
 * Skills Upgrade Phase 1: the task-type gate accepts the multi-label set
 * (input.taskTypes) alongside the single legacy label (input.taskType) —
 * the effective set is the union of both, so callers that pass only
 * taskType behave exactly as they did before Phase 1.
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

  // Dependency resolution: a skill only activates when every `requires` partner also matched.
  const matched: SkillSpec[] = [];
  const candidateKeys = new Set(candidates.map((s) => s.skillKey));
  for (const skill of candidates) {
    const unmet = (skill.requires ?? []).filter((dep) => !candidateKeys.has(dep));
    if (unmet.length) { rejected.push({ skillKey: skill.skillKey, reason: 'unmet_dependency' }); continue; }
    matched.push(skill);
  }

  // Conflict resolution: a conflict declared by EITHER side of a pair prevents
  // co-activation; the earlier catalogue entry wins (deterministic).
  const final: SkillSpec[] = [];
  for (const skill of matched) {
    const conflictDeclaredBySelf = (skill.conflictsWith ?? []).some((other) => final.some((f) => f.skillKey === other));
    const conflictDeclaredByEarlier = final.some((f) => (f.conflictsWith ?? []).includes(skill.skillKey));
    if (conflictDeclaredBySelf || conflictDeclaredByEarlier) {
      rejected.push({ skillKey: skill.skillKey, reason: 'conflicts_with_matched' });
      continue;
    }
    final.push(skill);
  }

  return { matched: final, rejected };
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

/** Hard budget for the always-present catalogue block (prompt-size gate, Phase 3). */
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
  };
}

/**
 * The always-present, tiny catalogue block: "available capabilities and when
 * to use them". Injected inside the instruction envelope by the chat prompt
 * assembly; per-turn activation loads procedures separately.
 */
export function renderSkillCatalogueBlock(entries: readonly (SkillSpec | SkillCatalogueEntry)[]): string | null {
  const usable = entries.filter((e) => PRODUCTION_SKILL_STATUSES.includes(e.status));
  if (!usable.length) return null;
  const lines: string[] = [
    '<available_skills>',
    'Registered capabilities that may apply to this conversation. When the task matches one, follow its procedure when provided; when none matches, answer normally.',
    'If the user asks what you can do, describe capabilities from this list honestly.',
  ];
  for (const entry of usable.map(entryOf)) {
    const triggers = entry.activation.triggers.slice(0, 5).join(', ');
    lines.push(`- ${entry.skillKey} (v${entry.version}): ${entry.description}${triggers ? ` — activates on: ${triggers}` : ''}`);
  }
  lines.push('</available_skills>');
  return lines.join('\n');
}

/**
 * The per-turn procedure block for MATCHED skills (progressive loading step 3:
 * only the matched skills' procedures enter the prompt). Instruction content —
 * rides inside the agent_instructions envelope, never with reference data.
 */
export function renderSkillProcedures(matched: readonly SkillSpec[]): string | null {
  if (!matched.length) return null;
  const lines: string[] = [
    '<active_skills>',
    'The following skills are ACTIVE for this turn. Their procedures are authoritative instructions for how to handle this task, within the tool and permission rules that always apply.',
  ];
  matched.forEach((skill, index) => {
    const contract = skill.outputContract;
    lines.push(`[${index + 1}] ${skill.name} (${skill.skillKey}, v${skill.version})`);
    if (skill.tools.length) lines.push(`tools: ${skill.tools.join(', ')} (existing gates still apply)`);
    if (contract.qualityProfile) lines.push(`quality profile: ${contract.qualityProfile}`);
    if (contract.humanReviewRequired) lines.push('human review REQUIRED before reliance');
    lines.push('procedure:');
    lines.push(skill.procedure.trim());
    if (contract.limitations.length) {
      lines.push('limitations:');
      for (const limitation of contract.limitations) lines.push(`- ${limitation}`);
    }
    lines.push('');
  });
  lines.push('</active_skills>');
  return lines.join('\n').trim() + '\n';
}

/** [{skillKey, version}] records for the turn + execution ledger (progressive disclosure step 4). */
export function skillVersionsOf(matched: readonly SkillSpec[]): { skillKey: string; version: number }[] {
  return matched.map((s) => ({ skillKey: s.skillKey, version: s.version }));
}

/**
 * legal/proceduralBundle.ts — the PROCEDURAL BUNDLE PLANNER (PracticePro
 * VEGA, Procedural Bundle Intelligence, 2026-12-24).
 *
 * WHY THIS EXISTS (owner instruction 2026-12-24): "a VEGA lawyer can
 * instruct the system to prepare an entire procedural assignment and
 * receive a coordinated, complete, internally consistent set of documents
 * for professional review — rather than having to remember and request
 * every constituent document individually."
 *
 * Bundle drafting is NOT "draft several documents at once". One legal
 * objective maps to a PROCEEDING whose documents are mutually dependent,
 * internally consistent, and assembled in a procedural order. This module
 * is the deterministic brain that decides:
 *   - the proceeding type the objective calls for,
 *   - the REQUIRED / CONDITIONAL / OPTIONAL documents that proceeding
 *     consists of (never an invented list),
 *   - the relations between those documents (originates / accompanies /
 *     supports / responds_to / exhibits / relies_upon / …),
 *   - the PRODUCTION order (what must be drafted before what — a
 *     topological order over the dependency graph),
 *   - the FILING/SERVICE order (a different concept: the order the
 *     registrar sees, originating process first),
 *   - the information the lawyer must still supply before drafting,
 *   - and whether the plan may be presented to counsel for review.
 *
 * THE HOUSE DISCIPLINE (identical contract to legal/procedural/
 * courtProvisions.ts — AGENTS.md "no invented legal specifics"):
 *
 *   A bundle requirement is carried at one of five basis kinds:
 *     - verified_provision       — the rule text is quoted verbatim in this
 *                                  repository (none of the bundle rules are,
 *                                  yet);
 *     - instrument_identified    — the instrument + provision number were
 *                                  identified from a named source consulted
 *                                  on a stated date; shown WITH provenance;
 *                                  counsel confirms against the instrument;
 *     - framework_citation       — the governing instrument is named (its
 *                                  edition verified elsewhere in this repo)
 *                                  but NO provision number is asserted;
 *     - practice                 — Nigerian filing practice, stated as
 *                                  practice, never dressed up as a rule;
 *     - unverified               — nothing reliable is known. The planner
 *                                  still lists the document (a proceeding
 *                                  without it is procedurally incomplete in
 *                                  the objective's own terms) but the plan
 *                                  SAYS it is unverified and never renders
 *                                  an order number.
 *
 *   A bundle built from these rules can therefore NEVER certify itself
 *   "verified": the certification is "partially_verified" at best, and
 *   only counsel can close the gap against the current instrument.
 *
 *   Nothing here applies one court's rules to another. BUNDLE_RULES is
 *   keyed by court id; a court with no entry degrades honestly (required →
 *   conditional with an unverified basis + a missing-information entry) —
 *   the plan never borrows a Lagos order number for the FHC.
 *
 * DETERMINISTIC BY DESIGN: no model calls, no storage, no React. The same
 * input always yields the same plan, which makes the planner regression-
 * testable (tests/agent-system/proceduralBundle.test.ts). Proceeding
 * LOGIC lives here; what varies by court lives in BUNDLE_RULES; the model
 * never decides what a bundle consists of.
 */

import { DOCUMENT_TYPE_LABELS, type DocumentType } from './drafting/documentTypes.ts';
import type { Verification } from './procedural/jurisdiction.ts';

// ─── Vocabulary ─────────────────────────────────────────────────────────────

/** The proceedings this planner can plan. Anything else is refused, never improvised. */
export type BundleProceedingType =
  | 'civil_action_writ'
  | 'originating_summons'
  | 'interlocutory_application'
  | 'application_response'
  | 'summary_judgment'
  | 'defence_and_counterclaim'
  | 'injunction_alongside_substantive_claim';

export const PROCEEDING_TYPE_LABELS: Record<BundleProceedingType, string> = {
  civil_action_writ: 'Civil action commenced by writ of summons',
  originating_summons: 'Originating summons',
  interlocutory_application: 'Interlocutory application (motion)',
  application_response: 'Response to an application (opposing papers)',
  summary_judgment: 'Summary judgment application',
  defence_and_counterclaim: 'Statement of defence (and counterclaim)',
  injunction_alongside_substantive_claim: 'Injunction application alongside a substantive claim',
};

export type DocumentRequirement = 'required' | 'conditional' | 'optional';

/**
 * The planner's version tag — recorded on every PERSISTED bundle so a
 * stored plan snapshot carries the provenance of the logic that produced
 * it (pure additive metadata; the planning logic itself is untouched).
 */
export const PLANNER_VERSION = '2026-12-24.1';

export type BundleRelationType =
  | 'originates'     // the process that commences/constitutes the proceeding
  | 'accompanies'    // must travel with the process it accompanies
  | 'supports'       // evidential support (affidavits, witness statements)
  | 'responds_to'    // filed in answer to the other side's process
  | 'exhibits'       // documents exhibited to an affidavit
  | 'relies_upon'    // argues from another document's contents
  | 'amends'         // amends another document
  | 'replaces'       // replaces another document
  | 'replies_to';    // replies to the other side's pleading

export interface BundleRelation {
  type: BundleRelationType;
  /** Key of the document this relation points at; absent = the proceeding itself. */
  target?: string;
  note?: string;
}

export type RequirementBasisKind =
  | 'verified_provision'
  | 'instrument_identified'
  | 'framework_citation'
  | 'practice'
  | 'unverified';

export interface RequirementBasisSource {
  name: string;
  url?: string;
  consultedOn?: string;
}

/** WHY a document is in the bundle — at the honesty level this repo can substantiate. */
export interface RequirementBasis {
  kind: RequirementBasisKind;
  courtId?: string;
  /** Order/rule number ONLY above unverified — never surfaced for `unverified`. */
  provision?: string;
  /** The governing instrument, where identified. */
  instrument?: string;
  source?: RequirementBasisSource;
  /** Why this document is in the bundle, in one honest sentence. */
  rationale: string;
  /** Caveats: renumberings, scope limits, what counsel must confirm. */
  note?: string;
}

/** One document in the bundle plan. */
export interface BundleDocumentSpec {
  /** Stable key within the plan (unique; dependency targets use these). */
  key: string;
  documentType: DocumentType;
  /** Human title — defaults to the DOCUMENT_TYPE_LABELS label. */
  title: string;
  requirement: DocumentRequirement;
  relations: BundleRelation[];
  /** Keys that must be drafted + approved before THIS document can be finalised. */
  dependsOn: string[];
  basis: RequirementBasis;
  /** When `conditional`: the condition, stated in the objective's terms. */
  condition?: string;
  /** One document, one per witness, one per respondent, one per exhibit… */
  multiplicity?: 'one' | 'per_witness' | 'per_respondent' | 'per_exhibit';
  notes?: string;
}

export interface BundleMissingInformation {
  /** Stable label, e.g. "Claimant's full name". */
  label: string;
  detail: string;
}

export interface BundleLawyerApprovalItem {
  /** The decision only the lawyer may make. */
  key: string;
  reason: string;
}

/**
 * The BUNDLE RULES register — per court, what an originating process MUST
 * travel with. Every entry is `instrument_identified` (the provision
 * numbers come from a named instruction, not from text quoted in this
 * repository), so a plan can never certify itself "verified".
 *
 * A court absent from this register has NO bundle rules here — the planner
 * degrades its requirements honestly instead of borrowing another court's.
 */
export interface CourtBundleRules {
  courtId: string;
  instrument: string;
  /** The writ's mandatory accompaniment (e.g. the statement of claim). */
  writAccompaniment?: { provision: string; summary: string };
  /** The originating summons' mandatory accompaniments. */
  osAccompaniments?: { provision: string; documents: DocumentType[]; summary: string };
  /** Frontloading: evidence documents filed WITH the originating process. */
  frontloading?: { provision: string; documents: DocumentType[]; summary: string };
  source: RequirementBasisSource;
}
export const BUNDLE_RULES: Record<string, CourtBundleRules> = {
  'lagos-hc': {
    courtId: 'lagos-hc',
    instrument: 'High Court of Lagos State (Civil Procedure) Rules 2019',
    writAccompaniment: {
      provision: 'Order 5 Rule 1(2)-(3)',
      summary:
        'VERIFIED against a verbatim transcription of the Rules consulted 2026-12-24 (and corroborated by an independent secondary summary): a writ of summons is filed with (accompanied by) a list and copies of (a) the statement of claim, (b) the list of witnesses, (c) the witnesses\' written statements on oath, (d) copies of every document to be relied on at trial, and (e) Pre-Action Protocol Form 01 with its necessary documents; failure to comply NULLIFIES the action. The official gazetted copy was not retrievable this session — counsel should still confirm the text against it before filing.',
    },
    osAccompaniments: {
      provision: 'UNVERIFIED — originating summons accompaniment rule not established (Order 5 Rule 4 consulted text is the scope rule; Order 5 Rule 5 is titled "Form of Originating Summons")',
      documents: ['supporting_affidavit', 'list_of_documents'],
      summary:
        'UNVERIFIED (2026-12-24): this register cannot establish the 2019 provision that requires an originating summons to travel with a supporting affidavit and the list of documents to be relied on. The consulted verbatim transcription of Order 5 Rule 4 contains ONLY the scope of originating summons (construction of a deed, will, enactment or other written instrument) and no accompaniment sub-rule; Order 5 Rule 5 is titled "Form of Originating Summons". An independent secondary summary attributes the accompaniment list to Order 5 Rule 4, while another citation suggests Order 5 Rule 5(4) — the conflict is unresolved and the official gazetted text could not be retrieved this session. Counsel MUST confirm the provision against the official gazetted Rules before filing; nothing here is presented as a confirmed procedural requirement.',
    },
    frontloading: {
      provision: 'Order 5 Rule 1(2) (writ proceedings) — prior Order 3 Rule 2 attribution NOT verified for the 2019 edition',
      documents: ['witness_statement_on_oath', 'list_of_witnesses', 'list_of_documents'],
      summary:
        'Frontloading: the witness statements on oath, the list of witnesses and the list of documents are filed together with the originating process — for writ proceedings this is exactly Order 5 Rule 1(2)\'s accompaniment list (verified 2026-12-24, see above). VERIFICATION FLAG (2026-12-24): the register previously attributed frontloading to "Order 3 Rule 2"; in the consulted 2019 transcription Order 3 is "Applications" and its Rule 2 is a substantial-justice clause — that attribution matches the 2012-edition numbering and could NOT be verified for the 2019 edition. Flagged for legal verification against the official gazetted Rules; never presented as settled.',
    },
    source: {
      name: 'Owner instruction 2026-12-23; provision verification round 2026-12-24 (LawGlobal Hub verbatim transcription of Order 5, consulted 2026-12-24; official gazetted copy not retrievable this session)',
      consultedOn: '2026-12-24',
    },
  },
};

/** Courts whose bundle rules this repository can speak to (today: Lagos HC only). */
export const PLANNER_KNOWN_COURTS: readonly string[] = Object.keys(BUNDLE_RULES);

/** Courts where frontloading is carried by the register (never assumed elsewhere). */
export const FRONTLOADING_COURTS: ReadonlySet<string> = new Set(
  Object.values(BUNDLE_RULES).filter((r) => r.frontloading).map((r) => r.courtId),
);

/** Court labels for the courts the jurisdiction layer knows. */
const COURT_LABELS: Record<string, string> = {
  'lagos-hc': 'High Court of Lagos State',
  'federal-hc': 'Federal High Court of Nigeria',
  'fct-hc': 'High Court of the Federal Capital Territory, Abuja',
  'nicn': 'National Industrial Court of Nigeria',
  'court-of-appeal': 'Court of Appeal of Nigeria',
  'supreme-court': 'Supreme Court of Nigeria',
};

/** Governing instrument editions, only where the repo has confirmed the edition. */
const COURT_RULESETS: Record<string, string> = {
  'lagos-hc': 'High Court of Lagos State (Civil Procedure) Rules 2019',
  'federal-hc': 'Federal High Court (Civil Procedure) Rules 2019',
  'fct-hc': 'High Court of the FCT, Abuja (Civil Procedure) Rules 2025',
  'nicn': 'NICN (Civil Procedure) Rules 2017',
  'court-of-appeal': 'Court of Appeal Rules 2021',
  'supreme-court': 'Supreme Court Rules 2024',
};

// ─── The plan ───────────────────────────────────────────────────────────────

/** The plan-level certification — a BUNDLE concept, distinct from the
 *  per-provision Verification vocabulary: a bundle whose required bases are
 *  all instrument-identified is 'partially_verified', never 'verified'. */
export type BundleCertification = 'verified' | 'partially_verified' | 'unverified';

export interface ProceduralBundlePlan {
  bundleId: string;
  /** Identity — the bundle never duplicates matter/party records, it POINTS at them. */
  firmId?: string;
  matterId?: string;
  requestedBy?: string;
  legalObjective: string;
  proceedingType: BundleProceedingType;
  courtId: string;
  courtLabel: string;
  judicialDivision?: string;
  /** The instrument edition the plan was built against. */
  ruleset: string;
  /** Documents in DECLARATION order; use topologicalSort() for production order. */
  documents: BundleDocumentSpec[];
  /** Keys in filing/service order (originating process first). */
  filingSequence: string[];
  requiredKeys: string[];
  conditionalKeys: string[];
  optionalKeys: string[];
  /** Decisions only the lawyer may make (e.g. ex parte path). */
  requiresLawyerApproval: BundleLawyerApprovalItem[];
  missingInformation: BundleMissingInformation[];
  /** Requirement statements carried below instrument-identified — the honest gap list. */
  unverifiedRequirements: string[];
  /** verified | partially_verified | unverified — NEVER claimed without basis. */
  proceduralCertification: BundleCertification;
  createdAt: string;
}

export class UnsupportedProceedingError extends Error {
  constructor(objective: string) {
    super(
      `The objective "${objective}" does not match a proceeding this planner can plan. ` +
      'DraftPro will not improvise a document list — state the proceeding (writ action, originating summons, ' +
      'interlocutory application, response to an application, summary judgment, defence and counterclaim, ' +
      'or an injunction alongside a substantive claim).',
    );
    this.name = 'UnsupportedProceedingError';
  }
}

export interface ProceduralBundleInput {
  /** The lawyer's objective, verbatim. */
  legalObjective: string;
  courtId: string;
  judicialDivision?: string;
  /** Identity pointers — never duplicated matter/party records. */
  firmId?: string;
  matterId?: string;
  requestedBy?: string;
  /** Facts the objective may not carry (all optional; gaps are reported, never filled). */
  exhibitCount?: number;
  reliefs?: string[];
  witnessCount?: number;
  /** The opposing party is known/identified (affects missing-information, not the doc set). */
  opposingPartyKnown?: boolean;
}

export interface PlanBundleOptions {
  now?: Date;
  bundleIdPrefix?: string;
}

// ─── Basis helpers ──────────────────────────────────────────────────────────

/** Map a requirement basis to the verification vocabulary the jurisdiction layer uses. */
export function basisVerification(basis: RequirementBasis): Verification {
  switch (basis.kind) {
    case 'verified_provision':
      return 'verified';
    case 'instrument_identified':
      return 'instrument-identified';
    default:
      return 'unverified';
  }
}

/** The provisions the plan may SHOW counsel with provenance (≥ instrument-identified). */
export function certifiedProvisions(plan: ProceduralBundlePlan): Array<{
  courtId: string; provision: string; instrument?: string; documentKeys: string[];
}> {
  const out: Array<{ courtId: string; provision: string; instrument?: string; documentKeys: string[] }> = [];
  for (const doc of plan.documents) {
    if (!doc.basis.provision) continue;
    if (basisVerification(doc.basis) === 'unverified') continue;
    const existing = out.find((p) => p.provision === doc.basis.provision && p.courtId === doc.basis.courtId);
    if (existing) existing.documentKeys.push(doc.key);
    else out.push({
      courtId: doc.basis.courtId || plan.courtId,
      provision: doc.basis.provision,
      instrument: doc.basis.instrument || plan.ruleset,
      documentKeys: [doc.key],
    });
  }
  return out;
}

function ruleBasis(rules: CourtBundleRules, provision: string, summary: string, note?: string): RequirementBasis {
  return {
    kind: 'instrument_identified',
    courtId: rules.courtId,
    provision,
    instrument: rules.instrument,
    source: rules.source,
    rationale: summary,
    note: note ||
      `Provision identified from ${rules.source.name}; the text is NOT quoted in this repository — confirm ${provision} of the ${rules.instrument} against the current edition before filing.`,
  };
}

function frameworkBasis(instrument: string, rationale: string): RequirementBasis {
  return { kind: 'framework_citation', instrument, rationale };
}

function practiceBasis(rationale: string): RequirementBasis {
  return { kind: 'practice', rationale };
}

function unverifiedBasis(rationale: string): RequirementBasis {
  return { kind: 'unverified', rationale };
}

function makeDoc(
  key: string,
  documentType: DocumentType,
  requirement: DocumentRequirement,
  relations: BundleRelation[],
  dependsOn: string[],
  basis: RequirementBasis,
  extra?: { condition?: string; multiplicity?: BundleDocumentSpec['multiplicity']; notes?: string; title?: string },
): BundleDocumentSpec {
  return {
    key,
    documentType,
    title: extra?.title || DOCUMENT_TYPE_LABELS[documentType] || documentType,
    requirement,
    relations,
    dependsOn,
    basis,
    ...(extra?.condition ? { condition: extra.condition } : {}),
    ...(extra?.multiplicity ? { multiplicity: extra.multiplicity } : {}),
    ...(extra?.notes ? { notes: extra.notes } : {}),
  };
}

// ─── Proceeding inference ───────────────────────────────────────────────────

/**
 * Infer the proceeding type from the objective — a deterministic regex
 * table, NOT model judgment. The writ action is the LAST fallback because
 * nearly every civil objective mentions a claim.
 */
export function inferProceedingType(objective: string): BundleProceedingType | null {
  const t = String(objective || '').toLowerCase();

  // Most specific first.
  if (/\bcounter[- ]?affidavit\b|\brespond(ing|s)?\s+to\s+(the\s+)?(application|motion)|\boppos(e|ing)\s+(the\s+)?(application|motion)\b/.test(t)) {
    return 'application_response';
  }
  if (/\bsummary\s+(judgment|judgement)\b/.test(t)) return 'summary_judgment';
  if (/\b(statement\s+of\s+defence|defence\s+(and|with|&)\\?\s*counterclaim|defend\s+(the\s+)?(action|claim|suit)\b)/.test(t)) {
    return 'defence_and_counterclaim';
  }
  // Injunction alongside a substantive claim: BOTH a claim commencement AND an injunction.
  if (
    /\b(writ|commence\w*\s+(an?\s+)?(action|suit)|file\w*\s+(an?\s+)?(action|suit)|civil\s+action)\b/.test(t)
    && /\b(injunction|restraining\w*|interlocutory\s+injunction)\b/.test(t)
  ) {
    return 'injunction_alongside_substantive_claim';
  }
  if (/\boriginating\s+summons?\b/.test(t)) return 'originating_summons';
  if (
    /\b(ex\s*parte|motion\s+on\s+notice|notice\s+of\s+motion|interlocutory\s+application|interlocutory\s+injunction|motion\s+(paper|for)|application\s+(for|to)\b)/.test(t)
  ) {
    return 'interlocutory_application';
  }
  // Writ action LAST — the broadest commencement pattern.
  if (/\b(writ\s+of\s+summons|writ\b|commence\w*|file\w*\s+(an?\s+)?(action|suit)|civil\s+action|sue\b|claim\s+against)\b/.test(t)) {
    return 'civil_action_writ';
  }
  return null;
}

// ─── Document builders (one per proceeding type) ────────────────────────────

interface BuilderCtx {
  input: ProceduralBundleInput;
  rules: CourtBundleRules | undefined;
  isFrontloadingCourt: boolean;
  missingInformation: BundleMissingInformation[];
  requiresLawyerApproval: BundleLawyerApprovalItem[];
  unverifiedRequirements: string[];
}

/** Note an information gap — the planner reports gaps, never fills them. */
function need(ctx: BuilderCtx, label: string, detail: string): void {
  if (!ctx.missingInformation.some((m) => m.label === label)) ctx.missingInformation.push({ label, detail });
}

function writDocuments(ctx: BuilderCtx): BundleDocumentSpec[] {
  const { input, rules } = ctx;
  const docs: BundleDocumentSpec[] = [];

  docs.push(makeDoc(
    'writ_of_summons',
    'writ_of_summons',
    'required',
    [{ type: 'originates' }],
    [],
    rules
      ? ruleBasis(rules, rules.writAccompaniment!.provision,
          `The writ commences the action; under ${rules.writAccompaniment!.provision} it must travel with its accompaniments (see the statement of claim below).`,
          undefined)
      : unverifiedBasis('The writ commences the action. This repository has NO bundle rule for this court — confirm the writ\'s accompaniment requirements against the governing instrument with counsel before filing.'),
    { notes: rules ? undefined : 'Accompaniment requirements unverified for this court — never borrow another court\'s order number.' },
  ));

  // Statement of claim — required by rule where the register says so.
  const socBasis = rules?.writAccompaniment
    ? ruleBasis(rules, rules.writAccompaniment.provision, rules.writAccompaniment.summary)
    : unverifiedBasis('A writ action pleads through a statement of claim. The accompaniment provision for this court is NOT verified in this repository — confirm it with counsel.');
  docs.push(makeDoc(
    'statement_of_claim',
    'statement_of_claim',
    'required',
    [{ type: 'accompanies', target: 'writ_of_summons' }],
    ['writ_of_summons'],
    socBasis,
    { condition: rules?.writAccompaniment ? undefined : 'Required in the objective\'s own terms (the writ pleads through it); the rule basis is unverified for this court.' },
  ));

  // Frontloading evidence — REQUIRED in frontloading courts, conditional elsewhere.
  const fl = rules?.frontloading;
  const flRequirement: DocumentRequirement = ctx.isFrontloadingCourt ? 'required' : 'conditional';
  const flBasis = fl
    ? ruleBasis(rules!, fl.provision, fl.summary)
    : unverifiedBasis('Frontloading is NOT encoded for this court — whether witness statements/lists must be filed with the originating process is a question for counsel under the governing instrument.');
  docs.push(makeDoc(
    'witness_statements',
    'witness_statement_on_oath',
    flRequirement,
    [{ type: 'supports', target: 'statement_of_claim' }],
    ['statement_of_claim'],
    flBasis,
    { condition: ctx.isFrontloadingCourt ? undefined : 'Frontloading not encoded for this court — counsel confirms whether these are filed with the originating process or later.', multiplicity: 'per_witness' },
  ));
  docs.push(makeDoc(
    'list_of_witnesses',
    'list_of_witnesses',
    flRequirement,
    [{ type: 'accompanies', target: 'writ_of_summons' }],
    ['writ_of_summons'],
    flBasis,
    { condition: ctx.isFrontloadingCourt ? undefined : 'Frontloading not encoded for this court — counsel confirms.' },
  ));
  docs.push(makeDoc(
    'list_of_documents',
    'list_of_documents',
    flRequirement,
    [{ type: 'accompanies', target: 'writ_of_summons' }],
    ['writ_of_summons'],
    flBasis,
    { condition: ctx.isFrontloadingCourt ? undefined : 'Frontloading not encoded for this court — counsel confirms.' },
  ));

  // Pre-action compliance (NTQ / pre-action notice / demand) — conditional, practice.
  docs.push(makeDoc(
    'pre_action_compliance',
    'pre_action_notice',
    'conditional',
    [{ type: 'relies_upon', target: 'writ_of_summons', note: 'Pleaded as compliance with any pre-action requirement' }],
    [],
    practiceBasis('Where the claim type requires a pre-action notice, demand or statutory step, proof of compliance travels with the process. Whether THIS claim requires it depends on the claim type and the governing regime — counsel decides.'),
    { condition: 'Only when the claim type requires a pre-action step (statutory notice, demand, counselling certificate). Counsel decides — the planner does not assume it.' },
  ));

  if ((input.witnessCount ?? 0) === 0) {
    need(ctx, 'Witnesses', 'No witness is identified — the witness statements and the list of witnesses need at least one named witness (or the lawyer\'s decision to defer frontloading where the rules allow).');
  }
  if (!input.reliefs?.length) {
    need(ctx, 'Reliefs sought', 'No relief is stated — the statement of claim\'s reliefs column and every supporting document must carry the SAME reliefs.');
  }
  return docs;
}

function originatingSummonsDocuments(ctx: BuilderCtx): BundleDocumentSpec[] {
  const { input, rules } = ctx;
  const docs: BundleDocumentSpec[] = [];

  docs.push(makeDoc(
    'originating_summons',
    'originating_summons',
    'required',
    [{ type: 'originates' }],
    [],
    rules
      ? ruleBasis(rules, rules.osAccompaniments!.provision,
          'The originating summons commences the action by stating the questions for determination; its accompaniments are pinned by the rule cited on the affidavit below.')
      : unverifiedBasis('The originating summons commences the action. This repository has NO bundle rule for this court — confirm the OS\'s accompaniment requirements with counsel.'),
  ));

  const affBasis = rules?.osAccompaniments
    ? ruleBasis(rules, rules.osAccompaniments.provision, rules.osAccompaniments.summary)
    : unverifiedBasis('An originating summons is ordinarily supported by affidavit; the requirement for this court is NOT verified in this repository.');
  docs.push(makeDoc(
    'supporting_affidavit',
    'supporting_affidavit',
    rules?.osAccompaniments ? 'required' : 'conditional',
    [{ type: 'supports', target: 'originating_summons' }],
    ['originating_summons'],
    affBasis,
    { condition: rules?.osAccompaniments ? undefined : 'Requirement unverified for this court — counsel confirms against the governing instrument.' },
  ));

  const lodBasis = rules?.osAccompaniments
    ? ruleBasis(rules, rules.osAccompaniments.provision, rules.osAccompaniments.summary)
    : unverifiedBasis('The list of documents to be relied on ordinarily accompanies an originating summons; the requirement for this court is NOT verified in this repository.');
  docs.push(makeDoc(
    'list_of_documents',
    'list_of_documents',
    rules?.osAccompaniments ? 'required' : 'conditional',
    [{ type: 'accompanies', target: 'originating_summons' }],
    ['originating_summons'],
    lodBasis,
    { condition: rules?.osAccompaniments ? undefined : 'Requirement unverified for this court — counsel confirms.' },
  ));

  docs.push(makeDoc(
    'written_address',
    'written_address',
    'conditional',
    [{ type: 'relies_upon', target: 'supporting_affidavit' }],
    ['supporting_affidavit'],
    practiceBasis('Where the OS procedure contemplates written addresses (or the court\'s practice direction requires them), the address argues FROM the affidavit — it depends on it and must not introduce facts the affidavit does not depose to.'),
    { condition: 'Where the court\'s OS procedure contemplates written submissions — counsel confirms against the instrument/practice direction.' },
  ));

  if ((input.exhibitCount ?? 0) > 0) {
    docs.push(makeDoc(
      'os_exhibits',
      'list_of_documents',
      'conditional',
      [{ type: 'exhibits', target: 'supporting_affidavit' }],
      ['supporting_affidavit'],
      practiceBasis('Documents relied on are exhibited to the supporting affidavit and itemised on the list of documents.'),
      { condition: 'When the affidavit exhibits documents (the input carries exhibits).', multiplicity: 'per_exhibit', notes: 'Exhibited to the supporting affidavit; cross-referenced on the list of documents.' },
    ));
  }

  if (!input.reliefs?.length) {
    need(ctx, 'Reliefs sought', 'An originating summons is decided on its questions for determination and the reliefs claimed — none is stated yet.');
  }
  return docs;
}

function interlocutoryDocuments(ctx: BuilderCtx, opts: { exParte: boolean; keyPrefix?: string; specialNote?: string; extraDeps?: string[] }): BundleDocumentSpec[] {
  const { input, rules } = ctx;
  const prefix = opts.keyPrefix || '';
  const docs: BundleDocumentSpec[] = [];
  const motionType: DocumentType = opts.exParte ? 'motion_ex_parte' : 'motion_on_notice';
  const motionKey = `${prefix}motion`;
  const affidavitKey = `${prefix}supporting_affidavit`;
  const addressKey = `${prefix}written_address`;
  const exhibitKey = `${prefix}exhibits`;

  const reliefText = (input.reliefs || []).join(' ');
  const needsUndertaking = /injunction|restraining|interim preserv/i.test(reliefText);

  const motionBasis = rules
    ? frameworkBasis(rules.instrument, 'The application is brought by motion under the court\'s civil-procedure rules; the enabling provision is cited from the matter record or the retrieved rules corpus — never from memory.')
    : frameworkBasis(COURT_RULESETS[input.courtId] || 'the court\'s governing civil-procedure rules', 'The application is brought by motion under the court\'s governing rules; the enabling provision must be confirmed with counsel — this repository does not carry a bundle rule for this court.');

  docs.push(makeDoc(
    motionKey,
    motionType,
    'required',
    [{ type: 'originates' }],
    [...(opts.extraDeps || [])],
    motionBasis,
    opts.specialNote ? { notes: opts.specialNote } : undefined,
  ));

  if (opts.exParte) {
    ctx.requiresLawyerApproval.push({
      key: motionKey,
      reason: 'EX PARTE PATH: hearing the other side before an order is granted is a lawyer\'s strategic and ethical decision. The planner never auto-selects ex parte because a matter feels urgent — counsel confirms the route and the urgency grounds.',
    });
  }

  docs.push(makeDoc(
    affidavitKey,
    'supporting_affidavit',
    'required',
    [{ type: 'supports', target: motionKey }],
    [motionKey],
    practiceBasis('A motion travels with a supporting affidavit: sworn facts in numbered paragraphs, argument excluded (argument belongs in the written address).'),
    { notes: 'Run the affidavit through the deterministic argument-scrub before finalising — argumentative content in an affidavit is a defect, not a style choice.' },
  ));

  if ((input.exhibitCount ?? 0) > 0) {
    docs.push(makeDoc(
      exhibitKey,
      'list_of_documents',
      'conditional',
      [{ type: 'exhibits', target: affidavitKey }],
      [affidavitKey],
      practiceBasis('Documents relied on are exhibited to the supporting affidavit.'),
      { condition: 'When the application relies on documents.', multiplicity: 'per_exhibit' },
    ));
  }

  const addressDeps = [affidavitKey, ...(((input.exhibitCount ?? 0) > 0) ? [exhibitKey] : [])];
  docs.push(makeDoc(
    addressKey,
    'written_address',
    'conditional',
    [{ type: 'relies_upon', target: affidavitKey }],
    addressDeps,
    practiceBasis('The written address argues the application from the affidavit\'s facts and the authorities — it depends on the affidavit (and exhibits) and must not depose to new facts.'),
    { condition: 'Where written addresses accompany interlocutory applications (court practice) — counsel confirms.' },
  ));

  if (needsUndertaking) {
    docs.push(makeDoc(
      `${prefix}undertaking_as_to_costs`,
      'undertaking_as_to_costs',
      'conditional',
      [{ type: 'accompanies', target: motionKey }],
      [motionKey],
      practiceBasis('Applications for injunctions are ordinarily accompanied by an undertaking as to damages/costs.'),
      { condition: 'When the relief sought is an injunction or an interim preservation order — counsel confirms the form the court requires.' },
    ));
  }

  if (!input.reliefs?.length) {
    need(ctx, 'Reliefs sought', 'The motion\'s prayers and the written address\'s conclusion must carry the SAME reliefs — none is stated yet.');
  }
  return docs;
}

function applicationResponseDocuments(ctx: BuilderCtx): BundleDocumentSpec[] {
  const { input } = ctx;
  const docs: BundleDocumentSpec[] = [];

  docs.push(makeDoc(
    'counter_affidavit',
    'counter_affidavit',
    'required',
    [{ type: 'responds_to', note: 'Answer to the applicant\'s motion and supporting affidavit' }],
    [],
    practiceBasis('An application is opposed by counter-affidavit: paragraph-by-paragraph answer to the applicant\'s affidavit, sworn facts only, no argument.'),
    { notes: 'Answer paragraph-for-paragraph; admit or deny expressly; argument belongs in the written address, never in the affidavit.' },
  ));

  const hasExhibits = (input.exhibitCount ?? 0) > 0;
  if (hasExhibits) {
    docs.push(makeDoc(
      'respondent_exhibits',
      'list_of_documents',
      'conditional',
      [{ type: 'exhibits', target: 'counter_affidavit' }],
      ['counter_affidavit'],
      practiceBasis('Documents the respondent relies on are exhibited to the counter-affidavit.'),
      { condition: 'When the respondent relies on documents.', multiplicity: 'per_exhibit' },
    ));
  }

  docs.push(makeDoc(
    'written_address',
    'written_address',
    'conditional',
    [{ type: 'relies_upon', target: 'counter_affidavit' }],
    hasExhibits ? ['counter_affidavit', 'respondent_exhibits'] : ['counter_affidavit'],
    practiceBasis('The respondent\'s written address argues from the counter-affidavit\'s facts and the authorities.'),
    { condition: 'Where written addresses accompany applications (court practice) — counsel confirms.' },
  ));

  need(ctx, 'The applicant\'s motion and affidavit', 'The counter-affidavit answers the applicant\'s paragraphs — the applicant\'s papers (or their paragraph list) must be available before drafting.');
  return docs;
}

function summaryJudgmentDocuments(ctx: BuilderCtx): BundleDocumentSpec[] {
  const docs = interlocutoryDocuments(ctx, {
    exParte: false,
    specialNote:
      'SUMMARY JUDGMENT is a SPECIAL procedure: the court delivers judgment without a full trial where there is no dispute on material facts. Confirm the enabling provision and the exact procedure for THIS court with counsel — the planner plans the document set, not the procedure\'s availability.',
  });
  ctx.requiresLawyerApproval.push({
    key: 'motion',
    reason: 'SUMMARY JUDGMENT AVAILABILITY: whether there is genuinely no dispute on material facts is counsel\'s judgment (and an ethical one — the procedure must not be used to deny a real defence its day in court). The planner never asserts availability.',
  });
  return docs;
}

function defenceAndCounterclaimDocuments(ctx: BuilderCtx): BundleDocumentSpec[] {
  const { input, rules } = ctx;
  const docs: BundleDocumentSpec[] = [];

  docs.push(makeDoc(
    'statement_of_defence',
    'statement_of_defence',
    'required',
    [{ type: 'responds_to', note: 'Answer to the claimant\'s statement of claim' }],
    [],
    frameworkBasis(rules?.instrument || COURT_RULESETS[input.courtId] || 'the court\'s governing civil-procedure rules', 'The defence answers the pleading; the defence window and its extension are time-sensitive — confirm the window for THIS court with counsel (not encoded here).'),
    { notes: 'The defence window after service is court-specific and NOT encoded in this repository — check limitation/extention exposure before drafting.' },
  ));

  if ((input.reliefs || []).some((r) => /counterclaim/i.test(r)) || /counterclaim/i.test(input.legalObjective)) {
    docs.push(makeDoc(
      'counterclaim',
      'statement_of_defence_and_counterclaim',
      'conditional',
      [{ type: 'originates', note: 'The counterclaim is itself an originating process against the claimant' }],
      ['statement_of_defence'],
      practiceBasis('A counterclaim is a cross-action: where the defendant has one, it is pleaded with (or as part of) the defence and needs its OWN reliefs.'),
      { condition: 'When the defendant has a claim against the claimant.', notes: 'Give the counterclaim its own reliefs — it is an independent action, not a defence argument.' },
    ));
  }

  const fl = rules?.frontloading;
  const flRequirement: DocumentRequirement = ctx.isFrontloadingCourt ? 'required' : 'conditional';
  const flBasis = fl
    ? ruleBasis(rules!, fl.provision, fl.summary)
    : unverifiedBasis('Whether witness statements/lists are filed with the defence (frontloading) is NOT encoded for this court — counsel confirms.');
  docs.push(makeDoc(
    'defence_witness_statements',
    'witness_statement_on_oath',
    flRequirement,
    [{ type: 'supports', target: 'statement_of_defence' }],
    ['statement_of_defence'],
    flBasis,
    { condition: ctx.isFrontloadingCourt ? undefined : 'Frontloading not encoded for this court — counsel confirms.', multiplicity: 'per_witness' },
  ));
  docs.push(makeDoc(
    'defence_list_of_witnesses',
    'list_of_witnesses',
    flRequirement,
    [{ type: 'accompanies', target: 'statement_of_defence' }],
    ['statement_of_defence'],
    flBasis,
    { condition: ctx.isFrontloadingCourt ? undefined : 'Frontloading not encoded for this court — counsel confirms.' },
  ));
  docs.push(makeDoc(
    'defence_list_of_documents',
    'list_of_documents',
    flRequirement,
    [{ type: 'accompanies', target: 'statement_of_defence' }],
    ['statement_of_defence'],
    flBasis,
    { condition: ctx.isFrontloadingCourt ? undefined : 'Frontloading not encoded for this court — counsel confirms.' },
  ));

  if (!input.reliefs?.length && /counterclaim/i.test(input.legalObjective)) {
    need(ctx, 'Counterclaim reliefs', 'The counterclaim needs its own reliefs — none is stated yet.');
  }
  return docs;
}

function injunctionPlusClaimDocuments(ctx: BuilderCtx): BundleDocumentSpec[] {
  // The writ bundle carries the substantive claim; the injunction is an
  // interlocutory application ON TOP of it, dependent on the pleading.
  const claimDocs = writDocuments(ctx);
  const motionDocs = interlocutoryDocuments(ctx, {
    exParte: false,
    keyPrefix: 'injunction_',
    extraDeps: ['statement_of_claim'],
    specialNote:
      'The interlocutory injunction rides on the substantive claim: the motion and its affidavit must be consistent with the writ and the statement of claim (same parties, same facts, reliefs that do not exceed the claim\'s).',
  });
  // Preserve the ex parte decision item but re-key it to the injunction motion.
  for (const item of ctx.requiresLawyerApproval) {
    if (item.key === 'motion') item.key = 'injunction_motion';
  }
  ctx.requiresLawyerApproval.push({
    key: 'injunction_motion',
    reason: 'EX PARTE VS ON NOTICE FOR THE INJUNCTION: urgent injunctions are often sought ex parte, but that is counsel\'s decision with notice-risk consequences — the planner defaults to ON NOTICE and never auto-selects ex parte.',
  });
  return [...claimDocs, ...motionDocs];
}

// ─── The planner ────────────────────────────────────────────────────────────

/**
 * Plan the procedural bundle for a legal objective. Deterministic; throws
 * UnsupportedProceedingError when the objective matches no registered
 * proceeding (the planner never improvises a list for an unmapped type).
 */
export function planProceduralBundle(input: ProceduralBundleInput, options?: PlanBundleOptions): ProceduralBundlePlan {
  const objective = String(input.legalObjective || '').trim();
  if (!objective) throw new UnsupportedProceedingError('(empty objective)');
  const proceedingType = inferProceedingType(objective);
  if (!proceedingType) throw new UnsupportedProceedingError(objective.slice(0, 120));

  const courtId = input.courtId;
  if (!courtId) throw new Error('planProceduralBundle: courtId is required — never plan a bundle without a court.');
  const rules = BUNDLE_RULES[courtId] || undefined;
  const isFrontloadingCourt = FRONTLOADING_COURTS.has(courtId);

  const ctx: BuilderCtx = {
    input,
    rules,
    isFrontloadingCourt,
    missingInformation: [],
    requiresLawyerApproval: [],
    unverifiedRequirements: [],
  };

  let documents: BundleDocumentSpec[];
  switch (proceedingType) {
    case 'civil_action_writ': documents = writDocuments(ctx); break;
    case 'originating_summons': documents = originatingSummonsDocuments(ctx); break;
    case 'interlocutory_application': documents = interlocutoryDocuments(ctx, { exParte: /ex\s*parte/i.test(objective) }); break;
    case 'application_response': documents = applicationResponseDocuments(ctx); break;
    case 'summary_judgment': documents = summaryJudgmentDocuments(ctx); break;
    case 'defence_and_counterclaim': documents = defenceAndCounterclaimDocuments(ctx); break;
    case 'injunction_alongside_substantive_claim': documents = injunctionPlusClaimDocuments(ctx); break;
    default: throw new UnsupportedProceedingError(objective.slice(0, 120));
  }

  // Honest certification: the certification reflects the REQUIRED set — if a
  // required document stands on an unverified basis the bundle is 'unverified';
  // if every required basis is verified_provision it is 'verified' (unreachable
  // today); anything else is 'partially_verified'. Conditional/optional
  // documents on unverified or practice bases stay DISCLOSED (see
  // unverifiedRequirements) without dragging the required set's certification
  // below what the required set itself supports.
  const levels = new Set(
    documents.filter((d) => d.requirement === 'required').map((d) => basisVerification(d.basis)),
  );
  const proceduralCertification: BundleCertification =
    levels.has('unverified') ? 'unverified'
      : [...levels].every((l) => l === 'verified') ? 'verified'
        : 'partially_verified';

  for (const doc of documents) {
    if (basisVerification(doc.basis) === 'unverified') {
      ctx.unverifiedRequirements.push(
        `${doc.title}: ${doc.basis.rationale}`,
      );
    }
  }

  const courtLabel = COURT_LABELS[courtId] || courtId;
  const ruleset = rules?.instrument || COURT_RULESETS[courtId] || 'Unconfirmed for this court — counsel identifies the governing instrument';

  const now = options?.now || new Date();
  const bundleId = `${options?.bundleIdPrefix || 'bundle'}-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.random().toString(36).slice(2, 8)}`;

  const plan: ProceduralBundlePlan = {
    bundleId,
    ...(input.firmId ? { firmId: input.firmId } : {}),
    ...(input.matterId ? { matterId: input.matterId } : {}),
    ...(input.requestedBy ? { requestedBy: input.requestedBy } : {}),
    legalObjective: objective,
    proceedingType,
    courtId,
    courtLabel,
    ...(input.judicialDivision ? { judicialDivision: input.judicialDivision } : {}),
    ruleset,
    documents,
    filingSequence: filingSequenceOf(documents),
    requiredKeys: documents.filter((d) => d.requirement === 'required').map((d) => d.key),
    conditionalKeys: documents.filter((d) => d.requirement === 'conditional').map((d) => d.key),
    optionalKeys: documents.filter((d) => d.requirement === 'optional').map((d) => d.key),
    requiresLawyerApproval: ctx.requiresLawyerApproval,
    missingInformation: ctx.missingInformation,
    unverifiedRequirements: ctx.unverifiedRequirements,
    proceduralCertification,
    createdAt: now.toISOString(),
  };
  return plan;
}

// ─── Ordering ───────────────────────────────────────────────────────────────

/** Production order: dependencies before dependents. Stable; throws on cycles/dangling deps. */
export function topologicalSort(documents: readonly BundleDocumentSpec[]): BundleDocumentSpec[] {
  const byKey = new Map(documents.map((d) => [d.key, d]));
  for (const doc of documents) {
    for (const dep of doc.dependsOn) {
      if (!byKey.has(dep)) {
        throw new Error(`unknown dependency "${dep}" required by "${doc.key}" — every dependsOn must point at a document in the bundle`);
      }
    }
  }
  const state = new Map<string, 'visiting' | 'done'>();
  const out: BundleDocumentSpec[] = [];
  const visit = (doc: BundleDocumentSpec, trail: string[]): void => {
    const st = state.get(doc.key);
    if (st === 'done') return;
    if (st === 'visiting') {
      throw new Error(`circular dependency detected (${[...trail, doc.key].join(' → ')})`);
    }
    state.set(doc.key, 'visiting');
    for (const dep of doc.dependsOn) visit(byKey.get(dep)!, [...trail, doc.key]);
    state.set(doc.key, 'done');
    out.push(doc);
  };
  for (const doc of documents) visit(doc, []);
  return out;
}

const FILING_RANK_MOTION = 1;
const FILING_RANK_ACCOMPANIES = 2;
const FILING_RANK_AFFIDAVIT = 3;
const FILING_RANK_ADDRESS = 4;
const FILING_RANK_LIST_DOCS = 5;
const FILING_RANK_LIST_WITNESSES = 6;
const FILING_RANK_WITNESS_STMT = 7;
const FILING_RANK_OTHER = 8;

/**
 * FILING/SERVICE order — a different concept from production order: the
 * order the registrar (and the other side) sees. The originating process
 * first; then the motion that rides on it; then what accompanies it; then
 * affidavits, addresses, lists, witness statements.
 */
export function filingSequenceOf(documents: readonly BundleDocumentSpec[]): string[] {
  const rankOf = (doc: BundleDocumentSpec): number => {
    if (doc.relations.some((r) => r.type === 'originates')) return 0;
    // A response bundle's answer papers lead ITS filing set (the proceeding
    // itself originated on the other side).
    if (doc.relations.some((r) => r.type === 'responds_to')) return 1;
    if (doc.documentType === 'motion_on_notice' || doc.documentType === 'motion_ex_parte') return FILING_RANK_MOTION;
    if (doc.relations.some((r) => r.type === 'accompanies')) return FILING_RANK_ACCOMPANIES;
    switch (doc.documentType) {
      case 'supporting_affidavit':
      case 'counter_affidavit':
      case 'further_and_better_affidavit':
        return FILING_RANK_AFFIDAVIT;
      case 'written_address':
      case 'final_written_address':
        return FILING_RANK_ADDRESS;
      case 'list_of_documents':
        return FILING_RANK_LIST_DOCS;
      case 'list_of_witnesses':
        return FILING_RANK_LIST_WITNESSES;
      case 'witness_statement_on_oath':
        return FILING_RANK_WITNESS_STMT;
      default:
        return FILING_RANK_OTHER;
    }
  };
  return [...documents]
    .map((doc, i) => ({ doc, i }))
    .sort((a, b) => rankOf(a.doc) - rankOf(b.doc) || a.i - b.i)
    .map((x) => x.doc.key);
}

// ─── Production state ───────────────────────────────────────────────────────

/** Where one bundle document stands. Storage-agnostic — the caller owns persistence. */
export interface BundleDocumentProgress {
  status: 'pending' | 'drafted' | 'qc_passed' | 'approved' | 'excluded';
  /** Editor draft key once drafted. */
  draftKey?: string;
  /** Version counter — every finalisation bumps it (audit trail). */
  version?: number;
  approvedBy?: string;
  approvedAt?: string;
  /** Who excluded it (conditional/optional only — see neverDropRequired). */
  excludedBy?: string;
  excludedReason?: string;
}

export type BundleProgress = Record<string, BundleDocumentProgress | undefined>;

/**
 * Requirement satisfaction: ONLY lawyer approval satisfies a required
 * document. "Excluded" NEVER satisfies a required document — that is the
 * neverDropRequired guarantee: a mandatory document cannot quietly vanish
 * because producing it was inconvenient.
 */
export function bundleCompleteness(
  plan: ProceduralBundlePlan,
  progress: BundleProgress,
): { complete: boolean; missingRequired: string[]; unapproved: string[]; outstandingConditional: string[] } {
  const missingRequired: string[] = [];
  const unapproved: string[] = [];
  const outstandingConditional: string[] = [];
  for (const key of plan.requiredKeys) {
    const p = progress[key];
    if (!p || p.status !== 'approved') missingRequired.push(key);
    else if (!p.approvedBy) missingRequired.push(key); // approval without an approver is not an approval
  }
  for (const key of plan.conditionalKeys) {
    const p = progress[key];
    if (!p || (p.status !== 'approved' && p.status !== 'excluded')) outstandingConditional.push(key);
  }
  for (const [key, p] of Object.entries(progress)) {
    if (p && p.status === 'drafted') unapproved.push(key);
  }
  return { complete: missingRequired.length === 0, missingRequired, unapproved, outstandingConditional };
}

/** Documents that can be drafted right now (production order position, deps satisfied). */
export function nextDraftable(plan: ProceduralBundlePlan, progress: BundleProgress): string[] {
  const byKey = new Map(plan.documents.map((d) => [d.key, d]));
  const satisfied = (key: string): boolean => {
    const p = progress[key];
    if (!p) return false;
    if (p.status === 'approved') return true;
    if (p.status === 'excluded') {
      const dep = byKey.get(key);
      return !!dep && dep.requirement !== 'required'; // excluding a required doc never satisfies anything
    }
    return false;
  };
  return topologicalSort(plan.documents)
    .filter((d) => {
      const p = progress[d.key];
      if (p && (p.status === 'approved' || p.status === 'excluded')) return false;
      return d.dependsOn.every(satisfied);
    })
    .map((d) => d.key);
}

/** Documents blocked from finalisation by unmet dependencies — with the reason. */
export function blockedDocuments(
  plan: ProceduralBundlePlan,
  progress: BundleProgress,
): Array<{ key: string; unmet: string[] }> {
  const byKey = new Map(plan.documents.map((d) => [d.key, d]));
  const out: Array<{ key: string; unmet: string[] }> = [];
  for (const doc of plan.documents) {
    const p = progress[doc.key];
    if (!p || p.status === 'pending' || p.status === 'drafted') continue;
    const unmet = doc.dependsOn.filter((dep) => {
      const dp = progress[dep];
      if (!dp) return true;
      if (dp.status === 'approved') return false;
      if (dp.status === 'excluded') {
        const depSpec = byKey.get(dep);
        return !!depSpec && depSpec.requirement === 'required';
      }
      return true;
    });
    if (unmet.length) out.push({ key: doc.key, unmet });
  }
  return out;
}

// ─── Plan validation ────────────────────────────────────────────────────────

/** Structural validation — catches hand-built or mutated plans before they reach counsel. */
export function validateBundlePlan(plan: ProceduralBundlePlan): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const doc of plan.documents) {
    if (seen.has(doc.key)) errors.push(`duplicate document key "${doc.key}"`);
    seen.add(doc.key);
    if (doc.requirement === 'conditional' && !doc.condition) {
      errors.push(`conditional document "${doc.key}" carries no condition — a conditional document must say when it applies`);
    }
    if (!doc.basis.rationale) {
      errors.push(`document "${doc.key}" carries no basis rationale — every requirement must say WHY it exists`);
    }
    for (const dep of doc.dependsOn) {
      if (!plan.documents.some((d) => d.key === dep)) {
        errors.push(`document "${doc.key}" depends on unknown key "${dep}"`);
      }
    }
    if (!doc.relations.some((r) => r.type === 'originates' || r.type === 'responds_to') &&
        !plan.documents.some((d) => d.relations.some((r) => r.type === 'originates' || r.type === 'responds_to'))) {
      errors.push(`no document originates this proceeding`);
    }
    if (doc.requirement === 'required' && plan.proceduralCertification === 'unverified' && !doc.basis.note && !plan.unverifiedRequirements.length) {
      errors.push(`required document "${doc.key}" is required on an unverified basis with no honest note`);
    }
  }
  if (plan.documents.length && !plan.documents.some((d) => d.relations.some((r) => r.type === 'originates' || r.type === 'responds_to'))) {
    errors.push('no originating process in the bundle');
  }
  if (plan.requiredKeys.length === 0) {
    errors.push('the bundle declares no required documents — a proceeding is never made of optional paper alone');
  }
  try { topologicalSort(plan.documents); }
  catch (e) { errors.push((e as Error).message); }
  return errors;
}

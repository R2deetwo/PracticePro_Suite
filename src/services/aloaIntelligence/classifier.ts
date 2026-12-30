/**
 * ALOA adaptive reasoning — request classification and execution routing.
 *
 * WHY: ALOA must not spend the same effort on "hello" and on a limitation
 * argument. The old intake routed on one regex and a length threshold, so a
 * short high-stakes instruction ("draft the stay application for tomorrow")
 * took the fast path while a long greeting took the pro path.
 *
 * The classifier is deterministic and testable: it reads the text (plus the
 * caller's context flags) and returns one of seven tiers plus the signals that
 * drove the decision. Routing is a separate pure function so the policy can be
 * reviewed without touching the classifier.
 */

export type RequestTier =
  | 'SIMPLE'
  | 'STANDARD'
  | 'CONTEXTUAL'
  | 'ANALYTICAL'
  | 'RESEARCH'
  | 'DRAFTING'
  | 'HIGH_STAKES';

export interface RequestClassification {
  tier: RequestTier;
  /** The literal signals that produced the tier — shown in telemetry, never
   *  to the user as chain-of-thought. */
  signals: string[];
  /** 0..1 heuristic confidence in the tier. */
  confidence: number;
  /** Set when an earlier tier was escalated (irreversible classifications are
   *  forbidden by the mandate). */
  escalatedFrom?: RequestTier;
}

export interface ClassifyOptions {
  /** The turn already carries matter/document context (injected matter, attachments). */
  hasMatterContext?: boolean;
  /** Attachments on the turn. */
  hasAttachments?: boolean;
}

// High-stakes = an actual deadline/procedural consequence in the instruction.
// Bare nouns that also appear in definitions ("what is contempt of court?",
// "what is a hearing?") must NOT escalate a question, so only urgency language
// and named procedural remedies appear here.
const HIGH_STAKES_RE =
  /\b(urgent|urgently|asap|immediately|right away|today|tomorrow|deadline|limitation|statute of limitations|expir(?:e|es|ing|y)|filing|filed? (?:by|before)|injunction|stay of execution|contempt proceedings|ex parte|writ of)\b/i;

const RESEARCH_RE =
  /\b(case law|authority|authorities|statute|section \d|legislation|precedent|jurisprudence|treaty|regulation|cite|cited|citation|landmark case|report|law report|constitution)\b/i;

const DRAFTING_RE =
  /\b(draft|prepare|write|rewrite|revise|redraft|review|letter|agreement|contract|pleading|motion|affidavit|brief|submission|terms|clause|endorsement|order)\b/i;

const ANALYTICAL_RE =
  /\b(analy[sz]e|analysis|compare|comparison|contrast|evaluate|assessment|assess|strategy|strategic|advise|advice|implication|implications|risk|risks|merits|weakness|strength|argument|probability|chances)\b/i;

const CONTEXTUAL_RE =
  /\b(our client|the client|this matter|the matter|my matter|our matter|suit no|suit number|case file|the case|file no|matter id)\b/i;

const SIMPLE_RE =
  /^(hi|hello|hey|good (?:morning|afternoon|evening)|thanks|thank you|ok(?:ay)?|test|ping)\b/i;

const DEFINITION_RE =
  /\b(what (?:is|are|does|do)|define|meaning of|explain (?:the )?(?:term|word)|difference between)\b/i;

const ORDER: RequestTier[] = [
  'SIMPLE',
  'STANDARD',
  'CONTEXTUAL',
  'ANALYTICAL',
  'RESEARCH',
  'DRAFTING',
  'HIGH_STAKES',
];

export const TIER_RANK: Record<RequestTier, number> = Object.fromEntries(
  ORDER.map((t, i) => [t, i])
) as Record<RequestTier, number>;

/**
 * Classify one turn. The most consequential matching signal wins:
 * HIGH_STAKES > RESEARCH > DRAFTING > ANALYTICAL > CONTEXTUAL > SIMPLE > STANDARD.
 */
export function classifyRequest(text: string, opts: ClassifyOptions = {}): RequestClassification {
  const input = (text || '').trim();
  const signals: string[] = [];

  if (HIGH_STAKES_RE.test(input)) signals.push('high-stakes language');
  if (RESEARCH_RE.test(input)) signals.push('research language');
  if (DRAFTING_RE.test(input)) signals.push('drafting language');
  if (ANALYTICAL_RE.test(input)) signals.push('analytical language');
  if (CONTEXTUAL_RE.test(input)) signals.push('matter reference');
  if (opts.hasMatterContext) signals.push('injected matter context');
  if (opts.hasAttachments) signals.push('attachments');
  if (SIMPLE_RE.test(input) && input.length <= 160) signals.push('greeting');
  if (DEFINITION_RE.test(input) && input.length <= 200) signals.push('definition question');

  let tier: RequestTier = 'STANDARD';
  if (signals.includes('high-stakes language')) tier = 'HIGH_STAKES';
  else if (signals.includes('research language')) tier = 'RESEARCH';
  else if (signals.includes('drafting language')) tier = 'DRAFTING';
  else if (signals.includes('analytical language')) tier = 'ANALYTICAL';
  else if (signals.includes('matter reference') || signals.includes('injected matter context') || signals.includes('attachments')) tier = 'CONTEXTUAL';
  else if (signals.includes('greeting') || signals.includes('definition question')) tier = 'SIMPLE';

  // Confidence: more independent signals → higher. A single long free-text
  // signal is weaker than an explicit deadline or citation request.
  const confidence = Math.min(0.98, 0.5 + signals.length * 0.12);
  return { tier, signals, confidence };
}

/**
 * Escalate a classification. The initial tier is never irreversible: when a
 * simple-looking turn reveals real complexity (or a tool fails in a way that
 * demands stronger reasoning), the caller moves up one step. De-escalation is
 * intentionally not offered here — it is a separate, audited decision.
 */
export function escalateTier(
  current: RequestTier,
  reason: string
): RequestClassification {
  const next = ORDER[Math.min(ORDER.length - 1, TIER_RANK[current] + 1)];
  return {
    tier: next,
    signals: [`escalated: ${reason}`],
    confidence: 0.8,
    escalatedFrom: current,
  };
}

export interface TierRouting {
  /** Which model class the tier needs. RESEARCH carries the retrieval
   *  hierarchy (corpus → decomposed web → grounded synthesis) — Auto turns
   *  classified RESEARCH used to route to plain 'pro' and silently skip the
   *  research capability the mandate grants them. */
  model: 'flash' | 'pro' | 'research';
  /** Whether firm context should be retrieved before answering. */
  retrieval: 'none' | 'auto' | 'required';
  /** Whether sources must be verified before the answer is shown. */
  verifySources: boolean;
  /** Hard ceiling on wall-clock work for this tier (ms). Coordinated with
   *  the request queue through a per-task deadline override — never killed
   *  by the flat default before this budget elapses. */
  budgetMs: number;
}

/** Execution policy per tier. Pure, so it is unit-testable and reviewable.
 *  Budgets are the wall-clock ceilings the QUEUE honors via per-task
 *  deadline overrides (see aiRequestQueue.enqueue opts) — the largest
 *  (150 s) must stay below the history-merge stale threshold
 *  (aloaMessageMerge.STALE_TURN_MS) so a legitimate long turn is never
 *  swept as an orphan while it is still running. */
export function routingFor(tier: RequestTier): TierRouting {
  switch (tier) {
    case 'SIMPLE':
      return { model: 'flash', retrieval: 'none', verifySources: false, budgetMs: 20_000 };
    case 'STANDARD':
      return { model: 'flash', retrieval: 'auto', verifySources: false, budgetMs: 45_000 };
    case 'CONTEXTUAL':
      return { model: 'flash', retrieval: 'required', verifySources: false, budgetMs: 60_000 };
    case 'ANALYTICAL':
      return { model: 'pro', retrieval: 'required', verifySources: false, budgetMs: 90_000 };
    case 'RESEARCH':
      return { model: 'research', retrieval: 'required', verifySources: true, budgetMs: 120_000 };
    case 'DRAFTING':
      return { model: 'pro', retrieval: 'required', verifySources: false, budgetMs: 120_000 };
    case 'HIGH_STAKES':
      return { model: 'pro', retrieval: 'required', verifySources: true, budgetMs: 150_000 };
    default:
      return { model: 'flash', retrieval: 'auto', verifySources: false, budgetMs: 45_000 };
  }
}

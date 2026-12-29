/**
 * ALOA shared intelligence — extraction schema (v1).
 *
 * THE CENTRAL PRODUCT REQUIREMENT: Ask, Vox and Court are three interfaces to
 * ONE context-processing capability. A lawyer must receive substantially
 * equivalent contextual understanding whether an instruction is typed, spoken
 * or captured in court. This module defines the validated, versioned shape
 * every interface produces, so downstream logic never depends on free-form
 * model prose.
 *
 * Design rules (owner mandate, Parts 7-8):
 *  - Never invent: absent information stays absent (`missingInformation`).
 *  - Never promote an allegation to a fact: client statements are recorded
 *    with `mention: "alleged"` and in `allegations`, not in established facts.
 *  - Preserve provenance: every extracted item may carry a `quote` and the
 *    interface that captured it.
 *  - Validate structurally; a schema failure degrades to an empty extraction
 *    with the failure recorded, never to a crash or a hallucinated object.
 */

export const ALOA_EXTRACTION_SCHEMA_VERSION = 1 as const;

export type AloaInterface = 'ask' | 'vox' | 'court';

export type MentionKind = 'established' | 'alleged' | 'unknown';

export interface ExtractedPerson {
  name: string;
  role: 'client' | 'opposing_party' | 'counsel' | 'judge' | 'witness' | 'other';
  /** Whether the person's involvement is established or only asserted. */
  mention: MentionKind;
  /** Which party/organisation the person is associated with, if stated. */
  represented?: string;
  confidence?: number;
  quote?: string;
}

export interface ExtractedOrganisation {
  name: string;
  kind?: 'firm' | 'court' | 'company' | 'agency' | 'other';
  mention: MentionKind;
  quote?: string;
}

export interface ExtractedMatter {
  reference?: string;
  suitNumber?: string;
  court?: string;
  jurisdiction?: string;
  /** True only when the matter is explicitly named/numbered in the source. */
  resolved: boolean;
  confidence?: number;
  quote?: string;
}

export type DateKind = 'event' | 'deadline' | 'filed' | 'hearing' | 'follow_up' | 'other';
export type DatePrecision = 'day' | 'month' | 'year' | 'unknown';

export interface ExtractedDate {
  /** ISO date when resolvable, otherwise the raw phrase ("Friday", "last week"). */
  date?: string;
  raw: string;
  kind: DateKind;
  precision: DatePrecision;
  quote?: string;
}

export interface ExtractedEvent {
  description: string;
  date?: string;
  /** True when the event is only asserted by a party (e.g. "he says building started"). */
  alleged: boolean;
  quote?: string;
}

export interface ExtractedFact {
  text: string;
  established: boolean;
  quote?: string;
}

export interface ExtractedAllegation {
  text: string;
  /** Who asserts it, when stated ("client", "opposing counsel"). */
  assertedBy?: string;
  quote?: string;
}

export interface ExtractedEvidence {
  description: string;
  status: 'mentioned' | 'expected' | 'received' | 'filed';
  quote?: string;
}

export interface ExtractedDocument {
  description: string;
  status: 'mentioned' | 'expected' | 'received' | 'drafted';
  quote?: string;
}

export interface ExtractedAction {
  action: string;
  /** The party the lawyer is asked to act for, when stated. */
  forParty?: string;
  confidence?: number;
  quote?: string;
}

export interface ExtractedRelationship {
  from: string;
  to: string;
  relation: string;
}

export interface ExtractedChronologyEntry {
  date?: string;
  event: string;
  alleged?: boolean;
}

export interface AloaExtraction {
  schemaVersion: typeof ALOA_EXTRACTION_SCHEMA_VERSION;
  source: {
    interface: AloaInterface;
    /** Capture id (Vox/Court) or message id (Ask), when known. */
    ref?: string;
    capturedAt?: string;
  };
  summary: string;
  people: ExtractedPerson[];
  organisations: ExtractedOrganisation[];
  matters: ExtractedMatter[];
  dates: ExtractedDate[];
  events: ExtractedEvent[];
  /** What has been independently established. */
  facts: ExtractedFact[];
  /** What a party says happened — never merged into facts. */
  allegations: ExtractedAllegation[];
  legalIssues: string[];
  evidence: ExtractedEvidence[];
  documents: ExtractedDocument[];
  /** What the lawyer is being asked to do. */
  requestedActions: ExtractedAction[];
  /** What the lawyer has already done. */
  actionsTaken: string[];
  /** What the assistant recommends (clearly separate from instructions). */
  recommendations: string[];
  nextSteps: string[];
  missingInformation: string[];
  uncertainties: string[];
  relationships: ExtractedRelationship[];
  chronology: ExtractedChronologyEntry[];
}

export function emptyExtraction(source: AloaExtraction['source']): AloaExtraction {
  return {
    schemaVersion: ALOA_EXTRACTION_SCHEMA_VERSION,
    source,
    summary: '',
    people: [],
    organisations: [],
    matters: [],
    dates: [],
    events: [],
    facts: [],
    allegations: [],
    legalIssues: [],
    evidence: [],
    documents: [],
    requestedActions: [],
    actionsTaken: [],
    recommendations: [],
    nextSteps: [],
    missingInformation: [],
    uncertainties: [],
    relationships: [],
    chronology: [],
  };
}

// ─── Validation ────────────────────────────────────────────────────────────

export interface ValidationResult {
  ok: boolean;
  value?: AloaExtraction;
  errors: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : undefined;
const bool = (v: unknown): boolean => v === true;

function arr<T>(v: unknown, map: (item: unknown) => T | null): T[] {
  if (!Array.isArray(v)) return [];
  const out: T[] = [];
  for (const item of v) {
    const mapped = map(item);
    if (mapped) out.push(mapped);
  }
  return out;
}

function strings(v: unknown): string[] {
  return arr(v, (item) => (typeof item === 'string' && item.trim() ? item.trim() : null));
}

function mention(v: unknown): MentionKind {
  return v === 'established' || v === 'alleged' ? v : 'unknown';
}

function dateKind(v: unknown): DateKind {
  const allowed: DateKind[] = ['event', 'deadline', 'filed', 'hearing', 'follow_up', 'other'];
  return allowed.includes(v as DateKind) ? (v as DateKind) : 'other';
}

function datePrecision(v: unknown): DatePrecision {
  const allowed: DatePrecision[] = ['day', 'month', 'year', 'unknown'];
  return allowed.includes(v as DatePrecision) ? (v as DatePrecision) : 'unknown';
}

function personRole(v: unknown): ExtractedPerson['role'] {
  const allowed: ExtractedPerson['role'][] = ['client', 'opposing_party', 'counsel', 'judge', 'witness', 'other'];
  return allowed.includes(v as ExtractedPerson['role']) ? (v as ExtractedPerson['role']) : 'other';
}

function evidenceStatus(v: unknown): ExtractedEvidence['status'] {
  const allowed: ExtractedEvidence['status'][] = ['mentioned', 'expected', 'received', 'filed'];
  return allowed.includes(v as ExtractedEvidence['status']) ? (v as ExtractedEvidence['status']) : 'mentioned';
}

function documentStatus(v: unknown): ExtractedDocument['status'] {
  const allowed: ExtractedDocument['status'][] = ['mentioned', 'expected', 'received', 'drafted'];
  return allowed.includes(v as ExtractedDocument['status']) ? (v as ExtractedDocument['status']) : 'mentioned';
}

/**
 * Validate an untrusted object (usually parsed model JSON) into a safe
 * extraction. Unknown keys are dropped, wrong types are coerced or dropped,
 * and confidence is clamped to [0,1]. A structurally invalid input returns
 * ok:false with every error — callers fall back to an empty extraction.
 */
export function validateExtraction(raw: unknown, source: AloaExtraction['source']): ValidationResult {
  const errors: string[] = [];
  if (!isObj(raw)) return { ok: false, errors: ['extraction is not an object'] };

  const out = emptyExtraction(source);
  out.summary = str(raw.summary);

  out.people = arr(raw.people, (p) => {
    if (!isObj(p)) return null;
    const name = str(p.name);
    if (!name) return null;
    return {
      name,
      role: personRole(p.role),
      mention: mention(p.mention),
      represented: str(p.represented) || undefined,
      confidence: num(p.confidence),
      quote: str(p.quote) || undefined,
    };
  });

  out.organisations = arr(raw.organisations, (o) => {
    if (!isObj(o)) return null;
    const name = str(o.name);
    if (!name) return null;
    const kind = o.kind;
    return {
      name,
      kind:
        kind === 'firm' || kind === 'court' || kind === 'company' || kind === 'agency' ? kind : undefined,
      mention: mention(o.mention),
      quote: str(o.quote) || undefined,
    };
  });

  out.matters = arr(raw.matters, (m) => {
    if (!isObj(m)) return null;
    const reference = str(m.reference);
    const suitNumber = str(m.suitNumber);
    if (!reference && !suitNumber) return null;
    return {
      reference: reference || undefined,
      suitNumber: suitNumber || undefined,
      court: str(m.court) || undefined,
      jurisdiction: str(m.jurisdiction) || undefined,
      resolved: bool(m.resolved),
      confidence: num(m.confidence),
      quote: str(m.quote) || undefined,
    };
  });

  out.dates = arr(raw.dates, (d) => {
    if (!isObj(d)) return null;
    const rawText = str(d.raw) || str(d.date);
    if (!rawText) return null;
    return {
      date: str(d.date) || undefined,
      raw: rawText,
      kind: dateKind(d.kind),
      precision: datePrecision(d.precision),
      quote: str(d.quote) || undefined,
    };
  });

  out.events = arr(raw.events, (e) => {
    if (!isObj(e)) return null;
    const description = str(e.description);
    if (!description) return null;
    return {
      description,
      date: str(e.date) || undefined,
      alleged: bool(e.alleged),
      quote: str(e.quote) || undefined,
    };
  });

  out.facts = arr(raw.facts, (f) => {
    const text = isObj(f) ? str(f.text) : str(f);
    if (!text) return null;
    return {
      text,
      established: isObj(f) ? bool(f.established) : true,
      quote: isObj(f) ? str(f.quote) || undefined : undefined,
    };
  });

  out.allegations = arr(raw.allegations, (a) => {
    const text = isObj(a) ? str(a.text) : str(a);
    if (!text) return null;
    return {
      text,
      assertedBy: isObj(a) ? str(a.assertedBy) || undefined : undefined,
      quote: isObj(a) ? str(a.quote) || undefined : undefined,
    };
  });

  out.legalIssues = strings(raw.legalIssues);

  out.evidence = arr(raw.evidence, (e) => {
    if (!isObj(e)) return null;
    const description = str(e.description);
    if (!description) return null;
    return {
      description,
      status: evidenceStatus(e.status),
      quote: str(e.quote) || undefined,
    };
  });

  out.documents = arr(raw.documents, (d) => {
    if (!isObj(d)) return null;
    const description = str(d.description);
    if (!description) return null;
    return {
      description,
      status: documentStatus(d.status),
      quote: str(d.quote) || undefined,
    };
  });

  out.requestedActions = arr(raw.requestedActions, (a) => {
    if (!isObj(a)) return null;
    const action = str(a.action);
    if (!action) return null;
    return {
      action,
      forParty: str(a.forParty) || undefined,
      confidence: num(a.confidence),
      quote: str(a.quote) || undefined,
    };
  });

  out.actionsTaken = strings(raw.actionsTaken);
  out.recommendations = strings(raw.recommendations);
  out.nextSteps = strings(raw.nextSteps);
  out.missingInformation = strings(raw.missingInformation);
  out.uncertainties = strings(raw.uncertainties);

  out.relationships = arr(raw.relationships, (r) => {
    if (!isObj(r)) return null;
    const from = str(r.from);
    const to = str(r.to);
    const relation = str(r.relation);
    if (!from || !to || !relation) return null;
    return { from, to, relation };
  });

  out.chronology = arr(raw.chronology, (c) => {
    if (!isObj(c)) return null;
    const event = str(c.event);
    if (!event) return null;
    return { date: str(c.date) || undefined, event, alleged: bool(c.alleged) };
  });

  if (!out.summary) errors.push('summary missing');
  return { ok: true, value: out, errors };
}

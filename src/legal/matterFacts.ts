/**
 * src/legal/matterFacts.ts — Pure Matter Facts Ledger Engine for VEGA (P4).
 *
 * Implements:
 *   1. Structured fact model with provenance, evidential status, and lifecycle:
 *      UNREVIEWED | EXTRACTED | REQUIRES_CONFIRMATION | VERIFIED |
 *      DISPUTED | CORRECTED | SUPERSEDED | REJECTED
 *   2. Non-destructive verification, dispute, correction, and supersession
 *      (original transcript/record is never overwritten).
 *   3. Progressive intelligent dictation & text extraction (splits multi-source
 *      dictation into separate candidate assertions, detects date/amount
 *      contradictions, computes deterministic dedupeKeys).
 *   4. Entity resolution against existing matter parties & contacts without
 *      blindly merging distinct people who share a name.
 *   5. Chronology generator preserving exact, approximate, range, unknown,
 *      and conflicting dates.
 *   6. DraftPro context assembly: only VERIFIED/admitted facts enter
 *      establishedFacts; DISPUTED facts are attributed to their source;
 *      unverified assertions never enter silently as established facts.
 *
 * Zero Convex/React/LLM imports — unit-testable under Vitest & Node.
 */

export type FactCategory =
  | 'commencement'
  | 'agreement'
  | 'possession'
  | 'payment'
  | 'party_identity'
  | 'property_detail'
  | 'procedural_event'
  | 'deadline_trigger'
  | 'allegation'
  | 'admission'
  | 'other';

export type FactSourceType =
  | 'client_instruction'
  | 'client_correspondence'
  | 'opposing_correspondence'
  | 'contract_agreement'
  | 'court_process'
  | 'affidavit'
  | 'witness_statement'
  | 'documentary_exhibit'
  | 'attendance_note'
  | 'meeting_note'
  | 'counsel_observation'
  | 'external_research'
  | 'ai_extraction'
  | 'dictation';

export type FactStatus =
  | 'UNREVIEWED'
  | 'EXTRACTED'
  | 'REQUIRES_CONFIRMATION'
  | 'VERIFIED'
  | 'DISPUTED'
  | 'CORRECTED'
  | 'SUPERSEDED'
  | 'REJECTED';

export type EvidentialStatus =
  | 'unverified_assertion'
  | 'source_verified'
  | 'admitted'
  | 'contested';

export type DatePrecision = 'exact' | 'approximate' | 'range' | 'unknown';

export interface FactProvenanceLink {
  sourceType: FactSourceType;
  sourceRef: string;
  sourceDocumentId?: string | null;
  sourceDocumentVersion?: number | null;
  sourcePage?: number | null;
  sourceParagraph?: string | null;
  sourceExcerpt?: string | null;
  sourceConversationId?: string | null;
  capturedAt: string;
}

export interface MatterFactRecord {
  id: string;
  matterId: string;
  firmId: string;
  category: FactCategory;
  statement: string;
  structuredValue?: {
    amountNaira?: number | null;
    dateISO?: string | null;
    dateEndISO?: string | null;
    datePrecision?: DatePrecision;
    location?: string | null;
    legalRelationship?: string | null;
  } | null;
  entityName?: string | null;
  entityRole?: string | null;
  resolvedContactId?: string | null;
  eventDateISO?: string | null;
  eventDateEndISO?: string | null;
  datePrecision: DatePrecision;
  sourceType: FactSourceType;
  sourceRef: string;
  sourceDocumentId?: string | null;
  sourceDocumentVersion?: number | null;
  sourcePage?: number | null;
  sourceParagraph?: string | null;
  sourceExcerpt?: string | null;
  sourceConversationId?: string | null;
  sourceTranscript?: string | null;
  suppliedBy?: string | null;
  capturedAt: string;
  extractionMethod: 'manual' | 'deterministic_dictation' | 'ai_assisted';
  status: FactStatus;
  evidentialStatus: EvidentialStatus;
  confidence: 'high' | 'medium' | 'low';
  disputed: boolean;
  supersedesFactId?: string | null;
  supersededByFactId?: string | null;
  correctionReason?: string | null;
  contradictsFactIds: string[];
  provenanceLinks: FactProvenanceLink[];
  dedupeKey: string;
  reviewerId?: string | null;
  reviewerName?: string | null;
  reviewedAt?: string | null;
  notes?: string | null;
}

/** Deterministic FNV-1a hex hash for idempotent dedupe keys. */
export function hashFactKey(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function buildFactDedupeKey(matterId: string, sourceRef: string, statement: string): string {
  const norm = `${matterId.trim()}|${sourceRef.trim().toLowerCase()}|${statement.trim().toLowerCase().replace(/\s+/g, ' ')}`;
  return `fact_${hashFactKey(norm)}`;
}

/**
 * Initial status guardrail: AI-extracted and unconfirmed client/dictation
 * assertions NEVER start as VERIFIED.
 */
export function initialStatusForExtraction(
  extractionMethod: MatterFactRecord['extractionMethod'],
  sourceType: FactSourceType,
): { status: FactStatus; evidentialStatus: EvidentialStatus } {
  if (extractionMethod === 'ai_assisted' || sourceType === 'ai_extraction') {
    return { status: 'EXTRACTED', evidentialStatus: 'unverified_assertion' };
  }
  if (extractionMethod === 'deterministic_dictation' || sourceType === 'dictation' || sourceType === 'client_instruction') {
    return { status: 'REQUIRES_CONFIRMATION', evidentialStatus: 'unverified_assertion' };
  }
  if (sourceType === 'opposing_correspondence') {
    return { status: 'UNREVIEWED', evidentialStatus: 'contested' };
  }
  return { status: 'UNREVIEWED', evidentialStatus: 'unverified_assertion' };
}

export function transitionFactVerification(
  fact: MatterFactRecord,
  action: 'verify' | 'reject' | 'dispute' | 'require_confirmation',
  reviewer: { id: string; name: string },
  opts?: { evidentialStatus?: EvidentialStatus; note?: string; atISO?: string },
): MatterFactRecord {
  const now = opts?.atISO || new Date().toISOString();
  if (fact.status === 'SUPERSEDED' || fact.status === 'CORRECTED') {
    throw new Error(`Cannot ${action} a fact that is already ${fact.status}.`);
  }

  let nextStatus: FactStatus = fact.status;
  let nextDisputed = fact.disputed;
  let nextEvidential = opts?.evidentialStatus ?? fact.evidentialStatus;

  if (action === 'verify') {
    nextStatus = 'VERIFIED';
    nextDisputed = false;
    if (nextEvidential === 'unverified_assertion') {
      nextEvidential = 'source_verified';
    }
  } else if (action === 'reject') {
    nextStatus = 'REJECTED';
  } else if (action === 'dispute') {
    nextStatus = 'DISPUTED';
    nextDisputed = true;
    nextEvidential = 'contested';
  } else if (action === 'require_confirmation') {
    nextStatus = 'REQUIRES_CONFIRMATION';
  }

  return {
    ...fact,
    status: nextStatus,
    disputed: nextDisputed,
    evidentialStatus: nextEvidential,
    reviewerId: reviewer.id,
    reviewerName: reviewer.name,
    reviewedAt: now,
    notes: opts?.note ? `${fact.notes ? `${fact.notes} | ` : ''}${opts.note}` : fact.notes,
  };
}

/**
 * Non-destructive correction/supersession: marks the old fact as CORRECTED or
 * SUPERSEDED and returns a new linked fact preserving the original transcript
 * and recording correctionReason.
 */
export function createFactCorrection(
  original: MatterFactRecord,
  replacement: {
    id: string;
    statement: string;
    eventDateISO?: string | null;
    datePrecision?: DatePrecision;
    reason: string;
    reviewer: { id: string; name: string };
    mode?: 'CORRECTED' | 'SUPERSEDED';
    atISO?: string;
  },
): { updatedOriginal: MatterFactRecord; newFact: MatterFactRecord } {
  if (!replacement.reason || !replacement.reason.trim()) {
    throw new Error('Correction reason is required to preserve audit history.');
  }
  const now = replacement.atISO || new Date().toISOString();
  const mode = replacement.mode || 'CORRECTED';

  const updatedOriginal: MatterFactRecord = {
    ...original,
    status: mode,
    supersededByFactId: replacement.id,
    correctionReason: replacement.reason.trim(),
    reviewerId: replacement.reviewer.id,
    reviewerName: replacement.reviewer.name,
    reviewedAt: now,
  };

  const newFact: MatterFactRecord = {
    ...original,
    id: replacement.id,
    statement: replacement.statement.trim(),
    eventDateISO: replacement.eventDateISO !== undefined ? replacement.eventDateISO : original.eventDateISO,
    datePrecision: replacement.datePrecision ?? original.datePrecision,
    status: 'REQUIRES_CONFIRMATION',
    supersedesFactId: original.id,
    supersededByFactId: null,
    correctionReason: replacement.reason.trim(),
    dedupeKey: buildFactDedupeKey(original.matterId, original.sourceRef, replacement.statement),
    reviewerId: replacement.reviewer.id,
    reviewerName: replacement.reviewer.name,
    reviewedAt: now,
  };

  return { updatedOriginal, newFact };
}

// ─── Progressive Dictation & Text Fact Extraction ───────────────────────────

const MONTH_MAP: Record<string, string> = {
  january: '01', jan: '01',
  february: '02', feb: '02',
  march: '03', mar: '03',
  april: '04', apr: '04',
  may: '05',
  june: '06', jun: '06',
  july: '07', jul: '07',
  august: '08', aug: '08',
  september: '09', sep: '09', sept: '09',
  october: '10', oct: '10',
  november: '11', nov: '11',
  december: '12', dec: '12',
};

export function extractDateInfo(text: string): {
  dateISO: string | null;
  precision: DatePrecision;
} {
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(text);
  if (iso) return { dateISO: iso[1], precision: 'exact' };

  const dmy = /\b(\d{1,2})\s+(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)\s+(\d{4})\b/i.exec(text);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = MONTH_MAP[dmy[2].toLowerCase()];
    return { dateISO: `${dmy[3]}-${month}-${day}`, precision: 'exact' };
  }

  const my = /\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)\s+(\d{4})\b/i.exec(text);
  if (my) {
    const month = MONTH_MAP[my[1].toLowerCase()];
    return { dateISO: `${my[2]}-${month}-01`, precision: 'approximate' };
  }

  const yearOnly = /\b(19\d{2}|20\d{2})\b/.exec(text);
  if (yearOnly) {
    return { dateISO: `${yearOnly[1]}-01-01`, precision: 'approximate' };
  }

  return { dateISO: null, precision: 'unknown' };
}

function detectCategoryFromClause(clause: string): FactCategory {
  const l = clause.toLowerCase();
  if (/\b(commenc|started|began|start date)\b/.test(l)) return 'commencement';
  if (/\b(possession|took possession|vacated|occupied)\b/.test(l)) return 'possession';
  if (/\b(agreement|deed|contract|executed|signed|lease)\b/.test(l)) return 'agreement';
  if (/\b(paid|payment|naira|₦|rent|deposit|transfer)\b/.test(l)) return 'payment';
  if (/\b(served|filed|adjourned|hearing|order|judgment|notice)\b/.test(l)) return 'procedural_event';
  if (/\b(land|property|plot|flat|lekki|ikeja|premises)\b/.test(l)) return 'property_detail';
  if (/\b(admit|admitted)\b/.test(l)) return 'admission';
  if (/\b(claim|alleg|disput|denied|contest)\b/.test(l)) return 'allegation';
  return 'other';
}

function detectSourceTypeFromClause(clause: string, defaultSource: FactSourceType): FactSourceType {
  const l = clause.toLowerCase();
  if (/\b(agreement|deed|contract|lease)\s+(states|says|provides|records|dated)\b/.test(l) || /\bthe agreement produced\b/.test(l)) {
    return 'contract_agreement';
  }
  if (/\b(opposing|defendant|landlord|respondent)\s+(says|claims|alleges|produced|wrote)\b/.test(l)) {
    return 'opposing_correspondence';
  }
  if (/\b(witness statement|deposed|affidavit)\b/.test(l)) {
    return 'witness_statement';
  }
  if (/\b(client|tenant|claimant)\s+(says|states|instructed|told)\b/.test(l)) {
    return 'client_instruction';
  }
  return defaultSource;
}

export interface CandidateFact {
  category: FactCategory;
  statement: string;
  sourceType: FactSourceType;
  evidentialStatus: EvidentialStatus;
  status: FactStatus;
  eventDateISO: string | null;
  datePrecision: DatePrecision;
  amountNaira: number | null;
  dedupeKey: string;
  possibleContradictionWithIndex: number[];
}

/**
 * Progressively splits natural legal dictation or correspondence into
 * distinct candidate factual assertions without collapsing conflicting accounts
 * into one value, and flags date contradictions across clauses.
 */
export function extractCandidateFactsFromText(input: {
  matterId: string;
  text: string;
  sourceRef: string;
  defaultSourceType?: FactSourceType;
}): CandidateFact[] {
  const raw = (input.text || '').trim();
  if (!raw) return [];

  // Split on sentence boundaries AND contrastive conjunctions (", but ", "; however ", etc.)
  const clauses = raw
    .split(/(?<=[.!?])\s+|,\s+(?=but\b|however\b|whereas\b)/i)
    .map((c) => c.replace(/^(?:but|however|whereas)\s+/i, '').trim())
    .filter((c) => c.length >= 8);

  const defaultSource = input.defaultSourceType || 'dictation';
  const candidates: CandidateFact[] = [];
  const seenKeys = new Set<string>();

  for (const clause of clauses) {
    const dedupeKey = buildFactDedupeKey(input.matterId, input.sourceRef, clause);
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const sourceType = detectSourceTypeFromClause(clause, defaultSource);
    const category = detectCategoryFromClause(clause);
    const dateInfo = extractDateInfo(clause);
    const moneyMatch = /(?:₦|NGN|naira)\s*([\d,]+(?:\.\d{1,2})?)/i.exec(clause) || /([\d,]+)\s*million\s*naira/i.exec(clause);
    const amountNaira = moneyMatch
      ? moneyMatch[0].toLowerCase().includes('million')
        ? Number(moneyMatch[1].replace(/,/g, '')) * 1_000_000
        : Number(moneyMatch[1].replace(/,/g, ''))
      : null;

    const initial = initialStatusForExtraction('deterministic_dictation', sourceType);
    candidates.push({
      category,
      statement: clause,
      sourceType,
      evidentialStatus: sourceType === 'contract_agreement' ? 'source_verified' : initial.evidentialStatus,
      status: initial.status,
      eventDateISO: dateInfo.dateISO,
      datePrecision: dateInfo.precision,
      amountNaira: Number.isFinite(amountNaira) ? amountNaira : null,
      dedupeKey,
      possibleContradictionWithIndex: [],
    });
  }

  // Flag date contradictions within the same batch (e.g. Jan 2022 vs Feb 2022 vs Mar 2022)
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i];
      const b = candidates[j];
      if (a.eventDateISO && b.eventDateISO && a.eventDateISO !== b.eventDateISO) {
        a.possibleContradictionWithIndex.push(j);
        b.possibleContradictionWithIndex.push(i);
      }
    }
  }

  return candidates;
}

// ─── Entity Resolution ──────────────────────────────────────────────────────

export interface MatterEntityCandidate {
  id: string;
  name: string;
  role?: string;
  aliases?: string[];
}

export interface EntityResolutionResult {
  status: 'resolved' | 'ambiguous_review_required' | 'unresolved';
  matchedEntityId: string | null;
  candidateIds: string[];
  note: string;
}

/**
 * Resolves an entity reference against known matter parties/contacts.
 * Never auto-merges two distinct individuals who share a partial/full name.
 */
export function resolveFactEntity(
  entityName: string,
  knownEntities: readonly MatterEntityCandidate[],
): EntityResolutionResult {
  const query = (entityName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!query) {
    return { status: 'unresolved', matchedEntityId: null, candidateIds: [], note: 'No entity name supplied.' };
  }

  const exactMatches = knownEntities.filter((e) => {
    const names = [e.name, ...(e.aliases || [])].map((n) => n.trim().toLowerCase().replace(/\s+/g, ' '));
    return names.includes(query);
  });

  if (exactMatches.length === 1) {
    return {
      status: 'resolved',
      matchedEntityId: exactMatches[0].id,
      candidateIds: [exactMatches[0].id],
      note: `Exact match to ${exactMatches[0].name}.`,
    };
  }
  if (exactMatches.length > 1) {
    return {
      status: 'ambiguous_review_required',
      matchedEntityId: null,
      candidateIds: exactMatches.map((e) => e.id),
      note: `Multiple records share "${entityName}" — human confirmation required before linking.`,
    };
  }

  const partialMatches = knownEntities.filter((e) =>
    e.name.toLowerCase().includes(query) || query.includes(e.name.toLowerCase()),
  );
  if (partialMatches.length >= 1) {
    return {
      status: 'ambiguous_review_required',
      matchedEntityId: null,
      candidateIds: partialMatches.map((e) => e.id),
      note: `Partial name match (${partialMatches.map((p) => p.name).join(', ')}) — review before linking.`,
    };
  }

  return { status: 'unresolved', matchedEntityId: null, candidateIds: [], note: 'No matching matter party or contact.' };
}

// ─── Fact Chronology ────────────────────────────────────────────────────────

export interface ChronologyEntry {
  factId: string;
  sortKey: string;
  dateLabel: string;
  datePrecision: DatePrecision;
  statement: string;
  category: FactCategory;
  sourceType: FactSourceType;
  sourceRef: string;
  status: FactStatus;
  evidentialStatus: EvidentialStatus;
  disputed: boolean;
  hasConflict: boolean;
}

export function buildFactChronology(facts: readonly MatterFactRecord[]): ChronologyEntry[] {
  const active = facts.filter((f) => f.status !== 'REJECTED' && f.status !== 'SUPERSEDED' && f.status !== 'CORRECTED');
  return active
    .map((f) => {
      const sortKey = f.eventDateISO || '9999-99-99';
      const dateLabel =
        f.datePrecision === 'unknown' || !f.eventDateISO
          ? 'Date unknown'
          : f.datePrecision === 'approximate'
            ? `Approx. ${f.eventDateISO.slice(0, 7)}`
            : f.datePrecision === 'range' && f.eventDateEndISO
              ? `${f.eventDateISO} to ${f.eventDateEndISO}`
              : f.eventDateISO;
      return {
        factId: f.id,
        sortKey,
        dateLabel,
        datePrecision: f.datePrecision,
        statement: f.statement,
        category: f.category,
        sourceType: f.sourceType,
        sourceRef: f.sourceRef,
        status: f.status,
        evidentialStatus: f.evidentialStatus,
        disputed: f.disputed,
        hasConflict: f.contradictsFactIds.length > 0 || f.disputed,
      };
    })
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey));
}

// ─── DraftPro Context Assembly ──────────────────────────────────────────────

export interface DraftProFactsContext {
  establishedFacts: Array<{
    factId: string;
    category: FactCategory;
    statement: string;
    eventDateISO: string | null;
    sourceRef: string;
  }>;
  disputedAssertions: Array<{
    factId: string;
    statement: string;
    attributedSource: string;
    sourceRef: string;
  }>;
  unverifiedExcludedCount: number;
  unverifiedWarnings: string[];
}

/**
 * Separates verified facts from disputed and unverified assertions so
 * DraftPro never silently drafts unverified/disputed statements as settled fact.
 */
export function assembleDraftProFactsContext(facts: readonly MatterFactRecord[]): DraftProFactsContext {
  const establishedFacts: DraftProFactsContext['establishedFacts'] = [];
  const disputedAssertions: DraftProFactsContext['disputedAssertions'] = [];
  const unverifiedWarnings: string[] = [];
  let unverifiedExcludedCount = 0;

  for (const f of facts) {
    if (f.status === 'REJECTED' || f.status === 'SUPERSEDED' || f.status === 'CORRECTED') continue;
    if (f.status === 'VERIFIED' || f.evidentialStatus === 'admitted') {
      establishedFacts.push({
        factId: f.id,
        category: f.category,
        statement: f.statement,
        eventDateISO: f.eventDateISO ?? null,
        sourceRef: f.sourceRef,
      });
    } else if (f.status === 'DISPUTED' || f.disputed || f.evidentialStatus === 'contested') {
      disputedAssertions.push({
        factId: f.id,
        statement: f.statement,
        attributedSource: `${f.sourceType} (${f.sourceRef})`,
        sourceRef: f.sourceRef,
      });
    } else {
      unverifiedExcludedCount++;
      unverifiedWarnings.push(`Unverified fact excluded from established facts: "${f.statement.slice(0, 80)}" (${f.status})`);
    }
  }

  return {
    establishedFacts,
    disputedAssertions,
    unverifiedExcludedCount,
    unverifiedWarnings,
  };
}

import { describe, it, expect } from 'vitest';
import {
  assembleDraftProFactsContext,
  buildFactChronology,
  buildFactDedupeKey,
  createFactCorrection,
  extractCandidateFactsFromText,
  initialStatusForExtraction,
  resolveFactEntity,
  transitionFactVerification,
  type MatterFactRecord,
} from '../../src/legal/matterFacts';
import { hydrate } from '../../src/legal/drafting/hydrate';
import { ASSISTANT_ENGINE_ACCESS } from '../../src/constants/loadPrompts';
import { buildToolDeclarations } from '../../src/services/geminiService';

function makeFact(overrides: Partial<MatterFactRecord> = {}): MatterFactRecord {
  return {
    id: overrides.id || 'fact_1',
    matterId: 'matter_1',
    firmId: 'firm_1',
    category: 'commencement',
    statement: 'Tenancy commenced on 1 January 2022',
    datePrecision: 'exact',
    eventDateISO: '2022-01-01',
    sourceType: 'client_instruction',
    sourceRef: 'Client intake call',
    capturedAt: '2026-12-29T10:00:00Z',
    extractionMethod: 'manual',
    status: 'UNREVIEWED',
    evidentialStatus: 'unverified_assertion',
    confidence: 'high',
    disputed: false,
    contradictsFactIds: [],
    provenanceLinks: [
      { sourceType: 'client_instruction', sourceRef: 'Client intake call', capturedAt: '2026-12-29T10:00:00Z' },
    ],
    dedupeKey: 'fact_key_1',
    ...overrides,
  };
}

describe('P4 Matter Facts Ledger — Lifecycle, Provenance & Non-Destructive History', () => {
  it('never marks AI-extracted or client-dictated facts VERIFIED automatically', () => {
    expect(initialStatusForExtraction('ai_assisted', 'ai_extraction').status).toBe('EXTRACTED');
    expect(initialStatusForExtraction('deterministic_dictation', 'dictation').status).toBe('REQUIRES_CONFIRMATION');
    expect(initialStatusForExtraction('manual', 'opposing_correspondence').evidentialStatus).toBe('contested');
  });

  it('supports verification, dispute marking, rejection, and blocks edits on superseded facts', () => {
    const reviewer = { id: 'u1', name: 'Chigozie Ubah' };
    const f = makeFact();
    const verified = transitionFactVerification(f, 'verify', reviewer);
    expect(verified.status).toBe('VERIFIED');
    expect(verified.evidentialStatus).toBe('source_verified');

    const disputed = transitionFactVerification(verified, 'dispute', reviewer, { note: 'Opposing counsel denies commencement date' });
    expect(disputed.status).toBe('DISPUTED');
    expect(disputed.disputed).toBe(true);
    expect(disputed.evidentialStatus).toBe('contested');

    const rejected = transitionFactVerification(makeFact({ id: 'f2' }), 'reject', reviewer);
    expect(rejected.status).toBe('REJECTED');
  });

  it('preserves original record and transcript on non-destructive correction/supersession', () => {
    const original = makeFact({
      id: 'f_orig',
      sourceTranscript: 'Client said January 2022',
      status: 'VERIFIED',
    });
    const { updatedOriginal, newFact } = createFactCorrection(original, {
      id: 'f_new',
      statement: 'Tenancy commenced on 15 February 2022 per signed agreement',
      eventDateISO: '2022-02-15',
      reason: 'Confirmed against executed tenancy agreement page 2',
      reviewer: { id: 'u1', name: 'Counsel' },
    });

    expect(updatedOriginal.status).toBe('CORRECTED');
    expect(updatedOriginal.supersededByFactId).toBe('f_new');
    expect(newFact.supersedesFactId).toBe('f_orig');
    expect(newFact.sourceTranscript).toBe('Client said January 2022');
    expect(newFact.status).toBe('REQUIRES_CONFIRMATION');
    expect(() => transitionFactVerification(updatedOriginal, 'verify', { id: 'u1', name: 'Counsel' })).toThrow(/already CORRECTED/);
  });

  it('produces deterministic dedupeKeys for idempotent extraction', () => {
    const k1 = buildFactDedupeKey('m1', 'Tenancy Agreement p.2', 'Tenancy   started  15 Feb 2022');
    const k2 = buildFactDedupeKey('m1', 'tenancy agreement p.2', 'tenancy started 15 feb 2022');
    expect(k1).toBe(k2);
  });
});

describe('P4 Intelligent Dictation & Progressive Extraction', () => {
  it('splits multi-source dictation into 3 distinct assertions and flags date contradictions', () => {
    const transcript =
      'Client says the tenancy started in January 2022, but the agreement produced by the landlord states February 2022. The tenant says possession was actually given in March 2022.';
    const candidates = extractCandidateFactsFromText({
      matterId: 'm_lagos_1',
      text: transcript,
      sourceRef: 'Voice intake 29 Dec',
    });

    expect(candidates).toHaveLength(3);
    expect(candidates[0].sourceType).toBe('client_instruction');
    expect(candidates[0].eventDateISO).toBe('2022-01-01');
    expect(candidates[0].datePrecision).toBe('approximate');

    expect(candidates[1].sourceType).toBe('contract_agreement');
    expect(candidates[1].eventDateISO).toBe('2022-02-01');
    expect(candidates[1].evidentialStatus).toBe('source_verified');

    expect(candidates[2].category).toBe('possession');
    expect(candidates[2].eventDateISO).toBe('2022-03-01');

    // All three conflicting dates cross-flagged
    expect(candidates[0].possibleContradictionWithIndex).toContain(1);
    expect(candidates[1].possibleContradictionWithIndex).toContain(2);
  });
});

describe('P4 Entity Resolution, Chronology & DraftPro Integration', () => {
  it('resolves exact entities and flags ambiguous shared names without blind merging', () => {
    const entities = [
      { id: 'c1', name: 'Chinedu Okafor', role: 'Client' },
      { id: 'c2', name: 'Emeka Nwosu', role: 'Defendant' },
      { id: 'c3', name: 'Emeka Nwosu', role: 'Witness' },
    ];
    expect(resolveFactEntity('Chinedu Okafor', entities).status).toBe('resolved');
    expect(resolveFactEntity('Emeka Nwosu', entities).status).toBe('ambiguous_review_required');
    expect(resolveFactEntity('Unknown Person', entities).status).toBe('unresolved');
  });

  it('builds chronology preserving exact, approximate, unknown, and conflicting dates', () => {
    const facts = [
      makeFact({ id: 'f_unknown', eventDateISO: null, datePrecision: 'unknown', statement: 'Original receipt misplaced' }),
      makeFact({ id: 'f_approx', eventDateISO: '2022-03-01', datePrecision: 'approximate', statement: 'Possession taken March 2022' }),
      makeFact({ id: 'f_exact', eventDateISO: '2022-01-15', datePrecision: 'exact', statement: 'Agreement executed', disputed: true }),
      makeFact({ id: 'f_rej', status: 'REJECTED', eventDateISO: '2021-01-01' }),
    ];
    const chrono = buildFactChronology(facts);
    expect(chrono.map((c) => c.factId)).toEqual(['f_exact', 'f_approx', 'f_unknown']);
    expect(chrono[0].dateLabel).toBe('2022-01-15');
    expect(chrono[0].hasConflict).toBe(true);
    expect(chrono[1].dateLabel).toBe('Approx. 2022-03');
    expect(chrono[2].dateLabel).toBe('Date unknown');
  });

  it('isolates VERIFIED facts from DISPUTED and UNVERIFIED facts in DraftPro hydrate()', () => {
    const matterFacts: MatterFactRecord[] = [
      makeFact({ id: 'v1', status: 'VERIFIED', statement: 'Purchase price of 18 million Naira paid' }),
      makeFact({ id: 'd1', status: 'DISPUTED', disputed: true, evidentialStatus: 'contested', statement: 'Claimant took possession in January 2022' }),
      makeFact({ id: 'u1', status: 'EXTRACTED', statement: 'Witness saw fence erected' }),
    ];

    const ctx = assembleDraftProFactsContext(matterFacts);
    expect(ctx.establishedFacts).toHaveLength(1);
    expect(ctx.establishedFacts[0].factId).toBe('v1');
    expect(ctx.disputedAssertions).toHaveLength(1);
    expect(ctx.disputedAssertions[0].factId).toBe('d1');
    expect(ctx.unverifiedExcludedCount).toBe(1);

    const hydrated = hydrate({
      blueprint: {
        documents: [{ documentType: 'statement_of_claim', documentCategory: 'litigation_process', order: 1 }],
        matchedMatterId: 'matter_1',
        matchConfidence: 0.95,
        matchAlternatives: [],
        dictated: {
          reliefs: [],
          groundsOrFacts: [],
          amounts: [],
          periods: [],
          dates: [],
          namedPeople: [],
          specialInstructions: [],
        },
        missingCriticalFields: [],
        rawTranscript: '',
      },
      matter: { id: 'matter_1', title: 'Okafor v Nwosu', court: 'High Court of Lagos State' },
      matterFacts,
    });
    expect(hydrated.factsContext?.establishedFacts).toHaveLength(1);
    expect(hydrated.factsContext?.unverifiedExcludedCount).toBe(1);
  });

  it('gates extract_matter_facts strictly to ALOA (forbidden on ARIA)', () => {
    expect(ASSISTANT_ENGINE_ACCESS.aloa.engines).toContain('src/legal/matterFacts.ts');
    expect(ASSISTANT_ENGINE_ACCESS.aria.forbidden).toContain('src/legal/matterFacts.ts');
    expect(buildToolDeclarations('aloa').map((t) => t.name)).toContain('extract_matter_facts');
    expect(buildToolDeclarations('aria').map((t) => t.name)).not.toContain('extract_matter_facts');
  });
});

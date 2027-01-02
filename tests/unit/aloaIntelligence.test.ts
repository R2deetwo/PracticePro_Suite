/**
 * aloaIntelligence — the shared Ask/Vox/Court context engine.
 *
 * Pins the mandate's non-negotiables:
 *   1. Seven-tier adaptive routing is deterministic and consequential
 *      (high-stakes beats research beats drafting…).
 *   2. The extraction schema is validated: an allegation can never become a
 *      fact, confidence is clamped, unknown keys are dropped.
 *   3. A broken model response degrades to an EMPTY extraction — never a
 *      crash, never invented entities.
 *   4. Input normalisation preserves the original content verbatim and stamps
 *      the source interface, so provenance survives.
 */
import { describe, it, expect } from 'vitest';
import {
  classifyRequest,
  escalateTier,
  routingFor,
  validateExtraction,
  emptyExtraction,
  extractLegalContext,
  normalizeInput,
  parseExtractionJson,
  formatExtractionForPrompt,
  ALOA_EXTRACTION_SCHEMA_VERSION,
} from '../../src/services/aloaIntelligence';

describe('classifyRequest — seven-tier adaptive routing', () => {
  it('routes a greeting to SIMPLE', () => {
    expect(classifyRequest('Hello').tier).toBe('SIMPLE');
  });

  it('routes a basic definition to SIMPLE', () => {
    expect(classifyRequest('What is contempt of court?').tier).toBe('SIMPLE');
  });

  it('routes a plain informational question to STANDARD', () => {
    expect(classifyRequest('How do I register a company in Nigeria?').tier).toBe('STANDARD');
  });

  it('routes a matter-specific question to CONTEXTUAL', () => {
    const c = classifyRequest('What is the position on our client\u2019s matter?');
    expect(c.tier).toBe('CONTEXTUAL');
    expect(c.signals).toContain('matter reference');
  });

  it('routes injected matter context to CONTEXTUAL even for short text', () => {
    expect(classifyRequest('Summarise this.', { hasMatterContext: true }).tier).toBe('CONTEXTUAL');
  });

  it('routes legal analysis to ANALYTICAL', () => {
    expect(classifyRequest('Analyse the merits of the appeal').tier).toBe('ANALYTICAL');
  });

  it('routes authority research to RESEARCH', () => {
    expect(classifyRequest('Find the case law on adverse possession in Nigeria').tier).toBe('RESEARCH');
  });

  it('routes document drafting to DRAFTING', () => {
    expect(classifyRequest('Draft a letter before action to the contractor').tier).toBe('DRAFTING');
  });

  it('routes an urgent filing instruction to HIGH_STAKES even when short', () => {
    const c = classifyRequest('The hearing is tomorrow \u2014 draft the stay application');
    expect(c.tier).toBe('HIGH_STAKES');
    expect(c.signals).toContain('high-stakes language');
  });

  it('escalates one tier at a time and records where it came from', () => {
    const up = escalateTier('SIMPLE', 'retrieval surfaced a limitation defence');
    expect(up.tier).toBe('STANDARD');
    expect(up.escalatedFrom).toBe('SIMPLE');
    expect(escalateTier('HIGH_STAKES', 'already maxed').tier).toBe('HIGH_STAKES');
  });

  it('routes tiers to the documented execution policy', () => {
    expect(routingFor('SIMPLE')).toMatchObject({ model: 'flash', retrieval: 'none' });
    expect(routingFor('CONTEXTUAL')).toMatchObject({ retrieval: 'required' });
    // OWNER BRIEF §4 (2026-12-30): RESEARCH routes to the RESEARCH capability
    // (retrieval hierarchy: corpus → decomposed web), not plain 'pro' — the
    // old collapse silently skipped external research for Auto turns.
    expect(routingFor('RESEARCH')).toMatchObject({ model: 'research', verifySources: true });
    expect(routingFor('HIGH_STAKES')).toMatchObject({ model: 'pro', verifySources: true });
    expect(routingFor('HIGH_STAKES').budgetMs).toBeGreaterThan(routingFor('SIMPLE').budgetMs);
  });
});

describe('validateExtraction — facts, allegations and invention guards', () => {
  const source = { interface: 'ask' as const, ref: 'm1' };

  it('keeps a client allegation out of established facts', () => {
    const result = validateExtraction(
      {
        schemaVersion: 1,
        summary: 'Consultation about land',
        people: [{ name: 'Emeka', role: 'client', mention: 'alleged' }],
        allegations: [{ text: 'The contractor started building', assertedBy: 'client' }],
        facts: [],
        missingInformation: ['suit number'],
      },
      source
    );
    expect(result.ok).toBe(true);
    expect(result.value!.allegations).toHaveLength(1);
    expect(result.value!.facts).toHaveLength(0);
    expect(result.value!.people[0].mention).toBe('alleged');
  });

  it('drops unknown keys instead of trusting them', () => {
    const result = validateExtraction(
      { summary: 'x', people: [], hallucinatedVerdict: 'guilty' },
      source
    );
    expect(result.ok).toBe(true);
    expect((result.value as any).hallucinatedVerdict).toBeUndefined();
  });

  it('clamps confidence to [0,1] and coerces wrong types', () => {
    const result = validateExtraction(
      {
        summary: 'x',
        people: [{ name: 'Ada', role: 'counsel', mention: 'established', confidence: 7 }],
        legalIssues: 'not-an-array',
      },
      source
    );
    expect(result.value!.people[0].confidence).toBe(1);
    expect(result.value!.legalIssues).toEqual([]);
  });

  it('rejects a non-object payload', () => {
    expect(validateExtraction('nope', source).ok).toBe(false);
    expect(validateExtraction(null, source).ok).toBe(false);
  });

  it('never invents entities for empty categories', () => {
    const empty = emptyExtraction(source);
    expect(empty.people).toEqual([]);
    expect(empty.missingInformation).toEqual([]);
    expect(empty.schemaVersion).toBe(ALOA_EXTRACTION_SCHEMA_VERSION);
  });
});

describe('extractLegalContext — provider-agnostic and failure-safe', () => {
  const input = normalizeInput('ask', 'I met the client yesterday. He says the contractor has started building on the disputed land.', {
    ref: 'msg-1',
    capturedAt: '2026-12-29T09:00:00.000Z',
  });

  it('normalises input without rewriting the content', () => {
    expect(input.interface).toBe('ask');
    expect(input.ref).toBe('msg-1');
    expect(input.content).toContain('disputed land');
  });

  it('parses a fenced JSON response into a validated extraction', async () => {
    const result = await extractLegalContext(input, {
      complete: async () =>
        '```json\n' +
        JSON.stringify({
          summary: 'Client consultation about competing land claims',
          people: [{ name: 'Client', role: 'client', mention: 'established' }],
          events: [{ description: 'Construction started on disputed land', alleged: true }],
          allegations: [{ text: 'The contractor started building', assertedBy: 'client' }],
          requestedActions: [{ action: 'Investigate ownership claims and advise' }],
          missingInformation: ['Property identification', 'Parties', 'Title documents'],
        }) +
        '\n```',
    });
    expect(result.ok).toBe(true);
    expect(result.extraction.requestedActions[0].action).toMatch(/investigate/i);
    expect(result.extraction.allegations).toHaveLength(1);
    expect(result.extraction.missingInformation.length).toBeGreaterThanOrEqual(3);
  });

  it('degrades to an empty extraction when the response is not JSON', async () => {
    const result = await extractLegalContext(input, { complete: async () => 'Sorry, I cannot help.' });
    expect(result.ok).toBe(false);
    expect(result.parseError).toBeTruthy();
    expect(result.extraction.people).toEqual([]);
    expect(result.extraction.requestedActions).toEqual([]);
  });

  it('degrades cleanly when the completion throws', async () => {
    const result = await extractLegalContext(input, {
      complete: async () => {
        throw new Error('provider down');
      },
    });
    expect(result.ok).toBe(false);
    expect(result.parseError).toMatch(/provider down/);
  });

  it('does not call the provider for empty input', async () => {
    let called = false;
    const result = await extractLegalContext(normalizeInput('vox', '   '), {
      complete: async () => {
        called = true;
        return '{}';
      },
    });
    expect(called).toBe(false);
    expect(result.ok).toBe(false);
  });

  it('parses JSON embedded in prose', () => {
    const parsed = parseExtractionJson('Here it is: {"summary":"ok","people":[]} done');
    expect(parsed).toMatchObject({ summary: 'ok' });
  });

  it('formats an extraction with allegations marked NOT established', () => {
    const text = formatExtractionForPrompt({
      ...emptyExtraction({ interface: 'vox' }),
      summary: 'Consultation',
      allegations: [{ text: 'The contractor started building' }],
      requestedActions: [{ action: 'Investigate' }],
    });
    expect(text).toContain('NOT established');
    expect(text).toContain('Investigate');
  });
});

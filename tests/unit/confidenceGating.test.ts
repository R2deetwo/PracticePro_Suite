/**
 * confidenceGating.test.ts — confidence is gated by execution outcomes
 * ===========================================================================
 * Owner directive §5.2, the mandated regression cases. The text heuristic is
 * unchanged; applyConfidenceOutcomeCaps applies the REAL execution facts as
 * hard caps, so a failed retrieval can never independently produce HIGH and
 * a pure error/empty response can never show a confidence chip.
 */
import { describe, expect, it } from 'vitest';
import {
    assessConfidence,
    applyConfidenceOutcomeCaps,
    type ConfidenceExecutionOutcome,
} from '../../src/utils/aiTrust';

const STATUTORY_ANSWER = `The Tenancy Law of Lagos State 2011 applies to Lekki Phase 1: section 1(3) exempts only Apapa, Ikeja GRA, Ikoyi and Victoria Island [1]. Section 44(1)(b) criminalises attempting to forcibly eject a tenant — a fine not exceeding ₦250,000 or six months' imprisonment [1]. Changing the locks without a court order therefore falls within the prohibition.

## Sources
[1] | statute | Tenancy Law of Lagos State 2011, ss. 1(3), 13, 44 | | Nigeria`;

const HEDGED_ANSWER = 'I think the landlord may perhaps be in the wrong. It seems like the tenant might possibly have a claim, but I am not sure.';

describe('§5.2 the mandated confidence cases', () => {
    it('zero web results do NOT prevent a high-quality corpus-supported answer', () => {
        const a = assessConfidence(STATUTORY_ANSWER, {
            citationMarkers: [1],
            verifiedCitationNumbers: [1],
            hasSourcesBlock: true,
            outcome: { corpusState: 'results', corpusHitCount: 3, webState: 'empty', webResultCount: 0 },
        });
        // The corpus answered the question; the empty web tier is irrelevant.
        expect(a.level).toBe('high');
    });

    it('failed retrieval cannot independently produce HIGH', () => {
        const a = assessConfidence(STATUTORY_ANSWER, {
            outcome: { corpusState: 'unavailable', webState: 'unavailable' },
        });
        expect(a.level).not.toBe('high');
        expect(a.indicators.join(' ')).toContain('both retrieval channels');
    });

    it('both channels empty also caps below HIGH', () => {
        const a = assessConfidence(STATUTORY_ANSWER, {
            outcome: { corpusState: 'empty', corpusHitCount: 0, webState: 'empty', webResultCount: 0 },
        });
        expect(a.score).toBeLessThanOrEqual(55);
        expect(a.level).not.toBe('high');
    });

    it('an empty response cannot produce HIGH (and is flagged for suppression)', () => {
        const a = assessConfidence('', { outcome: { emptyResponse: true } });
        expect(a.level).toBe('low');
        expect(a.score).toBeLessThanOrEqual(20);
        expect(a.indicators.join(' ')).toContain('suppressed');
    });

    it('a pure error card never shows meaningful confidence', () => {
        const a = assessConfidence("**I couldn't complete that request.**", { outcome: { isErrorCard: true } });
        expect(a.level).toBe('low');
        expect(a.score).toBeLessThanOrEqual(20);
    });

    it('a verified statutory answer may receive an appropriate HIGH', () => {
        const a = assessConfidence(STATUTORY_ANSWER, {
            citationMarkers: [1],
            verifiedCitationNumbers: [1],
            hasSourcesBlock: true,
            outcome: { corpusState: 'results', corpusHitCount: 2, webState: 'skipped' },
        });
        expect(a.level).toBe('high');
        expect(a.basis).toBe('execution-gated');
    });

    it('an unverified legal proposition is clearly qualified (LOW on hedged text without authority)', () => {
        const a = assessConfidence(HEDGED_ANSWER, {
            outcome: { corpusState: 'empty', corpusHitCount: 0, webState: 'unavailable' },
        });
        expect(a.level).toBe('low');
    });

    it('tool errors with no successful retrieval cap at MODERATE', () => {
        const a = assessConfidence(STATUTORY_ANSWER, {
            citationMarkers: [1],
            verifiedCitationNumbers: [1],
            outcome: { corpusState: 'empty', corpusHitCount: 0, webState: 'empty', webResultCount: 0, toolErrors: 2 },
        });
        expect(a.level).toBe('moderate');
        expect(a.indicators.join(' ')).toContain('2 tool executions failed');
    });

    it('web failure alone never caps when the corpus answered', () => {
        const outcome: ConfidenceExecutionOutcome = { corpusState: 'results', corpusHitCount: 4, webState: 'timeout' };
        const capped = applyConfidenceOutcomeCaps(85, [], outcome);
        expect(capped.score).toBe(85);
    });

    it('the plain text heuristic is unchanged without an outcome', () => {
        const a = assessConfidence(STATUTORY_ANSWER, {
            citationMarkers: [1],
            verifiedCitationNumbers: [1],
            hasSourcesBlock: true,
        });
        expect(a.level).toBe('high');
        expect(a.basis).toBe('heuristic');
    });

    it('confidence and execution status stay independent but consistent', () => {
        // Same text, different execution outcomes → consistent, different levels.
        const goodRun = assessConfidence(STATUTORY_ANSWER, {
            outcome: { corpusState: 'results', corpusHitCount: 2, webState: 'skipped' },
        });
        const badRun = assessConfidence(STATUTORY_ANSWER, {
            outcome: { corpusState: 'unavailable', webState: 'unavailable' },
        });
        expect(goodRun.level).toBe('high');
        expect(badRun.level).not.toBe('high');
        expect(badRun.score).toBeLessThan(goodRun.score);
    });
});

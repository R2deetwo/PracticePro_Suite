/**
 * retrievalOrchestrator.test.ts — the deterministic retrieval hierarchy
 * ===========================================================================
 * Pins src/assistant/core/retrieval.ts (owner directive §3, 2026-12-27):
 *
 *   §A decomposition      a legal question is broken into INDEPENDENT search
 *                         questions generated from the legal issues — never
 *                         one wholesale mega-query.
 *   §B corpus-first       the internal Nigerian legal corpus runs BEFORE web
 *                         search; a sufficient corpus answer spends NO web
 *                         call.
 *   §C state honesty      empty ≠ failed: zero results is 'empty', an
 *                         unreachable engine is 'unavailable', a deadline is
 *                         'timeout'. An empty result is NEVER a failed ALOA
 *                         execution.
 *   §D independence       one failed web search never cancels its siblings
 *                         or the response (partial retrieval survives).
 *   §E third tier         base legal reasoning is always permitted, with the
 *                         qualification disclosure carried in every
 *                         corpus-miss combination.
 */
import { describe, expect, it } from 'vitest';
import {
    aggregateWebState,
    classifyWebAttempt,
    confidenceOutcomeFromDossier,
    decomposeLegalQueries,
    renderRetrievalDisclosure,
    runRetrievalHierarchy,
} from '../../src/assistant/core/retrieval';

const LAGOS_QUESTION =
    'Is it legal for my landlord in Lekki Phase 1, Lagos to change the locks without a court order under the Lagos Tenancy Law 2011 section 44?';

describe('§A decomposeLegalQueries — independent issues, never a mega-query', () => {
    it('splits the Lagos tenancy question into multiple focused queries', () => {
        const queries = decomposeLegalQueries(LAGOS_QUESTION);
        expect(queries.length).toBeGreaterThanOrEqual(3);
        // Every query is SHORTER than the user's own question (no wholesale copy).
        for (const q of queries) {
            expect(q.query.length).toBeLessThan(LAGOS_QUESTION.length);
        }
        // The explicit statutory reference gets its own focused query.
        expect(queries.some(q => /section\s*44/i.test(q.query))).toBe(true);
        // The enactment + jurisdiction applicability query exists (the
        // generalised form of the prompt's "section 1 applicability" example
        // — the exemption/scope question, never scenario-hardcoded).
        expect(queries.some(q => /applicability|scope|exemption/i.test(q.query))).toBe(true);
        expect(queries.some(q => /tenancy law/i.test(q.query) && /lagos/i.test(q.query))).toBe(true);
    });

    it('adds the court-procedure question for remedy-seeking disputes', () => {
        const queries = decomposeLegalQueries(LAGOS_QUESTION);
        expect(queries.some(q => /recovery of premises|court procedure/i.test(q.query))).toBe(true);
    });

    it('never produces the one rigid mega-query shape', () => {
        const queries = decomposeLegalQueries(LAGOS_QUESTION);
        // The triggering defect was ONE query carrying the whole question —
        // including the client narrative. No decomposed query may.
        for (const q of queries) {
            expect(q.query).not.toContain('landlord in Lekki Phase 1, Lagos to change');
        }
    });

    it('degrades to one compact query when nothing decomposes', () => {
        const queries = decomposeLegalQueries('help');
        expect(queries.length).toBe(0);
        // runRetrievalHierarchy falls back to a single truncated question
        // (covered in §D/§E via the hierarchy).
    });

    it('empty input yields no queries', () => {
        expect(decomposeLegalQueries('')).toEqual([]);
    });
});

describe('§C classifyWebAttempt + aggregateWebState — empty is not failure', () => {
    it('zero parsed results from a successful search is EMPTY', () => {
        expect(classifyWebAttempt({ success: true, results: [] })).toBe('empty');
    });

    it('a failed channel (no error detail) is UNAVAILABLE', () => {
        expect(classifyWebAttempt({ success: false, results: [] })).toBe('unavailable');
    });

    it('timeout errors are TIMEOUT', () => {
        expect(classifyWebAttempt(null, new Error('Request timed out'))).toBe('timeout');
        expect(classifyWebAttempt({ success: false, results: [], error: 'TIMEOUT' })).toBe('timeout');
    });

    it('service errors are UNAVAILABLE', () => {
        expect(classifyWebAttempt(null, new Error('SEARCH_HTTP_ERROR'))).toBe('unavailable');
        expect(classifyWebAttempt({ success: false, results: [], error: 'SEARCH_HTTP_ERROR' })).toBe('unavailable');
    });

    it('aggregation: partial when some queries succeed and some fail', () => {
        expect(aggregateWebState([
            { query: 'a', state: 'results', resultCount: 3 },
            { query: 'b', state: 'unavailable', resultCount: 0 },
        ])).toBe('partial');
    });

    it('aggregation: all-timeout is TIMEOUT, all-fail is UNAVAILABLE', () => {
        expect(aggregateWebState([
            { query: 'a', state: 'timeout', resultCount: 0 },
            { query: 'b', state: 'timeout', resultCount: 0 },
        ])).toBe('timeout');
        expect(aggregateWebState([
            { query: 'a', state: 'unavailable', resultCount: 0 },
            { query: 'b', state: 'unavailable', resultCount: 0 },
        ])).toBe('unavailable');
    });

    it('aggregation: all-empty is EMPTY (a successful-but-fruitless tier)', () => {
        expect(aggregateWebState([
            { query: 'a', state: 'empty', resultCount: 0 },
            { query: 'b', state: 'empty', resultCount: 0 },
        ])).toBe('empty');
    });
});

describe('§B corpus-first — the corpus runs first and can spare the web', () => {
    const corpusAnswer = {
        text: '[Tenancy Law of Lagos State 2011 — s. 44: Forcible ejection...] ...',
        hitCount: 3,
    };

    it('a sufficient corpus answer runs NO web search at all', async () => {
        let webCalls = 0;
        const dossier = await runRetrievalHierarchy({
            question: LAGOS_QUESTION,
            searchCorpus: async () => corpusAnswer,
            searchWeb: async () => { webCalls += 1; return { success: true, results: [{ url: 'x' }] }; },
        });
        expect(webCalls).toBe(0);
        expect(dossier.corpus.state).toBe('results');
        expect(dossier.corpus.hitCount).toBe(3);
        expect(dossier.web.attempted).toBe(false);
        expect(dossier.web.state).toBe('skipped');
        expect(dossier.disclosure).toContain('not needed');
    });

    it('an insufficient corpus answer escalates to the web tier', async () => {
        const webQueries: string[] = [];
        const dossier = await runRetrievalHierarchy({
            question: LAGOS_QUESTION,
            searchCorpus: async () => ({ text: '[RULES & FORMS ENGINE: no matching entries...]', hitCount: 0 }),
            searchWeb: async (query) => {
                webQueries.push(query);
                return { success: true, results: [{ title: 'T', url: 'https://x', snippet: 's' }] };
            },
        });
        expect(webQueries.length).toBeGreaterThanOrEqual(2);
        expect(dossier.web.attempted).toBe(true);
        expect(dossier.web.state).toBe('results');
    });
});

describe('§D independence + §E third tier — failure never terminates the answer', () => {
    it('one failed search does not cancel the successful siblings (allSettled semantics)', async () => {
        const dossier = await runRetrievalHierarchy({
            question: LAGOS_QUESTION,
            searchCorpus: async () => ({ text: '', hitCount: 0 }),
            searchWeb: async (query) => {
                if (query.includes('section 44')) throw new Error('proxy died');
                return { success: true, results: [{ title: 'OK', url: 'https://ok', snippet: '' }] };
            },
        });
        expect(dossier.web.state).toBe('partial');
        expect(dossier.web.resultCount).toBeGreaterThan(0);
        const failed = dossier.web.queries.find(q => q.state === 'unavailable');
        expect(failed?.error).toContain('proxy died');
    });

    it('web unavailable: the response still carries a disclosure — the law is NOT unavailable', async () => {
        const dossier = await runRetrievalHierarchy({
            question: LAGOS_QUESTION,
            searchCorpus: async () => ({ text: '', hitCount: 0 }),
            searchWeb: async () => ({ success: false, results: [] }),
        });
        expect(dossier.web.state).toBe('unavailable');
        expect(dossier.disclosure).toContain('tooling outage');
        expect(dossier.disclosure).toContain('NOT');
        expect(dossier.reasoningFallback).toBe(true);
        expect(dossier.disclosure).toContain('verification');
    });

    it('web timeout: disclosed as a timeout, response continues', async () => {
        const dossier = await runRetrievalHierarchy({
            question: LAGOS_QUESTION,
            searchCorpus: async () => ({ text: '', hitCount: 0 }),
            searchWeb: async () => { throw new Error('timed out after 15000ms'); },
        });
        expect(dossier.web.state).toBe('timeout');
        expect(dossier.disclosure).toContain('timed out');
    });

    it('corpus unavailable: web still runs, disclosure stays honest', async () => {
        const dossier = await runRetrievalHierarchy({
            question: LAGOS_QUESTION,
            searchCorpus: async () => { throw new Error('Convex unreachable'); },
            searchWeb: async () => ({ success: true, results: [{ url: 'https://y' }] }),
        });
        expect(dossier.corpus.state).toBe('unavailable');
        expect(dossier.web.state).toBe('results');
        expect(dossier.disclosure).toContain('could not be reached');
    });

    it('everything failed: base reasoning tier remains available and qualified', async () => {
        const dossier = await runRetrievalHierarchy({
            question: LAGOS_QUESTION,
            searchCorpus: async () => { throw new Error('down'); },
            searchWeb: async () => { throw new Error('down'); },
        });
        expect(dossier.reasoningFallback).toBe(true);
        expect(dossier.disclosure).toContain('base legal reasoning');
        expect(dossier.disclosure).toContain('Do NOT fabricate');
    });

    it('a non-decomposable question still gets one compact web query', async () => {
        const webQueries: string[] = [];
        await runRetrievalHierarchy({
            question: 'help me please',
            searchCorpus: async () => ({ text: '', hitCount: 0 }),
            searchWeb: async (q) => { webQueries.push(q); return { success: true, results: [] }; },
        });
        expect(webQueries).toEqual(['help me please']);
    });
});

describe('confidence bridge — real outcomes flow into the confidence gate', () => {
    it('maps the dossier onto the execution-outcome shape', () => {
        const outcome = confidenceOutcomeFromDossier({
            corpus: { state: 'results', hitCount: 3, text: '' },
            web: { state: 'unavailable', attempted: true, queries: [], resultCount: 0 },
        }, { toolErrors: 1 });
        expect(outcome).toMatchObject({
            corpusState: 'results',
            webState: 'unavailable',
            corpusHitCount: 3,
            webResultCount: 0,
            toolErrors: 1,
        });
    });

    it('the disclosure renderer distinguishes empty from unavailable', () => {
        const empty = renderRetrievalDisclosure(
            { state: 'empty', hitCount: 0, text: '' },
            { state: 'empty', attempted: true, queries: [], resultCount: 0 },
        );
        expect(empty).toContain('zero relevant results');
        const unavailable = renderRetrievalDisclosure(
            { state: 'empty', hitCount: 0, text: '' },
            { state: 'unavailable', attempted: true, queries: [], resultCount: 0 },
        );
        expect(unavailable).toContain('tooling outage');
    });
});

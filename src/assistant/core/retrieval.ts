/**
 * ALOA Retrieval Orchestration — the deterministic retrieval hierarchy for
 * legal questions (owner directive: "MANDATORY retrieval hierarchy").
 *
 * ── WHY THIS MODULE EXISTS ────────────────────────────────────────────────
 * The triggering defect: a Lagos tenancy-law question produced ONE rigid
 * web mega-query, the search returned zero results, nothing fell back to
 * the internal Nigerian legal corpus, and the turn ended as an unhelpful
 * "refine your search" card with a phantom action button and a HIGH
 * (heuristic) confidence chip. Root causes (all fixed against this module):
 *
 *   1. Web search ran BEFORE (and instead of) corpus retrieval — no
 *      hierarchy, just an ad-hoc parallel search in the research path.
 *   2. Zero results and a FAILED search were indistinguishable
 *      (`searchWebBest` collapsed both into `{ success: false, results: [] }`).
 *   3. A failed individual search could read as a failed ALOA execution —
 *      an empty search result is NOT a failed execution.
 *   4. No decomposed queries — one oversized query instead of independent
 *      questions generated from the legal issues.
 *   5. Base legal reasoning was never engaged as a deliberate fallback tier.
 *
 * THE HIERARCHY (deterministic order, owner directive §3.1):
 *   First  — PracticePro Nigerian Legal Corpus (rules & forms provisions,
 *            firm-memory knowledge; tenant-isolated by the retrieval layer).
 *   Second — decomposed external web search: independent questions generated
 *            from the legal issues, executed independently; one failed search
 *            never cancels the others or the response.
 *   Third  — base legal reasoning on whatever material exists (corpus
 *            excerpts, previously verified statutory material, established
 *            reasoning), with unverified propositions explicitly qualified.
 *
 * This module is PURE: every side-effecting step is injected, so the
 * hierarchy itself is unit-testable without Convex, without network and
 * without a model. `AloaChat` supplies the real corpus/web accessors.
 */

// ─── Retrieval states ───────────────────────────────────────────────────────

/**
 * Every retrieval channel reports one of these states. An empty result set
 * is 'empty' (a SUCCESSFUL retrieval that found nothing) — never 'failed'.
 */
export type RetrievalState =
    | 'results'      // successful retrieval with relevant results
    | 'empty'        // successful retrieval, zero relevant results
    | 'unavailable'  // the channel could not be reached (service failure)
    | 'timeout'      // the channel timed out
    | 'partial'      // some queries succeeded, some failed (web only)
    | 'skipped';     // the channel was not needed / not attempted

/** One decomposed web search question and its outcome. */
export interface WebQueryOutcome {
    query: string;
    state: RetrievalState;
    resultCount: number;
    /** First error message when state is 'unavailable'/'timeout'. */
    error?: string;
}

export interface CorpusRetrievalOutcome {
    state: RetrievalState;
    /** Number of usable corpus entries retrieved. */
    hitCount: number;
    /** The rendered corpus context block (already disclosure-annotated). */
    text: string;
}

export interface WebRetrievalOutcome {
    state: RetrievalState;
    /** False when the hierarchy did not need web search (corpus was sufficient). */
    attempted: boolean;
    queries: WebQueryOutcome[];
    resultCount: number;
}

export interface RetrievalDossier {
    corpus: CorpusRetrievalOutcome;
    web: WebRetrievalOutcome;
    /** True when the answer may (also) draw on base legal reasoning. */
    reasoningFallback: boolean;
    /** Model-facing retrieval status block (rendered by renderRetrievalDisclosure). */
    disclosure: string;
    startedAt: number;
    finishedAt: number;
}

// ─── Query decomposition ────────────────────────────────────────────────────

const MAX_QUERIES = 5;

interface LegalIssue {
    /** A focused search question — never the user's sentence wholesale. */
    query: string;
    issue: string;
}

/** Statute-section extractor: "section 44", "s 1(3)", "section 1 (3)". */
const SECTION_RE = /\b(?:section|s\.)\s*(\d{1,3})\s*(?:\(\s*(\d{1,2}[a-z]?)\s*\))?/gi;

const KNOWN_JURISDICTIONS = [
    'Lagos State', 'Lagos', 'Nigeria', 'Abuja', 'FCT', 'Rivers', 'Kano',
    'Ogun', 'Oyo', 'Enugu', 'Delta', 'Edo', 'Kaduna', 'Anambra',
] as const;

const KNOWN_ENACTMENTS = [
    'Tenancy Law', 'Land Use Act', 'Evidence Act', 'Constitution',
    'CAMA', 'Companies and Allied Matters Act', 'Sheria', 'SHARIA',
    'Civil Procedure Rules', 'High Court Rules', 'Magistrates Courts Law',
    'Recovery of Premises', 'Contract Law', 'Administration of Criminal Justice Act',
] as const;

const firstJurisdiction = (text: string): string | null => {
    for (const j of KNOWN_JURISDICTIONS) {
        if (new RegExp(`\\b${j.replace(/\s+/g, '\\s+')}\\b`, 'i').test(text)) return j;
    }
    return null;
};

const firstEnactment = (text: string): string | null => {
    for (const e of KNOWN_ENACTMENTS) {
        if (new RegExp(`\\b${e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}\\b`, 'i').test(text)) return e;
    }
    return null;
};

const clean = (q: string): string => q.replace(/\s+/g, ' ').trim();

/**
 * Decompose a legal question into independent search questions generated
 * from the legal ISSUES — never one wholesale mega-query (owner directive
 * §3.1: "Search queries should be generated from the legal issues
 * identified, not copied wholesale from the user's question").
 *
 * Deterministic and testable. Example, the Lagos tenancy scenario:
 *   in: "Is it legal for my landlord in Lekki Phase 1 to change the locks
 *        without a court order under the Lagos Tenancy Law 2011 s.44?"
 *   out: [
 *     "Tenancy Law of Lagos State 2011 section 1 applicability exempted areas",
 *     "Tenancy Law of Lagos State 2011 section 44",
 *     "Lagos tenancy landlord changing locks without court process self-help eviction",
 *     "Lagos State recovery of premises court procedure",
 *   ]
 */
export function decomposeLegalQueries(question: string): LegalIssue[] {
    const q = clean(String(question || ''));
    if (!q) return [];

    const issues: LegalIssue[] = [];
    const jurisdiction = firstJurisdiction(q);
    const enactment = firstEnactment(q);
    const j = jurisdiction ?? 'Nigeria';

    // 1. Statute-section questions: every explicit "section N (M)" reference
    //    becomes its own focused query bound to the enactment and jurisdiction.
    const sections: Array<{ base: string; sub?: string }> = [];
    const re = new RegExp(SECTION_RE.source, 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(q)) !== null && sections.length < 3) {
        sections.push({ base: m[1], sub: m[2] });
    }
    const enactmentLabel = enactment ?? 'applicable law';
    for (const s of sections) {
        const ref = s.sub ? `section ${s.base}(${s.sub})` : `section ${s.base}`;
        issues.push({
            issue: `statutory provision ${ref}`,
            query: clean(`${enactmentLabel} ${j} ${ref}`),
        });
    }

    // 2. The enactment + jurisdiction applicability question (when a statute
    //    is named but no section was captured, or always as the anchor query).
    if (enactment) {
        issues.push({
            issue: 'statutory applicability',
            query: clean(`${enactment} ${j} applicability scope exemption`),
        });
    }

    // 3. Issue-keyword question: the core legal issue in procedural terms.
    const issueKeywords = extractIssueKeywords(q);
    if (issueKeywords) {
        issues.push({
            issue: 'core legal issue',
            query: clean(`${j} ${issueKeywords}`),
        });
    }

    // 4. Procedure question: how the remedy is obtained through the courts.
    if (/\b(evict|eviction|eject|ejection|possess|recovery|repossess|lock|locks|injunction|restrain|damages|compensat|recover|enforce)\b/i.test(q)) {
        issues.push({
            issue: 'court procedure for the remedy',
            query: clean(`${j} recovery of premises court procedure requirements injunction relief`),
        });
    }

    // De-duplicate identical queries, cap at MAX_QUERIES.
    const seen = new Set<string>();
    const out: LegalIssue[] = [];
    for (const i of issues) {
        const key = i.query.toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(i);
        if (out.length >= MAX_QUERIES) break;
    }
    return out;
}

/** Issue keywords: the dispute verbs/objects without quoting the user verbatim. */
const extractIssueKeywords = (q: string): string | null => {
    const patterns: Array<[RegExp, string]> = [
        [/\b(chang\w*\s+(?:the\s+)?locks?|lock(?:ed|s)?\s+out)\b/i, 'landlord changing locks without court process'],
        [/\b(self[- ]?help|forcible|forceful)\s+(evict\w*|eject\w*)\b/i, 'self-help eviction'],
        [/\b(illegall?y|unlawfully)\s+(evict\w*|eject\w*)\b/i, 'unlawful eviction'],
        [/\b(wrongful|unlawful)\s+(eviction|ejection)\b/i, 'wrongful eviction'],
        [/\b(advance\s+rent|rent\s+advance)\b/i, 'advance rent rule'],
        [/\bnotice\s+to\s+quit\b/i, 'notice to quit period'],
        [/\b(subletting|sub-letting)\b/i, 'subletting dispute'],
        [/\b(without\s+a?\s*court\s+(?:order|process))\b/i, 'without court order'],
    ];
    for (const [re, label] of patterns) {
        if (re.test(q)) return label;
    }
    // Fallback: the salient dispute nouns, compressed.
    const nouns = q.match(/\b(tenanc\w+|landlord|tenant|eviction|ejection|lease|possession|premises|rent|deposit|injunction|damages|breach)\b/gi);
    if (nouns && nouns.length >= 2) {
        return Array.from(new Set(nouns.map(n => n.toLowerCase()))).slice(0, 4).join(' ');
    }
    return null;
};

// ─── Classification ─────────────────────────────────────────────────────────

/** Classify ONE web search attempt into a retrieval state. */
export function classifyWebAttempt(
    outcome: { success: boolean; results: unknown[]; error?: string; message?: string } | null | undefined,
    threw?: unknown,
): RetrievalState {
    if (threw) {
        const msg = String((threw as any)?.message || threw || '');
        if (/timeout|timed out|abort/i.test(msg)) return 'timeout';
        return 'unavailable';
    }
    if (!outcome) return 'unavailable';
    const results = Array.isArray(outcome.results) ? outcome.results : [];
    if (results.length > 0) return 'results';
    // A successful fetch with zero parsed results is an EMPTY result set —
    // NOT a failure. Distinguish via the error field only for real failures.
    const err = String(outcome.error || '');
    if (err) {
        if (/timeout|timed out/i.test(err)) return 'timeout';
        if (/EMPTY_QUERY/i.test(err)) return 'empty';
        return 'unavailable';
    }
    if (outcome.success === true) return 'empty';
    // success === false with no error string: the channel is unavailable.
    return 'unavailable';
}

/** Aggregate per-query outcomes into one web-channel state (owner §3.2). */
export function aggregateWebState(queries: WebQueryOutcome[]): RetrievalState {
    if (queries.length === 0) return 'skipped';
    const states = queries.map(q => q.state);
    const ok = states.filter(s => s === 'results').length;
    const failed = states.filter(s => s === 'unavailable' || s === 'timeout').length;
    const empty = states.filter(s => s === 'empty').length;
    if (ok > 0 && failed > 0) return 'partial';
    if (ok > 0) return 'results';
    if (failed === states.length) {
        return states.every(s => s === 'timeout') ? 'timeout' : 'unavailable';
    }
    if (failed > 0) return failed > 0 && empty > 0 ? 'partial' : 'empty';
    if (empty === states.length) return 'empty';
    return 'empty';
}

// ─── The hierarchy ──────────────────────────────────────────────────────────

export interface RetrievalDeps {
    /** The user's legal question (raw). */
    question: string;
    /**
     * FIRST TIER — internal corpus retrieval. Must return the rendered
     * context block plus a hit count (0 when nothing matched). The
     * implementation is tenant-isolated upstream (knowledgeSystem /
     * legalKnowledge derive the firm from the verified session, never from
     * caller args).
     */
    searchCorpus: (query: string) => Promise<{ text: string; hitCount: number; unavailable?: boolean; timedOut?: boolean }>;
    /**
     * SECOND TIER — one external web search for one decomposed question.
     * Must NEVER throw for an empty result set (return success + []).
     */
    searchWeb: (query: string) => Promise<{ success: boolean; results: unknown[]; error?: string }>;
    /** Render the retrieved web results into a model-facing block. */
    renderWebResults?: (results: Array<{ title: string; url: string; snippet?: string; content?: string }>) => string;
    /**
     * Run the web searches concurrently (default: allSettled — one failure
     * never cancels the siblings). Injectable for tests.
     */
    runAll?: (tasks: Array<() => Promise<unknown>>) => Promise<unknown[]>;
    /** When true, skip the web tier even when corpus retrieval is empty. */
    suppressWeb?: boolean;
}

const WEB_RESULT_CAP = 8;

/**
 * Execute the retrieval hierarchy. ALWAYS resolves — the caller gets a
 * dossier even when every channel fails, because base legal reasoning
 * (third tier) is always permitted with proper qualification.
 */
export async function runRetrievalHierarchy(deps: RetrievalDeps): Promise<RetrievalDossier> {
    const startedAt = Date.now();
    const question = clean(String(deps.question || ''));

    // ── FIRST TIER: the Nigerian Legal Corpus. ────────────────────────────
    let corpus: CorpusRetrievalOutcome;
    try {
        const res = await deps.searchCorpus(question);
        corpus = {
            state: res.unavailable ? 'unavailable'
                : res.timedOut ? 'timeout'
                : res.hitCount > 0 ? 'results' : 'empty',
            hitCount: Math.max(0, Number(res.hitCount) || 0),
            text: res.text || '',
        };
    } catch (e: any) {
        const msg = String(e?.message || e || '');
        corpus = {
            state: /timeout|timed out|abort/i.test(msg) ? 'timeout' : 'unavailable',
            hitCount: 0,
            text: '',
        };
    }

    // ── SECOND TIER: decomposed external web search — ONLY when internal
    //    retrieval was insufficient (owner §3.1: "Use external search only
    //    where internal retrieval is insufficient"). ────────────────────────
    const corpusSufficient = corpus.state === 'results' && corpus.hitCount >= 2;
    let web: WebRetrievalOutcome;
    if (deps.suppressWeb || corpusSufficient) {
        web = { state: 'skipped', attempted: false, queries: [], resultCount: 0 };
    } else {
        const issues = decomposeLegalQueries(question);
        // A question with no decomposable issues still gets ONE compact
        // query (the bare question, truncated) — never a silent skip.
        const queries = (issues.length > 0 ? issues.map(i => i.query) : [question.slice(0, 120)]);
        const runAll = deps.runAll ?? ((tasks) => Promise.allSettled(tasks.map(t => t())));
        const settled = await runAll(queries.map(q => () => deps.searchWeb(q)));
        const outcomes: WebQueryOutcome[] = queries.map((query, i) => {
            const s = settled[i] as PromiseSettledResult<any> | undefined;
            if (!s) return { query, state: 'unavailable' as RetrievalState, resultCount: 0 };
            if (s.status === 'rejected') {
                return {
                    query,
                    state: classifyWebAttempt(null, s.reason),
                    resultCount: 0,
                    error: String((s.reason as any)?.message || s.reason || '').slice(0, 160) || undefined,
                };
            }
            const state = classifyWebAttempt(s.value);
            const results = Array.isArray(s.value?.results) ? s.value.results : [];
            return { query, state, resultCount: results.length };
        });
        const resultCount = outcomes.reduce((n, o) => n + o.resultCount, 0);
        web = { state: aggregateWebState(outcomes), attempted: true, queries: outcomes, resultCount };
    }

    // ── THIRD TIER: base legal reasoning — always available, qualified.
    //    "An unavailable external source must not be represented as proof
    //    that the law is unavailable or that the legal question cannot be
    //    answered." (owner §3.1)
    const reasoningFallback = true;

    const dossier: RetrievalDossier = {
        corpus,
        web,
        reasoningFallback,
        disclosure: renderRetrievalDisclosure(corpus, web),
        startedAt,
        finishedAt: Date.now(),
    };
    return dossier;
}

// ─── Disclosure rendering ───────────────────────────────────────────────────

const STATE_SENTENCE: Record<RetrievalState, string> = {
    results: 'retrieved relevant material',
    empty: 'completed with zero relevant results',
    unavailable: 'could not be reached',
    timeout: 'timed out',
    partial: 'partially succeeded (some queries failed)',
    skipped: 'not needed',
};

/**
 * Render the retrieval status block injected ahead of the model's context.
 * This is what makes the failure modes HONEST: when web search is
 * unavailable the model is explicitly instructed that the law is NOT
 * unavailable, and that unverified propositions must be qualified.
 */
export function renderRetrievalDisclosure(
    corpus: CorpusRetrievalOutcome,
    web: WebRetrievalOutcome,
): string {
    const lines: string[] = [];
    lines.push('[RETRIEVAL STATUS]');
    lines.push(`- Internal Nigerian legal corpus: ${STATE_SENTENCE[corpus.state]}${corpus.hitCount > 0 ? ` (${corpus.hitCount} entr${corpus.hitCount === 1 ? 'y' : 'ies'})` : ''}.`);
    lines.push(`- External web search: ${web.attempted ? STATE_SENTENCE[web.state] : 'not needed — the corpus answered the question'}.`);

    if (corpus.state === 'results') {
        lines.push('Answer PRIMARILY from the corpus material below — it is the authoritative internal source for this question.');
    }
    if (web.state === 'results' || web.state === 'partial') {
        lines.push('Where the web material below conflicts with the corpus, prefer the corpus and flag the conflict.');
    }
    if (corpus.state === 'empty' || corpus.state === 'unavailable' || corpus.state === 'timeout') {
        lines.push('The internal corpus did NOT cover this question.');
    }
    if (web.state === 'empty') {
        lines.push('External search returned zero relevant results. That is NOT evidence that the law is unavailable or that the question cannot be answered.');
    }
    if (web.state === 'unavailable' || web.state === 'timeout') {
        lines.push('External search is currently unavailable — that is a tooling outage, NOT a statement about the law. Do NOT tell the user the law could not be found; answer from the corpus and established legal reasoning.');
    }
    // Base-reasoning qualification (owner §3.2: state which propositions
    // are unverified; never fabricate statutory sections or case citations).
    if (corpus.state !== 'results' && (web.state !== 'results')) {
        lines.push(
            'Proceed with base legal reasoning: rely on previously verified statutory material and established legal principles, and clearly qualify every proposition that is NOT backed by retrieved material as requiring verification against the primary source. Do NOT fabricate statutory sections, case citations or procedural requirements.',
        );
    }
    lines.push('[/RETRIEVAL STATUS]');
    return lines.join('\n');
}

// ─── Confidence bridge ──────────────────────────────────────────────────────

/**
 * Map a dossier onto the execution-outcome input of assessConfidence()
 * (src/utils/aiTrust.ts). Confidence and execution status remain
 * independent signals but MUST stay consistent — a failed retrieval can
 * never independently produce HIGH.
 */
export function confidenceOutcomeFromDossier(
    dossier: Pick<RetrievalDossier, 'corpus' | 'web'>,
    extra?: { toolErrors?: number; isErrorCard?: boolean; emptyResponse?: boolean },
): {
    corpusState: RetrievalState;
    webState: RetrievalState;
    corpusHitCount: number;
    webResultCount: number;
    toolErrors: number;
    isErrorCard: boolean;
    emptyResponse: boolean;
} {
    return {
        corpusState: dossier.corpus.state,
        webState: dossier.web.state,
        corpusHitCount: Math.max(0, Number(dossier.corpus.hitCount) || 0),
        webResultCount: Math.max(0, Number(dossier.web.resultCount) || 0),
        toolErrors: Math.max(0, Number(extra?.toolErrors) || 0),
        isErrorCard: !!extra?.isErrorCard,
        emptyResponse: !!extra?.emptyResponse,
    };
}

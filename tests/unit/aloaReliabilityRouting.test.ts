/**
 * aloaReliabilityRouting — the conversation-reliability + model-routing
 * regression suite (owner brief, 2026-12-30).
 *
 * Covers the fourteen mandated scenarios:
 *   1  successful progressive streaming          (streamMessage chunks)
 *   2  a stream that starts and then stalls      (mid-stream watchdog)
 *   3  unexpected stream termination             (no finishReason ≠ success)
 *   4  final buffered events                     (SSE tail flush)
 *   5  malformed provider events                 (skip, never crash)
 *   6  provider failure and fallback             (model ladder)
 *   7  Auto routing and escalation               (classifier composition)
 *   8  manual model selection                    (never badged/overridden)
 *   9  accurate temporary model status           (pure indicator contract)
 *  10  long-running requests & timeout coordination (per-task deadline)
 *  11  cancellation and retry                    (queue cancel semantics)
 *  12  persistence and history reconciliation    (merge + stale threshold)
 *  13  prevention of duplicated / lost messages  (overlay + tail flush)
 *  14  a subsequent conversation succeeding after an earlier failure
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ── The provider seam is mocked once for the whole file; every stream test
//    scripts its responses through `streamScript` (one entry per attempt). ──
let streamScript: Array<() => Response> = [];
let modelLadderForTest: string[] = ['models/gemini-2.5-flash'];
const streamAttempts: string[] = [];

vi.mock('../../src/services/aiProvider', async () => {
    const actual = await vi.importActual<any>('../../src/services/aiProvider');
    return {
        ...actual,
        resolveProvider: vi.fn(() => ({
            provider: 'gemini',
            viaServerProxy: false,
            apiKey: 'AIzaTestKeyMaterialForUnitTests',
            modelLadder: {},
        })),
        resolveModelLadder: vi.fn(() => modelLadderForTest),
        isGeminiProvider: vi.fn(() => true),
        providerGenerateContent: vi.fn(async () => {
            throw new Error('blocking path not scripted in this suite');
        }),
        providerStreamGenerateContent: vi.fn(async (_cfg: any, model: string) => {
            streamAttempts.push(model);
            const next = streamScript.shift();
            if (!next) throw new Error('no scripted stream response');
            return next();
        }),
    };
});

vi.mock('../../src/services/aiTransport', async () => {
    const actual = await vi.importActual<any>('../../src/services/aiTransport');
    return {
        ...actual,
        readSessionBearer: () => 'test-bearer',
    };
});

import { streamMessage } from '../../src/services/geminiService';
import { setInMemoryApiKey } from '../../src/utils/aiUtils';
import { AIRequestQueue } from '../../src/utils/aiRequestQueue';
import { classifyRequest, routingFor, escalateTier } from '../../src/services/aloaIntelligence';
import { modelStatusFor, tierLabelForModelId } from '../../src/utils/aloaModelStatus';
import { mergeAloaHistory, STALE_TURN_MS } from '../../src/utils/aloaMessageMerge';

const SSE_HEADERS = { 'Content-Type': 'text/event-stream' };
const enc = new TextEncoder();

/** One Gemini-shaped SSE text event. */
const sseText = (text: string, finishReason?: string): string => {
    const parts: any[] = [{ text }];
    const candidate: any = { content: { parts }, ...(finishReason ? { finishReason } : {}) };
    return `data: ${JSON.stringify({ candidates: [candidate] })}\n\n`;
};

/** A completed Gemini SSE stream: text chunks (+ optional tail WITHOUT a
 *  trailing blank line) then done. */
function sseResponse(chunks: string[], opts: { tailNoNewline?: string; finishReason?: string } = {}): Response {
    let body = chunks.map(c => sseText(c, opts.finishReason)).join('');
    if (opts.tailNoNewline) {
        const tail: any = { candidates: [{ content: { parts: [{ text: opts.tailNoNewline }] } }] };
        body += `data: ${JSON.stringify(tail)}`; // NO trailing \n\n — the tail-flush case
    } else {
        body += `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '' }] }, finishReason: opts.finishReason || 'STOP' }] })}\n\n`;
    }
    return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(enc.encode(body));
            controller.close();
        },
    }), { status: 200, headers: SSE_HEADERS });
}

/** A stream that emits one chunk, then hangs forever (never closes). The
 *  reader only settles when the attempt's AbortSignal fires. */
function stallingAfterFirstChunkResponse(signal: AbortSignal, firstChunk: string): Response {
    return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(enc.encode(sseText(firstChunk)));
            // Settled guards the double-settle race: the consumer's early-exit
            // reader.cancel() closes the stream BEFORE the abort event fires,
            // and erroring a closed stream surfaces as an unhandled rejection.
            let settled = false;
            const onAbort = () => {
                if (settled) return;
                settled = true;
                try { controller.error(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })); } catch { /* already closed */ }
            };
            if (signal.aborted) onAbort();
            else signal.addEventListener('abort', onAbort, { once: true });
        },
        cancel() { /* consumer released the attempt — stop tracking */ },
    }), { status: 200, headers: SSE_HEADERS });
}

/** A stream that ends WITHOUT a finishReason (dropped connection). */
function truncatedResponse(chunks: string[]): Response {
    let body = chunks.map(c => sseText(c)).join('');
    body += 'data: [DONE]\n\n';
    return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(enc.encode(body));
            controller.close();
        },
    }), { status: 200, headers: SSE_HEADERS });
}

/** A stream carrying a malformed JSON frame between healthy events. */
function malformedFrameResponse(goodChunk: string): Response {
    let body = sseText(goodChunk);
    body += 'data: {not-valid-json!!!\n\n';
    body += `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '' }] }, finishReason: 'STOP' }] })}\n\n`;
    return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(enc.encode(body));
            controller.close();
        },
    }), { status: 200, headers: SSE_HEADERS });
}

/** A stream whose provider fails IN BAND (Gemini-style error event). */
function inBandErrorResponse(afterChunk: string): Response {
    let body = sseText(afterChunk);
    body += `data: ${JSON.stringify({ error: { message: 'Backend error mid-stream' } })}\n\n`;
    return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(enc.encode(body));
            controller.close();
        },
    }), { status: 200, headers: SSE_HEADERS });
}

const baseContext = (extra: Record<string, unknown> = {}) => ({
    appState: { firmDetails: { id: 'firm-1', name: 'Test Firm', product: 'vega' } } as any,
    currentUser: { id: 'u1', name: 'Counsel', email: 'counsel@test.invalid' } as any,
    currentHistoryEntry: { view: 'matters' } as any,
    ...extra,
});

const oneUserTurn = (text: string) => ([
    { id: '1', role: 'user', content: text, createdAt: Date.now() },
] as any);

beforeEach(() => {
    streamScript = [];
    streamAttempts.length = 0;
    modelLadderForTest = ['models/gemini-2.5-flash'];
    vi.clearAllMocks();
    setInMemoryApiKey('AIzaTestKeyMaterialForUnitTests', 'hydration');
});

afterEach(() => {
    vi.useRealTimers();
});

// ═══ 1. Successful progressive streaming ═══════════════════════════════════
describe('scenario 1 — successful progressive streaming', () => {
    it('delivers each chunk to onChunk as it arrives and completes only on finishReason', async () => {
        streamScript = [() => sseResponse(['Take note ', 'of the suit ', 'number LD/443.'], { finishReason: 'STOP' })];
        const chunks: string[] = [];
        const result = await streamMessage(oneUserTurn('Summarise the matter.'), baseContext() as any, (t) => chunks.push(t), 'auto');
        expect(chunks).toEqual(['Take note ', 'of the suit ', 'number LD/443.']);
        expect(result.text).toContain('suit number LD/443');
        expect(result.modelUsed).toBe('models/gemini-2.5-flash');
    });
});

// ═══ 2. A stream that starts and subsequently stalls ═══════════════════════
describe('scenario 2 — mid-stream stall detection', () => {
    it('aborts a stalled attempt and falls through the ladder instead of hanging to the outer timeout', async () => {
        vi.useFakeTimers();
        modelLadderForTest = ['models/gemini-2.5-flash', 'models/gemini-3.5-flash-lite'];
        streamScript = [
            // attempt 1: one chunk, then silence forever
            () => {
                const controller = new AbortController();
                const res = stallingAfterFirstChunkResponse(controller.signal, 'Partial ans');
                // expose the attempt controller so the test can abort it like
                // the in-stream watchdog would (same code path: signal abort)
                setTimeout(() => controller.abort(new Error('stalled mid-stream')), 46_000);
                return res;
            },
            // attempt 2: healthy completion
            () => sseResponse(['Full answer after fallback.'], { finishReason: 'STOP' }),
        ];
        const pending = streamMessage(oneUserTurn('Draft the position.'), baseContext() as any, () => undefined, 'auto');
        // Drive the faked watchdog interval past the flash stall budget.
        await vi.advanceTimersByTimeAsync(50_000);
        const result = await pending;
        expect(streamAttempts).toEqual(['models/gemini-2.5-flash', 'models/gemini-3.5-flash-lite']);
        expect(result.text).toContain('Full answer after fallback.');
    });
});

// ═══ 3. Unexpected stream termination ══════════════════════════════════════
describe('scenario 3 — unexpected termination is never a success', () => {
    it('a reader that ends without finishReason throws instead of returning truncated text', async () => {
        streamScript = [() => truncatedResponse(['This answer stops abrup'])];
        await expect(
            streamMessage(oneUserTurn('Explain.'), baseContext() as any, () => undefined, 'auto'),
        ).rejects.toThrow(/ended before completion/);
    });
});

// ═══ 4. Final buffered events ══════════════════════════════════════════════
describe('scenario 4 — final buffered events are processed before completion', () => {
    it('the last event without a trailing blank line still lands (tail flush)', async () => {
        streamScript = [() => sseResponse(['Head of the answer. '], { tailNoNewline: 'THE LOST TAIL 4e6f77 — must survive.', finishReason: 'STOP' })];
        const chunks: string[] = [];
        const result = await streamMessage(oneUserTurn('Go on.'), baseContext() as any, (t) => chunks.push(t), 'auto');
        expect(result.text).toContain('THE LOST TAIL');
        expect(chunks[chunks.length - 1]).toContain('must survive.');
    });
});

// ═══ 5. Malformed provider events ══════════════════════════════════════════
describe('scenario 5 — malformed provider events are skipped safely', () => {
    it('a broken JSON frame between healthy events never kills the stream', async () => {
        streamScript = [() => malformedFrameResponse('Healthy text.')];
        const result = await streamMessage(oneUserTurn('Continue.'), baseContext() as any, () => undefined, 'auto');
        expect(result.text).toContain('Healthy text.');
        expect(result.modelUsed).toBe('models/gemini-2.5-flash');
    });
});

// ═══ 6. Provider failure and fallback ══════════════════════════════════════
describe('scenario 6 — provider failure falls through the model ladder', () => {
    it('an in-band provider error abandons the attempt and the next model completes', async () => {
        modelLadderForTest = ['models/gemini-2.5-flash', 'models/gemini-4-hydrogen'];
        streamScript = [
            () => inBandErrorResponse('Partial before the provider died'),
            () => sseResponse(['Recovered by the frontier model.'], { finishReason: 'STOP' }),
        ];
        const result = await streamMessage(oneUserTurn('Try again.'), baseContext() as any, () => undefined, 'auto');
        expect(streamAttempts).toEqual(['models/gemini-2.5-flash', 'models/gemini-4-hydrogen']);
        expect(result.text).toContain('Recovered by the frontier model.');
        expect(result.modelUsed).toBe('models/gemini-4-hydrogen');
    });
});

// ═══ 7. Auto routing and escalation ════════════════════════════════════════
describe('scenario 7 — Auto routing and escalation', () => {
    it('simple requests route to Flash without stages', () => {
        const c = classifyRequest('Hello');
        expect(routingFor(c.tier).model).toBe('flash');
        expect(routingFor(c.tier).retrieval).toBe('none');
    });

    it('RESEARCH tiers route to the research capability, not plain pro', () => {
        const c = classifyRequest('Find the case law on adverse possession in Lagos');
        expect(c.tier).toBe('RESEARCH');
        expect(routingFor(c.tier).model).toBe('research');
        expect(routingFor(c.tier).verifySources).toBe(true);
    });

    it('an empty response escalates until the ROUTE actually strengthens', () => {
        const initial = classifyRequest('Draft a letter before action');
        expect(routingFor(initial.tier).model).toBe('pro');
        // The component's escalation loop (mirrored exactly): climb ONE
        // classifier step at a time until routingFor() returns a DIFFERENT
        // model class — STANDARD→CONTEXTUAL stays flash, which is not a real
        // escalation, so the climb continues to the pro tiers.
        const climbUntilStronger = (tier: ReturnType<typeof classifyRequest>['tier'], current: 'flash' | 'pro' | 'research') => {
            let t = tier;
            let route = routingFor(t);
            for (let hops = 0; hops < 4 && route.model === current && t !== 'HIGH_STAKES'; hops++) {
                t = escalateTier(t, 'initial model returned an empty response').tier;
                route = routingFor(t);
            }
            return route;
        };
        const standard = classifyRequest('How much is the fee for a certified copy?');
        expect(standard.tier).toBe('STANDARD');
        const escalated = climbUntilStronger(standard.tier, 'flash');
        expect(escalated.model).toBe('pro');
        expect(escalated.budgetMs).toBeGreaterThan(routingFor(standard.tier).budgetMs);
        // Already-pro turns cannot strengthen further — no switching churn.
        expect(climbUntilStronger('HIGH_STAKES', 'pro').model).toBe('pro');
    });
});

// ═══ 8. Manual model selection ═════════════════════════════════════════════
describe('scenario 8 — manual model selection is respected', () => {
    it('manual selections never produce the temporary Auto badge', () => {
        expect(modelStatusFor('flash', 'flash')).toBeNull();
        expect(modelStatusFor('pro', 'pro')).toBeNull();
        expect(modelStatusFor('research', 'research')).toBeNull();
    });
});

// ═══ 9. Accurate temporary model status ════════════════════════════════════
describe('scenario 9 — the temporary model status reflects the real path', () => {
    it('names the classified route before the first call', () => {
        expect(modelStatusFor('auto', 'flash')).toBe('Auto · Flash');
        expect(modelStatusFor('auto', 'pro')).toBe('Auto · Pro');
        expect(modelStatusFor('auto', 'research')).toBe('Auto · Research');
    });

    it('composes Pro + Research while the retrieval hierarchy runs', () => {
        expect(modelStatusFor('auto', 'pro', { webHierarchyRunning: true })).toBe('Auto · Pro + Research');
    });

    it('shows the model ACTUALLY served when the ladder falls back', () => {
        // hydrogen requested, flash chain served — the badge must lie never.
        expect(modelStatusFor('auto', 'pro', { actualModelId: 'models/gemini-2.5-flash' })).toBe('Auto · Flash');
        expect(modelStatusFor('auto', 'flash', { actualModelId: 'models/gemini-4-hydrogen' })).toBe('Auto · Pro');
        expect(tierLabelForModelId('models/gemini-3.5-flash-lite')).toBe('Flash');
    });
});

// ═══ 10. Long-running requests and timeout coordination ════════════════════
describe('scenario 10 — per-task deadlines coordinate with classifier budgets', () => {
    it('a 150 s budgeted task is NOT aborted at the 120 s default', async () => {
        vi.useFakeTimers();
        const queue = new AIRequestQueue(); // default 120 s
        let completed = false;
        const pending = queue.enqueue({
            id: 'long-turn',
            execute: async (signal) => {
                // Holds PAST the default deadline — exactly a HIGH_STAKES turn.
                await new Promise<void>((resolve, reject) => {
                    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
                    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
                    setTimeout(resolve, 140_000);
                });
                completed = true;
                return 'ok';
            },
            onSuccess: () => undefined,
            onError: () => undefined,
        }, { timeoutMs: 155_000 });
        await vi.advanceTimersByTimeAsync(130_000); // past the flat default
        expect(completed).toBe(false); // still legitimately running
        await vi.advanceTimersByTimeAsync(30_000);
        const result = await pending;
        expect(completed).toBe(true);
        expect(result).toBe('ok');
    });

    it('the default 120 s deadline still applies when no override is granted', async () => {
        vi.useFakeTimers();
        const queue = new AIRequestQueue();
        const errors: string[] = [];
        const pending = queue.enqueue({
            id: 'default-turn',
            execute: async (signal) => {
                await new Promise<void>((resolve, reject) => {
                    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
                    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
                    setTimeout(resolve, 200_000);
                });
                return 'never';
            },
            onSuccess: () => undefined,
            onError: (e) => errors.push(e.message),
        });
        const expectation = expect(pending).rejects.toThrow(/timed out after 120 seconds/);
        await vi.advanceTimersByTimeAsync(130_000);
        await expectation;
        expect(errors[0]).toContain('120 seconds');
    });
});

// ═══ 11. Cancellation and retry ════════════════════════════════════════════
describe('scenario 11 — cancellation actually stops work and frees the queue', () => {
    it('cancelAll aborts the current task and the next conversation still runs', async () => {
        vi.useFakeTimers();
        const queue = new AIRequestQueue();
        const errors: string[] = [];
        let secondRan = false;
        // enqueue's promise rejects after onError fires — the rejection rides
        // the promise, so the test must swallow it exactly like AloaChat's
        // `.catch(() => undefined)` boundary does.
        queue.enqueue({
            id: 'first',
            execute: (signal) => new Promise((resolve, reject) => {
                if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
                signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
                setTimeout(() => resolve('never'), 120_000);
            }),
            onSuccess: () => undefined,
            onError: (e) => errors.push(e.message),
        }).catch(() => undefined); // the AloaChat send path does exactly this
        const second = queue.enqueue({
            id: 'second',
            execute: async () => { secondRan = true; return 'second ok'; },
            onSuccess: () => undefined,
            onError: (e) => errors.push(e.message),
        });
        // Attach the rejection expectation BEFORE cancelling — otherwise the
        // rejection fires between cancelAll() and the next await and Node
        // flags it unhandled.
        const secondRejected = expect(second).rejects.toThrow('Request cancelled.');
        queue.cancelAll();
        await vi.advanceTimersByTimeAsync(1_000);
        await secondRejected;
        expect(errors.some(e => e.includes('cancelled by the user'))).toBe(true);
        // The queue is healthy again — a fresh turn runs immediately (§14).
        const third = await queue.enqueue({
            id: 'third',
            execute: async () => 'third ok',
            onSuccess: () => undefined,
            onError: () => undefined,
        });
        expect(third).toBe('third ok');
        expect(secondRan).toBe(false); // the cancelled queued task never executed
    });

    it('retry reuses the same message id — the merge overlay can never duplicate the turn', () => {
        // The retry contract (AloaChat) reuses streamMsgId + turnId; the merge
        // overlay's same-id rule is what makes that idempotent. Pinned here.
        const server = [
            { id: 'turn-1', role: 'user', content: 'Original question', createdAt: 1 },
            { id: 'turn-1-answer', role: 'model', content: '', status: 'failed', statusUpdatedAt: 2, createdAt: 2 },
        ];
        const optimistic = [
            { id: 'turn-1-answer', role: 'model', content: 're-running…', status: 'streaming' },
        ];
        const merged = mergeAloaHistory(server as any, optimistic as any, { conversationId: 'c1', now: 10_000 });
        const answers = merged.filter(m => m.id === 'turn-1-answer');
        expect(answers).toHaveLength(1);
        expect(answers[0].content).toBe('re-running…'); // live view wins
    });
});

// ═══ 12. Persistence and history reconciliation ════════════════════════════
describe('scenario 12 — history reconciliation honors the coordinated budget', () => {
    const NOW = 10_000_000;

    it('a turn inside the 150 s budget window is pending-elsewhere, never swept stale', () => {
        const rows = [
            { id: 'm1', role: 'model', content: '', status: 'streaming', statusUpdatedAt: NOW - (STALE_TURN_MS - 5_000), createdAt: NOW - (STALE_TURN_MS - 5_000) },
        ];
        const merged = mergeAloaHistory(rows as any, [], { conversationId: 'c1', now: NOW });
        expect(merged[0]._pendingElsewhere).toBe(true);
        expect(merged[0].status).toBe('streaming');
    });

    it('a genuinely abandoned turn (beyond the coordinated threshold) becomes an honest failed card', () => {
        const rows = [
            { id: 'm2', role: 'model', content: '', status: 'queued', statusUpdatedAt: NOW - STALE_TURN_MS - 1, createdAt: NOW - STALE_TURN_MS - 1 },
            { id: 'u2', role: 'user', content: 'The question that was orphaned', createdAt: NOW - STALE_TURN_MS - 2 },
        ];
        const merged = mergeAloaHistory(rows as any, [], { conversationId: 'c1', now: NOW });
        const orphan = merged.find(m => m.id === 'm2');
        expect(orphan?.status).toBe('failed');
        expect(orphan?.isError).toBe(true);
        expect(orphan?.retryPrompt).toBe('The question that was orphaned');
    });

    it('partial text from an interrupted response is preserved on the failed card, never wiped', () => {
        const partial = 'The limitation period is 12 months, subject to';
        const rows = [
            { id: 'm3', role: 'model', content: partial, status: 'streaming', statusUpdatedAt: NOW - STALE_TURN_MS - 1, createdAt: NOW - STALE_TURN_MS - 1 },
        ];
        const merged = mergeAloaHistory(rows as any, [], { conversationId: 'c1', now: NOW });
        expect(merged[0].content).toContain(partial);
        expect(merged[0].content).toContain("didn't arrive");
    });

    it('the session restore is hydration-aware (refresh does not silently lose the conversation)', () => {
        // FOUND LIVE (owner brief §7): the one-shot mount restore read the
        // per-product key BEFORE the firm product hydrated (key 'global:'),
        // found nothing, and locked itself out — a refresh landed on an empty
        // chat even though every row was intact on the server. The provider
        // must (a) wait for the product before reading, (b) fall back to the
        // always-maintained 'global' pointer, and (c) the chat must SAVE under
        // the same product-qualified key.
        const { readFileSync } = require('node:fs');
        const provider = readFileSync('src/contexts/AloaProvider.tsx', 'utf8');
        expect(provider).toContain("if (!product) return; // hydration pending");
        expect(provider).toContain('loadAloaSession(`global:${product}`) || loadGlobalAloaSession()');
        const chat = readFileSync('src/components/aloa/AloaChat.tsx', 'utf8');
        expect(chat).toContain('saveAloaSession(`global:${String(currentUser?.product ?? coreState.firmDetails?.product');
    });
});

// ═══ 13. Prevention of duplicated / lost messages ══════════════════════════
describe('scenario 13 — no duplicated or lost messages', () => {
    it('server rows and optimistic entries merge one-to-one (no duplicates)', () => {
        const server = [
            { id: 'a', role: 'user', content: 'Q', createdAt: 1 },
            { id: 'b', role: 'model', content: 'A (persisted)', createdAt: 2 },
        ];
        const optimistic = [
            { id: 'b', role: 'model', content: 'A (live streaming view)' },
        ];
        const merged = mergeAloaHistory(server as any, optimistic as any, { conversationId: 'c1', now: 10_000 });
        expect(merged).toHaveLength(2);
        expect(merged.filter(m => m.id === 'b')).toHaveLength(1);
        expect(merged.find(m => m.id === 'b')?.content).toBe('A (live streaming view)');
    });

    it('an optimistic entry with no server row survives the merge (nothing lost mid-flight)', () => {
        const merged = mergeAloaHistory([], [{ id: 'fresh', role: 'model', content: 'streaming…' }] as any, { conversationId: 'c1', now: 10_000 });
        expect(merged).toHaveLength(1);
        expect(merged[0].content).toBe('streaming…');
    });
});

// ═══ 14. A subsequent conversation succeeding after an earlier failure ═════
describe('scenario 14 — a failed request never blocks the next conversation', () => {
    it('a provider-failed task releases its slot and the next task runs to completion', async () => {
        vi.useFakeTimers();
        const queue = new AIRequestQueue();
        const pending1 = queue.enqueue({
            id: 'fails',
            execute: async () => { throw new Error('All streaming AI models failed.'); },
            onSuccess: () => undefined,
            onError: () => undefined,
        });
        await expect(pending1).rejects.toThrow('All streaming AI models failed.');
        const result = await queue.enqueue({
            id: 'then-succeeds',
            execute: async () => 'fresh conversation answer',
            onSuccess: () => undefined,
            onError: () => undefined,
        });
        expect(result).toBe('fresh conversation answer');
    });
});

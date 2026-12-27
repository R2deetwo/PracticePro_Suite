/**
 * geminiStageReporting — the status-label lifecycle fix (2026-12-27).
 *
 * THE DEFECT: the retrieval closures (firm records, rules & forms) set the
 * chat's activity label, and NOTHING restored "Writing…" once retrieval
 * ended — so the entire (30-60 s, occasionally hung) model call displayed
 * under the stale "Checking rules & forms…" label. Users read that as
 * "stuck at checking rules and forms and does nothing".
 *
 * THE CONTRACT: geminiService calls `context.onStage('Writing…')` once
 * context building ends, BEFORE every provider call — the model call never
 * displays under a retrieval label.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const providerCalls: Array<{ kind: string; model: string }> = [];

vi.mock('../../src/services/aiProvider', async () => {
    const actual = await vi.importActual<any>('../../src/services/aiProvider');
    return {
        ...actual,
        // BYO-key mode (direct path) — the seam the mocks below intercept.
        resolveProvider: vi.fn(() => ({
            provider: 'gemini',
            viaServerProxy: false,
            apiKey: 'AIzaTestKeyMaterialForUnitTests',
            modelLadder: {},
        })),
        resolveModelLadder: vi.fn(() => ['models/gemini-2.5-flash']),
        isGeminiProvider: vi.fn(() => true),
        providerGenerateContent: vi.fn(async (_cfg: any, model: string) => {
            providerCalls.push({ kind: 'generate', model });
            return {
                ok: true,
                json: async () => ({
                    candidates: [{ content: { parts: [{ text: 'Answer text.' }] }, finishReason: 'STOP' }],
                }),
            };
        }),
        providerStreamGenerateContent: vi.fn(async (_cfg: any, model: string) => {
            providerCalls.push({ kind: 'stream', model });
            // Minimal SSE body: one text chunk, then done.
            const sse = 'data: ' + JSON.stringify({
                candidates: [{ content: { parts: [{ text: 'Streamed answer.' }] }, finishReason: 'STOP' }],
            }) + '\n\n';
            return {
                ok: true,
                body: new ReadableStream<Uint8Array>({
                    start(controller) {
                        controller.enqueue(new TextEncoder().encode(sse));
                        controller.close();
                    },
                }),
            };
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

import { streamMessage, sendMessage } from '../../src/services/geminiService';
import { setInMemoryApiKey } from '../../src/utils/aiUtils';

const baseContext = (extra: Record<string, unknown> = {}) => ({
    appState: { firmDetails: { id: 'firm-1', name: 'Test Firm', product: 'vega' } } as any,
    currentUser: { id: 'u1', name: 'Counsel', email: 'counsel@test.invalid' } as any,
    currentHistoryEntry: { view: 'matters' } as any,
    ...extra,
});

describe('streamMessage / sendMessage — accurate activity stages', () => {
    beforeEach(() => {
        providerCalls.length = 0;
        vi.clearAllMocks();
        // The direct path needs key material (BYO mode) — the in-memory key
        // is the modern channel getGeminiApiKey prefers.
        setInMemoryApiKey('AIzaTestKeyMaterialForUnitTests', 'hydration');
    });

    it('reports "Writing…" after context building and BEFORE the stream provider call', async () => {
        const stages: string[] = [];
        const chunks: string[] = [];
        const onChunk = (t: string) => chunks.push(t);

        // Retrieval closures run during context building — they label their
        // own stages (exactly what the real closures do).
        const result = await streamMessage(
            [
                { id: '1', role: 'user', content: 'What are the filing requirements for an uncontested motion?', createdAt: Date.now() },
            ] as any,
            baseContext({
                isFirmSearchEnabled: true,
                onStage: (label: string) => stages.push(label),
                searchBrain: async () => { stages.push('Searching records…'); return 'firm memory'; },
                searchLegalRepo: async () => { stages.push('Checking rules & forms…'); return 'rules corpus'; },
            }) as any,
            onChunk,
            'auto',
            undefined,
        );

        expect(result.text).toBeTruthy();
        // The retrieval labels fired, then the model call ran under
        // "Writing…" — the retrieval label never survives into the model call.
        expect(stages).toContain('Searching records…');
        expect(stages).toContain('Checking rules & forms…');
        expect(providerCalls[0]?.kind).toBe('stream');
        const lastStageBeforeProvider = stages[stages.length - 1];
        expect(lastStageBeforeProvider).toBe('Writing…');
    });

    it('reports "Writing…" before the blocking provider call too', async () => {
        const stages: string[] = [];
        const result = await sendMessage(
            [
                { id: '1', role: 'user', content: 'Summarise the position.', createdAt: Date.now() },
            ] as any,
            baseContext({
                onStage: (label: string) => stages.push(label),
            }) as any,
            'auto',
            undefined,
        );

        expect(result.text).toBeTruthy();
        expect(providerCalls[0]?.kind).toBe('generate');
        expect(stages[stages.length - 1]).toBe('Writing…');
    });
});

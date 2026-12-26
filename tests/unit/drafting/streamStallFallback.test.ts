import { describe, it, expect, vi, afterEach } from 'vitest';
import { streamDraft } from '../../../src/services/geminiService';

// ─── DEB-01 (2026-12-26): the 90s no-first-chunk stall killed the WHOLE ─────
// ladder. Production evidence (grand-starfish-982, 2026-12-26 03:11Z):
// `[DraftPro] No chunks received for 90s — aborting (stream genuinely stalled)`
// → `Drafting error: AbortError` → empty editor. The first ladder entry
// (gemini-4-hydrogen) hung before its first chunk and the editor's outer
// inactivity abort took out the healthy flash fallback with it.
//
// The fix: streamDraft owns a PER-ATTEMPT no-first-chunk guard — each model
// attempt gets its own AbortController; no first chunk within the budget
// aborts ONLY that attempt and the ladder falls through. The caller's outer
// signal still owns the whole-run abort (user cancel / safety timeout).
// These tests pin that contract with stubbed fetch (the viaServerProxy
// stream path is a plain fetch to /ai/stream).

const SSE_HEADERS = { 'Content-Type': 'text/event-stream' };
const enc = new TextEncoder();

/** A Gemini-shaped SSE Response that streams one text chunk then ends. */
function sseResponse(text: string): Response {
    const stream = new ReadableStream({
        start(controller) {
            controller.enqueue(enc.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`));
            controller.enqueue(enc.encode('data: [DONE]\n\n'));
            controller.close();
        },
    });
    return new Response(stream, { status: 200, headers: SSE_HEADERS });
}

/** A Response whose body behaves like a hung real fetch: never emits, and
 *  the reader rejects with AbortError the moment its signal aborts. */
function hangingResponse(signal: AbortSignal): Response {
    const stream = new ReadableStream({
        start(controller) {
            const onAbort = () => {
                try { controller.error(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })); } catch { /* already errored */ }
            };
            if (signal.aborted) onAbort();
            else signal.addEventListener('abort', onAbort, { once: true });
        },
    });
    return new Response(stream, { status: 200, headers: SSE_HEADERS });
}

const minimalContext = () => ({
    appState: {
        firmDetails: {
            product: 'vega',
            aiSettings: { aiProvider: 'gemini', firmGeminiKeySet: true },
        },
    },
    currentUser: { email: 'counsel@demo.test' },
} as any);

async function seedBearer(): Promise<void> {
    // node env: polyfill the storages serverProxyStream's bearer reader uses.
    const store = () => {
        const m = new Map<string, string>();
        return {
            getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
            setItem: (k: string, v: string) => { m.set(k, v); },
            removeItem: (k: string) => { m.delete(k); },
            clear: () => m.clear(),
        };
    };
    (globalThis as any).sessionStorage = (globalThis as any).sessionStorage || store();
    (globalThis as any).localStorage = (globalThis as any).localStorage || store();
    (globalThis as any).sessionStorage.setItem('practicepro_session_bearer:web', 'test-bearer');
}

describe('streamDraft — per-attempt no-first-chunk stall guard (DEB-01)', () => {
    afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

    it('falls through to the next ladder model when attempt 1 hangs before its first chunk', async () => {
        await seedBearer();
        const modelsSeen: string[] = [];
        let call = 0;
        const fetchStub = vi.fn((_url: any, init: any) => {
            try { modelsSeen.push(JSON.parse(init?.body)?.model); } catch { modelsSeen.push('?'); }
            call++;
            if (call === 1) return Promise.resolve(hangingResponse(init?.signal));
            return Promise.resolve(sseResponse('DEMAND LETTER — FLASH FALLBACK'));
        });
        vi.stubGlobal('fetch', fetchStub);

        const chunks: string[] = [];
        await streamDraft(
            [{ role: 'user', content: 'Draft a formal demand letter for N2,400,000.' }],
            minimalContext(),
            (t) => chunks.push(t),
            undefined,                       // no outer signal — only the guard aborts
            { firstChunkStallMs: 150 },      // fast test budget
        );

        expect(modelsSeen[0]).toBe('gemini-4-hydrogen');  // pro-first ladder head
        expect(modelsSeen[1]).toBe('gemini-2.5-flash');   // fell through
        expect(chunks.join('')).toContain('FLASH FALLBACK');
        expect(fetchStub.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    it('never aborts a healthy attempt — first chunk disarms the stall guard', async () => {
        await seedBearer();
        const fetchStub = vi.fn((_url: any, _init: any) =>
            new Promise<Response>(async (resolve) => {
                await new Promise(r => setTimeout(r, 80)); // thinking — longer than nothing, shorter than the guard
                resolve(sseResponse('HEALTHY DRAFT'));
            })
        );
        vi.stubGlobal('fetch', fetchStub);

        const chunks: string[] = [];
        await streamDraft(
            [{ role: 'user', content: 'Draft a tenancy notice.' }],
            minimalContext(),
            (t) => chunks.push(t),
            undefined,
            { firstChunkStallMs: 1200 },
        );
        expect(chunks.join('')).toBe('HEALTHY DRAFT');
        expect(fetchStub).toHaveBeenCalledTimes(1);
    });

    it('an outer abort (user cancel) still ends the whole run — no silent fallback', async () => {
        await seedBearer();
        const fetchStub = vi.fn((_url: any, init: any) =>
            Promise.resolve(hangingResponse(init?.signal ?? new AbortController().signal))
        );
        vi.stubGlobal('fetch', fetchStub);
        const outer = new AbortController();

        const run = streamDraft(
            [{ role: 'user', content: 'Draft a demand letter.' }],
            minimalContext(),
            () => {},
            outer.signal,
            { firstChunkStallMs: 60_000 },   // long — the cancel, not the guard, must fire
        );
        setTimeout(() => outer.abort(), 40);
        await expect(run).rejects.toThrow();
        expect(fetchStub).toHaveBeenCalledTimes(1); // no attempt 2 after user cancel
    }, 15000);
});

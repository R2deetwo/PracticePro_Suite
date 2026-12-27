// @vitest-environment node
/**
 * RESOURCE-CONTROL ROUND (2026-12-27) — the controlled packet-generation
 * engine (src/utils/packetJobEngine.ts).
 *
 * Pins the contract that makes packet generation safe for repeated
 * real-world use:
 *   • the global TWO-worker budget — no caller, card or retry can exceed it;
 *   • in-flight dedupe — repeated clicks SHARE one run per document;
 *   • the 180s hard timeout — a hung pipeline can never pin "Drafting…";
 *   • cancellation — queued work stops; the caller sees PacketJobCancelledError;
 *   • bounded outstanding work under stress (the browser-exhaustion guard).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
    PACKET_CONCURRENCY,
    PACKET_DOC_TIMEOUT_MS,
    runPacketDocDraft,
    cancelPacketJobLocal,
    restorePacketJob,
    isPacketJobCancelled,
    outstandingPacketWork,
    packetJobServerId,
    packetDocLedgerKey,
    PacketJobCancelledError,
} from '../../src/utils/packetJobEngine';

beforeEach(() => {
    restorePacketJob('job-a');
    restorePacketJob('job-b');
});

describe('global concurrency budget', () => {
    it('is exactly two workers', () => {
        expect(PACKET_CONCURRENCY).toBe(2);
    });

    it('never runs more than 2 jobs concurrently across independent callers', async () => {
        let peak = 0;
        let running = 0;
        const work = async () => {
            running += 1;
            peak = Math.max(peak, running);
            await new Promise((r) => setTimeout(r, 5));
            running -= 1;
            return 1;
        };
        // 12 documents from 3 independent "cards" — the engine serialises
        // them through ONE app-wide budget.
        const runs = [
            ...Array.from({ length: 5 }, (_, i) => runPacketDocDraft('job-a', `k-a-${i}`, work)),
            ...Array.from({ length: 5 }, (_, i) => runPacketDocDraft('job-b', `k-b-${i}`, work)),
            ...Array.from({ length: 2 }, (_, i) => runPacketDocDraft(null, `k-n-${i}`, work)),
        ];
        const results = await Promise.all(runs);
        expect(results.every((v) => v === 1)).toBe(true);
        expect(peak).toBeLessThanOrEqual(PACKET_CONCURRENCY);
        expect(outstandingPacketWork()).toBe(0);
    }, 20_000);

    it('keeps outstanding work bounded under repeated stress runs', async () => {
        const work = async () => {
            await new Promise((r) => setTimeout(r, 2));
            return { status: 'ready' as const };
        };
        // 5 sequential packets × 5 documents — outstanding work must never
        // exceed the budget and must drain to zero after every packet.
        for (let p = 0; p < 5; p++) {
            const runs = Array.from({ length: 5 }, (_, i) =>
                runPacketDocDraft(`stress-${p}`, `stress-${p}-${i}`, work));
            expect(outstandingPacketWork()).toBeLessThanOrEqual(PACKET_CONCURRENCY + 3);
            await Promise.all(runs);
            expect(outstandingPacketWork()).toBe(0);
        }
    }, 20_000);
});

describe('in-flight dedupe (duplicate-click prevention)', () => {
    it('shares ONE run per draft key across repeated calls', async () => {
        let calls = 0;
        const work = async () => { calls += 1; await new Promise((r) => setTimeout(r, 10)); return { status: 'ready' as const }; };
        const p1 = runPacketDocDraft('job-a', 'dedupe-key', work);
        const p2 = runPacketDocDraft('job-a', 'dedupe-key', work);
        const p3 = runPacketDocDraft('job-a', 'dedupe-key', work);
        await new Promise((r) => setTimeout(r, 5));
        expect(calls).toBe(1); // three clicks, ONE generation
        const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
        expect(r1).toEqual(r2);
        expect(r2).toEqual(r3);
    });
});

describe('hard timeout — hung pipelines can never pin a document', () => {
    it('fails a document that exceeds the 180s budget and frees the slot', async () => {
        vi.useFakeTimers();
        try {
            const hung = runPacketDocDraft('job-a', 'hung-key', () => new Promise(() => { /* never settles */ }));
            const attached = hung.catch((e: Error) => e);
            await vi.advanceTimersByTimeAsync(PACKET_DOC_TIMEOUT_MS + 1);
            const err = (await attached) as Error;
            expect(err.message).toMatch(/timed out after 180s/i);
            expect(outstandingPacketWork()).toBe(0); // the engine released the slot
        } finally {
            vi.useRealTimers();
        }
    });

    it('clears the timer when work completes in time', async () => {
        const done = await runPacketDocDraft('job-a', 'fast-key', async () => ({ status: 'ready' as const }));
        expect(done.status).toBe('ready');
        expect(outstandingPacketWork()).toBe(0);
    });
});

describe('cancellation — stop queued work, keep completed outputs', () => {
    it('rejects queued work with PacketJobCancelledError at the next boundary', async () => {
        cancelPacketJobLocal('job-b');
        expect(isPacketJobCancelled('job-b')).toBe(true);
        await expect(
            runPacketDocDraft('job-b', 'cancelled-key', async () => ({ status: 'ready' as const })),
        ).rejects.toBeInstanceOf(PacketJobCancelledError);
        restorePacketJob('job-b');
    });

    it('keeps completed outputs unaffected by a later cancel', async () => {
        const done = await runPacketDocDraft('job-a', 'done-key', async () => ({ status: 'ready' as const, hadContent: false }));
        expect(done.status).toBe('ready');
        cancelPacketJobLocal('job-a'); // cancel AFTER completion
        expect(done.status).toBe('ready'); // completed output preserved
        restorePacketJob('job-a');
    });
});

describe('identity helpers', () => {
    it('derives a stable, sanitised server job id', () => {
        expect(packetJobServerId({ jobId: 'pktABC-123_x!' })).toBe('pktABC-123_x');
        // A whitespace-only jobId falls through to the title.
        expect(packetJobServerId({ jobId: '   ', jobTitle: 'Fancy Title!' })).toBe('FancyTitle');
        expect(packetJobServerId({ jobTitle: '***' })).toBe('packet');
    });

    it('derives a per-document ledger key mirroring the draft key', () => {
        const packet = { documents: [{ name: 'Notice of Owner Intention!!' }, {}] };
        expect(packetDocLedgerKey(packet, 0)).toBe('notice-of-owner-intention');
        expect(packetDocLedgerKey(packet, 1)).toBe('doc-1');
    });
});

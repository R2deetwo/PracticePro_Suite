/**
 * aloaPhaseRReliability.test.ts — PHASE R (2026-12-17) conversation
 * reliability contracts for the ALOA/ARIA chat.
 *
 * USER CONTEXT (Phase 0 audit): "ALOA thinks indefinitely with no response;
 * the response is visible only after navigating away and back; sometimes
 * never." The audit root-caused five failure windows sharing one structural
 * cause — aloaMessages had no persisted lifecycle and history was a one-shot
 * fetch whose async write raced the live stream.
 *
 * THE CONTRACTS PINNED HERE (src/utils/aloaMessageMerge.ts):
 *   1. Reactive merge — server rows and the optimistic layer combine
 *      deterministically; same-id optimistic entries are the live view and
 *      keep the server row's position (no stale-overwrite race is possible).
 *   2. Conversation scoping — an optimistic entry tagged for conversation A
 *      never renders under conversation B (audit §3.3: stale tail under the
 *      new header).
 *   3. Orphan resolution — server rows stuck in queued/streaming with no
 *      in-page optimistic counterpart are resolved READ-TIME:
 *      fresh → pending-elsewhere (honest in-flight), stale (beyond the
 *      request-queue deadline) → failed card with retryPrompt resolved from
 *      the preceding user message (the audit's stuck-turn sweep, no cron).
 *   4. Legacy rows without status are treated as completed (no migration).
 *   5. stripMergeInternals — merge-internal fields never leak into payloads
 *      or saves.
 */
import { describe, it, expect } from 'vitest';
import { mergeAloaHistory, stripMergeInternals, STALE_TURN_MS } from '../../src/utils/aloaMessageMerge';

const NOW = 1_800_000_000_000;
const CONV = 'conv-A';

const serverRow = (over: Record<string, any>) => ({
    _id: over.id, id: over.id, conversationId: CONV, firmId: 'f1',
    createdAt: NOW - 60_000, ...over,
});

describe('mergeAloaHistory — server/optimistic merge (F4/F5: no stale overwrite)', () => {
    it('renders server history alone when the optimistic layer is empty (fresh mount)', () => {
        const rows = [serverRow({ id: 'u1', role: 'user', content: 'Q' }), serverRow({ id: 'm1', role: 'model', content: 'A' })];
        const out = mergeAloaHistory(rows, [] as any, { conversationId: CONV, now: NOW });
        expect(out.map(m => m.id)).toEqual(['u1', 'm1']);
    });

    it('an in-flight optimistic placeholder overlays its server row live (stream chunks survive a remount)', () => {
        // The row exists server-side from the Phase R early insert (status
        // streaming, empty content); the optimistic layer holds the growing text.
        const rows = [
            serverRow({ id: 'u1', role: 'user', content: 'Q', turnId: 't1' }),
            serverRow({ id: 'm1', role: 'model', content: '', status: 'streaming', statusUpdatedAt: NOW - 5_000, turnId: 't1' }),
        ];
        const optimistic = [
            { id: 'u1', role: 'user', content: 'Q', __convId: CONV },
            { id: 'm1', role: 'model', content: 'Partial streamed text', __convId: CONV },
        ];
        const out = mergeAloaHistory(rows, optimistic as any, { conversationId: CONV, now: NOW });
        expect(out.map(m => m.id)).toEqual(['u1', 'm1']);      // server position kept
        expect(out[1].content).toBe('Partial streamed text');  // live view wins
        expect(out[1]._pendingElsewhere).toBeUndefined();      // NOT an orphan — it is in-page
    });

    it('appends optimistic-only turns (queued behind the reactive query) at the end', () => {
        const rows = [serverRow({ id: 'u0', role: 'user', content: 'old Q' }), serverRow({ id: 'm0', role: 'model', content: 'old A' })];
        const optimistic = [{ id: 'u1', role: 'user', content: 'new Q', __convId: CONV }, { id: 'm1', role: 'model', content: '', __convId: CONV }];
        const out = mergeAloaHistory(rows, optimistic as any, { conversationId: CONV, now: NOW });
        expect(out.map(m => m.id)).toEqual(['u0', 'm0', 'u1', 'm1']);
    });

    it('handles undefined server history (query warming up) by showing the optimistic layer only', () => {
        const optimistic = [{ id: 'u1', role: 'user', content: 'Q', __convId: CONV }];
        const out = mergeAloaHistory(undefined, optimistic as any, { conversationId: CONV, now: NOW });
        expect(out.map(m => m.id)).toEqual(['u1']);
    });
});

describe('mergeAloaHistory — conversation scoping (audit §3.3: stale tail)', () => {
    it('entries tagged for another conversation never leak into this view', () => {
        const rows = [serverRow({ id: 'mB', role: 'model', content: 'B history' })];
        const optimistic = [
            { id: 'mA', role: 'model', content: 'A in-flight turn', __convId: 'conv-A' },
            { id: 'uA', role: 'user', content: 'A question', __convId: 'conv-A' },
        ];
        const out = mergeAloaHistory(rows, optimistic as any, { conversationId: 'conv-B', now: NOW });
        expect(out.map(m => m.id)).toEqual(['mB']);
    });

    it('switching back to the conversation restores its in-flight turn', () => {
        const rows = [serverRow({ id: 'mB', role: 'model', content: 'B history' })];
        const optimistic = [{ id: 'mA', role: 'model', content: 'A streaming…', __convId: 'conv-A' }];
        const outA = mergeAloaHistory(rows, optimistic as any, { conversationId: 'conv-A', now: NOW });
        expect(outA.some(m => m.id === 'mA')).toBe(true);
    });

    it('untagged legacy entries keep the legacy active-conversation behaviour', () => {
        const rows = [] as any[];
        const optimistic = [{ id: 'uX', role: 'user', content: 'legacy' }];
        const out = mergeAloaHistory(rows, optimistic as any, { conversationId: CONV, now: NOW });
        expect(out.map(m => m.id)).toEqual(['uX']);
    });
});

describe('mergeAloaHistory — orphaned live rows (the stuck-turn sweep, read-time)', () => {
    it('a FRESH streaming orphan (its generating page died) renders as pending-elsewhere', () => {
        const rows = [
            serverRow({ id: 'u1', role: 'user', content: 'Q', turnId: 't1' }),
            serverRow({ id: 'm1', role: 'model', content: '', status: 'streaming', statusUpdatedAt: NOW - 20_000, turnId: 't1' }),
        ];
        const out = mergeAloaHistory(rows, [] as any, { conversationId: CONV, now: NOW });
        expect(out[1]._pendingElsewhere).toBe(true);
        expect(out[1].isError).toBeFalsy();
        expect(out[1].content).toBe('');
    });

    it('a STALE streaming orphan becomes an honest failed card with retryPrompt from the preceding user message', () => {
        const rows = [
            serverRow({ id: 'u1', role: 'user', content: 'What is the filing deadline?' }),
            serverRow({ id: 'm1', role: 'model', content: '', status: 'streaming', statusUpdatedAt: NOW - STALE_TURN_MS - 1 }),
        ];
        const out = mergeAloaHistory(rows, [] as any, { conversationId: CONV, now: NOW });
        expect(out[1].status).toBe('failed');
        expect(out[1].isError).toBe(true);
        expect(out[1].retryPrompt).toBe('What is the filing deadline?');
        expect(out[1]._staleOrphan).toBe(true);
        expect(String(out[1].content)).toContain("didn't arrive");
    });

    it('a stale QUEUED orphan resolves the same way (queued before generation started)', () => {
        const rows = [
            serverRow({ id: 'u1', role: 'user', content: 'Q' }),
            serverRow({ id: 'm1', role: 'model', content: '', status: 'queued', statusUpdatedAt: NOW - STALE_TURN_MS - 1 }),
        ];
        const out = mergeAloaHistory(rows, [] as any, { conversationId: CONV, now: NOW });
        expect(out[1].status).toBe('failed');
        expect(out[1].retryPrompt).toBe('Q');
    });

    it('persisted failed rows render as error cards untouched (they already carry the card)', () => {
        const rows = [serverRow({ id: 'm1', role: 'model', content: '**Request Timed Out**', status: 'failed', isError: true, retryPrompt: 'Q', statusUpdatedAt: NOW - 5_000 })];
        const out = mergeAloaHistory(rows, [] as any, { conversationId: CONV, now: NOW });
        expect(out[0].isError).toBe(true);
        expect(out[0]._staleOrphan).toBeUndefined();
        expect(out[0].retryPrompt).toBe('Q');
    });

    it('rows without a status (pre-Phase-R data) are treated as completed — no migration needed', () => {
        const rows = [serverRow({ id: 'm1', role: 'model', content: 'legacy answer' })];
        const out = mergeAloaHistory(rows, [] as any, { conversationId: CONV, now: NOW });
        expect(out[0].status).toBe('completed');
        expect(out[0].content).toBe('legacy answer');
    });

    it('partial text on a stale orphan is preserved in the failed card (F2: no silent wipe)', () => {
        const rows = [
            serverRow({ id: 'u1', role: 'user', content: 'Q' }),
            serverRow({ id: 'm1', role: 'model', content: 'The limitation period for recovery of possession is 12', status: 'streaming', statusUpdatedAt: NOW - STALE_TURN_MS - 1 }),
        ];
        const out = mergeAloaHistory(rows, [] as any, { conversationId: CONV, now: NOW });
        // The partial text rides along on the failed card rather than vanishing.
        expect(out[1].status).toBe('failed');
        expect(out[1].content).toContain('The limitation period for recovery of possession is 12');
        expect(out[1].retryPrompt).toBe('Q');
    });
});

describe('stripMergeInternals', () => {
    it('strips merge-internal and underscore-prefixed fields before payloads/saves', () => {
        const msg = {
            id: 'm1', role: 'model', content: 'A',
            __convId: CONV, _staleOrphan: true, _pendingElsewhere: false,
            _private: 1, status: 'completed',
        };
        const clean = stripMergeInternals(msg as any);
        expect(clean).toEqual({ id: 'm1', role: 'model', content: 'A', status: 'completed' });
    });

    it('keeps retryPrompt and lifecycle fields (they are persisted by design)', () => {
        const msg = { id: 'm1', role: 'model', content: 'A', retryPrompt: 'Q', status: 'failed', turnId: 't1' };
        const clean = stripMergeInternals(msg as any);
        expect(clean.retryPrompt).toBe('Q');
        expect(clean.status).toBe('failed');
        expect(clean.turnId).toBe('t1');
    });
});

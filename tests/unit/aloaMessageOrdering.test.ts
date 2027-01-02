/**
 * aloaMessageOrdering — the chronological-flow contract for the ARIA/ALOA
 * conversation (2026-12-23 master repair).
 *
 * ROOT CAUSE of the ordering defect: optimistic messages were created
 * WITHOUT createdAt. normalizeAloaMessage maps (createdAt ?? timestamp) →
 * sentAt via toEpochMs, which returns 0 for undefined — and MessageThread's
 * defensive oldest-first sort then placed EVERY freshly-sent turn ABOVE the
 * entire history until reload. The fixes pinned here:
 *   1. Every optimistic creation site stamps createdAt.
 *   2. The defensive sort carries an id tie-breaker (deterministic order for
 *      equal timestamps).
 *   3. No container reverses the array (no flex-col-reverse, no .reverse()).
 *   4. Streaming updates REPLACE the placeholder by id (no duplicates).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeAloaMessage, toEpochMs } from '../../src/messaging/model';
import { mergeAloaHistory } from '../../src/utils/aloaMessageMerge';

const repoRoot = join(__dirname, '..', '..');
const chatSrc = readFileSync(join(repoRoot, 'src', 'components', 'aloa', 'AloaChat.tsx'), 'utf-8');
const providerSrc = readFileSync(join(repoRoot, 'src', 'contexts', 'AloaProvider.tsx'), 'utf-8');
const threadSrc = readFileSync(join(repoRoot, 'src', 'components', 'messaging', 'MessageThread.tsx'), 'utf-8');

/** Mirror of the thread's defensive sort (with the new tie-breaker). */
const threadOrder = (msgs: { id: string; sentAt: number }[]) =>
    [...msgs].sort((a, b) => (a.sentAt - b.sentAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(m => m.id);

describe('ordering — normalize + thread sort reproduce chronological flow', () => {
    it('timestamped messages sort oldest-first, newest at the bottom', () => {
        const rows = [
            { id: 'a', createdAt: 1000 },
            { id: 'b', createdAt: 3000 },
            { id: 'c', createdAt: 2000 },
        ].map(normalizeAloaMessage);
        expect(threadOrder(rows.map(r => ({ id: r.id, sentAt: r.sentAt })))).toEqual(['a', 'c', 'b']);
    });

    it('messages WITHOUT createdAt sort as 0 (top) — why stamping is mandatory', () => {
        const u = normalizeAloaMessage({ id: 'fresh', role: 'user', content: 'hi' });
        expect(u.sentAt).toBe(0);
    });

    it('an unstamped fresh turn would jump ABOVE history — stamped, it stays at the bottom', () => {
        const history = [
            { id: 'old-1', role: 'model', content: 'welcome', createdAt: 1000 },
            { id: 'old-2', role: 'user', content: 'HELLO', createdAt: 2000 },
        ].map(normalizeAloaMessage);
        const stamped = normalizeAloaMessage({ id: 'new-1', role: 'user', content: 'again', createdAt: 9000 });
        const unstamped = normalizeAloaMessage({ id: 'new-2', role: 'user', content: 'again' });
        expect(threadOrder([...history, { id: stamped.id, sentAt: stamped.sentAt }]).at(-1)).toBe('new-1');
        expect(threadOrder([...history, { id: unstamped.id, sentAt: unstamped.sentAt }])[0]).toBe('new-2');
    });

    it('equal timestamps resolve deterministically (id tie-breaker), not by engine luck', () => {
        const a = { id: 'aaa', sentAt: 5000 };
        const b = { id: 'bbb', sentAt: 5000 };
        const once = threadOrder([b, a]);
        const twice = threadOrder([a, b]);
        expect(once).toEqual(twice);
        expect(once).toEqual(['aaa', 'bbb']);
    });

    it('toEpochMs never produces NaN (NaN would poison every sort comparison)', () => {
        expect(toEpochMs(undefined)).toBe(0);
        expect(toEpochMs('garbage')).toBe(0);
        expect(toEpochMs(new Date('nope'))).toBe(0);
    });
});

describe('ordering — every optimistic creation site stamps createdAt (source contract)', () => {
    it('AloaChat stamps createdAt: Date.now() on user sends, placeholders, tool bubbles, finals and error cards', () => {
        expect(chatSrc).toContain("createdAt: Date.now(),\n            content: content.trim() || '(attachment)',"); // newUserMsg
        expect(chatSrc).toContain("{ id: streamMsgId, role: 'model', content: '', turnId, createdAt: Date.now() }"); // placeholder
        expect(chatSrc).toContain("createdAt: (m as any).createdAt ?? Date.now(), __convId: retryConv"); // retry patch
        expect(chatSrc).toMatch(/const modelMsg: AloaMessage = \{\s*\n\s*id: streamMsgId,\s*\n\s*role: 'model',\s*\n\s*\/\/ ORDERING CONTRACT/);
        expect(chatSrc).toMatch(/const errorMsgObj: AloaMessage = \{\s*\n\s*id: errorId,\s*\n\s*role: 'model',\s*\n\s*\/\/ ORDERING CONTRACT/);
    });

    it('AloaProvider stamps createdAt on tool follow-ups', () => {
        expect(providerSrc).toMatch(/const followUp: AloaMessage = \{\s*\n\s*id: Math\.random\(\)\.toString\(36\)\.substr\(2, 9\),\s*\n\s*role: 'model',\s*\n\s*\/\/ 2026-12-23 ordering contract/);
    });

    it('AloaMessage type carries the optional createdAt field', () => {
        const typesSrc = readFileSync(join(repoRoot, 'src', 'types.ts'), 'utf-8');
        expect(typesSrc).toMatch(/export interface AloaMessage \{ id: string; role: 'user' \| 'model' \| 'tool'; \/\*\* Epoch-ms creation stamp[^*]*\*\/ createdAt\?: number;/);
    });
});

describe('ordering — no reversal, no duplicate turns (source contract)', () => {
    it('no chat container uses flex-col-reverse or .reverse() for layout', () => {
        expect(chatSrc).not.toContain('flex-col-reverse');
        expect(threadSrc).not.toContain('flex-col-reverse');
        expect(threadSrc).not.toContain('.reverse()');
    });

    it('the thread sorts with the id tie-breaker (deterministic ties)', () => {
        expect(threadSrc).toContain('(a.id < b.id ? -1 : a.id > b.id ? 1 : 0)');
    });

    it('streaming updates replace the placeholder by id — no duplicate message is appended', () => {
        // 2027-01-02: whitespace-tolerant matching — the stream callback's
        // nesting depth is layout, not contract; the REPLACE-by-id semantics
        // (and the absence of any append of streamMsgId) are the contract.
        expect(chatSrc).toMatch(/prev\.map\(m =>\s*\n\s*m\.id === streamMsgId \? \{ \.\.\.m, content:/);
        expect(chatSrc).toContain('prev.map(m => m.id === streamMsgId ? modelMsg : m)');
    });

    it('Retry reuses the failed turn id — no new user message is appended', () => {
        expect(chatSrc).toContain('const isTurnRetry = !!opts?.retryOfMessageId;');
        expect(chatSrc).toContain('const streamMsgId = isTurnRetry ? opts!.retryOfMessageId! : uuidv4();');
    });
});

describe('ordering — the merge layer (Phase R) stays conversation-safe', () => {
    it('server rows sort defensively by createdAt and optimistic rows overlay by id, position kept', () => {
        const server = [
            { id: 's2', createdAt: 2000, role: 'model', content: 'server answer', status: 'completed' },
            { id: 's1', createdAt: 1000, role: 'user', content: 'question', status: 'completed' },
        ];
        const merged = mergeAloaHistory(server, [], { conversationId: 'c1', now: 5000 });
        expect(merged.map(m => m.id)).toEqual(['s1', 's2']);
    });

    it('a streaming optimistic entry wins its server row while keeping the row position', () => {
        const server = [{ id: 'x', createdAt: 1000, role: 'model', content: '', status: 'streaming', statusUpdatedAt: 1000 }];
        const opt = [{ id: 'x', role: 'model', content: 'partial…', createdAt: 1000, __convId: 'c1' }];
        const merged = mergeAloaHistory(server, opt as any, { conversationId: 'c1', now: 2000 });
        expect(merged).toHaveLength(1);
        expect(merged[0].content).toBe('partial…');
    });

    it('optimistic rows tagged for ANOTHER conversation never leak into this view', () => {
        const server = [{ id: 's1', createdAt: 1000, role: 'user', content: 'q', status: 'completed' }];
        const opt = [{ id: 'o1', role: 'model', content: 'other conv tail', __convId: 'other' }];
        const merged = mergeAloaHistory(server, opt as any, { conversationId: 'c1', now: 5000 });
        expect(merged.map(m => m.id)).toEqual(['s1']);
    });

    it('a stale orphaned streaming row resolves into an honest failed card, not a fake answer', () => {
        const server = [{ id: 'orphan', createdAt: 0, role: 'model', content: '', status: 'streaming', statusUpdatedAt: 0 }];
        const merged = mergeAloaHistory(server, [], { conversationId: 'c1', now: 500_000 });
        expect(merged[0].status).toBe('failed');
        expect(merged[0].isError).toBe(true);
    });
});

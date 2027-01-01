// @vitest-environment jsdom
/**
 * Storage management (Offline-First Part H1) — least-recently-used eviction
 * over DISPOSABLE cached documents only, with real IndexedDB semantics
 * (fake-indexeddb).
 *
 * Rules pinned here (the brief's "never evict" list):
 *   - pending mutations, conflicts and snapshots are never touched at all;
 *   - a document with unsynchronised local edits (pendingEdits) is never evicted;
 *   - a document referenced by a still-pending queue operation is never evicted;
 *   - a document named in the caller's protect set is never evicted;
 *   - everything else goes least-recently-used first, until the budget is met.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import {
    putOfflineDocument, getOfflineDocument, listDocumentUsage, evictDisposableDocuments,
    touchOfflineDocument, putQueueItem, putSnapshot, putConflict, countLocalRecords, deleteOfflineDocument,
    setLocalDatabaseBackendForTests, purgeAllLocalData,
} from '../../src/services/offline/localDatabase';

const FIRM = 'firm-storage-test';

async function seedDoc(id: string, size: number, savedAt: number, extra: Record<string, unknown> = {}) {
    await putOfflineDocument({
        firmId: FIRM, documentId: id, title: `Doc ${id}`,
        content: 'x'.repeat(size), savedAt, ...extra,
    } as any);
}

describe('storage management — usage report and protection', () => {
    beforeEach(async () => {
        setLocalDatabaseBackendForTests('indexeddb' as any);
        await purgeAllLocalData(); // the fake IndexedDB lives for the whole file — isolate every test
    });

    it('reports size, LRU time and a protection reason for every cached document', async () => {
        await seedDoc('a', 100, 1000);
        await seedDoc('b', 10, 2000, { pendingEdits: true });
        await putQueueItem({ id: 'op-1', firmId: FIRM, mutationName: 'updateItem', timestamp: 1, args: { documentId: 'c' }, label: 'doc c edit', status: 'pending' } as any);
        await seedDoc('c', 10, 3000);
        await touchOfflineDocument(FIRM, 'a', 5000);
        const rows = await listDocumentUsage(['g']);
        const byId = Object.fromEntries(rows.map((r) => [r.documentId, r]));
        expect(byId.a.protected).toBe(false);
        expect(byId.a.sizeBytes).toBe(100 * 2 + 'Doc a'.length * 2);
        expect(byId.a.lastAccessedAt).toBe(5000);
        expect(byId.b).toMatchObject({ protected: true, protectedReason: 'pending_edits' });
        expect(byId.c).toMatchObject({ protected: true, protectedReason: 'queued_operation' });
    });

    it('a queue item that is done or dead no longer protects its document', async () => {
        await seedDoc('d', 10, 10);
        await putQueueItem({ id: 'op-done', firmId: FIRM, mutationName: 'updateItem', timestamp: 1, args: { documentId: 'd' }, label: 'x', status: 'done', doneAt: 2 } as any);
        const rows = await listDocumentUsage();
        expect(rows.find((r) => r.documentId === 'd')?.protected).toBe(false);
    });
});

describe('storage management — LRU eviction', () => {
    beforeEach(async () => {
        setLocalDatabaseBackendForTests('indexeddb' as any);
        await purgeAllLocalData();
    });

    async function seedWorld() {
        await seedDoc('old', 400, 1000);
        await seedDoc('mid', 400, 2000);
        await seedDoc('new', 400, 3000);
        await seedDoc('edited', 400, 10, { pendingEdits: true });
        await putQueueItem({ id: 'op-q', firmId: FIRM, mutationName: 'updateItem', timestamp: 1, args: { documentId: 'queued' }, label: 'q', status: 'pending' } as any);
        await seedDoc('queued', 400, 20);
        await seedDoc('kept', 400, 30);
        await putSnapshot({ firmId: FIRM, state: { matters: [] }, cachedAt: 1 });
        await putConflict({ id: 'c1', firmId: FIRM, table: 'matters', recordId: 'm1', label: 'c', localEdit: {}, serverAfter: null, detectedAt: 1, queueItemId: 'op-q' } as any);
    }

    const sizeOf = async (id: string) => (await listDocumentUsage()).find((r) => r.documentId === id)!.sizeBytes;

    it('evicts least-recently-used first under a byte budget and never touches protected rows, the queue, conflicts or the snapshot', async () => {
        await seedWorld();
        // A budget that exactly two evictions can meet: keep everything except `old` and `mid`.
        const rows = await listDocumentUsage(['kept']);
        const total = rows.reduce((a, r) => a + r.sizeBytes, 0);
        const budget = total - (await sizeOf('old')) - (await sizeOf('mid'));
        const res = await evictDisposableDocuments({ maxBytes: budget, protect: ['kept'] });
        expect(res.protectedCount).toBe(3); // edited (pending edits), queued (pending op), kept (caller)
        expect(res.evicted.map((e) => e.documentId)).toEqual(['old', 'mid']);
        expect(await getOfflineDocument(FIRM, 'old')).toBeNull();
        expect(await getOfflineDocument(FIRM, 'mid')).toBeNull();
        for (const id of ['new', 'edited', 'queued', 'kept']) expect(await getOfflineDocument(FIRM, id)).not.toBeNull();
        expect(res.freedBytes).toBe(res.evicted.reduce((a, e) => a + e.sizeBytes, 0));
        expect(res.remainingBytes).toBe(budget);
        const counts = await countLocalRecords();
        expect(counts.queue).toBe(1);
        expect(counts.conflicts).toBe(1);
        expect(counts.snapshots).toBe(1);
        expect(counts.documents).toBe(4);
    });

    it('touchOfflineDocument makes a row recently used, so eviction skips it in favour of an older one', async () => {
        await seedWorld();
        await touchOfflineDocument(FIRM, 'old', 9_999_999);
        // Keep everything except exactly one document's worth of bytes: the LRU victim is `mid`, not the touched `old`.
        const rows = await listDocumentUsage(['kept']);
        const total = rows.reduce((a, r) => a + r.sizeBytes, 0);
        const budget = total - (await sizeOf('mid'));
        const res = await evictDisposableDocuments({ maxBytes: budget, protect: ['kept'] });
        expect(res.evicted.map((e) => e.documentId)).toEqual(['mid']);
        expect(await getOfflineDocument(FIRM, 'old')).not.toBeNull();
        expect(await getOfflineDocument(FIRM, 'new')).not.toBeNull();
    });

    it('without a budget, evicts the oldest share of the DISPOSABLE set only', async () => {
        await seedWorld();
        const rows = await listDocumentUsage(['kept']);
        const disposable = rows.filter((r) => !r.protected);
        expect(disposable.map((r) => r.documentId).sort()).toEqual(['mid', 'new', 'old']);
        const res = await evictDisposableDocuments({ fraction: 0.5, protect: ['kept'] });
        // half of the disposable bytes: the oldest goes, then the next until the remaining is under the target
        expect(res.evicted.map((e) => e.documentId)).toEqual(['old', 'mid']);
        expect(res.protectedCount).toBe(3);
        expect(await getOfflineDocument(FIRM, 'new')).not.toBeNull();
    });

    it('never evicts when every document is protected — and says so', async () => {
        await seedDoc('edited', 100, 1, { pendingEdits: true });
        const res = await evictDisposableDocuments({ maxBytes: 0 });
        expect(res.evicted).toEqual([]);
        expect(res.protectedCount).toBe(1);
        expect(res.remainingBytes).toBeGreaterThan(0);
    });
});

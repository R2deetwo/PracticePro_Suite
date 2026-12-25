// @vitest-environment jsdom
/**
 * localDatabase — behavioural pins for the general-purpose IndexedDB
 * persistence layer (src/services/offline/localDatabase.ts).
 *
 * Runs against fake-indexeddb: real IDB semantics (transactions, upgrade
 * blocks, indexes) in Node — the same contract the browser gives us.
 *
 * Owner brief Part B2/B3/I: schema versioning, firm isolation, purge on
 * sign-out, queue durability, conflict records, offline documents.
 */

import {
    describe, it, expect, beforeAll, beforeEach,
} from 'vitest';
import 'fake-indexeddb/auto';
import {
    putSnapshot,
    getSnapshot,
    getAllSnapshots,
    deleteSnapshot,
    putQueueItems,
    getAllQueueItems,
    deleteQueueItem,
    deleteQueueItems,
    putConflict,
    getAllConflicts,
    deleteConflict,
    putOfflineDocument,
    getOfflineDocument,
    listOfflineDocuments,
    deleteOfflineDocument,
    putMeta,
    getMeta,
    purgeAllLocalData,
    LOCAL_DB_NAME,
    LOCAL_DB_VERSION,
    snapshotKey,
    documentKey,
    localDatabaseBackend,
    type QueueRecord,
} from '../../src/services/offline/localDatabase';

beforeAll(() => {
    // fake-indexeddb/auto registers globalThis.indexedDB — the module's
    // backend classification must now see it.
    expect(localDatabaseBackend()).toBe('indexeddb');
});

beforeEach(async () => {
    // Isolate every test: clear all stores through the public purge path —
    // which is ALSO the sign-out behaviour under test.
    await purgeAllLocalData();
});

describe('schema', () => {
    it('opens a versioned database (schema versioning, not ad-hoc)', async () => {
        const req = indexedDB.open(LOCAL_DB_NAME);
        const db = await new Promise<IDBDatabase>((resolve) => {
            req.onsuccess = () => resolve(req.result);
        });
        expect(db.version).toBe(LOCAL_DB_VERSION);
        for (const store of ['snapshots', 'queue', 'conflicts', 'documents', 'meta']) {
            expect(db.objectStoreNames.contains(store)).toBe(true);
        }
        db.close();
    });

    it('snapshot keys are firm-scoped', () => {
        expect(snapshotKey('firm_1')).toBe('firm:firm_1');
        expect(snapshotKey(null)).toBe('firm:none');
        expect(documentKey('firm_1', 'doc_9')).toBe('firm:firm_1:doc:doc_9');
    });
});

describe('snapshots — the durable appState cache', () => {
    it('round-trips a firm snapshot', async () => {
        await putSnapshot({
            firmId: 'firm_1',
            state: { matters: [{ id: 'm1', title: 'Ade v. Okon' }] },
            cachedAt: 1234,
        });
        const rec = await getSnapshot('firm_1');
        expect(rec).not.toBeNull();
        expect(rec!.firmId).toBe('firm_1');
        expect(rec!.cachedAt).toBe(1234);
        expect((rec!.state as any).matters[0].title).toBe('Ade v. Okon');
    });

    it('one write per firm — the newer record REPLACES the older (no dup truth)', async () => {
        await putSnapshot({ firmId: 'firm_1', state: { v: 1 }, cachedAt: 1 });
        await putSnapshot({ firmId: 'firm_1', state: { v: 2 }, cachedAt: 2 });
        const rec = await getSnapshot('firm_1');
        expect((rec!.state as any).v).toBe(2);
        const all = await getAllSnapshots();
        expect(all.filter((r) => r.firmId === 'firm_1')).toHaveLength(1);
    });

    it('firm isolation: a different firm never reads another firm snapshot', async () => {
        await putSnapshot({ firmId: 'firm_1', state: { secret: 'A' }, cachedAt: 1 });
        await putSnapshot({ firmId: 'firm_2', state: { secret: 'B' }, cachedAt: 2 });
        expect((await getSnapshot('firm_1'))!.state).toEqual({ secret: 'A' });
        expect((await getSnapshot('firm_2'))!.state).toEqual({ secret: 'B' });
    });

    it('deleting the snapshot is complete', async () => {
        await putSnapshot({ firmId: 'firm_1', state: { v: 1 }, cachedAt: 1 });
        await deleteSnapshot('firm_1');
        expect(await getSnapshot('firm_1')).toBeNull();
    });
});

describe('durable mutation queue', () => {
    const item = (over: Partial<QueueRecord> & { id: string }): QueueRecord => ({
        timestamp: Date.now(),
        mutationName: 'createItem',
        args: { table: 'matters', data: { id: over.id } },
        label: 'Matter',
        status: 'pending',
        attempts: 0,
        ...over,
    });

    it('persists, lists in timestamp order, and survives "restarts" (fresh reads)', async () => {
        const base = Date.now() - 1000;
        await putQueueItems([
            item({ id: 'q2', timestamp: base + 500 }),
            item({ id: 'q1', timestamp: base }),
            item({ id: 'q3', timestamp: base + 900 }),
        ]);
        const rows = await getAllQueueItems();
        expect(rows.map((r) => r.id)).toEqual(['q1', 'q2', 'q3']);
    });

    it('op states ride the row (pending → failed with backoff metadata)', async () => {
        await putQueueItems([item({ id: 'q1', status: 'failed', attempts: 3, nextAttemptAt: 999 })]);
        const [row] = await getAllQueueItems();
        expect(row.status).toBe('failed');
        expect(row.attempts).toBe(3);
        expect(row.nextAttemptAt).toBe(999);
    });

    it('conflict rows keep both versions + the queue linkage', async () => {
        await putConflict({
            id: 'conflict_q1',
            firmId: 'firm_1',
            table: 'matters',
            recordId: 'm1',
            label: 'Matter',
            localBefore: { title: 'Old title' },
            localEdit: { title: 'My title' },
            serverAfter: { title: 'Their title', updatedAt: '2026-12-21T09:00:00.000Z' },
            detectedAt: 42,
            queueItemId: 'q1',
        });
        const rows = await getAllConflicts();
        expect(rows).toHaveLength(1);
        expect(rows[0].localBefore).toEqual({ title: 'Old title' });
        expect(rows[0].serverAfter).toMatchObject({ title: 'Their title' });
        await deleteConflict('conflict_q1');
        expect(await getAllConflicts()).toHaveLength(0);
    });

    it('deletion is exact — removing one item never touches the others', async () => {
        await putQueueItems([item({ id: 'q1' }), item({ id: 'q2' })]);
        await deleteQueueItem('q1');
        const rows = await getAllQueueItems();
        expect(rows.map((r) => r.id)).toEqual(['q2']);
    });

    it('bulk deletion removes exactly the requested ids', async () => {
        await putQueueItems([item({ id: 'q1' }), item({ id: 'q2' }), item({ id: 'q3' })]);
        await deleteQueueItems(['q1', 'q3']);
        const rows = await getAllQueueItems();
        expect(rows.map((r) => r.id)).toEqual(['q2']);
    });
});

describe('offline documents (explicit offline availability)', () => {
    it('stores and retrieves a document body for a firm', async () => {
        await putOfflineDocument({
            firmId: 'firm_1',
            documentId: 'doc_1',
            title: 'Tenancy Agreement — Flat 4',
            content: 'THIS AGREEMENT is made...',
            savedAt: 7,
        });
        const rec = await getOfflineDocument('firm_1', 'doc_1');
        expect(rec!.title).toBe('Tenancy Agreement — Flat 4');
        expect(rec!.content).toContain('THIS AGREEMENT');
    });

    it('stores binary attachments without corrupting them (ArrayBuffer bytes round-trip)', async () => {
        // ArrayBuffer bytes are deterministic under structured clone in both
        // real browsers and fake-indexeddb; Blob support rides the same
        // structured-clone mechanism in production (see the file field type).
        const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
        await putOfflineDocument({
            firmId: 'firm_1',
            documentId: 'doc_2',
            title: 'Signed PDF',
            file: { name: 'signed.pdf', type: 'application/pdf', data: bytes },
            savedAt: 8,
        });
        const rec = await getOfflineDocument('firm_1', 'doc_2');
        const restored = new Uint8Array(rec!.file!.data as ArrayBuffer);
        expect([...restored]).toEqual([1, 2, 3, 4]);
    });

    it('firm isolation: listing one firm never returns another firm documents', async () => {
        await putOfflineDocument({ firmId: 'firm_1', documentId: 'd1', title: 'A', savedAt: 1 });
        await putOfflineDocument({ firmId: 'firm_2', documentId: 'd2', title: 'B', savedAt: 2 });
        const f1 = await listOfflineDocuments('firm_1');
        expect(f1).toHaveLength(1);
        expect(f1[0].documentId).toBe('d1');
    });

    it('delete removes only the targeted document', async () => {
        await putOfflineDocument({ firmId: 'firm_1', documentId: 'd1', title: 'A', savedAt: 1 });
        await putOfflineDocument({ firmId: 'firm_1', documentId: 'd2', title: 'B', savedAt: 2 });
        await deleteOfflineDocument('firm_1', 'd1');
        expect(await getOfflineDocument('firm_1', 'd1')).toBeNull();
        expect(await getOfflineDocument('firm_1', 'd2')).not.toBeNull();
    });
});

describe('meta store', () => {
    it('stores sync cursors / schema metadata', async () => {
        await putMeta('syncCursor', { firmId: 'firm_1', cursor: 42 });
        expect(await getMeta('syncCursor')).toEqual({ firmId: 'firm_1', cursor: 42 });
        expect(await getMeta('missing')).toBeNull();
    });
});

describe('sign-out purge (device handover)', () => {
    it('purgeAllLocalData clears EVERY store AND the legacy localStorage mirrors', async () => {
        // Seed everything: durable + legacy.
        await putSnapshot({ firmId: 'firm_1', state: { v: 1 }, cachedAt: 1 });
        await putQueueItems([{
            id: 'q1', timestamp: Date.now(), mutationName: 'createItem',
            args: { table: 'matters', data: { id: 'q1' } }, label: 'Matter', status: 'pending', attempts: 0,
        }]);
        await putConflict({
            id: 'c1', firmId: 'firm_1', table: 'matters', recordId: 'm1', label: 'M',
            localBefore: null, localEdit: {}, serverAfter: null, detectedAt: 1, queueItemId: 'q1',
        });
        await putOfflineDocument({ firmId: 'firm_1', documentId: 'd1', title: 'A', savedAt: 1 });
        await putMeta('k', 'v');
        localStorage.setItem('practicepro_cached_appstate', '{"firmId":"firm_1","state":{},"cachedAt":1}');
        localStorage.setItem('practicepro_offline_queue', '[{"id":"legacy1"}]');

        await purgeAllLocalData();

        expect(await getSnapshot('firm_1')).toBeNull();
        expect(await getAllQueueItems()).toHaveLength(0);
        expect(await getAllConflicts()).toHaveLength(0);
        expect(await getOfflineDocument('firm_1', 'd1')).toBeNull();
        expect(await getMeta('k')).toBeNull();
        expect(localStorage.getItem('practicepro_cached_appstate')).toBeNull();
        expect(localStorage.getItem('practicepro_offline_queue')).toBeNull();
    });
});

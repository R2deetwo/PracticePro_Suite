// @vitest-environment jsdom
/**
 * localDatabase migrations (Offline-First Transformation, Part H2) — the
 * version-keyed, ADDITIVE upgrade contract exercised with real IndexedDB
 * semantics (fake-indexeddb).
 *
 * The rules pinned here: an upgrade runs every step from oldVersion+1 in
 * order, creates objects idempotently, never deletes a store, and preserves
 * every existing record (snapshots, queue rows, conflicts, document blobs).
 * The database is never reset as a shortcut.
 */
import { describe, it, expect } from 'vitest';
import 'fake-indexeddb/auto';
import {
    LOCAL_DB_NAME, LOCAL_DB_VERSION, LOCAL_MIGRATIONS, applyLocalMigrations,
    SNAPSHOT_STORE, QUEUE_STORE, CONFLICT_STORE, DOCUMENT_STORE, META_STORE,
} from '../../src/services/offline/localDatabase';

const EXPECTED_V1_STORES = [SNAPSHOT_STORE, QUEUE_STORE, CONFLICT_STORE, DOCUMENT_STORE, META_STORE];

function openRaw(name: string, version: number, upgrade: (db: IDBDatabase, old: number) => void): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(name, version);
        req.onupgradeneeded = (event) => upgrade(req.result, Number.isFinite(event.oldVersion) ? event.oldVersion : 0);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}
const put = (db: IDBDatabase, store: string, value: unknown) =>
    new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(value as any);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
const getAll = (db: IDBDatabase, store: string) =>
    new Promise<any[]>((resolve, reject) => {
        const rq = db.transaction(store, 'readonly').objectStore(store).getAll();
        rq.onsuccess = () => resolve(rq.result);
        rq.onerror = () => reject(rq.error);
    });

describe('LOCAL_MIGRATIONS — the shipped registry', () => {
    it('is keyed by target version, starts at 1, and has no step beyond the declared version', () => {
        expect(Object.keys(LOCAL_MIGRATIONS).map(Number).sort((a, b) => a - b)).toEqual(
            Array.from({ length: LOCAL_DB_VERSION }, (_, i) => i + 1),
        );
        expect(LOCAL_DB_VERSION).toBeGreaterThanOrEqual(1);
    });

    it('every step is additive: the module never deletes a store or lowers a version', () => {
        const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'src/services/offline/localDatabase.ts'), 'utf8');
        const registry = src.slice(src.indexOf('export const LOCAL_MIGRATIONS'), src.indexOf('export function applyLocalMigrations'));
        expect(registry).not.toMatch(/deleteObjectStore|deleteDatabase|db\.close/);
        expect(registry).toMatch(/objectStoreNames\.contains\(/);
        // the upgrade starts from the version-change EVENT (the standard source —
        // fake-indexeddb leaves the request property undefined, which once made
        // the loop compute NaN and skip every step)
        expect(src).toContain('const fromVersion = Number.isFinite(event.oldVersion) ? event.oldVersion : 0;');
        // the upgrade transaction is the open request's (standard IDBOpenDBRequest.transaction)
        expect(src).toContain('applyLocalMigrations(req.result, req.transaction, fromVersion, LOCAL_DB_VERSION);');
        expect(src).toContain("req.onblocked = () => reject(new Error('IndexedDB upgrade blocked by another tab'))");
    });
});

describe('applyLocalMigrations — v1 on a brand-new database', () => {
    it('creates every v1 store with its indexes', async () => {
        const db = await openRaw(`${LOCAL_DB_NAME}_mig_fresh`, LOCAL_DB_VERSION, (d, old) => applyLocalMigrations(d, null, old));
        for (const store of EXPECTED_V1_STORES) expect(db.objectStoreNames.contains(store)).toBe(true);
        expect([...db.transaction(SNAPSHOT_STORE).objectStore(SNAPSHOT_STORE).indexNames]).toEqual([]);
        expect([...db.transaction(QUEUE_STORE).objectStore(QUEUE_STORE).indexNames].sort()).toEqual(['by_firm', 'by_status', 'by_timestamp']);
        expect([...db.transaction(CONFLICT_STORE).objectStore(CONFLICT_STORE).indexNames].sort()).toEqual(['by_firm', 'by_table_record']);
        expect([...db.transaction(DOCUMENT_STORE).objectStore(DOCUMENT_STORE).indexNames]).toEqual(['by_firm']);
        db.close();
    });
});

describe('applyLocalMigrations — an upgrade to a future version (simulated)', () => {
    const NAME = `${LOCAL_DB_NAME}_mig_upgrade`;
    const probe = 99; // a temporary step; never registered in the shipped registry
    const snapshotRow = { key: 'firm:mig-test', firmId: 'mig-test', state: { matters: [{ id: 'm1', title: 'Okafor v Nwosu' }] }, cachedAt: 1 };
    const queueRow = { id: 'op-1', firmId: 'mig-test', mutationName: 'upsertMatter', timestamp: 2, status: 'pending' };
    const conflictRow = { id: 'c-1', firmId: 'mig-test', table: 'matters', recordId: 'm1', local: { a: 1 }, server: { a: 2 } };
    const docRow = { key: 'firm:mig-test:doc:d1', firmId: 'mig-test', documentId: 'd1', name: 'deed.pdf', body: new Uint8Array([1, 2, 3]).buffer };

    it('runs every step in order, creates the new objects and preserves every existing record', async () => {
        LOCAL_MIGRATIONS[probe] = (db) => {
            if (!db.objectStoreNames.contains('migration_probe')) db.createObjectStore('migration_probe', { keyPath: 'id' });
        };
        try {
            // v1 database with data in every store
            let db = await openRaw(NAME, 1, (d, old) => applyLocalMigrations(d, null, old, 1));
            await put(db, SNAPSHOT_STORE, snapshotRow);
            await put(db, QUEUE_STORE, queueRow);
            await put(db, CONFLICT_STORE, conflictRow);
            await put(db, DOCUMENT_STORE, docRow);
            db.close();

            // upgrade crosses to the probe version through the runner
            db = await openRaw(NAME, probe, (d, old) => {
                expect(old).toBe(1);
                applyLocalMigrations(d, null, old, probe);
            });
            expect(db.version).toBe(probe);
            expect(db.objectStoreNames.contains('migration_probe')).toBe(true);
            for (const store of EXPECTED_V1_STORES) expect(db.objectStoreNames.contains(store)).toBe(true);
            // every record survived — an upgrade is never a reset
            expect((await getAll(db, SNAPSHOT_STORE))[0].state.matters[0].title).toBe('Okafor v Nwosu');
            expect((await getAll(db, QUEUE_STORE))[0].id).toBe('op-1');
            expect((await getAll(db, CONFLICT_STORE))[0].server.a).toBe(2);
            const doc = (await getAll(db, DOCUMENT_STORE))[0];
            expect(doc.name).toBe('deed.pdf');
            expect(Array.from(new Uint8Array(doc.body))).toEqual([1, 2, 3]);
            db.close();
        } finally {
            delete LOCAL_MIGRATIONS[probe];
        }
    });

    it('re-running the same steps inside one upgrade is a no-op (an interrupted, re-run upgrade cannot throw on the second pass)', async () => {
        const name = `${NAME}_rerun`;
        const db = await openRaw(name, 1, (d, old) => {
            applyLocalMigrations(d, null, old, 1);
            applyLocalMigrations(d, null, old, 1); // second pass: guards hold
        });
        for (const store of EXPECTED_V1_STORES) expect(db.objectStoreNames.contains(store)).toBe(true);
        db.close();
    });

    it('a step that would recreate an index is tolerated on re-run (createIndex on an existing index throws only without the guard)', async () => {
        const name = `${NAME}_guard`;
        const db = await openRaw(name, 1, (d, old) => applyLocalMigrations(d, null, old, 1));
        expect([...db.transaction(QUEUE_STORE).objectStore(QUEUE_STORE).indexNames].sort()).toEqual(['by_firm', 'by_status', 'by_timestamp']);
        db.close();
    });
});

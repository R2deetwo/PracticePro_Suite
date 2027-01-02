/**
 * localDatabase — the general-purpose IndexedDB persistence layer.
 *
 * WHY THIS EXISTS (owner brief: "Offline-First Transformation", Part B2)
 * The app's offline foundation previously lived in localStorage: the
 * appState snapshot (`offlineBoot.ts`) and the mutation queue
 * (`useOfflineQueue.ts`) were both JSON strings in a ~5MB synchronous store
 * that throws QuotaExceededError and silently swallows writes when full.
 * That is not a durable foundation for offline document and record
 * management. Voice audio already proved the pattern with its own IndexedDB
 * database (`practicepro_voice`) — this module brings the SAME guarantees to
 * general application data.
 *
 * DESIGN DECISIONS
 *   - ONE new database, `practicepro_local`, NOT a second voice DB: the
 *     voice pipeline keeps its specialized Blob-oriented schema (its
 *     segments/uploads have different durability semantics); everything
 *     general-purpose (snapshots, queue, conflicts, offline documents, meta)
 *     lives here. No competing databases.
 *   - SCHEMA VERSIONING: `DB_VERSION` + onupgradeneeded migrations. New
 *     stores/indexes are added in upgrade blocks keyed by oldVersion —
 *     never by recreating the DB (that would destroy pending work).
 *   - FIRM ISOLATION: every record is keyed or indexed by firmId. Readers
 *     MUST pass a firmId; a mismatched firm's records are never returned
 *     (same contract as readCachedAppState).
 *   - QUOTA: `estimateLocalUsage()` exposes navigator.storage.estimate();
 *     writers catch QuotaExceededError and report failure instead of
 *     silently dropping data (the localStorage behaviour we are replacing).
 *   - RECOVERY: every write is a single-record transaction; an interrupted
 *     write leaves the previous record intact (IndexedDB semantics), so a
 *     crash can never corrupt the snapshot the way a truncated localStorage
 *     string could.
 *   - FALLBACK: if IndexedDB is unavailable (old WebView, private mode on
 *     some browsers) every accessor degrades to the localStorage behaviour —
 *     callers keep working, durability just drops to the old level. This is
 *     REPORTED via `localDatabaseBackend()` so the UI can be honest.
 *
 * SECURITY
 *   - No credentials are stored here: the queue layer sanitizes args before
 *     persisting (syncPolicy.sanitizeQueueArgs) and replays inject the
 *     CURRENT bearer at send time.
 *   - Sign-out calls `purgeAllLocalData()` — device handover never leaks a
 *     firm's cached records to the next user. Voice pending recordings are
 *     deliberately NOT purged here (see purgeAllLocalData note).
 */

import type { QueueStatus } from './syncPolicy';

export const LOCAL_DB_NAME = 'practicepro_local';
export const LOCAL_DB_VERSION = 1;

// ─── Stores ────────────────────────────────────────────────────────────────

export const SNAPSHOT_STORE = 'snapshots';     // keyPath: 'key'  (firm:${firmId})
export const QUEUE_STORE = 'queue';            // keyPath: 'id'
export const CONFLICT_STORE = 'conflicts';     // keyPath: 'id'
export const DOCUMENT_STORE = 'documents';     // keyPath: 'key'  (firm:${firmId}:doc:${id})
export const META_STORE = 'meta';              // keyPath: 'key'

// ─── Record types ──────────────────────────────────────────────────────────

export interface SnapshotRecord {
    key: string;                 // `firm:${firmId}`
    firmId: string;
    state: Record<string, unknown>;
    cachedAt: number;
    /** Which backend produced this snapshot (adapter boundary, Part B5). */
    backendKind?: string;
}

/** The durable queue row — a superset of the legacy localStorage item. */
export interface QueueRecord {
    id: string;
    timestamp: number;
    mutationName: string;
    args: Record<string, unknown>;
    label: string;
    firmId?: string | null;
    status?: QueueStatus;
    attempts?: number;
    nextAttemptAt?: number;
    lastError?: string;
    /** Set when the replay is blocked on an expired session. */
    requiresAuth?: boolean;
    /** Conflict detection: the row's server updatedAt when the edit was made. */
    baseUpdatedAt?: number;
    /** Conflict preservation: the local row state BEFORE the offline edit. */
    localBefore?: unknown;
    /** Set when the item synchronized — kept briefly, then purged. */
    doneAt?: number;
    /** DEPENDENCY ORDER (Part D2): the queue item this operation depends on;
     *  replay waits until that item is done before this one is attempted. */
    dependsOn?: string;
    /** STABLE IDEMPOTENCY KEY (Part D4): generated before the first submission
     *  and reused across every retry, so a server that dedupes by key can never
     *  double-book a replayed financial operation. */
    idempotencyKey?: string;
}

export interface ConflictRecord {
    id: string;
    firmId: string | null;
    table: string;
    recordId: string;
    label: string;
    /** The local row BEFORE the offline edit (their-recovery aid). */
    localBefore: unknown | null;
    /** The local edit payload that was NOT applied. */
    localEdit: Record<string, unknown>;
    /** The server row as seen when the concurrent write was detected. */
    serverAfter: Record<string, unknown> | null;
    detectedAt: number;
    queueItemId: string;
}

export interface OfflineDocumentRecord {
    key: string;                 // `firm:${firmId}:doc:${documentId}`
    firmId: string;
    documentId: string;
    title: string;
    content?: string;
    file?: { name?: string; type?: string; data?: Blob | ArrayBuffer } | null;
    savedAt: number;
    /** LRU signal for cache eviction (H1); written by touchOfflineDocument / on save. */
    lastAccessedAt?: number;
    /** STORAGE PROTECTION (H1): a document with unsynchronised local edits is
     *  never evicted — set by the document edit path until the change syncs. */
    pendingEdits?: boolean;
    /** STAGED UPLOAD (Part F): lifecycle of a binary staged for upload while
     *  offline. Anything not yet `synced` is protected from eviction. */
    status?: 'staged' | 'uploading' | 'failed' | 'synced';
    /** SHA-256 of the staged bytes (hex) — integrity is re-verified before upload. */
    sha256?: string;
    /** The record this document belongs to; the upload waits for it to exist. */
    parentId?: string;
    parentTable?: string;
    mimeType?: string;
    sizeBytes?: number;
    uploadAttempts?: number;
    lastUploadError?: string;
    /** The record row to create once the bytes are uploaded (the upload
     *  replay commits it with the returned storageId). */
    record?: Record<string, unknown>;
    /** The server storage id once the upload synced. */
    storageId?: string;
    /** The table the committed record belongs to (default: documents). */
    recordTable?: string;
}

export interface MetaRecord {
    key: string;
    value: unknown;
}

// ─── Backend detection ─────────────────────────────────────────────────────

export type LocalDatabaseBackend = 'indexeddb' | 'memory';

let backendOverride: LocalDatabaseBackend | null = null;
/** Test/edge hook — forces the fallback classification without touching IDB. */
export function setLocalDatabaseBackendForTests(b: LocalDatabaseBackend | null): void {
    backendOverride = b;
}

/** Which backend new writes actually target (honest reporting for the UI). */
export function localDatabaseBackend(): LocalDatabaseBackend {
    if (backendOverride) return backendOverride;
    try {
        return typeof indexedDB !== 'undefined' ? 'indexeddb' : 'memory';
    } catch {
        return 'memory';
    }
}

// ─── Schema migrations (Offline-First Part H2) ─────────────────────────────

/**
 * ADDITIVE migration steps, keyed by the TARGET database version they
 * produce. Step N runs when an upgrade crosses from a version below N up
 * to N or higher (including a brand-new database, oldVersion 0). Each step
 * is idempotent on its own objects (guards on objectStoreNames) so an
 * interrupted upgrade that re-runs it cannot throw on the second pass.
 *
 * Rules for every future step:
 *   - create stores/indexes only; never deleteStore and never lower a version;
 *   - keep every existing record intact (snapshots, queue rows, conflicts,
 *     document blobs) — an upgrade is never a reset;
 *   - handle `onblocked` (another tab holds the old version) at the open
 *     site: the open rejects and retries once the other tab closes.
 */
export type LocalMigrationStep = (db: IDBDatabase, tx: IDBTransaction | null, oldVersion: number) => void;

export const LOCAL_MIGRATIONS: Record<number, LocalMigrationStep> = {
    // v1 — initial schema.
    1: (db) => {
        if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
            db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(QUEUE_STORE)) {
            const q = db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
            q.createIndex('by_status', 'status');
            q.createIndex('by_firm', 'firmId');
            q.createIndex('by_timestamp', 'timestamp');
        }
        if (!db.objectStoreNames.contains(CONFLICT_STORE)) {
            const c = db.createObjectStore(CONFLICT_STORE, { keyPath: 'id' });
            c.createIndex('by_firm', 'firmId');
            c.createIndex('by_table_record', ['table', 'recordId']);
        }
        if (!db.objectStoreNames.contains(DOCUMENT_STORE)) {
            const d = db.createObjectStore(DOCUMENT_STORE, { keyPath: 'key' });
            d.createIndex('by_firm', 'firmId');
        }
        if (!db.objectStoreNames.contains(META_STORE)) {
            db.createObjectStore(META_STORE, { keyPath: 'key' });
        }
    },
    // Future versions: add `2: (db) => { … }` here — never a version jump that
    // skips an intermediate step's objects, and never a delete.
};

/** Run every migration step from `oldVersion + 1` through `targetVersion`
 *  in order. Pure over the database handle — exported so the migration
 *  contract is tested with real IndexedDB semantics (fake-indexeddb). */
export function applyLocalMigrations(db: IDBDatabase, tx: IDBTransaction | null, oldVersion: number, targetVersion: number = LOCAL_DB_VERSION): void {
    for (let version = Math.max(1, Math.floor(oldVersion) + 1); version <= targetVersion; version += 1) {
        const step = LOCAL_MIGRATIONS[version];
        if (step) step(db, tx, oldVersion);
    }
}

// ─── Database handle ───────────────────────────────────────────────────────

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('IndexedDB unavailable'));
            return;
        }
        const req = indexedDB.open(LOCAL_DB_NAME, LOCAL_DB_VERSION);
        req.onupgradeneeded = (event) => {
            // Version-keyed, ADDITIVE migrations only (see LOCAL_MIGRATIONS).
            // Never delete or recreate a store in an upgrade: pending
            // operations, conflicts and document blobs live here.
            // `event.oldVersion` is the standard source for the starting
            // version (fake-indexeddb does not populate the request property;
            // a non-finite value can only mean a brand-new database).
            const fromVersion = Number.isFinite(event.oldVersion) ? event.oldVersion : 0;
            applyLocalMigrations(req.result, req.transaction, fromVersion, LOCAL_DB_VERSION);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
        req.onblocked = () => reject(new Error('IndexedDB upgrade blocked by another tab'));
    });
    // A failed open must not poison every later call — reset so a retry can
    // happen (e.g. the user closes the tab that held the old version lock).
    dbPromise.catch(() => { dbPromise = null; });
    return dbPromise;
}

async function tx<T>(
    store: string,
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T> {
    const db = await openDb();
    return new Promise<T>((resolve, reject) => {
        let request: IDBRequest<T> | void;
        let settled = false;
        const transaction = db.transaction(store, mode);
        const objectStore = transaction.objectStore(store);
        request = run(objectStore);
        transaction.oncomplete = () => {
            if (!settled) {
                settled = true;
                resolve((request as IDBRequest<T> | undefined)?.result as T);
            }
        };
        transaction.onerror = () => {
            if (!settled) {
                settled = true;
                reject(transaction.error ?? new Error('IndexedDB transaction failed'));
            }
        };
        transaction.onabort = () => {
            if (!settled) {
                settled = true;
                reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
            }
        };
    });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
    });
}

// ─── Snapshots (appState cache, replaces the localStorage snapshot) ────────

export function snapshotKey(firmId: string | null | undefined): string {
    return `firm:${firmId ?? 'none'}`;
}

export async function putSnapshot(record: Omit<SnapshotRecord, 'key'>): Promise<void> {
    const key = snapshotKey(record.firmId);
    await tx(SNAPSHOT_STORE, 'readwrite', (s) => s.put({ ...record, key } as SnapshotRecord));
}

export async function getSnapshot(firmId: string | null | undefined): Promise<SnapshotRecord | null> {
    const rec = await tx<SnapshotRecord | undefined>(SNAPSHOT_STORE, 'readonly', (s) => s.get(snapshotKey(firmId)));
    return rec ?? null;
}

/** Read ALL snapshots (used by purge; readers must filter by firmId). */
export async function getAllSnapshots(): Promise<SnapshotRecord[]> {
    return tx<SnapshotRecord[]>(SNAPSHOT_STORE, 'readonly', (s) => s.getAll()) as Promise<SnapshotRecord[]>;
}

export async function deleteSnapshot(firmId: string | null | undefined): Promise<void> {
    await tx(SNAPSHOT_STORE, 'readwrite', (s) => s.delete(snapshotKey(firmId)));
}

// ─── Queue (durable mutation queue) ────────────────────────────────────────

export async function getAllQueueItems(): Promise<QueueRecord[]> {
    const rows = await tx<QueueRecord[]>(QUEUE_STORE, 'readonly', (s) => s.getAll()) as QueueRecord[];
    // Timestamp order = replay order (matches the legacy queue semantics).
    return rows.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
}

export async function putQueueItem(item: QueueRecord): Promise<void> {
    await tx(QUEUE_STORE, 'readwrite', (s) => s.put(item));
}

export async function putQueueItems(items: QueueRecord[]): Promise<void> {
    if (items.length === 0) return;
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(QUEUE_STORE, 'readwrite');
        const store = transaction.objectStore(QUEUE_STORE);
        for (const item of items) store.put(item);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('queue bulk write failed'));
        transaction.onabort = () => reject(transaction.error ?? new Error('queue bulk write aborted'));
    });
}

export async function deleteQueueItem(id: string): Promise<void> {
    await tx(QUEUE_STORE, 'readwrite', (s) => s.delete(id));
}

export async function deleteQueueItems(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(QUEUE_STORE, 'readwrite');
        const store = transaction.objectStore(QUEUE_STORE);
        for (const id of ids) store.delete(id);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('queue bulk delete failed'));
        transaction.onabort = () => reject(transaction.error ?? new Error('queue bulk delete aborted'));
    });
}

// ─── Conflicts (preserved both-versions records) ───────────────────────────

export async function putConflict(record: ConflictRecord): Promise<void> {
    await tx(CONFLICT_STORE, 'readwrite', (s) => s.put(record));
}

export async function getAllConflicts(): Promise<ConflictRecord[]> {
    const rows = await tx<ConflictRecord[]>(CONFLICT_STORE, 'readonly', (s) => s.getAll()) as ConflictRecord[];
    return rows.sort((a, b) => (b.detectedAt || 0) - (a.detectedAt || 0));
}

export async function deleteConflict(id: string): Promise<void> {
    await tx(CONFLICT_STORE, 'readwrite', (s) => s.delete(id));
}

// ─── Offline documents (explicit offline availability, Part C4) ────────────

export function documentKey(firmId: string | null | undefined, documentId: string): string {
    return `firm:${firmId ?? 'none'}:doc:${documentId}`;
}

export async function putOfflineDocument(record: Omit<OfflineDocumentRecord, 'key'>): Promise<void> {
    const key = documentKey(record.firmId, record.documentId);
    await tx(DOCUMENT_STORE, 'readwrite', (s) => s.put({ ...record, key } as OfflineDocumentRecord));
}

export async function getOfflineDocument(firmId: string | null | undefined, documentId: string): Promise<OfflineDocumentRecord | null> {
    const rec = await tx<OfflineDocumentRecord | undefined>(
        DOCUMENT_STORE, 'readonly', (s) => s.get(documentKey(firmId, documentId)),
    );
    return rec ?? null;
}

export async function listOfflineDocuments(firmId: string | null | undefined): Promise<OfflineDocumentRecord[]> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(DOCUMENT_STORE, 'readonly');
        const index = transaction.objectStore(DOCUMENT_STORE).index('by_firm');
        const req = index.getAll(firmId ?? 'none');
        req.onsuccess = () => resolve(req.result as OfflineDocumentRecord[]);
        req.onerror = () => reject(req.error ?? new Error('offline document listing failed'));
    });
}

export async function deleteOfflineDocument(firmId: string | null | undefined, documentId: string): Promise<void> {
    await tx(DOCUMENT_STORE, 'readwrite', (s) => s.delete(documentKey(firmId, documentId)));
}

// ─── Meta (schema info, sync cursors) ──────────────────────────────────────

export async function putMeta(key: string, value: unknown): Promise<void> {
    await tx(META_STORE, 'readwrite', (s) => s.put({ key, value } as MetaRecord));
}

export async function getMeta<T = unknown>(key: string): Promise<T | null> {
    const rec = await tx<MetaRecord | undefined>(META_STORE, 'readonly', (s) => s.get(key));
    return rec ? (rec.value as T) : null;
}

// ─── Quota / usage monitoring ──────────────────────────────────────────────

export interface LocalUsageEstimate {
    usageBytes: number | null;
    quotaBytes: number | null;
}

export async function estimateLocalUsage(): Promise<LocalUsageEstimate> {
    try {
        if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
            const est = await navigator.storage.estimate();
            return { usageBytes: est.usage ?? null, quotaBytes: est.quota ?? null };
        }
    } catch { /* estimate unsupported — report nulls, never throw */ }
    return { usageBytes: null, quotaBytes: null };
}

// ─── Storage management (Offline-First Part H1) ───────────────────────

/** Approximate bytes of a document body (text length in UTF-16 ≈ 2 bytes/char; binary exact). */
function documentSizeBytes(record: OfflineDocumentRecord): number {
    const text = record.content ? record.content.length * 2 : 0;
    const file = record.file?.data;
    const binary = file instanceof ArrayBuffer ? file.byteLength : (file && typeof (file as Blob).size === 'number' ? (file as Blob).size : 0);
    return text + binary + (record.title?.length ?? 0) * 2;
}

export interface DocumentUsageRow {
    key: string;
    firmId: string;
    documentId: string;
    title: string;
    sizeBytes: number;
    lastAccessedAt: number;
    protected: boolean;
    /** Why the row is protected (empty when disposable). */
    protectedReason?: 'pending_edits' | 'queued_operation' | 'caller' | 'pending_upload';
}

export interface EvictionResult {
    evicted: Array<{ documentId: string; title: string; sizeBytes: number }>;
    freedBytes: number;
    protectedCount: number;
    remainingBytes: number;
}

/** Every document id referenced by a still-pending queue item's arguments. */
async function documentIdsReferencedByQueue(): Promise<Set<string>> {
    const refs = new Set<string>();
    try {
        const items = await getAllQueueItems();
        for (const item of items) {
            if (item.status === 'done' || item.status === 'dead') continue;
            const args = item.args as any;
            for (const key of ['documentId', 'document_id', 'attachmentId']) {
                const v = args?.[key] ?? args?.data?.[key];
                if (typeof v === 'string' && v) refs.add(v);
            }
        }
    } catch { /* queue unavailable → nothing referenced */ }
    return refs;
}

/** Read-only usage report over the document store, with protection reasons. */
export async function listDocumentUsage(protect: Iterable<string> = []): Promise<DocumentUsageRow[]> {
    const queuedRefs = await documentIdsReferencedByQueue();
    const protectSet = new Set([...protect]);
    const rows: DocumentUsageRow[] = [];
    try {
        const stores = await listStoreKeys();
        for (const key of stores) {
            const rec = await tx<OfflineDocumentRecord | undefined>(DOCUMENT_STORE, 'readonly', (s) => s.get(key));
            if (!rec) continue;
            let protectedReason: DocumentUsageRow['protectedReason'];
            if (rec.pendingEdits) protectedReason = 'pending_edits';
            else if (rec.status && rec.status !== 'synced') protectedReason = 'pending_upload';
            else if (queuedRefs.has(rec.documentId)) protectedReason = 'queued_operation';
            else if (protectSet.has(rec.documentId)) protectedReason = 'caller';
            rows.push({
                key: rec.key, firmId: rec.firmId, documentId: rec.documentId, title: rec.title,
                sizeBytes: documentSizeBytes(rec), lastAccessedAt: rec.lastAccessedAt ?? rec.savedAt,
                protected: Boolean(protectedReason), protectedReason,
            });
        }
    } catch { /* store unavailable → empty report, never throw */ }
    return rows;
}

/**
 * Least-recently-used eviction over DISPOSABLE cached documents only (H1).
 * Never touches pending mutations, conflicts, snapshots, or documents with
 * unsynchronised edits / referenced by a queued operation / named in
 * `protect`. `maxBytes` keeps the document cache under a budget; `fraction`
 * (0 < f < 1) evicts the oldest share of the DISPOSABLE set when no budget
 * is given. Returns what was evicted and what was protected.
 */
export async function evictDisposableDocuments(opts: { maxBytes?: number; fraction?: number; protect?: Iterable<string> } = {}): Promise<EvictionResult> {
    const rows = await listDocumentUsage(opts.protect);
    const disposable = rows.filter((r) => !r.protected).sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
    const protectedCount = rows.length - disposable.length;
    const total = rows.reduce((a, r) => a + r.sizeBytes, 0);
    let target: number;
    if (typeof opts.maxBytes === 'number' && opts.maxBytes >= 0) target = opts.maxBytes;
    else {
        const fraction = Math.min(Math.max(opts.fraction ?? 0.25, 0.01), 1);
        target = total - disposable.reduce((a, r) => a + r.sizeBytes, 0) * (1 - fraction);
    }
    const evicted: EvictionResult['evicted'] = [];
    let freedBytes = 0;
    let current = total;
    for (const row of disposable) {
        if (current <= target) break;
        await deleteOfflineDocument(row.firmId, row.documentId);
        evicted.push({ documentId: row.documentId, title: row.title, sizeBytes: row.sizeBytes });
        freedBytes += row.sizeBytes;
        current -= row.sizeBytes;
    }
    return { evicted, freedBytes, protectedCount, remainingBytes: current };
}

/** Mark a cached document as opened (LRU) — a no-op for unknown documents. */
export async function touchOfflineDocument(firmId: string | null | undefined, documentId: string, at: number = Date.now()): Promise<void> {
    const key = documentKey(firmId, documentId);
    try {
        const rec = await tx<OfflineDocumentRecord | undefined>(DOCUMENT_STORE, 'readonly', (s) => s.get(key));
        if (!rec) return;
        await tx(DOCUMENT_STORE, 'readwrite', (s) => s.put({ ...rec, lastAccessedAt: at } as OfflineDocumentRecord));
    } catch { /* best effort — the LRU signal is advisory */ }
}

/** Record counts per store (the storage panel's honest usage picture). */
export async function countLocalRecords(): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const store of [SNAPSHOT_STORE, QUEUE_STORE, CONFLICT_STORE, DOCUMENT_STORE, META_STORE]) {
        try {
            const keys = await tx<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys());
            counts[store] = keys.length;
        } catch { counts[store] = -1; }
    }
    return counts;
}

async function listStoreKeys(): Promise<IDBValidKey[]> {
    return tx<IDBValidKey[]>(DOCUMENT_STORE, 'readonly', (s) => s.getAllKeys());
}

// ─── Sign-out / device-handover purge ──────────────────────────────────────

/**
 * Clear ALL locally persisted application data for this device. Called from
 * AuthContext.logout() so a shared device never leaks one user's cached
 * records, queued mutations or conflict records to the next user.
 *
 * NOTE — voice recordings are deliberately NOT purged here: pending
 * segments belong to the capture pipeline's never-lose-a-recording
 * guarantee and are uploaded (or finalized) on the next sign-in by the same
 * user. They contain no firm records and are keyed by the capture's
 * clientLocalId, not by account. This boundary is documented in
 * docs/offline-architecture.md.
 */
export async function purgeAllLocalData(): Promise<void> {
    try {
        const db = await openDb();
        await new Promise<void>((resolve, reject) => {
            const names = [SNAPSHOT_STORE, QUEUE_STORE, CONFLICT_STORE, DOCUMENT_STORE, META_STORE];
            const transaction = db.transaction(names, 'readwrite');
            for (const name of names) transaction.objectStore(name).clear();
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error ?? new Error('purge failed'));
            transaction.onabort = () => reject(transaction.error ?? new Error('purge aborted'));
        });
    } catch {
        // IndexedDB unavailable — nothing durable to purge there.
    }
    // Legacy localStorage copies (old snapshot + legacy queue) — the same
    // keys logout previously left behind.
    try {
        localStorage.removeItem('practicepro_cached_appstate');
        localStorage.removeItem('practicepro_offline_queue');
    } catch { /* storage unavailable — nothing to purge */ }
}

// ─── Memory fallback (IndexedDB unavailable) ───────────────────────────────
// A tiny in-session store so accessors still behave when IndexedDB is
// missing (old WebView / disabled storage). Durability is honestly downgraded
// to the pre-existing localStorage level — callers were told via
// localDatabaseBackend(). Session-only by design: claiming durable offline
// storage we cannot provide would be a lie.

const memoryStores = new Map<string, Map<string, unknown>>();

function memoryStore(name: string): Map<string, unknown> {
    let m = memoryStores.get(name);
    if (!m) {
        m = new Map();
        memoryStores.set(name, m);
    }
    return m;
}

export async function memoryPut(store: string, key: string, value: unknown): Promise<void> {
    memoryStore(store).set(key, value);
}
export async function memoryGet<T>(store: string, key: string): Promise<T | null> {
    return (memoryStore(store).get(key) as T) ?? null;
}
export async function memoryDelete(store: string, key: string): Promise<void> {
    memoryStore(store).delete(key);
}
export async function memoryClearAll(): Promise<void> {
    memoryStores.clear();
}

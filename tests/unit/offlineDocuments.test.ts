// @vitest-environment jsdom
/**
 * Offline document/attachment lifecycle (Offline-First Part F) — a document
 * is available offline only when its BYTES are on the device. Real IndexedDB
 * semantics (fake-indexeddb); SHA-256 through Web Crypto.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import {
    stageDocumentForUpload, verifyStagedDocument, listStagedUploads, listPendingUploads,
    markStagedUploadStatus, removeStagedUpload, sha256Hex,
    uploadStagedDocumentOnce, resumeInterruptedUploads, shouldDeferForPendingParent,
} from '../../src/services/offline/offlineDocuments';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    getOfflineDocument, listDocumentUsage, evictDisposableDocuments, purgeAllLocalData,
    setLocalDatabaseBackendForTests, putOfflineDocument,
} from '../../src/services/offline/localDatabase';

const FIRM = 'firm-doc-test';
const ROOT_DIR = join(__dirname, '..', '..');
const BYTES = new TextEncoder().encode('Deed of assignment — Okafor v Nwosu').buffer as ArrayBuffer;

describe('offline documents — staging with integrity', () => {
    beforeEach(async () => {
        vi.stubGlobal('crypto', webcrypto); // jsdom does not expose SubtleCrypto
        setLocalDatabaseBackendForTests('indexeddb' as any);
        await purgeAllLocalData();
    });

    it('stages the bytes with a SHA-256 checksum, size, parent record and protected status', async () => {
        const up = await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-1', title: 'Deed of assignment', parentId: 'm-1', parentTable: 'matters', mimeType: 'application/pdf', bytes: BYTES });
        expect(up.status).toBe('staged');
        expect(up.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(up.sha256).toBe(await sha256Hex(BYTES));
        expect(up.sizeBytes).toBe(BYTES.byteLength);
        expect(up.parentId).toBe('m-1');
        expect(up.parentTable).toBe('matters');
        const rec = await getOfflineDocument(FIRM, 'doc-1');
        expect(rec?.file?.data).toBeTruthy();
        expect((await verifyStagedDocument(FIRM, 'doc-1')).ok).toBe(true);
    });

    it('verifies integrity: a tampered body and a missing body are both reported, never assumed fine', async () => {
        await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-t', title: 'T', bytes: BYTES });
        // tamper with the stored body but keep the checksum
        const rec = (await getOfflineDocument(FIRM, 'doc-t'))!;
        await putOfflineDocument({ ...rec, file: { ...rec.file!, data: new TextEncoder().encode('tampered').buffer as ArrayBuffer } } as any);
        const tampered = await verifyStagedDocument(FIRM, 'doc-t');
        expect(tampered.ok).toBe(false);
        expect(tampered.reason).toBe('checksum_mismatch');
        expect(tampered.expectedSha256).not.toBe(tampered.actualSha256);
        // body removed
        await putOfflineDocument({ ...rec, file: null } as any);
        const missing = await verifyStagedDocument(FIRM, 'doc-t');
        expect(missing).toEqual({ ok: false, reason: 'missing_body', expectedSha256: rec.sha256 });
        // never a record at all
        expect(await verifyStagedDocument(FIRM, 'nope')).toEqual({ ok: false, reason: 'missing_record' });
    });

    it('re-staging the same id replaces the body (duplicate prevention by id) and resets a failed state', async () => {
        await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-d', title: 'D', bytes: BYTES });
        await markStagedUploadStatus(FIRM, 'doc-d', 'failed', 'Network down');
        const second = new TextEncoder().encode('v2').buffer as ArrayBuffer;
        const up = await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-d', title: 'D', bytes: second });
        expect(up.status).toBe('staged');
        expect(up.lastUploadError).toBeUndefined();
        expect(up.sizeBytes).toBe(2);
        expect(await listStagedUploads(FIRM)).toHaveLength(1);
    });

    it('persists every state transition and resumes after a restart (fresh reads)', async () => {
        await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-s', title: 'S', bytes: BYTES });
        await markStagedUploadStatus(FIRM, 'doc-s', 'uploading');
        await markStagedUploadStatus(FIRM, 'doc-s', 'failed', 'Network down');
        const [row] = await listPendingUploads(FIRM);
        expect(row.status).toBe('failed');
        expect(row.uploadAttempts).toBe(1);
        expect(row.lastUploadError).toBe('Network down');
        // "restart": a fresh process reads the durable row and sees the truth
        const again = await getOfflineDocument(FIRM, 'doc-s');
        expect(again?.status).toBe('failed');
        expect(again?.uploadAttempts).toBe(1);
        await markStagedUploadStatus(FIRM, 'doc-s', 'synced');
        expect(await listPendingUploads(FIRM)).toHaveLength(0);
        expect((await listStagedUploads(FIRM))[0].status).toBe('synced');
    });
});

describe('offline documents — eviction and removal rules', () => {
    beforeEach(async () => {
        vi.stubGlobal('crypto', webcrypto);
        setLocalDatabaseBackendForTests('indexeddb' as any);
        await purgeAllLocalData();
    });

    it('a staged or failed upload is never evicted from the cache; a synced one is disposable', async () => {
        await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-staged', title: 'staged', bytes: BYTES });
        await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-failed', title: 'failed', bytes: BYTES });
        await markStagedUploadStatus(FIRM, 'doc-failed', 'failed', 'x');
        await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-synced', title: 'synced', bytes: BYTES });
        await markStagedUploadStatus(FIRM, 'doc-synced', 'synced');
        const usage = await listDocumentUsage();
        expect(usage.find((r) => r.documentId === 'doc-staged')).toMatchObject({ protected: true, protectedReason: 'pending_upload' });
        expect(usage.find((r) => r.documentId === 'doc-failed')).toMatchObject({ protected: true, protectedReason: 'pending_upload' });
        expect(usage.find((r) => r.documentId === 'doc-synced')?.protected).toBe(false);
        const res = await evictDisposableDocuments({ maxBytes: 0 });
        expect(res.evicted.map((e) => e.documentId)).toEqual(['doc-synced']);
        expect(res.protectedCount).toBe(2);
        expect(await getOfflineDocument(FIRM, 'doc-staged')).not.toBeNull();
        expect(await getOfflineDocument(FIRM, 'doc-failed')).not.toBeNull();
    });

    it('only a synced upload may be removed — a failed or staged one is never deleted', async () => {
        await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-r1', title: 'r', bytes: BYTES });
        expect(await removeStagedUpload(FIRM, 'doc-r1')).toBe(false);
        await markStagedUploadStatus(FIRM, 'doc-r1', 'failed', 'x');
        expect(await removeStagedUpload(FIRM, 'doc-r1')).toBe(false);
        expect(await getOfflineDocument(FIRM, 'doc-r1')).not.toBeNull();
        await markStagedUploadStatus(FIRM, 'doc-r1', 'synced');
        expect(await removeStagedUpload(FIRM, 'doc-r1')).toBe(true);
        expect(await getOfflineDocument(FIRM, 'doc-r1')).toBeNull();
        expect(await removeStagedUpload(FIRM, 'doc-r1')).toBe(false);
    });
});

describe('the upload replay (Part F) — integrity first, idempotent, restart-safe, parent-aware', () => {
    const RECORD = { id: 'doc-up', title: 'Deed', matterId: 'm-1', categoryId: 'uncategorized', file: { name: 'deed.pdf', type: 'application/pdf', size: 40 } };
    const OK_FETCH = vi.fn(async () => new Response(JSON.stringify({ storageId: 'storage-1' }), { status: 200 }));
    const makeDeps = (over: Partial<{ generateUploadUrl: () => Promise<string>; commitRecord: (t: string, r: Record<string, unknown>) => Promise<unknown> }> = {}) => ({
        generateUploadUrl: over.generateUploadUrl ?? (async () => 'https://upload.example/post'),
        commitRecord: over.commitRecord ?? (async () => ({ ok: true })),
    });

    beforeEach(async () => {
        vi.stubGlobal('crypto', webcrypto);
        vi.stubGlobal('fetch', OK_FETCH);
        OK_FETCH.mockClear();
        setLocalDatabaseBackendForTests('indexeddb' as any);
        await purgeAllLocalData();
    });

    it('uploads once the device is online: URL → bytes → storageId → record committed through the single writer → synced', async () => {
        await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-up', title: 'Deed', parentId: 'm-1', parentTable: 'matters', mimeType: 'application/pdf', bytes: BYTES, record: RECORD });
        const generateUploadUrl = vi.fn(async () => 'https://upload.example/post');
        const commitRecord = vi.fn(async () => ({ ok: true }));
        const out = await uploadStagedDocumentOnce(FIRM, 'doc-up', { generateUploadUrl, commitRecord });
        expect(out).toEqual({ status: 'synced', storageId: 'storage-1' });
        expect(generateUploadUrl).toHaveBeenCalledTimes(1);
        expect(OK_FETCH).toHaveBeenCalledTimes(1);
        expect(commitRecord).toHaveBeenCalledWith('documents', { ...RECORD, file: { ...RECORD.file, storageId: 'storage-1' } });
        const [row] = await listStagedUploads(FIRM);
        expect(row.status).toBe('synced');
        expect(row.uploadAttempts).toBe(1);
        expect(await listPendingUploads(FIRM)).toHaveLength(0);
    });

    it('integrity first: a tampered body is FAILED for review and never uploaded', async () => {
        await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-bad', title: 'Bad', bytes: BYTES, record: RECORD });
        const rec = (await getOfflineDocument(FIRM, 'doc-bad'))!;
        await putOfflineDocument({ ...rec, file: { ...rec.file!, data: new TextEncoder().encode('tampered').buffer as ArrayBuffer } } as any);
        const generateUploadUrl = vi.fn(async () => 'x');
        const out = await uploadStagedDocumentOnce(FIRM, 'doc-bad', makeDeps({ generateUploadUrl }));
        expect(out.status).toBe('failed');
        expect(generateUploadUrl).not.toHaveBeenCalled();
        expect(OK_FETCH).not.toHaveBeenCalled();
        const [row] = await listStagedUploads(FIRM);
        expect(row.status).toBe('failed');
        expect(row.lastUploadError).toMatch(/Integrity check failed/);
    });

    it('a storage failure persists the error and the attempt; a later pass retries and syncs', async () => {
        await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-retry', title: 'Retry', bytes: BYTES, record: RECORD });
        OK_FETCH.mockResolvedValueOnce(new Response('nope', { status: 500 }) as any);
        const out = await uploadStagedDocumentOnce(FIRM, 'doc-retry', makeDeps());
        expect(out).toMatchObject({ status: 'failed', reason: 'storage' });
        expect((out as { error?: string }).error).toMatch(/Upload failed: 500/);
        let [row] = await listStagedUploads(FIRM);
        expect(row.status).toBe('failed');
        expect(row.uploadAttempts).toBe(1);
        // the next pass
        const again = await uploadStagedDocumentOnce(FIRM, 'doc-retry', makeDeps());
        expect(again.status).toBe('synced');
        [row] = await listStagedUploads(FIRM);
        expect(row.status).toBe('synced');
        expect(row.uploadAttempts).toBe(2);
    });

    it('a record-commit failure is persisted too; a synced row is skipped; an in-flight row is left alone', async () => {
        await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-c', title: 'C', bytes: BYTES, record: RECORD });
        const out = await uploadStagedDocumentOnce(FIRM, 'doc-c', makeDeps({ commitRecord: async () => { throw new Error('CONFLICT'); } }));
        expect(out).toMatchObject({ status: 'failed', reason: 'commit', error: 'CONFLICT' });
        expect(OK_FETCH).toHaveBeenCalledTimes(1); // the bytes went up; the record did not — honest, and retried
        expect(await uploadStagedDocumentOnce(FIRM, 'doc-c', makeDeps())).toMatchObject({ status: 'synced' });
        OK_FETCH.mockClear();
        expect(await uploadStagedDocumentOnce(FIRM, 'doc-c', makeDeps())).toEqual({ status: 'synced', storageId: 'storage-1' });
        expect(OK_FETCH).not.toHaveBeenCalled(); // synced → never re-uploaded
        await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-flight', title: 'F', bytes: BYTES, record: RECORD });
        await markStagedUploadStatus(FIRM, 'doc-flight', 'uploading');
        expect(await uploadStagedDocumentOnce(FIRM, 'doc-flight', makeDeps())).toEqual({ status: 'blocked', reason: 'in_flight' });
        expect(await getOfflineDocument(FIRM, 'doc-flight')).toMatchObject({ status: 'uploading' });
        expect(await uploadStagedDocumentOnce(FIRM, 'nope', makeDeps())).toEqual({ status: 'blocked', reason: 'missing_record' });
    });

    it('restart recovery resets a row left uploading, and a pending parent defers the upload', async () => {
        await stageDocumentForUpload({ firmId: FIRM, documentId: 'doc-int', title: 'I', parentId: 'm-1', parentTable: 'matters', bytes: BYTES, record: RECORD });
        await markStagedUploadStatus(FIRM, 'doc-int', 'uploading'); // a closed process
        expect(await resumeInterruptedUploads(FIRM)).toBe(1);
        const [row] = await listStagedUploads(FIRM);
        expect(row.status).toBe('staged');
        expect(await resumeInterruptedUploads(FIRM)).toBe(0); // idempotent
        const rec = await getOfflineDocument(FIRM, 'doc-int');
        const pendingParent = [{ id: 'create-m1', mutationName: 'createItem', status: 'pending', timestamp: 1, args: { table: 'matters', data: { id: 'm-1' } } }];
        expect(shouldDeferForPendingParent(rec, pendingParent)).toBe(true);
        expect(shouldDeferForPendingParent(rec, [{ ...pendingParent[0], status: 'done' }])).toBe(false); // the parent already synced
        expect(shouldDeferForPendingParent({ parentId: 'x', parentTable: 'other' }, pendingParent)).toBe(false);
        expect(shouldDeferForPendingParent({ documentId: 'no-parent' } as any, pendingParent)).toBe(false);
    });
});

describe('the first real producer — LocalDocumentManager stages a copied file when offline', () => {
    const read = (p: string) => readFileSync(join(ROOT_DIR, p), 'utf8');
    const SRC = read('src/components/LocalDocumentManager.tsx');
    it('stages bytes + checksum + parent matter + the record to create, and says so honestly', () => {
        expect(SRC).toContain("import { stageDocumentForUpload } from '../services/offline/offlineDocuments';");
        expect(SRC).toContain("const { addToast, isOnline } = useUI();");
        expect(SRC).toContain('if (!isOnline) {');
        expect(SRC).toContain("parentTable: 'matters',");
        expect(SRC).toContain("recordTable: 'documents',");
        expect(SRC).toContain('bytes: rawFile,');
        expect(SRC).toMatch(/saved on this device — it will be uploaded to/);
        // the staging branch precedes the online upload; the online path is unchanged
        expect(SRC.indexOf('if (!isOnline) {')).toBeLessThan(SRC.indexOf('uploadBlobToConvex(rawFile'));
        expect(SRC).toContain('await handleAddDocumentAndAnalyze(newDoc);');
    });
});


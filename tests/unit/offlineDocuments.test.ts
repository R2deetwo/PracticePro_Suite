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
} from '../../src/services/offline/offlineDocuments';
import {
    getOfflineDocument, listDocumentUsage, evictDisposableDocuments, purgeAllLocalData,
    setLocalDatabaseBackendForTests, putOfflineDocument,
} from '../../src/services/offline/localDatabase';

const FIRM = 'firm-doc-test';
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

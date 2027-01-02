/**
 * offlineDocuments — the offline document/attachment lifecycle (Offline-First
 * Transformation, Part F).
 *
 * A document is "available offline" only when its BYTES are on the device.
 * Metadata alone is not availability. This service stages a binary for upload
 * while offline and keeps it honest end to end:
 *
 *   stageDocumentForUpload   — persists the bytes (IndexedDB Blob/ArrayBuffer)
 *                              + a SHA-256 checksum, the parent record
 *                              (table + id) it belongs to, size and MIME type;
 *                              the staged row is PROTECTED from cache eviction
 *                              until it is `synced`.
 *   verifyStagedDocument     — integrity + missing-file detection: recomputes
 *                              the checksum against the stored bytes and reports
 *                              a missing body explicitly (never a silent
 *                              "looks fine").
 *   markStagedUploadStatus   — every state transition of the upload is
 *                              persisted (staged → uploading → synced | failed,
 *                              with the error and attempt count) so a restart
 *                              resumes the truthfully recorded state.
 *   removeStagedUpload      — only a SYNCED upload may be removed (a failed or
 *                              staged one is never deleted: a failed upload must
 *                              never destroy the user's document).
 *
 * HONEST LIMIT: the upload REPLAY (generateUploadUrl → storage PUT → the
 * record mutation) is not wired into the queue yet — uploads need the storage
 * layer and an idempotent server mutation; until then a staged document shows
 * as "waiting to upload" and survives restarts. Duplicate prevention is by
 * documentId (one staged row per id) and, once wired, by the content checksum
 * on the server side.
 */
import {
    putOfflineDocument, getOfflineDocument, listOfflineDocuments, deleteOfflineDocument,
    documentKey, type OfflineDocumentRecord,
} from './localDatabase';

export type StagedUploadStatus = 'staged' | 'uploading' | 'failed' | 'synced';

export interface StageInput {
    firmId: string;
    documentId: string;
    title: string;
    parentId?: string;
    parentTable?: string;
    name?: string;
    mimeType?: string;
    bytes: ArrayBuffer | Blob | Uint8Array;
}

export interface StagedUpload {
    documentId: string;
    firmId: string;
    title: string;
    status: StagedUploadStatus;
    sha256: string;
    sizeBytes: number;
    parentId?: string;
    parentTable?: string;
    uploadAttempts: number;
    lastUploadError?: string;
    stagedAt: number;
}

export interface Verification {
    ok: boolean;
    reason?: 'missing_body' | 'missing_record' | 'checksum_mismatch' | 'no_checksum';
    expectedSha256?: string;
    actualSha256?: string;
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function toBuffer(bytes: StageInput['bytes']): ArrayBuffer {
    if (bytes instanceof ArrayBuffer) return bytes;
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes as any);
    return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}

function recordToUpload(rec: OfflineDocumentRecord): StagedUpload {
    return {
        documentId: rec.documentId, firmId: rec.firmId, title: rec.title,
        status: rec.status ?? 'staged',
        sha256: rec.sha256 ?? '', sizeBytes: rec.sizeBytes ?? 0,
        parentId: rec.parentId, parentTable: rec.parentTable,
        uploadAttempts: rec.uploadAttempts ?? 0, lastUploadError: rec.lastUploadError,
        stagedAt: rec.savedAt,
    };
}

/** Stage (or re-stage) a binary for upload. Re-staging the same id REPLACES the
 *  body (duplicate prevention by id) and resets failed state. */
export async function stageDocumentForUpload(input: StageInput): Promise<StagedUpload> {
    const buffer = toBuffer(input.bytes);
    const sha256 = await sha256Hex(buffer);
    const existing = await getOfflineDocument(input.firmId, input.documentId);
    const status: StagedUploadStatus = existing?.status === 'synced' ? 'synced' : 'staged';
    await putOfflineDocument({
        firmId: input.firmId, documentId: input.documentId, title: input.title,
        file: { name: input.name ?? input.title, type: input.mimeType, data: buffer },
        savedAt: existing?.savedAt ?? Date.now(), lastAccessedAt: Date.now(),
        status, sha256, sizeBytes: buffer.byteLength,
        parentId: input.parentId, parentTable: input.parentTable, mimeType: input.mimeType,
        uploadAttempts: existing?.uploadAttempts ?? 0,
        lastUploadError: status === 'staged' ? undefined : existing?.lastUploadError,
    } as OfflineDocumentRecord);
    return (await listStagedUploads(input.firmId)).find((u) => u.documentId === input.documentId)!;
}

/** Every staged/failed/uploading/synced upload of a firm, newest staged first. */
export async function listStagedUploads(firmId: string): Promise<StagedUpload[]> {
    const docs = await listOfflineDocuments(firmId);
    return docs.filter((d) => d.status).map(recordToUpload)
        .sort((a, b) => b.stagedAt - a.stagedAt);
}

/** What still has to upload — the user-facing "waiting to upload" list. */
export async function listPendingUploads(firmId: string): Promise<StagedUpload[]> {
    return (await listStagedUploads(firmId)).filter((u) => u.status !== 'synced');
}

/** Integrity + presence check of a staged document. */
export async function verifyStagedDocument(firmId: string, documentId: string): Promise<Verification> {
    const rec = await getOfflineDocument(firmId, documentId);
    if (!rec || !rec.status) return { ok: false, reason: 'missing_record' };
    const data = rec.file?.data;
    if (!data) return { ok: false, reason: 'missing_body', expectedSha256: rec.sha256 };
    if (!rec.sha256) return { ok: false, reason: 'no_checksum' };
    const actual = await sha256Hex(data instanceof ArrayBuffer ? data : data as any);
    if (actual !== rec.sha256) return { ok: false, reason: 'checksum_mismatch', expectedSha256: rec.sha256, actualSha256: actual };
    return { ok: true };
}

/** Persist a state transition of the upload (restart-safe). */
export async function markStagedUploadStatus(firmId: string, documentId: string, status: StagedUploadStatus, error?: string): Promise<void> {
    const rec = await getOfflineDocument(firmId, documentId);
    if (!rec) return;
    await putOfflineDocument({
        ...rec,
        status,
        uploadAttempts: (rec.uploadAttempts ?? 0) + (status === 'uploading' ? 1 : 0),
        lastUploadError: error ?? (status === 'synced' ? undefined : rec.lastUploadError),
        lastAccessedAt: Date.now(),
    } as OfflineDocumentRecord);
}

/** Only a SYNCED upload may be removed — a failed or staged one is never deleted. */
export async function removeStagedUpload(firmId: string, documentId: string): Promise<boolean> {
    const rec = await getOfflineDocument(firmId, documentId);
    if (!rec || rec.status !== 'synced') return false;
    await deleteOfflineDocument(firmId, documentId);
    return true;
}

export { documentKey };

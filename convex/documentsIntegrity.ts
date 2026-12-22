/**
 * documentsIntegrity — V4 (V-DOC-5) server-side document fences.
 *
 * The generic CRUD path (createItem / updateItem) previously persisted
 * whatever `file` object the client sent — including multi-megabyte base64
 * data URLs inline in the row, with no size/type/shape validation, and a
 * fake `file: { dataUrl: '' }` stub on records that had no real bytes at
 * all. These fences run inside the SAME transaction as the user's save:
 *
 * CREATE (sanitizeDocumentFileForCreate):
 *   - `file` absent            → legal (content-only / marker documents).
 *   - bare string              → kept (legacy storage-id string shape read
 *                                 by the download path); length-bounded.
 *   - object WITH storageId    → validate name/type/size bounds, strip
 *                                 `dataUrl` (base64 never enters the row;
 *                                 the bytes live in Convex storage).
 *   - object WITHOUT storageId → keep { name, type, size } as an index
 *                                 marker only (honest: downloads no-op);
 *                                 `dataUrl` is stripped either way.
 *
 * UPDATE (mergeDocumentFileForUpdate) — additionally protects LEGACY rows:
 *   - incoming object with a dataUrl and no storageId is a legacy row
 *     round-tripping through a metadata edit. The patch DROPS the `file`
 *     key (db.patch semantics: the stored file is untouched) so legacy
 *     inline bytes survive until the additive backfill migrates them to
 *     storage. A file replaced with a fresh upload carries a storageId and
 *     takes the validated path.
 *
 * Versions (sanitizeDocumentVersions): bounded (≤20), shape-checked,
 * additive — rides inside the row, no schema change.
 *
 * Pure functions, no ctx — unit-tested directly in
 * tests/unit/roundV4DocumentIntegrity.test.ts.
 */

export const MAX_DOC_FILE_SIZE = 15 * 1024 * 1024;
export const MAX_FILE_NAME_LENGTH = 200;
export const MAX_STORAGE_ID_LENGTH = 200;
export const VERSIONS_CAP = 20;

/** Document file types the product accepts (mirrors the client allowlist). */
export const ALLOWED_DOC_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.csv',
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif',
]);

function extensionOf(name: unknown): string {
  const s = typeof name === 'string' ? name.toLowerCase() : '';
  const idx = s.lastIndexOf('.');
  return idx === -1 ? '' : s.substring(idx);
}

function boundedString(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  if (t === '') return undefined;
  return t.slice(0, max);
}

export interface FileSanitizeResult {
  file: any;
  strippedDataUrl: boolean;
  warnings: string[];
}

/** CREATE-path fence. Returns the file value to persist. */
export function sanitizeDocumentFileForCreate(rawFile: any): FileSanitizeResult {
  const warnings: string[] = [];
  if (rawFile === undefined || rawFile === null) {
    return { file: undefined, strippedDataUrl: false, warnings };
  }

  // Legacy bare storage-id string (portal attachment shape on some rows).
  if (typeof rawFile === 'string') {
    const storageId = boundedString(rawFile, MAX_STORAGE_ID_LENGTH);
    if (!storageId) return { file: undefined, strippedDataUrl: false, warnings: ['empty file string dropped'] };
    return { file: storageId, strippedDataUrl: false, warnings };
  }

  if (typeof rawFile !== 'object') {
    return { file: undefined, strippedDataUrl: false, warnings: [`unsupported file shape: ${typeof rawFile}`] };
  }

  const src: Record<string, any> = rawFile;
  const hadDataUrl = typeof src.dataUrl === 'string' && src.dataUrl.length > 0;
  if (hadDataUrl) warnings.push('inline dataUrl stripped (bytes belong in storage)');

  const storageId = boundedString(src.storageId, MAX_STORAGE_ID_LENGTH);
  const name = boundedString(src.name, MAX_FILE_NAME_LENGTH) ?? 'file';
  const type = boundedString(src.type, 100) ?? 'application/octet-stream';
  const size = typeof src.size === 'number' && Number.isFinite(src.size) ? Math.max(0, Math.floor(src.size)) : 0;

  if (storageId) {
    if (size > MAX_DOC_FILE_SIZE) {
      throw new Error(`File exceeds the ${Math.round(MAX_DOC_FILE_SIZE / (1024 * 1024))}MB limit (${Math.round(size / (1024 * 1024))}MB).`);
    }
    const ext = extensionOf(name);
    if (ext !== '' && !ALLOWED_DOC_EXTENSIONS.has(ext)) {
      throw new Error(`File type "${ext}" is not allowed. Supported: ${[...ALLOWED_DOC_EXTENSIONS].join(', ')}`);
    }
    return {
      file: {
        name,
        type,
        size,
        filePath: boundedString(src.filePath, 300) ?? '',
        storageId,
      },
      strippedDataUrl: hadDataUrl,
      warnings,
    };
  }

  // No storageId: an index-marker only (e.g. the rent-receipt record whose
  // PDF is generated client-side). Keep the display shape, drop any bytes.
  return {
    file: { name, type, size },
    strippedDataUrl: hadDataUrl,
    warnings,
  };
}

/**
 * UPDATE-path fence. Returns the value to patch, or the string
 * "__keep_stored__" when the incoming file is a legacy round-trip and the
 * stored file must be left untouched (the caller then deletes the key from
 * the patch entirely).
 */
export function mergeDocumentFileForUpdate(incomingFile: any, storedFile: any): { file?: any; mode: 'validated' | 'marker' | 'keep-stored' | 'absent' | 'clear' } {
  if (incomingFile === undefined) {
    return { mode: 'absent' };
  }
  if (incomingFile === null) {
    // Explicit clear (no UI does this today, but the contract allows it).
    return { file: undefined, mode: 'clear' };
  }
  if (typeof incomingFile === 'string') {
    const storageId = boundedString(incomingFile, MAX_STORAGE_ID_LENGTH);
    return storageId ? { file: storageId, mode: 'validated' } : { mode: 'keep-stored' };
  }
  if (typeof incomingFile !== 'object') {
    return { mode: 'keep-stored' };
  }

  const src: Record<string, any> = incomingFile;
  const hasDataUrl = typeof src.dataUrl === 'string' && src.dataUrl.length > 0;
  const storageId = boundedString(src.storageId, MAX_STORAGE_ID_LENGTH);

  if (storageId) {
    // Fresh upload (or a row already on storage): validated shape wins.
    const result = sanitizeDocumentFileForCreate({ ...src, dataUrl: undefined });
    return { file: result.file, mode: 'validated' };
  }

  if (hasDataUrl) {
    // Legacy inline round-trip: leave the stored file alone. The additive
    // backfill (convex/backfillDocumentFiles.ts) migrates these to storage;
    // an update must never destroy the bytes before that runs.
    return { mode: 'keep-stored' };
  }

  // Marker shape without bytes: treat as a marker update.
  const result = sanitizeDocumentFileForCreate({ ...src, dataUrl: undefined });
  return { file: result.file, mode: 'marker' };
}

/** Versions: bounded, shape-checked, additive. */
export function sanitizeDocumentVersions(rawVersions: any): any[] {
  if (!Array.isArray(rawVersions)) return [];
  const out: any[] = [];
  for (const v of rawVersions) {
    if (!v || typeof v !== 'object') continue;
    out.push({
      id: boundedString((v as any).id, 100) ?? `ver_${Date.now().toString(36)}_${out.length}`,
      title: boundedString((v as any).title, 300),
      content: typeof (v as any).content === 'string' ? (v as any).content.slice(0, 400_000) : undefined,
      file: (v as any).file && typeof (v as any).file === 'object'
        ? sanitizeDocumentFileForCreate({ ...(v as any).file, dataUrl: undefined }).file
        : (typeof (v as any).file === 'string' ? boundedString((v as any).file, MAX_STORAGE_ID_LENGTH) : undefined),
      uploadedBy: boundedString((v as any).uploadedBy, 100) ?? 'unknown',
      uploadedAt: boundedString((v as any).uploadedAt, 40) ?? new Date().toISOString(),
      changesSummary: boundedString((v as any).changesSummary, 300),
    });
    if (out.length >= VERSIONS_CAP) break;
  }
  return out;
}

// ─── R2.2 (2026-12-23): STORED-CONTENT VERIFICATION ───────────────────────
// The create/update fences above validate the DECLARED file descriptor
// (name/type/size bounds, extension allowlist, no inline base64). A client
// can still declare an allowed descriptor and upload arbitrary bytes, or
// declare a 2KB file and attach a 100MB one. Convex storage records the
// TRUTH (size + content type) at upload time, so before a storage-backed
// file is attached to a document the row is checked against the stored
// metadata. Fail-closed: an unverifiable upload is an error, never a
// silent accept.
//
// Tolerances: the declared size comes from the uploading client's File
// object and should equal the stored size. A generous band (2x + 64KB)
// absorbs progress-bar rounding in exotic browsers without giving an
// attacker room to matter — the hard cap is enforced against the STORED
// size, not the declared one.

/** Content types Convex records when the browser omits one. */
const GENERIC_CONTENT_TYPES = new Set(['application/octet-stream', 'application/x-octet-stream', '']);

const SIZE_TOLERANCE_ABSOLUTE = 64 * 1024;
const SIZE_TOLERANCE_FACTOR = 2;

export interface StoredUploadCheck {
  ok: boolean;
  reason?: string;
  storedSize?: number;
  storedContentType?: string;
}

/** Pure size/MIME consistency rule (unit-tested without a Convex ctx). */
export function checkUploadConsistency(
  declared: { name?: unknown; type?: unknown; size?: unknown },
  stored: { size?: unknown; contentType?: unknown } | null | undefined,
): StoredUploadCheck {
  if (!stored || typeof stored !== 'object') {
    return { ok: false, reason: 'Upload metadata could not be read — the file reference is unverifiable.' };
  }
  const storedSize = typeof stored.size === 'number' ? Math.max(0, Math.floor(stored.size)) : NaN;
  if (!Number.isFinite(storedSize)) {
    return { ok: false, reason: 'Upload metadata has no readable size.' };
  }
  if (storedSize === 0) {
    return { ok: false, reason: 'The uploaded file is empty (0 bytes).' };
  }
  if (storedSize > MAX_DOC_FILE_SIZE) {
    return {
      ok: false,
      reason: `The uploaded file is ${Math.round(storedSize / (1024 * 1024))}MB — above the ${Math.round(MAX_DOC_FILE_SIZE / (1024 * 1024))}MB limit.`,
      storedSize,
    };
  }
  // Declared vs stored size: only enforced when the caller declared one.
  if (typeof declared.size === 'number' && Number.isFinite(declared.size) && declared.size > 0) {
    const declaredSize = Math.floor(declared.size);
    const band = Math.max(SIZE_TOLERANCE_ABSOLUTE, Math.floor(declaredSize * (SIZE_TOLERANCE_FACTOR - 1)));
    if (storedSize > declaredSize + band) {
      return {
        ok: false,
        reason: `The uploaded content (${Math.round(storedSize / (1024 * 1024))}MB) is larger than the file the form declared (${Math.round(declaredSize / (1024 * 1024))}MB).`,
        storedSize,
      };
    }
  }
  // Declared vs stored MIME: enforced only when BOTH sides are specific.
  const storedType = typeof stored.contentType === 'string' ? stored.contentType.toLowerCase() : '';
  const declaredType = typeof declared.type === 'string' ? declared.type.toLowerCase() : '';
  if (
    storedType && !GENERIC_CONTENT_TYPES.has(storedType) &&
    declaredType && !GENERIC_CONTENT_TYPES.has(declaredType) &&
    storedType !== declaredType
  ) {
    // Same-family exception: browsers may normalise a type (e.g. .heic →
    // image/heic vs image/heic-sequence). A mismatch is only fatal when
    // the stored content is NOT in any family the declared extension
    // belongs to (application/* declaring itself as an image, and so on).
    const familyOf = (t: string) => t.split('/')[0];
    const sameFamily = familyOf(storedType) === familyOf(declaredType);
    if (!sameFamily) {
      return {
        ok: false,
        reason: `The file's declared type (${declaredType}) does not match the uploaded content (${storedType}).`,
        storedSize,
        storedContentType: storedType,
      };
    }
  }
  return { ok: true, storedSize, storedContentType: storedType || undefined };
}

/**
 * Transaction-time verification for a storage-backed document file.
 * Throws inside the caller's mutation so a rejected upload can never be
 * treated as a valid document by downstream workflows.
 */
export async function verifyStoredUploadContent(
  // Deliberately structural: the real GenericMutationCtx carries far more
  // than storage; the tests pass the same shape the production ctx does.
  ctx: { storage: { getFileMetadata: (id: any) => Promise<any> } } | { storage: any },
  file: any,
): Promise<StoredUploadCheck> {
  const storageId = file && typeof file === 'object' ? file.storageId : undefined;
  if (!storageId || typeof storageId !== 'string') {
    return { ok: true };
  }
  let metadata: any = null;
  try {
    metadata = await ctx.storage.getFileMetadata(storageId as any);
  } catch {
    metadata = null;
  }
  const check = checkUploadConsistency(file, metadata);
  if (!check.ok) {
    throw new Error(`[upload-rejected] ${check.reason}`);
  }
  return check;
}

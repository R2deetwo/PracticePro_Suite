/**
 * R2.2 — stored-upload content verification (2026-12-23).
 *
 * The create/update fences validate the DECLARED file descriptor. This
 * suite pins the second half: a storage-backed file is verified against
 * the ACTUAL stored metadata (size + content type) before it can be
 * attached to a document. Fail-closed.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkUploadConsistency,
  verifyStoredUploadContent,
  MAX_DOC_FILE_SIZE,
  ALLOWED_DOC_EXTENSIONS,
} from '../../convex/documentsIntegrity';

const repoRoot = join(__dirname, '..', '..');
const myFunctionsSrc = readFileSync(join(repoRoot, 'convex', 'myFunctions.ts'), 'utf-8');

describe('checkUploadConsistency — pure rules', () => {
  const MB = 1024 * 1024;

  it('accepts a declared file that matches the stored metadata', () => {
    const res = checkUploadConsistency(
      { name: 'brief.pdf', type: 'application/pdf', size: 2 * MB },
      { size: 2 * MB, contentType: 'application/pdf' },
    );
    expect(res.ok).toBe(true);
    expect(res.storedSize).toBe(2 * MB);
  });

  it('rejects unreadable / missing metadata (fail-closed)', () => {
    expect(checkUploadConsistency({ name: 'a.pdf' }, null).ok).toBe(false);
    expect(checkUploadConsistency({ name: 'a.pdf' }, undefined).ok).toBe(false);
    expect(checkUploadConsistency({ name: 'a.pdf' }, {}).ok).toBe(false);
  });

  it('rejects an empty upload', () => {
    expect(checkUploadConsistency({ name: 'a.pdf', size: 5 }, { size: 0, contentType: 'application/pdf' }).ok).toBe(false);
  });

  it('rejects content above the hard size cap measured on the STORED size', () => {
    const res = checkUploadConsistency(
      { name: 'a.pdf', type: 'application/pdf', size: MB },
      { size: MAX_DOC_FILE_SIZE + MB, contentType: 'application/pdf' },
    );
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/above the 15MB limit/);
  });

  it('rejects stored content far larger than the declared file', () => {
    // Stored size stays under the hard cap so the CAP rule does not mask
    // the DECLARED-vs-STORED mismatch rule under test.
    const res = checkUploadConsistency(
      { name: 'a.pdf', type: 'application/pdf', size: 4 * MB },
      { size: 9 * MB, contentType: 'application/pdf' },
    );
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/larger than the file the form declared/);
  });

  it('allows ordinary browser rounding inside the tolerance band', () => {
    const res = checkUploadConsistency(
      { name: 'a.pdf', type: 'application/pdf', size: 2 * MB },
      { size: 2 * MB + 1024, contentType: 'application/pdf' },
    );
    expect(res.ok).toBe(true);
  });

  it('rejects a cross-family declared/stored MIME mismatch', () => {
    const res = checkUploadConsistency(
      { name: 'a.pdf', type: 'application/pdf', size: MB },
      { size: MB, contentType: 'video/x-msvideo' },
    );
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/does not match the uploaded content/);
  });

  it('allows same-family browser normalisation and generic storage types', () => {
    expect(checkUploadConsistency(
      { name: 'a.pdf', type: 'application/pdf', size: MB },
      { size: MB, contentType: 'application/octet-stream' },
    ).ok).toBe(true);
    expect(checkUploadConsistency(
      { name: 'a.heic', type: 'image/heic', size: MB },
      { size: MB, contentType: 'image/heic-sequence' },
    ).ok).toBe(true);
  });

  it('keeps the documented extension allowlist intact', () => {
    for (const ext of ['.pdf', '.docx', '.xlsx', '.jpg', '.png']) {
      expect(ALLOWED_DOC_EXTENSIONS.has(ext)).toBe(true);
    }
  });
});

describe('verifyStoredUploadContent — transaction-time enforcement', () => {
  const makeCtx = (metadata: any) => ({
    storage: {
      getFileMetadata: async () => metadata,
    },
  });

  it('passes through files without a storageId (index markers)', async () => {
    const res = await verifyStoredUploadContent(makeCtx(null), { name: 'a.pdf', size: 10 });
    expect(res.ok).toBe(true);
  });

  it('throws inside the mutation when the content contradicts the declaration', async () => {
    await expect(verifyStoredUploadContent(
      makeCtx({ size: 0, contentType: 'application/pdf' }),
      { name: 'a.pdf', type: 'application/pdf', size: 10, storageId: 'kg1' },
    )).rejects.toThrow(/\[upload-rejected\]/);
  });

  it('throws when the storage reference no longer exists', async () => {
    await expect(verifyStoredUploadContent(
      { storage: { getFileMetadata: async () => { throw new Error('gone'); } } },
      { name: 'a.pdf', type: 'application/pdf', size: 10, storageId: 'kgX' },
    )).rejects.toThrow(/\[upload-rejected\]/);
  });

  it('returns the trusted metadata on success', async () => {
    const res = await verifyStoredUploadContent(
      makeCtx({ size: 1024, contentType: 'application/pdf' }),
      { name: 'a.pdf', type: 'application/pdf', size: 1024, storageId: 'kg1' },
    );
    expect(res.ok).toBe(true);
    expect(res.storedContentType).toBe('application/pdf');
  });
});

describe('wiring — the generic document paths verify stored content', () => {
  it('createItem verifies a fresh upload before insert', () => {
    expect(myFunctionsSrc).toContain('verifyStoredUploadContent(ctx, fileResult.file)');
  });

  it('updateItem verifies a replacement upload before patch', () => {
    expect(myFunctionsSrc).toContain('verifyStoredUploadContent(ctx, merge.file)');
  });
});

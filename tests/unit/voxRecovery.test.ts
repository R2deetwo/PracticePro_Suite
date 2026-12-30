/**
 * voxRecovery — the "fix voice notes once and for all" contract (2026-12-30).
 *
 * The owner's live defect: a FAILED voice note was a PERMANENT dead end —
 * the server archived the audio (tier-1 storage) and finalize already knew
 * how to re-transcribe it (retryArchivedSegments), but no client affordance
 * existed, so the failure banner's implied "retry" just reset the recorder
 * and the note stayed failed forever. These pins hold the recovery loop
 * together on BOTH sides:
 *
 *   1. projectCapture.retryable — true exactly for failed captures whose
 *      audio is archived server-side (the retry's fuel). Any other status,
 *      or a failed capture with no archived segments, is NOT retryable.
 *   2. The measuring sheet + preview carry the role-typography rules
 *      (measurement/preview/print parity — the pagination owner adoption
 *      that closed the last measure-vs-print drift).
 */

import { describe, it, expect } from 'vitest';
import { projectCapture } from '../../convex/voiceCapture';
import { MEASURE_SHEET_CSS, HEURISTIC_CHARS_PER_PAGE } from '../../src/components/documents/draftpro/pagination/measure';
import { A4_SHEET_PX, PAGE_MARGIN, PAGE_TYPOGRAPHY, PAGE_HEADER_RESERVE_PX, PAGE_FOOTER_RESERVE_PX } from '../../src/utils/pageFormat';

const BASE_ROW = {
  _id: 'cap123',
  clientLocalId: 'qc-1',
  kind: 'quick',
  outputMode: 'smart-clean',
  provider: 'gemini',
  durationMs: 30_000,
  segmentTexts: [],
  segments: [{ storageId: 'stg1', startMs: 0, endMs: 30_000 }],
  error: 'Audio was saved, but transcription failed. Your recording is preserved — tap Retry to try again.',
};

describe('projectCapture.retryable (VOX RECOVERY contract)', () => {
  it('a FAILED capture with archived server-side audio IS retryable', () => {
    const row = projectCapture({ ...BASE_ROW, status: 'failed' }, true);
    expect(row.status).toBe('failed');
    expect(row.retryable).toBe(true);
  });

  it('a FAILED capture whose audio never reached the server is NOT retryable', () => {
    const row = projectCapture({ ...BASE_ROW, status: 'failed', segments: [] }, true);
    expect(row.retryable).toBe(false);
  });

  it('a failed capture with only malformed segment rows (no storageId) is NOT retryable', () => {
    const row = projectCapture(
      { ...BASE_ROW, status: 'failed', segments: [{ startMs: 0, endMs: 5_000 }] },
      true,
    );
    expect(row.retryable).toBe(false);
  });

  it('ready / transcribing captures are never retryable — only failed ones', () => {
    expect(projectCapture({ ...BASE_ROW, status: 'ready' }, true).retryable).toBe(false);
    expect(projectCapture({ ...BASE_ROW, status: 'transcribing' }, true).retryable).toBe(false);
  });

  it('a STALE transcribing row (archived audio, no text, untouched >15 min) IS retryable', () => {
    const stale = Date.now() - 16 * 60 * 1000;
    const row = projectCapture(
      { ...BASE_ROW, status: 'transcribing', updatedAt: stale, segmentTexts: [] },
      true,
    );
    expect(row.status).toBe('transcribing');
    expect(row.retryable).toBe(true);
  });

  it('the stale rule accepts the ISO-string updatedAt shape the writers actually store', () => {
    // The capture writers stamp updatedAt with new Date().toISOString() —
    // a string. (Found live: a 20-minute orphan stayed non-retryable under
    // the original number-only check.) A stale ISO stamp qualifies; a
    // missing or unparseable one fails closed.
    const staleIso = new Date(Date.now() - 16 * 60 * 1000).toISOString();
    expect(projectCapture({ ...BASE_ROW, status: 'transcribing', updatedAt: staleIso, segmentTexts: [] }, true).retryable).toBe(true);
    expect(projectCapture({ ...BASE_ROW, status: 'transcribing', updatedAt: undefined, segmentTexts: [] }, true).retryable).toBe(false);
    expect(projectCapture({ ...BASE_ROW, status: 'transcribing', updatedAt: 'not-a-date', segmentTexts: [] }, true).retryable).toBe(false);
  });

  it('a FRESH transcribing row (touched <15 min ago) is NOT retryable — it may still finish', () => {
    const fresh = Date.now() - 60 * 1000;
    const row = projectCapture(
      { ...BASE_ROW, status: 'transcribing', updatedAt: fresh, segmentTexts: [] },
      true,
    );
    expect(row.retryable).toBe(false);
  });

  it('a stale transcribing row that already carries text is NOT retryable', () => {
    const stale = Date.now() - 16 * 60 * 1000;
    const row = projectCapture(
      { ...BASE_ROW, status: 'transcribing', updatedAt: stale, segmentTexts: [{ index: 0, text: 'Hello' }] },
      true,
    );
    expect(row.retryable).toBe(false);
  });

  it('the retryable flag rides the slim (recent-list) projection too', () => {
    const row = projectCapture({ ...BASE_ROW, status: 'failed' }, true);
    expect(row).toHaveProperty('snippet');
    expect(row.retryable).toBe(true);
  });
});

describe('measure sheet carries the role typography (measurement == print)', () => {
  it('MEASURE_SHEET_CSS scopes the role rules to the measuring sheet', () => {
    expect(MEASURE_SHEET_CSS).toContain('.dp-measure-sheet [data-role="body"]');
    expect(MEASURE_SHEET_CSS).toContain('.dp-measure-sheet [data-role="caption"]');
    expect(MEASURE_SHEET_CSS).toContain('.dp-measure-sheet [data-role="signature"]');
    expect(MEASURE_SHEET_CSS).toContain('.dp-measure-sheet [data-role="jurat"]');
    expect(MEASURE_SHEET_CSS).toContain('.dp-measure-sheet [data-role="blockQuote"]');
  });

  it('the heuristic fallback anchors on the profile body spacing, not the uniform 1.5', () => {
    // general profile body = 1.15 — the measuring heuristic must use the
    // body role's value so a layout-less environment (unit tests, SSR)
    // estimates pages with the same body spacing print applies.
    const usable = A4_SHEET_PX.height - 2 * Math.round(PAGE_MARGIN.px)
      - PAGE_HEADER_RESERVE_PX - PAGE_FOOTER_RESERVE_PX;
    const expected = Math.round(
      (A4_SHEET_PX.width - 2 * Math.round(PAGE_MARGIN.px)) *
        (usable / (PAGE_TYPOGRAPHY.fontSizePt * 1.333 * 1.15)) * 0.09,
    );
    expect(HEURISTIC_CHARS_PER_PAGE).toBe(expected);
    expect(HEURISTIC_CHARS_PER_PAGE).toBeGreaterThan(0);
  });
});

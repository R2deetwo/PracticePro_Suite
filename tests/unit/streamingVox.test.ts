// @vitest-environment jsdom
/**
 * streamingVox.test.ts — ROUND 42 two-stage dictation engine pins (2026-12-01).
 *
 * useStreamingVox is the engine behind every inline Vox surface. This file
 * mounts it in a minimal react-dom harness (same pattern as
 * useQuickCaptureTranscript.test.ts) with the browser APIs mocked, and pins
 * the owner spec's reliability clauses:
 *
 *   - NATIVE STAGE A: interim + finalized results stream into the field
 *     live; overlapping re-emitted resultIndex segments NEVER duplicate
 *     words; a premature onend (silence timeout while still recording)
 *     auto-restarts the stream.
 *   - APPEND MODE: the existing prefix survives; new speech streams after
 *     it with clean spacing.
 *   - STAGE B: stop → 'formatting' → the context-aware formatter shapes the
 *     transcript for the surface, replacing the stream in place for review.
 *   - REVERT: the raw transcript is kept — the field swaps back to raw and
 *     back to polished.
 *   - ZERO DATA LOSS: a failed formatting pass leaves the raw words in the
 *     field with retry armed; retry succeeds from the kept snapshot.
 *   - BATCH FALLBACK (Android WebView / Capacitor — no SpeechRecognition):
 *     the dual-track MediaRecorder audio is drained at stop and formatted.
 *   - PERMISSION DENIED: no field mutation, a clear error.
 */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  formatVox: vi.fn(),
  transcribeBatch: vi.fn(),
}));

vi.mock('../../src/services/vox/voxFormatService', () => ({
  formatVox: mocks.formatVox,
}));

vi.mock('../../src/services/voice/voiceCaptureService', () => ({
  transcribeBatch: mocks.transcribeBatch,
  blobToBase64: vi.fn().mockResolvedValue('ZmFrZS1hdWRpbw=='),
}));

vi.mock('../../src/services/voice/micStream', () => ({
  acquireMicStream: vi.fn().mockResolvedValue({ id: 'fake-stream' }),
  releaseMicStream: vi.fn(),
}));

vi.mock('../../src/utils/microphonePermission', () => ({
  requestMicrophonePermission: vi.fn().mockResolvedValue(true),
  getMicrophoneErrorMessage: (err: unknown) => String(err),
}));

vi.mock('../../src/utils/webmToWav', () => ({
  convertBlobToWav: vi.fn().mockImplementation(async (blob: unknown) => blob),
  extractWebmInitSegment: vi.fn().mockResolvedValue(null),
  buildBatchBlob: (_i: unknown, chunks: { size: number }[]) => ({ size: chunks.reduce((s: number, c: { size: number }) => s + c.size, 0) }),
}));

vi.mock('../../src/hooks/useIdleTimer', () => ({
  markUserActivity: vi.fn(),
}));

vi.mock('../../src/utils/voxUsageTracking', () => ({
  stampVoxUsedAt: vi.fn(),
}));

import { useStreamingVox, type StreamingVox } from '../../src/hooks/useStreamingVox';

// ─── Browser API mocks ─────────────────────────────────────────────────────

class MediaRecorderMock {
  static isTypeSupported = () => true;
  state = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((e: { data: { size: number } }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream: unknown, opts?: { mimeType?: string }) {
    if (opts?.mimeType) this.mimeType = opts.mimeType;
    (MediaRecorderMock as any).instances.push(this);
  }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.onstop?.(); }
  // Test-side: push a fake chunk.
  emit(size: number) { this.ondataavailable?.({ data: { size } }); }
}
(MediaRecorderMock as any).instances = [] as MediaRecorderMock[];

class SpeechRecognitionMock {
  continuous = false;
  interimResults = false;
  lang = '';
  onstart: (() => void) | null = null;
  onresult: ((ev: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn();
  constructor() { (SpeechRecognitionMock as any).instances.push(this); }
  // Test-side helper shaped like the real DOM events: `results` is the
  // SESSION-ACCUMULATING list (positions ARE session indices) and
  // `changedFrom` is the event's resultIndex.
  emit(results: { isFinal: boolean; transcript: string }[], changedFrom = 0) {
    this.onresult?.({
      resultIndex: changedFrom,
      results: results.map((r) => ({
        isFinal: r.isFinal,
        length: 1,
        0: { transcript: r.transcript },
      })),
    });
  }
  fireEnd() { this.onend?.(); }
}
(SpeechRecognitionMock as any).instances = [] as SpeechRecognitionMock[];

const flush = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { await act(async () => { await flush(); await flush(); }); };

// ─── Harness ───────────────────────────────────────────────────────────────

interface HarnessOpts {
  surface?: string;
  getText?: () => string;
  formFields?: { key: string; label?: string; type?: string; currentValue?: string }[];
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let hook: StreamingVox | undefined;
let field: string;
let texts: string[] = [];
let errors: { message: string; opts?: { type?: string } }[] = [];
let appliedFields: Record<string, string>[] = [];

function mountHarness(opts: HarnessOpts = {}) {
  field = opts.getText ? opts.getText() : '';
  texts = [];
  errors = [];
  appliedFields = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const Harness = () => {
    hook = useStreamingVox({
      surface: (opts.surface || 'message') as any,
      entityContext: [{ key: 'Matter', value: 'Chinedu & Sons' }],
      formFields: opts.formFields,
      getText: () => (opts.getText ? opts.getText() : field),
      onText: (t) => { field = t; texts.push(t); },
      onFields: (f) => appliedFields.push(f),
      onError: (message, o) => errors.push({ message, opts: o }),
    });
    return null;
  };
  act(() => { root!.render(React.createElement(Harness)); });
  return hook!;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  (MediaRecorderMock as any).instances = [];
  (SpeechRecognitionMock as any).instances = [];
  vi.stubGlobal('MediaRecorder', MediaRecorderMock);
  vi.stubGlobal('SpeechRecognition', SpeechRecognitionMock);
  vi.stubGlobal('webkitSpeechRecognition', SpeechRecognitionMock);
  mocks.formatVox.mockReset();
  mocks.transcribeBatch.mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  hook = undefined;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('STAGE A — native streaming while speaking', () => {
  it('streams interim + finalized results live into the target field', async () => {
    const vox = mountHarness();
    act(() => { vox.start(); });
    await settle();

    const recognition = (SpeechRecognitionMock as any).instances[0];
    expect(recognition).toBeTruthy();
    expect(recognition.continuous).toBe(true);
    expect(recognition.interimResults).toBe(true);
    expect(recognition.lang).toBe('en-NG');
    expect(hook!.engine).toBe('native');
    expect(hook!.status).toBe('listening');

    // Interim words appear live.
    act(() => { recognition.emit([{ isFinal: false, transcript: 'the hearing' }]); });
    expect(hook!.interimText).toBe('the hearing');
    expect(field).toContain('the hearing');

    // A finalized chunk commits.
    act(() => { recognition.emit([{ isFinal: true, transcript: 'the hearing is on Thursday' }], 0); });
    expect(field).toContain('the hearing is on Thursday');
    expect(hook!.hasDictation).toBe(true);
  });

  it('NEVER duplicates words when Chrome re-emits overlapping resultIndex segments', async () => {
    const vox = mountHarness();
    act(() => { vox.start(); });
    await settle();
    const recognition = (SpeechRecognitionMock as any).instances[0];

    act(() => { recognition.emit([{ isFinal: true, transcript: 'adjourned to Monday' }], 0); });
    const afterFirst = field;

    // Overlapping re-emit of the SAME final index (Android/Chrome quirk).
    act(() => { recognition.emit([{ isFinal: true, transcript: 'adjourned to Monday' }], 0); });
    expect(field).toBe(afterFirst);

    // Even a LOWER resultIndex (stale re-emit carrying the old final) must
    // not append. (A re-emit that carries a NEW interim at a higher index
    // is live speech and legitimately displays — that is the next case.)
    act(() => {
      recognition.emit([{ isFinal: true, transcript: 'adjourned to Monday' }], 0);
    });
    expect(field).toBe(afterFirst);

    // A HIGHER index is new speech and does append — the real event shape
    // carries the whole session list with resultIndex at the new result.
    act(() => {
      recognition.emit(
        [
          { isFinal: true, transcript: 'adjourned to Monday' },
          { isFinal: true, transcript: 'next week' },
        ],
        1
      );
    });
    expect(field).toContain('next week');
  });

  it('auto-restarts a premature onend while the user is still recording', async () => {
    const vox = mountHarness();
    act(() => { vox.start(); });
    await settle();
    const recognition = (SpeechRecognitionMock as any).instances[0];
    recognition.start.mockClear();

    act(() => { recognition.emit([{ isFinal: true, transcript: 'counsel appeared' }], 0); });
    act(() => { recognition.fireEnd(); }); // silence timeout — user has NOT stopped
    expect(recognition.start).toHaveBeenCalledTimes(1);

    // The restarted session keeps appending from its own index space.
    act(() => { recognition.emit([{ isFinal: true, transcript: 'matter adjourned' }], 0); });
    expect(field).toContain('counsel appeared');
    expect(field).toContain('matter adjourned');
    expect(hook!.status).toBe('listening');
  });

  it('APPEND mode preserves the existing prefix with clean spacing', async () => {
    const vox = mountHarness({ getText: () => 'Existing note about the Okafor matter' });
    act(() => { vox.start(); });
    await settle();
    const recognition = (SpeechRecognitionMock as any).instances[0];

    act(() => { recognition.emit([{ isFinal: true, transcript: 'hearing on Thursday' }], 0); });
    expect(field.startsWith('Existing note about the Okafor matter')).toBe(true);
    expect(field).toContain('hearing on Thursday');
    // No mid-seam space mangling — the seam is a clean newline.
    expect(field).toBe('Existing note about the Okafor matter\nhearing on Thursday');
  });
});

describe('STAGE B — context formatting on stop', () => {
  it('replaces the streamed transcript with the polished output and keeps the raw for revert', async () => {
    mocks.formatVox.mockResolvedValue({ formatted: 'Polished legal copy.', fields: {} });
    const vox = mountHarness({ surface: 'endorsement' });
    act(() => { vox.start(); });
    await settle();
    const recognition = (SpeechRecognitionMock as any).instances[0];
    act(() => { recognition.emit([{ isFinal: true, transcript: 'uh counsel appeared and um matter adjourned' }], 0); });

    act(() => { vox.stop(); });
    await settle();

    // The formatter saw the raw words + the surface context.
    expect(mocks.formatVox).toHaveBeenCalledTimes(1);
    const call = mocks.formatVox.mock.calls[0][0];
    expect(call.surface).toBe('endorsement');
    expect(call.text).toContain('counsel appeared and um matter adjourned');
    expect(call.entityContext).toEqual([{ key: 'Matter', value: 'Chinedu & Sons' }]);

    expect(field).toBe('Polished legal copy.');
    expect(hook!.canRevert).toBe(true);
    expect(hook!.formatError).toBeNull();

    // Revert swaps to the raw transcript — and back.
    act(() => { vox.revert(); });
    expect(field).toContain('counsel appeared and um matter adjourned');
    act(() => { vox.revert(); });
    expect(field).toBe('Polished legal copy.');
  });

  it('KEEPS the raw words when the formatting pass fails, and retry succeeds', async () => {
    mocks.formatVox.mockRejectedValueOnce(new Error('Network down'));
    mocks.formatVox.mockResolvedValueOnce({ formatted: 'Recovered copy.', fields: {} });
    const vox = mountHarness();
    act(() => { vox.start(); });
    await settle();
    const recognition = (SpeechRecognitionMock as any).instances[0];
    act(() => { recognition.emit([{ isFinal: true, transcript: 'file the reply before Friday' }], 0); });

    act(() => { vox.stop(); });
    await settle();

    // Zero data loss — the raw transcript is still in the field.
    expect(field).toBe('file the reply before Friday');
    expect(hook!.formatError).toContain('Network down');
    expect(errors.length).toBe(1);
    expect(errors[0].message).toContain('your dictated words are kept');

    // Retry runs the pass again from the kept snapshot and succeeds.
    act(() => { vox.retry(); });
    await settle();
    expect(field).toBe('Recovered copy.');
    expect(hook!.formatError).toBeNull();
    expect(hook!.canRevert).toBe(true);
  });

  it('applies extracted fields for the form surface (no-clobber is the callers rule)', async () => {
    mocks.formatVox.mockResolvedValue({
      formatted: 'File the reply brief before Friday.',
      fields: { title: 'File the reply brief', dueDate: '2026-12-04' },
    });
    const vox = mountHarness({
      surface: 'form',
      formFields: [
        { key: 'title', label: 'Task title', type: 'text', currentValue: '' },
        { key: 'dueDate', label: 'Due date', type: 'date', currentValue: '' },
      ],
    });
    act(() => { vox.start(); });
    await settle();
    const recognition = (SpeechRecognitionMock as any).instances[0];
    act(() => { recognition.emit([{ isFinal: true, transcript: 'file the reply brief before Friday' }], 0); });
    act(() => { vox.stop(); });
    await settle();

    const call = mocks.formatVox.mock.calls[0][0];
    expect(call.surface).toBe('form');
    expect(call.formFields.map((f: any) => f.key)).toEqual(['title', 'dueDate']);
    expect(appliedFields).toEqual([{ title: 'File the reply brief', dueDate: '2026-12-04' }]);
    expect(field).toBe('File the reply brief before Friday.');
  });

  it('REFORMAT runs Stage B over existing text without recording', async () => {
    mocks.formatVox.mockResolvedValue({ formatted: 'Cleaned existing text.', fields: {} });
    const vox = mountHarness({ surface: 'endorsement', getText: () => 'rough unformatted endorsement uh about the matter' });
    act(() => { vox.reformat(); });
    await settle();

    const call = mocks.formatVox.mock.calls[0][0];
    expect(call.mode).toBe('reformat');
    expect(call.text).toContain('rough unformatted endorsement');
    expect(field).toBe('Cleaned existing text.');
    expect(hook!.canRevert).toBe(true);
    act(() => { vox.revert(); });
    expect(field).toContain('rough unformatted endorsement');
  });
});

describe('BATCH FALLBACK — no SpeechRecognition (Android WebView / Capacitor APK)', () => {
  it('drains the dual-track audio at stop and formats the recovered words', async () => {
    vi.unstubAllGlobals(); // no SpeechRecognition anywhere
    vi.stubGlobal('MediaRecorder', MediaRecorderMock);
    mocks.formatVox.mockResolvedValue({ formatted: 'Recovered from audio.', fields: {} });
    mocks.transcribeBatch.mockResolvedValue({ text: 'words recovered from audio', provider: 'whisper' });

    const vox = mountHarness();
    act(() => { vox.start(); });
    await settle();

    const recorder = (MediaRecorderMock as any).instances[0];
    expect(hook!.engine).toBe('batch');
    expect(hook!.status).toBe('listening');

    // Audio keeps flowing while speech recognition is unavailable.
    act(() => { recorder.emit(600); recorder.emit(900); });

    act(() => { vox.stop(); });
    await settle();

    expect(mocks.transcribeBatch).toHaveBeenCalledTimes(1);
    expect(field).toBe('Recovered from audio.');
  });
});

describe('ERROR & PERMISSION handling', () => {
  it('permission denial never mutates the field and surfaces a clear error', async () => {
    const { requestMicrophonePermission } = await import('../../src/utils/microphonePermission');
    (requestMicrophonePermission as any).mockResolvedValueOnce(false);
    const vox = mountHarness({ getText: () => 'precious existing text' });
    act(() => { vox.start(); });
    await settle();

    expect(errors.length).toBe(1);
    expect(errors[0].message).toContain('Microphone access denied');
    expect(field).toBe('precious existing text'); // zero loss
    expect(hook!.status).toBe('idle');
  });

  it('cancel restores the pre-take text exactly (no formatting pass)', async () => {
    mocks.formatVox.mockResolvedValue({ formatted: 'should never apply', fields: {} });
    const vox = mountHarness({ getText: () => 'existing draft' });
    act(() => { vox.start(); });
    await settle();
    const recognition = (SpeechRecognitionMock as any).instances[0];
    act(() => { recognition.emit([{ isFinal: true, transcript: 'half a thought' }], 0); });
    act(() => { vox.cancel(); });
    await settle();

    expect(field).toBe('existing draft');
    expect(mocks.formatVox).not.toHaveBeenCalled();
    expect(hook!.status).toBe('idle');
  });
});

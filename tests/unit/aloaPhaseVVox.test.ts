/**
 * aloaPhaseVVox — ALOA Experience Overhaul Phase V pins
 * (audit docs/audits/ALOA_Experience_Overhaul_Audit_Phase0.md §5/§10,
 * 2026-12-17): Vox reliability.
 *
 * The audit's two High reliability defects, fixed and pinned:
 *   1. ORPHANED CAPTURES NEVER FINALISE (§153) — if the browser died
 *      mid-recording, closeCapture never ran, so segmentCount stayed unset
 *      and the `expectedCount > 0` condition could never fire — the
 *      session was stuck `recording` forever with no path to recover the
 *      transcript. The orphan-finalize sweep now synthesises the close
 *      from the segments that actually landed (previous-session captures
 *      only; nothing pending), pure + matrix-tested.
 *   2. THE VISIBILITYCHANGE CONFLICT (§154) — micStream's global
 *      forceRelease fired at the same instant the recorder tried to
 *      auto-pause on hide, so resume came back on ENDED tracks. The
 *      hold-on-hide contract: while a recorder session is live, the
 *      hidden-tab release is skipped and the recorder's own pause owns
 *      the transition.
 * Plus the Medium session-poll discipline (miss cap + failed handling) and
 * the stale entitlement copy (Growth → Pro).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  orphanSweepDecision,
  type QueuedCapture,
  type QueuedSegment,
} from '../../src/services/voice/audioQueue';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const APP_START = 1_000_000;
const now = APP_START + 3_600_000; // an hour later — the next app launch

const baseCapture: QueuedCapture = {
  clientLocalId: 'cap1',
  kind: 'session',
  outputMode: 'verbatim',
  startedAt: APP_START - 600_000,
  createdAt: APP_START - 600_000, // created by the PREVIOUS app session
  closed: false, // the browser died before closeCapture
  finalizeAttempts: 0,
  finalizeNextAttemptAt: 0,
  status: 'uploading',
};

// The queue's real segment vocabulary: rows are "pending" until they
// upload (then they are DELETED) or dead-letter ("dead"). The sweep's
// uploaded evidence lives on the CAPTURE row (uploadedProgress).
const seg = (index: number, status: QueuedSegment['status'], endMs = (index + 1) * 30_000): QueuedSegment =>
  ({
    key: `cap1:${index}`,
    clientLocalId: 'cap1',
    segmentIndex: index,
    blob: new Blob(['x']),
    startMs: index * 30_000,
    endMs,
    status,
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: APP_START - 600_000 + index,
  }) as QueuedSegment;

const uploadedProgress = (maxIndex: number, maxEndMs: number) => ({ maxIndex, maxEndMs });

// ── 1. The orphan-finalize sweep (audit §153) ─────────────────────────────

describe('Phase V — the orphan-finalize sweep matrix (audit §153)', () => {
  it('synthesises the close the dead browser never sent — the clean-upload case: every segment uploaded and deleted, the high-water mark on the capture row is the only evidence', () => {
    // The audit's exact scenario: segments uploaded before the browser died
    // are GONE from the queue (deleted on success); without the row's
    // uploadedProgress there is nothing to recover from. The sweep reads it.
    const capture = { ...baseCapture, uploadedProgress: uploadedProgress(2, 90_000) };
    expect(orphanSweepDecision(capture, [], now, APP_START)).toEqual({ segmentCount: 3, totalDurationMs: 90_000 });
  });

  it('synthesises from dead-lettered survivors too, counting to the highest landed index', () => {
    const capture = { ...baseCapture, uploadedProgress: uploadedProgress(0, 30_000) };
    const decision = orphanSweepDecision(capture, [seg(1, 'dead'), seg(2, 'dead')], now, APP_START);
    expect(decision).toEqual({ segmentCount: 3, totalDurationMs: 90_000 });
  });

  it('mixed evidence — progress mark plus dead survivors — counts to the highest, never beyond it', () => {
    const capture = { ...baseCapture, uploadedProgress: uploadedProgress(0, 30_000) };
    const decision = orphanSweepDecision(capture, [seg(1, 'dead')], now, APP_START);
    expect(decision?.segmentCount).toBe(2);
  });

  it('NEVER sweeps: a capture this app session created (still in the user\'s hands)', () => {
    const live = { ...baseCapture, createdAt: APP_START + 10_000 };
    expect(orphanSweepDecision(live, [seg(0, 'dead')], now, APP_START)).toBeNull();
  });

  it('NEVER sweeps: a closed capture (closeCapture ran — not an orphan)', () => {
    const closed = { ...baseCapture, closed: true, segmentCount: 4 };
    expect(orphanSweepDecision(closed, [seg(0, 'dead')], now, APP_START)).toBeNull();
  });

  it('NEVER sweeps: segments still pending (the recording may still be uploading)', () => {
    const capture = { ...baseCapture, uploadedProgress: uploadedProgress(0, 30_000) };
    expect(orphanSweepDecision(capture, [seg(1, 'pending')], now, APP_START)).toBeNull();
  });

  it('NEVER sweeps: nothing ever landed — no progress mark, no survivors (nothing to recover)', () => {
    expect(orphanSweepDecision(baseCapture, [], now, APP_START)).toBeNull();
  });

  it('the drain wires the sweep ahead of the same finalize path', () => {
    const queue = read('src/services/voice/audioQueue.ts');
    expect(queue).toContain('const sweep = orphanSweepDecision(cap, remaining, Date.now());');
    // the synthesised close flows into the UNCHANGED finalize condition
    expect(queue).toContain('const done = !stillPending && expectedCount > 0;');
  });
});

// ── 2. The visibilitychange conflict (audit §154) ────────────────────────

describe('Phase V — hold-on-hide: the recorder\'s pause owns the transition', () => {
  it('micStream exposes the hold and the hidden-tab release respects it', () => {
    const mic = read('src/services/voice/micStream.ts');
    expect(mic).toContain('export function holdMicOnHide(consumerId: string, hold: boolean)');
    // the visibilitychange handler skips while ANY hold is live
    expect(mic).toContain('if (micHoldOnHide.size === 0)');
    // pagehide ALWAYS releases — the offline queue is the recovery path
    expect(mic).toContain("window.addEventListener('pagehide', forceRelease);");
    // releasing the last hold while hidden releases at once (privacy)
    expect(mic).toContain('document.hidden');
  });

  it('the recorder holds while a session is live and drops it in the one cleanup path', () => {
    const rec = read('src/services/voice/audioRecorder.ts');
    expect(rec).toContain("import { acquireMicStream, releaseMicStream, holdMicOnHide } from './micStream';");
    expect(rec).toContain("holdMicOnHide('voice-recorder', true);");
    expect(rec).toContain("holdMicOnHide('voice-recorder', false);");
    // cleanup is the single terminal path (stop / cancel / destroy / fail)
    expect(rec.split('this.cleanup();').length - 1).toBeGreaterThanOrEqual(3);
  });

  it('pause/resume never touches the stream — the tracks survive for resume', () => {
    const rec = read('src/services/voice/audioRecorder.ts');
    const pauseBody = rec.slice(rec.indexOf('  pause(): void {'), rec.indexOf('  resume(): void {'));
    const resumeBody = rec.slice(rec.indexOf('  resume(): void {'), rec.indexOf('  /** Stop and flush'));
    expect(pauseBody).not.toContain('getTracks');
    expect(pauseBody).not.toContain('forceRelease');
    expect(resumeBody).not.toContain('acquireMicStream');
    expect(resumeBody).not.toContain('forceRelease');
  });
});

// ── 3. Session-poll discipline + honest copy (audit §6 Medium) ────────────

describe('Phase V — the session poll caps its misses and handles failure', () => {
  it('three consecutive misses stop the ticking with an honest park', () => {
    const hook = read('src/hooks/useVoxSession.ts');
    expect(hook).toContain('pollMisses >= 3 && pollRef.current');
    expect(hook).toContain('s.phase === "processing" ? { ...s, phase: "queued" } : s');
  });

  it('a server-side failed finalize surfaces as an error, not forever-processing', () => {
    const hook = read('src/hooks/useVoxSession.ts');
    expect(hook).toContain('session?.status === "failed"');
    expect(hook).toContain('session.error || session.synthesisError');
  });

  it('the entitlement copy matches the real gate (Pro, never Growth)', () => {
    const backend = read('convex/voiceCapture.ts');
    expect(backend).toContain('is available on the Pro plan and above');
    expect(backend).not.toContain('Growth plan and above');
  });
});

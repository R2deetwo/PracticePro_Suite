/**
 * useStreamingVox — the two-stage dictation engine behind every inline Vox
 * surface (ROUND 42, owner spec 2026-12-01: "real-time streaming while
 * speaking, Wispr Flow–style context formatting on stop").
 *
 * STAGE A — live streaming while speaking (status 'listening'):
 *   - NATIVE engine (Chrome/Edge/Safari with SpeechRecognition): interim +
 *     final results stream into the target field in real time. Finalized
 *     chunks are deduplicated strictly by result index so Android/Chrome's
 *     overlapping re-emits never repeat words. A premature `onend` (silence
 *     timeout while the user is STILL recording) auto-restarts the stream
 *     seamlessly — committed text survives.
 *   - BATCH engine (Android WebView / Capacitor APK, no SpeechRecognition):
 *     MediaRecorder + 10-second periodic batch transcription (WebM init-
 *     segment seam healing — same battle-tested engine as useFieldDictation),
 *     so words still stream live in ~10s chunks.
 *   - BOTH engines run MediaRecorder in parallel with the live recognizer
 *     (dual-track): clean audio is always retained; if the native
 *     recognizer dies with no words, the audio is recovered at stop.
 *   - A shared AnalyserNode drives `voiceEnergy` for the live equalizer cue.
 *
 * STAGE B — context formatting on stop (status 'formatting'):
 *   - The captured raw transcript + VoxContext (surface, entityContext,
 *     formFields, existingText) runs through the shared context-aware
 *     formatter (convex formatVoxText): filler strip, self-correction
 *     resolution, surface-specific structuring.
 *   - The polished output replaces the provisional stream IN PLACE for
 *     user review — nothing auto-submits. `revert()` swaps back to the raw
 *     transcript (and back again); Ctrl+Z-friendly because the raw is kept.
 *
 * ZERO DATA LOSS: a failed formatting pass keeps the raw transcript in the
 * field, surfaces the error, and leaves `retry()` available. Permission
 * denial / empty audio never clobber existing text.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { acquireMicStream, releaseMicStream } from '../services/voice/micStream';
import { transcribeBatch, blobToBase64 } from '../services/voice/voiceCaptureService';
import { convertBlobToWav, extractWebmInitSegment, buildBatchBlob } from '../utils/webmToWav';
import { requestMicrophonePermission, getMicrophoneErrorMessage } from '../utils/microphonePermission';
import { markUserActivity } from './useIdleTimer';
import { stampVoxUsedAt } from '../utils/voxUsageTracking';
import { formatVox } from '../services/vox/voxFormatService';
// Activity Island (2026-12-26): the presentation bridge — publishes this
// engine's own status/energy/Stop snapshot; holds no audio or transcript.
import { publishDictation, clearDictation } from '../utils/dictationPresence';
import type {
  VoxSurface,
  VoxMode,
  VoxEntityContextLine,
  VoxFieldDescriptor,
} from '../services/vox/types';

export type StreamingVoxStatus = 'idle' | 'listening' | 'formatting';
export type StreamingVoxEngine = 'native' | 'batch';

/** Max auto-restarts of a prematurely-ended native recognizer per take. */
const MAX_NATIVE_RESTARTS = 30;

// ─── Minimal SpeechRecognition typings (no lib ships them) ──────────────────
interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}
interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}
interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export function getSpeechRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as any;
  const ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  return typeof ctor === 'function' ? (ctor as SpeechRecognitionCtor) : null;
}

export interface UseStreamingVoxOptions {
  /** The surface whose formatting rules Stage B applies. */
  surface: VoxSurface;
  /** Reference-only grounding (matter title, suit number, active calendar
   *  date, research thread, …) — read fresh at Stage B time. */
  entityContext?: VoxEntityContextLine[];
  /** Form-surface field descriptors (key/label/type/currentValue). */
  formFields?: VoxFieldDescriptor[];
  /** Current value of the target field — the hook never owns field state. */
  getText: () => string;
  /** Live streaming updates + final polished text land here. */
  onText: (text: string) => void;
  /** Form-surface extracted field values (Stage B). */
  onFields?: (fields: Record<string, string>) => void;
  /** Toast/error surface — human-readable failure copy. */
  onError: (message: string, opts?: { type?: 'error' | 'info' }) => void;
  /** Fired after a SUCCESSFUL Stage-B pass — surfaces run their own
   *  confirmation (e.g. "Endorsement formatted — check it before posting"). */
  onFormatted?: (outcome: { fields: Record<string, string>; reverted?: boolean }) => void;
}

export interface StreamingVox {
  status: StreamingVoxStatus;
  engine: StreamingVoxEngine | null;
  supported: boolean;
  isRecording: boolean;
  elapsedSeconds: number;
  /** 0–100 mic amplitude for the live equalizer cue. */
  voiceEnergy: number;
  /** In-progress interim words (native engine only). */
  interimText: string;
  /** True once any finalized words landed this take. */
  hasDictation: boolean;
  /** True when a formatted result can be swapped back to raw. */
  canRevert: boolean;
  /** Last formatting failure (drives the inline retry affordance). */
  formatError: string | null;
  start: (opts?: { mode?: 'dictate' | 'append' }) => void;
  stop: () => void;
  /** Abort without formatting; the field restores to its pre-take text. */
  cancel: () => void;
  /** Stage B over EXISTING unformatted text (no recording). */
  reformat: () => void;
  /** Re-run the failed formatting pass from the kept raw transcript. */
  retry: () => void;
  /** Swap the field between the polished text and the raw transcript. */
  revert: () => void;
  /** Vox provenance (owner spec 2026-12-03): the raw transcript behind the
   * field's current text + the surface/mode that produced it — the SAVE path
   * persists it on the created record (events carry it into Event Details).
   * Null when no dictation landed on this surface. */
  voxProvenance: () => { rawTranscript: string; surface: string; mode: string } | null;
}

/** Join two text pieces with clean spacing. */
export function joinText(prefix: string, suffix: string): string {
  const a = (prefix || '').replace(/\s+$/, '');
  const b = (suffix || '').replace(/^\s+/, '');
  if (!a) return b;
  if (!b) return a;
  return `${a}\n${b}`;
}

export function useStreamingVox({
  surface,
  entityContext,
  formFields,
  getText,
  onText,
  onFields,
  onError,
  onFormatted,
}: UseStreamingVoxOptions): StreamingVox {
  const [status, setStatus] = useState<StreamingVoxStatus>('idle');
  const [engine, setEngine] = useState<StreamingVoxEngine | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [voiceEnergy, setVoiceEnergy] = useState(0);
  const [interimText, setInterimText] = useState('');
  const [hasDictation, setHasDictation] = useState(false);
  const [canRevert, setCanRevert] = useState(false);
  const [formatError, setFormatError] = useState<string | null>(null);

  const supported = typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined';

  // ── refs (the engine is ref-driven; state only mirrors for render) ──
  const isRecordingRef = useRef(false);
  const statusRef = useRef<StreamingVoxStatus>('idle');
  const engineRef = useRef<StreamingVoxEngine | null>(null);
  const baseTextRef = useRef('');
  const modeRef = useRef<VoxMode>('dictate');
  const committedRef = useRef('');
  const interimRef = useRef('');
  /** Highest FINAL result index already committed — strict dedup guard. */
  const highestFinalIndexRef = useRef(-1);
  const nativeRestartsRef = useRef(0);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const activeMimeRef = useRef('audio/webm');
  const initSegmentRef = useRef<Blob | null>(null);
  const initSplitPromiseRef = useRef<Promise<unknown> | null>(null);
  const chunkedModeRef = useRef<boolean | null>(null);
  const appendedAnyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const periodicRef = useRef<number | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const energyRafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const formattingRef = useRef(false);
  /** Stage-B snapshot: raw transcript + polished output, for revert. */
  const rawSnapshotRef = useRef('');
  const formattedSnapshotRef = useRef('');
  const lastAppliedRef = useRef<'raw' | 'formatted'>('formatted');
  const stopReasonRef = useRef<'user' | 'unmount' | 'cancel'>('user');

  const onTextRef = useRef(onText);
  const onFieldsRef = useRef(onFields);
  const onErrorRef = useRef(onError);
  const onFormattedRef = useRef(onFormatted);
  const getTextRef = useRef(getText);
  const entityContextRef = useRef(entityContext);
  const formFieldsRef = useRef(formFields);
  const surfaceRef = useRef(surface);
  onTextRef.current = onText;
  onFieldsRef.current = onFields;
  onErrorRef.current = onError;
  onFormattedRef.current = onFormatted;
  getTextRef.current = getText;
  entityContextRef.current = entityContext;
  formFieldsRef.current = formFields;
  surfaceRef.current = surface;

  const setBothStatus = (s: StreamingVoxStatus) => {
    statusRef.current = s;
    setStatus(s);
  };

  /** Compose + emit the field's live value: base + committed + interim. */
  const emitLive = useCallback(() => {
    const committed = committedRef.current;
    const interim = interimRef.current;
    const full = joinText(
      modeRef.current === 'append' ? baseTextRef.current : '',
      committed + (interim ? ` ${interim}` : '')
    );
    onTextRef.current(full);
  }, []);

  /** Append one finalized/native chunk to the committed stream. */
  const commitChunk = useCallback(
    (text: string) => {
      const clean = (text || '').replace(/\s+/g, ' ').trim();
      if (!clean) return;
      appendedAnyRef.current = true;
      committedRef.current = committedRef.current
        ? `${committedRef.current.replace(/\s+$/, '')} ${clean}`
        : clean;
      setHasDictation(true);
      emitLive();
    },
    [emitLive]
  );

  // ── BATCH transcription (WebM init-segment seam healing) ──────────────
  const processChunks = useCallback(async (blobs: Blob[]): Promise<string> => {
    if (blobs.length === 0) return '';
    const totalSize = blobs.reduce((s, b) => s + b.size, 0);
    if (totalSize < 500) return '';
    try {
      const batchBlob = buildBatchBlob(initSegmentRef.current, blobs, activeMimeRef.current);
      const wavBlob = await convertBlobToWav(batchBlob);
      const base64Audio = await blobToBase64(wavBlob);
      const { text } = await transcribeBatch({ audioBase64: base64Audio });
      if (text && text.trim()) {
        commitChunk(text.trim());
        return text;
      }
      return '';
    } catch (err: any) {
      console.error('[useStreamingVox] batch transcription failed:', err);
      onErrorRef.current(
        `Transcription error: ${err?.message || 'unknown'}. Your words so far are kept.`,
        { type: 'error' }
      );
      return '';
    }
  }, [commitChunk]);

  // ── The energy visualizer shared by both engines ──────────────────────
  const startVisualizer = useCallback((stream: MediaStream) => {
    try {
      const AudioContextClass = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;
      const context = new AudioContextClass();
      const analyser = context.createAnalyser();
      context.createMediaStreamSource(stream).connect(analyser);
      analyser.fftSize = 256;
      audioCtxRef.current = context;
      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const updateEnergy = () => {
        if (!analyser) return;
        analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
        // Quantized to steps of 4 — the equalizer stays reactive without
        // re-rendering the host surface on every animation frame.
        setVoiceEnergy(Math.min(100, Math.round((sum / dataArray.length) / 2) * 4));
        energyRafRef.current = requestAnimationFrame(updateEnergy);
      };
      updateEnergy();
    } catch {
      /* visualizer is best-effort — dictation never depends on it */
    }
  }, []);

  const teardownVisualizer = useCallback(() => {
    if (energyRafRef.current) { cancelAnimationFrame(energyRafRef.current); energyRafRef.current = null; }
    if (audioCtxRef.current) { try { audioCtxRef.current.close(); } catch { /* already closed */ } }
    audioCtxRef.current = null;
    setVoiceEnergy(0);
  }, []);

  // ── NATIVE recognizer wiring ──────────────────────────────────────────
  const startNative = useCallback(
    (stream: MediaStream) => {
      const Ctor = getSpeechRecognition();
      if (!Ctor) return false;
      const recognition = new Ctor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'en-NG';
      recognition.onstart = () => {
        // nothing — status is driven by the take, not the recognizer
      };
      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        if (!isRecordingRef.current) return;
        // STRICT INDEX DEDUP: process results from event.resultIndex, and
        // only FINAL results with an index HIGHER than anything already
        // committed — Chrome/WebView re-emits overlap and would otherwise
        // duplicate words. Interim always overwrites (never accumulates).
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (!result || result.length === 0) continue;
          const transcript = result[0].transcript || '';
          if (result.isFinal) {
            if (i > highestFinalIndexRef.current) {
              highestFinalIndexRef.current = i;
              setInterimText('');
              interimRef.current = '';
              commitChunk(transcript);
            }
          } else {
            interimRef.current = transcript;
            setInterimText(transcript);
            emitLive();
          }
        }
      };
      recognition.onend = () => {
        // PREMATURE SILENCE TIMEOUT while the user is still recording:
        // auto-restart and keep appending seamlessly (committed text
        // survives; the fresh session's indices start over).
        if (isRecordingRef.current && nativeRestartsRef.current < MAX_NATIVE_RESTARTS) {
          nativeRestartsRef.current += 1;
          highestFinalIndexRef.current = -1;
          try { recognition.start(); return; } catch { /* fall through to stop */ }
        }
        if (isRecordingRef.current && engineRef.current === 'native') {
          // Restart budget exhausted — degrade to the batch engine using
          // the recorder that is already running.
          engineRef.current = 'batch';
          setEngine('batch');
          if (mediaRecorderRef.current?.state === 'recording' && chunkedModeRef.current !== false) {
            periodicRef.current = window.setInterval(async () => {
              if (mediaRecorderRef.current?.state === 'recording' && audioChunksRef.current.length > 0) {
                const chunks = audioChunksRef.current;
                audioChunksRef.current = [];
                await processChunks(chunks);
              }
            }, 10000);
          }
        }
      };
      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        const kind = event?.error || 'unknown';
        if (kind === 'not-allowed' || kind === 'service-not-allowed') {
          onErrorRef.current(
            'Voice recognition was blocked. Allow microphone access for this app, then try again.',
            { type: 'error' }
          );
          stopAllRef.current('user');
        } else if (kind === 'audio-capture') {
          onErrorRef.current('No microphone found — check that a mic is connected.', { type: 'error' });
          stopAllRef.current('user');
        }
        // 'no-speech', 'network', 'aborted' — the onend auto-restart or the
        // dual-track recorder covers these; never surface mid-take noise.
      };
      recognitionRef.current = recognition;
      try {
        recognition.start();
        return true;
      } catch {
        recognitionRef.current = null;
        return false;
      }
    },
    [commitChunk, emitLive, processChunks] // stopAll referenced below via ref
  );

  // stopAll is declared below startNative; the recognizer's error handlers
  // fire long after render, so they reach it through this stable ref.
  const stopAllRef = useRef<(reason: 'user' | 'unmount' | 'cancel') => void>(() => {});

  const stopAll = useCallback((reason: 'user' | 'unmount' | 'cancel') => {
    stopReasonRef.current = reason;
    if (periodicRef.current) { clearInterval(periodicRef.current); periodicRef.current = null; }
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    if (heartbeatRef.current) { clearInterval(heartbeatRef.current); heartbeatRef.current = null; }
    teardownVisualizer();
    isRecordingRef.current = false;
    setIsRecording(false);
    const recognition = recognitionRef.current;
    if (recognition) {
      recognition.onend = null;
      recognition.onresult = null;
      recognition.onerror = null;
      try { recognition.abort(); } catch { /* already stopped */ }
      recognitionRef.current = null;
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* already stopped */ }
    }
  }, [teardownVisualizer]);
  stopAllRef.current = stopAll;

  // ── START (Stage A) ────────────────────────────────────────────────────
  const start = useCallback(
    (opts?: { mode?: 'dictate' | 'append' }) => {
      if (isRecordingRef.current || !supported) return;
      const currentText = getTextRef.current() || '';
      const mode: VoxMode = opts?.mode || (currentText.trim() ? 'append' : 'dictate');
      baseTextRef.current = mode === 'append' ? currentText : '';
      modeRef.current = mode;
      committedRef.current = '';
      interimRef.current = '';
      setInterimText('');
      highestFinalIndexRef.current = -1;
      nativeRestartsRef.current = 0;
      appendedAnyRef.current = false;
      setHasDictation(false);
      setCanRevert(false);
      setFormatError(null);
      rawSnapshotRef.current = '';
      formattedSnapshotRef.current = '';
      stopReasonRef.current = 'user';

      void (async () => {
        let claimed = false;
        try {
          const granted = await requestMicrophonePermission();
          if (!granted) {
            onErrorRef.current(
              'Microphone access denied. On the app, go to Settings → Apps → PracticePro → Permissions → Microphone → Allow. On web, click the mic icon in your browser\'s address bar.',
              { type: 'error' }
            );
            return;
          }
          const stream = await acquireMicStream();
          claimed = true;

          startVisualizer(stream);

          let mimeType = 'audio/webm';
          if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported) {
            if (!MediaRecorder.isTypeSupported('audio/webm')) {
              if (MediaRecorder.isTypeSupported('audio/mp4')) mimeType = 'audio/mp4';
              else if (MediaRecorder.isTypeSupported('audio/ogg')) mimeType = 'audio/ogg';
            }
          }
          activeMimeRef.current = mimeType;
          initSegmentRef.current = null;
          initSplitPromiseRef.current = null;
          chunkedModeRef.current = null;
          audioChunksRef.current = [];

          // DUAL-TRACK recorder — always retained for recovery (native) or
          // periodically transcribed (batch).
          const recorder = new MediaRecorder(stream, { mimeType });
          mediaRecorderRef.current = recorder;
          recorder.ondataavailable = (event) => {
            if (event.data.size === 0) return;
            audioChunksRef.current.push(event.data);
            if (!initSplitPromiseRef.current) {
              initSplitPromiseRef.current = extractWebmInitSegment(event.data)
                .then((split) => {
                  if (split) {
                    initSegmentRef.current = split.initSegment;
                    chunkedModeRef.current = true;
                    if (split.remainder) {
                      audioChunksRef.current = [split.remainder, ...audioChunksRef.current.slice(1)];
                    } else {
                      audioChunksRef.current = audioChunksRef.current.slice(1);
                    }
                  } else {
                    chunkedModeRef.current = false;
                  }
                  return split;
                })
                .catch(() => {
                  chunkedModeRef.current = false;
                  return null;
                });
            }
          };

          isRecordingRef.current = true;
          setIsRecording(true);
          setBothStatus('listening');
          setElapsedSeconds(0);
          stampVoxUsedAt();
          markUserActivity();

          timerRef.current = window.setInterval(() => {
            setElapsedSeconds((s) => (s < 600 ? s + 1 : s));
          }, 1000);
          heartbeatRef.current = window.setInterval(markUserActivity, 30_000);

          recorder.start(1000);

          // ENGINE CHOICE: native streaming when the platform ships
          // SpeechRecognition; else batch (Android WebView route).
          const Ctor = getSpeechRecognition();
          if (Ctor) {
            const nativeStarted = startNative(stream);
            if (nativeStarted) {
              engineRef.current = 'native';
              setEngine('native');
            }
          }
          if (!recognitionRef.current) {
            engineRef.current = 'batch';
            setEngine('batch');
            setBothStatus('listening');
            // Periodic 10s transcription — WebM-only (init segment
            // prepended); non-WebM recorders transcribe once at stop.
            periodicRef.current = window.setInterval(async () => {
              if (chunkedModeRef.current === false) return;
              if (mediaRecorderRef.current?.state === 'recording' && audioChunksRef.current.length > 0) {
                try { await initSplitPromiseRef.current; } catch { /* fallback set */ }
                const chunks = audioChunksRef.current;
                audioChunksRef.current = [];
                await processChunks(chunks);
              }
            }, 10000);
          }
        } catch (err: any) {
          if (claimed) releaseMicStream();
          console.error('[useStreamingVox] engine failed to start:', err);
          onErrorRef.current(getMicrophoneErrorMessage(err), { type: 'error' });
          stopAll('user');
        }
      })();
    },
    [supported, startNative, startVisualizer, processChunks, stopAll]
  );

  // ── STAGE B — the context-aware formatting pass ────────────────────────
  const runFormatPass = useCallback(
    async (rawInput: string) => {
      if (formattingRef.current) return;
      const raw = (rawInput || '').trim();
      const base = modeRef.current === 'append' ? baseTextRef.current : '';
      // No speech landed — restore the field to its pre-take state; a take
      // that already streamed words is never nagged (useFieldDictation rule).
      if (!raw && !appendedAnyRef.current) {
        onTextRef.current(base);
        setBothStatus('idle');
        if (audioChunksRef.current.length === 0 || audioChunksRef.current.reduce((s, b) => s + b.size, 0) < 500) {
          onErrorRef.current(
            'No speech detected. Hold the mic button and speak for at least 2 seconds.',
            { type: 'info' }
          );
          return;
        }
      }
      if (!raw) {
        // Nothing from the recognizer, but audio exists — recovery drain.
        try { await initSplitPromiseRef.current; } catch { /* fallback set */ }
        const finalChunks = audioChunksRef.current;
        audioChunksRef.current = [];
        const recovered = await processChunks(finalChunks);
        if (!recovered || !recovered.trim()) {
          onTextRef.current(base);
          setBothStatus('idle');
          return;
        }
        // fallthrough formats the recovered words
        rawSnapshotRef.current = committedRef.current;
      } else {
        rawSnapshotRef.current = raw;
      }
      if (!rawSnapshotRef.current.trim()) {
        onTextRef.current(base);
        setBothStatus('idle');
        return;
      }

      formattingRef.current = true;
      setBothStatus('formatting');
      try {
        const outcome = await formatVox({
          surface: surfaceRef.current,
          mode: modeRef.current,
          text: rawSnapshotRef.current,
          existingText: modeRef.current === 'append' ? baseTextRef.current : undefined,
          entityContext: entityContextRef.current || undefined,
          formFields: formFieldsRef.current || undefined,
        });
        formattedSnapshotRef.current = outcome.formatted;
        lastAppliedRef.current = 'formatted';
        setFormatError(null);
        // Form surfaces: apply extracted fields (caller owns the no-clobber
        // application); the cleaned narrative still lands in the target.
        if (Object.keys(outcome.fields).length > 0 && onFieldsRef.current) {
          onFieldsRef.current(outcome.fields);
        }
        const finalText =
          modeRef.current === 'append' ? joinText(baseTextRef.current, outcome.formatted) : outcome.formatted;
        onTextRef.current(finalText);
        setCanRevert(true);
        setBothStatus('idle');
        onFormattedRef.current?.({ fields: outcome.fields });
      } catch (err: any) {
        // ZERO DATA LOSS: the raw transcript stays in the field; retry is
        // armed from the kept raw snapshot.
        console.error('[useStreamingVox] formatting pass failed:', err);
        const finalText = modeRef.current === 'append' ? joinText(baseTextRef.current, rawSnapshotRef.current) : rawSnapshotRef.current;
        onTextRef.current(finalText);
        setCanRevert(false);
        setFormatError(err?.message || 'Formatting failed — your words are unchanged. Retry when you are back online.');
        onErrorRef.current(`${err?.message || 'Formatting failed'} — your dictated words are kept. You can retry.`, {
          type: 'error',
        });
        setBothStatus('idle');
      } finally {
        formattingRef.current = false;
      }
    },
    [processChunks]
  );

  const stop = useCallback(() => {
    if (!isRecordingRef.current) return;
    stopAll('user');
    setInterimText('');
    interimRef.current = '';
    void (async () => {
      // Drain the dual-track recorder's final audio (recovery only — a
      // take with committed words never re-transcribes and duplicates).
      try { await initSplitPromiseRef.current; } catch { /* fallback set */ }
      const finalChunks = audioChunksRef.current;
      audioChunksRef.current = [];
      if (
        engineRef.current === 'batch' &&
        finalChunks.reduce((s, b) => s + b.size, 0) >= 500 &&
        !appendedAnyRef.current
      ) {
        await processChunks(finalChunks);
      }
      releaseMicStream();
      void runFormatPass(committedRef.current);
    })();
  }, [stopAll, processChunks, runFormatPass]);

  const cancel = useCallback(() => {
    if (!isRecordingRef.current) return;
    stopAll('cancel');
    setInterimText('');
    interimRef.current = '';
    committedRef.current = '';
    audioChunksRef.current = [];
    releaseMicStream();
    // restore the pre-take text exactly
    onTextRef.current(modeRef.current === 'append' ? baseTextRef.current : '');
    setBothStatus('idle');
    setHasDictation(false);
  }, [stopAll]);

  /** Stage B over EXISTING unformatted text — the Reformat action. */
  const reformat = useCallback(() => {
    const snapshot = (getTextRef.current() || '').trim();
    if (!snapshot) {
      onErrorRef.current('Type or dictate the text first, then reformat it.', { type: 'info' });
      return;
    }
    if (formattingRef.current) return;
    modeRef.current = 'reformat';
    baseTextRef.current = '';
    rawSnapshotRef.current = snapshot;
    setFormatError(null);
    void runFormatPass(snapshot);
  }, [runFormatPass]);

  const retry = useCallback(() => {
    if (formattingRef.current || !rawSnapshotRef.current.trim()) return;
    void runFormatPass(rawSnapshotRef.current);
  }, [runFormatPass]);

  const revert = useCallback(() => {
    if (!rawSnapshotRef.current) return;
    const base = modeRef.current === 'reformat' ? '' : modeRef.current === 'append' ? baseTextRef.current : '';
    const next =
      lastAppliedRef.current === 'formatted'
        ? joinText(base, rawSnapshotRef.current)
        : formattedSnapshotRef.current
          ? joinText(base, formattedSnapshotRef.current)
          : joinText(base, rawSnapshotRef.current);
    lastAppliedRef.current = lastAppliedRef.current === 'formatted' ? 'raw' : 'formatted';
    onTextRef.current(next);
  }, []);

  /** Vox provenance (owner spec 2026-12-03): the raw transcript behind the
   * field's current text, plus the surface/mode that produced it — the save
   * path persists it on the created record (events → Event Details). Null
   * when no dictation/reformat ever landed on this surface. */
  const voxProvenance = useCallback(() => {
    const raw = (rawSnapshotRef.current || '').trim();
    if (!raw && !formattedSnapshotRef.current.trim()) return null;
    return {
      rawTranscript: raw,
      surface: surfaceRef.current,
      mode: modeRef.current,
    };
  }, []);

  // A1 hygiene: release the mic silently if the surface unmounts mid-take.
  useEffect(
    () => () => {
      if (isRecordingRef.current) {
        stopAllRef.current('unmount');
        releaseMicStream();
      }
    },
    []
  );

  // ── ACTIVITY ISLAND PRESENCE (2026-12-26) ────────────────────────────
  // Publish a small status snapshot for the shared Activity Island. This is
  // a presentation bridge only: no stream, transcript or transcription
  // lives here — the island mirrors THIS engine's status, its real
  // analyser energy and the same `stop` the inline VoxTrigger offers.
  // A finished take (stop → formatting → idle) reports 'completed' so the
  // island can show "Dictation ready to review"; a cancelled take reports
  // nothing — no text is ever discarded by this bridge.
  const islandStopRef = useRef(stop);
  islandStopRef.current = stop;
  const islandPrevStatusRef = useRef<StreamingVoxStatus>('idle');
  useEffect(() => {
    const prev = islandPrevStatusRef.current;
    if (status === 'listening') {
      publishDictation({
        source: 'vox',
        phase: 'recording',
        label: 'Vox dictation',
        elapsedMs: elapsedSeconds * 1000,
        energy: voiceEnergy,
        stop: () => islandStopRef.current(),
        queuedReason: null,
      });
    } else if (status === 'formatting') {
      publishDictation({
        source: 'vox',
        phase: 'transcribing',
        label: 'Vox dictation',
        elapsedMs: elapsedSeconds * 1000,
        energy: 0,
        stop: null,
        queuedReason: null,
      });
    } else if (prev !== 'idle') {
      clearDictation('vox', prev === 'formatting' ? 'completed' : undefined);
    }
    islandPrevStatusRef.current = status;
  }, [status, elapsedSeconds, voiceEnergy]);
  // Never leave a stale live entry behind an unmounted engine.
  useEffect(() => () => { clearDictation('vox'); }, []);

  return {
    status,
    engine,
    supported,
    isRecording,
    elapsedSeconds,
    voiceEnergy,
    interimText,
    hasDictation,
    canRevert,
    formatError,
    start,
    stop,
    cancel,
    reformat,
    retry,
    revert,
    voxProvenance,
  };
}

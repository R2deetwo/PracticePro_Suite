/**
 * dictationPresence — the presentation bridge between a live dictation
 * engine and the PracticePro Activity Island (design-system phase 2,
 * 2026-12-26).
 *
 * NOT A DICTATION ENGINE. It holds no microphone stream, no transcript and
 * no transcription — the owning engine (useStreamingVox for inline Vox,
 * useQuickCapture via useCourtDictation for Court Mode) keeps all of that.
 * An engine only PUBLISHES a small status snapshot (phase, elapsed time,
 * the analyser energy it already computes, and the Stop callback it already
 * exposes). <ActivityIsland/> renders the most urgent live entry so a
 * recording started in any composer is visible from anywhere in the app.
 *
 * Guarantees (owner brief, non-negotiable):
 *   - Never acquires a second microphone stream: `energy` is the engine's
 *     own AnalyserNode value passed through unchanged.
 *   - Never interrupts a recording or discards text: the island's Stop
 *     calls the engine's own `stop`, the same control the inline
 *     VoxTrigger / DictationBar already offer.
 *   - Clearing on idle is the engine's job, exactly like its own status.
 */

export type DictationSource = 'vox' | 'court';

export type DictationPhase = 'recording' | 'transcribing' | 'queued';

export interface DictationPresence {
  source: DictationSource;
  phase: DictationPhase;
  /** Human label — "Vox dictation", "Court dictation". */
  label: string;
  elapsedMs: number;
  /** Live analyser energy 0–100 — the real signal, never synthesized. */
  energy: number;
  /** The engine's own Stop. Null where the workflow does not permit
   *  stopping (transcribing / queued) — the island then shows no Stop. */
  stop: (() => void) | null;
  /** Honest copy for a queued capture (offline vs still-transcribing). */
  queuedReason?: 'offline' | 'pending' | null;
}

export type DictationOutcome = 'completed' | 'cancelled' | 'failed';

export interface DictationCompletion {
  source: DictationSource;
  /** Epoch-ms — the island shows the review-ready note for a short window. */
  at: number;
}

const entries = new Map<DictationSource, DictationPresence>();
const listeners = new Set<(head: DictationPresence | null) => void>();
const sequences = new Map<DictationSource, number>();
let sequence = 0;

/** How long the "ready to review" completion note stays on the island. */
export const DICTATION_COMPLETE_VISIBLE_MS = 5000;

let completion: DictationCompletion | null = null;
const completionListeners = new Set<(c: DictationCompletion | null) => void>();

const PHASE_URGENCY: Record<DictationPhase, number> = {
  recording: 3,
  transcribing: 2,
  queued: 1,
};

/** The one entry the island should show: most urgent, then most recent. */
export function getDictationPresence(): DictationPresence | null {
  let head: DictationPresence | null = null;
  for (const entry of entries.values()) {
    if (!head) {
      head = entry;
      continue;
    }
    const urgency = PHASE_URGENCY[entry.phase] - PHASE_URGENCY[head.phase];
    if (urgency > 0 || (urgency === 0 && (sequences.get(entry.source) ?? 0) > (sequences.get(head.source) ?? 0))) {
      head = entry;
    }
  }
  return head;
}

function emit(): void {
  const head = getDictationPresence();
  for (const listener of listeners) {
    try { listener(head); } catch { /* a broken listener never stops a recording */ }
  }
}

/** Publish (or replace) a source's live snapshot. Call it on every phase /
 *  energy change — it is a plain object swap, not an audio operation. */
export function publishDictation(presence: DictationPresence): void {
  entries.set(presence.source, { ...presence });
  sequences.set(presence.source, ++sequence);
  // A new live take always retires an earlier review-ready note.
  if (completion) setCompletion(null);
  emit();
}

/** Clear a source when it goes idle. `outcome` records how it ended so the
 *  island can show the review-ready state only for a finished take. */
export function clearDictation(source: DictationSource, outcome?: DictationOutcome): void {
  entries.delete(source);
  if (outcome === 'completed') setCompletion({ source, at: Date.now() });
  emit();
}

export function subscribeDictation(listener: (head: DictationPresence | null) => void): () => void {
  listeners.add(listener);
  listener(getDictationPresence());
  return () => { listeners.delete(listener); };
}

export function getDictationCompletion(): DictationCompletion | null {
  if (completion && Date.now() - completion.at >= DICTATION_COMPLETE_VISIBLE_MS) {
    completion = null;
  }
  return completion;
}

function setCompletion(next: DictationCompletion | null): void {
  completion = next;
  for (const listener of completionListeners) {
    try { listener(next); } catch { /* never block the engine */ }
  }
}

export function subscribeDictationCompletion(listener: (c: DictationCompletion | null) => void): () => void {
  completionListeners.add(listener);
  listener(getDictationCompletion());
  return () => { completionListeners.delete(listener); };
}

/** Test/reset helper — clears every live entry without recording an outcome. */
export function resetDictationPresence(): void {
  entries.clear();
  sequences.clear();
  setCompletion(null);
  emit();
}

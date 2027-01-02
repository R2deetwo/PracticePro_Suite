/**
 * AI Request Queue — Deterministic sequential processing
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Problem being solved:
 *   Concurrent, un-throttled API calls create race conditions in the UI
 *   state mapping. Response to Question 1 may print only after Question 2
 *   is sent, or the UI may freeze/crash post-submission on mobile.
 *
 * Solution:
 *   A strict sequential processing loop. If a request is pending, all
 *   subsequent user inputs sit in a local queue. Task N+1 CANNOT fire
 *   until Task N completely resolves (success) or catches (error).
 *
 * Features:
 *   - Strict FIFO ordering (no parallel AI calls)
 *   - AbortController timeout per request (120 s default, constructor-tunable —
 *     PHASE R: the timeout copy is templated from this real value; it used to
 *     claim "15 seconds" while users actually waited 120)
 *   - API key pre-flight validation before any network payload
 *   - Graceful error propagation per task
 */

export interface QueuedTask<T> {
    id: string;
    execute: (signal: AbortSignal) => Promise<T>;
    onSuccess: (result: T) => void;
    onError: (error: Error) => void;
}

interface InternalTask<T> extends QueuedTask<T> {
    controller: AbortController;
    /** Set in processNext when the task ACTUALLY starts executing — see the
     *  timer-at-execution fix below. */
    timeoutId?: ReturnType<typeof setTimeout>;
    /** Per-task deadline override (TIMEOUT COORDINATION, owner brief §6,
     *  2026-12-30): the classifier's routing grants high-complexity tiers up
     *  to 150 s (routingFor().budgetMs) — a flat 120 s queue deadline killed
     *  exactly those valid long-running turns mid-flight (the "Failed during:
     *  Writing" card after a 120 s abort of a 150 s budget). The turn caller
     *  passes max(default, budget + grace) here; everything else keeps the
     *  constructor default. Stalled-request detection stays INSIDE the
     *  execution (geminiService's per-attempt watchdog) — the queue deadline
     *  is the outer bound for legitimate long work, not the stall detector. */
    timeoutMsOverride?: number;
}

const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * AIRequestQueue — a self-contained sequential queue.
 *
 * Usage:
 *   const queue = new AIRequestQueue();
 *   queue.enqueue({
 *     id: uuid(),
 *     execute: async (signal) => { return await fetchAI(signal); },
 *     onSuccess: (result) => { /* update UI *\/ },
 *     onError: (err) => { /* show error card *\/ },
 *   });
 */
export class AIRequestQueue {
    private queue: InternalTask<any>[] = [];
    private processing = false;
    private timeoutMs: number;
    /** Set by cancelAll() so the in-flight abort can be reported as a USER
     *  cancellation instead of a timeout — Stop must never persist a
     *  "Request Timed Out" failure card for a request the user killed. */
    private cancelledCurrent = false;

    constructor(timeoutMs: number = DEFAULT_TIMEOUT_MS) {
        this.timeoutMs = timeoutMs;
    }

    /** True if a request is currently being processed. */
    get isProcessing(): boolean {
        return this.processing;
    }

    /** Number of tasks waiting in the queue. */
    get pendingCount(): number {
        return this.queue.length;
    }

    /**
     * Enqueue a task for sequential processing.
     * Returns a promise that resolves/rejects when the task completes.
     *
     * RELIABILITY FIX (2026-12-27): the 120 s deadline used to start at
     * ENQUEUE time — a turn queued behind another turn inherited elapsed
     * time and could be aborted BEFORE it ever ran (user-visible as
     * "Request timed out" for a request that never executed). The deadline
     * now starts in processNext, when the task actually begins executing,
     * so every turn gets its full budget of real execution time.
     *
     * TIMEOUT COORDINATION (owner brief §6, 2026-12-30): opts.timeoutMs
     * overrides the constructor deadline for THIS task only — the turn
     * caller passes the classifier's routing budget (+ grace) so a 150 s
     * HIGH_STAKES turn is never aborted at 120 s, while simple requests
     * keep the default bound.
     */
    enqueue<T>(task: QueuedTask<T>, opts?: { timeoutMs?: number }): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            const controller = new AbortController();

            const internalTask: InternalTask<T> = {
                ...task,
                controller,
                timeoutMsOverride: opts?.timeoutMs,
                onSuccess: (result: T) => {
                    task.onSuccess(result);
                    resolve(result);
                },
                onError: (error: Error) => {
                    task.onError(error);
                    reject(error);
                },
            };

            this.queue.push(internalTask);
            void this.processNext();
        });
    }

    /**
     * Cancel all pending tasks (not the one currently processing).
     * The current task is aborted via its AbortController.
     *
     * Task 63 fixes (the old version corrupted the queue two ways):
     *   1. It force-set `processing = false` while the current task was
     *      still executing. If that task's execute() ignored the abort
     *      signal (Convex mutations do), the NEXT enqueue started
     *      processNext() immediately — which re-executed queue[0] (the
     *      still-running task!) in parallel, and the first completion's
     *      finally then shift()-ed the WRONG task off the queue.
     *   2. Tasks popped here never fired onSuccess/onError — callers'
     *      pending counters (e.g. AloaChat's pendingQueueCount) leaked
     *      upward forever. They now receive a deterministic cancel error.
     * `processing` is left to processNext's finally block, which is the
     * only place that manages it truthfully.
     */
    cancelAll(): void {
        // Abort the currently-processing task if any (it stays at queue[0]
        // until its own finally shifts it — see processNext).
        if (this.queue.length > 0) {
            const current = this.queue[0];
            if (current.timeoutId) clearTimeout(current.timeoutId);
            this.cancelledCurrent = true;
            current.controller.abort();
        }
        // Clear the rest with a deterministic error so their callbacks
        // run and their enqueue promises settle (no leaks).
        while (this.queue.length > 1) {
            const task = this.queue.pop()!;
            if (task.timeoutId) clearTimeout(task.timeoutId);
            task.onError(new Error('Request cancelled.'));
        }
    }

    private async processNext(): Promise<void> {
        if (this.processing) return;
        if (this.queue.length === 0) return;

        this.processing = true;
        const task = this.queue[0];

        // RELIABILITY FIX (2026-12-27): the deadline arms HERE — at execution
        // start — not at enqueue. clearTimeout(undefined) in cancelAll is a
        // safe no-op for tasks that never started.
        // TIMEOUT COORDINATION (owner brief §6): the effective deadline is the
        // per-task override when one was granted, else the constructor value.
        const effectiveTimeoutMs = task.timeoutMsOverride ?? this.timeoutMs;
        task.timeoutId = setTimeout(() => {
            task.controller.abort();
        }, effectiveTimeoutMs);

        // TASK 63 FIX: the timeout used to only abort the signal — if
        // execute() ignored it (Convex mutations do), the `await` below
        // never settled and the queue was blocked FOREVER: every subsequent
        // message sat behind one hung request ("does not send"). Racing the
        // abort guarantees the queue always moves on; the losing execute
        // promise is swallowed so it can never surface as an unhandled
        // rejection or fire callbacks a second time.
        const settleRace = new Promise<never>((_, reject) => {
            const abortErr = new DOMException('Aborted', 'AbortError');
            if (task.controller.signal.aborted) { reject(abortErr); return; }
            task.controller.signal.addEventListener('abort', () => reject(abortErr), { once: true });
        });
        settleRace.catch(() => { /* late abort after the race settled — swallow */ });
        const execPromise = task.execute(task.controller.signal);
        execPromise.catch(() => { /* race lost / late failure — handled via the race */ });

        try {
            const result = await Promise.race([execPromise, settleRace]);
            if (task.timeoutId) clearTimeout(task.timeoutId);
            task.onSuccess(result);
        } catch (err: any) {
            if (task.timeoutId) clearTimeout(task.timeoutId);
            // If aborted by timeout, give a clearer message
            // PHASE R: the copy states the REAL deadline (templated from the
            // queue's configured timeout), not a hardcoded — and wrong — 15 s.
            if (task.controller.signal.aborted || err?.name === 'AbortError') {
                if (this.cancelledCurrent && this.queue[0] === task) {
                    // The user pressed Stop — report a cancellation, never a
                    // timeout, so the chat settles into a "stopped" state.
                    this.cancelledCurrent = false;
                    task.onError(new Error(CANCELLED_TEXT));
                } else {
                    const timeoutSeconds = Math.max(1, Math.round(effectiveTimeoutMs / 1000));
                    const timeoutError = new Error(
                        `Request timed out after ${timeoutSeconds} seconds. Please check your connection and try again.`
                    );
                    task.onError(timeoutError);
                }
            } else {
                task.onError(err instanceof Error ? err : new Error(String(err)));
            }
        } finally {
            this.cancelledCurrent = false;
            // Task 63: only shift if this task is STILL at the head — a
            // cancelAll-era re-entry could have re-ordered the queue, and
            // blindly shift()-ing would evict a task that is mid-flight.
            if (this.queue[0] === task) {
                this.queue.shift();
            }
            this.processing = false;
            // Process the next task in the queue if any
            if (this.queue.length > 0) {
                void this.processNext();
            }
        }
    }
}

// ─── Singleton queue for the ALOA/ARIA chat ──────────────────────────────
// A single shared queue ensures all AI requests across the app are
// serialized — no two AI calls can race against each other.
let _globalQueue: AIRequestQueue | null = null;

export const getGlobalAIQueue = (): AIRequestQueue => {
    if (!_globalQueue) {
        _globalQueue = new AIRequestQueue();
    }
    return _globalQueue;
};

// ─── API Key Pre-Flight Validation ───────────────────────────────────────
/**
 * Validates that a Gemini API key exists before initiating a network
 * payload. Returns a user-friendly error message if the key is missing
 * or clearly malformed.
 *
 * This is called BEFORE any fetch() so we never send a request that's
 * doomed to fail with a 403.
 */
import { getGeminiApiKey } from './aiUtils';
import { CANCELLED_TEXT } from '../assistant/core/activity';

/**
 * Validates that a Gemini API key exists before initiating a network
 * payload. Checks BOTH the user's personal key (localStorage) AND the
 * firm-wide key (passed via appState).
 *
 * We intentionally do NOT check the key format (startsWith, length) here
 * because that caused false rejections of valid keys. The API itself
 * will return a 403 if the key is actually invalid, and that error is
 * already handled gracefully by the onError handler.
 */
/** Key-resolution reason — the UI uses this to phrase the RIGHT message
 *  (never "API Key Required" when a key exists but looks malformed, and
 *  never a re-enter-your-key instruction when the real problem is quota,
 *  network or provider availability). */
export type ApiKeyPreFlightReason = 'missing' | 'malformed';

export interface ApiKeyPreFlightResult {
    valid: boolean;
    error?: string;
    reason?: ApiKeyPreFlightReason;
    /** Which key source resolved (or would have resolved) — diagnostics for
     *  the Settings-says-active-but-chat-says-required discrepancy. */
    source?: 'firm' | 'personal';
}

/**
 * A REDACTED/masked placeholder (••••, dots, asterisks) is NOT a key.
 * The settings screen shows masks in input fields; when a masked value
 * leaks into a saved firm setting (or a redacted server read is passed
 * here), treating it as a real key made chat reject requests with
 * "API Key Required" while the SAME user's personal key probed healthy
 * ("Key active") in Settings — the exact discrepancy this module fixes.
 */
export const isMaskedKeyMaterial = (value?: string | null): boolean => {
    if (!value) return false;
    const t = value.trim();
    if (!t) return false;
    return /^[•●*·.\u2022\u25CF\s]+$/.test(t);
};

export const validateAPIKey = (firmKey?: string, opts?: { firmKeySet?: boolean }): ApiKeyPreFlightResult => {
    // S2 (security spine): a firm key stored SERVER-SIDE (redacted from
    // client reads — the `firmGeminiKeySet` flag) means AI calls route
    // through the authenticated platform proxy. No local key material is
    // required, so the pre-flight passes.
    if (opts?.firmKeySet) {
        return { valid: true, source: 'firm' };
    }
    const personalKey = getGeminiApiKey();
    // A masked firm value must NEVER shadow a healthy personal key — fall
    // through to the personal key as if the firm setting were absent.
    const firmKeyEffective = isMaskedKeyMaterial(firmKey) ? undefined : (firmKey || undefined);
    const key = firmKeyEffective || personalKey;
    const source: 'firm' | 'personal' = firmKeyEffective ? 'firm' : 'personal';

    if (!key) {
        return {
            valid: false,
            reason: 'missing',
            source,
            error: 'No Gemini API key configured. Get a free key at https://aistudio.google.com/app/apikey and paste it in Settings → AI Settings → API Key Configuration.',
        };
    }

    // Only check that the key exists and has a reasonable length.
    // Don't check the prefix — some valid keys may have different formats.
    if (key.trim().length < 20) {
        return {
            valid: false,
            reason: 'malformed',
            source,
            error: `The ${source === 'firm' ? 'workspace AI key' : 'saved Gemini key'} looks incomplete (${key.trim().length} characters). Re-save it in Settings → AI Settings → API Key Configuration, or remove it so your personal key is used.`,
        };
    }

    return { valid: true, source };
};

/**
 * aiReliability.ts — Failure classification, SSE framing, and bounded
 * automatic recovery for ALOA's first-attempt AI pipeline.
 *
 * Pure module (no React, no Convex) so every branch is unit-testable.
 */

export type AiFailureCategory =
    | 'transient_network'
    | 'transient_rate_limit'
    | 'transient_server'
    | 'transient_stream_stall'
    | 'transient_incomplete_stream'
    | 'auth_permanent'
    | 'config_permanent'
    | 'validation_permanent'
    | 'content_blocked'
    | 'cancelled'
    | 'timeout'
    | 'unknown';

export interface AiErrorClassification {
    category: AiFailureCategory;
    retryable: boolean;
    httpStatus?: number;
    retryAfterMs?: number;
    userMessage: string;
}

export class AiStreamError extends Error {
    readonly httpStatus?: number;
    readonly retryAfterMs?: number;
    readonly partialText?: string;
    readonly failBeforeFirstToken?: boolean;
    readonly categoryHint?: AiFailureCategory;

    constructor(
        message: string,
        opts: {
            httpStatus?: number;
            retryAfterMs?: number;
            partialText?: string;
            failBeforeFirstToken?: boolean;
            categoryHint?: AiFailureCategory;
        } = {},
    ) {
        super(message);
        this.name = 'AiStreamError';
        this.httpStatus = opts.httpStatus;
        this.retryAfterMs = opts.retryAfterMs;
        this.partialText = opts.partialText;
        this.failBeforeFirstToken = opts.failBeforeFirstToken;
        this.categoryHint = opts.categoryHint;
    }
}

/** Parse a Retry-After header value (seconds or HTTP date) into ms, bounded to [250, 15000]. */
export function parseRetryAfterMs(headerVal: string | null | undefined, nowMs: number = Date.now()): number | undefined {
    if (!headerVal) return undefined;
    const trimmed = headerVal.trim();
    if (!trimmed) return undefined;
    const secs = Number(trimmed);
    if (Number.isFinite(secs) && secs >= 0) {
        return Math.max(250, Math.min(15_000, Math.round(secs * 1000)));
    }
    const dateMs = Date.parse(trimmed);
    if (Number.isFinite(dateMs)) {
        const delta = dateMs - nowMs;
        if (delta > 0) return Math.max(250, Math.min(15_000, delta));
    }
    return undefined;
}

/**
 * Classify an AI error into retryable vs permanent categories.
 * Permanent errors (missing/invalid API key, 401/403 auth, 400 validation,
 * content block, user cancel, queue timeout) MUST NOT auto-retry.
 */
export function classifyAiError(err: unknown): AiErrorClassification {
    const anyErr = err as any;
    const msg = String(anyErr?.message || err || '').trim();
    const lower = msg.toLowerCase();
    const statusMatch = msg.match(/\b(400|401|403|404|408|422|429|500|502|503|504)\b/);
    const httpStatus: number | undefined =
        typeof anyErr?.httpStatus === 'number'
            ? anyErr.httpStatus
            : statusMatch
                ? Number(statusMatch[1])
                : undefined;
    const retryAfterMs: number | undefined =
        typeof anyErr?.retryAfterMs === 'number' ? anyErr.retryAfterMs : undefined;

    if (
        lower.includes('request cancelled') ||
        lower.includes('stopped by user') ||
        anyErr?.name === 'UserCancelError'
    ) {
        return {
            category: 'cancelled',
            retryable: false,
            httpStatus,
            userMessage: 'Request stopped.',
        };
    }

    if (
        lower.includes('timed out after') ||
        (anyErr?.name === 'AbortError' && !anyErr?.categoryHint)
    ) {
        return {
            category: 'timeout',
            retryable: false,
            httpStatus,
            userMessage: 'The request took too long to complete. Please try again.',
        };
    }

    // Config & key errors (never retry)
    if (
        lower.includes('no ai provider key') ||
        lower.includes('no gemini api key') ||
        lower.includes('api key') ||
        lower.includes('api_key_invalid') ||
        lower.includes('permission denied') ||
        lower.includes('unauthenticated') ||
        lower.includes('no session') ||
        lower.includes('sign in') ||
        httpStatus === 401 ||
        httpStatus === 403
    ) {
        return {
            category: httpStatus === 401 || httpStatus === 403 || lower.includes('unauthenticated') || lower.includes('sign in')
                ? 'auth_permanent'
                : 'config_permanent',
            retryable: false,
            httpStatus,
            userMessage: msg || 'Authentication or AI configuration requires attention.',
        };
    }

    if (httpStatus === 400 || httpStatus === 404 || httpStatus === 422 || lower.includes('invalid argument')) {
        return {
            category: 'validation_permanent',
            retryable: false,
            httpStatus,
            userMessage: msg || 'The request could not be processed as formatted.',
        };
    }

    if (
        lower.includes('safety') ||
        lower.includes('recitation') ||
        lower.includes('prohibited_content') ||
        lower.includes('blockreason')
    ) {
        return {
            category: 'content_blocked',
            retryable: false,
            httpStatus,
            userMessage: 'The AI provider blocked this response. Try rephrasing your request.',
        };
    }

    if (anyErr?.categoryHint === 'transient_stream_stall' || lower.includes('stalled')) {
        return {
            category: 'transient_stream_stall',
            retryable: true,
            httpStatus,
            userMessage: 'Connection stalled mid-response — reconnecting…',
        };
    }

    if (
        anyErr?.categoryHint === 'transient_incomplete_stream' ||
        lower.includes('incomplete') ||
        lower.includes('unexpected end of stream') ||
        lower.includes('no stream body')
    ) {
        return {
            category: 'transient_incomplete_stream',
            retryable: true,
            httpStatus,
            userMessage: 'Connection interrupted mid-response — reconnecting…',
        };
    }

    if (httpStatus === 429 || lower.includes('rate limit') || lower.includes('too many requests') || lower.includes('resource_exhausted')) {
        return {
            category: 'transient_rate_limit',
            retryable: true,
            httpStatus: httpStatus ?? 429,
            retryAfterMs,
            userMessage: 'AI service is momentarily busy — retrying…',
        };
    }

    if (
        httpStatus === 408 ||
        httpStatus === 500 ||
        httpStatus === 502 ||
        httpStatus === 503 ||
        httpStatus === 504 ||
        lower.includes('overloaded') ||
        lower.includes('unavailable')
    ) {
        return {
            category: 'transient_server',
            retryable: true,
            httpStatus,
            retryAfterMs,
            userMessage: 'Temporary AI service interruption — reconnecting…',
        };
    }

    if (
        lower.includes('failed to fetch') ||
        lower.includes('network') ||
        lower.includes('connection') ||
        lower.includes('econnreset') ||
        lower.includes('socket') ||
        anyErr?.name === 'TypeError'
    ) {
        return {
            category: 'transient_network',
            retryable: true,
            httpStatus,
            userMessage: 'Connection interrupted — reconnecting…',
        };
    }

    return {
        category: 'unknown',
        retryable: false,
        httpStatus,
        userMessage: msg || 'I encountered an issue processing your request.',
    };
}

/**
 * Parse SSE event blocks from a streaming buffer.
 * Handles LF, CRLF, CR, split frames across chunks, multiple events per chunk,
 * and final-buffer flush when `flush === true`.
 */
export function parseSseBuffer(
    rawBuffer: string,
    flush: boolean = false,
): { events: string[]; remaining: string; sawDone: boolean } {
    const normalized = rawBuffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const parts = normalized.split('\n\n');
    const remaining = flush ? '' : (parts.pop() ?? '');
    const events: string[] = [];
    let sawDone = false;

    for (const part of parts) {
        const lines = part.split('\n');
        const dataLines: string[] = [];
        for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || line.startsWith(':')) continue;
            if (line.startsWith('data:')) {
                const payload = line.slice(5).trim();
                if (payload === '[DONE]') {
                    sawDone = true;
                } else if (payload) {
                    dataLines.push(payload);
                }
            }
        }
        if (dataLines.length > 0) {
            events.push(dataLines.join('\n'));
        }
    }

    return { events, remaining, sawDone };
}

export function computeBackoffMs(
    attemptIndex: number,
    retryAfterMs?: number,
    remainingBudgetMs?: number,
): number {
    const base = retryAfterMs ?? Math.min(4_000, 700 * Math.pow(2, attemptIndex));
    if (typeof remainingBudgetMs === 'number') {
        const safeMax = Math.max(0, remainingBudgetMs - 1_500);
        return Math.min(base, safeMax);
    }
    return base;
}

export async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
    if (ms <= 0) return;
    if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
    }
    await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

export interface RecoveryOptions {
    maxRecoveries?: number;
    deadlineAtMs?: number;
    signal?: AbortSignal;
    onRecovering?: (info: {
        attempt: number;
        maxRecoveries: number;
        classification: AiErrorClassification;
        waitMs: number;
    }) => void;
}

/**
 * Execute an AI operation with bounded automatic recovery for genuinely
 * transient failures, respecting the caller's AbortSignal and deadline.
 */
export async function executeWithTransientRecovery<T>(
    run: (attempt: number) => Promise<T>,
    opts: RecoveryOptions = {},
): Promise<{ result: T; attempts: number; recovered: boolean }> {
    const maxRecoveries = opts.maxRecoveries ?? 2;
    let attempt = 0;

    while (true) {
        if (opts.signal?.aborted) {
            throw new DOMException('Aborted', 'AbortError');
        }
        try {
            const result = await run(attempt);
            return { result, attempts: attempt + 1, recovered: attempt > 0 };
        } catch (err) {
            if (opts.signal?.aborted) throw err;
            const classification = classifyAiError(err);
            const remainingBudgetMs = opts.deadlineAtMs ? opts.deadlineAtMs - Date.now() : undefined;
            const canRetry =
                classification.retryable &&
                attempt < maxRecoveries &&
                (remainingBudgetMs === undefined || remainingBudgetMs > 3_000);

            if (!canRetry) {
                throw err;
            }

            const waitMs = computeBackoffMs(attempt, classification.retryAfterMs, remainingBudgetMs);
            attempt += 1;
            opts.onRecovering?.({
                attempt,
                maxRecoveries,
                classification,
                waitMs,
            });
            await sleepWithAbort(waitMs, opts.signal);
        }
    }
}

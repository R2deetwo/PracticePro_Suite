/**
 * syncPolicy — the pure, testable core of the offline-first sync engine.
 *
 * WHY THIS EXISTS
 * The offline mutation queue (useOfflineQueue) previously had exactly two
 * outcomes per queued item: replay succeeded (item removed) or the item sat
 * forever in localStorage until it replayed. Failed validation was DROPPED
 * with a toast — the change silently ceased to exist. There were no op
 * states, no backoff, no dead-letter review, no conflict handling, and the
 * queue lived in localStorage (~5MB, silent eviction), not a durable store.
 *
 * This module owns every DECISION the durable queue makes, as pure functions
 * so unit tests can pin the policy without a browser:
 *
 *   - QueueStatus — the per-operation lifecycle (B4 op states).
 *   - sanitizeQueueArgs — no bearer tokens / session credentials are ever
 *     persisted into queue arguments (replay injects the CURRENT bearer).
 *   - classifyReplayError — network (retry) vs permanent (dead-letter) vs
 *     unauthenticated (wait for sign-in, never dead-letter, never drop).
 *   - nextBackoffMs — exponential backoff with a ceiling; MAX_REPLAY_ATTEMPTS
 *     moves a still-failing item to the dead-letter review.
 *   - isConcurrentServerWrite — the conflict rule: a queued UPDATE is only
 *     safe to replay when nobody else has written the row after the local
 *     edit was made. A newer server updatedAt means a concurrent external
 *     change — the replay would silently overwrite it, so the item is parked
 *     for a human decision instead.
 *   - QUEUE_STATUS_LABEL — the honest user-facing wording per state.
 *
 * SECURITY NOTES
 *   - Args sanitization is defence-in-depth: the queue writers already omit
 *     sessionToken; the sanitizer strips it recursively in case a caller
 *     embeds it in nested data. No bearer token may ever rest on disk.
 *   - Cached Admin/Founder roles are demoted at boot (offlineBoot.ts); this
 *     module adds nothing role-related because it never evaluates roles.
 *   - isConcurrentServerWrite compares SERVER-OWNED updatedAt values only;
 *     it never trusts a locally forged role/permission field.
 */

// ─── Queue item lifecycle ──────────────────────────────────────────────────

/**
 * Per-operation state:
 *   pending    — saved locally, waiting to synchronize (default).
 *   syncing    — a replay attempt is in flight right now.
 *   failed     — replay failed; retry scheduled (network) or blocked on
 *                sign-in (requiresAuth). Never silently dropped.
 *   dead       — replay exhausted its attempts OR failed permanently;
 *                parked in the dead-letter review so the user can retry or
 *                discard it explicitly. A mutation must never disappear
 *                silently because it failed.
 *   conflict   — a concurrent server write was detected; both versions are
 *                preserved and the item waits for a human decision.
 *   done       — synchronized; kept briefly for dedup/mirror hygiene, then
 *                purged.
 */
export type QueueStatus = 'pending' | 'syncing' | 'failed' | 'dead' | 'conflict' | 'done';

/** Items in these states are replayable; the rest need time or a human. */
export function isReplayableStatus(status: QueueStatus | undefined): boolean {
    return status === undefined || status === 'pending' || status === 'failed';
}

/** States surfaced as "needs attention" in the status pill. */
export function needsAttentionStatus(status: QueueStatus | undefined): boolean {
    return status === 'dead' || status === 'conflict';
}

// ─── Backoff / dead-letter policy ──────────────────────────────────────────

export const MAX_REPLAY_ATTEMPTS = 8;
const BACKOFF_BASE_MS = 30_000;
const BACKOFF_CEILING_MS = 10 * 60_000;

/** Exponential backoff: 30s → 1m → 2m → 4m → 8m → 10m (ceiling). */
export function nextBackoffMs(attempts: number): number {
    const slot = Math.max(0, Math.min(attempts, 8));
    return Math.min(BACKOFF_BASE_MS * Math.pow(2, slot), BACKOFF_CEILING_MS);
}

/** When a retryable failure crosses this attempt count it dead-letters. */
export function shouldDeadLetter(attempts: number): boolean {
    return attempts >= MAX_REPLAY_ATTEMPTS;
}

// ─── Error classification ──────────────────────────────────────────────────

export type ReplayErrorClass = 'network' | 'unauthenticated' | 'permanent';

/**
 * Classify a replay failure.
 *   network        — transient; keep the item and back off.
 *   unauthenticated — the session expired while offline; park the item
 *                    (requiresAuth) until the user signs in again. NEVER
 *                    dead-letter and NEVER drop — the change still matters.
 *   permanent      — validation/logic rejection; it will never succeed, so
 *                    it dead-letters for explicit user review (old behaviour
 *                    silently dropped it, losing the user's work).
 */
export function classifyReplayError(e: unknown): ReplayErrorClass {
    // Only the message drives the classification — an error OBJECT without a
    // message (the old `String(e ?? '')` produced "[object object]") must
    // classify as retryable, matching the legacy isNetworkError default.
    const raw = (e as any)?.message;
    const msg = String(raw ?? '').toLowerCase();
    if (!msg) return 'network'; // unknown errors are retryable — safer default
    if (
        msg.includes('unauthenticated') ||
        msg.includes('auth token is expired') ||
        msg.includes('invalid session') ||
        msg.includes('not signed in') ||
        msg.includes('session expired')
    ) {
        return 'unauthenticated';
    }
    if (
        msg.includes('network') ||
        msg.includes('fetch') ||
        msg.includes('websocket') ||
        msg.includes('failed to fetch') ||
        msg.includes('connection') ||
        msg.includes('aborted') ||
        msg.includes('timeout') ||
        msg.includes('could not reach') ||
        msg.includes('server')
    ) {
        return 'network';
    }
    return 'permanent';
}

// ─── Credential hygiene ────────────────────────────────────────────────────

const CREDENTIAL_ARG_KEYS = new Set([
    'sessiontoken',
    'session_token',
    'token',
    'bearer',
    'bearertoken',
    'bearer_token',
    'authorization',
    'apikey',
    'api_key',
    'accesstoken',
    'access_token',
    'refreshtoken',
    'refresh_token',
    'idtoken',
    'id_token',
    'password',
]);

/**
 * Strip credential-shaped fields from queued args (recursively, arrays and
 * plain objects). This runs at QUEUE time so no stored queue item ever
 * carries a bearer/session credential at rest; replay always injects the
 * CURRENT bearer at send time.
 */
export function sanitizeQueueArgs<T>(args: T, depth: number = 0): T {
    if (args == null || typeof args !== 'object' || depth > 4) return args;
    if (Array.isArray(args)) {
        return args.map((v) => sanitizeQueueArgs(v, depth + 1)) as unknown as T;
    }
    if (args instanceof Date) return args;
    const out: any = {};
    for (const [k, v] of Object.entries(args as Record<string, unknown>)) {
        if (CREDENTIAL_ARG_KEYS.has(k.toLowerCase())) continue;
        out[k] = sanitizeQueueArgs(v, depth + 1);
    }
    return out;
}

// ─── Conflict detection (concurrent server writes) ─────────────────────────

/**
 * How long after our own replay a server updatedAt still counts as "our own
 * write" (covers Convex push latency between the mutation ack and the
 * reactive row arriving in appState).
 */
export const REPLAY_WINDOW_MS = 60_000;

/**
 * Normalize a timestamp to epoch ms. Server rows stamp `updatedAt` as an ISO
 * string (convex/myFunctions updateItem); some rows carry epoch numbers.
 * Returns undefined for missing/invalid values so "no reliable clock" can be
 * detected instead of producing NaN comparisons.
 */
export function toEpochMs(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
    if (typeof value === 'string' && value.length >= 10) {
        const parsed = Date.parse(value);
        if (Number.isFinite(parsed)) return parsed;
    }
    return undefined;
}

/**
 * The conflict rule for a queued UPDATE replaying against a live server row.
 *
 * A local edit made at `queuedAt` may only auto-replay when the server row
 * has NOT been written by anyone else since. `serverUpdatedAtMs` values are
 * server-owned (convex/myFunctions stamps `updatedAt` on every patch);
 * undefined means "no reliable clock" and the replay proceeds (same policy
 * as today — we do not fabricate conflicts we cannot detect, and we do not
 * silently overwrite a row we KNOW changed).
 *
 * `ownReplayAfterMs` — the timestamp of OUR OWN successful replay of the
 * same row (tracked by the replay loop). When the server write happened at
 * or after our own replay of that row, the "newer" server updatedAt is most
 * plausibly OUR replayed write (the queued edit predates the replay), so it
 * is NOT a conflict — this is what lets a user edit the same row twice
 * offline without the second edit self-conflicting on sync.
 */
export function isConcurrentServerWrite(
    serverUpdatedAtMs: number | undefined | null,
    queuedAt: number,
    ownReplayAfterMs?: number | null,
): boolean {
    if (!serverUpdatedAtMs || serverUpdatedAtMs <= 0) return false;
    if (serverUpdatedAtMs <= queuedAt) return false;
    if (typeof ownReplayAfterMs === 'number' && ownReplayAfterMs >= serverUpdatedAtMs - REPLAY_WINDOW_MS) {
        return false;
    }
    return true;
}

// ─── Honest user-facing wording ────────────────────────────────────────────

export const QUEUE_STATUS_LABEL: Record<QueueStatus, string> = {
    pending: 'Waiting to synchronize',
    syncing: 'Synchronizing…',
    failed: 'Synchronization failed — retrying',
    dead: 'Synchronization failed — needs attention',
    conflict: 'Conflict needs review',
    done: 'Synchronized',
};

/** Compact label for the status pill popover (a row per queued item). */
export function describeQueueStatus(status: QueueStatus | undefined): string {
    return QUEUE_STATUS_LABEL[status ?? 'pending'];
}

// ─── Offline-access policy ─────────────────────────────────────────────────

/**
 * How long a locally cached data snapshot may serve the user offline before
 * the app stops treating it as trustworthy without a fresh successful
 * sign-in. Deliberately generous (14 days) — Nigerian court users can be
 * dark for days, but an abandoned shared device must not serve a firm's
 * records forever. The cached USER record (identity) is separate: without
 * it the app cannot even show the offline notice.
 */
export const OFFLINE_ACCESS_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

export function isOfflineAccessExpired(cachedAt: number | undefined | null, now: number = Date.now()): boolean {
    if (!cachedAt || cachedAt <= 0) return true;
    return now - cachedAt > OFFLINE_ACCESS_MAX_AGE_MS;
}

// ─── Dependency-aware replay ordering (Offline-First Part D2) ──────────────

export type DependencyVerdict = 'go' | 'wait' | 'park';

/**
 * Pure: may an item whose `dependsOn` points at `dependencyStatus` replay now?
 *   go   — no dependency, unknown dependency (already purged after success),
 *          or the dependency is done.
 *   wait — the dependency is still replayable in this or a later pass; the
 *          dependent neither attempts nor burns an attempt.
 *   park — the dependency dead-lettered or conflicted: the dependent needs
 *          attention too (it can never succeed as queued).
 */
export function dependencyVerdict(dependsOn: string | undefined, dependencyStatus: string | undefined | null): DependencyVerdict {
    if (!dependsOn) return 'go';
    if (dependencyStatus === undefined || dependencyStatus === null) return 'go';
    if (dependencyStatus === 'done') return 'go';
    if (dependencyStatus === 'dead' || dependencyStatus === 'conflict') return 'park';
    return 'wait'; // pending / failed-retryable / syncing
}

export interface ReplayItemLike {
    id: string;
    timestamp?: number;
    dependsOn?: string;
    status?: string;
}

/**
 * Pure: replay order. FIFO by creation time so a parent record queued before
 * its dependents is attempted first; the caller applies `dependencyVerdict`
 * against the dependency's CURRENT status (including this pass's outcomes).
 */
export function orderReplayable<T extends ReplayItemLike>(items: T[]): T[] {
    const time = (item: ReplayItemLike) => (typeof item.timestamp === 'number' && Number.isFinite(item.timestamp) ? item.timestamp : Number.MAX_SAFE_INTEGER);
    return [...items].sort((a, b) => time(a) - time(b) || a.id.localeCompare(b.id));
}

/**
 * Pure (Part D2): the id of the still-pending `createItem` that will create
 * `recordId` in `table`, if any — so an update/delete queued for that record
 * waits for its own create instead of dead-lettering on a missing row. The
 * earliest matching create wins (a retried create carries the same args).
 */
export function findPendingCreateDependency(
    items: Array<{ id: string; mutationName: string; status?: string; timestamp?: number; args?: Record<string, unknown> }>,
    target: { table: string; recordId: string },
): string | undefined {
    const matches = items
        .filter((i) => i.mutationName === 'createItem' && i.status !== 'done')
        .filter((i) => (i.args as any)?.table === target.table && (i.args as any)?.data?.id === target.recordId)
        .sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
    return matches[0]?.id;
}

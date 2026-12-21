/**
 * offlineSyncPolicy — pins for the pure sync policy core
 * (src/services/offline/syncPolicy.ts).
 *
 * These are the DECISIONS the durable offline queue makes on real devices:
 * what gets retried, what dead-letters, what waits for sign-in, what is a
 * conflict, and what may never rest on disk. If any of these change, a
 * human decided to change the policy — not an accident.
 */

import {
    describe, it, expect,
} from 'vitest';
import {
    isReplayableStatus,
    needsAttentionStatus,
    nextBackoffMs,
    shouldDeadLetter,
    MAX_REPLAY_ATTEMPTS,
    classifyReplayError,
    sanitizeQueueArgs,
    isConcurrentServerWrite,
    toEpochMs,
    REPLAY_WINDOW_MS,
    describeQueueStatus,
    QUEUE_STATUS_LABEL,
    isOfflineAccessExpired,
    OFFLINE_ACCESS_MAX_AGE_MS,
} from '../../src/services/offline/syncPolicy';

describe('queue lifecycle states', () => {
    it('pending and failed (retry scheduled) items are replayable', () => {
        expect(isReplayableStatus(undefined)).toBe(true); // legacy items without a status
        expect(isReplayableStatus('pending')).toBe(true);
        expect(isReplayableStatus('failed')).toBe(true);
    });

    it('dead, conflict, done and in-flight items are NOT auto-replayed', () => {
        expect(isReplayableStatus('dead')).toBe(false);
        expect(isReplayableStatus('conflict')).toBe(false);
        expect(isReplayableStatus('done')).toBe(false);
        expect(isReplayableStatus('syncing')).toBe(false);
    });

    it('dead and conflict are the needs-attention states', () => {
        expect(needsAttentionStatus('dead')).toBe(true);
        expect(needsAttentionStatus('conflict')).toBe(true);
        expect(needsAttentionStatus('pending')).toBe(false);
        expect(needsAttentionStatus('failed')).toBe(false);
    });

    it('every state has an honest user-facing label', () => {
        for (const status of ['pending', 'syncing', 'failed', 'dead', 'conflict', 'done'] as const) {
            const label = describeQueueStatus(status);
            expect(label).toBe(QUEUE_STATUS_LABEL[status]);
            expect(label.length).toBeGreaterThan(3);
        }
        // "Synchronization failed" is never shown for a plain pending item.
        expect(describeQueueStatus('pending')).not.toContain('failed');
    });
});

describe('backoff + dead-letter policy', () => {
    it('backoff grows exponentially from 30s and caps at 10 minutes', () => {
        expect(nextBackoffMs(0)).toBe(30_000);
        expect(nextBackoffMs(1)).toBe(60_000);
        expect(nextBackoffMs(2)).toBe(120_000);
        expect(nextBackoffMs(3)).toBe(240_000);
        expect(nextBackoffMs(4)).toBe(480_000);
        expect(nextBackoffMs(5)).toBe(600_000); // 960s → capped at 10m
        expect(nextBackoffMs(20)).toBe(600_000);
    });

    it('an item dead-letters only after MAX_REPLAY_ATTEMPTS', () => {
        expect(shouldDeadLetter(MAX_REPLAY_ATTEMPTS - 1)).toBe(false);
        expect(shouldDeadLetter(MAX_REPLAY_ATTEMPTS)).toBe(true);
        expect(shouldDeadLetter(MAX_REPLAY_ATTEMPTS + 5)).toBe(true);
    });
});

describe('replay error classification', () => {
    it('network-ish failures are retryable', () => {
        expect(classifyReplayError(new Error('Failed to fetch'))).toBe('network');
        expect(classifyReplayError(new Error('NetworkError when attempting to fetch resource.'))).toBe('network');
        expect(classifyReplayError(new Error('WebSocket closed unexpectedly'))).toBe('network');
        expect(classifyReplayError(new Error('Could not reach the server'))).toBe('network');
        expect(classifyReplayError(new Error('Request timeout'))).toBe('network');
    });

    it('unknown/empty errors are treated as retryable (safer default)', () => {
        expect(classifyReplayError(new Error(''))).toBe('network');
        expect(classifyReplayError(undefined)).toBe('network');
        expect(classifyReplayError({})).toBe('network');
    });

    it('expired sessions are UNAUTHENTICATED — parked, never dropped, never dead-lettered', () => {
        expect(classifyReplayError(new Error('Unauthenticated'))).toBe('unauthenticated');
        expect(classifyReplayError(new Error('AUTH TOKEN IS EXPIRED'))).toBe('unauthenticated');
        expect(classifyReplayError(new Error('Invalid session token'))).toBe('unauthenticated');
        expect(classifyReplayError(new Error('Your session expired'))).toBe('unauthenticated');
    });

    it('validation/logic rejections are PERMANENT (they can never succeed)', () => {
        expect(classifyReplayError(new Error('Field amount is required'))).toBe('permanent');
        expect(classifyReplayError(new Error('Record not found'))).toBe('permanent');
        expect(classifyReplayError(new Error('Invalid argument'))).toBe('permanent');
    });

    it('auth-expired errors are NOT misread as transient network noise', () => {
        // "auth token is expired" used to fall through the old network
        // matcher and retry forever — it must classify as unauthenticated.
        const klass = classifyReplayError(new Error('auth token is expired'));
        expect(klass).not.toBe('network');
    });
});

describe('credential hygiene — sanitizeQueueArgs', () => {
    it('strips sessionToken at the top level', () => {
        const out = sanitizeQueueArgs({ table: 'matters', data: { title: 'X' }, sessionToken: 'bearer_secret' });
        expect(out).toEqual({ table: 'matters', data: { title: 'X' } });
        expect(JSON.stringify(out)).not.toContain('bearer_secret');
    });

    it('strips credential-shaped keys recursively (nested data, arrays)', () => {
        const out = sanitizeQueueArgs({
            table: 'matters',
            data: {
                title: 'X',
                meta: { token: 'leak1', authorization: 'Bearer leak2', keep: 'yes' },
                history: [{ bearerToken: 'leak3', note: 'n' }],
            },
            userEmail: 'lawyer@firm.ng',
        });
        const json = JSON.stringify(out);
        expect(json).not.toContain('leak1');
        expect(json).not.toContain('leak2');
        expect(json).not.toContain('leak3');
        expect(json).toContain('keep');
        expect(json).toContain('lawyer@firm.ng');
    });

    it('is case-insensitive and leaves ordinary fields untouched', () => {
        const out = sanitizeQueueArgs({ SessionToken: 'leak', session_token: 'leak2', amount: 1000 });
        expect(out).toEqual({ amount: 1000 });
    });

    it('never mutates the input object', () => {
        const input = { sessionToken: 'secret', data: { apiKey: 'nested' } };
        const snapshot = JSON.stringify(input);
        sanitizeQueueArgs(input);
        expect(JSON.stringify(input)).toBe(snapshot);
    });
});

describe('conflict detection — isConcurrentServerWrite', () => {
    it('a server row not written since the edit is NOT a conflict', () => {
        const queuedAt = Date.now();
        expect(isConcurrentServerWrite(queuedAt - 5000, queuedAt)).toBe(false);
        expect(isConcurrentServerWrite(undefined, queuedAt)).toBe(false);
        expect(isConcurrentServerWrite(null, queuedAt)).toBe(false);
        expect(isConcurrentServerWrite(0, queuedAt)).toBe(false);
    });

    it('a server write AFTER the local edit is a conflict', () => {
        const queuedAt = Date.now();
        expect(isConcurrentServerWrite(queuedAt + 10_000, queuedAt)).toBe(true);
    });

    it('a concurrent write between our own replays is NOT flagged (multi-edit offline)', () => {
        // User edits the same row twice offline: T1 < T2. The first edit
        // replays at W > T2; the server row's updatedAt (≈W) must not
        // conflict with the second edit.
        const t1 = Date.now() - 60_000;
        const t2 = Date.now() - 30_000;
        const ownReplay = Date.now() - 5_000;
        const serverWrite = ownReplay + 1_000; // our own write, pushed back
        expect(isConcurrentServerWrite(serverWrite, t2, ownReplay)).toBe(false);
        // Sanity: WITHOUT the own-replay window the same write WOULD conflict.
        expect(isConcurrentServerWrite(serverWrite, t2)).toBe(true);
    });

    it('the own-replay window has a bounded tolerance', () => {
        const queuedAt = Date.now() - 120_000;
        const ownReplay = Date.now();
        const longAfter = ownReplay + REPLAY_WINDOW_MS + 60_000;
        expect(isConcurrentServerWrite(longAfter, queuedAt, ownReplay)).toBe(true);
    });
});

describe('toEpochMs — server timestamps are ISO strings', () => {
    it('parses ISO strings (the server stamps updatedAt as ISO)', () => {
        expect(toEpochMs('2026-12-21T10:00:00.000Z')).toBe(Date.parse('2026-12-21T10:00:00.000Z'));
    });

    it('passes epoch numbers through', () => {
        expect(toEpochMs(1700000000000)).toBe(1700000000000);
    });

    it('returns undefined for missing/invalid values (never NaN)', () => {
        expect(toEpochMs(undefined)).toBeUndefined();
        expect(toEpochMs(null)).toBeUndefined();
        expect(toEpochMs('')).toBeUndefined();
        expect(toEpochMs('not a date')).toBeUndefined();
        expect(toEpochMs(-5)).toBeUndefined();
    });
});

describe('offline-access freshness policy', () => {
    it('a fresh snapshot is not expired', () => {
        expect(isOfflineAccessExpired(Date.now() - 1000)).toBe(false);
        expect(isOfflineAccessExpired(Date.now() - OFFLINE_ACCESS_MAX_AGE_MS + 60_000)).toBe(false);
    });

    it('a snapshot older than the policy age is expired', () => {
        expect(isOfflineAccessExpired(Date.now() - OFFLINE_ACCESS_MAX_AGE_MS - 60_000)).toBe(true);
    });

    it('missing/invalid cachedAt is treated as expired (no clock = no trust)', () => {
        expect(isOfflineAccessExpired(undefined)).toBe(true);
        expect(isOfflineAccessExpired(null)).toBe(true);
        expect(isOfflineAccessExpired(0)).toBe(true);
    });
});

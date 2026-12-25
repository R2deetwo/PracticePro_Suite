// @vitest-environment jsdom
/**
 * offlineQueueDurability — behavioural + source pins for the DURABLE
 * offline mutation queue upgrade (src/hooks/useOfflineQueue.ts).
 *
 * The owner brief (Part B4) is specific: a mutation must NEVER disappear
 * silently; failed operations must be recoverable; expired sessions must
 * park (not drop) changes; credentials must never rest in queue args.
 * These tests pin those behaviours.
 */

import {
    describe, it, expect, beforeEach, vi,
} from 'vitest';
import {
    getOfflineQueueLength,
    getQueueStats,
    getLastSyncedAt,
    markSyncedAt,
} from '../../src/hooks/useOfflineQueue';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(p, 'utf8');
const queueSrc = read('src/hooks/useOfflineQueue.ts');
const dataProviderSrc = read('src/contexts/DataProvider.tsx');
const authSrc = read('src/contexts/AuthContext.tsx');

beforeEach(() => {
    localStorage.clear();
});

describe('synchronous queue readers (the status pill contract)', () => {
    it('getOfflineQueueLength reads the legacy store before hydration', () => {
        localStorage.setItem('practicepro_offline_queue', JSON.stringify([
            { id: 'a', timestamp: 1, mutationName: 'createItem', args: {}, label: 'A' },
            { id: 'b', timestamp: 2, mutationName: 'createTask', args: {}, label: 'B' },
        ]));
        expect(getOfflineQueueLength()).toBe(2);
    });

    it('done items are not counted as pending', () => {
        localStorage.setItem('practicepro_offline_queue', JSON.stringify([
            { id: 'a', timestamp: 1, mutationName: 'createItem', args: {}, label: 'A', status: 'done', doneAt: Date.now() },
            { id: 'b', timestamp: 2, mutationName: 'createTask', args: {}, label: 'B', status: 'pending' },
        ]));
        expect(getOfflineQueueLength()).toBe(1);
    });

    it('getQueueStats classifies the operation states honestly', () => {
        localStorage.setItem('practicepro_offline_queue', JSON.stringify([
            { id: 'p1', timestamp: 1, mutationName: 'createItem', args: {}, label: 'A', status: 'pending' },
            { id: 'p2', timestamp: 2, mutationName: 'createItem', args: {}, label: 'B', status: 'pending' },
            { id: 'auth', timestamp: 3, mutationName: 'createTask', args: {}, label: 'C', status: 'failed', requiresAuth: true },
            { id: 'dead', timestamp: 4, mutationName: 'createTask', args: {}, label: 'D', status: 'dead', lastError: 'Invalid argument' },
            { id: 'conf', timestamp: 5, mutationName: 'updateItem', args: {}, label: 'E', status: 'conflict' },
            { id: 'done', timestamp: 6, mutationName: 'createItem', args: {}, label: 'F', status: 'done', doneAt: 1 },
        ]));
        const stats = getQueueStats();
        expect(stats.pending).toBe(2);
        expect(stats.requiresAuth).toBe(1);
        expect(stats.dead).toBe(1);
        expect(stats.conflicts).toBe(1);
    });

    it('empty/corrupt stores are inert, never fatal', () => {
        localStorage.setItem('practicepro_offline_queue', 'not json at all');
        expect(getOfflineQueueLength()).toBe(0);
        expect(getQueueStats()).toEqual({ pending: 0, requiresAuth: 0, dead: 0, conflicts: 0 });
        localStorage.setItem('practicepro_offline_queue', '"a string, not an array"');
        expect(getOfflineQueueLength()).toBe(0);
    });

    it('last-synced stamp round-trips and rejects garbage', () => {
        expect(getLastSyncedAt()).toBeNull();
        markSyncedAt(1700000000000);
        expect(getLastSyncedAt()).toBe(1700000000000);
        localStorage.setItem('practicepro_last_synced_at', 'garbage');
        expect(getLastSyncedAt()).toBeNull();
    });
});

describe('durable storage upgrade (source pins)', () => {
    it('the queue persists to IndexedDB, not only localStorage', () => {
        expect(queueSrc).toContain("from '../services/offline/localDatabase'");
        expect(queueSrc).toContain('putQueueItems');
        expect(queueSrc).toContain('hydrateQueue');
        expect(queueSrc).toContain('putConflict');
    });

    it('legacy localStorage items are ADOPTED, not abandoned (migration)', () => {
        expect(queueSrc).toMatch(/for \(const item of legacy\)/);
        expect(queueSrc).toMatch(/if \(!byId\.has\(item\.id\)\) byId\.set\(item\.id, item\)/);
    });

    it('a durable write failure can never wedge the queue (fallback to mirror)', () => {
        expect(queueSrc).toMatch(/catch \{ \/\* legacy mirror below still holds this session's view \*\/ \}/);
    });
});

describe('B4 — a mutation must never disappear silently', () => {
    it('permanent failures DEAD-LETTER instead of being dropped', () => {
        // The old code dropped validation failures with a toast — the user's
        // change ceased to exist. The new code parks them for review.
        expect(queueSrc).toMatch(/klass === 'permanent'[\s\S]*?status: 'dead'/);
        expect(queueSrc).not.toMatch(/droppedCount/); // the old silent-drop counter is gone
    });

    it('unknown mutation registry names dead-letter too (no silent vanishing)', () => {
        expect(queueSrc).toMatch(/Unknown mutation[\s\S]*?status: 'dead'/);
    });

    it('expired sessions PARK the change (requiresAuth) — never dropped, never dead-lettered', () => {
        expect(queueSrc).toMatch(/klass === 'unauthenticated'[\s\S]*?requiresAuth: true/);
        // Auth-blocked items are excluded from the DEAD-LETTER path:
        // unauthenticated classification never increments attempts.
        expect(queueSrc).toMatch(/if \(klass === 'network'\) \{[\s\S]*?const attempts = \(item\.attempts \?\? 0\) \+ 1/);
    });

    it('sign-in recovery replays auth-blocked items when a bearer appears', () => {
        expect(queueSrc).toMatch(/hadNone && bearerToken && isOnline/);
    });

    it('retries honour exponential backoff; Sync Now forces through', () => {
        expect(queueSrc).toMatch(/nextBackoffMs\(attempts\)/);
        expect(queueSrc).toMatch(/shouldDeadLetter\(attempts\)/);
        expect(queueSrc).toMatch(/!force && item\.nextAttemptAt && Date\.now\(\) < item\.nextAttemptAt/);
    });
});

describe('B5 — conflict policy (never overwrite a newer server record)', () => {
    it('queued updateItems are conflict-gated against the live server row', () => {
        expect(queueSrc).toMatch(/item\.mutationName === 'updateItem' && conflictResolver/);
        expect(queueSrc).toMatch(/isConcurrentServerWrite\(serverUpdatedAtMs, item\.timestamp, ownReplayAt\)/);
    });

    it('a detected conflict preserves BOTH versions + the queue linkage', () => {
        expect(queueSrc).toMatch(/localBefore: item\.localBefore/);
        expect(queueSrc).toMatch(/localEdit: \(\(item\.args as any\)\?\.data/);
        expect(queueSrc).toMatch(/serverAfter: \(serverRow \?\? null\)/);
        expect(queueSrc).toMatch(/queueItemId: item\.id/);
    });

    it('conflicted items are NOT auto-replayed', () => {
        // conflict status is excluded from replayable
        expect(queueSrc).toMatch(/isReplayableStatus\(i\.status\)/);
    });

    it('own replays of the same row are recorded so multi-edit offline never self-conflicts', () => {
        expect(queueSrc).toMatch(/noteOwnReplay\(t, rid\)/);
        expect(queueSrc).toMatch(/ownReplayWindows\.get\(`\$\{table\}:\$\{recordId\}`\)/);
    });

    it('DataProvider captures the conflict base + pre-edit row at queue time', () => {
        expect(dataProviderSrc).toMatch(/baseUpdatedAt: toEpochMs\(previousItem\?\.updatedAt\)/);
        expect(dataProviderSrc).toMatch(/localBefore: previousItem \?\? null/);
        expect(dataProviderSrc).toContain('registerConflictResolver');
    });
});

describe('credential hygiene — nothing sensitive rests in the queue', () => {
    it('queue args are sanitized at QUEUE time', () => {
        expect(queueSrc).toMatch(/args: sanitizeQueueArgs\(mutation\.args\)/);
        expect(queueSrc).toMatch(/sanitizeQueueArgs\(\{\s*table: mutation\.table/);
    });

    it('the bearer is injected at REPLAY time only (never persisted)', () => {
        expect(queueSrc).toMatch(/sessionToken: bearerToken \?\? undefined/);
        // The legacy queue input type still accepts sessionToken from old
        // callers, but it is dropped on the floor — never written to args.
        const legacyBranch = queueSrc.match(/Legacy shape — map to createItem[\s\S]*?\};/)?.[0] ?? '';
        expect(legacyBranch).not.toContain('sessionToken: mutation.sessionToken');
        expect(legacyBranch).toContain('sanitizeQueueArgs');
    });
});

describe('cross-tab + cross-instance safety', () => {
    it('replay takes a Web Locks cross-tab lock when available', () => {
        expect(queueSrc).toContain('practicepro_offline_queue_replay');
        expect(queueSrc).toMatch(/locks\?\.request/);
    });

    it('the in-tab single-flight lock is preserved (TASK 62)', () => {
        expect(queueSrc).toContain('globalReplayLock');
        expect(queueSrc).toMatch(/if \(globalReplayLock\) return;/);
    });
});

describe('sign-out cleanup (B3 — device handover)', () => {
    it('logout purges ALL durable local data', () => {
        expect(authSrc).toContain("from '../services/offline/localDatabase'");
        expect(authSrc).toMatch(/void purgeAllLocalData\(\)/);
    });

    it('voice pending recordings are deliberately NOT part of the app-data purge', () => {
        const dbSrc = read('src/services/offline/localDatabase.ts');
        expect(dbSrc).toContain('purgeAllLocalData');
        // The purge clears exactly the five app-data stores — the voice DB
        // (practicepro_voice, owned by the audioQueue capture pipeline) is
        // NEVER opened or cleared here (never-lose-a-recording guarantee).
        const purgeBody = dbSrc.match(/export async function purgeAllLocalData[\s\S]*?\n\}/)?.[0] ?? '';
        expect(purgeBody).toContain('SNAPSHOT_STORE');
        expect(purgeBody).toContain('QUEUE_STORE');
        expect(purgeBody).toContain('CONFLICT_STORE');
        expect(purgeBody).toContain('DOCUMENT_STORE');
        expect(purgeBody).toContain('META_STORE');
        expect(purgeBody).not.toContain('practicepro_voice');
    });
});

describe('offline snapshot durability (B2)', () => {
    it('DataProvider writes the durable snapshot BOTH offline and online', () => {
        expect(dataProviderSrc).toMatch(/writeAppStateCacheDurable/);
        // offline write-through:
        expect(dataProviderSrc).toMatch(/void writeAppStateCacheDurable\(appStateRef\.current, currentUser\.firmId\);\s*\}, 300\)/);
        // online cache (first-offline-experience):
        expect(dataProviderSrc).toMatch(/void writeAppStateCacheDurable\(appStateRef\.current, currentUser\.firmId\);\s*\}\s*\}\s*\}, \[firmMetadata/);
    });

    it('offline hydration prefers the fresher of durable/localStorage copies', () => {
        expect(dataProviderSrc).toMatch(/readCachedAppStateDurable\(firmIdForCache\)/);
        expect(dataProviderSrc).toMatch(/localCopy\.cachedAt > cachedDurable\.cachedAt/);
    });

    it('the boot module exposes the durable reader/writer', () => {
        const bootSrc = read('src/utils/offlineBoot.ts');
        expect(bootSrc).toContain('writeAppStateCacheDurable');
        expect(bootSrc).toContain('readCachedAppStateDurable');
        expect(bootSrc).toContain('isOfflineSnapshotStale');
    });
});

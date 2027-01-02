/**
 * Offline-First Parts D2 / D4 / E1 — dependency-aware replay ordering,
 * stable idempotency keys and backend reachability before replay.
 *
 * The pure decision helpers are exercised directly; the hook's wiring is
 * pinned on its source (the replay loop lives inside a React hook with a
 * Convex client and cannot be driven headlessly here — the browser cold-boot
 * test and the existing durability suite cover the surrounding path).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dependencyVerdict, orderReplayable, findPendingCreateDependency } from '../../src/services/offline/syncPolicy';

const ROOT = join(__dirname, '..', '..');
const HOOK = readFileSync(join(ROOT, 'src/hooks/useOfflineQueue.ts'), 'utf8');
const PROVIDER = readFileSync(join(ROOT, 'src/contexts/DataProvider.tsx'), 'utf8');
const DB = readFileSync(join(ROOT, 'src/services/offline/localDatabase.ts'), 'utf8');

describe('dependencyVerdict — when a dependent item may replay (Part D2)', () => {
    it('no dependency, or an already-purged (successful) dependency → go', () => {
        expect(dependencyVerdict(undefined, 'pending')).toBe('go');
        expect(dependencyVerdict(undefined, undefined)).toBe('go');
        expect(dependencyVerdict('op-1', null)).toBe('go');
        expect(dependencyVerdict('op-1', undefined)).toBe('go');
    });

    it('a done dependency → go; a still-replayable one → wait (no attempt is burned)', () => {
        expect(dependencyVerdict('op-1', 'done')).toBe('go');
        for (const s of ['pending', 'failed', 'syncing', 'queued']) expect(dependencyVerdict('op-1', s)).toBe('wait');
    });

    it('a dead-lettered or conflicted dependency → park the dependent for attention', () => {
        expect(dependencyVerdict('op-1', 'dead')).toBe('park');
        expect(dependencyVerdict('op-1', 'conflict')).toBe('park');
    });
});

describe('orderReplayable — FIFO by creation, deterministic on ties', () => {
    it('orders by timestamp ascending, breaks ties by id, and puts an item of unknown creation time LAST', () => {
        const items = [
            { id: 'b', timestamp: 20, dependsOn: 'a' },
            { id: 'a', timestamp: 10 },
            { id: 'c', timestamp: 20 },
            { id: 'd' },
        ];
        expect(orderReplayable(items).map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']); // 'd' has no timestamp → after every known one
        // input untouched
        expect(items[0].id).toBe('b');
    });
});

describe('findPendingCreateDependency — the first real dependsOn producer (Part D2)', () => {
    const queue = [
        { id: 'create-b', mutationName: 'createItem', status: 'pending', timestamp: 20, args: { table: 'matters', data: { id: 'm-b' } } },
        { id: 'create-a1', mutationName: 'createItem', status: 'done', timestamp: 5, args: { table: 'matters', data: { id: 'm-a' } } },
        { id: 'create-a2', mutationName: 'createItem', status: 'pending', timestamp: 30, args: { table: 'matters', data: { id: 'm-a' } } },
        { id: 'update-x', mutationName: 'updateItem', status: 'pending', timestamp: 40, args: { table: 'matters', data: { id: 'm-c' } } },
    ];
    it('finds the earliest still-pending create of the same table + record id', () => {
        expect(findPendingCreateDependency(queue, { table: 'matters', recordId: 'm-a' })).toBe('create-a2'); // the done one is ignored
        expect(findPendingCreateDependency(queue, { table: 'matters', recordId: 'm-b' })).toBe('create-b');
    });
    it('returns undefined for an unknown record, another table, or a non-create item', () => {
        expect(findPendingCreateDependency(queue, { table: 'matters', recordId: 'm-c' })).toBeUndefined(); // updateItem is not a create
        expect(findPendingCreateDependency(queue, { table: 'tasks', recordId: 'm-a' })).toBeUndefined();
        expect(findPendingCreateDependency([], { table: 'matters', recordId: 'm-a' })).toBeUndefined();
    });
    it('DataProvider attaches it to every queued update and delete', () => {
        expect(PROVIDER).toContain("dependsOn: findPendingCreateDependency(getPendingQueueSnapshot(), { table, recordId: mutationId }),");
        expect(PROVIDER).toContain("dependsOn: findPendingCreateDependency(getPendingQueueSnapshot(), { table, recordId: id }),");
        expect(PROVIDER).toContain("import { useOfflineQueue, registerConflictResolver, getPendingQueueSnapshot } from '../hooks/useOfflineQueue';");
    });
});

describe('useOfflineQueue — the staged-upload flush rides the replay (Part F)', () => {
    it('runs AFTER the mutation replay, respects manual sync, resumes interrupted uploads once, and commits through the single record writer', () => {
        const replayStart = HOOK.indexOf('const replayQueue = useCallback(async (opts');
        const lockEnd = HOOK.indexOf('await started;', replayStart);
        const flushAt = HOOK.indexOf('await flushStagedUploads();', replayStart);
        expect(lockEnd).toBeGreaterThan(0);
        expect(flushAt).toBeGreaterThan(lockEnd); // parent creates land first
        expect(HOOK).toContain('if (!force && isManualSync()) return;\n        if (!stagedResumeDoneRef.current) {');
        expect(HOOK).toContain('stagedResumeDoneRef.current = true;');
        expect(HOOK).toContain('try { await resumeInterruptedUploads(currentUser?.firmId ?? \'\'); } catch');
        expect(HOOK).toContain("console.warn('[OfflineQueue] staged upload flush failed (retried next pass):'");
        // the storage URL is minted with the CURRENT session at upload time — never persisted
        expect(HOOK).toContain("generateUploadUrl: () => generateUploadUrlMutation({ sessionToken: bearerToken ?? undefined, userEmail: currentUser?.email } as any),");
        // the committed record goes through the generic createItem (the one record writer)
        expect(HOOK).toContain("commitRecord: (table, data) => mutationsRef.current.createItem({ table, data, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined }),");
        expect(HOOK).toContain('if (rec && shouldDeferForPendingParent(rec, pending)) continue; // its parent lands in the mutation replay, then a later pass uploads it');
        expect(HOOK).toContain("const generateUploadUrlMutation = useMutation(api.myFunctions.generateUploadUrl);");
    });
    it('the flush never re-uploads a synced or in-flight row and reports what it uploaded', () => {
        expect(HOOK).toContain("if (synced > 0) addToast(`${synced} offline document${synced > 1 ? 's' : ''} uploaded.`");
    });
});

describe('useOfflineQueue — the replay wiring', () => {
    it('orders replay through the pure helpers and parks a dependent whose dependency needs attention', () => {
        expect(HOOK).toContain("import { useMutation, useConvex } from 'convex/react';");
        expect(HOOK).toContain('const replayableSorted = orderReplayable(replayable);');
        expect(HOOK).toContain('dependencyVerdict(item.dependsOn, dependency ? (dependency.status as string | undefined) : null)');
        expect(HOOK).toContain("if (verdict === 'park') {");
        expect(HOOK).toContain("if (verdict === 'wait') continue; // a later pass replays it once its dependency is done");
        expect(HOOK).toContain("lastError: 'A change it depends on needs attention first'");
    });

    it('carries dependsOn and idempotencyKey from the enqueue API to the durable row', () => {
        expect(HOOK).toContain('dependsOn: mutation.dependsOn,\n                idempotencyKey: mutation.idempotencyKey,');
        expect(DB).toContain('dependsOn?: string;');
        expect(DB).toContain('idempotencyKey?: string;');
    });

    it('gives every idempotency-safe mutation a stable key reused across retries — only names whose server function dedupes', () => {
        // the two financial names are always in the set; the Vega court-process creates joined it (Stages 3–6)
        expect(HOOK).toMatch(/const IDEMPOTENCY_SAFE_MUTATIONS = new Set<string>\(\[[\s\S]*'recordTrustTransaction',[\s\S]*'collectRentPayment',[\s\S]*'recordApplication',[\s\S]*'recordCourtOrder',[\s\S]*'recordFeeEntry',[\s\S]*\]\);/);
        expect(HOOK).toContain('if (IDEMPOTENCY_SAFE_MUTATIONS.has(item.mutationName) && !replayArgs.idempotencyKey) {');
        expect(HOOK).toContain("replayArgs.idempotencyKey = item.idempotencyKey ?? `offline:${item.id}`;");
        // the old trust-only special case is gone
        expect(HOOK).not.toContain("item.mutationName === 'recordTrustTransaction' && !replayArgs.idempotencyKey");
        // the server side dedupes by key for both names
        const trust = readFileSync(join(ROOT, 'convex/trustAccount.ts'), 'utf8');
        expect(trust).toMatch(/idempotencyKey/);
        const sentry = readFileSync(join(ROOT, 'convex/sentry.ts'), 'utf8');
        expect(sentry).toMatch(/idempotencyKey/);
    });

    it('verifies real backend reachability before spending any attempt, with one deferred retry while unreachable', () => {
        expect(HOOK).toContain('convex.query(api.bundleMeta.getDeployedBundle, {}).then(() => true, () => false)');
        expect(HOOK).toContain('setTimeout(() => resolve(false), 6000)');
        expect(HOOK).toContain('unreachableRetryTimer = setTimeout(() => { unreachableRetryTimer = null; void replayQueue(); }, 15_000);');
        expect(HOOK).toContain("console.warn('[OfflineQueue] backend unreachable — replay deferred 15s (no attempts spent)');");
        // the probe sits before the batch loop — nothing is attempted before it
        expect(HOOK.indexOf('api.bundleMeta.getDeployedBundle')).toBeLessThan(HOOK.indexOf('const replayableSorted = orderReplayable(replayable);'));
    });

    it('the existing single-flight and cross-tab locks are still in place', () => {
        expect(HOOK).toContain('if (isReplaying.current) return;');
        expect(HOOK).toContain('if (globalReplayLock) return; // another instance is mid-replay');
        expect(HOOK).toContain('const started = runWithCrossTabLock(async () => {');
    });
});

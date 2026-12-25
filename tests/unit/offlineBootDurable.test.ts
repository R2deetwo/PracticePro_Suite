// @vitest-environment jsdom
/**
 * offlineBootDurable — the durable (IndexedDB) snapshot path of offlineBoot.
 *
 * Owner brief Part B2: localStorage is NOT a sufficient persistence
 * foundation. These pins verify the upgrade contract: the durable copy is
 * written on every snapshot write, the boot path serves the FRESHER of the
 * two copies, a foreign firm's snapshot is never served, and the
 * offline-access staleness policy is explicit.
 */

import {
    describe, it, expect, beforeEach,
} from 'vitest';
import 'fake-indexeddb/auto';
import {
    writeAppStateCache,
    writeAppStateCacheDurable,
    readCachedAppState,
    readCachedAppStateDurable,
    isOfflineSnapshotStale,
    CACHED_APPSTATE_KEY,
} from '../../src/utils/offlineBoot';
import { purgeAllLocalData } from '../../src/services/offline/localDatabase';

beforeEach(async () => {
    localStorage.clear();
    await purgeAllLocalData();
});

describe('durable snapshot write', () => {
    it('writeAppStateCacheDurable round-trips through IndexedDB (no localStorage involvement)', async () => {
        // Deliberately NO localStorage mirror — only the durable write.
        await writeAppStateCacheDurable({ matters: [{ id: 'm1', title: 'Ade v. Okon' }] }, 'firm_1');
        const restored = await readCachedAppStateDurable('firm_1');
        expect(restored).not.toBeNull();
        expect(restored!.firmId).toBe('firm_1');
        expect((restored!.state as any).matters[0].title).toBe('Ade v. Okon');
        expect(readCachedAppState('firm_1')).toBeNull(); // proves it came from IDB
    });

    it('volatile collections are stripped from the durable copy too', async () => {
        await writeAppStateCacheDurable({
            chatMessages: [{ big: 'payload' }],
            firmActivity: [{ noise: true }],
            tasks: [{ id: 't1' }],
        }, 'firm_1');
        const restored = await readCachedAppStateDurable('firm_1');
        expect(restored!.state).not.toHaveProperty('chatMessages');
        expect(restored!.state).not.toHaveProperty('firmActivity');
        expect(restored!.state).toHaveProperty('tasks');
    });
});

describe('fresher-wins hydration policy', () => {
    it('serves the DURABLE copy when it is fresher than localStorage', async () => {
        // localStorage: stale snapshot (older).
        localStorage.setItem(CACHED_APPSTATE_KEY, JSON.stringify({
            firmId: 'firm_1', state: { v: 'local-old' }, cachedAt: Date.now() - 60_000,
        }));
        await writeAppStateCacheDurable({ v: 'idb-fresh' }, 'firm_1');
        const winner = await readCachedAppStateDurable('firm_1');
        expect((winner!.state as any).v).toBe('idb-fresh');
    });

    it('serves the localStorage copy when IT is fresher (IDB write in flight / failed)', async () => {
        await writeAppStateCacheDurable({ v: 'idb-old' }, 'firm_1');
        // Guarantee a strictly-fresher localStorage stamp (same-ms ties go to
        // the durable store by design).
        await new Promise((r) => setTimeout(r, 10));
        localStorage.setItem(CACHED_APPSTATE_KEY, JSON.stringify({
            firmId: 'firm_1', state: { v: 'local-fresh' }, cachedAt: Date.now(),
        }));
        const winner = await readCachedAppStateDurable('firm_1');
        expect((winner!.state as any).v).toBe('local-fresh');
    });

    it('a foreign firm snapshot is never served (firm isolation at boot)', async () => {
        await writeAppStateCacheDurable({ secret: 'A' }, 'firm_1');
        const wrongFirm = await readCachedAppStateDurable('firm_2');
        expect(wrongFirm).toBeNull();
    });

    it('falls back to localStorage when IDB holds nothing', async () => {
        writeAppStateCache({ v: 'local-only' }, 'firm_1');
        const winner = await readCachedAppStateDurable('firm_1');
        expect(winner).not.toBeNull();
        expect((winner!.state as any).v).toBe('local-only');
    });
});

describe('offline-access staleness policy', () => {
    it('fresh snapshots boot normally; very old ones are flagged', () => {
        expect(isOfflineSnapshotStale(Date.now())).toBe(false);
        expect(isOfflineSnapshotStale(Date.now() - 14 * 24 * 3600 * 1000 - 1000)).toBe(true);
        expect(isOfflineSnapshotStale(undefined)).toBe(true);
    });
});

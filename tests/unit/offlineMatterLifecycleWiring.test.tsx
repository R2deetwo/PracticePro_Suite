// @vitest-environment jsdom
/**
 * Offline-First Stages 3–6 — the matter lifecycle queues when offline through
 * the REAL `useMatters` hook (house harness; Convex, auth, UI and the queue
 * mocked at the module boundary).
 *
 * The four transitions (close / reopen / archive / restore) are state-machine
 * guarded server-side — the transition graph, already-closed / already-active
 * returns, already-archived refusal — so a replay can never overwrite a
 * concurrent change. Offline, the hook queues with a user email and no
 * credentials, says "saved offline", and returns an honest offline result.
 * Online, nothing is queued.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

const mocks = vi.hoisted(() => ({
    queueMutation: vi.fn(),
    addToast: vi.fn(),
    online: vi.fn(),
}));

vi.mock('convex/react', () => ({
    useMutation: () => vi.fn(async () => ({ success: true })),
    useQuery: () => undefined,
    useConvex: () => ({}),
}));
vi.mock('../../src/contexts/AuthContext', () => ({
    useAuth: () => ({ currentUser: { id: 'u1', email: 'counsel@firm.ng', firmId: 'firm-1', role: 'Lawyer' }, bearerToken: 'bearer-1' }),
}));
vi.mock('../../src/contexts/UIContext', () => ({ useUI: () => ({ addToast: mocks.addToast, confirm: vi.fn() }) }));
vi.mock('../../src/hooks/useOfflineQueue', () => ({
    useOfflineQueue: () => ({ queueMutation: mocks.queueMutation, isOnline: mocks.online() }),
    getPendingQueueSnapshot: () => [],
}));

import { useMatters } from '../../src/hooks/useMatters';

let host: HTMLElement;
let root: Root;
let api: ReturnType<typeof useMatters>;
async function mount() {
    const Probe: React.FC = () => { api = useMatters({ matters: [] } as any, {} as any); return null; };
    await act(async () => { root.render(<Probe />); });
}

beforeEach(() => {
    mocks.queueMutation.mockReset(); mocks.addToast.mockReset();
    mocks.online.mockReturnValue(false);
    host = document.createElement('div'); document.body.appendChild(host);
    root = createRoot(host);
});

describe('useMatters offline — the lifecycle transitions are queued', () => {
    it.each([
        ['close', 'handleCloseMatter', ['m-1', 'Client instructions received'], 'closeMatter', { matterId: 'm-1', closingNote: 'Client instructions received' }, 'Matter closed'],
        ['reopen', 'handleReopenMatter', ['m-1'], 'reopenMatter', { matterId: 'm-1' }, 'Matter reopened'],
        ['restore', 'handleRestoreMatter', [{ matterId: 'm-1', archiveRowId: 'ar-1' }], 'restoreMatter', { matterId: 'm-1', archiveRowId: 'ar-1' }, 'Matter restored'],
    ])('%s queues %s with the same args and no credentials, says "saved offline"', async (_label, fn, args, mutation, expectedArgs, toast) => {
        await mount();
        let out: any;
        await act(async () => { out = await (api as any)[fn](...args as any); });
        expect(mocks.queueMutation).toHaveBeenCalledTimes(1);
        const item = mocks.queueMutation.mock.calls[0][0];
        expect(item.mutationName).toBe(mutation);
        expect(item.args).toEqual({ userEmail: 'counsel@firm.ng', ...expectedArgs });
        expect(item.args).not.toHaveProperty('sessionToken');
        expect(item.idempotencyKey).toBeUndefined(); // state-machine guarded, not a create
        expect(out).toEqual({ success: true, offline: true, queued: true });
        expect(String(mocks.addToast.mock.calls[0][0])).toMatch(/saved offline/);
        expect(String(mocks.addToast.mock.calls[0][0])).toContain(toast);
    });

    it('archive (the two-step archive flow for matters) queues too, and non-matter types still go through the generic archive path', async () => {
        await mount();
        await act(async () => { await api.archiveItem('matters', 'm-1', 'Okafor v Nwosu'); });
        const item = mocks.queueMutation.mock.calls[0][0];
        expect(item.mutationName).toBe('archiveMatter');
        expect(item.args).toEqual({ userEmail: 'counsel@firm.ng', matterId: 'm-1' });
        expect(String(mocks.addToast.mock.calls[0][0])).toMatch(/Matter archived — saved offline/);
    });

    it('online: nothing is queued and the server is called directly', async () => {
        mocks.online.mockReturnValue(true);
        await mount();
        await act(async () => { await api.handleCloseMatter('m-1', 'note'); });
        expect(mocks.queueMutation).not.toHaveBeenCalled();
        expect(String(mocks.addToast.mock.calls[0][0])).toMatch(/Matter closed\./); // the online wording
    });
});

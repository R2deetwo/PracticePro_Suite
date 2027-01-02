// @vitest-environment jsdom
/**
 * Offline-First Stages 3–6 — the Vega court-process hooks queue when offline
 * with the exact guards the brief requires, driven through the REAL hooks
 * (house harness: react-dom/client + act; Convex, auth, UI and the queue
 * itself mocked at the module boundary).
 *
 *   • creates: the idempotency key is generated ONCE before queueing and rides
 *     both the args and the queue row (reused across every retry); a caller's
 *     key is reused verbatim;
 *   • a record whose matter is still a pending create in the outbox depends on
 *     it (findPendingCreateDependency) — never attempted first;
 *   • the status updates queue WITHOUT a key (not creates) — the server's
 *     fromStatus stale-state guard applies at replay;
 *   • the court-order deadline is composed by the SAME verbatim engine the
 *     online path uses; naira → kobo for fees; the toast never claims the
 *     record exists ("saved offline"), never "recorded".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

const mocks = vi.hoisted(() => ({
    queueMutation: vi.fn(),
    addToast: vi.fn(),
    online: vi.fn(),
    pending: { value: [] as any[] },
    recordApplication: vi.fn(),
}));

vi.mock('convex/react', () => ({
    useMutation: () => vi.fn(),
    useQuery: () => undefined,
    useConvex: () => ({}),
}));
vi.mock('../../src/contexts/AuthContext', () => ({
    useAuth: () => ({ currentUser: { id: 'u1', email: 'counsel@firm.ng', firmId: 'firm-1', role: 'Lawyer' }, bearerToken: 'bearer-1' }),
}));
vi.mock('../../src/contexts/UIContext', () => ({ useUI: () => ({ addToast: mocks.addToast }) }));
vi.mock('../../src/hooks/useOfflineQueue', () => ({
    useOfflineQueue: () => ({ queueMutation: mocks.queueMutation, isOnline: mocks.online() }),
    getPendingQueueSnapshot: () => mocks.pending.value,
}));

import { useRecordApplication, useUpdateApplicationStatus } from '../../src/hooks/useApplications';
import { useRecordCourtOrder, useUpdateCourtOrderStatus } from '../../src/hooks/useCourtOrders';
import { useRecordFeeEntry, useMarkFeeEntryPaid } from '../../src/hooks/useFees';

let host: HTMLElement;
let root: Root;
let last: any;
/** Render a component that captures the hook's callback, then invoke it. */
async function drive<T>(useHook: () => (args: any) => Promise<T>, args: any): Promise<{ result: T | Error }> {
    last = undefined;
    const Probe: React.FC = () => { last = useHook(); return null; };
    await act(async () => { root.render(<Probe />); });
    let result: T | Error;
    try { result = await (last as (a: any) => Promise<T>)(args); } catch (e) { result = e as Error; }
    return { result };
}

beforeEach(() => {
    mocks.queueMutation.mockReset(); mocks.addToast.mockReset();
    mocks.online.mockReturnValue(false);
    mocks.pending.value = [];
    host = document.createElement('div'); document.body.appendChild(host);
    root = createRoot(host);
});

describe('useRecordApplication — offline', () => {
    const ARGS = { matterId: 'm-1', description: 'Motion on notice seeking an extension of time', filedOn: '2027-01-02', applicationType: 'Motion on Notice' };

    it('queues with ONE idempotency key reused across args and row, depends on the matter\'s pending create, and says "saved offline"', async () => {
        mocks.pending.value = [{ id: 'create-m-1', mutationName: 'createItem', status: 'pending', timestamp: 1, args: { table: 'matters', data: { id: 'm-1' } } }];
        const { result } = await drive(useRecordApplication, ARGS);
        expect(mocks.queueMutation).toHaveBeenCalledTimes(1);
        const item = mocks.queueMutation.mock.calls[0][0];
        expect(item.mutationName).toBe('recordApplication');
        expect(item.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
        expect(item.args.idempotencyKey).toBe(item.idempotencyKey); // ONE key, everywhere
        expect(item.dependsOn).toBe('create-m-1');
        expect(item.args).not.toHaveProperty('sessionToken'); // credentials never ride the queue
        expect(item.args.firmId).toBe('firm-1');
        expect(result).toMatchObject({ success: true, offline: true, queued: true, idempotencyKey: item.idempotencyKey });
        expect(mocks.addToast).toHaveBeenCalledTimes(1);
        expect(String(mocks.addToast.mock.calls[0][0])).toMatch(/saved offline/i);
        // honest tense: it WILL be recorded on reconnect — never a present-tense claim that it already was
        expect(String(mocks.addToast.mock.calls[0][0])).not.toMatch(/has been recorded|recorded\.$/i);
    });

    it('reuses a caller-provided key verbatim and depends on nothing when the matter is not pending', async () => {
        const { result } = await drive(useRecordApplication, { ...ARGS, idempotencyKey: 'counsel-key-7' });
        const item = mocks.queueMutation.mock.calls[0][0];
        expect(item.idempotencyKey).toBe('counsel-key-7');
        expect(item.args.idempotencyKey).toBe('counsel-key-7');
        expect(item.dependsOn).toBeUndefined();
        expect((result as any).idempotencyKey).toBe('counsel-key-7');
    });

    it('the status transition queues without a key and names the stale-state guard it relies on', async () => {
        await drive(useUpdateApplicationStatus, { matterId: 'm-1', applicationId: 'app-1', fromStatus: 'pending', toStatus: 'decided', reason: 'Ruling delivered', decidedOn: '2027-01-02', outcome: 'Granted' });
        const item = mocks.queueMutation.mock.calls[0][0];
        expect(item.mutationName).toBe('updateApplicationStatus');
        expect(item.idempotencyKey).toBeUndefined();
        expect(item.args).toMatchObject({ applicationId: 'app-1', fromStatus: 'pending', toStatus: 'decided', reason: 'Ruling delivered', decidedOn: '2027-01-02', outcome: 'Granted' });
        expect(String(mocks.addToast.mock.calls[0][0])).toMatch(/saved offline/i);
    });
});

describe('useRecordCourtOrder — offline', () => {
    it('composes the deadline with the SAME verbatim engine the online path uses and queues the identical shape', async () => {
        await drive(useRecordCourtOrder, { matterId: 'm-1', orderType: 'Order for extension', description: 'Time to file the defence extended', madeOn: '2027-01-02', windowDays: 7, counting: 'days' } as any);
        const item = mocks.queueMutation.mock.calls[0][0];
        expect(item.mutationName).toBe('recordCourtOrder');
        expect(item.args.deadlineSource).toBe('verbatim');
        expect(item.args.windowDays).toBe(7);
        expect(item.args.counting).toBe('days');
        expect(item.args.complianceDeadline).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(item.idempotencyKey).toBe(item.args.idempotencyKey);
    });

    it('a manual deadline is counsel\'s own — composed verbatim, never recomputed', async () => {
        await drive(useRecordCourtOrder, { matterId: 'm-1', orderType: 'Order', description: 'x', madeOn: '2027-01-02', manualDeadline: '2027-01-20' } as any);
        const item = mocks.queueMutation.mock.calls[0][0];
        expect(item.args.deadlineSource).toBe('manual');
        expect(item.args.complianceDeadline).toBe('2027-01-20');
        expect(item.args.windowDays).toBeNull();
    });

    it('the order status transition queues without a key', async () => {
        await drive(useUpdateCourtOrderStatus, { matterId: 'm-1', orderId: 'ord-1', fromStatus: 'pending', toStatus: 'complied', reason: 'Complied with', compliedOn: '2027-01-02' });
        expect(mocks.queueMutation.mock.calls[0][0]).toMatchObject({ mutationName: 'updateOrderStatus', args: { orderId: 'ord-1', fromStatus: 'pending', toStatus: 'complied' } });
        expect(mocks.queueMutation.mock.calls[0][0].idempotencyKey).toBeUndefined();
    });
});

describe('useRecordFeeEntry / useMarkFeeEntryPaid — offline', () => {
    it('a fee is queued in KOBO (integer, never naira) with a stable key; nothing else', async () => {
        await drive(useRecordFeeEntry, { matterId: 'm-1', label: 'Filing fee', amountNaira: 18500, incurredOn: '2027-01-02', feeKind: 'court_filing' } as any);
        const item = mocks.queueMutation.mock.calls[0][0];
        expect(item.mutationName).toBe('recordFeeEntry');
        expect(item.args.amountKobo).toBe(1_850_000);
        expect(Number.isInteger(item.args.amountKobo)).toBe(true);
        expect(item.args).not.toHaveProperty('amountNaira');
        expect(item.idempotencyKey).toBe(item.args.idempotencyKey);
    });

    it('mark-as-paid queues without a key (the server refuses an already-paid entry at replay)', async () => {
        await drive(useMarkFeeEntryPaid, { entryId: 'fee-1', paidOn: '2027-01-02' });
        expect(mocks.queueMutation.mock.calls[0][0]).toMatchObject({ mutationName: 'markFeeEntryPaid', args: { entryId: 'fee-1', paidOn: '2027-01-02' } });
        expect(mocks.queueMutation.mock.calls[0][0].idempotencyKey).toBeUndefined();
        expect(String(mocks.addToast.mock.calls[0][0])).toMatch(/saved offline/i);
    });
});

describe('the same hooks online call the server directly (the offline branch never leaks online)', () => {
    it('isOnline → nothing is queued', async () => {
        mocks.online.mockReturnValue(true);
        // The mocked useMutation returns a fresh vi.fn each render; drive() returns its result.
        await drive(useRecordApplication, { matterId: 'm-1', description: 'x', filedOn: '2027-01-02' });
        expect(mocks.queueMutation).not.toHaveBeenCalled();
        expect(mocks.addToast).not.toHaveBeenCalled();
    });
});

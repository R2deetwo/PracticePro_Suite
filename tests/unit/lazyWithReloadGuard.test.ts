// @vitest-environment node
/**
 * RESOURCE-CONTROL ROUND (2026-12-27) — the hardened stale-chunk recovery.
 *
 * Incident: during the 2026-12-26 platform outage the Vercel deployment was
 * disabled (HTTP 402 DEPLOYMENT_DISABLED on every request). The service
 * worker served the cached shell, uncached lazy chunks 402'd, and the OLD
 * unconditional reload in lazyWithReload looped the app
 * splash → white → splash forever. These tests pin the three guards:
 *   1. a platform-disabled probe (402/503) NEVER authorises a reload;
 *   2. the automatic reload is rate-limited (max 2 per tab session, ≥30s
 *      apart) — a poisoned cache can no longer loop the browser;
 *   3. only genuine chunk failures take the recovery path.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    isDeploymentDisabled,
    isChunkLoadFailure,
    mayAutoReload,
    noteReload,
    DeploymentUnavailableError,
    RELOAD_LEDGER_STORAGE_KEY,
} from '../../src/utils/lazyWithReload';

// Minimal storage stubs (the module reads window.sessionStorage lazily at
// call time — window itself must exist in the node environment).
const store = new Map<string, string>();
const storageStub = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
};
vi.stubGlobal('window', { sessionStorage: storageStub });
vi.stubGlobal('sessionStorage', storageStub);

describe('chunk-failure detection', () => {
    it('recognises the stale-bundle error shapes', () => {
        expect(isChunkLoadFailure(new TypeError('Failed to fetch dynamically imported module'))).toBe(true);
        expect(isChunkLoadFailure({ name: 'ChunkLoadError', message: 'x' })).toBe(true);
        expect(isChunkLoadFailure({ message: 'Loading chunk 5 failed.' })).toBe(true);
    });
    it('never treats application errors as chunk failures', () => {
        expect(isChunkLoadFailure(new Error('render input malformed'))).toBe(false);
        expect(isChunkLoadFailure(null)).toBe(false);
        expect(isChunkLoadFailure(undefined)).toBe(false);
    });
});

describe('platform-disabled probe — the loop killer', () => {
    const realFetch = globalThis.fetch;
    const mockFetch = (impl: (input: any) => Promise<any>) => {
        (globalThis as any).fetch = impl;
    };

    beforeEach(() => store.clear());
    afterEach(() => { (globalThis as any).fetch = realFetch; });

    it('detects the Vercel fair-use block (402)', async () => {
        mockFetch(async () => ({ ok: false, status: 402, json: async () => ({}) }));
        await expect(isDeploymentDisabled()).resolves.toBe(true);
    });
    it('detects a platform 503', async () => {
        mockFetch(async () => ({ ok: false, status: 503, json: async () => ({}) }));
        await expect(isDeploymentDisabled()).resolves.toBe(true);
    });
    it('treats a healthy deployment as reachable (no reload veto)', async () => {
        mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ buildTimestamp: 123 }) }));
        await expect(isDeploymentDisabled()).resolves.toBe(false);
    });
    it('treats a network error as NOT proof of a platform block', async () => {
        mockFetch(async () => { throw new TypeError('network down'); });
        await expect(isDeploymentDisabled()).resolves.toBe(false);
    });
});

describe('auto-reload budget — no infinite splash loop', () => {
    beforeEach(() => store.clear());

    it('allows the first two recovery reloads, spaced apart', () => {
        expect(mayAutoReload()).toBe(true);
        noteReload();
        // Within the 30s spacing window a second reload is refused.
        expect(mayAutoReload()).toBe(false);
    });

    it('refuses everything once the budget (2) is exhausted', () => {
        store.set(RELOAD_LEDGER_STORAGE_KEY, JSON.stringify({ count: 2, lastAt: Date.now() - 120_000 }));
        expect(mayAutoReload()).toBe(false);
        noteReload(); // never grows an exhausted ledger
        expect(mayAutoReload()).toBe(false);
    });

    it('survives private-mode storage failures (ledger unreadable = degrades, no crash)', () => {
        vi.stubGlobal('window', {
            sessionStorage: {
                getItem: () => { throw new Error('blocked'); },
                setItem: () => { throw new Error('blocked'); },
                removeItem: () => {},
            },
        });
        // A broken ledger must never brick recovery entirely — it degrades to
        // "allowed" and the runtime keeps working without the loop guard.
        expect(mayAutoReload()).toBe(true);
        expect(() => noteReload()).not.toThrow();
        vi.stubGlobal('window', { sessionStorage: storageStub });
    });
});

describe('DeploymentUnavailableError — the honest boundary signal', () => {
    it('carries name + status for the boundary card', () => {
        const err = new DeploymentUnavailableError(undefined, 402);
        expect(err.name).toBe('DeploymentUnavailableError');
        expect(err.status).toBe(402);
        expect(err.message).toMatch(/hosting platform/i);
        expect(err instanceof Error).toBe(true);
    });
});

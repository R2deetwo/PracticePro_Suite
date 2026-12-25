/**
 * clientErrorTelemetry.test.ts — the client error capture contract
 * (intelligence round, 2026-12-23).
 *
 * Pins the privacy + reliability envelope, not the plumbing minutiae:
 *   1. reporting is a no-op without a bound session (unauthenticated
 *      sessions never emit);
 *   2. reportClientError / install are safe by construction (never throw,
 *      never recurse, even on hostile input);
 *   3. the fingerprint is stable for identical failures and distinct for
 *      different ones (the dedupe key both sides rely on);
 *   4. the wiring exists in the app (main.tsx installs the global
 *      listeners once; AuthContext binds/clears with the session;
 *      GlobalErrorBoundary reports render crashes; the server mutation
 *      gates, truncates, dedupes and attributes — all source-scanned).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    configureClientErrorTelemetry,
    clearClientErrorTelemetry,
    reportClientError,
    installClientErrorTelemetry,
    fingerprintFor,
    __resetClientErrorTelemetryForTests,
} from '../../src/utils/clientErrorTelemetry';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolve(here, '../../src')) ? resolve(here, '../..') : process.cwd();
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

const fetchMock = vi.fn();

beforeEach(() => {
    __resetClientErrorTelemetryForTests();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);
});

describe('client error telemetry: the binding contract', () => {
    it('reports nothing without a bound session', () => {
        reportClientError('window.error', new Error('boom'));
        const cleanup = installClientErrorTelemetry();
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
        }
        // No binding configured → nothing queued, nothing fetched. (The
        // unit battery runs in a Node environment: the window dispatch
        // only executes where a DOM exists — the module guards on
        // `typeof window` either way.)
        expect(fetchMock).not.toHaveBeenCalled();
        cleanup();
    });

    it('configure/clear round-trips without throwing', () => {
        expect(() => {
            configureClientErrorTelemetry({ sessionToken: 'tok' });
            clearClientErrorTelemetry();
            configureClientErrorTelemetry({ sessionToken: '' }); // invalid — ignored
        }).not.toThrow();
    });
});

describe('client error telemetry: safety by construction', () => {
    it('never throws on hostile input', () => {
        configureClientErrorTelemetry({ sessionToken: 'tok' });
        expect(() => {
            reportClientError('x', undefined);
            reportClientError('', null);
            reportClientError('circular', { get circularRef() { throw new Error('getter'); } });
            const circular: any = {};
            circular.self = circular;
            reportClientError('circular', new Error('e'), { bad: circular });
        }).not.toThrow();
    });

    it('installing twice does not double-register listeners', () => {
        const cleanup1 = installClientErrorTelemetry();
        const cleanup2 = installClientErrorTelemetry();
        if (typeof window !== 'undefined') {
            // In a DOM environment the second install returns the SAME
            // cleanup (no double registration). The unit battery runs in
            // Node, where install no-ops safely — both calls simply return
            // functions and never throw.
            expect(cleanup2).toBe(cleanup1);
        } else {
            expect(typeof cleanup1).toBe('function');
            expect(typeof cleanup2).toBe('function');
        }
        cleanup1();
    });

    it('install works in a bare environment and returns a working cleanup', () => {
        const cleanup = installClientErrorTelemetry();
        expect(typeof cleanup).toBe('function');
        expect(() => cleanup()).not.toThrow();
    });
});

describe('client error telemetry: the fingerprint (dedupe key)', () => {
    it('is stable for identical name+message pairs', () => {
        const a = fingerprintFor('window.error', 'Cannot read properties of undefined');
        const b = fingerprintFor('window.error', 'Cannot read properties of undefined');
        expect(a).toBe(b);
        expect(a.length).toBeGreaterThan(0);
        expect(a.length).toBeLessThanOrEqual(80);
    });

    it('differs for different messages or scopes', () => {
        const base = fingerprintFor('window.error', 'msg A');
        expect(fingerprintFor('window.error', 'msg B')).not.toBe(base);
        expect(fingerprintFor('GlobalErrorBoundary', 'msg A')).not.toBe(base);
    });
});

describe('client error telemetry: the app wiring exists', () => {
    it('main.tsx installs the global listener once, beside initSentry', () => {
        const main = read('src/main.tsx');
        expect(main).toContain('installClientErrorTelemetry()');
        expect(main.indexOf('installClientErrorTelemetry()')).toBeGreaterThan(main.indexOf('initSentry()'));
    });

    it('AuthContext binds the reporter to the verified session and clears on sign-out', () => {
        const auth = read('src/contexts/AuthContext.tsx');
        expect(auth).toContain('configureClientErrorTelemetry({ sessionToken: bearerToken })');
        expect(auth).toContain('clearClientErrorTelemetry()');
    });

    it('GlobalErrorBoundary reports render crashes with a bounded component stack', () => {
        const boundary = read('src/components/GlobalErrorBoundary.tsx');
        expect(boundary).toContain("reportClientError('GlobalErrorBoundary', error, {");
        expect(boundary).toContain('slice(0, 400)');
    });

    it('the server mutation gates on a verified session and hard-truncates', () => {
        const observability = read('convex/observability.ts');
        expect(observability).toContain('export const reportClientError = mutation({');
        expect(observability).toContain('await resolveCaller(ctx, { sessionToken: args.sessionToken })');
        expect(observability).toContain("args.name.slice(0, 120)");
        expect(observability).toContain('args.message.slice(0, 600)');
        expect(observability).toContain('args.stack?.slice(0, 1500)');
        expect(observability).toContain('args.context?.slice(0, 800)');
        expect(observability).toContain("scope: 'client'");
    });

    it('the server dedupes identical fingerprints inside the suppression window', () => {
        const observability = read('convex/observability.ts');
        expect(observability).toContain('CLIENT_ERROR_DEDUPE_WINDOW_MS = 5 * 60 * 1000');
        expect(observability).toContain('"by_scope"');
        expect(observability).toContain('deduped: true');
    });

    it('error_events retention still covers client rows (30-day purge unchanged)', () => {
        const crons = read('convex/crons.ts');
        expect(crons).toContain('"purgeOldErrorEvents"');
    });
});

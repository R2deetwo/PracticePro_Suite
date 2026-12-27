//
// lazyWithReload — shared lazy-component factory with stale-chunk recovery.
//
// STALE CHUNK RECOVERY: when a new deploy ships, old bundles reference
// chunk files (e.g. WordProcessor-BuK_wFdm.js) that no longer exist on
// the server. The lazy import fails with "Failed to fetch dynamically
// imported module". We catch this and force a page reload so the
// browser picks up the new bundle with the correct chunk hashes.
//
// INCIDENT HARDENING (2026-12-27, the splash→white→splash loop): when the
// hosting platform itself is disabled (Vercel team blocked for fair-use —
// every request returns HTTP 402 DEPLOYMENT_DISABLED) a reload can never
// fix the chunk: the service worker keeps serving the cached shell, the
// uncached chunk 402s again, and the old unconditional reload() turned one
// stale bundle into an INFINITE reload loop. Two guards now apply:
//   1. PLATFORM PROBE — before reloading we probe /version.json with
//      cache:'no-store'. A 402/503 means the deployment is disabled at the
//      platform: we NEVER reload and instead reject with a
//      DeploymentUnavailableError, which the GlobalErrorBoundary renders as
//      an honest "hosting unavailable" card (with the mirror link) instead
//      of looping the splash.
//   2. RATE LIMIT — even when the platform looks healthy, the auto-reload
//      is capped at MAX_AUTO_RELOADS per tab session with a minimum spacing,
//      so a poisoned cache cannot loop the browser. Once exhausted the error
//      propagates to the boundary (click-driven retry only, like bootGuard).
//
// Extracted from App.tsx in V7 so ModalManager, Sidebar and other eager
// shells can lazy-load their heavy children through the same recovery
// path (V7 A: ModalManager's ~50 static form imports were dragging the
// entire forms + AI-service stack into the entry chunk).
//
import React from 'react';

/** Thrown when the deployment is disabled at the platform level (402/503) —
 *  the boundary shows a recovery card; reloading cannot fix this. */
export class DeploymentUnavailableError extends Error {
    status?: number;
    constructor(message = 'The hosting platform has disabled this deployment.', status?: number) {
        super(message);
        this.name = 'DeploymentUnavailableError';
        this.status = status;
    }
}

const MAX_AUTO_RELOADS_PER_SESSION = 2;
const MIN_RELOAD_SPACING_MS = 30_000;
const RELOAD_LEDGER_KEY = 'practicepro_stale_chunk_reload_ledger';

function reloadLedger(): { count: number; lastAt: number } {
    try {
        const raw = window.sessionStorage.getItem(RELOAD_LEDGER_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed.count === 'number' && typeof parsed.lastAt === 'number') return parsed;
        }
    } catch { /* private mode etc. */ }
    return { count: 0, lastAt: 0 };
}

function noteReload(): void {
    const ledger = reloadLedger();
    if (ledger.count >= MAX_AUTO_RELOADS_PER_SESSION) return; // never grow past the cap
    try {
        window.sessionStorage.setItem(
            RELOAD_LEDGER_KEY,
            JSON.stringify({ count: ledger.count + 1, lastAt: Date.now() }),
        );
    } catch { /* best effort */ }
}

function mayAutoReload(): boolean {
    const ledger = reloadLedger();
    if (ledger.count >= MAX_AUTO_RELOADS_PER_SESSION) return false;
    if (ledger.lastAt && Date.now() - ledger.lastAt < MIN_RELOAD_SPACING_MS) return false;
    return true;
}

/** Probe the deployment's health endpoint. 402/503 = platform-disabled. */
async function isDeploymentDisabled(): Promise<boolean> {
    try {
        const res = await fetch('/version.json', { cache: 'no-store' });
        if (res.status === 402 || res.status === 503) return true;
        if (res.ok) {
            const data = await res.json().catch(() => null);
            if (data && (data.status === 'disabled' || data.deploymentDisabled === true)) return true;
        }
        return false;
    } catch {
        // A network error is NOT proof of a platform block — offline rules
        // and the SW own that path. Treat as reachable-but-unverified.
        return false;
    }
}

function isChunkLoadFailure(err: any): boolean {
    return !!(
        err?.message?.includes('Failed to fetch dynamically imported module') ||
        err?.message?.includes('Loading chunk') ||
        err?.name === 'ChunkLoadError'
    );
}

// Exported for the guard tests (tests/unit/lazyWithReloadGuard.test.ts) —
// these are the two decisions that prevent the splash-reload loop.
export { mayAutoReload, isDeploymentDisabled, isChunkLoadFailure };
export { noteReload };
export const RELOAD_LEDGER_STORAGE_KEY = RELOAD_LEDGER_KEY;

export const lazyWithReload = <T extends React.ComponentType<any>>(
    factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> =>
    React.lazy(() =>
        factory().catch(async (err) => {
            if (!isChunkLoadFailure(err)) throw err;
            console.error('[lazy] Stale chunk detected — deciding recovery path.', err);

            // 1. Platform disabled? Reloading can never help (402 forever) —
            //    surface the honest unavailable error instead of looping.
            if (await isDeploymentDisabled()) {
                console.error('[lazy] Deployment is disabled at the hosting platform (402/503) — no reload.');
                throw new DeploymentUnavailableError(undefined, 402);
            }

            // 2. Rate-limited recovery reload (stale bundle after a deploy).
            if (mayAutoReload()) {
                noteReload();
                console.warn('[lazy] One recovery reload allowed for this session — reloading for fresh bundle.');
                window.location.reload();
                // The page is unloading; hold this promise so React never
                // renders the boundary for an error the reload already fixed.
                return new Promise<{ default: T }>(() => {});
            }

            // 3. Reload budget exhausted — let the error boundary take over
            //    (click-driven retry only; never an automatic loop).
            console.error('[lazy] Auto-reload budget exhausted — surfacing the error to the boundary.');
            throw err;
        })
    );

export default lazyWithReload;

/**
 * The "Verifying your workspace…" flashing incident (2026-12-23).
 *
 * ROOT CAUSE (regression-pinned here): the dashboard lives at `/`
 * (UIContext maps view 'dashboard' ⇄ path '/') while classifyRoute('/')
 * is 'public-marketing'. The previous App wiring gated only
 * `routeBehindGate` routes, so every dashboard⇄module navigation
 * (Home click, theme long-press → Settings, opening or re-activating a
 * DraftPro tab) UNMOUNTED and REMOUNTED ProductSurfaceGate and the whole
 * MainContent subtree. Each remount re-subscribed
 * api.sessions.resolveProductSurfaceAccess from scratch — the Convex
 * client deletes the local query state when its last subscriber
 * unsubscribes (local_state.removeSubscriber) — so `access === undefined`
 * again and the gate rendered the full-screen hold state for an entire
 * server round trip. Repeatedly, on ordinary navigation.
 *
 * THE FIX: the gate wraps EVERY render of the staff shell (one tree
 * position, mounted once per session) and is never toggled by the route.
 * The exemption classes keep their own earlier returns; the live server
 * verdict still rules; nothing is cached, bypassed or weakened.
 *
 * This file pins the fixed wiring and the pure facts behind the bug.
 * The gate/hook component lifecycle lives in
 * tests/unit/productSurfaceGateComponent.test.tsx.
 *
 * Run: npx vitest run tests/unit/productSurfaceGateLifecycle.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    classifyRoute,
    routeClassBehindWorkspaceGate,
    surfacePermitsFirmProduct,
} from '../../src/config/productSurfaces';
import { resolvePwaSurface } from '../../src/utils/pwaInstall';

const repoRoot = resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...p: string[]) => readFileSync(resolvePath(repoRoot, ...p), 'utf8');

// ─── Part A — the fixed wiring (source pins) ─────────────────────────────────

describe('App wiring — the gate mounts once per staff session (flash fix)', () => {
    const appSrc = read('src/components/App.tsx');

    it('the staff shell renders in EXACTLY ONE tree position, inside the gate', () => {
        // One <MainContent element = one tree position = the shell (and its
        // Convex subscriptions, tabs and DraftPro state) can never be torn
        // down by crossing the / ⇄ module route boundary.
        const sites = appSrc.split('<MainContent').length - 1;
        expect(sites).toBe(1);
        // …and that single site sits behind the server-verified gate.
        expect(appSrc).toContain('<ProductSurfaceGate surface={attemptedSurface}>');
        const gateStart = appSrc.indexOf('<ProductSurfaceGate surface={attemptedSurface}>');
        const mainStart = appSrc.indexOf('<MainContent');
        expect(mainStart).toBeGreaterThan(gateStart);
        expect(appSrc.indexOf('</ProductSurfaceGate>', gateStart)).toBeGreaterThan(mainStart);
    });

    it('no route-conditional toggles the gate any more', () => {
        // The buggy wiring: `{routeBehindGate ? gatedWorkspace : <MainContent …/>}`.
        expect(appSrc).not.toContain('routeBehindGate ?');
        expect(appSrc).not.toContain('? gatedWorkspace :');
    });

    it('the hold state itself is unchanged (transient boot verification stays)', () => {
        const gateSrc = read('src/components/ProductSurfaceGate.tsx');
        expect(gateSrc).toContain('Verifying your workspace');
        expect(gateSrc).toContain('GateHoldState');
    });

    it('the verdict still rides ONLY the bearer (surface changes never re-subscribe)', () => {
        const hookSrc = read('src/hooks/useProductSurfaceAccess.ts');
        expect(hookSrc).toContain("shouldResolve ? { token: bearerToken as string } : 'skip'");
        // The surface is deliberately NOT part of the useQuery args — the
        // subscription identity is (query, token); a surface flip during
        // navigation must not tear the verdict subscription down.
        expect(hookSrc).not.toMatch(/useQuery\(\s*api\.sessions\.resolveProductSurfaceAccess,\s*shouldResolve \? \{ token: bearerToken as string, surface/);
    });
});

// ─── Part B — the pure facts that made the old wiring flash ──────────────────

describe('the / dual-duty facts (documented so the next round cannot reintroduce the bug)', () => {
    it('the dashboard IS / (UIContext maps view dashboard ⇄ path /)', () => {
        const uiSrc = read('src/contexts/UIContext.tsx');
        expect(uiSrc).toContain("if (newView === 'dashboard') path = '/';");
        expect(uiSrc).toContain("if (location.pathname === '/') mappedView = 'dashboard';");
    });

    it("classifyRoute('/') is public-marketing — why a route-conditional gate toggled on every Home click", () => {
        expect(classifyRoute('/')).toBe('public-marketing');
        expect(routeClassBehindWorkspaceGate('public-marketing')).toBe(false);
        // Staff module routes stay gated.
        expect(routeClassBehindWorkspaceGate(classifyRoute('/settings'))).toBe(true);
        expect(routeClassBehindWorkspaceGate(classifyRoute('/editor'))).toBe(true);
        expect(routeClassBehindWorkspaceGate(classifyRoute('/matters'))).toBe(true);
    });

    it('a surfaceless / still resolves the neutral surface (no accidental lockout at the dashboard)', () => {
        expect(resolvePwaSurface('/', '', null, null)).toBe('practicepro');
    });

    it('the Komplete start route is now behind the gate too (the / bypass is closed by the single render site)', () => {
        // The Komplete manifest start_url is /?shell=komplete — under the old
        // wiring a signed-in Komplete user rendered their dashboard UNGATED.
        // The fix wraps the shell unconditionally; the surface matrix still
        // decides. Sanity: the matrix admits unified firms to the komplete
        // surface and rejects vega-only firms from it.
        expect(surfacePermitsFirmProduct('komplete', 'unified')).toBe(true);
        expect(surfacePermitsFirmProduct('komplete', 'vega')).toBe(false);
        expect(surfacePermitsFirmProduct('vega', 'unified')).toBe(true);
    });
});

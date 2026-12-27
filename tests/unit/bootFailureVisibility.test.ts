/**
 * Pins for the 2026-12-26 APK white-screen fix.
 *
 * Reproduced headlessly (Chromium, /home/z verify run): a bare
 * `npx vite build` without VITE_CONVEX_URL shipped a bundle whose
 * module graph threw `[convexEnv] VITE_CONVEX_URL is not configured`
 * BEFORE React mounted — the device showed a completely blank white
 * screen with zero feedback (build-apk.yml lacked the variable the
 * web deploy and founder-APK workflows already injected).
 *
 * Two layers protect every future boot failure from being silent:
 *   1. public/bootGuard.js — a CLASSIC script wired in index.html that
 *      runs before the whole deferred ES module graph and paints a
 *      visible #pp-fatal-boot panel if the app fails to mount;
 *   2. src/utils/fatalBootError.ts — the richer panel main.tsx paints
 *      for the known config-failure surfaces before rethrowing.
 *
 * The behavioural proof lives in the headless verification (fatal case:
 * panel visible with the actionable message; fixed case: landing page
 * renders with zero console errors). These pins keep the WIRING from
 * regressing — a unit suite on Node cannot execute browser boot.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { renderFatalBootError, describeError } from '../../src/utils/fatalBootError';

const ROOT = join(__dirname, '../..');

describe('fatalBootError (white-screen fix layer 2)', () => {
    it('is a safe no-op in a non-DOM context — it must never mask the original boot error', () => {
        // The exact incident path: main.tsx's catch calls this before
        // rethrowing. If it threw (e.g. bare `document` access in a
        // non-DOM runtime), the ORIGINAL config error would be replaced
        // by an opaque crash — the silent-white-screen failure mode again.
        expect(() => renderFatalBootError(new Error('[convexEnv] VITE_CONVEX_URL is not configured'), 'test context')).not.toThrow();
    });

    it('describeError keeps the actionable message for Error instances', () => {
        const text = describeError(new Error('boom: config missing'));
        expect(text).toContain('boom: config missing');
    });

    it('describeError handles strings, plain objects and hostile objects', () => {
        expect(describeError('plain string')).toBe('plain string');
        expect(describeError({ code: 42 })).toContain('42');
        // Circular structure must fall back to String() — never throw.
        const circular: any = { self: null };
        circular.self = circular;
        expect(() => describeError(circular)).not.toThrow();
        expect(describeError(circular)).toContain('[object Object]');
    });
});

describe('boot guard wiring (white-screen fix layer 1)', () => {
    it('public/bootGuard.js exists and arms/disarms the boot contract', () => {
        const guardPath = join(ROOT, 'public/bootGuard.js');
        expect(existsSync(guardPath)).toBe(true);
        const src = readFileSync(guardPath, 'utf8');
        // Arms itself before any module code runs and paints the shared panel id.
        expect(src).toContain('__ppBootComplete');
        expect(src).toContain('pp-fatal-boot');
        // The late watchdog must exist so hang-style boots are never silent either.
        expect(src).toMatch(/setTimeout/);
    });

    it('index.html loads bootGuard.js as a classic script before the module entry', () => {
        const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
        const guardAt = html.indexOf('/bootGuard.js');
        const entryAt = html.indexOf('src/main.tsx');
        expect(guardAt).toBeGreaterThan(-1);
        expect(entryAt).toBeGreaterThan(-1);
        // Classic scripts execute during HTML parse; module scripts are
        // deferred — ordering here pins that the guard is armed first.
        expect(guardAt).toBeLessThan(entryAt);
    });

    it('main.tsx disarms the guard only after the render call', () => {
        const main = readFileSync(join(ROOT, 'src/main.tsx'), 'utf8');
        const disarmAt = main.indexOf('__ppBootComplete = true');
        const renderAt = main.indexOf('root.render(');
        expect(disarmAt).toBeGreaterThan(-1);
        expect(renderAt).toBeGreaterThan(-1);
        expect(disarmAt).toBeGreaterThan(renderAt);
    });

    it('main.tsx paints the fatal panel BEFORE rethrowing the boot error', () => {
        const main = readFileSync(join(ROOT, 'src/main.tsx'), 'utf8');
        const catchBlock = main.slice(main.indexOf('catch (bootError)'), main.indexOf('throw bootError'));
        expect(catchBlock).toContain('renderFatalBootError');
    });
});

describe('APK workflow must bake the backend URL (root cause pin)', () => {
    // 2026-12-28 (stale-backend incident): the workflows must name the
    // CURRENT production backend (curious-warthog-757.eu-west-1) in their
    // VITE_CONVEX_URL fallback, and the bundle guard must grep the SAME
    // resolved env the build used — a hard-coded deployment literal went
    // stale once already (grand-starfish-982) and both failure modes are
    // pinned here: wrong backend baked = white screen; stale literal in
    // the guard = every correct build rejected.
    it('build-apk.yml injects VITE_CONVEX_URL and verifies the baked bundle', () => {
        const wf = readFileSync(join(ROOT, '.github/workflows/build-apk.yml'), 'utf8');
        expect(wf).toMatch(/VITE_CONVEX_URL:/);
        expect(wf).toContain('curious-warthog-757.eu-west-1.convex.cloud');
        expect(wf).not.toContain('grand-starfish-982.convex.cloud');
        expect(wf).toContain('grep -rFq "$VITE_CONVEX_URL" dist/assets/');
        expect(wf).toContain('Verify backend URL is baked into the APK bundle');
    });

    it('build-product-apks.yml injects VITE_CONVEX_URL and verifies the baked bundle', () => {
        const wf = readFileSync(join(ROOT, '.github/workflows/build-product-apks.yml'), 'utf8');
        expect(wf).toMatch(/VITE_CONVEX_URL:/);
        expect(wf).toContain('curious-warthog-757.eu-west-1.convex.cloud');
        expect(wf).not.toContain('grand-starfish-982.convex.cloud');
        expect(wf).toContain('grep -rFq "$VITE_CONVEX_URL" dist/assets/');
        expect(wf).toContain('Verify backend URL is baked into the bundle');
    });
});

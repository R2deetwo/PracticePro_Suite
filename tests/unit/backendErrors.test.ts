/**
 * backendErrors.test.ts — Phase-5 error sanitisation (owner brief, 2026-12-21).
 *
 * Pins the contract of utils/backendErrors.ts:
 *   1. Raw backend text NEVER reaches a user-facing message — the Convex
 *      free-plan/billing message (the live outage text while the deployment
 *      is disabled) must not appear in userMessage, including request IDs
 *      and plan/billing wording.
 *   2. Classification: device-offline → ERR-NET-001; authentication →
 *      ERR-AUTH-401 (enumeration-safe copy); backend/service → ERR-SVC-503;
 *      anything else → ERR-SYS-500. Device-offline WINS over message content
 *      (the device knows the network better than the transport does).
 *   3. Sign-in/sign-up context tunes the copy without changing the code.
 *   4. Connectivity-banner gating: anonymous visitors NEVER see a banner
 *      (the owner's trust brief); authenticated users see exactly one —
 *      offline (cached-data) outranks backend-unreachable.
 */
import { describe, it, expect } from 'vitest';
import {
    sanitiseBackendError,
    shouldShowConnectivityBanners,
    withErrorCode,
    BACKEND_ERROR_CODES,
} from '../../src/utils/backendErrors';

// The REAL live outage text (probed 2026-12-21 while the deployment was
// disabled) — the exact string that leaked to the sign-in form before this
// round. Every sanitised result must keep it away from the user.
const CONVEX_DISABLED_RAW =
    '[Request ID: f591d328f2972683] Server Error\nYou have exceeded the free plan limits, so your deployments have been disabled. Please upgrade to a Pro plan or reach out to us at support@convex.dev for help.';

describe('sanitiseBackendError — classification', () => {
    it('a device with no network is ERR-NET-001 regardless of the error text', () => {
        const result = sanitiseBackendError(new Error(CONVEX_DISABLED_RAW), { deviceOnline: false });
        expect(result.code).toBe(BACKEND_ERROR_CODES.NETWORK);
        expect(result.kind).toBe('network');
    });

    it('the Convex free-plan disablement is ERR-SVC-503 (backend, not user network)', () => {
        const result = sanitiseBackendError(new Error(CONVEX_DISABLED_RAW), { deviceOnline: true });
        expect(result.code).toBe(BACKEND_ERROR_CODES.SERVICE);
        expect(result.kind).toBe('service');
    });

    it('a fetch failure while the device is online is the BACKEND, never "you are offline"', () => {
        const result = sanitiseBackendError(new TypeError('Failed to fetch'), { deviceOnline: true });
        expect(result.code).toBe(BACKEND_ERROR_CODES.SERVICE);
    });

    it('authentication failures are ERR-AUTH-401 with enumeration-safe copy', () => {
        // Enumeration safety = UNIFORM copy: every auth failure — wrong
        // password, unknown email, lockout transport wording — produces the
        // SAME user-facing message, so the error can never reveal which
        // factor failed, and no server wording leaks through.
        const messages = [
            'Unauthenticated',
            '[UNAUTHENTICATED] Invalid email or password',
            'Too many failed login attempts — account is locked',
        ].map((raw) =>
            sanitiseBackendError(new Error(raw), { deviceOnline: true, context: 'sign-in' }).userMessage,
        );
        expect(new Set(messages).size).toBe(1);
        for (const raw of ['Invalid email or password', 'Unknown user', 'Incorrect password']) {
            const result = sanitiseBackendError(new Error(raw), { deviceOnline: true, context: 'sign-in' });
            expect(result.code).toBe(BACKEND_ERROR_CODES.AUTH);
            // Never echoes the server's own wording (which can distinguish).
            expect(result.userMessage).not.toContain(raw);
        }
    });

    it('an unclassified failure is ERR-SYS-500', () => {
        const result = sanitiseBackendError(new Error('Cannot read properties of undefined'), { deviceOnline: true });
        expect(result.code).toBe(BACKEND_ERROR_CODES.SYSTEM);
        expect(result.kind).toBe('system');
    });
});

describe('sanitiseBackendError — the no-leak contract', () => {
    it('the raw Convex message never reaches the user-facing string', () => {
        const result = sanitiseBackendError(new Error(CONVEX_DISABLED_RAW), { deviceOnline: true, context: 'sign-in' });
        expect(result.userMessage).not.toContain('free plan');
        expect(result.userMessage).not.toContain('disabled');
        expect(result.userMessage).not.toContain('Pro plan');
        expect(result.userMessage).not.toContain('convex.dev');
        expect(result.userMessage).not.toContain('Request ID');
        expect(result.userMessage).not.toContain('Server Error');
    });

    it('raw detail survives ONLY in diagnosticHint (console/Sentry)', () => {
        const result = sanitiseBackendError(new Error(CONVEX_DISABLED_RAW), { deviceOnline: true });
        expect(result.diagnosticHint).toContain('free plan limits');
        expect(result.diagnosticHint.startsWith('[ERR-SVC-503]')).toBe(true);
    });

    it('sign-in and sign-up get service-outage copy that does not blame the user', () => {
        for (const context of ['sign-in', 'sign-up'] as const) {
            const result = sanitiseBackendError(new Error('Failed to fetch'), { deviceOnline: true, context });
            expect(result.userMessage).toContain('temporarily unavailable');
            expect(result.userMessage).not.toMatch(/offline/i);
        }
    });

    it('long raw messages are truncated in the diagnostic hint', () => {
        const result = sanitiseBackendError(new Error('x'.repeat(2000)), { deviceOnline: true });
        expect(result.diagnosticHint.length).toBeLessThan(400);
    });
});

describe('withErrorCode', () => {
    it('appends the code once and does not double-append', () => {
        const once = withErrorCode('Service unavailable.', BACKEND_ERROR_CODES.SERVICE);
        expect(once).toBe('Service unavailable. (ERR-SVC-503)');
        expect(withErrorCode(once, BACKEND_ERROR_CODES.SERVICE)).toBe('Service unavailable. (ERR-SVC-503)');
    });
});

describe('shouldShowConnectivityBanners — the owner brief (landing pages stay clean)', () => {
    const base = {
        authenticated: false,
        deviceOnline: true,
        backendUnreachable: false,
        servingOfflineCache: false,
    };

    it('an anonymous visitor NEVER sees a banner — even with the backend fully down', () => {
        expect(
            shouldShowConnectivityBanners({ ...base, backendUnreachable: true, deviceOnline: true }),
        ).toEqual({ offline: false, backend: false });
        expect(
            shouldShowConnectivityBanners({ ...base, deviceOnline: false }),
        ).toEqual({ offline: false, backend: false });
    });

    it('a signed-in user sees the backend banner when the backend is down', () => {
        const decision = shouldShowConnectivityBanners({
            ...base,
            authenticated: true,
            backendUnreachable: true,
            deviceOnline: true,
        });
        expect(decision).toEqual({ offline: false, backend: true });
    });

    it('a signed-in user sees the offline banner when the device is offline', () => {
        const decision = shouldShowConnectivityBanners({
            ...base,
            authenticated: true,
            deviceOnline: false,
            backendUnreachable: true, // backend likely unreachable too — but offline outranks
        });
        expect(decision).toEqual({ offline: true, backend: false });
    });

    it('the offline-cache user sees the offline banner, never two banners at once', () => {
        const decision = shouldShowConnectivityBanners({
            ...base,
            authenticated: true,
            deviceOnline: true,
            backendUnreachable: true,
            servingOfflineCache: true,
        });
        expect(decision).toEqual({ offline: true, backend: false });
    });

    it('a healthy signed-in session sees nothing', () => {
        const decision = shouldShowConnectivityBanners({ ...base, authenticated: true });
        expect(decision).toEqual({ offline: false, backend: false });
    });

    it('signing out clears an active banner (authenticated flip re-decides)', () => {
        const signedIn = shouldShowConnectivityBanners({
            authenticated: true, deviceOnline: true, backendUnreachable: true, servingOfflineCache: false,
        });
        expect(signedIn.backend).toBe(true);
        const signedOut = shouldShowConnectivityBanners({
            authenticated: false, deviceOnline: true, backendUnreachable: true, servingOfflineCache: false,
        });
        expect(signedOut).toEqual({ offline: false, backend: false });
    });
});

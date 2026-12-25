/**
 * backendErrors EXTENSION suite — the 2026-12-21 sanitisation round's
 * additions to the committed central sanitiser (owner brief's diagnostic
 * table): ERR-AUTH-403 (permission), ERR-AUTH-SESSION (dead session),
 * deterministic reference IDs, the toast text choke point, and the
 * boundary-diagnostics production safety. The committed pins in
 * tests/unit/backendErrors.test.ts are untouched and must keep passing.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
    BACKEND_ERROR_CODES,
    sanitiseBackendError,
    sanitiseUserText,
    boundaryDiagnostics,
    withErrorCode,
} from '../../src/utils/backendErrors';

// The EXACT incident message (probed live on 2026-12-21 against the disabled
// deployment), as the browser client surfaces it.
const INCIDENT_DISABLED_DEPLOYMENT = new Error(
    '[CONVEX Q(myFunctions:verifyLogin)] Convex server error: You have exceeded the free plan limits, so your deployments have been disabled. Please upgrade to a Pro plan or reach out to us at support@convex.dev for help. (Request ID: 8f3a1c2b4d5e6f70).'
);

afterEach(() => {
    vi.restoreAllMocks();
});

describe('ERR-AUTH-SESSION — dead session is distinct from bad credentials', () => {
    it('session-expiry wording classifies as ERR-AUTH-SESSION with sign-in-again copy', () => {
        for (const raw of [
            'Your session has expired — please log in again.',
            'Invalid session',
            'Session token is invalid',
            'Your session has ended',
        ]) {
            const s = sanitiseBackendError(new Error(raw), { deviceOnline: true });
            expect(s.code, raw).toBe(BACKEND_ERROR_CODES.SESSION);
            expect(s.kind, raw).toBe('session');
            expect(s.userMessage).toContain('sign in again');
            // Never credential copy for a dead session:
            expect(s.userMessage).not.toContain('password');
        }
    });

    it('the committed pin holds: bare "Unauthenticated" stays ERR-AUTH-401', () => {
        const s = sanitiseBackendError(new Error('Unauthenticated'), { deviceOnline: true });
        expect(s.code).toBe(BACKEND_ERROR_CODES.AUTH);
    });
});

describe('ERR-AUTH-403 — authenticated but not permitted', () => {
    it('cross-firm / authorisation wording classifies as ERR-AUTH-403', () => {
        for (const raw of [
            'Not authorized: target user belongs to a different firm.',
            'Unauthorized. You can only diagnose your own account.',
            'Permission denied',
            'Portal users do not have access to this view',
        ]) {
            const s = sanitiseBackendError(new Error(raw), { deviceOnline: true });
            expect(s.code, raw).toBe(BACKEND_ERROR_CODES.PERMISSION);
            expect(s.kind, raw).toBe('permission');
            expect(s.userMessage).toContain('permission');
            expect(s.userMessage).not.toContain(raw); // no server wording echoed
        }
    });

    it('permission failures are not mistaken for service outages or system faults', () => {
        const s = sanitiseBackendError(new Error('Not authorized'), { deviceOnline: true });
        expect(s.code).not.toBe(BACKEND_ERROR_CODES.SERVICE);
        expect(s.code).not.toBe(BACKEND_ERROR_CODES.SYSTEM);
    });
});

describe('deterministic reference IDs', () => {
    it('same failure → same reference; different failure → different reference', () => {
        const a = sanitiseBackendError(INCIDENT_DISABLED_DEPLOYMENT, { deviceOnline: true });
        const b = sanitiseBackendError(new Error(INCIDENT_DISABLED_DEPLOYMENT.message), { deviceOnline: true });
        const c = sanitiseBackendError(new Error('Not authorized'), { deviceOnline: true });
        expect(a.referenceId).toBe(b.referenceId);
        expect(a.referenceId).not.toBe(c.referenceId);
        expect(a.referenceId).toMatch(/^EP-[0-9a-f]{8}$/);
    });

    it('reference IDs never contain request IDs, deployment names or vendor addresses', () => {
        const a = sanitiseBackendError(INCIDENT_DISABLED_DEPLOYMENT, { deviceOnline: true });
        expect(a.referenceId).not.toContain('8f3a1c2b4d5e6f70');
        expect(a.referenceId).not.toContain('malamute');
        expect(a.referenceId).not.toContain('convex');
    });
});

describe('sanitiseUserText — the toast choke point', () => {
    it('leaves clean app copy untouched', () => {
        expect(sanitiseUserText('Upload failed: file too large')).toBe('Upload failed: file too large');
        expect(sanitiseUserText('Billing address saved.')).toBe('Billing address saved.');
        expect(sanitiseUserText('Failed to create request type.')).toBe('Failed to create request type.');
        expect(sanitiseUserText('Moved to suite 2.')).toBe('Moved to suite 2.');
    });

    it('rewrites an interpolated raw Convex error wholesale, with the code appended', () => {
        const interpolated = `Login error: ${INCIDENT_DISABLED_DEPLOYMENT.message}. Server may be unavailable.`;
        const out = sanitiseUserText(interpolated);
        for (const frag of ['CONVEX', 'free plan', 'Pro plan', 'support@convex.dev', 'Request ID', '8f3a1c2b4d5e6f70']) {
            expect(out).not.toContain(frag);
        }
        expect(out).toContain('ERR-SVC-503');
    });

    it('rewrites an interpolated network error; device-offline is ERR-NET-001', () => {
        expect(sanitiseUserText('Upload failed: Failed to fetch', { deviceOnline: true })).toContain('ERR-SVC-503');
        expect(sanitiseUserText('Upload failed: Failed to fetch', { deviceOnline: false })).toContain('ERR-NET-001');
    });

    it('returns non-string values (React nodes) untouched', () => {
        const node = { foobar: 1 };
        expect(sanitiseUserText(node)).toBe(node);
    });
});

describe('boundaryDiagnostics — crash screens carry no infrastructure detail', () => {
    it('production text has ONLY code + reference + time + URL', () => {
        const d = boundaryDiagnostics(INCIDENT_DISABLED_DEPLOYMENT, 'in App\n  in Provider');
        for (const frag of ['CONVEX', 'free plan', 'support@convex.dev', 'Request ID', '8f3a1c2b4d5e6f70']) {
            expect(d.productionText).not.toContain(frag);
        }
        expect(d.productionText).toContain(`Diagnostic code: ${d.code}`);
        expect(d.productionText).toContain(`Reference: ${d.referenceId}`);
        expect(d.productionText).toContain('Time:');
        expect(d.productionText).toContain('URL:');
    });

    it('keeps the full raw text available for the development audience', () => {
        const d = boundaryDiagnostics(new Error('TypeError: Cannot read properties of undefined (reading x)'), 'in Widget');
        expect(d.rawDevText).toContain('Cannot read properties');
        expect(d.rawDevText).toContain('Component Stack:');
    });
});

describe('withErrorCode stays idempotent (committed contract)', () => {
    it('does not double-append', () => {
        expect(withErrorCode('Something failed (ERR-SVC-503)', BACKEND_ERROR_CODES.SERVICE))
            .toBe('Something failed (ERR-SVC-503)');
    });
});

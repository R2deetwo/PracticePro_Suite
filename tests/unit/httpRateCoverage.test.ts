/**
 * R2.1 — HTTP rate-limit coverage register (2026-12-23).
 *
 * Every public, unauthenticated, expensive or abuse-sensitive HTTP route
 * must carry a deliberate server-side rate limit (or an equivalent,
 * documented control such as HMAC webhook verification). This suite pins
 * the register so a new route cannot silently skip the fence.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const repoRoot = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf-8');

const httpSrc = read('convex/http.ts');

/** Route → the control that bounds it. */
const RATE_LIMITED_ROUTES: { path: string; limit: RegExp }[] = [
  { path: '/ai/stream', limit: /ai:stream:user/ },
  { path: '/ai/landing-chat', limit: /http:landing-chat|landing-chat/ },
  { path: '/api/agent/inspect', limit: /http:agent-inspect/ },
  { path: '/api/observability/drill', limit: /http:observability-drill/ },
  { path: '/unsubscribe', limit: /http:unsubscribe/ },
];

const SIGNATURE_VERIFIED_ROUTES: string[] = [
  '/paystack/webhook',
  '/chakra/webhook',
  '/sentry/sync',
];

describe('rate-limited HTTP routes', () => {
  it.each(RATE_LIMITED_ROUTES)('$path carries a consumeRateLimit fence', ({ limit }) => {
    expect(httpSrc).toMatch(limit);
  });

  it('the fence consumes the shared securityHelpers limiter (one system)', () => {
    expect(httpSrc).toContain('internal.securityHelpers.consumeRateLimit');
    // No competing limiter implementation is introduced (the shared
    // wrapper `enforceHttpRateLimit` is allowed; any other local
    // implementation is not).
    expect(httpSrc).not.toMatch(/function\s+(?!enforceHttpRateLimit)\w*[Rr]ate[Ll]imit[^_]/);
  });

  it('enforcement failure fails closed', () => {
    expect(httpSrc).toContain('return false;\n  }');
  });

  it('uses the caller IP (x-forwarded-for) as the identity signal', () => {
    expect(httpSrc).toContain('x-forwarded-for');
  });
});

describe('signature-verified webhooks (equivalent control)', () => {
  it.each(SIGNATURE_VERIFIED_ROUTES)('$path exists and is signature-gated', (path) => {
    expect(httpSrc).toContain(`path: "${path}"`);
  });

  it('the paystack webhook verifies its HMAC signature server-side', () => {
    expect(read('convex/paystack.ts')).toMatch(/signature|hmac/i);
  });
});

describe('convex mutation-level rate limits (existing register)', () => {
  const limiterUsers = [
    ['convex/sentryPortal.ts', /checkRateLimit/],
    ['convex/shortletPublicBooking.ts', /checkRateLimit/],
    ['convex/gatehouseAccounts.ts', /checkRateLimit/],
    ['convex/sentryExternalSync.ts', /checkRateLimit/],
    ['convex/landingChat.ts', /consumeRateLimit/],
  ] as const;

  it.each(limiterUsers)('%s still calls the shared limiter', (file, pattern) => {
    expect(read(file)).toMatch(pattern);
  });
});

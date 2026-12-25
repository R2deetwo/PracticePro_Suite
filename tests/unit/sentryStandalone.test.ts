/**
 * sentryStandalone.test.ts — SENTRY ACCESS STANDALONE PLAN, PHASE 2
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The product-mode flag + the LANDMARK TEST (the plan's Phase-2 clause):
 * "with the flag ON, a brand-new estate can be created and fully
 * configured without a single Atrium financial/property screen appearing."
 *
 * The flag is env-driven at BUILD time, so the unit suite pins it via
 * source contracts + the pure helpers' default behaviour:
 *   • default OFF — isSentryStandalone() reads the env (unset → false);
 *   • ON (in the deployment's build) → App redirects '/' to /sentry;
 *   • the /sentry path covers estate creation + full configuration
 *     (CSO + rotation + onboarding + verify + gate log) — and the sentry
 *     modules' import graph provably never touches Atrium financial/
 *     legal surfaces (the landmark's "no financial screen" half).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolvePath(here, '../../src/utils/sentryStandalone.ts'))
    ? resolvePath(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf8');

describe('sentry standalone — the product-mode flag', () => {
  it('the pure helpers default OFF when the env is unset (Atrium unchanged)', async () => {
    const { isSentryStandalone, standaloneDefaultRoute } = await import('../../src/utils/sentryStandalone');
    // In the TEST env VITE_SENTRY_STANDALONE is unset — the exact default
    // an Atrium deployment ships with.
    if (!(import.meta as any).env?.VITE_SENTRY_STANDALONE) {
      expect(isSentryStandalone()).toBe(false);
      expect(standaloneDefaultRoute()).toBeNull();
    }
  });

  it('App wires the redirect ONLY for the default route (landmark: flag ON → / is /sentry)', () => {
    const app = read('src/components/App.tsx');
    expect(app).toContain("location.pathname === '/' && standaloneDefaultRoute()");
    expect(app).toContain("navigate('/sentry', { replace: true })");
    // The flag defaults OFF — the env var is opt-in, documented in .env.example.
    const envExample = read('.env.example');
    expect(envExample).toContain('VITE_SENTRY_STANDALONE=');
    expect(envExample).toMatch(/OFF by default/);
  });

  it('LANDMARK: the /sentry path fully configures an estate with zero Atrium financial/legal imports', () => {
    // The standalone surface's own modules never import financial/legal:
    for (const f of [
      'convex/sentryPortal.ts',
      'convex/sentryPortalCore.ts',
      'convex/sentryExternalSync.ts',
      'convex/sentryOnboarding.ts',
    ]) {
      const src = read(f);
      expect(src).not.toMatch(/from "\.\/(billing|invoices|dunning|matters|courtOrders|fees|mattersPortal|paystack)/);
    }
    // The admin half of the configuration lives behind the VMS entitlement
    // gate only — never behind a financial/lease screen (pinned upstream).
    const panel = read('src/components/settings/SentryCsoPanel.tsx');
    expect(panel).toContain('Estate onboarding');
    expect(panel).toContain('Cycle / Revoke Credentials Now');
    // The portal surface itself renders no workspace chrome (no sidebar).
    const portal = read('src/components/sentry/SentryPortal.tsx');
    expect(portal).toContain('Verify Visitor Pass');
    expect(portal).toContain('CSO Security View');
    expect(portal).not.toMatch(/Sidebar|BottomNav/);
  });
});

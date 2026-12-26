/**
 * sentryEntryResolution.test.ts — SENTRY DECOUPLING ROUND (2026-12-24)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Pins the ONE authoritative Sentry entry-point/product-resolution helper
 * (src/utils/sentryEntry.ts) and the three wiring points that consume it:
 *
 *   1. App.tsx render intercept — an authenticated FIRM user at
 *      /visitormanagement resolves INTO Sentry (/sentry/admin), never into
 *      the workspace view resolver (whose unknown-view default rendered
 *      NotFoundView inside the VEGA OS shell — the reported defect).
 *   2. App.tsx TASK 16 (URL identity) — Sentry-owned routes never gain the
 *      workspace ?app=<product> param.
 *   3. emailActions.ts — a signed-out deep link to /sentry/admin survives
 *      sign-in (safe pending redirect), with no query strings accepted.
 *
 * The boundary rules this must never break:
 *   - /visitormanagement stays the PUBLIC marketing page for anonymous
 *     visitors and portal users (no redirect for them);
 *   - /sentry stays the CSO/gatehouse portal — never a marketing route;
 *   - paths that merely START with "sentry" (e.g. /sentry-portal) are not
 *     Sentry's;
 *   - a stale /sentry/admin?app=vega must never be parked (exact match
 *     only — the workspace validator refuses queries it doesn't know).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SENTRY_ENTRY_ROUTE,
  SENTRY_WORKSPACE_ROUTE,
  isSentryOwnedRoute,
  sentryEntryRedirectTarget,
} from '../../src/utils/sentryEntry';
import { isSafePendingRedirectPath, SAFE_ACTION_REDIRECTS } from '../../src/utils/emailActions';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const appTsx = readFileSync(resolve(repoRoot, 'src/components/App.tsx'), 'utf8');
// The standalone PRODUCT root (2026-12-24): /sentry/admin and /sentry/app
// mount SentryStandaloneApp — the intermediate SentryAdminSurface is retired
// and the product shell owns the tab identity.
const standaloneAppTsx = readFileSync(resolve(repoRoot, 'src/sentry/SentryApp.tsx'), 'utf8');

describe('sentryEntry — route ownership', () => {
  it('claims the portal, the admin console (and sub-paths) and the marketing entry', () => {
    expect(isSentryOwnedRoute('/sentry')).toBe(true);
    expect(isSentryOwnedRoute('/sentry/admin')).toBe(true);
    expect(isSentryOwnedRoute('/sentry/admin/')).toBe(true);
    expect(isSentryOwnedRoute('/visitormanagement')).toBe(true);
  });

  it('does NOT claim look-alikes, workspace or marketing routes', () => {
    expect(isSentryOwnedRoute('/sentry-portal')).toBe(false); // prefix must be '/sentry/'
    expect(isSentryOwnedRoute('/')).toBe(false);
    expect(isSentryOwnedRoute('/vega')).toBe(false);
    expect(isSentryOwnedRoute('/atrium')).toBe(false);
    expect(isSentryOwnedRoute('/dashboard')).toBe(false);
    expect(isSentryOwnedRoute('/matters')).toBe(false);
    expect(isSentryOwnedRoute('')).toBe(false);
    expect(isSentryOwnedRoute(null)).toBe(false);
    expect(isSentryOwnedRoute(undefined)).toBe(false);
  });
});

describe('sentryEntry — authenticated firm-user handoff (the reported defect)', () => {
  it('resolves /visitormanagement to the standalone Sentry console', () => {
    expect(SENTRY_ENTRY_ROUTE).toBe('/visitormanagement');
    expect(SENTRY_WORKSPACE_ROUTE).toBe('/sentry/admin');
    expect(sentryEntryRedirectTarget('/visitormanagement')).toBe('/sentry/admin');
  });

  it('leaves every other route — including Sentry\u2019s own — alone', () => {
    expect(sentryEntryRedirectTarget('/')).toBeNull();
    expect(sentryEntryRedirectTarget('/sentry')).toBeNull();
    expect(sentryEntryRedirectTarget('/sentry/admin')).toBeNull();
    expect(sentryEntryRedirectTarget('/dashboard')).toBeNull();
    expect(sentryEntryRedirectTarget(null)).toBeNull();
    // A look-alike never redirects.
    expect(sentryEntryRedirectTarget('/visitormanagement2')).toBeNull();
  });
});

describe('sentryEntry — App.tsx wiring (source contract)', () => {
  it('the render intercept gates on an authenticated NON-portal user and uses the shared helper', () => {
    expect(appTsx).toContain("from '../utils/sentryEntry'");
    expect(appTsx).toMatch(/currentUser && !isPortalUserRole \? sentryEntryRedirectTarget\(location\.pathname\) : null/);
    // replace-state handoff: Back must return to where the user came from.
    expect(appTsx).toMatch(/navigate\(sentryEntryTarget, \{ replace: true \}\)/);
  });

  it('TASK 16 skips Sentry-owned routes instead of writing ?app=<workspace-product>', () => {
    expect(appTsx).toMatch(/if \(isSentryOwnedRoute\(window\.location\.pathname\)\)/);
  });

  it('the standalone app owns its tab identity (nothing else sets it on Sentry surfaces)', () => {
    expect(standaloneAppTsx).toMatch(/document\.title = `Sentry — \$\{active\.label\} \| PracticePro`/);
    expect(standaloneAppTsx).toMatch(/return \(\) => \{ document\.title = previous; \}/);
  });

  it('App.tsx mounts the standalone PRODUCT at the Sentry surfaces (the intermediate surface is retired)', () => {
    expect(appTsx).toContain("import('../sentry/SentryApp')");
    // the intermediate surface is retired: no import, no mount, no lazy factory
    expect(appTsx).not.toContain("./sentry/SentryAdminSurface");
    expect(appTsx).not.toContain('<SentryAdminSurface');
  });
});

describe('sentryEntry — signed-out deep-link handoff preserves Sentry context', () => {
  it('registers /sentry/admin as an exact safe pending redirect', () => {
    expect(SAFE_ACTION_REDIRECTS).toContain('/sentry/admin');
    expect(isSafePendingRedirectPath('/sentry/admin')).toBe(true);
  });

  it('still refuses crafted variants — no queries, no traversal, no look-alikes', () => {
    expect(isSafePendingRedirectPath('/sentry/admin?app=vega')).toBe(false);
    expect(isSafePendingRedirectPath('/sentry/admin/extra')).toBe(false);
    expect(isSafePendingRedirectPath('/sentry-portal')).toBe(false);
    expect(isSafePendingRedirectPath('/sentry')).toBe(false);
    expect(isSafePendingRedirectPath('/help/../sentry/admin')).toBe(false);
  });

  it('does not widen the existing allowlist', () => {
    // Pre-existing contract untouched:
    expect(isSafePendingRedirectPath('/properties?action=new_property')).toBe(true);
    expect(isSafePendingRedirectPath('/tasks')).toBe(true);
    expect(isSafePendingRedirectPath('/billing?billingTab=inbox')).toBe(true);
    expect(isSafePendingRedirectPath('/portal/client')).toBe(false);
  });
});

/**
 * Sentry launcher card — registry + resolver contract (2026-12-24).
 *
 * Pins the SENTRY DISCOVERABILITY increment: the Modern launcher gains a
 * Sentry card that is navigation metadata ONLY (href handoff to the
 * standalone admin console; locked funnel to the in-workspace
 * SecurityAccessView). The rules it must never break:
 *   - the owner's non-negotiable boundary: NO card on pure Vega workspaces;
 *   - unresolved verdict → NO card (never shown half-decided, never granted);
 *   - entitled = product 'sentry' OR the vms verdict — the SAME rule
 *     SentryAdminGate enforces, so card and gate can never disagree;
 *   - no workspace view: the card must never become a tab.
 *
 * Run: npx vitest run tests/unit/sentryLauncherCard.test.ts
 */
import { describe, it, expect } from 'vitest';

import { resolveWorkspaceApps, WORKSPACE_APPS, type AppVisibilityInput } from '../../src/workspace/appRegistry';
import { buildTabDescriptor } from '../../src/workspace/tabMapping';

const BASE_INPUT: AppVisibilityInput = {
  isLegal: true,
  hasPropertyFeatures: true,
  canViewBilling: true,
  canViewArchive: true,
  canUseFinancials: true,
  canUseReportGenerator: true,
  isHighTier: true,
  showAloaX: true,
};

function sentry(input: Partial<AppVisibilityInput>) {
  return resolveWorkspaceApps({ ...BASE_INPUT, ...input }).find((a) => a.id === 'sentry')!;
}

describe('sentry launcher card — registry integrity', () => {
  it('registers exactly one sentry app with an href handoff, no view, and the securityAccess locked funnel', () => {
    const entries = WORKSPACE_APPS.filter((a) => a.id === 'sentry');
    expect(entries).toHaveLength(1);
    const app = entries[0];
    expect(app.label).toBe('Sentry');
    expect(app.href).toBe('/sentry/admin');
    expect(app.lockedView).toBe('securityAccess');
    // href-handoff apps live OUTSIDE the view system — there is no view.
    expect(app.view).toBeUndefined();
    expect(app.product).toBe('sentry');
    // Searchable by the names a gatehouse operator would actually type.
    expect(app.keywords).toContain('sentry');
    expect(app.keywords).toContain('gatehouse');
  });

  it('an app without a view never becomes a workspace tab', () => {
    const app = WORKSPACE_APPS.find((a) => a.id === 'sentry')!;
    expect(buildTabDescriptor(app, 'dashboard', null, 'Sentry')).toBeNull();
  });
});

describe('sentry launcher card — resolver contract', () => {
  it('hides while the authoritative verdict is unresolved (pending/legacy/bearer-less)', () => {
    const unresolved = sentry({});
    expect(unresolved.hidden).toBe(true);
    expect(unresolved.locked).toBe(false);
    const explicitNull = sentry({ firmProduct: null, sentryEntitled: false });
    expect(explicitNull.hidden).toBe(true);
  });

  it('NEVER shows on pure Vega workspaces — the non-negotiable boundary holds even when entitled', () => {
    const vega = sentry({ firmProduct: 'vega', sentryEntitled: true });
    expect(vega.hidden).toBe(true);
    expect(vega.locked).toBe(false);
  });

  it('shows LOCKED on a non-entitled Atrium workspace (the honest upsell funnel)', () => {
    const locked = sentry({ firmProduct: 'atrium', sentryEntitled: false });
    expect(locked.hidden).toBe(false);
    expect(locked.locked).toBe(true);
  });

  it('shows OPEN on an entitled Atrium workspace (vms verdict granted)', () => {
    const open = sentry({ firmProduct: 'atrium', sentryEntitled: true });
    expect(open.hidden).toBe(false);
    expect(open.locked).toBe(false);
  });

  it('shows OPEN on a sentry-product workspace even without a separate entitlement flag', () => {
    const own = sentry({ firmProduct: 'sentry', sentryEntitled: false });
    expect(own.hidden).toBe(false);
    expect(own.locked).toBe(false);
  });

  it('shows LOCKED on a unified workspace without entitlement', () => {
    const unified = sentry({ firmProduct: 'unified', sentryEntitled: false });
    expect(unified.hidden).toBe(false);
    expect(unified.locked).toBe(true);
  });

  it('does not disturb neighbouring apps: archive stays visible with the same inputs', () => {
    const resolved = resolveWorkspaceApps({ ...BASE_INPUT, firmProduct: 'atrium', sentryEntitled: false });
    const archive = resolved.find((a) => a.id === 'archive')!;
    expect(archive.hidden).toBe(false);
    expect(archive.locked).toBe(false);
    // Registry order is launcher order — sentry sits with the operations group.
    const ids = resolved.map((a) => a.id);
    expect(ids.indexOf('sentry')).toBeGreaterThan(ids.indexOf('reporting'));
    expect(ids.indexOf('sentry')).toBeLessThan(ids.indexOf('archive'));
  });
});

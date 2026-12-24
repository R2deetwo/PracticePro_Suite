/**
 * Workspace app registry contract tests (Round 2).
 *
 * The launcher must respect the same product, role and plan gates as the
 * Classic Sidebar — an Atrium-only firm must never see legal modules, and
 * a Vega-only firm on the Free plan must see Financials as locked rather than
 * hidden (the Sidebar's existing behaviour).
 */
import { describe, it, expect } from 'vitest';
import {
  WORKSPACE_APPS,
  appForView,
  resolveWorkspaceApps,
  searchWorkspaceApps,
  AppVisibilityInput,
} from '../../src/workspace/appRegistry';

const BASE: AppVisibilityInput = {
  isLegal: true,
  hasPropertyFeatures: true,
  canViewBilling: true,
  canViewArchive: true,
  canUseFinancials: true,
  canUseReportGenerator: true,
  isHighTier: true,
  showAloaX: true,
};

const ids = (input: Partial<AppVisibilityInput>) =>
  resolveWorkspaceApps({ ...BASE, ...input }).filter((app) => !app.hidden).map((app) => app.id);

describe('workspace app registry', () => {
  it('has unique ids and a unique launch view per app', () => {
    const idSet = new Set(WORKSPACE_APPS.map((app) => app.id));
    expect(idSet.size).toBe(WORKSPACE_APPS.length);
    const viewSet = new Set(WORKSPACE_APPS.map((app) => app.view));
    expect(viewSet.size).toBe(WORKSPACE_APPS.length);
  });

  it('shows every app to a Komplete firm with full entitlements', () => {
    expect(ids({})).toContain('matters');
    expect(ids({})).toContain('properties');
    expect(ids({})).toContain('indexer');
    // ATRIUM SHORTLET (ADR-0008): the Shortlet app is visible ONLY to
    // shortlet firms — a Komplete firm sees every OTHER app. SENTRY CARD
    // (2026-12-24): "every app" includes the Sentry card once the product
    // verdict is RESOLVED and entitled — an UNRESOLVED verdict hides it
    // (never shown half-decided; full contract in sentryLauncherCard.test.ts).
    expect(ids({ firmProduct: 'unified', sentryEntitled: true }).length).toBe(WORKSPACE_APPS.length - 1);
    expect(ids({ firmProduct: 'unified', sentryEntitled: true })).toContain('sentry');
    expect(ids({})).not.toContain('sentry');
    expect(ids({})).not.toContain('shortlet');
  });

  it('shows the shortlet workspace app only to shortlet firms', () => {
    const shortletIds = ids({ isShortlet: true, isLegal: false, hasPropertyFeatures: false });
    expect(shortletIds).toContain('shortlet');
    expect(shortletIds).toContain('dashboard');
    const noShortlet = ids({ isShortlet: false });
    expect(noShortlet).not.toContain('shortlet');
  });

  it('hides legal apps for a pure Atrium firm', () => {
    const visible = ids({ isLegal: false });
    expect(visible).not.toContain('matters');
    expect(visible).not.toContain('documents');
    expect(visible).not.toContain('research');
    expect(visible).toContain('properties');
    expect(visible).toContain('operations');
  });

  it('hides property apps for a pure Vega firm', () => {
    const visible = ids({ hasPropertyFeatures: false });
    expect(visible).not.toContain('properties');
    expect(visible).not.toContain('operations');
    expect(visible).not.toContain('residents');
    expect(visible).toContain('matters');
  });

  it('shows the Residents lens to property-capable firms (D2, 2026-12-18)', () => {
    const visible = ids({});
    expect(visible).toContain('residents');
    const atrium = ids({ isLegal: false });
    expect(atrium).toContain('residents');
    // The lens is registered with the tenancy-ledger roster view.
    expect(appForView('residents')?.id).toBe('residents');
    expect(WORKSPACE_APPS.find((a) => a.id === 'residents')?.view).toBe('residents');
  });

  it('registers Research and ALOA-X as demoted (operations group) after the D1 decision', () => {
    // Placement-only demotion: the apps still exist and stay reachable —
    // but they belong to the secondary group and sit after the primary
    // surfaces in the launcher order.
    const order = WORKSPACE_APPS.map((a) => a.id);
    expect(WORKSPACE_APPS.find((a) => a.id === 'research')?.group).toBe('operations');
    expect(WORKSPACE_APPS.find((a) => a.id === 'indexer')?.group).toBe('operations');
    expect(order.indexOf('research')).toBeGreaterThan(order.indexOf('billing'));
    expect(order.indexOf('indexer')).toBeGreaterThan(order.indexOf('billing'));
  });

  it('hides Financials and Analytics when the role cannot view billing', () => {
    const visible = ids({ canViewBilling: false });
    expect(visible).not.toContain('billing');
    expect(visible).not.toContain('reporting');
  });

  it('locks Financials for a Vega-only firm on the Free plan (never hides it)', () => {
    const resolved = resolveWorkspaceApps({
      ...BASE,
      hasPropertyFeatures: false,
      canUseFinancials: false,
    });
    const billing = resolved.find((app) => app.id === 'billing');
    expect(billing?.hidden).toBe(false);
    expect(billing?.locked).toBe(true);
  });

  it('opens Financials for an entitled firm — a Vega Growth firm included (C-A, 2026-12-18)', () => {
    // Paying Growth firms were previously locked out of their money hub
    // (the old lock read the Pro-only `canUseAdvancedBilling`).
    const vegaGrowth = resolveWorkspaceApps({ ...BASE, hasPropertyFeatures: false, canUseFinancials: true })
      .find((app) => app.id === 'billing');
    expect(vegaGrowth?.locked).toBe(false);
    const propertyFirm = resolveWorkspaceApps({ ...BASE, hasPropertyFeatures: true, canUseFinancials: true })
      .find((app) => app.id === 'billing');
    expect(propertyFirm?.locked).toBe(false);
  });

  it('locks Analytics when the report generator is not entitled', () => {
    const resolved = resolveWorkspaceApps({ ...BASE, canUseReportGenerator: false });
    const reporting = resolved.find((app) => app.id === 'reporting');
    expect(reporting?.hidden).toBe(false);
    expect(reporting?.locked).toBe(true);
  });

  it('hides Archive when the role cannot view it', () => {
    expect(ids({ canViewArchive: false })).not.toContain('archive');
  });

  it('hides ALOA-X unless the tier and the explicit opt-in both allow it', () => {
    expect(ids({ isHighTier: false })).not.toContain('indexer');
    expect(ids({ showAloaX: false })).not.toContain('indexer');
    // ATRIUM SHORTLET (ADR-0008): the Shortlet app is visible ONLY to
    // shortlet firms — a Komplete firm sees every OTHER app. SENTRY CARD
    // (2026-12-24): resolved + entitled verdict included in "every OTHER".
    expect(ids({ firmProduct: 'unified', sentryEntitled: true }).length).toBe(WORKSPACE_APPS.length - 1);
    expect(ids({ firmProduct: 'unified', sentryEntitled: true })).toContain('sentry');
    expect(ids({})).not.toContain('shortlet');
  });

  it('shows the shortlet workspace app only to shortlet firms', () => {
    const shortletIds = ids({ isShortlet: true, isLegal: false, hasPropertyFeatures: false });
    expect(shortletIds).toContain('shortlet');
    expect(shortletIds).toContain('dashboard');
    const noShortlet = ids({ isShortlet: false });
    expect(noShortlet).not.toContain('shortlet');
  });

  it('maps detail views to their parent app', () => {
    expect(appForView('matterDetail')?.id).toBe('matters');
    expect(appForView('propertyDetail')?.id).toBe('properties');
    expect(appForView('contactDetail')?.id).toBe('contacts');
    expect(appForView('invoiceDetail')?.id).toBe('billing');
    expect(appForView('documentDetail')?.id).toBe('documents');
  });

  it('returns undefined for views the launcher does not own', () => {
    // DraftPro (the editor view) IS a workspace app now — it opens as a tab.
    expect(appForView('editor')?.id).toBe('draftpro');
    expect(appForView('quickCapture')).toBeUndefined();
  });

  it('searches label, description and keywords case-insensitively', () => {
    const resolved = resolveWorkspaceApps(BASE);
    expect(searchWorkspaceApps(resolved, 'invoice').map((a) => a.id)).toContain('billing');
    expect(searchWorkspaceApps(resolved, 'CASE LAW').map((a) => a.id)).toContain('research');
    expect(searchWorkspaceApps(resolved, 'zzz')).toHaveLength(0);
    expect(searchWorkspaceApps(resolved, '   ')).toHaveLength(resolved.length);
  });
});

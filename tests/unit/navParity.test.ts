/**
 * navParity.test.ts — the K-2 contract: BottomNav and Sidebar apply the
 * SAME entitlement rules (source-scanned — both are React components).
 *
 * Covers required test 9 (Sidebar/BottomNav parity). The rule set pinned
 * here (one interpretation, both surfaces):
 *
 *   | Module      | Visibility                          | Lock                            |
 *   |-------------|-------------------------------------|---------------------------------|
 *   | Properties  | property-capable firms only         | never locked                    |
 *   | Residents   | property-capable firms only (D2)    | never locked                    |
 *   | Matters     | legal-capable firms only            | never locked                    |
 *   | Documents   | legal-capable firms only            | never locked                    |
 *   | Research    | legal-capable firms only            | never locked (2026-11-22); DEMOTED from the primary menu 2026-12-18 (doc 04 §1 [D1]) — placement only, never plan-locked |
 *   | Financials  | canViewBilling (role + product)     | property-capable: never; Vega: Pro+ |
 *   | Analytics   | canViewBilling (role + product)     | Growth+ (else upgrade modal)    |
 *
 * 2026-12-18 (SIMPLIFY S3, owner decisions D1+D2): the Sidebar grows a
 * "MY WORK" section (Tasks + Calendar stay top-level inside it) and
 * Research/ALOA-X move to the OPERATIONS section ("Knowledge & Research").
 * The Residents lens joins the property surfaces. Routes, FeatureGuards,
 * deep links and every permission rule are unchanged — placement only.
 *
 * 2026-11-22: Research is no longer plan-locked on either surface — the
 * Contract Analyzer (standard on every plan, R48) and Practice Notes
 * became Research tabs, so locking the page would take the analyzer away
 * from Core firms. The AI Notes tab now gates ITSELF inside ResearchView
 * (locked screen + upgrade CTA), which keeps the Growth+ monetization
 * without locking the standard features.
 *
 * Before this round: mobile showed Properties to Vega-only firms, showed
 * Documents to Atrium-only firms, had no plan locks at all (a Core Vega
 * admin could open Research/Financials from mobile while desktop showed
 * them locked), and desktop showed Financials to staff the mobile side
 * correctly hid (canViewBilling false).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolve(here, '../../src/components/BottomNav.tsx'))
    ? resolve(here, '../..')
    : process.cwd();
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

const BOTTOM = 'src/components/BottomNav.tsx';
const SIDE = 'src/components/Sidebar.tsx';

describe('BottomNav ↔ Sidebar parity (one entitlement interpretation, both surfaces)', () => {
    const bottom = read(BOTTOM);
    const side = read(SIDE);

    it('both surfaces derive product capability from the SAME context (useProduct)', () => {
        expect(bottom).toContain("useProduct()");
        expect(side).toContain("useProduct()");
        // ...not from a local re-derivation of firmDetails.product
        expect(bottom).not.toContain("firmDetails?.product === 'property'");
    });

    it('Properties: hidden for Vega-only firms on BOTH surfaces', () => {
        // Desktop
        expect(side).toMatch(/\{hasPropertyFeatures && \(/);
        // Mobile
        expect(bottom).toContain("if (item.view === 'properties' && !hasPropertyFeatures) return false;");
    });

    it('Residents lens: hidden for Vega-only firms on BOTH surfaces (D2, 2026-12-18)', () => {
        // Desktop — gated beside Properties
        expect(side).toContain("item={{ view: 'residents', text: 'Residents'");
        // Mobile — the same parity filter
        expect(bottom).toContain("if (item.view === 'residents' && !hasPropertyFeatures) return false;");
    });

    it('D1: Tasks and Calendar sit top-level inside the MY WORK section (owner decision 2026-12-18)', () => {
        expect(side).toContain('title="MY WORK"');
        // The MY WORK section renders between the MAIN MENU and OPERATIONS
        // sections and owns exactly the two confirmed work surfaces.
        const myWorkIdx = side.indexOf('<NavSection title="MY WORK"');
        const opsIdx = side.indexOf('<NavSection title="OPERATIONS"');
        expect(myWorkIdx).toBeGreaterThan(-1);
        expect(opsIdx).toBeGreaterThan(myWorkIdx);
        const myWorkBlock = side.slice(myWorkIdx, opsIdx);
        expect(myWorkBlock).toContain("view: 'tasks'");
        expect(myWorkBlock).toContain("view: 'calendar'");
        expect(myWorkBlock).not.toContain("view: 'messaging'");
        expect(myWorkBlock).not.toContain("view: 'research'");
    });

    it('D1: Research and ALOA-X are demoted OUT of the primary menu, with the secondary Knowledge & Research entry in their place', () => {
        // The old primary-menu label is gone — placement moved, nothing else.
        expect(side).not.toContain("item={{ view: 'research', text: 'Research'");
        expect(side).toContain("item={{ view: 'research', text: 'Knowledge & Research'");
        // The ALOA-X double gate survives verbatim (high tier + opt-in).
        expect(side).toContain('{isHighTier && showAloaX && (');
        // The demotion is placement-only: the route/FeatureGuard stay alive.
        const app = read('src/components/App.tsx');
        expect(app).toContain("case 'research': return <ViewWrapper><FeatureGuard requiredProduct=\"legal\">");
        expect(app).toContain("case 'indexer': return <ViewWrapper>");
    });

    it('D2: the /residents route is property-guarded and renders the tenancy-ledger directory', () => {
        const app = read('src/components/App.tsx');
        expect(app).toContain("case 'residents':");
        expect(app).toContain("const ResidentDirectory = lazyWithReload(() => import('./atrium/ResidentDirectory'));");
        // FeatureGuard property wraps the Residents view (same pattern as
        // /operations and /properties).
        expect(app).toMatch(/case 'residents':[\s\S]*?<FeatureGuard requiredProduct="property">/);
    });

    it('Matters/Research/Documents: legal-only modules hidden for Atrium-only firms on BOTH surfaces', () => {
        // Desktop pins isLegal on all three; mobile pins the same filter
        expect(side).toMatch(/\{isLegal && \(/);
        expect(bottom).toContain("if (item.view === 'matters' && !isLegal) return false;");
        expect(bottom).toContain("if (item.view === 'research' && !isLegal) return false;");
        expect(bottom).toContain("if (item.view === 'documents' && !isLegal) return false;");
    });

    it('Research: NEVER plan-locked on either surface (2026-11-22) — the AI Notes tab self-gates inside the view', () => {
        // The page hosts Contract Analyzer (standard per R48) + Practice
        // Notes, so the nav entry must open for every legal firm. The
        // Growth+ gate lives INSIDE ResearchView on the AI Notes tab.
        expect(side).not.toContain('locked={!features.canUseResearchStudio}');
        expect(bottom).not.toContain('research: !features.canUseResearchStudio,');
        const researchView = read('src/components/ResearchView.tsx');
        expect(researchView).toContain("{ id: 'research_notes', label: 'AI Notes', locked: !canUseResearchStudio }");
        expect(researchView).toContain("{ id: 'contract_analyzer', label: 'Contract Analyzer' }");
        expect(researchView).toContain("{ id: 'notes', label: 'Practice Notes' }");
    });

    it('Financials: ONE entitlement lock on BOTH surfaces — Core (Free) locks, paying Growth opens (C-A, 2026-12-18)', () => {
        // 2026-12-18 (doc 05 §4 "VEGA"): the lock reads the Financials
        // entitlement itself; the old `hasPropertyFeatures` wrapper was the
        // same rule spelled twice (the entitlement already carries the
        // property-capable exemption), and it locked paying Growth firms
        // out of their own money hub.
        expect(side).toContain('locked={!features.canUseFinancials}');
        expect(bottom).toContain('billing: !features.canUseFinancials,');
    });

    it('Financials/Analytics visibility uses the SAME role+product permission on BOTH surfaces', () => {
        // Desktop gates the items on permissions.canViewBilling
        expect(side).toContain('{permissions.canViewBilling && (');
        expect(side).toContain('const permissions = usePermissions();');
        // Mobile's static list already permission-gates both items
        expect(bottom).toMatch(/view: 'billing'.*p\.canViewBilling/);
        expect(bottom).toMatch(/view: 'reporting'.*p\.canViewBilling/);
    });

    it('Analytics plan lock (Growth+) applies on BOTH surfaces', () => {
        expect(side).toContain('locked={!features.canUseReportGenerator}');
        expect(bottom).toContain('reporting: !features.canUseReportGenerator,');
    });

    it('mobile locks are enforced on tap for BOTH the primary bar and the More sheet', () => {
        expect(bottom).toContain('const handleNavTap = (e: React.MouseEvent, view: View) => {');
        expect(bottom).toContain('if (lockedViews[view]) {');
        // More sheet honors the same locks
        expect(bottom).toMatch(/handleMoreItemClick[\s\S]*?if \(lockedViews\[view\]\)/);
    });

    it('the one entitlement source: BOTH surfaces consume useFeatures (utils/entitlements.ts)', () => {
        expect(bottom).toContain("useFeatures()");
        expect(side).toContain("const features = useFeatures();");
    });
});

describe('Desktop CommandPalette agrees with the nav surfaces', () => {
    const palette = read('src/components/CommandPalette.tsx');

    it('uses the authoritative product context (no local re-derivation)', () => {
        expect(palette).toContain("const { isLegal, hasPropertyFeatures } = useProduct();");
        expect(palette).not.toContain("firmProduct === 'unified'");
    });

    it('property results and commands render only for property-capable firms', () => {
        expect(palette).toMatch(/if \(isPropertyFirm\) \{/);
        expect(palette).toContain("...(isPropertyFirm ? ([{ id: 'nav-properties'");
    });

    it('legal-only commands (Matters, Research) render only for legal-capable firms', () => {
        expect(palette).toContain("...(isLegalFirm ? ([{ id: 'nav-matters'");
        expect(palette).toContain("...(isLegalFirm ? ([{ id: 'nav-research'");
    });

    it('the Residents command carries the same product gate as Properties (D2)', () => {
        expect(palette).toContain("...(isPropertyFirm ? ([{ id: 'nav-residents'");
    });
});

describe('Backend entitlement parity (K-3 server-side)', () => {
    it('estateCommunity requires a property-capable product (matches the frontend gate)', () => {
        const ec = read('convex/estateCommunity.ts');
        expect(ec).toContain("firmProduct === 'property' || firmProduct === 'atrium'");
        expect(ec).toContain("|| firmProduct === 'unified' || firmProduct === 'komplete'");
        expect(ec).toContain('if (!isPropertyCapable) return false;');
    });

    it('tierLimits no longer grants unlimited limits to unified-product firms on lower plans', () => {
        const tl = read('convex/tierLimits.ts');
        expect(tl).toContain('isUnifiedEntitledPlan');
        expect(tl).toContain('effectiveFirmPlan');
        // The unified non-entitled branch applies BOTH limit tables
        expect(tl).toContain('const vega = VEGA_LIMITS[p] || VEGA_LIMITS.Core;');
        expect(tl).toContain('const atrium = ATRIUM_LIMITS[p] || ATRIUM_LIMITS.Core;');
    });
});

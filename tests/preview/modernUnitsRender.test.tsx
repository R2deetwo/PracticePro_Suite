// @vitest-environment jsdom
/**
 * modernUnitsRender.test.tsx — VISUAL HARNESS (Phase 8 acceptance).
 *
 * Renders the REAL Modern workspace chrome + the real Properties → Units
 * master/detail stack to static markup with the context hooks mocked and
 * the Convex queries stubbed, so the built CSS (dist) can be loaded in a
 * browser and screenshotted next to the owner's Stitch reference. Nothing
 * here is product code: it is the acceptance instrument for the Stitch
 * standardisation (dark + light, desktop + phone).
 *
 * Run:  npx vitest run tests/preview/modernUnitsRender.test.tsx
 * Then: node scripts/screenshot-modern-units.mjs   (Playwright, /tmp/render)
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const h = React.createElement;

// ── Fixtures (demo data for the harness ONLY — never production content).
// hoisted so the module mocks below can read them at factory time.
const FIX = vi.hoisted(() => {
    const DAY = 86_400_000;
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const ago = (days: number) => iso(new Date(Date.now() - days * DAY));
    const ahead = (days: number) => iso(new Date(Date.now() + days * DAY));
    const mkUnit = (name: string, type: string, cfg: { status: string; start: string; end: string; rent: number; paid?: boolean; sc?: number; tenant: string; phone: string }) => ({
        id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        unitName: name, name, propertyType: type, status: cfg.status,
        rentAmount: cfg.rent,
        rentalDetails: {
            unitName: name, rentAmount: cfg.rent, rentFrequency: 'Annually', leaseStart: cfg.start, leaseEnd: cfg.end,
            tenantName: cfg.tenant, tenantPhone: cfg.phone, tenantEmail: '',
            serviceCharge: cfg.sc ? 'Annual' : '', serviceChargeAmount: cfg.sc || 0, serviceChargeStatus: cfg.sc ? 'UNPAID' : 'NA',
            legalFee: 0, agencyFee: 0, cautionDeposit: 0,
        },
        ...(cfg.paid ? { rentPaymentHistory: [{ id: `${name}-p`, periodStart: cfg.start, amount: cfg.rent, paidDate: cfg.start, dueDate: cfg.start, status: 'paid' }] } : {}),
    });
    const UNITS = [
        mkUnit('Block A, 1-Bed Apartment 1', 'flat', { status: 'Occupied', start: ago(360), end: ahead(5), rent: 850_000, sc: 200_000, tenant: 'Aisha Chukwu', phone: '0803' }),
        mkUnit('Block A, 3-Bed Duplex 3', 'duplex', { status: 'Occupied', start: '2026-01-01', end: '2026-12-31', rent: 1_200_000, sc: 250_000, tenant: 'Obinna Afolayan', phone: '0805' }),
        mkUnit('Block A, 4-Bed Terrace 9', 'flat', { status: 'Occupied', start: '2025-06-01', end: '2026-12-28', rent: 1_500_000, sc: 300_000, tenant: 'Chinedu Okeke', phone: '0807' }),
        mkUnit('Block B, 2-Bed Apartment 2', 'flat', { status: 'Occupied', start: '2025-01-01', end: '2026-11-15', rent: 900_000, tenant: 'Funmi Adeyemi', phone: '0802' }),
        mkUnit('Block B, 2-Bed Apartment 5', 'flat', { status: 'Occupied', start: '2025-03-01', end: '2026-11-30', rent: 900_000, tenant: 'Adaeze Nwosu', phone: '0806' }),
        mkUnit('Block C, 1-Bed Studio 10', 'flat', { status: 'Occupied', start: '2025-01-01', end: '2026-12-01', rent: 600_000, tenant: 'Zainab Yusuf', phone: '0809' }),
        mkUnit('Block A, 2-Bed Apartment 4', 'flat', { status: 'Occupied', start: ago(30), end: ahead(335), rent: 1_000_000, paid: true, tenant: 'Tunde Bakare', phone: '0801' }),
        mkUnit('Block B, 3-Bed Apartment 7', 'flat', { status: 'Occupied', start: ago(45), end: ahead(320), rent: 1_100_000, paid: true, tenant: 'Halima Bello', phone: '0804' }),
        mkUnit('Block C, 4-Bed Penthouse 12', 'duplex', { status: 'Occupied', start: ago(20), end: ahead(345), rent: 2_500_000, paid: true, tenant: 'Emeka Okafor', phone: '0808' }),
        mkUnit('Block C, 2-Bed Apartment 8', 'flat', { status: 'Vacant', start: '', end: '', rent: 950_000, tenant: '', phone: '' }),
        mkUnit('Block C, 3-Bed Apartment 9', 'flat', { status: 'Vacant', start: '', end: '', rent: 1_300_000, tenant: '', phone: '' }),
        mkUnit('Block B, 1-Bed Apartment 6', 'flat', { status: 'Listed', start: '', end: '', rent: 700_000, tenant: '', phone: '' }),
    ];
    const PROPERTY = {
        id: 'pgc', address: '1 Palm Grove Avenue, Lekki Phase 1, Lagos', propertyType: 'flat', status: 'Occupied',
        contactId: 'c-owner', rentCollectionMode: 'Full (Collect Rent)', numberOfUnits: 12, units: UNITS,
        rentalDetails: { rentAmount: 5_115_000, leaseStart: '2026-01-01', leaseEnd: '2027-12-31' },
    };
    const PROPERTIES = [
        PROPERTY,
        { id: 'p2', address: '18 Akin Adesola Street, Victoria Island', propertyType: 'duplex', status: 'Occupied', contactId: 'c-owner', numberOfUnits: 10, rentalDetails: { rentAmount: 7_050_000, leaseEnd: ahead(5) } },
        { id: 'p3', address: '24 Admiralty Way, Lekki Phase 1', propertyType: 'flat', status: 'Occupied', contactId: '', numberOfUnits: 10, rentalDetails: {} },
        { id: 'p4', address: '7 Bourdillon Road, Ikoyi', propertyType: 'detached', status: 'Occupied', contactId: 'c-owner', numberOfUnits: 10, rentalDetails: { rentAmount: 5_350_000, leaseEnd: ahead(400) } },
        { id: 'p5', address: '9 Omorinde Close, Ikeja GRA', propertyType: 'flat', status: 'Occupied', contactId: '', numberOfUnits: 8, rentalDetails: { leaseEnd: ahead(5) } },
    ];
    const CONTACTS = [{ id: 'c-owner', name: 'Ngozi Eze', properties: [] }];
    return { PROPERTIES, CONTACTS, PROPERTY };
});

// ── Module mocks — every mock PRESERVES the module's other exports so a
// component importing an extra named helper never receives `undefined`.

vi.mock('convex/react', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({ useQuery: () => [], useMutation: () => vi.fn() }) }));
vi.mock('../../src/contexts/UIContext', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({
    useUI: () => ({
        theme: 'dark', setTheme: vi.fn(), navigateTo: vi.fn(), goBack: vi.fn(), goForward: vi.fn(),
        canGoBack: true, canGoForward: false, setMobileSearchOpen: vi.fn(), openModal: vi.fn(),
        toggleCommandPalette: vi.fn(), toggleSidebarRetraction: vi.fn(), activePeers: [], addToast: vi.fn(),
        setIsSessionLocked: vi.fn(), openEditor: vi.fn(), selectedId: 'pgc',
        currentHistoryEntry: { view: 'propertyDetail', context: { tab: 'units' } },
    }),
}) }));
vi.mock('../../src/contexts/AuthContext', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({
    useAuth: () => ({
        currentUser: { id: 'u1', firmId: 'f1', email: 'ngozi@palmgrove.ng', name: 'Ngozi Eze', role: 'Admin' },
        logout: vi.fn(), isImpersonating: false, revertToOriginalUser: vi.fn(), bearerToken: null, updateCurrentUser: vi.fn(),
    }),
}) }));
vi.mock('../../src/contexts/CoreContext', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({
    useCoreState: () => ({
        isDataLoaded: true,
        coreState: {
            firmDetails: { id: 'f1', name: 'Palm Grove Estates', legalEntityType: 'Ltd', logoUrl: null, plan: 'pro', subscriptionTier: 'pro' },
            properties: FIX.PROPERTIES, contacts: FIX.CONTACTS, clients: [], matters: [], events: [], tasks: [], notifications: [],
        },
    }),
}) }));
vi.mock('../../src/contexts/MatterContext', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({ useMatterState: () => ({ matterState: { contacts: FIX.CONTACTS, matters: [], clientMessages: [] } }) }) }));
vi.mock('../../src/contexts/FinanceContext', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({ useFinanceState: () => ({ financeState: { invoices: [], receipts: [], payments: [], expenses: [], trustAccounts: [] } }) }) }));
vi.mock('../../src/contexts/DocumentContext', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({ useDocumentState: () => ({ documentState: { documents: [] } }) }) }));
vi.mock('../../src/contexts/DataContext', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({
    useDataActions: () => ({ updateItem: vi.fn(async () => undefined), addUnit: vi.fn(async () => undefined), onAddMatter: vi.fn(), handleDeleteProperty: vi.fn(), handleUpdateUser: vi.fn(), onUpdateContactProperties: vi.fn() }),
    useDataState: () => ({ appState: { firmDetails: { plan: 'pro' }, properties: [] } }),
}) }));
vi.mock('../../src/contexts/ProductContext', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({
    useProduct: () => ({
        product: 'atrium', isProperty: true, isAtrium: true, isLegal: false, isVega: false, isUnified: false, isSentry: false, isShortlet: false,
        hasPropertyFeatures: true, hasLegalFeatures: false, hasShortletFeatures: false, isProductResolved: true,
        terminology: { clients: 'Residents', matters: 'Properties' }, signerContext: { role: 'landlord', jurisdiction: 'NG' },
    }),
    useTerminology: () => ({ clients: 'Residents' }), useIsLegal: () => false, useIsProperty: () => true, useIsAtrium: () => true,
}) }));
vi.mock('../../src/contexts/AloaProvider', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({ useAloa: () => ({ isOpen: false, openPanel: vi.fn(), openAloaPanel: vi.fn(), openWithContext: vi.fn(), closeAloa: vi.fn() }) }) }));
vi.mock('../../src/hooks/useHapticFeedback', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({ useHapticFeedback: () => ({ light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), hapticLight: vi.fn(), hapticMedium: vi.fn(), hapticHeavy: vi.fn() }) }) }));
vi.mock('../../src/hooks/useFeatures', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({
    useFeatures: () => ({
        isLegal: false, isPropertyFirm: true, isUnified: false, isKompleteFirm: false, currentPlan: 'pro', plan: 'pro',
        canUsePropertyManager: true, canViewBilling: true, canUseFinancials: true, isGrowthOrAbove: true, canUseReportGenerator: true,
        canUseEvictionTracker: true, canUseVox: true, voxEnabled: true, showAloaX: false, isHighTier: true,
    }),
}) }));
vi.mock('../../src/hooks/usePermissions', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({ usePermissions: () => ({ canViewBilling: true, canEdit: true, canDelete: true, isAdmin: true, workspacePermissions: { canViewBilling: true } }) }) }));
vi.mock('../../src/hooks/useHighlight', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({ useHighlight: () => undefined }) }));
vi.mock('../../src/workspace/WorkspaceModeContext', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({ useWorkspaceMode: () => ({ mode: 'modern', isModern: true, setMode: vi.fn() }) }) }));
vi.mock('../../src/components/auth/ConnectionStatus', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({
    default: () => h('span', { className: 'inline-flex items-center gap-1 rounded-full px-2 py-0.5' }, h('span', { className: 'h-2 w-2 rounded-full bg-mw-success' }), h('span', { className: 'font-mw-body text-label-sm uppercase text-mw-success-text' }, 'Online')),
}) }));
vi.mock('../../src/components/ui/PresenceAvatars', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({ PresenceAvatars: () => null }) }));
// The detail band is complete in production; for the static preview its
// data-heavy sub-surfaces (tenancy ledger, SC bars) are stubbed so the
// screenshot shows the expansion geometry without a live backend.
vi.mock('../../src/components/details/units/UnitDetailBand', () => ({
    default: ({ entry }: any) => h('div', { className: 'px-4 py-4' },
        h('p', { className: 'font-mw-body text-label-sm uppercase tracking-widest text-mw-fg-muted' }, 'Tenancy & Occupancy'),
        h('div', { className: 'mt-2 grid grid-cols-4 gap-4' },
            ['Resident', 'Lease', 'Rent', 'Service charge'].map((label) => h('div', { key: label, className: 'rounded-mw border border-mw-line bg-mw-surface-2 p-3' },
                h('p', { className: 'font-mw-body text-label-sm uppercase text-mw-fg-muted' }, label),
                h('p', { className: 'mt-1 font-mw-body text-title-md text-mw-fg' }, entry.display.tenantName || '—'))))),
}));
vi.mock('../../src/components/modals/SoftGateModal', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...({ default: () => null }) }));


import { ModernWorkspaceShell } from '../../src/workspace/ModernWorkspaceShell';
import { resolveWorkspaceApps } from '../../src/workspace/appRegistry';
import Header from '../../src/components/Header';
import { MasterDetailSplit } from '../../src/components/layout/SplitMasterDetail';
import PropertyManagerView from '../../src/components/PropertyManagerView';
import PropertyDetailView from '../../src/components/details/PropertyDetailView';

const APPS = resolveWorkspaceApps({ isLegal: false, hasPropertyFeatures: true, canViewBilling: true, canUseFinancials: true, isHighTier: true, isPropertyFirm: true } as any);

/** Mount the REAL shell in jsdom and serialize the resulting DOM: effects
 *  run (the deep-linked Units tab activates, rows derive from the engine),
 *  exactly what a browser would paint. `interact` drives the two acceptance
 *  states (inline expansion, open row-action menu) through the same handlers
 *  a user triggers, then serializes — a static page has no running React. */
const shellHtml = (interact?: 'expand' | 'menu') => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
        root.render(
            h(ModernWorkspaceShell, {
                apps: APPS,
                currentView: 'propertyDetail',
                selectedId: 'pgc',
                navigateTo: () => undefined,
                currentUser: { id: 'u1', name: 'Ngozi Eze', email: 'ngozi@palmgrove.ng', role: 'Admin' },
                contactsLabel: 'Residents',
                resolveRecordTitle: (appId: string, id: string) => (id === 'pgc' ? '1 Palm Grove Court' : undefined),
                describeRecord: () => null,
                header: h(Header),
            } as any,
                h('div', { className: 'h-full' },
                    h(MasterDetailSplit, {
                        title: 'Property Details',
                        appearance: 'workspace',
                        resizable: true,
                        storageKey: 'properties-preview',
                        defaultMaster: 296,
                        minMaster: 260,
                        maxMaster: 560,
                        detailFloor: 420,
                        collapseControlsInline: true,
                        isDetailVisible: true,
                        onCloseDetail: () => undefined,
                        sidebarContent: h(PropertyManagerView, {
                            contacts: FIX.CONTACTS, isCompact: true, openModal: () => undefined,
                            onViewDetails: () => undefined, onJumpToExpiredUnits: () => undefined,
                        } as any),
                        detailContent: h(PropertyDetailView),
                    }),
                ),
            ),
        );
    });
    if (interact === 'expand') {
        const healthy = Array.from(host.querySelectorAll<HTMLElement>('tr[data-unit-id]')).find((r) => r.getAttribute('data-health') === 'success');
        act(() => { (healthy ?? host.querySelector<HTMLElement>('tr[data-unit-id]'))!.click(); });
    }
    if (interact === 'menu') {
        const trigger = host.querySelector<HTMLElement>('tr[data-unit-id] button[aria-haspopup="menu"]')!;
        act(() => { trigger.click(); });
    }
    const html = host.innerHTML + (document.body.lastElementChild && !host.contains(document.body.lastElementChild) ? '' : '');
    // Portaled surfaces (the ui/Menu panel) live outside the host — append them so the
    // serialized page carries the open menu exactly as the DOM had it.
    const portals = Array.from(document.body.children).filter((el) => el !== host && !el.matches('script, style'));
    const out = host.innerHTML + portals.map((el) => el.outerHTML).join('');
    act(() => root.unmount());
    host.remove();
    portals.forEach((el) => el.remove());
    return out;
};

const page = (title: string, bodyHtml: string, theme: 'dark' | 'light') => `<!doctype html>
<html lang="en" class="${theme === 'dark' ? 'dark' : ''}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="stylesheet" href="./modern-preview.css">
<style>html,body{margin:0;height:100%;} body{background:rgb(var(--mw-base));overflow:hidden} .app-skin-atrium{height:100%;display:block;}</style>
</head>
<body class="${theme === 'dark' ? 'dark' : ''}">
<div class="app-skin-atrium">${bodyHtml}</div>
</body></html>`;

// CI's vitest job runs WITHOUT a build (the same contract as the Help Center
// preview harness and the Playwright visual spec): skip honestly there; run
// `npm run build` locally first to produce the screenshots.
const CSS_DIR = join(process.cwd(), 'dist', 'assets');
const HAS_BUILD = existsSync(CSS_DIR) && readdirSync(CSS_DIR).some((f) => f.endsWith('.css'));

describe('Modern Workspace — Properties → Units visual harness', () => {
    (HAS_BUILD ? it : it.skip)('writes renderable dark + light HTML for the Units workspace next to the built CSS', () => {
        const outDir = '/tmp/render';
        mkdirSync(outDir, { recursive: true });
        // The built stylesheets from `npm run build` (Vite may split CSS across
        // chunk files — the design-system round split the app sheet from the
        // shell's small `main-*.css`). Concatenate every dist CSS asset so the
        // preview paints exactly what production ships.
        const cssDir = CSS_DIR;
        const cssFiles = readdirSync(cssDir).filter((f) => f.endsWith('.css'));
        expect(cssFiles.length, 'run `npm run build` first').toBeGreaterThan(0);
        writeFileSync(join(outDir, 'modern-preview.css'), cssFiles.map((f) => readFileSync(join(cssDir, f), 'utf8')).join('\n'), 'utf8');

        // CoreContext is consulted during render through the mock above; the
        // master list needs the property rows, so re-mock its return for the
        // static pass by patching the module mock's closure via globalThis.
        const html = shellHtml();
        writeFileSync(join(outDir, 'units-markup.html'), html, 'utf8');
        expect(html).toContain('data-mw');
        expect(html).toContain('Properties');
        expect(html).toContain('Add Unit');
        const text = html.replace(/<!-- -->/g, '');
        // counts === rows: the All chip carries exactly the number of rendered rows.
        const rowCount = (html.match(/<tr[^>]*data-unit-id=/g) || []).length;
        expect(rowCount).toBeGreaterThanOrEqual(12);
        expect(text).toContain(`All (${rowCount})`);
        expect(text).toContain('Action (');
        expect(text).toContain('Arrears (');
        expect(text).toContain('Expiring (');
        expect(text).toContain('data-testid="units-console"');
        expect(text).toContain('Block A, 1-Bed Apartment 1');
        expect(text).toContain('Ends ');
        expect(text).toContain('Open application launcher');
        writeFileSync(join(outDir, 'units-dark.html'), page('PracticePro Atrium — Palm Grove Court — Units (dark)', html, 'dark'), 'utf8');
        const expandedHtml = shellHtml('expand');
        // The clicked row is expanded and its band follows it inline.
        expect(expandedHtml).toContain('aria-expanded="true"');
        expect(expandedHtml).toMatch(/aria-expanded="true"[\s\S]{0,6000}?Tenancy &amp; Occupancy/);
        writeFileSync(join(outDir, 'units-dark-expanded.html'), page('PracticePro Atrium — Palm Grove Court — Units (expanded)', expandedHtml, 'dark'), 'utf8');
        const menuHtml = shellHtml('menu');
        expect(menuHtml).toContain('role="menu"');
        expect(menuHtml).toContain('Demand Notice');
        writeFileSync(join(outDir, 'units-dark-menu.html'), page('PracticePro Atrium — Palm Grove Court — Units (action menu)', menuHtml, 'dark'), 'utf8');
        writeFileSync(join(outDir, 'units-light.html'), page('PracticePro Atrium — Palm Grove Court — Units (light)', html, 'light'), 'utf8');
        writeFileSync(join(outDir, 'units-markup.html'), html, 'utf8');
        expect(existsSync(join(outDir, 'units-dark.html'))).toBe(true);
    });
});

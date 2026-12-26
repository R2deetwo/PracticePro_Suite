// @vitest-environment jsdom
/**
 * modernWorkspaceMasterDetail.test.tsx — MODERN WORKSPACE MASTER-DETAIL
 * STANDARDISATION (Stitch design, palm_grove_court_units.html).
 *
 * Pins the contract the owner specified, in the order of the Phase 7 test
 * list:
 *   1–3  Modern mode renders NO hamburger; Classic keeps it; the App Tray
 *         opens the real launcher (shared launcherState store).
 *   4–6  Workspace switching still works; Recent / All Applications stay
 *         product-scoped; browser-style tabs navigate and restore.
 *   7–8  296px master/detail selection + entity tabs map to existing views.
 *   9–11 Chips show REAL counts; each filter returns the right rows; search
 *         and grouping compose with filters (counts === rows, same engine).
 *  12–15 `/` focuses search · ↑/↓ cursor · Enter expands inline · Esc
 *         priority (typing → search → collapse; menus own the keyboard).
 *  16–17 Every row action invokes its real handler; Remove archives safely.
 *  18–20 Light/dark token parity; Atrium + Vega render without accent
 *         leakage; responsive layouts at desktop and mobile widths.
 *
 * The Units harness mocks ONLY the contexts and the two heavy leaf surfaces
 * (UnitDetailBand, UnitsCardsView, SoftGateModal) — the console, toolbar,
 * health table, row cells, action menu and the unit-health engine are the
 * REAL modules, so the counts, filters and keyboard contract are exercised
 * as shipped.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const h = React.createElement;
// React 18 act() contract: the jsdom harness is an act environment.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

// ── Hoisted mocks ─────────────────────────────────────────────────────────
const { openModal, addToast, navigateTo, updateItem, addUnit } = vi.hoisted(() => ({
    openModal: vi.fn(),
    addToast: vi.fn(),
    navigateTo: vi.fn(),
    updateItem: vi.fn(async () => undefined),
    addUnit: vi.fn(async () => undefined),
}));

vi.mock('../../src/contexts/UIContext', () => ({ useUI: () => ({ openModal, addToast, navigateTo }) }));
vi.mock('../../src/contexts/DataContext', () => ({
    useDataActions: () => ({ updateItem, addUnit }),
    useDataState: () => ({ appState: { firmDetails: {}, properties: [] } }),
}));
vi.mock('../../src/components/modals/SoftGateModal', () => ({ default: () => null }));
vi.mock('../../src/components/details/units/UnitDetailBand', () => ({
    default: (props: any) => h('div', { 'data-testid': 'band-stub', 'data-band-unit': props.entry.unit.id }),
}));
vi.mock('../../src/components/details/units/UnitsCardsView', () => ({ default: () => null }));

import {
    AppTrayLauncher, EntityTabBar, UnifiedFilterToolbar, HealthDataTable, Button,
} from '../../src/components/ui';
import { WorkspaceSwitcher } from '../../src/components/workspace/WorkspaceSwitcher';
import { WorkspaceTabBar } from '../../src/workspace/WorkspaceTabBar';
import { ModernWorkspaceShell } from '../../src/workspace/ModernWorkspaceShell';
import { AppLauncher } from '../../src/workspace/AppLauncher';
import { MasterDetailSplit, SplitMasterDetail, clampMasterWidth } from '../../src/components/layout/SplitMasterDetail';
import { getLauncherOpen, setLauncherOpen, useLauncherOpen } from '../../src/workspace/launcherState';
import { resolveWorkspaceApps } from '../../src/workspace/appRegistry';
import UnitsConsole from '../../src/components/details/units/UnitsConsole';
import { deriveUnitHealth, ATTENTION_SEVERITY_ORDER, matchesAttentionCategory } from '../../src/components/details/units/useUnitHealth';
import type { Property } from '../../src/types';

// ── Mount helpers ─────────────────────────────────────────────────────────
let root: Root | null = null;
let container: HTMLDivElement | null = null;
const mount = (element: React.ReactElement) => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root!.render(element); });
    return container;
};
afterEach(() => {
    act(() => { root?.unmount(); });
    container?.remove();
    root = null; container = null;
    setLauncherOpen(false);
    document.body.innerHTML = '';
});
beforeEach(() => {
    openModal.mockReset(); addToast.mockReset(); navigateTo.mockReset();
    updateItem.mockReset(); addUnit.mockReset();
});

const click = async (el: Element | null | undefined) => {
    expect(el, 'element to click').toBeTruthy();
    await act(async () => { (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
};
/** Type into a controlled input the way a user does: through the prototype
 *  value setter (React's instance tracker would otherwise swallow the change). */
const typeInto = (input: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
});
const key = async (init: KeyboardEventInit, target: EventTarget = window) => {
    await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init })); });
};

// ═══════════════════════════════════════════════════════════════════════════
// 1–3 · Modern vs Classic header + App Tray
// ═══════════════════════════════════════════════════════════════════════════
describe('Modern Workspace chrome — Modern vs Classic', () => {
    const header = read('src/components/Header.tsx');

    it('1 · Modern mode does NOT render the hamburger — the collapse control is gated on the real mode state', () => {
        expect(header).toContain("const isModern = mode === 'modern';");
        // The hamburger sits in the Classic branch of a ternary whose Modern branch renders the switcher + tray.
        const modernBranch = header.slice(header.indexOf('{isModern ? ('), header.indexOf(') : (\n                        /* CLASSIC keeps its hamburger'));
        expect(modernBranch).toContain('WorkspaceSwitcher variant="header"');
        expect(modernBranch).toContain('<AppTrayLauncher');
        expect(modernBranch).not.toContain('Toggle sidebar');
        expect(header.match(/aria-label="Toggle sidebar"/g)?.length).toBe(1);
        // Never viewport-driven: no width class gates the collapse control.
        expect(header).not.toMatch(/md:[^'"]*Toggle sidebar/);
    });

    it('2 · Classic mode retains the sidebar-collapse control', () => {
        expect(header).toContain(') : (\n                        /* CLASSIC keeps its hamburger / sidebar-collapse control. */');
        expect(header).toContain('<button onClick={toggleSidebarRetraction} aria-label="Toggle sidebar"');
        // The Classic shell is untouched: Sidebar + BottomNav still render on the Classic path.
        const app = read('src/components/App.tsx');
        expect(app).toContain('<Sidebar currentView={view} setView={navigateTo} currentUser={currentUser} />');
    });

    it('3 · The four-square App Tray opens and closes the REAL launcher through the one launcherState store', () => {
        expect(getLauncherOpen()).toBe(false);
        const TrayHost: React.FC = () => {
            const [open, setOpen] = useLauncherOpen();
            return h(AppTrayLauncher, { open, onToggle: () => setOpen(!open) });
        };
        mount(h(TrayHost));
        const tray = container!.querySelector('button[aria-label="Open application launcher"]') as HTMLButtonElement;
        expect(tray).toBeTruthy();
        expect(tray.getAttribute('aria-expanded')).toBe('false');
        expect(tray.className).toContain('rounded-mw');
        return click(tray).then(() => {
            expect(getLauncherOpen()).toBe(true);
            const closeLabelled = container!.querySelector('button[aria-label="Close application launcher"]') as HTMLButtonElement;
            expect(closeLabelled.getAttribute('aria-expanded')).toBe('true');
            return click(closeLabelled).then(() => expect(getLauncherOpen()).toBe(false));
        });
    });

    it('3b · The shell mounts its AppLauncher overlay when the shared store is open', () => {
        const apps = resolveWorkspaceApps({ isLegal: true, hasPropertyFeatures: true, isHighTier: true } as any);
        setLauncherOpen(true);
        const html = renderToStaticMarkup(
            h(ModernWorkspaceShell, {
                children: h('div', null, 'x'), apps, currentView: 'matters', navigateTo: () => undefined,
                currentUser: { id: 'u1' }, contactsLabel: 'Clients', resolveRecordTitle: () => undefined,
                describeRecord: () => null,
            } as any)
        );
        expect(html).toContain('aria-label="Application launcher"');
        // The retired icon rail is gone; the root carries the MW token scope.
        expect(html).toContain('data-mw');
        expect(html).not.toContain('Browse all applications');
        expect(html).toContain('aria-label="Open application launcher"'); // phone app bar keeps its launcher
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 4–6 · Switching, launcher sections, tabs
// ═══════════════════════════════════════════════════════════════════════════
vi.mock('convex/react', () => ({ useMutation: () => vi.fn() }));
vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: () => ({ bearerToken: null }) }));
vi.mock('../../src/contexts/CoreContext', () => ({
    useCoreState: () => ({ coreState: { firmDetails: { id: 'f1', name: 'Ade & Partners', logoUrl: null } } }),
}));
vi.mock('../../src/contexts/ProductContext', () => ({ useProduct: () => ({ isProperty: false, isUnified: false }) }));

describe('Switching, launcher sections and tabs', () => {
    it('4 · The header moniker IS the existing workspace switcher (header variant), never static text', () => {
        const html = renderToStaticMarkup(h(WorkspaceSwitcher, { variant: 'header', currentUser: { id: 'u1', email: 'a@b.ng' } }));
        expect(html).toContain('aria-label="Ade &amp; Partners — switch workspace"');
        expect(html).toContain('aria-haspopup="menu"');
        expect(html).toContain('AD');
        expect(html).toContain('bg-mw-accent');
        expect(read('src/components/Header.tsx')).toContain('<WorkspaceSwitcher variant="header" currentUser={currentUser} />');
    });

    it('5 · Recent and All Applications stay product-scoped in the launcher', () => {
        const apps = resolveWorkspaceApps({ isLegal: true, hasPropertyFeatures: true, isHighTier: true, canUseFinancials: true } as any);
        const html = renderToStaticMarkup(
            h(AppLauncher, {
                isOpen: true, onClose: () => undefined, apps, pinnedIds: ['matters'],
                recentIds: ['documents', 'tasks'], onTogglePin: () => undefined, onOpen: () => undefined,
            })
        );
        for (const section of ['Pinned applications', 'Recently used applications', 'All applications']) expect(html).toContain(section);
        expect(html).toContain('Open Matters');
        expect(html).toContain('Open Tasks');
        // Every visible app appears in All applications — nothing can look missing.
        const visible = apps.filter(a => !a.hidden);
        for (const app of visible) expect(html).toContain(`Open ${app.label}`);
    });

    it('6 · Browser-style tabs navigate, restore and close — active tab carries the accent underline', () => {
        const tabs = [
            { key: 'matters:root', appId: 'matters', view: 'matters', recordId: null, title: 'Matters', isPinned: false },
            { key: 'matters:m1', appId: 'matters', view: 'matterDetail', recordId: 'm1', title: 'Chukwu v. Ade', isPinned: false },
        ] as any;
        const onActivate = vi.fn(); const onClose = vi.fn(); const onTogglePin = vi.fn();
        mount(h(WorkspaceTabBar, { tabs, activeKey: 'matters:m1', closedTabs: [], onActivate, onClose, onTogglePin, onMove: () => undefined, onReopen: () => undefined }));
        const tabButtons = container!.querySelectorAll('[role="tab"]');
        expect(tabButtons.length).toBe(2);
        expect(tabButtons[1].getAttribute('aria-selected')).toBe('true');
        // Active tab wears the MW accent underline; inactive tabs are restrained.
        const active = tabButtons[1].closest('div') as HTMLElement;
        expect(active.className).toContain('border-b-mw-accent');
        expect(active.className).toContain('bg-mw-accent-container/60');
        expect((tabButtons[0].closest('div') as HTMLElement).className).toContain('text-mw-fg-muted');
        return click(tabButtons[0]).then(() => {
            expect(onActivate).toHaveBeenCalledWith(tabs[0]);
            return click(container!.querySelector('[aria-label="Close Chukwu v. Ade tab"]')).then(() => expect(onClose).toHaveBeenCalledWith('matters:m1'));
        });
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 7–8 · Master/detail + entity tabs
// ═══════════════════════════════════════════════════════════════════════════
describe('Master/detail and entity tabs', () => {
    it('7 · Properties uses the one split primitive at 296px (resizable, within bounds) with the MW appearance', () => {
        const app = read('src/components/App.tsx');
        expect(app).toContain('<MasterDetailSplit');
        expect(app).toContain('appearance="workspace"');
        expect(app).toContain('defaultMaster={296}');
        expect(app).toContain('minMaster={260}');
        expect(app).toContain('maxMaster={560}');
        expect(clampMasterWidth(296, 1440, 260, 560, 420)).toBe(296);
        expect(clampMasterWidth(100, 1440, 260, 560, 420)).toBe(260);   // never narrower than min
        expect(clampMasterWidth(900, 1440, 260, 560, 420)).toBeLessThanOrEqual(560); // never wider than max / 60%
        expect(clampMasterWidth(400, 320, 260, 560, 420)).toBe(260);    // degenerate narrow container: min(min, container)
        // The alias IS the existing primitive — no second architecture.
        expect(MasterDetailSplit).toBe(SplitMasterDetail);
        const html = renderToStaticMarkup(
            h(MasterDetailSplit, { sidebarContent: h('div', null, 'list'), detailContent: h('div', null, 'detail'), isDetailVisible: true, onCloseDetail: () => undefined, title: 't', resizable: true, storageKey: 'x', appearance: 'workspace' } as any)
        );
        expect(html).toContain('bg-mw-surface-1');
        expect(html).toContain('border-mw-line');
        expect(html).toContain('aria-label="Resize list pane"');
    });

    it('8 · Property entity tabs map to the existing tab values and handlers', () => {
        const onChange = vi.fn();
        const tabs = [
            { id: 'summary', label: 'Summary' },
            { id: 'units', label: 'Units', hidden: true },
            { id: 'notices', label: 'Notice Board' },
            { id: 'financials', label: 'Finance' },
            { id: 'relationships', label: 'Use Relationships' },
            { id: 'tracking', label: 'Activity & Tracking' },
        ];
        mount(h(EntityTabBar, { tabs, activeId: 'notices', onChange, ariaLabel: 'Property sections' }));
        const rendered = Array.from(container!.querySelectorAll<HTMLElement>('[role="tab"]'));
        expect(rendered.length).toBe(5); // hidden tab never renders
        expect(rendered[0].textContent).toContain('Summary');
        expect(rendered[1].getAttribute('aria-selected')).toBe('true');
        expect(rendered[1].className).toContain('border-mw-accent');
        // Roving tabindex + arrow navigation selects the next tab.
        expect(rendered[1].tabIndex).toBe(0);
        expect(rendered[0].tabIndex).toBe(-1);
        return key({ key: 'ArrowRight' }, rendered[1]).then(() => {
            expect(onChange).toHaveBeenCalledWith('financials');
            const pdv = read('src/components/details/PropertyDetailView.tsx');
            for (const id of ['summary', 'units', 'notices', 'financials', 'relationships', 'tracking']) expect(pdv).toContain(`id: '${id}'`);
            expect(pdv).toContain("onChange={(id) => setActiveTab(id as PropertyTab)}");
            expect(pdv).toContain('hidden: !(isLeased || hasMultipleUnits)');
        });
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 9–17 · Atrium Units — chips, filters, search, keyboard, row actions
// ═══════════════════════════════════════════════════════════════════════════
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const ago = (days: number) => iso(new Date(Date.now() - days * DAY));
const ahead = (days: number) => iso(new Date(Date.now() + days * DAY));

const unit = (id: string, extra: Partial<Property> & Record<string, any>): Property => ({
    id, unitName: id, name: id, propertyType: 'flat', status: 'Occupied',
    rentalDetails: {
        unitName: id, rentAmount: 0, rentFrequency: 'Annually', leaseStart: '', leaseEnd: '',
        tenantName: '', tenantPhone: '', tenantEmail: '', serviceCharge: 0, serviceChargeAmount: 0,
        serviceChargeStatus: 'UNPAID', legalFee: 0, agencyFee: 0, cautionDeposit: 0,
    },
    ...extra,
} as unknown as Property);

const property = {
    id: 'p1', address: '1 Palm Grove Avenue', propertyType: 'flat', status: 'Occupied',
    rentCollectionMode: 'Full (Collect Rent)', units: [],
} as unknown as Property;

// Fixtures — each derived by the REAL engine at test time.
const OVERDUE = unit('overdue', { rentalDetails: { unitName: 'overdue', rentAmount: 2_400_000, rentFrequency: 'Annually', leaseStart: '2025-01-10', leaseEnd: '2025-12-31', tenantName: 'Aisha Chukwu', tenantPhone: '0803', tenantEmail: '' } });
const EXPIRING = unit('expiring', { rentalDetails: { unitName: 'expiring', rentAmount: 1_200_000, rentFrequency: 'Annually', leaseStart: ago(330), leaseEnd: ahead(35), tenantName: 'Obinna Afolayan', tenantPhone: '0805', tenantEmail: '' } as any, rentPaymentHistory: [{ periodStart: ago(330), amount: 1_200_000, paidDate: ago(329) }] as any });
const HEALTHY = unit('healthy', { rentalDetails: { unitName: 'healthy', rentAmount: 1_000_000, rentFrequency: 'Annually', leaseStart: ago(30), leaseEnd: ahead(335), tenantName: 'Tunde Bakare', tenantPhone: '0807', tenantEmail: '' } as any, rentPaymentHistory: [{ periodStart: ago(30), amount: 1_000_000, paidDate: ago(29) }] as any });
const VACANT = unit('vacant', { status: 'Vacant' } as any);
const ALL = [OVERDUE, EXPIRING, HEALTHY, VACANT];

const handlers = () => ({
    onCollectRent: vi.fn(), onCompose: vi.fn(), onEditUnit: vi.fn(), onDraftAction: vi.fn(),
    onQuitNoticeDrafted: vi.fn(), onMarkQuitNoticeServed: vi.fn(), onDraftSevenDayNotice: vi.fn(),
    onInitializeMatter: vi.fn(), onUpdateEvictionTracker: vi.fn(), canUseEviction: true,
});

const mountConsole = (opts: { search?: string; url?: string } = {}) => {
    window.history.replaceState(null, '', `/atrium/properties/p1${opts.url ?? ''}`);
    const hs = handlers();
    const onSelectUnit = vi.fn();
    // The console's expansion is CONTROLLED by its host (PropertyDetailView holds
    // selectedUnit) — the harness mirrors that contract so expansion can open.
    const Host: React.FC = () => {
    const [selectedUnit, setSelectedUnit] = React.useState<Property | null>(null);
    return h(UnitsConsole, {
        property, owner: null, allUnits: ALL, archivedUnits: [], tenancyUnits: [], tenancyStatus: undefined,
        ticketsByUnit: { overdue: [{ id: 't1', status: 'open', isStale: true }] }, contacts: [], firmId: 'f1',
        highlightTarget: null, selectedUnit, onSelectUnit: (u: Property | null) => { onSelectUnit(u); setSelectedUnit(u); }, deepLinkFilter: null,
        onCollectRent: hs.onCollectRent, onCompose: hs.onCompose, onEditUnit: hs.onEditUnit,
        onDraftAction: hs.onDraftAction, onQuitNoticeDrafted: hs.onQuitNoticeDrafted,
        onMarkQuitNoticeServed: hs.onMarkQuitNoticeServed, onDraftSevenDayNotice: hs.onDraftSevenDayNotice,
        onInitializeMatter: hs.onInitializeMatter, onUpdateEvictionTracker: hs.onUpdateEvictionTracker,
        canUseEviction: true,
    });
    };
    mount(h(Host));
    return { hs, onSelectUnit };
};

const chip = (label: string) => Array.from(container!.querySelectorAll<HTMLButtonElement>('[aria-label="Filter units by attention state"] button'))
    .find((b) => (b.textContent || '').trim().startsWith(label));
const visibleIds = () => Array.from(container!.querySelectorAll<HTMLTableRowElement>('tbody tr[data-health]')).map((r) => r.getAttribute('data-unit-id'));

describe('Atrium Units — toolbar chips, filters and search (counts === rows)', () => {
    it('9 · Chips show REAL counts derived from the same engine the rows use', () => {
        mountConsole();
        const healths = ALL.map((u) => deriveUnitHealth({ unit: u, property, includeRent: true, tickets: u.id === 'overdue' ? [{ id: 't1', status: 'open', isStale: true }] : [] }));
        const expected = {
            all: ALL.length,
            action: healths.filter((x) => x.level === 'action').length,
            arrears: healths.filter((x) => matchesAttentionCategory(x, 'arrears')).length,
            expiring: healths.filter((x) => matchesAttentionCategory(x, 'expiring')).length,
        };
        // The fixtures exercise every chip: expired-occupied (action + arrears), near-end lease (expiring), vacant (none).
        expect(expected.action).toBeGreaterThanOrEqual(1);
        expect(expected.arrears).toBeGreaterThanOrEqual(1);
        expect(expected.expiring).toBeGreaterThanOrEqual(1);
        expect(healths.find((x) => x.dimensions.occupancy === 'vacant')!.level).toBe('none');
        const text = (l: string) => (chip(l)?.textContent || '').replace(/\s+/g, '');
        expect(text('All')).toBe(`All(${expected.all})`);
        expect(text('Action')).toBe(`Action(${expected.action})`);
        expect(text('Arrears')).toBe(`Arrears(${expected.arrears})`);
        expect(text('Expiring')).toBe(`Expiring(${expected.expiring})`);
        expect(chip('All')?.getAttribute('aria-pressed')).toBe('true');
        // Missing information is never confirmed arrears: the vacant unit has no billing story and is not in the arrears count.
        expect(matchesAttentionCategory(healths[3], 'arrears')).toBe(false);
    });

    it('10 · Each filter returns exactly the engine-predicted rows, and the active chip is visually distinct', async () => {
        mountConsole();
        const healthOf = Object.fromEntries(ALL.map((u) => [u.id, deriveUnitHealth({ unit: u, property, includeRent: true, tickets: u.id === 'overdue' ? [{ id: 't1', status: 'open', isStale: true }] : [] })]));
        const predict = (pred: (h: ReturnType<typeof deriveUnitHealth>) => boolean) => ALL.filter((u) => pred(healthOf[u.id])).map((u) => u.id);
        const cases: [string, (h: ReturnType<typeof deriveUnitHealth>) => boolean][] = [
            ['Action', (x) => x.level === 'action'],
            ['Arrears', (x) => matchesAttentionCategory(x, 'arrears')],
            ['Expiring', (x) => matchesAttentionCategory(x, 'expiring')],
        ];
        for (const [label, pred] of cases) {
            await click(chip(label));
            expect(visibleIds().sort()).toEqual(predict(pred).sort());
            expect(chip(label)?.getAttribute('aria-pressed')).toBe('true');
            expect(chip(label)?.className).toContain('bg-mw-accent-container');
            expect(chip('All')?.getAttribute('aria-pressed')).toBe('false');
            // Attention-first ordering: the action-level row sorts first whenever it is in the slice.
            if (predict(pred).includes('overdue')) expect(visibleIds()[0]).toBe('overdue');
        }
        // Clicking the active chip again clears to All.
        await click(chip('Expiring'));
        expect(visibleIds().sort()).toEqual(ALL.map((u) => u.id).sort());
        expect(chip('All')?.getAttribute('aria-pressed')).toBe('true');
    });

    it('11 · Search and grouping compose with the active filter (a chip never discards the query)', async () => {
        mountConsole();
        await click(chip('Expiring'));
        expect(visibleIds()).toContain('expiring');
        expect(visibleIds()).not.toContain('overdue');
        // Group by health keeps the filter: the group header row names the slice.
        const groupSelect = container!.querySelector<HTMLSelectElement>('select[aria-label="Group units by"]')!;
        await act(async () => { groupSelect.value = 'health'; groupSelect.dispatchEvent(new Event('change', { bubbles: true })); });
        expect(container!.querySelector('tbody tr td[colSpan]')?.textContent).toContain('Watch');
        // Typing narrows within the filter; the chip stays active.
        const input = container!.querySelector<HTMLInputElement>('input[aria-label="Search units"]')!;
        await act(async () => { input.focus(); });
        await typeInto(input, 'obinna');
        expect(visibleIds()).toEqual(['expiring']);
        expect(chip('Expiring')?.getAttribute('aria-pressed')).toBe('true');
        // No-match stays inline inside the table frame — the console never jumps.
        await typeInto(input, 'zzz-no-match');
        expect(visibleIds()).toEqual([]);
        expect(container!.querySelector('[data-testid="units-no-match"]')?.textContent).toContain('the console stays put');
        expect(container!.querySelector('[data-testid="units-console"] table')).toBeTruthy();
        // Clear search restores the filtered slice.
        await click(Array.from(container!.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Clear search'));
        expect(visibleIds()).toEqual(['expiring']);
    });
});

describe('Atrium Units — keyboard interaction contract', () => {
    it('12 · `/` focuses AND selects the search input; typing guard holds', async () => {
        mountConsole();
        await key({ key: '/' });
        const input = container!.querySelector<HTMLInputElement>('input[aria-label="Search units"]')!;
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe('');
        // While typing, `/` is just a character — the handler must not hijack it.
        const before = document.activeElement;
        await key({ key: 'ArrowDown' }, input);
        expect(document.activeElement).toBe(before);
        const cursorRow = () => container!.querySelector<HTMLTableRowElement>('tbody tr[tabindex="0"]');
        expect(cursorRow()?.getAttribute('data-unit-id')).toBe('overdue'); // cursor starts at the top (attention-first)
    });

    it('13 · Arrow keys move the row cursor down and up (clamped at the ends)', async () => {
        mountConsole();
        const cursorId = () => container!.querySelector<HTMLTableRowElement>('tbody tr[tabindex="0"]')?.getAttribute('data-unit-id');
        expect(cursorId()).toBe('overdue');
        await key({ key: 'ArrowDown' }); expect(cursorId()).toBe('expiring');
        await key({ key: 'ArrowDown' }); expect(cursorId()).toBe('healthy');
        await key({ key: 'ArrowUp' }); expect(cursorId()).toBe('expiring');
        await key({ key: 'ArrowUp' }); expect(cursorId()).toBe('overdue');
        await key({ key: 'ArrowUp' }); expect(cursorId()).toBe('overdue'); // clamped at top
        // Exactly one roving tab stop exists.
        expect(container!.querySelectorAll('tbody tr[tabindex="0"]').length).toBe(1);
    });

    it('14 · Enter expands the cursor row inline (band spans the table) and collapses it again', async () => {
        const { onSelectUnit } = mountConsole();
        await key({ key: 'ArrowDown' }); // cursor → expiring
        await key({ key: 'Enter' });
        const band = container!.querySelector('[data-testid="band-stub"]') as HTMLElement | null;
        expect(band?.getAttribute('data-band-unit')).toBe('expiring');
        const detailRow = band!.closest('tr')!;
        expect((detailRow.firstElementChild as HTMLTableCellElement).colSpan).toBe(7); // 5 columns + dot + action
        expect(detailRow.querySelector('td')!.className).toContain('px-0');
        expect(container!.querySelector('tr[data-unit-id="expiring"]')?.getAttribute('aria-expanded')).toBe('true');
        expect(onSelectUnit).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'expiring' }));
        await key({ key: 'Enter' });
        expect(container!.querySelector('[data-testid="band-stub"]')).toBeNull();
        expect(onSelectUnit).toHaveBeenLastCalledWith(null);
    });

    it('15 · Escape follows the priority: typing → blur, search → clear, expanded row → collapse; menus own the keyboard', async () => {
        const { onSelectUnit } = mountConsole();
        const input = container!.querySelector<HTMLInputElement>('input[aria-label="Search units"]')!;
        await key({ key: 'Enter' }); // expand cursor row (overdue)
        expect(container!.querySelector('[data-testid="band-stub"]')).toBeTruthy();
        await act(async () => { input.focus(); });
        await typeInto(input, 'aisha');
        await key({ key: 'Escape' }, input);           // typing: blur only
        expect(input.value).toBe('aisha');
        expect(container!.querySelector('[data-testid="band-stub"]')).toBeTruthy();
        await key({ key: 'Escape' });                  // search: clear, row stays expanded
        expect(input.value).toBe('');
        expect(container!.querySelector('[data-testid="band-stub"]')).toBeTruthy();
        await key({ key: 'Escape' });                  // nothing typed/searched: collapse
        expect(container!.querySelector('[data-testid="band-stub"]')).toBeNull();
        expect(onSelectUnit).toHaveBeenLastCalledWith(null);
        // An open menu owns Esc/arrow keys: the console must not move the cursor or toggle rows behind it.
        const menuHost = document.createElement('div');
        menuHost.setAttribute('role', 'menu');
        document.body.appendChild(menuHost);
        try {
            const before = container!.querySelector('tbody tr[tabindex="0"]')?.getAttribute('data-unit-id');
            await key({ key: 'ArrowDown' });
            expect(container!.querySelector('tbody tr[tabindex="0"]')?.getAttribute('data-unit-id')).toBe(before);
            await key({ key: 'Enter' });
            expect(container!.querySelector('[data-testid="band-stub"]')).toBeNull();
        } finally {
            menuHost.remove();
        }
    });
});

describe('Atrium Units — row actions invoke their real handlers', () => {
    const openMenuFor = async (unitId: string) => {
        const trigger = container!.querySelector<HTMLButtonElement>(`tr[data-unit-id="${unitId}"] button[aria-haspopup="menu"]`);
        expect(trigger, `actions trigger for ${unitId}`).toBeTruthy();
        await click(trigger);
        const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
        expect(items.length).toBeGreaterThan(0);
        return items;
    };
    const item = (items: HTMLElement[], label: string) => items.find((i) => i.textContent?.trim() === label)!;

    it('16 · Receipt / Demand Notice / Message / Edit / Maintenance / Legal file / Remove all call the real handler', async () => {
        const { hs } = mountConsole();
        // Opening the menu must not toggle the row (the action cell is an event island).
        const items = await openMenuFor('healthy');
        expect(container!.querySelector('[data-testid="band-stub"]')).toBeNull();
        await click(item(items, 'Message'));
        expect(hs.onCompose).toHaveBeenCalledTimes(1);
        expect(hs.onCompose.mock.calls[0][0].id).toBe('healthy');
        expect(hs.onCompose.mock.calls[0][1].name).toBe('healthy');
        let next = await openMenuFor('healthy');
        await click(item(next, 'Edit'));
        expect(hs.onEditUnit).toHaveBeenCalledWith(expect.objectContaining({ id: 'healthy' }));
        next = await openMenuFor('healthy');
        await click(item(next, 'Maintenance'));
        // Maintenance = the existing status workflow (updateItem 'properties' → Maintenance) + toast.
        expect(updateItem).toHaveBeenCalledWith('properties', expect.objectContaining({ id: 'healthy', status: 'Maintenance' }), 'Property');
        expect(addToast).toHaveBeenCalledWith(expect.stringContaining('marked as Maintenance'), { type: 'success' });
        next = await openMenuFor('healthy');
        await click(item(next, 'Legal file'));
        expect(hs.onInitializeMatter).toHaveBeenCalledWith(expect.objectContaining({ id: 'healthy' }));
        next = await openMenuFor('healthy');
        await click(item(next, 'Receipt'));
        expect(hs.onCollectRent).toHaveBeenCalledWith(expect.objectContaining({ id: 'healthy' }), expect.objectContaining({ name: 'healthy' }));
        next = await openMenuFor('healthy');
        await click(item(next, 'Demand Notice'));
        expect(hs.onDraftAction).toHaveBeenCalledWith('Rent Demand Notice', 'Demand', expect.objectContaining({ id: 'healthy' }));
        // Share link only exists for vacant/listed units; Receipt/Demand require occupancy + rent collection.
        const vacantItems = await openMenuFor('vacant');
        expect(item(vacantItems, 'Share link')).toBeTruthy();
        expect(vacantItems.some((i) => i.textContent?.trim() === 'Receipt')).toBe(false);
    });

    it('17 · Remove archives safely — soft delete with ledger/legal history preserved, never destructive', async () => {
        const { hs } = mountConsole();
        const items = await openMenuFor('expiring');
        await click(item(items, 'Remove'));
        expect(openModal).toHaveBeenCalledWith('deleteConfirmation', 'expiring', expect.objectContaining({
            title: 'Remove Unit',
            confirmText: 'Archive Unit',
        }));
        const opts = openModal.mock.calls[0][2];
        expect(opts.message).toMatch(/archived/i);
        expect(opts.message).toMatch(/preserved/i);
        // Confirming runs the existing safe archive process: status 'Deleted' + timestamp through updateItem.
        await act(async () => { await opts.onConfirm(); });
        expect(updateItem).toHaveBeenCalledWith('properties', expect.objectContaining({ id: 'expiring', status: 'Deleted' }), 'Property');
        expect((updateItem.mock.calls as any[][])[0][1].deletedAt).toBeTruthy();
        expect(addToast).toHaveBeenCalledWith(expect.stringMatching(/archived.*preserved/i), { type: 'success' });
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 18–20 · Theming parity, accent isolation, responsive
// ═══════════════════════════════════════════════════════════════════════════
describe('Theming, accent isolation and responsiveness', () => {
    const css = read('src/index.css');
    const vars = (block: string) => new Set(Array.from(block.matchAll(/--mw-[a-z0-9-]+(?=:)/g)).map((m) => m[0]));

    it('18 · Every light Modern token has a dark counterpart (equal design quality in both themes)', () => {
        const lightStart = css.indexOf('[data-mw] {');
        const darkStart = css.indexOf('.dark [data-mw] {');
        const oledStart = css.indexOf('html.theme-oled [data-mw]');
        expect(lightStart).toBeGreaterThan(-1);
        expect(darkStart).toBeGreaterThan(lightStart);
        const light = vars(css.slice(lightStart, darkStart));
        const dark = vars(css.slice(darkStart, oledStart));
        const typeVars = new Set(['--mw-master-w', '--mw-control-h', '--mw-radius', '--mw-radius-lg', '--mw-gutter-xs', '--mw-gutter-sm', '--mw-gutter-md', '--mw-gutter-lg', '--mw-gutter-xl', '--mw-duration-state-change']);
        for (const v of light) if (!typeVars.has(v)) expect(dark.has(v), `dark twin for ${v}`).toBe(true);
        for (const v of dark) expect(light.has(v), `light twin for ${v}`).toBe(true);
        // The Stitch ladders, verbatim.
        const darkBlock = css.slice(darkStart, oledStart);
        expect(darkBlock).toContain('--mw-base: 17 19 21;');          // #111315
        expect(darkBlock).toContain('--mw-surface-1: 22 25 28;');     // #16191C
        expect(darkBlock).toContain('--mw-surface-2: 28 31 35;');    // #1C1F23
        expect(darkBlock).toContain('--mw-surface-3: 35 39 44;');     // #23272C
        expect(darkBlock).toContain('--mw-surface-4: 44 49 55;');     // #2C3137
        const lightBlock = css.slice(lightStart, darkStart);
        expect(lightBlock).toContain('--mw-base: 245 251 244;');      // #F5FBF4
        expect(lightBlock).toContain('--mw-surface-1: 255 255 255;'); // #FFFFFF
        expect(lightBlock).toContain('--mw-surface-2: 239 245 238;'); // #EFF5EE
        expect(lightBlock).toContain('--mw-surface-3: 233 240 232;'); // #E9F0E8
        // Text-safe status registers exist for light (the #26A46D trio is a fill colour, not body text).
        expect(lightBlock).toContain('--mw-success-text: 0 106 66;');
        expect(lightBlock).toContain('--mw-danger-text: 186 26 26;');
        // Self-hosted fonts only — no runtime font CDN.
        expect(css).toContain("@import '@fontsource/montserrat/700.css'");
        expect(css).toContain("@import '@fontsource/instrument-sans/400.css'");
        expect(css).toContain("@import '@fontsource/source-code-pro/500.css'");
        expect(read('index.html')).not.toMatch(/<link[^>]+fonts\.googleapis\.com\/css/);
    });

    it('19 · Shared components render both Atrium and Vega configurations with no accent leakage', () => {
        const tabs = [{ id: 'overview', label: 'Overview' }, { id: 'tasks', label: 'Tasks & Deadlines' }];
        const chips = [
            { key: 'urgent', label: 'Urgent / Court Soon', count: 2, selected: true, tone: 'danger' as const },
            { key: 'unbilled', label: 'Unbilled', count: 4, selected: false },
        ];
        const matterRows = [
            { id: 'm1', tone: 'danger' as const, cells: { ref: 'LPS/2026/114', client: 'Chukwu v. Ade' }, actions: h('span', null, '⋯') },
            { id: 'm2', tone: 'success' as const, cells: { ref: 'LPS/2026/115', client: 'Adebayo v. Zenith' }, expandedContent: h('div', null, 'detail'), expanded: true, onToggle: () => undefined },
        ];
        const columns = [{ key: 'ref', header: 'Reference' }, { key: 'client', header: 'Client' }];
        const search = { value: '', onChange: () => undefined, ariaLabel: 'Search matters' };
        const noop = () => undefined;
        const shared = [
            h('div', { className: 'app-skin-atrium' },
                h(EntityTabBar, { tabs, activeId: 'tasks', onChange: noop, ariaLabel: 'Matter sections' }),
                h(UnifiedFilterToolbar, { search, chips, onChip: noop, chipsAriaLabel: 'Filters', primaryAction: h(Button, { variant: 'primary', className: 'h-8 rounded-mw' }, 'New matter') }),
                h(HealthDataTable, { columns, rows: matterRows, ariaLabel: 'Matters' }),
            ),
            h('div', { className: 'app-skin-vega' },
                h(EntityTabBar, { tabs, activeId: 'overview', onChange: noop, ariaLabel: 'Matter sections' }),
            ),
        ];
        const html = renderToStaticMarkup(h('div', null, ...shared));
        // Same primitives, both skins — accent is resolved through the product skin, never hard-coded.
        expect(html).not.toMatch(/\b(text|bg|border)-(emerald|green|jade|atrium|vega|success)-\d/);
        expect(html).not.toContain('text-success');       // no Atrium success-as-accent in shared chrome
        expect(html).not.toContain('bg-brand-emerald');   // the Stitch brand tile is not a shared token
        // The product classes exist only on the harness wrappers — never inside a primitive.
        const primitiveHtml = renderToStaticMarkup(h(EntityTabBar, { tabs, activeId: 'overview', onChange: noop, ariaLabel: 'x' }));
        expect(primitiveHtml).not.toMatch(/app-skin|atrium|vega/i);
        for (const token of ['border-mw-accent', 'text-mw-accent-text', 'bg-mw-accent-container', 'bg-mw-surface-3', 'text-mw-fg-muted', 'border-mw-line']) expect(html).toContain(token);
        // The table: dot column, tabular numerals, danger tint on the urgent row, expansion spanning the width.
        expect(html).toContain('bg-mw-danger-container/15');
        expect(html).toContain('tabular-nums');
        expect(html).toContain('aria-expanded="true"');
        // The expansion row spans every column (static markup keeps React's attribute casing).
        expect(html).toMatch(/col[Ss]pan="4"/);
        expect(html).toContain('data-row-action');
        // No Atrium business logic in the shared kit ( Vega matters use the same components without copying units code).
        for (const file of ['src/components/ui/EntityTabBar.tsx', 'src/components/ui/UnifiedFilterToolbar.tsx', 'src/components/ui/HealthDataTable.tsx', 'src/components/ui/AppTrayLauncher.tsx']) {
            const src = read(file);
            // No Atrium domain logic leaks into the kit (comments may name example surfaces).
            // Code only — doc comments may NAME the domain engines they stay apart from.
            const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
            expect(code).not.toMatch(/useUnitHealth|deriveUnitHealth|UnitEntry|tenancyStatus|arrearsTokens|matchesAttentionCategory|unitRowCells|ATTENTION_SEVERITY_ORDER|\/details\//);
            expect(src).not.toContain('rounded-xl');
            expect(src).not.toMatch(/text-\[\d+px\]/);
            expect(src).not.toMatch(/z-\[\d+\]/);
        }
    });

    it('20 · Responsive layouts: the master list collapses on phones, the table scrolls horizontally, the app bar is phone-only', () => {
        const split = read('src/components/layout/SplitMasterDetail.tsx');
        expect(split).toContain("${isDetailVisible ? 'hidden md:flex' : 'flex w-full md:w-auto'}"); // phones: list OR detail
        expect(split).toContain("fixed inset-0 z-20");      // mobile detail takes the full viewport
        const table = read('src/components/ui/HealthDataTable.tsx');
        expect(table).toContain('overflow-x-auto');          // wide tables scroll, never overflow the pane
        expect(table).toContain('w-full');
        const shell = read('src/workspace/ModernWorkspaceShell.tsx');
        expect(shell).toContain('md:hidden');                // the phone app bar
        expect(shell).toContain('aria-label="Workspace app bar"');
        const toolbar = read('src/components/ui/UnifiedFilterToolbar.tsx');
        expect(toolbar).toContain('flex-wrap');             // chips wrap gracefully at narrow widths
        expect(toolbar).toContain('h-8');                   // 32px control height
        expect(toolbar).toContain('rounded-full');           // chips
        expect(toolbar).toContain('rounded-mw');             // search / select
        expect(toolbar).toContain('w-44');                  // compact search (Stitch w-44)
        const tailwind = read('tailwind.config.ts');
        for (const size of ['26px', '18px', '14px', '13px', '12px']) expect(tailwind).toContain(size);
        expect(tailwind).toContain("'headline-lg': ['26px', { lineHeight: '32px', letterSpacing: '-0.4px', fontWeight: '700' }]");
        expect(tailwind).toContain("'mono-sm':     ['12px', { lineHeight: '14px', letterSpacing: '0px',   fontWeight: '500' }]");
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// §4.1 declutter — retired chrome, legacy handling, health-table contract
// ═══════════════════════════════════════════════════════════════════════════
describe('Units workspace declutter and health-table contract', () => {
    it('4.1 · The instruction banner, CONSOLE/CARDS switch and red callout are gone from the default workspace (no CSS hiding)', () => {
        const console_ = mountConsole();
        expect(container!.querySelector('[data-testid="units-console"]')!.textContent).not.toContain('work-first console');
        expect(Array.from(container!.querySelectorAll('button')).some((b) => /^\s*(console|cards)\s*$/i.test(b.textContent || ''))).toBe(false);
        expect(container!.querySelector('input[type="checkbox"]')).toBeNull();
        const src = read('src/components/details/units/UnitsConsole.tsx');
        expect(src).not.toContain('INTRO_STORAGE_KEY');
        expect(src).not.toContain('showIntro');
        expect(src).not.toContain("localStorage.getItem('units_console_intro");
        expect(src).not.toContain('onViewChange={changeView}');
        expect(src).not.toContain("if (e.key === 'c' || e.key === 'C')");
        // Operational intelligence is re-homed, not deleted: the attention bar component survives for the legacy cards canvas.
        expect(src).toContain("import UnitsAttentionBar from './UnitsAttentionBar'");
        expect(src).toContain("view === 'cards' && !attentionDismissed && attention.affectedUnits > 0");
        // Keyboard help stays reachable through the existing modal.
        expect(src).toContain("openModal('keyboardShortcuts')");
    });

    it('4.1 · Legacy uview=cards still renders the cards canvas; a stale per-user Cards preference is never applied', () => {
        const src = read('src/components/details/units/UnitsConsole.tsx');
        expect(src).toContain("p.get('uview') === 'cards' ? 'cards' : 'console'");
        expect(src).not.toContain('defaultViewModes?.units');
        expect(src).not.toContain('persistedView');
        expect(src).not.toContain('handleUpdateUser');
        mountConsole({ url: '?uview=cards' });
        expect(window.location.search).toContain('uview=cards');
        expect(container!.querySelector('table')).toBeNull(); // cards canvas, no table
    });

    it('4.4–4.6 · Health dots derive from the engine, urgent rows carry the danger tint, tenancy ≠ occupancy, lease + arrears cells read from records', async () => {
        mountConsole();
        const row = (id: string) => container!.querySelector(`tr[data-unit-id="${id}"]`)!;
        expect(row('overdue').getAttribute('data-health')).toBe('danger');
        expect(row('overdue').getAttribute('data-urgent')).toBe('true');
        expect(row('overdue').className).toContain('bg-mw-danger-container/15');
        expect(row('expiring').getAttribute('data-health')).toBe('warning');
        expect(row('vacant').getAttribute('data-health')).toBe('neutral'); // missing information never earns green
        expect(row('vacant').querySelector('[role="img"]')?.getAttribute('aria-label')).toContain('occupancy only');
        // Occupancy and tenancy are two separate badges — never merged, never "Vacant" for an expired-occupied unit.
        const status = row('overdue').querySelectorAll('td')[2]!.textContent || '';
        expect(status).toMatch(/Occupied/i);
        expect(status).toMatch(/Lease expired/i);
        expect(row('expiring').querySelectorAll('td')[2]!.textContent).toMatch(/Expiring soon/i);
        // Lease cell: compact date + tabular term percentage; the expired row shows the overstayed cue.
        expect(row('expiring').querySelectorAll('td')[4]!.textContent).toMatch(/Ends .*• \d{2}%/);
        expect(row('overdue').querySelectorAll('td')[4]!.textContent).toMatch(/Ended .* \+\d+d/);
        // Arrears & Issues: the overdue row carries a recorded overdue token (red), the stale ticket shows as an operational issue.
        const issues = row('overdue').querySelectorAll('td')[5]!.textContent || '';
        expect(issues).toMatch(/RENT/i);
        expect(issues).toMatch(/1 ticket/);
        expect(row('overdue').querySelectorAll('td')[5]!.querySelector('.bg-mw-danger-container')).toBeTruthy();
        // Headers: the Stitch grammar, tabular numerals on value columns.
        const heads = Array.from(container!.querySelectorAll('th')).map((t) => t.textContent?.trim());
        expect(heads).toEqual(['•', 'Unit', 'Status', 'Resident', 'Lease', 'Arrears & Issues', 'Action']);
        expect(container!.querySelector('th[aria-sort="ascending"]')?.textContent).toBe('Arrears & Issues');
    });
});

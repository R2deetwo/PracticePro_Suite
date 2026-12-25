/**
 * Modern Workspace render harness (Round 2).
 *
 * Renders the REAL ModernWorkspaceShell and AppLauncher to static markup
 * with the context hooks mocked, so the chrome contract is pinned without
 * a Convex backend:
 *   - the rail exposes the launcher and pinned apps,
 *   - the tab bar lists the open apps with the active one selected,
 *   - the launcher shows pinned, recent and all-application sections and
 *     marks locked apps without hiding them.
 *
 * Run: npx vitest run tests/preview/modernWorkspaceRender.test.tsx
 */
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';

vi.mock('../../src/contexts/UIContext', () => ({
    useUI: () => ({ openModal: vi.fn() }),
}));

vi.mock('../../src/contexts/CoreContext', () => ({
    useCoreState: () => ({
        coreState: { firmDetails: { name: 'Ade & Partners', logoUrl: null } },
    }),
}));

vi.mock('../../src/contexts/ProductContext', () => ({
    useProduct: () => ({ isUnified: true, isProperty: false, isLegal: true, hasPropertyFeatures: true }),
}));

// The shell now renders the shared WorkspaceSwitcher, which reads the bearer
// session and owns two Convex mutations. Neither runs during a static render,
// so plain stubs keep this harness backend-free.
vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: () => ({ bearerToken: null }) }));
vi.mock('convex/react', () => ({ useMutation: () => vi.fn() }));

import { ModernWorkspaceShell } from '../../src/workspace/ModernWorkspaceShell';
import { AppLauncher } from '../../src/workspace/AppLauncher';
import { RecordSummaryPane, type RecordSummary } from '../../src/workspace/SplitViewPane';
import { resolveWorkspaceApps } from '../../src/workspace/appRegistry';

const FULL_ACCESS = {
    isLegal: true,
    hasPropertyFeatures: true,
    canViewBilling: true,
    canViewArchive: true,
    canUseFinancials: true,
    canUseReportGenerator: true,
    isHighTier: true,
    showAloaX: true,
};

const apps = resolveWorkspaceApps(FULL_ACCESS);

const SEEDED_TABS = [
    { key: 'dashboard:root', appId: 'dashboard', view: 'dashboard', recordId: null, title: 'Home', isPinned: false },
    { key: 'matters:root', appId: 'matters', view: 'matters', recordId: null, title: 'Matters', isPinned: false },
    { key: 'matters:m1', appId: 'matters', view: 'matterDetail', recordId: 'm1', title: 'Chukwu v. Ade & Ors', isPinned: false },
    { key: 'properties:p1', appId: 'properties', view: 'propertyDetail', recordId: 'p1', title: 'Ikorodu Gardens', isPinned: true },
];

beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem('practicepro_workspace_pinned_user_1', JSON.stringify(['matters']));
    window.localStorage.setItem('practicepro_workspace_recent_user_1', JSON.stringify(['billing']));
    window.localStorage.setItem('practicepro_workspace_tabs_user_1', JSON.stringify({
        v: 1,
        tabs: SEEDED_TABS,
        activeKey: 'matters:m1',
        closed: [
            { tab: { key: 'contacts:c7', appId: 'contacts', view: 'contactDetail', recordId: 'c7', title: 'Tunde Bakare', isPinned: false }, closedAt: 1 },
        ],
    }));
});
const currentUser = { id: 'user_1', firmId: 'firm_1', email: 'a@b.c', name: 'Adaeze Okafor' };

describe('ModernWorkspaceShell — chrome contract', () => {
    it('renders the launcher rail, record tabs, pin controls and the view content', () => {
        const html = renderToStaticMarkup(
            React.createElement(ModernWorkspaceShell, {
                children: React.createElement('div', null, 'VIEW CONTENT'),
                apps,
                currentView: 'matterDetail',
                selectedId: 'm1',
                resolveRecordTitle: (appId, recordId) => (appId === 'matters' && recordId === 'm1' ? 'Chukwu v. Ade & Ors' : undefined),
                navigateTo: () => undefined,
                currentUser,
                contactsLabel: 'Clients',
                header: React.createElement('header', null, 'HEADER'),
            })
        );

        // Header slot + content slot are both rendered by the shell.
        expect(html).toContain('HEADER');
        expect(html).toContain('VIEW CONTENT');
        // Rail: launcher control + firm mark.
        expect(html).toContain('Open application launcher');
        expect(html).toContain('AD');
        // Tab strip: root tab AND record tabs, the record selected.
        expect(html).toContain('role="tablist"');
        expect(html).toContain('Open Home');
        expect(html).toContain('Open Matters');
        expect(html).toContain('Open Chukwu v. Ade &amp; Ors');
        expect(html).toContain('Open Ikorodu Gardens');
        expect(html).toContain('aria-selected="true"');
        // Round 3 controls: per-tab close + pin, and the reopen affordance.
        expect(html).toContain('Close Chukwu v. Ade &amp; Ors tab');
        expect(html).toContain('Pin Home');
        expect(html).toContain('Unpin Ikorodu Gardens');
        // The ui/Menu panel renders on open — static markup pins the trigger.
        expect(html).toContain('Reopen closed tab (1 closed)');
        expect(html).toContain('aria-haspopup="menu"');
        // Drag-and-drop reordering is live on the strip, and the Round 4
        // compare-pane toggle is present in the tab bar.
        expect(html).toContain('draggable="true"');
        expect(html).toContain('aria-label="Open split pane"');
        // The launcher itself is closed until requested.
        expect(html).not.toContain('aria-label="Application launcher"');
    });

    it('labels the contacts tab with the product terminology', () => {
        // Static markup runs no effects, so the strip is seeded with the
        // contacts tab the way a live session would have it open.
        window.localStorage.setItem('practicepro_workspace_tabs_user_1', JSON.stringify({
            v: 1,
            tabs: [{ key: 'contacts:root', appId: 'contacts', view: 'contacts', recordId: null, title: 'Residents', isPinned: false }],
            activeKey: 'contacts:root',
            closed: [],
        }));
        const html = renderToStaticMarkup(
            React.createElement(ModernWorkspaceShell, {
                children: React.createElement('div', null, 'x'),
                apps,
                currentView: 'contacts',
                selectedId: null,
                navigateTo: () => undefined,
                currentUser,
                contactsLabel: 'Residents',
            })
        );
        expect(html).toContain('Open Residents');
        expect(html).toContain('Close Residents tab');
    });
});

describe('RecordSummaryPane — split compare contract', () => {
    const summary: RecordSummary = {
        title: 'Chukwu v. Ade & Ors',
        appLabel: 'Matters',
        rows: [['Reference', 'FCT/HC/23/2025'], ['Status', 'active'], ['Court', 'FCT High Court']],
    };

    it('renders the summary rows with swap and close controls', () => {
        const html = renderToStaticMarkup(
            React.createElement(RecordSummaryPane, {
                summary,
                ratio: 32,
                onRatioChange: () => undefined,
                onClose: () => undefined,
                onSwap: () => undefined,
            })
        );
        expect(html).toContain('Compare · Matters');
        expect(html).toContain('Chukwu v. Ade &amp; Ors');
        expect(html).toContain('Reference');
        expect(html).toContain('FCT/HC/23/2025');
        expect(html).toContain('Swap this record into the main view');
        expect(html).toContain('Close split pane');
        // Resize handle exposed to assistive tech.
        expect(html).toContain('aria-label="Resize split pane"');
    });

    it('shows an honest empty state when no second record is open', () => {
        const html = renderToStaticMarkup(
            React.createElement(RecordSummaryPane, {
                summary: null,
                ratio: 32,
                onRatioChange: () => undefined,
                onClose: () => undefined,
                onSwap: () => undefined,
            })
        );
        // The empty state is actionable: three working pickers + the drag hint.
        expect(html).toContain('Select from Open Tabs');
        expect(html).toContain('Browse / Search Documents');
        expect(html).toContain('Upload Comparison File');
        expect(html).toContain('Drag a tab here or pick a document.');
        expect(html).not.toContain('Swap this record into the main view');
    });
});

describe('AppLauncher — grid contract', () => {
    const baseProps = {
        isOpen: true,
        onClose: () => undefined,
        apps,
        pinnedIds: ['matters' as const],
        recentIds: ['billing' as const],
        onTogglePin: () => undefined,
        onOpen: () => undefined,
        labelOverrides: {},
    };

    it('shows pinned, recent and all-application sections', () => {
        const html = renderToStaticMarkup(React.createElement(AppLauncher, baseProps));
        expect(html).toContain('aria-label="Application launcher"');
        expect(html).toContain('Pinned');
        expect(html).toContain('Recent');
        expect(html).toContain('All applications');
        expect(html).toContain('Search applications');
        // Pinned card is rendered and marked as pinned.
        expect(html).toContain('Unpin Matters');
        // Recent card is rendered in its own section.
        expect(html).toContain('Open Financials');
    });

    it('keeps locked apps visible with an upgrade label', () => {
        const lockedApps = resolveWorkspaceApps({ ...FULL_ACCESS, canUseReportGenerator: false });
        const html = renderToStaticMarkup(
            React.createElement(AppLauncher, { ...baseProps, apps: lockedApps })
        );
        expect(html).toContain('Analytics — upgrade required');
        // Locked apps are not hidden from the grid.
        expect(html).toContain('Reports and practice analytics');
    });

    it('hides apps the firm is not entitled to', () => {
        const atriumOnly = resolveWorkspaceApps({ ...FULL_ACCESS, isLegal: false });
        const html = renderToStaticMarkup(
            React.createElement(AppLauncher, { ...baseProps, apps: atriumOnly })
        );
        expect(html).not.toContain('Legal matters and proceedings');
        expect(html).toContain('Estates, units and leases');
    });

    // SENTRY DISCOVERABILITY (owner authorization 2026-12-24): the card is
    // visible-locked on non-entitled Atrium/unified firms, OPEN when the
    // authoritative verdict entitles them, and ABSENT on pure Vega and while
    // the verdict is unresolved (see tests/unit/sentryLauncherCard.test.ts).
    it('surfaces the Sentry card locked, open, or absent per the product verdict', () => {
        const lockedApps = resolveWorkspaceApps({ ...FULL_ACCESS, firmProduct: 'atrium', sentryEntitled: false });
        const lockedHtml = renderToStaticMarkup(
            React.createElement(AppLauncher, { ...baseProps, apps: lockedApps })
        );
        expect(lockedHtml).toContain('Sentry — upgrade required');
        expect(lockedHtml).toContain('Gatehouse, visitor passes and security operations');

        const openApps = resolveWorkspaceApps({ ...FULL_ACCESS, firmProduct: 'atrium', sentryEntitled: true });
        const openHtml = renderToStaticMarkup(
            React.createElement(AppLauncher, { ...baseProps, apps: openApps })
        );
        expect(openHtml).toContain('Open Sentry');

        const vegaApps = resolveWorkspaceApps({ ...FULL_ACCESS, firmProduct: 'vega', sentryEntitled: true });
        const vegaHtml = renderToStaticMarkup(
            React.createElement(AppLauncher, { ...baseProps, apps: vegaApps })
        );
        expect(vegaHtml).not.toContain('Gatehouse, visitor passes');

        const unresolvedApps = resolveWorkspaceApps({ ...FULL_ACCESS });
        const unresolvedHtml = renderToStaticMarkup(
            React.createElement(AppLauncher, { ...baseProps, apps: unresolvedApps })
        );
        expect(unresolvedHtml).not.toContain('Gatehouse, visitor passes');
    });
});

describe('ModernWorkspaceShell — mobile app bar (Round 6)', () => {
    it('renders the phone app bar with the launcher and pinned/recent slots', () => {
        const html = renderToStaticMarkup(
            React.createElement(ModernWorkspaceShell, {
                children: React.createElement('div', null, 'VIEW CONTENT'),
                apps,
                currentView: 'matters',
                navigateTo: () => undefined,
                currentUser,
                contactsLabel: 'Clients',
            })
        );
        // The bar exists alongside the desktop rail (CSS picks one per viewport).
        expect(html).toContain('aria-label="Workspace app bar"');
        expect(html).toContain('md:hidden');
        // Launcher entry + seeded pinned app (matters) + seeded recent app (billing).
        expect(html).toContain('>Apps</span>');
        expect(html).toContain('aria-label="Open Matters"');
        expect(html).toContain('aria-label="Open Financials"');
        // The active app's slot is marked for assistive tech.
        expect(html).toContain('aria-current="page"');
    });

    it('keeps locked apps out of the bar slots', () => {
        const lockedApps = resolveWorkspaceApps({ ...FULL_ACCESS, canUseReportGenerator: false });
        const html = renderToStaticMarkup(
            React.createElement(ModernWorkspaceShell, {
                children: React.createElement('div', null, 'x'),
                apps: lockedApps,
                currentView: 'matters',
                navigateTo: () => undefined,
                currentUser,
                contactsLabel: 'Clients',
            })
        );
        // Analytics is locked → never a bar slot (the launcher owns upgrades).
        expect(html).not.toContain('aria-label="Open Analytics"');
    });
});

describe('Modern Workspace — visual harness', () => {
    it('writes renderable HTML for the shell and the launcher', () => {
        const outDir = '/tmp/render';
        // Lazy import to keep node:fs out of the assertion path.
        const fs = require('node:fs');
        fs.mkdirSync(outDir, { recursive: true });

        const shellHtml = renderToStaticMarkup(
            React.createElement('div', { className: 'h-screen bg-slate-50 dark:bg-zinc-900' },
                React.createElement(ModernWorkspaceShell, {
                    children: React.createElement('div', { className: 'p-8 text-slate-500' }, 'Workspace content area'),
                    apps,
                    currentView: 'matters',
                    navigateTo: () => undefined,
                    currentUser,
                    contactsLabel: 'Clients',
                    header: React.createElement('div', { className: 'flex h-14 items-center border-b border-slate-200 px-4 text-sm font-bold' }, 'HEADER'),
                })
            )
        );
        fs.writeFileSync(`${outDir}/modern-shell.html`, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="./modern-preview.css"></head><body class="bg-slate-50">${shellHtml}</body></html>`, 'utf8');

        const launcherHtml = renderToStaticMarkup(
            React.createElement(AppLauncher, {
                isOpen: true,
                onClose: () => undefined,
                apps,
                pinnedIds: ['matters'],
                recentIds: ['billing'],
                onTogglePin: () => undefined,
                onOpen: () => undefined,
                labelOverrides: {},
            })
        );
        fs.writeFileSync(`${outDir}/modern-launcher.html`, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="./modern-preview.css"></head><body class="bg-slate-50">${launcherHtml}</body></html>`, 'utf8');

        // Round 6: the same shell at phone width — open in a ~390px window
        // (or devtools responsive mode) to eyeball the mobile app bar, the
        // scrollable tab strip and the full-screen launcher chrome.
        fs.writeFileSync(`${outDir}/modern-mobile.html`, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="./modern-preview.css"></head><body class="bg-slate-50"><!-- PHONE CHECK (Round 6): view at <= 430px width. The icon rail hides, the bottom Workspace app bar shows. -->${shellHtml}</body></html>`, 'utf8');

        expect(fs.existsSync(`${outDir}/modern-shell.html`)).toBe(true);
        expect(fs.existsSync(`${outDir}/modern-launcher.html`)).toBe(true);
        expect(fs.existsSync(`${outDir}/modern-mobile.html`)).toBe(true);
    });
});

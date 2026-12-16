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

import { ModernWorkspaceShell } from '../../src/workspace/ModernWorkspaceShell';
import { AppLauncher } from '../../src/workspace/AppLauncher';
import { resolveWorkspaceApps } from '../../src/workspace/appRegistry';

const FULL_ACCESS = {
    isLegal: true,
    hasPropertyFeatures: true,
    canViewBilling: true,
    canViewArchive: true,
    canUseAdvancedBilling: true,
    canUseReportGenerator: true,
    isHighTier: true,
    showAloaX: true,
};

const apps = resolveWorkspaceApps(FULL_ACCESS);

beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem('practicepro_workspace_pinned_user_1', JSON.stringify(['matters']));
    window.localStorage.setItem('practicepro_workspace_recent_user_1', JSON.stringify(['billing']));
});
const currentUser = { id: 'user_1', firmId: 'firm_1', email: 'a@b.c', name: 'Adaeze Okafor' };

describe('ModernWorkspaceShell — chrome contract', () => {
    it('renders the launcher rail, pinned apps, tab strip and the view content', () => {
        const html = renderToStaticMarkup(
            React.createElement(ModernWorkspaceShell, {
                children: React.createElement('div', null, 'VIEW CONTENT'),
                apps,
                currentView: 'matters',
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
        // Tab strip: Home + Matters, Matters selected.
        expect(html).toContain('role="tablist"');
        expect(html).toContain('Open Home');
        expect(html).toContain('Open Matters');
        expect(html).toContain('aria-selected="true"');
        // The launcher itself is closed until requested.
        expect(html).not.toContain('aria-label="Application launcher"');
    });

    it('labels the contacts tab with the product terminology', () => {
        const html = renderToStaticMarkup(
            React.createElement(ModernWorkspaceShell, {
                children: React.createElement('div', null, 'x'),
                apps,
                currentView: 'contacts',
                navigateTo: () => undefined,
                currentUser,
                contactsLabel: 'Residents',
            })
        );
        expect(html).toContain('Residents');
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

        expect(fs.existsSync(`${outDir}/modern-shell.html`)).toBe(true);
        expect(fs.existsSync(`${outDir}/modern-launcher.html`)).toBe(true);
    });
});

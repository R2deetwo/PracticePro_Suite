// @vitest-environment jsdom
/**
 * Workspace tab model tests (Round 2).
 *
 * The tab strip must never own navigation: it opens an app by navigating,
 * and closing the active tab falls back to a neighbour (never a dead end).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useWorkspaceTabs } from '../../src/workspace/useWorkspaceTabs';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

type AppId = 'dashboard' | 'matters' | 'billing';

const roots: Root[] = [];
afterEach(() => {
    for (const root of roots.splice(0)) act(() => root.unmount());
    document.body.innerHTML = '';
});

const renderTabs = (initialActive: AppId | null) => {
    const navigateToApp = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);

    let latest: ReturnType<typeof useWorkspaceTabs> | undefined;
    let active = initialActive;
    const Probe: React.FC = () => {
        latest = useWorkspaceTabs({ activeAppId: active, navigateToApp });
        return null;
    };

    act(() => { root.render(React.createElement(Probe)); });

    return {
        get current() { return latest!; },
        navigateToApp,
        setActive(next: AppId | null) {
            active = next;
            act(() => { root.render(React.createElement(Probe)); });
        },
    };
};

describe('useWorkspaceTabs', () => {
    it('starts with a dashboard tab', () => {
        const { current } = renderTabs('dashboard');
        expect(current.openAppIds).toEqual(['dashboard']);
    });

    it('seeds the strip with the app the user landed on', () => {
        const { current } = renderTabs('matters');
        expect(current.openAppIds).toEqual(['dashboard', 'matters']);
    });

    it('adds the active app as a tab when navigation changes', () => {
        const tabs = renderTabs('dashboard');
        tabs.setActive('matters');
        expect(tabs.current.openAppIds).toEqual(['dashboard', 'matters']);
    });

    it('does not duplicate a tab when the same app stays active', () => {
        const tabs = renderTabs('dashboard');
        tabs.setActive('matters');
        tabs.setActive('matters');
        expect(tabs.current.openAppIds).toEqual(['dashboard', 'matters']);
    });

    it('opens a tab by navigating to the app', () => {
        const { current, navigateToApp } = renderTabs('dashboard');
        act(() => current.openTab('billing'));
        expect(navigateToApp).toHaveBeenCalledWith('billing');
    });

    it('closing a background tab keeps the active tab', () => {
        const tabs = renderTabs('dashboard');
        tabs.setActive('matters');
        act(() => tabs.current.closeTab('dashboard'));
        expect(tabs.current.openAppIds).toEqual(['matters']);
        expect(tabs.navigateToApp).not.toHaveBeenCalled();
    });

    it('closing the active tab falls back to the previous neighbour', () => {
        const tabs = renderTabs('dashboard');
        tabs.setActive('matters');
        tabs.setActive('billing');
        act(() => tabs.current.closeTab('billing'));
        expect(tabs.current.openAppIds).toEqual(['dashboard', 'matters']);
        expect(tabs.navigateToApp).toHaveBeenCalledWith('matters');
    });

    it('closing the last tab returns to the dashboard', () => {
        const { current, navigateToApp } = renderTabs('dashboard');
        act(() => current.closeTab('dashboard'));
        expect(current.openAppIds).toEqual(['dashboard']);
        expect(navigateToApp).toHaveBeenCalledWith('dashboard');
    });

    it('closing an unknown tab is a no-op', () => {
        const { current, navigateToApp } = renderTabs('dashboard');
        act(() => current.closeTab('billing'));
        expect(current.openAppIds).toEqual(['dashboard']);
        expect(navigateToApp).not.toHaveBeenCalled();
    });
});

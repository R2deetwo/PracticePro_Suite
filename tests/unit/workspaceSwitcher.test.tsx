/**
 * WorkspaceSwitcher — the shared workspace identity control.
 *
 * Root cause it fixes (owner brief 2026-12-20): the Classic Sidebar carried
 * the switcher inline while the Modern Workspace shell rendered a STATIC
 * monogram div — no click handler, no dropdown state — so Modern users could
 * not switch workspaces at all. The control now lives once, and both shells
 * render it.
 *
 * These tests pin:
 *  1. Classic / rail / mobile triggers are real buttons with the ARIA menu
 *     contract and the firm identity.
 *  2. Opening the menu fetches workspaces with the BEARER session attached
 *     (the R16 strict-identity rule that once emptied the list).
 *  3. The list shows the current workspace as Active and offers switching.
 *  4. Switching calls repairAccountConnection WITH the bearer session (the
 *     old Classic call omitted it and always failed under strict mode).
 *  5. Escape closes the menu.
 *  6. Server-side: the switching mutation only accepts a workspace the
 *     caller is already entitled to (creator / joined / current).
 */
// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const h = React.createElement;
const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', ...p), 'utf8');

// ── Mocks ────────────────────────────────────────────────────────────────
const { mutate, openModal, addToast } = vi.hoisted(() => ({
    mutate: vi.fn(),
    openModal: vi.fn(),
    addToast: vi.fn(),
}));

vi.mock('convex/react', () => ({ useMutation: () => mutate }));
vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: () => ({ bearerToken: 'bearer-123' }) }));
vi.mock('../../src/contexts/UIContext', () => ({ useUI: () => ({ openModal, addToast }) }));
vi.mock('../../src/contexts/CoreContext', () => ({
    useCoreState: () => ({ coreState: { firmDetails: { id: 'firm_1', name: 'Ade & Partners', logoUrl: null } } }),
}));
vi.mock('../../src/contexts/ProductContext', () => ({ useProduct: () => ({ isProperty: false, isUnified: false }) }));

import { WorkspaceSwitcher } from '../../src/components/workspace/WorkspaceSwitcher';

const currentUser = { id: 'user_1', firmId: 'firm_1', email: 'ada@example.ng', name: 'Adaeze Okafor' };

beforeEach(() => {
    mutate.mockReset();
    openModal.mockReset();
    addToast.mockReset();
});

describe('WorkspaceSwitcher — triggers', () => {
    it('Classic header is a real button with the firm name, product line and ARIA menu', () => {
        const html = renderToStaticMarkup(
            h(WorkspaceSwitcher, { variant: 'classic', currentUser })
        );
        expect(html).toContain('Ade &amp; Partners');
        expect(html).toContain('Vega OS');
        expect(html).toContain('aria-haspopup="menu"');
        expect(html).toContain('aria-expanded="false"');
        expect(html).not.toContain('Switch Workspace');
    });

    it('Classic retracted header still shows the monogram and never opens a menu', () => {
        const html = renderToStaticMarkup(
            h(WorkspaceSwitcher, { variant: 'classic', currentUser, retracted: true })
        );
        expect(html).toContain('AD');
        expect(html).not.toContain('Vega OS');
        expect(html).not.toContain('Switch Workspace');
    });

    it('Modern rail monogram is a button, labelled with the firm, with a dropdown indicator', () => {
        const html = renderToStaticMarkup(
            h(WorkspaceSwitcher, { variant: 'rail', currentUser })
        );
        expect(html).toContain('aria-label="Ade &amp; Partners — switch workspace"');
        expect(html).toContain('aria-expanded="false"');
        expect(html).toContain('title="Ade &amp; Partners"');
        expect(html).toContain('AD');
        // lucide chevron as the visible dropdown indicator
        expect(html).toContain('lucide-chevron-down');
    });

    it('Modern mobile monogram uses the same control', () => {
        const html = renderToStaticMarkup(
            h(WorkspaceSwitcher, { variant: 'mobile', currentUser })
        );
        expect(html).toContain('aria-label="Ade &amp; Partners — switch workspace"');
        expect(html).toContain('aria-expanded="false"');
    });

    it('disabled renders no switching affordance (no expanded state, no menu)', () => {
        const html = renderToStaticMarkup(
            h(WorkspaceSwitcher, { variant: 'rail', currentUser, disabled: true })
        );
        expect(html).toContain('aria-disabled="true"');
        expect(html).not.toContain('lucide-chevron-down');
        expect(html).not.toContain('Switch Workspace');
    });
});

describe('WorkspaceSwitcher — open, list, switch', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(async () => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        await act(async () => {
            root.render(h(WorkspaceSwitcher, { variant: 'classic', currentUser }));
        });
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
    });

    const click = async (el: Element) => {
        await act(async () => {
            el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
        });
    };

    it('fetches workspaces with the bearer session and lists the current workspace as Active', async () => {
        mutate.mockResolvedValue({
            availableFirms: [
                { id: 'firm_1', name: 'Ade & Partners', status: 'Linked', createdAt: 2 },
                { id: 'firm_2', name: 'Lagos Annex', status: 'Available', createdAt: 1 },
            ],
        });

        await click(container.querySelector('button')!);

        // diagnoseConnectivity must carry the bearer token (strict identity).
        expect(mutate).toHaveBeenCalledWith({
            email: 'ada@example.ng',
            sessionToken: 'bearer-123',
            userEmail: 'ada@example.ng',
        });

        const menu = container.querySelector('[role="menu"]');
        expect(menu).not.toBeNull();
        expect(menu!.textContent).toContain('Switch Workspace');
        expect(menu!.textContent).toContain('Ade & Partners');
        expect(menu!.textContent).toContain('Lagos Annex');
        expect(menu!.textContent).toContain('Active');
        expect(menu!.textContent).toContain('Connect New Workspace');

        // Active item is a checked menuitemradio and disabled (cannot re-select).
        const active = menu!.querySelector('[aria-checked="true"]') as HTMLButtonElement;
        expect(active).toBeTruthy();
        expect(active.disabled).toBe(true);
    });

    it('shows the empty state when no workspaces come back', async () => {
        mutate.mockResolvedValue({ availableFirms: [] });
        await click(container.querySelector('button')!);
        expect(container.querySelector('[role="menu"]')!.textContent)
            .toContain('No other workspaces found.');
    });

    it('switching calls repairAccountConnection with the bearer session and the target id', async () => {
        mutate.mockResolvedValue({
            availableFirms: [
                { id: 'firm_1', name: 'Ade & Partners', status: 'Linked', createdAt: 2 },
                { id: 'firm_2', name: 'Lagos Annex', status: 'Available', createdAt: 1 },
            ],
        });
        await click(container.querySelector('button')!);

        const menu = container.querySelector('[role="menu"]')!;
        const target = Array.from(menu.querySelectorAll('button')).find(
            (b) => b.textContent?.includes('Lagos Annex')
        )!;
        mutate.mockResolvedValue({ success: true, firmId: 'firm_2' });
        await click(target);

        const repairCall = mutate.mock.calls.find(([args]) => args?.targetFirmId);
        expect(repairCall?.[0]).toEqual({
            email: 'ada@example.ng',
            targetFirmId: 'firm_2',
            sessionToken: 'bearer-123',
        });
    });

    it('surfaces a rejected switch as a toast instead of failing silently', async () => {
        mutate.mockResolvedValue({
            availableFirms: [
                { id: 'firm_1', name: 'Ade & Partners', status: 'Linked', createdAt: 2 },
                { id: 'firm_2', name: 'Lagos Annex', status: 'Available', createdAt: 1 },
            ],
        });
        await click(container.querySelector('button')!);

        const menu = container.querySelector('[role="menu"]')!;
        const target = Array.from(menu.querySelectorAll('button')).find(
            (b) => b.textContent?.includes('Lagos Annex')
        )!;
        mutate.mockRejectedValue(new Error('Not authorised to switch to that workspace.'));
        await click(target);

        expect(addToast).toHaveBeenCalledWith(
            'Not authorised to switch to that workspace.',
            expect.objectContaining({ type: 'error' })
        );
    });

    it('Escape closes the menu', async () => {
        mutate.mockResolvedValue({ availableFirms: [{ id: 'firm_1', name: 'Ade & Partners', status: 'Linked' }] });
        await click(container.querySelector('button')!);
        expect(container.querySelector('[role="menu"]')).not.toBeNull();

        await act(async () => {
            document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        });
        expect(container.querySelector('[role="menu"]')).toBeNull();
    });
});

describe('workspace switching — single implementation and server-side entitlement', () => {
    it('both shells render the SAME switcher component', () => {
        expect(read('src/components/Sidebar.tsx')).toMatch(/<WorkspaceSwitcher/);
        expect(read('src/workspace/ModernWorkspaceShell.tsx')).toMatch(/<WorkspaceSwitcher/);
        // No second inline switcher left in either shell (the comment that
        // documents the extraction may still name the mutations).
        expect(read('src/components/Sidebar.tsx')).not.toMatch(/useMutation\(api\.myFunctions\.(repairAccountConnection|diagnoseConnectivity)/);
        expect(read('src/workspace/ModernWorkspaceShell.tsx')).not.toMatch(/useMutation\(api\.myFunctions\.(repairAccountConnection|diagnoseConnectivity)/);
    });

    it('the Modern shell no longer renders a static monogram', () => {
        const shell = read('src/workspace/ModernWorkspaceShell.tsx');
        expect(shell).not.toMatch(/aria-label=\{firmName\}/);
        expect(shell).not.toMatch(/title=\{firmName\}/);
    });

    it('repairAccountConnection only accepts an entitled workspace (creator / joined / current)', () => {
        const fn = read('convex/myFunctions.ts');
        expect(fn).toMatch(/code: 'NOT_AUTHORIZED'/);
        expect(fn).toMatch(/firm\.createdBy === user\._id/);
        expect(fn).toMatch(/joinedIds\.includes\(args\.targetFirmId\)/);
    });
});

/**
 * Accessible modal dismissal (brief §2.3, §7-D).
 *
 * The credit-note and follow-up modals had NO click-outside or Escape
 * dismissal, no focus handling, and nothing stopped a stray click from
 * abandoning an in-flight financial mutation.
 *
 * There is no testing-library in this repo, so the hook is exercised through
 * a small harness rendered into jsdom with react-dom/client.
 */
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { useModalDismiss } from '../../src/hooks/useModalDismiss';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const Harness: React.FC<{ busy?: boolean; onClose: () => void }> = ({ busy, onClose }) => {
    const { onBackdropClick, panelProps } = useModalDismiss({
        open: true,
        onClose,
        busy,
        ariaLabel: 'Credit note',
    });
    return (
        <div data-testid="backdrop" onClick={onBackdropClick}>
            <div data-testid="panel" {...panelProps}>
                <button data-testid="inside">inside</button>
            </div>
        </div>
    );
};

const mount = (busy: boolean, onClose: () => void) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root;
    act(() => { root = createRoot(container); root.render(<Harness busy={busy} onClose={onClose} />); });
    return { container, unmount: () => act(() => root.unmount()) };
};

const click = (el: Element) => {
    const event = new window.MouseEvent('click', { bubbles: true });
    act(() => { el.dispatchEvent(event); });
};

const escape = () => {
    const event = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    act(() => { document.dispatchEvent(event); });
};

describe('useModalDismiss', () => {
    let mounted: ReturnType<typeof mount> | null = null;
    afterEach(() => { mounted?.unmount(); mounted = null; document.body.innerHTML = ''; });

    it('closes on a backdrop click', () => {
        const onClose = vi.fn();
        mounted = mount(false, onClose);
        click(mounted.container.querySelector('[data-testid="backdrop"]')!);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does NOT close when the click starts inside the panel', () => {
        const onClose = vi.fn();
        mounted = mount(false, onClose);
        click(mounted.container.querySelector('[data-testid="inside"]')!);
        expect(onClose).not.toHaveBeenCalled();
    });

    it('closes on Escape', () => {
        const onClose = vi.fn();
        mounted = mount(false, onClose);
        escape();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('blocks dismissal while a financial mutation is processing', () => {
        const onClose = vi.fn();
        mounted = mount(true, onClose);
        escape();
        click(mounted.container.querySelector('[data-testid="backdrop"]')!);
        expect(onClose).not.toHaveBeenCalled();
    });

    it('marks the panel as a modal dialog for assistive tech', () => {
        mounted = mount(false, vi.fn());
        const panel = mounted.container.querySelector('[data-testid="panel"]')!;
        expect(panel.getAttribute('role')).toBe('dialog');
        expect(panel.getAttribute('aria-modal')).toBe('true');
        expect(panel.getAttribute('aria-label')).toBe('Credit note');
    });

    it('moves focus into the panel and restores it on close', async () => {
        const opener = document.createElement('button');
        document.body.appendChild(opener);
        opener.focus();
        mounted = mount(false, vi.fn());
        // Focus moves in on the next tick (the hook defers it past mount).
        await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
        const panel = mounted.container.querySelector('[data-testid="panel"]') as HTMLElement;
        expect(document.activeElement).toBeTruthy();
        expect(panel.contains(document.activeElement) || document.activeElement === panel).toBe(true);
        mounted.unmount();
        mounted = null;
        expect(document.activeElement).toBe(opener);
    });
});

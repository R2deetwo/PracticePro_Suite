/**
 * WAVE 4 (2026-12-26) — Attention Centre truncated-group contract.
 *
 * The overflow line at the bottom of an accordion group ("…and N more in
 * overdue invoices — see the related work area below for the full list.")
 * used to be plain text; the owner brief requires the OPPOSITE discipline:
 * only the "See the related work area below" phrase is clickable, it lands
 * on the group's real work area (with the dashboard's navigation contract —
 * right view, right tab/filter), and the rest of the sentence is inert text.
 *
 * These tests pin:
 *   1. exactly ONE interactive element in the overflow line — the phrase;
 *   2. clicking it hands the WHOLE group to the dashboard handler;
 *   3. without the handler (or for insight groups, which have no workspace)
 *      the phrase renders as plain text — no dead control;
 *   4. the visible rows still work: the row button carries the item's
 *      navigation (onOpen) and a money row offers Resolve.
 */
// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { AttentionCentre } from '../../src/components/dashboard/AttentionCentre';
import type { AttentionItem, AttentionFeed } from '../../src/utils/attentionCentre';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const invoiceItem = (id: string): AttentionItem => ({
    key: `invoice:${id}`,
    kind: 'invoice_overdue',
    title: `Invoice ${id}`,
    detail: '₦120,000 overdue — Flat 3, Horizon Plaza',
    recommendedAction: 'Record a payment or open a resolution',
    urgency: 'critical',
    operationalState: 'needs_attention',
    source: 'record',
    dueLabel: '12d overdue',
    record: { view: 'invoiceDetail', id },
} as unknown as AttentionItem);

const insightItem = (id: string): AttentionItem => ({
    key: `insight:${id}`,
    kind: 'insight',
    title: `Insight ${id}`,
    detail: 'Generated advice',
    recommendedAction: 'Review the suggestion',
    urgency: 'info',
    operationalState: 'upcoming',
    source: 'insight',
} as unknown as AttentionItem);

const feedWith = (items: AttentionItem[]): AttentionFeed => ({
    items,
    total: items.length,
    actionableTotal: items.length,
    counts: { critical: items.filter(i => i.urgency === 'critical').length, warning: 0, info: 0 },
    completedCount: 0,
} as unknown as AttentionFeed);

const mounts: Array<{ container: HTMLElement; unmount: () => void }> = [];
function render(node: React.ReactNode): HTMLElement {
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root!: Root;
    act(() => { root = createRoot(container); root.render(node); });
    mounts.push({ container, unmount: () => act(() => { root.unmount(); }) });
    return container;
}

/** Expand the accordion sections so the overflow line exists in the DOM. */
function expandAll(container: HTMLElement) {
    const triggers = Array.from(container.querySelectorAll('button')).filter(b =>
        /needs attention|overdue invoices|ai insights/i.test(b.textContent || ''));
    for (const t of triggers) {
        act(() => { t.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
    }
}

describe('Attention Centre — truncated group work-area link', () => {
    afterEach(() => {
        while (mounts.length) mounts.pop()!.unmount();
        document.body.innerHTML = '';
    });

    it('the overflow line makes ONLY the work-area phrase clickable and hands over the group', () => {
        const onOpenWorkArea = vi.fn();
        const items = Array.from({ length: 10 }, (_, i) => invoiceItem(`inv-${i}`));
        const container = render(
            <AttentionCentre feed={feedWith(items)} onOpen={vi.fn()} onOpenWorkArea={onOpenWorkArea} />,
        );
        expandAll(container);

        const line = container.textContent || '';
        expect(line).toContain('and 2 more in overdue invoices');
        expect(line).toContain('for the full list.');

        // Exactly ONE interactive element inside the overflow paragraph —
        // the phrase (rendered as a link anchor, never a padded control).
        const paragraphs = Array.from(container.querySelectorAll('p')).filter(p =>
            /more in overdue invoices/.test(p.textContent || ''));
        expect(paragraphs).toHaveLength(1);
        const p = paragraphs[0];
        const links = p.querySelectorAll('a, button');
        expect(links).toHaveLength(1);
        expect(links[0].textContent?.trim()).toBe('See the related work area below');

        // The sentence text OUTSIDE the button is inert — clicking the
        // paragraph's own text nodes must not trigger anything.
        const outsideText = (p.textContent || '').replace('See the related work area below', '');
        expect(outsideText).toContain('and 2 more');
        expect(outsideText).toContain('for the full list.');
        expect(onOpenWorkArea).not.toHaveBeenCalled();

        act(() => { links[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
        expect(onOpenWorkArea).toHaveBeenCalledTimes(1);
        const group = onOpenWorkArea.mock.calls[0][0];
        expect(group.key).toBe('invoice_overdue');
        expect(group.items).toHaveLength(10); // the WHOLE group, not the visible slice
    });

    it('without the handler the phrase is plain text — no dead control', () => {
        const items = Array.from({ length: 10 }, (_, i) => invoiceItem(`inv-${i}`));
        const container = render(<AttentionCentre feed={feedWith(items)} onOpen={vi.fn()} />);
        expandAll(container);
        const paragraphs = Array.from(container.querySelectorAll('p')).filter(p =>
            /more in overdue invoices/.test(p.textContent || ''));
        expect(paragraphs).toHaveLength(1);
        expect(paragraphs[0].querySelectorAll('button')).toHaveLength(0);
        expect(paragraphs[0].textContent).toContain('see the related work area below');
    });

    it('insight groups have no workspace — the phrase stays plain text even with a handler', () => {
        const onOpenWorkArea = vi.fn();
        const items = Array.from({ length: 10 }, (_, i) => insightItem(`ins-${i}`));
        const container = render(
            <AttentionCentre feed={feedWith(items)} onOpen={vi.fn()} onOpenWorkArea={onOpenWorkArea} />,
        );
        expandAll(container);
        const paragraphs = Array.from(container.querySelectorAll('p')).filter(p =>
            /more in ai insights/.test(p.textContent || ''));
        expect(paragraphs).toHaveLength(1);
        expect(paragraphs[0].querySelectorAll('button')).toHaveLength(0);
        expect(onOpenWorkArea).not.toHaveBeenCalled();
    });

    it('money rows still carry their own navigation and a Resolve action', () => {
        const onOpen = vi.fn();
        const onResolveInvoice = vi.fn();
        const items = [invoiceItem('inv-1'), invoiceItem('inv-2')];
        const container = render(
            <AttentionCentre feed={feedWith(items)} onOpen={onOpen} onResolveInvoice={onResolveInvoice} />,
        );
        expandAll(container);

        const rows = Array.from(container.querySelectorAll('button')).filter(b =>
            /Invoice inv-1/.test(b.getAttribute('aria-label') || ''));
        expect(rows.length).toBeGreaterThanOrEqual(1);
        act(() => { rows[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(onOpen.mock.calls[0][0].record.view).toBe('invoiceDetail');

        const resolve = Array.from(container.querySelectorAll('button')).find(b =>
            /payment and resolution workflow for Invoice inv-1/.test(b.getAttribute('aria-label') || ''));
        expect(resolve).toBeTruthy();
        act(() => { resolve!.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
        expect(onResolveInvoice).toHaveBeenCalledTimes(1);
    });
});

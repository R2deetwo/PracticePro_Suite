/**
 * MoneyInput in a real product workflow — Vega expense entry (2026-12-23, Part B).
 *
 * Renders the REAL ExpenseForm (the same form behind the expense modal and
 * the matter expense drawer) with its two context hooks mocked, and proves
 * the banking-style input reaches the persistence layer as an exact number:
 *   • typing 1250000.50 groups to 1,250,000.50 while editing;
 *   • the expense payload carries the exact numeric value, never a string
 *     with commas or ₦;
 *   • the field stays blank when cleared rather than coercing to zero.
 *
 * Run: npx vitest run tests/unit/moneyInputExpenseWorkflow.test.tsx
 */
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';

const mocks = vi.hoisted(() => ({
    addToast: vi.fn(),
}));

vi.mock('../../src/contexts/UIContext', () => ({
    useUI: () => ({ addToast: mocks.addToast }),
}));
vi.mock('../../src/contexts/ProductContext', () => ({
    useProduct: () => ({ hasPropertyFeatures: false }),
}));

const { default: ExpenseForm } = await import('../../src/components/forms/ExpenseForm');

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.addToast.mockReset();
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
});

const setValue = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
    await act(async () => {
        el.focus();
        setter.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
    });
};

const render = async (onAddExpense: ReturnType<typeof vi.fn>) => {
    await act(async () => {
        root.render(
            React.createElement(ExpenseForm as any, {
                matter: { id: 'matter-1', firmId: 'firm-1', title: 'Ada v. Zenith Bank' },
                onAddExpense,
                onUpdateExpense: vi.fn(),
                onClose: vi.fn(),
            })
        );
    });
};

describe('Vega ExpenseForm — shared MoneyInput', () => {
    it('saves the exact typed amount, not the formatted display string', async () => {
        const onAddExpense = vi.fn(async (_expense: any) => undefined);
        await render(onAddExpense);

        await setValue(container.querySelector('#description') as HTMLTextAreaElement, 'Filing fee');
        await setValue(container.querySelector('#amount') as HTMLInputElement, '1250000.50');

        const amountInput = container.querySelector('#amount') as HTMLInputElement;
        expect(amountInput.value).toBe('1,250,000.50');

        const form = container.querySelector('form') as HTMLFormElement;
        await act(async () => {
            form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            await Promise.resolve();
        });
        await act(async () => { await Promise.resolve(); });

        expect(onAddExpense).toHaveBeenCalledTimes(1);
        const expense = onAddExpense.mock.calls[0][0];
        expect(expense.amount).toBe(1250000.5);
        expect(typeof expense.amount).toBe('number');
        expect(String(expense.amount)).not.toMatch(/[₦,]/);
        expect(expense.description).toBe('Filing fee');
    });

    it('keeps the amount blank when the user clears the field', async () => {
        const onAddExpense = vi.fn(async (_expense: any) => undefined);
        await render(onAddExpense);

        const amountInput = container.querySelector('#amount') as HTMLInputElement;
        expect(amountInput.value).toBe('');
        await setValue(amountInput, '5000');
        expect(amountInput.value).toBe('5,000');
        await setValue(amountInput, '');
        expect(amountInput.value).toBe('');
    });
});

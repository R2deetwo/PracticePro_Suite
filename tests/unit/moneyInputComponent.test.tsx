/**
 * MoneyInput component behaviour (2026-12-23, Part B).
 *
 * Renders the REAL shared component in jsdom and exercises the interaction
 * contract that pure formatting tests cannot prove:
 *   • thousands separators appear while typing;
 *   • blank stays blank, zero stays zero;
 *   • a paste carrying ₦ and commas is interpreted, not duplicated;
 *   • Backspace over a grouping comma deletes the preceding digit;
 *   • editing a middle digit keeps the caret on that digit;
 *   • min/max rules surface an accessible error.
 *
 * Run: npx vitest run tests/unit/moneyInputComponent.test.tsx
 */
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';

const { MoneyInput } = await import('../../src/components/ui/MoneyInput');

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
});

const render = async (props: Record<string, unknown> = {}) => {
    await act(async () => {
        root.render(React.createElement(MoneyInput as any, { id: 'money', ...props }));
    });
    return container.querySelector('input') as HTMLInputElement;
};

/** React-compatible value change (the native setter triggers onChange). */
const setValue = async (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
    )!.set!;
    await act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
};

const pasteText = async (input: HTMLInputElement, text: string) => {
    const event = new Event('paste', { bubbles: true, cancelable: true }) as any;
    Object.defineProperty(event, 'clipboardData', {
        value: { getData: () => text },
        configurable: true,
    });
    await act(async () => {
        input.dispatchEvent(event);
    });
};

describe('MoneyInput display and typing', () => {
    it('renders blank for a null value (never zero)', async () => {
        const input = await render({ value: null });
        expect(input.value).toBe('');
    });

    it('groups a whole amount while typing', async () => {
        const onChange = vi.fn();
        const input = await render({ value: null, onChange });
        await setValue(input, '1250000');
        expect(input.value).toBe('1,250,000');
        expect(onChange).toHaveBeenLastCalledWith(1250000, '1,250,000');
    });

    it('keeps zero distinct from blank', async () => {
        const onChange = vi.fn();
        const input = await render({ value: null, onChange });
        await setValue(input, '0');
        expect(input.value).toBe('0');
        expect(onChange).toHaveBeenLastCalledWith(0, '0');
        await setValue(input, '');
        expect(input.value).toBe('');
        expect(onChange).toHaveBeenLastCalledWith(null, '');
    });

    it('preserves typed decimals without padding them', async () => {
        const onChange = vi.fn();
        const input = await render({ value: null, onChange });
        await setValue(input, '2500000.5');
        expect(input.value).toBe('2,500,000.5');
        expect(onChange).toHaveBeenLastCalledWith(2500000.5, '2,500,000.5');
    });

    it('does not force decimals on whole-naira fields', async () => {
        const onChange = vi.fn();
        const input = await render({ value: null, onChange, decimals: 0 });
        await setValue(input, '15000');
        expect(input.value).toBe('15,000');
        expect(onChange).toHaveBeenLastCalledWith(15000, '15,000');
    });

    it('shows the currency prefix and wires the label', async () => {
        const input = await render({ value: 15000, label: 'Rent', currency: '₦' });
        expect(container.textContent).toContain('₦');
        expect(container.querySelector('label')?.getAttribute('for')).toBe('money');
        expect(input.getAttribute('aria-invalid')).toBeNull();
    });
});

describe('MoneyInput paste and keyboard', () => {
    it('interprets a pasted ₦/comma amount without duplicating separators', async () => {
        const onChange = vi.fn();
        const input = await render({ value: null, onChange });
        await pasteText(input, '₦2,500,000.50');
        expect(input.value).toBe('2,500,000.50');
        expect(onChange).toHaveBeenLastCalledWith(2500000.5, '2,500,000.50');
    });

    it('deletes the digit before a grouping comma on Backspace', async () => {
        const onChange = vi.fn();
        const input = await render({ value: null, onChange });
        await setValue(input, '1250'); // → 1,250
        input.setSelectionRange(2, 2); // caret after the comma
        await act(async () => {
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
        });
        expect(input.value).toBe('250');
        expect(onChange).toHaveBeenLastCalledWith(250, '250');
    });

    it('keeps the caret on the digit edited in the middle of a formatted value', async () => {
        const onChange = vi.fn();
        const input = await render({ value: null, onChange });
        await setValue(input, '1250000'); // 1,250,000
        expect(input.value).toBe('1,250,000');
        // Insert a digit after the "1,2" prefix (caret at index 3).
        input.setSelectionRange(3, 3);
        await setValue(input, '1,3250,000');
        expect(input.value).toBe('13,250,000');
        expect(input.selectionStart).toBe(2);
        expect(onChange).toHaveBeenLastCalledWith(13250000, '13,250,000');
    });
});

describe('MoneyInput validation', () => {
    it('rejects a third decimal place and keeps the previous value', async () => {
        const onChange = vi.fn();
        const input = await render({ value: null, onChange });
        await setValue(input, '1.23');
        await setValue(input, '1.234');
        expect(input.value).toBe('1.23');
        expect(container.textContent).toMatch(/at most 2 decimal/);
        expect(onChange).toHaveBeenLastCalledWith(1.23, '1.23');
    });

    it('surfaces a min/max violation as an accessible error on blur', async () => {
        const onChange = vi.fn();
        const input = await render({ value: null, onChange, min: 100 });
        await setValue(input, '50');
        await act(async () => {
            input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        });
        expect(container.textContent).toMatch(/cannot be less than 100/);
        expect(input.getAttribute('aria-invalid')).toBe('true');
    });

    it('strips a negative sign unless the field opts in', async () => {
        const onChange = vi.fn();
        const input = await render({ value: null, onChange });
        await setValue(input, '-1500');
        expect(input.value).toBe('1,500');
        expect(onChange).toHaveBeenLastCalledWith(1500, '1,500');

        const negative = await render({ value: null, onChange, allowNegative: true });
        await setValue(negative, '-1500');
        expect(negative.value).toBe('-1,500');
    });
});

/**
 * New/Edit Contact structured address (2026-12-23, Part A).
 *
 * Renders the REAL shared ContactForm (the same component behind New
 * Contact, Edit Contact, the DockedModal drawer and the ALOA create_contact
 * alias) with its context hooks mocked, and proves the user-visible workflow:
 *   • a Nigerian address is entered through Street / Area / City / State /
 *     LGA / Postal code / Country fields — never a static text block;
 *   • the State dropdown drives the LGA dropdown;
 *   • changing State clears an incompatible LGA;
 *   • saving serialises and reopening repopulates every field exactly;
 *   • a legacy free-text address is shown as the record on file and is
 *     preserved verbatim unless the user deliberately replaces it.
 *
 * Run: npx vitest run tests/unit/contactAddressForm.test.tsx
 */
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';

const mocks = vi.hoisted(() => ({
    coreState: {
        firmDetails: { id: 'firm-1', name: 'Test Firm' },
        contactCategories: [{ id: 'cat-client', firmId: 'firm-1', name: 'Client' }],
        properties: [] as any[],
    },
    addToast: vi.fn(),
    openModal: vi.fn(),
    navigateTo: vi.fn(),
    addItem: vi.fn(),
    updateItem: vi.fn(),
}));

vi.mock('../../src/contexts/CoreContext', () => ({
    useCoreState: () => ({ coreState: mocks.coreState, isDataLoaded: true }),
}));
vi.mock('../../src/contexts/UIContext', () => ({
    useUI: () => ({ addToast: mocks.addToast, openModal: mocks.openModal, navigateTo: mocks.navigateTo }),
}));
vi.mock('../../src/contexts/DataContext', () => ({
    useDataActions: () => ({ addItem: mocks.addItem, updateItem: mocks.updateItem }),
}));
vi.mock('../../src/contexts/ProductContext', () => ({
    useProduct: () => ({
        isLegal: true,
        isProperty: false,
        isUnified: false,
        hasPropertyFeatures: false,
        hasLegalFeatures: true,
    }),
}));
vi.mock('../../src/contexts/MatterContext', () => ({
    useMatterState: () => ({ matterState: { contacts: [] } }),
}));
vi.mock('../../src/contexts/AuthContext', () => ({
    useAuth: () => ({ bearerToken: null, currentUser: null }),
}));
vi.mock('convex/react', async () => {
    const actual = await vi.importActual<typeof import('convex/react')>('convex/react');
    return {
        ...actual,
        useQuery: () => undefined,
        useMutation: () => vi.fn(async () => undefined),
        useAction: () => vi.fn(async () => undefined),
    };
});

const { default: ContactForm } = await import('../../src/components/forms/ContactForm');

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.addToast.mockReset();
    mocks.addItem.mockReset();
    mocks.updateItem.mockReset();
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
});

const renderForm = async (props: Record<string, unknown>) => {
    await act(async () => {
        root.render(
            React.createElement(ContactForm as any, {
                contactCategories: mocks.coreState.contactCategories,
                onAddContact: vi.fn(async (_contact: any) => undefined),
                onUpdateContact: vi.fn(async (_contact: any) => undefined),
                onClose: vi.fn(),
                ...props,
            })
        );
    });
    await act(async () => {
        await Promise.resolve();
    });
};

const input = (id: string) => container.querySelector(`#${id}`) as HTMLInputElement | HTMLSelectElement;

const setValue = async (el: HTMLInputElement | HTMLSelectElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(
        el instanceof HTMLSelectElement ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype,
        'value'
    )!.set!;
    await act(async () => {
        setter.call(el, value);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });
};

const submit = async () => {
    const form = container.querySelector('form') as HTMLFormElement;
    await act(async () => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await Promise.resolve();
    });
    await act(async () => {
        await Promise.resolve();
    });
};

const fullAddress = {
    street: '12 Marina Road',
    area: 'Ikoyi',
    city: 'Lagos',
    state: 'Lagos',
    lga: 'Ikeja',
    postalCode: '100001',
    country: 'Nigeria',
};

const serialized = (a: typeof fullAddress) =>
    [a.street, a.area, a.city, a.state, a.lga, a.postalCode, a.country].join('\n');

describe('New Contact — structured address entry', () => {
    it('renders structured fields instead of a single address textarea', async () => {
        await renderForm({});
        expect(container.querySelector('textarea#contactAddress')).toBeNull();
        expect(input('contactStreet')).toBeTruthy();
        expect(input('contactArea')).toBeTruthy();
        expect(input('contactCity')).toBeTruthy();
        expect(input('contactState')).toBeTruthy();
        expect(input('contactLga')).toBeTruthy();
        expect(input('contactPostalCode')).toBeTruthy();
        expect(input('contactCountry')).toBeTruthy();
        // LGA is disabled until a state is chosen.
        expect((input('contactLga') as HTMLSelectElement).disabled).toBe(true);
    });

    it('creates a contact with a Nigerian address and serialises every field', async () => {
        const onAddContact = vi.fn(async (_contact: any) => undefined);
        await renderForm({ onAddContact });

        await setValue(input('contactName') as HTMLInputElement, 'Ada Eze');
        await setValue(input('contactStreet') as HTMLInputElement, fullAddress.street);
        await setValue(input('contactArea') as HTMLInputElement, fullAddress.area);
        await setValue(input('contactCity') as HTMLInputElement, fullAddress.city);
        await setValue(input('contactState') as HTMLSelectElement, fullAddress.state);

        // LGA becomes enabled and is filtered to Lagos LGAs.
        const lga = input('contactLga') as HTMLSelectElement;
        expect(lga.disabled).toBe(false);
        expect(Array.from(lga.options).map(o => o.value)).toContain('Ikeja');
        expect(Array.from(lga.options).map(o => o.value)).not.toContain('Abak');

        await setValue(lga, fullAddress.lga);
        await setValue(input('contactPostalCode') as HTMLInputElement, fullAddress.postalCode);
        await setValue(input('contactCountry') as HTMLInputElement, fullAddress.country);

        await submit();

        expect(onAddContact).toHaveBeenCalledTimes(1);
        const contact = onAddContact.mock.calls[0][0];
        expect(contact.name).toBe('Ada Eze');
        expect(contact.address).toBe(serialized(fullAddress));
        expect(contact.address.split('\n')).toHaveLength(7);
        // No comma, currency or formatting leaks into the stored value.
        expect(contact.address).not.toMatch(/,/);
    });

    it('clears an incompatible LGA when the State changes', async () => {
        await renderForm({});
        await setValue(input('contactState') as HTMLSelectElement, 'Lagos');
        await setValue(input('contactLga') as HTMLSelectElement, 'Ikeja');
        expect((input('contactLga') as HTMLSelectElement).value).toBe('Ikeja');

        await setValue(input('contactState') as HTMLSelectElement, 'FCT');
        expect((input('contactLga') as HTMLSelectElement).value).toBe('');
        const lgas = Array.from((input('contactLga') as HTMLSelectElement).options).map(o => o.value);
        expect(lgas).toContain('Bwari');
        expect(lgas).not.toContain('Ikeja');
    });

    it('reopens a saved contact with every address field repopulated', async () => {
        const onUpdateContact = vi.fn(async (_contact: any) => undefined);
        await renderForm({
            onUpdateContact,
            contactToEdit: {
                id: 'contact-1',
                firmId: 'firm-1',
                name: 'Ada Eze',
                email: 'ada@example.com',
                phone: '08031234567',
                address: serialized(fullAddress),
                contactType: 'Individual',
                category: 'Client',
            },
        });

        expect((input('contactStreet') as HTMLInputElement).value).toBe('12 Marina Road');
        expect((input('contactArea') as HTMLInputElement).value).toBe('Ikoyi');
        expect((input('contactCity') as HTMLInputElement).value).toBe('Lagos');
        expect((input('contactState') as HTMLSelectElement).value).toBe('Lagos');
        expect((input('contactLga') as HTMLSelectElement).value).toBe('Ikeja');
        expect((input('contactPostalCode') as HTMLInputElement).value).toBe('100001');
        expect((input('contactCountry') as HTMLInputElement).value).toBe('Nigeria');

        // Edit the street and save — the record keeps the structured contract.
        await setValue(input('contactStreet') as HTMLInputElement, '14 Marina Road');
        await submit();

        expect(onUpdateContact).toHaveBeenCalledTimes(1);
        const saved = onUpdateContact.mock.calls[0][0];
        expect(saved.address).toBe(serialized({ ...fullAddress, street: '14 Marina Road' }));
    });
});

describe('Legacy free-text address preservation', () => {
    const legacy = '12 Marina Road, Ikoyi, Lagos';

    it('shows the original address and keeps it verbatim when untouched', async () => {
        const onUpdateContact = vi.fn(async (_contact: any) => undefined);
        await renderForm({
            onUpdateContact,
            contactToEdit: {
                id: 'contact-legacy',
                firmId: 'firm-1',
                name: 'Ada Eze',
                email: 'legacy@example.com',
                phone: '08031234567',
                address: legacy,
                contactType: 'Individual',
                category: 'Client',
            },
        });

        expect(container.textContent).toContain('Existing address on record');
        expect(container.textContent).toContain(legacy);
        expect((input('contactStreet') as HTMLInputElement).value).toBe('');
        expect((input('contactState') as HTMLSelectElement).value).toBe('');

        await submit();
        expect(onUpdateContact).toHaveBeenCalledTimes(1);
        expect(onUpdateContact.mock.calls[0][0].address).toBe(legacy);
    });

    it('replaces the legacy string only when the user fills a structured field', async () => {
        const onUpdateContact = vi.fn(async (_contact: any) => undefined);
        await renderForm({
            onUpdateContact,
            contactToEdit: {
                id: 'contact-legacy-2',
                firmId: 'firm-1',
                name: 'Ada Eze',
                email: 'legacy2@example.com',
                phone: '08031234567',
                address: legacy,
                contactType: 'Individual',
                category: 'Client',
            },
        });

        await setValue(input('contactStreet') as HTMLInputElement, '14 Marina Road');
        await setValue(input('contactState') as HTMLSelectElement, 'Lagos');
        await setValue(input('contactLga') as HTMLSelectElement, 'Ikeja');
        await submit();

        const saved = onUpdateContact.mock.calls[0][0];
        const lines = saved.address.split('\n');
        expect(lines).toHaveLength(7);
        expect(lines[0]).toBe('14 Marina Road');
        expect(lines[3]).toBe('Lagos');
        expect(lines[4]).toBe('Ikeja');
        expect(lines[6]).toBe('Nigeria'); // completed default
        expect(saved.address).not.toBe(legacy);
    });
});

/**
 * Sentry standalone productisation Phase 2 — COMPONENT tests (jsdom).
 *
 * The founder guardrail carried over from Phase 1 (audit §10 item 9):
 * every UI surface this round TOUCHES or CREATES carries real component-level
 * tests before it ships — not string pins over source. These render the REAL
 * components with the house jsdom harness (react-dom/client createRoot + act,
 * the documentPreviewFullscreen pattern — React Testing Library is not a
 * dependency of this repo), drive the forms the way an operator would and
 * assert BOTH the markup and the exact Convex arguments the UI sends:
 *
 *   • SentryHostDirectoryPanel        — facility pick → directory rows,
 *                                       search args, add/edit, deactivate
 *   • SentryVisitorAuthorisationPanel — admin pre-authorisation args, the
 *                                       one-time pass card, the walk-in switch
 *   • SentryWalkInPanel               — the gate's walk-in recorder (station +
 *                                       portal sessions), disabled estate,
 *                                       error path, code hand-off
 *   • SentryVerifier                   — prefillCode hands a walk-in code to
 *                                       the unchanged verifier (auto-verify)
 *   • composition pins                — where the panels are mounted
 *
 * convex/react is mocked by FUNCTION ADDRESS (getFunctionAddress), so each
 * query/mutation is served and asserted by name — never by call order.
 */
// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getFunctionAddress } from 'convex/server';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

const repoRoot = resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf8');

// ─── State the convex/react mock serves (reset per test) ────────────────────
const queryData: Record<string, any> = {};
const queryCalls: Record<string, any[]> = {};
const mutationImpl: Record<string, (args: any) => Promise<any>> = {};
const mutationCalls: Record<string, any[]> = {};
/** Stable per-function mutation handles (cleared per test so impls rebind). */
const mutationFns: Record<string, ReturnType<typeof vi.fn>> = {};
// Hoisted: the UIContext mock factory below closes over this at hoist time.
const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }));

const record = (bag: Record<string, any[]>, name: string, args: any) => {
    (bag[name] = bag[name] ?? []).push(args);
};

vi.mock('convex/react', () => ({
    useQuery: (ref: unknown, args: any) => {
        const name = getFunctionAddress(ref as any).name;
        if (args === 'skip') return undefined;
        record(queryCalls, name, args);
        return queryData[name] ?? null;
    },
    // Stable identity per function — the REAL useMutation returns the same
    // function across renders, so effects keyed on it must not re-fire.
    useMutation: (ref: unknown) => {
        const name = getFunctionAddress(ref as any).name;
        if (!mutationFns[name]) {
            mutationFns[name] = vi.fn(async (args: any) => {
                record(mutationCalls, name, args);
                const impl = mutationImpl[name];
                if (!impl) throw new Error(`No mutation impl for ${name}`);
                return impl(args);
            });
        }
        return mutationFns[name];
    },
    useAction: () => vi.fn(),
}));

vi.mock('../../src/contexts/AuthContext', async () => {
    const React = (await import('react')).default;
    const ctx = React.createContext({
        currentUser: { id: 'users_admin', firmId: 'firm-s1', email: 'admin@blueharbour.ng', name: 'Adaeze Okafor', product: 'sentry' },
        bearerToken: 'sess-admin-3333',
        logout: vi.fn(),
    });
    return { useAuth: () => React.useContext(ctx), AuthContext: ctx };
});

vi.mock('../../src/contexts/UIContext', async () => {
    const React = (await import('react')).default;
    const ctx = React.createContext({ addToast, openModal: vi.fn(), closeModal: vi.fn(), navigateTo: vi.fn(), modalContext: null });
    return { useUI: () => React.useContext(ctx), UIContext: ctx };
});

import { SentryHostDirectoryPanel } from '../../src/components/sentry/SentryHostDirectoryPanel';
import { SentryVisitorAuthorisationPanel } from '../../src/components/sentry/SentryVisitorAuthorisationPanel';
import { SentryWalkInPanel } from '../../src/components/sentry/SentryWalkInPanel';
import { SentryVerifier } from '../../src/components/sentry/SentryVerifier';

const HOSTS = [
    { tenancyId: 'ten_b14', propertyId: 'prop_1', propertyName: 'Blue Harbour Estate', unitName: 'B14', residentName: 'Ada Resident', phone: '2348031234567', externalUnitId: 'PMS-U-12', status: 'active', hasPortalAccount: false, updatedAt: null },
    { tenancyId: 'ten_c3', propertyId: 'prop_1', propertyName: 'Blue Harbour Estate', unitName: 'C3', residentName: 'Bode Ola', phone: '2347012345678', externalUnitId: 'c3', status: 'inactive', hasPortalAccount: true, updatedAt: null },
];
const GATE_HOSTS = [{ tenancyId: 'ten_b14', tenantName: 'Ada Resident', unitName: 'B14' }];
const ISSUED = {
    tokenId: 'vt_1', tokenCode: '482917', passRef: 'A7K2M9P4Q6R8', expiresAt: Date.now() + 6 * 3600 * 1000, visitorPhone: '2348030000007',
    message: '*SENTRYPASS VISITOR PASS*\nAccess Code: [ 482917 ]', whatsappScheduled: false,
    visitorName: 'Grace Guest', hostName: 'Ada Resident', unitName: 'B14', issuedByName: 'Adaeze Okafor',
};

// ─── jsdom harness (the house createRoot + act pattern) ──────────────────────
const roots: Root[] = [];
async function mount(element: React.ReactElement): Promise<HTMLElement> {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    await act(async () => { root.render(element); });
    return host;
}
const flush = async () => { await act(async () => { await Promise.resolve(); }); };

beforeEach(() => {
    for (const bag of [queryData, queryCalls, mutationImpl, mutationCalls, mutationFns]) for (const k of Object.keys(bag)) delete bag[k];
    addToast.mockReset();
    mutationImpl['visitorManagement:getGatekeeperProperties'] = async () => [{ id: 'prop_1', name: 'Blue Harbour Estate' }];
    queryData['sentryDirectory:listSentryHosts'] = { hosts: HOSTS, total: HOSTS.length, filters: {} };
    queryData['visitorManagement:getEstateWalkInPolicy'] = { walkInPolicy: 'allowed', windowHours: 4 };
    queryData['visitorManagement:listEstateHostsForGate'] = GATE_HOSTS;
    vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
    for (const root of roots.splice(0)) act(() => root.unmount());
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

// DOM drivers — the native value setter + a bubbling input/change event is
// what React's controlled inputs listen to (jsdom has no user typing).
const setValue = async (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
    await act(async () => {
        setter.call(el, value);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });
};
const submit = async (form: HTMLFormElement) => {
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();
};
const click = async (el: Element) => {
    await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    await flush();
};
const labelled = <T extends Element>(scope: ParentNode, tag: string, text: string): T => {
    const el = [...scope.querySelectorAll<T>(tag)].find((n) => (n.textContent ?? '').includes(text));
    if (!el) throw new Error(`No <${tag}> containing "${text}" in\n${(scope as HTMLElement).innerHTML?.slice(0, 800)}`);
    return el;
};
const fieldByLabel = (host: HTMLElement, text: string): HTMLInputElement | HTMLSelectElement => {
    const label = [...host.querySelectorAll('label')].find((l) => (l.textContent ?? '').includes(text));
    if (!label?.htmlFor) throw new Error(`No labelled field "${text}"`);
    const el = document.getElementById(label.htmlFor) as HTMLInputElement | HTMLSelectElement;
    if (!el) throw new Error(`No element for label "${text}"`);
    return el;
};
const pickFacility = async (host: HTMLElement) => {
    await flush(); // useGatehouseProperties resolves on mount
    await setValue(fieldByLabel(host, 'Facility'), 'prop_1');
    await flush();
};

// ═══════════════════════════════════════════════════════════════════════════
describe('SentryHostDirectoryPanel (standalone host directory)', () => {
    it('renders the directory chrome without a facility, then lists the estate hosts with status badges', async () => {
        const host = await mount(<SentryHostDirectoryPanel />);
        expect(host.querySelector('[data-testid="sentry-host-directory"]')).toBeTruthy();
        expect(host.textContent).toContain('Pick a facility to see its hosts.');
        // the query is NOT fired until a facility is chosen
        expect(queryCalls['sentryDirectory:listSentryHosts']).toBeUndefined();

        await pickFacility(host);
        expect(queryCalls['sentryDirectory:listSentryHosts']).toHaveLength(1);
        expect(queryCalls['sentryDirectory:listSentryHosts'][0]).toMatchObject({ firmId: 'firm-s1', propertyId: 'prop_1', status: 'active', userEmail: 'admin@blueharbour.ng', sessionToken: 'sess-admin-3333' });

        const rows = host.querySelectorAll('[data-testid="sentry-host-row"]');
        expect(rows.length).toBe(2);
        expect(host.textContent).toContain('Ada Resident');
        expect(host.textContent).toContain('Unit B14');
        expect(host.textContent).toContain('2348031234567');
        expect(host.textContent).toContain('PMS-U-12');
        // the list is bounded + scrollable (max-h-96 overflow-y-auto)
        expect(host.querySelector('ul[aria-label="Hosts"]')?.className).toContain('max-h-96');
    });

    it('search + status filter ride the query args (server-side search, never client filtering)', async () => {
        const host = await mount(<SentryHostDirectoryPanel />);
        await pickFacility(host);
        await setValue(fieldByLabel(host, 'Search'), 'ada');
        await setValue(fieldByLabel(host, 'Status'), 'inactive');
        const calls = queryCalls['sentryDirectory:listSentryHosts'];
        expect(calls.at(-1)).toMatchObject({ q: 'ada', status: 'inactive' });
    });

    it('add a host → upsertSentryHost with the exact args; the mutation result lands as a toast', async () => {
        mutationImpl['sentryDirectory:upsertSentryHost'] = async () => ({ success: true, mode: 'created', tenancyId: 'ten_new', rows: 1, contactsCreated: 1, contactsExisting: 0, tenanciesCreated: 1, tenanciesExisting: 0, errors: [] });
        const host = await mount(<SentryHostDirectoryPanel />);
        await pickFacility(host);
        await click(labelled<HTMLButtonElement>(host, 'button', 'Add host'));
        await setValue(fieldByLabel(host, 'Unit'), 'B7');
        await setValue(fieldByLabel(host, 'Resident / host name'), 'Ngozi New');
        await setValue(fieldByLabel(host, 'Phone'), '08031234567');
        await setValue(fieldByLabel(host, 'External unit id'), 'PMS-B7');
        await submit(host.querySelector('[data-testid="sentry-host-form"]') as HTMLFormElement);
        expect(mutationCalls['sentryDirectory:upsertSentryHost']).toHaveLength(1);
        expect(mutationCalls['sentryDirectory:upsertSentryHost'][0]).toEqual({ firmId: 'firm-s1', propertyId: 'prop_1', tenancyId: undefined, unit: 'B7', residentName: 'Ngozi New', phone: '08031234567', externalUnitId: 'PMS-B7', userEmail: 'admin@blueharbour.ng', sessionToken: 'sess-admin-3333' });
        expect(addToast).toHaveBeenCalledWith('Ngozi New added to Unit B7.', { type: 'success' });
        // the form closes after a save
        expect(host.querySelector('[data-testid="sentry-host-form"]')).toBeNull();
    });

    it('edit an existing host → upsert with tenancyId (update path); deactivate → setSentryHostStatus', async () => {
        mutationImpl['sentryDirectory:upsertSentryHost'] = async () => ({ success: true, mode: 'updated', tenancyId: 'ten_b14', rows: 1, contactsCreated: 0, contactsExisting: 1, tenanciesCreated: 0, tenanciesExisting: 1, errors: [] });
        mutationImpl['sentryDirectory:setSentryHostStatus'] = async () => ({ success: true, tenancyId: 'ten_b14', status: 'inactive', changed: true });
        const host = await mount(<SentryHostDirectoryPanel />);
        await pickFacility(host);

        await click(labelled<HTMLButtonElement>(host, 'button', 'Edit'));
        const form = host.querySelector('[data-testid="sentry-host-form"]') as HTMLFormElement;
        expect(form.textContent).toContain('Edit host');
        expect((fieldByLabel(host, 'Unit') as HTMLInputElement).value).toBe('B14');
        await setValue(fieldByLabel(host, 'Resident / host name'), 'Ada Resident-Eze');
        await submit(form);
        expect(mutationCalls['sentryDirectory:upsertSentryHost'][0]).toMatchObject({ tenancyId: 'ten_b14', residentName: 'Ada Resident-Eze', unit: 'B14' });

        await click(labelled<HTMLButtonElement>(host, 'button', 'Deactivate'));
        expect(window.confirm).toHaveBeenCalled();
        expect(mutationCalls['sentryDirectory:setSentryHostStatus'][0]).toEqual({ firmId: 'firm-s1', tenancyId: 'ten_b14', status: 'inactive', userEmail: 'admin@blueharbour.ng', sessionToken: 'sess-admin-3333' });
    });

    it('a server refusal (capacity / validation) surfaces as the exact error toast — never swallowed', async () => {
        mutationImpl['sentryDirectory:upsertSentryHost'] = async () => { throw new Error('CAPACITY_LIMIT[UNITS] This Sentry organisation manages 50 of its 50 units.'); };
        const host = await mount(<SentryHostDirectoryPanel />);
        await pickFacility(host);
        await click(labelled<HTMLButtonElement>(host, 'button', 'Add host'));
        await setValue(fieldByLabel(host, 'Unit'), 'B7');
        await setValue(fieldByLabel(host, 'Resident / host name'), 'Ngozi New');
        await setValue(fieldByLabel(host, 'Phone'), '08031234567');
        await submit(host.querySelector('[data-testid="sentry-host-form"]') as HTMLFormElement);
        expect(addToast).toHaveBeenCalledWith(expect.stringContaining('CAPACITY_LIMIT[UNITS]'), { type: 'error' });
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('SentryVisitorAuthorisationPanel (admin pre-authorisation + walk-in switch)', () => {
    it('shows the walk-in switch from the estate policy and the authorisation form once hosts load', async () => {
        const host = await mount(<SentryVisitorAuthorisationPanel />);
        expect(host.querySelector('[data-testid="sentry-authorise-form"]')).toBeNull(); // nothing until a facility is chosen
        await pickFacility(host);
        expect(queryCalls['sentryDirectory:listSentryHosts'][0]).toMatchObject({ propertyId: 'prop_1', status: 'active' });
        expect(queryCalls['visitorManagement:getEstateWalkInPolicy'][0]).toEqual({ propertyId: 'prop_1' });
        expect(host.querySelector('[data-testid="sentry-walk-in"]')).toBeNull(); // the switch lives here, the recorder lives at the gate
        expect(host.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('true');
        expect(host.textContent).toContain('Walk-in visitors at the gate');
        expect(host.querySelector('[data-testid="sentry-authorise-form"]')).toBeTruthy();
        const hostOptions = [...fieldByLabel(host, 'Host (who the visitor is coming to)').querySelectorAll('option')].map((o) => o.textContent);
        expect(hostOptions).toContain('Ada Resident · Unit B14');
    });

    it('authorise → issueVisitorPass with the exact args, then the one-time pass card', async () => {
        // portal_api: the server sends no client_share pass text (no WhatsApp share button)
        mutationImpl['visitorManagement:issueVisitorPass'] = async () => ({ ...ISSUED, message: undefined });
        const host = await mount(<SentryVisitorAuthorisationPanel />);
        await pickFacility(host);
        await setValue(fieldByLabel(host, 'Host (who the visitor is coming to)'), 'ten_b14');
        await setValue(fieldByLabel(host, 'Visitor name'), 'Grace Guest');
        await setValue(fieldByLabel(host, 'Visitor phone'), '08030000007');
        await setValue(fieldByLabel(host, 'Visit date'), '2026-12-24');
        await setValue(fieldByLabel(host, 'Valid for'), '12');
        await setValue(fieldByLabel(host, 'Visit type'), 'business');
        await setValue(fieldByLabel(host, 'How the visitor gets the pass'), 'portal_api');
        await setValue(fieldByLabel(host, 'Expected arrival'), '14:30');
        await setValue(fieldByLabel(host, 'Instructions for the gate'), 'Gate 2, call on arrival');
        await submit(host.querySelector('[data-testid="sentry-authorise-form"]') as HTMLFormElement);

        expect(mutationCalls['visitorManagement:issueVisitorPass'][0]).toEqual({
            firmId: 'firm-s1', propertyId: 'prop_1', hostTenancyId: 'ten_b14',
            visitorName: 'Grace Guest', visitorPhone: '08030000007', visitDate: '2026-12-24',
            expiryWindowHours: 12, deliveryMethod: 'portal_api', visitType: 'business',
            expectedArrival: '14:30', accessNote: 'Gate 2, call on arrival',
            userEmail: 'admin@blueharbour.ng', sessionToken: 'sess-admin-3333',
        });
        // the pass card: code, pass id, host, authoriser — the credential shown ONCE
        const card = host.querySelector('[data-testid="sentry-pass-card"]')!;
        expect(card.getAttribute('data-kind')).toBe('admin');
        expect(host.querySelector('[data-testid="sentry-pass-code"]')?.textContent).toContain('482917');
        expect(card.textContent).toContain('A7K2M9P4Q6R8');
        expect(card.textContent).toContain('Grace Guest');
        expect(card.textContent).toContain('Ada Resident');
        expect(card.textContent).toContain('Unit B14');
        expect(card.textContent).toContain('Adaeze Okafor');
        expect(card.textContent).toContain('Business / Delivery');
        // portal_api → no client_share text → no WhatsApp share button; copy + done remain
        expect(card.textContent).not.toContain('Share via WhatsApp');
        await click(labelled<HTMLButtonElement>(card, 'button', 'Done'));
        expect(host.querySelector('[data-testid="sentry-pass-card"]')).toBeNull();
        expect(host.querySelector('[data-testid="sentry-authorise-form"]')).toBeTruthy();
    });

    it('client_share passes expose the WhatsApp share with the server pass text; reused passes say so', async () => {
        mutationImpl['visitorManagement:issueVisitorPass'] = async () => ({ ...ISSUED, reused: true });
        const host = await mount(<SentryVisitorAuthorisationPanel />);
        await pickFacility(host);
        await setValue(fieldByLabel(host, 'Host (who the visitor is coming to)'), 'ten_b14');
        await setValue(fieldByLabel(host, 'Visitor name'), 'Grace Guest');
        await setValue(fieldByLabel(host, 'Visitor phone'), '08030000007');
        await submit(host.querySelector('[data-testid="sentry-authorise-form"]') as HTMLFormElement);
        const card = host.querySelector('[data-testid="sentry-pass-card"]')!;
        expect(card.textContent).toContain('Existing pass reused');
        expect(card.textContent).toContain('SENTRYPASS VISITOR PASS');
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        await click(labelled<HTMLButtonElement>(card, 'button', 'Share via WhatsApp'));
        expect(open).toHaveBeenCalledWith(expect.stringContaining('wa.me/2348030000007?text='), '_blank', 'noopener,noreferrer');
    });

    it('the walk-in switch calls setSentryWalkInPolicy for THIS estate (and rolls back on refusal)', async () => {
        mutationImpl['sentryPortal:setSentryWalkInPolicy'] = async () => ({ success: true, walkInPolicy: 'disabled' });
        const host = await mount(<SentryVisitorAuthorisationPanel />);
        await pickFacility(host);
        await click(host.querySelector('[role="switch"]')!);
        expect(mutationCalls['sentryPortal:setSentryWalkInPolicy'][0]).toEqual({ firmId: 'firm-s1', propertyId: 'prop_1', walkInPolicy: 'disabled', userEmail: 'admin@blueharbour.ng', sessionToken: 'sess-admin-3333' });
        expect(host.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');

        mutationImpl['sentryPortal:setSentryWalkInPolicy'] = async () => { throw new Error('VMS_ADDON_REQUIRED: no'); };
        await click(host.querySelector('[role="switch"]')!);
        expect(host.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
        expect(addToast).toHaveBeenCalledWith(expect.stringContaining('VMS_ADDON_REQUIRED'), { type: 'error' });
    });

    it('an estate with no active hosts gets the honest empty state instead of a form', async () => {
        queryData['sentryDirectory:listSentryHosts'] = { hosts: [], total: 0, filters: {} };
        const host = await mount(<SentryVisitorAuthorisationPanel />);
        await pickFacility(host);
        expect(host.textContent).toContain('No active hosts at this facility yet.');
        expect(host.querySelector('[data-testid="sentry-authorise-form"]')).toBeNull();
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('SentryWalkInPanel (the gate walk-in recorder)', () => {
    it('a disabled estate shows the honest line — no form that would only fail', async () => {
        queryData['visitorManagement:getEstateWalkInPolicy'] = { walkInPolicy: 'disabled', windowHours: 4 };
        const host = await mount(<SentryWalkInPanel propertyId="prop_1" stationToken="station-token-1" />);
        expect(host.querySelector('[data-testid="sentry-walk-in"]')?.getAttribute('data-allowed')).toBe('false');
        expect(host.textContent).toContain('Walk-in recording is not enabled for this estate');
        expect(host.querySelector('[data-testid="sentry-walk-in-form"]')).toBeNull();
    });

    it('station session: record → recordWalkInVisitor exact args → the pass card hands the code back for verify & admit', async () => {
        mutationImpl['visitorManagement:recordWalkInVisitor'] = async () => ({ ...ISSUED, passRef: 'W9X2Y4Z6A8B2', visitorName: 'Ngozi Walkin', hostName: 'Ada Resident', unitName: 'B14', recordedBy: 'Main Gate', walkIn: true, message: undefined, visitorPhone: '' });
        const onRecorded = vi.fn();
        const host = await mount(<SentryWalkInPanel propertyId="prop_1" stationToken="station-token-1" onRecorded={onRecorded} />);
        expect(queryCalls['visitorManagement:getEstateWalkInPolicy'][0]).toEqual({ propertyId: 'prop_1' });
        expect(queryCalls['visitorManagement:listEstateHostsForGate'][0]).toEqual({ propertyId: 'prop_1', stationToken: 'station-token-1', portalToken: undefined });

        await click(labelled<HTMLButtonElement>(host, 'button', 'Record a walk-in'));
        await setValue(fieldByLabel(host, 'Visitor name'), 'Ngozi Walkin');
        await setValue(fieldByLabel(host, 'Visitor phone'), '08031234567');
        await setValue(fieldByLabel(host, 'Visiting'), 'ten_b14');
        await setValue(fieldByLabel(host, 'Visit type'), 'business');
        await setValue(fieldByLabel(host, 'Purpose / note'), 'Parcel for B14');
        await submit(host.querySelector('[data-testid="sentry-walk-in-form"]') as HTMLFormElement);
        expect(mutationCalls['visitorManagement:recordWalkInVisitor'][0]).toEqual({ propertyId: 'prop_1', stationToken: 'station-token-1', portalToken: undefined, visitorName: 'Ngozi Walkin', visitorPhone: '08031234567', hostTenancyId: 'ten_b14', purpose: 'Parcel for B14', visitType: 'business' });
        // the code is handed to the host surface the moment it exists…
        expect(onRecorded).toHaveBeenCalledWith('482917');
        // …and the card offers the explicit hand-off too
        const card = host.querySelector('[data-testid="sentry-pass-card"]')!;
        expect(card.getAttribute('data-kind')).toBe('walk_in');
        expect(card.textContent).toContain('Walk-in recorded — pass ready');
        expect(card.textContent).toContain('Main Gate');
        expect(card.textContent).toContain('Recorded by');
        await click(labelled<HTMLButtonElement>(card, 'button', 'Verify & admit'));
        expect(onRecorded).toHaveBeenCalledTimes(2);
        expect(onRecorded).toHaveBeenLastCalledWith('482917');
    });

    it('a phone-less walk-in sends undefined (the visitor is present) and an optional host is optional', async () => {
        mutationImpl['visitorManagement:recordWalkInVisitor'] = async () => ({ tokenCode: '112233', expiresAt: Date.now() + 3600000, visitorName: 'Courier', recordedBy: 'Main Gate', walkIn: true, visitorPhone: '' });
        const host = await mount(<SentryWalkInPanel propertyId="prop_1" stationToken="station-token-1" />);
        await click(labelled<HTMLButtonElement>(host, 'button', 'Record a walk-in'));
        await setValue(fieldByLabel(host, 'Visitor name'), 'Courier');
        await submit(host.querySelector('[data-testid="sentry-walk-in-form"]') as HTMLFormElement);
        expect(mutationCalls['visitorManagement:recordWalkInVisitor'][0]).toEqual({ propertyId: 'prop_1', stationToken: 'station-token-1', portalToken: undefined, visitorName: 'Courier', visitorPhone: undefined, hostTenancyId: undefined, purpose: undefined, visitType: 'personal' });
        expect(host.querySelector('[data-testid="sentry-walk-in"]')?.textContent).toContain('112233');
    });

    it('portal session: the hosts query + mutation carry the portal token; a refusal is shown as an alert with a way back', async () => {
        queryData['visitorManagement:listEstateHostsForGate'] = GATE_HOSTS;
        mutationImpl['visitorManagement:recordWalkInVisitor'] = async () => { throw new Error('WALK_IN_DISABLED: this estate has not enabled walk-in recording.'); };
        const host = await mount(<SentryWalkInPanel propertyId="prop_1" portalToken="portal-token-1" dark />);
        expect(queryCalls['visitorManagement:listEstateHostsForGate'][0]).toEqual({ propertyId: 'prop_1', stationToken: undefined, portalToken: 'portal-token-1' });
        await click(labelled<HTMLButtonElement>(host, 'button', 'Record a walk-in'));
        await setValue(fieldByLabel(host, 'Visitor name'), 'Late Guest');
        await submit(host.querySelector('[data-testid="sentry-walk-in-form"]') as HTMLFormElement);
        expect(mutationCalls['visitorManagement:recordWalkInVisitor'][0]).toMatchObject({ portalToken: 'portal-token-1', stationToken: undefined });
        expect(host.querySelector('[role="alert"]')?.textContent).toContain('WALK_IN_DISABLED');
        await click(labelled<HTMLButtonElement>(host, 'button', 'Back'));
        expect(host.querySelector('[role="alert"]')).toBeNull();
    });

    it('the query is not fired without a session (an anonymous surface never asks for the host list)', async () => {
        await mount(<SentryWalkInPanel propertyId="prop_1" />);
        expect(queryCalls['visitorManagement:listEstateHostsForGate']).toBeUndefined();
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('SentryVerifier — prefillCode (the walk-in hand-off)', () => {
    it('a handed-over code fills the box and auto-verifies through the SAME verify mutation', async () => {
        queryData['visitorManagement:getEstateWalkInPolicy'] = null;
        mutationImpl['visitorManagement:verifyToken'] = async () => ({ valid: true, visitorName: 'Ngozi Walkin', estateName: 'Blue Harbour Estate', unitName: 'B14', residentName: 'Ada Resident', passCategory: 'walk_in', visitType: 'personal', expiresAt: Date.now() + 3600000 });
        mutationImpl['visitorManagement:checkInVisitor'] = async () => ({ success: true, checkedInAt: Date.now() });
        const host = await mount(<SentryVerifier portalToken="portal-token-1" propertyId="prop_1" prefillCode="482917" />);
        await flush();
        expect(mutationCalls['visitorManagement:verifyToken'][0]).toEqual({ tokenCode: '482917', propertyId: 'prop_1', portalToken: 'portal-token-1' });
        expect(host.textContent).toContain('Ngozi Walkin');
        expect(host.textContent).toContain('Ada Resident');
        // the box kept the code, so Admit carries the possession proof
        const admit = labelled<HTMLButtonElement>(host, 'button', 'Admit');
        await click(admit);
        expect(mutationCalls['visitorManagement:checkInVisitor'][0]).toEqual({ tokenCode: '482917', propertyId: 'prop_1', portalToken: 'portal-token-1' });
    });

    it('an incomplete or malformed hand-off never fills the box', async () => {
        await mount(<SentryVerifier portalToken="portal-token-1" propertyId="prop_1" prefillCode="48291" />);
        await flush();
        expect(mutationCalls['visitorManagement:verifyToken']).toBeUndefined();
    });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('composition pins — where the Phase 2 surfaces are mounted', () => {
    it('/sentry portal: the walk-in recorder sits beside the verifier and hands codes over via prefillCode', () => {
        const portal = read('src/components/sentry/SentryPortal.tsx');
        expect(portal).toContain("import { SentryWalkInPanel } from './SentryWalkInPanel'");
        expect(portal).toContain('<SentryWalkInPanel');
        expect(portal).toContain('portalToken={session.token}');
        expect(portal).toContain('prefillCode={walkInCode}');
        expect(portal).toContain('onRecorded={setWalkInCode}');
        // the Phase 1 pins stand
        expect(portal).toContain('Verify Visitor Pass');
        expect(portal).toContain('CSO Security View');
    });

    it('/gatehouse terminal: the recorder mounts ONLY under a station session (the anonymous terminal never mints) and the existing gate pins survive', () => {
        const gate = read('src/components/portal/GatekeeperInterface.tsx');
        expect(gate).toContain('{station && (');
        expect(gate).toContain('<SentryWalkInPanel');
        expect(gate).toContain('stationToken={station.stationToken}');
        expect(gate).toContain('onRecorded={onIdentifierChange}');
        // the pre-existing gate contracts (roundSentry §4 / staffPasses / gatehouseAccounts pins)
        for (const pin of ['looksLikePin(value)', 'DENIAL_REASONS', 'Record denied entry', 'Access instructions', 'No code?']) {
            expect(gate).toContain(pin);
        }
        expect(gate).not.toContain('issueStaffPass');
        expect(gate).not.toContain('createArrivalRequest');
    });

    it('the authorisation panel owns the walk-in SWITCH; the gate panel never flips it', () => {
        expect(read('src/components/sentry/SentryVisitorAuthorisationPanel.tsx')).toContain('api.sentryPortal.setSentryWalkInPolicy');
        const walkIn = read('src/components/sentry/SentryWalkInPanel.tsx');
        expect(walkIn).not.toContain('api.sentryPortal.setSentryWalkInPolicy');
        expect(walkIn).toContain('api.visitorManagement.recordWalkInVisitor');
    });

    it('no raw form element was added anywhere in the Phase 2 surfaces (ADR-0004 ratchet)', () => {
        for (const f of [
            'src/components/sentry/SentryPassCard.tsx',
            'src/components/sentry/SentryHostDirectoryPanel.tsx',
            'src/components/sentry/SentryVisitorAuthorisationPanel.tsx',
            'src/components/sentry/SentryWalkInPanel.tsx',
        ]) {
            expect(read(f)).not.toMatch(/<(button|input|select|textarea)(?=[\s>/])/);
        }
    });
});

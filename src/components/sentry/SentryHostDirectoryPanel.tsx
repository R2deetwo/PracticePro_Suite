/**
 * SentryHostDirectoryPanel — the STANDALONE host / resident / authorised-person
 * directory (Sentry standalone productisation Phase 2; brief §7B, audit §10
 * item 2).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Mounted on /sentry/admin (SentryAdminSurface) — reachable WITHOUT the
 * Atrium workspace shell and WITHOUT the TenantPortal context that the
 * resident pass UI used to need. It manages the roster rows the onboarding
 * card writes (convex/sentryDirectory.ts → the same importRows write path):
 *
 *   • per-estate list with search (name / unit / external id / phone digits)
 *     and an active / inactive / all filter;
 *   • add a host (create) or edit one in place (unit, name, phone, external
 *     unit id) — never duplicates an occupied unit;
 *   • deactivate / reactivate — never deletes: a deactivated host keeps their
 *     history and passes, they just cannot be named on a NEW pass;
 *   • a deactivated host's unit is free for the next resident.
 *
 * Server-enforced, never trusted from here: admin session, firm binding,
 * the Sentry entitlement gate, roster-only scope (Atrium lease tenancies are
 * never managed through this panel) and capacity (units under management).
 */
import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Badge, Button, Input, Select, Skeleton } from '../ui';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { useGatehouseProperties } from '../../hooks/useGatehouseProperties';
import { CheckCircleIcon, EditIcon, ShieldCheckIcon, UserIcon, XCircleIcon } from '../../constants';

type StatusFilter = 'active' | 'inactive' | 'all';

interface HostRow {
    tenancyId: string;
    unitName: string | null;
    residentName: string | null;
    phone: string | null;
    externalUnitId: string | null;
    status: 'active' | 'inactive';
    hasPortalAccount: boolean;
}

const EMPTY_FORM = { unit: '', residentName: '', phone: '', externalUnitId: '' };

export const SentryHostDirectoryPanel: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const { addToast } = useUI();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const properties = useGatehouseProperties(firmId);
    const [propertyId, setPropertyId] = useState('');
    const [status, setStatus] = useState<StatusFilter>('active');
    const [q, setQ] = useState('');

    const directory = useQuery(
        api.sentryDirectory.listSentryHosts,
        firmId && propertyId && sessionToken
            ? { firmId, propertyId, status, q: q.trim() || undefined, userEmail, sessionToken }
            : 'skip',
    );
    const upsert = useMutation(api.sentryDirectory.upsertSentryHost);
    const setHostStatus = useMutation(api.sentryDirectory.setSentryHostStatus);

    const [form, setForm] = useState(EMPTY_FORM);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);

    const hosts = useMemo<HostRow[]>(() => directory?.hosts ?? [], [directory]);

    const estateOptions = useMemo(
        () => (properties ?? []).map((p) => ({ value: String(p.id), label: p.name || 'Estate' })),
        [properties],
    );

    // Choosing another estate clears the inline editor (rows are estate-scoped).
    const onEstateChange = (value: string) => {
        setPropertyId(value);
        setEditingId(null);
        setForm(EMPTY_FORM);
        setFormOpen(false);
    };

    const startAdd = () => {
        setEditingId(null);
        setForm(EMPTY_FORM);
        setFormOpen(true);
    };

    const startEdit = (host: HostRow) => {
        setEditingId(host.tenancyId);
        setForm({
            unit: host.unitName ?? '',
            residentName: host.residentName ?? '',
            phone: host.phone ?? '',
            externalUnitId: host.externalUnitId ?? '',
        });
        setFormOpen(true);
    };

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!propertyId || !form.unit.trim() || !form.residentName.trim() || !form.phone.trim() || busy) return;
        setBusy('save');
        try {
            const r: any = await upsert({
                firmId,
                propertyId,
                tenancyId: (editingId || undefined) as any,
                unit: form.unit.trim(),
                residentName: form.residentName.trim(),
                phone: form.phone.trim(),
                externalUnitId: form.externalUnitId.trim() || undefined,
                userEmail,
                sessionToken,
            });
            if (r.mode === 'created') addToast(`${form.residentName.trim()} added to Unit ${form.unit.trim()}.`, { type: 'success' });
            else if (r.mode === 'exists') addToast(`Unit ${form.unit.trim()} already has an active host — nothing duplicated.`, { type: 'info' });
            else addToast('Host updated.', { type: 'success' });
            setForm(EMPTY_FORM);
            setEditingId(null);
            setFormOpen(false);
        } catch (err: any) {
            addToast(err?.message?.replace(/^Uncaught Error: /, '') || 'Could not save the host — try again.', { type: 'error' });
        } finally {
            setBusy(null);
        }
    };

    const toggleStatus = async (host: HostRow) => {
        const next = host.status === 'active' ? 'inactive' : 'active';
        if (next === 'inactive' && !window.confirm(
            `Deactivate ${host.residentName || 'this host'} (Unit ${host.unitName ?? ''})? Their history and existing passes stay — they can no longer be named on a new pass, and the unit becomes free for the next resident.`,
        )) return;
        setBusy(host.tenancyId);
        try {
            await setHostStatus({ firmId, tenancyId: host.tenancyId as any, status: next, userEmail, sessionToken });
            addToast(next === 'inactive' ? 'Host deactivated.' : 'Host reactivated.', { type: 'success' });
        } catch (err: any) {
            addToast(err?.message?.replace(/^Uncaught Error: /, '') || 'Could not update the host — try again.', { type: 'error' });
        } finally {
            setBusy(null);
        }
    };

    const counts = useMemo(() => {
        const active = hosts.filter((h) => h.status === 'active').length;
        return { active, inactive: hosts.length - active };
    }, [hosts]);

    return (
        <section aria-label="Host directory" data-testid="sentry-host-directory">
            <p className="text-2xs text-slate-500 leading-relaxed mb-4 max-w-3xl">
                Residents, hosts and authorised persons at each facility — the people who can be named on a visitor
                pass. Add them here or import the roster under Facilities &amp; credentials. Deactivating a host never
                deletes their history.
            </p>

            {/* Estate + filters */}
            <div className="grid grid-cols-1 sm:grid-cols-[1.4fr_1fr_1fr] gap-3 items-end mb-4">
                <Select
                    label="Facility"
                    value={propertyId}
                    onChange={(e) => onEstateChange(e.target.value)}
                    options={[{ value: '', label: properties === null ? 'Loading facilities…' : 'Choose a facility…' }, ...estateOptions]}
                />
                <Select
                    label="Status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as StatusFilter)}
                    options={[
                        { value: 'active', label: `Active (${counts.active})` },
                        { value: 'inactive', label: `Inactive (${counts.inactive})` },
                        { value: 'all', label: 'All' },
                    ]}
                />
                <Input
                    label="Search"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Name, unit, external id or phone…"
                />
            </div>

            {!propertyId ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center">
                    <ShieldCheckIcon className="w-6 h-6 text-slate-400 mx-auto mb-2" aria-hidden="true" />
                    <p className="text-xs text-slate-600 font-semibold">Pick a facility to see its hosts.</p>
                    <p className="text-2xs text-slate-500 mt-1">
                        No facility yet? Create one under Facilities &amp; credentials above, then import the roster or add hosts here.
                    </p>
                </div>
            ) : (
                <>
                    {/* Host list */}
                    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-100 bg-slate-50">
                            <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Hosts · {propertyId ? estateOptions.find((o) => o.value === propertyId)?.label : ''}</h3>
                            <Button size="sm" variant="primary" className="!text-2xs" onClick={startAdd} disabled={formOpen}>
                                Add host
                            </Button>
                        </div>
                        {directory === undefined ? (
                            <div className="p-4 space-y-2" aria-busy="true" aria-label="Loading hosts">
                                <Skeleton className="h-10 w-full" />
                                <Skeleton className="h-10 w-full" />
                                <Skeleton className="h-10 w-2/3" />
                            </div>
                        ) : hosts.length === 0 ? (
                            <div className="p-6 text-center">
                                <UserIcon className="w-6 h-6 text-slate-300 mx-auto mb-2" aria-hidden="true" />
                                <p className="text-xs text-slate-600 font-semibold">
                                    {q.trim() ? `No hosts match “${q.trim()}”.` : status === 'inactive' ? 'No inactive hosts.' : 'No hosts yet for this facility.'}
                                </p>
                                {!q.trim() && status === 'active' && (
                                    <p className="text-2xs text-slate-500 mt-1">Add the first one above, or import the roster under Facilities &amp; credentials.</p>
                                )}
                            </div>
                        ) : (
                            <ul className="max-h-96 overflow-y-auto custom-scrollbar divide-y divide-slate-100" aria-label="Hosts">
                                {hosts.map((host) => (
                                    <li key={host.tenancyId} className="flex items-center gap-3 px-4 py-2.5" data-testid="sentry-host-row" data-status={host.status}>
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <span className="text-sm font-bold text-slate-900">{host.residentName || 'Unnamed host'}</span>
                                                {host.unitName && (
                                                    <span className="text-2xs font-mono text-slate-500">Unit {host.unitName}</span>
                                                )}
                                                <Badge tone={host.status === 'active' ? 'success' : 'neutral'} size="xs">{host.status === 'active' ? 'Active' : 'Inactive'}</Badge>
                                                {host.hasPortalAccount && (
                                                    <span className="text-3xs text-slate-400" title="This host has a resident portal account">portal</span>
                                                )}
                                            </div>
                                            <div className="text-2xs text-slate-500 mt-0.5 flex flex-wrap gap-x-3">
                                                {host.phone && <span className="font-mono">{host.phone}</span>}
                                                {host.externalUnitId && <span>External id: <span className="font-mono">{host.externalUnitId}</span></span>}
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                            <Button size="sm" variant="ghost" className="!text-2xs" onClick={() => startEdit(host)} disabled={busy !== null} aria-label={`Edit ${host.residentName || 'host'}`}>
                                                <EditIcon className="w-3.5 h-3.5" aria-hidden="true" /> Edit
                                            </Button>
                                            {host.status === 'active' ? (
                                                <Button size="sm" variant="ghost" className="!text-2xs !text-rose-600" loading={busy === host.tenancyId} onClick={() => toggleStatus(host)} aria-label={`Deactivate ${host.residentName || 'host'}`}>
                                                    <XCircleIcon className="w-3.5 h-3.5" aria-hidden="true" /> Deactivate
                                                </Button>
                                            ) : (
                                                <Button size="sm" variant="ghost" className="!text-2xs !text-emerald-700" loading={busy === host.tenancyId} onClick={() => toggleStatus(host)} aria-label={`Reactivate ${host.residentName || 'host'}`}>
                                                    <CheckCircleIcon className="w-3.5 h-3.5" aria-hidden="true" /> Reactivate
                                                </Button>
                                            )}
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>

                    {/* Add / edit form */}
                    {formOpen && (
                        <form onSubmit={submit} className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end" data-testid="sentry-host-form">
                            <div className="lg:col-span-5 flex items-center justify-between">
                                <p className="text-2xs font-bold uppercase tracking-wider text-slate-600">
                                    {editingId ? 'Edit host' : 'Add a host'}
                                </p>
                                <Button size="sm" variant="ghost" className="!text-2xs" onClick={() => { setFormOpen(false); setEditingId(null); }}>
                                    Cancel
                                </Button>
                            </div>
                            <Input label="Unit" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="B14" required />
                            <Input label="Resident / host name" value={form.residentName} onChange={(e) => setForm({ ...form, residentName: e.target.value })} placeholder="Ada Resident" required />
                            <Input label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="0803…" required inputMode="tel" />
                            <Input label="External unit id (optional)" value={form.externalUnitId} onChange={(e) => setForm({ ...form, externalUnitId: e.target.value })} placeholder="PMS-U-12" />
                            <Button type="submit" variant="primary" loading={busy === 'save'} disabled={busy !== null || !form.unit.trim() || !form.residentName.trim() || !form.phone.trim()}>
                                {editingId ? 'Save changes' : 'Add host'}
                            </Button>
                        </form>
                    )}
                </>
            )}
        </section>
    );
};

export default SentryHostDirectoryPanel;

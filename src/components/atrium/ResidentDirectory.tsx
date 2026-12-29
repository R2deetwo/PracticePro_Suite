/**
 * ResidentDirectory — ROUND E (Wave E2): the firm-wide resident directory.
 * ─────────────────────────────────────────────────────────────────────────
 * The roster the owner brief asked for (§2): every resident the tenancy
 * ledger knows about — INCLUDING residents who were never linked to a
 * Contact row (the E1 allocation only links a contact when
 * matchResidentContact finds one) and residents whose only record is a
 * pre-ledger backfill. One row per resident:
 *
 *   - union-merged across the ledger server-side (a row that bridges a
 *     contact-less identity and a contact-linked one merges them — the
 *     "same person twice" failure mode cannot happen),
 *   - current lease + outstanding service-charge balance at a glance,
 *   - select a row → the consolidated profile (ResidentProfilePanel).
 *
 * Hosted in BillingView as the "Residents" tab (product scope: Property),
 * beside its sibling consoles (Vacancies, Maintenance).
 *
 * Conventions honored here:
 *   - ui/ primitives ONLY for interactive elements (Input / Select) —
 *     zero raw interactive elements (ADR-0004 ratchet).
 *   - READ-ONLY console: lifecycle actions stay in TenancyLifecyclePanel
 *     (E1) — this surface is for finding and understanding residents.
 *   - Staff-only data: getResidentDirectory enforces requireStaffCaller +
 *     firm scoping server-side.
 */
import React, { useMemo, useState } from 'react';
import { useAction, useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { whatsappShareUrl } from '../../utils/whatsappShare';
import { useCoreState } from '../../contexts/CoreContext';
import { Badge, EmptyState, Input, Select, Button, Pagination } from '../ui';
import { ResidentProfilePanel } from '../details/ResidentProfilePanel';
import { SplitMasterDetail } from '../layout/SplitMasterDetail';
import { formatNaira } from '../../utils/formatting';
// Owner round 2026-12-18: the "who needs me next?" brain — named flags,
// deterministic score, display chips (pure module, unit-tested).
import { attentionChips, attentionFlags, attentionScore, hasAttention } from '../../utils/residentAttention';
// E4 (§5): sort + pagination through the shared pure list brain.
import { applyListControls, SortDirection } from '../../utils/listControls';
import { Users, Wallet, Wrench, ChevronDown, ChevronRight, Search, ArrowDownUp } from 'lucide-react';

/* eslint-disable @typescript-eslint/no-explicit-any */

type DirectoryEntry = {
    key: string | null;
    name: string | null;
    phone: string | null;
    email: string | null;
    contactId: string | null;
    userId: string | null;
    hasPortalAccount: boolean;
    active: boolean;
    currentTenancy: {
        unitId: string | null; unitKey: string | null; unitLabel: string;
        propertyId: string | null; startDate: string | null; endDate: string | null;
        rentAmount: number; paymentFrequency: string | null;
        /** Property-management scope snapshot (null on legacy rows). */
        rentManaged?: boolean | null;
        /** Date truth: a status-active row past its end date is EXPIRED. */
        leaseExpired?: boolean;
    } | null;
    totals: { tenancies: number; maintenanceCount: number };
    openMaintenance: { count: number; oldestDays: number | null } | null;
    outstanding: { amount: number; charges: number; unpaid: number; partial: number; paid: number; defaulters: number } | null;
};

// E4 (§5): the roster columns a manager actually orders residents by —
// plus the owner's 2026-12-18 "breeze through residents on the fly"
// attention order (deterministic score: expired lease > defaulter >
// balance > aged ticket > open ticket > ending soon > missing dates).
const RESIDENT_SORTERS: Record<string, (r: DirectoryEntry) => unknown> = {
    name: (r) => r.name,
    attention: (r) => attentionScore(r),
    leaseStart: (r) => r.currentTenancy?.startDate ?? null,
    leaseEnd: (r) => r.currentTenancy?.endDate ?? null,
    balance: (r) => r.outstanding?.amount ?? 0,
    maintenance: (r) => r.openMaintenance?.count ?? 0,
};
const RESIDENT_SORT_OPTIONS = [
    { value: 'attention', label: 'Sort: Needs attention' },
    { value: 'name', label: 'Sort: Name' },
    { value: 'leaseStart', label: 'Sort: Lease start' },
    { value: 'leaseEnd', label: 'Sort: Lease end' },
    { value: 'balance', label: 'Sort: Balance due' },
    { value: 'maintenance', label: 'Sort: Open maintenance' },
];

const day = (v: any): string => {
    if (v === null || v === undefined || v === '') return '—';
    const d = typeof v === 'number' ? new Date(v) : new Date(String(v));
    return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString();
};

export const ResidentDirectory: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const { coreState } = useCoreState();
    const { addToast } = useUI();
    // ROUND 54 (WhatsApp pipeline): the resident's one-click WhatsApp
    // opt-in (writes the linked contact record + sends the handshake when
    // the firm's welcome template is approved).
    const optInMutation = useMutation(api.whatsappOptIn.setContactWhatsAppOptIn);
    const handshakeMutation = useAction(api.whatsappOptIn.sendWhatsAppOptInHandshake);
    const [waBusyKey, setWaBusyKey] = useState<string | null>(null);
    const authArgs = currentUser?.email && bearerToken
        ? { sessionToken: bearerToken, userEmail: currentUser.email }
        : null;
    // Owner round 2026-12-18: the ONE-CLICK bridge — register every sitting
    // resident still living only on unit records onto the tenancy ledger
    // (firm-wide, idempotent). The roster lights up without re-entry.
    const backfillMutation = useMutation(api.tenancyLifecycle.backfillTenanciesFromUnits);
    const [importing, setImporting] = useState(false);
    const [importSummary, setImportSummary] = useState<string | null>(null);

    const handleBackfillImport = async () => {
        if (!authArgs) { addToast('Sign in to import residents.', { type: 'error' }); return; }
        setImporting(true);
        try {
            const res: any = await backfillMutation({ ...authArgs, firmId });
            const summary = res
                ? `Recorded ${res.recorded ?? 0} sitting tenanc${(res.recorded ?? 0) === 1 ? 'y' : 'ies'} from unit records · ${res.alreadyRecorded ?? 0} already recorded · ${res.vacant ?? 0} vacant unit${(res.vacant ?? 0) === 1 ? '' : 's'} skipped.`
                : 'Import finished.';
            setImportSummary(summary);
            addToast(summary, { type: (res?.recorded ?? 0) > 0 ? 'success' : 'info', duration: 8000 });
        } catch (e: any) {
            addToast(e?.message || 'Could not import sitting residents.', { type: 'error' });
        } finally {
            setImporting(false);
        }
    };

    const handleResidentWhatsAppOptIn = async (r: DirectoryEntry) => {
        if (!authArgs) { addToast('Sign in to opt this resident in.', { type: 'error' }); return; }
        if (!r.contactId) { addToast('This resident has no linked contact record to opt in.', { type: 'info' }); return; }
        setWaBusyKey(r.key || r.name || 'row');
        try {
            await optInMutation({ ...authArgs, contactId: r.contactId, optIn: true });
            const hs: any = await handshakeMutation({ ...authArgs, contactId: r.contactId }).catch((e: any) => ({ sent: false, reason: e?.message }));
            addToast(
                hs?.sent
                    ? `${r.name || 'Resident'} opted in — the welcome handshake was sent.`
                    : `${r.name || 'Resident'} opted in.${hs?.reason ? ` Handshake not sent: ${hs.reason}` : ''}`,
                { type: hs?.sent ? 'success' : 'info', duration: 7000 },
            );
        } catch (e: any) {
            addToast(e?.message || 'Could not record the opt-in.', { type: 'error' });
        } finally {
            setWaBusyKey(null);
        }
    };

    const firmId = coreState.firmDetails?.id || (currentUser as any)?.firmId || '';

    const [statusFilter, setStatusFilter] = useState<'all' | 'attention' | 'active' | 'past'>('all');
    const [search, setSearch] = useState('');
    const [selectedKey, setSelectedKey] = useState<string | null>(null);
    // E4 (§5): sort + pagination state — the page resets whenever the
    // filters narrow so the roster never lands on an empty page.
    const [sortKey, setSortKey] = useState('name');
    const [sortDir, setSortDir] = useState<SortDirection>('asc');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);

    const directory = useQuery(
        api.tenancyLifecycle.getResidentDirectory,
        firmId ? { firmId, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined } : 'skip'
    ) as { residents: DirectoryEntry[]; counts: { total: number; active: number; withOutstanding: number } } | undefined;

    const residents = directory?.residents ?? [];

    const filtered = useMemo(() => {
        let rows = residents;
        if (statusFilter === 'attention') rows = rows.filter((r) => hasAttention(attentionFlags(r)));
        if (statusFilter === 'active') rows = rows.filter((r) => r.active);
        if (statusFilter === 'past') rows = rows.filter((r) => !r.active);
        const q = search.trim().toLowerCase();
        if (q) {
            rows = rows.filter((r) =>
                (r.name || '').toLowerCase().includes(q) ||
                (r.email || '').toLowerCase().includes(q) ||
                (r.phone || '').toLowerCase().includes(q) ||
                (r.currentTenancy?.unitLabel || '').toLowerCase().includes(q)
            );
        }
        return rows;
    }, [residents, statusFilter, search]);

    // E4 (§5): sort + paginate through the shared pure brain (nulls last:
    // a past resident with no current lease sorts after every active one
    // when ordering by lease dates, not before them).
    const paged = useMemo(
        () => applyListControls(filtered, {
            sortKey: RESIDENT_SORTERS[sortKey] ?? RESIDENT_SORTERS.name,
            sortDir,
            page,
            pageSize,
        }),
        [filtered, sortKey, sortDir, page, pageSize]
    );

    if (directory === undefined) {
        return (
            <div className="flex items-center justify-center py-16">
                <div className="w-6 h-6 border-2 border-slate-300 dark:border-zinc-700 border-t-primary-600 rounded-full animate-spin" />
            </div>
        );
    }

    return (
        <div className="space-y-4">
            {/* KPI chips */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-white dark:bg-zinc-800 rounded-lg p-3 border border-slate-200 dark:border-zinc-700">
                    <p className="text-2xs font-bold text-slate-400 uppercase tracking-wider">Residents</p>
                    <p className="text-2xl font-black text-slate-800 dark:text-white">{directory.counts.total}</p>
                </div>
                <div className="bg-white dark:bg-zinc-800 rounded-lg p-3 border border-slate-200 dark:border-zinc-700">
                    <p className="text-2xs font-bold text-slate-400 uppercase tracking-wider">Active leases</p>
                    <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400">{directory.counts.active}</p>
                </div>
                <div className="bg-white dark:bg-zinc-800 rounded-lg p-3 border border-slate-200 dark:border-zinc-700">
                    <p className="text-2xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1"><Wallet className="w-3 h-3" /> With balance due</p>
                    <p className="text-2xl font-black text-red-600 dark:text-red-400">{directory.counts.withOutstanding}</p>
                </div>
                <div className="bg-white dark:bg-zinc-800 rounded-lg p-3 border border-slate-200 dark:border-zinc-700">
                    <p className="text-2xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1"><Wrench className="w-3 h-3" /> Open maintenance</p>
                    <p className="text-2xl font-black text-amber-600 dark:text-amber-400">
                        {residents.reduce((s, r) => s + (r.openMaintenance?.count ?? 0), 0)}
                    </p>
                </div>
            </div>

            {/* Filters */}
            <div className="flex flex-col sm:flex-row gap-3">
                <div className="w-full sm:w-44">
                    <Select
                        label="Status"
                        value={statusFilter}
                        onChange={(e) => { setStatusFilter(e.target.value as 'all' | 'attention' | 'active' | 'past'); setPage(1); }}
                        options={[
                            { value: 'all', label: 'All residents' },
                            { value: 'attention', label: 'Needs attention' },
                            { value: 'active', label: 'Active leases' },
                            { value: 'past', label: 'Past residents' },
                        ]}
                    />
                </div>
                <div className="flex-1">
                    <Input
                        label="Search"
                        placeholder="Name, phone, email, or unit…"
                        value={search}
                        onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                    />
                </div>
                {/* E4 (§5): sort key + direction — ui/ primitives, ratchet-safe. */}
                <div className="w-full sm:w-44">
                    <Select
                        label="Sort"
                        value={sortKey}
                        onChange={(e) => {
                            const k = e.target.value;
                            setSortKey(k);
                            // Attention reads most-urgent-first; text keys read A→Z.
                            setSortDir(k === 'attention' ? 'desc' : 'asc');
                            setPage(1);
                        }}
                        options={RESIDENT_SORT_OPTIONS}
                    />
                </div>
                <div className="flex items-end">
                    <Button
                        aria-label={sortDir === 'asc' ? 'Sort ascending' : 'Sort descending'}
                        title={sortDir === 'asc' ? 'Ascending' : 'Descending'}
                        icon={ArrowDownUp}
                        iconOnly
                        variant="secondary"
                        onClick={() => { setSortDir((d) => (d === 'asc' ? 'desc' : 'asc')); setPage(1); }}
                    />
                </div>
            </div>

            {/* Roster */}
            {filtered.length === 0 ? (
                <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 p-10 text-center">
                    {residents.length === 0 ? (
                        <div className="space-y-4">
                            <EmptyState
                                title="No residents yet"
                                description="Every resident the tenancy ledger knows about appears here with their full history."
                                icon={<Users className="w-8 h-8" />}
                            />
                            {/* Owner round 2026-12-18: sitting residents of pre-ledger
                                units live ONLY on the unit record — one click registers
                                them all (idempotent; vacant units are skipped). */}
                            <div className="flex flex-col items-center gap-2 pb-2">
                                <Button
                                    variant="primary"
                                    disabled={importing}
                                    onClick={() => void handleBackfillImport()}
                                >
                                    {importing ? 'Scanning unit records…' : 'Import sitting residents from unit records'}
                                </Button>
                                <p className="text-2xs text-slate-400 dark:text-zinc-500 max-w-md">
                                    One click — every occupied unit with a resident on its record is registered on the tenancy ledger. Nothing is re-entered, nothing is duplicated.
                                </p>
                                {importSummary && <p className="text-2xs text-slate-500 dark:text-zinc-400 max-w-md">{importSummary}</p>}
                            </div>
                        </div>
                    ) : (
                        <p className="text-sm text-slate-400">No residents match the current filters.</p>
                    )}
                </div>
            ) : (
                <div className="min-h-[520px] rounded-lg border border-slate-200 dark:border-zinc-700 overflow-hidden">
                    <SplitMasterDetail
                        title="Resident Profile"
                        resizable
                        storageKey="residents-directory"
                        defaultMaster={420}
                        minMaster={300}
                        maxMaster={560}
                        isDetailVisible={selectedKey !== null}
                        onCloseDetail={() => setSelectedKey(null)}
                        sidebarContent={
                            <div className="p-2 space-y-2">
                                {paged.pageRows.map((r) => {
                                    const isOpen = selectedKey !== null && r.key === selectedKey;
                                    const outstanding = r.outstanding;
                                    return (
                                        <div
                                            key={r.key ?? r.name ?? 'resident'}
                                            className={`bg-white dark:bg-zinc-800 rounded-lg border p-3 cursor-pointer transition-colors ${
                                                isOpen
                                                    ? 'border-primary-400 dark:border-primary-700 bg-primary-50/40 dark:bg-primary-950/20'
                                                    : 'border-slate-200 dark:border-zinc-700 hover:border-slate-300 dark:hover:border-zinc-600'
                                            }`}
                                            onClick={() => setSelectedKey(isOpen ? null : (r.key ?? null))}
                                        >
                                            <div className="flex items-start justify-between gap-3">
                                                <div className="min-w-0">
                                                    <p className="text-sm font-bold text-slate-800 dark:text-white truncate">
                                                        {r.name || 'Resident'}
                                                    </p>
                                                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                                                        {r.currentTenancy
                                                            ? `${r.currentTenancy.unitLabel} · ${day(r.currentTenancy.startDate)} → ${day(r.currentTenancy.endDate)} · ${r.currentTenancy.rentManaged === false ? 'rent not managed' : r.currentTenancy.rentAmount ? formatNaira(r.currentTenancy.rentAmount) + (r.currentTenancy.paymentFrequency ? ` / ${String(r.currentTenancy.paymentFrequency).toLowerCase()}` : '') : 'rent not recorded'}`
                                                            : `${r.totals.tenancies} past tenanc${r.totals.tenancies === 1 ? 'y' : 'ies'}`}
                                                        {r.phone ? ` · ${r.phone}` : ''}
                                                        {r.email ? ` · ${r.email}` : ''}
                                                        {r.hasPortalAccount ? ' · portal' : ''}
                                                    </p>
                                                    {(() => {
                                                        const chips = attentionChips(r);
                                                        if (chips.length === 0) return null;
                                                        return (
                                                            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                                                {chips.map((c) => (
                                                                    <span
                                                                        key={c.key}
                                                                        className={`px-2 py-0.5 rounded-full text-2xs font-bold ${
                                                                            c.tone === 'danger'
                                                                                ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                                                                                : c.tone === 'warning'
                                                                                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                                                                                    : 'bg-slate-100 text-slate-600 dark:bg-zinc-700/60 dark:text-zinc-300'
                                                                        }`}
                                                                    >
                                                                        {c.label}
                                                                    </span>
                                                                ))}
                                                            </div>
                                                        );
                                                    })()}
                                                    {r.phone ? (
                                                        <div className="flex items-center gap-1.5 mt-1.5">
                                                            <a
                                                                href={whatsappShareUrl(r.phone, `Hello ${r.name || 'resident'}, this is a message from your estate office.`)}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                onClick={(e) => e.stopPropagation()}
                                                                className="px-2.5 py-1 rounded-lg text-3xs font-black uppercase tracking-widest bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
                                                                title="Open this WhatsApp thread"
                                                            >
                                                                Start Chat
                                                            </a>
                                                            {r.contactId ? (
                                                                <Button
                                                                    variant="bare"
                                                                    disabled={waBusyKey === (r.key || r.name || 'row')}
                                                                    onClick={(e) => { e.stopPropagation(); void handleResidentWhatsAppOptIn(r); }}
                                                                    className="px-2.5 py-1 rounded-lg text-3xs font-black uppercase tracking-widest bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50 disabled:pointer-events-none transition-colors"
                                                                >
                                                                    {waBusyKey === (r.key || r.name || 'row') ? 'Opting in…' : 'WhatsApp Opt-In'}
                                                                </Button>
                                                            ) : null}
                                                        </div>
                                                    ) : null}
                                                </div>
                                                <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                                                    {r.active
                                                        ? (outstanding && outstanding.amount > 0
                                                            ? <Badge tone="danger">{formatNaira(outstanding.amount)} due</Badge>
                                                            : <Badge tone="success">Active · no balance</Badge>)
                                                        : <Badge tone="neutral">Past resident</Badge>}
                                                    {outstanding && outstanding.defaulters > 0 && (
                                                        <span className="text-2xs font-bold text-amber-600 dark:text-amber-400">
                                                            {outstanding.defaulters} defaulter charge{outstanding.defaulters === 1 ? '' : 's'}
                                                        </span>
                                                    )}
                                                    {isOpen
                                                        ? <ChevronDown className="w-4 h-4 text-slate-400" />
                                                        : <ChevronRight className="w-4 h-4 text-slate-400" />}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        }
                        detailContent={(() => {
                            const selectedResident = paged.pageRows.find((r) => selectedKey !== null && r.key === selectedKey)
                                || residents.find((r) => selectedKey !== null && r.key === selectedKey);
                            if (!selectedResident) {
                                return (
                                    <div className="h-full min-h-[320px] flex items-center justify-center p-6 text-center text-sm text-slate-500 dark:text-zinc-400">
                                        Select a resident from the directory to inspect their consolidated profile, tenancies, and balances.
                                    </div>
                                );
                            }
                            return (
                                <div className="p-4">
                                    <ResidentProfilePanel
                                        firmId={firmId}
                                        contactId={selectedResident.contactId}
                                        tenantUserId={selectedResident.userId}
                                        contactName={selectedResident.name}
                                        contactEmail={selectedResident.email}
                                        contactPhone={selectedResident.phone}
                                    />
                                </div>
                            );
                        })()}
                    />
                </div>
            )}

            {/* E4 (§5): shared pagination footer (ui primitive). */}
            <Pagination
                page={paged.page}
                pageCount={paged.pageCount}
                total={paged.total}
                from={paged.from}
                to={paged.to}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
            />

            {residents.length > 0 && (
                <div className="space-y-1">
                    <p className="text-2xs text-slate-400 dark:text-zinc-500 flex items-center gap-1">
                        <Search className="w-3 h-3" />
                        The roster is derived from the tenancy ledger — residents never linked to a contact row still appear. Lifecycle actions live on the property (Units tab → Tenancy Lifecycle).
                    </p>
                    <Button
                        variant="bare"
                        disabled={importing}
                        onClick={() => void handleBackfillImport()}
                        className="text-2xs font-bold text-primary-600 dark:text-primary-400 hover:underline disabled:opacity-50"
                    >
                        {importing ? 'Scanning unit records…' : 'Import sitting residents from unit records'}
                    </Button>
                    {importSummary && <p className="text-2xs text-slate-500 dark:text-zinc-400">{importSummary}</p>}
                </div>
            )}
        </div>
    );
};

export default ResidentDirectory;

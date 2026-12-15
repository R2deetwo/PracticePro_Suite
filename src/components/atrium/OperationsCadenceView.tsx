/**
 * OperationsCadenceView — the Atrium PM/FM/CSO unified cadence workspace
 * (owner brief 2026-12-15, Chunk 2).
 * ─────────────────────────────────────────────────────────────────────────
 * ONE workspace, never separate PM/FM pages:
 *
 *   • ROLE-FILTERED VIEWS — one-click lens pills (All | PM | FM | Shared).
 *     The lens defaults to the signed-in user's primary operational role
 *     (users.operationalRole, self-service), so a Facilities lead lands on
 *     FM and can still inspect cross-domain items in one tap.
 *   • OPERATING MODEL — per estate: 'shared' (co-equal PM + FM peer domain
 *     leads; deliberately NO rank between them, governed by domain-scoped
 *     permissions + authenticated audit) or 'merged' (one operator/team
 *     holds both — common in smaller portfolios). Saved through
 *     estateOperations.saveEstateOperatingModel with an audit row.
 *   • ROLE & RESPONSIBILITY MATRIX — PM (business, financial & legal
 *     health), FM (physical environment, MEP, security coordination & HSE),
 *     and the CSO security reporting line.
 *   • OPERATIONAL CADENCE — Weekly / Monthly / Quarterly / Annual
 *     checklists with one-click "create task" (real Atrium tasks via the
 *     newTask modal, prefilled).
 *
 * Product scope: deep estate operations belong to ATRIUM (and Komplete's
 * property bridge). Standalone Vega never sees this view (route guard +
 * sidebar gate). Design tokens: CARD_ELEVATED, BORDER_STANDARD, primary-*,
 * true OLED dark mode via the zinc dark pairs.
 */
import React, { useMemo, useState, useEffect } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { Briefcase, Wrench, ShieldCheck, Plus, CalendarDays, Info } from 'lucide-react';

import { useAuth } from '../../contexts/AuthContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useUI } from '../../contexts/UIContext';
import { Button } from '../ui';
import { DisclosureGroup } from '../ui/DisclosureGroup';
import { FilterChipBar } from '../ui/FilterChipBar';
import { CARD_ELEVATED, BORDER_STANDARD, SECTION_TITLE } from '../../utils/designTokens';

// ─── Types ───────────────────────────────────────────────────────────────
type Lens = 'all' | 'pm' | 'fm' | 'shared';
type Domain = 'pm' | 'fm' | 'shared' | 'cso';
type CadenceKey = 'weekly' | 'monthly' | 'quarterly' | 'annual';

interface CadenceItem {
    title: string;
    detail: string;
    domain: Domain;
}

// ─── The cadence content (owner brief, verbatim duties) ─────────────────
const CADENCE: Record<CadenceKey, { label: string; description: string; items: CadenceItem[] }> = {
    weekly: {
        label: 'Weekly',
        description: 'The running heartbeat — reconcile, inspect, review.',
        items: [
            { title: 'Generator runtime & diesel/power reconciliation', detail: 'Reconcile diesel purchases and generator runtime against power bills; flag leaks, theft indicators and refill needs.', domain: 'fm' },
            { title: 'Common-area & waste inspection', detail: 'Walk the estate: landscaping, cleaning, waste disposal, parking order and common-area lighting.', domain: 'fm' },
            { title: 'Open maintenance ticket SLA review', detail: 'Review every open ticket against its SLA; chase vendors on anything breaching or about to breach.', domain: 'fm' },
            { title: 'Security / gatehouse incident log review', detail: 'Review the gate log with the CSO: incidents, overstayed visitors, staff pass anomalies, CCTV gaps.', domain: 'cso' },
        ],
    },
    monthly: {
        label: 'Monthly',
        description: 'Collections, vendors and the plant keep their rhythm.',
        items: [
            { title: 'Service charge & utility collection / arrears audit', detail: 'Audit collections vs billing, age the arrears, and trigger the reminder ladder for delinquent accounts.', domain: 'pm' },
            { title: 'Vendor performance & invoice sign-off', detail: 'Score vendors on the month (SLAs, reworks, responsiveness) and sign off invoices only on verified work.', domain: 'fm' },
            { title: 'Water treatment & MEP preventive service checks', detail: 'Scheduled preventive servicing: water treatment, pumps, HVAC, elevators, transformers and panels.', domain: 'fm' },
            { title: 'Resident notices & feedback summary', detail: 'Summarise resident feedback and the notices served; brief the exco on sentiment and follow-ups.', domain: 'pm' },
        ],
    },
    quarterly: {
        label: 'Quarterly',
        description: 'Readiness, the plant\'s major service, and the money story.',
        items: [
            { title: 'Fire safety & HSE / security readiness audit', detail: 'Fire extinguishers and hydrants, emergency drill records, electrical & fuel safety, perimeter lighting and CCTV coverage.', domain: 'shared' },
            { title: 'Preventive servicing of major plant', detail: 'Generators, HVAC and lifts: the quarterly major service with vendor sign-off logged against each unit of plant.', domain: 'fm' },
            { title: 'Budget-vs-actual variance report', detail: 'Service-charge budget vs actuals for the quarter, delivered to property owners / the estate exco with commentary.', domain: 'pm' },
            { title: 'Lease expiry & renewal pipeline (90-day lookahead)', detail: 'Every lease expiring in the next 90 days: renewal outreach, rent review positions and vacancy risk.', domain: 'pm' },
        ],
    },
    annual: {
        label: 'Annual (Year-start & year-end)',
        description: 'The year\'s big rocks — budget, certifications, the full audit.',
        items: [
            { title: 'Annual estate service-charge budget & tariff review', detail: 'Set the coming year\'s service charge, tariffs and budget with the exco; publish the breakdown to residents.', domain: 'pm' },
            { title: 'Statutory insurance & safety certifications renewal', detail: 'Fire certifications, statutory insurance and safety certificates: renew before lapse, never after.', domain: 'fm' },
            { title: 'Comprehensive structural / MEP condition audit', detail: 'Full condition survey of structures and MEP infrastructure; feed findings into the CapEx plan.', domain: 'fm' },
            { title: 'Annual owner / estate general meeting operational report', detail: 'The year\'s operational report for the AGM: financials, maintenance, security and the coming year\'s plan.', domain: 'shared' },
        ],
    },
};

const DOMAIN_META: Record<Domain, { label: string; short: string; icon: React.ReactNode }> = {
    pm: { label: 'Property Manager', short: 'PM', icon: <Briefcase className="w-3.5 h-3.5" aria-hidden="true" /> },
    fm: { label: 'Facilities Manager', short: 'FM', icon: <Wrench className="w-3.5 h-3.5" aria-hidden="true" /> },
    shared: { label: 'Shared / Cross-domain', short: 'Shared', icon: <CalendarDays className="w-3.5 h-3.5" aria-hidden="true" /> },
    cso: { label: 'Security (CSO)', short: 'CSO', icon: <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" /> },
};

/** Does an item show under a lens? Shared/CSO items are cross-domain: they
 *  appear under PM, FM and All (they are the handoffs); the Shared lens
 *  shows ONLY them, for inspecting cross-domain obligations. */
function itemVisible(item: CadenceItem, lens: Lens): boolean {
    if (lens === 'all') return true;
    if (lens === 'shared') return item.domain === 'shared' || item.domain === 'cso';
    if (lens === 'pm') return item.domain === 'pm' || item.domain === 'shared' || item.domain === 'cso';
    if (lens === 'fm') return item.domain === 'fm' || item.domain === 'shared' || item.domain === 'cso';
    return true;
}

// ─── Component ───────────────────────────────────────────────────────────
const OperationsCadenceView: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const { coreState } = useCoreState();
    const { openModal, addToast, navigateTo } = useUI();

    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    // ── Estate picker: the firm's distinct estates (same address-keyed
    //    grouping the property list uses — one representative per estate).
    const estates = useMemo(() => {
        const props: any[] = (coreState.properties || []);
        const byKey = new Map<string, any>();
        for (const p of props) {
            if (!p?._id && !p?.id) continue;
            const key = String(p.address || p.name || p._id || p.id).toLowerCase().trim();
            if (!byKey.has(key)) byKey.set(key, p);
        }
        return [...byKey.values()];
    }, [coreState.properties]);

    const [estateId, setEstateId] = useState<string>('');
    useEffect(() => {
        if (!estateId && estates.length > 0) {
            setEstateId(String(estates[0]._id ?? estates[0].id));
        }
    }, [estates, estateId]);
    const selectedEstate = estates.find(e => String(e._id ?? e.id) === estateId) || null;

    // ── Per-estate operations settings (model + retention read).
    const opsSettings = useQuery(
        api.estateOperations.getEstateOperationsSettings,
        firmId && estateId
            ? { firmId, propertyId: estateId, userEmail, sessionToken }
            : 'skip',
    );
    const operatingModel: 'shared' | 'merged' =
        opsSettings?.operatingModel === 'merged' ? 'merged' : 'shared';

    const saveModel = useMutation(api.estateOperations.saveEstateOperatingModel);
    const saveRole = useMutation(api.estateOperations.setOperationalRole);
    const [savingModel, setSavingModel] = useState(false);

    const handleSaveModel = async (model: 'shared' | 'merged') => {
        if (!firmId || !estateId || savingModel) return;
        if (model === operatingModel) return;
        setSavingModel(true);
        try {
            await saveModel({
                firmId,
                propertyId: estateId,
                operatingModel: model,
                userEmail,
                sessionToken,
            });
            addToast(
                model === 'merged'
                    ? 'Operating model set to Merged — one operator holds both PM and FM for this estate.'
                    : 'Operating model set to Shared — PM and FM are co-equal peer domain leads for this estate.',
                { type: 'success' },
            );
        } catch (err: any) {
            addToast(err?.message || 'Could not save the operating model.', { type: 'error' });
        } finally {
            setSavingModel(false);
        }
    };

    // ── Lens: defaults to the signed-in user's primary operational role.
    const storedRole = (currentUser as any)?.operationalRole;
    const [lens, setLens] = useState<Lens>(
        storedRole === 'pm' ? 'pm' : storedRole === 'fm' ? 'fm' : 'all',
    );
    const handleLensChange = (next: Lens) => {
        setLens(next);
        // Persist as the user's default lens (self-service, own record only).
        if (!firmId) return;
        const role = next === 'pm' ? 'pm' : next === 'fm' ? 'fm' : null;
        saveRole({ role: role ?? undefined, userEmail, sessionToken })
            .then(() => {
                if (role) addToast(`Default lens saved — you'll land on ${next.toUpperCase()}.`, { type: 'success', duration: 4000 });
            })
            .catch(() => { /* best-effort: the lens still applies for this session */ });
    };

    // ── Cadence lens counts (for the pills).
    const allItems = useMemo(
        () => (Object.keys(CADENCE) as CadenceKey[]).flatMap(k => CADENCE[k].items),
        [],
    );
    const lensCounts = useMemo(() => ({
        all: allItems.length,
        pm: allItems.filter(i => itemVisible(i, 'pm')).length,
        fm: allItems.filter(i => itemVisible(i, 'fm')).length,
        shared: allItems.filter(i => itemVisible(i, 'shared')).length,
    }), [allItems]);

    const createTask = (cadence: CadenceKey, item: CadenceItem) => {
        openModal('newTask', null, {
            title: `[${CADENCE[cadence].label}] ${item.title}`,
            description: `${item.detail}\n\n(Created from the Operations cadence — ${DOMAIN_META[item.domain].label} duty, ${CADENCE[cadence].label.toLowerCase()} cycle.)`,
            priority: 'Medium',
            assignedUsers: currentUser?.id ? [currentUser.id] : undefined,
        });
    };

    const estateLabel = selectedEstate
        ? String(selectedEstate.name || selectedEstate.address || selectedEstate.title || 'this estate')
        : 'your estate';

    return (
        <div className="flex-grow flex flex-col overflow-hidden bg-slate-50 dark:bg-zinc-900">
            {/* ── Header ── */}
            <header className="sticky top-0 z-30 glass flex-shrink-0 py-2.5 px-4 sm:px-6 lg:px-8 shadow-sm border-b border-slate-200 dark:border-zinc-700">
                <div className="flex flex-wrap items-center gap-3 justify-between">
                    <div className="min-w-0">
                        <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight leading-tight">
                            Estate Operations
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                            One workspace for PM, FM and the CSO chain — duties, cadence and handoffs for {estateLabel}.
                        </p>
                    </div>
                    {estates.length > 1 && (
                        <select
                            value={estateId}
                            onChange={e => setEstateId(e.target.value)}
                            aria-label="Estate"
                            className="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm font-semibold text-slate-700 dark:text-zinc-200 max-w-[240px]"
                        >
                            {estates.map(e => (
                                <option key={String(e._id ?? e.id)} value={String(e._id ?? e.id)}>
                                    {String(e.name || e.address || e.title || 'Estate')}
                                </option>
                            ))}
                        </select>
                    )}
                </div>
            </header>

            <div className="flex-grow overflow-y-auto custom-scrollbar px-4 sm:px-6 lg:px-8 py-6 space-y-5 max-w-5xl w-full mx-auto">
                {/* ── Lens + operating model ── */}
                <div className={`rounded-2xl ${CARD_ELEVATED} p-4 sm:p-5 space-y-4`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                            <h3 className={SECTION_TITLE}>Who's lens is this?</h3>
                            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 max-w-xl">
                                One tap cross-checks any domain. Your choice is remembered as your default lens
                                ({(currentUser as any)?.operationalRole === 'pm' || (currentUser as any)?.operationalRole === 'fm' ? `currently ${String((currentUser as any).operationalRole).toUpperCase()}` : 'currently All'}).
                            </p>
                        </div>
                        <FilterChipBar<Lens>
                            ariaLabel="Role lens"
                            value={lens}
                            onChange={handleLensChange}
                            options={[
                                { key: 'all', label: 'All', count: lensCounts.all },
                                { key: 'pm', label: 'PM', count: lensCounts.pm },
                                { key: 'fm', label: 'FM', count: lensCounts.fm },
                                { key: 'shared', label: 'Shared', count: lensCounts.shared },
                            ]}
                        />
                    </div>

                    <div className={`pt-4 border-t ${BORDER_STANDARD} flex flex-wrap items-center justify-between gap-3`}>
                        <div className="min-w-0">
                            <h3 className={SECTION_TITLE}>Operating model — {estateLabel}</h3>
                            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 max-w-xl">
                                {operatingModel === 'shared'
                                    ? 'Shared peer roles: PM and FM are co-equal domain leads. No rank between them — each leads their domain, governed by domain-scoped permissions and authenticated audit rows (actor, timestamp, estate scope) on sensitive actions.'
                                    : 'Merged: one operator / team holds both PM and FM (common in smaller portfolios). The duty book below becomes that operator\'s full remit; the lens pills still work for planning.'}
                            </p>
                        </div>
                        <div className="flex items-center rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 overflow-hidden" role="group" aria-label="Operating model">
                            {(['shared', 'merged'] as const).map(m => (
                                <Button
                                    key={m}
                                    size="sm"
                                    variant="bare"
                                    aria-pressed={operatingModel === m}
                                    disabled={savingModel || !estateId}
                                    onClick={() => handleSaveModel(m)}
                                    className={`rounded-none px-3 text-2xs font-bold uppercase tracking-wide ${
                                        operatingModel === m
                                            ? 'bg-primary-600 text-white'
                                            : 'text-slate-500 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-700'
                                    }`}
                                >
                                    {m === 'shared' ? 'Shared peers' : 'Merged'}
                                </Button>
                            ))}
                        </div>
                    </div>
                </div>

                {/* ── CSO security reporting line ── */}
                <div className={`rounded-2xl ${CARD_ELEVATED} p-4 sm:p-5`}>
                    <div className="flex items-start gap-3">
                        <div className="flex-shrink-0 w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800/50 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                            <h3 className={SECTION_TITLE}>Security reporting line (CSO)</h3>
                            <p className="text-sm text-slate-600 dark:text-zinc-300 leading-relaxed mt-1.5">
                                Gatehouse and security guards ordinarily report to the <strong>Chief Security Officer</strong>
                                (or directly to the <strong>FM / merged lead</strong> where no CSO exists). The CSO coordinates
                                day-to-day physical access, gatehouse stations, visitor and staff passes, and the incident log
                                with the <strong>Facilities Manager</strong>, and escalates resident, rule or contract matters to the
                                <strong> Property Manager</strong> or estate leadership. <strong>Both PM and FM receive urgent security and
                                emergency alerts.</strong>
                            </p>
                            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-2 flex items-start gap-1.5">
                                <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" aria-hidden="true" />
                                Security &amp; gatehouse logs are retained for {opsSettings?.logRetentionDays ?? 90} days
                                {opsSettings?.logRetentionDays === 90 ? ' (the default)' : ''} and purged on schedule —
                                configurable per estate in Security &amp; Access.
                            </p>
                        </div>
                    </div>
                </div>

                {/* ── Role & responsibility matrix ── */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className={`rounded-2xl ${CARD_ELEVATED} p-4 sm:p-5`}>
                        <div className="flex items-center gap-2.5 mb-3">
                            <div className="w-8 h-8 rounded-lg bg-primary-50 dark:bg-primary-900/20 border border-primary-200 dark:border-primary-800/50 flex items-center justify-center text-primary-600 dark:text-primary-400">
                                <Briefcase className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div>
                                <h3 className={SECTION_TITLE}>Property Manager (PM)</h3>
                                <p className="text-2xs text-slate-400 dark:text-zinc-500 uppercase tracking-widest">Business, financial &amp; legal health — NOI &amp; compliance</p>
                            </div>
                        </div>
                        <ul className="space-y-2.5 text-sm text-slate-600 dark:text-zinc-300">
                            <li><strong className="text-slate-800 dark:text-white">Financial management:</strong> service charge &amp; rent budgeting, billing, collections, arrears tracking, owner financial statements.</li>
                            <li><strong className="text-slate-800 dark:text-white">Leasing &amp; tenant relations:</strong> vacancy marketing, tenant vetting, lease execution, renewals, rent reviews, dispute resolution.</li>
                            <li><strong className="text-slate-800 dark:text-white">Legal &amp; statutory compliance:</strong> Nigerian tenancy compliance (e.g. Lagos State Tenancy Law 2011), statutory quit/demand notices, lease covenant enforcement, record-keeping.</li>
                            <li><strong className="text-slate-800 dark:text-white">Asset strategy:</strong> CapEx planning and value-improvement recommendations.</li>
                        </ul>
                    </div>
                    <div className={`rounded-2xl ${CARD_ELEVATED} p-4 sm:p-5`}>
                        <div className="flex items-center gap-2.5 mb-3">
                            <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 flex items-center justify-center text-amber-600 dark:text-amber-400">
                                <Wrench className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div>
                                <h3 className={SECTION_TITLE}>Facilities Manager (FM)</h3>
                                <p className="text-2xs text-slate-400 dark:text-zinc-500 uppercase tracking-widest">Physical environment, MEP, security coordination &amp; HSE — uptime &amp; safety</p>
                            </div>
                        </div>
                        <ul className="space-y-2.5 text-sm text-slate-600 dark:text-zinc-300">
                            <li><strong className="text-slate-800 dark:text-white">Preventive &amp; corrective maintenance:</strong> generators/diesel plants, transformers/inverters, elevators, HVAC, plumbing, water treatment, common-area upkeep.</li>
                            <li><strong className="text-slate-800 dark:text-white">Vendor &amp; contractor supervision (incl. security):</strong> CSO/guard coordination, cleaning crews, waste disposal, landscaping, specialist technicians — SLAs, job verification, sign-off.</li>
                            <li><strong className="text-slate-800 dark:text-white">HSE &amp; physical security:</strong> fire extinguisher/hydrant readiness, emergency drills, electrical/fuel safety, gatehouse/access/CCTV/incident readiness, environmental compliance.</li>
                            <li><strong className="text-slate-800 dark:text-white">Utilities &amp; common-area operations:</strong> power/diesel tracking, water supply, parking, gatehouse/visitor infrastructure.</li>
                        </ul>
                    </div>
                </div>

                {/* ── Notification routing (the honest model) ── */}
                <div className={`rounded-2xl ${CARD_ELEVATED} p-4 sm:p-5`}>
                    <h3 className={SECTION_TITLE}>Notification routing — who hears what</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
                        <div className={`rounded-lg border ${BORDER_STANDARD} p-3 bg-slate-50/60 dark:bg-zinc-800/40`}>
                            <p className="text-2xs font-black uppercase tracking-widest text-primary-600 dark:text-primary-400 mb-1.5">PM-focused</p>
                            <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">Leases, renewals, rent &amp; service-charge billing, arrears and payment proofs, tenancy disputes, statutory notice timelines, owner financial reports.</p>
                        </div>
                        <div className={`rounded-lg border ${BORDER_STANDARD} p-3 bg-slate-50/60 dark:bg-zinc-800/40`}>
                            <p className="text-2xs font-black uppercase tracking-widest text-amber-600 dark:text-amber-400 mb-1.5">FM-focused</p>
                            <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">Maintenance/fault tickets, generator/power/water &amp; MEP alerts, vendor SLAs, HSE/safety reminders, gatehouse/CSO escalations.</p>
                        </div>
                        <div className={`rounded-lg border ${BORDER_STANDARD} p-3 bg-slate-50/60 dark:bg-zinc-800/40`}>
                            <p className="text-2xs font-black uppercase tracking-widest text-rose-600 dark:text-rose-400 mb-1.5">Shared / cross-domain</p>
                            <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">Estate-wide emergencies, security incidents, cross-domain resident escalations, threshold-gated vendor/financial approvals, overdue cadence items.</p>
                        </div>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-3">
                        Delivery rides each user's own channels (in-app, email, WhatsApp) and event toggles — set yours in
                        <button type="button" onClick={() => navigateTo('settings', null, { section: 'notification-settings' })} className="text-primary-600 dark:text-primary-400 font-semibold hover:underline ml-1">
                            Settings → Notifications
                        </button>. Cadence tasks you create notify their assignees the moment they're assigned.
                    </p>
                </div>

                {/* ── The cadence checklists ── */}
                <div className="space-y-3">
                    <h3 className={SECTION_TITLE}>Operating cadence — {lens === 'all' ? 'full estate calendar' : `${lens.toUpperCase()} lens`}</h3>
                    {(Object.keys(CADENCE) as CadenceKey[]).map(k => {
                        const group = CADENCE[k];
                        const items = group.items.filter(i => itemVisible(i, lens));
                        if (items.length === 0) return null;
                        return (
                            <DisclosureGroup
                                key={k}
                                title={group.label}
                                badge={`${items.length} item${items.length === 1 ? '' : 's'}`}
                                description={group.description}
                                defaultOpen={k === 'weekly'}
                            >
                                <ul className="space-y-1.5">
                                    {items.map(item => {
                                        const meta = DOMAIN_META[item.domain];
                                        return (
                                            <li
                                                key={item.title}
                                                className={`group flex items-start gap-3 rounded-lg border ${BORDER_STANDARD} bg-white dark:bg-zinc-800/60 px-3 py-2.5 transition-colors hover:border-primary-200 dark:hover:border-primary-800/60`}
                                            >
                                                <span className="flex-shrink-0 mt-0.5 text-slate-400 dark:text-zinc-500">{meta.icon}</span>
                                                <div className="min-w-0 flex-1">
                                                    <p className="text-sm font-semibold text-slate-800 dark:text-zinc-100 leading-snug">{item.title}</p>
                                                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 leading-relaxed">{item.detail}</p>
                                                    <span className="inline-flex mt-1.5 px-1.5 py-0 text-3xs font-black uppercase tracking-widest rounded bg-slate-100 dark:bg-zinc-700 text-slate-500 dark:text-zinc-400">
                                                        {meta.short}
                                                    </span>
                                                </div>
                                                <div className="flex-shrink-0">
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        icon={Plus}
                                                        onClick={() => createTask(k, item)}
                                                        title={`Create a task: ${item.title}`}
                                                        aria-label={`Create a task: ${item.title}`}
                                                    >
                                                        Task
                                                    </Button>
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </DisclosureGroup>
                        );
                    })}
                </div>

                <p className="text-2xs text-slate-400 dark:text-zinc-500 text-center pt-2 pb-6">
                    Cadence items are guidance — real dates live in your Tasks and Calendar. Sensitive actions in this
                    workspace (operating-model changes) are audit-logged with actor, timestamp and estate scope.
                </p>
            </div>
        </div>
    );
};

export default OperationsCadenceView;

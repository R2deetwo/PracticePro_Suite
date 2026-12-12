/**
 * estateChrome — the shared, interactive replica of the Atrium workspace
 * that both estate-band frames run (R41).
 *
 * WHY A REPLICA: the owner asked for the estate band to become something
 * a visitor can "almost play around with it" — hover a property for a
 * hint, click it open, open a unit the way it opens in the app, pull the
 * menu, press More for the rest. The real app needs Convex + auth, so it
 * cannot be embedded; instead this module reproduces the workspace from
 * the app's OWN markup running on the app's own demo estate
 * (estateDemoData). It is the real interface, real data, guided — and it
 * is labelled as an interactive preview, never as a screenshot.
 *
 * OWNER SPEC 2026-12-12 (Chunk 2): the walkthrough now runs the app's
 * CURRENT card designs instead of the stale older styles —
 *   - the property list cards carry PropertyManagerView's current
 *     grammar (the red expired border + striped EXPIRED chip, the ⚠
 *     days-left chip, the blue Listed chip, the touch-visible delete
 *     button);
 *   - the Units tab is rebuilt on the reimagined units console
 *     (UNITS_PAGE_REDESIGN): the attention bar, the filter-chip toolbar,
 *     the Console | Cards view toggle, calm cards with the health dot +
 *     occupancy chip + resident + ONE key line + one primary fix, and
 *     the quiet work-first console rows with arrears tokens.
 * The R41 interaction contract is preserved underneath: property →
 * Units tab → unit expands to its larger form (Tier 1 quick actions) →
 * More reveals the full detail (Tier 2); buttons that would mutate data
 * answer with an honest preview toast. This file is interactive BY OWNER
 * DIRECTION (R41) and only here.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
    Home, Building2, ListTodo, FileText, MessageSquare, CalendarDays, Users,
    Wallet, BarChart3, Cog, Receipt, Megaphone, Pencil, Share2, Wrench, Scale,
    LogOut, Eye, Trash2, ClipboardList, Link2, Radio,
    Search, Plus, ChevronDown, MoreHorizontal, AlertCircle, X,
} from 'lucide-react';
import {
    DemoProperty, DemoUnit, ESTATE_PROPERTIES, fmtDate, fmtNaira, daysUntil,
    termProgress, occupancy, unitCountText, rentRange,
} from './estateDemoData';

export type PropertyTab = 'summary' | 'units' | 'notices' | 'financials' | 'relationships' | 'tracking';

// ─── shared vocabularies — the app's own current mappings ────────────────────

/** Unit-status chip colours — statusClasses.ts's own STATUS_CLASS map
 *  (the reimagined Units console vocabulary). */
export const UNIT_STATUS_COLORS: Record<string, string> = {
    Occupied: 'bg-green-50 text-green-700 border-green-200',
    Vacant: 'bg-slate-50 text-slate-600 border-slate-200',
    Maintenance: 'bg-amber-50 text-amber-700 border-amber-200',
    Listed: 'bg-blue-50 text-blue-700 border-blue-200',
};

/** Property-card status chip colours — PropertyManagerView's current
 *  mapping: Occupied green, Listed blue, everything else slate. */
const propStatusCls = (status: string): string =>
    status === 'Occupied'
        ? 'text-green-600 bg-green-50'
        : status === 'Listed'
        ? 'text-blue-600 bg-blue-50'
        : 'text-slate-400 bg-slate-50';

// ─── the health engine replica (useUnitHealth's rubric, demo-data fed) ───────

export type HealthLevel = 'action' | 'watch' | 'ok' | 'none';

export interface DemoHealth {
    level: HealthLevel;
    reasons: string[];
    daysOverstayed: number;
    termPct: number | null;
}

const DAY = 24 * 60 * 60 * 1000;

/** The reimagined console's health rubric, on the demo estate's fields:
 *  Action for expired-with-resident, SC overdue or incomplete tier-1
 *  records; Watch for SC outstanding, tenancy ≥50% elapsed, maintenance;
 *  none for vacant. */
export const demoUnitHealth = (u: DemoUnit): DemoHealth => {
    if (u.status === 'Vacant') return { level: 'none', reasons: [], daysOverstayed: 0, termPct: termProgress(u) };
    const reasons: string[] = [];
    let level: HealthLevel = 'ok';
    const bump = (to: HealthLevel, reason: string) => {
        if (to === 'action') level = 'action';
        else if (to === 'watch' && level !== 'action') level = 'watch';
        reasons.push(reason);
    };
    const leaseEndMs = u.leaseEnd ? u.leaseEnd.getTime() : NaN;
    const expired = u.status === 'Occupied' && !isNaN(leaseEndMs) && leaseEndMs < Date.now();
    const daysOverstayed = expired ? Math.max(0, Math.floor((Date.now() - leaseEndMs) / DAY)) : 0;
    if (expired) bump('action', `Lease ended ${fmtDate(u.leaseEnd)} — ${daysOverstayed === 0 ? 'today' : `${daysOverstayed}d overstayed`}`);
    if (u.serviceCharge?.status === 'UNPAID') bump('action', `Service charge ${fmtNaira(u.serviceCharge.outstanding)} overdue`);
    if (u.status === 'Occupied' && !(u.tenantName && u.leaseEnd)) bump('action', `Missing ${!u.tenantName ? 'resident name' : 'lease end date'} — records incomplete`);
    if (u.serviceCharge?.status === 'PARTIALLY_PAID') bump('watch', `Service charge ${fmtNaira(u.serviceCharge.outstanding)} outstanding`);
    const tp = termProgress(u);
    if (tp !== null) {
        const pct = Math.round(tp * 100);
        if (pct >= 75) bump('watch', `Tenancy ${pct}% elapsed — statutory notice window compressed`);
        else if (pct >= 50) bump('watch', `Tenancy ${pct}% elapsed — statutory notice window active`);
    }
    if (u.status === 'Maintenance') bump('watch', 'Under maintenance');
    if (level === 'ok' && u.status === 'Occupied') reasons.push('Records complete · billing clear');
    return { level, reasons, daysOverstayed, termPct: tp };
};

/** The single most important fact about a unit, one line — the reimagined
 *  cards' keyLine grammar. */
const keyLineFor = (u: DemoUnit, h: DemoHealth): { text: string; cls: string } => {
    if (h.daysOverstayed > 0) return { text: `Lease ended +${h.daysOverstayed}d overstayed`, cls: 'text-rose-600' };
    if (u.serviceCharge?.status === 'UNPAID') return { text: 'Service charge overdue', cls: 'text-rose-600' };
    if (u.status === 'Vacant') return { text: 'Vacant — share the application link', cls: 'text-slate-400' };
    if (u.status === 'Maintenance') return { text: 'Under maintenance', cls: 'text-amber-600' };
    if (u.serviceCharge?.status === 'PARTIALLY_PAID' && u.serviceCharge.outstanding > 0)
        return { text: `Service charge ${fmtNaira(u.serviceCharge.outstanding)} outstanding`, cls: 'text-amber-600' };
    if (h.termPct !== null && h.termPct >= 0.75) {
        const d = daysUntil(u.leaseEnd);
        if (d !== null) return { text: `Lease ends in ${d} days`, cls: 'text-amber-600' };
    }
    return { text: 'Everything on track', cls: 'text-emerald-600/80' };
};

/** Compact per-stream tokens, the console row's billing vocabulary. */
const arrearsTokenList = (u: DemoUnit): { label: string; tone: 'overdue' | 'due' }[] => {
    const out: { label: string; tone: 'overdue' | 'due' }[] = [];
    if (u.serviceCharge?.status === 'UNPAID') out.push({ label: 'SC 1', tone: 'overdue' });
    else if (u.serviceCharge?.status === 'PARTIALLY_PAID') out.push({ label: 'SC due', tone: 'due' });
    return out;
};

// ─── shared explorer state ──────────────────────────────────────────────────

export type UnitFilter = 'all' | 'occupied' | 'vacant' | 'maintenance' | 'action' | 'watch';
export type UnitsView = 'console' | 'cards';

/** The interaction state both frames run on (each frame keeps its own). */
export function useEstateExplorerState() {
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [tab, setTab] = useState<PropertyTab>('units');
    const [unitId, setUnitId] = useState<string | null>(null);
    const [more, setMore] = useState(false);
    const [touched, setTouched] = useState(false);
    const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
    const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    // The reimagined Units console state (owner spec 2026-12-12): real,
    // wired filters + search + the Console/Cards view toggle + the
    // session-dismissable attention bar.
    const [unitFilter, setUnitFilter] = useState<UnitFilter>('all');
    const [unitSearch, setUnitSearch] = useState('');
    const [unitsView, setUnitsView] = useState<UnitsView>('cards');
    const [attentionDismissed, setAttentionDismissed] = useState(false);

    const showToast = (text: string) => {
        if (toastTimer.current) clearTimeout(toastTimer.current);
        setToast({ id: Date.now(), text });
        toastTimer.current = setTimeout(() => setToast(null), 3000);
    };
    useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

    const property = ESTATE_PROPERTIES.find(p => p.id === selectedId) || null;

    return {
        property, selectedId, tab, unitId, more, touched, toast,
        unitFilter, setUnitFilter, unitSearch, setUnitSearch,
        unitsView, setUnitsView, attentionDismissed, setAttentionDismissed,
        openProperty: (p: DemoProperty) => {
            setSelectedId(p.id);
            setTab(p.units.length > 1 ? 'units' : 'summary');
            setUnitId(null);
            setMore(false);
            setUnitFilter('all');
            setUnitSearch('');
            setAttentionDismissed(false);
            setTouched(true);
        },
        closeProperty: () => { setSelectedId(null); setUnitId(null); setMore(false); },
        setTab, setTouched, showToast,
        clickUnit: (u: DemoUnit) => {
            setUnitId(prev => (prev === u.id ? null : u.id));
            setMore(false);
        },
        toggleMore: () => setMore(v => !v),
    };
}

export type EstateState = ReturnType<typeof useEstateExplorerState>;

/** Filter + search a property's units through the console's rules. */
export const filterUnits = (units: DemoUnit[], filter: UnitFilter, search: string): DemoUnit[] =>
    units.filter(u => {
        const h = demoUnitHealth(u);
        if (filter === 'occupied' && u.status !== 'Occupied') return false;
        if (filter === 'vacant' && u.status !== 'Vacant') return false;
        if (filter === 'maintenance' && u.status !== 'Maintenance') return false;
        if (filter === 'action' && h.level !== 'action') return false;
        if (filter === 'watch' && h.level !== 'watch') return false;
        if (search.trim()) {
            const q = search.trim().toLowerCase();
            if (!u.name.toLowerCase().includes(q) && !(u.tenantName || '').toLowerCase().includes(q)) return false;
        }
        return true;
    });

// ─── the honest preview toast + coach hint ───────────────────────────────────

/** The honest preview toast — every would-be mutation answers with this. */
export const EstateToast: React.FC<{ toast: { id: number; text: string } | null }> = ({ toast }) => (
    <div
        className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-50 transition-all duration-300"
        style={{ opacity: toast ? 1 : 0, transform: `translateX(-50%) translateY(${toast ? 0 : 8}px)` }}
        role="status"
        aria-live="polite"
    >
        {toast && (
            <div className="flex items-center gap-2 bg-slate-900 text-white text-2xs font-semibold px-3.5 py-2 rounded-lg shadow-lg max-w-[300px]">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 flex-shrink-0" />
                <span className="leading-snug">{toast.text}</span>
            </div>
        )}
    </div>
);

/** First-visit coach chip — the hover/tap hint until the visitor plays. */
export const CoachHint: React.FC<{ visible: boolean; label: string }> = ({ visible, label }) => (
    <div
        className="transition-all duration-500 overflow-hidden"
        style={{ maxHeight: visible ? 40 : 0, opacity: visible ? 1 : 0 }}
    >
        <div className="mx-3 mt-2 mb-0.5 flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-primary-600 text-white self-start w-fit">
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse flex-shrink-0" />
            <span className="text-3xs font-black uppercase tracking-widest whitespace-nowrap">{label}</span>
        </div>
    </div>
);

// ─── middle panel — the properties list ─────────────────────────────────────

/** One property card — the CURRENT PropertyListItem markup (expired red
 *  border + striped chip, ⚠ days chip, blue Listed chip, touch-visible
 *  delete) plus the R41 hover hint. */
export const PropertyListCard: React.FC<{
    property: DemoProperty;
    active: boolean;
    onOpen: () => void;
    showToast: (t: string) => void;
}> = ({ property, active, onOpen, showToast }) => {
    const isOccupied = property.status === 'Occupied';
    // The primary lease end on the card drives the urgency chip (the app
    // reads rentalDetails.leaseEnd; here it is the soonest lease).
    const leaseEnds = property.units.map(u => u.leaseEnd).filter(Boolean) as Date[];
    const daysLeft = leaseEnds.length ? Math.min(...leaseEnds.map(d => daysUntil(d) ?? Infinity)) : null;
    const leaseUrgent = daysLeft !== null && daysLeft > 0 && daysLeft <= 90;
    const leaseExpired = daysLeft !== null && daysLeft <= 0;
    const range = rentRange(property);

    return (
        <div
            onClick={onOpen}
            role="button"
            tabIndex={0}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}
            aria-label={`Open ${property.address}`}
            className={`group relative p-3 mb-2 rounded-lg border-l-4 cursor-pointer transition-all duration-300 hover:shadow-lg hover:bg-slate-50 overflow-hidden ${
                active ? 'border-l-primary-600 bg-primary-50/60'
                : leaseExpired ? 'border-l-red-400 bg-white shadow-sm'
                : leaseUrgent ? 'border-l-amber-400 bg-white shadow-sm'
                : 'bg-white border-slate-200 shadow-sm'
            }`}
        >
            <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-start mb-1">
                        <div className="flex-1 min-w-0 pr-2">
                            <h3 className="text-sm font-bold text-slate-800 truncate group-hover:text-primary-600 transition-colors leading-tight">
                                {property.address}
                            </h3>
                            <div className="flex items-center gap-2 mt-0.5">
                                <span className="px-1.5 py-0.5 text-3xs font-bold uppercase rounded bg-slate-100 text-slate-600">
                                    {unitCountText(property)}
                                </span>
                                <span className="text-2xs text-slate-500 font-medium truncate max-w-[140px]">{property.owner}</span>
                                {range ? (
                                    <span className="text-2xs font-bold text-emerald-600 whitespace-nowrap">
                                        {range[0] !== range[1]
                                            ? <>{fmtNaira(range[0])} – {fmtNaira(range[1])}<span className="font-normal text-slate-400">/yr</span></>
                                            : <>{fmtNaira(range[0])}<span className="font-normal text-slate-400">/yr</span></>}
                                    </span>
                                ) : !isOccupied ? (
                                    <span className="text-2xs font-medium text-slate-400 italic">Vacant</span>
                                ) : null}
                            </div>
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                            {leaseUrgent && (
                                <span className="text-3xs font-black px-1.5 py-0.5 rounded bg-amber-50 text-amber-600 border border-amber-200">
                                    ⚠ {daysLeft}d
                                </span>
                            )}
                            {leaseExpired && isOccupied && (
                                <span className="prop-expired-chip" title="Tenancy has expired — statutory notice windows apply">
                                    Expired
                                </span>
                            )}
                            <span className={`text-3xs px-2 py-0.5 rounded-full font-black uppercase tracking-widest ${propStatusCls(property.status)}`}>
                                {property.status}
                            </span>
                            {/* The touch-visible delete affordance the real
                                card carries — here an honest preview. */}
                            <button
                                onClick={e => { e.stopPropagation(); showToast('Preview — in the product, this confirms before deleting a property.'); }}
                                title="Delete property"
                                aria-label="Delete property"
                                className="p-1.5 rounded-md text-slate-500 hover:text-red-500 hover:bg-slate-100 transition-colors"
                            >
                                <Trash2 className="w-3.5 h-3.5" />
                            </button>
                        </div>
                    </div>
                </div>
            </div>
            {/* The R41 hover hint — this card is clickable. */}
            <span className="absolute bottom-1.5 right-2 opacity-0 group-hover:opacity-100 transition-opacity text-3xs font-black uppercase tracking-widest text-primary-700 bg-primary-50 border border-primary-200 rounded-full px-2 py-0.5">
                Open →
            </span>
        </div>
    );
};

/** The whole middle panel: heading, filters, list header, cards. */
export const PropertiesPanel: React.FC<{
    state: EstateState;
    hintLabel: string;
    compact?: boolean;
}> = ({ state, hintLabel, compact }) => (
    <div className={`flex flex-col h-full bg-slate-50 overflow-hidden ${compact ? '' : 'border-r border-slate-200'}`}>
        <div className="flex-shrink-0 py-3 px-3 border-b border-slate-100 bg-white z-10 space-y-2.5">
            <div className="flex items-center justify-between">
                <h2 className={`${compact ? 'text-lg' : 'text-xl'} font-bold text-slate-900 tracking-tight`}>Properties</h2>
                <button
                    onClick={() => state.showToast('Preview — in the product, this opens the New Property form.')}
                    className="p-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors shadow-sm flex items-center gap-1.5 text-2xs font-bold"
                >
                    <Plus className="w-3.5 h-3.5" /> New
                </button>
            </div>
            <div className="flex items-center gap-1.5 text-2xs text-slate-700 font-medium bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 cursor-pointer">
                <span>All</span>
                <ChevronDown className="w-3 h-3 text-slate-400 ml-auto" />
            </div>
            <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                <div className="w-full pl-8 pr-3 py-1.5 text-2xs text-slate-400 bg-slate-50 border border-slate-200 rounded-lg">
                    Search properties...
                </div>
            </div>
        </div>
        <div className="bg-slate-50 px-3 py-1.5 border-b border-slate-200 flex items-center justify-between flex-shrink-0">
            <div className="flex items-center gap-1.5">
                <div className="w-4 h-4 rounded border-2 border-slate-300" />
                <span className="text-3xs font-black text-slate-400 uppercase tracking-widest">Select all</span>
            </div>
            <span className="text-3xs font-black text-slate-400 uppercase tracking-widest">{ESTATE_PROPERTIES.length} Total Properties</span>
        </div>
        <CoachHint visible={!state.touched} label={hintLabel} />
        <div className="flex-grow overflow-y-auto custom-scrollbar p-2 pb-4">
            {ESTATE_PROPERTIES.map(p => (
                <PropertyListCard
                    key={p.id}
                    property={p}
                    active={state.selectedId === p.id}
                    onOpen={() => state.openProperty(p)}
                    showToast={state.showToast}
                />
            ))}
        </div>
    </div>
);

// ─── the reimagined Units console (UNITS_PAGE_REDESIGN §3) ───────────────────

/** HealthDot — one dot, one word, one tooltip (§3.1/§3.2). */
export const HealthDot: React.FC<{ level: HealthLevel; withLabel?: boolean; reasons?: string[] }> = ({ level, withLabel = true, reasons = [] }) => {
    const dotCls: Record<HealthLevel, string> = {
        action: 'bg-rose-500 animate-pulse',
        watch: 'bg-amber-500',
        ok: 'bg-emerald-500',
        none: 'bg-slate-300',
    };
    const labelCls: Record<HealthLevel, string> = {
        action: 'text-rose-600',
        watch: 'text-amber-600',
        ok: 'text-emerald-600',
        none: 'text-slate-400',
    };
    const label: Record<HealthLevel, string> = { action: 'Action', watch: 'Watch', ok: 'OK', none: '—' };
    const tip = reasons.length > 0 ? reasons.join('\n') : label[level];
    return (
        <span
            className="inline-flex items-center gap-1.5 cursor-help"
            title={tip}
            aria-label={`Health: ${label[level]} — ${reasons.join('; ')}`}
            role="img"
        >
            <span className={`w-2 h-2 rounded-full flex-shrink-0 ${dotCls[level]}`} />
            {withLabel && (
                <span className={`text-2xs font-black uppercase tracking-wide ${labelCls[level]}`}>
                    {label[level]}
                </span>
            )}
        </span>
    );
};

/** The triage layer (§3.3) — one calm sentence computed from the same
 *  health rubric. Review filters to Action units; the X dismisses for
 *  the session (both wired, honestly, in the preview). */
const UnitsAttentionBar: React.FC<{ property: DemoProperty; state: EstateState }> = ({ property, state }) => {
    if (state.attentionDismissed) return null;
    const entries = property.units.map(u => ({ u, h: demoUnitHealth(u) }));
    const expired = entries.filter(e => e.h.daysOverstayed > 0).length;
    const arrears = entries.filter(e => e.u.serviceCharge?.status === 'UNPAID').length;
    const incomplete = entries.filter(e => e.h.reasons.some(r => r.includes('records incomplete'))).length;
    const total = entries.filter(e => e.h.level === 'action').length;
    if (total === 0) return null;
    const parts: string[] = [];
    if (expired > 0) parts.push(`${expired} expired lease${expired > 1 ? 's' : ''}`);
    if (arrears > 0) parts.push(`${arrears} in arrears`);
    if (incomplete > 0) parts.push(`${incomplete} with incomplete records`);
    return (
        <div
            className="flex items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50/70 px-4 py-2.5"
            role="status"
            aria-live="polite"
        >
            <AlertCircle className="w-4 h-4 text-rose-500 flex-shrink-0" aria-hidden="true" />
            <p className="text-xs sm:text-sm text-rose-800 font-semibold min-w-0 flex-1">
                {total} unit{total > 1 ? 's' : ''} need{total > 1 ? '' : 's'} attention
                <span className="font-normal text-rose-600/90"> — {parts.join(' · ')}</span>
            </p>
            <button
                onClick={() => { state.setUnitFilter('action'); state.setTouched(true); }}
                className="px-3 py-1.5 rounded-lg bg-primary-600 text-white text-2xs font-bold rounded-lg hover:bg-primary-700 transition-colors flex-shrink-0"
            >
                Review →
            </button>
            <button
                onClick={() => state.setAttentionDismissed(true)}
                aria-label="Dismiss for this session"
                title="Dismiss for this session"
                className="p-1.5 text-rose-400 hover:text-rose-600 flex-shrink-0"
            >
                <X className="w-3.5 h-3.5" />
            </button>
        </div>
    );
};

/** The console toolbar (§3.3): filter chips + search + view toggle. All
 *  wired for real — the chips filter, the search filters, the toggle
 *  switches Console/Cards. */
const UnitsToolbarMini: React.FC<{ property: DemoProperty; state: EstateState }> = ({ property, state }) => {
    const units = property.units;
    const count = (f: UnitFilter) => {
        if (f === 'all') return units.length;
        return filterUnits(units, f, '').length;
    };
    const filters: { key: UnitFilter; label: string; activeCls: string }[] = [
        { key: 'all', label: 'All', activeCls: 'bg-primary-600 text-white border-primary-600' },
        { key: 'occupied', label: 'Occupied', activeCls: 'bg-green-100 text-green-800 border-green-300' },
        { key: 'vacant', label: 'Vacant', activeCls: 'bg-slate-200 text-slate-700 border-slate-300' },
        { key: 'maintenance', label: 'Maintenance', activeCls: 'bg-amber-100 text-amber-800 border-amber-300' },
        { key: 'action', label: '● Action', activeCls: 'bg-rose-100 text-rose-800 border-rose-300' },
        { key: 'watch', label: '◐ Watch', activeCls: 'bg-amber-100 text-amber-800 border-amber-300' },
    ];
    return (
        <div className="space-y-2">
            <div className="flex items-center gap-1.5 flex-wrap">
                {filters.map(f => {
                    const active = state.unitFilter === f.key;
                    return (
                        <button
                            key={f.key}
                            onClick={() => { state.setUnitFilter(f.key); state.setTouched(true); }}
                            aria-pressed={active}
                            className={`px-2.5 py-1 text-2xs font-bold rounded-full border transition-colors ${
                                active
                                    ? f.activeCls
                                    : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'
                            }`}
                        >
                            {f.label} {count(f.key)}
                        </button>
                    );
                })}
                <button
                    onClick={() => state.showToast('Preview — in the product, this opens the Add Unit form.')}
                    className="ml-auto px-2.5 py-1 text-2xs font-bold rounded-lg bg-primary-600 text-white hover:bg-primary-700 transition-colors flex-shrink-0"
                >
                    + Add Unit
                </button>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
                <div className="relative flex-1 min-w-[120px]">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-slate-400" />
                    <input
                        value={state.unitSearch}
                        onChange={e => state.setUnitSearch(e.target.value)}
                        placeholder="Search units — press /"
                        aria-label="Search units"
                        className="w-full pl-7 pr-2 py-1.5 text-2xs text-slate-700 bg-white border border-slate-200 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-primary-400"
                    />
                </div>
                <div className="flex items-center rounded-lg border border-slate-200 bg-white overflow-hidden flex-shrink-0" role="group" aria-label="Units view">
                    {(['cards', 'console'] as UnitsView[]).map(v => (
                        <button
                            key={v}
                            onClick={() => { state.setUnitsView(v); state.setTouched(true); }}
                            aria-pressed={state.unitsView === v}
                            className={`px-2.5 py-1.5 text-2xs font-bold uppercase tracking-wide transition-colors ${
                                state.unitsView === v
                                    ? 'bg-primary-600 text-white'
                                    : 'text-slate-500 hover:bg-slate-50'
                            }`}
                        >
                            {v === 'cards' ? 'Cards' : 'Console'}
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
};

// ─── the shared expanded unit body (Tier 1 + Tier 2 of the R41 contract) ─────

const DetailItem: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
    <div className="min-w-0">
        <p className="text-3xs font-bold text-slate-400 uppercase tracking-wider mb-0.5">{label}</p>
        <div className="text-xs font-semibold text-slate-900 leading-snug break-words">{value}</div>
    </div>
);

/** A month pill on the billing strip. */
const MonthPill: React.FC<{ label: string; tone: 'paid' | 'due' | 'overdue' }> = ({ label, tone }) => (
    <span className={`text-3xs font-black uppercase px-1.5 py-0.5 rounded ${
        tone === 'paid' ? 'bg-emerald-100 text-emerald-700'
        : tone === 'due' ? 'bg-amber-100 text-amber-700'
        : 'bg-red-100 text-red-700'
    }`}>{label}</span>
);

const lastMonths = (n: number): string[] => {
    const out: string[] = [];
    const d = new Date();
    for (let i = n - 1; i >= 0; i--) {
        const m = new Date(d.getFullYear(), d.getMonth() - i, 1);
        out.push(m.toLocaleDateString('en-GB', { month: 'short' }));
    }
    return out;
};

/** The billing strip — RENT plus SC where the unit carries one. */
const BillingStrip: React.FC<{ unit: DemoUnit }> = ({ unit }) => {
    const months = lastMonths(4);
    const sc = unit.serviceCharge;
    return (
        <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-3xs font-black text-slate-400 uppercase tracking-widest w-8">Rent</span>
                {months.map((m, i) => <MonthPill key={m + i} label={m} tone={i === months.length - 1 ? 'due' : 'paid'} />)}
            </div>
            {sc && (
                <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-3xs font-black text-slate-400 uppercase tracking-widest w-8">SC</span>
                    {months.map((m, i) => (
                        <MonthPill
                            key={m + i}
                            label={m}
                            tone={sc.status === 'UNPAID' ? 'overdue' : i === months.length - 1 && sc.status !== 'PAID_FULLY' ? 'due' : 'paid'}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};

/** Tier 1 quick actions + Tier 2 full detail — the R41 contract, on the
 *  current surface grammar. Shared by the card (inline expansion) and
 *  the console row (the band below the row). */
const ExpandedUnitBody: React.FC<{
    unit: DemoUnit;
    more: boolean;
    variant: 'desktop' | 'mobile';
    onToggleMore: () => void;
    showToast: (t: string) => void;
}> = ({ unit, more, variant, onToggleMore, showToast }) => {
    const occupied = unit.status === 'Occupied';
    const tp = termProgress(unit);
    const isPastHalfway = tp !== null && tp >= 0.5;
    const preview = (what: string) => () => showToast(`Preview — in the product, ${what}`);

    return (
        <div className="mt-3 pt-3 border-t border-primary-200/60 animate-fade-in" onClick={e => e.stopPropagation()}>
            {/* ── Tier 1: quick actions ── */}
            <div className="flex flex-wrap items-center gap-1.5">
                {occupied && (
                    <button
                        onClick={preview('this records the payment and issues the resident\u2019s receipt.')}
                        className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-2xs font-bold rounded-lg flex items-center gap-1 transition-colors shadow-sm"
                    >
                        <Receipt className="w-3 h-3" /> Receipt
                    </button>
                )}
                {occupied && (
                    <button
                        onClick={preview('this drafts the Rent Demand Notice on the firm\u2019s letterhead.')}
                        className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 text-2xs font-bold rounded-lg flex items-center gap-1 transition-colors border border-amber-200"
                    >
                        <Megaphone className="w-3 h-3" /> Demand
                    </button>
                )}
                <button
                    onClick={preview('this opens the unified composer with this resident pre-selected.')}
                    className="px-2.5 py-1.5 bg-white text-slate-600 hover:bg-slate-100 text-2xs font-bold rounded-lg flex items-center gap-1 transition-colors border border-slate-200"
                >
                    <MessageSquare className="w-3 h-3" /> Message
                </button>
                <button
                    onClick={preview('this opens the unit\u2019s edit form — lease, rent, fees, everything.')}
                    className="px-2.5 py-1.5 bg-white text-slate-600 hover:bg-slate-100 text-2xs font-bold rounded-lg flex items-center gap-1 transition-colors border border-slate-200"
                >
                    <Pencil className="w-3 h-3" /> Edit
                </button>
                {!occupied && (
                    <button
                        onClick={preview('this copies the public application link for prospective tenants.')}
                        className="px-2.5 py-1.5 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-2xs font-bold rounded-lg flex items-center gap-1 transition-colors border border-indigo-200"
                    >
                        <Share2 className="w-3 h-3" /> Share
                    </button>
                )}
                <button
                    onClick={onToggleMore}
                    aria-label="Full unit details and more actions"
                    className={`ml-auto px-3 py-1.5 text-2xs font-bold rounded-lg flex items-center gap-1.5 transition-colors ${
                        more ? 'bg-primary-600 text-white shadow-sm' : 'bg-primary-50 text-primary-700 hover:bg-primary-100 border border-primary-200'
                    }`}
                >
                    {more ? 'Less' : 'More'}
                </button>
            </div>

            {/* ── Tier 2: full detail card (on "More") ── */}
            {more && (
                <div className="mt-3 pt-3 border-t border-slate-200 animate-fade-in">
                    <div className="flex items-start justify-between mb-3">
                        <div>
                            <p className="text-3xs font-bold text-primary-500 uppercase tracking-widest mb-0.5">Unit Detail</p>
                            <h4 className="text-sm font-bold text-slate-900">{unit.name}</h4>
                            {unit.floor != null && <p className="text-2xs text-slate-400">Floor {unit.floor}</p>}
                        </div>
                        <button
                            onClick={preview('the status chip is a quick dropdown — Occupied, Vacant, Maintenance, Listed.')}
                            className={`px-1.5 py-0.5 rounded-full text-3xs font-black uppercase tracking-wide border flex items-center gap-0.5 ${UNIT_STATUS_COLORS[unit.status]}`}
                        >
                            {unit.status} ▾
                        </button>
                    </div>

                    <div className={`grid ${variant === 'desktop' ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2'} gap-x-4 gap-y-2.5 mb-3`}>
                        {unit.tenantName && <DetailItem label="Resident" value={unit.tenantName} />}
                        <DetailItem label="Rent" value={<>{fmtNaira(unit.rentAmount)} <span className="text-2xs text-slate-400 font-normal">/{unit.rentFrequency === 'Monthly' ? 'mo' : 'yr'}</span></>} />
                        {unit.leaseEnd && <DetailItem label="Lease End" value={fmtDate(unit.leaseEnd)} />}
                        {unit.tenantPhone && <DetailItem label="Phone" value={unit.tenantPhone} />}
                        {unit.serviceCharge && (
                            <DetailItem
                                label="Service Charge"
                                value={
                                    <span className="flex items-center gap-1">
                                        {fmtNaira(unit.serviceCharge.amount)}/{unit.serviceCharge.category}
                                        <span className={`text-3xs font-black px-1 py-0.5 rounded-full ${
                                            unit.serviceCharge.status === 'PAID_FULLY' ? 'bg-emerald-100 text-emerald-700'
                                            : unit.serviceCharge.status === 'PARTIALLY_PAID' ? 'bg-amber-100 text-amber-700'
                                            : 'bg-red-100 text-red-700'
                                        }`}>
                                            {unit.serviceCharge.status === 'PAID_FULLY' ? 'Clear' : unit.serviceCharge.status === 'PARTIALLY_PAID' ? 'Partial' : 'Outstanding'}
                                        </span>
                                    </span>
                                }
                            />
                        )}
                        {tp !== null && (
                            <DetailItem
                                label="Term Progress"
                                value={
                                    <div className="flex items-center gap-1.5">
                                        <div className="flex-1 h-1.5 bg-slate-200 rounded-full overflow-hidden max-w-[80px]">
                                            <div className={`h-full rounded-full ${isPastHalfway ? 'bg-orange-500' : 'bg-emerald-500'}`} style={{ width: `${Math.round(tp * 100)}%` }} />
                                        </div>
                                        <span className="text-3xs font-bold text-slate-600">{Math.round(tp * 100)}%</span>
                                    </div>
                                }
                            />
                        )}
                    </div>

                    {/* Billing & payment history */}
                    <div className="mb-3">
                        <div className="flex items-center justify-between mb-1.5">
                            <p className="text-3xs font-black text-slate-400 uppercase tracking-widest">Billing &amp; Payment History</p>
                            <p className="text-3xs text-slate-400 italic">auto-tracked from lease dates &amp; recorded payments</p>
                        </div>
                        <div className="flex items-center gap-3 mb-1.5">
                            <span className="flex items-center gap-1 text-3xs font-bold text-slate-500"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />Paid</span>
                            <span className="flex items-center gap-1 text-3xs font-bold text-slate-500"><span className="w-1.5 h-1.5 rounded-full bg-amber-500" />Due</span>
                            <span className="flex items-center gap-1 text-3xs font-bold text-slate-500"><span className="w-1.5 h-1.5 rounded-full bg-red-500" />Overdue</span>
                        </div>
                        <BillingStrip unit={unit} />
                    </div>

                    {/* The full action set */}
                    <div className="flex flex-wrap items-center gap-1.5">
                        <button
                            onClick={preview('this starts the quit-notice workflow with the statutory notice periods.')}
                            className="px-2.5 py-1.5 text-2xs font-medium rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-rose-600 flex items-center gap-1"
                            title="Eviction workflow available via Quit Notice"
                        >
                            <LogOut className="w-3 h-3" /> Quit Notice
                        </button>
                        <button
                            onClick={preview('this initializes the legal/management file for this tenancy.')}
                            className="px-2.5 py-1.5 text-2xs font-medium rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-indigo-700 flex items-center gap-1"
                        >
                            <Scale className="w-3 h-3" /> Legal File
                        </button>
                        <button
                            onClick={preview('this logs a maintenance ticket for this unit.')}
                            className="px-2.5 py-1.5 text-2xs font-medium rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-amber-700 flex items-center gap-1"
                        >
                            <Wrench className="w-3 h-3" /> Maintenance
                        </button>
                        {occupied ? (
                            <button
                                onClick={preview('this marks the unit vacant when the tenancy ends.')}
                                className="px-2.5 py-1.5 text-2xs font-medium rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 flex items-center gap-1"
                            >
                                <Eye className="w-3 h-3" /> Vacant
                            </button>
                        ) : (
                            <button
                                onClick={preview('this marks the unit occupied once a lease starts.')}
                                className="px-2.5 py-1.5 text-2xs font-medium rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-green-700 flex items-center gap-1"
                            >
                                <Eye className="w-3 h-3" /> Occupied
                            </button>
                        )}
                        <button
                            onClick={preview('this archives the unit — history preserved.')}
                            className="px-2.5 py-1.5 text-2xs font-medium rounded-md border border-rose-300 bg-white hover:bg-rose-50 text-rose-600 flex items-center gap-1"
                        >
                            <Trash2 className="w-3 h-3" /> Remove
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

/** One unit card — the CURRENT calm-card design (§3.6): name + subline,
 *  occupancy chip, health dot + label, resident, ONE key line, one
 *  primary fix — clicking expands into the R41 larger form (Tier 1 +
 *  More). No washes, no badge stacks. */
export const UnitCard: React.FC<{
    unit: DemoUnit;
    expanded: boolean;
    more: boolean;
    variant: 'desktop' | 'mobile';
    onClick: () => void;
    onToggleMore: () => void;
    showToast: (t: string) => void;
}> = ({ unit, expanded, more, variant, onClick, onToggleMore, showToast }) => {
    const h = demoUnitHealth(unit);
    const line = keyLineFor(unit, h);
    const occupied = unit.status === 'Occupied';
    const preview = (what: string) => () => showToast(`Preview — in the product, ${what}`);
    const cardRef = useRef<HTMLDivElement>(null);

    // The pane (never the page) scrolls the open form into view.
    const scrollPaneToCard = (pinTop: boolean) => {
        const el = cardRef.current;
        const pane = el?.closest('.overflow-y-auto') as HTMLElement | null;
        if (!el || !pane) return;
        const pr = pane.getBoundingClientRect();
        const er = el.getBoundingClientRect();
        if (pinTop ? er.top < pr.top + 8 || er.top > pr.top + 40 : er.top < pr.top + 8 || er.bottom > pr.bottom) {
            pane.scrollBy({ top: er.top - pr.top - 10, behavior: 'smooth' });
        }
    };
    useEffect(() => { if (expanded) scrollPaneToCard(false); }, [expanded]);
    useEffect(() => { if (more) scrollPaneToCard(true); }, [more]);

    // The single primary fix — only when the unit needs action.
    const PrimaryFix: React.FC = () => {
        if (h.level !== 'action') return null;
        if (h.reasons.some(r => r.includes('records incomplete'))) {
            return (
                <button
                    onClick={e => { e.stopPropagation(); preview('this opens the unit\u2019s edit form to complete its records.')(); }}
                    className="w-full mt-1 px-2.5 py-1.5 bg-primary-600 hover:bg-primary-700 text-white text-2xs font-bold rounded-lg flex items-center gap-1.5 transition-colors"
                >
                    <ClipboardList className="w-3 h-3" /> Complete records
                </button>
            );
        }
        if (unit.serviceCharge?.status === 'UNPAID' && unit.tenantName) {
            return (
                <button
                    onClick={e => { e.stopPropagation(); preview('this opens the collect-rent flow for this resident.')(); }}
                    className="w-full mt-1 px-2.5 py-1.5 bg-primary-600 hover:bg-primary-700 text-white text-2xs font-bold rounded-lg flex items-center gap-1.5 transition-colors"
                >
                    <Receipt className="w-3 h-3" /> Collect rent
                </button>
            );
        }
        return null;
    };

    return (
        <div
            ref={cardRef}
            onClick={e => { e.stopPropagation(); onClick(); }}
            role="button"
            tabIndex={0}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
            aria-label={`${unit.name}${expanded ? ' — expanded' : ''}`}
            aria-expanded={expanded}
            // The ui Card's own surface: bg-white, border slate-200,
            // rounded-md, shadow, padding md — plus the app's hover and
            // action-border grammar (UnitsCardsView).
            className={`bg-white border rounded-md shadow cursor-pointer transition-all hover:shadow-md hover:border-primary-300 overflow-hidden ${
                h.level === 'action' ? 'border-rose-200' : 'border-slate-200'
            } ${expanded ? `${variant === 'desktop' ? 'col-span-2' : ''} p-4 border-primary-400 ring-2 ring-primary-100` : 'p-4'}`}
        >
            <div className="flex items-start justify-between gap-2 mb-1.5">
                <div className="min-w-0 flex-1">
                    <p className="font-bold text-slate-900 text-sm break-words leading-snug">{unit.name}</p>
                    <p className="text-2xs text-slate-400 truncate">
                        {unit.floor != null ? `Floor ${unit.floor}` : 'Unit'}
                    </p>
                </div>
                <span className={`px-2 py-0.5 rounded-md text-2xs font-bold uppercase tracking-wide border flex-shrink-0 whitespace-nowrap ${UNIT_STATUS_COLORS[unit.status]}`}>
                    {unit.status}
                </span>
            </div>
            <div className="flex items-center justify-between gap-2 mb-1">
                <HealthDot level={h.level} reasons={h.reasons} />
                {unit.tenantName && <span className="text-xs text-slate-500 truncate">{unit.tenantName}</span>}
            </div>
            <p className={`text-xs font-semibold mb-2 ${line.cls}`}>{line.text}</p>
            <PrimaryFix />

            {expanded && (
                <ExpandedUnitBody
                    unit={unit}
                    more={more}
                    variant={variant}
                    onToggleMore={onToggleMore}
                    showToast={showToast}
                />
            )}
        </div>
    );
};

/** One quiet, work-first console row (§3.3): health dot · unit · chip ·
 *  resident · lease · arrears tokens · ⋯. Click expands the detail band
 *  below the row — the same R41 larger form — no grid reflow. */
const UnitRow: React.FC<{
    unit: DemoUnit;
    expanded: boolean;
    more: boolean;
    variant: 'desktop' | 'mobile';
    onClick: () => void;
    onToggleMore: () => void;
    showToast: (t: string) => void;
}> = ({ unit, expanded, more, variant, onClick, onToggleMore, showToast }) => {
    const h = demoUnitHealth(unit);
    const occupied = unit.status === 'Occupied';
    const tokens = arrearsTokenList(unit);
    const dLeft = daysUntil(unit.leaseEnd);
    const tpPct = h.termPct !== null ? Math.round(h.termPct * 100) : null;

    const leaseCell = () => {
        if (h.daysOverstayed > 0) {
            return <span className="text-xs font-bold text-rose-600">Ended {fmtDate(unit.leaseEnd)} <span className="whitespace-nowrap">+{h.daysOverstayed}d</span></span>;
        }
        if (unit.leaseEnd) {
            return (
                <span className="text-xs text-slate-600">
                    Ends {fmtDate(unit.leaseEnd)}
                    {tpPct !== null && tpPct >= 75 && <span className="text-amber-600 font-bold"> · {tpPct}%</span>}
                </span>
            );
        }
        if (occupied) return <span className="text-xs font-semibold text-amber-600">Not recorded</span>;
        return <span className="text-xs text-slate-300">—</span>;
    };

    const arrearsCell = () => {
        if (tokens.length > 0) {
            return (
                <span className="flex items-center gap-1 flex-wrap">
                    {tokens.map((t, i) => (
                        <span
                            key={i}
                            className={`text-2xs font-black px-1.5 py-0.5 rounded ${
                                t.tone === 'overdue'
                                    ? 'bg-red-50 text-red-700'
                                    : 'bg-amber-50 text-amber-700'
                            }`}
                        >
                            {t.label}
                        </span>
                    ))}
                </span>
            );
        }
        if (h.level === 'ok' && occupied) return <span className="text-2xs font-bold text-emerald-600/70">clear</span>;
        return <span className="text-xs text-slate-300">—</span>;
    };

    return (
        <div className="border-b border-slate-100 last:border-b-0">
            <div
                onClick={onClick}
                role="row"
                aria-selected={expanded}
                tabIndex={0}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
                className={`group grid grid-cols-[1.25rem,minmax(0,1.35fr),auto,minmax(0,1fr),minmax(0,0.9fr),2rem] sm:grid-cols-[1.25rem,minmax(0,1.2fr),auto,minmax(0,1fr),minmax(0,1.1fr),minmax(0,1fr),2.25rem] items-center gap-x-2 sm:gap-x-3 px-3 py-2 cursor-pointer transition-colors ${
                    expanded ? 'bg-primary-50/70' : 'hover:bg-slate-50'
                } focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500`}
            >
                {/* Health */}
                <div role="gridcell" className="flex justify-center">
                    <HealthDot level={h.level} withLabel={false} reasons={h.reasons} />
                </div>

                {/* Unit */}
                <div role="gridcell" className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate leading-tight">{unit.name}</p>
                    <p className="text-2xs text-slate-400 truncate leading-tight">
                        {unit.floor != null ? `Floor ${unit.floor}` : ''}
                    </p>
                </div>

                {/* Occupancy chip — a quick dropdown in the product */}
                <div role="gridcell" className="relative" onClick={e => e.stopPropagation()}>
                    <button
                        onClick={() => showToast('Preview — in the product, the status chip is a quick dropdown.')}
                        title="Click to change status"
                        aria-haspopup="listbox"
                        className={`px-2 py-0.5 rounded-md text-2xs font-bold uppercase tracking-wide border ${UNIT_STATUS_COLORS[unit.status]}`}
                    >
                        <span className="hidden sm:inline">{unit.status}</span>
                        <span className="sm:hidden">{unit.status.slice(0, 3)}</span>
                        <ChevronDown className="w-2.5 h-2.5 opacity-60 inline" />
                    </button>
                </div>

                {/* Resident */}
                <div role="gridcell" className="min-w-0 hidden sm:block">
                    {unit.tenantName ? (
                        <div className="flex items-center gap-1.5 min-w-0">
                            <span className="w-5 h-5 rounded-full bg-slate-200 flex items-center justify-center flex-shrink-0">
                                <span className="text-3xs font-black text-slate-500">{unit.tenantName.charAt(0).toUpperCase()}</span>
                            </span>
                            <span className="text-xs font-semibold text-slate-800 truncate">{unit.tenantName}</span>
                        </div>
                    ) : (
                        <span className="text-xs text-slate-300">—</span>
                    )}
                </div>

                {/* Lease */}
                <div role="gridcell" className="min-w-0 hidden sm:block">
                    {leaseCell()}
                </div>

                {/* Arrears tokens */}
                <div role="gridcell" className="min-w-0">
                    {arrearsCell()}
                </div>

                {/* ⋯ — pulls the full detail (Tier 2) */}
                <div role="gridcell" className="flex justify-end relative" onClick={e => e.stopPropagation()}>
                    <button
                        onClick={onToggleMore}
                        aria-label={`Actions for ${unit.name}`}
                        aria-haspopup="menu"
                        className="h-7 w-7 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
                    >
                        <MoreHorizontal className="w-4 h-4" />
                    </button>
                </div>
            </div>
            {expanded && (
                <div className="px-3 pb-3 bg-white">
                    <ExpandedUnitBody
                        unit={unit}
                        more={more}
                        variant={variant}
                        onToggleMore={onToggleMore}
                        showToast={showToast}
                    />
                </div>
            )}
        </div>
    );
};

// ─── detail pane — the property detail (tabs + content) ─────────────────────

/** The property detail — header, tabs, and the six tab contents. The
 *  Units tab is the reimagined console (owner spec 2026-12-12). */
export const PropertyDetail: React.FC<{
    property: DemoProperty;
    state: EstateState;
    variant: 'desktop' | 'mobile';
    onBack?: () => void;
}> = ({ property, state, variant, onBack }) => {
    const occ = occupancy(property);
    const units = filterUnits(property.units, state.unitFilter, state.unitSearch);
    const tabs: { id: PropertyTab; label: string; icon: React.ReactNode }[] = [
        { id: 'summary', label: 'Summary', icon: <ClipboardList className="w-3.5 h-3.5 inline mr-1" /> },
        ...(property.units.length > 0 ? [{ id: 'units' as PropertyTab, label: 'Units', icon: <Home className="w-3.5 h-3.5 inline mr-1" /> }] : []),
        { id: 'notices', label: 'Notice Board', icon: <Megaphone className="w-3.5 h-3.5 inline mr-1" /> },
        { id: 'financials', label: 'Finance', icon: <Wallet className="w-3.5 h-3.5 inline mr-1" /> },
        { id: 'relationships', label: 'Relationships', icon: <Link2 className="w-3.5 h-3.5 inline mr-1" /> },
        { id: 'tracking', label: 'Activity & Tracking', icon: <Radio className="w-3.5 h-3.5 inline mr-1" /> },
    ];

    return (
        <div className="flex flex-col bg-slate-50 h-full overflow-hidden animate-fade-in">
            {/* Header */}
            <div className="flex-shrink-0 border-b border-slate-200 bg-white z-20 shadow-sm">
                <div className="px-3 py-2.5 flex justify-between items-center gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                        {onBack && (
                            <button
                                onClick={onBack}
                                aria-label="Back to properties"
                                className="text-slate-500 hover:text-slate-800 transition-colors text-2xs font-bold uppercase flex items-center gap-1 flex-shrink-0"
                            >
                                ←
                            </button>
                        )}
                        <div className="h-5 w-px bg-slate-200 flex-shrink-0" />
                        <div className="flex items-center gap-2 min-w-0">
                            <div className={`p-1.5 rounded-lg flex-shrink-0 ${property.status === 'Vacant' ? 'bg-blue-100 text-blue-700' : 'bg-green-100 text-green-700'}`}>
                                <Building2 className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                                <h2 className="text-xs sm:text-sm font-bold text-slate-900 truncate leading-none">{property.address}</h2>
                                <p className="text-2xs text-slate-500 mt-0.5 truncate">
                                    {property.propertyType} • {property.owner}
                                </p>
                            </div>
                        </div>
                    </div>
                    <button
                        onClick={() => state.showToast('Preview — in the product, this opens the full property form.')}
                        className="px-2 py-1.5 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors text-slate-600 text-2xs font-bold flex items-center gap-1 flex-shrink-0"
                    >
                        <Pencil className="w-3.5 h-3.5" /> Edit
                    </button>
                </div>
            </div>

            {/* Tabs */}
            <div className="flex-shrink-0 border-b border-slate-200 bg-white">
                <nav className="px-2 -mb-px flex space-x-3 overflow-x-auto no-scrollbar whitespace-nowrap">
                    {tabs.map(t => (
                        <button
                            key={t.id}
                            onClick={() => state.setTab(t.id)}
                            className={`whitespace-nowrap py-2.5 px-1 border-b-2 font-semibold text-2xs transition-colors flex-shrink-0 ${
                                state.tab === t.id
                                    ? 'border-primary-500 text-primary-600'
                                    : 'border-transparent text-slate-500 hover:text-slate-700'
                            }`}
                        >
                            {t.icon}{t.label}
                        </button>
                    ))}
                </nav>
            </div>

            {/* Content */}
            <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar overscroll-contain">
                <div className={`${variant === 'mobile' ? 'p-3 pb-16' : 'p-3 pb-8'} min-w-0`}>

                    {state.tab === 'summary' && (
                        <div className="space-y-4 animate-fade-in">
                            <div className="bg-white rounded-lg shadow-sm p-4 border border-slate-200">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 mb-3">
                                    <h3 className="text-xs font-bold text-slate-800">Property Information</h3>
                                    <span className={`text-3xs px-2 py-0.5 rounded-full font-black uppercase tracking-widest ${propStatusCls(property.status)}`}>
                                        {property.status}
                                    </span>
                                </div>
                                <div className={`grid ${variant === 'desktop' ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2'} gap-x-4 gap-y-3`}>
                                    <DetailItem label="Address" value={property.address} />
                                    <DetailItem label="Owner" value={property.owner} />
                                    <DetailItem label="Type" value={property.propertyType} />
                                    <DetailItem label="Units" value={unitCountText(property)} />
                                    <DetailItem label="Portfolio Value" value={fmtNaira(property.value)} />
                                    {property.saleTarget && <DetailItem label="Target Price" value={fmtNaira(property.saleTarget)} />}
                                </div>
                                {property.units.length > 1 && (
                                    <button
                                        onClick={() => state.setTab('units')}
                                        className="mt-4 px-3 py-1.5 bg-primary-50 text-primary-700 hover:bg-primary-100 border border-primary-200 rounded-lg text-2xs font-bold transition-colors"
                                    >
                                        View all {property.units.length} units →
                                    </button>
                                )}
                            </div>
                        </div>
                    )}

                    {state.tab === 'units' && property.units.length > 0 && (
                        <div className="space-y-2.5 animate-fade-in">
                            {/* The triage layer — one calm sentence */}
                            <UnitsAttentionBar property={property} state={state} />
                            {/* The console toolbar — filters, search, view toggle */}
                            <UnitsToolbarMini property={property} state={state} />

                            {state.unitsView === 'console' ? (
                                /* The quiet work-first rows */
                                <div className="bg-white border border-slate-200 rounded-xl shadow overflow-hidden">
                                    {units.map(u => (
                                        <UnitRow
                                            key={u.id}
                                            unit={u}
                                            expanded={state.unitId === u.id}
                                            more={state.unitId === u.id && state.more}
                                            variant={variant}
                                            onClick={() => state.clickUnit(u)}
                                            onToggleMore={state.toggleMore}
                                            showToast={state.showToast}
                                        />
                                    ))}
                                </div>
                            ) : (
                                /* The calm spatial cards */
                                <div className={`grid ${variant === 'desktop' ? 'grid-cols-[repeat(auto-fill,minmax(180px,1fr))]' : 'grid-cols-1'} gap-3`}>
                                    {units.map(u => (
                                        <UnitCard
                                            key={u.id}
                                            unit={u}
                                            variant={variant}
                                            expanded={state.unitId === u.id}
                                            more={state.unitId === u.id && state.more}
                                            onClick={() => state.clickUnit(u)}
                                            onToggleMore={state.toggleMore}
                                            showToast={state.showToast}
                                        />
                                    ))}
                                </div>
                            )}
                            {units.length === 0 && (
                                <div className="bg-white border border-slate-200 rounded-xl shadow p-6 text-center">
                                    <p className="text-xs font-bold text-slate-500">No units match this filter</p>
                                    <p className="text-2xs text-slate-400 mt-1">Clear the search or pick another chip.</p>
                                </div>
                            )}
                        </div>
                    )}

                    {state.tab === 'notices' && (
                        <div className="flex flex-col items-center justify-center py-10 text-center animate-fade-in">
                            <div className="w-14 h-14 rounded-full bg-slate-100 flex items-center justify-center mb-3">
                                <Megaphone className="w-6 h-6 text-slate-300" />
                            </div>
                            <p className="text-xs font-bold text-slate-500">No notices served</p>
                            <p className="text-2xs text-slate-400 mt-1 max-w-[240px]">
                                Quit notices, rent demands and 7-day notices appear here the moment they are drafted.
                            </p>
                        </div>
                    )}

                    {state.tab === 'financials' && (
                        <div className="space-y-3 animate-fade-in">
                            <div className="bg-white rounded-lg shadow-sm border border-slate-200 overflow-hidden">
                                <div className="px-4 py-2.5 border-b border-slate-100">
                                    <h3 className="text-xs font-bold text-slate-800">Payments</h3>
                                </div>
                                {property.payments.length === 0 ? (
                                    <p className="px-4 py-6 text-2xs text-slate-400 text-center">No payment history for this property yet.</p>
                                ) : property.payments.map(p => (
                                    <div key={p.id} className="px-4 py-2.5 border-b border-slate-50 last:border-0 flex items-center justify-between gap-2">
                                        <div className="min-w-0">
                                            <p className="text-2xs font-semibold text-slate-800 truncate">{p.description}</p>
                                            <p className="text-3xs text-slate-400">{fmtDate(p.date)}</p>
                                        </div>
                                        <div className="text-right flex-shrink-0">
                                            <p className="text-2xs font-bold text-slate-800">{fmtNaira(p.amount)}</p>
                                            <span className={`text-3xs font-black uppercase ${
                                                p.status === 'paid' ? 'text-emerald-600' : p.status === 'pending' ? 'text-amber-600' : 'text-red-600'
                                            }`}>{p.status}</span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {state.tab === 'relationships' && (
                        <div className="space-y-2.5 animate-fade-in">
                            <div className="bg-white rounded-lg shadow-sm border border-slate-200 p-3 flex items-center gap-3">
                                <div className="w-8 h-8 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center text-xs font-black flex-shrink-0">
                                    {property.owner.charAt(0)}
                                </div>
                                <div className="min-w-0">
                                    <p className="text-xs font-bold text-slate-800 truncate">{property.owner}</p>
                                    <p className="text-2xs text-slate-400">Owner</p>
                                </div>
                            </div>
                            {property.units.filter(u => u.tenantName).map(u => (
                                <div key={u.id} className="bg-white rounded-lg shadow-sm border border-slate-200 p-3 flex items-center gap-3">
                                    <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-600 flex items-center justify-center text-xs font-black flex-shrink-0">
                                        {u.tenantName!.charAt(0)}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <p className="text-xs font-bold text-slate-800 truncate">{u.tenantName}</p>
                                        <p className="text-2xs text-slate-400">Resident · {u.name}</p>
                                    </div>
                                    <span className={`text-3xs px-1.5 py-0.5 rounded-md font-bold uppercase border ${UNIT_STATUS_COLORS[u.status]}`}>{u.status}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {state.tab === 'tracking' && (
                        <div className="space-y-2.5 animate-fade-in">
                            {property.timeline.map(e => (
                                <div key={e.id} className="bg-white rounded-lg shadow-sm border border-slate-200 p-3 flex items-start gap-2.5">
                                    <div className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 ${
                                        e.type === 'inspection' ? 'bg-blue-50 text-blue-600'
                                        : e.type === 'maintenance' ? 'bg-amber-50 text-amber-600'
                                        : 'bg-emerald-50 text-emerald-600'
                                    }`}>
                                        {e.type === 'inspection' ? <Eye className="w-3.5 h-3.5" /> : e.type === 'maintenance' ? <Wrench className="w-3.5 h-3.5" /> : <Receipt className="w-3.5 h-3.5" />}
                                    </div>
                                    <div className="min-w-0">
                                        <p className="text-2xs font-semibold text-slate-800 leading-snug">{e.description}</p>
                                        <p className="text-3xs text-slate-400 mt-0.5">{fmtDate(e.date)}</p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

/** The empty detail pane — SplitMasterDetail's own placeholder. */
export const DetailEmptyState: React.FC<{ showToast: (t: string) => void }> = ({ showToast }) => (
    <div className="h-full flex flex-col items-center justify-center text-slate-300 animate-fade-in p-6 text-center relative">
        <div className="mb-5 opacity-50 text-slate-400">
            <svg className="w-12 h-12" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
        </div>
        <p className="text-sm font-medium text-slate-500">Select an item to view details</p>
        {/* The assistant FAB — present in the real workspace, honest here */}
        <button
            onClick={() => showToast('That\u2019s the assistant — see it at work in the band above.')}
            aria-label="The assistant"
            className="absolute bottom-4 right-4 w-9 h-9 rounded-full bg-primary-600 text-white shadow-lg flex items-center justify-center hover:bg-primary-700 transition-colors"
        >
            <span className="text-sm">✦</span>
        </button>
    </div>
);

/** The workspace nav the frames share (labels from the app's sidebar). */
export const WORKSPACE_NAV: { label: string; icon: React.ReactNode }[] = [
    { label: 'Home', icon: <Home className="w-3.5 h-3.5" /> },
    { label: 'Properties', icon: <Building2 className="w-3.5 h-3.5" /> },
    { label: 'Tasks', icon: <ListTodo className="w-3.5 h-3.5" /> },
    { label: 'Documents', icon: <FileText className="w-3.5 h-3.5" /> },
    { label: 'Messages', icon: <MessageSquare className="w-3.5 h-3.5" /> },
    { label: 'Calendar', icon: <CalendarDays className="w-3.5 h-3.5" /> },
    { label: 'Contacts', icon: <Users className="w-3.5 h-3.5" /> },
];

export const WORKSPACE_NAV_OPS: { label: string; icon: React.ReactNode }[] = [
    { label: 'Financials', icon: <Wallet className="w-3.5 h-3.5" /> },
    { label: 'Analytics', icon: <BarChart3 className="w-3.5 h-3.5" /> },
    { label: 'Settings', icon: <Cog className="w-3.5 h-3.5" /> },
];

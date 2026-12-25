/**
 * UtilityBillingPanel — ATRIUM §3.3: the separately-configured utility
 * billing console (electricity / water / other), mounted inside the
 * Service Charges & Fees section beside the Standard Bundle editor.
 *
 * THREE records, ONE writer:
 *   • Tariffs — how a utility is charged (metered × rate / flat / allocated
 *     pool), effective-dated and versioned like plans. A demand snapshots
 *     the tariff version it was billed under; a rate change never rewrites
 *     an issued demand.
 *   • Meters — the physical meter per unit/kind.
 *   • Readings — one immutable measurement per meter per period (a
 *     duplicate entry is refused, not merged).
 * and `Bill a period` writes the demands through utilityBilling.
 * billUtilityPeriod — metered units WITHOUT a reading for the period are
 * skipped, never estimated (nothing is invented, §3.3).
 *
 * Utilities ride the same service_charges rails as every other estate
 * charge — residents see them as separately-labelled rows with the
 * consumption breakdown attached. This is NOT a parallel billing system.
 */
import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatNumberWithCommas, parseFormattedNumber } from '../../utils/formatting';
import { Input, Select, Button } from '../ui';
import { CheckCircleIcon } from '../../constants';

const bareInput = 'w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold';

const KINDS = ['electricity', 'water', 'other'] as const;
const MODES = [
    { value: 'metered', label: 'Metered — consumption × rate' },
    { value: 'flat', label: 'Flat rate per unit' },
    { value: 'allocation', label: 'Allocated pool by basis' },
] as const;
const CYCLES = ['Monthly', 'Quarterly', 'Bi-Annually', 'Annually'] as const;

const periodLabel = (key: string) => {
    const m = /^(\d{4})-(\d{2})$/.exec(key);
    if (!m) return key;
    const names = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return `${names[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
};

const UtilityBillingPanel: React.FC<{ property: any; firmId: string }> = ({ property, firmId }) => {
    const { currentUser } = useAuth();
    const propertyId = String((property as any)._id || property.id || '');
    const sessionArgs = { firmId, propertyId, userEmail: currentUser?.email } as any;

    const tariffs = useQuery(api.utilityBilling.listTariffs, sessionArgs) as any[] | undefined;
    const meters = useQuery(api.utilityBilling.listMeters, sessionArgs) as any[] | undefined;

    const saveTariff = useMutation(api.utilityBilling.saveTariff);
    const saveMeter = useMutation(api.utilityBilling.saveMeter);
    const recordReading = useMutation(api.utilityBilling.recordReading);
    const billPeriod = useMutation(api.utilityBilling.billUtilityPeriod);

    // ── Tariff draft ──
    const [tKind, setTKind] = useState<string>('electricity');
    const [tLabel, setTLabel] = useState('');
    const [tMode, setTMode] = useState<string>('metered');
    const [tRate, setTRate] = useState('');   // ₦ per unit (naira input → kobo)
    const [tFlat, setTFlat] = useState('');   // ₦ flat / pool (naira input → kobo)
    const [tBasis, setTBasis] = useState<string>('equal');
    const [tCycle, setTCycle] = useState<string>('Monthly');
    const [tActive, setTActive] = useState(true);
    const [tBusy, setTBusy] = useState(false);
    const [tMsg, setTMsg] = useState<string | null>(null);
    const [tErr, setTErr] = useState<string | null>(null);

    // ── Meter draft ──
    const [mUnitKey, setMUnitKey] = useState('');
    const [mKind, setMKind] = useState<string>('electricity');
    const [mNumber, setMNumber] = useState('');
    const [mBusy, setMBusy] = useState(false);
    const [mMsg, setMMsg] = useState<string | null>(null);
    const [mErr, setMErr] = useState<string | null>(null);

    // ── Reading draft ──
    const [rMeterId, setRMeterId] = useState('');
    const [rPeriod, setRPeriod] = useState<string>(() => new Date().toISOString().slice(0, 7));
    const [rPrev, setRPrev] = useState('');
    const [rCurr, setRCurr] = useState('');
    const [rBusy, setRBusy] = useState(false);
    const [rMsg, setRMsg] = useState<string | null>(null);
    const [rErr, setRErr] = useState<string | null>(null);

    // ── Billing ──
    const [bPeriod, setBPeriod] = useState<string>(() => new Date().toISOString().slice(0, 7));
    const [bBusy, setBBusy] = useState(false);
    const [bMsg, setBMsg] = useState<string | null>(null);
    const [bErr, setBErr] = useState<string | null>(null);

    const unitRoster = useMemo(() => {
        const embedded: any[] = Array.isArray((property as any).units) ? (property as any).units : [];
        const base = String((property as any).id || (property as any)._id || '');
        if (embedded.length === 0) return [{ unitKey: String((property as any)._id || property.id || ''), label: 'The property' }];
        return embedded.map((u: any) => ({
            unitKey: `${base}_${String(u.id || u.unitName || '')}`,
            label: u.unitName || u.name || u.id || 'Unit',
        }));
    }, [property]);

    const handleSaveTariff = async () => {
        setTErr(null); setTMsg(null);
        if (!tLabel.trim()) { setTErr('Give the tariff a label (e.g. "Prepaid electricity — DisCo tariff").'); return; }
        setTBusy(true);
        try {
            await saveTariff({
                ...sessionArgs,
                utilityKind: tKind,
                label: tLabel.trim(),
                chargeMode: tMode,
                ...(tMode === 'metered' ? { unitRateKobo: Math.round((parseFormattedNumber(tRate) || 0) * 100) } : {}),
                ...(tMode !== 'metered' ? { flatAmountKobo: Math.round((parseFormattedNumber(tFlat) || 0) * 100) } : {}),
                ...(tMode === 'allocation' ? { allocationBasis: tBasis } : {}),
                cycle: tCycle,
                active: tActive,
            } as any);
            setTMsg('Tariff saved — version bumped. Issued demands keep the version they were billed under.');
            setTLabel('');
        } catch (e: any) {
            setTErr(e?.message || 'Failed to save the tariff.');
        } finally {
            setTBusy(false);
        }
    };

    const handleSaveMeter = async () => {
        setMErr(null); setMMsg(null);
        if (!mUnitKey) { setMErr('Pick the unit the meter serves.'); return; }
        setMBusy(true);
        try {
            await saveMeter({
                ...sessionArgs,
                unitKey: mUnitKey,
                unitLabel: unitRoster.find((u) => u.unitKey === mUnitKey)?.label,
                utilityKind: mKind,
                meterNumber: mNumber.trim() || undefined,
                active: true,
            } as any);
            setMMsg('Meter registered.');
            setMNumber('');
        } catch (e: any) {
            setMErr(e?.message || 'Failed to register the meter.');
        } finally {
            setMBusy(false);
        }
    };

    const handleRecordReading = async () => {
        setRErr(null); setRMsg(null);
        if (!rMeterId) { setRErr('Pick the meter.'); return; }
        if (rPrev === '' || rCurr === '') { setRErr('Both the previous and current readings are required.'); return; }
        setRBusy(true);
        try {
            const res = await recordReading({
                firmId,
                meterId: rMeterId,
                periodKey: rPeriod,
                previousValue: parseFormattedNumber(rPrev) || 0,
                currentValue: parseFormattedNumber(rCurr) || 0,
                readDate: new Date().toISOString().slice(0, 10),
            } as any);
            setRMsg(`Reading recorded — consumption ${res.consumption} units for ${periodLabel(rPeriod)}.`);
            setRPrev(''); setRCurr('');
        } catch (e: any) {
            setRErr(e?.message || 'Failed to record the reading.');
        } finally {
            setRBusy(false);
        }
    };

    const handleBillPeriod = async () => {
        setBErr(null); setBMsg(null);
        setBBusy(true);
        try {
            const res = await billPeriod({ firmId, propertyId, periodKey: bPeriod } as any);
            const skipped = (res.skippedNoReading || []).length;
            setBMsg(
                `${periodLabel(bPeriod)}: ${res.created} utility demand(s) raised` +
                (res.skippedExisting ? `, ${res.skippedExisting} already billed (never duplicated)` : '') +
                (skipped ? `, ${skipped} metered unit(s) skipped — no reading for the period (nothing estimated)` : '') +
                '.'
            );
        } catch (e: any) {
            setBErr(e?.message || 'Billing failed.');
        } finally {
            setBBusy(false);
        }
    };

    return (
        <div className="rounded-2xl border border-violet-200/80 dark:border-violet-900/40 bg-violet-50/40 dark:bg-violet-950/10 p-3 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                    <p className="text-2xs font-black text-violet-800 dark:text-violet-400 uppercase tracking-widest leading-none">Utilities — separately billed</p>
                    <p className="text-3xs text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">
                        Electricity, water and other metered or allocated services are configured and billed OUTSIDE the standard bundle.
                        Metered demands come only from recorded readings — a unit without a reading is skipped, never estimated.
                    </p>
                </div>
            </div>

            {/* Tariffs */}
            <div className="rounded-xl bg-white/60 dark:bg-zinc-900/40 p-2.5 space-y-2">
                <p className="text-3xs font-black uppercase tracking-widest text-slate-400">Tariffs</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <label className="block">
                        <span className="text-3xs font-bold uppercase text-slate-400">Utility</span>
                        <Select value={tKind} onChange={(e) => setTKind((e.target as HTMLSelectElement).value)} selectClassName={bareInput + ' mt-0.5'}
                            options={[{ value: 'electricity', label: 'Electricity' }, { value: 'water', label: 'Water' }, { value: 'other', label: 'Other utility' }]} />
                    </label>
                    <label className="block">
                        <span className="text-3xs font-bold uppercase text-slate-400">How it is charged</span>
                        <Select value={tMode} onChange={(e) => setTMode((e.target as HTMLSelectElement).value)} selectClassName={bareInput + ' mt-0.5'}
                            options={MODES.map((m) => ({ value: m.value, label: m.label }))} />
                    </label>
                    <label className="block">
                        <span className="text-3xs font-bold uppercase text-slate-400">Cycle</span>
                        <Select value={tCycle} onChange={(e) => setTCycle((e.target as HTMLSelectElement).value)} selectClassName={bareInput + ' mt-0.5'}
                            options={CYCLES.map((c) => ({ value: c, label: c }))} />
                    </label>
                    <label className="block sm:col-span-2">
                        <span className="text-3xs font-bold uppercase text-slate-400">Label</span>
                        <Input value={tLabel} onChange={(e) => setTLabel((e.target as HTMLInputElement).value)} placeholder="e.g. Prepaid electricity — DisCo tariff" className={bareInput + ' mt-0.5'} />
                    </label>
                    {tMode === 'metered' ? (
                        <label className="block">
                            <span className="text-3xs font-bold uppercase text-slate-400">Rate per unit (₦/kWh·litre)</span>
                            <Input value={tRate} onChange={(e) => setTRate((e.target as HTMLInputElement).value)} inputMode="decimal" placeholder="e.g. 62.50" className={bareInput + ' mt-0.5'} />
                        </label>
                    ) : (
                        <label className="block">
                            <span className="text-3xs font-bold uppercase text-slate-400">{tMode === 'flat' ? 'Flat amount per unit (₦)' : 'Pool to allocate (₦)'}</span>
                            <Input value={tFlat} onChange={(e) => setTFlat((e.target as HTMLInputElement).value)} inputMode="decimal" className={bareInput + ' mt-0.5'} />
                        </label>
                    )}
                    {tMode === 'allocation' && (
                        <label className="block">
                            <span className="text-3xs font-bold uppercase text-slate-400">Allocation basis</span>
                            <Select value={tBasis} onChange={(e) => setTBasis((e.target as HTMLSelectElement).value)} selectClassName={bareInput + ' mt-0.5'}
                                options={[{ value: 'equal', label: 'Equally across units' }, { value: 'unit_size', label: 'By unit size' }, { value: 'occupancy', label: 'By occupancy' }]} />
                        </label>
                    )}
                </div>
                {tErr && <p className="text-3xs font-bold text-red-600 dark:text-red-400" role="alert">{tErr}</p>}
                {tMsg && <p className="text-3xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1" role="status"><CheckCircleIcon className="w-3 h-3" /> {tMsg}</p>}
                <Button onClick={handleSaveTariff} disabled={tBusy} loading={tBusy} className="text-3xs font-black uppercase tracking-widest">
                    Save tariff
                </Button>
                {tariffs && tariffs.length > 0 && (
                    <ul className="space-y-1">
                        {tariffs.map((t: any) => (
                            <li key={String(t._id)} className="text-3xs text-slate-600 dark:text-zinc-300 flex flex-wrap gap-x-2">
                                <span className="font-bold">{String(t.label)}</span>
                                <span className="uppercase text-slate-400">{String(t.utilityKind)}</span>
                                <span>{String(t.chargeMode)} · v{Number(t.version ?? 1)} · {t.active ? 'active' : 'inactive'}</span>
                                {t.chargeMode === 'metered' && <span>₦{formatNumberWithCommas((Number(t.unitRateKobo ?? 0) / 100).toFixed(2) as any)}/unit</span>}
                                {t.chargeMode !== 'metered' && <span>₦{formatNumberWithCommas((Number(t.flatAmountKobo ?? 0) / 100).toFixed(2) as any)}</span>}
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            {/* Meters */}
            <div className="rounded-xl bg-white/60 dark:bg-zinc-900/40 p-2.5 space-y-2">
                <p className="text-3xs font-black uppercase tracking-widest text-slate-400">Meters</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <label className="block">
                        <span className="text-3xs font-bold uppercase text-slate-400">Unit</span>
                        <Select value={mUnitKey} onChange={(e) => setMUnitKey((e.target as HTMLSelectElement).value)} selectClassName={bareInput + ' mt-0.5'}
                            options={[{ value: '', label: 'Pick a unit…' }, ...unitRoster.map((u) => ({ value: u.unitKey, label: u.label }))]} />
                    </label>
                    <label className="block">
                        <span className="text-3xs font-bold uppercase text-slate-400">Utility</span>
                        <Select value={mKind} onChange={(e) => setMKind((e.target as HTMLSelectElement).value)} selectClassName={bareInput + ' mt-0.5'}
                            options={[{ value: 'electricity', label: 'Electricity' }, { value: 'water', label: 'Water' }, { value: 'other', label: 'Other utility' }]} />
                    </label>
                    <label className="block">
                        <span className="text-3xs font-bold uppercase text-slate-400">Meter number</span>
                        <Input value={mNumber} onChange={(e) => setMNumber((e.target as HTMLInputElement).value)} placeholder="optional" className={bareInput + ' mt-0.5'} />
                    </label>
                    <div className="flex items-end">
                        <Button onClick={handleSaveMeter} disabled={mBusy} loading={mBusy} className="text-3xs font-black uppercase tracking-widest w-full">
                            Register meter
                        </Button>
                    </div>
                </div>
                {mErr && <p className="text-3xs font-bold text-red-600 dark:text-red-400" role="alert">{mErr}</p>}
                {mMsg && <p className="text-3xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1" role="status"><CheckCircleIcon className="w-3 h-3" /> {mMsg}</p>}
                {meters && meters.length > 0 && (
                    <ul className="space-y-1">
                        {meters.map((m: any) => (
                            <li key={String(m._id)} className="text-3xs text-slate-600 dark:text-zinc-300 flex flex-wrap gap-x-2">
                                <span className="font-bold">{String(m.unitLabel || m.unitKey)}</span>
                                <span className="uppercase text-slate-400">{String(m.utilityKind)}</span>
                                {m.meterNumber && <span>#{String(m.meterNumber)}</span>}
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            {/* Readings */}
            <div className="rounded-xl bg-white/60 dark:bg-zinc-900/40 p-2.5 space-y-2">
                <p className="text-3xs font-black uppercase tracking-widest text-slate-400">Meter readings — one immutable record per meter per period</p>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <label className="block sm:col-span-2">
                        <span className="text-3xs font-bold uppercase text-slate-400">Meter</span>
                        <Select value={rMeterId} onChange={(e) => setRMeterId((e.target as HTMLSelectElement).value)} selectClassName={bareInput + ' mt-0.5'}
                            options={[{ value: '', label: 'Pick a meter…' }, ...(meters || []).map((m: any) => ({ value: String(m._id), label: `${String(m.unitLabel || m.unitKey)} · ${String(m.utilityKind)}${m.meterNumber ? ` · #${String(m.meterNumber)}` : ''}` }))]} />
                    </label>
                    <label className="block">
                        <span className="text-3xs font-bold uppercase text-slate-400">Period</span>
                        <Input type="month" value={rPeriod} onChange={(e) => setRPeriod((e.target as HTMLInputElement).value)} className={bareInput + ' mt-0.5'} />
                    </label>
                    <label className="block">
                        <span className="text-3xs font-bold uppercase text-slate-400">Previous</span>
                        <Input value={rPrev} onChange={(e) => setRPrev((e.target as HTMLInputElement).value)} inputMode="decimal" className={bareInput + ' mt-0.5'} />
                    </label>
                    <label className="block">
                        <span className="text-3xs font-bold uppercase text-slate-400">Current</span>
                        <Input value={rCurr} onChange={(e) => setRCurr((e.target as HTMLInputElement).value)} inputMode="decimal" className={bareInput + ' mt-0.5'} />
                    </label>
                </div>
                {rErr && <p className="text-3xs font-bold text-red-600 dark:text-red-400" role="alert">{rErr}</p>}
                {rMsg && <p className="text-3xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1" role="status"><CheckCircleIcon className="w-3 h-3" /> {rMsg}</p>}
                <Button onClick={handleRecordReading} disabled={rBusy} loading={rBusy} className="text-3xs font-black uppercase tracking-widest">
                    Record reading
                </Button>
            </div>

            {/* Bill a period */}
            <div className="rounded-xl bg-white/60 dark:bg-zinc-900/40 p-2.5 space-y-2">
                <p className="text-3xs font-black uppercase tracking-widest text-slate-400">Bill a period</p>
                <div className="flex flex-wrap items-end gap-2">
                    <label className="block">
                        <span className="text-3xs font-bold uppercase text-slate-400">Period</span>
                        <Input type="month" value={bPeriod} onChange={(e) => setBPeriod((e.target as HTMLInputElement).value)} className={bareInput + ' mt-0.5'} />
                    </label>
                    <Button onClick={handleBillPeriod} disabled={bBusy} loading={bBusy} className="text-3xs font-black uppercase tracking-widest">
                        Raise utility demands
                    </Button>
                </div>
                {bErr && <p className="text-3xs font-bold text-red-600 dark:text-red-400" role="alert">{bErr}</p>}
                {bMsg && <p className="text-3xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1" role="status"><CheckCircleIcon className="w-3 h-3" /> {bMsg}</p>}
            </div>
        </div>
    );
};

export default UtilityBillingPanel;


import React, { useMemo, useState } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { Property } from '../../types';
import { formatNumberWithCommas, parseFormattedNumber } from '../../utils/formatting';
import { Input, Button } from '../ui';
import { PlusIcon, TrashIcon, CheckCircleIcon } from '../../constants';

/**
 * ServiceChargePlanEditor — PHASE 5b (owner-approved design, 2026-12-18).
 *
 * The Standard bundle + Add-Ons catalogue + per-unit selections, mounted in
 * the property form's "Service Charges & Fees" section when a saved property
 * is being edited (plans attach to ONE stable property row — estate identity
 * is address-dedup, so the config needs the Convex _id).
 *
 * Semantics preserved here:
 *   - components may be a DESCRIPTIVE list (no amounts) or ITEMISED —
 *     itemised rows must reconcile to the bundle total (the server rejects
 *     a mismatch; never a fabricated amount);
 *   - unit overrides keep "0 is a real value" (agreedAmount 0 = exempt);
 *   - every selection write is append-only with consent metadata — the
 *     audit trail; back-dated effective dates need a note;
 *   - empty plan data falls back to today's per-unit behaviour.
 */

interface PlanComponentDraft {
  label: string;
  amount: string; // '' = descriptive
}

const FREQUENCIES = ['Monthly', 'Quarterly', 'Bi-Annually', 'Annually'] as const;
const SELECTION_STATUSES = ['pending', 'active', 'opted_out', 'cancelled'] as const;

const ServiceChargePlanEditor: React.FC<{ property: Property; firmId: string }> = ({ property, firmId }) => {
  const { currentUser } = useAuth();
  const sessionArgs = { firmId, propertyId: String((property as any)._id || property.id || ''), userEmail: currentUser?.email } as any;

  const plans = useQuery(api.serviceChargePlans.listPlans, sessionArgs) as any[] | undefined;
  const addons = useQuery(api.serviceChargePlans.listAddons, sessionArgs) as any[] | undefined;
  const selections = useQuery(api.serviceChargePlans.listSelections, sessionArgs) as any[] | undefined;

  const savePlan = useMutation(api.serviceChargePlans.savePlan);
  const saveAddon = useMutation(api.serviceChargePlans.saveAddon);
  const setAvailability = useMutation(api.serviceChargePlans.setAddonAvailability);
  const setSelection = useMutation(api.serviceChargePlans.setUnitAddonSelection);

  const editingPropertyId = String((property as any)._id || property.id || '');

  // ── Unit roster (the tenancy-backfill walk: standalone row = 1 unit) ──
  const units = useMemo(() => {
    const embedded: any[] = Array.isArray((property as any).units) ? (property as any).units : [];
    const propKeyBase = String((property as any)._id || property.id || '');
    if (embedded.length === 0) {
      return [{ unitKey: propKeyBase, label: (property as any).address?.split(',')[0] || 'The property' }];
    }
    return embedded.map((u: any) => ({
      unitKey: `${String(property.id || (property as any)._id)}_${String(u.id || u.unitName || '')}`,
      label: u.unitName || u.name || u.id || 'Unit',
    }));
  }, [property]);

  // ── Standard bundle draft ──
  const [planName, setPlanName] = useState('');
  const [planAmount, setPlanAmount] = useState('');
  const [planFrequency, setPlanFrequency] = useState<(typeof FREQUENCIES)[number]>('Monthly');
  const [planAllocation, setPlanAllocation] = useState<'flat' | 'unit_override'>('flat');
  const [components, setComponents] = useState<PlanComponentDraft[]>([{ label: '', amount: '' }]);
  const [planActive, setPlanActive] = useState(true);
  const [planBusy, setPlanBusy] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planSaved, setPlanSaved] = useState<string | null>(null);

  const itemised = components.filter(c => c.label.trim() && c.amount.trim() !== '');
  const allItemised = itemised.length > 0 && components.every(c => !c.label.trim() || c.amount.trim() !== '');
  const itemisedTotal = allItemised
    ? itemised.reduce((s, c) => s + (parseFormattedNumber(c.amount) || 0), 0)
    : null;
  const declaredTotal = parseFormattedNumber(planAmount) || null;
  const reconciliationError = allItemised && declaredTotal !== null && itemisedTotal !== null
    && Math.abs(itemisedTotal - declaredTotal) > 0.005
    ? `Components add up to ₦${itemisedTotal!.toLocaleString('en-NG')} — the total says ₦${declaredTotal.toLocaleString('en-NG')}.`
    : null;

  const handleSavePlan = async () => {
    setPlanError(null); setPlanSaved(null);
    if (!planName.trim()) { setPlanError('The bundle needs a name.'); return; }
    setPlanBusy(true);
    try {
      const res = await savePlan({
        ...sessionArgs,
        name: planName.trim(),
        components: components
          .filter(c => c.label.trim())
          .map(c => ({ label: c.label.trim(), ...(c.amount.trim() !== '' ? { amount: parseFormattedNumber(c.amount) || 0 } : {}) })),
        billingFrequency: planFrequency,
        amount: planAmount.trim() !== '' ? (parseFormattedNumber(planAmount) || 0) : undefined,
        allocationMethod: planAllocation,
        active: planActive,
      });
      setPlanSaved(`Saved — plan version ${res.version}. Bills from the next cycle snapshot this version.`);
    } catch (e: any) {
      setPlanError(e?.message || 'Failed to save the bundle.');
    } finally {
      setPlanBusy(false);
    }
  };

  // ── Add-on draft ──
  const [addonName, setAddonName] = useState('');
  const [addonAmount, setAddonAmount] = useState('');
  const [addonFrequency, setAddonFrequency] = useState<(typeof FREQUENCIES)[number]>('Monthly');
  const [addonBusy, setAddonBusy] = useState(false);
  const [addonError, setAddonError] = useState<string | null>(null);

  const handleAddAddon = async () => {
    setAddonError(null);
    if (!addonName.trim()) { setAddonError('Name the add-on first.'); return; }
    setAddonBusy(true);
    try {
      await saveAddon({
        ...sessionArgs,
        name: addonName.trim(),
        amount: parseFormattedNumber(addonAmount) || 0,
        frequency: addonFrequency,
        available: true,
      });
      setAddonName(''); setAddonAmount('');
    } catch (e: any) {
      setAddonError(e?.message || 'Failed to save the add-on.');
    } finally {
      setAddonBusy(false);
    }
  };

  // ── Per-unit selection draft ──
  const [selAddonId, setSelAddonId] = useState('');
  const [selUnitKey, setSelUnitKey] = useState('');
  const [selStatus, setSelStatus] = useState<(typeof SELECTION_STATUSES)[number]>('active');
  const [selEffectiveFrom, setSelEffectiveFrom] = useState(() => new Date().toISOString().split('T')[0]);
  const [selAgreed, setSelAgreed] = useState('');
  const [selNote, setSelNote] = useState('');
  const [selBusy, setSelBusy] = useState(false);
  const [selError, setSelError] = useState<string | null>(null);
  const [selSaved, setSelSaved] = useState<string | null>(null);

  const handleSetSelection = async () => {
    setSelError(null); setSelSaved(null);
    if (!selAddonId) { setSelError('Pick the add-on.'); return; }
    if (!selUnitKey) { setSelError('Pick the unit.'); return; }
    setSelBusy(true);
    try {
      await setSelection({
        ...sessionArgs,
        addonId: selAddonId,
        unitKey: selUnitKey,
        unitLabel: units.find(u => u.unitKey === selUnitKey)?.label,
        status: selStatus,
        effectiveFrom: new Date(selEffectiveFrom).getTime(),
        agreedAmount: selAgreed.trim() !== '' ? (parseFormattedNumber(selAgreed) || 0) : undefined,
        notes: selNote.trim() || undefined,
      });
      setSelSaved(`Recorded — consent stamped for ${currentUser?.email || 'staff'}.`);
    } catch (e: any) {
      setSelError(e?.message || 'Failed to record the selection.');
    } finally {
      setSelBusy(false);
    }
  };

  const addonNameOf = (id: string) => (addons || []).find(a => String(a._id) === id)?.name || 'add-on';

  if (!editingPropertyId) return null;

  return (
    <div className="mt-3 space-y-3">
      {/* ─── Standard bundle ─── */}
      <div className="rounded-2xl border border-teal-200/80 dark:border-teal-900/40 bg-teal-50/40 dark:bg-teal-950/10 p-3 space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-2xs font-black text-teal-800 dark:text-teal-500 uppercase tracking-widest leading-none">Standard Bundle</p>
            <p className="text-3xs text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">The property's recurring service-charge bundle. Components may stay descriptive, or be itemised and reconcile to the total. Unit overrides keep their own amounts.</p>
          </div>
          <label className="flex items-center gap-1.5 flex-shrink-0 cursor-pointer">
            <input type="checkbox" checked={planActive} onChange={e => setPlanActive(e.target.checked)} className="rounded border-slate-200 text-teal-600 focus:ring-teal-500 w-3 h-3" />
            <span className="text-2xs font-bold text-slate-500 uppercase tracking-tight">Active</span>
          </label>
        </div>
        {(plans || []).length > 0 && (
          <div className="space-y-1">
            {(plans || []).map((p: any) => (
              <div key={String(p._id)} className="flex items-center justify-between gap-2 text-2xs bg-white dark:bg-zinc-900 rounded-lg border border-slate-100 dark:border-zinc-800 px-2.5 py-1.5">
                <span className="font-bold text-slate-700 dark:text-zinc-200 truncate">{p.name}{p.active ? '' : ' (archived)'}</span>
                <span className="text-slate-400 whitespace-nowrap">
                  {p.amount != null ? `₦${formatNumberWithCommas(p.amount)}` : 'per-unit amounts'} · {p.billingFrequency} · v{p.version}
                </span>
              </div>
            ))}
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <div className="space-y-1">
            <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Bundle name</label>
            <Input type="text" styleVariant="bare" inputClassName="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold" value={planName} onChange={e => setPlanName(e.target.value)} placeholder="e.g. Estate Service Bundle 2026" />
          </div>
          <div className="space-y-1">
            <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Total per cycle (₦)</label>
            <Input type="text" styleVariant="bare" inputClassName="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold" value={planAmount} onChange={e => setPlanAmount(formatNumberWithCommas(parseFormattedNumber(e.target.value)))} placeholder="blank = per-unit amounts rule" />
          </div>
          <div className="space-y-1">
            <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Billed how often</label>
            <select value={planFrequency} onChange={e => setPlanFrequency(e.target.value as any)} className="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold">
              {FREQUENCIES.map(f => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>
        </div>
        <div className="space-y-1">
          <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Allocation</label>
          <div className="flex gap-2">
            {(['flat', 'unit_override'] as const).map(m => (
              <button key={m} type="button" onClick={() => setPlanAllocation(m)}
                className={`px-3 py-1.5 rounded-lg text-2xs font-black uppercase tracking-widest border transition-all ${planAllocation === m ? 'bg-teal-600 text-white border-teal-600' : 'bg-white dark:bg-zinc-900 text-slate-500 border-slate-200 dark:border-zinc-700'}`}>
                {m === 'flat' ? 'Flat — one total for every unit' : 'Unit override — units keep their own amounts'}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Components (blank amount = descriptive line)</label>
          {components.map((c, i) => (
            <div key={i} className="flex gap-2 items-center">
              <input type="text" value={c.label} onChange={e => setComponents(prev => prev.map((x, j) => j === i ? { ...x, label: e.target.value } : x))}
                className="flex-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold" placeholder={`Component ${i + 1} — e.g. Diesel, Security, Cleaning`} />
              <input type="text" value={c.amount} onChange={e => setComponents(prev => prev.map((x, j) => j === i ? { ...x, amount: formatNumberWithCommas(parseFormattedNumber(e.target.value)) } : x))}
                className="w-28 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold" placeholder="₦ (optional)" />
              <button type="button" onClick={() => setComponents(prev => prev.filter((_, j) => j !== i))}
                className="p-1.5 text-slate-400 hover:text-red-600 rounded-md transition-colors" title="Remove component">
                <TrashIcon className="w-3 h-3" />
              </button>
            </div>
          ))}
          <button type="button" onClick={() => setComponents(prev => [...prev, { label: '', amount: '' }])}
            className="text-2xs font-black text-teal-700 dark:text-teal-400 uppercase tracking-widest hover:underline flex items-center gap-1">
            <PlusIcon className="w-3 h-3" /> Add component
          </button>
          {reconciliationError && (
            <p className="text-2xs font-bold text-red-600 dark:text-red-400" role="alert">{reconciliationError}</p>
          )}
        </div>
        {planError && <p className="text-2xs font-bold text-red-600 dark:text-red-400" role="alert">{planError}</p>}
        {planSaved && <p className="text-2xs font-bold text-emerald-600 dark:text-emerald-400" role="status">{planSaved}</p>}
        <Button onClick={handleSavePlan} disabled={planBusy || !!reconciliationError} className="w-full sm:w-auto px-4 py-2 text-2xs font-black uppercase tracking-widest">
          {planBusy ? 'Saving…' : 'Save Bundle'}
        </Button>
      </div>

      {/* ─── Add-ons catalogue ─── */}
      <div className="rounded-2xl border border-sky-200/80 dark:border-sky-900/40 bg-sky-50/40 dark:bg-sky-950/10 p-3 space-y-2.5">
        <div>
          <p className="text-2xs font-black text-sky-800 dark:text-sky-500 uppercase tracking-widest leading-none">Add-Ons Catalogue</p>
          <p className="text-3xs text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">Optional extras a unit can opt into. Each opted-in unit gets its own bill line — residents always see add-ons separately from the core service charge.</p>
        </div>
        {(addons || []).map((a: any) => (
          <div key={String(a._id)} className="flex items-center justify-between gap-2 text-2xs bg-white dark:bg-zinc-900 rounded-lg border border-slate-100 dark:border-zinc-800 px-2.5 py-1.5">
            <span className="font-bold text-slate-700 dark:text-zinc-200 truncate">{a.name}{a.available ? '' : ' (unavailable)'}</span>
            <span className="flex items-center gap-2 text-slate-400 whitespace-nowrap">
              ₦{formatNumberWithCommas(a.amount)} · {a.frequency}
              <button type="button" onClick={async () => { try { await setAvailability({ firmId, addonId: String(a._id), available: !a.available }); } catch { /* toast surfaces via the query re-fetch */ } }}
                className={`px-2 py-0.5 rounded-full text-3xs font-black uppercase tracking-widest ${a.available ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400' : 'bg-slate-100 dark:bg-zinc-800 text-slate-400'}`}>
                {a.available ? 'Available' : 'Hidden'}
              </button>
            </span>
          </div>
        ))}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end">
          <div className="space-y-1 md:col-span-2">
            <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">New add-on</label>
            <Input type="text" styleVariant="bare" inputClassName="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold" value={addonName} onChange={e => setAddonName(e.target.value)} placeholder="e.g. Backup Generator, Fiber Internet" />
          </div>
          <div className="space-y-1">
            <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">₦ per cycle</label>
            <Input type="text" styleVariant="bare" inputClassName="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold" value={addonAmount} onChange={e => setAddonAmount(formatNumberWithCommas(parseFormattedNumber(e.target.value)))} placeholder="0.00" />
          </div>
          <div className="space-y-1">
            <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Frequency</label>
            <select value={addonFrequency} onChange={e => setAddonFrequency(e.target.value as any)} className="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold">
              {FREQUENCIES.map(f => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>
        </div>
        {addonError && <p className="text-2xs font-bold text-red-600 dark:text-red-400" role="alert">{addonError}</p>}
        <Button onClick={handleAddAddon} disabled={addonBusy} className="w-full sm:w-auto px-4 py-2 text-2xs font-black uppercase tracking-widest">
          {addonBusy ? 'Saving…' : 'Add to Catalogue'}
        </Button>
      </div>

      {/* ─── Unit selections (consent + effective dating) ─── */}
      {(addons || []).length > 0 && (
        <div className="rounded-2xl border border-slate-200/80 dark:border-zinc-700/60 bg-white/40 dark:bg-zinc-900/40 p-3 space-y-2.5">
          <div>
            <p className="text-2xs font-black text-slate-700 dark:text-zinc-200 uppercase tracking-widest leading-none">Unit Opt-ins &amp; Opt-outs</p>
            <p className="text-3xs text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">Every decision is recorded with who consented and when — the audit trail. A unit's agreed amount may differ from the catalogue (0 = genuinely exempt).</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <div className="space-y-1">
              <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Add-on</label>
              <select value={selAddonId} onChange={e => setSelAddonId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold">
                <option value="">— pick —</option>
                {(addons || []).map((a: any) => <option key={String(a._id)} value={String(a._id)}>{a.name}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Unit</label>
              <select value={selUnitKey} onChange={e => setSelUnitKey(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold">
                <option value="">— pick —</option>
                {units.map(u => <option key={u.unitKey} value={u.unitKey}>{u.label}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Decision</label>
              <select value={selStatus} onChange={e => setSelStatus(e.target.value as any)} className="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold">
                {SELECTION_STATUSES.map(s => <option key={s} value={s}>{s === 'active' ? 'Opt in (active)' : s === 'opted_out' ? 'Opt out' : s}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Effective from</label>
              <Input type="date" styleVariant="bare" inputClassName="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold" value={selEffectiveFrom} onChange={e => setSelEffectiveFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Agreed ₦ (blank = catalogue)</label>
              <Input type="text" styleVariant="bare" inputClassName="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold" value={selAgreed} onChange={e => setSelAgreed(formatNumberWithCommas(parseFormattedNumber(e.target.value)))} placeholder="0 = exempt" />
            </div>
            <div className="space-y-1">
              <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Note (needed for back-dates)</label>
              <Input type="text" styleVariant="bare" inputClassName="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold" value={selNote} onChange={e => setSelNote(e.target.value)} placeholder="e.g. signed at inspection" />
            </div>
          </div>
          {selError && <p className="text-2xs font-bold text-red-600 dark:text-red-400" role="alert">{selError}</p>}
          {selSaved && <p className="text-2xs text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1" role="status"><CheckCircleIcon className="w-3 h-3" /> {selSaved}</p>}
          <Button onClick={handleSetSelection} disabled={selBusy} className="w-full sm:w-auto px-4 py-2 text-2xs font-black uppercase tracking-widest">
            {selBusy ? 'Recording…' : `Record ${selStatus === 'opted_out' ? 'opt-out' : 'decision'} for ${selUnitKey ? addonNameOf(selAddonId) : 'add-on'}`}
          </Button>
        </div>
      )}
    </div>
  );
};

export default ServiceChargePlanEditor;

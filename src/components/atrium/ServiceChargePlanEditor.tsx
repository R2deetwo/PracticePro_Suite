
import React, { useMemo, useState } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { Property } from '../../types';
import { formatNumberWithCommas, parseFormattedNumber } from '../../utils/formatting';
import { MoneyInput } from '../ui';
import { Input, Select, Button, ToggleSwitch } from '../ui';
import { PlusIcon, TrashIcon, CheckCircleIcon } from '../../constants';
import UtilityBillingPanel from './UtilityBillingPanel';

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
 *
 * Built entirely on ui/ primitives (ADR-0004 — new code adds no raw
 * form elements): Input, Select, Button, ToggleSwitch.
 */

interface PlanComponentDraft {
  label: string;
  amount: string; // '' = descriptive
}

const FREQUENCIES = ['Monthly', 'Quarterly', 'Bi-Annually', 'Annually'] as const;
const SELECTION_STATUSES = ['pending', 'active', 'opted_out', 'cancelled'] as const;

const bareInput = 'w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs font-bold';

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
  // ATRIUM §3.1 — how the estate bills the standard bundle: 'per_component'
  // (legacy — one demand row per shared-service category) or 'consolidated'
  // (ONE demand per unit per billing period carrying the full breakdown).
  const [planDemandMode, setPlanDemandMode] = useState<'per_component' | 'consolidated'>('per_component');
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
        demandMode: planDemandMode,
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
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <ToggleSwitch checked={planActive} onChange={setPlanActive} label="Bundle active" />
            <span className="text-2xs font-bold text-slate-500 uppercase tracking-tight">Active</span>
          </div>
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
            <Input type="text" styleVariant="bare" inputClassName={bareInput} value={planName} onChange={e => setPlanName(e.target.value)} placeholder="e.g. Estate Service Bundle 2026" />
          </div>
          <div className="space-y-1">
            <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Total per cycle (₦)</label>
            <MoneyInput value={planAmount} onChange={(v, text) => setPlanAmount(text)} currency="" styleVariant="bare" inputClassName={bareInput} placeholder="blank = per-unit amounts rule" />
          </div>
          <div className="space-y-1">
            <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Billed how often</label>
            <Select styleVariant="bare" selectClassName={bareInput} value={planFrequency} onChange={(e: any) => setPlanFrequency(e.target.value)}
              options={FREQUENCIES.map(f => ({ value: f, label: f }))} />
          </div>
        </div>
        <div className="space-y-1">
          <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Allocation</label>
          <Select styleVariant="bare" selectClassName={`${bareInput} md:max-w-xs`} value={planAllocation} onChange={(e: any) => setPlanAllocation(e.target.value)}
            options={[
              { value: 'flat', label: 'Flat — one total for every unit' },
              { value: 'unit_override', label: 'Unit override — units keep their own amounts' },
            ]} />
        </div>
        <div className="space-y-1.5">
          <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Components (blank amount = descriptive line)</label>
          {components.map((c, i) => (
            <div key={i} className="flex gap-2 items-center">
              <Input type="text" styleVariant="bare" inputClassName={bareInput} value={c.label}
                onChange={e => setComponents(prev => prev.map((x, j) => j === i ? { ...x, label: e.target.value } : x))}
                placeholder={`Component ${i + 1} — e.g. Diesel, Security, Cleaning`} />
              <MoneyInput value={c.amount} onChange={(v, text) => setComponents(prev => prev.map((x, j) => j === i ? { ...x, amount: text } : x))} currency="" styleVariant="bare" inputClassName={`${bareInput} w-28 flex-shrink-0`} placeholder="₦ (optional)" />
              <Button variant="bare" iconOnly icon={TrashIcon} aria-label={`Remove component ${i + 1}`}
                className="text-slate-400 hover:text-red-600 flex-shrink-0"
                onClick={() => setComponents(prev => prev.filter((_, j) => j !== i))} />
            </div>
          ))}
          <Button variant="bare" icon={PlusIcon} className="text-2xs font-black text-teal-700 dark:text-teal-400 uppercase tracking-widest hover:underline w-auto px-0"
            onClick={() => setComponents(prev => [...prev, { label: '', amount: '' }])}>
            Add component
          </Button>
          {/* ATRIUM §3.1 — billing arrangement for the standard bundle. */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="block">
            <span className="text-3xs font-black uppercase tracking-widest text-slate-400">Billing arrangement</span>
            <Select
              value={planDemandMode}
              onChange={(e) => setPlanDemandMode((e.target as HTMLSelectElement).value as 'per_component' | 'consolidated')}
              selectClassName={bareInput + " mt-0.5"}
              options={[
                { value: 'per_component', label: 'Per service component (legacy)' },
                { value: 'consolidated', label: 'One consolidated demand per unit per period' },
              ]}
            />
          </label>
          <p className="text-3xs text-slate-500 dark:text-zinc-400 self-end leading-relaxed">
            {planDemandMode === 'consolidated'
              ? 'Each unit receives ONE demand per billing period with the full component breakdown attached. The itemised components must reconcile to the total.'
              : 'Each shared-service component is demanded separately, as configured today.'}
          </p>
        </div>
        {reconciliationError && (
            <p className="text-2xs font-bold text-red-600 dark:text-red-400" role="alert">{reconciliationError}</p>
          )}
        </div>
        {planError && <p className="text-2xs font-bold text-red-600 dark:text-red-400" role="alert">{planError}</p>}
        {planSaved && <p className="text-2xs font-bold text-emerald-600 dark:text-emerald-400" role="status">{planSaved}</p>}
        <Button onClick={handleSavePlan} disabled={planBusy || !!reconciliationError} loading={planBusy} className="w-full sm:w-auto text-2xs font-black uppercase tracking-widest">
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
              <Button variant="bare" className={`px-2 py-0.5 rounded-full text-3xs font-black uppercase tracking-widest ${a.available ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400' : 'bg-slate-100 dark:bg-zinc-800 text-slate-400'} w-auto`}
                onClick={async () => { try { await setAvailability({ firmId, addonId: String(a._id), available: !a.available }); } catch { /* re-fetch surfaces the failure */ } }}>
                {a.available ? 'Available' : 'Hidden'}
              </Button>
            </span>
          </div>
        ))}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end">
          <div className="space-y-1 md:col-span-2">
            <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">New add-on</label>
            <Input type="text" styleVariant="bare" inputClassName={bareInput} value={addonName} onChange={e => setAddonName(e.target.value)} placeholder="e.g. Backup Generator, Fiber Internet" />
          </div>
          <div className="space-y-1">
            <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">₦ per cycle</label>
            <MoneyInput value={addonAmount} onChange={(v, text) => setAddonAmount(text)} currency="" styleVariant="bare" inputClassName={bareInput} placeholder="0.00" />
          </div>
          <div className="space-y-1">
            <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Frequency</label>
            <Select styleVariant="bare" selectClassName={bareInput} value={addonFrequency} onChange={(e: any) => setAddonFrequency(e.target.value)}
              options={FREQUENCIES.map(f => ({ value: f, label: f }))} />
          </div>
        </div>
        {addonError && <p className="text-2xs font-bold text-red-600 dark:text-red-400" role="alert">{addonError}</p>}
        <Button onClick={handleAddAddon} disabled={addonBusy} loading={addonBusy} className="w-full sm:w-auto text-2xs font-black uppercase tracking-widest">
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
              <Select styleVariant="bare" selectClassName={bareInput} value={selAddonId} onChange={(e: any) => setSelAddonId(e.target.value)}
                placeholder="— pick —"
                options={(addons || []).map((a: any) => ({ value: String(a._id), label: a.name }))} />
            </div>
            <div className="space-y-1">
              <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Unit</label>
              <Select styleVariant="bare" selectClassName={bareInput} value={selUnitKey} onChange={(e: any) => setSelUnitKey(e.target.value)}
                placeholder="— pick —"
                options={units.map(u => ({ value: u.unitKey, label: u.label }))} />
            </div>
            <div className="space-y-1">
              <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Decision</label>
              <Select styleVariant="bare" selectClassName={bareInput} value={selStatus} onChange={(e: any) => setSelStatus(e.target.value)}
                options={[
                  { value: 'active', label: 'Opt in (active)' },
                  { value: 'opted_out', label: 'Opt out' },
                  { value: 'pending', label: 'pending' },
                  { value: 'cancelled', label: 'cancelled' },
                ]} />
            </div>
            <div className="space-y-1">
              <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Effective from</label>
              <Input type="date" styleVariant="bare" inputClassName={bareInput} value={selEffectiveFrom} onChange={e => setSelEffectiveFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Agreed ₦ (blank = catalogue)</label>
              <MoneyInput value={selAgreed} onChange={(v, text) => setSelAgreed(text)} currency="" styleVariant="bare" inputClassName={bareInput} placeholder="0 = exempt" />
            </div>
            <div className="space-y-1">
              <label className="text-3xs font-bold text-slate-400 uppercase tracking-widest">Note (needed for back-dates)</label>
              <Input type="text" styleVariant="bare" inputClassName={bareInput} value={selNote} onChange={e => setSelNote(e.target.value)} placeholder="e.g. signed at inspection" />
            </div>
          </div>
          {selError && <p className="text-2xs font-bold text-red-600 dark:text-red-400" role="alert">{selError}</p>}
          {selSaved && <p className="text-2xs text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1" role="status"><CheckCircleIcon className="w-3 h-3" /> {selSaved}</p>}
          <Button onClick={handleSetSelection} disabled={selBusy} loading={selBusy} className="w-full sm:w-auto text-2xs font-black uppercase tracking-widest">
            {selBusy ? 'Recording…' : `Record ${selStatus === 'opted_out' ? 'opt-out' : 'decision'} for ${selUnitKey ? addonNameOf(selAddonId) : 'add-on'}`}
          </Button>
        </div>
      )}
      {/* ATRIUM §3.3 — utilities are configured and billed SEPARATELY from
      the standard bundle (their own tariffs, meters and readings). */}
  <UtilityBillingPanel property={property} firmId={firmId} />
</div>
  );
};

export default ServiceChargePlanEditor;

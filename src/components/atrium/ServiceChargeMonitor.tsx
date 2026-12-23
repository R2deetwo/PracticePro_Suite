/**
 * ServiceChargeMonitor — the firm-side enforcement surface for recurring
 * service bills (the `service_charges` Convex table).
 *
 * DUAL-SYSTEM NOTE (updated page-audit round 6):
 * The app tracks service-charge money in TWO stores, on purpose:
 *   1. THIS monitor (`service_charges` rows) — obligations & enforcement:
 *      due reminders, defaulter alerts, penalties, wallet auto-deduct,
 *      tenant-portal dues, WhatsApp notices. Category-level (Diesel,
 *      Security, ...). Firm enters these via "Add Charge".
 *   2. The lease ledger (`rentalDetails.scAmount/scPeriods`) — per-lease
 *      period settlement shown in PropertyDetailView (ServiceChargeBars)
 *      and healed during onboarding (OnboardUnitLedgerModal). Receipts/
 *      PDV read from here.
 * The two stores model different domain objects (enforcement obligation vs
 * lease-period settlement), so a full table merge remains out of scope. The
 * migration-gated gaps WERE closed in round 6:
 *   • `service_charges.tenantId` is now backfilled (convex/migrations.ts
 *     backfillServiceChargeTenants — additive, idempotent) and auto-filled
 *     on every upsert, so portal dues + wallet auto-deduct see all rows;
 *   • every server consumer resolves unitIds through convex/unitLookup.ts,
 *     which understands all four unitId shapes (custom id, Convex _id,
 *     composite `propId_unitId`, bare embedded unit id) — embedded units
 *     are no longer silently skipped by reminders / auto-deduct / receipts.
 * The round-5 "untracked lease charges" bridge below remains the one-tap
 * way to switch enforcement on for lease-declared charges.
 */
import React, { useState, useMemo } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { useQuery, useMutation, useAction } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useUI } from '../../contexts/UIContext';
import { useMatterState } from '../../contexts/MatterContext';
import { useOfflineQueue } from '../../hooks/useOfflineQueue';
import { resolveServiceChargeAmount } from '../../utils/serviceCharge';
import { ComposeModalPrefill } from './ComposeModal';
import { ServiceCharge, ServiceChargeCategory } from '../../types';
import { formatLargeNumber, formatNairaWhole } from '../../utils/formatting';
import { parseMoneyValue } from '../../utils/moneyInput';
import { useUnitDropdownOptions, usePropertyGroups } from '../../hooks/usePropertyGroups';
import { chargeTypeOptions, chargeTypeLabel, ChargeTypeOption } from '../../utils/chargeTypeUtils';
import { FilterChipBar } from '../ui/FilterChipBar';
import { Button as UiButton, Input as UiInput, Select as UiSelect, MoneyInput } from '../ui';
import { isActiveFinancialRecord } from '../../utils/financialLifecycle';

import { Z_CLASS } from '../../overlays/constants';
import { Skeleton } from '../ui/Skeleton';
// ── Icons ─────────────────────────────────────────────────────────────────
const AlertIcon = ({ className = "w-4 h-4" }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
    <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
  </svg>
);
const BanIcon = ({ className = "w-4 h-4" }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
    <circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>
  </svg>
);
const ZapIcon = ({ className = "w-4 h-4" }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
  </svg>
);
const MessageIcon = ({ className = "w-4 h-4" }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
    <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
  </svg>
);
const CheckIcon = ({ className = "w-4 h-4" }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
    <polyline points="20 6 9 17 4 12"/>
  </svg>
);
const PlusIcon = ({ className = "w-4 h-4" }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
    <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
  </svg>
);
const FilterIcon = ({ className = "w-4 h-4" }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
    <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>
  </svg>
);

// ── Helpers ───────────────────────────────────────────────────────────────
const CYCLE_MS = { Monthly: 30 * 86400000, Quarterly: 90 * 86400000, Annually: 365 * 86400000 };
// Task 51: registry-extensible categories — custom types (e.g. "Waste
// Management") get a neutral tag icon instead of rendering undefined.
const CAT_ICONS: Record<string, string> = {
  Diesel: '⛽', Security: '🛡️', Cleaning: '🧹', Water: '💧', Other: '🔧',
};
const catIcon = (c: string) => CAT_ICONS[c] ?? '🏷️';
const PENALTY_RATE = 0.05; // 5%

// ── Lease-bridge helpers (round 5) ─────────────────────────────────────────
/** Lease serviceChargeFrequency → monitor cycle. Bi-Annually has no row-level
 *  cycle equivalent, so it maps to Annually (post-payment due-date advance is
 *  editable per charge; the lease frequency is recorded in the notes). */
const LEASE_CYCLE: Record<string, 'Monthly' | 'Quarterly' | 'Annually'> = {
  Monthly: 'Monthly', Quarterly: 'Quarterly', 'Annually': 'Annually', 'Bi-Annually': 'Annually',
};

interface LeaseSc {
  /** unit key as AddChargeModal's dropdown would submit it */
  unitKey: string;
  /** bare embedded-unit id (older rows may key on this) */
  bareId: string;
  label: string;
  amount: number;
  frequency?: string;
}

function shortAddr(address?: string): string {
  return (address || '').split(',')[0] || 'Property';
}

/** Units whose lease (PropertyForm) already declares a service charge amount. */
function deriveLeaseServiceCharges(properties: any[]): LeaseSc[] {
  const out: LeaseSc[] = [];
  for (const p of properties || []) {
    const embedded: any[] = p?.units || [];
    if (embedded.length > 0) {
      for (const u of embedded) {
        const rd = u?.rentalDetails || {};
        // Unified resolution (Item 2) — the records this monitor creates are
        // what the tenant portal and billing view display; the SAME chain as
        // PropertyDetailView keeps every surface in agreement.
        const amount = resolveServiceChargeAmount({ unit: u, rental: rd });
        if (amount > 0) {
          const unitName = u?.unitName || u?.name || '';
          out.push({
            unitKey: `${p.id}_${u?.id || unitName}`,
            bareId: String(u?.id || ''),
            label: unitName ? `${unitName} · ${shortAddr(p.address)}` : shortAddr(p.address),
            amount,
            frequency: rd.serviceChargeFrequency,
          });
        }
      }
    } else {
      const rd = p?.rentalDetails || {};
      // Unified resolution (Item 2) — see the embedded branch above.
      const amount = resolveServiceChargeAmount({ unit: p, rental: rd });
      if (amount > 0) {
        out.push({
          unitKey: String(p.id),
          bareId: String(p.id),
          label: rd.unitName ? `${rd.unitName} · ${shortAddr(p.address)}` : shortAddr(p.address),
          amount,
          frequency: rd.serviceChargeFrequency,
        });
      }
    }
  }
  return out;
}

function formatDate(ts: number) {
  return new Date(ts).toLocaleDateString('en-NG', { day: '2-digit', month: 'short', year: 'numeric' });
}

// ── Add Charge Modal ──────────────────────────────────────────────────────
export interface AddChargePrefill {
  unitId?: string;
  category?: ServiceChargeCategory;
  amount?: number;
  cycle?: 'Monthly' | 'Quarterly' | 'Annually';
  notes?: string;
}

const AddChargeModal: React.FC<{ firmId: string; onClose: () => void; prefill?: AddChargePrefill }> = ({ firmId, onClose, prefill }) => {
  const upsert = useMutation(api.sentry.upsertServiceCharge);
  // 2026-12-17 (owner brief §5.1): Add Charge covers BOTH charge kinds —
  // recurring service charges (enforced here) and one-time / ledger
  // charges (rent bookings, caution deposits, management fees) booked
  // straight onto the unit ledger.
  const addLedgerEntry = useMutation(api.sentry.addLedgerEntry);
  const createChargeType = useMutation(api.chargeTypes.createChargeType);
  const { currentUser, bearerToken } = useAuth();
  const { coreState } = useCoreState();
  const [chargeKind, setChargeKind] = useState<'service' | 'ledger'>('service');
  const [ledgerForm, setLedgerForm] = useState({
    unitId: prefill?.unitId || '',
    type: 'rent',
    amount: prefill?.amount != null ? String(prefill.amount) : '',
    status: 'cleared' as 'cleared' | 'pending',
    description: '',
  });
  const [ledgerSaving, setLedgerSaving] = useState(false);
  const [ledgerError, setLedgerError] = useState('');
  const [form, setForm] = useState({
    unitId: prefill?.unitId || '',
    category: prefill?.category || 'Diesel' as ServiceChargeCategory,
    amount: prefill?.amount != null ? String(prefill.amount) : '',
    cycle: prefill?.cycle || 'Annually' as 'Monthly' | 'Quarterly' | 'Annually',
    notes: prefill?.notes || '',
    nextDueDays: '0',
  });
  const [loading, setLoading] = useState(false);
  const [showNewType, setShowNewType] = useState(false);
  const [newTypeLabel, setNewTypeLabel] = useState('');
  const [newTypeError, setNewTypeError] = useState('');

  // Task 51 — registry-driven categories: the 5 system categories plus any
  // custom service-charge types the firm has added (Settings → Charge Types).
  const chargeTypeRegistry = useQuery(api.chargeTypes.getChargeTypes, { firmId, kind: 'service', userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined }) as ChargeTypeOption[] | undefined;
  const categoryOptions = chargeTypeOptions('service', chargeTypeRegistry);
  const ledgerTypeRegistry = useQuery(api.chargeTypes.getChargeTypes, { firmId, kind: 'ledger', userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined }) as ChargeTypeOption[] | undefined;
  const ledgerTypeOptions = chargeTypeOptions('ledger', ledgerTypeRegistry);

  const handleCreateType = async () => {
    const label = newTypeLabel.trim();
    if (label.length < 2) { setNewTypeError('Enter a name (2+ characters).'); return; }
    try {
      setNewTypeError('');
      await createChargeType({ firmId, label, kind: 'service', userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined });
      const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      setForm(f => ({ ...f, category: key }));
      setNewTypeLabel('');
      setShowNewType(false);
    } catch (e: any) {
      setNewTypeError(e?.message || 'Could not create the charge type.');
    }
  };

  const units = useUnitDropdownOptions(coreState.properties || []);
  const { unitById } = usePropertyGroups(coreState.properties || []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.unitId || !form.amount) return;
    setLoading(true);
    const nextDueDate = Date.now() + parseInt(form.nextDueDays) * 86400000;
    try {
      await upsert({ firmId, unitId: form.unitId, category: form.category, amount: parseMoneyValue(form.amount) ?? 0, cycle: form.cycle, nextDueDate, notes: form.notes, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
      onClose();
    } finally { setLoading(false); }
  };

  // 2026-12-17: one-time / ledger charge path — books a rent, deposit,
  // management-fee or custom ledger row for the unit (idempotent: a retried
  // submit with the same key can never double-book).
  const handleLedgerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLedgerError('');
    if (!ledgerForm.unitId || !ledgerForm.amount) return;
    const amount = parseMoneyValue(ledgerForm.amount) ?? 0;
    if (!Number.isFinite(amount) || amount < 0) {
      setLedgerError('Enter a valid amount.');
      return;
    }
    setLedgerSaving(true);
    try {
      await addLedgerEntry({
        firmId,
        unitId: ledgerForm.unitId,
        amount,
        type: ledgerForm.type,
        status: ledgerForm.status,
        channel: 'Manual',
        description: ledgerForm.description || `${chargeTypeLabel(ledgerForm.type, ledgerTypeRegistry)} — added from Charges & Fees`,
        idempotencyKey: uuidv4(),
        userEmail: currentUser?.email,
        sessionToken: (bearerToken ?? undefined),
      });
      onClose();
    } catch (err: any) {
      setLedgerError(err?.message || 'The ledger charge could not be saved.');
    } finally { setLedgerSaving(false); }
  };

  return (
    <div className={`fixed inset-0 ${Z_CLASS.modal} flex items-start sm:items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto`}>
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-2xl w-full max-w-lg shadow-2xl my-4 sm:my-0">
        <div className="flex items-center justify-between p-5 border-b border-slate-200 dark:border-zinc-800">
          <h3 className="font-bold text-slate-900 dark:text-white text-lg">Add Charge</h3>
          <button onClick={onClose} className="text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white text-xl">×</button>
        </div>
        {/* Charge-kind segmented control (2026-12-17 owner brief §5.1):
            recurring service charge vs one-time ledger charge. ui/ primitives
            only — no raw interactive elements (ADR-0004 ratchet). */}
        <div className="px-5 pt-5">
          <div className="flex bg-slate-100 dark:bg-zinc-800 rounded-lg p-1 border border-slate-200 dark:border-zinc-700" role="tablist" aria-label="Charge kind">
            <UiButton
              type="button"
              variant={chargeKind === 'service' ? 'secondary' : 'ghost'}
              size="sm"
              className={`flex-1 ${chargeKind === 'service' ? 'shadow-sm' : 'text-slate-500 dark:text-zinc-400'}`}
              onClick={() => setChargeKind('service')}
              aria-pressed={chargeKind === 'service'}
            >
              Recurring (service charge)
            </UiButton>
            <UiButton
              type="button"
              variant={chargeKind === 'ledger' ? 'secondary' : 'ghost'}
              size="sm"
              className={`flex-1 ${chargeKind === 'ledger' ? 'shadow-sm' : 'text-slate-500 dark:text-zinc-400'}`}
              onClick={() => setChargeKind('ledger')}
              aria-pressed={chargeKind === 'ledger'}
            >
              One-time (ledger charge)
            </UiButton>
          </div>
          <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-1.5">
            {chargeKind === 'service'
              ? 'Tracked here every cycle — reminders, defaulter alerts and portal dues follow it.'
              : 'Booked once onto the unit ledger — rent, caution deposit, management fee or another charge type.'}
          </p>
        </div>
        {chargeKind === 'service' ? (
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className="block text-xs text-slate-500 mb-1 uppercase tracking-wider">Unit</label>
            <select value={form.unitId} onChange={e => setForm(f => ({ ...f, unitId: e.target.value }))} required className="w-full bg-slate-50 dark:bg-zinc-800/60 border border-slate-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-zinc-100 focus:ring-2 focus:ring-emerald-500">
              <option value="">Select unit...</option>
              {units.map(u => <option key={u.id} value={u.id}>{u.label}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-500 mb-1 uppercase tracking-wider">Category</label>
              <div className="flex gap-2">
                <select value={form.category} onChange={e => {
                  const val = e.target.value;
                  if (val === '__new__') { setShowNewType(true); return; }
                  setForm(f => ({ ...f, category: val as ServiceChargeCategory }));
                }} className="flex-1 bg-slate-50 dark:bg-zinc-800/60 border border-slate-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-zinc-100 focus:ring-2 focus:ring-emerald-500">
                  {categoryOptions.map(c => <option key={c.key} value={c.key}>{c.label}{c.isSystem ? '' : ' ★'}</option>)}
                  <option value="__new__">＋ New charge type…</option>
                </select>
              </div>
              {showNewType && (
                <div className="mt-2 flex gap-2">
                  <input
                    autoFocus
                    value={newTypeLabel}
                    onChange={e => setNewTypeLabel(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleCreateType(); } }}
                    placeholder="e.g. Waste Management"
                    className="flex-1 bg-slate-50 dark:bg-zinc-800/60 border border-slate-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-zinc-100 focus:ring-2 focus:ring-emerald-500"
                  />
                  <button type="button" onClick={handleCreateType} className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg">Add</button>
                  <button type="button" onClick={() => { setShowNewType(false); setNewTypeError(''); }} className="px-3 py-2 bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-400 text-xs font-bold rounded-lg">Cancel</button>
                </div>
              )}
              {newTypeError && <p className="text-2xs text-rose-400 mt-1">{newTypeError}</p>}
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1 uppercase tracking-wider">Cycle</label>
              <select value={form.cycle} onChange={e => setForm(f => ({ ...f, cycle: e.target.value as any }))} className="w-full bg-slate-50 dark:bg-zinc-800/60 border border-slate-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-zinc-100 focus:ring-2 focus:ring-emerald-500">
                <option>Monthly</option><option>Quarterly</option><option>Annually</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1 uppercase tracking-wider">Amount (₦)</label>
              <MoneyInput value={form.amount} onChange={(v, text) => setForm(f => ({ ...f, amount: text }))} min={0} currency="" styleVariant="bare" inputClassName="w-full bg-slate-50 dark:bg-zinc-800/60 border border-slate-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-zinc-100 focus:ring-2 focus:ring-emerald-500" placeholder="0" required />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1 uppercase tracking-wider">Next Due (days)</label>
              <input type="number" value={form.nextDueDays} onChange={e => setForm(f => ({ ...f, nextDueDays: e.target.value }))} min="0" className="w-full bg-slate-50 dark:bg-zinc-800/60 border border-slate-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-zinc-100 focus:ring-2 focus:ring-emerald-500" placeholder="0 = today" />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1 uppercase tracking-wider">Notes</label>
            <input value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} className="w-full bg-slate-50 dark:bg-zinc-800/60 border border-slate-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-zinc-100 focus:ring-2 focus:ring-emerald-500" placeholder="Optional note..." />
          </div>
          <div className="flex gap-3 pt-2">
            <button type="button" onClick={onClose} className="flex-1 py-2.5 bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-lg text-sm font-semibold hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors">Cancel</button>
            <button type="submit" disabled={loading} className="flex-1 py-2.5 bg-emerald-600 text-white rounded-lg text-sm font-bold hover:bg-emerald-500 transition-colors disabled:opacity-50">
              {loading ? 'Saving...' : 'Add Charge'}
            </button>
          </div>
        </form>
        ) : (
        <form onSubmit={handleLedgerSubmit} className="p-5 space-y-4">
          <UiSelect
            label="Unit"
            value={ledgerForm.unitId}
            onChange={e => setLedgerForm(f => ({ ...f, unitId: e.target.value }))}
            required
            placeholder="Select unit..."
            options={units.map(u => ({ value: u.id, label: u.label }))}
          />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <UiSelect
                label="Charge type"
                value={ledgerForm.type}
                onChange={e => setLedgerForm(f => ({ ...f, type: e.target.value }))}
                options={ledgerTypeOptions.map(t => ({ value: t.key, label: `${t.label}${t.isSystem ? '' : ' ★'}${t.refundable ? ' (refundable)' : ''}` }))}
              />
              <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-1">Rent, deposits and fees keep their own settlement treatment.</p>
            </div>
            <UiSelect
              label="Status"
              value={ledgerForm.status}
              onChange={e => setLedgerForm(f => ({ ...f, status: e.target.value as 'cleared' | 'pending' }))}
              options={[
                { value: 'cleared', label: 'Cleared — money received' },
                { value: 'pending', label: 'Pending — booked, not yet received' },
              ]}
            />
          </div>
          <MoneyInput
            label="Amount (₦)"
            value={ledgerForm.amount}
            onChange={(v, text) => setLedgerForm(f => ({ ...f, amount: text }))}
            currency=""
            min={0}
            required
            placeholder="0"
          />
          <UiInput
            label="Description (optional)"
            value={ledgerForm.description}
            onChange={e => setLedgerForm(f => ({ ...f, description: e.target.value }))}
            placeholder="e.g. Initial caution deposit"
          />
          {ledgerError && <p className="text-xs text-rose-500 dark:text-rose-400">{ledgerError}</p>}
          <div className="flex gap-3 pt-2">
            <UiButton type="button" variant="secondary" className="flex-1" onClick={onClose}>Cancel</UiButton>
            <UiButton type="submit" variant="primary" className="flex-1" disabled={ledgerSaving}>
              {ledgerSaving ? 'Saving...' : 'Book Charge'}
            </UiButton>
          </div>
        </form>
        )}
      </div>
    </div>
  );
};

// ── Penalty Confirm Modal ─────────────────────────────────────────────────
const PenaltyModal: React.FC<{ charge: ServiceCharge; firmId: string; onClose: () => void; onToast: (msg: string) => void }> = ({ charge, firmId, onClose, onToast }) => {
  const { currentUser, bearerToken } = useAuth();
  const applyPenalty = useMutation(api.sentry.applyLatePenalty);
  const logAuto = useMutation(api.sentry.logAutomation);
  const penalty = charge.amount * PENALTY_RATE;
  const [loading, setLoading] = useState(false);

  const handleApply = async () => {
    setLoading(true);
    try {
      await applyPenalty({ firmId, serviceChargeId: charge._id as any, penaltyAmount: penalty, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
      await logAuto({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), unitId: charge.unitId, tenantId: charge.tenantId, messageType: 'penalty_notice', channel: 'whatsapp', recipient: charge.tenantId || 'unknown', messagePreview: `Late payment penalty of ${formatNairaWhole(penalty)} applied for ${charge.category} charge.`, status: 'simulated', triggeredBy: 'agent' });
      onToast(`${formatNairaWhole(penalty)} penalty applied & logged`);
      onClose();
    } finally { setLoading(false); }
  };

  return (
    <div className={`fixed inset-0 ${Z_CLASS.modal} flex items-start sm:items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto`}>
      <div className="bg-white dark:bg-zinc-900 border border-rose-200 dark:border-rose-900/50 rounded-2xl w-full max-w-sm shadow-2xl my-4 sm:my-0">
        <div className="p-6 text-center">
          <div className="w-12 h-12 bg-rose-100 dark:bg-rose-900/30 rounded-full flex items-center justify-center mx-auto mb-4">
            <ZapIcon className="w-6 h-6 text-rose-500 dark:text-rose-400" />
          </div>
          <h3 className="text-slate-900 dark:text-slate-900 dark:text-white font-bold text-lg mb-2">Apply Late Penalty</h3>
          <p className="text-slate-500 dark:text-zinc-400 text-sm mb-1">A <span className="text-rose-400 font-bold">5% penalty</span> will be added to the ledger.</p>
          <p className="text-2xl font-black text-rose-400 my-4">₦{penalty.toLocaleString('en-NG')}</p>
          <p className="text-slate-600 dark:text-zinc-400 text-xs mb-6">Category: {charge.category} · Overdue: {charge.daysOverdue ?? 0} days</p>
          <div className="flex gap-3">
            <button onClick={onClose} className="flex-1 py-2.5 bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-lg text-sm font-semibold hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors">Cancel</button>
            <button onClick={handleApply} disabled={loading} className="flex-1 py-2.5 bg-rose-600 text-white rounded-lg text-sm font-bold hover:bg-rose-500 transition-colors disabled:opacity-50">
              {loading ? 'Applying...' : 'Apply Penalty'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ── Charge Row ────────────────────────────────────────────────────────────
const ChargeRow: React.FC<{
  charge: ServiceCharge;
  unitLabel: string;
  firmId: string;
  hasTenant: boolean;
  onPenalty: () => void;
  onRestrict: () => void;
  onSendWhatsApp: () => void;
  onMarkPaid: () => void;
  onPartialPayment: () => void;
}> = ({ charge, unitLabel, hasTenant, onPenalty, onRestrict, onSendWhatsApp, onMarkPaid, onPartialPayment }) => {
  const isCritical = (charge.daysOverdue ?? 0) > 14;
  const isPartial = charge.serviceChargeStatus === 'PARTIALLY_PAID';
  const isPaidFully = charge.serviceChargeStatus === 'PAID_FULLY';
  return (
    <div className={`relative flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3.5 border rounded-lg transition-all ${
      isPaidFully ? 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/40' :
      isCritical ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 shadow-rose-900/10 shadow-md' :
      isPartial ? 'bg-amber-50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800/40' :
      charge.isDefaulter ? 'bg-amber-50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800/40' :
      'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-800'
    }`}>
      {isCritical && <div className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-8 bg-rose-500 rounded-r-full" />}
      
      <div className="flex items-center gap-3 flex-1 min-w-0">
        {/* Category icon */}
        <span className="text-xl flex-shrink-0 w-8 text-center">{charge.isMinimumVend ? '⚡' : catIcon(charge.category)}</span>
        {/* Unit info */}
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{unitLabel}</p>
          <div className="flex flex-wrap items-center gap-2 mt-0.5">
            <span className={`text-3xs font-bold uppercase px-1.5 py-0.5 rounded-full ${
              isPaidFully ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300' :
              isPartial ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300' :
              isCritical ? 'bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300' : charge.isDefaulter ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300' : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400'
            }`}>{charge.isMinimumVend ? 'Min Vend' : charge.category}</span>
            {/* No-tenant chip (round 7): round-6 backfill leaves rows unlinked
                when the unit itself carries no tenant info — those rows are
                invisible to tenant-portal dues, auto-deduct skips them, and
                WhatsApp reminders can never fire. Surface it instead of failing
                silently. */}
            {!hasTenant && (
              <span
                className="text-3xs font-bold uppercase px-1.5 py-0.5 rounded-full bg-amber-900/60 text-amber-300 cursor-help"
                title="No tenant on this unit. Tenant-portal dues and wallet auto-deduct skip this charge, and WhatsApp reminders can't be sent. Add the tenant on the property's Units tab first."
              >No tenant</span>
            )}
            {/* Status badge */}
            {isPaidFully && <span className="text-3xs font-bold text-emerald-400">Paid</span>}
            {isPartial && <span className="text-3xs font-bold text-amber-400">Partial ({formatNairaWhole((charge.outstandingBalance ?? 0))} owed)</span>}
            {/* ROUND B (M5): overpayment credit carried to the next cycle —
                surfaced so staff can answer "where is the tenant's extra money?" */}
            {(charge.creditCarriedForward ?? 0) > 0 && (
              <span className="text-2xs font-bold text-sky-400" title="Excess payment carried forward — it reduces (or covers) this charge's next cycle automatically">
                {formatNairaWhole((charge.creditCarriedForward ?? 0))} credit → next cycle
              </span>
            )}
            <span className="text-2xs text-slate-500">{charge.cycle}</span>
            {charge.isDefaulter && !isPaidFully && <span className="text-2xs text-rose-400 font-bold">{charge.daysOverdue ?? 0}d overdue</span>}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between sm:justify-end gap-4 border-t border-slate-200 dark:border-zinc-800 sm:border-0 pt-3 sm:pt-0">
        {/* Amount + outstanding */}
        <div className="text-left sm:text-right flex-shrink-0 sm:w-28">
          <p className="text-xs font-black text-slate-900 dark:text-white">₦{charge.amount.toLocaleString('en-NG')}</p>
          {isPartial && <p className="text-2xs text-amber-400 font-bold">Bal: {formatNairaWhole((charge.outstandingBalance ?? 0))}</p>}
          <p className={`text-2xs ${charge.isDefaulter ? 'text-rose-400' : 'text-slate-500'}`}>Due: {formatDate(charge.nextDueDate)}</p>
        </div>
        {/* Actions */}
        <div className="flex items-center gap-1 flex-shrink-0">
          <button onClick={onSendWhatsApp} aria-label="Send WhatsApp" title="Send WhatsApp" className="p-2.5 sm:p-2 text-slate-500 dark:text-zinc-400 hover:text-green-600 dark:hover:text-green-400 hover:bg-slate-200 dark:hover:bg-zinc-800 rounded-lg transition-colors">
            <MessageIcon className="w-5 h-5" />
          </button>
          {charge.isDefaulter && !charge.penaltyApplied && (
            <button onClick={onPenalty} aria-label="Apply Late Penalty" title="Apply Late Penalty" className="p-2.5 sm:p-2 text-slate-500 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-200 dark:hover:bg-zinc-800 rounded-lg transition-colors">
              <ZapIcon className="w-5 h-5" />
            </button>
          )}
          {isCritical && (
            <button onClick={onRestrict} aria-label="Restrict Access" title="Restrict Access" className="p-2.5 sm:p-2 text-slate-500 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-200 dark:hover:bg-zinc-800 rounded-lg transition-colors">
              <BanIcon className="w-5 h-5" />
            </button>
          )}
          {!isPaidFully && (
            <button onClick={onPartialPayment} aria-label="Record Partial Payment" title="Record Partial Payment" className="p-2.5 sm:p-2 text-slate-500 dark:text-zinc-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-slate-200 dark:hover:bg-zinc-800 rounded-lg transition-colors">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" /></svg>
            </button>
          )}
          <button onClick={onMarkPaid} aria-label="Mark as Fully Paid" title="Mark as Fully Paid" className="p-2.5 sm:p-2 text-slate-500 dark:text-zinc-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-slate-200 dark:hover:bg-zinc-800 rounded-lg transition-colors">
            <CheckIcon className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
};

// ── Main Component ────────────────────────────────────────────────────────
const ServiceChargeMonitor: React.FC<{
  // MESSAGES OVERHAUL: when the host provides this, the per-charge WhatsApp
  // button opens the ONE unified composer (prefilled with this charge's
  // resident + the Service Charge Alert template) instead of blind-firing
  // a hard-coded free-form message. BillingView wires this to ComposeModal.
  onComposeCharge?: (prefill: ComposeModalPrefill) => void;
}> = ({ onComposeCharge }) => {
  const { currentUser, bearerToken } = useAuth();
  const { coreState } = useCoreState();
  // 2026-12-17: the ledger-charges preview links into Payments & Receipts.
  const { navigateTo } = useUI();
  const firmId = coreState.firmDetails?.id || currentUser?.firmId || '';

  const allCharges = coreState.serviceCharges || [];
  const markPaidMutation = useMutation(api.sentry.markChargeAsPaid);
  const logAuto = useMutation(api.sentry.logAutomation);
  const upsertCharge = useMutation(api.sentry.upsertServiceCharge);
  const { queueMutation, isOnline } = useOfflineQueue();

  const [showAddModal, setShowAddModal] = useState(false);
  const [addPrefill, setAddPrefill] = useState<AddChargePrefill | undefined>(undefined);
  const [penaltyCharge, setPenaltyCharge] = useState<ServiceCharge | null>(null);
  const [partialPaymentCharge, setPartialPaymentCharge] = useState<ServiceCharge | null>(null);
  const [partialAmount, setPartialAmount] = useState('');
  const [toast, setToast] = useState('');
  const [filter, setFilter] = useState<'all' | 'defaulters' | 'critical' | 'partial'>('all');
  // 2026-12-17 (owner brief §5.1): charge-CATEGORY filter — the monitor spans
  // every property charge category (service charges + the firm's custom
  // types), not just the four payment-status views.
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [bridging, setBridging] = useState(false);
  // Session-scoped dismissal of the lease-bridge banner (re-appears next
  // session while still actionable — it is a task, not decoration).
  const [bridgeDismissed, setBridgeDismissed] = useState(() => {
    try { return sessionStorage.getItem('pp_sc_bridge_dismissed') === '1'; } catch { return false; }
  });
  const dismissBridge = () => {
    setBridgeDismissed(true);
    try { sessionStorage.setItem('pp_sc_bridge_dismissed', '1'); } catch {}
  };

  const showToast = (msg: string) => { setToast(msg); setTimeout(() => setToast(''), 3000); };

  const { unitById } = usePropertyGroups(coreState.properties || []);

  // ── 2026-12-17 (owner brief §5.1): category chips + ledger-charge preview ──
  // The firm's service-charge type registry feeds the category filter; the
  // property LEDGER (rent, caution deposits, management fees, penalties and
  // other booked charges) renders below the recurring rows so the ONE
  // monitor answers "what does this portfolio bill, and where from?".
  const categoryRegistry = useQuery(api.chargeTypes.getChargeTypes, { firmId, kind: 'service', userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined }) as ChargeTypeOption[] | undefined;
  const ledgerRegistry = useQuery(api.chargeTypes.getChargeTypes, { firmId, kind: 'ledger', userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined }) as ChargeTypeOption[] | undefined;

  const categoryChipOptions = useMemo(() => {
    const counts = new Map<string, number>();
    (allCharges || []).forEach((c: any) => {
      const key = String(c.category || 'Other');
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    const keys = Array.from(counts.keys()).sort();
    return [
      { key: 'all', label: 'All categories', count: (allCharges || []).length },
      ...keys.map((k) => ({ key: k, label: chargeTypeLabel(k, categoryRegistry), count: counts.get(k) || 0 })),
    ];
  }, [allCharges, categoryRegistry]);

  // Active ledger charges only (voided/test rows are annotations, not
  // money — same predicate as every other financial surface).
  const ledgerCharges = useMemo(() => {
    const entries = ((coreState as any).ledgerEntries || [] as any[])
      .filter((e: any) => isActiveFinancialRecord(e.recordStatus)) as any[];
    return entries.sort((a: any, b: any) => (b.timestamp || 0) - (a.timestamp || 0));
  }, [(coreState as any).ledgerEntries]);

  const ledgerSummary = useMemo(() => {
    const byType = new Map<string, { count: number; amount: number; outstanding: number }>();
    let pendingTotal = 0;
    ledgerCharges.forEach((e: any) => {
      const key = String(e.type || 'other');
      const cur = byType.get(key) || { count: 0, amount: 0, outstanding: 0 };
      cur.count += 1;
      cur.amount += Number(e.amount || 0);
      if (e.status === 'pending') {
        cur.outstanding += Number(e.amount || 0);
        pendingTotal += Number(e.amount || 0);
      }
      byType.set(key, cur);
    });
    return { byType, pendingTotal, total: ledgerCharges.length };
  }, [ledgerCharges]);

  const getUnitLabel = (unitId: string): string => {
    // 1. Try the smart label from usePropertyGroups (includes unit name + property address)
    const unitOpt = unitById.get(unitId);
    if (unitOpt) {
      return unitOpt.unitName
        ? `${unitOpt.unitName} · ${unitOpt.shortAddress}`
        : unitOpt.shortAddress;
    }
    // 2. Fallback: try matching by property id directly
    const p = (coreState.properties || []).find(p => p.id === unitId);
    if (p?.address) return p.address;
    // 3. Try matching embedded units by scanning property.units arrays
    for (const prop of (coreState.properties || [])) {
      const embedded: any[] = (prop as any).units || [];
      const match = embedded.find((u: any) => u.id === unitId);
      if (match) {
        const uName = match.unitName || match.name || '';
        const shortAddr = (prop.address || '').split(',')[0] || 'Property';
        return uName ? `${uName} · ${shortAddr}` : shortAddr;
      }
    }
    // 4. Last resort
    return unitId;
  };

  // ── Tenant linkage (round 7) ─────────────────────────────────────────
  // A charge is "tenant-linked" when it has a tenantId OR the unit/property
  // it keys on carries tenant contact info (any of the four unitId shapes).
  // Unlinked rows silently miss tenant-portal dues, wallet auto-deduct and
  // WhatsApp reminders — the state round-6's backfill reported for rows
  // whose units have no tenant info at all.
  const unitHasTenantInfo = (unitId: string): boolean => {
    const opt = unitById.get(unitId);
    if (opt && (opt.tenantName || opt.tenantEmail || opt.tenantPhone)) return true;
    // Bare embedded unit ids are not keyed in unitById — scan directly.
    for (const prop of (coreState.properties || [])) {
      for (const u of ((prop as any).units || [])) {
        if (String(u.id ?? '') === String(unitId)) {
          return !!(u.tenantName || u.tenantEmail || u.tenantPhone ||
            (prop as any).rentalDetails?.tenantName || (prop as any).rentalDetails?.tenantEmail);
        }
      }
    }
    return false;
  };
  const chargeHasTenant = (charge: ServiceCharge): boolean =>
    !!charge.tenantId || unitHasTenantInfo(charge.unitId);

  const charges = useMemo(() => {
    let rows = allCharges as any[];
    if (filter === 'defaulters') rows = rows.filter(c => c.isDefaulter);
    else if (filter === 'critical') rows = rows.filter(c => (c.daysOverdue ?? 0) > 14);
    else if (filter === 'partial') rows = rows.filter(c => c.serviceChargeStatus === 'PARTIALLY_PAID');
    // 2026-12-17: category filter stacks on top of the payment-status view.
    if (categoryFilter !== 'all') rows = rows.filter(c => String(c.category || 'Other') === categoryFilter);
    return rows;
  }, [allCharges, filter, categoryFilter]);

  // ── R28 — PROJECTIONS (claims-audit A-2): "the defaulter dashboard is
  // present-tense; add 30/60/90-day projections (data already in the
  // charges)". For each active charge, count how many cycle occurrences
  // fall inside each window from its nextDueDate (Monthly ≈ every 30d,
  // Quarterly ≈ every 91d, Annually ≈ 365d) and sum occurrences × amount.
  // Billed-forward, not a promise: overdue balances are shown separately
  // as "outstanding now" so the two never blur.
  const projections = useMemo(() => {
    const DAY = 86400000;
    const cycleDays: Record<string, number> = { Monthly: 30, Quarterly: 91, Annually: 365 };
    const windows = [30, 60, 90];
    const totals = windows.map(() => 0);
    const now = Date.now();
    for (const c of allCharges as any[]) {
      const amount = Number(c.amount) || 0;
      if (amount <= 0) continue;
      const step = cycleDays[String(c.cycle || 'Annually')] || 365;
      let due = Number(c.nextDueDate);
      if (!due || isNaN(due)) due = now;
      // Occurrences strictly inside each window, counting forward from the
      // next due date (a due date in the past bills on the next cycle).
      while (due < now) due += step * DAY;
      for (let w = 0; w < windows.length; w++) {
        let d = due;
        let count = 0;
        while (d <= now + windows[w] * DAY && count < 40) { count++; d += step * DAY; }
        totals[w] += count * amount;
      }
    }
    const outstandingNow = (allCharges as any[]).reduce(
      (sum, c) => sum + (Number(c.outstandingBalance) || 0), 0
    );
    return { windows, totals, outstandingNow };
  }, [allCharges]);

  // ── Lease bridge (round 5): units with a lease-declared service charge
  // that have no enforcement row here. Hidden in demo mode (mutations are
  // firm-authenticated and would fail for the demo user) and behind the
  // session dismissal. A unit counts as tracked if ANY non-min-vend charge
  // row keys on its composite or bare id.
  const isDemo = currentUser?.email === 'demo@demo.invalid';
  const untrackedLease = useMemo(() => {
    if (isDemo) return [];
    const tracked = new Set(allCharges.filter(c => !c.isMinimumVend).map(c => c.unitId));
    return deriveLeaseServiceCharges(coreState.properties || []).filter(
      l => !tracked.has(l.unitKey) && !tracked.has(l.bareId)
    );
  }, [isDemo, allCharges, coreState.properties]);

  const bridgeOne = (l: LeaseSc): AddChargePrefill => ({
    unitId: l.unitKey,
    category: 'Other',
    amount: l.amount,
    cycle: LEASE_CYCLE[l.frequency ?? ''] ?? 'Annually',
    notes: `Lease service charge — bridged from unit ledger${l.frequency ? ` (lease frequency: ${l.frequency})` : ''}`,
  });

  const handleTrackAll = async () => {
    if (untrackedLease.length === 0 || bridging) return;
    setBridging(true);
    let ok = 0, failed = 0;
    for (const l of untrackedLease) {
      try {
        await upsertCharge({
          firmId,
          unitId: l.unitKey,
          category: 'Other',
          amount: l.amount,
          cycle: LEASE_CYCLE[l.frequency ?? ''] ?? 'Annually',
          nextDueDate: Date.now(),
          notes: `Lease service charge — bridged from unit ledger${l.frequency ? ` (lease frequency: ${l.frequency})` : ''}`,
          userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
        });
        ok++;
      } catch { failed++; }
    }
    setBridging(false);
    showToast(
      failed > 0
        ? `Bridged ${ok} of ${untrackedLease.length} units — ${failed} failed. Retry the remaining ones.`
        : `Bridged ${ok} unit${ok === 1 ? '' : 's'} — reminders, defaulter alerts & tenant dues now active`
    );
  };

  const defaulters = allCharges.filter(c => c.isDefaulter);
  const critical = allCharges.filter(c => (c.daysOverdue ?? 0) > 14);
  const partialPayers = allCharges.filter(c => c.serviceChargeStatus === 'PARTIALLY_PAID');
  const revenueAtRisk = defaulters.reduce((s, c) => s + c.amount + (c.penaltyApplied ? c.amount * PENALTY_RATE : 0), 0);

  const handleMarkPaid = async (charge: ServiceCharge) => {
    // IDEMPOTENCY (Phase 3): uuid per payment action — server-side dedup
    // prevents double-crediting on retry or offline replay.
    const idempotencyKey = uuidv4();
    // OFFLINE PATH — service charge collection in the field. Queue the
    // mark-paid mutation and inform the user. If we didn't queue, the
    // charge would show as unpaid forever and the tenant would be
    // penalized again next month despite having paid.
    if (!isOnline) {
      queueMutation({
        mutationName: 'markChargeAsPaid',
        args: {
          serviceChargeId: charge._id as any,
          paidAmount: charge.amount,
          firmId,
          channel: 'Bank Transfer',
          userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
          idempotencyKey,
        },
        label: `${charge.category} charge marked paid — ${getUnitLabel(charge.unitId)}`,
      });
      showToast(`${charge.category} charge saved offline. Will sync when you reconnect.`);
      return;
    }
    // ROUND B (H13): a money mutation that throws must SURFACE — the old
    // bare await left the failure silent (charge stays unpaid, nobody knows
    // the recording failed).
    try {
      await markPaidMutation({ serviceChargeId: charge._id as any, paidAmount: charge.amount, firmId, channel: 'Bank Transfer', userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), idempotencyKey });
      showToast(`${charge.category} charge marked as fully paid`);
    } catch (e: any) {
      showToast(`Failed to record the payment — ${e?.message || 'please try again'}. The charge is still unpaid.`);
    }
  };

  const handlePartialPayment = async () => {
    if (!partialPaymentCharge || !partialAmount) return;
    const amount = parseMoneyValue(partialAmount) ?? 0;
    if (isNaN(amount) || amount <= 0) return;

    // OFFLINE PATH — partial payment recording. Same field-use scenario
    // as full mark-paid. Queue the mutation and inform the user.
    if (!isOnline) {
      queueMutation({
        mutationName: 'markChargeAsPaid',
        args: {
          serviceChargeId: partialPaymentCharge._id as any,
          paidAmount: amount,
          firmId,
          channel: 'Bank Transfer',
          isPartialPayment: true,
          userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
          idempotencyKey: uuidv4(),
        },
        label: `Partial payment ${formatNairaWhole(amount)} — ${getUnitLabel(partialPaymentCharge.unitId)}`,
      });
      showToast(`Partial payment of ${formatNairaWhole(amount)} saved offline. Will sync when you reconnect.`);
      setPartialPaymentCharge(null);
      setPartialAmount('');
      return;
    }

    // ROUND B (H13): same error-surfacing contract as full mark-paid.
    try {
      await markPaidMutation({ serviceChargeId: partialPaymentCharge._id as any, paidAmount: amount, firmId, channel: 'Bank Transfer', isPartialPayment: true, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), idempotencyKey: uuidv4() });
      showToast(`Partial payment of ${formatNairaWhole(amount)} recorded`);
    } catch (e: any) {
      showToast(`Failed to record the partial payment — ${e?.message || 'please try again'}. Nothing was saved.`);
      return;
    }
    setPartialPaymentCharge(null);
    setPartialAmount('');
  };

  // ─── REAL WHATSAPP SENDS ─────────────────────────────────────────────
  // FIX: both handlers below were simulated no-ops — they only wrote an
  // automation_logs row with status 'simulated' and logged `recipient` as the
  // tenant's INTERNAL ID (unusable for audit or per-tenant print filtering),
  // while toasting "sent via WhatsApp (simulated)". Now they resolve the
  // tenant's actual phone number from contacts and call
  // communications.sendWhatsApp for real; the log entry records the phone and
  // the true delivery status.
  const sendWhatsAppAction = useAction(api.communications.sendWhatsApp);
  const matterStateCtx = useMatterState();
  const resolveTenantPhone = (tenantId?: string): string | null => {
    if (!tenantId) return null;
    const contact = ((matterStateCtx as any)?.matterState?.contacts || []).find((c: any) => c.id === tenantId);
    const phone = (contact as any)?.phone;
    return phone && phone.trim() ? phone.trim() : null;
  };
  // EMAIL-FIRST (WhatsApp paused): the alert compose prefill opens on the
  // resident's inbox when an email exists — WhatsApp only as fallback.
  const resolveTenantEmail = (tenantId?: string): string | null => {
    if (!tenantId) return null;
    const contact = ((matterStateCtx as any)?.matterState?.contacts || []).find((c: any) => c.id === tenantId);
    const email = (contact as any)?.email;
    return email && email.trim() ? email.trim() : null;
  };

  const handleRestrict = async (charge: ServiceCharge) => {
    const phone = resolveTenantPhone(charge.tenantId);
    const preview = `Access restriction notice for ${getUnitLabel(charge.unitId)} — ${charge.category} overdue ${charge.daysOverdue} days.`;
    if (!phone) {
      const noTenant = !chargeHasTenant(charge);
      await logAuto({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), unitId: charge.unitId, tenantId: charge.tenantId, messageType: 'access_restriction', channel: 'whatsapp', recipient: charge.tenantId || 'tenant', messagePreview: `${preview} (NOT SENT — ${noTenant ? 'no tenant linked to this unit' : 'no phone number on tenant record'})`, status: 'failed', triggeredBy: currentUser?.id });
      showToast(noTenant
        ? 'No tenant linked to this unit — add the tenant on the property\u2019s Units tab first.'
        : 'Cannot send — no phone number on this tenant\u2019s record. Add one from Contacts.');
      return;
    }
    try {
      const result = await sendWhatsAppAction({
        to: phone,
        messageText: preview,
        firmId,
        sessionToken: (bearerToken ?? undefined),
      });
      await logAuto({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), unitId: charge.unitId, tenantId: charge.tenantId, messageType: 'access_restriction', channel: 'whatsapp', recipient: phone, messagePreview: preview, status: result?.simulated ? 'simulated' : (result?.success ? 'sent' : 'failed'), triggeredBy: currentUser?.id });
      showToast(result?.simulated ? 'Logged (WhatsApp not configured for this firm yet)' : result?.success ? 'Access restriction notice sent via WhatsApp' : `Send failed: ${result?.error || 'provider error'}`);
    } catch (e: any) {
      showToast(e?.message || 'WhatsApp send failed.');
    }
  };

  const handleWhatsApp = async (charge: ServiceCharge) => {
    // MESSAGES OVERHAUL: with a host-provided composer, open it pre-filled —
    // the resident is preselected, the Service Charge Alert template is
    // chosen, and the figures auto-fill from the resident's tracked records.
    // The user reviews and hits send (with honest delivery results), instead
    // of a hard-coded message leaving silently.
    if (onComposeCharge) {
      const tenantEmail = resolveTenantEmail(charge.tenantId);
      onComposeCharge({
        unitId: charge.unitId,
        unitName: getUnitLabel(charge.unitId),
        tenantPhone: resolveTenantPhone(charge.tenantId) ?? undefined,
        tenantEmail: tenantEmail ?? undefined,
        channel: tenantEmail ? 'email' : 'whatsapp',
        messageType: 'service_charge_alert',
      });
      return;
    }
    const isPartial = charge.serviceChargeStatus === 'PARTIALLY_PAID';
    const outstanding = charge.outstandingBalance ?? 0;
    const messageText = isPartial
      ? `Reminder: Your ${charge.category} charge has an outstanding balance of ${formatNairaWhole(outstanding)} (${formatNairaWhole((charge.amountPaidThisCycle ?? 0))} paid of ${formatNairaWhole(charge.amount)}). Kindly complete payment.`
      : `Reminder: Your ${charge.category} charge of ${formatNairaWhole(charge.amount)} is ${charge.isDefaulter ? `${charge.daysOverdue} days overdue` : 'due soon'}.`;
    const phone = resolveTenantPhone(charge.tenantId);
    if (!phone) {
      const noTenant = !chargeHasTenant(charge);
      await logAuto({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), unitId: charge.unitId, tenantId: charge.tenantId, messageType: 'service_charge_alert', channel: 'whatsapp', recipient: charge.tenantId || 'tenant', messagePreview: `${messageText} (NOT SENT — ${noTenant ? 'no tenant linked to this unit' : 'no phone number on tenant record'})`, status: 'failed', triggeredBy: currentUser?.id });
      showToast(noTenant
        ? 'No tenant linked to this unit — add the tenant on the property\u2019s Units tab first.'
        : 'Cannot send — no phone number on this tenant\u2019s record. Add one from Contacts.');
      return;
    }
    try {
      const result = await sendWhatsAppAction({
        to: phone,
        messageText,
        firmId,
        sessionToken: (bearerToken ?? undefined),
      });
      await logAuto({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), unitId: charge.unitId, tenantId: charge.tenantId, messageType: 'service_charge_alert', channel: 'whatsapp', recipient: phone, messagePreview: messageText, status: result?.simulated ? 'simulated' : (result?.success ? 'sent' : 'failed'), triggeredBy: currentUser?.id });
      showToast(result?.simulated ? 'Logged (WhatsApp not configured for this firm yet)' : result?.success ? 'WhatsApp reminder sent' : `Send failed: ${result?.error || 'provider error'}`);
    } catch (e: any) {
      showToast(e?.message || 'WhatsApp send failed.');
    }
  };

  return (
    <div className="min-h-full flex flex-col text-slate-900 dark:text-white sm:overflow-hidden">
      {/* Header */}
      <div className="flex-shrink-0 px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">Service Charge & Property Fees</h2>
            {critical.length > 0 && <span className="flex items-center gap-1 text-2xs font-bold bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-400 px-2 py-0.5 rounded-full border border-rose-200 dark:border-rose-800 animate-pulse"><AlertIcon className="w-3 h-3" />{critical.length} CRITICAL</span>}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">Service charges, base rent, caution deposits and other property fees — tracking & enforcement</p>
        </div>
        <button onClick={() => { setAddPrefill(undefined); setShowAddModal(true); }} className="flex items-center justify-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold rounded-lg transition-colors sm:w-auto w-full">
          <PlusIcon /> Add Charge
        </button>
      </div>

      {/* Revenue at Risk Widget */}
      <div className="flex-shrink-0 grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3 px-4 sm:px-6 py-4">
        <div className="bg-rose-950/40 border border-rose-800/50 rounded-lg p-4">
          <p className="text-xs text-rose-400 uppercase tracking-wider font-bold mb-1">Revenue at Risk</p>
          <p className="text-2xl sm:text-3xl font-black text-rose-300">₦{formatLargeNumber(revenueAtRisk)}</p>
          <p className="text-2xs text-rose-700 mt-1">{defaulters.length} defaulting units</p>
        </div>
        <div className="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-lg p-4">
          <p className="text-xs text-slate-500 uppercase tracking-wider font-bold mb-1">Critical Defaults</p>
          <p className="text-2xl sm:text-3xl font-black text-rose-400">{critical.length}</p>
          <p className="text-2xs text-slate-600 dark:text-zinc-400 mt-1">&gt;14 days overdue</p>
        </div>
        <div className="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-lg p-4">
          <p className="text-xs text-slate-500 uppercase tracking-wider font-bold mb-1">Active Charges</p>
          <p className="text-2xl sm:text-3xl font-black text-emerald-400">{(allCharges || []).filter(c => !c.isDefaulter).length}</p>
          <p className="text-2xs text-slate-600 dark:text-zinc-400 mt-1">on-time payments</p>
        </div>
      </div>

      {/* R28 (A-2) — 30/60/90-day projections, billed forward from each
          charge's next due date. Distinct from the at-risk card above:
          this is SCHEDULED revenue, not overdue balances. */}
      <div className="flex-shrink-0 px-4 sm:px-6 pb-4">
        <div className="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6">
          <div className="flex items-center gap-2 flex-shrink-0">
            <svg className="w-4 h-4 text-sky-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" />
            </svg>
            <p className="text-xs text-slate-500 dark:text-zinc-400 uppercase tracking-wider font-bold">Projected billings</p>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
            {projections.windows.map((w, i) => (
              <span key={w} className="text-sm">
                <span className="font-black text-sky-300">₦{formatLargeNumber(projections.totals[i])}</span>
                <span className="text-2xs text-slate-500 ml-1">next {w}d</span>
              </span>
            ))}
            <span className="text-sm">
              <span className="font-black text-amber-300">₦{formatLargeNumber(projections.outstandingNow)}</span>
              <span className="text-2xs text-slate-500 ml-1">outstanding now</span>
            </span>
          </div>
          <p className="text-2xs text-slate-600 dark:text-zinc-400 sm:ml-auto max-w-xs">
            Billed forward from each charge's next due date at its cycle — scheduled revenue, not a collection promise.
          </p>
        </div>
      </div>

      {/* Lease bridge banner (round 5): one-tap tracking for lease-declared
          service charges that have no enforcement row yet. */}
      {!bridgeDismissed && untrackedLease.length > 0 && (
        <div className="flex-shrink-0 mx-4 sm:mx-6 mt-4 bg-amber-950/20 border border-amber-800/40 rounded-lg p-4">
          <div className="flex items-start gap-3">
            <span className="text-lg leading-none mt-0.5 flex-shrink-0">🔗</span>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-amber-200">
                {untrackedLease.length} unit{untrackedLease.length === 1 ? '' : 's'} with a lease service charge {untrackedLease.length === 1 ? 'is' : 'are'} not tracked here
              </p>
              <p className="text-2xs text-amber-500/90 mt-0.5">
                Track {untrackedLease.length === 1 ? 'it' : 'them'} once to switch on due reminders, defaulter alerts, tenant-portal dues and wallet auto-deduct.
              </p>
              <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                {untrackedLease.slice(0, 6).map(l => (
                  <button
                    key={l.unitKey}
                    onClick={() => { setAddPrefill(bridgeOne(l)); setShowAddModal(true); }}
                    className="px-2.5 py-1 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 border border-slate-200 dark:border-zinc-700 rounded-md text-2xs font-semibold text-slate-700 dark:text-zinc-200 transition-colors max-w-[220px] truncate"
                    title={`${l.label} — ₦${l.amount.toLocaleString('en-NG')}${l.frequency ? ` · ${l.frequency}` : ''}`}
                  >
                    {l.label} · ₦{formatLargeNumber(l.amount)}
                  </button>
                ))}
                {untrackedLease.length > 6 && (
                  <span className="text-2xs text-slate-500 px-1">+{untrackedLease.length - 6} more</span>
                )}
                <button
                  onClick={handleTrackAll}
                  disabled={bridging}
                  className="px-3 py-1 bg-amber-600 hover:bg-amber-500 text-white rounded-md text-2xs font-bold transition-colors disabled:opacity-50 flex items-center gap-1.5"
                >
                  {bridging ? (
                    <><span className="w-3 h-3 border-2 border-white/40 border-t-transparent rounded-full animate-spin" /> Bridging…</>
                  ) : (
                    <>Track All ({untrackedLease.length})</>
                  )}
                </button>
              </div>
            </div>
            <button
              onClick={dismissBridge}
              aria-label="Dismiss"
              className="text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-300 text-sm leading-none flex-shrink-0"
            >×</button>
          </div>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex-shrink-0 px-6 pb-3 flex items-center gap-2 overflow-x-auto no-scrollbar flex-nowrap">
        <FilterIcon className="w-4 h-4 text-slate-600 dark:text-zinc-400 flex-shrink-0" />
        {(['all', 'defaulters', 'critical', 'partial'] as const).map(f => (
          <button key={f} onClick={() => setFilter(f)} className={`px-4 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider transition-all whitespace-nowrap ${filter === f ? (f === 'critical' ? 'bg-rose-600 text-white' : f === 'partial' ? 'bg-amber-600 text-white' : 'bg-slate-700 text-white') : 'text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-300'}`}>
            {f === 'all' ? `All (${(allCharges || []).length})` : f === 'defaulters' ? `Defaulters (${defaulters.length})` : f === 'partial' ? `Partial (${partialPayers.length})` : `Critical (${critical.length})`}
          </button>
        ))}
      </div>

      {/* Charge-category filter (2026-12-17 owner brief §5.1) — registry-
          driven chips spanning the firm's service-charge categories (Diesel,
          Security, Cleaning, Water, Other + custom types). Stacks on top of
          the payment-status filter above. */}
      {categoryChipOptions.length > 2 && (
        <div className="flex-shrink-0 px-6 pb-3">
          <FilterChipBar
            ariaLabel="Filter charges by category"
            options={categoryChipOptions}
            value={categoryFilter}
            onChange={setCategoryFilter}
          />
        </div>
      )}

      {/* Charges List */}
      <div className="flex-1 sm:overflow-y-auto px-4 sm:px-6 pb-6 space-y-2 custom-scrollbar scroll-smooth-ios">
        {!allCharges ? (
          [...Array(6)].map((_, i) => <Skeleton key={i} className="h-16" />)
        ) : charges.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-slate-600 dark:text-zinc-400">
            <CheckIcon className="w-8 h-8 mb-2 text-emerald-600" />
            <p className="text-sm">{filter === 'all' ? 'No service charges configured' : 'No charges in this category'}</p>
          </div>
        ) : (
          charges.map(charge => (
            <ChargeRow
              key={charge._id}
              charge={charge}
              unitLabel={getUnitLabel(charge.unitId)}
              firmId={firmId}
              hasTenant={chargeHasTenant(charge)}
              onPenalty={() => setPenaltyCharge(charge)}
              onRestrict={() => handleRestrict(charge)}
              onSendWhatsApp={() => handleWhatsApp(charge)}
              onMarkPaid={() => handleMarkPaid(charge)}
              onPartialPayment={() => { setPartialPaymentCharge(charge); setPartialAmount(''); }}
            />
          ))
        )}
      </div>

      {/* ── Ledger charges — base rent, caution deposits & other booked fees
          (2026-12-17 owner brief §5.1). The recurring service-charge rows
          above are OBLIGATIONS; these are the one-off / ledger-booked
          charges (initial deposits, penalties, management fees, rent
          bookings). Read-only preview — the full ledger lives in Payments
          & Receipts, one tab over. Accounting distinctions preserved: rent,
          deposits, service charges and fees keep their own types and
          settlement treatment. ── */}
      <div className="flex-shrink-0 border-t border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 px-4 sm:px-6 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Ledger charges — rent, deposits &amp; other fees
            </p>
            <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">
              {ledgerSummary.total} booked charge{ledgerSummary.total === 1 ? '' : 's'}
              {ledgerSummary.pendingTotal > 0 ? <> · <span className="font-bold text-amber-600 dark:text-amber-400">{formatLargeNumber(ledgerSummary.pendingTotal)} pending</span></> : null}
              {' '}· deposits stay refundable; rent and fees are income
            </p>
          </div>
          <UiButton
            variant="secondary"
            size="sm"
            onClick={() => navigateTo('billing', null, { billingTab: 'payments' })}
            title="Open the full Financial Ledger in Payments & Receipts"
          >
            Open Financial Ledger
          </UiButton>
        </div>
        {ledgerSummary.byType.size === 0 ? (
          <p className="text-2xs text-slate-400 dark:text-zinc-500">
            No booked charges yet — rent, caution deposits and one-off fees appear here once they are booked on a unit's ledger.
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {Array.from(ledgerSummary.byType.entries())
              .sort((a, b) => b[1].amount - a[1].amount)
              .map(([type, s]) => (
                <span
                  key={type}
                  className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-2xs font-semibold text-slate-600 dark:text-zinc-300"
                  title={`${s.count} ${chargeTypeLabel(type, ledgerRegistry)} ledger charge${s.count === 1 ? '' : 's'} · ${formatLargeNumber(s.amount)} booked${s.outstanding > 0 ? ` · ${formatLargeNumber(s.outstanding)} pending` : ''}`}
                >
                  {chargeTypeLabel(type, ledgerRegistry)} · {s.count} · ₦{formatLargeNumber(s.amount)}
                  {s.outstanding > 0 ? <span className="text-amber-600 dark:text-amber-400"> (₦{formatLargeNumber(s.outstanding)} pending)</span> : null}
                </span>
              ))}
          </div>
        )}
        {ledgerCharges.length > 0 && (
          <div className="space-y-1">
            {ledgerCharges.slice(0, 4).map((e: any) => (
              <div key={String(e._id || e.id || e.txHash)} className="flex items-center justify-between gap-3 text-2xs text-slate-500 dark:text-zinc-400">
                <span className="truncate">
                  {chargeTypeLabel(String(e.type || 'other'), ledgerRegistry)} · {getUnitLabel(String(e.unitId || ''))}
                  {e.period ? ` · covers ${e.period}` : ''}
                </span>
                <span className="flex items-center gap-2 flex-shrink-0">
                  <span className={`font-bold ${e.status === 'cleared' ? 'text-emerald-600 dark:text-emerald-400' : e.status === 'pending' ? 'text-amber-600 dark:text-amber-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    {e.status === 'cleared' ? 'cleared' : e.status === 'pending' ? 'pending' : 'defaulted'}
                  </span>
                  <span className="font-bold text-slate-700 dark:text-zinc-200">₦{formatLargeNumber(Number(e.amount || 0))}</span>
                </span>
              </div>
            ))}
            {ledgerCharges.length > 4 && (
              <p className="text-2xs text-slate-400 dark:text-zinc-500">+ {ledgerCharges.length - 4} more in the Financial Ledger</p>
            )}
          </div>
        )}
      </div>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-slate-800 border border-slate-700 text-white text-sm px-5 py-3 rounded-2xl shadow-xl z-50 flex items-center gap-2 animate-in fade-in slide-in-from-bottom-4">
          <CheckIcon className="w-4 h-4 text-emerald-400" /> {toast}
        </div>
      )}

      {showAddModal && (
        <AddChargeModal
          firmId={firmId}
          prefill={addPrefill}
          onClose={() => { setShowAddModal(false); setAddPrefill(undefined); }}
        />
      )}
      {penaltyCharge && <PenaltyModal charge={penaltyCharge} firmId={firmId} onClose={() => setPenaltyCharge(null)} onToast={showToast} />}
      
      {/* Partial Payment Modal */}
      {partialPaymentCharge && (
        <div className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center bg-black/60 backdrop-blur-sm`}>
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-2xl p-6 w-full max-w-md shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-1">Record Partial Payment</h3>
            <p className="text-sm text-slate-500 dark:text-zinc-400 mb-4">
              {partialPaymentCharge.isMinimumVend ? 'Minimum Vend' : partialPaymentCharge.category} — Total: {formatNairaWhole(partialPaymentCharge.amount)}
              {partialPaymentCharge.serviceChargeStatus === 'PARTIALLY_PAID' && (
                <> ({formatNairaWhole((partialPaymentCharge.amountPaidThisCycle ?? 0))} already paid)</>
              )}
            </p>
            <div className="space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider block mb-1">Payment Amount</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 font-bold">₦</span>
                  <MoneyInput
                    value={partialAmount}
                    onChange={(v, text) => setPartialAmount(text)}
                    currency=""
                    styleVariant="bare"
                    inputClassName="w-full bg-slate-50 dark:bg-zinc-800/60 border border-slate-300 dark:border-zinc-700 rounded-lg px-3 py-2.5 pl-8 text-slate-900 dark:text-zinc-100 text-sm focus:ring-2 focus:ring-amber-500 focus:border-transparent"
                    placeholder="Enter amount received"
                    autoFocus
                  />
                </div>
                {partialPaymentCharge.serviceChargeStatus === 'PARTIALLY_PAID' && (
                  <p className="text-2xs text-amber-400 mt-1">
                    Outstanding: {formatNairaWhole((partialPaymentCharge.outstandingBalance ?? 0))}
                  </p>
                )}
              </div>
              <div className="flex gap-3">
                <button
                  onClick={() => setPartialPaymentCharge(null)}
                  className="flex-1 px-4 py-2.5 bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-lg text-sm font-bold hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handlePartialPayment}
                  disabled={!partialAmount || (parseMoneyValue(partialAmount) ?? 0) <= 0}
                  className="flex-1 px-4 py-2.5 bg-amber-600 text-white rounded-lg text-sm font-bold hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  Record Payment
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ServiceChargeMonitor;

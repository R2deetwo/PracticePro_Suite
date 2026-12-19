/**
 * OnboardUnitLedgerModal — Quick-settle historical ledger during unit onboarding.
 *
 * When creating or editing a unit with an existing tenancy, this modal lets
 * property managers quickly mark all historical billing periods as paid
 * without needing to manually generate individual receipts for past offline
 * months.
 *
 * Features:
 *   1. Lists all elapsed billing periods (computed from leaseStart + frequency).
 *   2. Each period defaults to OUTSTANDING (red) with a status toggle.
 *   3. Bulk controls:
 *      - [Mark All as Paid On Time] → all historical periods → green
 *      - [Mark All as Paid Late] → all historical periods → orange
 *      - [Mark All as Outstanding] → reset to red
 *   4. Individual period toggle: Paid On Time / Paid Late / Outstanding.
 *   5. Advance payment support: [Add Advance Month] creates a future
 *      pre-paid period (blue pill).
 *   6. Saves to rentalDetails.scPeriods / mvPeriods on apply.
 */

import React, { useState, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Property, ServiceChargePeriod } from '../../types';
import { formatNairaCompact, formatDateShort } from '../../utils/formatting';
import { XIcon, CheckCircleIcon, PlusIcon, DownloadIcon } from '../../constants';
import { resolveServiceChargeAmount } from '../../utils/serviceCharge';
import { buildTimeline, resolveCadence, deriveAdvanceRequirementRows, type TimelinePeriod } from '../../utils/leaseTimeline';
import { Z_CLASS } from '../../overlays/constants';
import { useOverlayBehavior } from '../../overlays/primitives/useOverlayBehavior';
import { useAccentSkinClass } from '../../contexts/AccentThemeContext';
// ─── Period computation: SHARED ENGINE (see src/utils/leaseTimeline.ts) ────

const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const getMonthYear = (iso: string) => {
    try { const d = new Date(iso); return `${FULL_MONTHS[d.getMonth()]} ${d.getFullYear()}`; } catch { return ''; }
};

const STATUS_META: Record<string, { color: string; name: string }> = {
    paid:         { color: 'bg-emerald-500', name: 'Paid On Time' },
    late:         { color: 'bg-amber-500',   name: 'Paid Late' },
    outstanding:  { color: 'bg-red-500',     name: 'Outstanding' },
    advance_paid: { color: 'bg-blue-500',    name: 'Advance Paid' },
};

// ─── Component ──────────────────────────────────────────────────────────────
interface OnboardUnitLedgerModalProps {
    unit: Property;
    chargeType: 'SC' | 'MV';
    onClose: () => void;
    onApply: (updatedPeriods: ServiceChargePeriod[]) => void;
}

export const OnboardUnitLedgerModal: React.FC<OnboardUnitLedgerModalProps> = ({
    unit, chargeType, onClose, onApply,
}) => {
    // Portaled to document.body below — re-apply the resolved accent skin
    // on the portal root so the modal's primary-* accents (the apply CTA)
    // keep the workspace register instead of the corporate-green :root
    // fallback (R89 portal-skin standard).
    const skinClass = useAccentSkinClass();
    const rental = (unit.rentalDetails || unit) as Property['rentalDetails'];
    const leaseStart = rental?.leaseStart || '';
    const leaseEnd = rental?.leaseEnd;

    // Unified resolution (Item 2) — 0 is a real value; same chain as the
    // property view so the onboarding ledger matches what every surface shows.
    const scAmount = resolveServiceChargeAmount({ unit, rental: unit.rentalDetails });
    const mvAmount = Number((unit as any).minimumVendAmount || 0);

    const periodsKey = chargeType === 'SC' ? 'scPeriods' : 'mvPeriods';
    const storedPeriods = (rental?.[periodsKey] as ServiceChargePeriod[]) || [];

    // ── Effective cadence — SHARED ENGINE (units-tab overhaul). SC resolves
    // its own cadence (monthly unless serviceChargeFrequency is explicit;
    // annual totals spread /12), MV stays per-period. Used both by the
    // initial-period build and by [Add Advance Month] so future pills land
    // on the same grid the units tab renders.
    const effCadence = chargeType === 'SC'
        ? resolveCadence({
            scFrequency: rental?.serviceChargeFrequency,
            rentFrequency: rental?.rentFrequency,
            monthlyRate: Number(rental?.serviceCharge) || 0,
            resolvedTotal: scAmount,
        })
        : resolveCadence({ scFrequency: 'Monthly', monthlyRate: mvAmount, resolvedTotal: mvAmount });

    // Compute initial periods (historical elapsed + stored advance) — via the
    // SHARED engine: stored marks merge by DUE DATE (legacy annual-cadence
    // marks land on the right month of the new monthly grid). Unpaid periods
    // map to this modal's 'outstanding' editing state; the engine re-derives
    // due/overdue on read.
    //
    // ADVANCE REQUIREMENT (Task 59 follow-up): when the unit's Lease & Rent
    // Configuration demands months of service charge up front
    // (serviceChargeMonthsInAdvance > 0), the uncollected months materialise
    // here as "due at move-in" rows — the manager settles them month-by-month
    // (mark Advance as each is collected) instead of remembering the estate's
    // policy by heart. Settled advance rows count as covered; only the gap is
    // re-derived, so reopening never duplicates collected months. Uncollected
    // rows are dropped by buildTimeline on read — they never surface as
    // phantom overdue in running balances.
    const scAdvanceMonths = chargeType === 'SC'
        ? Math.max(0, Math.min(24, Math.round(Number(rental?.serviceChargeMonthsInAdvance) || 0)))
        : 0;
    const initialPeriods = useMemo(() => {
        const timeline: TimelinePeriod[] = buildTimeline({
            leaseStart, leaseEnd, cadence: effCadence, stored: storedPeriods,
        });
        const base = timeline.map(p => ({
            ...p,
            status: (p.status === 'due' || p.status === 'overdue' ? 'outstanding' : p.status),
        })) as unknown as ServiceChargePeriod[];
        if (scAdvanceMonths <= 0) return base;
        const { rows } = deriveAdvanceRequirementRows({
            monthsInAdvance: scAdvanceMonths,
            leaseStart,
            cadence: { months: effCadence.months, perPeriodAmount: effCadence.perPeriodAmount },
            periods: base,
        });
        return [...base, ...(rows as unknown as ServiceChargePeriod[])];
    }, [leaseStart, leaseEnd, effCadence, storedPeriods, scAdvanceMonths]);
    // Requirement progress for the header note — required vs already settled.
    const advanceRequirement = useMemo(() => deriveAdvanceRequirementRows({
        monthsInAdvance: scAdvanceMonths,
        leaseStart,
        cadence: { months: effCadence.months, perPeriodAmount: effCadence.perPeriodAmount },
        periods: initialPeriods,
    }), [scAdvanceMonths, leaseStart, effCadence, initialPeriods]);
    const scAdvanceUpfront = Math.round(advanceRequirement.required * effCadence.perPeriodAmount);

    const [periods, setPeriods] = useState<ServiceChargePeriod[]>(initialPeriods);

    const handleStatusChange = useCallback((index: number, newStatus: 'paid' | 'late' | 'outstanding' | 'advance_paid') => {
        setPeriods(prev => prev.map(p => {
            if (p.index !== index) return p;
            const todayIso = new Date().toISOString().split('T')[0];
            // USER INTENT (not auto-calculated): 'paid' → on time (green),
            // 'late' → late (orange), 'advance_paid' → on time (blue).
            let paidOnTime: boolean | undefined;
            if (newStatus === 'paid') {
                paidOnTime = true;
            } else if (newStatus === 'late') {
                paidOnTime = false;
            } else if (newStatus === 'advance_paid') {
                paidOnTime = true;
            } else {
                paidOnTime = undefined;
            }
            return {
                ...p,
                status: newStatus,
                paidDate: newStatus === 'paid' || newStatus === 'late' || newStatus === 'advance_paid' ? todayIso : undefined,
                paidOnTime,
                isAdvance: newStatus === 'advance_paid' ? true : undefined,
            };
        }));
    }, []);

    const handleBulkSettle = useCallback((status: 'paid' | 'late' | 'outstanding') => {
        const todayIso = new Date().toISOString().split('T')[0];
        setPeriods(prev => prev.map(p => {
            // Only bulk-settle non-advance periods
            if (p.isAdvance || p.status === 'advance_paid') return p;
            // USER INTENT: 'paid' → on time (green), 'late' → late (orange)
            let paidOnTime: boolean | undefined;
            if (status === 'paid') {
                paidOnTime = true;
            } else if (status === 'late') {
                paidOnTime = false;
            } else {
                paidOnTime = undefined;
            }
            return {
                ...p,
                status,
                paidDate: status === 'paid' || status === 'late' ? todayIso : undefined,
                paidOnTime,
            };
        }));
    }, []);

    const handleAddAdvance = useCallback(() => {
        setPeriods(prev => {
            const maxIndex = Math.max(0, ...prev.map(p => p.index));
            const nextIndex = maxIndex + 1;
            // Calculate the due date for this future period
            if (!leaseStart) return prev;
            const start = new Date(leaseStart);
            const periodM = effCadence.months;
            const futureStart = new Date(start.getFullYear(), start.getMonth() + (nextIndex - 1) * periodM, start.getDate());
            const todayIso = new Date().toISOString().split('T')[0];
            return [...prev, {
                index: nextIndex,
                dueDate: futureStart.toISOString().split('T')[0],
                status: 'advance_paid' as const,
                paidDate: todayIso,
                amount: effCadence.perPeriodAmount,
                paidOnTime: true,
                isAdvance: true,
            }];
        });
    }, [leaseStart, effCadence]);

    const handleApply = useCallback(() => {
        onApply(periods);
        onClose();
    }, [periods, onApply, onClose]);

    const historicalCount = periods.filter(p => !p.isAdvance && p.status !== 'advance_paid').length;
    const advanceCount = periods.filter(p => p.isAdvance || p.status === 'advance_paid').length;
    const settledCount = periods.filter(p => p.status === 'paid' || p.status === 'late' || p.status === 'advance_paid').length;
    // Uncollected advance-requirement months (isAdvance + still outstanding).
    const advanceDueCount = periods.filter(p => p.isAdvance && p.status === 'outstanding').length;

    // Shared overlay-behaviour contract (interaction audit D3/D9/D10):
    // focus trap + body scroll lock + Escape. Previously this modal had no
    // Escape of its own, so the PropertyForm modal underneath closed the
    // whole chain — including the unit being onboarded — on one Escape.
    const panelRef = useRef<HTMLDivElement>(null);
    useOverlayBehavior({ isOpen: true, onClose, panelRef });

    return createPortal(
        <div className={`fixed inset-0 ${skinClass} ${Z_CLASS.modalStack} flex items-center justify-center p-4`} role="dialog" aria-modal="true">
            {/* Backdrop */}
            <div
                className="absolute inset-0 bg-black/60 sm:backdrop-blur-sm pointer-events-auto"
                onClick={onClose}
                aria-hidden="true"
            />
            {/* Modal */}
            <div
                ref={panelRef}
                className="relative w-full max-w-lg max-h-[85vh] flex flex-col rounded-2xl overflow-hidden shadow-2xl bg-white dark:bg-zinc-900 border border-slate-200/70 dark:border-zinc-700/60 pointer-events-auto"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-zinc-800 flex-shrink-0">
                    <div>
                        <p className="text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-widest">
                            {chargeType} · Onboard Historical Ledger
                        </p>
                        <h2 className="text-lg font-black text-slate-900 dark:text-white">
                            Settle Past Periods
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                            {historicalCount} historical · {advanceCount} advance · {settledCount} settled
                        </p>
                        {/* Advance requirement (Task 59 follow-up) — the estate's
                            months-upfront policy, enforced at onboarding: the
                            note states the policy, the live progress, and what
                            to do (mark Advance as each month is collected). */}
                        {scAdvanceMonths > 0 && effCadence.perPeriodAmount > 0 && (
                            <p className={`text-2xs leading-relaxed mt-1 ${advanceDueCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                <span className="font-bold">Advance requirement:</span> this unit requires {advanceRequirement.required} month{advanceRequirement.required === 1 ? '' : 's'} of service charge at move-in
                                {' '}(≈{formatNairaCompact(scAdvanceUpfront)} upfront). {advanceRequirement.covered} of {advanceRequirement.required} collected
                                {advanceDueCount > 0 ? ` — ${advanceDueCount} due at move-in below. Mark Advance as each month is collected.` : ' — requirement met.'}
                            </p>
                        )}
                    </div>
                    <button
                        onClick={onClose}
                        className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-zinc-800 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white transition-colors"
                    >
                        <XIcon className="w-4 h-4" />
                    </button>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                    {/* Bulk settle controls */}
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/60 border border-slate-100 dark:border-zinc-700/60">
                        <p className="text-xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-2">
                            Bulk Settle Historical Periods
                        </p>
                        <div className="grid grid-cols-3 gap-2">
                            <button
                                onClick={() => handleBulkSettle('paid')}
                                className="px-2 py-2 text-2xs font-black uppercase tracking-wider rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white transition-colors"
                            >
                                All Paid On Time
                            </button>
                            <button
                                onClick={() => handleBulkSettle('late')}
                                className="px-2 py-2 text-2xs font-black uppercase tracking-wider rounded-lg bg-amber-500 hover:bg-amber-600 text-white dark:text-zinc-900 transition-colors"
                            >
                                All Paid Late
                            </button>
                            <button
                                onClick={() => handleBulkSettle('outstanding')}
                                className="px-2 py-2 text-2xs font-black uppercase tracking-wider rounded-lg bg-red-500 hover:bg-red-600 text-white transition-colors"
                            >
                                Reset All
                            </button>
                        </div>
                    </div>

                    {/* Period list */}
                    <div className="space-y-2">
                        {periods.length === 0 && (
                            <p className="text-sm text-slate-400 italic text-center py-4">
                                No billing periods computed. Set a lease start date and frequency first.
                            </p>
                        )}
                        {periods.map(period => {
                            const meta = STATUS_META[period.status] || STATUS_META.outstanding;
                            return (
                                <div
                                    key={period.index}
                                    className={`grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_auto_auto_auto] items-center gap-2 sm:gap-3 p-2.5 rounded-lg border ${
                                        period.isAdvance
                                            ? 'bg-blue-50/50 dark:bg-blue-900/10 border-blue-200/50 dark:border-blue-800/30'
                                            : 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700'
                                    }`}
                                >
                                    {/* Period / Month + Amount */}
                                    <div className="flex items-center gap-2.5 min-w-0">
                                        <div className={`h-2.5 w-2.5 rounded-full ${meta.color} flex-shrink-0`} />
                                        <div className="min-w-0">
                                            <p className="text-xs font-bold text-slate-700 dark:text-zinc-200 truncate">
                                                {getMonthYear(period.dueDate)}
                                                {period.isAdvance && period.status === 'outstanding' && (
                                                    <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 text-3xs font-black uppercase tracking-wider whitespace-nowrap" title="Required by this unit's advance policy — collect at move-in">
                                                        Due at move-in
                                                    </span>
                                                )}
                                            </p>
                                            <p className="text-2xs text-slate-400">
                                                {formatNairaCompact(period.amount)}
                                            </p>
                                        </div>
                                    </div>

                                    {/* Payment Status — labeled segmented selectors */}
                                    <div className="flex items-center gap-1 flex-shrink-0 col-span-2 sm:col-span-1">
                                        {(['paid', 'late', 'outstanding', 'advance_paid'] as const).map(s => {
                                            const sm = STATUS_META[s];
                                            const isActive = period.status === s;
                                            return (
                                                <button
                                                    key={s}
                                                    onClick={() => handleStatusChange(period.index, s)}
                                                    className={`px-2 py-1 rounded-md text-3xs font-bold uppercase tracking-wide transition-all whitespace-nowrap ${
                                                        isActive
                                                            ? `${sm.color} text-white ring-2 ring-offset-1 ring-offset-white dark:ring-offset-zinc-800 ring-slate-400 shadow-sm`
                                                            : 'bg-slate-100 dark:bg-zinc-700 text-slate-500 dark:text-zinc-400 hover:opacity-70'
                                                    }`}
                                                    title={sm.name}
                                                    aria-label={sm.name}
                                                >
                                                    {s === 'paid' ? 'On Time' : s === 'late' ? 'Late' : s === 'advance_paid' ? 'Advance' : 'Outstanding'}
                                                </button>
                                            );
                                        })}
                                    </div>

                                    {/* Settlement Date */}
                                    <div className="hidden sm:block text-2xs text-slate-400 flex-shrink-0">
                                        {period.paidDate ? formatDateShort(period.paidDate) : '—'}
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* Add advance period */}
                    <button
                        onClick={handleAddAdvance}
                        className="w-full px-3 py-2 text-xs font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/30 rounded-lg border border-blue-200 dark:border-blue-800/40 transition-colors flex items-center justify-center gap-1.5"
                    >
                        <PlusIcon className="w-3.5 h-3.5" />
                        Add Advance Pre-Paid Period
                    </button>
                </div>

                {/* Footer */}
                <div className="flex-shrink-0 px-5 py-4 border-t border-slate-100 dark:border-zinc-800 flex justify-end gap-3 bg-white dark:bg-zinc-900">
                    <button
                        onClick={onClose}
                        className="px-4 py-2 text-sm font-bold text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-lg transition-colors"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={handleApply}
                        className="px-6 py-2 text-sm font-bold bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors flex items-center gap-2 shadow-sm"
                    >
                        <CheckCircleIcon className="w-3.5 h-3.5" />
                        Apply Ledger
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
};

export default OnboardUnitLedgerModal;

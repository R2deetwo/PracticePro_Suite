/**
 * ServiceChargeBars — the Units-tab billing timeline: RENT, SC & MV.
 *
 * OVERHAUL (the "dead pills" fix): the previous implementation stepped at
 * the RENT frequency (no form ever set serviceChargeFrequency → annual rent
 * produced ONE pill per year), defaulted every computed period to red
 * 'outstanding' with the auto-late engine removed, rendered anonymous
 * color-only dashes (the header claimed month labels that never existed),
 * and never read a single payment record — while the expanded card labeled
 * all of this "Payment History".
 *
 * NOW — "it does what it claims to do":
 *   • TIME drives the strip. Periods are derived from leaseStart on every
 *     render via the shared engine (src/utils/leaseTimeline.ts): each new
 *     month adds a pill, the timeline visibly moves month-to-month.
 *   • PAYMENTS drive the colors. rentPaymentHistory rows (Collect Rent)
 *     settle RENT pills automatically; stored scPeriods/mvPeriods marks and
 *     receiptNumbers remain honored overrides for SC/MV.
 *   • STATE IS DERIVED, not stored: unpaid-but-current → amber DUE ("new
 *     service charge is due" — said out loud), window-closed-unpaid → red
 *     OVERDUE, settled → green (orange when settled late), pre-paid → blue.
 *   • READABLE, not cryptic: collapsed cards get text chips ("SC DUE",
 *     "SC 3 MO OVERDUE", "RENT CLEAR") instead of color-only dashes;
 *     expanded cards get month-labeled pills + a one-line legend.
 *   • CADENCE: without an explicit serviceChargeFrequency the SC timeline
 *     runs MONTHLY at the monthly rate (annual totals spread /12 — never
 *     12× inflated); explicit frequencies keep their legacy cadence.
 *
 * The Quick Payment Drawer (manual mark + auto receipt issuance) is the
 * input path for SC/MV and is preserved — its marks now land on the
 * correct month because the engine merges stored rows by DUE DATE (legacy
 * annual-cadence marks migrate onto the monthly grid correctly).
 *
 * ATRIUM BRIEF PHASE 3 (§9):
 *   • Labels (§9b): every strip label, chip tooltip, pill tooltip and drawer
 *     header spells the stream out — "Service Charge (SC)", "Minimum Vend
 *     (MV)" — while the chips themselves stay compact ("SC DUE").
 *   • Missing ≠ overdue (§9c): SC/MV are DEMAND ledgers (engine flag
 *     `requireDemandRecord`). A period whose window closed with NO stored
 *     demand entry is `unrecorded` — a neutral "No record" pill, never red,
 *     never counted as owed. Only a RECORDED demand past due is red.
 *   • Period click (§9d): the drawer surfaces the source record fields —
 *     charge type, demand record, demanded, paid, outstanding, due date,
 *     payment date, receipt.
 */
import React, { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { motion } from 'framer-motion';
import { createPortal } from 'react-dom';
import { useMutation, useAction } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { Property } from '../../types';
import { formatNairaCompact, formatNairaFull, formatDateShort } from '../../utils/formatting';
import { CalendarIcon, XIcon, CheckCircleIcon, DownloadIcon } from '../../constants';
import { resolveServiceChargeAmount } from '../../utils/serviceCharge';
// ATR-15 (audit fix): "today" is the LAGOS day — `toISOString().split('T')[0]`
// is the UTC projection, which before 01:00 WAT is YESTERDAY. The firm's
// single timezone anchor lives in lagosDate.ts (ROUND 54).
import { lagosToday } from '../../utils/lagosDate';
import {
    buildTimeline,
    buildRentTimeline,
    buildAdvanceRows,
    advanceCoverageLabel,
    serviceChargeTimeline,
    summarizeTimeline,
    monthAbbr,
    monthLabel,
    type CadenceResolution,
    type TimelinePeriod,
    type TimelineSummary,
} from '../../utils/leaseTimeline';
import ReceiptModal from '../modals/ReceiptModal';
// P0 financial-integrity round: receipt numbers are SERVER-MINTED via
// receipts.issueReceipt — the frontend never generates an authoritative
// number, never delivers the receipt itself, and never persists unilaterally.
// upsertReceiptNumber stays purely as LOCAL-STATE sync of the number the
// backend already persisted (immediate UI, zero divergence).
import { upsertReceiptNumber } from '../../utils/receiptDelivery';
import { buildReceiptEmailHtml, buildReceiptEmailSubject, buildReceiptPdfBase64, receiptPdfFileName, buildTenantPortalLoginUrl } from '../../utils/emailDelivery';
import { formatFirmLegalName, formatSignerBlock } from '../../utils/professionalIdentity';
import { useCoreState } from '../../contexts/CoreContext';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { Button, Textarea } from '../ui';

import { Z_CLASS } from '../../overlays/constants';
import { useOverlayBehavior } from '../../overlays/primitives/useOverlayBehavior';
// ─── Helpers ────────────────────────────────────────────────────────────────
const FULL_MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const getFullMonthYear = (isoDate: string): string => {
    try {
        const d = new Date(isoDate);
        return `${FULL_MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
    } catch {
        return '';
    }
};

/** Month label under each pill — January pills carry the year. */
const pillMonthLabel = (isoDate: string): string => {
    const abbr = monthAbbr(isoDate);
    try {
        const d = new Date(isoDate);
        if (d.getMonth() === 0) return `${abbr}'${String(d.getFullYear()).slice(2)}`;
        return abbr;
    } catch { return abbr; }
};

/** Max pills rendered inline before a "+N earlier" overflow chip appears. */
const MAX_VISIBLE_PILLS = 18;

/** Phase 3 (brief §9b): the spelled-out stream names. Chips stay compact
 *  ("SC DUE", "MV OVERDUE"); strip labels, chip/pill tooltips and the drawer
 *  header spell the stream out so nobody has to know the abbreviations. */
const CHARGE_FULL_NAME: Record<'SC' | 'MV' | 'RENT', string> = {
    SC: 'Service Charge (SC)',
    MV: 'Minimum Vend (MV)',
    RENT: 'Rent',
};

// ─── Status colors & metadata ───────────────────────────────────────────────
// Four-color system, unchanged vocabulary:
//   green  = Paid On Time   amber = DUE now / Paid Late   red = OVERDUE   blue = Advance
//   slate  = No record (Phase 3, brief §9c — a closed window with NO stored
//            demand entry: missing information, never a red overdue claim)
interface StatusMeta {
    pill: string;       // pill background color
    hover: string;      // hover state
    label: string;      // text color for status label
    bg: string;         // soft background for drawer status box
    name: string;       // human-readable name
    description: string;// long-form description for tooltip
}

const getStatusMeta = (period: TimelinePeriod): StatusMeta => {
    if (period.status === 'paid') {
        if (period.paidOnTime === false) {
            // Paid Late — amber pill, balance settled but history retained
            return {
                pill: 'bg-amber-500',
                hover: 'hover:bg-amber-600',
                label: 'text-amber-600 dark:text-amber-400',
                bg: 'bg-amber-50 dark:bg-amber-900/20',
                name: 'Paid Late',
                description: `Settled ${period.paidDate ? formatDateShort(period.paidDate) : '—'} (after window closed ${formatDateShort(period.windowEnd)})`,
            };
        }
        // Paid On Time — green pill
        return {
            pill: 'bg-emerald-500',
            hover: 'hover:bg-emerald-600',
            label: 'text-emerald-600 dark:text-emerald-400',
            bg: 'bg-emerald-50 dark:bg-emerald-900/20',
            name: 'Paid On Time',
            description: `Settled ${period.paidDate ? formatDateShort(period.paidDate) : '—'} (within billing window)`,
        };
    }
    if (period.status === 'late') {
        return {
            pill: 'bg-amber-500',
            hover: 'hover:bg-amber-600',
            label: 'text-amber-600 dark:text-amber-400',
            bg: 'bg-amber-50 dark:bg-amber-900/20',
            name: 'Paid Late',
            description: period.paidDate
                ? `Settled ${formatDateShort(period.paidDate)} (after due date)`
                : 'Settled after its billing window (payment date not recorded)',
        };
    }
    if (period.status === 'advance_paid') {
        return {
            pill: 'bg-blue-500',
            hover: 'hover:bg-blue-600',
            label: 'text-blue-600 dark:text-blue-400',
            bg: 'bg-blue-50 dark:bg-blue-900/20',
            name: 'Advance Paid',
            description: `Pre-paid on ${period.paidDate ? formatDateShort(period.paidDate) : '—'} (future cycle)`,
        };
    }
    if (period.status === 'partial') {
        // PARTIAL PAYMENT: banked amount + remainder. Never red — money is
        // in. The pill is amber because the remainder is still owed.
        const banked = period.paidAmount || 0;
        const remaining = Math.max(0, period.amount - banked);
        return {
            pill: 'bg-amber-500',
            hover: 'hover:bg-amber-600',
            label: 'text-amber-600 dark:text-amber-400',
            bg: 'bg-amber-50 dark:bg-amber-900/20',
            name: 'Partially Paid',
            description: `${formatNairaCompact(banked)} banked of ${formatNairaFull(period.amount)} — ${formatNairaFull(remaining)} remaining. Click to top up or settle.`,
        };
    }
    if (period.status === 'due') {
        // NEW derived state — the current cycle's charge is due right now.
        return {
            pill: 'bg-amber-500',
            hover: 'hover:bg-amber-600',
            label: 'text-amber-600 dark:text-amber-400',
            bg: 'bg-amber-50 dark:bg-amber-900/20',
            name: 'Due',
            description: `Due since ${formatDateShort(period.dueDate)} — inside its billing window (closes ${formatDateShort(period.windowEnd)})`,
        };
    }
    if (period.status === 'unrecorded') {
        // Phase 3 (brief §9c): the window closed but NO demand record exists —
        // a missing record (neutral), never a red overdue claim, never owed.
        return {
            pill: 'bg-slate-300 dark:bg-zinc-600',
            hover: 'hover:bg-slate-400 dark:hover:bg-zinc-500',
            label: 'text-slate-600 dark:text-zinc-300',
            bg: 'bg-slate-50 dark:bg-zinc-800/60',
            name: 'No record',
            description: `No demand record for this period (window closed ${formatDateShort(period.windowEnd)}) — not counted as overdue. Click to record a payment.`,
        };
    }
    // 'overdue' (and any legacy 'outstanding' leftovers) — red: a RECORDED demand past due.
    return {
        pill: 'bg-red-500',
        hover: 'hover:bg-red-600',
        label: 'text-red-600 dark:text-red-400',
        bg: 'bg-red-50 dark:bg-red-900/20',
        name: 'Overdue',
        description: `Window closed ${formatDateShort(period.windowEnd)} — unpaid`,
    };
};

// ─── Rich Hover Tooltip (Portal-rendered to avoid clipping) ─────────────────
interface PillTooltipProps {
    period: TimelinePeriod;
    chargeType: 'SC' | 'MV' | 'RENT';
    targetRef: React.RefObject<HTMLElement>;
}

const PillTooltip: React.FC<PillTooltipProps> = ({ period, chargeType, targetRef }) => {
    const meta = getStatusMeta(period);
    const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

    useEffect(() => {
        const measure = () => {
            const el = targetRef.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            const tooltipWidth = 224;
            const left = rect.left + rect.width / 2 - tooltipWidth / 2;
            const clampedLeft = Math.max(8, Math.min(window.innerWidth - tooltipWidth - 8, left));
            const showBelow = rect.top < 200;
            const top = showBelow ? rect.bottom + 8 : rect.top - 8;
            setPos({ top, left: clampedLeft });
        };
        measure();
        window.addEventListener('scroll', measure, true);
        window.addEventListener('resize', measure);
        return () => {
            window.removeEventListener('scroll', measure, true);
            window.removeEventListener('resize', measure);
        };
    }, [targetRef]);

    if (!pos) return null;

    return createPortal(
        <div
            className={`fixed w-56 p-3 rounded-lg bg-slate-900 dark:bg-zinc-800 text-white shadow-xl ${Z_CLASS.systemAlert} pointer-events-none animate-in fade-in zoom-in-95 duration-150`}
            style={{ top: pos.top, left: pos.left }}
        >
            <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                    <CalendarIcon className="w-3 h-3 text-slate-400" />
                    <span className="text-2xs font-black uppercase tracking-wider text-slate-300">
                        {CHARGE_FULL_NAME[chargeType]} · {getFullMonthYear(period.dueDate)}
                    </span>
                </div>
                <div className="flex items-center gap-1.5">
                    <span className="text-2xs text-slate-400 w-12">Amount</span>
                    <span className="text-sm font-bold text-white">{formatNairaCompact(period.amount)}</span>
                </div>
                {period.paidAmount > 0 && period.status !== 'paid' && period.status !== 'advance_paid' && (
                    <div className="flex items-center gap-1.5">
                        <span className="text-2xs text-slate-400 w-12">Paid</span>
                        <span className="text-sm font-bold text-emerald-400">{formatNairaCompact(period.paidAmount)}</span>
                    </div>
                )}
                <div className="flex items-center gap-1.5">
                    <span className="text-2xs text-slate-400 w-12">Status</span>
                    <span className={`text-xs font-bold ${meta.label}`}>{meta.name}</span>
                </div>
                <p className="text-2xs text-slate-400 italic">{meta.description}</p>
                <div className="flex items-center gap-1.5 pt-1 border-t border-slate-700/50">
                    <DownloadIcon className="w-3 h-3 text-emerald-400" />
                    <span className="text-2xs font-bold text-emerald-400">
                        {chargeType === 'RENT'
                            ? 'Recorded via Collect Rent'
                            : period.status === 'paid'
                                ? 'View/Issue Receipt'
                                : 'Click to log payment'}
                    </span>
                </div>
            </div>
        </div>,
        document.body,
    );
};

// ─── Quick Payment Drawer ───────────────────────────────────────────────────
/** One read-only field of the drawer's Source Record block (Phase 3, §9d). */
const SourceField: React.FC<{ label: string; value: string }> = ({ label, value }) => (
    <div className="min-w-0">
        <dt className="text-2xs font-bold text-slate-400 uppercase tracking-wide">{label}</dt>
        <dd className="text-xs font-semibold text-slate-700 dark:text-zinc-200 break-words">{value}</dd>
    </div>
);

// New QuickPaymentDrawer block — spliced into ServiceChargeBars.tsx (lines 308-688).
interface QuickPaymentDrawerProps {
    period: TimelinePeriod | null;
    chargeType: 'SC' | 'MV';
    unitName: string;
    allPeriods: TimelinePeriod[];
    onClose: () => void;
    /** Record a payment status. `isCorrection` marks a change to an already
     *  recorded payment — the tray requires a reason for those and the parent
     *  writes an audit row (Chunk 4, interaction audit 2026-12-19). */
    onStatusChange: (status: 'paid' | 'late' | 'outstanding' | 'advance_paid', opts?: { reason?: string; isCorrection?: boolean }) => void;
    onGenerateReceipt: () => void;
    onPeriodSelect: (period: TimelinePeriod) => void;
    /** Log an advance payment: N cycles from this period, ONE receipt. */
    onAdvancePayment: (cycles: number) => void;
    /** Log a partial payment (or top-up) on this cycle — banked amount persists. */
    onPartialPayment: (amount: number) => void;
    /** Cadence of the selected stream (1 = monthly) + per-cycle charge. */
    cadenceMonths: number;
    perPeriodAmount: number;
    /** Firm policy — partial payments are optional (not every manager wants them). */
    allowPartial: boolean;
    /** Firm late-payment fine rate, % per defaulting cycle (displayed, non-destructive). */
    latePenaltyRate: number;
    /** True while receipts.issueReceipt is in flight — controls lock (the
     *  backend remains the authoritative duplicate guard). */
    issuing?: boolean;
    /** Stacking rung (interaction audit D13): 'drawer' (4501) when opened
     *  from a modal or a page; 'nestedDrawer' (4700/4701) when hosted inside
     *  the unit detail drawer — strictly above the host instead of sharing it. */
    tier?: 'drawer' | 'nestedDrawer';
}

/** Explicit correction verbs per current state (Chunk 4): only REAL changes
 *  are offered — no no-op "Paid On Time" button on an already-paid record. */
const CORRECTION_TARGETS: Record<'paid' | 'late', Array<{ status: 'paid' | 'late' | 'outstanding'; verb: string; note: string }>> = {
    paid: [
        { status: 'late', verb: 'Mark Paid Late', note: 'The payment stands, but the record keeps the late flag — the historical timeline turns orange for this cycle.' },
        { status: 'outstanding', verb: 'Un-record Payment', note: 'Removes the recorded payment from this cycle — the amount returns to outstanding. An issued receipt stays on record; it is not voided.' },
    ],
    late: [
        { status: 'paid', verb: 'Mark Paid On Time', note: 'The payment stands and the late flag is cleared for this cycle.' },
        { status: 'outstanding', verb: 'Un-record Payment', note: 'Removes the recorded payment from this cycle — the amount returns to outstanding. An issued receipt stays on record; it is not voided.' },
    ],
};

const QuickPaymentDrawer: React.FC<QuickPaymentDrawerProps> = ({
    period, chargeType, unitName, allPeriods, onClose, onStatusChange, onGenerateReceipt, onPeriodSelect,
    onAdvancePayment, onPartialPayment, cadenceMonths, perPeriodAmount, allowPartial, latePenaltyRate, issuing = false, tier = 'drawer',
}) => {
    const [advanceCycles, setAdvanceCycles] = useState(1);
    const [partialAmount, setPartialAmount] = useState('');
    // ── Correction flow (Chunk 4) ──
    // Change Status expands an INLINE confirm panel (no second overlay — the
    // least disruptive nested interaction). Reason is REQUIRED when the
    // correction materially alters a recorded payment (paid/late → anything
    // else); recording a demand on an unmarked cycle stays a direct action.
    const [correctionTarget, setCorrectionTarget] = useState<'paid' | 'late' | 'outstanding' | null>(null);
    const [correctionReason, setCorrectionReason] = useState('');
    const panelRef = useRef<HTMLDivElement>(null);
    // Shared overlay-behaviour contract (audit D9/D10/D3): focus trap, body
    // scroll lock, and Escape that respects the stack — a receipt preview or
    // compose drawer above this tray closes by itself and never closes the tray.
    useOverlayBehavior({ isOpen: true, onClose, panelRef });
    if (!period) return null;
    const meta = getStatusMeta(period);

    // PARTIAL PAYMENT — the banked vs remaining math for this cycle.
    const banked = period.paidAmount || 0;
    const remaining = Math.max(0, period.amount - banked);

    // LATE FEE — the firm's fine for default, surfaced per cycle so the
    // manager sees the lever for persistent late/incomplete payers. Flat
    // rate % of the cycle charge, per defaulting (late-settled or overdue)
    // cycle. Display + collection-at-settlement copy — nothing is mutated.
    const lateFinePerCycle = Math.round(period.amount * (latePenaltyRate / 100));
    const fineableCycles = allPeriods.filter(p => p.status === 'late' || p.status === 'overdue').length;
    const lateFineTotal = lateFinePerCycle * fineableCycles;

    // ── State-valid actions (Chunk 4) ──
    // SETTLED = a payment record exists (paid / late / advance_paid): the
    // summary leads, receipt action follows immediately, and the only status
    // control is the explicit correction flow. UNMARKED cycles (due /
    // overdue / unrecorded / partial) get the direct record actions —
    // recording a payment is not a "correction", so no reason is demanded.
    const isSettled = period.status === 'paid' || period.status === 'late' || period.status === 'advance_paid';
    const isRecordedPayment = period.status === 'paid' || period.status === 'late';
    // Typed guard: PeriodStatus has 8 values; only the two recorded-payment
    // states index CORRECTION_TARGETS.
    const targets: Array<{ status: 'paid' | 'late' | 'outstanding'; verb: string; note: string }> =
        period.status === 'paid' || period.status === 'late' ? CORRECTION_TARGETS[period.status] : [];
    const reasonRequired = !!correctionTarget && isRecordedPayment;
    const activeTarget = targets.find(t => t.status === correctionTarget);
    const tierClass = tier === 'nestedDrawer' ? Z_CLASS.nestedDrawerVeil : Z_CLASS.drawerVeil;
    const panelTierClass = tier === 'nestedDrawer' ? Z_CLASS.nestedDrawer : Z_CLASS.drawer;

    const applyCorrection = () => {
        if (!correctionTarget) return;
        if (reasonRequired && !correctionReason.trim()) return;
        onStatusChange(correctionTarget, { reason: correctionReason.trim() || undefined, isCorrection: true });
        setCorrectionTarget(null);
        setCorrectionReason('');
    };

    return (
        <>
            <div
                className={`fixed inset-0 ${tierClass} bg-black/60 sm:backdrop-blur-sm pointer-events-auto`}
                onClick={(e) => {
                    e.stopPropagation();
                    onClose();
                }}
                onMouseDown={(e) => e.stopPropagation()}
                aria-hidden="true"
            />
            <div
                ref={panelRef}
                className={`fixed top-0 right-0 bottom-0 ${panelTierClass} w-full sm:max-w-md bg-white dark:bg-zinc-900 shadow-2xl flex flex-col animate-in slide-in-from-right duration-300 pointer-events-auto`}
                role="dialog"
                aria-modal="true"
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
            >
                {/* Header — Phase 3 §9b: the stream is spelled out, not just "SC"/"MV" */}
                <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-zinc-800 flex-shrink-0">
                    <div>
                        <p className="text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-widest">
                            {CHARGE_FULL_NAME[chargeType]} · {getFullMonthYear(period.dueDate)}
                        </p>
                        <h2 className="text-lg font-black text-slate-900 dark:text-white">
                            Quick Payment
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                            {unitName} · Due {formatDateShort(period.dueDate)}
                        </p>
                    </div>
                    <button
                        onClick={onClose}
                        className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-zinc-800 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white transition-colors"
                        aria-label="Close panel"
                    >
                        <XIcon className="w-4 h-4" />
                    </button>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto p-5 space-y-5">
                    {/* ── 1. Status-first summary (Chunk 4, interaction audit D20) ──
                        Everything the user needs to RESOLVE this period at a glance:
                        current status, demanded / paid / outstanding, payment date
                        and receipt — no scrolling to learn where things stand. ── */}
                    <div className={`p-4 rounded-lg border ${meta.bg}`}>
                        <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">
                                Current Status
                            </p>
                            <span className={`text-2xs font-black px-2 py-0.5 rounded-full uppercase tracking-wide ${meta.label} bg-white/60 dark:bg-black/20`}>
                                {meta.name}
                            </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 mt-3">
                            <div>
                                <p className="text-3xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-wide">Demanded</p>
                                <p className="text-sm font-black text-slate-900 dark:text-white">{formatNairaCompact(period.amount)}</p>
                            </div>
                            <div>
                                <p className="text-3xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-wide">Paid</p>
                                <p className="text-sm font-black text-emerald-700 dark:text-emerald-400">{banked > 0 ? formatNairaCompact(banked) : '—'}</p>
                            </div>
                            <div>
                                <p className="text-3xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-wide">Outstanding</p>
                                <p className="text-sm font-black text-slate-900 dark:text-white">{remaining > 0 ? formatNairaCompact(remaining) : <span className="text-slate-400 dark:text-zinc-500">Settled</span>}</p>
                            </div>
                        </div>
                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-3 leading-relaxed">
                            {meta.description}
                        </p>
                        <div className="flex items-center flex-wrap gap-x-4 gap-y-1 pt-2 mt-1 border-t border-slate-200/60 dark:border-zinc-700/60">
                            <span className="text-2xs text-slate-500 dark:text-zinc-400">
                                <span className="font-bold uppercase tracking-wide">Payment date:</span> {period.paidDate ? formatDateShort(period.paidDate) : '—'}
                            </span>
                            <span className="text-2xs text-slate-500 dark:text-zinc-400">
                                <span className="font-bold uppercase tracking-wide">Receipt:</span> {period.receiptNumber || 'None issued yet'}
                            </span>
                        </div>
                    </div>

                    {/* ── 2. Actions — valid for the record's CURRENT state (Chunk 4) ── */}
                    {!isSettled && (
                        <div>
                            <p className="text-xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-2">
                                Record Payment Status
                            </p>
                            <div className="grid grid-cols-3 gap-2">
                                {(['paid', 'late', 'outstanding'] as const).map(s => {
                                    const colorClass =
                                        s === 'paid' ? 'bg-emerald-500' :
                                        s === 'late' ? 'bg-amber-500' :
                                        'bg-red-500';
                                    const labelName =
                                        s === 'paid' ? 'Paid On Time' :
                                        s === 'late' ? 'Paid Late' :
                                        'Record Outstanding';
                                    return (
                                        <button
                                            key={s}
                                            onClick={() => onStatusChange(s)}
                                            disabled={issuing}
                                            title={issuing ? 'Issuing receipt — one moment…' : undefined}
                                            className={`px-3 py-3 rounded-lg text-xs font-black uppercase tracking-wider transition-all border-2 disabled:opacity-60 disabled:cursor-wait ${
                                                s === 'outstanding'
                                                    ? `text-white border-transparent shadow-md ${colorClass}`
                                                    : `text-white border-transparent shadow-md hover:opacity-90 ${colorClass}`
                                            }`}
                                        >
                                            {labelName}
                                        </button>
                                    );
                                })}
                            </div>
                            <p className="text-2xs text-slate-400 mt-2 italic">
                                Recording a status stores a demand record for this period — from then on it counts toward the balance.
                            </p>
                        </div>
                    )}

                    {/* Receipt action — the most common follow-up on a settled
                        period, now right under the summary (was the LAST block,
                        below the entire history and policy sections). */}
                    {isSettled && (
                        <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800/40">
                            <div className="flex items-start gap-3">
                                <div className="p-1.5 bg-emerald-600 text-white rounded-lg flex-shrink-0">
                                    <CheckCircleIcon className="w-4 h-4" />
                                </div>
                                <div className="flex-1">
                                    <p className="text-sm font-bold text-emerald-800 dark:text-emerald-300">
                                        Payment Recorded{period.paidOnTime === false ? ' (Late)' : period.status === 'advance_paid' ? ' (Advance)' : ''}
                                    </p>
                                    <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-0.5">
                                        {period.receiptNumber
                                            ? `Receipt ${period.receiptNumber} already issued for this ${chargeType} payment.`
                                            : `Generate an itemized receipt for this ${chargeType} payment.`}
                                    </p>
                                    <button
                                        onClick={onGenerateReceipt}
                                        className={`mt-3 inline-flex items-center gap-2 px-4 py-2 text-white text-xs font-bold rounded-lg shadow-sm transition-colors ${
                                            period.receiptNumber
                                                ? 'bg-slate-600 hover:bg-slate-700'
                                                : 'bg-emerald-600 hover:bg-emerald-700'
                                        }`}
                                    >
                                        <DownloadIcon className="w-3.5 h-3.5" />
                                        {period.receiptNumber ? 'View Issued Receipt' : 'Generate Receipt'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Change Status — the EXPLICIT correction flow (Chunk 4).
                        Only shown for recorded payments (paid/late); advance
                        periods are excluded because a correction would have to
                        move the whole covered range, not one cycle. The panel
                        states the consequence, captures a reason for material
                        changes, and the correction is written to the activity
                        log — the ledger stays authoritative. */}
                    {isRecordedPayment && (
                        <div>
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => { setCorrectionTarget(correctionTarget ? null : targets[0]?.status || null); setCorrectionReason(''); }}
                            >
                                {correctionTarget ? 'Cancel status correction' : 'Change Status'}
                            </Button>
                            {correctionTarget && (
                                <div className="mt-2 p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/60 border border-slate-200 dark:border-zinc-700/60 space-y-3">
                                    <p className="text-2xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                                        <span className="font-bold">Correction:</span> {CHARGE_FULL_NAME[chargeType]} · {getFullMonthYear(period.dueDate)} — from{' '}
                                        <span className="font-black">{meta.name}</span> to{' '}
                                        <span className="font-black">{activeTarget?.verb.toLowerCase() || correctionTarget}</span>.
                                        {' '}The underlying ledger stays authoritative and this correction is logged.
                                    </p>
                                    <div className="space-y-1.5">
                                        {targets.map(t => (
                                            <Button
                                                key={t.status}
                                                size="sm"
                                                variant={correctionTarget === t.status ? 'primary' : 'secondary'}
                                                fullWidth
                                                onClick={() => setCorrectionTarget(t.status)}
                                                className="!justify-start text-left h-auto py-2"
                                            >
                                                <span className="block text-left min-w-0">
                                                    <span className="block font-bold text-xs">{t.verb}</span>
                                                    <span className="block text-2xs font-normal opacity-80 leading-relaxed">{t.note}</span>
                                                </span>
                                            </Button>
                                        ))}
                                    </div>
                                    <Textarea
                                        label={reasonRequired ? 'Reason for correction (required)' : 'Reason (optional)'}
                                        value={correctionReason}
                                        onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setCorrectionReason(e.target.value)}
                                        rows={2}
                                        placeholder={reasonRequired
                                            ? 'e.g. Payment was recorded against the wrong month'
                                            : 'Why is this status changing?'}
                                        hint="Material corrections to a recorded payment keep a reason in the activity log."
                                        textareaClassName="bg-white dark:bg-zinc-800"
                                    />
                                    <div className="flex items-center justify-end gap-2">
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            onClick={() => { setCorrectionTarget(null); setCorrectionReason(''); }}
                                        >
                                            Cancel
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="primary"
                                            disabled={(reasonRequired && !correctionReason.trim()) || issuing}
                                            onClick={applyCorrection}
                                            title={reasonRequired && !correctionReason.trim() ? 'A reason is required for this correction' : undefined}
                                        >
                                            {activeTarget ? `Apply — ${activeTarget.verb}` : 'Apply correction'}
                                        </Button>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Advance-period note — per-period corrections would have to
                        move the whole covered range; the ledger stays the source
                        of truth for advance settlements. */}
                    {period.status === 'advance_paid' && (
                        <p className="text-2xs text-slate-400 italic leading-relaxed">
                            This cycle is part of an advance payment covering several periods — adjust it through the payment ledger, not a per-period status change.
                        </p>
                    )}

                    {/* ── Historical Pill Strip (month-labeled) ───────────── */}
                    {allPeriods.length > 0 && (
                        <div>
                            <p className="text-xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-2">
                                Payment History · {allPeriods.length} period{allPeriods.length === 1 ? '' : 's'}
                            </p>
                            <div className="flex flex-wrap items-start gap-x-1 gap-y-1.5 p-2 bg-slate-50 dark:bg-zinc-800/60 rounded-lg border border-slate-100 dark:border-zinc-700/60">
                                {allPeriods.map(p => {
                                    const m = getStatusMeta(p);
                                    const isActive = p.index === period.index;
                                    return (
                                        <button
                                            key={p.index}
                                            onClick={() => onPeriodSelect(p)}
                                            title={`${getFullMonthYear(p.dueDate)} — ${m.name}`}
                                            className="flex flex-col items-center gap-0.5 group/pill"
                                        >
                                            <span className={`h-2 w-7 rounded-full ${m.pill} transition-all cursor-pointer ${
                                                isActive
                                                    ? 'ring-2 ring-offset-1 ring-offset-white dark:ring-offset-zinc-800 ring-slate-400 scale-110'
                                                    : 'opacity-80 group-hover/pill:opacity-100 group-hover/pill:scale-105'
                                            }`} />
                                            <span className={`text-3xs font-bold leading-none ${isActive ? 'text-slate-700 dark:text-zinc-200' : 'text-slate-400 dark:text-zinc-500'}`}>
                                                {pillMonthLabel(p.dueDate)}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* ── Source record (Phase 3, brief §9d) — the fields that back
                        this pill, in one place: charge type · demand record ·
                        demanded · paid · outstanding · due date · payment date ·
                        receipt. Read-only presentation of the same period the
                        strip was built from — no new query, no new money. ── */}
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/60 border border-slate-100 dark:border-zinc-700/60">
                        <div className="flex items-center justify-between gap-2 mb-2">
                            <p className="text-xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">
                                Source Record
                            </p>
                            <span
                                className={`text-2xs font-black px-2 py-0.5 rounded-full uppercase tracking-wide ${
                                    period.hasDemandRecord
                                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                                        : 'bg-slate-100 text-slate-500 dark:bg-zinc-700 dark:text-zinc-400'
                                }`}
                                title={period.hasDemandRecord
                                    ? 'A stored demand entry (or a payment matched to this window) backs this period.'
                                    : 'No stored demand entry — this period is derived from the lease calendar only and is never counted as overdue.'}
                            >
                                {period.hasDemandRecord ? 'Demand recorded' : 'No demand record'}
                            </span>
                        </div>
                        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                            <SourceField label="Charge type" value={CHARGE_FULL_NAME[chargeType]} />
                            <SourceField label="Demand record" value={period.hasDemandRecord ? 'Stored entry' : 'None — calendar-derived'} />
                            <SourceField label="Demanded" value={formatNairaFull(period.amount)} />
                            <SourceField label="Due date" value={formatDateShort(period.dueDate) || '—'} />
                            <SourceField label="Paid" value={period.paidAmount > 0 ? formatNairaFull(period.paidAmount) : '—'} />
                            <SourceField label="Outstanding" value={remaining > 0 ? formatNairaFull(remaining) : '—'} />
                            <SourceField label="Payment date" value={period.paidDate ? formatDateShort(period.paidDate) : '—'} />
                            <SourceField label="Window closes" value={formatDateShort(period.windowEnd)} />
                            <SourceField label="Receipt" value={period.receiptNumber || 'None issued yet'} />
                        </dl>
                        {!period.hasDemandRecord && (
                            <p className="text-2xs text-slate-400 mt-2 italic">
                                Recording a payment status above stores a demand record — from then on this period counts toward the balance.
                            </p>
                        )}
                    </div>

                    {/* ── Partial Payment — banked amount + remainder, optional by firm policy ── */}
                    {allowPartial && remaining > 0 && (
                        <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40">
                            <p className="text-xs font-bold text-amber-700 dark:text-amber-300 uppercase tracking-wider mb-1">
                                Partial Payment
                            </p>
                            {banked > 0 ? (
                                <p className="text-2xs text-slate-500 dark:text-zinc-400 mb-2">
                                    {formatNairaCompact(banked)} already banked on this cycle — {formatNairaFull(remaining)} remaining.
                                    A top-up that completes the cycle settles it and issues the receipt.
                                </p>
                            ) : (
                                <p className="text-2xs text-slate-500 dark:text-zinc-400 mb-2">
                                    Resident paid part of the charge? Bank the amount — the cycle stays amber
                                    until the remainder arrives, and the outstanding balance only counts what is truly owed.
                                </p>
                            )}
                            <div className="flex items-center gap-2">
                                <div className="flex-1">
                                    <label htmlFor="partial-amount" className="text-2xs font-bold text-slate-400 uppercase tracking-wide">Amount (₦)</label>
                                    <input
                                        id="partial-amount"
                                        type="number"
                                        min={1}
                                        max={remaining}
                                        inputMode="numeric"
                                        value={partialAmount}
                                        onChange={(e) => setPartialAmount(e.target.value)}
                                        placeholder={String(remaining)}
                                        className="w-full mt-0.5 px-3 py-2 text-sm font-bold text-slate-900 dark:text-white bg-white dark:bg-zinc-800 border border-amber-200 dark:border-amber-800/60 rounded-lg focus:ring-2 focus:ring-amber-400 focus:border-transparent outline-none"
                                    />
                                </div>
                                <button
                                    onClick={() => {
                                        const parsed = Math.round(Number(partialAmount));
                                        if (!parsed || parsed <= 0) return;
                                        const applied = Math.min(parsed, remaining);
                                        onPartialPayment(applied);
                                        setPartialAmount('');
                                    }}
                                    disabled={!Number(partialAmount) || Number(partialAmount) <= 0 || issuing}
                                    className="mt-4 px-4 py-2.5 h-9 text-white dark:text-zinc-900 text-xs font-bold rounded-lg bg-amber-500 hover:bg-amber-600 shadow-sm transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                    Bank {formatNairaCompact(Math.min(Number(partialAmount) || 0, remaining) || 0)}
                                </button>
                            </div>
                        </div>
                    )}

                    {/* ── Late Payment Policy — the fine for default, surfaced ── */}
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/60 border border-slate-100 dark:border-zinc-700/60">
                        <div className="flex items-center justify-between">
                            <p className="text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">
                                Late Payment Policy
                            </p>
                            <span className={`text-2xs font-black px-2 py-0.5 rounded-full ${latePenaltyRate > 0 ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300' : 'bg-slate-100 text-slate-400 dark:bg-zinc-700 dark:text-zinc-500'}`}>
                                {latePenaltyRate > 0 ? `${latePenaltyRate}% fine` : 'no fine set'}
                            </span>
                        </div>
                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">
                            {latePenaltyRate > 0 ? (
                                <>
                                    {fineableCycles > 0
                                        ? `${fineableCycles} defaulting cycle${fineableCycles === 1 ? '' : 's'} on this stream — ${formatNairaFull(lateFineTotal)} in fines accrue at ${latePenaltyRate}% per cycle, collected at settlement.`
                                        : `A ${formatNairaFull(lateFinePerCycle)} fine applies to each cycle that defaults (settled late or left overdue). Nothing accrues yet — this stream is clean.`}
                                    {' Configure the rate in Automation → Billing Policies.'}
                                </>
                            ) : (
                                'No late fee configured — set a rate in Automation → Billing Policies if persistent late payers should carry the fine for default.'
                            )}
                        </p>
                    </div>

                    {/* ── Advance Payment — N cycles from this period, ONE receipt.
                        State-valid (Chunk 4): only for UNSETTLED cycles — an
                        advance on an already-paid cycle would double-settle it. ── */}
                    {!isSettled && (
                    <div className="p-4 rounded-lg bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800/40">
                        <p className="text-xs font-bold text-blue-700 dark:text-blue-300 uppercase tracking-wider mb-1">
                            Advance Payment
                        </p>
                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mb-3">
                            Resident paid ahead? One payment covers {cadenceMonths === 1 ? 'months' : 'cycles'} from
                            this period — a single receipt is issued for the whole range.
                        </p>
                        <div className="flex items-center justify-between mb-3">
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => setAdvanceCycles(c => Math.max(1, c - 1))}
                                    disabled={advanceCycles <= 1}
                                    aria-label="Fewer cycles"
                                    className="w-8 h-8 rounded-lg bg-white dark:bg-zinc-800 border border-blue-200 dark:border-blue-800/60 text-blue-600 dark:text-blue-300 font-black text-sm disabled:opacity-40 disabled:cursor-not-allowed hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors"
                                >
                                    −
                                </button>
                                <span className="min-w-16 text-center">
                                    <span className="block text-lg font-black text-blue-700 dark:text-blue-300 leading-none">{advanceCycles}</span>
                                    <span className="block text-3xs font-bold text-slate-400 uppercase tracking-wide mt-0.5">
                                        {cadenceMonths === 1 ? (advanceCycles === 1 ? 'month' : 'months') : (advanceCycles === 1 ? 'cycle' : 'cycles')}
                                    </span>
                                </span>
                                <button
                                    onClick={() => setAdvanceCycles(c => Math.min(12, c + 1))}
                                    disabled={advanceCycles >= 12}
                                    aria-label="More cycles"
                                    className="w-8 h-8 rounded-lg bg-white dark:bg-zinc-800 border border-blue-200 dark:border-blue-800/60 text-blue-600 dark:text-blue-300 font-black text-sm disabled:opacity-40 disabled:cursor-not-allowed hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors"
                                >
                                    +
                                </button>
                            </div>
                            <div className="text-right">
                                <p className="text-2xs font-bold text-slate-400 uppercase tracking-wide">Covers</p>
                                <p className="text-xs font-black text-blue-700 dark:text-blue-300">
                                    {advanceCoverageLabel(period.dueDate, advanceCycles, cadenceMonths).label}
                                </p>
                                <p className="text-2xs font-bold text-slate-500 dark:text-zinc-400 mt-0.5">
                                    {formatNairaFull(perPeriodAmount * advanceCycles)} total
                                </p>
                            </div>
                        </div>
                        <button
                            onClick={() => onAdvancePayment(advanceCycles)}
                            disabled={issuing}
                            className="w-full px-4 py-2.5 text-white text-xs font-bold rounded-lg bg-blue-500 hover:bg-blue-600 shadow-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-wait"
                        >
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-200" />
                            {issuing ? 'Issuing receipt — one moment…' : `Log Advance Payment · ${advanceCycles} ${cadenceMonths === 1 ? (advanceCycles === 1 ? 'month' : 'months') : (advanceCycles === 1 ? 'cycle' : 'cycles')}`}
                        </button>
                    </div>
                    )}
                </div>
            </div>
        </>
    );
};

// ─── Status Pill (month-labeled, portal tooltip) ────────────────────────────
// Each pill now says its month out loud (Jan, Feb...; Jan'26 carries the
// year) — the old color-only dashes forced users to hover to learn anything.
// `interactive` false (RENT row) renders a non-button: rent is recorded via
// Collect Rent, not this drawer.
interface StatusPillProps {
    period: TimelinePeriod;
    chargeType: 'SC' | 'MV' | 'RENT';
    onClick?: () => void;
}

const StatusPill: React.FC<StatusPillProps> = ({ period, chargeType, onClick }) => {
    const [hovered, setHovered] = useState(false);
    const meta = getStatusMeta(period);
    const pillRef = useRef<HTMLButtonElement>(null);

    const inner = (
        <>
            <motion.span
                initial={{ scaleX: 0, opacity: 0 }}
                animate={{ scaleX: 1, opacity: 1 }}
                transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }}
                className={`block h-2 w-7 rounded-full ${meta.pill} ${meta.hover} transition-all origin-left ${onClick ? 'cursor-pointer' : ''} ${onClick ? 'group-hover:scale-110' : ''}`}
            />
            <span className="text-3xs font-bold leading-none text-slate-400 dark:text-zinc-500 group-hover:text-slate-600 dark:group-hover:text-zinc-300 transition-colors">
                {pillMonthLabel(period.dueDate)}
            </span>
        </>
    );

    const sharedHandlers = {
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
    };

    return (
        <div className="relative inline-flex flex-col items-center gap-0.5 group" {...sharedHandlers}>
            {onClick ? (
                <motion.button
                    ref={pillRef as React.RefObject<HTMLButtonElement>}
                    onClick={(e) => { e.stopPropagation(); onClick(); }}
                    className="block"
                    aria-label={`${meta.name} — ${getFullMonthYear(period.dueDate)}`}
                >
                    {inner}
                </motion.button>
            ) : (
                <span
                    ref={pillRef as React.RefObject<HTMLSpanElement>}
                    className="block"
                    aria-label={`${meta.name} — ${getFullMonthYear(period.dueDate)}`}
                >
                    {inner}
                </span>
            )}
            {hovered && pillRef.current && (
                <PillTooltip period={period} chargeType={chargeType} targetRef={pillRef} />
            )}
        </div>
    );
};

// ─── Timeline Status Chip (collapsed cards) ─────────────────────────────────
// Replaces the color-only 8×28px dash: the unit's billing state in WORDS.
//   emerald "SC CLEAR" / amber "SC DUE" / red "SC 3 MO OVERDUE" / slate "SC NO RECORD"
// Tooltip carries the amount + month. Same chip vocabulary as every other
// badge in the units tab (text-3xs font-black uppercase rounded-full).
// Phase 3 (brief §9b/§9c): the chip stays compact; its tooltip spells the
// stream out ("Service Charge (SC)") and says how many periods carry no
// demand record — those are never part of the OVERDUE count.
interface TimelineStatusChipProps {
    chargeLabel: string;                    // "SC" | "RENT" | "MV" etc.
    summary: TimelineSummary;
    onClick?: () => void;
    chargeType: 'SC' | 'MV' | 'RENT';
}

const TimelineStatusChip: React.FC<TimelineStatusChipProps> = ({ chargeLabel, summary, onClick, chargeType }) => {
    const fullName = CHARGE_FULL_NAME[chargeType];
    const noRecordNote = summary.unrecordedCount > 0
        ? ` · ${summary.unrecordedCount} period${summary.unrecordedCount > 1 ? 's' : ''} with no demand record (not counted)`
        : '';
    let cls: string;
    let text: string;
    let title: string;

    if (summary.state === 'overdue') {
        cls = 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400';
        const count = summary.overdueCount + summary.dueCount;
        text = `${chargeLabel} ${count > 1 ? `${count} MO ` : ''}OVERDUE`;
        const cur = summary.currentPeriod;
        title = `${fullName}: ${count} month${count > 1 ? 's' : ''} unsettled — ${formatNairaFull(summary.outstandingTotal)} outstanding${cur ? ` · oldest ${monthLabel(cur.dueDate)}` : ''}${noRecordNote}. Click to open payment drawer.`;
    } else if (summary.state === 'due') {
        cls = 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400';
        text = `${chargeLabel} DUE`;
        const cur = summary.currentPeriod;
        const partial = cur && cur.paidAmount > 0 ? ` (${formatNairaCompact(cur.paidAmount)} paid)` : '';
        title = `${fullName}: ${formatNairaFull(summary.outstandingTotal)} due for ${cur ? monthLabel(cur.dueDate) : 'current cycle'}${partial}${noRecordNote}. Click to open payment drawer.`;
    } else if (summary.state === 'clear' && summary.unrecordedCount > 0) {
        // Phase 3 (brief §9c): nothing is owed, but some periods have no
        // demand record — "no record" (neutral), never a "CLEAR" claim.
        cls = 'bg-slate-100 text-slate-600 dark:bg-zinc-700 dark:text-zinc-300';
        text = `${chargeLabel} NO RECORD`;
        title = `${fullName}: no demand record for ${summary.unrecordedCount} period${summary.unrecordedCount > 1 ? 's' : ''} — nothing is counted as overdue${summary.settledThrough ? ` · settled through ${summary.settledThrough}` : ''}.${onClick ? ' Click to open payment drawer.' : ''}`;
    } else if (summary.state === 'clear') {
        cls = 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400';
        text = `${chargeLabel} CLEAR`;
        title = `${fullName}: settled through ${summary.settledThrough || 'latest period'}${summary.nextDueDate ? ` · next charge ${summary.nextDueDate}` : ''}.`;
    } else {
        return null; // nothing tracked (no lease/amount) — render nothing
    }

    const body = (
        <span className={`inline-flex items-center gap-0.5 text-3xs font-black px-1.5 py-0.5 rounded-full uppercase tracking-wide whitespace-nowrap ${cls}`} title={title}>
            {summary.state === 'overdue' && <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />}
            {text}
        </span>
    );

    if (!onClick) return body;
    return (
        <button onClick={(e) => { e.stopPropagation(); onClick(); }} aria-label={title} className="inline-flex">
            {body}
        </button>
    );
};

// ─── Legend (expanded view) ─────────────────────────────────────────────────
// Phase 3 (brief §9c): red is reserved for a RECORDED demand past due; a
// closed window with no demand record is the slate "No record" pill.
const TimelineLegend: React.FC = () => (
    <div className="flex items-center gap-3 flex-wrap text-3xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-wide">
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" /> Paid</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500" /> Due / Paid Late</span>
        <span className="inline-flex items-center gap-1" title="A recorded demand whose window has closed unpaid"><span className="w-2 h-2 rounded-full bg-red-500" /> Overdue</span>
        <span className="inline-flex items-center gap-1" title="Window closed with no demand record — missing information, never counted as overdue"><span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-zinc-600" /> No record</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-500" /> Advance</span>
    </div>
);

// ─── Main Component ─────────────────────────────────────────────────────────
interface ServiceChargeBarsProps {
    /** The unit (Property) to render the timeline for. */
    unit: Property;
    /** Called when period status changes, with the updated rentalDetails. */
    onUpdate: (updatedRentalDetails: Property['rentalDetails']) => void;
    /** Callback to generate a receipt for a paid period. */
    /** When true (expanded card), shows the full month-labeled history.
     *  When false (collapsed card), shows readable status chips. */
    expanded?: boolean;
    /** Render the RENT row/chip (rent timeline from rentPaymentHistory).
     *  Pass false for "Management Only (No Rent)" properties. Default true. */
    includeRent?: boolean;
    /** Opens Collect Rent for this unit — the input path for rent money. */
    onCollectRent?: () => void;
    /** Interaction audit (Chunk 3/D13, 2026-12-19): true when mounted inside
     *  the unit detail drawer — the Quick Payment Drawer then stacks on the
     *  nestedDrawer rung (4700/4701) instead of sharing the host drawer's
     *  drawer rung (4500/4501) and relying on DOM order. */
    nestedInDrawer?: boolean;
}

export const ServiceChargeBars: React.FC<ServiceChargeBarsProps> = ({
    unit, onUpdate, expanded = false, includeRent = true, onCollectRent, nestedInDrawer = false,
}) => {
    const [drawerOpen, setDrawerOpen] = useState(false);
    const [selectedPeriod, setSelectedPeriod] = useState<TimelinePeriod | null>(null);
    const [selectedChargeType, setSelectedChargeType] = useState<'SC' | 'MV'>('SC');
    const [receiptModalOpen, setReceiptModalOpen] = useState(false);

    // Convex mutations + context for zero-touch receipt automation.
    // P0 (2026-12-19): ONE authoritative backend issuance — receipts.issueReceipt
    // mints the number server-side, checks idempotency + active-receipt guards,
    // stamps the period rows, delivers the portal message and writes the audit
    // trail in ONE transaction. Email stays a best-effort client step.
    const { coreState } = useCoreState();
    const { currentUser, bearerToken } = useAuth();
    const { addToast } = useUI();
    const issueReceipt = useMutation(api.receipts.issueReceipt);
    const sendEmail = useAction(api.communications.sendEmail);
    // Interaction audit (Chunk 4): the correction audit trail still writes
    // its own activity row (before/after + reason) — receipt logging itself
    // moved into the authoritative backend issuance transaction (P0).
    const logAutomation = useMutation(api.sentry.logAutomation);
    // Double-click / rapid-tap lock: the backend is the authoritative guard;
    // this only avoids the confusing second toast while the first is in flight.
    const issuingRef = useRef(false);
    const [receiptIssuing, setReceiptIssuing] = useState(false);

    const rental = (unit.rentalDetails || unit) as Property['rentalDetails'];
    const leaseStart = rental?.leaseStart || '';
    const leaseEnd = rental?.leaseEnd;
    const rentFrequency = rental?.rentFrequency;

    // Property-level minimum vend config
    const mvEnabled = (unit as any).minimumVendEnabled || false;
    const mvAmount = Number((unit as any).minimumVendAmount || 0);
    // Phase 3 (brief §9b): spelled out — "Minimum Vend (MV)" — unless the unit carries its own label.
    const mvLabel = (unit as any).minimumVendLabel || 'Minimum Vend';

    // SC money — unified resolution (Item 2): a defined 0 renders no SC row.
    const scAmount = resolveServiceChargeAmount({ unit, rental: unit.rentalDetails });

    // ── The three timelines — one engine, one clock ──
    // SC: engine resolves cadence (monthly unless the lease explicitly set
    // serviceChargeFrequency) + merges stored scPeriods overrides by dueDate.
    const { periods: scPeriods, cadence: scCadence, summary: scSummary } = useMemo(
        () => serviceChargeTimeline({ unit, rental }),
        [unit, rental],
    );

    // MV: minimum vend is a MONTHLY charge — same monthly grid as SC.
    // It used to step at the RENT frequency (annual by default → ONE MV
    // pill a year, 'not tracking the same way service charge tracks').
    // Stored mvPeriods rows still merge by DUE DATE, so legacy annual-step
    // marks land on their own month of the monthly grid.
    // Phase 3 (brief §9c): MV is a demand ledger like SC — `requireDemandRecord`
    // keeps an undemanded past window neutral ("No record"), never red.
    const mvPeriods = useMemo(() => buildTimeline({
        leaseStart, leaseEnd,
        cadence: {
            months: 1,
            perPeriodAmount: mvAmount,
            frequency: 'Monthly', explicit: false,
        },
        stored: (rental as any)?.mvPeriods,
        requireDemandRecord: true,
    }), [leaseStart, leaseEnd, mvAmount, (rental as any)?.mvPeriods]);
    const mvSummary = useMemo(() => summarizeTimeline(mvPeriods), [mvPeriods]);

    // RENT: rent-frequency cadence, settled by recorded rentPaymentHistory rows.
    const rentPeriods = useMemo(() => includeRent ? buildRentTimeline({
        leaseStart, leaseEnd,
        rentFrequency,
        rentAmount: Number(rental?.rentAmount) || 0,
        payments: (unit as any).rentPaymentHistory || [],
    }) : [], [includeRent, leaseStart, leaseEnd, rentFrequency, rental?.rentAmount, (unit as any).rentPaymentHistory]);
    const rentSummary = useMemo(() => summarizeTimeline(rentPeriods), [rentPeriods]);

    // FIRM BILLING POLICIES (Automation → Billing Policies):
    // - allowPartialPayments: partial payments are possible but OPTIONAL —
    //   "not all people may subscribe to because it could build a bad
    //   relationship... but it may be a thing that some people may accept"
    //   (user, 2026-09-12). Defaults ON so the possibility exists from the
    //   onset; managers who dislike the practice switch it off.
    // - latePenaltyRate: the fine for default on payment, % per cycle.
    const allowPartialPayments = (coreState?.firmDetails as any)?.automationSettings?.allowPartialPayments !== false;
    const firmLatePenaltyRate = Number((coreState?.firmDetails as any)?.automationSettings?.latePenaltyRate) || 0;

    const handleBarClick = useCallback((period: TimelinePeriod, chargeType: 'SC' | 'MV') => {
        setSelectedPeriod(period);
        setSelectedChargeType(chargeType);
        setDrawerOpen(true);
    }, []);

    // ── Zero-Touch Receipt Automation — ONE authoritative backend issuance ──
    // P0 financial-integrity round (2026-12-19): the previous pipeline minted
    // `RC-{Date.now()}-idx` client-side, delivered the portal message FIRST
    // and persisted afterwards — a second click (or stale state, or a slow
    // network) minted a SECOND number and delivered a second receipt (the
    // Peter Furlong incident: RC-520152-4 + RC-537025-4, both January 2026).
    // Now: receipts.issueReceipt mints the number from a per-firm financial
    // counter, refuses/replays duplicates, stamps the periods, delivers the
    // portal message and audits — all in ONE transaction. This wrapper only
    // renders the returned number, syncs it into local state and runs the
    // best-effort resident email.
    const issueReceiptFor = useCallback(async (
        period: TimelinePeriod,
        chargeType: 'SC' | 'MV',
        periodsKey: 'scPeriods' | 'mvPeriods',
        baseRental: Property['rentalDetails'],
        coverage?: { cycles: number; label: string; unit: string; indexes: number[] },
    ) => {
        if (issuingRef.current) return; // in-flight lock (backend remains the authority)
        issuingRef.current = true;
        setReceiptIssuing(true);
        const chargeTypeLabel = chargeType === 'SC' ? 'Service Charge' : 'Minimum Vend';
        const billingPeriod = coverage
            ? coverage.label
            : (() => {
                try { return new Date(period.dueDate).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }); }
                catch { return `Period ${period.index}`; }
            })();
        const tenantName = rental?.tenantName || 'Resident';
        try {
            const firmId = coreState?.firmDetails?.id || currentUser?.firmId || '';
            const settlementMethod = period.paidOnTime === false ? 'Paid Late' :
                                      coverage ? `Advance Payment (${coverage.cycles} ${coverage.unit})` :
                                      period.isAdvance ? 'Advance Payment' : 'Paid On Time';
            const paymentDate = period.paidDate || lagosToday();
            const result: any = await issueReceipt({
                firmId,
                sessionToken: bearerToken ?? undefined,
                userEmail: currentUser?.email,
                propertyId: unit.id,
                unitId: unit.id,
                unitName: rental?.unitName || unit.description || 'Unit',
                chargeType,
                periodIndexes: coverage ? coverage.indexes : [period.index],
                anchorIndex: period.index,
                amount: period.amount,
                billingPeriod,
                settlementMethod,
                paymentDate,
                tenantName,
                tenantEmail: (rental?.tenantEmail || '').trim() || undefined,
                channel: 'auto',
            });
            const receiptNumber: string = result.receiptNumber;

            // Local-state sync of the SERVER-RETURNED number (immediate UI;
            // the backend already stamped the stored rows). An ADVANCE receipt
            // stamps every covered cycle's row.
            const currentPeriods = ((baseRental as any)?.[periodsKey] as any[]) || [];
            let updatedPeriods = currentPeriods;
            if (coverage) {
                for (const idx of coverage.indexes) {
                    updatedPeriods = upsertReceiptNumber(updatedPeriods, idx, receiptNumber);
                }
            } else {
                updatedPeriods = upsertReceiptNumber(currentPeriods, period.index, receiptNumber);
            }
            onUpdate({ ...baseRental!, [periodsKey]: updatedPeriods } as Property['rentalDetails']);
            setSelectedPeriod(prev => (prev && prev.index === period.index ? { ...prev, receiptNumber } : prev));

            // Best-effort resident email — SECONDARY, never affects receipt
            // state. PDF failure degrades to a plain email; email failure
            // never blocks the (already committed) receipt.
            let emailedTo: string | null = null;
            const tenantEmail = (rental?.tenantEmail || '').trim();
            if (tenantEmail) {
                const firmLegalName = formatFirmLegalName({
                    name: coreState?.firmDetails?.name,
                    legalEntityType: (coreState?.firmDetails as any)?.legalEntityType,
                    legalEntityCustom: (coreState?.firmDetails as any)?.legalEntityCustom,
                });
                const signerBlock = formatSignerBlock({
                    userName: currentUser?.name,
                    professionalTitle: (currentUser as any)?.professionalTitle,
                    titleCustom: (currentUser as any)?.titleCustom,
                    firmLegalName,
                });
                let attachment: { name: string; contentBase64: string } | undefined;
                try {
                    attachment = {
                        name: receiptPdfFileName(receiptNumber),
                        contentBase64: buildReceiptPdfBase64({
                            firmName: coreState?.firmDetails?.name || 'PracticePro',
                            firmLegalName,
                            signerBlock,
                            receiptNumber,
                            tenantName,
                            unitName: rental?.unitName || unit.description || 'Unit',
                            chargeTypeLabel,
                            billingPeriod,
                            amountPaid: period.amount,
                            paymentDate,
                            settlementMethod,
                            coverageNote: coverage?.label,
                        }),
                    };
                } catch (pdfErr: any) {
                    console.warn('Receipt PDF generation failed — emailing without attachment:', pdfErr);
                }
                try {
                    const emailResult = await sendEmail({
                        to: tenantEmail,
                        toName: tenantName,
                        sessionToken: bearerToken ?? undefined,
                        subject: buildReceiptEmailSubject({ receiptNumber, chargeTypeLabel, billingPeriod }),
                        htmlContent: buildReceiptEmailHtml({
                            firmName: coreState?.firmDetails?.name || 'PracticePro',
                            firmLegalName,
                            signerBlock,
                            receiptNumber,
                            tenantName,
                            unitName: rental?.unitName || unit.description || 'Unit',
                            chargeTypeLabel,
                            billingPeriod,
                            amountPaid: period.amount,
                            paymentDate,
                            settlementMethod,
                            coverageNote: coverage?.label,
                            pdfAttached: !!attachment,
                            portalUrl: buildTenantPortalLoginUrl(tenantEmail),
                        }),
                        firmId,
                        senderName: coreState?.firmDetails?.name || 'PracticePro',
                        ...(attachment ? { attachment } : {}),
                    } as any);
                    if (emailResult?.success && !emailResult?.simulated) emailedTo = tenantEmail;
                    else console.warn('Receipt email not delivered:', emailResult?.error);
                } catch (emailErr: any) {
                    console.warn('Receipt email send failed (receipt was issued):', emailErr);
                }
            }

            addToast(
                result.duplicate
                    ? `Receipt ${receiptNumber} was already issued for ${billingPeriod} — no duplicate created.`
                    : `Receipt ${receiptNumber} issued to ${tenantName}'s portal${emailedTo ? ` + emailed to ${emailedTo}` : ''}.`,
                { type: 'success' },
            );
        } catch (err: any) {
            const msg = String(err?.message || err || '');
            const existing = msg.match(/RC-\d{1,10}-\d+/)?.[0];
            if (msg.includes('DUPLICATE_RECEIPT')) {
                // Another issuance already covered this payment — that is the
                // guard working, not a failure. No new document was created.
                addToast(`Receipt ${existing || ''} already covers ${billingPeriod} — no duplicate was created.`.replace('  ', ' '), { type: 'info' });
            } else {
                console.warn('Receipt issuance failed:', err);
                addToast('Payment logged, but the receipt could not be issued. Use "Generate Receipt" to retry — a retry can never create a duplicate.', { type: 'warning', duration: 8000 });
            }
        } finally {
            issuingRef.current = false;
            setReceiptIssuing(false);
        }
    }, [coreState, currentUser, rental, unit, issueReceipt, sendEmail, onUpdate, addToast, bearerToken]);

    const handleStatusChange = useCallback((newStatus: 'paid' | 'late' | 'outstanding' | 'advance_paid', opts?: { reason?: string; isCorrection?: boolean }) => {
        if (!selectedPeriod) return;
        const previousStatus = selectedPeriod.status;
        const periodsKey = selectedChargeType === 'SC' ? 'scPeriods' : 'mvPeriods';
        const currentPeriods = ((rental as any)?.[periodsKey] as any[]) || [];
        const updatedPeriods = [...currentPeriods];
        const existingIdx = updatedPeriods.findIndex(p => p.index === selectedPeriod.index);

        // paidOnTime reflects USER INTENT (Paid On Time → green, Paid Late →
        // orange) — never auto-override the explicit selection.
        let paidOnTime: boolean | undefined;
        const todayIso = lagosToday();
        if (newStatus === 'paid') paidOnTime = true;
        else if (newStatus === 'late') paidOnTime = false;
        else if (newStatus === 'advance_paid') paidOnTime = true;
        else paidOnTime = undefined;

        // The mark IS a demand record from this tick on (Phase 3, brief §9c).
        const updated: TimelinePeriod = { ...selectedPeriod, status: newStatus, paidOnTime, hasDemandRecord: true };
        // …but `hasDemandRecord` is an engine DERIVATION, not ledger state — the
        // stored row becomes a demand record by existing, so never persist it.
        const { hasDemandRecord: _derived, ...storedRow } = updated;
        void _derived;

        if (existingIdx >= 0) {
            updatedPeriods[existingIdx] = storedRow;
        } else {
            updatedPeriods.push(storedRow);
            updatedPeriods.sort((a, b) => a.index - b.index);
        }

        // ── Aggregate derived from the ENGINE over the full timeline ──
        // (the old code aggregated over stored rows only — marking period 5
        // of 12 paid reported "PAID_FULLY" for the unit). The stored
        // serviceChargeStatus / outstandingServiceChargeBalance are what the
        // tenant portal + messaging surfaces read, so keep them live.
        let aggregateStatus: 'PAID_FULLY' | 'PARTIALLY_PAID' | 'UNPAID' = 'UNPAID';
        let outstandingBalance: number | undefined;
        if (selectedChargeType === 'SC') {
            const mergedRental = { ...rental, scPeriods: updatedPeriods };
            const { summary } = serviceChargeTimeline({ unit, rental: mergedRental });
            if (summary.state === 'clear') aggregateStatus = 'PAID_FULLY';
            else if (summary.state === 'due' || summary.state === 'overdue') {
                aggregateStatus = scPeriods.some(p => p.status === 'paid' || p.status === 'advance_paid')
                    || updatedPeriods.some(p => p.status === 'paid' || p.status === 'advance_paid')
                    ? 'PARTIALLY_PAID' : 'UNPAID';
            }
            outstandingBalance = Math.round(summary.outstandingTotal);
        }

        const updatedRental = {
            ...rental,
            [periodsKey]: updatedPeriods,
            ...(selectedChargeType === 'SC' ? {
                serviceChargeStatus: aggregateStatus,
                outstandingServiceChargeBalance: outstandingBalance,
            } : {}),
        } as Property['rentalDetails'];
        onUpdate(updatedRental!);
        setSelectedPeriod(updated);

        // ── Correction audit trail (Chunk 4, interaction audit 2026-12-19) ──
        // A status change that ALTERS an already-recorded payment is logged
        // with before/after and the captured reason. Best-effort and ISOLATED:
        // a log failure must never undo or mask the correction itself (same
        // discipline as the receipt automation below). The ledger remains
        // authoritative — this row documents WHO changed WHAT and WHY; it is
        // not a second payment record.
        if (opts?.isCorrection) {
            const chargeTypeLabel = selectedChargeType === 'SC' ? 'Service Charge' : 'Minimum Vend';
            let billingPeriod = `period ${selectedPeriod.index}`;
            try { billingPeriod = new Date(selectedPeriod.dueDate).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }); } catch { /* index fallback */ }
            void (async () => {
                try {
                    await logAutomation({
                        firmId: coreState?.firmDetails?.id || currentUser?.firmId || '',
                        sessionToken: bearerToken ?? undefined,
                        unitId: unit.id,
                        messageType: 'custom',
                        channel: 'in-app',
                        recipient: rental?.tenantName || 'Resident',
                        direction: 'outbound',
                        senderName: currentUser?.name || 'Property Manager',
                        status: 'sent',
                        messagePreview: `Status correction: ${chargeTypeLabel} ${billingPeriod} — ${previousStatus} → ${newStatus}`,
                        messageContent: `Payment status corrected for ${chargeTypeLabel} ${billingPeriod} (${rental?.unitName || unit.description || 'Unit'}): ${previousStatus} → ${newStatus}.${opts.reason ? ` Reason: ${opts.reason}` : ' No reason captured.'} The ledger remains authoritative; no financial records were altered by this log entry.`,
                        userEmail: currentUser?.email,
                    } as any);
                    addToast(`${chargeTypeLabel} ${billingPeriod}: ${previousStatus} → ${newStatus}. Correction logged.`, { type: 'success' });
                } catch (logErr: any) {
                    console.warn('Status-correction audit log failed (correction itself persisted):', logErr);
                    addToast(`${chargeTypeLabel} ${billingPeriod}: ${previousStatus} → ${newStatus}. The correction saved — its audit log entry could not be written.`, { type: 'warning' });
                }
            })();
        }

        // ── ZERO-TOUCH RECEIPT AUTOMATION ──
        // baseRental carries this tick's mark + derived aggregates. The
        // backend is the duplicate authority: a repeated 'Paid' click with no
        // receipt number re-enters issuance and the idempotency key returns
        // the original receipt (or refuses) — never a second document.
        if ((newStatus === 'paid' || newStatus === 'late' || newStatus === 'advance_paid') && !updated.receiptNumber) {
            issueReceiptFor(updated, selectedChargeType, periodsKey, updatedRental);
        } else if ((newStatus === 'paid' || newStatus === 'late' || newStatus === 'advance_paid') && updated.receiptNumber) {
            // IDEMPOTENT RE-SELECT (brief §5): the status is already active
            // AND its receipt exists — say so instead of re-issuing anything.
            addToast(`Already recorded — receipt ${updated.receiptNumber} remains the document for this period.`, { type: 'info' });
        }
    }, [selectedPeriod, selectedChargeType, rental, unit, onUpdate, issueReceiptFor, scPeriods, logAutomation, coreState, currentUser, bearerToken, addToast]);

    const handleGenerateReceipt = useCallback(() => {
        if (!selectedPeriod) return;
        setReceiptModalOpen(true);
    }, [selectedPeriod]);

    // ── ADVANCE PAYMENT — "they paid six months in advance" ─────────────
    // ONE payment, N cycles, ONE receipt. The anchor period is settled by
    // the payment plus the following N-1 cycles; each covered row is stored
    // advance_paid and stamped with the SAME receipt number after delivery.
    const handleAdvancePayment = useCallback((cycles: number) => {
        if (!selectedPeriod) return;
        const periodsKey = selectedChargeType === 'SC' ? 'scPeriods' : 'mvPeriods';
        const cadence: CadenceResolution = selectedChargeType === 'SC'
            ? scCadence
            : { months: 1, perPeriodAmount: mvAmount, frequency: 'Monthly', explicit: false };
        const cov = advanceCoverageLabel(selectedPeriod.dueDate, cycles, cadence.months);
        const rows = buildAdvanceRows({ anchor: selectedPeriod, cycles, cadence });

        // Merge into the stored ledger by index (same-index rows are
        // replaced by the advance row; everything else is untouched).
        const currentPeriods = ((rental as any)?.[periodsKey] as any[]) || [];
        const byIndex = new Map<number, any>();
        for (const p of currentPeriods) {
            const idx = Number(p?.index) || 0;
            if (idx > 0) byIndex.set(idx, p);
        }
        for (const r of rows) {
            byIndex.set(r.index, { ...byIndex.get(r.index), ...r, coverageNote: cov.label });
        }
        const updatedPeriods = Array.from(byIndex.values())
            .sort((a, b) => (a.index || 0) - (b.index || 0));

        // SC aggregates stay live off the engine (tenant portal reads them).
        let aggregateStatus: 'PAID_FULLY' | 'PARTIALLY_PAID' | 'UNPAID' | undefined;
        let outstandingBalance: number | undefined;
        if (selectedChargeType === 'SC') {
            const mergedRental = { ...rental, scPeriods: updatedPeriods };
            const { summary } = serviceChargeTimeline({ unit, rental: mergedRental });
            if (summary.state === 'clear') aggregateStatus = 'PAID_FULLY';
            else if (summary.state === 'due' || summary.state === 'overdue') {
                aggregateStatus = updatedPeriods.some(p => p.status === 'paid' || p.status === 'advance_paid')
                    ? 'PARTIALLY_PAID' : 'UNPAID';
            }
            outstandingBalance = Math.round(summary.outstandingTotal);
        }

        const updatedRental = {
            ...rental,
            [periodsKey]: updatedPeriods,
            ...(selectedChargeType === 'SC' ? {
                serviceChargeStatus: aggregateStatus,
                outstandingServiceChargeBalance: outstandingBalance,
            } : {}),
        } as Property['rentalDetails'];
        onUpdate(updatedRental!);

        const todayIso = lagosToday();
        setSelectedPeriod(prev => prev ? {
            ...prev, status: 'advance_paid' as const, isAdvance: true,
            paidOnTime: true, paidDate: todayIso,
        } : prev);

        // ONE receipt for the whole range — amount = cycles × per-cycle.
        const unitWord = cadence.months === 1
            ? (cycles === 1 ? 'month' : 'months')
            : (cycles === 1 ? 'cycle' : 'cycles');
        issueReceiptFor(
            { ...selectedPeriod, status: 'advance_paid' as const, isAdvance: true, paidOnTime: true, paidDate: todayIso, amount: cadence.perPeriodAmount * cycles },
            selectedChargeType,
            periodsKey,
            updatedRental,
            { cycles, label: cov.label, unit: unitWord, indexes: rows.map(r => r.index) },
        );
    }, [selectedPeriod, selectedChargeType, rental, unit, scCadence, mvAmount, onUpdate, issueReceiptFor]);

    // ── PARTIAL PAYMENT — "ensure there is the possibility of partial payment" ──
    // Banked amount accumulates on the stored row (status 'partial',
    // paidAmount, paidDate). The engine reads it back: cycle stays amber with
    // the remainder owed, outstanding nets out the banked money. A top-up
    // that completes the cycle settles it and auto-issues the receipt (same
    // path as the manual Paid toggle).
    const handlePartialPayment = useCallback((amount: number) => {
        if (!selectedPeriod || amount <= 0) return;
        const periodsKey = selectedChargeType === 'SC' ? 'scPeriods' : 'mvPeriods';
        const currentPeriods = ((rental as any)?.[periodsKey] as any[]) || [];
        const existing = currentPeriods.find(p => p.index === selectedPeriod.index);

        const prevBanked = Number(existing?.paidAmount) || (selectedPeriod.paidAmount || 0);
        const newBanked = Math.min(prevBanked + amount, selectedPeriod.amount);
        const nowRemaining = Math.max(0, selectedPeriod.amount - newBanked);
        const todayIso = lagosToday();
        const completed = newBanked >= selectedPeriod.amount * 0.999;

        const updatedRow = {
            index: selectedPeriod.index,
            dueDate: selectedPeriod.dueDate,
            status: completed ? 'paid' : 'partial',
            amount: selectedPeriod.amount,
            paidAmount: newBanked,
            paidDate: todayIso,
            paidOnTime: completed ? new Date(todayIso) <= new Date(selectedPeriod.windowEnd) : undefined,
            ...(existing?.receiptNumber ? { receiptNumber: existing.receiptNumber } : {}),
        };

        const updatedPeriods = existing
            ? currentPeriods.map(p => (p.index === selectedPeriod.index ? { ...p, ...updatedRow } : p))
            : [...currentPeriods, updatedRow].sort((a, b) => (a.index || 0) - (b.index || 0));

        // SC aggregates stay live off the engine (tenant portal reads them).
        let aggregateStatus: 'PAID_FULLY' | 'PARTIALLY_PAID' | 'UNPAID' | undefined;
        let outstandingBalance: number | undefined;
        if (selectedChargeType === 'SC') {
            const mergedRental = { ...rental, scPeriods: updatedPeriods };
            const { summary } = serviceChargeTimeline({ unit, rental: mergedRental });
            if (summary.state === 'clear') aggregateStatus = 'PAID_FULLY';
            else {
                aggregateStatus = updatedPeriods.some(p => p.status === 'paid' || p.status === 'advance_paid' || p.status === 'partial')
                    || scPeriods.some(p => p.status === 'paid' || p.status === 'advance_paid')
                    ? 'PARTIALLY_PAID' : 'UNPAID';
            }
            outstandingBalance = Math.round(summary.outstandingTotal);
        }

        const updatedRental = {
            ...rental,
            [periodsKey]: updatedPeriods,
            ...(selectedChargeType === 'SC' ? {
                serviceChargeStatus: aggregateStatus,
                outstandingServiceChargeBalance: outstandingBalance,
            } : {}),
        } as Property['rentalDetails'];
        onUpdate(updatedRental!);

        const updatedSelected: TimelinePeriod = {
            ...selectedPeriod,
            status: completed ? 'paid' : 'partial',
            paidAmount: newBanked,
            paidDate: todayIso,
            paidOnTime: completed ? new Date(todayIso) <= new Date(selectedPeriod.windowEnd) : undefined,
            hasDemandRecord: true, // the banked row now exists — a demand record (Phase 3)
        };
        setSelectedPeriod(updatedSelected);

        if (completed) {
            addToast(`Cycle completed — ${formatNairaFull(newBanked)} banked in total. Issuing receipt…`, { type: 'success' });
            // Same zero-touch automation as a full manual settle — backend
            // guards make a repeat completion a replay, not a new receipt.
            if (!updatedRow.receiptNumber) {
                issueReceiptFor(updatedSelected, selectedChargeType, periodsKey, updatedRental);
            }
        } else {
            addToast(`Partial payment banked — ${formatNairaFull(newBanked)} of ${formatNairaFull(selectedPeriod.amount)} (${formatNairaFull(nowRemaining)} remaining).`, { type: 'success' });
        }
    }, [selectedPeriod, selectedChargeType, rental, unit, onUpdate, issueReceiptFor, scPeriods, addToast]);

    // Persist a receipt number to the stored period (button toggles to
    // [View Issued Receipt]). Upsert — a mark that hasn't been persisted
    // yet still gets its receipt number instead of losing it.
    const handleReceiptIssued = useCallback((receiptNumber: string) => {
        if (!selectedPeriod) return;
        const periodsKey = selectedChargeType === 'SC' ? 'scPeriods' : 'mvPeriods';
        const currentPeriods = ((rental as any)?.[periodsKey] as any[]) || [];
        const updatedPeriods = upsertReceiptNumber(currentPeriods, selectedPeriod.index, receiptNumber);
        const updatedRental = {
            ...rental,
            [periodsKey]: updatedPeriods,
        } as Property['rentalDetails'];
        onUpdate(updatedRental!);
        setSelectedPeriod(prev => prev ? { ...prev, receiptNumber } : prev);
    }, [selectedPeriod, selectedChargeType, rental, onUpdate]);

    // Escape closing now lives INSIDE QuickPaymentDrawer via the shared
    // overlay-behaviour contract (useOverlayBehavior → escapeStack) — the old
    // document-level listener here closed the tray even while a receipt
    // preview sat above it, taking the whole chain down with one Escape.

    // Nothing tracked on any stream → render nothing.
    if (scPeriods.length === 0 && mvPeriods.length === 0 && rentPeriods.length === 0) {
        // Lease data exists but no timeline? Prompt for lease dates — silence
        // is worse than a nudge (the old UI simply vanished).
        if (scAmount > 0 && !leaseStart) {
            return (
                <span className="inline-flex items-center gap-0.5 text-3xs font-black px-1.5 py-0.5 rounded-full uppercase tracking-wide bg-slate-100 text-slate-500 dark:bg-zinc-800 dark:text-zinc-400" title="Service charge exists but no lease start date is set — add lease dates so the billing timeline can track it.">
                    SC · set lease dates
                </span>
            );
        }
        return null;
    }

    // ── Row renderer (expanded): label + frequency hint + overflow + pills ──
    const renderStrip = (
        label: string,
        hint: string,
        periods: TimelinePeriod[],
        chargeType: 'SC' | 'MV' | 'RENT',
        onClickPeriod?: (p: TimelinePeriod) => void,
    ) => {
        if (periods.length === 0) return null;
        const overflow = periods.length - MAX_VISIBLE_PILLS;
        const visible = overflow > 0 ? periods.slice(overflow) : periods;
        return (
            <div className="flex items-start gap-1.5 flex-wrap">
                <span className="font-bold text-slate-400 uppercase tracking-wider text-3xs flex-shrink-0 pt-1" title={hint}>{label}</span>
                <div className="flex flex-wrap items-start gap-x-1 gap-y-1">
                    {overflow > 0 && (
                        <button
                            onClick={(e) => { e.stopPropagation(); const p = periods[0]; onClickPeriod ? onClickPeriod(p) : undefined; }}
                            className="text-3xs font-black text-slate-500 dark:text-zinc-400 bg-slate-100 dark:bg-zinc-800 rounded-full px-1.5 py-0.5 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
                            title={`${overflow} earlier period${overflow > 1 ? 's' : ''} (since ${monthLabel(periods[0].dueDate)})`}
                        >
                            +{overflow}
                        </button>
                    )}
                    {visible.map(period => (
                        <StatusPill
                            key={`${period.index}-${period.dueDate}`}
                            period={period}
                            chargeType={chargeType}
                            onClick={onClickPeriod ? () => onClickPeriod(period) : undefined}
                        />
                    ))}
                </div>
            </div>
        );
    };

    const scHint = `Service Charge · ${formatNairaCompact(scCadence.perPeriodAmount)}/${scCadence.months === 1 ? 'mo' : `${scCadence.months}mo cycle`}${scCadence.explicit ? '' : ' (monthly tracking)'}`;
    const rentHint = `Rent · ${formatNairaCompact(Number(rental?.rentAmount) || 0)} per ${rentFrequency ? rentFrequency.toLowerCase() : 'period'}`;
    const mvHint = `${mvLabel} · ${formatNairaCompact(mvAmount)}/mo (monthly tracking)`;

    return (
        <div className="space-y-1.5">
            {expanded ? (
                <>
                    <TimelineLegend />
                    {/* Phase 3 (brief §9b): the strip LABELS spell the streams out —
                        "Service Charge (SC)", "Minimum Vend (MV)" — while the month
                        pills and the collapsed chips below stay compact. */}
                    {renderStrip(CHARGE_FULL_NAME.RENT, rentHint, rentPeriods, 'RENT', onCollectRent ? () => onCollectRent() : undefined)}
                    {renderStrip(CHARGE_FULL_NAME.SC, scHint, scPeriods, 'SC', (p) => handleBarClick(p, 'SC'))}
                    {mvEnabled && renderStrip(CHARGE_FULL_NAME.MV, mvHint, mvPeriods, 'MV', (p) => handleBarClick(p, 'MV'))}
                </>
            ) : (
                <div className="flex items-center gap-1.5 flex-wrap">
                    <TimelineStatusChip chargeLabel="SC" chargeType="SC" summary={scSummary} onClick={() => {
                        const target = scSummary.currentPeriod || scPeriods[scPeriods.length - 1];
                        if (target) handleBarClick(target, 'SC');
                    }} />
                    <TimelineStatusChip chargeLabel="RENT" chargeType="RENT" summary={rentSummary} onClick={onCollectRent} />
                    {mvEnabled && <TimelineStatusChip chargeLabel="MV" chargeType="MV" summary={mvSummary} onClick={() => {
                        const target = mvSummary.currentPeriod || mvPeriods[mvPeriods.length - 1];
                        if (target) handleBarClick(target, 'MV');
                    }} />}
                </div>
            )}

            {/* Quick Payment Drawer */}
            {drawerOpen && (
                <QuickPaymentDrawer
                    period={selectedPeriod}
                    chargeType={selectedChargeType}
                    allPeriods={selectedChargeType === 'SC' ? scPeriods : mvPeriods}
                    unitName={rental?.unitName || unit.description || 'Unit'}
                    onClose={() => setDrawerOpen(false)}
                    onStatusChange={handleStatusChange}
                    onGenerateReceipt={handleGenerateReceipt}
                    onPeriodSelect={(p) => setSelectedPeriod(p)}
                    onAdvancePayment={handleAdvancePayment}
                    onPartialPayment={handlePartialPayment}
                    cadenceMonths={selectedChargeType === 'SC' ? scCadence.months : 1}
                    perPeriodAmount={selectedChargeType === 'SC' ? scCadence.perPeriodAmount : mvAmount}
                    tier={nestedInDrawer ? 'nestedDrawer' : 'drawer'}
                    allowPartial={allowPartialPayments}
                    latePenaltyRate={firmLatePenaltyRate}
                    issuing={receiptIssuing}
                />
            )}

            {/* ReceiptModal — opened by [Generate Receipt] / [View Issued Receipt]
                in the Quick Payment Drawer. */}
            {receiptModalOpen && selectedPeriod && (
                <ReceiptModal
                    period={selectedPeriod as any}
                    chargeType={selectedChargeType}
                    unitName={rental?.unitName || unit.description || 'Unit'}
                    tenantName={rental?.tenantName || 'Resident'}
                    tenantEmail={rental?.tenantEmail}
                    unitId={unit.id}
                    coverageNote={(selectedPeriod as any).coverageNote}
                    onClose={() => setReceiptModalOpen(false)}
                    onIssued={handleReceiptIssued}
                />
            )}
        </div>
    );
};

export default ServiceChargeBars;

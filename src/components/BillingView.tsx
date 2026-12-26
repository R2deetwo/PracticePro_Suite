
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { Invoice, InvoiceStatus, ModalType, AppState } from '../types';
import { CheckCircleIcon, MailIcon, RevertIcon, BillingIcon, PlusIcon, ExclamationTriangleIcon } from '../constants';
import { Clock, AlertCircle, CheckCircle, FileText, Ban, Undo2, PenLine, FileX2, ClipboardList, MoreHorizontal } from 'lucide-react';
import { FollowUpModal, CreditNoteModal } from './modals/FinancialFollowUpModals';
import { InvoiceResolutionDrawer } from './modals/InvoiceResolutionDrawer';
import Tooltip from './Tooltip';
import { Button, Select, FinancialStatusBadge, Menu, MenuItem } from './ui';
// SIMPLIFY FIX: StatCard import removed with the duplicate KPI row.
import { formatNaira } from '../utils/formatting';
import { isActiveFinancialRecord } from '../utils/financialLifecycle';
import { computeClientFinancialSummary, invoiceOutstanding, invoiceTotalAmount } from '../utils/invoiceFinancials';
import { partitionInvoicesByOrigin, invoiceBusinessOrigin, invoiceOriginBadge } from '../utils/invoiceOrigin';
import { buildRecoveryItems, countRecoveryItems } from '../utils/accountsRecovery';
import { isInCurrentMonth, CURRENT_MONTH_PERIOD_LABEL } from '../utils/reportingPeriod';
import { useMatterState } from '../contexts/MatterContext';
import NairaSymbol from './NairaSymbol';
import { useHighlight } from '../hooks/useHighlight';
import { useUI } from '../contexts/UIContext';
// D15 minimal usage telemetry (Financials tab opens — the tab id only).
import { trackModuleOpen } from '../utils/usageTelemetry';
import { useAuth } from '../contexts/AuthContext';
import { useCoreState } from '../contexts/CoreContext';
import { useDataActions } from '../contexts/DataContext';
import { useDataState } from '../contexts/DataContext';
import { useFinanceState } from '../contexts/FinanceContext';
import { readResolveParam, resolveTargetIsValid, withResolveParam } from '../utils/invoiceResolutionDeepLink';
import { useProduct } from '../contexts/ProductContext';
import { useFeatures } from '../hooks/useFeatures';
import EmptyState from './EmptyState';
import { BillingMonitorView } from './BillingMonitorView';
import TrustAccountTab from './details/TrustAccountTab';
// 2026-12-17 (owner brief, Komplete executive totals): the firm's
// charge-type registry identifies which ledger types are refundable
// (deposits held = a liability). Type-only + one query, gated to the
// Combined scope of unified firms.
import type { ChargeTypeOption } from '../utils/chargeTypeUtils';
// Atrium revenue modules — conditionally rendered for property/unified firms
import ServiceChargeMonitor from './atrium/ServiceChargeMonitor';
import LedgerManager from './atrium/LedgerManager';
// 2026-12-17 (owner brief): the vacancy pipeline, property automated
// messages, the maintenance queue and the resident directory no longer
// render inside Financials — see the note below for where each one lives.
// ROUND F (Wave F1): the financial overview console.
import FinancialOverview from './atrium/FinancialOverview';
import FinancialPeriodConsole from './atrium/FinancialPeriodConsole';
// ROUND F (Wave F2): the interactive reconciliation workflow console.
import ReconciliationConsole from './atrium/ReconciliationConsole';
// ROUND F (Wave F3): the report suite + CSV export.
import FinancialReportsConsole from './atrium/FinancialReportsConsole';
import AccountingReports from './atrium/AccountingReports';
import RecoveryCentre from './atrium/RecoveryCentre';
import { ApprovalsQueue } from './atrium/ApprovalsQueue';
// MESSAGES OVERHAUL: the unified composer is hosted here so the Service
// Charges tab's per-charge WhatsApp button opens it (prefilled) — one
// compose experience across the whole app.
import { ComposeModal, ComposeModalPrefill } from './atrium/ComposeModal';
// SIMPLIFY FIX: AtriumInbox moved here from the deleted 'atriumEngine' view
// (RevenueMonitor) — it was the only one of that view's 5 tabs that didn't
// already exist as a Financials tab.
// MESSAGES OVERHAUL: replaced by PaymentProofsScreen — the duplicate inbox
// and audit trail now live ONLY in Messages (Conversations / Sent).
import { PaymentProofsScreen } from './atrium/PaymentProofsScreen';
import { TaxComplianceConsole } from './TaxComplianceConsole';

// 2026-12-17 (owner brief): the four NON-financial tabs
// (Vacancies, Reminder Rules, Maintenance, Residents) were removed from
// Financials. None of the underlying components were deleted — they keep
// their homes in the operational surfaces:
//   • the vacancy pipeline — the Properties surface (and the public
//     application form) still render it; Financials no longer does.
//   • property automated messages (the former Reminder Rules) — now lives
//     in Conversations → Scheduled, next to the matter-workflow rules.
//   • the maintenance queue and the resident directory — property
//     operations modules, reachable from their operational surfaces, not
//     from money screens.

// UX-02/UX-20: the invoice status palette converges on FinancialStatusBadge
// (semantic status tokens, theme-aware) instead of this file's private
// green/teal/yellow/red hue map — the same status now renders identically
// on every money screen. The old private hue map is deleted.

// UX-22: the audited retirement modal now lives in modals/VoidInvoiceModal
// (shared with the invoice DETAIL view — one retirement path). Re-exported
// here for existing importers; imported locally for the list's own renders.
import { VoidInvoiceModal } from './modals/VoidInvoiceModal';
export { VoidInvoiceModal };


const InvoiceRow: React.FC<{
    invoice: Invoice,
    onViewDetails: (id: string) => void,
    onSendReminder: (id: string) => void,
    onMarkAsPaid: (id: string) => void,
    onRevertPayment: (id: string) => void,
    onVoidInvoice: (invoice: Invoice) => void,
    // ATRIUM FINANCIALS §10.2: follow-up + credit-note actions on live money.
    onFollowUp?: (invoice: Invoice) => void,
    onCreditNote?: (invoice: Invoice) => void,
    // ATRIUM §4: the unified resolution workflow (payments, credits, waivers,
    // disputes, promises, snooze, notes, history).
    onResolve?: (invoice: Invoice) => void,
    origin?: 'legal' | 'property',
}> = React.memo(({ invoice, onViewDetails, onSendReminder, onMarkAsPaid, onRevertPayment, onVoidInvoice, onFollowUp, onCreditNote, onResolve, origin }) => {
    // Safety check: ensure lineItems exists before reducing
    const total = (invoice.lineItems || []).reduce((sum, item) => sum + (item.total || 0), 0);
    const isVoidedRecord = invoice.recordStatus === 'voided' || invoice.status === InvoiceStatus.Void;
    const originBadge = origin ? invoiceOriginBadge(origin) : null;
    // Brief §2.4: the overflow menu state for this row.
    const [rowMenuOpen, setRowMenuOpen] = useState(false);
    const rowMenuAnchorRef = useRef<HTMLButtonElement | null>(null);

    return (
        <tr
            data-item-id={invoice.id}
            onClick={() => onViewDetails(invoice.id)}
            className={`relative overflow-hidden hover:bg-slate-50 dark:hover:bg-zinc-700/50 transition-all duration-300 cursor-pointer group ${isVoidedRecord ? 'opacity-60' : ''}`}
        >
            <td className="px-6 py-4 whitespace-nowrap">
                <div className="text-sm font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                    {invoice.invoiceNumber}
                    {originBadge && (
                        <span className={`px-1.5 py-0.5 rounded-full text-3xs font-black uppercase tracking-wider ${originBadge.className}`} title={`Originating business operation: ${originBadge.label}`}>
                            {originBadge.label}
                        </span>
                    )}
                </div>
                {invoice.voidReason && (
                    <div className="text-xs text-rose-500 dark:text-rose-400 mt-0.5 max-w-48 truncate" title={`Voided by ${invoice.voidedByEmail || 'unknown'}${invoice.voidedAt ? ' on ' + new Date(invoice.voidedAt).toLocaleDateString('en-GB') : ''}: "${invoice.voidReason}"`}>
                        {invoice.voidReason}
                    </div>
                )}
            </td>
            <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-700 dark:text-dim-300">{invoice.client?.name || 'Unknown Client'}</td>
            <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-700 dark:text-dim-300">{new Date(invoice.issueDate).toLocaleDateString('en-GB')}</td>
            <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-700 dark:text-dim-300">{new Date(invoice.dueDate).toLocaleDateString('en-GB')}</td>
            <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-slate-900 dark:text-white"><NairaSymbol />{formatNaira(total)}</td>
            <td className="px-6 py-4 whitespace-nowrap text-sm">
                <FinancialStatusBadge status={invoice.status} size="md" />
            </td>
            <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                {/* ── Brief §2.4 — a clean row, every action still reachable ──
                    Desktop: the primary action and the overflow trigger are
                    revealed on row hover OR keyboard focus (group-focus-within),
                    so the table reads cleanly while staying fully keyboard
                    accessible. Mobile: they are always visible — nothing here
                    depends on hover, and the menu is a normal touch target. */}
                <div className="flex items-center justify-end gap-1">
                    {isVoidedRecord ? (
                        <Tooltip text="Voided — kept for the audit trail"><span className="p-2"><Ban className="w-4 h-4 text-rose-400" /></span></Tooltip>
                    ) : (
                        <>
                            {invoice.status === InvoiceStatus.Unpaid || invoice.status === InvoiceStatus.Overdue || invoice.status === InvoiceStatus.Sent ? (
                                <Tooltip text="Resolve — payments, credit notes, waivers, disputes, promises (§4 workflow)">
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        iconOnly
                                        aria-label="Open resolution workflow"
                                        onClick={(e) => { e.stopPropagation(); onResolve?.(invoice); }}
                                        className="!p-2 !rounded-full hover:bg-emerald-100 dark:hover:bg-zinc-600 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 focus-visible:opacity-100"
                                    >
                                        <ClipboardList className="w-4 h-4 text-emerald-600" />
                                    </Button>
                                </Tooltip>
                            ) : null}
                            <Tooltip text="More actions">
                                <button
                                    ref={rowMenuAnchorRef}
                                    type="button"
                                    aria-label={`More actions for ${invoice.invoiceNumber}`}
                                    aria-haspopup="menu"
                                    aria-expanded={rowMenuOpen}
                                    onClick={(e) => { e.stopPropagation(); setRowMenuOpen((v) => !v); }}
                                    className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-zinc-600 focus-visible:ring-2 focus-visible:ring-primary-500 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 focus-visible:opacity-100"
                                >
                                    <MoreHorizontal className="w-4 h-4 text-slate-500 dark:text-zinc-400" />
                                </button>
                            </Tooltip>
                            <Menu anchorRef={rowMenuAnchorRef} open={rowMenuOpen} onClose={() => setRowMenuOpen(false)}>
                                {(invoice.status === InvoiceStatus.Unpaid || invoice.status === InvoiceStatus.Overdue || invoice.status === InvoiceStatus.Sent) && (
                                    <>
                                        <MenuItem
                                            icon={<MailIcon className="w-4 h-4" />}
                                            onClick={() => { setRowMenuOpen(false); onSendReminder(invoice.id); }}
                                        >
                                            Send reminder
                                        </MenuItem>
                                        <MenuItem
                                            icon={<PenLine className="w-4 h-4" />}
                                            description="Promise to pay, dispute or snooze — never changes the balance"
                                            onClick={() => { setRowMenuOpen(false); onFollowUp?.(invoice); }}
                                        >
                                            Follow-up
                                        </MenuItem>
                                        <MenuItem
                                            icon={<FileX2 className="w-4 h-4" />}
                                            description="Numbered CN-xxxx with its own balanced journal"
                                            onClick={() => { setRowMenuOpen(false); onCreditNote?.(invoice); }}
                                        >
                                            Issue credit note
                                        </MenuItem>
                                        {invoice.status !== InvoiceStatus.Sent && (
                                            <MenuItem
                                                icon={<CheckCircleIcon className="w-4 h-4" />}
                                                onClick={() => { setRowMenuOpen(false); onMarkAsPaid(invoice.id); }}
                                            >
                                                Mark as paid
                                            </MenuItem>
                                        )}
                                    </>
                                )}
                                {invoice.status === InvoiceStatus.Paid && (
                                    <MenuItem
                                        icon={<RevertIcon className="w-4 h-4" />}
                                        description="Audited reversal — reason required"
                                        onClick={() => { setRowMenuOpen(false); onRevertPayment(invoice.id); }}
                                    >
                                        Revert payment
                                    </MenuItem>
                                )}
                                <MenuItem
                                    danger
                                    icon={<Ban className="w-4 h-4" />}
                                    description="Audited — retires the invoice, keeps the record"
                                    onClick={() => { setRowMenuOpen(false); onVoidInvoice(invoice); }}
                                >
                                    Void invoice
                                </MenuItem>
                            </Menu>
                        </>
                    )}
                </div>
            </td>
        </tr>
    );
});

const InvoiceMobileCard: React.FC<{
    invoice: Invoice,
    onViewDetails: (id: string) => void,
    onVoidInvoice?: (invoice: Invoice) => void,
    onSendReminder?: (id: string) => void,
    onMarkAsPaid?: (id: string) => void,
    onRevertPayment?: (id: string) => void,
    onFollowUp?: (invoice: Invoice) => void,
    onCreditNote?: (invoice: Invoice) => void,
    onResolve?: (invoice: Invoice) => void,
    origin?: 'legal' | 'property',
}> = React.memo(({ invoice, onViewDetails, onVoidInvoice, onSendReminder, onMarkAsPaid, onRevertPayment, onFollowUp, onCreditNote, onResolve, origin }) => {
    const total = (invoice.lineItems || []).reduce((sum, item) => sum + (item.total || 0), 0);
    const isVoidedRecord = invoice.recordStatus === 'voided' || invoice.status === InvoiceStatus.Void;
    const originBadge = origin ? invoiceOriginBadge(origin) : null;
    // Brief §2.4: mobile never depends on hover — the overflow menu is a
    // plain touch target, and the primary action sits beside it.
    const [menuOpen, setMenuOpen] = useState(false);
    const menuAnchorRef = useRef<HTMLButtonElement | null>(null);
    const isOpenMoney = invoice.status === InvoiceStatus.Unpaid || invoice.status === InvoiceStatus.Overdue || invoice.status === InvoiceStatus.Sent;

    return (
        <div
            data-item-id={invoice.id}
            onClick={() => onViewDetails(invoice.id)}
            className={`bg-white dark:bg-zinc-800 p-4 rounded-lg shadow-sm border border-slate-200 dark:border-zinc-700 mb-3 cursor-pointer active:bg-slate-50 dark:active:bg-zinc-700 ${isVoidedRecord ? 'opacity-60' : ''}`}
        >
            <div className="flex justify-between items-start mb-2">
                <div>
                    <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        {invoice.client?.name || 'Unknown'}
                        {originBadge && (
                            <span className={`px-1.5 py-0.5 rounded-full text-3xs font-black uppercase tracking-wider ${originBadge.className}`} title={`Originating business operation: ${originBadge.label}`}>
                                {originBadge.label}
                            </span>
                        )}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">{invoice.invoiceNumber}</p>
                    {invoice.voidReason && (
                        <p className="text-xs text-rose-500 dark:text-rose-400 mt-0.5" title={`Voided by ${invoice.voidedByEmail || 'unknown'}: "${invoice.voidReason}"`}>Voided — {invoice.voidReason}</p>
                    )}
                </div>
                <FinancialStatusBadge status={invoice.status} size="sm" />
            </div>
            <div className="flex justify-between items-end">
                <div className="text-xs text-slate-500 dark:text-zinc-400">
                    <p>Due: {new Date(invoice.dueDate).toLocaleDateString('en-GB')}</p>
                </div>
                <div className="flex items-center gap-2">
                    {!isVoidedRecord && isOpenMoney && onResolve && (
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); onResolve(invoice); }}
                            aria-label="Open resolution workflow"
                            title="Resolve — payments, credit notes, waivers, disputes"
                            className="p-2 rounded-full hover:bg-emerald-100 dark:hover:bg-zinc-600"
                        >
                            <ClipboardList className="w-4 h-4 text-emerald-600" />
                        </button>
                    )}
                    {!isVoidedRecord && (
                        <>
                            <button
                                ref={menuAnchorRef}
                                type="button"
                                aria-label={`More actions for ${invoice.invoiceNumber}`}
                                aria-haspopup="menu"
                                aria-expanded={menuOpen}
                                onClick={(e) => { e.stopPropagation(); setMenuOpen((v) => !v); }}
                                className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-zinc-600"
                            >
                                <MoreHorizontal className="w-4 h-4 text-slate-500 dark:text-zinc-400" />
                            </button>
                            <Menu anchorRef={menuAnchorRef} open={menuOpen} onClose={() => setMenuOpen(false)}>
                                {isOpenMoney && (
                                    <>
                                        <MenuItem icon={<MailIcon className="w-4 h-4" />} onClick={() => { setMenuOpen(false); onSendReminder?.(invoice.id); }}>
                                            Send reminder
                                        </MenuItem>
                                        <MenuItem icon={<PenLine className="w-4 h-4" />} onClick={() => { setMenuOpen(false); onFollowUp?.(invoice); }}>
                                            Follow-up
                                        </MenuItem>
                                        <MenuItem icon={<FileX2 className="w-4 h-4" />} onClick={() => { setMenuOpen(false); onCreditNote?.(invoice); }}>
                                            Issue credit note
                                        </MenuItem>
                                        {invoice.status !== InvoiceStatus.Sent && (
                                            <MenuItem icon={<CheckCircleIcon className="w-4 h-4" />} onClick={() => { setMenuOpen(false); onMarkAsPaid?.(invoice.id); }}>
                                                Mark as paid
                                            </MenuItem>
                                        )}
                                    </>
                                )}
                                {invoice.status === InvoiceStatus.Paid && (
                                    <MenuItem icon={<RevertIcon className="w-4 h-4" />} onClick={() => { setMenuOpen(false); onRevertPayment?.(invoice.id); }}>
                                        Revert payment
                                    </MenuItem>
                                )}
                                <MenuItem danger icon={<Ban className="w-4 h-4" />} onClick={() => { setMenuOpen(false); onVoidInvoice?.(invoice); }}>
                                    Void invoice
                                </MenuItem>
                            </Menu>
                        </>
                    )}
                    <p className="text-lg font-bold text-slate-900 dark:text-white"><NairaSymbol />{formatNaira(total)}</p>
                </div>
            </div>
        </div>
    );
});


// Sub-component for the main invoice list logic
const InvoicesContent: React.FC<{ invoices: Invoice[], showOriginBadges?: boolean, originEvidence?: { matters: any[]; properties: any[] }, openModal: any, onViewDetails: any, handleUpdateInvoiceStatus: any, handleSendInvoiceReminder: any, handleRevertPayment: any, handleRecordInvoicePayment: any, onRevertPaymentRequest: any, handleVoidInvoice: any, closeModal: any, openConfirmationModal: any, onNewInvoice?: () => void, highlightInvoiceId?: string | null, resolutionInvoiceId?: string | null, onResolutionClosed?: () => void, firmId?: string | null, initialStatusFilter?: 'All' | InvoiceStatus }> = ({ invoices, showOriginBadges, originEvidence, openModal, onViewDetails, handleUpdateInvoiceStatus, handleSendInvoiceReminder, handleRevertPayment, handleRecordInvoicePayment, onRevertPaymentRequest, handleVoidInvoice, closeModal, openConfirmationModal, onNewInvoice, highlightInvoiceId, resolutionInvoiceId, onResolutionClosed, firmId, initialStatusFilter }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    useHighlight(containerRef, 'billing');
    const { setHighlightTarget } = useUI();
    const [filter, setFilter] = useState('');
    // ATRIUM §5.2: a KPI card (Outstanding / Defaults) deep-links with a
    // pre-selected status filter so the card lands on its records, not on
    // the full list.
    const [statusFilter, setStatusFilter] = useState<'All' | 'Open' | InvoiceStatus>(() => (initialStatusFilter && initialStatusFilter !== 'All' ? initialStatusFilter : 'All'));
    const { isProperty } = useProduct();
    // ATRIUM FINANCIALS §10.2: the follow-up + credit-note modals are owned
    // by the list (they operate on a row's live invoice record).
    const [followUpModal, setFollowUpModal] = useState<Invoice | null>(null);
    const [creditNoteModal, setCreditNoteModal] = useState<Invoice | null>(null);
    // ATRIUM §4 — the unified resolution drawer. It holds the INVOICE ID (not
    // the record) and looks the live record up from `invoices` on every
    // render, so a payment recorded inside the drawer immediately reflects
    // the new balance — no stale copy of the money.
    const [resolutionId, setResolutionId] = useState<string | null>(null);
    useEffect(() => {
        // The deep link (Attention Centre → openResolution context) can arrive
        // on mount or later; either way the drawer opens once and stays
        // user-closable.
        if (resolutionInvoiceId) setResolutionId(String(resolutionInvoiceId));
    }, [resolutionInvoiceId]);
    const resolutionInvoice = useMemo(
        () => (resolutionId ? (invoices || []).find((i) => i.id === resolutionId) || null : null),
        [resolutionId, invoices],
    );
    const setResolutionInvoice = (inv: Invoice) => setResolutionId(String(inv.id));
    const firmIdForDrawer = firmId || null;

    // ATRIUM FINANCIALS §10.1 — the deep-link contract, additive to the
    // existing `?billingTab=` convention (never breaking it):
    //   • history-entry context { highlightInvoiceId } from the Attention
    //     Centre, and
    //   • a URL of the form ?tab=invoices&highlight=<invoiceId> (e.g. from
    //     emails), where ?tab= is an alias for billingTab handled at mount.
    // The highlight rides useHighlight: it waits for the row to render,
    // scrolls the correct container, pulses (reduced-motion respected via
    // the app's animation classes) and removes itself cleanly.
    useEffect(() => {
        let urlHighlight: string | null = null;
        try {
            const url = new URLSearchParams(window.location.search);
            urlHighlight = url.get('highlight');
        } catch { urlHighlight = null; }
        const targetId = highlightInvoiceId || urlHighlight;
        if (!targetId) return;
        setHighlightTarget({ view: 'billing', filter: { id: String(targetId) }, color: 'orange' });
        if (urlHighlight) {
            try {
                const u = new URL(window.location.href);
                u.searchParams.delete('highlight');
                window.history.replaceState({}, '', u.toString());
            } catch { /* not a browser context */ }
        }
    }, [highlightInvoiceId, setHighlightTarget]);

    // V2 (V-FIN-7/9): mark-paid records a REAL payment through the audited
    // lifecycle (financialIntegrity.recordInvoicePayment) — an amount, a
    // method and an audit-trail entry — instead of a bare status flip. The
    // recorded amount is what is actually outstanding on the invoice, so a
    // partially-paid invoice settles only its remainder.
    const onMarkAsPaid = (id: string) => {
        const invoice = (invoices || []).find((i) => i.id === id);
        const outstanding = invoice ? invoiceOutstanding(invoice as any) : 0;
        openConfirmationModal('deleteConfirmation', id, {
            title: 'Record Full Payment?',
            message: outstanding > 0
                ? `This records a payment of ${formatNaira(outstanding)} against the invoice (bank transfer / cash confirmation) with a permanent audit-trail entry, and marks it Paid.`
                : `This marks the invoice as Paid with a permanent audit-trail entry.`,
            onConfirm: async () => {
                try {
                    await handleRecordInvoicePayment(id, outstanding > 0 ? outstanding : (invoice ? invoiceTotalAmount(invoice as any) : 0), {
                        paymentMethod: 'manual',
                        note: 'Full payment confirmed from Billing list',
                    });
                } catch { /* the hook toasts the failure */ }
                closeModal();
            },
            confirmText: 'Record Payment',
            confirmButtonClass: 'bg-green-600 hover:bg-green-700'
        });
    };

    // V2 (V-FIN-7): the revert is AUDITED and requires a reason — the
    // pre-V2 flow flipped the status to 'Reversed' with zero record (and
    // the detail view's dialog promised a credit note that never existed).
    const onRevert = (id: string) => {
        const invoice = (invoices || []).find((i) => i.id === id);
        if (invoice) onRevertPaymentRequest(invoice);
    };


    const filteredInvoices = useMemo(() => {
        let items = [...(invoices || [])];
        if (statusFilter === 'Open') {
            // Brief §3.4: the Outstanding KPI card opens every obligation that
            // still owes money — unpaid, sent, overdue and partially paid.
            items = items.filter(i =>
                i.status === InvoiceStatus.Unpaid || i.status === InvoiceStatus.Sent
                || i.status === InvoiceStatus.Overdue || i.status === InvoiceStatus.PartiallyPaid,
            );
        } else if (statusFilter !== 'All') {
            items = items.filter(i => i.status === statusFilter);
        }
        if (filter) {
            const lowerFilter = filter.toLowerCase();
            items = items.filter(i =>
                (i.invoiceNumber && i.invoiceNumber.toLowerCase().includes(lowerFilter)) ||
                (i.client && i.client.name && i.client.name.toLowerCase().includes(lowerFilter)) ||
                (i.matter && i.matter.title && i.matter.title.toLowerCase().includes(lowerFilter))
            );
        }
        return items.sort((a, b) => new Date(b.issueDate).getTime() - new Date(a.issueDate).getTime());
    }, [invoices, filter, statusFilter]);

    return (
        <div ref={containerRef}>
            {/* SIMPLIFY FIX: the invoice tab's own 4 StatCards (Total Outstanding /
                Total Overdue / Total Paid / Total Billed — lineItems-based) were
                removed. The page-level KPI strip directly above (Collected /
                Outstanding / Defaults / Invoices) already covers this, and the two
                "Outstanding" numbers used DIFFERENT formulas (lineItems vs
                total_amount||subTotal) so they regularly disagreed with each other. */}

            <div className="flex flex-col md:flex-row justify-between items-center mb-4 gap-4">
                <input autoComplete="off" data-lpignore="true" aria-label={`Search invoices by number, client, or ${isProperty ? 'property' : 'matter'}`}
                    type="search"
                    placeholder={`Search by invoice #, client, or ${isProperty ? 'property' : 'matter'}...`}
                    value={filter}
                    onChange={e => setFilter(e.target.value)}
                    className="w-full md:w-1/3 px-4 py-2 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 border border-slate-300 dark:border-zinc-700 rounded-lg placeholder:text-slate-500 dark:placeholder:text-zinc-400 focus:ring-primary-500 focus:border-primary-500"
                />
                {/* UX-25 (Phase 1): the status filter now has a control. The
                    statusFilter state and the filteredInvoices logic always
                    existed — only the toolbar never rendered anything but
                    search, so Unpaid/Overdue filtering was unreachable.
                    ui/Select (ADR-0004) in 'bare' mode carrying the toolbar's
                    legacy look until Phase 2 consolidates this surface. */}
                <Select
                    id="invoice-status-filter"
                    aria-label="Filter invoices by status"
                    styleVariant="bare"
                    selectClassName="w-full md:w-auto px-4 py-2 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 border border-slate-300 dark:border-zinc-700 rounded-lg focus:ring-primary-500 focus:border-primary-500 text-sm"
                    value={statusFilter}
                    onChange={e => setStatusFilter(e.target.value as 'All' | InvoiceStatus)}
                >
                    <option value="All">All statuses</option>
                    {(Object.values(InvoiceStatus) as InvoiceStatus[]).map(s => (
                        <option key={s} value={s}>{s}</option>
                    ))}
                </Select>
            </div>

            <div className="transition-all duration-300">
                {filteredInvoices.length > 0 ? (
                    <>
                        {/* Desktop Table */}
                        <div className="hidden md:block rounded-lg bg-white dark:bg-zinc-800 shadow-md border border-slate-200 dark:border-zinc-700 overflow-hidden">
                            <div className="overflow-x-auto table-wrapper">
                                <table className="min-w-full divide-y divide-slate-200 dark:divide-dim-700">
                                    <thead className="bg-slate-50 dark:bg-slate-700/50">
                                        <tr>
                                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-dim-300 uppercase tracking-wider">Invoice #</th>
                                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-dim-300 uppercase tracking-wider">Client</th>
                                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-dim-300 uppercase tracking-wider">Issue Date</th>
                                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-dim-300 uppercase tracking-wider">Due Date</th>
                                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-dim-300 uppercase tracking-wider">Amount</th>
                                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-dim-300 uppercase tracking-wider">Status</th>
                                            <th scope="col" className="relative px-6 py-3"><span className="sr-only">Actions</span></th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-dim-700">
                                        {filteredInvoices.map(invoice => (
                                            <InvoiceRow
                                                key={invoice.id}
                                                invoice={invoice}
                                                origin={showOriginBadges ? invoiceBusinessOrigin(invoice as any, originEvidence) : undefined}
                                                onViewDetails={onViewDetails}
                                                onSendReminder={handleSendInvoiceReminder}
                                                onMarkAsPaid={onMarkAsPaid}
                                                onRevertPayment={onRevert}
                                                onVoidInvoice={handleVoidInvoice}
                                                onFollowUp={setFollowUpModal}
                                                onCreditNote={setCreditNoteModal}
                                                onResolve={setResolutionInvoice}
                                            />
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Mobile Cards */}
                        <div className="md:hidden space-y-3">
                            {filteredInvoices.map(invoice => (
                                <InvoiceMobileCard
                                    key={invoice.id}
                                    invoice={invoice}
                                    origin={showOriginBadges ? invoiceBusinessOrigin(invoice as any, originEvidence) : undefined}
                                    onViewDetails={onViewDetails}
                                    onSendReminder={handleSendInvoiceReminder}
                                    onMarkAsPaid={onMarkAsPaid}
                                    onRevertPayment={onRevert}
                                    onFollowUp={setFollowUpModal}
                                    onCreditNote={setCreditNoteModal}
                                    onResolve={setResolutionInvoice}
                                    onVoidInvoice={handleVoidInvoice}
                                />
                            ))}
                        </div>
                    </>
                ) : (
                    <EmptyState
                        title="No Invoices Found"
                        description="Create an invoice to start billing your clients and tracking payments."
                        icon={<div className="flex items-center justify-center text-slate-400 dark:text-zinc-500"><NairaSymbol /></div>}
                        actionLabel="Create Invoice"
                        onAction={onNewInvoice || (() => openModal('newInvoice'))}
                    />
                )}
            </div>

            {followUpModal && (
                <FollowUpModal
                    invoice={followUpModal}
                    onClose={() => setFollowUpModal(null)}
                    onDone={() => openConfirmationModal('deleteConfirmation', followUpModal.id, {
                        title: 'Follow-up recorded',
                        message: 'The follow-up state was recorded. The invoice balance is unchanged — follow-up state is operational only.',
                        onConfirm: () => closeModal(),
                        confirmText: 'Got it',
                        confirmButtonClass: 'bg-primary-600 hover:bg-primary-700',
                    })}
                />
            )}
            {creditNoteModal && (
                <CreditNoteModal
                    invoice={creditNoteModal}
                    onClose={() => setCreditNoteModal(null)}
                />
            )}
            {resolutionInvoice && firmIdForDrawer && (
                <InvoiceResolutionDrawer
                    invoice={resolutionInvoice}
                    firmId={firmIdForDrawer}
                    onClose={() => { setResolutionId(null); onResolutionClosed?.(); }}
                />
            )}
        </div>
    );
}


export const BillingView: React.FC = () => {
    const { financeState } = useFinanceState();
    const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };
    const { openModal, navigateTo, closeModal, addToast, currentHistoryEntry } = useUI();
    const { handleUpdateInvoiceStatus, handleSendInvoiceReminder, handleRevertPayment, handleRecordInvoicePayment, handleVoidInvoice: confirmVoidInvoice, handleReinstateInvoice: confirmReinstateInvoice } = useDataActions();
    const features = useFeatures();
    const { isProperty, isUnified, product } = useProduct();
    const { coreState } = useCoreState();
    const { matterState } = useMatterState();

    // Void/Reinstate modal state (accounting-integrity round): the row action
    // opens the reason prompt; confirm dispatches to the audited lifecycle
    // mutation (convex/financialIntegrity), never to a raw status flip.
    const [voidModal, setVoidModal] = useState<{ invoice: Invoice; mode: 'void' | 'reinstate' } | null>(null);
    // V2: the audited payment-revert flow (reason required, part of the trail)
    const [revertModal, setRevertModal] = useState<{ invoice: Invoice } | null>(null);

    // ─── Durable invoice-resolution deep link (brief §1.4) ──────────────
    // /billing?billingTab=invoices&resolve=INVOICE_ID is the addressable
    // form of the resolution drawer. The URL is the durable source of truth
    // (it survives a refresh and works as a direct link); the history-entry
    // `openResolution` context stays supported for in-app navigation.
    // The target is validated against the ACTIVE FIRM's live invoices before
    // the drawer is allowed to mount — a foreign, deleted or voided-away id
    // is dropped from the URL instead of opening a broken drawer.
    const [deepLinkResolveId, setDeepLinkResolveId] = useState<string | null>(null);
    const { isDataLoaded } = useDataState();
    const activeFirmId = coreState.firmDetails?.id || currentUser?.firmId || '';
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const requested = readResolveParam(window.location.search);
        if (!requested) { setDeepLinkResolveId(null); return; }
        if (!isDataLoaded) return; // wait for the invoice list before validating
        if (resolveTargetIsValid(requested, financeState.invoices, activeFirmId)) {
            setDeepLinkResolveId(requested);
            // A resolution always lands on the invoice register.
            setActiveTab('invoices');
        } else {
            setDeepLinkResolveId(null);
            try {
                const next = withResolveParam(window.location.search, null);
                window.history.replaceState({}, '', `${window.location.pathname}${next}${window.location.hash}`);
            } catch { /* not a browser context */ }
        }
    }, [isDataLoaded, financeState.invoices, activeFirmId]);
    // Brief §4: the Recovery centre hands an invoice id to the invoice list,
    // which opens the EXISTING resolution drawer for it (no second workflow).
    const [recoveryOpenId, setRecoveryOpenId] = useState<string | null>(null);
    // Contact emails keyed by id — the missing-email guard in the Recovery
    // centre (a reminder is never sent to an empty or fabricated recipient).
    const contactEmailsById = useMemo(() => {
        const map: Record<string, string | undefined> = {};
        for (const c of (coreState as any).contacts || []) {
            if (c?.id) map[String(c.id)] = c.email || undefined;
        }
        return map;
    }, [(coreState as any).contacts]);

    /** Close the drawer AND clear the durable URL parameter, keeping the tab. */
    const closeResolution = React.useCallback(() => {
        setDeepLinkResolveId(null);
        setRecoveryOpenId(null);
        try {
            const next = withResolveParam(window.location.search, null);
            window.history.replaceState({}, '', `${window.location.pathname}${next}${window.location.hash}`);
        } catch { /* not a browser context */ }
    }, []);

    // ─── Product scope toggle (Legal / Properties / Combined) ───────
    type ProductScope = 'legal' | 'property' | 'combined';
    const [productScope, setProductScope] = useState<ProductScope>(isUnified ? 'combined' : isProperty ? 'property' : 'legal');

    type FinancialsTab = 'overview' | 'invoices' | 'revenue' | 'payments' | 'inbox' | 'reconcile' | 'reports' | 'recovery' | 'monitor' | 'trust' | 'tax';
    const [activeTab, setActiveTab] = useState<FinancialsTab>(() => {
        const t = currentHistoryEntry.context?.billingTab as FinancialsTab | undefined;
        // UX-38: a pure-property firm lands on Overview (its money dashboard),
        // not the legal-flavoured Invoices tab.
        if (t) return t;
        // 2026-12-13 (owner spec): emailed deep links may preselect a tab —
        // /billing?billingTab=inbox is the "Log In — Review in Payment
        // Proofs" CTA from the payment-proof notification email. The param
        // is honoured once on mount (the email action effect strips the URL
        // afterward), and unknown values fall through to the product default.
        try {
            const params = new URLSearchParams(window.location.search);
            // ATRIUM FINANCIALS §10.1: `?tab=` is an ALIAS of the existing
            // `?billingTab=` convention (never a replacement — existing links
            // keep working). ?highlight=<id> is consumed by InvoicesContent.
            const urlTab = (params.get('billingTab') ?? params.get('tab')) as FinancialsTab | null;
            // 2026-12-17: 'vacancies' / 'automations' / 'maintenance' /
            // 'residents' were removed from the valid set — legacy deep links
            // with those values fall through to the product default instead of
            // landing on a tab that no longer exists.
            if (urlTab && [
                'overview', 'invoices', 'revenue', 'payments',
                'inbox', 'reconcile', 'reports', 'recovery', 'monitor', 'trust', 'tax',
            ].includes(urlTab)) return urlTab;
        } catch { /* no query params / not a browser context */ }
        return isProperty && !isUnified ? 'overview' : 'invoices';
    });
    // Unified composer state — opened by ServiceChargeMonitor's per-charge
    // WhatsApp button (MESSAGES OVERHAUL: one compose experience app-wide).
    const [scComposePrefill, setScComposePrefill] = useState<ComposeModalPrefill | undefined>(undefined);
    // SIMPLIFY FIX: deep links can select a specific Financials tab directly
    // (e.g. the dashboard "Outstanding Rent" card opens Service Charges).
    // 2026-12-17: stale context values naming the REMOVED tabs (vacancies /
    // automations / maintenance / residents) are ignored — the tabs effect
    // below remains the final authority for product-conditional tabs.
    useEffect(() => {
        const t = currentHistoryEntry.context?.billingTab as FinancialsTab | undefined;
        if (t && (['overview', 'invoices', 'revenue', 'payments', 'inbox', 'reconcile', 'reports', 'recovery', 'monitor', 'trust', 'tax'] as const).includes(t as any)) {
            setActiveTab(t);
        }
    }, [currentHistoryEntry.context?.billingTab]);

    // D15 usage telemetry: Financials tab opens (the approved minimal event
    // set) — the tab id only, no amounts or record data.
    useEffect(() => {
        trackModuleOpen(`billing.${String(activeTab)}`);
    }, [activeTab]);

    const allTabs: { id: FinancialsTab; label: string; badge?: string; productTag?: 'Legal' | 'Property' }[] = [
        // ROUND F (Wave F1): the unified money console — first tab for property firms.
        { id: 'overview', label: 'Overview', productTag: 'Property' },
        { id: 'invoices', label: 'Invoices & Demands' },
        // Brief §4: the Defaulters / Recovery centre. It reads the same
        // invoice and service-charge records the rest of Accounts uses — it
        // owns no ledger and creates no competing record.
        { id: 'recovery', label: 'Defaulters & Recovery' },
    ];
    if (isProperty || isUnified) {
        allTabs.push(
            // 2026-12-17 (owner brief): renamed from "Service Charges" — the
            // monitor now spans every property charge category (service
            // charges, base rent, caution deposits and other configured
            // fees), not service charges alone.
            { id: 'revenue', label: 'Charges & Fees', productTag: 'Property' },
            { id: 'payments', label: 'Payments & Receipts', productTag: 'Property' },
            { id: 'inbox', label: 'Payment Proofs', productTag: 'Property' },
            // ROUND F (Wave F2): the reconciliation workflow — the unallocated
            // queue, match-to-obligation, authorized reversal, checker history.
            { id: 'reconcile', label: 'Reconciliation', productTag: 'Property' },
            // ROUND F (Wave F3): the report suite + CSV export.
            { id: 'reports', label: 'Reports', productTag: 'Property' },
        );
    }
    if (features.canUseRetainerAutoBilling) {
        allTabs.push({ id: 'monitor', label: 'Billing Monitor', productTag: 'Legal' });
    }
    if (coreState.firmDetails?.trustAccountingEnabled) {
        allTabs.push({ id: 'trust', label: 'Trust Account', productTag: 'Legal' });
    }
    if (currentUser?.role === 'Admin') {
        allTabs.push({ id: 'tax', label: 'Tax & Compliance' });
    }

    const tabs = useMemo(() => {
        if (productScope === 'combined') return allTabs;
        if (productScope === 'legal') return allTabs.filter(t => !t.productTag || t.productTag === 'Legal');
        if (productScope === 'property') return allTabs.filter(t => !t.productTag || t.productTag === 'Property');
        return allTabs;
    }, [productScope, isProperty, isUnified, features.canUseRetainerAutoBilling, coreState.firmDetails?.trustAccountingEnabled, currentUser?.role]);

    // SIMPLIFY S3 — FINANCIALS FIVE-TAB DEFAULT (doc 04 §4.3, approved in
    // the Phase 3 navigation round): the default tab row per product is
    // Overview · Invoices & Demands (money owed) · Payments & Receipts
    // (money received) · Charges & Fees (charges and demands) · Reports.
    // The specialist tabs (Payment Proofs, Reconciliation, Billing Monitor,
    // Trust, Tax) fold under a compact "More" disclosure that appears only
    // for the products/roles that can use them. NAVIGATION-LEVEL ONLY: every
    // tab id, the ?billingTab= deep links and all routes are unchanged, and
    // Komplete admins keep access to everything.
    const PRIMARY_TAB_ORDER: FinancialsTab[] = ['overview', 'invoices', 'payments', 'revenue', 'reports'];
    const primaryTabs = useMemo(() => {
        const present = new Set(tabs.map(t => t.id));
        return PRIMARY_TAB_ORDER.filter(id => present.has(id)).map(id => tabs.find(t => t.id === id)!);
    }, [tabs]);
    const specialistTabs = useMemo(() => tabs.filter(t => !PRIMARY_TAB_ORDER.includes(t.id)), [tabs]);
    const [moreTabsOpen, setMoreTabsOpen] = useState(false);
    // Deep-link honouring: when a specialist tab is the active one (emailed
    // links, dashboard jumps), its disclosure row opens automatically so the
    // active tab is never hidden behind a collapsed "More".
    const specialistActive = specialistTabs.some(t => t.id === activeTab);
    const showSpecialistRow = moreTabsOpen || specialistActive;

    // One tab-button renderer for BOTH rows (primary + specialist) — the
    // identical chrome, single source (also keeps the ui-primitives ratchet
    // at one raw tab element per row layout).
    const renderTabButton = (tab: { id: FinancialsTab; label: string; badge?: string; productTag?: 'Legal' | 'Property' }, compact = false) => (
        <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex-shrink-0 whitespace-nowrap ${compact ? 'py-2' : 'py-3'} px-1 border-b-2 font-semibold text-sm flex items-center gap-2 transition-colors ${
                activeTab === tab.id
                    ? 'border-primary-500 text-primary-600 dark:text-primary-400'
                    : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-zinc-300'
            }`}
        >
            {tab.label}
            {tab.productTag && productScope === 'combined' && (
                <span className={`px-1.5 py-0.5 rounded-full text-3xs font-black uppercase tracking-wider ${
                    tab.productTag === 'Legal'
                        ? 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400'
                        : 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400'
                }`}>
                    {tab.productTag}
                </span>
            )}
            {tab.id === 'monitor' && (
                <span className="px-1.5 py-0.5 rounded-full text-3xs font-black uppercase tracking-wider bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400">
                    Premium
                </span>
            )}
        </button>
    );

    useEffect(() => {
        if (tabs.length > 0 && !tabs.some(t => t.id === activeTab)) {
            // UX-38: preserve the user's tab intent across a scope switch —
            // fall back to the scope's natural home (Overview for property,
            // Invoices for legal) instead of silently dumping them on the
            // first tab of the new list.
            const fallback: FinancialsTab = productScope === 'property' && tabs.some(t => t.id === 'overview')
                ? 'overview'
                : 'invoices';
            setActiveTab(fallback);
        }
    }, [tabs, activeTab, productScope]);

    // K-4 (invoice product attribution): the evidence the legacy-row
    // classifier needs (matters for the realEstate link, properties for
    // the property pseudo-matter convention).
    const originEvidence = useMemo(() => ({
        matters: matterState.matters || [],
        properties: coreState.properties || [],
    }), [matterState.matters, coreState.properties]);

    // KPI strip — unified metrics across legal + property
    // FINANCIAL LIFECYCLE (accounting-integrity round): voided and
    // test-marked records are annotations, not money — they never enter a
    // total. Same predicate as the server queries (equivalence-tested).
    // K-4: every invoice figure is now ORIGIN-SCOPED — legal KPIs count
    // legal-origin invoices only; property KPIs include the
    // property-origin invoices (management fees) alongside the rent
    // ledger. No row is counted on both sides: origins partition the set.
    const kpiData = useMemo(() => {
        const invoices = (financeState.invoices || []).filter(i => isActiveFinancialRecord(i.recordStatus));
        const { legal: legalInvoices, property: propertyInvoices } = partitionInvoicesByOrigin(invoices as any, originEvidence);
        const ledgerEntries = ((coreState as any).ledgerEntries || []).filter((e: any) => isActiveFinancialRecord(e.recordStatus));
        const serviceCharges = (coreState as any).serviceCharges || [];

        // Legal-side KPIs (legal-origin invoices) — V2 (V-FIN-10): the ONE contract.
        //    The pre-V2 formulas drifted: `total_amount || subTotal` turned a
        //    true ₦0 total into subTotal, partially-paid invoices vanished
        //    from Outstanding entirely, and line-item sums elsewhere ignored
        //    VAT. Every surface now derives from the same helpers the
        //    server uses (equivalence-tested against convex/invoiceFinancials).
        const legalSummary = computeClientFinancialSummary(legalInvoices as any);
        // ─── §3.3 — ONE reporting period on both sides ────────────────────
        // Legal collections: payments actually received in the current month.
        // (Previously: also month-scoped — this side was already correct.)
        const paidThisMonth = legalInvoices.filter(i =>
            i.status === InvoiceStatus.Paid && isInCurrentMonth(i.paidDate),
        ).reduce((s, i) => s + invoiceTotalAmount(i as any), 0);

        const outstanding = legalSummary.outstandingBalance;

        // Property-side KPIs (ledger + service charges + property-origin
        // invoices — management fees are property revenue, not legal).
        // §3.3 FIX: cleared ledger entries are now filtered to the SAME
        // current-month period as the legal side (by their receipt
        // timestamp). Before this the property figure summed every cleared
        // entry ever, so "Collected" mixed a month with all-time.
        const propertyCollected = ledgerEntries
            .filter((e: any) => e.status === 'cleared' && isInCurrentMonth(e.timestamp))
            .reduce((s: number, e: any) => s + (e.amount || 0), 0);

        const propertyLedgerOutstanding = ledgerEntries
            .filter((e: any) => e.status === 'pending')
            .reduce((s: number, e: any) => s + (e.amount || 0), 0);

        const propertyInvoiceOutstanding = computeClientFinancialSummary(propertyInvoices as any).outstandingBalance;

        // §4.1 — "Defaults" is the recovery queue, derived from the SAME
        // classification the Defaulters / Recovery view uses (due date +
        // current outstanding), not the legacy `isDefaulter` boolean.
        const recoveryItems = buildRecoveryItems({
            invoices: invoices as any,
            serviceCharges,
            origin: productScope === 'combined' ? 'combined' : (productScope as 'legal' | 'property'),
            invoiceOrigin: (inv) => invoiceBusinessOrigin(inv as any, originEvidence),
        });
        const criticalDefaulters = countRecoveryItems(recoveryItems);

        // ─── Filter KPIs by product scope ───────────────────────────
        // Legal: legal-origin invoice numbers only
        // Property: ledger + service-charge + property-origin invoice numbers
        // Combined: the sum of both (each money row counted exactly once —
        // origins partition the invoices, the ledger is property-only)
        if (productScope === 'legal') {
            return {
                collected: paidThisMonth,
                outstanding,
                defaults: 0,
                invoiceCount: legalInvoices.length,
            };
        } else if (productScope === 'property') {
            return {
                collected: propertyCollected,
                outstanding: propertyLedgerOutstanding + propertyInvoiceOutstanding,
                defaults: criticalDefaulters,
                invoiceCount: propertyInvoices.length,
            };
        }
        // Combined (default)
        return {
            collected: paidThisMonth + propertyCollected,
            outstanding: outstanding + propertyLedgerOutstanding + propertyInvoiceOutstanding,
            defaults: criticalDefaulters,
            invoiceCount: legalInvoices.length + propertyInvoices.length,
        };
    }, [financeState.invoices, (coreState as any).ledgerEntries, (coreState as any).serviceCharges, productScope, originEvidence]);

    // ─── Komplete executive position (2026-12-17 owner brief) ────────────────
    // Unified (Komplete) firms in the Combined scope get high-level
    // Combined Assets / Combined Liabilities / Net Position tiles at the
    // top of Financials. Legal and Property workspaces stay separate (the
    // scope toggle above); these figures are the executive roll-up only,
    // computed from the SAME origin-partitioned records as the KPI strip —
    // every money row is counted exactly once, nothing is approximated.
    //   Assets      = legal invoice receivables + pending property ledger
    //                 + property invoice receivables.
    //   Liabilities = refundable deposits actually collected (cleared
    //                 ledger rows of a refundable charge type) — money the
    //                 firm holds on behalf of residents.
    //   Net         = Assets − Liabilities.
    // Trust account balances (client money) are deliberately NOT netted in —
    // they live in the Trust Account tab and are a firm-specific disclosure.
    const execFirmId = coreState.firmDetails?.id || currentUser?.firmId || '';
    const execScopeActive = isUnified && productScope === 'combined' && Boolean(execFirmId);
    const execChargeRegistry = useQuery(
        api.chargeTypes.getChargeTypes,
        execScopeActive
            ? { firmId: execFirmId, kind: 'ledger', userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined }
            : 'skip'
    ) as ChargeTypeOption[] | undefined;

    const executivePosition = useMemo(() => {
        if (!execScopeActive) return null;
        const invoices = (financeState.invoices || []).filter(i => isActiveFinancialRecord(i.recordStatus));
        const { legal: legalInvoices, property: propertyInvoices } = partitionInvoicesByOrigin(invoices as any, originEvidence);
        const ledgerEntries = ((coreState as any).ledgerEntries || []).filter((e: any) => isActiveFinancialRecord(e.recordStatus));

        const legalReceivable = computeClientFinancialSummary(legalInvoices as any).outstandingBalance;
        const propertyLedgerReceivable = ledgerEntries
            .filter((e: any) => e.status === 'pending')
            .reduce((s: number, e: any) => s + (e.amount || 0), 0);
        const propertyInvoiceReceivable = computeClientFinancialSummary(propertyInvoices as any).outstandingBalance;

        // Refundable ledger charge types: the system 'deposit' key plus any
        // custom type the firm marked refundable in its registry. While the
        // registry is still loading only the system key counts; the tiles
        // update reactively once it arrives.
        const refundableKeys = new Set<string>(['deposit']);
        (execChargeRegistry || []).forEach((t) => { if (t.refundable) refundableKeys.add(t.key); });
        const depositsHeld = ledgerEntries
            .filter((e: any) => e.status === 'cleared' && refundableKeys.has(String(e.type || '')))
            .reduce((s: number, e: any) => s + (e.amount || 0), 0);

        const assets = legalReceivable + propertyLedgerReceivable + propertyInvoiceReceivable;
        const liabilities = depositsHeld;
        return {
            legalReceivable,
            propertyReceivable: propertyLedgerReceivable + propertyInvoiceReceivable,
            depositsHeld,
            assets,
            liabilities,
            net: assets - liabilities,
        };
    }, [execScopeActive, financeState.invoices, (coreState as any).ledgerEntries, originEvidence, execChargeRegistry]);

    // UX-38 part 3 — the scope-aware New action. The old button always
    // opened the LEGAL invoice composer, so a Properties-scope user's
    // creation entry ignored their intent (wrong-form friction at the
    // revenue moment). In property scope the composer now opens
    // property-first: pick the property, the landlord's invoice follows
    // (the CollectRentModal pseudo-matter convention, product='property').
    // Legal/combined keep the standard composer — legal is the
    // classifier's documented default.
    const handleNewInvoice = () => openModal('newInvoice', null, productScope === 'property' ? { propertyIntent: true } : undefined);

    return (
        <div className="h-full overflow-y-auto custom-scrollbar bg-slate-50 dark:bg-zinc-900 pb-32">
            <div className="sticky top-0 z-30 glass flex-shrink-0 py-2.5 px-4 sm:px-6 lg:px-8 shadow-sm border-b border-slate-200 dark:border-zinc-700 flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-center mb-2">
                <div className="min-w-0">
                    <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">Accounts</h2>
                    <p className="text-2xs sm:text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                        Manage invoices, demands, collections, receipts, property charges, reconciliations and financial reports.
                    </p>
                </div>
                <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
                    {isUnified && (
                        <div className="flex bg-slate-100 dark:bg-zinc-800 rounded-lg p-0.5 border border-slate-200 dark:border-zinc-700">
                            {(['legal', 'property', 'combined'] as ProductScope[]).map((scope) => (
                                <button
                                    key={scope}
                                    onClick={() => setProductScope(scope)}
                                    className={`px-2.5 sm:px-3 py-1.5 rounded-md text-2xs sm:text-xs font-bold transition-all ${
                                        productScope === scope
                                            ? 'bg-white dark:bg-zinc-700 text-slate-900 dark:text-white shadow-sm'
                                            : 'text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200'
                                    }`}
                                    title={scope === 'legal' ? 'Show legal tabs only' : scope === 'property' ? 'Show property tabs only' : 'Show all tabs'}
                                >
                                    {scope === 'legal' ? 'Legal' : scope === 'property' ? 'Properties' : 'Combined'}
                                </button>
                            ))}
                        </div>
                    )}
                    <button
                        onClick={handleNewInvoice}
                        className="p-1 px-3 sm:p-2 sm:px-4 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-all shadow-sm flex items-center gap-2 text-2xs sm:text-xs font-bold uppercase tracking-wider"
                        title={productScope === 'property' ? 'New property invoice — pick the property first' : 'New invoice'}
                    >
                        <PlusIcon className="w-3 h-3 sm:w-4 sm:h-4" /> New
                    </button>
                </div>
            </div>

            <div className="px-4 sm:px-6 lg:px-8">
                {/* KPI Strip — unified across legal + property (brief §3.4:
                    every card is actionable and navigates within Accounts). */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-2">
                    <button
                        type="button"
                        onClick={() => navigateTo('billing', null, { billingTab: 'payments' })}
                        className="text-left p-3 rounded-lg bg-white dark:bg-zinc-800 border border-emerald-200 dark:border-emerald-800/30 shadow-sm hover:border-emerald-400 dark:hover:border-emerald-600 focus-visible:ring-2 focus-visible:ring-primary-500 transition-colors"
                        aria-label={`${CURRENT_MONTH_PERIOD_LABEL} — open payments and receipts`}
                    >
                        <p className="text-2xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-1">{CURRENT_MONTH_PERIOD_LABEL}</p>
                        <p className="text-lg font-black text-emerald-600 dark:text-emerald-400" data-testid="kpi-collected"><NairaSymbol />{formatNaira(kpiData.collected)}</p>
                    </button>
                    <button
                        type="button"
                        onClick={() => navigateTo('billing', null, { billingTab: 'invoices', invoiceStatusFilter: 'Open' })}
                        className="text-left p-3 rounded-lg bg-white dark:bg-zinc-800 border border-amber-200 dark:border-amber-800/30 shadow-sm hover:border-amber-400 dark:hover:border-amber-600 focus-visible:ring-2 focus-visible:ring-primary-500 transition-colors"
                        aria-label="Outstanding — open unpaid and partially paid obligations"
                    >
                        <p className="text-2xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-1">Outstanding</p>
                        <p className="text-lg font-black text-amber-600 dark:text-amber-400" data-testid="kpi-outstanding"><NairaSymbol />{formatNaira(kpiData.outstanding)}</p>
                    </button>
                    <button
                        type="button"
                        onClick={() => navigateTo('billing', null, { billingTab: 'recovery' })}
                        className="text-left p-3 rounded-lg bg-white dark:bg-zinc-800 border border-rose-200 dark:border-rose-800/30 shadow-sm hover:border-rose-400 dark:hover:border-rose-600 focus-visible:ring-2 focus-visible:ring-primary-500 transition-colors"
                        aria-label="Defaults — open the Defaulters and Recovery view"
                    >
                        <p className="text-2xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-1">Defaults</p>
                        <p className="text-lg font-black text-rose-600 dark:text-rose-400" data-testid="kpi-defaults">{kpiData.defaults}</p>
                    </button>
                    <button
                        type="button"
                        onClick={() => navigateTo('billing', null, { billingTab: 'invoices' })}
                        className="text-left p-3 rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 shadow-sm hover:border-slate-400 dark:hover:border-zinc-500 focus-visible:ring-2 focus-visible:ring-primary-500 transition-colors"
                        aria-label="Invoices — open the invoice register"
                    >
                        <p className="text-2xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-1">Invoices</p>
                        <p className="text-lg font-black text-slate-900 dark:text-white" data-testid="kpi-invoices">{kpiData.invoiceCount}</p>
                    </button>
                </div>

                {/* ── Komplete combined executive position (2026-12-17 owner
                    brief) — unified firms, Combined scope only. Legal and
                    Property workspaces stay separate; this is the executive
                    roll-up with its composition stated plainly. ── */}
                {executivePosition && (
                    <div className="mb-2 p-3 rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                            <p className="text-2xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">Combined executive position — Legal + Property</p>
                            <p className="text-2xs text-slate-400 dark:text-zinc-500">Roll-up of the two workspaces; each record counted once</p>
                        </div>
                        <div className="grid grid-cols-3 gap-3">
                            <div>
                                <p className="text-2xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500 mb-0.5">Combined assets</p>
                                <p className="text-lg font-black text-emerald-600 dark:text-emerald-400"><NairaSymbol />{formatNaira(executivePosition.assets)}</p>
                                <p className="text-2xs text-slate-500 dark:text-zinc-400 truncate" title={`Legal receivables ${formatNaira(executivePosition.legalReceivable)} · Property receivables ${formatNaira(executivePosition.propertyReceivable)}`}>
                                    Legal {formatNaira(executivePosition.legalReceivable)} · Property {formatNaira(executivePosition.propertyReceivable)}
                                </p>
                            </div>
                            <div>
                                <p className="text-2xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500 mb-0.5">Combined liabilities</p>
                                <p className="text-lg font-black text-amber-600 dark:text-amber-400"><NairaSymbol />{formatNaira(executivePosition.liabilities)}</p>
                                <p className="text-2xs text-slate-500 dark:text-zinc-400">Refundable deposits collected</p>
                            </div>
                            <div>
                                <p className="text-2xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500 mb-0.5">Net position</p>
                                <p className={`text-lg font-black ${executivePosition.net >= 0 ? 'text-slate-900 dark:text-white' : 'text-rose-600 dark:text-rose-400'}`}><NairaSymbol />{formatNaira(executivePosition.net)}</p>
                                <p className="text-2xs text-slate-500 dark:text-zinc-400">Assets minus liabilities</p>
                            </div>
                        </div>
                        <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-2 leading-relaxed">
                            Assets are outstanding legal invoices plus pending property-ledger and outstanding property-invoice receivables. Liabilities are refundable deposits actually collected (cleared ledger rows of refundable charge types). Trust account balances (client money) are reported separately in the Trust Account tab and are deliberately not netted into this position.
                        </p>
                    </div>
                )}

                {/* Tab Bar — matches the Analytics page pattern. S3 §4.3:
                    the five-tab default row; specialist tabs live under the
                    "More" disclosure (auto-opens when one is deep-linked). */}
                <div className="mb-6 border-b border-slate-200 dark:border-zinc-700">
                    <nav className="-mb-px flex space-x-6 overflow-x-auto">
                        {primaryTabs.map((tab) => renderTabButton(tab))}
                        {specialistTabs.length > 0 && (
                            <button
                                onClick={() => setMoreTabsOpen(o => !o)}
                                aria-expanded={showSpecialistRow}
                                aria-label={showSpecialistRow ? 'Hide specialist financial tabs' : 'Show specialist financial tabs'}
                                className={`flex-shrink-0 whitespace-nowrap py-3 px-1 border-b-2 font-semibold text-sm flex items-center gap-2 transition-colors ${
                                    showSpecialistRow
                                        ? 'border-primary-500 text-primary-600 dark:text-primary-400'
                                        : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-zinc-300'
                                }`}
                            >
                                More
                                <span aria-hidden="true" className="text-2xs">{showSpecialistRow ? '▲' : '▼'}</span>
                                {specialistActive && <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-primary-500" />}
                            </button>
                        )}
                    </nav>
                    {showSpecialistRow && specialistTabs.length > 0 && (
                        <nav aria-label="Specialist financial tabs" className="-mb-px flex space-x-6 overflow-x-auto pt-1 pb-2 mt-1 border-t border-dashed border-slate-100 dark:border-zinc-800">
                            {specialistTabs.map((tab) => renderTabButton(tab, true))}
                        </nav>
                    )}
                </div>

                {/* Tab Content */}
                {activeTab === 'overview' && (isProperty || isUnified) && productScope !== 'legal' && (
                    <div className="space-y-6">
                        <FinancialPeriodConsole firmId={coreState.firmDetails?.id || currentUser?.firmId || ''} />
                        <FinancialOverview firmId={coreState.firmDetails?.id || currentUser?.firmId || ''} />
                    </div>
                )}
                {activeTab === 'recovery' && (
                    <RecoveryCentre
                        firmId={coreState.firmDetails?.id || currentUser?.firmId || ''}
                        invoices={(financeState.invoices || []).filter(i => isActiveFinancialRecord(i.recordStatus))}
                        serviceCharges={(coreState as any).serviceCharges || []}
                        contactEmails={contactEmailsById}
                        invoiceOrigin={(inv) => invoiceBusinessOrigin(inv as any, originEvidence)}
                        origin={productScope === 'combined' ? 'combined' : (productScope as 'legal' | 'property')}
                        onOpenInvoice={(id) => {
                            setActiveTab('invoices');
                            setRecoveryOpenId(String(id));
                        }}
                        onSendReminder={handleSendInvoiceReminder}
                    />
                )}
                {activeTab === 'invoices' && (
                    <InvoicesContent
                        // K-4: the invoice LIST is now origin-scoped like the
                        // tabs — legal scope shows legal-origin invoices,
                        // property scope shows property-origin invoices
                        // (management fees), combined shows both with an
                        // origin badge on each row. The old list was never
                        // filtered, so the Legal toggle still showed the
                        // landlord's property invoices (and vice versa).
                        invoices={(() => {
                            const active: Invoice[] = (financeState.invoices || []).filter(i => isActiveFinancialRecord(i.recordStatus));
                            // ATRIUM §2: a deep-linked invoice (Attention Centre
                            // highlight / resolution drawer) must be reachable
                            // regardless of the current Legal/Properties scope —
                            // a scope-partitioned list would silently drop the
                            // target row and the highlight would never land.
                            const deepLinked = !!(currentHistoryEntry?.context as any)?.highlightInvoiceId
                                || !!(currentHistoryEntry?.context as any)?.openResolution
                                || !!deepLinkResolveId;
                            if (deepLinked || productScope === 'combined') return active;
                            const { legal, property } = partitionInvoicesByOrigin(active, originEvidence);
                            return productScope === 'legal' ? legal : property;
                        })()}
                        showOriginBadges={isUnified}
                        originEvidence={originEvidence}
                        openModal={openModal}
                        onViewDetails={(id: string) => navigateTo('invoiceDetail', id)}
                        handleUpdateInvoiceStatus={handleUpdateInvoiceStatus}
                        handleSendInvoiceReminder={handleSendInvoiceReminder}
                        handleRevertPayment={handleRevertPayment}
                        handleRecordInvoicePayment={handleRecordInvoicePayment}
                        onRevertPaymentRequest={(inv: Invoice) => setRevertModal({ invoice: inv })}
                        highlightInvoiceId={(currentHistoryEntry?.context as any)?.highlightInvoiceId ?? null}
                        resolutionInvoiceId={deepLinkResolveId ?? recoveryOpenId ?? (currentHistoryEntry?.context as any)?.openResolution ?? null}
                        onResolutionClosed={closeResolution}
                        initialStatusFilter={(currentHistoryEntry?.context as any)?.invoiceStatusFilter ?? 'All'}
                        firmId={coreState.firmDetails?.id || currentUser?.firmId || null}
                        handleVoidInvoice={(inv: Invoice) => setVoidModal({ invoice: inv, mode: inv.recordStatus === 'voided' || inv.status === InvoiceStatus.Void ? 'reinstate' : 'void' })}
                        closeModal={closeModal}
                        openConfirmationModal={openModal}
                        onNewInvoice={handleNewInvoice}
                    />
                )}
                {activeTab === 'tax' && currentUser?.role === 'Admin' && (
                    <TaxComplianceConsole
                        firmId={coreState.firmDetails?.id || currentUser?.firmId || ''}
                        productScope={productScope}
                    />
                )}

                {activeTab === 'revenue' && (isProperty || isUnified) && productScope !== 'legal' && (
                    <div className="min-h-[500px]">
                        <ServiceChargeMonitor onComposeCharge={(p) => setScComposePrefill(p)} />
                    </div>
                )}

                {activeTab === 'payments' && (isProperty || isUnified) && productScope !== 'legal' && (
                    <div className="min-h-[500px]">
                        <LedgerManager />
                    </div>
                )}

                {activeTab === 'reconcile' && (isProperty || isUnified) && productScope !== 'legal' && (
                    <ReconciliationConsole firmId={coreState.firmDetails?.id || currentUser?.firmId || ''} />
                )}
                {activeTab === 'reports' && (isProperty || isUnified) && productScope !== 'legal' && (
                    <div className="space-y-5">
                        {/* ATRIUM §1.1/§4: the maker-checker queue lives at the
                            top of Reports — the Attention Centre's pending-
                            approval lane and the credit-note/waiver drawer
                            both deep-link here. */}
                        <ApprovalsQueue
                            firmId={coreState.firmDetails?.id || currentUser?.firmId || ''}
                            autoExpand={!!(currentHistoryEntry?.context as any)?.approvalsPanel}
                        />
                        {/* ATRIUM §5: the accounting report suite (trial balance,
                            P&L, balance sheet, cash flow, AR ageing, expense
                            analysis…) — the figures the dashboard KPI cards
                            reconcile against. */}
                        <AccountingReports firmId={coreState.firmDetails?.id || currentUser?.firmId || ''} />
                        <FinancialReportsConsole firmId={coreState.firmDetails?.id || currentUser?.firmId || ''} />
                    </div>
                )}

                {activeTab === 'inbox' && (isProperty || isUnified) && productScope !== 'legal' && (
                    <div className="min-h-[500px]">
                        <PaymentProofsScreen />
                    </div>
                )}

                {activeTab === 'monitor' && productScope !== 'property' && <BillingMonitorView />}

                {/* MESSAGES OVERHAUL: the ONE unified composer, hosted here for
                    the Service Charges tab's per-charge WhatsApp button. */}
                {scComposePrefill && (
                    <ComposeModal
                        firmId={coreState.firmDetails?.id || currentUser?.firmId || ''}
                        prefill={scComposePrefill}
                        onClose={() => setScComposePrefill(undefined)}
                        onToast={(msg) => addToast(msg, { type: /error|failed/i.test(msg) ? 'error' : 'success' })}
                    />
                )}

                {activeTab === 'trust' && coreState.firmDetails?.trustAccountingEnabled && productScope !== 'property' && (
                    <div className="max-w-3xl mx-auto">
                        <TrustAccountTab />
                    </div>
                )}

                {/* Audited void / reinstate (accounting-integrity round) — the
                    reason entered here becomes part of the financial audit log. */}
                {voidModal && (
                    <VoidInvoiceModal
                        invoice={voidModal.invoice}
                        mode={voidModal.mode}
                        onClose={() => setVoidModal(null)}
                        onConfirm={(id, reason) => {
                            if (voidModal.mode === 'void') confirmVoidInvoice(id, reason);
                            else confirmReinstateInvoice(id, reason);
                        }}
                    />
                )}
                {revertModal && (
                    <VoidInvoiceModal
                        invoice={revertModal.invoice}
                        mode="revert"
                        onClose={() => setRevertModal(null)}
                        onConfirm={async (id, reason) => {
                            await handleRevertPayment(id, reason);
                            setRevertModal(null);
                        }}
                    />
                )}
            </div>
        </div>
    );
};


/**
 * InvoiceResolutionDrawer — ATRIUM brief §4: the actionable overdue-invoice
 * resolution workflow. One drawer, every legitimate action, all of them
 * writing through the EXISTING audited financial infrastructure:
 *
 *   • Record full / partial payment  → financialIntegrity.recordInvoicePayment
 *     (same transaction posts the GL journal: DR cash / CR receivable).
 *   • Issue credit note              → creditNotes.issueCreditNote
 *     (own GL journal; patches creditedAmount additively — never a rewrite).
 *   • Apply approved waiver          → creditNotes.issueCreditNote with
 *     category 'waiver'/'write_off' — Admin/Founder issue directly; anyone
 *     else raises the maker-checker request (financialApprovals).
 *   • Mark as disputed / promise to pay / snooze / internal note
 *     → invoiceFollowUps.setFollowUpStatus — OPERATIONAL state only; the
 *     mutation is fenced so it can never touch amountPaid / creditedAmount /
 *     invoice status. A disputed invoice is not paid. A promise is not a
 *     payment. A snooze is not a cancellation.
 *   • View transaction history       → financialIntegrity.getFinancialAuditLog
 *     (per-record) + creditNotes.listCreditNotes + the live follow-up row.
 *
 * STATUS SEPARATION (§4.2): the header shows the ACCOUNTING status (the real
 * financial position, from the invoice record) and the FOLLOW-UP status
 * (the operational workflow state) as two different badges. Neither implies
 * the other. Resurfacing is server-owned (invoiceFollowUps resurfaces a
 * snoozed item on its wake-up date and a broken promise after its date).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { Button, Input, Select, Textarea, Badge } from '../ui';
import { SectionErrorBoundary } from '../ui/SectionErrorBoundary';
import { Invoice } from '../../types';
import { invoiceOutstanding, invoiceTotalAmount } from '../../utils/invoiceFinancials';
import { formatNaira } from '../../utils/formatting';
import NairaSymbol from '../NairaSymbol';
import { Z_CLASS } from '../../overlays/constants';
import { XIcon, CheckCircleIcon, ClockIcon, WarningIcon, DocumentIcon, PauseIcon, NotesIcon, ClipboardListIcon, ChevronRightIcon, DocumentsIcon as BanIcon } from '../../constants';

export interface InvoiceResolutionDrawerProps {
    /** The live invoice record the drawer operates on. */
    invoice: Invoice;
    firmId: string;
    onClose: () => void;
    /** Called after ANY successful write (parent may refresh/highlight). */
    onDone?: (info: { action: string }) => void;
}

type Pane = 'actions' | 'history';
type SubForm =
    | null
    | { kind: 'partial' }
    | { kind: 'credit'; category: 'billing_error' | 'goodwill' | 'service_failure' | 'waiver' | 'write_off' | 'other' }
    | { kind: 'dispute' }
    | { kind: 'promise' }
    | { kind: 'snooze' }
    | { kind: 'note' };

const FOLLOW_UP_TONE: Record<string, 'warning' | 'danger' | 'info' | 'neutral' | 'success'> = {
    open: 'neutral',
    promise_to_pay: 'info',
    disputed: 'danger',
    snoozed: 'warning',
    resolved: 'success',
};

const FOLLOW_UP_LABEL: Record<string, string> = {
    open: 'Follow-up: open',
    promise_to_pay: 'Follow-up: promise to pay',
    disputed: 'Follow-up: disputed (in review)',
    snoozed: 'Follow-up: snoozed',
    resolved: 'Follow-up: resolved',
};

const accountingTone = (status: string | null | undefined): 'success' | 'warning' | 'danger' | 'info' | 'neutral' => {
    switch ((status || '').toLowerCase()) {
        case 'paid': return 'success';
        case 'partially paid': return 'warning';
        case 'overdue': return 'danger';
        case 'credited': return 'info';
        case 'void': case 'reversed': return 'neutral';
        default: return 'info';
    }
};

export const InvoiceResolutionDrawer: React.FC<InvoiceResolutionDrawerProps> = ({ invoice, firmId, onClose, onDone }) => {
    const { currentUser, bearerToken } = useAuth();
    const { addToast } = useUI();
    const [pane, setPane] = useState<Pane>('actions');
    const [subForm, setSubForm] = useState<SubForm>(null);
    const [busy, setBusy] = useState(false);

    // Amounts (naira, the subledger convention) — ONE source of truth.
    const total = invoiceTotalAmount(invoice as any);
    const outstanding = invoiceOutstanding(invoice as any);
    const isSettled = outstanding <= 0;

    // Who may issue credits/waivers directly (server re-checks — this only
    // chooses which UI to offer).
    const role = String((currentUser as any)?.role || '');
    const canIssueCreditsDirectly = role === 'Admin' || role === 'Founder';

    // Live workflow state. NOTE: the query itself lives in <FollowUpStatus>
    // below, NOT here — a useQuery error is thrown by the component that
    // calls the hook, so keeping it in this component would let a failed
    // supplementary query take the whole drawer (and the page behind it)
    // down. Each query is isolated behind its own SectionErrorBoundary.

    const recordPayment = useMutation(api.financialIntegrity.recordInvoicePayment);
    const issueCredit = useMutation(api.creditNotes.issueCreditNote);
    const setFollowUp = useMutation(api.invoiceFollowUps.setFollowUpStatus);
    const requestApproval = useMutation(api.financialApprovals.requestApproval);

    // Brief §2.3: Escape closes the drawer, but NEVER while a financial
    // mutation is in flight — a payment or credit note must not be abandoned
    // half-recorded by a stray keypress.
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || busy) return;
            event.preventDefault();
            onClose();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [busy, onClose]);

    // ── Local sub-form state ────────────────────────────────────────────
    const [amountInput, setAmountInput] = useState<string>('');
    const [reasonInput, setReasonInput] = useState<string>('');
    const [dateInput, setDateInput] = useState<string>('');
    const [creditCategory, setCreditCategory] = useState<string>('billing_error');

    const resetForm = () => { setSubForm(null); setAmountInput(''); setReasonInput(''); setDateInput(''); };

    const runAction = async (label: string, fn: () => Promise<any>) => {
        setBusy(true);
        try {
            await fn();
            addToast(`${label} — recorded with a permanent audit entry.`, { type: 'success' });
            resetForm();
            onDone?.({ action: label });
        } catch (e: any) {
            addToast(e?.message || `${label} failed.`, { type: 'error' });
        } finally {
            setBusy(false);
        }
    };

    // ── The nine actions (§4.1) ─────────────────────────────────────────

    const recordFullPayment = () => {
        if (isSettled) { addToast('This invoice is already fully settled.', { type: 'info' }); return; }
        void runAction('Full payment recorded', async () => {
            await recordPayment({
                invoiceId: String(invoice.id),
                amount: outstanding,
                paymentMethod: 'manual',
                note: 'Full payment recorded from the invoice resolution drawer',
                userEmail: currentUser?.email ?? undefined,
                sessionToken: bearerToken ?? undefined,
            } as any);
        });
    };

    const recordPartialPayment = () => {
        const amt = Number(amountInput);
        if (!Number.isFinite(amt) || amt <= 0) { addToast('Enter a positive amount.', { type: 'error' }); return; }
        if (amt > outstanding) { addToast(`A single payment cannot exceed the outstanding balance (${formatNaira(outstanding)}). Record the remainder as a new payment or a credit note.`, { type: 'error' }); return; }
        void runAction('Partial payment recorded', async () => {
            await recordPayment({
                invoiceId: String(invoice.id),
                amount: amt,
                paymentMethod: 'manual',
                note: reasonInput ? `Partial payment — ${reasonInput}` : 'Partial payment recorded from the invoice resolution drawer',
                userEmail: currentUser?.email ?? undefined,
                sessionToken: bearerToken ?? undefined,
            } as any);
        });
    };

    const issueCreditFor = (category: 'waiver' | 'write_off' | string) => {
        const amt = Number(amountInput);
        const reason = reasonInput.trim();
        if (!Number.isFinite(amt) || amt <= 0) { addToast('Enter a positive credit amount.', { type: 'error' }); return; }
        if (amt > outstanding) { addToast('A credit note cannot exceed the outstanding balance.', { type: 'error' }); return; }
        if (reason.length < 5) { addToast('A credit note requires a reason (min 5 characters) — it is the audit trail.', { type: 'error' }); return; }
        void runAction(`${category === 'waiver' ? 'Waiver' : 'Credit note'} issued`, async () => {
            await issueCredit({
                firmId,
                invoiceId: String(invoice.id),
                amount: amt,
                reason,
                category: category as any,
                userEmail: currentUser?.email ?? undefined,
                sessionToken: bearerToken ?? undefined,
            } as any);
        });
    };

    const requestWaiverApproval = () => {
        const amt = Number(amountInput);
        const reason = reasonInput.trim();
        if (!Number.isFinite(amt) || amt <= 0) { addToast('Enter the waiver amount first.', { type: 'error' }); return; }
        if (reason.length < 5) { addToast('Describe why this waiver is justified (min 5 characters).', { type: 'error' }); return; }
        void runAction('Waiver approval requested', async () => {
            await requestApproval({
                firmId,
                approvalType: 'credit_note',
                title: `Waiver ${formatNaira(amt)} — ${invoice.invoiceNumber || 'invoice'}`,
                amountKobo: Math.round(amt * 100),
                payload: { invoiceId: String(invoice.id), category: 'waiver', amount: amt },
                requestReason: reason,
                targetTable: 'invoices',
                targetId: String(invoice.id),
                userEmail: currentUser?.email ?? undefined,
                sessionToken: bearerToken ?? undefined,
            } as any);
        });
    };

    const markDisputed = () => {
        const reason = reasonInput.trim();
        if (reason.length < 3) { addToast('A dispute requires a reason (what is contested?).', { type: 'error' }); return; }
        void runAction('Marked as disputed', async () => {
            await setFollowUp({
                firmId,
                targetType: 'invoice',
                targetId: String(invoice.id),
                targetNumber: invoice.invoiceNumber ?? undefined,
                status: 'disputed',
                disputeReason: reason,
                userEmail: currentUser?.email ?? undefined,
                sessionToken: bearerToken ?? undefined,
            } as any);
        });
    };

    const recordPromise = () => {
        if (!dateInput) { addToast('Pick the date payment is promised.', { type: 'error' }); return; }
        void runAction('Promise to pay recorded', async () => {
            await setFollowUp({
                firmId,
                targetType: 'invoice',
                targetId: String(invoice.id),
                targetNumber: invoice.invoiceNumber ?? undefined,
                status: 'promise_to_pay',
                promisedPayDate: dateInput,
                note: reasonInput.trim() || undefined,
                userEmail: currentUser?.email ?? undefined,
                sessionToken: bearerToken ?? undefined,
            } as any);
        });
    };

    const snoozeFollowUp = () => {
        if (!dateInput) { addToast('Pick the follow-up (wake-up) date.', { type: 'error' }); return; }
        void runAction('Follow-up snoozed', async () => {
            await setFollowUp({
                firmId,
                targetType: 'invoice',
                targetId: String(invoice.id),
                targetNumber: invoice.invoiceNumber ?? undefined,
                status: 'snoozed',
                snoozedUntil: dateInput,
                note: reasonInput.trim() || undefined,
                userEmail: currentUser?.email ?? undefined,
                sessionToken: bearerToken ?? undefined,
            } as any);
        });
    };

    const addInternalNote = () => {
        const note = reasonInput.trim();
        if (note.length < 3) { addToast('Write the note first.', { type: 'error' }); return; }
        void runAction('Internal note added', async () => {
            await setFollowUp({
                firmId,
                targetType: 'invoice',
                targetId: String(invoice.id),
                targetNumber: invoice.invoiceNumber ?? undefined,
                status: 'open',
                note,
                userEmail: currentUser?.email ?? undefined,
                sessionToken: bearerToken ?? undefined,
            } as any);
        });
    };

    // ── Rendering ───────────────────────────────────────────────────────

    const actionButton = (
        icon: React.ReactNode, label: string, hint: string,
        onClick: () => void,
        opts?: { tone?: 'primary' | 'ghost'; disabled?: boolean }
    ) => (
        <Button
            key={label}
            variant="ghost"
            onClick={onClick}
            disabled={busy || opts?.disabled}
            className={`!w-full !flex !items-center !gap-3 !px-3.5 !py-3 !rounded-lg border text-left !justify-start transition-colors disabled:opacity-40 ${
                opts?.tone === 'primary'
                    ? '!border-slate-200 dark:!border-zinc-700 !bg-slate-900 dark:!bg-zinc-100 hover:!bg-slate-800 dark:hover:!bg-zinc-200 !text-white dark:!text-zinc-900'
                    : '!border-hairline/70 dark:!border-zinc-800 !bg-white dark:!bg-zinc-900 hover:!bg-slate-50 dark:hover:!bg-zinc-800/70'
            }`}
        >
            <span className="p-1.5 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 flex-shrink-0">{icon}</span>
            <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-slate-800 dark:text-white">{label}</span>
                <span className="block text-2xs text-slate-500 dark:text-zinc-400 truncate">{hint}</span>
            </span>
            <ChevronRightIcon className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
        </Button>
    );

    return (
        <div className={`fixed inset-0 ${Z_CLASS.sidePanel} flex justify-end`} role="dialog" aria-modal="true" aria-label={`Resolve invoice ${invoice.invoiceNumber || ''}`}>
            <Button variant="ghost" className="!absolute !inset-0 !bg-black/40 backdrop-blur-sm !rounded-none cursor-default" onClick={() => { if (!busy) onClose(); }} aria-label="Close resolution drawer" />
            <aside className="relative h-full w-full max-w-md bg-surface dark:bg-zinc-950 border-l border-hairline dark:border-zinc-800 shadow-2xl flex flex-col">
                {/* Header — the two status axes, deliberately separate (§4.2). */}
                <div className="px-5 pt-4 pb-3 border-b border-hairline dark:border-zinc-800">
                    <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                            <p className="text-xs font-black uppercase tracking-widest text-slate-500 dark:text-zinc-400">Resolve invoice</p>
                            <p className="text-lg font-black text-slate-900 dark:text-white truncate">{invoice.invoiceNumber || 'Invoice'}</p>
                            <p className="text-2xs text-slate-500 dark:text-zinc-400 truncate">{invoice.client?.name || '—'}</p>
                        </div>
                        <Button variant="ghost" onClick={onClose} className="!p-2 !rounded-lg hover:!bg-slate-100 dark:hover:!bg-zinc-800 !text-slate-500" aria-label="Close">
                            <XIcon className="w-4 h-4" />
                        </Button>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                        <div className="rounded-lg border border-hairline dark:border-zinc-800 p-2.5">
                            <p className="text-2xs uppercase tracking-widest text-slate-400 font-bold">Accounting status</p>
                            <div className="mt-1"><Badge tone={accountingTone(invoice.status)} size="xs">{invoice.status || '—'}</Badge></div>
                            <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-1.5">The real financial position.</p>
                        </div>
                        <div className="rounded-lg border border-hairline dark:border-zinc-800 p-2.5">
                            <p className="text-2xs uppercase tracking-widest text-slate-400 font-bold">Follow-up status</p>
                            <div className="mt-1">
                                <SectionErrorBoundary sectionName="Invoice follow-up status">
                                    <FollowUpStatus firmId={firmId} invoiceId={String(invoice.id)} variant="badge" />
                                </SectionErrorBoundary>
                            </div>
                            <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-1.5">Workflow only — never money.</p>
                        </div>
                    </div>
                    <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
                        <div className="rounded-lg bg-slate-50 dark:bg-zinc-900 py-1.5">
                            <p className="text-2xs text-slate-400 font-bold uppercase">Total</p>
                            <p className="text-xs font-black text-slate-800 dark:text-white"><NairaSymbol />{formatNaira(total)}</p>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-zinc-900 py-1.5">
                            <p className="text-2xs text-slate-400 font-bold uppercase">Paid/credited</p>
                            <p className="text-xs font-black text-slate-800 dark:text-white"><NairaSymbol />{formatNaira(Math.max(0, total - outstanding))}</p>
                        </div>
                        <div className={`rounded-lg py-1.5 ${outstanding > 0 ? 'bg-status-danger/10' : 'bg-status-success/10'}`}>
                            <p className="text-2xs text-slate-400 font-bold uppercase">Outstanding</p>
                            <p className={`text-xs font-black ${outstanding > 0 ? 'text-status-danger' : 'text-status-success'}`}><NairaSymbol />{formatNaira(outstanding)}</p>
                        </div>
                    </div>
                    <SectionErrorBoundary sectionName="Invoice follow-up status">
                        <FollowUpStatus firmId={firmId} invoiceId={String(invoice.id)} variant="meta" />
                    </SectionErrorBoundary>
                </div>

                {/* Pane tabs */}
                <div className="px-5 py-2.5 border-b border-hairline dark:border-zinc-800 flex gap-2">
                    <Button variant={pane === 'actions' ? 'primary' : 'ghost'} size="sm" onClick={() => { setPane('actions'); }}>
                        Actions
                    </Button>
                    <Button variant={pane === 'history' ? 'primary' : 'ghost'} size="sm" onClick={() => { setPane('history'); resetForm(); }}>
                        <ClipboardListIcon className="w-3.5 h-3.5 mr-1.5" /> History
                    </Button>
                </div>

                <div className="flex-1 overflow-y-auto custom-scrollbar px-5 py-4 space-y-3">
                    {pane === 'actions' && !subForm && (
                        <>
                            {actionButton(<CheckCircleIcon className="w-4 h-4" />, 'Record full payment', `Settle the outstanding ${formatNaira(outstanding)} — posts to the ledger`, recordFullPayment, { tone: 'primary', disabled: isSettled })}
                            {actionButton(<ClockIcon className="w-4 h-4" />, 'Record partial payment', 'Part of the balance now, the rest later', () => { resetForm(); setAmountInput(String(outstanding)); setSubForm({ kind: 'partial' }); }, { disabled: isSettled })}
                            {actionButton(<DocumentIcon className="w-4 h-4" />, 'Issue credit note', 'Billing correction, goodwill or service failure', () => { resetForm(); setCreditCategory('billing_error'); setSubForm({ kind: 'credit', category: 'billing_error' }); }, { disabled: isSettled })}
                            {actionButton(<BanIcon className="w-4 h-4" />, 'Apply approved waiver', canIssueCreditsDirectly ? 'Write the obligation off with a reason' : 'Raise a maker-checker waiver request', () => { resetForm(); setSubForm({ kind: 'credit', category: 'waiver' }); }, { disabled: isSettled })}
                            {actionButton(<WarningIcon className="w-4 h-4" />, 'Mark as disputed', 'Contested — stays visible in the review queue', () => { resetForm(); setSubForm({ kind: 'dispute' }); })}
                            {actionButton(<ClockIcon className="w-4 h-4" />, 'Record promise to pay', 'Hides until the promised date passes unpaid', () => { resetForm(); setSubForm({ kind: 'promise' }); }, { disabled: isSettled })}
                            {actionButton(<PauseIcon className="w-4 h-4" />, 'Snooze follow-up', 'Returns to Needs Attention on the wake-up date', () => { resetForm(); setSubForm({ kind: 'snooze' }); }, { disabled: isSettled })}
                            {actionButton(<NotesIcon className="w-4 h-4" />, 'Add internal note', 'Context for the team — audited', () => { resetForm(); setSubForm({ kind: 'note' }); })}
                        </>
                    )}

                    {pane === 'actions' && subForm?.kind === 'partial' && (
                        <div className="space-y-3">
                            <p className="text-sm font-black text-slate-800 dark:text-white">Record partial payment</p>
                            <label className="block">
                                <span className="text-2xs font-bold uppercase tracking-widest text-slate-400">Amount ({formatNaira(outstanding)} outstanding)</span>
                                <Input type="number" min="0" step="0.01" value={amountInput} onChange={(e) => setAmountInput((e.target as HTMLInputElement).value)} inputMode="decimal"
                                    className="mt-1 w-full rounded-lg text-sm" />
                            </label>
                            <label className="block">
                                <span className="text-2xs font-bold uppercase tracking-widest text-slate-400">Note (optional)</span>
                                <Input type="text" value={reasonInput} onChange={(e) => setReasonInput((e.target as HTMLInputElement).value)} placeholder="e.g. part-payment by transfer"
                                    className="mt-1 w-full rounded-lg text-sm" />
                            </label>
                            <p className="text-2xs text-slate-400">A payment cannot exceed the outstanding balance — the ledger refuses overpayments.</p>
                            <div className="flex gap-2">
                                <Button size="sm" onClick={recordPartialPayment} disabled={busy}>Record payment</Button>
                                <Button size="sm" variant="ghost" onClick={resetForm} disabled={busy}>Cancel</Button>
                            </div>
                        </div>
                    )}

                    {pane === 'actions' && subForm?.kind === 'credit' && (
                        <div className="space-y-3">
                            <p className="text-sm font-black text-slate-800 dark:text-white">
                                {subForm.category === 'waiver' ? 'Apply approved waiver' : 'Issue credit note'}
                            </p>
                            <label className="block">
                                <span className="text-2xs font-bold uppercase tracking-widest text-slate-400">Amount</span>
                                <Input type="number" min="0" step="0.01" value={amountInput} onChange={(e) => setAmountInput((e.target as HTMLInputElement).value)} inputMode="decimal"
                                    className="mt-1 w-full rounded-lg text-sm" />
                            </label>
                            <label className="block">
                                <span className="text-2xs font-bold uppercase tracking-widest text-slate-400">Category</span>
                                <Select value={creditCategory} onChange={(e) => { setCreditCategory(e.target.value); setSubForm({ kind: 'credit', category: (e.target as HTMLSelectElement).value as any }); }}
                                    selectClassName="mt-1 w-full rounded-lg text-sm">
                                    <option value="billing_error">Billing error</option>
                                    <option value="goodwill">Goodwill</option>
                                    <option value="service_failure">Service failure</option>
                                    <option value="waiver">Waiver (approved write-off)</option>
                                    <option value="write_off">Write-off</option>
                                    <option value="other">Other</option>
                                </Select>
                            </label>
                            <label className="block">
                                <span className="text-2xs font-bold uppercase tracking-widest text-slate-400">Reason (required — audit trail)</span>
                                <Textarea value={reasonInput} onChange={(e) => setReasonInput((e.target as HTMLTextAreaElement).value)} rows={3} minLength={5}
                                    placeholder="Why is revenue being reduced on this invoice?"
                                    className="mt-1 w-full rounded-lg text-sm" />
                            </label>
                            {canIssueCreditsDirectly ? (
                                <>
                                    <p className="text-2xs text-slate-400">You are an Admin/Founder — the credit issues immediately with its own ledger entry.</p>
                                    <div className="flex gap-2">
                                        <Button size="sm" onClick={() => issueCreditFor(subForm.category)} disabled={busy}>Issue {subForm.category === 'waiver' ? 'waiver' : 'credit note'}</Button>
                                        <Button size="sm" variant="ghost" onClick={resetForm} disabled={busy}>Cancel</Button>
                                    </div>
                                </>
                            ) : (
                                <>
                                    <p className="text-2xs text-slate-400">Credits and waivers need an Admin/Founder, or an approved maker-checker request. Raise the request here — an Admin/Founder reviews it in Financials → Reports → Approvals.</p>
                                    <div className="flex gap-2">
                                        <Button size="sm" onClick={requestWaiverApproval} disabled={busy}>Request approval</Button>
                                        <Button size="sm" variant="ghost" onClick={resetForm} disabled={busy}>Cancel</Button>
                                    </div>
                                </>
                            )}
                        </div>
                    )}

                    {pane === 'actions' && subForm?.kind === 'dispute' && (
                        <div className="space-y-3">
                            <p className="text-sm font-black text-slate-800 dark:text-white">Mark as disputed</p>
                            <label className="block">
                                <span className="text-2xs font-bold uppercase tracking-widest text-slate-400">What is contested? (required)</span>
                                <Textarea value={reasonInput} onChange={(e) => setReasonInput((e.target as HTMLTextAreaElement).value)} rows={3}
                                    className="mt-1 w-full rounded-lg text-sm" />
                            </label>
                            <p className="text-2xs text-slate-400">A disputed invoice is NOT paid — it stays visible in review and keeps accruing on the outstanding figures.</p>
                            <div className="flex gap-2">
                                <Button size="sm" onClick={markDisputed} disabled={busy}>Mark disputed</Button>
                                <Button size="sm" variant="ghost" onClick={resetForm} disabled={busy}>Cancel</Button>
                            </div>
                        </div>
                    )}

                    {pane === 'actions' && subForm?.kind === 'promise' && (
                        <div className="space-y-3">
                            <p className="text-sm font-black text-slate-800 dark:text-white">Record promise to pay</p>
                            <label className="block">
                                <span className="text-2xs font-bold uppercase tracking-widest text-slate-400">Payment promised by</span>
                                <Input type="date" value={dateInput} onChange={(e) => setDateInput((e.target as HTMLInputElement).value)}
                                    className="mt-1 w-full rounded-lg text-sm" />
                            </label>
                            <label className="block">
                                <span className="text-2xs font-bold uppercase tracking-widest text-slate-400">Note (optional)</span>
                                <Input type="text" value={reasonInput} onChange={(e) => setReasonInput((e.target as HTMLInputElement).value)}
                                    className="mt-1 w-full rounded-lg text-sm" />
                            </label>
                            <p className="text-2xs text-slate-400">A promise is NOT a payment. If the promised date passes without payment, the invoice resurfaces in Needs Attention automatically.</p>
                            <div className="flex gap-2">
                                <Button size="sm" onClick={recordPromise} disabled={busy}>Record promise</Button>
                                <Button size="sm" variant="ghost" onClick={resetForm} disabled={busy}>Cancel</Button>
                            </div>
                        </div>
                    )}

                    {pane === 'actions' && subForm?.kind === 'snooze' && (
                        <div className="space-y-3">
                            <p className="text-sm font-black text-slate-800 dark:text-white">Snooze follow-up</p>
                            <label className="block">
                                <span className="text-2xs font-bold uppercase tracking-widest text-slate-400">Wake-up date</span>
                                <Input type="date" value={dateInput} onChange={(e) => setDateInput((e.target as HTMLInputElement).value)}
                                    className="mt-1 w-full rounded-lg text-sm" />
                            </label>
                            <p className="text-2xs text-slate-400">A snooze is NOT a cancellation — the obligation returns to Needs Attention on the wake-up date and stays on every outstanding figure meanwhile.</p>
                            <div className="flex gap-2">
                                <Button size="sm" onClick={snoozeFollowUp} disabled={busy}>Snooze</Button>
                                <Button size="sm" variant="ghost" onClick={resetForm} disabled={busy}>Cancel</Button>
                            </div>
                        </div>
                    )}

                    {pane === 'actions' && subForm?.kind === 'note' && (
                        <div className="space-y-3">
                            <p className="text-sm font-black text-slate-800 dark:text-white">Add internal note</p>
                            <label className="block">
                                <Textarea value={reasonInput} onChange={(e) => setReasonInput((e.target as HTMLTextAreaElement).value)} rows={4}
                                    placeholder="Context for the team…"
                                    className="mt-1 w-full rounded-lg text-sm" />
                            </label>
                            <div className="flex gap-2">
                                <Button size="sm" onClick={addInternalNote} disabled={busy}>Save note</Button>
                                <Button size="sm" variant="ghost" onClick={resetForm} disabled={busy}>Cancel</Button>
                            </div>
                        </div>
                    )}

                    {pane === 'history' && (
                        <SectionErrorBoundary sectionName="Invoice transaction history">
                            <HistoryPane firmId={firmId} invoiceId={String(invoice.id)} />
                        </SectionErrorBoundary>
                    )}
                </div>
            </aside>
        </div>
    );
};

/* ──────────────────────────────────────────────────────────────────────────
 * Isolated query sections (brief §1.2).
 *
 * Each of these owns exactly one Convex query and is mounted inside a
 * SectionErrorBoundary, so a failed supplementary query degrades to an
 * inline, retryable card instead of unmounting the drawer (and the page
 * behind it). Authentication failures surface as the error card — they are
 * never coerced into a successful-looking empty list.
 * ────────────────────────────────────────────────────────────────────────── */

const followUpQueryArgs = (firmId: string, invoiceId: string, sessionToken: string | undefined, userEmail: string | undefined) =>
    ({ firmId, targetType: 'invoice' as const, targetId: String(invoiceId), sessionToken, userEmail });

/** The live follow-up state, as either a badge or the one-line explanation. */
const FollowUpStatus: React.FC<{
    firmId: string;
    invoiceId: string;
    variant: 'badge' | 'meta';
}> = ({ firmId, invoiceId, variant }) => {
    const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };
    // THE FIX (brief §1.1): this query previously omitted sessionToken, so
    // requireStaffCaller (strict identity mode) rejected it and the drawer
    // crashed on open. The bearer token is the verified session credential —
    // a caller-supplied email is never an acceptable substitute.
    const followUp = useQuery(
        api.invoiceFollowUps.getFollowUp,
        followUpQueryArgs(firmId, invoiceId, bearerToken ?? undefined, currentUser?.email ?? undefined),
    ) as any | undefined;

    const status = String(followUp?.status || 'open');

    if (variant === 'badge') {
        if (followUp === undefined) return <span className="text-2xs text-slate-400">Loading…</span>;
        return <Badge tone={FOLLOW_UP_TONE[status] || 'neutral'} size="xs">{status.replace(/_/g, ' ')}</Badge>;
    }

    const meta: Record<string, string | null> = {
        promise_to_pay: followUp?.promisedPayDate ? `payment promised by ${followUp.promisedPayDate}` : null,
        snoozed: followUp?.snoozedUntil ? `follow-up resumes ${followUp.snoozedUntil}` : null,
        disputed: followUp?.disputeReason || null,
        resolved: followUp?.resolvedAt ? 'resolved' : null,
    };
    if (!meta[status]) return null;
    return <p className="mt-2 text-2xs text-slate-500 dark:text-zinc-400">{meta[status]}</p>;
};

/** Credit notes + audit trail for the invoice, each query isolated. */
const HistoryPane: React.FC<{ firmId: string; invoiceId: string }> = ({ firmId, invoiceId }) => {
    const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };

    const audit = useQuery(
        api.financialIntegrity.getFinancialAuditLog,
        {
            firmId,
            tableName: 'invoices',
            recordId: String(invoiceId),
            limit: 60,
            userEmail: currentUser?.email ?? undefined,
            sessionToken: bearerToken ?? undefined,
        },
    ) as any[] | undefined;

    const credits = useQuery(
        api.creditNotes.listCreditNotes,
        {
            firmId,
            invoiceId: String(invoiceId),
            limit: 50,
            userEmail: currentUser?.email ?? undefined,
            sessionToken: bearerToken ?? undefined,
        },
    ) as any[] | undefined;

    const creditRows = useMemo(() => (Array.isArray(credits) ? credits : []), [credits]);
    const auditRows = useMemo(() => (Array.isArray(audit) ? audit : []), [audit]);

    return (
        <div className="space-y-4">
            {creditRows.length > 0 && (
                <div>
                    <p className="text-2xs font-black uppercase tracking-widest text-slate-400 mb-1.5">Credit notes</p>
                    <ul className="space-y-1.5">
                        {creditRows.map((c: any) => (
                            <li key={String(c._id)} className="rounded-lg border border-hairline dark:border-zinc-800 px-3 py-2">
                                <p className="text-xs font-bold text-slate-800 dark:text-white">{c.creditNumber} — <NairaSymbol />{formatNaira((c.amountKobo || 0) / 100)} <span className="text-slate-400 font-normal">({String(c.category || 'other').replace(/_/g, ' ')})</span></p>
                                <p className="text-2xs text-slate-500 dark:text-zinc-400">{c.reason}</p>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            <div>
                <p className="text-2xs font-black uppercase tracking-widest text-slate-400 mb-1.5">Audit trail</p>
                {auditRows.length === 0 ? (
                    <p className="text-2xs text-slate-400">No recorded actions on this invoice yet.</p>
                ) : (
                    <ul className="space-y-1.5">
                        {auditRows.map((row: any) => (
                            <li key={String(row._id)} className="rounded-lg border border-hairline dark:border-zinc-800 px-3 py-2">
                                <p className="text-xs font-bold text-slate-800 dark:text-white">{String(row.action || row.operation || 'event').replace(/_/g, ' ')}</p>
                                <p className="text-2xs text-slate-500 dark:text-zinc-400">
                                    {row.actorEmail || row.userEmail || 'system'} · {row.createdAt ? new Date(Number(row.createdAt) || row.createdAt).toLocaleString() : ''}
                                </p>
                                {row.reason && <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">Reason: {row.reason}</p>}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
};

export default InvoiceResolutionDrawer;

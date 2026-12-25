import React, { useMemo, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { CalendarClock, FileX2, Flag, PenLine, ShieldQuestion } from 'lucide-react';
import type { Invoice } from '../../types';
import { Z_CLASS } from '../../overlays/constants';
import { useAuth } from '../../contexts/AuthContext';
import { formatNaira } from '../../utils/formatting';
import { invoiceOutstanding } from '../../utils/invoiceFinancials';
import { Button, Input, MoneyInput, Select, Textarea } from '../ui';
import { useModalDismiss } from '../../hooks/useModalDismiss';

// ── ATRIUM FINANCIALS (master spec §10.2): follow-up + credit-note actions ──
// Two OPERATIONAL controls that live beside (never inside) the accounting:
//   • FollowUpModal — promise to pay / disputed / snoozed / resolved. Writes
//     ONLY to invoice_follow_ups; the invoice's money fields are untouched
//     (the server mutation cannot touch them, and the audit row says so).
//   • CreditNoteModal — issues a real, numbered credit note (CN-xxxx) with a
//     required reason + category. Reduces the invoice's outstanding through
//     creditedAmount and posts its own balanced GL journal.
// Built on the ui/ primitives (ADR-0004: new code adopts the layer).

const FOLLOW_UP_ACTIONS = [
    { key: 'promise_to_pay', label: 'Promise to pay', icon: CalendarClock, tone: 'text-blue-600', hint: 'Hides until the promised date passes unpaid, then resurfaces.' },
    { key: 'disputed', label: 'Mark as disputed', icon: Flag, tone: 'text-rose-600', hint: 'Stays visible in the review queue — disputes never hide.' },
    { key: 'snoozed', label: 'Snooze follow-up', icon: ShieldQuestion, tone: 'text-amber-600', hint: 'Hidden until the wake-up date, then it resurfaces. The debt stays exactly where it is.' },
    { key: 'resolved', label: 'Mark resolved', icon: FileX2, tone: 'text-emerald-600', hint: 'Closes the follow-up only — the accounting balance is unchanged.' },
] as const;

type FollowUpKey = typeof FOLLOW_UP_ACTIONS[number]['key'];

export const FollowUpModal: React.FC<{
    invoice: Invoice;
    onClose: () => void;
    onDone?: (info: { status: string }) => void;
}> = ({ invoice, onClose, onDone }) => {
    const [action, setAction] = useState<FollowUpKey | null>(null);
    const [date, setDate] = useState('');
    const [note, setNote] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };
    const setFollowUpStatus = useMutation(api.invoiceFollowUps.setFollowUpStatus);
    // Brief §2.3: click-outside / Escape / focus restore, blocked while busy.
    const { onBackdropClick, panelProps } = useModalDismiss({
        open: true,
        onClose,
        busy,
        ariaLabel: `Follow up on ${invoice.invoiceNumber}`,
    });

    const todayISO = new Date().toISOString().slice(0, 10);
    const needsDate = action === 'promise_to_pay' || action === 'snoozed';

    const submit = async () => {
        if (!action) { setError('Choose what happens next.'); return; }
        if (needsDate && !date) {
            setError(action === 'promise_to_pay'
                ? 'A promise to pay needs the promised date — that is what makes it resurface when broken.'
                : 'A snooze needs the wake-up date — a snooze with no end would hide a debt forever.');
            return;
        }
        if ((action === 'disputed' || action === 'resolved') && note.trim().length < 3) {
            setError('A short note is required so the next person knows what happened.');
            return;
        }
        setBusy(true);
        try {
            await setFollowUpStatus({
                firmId: invoice.firmId,
                targetType: 'invoice',
                targetId: invoice.id,
                targetNumber: invoice.invoiceNumber,
                status: action,
                note: note.trim() || undefined,
                promisedPayDate: action === 'promise_to_pay' ? date : undefined,
                snoozedUntil: action === 'snoozed' ? date : undefined,
                disputeReason: action === 'disputed' ? note.trim() : undefined,
                userEmail: currentUser?.email ?? undefined,
                sessionToken: bearerToken ?? undefined,
            });
            onDone?.({ status: action });
            onClose();
        } catch (e: any) {
            setError(e?.message || 'The follow-up could not be recorded.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center bg-black/60 p-4`} onClick={onBackdropClick}>
            <div className="bg-white dark:bg-zinc-800 rounded-2xl shadow-2xl max-w-lg w-full p-6" {...panelProps}>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-1 flex items-center gap-2">
                    <PenLine className="w-5 h-5 text-primary-500" /> Follow up on {invoice.invoiceNumber}
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed mb-4">
                    Follow-up state is OPERATIONAL only — the invoice keeps its exact outstanding
                    balance no matter what you pick here. An unpaid invoice never becomes paid
                    because it was snoozed, disputed or promised.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
                    {FOLLOW_UP_ACTIONS.map((a) => {
                        const Icon = a.icon;
                        const active = action === a.key;
                        return (
                            <Button
                                key={a.key}
                                type="button"
                                variant={active ? 'primary' : 'secondary'}
                                onClick={() => { setAction(a.key); setError(''); }}
                                className={`!justify-start text-left !h-auto !py-3 ${active ? '!bg-primary-50 dark:!bg-primary-500/10 !text-primary-700 dark:!text-primary-300 !border-primary-500' : '!items-start'}`}
                            >
                                <span className={`flex items-center gap-1.5 text-sm font-bold ${a.tone}`}>
                                    <Icon className="w-4 h-4" /> {a.label}
                                </span>
                                <span className="block text-2xs text-slate-500 dark:text-zinc-400 mt-1 leading-snug font-normal">{a.hint}</span>
                            </Button>
                        );
                    })}
                </div>
                {needsDate && (
                    <Input
                        type="date"
                        min={todayISO}
                        value={date}
                        onChange={(e) => { setDate((e.target as HTMLInputElement).value); if (error) setError(''); }}
                        label={action === 'promise_to_pay' ? 'Promised payment date' : 'Snooze until'}
                        required
                        containerClassName="mb-3"
                    />
                )}
                <Textarea
                    rows={2}
                    value={note}
                    onChange={(e) => { setNote((e.target as HTMLTextAreaElement).value); if (error) setError(''); }}
                    label={`Note ${action === 'disputed' || action === 'resolved' ? '(required)' : '(optional)'}`}
                    required={action === 'disputed' || action === 'resolved'}
                    placeholder="e.g. Tenant promised bank transfer on the 5th; verified by WhatsApp"
                    containerClassName="mb-2"
                />
                {error && <p className="text-xs text-rose-500 mt-1.5">{error}</p>}
                <div className="flex gap-3 mt-5">
                    <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>Cancel</Button>
                    <Button type="button" variant="primary" className="flex-1" loading={busy} onClick={submit}>
                        Record follow-up
                    </Button>
                </div>
            </div>
        </div>
    );
};

const CREDIT_CATEGORIES = [
    { key: 'billing_error', label: 'Billing error' },
    { key: 'service_failure', label: 'Service failure' },
    { key: 'goodwill', label: 'Goodwill adjustment' },
    { key: 'waiver', label: 'Approved waiver' },
    { key: 'write_off', label: 'Write-off (authorised)' },
    { key: 'other', label: 'Other (explain in the reason)' },
] as const;

export const CreditNoteModal: React.FC<{
    invoice: Invoice;
    onClose: () => void;
    onIssued?: (info: { creditNumber?: string }) => void;
}> = ({ invoice, onClose, onIssued }) => {
    const [amount, setAmount] = useState<number | null>(null);
    const [category, setCategory] = useState<'billing_error' | 'goodwill' | 'service_failure' | 'waiver' | 'write_off' | 'other'>('billing_error');
    const [reason, setReason] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };
    const issueCreditNote = useMutation(api.creditNotes.issueCreditNote);
    // Brief §2.3: click-outside / Escape / focus restore, blocked while busy.
    const { onBackdropClick, panelProps } = useModalDismiss({
        open: true,
        onClose,
        busy,
        ariaLabel: `Credit note for ${invoice.invoiceNumber}`,
    });

    const outstanding = useMemo(() => invoiceOutstanding(invoice as any), [invoice]);
    const vatComponent = useMemo(() => {
        // When VAT applies, the credit reduces output VAT pro-rata so the
        // GL credit-note journal splits fee vs VAT correctly.
        const total = invoice.total_amount ?? ((invoice.subTotal ?? 0) + (invoice.taxAmount ?? 0));
        const a = Number(amount) || 0;
        if (!(total > 0) || !(a > 0)) return 0;
        return Math.min(invoice.taxAmount ?? 0, Math.round(((invoice.taxAmount ?? 0) / total) * a * 100) / 100);
    }, [amount, invoice]);

    const submit = async () => {
        const a = Number(amount);
        if (!Number.isFinite(a) || a <= 0) { setError('Enter the amount to credit.'); return; }
        if (a > outstanding) {
            setError(`A credit cannot exceed the outstanding balance of ₦${outstanding.toLocaleString()}.`);
            return;
        }
        if (reason.trim().length < 5) { setError('A reason (min 5 characters) is required — it is the audit trail explaining why revenue was reduced.'); return; }
        setBusy(true);
        try {
            const result = await issueCreditNote({
                firmId: invoice.firmId,
                invoiceId: invoice.id,
                amount: a,
                reason: reason.trim(),
                category,
                taxComponent: vatComponent > 0 ? vatComponent : undefined,
                userEmail: currentUser?.email ?? undefined,
                sessionToken: bearerToken ?? undefined,
            });
            onIssued?.({ creditNumber: result?.creditNumber });
            onClose();
        } catch (e: any) {
            setError(e?.message || 'The credit note could not be issued.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center bg-black/60 p-4`} onClick={onBackdropClick}>
            <div className="bg-white dark:bg-zinc-800 rounded-2xl shadow-2xl max-w-md w-full p-6" {...panelProps}>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-1 flex items-center gap-2">
                    <FileX2 className="w-5 h-5 text-amber-500" /> Credit note — {invoice.invoiceNumber}
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed mb-4">
                    A credit note is a separate, individually numbered document (CN-xxxx) linked to this
                    invoice. It reduces the outstanding balance and posts its own balanced journal — the
                    invoice's history is never rewritten. Outstanding before credit: <strong>{formatNaira(outstanding)}</strong>.
                </p>
                <MoneyInput
                    label="Amount to credit (₦)"
                    value={amount}
                    onChange={(v) => { setAmount(v); if (error) setError(''); }}
                    min={0.01}
                    max={outstanding}
                    containerClassName="mb-2"
                />
                {vatComponent > 0 && (
                    <p className="text-2xs text-slate-500 dark:text-zinc-400 mb-2">VAT component of this credit: {formatNaira(vatComponent)} (pro-rata — the GL journal splits fee vs output VAT).</p>
                )}
                <Select
                    label="Category"
                    value={category}
                    onChange={(e) => setCategory(String((e.target as HTMLSelectElement).value) as 'billing_error' | 'goodwill' | 'service_failure' | 'waiver' | 'write_off' | 'other')}
                    options={CREDIT_CATEGORIES.map((c) => ({ value: c.key, label: c.label }))}
                    containerClassName="mb-3"
                />
                <Textarea
                    rows={2}
                    value={reason}
                    onChange={(e) => { setReason((e.target as HTMLTextAreaElement).value); if (error) setError(''); }}
                    label="Reason (required — the audit trail)"
                    required
                    placeholder="e.g. Duplicate demand for March — agreed credit against SC-0142"
                    containerClassName="mb-2"
                />
                {error && <p className="text-xs text-rose-500 mt-1.5">{error}</p>}
                <div className="flex gap-3 mt-5">
                    <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>Cancel</Button>
                    <Button type="button" variant="primary" className="flex-1" loading={busy} onClick={submit}>
                        Issue credit note
                    </Button>
                </div>
            </div>
        </div>
    );
};

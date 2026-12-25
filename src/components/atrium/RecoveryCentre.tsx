/**
 * Defaulters / Recovery Centre (brief §4).
 *
 * ONE operational view over obligations that already exist — it creates no
 * ledger, no invoice and no competing accounting record. Every row is derived
 * from the live invoice / service-charge records by the shared classification
 * in utils/accountsRecovery.ts (the same one the Defaults KPI uses), so the
 * queue and the number announcing it can never disagree.
 *
 * Stages are operational, not legal deadlines. No statutory Nigerian grace
 * period is invented: the only grace applied is one the firm configured.
 *
 * Reminders are DELIBERATE user actions. Nothing here sends automatically
 * because an item appears in a queue. A reminder requires a real recipient
 * email — with none on file the action is disabled and says so, and an
 * unsuccessful send is never reported as success.
 */
import React, { useMemo, useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { Invoice, ServiceCharge } from '../../types';
import { useAuth } from '../../contexts/AuthContext';
import { formatNaira } from '../../utils/formatting';
import NairaSymbol from '../NairaSymbol';
import { Badge, Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui';
import {
    buildRecoveryItems,
    RecoveryItem,
    RecoveryStage,
    RECOVERY_STAGE_LABEL,
    REMINDER_STAGE_LABEL,
    ReminderStage,
} from '../../utils/accountsRecovery';

type RecoveryFilter = 'all' | 'upcoming' | 'overdue' | 'recovery' | 'disputed' | 'promise_broken' | 'snoozed';

const FILTERS: { key: RecoveryFilter; label: string }[] = [
    { key: 'all', label: 'All defaulters' },
    { key: 'upcoming', label: 'Upcoming' },
    { key: 'overdue', label: 'Overdue' },
    { key: 'recovery', label: 'Recovery' },
    { key: 'disputed', label: 'Disputed' },
    { key: 'promise_broken', label: 'Promise broken' },
    { key: 'snoozed', label: 'Snoozed' },
];

const stageTone = (stage: RecoveryStage): 'success' | 'warning' | 'danger' | 'info' | 'neutral' => {
    switch (stage) {
        case 'upcoming': return 'info';
        case 'due': return 'warning';
        case 'early_overdue': return 'warning';
        case 'recovery': return 'danger';
    }
};

export interface RecoveryCentreProps {
    firmId: string;
    invoices: Invoice[] | null | undefined;
    serviceCharges?: ServiceCharge[] | null | undefined;
    /** Emails by contact id, used for the missing-email guard. */
    contactEmails?: Record<string, string | undefined>;
    /** Origin classifier for invoices whose `product` field is absent. */
    invoiceOrigin?: (invoice: Invoice) => 'legal' | 'property';
    origin?: 'legal' | 'property' | 'combined';
    /** Opens the existing resolution drawer for an invoice. */
    onOpenInvoice?: (invoiceId: string) => void;
    /** Sends an invoice reminder through the existing audited channel. */
    onSendReminder?: (invoiceId: string) => Promise<void> | void;
}

export const RecoveryCentre: React.FC<RecoveryCentreProps> = ({
    firmId,
    invoices,
    serviceCharges,
    contactEmails,
    invoiceOrigin,
    origin = 'combined',
    onOpenInvoice,
    onSendReminder,
}) => {
    const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };
    const [filter, setFilter] = useState<RecoveryFilter>('all');
    // Per-item send state: 'idle' | 'sending' | 'sent'. A sent item stays
    // blocked for the session — deliberate duplicate-send protection.
    const [sendState, setSendState] = useState<Record<string, 'sending' | 'sent'>>({});

    const followUps = useQuery(
        api.invoiceFollowUps.listFollowUps,
        firmId
            ? { firmId, userEmail: currentUser?.email ?? undefined, sessionToken: bearerToken ?? undefined }
            : 'skip',
    ) as any[] | undefined;

    const items = useMemo(
        () => buildRecoveryItems({ invoices, serviceCharges, origin, invoiceOrigin }),
        [invoices, serviceCharges, origin, invoiceOrigin],
    );

    const followUpByTarget = useMemo(() => {
        const map = new Map<string, any>();
        for (const row of followUps || []) {
            if (!row?.targetId) continue;
            // Rows are newest-first; keep the newest per target.
            if (!map.has(String(row.targetId))) map.set(String(row.targetId), row);
        }
        return map;
    }, [followUps]);

    const filtered = useMemo(() => {
        return items.filter((item) => {
            const fu = item.kind === 'invoice' ? followUpByTarget.get(item.recordId) : undefined;
            switch (filter) {
                case 'all': return true;
                case 'upcoming': return item.stage === 'upcoming';
                case 'overdue': return item.daysOverdue > 0;
                case 'recovery': return item.stage === 'recovery';
                case 'disputed': return fu?.status === 'disputed';
                case 'promise_broken':
                    return fu?.status === 'promise_to_pay' && fu?.surfaces === true;
                case 'snoozed': return fu?.status === 'snoozed' && fu?.visible !== false;
                default: return true;
            }
        });
    }, [items, filter, followUpByTarget]);

    const sendReminder = async (item: RecoveryItem) => {
        if (!onSendReminder || item.kind !== 'invoice') return;
        if (sendState[item.key]) return; // already sending/sent
        setSendState((s) => ({ ...s, [item.key]: 'sending' }));
        try {
            await onSendReminder(item.recordId);
            setSendState((s) => ({ ...s, [item.key]: 'sent' }));
        } catch {
            setSendState((s) => { const next = { ...s }; delete next[item.key]; return next; });
        }
    };

    const emailFor = (item: RecoveryItem): string | undefined => {
        if (item.kind !== 'invoice') return undefined;
        const invoice = (invoices || []).find((i) => String(i.id) === item.recordId);
        const contactId = invoice?.client?.id;
        return contactId ? contactEmails?.[contactId] : undefined;
    };

    return (
        <div className="space-y-3" data-testid="recovery-centre">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h3 className="text-base font-black text-slate-900 dark:text-white">Defaulters &amp; Recovery</h3>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 max-w-2xl">
                        Obligations with money still outstanding, grouped by how far past the due date they are.
                        Stages are operational milestones, not statutory deadlines — the balance itself never changes
                        until a payment or credit note is recorded.
                    </p>
                </div>
                <Badge tone="danger" size="sm">{items.length} outstanding</Badge>
            </div>

            {/* Filters */}
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Recovery filters">
                {FILTERS.map((f) => (
                    <button
                        key={f.key}
                        type="button"
                        role="tab"
                        aria-selected={filter === f.key}
                        onClick={() => setFilter(f.key)}
                        className={`px-2.5 py-1 rounded-full text-2xs font-bold transition-colors ${
                            filter === f.key
                                ? 'bg-primary-600 text-white'
                                : 'bg-white dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 border border-slate-200 dark:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-700'
                        }`}
                    >
                        {f.label}
                    </button>
                ))}
            </div>

            {filtered.length === 0 ? (
                <div className="p-6 rounded-lg border border-dashed border-slate-300 dark:border-zinc-700 text-center">
                    <p className="text-sm font-bold text-slate-700 dark:text-zinc-200">Nothing in this queue</p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                        No outstanding obligation matches this filter. Paid, voided and test records never appear here.
                    </p>
                </div>
            ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-zinc-700">
                    <Table density="compact" className="min-w-full">
                        <TableHeader>
                            <TableRow>
                                {['Reference', 'Client / resident', 'Property or matter', 'Original', 'Paid', 'Outstanding', 'Due', 'Days overdue', 'Stage', 'Last reminder', 'Next action'].map((h) => (
                                    <TableHead key={h} className="px-3 py-2">{h}</TableHead>
                                ))}
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {filtered.map((item) => {
                                const fu = item.kind === 'invoice' ? followUpByTarget.get(item.recordId) : undefined;
                                const email = emailFor(item);
                                const canEmail = item.kind === 'invoice' && !!onSendReminder && !!email && !sendState[item.key];
                                const nextStage = item.reminderStages[item.reminderStages.length - 1];
                                return (
                                    <TableRow
                                        key={item.key}
                                        hover={!!(onOpenInvoice && item.kind === 'invoice')}
                                        className={onOpenInvoice && item.kind === 'invoice' ? 'cursor-pointer' : ''}
                                        onClick={() => { if (item.kind === 'invoice') onOpenInvoice?.(item.recordId); }}
                                    >
                                        <TableCell className="px-3 py-2 whitespace-nowrap font-bold text-slate-800 dark:text-zinc-100">{item.reference}</TableCell>
                                        <TableCell className="px-3 py-2 whitespace-nowrap text-slate-700 dark:text-zinc-300">{item.client}</TableCell>
                                        <TableCell className="px-3 py-2 whitespace-nowrap text-slate-500 dark:text-zinc-400 max-w-[14rem] truncate">{item.property || '—'}</TableCell>
                                        <TableCell className="px-3 py-2 whitespace-nowrap text-slate-700 dark:text-zinc-300"><NairaSymbol />{formatNaira(item.originalAmount)}</TableCell>
                                        <TableCell className="px-3 py-2 whitespace-nowrap text-slate-700 dark:text-zinc-300"><NairaSymbol />{formatNaira(item.amountPaid)}</TableCell>
                                        <TableCell className="px-3 py-2 whitespace-nowrap font-bold text-rose-600 dark:text-rose-400"><NairaSymbol />{formatNaira(item.outstanding)}</TableCell>
                                        <TableCell className="px-3 py-2 whitespace-nowrap text-slate-600 dark:text-zinc-400">{new Date(item.dueDate).toLocaleDateString('en-GB')}</TableCell>
                                        <TableCell className={`px-3 py-2 whitespace-nowrap font-bold ${item.daysOverdue > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-zinc-400'}`}>
                                            {item.daysOverdue > 0 ? `${item.daysOverdue}d` : item.daysOverdue === 0 ? 'Due today' : `in ${Math.abs(item.daysOverdue)}d`}
                                        </TableCell>
                                        <TableCell className="px-3 py-2 whitespace-nowrap"><Badge tone={stageTone(item.stage)} size="xs">{RECOVERY_STAGE_LABEL[item.stage]}</Badge></TableCell>
                                        <TableCell className="px-3 py-2 whitespace-nowrap text-xs text-slate-500 dark:text-zinc-400">
                                            {fu?.updatedAt ? new Date(Number(fu.updatedAt)).toLocaleDateString('en-GB') : '—'}
                                        </TableCell>
                                        <TableCell className="px-3 py-2 whitespace-nowrap">
                                            {item.kind === 'invoice' && nextStage ? (
                                                <button
                                                    type="button"
                                                    disabled={!canEmail}
                                                    onClick={(e) => { e.stopPropagation(); void sendReminder(item); }}
                                                    title={!email ? 'No email address on file' : sendState[item.key] === 'sent' ? 'Reminder already sent in this session' : REMINDER_STAGE_LABEL[nextStage as ReminderStage]}
                                                    className={`px-2 py-1 rounded-md text-2xs font-bold border transition-colors ${
                                                        canEmail
                                                            ? 'border-primary-300 text-primary-700 hover:bg-primary-50 dark:border-primary-700 dark:text-primary-300'
                                                            : 'border-slate-200 text-slate-400 cursor-not-allowed dark:border-zinc-700 dark:text-zinc-500'
                                                    }`}
                                                >
                                                    {!email ? 'No email on file' : sendState[item.key] === 'sent' ? 'Sent' : sendState[item.key] === 'sending' ? 'Sending…' : REMINDER_STAGE_LABEL[nextStage as ReminderStage]}
                                                </button>
                                            ) : (
                                                <span className="text-xs text-slate-400">Open record</span>
                                            )}
                                        </TableCell>
                                    </TableRow>
                                );
                            })}
                        </TableBody>
                    </Table>
                </div>
            )}

            <p className="text-2xs text-slate-400 dark:text-zinc-500">
                A reminder is a manual action — nothing is sent automatically because a row appears here. Follow-up
                states (promise, dispute, snooze) never change the outstanding balance.
            </p>
        </div>
    );
};

export default RecoveryCentre;

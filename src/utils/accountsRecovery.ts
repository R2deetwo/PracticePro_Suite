/**
 * Accounts recovery classification (brief §4.1–4.2).
 *
 * ONE authoritative classification shared by the KPI card, the Defaulters /
 * Recovery table and the reminder triggers, so a queue and the number that
 * announces it can never disagree.
 *
 * Sources of truth (never a stored stage — it is always derived):
 *   • the obligation's DUE DATE, and
 *   • its CURRENT OUTSTANDING BALANCE (the same helpers the server uses).
 *
 * Stages are OPERATIONAL, not legal deadlines. No statutory Nigerian grace
 * period is invented here: `graceDays` defaults to 0 and only takes a value
 * the firm has actually configured.
 */
import { Invoice, InvoiceStatus, ServiceCharge } from '../types';
import { invoiceOutstanding, invoiceTotalAmount } from './invoiceFinancials';
import { isActiveFinancialRecord } from './financialLifecycle';

/** Days overdue before an obligation enters the Recovery stage. */
export const RECOVERY_THRESHOLD_DAYS = 10;
/** How far ahead of the due date the "Upcoming" queue starts. */
export const UPCOMING_WINDOW_DAYS = 7;

export type RecoveryStage = 'upcoming' | 'due' | 'early_overdue' | 'recovery';

export const RECOVERY_STAGE_LABEL: Record<RecoveryStage, string> = {
    upcoming: 'Upcoming',
    due: 'Due / grace',
    early_overdue: 'Early overdue',
    recovery: 'Recovery',
};

/** Whole days from `dueDate` to `now` (positive = overdue, negative = not yet due). */
export const daysOverdueOn = (dueDate: string | number | null | undefined, now: Date = new Date()): number => {
    if (dueDate === null || dueDate === undefined || dueDate === '') return Number.NaN;
    const due = new Date(dueDate);
    if (Number.isNaN(due.getTime())) return Number.NaN;
    const a = Date.UTC(due.getFullYear(), due.getMonth(), due.getDate());
    const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((b - a) / 86_400_000);
};

export interface StageInput {
    dueDate: string | number | null | undefined;
    outstanding: number;
    now?: Date;
    /** Firm-configured grace period. Default 0 — no invented grace. */
    graceDays?: number;
    recoveryThresholdDays?: number;
}

/**
 * Classify one obligation. Returns null when the obligation carries no
 * outstanding money (nothing to recover) — paid, credited-out and zero-value
 * rows never enter a recovery queue.
 */
export const classifyRecoveryStage = ({
    dueDate,
    outstanding,
    now = new Date(),
    graceDays = 0,
    recoveryThresholdDays = RECOVERY_THRESHOLD_DAYS,
}: StageInput): RecoveryStage | null => {
    if (!Number.isFinite(outstanding) || outstanding <= 0) return null;
    const days = daysOverdueOn(dueDate, now);
    if (!Number.isFinite(days)) return null;
    if (days < 0) {
        // Not due yet: only the approaching window is actionable.
        return -days <= UPCOMING_WINDOW_DAYS ? 'upcoming' : null;
    }
    if (days <= graceDays) return 'due';
    if (days < recoveryThresholdDays) return 'early_overdue';
    return 'recovery';
};

/** A recovery row: everything the table shows, derived from live money. */
export interface RecoveryItem {
    /** Stable key: `invoice:<id>` or `charge:<id>`. */
    key: string;
    kind: 'invoice' | 'service_charge';
    /** The record id used to open the resolution drawer / details. */
    recordId: string;
    reference: string;
    client: string;
    property?: string;
    originalAmount: number;
    amountPaid: number;
    outstanding: number;
    dueDate: string;
    daysOverdue: number;
    stage: RecoveryStage;
    /** Reminder stages this item currently qualifies for. */
    reminderStages: ReminderStage[];
}

export type ReminderStage = 'advance_7' | 'advance_3' | 'advance_1' | 'overdue' | 'recovery';

export const REMINDER_STAGE_LABEL: Record<ReminderStage, string> = {
    advance_7: '7-day advance reminder',
    advance_3: '3-day advance reminder',
    advance_1: '1-day advance reminder',
    overdue: 'Overdue reminder',
    recovery: 'Recovery follow-up',
};

/** Reminder stages aligned with the operational stage (brief §4.3). */
export const reminderStagesFor = (daysOverdue: number, stage: RecoveryStage | null): ReminderStage[] => {
    if (stage === 'upcoming') {
        const out: ReminderStage[] = [];
        if (daysOverdue >= -7) out.push('advance_7');
        if (daysOverdue >= -3) out.push('advance_3');
        if (daysOverdue >= -1) out.push('advance_1');
        return out;
    }
    if (stage === 'due' || stage === 'early_overdue') return ['overdue'];
    if (stage === 'recovery') return ['overdue', 'recovery'];
    return [];
};

export interface BuildRecoveryItemsInput {
    invoices: Invoice[] | null | undefined;
    serviceCharges?: ServiceCharge[] | null | undefined;
    now?: Date;
    graceDays?: number;
    recoveryThresholdDays?: number;
    /** Restrict to one business origin (the Accounts scope). */
    origin?: 'legal' | 'property' | 'combined';
    /** Origin classifier for invoices whose `product` field is absent. */
    invoiceOrigin?: (invoice: Invoice) => 'legal' | 'property';
}

/**
 * Build the recovery queue from live invoices and service charges.
 *
 * Excluded, per brief §4.1: paid invoices, voided and TEST-quarantined
 * records, zero-balance rows, and obligations that are not actually due for
 * payment (the Upcoming window is the only pre-due exception).
 */
export const buildRecoveryItems = ({
    invoices,
    serviceCharges,
    now = new Date(),
    graceDays = 0,
    recoveryThresholdDays = RECOVERY_THRESHOLD_DAYS,
    origin = 'combined',
    invoiceOrigin,
}: BuildRecoveryItemsInput): RecoveryItem[] => {
    const out: RecoveryItem[] = [];

    for (const invoice of invoices || []) {
        if (!isActiveFinancialRecord(invoice.recordStatus)) continue;
        const thisOrigin = invoice.product === 'property' || invoice.product === 'legal'
            ? invoice.product
            : (invoiceOrigin?.(invoice) ?? 'legal');
        if (origin !== 'combined' && thisOrigin !== origin) continue;
        if (invoice.status === InvoiceStatus.Paid || invoice.status === InvoiceStatus.Void) continue;

        const total = invoiceTotalAmount(invoice as any);
        const outstanding = invoiceOutstanding(invoice as any);
        if (!(outstanding > 0)) continue;

        const stage = classifyRecoveryStage({
            dueDate: invoice.dueDate,
            outstanding,
            now,
            graceDays,
            recoveryThresholdDays,
        });
        if (!stage) continue;

        const days = daysOverdueOn(invoice.dueDate, now);
        out.push({
            key: `invoice:${invoice.id}`,
            kind: 'invoice',
            recordId: String(invoice.id),
            reference: invoice.invoiceNumber || String(invoice.id),
            client: invoice.client?.name || 'Unknown client',
            property: invoice.matter?.title || undefined,
            originalAmount: total,
            amountPaid: Math.max(0, total - outstanding),
            outstanding,
            dueDate: invoice.dueDate,
            daysOverdue: days,
            stage,
            reminderStages: reminderStagesFor(days, stage),
        });
    }

    for (const charge of serviceCharges || []) {
        if (!isActiveFinancialRecord((charge as any).recordStatus)) continue;
        const outstanding = Number(
            charge.outstandingBalance ?? (charge.isDefaulter ? charge.amount : 0),
        );
        if (!(outstanding > 0)) continue;
        if (charge.serviceChargeStatus === 'PAID_FULLY') continue;

        const stage = classifyRecoveryStage({
            dueDate: charge.nextDueDate,
            outstanding,
            now,
            graceDays,
            recoveryThresholdDays,
        });
        if (!stage) continue;

        const days = daysOverdueOn(charge.nextDueDate, now);
        out.push({
            key: `charge:${charge._id}`,
            kind: 'service_charge',
            recordId: String(charge._id),
            reference: String(charge._id),
            client: 'Service charge',
            property: undefined,
            originalAmount: charge.amount,
            amountPaid: Math.max(0, charge.amount - outstanding),
            outstanding,
            dueDate: String(charge.nextDueDate),
            daysOverdue: days,
            stage,
            reminderStages: reminderStagesFor(days, stage),
        });
    }

    // Most urgent first: recovery, then early overdue, then due, then upcoming.
    const stageRank: Record<RecoveryStage, number> = { recovery: 0, early_overdue: 1, due: 2, upcoming: 3 };
    return out.sort((a, b) => {
        const rank = stageRank[a.stage] - stageRank[b.stage];
        if (rank !== 0) return rank;
        return b.outstanding - a.outstanding;
    });
};

/** The count shown on the Defaults KPI card — one consistent definition. */
export const countRecoveryItems = (items: RecoveryItem[]): number => items.length;

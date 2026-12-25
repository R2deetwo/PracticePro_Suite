/**
 * PP Sheets dataset adapters — Financials → SheetsDataset (owner brief
 * 2026-12-17 §7).
 * ─────────────────────────────────────────────────────────────────────────────
 * One adapter per integration point the owner brief names: Reports, the
 * Financial Ledger, and Reconciliation. Each adapter wraps data the source
 * view ALREADY has (same rows, same figures — nothing recomputed) in the
 * provenance-carrying snapshot shape from ./contract. The existing CSV
 * exports flow through these builders, so the future PP Sheets app opens
 * the exact dataset the user was looking at.
 *
 * NOT here (by design): any spreadsheet engine, grid UI, or write-back.
 */
import {
    buildSheetsDataset,
    type SheetsDataset,
} from './contract';

// ─── 1. Reports (FinancialReportsConsole → getFinancialReports) ────────────

export type FinancialReportId = 'rentRoll' | 'arrears' | 'collections' | 'revenue' | 'payments' | 'period';

const day = (ms: any) => {
    const t = Number(ms);
    if (!isFinite(t) || !t) return '';
    return new Date(t).toLocaleDateString();
};

/** Build the dataset for any report in the Financials report suite. Rows
 * are identical to what the console renders and exports today. */
export function buildReportDataset(reportId: FinancialReportId, reports: any): SheetsDataset {
    switch (reportId) {
        case 'rentRoll':
            return buildSheetsDataset(
                'Rent roll — snapshot',
                [
                    { key: 'unitLabel', label: 'Unit', type: 'string' },
                    { key: 'status', label: 'Status', type: 'string' },
                    { key: 'leaseActive', label: 'Lease active', type: 'boolean' },
                    { key: 'tenantName', label: 'Tenant', type: 'string' },
                    { key: 'rent', label: 'Rent', type: 'currency' },
                    { key: 'frequency', label: 'Frequency', type: 'string' },
                    { key: 'leaseStart', label: 'Lease start', type: 'date' },
                    { key: 'leaseEnd', label: 'Lease end', type: 'date' },
                    { key: 'lastPaymentAt', label: 'Last payment', type: 'date' },
                    { key: 'lastPaymentAmount', label: 'Last payment amount', type: 'currency' },
                    { key: 'lastPaymentRef', label: 'Last payment ref', type: 'string' },
                ],
                (reports?.rentRoll ?? []).map((r: any) => ({
                    unitLabel: r.unitLabel,
                    status: r.status ?? '',
                    leaseActive: r.leaseActive ? 'yes' : 'no',
                    tenantName: r.tenantName ?? '',
                    rent: r.rent,
                    frequency: r.frequency ?? '',
                    leaseStart: r.leaseStart ?? '',
                    leaseEnd: r.leaseEnd ?? '',
                    lastPaymentAt: r.lastPaymentAt ? day(r.lastPaymentAt) : '',
                    lastPaymentAmount: r.lastPaymentAmount ?? '',
                    lastPaymentRef: r.lastPaymentRef ?? '',
                })),
                { product: 'atrium', module: 'reports', source: 'rentRoll' },
            );
        case 'arrears':
            return buildSheetsDataset(
                'Arrears aging — snapshot',
                [
                    { key: 'category', label: 'Charge category', type: 'string' },
                    { key: 'unitId', label: 'Unit', type: 'string' },
                    { key: 'daysOverdue', label: 'Days overdue', type: 'number' },
                    { key: 'outstanding', label: 'Outstanding', type: 'currency' },
                ],
                (reports?.arrearsAging?.rows ?? []).map((r: any) => ({
                    category: r.category,
                    unitId: r.unitId ?? '',
                    daysOverdue: r.daysOverdue,
                    outstanding: r.outstanding,
                })),
                { product: 'atrium', module: 'reports', source: 'arrearsAging' },
            );
        case 'collections':
            return buildSheetsDataset(
                'Service charge collections — snapshot',
                [
                    { key: 'category', label: 'Category', type: 'string' },
                    { key: 'charges', label: 'Charges', type: 'number' },
                    { key: 'cycleAmount', label: 'Cycle amount', type: 'currency' },
                    { key: 'collectedThisCycle', label: 'Collected this cycle', type: 'currency' },
                    { key: 'outstanding', label: 'Outstanding', type: 'currency' },
                ],
                (reports?.scCollections?.byCategory ?? []).map((c: any) => ({
                    category: c.category,
                    charges: c.charges,
                    cycleAmount: c.cycleAmount,
                    collectedThisCycle: c.collectedThisCycle,
                    outstanding: c.outstanding,
                })),
                { product: 'atrium', module: 'reports', source: 'scCollections' },
            );
        case 'revenue':
            return buildSheetsDataset(
                'Revenue by type — snapshot',
                [
                    { key: 'month', label: 'Month', type: 'string' },
                    { key: 'type', label: 'Type', type: 'string' },
                    { key: 'amount', label: 'Amount', type: 'currency' },
                    { key: 'status', label: 'Status', type: 'string' },
                ],
                (reports?.revenueByType?.months ?? []).flatMap((m: any) => [
                    ...(m.byType ?? []).map((t: any) => ({ month: m.key, type: t.type, amount: t.amount, status: 'cleared' })),
                    ...(Number(m.risk) > 0 ? [{ month: m.key, type: '(at risk)', amount: m.risk, status: 'pending/defaulted' }] : []),
                ]),
                { product: 'atrium', module: 'reports', source: 'revenueByType' },
            );
        case 'payments':
            return buildSheetsDataset(
                'Payment history — snapshot',
                [
                    { key: 'date', label: 'Date', type: 'date' },
                    { key: 'unitId', label: 'Unit', type: 'string' },
                    { key: 'type', label: 'Charge type', type: 'string' },
                    { key: 'channel', label: 'Channel', type: 'string' },
                    { key: 'paymentRef', label: 'Payment ref', type: 'string' },
                    { key: 'amount', label: 'Amount', type: 'currency' },
                ],
                (reports?.paymentHistory ?? []).map((p: any) => ({
                    date: day(p.at),
                    unitId: p.unitId ?? '',
                    type: p.type,
                    channel: p.channel ?? '',
                    paymentRef: p.paymentRef ?? '',
                    amount: p.amount,
                })),
                { product: 'atrium', module: 'reports', source: 'paymentHistory' },
            );
        case 'period':
            return buildSheetsDataset(
                'Period comparison — snapshot',
                [
                    { key: 'period', label: 'Period', type: 'string' },
                    { key: 'income', label: 'Income', type: 'currency' },
                    { key: 'atRisk', label: 'At risk', type: 'currency' },
                    { key: 'transactions', label: 'Transactions', type: 'number' },
                ],
                [
                    { period: `${reports?.periodComparison?.current?.key ?? ''} (current)`, income: reports?.periodComparison?.current?.income ?? 0, atRisk: reports?.periodComparison?.current?.risk ?? 0, transactions: reports?.periodComparison?.current?.count ?? 0 },
                    { period: `${reports?.periodComparison?.previous?.key ?? ''} (previous)`, income: reports?.periodComparison?.previous?.income ?? 0, atRisk: reports?.periodComparison?.previous?.risk ?? 0, transactions: reports?.periodComparison?.previous?.count ?? 0 },
                    { period: 'delta', income: reports?.periodComparison?.delta?.income ?? 0, atRisk: reports?.periodComparison?.delta?.risk ?? 0, transactions: reports?.periodComparison?.delta?.count ?? 0 },
                ],
                { product: 'atrium', module: 'reports', source: 'periodComparison' },
            );
    }
}

// ─── 2. Financial Ledger (LedgerManager → ledger entries) ─────────────────

/** Snapshot of the unit ledger the Payments & Receipts tab renders.
 * `entries` are the SAME filtered rows the view shows. */
export function buildLedgerDataset(entries: any[]): SheetsDataset {
    return buildSheetsDataset(
        'Financial ledger — snapshot',
        [
            { key: 'date', label: 'Date', type: 'date' },
            { key: 'unitId', label: 'Unit', type: 'string' },
            { key: 'type', label: 'Charge type', type: 'string' },
            { key: 'description', label: 'Description', type: 'string' },
            { key: 'amount', label: 'Amount', type: 'currency' },
            { key: 'status', label: 'Status', type: 'string' },
            { key: 'channel', label: 'Channel', type: 'string' },
            { key: 'paymentRef', label: 'Payment ref', type: 'string' },
            { key: 'period', label: 'Covers', type: 'string' },
        ],
        (entries ?? []).map((e: any) => ({
            date: e.timestamp ? day(e.timestamp) : '',
            unitId: e.unitId ?? '',
            type: e.type ?? '',
            description: e.description ?? '',
            amount: e.amount ?? 0,
            status: e.status ?? '',
            channel: e.channel ?? '',
            paymentRef: e.paymentRef ?? '',
            period: e.period ?? '',
        })),
        { product: 'atrium', module: 'ledger', source: 'financial-ledger' },
    );
}

// ─── 3. Reconciliation (ReconciliationConsole → unallocated queue) ─────────

/** Snapshot of the unallocated-payments queue (unmatched proofs + waiting
 * credits) the Reconciliation console works through. */
export function buildReconciliationDataset(queue: any): SheetsDataset {
    const unmatched: any[] = queue?.unmatchedProofs ?? [];
    const credits: any[] = queue?.creditsWaiting ?? [];
    const rows = [
        ...unmatched.map((p: any) => ({
            kind: 'Unmatched payment proof',
            reference: p.paystackReference ?? p.reference ?? p._id ?? '',
            description: p.description ?? '',
            amount: p.amount ?? 0,
            status: p.status ?? '',
            receivedAt: p.createdAt ? day(p.createdAt) : '',
        })),
        ...credits.map((c: any) => ({
            kind: 'Credit waiting to be applied',
            reference: c.reference ?? c._id ?? '',
            description: c.description ?? '',
            amount: c.amount ?? 0,
            status: c.status ?? 'waiting',
            receivedAt: c.createdAt ? day(c.createdAt) : '',
        })),
    ];
    return buildSheetsDataset(
        'Reconciliation queue — snapshot',
        [
            { key: 'kind', label: 'Kind', type: 'string' },
            { key: 'reference', label: 'Reference', type: 'string' },
            { key: 'description', label: 'Description', type: 'string' },
            { key: 'amount', label: 'Amount', type: 'currency' },
            { key: 'status', label: 'Status', type: 'string' },
            { key: 'receivedAt', label: 'Received', type: 'date' },
        ],
        rows,
        { product: 'atrium', module: 'reconciliation', source: 'unallocated-queue' },
    );
}

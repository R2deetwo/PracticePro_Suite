/**
 * AccountingReports — ATRIUM FINANCIALS (master spec Phase Six, 2026-12-26).
 * The accounting report suite generated FROM THE LEDGER (not client sums):
 * trial balance, general ledger, journal register, AR ageing, tenant
 * balances, deposit liability, expense analysis, P&L, balance sheet,
 * cash-flow, owner statement, estate statement, VAT summary, WHT schedule.
 * Every figure is the server's; every report exports CSV and names its
 * reporting period. ui/ primitives only (ADR-0004).
 */
import React, { useMemo, useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { Badge, Button, Card, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui';
import { formatNaira } from '../../utils/formatting';
import { buildCsv, downloadCsv } from '../../utils/csvExport';
import { fiscalYearForDate } from '../../utils/financialPeriods';
import { Scale, FileSpreadsheet, Landmark, Users, ShieldCheck, Receipt, BarChart3, Wallet, BookOpen, Banknote } from 'lucide-react';

export interface AccountingReportsProps {
    firmId: string;
}

type ReportKey =
    | 'trialBalance' | 'generalLedger' | 'journalRegister'
    | 'arAging' | 'tenantBalances' | 'depositLiability'
    | 'expenseAnalysis' | 'pnl' | 'balanceSheet' | 'cashFlow'
    | 'ownerStatement' | 'estateStatement'
    | 'vatSummary' | 'whtSchedule';

const REPORTS: Array<{ key: ReportKey; label: string }> = [
    { key: 'trialBalance', label: 'Trial balance' },
    { key: 'generalLedger', label: 'General ledger' },
    { key: 'journalRegister', label: 'Journal register' },
    { key: 'arAging', label: 'Receivables aging' },
    { key: 'tenantBalances', label: 'Tenant balances' },
    { key: 'depositLiability', label: 'Deposit liability' },
    { key: 'expenseAnalysis', label: 'Expense analysis' },
    { key: 'pnl', label: 'Profit & loss' },
    { key: 'balanceSheet', label: 'Financial position' },
    { key: 'cashFlow', label: 'Cash flow' },
    { key: 'ownerStatement', label: 'Owner statement' },
    { key: 'estateStatement', label: 'Estate statement' },
    { key: 'vatSummary', label: 'VAT summary' },
    { key: 'whtSchedule', label: 'WHT schedule' },
];

const fmt = (kobo: number | null | undefined) => formatNaira((Number(kobo) || 0) / 100);

export const AccountingReports: React.FC<AccountingReportsProps> = ({ firmId }) => {
    const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };
    const auth = { userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined };
    const todayISO = new Date().toISOString().slice(0, 10);
    const fy = useMemo(() => fiscalYearForDate(todayISO, 1), [todayISO]);

    const [active, setActive] = useState<ReportKey>('trialBalance');
    const [fromDate, setFromDate] = useState(fy.startISO);
    const [toDate, setToDate] = useState(fy.endISO);
    const [period, setPeriod] = useState(todayISO.slice(0, 7));
    const [propertyId, setPropertyId] = useState('');
    const [notice, setNotice] = useState('');

    const periodArgs = { firmId, fromDate, toDate, ...auth };
    const trialBalance: any = useQuery(api.generalLedger.getTrialBalance, active === 'trialBalance' ? periodArgs : 'skip');
    const glReport: any = useQuery(api.generalLedger.getGeneralLedgerReport, active === 'generalLedger' ? periodArgs : 'skip');
    const journalRegister: any = useQuery(api.generalLedger.getJournalRegister, active === 'journalRegister' ? { firmId, fromDate, toDate, limit: 200, ...auth } : 'skip');
    const arAging: any = useQuery(api.financialStatements.getAccountsReceivableAging, active === 'arAging' ? { firmId, asOfDate: toDate, ...auth } : 'skip');
    const tenantBalances: any = useQuery(api.financialStatements.getTenantBalancesReport, active === 'tenantBalances' ? { firmId, ...auth } : 'skip');
    const depositLiability: any = useQuery(api.financialStatements.getDepositLiabilityReport, active === 'depositLiability' ? { firmId, ...auth } : 'skip');
    const expenseAnalysis: any = useQuery(api.financialStatements.getExpenseAnalysis, active === 'expenseAnalysis' ? periodArgs : 'skip');
    const pnl: any = useQuery(api.financialStatements.getProfitAndLoss, active === 'pnl' ? periodArgs : 'skip');
    const balanceSheet: any = useQuery(api.financialStatements.getBalanceSheet, active === 'balanceSheet' ? { firmId, asOfDate: toDate, ...auth } : 'skip');
    const cashFlow: any = useQuery(api.financialStatements.getCashFlowStatement, active === 'cashFlow' ? periodArgs : 'skip');
    const ownerStatement: any = useQuery(api.financialStatements.getOwnerStatement, active === 'ownerStatement' && propertyId ? { firmId, propertyId, fromDate, toDate, ...auth } : 'skip');
    const estateStatement: any = useQuery(api.financialStatements.getEstateStatement, active === 'estateStatement' && propertyId ? { firmId, propertyId, fromDate, toDate, ...auth } : 'skip');
    const vatSummary: any = useQuery(api.financialStatements.getVatReturnSummary, active === 'vatSummary' ? { firmId, period, ...auth } : 'skip');
    const whtSchedule: any = useQuery(api.financialStatements.getWithholdingSchedule, active === 'whtSchedule' ? periodArgs : 'skip');

    const loading = [trialBalance, glReport, journalRegister, arAging, tenantBalances, depositLiability, expenseAnalysis, pnl, balanceSheet, cashFlow, ownerStatement, estateStatement, vatSummary, whtSchedule]
        .some((r) => r === undefined);

    const exportCsv = (filename: string, headers: string[], rows: (string | number)[][]) => {
        try {
            // buildCsv takes row OBJECTS keyed by header (repo contract) —
            // convert the positional rows once, centrally.
            const objs = rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]])));
            const csv = buildCsv(objs, headers);
            downloadCsv(`${filename}-${toDate}.csv`, csv);
            setNotice(`Exported ${filename}.csv for the period ${fromDate} → ${toDate}.`);
        } catch (e: any) {
            setNotice(e?.message || 'The export failed.');
        }
    };

    const periodBar = (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-3">
            <Input type="date" label="From" value={fromDate} onChange={(e) => setFromDate((e.target as HTMLInputElement).value)} />
            <Input type="date" label="To" value={toDate} onChange={(e) => setToDate((e.target as HTMLInputElement).value)} />
            <Input type="month" label="Tax period (VAT summary)" value={period} onChange={(e) => setPeriod((e.target as HTMLInputElement).value)} />
            <Input label="Property id (owner / estate statements)" value={propertyId} onChange={(e) => setPropertyId((e.target as HTMLInputElement).value)} placeholder="property record id" />
        </div>
    );

    const noteBlock = (note?: string) => note ? (
        <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-2 leading-relaxed">{note}</p>
    ) : null;

    const renderBody = () => {
        if (loading) return <p className="text-sm text-slate-500 dark:text-zinc-400">Running the report from the ledger…</p>;
        switch (active) {
            case 'trialBalance': {
                if (!trialBalance) return null;
                return (
                    <>
                        <div className="flex flex-wrap items-center gap-2 mb-2">
                            <Badge tone={trialBalance.balanced ? 'success' : 'danger'}>{trialBalance.balanced ? 'Balanced — debits = credits' : 'OUT OF BALANCE'}</Badge>
                            <span className="text-2xs text-slate-500 dark:text-zinc-400">Debits {fmt(trialBalance.totalDebitKobo)} · Credits {fmt(trialBalance.totalCreditKobo)} · {trialBalance.lineCount} lines · period {fromDate} → {toDate}</span>
                            <Button type="button" size="sm" variant="secondary" onClick={() => exportCsv('trial-balance', ['Code', 'Account', 'Class', 'Debits (₦)', 'Credits (₦)', 'Balance (₦)'], trialBalance.rows.map((r: any) => [r.code, r.name, r.accountClass, r.debitKobo / 100, r.creditKobo / 100, r.balanceKobo / 100]))}>
                                <FileSpreadsheet className="w-3.5 h-3.5" /> Export CSV
                            </Button>
                        </div>
                        <Table className="min-w-full text-sm">
                            <TableHeader><TableRow className="text-left text-2xs uppercase tracking-wide text-slate-400 dark:text-zinc-500"><TableHead className="py-1 pr-3">Code</TableHead><TableHead className="py-1 pr-3">Account</TableHead><TableHead className="py-1 pr-3">Class</TableHead><TableHead className="py-1 pr-3 text-right">Debits</TableHead><TableHead className="py-1 pr-3 text-right">Credits</TableHead><TableHead className="py-1 text-right">Balance</TableHead></TableRow></TableHeader>
                            <TableBody className="divide-y divide-slate-100 dark:divide-zinc-700/60">
                                {trialBalance.rows.map((r: any) => (
                                    <TableRow key={r.accountId}>
                                        <TableCell className="py-1 pr-3 font-bold text-slate-700 dark:text-zinc-300">{r.code}</TableCell>
                                        <TableCell className="py-1 pr-3 text-slate-800 dark:text-white">{r.name}{r.clientMoney ? <Badge tone="info" className="ml-1.5">client money</Badge> : null}</TableCell>
                                        <TableCell className="py-1 pr-3 text-slate-500 dark:text-zinc-400">{r.accountClass}</TableCell>
                                        <TableCell className="py-1 pr-3 text-right">{fmt(r.debitKobo)}</TableCell>
                                        <TableCell className="py-1 pr-3 text-right">{fmt(r.creditKobo)}</TableCell>
                                        <TableCell className="py-1 text-right font-bold">{fmt(r.absoluteBalanceKobo)} {r.balanceSide}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                        {trialBalance.rows.length === 0 && <p className="text-sm text-slate-500 dark:text-zinc-400 mt-2">No journals in this window — the daily catch-up posts subledger movements into the ledger.</p>}
                    </>
                );
            }
            case 'generalLedger': {
                if (!glReport) return null;
                return (
                    <>
                        <div className="flex flex-wrap items-center gap-2 mb-2">
                            <span className="text-2xs text-slate-500 dark:text-zinc-400">{glReport.count} ledger lines · period {fromDate} → {toDate}</span>
                            <Button type="button" size="sm" variant="secondary" onClick={() => exportCsv('general-ledger', ['Date', 'Journal', 'Code', 'Account', 'Memo', 'Debit (₦)', 'Credit (₦)', 'Property', 'Unit', 'Owner', 'Tenant', 'Vendor'], glReport.lines.map((l: any) => [l.date, l.journalNumber, l.code, l.accountName, l.memo ?? '', l.debitKobo / 100, l.creditKobo / 100, l.propertyId ?? '', l.unitId ?? '', l.ownerId ?? '', l.tenantId ?? '', l.vendorId ?? '']))}>
                                <FileSpreadsheet className="w-3.5 h-3.5" /> Export CSV
                            </Button>
                        </div>
                        <Table className="min-w-full text-xs">
                            <TableHeader><TableRow className="text-left text-2xs uppercase tracking-wide text-slate-400 dark:text-zinc-500"><TableHead className="py-1 pr-2">Date</TableHead><TableHead className="py-1 pr-2">Journal</TableHead><TableHead className="py-1 pr-2">Account</TableHead><TableHead className="py-1 pr-2">Memo</TableHead><TableHead className="py-1 pr-2 text-right">Debit</TableHead><TableHead className="py-1 text-right">Credit</TableHead></TableRow></TableHeader>
                            <TableBody className="divide-y divide-slate-100 dark:divide-zinc-700/60">
                                {glReport.lines.slice(0, 60).map((l: any, i: number) => (
                                    <TableRow key={`${l.entryId}-${i}`}>
                                        <TableCell className="py-1 pr-2">{l.date}</TableCell>
                                        <TableCell className="py-1 pr-2 font-bold">{l.journalNumber}{l.source === 'reversal' ? <Badge tone="warning" className="ml-1">rev</Badge> : null}</TableCell>
                                        <TableCell className="py-1 pr-2">{l.code} · {l.accountName}</TableCell>
                                        <TableCell className="py-1 pr-2 truncate max-w-56">{l.memo ?? ''}</TableCell>
                                        <TableCell className="py-1 pr-2 text-right">{l.debitKobo ? fmt(l.debitKobo) : ''}</TableCell>
                                        <TableCell className="py-1 text-right">{l.creditKobo ? fmt(l.creditKobo) : ''}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </>
                );
            }
            case 'journalRegister': {
                if (!journalRegister) return null;
                return (
                    <>
                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mb-2">{journalRegister.length} journals · newest first · {fromDate} → {toDate}</p>
                        <div className="space-y-2">
                            {journalRegister.slice(0, 25).map((j: any) => (
                                <div key={j.entryId} className="border border-slate-100 dark:border-zinc-700 rounded-lg p-2.5">
                                    <p className="text-sm font-bold text-slate-800 dark:text-white">{j.journalNumber} <span className="font-normal text-slate-500 dark:text-zinc-400">· {j.date} · {j.source}{j.memo ? ` · ${j.memo}` : ''}</span></p>
                                    <div className="mt-1 space-y-0.5">
                                        {j.lines.map((l: any, i: number) => (
                                            <p key={i} className="text-2xs text-slate-600 dark:text-zinc-300">
                                                {l.code} {l.name} — <strong>{l.debitKobo ? `DR ${fmt(l.debitKobo)}` : `CR ${fmt(l.creditKobo)}`}</strong>{l.fundingSource ? ` · ${l.fundingSource}` : ''}
                                            </p>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </>
                );
            }
            case 'arAging': {
                if (!arAging) return null;
                return (
                    <>
                        <div className="flex flex-wrap gap-2 mb-2">
                            {arAging.bucketDefinitions.map((b: any) => (
                                <Badge key={b.key} tone="neutral">{b.label}: {fmt(arAging.buckets[b.key]?.outstandingKobo ?? 0)} ({arAging.buckets[b.key]?.count ?? 0})</Badge>
                            ))}
                            <Badge tone={arAging.totalOutstandingKobo > 0 ? 'danger' : 'success'}>Total outstanding: {fmt(arAging.totalOutstandingKobo)}</Badge>
                            <Button type="button" size="sm" variant="secondary" onClick={() => exportCsv('ar-aging', ['Invoice', 'Client', 'Due date', 'Days overdue', 'Bucket', 'Outstanding (₦)', 'Origin'], arAging.rows.map((r: any) => [r.invoiceNumber ?? '', r.client ?? '', r.dueDate ?? '', r.daysOverdue, r.bucket, r.outstandingKobo / 100, r.product]))}>
                                <FileSpreadsheet className="w-3.5 h-3.5" /> Export CSV
                            </Button>
                        </div>
                        <p className="text-2xs text-slate-500 dark:text-zinc-400">As at {arAging.asOfDate}. Credits already reduce these balances (approved credit notes are real documents).</p>
                    </>
                );
            }
            case 'tenantBalances': {
                if (!tenantBalances) return null;
                return (
                    <>
                        <div className="flex flex-wrap gap-2 mb-2">
                            <Badge tone="neutral">{tenantBalances.unitCount} units</Badge>
                            <Badge tone="danger">Outstanding {fmt(tenantBalances.totalOutstandingKobo)}</Badge>
                            <Badge tone="success">Collected {fmt(tenantBalances.totalCollectedKobo)}</Badge>
                            <Badge tone="warning">{tenantBalances.defaulterCount} defaulters</Badge>
                            <Button type="button" size="sm" variant="secondary" onClick={() => exportCsv('tenant-balances', ['Unit', 'Billed (₦)', 'Collected (₦)', 'Outstanding (₦)', 'Categories', 'Defaulter'], tenantBalances.rows.map((r: any) => [r.unitId, r.billedKobo / 100, r.paidKobo / 100, r.outstandingKobo / 100, r.categories.join('; '), r.defaulter ? 'yes' : 'no']))}>
                                <FileSpreadsheet className="w-3.5 h-3.5" /> Export CSV
                            </Button>
                        </div>
                        <Table className="min-w-full text-sm">
                            <TableHeader><TableRow className="text-left text-2xs uppercase tracking-wide text-slate-400 dark:text-zinc-500"><TableHead className="py-1 pr-3">Unit</TableHead><TableHead className="py-1 pr-3 text-right">Billed</TableHead><TableHead className="py-1 pr-3 text-right">Collected</TableHead><TableHead className="py-1 text-right">Outstanding</TableHead></TableRow></TableHeader>
                            <TableBody className="divide-y divide-slate-100 dark:divide-zinc-700/60">
                                {tenantBalances.rows.slice(0, 25).map((r: any) => (
                                    <TableRow key={r.unitId}>
                                        <TableCell className="py-1 pr-3 font-semibold">{r.unitId}{r.defaulter ? <Badge tone="danger" className="ml-1.5">defaulter</Badge> : null}</TableCell>
                                        <TableCell className="py-1 pr-3 text-right">{fmt(r.billedKobo)}</TableCell>
                                        <TableCell className="py-1 pr-3 text-right">{fmt(r.paidKobo)}</TableCell>
                                        <TableCell className="py-1 text-right font-bold">{fmt(r.outstandingKobo)}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </>
                );
            }
            case 'depositLiability': {
                if (!depositLiability) return null;
                return (
                    <>
                        <div className="flex flex-wrap gap-2 mb-2">
                            <Badge tone="info">GL liability {fmt(depositLiability.glDepositLiabilityKobo)}</Badge>
                            <Badge tone="neutral">Refundable subledger {fmt(depositLiability.subledgerRefundableKobo)}</Badge>
                        </div>
                        <p className="text-2xs text-slate-500 dark:text-zinc-400">{depositLiability.note}</p>
                    </>
                );
            }
            case 'expenseAnalysis': {
                if (!expenseAnalysis) return null;
                return (
                    <>
                        <div className="flex flex-wrap items-center gap-2 mb-2">
                            <Badge tone="neutral">Subledger total {fmt(expenseAnalysis.subledgerTotalKobo)}</Badge>
                            <Button type="button" size="sm" variant="secondary" onClick={() => exportCsv('expense-analysis', ['Category', 'Amount (₦)', 'Movements'], expenseAnalysis.subledgerRows.map((r: any) => [r.category, r.amountKobo / 100, r.movementCount]))}>
                                <FileSpreadsheet className="w-3.5 h-3.5" /> Export CSV
                            </Button>
                        </div>
                        <Table className="min-w-full text-sm">
                            <TableHeader><TableRow className="text-left text-2xs uppercase tracking-wide text-slate-400 dark:text-zinc-500"><TableHead className="py-1 pr-3">Category</TableHead><TableHead className="py-1 pr-3 text-right">Amount</TableHead><TableHead className="py-1 text-right">Movements</TableHead></TableRow></TableHeader>
                            <TableBody className="divide-y divide-slate-100 dark:divide-zinc-700/60">
                                {expenseAnalysis.subledgerRows.slice(0, 20).map((r: any) => (
                                    <TableRow key={r.category}><TableCell className="py-1 pr-3">{r.category}</TableCell><TableCell className="py-1 pr-3 text-right font-bold">{fmt(r.amountKobo)}</TableCell><TableCell className="py-1 text-right">{r.movementCount}</TableCell></TableRow>
                                ))}
                            </TableBody>
                        </Table>
                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-2">GL expense accounts in the window: {expenseAnalysis.glExpenseAccounts.map((a: any) => `${a.code} ${fmt(a.amountKobo)}`).join(' · ') || 'none posted yet'}.</p>
                    </>
                );
            }
            case 'pnl': {
                if (!pnl) return null;
                return (
                    <>
                        <div className="grid grid-cols-3 gap-2 mb-3">
                            <div><p className="text-2xs uppercase font-bold text-slate-400">Income</p><p className="text-lg font-black text-emerald-600 dark:text-emerald-400">{fmt(pnl.totalIncomeKobo)}</p></div>
                            <div><p className="text-2xs uppercase font-bold text-slate-400">Expenses</p><p className="text-lg font-black text-rose-600 dark:text-rose-400">{fmt(pnl.totalExpenseKobo)}</p></div>
                            <div><p className="text-2xs uppercase font-bold text-slate-400">Net</p><p className="text-lg font-black">{fmt(pnl.netSurplusKobo)}</p></div>
                        </div>
                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mb-2">Client-funded estate expenditure {fmt(pnl.clientFundedExpenseKobo)} · management-company expenses {fmt(pnl.managementCompanyExpenseKobo)} — the separation the accountant reviews.</p>
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                            <div>
                                <p className="text-2xs font-bold uppercase text-slate-400 mb-1">Income accounts</p>
                                {pnl.income.map((r: any) => <p key={r.code} className="text-sm">{r.code} {r.name}: <strong>{fmt(r.amountKobo)}</strong></p>)}
                            </div>
                            <div>
                                <p className="text-2xs font-bold uppercase text-slate-400 mb-1">Expense accounts</p>
                                {pnl.expenses.map((r: any) => <p key={r.code} className="text-sm">{r.code} {r.name}: <strong>{fmt(r.amountKobo)}</strong></p>)}
                            </div>
                        </div>
                        <Button type="button" size="sm" variant="secondary" className="mt-3" onClick={() => exportCsv('profit-and-loss', ['Type', 'Code', 'Account', 'Amount (₦)'], [...pnl.income.map((r: any) => ['income', r.code, r.name, r.amountKobo / 100]), ...pnl.expenses.map((r: any) => ['expense', r.code, r.name, r.amountKobo / 100])])}>
                            <FileSpreadsheet className="w-3.5 h-3.5" /> Export CSV
                        </Button>
                    </>
                );
            }
            case 'balanceSheet': {
                if (!balanceSheet) return null;
                return (
                    <>
                        <div className="flex flex-wrap gap-2 mb-2">
                            <Badge tone={balanceSheet.balances ? 'success' : 'danger'}>{balanceSheet.balances ? 'Balanced — A = L + E' : `OUT by ${fmt(balanceSheet.differenceKobo)}`}</Badge>
                            <Badge tone="neutral">Assets {fmt(balanceSheet.totalAssetsKobo)}</Badge>
                            <Badge tone="neutral">Liabilities {fmt(balanceSheet.totalLiabilitiesKobo)}</Badge>
                            <Badge tone="info">Client-money liabilities {fmt(balanceSheet.clientMoneyLiabilitiesKobo)}</Badge>
                        </div>
                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mb-2">Current-year earnings {fmt(balanceSheet.currentEarningsKobo)} · as at {balanceSheet.asOfDate}. Prior-year comparatives come from the same ledger with the prior period's window.</p>
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-sm">
                            <div><p className="text-2xs font-bold uppercase text-slate-400 mb-1">Assets</p>{balanceSheet.assets.map((r: any) => <p key={r.code}>{r.code} {r.name}: <strong>{fmt(r.balanceKobo)}</strong>{r.clientMoney ? ' (client)' : ''}</p>)}</div>
                            <div><p className="text-2xs font-bold uppercase text-slate-400 mb-1">Liabilities</p>{balanceSheet.liabilities.map((r: any) => <p key={r.code}>{r.code} {r.name}: <strong>{fmt(r.balanceKobo)}</strong>{r.clientMoney ? ' (client)' : ''}</p>)}</div>
                            <div><p className="text-2xs font-bold uppercase text-slate-400 mb-1">Equity</p>{balanceSheet.equityAccounts.map((r: any) => <p key={r.code}>{r.code} {r.name}: <strong>{fmt(r.balanceKobo)}</strong></p>)}<p>Current-year earnings: <strong>{fmt(balanceSheet.currentEarningsKobo)}</strong></p></div>
                        </div>
                    </>
                );
            }
            case 'cashFlow': {
                if (!cashFlow) return null;
                return (
                    <div className="space-y-1.5 text-sm">
                        <p>Operating: <strong>{fmt(cashFlow.operatingKobo)}</strong></p>
                        <p>Investing: <strong>{fmt(cashFlow.investingKobo)}</strong></p>
                        <p>Financing: <strong>{fmt(cashFlow.financingKobo)}</strong></p>
                        {cashFlow.uncategorizedKobo !== 0 && <p>Unclassified: <strong>{fmt(cashFlow.uncategorizedKobo)}</strong> — counterpart accounts without a cash-flow section; classify them on the chart of accounts.</p>}
                        <p>Net cash movement ({cashFlow.fromDate} → {cashFlow.toDate}): <strong>{fmt(cashFlow.netCashMovementKobo)}</strong> across {(cashFlow.cashAccounts ?? []).map((a: any) => a.code).join(', ') || 'no cash accounts'}.</p>
                    </div>
                );
            }
            case 'ownerStatement':
            case 'estateStatement': {
                const data = active === 'ownerStatement' ? ownerStatement : estateStatement;
                if (!propertyId) return <p className="text-sm text-slate-500 dark:text-zinc-400">Enter a property record id above, then this {active === 'ownerStatement' ? 'owner/landlord statement' : 'estate service-charge statement'} renders from the ledger.</p>;
                if (!data) return <p className="text-sm text-slate-500 dark:text-zinc-400">Running the statement…</p>;
                return (
                    <>
                        <p className="text-sm font-bold text-slate-800 dark:text-white mb-1">{String(data.propertyName ?? 'Property')} — {active === 'ownerStatement' ? 'owner statement' : 'estate statement'} ({fromDate} → {toDate})</p>
                        <div className="flex flex-wrap gap-2 mb-2">
                            {active === 'ownerStatement' ? (
                                <>
                                    <Badge tone="neutral">Rent invoiced {fmt(data.rentInvoicedKobo)}</Badge>
                                    <Badge tone="success">Rent collected {fmt(data.rentCollectedKobo)}</Badge>
                                    <Badge tone="warning">Expenditure {fmt(data.expenditureKobo)}</Badge>
                                    <Badge tone="info">Held for owner {fmt(data.heldForOwnerKobo)}</Badge>
                                </>
                            ) : (
                                <>
                                    <Badge tone="neutral">Billed {fmt(data.contributionBilledKobo)}</Badge>
                                    <Badge tone="success">Collected {fmt(data.contributionsCollectedKobo)}</Badge>
                                    <Badge tone="danger">Outstanding {fmt(data.outstandingContributionsKobo)}</Badge>
                                    <Badge tone="warning">Expenditure {fmt(data.expenditureKobo)}</Badge>
                                    <Badge tone="info">Closing position {fmt(data.closingPositionKobo)}</Badge>
                                </>
                            )}
                            <Button type="button" size="sm" variant="secondary" onClick={() => exportCsv(active === 'ownerStatement' ? 'owner-statement' : 'estate-statement', ['Item', 'Amount (₦)'], (data.supportingTransactions ?? []).map((t: any) => [`${t.invoiceNumber ?? ''} (${t.date})`, t.totalKobo / 100]))}>
                                <FileSpreadsheet className="w-3.5 h-3.5" /> Export CSV
                            </Button>
                        </div>
                        {noteBlock(data.note)}
                    </>
                );
            }
            case 'vatSummary': {
                if (!vatSummary) return null;
                return (
                    <>
                        <div className="flex flex-wrap gap-2 mb-2">
                            <Badge tone="warning">Output VAT {fmt(vatSummary.outputVatKobo)}</Badge>
                            <Badge tone="info">Input VAT {fmt(vatSummary.inputVatKobo)}</Badge>
                            <Badge tone={vatSummary.netVatPayableKobo >= 0 ? 'danger' : 'success'}>Net {fmt(vatSummary.netVatPayableKobo)}</Badge>
                            <Badge tone="neutral">Zero-rated {fmt(vatSummary.zeroRatedKobo)}</Badge>
                            <Badge tone="neutral">Non-taxable {fmt(vatSummary.exemptSalesKobo)}</Badge>
                            <Button type="button" size="sm" variant="secondary" onClick={() => exportCsv('vat-summary', ['Invoice', 'Date', 'Net (₦)', 'VAT (₦)', 'Price mode'], vatSummary.byInvoice.map((r: any) => [r.invoiceNumber ?? '', r.date, r.subTotalKobo / 100, r.vatKobo / 100, r.priceMode]))}>
                                <FileSpreadsheet className="w-3.5 h-3.5" /> Export CSV
                            </Button>
                        </div>
                        {noteBlock(vatSummary.note)}
                    </>
                );
            }
            case 'whtSchedule': {
                if (!whtSchedule) return null;
                return (
                    <>
                        <div className="flex flex-wrap gap-2 mb-2">
                            <Badge tone="warning">Withheld {fmt(whtSchedule.totalWithheldKobo)}</Badge>
                            <Badge tone="success">Reconciled via credit notes {fmt(whtSchedule.creditNotesReconciledKobo)}</Badge>
                            <Badge tone={whtSchedule.outstandingToReconcileKobo > 0 ? 'danger' : 'neutral'}>Awaiting reconciliation {fmt(whtSchedule.outstandingToReconcileKobo)}</Badge>
                            <Button type="button" size="sm" variant="secondary" onClick={() => exportCsv('wht-schedule', ['Invoice', 'Date', 'Client', 'Net fee (₦)', 'WHT rate %', 'WHT (₦)'], whtSchedule.rows.map((r: any) => [r.invoiceNumber ?? '', r.date, r.client ?? '', r.subTotalKobo / 100, r.withholdingRatePct, r.withholdingKobo / 100]))}>
                                <FileSpreadsheet className="w-3.5 h-3.5" /> Export CSV
                            </Button>
                        </div>
                        {noteBlock(whtSchedule.note)}
                    </>
                );
            }
            default:
                return null;
        }
    };

    const ICONS: Record<string, React.ReactNode> = {
        trialBalance: <Scale className="w-3.5 h-3.5" />,
        generalLedger: <BookOpen className="w-3.5 h-3.5" />,
        journalRegister: <BookOpen className="w-3.5 h-3.5" />,
        arAging: <Receipt className="w-3.5 h-3.5" />,
        tenantBalances: <Users className="w-3.5 h-3.5" />,
        depositLiability: <ShieldCheck className="w-3.5 h-3.5" />,
        expenseAnalysis: <BarChart3 className="w-3.5 h-3.5" />,
        pnl: <BarChart3 className="w-3.5 h-3.5" />,
        balanceSheet: <Landmark className="w-3.5 h-3.5" />,
        cashFlow: <Banknote className="w-3.5 h-3.5" />,
        ownerStatement: <Users className="w-3.5 h-3.5" />,
        estateStatement: <Landmark className="w-3.5 h-3.5" />,
        vatSummary: <Receipt className="w-3.5 h-3.5" />,
        whtSchedule: <Receipt className="w-3.5 h-3.5" />,
    };

    return (
        <Card padding="md" className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 mb-2">Accounting reports (from the general ledger)</p>
            <div className="flex flex-wrap gap-1.5 mb-3">
                {REPORTS.map((r) => (
                    <Button
                        key={r.key}
                        type="button"
                        size="sm"
                        variant={active === r.key ? 'primary' : 'outline'}
                        className="!text-2xs !px-2 !py-1"
                        onClick={() => setActive(r.key)}
                    >
                        {ICONS[r.key]} {r.label}
                    </Button>
                ))}
            </div>
            {periodBar}
            {renderBody()}
            {notice && <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-2">{notice}</p>}
            <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-3">
                These reports prepare the DATA a Nigerian accountant needs; the applicable reporting framework (IFRS / IFRS for SMEs) and every classification decision remain the accountant's professional determination — the software records, reconciles and presents, it does not certify.
            </p>
        </Card>
    );
};

export default AccountingReports;

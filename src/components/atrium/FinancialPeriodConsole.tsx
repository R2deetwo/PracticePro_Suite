/**
 * FinancialPeriodConsole — ATRIUM FINANCIALS (master spec §9.1–9.5, 2026-12-26).
 * The interactive half of the Financials overview: financial-year &
 * reporting-period selector, drill-down KPI tiles, period-scoped P&L
 * snapshot + trial-balance check, budget vs actual, and the GL readiness
 * strip. FinancialOverview (its static sibling) stays primitives-pure per
 * the Round F1 source contract; everything interactive lives here.
 *
 * Every figure is the server's; every figure names its reporting period.
 * ui/ primitives only (ADR-0004 ratchet).
 */
import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { Badge, Button, Card, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui';
import { formatNaira } from '../../utils/formatting';
import {
    recentFinancialYears, resolveReportingPeriod, monthsOfFinancialYear,
    fiscalYearForDate, type ReportingGranularity,
} from '../../utils/financialPeriods';
import {
    CalendarRange, Landmark, Scale, PieChart, ArrowRight, Inbox, Wallet, TrendingUp, AlertTriangle,
} from 'lucide-react';

export interface FinancialPeriodConsoleProps {
    firmId: string;
}

const monthLabel = (key: string) => {
    const [y, m] = key.split('-');
    const idx = Number(m) - 1;
    const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${names[idx] ?? m} ${String(y).slice(2)}`;
};

const GRANULARITIES: Array<{ value: ReportingGranularity; label: string }> = [
    { value: 'annual', label: 'Full financial year' },
    { value: 'ytd', label: 'Year to date' },
    { value: 'quarter', label: 'Quarter' },
    { value: 'month', label: 'Month' },
];

export const FinancialPeriodConsole: React.FC<FinancialPeriodConsoleProps> = ({ firmId }) => {
    const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };
    const { navigateTo } = useUI();

    // ── Reporting-period state (master spec §9.1) ──
    const fyWindow: any = useQuery(
        api.financialConfig.getFinancialYearWindow,
        firmId ? { firmId, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined } : 'skip'
    );
    const todayISO = new Date().toISOString().slice(0, 10);
    const [fyKey, setFyKey] = useState<string>('');
    const [granularity, setGranularity] = useState<ReportingGranularity>('ytd');
    const [monthKey, setMonthKey] = useState<string>(todayISO.slice(0, 7));

    const fyList = useMemo(() => recentFinancialYears(todayISO, fyWindow?.startMonth ?? 1, 3), [fyWindow?.startMonth, todayISO]);
    const selectedFy = useMemo(() => {
        if (fyKey) {
            const found = fyList.find((f) => f.fiscalYear === fyKey);
            if (found) return found;
        }
        if (fyWindow?.startISO) {
            return { fiscalYear: fyWindow.fiscalYear, startISO: fyWindow.startISO, endISO: fyWindow.endISO, label: fyWindow.fiscalYear };
        }
        return fiscalYearForDate(todayISO, 1);
    }, [fyKey, fyList, fyWindow, todayISO]);

    const period = useMemo(
        () => resolveReportingPeriod(granularity, selectedFy, todayISO, monthKey),
        [granularity, selectedFy, todayISO, monthKey],
    );

    // Period-scoped, GL-derived data.
    const pnl: any = useQuery(
        api.financialStatements.getProfitAndLoss,
        firmId ? { firmId, fromDate: period.startISO, toDate: period.endISO, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined } : 'skip'
    );
    const trialBalance: any = useQuery(
        api.generalLedger.getTrialBalance,
        firmId ? { firmId, fromDate: period.startISO, toDate: period.endISO, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined } : 'skip'
    );
    const budgets: any = useQuery(
        api.budgets.getBudgetVsActual,
        firmId ? { firmId, financialYear: selectedFy.fiscalYear, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined } : 'skip'
    );
    const glHealth: any = useQuery(
        api.generalLedger.glHealthCheck,
        firmId ? { firmId, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined } : 'skip'
    );
    const seedCoa = useMutation(api.generalLedger.seedChartOfAccounts);
    const [seeding, setSeeding] = useState(false);
    const [notice, setNotice] = useState('');

    const drillTo = (tab: 'invoices' | 'monitor' | 'inbox' | 'reconcile') => {
        navigateTo('billing', null, { billingTab: tab, openedFrom: 'financialPeriodConsole' });
    };

    const budgetRows: any[] = budgets?.rows ?? [];

    return (
        <div className="space-y-6">
            {/* ── Reporting-period selector ── */}
            <div className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-4">
                <p className="text-2xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 mb-2 flex items-center gap-1.5">
                    <CalendarRange className="w-3.5 h-3.5" /> Reporting period
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Select
                        label="Financial year"
                        value={selectedFy.fiscalYear}
                        onChange={(e) => setFyKey(String((e.target as HTMLSelectElement).value))}
                        options={fyList.map((f) => ({ value: f.fiscalYear, label: f.label }))}
                    />
                    <Select
                        label="Granularity"
                        value={granularity}
                        onChange={(e) => setGranularity(String((e.target as HTMLSelectElement).value) as ReportingGranularity)}
                        options={GRANULARITIES}
                    />
                    {(granularity === 'month' || granularity === 'quarter') && (
                        <Select
                            label={granularity === 'month' ? 'Month' : 'Quarter ending'}
                            value={monthKey}
                            onChange={(e) => setMonthKey(String((e.target as HTMLSelectElement).value))}
                            options={monthsOfFinancialYear(selectedFy).map((k) => ({ value: k, label: monthLabel(k) }))}
                        />
                    )}
                </div>
                <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-2">
                    Period in use: <strong className="text-slate-700 dark:text-zinc-200">{period.label}</strong>. Every GL-derived figure below covers exactly this window.
                </p>
            </div>

            {/* ── Drill-down tiles (master spec §9.2: a KPI must reach its records) ── */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Card
                    role="button"
                    tabIndex={0}
                    aria-label="Income (cleared) — open the ledger manager"
                    onClick={() => drillTo('reconcile')}
                    onKeyDown={(e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') drillTo('reconcile'); }}
                    className="text-left rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-4 hover:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-colors cursor-pointer"
                >
                    <p className="text-2xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 flex items-center gap-1">
                        <TrendingUp className="w-3 h-3" /> Income (cleared) <ArrowRight className="w-3 h-3 opacity-0 group-hover:opacity-100" />
                    </p>
                    <p className="text-sm font-semibold text-slate-500 dark:text-zinc-400 mt-1">Reconciliation console →</p>
                </Card>
                <Card
                    role="button"
                    tabIndex={0}
                    aria-label="Arrears and risk — open the billing monitor"
                    onClick={() => drillTo('monitor')}
                    onKeyDown={(e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') drillTo('monitor'); }}
                    className="text-left rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-4 hover:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-colors cursor-pointer"
                >
                    <p className="text-2xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> Arrears &amp; risk
                    </p>
                    <p className="text-sm font-semibold text-slate-500 dark:text-zinc-400 mt-1">Billing monitor →</p>
                </Card>
                <Card
                    role="button"
                    tabIndex={0}
                    aria-label="Outstanding invoices — open the invoice list"
                    onClick={() => drillTo('invoices')}
                    onKeyDown={(e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') drillTo('invoices'); }}
                    className="text-left rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-4 hover:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-colors cursor-pointer"
                >
                    <p className="text-2xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 flex items-center gap-1">
                        <Inbox className="w-3 h-3" /> Outstanding invoices
                    </p>
                    <p className="text-sm font-semibold text-slate-500 dark:text-zinc-400 mt-1">Invoices list →</p>
                </Card>
                <Card
                    role="button"
                    tabIndex={0}
                    aria-label="Unallocated receipts — open payment proofs"
                    onClick={() => drillTo('inbox')}
                    onKeyDown={(e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') drillTo('inbox'); }}
                    className="text-left rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-4 hover:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-colors cursor-pointer"
                >
                    <p className="text-2xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 flex items-center gap-1">
                        <Wallet className="w-3 h-3" /> Unallocated receipts
                    </p>
                    <p className="text-sm font-semibold text-slate-500 dark:text-zinc-400 mt-1">Payment proofs →</p>
                </Card>
            </div>

            {/* ── P&L snapshot + trial-balance check for the selected period ── */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-4">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 mb-2 flex items-center gap-1.5">
                        <PieChart className="w-3.5 h-3.5" /> Profit &amp; loss snapshot — {period.label}
                    </p>
                    {pnl === undefined ? (
                        <p className="text-sm text-slate-500 dark:text-zinc-400">Loading the ledger…</p>
                    ) : (
                        <>
                            <div className="grid grid-cols-3 gap-2 mb-2">
                                <div>
                                    <p className="text-2xs text-slate-400 dark:text-zinc-500 uppercase font-bold">Income</p>
                                    <p className="text-sm font-black text-emerald-600 dark:text-emerald-400">{formatNaira((pnl.totalIncomeKobo ?? 0) / 100)}</p>
                                </div>
                                <div>
                                    <p className="text-2xs text-slate-400 dark:text-zinc-500 uppercase font-bold">Expenses</p>
                                    <p className="text-sm font-black text-rose-600 dark:text-rose-400">{formatNaira((pnl.totalExpenseKobo ?? 0) / 100)}</p>
                                </div>
                                <div>
                                    <p className="text-2xs text-slate-400 dark:text-zinc-500 uppercase font-bold">Net</p>
                                    <p className={`text-sm font-black ${(pnl.netSurplusKobo ?? 0) >= 0 ? 'text-slate-900 dark:text-white' : 'text-rose-600 dark:text-rose-400'}`}>
                                        {formatNaira((pnl.netSurplusKobo ?? 0) / 100)}
                                    </p>
                                </div>
                            </div>
                            <p className="text-2xs text-slate-500 dark:text-zinc-400">
                                Client-funded estate expenditure in this window: <strong>{formatNaira((pnl.clientFundedExpenseKobo ?? 0) / 100)}</strong> — money spent from service-charge funds held, never management profit.
                            </p>
                        </>
                    )}
                </div>
                <div className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-4">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 mb-2 flex items-center gap-1.5">
                        <Scale className="w-3.5 h-3.5" /> Trial balance check — {period.label}
                    </p>
                    {trialBalance === undefined ? (
                        <p className="text-sm text-slate-500 dark:text-zinc-400">Loading the ledger…</p>
                    ) : (
                        <>
                            <div className="flex items-center gap-2 mb-1.5">
                                <Badge tone={trialBalance.balanced ? 'success' : 'danger'}>
                                    {trialBalance.balanced ? 'Balanced' : 'OUT OF BALANCE'}
                                </Badge>
                                <span className="text-2xs text-slate-500 dark:text-zinc-400">{trialBalance.lineCount ?? 0} journal lines</span>
                            </div>
                            <p className="text-2xs text-slate-500 dark:text-zinc-400">
                                Debits {formatNaira((trialBalance.totalDebitKobo ?? 0) / 100)} · Credits {formatNaira((trialBalance.totalCreditKobo ?? 0) / 100)}.
                                {(trialBalance.rows ?? []).length === 0 && ' No journals posted in this window yet — the daily catch-up posts subledger movements into the ledger.'}
                            </p>
                        </>
                    )}
                </div>
            </div>

            {/* ── Budget vs actual (master spec §9.3–9.4) ── */}
            <div className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 mb-2 flex items-center gap-1.5">
                    <Landmark className="w-3.5 h-3.5" /> Budget vs actual — {selectedFy.fiscalYear}
                    {budgets && <Badge tone="neutral" className="ml-2">{budgets.lineCount} lines</Badge>}
                </p>
                {budgets === undefined ? (
                    <p className="text-sm text-slate-500 dark:text-zinc-400">Loading budgets…</p>
                ) : budgetRows.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-zinc-400">
                        No budget lines for {selectedFy.fiscalYear} yet. Budgets are set per organisation / estate / property and
                        per expense category, then approved — raise them in the Budgets console. Forecast figures, where added,
                        are clearly labelled projections, never confirmed collections.
                    </p>
                ) : (
                    <Table className="min-w-full text-sm">
                        <TableHeader>
                            <TableRow className="text-left text-2xs uppercase tracking-wide text-slate-400 dark:text-zinc-500">
                                <TableHead className="py-1.5 pr-3">Category</TableHead>
                                <TableHead className="py-1.5 pr-3">Scope</TableHead>
                                <TableHead className="py-1.5 pr-3" align="right">Budget</TableHead>
                                <TableHead className="py-1.5 pr-3" align="right">Actual</TableHead>
                                <TableHead className="py-1.5 pr-3" align="right">Variance</TableHead>
                                <TableHead className="py-1.5 pr-3" align="right">Var %</TableHead>
                                <TableHead className="py-1.5">Status</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody className="divide-y divide-slate-100 dark:divide-zinc-700/60">
                            {budgetRows.slice(0, 12).map((r) => (
                                <TableRow key={r.budgetId}>
                                    <TableCell className="py-1.5 pr-3 font-semibold text-slate-800 dark:text-white">{String(r.category)}</TableCell>
                                    <TableCell className="py-1.5 pr-3 text-2xs text-slate-500 dark:text-zinc-400">{String(r.scope)}{r.scopeName ? ` · ${r.scopeName}` : ''}</TableCell>
                                    <TableCell className="py-1.5 pr-3 text-right font-bold text-slate-800 dark:text-white">{formatNaira(r.budgetKobo / 100)}</TableCell>
                                    <TableCell className="py-1.5 pr-3 text-right font-bold text-slate-800 dark:text-white">{formatNaira(r.actualKobo / 100)}</TableCell>
                                    <TableCell className={`py-1.5 pr-3 text-right font-semibold ${r.varianceKobo >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                        {formatNaira(r.varianceKobo / 100)}
                                    </TableCell>
                                    <TableCell className="py-1.5 pr-3 text-right text-slate-600 dark:text-zinc-300">{r.variancePct == null ? '—' : `${r.variancePct}%`}</TableCell>
                                    <TableCell className="py-1.5"><Badge tone={r.status === 'approved' ? 'success' : 'warning'}>{String(r.status)}</Badge></TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                )}
                {budgetRows.length > 0 && (
                    <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-2">
                        Actuals source: {budgetRows[0]?.actualSource === 'general_ledger' ? 'general ledger (account-coded lines) and estate subledger (category lines)' : 'estate subledger by category'}.
                    </p>
                )}
            </div>

            {/* ── GL readiness strip (accountant handover, master spec §13) ── */}
            {glHealth && (
                <div className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-4">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 mb-2">General ledger readiness</p>
                    {glHealth.accountsSeeded === 0 ? (
                        <div className="flex flex-wrap items-center gap-3">
                            <span className="text-sm text-slate-600 dark:text-zinc-300">The chart of accounts is not seeded yet — seed the default Nigerian property chart to start posting.</span>
                            <Button
                                type="button"
                                size="sm"
                                variant="primary"
                                loading={seeding}
                                onClick={async () => {
                                    setSeeding(true);
                                    setNotice('');
                                    try {
                                        await seedCoa({ firmId, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined });
                                        setNotice('Chart of accounts seeded.');
                                    } catch (e: any) {
                                        setNotice(e?.message || 'The seed failed.');
                                    }
                                    setSeeding(false);
                                }}
                            >
                                Seed chart of accounts
                            </Button>
                        </div>
                    ) : (
                        <div className="flex flex-wrap gap-2">
                            <Badge tone="success">{glHealth.accountsSeeded}/{glHealth.seedExpected} accounts</Badge>
                            <Badge tone="info">{glHealth.journalCount} journals</Badge>
                            <Badge tone="neutral">{glHealth.reversalCount} reversals</Badge>
                            <Badge tone="neutral">{glHealth.openingBalanceCount} opening entries</Badge>
                            <Badge tone={glHealth.closedPeriods > 0 ? 'warning' : 'neutral'}>{glHealth.closedPeriods} closed periods</Badge>
                        </div>
                    )}
                    {notice && <p className={`text-xs mt-2 ${/fail|error|required/i.test(notice) ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'}`}>{notice}</p>}
                </div>
            )}
        </div>
    );
};

export default FinancialPeriodConsole;

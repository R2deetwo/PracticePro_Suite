/**
 * FinancialPeriodConsole — ATRIUM FINANCIALS (master spec §9.1–9.5; ATRIUM
 * operational brief §5–§6, 2026-12-26). The interactive half of the
 * Financials overview:
 *
 *   §5.1  financial-year + reporting-period selector — FY list, YTD, month,
 *         quarter, full-year AND custom date range; the selected period is
 *         displayed next to EVERY figure (no ambiguous totals).
 *   §5.2  interactive KPI cards — Collected, Outstanding, Defaults,
 *         Invoices issued, Expenses, Cash position, Budget utilisation.
 *         Every figure comes from the server's getFinancialKpis / budget
 *         queries (NEVER a competing client-side calculation) and every
 *         card navigates to the records behind it (payments, invoices,
 *         overdue list, reports, ledger manager).
 *   §6    prior-year budget / actual / variance — the current FY budget vs
 *         actual table gains a prior-year actual column and a vs-prior
 *         variance; the forecast is a clearly-labelled run-rate projection,
 *         never presented as actuals. Missing historical budgets show as
 *         "not configured" — never as zero.
 *
 * FinancialOverview (the static sibling) stays primitives-pure per the
 * Round F1 source contract; everything interactive lives here.
 */
import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { Badge, Button, Card, Input, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui';
import { formatNaira } from '../../utils/formatting';
import {
    recentFinancialYears, resolveReportingPeriod, resolveCustomPeriod, monthsOfFinancialYear,
    fiscalYearForDate, type ReportingGranularity,
} from '../../utils/financialPeriods';
import {
    CalendarRange, Landmark, Scale, PieChart, ArrowRight, Inbox, Wallet, TrendingUp, AlertTriangle,
    Banknote, FileText, Receipt, PiggyBank, BarChart3,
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
    { value: 'ytd', label: 'Year to date' },
    { value: 'annual', label: 'Full financial year' },
    { value: 'quarter', label: 'Quarter' },
    { value: 'month', label: 'Month' },
    { value: 'custom', label: 'Custom range' },
];

const naira = (kobo: number | null | undefined) => formatNaira((Number(kobo) || 0) / 100);

export const FinancialPeriodConsole: React.FC<FinancialPeriodConsoleProps> = ({ firmId }) => {
    const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };
    const { navigateTo } = useUI();

    // ── Reporting-period state (§5.1) ──
    const fyWindow: any = useQuery(
        api.financialConfig.getFinancialYearWindow,
        firmId ? { firmId, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined } : 'skip'
    );
    const todayISO = new Date().toISOString().slice(0, 10);
    const [fyKey, setFyKey] = useState<string>('');
    const [granularity, setGranularity] = useState<ReportingGranularity>('ytd');
    const [monthKey, setMonthKey] = useState<string>(todayISO.slice(0, 7));
    const [customStart, setCustomStart] = useState<string>(`${todayISO.slice(0, 4)}-01-01`);
    const [customEnd, setCustomEnd] = useState<string>(todayISO);
    const [customError, setCustomError] = useState<string>('');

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

    const customPeriod = useMemo(() => {
        try {
            const p = resolveCustomPeriod(customStart, customEnd);
            setCustomError('');
            return p;
        } catch (e: any) {
            setCustomError(e?.message || 'Invalid range');
            return null;
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [customStart, customEnd]);

    const period = useMemo(() => {
        if (granularity === 'custom') {
            return customPeriod || resolveReportingPeriod('ytd', selectedFy, todayISO, monthKey);
        }
        return resolveReportingPeriod(granularity, selectedFy, todayISO, monthKey);
    }, [granularity, customPeriod, selectedFy, todayISO, monthKey]);

    // ── Server figures (§5.2 — one KPI source: getFinancialKpis) ──
    const kpis: any = useQuery(
        api.financialStatements.getFinancialKpis,
        firmId
            ? { firmId, fromDate: period.startISO, toDate: period.endISO, asOfDate: period.endISO > todayISO ? todayISO : period.endISO, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined }
            : 'skip'
    );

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
        // ATRIUM §6: explicit FY window — the query's internal default is a
        // January-start year, which would be WRONG for non-January FYs and
        // for prior-year windows. Always pass the resolved dates.
        firmId ? { firmId, financialYear: selectedFy.fiscalYear, fromDate: selectedFy.startISO, toDate: selectedFy.endISO, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined } : 'skip'
    );
    // Prior-year budget/actual (§6): same query, prior FY string + ITS window.
    const priorFy = useMemo(() => {
        const priorKey = `FY${Number(selectedFy.fiscalYear.slice(2)) - 1}`;
        return fyList.find((f) => f.fiscalYear === priorKey) || null;
    }, [selectedFy, fyList]);
    const priorBudgets: any = useQuery(
        api.budgets.getBudgetVsActual,
        firmId && priorFy
            ? { firmId, financialYear: priorFy.fiscalYear, fromDate: priorFy.startISO, toDate: priorFy.endISO, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined }
            : 'skip'
    );
    const glHealth: any = useQuery(
        api.generalLedger.glHealthCheck,
        firmId ? { firmId, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined } : 'skip'
    );
    const seedCoa = useMutation(api.generalLedger.seedChartOfAccounts);
    const [seeding, setSeeding] = useState(false);
    const [notice, setNotice] = useState('');

    const drillTo = (tab: 'invoices' | 'monitor' | 'inbox' | 'reconcile' | 'payments' | 'reports', extra?: Record<string, unknown>) => {
        navigateTo('billing', null, { billingTab: tab, openedFrom: 'financialPeriodConsole', ...(extra || {}) });
    };

    const budgetRows: any[] = budgets?.rows ?? [];
    const priorRows: any[] = priorBudgets?.rows ?? [];
    const priorByKey = useMemo(() => {
        const m = new Map<string, any>();
        for (const r of priorRows) {
            m.set(`${String(r.scope)}:${r.scopeId ?? ''}:${String(r.category)}`, r);
        }
        return m;
    }, [priorRows]);
    const priorConfigured = priorRows.length > 0;

    // §6 forecast — a clearly-labelled run-rate projection of the FY-end
    // position, shown only when the selected period covers PART of the FY
    // (YTD / month / quarter / custom ending before the FY end). It is a
    // PROJECTION, never a result, and the UI says so at every occurrence.
    const forecast = useMemo(() => {
        if (!kpis) return null;
        if (period.endISO >= selectedFy.endISO) return null;
        const startMs = Date.parse(period.startISO);
        const endMs = Date.parse(period.endISO);
        const fyStartMs = Date.parse(selectedFy.startISO);
        const fyEndMs = Date.parse(selectedFy.endISO);
        if (!(endMs > startMs) || !(fyEndMs > fyStartMs) || startMs < fyStartMs) return null;
        const elapsedDays = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);
        const fyDays = Math.max(1, Math.round((fyEndMs - fyStartMs) / 86_400_000) + 1);
        const rate = fyDays / elapsedDays;
        return {
            incomeKobo: Math.round((kpis.incomeKobo ?? 0) * rate),
            expensesKobo: Math.round((kpis.expensesKobo ?? 0) * rate),
            netSurplusKobo: Math.round((kpis.netSurplusKobo ?? 0) * rate),
            label: `Run-rate forecast for ${selectedFy.fiscalYear} (projected from ${elapsedDays} of ${fyDays} days — a projection, not actuals)`,
        };
    }, [kpis, period, selectedFy]);

    const budgetTotal = budgets?.totalBudgetKobo ?? 0;
    const budgetActual = budgets?.totalActualKobo ?? 0;
    const budgetUtilisationPct = budgetTotal > 0 ? Math.round((budgetActual / budgetTotal) * 1000) / 10 : null;

    // ── KPI cards (§5.2) ──
    interface KpiCardSpec {
        key: string;
        label: string;
        value: string;
        context: string;
        icon: React.ReactNode;
        nav: { tab: 'invoices' | 'payments' | 'reports' | 'monitor'; extra?: Record<string, unknown> };
        tone?: 'default' | 'warning' | 'danger' | 'success';
        loading?: boolean;
    }

    const kpiCards: KpiCardSpec[] = kpis
        ? [
            {
                key: 'collected',
                label: 'Collected',
                value: naira(kpis.collectedKobo),
                context: `Cash received · ${period.label}`,
                icon: <Banknote className="w-3.5 h-3.5" />,
                nav: { tab: 'payments' },
            },
            {
                key: 'outstanding',
                label: 'Outstanding',
                value: naira(kpis.outstandingKobo),
                context: `Unpaid balances as of ${kpis.asOfDate}`,
                icon: <Receipt className="w-3.5 h-3.5" />,
                nav: { tab: 'invoices', extra: { invoiceStatusFilter: 'Unpaid' } },
                tone: (kpis.outstandingKobo ?? 0) > 0 ? 'warning' : 'default',
            },
            {
                key: 'defaults',
                label: 'Defaults',
                value: naira(kpis.overdueKobo),
                context: `${kpis.overdueCount ?? 0} invoice(s) past due · ${period.label}`,
                icon: <AlertTriangle className="w-3.5 h-3.5" />,
                nav: { tab: 'invoices', extra: { invoiceStatusFilter: 'Overdue' } },
                tone: (kpis.overdueKobo ?? 0) > 0 ? 'danger' : 'default',
            },
            {
                key: 'invoices',
                label: 'Invoices issued',
                value: `${kpis.invoicesIssuedCount ?? 0}`,
                context: `${naira(kpis.invoicesIssuedTotalKobo)} issued · ${period.label}`,
                icon: <FileText className="w-3.5 h-3.5" />,
                nav: { tab: 'invoices' },
            },
            {
                key: 'expenses',
                label: 'Expenses',
                value: naira(kpis.expensesKobo),
                context: `Ledger expense accounts · ${period.label}`,
                icon: <TrendingUp className="w-3.5 h-3.5" />,
                nav: { tab: 'reports' },
            },
            {
                key: 'cash',
                label: 'Cash position',
                value: naira(kpis.cashPositionKobo),
                context: `Bank & cash accounts as of ${kpis.asOfDate}`,
                icon: <PiggyBank className="w-3.5 h-3.5" />,
                nav: { tab: 'reports' },
            },
            {
                key: 'budget',
                label: 'Budget utilisation',
                value: budgetUtilisationPct == null ? '—' : `${budgetUtilisationPct}%`,
                context: budgetTotal > 0
                    ? `${naira(budgetActual)} of ${naira(budgetTotal)} · ${selectedFy.fiscalYear}`
                    : `No approved budget for ${selectedFy.fiscalYear} yet`,
                icon: <BarChart3 className="w-3.5 h-3.5" />,
                nav: { tab: 'reports' },
                tone: budgetUtilisationPct != null && budgetUtilisationPct > 100 ? 'danger' : 'default',
            },
        ]
        : [];

    const kpiToneClass = (tone: KpiCardSpec['tone']) =>
        tone === 'danger' ? 'border-rose-300 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950/30'
        : tone === 'warning' ? 'border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30'
        : 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700';

    return (
        <div className="space-y-6">
            {/* ── §5.1 Reporting-period selector ── */}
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
                    {granularity === 'custom' ? (
                        <div className="grid grid-cols-2 gap-2">
                            <label className="block">
                                <span className="text-2xs font-bold uppercase tracking-wide text-slate-400">From</span>
                                <Input type="date" value={customStart} onChange={(e) => setCustomStart((e.target as HTMLInputElement).value)}
                                    className="mt-1 w-full rounded-lg text-sm" />
                            </label>
                            <label className="block">
                                <span className="text-2xs font-bold uppercase tracking-wide text-slate-400">To</span>
                                <Input type="date" value={customEnd} onChange={(e) => setCustomEnd((e.target as HTMLInputElement).value)}
                                    className="mt-1 w-full rounded-lg text-sm" />
                            </label>
                        </div>
                    ) : (granularity === 'month' || granularity === 'quarter') ? (
                        <Select
                            label={granularity === 'month' ? 'Month' : 'Quarter ending'}
                            value={monthKey}
                            onChange={(e) => setMonthKey(String((e.target as HTMLSelectElement).value))}
                            options={monthsOfFinancialYear(selectedFy).map((k) => ({ value: k, label: monthLabel(k) }))}
                        />
                    ) : null}
                </div>
                {granularity === 'custom' && customError && (
                    <p className="text-2xs text-rose-500 mt-1.5">{customError} — showing year-to-date until the range is valid.</p>
                )}
                <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-2">
                    Period in use: <strong className="text-slate-700 dark:text-zinc-200">{period.label}</strong>. Every GL-derived figure below covers exactly this window.
                </p>
            </div>

            {/* ── §5.2 Interactive KPI cards — server figures, each navigates
                   to the records behind it ── */}
            <div>
                <p className="text-2xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 mb-2">
                    Key indicators — every figure is ledger- or subledger-sourced and names its period
                </p>
                {kpis === undefined ? (
                    <div className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-4">
                        <p className="text-sm text-slate-500 dark:text-zinc-400">Loading the accounting figures…</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        {kpiCards.map((c) => (
                            <Card
                                key={c.key}
                                role="button"
                                tabIndex={0}
                                aria-label={`${c.label} (${c.context}) — open the underlying records`}
                                onClick={() => drillTo(c.nav.tab, c.nav.extra)}
                                onKeyDown={(e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') drillTo(c.nav.tab, c.nav.extra); }}
                                className={`text-left rounded-lg p-4 hover:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-colors cursor-pointer ${kpiToneClass(c.tone)}`}
                            >
                                <p className="text-2xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 flex items-center gap-1">
                                    {c.icon} {c.label} <ArrowRight className="w-3 h-3 ml-auto opacity-60" />
                                </p>
                                <p className="text-base font-black text-slate-900 dark:text-white mt-1 truncate">{c.value}</p>
                                <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">{c.context}</p>
                            </Card>
                        ))}
                    </div>
                )}
                {kpis && (
                    <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-1.5">
                        Sources: cash &amp; P&amp;L figures from the general ledger; outstanding/defaults from the invoice subledger (credit-aware) — both reconcile with the reports tab.
                    </p>
                )}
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
                            {forecast && (
                                <div className="mt-2 rounded-lg border border-dashed border-amber-400 dark:border-amber-700 bg-amber-50/50 dark:bg-amber-950/20 p-2.5">
                                    <p className="text-2xs font-black uppercase tracking-wide text-amber-600 dark:text-amber-400">Forecast — projection, not actuals</p>
                                    <p className="text-2xs text-slate-600 dark:text-zinc-300 mt-1">
                                        {forecast.incomeKobo >= 0 ? 'Income' : ''} projected FY-end: income {formatNaira(forecast.incomeKobo / 100)} · expenses {formatNaira(forecast.expensesKobo / 100)} · net {formatNaira(forecast.netSurplusKobo / 100)}.
                                    </p>
                                    <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-0.5">{forecast.label}</p>
                                </div>
                            )}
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

            {/* ── §6 Budget vs actual — current FY, prior-year actual, variance ── */}
            <div className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 mb-2 flex items-center gap-1.5">
                    <Landmark className="w-3.5 h-3.5" /> Budget vs actual — {selectedFy.fiscalYear} ({selectedFy.startISO} – {selectedFy.endISO})
                    {budgets && <Badge tone="neutral" className="ml-2">{budgets.lineCount} lines</Badge>}
                </p>
                {budgets === undefined ? (
                    <p className="text-sm text-slate-500 dark:text-zinc-400">Loading budgets…</p>
                ) : budgetRows.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-zinc-400">
                        No budget lines for {selectedFy.fiscalYear} yet — this is <strong>not configured</strong>, which is different from zero expenditure.
                        Budgets are set per organisation / estate / property and per expense category, then approved. Forecast figures, where added,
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
                                <TableHead className="py-1.5 pr-3" align="right">Prior-yr actual</TableHead>
                                <TableHead className="py-1.5">Status</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody className="divide-y divide-slate-100 dark:divide-zinc-700/60">
                            {budgetRows.slice(0, 12).map((r) => {
                                const prior = priorByKey.get(`${String(r.scope)}:${r.scopeId ?? ''}:${String(r.category)}`);
                                const vsPrior = prior ? r.actualKobo - prior.actualKobo : null;
                                return (
                                    <TableRow key={r.budgetId}>
                                        <TableCell className="py-1.5 pr-3 font-semibold text-slate-800 dark:text-white">{String(r.category)}</TableCell>
                                        <TableCell className="py-1.5 pr-3 text-2xs text-slate-500 dark:text-zinc-400">{String(r.scope)}{r.scopeName ? ` · ${r.scopeName}` : ''}</TableCell>
                                        <TableCell className="py-1.5 pr-3 text-right font-bold text-slate-800 dark:text-white">{formatNaira(r.budgetKobo / 100)}</TableCell>
                                        <TableCell className="py-1.5 pr-3 text-right font-bold text-slate-800 dark:text-white">{formatNaira(r.actualKobo / 100)}</TableCell>
                                        <TableCell className={`py-1.5 pr-3 text-right font-semibold ${r.varianceKobo >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                            {formatNaira(r.varianceKobo / 100)}
                                        </TableCell>
                                        <TableCell className="py-1.5 pr-3 text-right text-slate-600 dark:text-zinc-300">{r.variancePct == null ? '—' : `${r.variancePct}%`}</TableCell>
                                        <TableCell className="py-1.5 pr-3 text-right text-slate-600 dark:text-zinc-300" title={prior ? `${priorFy?.fiscalYear} actual` : 'No prior-year budget row for this category'}>
                                            {prior ? formatNaira(prior.actualKobo / 100) : <span className="text-slate-400">not configured</span>}
                                        </TableCell>
                                        <TableCell className="py-1.5"><Badge tone={r.status === 'approved' ? 'success' : 'warning'}>{String(r.status)}</Badge></TableCell>
                                    </TableRow>
                                );
                            })}
                        </TableBody>
                    </Table>
                )}
                {budgetRows.length > 0 && (
                    <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-2">
                        Actuals source: {budgetRows[0]?.actualSource === 'general_ledger' ? 'general ledger (account-coded lines) and estate subledger (category lines)' : 'estate subledger by category'}.
                        {priorFy && !priorConfigured && ` No prior-year (${priorFy.fiscalYear}) budget rows exist — historical comparison is unavailable, not zero.`}
                        {priorFy && priorConfigured && ` Prior-year actuals from ${priorFy.fiscalYear} (${priorFy.startISO} – ${priorFy.endISO}).`}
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

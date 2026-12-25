/**
 * BankRecConsole — ATRIUM FINANCIALS (master spec §7.1–7.2, 2026-12-26).
 * The BANK half of reconciliation (the proof half is ReconciliationConsole):
 *   • register bank accounts with client-money attribution (last-4 only),
 *   • import a CSV statement (paste) with duplicate detection,
 *   • auto-match exact lines / manually match to a record id,
 *   • book adjustments for genuine bank charges/errors (balanced journal),
 *   • complete the reconciliation — REFUSED while a difference remains,
 *   • reopen a completed reconciliation only via an approved request.
 * ui/ primitives only (ADR-0004); every figure is the server's.
 */
import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { Badge, Button, Card, EmptyState, Input, MoneyInput, Select, Textarea } from '../ui';
import { formatNaira } from '../../utils/formatting';
import { Landmark, FileUp, Puzzle, LockKeyhole, CheckCircle2, RotateCcw } from 'lucide-react';

export interface BankRecConsoleProps {
    firmId: string;
}

export const BankRecConsole: React.FC<BankRecConsoleProps> = ({ firmId }) => {
    const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };
    const auth = { userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined };

    const accounts: any[] | undefined = useQuery(
        api.bankReconciliation.listBankAccounts,
        firmId ? { firmId, ...auth } : 'skip'
    );
    const [accountId, setAccountId] = useState<string>('');
    const account = useMemo(
        () => (accounts ?? []).find((a) => String(a._id) === accountId) ?? (accounts ?? [])[0] ?? null,
        [accounts, accountId],
    );

    const [statusFilter, setStatusFilter] = useState('unmatched');
    const transactions: any[] | undefined = useQuery(
        api.bankReconciliation.listBankTransactions,
        firmId && account ? { firmId, bankAccountId: String(account._id), status: statusFilter === 'all' ? undefined : statusFilter, limit: 100, ...auth } : 'skip'
    );
    const suggestions: any[] | undefined = useQuery(
        api.bankReconciliation.suggestMatches,
        firmId && account ? { firmId, bankAccountId: String(account._id), ...auth } : 'skip'
    );
    const reconciliations: any[] | undefined = useQuery(
        api.bankReconciliation.listReconciliations,
        firmId && account ? { firmId, bankAccountId: String(account._id), ...auth } : 'skip'
    );
    const approvals: any[] | undefined = useQuery(
        api.financialApprovals.listApprovals,
        firmId ? { firmId, status: 'approved', limit: 20, ...auth } : 'skip'
    );

    const addAccount = useMutation(api.bankReconciliation.addBankAccount);
    const importStatement = useMutation(api.bankReconciliation.importStatement);
    const autoMatch = useMutation(api.bankReconciliation.autoMatchExact);
    const matchTxn = useMutation(api.bankReconciliation.matchTransaction);
    const adjust = useMutation(api.bankReconciliation.recordBankAdjustment);
    const completeRec = useMutation(api.bankReconciliation.completeReconciliation);
    const reopenRec = useMutation(api.bankReconciliation.reopenReconciliation);
    const requestApproval = useMutation(api.financialApprovals.requestApproval);

    // ── Add-account form state ──
    const [showAdd, setShowAdd] = useState(false);
    const [accName, setAccName] = useState('');
    const [accBank, setAccBank] = useState('');
    const [accLast4, setAccLast4] = useState('');
    const [accClass, setAccClass] = useState('organisation');
    const [accOpening, setAccOpening] = useState<number | null>(null);
    const [formError, setFormError] = useState('');

    // ── Import + match + reconcile state ──
    const [csv, setCsv] = useState('');
    const [importResult, setImportResult] = useState<any>(null);
    const [matchId, setMatchId] = useState('');
    const [matchTable, setMatchTable] = useState('ledger_entries');
    const [reconDate, setReconDate] = useState(new Date().toISOString().slice(0, 10));
    const [statementBalance, setStatementBalance] = useState<number | null>(null);
    const [adjustTxnId, setAdjustTxnId] = useState('');
    const [adjustCode, setAdjustCode] = useState('5120');
    const [adjustMemo, setAdjustMemo] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(false);

    const run = async (fn: () => Promise<any>, ok?: (r: any) => string) => {
        setBusy(true);
        setNotice('');
        try {
            const r = await fn();
            setNotice(ok ? ok(r) : 'Done.');
        } catch (e: any) {
            setNotice(e?.message || 'The operation failed.');
        } finally {
            setBusy(false);
        }
    };

    if (accounts === undefined) {
        return <div className="p-6 text-sm text-slate-500 dark:text-zinc-400">Loading bank accounts…</div>;
    }

    return (
        <div className="space-y-4">
            {/* ── Accounts ── */}
            <Card padding="md" className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700">
                <div className="flex items-center justify-between mb-3">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 flex items-center gap-1.5">
                        <Landmark className="w-3.5 h-3.5" /> Bank accounts
                    </p>
                    <Button type="button" size="sm" variant="secondary" onClick={() => setShowAdd((s) => !s)}>
                        {showAdd ? 'Close' : 'Add account'}
                    </Button>
                </div>
                {(accounts ?? []).length === 0 && (
                    <p className="text-sm text-slate-500 dark:text-zinc-400">
                        No bank accounts registered yet. Register the firm's accounts — an organisation account for the
                        management company's own money, and client/estate accounts for collections held for others.
                        Only the last four digits of the account number are stored.
                    </p>
                )}
                {(accounts ?? []).length > 0 && (
                    <div className="flex flex-wrap gap-2 mb-3">
                        {(accounts ?? []).map((a) => (
                            <Button
                                key={String(a._id)}
                                type="button"
                                size="sm"
                                variant={account && String(account._id) === String(a._id) ? 'primary' : 'outline'}
                                onClick={() => setAccountId(String(a._id))}
                                className="!rounded-full !text-2xs !py-1.5"
                            >
                                {String(a.name)} · {String(a.bankName)}{a.accountLast4 ? ` ····${a.accountLast4}` : ''}
                                <span className="ml-1.5 font-normal opacity-70">({String(a.classification)})</span>
                            </Button>
                        ))}
                    </div>
                )}
                {showAdd && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-slate-100 dark:border-zinc-700 pt-3">
                        <Input label="Account name" value={accName} onChange={(e) => setAccName((e.target as HTMLInputElement).value)} placeholder="GTBank — Estate Collections" />
                        <Input label="Bank name" value={accBank} onChange={(e) => setAccBank((e.target as HTMLInputElement).value)} placeholder="GTBank" />
                        <Input label="Account last 4 (only)" value={accLast4} onChange={(e) => setAccLast4((e.target as HTMLInputElement).value)} placeholder="0123" maxLength={4} />
                        <Select
                            label="Classification"
                            value={accClass}
                            onChange={(e) => setAccClass(String((e.target as HTMLSelectElement).value))}
                            options={[
                                { value: 'organisation', label: 'Organisation (management company)' },
                                { value: 'client', label: 'Client money' },
                                { value: 'estate', label: 'Estate collections' },
                                { value: 'owner', label: 'Owner funds' },
                            ]}
                        />
                        <MoneyInput label="Opening balance (₦)" value={accOpening} onChange={(v) => setAccOpening(v)} />
                        <div className="flex items-end">
                            <Button
                                type="button"
                                variant="primary"
                                loading={busy}
                                onClick={() => run(async () => {
                                    if (!accName.trim() || !accBank.trim()) throw new Error('Account name and bank name are required.');
                                    const id = await addAccount({
                                        firmId, name: accName.trim(), bankName: accBank.trim(),
                                        accountLast4: /^\d{4}$/.test(accLast4) ? accLast4 : undefined,
                                        classification: accClass as any,
                                        openingBalance: accOpening ?? 0,
                                        ...auth,
                                    });
                                    setAccName(''); setAccBank(''); setAccLast4(''); setAccOpening(null); setShowAdd(false);
                                    return id;
                                }, () => 'Bank account registered.')}
                            >
                                Register account
                            </Button>
                        </div>
                        {formError && <p className="text-xs text-rose-500 sm:col-span-2">{formError}</p>}
                    </div>
                )}
            </Card>

            {!account ? null : (
                <>
                    {/* ── Statement import ── */}
                    <Card padding="md" className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700">
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 mb-2 flex items-center gap-1.5">
                            <FileUp className="w-3.5 h-3.5" /> Import a statement (CSV paste) — {String(account.name)}
                        </p>
                        <Textarea
                            rows={4}
                            value={csv}
                            onChange={(e) => setCsv((e.target as HTMLTextAreaElement).value)}
                            placeholder={'Date,Description,Reference,Amount\n2026-12-01,Transfer from T. Adeyemi,TRF-8812,150000.00\n2026-12-02,Bank charges,CHG-33,-1,250.00'}
                            containerClassName="mb-2"
                        />
                        <div className="flex flex-wrap items-center gap-3">
                            <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                loading={busy}
                                onClick={() => run(async () => {
                                    const r = await importStatement({ firmId, bankAccountId: String(account._id), csvText: csv, ...auth });
                                    setImportResult(r);
                                    setCsv('');
                                    return r;
                                }, (r) => `Imported ${r.inserted} new line(s); ${r.duplicates} duplicate(s) marked; ${r.skipped?.length ?? 0} skipped.`)}
                            >
                                Import statement
                            </Button>
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                loading={busy}
                                onClick={() => run(() => autoMatch({ firmId, bankAccountId: String(account._id), ...auth }), (r) => `Auto-matched ${r.matched} exact line(s).`)}
                            >
                                <Puzzle className="w-3.5 h-3.5" /> Auto-match exact
                            </Button>
                        </div>
                        {importResult && importResult.skipped?.length > 0 && (
                            <p className="text-2xs text-amber-600 dark:text-amber-400 mt-2">
                                Skipped lines: {importResult.skipped.slice(0, 5).map((s: any) => `L${s.line} (${s.reason})`).join('; ')}{importResult.skipped.length > 5 ? '…' : ''}
                            </p>
                        )}
                    </Card>

                    {/* ── Matching suggestions ── */}
                    {suggestions && suggestions.length > 0 && (
                        <Card padding="md" className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700">
                            <p className="text-xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 mb-2">Unmatched lines &amp; suggested matches</p>
                            <div className="space-y-2">
                                {suggestions.filter((s: any) => s.exactMatches.length > 0 || s.nearMatches.length > 0).slice(0, 8).map((s: any) => (
                                    <div key={String(s.bankTransactionId)} className="flex flex-wrap items-center justify-between gap-2 border border-slate-100 dark:border-zinc-700 rounded-lg p-2.5">
                                        <div className="min-w-0">
                                            <p className="text-sm font-semibold text-slate-800 dark:text-white truncate">
                                                {s.txnDate} · {formatNaira(s.amountKobo / 100)} · {String(s.description).slice(0, 60)}
                                            </p>
                                            <p className="text-2xs text-slate-500 dark:text-zinc-400">
                                                {s.autoMatchable
                                                    ? `Exact candidate: ${s.exactMatches[0].label} (${s.exactMatches[0].date})`
                                                    : s.exactMatches.length > 0
                                                        ? `${s.exactMatches.length} exact candidates — match manually`
                                                        : `Closest: ${s.nearMatches[0]?.label ?? '—'} (${formatNaira((s.nearMatches[0]?.amountKobo ?? 0) / 100)})`}
                                            </p>
                                        </div>
                                        {s.autoMatchable && (
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="secondary"
                                                loading={busy}
                                                onClick={() => run(() => matchTxn({
                                                    firmId,
                                                    bankTransactionId: String(s.bankTransactionId),
                                                    matchedTable: s.exactMatches[0].table,
                                                    matchedId: s.exactMatches[0].id,
                                                    matchedLabel: s.exactMatches[0].label,
                                                    ...auth,
                                                }), () => 'Line matched.')}
                                            >
                                                Match
                                            </Button>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </Card>
                    )}

                    {/* ── Transactions ── */}
                    <Card padding="md" className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                            <p className="text-xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500">Statement lines</p>
                            <Select
                                value={statusFilter}
                                onChange={(e) => setStatusFilter(String((e.target as HTMLSelectElement).value))}
                                options={[
                                    { value: 'unmatched', label: 'Unmatched' },
                                    { value: 'matched', label: 'Matched' },
                                    { value: 'adjustment', label: 'Adjustments' },
                                    { value: 'all', label: 'All' },
                                ]}
                                containerClassName="w-44"
                            />
                        </div>
                        {matchId.trim() !== '' && (
                            <div className="flex flex-wrap items-end gap-2 mb-3 border-b border-slate-100 dark:border-zinc-700 pb-3">
                                <Select
                                    label="Record type"
                                    value={matchTable}
                                    onChange={(e) => setMatchTable(String((e.target as HTMLSelectElement).value))}
                                    options={[
                                        { value: 'ledger_entries', label: 'Estate ledger entry' },
                                        { value: 'invoices', label: 'Invoice payment' },
                                        { value: 'trust_transactions', label: 'Trust transaction' },
                                        { value: 'wallet_transactions', label: 'Wallet transaction' },
                                    ]}
                                    containerClassName="w-56"
                                />
                                <Input label="Record id" value={matchId} onChange={(e) => setMatchId((e.target as HTMLInputElement).value)} placeholder="convex record id" containerClassName="w-72" />
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="primary"
                                    loading={busy}
                                    onClick={() => run(async () => {
                                        if (!matchId.trim()) throw new Error('Paste the record id to match.');
                                        await matchTxn({ firmId, bankTransactionId: matchId, matchedTable: matchTable, matchedId: matchId.trim(), ...auth });
                                        setMatchId('');
                                    }, () => 'Matched.')}
                                >
                                    Match manually
                                </Button>
                            </div>
                        )}
                        {(transactions ?? []).length === 0 ? (
                            <EmptyState title="No statement lines" description={statusFilter === 'unmatched' ? 'Everything on this statement is matched — import a CSV or add lines to reconcile.' : 'Nothing here for this filter yet.'} icon={<Landmark className="w-7 h-7" />} />
                        ) : (
                            <div className="space-y-1.5">
                                {(transactions ?? []).slice(0, 25).map((t) => (
                                    <div key={String(t._id)} className="flex flex-wrap items-center justify-between gap-2 border border-slate-100 dark:border-zinc-700 rounded-lg px-2.5 py-2">
                                        <div className="min-w-0">
                                            <p className="text-sm text-slate-800 dark:text-white truncate">
                                                <span className="font-bold">{t.txnDate}</span> · {formatNaira(t.amountKobo / 100)} · {String(t.description).slice(0, 60)}
                                                {t.duplicateOfId && <Badge tone="warning" className="ml-2">duplicate</Badge>}
                                            </p>
                                            {t.matchedLabel && <p className="text-2xs text-slate-500 dark:text-zinc-400">→ {String(t.matchedLabel)}{t.matchedBy ? ` (by ${String(t.matchedBy)})` : ''}</p>}
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <Badge tone={t.status === 'matched' ? 'success' : t.status === 'adjustment' ? 'info' : 'warning'}>{String(t.status ?? 'unmatched')}</Badge>
                                            {(t.status ?? 'unmatched') === 'unmatched' && (
                                                <>
                                                    <Button type="button" size="sm" variant="ghost" className="!text-2xs !px-1.5 underline underline-offset-2" onClick={() => { setAdjustTxnId(String(t._id)); setAdjustMemo(''); }}>
                                                        adjust
                                                    </Button>
                                                    <Button type="button" size="sm" variant="ghost" className="!text-2xs !px-1.5 underline underline-offset-2" onClick={() => { setMatchId(String(t._id)); }}>
                                                        match id →
                                                    </Button>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                        {adjustTxnId && (
                            <div className="mt-3 border-t border-slate-100 dark:border-zinc-700 pt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <Select
                                    label="Counter account"
                                    value={adjustCode}
                                    onChange={(e) => setAdjustCode(String((e.target as HTMLSelectElement).value))}
                                    options={[
                                        { value: '5120', label: '5120 Bank charges' },
                                        { value: '5100', label: '5100 Administrative expenses' },
                                        { value: '4020', label: '4020 Other income (interest)' },
                                        { value: '1130', label: '1130 Unallocated receipts (suspense)' },
                                    ]}
                                />
                                <Input label="Memo (required)" value={adjustMemo} onChange={(e) => setAdjustMemo((e.target as HTMLInputElement).value)} placeholder="Monthly account maintenance fee" />
                                <div className="flex items-end">
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="primary"
                                        loading={busy}
                                        onClick={() => run(async () => {
                                            if (!adjustMemo.trim()) throw new Error('A memo is required — adjustments are accounting entries.');
                                            await adjust({ firmId, bankTransactionId: adjustTxnId, counterAccountCode: adjustCode, memo: adjustMemo.trim(), ...auth });
                                            setAdjustTxnId('');
                                            setAdjustMemo('');
                                        }, () => 'Adjustment booked (balanced journal posted).')}
                                    >
                                        Book adjustment
                                    </Button>
                                </div>
                            </div>
                        )}
                    </Card>

                    {/* ── Reconciliation position ── */}
                    <Card padding="md" className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700">
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 mb-2 flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Reconciliation — statement position
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
                            <Input type="date" label="Statement end date" value={reconDate} onChange={(e) => setReconDate((e.target as HTMLInputElement).value)} />
                            <MoneyInput label="Statement balance (₦, as per bank)" value={statementBalance} onChange={(v) => setStatementBalance(v)} allowNegative />
                            <div className="flex items-end">
                                <Button
                                    type="button"
                                    variant="primary"
                                    loading={busy}
                                    onClick={() => run(async () => {
                                        if (statementBalance == null) throw new Error('Enter the closing balance from the bank statement.');
                                        await completeRec({ firmId, bankAccountId: String(account._id), statementEndDate: reconDate, statementBalance, ...auth });
                                    }, () => 'Reconciliation COMPLETED — difference zero. The position is now immutable history.')}
                                >
                                    <LockKeyhole className="w-4 h-4" /> Complete reconciliation
                                </Button>
                            </div>
                        </div>
                        <p className="text-2xs text-slate-500 dark:text-zinc-400">
                            Completion is refused while any difference remains: statement balance − (ledger balance + outstanding deposits − unpresented payments) must be exactly zero.
                            Match lines or book an adjustment for genuine bank charges first.
                        </p>
                    </Card>

                    {/* ── Reconciliation history ── */}
                    {reconciliations && reconciliations.length > 0 && (
                        <Card padding="md" className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700">
                            <p className="text-xs font-bold uppercase tracking-wide text-slate-400 dark:text-zinc-500 mb-2">Reconciliation history</p>
                            <div className="space-y-1.5">
                                {reconciliations.slice(0, 8).map((r: any) => (
                                    <div key={String(r._id)} className="flex flex-wrap items-center justify-between gap-2 border border-slate-100 dark:border-zinc-700 rounded-lg px-2.5 py-2">
                                        <p className="text-sm text-slate-800 dark:text-white">
                                            As at <strong>{String(r.statementEndDate)}</strong> · statement {formatNaira(r.statementBalanceKobo / 100)} · ledger {formatNaira(r.ledgerBalanceKobo / 100)} · diff {formatNaira(r.differenceKobo / 100)}
                                        </p>
                                        <div className="flex items-center gap-2">
                                            <Badge tone={r.status === 'completed' ? 'success' : 'warning'}>{String(r.status ?? 'in_progress')}</Badge>
                                            {r.status === 'completed' && (
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="ghost"
                                                    className="!text-2xs !px-1.5 underline underline-offset-2"
                                                    onClick={() => run(async () => {
                                                        const pending = (approvals ?? []).find((a: any) => a.approvalType === 'bank_reconciliation_reopen');
                                                        if (!pending) {
                                                            await requestApproval({
                                                                firmId,
                                                                approvalType: 'bank_reconciliation_reopen',
                                                                title: `Reopen bank reconciliation as at ${String(r.statementEndDate)}`,
                                                                requestReason: 'Reopen to correct the recorded statement balance — maker-checker required.',
                                                                targetTable: 'bank_reconciliations',
                                                                targetId: String(r._id),
                                                                ...auth,
                                                            });
                                                            throw new Error('Reopen needs maker-checker: a reopen request was raised — another Admin/Founder must approve it (Financials → Approvals), then press reopen again.');
                                                        }
                                                        await reopenRec({ firmId, reconciliationId: String(r._id), reason: 'Approved reopen to correct the statement position.', approvalId: String(pending._id), ...auth });
                                                    }, () => 'Reconciliation reopened — its lines are matchable again.')}
                                                >
                                                    <RotateCcw className="w-3 h-3 inline" /> reopen (needs approval)
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </Card>
                    )}
                </>
            )}

            {notice && (
                <p className={`text-xs rounded-lg px-3 py-2 ${/REFUSED|failed|required|Error|error/i.test(notice) ? 'bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400' : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'}`}>
                    {notice}
                </p>
            )}
        </div>
    );
};

export default BankRecConsole;

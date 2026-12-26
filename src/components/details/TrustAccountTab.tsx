/**
 * TrustAccountTab — Trust Account Ledger for Legal Firms
 *
 * Shows when firmDetails.trustAccountingEnabled === true.
 * Displays:
 *   - Current trust account balance (prominent card)
 *   - Transaction list (deposits, withdrawals, transfers)
 *   - "Record Deposit" and "Record Withdrawal" buttons
 *   - Each transaction shows: type, amount, description, client, date, running balance
 *
 * Design matches the app's card-based layout with emerald accents.
 */

import React, { useState } from 'react';
import { MoneyInput } from '../ui';
import { createPortal } from 'react-dom';
import { Z_CLASS } from '../../overlays/constants';
// PHASE 3 (next-tier standards): this reason-required dialog sits under the
// shared behaviour contract — focus trap, body scroll lock, and Escape via
// the shared stack — and portals to body so no transformed ancestor can
// clip an audit-critical prompt.
import { useOverlayBehavior } from '../../overlays/primitives/useOverlayBehavior';

import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useUI } from '../../contexts/UIContext';
import { useMatterState } from '../../contexts/MatterContext';
import { useOfflineQueue } from '../../hooks/useOfflineQueue';
import { PlusIcon, TrashIcon } from '../../constants';
import { formatNaira } from '../../utils/formatting';
import { useMemo } from 'react';
import { useConfirm } from '../ui/ConfirmDialog';
import { Button } from '../ui';
import NairaSymbol from '../NairaSymbol';

// Inline arrow icons (not all available in constants)
const ArrowDownIcon = ({ className }: { className?: string }) => (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M19 14l-7 7m0 0l-7-7m7 7V3" />
    </svg>
);
const ArrowUpIcon = ({ className }: { className?: string }) => (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M5 10l7-7m0 0l7 7m-7-7v18" />
    </svg>
);
const ArrowRightIcon = ({ className }: { className?: string }) => (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M17 8l4 4m0 0l-4 4m4-4H3" />
    </svg>
);

// ─── Trust Delete Reason Modal (accounting-integrity round) ────────────────
// Trust deletions rewrite every later running balance — international
// bookkeeping norms (and the backend, as of the accounting-integrity round)
// require a recorded WHY plus a before-state snapshot in the financial
// audit log. This modal captures the reason; the bare confirm-tap delete
// is gone.
const TrustDeleteReasonModal: React.FC<{
    tx: any;
    onClose: () => void;
    onConfirm: (reason: string) => Promise<void>;
    mode?: 'delete' | 'reverse';
}> = ({ tx, onClose, onConfirm, mode = 'delete' }) => {
    const [reason, setReason] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const isReverse = mode === 'reverse';

    // PHASE 3: trap + scroll lock + stacked Escape. Escape is busy-aware —
    // while the delete/reverse mutation is in flight nothing dismisses this
    // dialog (the ledger write must not be left ambiguous).
    const panelRef = React.useRef<HTMLDivElement>(null);
    useOverlayBehavior({ isOpen: true, onClose: () => { if (!busy) onClose(); }, panelRef });

    return createPortal(
        <div className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center bg-black/60 p-4`}>
            <div ref={panelRef} className="bg-white dark:bg-zinc-800 rounded-xl shadow-2xl max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-1">{isReverse ? 'Reverse trust transaction?' : 'Delete trust transaction?'}</h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed mb-4">
                    {isReverse
                        ? 'A reversal books a contra entry beside the original (which keeps every field, marked reversed) and nets the two to zero in every balance. The reason below becomes part of the permanent audit record. Nothing is edited or deleted — this is the accounting-correct correction.'
                        : 'Deleting a trust transaction recalculates every later running balance. The full before-state is preserved in the financial audit log, and the reason below becomes part of that permanent record. Prefer Reverse — it corrects the books without deleting history.'}
                </p>
                <div className="bg-slate-50 dark:bg-zinc-700/50 rounded-lg px-3 py-2 text-xs text-slate-600 dark:text-zinc-300 mb-4 flex items-center justify-between">
                    <span className="capitalize">{tx.type} · {tx.clientName || 'General'}</span>
                    <span className="font-bold">{tx.type === 'deposit' ? '+' : '−'}<NairaSymbol className="text-3xs" />{formatNaira(tx.amount)}</span>
                </div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1.5">
                    Reason <span className="text-rose-500">(required — part of the audit trail)</span>
                </label>
                <textarea
                    autoFocus
                    rows={3}
                    value={reason}
                    onChange={(e) => { setReason(e.target.value); if (error) setError(''); }}
                    placeholder="e.g. Deposit recorded against the wrong matter — re-entered correctly"
                    className="w-full border border-slate-300 dark:border-zinc-600 dark:bg-zinc-700 dark:text-white rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500 resize-none"
                />
                {error && <p className="text-xs text-rose-500 mt-1.5">{error}</p>}
                <div className="flex gap-3 mt-5">
                    <button onClick={onClose} disabled={busy} className="flex-1 py-2.5 bg-slate-200 dark:bg-zinc-700 text-slate-700 dark:text-zinc-300 rounded-lg text-sm font-semibold hover:bg-slate-300 dark:hover:bg-zinc-600 disabled:opacity-50">Cancel</button>
                    <button
                        disabled={busy}
                        onClick={async () => {
                            const clean = reason.trim();
                            if (clean.length < 3) { setError('A reason is required — this is the audit trail.'); return; }
                            setBusy(true);
                            // PHASE 3: finally resets the busy latch even if the
                            // caller's promise rejects — a stuck busy state used
                            // to leave the dialog permanently un-dismissable.
                            try {
                                await onConfirm(clean);
                            } finally {
                                setBusy(false);
                            }
                        }}
                        className={`flex-1 py-2.5 text-white rounded-lg text-sm font-bold disabled:opacity-50 ${isReverse ? 'bg-amber-600 hover:bg-amber-700' : 'bg-rose-600 hover:bg-rose-700'}`}
                    >
                        {busy ? (isReverse ? 'Reversing…' : 'Deleting…') : (isReverse ? 'Reverse Transaction' : 'Delete Transaction')}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};

const TrustAccountTab: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const { coreState } = useCoreState();
    const { addToast } = useUI();
    const { confirm, ConfirmDialog } = useConfirm();
    const { matterState } = useMatterState();
    const firmId = coreState.firmDetails?.id || currentUser?.firmId || '';

    const [showDepositForm, setShowDepositForm] = useState(false);
    const [showWithdrawalForm, setShowWithdrawalForm] = useState(false);
    // ACCOUNTING-INTEGRITY ROUND: trust deletions rewrite every later
    // running balance, so the backend now requires a REASON and snapshots
    // the full before-state into the financial audit log. This modal
    // captures that reason (never a bare confirm-tap).
    const [reverseReasonFor, setReverseReasonFor] = useState<any | null>(null);
    const [deleteReasonFor, setDeleteReasonFor] = useState<any | null>(null);

    // ─── Queries ────────────────────────────────────────────────────────
    // R16 strict identity: every guarded Convex call needs the bearer
    // sessionToken. These two queries previously passed ONLY firmId —
    // after the strict cutover the handlers threw "Unauthenticated" on
    // every call, so the balance card stayed "—" and the ledger never
    // loaded (silent useQuery failure — no error toast). Same pattern as
    // VmsAddonPanel / DataProvider createItem.
    const trustBalance = useQuery(
        api.trustAccount.getTrustBalance,
        firmId ? { firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) } : 'skip'
    );
    const transactions = useQuery(
        api.trustAccount.getTrustTransactions,
        firmId ? { firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) } : 'skip'
    );

    // ─── PER-TRANSACTION CLIENT TRUST BALANCE (Phase 3) ────────────────────
    // Each transaction row already showed the FIRM-wide running balance —
    // but trust accounting (RPC anti-commingling) is reconciled per client/
    // matter sub-ledger. A lawyer looking at "Client Bal: ₦X" under each row
    // can immediately verify that client's money was never overdrawn.
    // Computed client-side: accumulate chronologically per scope
    // (matterId preferred, else clientName), attach to each tx.
    const transactionsWithClientBalances = useMemo(() => {
        if (!transactions) return transactions;
        const list = transactions as any[];
        // Scope key: matterId is the precise sub-ledger; fall back to clientName
        const scopeKey = (tx: any) =>
            (tx.matterId ? `m:${tx.matterId}` : tx.clientName ? `c:${tx.clientName.toLowerCase()}` : null);
        const running = new Map<string, number>();
        // Lookup for reversals: a reversal inverts the ORIGINAL's effect.
        const byId = new Map(list.map((tx: any) => [String(tx._id), tx]));
        // Chronological pass (query returns desc — iterate reversed)
        for (let i = list.length - 1; i >= 0; i--) {
            const tx = list[i];
            const key = scopeKey(tx);
            if (!key) continue;
            const prev = running.get(key) ?? 0;
            let delta: number;
            if (tx.type === 'reversal') {
                // V2: contra entry — the inverse of the transaction it undoes.
                const original = tx.reversalOf ? byId.get(String(tx.reversalOf)) : null;
                const amt = Number(original?.amount ?? (tx.amount || 0));
                delta = original?.type === 'deposit' ? -amt : amt;
            } else {
                delta = tx.type === 'deposit' ? Number(tx.amount || 0) : -Number(tx.amount || 0);
            }
            const next = prev + delta;
            running.set(key, next);
            tx.clientBalanceAfter = next;
        }
        return list;
    }, [transactions]);

    // ─── Mutations ──────────────────────────────────────────────────────
    const recordTransaction = useMutation(api.trustAccount.recordTrustTransaction);
    const deleteTransaction = useMutation(api.trustAccount.deleteTrustTransaction);
    // V2 (V-FIN-8/13): the explicit, audited reversal — a contra entry, never
    // an edit of history.
    const reverseTransaction = useMutation(api.trustAccount.reverseTrustTransaction);
    const { queueMutation, isOnline } = useOfflineQueue();

    // V2 (V-FIN-8/13): one idempotency key per user action, shared by the
    // online call and the offline-queue copy — a replay of either (double
    // tap, reconnect retry, offline replay) returns the ORIGINAL trust
    // transaction instead of booking a second row.
    const makeTrustKey = () =>
        (typeof crypto !== 'undefined' && crypto.randomUUID)
            ? `trust:${crypto.randomUUID()}`
            : `trust:${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    const matters = matterState.matters || [];

    return (
        <>
        <div className="space-y-5">
            {/* Balance Hero Card */}
            <div className="bg-gradient-to-br from-emerald-600 to-teal-700 rounded-2xl p-6 text-white shadow-lg">
                <div className="flex items-center justify-between">
                    <div>
                        <p className="text-emerald-100 text-xs font-bold uppercase tracking-wider mb-1">Trust Account Balance</p>
                        <div className="flex items-center gap-1">
                            <NairaSymbol className="text-3xl font-black" />
                            <span className="text-3xl font-black">{trustBalance !== undefined ? formatNaira(trustBalance) : '—'}</span>
                        </div>
                    </div>
                    <div className="w-14 h-14 bg-white/20 rounded-2xl flex items-center justify-center backdrop-blur-sm">
                        <svg className="w-7 h-7 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
                        </svg>
                    </div>
                </div>
            </div>

            {/* Action Buttons */}
            <div className="flex gap-2">
                <button
                    onClick={() => { setShowDepositForm(true); setShowWithdrawalForm(false); }}
                    className="flex-1 px-4 py-2.5 bg-emerald-600 text-white rounded-lg font-bold text-sm hover:bg-emerald-700 transition-colors flex items-center justify-center gap-2"
                >
                    <ArrowDownIcon className="w-4 h-4" /> Record Deposit
                </button>
                <button
                    onClick={() => { setShowWithdrawalForm(true); setShowDepositForm(false); }}
                    className="flex-1 px-4 py-2.5 bg-rose-100 dark:bg-rose-900/30 text-rose-600 dark:text-rose-400 rounded-lg font-bold text-sm hover:bg-rose-200 dark:hover:bg-rose-900/50 transition-colors flex items-center justify-center gap-2"
                >
                    <ArrowUpIcon className="w-4 h-4" /> Record Withdrawal
                </button>
            </div>

            {/* Deposit Form */}
            {showDepositForm && (
                <TrustTransactionForm
                    type="deposit"
                    matters={matters}
                    onSubmit={async (data) => {
                        try {
                            // OFFLINE PATH — trust deposits are fiduciary records.
                            // A dropped trust deposit entry is a compliance
                            // issue (NDPA 2023 / fiduciary accounting), not
                            // just a UX inconvenience. Queue when offline.
                            const idempotencyKey = makeTrustKey();
                            if (!isOnline) {
                                queueMutation({
                                    mutationName: 'recordTrustTransaction',
                                    args: {
                                        firmId,
                                        matterId: data.matterId,
                                        clientName: data.clientName,
                                        type: 'deposit',
                                        amount: data.amount,
                                        description: data.description,
                                        reference: data.reference,
                                        recordedBy: currentUser?.id,
                                        recordedByName: currentUser?.name,
                                        idempotencyKey,
                                    },
                                    label: `Trust deposit — ${formatNaira(data.amount)}${data.clientName ? ` from ${data.clientName}` : ''}`,
                                });
                                addToast('Trust deposit saved offline. Will sync when you reconnect.', { type: 'info', duration: 6000 });
                                setShowDepositForm(false);
                                return;
                            }
                            await recordTransaction({
                                firmId,
                                userEmail: currentUser?.email,
                                sessionToken: (bearerToken ?? undefined),
                                matterId: data.matterId,
                                clientName: data.clientName,
                                type: 'deposit',
                                amount: data.amount,
                                description: data.description,
                                reference: data.reference,
                                recordedBy: currentUser?.id,
                                recordedByName: currentUser?.name,
                                idempotencyKey,
                            });
                            addToast('Trust deposit recorded.', { type: 'success' });
                            setShowDepositForm(false);
                        } catch (err: any) {
                            addToast(err.message || 'Failed to record deposit.', { type: 'error' });
                        }
                    }}
                    onCancel={() => setShowDepositForm(false)}
                />
            )}

            {/* Withdrawal Form */}
            {showWithdrawalForm && (
                <TrustTransactionForm
                    type="withdrawal"
                    matters={matters}
                    onSubmit={async (data) => {
                        try {
                            // OFFLINE PATH — same fiduciary-compliance concern
                            // as deposits. A withdrawal that isn't recorded
                            // looks like missing funds to an auditor later.
                            const idempotencyKey = makeTrustKey();
                            if (!isOnline) {
                                queueMutation({
                                    mutationName: 'recordTrustTransaction',
                                    args: {
                                        firmId,
                                        matterId: data.matterId,
                                        clientName: data.clientName,
                                        type: data.transferToOperating ? 'transfer' : 'withdrawal',
                                        amount: data.amount,
                                        description: data.description,
                                        reference: data.reference,
                                        recordedBy: currentUser?.id,
                                        recordedByName: currentUser?.name,
                                        idempotencyKey,
                                    },
                                    label: `Trust ${data.transferToOperating ? 'transfer' : 'withdrawal'} — ${formatNaira(data.amount)}${data.clientName ? ` for ${data.clientName}` : ''}`,
                                });
                                addToast('Trust withdrawal saved offline. Will sync when you reconnect.', { type: 'info', duration: 6000 });
                                setShowWithdrawalForm(false);
                                return;
                            }
                            await recordTransaction({
                                firmId,
                                userEmail: currentUser?.email,
                                sessionToken: (bearerToken ?? undefined),
                                matterId: data.matterId,
                                clientName: data.clientName,
                                type: data.transferToOperating ? 'transfer' : 'withdrawal',
                                amount: data.amount,
                                description: data.description,
                                reference: data.reference,
                                recordedBy: currentUser?.id,
                                recordedByName: currentUser?.name,
                                idempotencyKey,
                            });
                            addToast('Trust withdrawal recorded.', { type: 'success' });
                            setShowWithdrawalForm(false);
                        } catch (err: any) {
                            addToast(err.message || 'Failed to record withdrawal.', { type: 'error' });
                        }
                    }}
                    onCancel={() => setShowWithdrawalForm(false)}
                />
            )}

            {/* Transaction List */}
            <div className="bg-white dark:bg-zinc-800 rounded-2xl shadow-soft border border-slate-200 dark:border-zinc-700 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 dark:border-zinc-700">
                    <h3 className="font-bold text-slate-900 dark:text-white text-sm">Transaction History</h3>
                </div>
                {transactionsWithClientBalances && transactionsWithClientBalances.length > 0 ? (
                    <div className="divide-y divide-slate-100 dark:divide-zinc-700">
                        {transactionsWithClientBalances.map((tx: any) => (
                            <div key={tx._id} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-zinc-700/30 transition-colors group">
                                <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
                                    tx.type === 'deposit' ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400'
                                    : tx.type === 'transfer' ? 'bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400'
                                    : 'bg-rose-100 dark:bg-rose-900/30 text-rose-600 dark:text-rose-400'
                                }`}>
                                    {tx.type === 'deposit' ? <ArrowDownIcon className="w-4 h-4" />
                                    : tx.type === 'transfer' ? <ArrowRightIcon className="w-4 h-4" />
                                    : tx.type === 'reversal' ? <ArrowUpIcon className="w-4 h-4 rotate-45" />
                                    : <ArrowUpIcon className="w-4 h-4" />}
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2">
                                        <span className={`text-sm font-semibold capitalize ${tx.reversedAt ? 'text-slate-400 dark:text-zinc-500 line-through' : 'text-slate-900 dark:text-white'}`}>{tx.type}</span>
                                        {tx.reversedAt && <span className="px-1.5 py-0.5 rounded text-2xs font-bold bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">reversed</span>}
                                        {tx.clientName && <span className="text-xs text-slate-400 truncate">· {tx.clientName}</span>}
                                    </div>
                                    <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">{tx.description}</p>
                                    <p className="text-2xs text-slate-400">{new Date(tx.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
                                </div>
                                <div className="text-right flex-shrink-0">
                                    <div className={`text-sm font-bold ${tx.type === 'deposit' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                        {tx.type === 'deposit' ? '+' : '−'}<NairaSymbol className="text-xs" />{formatNaira(tx.amount)}
                                    </div>
                                    <div className="text-2xs text-slate-400">Bal: <NairaSymbol className="text-3xs" />{formatNaira(tx.balanceAfter)}</div>
                                    {/* Phase 3 — per-client sub-ledger balance after this tx.
                                        Scope key: matterId else clientName (mirrors the backend's
                                        anti-commingling guards in recordTrustTransaction). */}
                                    {tx.clientBalanceAfter !== undefined && (
                                        <div className="text-2xs font-semibold text-slate-500 dark:text-zinc-400">
                                            {tx.matterId ? 'Matter' : 'Client'} Bal: <NairaSymbol className="text-3xs" />{formatNaira(tx.clientBalanceAfter)}
                                        </div>
                                    )}
                                </div>
                                <div className="flex items-center gap-1 flex-shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-all">
                                    {/* V2 (V-FIN-8): the accounting-correct correction — an
                                        explicit, audited contra entry. Never an edit of history. */}
                                    {!tx.reversedAt && tx.type !== 'reversal' && (
                                        <Button
                                            variant="bare"
                                            onClick={() => setReverseReasonFor(tx)}
                                            title="Reverse this transaction (audited contra entry)"
                                            className="p-1.5 text-slate-300 hover:text-amber-500 rounded-lg transition-colors"
                                        >
                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M3 7v6h6M21 17a9 9 0 00-15-6.7L3 13" />
                                            </svg>
                                        </Button>
                                    )}
                                    <Button
                                        variant="bare"
                                        onClick={() => setDeleteReasonFor(tx)}
                                        className="p-1.5 text-slate-300 hover:text-rose-500 rounded-lg transition-colors"
                                    >
                                        <TrashIcon className="w-3.5 h-3.5" />
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                ) : (
                    <div className="px-4 py-12 text-center">
                        <p className="text-sm text-slate-400">No trust transactions yet. Record your first deposit above.</p>
                    </div>
                )}
            </div>

            {/* Info Card */}
            <div className="bg-blue-50 dark:bg-blue-900/10 rounded-lg p-4 border border-blue-100 dark:border-blue-800/30">
                <p className="text-xs text-blue-700 dark:text-blue-400 leading-relaxed">
                    <strong>What is Trust Accounting?</strong> Trust accounts hold client funds separately from your firm's operating money. Use this ledger to track deposits (client money received), withdrawals (money paid out for the client's matter), and transfers (moving earned fees to your operating account). Always ensure the trust balance never goes negative.
                </p>
            </div>
        </div>
        {ConfirmDialog}

        {/* ACCOUNTING-INTEGRITY ROUND: reason capture for trust deletions.
            The backend refuses to delete without it (min 3 chars) and
            snapshots the before-state into the financial audit log. */}
        {deleteReasonFor && (
            <TrustDeleteReasonModal
                tx={deleteReasonFor}
                onClose={() => setDeleteReasonFor(null)}
                onConfirm={async (reason) => {
                    try {
                        await deleteTransaction({ transactionId: deleteReasonFor._id, reason, firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) });
                        addToast('Transaction deleted — recorded in the financial audit log.', { type: 'success' });
                        setDeleteReasonFor(null);
                    } catch (err: any) {
                        addToast(err.message || 'Failed to delete.', { type: 'error', duration: 7000 });
                    }
                }}
            />
        )}

        {/* V2 (V-FIN-8): the explicit reversal flow. A contra entry is booked
            beside the original (which keeps every field), a reason is
            required, and both land in the financial audit log. Nothing is
            edited or deleted. */}
        {reverseReasonFor && (
            <TrustDeleteReasonModal
                tx={reverseReasonFor}
                mode="reverse"
                onClose={() => setReverseReasonFor(null)}
                onConfirm={async (reason) => {
                    try {
                        await reverseTransaction({
                            transactionId: reverseReasonFor._id,
                            reason,
                            userEmail: currentUser?.email,
                            sessionToken: (bearerToken ?? undefined),
                        });
                        addToast('Transaction reversed — the contra entry and reason are recorded in the audit log.', { type: 'success', duration: 6000 });
                        setReverseReasonFor(null);
                    } catch (err: any) {
                        addToast(err.message || 'Failed to reverse.', { type: 'error', duration: 7000 });
                    }
                }}
            />
        )}
        </>
    );
};

// ─── Transaction Form ────────────────────────────────────────────────────

const TrustTransactionForm: React.FC<{
    type: 'deposit' | 'withdrawal';
    matters: any[];
    onSubmit: (data: { matterId?: string; clientName?: string; amount: number; description: string; reference?: string; transferToOperating?: boolean }) => void;
    onCancel: () => void;
}> = ({ type, matters, onSubmit, onCancel }) => {
    const [amount, setAmount] = useState('');
    const [description, setDescription] = useState('');
    const [matterId, setMatterId] = useState('');
    const [reference, setReference] = useState('');
    const [transferToOperating, setTransferToOperating] = useState(false);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const amt = parseFloat(amount.replace(/,/g, ''));
        if (!amt || amt <= 0) return;
        const selectedMatter = matters.find(m => m.id === matterId);
        onSubmit({
            matterId: matterId || undefined,
            clientName: selectedMatter?.clientName,
            amount: amt,
            description: description.trim(),
            reference: reference.trim() || undefined,
            transferToOperating,
        });
    };

    return (
        <form onSubmit={handleSubmit} className="bg-white dark:bg-zinc-800 rounded-2xl p-4 space-y-3 border border-slate-200 dark:border-zinc-700 shadow-soft">
            <h4 className="font-bold text-slate-900 dark:text-white text-sm">
                {type === 'deposit' ? 'Record Trust Deposit' : 'Record Trust Withdrawal'}
            </h4>

            <div>
                <label className="block text-2xs font-bold text-slate-500 uppercase mb-1">Amount (₦)</label>
                <MoneyInput
                    value={amount}
                    onChange={(v, text) => setAmount(text)}
                    currency=""
                    styleVariant="bare"
                    inputClassName="w-full px-3 py-2.5 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg text-base text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500/30"
                    placeholder="0.00"
                />
            </div>

            <div>
                <label className="block text-2xs font-bold text-slate-500 uppercase mb-1">Linked Matter (optional)</label>
                <select
                    value={matterId}
                    onChange={(e) => setMatterId(e.target.value)}
                    className="w-full px-3 py-2.5 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500/30"
                >
                    <option value="">No specific matter</option>
                    {matters.map(m => (
                        <option key={m.id} value={m.id}>{m.title} {m.clientName ? `· ${m.clientName}` : ''}</option>
                    ))}
                </select>
            </div>

            <div>
                <label className="block text-2xs font-bold text-slate-500 uppercase mb-1">Description</label>
                <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={type === 'deposit' ? 'e.g. Retainer deposit from client' : 'e.g. Filing fees paid on behalf of client'}
                    className="w-full px-3 py-2.5 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500/30"
                />
            </div>

            <div>
                <label className="block text-2xs font-bold text-slate-500 uppercase mb-1">Reference (optional)</label>
                <input
                    type="text"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="e.g. Bank transfer ref / cheque number"
                    className="w-full px-3 py-2.5 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500/30"
                />
            </div>

            {type === 'withdrawal' && (
                <label className="flex items-center gap-2 cursor-pointer">
                    <input
                        type="checkbox"
                        checked={transferToOperating}
                        onChange={(e) => setTransferToOperating(e.target.checked)}
                        className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500/30"
                    />
                    <span className="text-xs text-slate-600 dark:text-zinc-400">Transfer to operating account (earned fees)</span>
                </label>
            )}

            <div className="flex gap-2 pt-2">
                <button type="button" onClick={onCancel} className="flex-1 px-4 py-2.5 bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 rounded-lg font-bold text-sm hover:bg-slate-200 dark:hover:bg-zinc-600 transition-colors">
                    Cancel
                </button>
                <button type="submit" className="flex-1 px-4 py-2.5 bg-emerald-600 text-white rounded-lg font-bold text-sm hover:bg-emerald-700 transition-colors">
                    Record {type === 'deposit' ? 'Deposit' : 'Withdrawal'}
                </button>
            </div>
        </form>
    );
};

export default TrustAccountTab;

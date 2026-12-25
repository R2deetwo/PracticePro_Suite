import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { Badge, Button, EmptyState, Input, Select } from '../ui';
import { formatNaira } from '../../utils/formatting';
import { GuidedWalkthrough, type GuidedStep } from './GuidedWalkthrough';
import { ShieldCheck, Link2 } from 'lucide-react';

/**
 * GuidedReconciliation — the "walk me through it" face of the
 * reconciliation console (owner direction 2026-12-17).
 *
 * The SAME server data and mutations as ReconciliationConsole, presented
 * as a walkthrough: one step at a time, plain language, nothing happens
 * without an explicit confirm, and every state comes from the live
 * queries (the rail advances itself as the work is actually done — no
 * local "progress" flag that can lie).
 *
 * Step truth table (derived, never stored):
 *   1 Check the books   → done when the latest integrity report is ok;
 *                         attention when it found discrepancies; current
 *                         when no report exists yet.
 *   2 Match payments    → attention while unmatched settled proofs exist
 *                         (with the inline match form); done at zero.
 *   3 Waiting credit    → always "done": overpayment credit is consumed
 *                         automatically; the step explains that honestly.
 *   4 Match ledger      → done; explains what was recorded and that
 *                         matches are reversible while active.
 */
export interface GuidedReconciliationProps {
  firmId: string;
  /** Called when the user leaves the walkthrough for the quick tools. */
  onExit: () => void;
}

const day = (ms: any) => {
  const t = Number(ms);
  if (!isFinite(t) || !t) return '—';
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

export const GuidedReconciliation: React.FC<GuidedReconciliationProps> = ({ firmId, onExit }) => {
  const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };
  const sessionArgs = firmId
    ? { firmId, userEmail: currentUser?.email, sessionToken: bearerToken ?? undefined }
    : 'skip';

  // ── The same reads the express console uses (live, reactive). ──────────
  const queue: any = useQuery(api.reconciliationWorkflow.getUnallocatedPayments, sessionArgs);
  const reports: any[] = useQuery(api.reconciliationWorkflow.getReconciliationReportHistory, sessionArgs) ?? [];
  const charges: any[] = useQuery(api.sentry.getServiceChargesByFirm, sessionArgs) ?? [];
  const matches: any[] = useQuery(api.reconciliationWorkflow.getReconciliationMatches, sessionArgs) ?? [];

  // ── The same mutations the express console uses. ───────────────────────
  const matchProof = useMutation(api.reconciliationWorkflow.matchProofToCharge);

  // Inline match form state (one payment at a time).
  const [matchChargeId, setMatchChargeId] = useState('');
  const [matchReason, setMatchReason] = useState('');
  const [matchError, setMatchError] = useState<string | null>(null);
  const [matchBusy, setMatchBusy] = useState(false);

  const unmatched: any[] = queue?.unmatchedProofs ?? [];
  const credits: any[] = queue?.creditsWaiting ?? [];
  const latestReport: any = reports?.[0] ?? null;
  const activeMatches = matches.filter((m: any) => String(m.status) === 'active');

  const openCharges = useMemo(
    () => (charges || []).filter((c: any) => String(c.serviceChargeStatus ?? '') !== 'PAID_FULLY'),
    [charges],
  );

  const focusPayment = unmatched[0] ?? null;

  const submitMatch = async () => {
    if (!focusPayment) return;
    setMatchBusy(true);
    setMatchError(null);
    try {
      await matchProof({
        firmId,
        proofId: String(focusPayment.id),
        chargeId: matchChargeId,
        reason: matchReason,
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
      });
      setMatchChargeId('');
      setMatchReason('');
      // The reactive query updates and the rail advances by itself.
    } catch (e: any) {
      setMatchError(String(e?.message ?? 'The match was refused by the server.'));
    } finally {
      setMatchBusy(false);
    }
  };

  const loading = queue === undefined;

  if (loading) {
    return (
      <div className="rounded-2xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 p-6 text-sm text-slate-500 dark:text-zinc-400">
        Preparing your walkthrough…
      </div>
    );
  }

  const steps: GuidedStep[] = [
    {
      id: 'check-books',
      title: 'Check the books',
      plain: 'The integrity checker compares what tenants paid against what the ledger recorded — think of it as counting the till at the end of the day.',
      detail: 'You do not need to remember to run it: it runs daily on its own. This step just reads the latest verdict.',
      status: !latestReport ? 'current' : latestReport.ok ? 'done' : 'attention',
      body: latestReport ? (
        <div className="rounded-lg bg-slate-50 dark:bg-zinc-900/50 p-3 space-y-2">
          <p className="text-sm font-semibold text-slate-800 dark:text-white flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4" /> Last check {day(latestReport.ranAt)}
          </p>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            {latestReport.ok
              ? 'All books consistent — every settled payment is accounted for.'
              : 'Discrepancies found — the steps below will clear them one by one.'}
            {' '}Unmatched payments {latestReport.unmatchedSettledProofs ?? 0} · credits waiting {latestReport.creditsWaiting ?? 0}.
          </p>
        </div>
      ) : (
        <div className="rounded-lg bg-slate-50 dark:bg-zinc-900/50 p-3">
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            No check has run yet for this firm. The first daily run will fill this in — you can proceed to the next
            step in the meantime, or a Founder can run it immediately from the quick tools.
          </p>
        </div>
      ),
    },
    {
      id: 'match-payments',
      title: 'Match settled payments to their charges',
      plain: 'A payment came in but has not been tied to the charge it was paying. Matching links the two — it moves no money; it just says "this payment was for that bill".',
      detail: 'Matching is audited and reversible, so a wrong match can always be undone from the match ledger.',
      status: unmatched.length === 0 ? 'done' : 'attention',
      body: unmatched.length === 0 ? (
        <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/30 p-3">
          <p className="text-xs text-emerald-800 dark:text-emerald-300">
            Nothing unmatched — every settled payment is tied to its obligation. Nothing for you to do here.
          </p>
        </div>
      ) : focusPayment ? (
        <div className="rounded-lg bg-slate-50 dark:bg-zinc-900/50 p-3 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-sm font-semibold text-slate-800 dark:text-white truncate">
              {focusPayment.tenantName || focusPayment.tenantEmail || 'Tenant'} · {formatNaira(Number(focusPayment.amount))}
            </p>
            <Badge tone={unmatched.length > 1 ? 'warning' : 'neutral'}>
              {unmatched.length > 1 ? `${unmatched.length - 1} more after this one` : 'just this one'}
            </Badge>
          </div>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            {focusPayment.period ?? 'No period shown'}{focusPayment.method ? ` · ${String(focusPayment.method)}` : ''} · settled {day(focusPayment.settledAt)}
          </p>
          <Select
            label="Which charge was this payment for?"
            placeholder="Choose the charge this payment was for…"
            value={matchChargeId}
            onChange={(e: any) => setMatchChargeId(String(e.target.value))}
            options={openCharges.map((c: any) => ({
              value: String(c._id),
              label: `${String(c.category ?? 'Charge')} · ${formatNaira(Number(c.amount))} · ${c.outstandingBalance != null ? `${formatNaira(Number(c.outstandingBalance))} left` : 'unsettled'}`,
            }))}
          />
          <Input
            label="Why are you matching it? (kept as the audit trail)"
            value={matchReason}
            onChange={(e: any) => setMatchReason(String(e.target.value))}
            placeholder="e.g. Bank alert for October service charge"
          />
          {matchError && <p className="text-xs text-red-600 dark:text-red-400">{matchError}</p>}
          <div className="flex items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              loading={matchBusy}
              disabled={!matchChargeId || matchReason.trim().length < 3}
              onClick={submitMatch}
            >
              <Link2 className="w-3.5 h-3.5" /> Confirm this match
            </Button>
            <span className="text-xs text-slate-400 dark:text-zinc-500">
              Moves no money — the payment is already booked.
            </span>
          </div>
        </div>
      ) : null,
    },
    {
      id: 'waiting-credit',
      title: 'Overpayment credit',
      plain: 'When a tenant pays more than they owed, the extra is held as credit — the next billing cycle and the wallet auto-deduct consume it automatically.',
      detail: 'No manual action is needed; this step is informational so the number is never a surprise.',
      status: 'done',
      body: (
        <div className="rounded-lg bg-slate-50 dark:bg-zinc-900/50 p-3 space-y-2">
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            {credits.length === 0
              ? 'No credit is waiting right now.'
              : `${credits.length} charge${credits.length === 1 ? '' : 's'} hold${credits.length === 1 ? 's' : ''} waiting credit, totalling ${formatNaira(credits.reduce((a: number, c: any) => a + Number(c.credit ?? 0), 0))}. It will be applied automatically.`}
          </p>
          {credits.slice(0, 3).map((c: any) => (
            <div key={String(c.id)} className="flex items-center justify-between gap-3 text-xs">
              <span className="text-slate-600 dark:text-zinc-300 truncate">
                {String(c.category ?? 'Charge')}{c.unitId ? ` · ${String(c.unitId)}` : ''}
              </span>
              <span className="font-semibold text-amber-600 dark:text-amber-400">{formatNaira(Number(c.credit))}</span>
            </div>
          ))}
          {credits.length > 3 && (
            <p className="text-2xs text-slate-400 dark:text-zinc-500">+{credits.length - 3} more in the quick tools</p>
          )}
        </div>
      ),
    },
    {
      id: 'match-ledger',
      title: 'Your match ledger',
      plain: 'Every match you make is recorded here with who made it and why — and stays reversible while it is active.',
      status: 'done',
      body: (
        <div className="rounded-lg bg-slate-50 dark:bg-zinc-900/50 p-3">
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            {matches.length === 0
              ? 'No matches recorded yet — your first match will appear here with its full audit trail.'
              : `${matches.length} match${matches.length === 1 ? '' : 'es'} recorded, ${activeMatches.length} active. Reversing an active match restores the charge exactly as it was and re-opens the payment in the queue.`}
          </p>
        </div>
      ),
    },
  ];

  return (
    <GuidedWalkthrough
      title="Reconciliation, step by step"
      intro="We will check the books, tie any unmatched payment to the charge it was paying, and confirm nothing is left hanging. Nothing moves money without an explicit confirm."
      steps={steps}
      onExit={onExit}
    />
  );
};

export default GuidedReconciliation;

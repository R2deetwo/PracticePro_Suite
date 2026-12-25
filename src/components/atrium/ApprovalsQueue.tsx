/**
 * ApprovalsQueue — ATRIUM §1.1/§4: the maker-checker queue for financial
 * approvals (credit notes, waivers/write-offs, period reopens, journal
 * reversals, bank-rec reopens, refunds, owner remittances).
 *
 * Reuses the master assignment's approval infrastructure —
 * financialApprovals.listApprovals / decideApproval — it creates no second
 * approval store. Decisions are Admin/Founder only (the server enforces
 * requester ≠ approver and the role check; the UI mirrors it so an
 * unauthorised user never sees a button that would only fail).
 *
 * Mounted at the top of Financials → Reports, and auto-expanded when the
 * Attention Centre deep-links here (record.context.approvalsPanel).
 */
import React, { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { Badge, Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui';
import { ChevronDownIcon, ShieldCheckIcon } from '../../constants';

export interface ApprovalsQueueProps {
    firmId: string;
    /** Open the queue on mount (deep link from the Attention Centre). */
    autoExpand?: boolean;
}

const TONE: Record<string, 'warning' | 'success' | 'danger' | 'info' | 'neutral'> = {
    pending: 'warning',
    approved: 'success',
    rejected: 'danger',
    executed: 'info',
};

export const ApprovalsQueue: React.FC<ApprovalsQueueProps> = ({ firmId, autoExpand = false }) => {
    const { currentUser, bearerToken } = useAuth() as { currentUser: any; bearerToken: string | null };
    const { addToast } = useUI();
    const [open, setOpen] = useState<boolean>(autoExpand);
    const [busyId, setBusyId] = useState<string | null>(null);

    const approvals: any[] | undefined = useQuery(
        api.financialApprovals.listApprovals,
        firmId
            ? { firmId, userEmail: currentUser?.email ?? undefined, sessionToken: bearerToken ?? undefined, limit: 50 }
            : 'skip'
    );

    const decide = useMutation(api.financialApprovals.decideApproval);

    const role = String(currentUser?.role || '');
    const canDecide = role === 'Admin' || role === 'Founder';

    const pending = (approvals || []).filter((a) => String(a.status || 'pending') === 'pending');
    const history = (approvals || []).filter((a) => String(a.status || 'pending') !== 'pending');

    const decideOn = async (approvalId: string, decision: 'approved' | 'rejected', row: any) => {
        setBusyId(String(approvalId));
        try {
            await decide({
                firmId,
                approvalId: approvalId as any,
                decision,
                userEmail: currentUser?.email ?? undefined,
                sessionToken: bearerToken ?? undefined,
            } as any);
            addToast(`Approval ${decision}.`, { type: 'success' });
        } catch (e: any) {
            addToast(e?.message || 'The decision failed.', { type: 'error' });
        } finally {
            setBusyId(null);
        }
    };

    const renderRow = (a: any, isPending: boolean) => (
        <TableRow key={String(a._id)}>
            <TableCell className="py-2 pr-3">
                <p className="text-xs font-bold text-slate-800 dark:text-white">{String(a.title || a.approvalType || 'Request')}</p>
                <p className="text-2xs text-slate-500 dark:text-zinc-400">
                    {String(a.approvalType || '').replace(/_/g, ' ')}
                    {a.requestedByEmail ? ` · requested by ${a.requestedByEmail}` : ''}
                </p>
                {a.requestReason && (
                    <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 max-w-md truncate" title={a.requestReason}>
                        Reason: {a.requestReason}
                    </p>
                )}
            </TableCell>
            <TableCell className="py-2 pr-3 text-right text-xs font-bold text-slate-800 dark:text-white">
                {a.amountKobo ? `₦${(Number(a.amountKobo) / 100).toLocaleString()}` : '—'}
            </TableCell>
            <TableCell className="py-2 pr-3"><Badge tone={TONE[String(a.status || 'pending')] || 'neutral'}>{String(a.status || 'pending')}</Badge></TableCell>
            <TableCell className="py-2 text-right">
                {isPending && canDecide ? (
                    <div className="flex justify-end gap-2">
                        <Button size="sm" variant="primary" loading={busyId === String(a._id)} onClick={() => decideOn(a._id, 'approved', a)}>
                            Approve
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busyId === String(a._id)} onClick={() => decideOn(a._id, 'rejected', a)}>
                            Reject
                        </Button>
                    </div>
                ) : isPending ? (
                    <span className="text-2xs text-slate-400">Admin/Founder decision</span>
                ) : (
                    <span className="text-2xs text-slate-400">{a.approverEmail || ''}</span>
                )}
            </TableCell>
        </TableRow>
    );

    return (
        <div className="rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 overflow-hidden" data-approvals-queue>
            <Button
                type="button"
                variant="ghost"
                onClick={() => setOpen(!open)}
                className="!w-full !flex !items-center !gap-2 !px-4 !py-3 !rounded-none hover:!bg-slate-50 dark:hover:!bg-zinc-800/70 !text-left !justify-start"
                aria-expanded={open}
            >
                <ShieldCheckIcon className="w-4 h-4 text-slate-500" />
                <span className="text-xs font-black uppercase tracking-widest text-slate-700 dark:text-zinc-200">Financial approvals</span>
                {pending.length > 0 && <Badge tone="warning" size="xs">{pending.length} pending</Badge>}
                <span className={`ml-auto text-slate-400 transition-transform ${open ? "rotate-180" : ""}`}><ChevronDownIcon className="w-4 h-4" /></span>
            </Button>
            {open && (
                <div className="px-4 pb-4">
                    {approvals === undefined ? (
                        <p className="text-sm text-slate-500 dark:text-zinc-400 py-2">Loading the approval queue…</p>
                    ) : approvals.length === 0 ? (
                        <p className="text-sm text-slate-500 dark:text-zinc-400 py-2">
                            No approval requests. Credit notes, waivers and period reopens raise a request here when the firm requires maker-checker.
                        </p>
                    ) : (
                        <div className="space-y-4">
                            <div>
                                <p className="text-2xs font-black uppercase tracking-widest text-slate-400 mb-1">Pending decisions</p>
                                {pending.length === 0 ? (
                                    <p className="text-2xs text-slate-500 dark:text-zinc-400">Nothing waiting on a decision.</p>
                                ) : (
                                    <Table className="min-w-full text-sm">
                                        <TableHeader>
                                            <TableRow className="text-left text-2xs uppercase tracking-wide text-slate-400 dark:text-zinc-500">
                                                <TableHead className="py-1.5 pr-3">Request</TableHead>
                                                <TableHead className="py-1.5 pr-3" align="right">Amount</TableHead>
                                                <TableHead className="py-1.5 pr-3">Status</TableHead>
                                                <TableHead className="py-1.5"></TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody className="divide-y divide-slate-100 dark:divide-zinc-700/60">
                                            {pending.map((a) => renderRow(a, true))}
                                        </TableBody>
                                    </Table>
                                )}
                            </div>
                            {history.length > 0 && (
                                <div>
                                    <p className="text-2xs font-black uppercase tracking-widest text-slate-400 mb-1">Decided</p>
                                    <Table className="min-w-full text-sm">
                                        <TableHeader>
                                            <TableRow className="text-left text-2xs uppercase tracking-wide text-slate-400 dark:text-zinc-500">
                                                <TableHead className="py-1.5 pr-3">Request</TableHead>
                                                <TableHead className="py-1.5 pr-3" align="right">Amount</TableHead>
                                                <TableHead className="py-1.5 pr-3">Status</TableHead>
                                                <TableHead className="py-1.5"></TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody className="divide-y divide-slate-100 dark:divide-zinc-700/60">
                                            {history.slice(0, 10).map((a) => renderRow(a, false))}
                                        </TableBody>
                                    </Table>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default ApprovalsQueue;

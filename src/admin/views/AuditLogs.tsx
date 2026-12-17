/**
 * AuditLogs — the founder's server-side audit trail viewer (Founder APK).
 *
 * ADM-01 (platform audit 2026-12-10): this view previously rendered the
 * last 50 ANALYTICS events (product telemetry: page views, toasts, modals)
 * while the REAL audit trail — the append-only `audit_logs` table written
 * server-side by the gatehouse, VMS, consent and founder-mutation writers —
 * had no reader at all. Telemetry is not an audit trail. The view now reads
 * founderMetrics.getAuditTrail (founder-session-gated, newest first,
 * bounded) and labels its source truthfully.
 *
 * Columns: Timestamp | Actor | Role | Firm/Org | Action | Resource | Details
 *
 * Filter tabs:
 *   All       — every trail row
 *   Mutations — state-changing rows (action !== 'read')
 *   System    — platform-scope rows (firmId === 'system')
 */

import React, { useState, useMemo } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useFounderAuth } from '../FounderContexts';

// Actions that only observe (no state change) — visible under "All",
// excluded from the "Mutations" tab.
const READ_ACTIONS = new Set(['read', 'view', 'list']);

function isMutation(action: string): boolean {
    return !READ_ACTIONS.has(String(action || '').toLowerCase());
}

function formatTime(ts: number | null | undefined): string {
    if (!ts) return '—';
    return new Date(ts).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
}

function roleBadgeClass(role: string | null): string {
    const r = String(role || '').toLowerCase();
    if (r === 'founder') return 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400';
    if (r.includes('admin')) return 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400';
    return 'bg-slate-100 text-slate-600 dark:bg-zinc-700 dark:text-zinc-400';
}

function actionBadgeClass(action: string): string {
    const a = String(action || '').toLowerCase();
    if (a.includes('approved') || a.includes('granted') || a.includes('consent_granted')) {
        return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400';
    }
    if (a.includes('reject') || a.includes('revoke') || a.includes('revoked') || a.includes('suspend') || a.includes('delete')) {
        return 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400';
    }
    if (isMutation(action)) {
        return 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400';
    }
    return 'bg-slate-100 text-slate-600 dark:bg-zinc-700 dark:text-zinc-400';
}

function describeMetadata(metadata: any): string | null {
    if (!metadata || typeof metadata !== 'object') return null;
    try {
        const text = JSON.stringify(metadata);
        return text === '{}' ? null : text;
    } catch {
        return null;
    }
}

export const AuditLogs: React.FC = () => {
    const { currentUser, bearerToken } = useFounderAuth();
    const [search, setSearch] = useState('');
    const [filter, setFilter] = useState<'all' | 'mutations' | 'system'>('all');
    const tokenIdentifier = currentUser?.email || currentUser?.tokenIdentifier || '';
    const trail = useQuery(api.founderMetrics.getAuditTrail,
        tokenIdentifier && bearerToken ? { tokenIdentifier, sessionToken: bearerToken ?? undefined, limit: 300 } : "skip");

    const rows = (trail?.rows ?? []) as any[];

    const filteredRows = useMemo(() => {
        let out = rows;
        if (filter === 'mutations') {
            out = out.filter((r) => isMutation(r.action));
        } else if (filter === 'system') {
            out = out.filter((r) => r.firmId === 'system');
        }
        if (search) {
            const q = search.toLowerCase();
            out = out.filter((r) =>
                (r.action || '').toLowerCase().includes(q) ||
                (r.resource || '').toLowerCase().includes(q) ||
                (r.resourceName || '').toLowerCase().includes(q) ||
                (r.actorName || '').toLowerCase().includes(q) ||
                (r.firmName || '').toLowerCase().includes(q)
            );
        }
        return out;
    }, [rows, search, filter]);

    if (trail === undefined) {
        return (
            <div className="h-full flex items-center justify-center bg-slate-50 dark:bg-zinc-900">
                <div className="w-8 h-8 border-2 border-slate-300 dark:border-zinc-700 border-t-primary-600 rounded-full animate-spin" />
            </div>
        );
    }

    if (trail === null || (trail as any)?.error) {
        return (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 p-8 text-center">
                <p className="text-sm">Unable to load the audit trail.</p>
            </div>
        );
    }

    return (
        <div className="h-full overflow-y-auto custom-scrollbar bg-slate-50 dark:bg-zinc-900 pb-20">
            {/* Header */}
            <div style={{ paddingTop: "max(1rem, env(safe-area-inset-top))" }}
            className="sticky top-0 z-30 glass flex-shrink-0 py-4 px-4 sm:px-6 lg:px-8 shadow-sm border-b border-slate-200 dark:border-zinc-700 mb-6">
                <div className="flex items-center justify-between gap-4">
                    <div>
                        <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">Audit Logs</h2>
                        <p className="text-2xs sm:text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                            Server-side audit trail (audit_logs) — {trail.complete ? `${rows.length} rows` : `${rows.length} most recent rows`}
                        </p>
                    </div>
                    <div className="flex items-center gap-2">
                        {/* Filter tabs */}
                        <div className="flex gap-1 bg-slate-100 dark:bg-zinc-800 rounded-lg p-1">
                            {(['all', 'mutations', 'system'] as const).map(f => (
                                <button
                                    key={f}
                                    onClick={() => setFilter(f)}
                                    className={`px-3 py-1 rounded-md text-2xs font-bold transition-colors ${
                                        filter === f ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500 dark:text-zinc-400'
                                    }`}
                                >
                                    {f === 'all' ? 'All' : f === 'mutations' ? 'Mutations' : 'System'}
                                </button>
                            ))}
                        </div>
                        <input
                            type="text"
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            placeholder="Search..."
                            className="px-3 py-1.5 text-sm bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg focus:ring-2 focus:ring-primary-500 w-32 sm:w-48"
                        />
                    </div>
                </div>
            </div>

            {/* Audit Table */}
            <div className="px-4 sm:px-6 lg:px-8">
                {filteredRows.length === 0 ? (
                    <div className="bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 shadow-sm p-12 text-center">
                        {rows.length === 0 ? (
                            <>
                                <p className="text-sm text-slate-500 dark:text-zinc-400 font-semibold">The server-side audit trail is empty.</p>
                                <p className="text-2xs text-slate-400 mt-2 max-w-md mx-auto">
                                    Trail rows are written by the server on sensitive actions — gatehouse account changes,
                                    visitor management, consent records and founder plan/status decisions. The trail grows
                                    as those actions happen; product telemetry is deliberately NOT shown here.
                                </p>
                            </>
                        ) : (
                            <p className="text-sm text-slate-400">No audit rows match your filter.</p>
                        )}
                    </div>
                ) : (
                    <div className="bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 shadow-sm overflow-hidden">
                        <div className="overflow-x-auto custom-scrollbar">
                            <table className="w-full text-xs">
                                <thead>
                                    <tr className="border-b border-slate-200 dark:border-zinc-700 text-left bg-slate-50 dark:bg-zinc-900/50">
                                        <th className="py-3 px-3 font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider whitespace-nowrap">Timestamp</th>
                                        <th className="py-3 px-3 font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Actor</th>
                                        <th className="py-3 px-3 font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Role</th>
                                        <th className="py-3 px-3 font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Firm/Org</th>
                                        <th className="py-3 px-3 font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Action</th>
                                        <th className="py-3 px-3 font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Resource</th>
                                        <th className="py-3 px-3 font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Details</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-zinc-700/50">
                                    {filteredRows.map((row: any, i: number) => {
                                        const isSystem = row.firmId === 'system';
                                        const details = describeMetadata(row.metadata);
                                        const rowKey = row._id || `audit-${i}`;
                                        const resourceLabel = row.resourceName
                                            ? `${row.resource} — ${row.resourceName}`
                                            : (row.resourceId ? `${row.resource} (${String(row.resourceId).slice(0, 12)}…)` : row.resource);
                                        return (
                                            <tr key={rowKey} className="hover:bg-slate-50 dark:hover:bg-zinc-700/30 transition-colors">
                                                <td className="py-2.5 px-3 text-slate-400 text-2xs whitespace-nowrap">
                                                    {formatTime(row.timestamp)}
                                                </td>
                                                <td className="py-2.5 px-3">
                                                    <span className="font-semibold truncate text-slate-700 dark:text-zinc-200">
                                                        {isSystem ? 'System Founder' : (row.actorName || 'Unknown actor')}
                                                    </span>
                                                </td>
                                                <td className="py-2.5 px-3">
                                                    <span className={`px-1.5 py-0.5 rounded text-3xs font-bold whitespace-nowrap ${roleBadgeClass(isSystem ? 'Founder' : row.actorRole)}`}>
                                                        {isSystem ? 'Founder' : (row.actorRole || '—')}
                                                    </span>
                                                </td>
                                                <td className="py-2.5 px-3 text-slate-500 dark:text-zinc-400 truncate max-w-[140px]" title={row.firmName || undefined}>
                                                    {row.firmName || '—'}
                                                </td>
                                                <td className="py-2.5 px-3">
                                                    <span className={`px-1.5 py-0.5 rounded text-3xs font-bold whitespace-nowrap ${actionBadgeClass(row.action)}`}>
                                                        {row.action}
                                                    </span>
                                                </td>
                                                <td className="py-2.5 px-3 text-slate-600 dark:text-zinc-300 truncate max-w-[180px]" title={resourceLabel}>
                                                    {resourceLabel}
                                                </td>
                                                <td className="py-2.5 px-3 text-slate-500 dark:text-zinc-400">
                                                    {details && (
                                                        <p className="text-2xs truncate max-w-[220px]" title={details}>
                                                            {details.substring(0, 120)}
                                                        </p>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

/**
 * SystemStatus — the platform's server-side error log (2026-11-22 unification).
 *
 * FOUNDER BUG REPORT: this screen used to read `analytics_events` (client
 * product analytics) and showed "0 errors in the last 7 days — all systems
 * operational" while Aloa X reported "11 backend errors in 24 hours" from
 * the `error_events` table. Two tables, two definitions, one contradiction.
 *
 * Both surfaces now read the SAME table — `error_events`, the server-side
 * cron/webhook/action failures captured by convex/observability.ts — with
 * the same 24h/7d windows. The header shows both counts so the number the
 * Aloa X alert quotes is literally on this screen, and Aloa X's backend
 * alerts deep-link here for the stack traces.
 */

import React from 'react';
import { useQuery, useAction } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useFounderAuth } from '../FounderContexts';
import { useUI } from '../../contexts/UIContext';

const CARD = 'bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 p-5 shadow-sm overflow-hidden';

const SCOPE_BADGE: Record<string, string> = {
    cron: 'bg-violet-100 dark:bg-violet-900/30 text-violet-700 dark:text-violet-300',
    webhook: 'bg-sky-100 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300',
    action: 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300',
    http: 'bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300',
    client: 'bg-teal-100 dark:bg-teal-900/30 text-teal-700 dark:text-teal-300',
};

const SEV_BADGE: Record<string, string> = {
    error: 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300',
    warning: 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300',
};

function timeAgoLabel(ts: number): string {
    const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
}

export const SystemStatus: React.FC = () => {
    const { currentUser, bearerToken } = useFounderAuth();
    const { addToast } = useUI();
    const tokenIdentifier = currentUser?.email || '';
    const [expandedId, setExpandedId] = React.useState<string | null>(null);
    const [runningBackup, setRunningBackup] = React.useState(false);
    const result = useQuery(api.founderMetrics.getSystemErrors,
        tokenIdentifier && bearerToken ? { tokenIdentifier, sessionToken: bearerToken ?? undefined } : "skip");
    const backupDiag = useQuery(api.backups.getBackupDiagnostics,
        tokenIdentifier && bearerToken ? { tokenIdentifier, sessionToken: bearerToken ?? undefined } : "skip");
    // Intelligence round (2026-12-23): the weekly table-size recording
    // (recordTableSizes, running since the Item 4 round) finally gets its
    // surface — bounding-pass caps become visible before any cap is hit.
    const sizeHistory = useQuery(api.queryMetrics.getTableSizeHistory,
        tokenIdentifier && bearerToken ? { tokenIdentifier, sessionToken: bearerToken ?? undefined, weeks: 8 } : "skip");
    const triggerBackupNow = useAction(api.backups.runManualBackupNow);

    const handleRunBackupNow = async () => {
        if (!tokenIdentifier || !bearerToken || runningBackup) return;
        setRunningBackup(true);
        try {
            const res: any = await triggerBackupNow({ tokenIdentifier, sessionToken: bearerToken ?? undefined });
            if (res?.success) {
                addToast('Manual backup completed and uploaded.', { type: 'success' });
            } else {
                addToast(`Backup finished with issues: ${res?.reason || res?.targets?.github?.error || res?.targets?.telegram?.error || 'Check target credentials'}`, { type: 'error', duration: 8000 });
            }
        } catch (err: any) {
            addToast(err?.message || 'Backup trigger failed.', { type: 'error' });
        } finally {
            setRunningBackup(false);
        }
    };

    const isLoading = result === undefined;
    const errors: any[] = (result as any)?.errors ?? [];
    const errors24h: number = (result as any)?.errors24h ?? 0;
    const errors7d: number = (result as any)?.errors7d ?? 0;

    return (
        <div className="h-full overflow-y-auto custom-scrollbar bg-slate-50 dark:bg-zinc-900 pb-20">
            <div className="sticky top-0 z-30 glass flex-shrink-0 py-4 px-4 sm:px-6 lg:px-8 shadow-sm border-b border-slate-200 dark:border-zinc-700 mb-6" style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}>
                <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">System Status</h2>
                <p className="text-2xs sm:text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                    {isLoading ? 'Loading…' : `${errors24h} error${errors24h === 1 ? '' : 's'} in the last 24h · ${errors7d} in the last 7 days`}
                </p>
                <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-0.5">
                    Server-side failures (crons, webhooks, actions) — the same telemetry the Aloa X watchdog watches.
                </p>
            </div>

            <div className="px-4 sm:px-6 lg:px-8 space-y-4">
                {/* ─── Nightly Backup Diagnostics & Manual Trigger ─── */}
                <div className={CARD}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Nightly Backups</h3>
                            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                {backupDiag === undefined
                                    ? 'Checking backup status…'
                                    : backupDiag.lastSuccessfulBackupAt
                                    ? `Last successful backup: ${new Date(backupDiag.lastSuccessfulBackupAt).toLocaleString()} (${((backupDiag.latestSizeBytes || 0) / 1024).toFixed(1)} KB)`
                                    : 'No successful backup recorded yet.'}
                            </p>
                            {backupDiag && (
                                <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-1">
                                    Targets: GitHub ({backupDiag.configuredTargets.github ? 'configured' : 'not set'}) · Telegram ({backupDiag.configuredTargets.telegram ? 'configured' : 'not set'})
                                    {backupDiag.lastRunAt ? ` · Last run: ${new Date(backupDiag.lastRunAt).toLocaleString()}` : ''}
                                </p>
                            )}
                            {backupDiag?.lastError && (
                                <p className="text-xs text-rose-600 dark:text-rose-400 mt-1.5 font-medium">
                                    Latest error: {backupDiag.lastError}
                                </p>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={handleRunBackupNow}
                            disabled={runningBackup}
                            className="px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50 text-white text-xs font-bold transition-colors flex-shrink-0"
                        >
                            {runningBackup ? 'Running Backup…' : 'Run Backup Now'}
                        </button>
                    </div>
                </div>

                {/* ─── Data growth (weekly table sizes, intelligence round) ─── */}
                <div className={CARD}>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Data Growth (weekly table sizes)</h3>
                    <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-0.5 mb-3">
                        Bounding-pass caps made visible — the record runs every Sunday 03:20 UTC.
                    </p>
                    {sizeHistory === undefined ? (
                        <p className="text-xs text-slate-400 py-2">Loading growth history…</p>
                    ) : sizeHistory.records.length === 0 ? (
                        <p className="text-xs text-slate-400 py-2">No weekly recording has landed yet — visible after the first Sunday run.</p>
                    ) : (
                        <div className="space-y-2">
                            {sizeHistory.records.slice(0, 4).map((rec: any, idx: number) => (
                                <div key={rec.weekOf || idx} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span className="text-2xs font-bold text-slate-500 dark:text-zinc-400 w-24">{rec.weekOf || rec.recordedAt?.slice(0, 10)}</span>
                                    <span className="text-2xs font-black text-slate-700 dark:text-zinc-200">
                                        {rec.totalRows?.toLocaleString()} rows · {rec.monitoredCount} tables
                                    </span>
                                    {idx === 0 && rec.topTables?.length > 0 && (
                                        <span className="text-2xs text-slate-400 dark:text-zinc-500">
                                            largest: {rec.topTables.slice(0, 3).map((t: any) => `${t.table} (${t.rowCount.toLocaleString()}${t.capped ? '+, capped' : ''})`).join(', ')}
                                        </span>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {isLoading ? (
                    <div className={CARD}>
                        <div className="text-center py-8">
                            <div className="w-8 h-8 mx-auto border-2 border-slate-300 dark:border-zinc-700 border-t-primary-600 rounded-full animate-spin" />
                            <p className="text-sm text-slate-400 mt-3">Loading system status…</p>
                        </div>
                    </div>
                ) : errors.length === 0 ? (
                    <div className={CARD}>
                        <div className="text-center py-8">
                            <div className="w-16 h-16 bg-emerald-100 dark:bg-emerald-900/20 rounded-full flex items-center justify-center mx-auto mb-3">
                                <svg className="w-8 h-8 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                                </svg>
                            </div>
                            <p className="text-sm font-bold text-emerald-600">All systems operational</p>
                            <p className="text-xs text-slate-400 mt-1">No backend errors captured in the last 7 days.</p>
                        </div>
                    </div>
                ) : (
                    <div className="space-y-2">
                        {errors.map((err: any) => {
                            const errId = err.id || `err-${err.timestamp}`;
                            const isExpanded = expandedId === errId;
                            return (
                            <div key={errId} className={CARD}>
                                <div
                                    className="flex items-start gap-3 min-w-0 cursor-pointer"
                                    onClick={() => setExpandedId(isExpanded ? null : errId)}
                                >
                                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${err.severity === 'warning' ? 'bg-amber-100 dark:bg-amber-900/20' : 'bg-red-100 dark:bg-red-900/20'}`}>
                                        <svg className={`w-4 h-4 ${err.severity === 'warning' ? 'text-amber-500' : 'text-red-500'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
                                        </svg>
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className={`px-2 py-0.5 rounded-full text-3xs font-black uppercase tracking-wider ${SCOPE_BADGE[err.scope] || 'bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300'}`}>
                                                {err.scope}
                                            </span>
                                            <span className={`px-2 py-0.5 rounded-full text-3xs font-black uppercase tracking-wider ${SEV_BADGE[err.severity] || SEV_BADGE.error}`}>
                                                {err.severity}
                                            </span>
                                            <span className="text-2xs text-slate-400">{timeAgoLabel(err.timestamp)}</span>
                                        </div>
                                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate mt-1">{err.name}</p>
                                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 leading-relaxed break-words line-clamp-2">{err.message}</p>
                                        {isExpanded && (
                                            <>
                                                {err.stack && (
                                                    <pre className="text-2xs text-slate-500 dark:text-zinc-400 mt-2 p-2 bg-slate-50 dark:bg-zinc-900 rounded-lg overflow-x-auto custom-scrollbar whitespace-pre-wrap break-all">{err.stack}</pre>
                                                )}
                                                {err.context && (
                                                    <pre className="text-2xs text-slate-500 dark:text-zinc-400 mt-2 p-2 bg-slate-50 dark:bg-zinc-900 rounded-lg overflow-x-auto custom-scrollbar whitespace-pre-wrap break-all">{err.context}</pre>
                                                )}
                                                <p className="text-2xs text-primary-600 dark:text-primary-400 mt-1.5">Tap to collapse</p>
                                            </>
                                        )}
                                    </div>
                                </div>
                            </div>
                            );
                        })}
                        {errors7d >= 200 && (
                            <p className="text-center text-2xs text-slate-400 dark:text-zinc-500 py-1">
                                Showing the 200 most recent errors in the 7-day window.
                            </p>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

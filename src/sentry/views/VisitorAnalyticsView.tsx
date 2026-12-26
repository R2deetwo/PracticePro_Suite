/**
 * VisitorAnalyticsView — INTELLIGENCE · Visitor Analytics.
 *
 * Real aggregate counts across the SAME entitlement-gated report endpoints —
 * an honest aggregation of pulled data (historical register + the security
 * event feed), with per-day totals drawn from the pulled records themselves.
 * NO fabricated trend lines, no invented chart types: where a number cannot
 * be derived from pulled data, it is not shown.
 */
import React, { useMemo, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Button, Input, Select } from '../../components/ui';
import { SkeletonList } from '../../components/ui/Skeleton';
import { useAuth } from '../../contexts/AuthContext';
import { useGatehouseProperties } from '../../hooks/useGatehouseProperties';
import { VisitorIcon } from '../../constants';

const today = () => new Date().toISOString().split('T')[0];
const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

export const VisitorAnalyticsView: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const properties = useGatehouseProperties(firmId);
    const estates = Array.isArray(properties) ? properties : [];

    const [propertyId, setPropertyId] = useState('all');
    const [from, setFrom] = useState(daysAgo(13));
    const [to, setTo] = useState(today());
    const [records, setRecords] = useState<any[] | null>(null);
    const [truncated, setTruncated] = useState(false);
    const [denied, setDenied] = useState<number | null>(null);
    const [pulling, setPulling] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const pullHistorical = useMutation(api.visitorManagement.getSentryHistorical);
    const pullSecurity = useMutation(api.visitorManagement.getSentrySecurityReport);

    const pull = async (scope: string, f: string, t: string) => {
        setPulling(true);
        setError(null);
        try {
            const scopeMs = 7 * 24 * 60 * 60 * 1000; // the security feed serves 7-day windows
            const [hist, sec] = await Promise.all([
                pullHistorical({
                    propertyId: scope === 'all' ? undefined : scope,
                    from: f,
                    to: t,
                    limit: 500,
                    userEmail,
                    sessionToken,
                }),
                pullSecurity({
                    from: Date.now() - scopeMs,
                    to: Date.now(),
                    propertyId: scope === 'all' ? undefined : scope,
                    userEmail,
                    sessionToken,
                }),
            ]);
            setRecords(Array.isArray(hist?.records) ? hist.records : []);
            setTruncated(!!hist?.truncated);
            setDenied(typeof sec?.counts?.denied === 'number' ? sec.counts.denied : null);
        } catch (err: any) {
            setRecords(null);
            setDenied(null);
            setError(err?.message || 'The analytics pull could not be completed.');
        } finally {
            setPulling(false);
        }
    };

    const estateOptions = useMemo(() => {
        const opts = [{ value: 'all', label: 'All estates' }];
        for (const p of estates) opts.push({ value: p.id, label: p.name });
        return opts;
    }, [estates]);

    const aggregates = useMemo(() => {
        const rows = records ?? [];
        const completed = rows.filter((r) => r.checkedInAt && r.checkedOutAt).length;
        const onSitePast = rows.filter((r) => r.checkedInAt && !r.checkedOutAt).length;
        const notArrived = rows.filter((r) => !r.checkedInAt && r.status === 'active').length;
        const expired = rows.filter((r) => r.status === 'expired').length;
        const revoked = rows.filter((r) => r.status === 'revoked').length;
        const byDay = new Map<string, number>();
        for (const r of rows) {
            if (!r.checkedInAt) continue;
            const d = new Date(r.checkedInAt).toISOString().split('T')[0];
            byDay.set(d, (byDay.get(d) ?? 0) + 1);
        }
        const days = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
        const peak = days.reduce<{ d: string; n: number }>((acc, [d, n]) => (n > acc.n ? { d, n } : acc), { d: '', n: 0 });
        return { total: rows.length, completed, onSitePast, notArrived, expired, revoked, days, peak };
    }, [records]);

    const maxDay = Math.max(1, ...aggregates.days.map(([, n]) => n));

    return (
        <div data-testid="sentry-visitor-analytics">
            <p className="text-xs text-slate-500 dark:text-zinc-400 mb-4 leading-relaxed">
                Aggregate counts derived ONLY from pulled report data — the historical pass
                register and the 7-day security event feed. Nothing is projected beyond what the
                records support: no forecast, no fabricated trend. The security feed serves a
                7-day window, so denied counts are always the trailing week.
            </p>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end mb-4">
                <Select
                    label="Estate scope"
                    value={propertyId}
                    onChange={(e: any) => setPropertyId(e.target.value)}
                    options={estateOptions}
                />
                <Input label="From" type="date" value={from} max={to} onChange={(e: any) => setFrom(e.target.value)} />
                <Input label="To" type="date" value={to} min={from} max={today()} onChange={(e: any) => setTo(e.target.value)} />
                <Button variant="primary" disabled={pulling || !firmId} onClick={() => void pull(propertyId, from, to)}>
                    Pull aggregates
                </Button>
            </div>

            {error && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-900 mb-3" role="alert">
                    <p className="text-xs font-bold text-rose-700 dark:text-rose-400">{error}</p>
                </div>
            )}

            {pulling && records === null && <SkeletonList count={4} />}

            {records !== null && (
                <div className="space-y-5" data-testid="sentry-analytics-body">
                    <section aria-label="Totals for the range">
                        <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2">Totals for {from} → {to}</h3>
                        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                            {[
                                { label: 'Pass records', n: aggregates.total, cls: 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300' },
                                { label: 'Completed visits', n: aggregates.completed, cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' },
                                { label: 'Checked in (open)', n: aggregates.onSitePast, cls: 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400' },
                                { label: 'Never arrived', n: aggregates.notArrived, cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400' },
                                { label: 'Expired', n: aggregates.expired, cls: 'bg-zinc-200 text-zinc-500 dark:bg-zinc-700 dark:text-zinc-400' },
                                { label: 'Revoked', n: aggregates.revoked, cls: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400' },
                            ].map((t) => (
                                <div key={t.label} className={`p-2.5 rounded-lg text-center ${t.cls}`}>
                                    <p className="text-lg font-black leading-none">{t.n}</p>
                                    <p className="text-3xs font-bold uppercase tracking-wider mt-1">{t.label}</p>
                                </div>
                            ))}
                        </div>
                        <p className="text-2xs text-slate-400 mt-1.5">
                            Denied entries (trailing 7 days): <strong>{denied ?? '—'}</strong>
                            {truncated ? ' · pass register truncated at the server cap — counts cover the returned records' : ''}
                        </p>
                    </section>

                    <section aria-label="Arrivals per day">
                        <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2">Check-ins per day (from the pulled records)</h3>
                        {aggregates.days.length === 0 ? (
                            <p className="text-xs text-slate-400">No check-ins recorded in the pulled records.</p>
                        ) : (
                            <div className="flex items-end gap-1.5 h-28" data-testid="sentry-analytics-days">
                                {aggregates.days.map(([d, n]) => (
                                    <div key={d} className="flex-1 min-w-0 flex flex-col items-center gap-1">
                                        <span className="text-3xs font-bold text-slate-500 dark:text-zinc-400">{n}</span>
                                        <div
                                            className="w-full max-w-8 rounded-t bg-sky-500/80 dark:bg-sky-700"
                                            style={{ height: `${Math.max(4, (n / maxDay) * 80)}px` }}
                                            title={`${d}: ${n} check-ins`}
                                        />
                                        <span className="text-3xs text-slate-400 truncate max-w-full">{d.slice(5)}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                        {aggregates.peak.n > 0 && (
                            <p className="text-2xs text-slate-400 mt-2">
                                Busiest pulled day: <strong>{aggregates.peak.d}</strong> with {aggregates.peak.n} check-in{aggregates.peak.n === 1 ? '' : 's'}.
                            </p>
                        )}
                    </section>
                </div>
            )}

            {records === null && !pulling && !error && (
                <p className="text-xs text-slate-400 flex items-center gap-1.5">
                    <VisitorIcon className="w-3.5 h-3.5" /> Choose a range and pull the aggregates.
                </p>
            )}
        </div>
    );
};

export default VisitorAnalyticsView;

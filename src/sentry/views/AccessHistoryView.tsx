/**
 * AccessHistoryView — INTELLIGENCE · Access History.
 *
 * The historical pass register: a date-ranged pull over the SAME
 * audit-logged historical endpoint the Reports panel uses
 * (getSentryHistorical — server-capped at 500 rows), with search by name,
 * unit, host or pass code. The record is the record — nothing is
 * re-derived or embellished.
 */
import React, { useMemo, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Button, Input, Select } from '../../components/ui';
import { SkeletonList } from '../../components/ui/Skeleton';
import { useAuth } from '../../contexts/AuthContext';
import { useGatehouseProperties } from '../../hooks/useGatehouseProperties';
import { ClockIcon, SearchIcon, UserIcon } from '../../constants';

const today = () => new Date().toISOString().split('T')[0];
const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

const fmtDT = (ms?: number | null) =>
    ms ? new Date(ms).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—';

export const AccessHistoryView: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const properties = useGatehouseProperties(firmId);
    const estates = Array.isArray(properties) ? properties : [];

    const [propertyId, setPropertyId] = useState('all');
    const [from, setFrom] = useState(daysAgo(7));
    const [to, setTo] = useState(today());
    const [result, setResult] = useState<any | null>(null);
    const [pulling, setPulling] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [search, setSearch] = useState('');

    const pullHistorical = useMutation(api.visitorManagement.getSentryHistorical);

    const pull = async (scope: string, f: string, t: string) => {
        setPulling(true);
        setError(null);
        try {
            const out = await pullHistorical({
                propertyId: scope === 'all' ? undefined : scope,
                from: f,
                to: t,
                limit: 200,
                userEmail,
                sessionToken,
            });
            setResult(out);
        } catch (err: any) {
            setResult(null);
            setError(err?.message || 'The historical register could not be pulled.');
        } finally {
            setPulling(false);
        }
    };

    const estateOptions = useMemo(() => {
        const opts = [{ value: 'all', label: 'All estates' }];
        for (const p of estates) opts.push({ value: p.id, label: p.name });
        return opts;
    }, [estates]);

    const rows: any[] = Array.isArray(result?.records)
        ? result.records
        : Array.isArray(result)
            ? result
            : [];
    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return rows;
        return rows.filter((r: any) =>
            String(r.visitorName || '').toLowerCase().includes(q)
            || String(r.tokenCode || '').toLowerCase().includes(q)
            || String(r.unitName || '').toLowerCase().includes(q)
            || String(r.residentName || '').toLowerCase().includes(q),
        );
    }, [rows, search]);

    return (
        <div data-testid="sentry-access-history">
            <p className="text-xs text-slate-500 dark:text-zinc-400 mb-4 leading-relaxed">
                The historical pass register — every recorded visit for the range, from the
                same firm-scoped, audit-logged historical endpoint the reports use. The
                server caps each pull at 500 records; narrow the range for larger estates.
            </p>

            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end mb-4">
                <Select
                    label="Estate scope"
                    value={propertyId}
                    onChange={(e: any) => setPropertyId(e.target.value)}
                    options={estateOptions}
                />
                <Input label="From" type="date" value={from} max={to} onChange={(e: any) => setFrom(e.target.value)} />
                <Input label="To" type="date" value={to} min={from} max={today()} onChange={(e: any) => setTo(e.target.value)} />
                <Input label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, unit, host or code" />
                <Button variant="primary" disabled={pulling || !firmId} onClick={() => void pull(propertyId, from, to)}>
                    Pull records
                </Button>
            </div>

            {error && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-900 mb-3" role="alert">
                    <p className="text-xs font-bold text-rose-700 dark:text-rose-400">{error}</p>
                </div>
            )}

            {pulling && !result && <SkeletonList count={6} />}

            {result !== null && (
                <>
                    <p className="text-2xs text-slate-400 mb-2" data-testid="sentry-history-count">
                        {rows.length} record{rows.length === 1 ? '' : 's'} for {from} → {to}
                        {result?.truncated ? ' · server truncated this pull (narrow the range for the rest)' : ''}
                        {search.trim() ? ` · ${filtered.length} matching "${search.trim()}"` : ''}
                    </p>
                    {filtered.length === 0 ? (
                        <p className="text-xs text-slate-400">
                            {rows.length === 0
                                ? 'No recorded visits for this range and scope.'
                                : 'No record matches that search.'}
                        </p>
                    ) : (
                        <div className="space-y-1.5 max-h-[520px] overflow-y-auto" data-testid="sentry-history-list">
                            {filtered.map((r: any, i: number) => (
                                <div key={i} className="py-2 px-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50 flex items-center justify-between gap-2">
                                    <div className="min-w-0">
                                        <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5 truncate">
                                            <UserIcon className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                                            {r.visitorName}
                                            {r.unitName && <span className="text-2xs text-slate-500 font-normal">· {r.unitName}</span>}
                                        </p>
                                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 flex items-center gap-1.5">
                                            <ClockIcon className="w-3 h-3" />
                                            {r.checkedInAt ? <>in {fmtDT(r.checkedInAt)}</> : 'not arrived'}
                                            {r.checkedOutAt ? <> · out {fmtDT(r.checkedOutAt)}</> : null}
                                            {r.residentName ? <> · host {r.residentName}</> : null}
                                            <span className="font-mono">{r.tokenCode}</span>
                                        </p>
                                    </div>
                                    <span className="text-3xs px-2 py-0.5 rounded-full font-bold flex-shrink-0 bg-slate-100 text-slate-500 dark:bg-zinc-700 dark:text-zinc-400">
                                        {r.status || 'recorded'}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                    <p className="text-2xs text-slate-400 mt-3 text-right">Pulled from the audit-logged historical report (resource sentry_report).</p>
                </>
            )}

            {result === null && !pulling && !error && (
                <p className="text-xs text-slate-400 flex items-center gap-1.5">
                    <SearchIcon className="w-3.5 h-3.5" /> Choose a range and pull the register.
                </p>
            )}
        </div>
    );
};

export default AccessHistoryView;

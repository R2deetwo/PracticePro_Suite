/**
 * VisitorActivityView — OPERATIONS · Visitor Activity.
 *
 * A focused lens over the SAME audit-logged daily report the home screen
 * and the Reports panel use (getSentryDailyReport): every pass for the
 * chosen day and estate scope, with its current state. Nothing is invented
 * — a pass that has not arrived says "not arrived", never "checked in".
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Button, Input, Select } from '../../components/ui';
import { SkeletonList } from '../../components/ui/Skeleton';
import { useAuth } from '../../contexts/AuthContext';
import { useGatehouseProperties } from '../../hooks/useGatehouseProperties';
import { ClockIcon, RefreshIcon, UserIcon, VisitorIcon } from '../../constants';

const today = () => new Date().toISOString().split('T')[0];

const fmtT = (ms?: number | null) =>
    ms ? new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—';

const STATUS_PILL: Record<string, string> = {
    active: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
    checked_in: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
    completed: 'bg-slate-100 text-slate-500 dark:bg-zinc-700 dark:text-zinc-400',
    expired: 'bg-zinc-200 text-zinc-500 dark:bg-zinc-700 dark:text-zinc-400',
    revoked: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400',
};

export const VisitorActivityView: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const properties = useGatehouseProperties(firmId);
    const estates = Array.isArray(properties) ? properties : [];

    const [propertyId, setPropertyId] = useState('all');
    const [date, setDate] = useState(today());
    const [result, setResult] = useState<any | null>(null);
    const [pulling, setPulling] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [search, setSearch] = useState('');
    const pulledOnceRef = useRef(false);

    const pullDaily = useMutation(api.visitorManagement.getSentryDailyReport);

    const pull = async (scope: string, day: string) => {
        setPulling(true);
        setError(null);
        try {
            const out = await pullDaily({
                propertyId: scope === 'all' ? undefined : scope,
                date: day,
                userEmail,
                sessionToken,
            });
            setResult(out);
        } catch (err: any) {
            setResult(null);
            setError(err?.message || 'The daily log could not be pulled.');
        } finally {
            setPulling(false);
        }
    };

    useEffect(() => {
        if (pulledOnceRef.current || !firmId) return;
        pulledOnceRef.current = true;
        void pull('all', date);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [firmId]);

    const estateOptions = useMemo(() => {
        const opts = [{ value: 'all', label: 'All estates' }];
        for (const p of estates) opts.push({ value: p.id, label: p.name });
        return opts;
    }, [estates]);

    const visitors: any[] = result?.visitors ?? [];
    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return visitors;
        return visitors.filter((v: any) =>
            String(v.visitorName || '').toLowerCase().includes(q)
            || String(v.tokenCode || '').toLowerCase().includes(q)
            || String(v.unitName || '').toLowerCase().includes(q)
            || String(v.residentName || '').toLowerCase().includes(q),
        );
    }, [visitors, search]);

    const stateOf = (v: any): string => {
        if (v.checkedOutAt) return 'completed';
        if (v.checkedInAt) return 'checked_in';
        return v.status || 'active';
    };

    return (
        <div data-testid="sentry-visitor-activity">
            <p className="text-xs text-slate-500 dark:text-zinc-400 mb-4 leading-relaxed">
                Every pass for the chosen day, with its current state — from the same
                firm-scoped, audit-logged daily report the gate team and the reports use.
                An authorised pass is not an arrival until the gate checks the visitor in.
            </p>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end mb-4">
                <Select
                    label="Estate scope"
                    value={propertyId}
                    onChange={(e: any) => { setPropertyId(e.target.value); void pull(e.target.value, date); }}
                    options={estateOptions}
                />
                <Input
                    label="Day"
                    type="date"
                    value={date}
                    max={today()}
                    onChange={(e: any) => { setDate(e.target.value); void pull(propertyId, e.target.value); }}
                />
                <Input
                    label="Search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Name, unit, host or code"
                />
                <Button variant="primary" disabled={pulling || !firmId} onClick={() => void pull(propertyId, date)}>
                    <RefreshIcon className="w-4 h-4 mr-1.5" />
                    {pulling ? 'Pulling…' : 'Pull daily log'}
                </Button>
            </div>

            {error && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-900 mb-3" role="alert">
                    <p className="text-xs font-bold text-rose-700 dark:text-rose-400">{error}</p>
                </div>
            )}

            {pulling && !result && <SkeletonList count={5} />}

            {result && (
                <>
                    <p className="text-2xs text-slate-400 mb-2" data-testid="sentry-activity-count">
                        {visitors.length} pass{visitors.length === 1 ? '' : 'es'} for {date}
                        {search.trim() ? ` · ${filtered.length} matching "${search.trim()}"` : ''}
                    </p>
                    {filtered.length === 0 ? (
                        <p className="text-xs text-slate-400">
                            {visitors.length === 0
                                ? 'No passes recorded for this day and scope.'
                                : 'No pass matches that search.'}
                        </p>
                    ) : (
                        <div className="space-y-1.5 max-h-[480px] overflow-y-auto" data-testid="sentry-activity-list">
                            {filtered.map((v: any, i: number) => {
                                const st = stateOf(v);
                                return (
                                    <div key={i} className="py-2 px-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50 flex items-center justify-between gap-2">
                                        <div className="min-w-0">
                                            <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5 truncate">
                                                <UserIcon className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                                                {v.visitorName}
                                                {v.unitName && <span className="text-2xs text-slate-500 font-normal">· {v.unitName}</span>}
                                            </p>
                                            <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 flex items-center gap-1.5">
                                                <ClockIcon className="w-3 h-3" />
                                                {v.checkedInAt ? <>in {fmtT(v.checkedInAt)}</> : 'not arrived'}
                                                {v.checkedOutAt ? <> · out {fmtT(v.checkedOutAt)}</> : null}
                                                {v.residentName ? <> · host {v.residentName}</> : null}
                                                <span className="font-mono">{v.tokenCode}</span>
                                            </p>
                                        </div>
                                        <span className={`text-3xs px-2 py-0.5 rounded-full font-bold flex-shrink-0 ${STATUS_PILL[st] ?? STATUS_PILL.active}`}>
                                            {st.replace('_', ' ')}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </>
            )}

            {!result && !pulling && !error && (
                <p className="text-xs text-slate-400 flex items-center gap-1.5">
                    <VisitorIcon className="w-3.5 h-3.5" /> Pull the daily log to see visitor activity.
                </p>
            )}

            {result && (
                <p className="text-2xs text-slate-400 mt-3 text-right">Pulled from the audit-logged daily report (resource sentry_report).</p>
            )}
        </div>
    );
};

export default VisitorActivityView;

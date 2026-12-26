/**
 * OnSiteRegisterView — OPERATIONS · On-Site Register.
 *
 * The full on-site register for the chosen scope: everyone checked in and
 * not yet checked out (getSentryOnSite — the same firm-scoped, audit-logged
 * projection the home screen summarises). Check-out happens at the gate or
 * the portal; this register reports the state, it does not duplicate the
 * gate's mutation surface.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Button, Select } from '../../components/ui';
import { SkeletonList } from '../../components/ui/Skeleton';
import { useAuth } from '../../contexts/AuthContext';
import { useGatehouseProperties } from '../../hooks/useGatehouseProperties';
import { ClockIcon, MapPinIcon, RefreshIcon, UserIcon } from '../../constants';

const fmtDT = (ms?: number | null) =>
    ms ? new Date(ms).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—';

export const OnSiteRegisterView: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const properties = useGatehouseProperties(firmId);
    const estates = Array.isArray(properties) ? properties : [];

    const [propertyId, setPropertyId] = useState('all');
    const [rows, setRows] = useState<any[] | null>(null);
    const [pulling, setPulling] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const pulledOnceRef = useRef(false);

    const pullOnSite = useMutation(api.visitorManagement.getSentryOnSite);

    const pull = async (scope: string) => {
        setPulling(true);
        setError(null);
        try {
            const out = await pullOnSite({
                propertyId: scope === 'all' ? undefined : scope,
                userEmail,
                sessionToken,
            });
            setRows(Array.isArray(out) ? out : []);
        } catch (err: any) {
            setRows(null);
            setError(err?.message || 'The on-site register could not be pulled.');
        } finally {
            setPulling(false);
        }
    };

    useEffect(() => {
        if (pulledOnceRef.current || !firmId) return;
        pulledOnceRef.current = true;
        void pull('all');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [firmId]);

    const estateOptions = useMemo(() => {
        const opts = [{ value: 'all', label: 'All estates' }];
        for (const p of estates) opts.push({ value: p.id, label: p.name });
        return opts;
    }, [estates]);

    return (
        <div data-testid="sentry-onsite-register">
            <p className="text-xs text-slate-500 dark:text-zinc-400 mb-4 leading-relaxed">
                Everyone currently checked in and not yet checked out, for the chosen scope.
                Check-out happens at the gate or the gatehouse portal — this register reports
                the state rather than duplicating the gate's controls.
            </p>

            <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end mb-4">
                <Select
                    label="Estate scope"
                    value={propertyId}
                    onChange={(e: any) => { setPropertyId(e.target.value); void pull(e.target.value); }}
                    options={estateOptions}
                />
                <Button variant="primary" disabled={pulling || !firmId} onClick={() => void pull(propertyId)}>
                    <RefreshIcon className="w-4 h-4 mr-1.5" />
                    {pulling ? 'Pulling…' : 'Refresh register'}
                </Button>
            </div>

            {error && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-900 mb-3" role="alert">
                    <p className="text-xs font-bold text-rose-700 dark:text-rose-400">{error}</p>
                </div>
            )}

            {pulling && rows === null && <SkeletonList count={5} />}

            {rows !== null && (
                <>
                    <p className="text-2xs text-slate-400 mb-2" data-testid="sentry-onsite-count">
                        {rows.length} currently on-site
                    </p>
                    {rows.length === 0 ? (
                        <p className="text-xs text-slate-400">Nobody is on-site right now (for the chosen scope).</p>
                    ) : (
                        <div className="space-y-1.5 max-h-[520px] overflow-y-auto" data-testid="sentry-onsite-list">
                            {rows.map((r: any, i: number) => (
                                <div key={i} className="py-2 px-3 rounded-lg bg-emerald-50/60 dark:bg-emerald-900/10">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5 min-w-0 truncate">
                                            <UserIcon className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                                            {r.visitorName}
                                            {r.unitName && (
                                                <span className="text-2xs text-slate-500 dark:text-zinc-400 inline-flex items-center gap-0.5 font-normal">
                                                    <MapPinIcon className="w-3 h-3" />{r.unitName}
                                                </span>
                                            )}
                                        </span>
                                        <span className="text-3xs px-2 py-0.5 rounded-full font-bold flex-shrink-0 bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400">Inside</span>
                                    </div>
                                    <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 flex items-center gap-1">
                                        <ClockIcon className="w-3 h-3" /> in {fmtDT(r.checkedInAt)}
                                        {r.checkedInBy ? ` · by ${r.checkedInBy}` : ''}
                                        <span className="font-mono ml-1">{r.tokenCode}</span>
                                    </p>
                                </div>
                            ))}
                        </div>
                    )}
                    <p className="text-2xs text-slate-400 mt-3 text-right">Pulled from the audit-logged on-site projection (resource sentry_report).</p>
                </>
            )}

            {rows === null && !pulling && !error && (
                <p className="text-xs text-slate-400">Pull the register to see who is on-site.</p>
            )}
        </div>
    );
};

export default OnSiteRegisterView;

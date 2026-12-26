/**
 * SecurityPersonnelView — PEOPLE · Security Personnel.
 *
 * The people lens over the security team: the Chief Security Officer roster
 * and shift rotation per estate (getSentryEstateSettingsAdmin — a reactive
 * admin query; secrets never ride this projection) and the gatehouse
 * officers (stations) with their login recency (listGatehouseAccounts).
 *
 * Credential MANAGEMENT stays in its own surfaces (station PINs → Gatehouse
 * Stations; CSO rotation + sync secrets → Sites and Estates) — this view
 * reports the roster, it does not duplicate the management controls.
 */
import React, { useMemo } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { useAuth } from '../../contexts/AuthContext';
import { useSentryNav } from '../navContext';
import { SkeletonList } from '../../components/ui/Skeleton';
import { ShieldCheckIcon, UserIcon } from '../../constants';

const fmtDT = (ms?: number | null) =>
    ms ? new Date(ms).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—';

export const SecurityPersonnelView: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const { navigate } = useSentryNav();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const settings = useQuery(
        api.sentryPortal.getSentryEstateSettingsAdmin,
        firmId && sessionToken ? { firmId, userEmail, sessionToken } : 'skip',
    ) as any[] | undefined;

    const stations = useQuery(
        api.gatehouseAccounts.listGatehouseAccounts,
        firmId && sessionToken ? { firmId, userEmail, sessionToken } : 'skip',
    ) as any[] | undefined;

    const estateNames = useMemo(() => {
        const m = new Map<string, string>();
        for (const r of settings ?? []) m.set(String(r.propertyId), r.estateName || 'Estate');
        return m;
    }, [settings]);

    const activeStations = (stations ?? []).filter((s) => s.status === 'active');
    const lockedStations = (stations ?? []).filter((s) => s.status && s.status !== 'active' && !s.revokedAt);

    return (
        <div data-testid="sentry-security-personnel">
            <p className="text-xs text-slate-500 dark:text-zinc-400 mb-4 leading-relaxed">
                The security team in one place: the Chief Security Officer assigned to each
                estate (with the shift rotation schedule) and the gatehouse officers' stations.
                Rotation and PIN management live in their own surfaces — this is the roster.
            </p>

            {/* ── CSO roster ───────────────────────────────────────────── */}
            <section aria-label="Chief Security Officer roster" className="mb-6">
                <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2 flex items-center gap-1.5">
                    <ShieldCheckIcon className="w-3.5 h-3.5" /> Chief Security Officer — per estate
                </h3>
                {settings === undefined ? (
                    <SkeletonList count={3} />
                ) : settings.length === 0 ? (
                    <p className="text-xs text-slate-400">
                        No estates configured yet. Create your first estate under Sites and Estates.
                    </p>
                ) : (
                    <div className="space-y-1.5" data-testid="sentry-personnel-cso-list">
                        {settings.map((r) => (
                            <div key={r.propertyId} className="py-2.5 px-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                                        <UserIcon className="w-3.5 h-3.5 text-slate-400" />
                                        {r.csoName || 'No CSO assigned'}
                                    </span>
                                    <span className="text-3xs px-2 py-0.5 rounded-full font-bold bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400">
                                        rotation: {r.rotationSchedule || 'manual'}
                                    </span>
                                </div>
                                <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                    {estateNames.get(String(r.propertyId)) || 'Estate'}
                                    {r.csoEmail ? ` · ${r.csoEmail}` : ''}
                                    {r.nextRotationAt ? ` · next rotation ${fmtDT(r.nextRotationAt)}` : ''}
                                    {r.activeShift ? ` · active shift #${r.activeShift.number}` : ''}
                                </p>
                            </div>
                        ))}
                    </div>
                )}
            </section>

            {/* ── Gatehouse officers (stations) ────────────────────────── */}
            <section aria-label="Gatehouse officers">
                <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2">
                    Gatehouse officers — stations ({activeStations.length} active)
                </h3>
                {stations === undefined ? (
                    <SkeletonList count={3} />
                ) : stations.length === 0 ? (
                    <p className="text-xs text-slate-400">
                        No gatehouse stations provisioned yet — officers sign in from stations you
                        create under Gatehouse Stations.
                    </p>
                ) : (
                    <>
                        <div className="space-y-1.5" data-testid="sentry-personnel-stations-list">
                            {stations.map((s) => (
                                <div key={s.accountId} className="py-2 px-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50 flex flex-wrap items-center justify-between gap-2">
                                    <div className="min-w-0">
                                        <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{s.stationName}</p>
                                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                            {s.propertyName || estateNames.get(String(s.propertyId)) || 'Estate'}
                                            {s.lastLoginAt ? ` · last sign-in ${fmtDT(s.lastLoginAt)}` : ' · never signed in'}
                                            {s.revokedAt ? ' · revoked' : ''}
                                        </p>
                                    </div>
                                    <span className={`text-3xs px-2 py-0.5 rounded-full font-bold flex-shrink-0 ${
                                        s.revokedAt
                                            ? 'bg-zinc-200 text-zinc-500 dark:bg-zinc-700 dark:text-zinc-400'
                                            : s.status === 'active'
                                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                                                : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                                    }`}>
                                        {s.revokedAt ? 'revoked' : s.status || 'unknown'}
                                    </span>
                                </div>
                            ))}
                        </div>
                        {lockedStations.length > 0 && (
                            <p className="text-2xs text-amber-700 dark:text-amber-400 mt-2">
                                {lockedStations.length} station{lockedStations.length === 1 ? ' is' : 's are'} locked (PIN lock). Unlock
                                and PIN resets live in <button type="button" className="underline font-bold" onClick={() => navigate('/operations/stations')}>Gatehouse Stations</button>.
                            </p>
                        )}
                    </>
                )}
            </section>
        </div>
    );
};

export default SecurityPersonnelView;

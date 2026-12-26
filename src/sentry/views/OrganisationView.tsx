/**
 * OrganisationView — ADMINISTRATION · Organisation.
 *
 * The organisation identity, entitlement state and the TRUTHFUL access-plane
 * matrix — the permissions the SERVER enforces (never merely what the UI
 * hides). Owner brief §7: "Enforce permissions on the server, not merely by
 * hiding interface controls."
 *
 * Honesty: the Sentry product has no firm-user directory backend yet, so no
 * user list is rendered — the view says so instead of faking a directory.
 */
import React, { useMemo } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { useAuth } from '../../contexts/AuthContext';
import { useProductSurfaceAccess } from '../../hooks/useProductSurfaceAccess';
import { SkeletonList } from '../../components/ui/Skeleton';
import { ShieldCheckIcon, InfoIcon } from '../../constants';

const ROLE_LABELS: Record<string, string> = {
    Admin: 'Organisation Administrator',
    Founder: 'Organisation Administrator (owner)',
    Lawyer: 'Security operations staff',
    Paralegal: 'Security operations staff',
};

export const OrganisationView: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const firm = useQuery(
        api.myFunctions.getFirmBasicInfo,
        firmId && userEmail ? { firmId, userEmail, sessionToken } : 'skip',
    ) as any;
    const verdict = useProductSurfaceAccess('sentry');
    const resolved = verdict?.state === 'resolved' ? verdict : null;

    const role = String((currentUser as any)?.role || '');
    const plane = ROLE_LABELS[role] || role;

    const planLine = useMemo(() => {
        if (!resolved) return null;
        const trial = resolved.isOnTrial ? ' · 30-day trial active' : '';
        return `${resolved.plan || 'core'}${trial}`;
    }, [resolved]);

    return (
        <div data-testid="sentry-organisation">
            {/* ── Identity ─────────────────────────────────────────────── */}
            <section aria-label="Organisation identity" className="mb-6">
                <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2">Organisation</h3>
                {firm === undefined ? (
                    <SkeletonList count={2} />
                ) : (
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50" data-testid="sentry-organisation-identity">
                        <p className="text-sm font-bold text-slate-900 dark:text-white">{firm?.name || 'Your organisation'}</p>
                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">
                            Product: <strong>{resolved?.product || 'sentry'}</strong>
                            {planLine ? <> · plan: <strong>{planLine}</strong></> : null}
                            {resolved?.sentry ? <> · Sentry entitlement: <strong>{resolved.sentry.entitled ? 'active' : resolved.sentry.reason || 'not active'}</strong></> : null}
                            {resolved?.offlineCache ? ' · (offline-cached verdict)' : ''}
                        </p>
                    </div>
                )}
            </section>

            {/* ── The access planes the server enforces ────────────────── */}
            <section aria-label="Access planes and permissions" className="mb-6">
                <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2 flex items-center gap-1.5">
                    <ShieldCheckIcon className="w-3.5 h-3.5" /> Access planes — enforced on the server
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mb-3 leading-relaxed">
                    Your current plane: <strong className="text-slate-700 dark:text-zinc-200">{plane}</strong>.
                    These are the REAL planes the backend enforces on every call — hiding an
                    interface element is only politeness; the server is the boundary.
                </p>
                <div className="space-y-2" data-testid="sentry-organisation-planes">
                    {[
                        {
                            name: 'Organisation Administrator (Admin / Founder)',
                            can: [
                                'Everything the product offers — operations, people, intelligence and administration',
                                'Incident transitions and assignment (requireAdmin in convex/sentryIncidents.ts)',
                                'Estates, CSO rotation, sync credentials, estate onboarding',
                                'Plans, subscription and the NDPA data-request workflow',
                            ],
                        },
                        {
                            name: 'Security operations staff (non-admin firm user)',
                            can: [
                                'Live operations, the access queue, the on-site register and visitor activity',
                                'Incident reporting (creation is open to verified firm users)',
                                'Hosts directory, staff passes and the reports',
                                'Refused server-side: incident transitions/assignment, estate administration, billing, erasure actions',
                            ],
                        },
                        {
                            name: 'Chief Security Officer (CSO — portal identity, OTP-verified)',
                            can: [
                                'The /sentry CSO console: shift credential rotation and dispatch to officers',
                                'Security alerts awareness; sessions are 12-hour scoped portal sessions',
                                'No admin-console access — a separate identity plane from firm users',
                            ],
                        },
                        {
                            name: 'Gatehouse Officer (station identity, PIN session)',
                            can: [
                                'Verify passes, check visitors in and out, record walk-ins and denials',
                                'Log incidents at the gate (creation; transitions stay admin-only)',
                                '30-day station sessions; PIN reset/lock lives with administrators',
                                'Never sees this administrative interface — different product surface by design',
                            ],
                        },
                    ].map((p) => (
                        <div key={p.name} className="p-3 rounded-lg border border-slate-200 dark:border-zinc-700">
                            <p className="text-xs font-bold text-slate-900 dark:text-zinc-100">{p.name}</p>
                            <ul className="mt-1.5 space-y-1">
                                {p.can.map((c, i) => (
                                    <li key={i} className="text-2xs text-slate-500 dark:text-zinc-400 flex gap-1.5">
                                        <span className="text-slate-300 dark:text-zinc-600">·</span>{c}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </div>
            </section>

            {/* ── Honest gap ───────────────────────────────────────────── */}
            <section className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50">
                <p className="text-2xs text-slate-500 dark:text-zinc-400 flex items-start gap-1.5 leading-relaxed">
                    <InfoIcon className="w-3.5 h-3.5 flex-shrink-0 mt-px" />
                    <span>
                        There is no in-product user directory yet, so no user list is shown here —
                        seat membership is managed at signup/invite in the underlying organisation.
                        Inviting security staff to an organisation is on the product roadmap; nothing
                        on this page pretends otherwise.
                    </span>
                </p>
            </section>
        </div>
    );
};

export default OrganisationView;

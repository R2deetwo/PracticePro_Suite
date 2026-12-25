/**
 * SentryGateLog — the estate's live gate log + security alerts (Chunks 2.2 + 4.1)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Session-gated (either kind). Shows who checked in, visit type, host
 * unit, check-out times, and WHICH shift credential admitted each visitor
 * ("Shift #14 · gatehouse.<estate>.<rand>") — the CSO/PM audit trail.
 *
 * For CSO sessions an extra panel lists recent security alerts (repeated
 * invalid verification attempts, portal login failures, throttles) — the
 * anti-abuse visibility the brief requires.
 */
import React from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { BellIcon, CheckIcon, ClockIcon, GateIcon, ShieldCheckIcon } from '../../constants';

const fmtDT = (ms?: number | null) =>
    ms ? new Date(ms).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—';

const EVENT_LABELS: Record<string, string> = {
    sentry_verify_invalid: 'Invalid code lookup',
    sentry_portal_login_failed: 'Portal sign-in failed',
    sentry_quick_login_failed: 'Quick-login rejected',
    sentry_cso_otp_failed: 'CSO code failed',
    gatehouse_login_failed: 'Station login failed',
    rate_limit_exceeded: 'Throttle tripped',
};

interface GateLogRow {
    visitorName: string;
    visitType: 'personal' | 'business';
    passCategory: string;
    unitName: string | null;
    residentName: string | null;
    estateName: string | null;
    status: string;
    checkedInAt: number | null;
    checkedInBy: string | null;
    checkedOutAt: number | null;
    admittedByShiftLabel: string | null;
    expiresAt: number;
}

export const SentryGateLog: React.FC<{
    portalToken: string;
    kind: 'gatehouse' | 'cso';
}> = ({ portalToken, kind }) => {
    const logs = useQuery(api.sentryPortal.getEstateGateLogs, { portalToken });
    const alerts = useQuery(
        api.sentryPortal.getEstateSecurityAlerts,
        kind === 'cso' ? { portalToken } : 'skip',
    );

    const rows: GateLogRow[] = Array.isArray(logs) ? (logs as GateLogRow[]) : [];

    return (
        <section className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5" aria-label="Estate gate log">
            <div className="flex items-center gap-2.5 mb-4">
                <GateIcon className="w-5 h-5 text-emerald-400" aria-hidden="true" />
                <h2 className="text-lg font-bold text-white">Estate Gate Log</h2>
                <span className="ml-auto text-3xs text-slate-500">
                    {rows.length} entr{rows.length === 1 ? 'y' : 'ies'} · latest first
                </span>
            </div>

            {rows.length === 0 ? (
                <p className="text-sm text-slate-500">
                    No check-ins yet today. Entries appear here the moment a visitor is admitted.
                </p>
            ) : (
                <ul className="flex flex-col gap-2.5">
                    {rows.map((r, i) => (
                        <li
                            key={`${r.visitorName}-${r.checkedInAt ?? i}-${i}`}
                            className="rounded-lg border border-slate-800 bg-slate-800/40 px-4 py-3"
                        >
                            <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-bold text-white">{r.visitorName}</span>
                                <span
                                    className={`px-2 py-0.5 rounded-md text-2xs font-bold border ${
                                        r.visitType === 'business'
                                            ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                                            : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                                    }`}
                                >
                                    {r.visitType === 'business' ? 'BUSINESS / DELIVERY' : 'PERSONAL / GUEST'}
                                </span>
                                {r.passCategory === 'staff' && (
                                    <span className="px-2 py-0.5 rounded-md text-2xs font-bold border bg-slate-500/20 border-slate-500/40 text-slate-300">
                                        STAFF
                                    </span>
                                )}
                                {r.checkedInAt && !r.checkedOutAt && (
                                    <span className="ml-auto inline-flex items-center gap-1 text-2xs font-bold text-emerald-300">
                                        <CheckIcon className="w-3 h-3" aria-hidden="true" /> ON SITE
                                    </span>
                                )}
                            </div>
                            <div className="text-3xs text-slate-500 mt-1.5 leading-relaxed">
                                {r.unitName ? `Unit ${r.unitName}, ` : ''}{r.estateName || '—'}
                                {' · host '}{r.residentName || '—'}
                                {' · in '}{fmtDT(r.checkedInAt)}
                                {r.checkedOutAt ? ` · out ${fmtDT(r.checkedOutAt)}` : ' · still on site'}
                            </div>
                            <div className="text-3xs text-slate-600 mt-1">
                                Admitted by: {r.admittedByShiftLabel || r.checkedInBy || 'Gatekeeper device'}
                            </div>
                        </li>
                    ))}
                </ul>
            )}

            {/* CSO-only: security alerts */}
            {kind === 'cso' && Array.isArray(alerts) && alerts.length > 0 && (
                <div className="mt-5 pt-5 border-t border-slate-800">
                    <div className="flex items-center gap-2.5 mb-3">
                        <BellIcon className="w-4 h-4 text-amber-400" aria-hidden="true" />
                        <h3 className="text-sm font-bold text-white">Security alerts (last 7 days)</h3>
                        <span className="ml-auto text-3xs text-slate-500">{alerts.length} events</span>
                    </div>
                    <ul className="flex flex-col gap-1.5">
                        {alerts.slice(0, 12).map((a: any, i: number) => (
                            <li key={i} className="flex items-center gap-2 text-3xs text-slate-400">
                                <ClockIcon className="w-3 h-3 text-slate-600 shrink-0" aria-hidden="true" />
                                <span className="text-slate-500">{fmtDT(a.timestamp)}</span>
                                <span className="text-amber-300/90">{EVENT_LABELS[a.eventType] ?? a.eventType}</span>
                                {a.stage && <span className="text-slate-600">({a.stage})</span>}
                            </li>
                        ))}
                    </ul>
                    <p className="text-3xs text-slate-600 mt-3 leading-relaxed">
                        Repeated invalid lookups are throttled and reported to the CSO by email. If a pattern
                        looks like probing, rotate credentials now.
                    </p>
                </div>
            )}
        </section>
    );
};

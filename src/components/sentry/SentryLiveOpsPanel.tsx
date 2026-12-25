/**
 * SentryLiveOpsPanel — the standalone admin's LIVE OPERATIONS landing view.
 * (2026-12-24 Sentry programme brief, Part D §3: "Make Live Operations the
 * primary landing page". Increment 1 of the Action Centre redesign — admin
 * context only; the /sentry gatehouse portal keeps its own reactive board.)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Composition rule (the brief's honesty rules, Part E §2 / Part K): every
 * number and row here comes from the SAME entitlement-gated, firm-scoped,
 * audit-logged endpoints the Reports panel uses — getSentryDailyReport,
 * getSentryOnSite, getSentrySecurityReport. Nothing is invented:
 *   • A point-in-time PULL (each pull writes its audit_logs row) — no silent
 *     polling, because polling would fabricate audit traffic. The reactive
 *     live surface for gatehouse staff remains the /sentry portal board.
 *   • Gate/device connectivity is NOT instrumented (stations are web
 *     terminals) — the panel states that limitation instead of rendering a
 *     fake online/offline state (brief Part B §1: where the system cannot
 *     establish a fact, communicate the limitation).
 *   • There is no incident model yet — no incident section is rendered.
 *
 * Distinctions held (brief Part E §2): an expected pass is not an arrival;
 * on-site means checkedInAt without checkedOutAt; denied attempts come from
 * securityEvents, never counted as visitors.
 *
 * Every element uses the ui/ primitives — the ui-primitives ratchet stays
 * held (lint: scripts/check-ui-primitives.mjs).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { Button, Select } from '../ui';
import { useAuth } from '../../contexts/AuthContext';
import { useGatehouseProperties } from '../../hooks/useGatehouseProperties';
import {
    ClockIcon,
    InfoIcon,
    MapPinIcon,
    RefreshIcon,
    ShieldCheckIcon,
    UserIcon,
    VisitorIcon,
    XCircleIcon,
} from '../../constants';

const today = () => new Date().toISOString().split('T')[0];

const fmtT = (ms?: number | null) =>
    ms ? new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—';
const fmtDT = (ms?: number | null) =>
    ms ? new Date(ms).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—';

interface LiveOpsSnapshot {
    daily: any | null;      // getSentryDailyReport → { date, counts, visitors }
    onSite: any[] | null;   // getSentryOnSite → REPORT_PROJECTION rows
    security: any | null;   // getSentrySecurityReport → { counts, events }
    at: number;
}

const Counter: React.FC<{ label: string; count: number | undefined; cls: string }> = ({ label, count, cls }) => (
    <div className={`p-2.5 rounded-lg text-center ${cls}`} data-testid={`sentry-liveops-count-${label.toLowerCase().replace(/[^a-z]+/g, '-')}`}>
        <p className="text-lg font-black leading-none">{typeof count === 'number' ? count : '—'}</p>
        <p className="text-3xs font-bold uppercase tracking-wider mt-1">{label}</p>
    </div>
);

export const SentryLiveOpsPanel: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    // Estate picker — the same shared hook the Reports panel uses (loaded
    // once; the directory endpoint is a mutation, so no subscription).
    const properties = useGatehouseProperties(firmId);
    const estates = Array.isArray(properties) ? properties : [];

    const [propertyId, setPropertyId] = useState('all');
    const [snapshot, setSnapshot] = useState<LiveOpsSnapshot | null>(null);
    const [pulling, setPulling] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const pulledOnceRef = useRef(false);

    // ─── The three pulls (the SAME gated mutations Reports uses) ────────
    const pullDaily = useMutation(api.visitorManagement.getSentryDailyReport);
    const pullOnSite = useMutation(api.visitorManagement.getSentryOnSite);
    const pullSecurity = useMutation(api.visitorManagement.getSentrySecurityReport);

    const pull = async (scope: string) => {
        setPulling(true);
        setError(null);
        try {
            const prop = scope === 'all' ? undefined : scope;
            const [daily, onSite, security] = await Promise.all([
                pullDaily({ propertyId: prop, date: today(), userEmail, sessionToken }),
                pullOnSite({ propertyId: prop, userEmail, sessionToken }),
                pullSecurity({
                    from: Date.now() - 24 * 60 * 60 * 1000,
                    to: Date.now(),
                    propertyId: prop,
                    userEmail,
                    sessionToken,
                }),
            ]);
            setSnapshot({ daily, onSite, security, at: Date.now() });
        } catch (err: any) {
            setSnapshot(null);
            setError(err?.message || 'The live state could not be pulled.');
        } finally {
            setPulling(false);
        }
    };

    // One pull on mount (the landing state). Effects do not run in the
    // static-render tests; in the app this is one deliberate audit-logged
    // pull, guarded against StrictMode's dev double-invoke.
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

    const visitors: any[] = snapshot?.daily?.visitors ?? [];
    const onSite: any[] = Array.isArray(snapshot?.onSite) ? snapshot!.onSite : [];
    const secEvents: any[] = Array.isArray(snapshot?.security?.events) ? snapshot!.security.events : [];
    const counts = snapshot?.daily?.counts;
    const secCounts = snapshot?.security?.counts;

    // Expected = still-active passes for today with no check-in (the
    // backend's own expected definition). An expected pass is NOT an arrival.
    const expectedToday = visitors
        .filter((v: any) => !v.checkedInAt && v.status === 'active')
        .slice(0, 8);
    const recentActivity = visitors.slice(0, 8);
    const shownEvents = secEvents.slice(0, 6);

    return (
        <div data-testid="sentry-liveops">
            <p className="text-xs text-slate-500 dark:text-zinc-400 mb-4 leading-relaxed">
                A point-in-time pull of the current security state — firm-scoped and audit-logged,
                exactly like every report pull. The reactive gatehouse board for operators lives on
                the <a href="/sentry" className="font-bold underline">gatehouse portal</a>.
            </p>

            {/* ── Controls ─────────────────────────────────────────── */}
            <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end mb-4">
                <Select
                    label="Estate scope"
                    value={propertyId}
                    onChange={(e: any) => {
                        const next = e.target.value;
                        setPropertyId(next);
                        void pull(next); // a deliberate scope change wants a fresh pull
                    }}
                    options={estateOptions}
                />
                <Button
                    variant="primary"
                    size="md"
                    disabled={pulling || !firmId}
                    onClick={() => void pull(propertyId)}
                    data-testid="sentry-liveops-pull"
                >
                    <RefreshIcon className="w-4 h-4 mr-1.5" />
                    {pulling ? 'Pulling…' : 'Refresh live state'}
                </Button>
            </div>

            {error && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-900 mb-3">
                    <p className="text-xs font-bold text-rose-700 dark:text-rose-400">{error}</p>
                </div>
            )}

            {!snapshot && !pulling && !error && (
                <p className="text-xs text-slate-400">Pull the live state to see the current picture.</p>
            )}

            {snapshot && (
                <div className="space-y-5">
                    {/* ── Operational status ───────────────────────── */}
                    <section data-testid="sentry-liveops-status">
                        <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2">Today — operational status</h3>
                        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                            <Counter label="Expected today" count={counts?.expected} cls="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400" />
                            <Counter label="On-site now" count={counts?.onSite} cls="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400" />
                            <Counter label="Completed" count={counts?.completed} cls="bg-slate-100 text-slate-500 dark:bg-zinc-700 dark:text-zinc-400" />
                            <Counter label="Expired" count={counts?.expired} cls="bg-zinc-200 text-zinc-500 dark:bg-zinc-700 dark:text-zinc-400" />
                            <Counter label="Revoked" count={counts?.revoked} cls="bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400" />
                        </div>
                        <div className="grid grid-cols-3 gap-2 mt-2">
                            <Counter label="Denied (24h)" count={secCounts?.denied} cls="bg-rose-50 text-rose-700 dark:bg-rose-900/20 dark:text-rose-400" />
                            <Counter label="Rejected passes (24h)" count={secCounts?.rejectedPassAttempts} cls="bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-400" />
                            <Counter label="Throttled (24h)" count={secCounts?.throttled} cls="bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400" />
                        </div>
                        <p className="text-3xs text-slate-400 mt-1.5 text-right">
                            Pulled {fmtT(snapshot.at)} · audit-logged (resource sentry_report)
                        </p>
                    </section>

                    {/* ── Needs attention — failed access attempts ─── */}
                    <section data-testid="sentry-liveops-security">
                        <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2 flex items-center gap-1.5">
                            <ShieldCheckIcon className="w-3.5 h-3.5" /> Needs attention — failed access attempts (24h)
                        </h3>
                        {shownEvents.length === 0 ? (
                            <p className="text-xs text-slate-400">No denied entries, rejected passes or throttles in the last 24 hours.</p>
                        ) : (
                            <div className="space-y-1.5">
                                {shownEvents.map((e: any, i: number) => (
                                    <div key={i} className="py-2 px-3 rounded-lg bg-rose-50/60 dark:bg-rose-900/10">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                                                <XCircleIcon className="w-3.5 h-3.5 text-rose-500" />
                                                {e.eventType === 'sentry_denied_entry' ? 'Denied entry'
                                                    : e.eventType === 'sentry_pass_attempt_rejected' ? 'Rejected pass'
                                                        : 'Throttled'}
                                            </span>
                                            <span className="text-2xs text-slate-400">{fmtDT(e.timestamp)}</span>
                                        </div>
                                        <div className="flex items-center gap-2 text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                            {e.detail?.visitorName && <span>{e.detail.visitorName}</span>}
                                            {e.detail?.unitName && <span>· {e.detail.unitName}</span>}
                                            {e.detail?.tokenCode && <span className="font-mono">{e.detail.tokenCode}</span>}
                                        </div>
                                        {e.detail?.reason && (
                                            <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 italic">{e.detail.reason}</p>
                                        )}
                                    </div>
                                ))}
                                {secEvents.length > shownEvents.length && (
                                    <p className="text-2xs text-slate-400">
                                        Showing the latest {shownEvents.length} of {secEvents.length} — the full 7-day
                                        record is in Reports → Security.
                                    </p>
                                )}
                            </div>
                        )}
                    </section>

                    {/* ── On-site register ─────────────────────────── */}
                    <section data-testid="sentry-liveops-onsite">
                        <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2">On-site register — checked in, not yet out</h3>
                        {onSite.length === 0 ? (
                            <p className="text-xs text-slate-400">Nobody is on-site right now (for the chosen scope).</p>
                        ) : (
                            <div className="space-y-1.5 max-h-64 overflow-y-auto">
                                {onSite.map((r: any, i: number) => (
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
                    </section>

                    {/* ── Expected today ───────────────────────────── */}
                    <section data-testid="sentry-liveops-expected">
                        <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2 flex items-center gap-1.5">
                            <VisitorIcon className="w-3.5 h-3.5" /> Expected today — authorised, not yet arrived
                        </h3>
                        {expectedToday.length === 0 ? (
                            <p className="text-xs text-slate-400">No outstanding passes for today (an expected pass is not an arrival).</p>
                        ) : (
                            <div className="space-y-1.5">
                                {expectedToday.map((r: any, i: number) => (
                                    <div key={i} className="py-2 px-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50">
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
                                            <span className="text-3xs px-2 py-0.5 rounded-full font-bold flex-shrink-0 bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">Expected</span>
                                        </div>
                                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                            {r.expectedArrival ? `expected ~${r.expectedArrival}` : 'no arrival time set'}
                                            {r.residentName ? ` · host ${r.residentName}` : ''}
                                        </p>
                                    </div>
                                ))}
                                {counts && counts.expected > expectedToday.length && (
                                    <p className="text-2xs text-slate-400">
                                        Showing {expectedToday.length} of {counts.expected} outstanding — the full day log is in Reports → Daily.
                                    </p>
                                )}
                            </div>
                        )}
                    </section>

                    {/* ── Recent activity ──────────────────────────── */}
                    <section data-testid="sentry-liveops-activity">
                        <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2">Recent activity — today's pass movements</h3>
                        {recentActivity.length === 0 ? (
                            <p className="text-xs text-slate-400">No pass movements for today yet.</p>
                        ) : (
                            <div className="space-y-1.5 max-h-64 overflow-y-auto">
                                {recentActivity.map((r: any, i: number) => (
                                    <div key={i} className="py-1.5 px-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50 flex items-center justify-between gap-2">
                                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                                            <UserIcon className="w-3 h-3 text-slate-400 flex-shrink-0" />{r.visitorName}
                                        </span>
                                        <span className="text-2xs text-slate-500 dark:text-zinc-400 flex-shrink-0">
                                            {r.checkedInAt ? <>in {fmtT(r.checkedInAt)}</> : <>not arrived</>}
                                            {r.checkedOutAt ? <> · out {fmtT(r.checkedOutAt)}</> : null}
                                            {r.status === 'revoked' ? ' · revoked' : r.status === 'expired' ? ' · expired' : ''}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>
                </div>
            )}

            {/* ── Honest limitations (brief Part B §1) — a standing
                disclosure, rendered whether or not a pull has happened ── */}
            <section data-testid="sentry-liveops-limits" className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50 mt-4">
                <p className="text-2xs text-slate-500 dark:text-zinc-400 flex items-start gap-1.5 leading-relaxed">
                    <InfoIcon className="w-3.5 h-3.5 flex-shrink-0 mt-px" />
                    <span>
                        Not instrumented yet, so not shown here: gate/device connectivity
                        (stations are web terminals — station credentials live under Gatehouse stations),
                        incident records, and camera/video integrations. Where Sentry cannot establish a
                        fact it says so rather than guessing.
                    </span>
                </p>
            </section>
        </div>
    );
};

export default SentryLiveOpsPanel;

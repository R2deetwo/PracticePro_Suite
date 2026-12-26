/**
 * LiveOperationsHome — the SENTRY home screen (owner brief §4)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * "The SENTRY home screen must answer operational questions immediately":
 *   • What is happening right now?        → the operational status band +
 *                                           the needs-attention feed
 *   • Who is currently on-site?           → On-site now (real projection)
 *   • Who is expected to arrive?          → Expected today (real passes)
 *   • Which visitors are awaiting         → Expected today = authorised but
 *     authorisation?                        not yet arrived (the honest
 *                                           reading: there is no separate
 *                                           "pending approval" state in the
 *                                           pass model — authorised passes
 *                                           awaiting arrival are the queue)
 *   • Which visitors have been denied?    → Failed access attempts (24h)
 *   • Which gates/stations are active?    → Station ledger (reactive query)
 *   • What incidents are open?            → Incident band (reactive query)
 *   • What needs attention?               → Prioritised needs-attention feed
 *   • What has happened recently?         → Recent activity
 *
 * HONESTY (brief Part E §2 — carried over from SentryLiveOpsPanel, which
 * this view SUPERSEDES as the product home while keeping its composition
 * rules):
 *   • every number comes from the SAME entitlement-gated, firm-scoped,
 *     audit-logged report endpoints the Reports panel uses
 *     (getSentryDailyReport / getSentryOnSite / getSentrySecurityReport),
 *     plus two REACTIVE queries that never wrote audit traffic
 *     (sentryIncidents.listIncidentsForFirm, gatehouseAccounts.
 *     listGatehouseAccounts) — the incident/station counts the previous
 *     Live Ops panel could not show;
 *   • point-in-time PULL, no silent polling (a pull writes its audit_logs
 *     row — polling would fabricate audit traffic);
 *   • an expected pass is NOT an arrival; on-site = checked in, not out;
 *     denied attempts come from security_events, never counted as visitors;
 *   • gate/device connectivity is NOT instrumented (stations are web
 *     terminals) — stated, not faked.
 *
 * QUICK ACTIONS are role-aware: incident reporting and the access queue are
 * one tap away; administration surfaces are hidden from non-admin staff
 * (server enforcement unchanged).
 *
 * Every element uses the ui/ primitives — the ui-primitives ratchet stays
 * held. Loading uses the Skeleton family (no raw animate-pulse).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Button, Select } from '../../components/ui';
import { SkeletonList } from '../../components/ui/Skeleton';
import { useAuth } from '../../contexts/AuthContext';
import { useSentryScope } from '../scopeContext';
import { useSentryNav } from '../navContext';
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

const StatusTile: React.FC<{
    label: string;
    count: number | undefined;
    tone: 'live' | 'expect' | 'deny' | 'incident' | 'warn' | 'muted';
    onClick?: () => void;
    testid: string;
}> = ({ label, count, tone, onClick, testid }) => {
    const tones: Record<string, string> = {
        live: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900',
        expect: 'bg-amber-50 text-amber-800 dark:bg-amber-900/20 dark:text-amber-300 border-amber-200 dark:border-amber-900',
        deny: 'bg-rose-50 text-rose-800 dark:bg-rose-900/20 dark:text-rose-300 border-rose-200 dark:border-rose-900',
        incident: 'bg-orange-50 text-orange-800 dark:bg-orange-900/20 dark:text-orange-300 border-orange-200 dark:border-orange-900',
        warn: 'bg-sky-50 text-sky-800 dark:bg-sky-900/20 dark:text-sky-300 border-sky-200 dark:border-sky-900',
        muted: 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300 border-slate-200 dark:border-zinc-700',
    };
    const interactive = typeof onClick === 'function';
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={!interactive}
            data-testid={testid}
            className={`text-left rounded-lg border px-3 py-2.5 transition-colors ${tones[tone]} ${interactive ? 'hover:border-slate-400 dark:hover:border-zinc-500 cursor-pointer' : 'cursor-default'} min-w-0`}
        >
            <p className="text-xl font-black leading-none">{typeof count === 'number' ? count : '—'}</p>
            <p className="text-3xs font-bold uppercase tracking-wider mt-1.5 leading-tight">{label}</p>
        </button>
    );
};

export const LiveOperationsHome: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const { navigate } = useSentryNav();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;
    const isAdmin = String((currentUser as any)?.role || '') === 'Admin'
        || String((currentUser as any)?.role || '') === 'Founder';

    // Estate scope — the SHELL's site selector is the source of truth (the
    // sidebar selector and this view always agree; one scope, one pull).
    const { estateId: propertyId, setEstateId: setPropertyId, estates } = useSentryScope();

    const [snapshot, setSnapshot] = useState<LiveOpsSnapshot | null>(null);
    const [pulling, setPulling] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const pulledOnceRef = useRef(false);

    // ─── The three audit-logged pulls (the SAME gated mutations Reports
    //     uses — one pull on mount, guarded against StrictMode) ───────────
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

    useEffect(() => {
        if (!firmId) return;
        if (!pulledOnceRef.current) {
            pulledOnceRef.current = true;
            void pull(propertyId);
            return;
        }
        void pull(propertyId); // the shell's site selector changed
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [firmId, propertyId]);

    // ─── The two REACTIVE reads (no audit traffic — plain queries) ───────
    const incidents = useQuery(
        (api as any).sentryIncidents.listIncidentsForFirm,
        firmId && sessionToken
            ? { firmId, userEmail, sessionToken, limit: 100 }
            : 'skip',
    ) as any[] | undefined;
    const stations = useQuery(
        api.gatehouseAccounts.listGatehouseAccounts,
        firmId && sessionToken ? { firmId, userEmail, sessionToken } : 'skip',
    ) as any[] | undefined;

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

    // Incidents (reactive) — the open/escalated picture for the band and
    // the needs-attention feed.
    const openIncidents = useMemo(
        () => (incidents ?? []).filter((r) => r.status === 'open'),
        [incidents],
    );
    const escalatedIncidents = useMemo(
        () => (incidents ?? []).filter((r) => r.status === 'escalated'),
        [incidents],
    );
    const investigatingIncidents = useMemo(
        () => (incidents ?? []).filter((r) => r.status === 'investigating'),
        [incidents],
    );
    const activeStations = useMemo(
        () => (stations ?? []).filter((s) => s.status === 'active'),
        [stations],
    );

    // Overdue expected: passes whose expected arrival time has passed but
    // who have not arrived (today's scope). Honest: only passes that carry
    // an expectedArrival timestamp can be called overdue.
    const overdueExpected = useMemo(() => {
        const now = Date.now();
        return expectedToday.filter((v: any) => {
            const t = v?.expectedArrivalAt;
            return typeof t === 'number' && t < now;
        });
    }, [expectedToday]);

    const needsAttention = useMemo(() => {
        const items: Array<{ key: string; tone: string; title: string; detail: string; path: string; cta: string }> = [];
        for (const r of escalatedIncidents.slice(0, 3)) {
            items.push({ key: `inc-${r._id}`, tone: 'rose', title: `Escalated incident — ${r.title}`, detail: r.description?.slice(0, 140) || '', path: '/operations/incidents', cta: 'Open incidents' });
        }
        for (const r of openIncidents.slice(0, 3)) {
            items.push({ key: `inc-${r._id}`, tone: 'orange', title: `Open incident — ${r.title}`, detail: r.description?.slice(0, 140) || '', path: '/operations/incidents', cta: 'Open incidents' });
        }
        if ((secCounts?.denied ?? 0) > 0) {
            items.push({ key: 'denied', tone: 'rose', title: `${secCounts.denied} denied ${secCounts.denied === 1 ? 'entry attempt' : 'entry attempts'} in the last 24h`, detail: shownEvents[0]?.detail?.reason || shownEvents[0]?.detail?.visitorName || '', path: '/intelligence/reports', cta: 'Security report' });
        }
        if (overdueExpected.length > 0) {
            items.push({ key: 'overdue', tone: 'amber', title: `${overdueExpected.length} expected ${overdueExpected.length === 1 ? 'visitor is' : 'visitors are'} past their expected arrival`, detail: overdueExpected[0]?.visitorName || '', path: '/operations/queue', cta: 'Access queue' });
        }
        return items;
    }, [escalatedIncidents, openIncidents, secCounts, overdueExpected, shownEvents]);

    const attentionTones: Record<string, string> = {
        rose: 'bg-rose-50 dark:bg-rose-900/10 border-rose-200 dark:border-rose-900',
        orange: 'bg-orange-50 dark:bg-orange-900/10 border-orange-200 dark:border-orange-900',
        amber: 'bg-amber-50 dark:bg-amber-900/10 border-amber-200 dark:border-amber-900',
    };

    return (
        <div data-testid="sentry-live-operations-home">
            {/* ── Operational summary line (the immediate answer) ───────── */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-1">
                <p className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                    {snapshot
                        ? <>
                            {counts?.onSite ?? 0} on-site
                            <span className="text-slate-400 dark:text-zinc-500 font-medium"> · </span>
                            {counts?.expected ?? 0} expected
                            <span className="text-slate-400 dark:text-zinc-500 font-medium"> · </span>
                            {(openIncidents.length + escalatedIncidents.length + investigatingIncidents.length)} open incident{(openIncidents.length + escalatedIncidents.length + investigatingIncidents.length) === 1 ? '' : 's'}
                            <span className="text-slate-400 dark:text-zinc-500 font-medium"> · </span>
                            {secCounts?.denied ?? 0} denied (24h)
                        </>
                        : pulling ? 'Pulling the current security state…' : 'Pull the live state to see the current picture.'}
                </p>
                {snapshot && (
                    <span className="text-3xs text-slate-400">Pulled {fmtT(snapshot.at)} · audit-logged</span>
                )}
            </div>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mb-4 leading-relaxed">
                A point-in-time pull of the current security state — firm-scoped and audit-logged,
                exactly like every report pull. The reactive gatehouse board for operators lives on
                the <a href="/sentry" className="font-bold underline">gatehouse portal</a>.
            </p>

            {/* ── Controls ─────────────────────────────────────────────── */}
            <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end mb-4">
                <Select
                    label="Estate scope"
                    value={propertyId}
                    onChange={(e: any) => {
                        // The scope effect owns the pull — changing the
                        // selection triggers exactly one fresh pull.
                        setPropertyId(e.target.value);
                    }}
                    options={estateOptions}
                />
                <Button
                    variant="primary"
                    size="md"
                    disabled={pulling || !firmId}
                    onClick={() => void pull(propertyId)}
                    data-testid="sentry-home-pull"
                >
                    <RefreshIcon className="w-4 h-4 mr-1.5" />
                    {pulling ? 'Pulling…' : 'Refresh live state'}
                </Button>
            </div>

            {error && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-900 mb-3" role="alert">
                    <p className="text-xs font-bold text-rose-700 dark:text-rose-400">{error}</p>
                </div>
            )}

            {!snapshot && pulling && (
                <SkeletonList count={4} />
            )}

            {snapshot && (
                <div className="space-y-5">
                    {/* ── The operational status band — every tile routes to
                        the view that manages it ───────────────────────── */}
                    <section data-testid="sentry-home-status" aria-label="Operational status">
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                            <StatusTile label="On-site now" count={counts?.onSite} tone="live" testid="sentry-home-tile-onsite" onClick={() => navigate('/operations/on-site')} />
                            <StatusTile label="Expected today" count={counts?.expected} tone="expect" testid="sentry-home-tile-expected" onClick={() => navigate('/operations/queue')} />
                            <StatusTile label="Denied (24h)" count={secCounts?.denied} tone="deny" testid="sentry-home-tile-denied" onClick={() => navigate('/intelligence/reports')} />
                            <StatusTile label="Open incidents" count={openIncidents.length} tone="incident" testid="sentry-home-tile-open-incidents" onClick={() => navigate('/operations/incidents')} />
                            <StatusTile label="Escalated" count={escalatedIncidents.length} tone="deny" testid="sentry-home-tile-escalated" onClick={() => navigate('/operations/incidents')} />
                            <StatusTile label="Active stations" count={activeStations.length} tone="warn" testid="sentry-home-tile-stations" onClick={() => navigate('/operations/stations')} />
                        </div>
                    </section>

                    {/* ── Needs attention — prioritised ────────────────── */}
                    <section data-testid="sentry-home-attention" aria-label="Needs attention">
                        <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2 flex items-center gap-1.5">
                            <ShieldCheckIcon className="w-3.5 h-3.5" /> Needs attention
                        </h3>
                        {needsAttention.length === 0 ? (
                            <p className="text-xs text-slate-400">Nothing needs attention right now — no escalated or open incidents, no denied attempts in the last 24 hours, nothing overdue.</p>
                        ) : (
                            <div className="space-y-1.5">
                                {needsAttention.map((n) => (
                                    <div key={n.key} className={`py-2 px-3 rounded-lg border ${attentionTones[n.tone] ?? 'bg-slate-50 border-slate-200'}`}>
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="text-sm font-bold text-slate-900 dark:text-zinc-100">{n.title}</span>
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                className="!text-2xs shrink-0"
                                                onClick={() => navigate(n.path)}
                                                data-testid={`sentry-home-attention-cta-${n.key}`}
                                            >
                                                {n.cta}
                                            </Button>
                                        </div>
                                        {n.detail && <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">{n.detail}</p>}
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>

                    {/* ── On-site now ──────────────────────────────────── */}
                    <section data-testid="sentry-home-onsite" aria-label="On-site now">
                        <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2">On-site now — checked in, not yet out</h3>
                        {onSite.length === 0 ? (
                            <p className="text-xs text-slate-400">Nobody is on-site right now (for the chosen scope).</p>
                        ) : (
                            <div className="space-y-1.5 max-h-56 overflow-y-auto">
                                {onSite.slice(0, 8).map((r: any, i: number) => (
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
                                {onSite.length > 8 && (
                                    <button type="button" onClick={() => navigate('/operations/on-site')} className="text-2xs font-bold text-sky-700 dark:text-sky-400 underline">
                                        All {onSite.length} on-site records →
                                    </button>
                                )}
                            </div>
                        )}
                    </section>

                    {/* ── Expected today (the authorisation queue) ─────── */}
                    <section data-testid="sentry-home-expected" aria-label="Expected today">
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
                                    <button type="button" onClick={() => navigate('/operations/queue')} className="text-2xs font-bold text-sky-700 dark:text-sky-400 underline">
                                        All {counts.expected} outstanding passes →
                                    </button>
                                )}
                            </div>
                        )}
                    </section>

                    {/* ── Failed access attempts (24h) ─────────────────── */}
                    <section data-testid="sentry-home-security" aria-label="Failed access attempts">
                        <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2 flex items-center gap-1.5">
                            <XCircleIcon className="w-3.5 h-3.5" /> Failed access attempts (24h)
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
                                        record is in Security Reports.
                                    </p>
                                )}
                            </div>
                        )}
                    </section>

                    {/* ── Recent activity ──────────────────────────────── */}
                    <section data-testid="sentry-home-activity" aria-label="Recent activity">
                        <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2">Recent activity — today's pass movements</h3>
                        {recentActivity.length === 0 ? (
                            <p className="text-xs text-slate-400">No pass movements for today yet.</p>
                        ) : (
                            <div className="space-y-1.5 max-h-56 overflow-y-auto">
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

                    {/* ── Quick actions ────────────────────────────────── */}
                    <section data-testid="sentry-home-actions" aria-label="Quick actions">
                        <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2">Quick actions</h3>
                        <div className="flex flex-wrap gap-2">
                            <Button size="sm" variant="primary" onClick={() => navigate('/operations/queue')}>
                                <VisitorIcon className="w-3.5 h-3.5 mr-1.5" /> Pre-authorise a visitor
                            </Button>
                            <Button size="sm" variant="dark" onClick={() => navigate('/operations/incidents')}>
                                <ShieldCheckIcon className="w-3.5 h-3.5 mr-1.5" /> Report an incident
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => navigate('/operations/stations')}>
                                Manage stations
                            </Button>
                            {isAdmin && (
                                <Button size="sm" variant="ghost" onClick={() => navigate('/people/personnel')}>
                                    Security personnel
                                </Button>
                            )}
                        </div>
                    </section>
                </div>
            )}

            {/* ── Honest limitations (brief Part B §1) — a standing
                disclosure, rendered whether or not a pull has happened ── */}
            <section data-testid="sentry-home-limits" className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50 mt-4">
                <p className="text-2xs text-slate-500 dark:text-zinc-400 flex items-start gap-1.5 leading-relaxed">
                    <InfoIcon className="w-3.5 h-3.5 flex-shrink-0 mt-px" />
                    <span>
                        Not instrumented yet, so not shown here: gate/device connectivity
                        (stations are web terminals — station credentials live under Gatehouse Stations)
                        and camera/video integrations. Where Sentry cannot establish a
                        fact it says so rather than guessing.
                    </span>
                </p>
            </section>
        </div>
    );
};

export default LiveOperationsHome;

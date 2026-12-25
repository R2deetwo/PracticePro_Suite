/**
 * SentryPlanUsagePanel — the organisation's plan & usage surface (Phase 3,
 * S-ARCH-2/3 "usage visibility").
 * ═════════════════════════════════════════════════════════════════════════
 *
 * A compact, read-only panel for the /sentry/admin console: what the
 * organisation consumes vs the tier it holds, backed ENTIRELY by the
 * server-authoritative usage query (api.sentryPlanBilling.getSentryPlanUsage
 * — the same counters the creation gate enforces, so visibility can never
 * drift from enforcement). The panel renders:
 *   • the resolved entitlement source (plan > add-on > trial > founder) and
 *     the active tier's name + period state (renewal window, cancel-at-
 *     period-end, founder-permanent, dunning);
 *   • the four usage counters vs their caps (facilities, gatehouse stations,
 *     staff accounts, units) as meters — a null cap reads "unlimited";
 *   • the DOWNGRADE FLAGS (blob.overLimit) — dimensions over a downgraded
 *     tier's caps, surfaced honestly: records keep working, new creations
 *     pause until capacity is restored;
 *   • the gate-log retention ceiling vs each estate's configured window.
 *
 * PUBLICATION RULE (S-DEC-2): nothing commercial is rendered — no prices,
 * no "Sentry <Tier>" marketing names, no catalogue import. The tier facts
 * arrive from the usage query's payload (internal truth, published: false).
 */
import React from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { Badge, Skeleton, SkeletonText } from '../ui';
import { useAuth } from '../../contexts/AuthContext';

const fmtDate = (v?: string | number | null) =>
    v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

interface UsageVsCap {
    used: number;
    cap: number | null;
}

interface PlanUsagePayload {
    source: 'plan' | 'addon' | 'trial' | 'founder' | 'none';
    published: false;
    plan: string | null;
    tier: {
        id: string;
        name: string;
        billingInterval: string;
        dimensions: Record<string, number | null>;
        flags: Record<string, boolean>;
    } | null;
    usage: Record<'estates' | 'gates' | 'staffAccounts' | 'units', UsageVsCap>;
    overLimit: Record<string, number> | null;
    permanent: boolean;
    periodEndsAt: number | null;
    withinRenewalWindow: boolean;
    cancelled: boolean;
    dunningStage: string | null;
    nextBillingDate: string | null;
    retention: {
        tierMaxDays: number | null;
        estates: Array<{ propertyId: string; estateName: string | null; logRetentionDays: number | null }>;
    };
    addon: { status: string | null } | null;
}

const CAP_ROWS: Array<{ key: 'estates' | 'gates' | 'staffAccounts' | 'units'; label: string }> = [
    { key: 'estates', label: 'Facilities' },
    { key: 'gates', label: 'Gatehouse stations' },
    { key: 'staffAccounts', label: 'Staff accounts' },
    { key: 'units', label: 'Units on the roster' },
];

const CAP_LABEL_OF: Record<string, string> = {
    estates: 'facility',
    gates: 'gatehouse station',
    staffAccounts: 'staff account',
    units: 'unit on the roster',
};

/** Usage-vs-cap meter (null cap = unlimited — never rendered as a bar). */
const UsageMeter: React.FC<{ label: string; row: UsageVsCap; over: boolean }> = ({ label, row, over }) => {
    const pct = row.cap && row.cap > 0 ? Math.min(100, Math.round((row.used / row.cap) * 100)) : 0;
    return (
        <div>
            <div className="flex items-baseline justify-between gap-2 mb-1">
                <span className="text-xs font-semibold text-slate-600">{label}</span>
                <span className={`text-xs font-bold tabular-nums ${over ? 'text-status-danger' : 'text-slate-500'}`}>
                    {row.used.toLocaleString()} / {row.cap === null ? 'unlimited' : row.cap.toLocaleString()}
                </span>
            </div>
            {row.cap === null ? (
                <div className="h-1.5 rounded-full bg-slate-100" aria-hidden="true" />
            ) : (
                <div
                    className="h-1.5 rounded-full bg-slate-100 overflow-hidden"
                    role="progressbar"
                    aria-label={`${label}: ${row.used} of ${row.cap}`}
                    aria-valuenow={row.used}
                    aria-valuemin={0}
                    aria-valuemax={row.cap ?? undefined}
                >
                    <div
                        className={`h-full rounded-full transition-colors ${over ? 'bg-status-danger' : pct >= 90 ? 'bg-status-warning' : 'bg-status-success'}`}
                        style={{ width: `${pct}%` }}
                    />
                </div>
            )}
        </div>
    );
};

export const SentryPlanUsagePanel: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const usage = useQuery(
        api.sentryPlanBilling.getSentryPlanUsage,
        firmId ? { firmId, userEmail, sessionToken } : 'skip',
    ) as PlanUsagePayload | undefined;

    if (!firmId) return null;

    // Loading state — the query is in flight (or Convex is reconnecting).
    if (usage === undefined) {
        return (
            <div className="space-y-3" aria-busy="true" aria-label="Loading plan usage">
                <Skeleton className="h-5 w-44" />
                <SkeletonText lines={3} />
            </div>
        );
    }

    // Empty state — no entitlement of any class. Honest, nothing is sold
    // here (the publication rule: the catalogue never reaches a surface).
    if (!usage || usage.source === 'none') {
        return (
            <div
                className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500"
                data-testid="sentry-plan-usage-empty"
            >
                <p className="font-semibold text-slate-600">No standalone Sentry plan</p>
                <p className="mt-0.5 leading-relaxed">
                    This organisation is not on a standalone plan, the visitor-management add-on, or a
                    trial right now — so there is no usage envelope to report.
                </p>
            </div>
        );
    }

    const overLimit = usage.overLimit && Object.keys(usage.overLimit).length > 0 ? usage.overLimit : null;
    const overKey = (key: string) => !!(overLimit && overLimit[key] > 0);
    const retentionCeiling = usage.retention?.tierMaxDays ?? null;
    const estatesOverRetention = (usage.retention?.estates ?? []).filter(
        (e) => retentionCeiling !== null && typeof e.logRetentionDays === 'number' && e.logRetentionDays > retentionCeiling,
    );

    return (
        <div className="space-y-4" data-testid="sentry-plan-usage-panel">
            {/* ── Plan identity + lifecycle state ─────────────────────── */}
            <div className="flex flex-wrap items-center gap-2">
                <Badge tone="info" data-testid="sentry-plan-usage-plan">
                    {usage.source === 'plan' && usage.plan ? `${usage.plan} plan` : usage.source === 'addon' ? 'Visitor-management add-on' : usage.source === 'trial' ? 'Trial' : 'Founder-managed'}
                </Badge>
                {usage.cancelled && <Badge tone="warning">Cancels at period end</Badge>}
                {usage.permanent && <Badge tone="neutral">Founder-managed — no renewal</Badge>}
                {usage.withinRenewalWindow && <Badge tone="info">Renewal window open</Badge>}
                {usage.dunningStage && <Badge tone="danger">Dunning: {usage.dunningStage}</Badge>}
                <span className="text-2xs text-slate-400 ml-auto">
                    {usage.source === 'plan'
                        ? usage.permanent
                            ? 'No period — never lapses'
                            : `Period ends ${fmtDate(usage.periodEndsAt)}`
                        : `Entitlement source: ${usage.source}`}
                </span>
            </div>

            {/* ── Usage vs the tier caps ──────────────────────────────── */}
            {!usage?.usage ? (
                <p className="text-2xs text-slate-400 dark:text-zinc-500">Usage is loading…</p>
            ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3" data-testid="sentry-plan-usage-meters">
                {CAP_ROWS.map(({ key, label }) => (
                    <UsageMeter key={key} label={label} row={usage.usage[key]} over={overKey(key)} />
                ))}
            </div>
            )}

            {/* ── Downgrade flags — prospective-only enforcement notice ── */}
            {overLimit && (
                <div
                    className="rounded-lg border border-status-warning/30 bg-status-warning/5 px-3 py-2.5"
                    data-testid="sentry-plan-usage-overlimit"
                >
                    <p className="text-xs font-bold text-status-warning">Over the current plan's caps</p>
                    <p className="text-2xs text-slate-600 mt-0.5 leading-relaxed">
                        {Object.entries(overLimit)
                            .map(([k, n]) => `${n} ${CAP_LABEL_OF[k] ?? k}${n === 1 ? '' : 's'} over the cap`)
                            .join(', ')}
                        {' '}keep working — nothing was deleted; new creations past the caps pause until capacity is added.
                    </p>
                </div>
            )}

            {/* ── Gate-log retention vs the tier ceiling ──────────────── */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-slate-500">
                <span>
                    Gate-log retention:{' '}
                    <strong className="text-slate-600">
                        {retentionCeiling === null ? 'no tier ceiling' : `up to ${retentionCeiling} days`}
                    </strong>
                </span>
                {estatesOverRetention.length > 0 && (
                    <Badge tone="warning" size="xs">
                        {estatesOverRetention.length} estate{estatesOverRetention.length === 1 ? '' : 's'} configured beyond the ceiling
                    </Badge>
                )}
            </div>
        </div>
    );
};

export default SentryPlanUsagePanel;

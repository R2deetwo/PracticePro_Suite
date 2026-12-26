/**
 * IntegrationsView — ADMINISTRATION · Integrations.
 *
 * The integration posture AS BUILT (owner brief: "Do not create fabricated
 * integrations"). Sentry's real integration surfaces today:
 *
 *   • ATRIUM — the ONLY product-level integration (owner brief, non-negotiable):
 *     estates imported from an Atrium-linked firm share the same organisation;
 *     tenancy context (externalUnitId / externalResidentId) enriches gate
 *     events when the firm is Atrium-linked. There is NO Sentry–VEGA
 *     integration anywhere in the product — by owner decision.
 *   • EXTERNAL SYNC — per-estate inbound webhook (POST /sentry/sync, HMAC
 *     X-Sentry-Sync-Signature-256 with the estate's own 256-bit secret) and
 *     outbound gate-event webhook (check-in/out POSTs, signed, best-effort).
 *   • WHATSAPP — visitor passes and resident arrival notices ride the
 *     visitor-management WhatsApp flow (the Chakra inbound webhook).
 *   • EMAIL — gatehouse shift credentials and CSO notices ride the PracticePro
 *     mail pipeline (Woosh gatehouse identities).
 *
 * Configuration itself (rotate/reveal secrets, set the outbound URL) lives in
 * Sites and Estates — this view reports posture per estate and states plainly
 * what does NOT exist (no hardware, no camera, no third-party alarm panel).
 */
import React, { useMemo } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

import { useAuth } from '../../contexts/AuthContext';
import { useSentryNav } from '../navContext';
import { Button } from '../../components/ui';
import { SkeletonList } from '../../components/ui/Skeleton';
import { InfoIcon } from '../../constants';

export const IntegrationsView: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const { navigate } = useSentryNav();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const settings = useQuery(
        api.sentryPortal.getSentryEstateSettingsAdmin,
        firmId && sessionToken ? { firmId, userEmail, sessionToken } : 'skip',
    ) as any[] | undefined;

    const counts = useMemo(() => {
        const rows = settings ?? [];
        return {
            estates: rows.length,
            inbound: rows.filter((r) => r.hasInboundSyncSecret).length,
            outboundUrl: rows.filter((r) => r.outboundWebhookUrl).length,
            outboundSecret: rows.filter((r) => r.hasOutboundWebhookSecret).length,
        };
    }, [settings]);

    return (
        <div data-testid="sentry-integrations">
            <p className="text-xs text-slate-500 dark:text-zinc-400 mb-4 leading-relaxed">
                The integration posture as actually built — nothing here is aspirational.
                Secrets are never displayed on this page; rotation and reveal live in
                Sites and Estates, per estate.
            </p>

            {/* ── Atrium — the only product-level integration ──────────── */}
            <section aria-label="Atrium integration" className="mb-5 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-900/10 border border-emerald-200 dark:border-emerald-900" data-testid="sentry-integrations-atrium">
                <h3 className="text-xs font-bold text-emerald-900 dark:text-emerald-300 mb-1">ATRIUM — the only product-level integration</h3>
                <p className="text-2xs text-emerald-800/90 dark:text-emerald-400/90 leading-relaxed">
                    Estates from an Atrium-linked organisation share tenancy context
                    (unit and resident references enrich gate events). There is no Sentry–VEGA
                    integration — by owner decision this product never integrates with the
                    legal workspace.
                </p>
            </section>

            {/* ── External sync posture ────────────────────────────────── */}
            <section aria-label="External sync posture" className="mb-5">
                <h3 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-2">External sync — per estate</h3>
                {settings === undefined ? (
                    <SkeletonList count={3} />
                ) : settings.length === 0 ? (
                    <p className="text-xs text-slate-400">No estates configured yet.</p>
                ) : (
                    <>
                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mb-2" data-testid="sentry-integrations-summary">
                            {counts.estates} estate{counts.estates === 1 ? '' : 's'} · {counts.inbound} with an inbound sync secret · {counts.outboundUrl} with an outbound webhook URL · {counts.outboundSecret} with an outbound signing secret
                        </p>
                        <div className="space-y-1.5" data-testid="sentry-integrations-estates">
                            {settings.map((r) => (
                                <div key={r.propertyId} className="py-2.5 px-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50">
                                    <p className="text-sm font-bold text-slate-900 dark:text-white">{r.estateName || 'Estate'}</p>
                                    <div className="flex flex-wrap gap-1.5 mt-1">
                                        <span className={`text-3xs px-2 py-0.5 rounded-full font-bold ${r.hasInboundSyncSecret ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'}`}>
                                            inbound secret: {r.hasInboundSyncSecret ? 'configured' : 'not set (webhook refused)'}
                                        </span>
                                        <span className={`text-3xs px-2 py-0.5 rounded-full font-bold ${r.outboundWebhookUrl ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' : 'bg-slate-100 text-slate-500 dark:bg-zinc-700 dark:text-zinc-400'}`}>
                                            outbound webhook: {r.outboundWebhookUrl ? 'configured' : 'not set (delivery skipped)'}
                                        </span>
                                        <span className={`text-3xs px-2 py-0.5 rounded-full font-bold ${r.hasOutboundWebhookSecret ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'}`}>
                                            outbound signing: {r.hasOutboundWebhookSecret ? 'configured' : 'not set'}
                                        </span>
                                        <span className="text-3xs px-2 py-0.5 rounded-full font-bold bg-slate-100 text-slate-500 dark:bg-zinc-700 dark:text-zinc-400">
                                            gate log retention: {r.logRetentionDays ?? 90} days
                                        </span>
                                    </div>
                                    {r.outboundWebhookUrl && (
                                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-1 font-mono break-all">{r.outboundWebhookUrl}</p>
                                    )}
                                </div>
                            ))}
                        </div>
                        <div className="mt-3">
                            <Button size="sm" variant="outline" onClick={() => navigate('/administration/estates')}>
                                Manage estates, CSO rotation and sync credentials
                            </Button>
                        </div>
                    </>
                )}
            </section>

            {/* ── Honest "not integrated" ledger ───────────────────────── */}
            <section aria-label="What is not integrated" className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50">
                <p className="text-2xs text-slate-500 dark:text-zinc-400 flex items-start gap-1.5 leading-relaxed">
                    <InfoIcon className="w-3.5 h-3.5 flex-shrink-0 mt-px" />
                    <span>
                        Not integrated (stated, not faked): access-control hardware, cameras or
                        video analytics, third-party alarm panels, and any VEGA product surface.
                        WhatsApp visitor notices and the PracticePro mail pipeline (gatehouse
                        shift credentials) are part of the visitor-management core, not external
                        integrations to configure here.
                    </span>
                </p>
            </section>
        </div>
    );
};

export default IntegrationsView;

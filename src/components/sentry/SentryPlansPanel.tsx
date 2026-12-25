/**
 * SentryPlansPanel — the organisation's PLANS & BILLING surface (Phase 4,
 * 2026-12-20 — audit §14-PH4 "working trial/subscribe/demo routes").
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The self-serve commercial surface of the standalone Sentry product. It is
 * the answer to the stale "no self-service subscription yet" copy the audit
 * found (§5): a prospect registers on the landing page, the 30-day trial is
 * already active, and when they are ready they subscribe HERE — in-app, at the
 * catalogue price, without a sales call.
 *
 * WHAT IT RENDERS
 *   • the organisation's current entitlement state (source: plan / trial /
 *     add-on / founder; period end; cancel-at-period-end) — from the
 *     server-authoritative usage query (api.sentryPlanBilling.getSentryPlanUsage);
 *   • every published catalogue tier with its price and dimensions — READ
 *     from convex/sentryTiers.ts (src/constants/sentryPlans.ts), never a
 *     literal in this file;
 *   • the correct commercial action per tier relative to the current plan:
 *       - no plan yet (trial)        → Subscribe (Paystack, verified server-side)
 *       - higher tier than current   → Upgrade (PAID — Phase 5 financial
 *                                     integrity: the free changeSentryPlan
 *                                     control refuses upgrades, so a higher
 *                                     tier can only be reached through a
 *                                     verified payment)
 *       - lower tier than current    → Change plan (free, immediate, with
 *                                     prospective over-limit flags)
 *       - the current tier           → Current plan (no action)
 *   • cancel at period end (cancelSentryPlan) — history preserved, nothing
 *     deleted, reactivation is a purchase.
 *
 * PAYMENT INTEGRITY: the Paystack popup is only a convenience. The server
 * verifies the reference against Paystack and the amount against the
 * CATALOGUE price (purchaseSentryPlanWithPayment), so a tampered popup can
 * never activate a plan it did not pay for.
 *
 * ANNUAL: there is no annual price anywhere in this panel — Sentry is
 * monthly-only (S-DEC-5) until annual unit economics are measured.
 */
import React from 'react';
import { useAction, useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { Button } from '../ui';
import {
    SENTRY_PUBLISHED_TIERS,
    sentryTierForPlan,
    sentryTierRank,
    formatSentryNgn,
} from '../../constants/sentryPlans';

const fmtDate = (v?: number | string | null) =>
    v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

/** Short dimension line under a plan name — read from the catalogue. */
function dimensionLine(tier: (typeof SENTRY_PUBLISHED_TIERS)[number]): string {
    const d = tier.dimensions;
    return `${d.estates} facilit${d.estates === 1 ? 'y' : 'ies'} · ${d.gates} gate${d.gates === 1 ? '' : 's'} · up to ${d.units} units · ${d.retentionDays}-day gate log`;
}

export const SentryPlansPanel: React.FC = () => {
    const { currentUser, bearerToken } = useAuth();
    const { addToast } = useUI();
    const firmId = currentUser?.firmId || '';
    const userEmail = currentUser?.email;
    const sessionToken = bearerToken ?? undefined;

    const usage = useQuery(
        api.sentryPlanBilling.getSentryPlanUsage,
        firmId && userEmail ? { firmId, userEmail, sessionToken } : 'skip',
    ) as any;

    const changePlan = useMutation(api.sentryPlanBilling.changeSentryPlan);
    const cancelPlan = useMutation(api.sentryPlanBilling.cancelSentryPlan);
    const purchasePlan = useAction(api.sentryPlanBilling.purchaseSentryPlanWithPayment);
    const [busy, setBusy] = React.useState<string | null>(null);

    const currentPlanName: string | null = usage?.source === 'plan' ? usage?.plan : null;
    const currentRank = currentPlanName ? sentryTierRank(currentPlanName) : -1;

    /** Paystack inline → server-verified plan purchase. */
    const purchase = async (plan: string) => {
        const tier = sentryTierForPlan(plan);
        if (!tier || tier.priceNgn === null) return;
        setBusy(plan);
        try {
            const PAYSTACK_PUBLIC_KEY = (import.meta as any).env?.VITE_PAYSTACK_PUBLIC_KEY || '';
            // SENTRYPLAN-{plan}-{epochMs} — the shape the webhook settlement
            // parses (settleSentryPlanPaymentWebhook).
            const reference = `SENTRYPLAN-${plan}-${Date.now()}`;
            if (!PAYSTACK_PUBLIC_KEY || PAYSTACK_PUBLIC_KEY.startsWith('pk_test_xxx')) {
                addToast('Online payment is not configured on this deployment. Contact support to arrange payment.', { type: 'warning', duration: 9000 });
                return;
            }
            if (!(window as any).PaystackPop) {
                const script = document.createElement('script');
                script.src = 'https://js.paystack.co/v1/inline.js';
                document.body.appendChild(script);
                await new Promise<void>((resolve) => {
                    script.onload = () => resolve();
                    script.onerror = () => resolve();
                });
            }
            if (!(window as any).PaystackPop) {
                addToast('Failed to load payment gateway. Please try again.', { type: 'error' });
                return;
            }
            const handler = (window as any).PaystackPop.setup({
                key: PAYSTACK_PUBLIC_KEY,
                email: currentUser?.email || '',
                amount: Math.round(tier.priceNgn * 100),
                currency: 'NGN',
                ref: reference,
                metadata: {
                    custom_fields: [
                        { display_name: 'Sentry plan', variable_name: 'plan', value: tier.name },
                        { display_name: 'Organisation', variable_name: 'firm', value: firmId },
                    ],
                },
                callback: async (response: any) => {
                    // The popup is only a convenience: the server verifies the
                    // reference with Paystack and the amount against the
                    // CATALOGUE price before any entitlement moves.
                    try {
                        const result: any = await purchasePlan({
                            plan,
                            paymentReference: response?.reference || reference,
                            sessionToken,
                        });
                        if (result?.alreadyActive) {
                            addToast('Payment verified — this plan is already active on your organisation.', { type: 'success', duration: 6000 });
                        } else {
                            addToast(`Payment verified — the ${plan} plan is now active.`, { type: 'success', duration: 6000 });
                        }
                    } catch (e: any) {
                        addToast(e?.message || 'Payment succeeded but activation failed. Contact support with your payment reference.', { type: 'error', duration: 12000 });
                    }
                },
                onClose: () => {
                    addToast('Payment cancelled.', { type: 'info' });
                },
            });
            handler.openIframe();
        } finally {
            setBusy(null);
        }
    };

    const change = async (plan: string) => {
        if (!firmId) return;
        setBusy(plan);
        try {
            const res: any = await changePlan({ firmId, plan, userEmail, sessionToken });
            if (res?.overLimit && Object.keys(res.overLimit).length) {
                addToast(`Moved to the ${plan} plan. ${Object.entries(res.overLimit as Record<string, number>).map(([k, v]) => `${v} ${k} over the new cap`).join(', ')} keep working — new creations pause until capacity is added.`, { type: 'warning', duration: 12000 });
            } else {
                addToast(`Moved to the ${plan} plan.`, { type: 'success' });
            }
        } catch (e: any) {
            addToast(e?.message || 'Could not change the plan.', { type: 'error', duration: 9000 });
        } finally {
            setBusy(null);
        }
    };

    const cancel = async () => {
        if (!firmId) return;
        if (!window.confirm('Cancel the Sentry plan at period end? The plan stays active until the period ends and will not renew. Nothing is deleted.')) return;
        setBusy('cancel');
        try {
            await cancelPlan({ firmId, userEmail, sessionToken });
            addToast('Plan cancels at period end — nothing is deleted, and you can renew any time.', { type: 'info', duration: 9000 });
        } catch (e: any) {
            addToast(e?.message || 'Could not cancel the plan.', { type: 'error', duration: 9000 });
        } finally {
            setBusy(null);
        }
    };

    if (!firmId) return null;

    const trial = usage?.trial || null;
    const trialEndsLabel = trial?.trialEndsAt
        ? new Date(trial.trialEndsAt).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        : null;
    const scrollToPlans = () => {
        const el = document.getElementById('sentry-admin-plans-grid');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    return (
        <div className="space-y-6">
            {/* ── TRIAL COUNTDOWN (2026-12-24, brief §7) ──────────────────
                NON-BLOCKING: a quiet banner under Plans & billing — never
                a modal, never an obstruction. Trial active · days
                remaining · the EXACT expiry date · the subscribe action.
                Server time is the authority (the dates arrive resolved
                from getSentryPlanUsage); this UI never recomputes them. */}
            {trial?.status === 'trial' && trial.trialEndsAt && (
                <div
                    className="rounded-2xl border border-slate-900/10 bg-slate-950 text-white p-4 sm:p-5"
                    data-testid="sentry-trial-countdown"
                >
                    <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
                        <div className="flex-1 min-w-0">
                            <p className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-1">
                                Trial active
                            </p>
                            <p className="text-sm font-bold leading-snug">
                                <span data-testid="sentry-trial-days">{trial.daysRemaining ?? 0}</span>
                                {trial.daysRemaining === 1 ? ' day' : ' days'} remaining
                                <span className="font-normal text-slate-300"> — your 30-day Sentry trial ends on {trialEndsLabel}.</span>
                            </p>
                            <p className="text-2xs text-slate-400 mt-1">
                                Every feature is available during the trial. Subscribe any time below to keep Sentry after it ends — nothing is deleted.
                            </p>
                        </div>
                        <Button variant="secondary" size="sm" onClick={scrollToPlans} className="shrink-0 !bg-white !text-slate-900 hover:!bg-slate-200">
                            View plans
                        </Button>
                    </div>
                </div>
            )}

            {/* CURRENT STATE */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
                <p className="font-mono text-2xs uppercase tracking-widest text-slate-400 mb-2">Current plan</p>
                {!usage ? (
                    <p className="text-sm text-slate-500">Loading plan state…</p>
                ) : currentPlanName ? (
                    <>
                        <h3 className="font-display text-xl font-bold text-slate-900">{currentPlanName}</h3>
                        <p className="text-sm text-slate-600 mt-1">
                            {usage.permanent
                                ? 'Assigned by the platform — no expiry.'
                                : usage.cancelled
                                    ? `Cancels at period end${usage.periodEndsAt ? ` (${fmtDate(usage.periodEndsAt)})` : ''} — it will not renew.`
                                    : `Active${usage.periodEndsAt ? ` until ${fmtDate(usage.periodEndsAt)}` : ''}.`}
                            {usage.overLimit && Object.keys(usage.overLimit).length > 0
                                ? ` ${Object.entries(usage.overLimit as Record<string, number>).map(([k, v]) => `${v} ${k} over the tier cap`).join(', ')} keep working — new creations past the caps pause.`
                                : ''}
                        </p>
                        {!usage.cancelled && !usage.permanent && (
                            <div className="mt-4">
                                <Button variant="ghost" size="sm" onClick={cancel} disabled={busy === 'cancel'} className="text-rose-600 hover:text-rose-700">
                                    Cancel at period end
                                </Button>
                            </div>
                        )}
                    </>
                ) : (
                    <>
                        <h3 className="font-display text-xl font-bold text-slate-900">Trial</h3>
                        <p className="text-sm text-slate-600 mt-1">
                            {usage.source === 'trial'
                                ? 'Your 30-day trial is running — no card has been taken. Subscribe below to keep Sentry after the trial ends.'
                                : 'No plan yet — choose a plan below. Every plan includes pre-authorisation, gatehouse verification, the gate log and the SentryPass portal.'}
                        </p>
                    </>
                )}
            </div>

            {/* PLANS */}
            <div id="sentry-admin-plans-grid">
                <h3 className="font-display text-lg font-bold text-slate-900 mb-1">Plans</h3>
                <p className="text-sm text-slate-600 mb-5">
                    Prices are monthly, enforced server-side, and identical to the published price list.
                    An upgrade keeps the time you have already paid for: the higher limits apply immediately
                    and the period extends by 30 days from its current end.
                </p>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {SENTRY_PUBLISHED_TIERS.map((tier) => {
                        const isCurrent = currentPlanName === tier.name;
                        const isUpgrade = currentRank > -1 && sentryTierRank(tier.name) > currentRank;
                        const isDowngrade = currentRank > -1 && sentryTierRank(tier.name) < currentRank;
                        return (
                            <div
                                key={tier.id}
                                className={`rounded-2xl border p-5 flex flex-col ${isCurrent ? 'border-slate-900 bg-slate-50/70' : 'border-slate-200 bg-white'}`}
                            >
                                <h4 className="font-semibold text-slate-900">{tier.name}</h4>
                                <p className="font-mono nums-tabular text-2xl font-bold text-slate-900 mt-1">
                                    {formatSentryNgn(tier.priceNgn as number)}
                                    <span className="text-xs font-normal text-slate-500">/mo</span>
                                </p>
                                <p className="text-xs text-slate-500 mt-2 mb-4">{dimensionLine(tier)}</p>
                                {isCurrent ? (
                                    <p className="mt-auto text-center text-xs font-bold uppercase tracking-wider text-slate-500">Current plan</p>
                                ) : isDowngrade ? (
                                    <Button variant="outline" size="sm" className="mt-auto" onClick={() => change(tier.name)} disabled={busy === tier.name}>
                                        {busy === tier.name ? 'Changing…' : 'Change to this plan'}
                                    </Button>
                                ) : (
                                    <Button variant="dark" size="sm" className="mt-auto" onClick={() => purchase(tier.name)} disabled={busy === tier.name}>
                                        {busy === tier.name
                                            ? 'Connecting…'
                                            : isUpgrade ? `Upgrade — ${formatSentryNgn(tier.priceNgn as number)}/mo` : 'Subscribe'}
                                    </Button>
                                )}
                            </div>
                        );
                    })}
                </div>
                <p className="text-xs text-slate-500 mt-4">
                    Enterprise is custom-quoted — contact the PracticePro team. No annual plan exists yet, so
                    no annual price or annual discount is offered.
                </p>
            </div>
        </div>
    );
};

export default SentryPlansPanel;

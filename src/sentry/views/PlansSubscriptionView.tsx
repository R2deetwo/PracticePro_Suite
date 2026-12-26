/**
 * PlansSubscriptionView — ADMINISTRATION · Plans and Subscription.
 *
 * Composition of the two implemented commercial surfaces: the self-serve
 * plan tiers/billing (SentryPlansPanel, Phase 4) and the usage-vs-caps
 * view (SentryPlanUsagePanel, Phase 3). Reused verbatim — their own tests
 * and the billing backend are unchanged; this view only composes them
 * under one heading.
 */
import React from 'react';
import { SentryPlansPanel } from '../../components/sentry/SentryPlansPanel';
import { SentryPlanUsagePanel } from '../../components/sentry/SentryPlanUsagePanel';

export const PlansSubscriptionView: React.FC = () => (
    <div className="space-y-6" data-testid="sentry-plans-subscription">
        <section aria-label="Plans and billing">
            <SentryPlansPanel />
        </section>
        <section aria-label="Plan usage">
            <SentryPlanUsagePanel />
        </section>
    </div>
);

export default PlansSubscriptionView;

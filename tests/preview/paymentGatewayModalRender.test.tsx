/**
 * paymentGatewayModalRender.test.tsx — founder payment account workstream
 * (2026-12-16). Renders the REAL PaymentGatewayModal to static markup with
 * convex/react + the two context hooks mocked, and asserts the checkout
 * behaviour the workstream promised:
 *
 *  1. Configured platform account  → transfer card + founder-set billing
 *     notes + USD chip; the "I've Made Payment" confirmation path is offered
 *     when subscriptionContext is present (no dead end).
 *  2. NOT configured, payer view    → honest "Payment account not
 *     configured" notice with the support-email fallback; NO founder form.
 *  3. NOT configured, founder view  → the same notice, but with an INLINE
 *     role-gated quick-configure form (bank / NUBAN / account name /
 *     currency / notes + save) — "configure it right away" instead of an
 *     email loop. Saving flips the reactive query and lifts the block.
 *
 * Run: npx vitest run tests/preview/paymentGatewayModalRender.test.tsx
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
// CENTRAL EMAIL ARCHITECTURE (2026-12-22): assertions are registry-driven.
import { billingAddress } from '../../src/config/functionalContacts';

// ── Mutable auth state — each test points the role at payer or founder. ──
// (vitest hoists vi.mock factories; `mock`-prefixed vars are referenceable.)
const mockAuthState = {
    currentUser: { id: 'u-payer', firmId: 'firm_1', email: 'payer@example.com', name: 'Payer', role: 'Admin' },
    bearerToken: 'tok',
};

vi.mock('../../src/contexts/AuthContext', () => ({
    useAuth: () => mockAuthState,
}));

vi.mock('../../src/contexts/CoreContext', () => ({
    useCoreState: () => ({ coreState: { firmDetails: null } }),
}));

// Two queries mount in the modal: isPaystackActive (args {}) and, when
// forcePracticeProAccount, getOrgPayoutDetails (args { sessionToken }).
// Route on the ARGS shape — Convex refs are opaque proxies.
let mockPayoutConfig: Record<string, any> | null | undefined = null;

vi.mock('convex/react', () => ({
    useQuery: (_ref: unknown, args: any) => {
        if (args && 'sessionToken' in args) return mockPayoutConfig;
        return { active: false }; // paystack rail offline → bank transfer path
    },
    useMutation: () => vi.fn(async () => ({ success: true })),
    useAction: () => vi.fn(async () => ({ authorizationUrl: null })),
}));

import PaymentGatewayModal from '../../src/components/modals/PaymentGatewayModal';

const baseProps = {
    // Commercial reset 2026-12-22: Atrium Pro's annual catalogue price.
    amount: 1950000,
    email: 'payer@example.com',
    title: 'Confirm Plan — Pro',
    description: 'Annual subscription — Ade & Partners',
    onSuccess: () => undefined,
    onClose: () => undefined,
    forcePracticeProAccount: true as const,
    subscriptionContext: {
        requestedPlan: 'Pro',
        billingInterval: 'annual' as const,
        firmId: 'firm_1',
    },
};

const CONFIGURED = {
    corporateName: 'PracticePro Systems Limited',
    bankName: 'Providus Bank',
    accountNumber: '9876543210',
    accountName: 'PracticePro Systems Limited',
    currency: 'USD',
    billingNotes: 'Use your workspace name as the transfer narration.',
    isActive: true,
};

beforeEach(() => {
    mockPayoutConfig = null;
    mockAuthState.currentUser = { id: 'u-payer', firmId: 'firm_1', email: 'payer@example.com', name: 'Payer', role: 'Admin' };
});

describe('PaymentGatewayModal — founder payment account workstream', () => {
    it('configured account → full transfer card, billing notes, USD chip, and a working confirmation path (no dead end)', () => {
        mockPayoutConfig = CONFIGURED;
        const html = renderToStaticMarkup(React.createElement(PaymentGatewayModal, baseProps));

        expect(html).toContain('Transfer to this account');
        expect(html).toContain('Providus Bank');
        expect(html).toContain('9876543210');
        expect(html).toContain('PracticePro Systems Limited');
        // Founder-set context renders verbatim under the details.
        expect(html).toContain('Use your workspace name as the transfer narration.');
        expect(html).toContain('USD account');
        // The honest dead-end notice must NOT appear when configured.
        expect(html).not.toContain('Payment account not configured');
        // Subscription context → real confirmation action offered.
        // (renderToStaticMarkup escapes the apostrophe as &#x27;.)
        expect(html).toContain('Made Payment \u2014 Notify My Legal Team');
        // Confirm is disabled until the payer ticks the checkbox.
        expect(html).toContain('disabled');
    });

    it('not configured, PAYER view → honest notice with the registry billing contact; no founder configuration link', () => {
        mockPayoutConfig = null;
        const html = renderToStaticMarkup(React.createElement(PaymentGatewayModal, baseProps));

        expect(html).toContain('Payment account not configured');
        // 2026-12-22 (central email architecture): the honest notice carries
        // the registry billing contact. The registry's DISPLAY rule (2026-12-22
        // NXDOMAIN correction): a configured override wins; an unprovisioned
        // role renders the REAL operational mailbox — a fictitious
        // `*@practicepro.ng` domain default may NEVER appear on a payer-facing
        // surface (the domain is unregistered; 2026-11-24 owner direction).
        expect(html).toContain(billingAddress());
        expect(html).not.toContain('billing@fixture.example');
        expect(html).not.toContain('Configure receiving account');
        // No transfer card and no confirmation path — nothing fabricates a payment.
        expect(html).not.toContain('Transfer to this account');
        expect(html).not.toContain('Made Payment \u2014 Notify My Legal Team');
    });

    it('not configured, FOUNDER view → inline quick-configure form replaces the email dead end', () => {
        mockPayoutConfig = null;
        mockAuthState.currentUser = { id: 'u-founder', firmId: '', email: 'founder@fixture.example', name: 'Founder', role: 'Founder' };
        const html = renderToStaticMarkup(React.createElement(PaymentGatewayModal, baseProps));

        expect(html).toContain('Payment account not configured');
        expect(html).toContain('Configure receiving account');
        // The form fields are present (labels from ui/ primitives).
        expect(html).toContain('Bank name');
        expect(html).toContain('Account number (NUBAN)');
        expect(html).toContain('Account name');
        expect(html).toContain('Currency');
        expect(html).toContain('Billing notes');
        expect(html).toContain('Save receiving account');
        // The payer-facing email loop is not what the founder needs.
        expect(html).not.toContain(billingAddress());
        expect(html).not.toContain('billing@fixture.example');
    });

    it('paused account (null config) → payer never sees a fake account, currency chip, or notes', () => {
        mockPayoutConfig = null;
        const html = renderToStaticMarkup(React.createElement(PaymentGatewayModal, baseProps));
        expect(html).not.toContain('USD account');
        expect(html).not.toContain('Use your workspace name');
        expect(html).not.toContain('9876543210');
    });
});

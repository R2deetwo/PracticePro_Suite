/**
 * emailRegistry.test.ts — the central email architecture's configuration
 * layer, pinned (2026-12-22 owner brief: "central email architecture and
 * Woosh integration").
 *
 * WHAT IS PINNED HERE:
 *   1. Role resolution — six functional roles, domain default vs env
 *      override, the `configured` flag.
 *   2. Sender identity — BREVO_SENDER_EMAIL wins; the legacy personal
 *      bridge is FLAGGED (legacy: true), never silent.
 *   3. replyToForRole — an UNPROVISIONED alias is never used as a reply-to.
 *   4. Retry policy — bounded attempts, only transient statuses retried.
 *   5. Provider seam — 'brevo' default; EMAIL_PROVIDER=woosh resolves to
 *      the adapter boundary with wooshOutboundReady=false (honest).
 *   6. Woosh mail adapter — no fabricated endpoints: not configured →
 *      not_configured; configured → contract_unavailable; webhooks fail
 *      closed.
 *   7. SERVER ↔ CLIENT REGISTRY DRIFT — convex/emailRegistry.ts and
 *      src/config/functionalContacts.ts must carry identical role tables.
 *      A divergence here means public pages show addresses the server
 *      does not send from — fail CI instead.
 *
 * Run: npx vitest run tests/unit/emailRegistry.test.ts
 */

import { describe, it, expect } from 'vitest';
import {
    FUNCTIONAL_ROLES,
    functionalAddress,
    resolveEmailRegistry,
    senderIdentity,
    ownerNotifyAddress,
    replyToForRole,
    renderableAddress,
    emailProvider,
    EMAIL_RETRY,
    isRetryableDeliveryStatus,
    contactDomain,
    type EnvLike,
} from '../../convex/emailRegistry';
import {
    FUNCTIONAL_ROLES as CLIENT_ROLES,
    functionalContact,
    supportAddress,
    billingAddress,
    dpoAddress,
} from '../../src/config/functionalContacts';
import { sendViaWoosh, verifyWooshWebhook, wooshSenderPlan, WOOSH_MAIL_ADAPTER_VERSION } from '../../convex/wooshMailAdapter';

const DOMAIN = 'practicepro.ng';

describe('emailRegistry — role resolution', () => {
    it('exposes exactly the six functional roles', () => {
        expect(FUNCTIONAL_ROLES.map((r) => r.role).sort()).toEqual(
            ['billing', 'dpo', 'legal', 'noreply', 'security', 'support'].sort(),
        );
    });

    it('resolves unconfigured roles to the domain default with configured=false', () => {
        const a = functionalAddress('support', {});
        expect(a.address).toBe(`support@${DOMAIN}`);
        expect(a.configured).toBe(false);
        expect(a.source).toBe('domain-default');
    });

    it('an env override wins and marks the identity configured', () => {
        const env: EnvLike = { EMAIL_SUPPORT_ADDRESS: 'help@practicepro.ng' };
        const a = functionalAddress('support', env);
        expect(a.address).toBe('help@practicepro.ng');
        expect(a.configured).toBe(true);
        expect(a.source).toBe('env');
    });

    it('EMAIL_CONTACT_DOMAIN re-homes every domain default', () => {
        const env: EnvLike = { EMAIL_CONTACT_DOMAIN: 'staging.practicepro.ng' };
        expect(functionalAddress('billing', env).address).toBe('billing@staging.practicepro.ng');
        expect(contactDomain(env)).toBe('staging.practicepro.ng');
    });

    it('a leading @ in the domain override is normalised away', () => {
        expect(contactDomain({ EMAIL_CONTACT_DOMAIN: '@practicepro.ng' })).toBe('practicepro.ng');
    });

    it('the registry snapshot carries warnings until identities are provisioned', () => {
        const snapshot = resolveEmailRegistry({});
        expect(snapshot.domain).toBe(DOMAIN);
        expect(snapshot.roles).toHaveLength(6);
        expect(snapshot.warnings.length).toBeGreaterThanOrEqual(1);
        expect(snapshot.warnings.some((w) => w.includes('EMAIL_SUPPORT_ADDRESS'))).toBe(true);
    });
});

describe('emailRegistry — sender identity and the legacy bridge', () => {
    it('BREVO_SENDER_EMAIL wins and is not flagged legacy', () => {
        const s = senderIdentity({ BREVO_SENDER_EMAIL: 'no-reply@practicepro.ng' });
        expect(s.email).toBe('no-reply@practicepro.ng');
        expect(s.legacy).toBe(false);
        expect(s.source).toBe('env');
    });

    it('without BREVO_SENDER_EMAIL the legacy bridge keeps delivering — FLAGGED', () => {
        const s = senderIdentity({});
        expect(s.email).toBe('practiceprosystems@gmail.com');
        expect(s.legacy).toBe(true);
        expect(s.source).toBe('legacy');
    });

    it('ownerNotify defaults to the legacy operational inbox; env overrides it', () => {
        expect(ownerNotifyAddress({})).toBe('practiceprosystems@gmail.com');
        expect(ownerNotifyAddress({ EMAIL_OWNER_NOTIFY_ADDRESS: 'ops@practicepro.ng' })).toBe('ops@practicepro.ng');
    });

    it('the registry snapshot flags the legacy bridge as a warning', () => {
        const snapshot = resolveEmailRegistry({});
        expect(snapshot.sender.legacy).toBe(true);
        expect(snapshot.warnings.some((w) => w.includes('BREVO_SENDER_EMAIL'))).toBe(true);
    });
});

describe('emailRegistry — replyTo suppression', () => {
    it('an unprovisioned alias is NEVER used as a reply-to', () => {
        expect(replyToForRole('support', {})).toBeNull();
        expect(replyToForRole('dpo', {})).toBeNull();
    });

    it('a configured identity IS returned as the reply-to', () => {
        const env: EnvLike = { EMAIL_BILLING_ADDRESS: 'accounts@practicepro.ng' };
        expect(replyToForRole('billing', env)).toBe('accounts@practicepro.ng');
    });
});

describe('emailRegistry — renderableAddress (public surfaces never publish a fictitious address)', () => {
    it('a configured override wins', () => {
        expect(renderableAddress('legal', { EMAIL_LEGAL_ADDRESS: 'legal@practicepro.ng' })).toBe('legal@practicepro.ng');
    });

    it('unconfigured roles render the REAL operational mailbox — practicepro.ng is NXDOMAIN', () => {
        // 2026-11-24 owner direction bans fictitious practicepro.ng addresses
        // on contact surfaces; the domain is unregistered (verified 2026-12-22).
        expect(renderableAddress('support', {})).toBe('practiceprosystems@gmail.com');
        expect(renderableAddress('billing', {})).toBe('practiceprosystems@gmail.com');
        expect(renderableAddress('legal', {})).toBe('practiceprosystems@gmail.com');
        expect(renderableAddress('security', {})).toBe('practiceprosystems@gmail.com');
        expect(renderableAddress('dpo', {})).toBe('practiceproindex@gmail.com');
    });
});

describe('emailRegistry — retry policy (pure, shared by every call path)', () => {
    it('is bounded at 3 attempts with two backoff steps', () => {
        expect(EMAIL_RETRY.maxAttempts).toBe(3);
        expect(EMAIL_RETRY.backoffMs).toEqual([500, 2000]);
    });

    it('transient statuses are retryable: 429 and 5xx', () => {
        for (const status of [429, 500, 502, 503, 504]) {
            expect(isRetryableDeliveryStatus(status)).toBe(true);
        }
    });

    it('4xx rejections are NEVER retried', () => {
        for (const status of [400, 401, 402, 403, 404, 422]) {
            expect(isRetryableDeliveryStatus(status)).toBe(false);
        }
    });
});

describe('emailRegistry — provider seam', () => {
    it('defaults to brevo (the live adapter)', () => {
        expect(emailProvider({})).toEqual({ provider: 'brevo', wooshOutboundReady: false });
    });

    it('EMAIL_PROVIDER=woosh resolves to the seam — never claiming outbound readiness', () => {
        expect(emailProvider({ EMAIL_PROVIDER: 'woosh' })).toEqual({ provider: 'woosh', wooshOutboundReady: false });
        expect(emailProvider({ EMAIL_PROVIDER: 'WOOSH' }).provider).toBe('woosh');
    });
});

describe('wooshMailAdapter — the versioned outbound boundary (honest, nothing fabricated)', () => {
    it('carries an adapter version and a full configuration model', async () => {
        const c = await import('../../convex/wooshMailAdapter');
        const cfg = c.wooshMailConfig({ WOOSH_MAIL_ORG_ID: 'org_1', WOOSH_MAIL_API_KEY: 'k_test' });
        expect(cfg.orgId).toBe('org_1');
        expect(cfg.apiKey).toBe('k_test');
        expect(cfg.adapterVersion).toBe(WOOSH_MAIL_ADAPTER_VERSION);
        expect(cfg.timeoutMs).toBe(15000);
    });

    it('unconfigured → not_configured (never a fake success)', async () => {
        const r = await sendViaWoosh(
            { role: 'noreply', to: 'x@example.ng', subject: 's', htmlContent: '<p/>', idempotencyKey: 'k1' },
            {},
        );
        expect(r.status).toBe('not_configured');
        if (r.status === 'not_configured') expect(r.reason).toContain('WOOSH_MAIL_API_KEY');
    });

    it('configured → contract_unavailable until Woosh publishes the send contract', async () => {
        const r = await sendViaWoosh(
            { role: 'noreply', to: 'x@example.ng', subject: 's', htmlContent: '<p/>' },
            { WOOSH_MAIL_ORG_ID: 'org_1', WOOSH_MAIL_API_KEY: 'k_test' },
        );
        expect(r.status).toBe('contract_unavailable');
        if (r.status === 'contract_unavailable') expect(r.reason).toContain('docs/WOOSH_INTEGRATION_CONTRACT.md');
    });

    it('webhook verification FAILS CLOSED at every stage', () => {
        expect(verifyWooshWebhook('body', 'sig', 'ts', {}).verified).toBe(false);
        expect(verifyWooshWebhook('body', 'sig', 'ts', { WOOSH_MAIL_WEBHOOK_SECRET: 's' }).verified).toBe(false);
        expect(
            verifyWooshWebhook('body', 'sig', 'ts', { WOOSH_MAIL_WEBHOOK_SECRET: 's', WOOSH_MAIL_API_VERSION: 'v1' }).verified,
        ).toBe(false);
    });

    it('the sender plan derives from the central registry (one identity table)', () => {
        const plan = wooshSenderPlan({});
        expect(plan.currentSender.email).toBe('practiceprosystems@gmail.com');
        expect(plan.functionalIdentities.map((i) => i.role).sort()).toEqual(
            ['billing', 'dpo', 'legal', 'noreply', 'security', 'support'].sort(),
        );
    });
});

describe('emailRegistry — SERVER ↔ CLIENT registry drift pin', () => {
    it('the client mirror carries the identical role/local/label/purpose table', () => {
        expect(CLIENT_ROLES.map((r) => ({ role: r.role, local: r.local, label: r.label, purpose: r.purpose }))).toEqual(
            FUNCTIONAL_ROLES.map((r) => ({ role: r.role, local: r.local, label: r.label, purpose: r.purpose })),
        );
    });

    it('client display helpers resolve to the RENDERABLE address the server renders', () => {
        // 2026-12-22 NXDOMAIN correction: practicepro.ng is UNREGISTERED, so
        // an unprovisioned role renders the REAL operational mailbox (the
        // flagged legacy bridge) on both sides — never a fictitious
        // domain default on a public surface (2026-11-24 owner direction).
        expect(supportAddress()).toBe(renderableAddress('support', {}));
        expect(billingAddress()).toBe(renderableAddress('billing', {}));
        expect(dpoAddress()).toBe(renderableAddress('dpo', {}));
        expect(supportAddress()).toBe('practiceprosystems@gmail.com');
        expect(dpoAddress()).toBe('practiceproindex@gmail.com');
        for (const role of ['support', 'billing', 'legal', 'security', 'noreply'] as const) {
            expect(functionalContact(role, {}).address).not.toContain('@practicepro.ng');
        }
    });

    it('client build-time overrides behave like server env overrides', () => {
        const env = { VITE_EMAIL_SUPPORT_ADDRESS: 'care@practicepro.ng' };
        expect(functionalContact('support', env)).toEqual({
            role: 'support',
            label: 'Support',
            purpose: FUNCTIONAL_ROLES.find((r) => r.role === 'support')!.purpose,
            address: 'care@practicepro.ng',
            configured: true,
        });
    });
});

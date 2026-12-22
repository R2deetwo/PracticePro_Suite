/**
 * emailRegistry.test.ts — the central email architecture's configuration
 * layer, pinned (2026-12-22 owner brief: "central email architecture and
 * Woosh integration"; 2026-12-23 owner direction: dpdns.org infrastructure
 * correction — practicepro.ng is REJECTED, never a default).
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
 *   8. THE 2026-12-23 DOMAIN CORRECTION — the default contact domain is the
 *      owner's existing `woosh.dpdns.org` infrastructure; NO operational
 *      default resolves to `practicepro.ng`; configured dpdns.org
 *      identities take precedence; unconfigured aliases are never
 *      represented as verified.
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
    DEFAULT_CONTACT_DOMAIN,
    type EnvLike,
} from '../../convex/emailRegistry';
import {
    FUNCTIONAL_ROLES as CLIENT_ROLES,
    functionalContact,
    supportAddress,
    billingAddress,
    dpoAddress,
    DEFAULT_CONTACT_DOMAIN as CLIENT_DEFAULT_DOMAIN,
} from '../../src/config/functionalContacts';
import { sendViaWoosh, verifyWooshWebhook, wooshSenderPlan, WOOSH_MAIL_ADAPTER_VERSION } from '../../convex/wooshMailAdapter';

const DOMAIN = 'woosh.dpdns.org';
const REJECTED_DOMAIN = 'practicepro.ng';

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
        const env: EnvLike = { EMAIL_SUPPORT_ADDRESS: 'help@woosh.dpdns.org' };
        const a = functionalAddress('support', env);
        expect(a.address).toBe('help@woosh.dpdns.org');
        expect(a.configured).toBe(true);
        expect(a.source).toBe('env');
    });

    it('EMAIL_CONTACT_DOMAIN re-homes every domain default', () => {
        const env: EnvLike = { EMAIL_CONTACT_DOMAIN: 'mail.woosh.dpdns.org' };
        expect(functionalAddress('billing', env).address).toBe('billing@mail.woosh.dpdns.org');
        expect(contactDomain(env)).toBe('mail.woosh.dpdns.org');
    });

    it('a leading @ in the domain override is normalised away', () => {
        expect(contactDomain({ EMAIL_CONTACT_DOMAIN: '@woosh.dpdns.org' })).toBe('woosh.dpdns.org');
    });

    it('the registry snapshot carries warnings until identities are provisioned', () => {
        const snapshot = resolveEmailRegistry({});
        expect(snapshot.domain).toBe(DOMAIN);
        expect(snapshot.roles).toHaveLength(6);
        expect(snapshot.warnings.length).toBeGreaterThanOrEqual(1);
        expect(snapshot.warnings.some((w) => w.includes('EMAIL_SUPPORT_ADDRESS'))).toBe(true);
    });

    it('an unprovisioned alias is explicitly NOT described as provisioned in warnings', () => {
        const snapshot = resolveEmailRegistry({});
        const warning = snapshot.warnings.find((w) => w.includes(`support@${DOMAIN}`)) || '';
        expect(warning).toContain('UNPROVISIONED');
        expect(warning.toLowerCase()).toContain('not a verified mailbox');
    });
});

describe('emailRegistry — 2026-12-23 domain correction (dpdns.org infrastructure)', () => {
    it('REGRESSION: the default contact domain is the existing dpdns.org infrastructure', () => {
        expect(DEFAULT_CONTACT_DOMAIN).toBe(DOMAIN);
        expect(contactDomain({})).toBe(DOMAIN);
        expect(contactDomain({})).not.toBe(REJECTED_DOMAIN);
    });

    it('REGRESSION: no operational default resolves to practicepro.ng', () => {
        for (const spec of FUNCTIONAL_ROLES) {
            const a = functionalAddress(spec.role, {});
            expect(a.address).not.toContain(`@${REJECTED_DOMAIN}`);
            expect(a.address).toBe(`${spec.local}@${DOMAIN}`);
        }
        const snapshot = resolveEmailRegistry({});
        expect(snapshot.domain).not.toBe(REJECTED_DOMAIN);
        for (const w of snapshot.warnings) {
            expect(w).not.toContain(REJECTED_DOMAIN);
        }
    });

    it('REGRESSION: an existing configured dpdns.org identity takes precedence', () => {
        const env: EnvLike = {
            EMAIL_SECURITY_ADDRESS: 'sentry@woosh.dpdns.org',
            EMAIL_SUPPORT_ADDRESS: 'support@woosh.dpdns.org',
        };
        const security = functionalAddress('security', env);
        expect(security.address).toBe('sentry@woosh.dpdns.org');
        expect(security.configured).toBe(true);
        expect(security.source).toBe('env');
        // the configured identity wins over the domain default everywhere
        expect(renderableAddress('security', env)).toBe('sentry@woosh.dpdns.org');
        expect(replyToForRole('security', env)).toBe('sentry@woosh.dpdns.org');
    });

    it('REGRESSION: unconfigured aliases are never represented as verified', () => {
        for (const spec of FUNCTIONAL_ROLES) {
            const a = functionalAddress(spec.role, {});
            expect(a.configured).toBe(false);
            expect(a.source).toBe('domain-default');
            // a domain-default address is never returned as a reply-to
            expect(replyToForRole(spec.role, {})).toBeNull();
            // and a public surface never renders it — the real operational
            // mailbox renders instead
            expect(renderableAddress(spec.role, {})).not.toBe(a.address);
        }
    });

    it('REGRESSION: an explicit EMAIL_CONTACT_DOMAIN override is preserved verbatim', () => {
        const env: EnvLike = { EMAIL_CONTACT_DOMAIN: 'mail.woosh.dpdns.org' };
        expect(contactDomain(env)).toBe('mail.woosh.dpdns.org');
        expect(functionalAddress('noreply', env).address).toBe('noreply@mail.woosh.dpdns.org');
    });
});

describe('emailRegistry — sender identity and the legacy bridge', () => {
    it('BREVO_SENDER_EMAIL wins and is not flagged legacy (explicitly configured sender preserved)', () => {
        const s = senderIdentity({ BREVO_SENDER_EMAIL: 'no-reply@woosh.dpdns.org' });
        expect(s.email).toBe('no-reply@woosh.dpdns.org');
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
        expect(ownerNotifyAddress({ EMAIL_OWNER_NOTIFY_ADDRESS: 'sentry@woosh.dpdns.org' })).toBe('sentry@woosh.dpdns.org');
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
        const env: EnvLike = { EMAIL_BILLING_ADDRESS: 'accounts@woosh.dpdns.org' };
        expect(replyToForRole('billing', env)).toBe('accounts@woosh.dpdns.org');
    });
});

describe('emailRegistry — renderableAddress (public surfaces never publish a fictitious address)', () => {
    it('a configured override wins', () => {
        expect(renderableAddress('legal', { EMAIL_LEGAL_ADDRESS: 'legal@woosh.dpdns.org' })).toBe('legal@woosh.dpdns.org');
    });

    it('unconfigured roles render the REAL operational mailbox — the old domain is REJECTED', () => {
        // 2026-11-24 owner direction bans fictitious addresses on contact
        // surfaces; practicepro.ng is REJECTED — NON-EXISTENT (NXDOMAIN,
        // verified 2026-12-22; owner direction 2026-12-23). NOT A
        // PRACTICEPRO REQUIREMENT. DO NOT PROVISION.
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
            { role: 'noreply', to: 'x@example.test', subject: 's', htmlContent: '<p/>', idempotencyKey: 'k1' },
            {},
        );
        expect(r.status).toBe('not_configured');
        if (r.status === 'not_configured') expect(r.reason).toContain('WOOSH_MAIL_API_KEY');
    });

    it('configured → contract_unavailable until Woosh publishes the send contract', async () => {
        const r = await sendViaWoosh(
            { role: 'noreply', to: 'x@example.test', subject: 's', htmlContent: '<p/>' },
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

    it('REGRESSION: the client default domain matches the server default (dpdns.org infrastructure)', () => {
        expect(CLIENT_DEFAULT_DOMAIN).toBe(DEFAULT_CONTACT_DOMAIN);
        expect(CLIENT_DEFAULT_DOMAIN).toBe('woosh.dpdns.org');
        expect(functionalContact('support', {}).address).not.toContain(REJECTED_DOMAIN);
    });

    it('REGRESSION: client display helpers resolve to the RENDERABLE address the server renders', () => {
        expect(supportAddress()).toBe(renderableAddress('support', {}));
        expect(billingAddress()).toBe(renderableAddress('billing', {}));
        expect(dpoAddress()).toBe(renderableAddress('dpo', {}));
        expect(supportAddress()).toBe('practiceprosystems@gmail.com');
        expect(dpoAddress()).toBe('practiceproindex@gmail.com');
        for (const role of ['support', 'billing', 'legal', 'security', 'noreply'] as const) {
            expect(functionalContact(role, {}).address).not.toContain(`@${REJECTED_DOMAIN}`);
        }
    });

    it('REGRESSION: no public contact surface renders an address at the rejected domain', () => {
        for (const spec of FUNCTIONAL_ROLES) {
            expect(functionalContact(spec.role, {}).address).not.toContain(`@${REJECTED_DOMAIN}`);
            expect(renderableAddress(spec.role, {})).not.toContain(`@${REJECTED_DOMAIN}`);
        }
    });

    it('client build-time overrides behave like server env overrides', () => {
        const env = { VITE_EMAIL_SUPPORT_ADDRESS: 'care@woosh.dpdns.org' };
        expect(functionalContact('support', env)).toEqual({
            role: 'support',
            label: 'Support',
            purpose: FUNCTIONAL_ROLES.find((r) => r.role === 'support')!.purpose,
            address: 'care@woosh.dpdns.org',
            configured: true,
        });
    });
});

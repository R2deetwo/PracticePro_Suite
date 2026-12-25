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
 *   5. Provider seam — 'brevo' default; EMAIL_PROVIDER=woosh resolves to the
 *      adapter, with wooshOutboundReady TRUE only when the adapter is
 *      connected (org key + org id) — drift-guarded against
 *      wooshMailConfigured().
 *   6. Woosh mail adapter — the PUBLISHED Workspaces v1 outbound contract
 *      (implemented 2026-12-24): 201 parsing, honest queued/sent states
 *      (never "delivered"), local sender-ownership refusal, spoof/auth/
 *      quota/provider classifications, double-send-safe retries, outbound
 *      status retrieval, real HMAC webhook verification (fail-closed).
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
import { sendViaWoosh, sendWooshOutbound, verifyWooshWebhook, wooshSenderPlan, WOOSH_MAIL_ADAPTER_VERSION } from '../../convex/wooshMailAdapter';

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

    it('EMAIL_PROVIDER=woosh resolves to the seam — readiness follows the adapter connection', () => {
        // Unconnected: honest not-ready (sends would fail not_configured).
        expect(emailProvider({ EMAIL_PROVIDER: 'woosh' })).toEqual({ provider: 'woosh', wooshOutboundReady: false });
        expect(emailProvider({ EMAIL_PROVIDER: 'WOOSH' }).provider).toBe('woosh');
        // Connected (org key + org id pinned): the v1 outbound adapter is ready.
        expect(emailProvider({ EMAIL_PROVIDER: 'woosh', WOOSH_MAIL_API_KEY: 'wsk_k_s', WOOSH_MAIL_ORG_ID: 'org_1' })).toEqual({
            provider: 'woosh',
            wooshOutboundReady: true,
        });
    });

    it('the registry readiness condition mirrors wooshMailConfigured exactly (drift guard)', async () => {
        const { wooshMailConfigured } = await import('../../convex/wooshMailAdapter');
        for (const env of [
            {},
            { EMAIL_PROVIDER: 'woosh' },
            { WOOSH_MAIL_API_KEY: 'k' },
            { WOOSH_MAIL_ORG_ID: 'o' },
            { WOOSH_MAIL_API_KEY: 'k', WOOSH_MAIL_ORG_ID: 'o' },
            { WOOSH_MAIL_API_KEY: ' ', WOOSH_MAIL_ORG_ID: 'o' },
        ] as Record<string, string>[]) {
            expect(emailProvider({ EMAIL_PROVIDER: 'woosh', ...env }).wooshOutboundReady).toBe(wooshMailConfigured(env));
        }
    });
});

const ADAPTER_ENV = { WOOSH_MAIL_ORG_ID: 'org_1', WOOSH_MAIL_API_KEY: 'wsk_test_secret', WOOSH_MAIL_API_VERSION: '1.0.0' };

/** Minimal fetch stub: routes are consumed IN ORDER (each entry answers one
 *  call), which lets a test script a 429 → 503 → 201 retry sequence. */
function stubFetch(routes: Array<{ match: RegExp; status: number; body?: any; text?: string }>, calls: Array<{ url: string; init: any }> = []) {
    const queue = [...routes];
    const impl = (async (url: any, init: any = {}) => {
        calls.push({ url: String(url), init });
        const idx = queue.findIndex((r) => r.match.test(String(url)));
        if (idx === -1) return new Response(JSON.stringify({ error: 'stub route miss' }), { status: 500 });
        const [hit] = queue.splice(idx, 1);
        if (hit.status >= 400 && hit.status < 500 && hit.body === undefined && hit.text === undefined) {
            return new Response(JSON.stringify({ error: 'refused' }), { status: hit.status });
        }
        return new Response(hit.text ?? JSON.stringify(hit.body ?? {}), { status: hit.status });
    }) as typeof fetch;
    return impl;
}

const SEND_201_QUEUED = { match: /\/api\/v1\/send$/, status: 201, body: { outbound: { id: 'ob_1', status: 'queued', provider: 'cf', providerMessageId: 'pm_1', fromAddress: 'noreply@woosh.dpdns.org', toAddress: 'x@y.test', createdAt: 1 } } };
const IDS_WITH_NOREPLY = { match: /\/api\/v1\/identities/, status: 200, body: { identities: [{ id: 'id_1', address: 'noreply@woosh.dpdns.org', kind: 'mailbox', status: 'active' }] } };
const IDS_403_NO_READ = { match: /\/api\/v1\/identities/, status: 403, text: JSON.stringify({ error: 'missing scope: read' }) };

describe('wooshMailAdapter — the Workspaces v1 outbound contract (implemented, honest states)', () => {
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

    it('PUBLISHES the v1 contract: a configured send reaches POST /api/v1/send and parses 201 honestly (queued ≠ delivered)', async () => {
        const calls: Array<{ url: string; init: any }> = [];
        const fetchImpl = stubFetch([IDS_WITH_NOREPLY, SEND_201_QUEUED], calls);
        const r = await sendViaWoosh(
            { role: 'noreply', to: 'x@y.test', subject: 'Sub', htmlContent: '<p>hi</p>', idempotencyKey: 'idem-1' },
            ADAPTER_ENV,
            { fetchImpl },
        );
        expect(r.status).toBe('queued');
        if (r.status === 'queued') {
            expect(r.outboundId).toBe('ob_1');
            expect(r.providerMessageId).toBe('pm_1');
            expect(r.providerStatus).toBe('queued');
        }
        const sendCall = calls.find((c) => c.url.endsWith('/api/v1/send'));
        expect(sendCall).toBeTruthy();
        expect(sendCall!.init.headers['X-API-Key']).toBe('wsk_test_secret');
        expect(sendCall!.init.headers['Idempotency-Key']).toBe('idem-1');
        const body = JSON.parse(sendCall!.init.body);
        expect(body.from).toBe('noreply@woosh.dpdns.org');
        expect(body.to).toBe('x@y.test');
        expect(body.subject).toBe('Sub');
        expect(body.html).toBe('<p>hi</p>');
    });

    it('201 "sent" means provider handoff — the result never claims delivered', async () => {
        const fetchImpl = stubFetch([
            IDS_WITH_NOREPLY,
            { match: /\/api\/v1\/send$/, status: 201, body: { outbound: { id: 'ob_2', status: 'sent', provider: 'cf', providerMessageId: 'pm_2' } } },
        ]);
        const r = await sendViaWoosh(
            { role: 'noreply', to: 'x@y.test', subject: 's', htmlContent: '<p/>' },
            ADAPTER_ENV,
            { fetchImpl },
        );
        expect(r.status).toBe('sent');
        if (r.status === 'sent') expect(r.providerMessageId).toBe('pm_2');
        expect(JSON.stringify(r)).not.toContain('delivered');
    });

    it('a confirmed not-owned sender is refused LOCALLY — no spoof attempt reaches the platform', async () => {
        const calls: Array<{ url: string; init: any }> = [];
        const fetchImpl = stubFetch([
            { match: /\/api\/v1\/identities/, status: 200, body: { identities: [{ id: 'id_9', address: 'sentry@woosh.dpdns.org', kind: 'mailbox', status: 'active' }] } },
            SEND_201_QUEUED,
        ], calls);
        const r = await sendViaWoosh(
            { role: 'noreply', to: 'x@y.test', subject: 's', htmlContent: '<p/>' },
            ADAPTER_ENV,
            { fetchImpl },
        );
        expect(r.status).toBe('sender_not_owned');
        if (r.status === 'sender_not_owned') expect(r.candidate).toBe('noreply@woosh.dpdns.org');
        expect(calls.some((c) => c.url.endsWith('/api/v1/send'))).toBe(false);
    });

    it('a send-only key (identity pre-flight 403) still attempts the send — the platform enforces ownership', async () => {
        const calls: Array<{ url: string; init: any }> = [];
        const fetchImpl = stubFetch([IDS_403_NO_READ, SEND_201_QUEUED], calls);
        const r = await sendViaWoosh(
            { role: 'noreply', to: 'x@y.test', subject: 's', htmlContent: '<p/>' },
            ADAPTER_ENV,
            { fetchImpl },
        );
        expect(r.status).toBe('queued');
        expect(calls.some((c) => c.url.endsWith('/api/v1/send'))).toBe(true);
    });

    it('platform spoof rejection (403) classifies as a sender failure — honest, visible', async () => {
        const fetchImpl = stubFetch([
            IDS_403_NO_READ,
            { match: /\/api\/v1\/send$/, status: 403, text: JSON.stringify({ error: 'from is not your identity (spoof rejected)' }) },
        ]);
        const r = await sendViaWoosh(
            { role: 'noreply', to: 'x@y.test', subject: 's', htmlContent: '<p/>' },
            ADAPTER_ENV,
            { fetchImpl },
        );
        expect(r.status).toBe('failed');
        if (r.status === 'failed') expect(r.classification).toBe('sender');
    });

    it('auth failures (401) classify as auth — never retried into a success', async () => {
        const calls: Array<{ url: string; init: any }> = [];
        const fetchImpl = stubFetch([IDS_403_NO_READ, { match: /\/api\/v1\/send$/, status: 401, text: '{"error":"invalid/revoked key"}' }], calls);
        const r = await sendViaWoosh(
            { role: 'noreply', to: 'x@y.test', subject: 's', htmlContent: '<p/>' },
            ADAPTER_ENV,
            { fetchImpl },
        );
        expect(r.status).toBe('failed');
        if (r.status === 'failed') {
            expect(r.classification).toBe('auth');
            expect(r.httpStatus).toBe(401);
        }
        expect(calls.filter((c) => c.url.endsWith('/api/v1/send')).length).toBe(1);
    });

    it('transient failures retry with the SAME Idempotency-Key (double-send-safe)', async () => {
        const calls: Array<{ url: string; init: any }> = [];
        const fetchImpl = stubFetch([
            IDS_403_NO_READ,
            { match: /\/api\/v1\/send$/, status: 429, text: '{"error":"daily outbound quota reached — retry"}' },
            { match: /\/api\/v1\/send$/, status: 503, text: 'unavailable' },
            { match: /\/api\/v1\/send$/, status: 201, body: { outbound: { id: 'ob_3', status: 'queued', provider: 'cf', providerMessageId: 'pm_3' } } },
        ], calls);
        const r = await sendViaWoosh(
            { role: 'noreply', to: 'x@y.test', subject: 's', htmlContent: '<p/>' },
            ADAPTER_ENV,
            { fetchImpl },
        );
        expect(r.status).toBe('queued');
        if (r.status === 'queued') expect(r.outboundId).toBe('ob_3');
        const sendCalls = calls.filter((c) => c.url.endsWith('/api/v1/send'));
        expect(sendCalls.length).toBe(3);
        const keys = sendCalls.map((c) => c.init.headers['Idempotency-Key']);
        expect(new Set(keys).size).toBe(1);
    });

    it('generates an internal Idempotency-Key when the caller omits one (retry safety)', async () => {
        const calls: Array<{ url: string; init: any }> = [];
        const fetchImpl = stubFetch([IDS_403_NO_READ, SEND_201_QUEUED], calls);
        await sendViaWoosh(
            { role: 'noreply', to: 'x@y.test', subject: 's', htmlContent: '<p/>' },
            ADAPTER_ENV,
            { fetchImpl },
        );
        const sendCall = calls.find((c) => c.url.endsWith('/api/v1/send'))!;
        expect(String(sendCall.init.headers['Idempotency-Key']).length).toBeGreaterThan(8);
    });

    it('400 provider-config / domain refusals classify distinctly', async () => {
        const noProvider = stubFetch([IDS_403_NO_READ, { match: /\/api\/v1\/send$/, status: 400, text: '{"error":"no provider configured for this domain"}' }]);
        const r1 = await sendViaWoosh({ role: 'noreply', to: 'x@y.test', subject: 's', htmlContent: '<p/>' }, ADAPTER_ENV, { fetchImpl: noProvider });
        expect(r1.status === 'failed' && r1.classification).toBe('provider_config');

        const unverified = stubFetch([IDS_403_NO_READ, { match: /\/api\/v1\/send$/, status: 400, text: '{"error":"unverified domain"}' }]);
        const r2 = await sendViaWoosh({ role: 'noreply', to: 'x@y.test', subject: 's', htmlContent: '<p/>' }, ADAPTER_ENV, { fetchImpl: unverified });
        expect(r2.status === 'failed' && r2.classification).toBe('domain');
    });

    it('422 provider send failures carry the classification and never become success', async () => {
        const fetchImpl = stubFetch([IDS_403_NO_READ, { match: /\/api\/v1\/send$/, status: 422, text: '{"error":"provider send failed — detail"}' }]);
        const r = await sendViaWoosh({ role: 'noreply', to: 'x@y.test', subject: 's', htmlContent: '<p/>' }, ADAPTER_ENV, { fetchImpl });
        expect(r.status).toBe('failed');
        if (r.status === 'failed') {
            expect(r.classification).toBe('provider_send_failed');
            expect(r.reason).toContain('provider send failed');
        }
    });

    it('refusals that carry an outbound record stay trackable (live 422 evidence shape)', async () => {
        // Live evidence 2026-12-24: the platform 422s WITH the outbound record:
        // {"outbound":{"id":"…","status":"failed","provider":"cf","error":"…"}}
        const fetchImpl = stubFetch([IDS_403_NO_READ, {
            match: /\/api\/v1\/send$/,
            status: 422,
            text: JSON.stringify({ outbound: { id: 'ob_failed_1', status: 'failed', provider: 'cf', ref: null, error: 'Error: destination address is not a verified address' } }),
        }]);
        const calls: Array<{ url: string; init: any }> = [];
        const r = await sendWooshOutbound({ from: 'noreply@woosh.dpdns.org', to: 'x@y.test', subject: 's', html: '<p/>', idempotencyKey: 'idem-f1' }, ADAPTER_ENV, { fetchImpl });
        expect(r.status).toBe('failed');
        if (r.status === 'failed') {
            expect(r.classification).toBe('provider_send_failed');
            expect(r.outboundId).toBe('ob_failed_1');
            expect(r.providerStatus).toBe('failed');
            expect(r.provider).toBe('cf');
        }
    });

    it('timeouts classify as timeout', async () => {
        const fetchImpl = (async () => { throw new Error('The operation was aborted due to timeout'); }) as typeof fetch;
        const r = await sendViaWoosh(
            { role: 'noreply', to: 'x@y.test', subject: 's', htmlContent: '<p/>' },
            ADAPTER_ENV,
            { fetchImpl },
        );
        expect(r.status).toBe('failed');
        if (r.status === 'failed') expect(r.classification).toBe('timeout');
    });

    it('outbound status retrieval parses the record and reports 404 honestly', async () => {
        const { getWooshOutbound } = await import('../../convex/wooshMailAdapter');
        const okFetch = stubFetch([{ match: /\/api\/v1\/outbound\/ob_1$/, status: 200, body: { outbound: { id: 'ob_1', status: 'sent', provider: 'cf', providerMessageId: 'pm_1', error: null } } }]);
        const ok = await getWooshOutbound('ob_1', ADAPTER_ENV, { fetchImpl: okFetch });
        expect(ok.ok).toBe(true);
        if (ok.ok) {
            expect(ok.outbound.status).toBe('sent');
            expect(ok.outbound.providerMessageId).toBe('pm_1');
        }
        const missingFetch = stubFetch([{ match: /\/api\/v1\/outbound/, status: 404, text: '{"error":"not found"}' }]);
        const missing = await getWooshOutbound('ob_x', ADAPTER_ENV, { fetchImpl: missingFetch });
        expect(missing.ok).toBe(false);
        if (!missing.ok) expect(missing.status).toBe(404);
    });

    it('parseOutbound tolerates the bare and wrapped shapes and unknown statuses', async () => {
        const { parseOutbound } = await import('../../convex/wooshMailAdapter');
        expect(parseOutbound({ outbound: { id: 'a', status: 'sent' } })?.id).toBe('a');
        expect(parseOutbound({ id: 'b', status: 'weird' })?.status).toBe('failed');
        expect(parseOutbound(null)).toBeNull();
        expect(parseOutbound({})).toBeNull();
    });

    it('webhook verification: fail-closed without config, REAL HMAC when pinned', async () => {
        const { verifyWooshWebhook } = await import('../../convex/wooshMailAdapter');
        // Fail-closed stages (unchanged contract).
        expect((await verifyWooshWebhook('body', 'sig', null, {})).verified).toBe(false);
        expect((await verifyWooshWebhook('body', 'sig', null, { WOOSH_MAIL_WEBHOOK_SECRET: 's' })).verified).toBe(false);
        expect((await verifyWooshWebhook('body', null, null, { WOOSH_MAIL_WEBHOOK_SECRET: 's', WOOSH_MAIL_API_VERSION: '1.0.0' })).verified).toBe(false);

        // The published scheme: t=<epoch-ms>,v1=HMAC-SHA256("<t>.<body>", secret)
        const secret = 'whsec_test_000';
        const env = { WOOSH_MAIL_WEBHOOK_SECRET: secret, WOOSH_MAIL_API_VERSION: '1.0.0' };
        const body = '{"type":"message.received","eventId":"e1"}';
        const t = String(Date.now());
        const enc = new TextEncoder();
        const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${body}`));
        const sig = Array.from(new Uint8Array(sigBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');

        const good = await verifyWooshWebhook(body, `t=${t},v1=${sig}`, null, env);
        expect(good.verified).toBe(true);

        const tampered = await verifyWooshWebhook(body + 'x', `t=${t},v1=${sig}`, null, env);
        expect(tampered.verified).toBe(false);

        const stale = await verifyWooshWebhook(body, `t=${Date.now() - 6 * 60 * 1000},v1=${sig}`, null, env);
        expect(stale.verified).toBe(false);
        expect(stale.reason).toContain('5 minutes');

        const malformed = await verifyWooshWebhook(body, 'sha256=abc', null, env);
        expect(malformed.verified).toBe(false);
    });

    it('the sender plan derives from the central registry (one identity table)', () => {
        const plan = wooshSenderPlan({});
        expect(plan.currentSender.email).toBe('practiceprosystems@gmail.com');
        expect(plan.functionalIdentities.map((i) => i.role).sort()).toEqual(
            ['billing', 'dpo', 'legal', 'noreply', 'security', 'support'].sort(),
        );
    });

    it('classifyWooshSendFailure — the stable error vocabulary', async () => {
        const { classifyWooshSendFailure } = await import('../../convex/wooshMailAdapter');
        expect(classifyWooshSendFailure(400, 'no provider configured').classification).toBe('provider_config');
        expect(classifyWooshSendFailure(400, 'unverified domain').classification).toBe('domain');
        expect(classifyWooshSendFailure(401, 'invalid key').classification).toBe('auth');
        expect(classifyWooshSendFailure(403, 'missing scope: read').classification).toBe('scope');
        expect(classifyWooshSendFailure(403, 'from is not your identity').classification).toBe('sender');
        expect(classifyWooshSendFailure(422, 'provider send failed').classification).toBe('provider_send_failed');
        expect(classifyWooshSendFailure(429, 'quota').classification).toBe('quota');
        expect(classifyWooshSendFailure(502, 'bad gateway').classification).toBe('provider');
        expect(classifyWooshSendFailure(null, 'err', 'network').classification).toBe('network');
        expect(classifyWooshSendFailure(null, 'err', 'timeout').classification).toBe('timeout');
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

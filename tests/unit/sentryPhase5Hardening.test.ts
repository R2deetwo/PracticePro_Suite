/**
 * sentryPhase5Hardening.test.ts — SENTRY STANDALONE PRODUCTISATION PHASE 5
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Phase 5 (audit §14-PH5) — "final integration/security/production
 * readiness". This file pins S-DEC-6: the legacy GLOBAL webhook-secret
 * fallback is retired on both doors.
 *
 *   OUTBOUND (dispatchGateEventWebhook)
 *     • a provisioned estate signs with ITS OWN credential (the header is
 *       present and the delivery is attempted);
 *     • an estate with no provisioned secret does NOT send at all — the
 *       delivery is recorded `skipped_no_estate_secret` and `fetch` is never
 *       called. The old behaviour (sign with the shared global secret, or
 *       deliver unsigned) is gone.
 *     • the signing path reads no `process.env.SENTRY_SYNC_WEBHOOK_SECRET`.
 *
 *   INBOUND — the auth/replay/rate-limit/idempotency/estate-match battery
 *   lives in sentryAccessSecurity.test.ts (H-4), where the legacy-fallback
 *   case is pinned as REFUSED (400 without a header, 503 for an
 *   unprovisioned estate). This file does not duplicate it.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { dispatchGateEventWebhook } from '../../convex/sentryExternalSync';
import { generateEstateSyncSecret } from '../../convex/sentrySyncSecurity';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

const ESTATE = 'prop_estate_1';

/** Minimal ctx for the outbound dispatcher: one settings row + a mutation log. */
function dispatchCtx(settings: Record<string, any> | null) {
  const mutations: any[] = [];
  const ctx: any = {
    db: {
      query: () => ({
        withIndex: () => ({
          first: async () => settings,
          eq: () => ({ first: async () => settings }),
        }),
      }),
    },
    runMutation: async (_ref: any, args: any) => {
      mutations.push(args);
      return null;
    },
    runQuery: async () => null,
  };
  return { ctx, mutations };
}

const SAFE_URL = 'https://pms.example.com/hooks/sentry';

describe('Phase 5 (S-DEC-6) — the outbound webhook signs only with the estate credential', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete process.env.SENTRY_SYNC_WEBHOOK_SECRET;
    vi.restoreAllMocks();
  });

  it('an unprovisioned estate sends NOTHING and the skip is audited', async () => {
    process.env.SENTRY_SYNC_WEBHOOK_SECRET = 'legacy-global-secret';
    const fetchSpy = vi.fn(async () => new Response('ok', { status: 200 }));
    globalThis.fetch = fetchSpy as any;

    const { ctx, mutations } = dispatchCtx({
      _id: 'sett_1', firmId: 'firm-1', propertyId: ESTATE,
      outboundWebhookUrl: SAFE_URL, outboundWebhookSecret: null,
    });

    await (dispatchGateEventWebhook as any)(ctx, {
      propertyId: ESTATE,
      payload: { event: 'check_in', estateId: ESTATE, visitorName: 'Tunde Visitor', timestamp: 1 },
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    const skip = mutations.find((m) => String(m.status).startsWith('skipped_no_estate_secret'));
    expect(skip, 'the skipped delivery must be audited, never silently dropped').toBeTruthy();
    expect(skip.status).toMatch(/skipped_no_estate_secret/);
  });

  it('a provisioned estate signs with its OWN secret and delivers', async () => {
    process.env.SENTRY_SYNC_WEBHOOK_SECRET = 'legacy-global-secret';
    const estateSecret = generateEstateSyncSecret();
    let seenHeaders: Record<string, string> = {};
    const fetchSpy = vi.fn(async (_url: string, init: any) => {
      seenHeaders = init.headers as Record<string, string>;
      return new Response('ok', { status: 200 });
    });
    globalThis.fetch = fetchSpy as any;

    const { ctx } = dispatchCtx({
      _id: 'sett_1', firmId: 'firm-1', propertyId: ESTATE,
      outboundWebhookUrl: SAFE_URL, outboundWebhookSecret: estateSecret,
    });

    await (dispatchGateEventWebhook as any)(ctx, {
      propertyId: ESTATE,
      payload: { event: 'check_in', estateId: ESTATE, visitorName: 'Tunde Visitor', timestamp: 1 },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(seenHeaders['x-sentry-sync-signature-256']).toMatch(/^[0-9a-f]{64}$/);
  });

  it('the signing path reads no global secret (source contract)', () => {
    const src = read('convex/sentryExternalSync.ts');
    const body = src.slice(
      src.indexOf('export const dispatchGateEventWebhook'),
      src.indexOf('export const noteWebhookDelivery'),
    );
    expect(body).toContain('const secret = estateSecret;');
    expect(body).not.toContain('process.env.SENTRY_SYNC_WEBHOOK_SECRET');
    expect(body).toContain('skipped_no_estate_secret');
    // The inbound door also reads no global secret.
    const inbound = src.slice(src.indexOf('export const handleSentrySyncWebhook'));
    expect(inbound).not.toContain('process.env.SENTRY_SYNC_WEBHOOK_SECRET');
    expect(inbound).toContain('the global-secret fallback is retired');
  });
});

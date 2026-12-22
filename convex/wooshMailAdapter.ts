/**
 * wooshMailAdapter — the versioned integration boundary for Woosh Workspaces
 * as PracticePro's central EMAIL infrastructure (owner brief 2026-12-22 §4).
 *
 * SCOPE — what this file IS and IS NOT:
 *   IS: the replaceable adapter seam. Every knob (base URL, organisation/
 *       workspace id, server credential, sender identities, webhook
 *       verification secret, timeout/retry) resolves here, versioned, so the
 *       day Woosh publishes its outbound contract, PracticePro switches
 *       EMAIL_PROVIDER=woosh without rewriting product workflows.
 *   IS NOT: a working outbound email client. Woosh's published API (see
 *       convex/woosh.ts + docs/WOOSH_INTEGRATION_CONTRACT.md) is RECEIVE-ONLY
 *       (disposable inboxes: create/read/empty). There is NO published send
 *       endpoint, so this adapter fabricates NONE — every capability probe
 *       returns an honest WOOSH_OUTBOUND_CONTRACT_UNAVAILABLE result.
 *
 * DECOUPLING RULES (owner brief):
 *   - No direct coupling to Woosh's internal database/tables/collections.
 *     Only the published HTTP contract, versioned via WOOSH_MAIL_API_VERSION.
 *   - Product features NEVER call this adapter directly — they call
 *     internal.communications.sendEmailCore, which consults
 *     emailRegistry.emailProvider() and routes accordingly. Swapping the
 *     provider is configuration, not code.
 *   - The receive-only client (convex/woosh.ts) stays untouched and
 *     independent: inbound/verification capabilities keep working today.
 *
 * Configuration (all optional until the contract lands):
 *   WOOSH_MAIL_BASE_URL      — outbound API base (defaults to wooshBaseUrl())
 *   WOOSH_MAIL_ORG_ID        — organisation / workspace identifier
 *   WOOSH_MAIL_API_KEY       — server-side credential (NEVER in frontend)
 *   WOOSH_MAIL_API_VERSION   — pinned contract version once published
 *   WOOSH_MAIL_WEBHOOK_SECRET — webhook signature verification secret
 *   WOOSH_MAIL_TIMEOUT_MS    — per-call timeout (default 15000)
 *   EMAIL_PROVIDER           — 'brevo' (default) | 'woosh'
 */

import { wooshBaseUrl } from "./woosh";
import { FUNCTIONAL_ROLES, senderIdentity, type EnvLike, type FunctionalEmailRole } from "./emailRegistry";

/** Adapter contract version — "0" = boundary only, no outbound contract. */
export const WOOSH_MAIL_ADAPTER_VERSION = "0.1.0";

export interface WooshMailConfig {
  baseUrl: string;
  orgId: string | null;
  apiKey: string | null;
  apiVersion: string | null;
  webhookSecret: string | null;
  timeoutMs: number;
  adapterVersion: string;
}

/** Resolve the adapter configuration for this environment (no secrets out). */
export function wooshMailConfig(env?: EnvLike): WooshMailConfig {
  const e: EnvLike = env ?? (typeof process !== "undefined" ? (process.env as EnvLike) : {});
  const rawTimeout = Number(e.WOOSH_MAIL_TIMEOUT_MS || 15000);
  return {
    baseUrl: String(e.WOOSH_MAIL_BASE_URL || wooshBaseUrl()).replace(/\/+$/, ""),
    orgId: String(e.WOOSH_MAIL_ORG_ID || "").trim() || null,
    apiKey: String(e.WOOSH_MAIL_API_KEY || "").trim() || null,
    apiVersion: String(e.WOOSH_MAIL_API_VERSION || "").trim() || null,
    webhookSecret: String(e.WOOSH_MAIL_WEBHOOK_SECRET || "").trim() || null,
    timeoutMs: Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 15000,
    adapterVersion: WOOSH_MAIL_ADAPTER_VERSION,
  };
}

/** True when enough of the outbound configuration exists to ATTEMPT a send
 *  (the attempt itself still reports the missing contract — see probe()). */
export function wooshMailConfigured(env?: EnvLike): boolean {
  const c = wooshMailConfig(env);
  return !!(c.apiKey && c.orgId);
}

export interface WooshSendRequest {
  role: FunctionalEmailRole;
  to: string;
  toName?: string | null;
  subject: string;
  htmlContent: string;
  replyTo?: string | null;
  idempotencyKey?: string | null;
}

export type WooshSendResult =
  | { status: "contract_unavailable"; reason: string; adapterVersion: string }
  | { status: "not_configured"; reason: string; adapterVersion: string }
  | { status: "sent"; providerMessageId: string; adapterVersion: string }
  | { status: "failed"; reason: string; adapterVersion: string };

/**
 * The outbound capability probe. Until Woosh publishes the send contract,
 * this is the ONLY honest result this adapter can give — callers (the
 * provider seam in sendEmailCore) treat it as a configuration error, never
 * as a successful delivery.
 */
export async function sendViaWoosh(request: WooshSendRequest, env?: EnvLike): Promise<WooshSendResult> {
  const c = wooshMailConfig(env);
  if (!c.apiKey || !c.orgId) {
    return {
      status: "not_configured",
      reason: "WOOSH_MAIL_API_KEY / WOOSH_MAIL_ORG_ID unset — the Woosh outbound adapter is configured but not connected.",
      adapterVersion: c.adapterVersion,
    };
  }
  void request; // shape pinned above; unused until the contract exists
  return {
    status: "contract_unavailable",
    reason: "Woosh outbound (send/delivery/bounce) contract is not yet published — see docs/WOOSH_INTEGRATION_CONTRACT.md. PracticePro keeps delivering via Brevo until then.",
    adapterVersion: c.adapterVersion,
  };
}

/**
 * The sender identities this adapter will present to Woosh, resolved from
 * the central registry (the verified Brevo identity today; Woosh-verified
 * identities once domain verification exists in their contract).
 */
export function wooshSenderPlan(env?: EnvLike): {
  currentSender: ReturnType<typeof senderIdentity>;
  functionalIdentities: { role: FunctionalEmailRole; local: string; label: string }[];
} {
  return {
    currentSender: senderIdentity(env),
    functionalIdentities: FUNCTIONAL_ROLES.map((r) => ({ role: r.role, local: r.local, label: r.label })),
  };
}

/**
 * Webhook verification helper — signature scheme RESERVED. Woosh's contract
 * must publish its signing scheme before this function verifies anything;
 * it currently fails CLOSED (never trusts an unverified webhook).
 */
export function verifyWooshWebhook(
  _rawBody: string,
  _signatureHeader: string | null,
  _timestampHeader: string | null,
  env?: EnvLike,
): { verified: boolean; reason: string } {
  const c = wooshMailConfig(env);
  if (!c.webhookSecret) return { verified: false, reason: "WOOSH_MAIL_WEBHOOK_SECRET unset — webhook rejected (fail-closed)." };
  if (!c.apiVersion) return { verified: false, reason: "WOOSH_MAIL_API_VERSION unset — signing scheme not pinned; webhook rejected (fail-closed)." };
  return { verified: false, reason: "Woosh webhook signing scheme not yet published — verification fails closed." };
}

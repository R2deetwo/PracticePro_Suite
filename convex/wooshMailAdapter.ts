/**
 * wooshMailAdapter — the versioned integration boundary for Woosh Workspaces
 * as PracticePro's central EMAIL infrastructure (owner brief 2026-12-22 §4).
 *
 * STATUS (2026-12-24): implements the PUBLISHED Woosh Workspaces API v1
 * outbound contract (OpenAPI 3.1, version 1.0.0 — contract of record
 * `https://woosh.dpdns.org/openapi-workspaces-v1.json`, verified live).
 * The 2026-12-22 "receive-only" position is HISTORY: v1 publishes
 * `POST /api/v1/send`, `GET /api/v1/outbound(/{id})`, org identities and
 * the `Idempotency-Key` replay, and this adapter implements them — no more
 * WOOSH_OUTBOUND_CONTRACT_UNAVAILABLE placeholder.
 *
 * HONEST DELIVERY STATES (binding):
 *   - `queued`  = accepted into the Woosh outbound pipeline (Outbound.status
 *                 "queued"). NOT a delivery.
 *   - `sent`    = the provider handoff is recorded (Outbound.status "sent",
 *                 providerMessageId assigned). STILL NOT proof the recipient
 *                 received it — only inbound confirmation (arrival read) or
 *                 a signed bounce webhook upgrades a message to delivered.
 *   - `failed`  = the provider refused, handoff failed, quota reached, auth
 *                 invalid, or the network/timeout path — always classified,
 *                 never masked as success.
 *   Woosh v1 has NO "delivered" status; this adapter never invents one.
 *
 * SENDER OWNERSHIP: `from` MUST be an identity of THIS organisation on a
 * verified (or platform) domain — spoofing is rejected by the platform
 * (403). The registry-driven path therefore resolves the candidate sender
 * (WOOSH_MAIL_SENDER_IDENTITY override, else the role's `<local>@<domain>`
 * address) and verifies ownership against GET /api/v1/identities BEFORE
 * sending. A confirmed not-owned sender is refused locally as
 * `sender_not_owned` — no spoof attempt is ever made. If the identity
 * pre-flight is unavailable (e.g. a send-only key lacking `read`), the send
 * is attempted directly and any platform 403 is classified honestly — the
 * Worker remains the enforcer.
 *
 * IDEMPOTENCY: every POST /api/v1/send carries an `Idempotency-Key` — the
 * caller's key when provided, otherwise a random UUID generated HERE. The
 * platform "replays the original result instead of re-sending", which makes
 * the bounded transient-error retry (EMAIL_RETRY policy, shared with the
 * Brevo path) provably double-send-safe.
 *
 * DECOUPLING RULES (unchanged, owner brief):
 *   - HTTP contract only — no coupling to Woosh's internal database.
 *   - Product features NEVER call this adapter directly — they call
 *     internal.communications.sendEmailCore, which consults
 *     emailRegistry.emailProvider() and routes accordingly.
 *   - The receive-only client (convex/woosh.ts) stays untouched and
 *     independent: inbound/verification capabilities keep working.
 *
 * Configuration:
 *   WOOSH_MAIL_BASE_URL         — outbound API base (defaults to wooshBaseUrl())
 *   WOOSH_MAIL_ORG_ID           — organisation / workspace identifier
 *   WOOSH_MAIL_API_KEY          — server-side org key `wsk_<keyId>_<secret>`
 *                                 (NEVER in frontend; scopes read|send|write)
 *   WOOSH_MAIL_API_VERSION      — pinned contract version ("1.0.0")
 *   WOOSH_MAIL_SENDER_IDENTITY  — explicit FROM override (must be org-owned)
 *   WOOSH_MAIL_WEBHOOK_SECRET   — webhook signing secret (verifyWooshWebhook)
 *   WOOSH_MAIL_TIMEOUT_MS       — per-call timeout (default 15000)
 *   EMAIL_PROVIDER              — 'brevo' (default) | 'woosh'
 */

import { wooshBaseUrl } from "./woosh";
import {
  FUNCTIONAL_ROLES,
  senderIdentity,
  contactDomain,
  EMAIL_RETRY,
  type EnvLike,
  type FunctionalEmailRole,
} from "./emailRegistry";

/** Adapter contract version — "1.0.0" implements Workspaces API v1 (2026-12-24). */
export const WOOSH_MAIL_ADAPTER_VERSION = "1.0.0";

/** The published Outbound.status enum (OpenAPI: Outbound.status). */
export type WooshOutboundStatus = "queued" | "sent" | "failed" | "bounced" | "rejected";

export interface WooshMailConfig {
  baseUrl: string;
  orgId: string | null;
  apiKey: string | null;
  apiVersion: string | null;
  senderIdentityOverride: string | null;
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
    senderIdentityOverride: String(e.WOOSH_MAIL_SENDER_IDENTITY || "").trim() || null,
    webhookSecret: String(e.WOOSH_MAIL_WEBHOOK_SECRET || "").trim() || null,
    timeoutMs: Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 15000,
    adapterVersion: WOOSH_MAIL_ADAPTER_VERSION,
  };
}

/** True when enough of the outbound configuration exists to ATTEMPT a send. */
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

/** Error classification for a failed send (stable vocabulary for ops/alerts). */
export type WooshSendErrorClass =
  | "auth" // 401 — invalid/revoked key
  | "scope" // 403 missing scope
  | "sender" // 403 from-not-owned (spoof rejected)
  | "domain" // 400 unverified domain
  | "provider_config" // 400 no provider configured on the sending domain
  | "recipient" // 400/422 recipient refused by the provider
  | "quota" // 429 daily outbound quota reached
  | "provider_send_failed" // 422 provider handoff failed (detail included)
  | "provider" // 5xx
  | "network" // fetch threw (DNS, connect, abort by caller)
  | "timeout" // our AbortSignal timed out
  | "unknown";

export type WooshOutboundRecord = {
  id: string;
  status: WooshOutboundStatus;
  provider: string | null;
  providerMessageId: string | null;
  error: string | null;
  fromAddress: string | null;
  toAddress: string | null;
  createdAt: number | null;
};

export type WooshSendResult =
  | { status: "not_configured"; reason: string; adapterVersion: string }
  | { status: "sender_not_owned"; reason: string; candidate: string; adapterVersion: string }
  | {
      status: "queued";
      outboundId: string;
      providerMessageId: string | null;
      providerStatus: "queued";
      provider: string | null;
      from: string;
      adapterVersion: string;
    }
  | {
      status: "sent";
      outboundId: string;
      providerMessageId: string | null;
      providerStatus: "sent";
      provider: string | null;
      from: string;
      adapterVersion: string;
    }
  | {
      status: "failed";
      reason: string;
      classification: WooshSendErrorClass;
      httpStatus: number | null;
      /** Present when the platform attached an outbound record to the
       *  refusal (e.g. 422 bodies carry {outbound:{id,status:"failed"}}) —
       *  keeps failed sends trackable via GET /api/v1/outbound/{id}. */
      outboundId?: string;
      providerStatus?: WooshOutboundStatus;
      provider?: string | null;
      adapterVersion: string;
    };

export interface WooshOutboundSend {
  /** MUST be an identity of the organisation (verified before the call by
   *  the registry-driven path; enforced by the platform regardless). */
  from: string;
  to: string;
  subject: string;
  html?: string;
  text?: string;
  /** Extra headers — Reply-To rides here per the v1 contract (`headers`). */
  headers?: Record<string, string>;
  idempotencyKey?: string | null;
}

/** Fetch injection seam — unit tests pass a stub; production uses global fetch. */
export interface WooshAdapterDeps {
  fetchImpl?: typeof fetch;
  now?: () => number;
}

function depsOf(deps?: WooshAdapterDeps): Required<WooshAdapterDeps> {
  return {
    fetchImpl: deps?.fetchImpl ?? (typeof fetch === "function" ? fetch : (globalThis as any).fetch),
    now: deps?.now ?? (() => Date.now()),
  };
}

// ─── Response parsing (pure, exported for tests) ─────────────────────────────

/** Parse an Outbound record from any v1 payload shape (`{outbound}` or bare). */
export function parseOutbound(data: any): WooshOutboundRecord | null {
  const o = data?.outbound ?? data;
  if (!o || typeof o !== "object" || !o.id) return null;
  const VALID: ReadonlySet<string> = new Set(["queued", "sent", "failed", "bounced", "rejected"]);
  const status = String(o.status || "");
  return {
    id: String(o.id),
    status: (VALID.has(status) ? status : "failed") as WooshOutboundStatus,
    provider: o.provider ? String(o.provider) : null,
    providerMessageId: o.providerMessageId ? String(o.providerMessageId) : null,
    error: o.error ? String(o.error) : null,
    fromAddress: o.fromAddress ? String(o.fromAddress) : o.from ? String(o.from) : null,
    toAddress: o.toAddress ? String(o.toAddress) : o.to ? String(o.to) : null,
    createdAt: Number.isFinite(Number(o.createdAt)) ? Number(o.createdAt) : null,
  };
}

/** Classify a failed HTTP exchange into the stable error vocabulary (pure). */
export function classifyWooshSendFailure(
  httpStatus: number | null,
  bodyText: string,
  kind: "network" | "timeout" | "http" = "http",
): { classification: WooshSendErrorClass; reason: string } {
  if (kind === "timeout") return { classification: "timeout", reason: `Woosh outbound timed out — ${bodyText.slice(0, 160) || "no detail"}` };
  if (kind === "network") return { classification: "network", reason: `Woosh outbound network error — ${bodyText.slice(0, 160)}` };
  const body = bodyText.slice(0, 300);
  switch (httpStatus) {
    case 400:
      if (/no provider/i.test(body)) return { classification: "provider_config", reason: `Woosh outbound refused (400): ${body}` };
      if (/unverified domain/i.test(body)) return { classification: "domain", reason: `Woosh outbound refused (400): ${body}` };
      return { classification: "recipient", reason: `Woosh outbound refused (400): ${body}` };
    case 401:
      return { classification: "auth", reason: `Woosh outbound auth failed (401): ${body}` };
    case 403:
      if (/missing scope/i.test(body)) return { classification: "scope", reason: `Woosh outbound missing scope (403): ${body}` };
      return { classification: "sender", reason: `Woosh outbound sender rejected (403): ${body}` };
    case 404:
      return { classification: "provider_config", reason: `Woosh outbound endpoint not found (404): ${body}` };
    case 422:
      return { classification: "provider_send_failed", reason: `Woosh provider send failed (422): ${body}` };
    case 429:
      return { classification: "quota", reason: `Woosh outbound quota reached (429): ${body}` };
    default:
      if (httpStatus && httpStatus >= 500) return { classification: "provider", reason: `Woosh outbound provider error (${httpStatus}): ${body}` };
      return { classification: "unknown", reason: `Woosh outbound failed (${httpStatus ?? "no status"}): ${body}` };
  }
}

// ─── Core HTTP call (one attempt, classified) ────────────────────────────────

interface WooshRawResponse {
  ok: boolean;
  httpStatus: number | null;
  bodyText: string;
  kind: "http" | "network" | "timeout";
}

async function wooshApiFetch(
  c: WooshMailConfig,
  path: string,
  init: RequestInit,
  deps: Required<WooshAdapterDeps>,
): Promise<WooshRawResponse> {
  try {
    const res = await deps.fetchImpl(`${c.baseUrl}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...(init.headers || {}) },
      signal: AbortSignal.timeout(c.timeoutMs),
    });
    const bodyText = await res.text().catch(() => "");
    return { ok: res.ok, httpStatus: res.status, bodyText, kind: "http" };
  } catch (err: any) {
    const msg = String(err?.message || err || "fetch failed");
    const isTimeout = /timed?\s?out|abort/i.test(msg) || err?.name === "TimeoutError" || err?.name === "AbortError";
    return { ok: false, httpStatus: null, bodyText: msg, kind: isTimeout ? "timeout" : "network" };
  }
}

function authHeaders(c: WooshMailConfig): Record<string, string> {
  return { "X-API-Key": c.apiKey || "" };
}

/** One outbound POST (no retry) → parsed result or classified failure. */
async function sendOnce(
  c: WooshMailConfig,
  send: WooshOutboundSend,
  idempotencyKey: string,
  deps: Required<WooshAdapterDeps>,
): Promise<WooshSendResult> {
  const raw = await wooshApiFetch(c, "/api/v1/send", {
    method: "POST",
    headers: { ...authHeaders(c), "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({
      from: send.from,
      to: send.to,
      ...(send.subject !== undefined ? { subject: send.subject } : {}),
      ...(send.html ? { html: send.html } : {}),
      ...(send.text ? { text: send.text } : {}),
      ...(send.headers && Object.keys(send.headers).length ? { headers: send.headers } : {}),
    }),
  }, deps);

  if (raw.ok && raw.httpStatus === 201) {
    let data: any = null;
    try { data = raw.bodyText ? JSON.parse(raw.bodyText) : null; } catch { data = null; }
    const outbound = parseOutbound(data);
    if (!outbound) {
      return { status: "failed", classification: "unknown", httpStatus: 201, reason: "Woosh outbound accepted the send but returned no outbound record.", adapterVersion: c.adapterVersion };
    }
    // 201 + Outbound.status: queued|sent are pipeline acceptances; a 201
    // carrying failed/bounced/rejected is the provider's immediate verdict.
    if (outbound.status === "failed" || outbound.status === "bounced" || outbound.status === "rejected") {
      return { status: "failed", classification: "provider_send_failed", httpStatus: 201, reason: `Woosh recorded the outbound as ${outbound.status}${outbound.error ? `: ${outbound.error}` : "."}`, adapterVersion: c.adapterVersion };
    }
    if (outbound.status === "sent") {
      return {
        status: "sent",
        outboundId: outbound.id,
        providerMessageId: outbound.providerMessageId,
        providerStatus: "sent",
        provider: outbound.provider,
        from: outbound.fromAddress || send.from,
        adapterVersion: c.adapterVersion,
      };
    }
    return {
      status: "queued",
      outboundId: outbound.id,
      providerMessageId: outbound.providerMessageId,
      providerStatus: "queued",
      provider: outbound.provider,
      from: outbound.fromAddress || send.from,
      adapterVersion: c.adapterVersion,
    };
  }

  const { classification, reason } = classifyWooshSendFailure(raw.httpStatus, raw.bodyText, raw.kind);
  // Preserve the platform's outbound record when a refusal carries one
  // (live evidence 2026-12-24: 422 bodies carry {outbound:{id,status:"failed",
  // provider:"cf",error}}) — failed sends stay trackable, never hidden.
  const refusedRecord = parseOutbound((() => { try { return raw.bodyText ? JSON.parse(raw.bodyText) : null; } catch { return null; } })());
  return {
    status: "failed",
    classification,
    httpStatus: raw.httpStatus,
    reason,
    ...(refusedRecord ? { outboundId: refusedRecord.id, providerStatus: refusedRecord.status, provider: refusedRecord.provider } : {}),
    adapterVersion: c.adapterVersion,
  };
}

function isRetryableFailure(r: WooshSendResult): boolean {
  if (r.status !== "failed") return false;
  // Same discipline as the Brevo path: transient provider conditions only.
  if (r.classification === "quota" || r.classification === "provider") return true;
  if (r.classification === "timeout" || r.classification === "network") return true;
  return false;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ─── Public: explicit-from primitive (used by ops + the registry path) ───────

/**
 * Send an outbound email through Woosh Workspaces API v1 with an EXPLICIT
 * from identity. The caller is responsible for ownership (the platform
 * rejects spoofing with 403 regardless); the registry-driven wrapper
 * `sendViaWoosh` verifies ownership before calling this.
 */
export async function sendWooshOutbound(
  send: WooshOutboundSend,
  env?: EnvLike,
  deps?: WooshAdapterDeps,
): Promise<WooshSendResult> {
  const c = wooshMailConfig(env);
  if (!c.apiKey || !c.orgId) {
    return {
      status: "not_configured",
      reason: "WOOSH_MAIL_API_KEY / WOOSH_MAIL_ORG_ID unset — the Woosh outbound adapter is not connected.",
      adapterVersion: c.adapterVersion,
    };
  }
  const d = depsOf(deps);
  // EVERY send carries an idempotency key (caller's or an internal random
  // one) so the bounded retry below can never double-send.
  const idempotencyKey = String(send.idempotencyKey || "").trim() || crypto.randomUUID();
  let last: WooshSendResult = await sendOnce(c, { ...send, idempotencyKey }, idempotencyKey, d);
  for (let attempt = 1; attempt < EMAIL_RETRY.maxAttempts && isRetryableFailure(last); attempt++) {
    await sleep(EMAIL_RETRY.backoffMs[attempt - 1] ?? 2000);
    last = await sendOnce(c, { ...send, idempotencyKey }, idempotencyKey, d);
  }
  return last;
}

// ─── Sender identity resolution (registry-driven, ownership-verified) ────────

export interface WooshSenderResolution {
  ok: boolean;
  candidate: string;
  identityId: string | null;
  reason: string;
  /** "preflight_unavailable" = the identity list could not be read (e.g. a
   *  send-only key) — the caller may still attempt the send; the platform
   *  enforces ownership server-side. */
  preflight: "verified" | "not_owned" | "unavailable";
}

/** The registry-driven FROM candidate: the explicit env override wins, else
 *  the role's `<local>@<contactDomain>` address (the same identity table the
 *  whole product renders). */
export function wooshSenderCandidate(role: FunctionalEmailRole, env?: EnvLike): string {
  const c = wooshMailConfig(env);
  if (c.senderIdentityOverride) return c.senderIdentityOverride;
  const spec = FUNCTIONAL_ROLES.find((r) => r.role === role);
  return `${spec?.local || "noreply"}@${contactDomain(env)}`;
}

/**
 * Resolve + verify the sender identity for a role against the org's owned
 * identities (GET /api/v1/identities, read scope). Never fabricates:
 * not-owned is refused; an unreadable identity list is reported as
 * "unavailable" so the caller can decide (the platform still enforces).
 */
export async function resolveWooshSenderIdentity(
  role: FunctionalEmailRole,
  env?: EnvLike,
  deps?: WooshAdapterDeps,
): Promise<WooshSenderResolution> {
  const c = wooshMailConfig(env);
  const candidate = wooshSenderCandidate(role, env);
  if (!c.apiKey || !c.orgId) {
    return { ok: false, candidate, identityId: null, preflight: "unavailable", reason: "WOOSH_MAIL_API_KEY / WOOSH_MAIL_ORG_ID unset — ownership cannot be verified." };
  }
  const d = depsOf(deps);
  const raw = await wooshApiFetch(c, "/api/v1/identities?limit=100", { method: "GET", headers: authHeaders(c) }, d);
  if (!raw.ok) {
    const { reason } = classifyWooshSendFailure(raw.httpStatus, raw.bodyText, raw.kind);
    return { ok: false, candidate, identityId: null, preflight: "unavailable", reason: `Identity pre-flight unavailable — ${reason}` };
  }
  let data: any = null;
  try { data = raw.bodyText ? JSON.parse(raw.bodyText) : null; } catch { data = null; }
  const list: any[] = Array.isArray(data) ? data : Array.isArray(data?.identities) ? data.identities : [];
  const match = list.find((i) => String(i?.address || "").toLowerCase() === candidate.toLowerCase());
  if (!match) {
    return {
      ok: false,
      candidate,
      identityId: null,
      preflight: "not_owned",
      reason: `Sender ${candidate} is not an identity of this organisation — Woosh would reject the send as spoofing (403). Use WOOSH_MAIL_SENDER_IDENTITY to pin an owned identity, or provision the alias as an org identity (see docs/WOOSH_INTEGRATION_CONTRACT.md).`,
    };
  }
  if (String(match?.status || "active") !== "active") {
    return { ok: false, candidate, identityId: String(match.id || ""), preflight: "not_owned", reason: `Sender ${candidate} exists but is not active (status: ${String(match.status)}).` };
  }
  return { ok: true, candidate, identityId: String(match.id || ""), preflight: "verified", reason: "owned" };
}

// ─── Registry-driven send (the sendEmailCore seam entry) ─────────────────────

export async function sendViaWoosh(request: WooshSendRequest, env?: EnvLike, deps?: WooshAdapterDeps): Promise<WooshSendResult> {
  const c = wooshMailConfig(env);
  if (!c.apiKey || !c.orgId) {
    return {
      status: "not_configured",
      reason: "WOOSH_MAIL_API_KEY / WOOSH_MAIL_ORG_ID unset — the Woosh outbound adapter is configured but not connected.",
      adapterVersion: c.adapterVersion,
    };
  }

  // SENDER OWNERSHIP pre-flight: refuse a confirmed not-owned sender locally
  // (no spoof attempt); fall through on "unavailable" (send-only key) — the
  // platform enforces ownership server-side and a 403 is classified honestly.
  const resolution = await resolveWooshSenderIdentity(request.role, env, deps);
  if (resolution.preflight === "not_owned") {
    return { status: "sender_not_owned", reason: resolution.reason, candidate: resolution.candidate, adapterVersion: c.adapterVersion };
  }

  const headers: Record<string, string> = {};
  const replyTo = String(request.replyTo || "").trim();
  if (replyTo) headers["Reply-To"] = replyTo;

  return sendWooshOutbound({
    from: resolution.ok ? resolution.candidate : wooshSenderCandidate(request.role, env),
    to: request.to,
    subject: request.subject,
    html: request.htmlContent,
    headers,
    idempotencyKey: request.idempotencyKey,
  }, env, deps);
}

// ─── Outbound status retrieval (delivery tracking) ───────────────────────────

export type WooshOutboundLookup =
  | { ok: true; outbound: WooshOutboundRecord }
  | { ok: false; status: number | null; classification: WooshSendErrorClass; reason: string };

/** GET /api/v1/outbound/{id} — the outbound record with its CURRENT status. */
export async function getWooshOutbound(id: string, env?: EnvLike, deps?: WooshAdapterDeps): Promise<WooshOutboundLookup> {
  const c = wooshMailConfig(env);
  if (!c.apiKey) return { ok: false, status: null, classification: "auth", reason: "WOOSH_MAIL_API_KEY unset." };
  const d = depsOf(deps);
  const raw = await wooshApiFetch(c, `/api/v1/outbound/${encodeURIComponent(id)}`, { method: "GET", headers: authHeaders(c) }, d);
  if (raw.ok) {
    let data: any = null;
    try { data = raw.bodyText ? JSON.parse(raw.bodyText) : null; } catch { data = null; }
    const outbound = parseOutbound(data);
    if (outbound) return { ok: true, outbound };
    return { ok: false, status: raw.httpStatus, classification: "unknown", reason: "Outbound record unparseable." };
  }
  if (raw.httpStatus === 404) return { ok: false, status: 404, classification: "recipient", reason: "Outbound record not found." };
  const { classification, reason } = classifyWooshSendFailure(raw.httpStatus, raw.bodyText, raw.kind);
  return { ok: false, status: raw.httpStatus, classification, reason };
}

/** GET /api/v1/outbound?status=… — list outbound records (optionally filtered). */
export async function listWooshOutbound(status?: WooshOutboundStatus, env?: EnvLike, deps?: WooshAdapterDeps): Promise<{ ok: boolean; outbounds: WooshOutboundRecord[]; reason?: string }> {
  const c = wooshMailConfig(env);
  if (!c.apiKey) return { ok: false, outbounds: [], reason: "WOOSH_MAIL_API_KEY unset." };
  const d = depsOf(deps);
  const q = status ? `?status=${encodeURIComponent(status)}` : "";
  const raw = await wooshApiFetch(c, `/api/v1/outbound${q}`, { method: "GET", headers: authHeaders(c) }, d);
  if (!raw.ok) {
    const { reason } = classifyWooshSendFailure(raw.httpStatus, raw.bodyText, raw.kind);
    return { ok: false, outbounds: [], reason };
  }
  let data: any = null;
  try { data = raw.bodyText ? JSON.parse(raw.bodyText) : null; } catch { data = null; }
  const list: any[] = Array.isArray(data) ? data : Array.isArray(data?.outbound) ? data.outbound : Array.isArray(data?.outbounds) ? data.outbounds : [];
  return { ok: true, outbounds: list.map(parseOutbound).filter(Boolean) as WooshOutboundRecord[] };
}

// ─── Sender plan (registry parity, unchanged surface) ────────────────────────

export function wooshSenderPlan(env?: EnvLike): {
  currentSender: ReturnType<typeof senderIdentity>;
  functionalIdentities: { role: FunctionalEmailRole; local: string; label: string }[];
} {
  return {
    currentSender: senderIdentity(env),
    functionalIdentities: FUNCTIONAL_ROLES.map((r) => ({ role: r.role, local: r.local, label: r.label })),
  };
}

// ─── Webhook verification (the published v1 scheme — real verification) ──────

/**
 * The published v1 signing scheme (OpenAPI webhooks description, verified
 * live): `X-Woosh-Signature: t=<epoch-ms>,v1=HMAC-SHA256("<t>.<raw body>",
 * signingSecret)` — reject timestamps older than 5 minutes (replay
 * protection). Verification FAILS CLOSED: no secret, no pinned version, or
 * any mismatch → rejected. (Async because Web Crypto HMAC is promise-based;
 * callers await it.)
 */
const WOOSH_WEBHOOK_MAX_AGE_MS = 5 * 60 * 1000;

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function verifyWooshWebhook(
  rawBody: string,
  signatureHeader: string | null,
  _timestampHeader?: string | null,
  env?: EnvLike,
): Promise<{ verified: boolean; reason: string }> {
  const c = wooshMailConfig(env);
  if (!c.webhookSecret) return { verified: false, reason: "WOOSH_MAIL_WEBHOOK_SECRET unset — webhook rejected (fail-closed)." };
  if (!c.apiVersion) return { verified: false, reason: "WOOSH_MAIL_API_VERSION unset — signing scheme not pinned; webhook rejected (fail-closed)." };
  if (!signatureHeader) return { verified: false, reason: "X-Woosh-Signature header missing — webhook rejected (fail-closed)." };

  // Parse "t=<epoch-ms>,v1=<hex>" (tolerate whitespace; exactly one v1 tag).
  const m = String(signatureHeader).match(/^\s*t=(\d+)\s*,\s*v1=([0-9a-fA-F]+)\s*$/);
  if (!m) return { verified: false, reason: "X-Woosh-Signature malformed (expected t=<epoch-ms>,v1=<hex>) — webhook rejected." };
  const [, t, sig] = m;

  const age = Date.now() - Number(t);
  if (!Number.isFinite(Number(t)) || Math.abs(age) > WOOSH_WEBHOOK_MAX_AGE_MS) {
    return { verified: false, reason: "X-Woosh-Signature timestamp older than 5 minutes (replay protection) — webhook rejected." };
  }

  const expected = await hmacSha256Hex(c.webhookSecret, `${t}.${rawBody}`);
  if (constantTimeEqualHex(expected, sig)) {
    return { verified: true, reason: "HMAC-SHA256 verified against the pinned v1 scheme." };
  }
  return { verified: false, reason: "HMAC-SHA256 mismatch — webhook rejected (fail-closed)." };
}

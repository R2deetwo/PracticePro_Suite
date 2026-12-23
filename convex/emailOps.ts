/**
 * emailOps — provisioning + provider operations for the CENTRAL email
 * registry (2026-12-23 round: "F. Remaining work — provision aliases as
 * Woosh identities + set EMAIL_* overrides; branded From; Brevo event
 * tracking confirmation").
 *
 * TRUST SHAPE: internal functions only — invocable solely with the
 * production deploy key (the email-registry-ops workflow), never from a
 * client. Same model as emailE2ETest (which stays the SEND-side test rig;
 * this module is the CONFIG-side ops surface).
 *
 * WHAT IT DOES (all zero-budget, on the owner's existing infrastructure):
 *   1. opsStatus / currentSender — registry snapshot WITHOUT secrets
 *      (founder-panel parity for the ops run log).
 *   2. wooshProbe — live capability probe of the owner's Woosh platform:
 *      health, Workspaces v1 whoami with every configured credential,
 *      domain + identity inventory (evidence, no secrets echoed).
 *   3. provisionWooshAliases — creates the six functional aliases as
 *      Woosh identities. v1 typed identities (kind mailbox, platform
 *      domain, storage enabled — persistent) preferred; the legacy
 *      receive-only inbox API is the honest fallback (messages cap at
 *      72h TTL there — recorded per item, never presented as persistent).
 *      Idempotent: existing identities/inboxes are detected, not duplicated.
 *   4. verifyAliasReceive — controlled delivery proof to an alias: send
 *      through the SAME internal.communications.sendEmailCore production
 *      path, then long-poll BOTH read lanes (legacy inbox, v1 messages)
 *      until the marker arrives. strict=true throws on failure (used by
 *      the sender-flip gate so a bad flip auto-rolls back).
 *   5. brevoSenderPrepare — ensures noreply@<mail domain> exists as a
 *      sender on the Brevo account (GET /v3/senders, POST /v3/senders
 *      when missing) BEFORE the env flip touches production sending.
 *   6. brevoEventProbe — transactional event-tracking confirmation:
 *      per-message event feed plus the account-wide feed, counts only
 *      (no recipient addresses, no secrets).
 *
 * SECRETS DISCIPLINE: every credential stays inside this module. Outputs
 * carry addresses, ids, booleans, statuses and short error snippets —
 * never a key, token or Authorization header. The legacy inbox token is
 * discarded on receipt.
 */
import { internalAction } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  FUNCTIONAL_ROLES,
  senderIdentity,
  ownerNotifyAddress,
  emailProvider,
  contactDomain,
  functionalAddress,
  registryWarnings,
  type FunctionalEmailRole,
} from "./emailRegistry";
import { wooshBaseUrl, wooshMailDomain } from "./woosh";
import { fetchBrevoEvents, VERDICT_FROM_EVENTS } from "./emailE2ETest";

import {
  functionalAliasSpecs,
  decideProvisionPath,
  summarizeEventsByName,
  bodyPreview,
} from "./emailOpsModel";

// ─── Shared internals ────────────────────────────────────────────────────────

interface WhooshCreds {
  legacyKey?: string;
  orgKey?: string;
}

function whooshCreds(): WhooshCreds {
  return {
    legacyKey: process.env.WOOSH_API_KEY || undefined,
    orgKey: process.env.WOOSH_MAIL_API_KEY || undefined,
  };
}

function brevoKey(): string | undefined {
  return process.env.PracticePro_Vega_Mailer || process.env.BREVO_API_KEY || undefined;
}

async function whooshFetch(
  path: string,
  creds: WhooshCreds,
  init: RequestInit = {},
  which: "legacy" | "org" = "legacy",
  /** Per-inbox capability token (Bearer) — used for inboxes this action
   *  created on the anonymous lane; stays in-memory, never logged. */
  bearer?: string,
): Promise<{ ok: boolean; status: number; data: any; text: string }> {
  const key = which === "org" ? creds.orgKey : creds.legacyKey;
  const auth: Record<string, string> = bearer
    ? { Authorization: `Bearer ${bearer}` }
    : key
      ? { "X-API-Key": key }
      : {};
  const res = await fetch(`${wooshBaseUrl()}${path}`, {
    ...init,
    headers: { ...auth, "content-type": "application/json", ...(init.headers || {}) },
  });
  const text = await res.text().catch(() => "");
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data, text };
}

function listFrom(data: any, field: string): any[] {
  if (Array.isArray(data)) return data;
  return Array.isArray(data?.[field]) ? data[field] : [];
}

// ─── 1. Registry snapshots (no secrets) ─────────────────────────────────────

export const opsStatus = internalAction({
  args: {},
  handler: async (_ctx): Promise<Record<string, unknown>> => {
    const e = process.env as Record<string, string | undefined>;
    const sender = senderIdentity(e);
    const provider = emailProvider(e);
    const roles = FUNCTIONAL_ROLES.map((r) => {
      const resolved = functionalAddress(r.role, e);
      return {
        role: r.role,
        address: resolved.address,
        configured: resolved.configured,
        source: resolved.source,
        overrideSet: Boolean(String(e[r.envVar] || "").trim()),
      };
    });
    return {
      stamp: new Date().toISOString(),
      contactDomain: contactDomain(e),
      sender: { email: sender.email, name: sender.name, legacy: sender.legacy, source: sender.source },
      ownerNotify: { address: ownerNotifyAddress(e), note: "internal operational recipient — not a public contact" },
      provider,
      roles,
      warnings: registryWarnings(e).slice(0, 10),
      woosh: {
        legacyKeySet: Boolean(e.WOOSH_API_KEY),
        orgKeySet: Boolean(e.WOOSH_MAIL_API_KEY),
        orgIdSet: Boolean(e.WOOSH_MAIL_ORG_ID),
        baseUrl: wooshBaseUrl(),
        mailDomain: wooshMailDomain(),
      },
      brevo: {
        apiKeySet: Boolean(brevoKey()),
        keyVarName: e.PracticePro_Vega_Mailer ? "PracticePro_Vega_Mailer" : e.BREVO_API_KEY ? "BREVO_API_KEY" : null,
      },
    };
  },
});

/** The From: address production would use right now (public data — it is on
 *  every email). Used to capture the pre-flip value for safe rollback. */
export const currentSender = internalAction({
  args: {},
  handler: async (_ctx): Promise<{ email: string; name: string; legacy: boolean; source: string }> => {
    const s = senderIdentity(process.env as Record<string, string | undefined>);
    return { email: s.email, name: s.name, legacy: s.legacy, source: s.source };
  },
});

/** Plain-string variant for shell capture in the ops workflow (`tr -d '"'`):
 *  one unambiguous line, no JSON parsing needed. */
export const currentSenderEmail = internalAction({
  args: {},
  handler: async (_ctx): Promise<string> =>
    senderIdentity(process.env as Record<string, string | undefined>).email,
});

// ─── 2. Woosh live probe (evidence only — no writes) ────────────────────────

export const wooshProbe = internalAction({
  args: {},
  handler: async (_ctx): Promise<Record<string, unknown>> => {
    const creds = whooshCreds();
    const out: Record<string, unknown> = { stamp: new Date().toISOString(), baseUrl: wooshBaseUrl() };

    const health = await fetch(`${wooshBaseUrl()}/api/health`).then((r) => r.json().catch(() => null)).catch(() => null);
    out.health = bodyPreview(health, 200);

    // Workspaces v1 whoami with each configured credential — this is the
    // decisive probe: can ANY deployment credential drive the v1 API?
    for (const [lane, key] of [["org", creds.orgKey], ["legacy", creds.legacyKey]] as const) {
      if (!key) {
        out[`whoami_${lane}_key`] = "not-set";
        continue;
      }
      const r = await whooshFetch("/api/v1/whoami", creds, {}, lane === "org" ? "org" : "legacy");
      out[`whoami_${lane}_key`] = { ok: r.ok, status: r.status, body: bodyPreview(r.data, 400) };
    }

    // Inventory with whichever lane works (prefer org key).
    const lane: "org" | "legacy" | null = creds.orgKey ? "org" : creds.legacyKey ? "legacy" : null;
    if (lane) {
      const dom = await whooshFetch("/api/v1/domains", creds, {}, lane);
      out.domains = { ok: dom.ok, status: dom.status, body: bodyPreview(dom.data, 600) };
      const ids = await whooshFetch("/api/v1/identities?limit=100", creds, {}, lane);
      const identities = listFrom(ids.data, "identities").map((i: any) => ({
        id: String(i?.id || ""),
        address: String(i?.address || ""),
        kind: String(i?.kind || ""),
        status: String(i?.status || ""),
        createdAt: String(i?.createdAt || i?.created_at || ""),
      }));
      out.identities = { ok: ids.ok, status: ids.status, count: identities.length, identities };
      // Plan/identity quota evidence — the discriminator between "creation
      // refused for name-claim reasons (409 per alias)" and "creation
      // refused because the org's identity allowance is already exhausted".
      if (lane === "org") {
        const usage = await whooshFetch("/api/v1/usage", creds, {}, lane);
        const u = usage.data?.usage ?? {};
        out.usage = {
          ok: usage.ok,
          status: usage.status,
          plan: usage.data?.org?.plan ?? null,
          entities: u.entities ?? null,
          planLimits: u.planLimits ?? null,
          todayApiCalls: u.today?.api_calls ?? null,
        };
      }
    } else {
      out.domains = "no-credential";
      out.identities = "no-credential";
    }
    return out;
  },
});

// ─── 3. Alias provisioning (idempotent; v1 identities → legacy fallback) ────

export type AliasItemState = "created" | "already-present" | "failed" | "claimed-elsewhere";

export interface AliasProvisionItem {
  role: FunctionalEmailRole;
  address: string;
  method: "v1-identity" | "legacy-inbox" | "none";
  state: AliasItemState;
  identityId?: string;
  persistent?: boolean;
  status?: number;
  error?: string;
}

export const provisionWooshAliases = internalAction({
  args: {
    dryRun: v.optional(v.boolean()),
    // Controlled delivery proof per freshly created alias: one marker email
    // through the production send path, arrival read with the per-inbox
    // token (in-memory only), then the inbox is emptied so real mail starts
    // clean. Items that pre-existed cannot be read this run (no read
    // credential) — reported honestly as deliveryVerified: null.
    verifyDelivery: v.optional(v.boolean()),
    clearAfterVerify: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<Record<string, unknown>> => {
    const creds = whooshCreds();
    const mailDomain = wooshMailDomain();
    const specs = functionalAliasSpecs(mailDomain);
    const items: AliasProvisionItem[] = [];
    const notes: string[] = [];
    // Per-inbox capability tokens for inboxes created THIS run — strictly
    // in-memory, used only for the arrival read, never returned or logged.
    const inboxTokens = new Map<string, string>();

    // Which credential can drive the Workspaces v1 API?
    let v1Lane: "org" | "legacy" | null = null;
    if (creds.orgKey) {
      const r = await whooshFetch("/api/v1/whoami", creds, {}, "org");
      if (r.ok) v1Lane = "org";
    }
    if (!v1Lane && creds.legacyKey) {
      const r = await whooshFetch("/api/v1/whoami", creds, {}, "legacy");
      if (r.ok) v1Lane = "legacy";
    }

    // Existing v1 identities (idempotency set).
    const existingV1 = new Map<string, any>();
    if (v1Lane) {
      const r = await whooshFetch("/api/v1/identities?limit=100", creds, {}, v1Lane);
      for (const i of listFrom(r.data, "identities")) {
        if (i?.address) existingV1.set(String(i.address).toLowerCase(), i);
      }
    }

    for (const spec of specs) {
      const item: AliasProvisionItem = { role: spec.role, address: spec.address, method: "none", state: "failed" };

      // Preferred lane: persistent typed identity on the platform domain.
      if (v1Lane) {
        const existing = existingV1.get(spec.address.toLowerCase());
        if (existing) {
          item.method = "v1-identity";
          item.state = "already-present";
          item.identityId = String(existing.id || "");
          item.persistent = true;
          items.push(item);
          continue;
        }
        if (!args.dryRun) {
          const res = await whooshFetch(
            "/api/v1/identities",
            creds,
            {
              method: "POST",
              body: JSON.stringify({
                kind: "mailbox",
                localPart: spec.local,
                // 2026-12-23 run #9 evidence: an explicit `domain` here is
                // refused with 404 for ALL six aliases. The shared platform
                // domain row belongs to the platform-owner org (probe:
                // domains[].org_id ≠ whoami org.id), and this org owns no
                // domain row — so an org-scoped domain lookup 404s. The v1
                // spec marks `domain` "optional; platform domain by
                // default"; the org's existing mailboxes prove creation on
                // the platform default works. Omit the field.
                displayName: spec.displayName,
                storageEnabled: true,
              }),
            },
            v1Lane,
          );
          if (res.ok) {
            item.method = "v1-identity";
            item.state = "created";
            item.identityId = String(res.data?.id || "");
            item.persistent = true;
            items.push(item);
            continue;
          }
          // Platform domain might be org-read-only for identities — fall
          // through to the legacy lane and record why (body preview gives
          // the platform's own refusal reason: reserved name vs quota vs
          // org-claim — the 2026-12-23 run #11 evidence needed exactly this).
          notes.push(`${spec.local}: v1 identity create refused (${res.status}) ${
            bodyPreview(res.data, 200) || res.text.slice(0, 160)
          } — trying legacy inbox`);
        } else {
          item.method = "v1-identity";
          item.state = "failed";
          item.error = "dry-run: not created yet";
          items.push(item);
          continue;
        }
      } else if (args.dryRun) {
        item.method = v1Lane ? "v1-identity" : "legacy-inbox";
        item.state = "failed";
        item.error = "dry-run: not created yet";
        items.push(item);
        continue;
      }

      // Honest fallback: legacy receive-only inbox (public name-claimable
      // address; message TTL caps at 72h — NEVER presented as persistent).
      const created = await whooshFetch(
        "/api/inbox",
        creds,
        { method: "POST", body: JSON.stringify({ localPart: spec.local, ttl: 4320 }) },
        "legacy",
      );
      item.method = "legacy-inbox";
      item.persistent = false;
      if (created.ok) {
        item.state = "created";
        const token = String(created.data?.token || "");
        if (token) inboxTokens.set(spec.address, token); // in-memory only
        items.push(item);
        continue;
      }
      const conflictish = created.status === 409 || created.status === 422 || /exist|taken|collision/i.test(created.text);
      if (conflictish) {
        const read = await whooshFetch(`/api/inbox/${encodeURIComponent(spec.address)}`, creds, {}, "legacy");
        item.state = read.ok ? "already-present" : "claimed-elsewhere";
        item.status = read.status;
        if (!read.ok) item.error = `exists elsewhere; read with this key failed (${read.status})`;
        items.push(item);
        continue;
      }
      item.state = "failed";
      item.status = created.status;
      item.error = created.text.slice(0, 160);
      items.push(item);
    }

    const allProvisioned = items.every((i) => i.state === "created" || i.state === "already-present");
    const persistentEverywhere = items.every((i) => i.persistent === true);

    // ── Controlled delivery proof (freshly created aliases only) ──────
    let delivery: Record<string, unknown> | null = null;
    if (args.verifyDelivery && inboxTokens.size > 0) {
      const firm = await ctx.runQuery(internal.emailE2ETest.resolveE2EFirm, {});
      if (!firm.firmId) {
        delivery = { verified: 0, error: "No firm resolvable — no send was attempted." };
      } else {
        const results: Array<Record<string, unknown>> = [];
        for (const item of items) {
          const token = inboxTokens.get(item.address);
          if (!token || !(item.state === "created")) {
            results.push({ address: item.address, deliveryVerified: null, note: "no read credential this run (pre-existing or unverified item)" });
            continue;
          }
          const marker = `PP-ALIAS-${item.role}-${Date.now()}`;
          const subject = `PracticePro ${item.role} alias delivery check ${marker}`;
          const sendResult: any = await ctx.runAction(internal.communications.sendEmailCore, {
            to: item.address,
            toName: `Alias verification (${item.role})`,
            subject,
            htmlContent: `<div style="font-family:Arial,Helvetica,sans-serif"><p>Controlled delivery test to the owner's own infrastructure — no third party.</p><p>Marker: <b>${marker}</b> (sent ${new Date().toISOString()})</p></div>`,
            firmId: firm.firmId,
            senderName: firm.firmName || "PracticePro",
          });
          let verified = false;
          let observedFrom = "";
          let waitedMs = 0;
          const deadline = Date.now() + 60000;
          while (Date.now() < deadline && !verified) {
            const remaining = Math.ceil((deadline - Date.now()) / 1000);
            const read = await whooshFetch(
              `/api/inbox/${encodeURIComponent(item.address)}?wait_for=${Math.min(25, Math.max(1, remaining))}`,
              creds,
              {},
              "legacy",
              token,
            );
            const messages = listFrom(read.data, "messages");
            const hit = messages.find((m: any) => String(m?.subject || "").includes(marker));
            if (hit) {
              verified = true;
              observedFrom = String(hit.from || "");
              waitedMs = 60000 - (deadline - Date.now());
              break;
            }
            if (remaining <= 3) break;
            await new Promise((r) => setTimeout(r, 2000));
          }
          if (verified && args.clearAfterVerify) {
            await whooshFetch(`/api/inbox/${encodeURIComponent(item.address)}`, creds, { method: "DELETE" }, "legacy", token);
          }
          results.push({
            address: item.address,
            sendAccepted: Boolean(sendResult?.success),
            providerMessageId: sendResult?.messageId || null,
            deliveryVerified: verified,
            observedFrom,
            waitedMs,
            cleared: Boolean(verified && args.clearAfterVerify),
          });
        }
        delivery = {
          verified: results.filter((r) => r.deliveryVerified === true).length,
          attempted: results.length,
          results,
          note: "Arrival read uses the per-inbox capability token created this run — the token is never returned or logged.",
        };
      }
    }

    return {
      stamp: new Date().toISOString(),
      dryRun: Boolean(args.dryRun),
      v1Lane: v1Lane || "none",
      path: decideProvisionPath({
        orgKeyPresent: Boolean(creds.orgKey),
        legacyKeyPresent: Boolean(creds.legacyKey),
        legacyKeyV1Ok: v1Lane === "legacy",
      }),
      items,
      allProvisioned,
      persistentEverywhere,
      delivery,
      notes,
      ...(persistentEverywhere ? {} : {
        limitation: "legacy-inbox lane: message TTL caps at 72h (receive-only API) — upgrade path: platform owner mints a wsk_ org key, identities are then persistent typed mailboxes",
      }),
    };
  },
});

// ─── 4. Controlled alias delivery proof ─────────────────────────────────────

export const verifyAliasReceive = internalAction({
  args: {
    address: v.optional(v.string()),
    pollSeconds: v.optional(v.number()),
    strict: v.optional(v.boolean()),
    // When true, the target is a FRESH anonymous-lane inbox created inside
    // this action (random local part, 24h TTL). Used by the sender-flip
    // verification: no alias read credential is needed, the per-inbox token
    // stays in-memory, and the observed From: of the received message is
    // returned as evidence (branded-From proof).
    freshInbox: v.optional(v.boolean()),
    clearAfterVerify: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<Record<string, unknown>> => {
    const creds = whooshCreds();
    const mailDomain = wooshMailDomain();
    let inboxToken: string | undefined;
    let target = String(args.address || "").trim();
    if (args.freshInbox) {
      const rand = Math.random().toString(36).slice(2, 8);
      const created = await whooshFetch(
        "/api/inbox",
        creds,
        { method: "POST", body: JSON.stringify({ localPart: `pp-verify-${rand}`, ttl: 1440 }) },
        "legacy",
      );
      if (!created.ok) {
        const fail = { success: false, error: `fresh inbox creation failed (${created.status}): ${created.text.slice(0, 120)}` };
        if (args.strict) throw new Error(JSON.stringify(fail));
        return fail;
      }
      target = String(created.data?.address || "");
      inboxToken = String(created.data?.token || "") || undefined;
    }
    if (!target) target = functionalAliasSpecs(mailDomain)[0].address;
    const stamp = new Date().toISOString();
    const marker = `PP-ALIAS-${Date.now()}`;
    const subject = `PracticePro alias delivery check ${marker}`;

    const firm = await ctx.runQuery(internal.emailE2ETest.resolveE2EFirm, {});
    if (!firm.firmId) {
      const fail = { success: false, error: "No firm resolvable for the send — create a firm first.", marker, to: target };
      if (args.strict) throw new Error(JSON.stringify(fail));
      return fail;
    }

    const html = [
      `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;">`,
      `<h2 style="color:#1e293b;margin-bottom:4px;">PracticePro alias verification</h2>`,
      `<p style="color:#475569;">Controlled delivery test to the owner's own infrastructure (no third party).</p>`,
      `<p>Marker: <b>${marker}</b><br/>Sent at (UTC): ${stamp}</p>`,
      `<p style="color:#64748b;font-size:13px;">Path: internal.communications.sendEmailCore → Brevo → ${target}</p>`,
      `</div>`,
    ].join("");

    const sendResult: any = await ctx.runAction(internal.communications.sendEmailCore, {
      to: target,
      toName: `Alias verification (${target})`,
      subject,
      htmlContent: html,
      firmId: firm.firmId,
      senderName: firm.firmName || "PracticePro",
    });

    const success = Boolean(sendResult?.success);
    const BREVO_API_KEY = brevoKey();
    const events =
      success && sendResult?.messageId && BREVO_API_KEY
        ? await fetchBrevoEvents(BREVO_API_KEY, String(sendResult.messageId), Math.min(120, Math.max(10, args.pollSeconds ?? 45)))
        : { ok: false, events: [] as { name: string; at: string | null; email?: string }[], error: "no messageId or key" };

    // Arrival: long-poll BOTH read lanes until the marker surfaces.
    const pollSeconds = Math.min(180, Math.max(20, args.pollSeconds ?? 60));
    const deadline = Date.now() + pollSeconds * 1000;
    let arrived = false;
    let arrivalLane: "legacy-inbox" | "v1-messages" | "none" = "none";
    let matchedSubject = "";
    let snippet = "";
    let waitedMs = 0;
    let observedFrom = "";

    while (Date.now() < deadline && !arrived) {
      const remaining = Math.ceil((deadline - Date.now()) / 1000);
      // Lane A: legacy inbox read (works with the in-memory token of a fresh
      // inbox, or with the scoped key for inboxes it owns).
      const legacy = await whooshFetch(
        `/api/inbox/${encodeURIComponent(target)}?wait_for=${Math.min(25, Math.max(1, remaining))}`,
        creds,
        {},
        "legacy",
        inboxToken,
      );
      const legacyMessages = listFrom(legacy.data, "messages");
      const hit = legacyMessages.find((m: any) => String(m?.subject || "").includes(marker));
      if (hit) {
        arrived = true;
        arrivalLane = "legacy-inbox";
        matchedSubject = String(hit.subject || "");
        observedFrom = String(hit.from || "");
        const full = await whooshFetch(`/api/message/${encodeURIComponent(String(hit.id))}`, creds, {}, "legacy", inboxToken);
        snippet = String(full.data?.bodyText || "").slice(0, 200);
        break;
      }
      // Lane B: Workspaces v1 stored mail for the org (works when the alias
      // is a v1 identity — find it by address, list its messages).
      const lane: "org" | "legacy" | null = creds.orgKey ? "org" : creds.legacyKey ? "legacy" : null;
      if (lane) {
        const ids = await whooshFetch("/api/v1/identities?limit=100", creds, {}, lane);
        const identity = listFrom(ids.data, "identities").find(
          (i: any) => String(i?.address || "").toLowerCase() === target.toLowerCase(),
        );
        if (identity?.id) {
          const msgs = await whooshFetch(`/api/v1/messages?identityId=${encodeURIComponent(String(identity.id))}&limit=10`, creds, {}, lane);
          const v1Messages = listFrom(msgs.data, "messages");
          const v1Hit = v1Messages.find((m: any) => String(m?.subject || "").includes(marker));
          if (v1Hit) {
            arrived = true;
            arrivalLane = "v1-messages";
            matchedSubject = String(v1Hit.subject || "");
            const full = await whooshFetch(`/api/v1/messages/${encodeURIComponent(String(v1Hit.id))}`, creds, {}, lane);
            snippet = String(full.data?.bodyText || full.data?.text || "").slice(0, 200);
            waitedMs = Date.now() + 0;
            break;
          }
        }
      }
      if (remaining <= 3) break;
      await new Promise((r) => setTimeout(r, 3000));
    }

    if (arrived && args.clearAfterVerify) {
      await whooshFetch(`/api/inbox/${encodeURIComponent(target)}`, creds, { method: "DELETE" }, "legacy", inboxToken);
    }

    const verdict: Record<string, unknown> = {
      success,
      marker,
      stamp,
      to: target,
      freshInbox: Boolean(args.freshInbox),
      send: { success, messageId: sendResult?.messageId || null, error: sendResult?.error || null },
      brevoEvents: { ok: events.ok, status: events.status, byEvent: summarizeEventsByName(events.events || []), error: (events as any).error || null },
      brevoVerdict: VERDICT_FROM_EVENTS(events.events || []),
      arrival: { arrived, lane: arrivalLane, matchedSubject, snippet, waitedMs, observedFrom },
      note: "Brevo ACCEPTANCE is not inbox delivery — arrival here is the proof lane.",
    };
    if (args.strict && !(success && arrived)) {
      throw new Error(`ALIAS-VERIFY-FAILED: ${JSON.stringify(verdict)}`);
    }
    return verdict;
  },
});

// ─── 5. Brevo sender prepare (BEFORE the env flip) ──────────────────────────

export const brevoSenderPrepare = internalAction({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (_ctx, args): Promise<Record<string, unknown>> => {
    const key = brevoKey();
    if (!key) return { ok: false, error: "Brevo API key missing on this deployment." };
    const mailDomain = wooshMailDomain();
    const targetEmail = `noreply@${mailDomain}`;

    const listRes = await fetch("https://api.brevo.com/v3/senders", {
      headers: { "Accept": "application/json", "api-key": key },
    });
    const listText = await listRes.text();
    let listData: any = null;
    try {
      listData = JSON.parse(listText);
    } catch {
      listData = null;
    }
    const senders = listFrom(listData, "senders").map((s: any) => {
      const flags: Record<string, boolean> = {};
      for (const [k, v2] of Object.entries(s || {})) {
        if (typeof v2 === "boolean") flags[k] = v2 as boolean;
      }
      return { id: s?.id ?? null, name: String(s?.name || ""), email: String(s?.email || ""), ...flags };
    });
    const wooshDomainSenders = senders.filter((s) => s.email.endsWith(`@${mailDomain}`));
    const target = senders.find((s) => s.email.toLowerCase() === targetEmail);

    const result: Record<string, unknown> = {
      stamp: new Date().toISOString(),
      targetEmail,
      existingCount: senders.length,
      wooshDomainSenders,
      targetExists: Boolean(target),
      dryRun: Boolean(args.dryRun),
    };
    if (target) {
      result.usable = (target as any).verified !== false;
      return result;
    }
    if (args.dryRun) return result;

    const createRes = await fetch("https://api.brevo.com/v3/senders", {
      method: "POST",
      headers: { "Accept": "application/json", "content-type": "application/json", "api-key": key },
      body: JSON.stringify({ name: "PracticePro Systems", email: targetEmail }),
    });
    const createText = await createRes.text();
    let createData: any = null;
    try {
      createData = JSON.parse(createText);
    } catch {
      createData = null;
    }
    result.createStatus = createRes.status;
    result.created = createRes.ok;
    result.createResponse = bodyPreview(createData, 300);
    result.usable = createRes.ok;
    if (!createRes.ok) result.note = "sender creation refused — do NOT flip BREVO_SENDER_EMAIL; record the owner-side step";
    return result;
  },
});

// ─── 6. Brevo transactional event-tracking probe (F3 evidence) ──────────────

export const brevoEventProbe = internalAction({
  args: { messageId: v.optional(v.string()), eventPollSeconds: v.optional(v.number()) },
  handler: async (_ctx, args): Promise<Record<string, unknown>> => {
    const key = brevoKey();
    if (!key) return { ok: false, error: "Brevo API key missing on this deployment." };
    const out: Record<string, unknown> = { stamp: new Date().toISOString() };

    if (args.messageId) {
      const per = await fetchBrevoEvents(key, String(args.messageId), Math.min(60, Math.max(5, args.eventPollSeconds ?? 15)));
      out.perMessage = {
        ok: per.ok,
        status: per.status,
        byEvent: summarizeEventsByName(per.events),
        events: per.events.map((e) => ({ name: e.name, at: e.at })), // no recipient addresses
        error: per.error || null,
      };
    }

    // Account-wide feed — proves whether transactional event tracking is
    // ON for the account at all (any recent event = tracking works).
    const res = await fetch("https://api.brevo.com/v3/smtp/statistics/events?limit=25&sort=desc", {
      headers: { "Accept": "application/json", "api-key": key },
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    const events = listFrom(data, "events").map((e: any) => ({
      name: String(e?.event || "unknown"),
      at: e?.ts ? new Date(e.ts * 1000).toISOString() : null,
    }));
    out.accountFeed = {
      status: res.status,
      endpointAvailable: res.ok,
      eventCount: events.length,
      byEvent: summarizeEventsByName(events),
      window: events.length
        ? { first: events[events.length - 1]?.at, last: events[0]?.at }
        : null,
      error: res.ok ? null : text.slice(0, 200),
    };
    if (res.ok && events.length) {
      out.confirmation = "TRANSACTIONAL EVENT TRACKING ACTIVE — events are flowing for this account";
    } else if (res.ok) {
      out.confirmation = "Feed reachable but returned no events in the window — tracking may still be enabled; judge with perMessage";
    } else {
      out.confirmation = "Account-wide feed unavailable — record the Brevo dashboard step (zero cost)";
    }
    return out;
  },
});

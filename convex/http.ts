import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { geminiModelPath } from "../src/utils/geminiModelTag";
// ─── R2.1 (2026-12-23): deliberate rate limits on the remaining public ──────
// routes. The AI proxy, landing chat, portal verification, gatehouse, Sentry
// sync and shortlet booking were already fenced; three routes were not:
//   • /api/agent/inspect  — secret-gated, but the secret check itself was
//     brute-forceable at line rate (and it enumerates routes/schema).
//   • /api/observability/drill — secret-gated, writes error rows; a loop
//     would flood the watchdog the drill exists to test.
//   • /unsubscribe — token-verified, but a replay loop hammers
//     recordOptOut writes (rate-limit row churn).
// Identity: the caller IP (x-forwarded-for, first hop) — the same trusted
// signal the IP-block list uses. Enforcement failure fails CLOSED (these
// routes are unauthenticated by design).
async function clientIpOf(request: Request): Promise<string> {
  const fwd = request.headers.get("x-forwarded-for") || "";
  return fwd.split(",")[0].trim();
}

async function enforceHttpRateLimit(
  ctx: any,
  request: Request,
  key: string,
  maxRequests: number,
  windowMs: number,
): Promise<boolean> {
  const ip = await clientIpOf(request);
  const scopedKey = ip ? `${key}:${ip}` : key;
  try {
    return await ctx.runMutation(internal.securityHelpers.consumeRateLimit, {
      key: scopedKey,
      maxRequests,
      windowMs,
    });
  } catch {
    return false;
  }
}

const HTTP_RATE = {
  AGENT_INSPECT: { maxRequests: 30, windowMs: 60_000 },
  OBSERVABILITY_DRILL: { maxRequests: 10, windowMs: 60_000 },
  UNSUBSCRIBE: { maxRequests: 20, windowMs: 60_000 },
} as const;

import { internal } from "./_generated/api";
import { handleChakraWebhook } from "./sentryWebhook";
// SENTRY EXTERNAL SYNC (standalone plan Phase 1): the external PMS's
// HMAC-signed push door for unit/resident accessStatus.
import { handleSentrySyncWebhook } from "./sentryExternalSync";
import { handlePaystackWebhookImpl } from "./paystack";
import { decodeUnsubscribeToken } from "./emailBranding";
import { verifyReplyToken } from "./pushReplyAuth";
import { resolveUserBySessionToken } from "./sessions";
import { handleLandingChat } from "./landingChat";
import { sha256Hex } from "./sha256";
// QA TEST HARNESS (Atrium E2E programme, 2026-12-24) — staging-only,
// x-qa-seed-key gated routes for the deterministic fixture seed, the
// run/event ledger and the owner-facing export. QA_SEED_KEY must exist
// ONLY on the staging deployment; never set it in production.
import {
  qaSeedHandler,
  qaRunHandler,
  qaEventsHandler,
  qaFinalizeHandler,
  qaGetRunHandler,
  qaSignupCodeHandler,
  qaResetHandler,
  qaOptionsHandler,
} from "./qaTestHarness";

const http = httpRouter();

// Landing-page AI chat (ALOA/ARIA on the marketing sites) — the PUBLIC,
// rate-limited engine. Unlike /ai/stream below it needs no session: the
// visitor is anonymous, fenced by CORS allow-list + per-IP hourly/daily
// rate limits + a global daily cap (see convex/landingChat.ts). Owner
// direction 2026-11-18: the website assistant is a real AI, with the
// client-side topic catalogue kept as grounding reference + fallback.
//
// ROOT-CAUSE FIX (owner report 2026-11-20, "STILL canned answers"): the
// route was registered POST-ONLY, so Convex's httpRouter answered every
// CORS PREFLIGHT (OPTIONS) with 404 "No matching routes found" — the
// handler's OPTIONS branch below was DEAD CODE. Browsers must preflight a
// cross-origin application/json POST, so EVERY browser visitor's fetch
// failed before leaving the ground and the panel silently fell back to
// the canned catalogue, while curl/server-side callers (no preflight)
// kept "verifying" the endpoint as live. The route is now registered for
// BOTH methods — the handler branches on request.method.
http.route({
  path: "/ai/landing-chat",
  method: "POST",
  handler: handleLandingChat,
});
http.route({
  path: "/ai/landing-chat",
  method: "OPTIONS",
  handler: handleLandingChat,
});

// Webhook endpoint to receive replies from tenants via Chakra Chat
http.route({
  path: "/chakra/webhook",
  method: "POST",
  handler: handleChakraWebhook,
});

// Sentry external sync — the external PMS pushes unit/resident accessStatus.
// Fail-closed HMAC (X-Sentry-Sync-Signature-256 over the raw body with
// SENTRY_SYNC_WEBHOOK_SECRET) — the same contract as /chakra/webhook.
http.route({
  path: "/sentry/sync",
  method: "POST",
  handler: handleSentrySyncWebhook,
});

// Paystack webhook — receives payment confirmation events.
// DORMANT until PAYSTACK_ENABLED=true AND PAYSTACK_SECRET_KEY are set.
// When active, this is the ONLY path that sets invoice status to 'Paid'
// for Paystack transactions (not the client-side auto-flip).
//
// R17: wrapped with error capture — webhook failures are money-adjacent and
// previously vanished silently (the round-9 pattern: one symptom, weeks of
// quiet breakage). Captured to error_events (+Sentry if configured); the
// 500 response asks Paystack to retry, which is standard webhook semantics.
http.route({
  path: "/paystack/webhook",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    try {
      return await handlePaystackWebhookImpl(ctx, request);
    } catch (err: any) {
      try {
        await ctx.runMutation(internal.observability.captureWebhookError, {
          name: "paystack:webhook",
          message: String(err?.message || err).slice(0, 2000),
          context: JSON.stringify({
            signaturePresent: !!request.headers.get("x-paystack-signature"),
            contentType: request.headers.get("content-type") ?? undefined,
            url: request.url,
          }),
        });
      } catch { /* reporting must never worsen the failure */ }
      return new Response(JSON.stringify({ error: "Webhook handler failure" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  }),
});

// /ai/stream — same preflight fix as /ai/landing-chat above: the handler's
// OPTIONS branch was dead code on a POST-only route, so browser callers
// (the viaServerProxy AI mode) could never pass preflight. Handler
// extracted to a const so it can serve both method registrations.
const handleAiStream = httpAction(async (ctx, request) => {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization, x-session-token",
        },
      });
    }
    // ── ROUND A (H18): session auth on the AI proxy. ──────────────────
    //    /ai/stream previously spent the platform Gemini key for
    //    UNAUTHENTICATED callers from any origin. Every call now requires
    //    a valid bearer session (Authorization: Bearer <token> or
    //    x-session-token), resolved through the action-safe session
    //    lookup. A client-supplied `apiKey` in the body still works, but
    //    only for an authenticated caller.
    const authHeader = request.headers.get("Authorization") || "";
    const bearer = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : request.headers.get("x-session-token") || "";
    const sessionUser = bearer ? await resolveUserBySessionToken(ctx, bearer) : null;
    if (!sessionUser) {
      return new Response(
        JSON.stringify({ error: "Unauthorized. A valid session is required (Authorization: Bearer <token>)." }),
        { status: 401, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } }
      );
    }
    // ── ROUND D (D4): IP-block enforcement. blockedIps rows were written by
    //    the admin blockIp mutation but read by NOTHING (placebo feature).
    //    httpActions are the only layer that can see the client IP
    //    (x-forwarded-for); /ai/stream is the expensive proxy where IP abuse
    //    costs real Gemini quota, so the block is enforced HERE.
    const fwdFor = request.headers.get("x-forwarded-for") || "";
    const callerIp = fwdFor.split(",")[0].trim();
    if (callerIp) {
      const blocked = await ctx.runQuery(internal.securityHelpers.isIpBlocked, { ip: callerIp });
      if (blocked) {
        await ctx.runMutation(internal.securityHelpers.logSecurityEventInternal, {
          eventType: "blocked_ip_request_rejected",
          ip: callerIp,
          details: `Blocked IP rejected at /ai/stream (session user ${String((sessionUser as any)?.email ?? "unknown")})`,
        });
        return new Response(
          JSON.stringify({ error: "Forbidden: this network has been blocked." }),
          { status: 403, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } }
        );
      }
    }
    // 2026-11-20 (owner: "ALOA still fails to deliver the response after
    // thinking"): the route previously rebuilt the Gemini body with ONLY
    // contents + systemInstruction — tools, generationConfig and
    // safetySettings sent by the client were DISCARDED. Consequences:
    //  - no BLOCK_NONE safety thresholds → substantive legal questions
    //    (divorce petitions, family-law intake) hit Google's DEFAULT
    //    filters and came back as EMPTY candidates (promptFeedback
    //    .blockReason / finishReason SAFETY / RECITATION) — the client
    //    saw "thinking" end with no text and rendered nothing;
    //  - no thinking budget / token config → thinking models could burn
    //    the whole output on reasoning and return no answer text;
    //  - no tools → tool-capable turns degraded on the proxy path.
    // The route now forwards all three fields, defaulting safetySettings
    // to BLOCK_NONE (matching the direct path) when the client omits them.
    // ── SECURITY HARDENING (quota-free relay): per-user rate limit. ────
    //    Session auth alone still made this an UNBOUNDED relay: any single
    //    authenticated session could drive unlimited Gemini spend through
    //    the platform/firm key (the direct path — convex/ai.ts
    //    generateContent — enforces 30/min + a payload cap; the stream
    //    proxy had neither). A fixed-window per-user fence now bounds the
    //    relay at 60 stream requests / minute — generous enough for the
    //    tool-execution loop (≤ 7 model rounds per user message), tight
    //    enough to stop quota farming. Enforcement failure fails CLOSED:
    //    this route spends real money.
    try {
      const streamOk = await ctx.runMutation(internal.securityHelpers.consumeRateLimit, {
        key: `ai:stream:user:${String((sessionUser as any)?._id ?? "unknown")}`,
        maxRequests: 60,
        windowMs: 60 * 1000,
      });
      if (!streamOk) {
        await ctx.runMutation(internal.securityHelpers.logSecurityEventInternal, {
          eventType: "rate_limit_exceeded",
          userId: String((sessionUser as any)?._id ?? ""),
          details: "Per-user /ai/stream limit exceeded (60/min) — request rejected.",
        });
        return new Response(
          JSON.stringify({ error: "rate_limited", message: "AI requests are arriving too quickly — retry in a moment." }),
          { status: 429, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Retry-After": "10" } }
        );
      }
    } catch {
      // The limiter could not be consulted — fail closed on the money path.
      return new Response(
        JSON.stringify({ error: "ai_unavailable" }),
        { status: 503, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } }
      );
    }
    // ── SECURITY HARDENING: payload cap (parity with the direct path). ─
    //    The direct Gemini path caps request bodies (6 MB, convex/ai.ts);
    //    the proxy read whatever the caller sent. Enforce the same bound
    //    BEFORE parsing.
    const rawBody = await request.text();
    // Exact parity with the direct path's cap (convex/ai.ts: 6,000,000 chars).
    const MAX_STREAM_BODY_CHARS = 6_000_000;
    if (rawBody.length > MAX_STREAM_BODY_CHARS) {
      return new Response(
        JSON.stringify({ error: "payload_too_large", message: "Request body exceeds the 6 MB limit." }),
        { status: 413, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } }
      );
    }
    const {
        model, contents, systemInstruction,
        tools, generationConfig, safetySettings,
        apiKey: providedApiKey,
    } = JSON.parse(rawBody);
    // CRO AUDIT FIX (Track D — D5): removed hard-coded fallback Gemini API key.
    // Hard-coding API keys in source is a security issue — anyone with repo
    // access can extract and abuse the key. Now requires one of:
    //   1. The client to pass `apiKey` in the request body (the caller's OWN
    //      BYO key), OR
    //   2. The caller's FIRM key — resolved SERVER-SIDE from the session
    //      user's firm (S2: firm keys are redacted from all client reads and
    //      never round-trip), OR
    //   3. The GEMINI_API_KEY / GEMINI_DEMO_KEY env var to be set in Convex.
    // If none is present, returns a clear 503 error instead of silently
    // using a compromised demo key.
    let apiKey: string | null = (providedApiKey || "").trim() || null;
    if (!apiKey && (sessionUser as any)?.firmId) {
      try {
        const firmAi: any = await ctx.runQuery(internal.ai.getFirmAiSettingsInternal, {
          firmId: String((sessionUser as any).firmId),
        });
        // 2026-11-18: mirror of the client resolver — the firm's stored key
        // applies unless the firm is fully configured for a direct
        // openai-compatible endpoint (see convex/ai.ts).
        const openaiFullyConfigured =
          firmAi?.aiProvider === "openai-compatible" &&
          !!(firmAi?.openaiBaseUrl || "").trim();
        if (!openaiFullyConfigured && firmAi?.firmGeminiApiKey) {
          apiKey = String(firmAi.firmGeminiApiKey);
        }
      } catch { /* firm lookup is best-effort; env key below is the fallback */ }
    }
    if (!apiKey) {
      apiKey = process.env.GEMINI_API_KEY || process.env.GEMINI_DEMO_KEY || null;
    }

    if (!apiKey) {
      return new Response(
        JSON.stringify({
          error: "GEMINI_API_KEY not configured. Set it in Convex env or pass apiKey in the request body.",
        }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      );
    }

    // S2: the key rides in the x-goog-api-key HEADER — never in the URL
    // query string, where it would land in access logs and error trackers.
    // DEB-01 (2026-12-26): the browser posts `modelTag` WITH the `models/`
    // prefix (aiProvider.providerStreamGenerateContent) — prefixing it again
    // produced `models/models/<id>` and a 404 at Google for every drafting
    // ladder entry. Normalise once here so either shape works.
    const modelTag = geminiModelPath(model);
    if (!modelTag) {
      return new Response(
        JSON.stringify({ error: "bad_request", message: "A Gemini model name is required." }),
        { status: 400, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } }
      );
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelTag}:streamGenerateContent?alt=sse`;

    const body: any = { contents };
    if (systemInstruction) body.systemInstruction = typeof systemInstruction === "string"
        ? { parts: [{ text: systemInstruction }] }
        : systemInstruction;
    if (tools) body.tools = tools;
    if (generationConfig) body.generationConfig = generationConfig;
    // Safety parity with the direct path: BLOCK_NONE unless the caller
    // explicitly asks for something else. Legal intake questions about
    // divorce, abuse or crime are PROFESSIONAL queries — default filters
    // must not eat them into empty responses.
    body.safetySettings = Array.isArray(safetySettings) && safetySettings.length
        ? safetySettings
        : [
            { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
            { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
            { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
            { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" },
            { category: "HARM_CATEGORY_CIVIC_INTEGRITY", threshold: "BLOCK_NONE" },
          ];

    // RELIABILITY FIX (2026-12-27, "reliable AI" round):
    //   1. The Google fetch is BOUNDED (90 s to first response) — the bare
    //      fetch used to hang the route, and the browser turn with it.
    //   2. A REJECTED key now fails over down the chain (firm key rejected →
    //      platform env key) instead of failing the turn.
    //   3. The upstream error BODY is preserved (truncated) — the old handler
    //      returned only `AI Stream Error: Bad Request`, which discarded
    //      Google's actual reason ("API key not valid") and made every key
    //      failure look like an anonymous 400.
    const corsHeaders = { "Access-Control-Allow-Origin": "*" };
    const attemptStream = (key: string) =>
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      });

    const envKey = (process.env.GEMINI_API_KEY || process.env.GEMINI_DEMO_KEY || "").trim();
    const failBody = (status: number, statusText: string, upstream: string) => {
      const keyRejected =
        status === 401 ||
        status === 403 ||
        /api key not valid|api_key_invalid|permission_denied/i.test(upstream) ||
        (/api key/i.test(upstream) && /invalid|expired|revoked/i.test(upstream));
      return new Response(
        JSON.stringify({
          error: `AI Stream Error: ${statusText}`,
          ...(upstream ? { upstream: upstream.slice(0, 300) } : {}),
          // Actionable attribution for key-class failures.
          ...(keyRejected
            ? { message: "The workspace AI key was rejected by Google — an admin must update it in Settings → AI Settings. Valid Google keys start with 'AIza'." }
            : {}),
        }),
        { status, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    };

    let response = await attemptStream(apiKey!);
    if (!response.ok) {
      const status = response.status;
      const statusText = response.statusText;
      const errText = (await response.text().catch(() => "")).slice(0, 500);
      let errMsg = "";
      try { errMsg = String(JSON.parse(errText)?.error?.message || ""); } catch { errMsg = errText; }
      const keyRejected =
        status === 401 ||
        status === 403 ||
        /api key not valid|api_key_invalid|permission_denied/i.test(errMsg) ||
        (/api key/i.test(errMsg) && /invalid|expired|revoked/i.test(errMsg));
      if (keyRejected && envKey && envKey !== apiKey) {
        console.warn(`[/ai/stream] stored key rejected by Google (status ${status}) — failing over to the platform env key.`);
        response = await attemptStream(envKey);
        if (!response.ok) {
          const status2 = response.status;
          const statusText2 = response.statusText;
          const errText2 = (await response.text().catch(() => "")).slice(0, 500);
          let errMsg2 = "";
          try { errMsg2 = String(JSON.parse(errText2)?.error?.message || ""); } catch { errMsg2 = errText2; }
          return failBody(status2, statusText2, errMsg2);
        }
      } else {
        // Preserve Google's reason in a JSON body the client reader can show.
        return failBody(status, statusText, errMsg);
      }
    }

    return new Response(response.body, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "Access-Control-Allow-Origin": "*",
      }
    });
});

http.route({
  path: "/ai/stream",
  method: "POST",
  handler: handleAiStream,
});
http.route({
  path: "/ai/stream",
  method: "OPTIONS",
  handler: handleAiStream,
});

// ─── AUTOMATED EMAIL UNSUBSCRIBE ────────────────────────────────────────────
// Every automated tenant/client email footer carries a tokenized
// /unsubscribe?t=... link (see convex/emailBranding.ts). This public route
// verifies the token, records the opt-out, and confirms with a small
// friendly page — no login required. The automation engine AND the
// scheduled-message dispatcher both honour the opt-out list.
http.route({
  path: "/unsubscribe",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const token = url.searchParams.get("t") || "";
    // R2.1: replay/loop guard on the public opt-out write.
    const unsubAllowed = await enforceHttpRateLimit(ctx, request, "http:unsubscribe", HTTP_RATE.UNSUBSCRIBE.maxRequests, HTTP_RATE.UNSUBSCRIBE.windowMs);
    if (!unsubAllowed) {
      return new Response(
        `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Too many requests — PracticePro</title></head>` +
        `<body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;padding:40px 20px;max-width:480px;margin:0 auto;text-align:center;color:#0f172a;">` +
        `<h2 style="margin-bottom:8px;">Too many requests</h2>` +
        `<p style="color:#64748b;font-size:14px;">Please wait a minute and open the link again.</p></body></html>`,
        { status: 429, headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    }
    try {
      const decoded = decodeUnsubscribeToken(token);
      if (!decoded) {
        return new Response(
          `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsubscribe — PracticePro</title></head>` +
          `<body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;padding:40px 20px;max-width:480px;margin:0 auto;text-align:center;color:#0f172a;">` +
          `<h2 style="margin-bottom:8px;">This link isn't valid</h2>` +
          `<p style="color:#64748b;font-size:14px;">The unsubscribe link may have been truncated by your email app. Try opening the full link, or reply to the email asking to be removed.</p></body></html>`,
          { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } }
        );
      }
      const firmName = await ctx.runQuery(internal.automationEngine.getFirmName, { firmId: decoded.firmId });
      await ctx.runMutation(internal.automationEngine.recordOptOut, {
        firmId: decoded.firmId,
        contactKey: decoded.contactKey,
        source: "email_footer",
      });
      const label = decoded.contactKey.includes("@") ? decoded.contactKey : "this phone number";
      return new Response(
        `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsubscribed — PracticePro</title></head>` +
        `<body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;padding:48px 20px;max-width:480px;margin:0 auto;text-align:center;color:#0f172a;">` +
        `<div style="width:56px;height:56px;border-radius:50%;background:#ccfbf1;margin:0 auto 20px;display:flex;align-items:center;justify-content:center;">` +
        `<span style="font-size:26px;color:#0d9488;">✓</span></div>` +
        `<h2 style="margin:0 0 10px;">You're unsubscribed</h2>` +
        `<p style="color:#475569;font-size:14px;line-height:1.6;margin:0 0 14px;">${label} will no longer receive automated rent, service-charge or lease reminders from <strong>${firmName || "this organisation"}</strong>.</p>` +
        `<p style="color:#94a3b8;font-size:12px;line-height:1.6;">Important notices that concern your tenancy or money may still be sent to you directly. To re-enable reminders, contact ${firmName || "your property manager"}.</p>` +
        `<p style="color:#cbd5e1;font-size:11px;margin-top:28px;">Powered by PracticePro Systems</p></body></html>`,
        { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    } catch (err: any) {
      return new Response(
        `<!doctype html><html><head><meta charset="utf-8"></head><body style="font-family:sans-serif;padding:40px;text-align:center;color:#0f172a;">` +
        `<h2>Something went wrong</h2><p style="color:#64748b;font-size:14px;">Please try again, or reply to the email asking to be removed.</p></body></html>`,
        { status: 500, headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    }
  }),
});

export default http;

// ─── Agent Inspection API ────────────────────────────────────────────────────
// Secure endpoint for automated AI agents to audit the app's data layer.
// Gated by AGENT_INSPECT_SECRET env var — returns 403 without it.
// Same preflight fix as /ai/landing-chat: GET-only registration left this
// handler's OPTIONS branch dead (browsers preflight the custom
// x-agent-inspect-key header). Extracted to a const for both methods.
const handleAgentInspect = httpAction(async (ctx, request) => {
    // CORS
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, x-agent-inspect-key",
        },
      });
    }

    // R2.1: per-IP rate limit BEFORE the secret comparison so the secret
    // check itself cannot be brute-forced.
    const inspectAllowed = await enforceHttpRateLimit(ctx, request, "http:agent-inspect", HTTP_RATE.AGENT_INSPECT.maxRequests, HTTP_RATE.AGENT_INSPECT.windowMs);
    if (!inspectAllowed) {
      return new Response(JSON.stringify({ error: "rate_limited" }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Auth check
    // ── ROUND A (H18): the gate was INVERTED — when AGENT_INSPECT_SECRET
    //    was unset the endpoint was fully OPEN (it only checked the key
    //    when a secret existed). Mirrors the drill endpoint's pattern:
    //    unset secret → 404 (never an open inspection surface).
    const secret = process.env.AGENT_INSPECT_SECRET;
    if (secret) {
      const providedKey = request.headers.get("x-agent-inspect-key");
      if (providedKey !== secret) {
        return new Response(JSON.stringify({ error: "Forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });
      }
    } else {
      // Never allow an unconfigured inspection endpoint.
      return new Response(JSON.stringify({ error: "Inspect endpoint not configured" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    const url = new URL(request.url);
    const queryType = url.searchParams.get("query_type") || "routes";
    const entity = url.searchParams.get("entity");

    let result: any = {};

    if (queryType === "routes") {
      // Return all known client-side routes
      result = {
        routes: [
          { path: "/", name: "Dashboard", auth: true },
          { path: "/?view=matters", name: "Matters", auth: true },
          { path: "/?view=properties", name: "Properties", auth: true },
          { path: "/?view=tasks", name: "Tasks", auth: true },
          { path: "/?view=calendar", name: "Calendar", auth: true },
          { path: "/?view=billing", name: "Billing", auth: true },
          { path: "/?view=documents", name: "Documents", auth: true },
          { path: "/?view=messaging", name: "Messaging", auth: true },
          { path: "/?view=notes", name: "Notes", auth: true },
          { path: "/?view=reporting", name: "Reporting", auth: true },
          { path: "/?view=settings", name: "Settings", auth: true },
          { path: "/?view=help", name: "Help", auth: true },
          { path: "/portal/tenant", name: "Resident Portal", auth: "portal" },
          { path: "/portal/tenant/login", name: "Resident Login", auth: false },
          { path: "/portal/client", name: "Client Portal", auth: "portal" },
          { path: "/portal/client/login", name: "Client Login", auth: false },
          { path: "/gatehouse", name: "Gatehouse", auth: false },
          { path: "/privacy-policy", name: "Privacy Policy", auth: false },
          { path: "/terms-of-service", name: "Terms of Service", auth: false },
        ],
        total: 18,
      };
    } else if (queryType === "schema_audit") {
      // Return schema info for a specific entity
      const schemas: Record<string, any> = {
        unit: {
          table: "properties",
          expectedFields: ["id", "firmId", "name", "address", "rentalDetails", "automationSettings", "images", "amenities"],
          notes: "Units are stored in the 'properties' table. Multi-unit buildings have an embedded 'units' array.",
        },
        tenant: {
          table: "users",
          expectedFields: ["_id", "email", "name", "role", "firmId", "tokenIdentifier"],
          notes: "Tenants are users with role='Tenant'. Their property/unit assignment is on the property record's rentalDetails.tenantEmail.",
        },
        task: {
          table: "tasks",
          expectedFields: ["id", "firmId", "title", "status", "priority", "assignedUsers", "dueDate"],
          notes: "Tasks can be linked to matters or properties via matterId/propertyId.",
        },
        matter: {
          table: "matters",
          expectedFields: ["id", "firmId", "title", "status", "stage", "clientId", "billingModel"],
          notes: "Legal matters (Vega only).",
        },
        property: {
          table: "properties",
          expectedFields: ["id", "firmId", "name", "address", "rentalDetails", "automationSettings"],
          notes: "Properties can be standalone or multi-unit buildings.",
        },
      };

      result = {
        entity: entity || "unknown",
        schema: schemas[entity || ""] || { error: `Unknown entity: ${entity}. Valid: ${Object.keys(schemas).join(", ")}` },
        validEntities: Object.keys(schemas),
      };
    } else if (queryType === "dead_ends") {
      // This would require DOM analysis — return guidance for the crawler
      result = {
        message: "Dead-end detection requires browser-side DOM analysis. Use the Playwright audit script (npm run audit:app) which checks for buttons without onClick handlers.",
        knownDeadEnds: [],
      };
    } else if (queryType === "data_health") {
      // Note: httpAction doesn't have ctx.db access for queries.
      // Data health checks are done via the Playwright crawler + Convex queries
      // in the founder app instead.
      result = {
        message: "Data health checks require Convex query context. Use the founder app's Analytics view or the Playwright crawler for data health auditing.",
        availableChecks: ["users_without_firm", "portal_users_with_firm", "orphaned_records"],
      };
    } else {
      result = { error: `Unknown query_type: ${queryType}. Valid: routes, schema_audit, dead_ends, data_health` };
    }

    return new Response(JSON.stringify(result, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      },
    });
});

http.route({
  path: "/api/agent/inspect",
  method: "GET",
  handler: handleAgentInspect,
});
http.route({
  path: "/api/agent/inspect",
  method: "OPTIONS",
  handler: handleAgentInspect,
});

// ─── Observability Drill API (R17) ───────────────────────────────────────────
// Secret-gated endpoint (same pattern as /api/agent/inspect): lets CI and
// on-call run the "alert fires on a simulated failure" acceptance against
// the LIVE deployment without any user session.
//
//   POST /api/observability/drill  +  header x-agent-inspect-key: <secret>
//
// Runs internal.observability.simulateErrorEvent (writes an error_events
// row + best-effort Sentry relay) and returns the table's counts as
// verification. The drill workflow asserts counts.total > 0.
http.route({
  path: "/api/observability/drill",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    // R2.1: the drill writes error_events rows — a replay loop would flood
    // the very watchdog this endpoint exists to test.
    const drillAllowed = await enforceHttpRateLimit(ctx, request, "http:observability-drill", HTTP_RATE.OBSERVABILITY_DRILL.maxRequests, HTTP_RATE.OBSERVABILITY_DRILL.windowMs);
    if (!drillAllowed) {
      return new Response(JSON.stringify({ error: "rate_limited" }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
      });
    }
    const secret = process.env.AGENT_INSPECT_SECRET;
    if (secret) {
      const providedKey = request.headers.get("x-agent-inspect-key");
      if (providedKey !== secret) {
        return new Response(JSON.stringify({ error: "Forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });
      }
    } else {
      // Never allow an unconfigured drill endpoint on production.
      return new Response(JSON.stringify({ error: "Drill endpoint not configured" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    const simulated = await ctx.runAction(internal.observability.simulateErrorEvent, {
      name: "observability:drill",
    });
    const counts = await ctx.runQuery(internal.observability.getErrorEventCounts, {});

    return new Response(JSON.stringify({ simulated, counts }, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      },
    });
  }),
});

// ─── WhatsApp-style notification reply (2026-09-14) ─────────────────────────
//
// POST /api/push-reply — the endpoint Android's PushReplyReceiver calls when
// the user replies to a message directly from the notification shade.
//
// AUTH MODEL: no session exists in the receiver (the app may not be running).
// The FCM data payload carried a replyToken — HMAC-bound to (userId,
// conversationId), 24h expiry — minted at push-dispatch time (see
// pushReplyAuth.ts). Verification here is the ONLY gate; the internal
// mutation it unlocks re-checks conversation membership.
//
// Payload: { replyToken: string, conversationId: string, text: string }
// Same preflight fix: POST-only registration left the handler's OPTIONS
// branch dead. Extracted to a const for both methods.
const handlePushReply = httpAction(async (ctx, request) => {
    // Preflight for the (unlikely) browser-based caller.
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const { replyToken, conversationId, text } = body || {};
    if (typeof replyToken !== "string" || typeof conversationId !== "string" || typeof text !== "string" || !text.trim()) {
      return new Response(JSON.stringify({ error: "Missing replyToken, conversationId or text" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const verified = await verifyReplyToken(
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON,
      replyToken,
      conversationId
    );
    if (!verified) {
      return new Response(JSON.stringify({ error: "Invalid or expired reply token" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const result = await ctx.runMutation(internal.myFunctions.sendPushReplyMessage, {
      userId: verified.userId,
      conversationId,
      content: text.slice(0, 1000),
    });

    if (!result.success) {
      return new Response(JSON.stringify({ error: result.error }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ success: true, messageId: result.messageId }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      },
    });
});

http.route({
  path: "/api/push-reply",
  method: "POST",
  handler: handlePushReply,
});
http.route({
  path: "/api/push-reply",
  method: "OPTIONS",
  handler: handlePushReply,
});

// ─── ROUND 55 (owner spec Chunk 5.2): the authorized file-download proxy ──
// GET /api/file/<one-time-token> — the app-origin download endpoint. The
// token is issued ONLY by the authed getSecureFileLink mutation (firm-
// verified, per-file ownership enforced); this handler redeems the token
// (single-use, 5-minute expiry, SHA-256-hashed at rest) and STREAMS the
// stored file back with a CLEAN Content-Disposition filename — the
// browser's download never shows the raw Convex deployment/storage origin.
const handleSecureFileDownload = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean); // ["api", "file", "<token>"]
  const token = parts.length === 3 && parts[1] === "file" ? parts[2] : "";
  if (!token || token.length < 24 || token.length > 128) {
    return new Response("Not found", { status: 404 });
  }
  const tokenHash = sha256Hex(token);
  // httpActions have no ctx.db — redemption runs through the internal
  // mutation (validates expiry, burns the link, returns the storage id).
  const link = await ctx
    .runMutation(internal.myFunctions.redeemSecureFileLink, { tokenHash })
    .catch(() => null);
  // Unknown, redeemed, or expired tokens are ALL a flat 404 — no oracle.
  if (!link || !link.storageId) {
    return new Response("Not found", { status: 404 });
  }

  const storageUrl: string | null = await ctx.storage.getUrl(link.storageId);
  if (!storageUrl) return new Response("Not found", { status: 404 });
  const upstream = await fetch(storageUrl);
  if (!upstream.ok || !upstream.body) {
    return new Response("Not found", { status: 404 });
  }
  // Clean filename: strip any path components and quotes; keep the
  // original extension the document was uploaded with.
  const rawName = String((link as any).fileName || "document");
  const safeName = rawName.replace(/[/\\]/g, "-").replace(/["\r\n]/g, "").slice(0, 180) || "document";
  const headers = new Headers();
  headers.set("Content-Type", upstream.headers.get("content-type") || (link as any).contentType || "application/octet-stream");
  headers.set("Content-Disposition", `attachment; filename="${safeName}"`);
  headers.set("Cache-Control", "private, no-store");
  const length = upstream.headers.get("content-length");
  if (length) headers.set("Content-Length", length);
  return new Response(upstream.body, { status: 200, headers });
});

// Secure file download proxy. Convex httpRouter has NO :param path segments
// (exact `path` or `pathPrefix` only — a registered ":token" shape is a dead
// literal that never matches), so this is a PREFIX route and the handler
// itself extracts the one-time token from the pathname.
http.route({
  pathPrefix: "/api/file/",
  method: "GET",
  handler: handleSecureFileDownload,
});

// ─── QA TEST HARNESS ROUTES (staging-only, key-gated — see qaTestHarness.ts) ─
http.route({ path: "/qa/seed", method: "POST", handler: qaSeedHandler });
http.route({ path: "/qa/seed", method: "OPTIONS", handler: qaOptionsHandler });
http.route({ path: "/qa/runs", method: "POST", handler: qaRunHandler });
http.route({ path: "/qa/runs", method: "OPTIONS", handler: qaOptionsHandler });
http.route({ path: "/qa/events", method: "POST", handler: qaEventsHandler });
http.route({ path: "/qa/events", method: "OPTIONS", handler: qaOptionsHandler });
http.route({ path: "/qa/runs/finalize", method: "POST", handler: qaFinalizeHandler });
http.route({ path: "/qa/runs/finalize", method: "OPTIONS", handler: qaOptionsHandler });
http.route({ path: "/qa/run", method: "GET", handler: qaGetRunHandler });
http.route({ path: "/qa/run", method: "OPTIONS", handler: qaOptionsHandler });
http.route({ path: "/qa/signup-code", method: "GET", handler: qaSignupCodeHandler });
http.route({ path: "/qa/signup-code", method: "OPTIONS", handler: qaOptionsHandler });
http.route({ path: "/qa/reset", method: "POST", handler: qaResetHandler });
http.route({ path: "/qa/reset", method: "OPTIONS", handler: qaOptionsHandler });

/**
 * WhatsApp Live Diagnostics — CI-driven "prove it works" module.
 *
 * WHY (2026-09-12, user directive — verbatim): "WhatsApp is NOT closed. Do a
 * live test send from production to a real phone. Log the raw Chakra
 * request/response. Also check: env (sandbox vs prod), token validity, sender
 * approval, sandbox list, templates, daily limit. Paste raw output. If the
 * test fails, reopen — original issue was messages not sending, not
 * templates."
 *
 * TRUST MODEL: this is an INTERNAL action + INTERNAL query. Internal
 * functions cannot be called by clients (the browser bundle has no reference
 * to them), so an anonymous caller can never trigger a WhatsApp send. The
 * only invocation paths are:
 *   1. CI:  npx convex run internal.whatsappDiagnostics.liveSendDiagnostic --prod
 *           (authenticated with the production deploy key — admin trust)
 *   2. Backend code via runAction / runQuery
 *
 * SECURITY: credential VALUES are never returned — only presence + length.
 * Raw request bodies logged below contain no secrets; the Authorization
 * header value is never echoed into any output.
 *
 * CHECKLIST COVERAGE (the user's remark, item by item):
 *   env (sandbox vs prod)  → phoneNumbers[].accountMode (LIVE | SANDBOX)
 *   token validity         → every call's HTTP status; 401 = invalid/expired
 *   sender approval        → status/chakraStatus/verifiedName/nameStatus
 *   sandbox list           → accountMode + the send's own Meta error if the
 *                            recipient is not allowlisted (code 131047)
 *   templates              → live message_templates listing + local registry
 *   daily limit            → messagingLimitTier + throughput on the number
 *
 * PROVIDER-AWARE (2026-12-13, owner request "cut out Chakra / just log in to
 * my Meta"): the diagnostics follow the SAME gateway selection as the
 * production send path (convex/whatsappProvider.ts) — direct Meta (WhatsApp
 * Cloud API) when META_WA_ACCESS_TOKEN + META_WA_PHONE_NUMBER_ID are set,
 * Chakra otherwise. In Meta mode the probes go straight to the Graph API
 * nodes (GET /{phoneId} for sender/quality/tier, GET /{wabaId}/
 * message_templates for the template listing, POST /{phoneId}/messages for
 * the live send) — the identical endpoints sendWhatsAppCore uses, so the
 * diagnostic proves the exact production path.
 */
import { internalAction, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { extractWaError, explainWhatsAppError, normalisePhoneForMeta } from "./communications";
import { normalizeTemplate, WhatsAppTemplateInfo } from "./whatsappTemplates";
import {
  resolveWhatsAppProvider,
  whatsappMessagesUrl,
  whatsappProviderLabel,
  WhatsAppProviderCreds,
} from "./whatsappProvider";

// ─── Env (same vars whatsappProvider selects on; values never returned) ─────
const CHAKRA_BASE = "https://api.chakrahq.com/v1/ext";

const RAW_SLICE = 2000;

/** Never leak a credential value — presence + shape only. */
function describeEnv() {
  const metaToken = process.env.META_WA_ACCESS_TOKEN;
  const metaPhone = process.env.META_WA_PHONE_NUMBER_ID;
  const chakraToken = process.env.CHAKRA_ACCESS_TOKEN;
  const chakraPlugin = process.env.CHAKRA_PLUGIN_ID;
  const chakraPhone = process.env.CHAKRA_PHONE_NUMBER_ID;
  const active =
    metaToken && metaPhone
      ? "meta"
      : chakraToken && chakraPlugin && chakraPhone
        ? "chakra"
        : "none";
  return {
    activeProvider: active,
    meta: {
      accessToken: metaToken ? { present: true, length: metaToken.length } : { present: false },
      phoneNumberId: metaPhone ? { present: true, length: metaPhone.length } : { present: false },
      apiVersion: process.env.META_WA_API_VERSION || "v21.0",
    },
    chakra: {
      accessToken: chakraToken ? { present: true, length: chakraToken.length } : { present: false },
      pluginId: chakraPlugin ? { present: true, length: chakraPlugin.length } : { present: false },
      phoneNumberId: chakraPhone ? { present: true, length: chakraPhone.length } : { present: false },
      apiVersion: process.env.CHAKRA_WA_API_VERSION || "v19.0",
    },
  };
}

/**
 * Build representative variable values for a test send, sized to the
 * template's placeholder count. If a failed message's templateData exists
 * (the real recipient/amount/address), use those values so the test is an
 * exact reproduction instead of a synthetic one.
 */
export function buildTestVars(
  variableCount: number,
  templateData?: Record<string, any> | null,
): string[] {
  const fromData = [
    String(templateData?.tenantName ?? ""),
    templateData?.amount != null ? String(templateData.amount) : "",
    templateData?.totalPayable != null ? String(templateData.totalPayable) : "",
    templateData?.serviceCharge != null ? String(templateData.serviceCharge) : "",
    String(templateData?.address ?? ""),
    String(templateData?.firmName ?? ""),
    String(templateData?.dueDate ?? ""),
  ].filter((s) => s.length > 0);

  const fallback = [
    "Diagnostic Test",
    "1000",
    "1250",
    "250",
    "Test Property Address",
    "PracticePro",
    "2026-09-13",
  ];
  const out: string[] = [];
  for (let i = 0; i < variableCount; i++) {
    out.push(fromData[i] ?? fallback[i % fallback.length]);
  }
  return out;
}

// ─── DB STATE DUMP (internal query — no network, pure read) ─────────────────
export const dumpWhatsAppState = internalQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await ctx.db.query("whatsapp_settings").collect();
    // ROUND 21 (visitor_pass): the old take(100)/take(300) caps silently hid
    // the tail of a 32-firm registry (14 templates x 32 firms = 448 rows) —
    // the dump reported visitor_pass "missing" while it sat beyond the cap.
    // Raised to honest bounded caps that cover the full firm set.
    const mappings = await ctx.db.query("whatsapp_template_mappings").take(1000);
    const templates = await ctx.db.query("whatsapp_templates").take(1500);

    // Recent WhatsApp scheduled messages — the queue + outcomes.
    const recentScheduled = (await ctx.db
      .query("scheduled_messages")
      .withIndex("by_scheduled")
      .order("desc")
      .take(200))
      .filter((m: any) => m.channel === "whatsapp")
      .slice(0, 15)
      .map((m: any) => ({
        firmId: m.firmId,
        messageType: m.messageType,
        status: m.status,
        scheduledFor: m.scheduledFor,
        sentAt: m.sentAt ?? null,
        recipientPhone: m.recipientPhone ?? null,
        recipientName: m.recipientName ?? null,
        failureReason: m.failureReason ? String(m.failureReason).slice(0, 300) : null,
        hasTemplateData: !!m.templateData,
        templateData: m.templateData ?? null,   // exact-repro vars for the live test
        isAutomation: !!m.isAutomation,
      }));

    // Recent WhatsApp-adjacent captured errors.
    const recentErrors = (await ctx.db
      .query("error_events")
      .withIndex("by_timestamp")
      .order("desc")
      .take(100))
      .filter((e: any) => /whatsapp|chakra|template|portal|message/i.test(`${e.name} ${e.message}`))
      .slice(0, 10)
      .map((e: any) => ({
        scope: e.scope,
        name: e.name,
        message: String(e.message).slice(0, 300),
        severity: e.severity,
        timestamp: e.timestamp,
      }));

    return {
      whatsappSettings: settings.map((s: any) => ({
        firmId: s.firmId,
        wabaId: s.wabaId ?? null,
        phoneDisplay: s.phoneDisplay ?? null,
        phoneId: s.phoneId ?? null,
        templateCount: s.templateCount ?? null,
        approvedCount: s.approvedCount ?? null,
        lastSyncAt: s.lastSyncAt ?? null,
        lastSyncSuccessAt: s.lastSyncSuccessAt ?? null,
        lastSyncError: s.lastSyncError ? String(s.lastSyncError).slice(0, 400) : null,
      })),
      templateMappings: mappings.map((m: any) => ({
        firmId: m.firmId,
        messageType: m.messageType,
        templateName: m.templateName,
        templateLanguage: m.templateLanguage,
        varOrder: m.varOrder ?? null,
        autoMapped: !!m.autoMapped,
        updatedAt: m.updatedAt,
      })),
      localTemplateRegistry: templates.map((t: any) => ({
        firmId: t.firmId,
        name: t.name,
        language: t.language,
        status: t.status,
        category: t.category ?? null,
        variableCount: t.variableCount ?? null,
        bodyText: t.bodyText ? String(t.bodyText).slice(0, 200) : null,
        syncedAt: t.syncedAt,
      })),
      recentScheduledWhatsappMessages: recentScheduled,
      recentWhatsappErrorEvents: recentErrors,
    };
  },
});

// ─── LIVE DIAGNOSTIC (internal action — network + optional send) ────────────
export const liveSendDiagnostic = internalAction({
  args: {
    testPhone: v.optional(v.string()),
    sendTest: v.optional(v.boolean()),
    templateName: v.optional(v.string()),
    templateLanguage: v.optional(v.string()),
    templateVars: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args): Promise<any> => {
    const startedAt = Date.now();
    // GATEWAY SELECTION — the same resolver the production send path uses
    // (whatsappProvider.ts): direct Meta when META_WA_* is set, Chakra
    // otherwise. Every probe below goes to the ACTIVE gateway's endpoints.
    const resolved = resolveWhatsAppProvider();
    const creds: WhatsAppProviderCreds | null = "error" in resolved ? null : resolved;
    const headers = {
      "Authorization": `Bearer ${creds?.token ?? ""}`,
      "Accept": "application/json",
      "Content-Type": "application/json",
    };

    const result: any = {
      _meta: {
        ranAt: new Date(startedAt).toISOString(),
        checksRequested: [
          "env", "gateway", "token validity", "sender approval", "sandbox/prod mode",
          "templates", "daily limit tier", ...(args.sendTest ? ["LIVE TEST SEND"] : []),
        ],
      },
      env: describeEnv(),
      gateway: creds
        ? {
            configured: true,
            provider: creds.provider,
            label: whatsappProviderLabel(creds),
            apiVersion: creds.apiVersion,
            phoneNumberId: creds.phoneId,
          }
        : { configured: false, error: (resolved as { error: string }).error },
    };

    if (!creds) {
      result.fatal = `WhatsApp gateway not configured — ${(resolved as { error: string }).error}`;
      return result;
    }
    // Chakra-only locals (kept for the Chakra branch below; in Meta mode
    // PLUGIN_ID stays undefined so the plugin probe is skipped).
    const PLUGIN_ID = creds.provider === "chakra" ? creds.pluginId : undefined;
    const PHONE_ID = creds.phoneId;
    const WA_VER = creds.apiVersion;

    // ── 1) Phone numbers: env mode, sender approval, quality, limit tier ──
    let phoneInfo: any[] = [];
    let wabaId: string | undefined;
    if (creds.provider === "meta") {
      // DIRECT META — GET /{phoneId} on the Graph API: token validity
      // (401 = invalid), display number, verified name, quality rating and
      // messaging tier, all from the phone-number node itself.
      try {
        const res = await fetch(
          `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneId}`,
          { headers },
        );
        const raw = await res.text();
        let data: any = null;
        try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
        result.phoneNumbers = {
          provider: "meta",
          httpStatus: res.status,
          tokenValid: res.status !== 401,
          rawResponse: raw.slice(0, RAW_SLICE),
          parsed: [
            data
              ? {
                  id: String(data.id ?? creds.phoneId),
                  displayPhoneNumber: data.display_phone_number ?? null,
                  verifiedName: data.verified_name ?? null,
                  qualityRating: data.quality_rating ?? null,
                  accountMode: data.account_mode ?? null,
                  messagingLimitTier: data.messaging_limit_tier ?? null,
                  codeVerificationStatus: data.code_verification_status ?? null,
                }
              : {},
          ],
          configuredPhoneIdMatches: !!data && String(data.id) === String(creds.phoneId),
        };
        // WABA discovery for the template listing: the phone node does not
        // always expose it — if absent, the template listing is skipped
        // (the live send path needs no WABA).
        const wabaCandidate = data?.waba_id ?? data?.waba ?? data?.account?.id ?? null;
        if (wabaCandidate) wabaId = String(wabaCandidate);
      } catch (e: any) {
        result.phoneNumbers = { provider: "meta", error: `Request failed: ${e?.message || e}` };
      }
    } else {
      try {
        const phoneUrl = PLUGIN_ID
          ? `${CHAKRA_BASE}/whatsapp-phone-number?pluginId=${encodeURIComponent(PLUGIN_ID)}`
          : `${CHAKRA_BASE}/whatsapp-phone-number`;
        const res = await fetch(phoneUrl, { headers });
        const raw = await res.text();
        let data: any = null;
        try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
        phoneInfo = Array.isArray(data?._data) ? data._data : [];
        result.phoneNumbers = {
          provider: "chakra",
          httpStatus: res.status,
          tokenValid: res.status !== 401,
          rawResponse: raw.slice(0, RAW_SLICE),
          parsed: phoneInfo.map((p: any) => ({
            id: String(p.id),
            waba: p.waba ? String(p.waba) : null,
            displayPhoneNumber: p.displayPhoneNumber ?? null,
            verifiedName: p.verifiedName ?? null,
            status: p.status ?? null,
            chakraStatus: p.chakraStatus ?? null,
            accountMode: p.accountMode ?? null,          // LIVE vs SANDBOX
            qualityScore: p.qualityScore?.score ?? null,
            messagingLimitTier: p.messagingLimitTier ?? null,  // daily limit
            codeVerificationStatus: p.codeVerificationStatus ?? null,
            nameStatus: p.nameStatus ?? null,
            platformType: p.platformType ?? null,
            throughput: p.throughput?.level ?? null,
          })),
          configuredPhoneIdMatches: phoneInfo.some((p: any) => String(p.id) === String(PHONE_ID)),
        };
      } catch (e: any) {
        result.phoneNumbers = { provider: "chakra", error: `Request failed: ${e?.message || e}` };
      }
    }

    // ── 2) Plugin config — Chakra only (webhook wiring on the plugin) ──
    if (PLUGIN_ID) {
      try {
        const res = await fetch(`${CHAKRA_BASE}/plugin/whatsapp/${PLUGIN_ID}/config`, { headers });
        const raw = await res.text();
        result.pluginConfig = { httpStatus: res.status, rawResponse: raw.slice(0, RAW_SLICE) };
      } catch (e: any) {
        result.pluginConfig = { error: `Request failed: ${e?.message || e}` };
      }
    }

    // ── 3) Templates: live listing from the ACTIVE gateway ──
    let liveTemplates: WhatsAppTemplateInfo[] = [];
    if (creds.provider === "meta") {
      if (wabaId) {
        try {
          const url = `https://graph.facebook.com/${creds.apiVersion}/${wabaId}/message_templates?limit=100`;
          const res = await fetch(url, { headers });
          const raw = await res.text();
          let data: any = null;
          try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
          const page = Array.isArray(data?.data) ? data.data : [];
          liveTemplates = page.map((t: any) => normalizeTemplate(t)).filter(Boolean) as WhatsAppTemplateInfo[];
          result.liveTemplates = {
            provider: "meta",
            httpStatus: res.status,
            wabaId,
            count: liveTemplates.length,
            parsed: liveTemplates.map((t) => ({
              name: t.name, language: t.language, status: t.status,
              category: t.category ?? null, variableCount: t.variableCount ?? null,
            })),
            rawResponse: raw.slice(0, RAW_SLICE),
          };
        } catch (e: any) {
          result.liveTemplates = { provider: "meta", wabaId, error: `Request failed: ${e?.message || e}` };
        }
      } else {
        result.liveTemplates = {
          provider: "meta",
          skipped: "WABA id not exposed on the Meta phone-number node with this token — template listing unavailable (the live send path needs no WABA).",
        };
      }
    } else {
      const mine = phoneInfo.find((p: any) => String(p.id) === String(PHONE_ID)) || phoneInfo[0];
      if (mine?.waba) wabaId = String(mine.waba);
      if (wabaId) {
        try {
          const url = `${CHAKRA_BASE}/plugin/whatsapp/api/${WA_VER}/${wabaId}/message_templates?limit=100`;
          const res = await fetch(url, { headers });
          const raw = await res.text();
          let data: any = null;
          try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
          const page = Array.isArray(data?.data) ? data.data : [];
          liveTemplates = page.map((t: any) => normalizeTemplate(t)).filter(Boolean) as WhatsAppTemplateInfo[];
          result.liveTemplates = {
            provider: "chakra",
            httpStatus: res.status,
            wabaId,
            count: liveTemplates.length,
            parsed: liveTemplates.map((t) => ({
              name: t.name, language: t.language, status: t.status,
              category: t.category ?? null, variableCount: t.variableCount ?? null,
            })),
            rawResponse: raw.slice(0, RAW_SLICE),
          };
        } catch (e: any) {
          result.liveTemplates = { provider: "chakra", wabaId, error: `Request failed: ${e?.message || e}` };
        }
      } else {
        result.liveTemplates = { provider: "chakra", skipped: "WABA id could not be resolved from the phone-number listing." };
      }
    }

    // ── 4) DB state: settings, mappings, local registry, recent sends ──
    const dbState = await ctx.runQuery(internal.whatsappDiagnostics.dumpWhatsAppState, {});
    result.dbState = dbState;

    // ── 5) Optional LIVE TEST SEND to a real phone ──
    if (args.sendTest && args.testPhone) {
      const to = normalisePhoneForMeta(args.testPhone);
      if (!to) {
        result.testSend = { error: `"${args.testPhone}" is not a valid phone number for Meta (use international format, e.g. +2348012345678).` };
      } else {
        // Template resolution: explicit arg → firm mapping (rent_reminder) →
        // first APPROVED template from the LIVE listing.
        let templateName = args.templateName;
        let templateLanguage = args.templateLanguage;
        let resolution = "explicit-arg";
        if (!templateName) {
          const mapping = (dbState.templateMappings || []).find(
            (m: any) => m.messageType === "rent_reminder",
          );
          if (mapping) {
            templateName = mapping.templateName;
            templateLanguage = mapping.templateLanguage;
            resolution = `firm-mapping (rent_reminder)`;
          } else {
            const approved = liveTemplates.find((t) => t.status === "APPROVED");
            if (approved) {
              templateName = approved.name;
              templateLanguage = approved.language;
              resolution = "first-approved-live-template";
            }
          }
        }
        if (!templateName) {
          result.testSend = { error: "No template available to test with (no explicit arg, no firm mapping, no APPROVED live template)." };
        } else {
          // Exact-repro vars: reuse the newest failed/scheduled message data
          // for this recipient if it exists.
          const repro = (dbState.recentScheduledWhatsappMessages || []).find(
            (m: any) => m.recipientPhone && normalisePhoneForMeta(m.recipientPhone) === to && m.templateData,
          );
          const liveMatch = liveTemplates.find(
            (t) => t.name === templateName && t.language === (templateLanguage || t.language),
          );
          const templateVars =
            args.templateVars && args.templateVars.length
              ? args.templateVars
              : buildTestVars(liveMatch?.variableCount ?? 1, repro?.templateData ?? null);

          const payload = {
            messaging_product: "whatsapp",
            to,
            type: "template",
            template: {
              name: templateName,
              language: { code: templateLanguage || "en" },
              components: templateVars.length
                ? [{ type: "body", parameters: templateVars.map((t) => ({ type: "text", text: t })) }]
                : [],
            },
          };
          // GATEWAY-SELECTED URL — the exact /messages endpoint
          // whatsappMessagesUrl() builds for the ACTIVE gateway (Graph API
          // for Meta; the Chakra pass-through otherwise) — the same URL the
          // production sendWhatsAppCore posts to.
          const url = whatsappMessagesUrl(creds);
          const requestLog = {
            method: "POST",
            url,
            headers: { "Authorization": "Bearer [REDACTED]", "Content-Type": "application/json" },
            body: payload,
          };
          try {
            const res = await fetch(url, {
              method: "POST",
              headers,
              body: JSON.stringify(payload),
            });
            const raw = await res.text();
            let data: any = null;
            try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
            const messageId = data?.messages?.[0]?.id;
            const parsedErr = data ? extractWaError(data) : null;
            result.testSend = {
              request: requestLog,
              httpStatus: res.status,
              rawResponse: raw.slice(0, RAW_SLICE),
              success: res.ok && !!messageId,
              messageId: messageId ?? null,
              parsedError: parsedErr ?? null,
              explainedError:
                res.ok && messageId
                  ? null
                  : explainWhatsAppError(parsedErr) ||
                    (raw ? raw.slice(0, 300) : `HTTP ${res.status} with empty body`),
              templateResolution: {
                how: resolution,
                name: templateName,
                language: templateLanguage ?? "en",
                varsSent: templateVars,
                varsSource: args.templateVars ? "explicit-arg" : repro ? "exact-repro-from-scheduled-message" : "generated-test-values",
              },
            };
          } catch (e: any) {
            result.testSend = {
              request: requestLog,
              error: `Request failed: ${e?.message || e}`,
              templateResolution: { how: resolution, name: templateName, language: templateLanguage ?? "en" },
            };
          }
        }
      }
    } else if (args.sendTest && !args.testPhone) {
      result.testSend = { skipped: "sendTest=true but no testPhone provided." };
    } else {
      result.testSend = { skipped: "sendTest not requested — read-only diagnostic." };
    }

    result._meta.durationMs = Date.now() - startedAt;
    return result;
  },
});

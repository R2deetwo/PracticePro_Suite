import { action, internalAction, internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { logError } from "./observability";
import { api, internal } from "./_generated/api";
import { requireFirmUser } from "./authHelpers";
import { resolveCaller, assertSameFirm } from "./callerAuth";
import { buildAutomatedWhatsAppSuffix, portalCtaForMessageType, emailCtaButton } from "./emailBranding";
import { normaliseNgPhone, formatNgPhoneE164 } from "./ngPhone";
import { userWhatsAppNumber } from "./reminderChannels";
// GATEWAY SELECTION (2026-12-13, owner request: "cut out Chakra"): direct
// Meta (Cloud API) via META_WA_* env vars OR the legacy Chakra plugin —
// one resolver, one URL builder, identical payload contract both ways.
import { resolveWhatsAppProvider, whatsappMessagesUrl, whatsappProviderLabel } from "./whatsappProvider";
// ROUND 54 (owner spec 2026-12-07, WhatsApp pipeline chunk): the 24h session
// window rule (pure) + the skip/fallback log writers.
import { isWithin24hWindow } from "./whatsappOptIn";

// Chakra's WhatsApp plan-upgrade billing page — the action link surfaced in
// admin UI whenever the gateway returns the 402 billing gate (Task 37 live
// test: "Template Message sending is disabled. You need to upgrade to a
// paid plan." — the root cause of EVERY failed template send).
export const CHAKRA_WHATSAPP_BILLING_URL =
  "https://app.chakrahq.com/admin/billing/chakra-whatsapp-upgrade";

// CENTRAL EMAIL REGISTRY (2026-12-22, owner brief): sender identity, provider
// seam and retry policy resolve from convex/emailRegistry.ts — no component
// hardcodes functional addresses or the legacy personal fallback any more.
import { senderIdentity, emailProvider, EMAIL_RETRY, isRetryableDeliveryStatus } from "./emailRegistry";
import { sendViaWoosh } from "./wooshMailAdapter";

// ─── INTERNAL WRAPPER: sendWhatsAppInternal ──────────────────────────────
// ROUND A (C6): the send logic lives in the INTERNAL cores
// (sendWhatsAppCore / sendEmailCore) so trusted server-side callers
// (crons, schedulers, portal flows, the retry dispatcher) can reach it
// directly. This wrapper is kept for the established
// internal.communications.sendWhatsAppInternal convention.
// 2026-11-24: automated free-form sends through this wrapper carry the
// attribution suffix (see sendWhatsAppCore's `automated` flag).
export const sendWhatsAppInternal = internalAction({
  args: {
    to: v.string(),
    messageText: v.string(),
    firmId: v.string(),
    templateName: v.optional(v.string()),
    templateVars: v.optional(v.array(v.string())),
    templateLanguage: v.optional(v.string()),
    // Attribution (2026-11-24): free-form sends through the AUTOMATED path
    // carry the "— Automated notice … via PracticePro (link)" suffix. The
    // public gate passes false (a user's own compose stays clean); the
    // server-side callers (crons, portals dispatch, visitor passes,
    // scheduler sends) omit it and default to automated=true.
    automated: v.optional(v.boolean()),
    // Template retry configuration (mirrors sendWhatsApp's public args) —
    // lets cron-driven automation use the window-fallback too.
    fallback: v.optional(v.object({
      messageType: v.string(),
      templateVarsData: v.optional(v.object({
        tenantName: v.optional(v.string()),
        amount: v.optional(v.number()),
        totalPayable: v.optional(v.number()),
        serviceCharge: v.optional(v.number()),
        address: v.optional(v.string()),
        firmName: v.optional(v.string()),
        dueDate: v.optional(v.string()),
        messageText: v.optional(v.string()),
        // ── VMS visitor-pass fields (2026-11-24 gap set) — passed by
        // the visitorManagement fallback so the visitor_pass template
        // renders from real visit data.
        visitorName: v.optional(v.string()),
        estateName: v.optional(v.string()),
        tokenCode: v.optional(v.string()),
        visitDate: v.optional(v.string()),
        validUntil: v.optional(v.string()),
        // ── ROUND 53 — the matter title for vega_court_update (the
        // "update on your matter {{2}}" slot); event reminders carry the
        // event title in messageText.
        matterTitle: v.optional(v.string()),
      })),
    })),
    retryTemplateLocales: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<{ success: boolean; simulated?: boolean; error?: string; errorClass?: string; messageId?: string; usedTemplate?: boolean }> => {
    // AUTOMATED wrapper — free-form sends carry the attribution suffix
    // (an explicit `automated: false` from a caller still opts out).
    return await ctx.runAction(internal.communications.sendWhatsAppCore, { ...args, automated: args.automated ?? true });
  },
});

// ─── ROUND A (C6): PUBLIC SENDER GATES ────────────────────────────────────
// sendEmail/sendWhatsApp were previously PUBLIC actions with no caller
// auth — an open relay through the platform's Brevo/Chakra accounts, with
// the WhatsApp quota charged to a caller-supplied firmId. The send logic
// now lives in the internal cores (sendEmailCore / sendWhatsAppCore —
// renamed below, bodies unchanged); these PUBLIC wrappers add, in order:
//   1. session auth (staff or portal — resolveCaller),
//   2. firm binding — sends are only allowed for the caller's OWN firm, so
//      the quota charge and platform accounts can only ever be used on
//      the caller's own firm's behalf (assertSameFirm),
//   3. a per-caller rate limit (30 sends/minute/channel).
// Trusted server-side callers use internal.communications.*Core / the
// *Internal wrappers directly.
export const sendEmail = action({ // ROUND A (C6): public gate — auth + firm binding + per-caller rate limit, then delegates to internal.communications.sendEmailCore.
  args: {
    to: v.string(),
    toName: v.optional(v.string()),
    subject: v.string(),
    htmlContent: v.string(),
    firmId: v.string(),
    senderName: v.optional(v.string()),
    replyTo: v.optional(v.string()),
    recordLog: v.optional(v.boolean()),
    attachment: v.optional(v.object({
      name: v.string(),
      contentBase64: v.string(),
    })),
    // IDEMPOTENCY (2026-12-22): a caller-supplied key that dedupes retries —
    // the same key within the delivery log returns the FIRST result instead
    // of double-sending. Optional; unkeyed callers behave exactly as before.
    idempotencyKey: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ success: boolean; simulated?: boolean; error?: string; messageId?: string }> => {
    const { sessionToken, userEmail, ...coreArgs } = args as any;
    const caller = await resolveCaller(ctx, { sessionToken, userEmail });
    assertSameFirm(caller, args.firmId);
    const allowed = await ctx.runMutation(internal.securityHelpers.consumeRateLimit, {
      key: `comms-email:${String(caller._id)}`,
      maxRequests: 30,
      windowMs: 60_000,
    });
    if (!allowed) {
      return { success: false, simulated: false, error: "Rate limit exceeded (30 emails/minute). Please try again shortly." };
    }
    return await ctx.runAction(internal.communications.sendEmailCore, coreArgs);
  },
});

export const sendWhatsApp = action({
  args: {
    to: v.string(),
    messageText: v.string(),
    templateName: v.optional(v.string()),
    templateVars: v.optional(v.array(v.string())),
    templateLanguage: v.optional(v.string()),
    firmId: v.string(),
    fallback: v.optional(v.object({
      messageType: v.string(),
      templateVarsData: v.optional(v.object({
        tenantName: v.optional(v.string()),
        amount: v.optional(v.number()),
        totalPayable: v.optional(v.number()),
        serviceCharge: v.optional(v.number()),
        address: v.optional(v.string()),
        firmName: v.optional(v.string()),
        dueDate: v.optional(v.string()),
        messageText: v.optional(v.string()),
        // ── VMS visitor-pass fields (2026-11-24 gap set) — the
        // visitorManagement fallback passes these so the visitor_pass
        // template renders from real visit data.
        visitorName: v.optional(v.string()),
        estateName: v.optional(v.string()),
        tokenCode: v.optional(v.string()),
        visitDate: v.optional(v.string()),
        validUntil: v.optional(v.string()),
        // ── ROUND 53 — the matter title for vega_court_update (the
        // "update on your matter {{2}}" slot); event reminders carry the
        // event title in messageText.
        matterTitle: v.optional(v.string()),
      })),
    })),
    retryTemplateLocales: v.optional(v.boolean()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ success: boolean; simulated?: boolean; error?: string; errorClass?: string; messageId?: string; usedTemplate?: boolean }> => {
    const { sessionToken, userEmail, ...coreArgs } = args as any;
    const caller = await resolveCaller(ctx, { sessionToken, userEmail });
    assertSameFirm(caller, args.firmId);
    const allowed = await ctx.runMutation(internal.securityHelpers.consumeRateLimit, {
      key: `comms-whatsapp:${String(caller._id)}`,
      maxRequests: 30,
      windowMs: 60_000,
    });
    if (!allowed) {
      return { success: false, simulated: false, errorClass: "rate_limited", error: "Rate limit exceeded (30 WhatsApp messages/minute). Please try again shortly." };
    }
    // MANUAL compose (a staff member's own message) — never carries the
    // automated attribution suffix. Direct core callers (crons, portals,
    // visitor passes, scheduler sends) default to automated=true.
    return await ctx.runAction(internal.communications.sendWhatsAppCore, { ...coreArgs, automated: false });
  },
});

// ─── ROUND 53: SEND TEST WHATSAPP (Settings → Notifications) ───────────
// The owner-facing delivery test behind the "Send Test WhatsApp" button:
// proves the caller's own saved number + the gateway + (outside the 24h
// reply window) the firm's mapped template all work — no matter, no
// recipient, no composer needed. Caller-verified (bearer session),
// rate-limited (30/min — same envelope as the sendWhatsApp gate), and it
// charges the SAME WhatsApp quota any send does (the point is testing the
// real path, not a dry run).
export const sendTestWhatsApp = action({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ success: boolean; simulated?: boolean; error?: string; errorClass?: string; messageId?: string; usedTemplate?: boolean }> => {
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const firmId = (caller as any).firmId;
    if (!firmId) {
      return { success: false, error: "Missing firm context — please sign in again and retry." };
    }
    const number = userWhatsAppNumber(caller);
    if (!number) {
      return {
        success: false,
        error: "No WhatsApp number on your profile yet — save one in Settings → Profile (WhatsApp Number), then test it here.",
      };
    }
    const allowed = await ctx.runMutation(internal.securityHelpers.consumeRateLimit, {
      key: `comms-whatsapp:${String(caller._id)}`,
      maxRequests: 30,
      windowMs: 60_000,
    });
    if (!allowed) {
      return { success: false, simulated: false, errorClass: "rate_limited", error: "Rate limit exceeded (30 WhatsApp messages/minute). Please try again shortly." };
    }
    // Free-form first (delivers inside the 24h reply window); on the
    // window rejection the core retries with the firm's mapped
    // delivery_test template (the vega_delivery_test def — auto-mapped by
    // the daily sync once Meta approves it). The returned error carries
    // the provider's own explanation either way.
    const result: any = await ctx.runAction(internal.communications.sendWhatsAppCore, {
      to: number,
      messageText: `This is a test message from your PracticePro workspace — it confirms WhatsApp delivery to ${formatNgPhoneE164(number) || number}.`,
      firmId,
      automated: false,
      fallback: {
        messageType: "delivery_test",
        templateVarsData: { tenantName: caller.name || "there" },
      },
    });
    return result;
  },
});

// ─── Email: Brevo (formerly Sendinblue) ────────────────────────────────────────
// ROUND A (C6): renamed to the INTERNAL core — the public sendEmail gate
// (auth + firm binding + rate limit) is defined above and delegates here.
export const sendEmailCore = internalAction({
  args: {
    to: v.string(),
    toName: v.optional(v.string()),
    subject: v.string(),
    htmlContent: v.string(),
    firmId: v.string(),
    // CARBON COPY (owner report 2026-12-08: "i did not see any email"): the
    // automated WhatsApp→email fallback delivered only to the CLIENT
    // contact's email on file — which can be a system-generated address
    // nobody checks — so the owner never saw a proof. Automated fallbacks
    // now CC the firm's owner/admin email so a visible copy always lands.
    cc: v.optional(v.string()),
    // SENDER IDENTITY (user feedback 2026-09-08: "the email name did not
    // show the name of the firm"). The display name shown in the
    // recipient's inbox now defaults to the SENDING FIRM's name — the
    // sender email stays the verified Brevo address, but the name the
    // customer sees is the firm they know. replyTo routes answers to the
    // staff member who sent it (normal email-service behaviour).
    senderName: v.optional(v.string()),
    replyTo: v.optional(v.string()),
    recordLog: v.optional(v.boolean()),
    // PDF ATTACHMENT (user feedback 2026-09-12: "should we not make it a
    // pdf as well so that what they see in the email attachment is what
    // they get from their portal"). Receipts ride as a real PDF document
    // so the inbox copy is the document itself, not an email that merely
    // LOOKS like a receipt. Brevo expects { name, content } with content
    // base64-encoded.
    attachment: v.optional(v.object({
      name: v.string(),
      contentBase64: v.string(),
    })),
    // IDEMPOTENCY (2026-12-22): optional caller-supplied key. A replay with
    // the same key returns the FIRST delivery result instead of double-
    // sending (see email_deliveries in convex/schema.ts).
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ── IDEMPOTENCY: a keyed replay returns the FIRST result. ─────────────
    // Honesty rule: 'sent' AND 'queued' are provider-accepted states (success
    // with deliveryState); 'bounced'/'rejected'/'failed' replay as failures.
    if (args.idempotencyKey) {
      const existing: any = await ctx.runQuery(internal.communications.getEmailDeliveryByKey, { key: args.idempotencyKey });
      if (existing) {
        const accepted = existing.status === "sent" || existing.status === "queued";
        return { success: accepted, simulated: false, error: accepted ? undefined : (existing.error || existing.status), messageId: existing.messageId ?? undefined, deduped: true };
      }
    }

    // ── PROVIDER SEAM (2026-12-22): EMAIL_PROVIDER routes the send. ──────
    // 'brevo' (default) is the live adapter below; 'woosh' delegates to the
    // Workspaces v1 outbound adapter (implemented 2026-12-24 — see
    // convex/wooshMailAdapter.ts + docs/WOOSH_INTEGRATION_CONTRACT.md).
    // Honest states throughout: queued/sent are provider acceptances with a
    // deliveryState; every failure is classified and visible.
    if (emailProvider(process.env).provider === "woosh") {
      // ATTACHMENT GUARD: the Workspaces v1 send contract carries no
      // attachment field (only a raw-MIME override) — a PDF-bearing send on
      // the woosh lane must FAIL honestly, never silently drop the receipt.
      if (args.attachment) {
        const reason = "Woosh Workspaces v1 send does not support attachments — the PDF receipt would be silently dropped. Deliver attachment-bearing email via the brevo provider.";
        await logError(ctx, { scope: "messaging", name: "communications:woosh:attachmentUnsupported", error: new Error(reason), severity: "warning" });
        await ctx.runMutation(internal.communications.recordEmailDelivery, {
          key: args.idempotencyKey ?? undefined,
          firmId: args.firmId ?? undefined,
          provider: "woosh",
          to: String(args.to || "").trim(),
          subject: String(args.subject || "").slice(0, 200) || undefined,
          status: "failed",
          error: reason.slice(0, 500),
        });
        return { success: false, simulated: false, error: reason };
      }
      const viaWoosh = await sendViaWoosh({
        role: "noreply",
        to: args.to,
        toName: args.toName ?? null,
        subject: args.subject,
        htmlContent: args.htmlContent,
        replyTo: args.replyTo ?? null,
        idempotencyKey: args.idempotencyKey ?? null,
      });
      // Discriminated union: handle EVERY adapter outcome honestly.
      //   queued = accepted into the provider pipeline (NOT a delivery)
      //   sent   = provider handoff recorded (STILL not proof of receipt —
      //            only an arrival read or a signed bounce webhook upgrades
      //            a record to delivered)
      //   sender_not_owned / failed / not_configured = visible failures
      // Failure path first (explicit narrowing): not_configured |
      // sender_not_owned | failed — every one carries a reason, every one
      // is a visible failure (never a fabricated success).
      if (viaWoosh.status !== "sent" && viaWoosh.status !== "queued") {
        const wooshReason = viaWoosh.reason;
        await logError(ctx, {
          scope: "messaging", name: "communications:woosh:outboundFailed",
          error: new Error(wooshReason),
          severity: "warning",
        });
        await ctx.runMutation(internal.communications.recordEmailDelivery, {
          key: args.idempotencyKey ?? undefined,
          firmId: args.firmId ?? undefined,
          provider: "woosh",
          to: String(args.to || "").trim(),
          subject: String(args.subject || "").slice(0, 200) || undefined,
          status: "failed",
          error: wooshReason.slice(0, 500),
        });
        return { success: false, simulated: false, error: wooshReason };
      }
      // Provider-accepted path (queued | sent): recorded with the provider's
      // own state — acceptance is NOT delivery.
      await ctx.runMutation(internal.communications.recordEmailDelivery, {
        key: args.idempotencyKey ?? undefined,
        firmId: args.firmId ?? undefined,
        provider: "woosh",
        to: String(args.to || "").trim(),
        subject: String(args.subject || "").slice(0, 200) || undefined,
        status: viaWoosh.status,
        messageId: viaWoosh.providerMessageId ?? viaWoosh.outboundId,
      });
      return {
        success: true,
        simulated: false,
        messageId: viaWoosh.providerMessageId ?? viaWoosh.outboundId,
        deliveryState: viaWoosh.status,
        outboundId: viaWoosh.outboundId,
      };
    }

    // Use the same env var as myFunctions.ts sendBrevoEmail (PracticePro_Vega_Mailer)
    // Fall back to BREVO_API_KEY for backwards compatibility
    const BREVO_API_KEY = process.env.PracticePro_Vega_Mailer || process.env.BREVO_API_KEY;

    const recordFailure = async (error: string, attempts: number) => {
      await ctx.runMutation(internal.communications.recordEmailDelivery, {
        key: args.idempotencyKey ?? undefined,
        firmId: args.firmId ?? undefined,
        provider: "brevo",
        to: String(args.to || "").trim(),
        subject: String(args.subject || "").slice(0, 200) || undefined,
        status: "failed",
        error: error.slice(0, 500),
        attempts,
      });
    };

    if (!BREVO_API_KEY) {
      // HONESTY FIX (Messages false-"sent" bug): previously returned
      // { success: true, simulated: true } here, so every caller that only
      // checked result.success marked the message "sent" while NOTHING was
      // delivered. An unconfigured provider is a FAILURE, not a success.
      await logError(ctx, {
        scope: "messaging", name: "communications:brevo:missingApiKey",
        error: new Error("Brevo API key not set — email NOT delivered"),
        severity: "warning",
      });
      await recordFailure("Brevo API key missing on deployment", 0);
      return {
        success: false,
        simulated: true,
        error: "Email is not configured on this deployment (Brevo API key missing) — the email was NOT delivered. Set PracticePro_Vega_Mailer or BREVO_API_KEY in the Convex dashboard.",
      };
    }

    if (!args.to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(args.to).trim())) {
      const reason = `Invalid recipient email address: "${args.to}"`;
      await recordFailure(reason, 0);
      return { success: false, simulated: false, error: reason };
    }

    // Attachment guards: a malformed or oversized payload must fail LOUDLY
    // before the API call, not as a vague Brevo 400 afterwards. Receipt
    // PDFs are ~10-30KB; the cap catches accidental whole-file uploads.
    if (args.attachment) {
      const b64 = String(args.attachment.contentBase64 || "");
      if (!b64) {
        const reason = "Attachment contentBase64 is empty — the email was NOT sent.";
        await recordFailure(reason, 0);
        return { success: false, simulated: false, error: reason };
      }
      if (b64.length > 8_000_000) {
        const reason = `Attachment "${args.attachment.name}" is too large (${Math.round(b64.length / 1024)}KB base64) — the email was NOT sent.`;
        await recordFailure(reason, 0);
        return { success: false, simulated: false, error: reason };
      }
    }

    // ── SENDER IDENTITY (central registry): the Brevo-verified address wins;
    // the legacy personal bridge keeps unconfigured deployments delivering —
    // flagged in emailRegistry + the founder panel, never silent.
    const sender = senderIdentity(process.env);
    let attempts = 0;
    let lastError = "";
    while (attempts < EMAIL_RETRY.maxAttempts) {
      attempts++;
      try {
        // BREVO replyTo SHAPE FIX (owner report 2026-12-16: Brevo API error
        // (400) {"code":"invalid_parameter","message":"replyTo is not valid"}):
        // Brevo's v3/smtp/email schema types `replyTo` as a SINGLE OBJECT
        // { email, name } — NOT the array shape that `to`/`cc`/`bcc` use. The
        // array here made Brevo reject EVERY send that carried a reply-to,
        // silently killing the email channel. It is now only included when the
        // caller's address is a well-formed email (regex-validated) and always
        // as the object shape Brevo expects; otherwise the field is omitted
        // entirely and Brevo defaults replies to the verified sender address.
        const replyToObject =
          args.replyTo && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(args.replyTo).trim())
            ? {
                email: String(args.replyTo).trim(),
                name: (args.senderName || "PracticePro").toString().slice(0, 90),
              }
            : undefined;
        const cc = args.cc && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(args.cc).trim())
          ? [{ email: String(args.cc).trim() }]
          : undefined;
        const response = await fetch("https://api.brevo.com/v3/smtp/email", {
          method: "POST",
          headers: {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "api-key": BREVO_API_KEY,
          },
          body: JSON.stringify({
            sender: {
              name: (args.senderName || sender.name).toString().slice(0, 90),
              email: sender.email,
            },
            to: [{ email: String(args.to).trim(), name: (args.toName || args.to).toString().slice(0, 90) }],
            ...(cc ? { cc } : {}),
            ...(replyToObject ? { replyTo: replyToObject } : {}),
            subject: args.subject,
            htmlContent: args.htmlContent,
            ...(args.attachment
              ? { attachment: [{ name: args.attachment.name, content: String(args.attachment.contentBase64) }] }
              : {}),
          }),
        });

        if (!response.ok) {
          const err = await response.text();
          lastError = `Brevo API error (${response.status}): ${err}`;
          // BOUNDED RETRY (2026-12-22): only transient conditions (429/5xx)
          // get another attempt; 4xx rejections fail immediately and visibly.
          if (isRetryableDeliveryStatus(response.status) && attempts < EMAIL_RETRY.maxAttempts) {
            await new Promise((r) => setTimeout(r, EMAIL_RETRY.backoffMs[Math.min(attempts - 1, EMAIL_RETRY.backoffMs.length - 1)]));
            continue;
          }
          break;
        }

        const data = await response.json().catch(() => ({}));
        // Brevo returns { messageId: "<...>" } on success — surface it so the
        // audit trail can correlate with the provider.
        await ctx.runMutation(internal.communications.recordEmailDelivery, {
          key: args.idempotencyKey ?? undefined,
          firmId: args.firmId ?? undefined,
          provider: "brevo",
          to: String(args.to).trim(),
          subject: String(args.subject || "").slice(0, 200) || undefined,
          status: "sent",
          messageId: data?.messageId ? String(data.messageId) : undefined,
          attempts,
        });
        return { success: true, simulated: false, messageId: data?.messageId, attempts };
      } catch (error: any) {
        lastError = String(error?.message || error);
        if (attempts < EMAIL_RETRY.maxAttempts) {
          await new Promise((r) => setTimeout(r, EMAIL_RETRY.backoffMs[Math.min(attempts - 1, EMAIL_RETRY.backoffMs.length - 1)]));
          continue;
        }
        break;
      }
    }

    // Exhausted retries or a non-retryable rejection — loud, logged, recorded.
    await logError(ctx, {
      scope: "messaging", name: "communications:brevo:sendFailed",
      error: new Error(lastError || "unknown Brevo failure"),
      context: { attempts },
    });
    await recordFailure(lastError || "unknown Brevo failure", attempts);
    return { success: false, simulated: false, error: lastError, attempts };
  },
});

// ─── Delivery log helpers (central email architecture, 2026-12-22) ───────────
// The idempotency lookup behind sendEmailCore's keyed replay.
export const getEmailDeliveryByKey = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("email_deliveries")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .first();
  },
});

// One row per send attempt (success AND failure) — the delivery record that
// makes provider outages visible. Never stores message bodies.
export const recordEmailDelivery = internalMutation({
  args: {
    key: v.optional(v.string()),
    firmId: v.optional(v.string()),
    provider: v.string(),
    to: v.string(),
    subject: v.optional(v.string()),
    status: v.string(),
    messageId: v.optional(v.string()),
    error: v.optional(v.string()),
    attempts: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("email_deliveries", { ...args, createdAt: Date.now() });
  },
});

// ─── WhatsApp: Chakra Chat (pass-through to Meta Cloud API) ─────────────────
//
// Required environment variables (set in Convex dashboard → Settings → Environment):
//   CHAKRA_ACCESS_TOKEN     — Bearer token from Chakra Chat
//   CHAKRA_PLUGIN_ID        — Found in Chakra Chat → WhatsApp setup → 3-dot menu
//   CHAKRA_PHONE_NUMBER_ID  — Found in Chakra Chat → WhatsApp setup → gear icon
//   CHAKRA_WA_API_VERSION   — e.g. "v19.0" (default used if not set)
//
/** The firm's display name for automated-message footers (best-effort). */
export const getFirmNameInternal = internalQuery({
  args: { firmId: v.string() },
  handler: async (ctx, args): Promise<string | null> => {
    const firm: any = await ctx.db.get(args.firmId as any).catch(() => null);
    return firm?.name ? String(firm.name) : null;
  },
});

/** The firm's product ('legal' | 'property' | 'unified' | null) — the
 *  login-modal theme key + branding for INTERNAL-staff email CTAs (the
 *  "Log In" deep link needs to know which product-scoped login to open). */
export const getFirmProductInternal = internalQuery({
  args: { firmId: v.string() },
  handler: async (ctx, args): Promise<string | null> => {
    const firm: any = await ctx.db.get(args.firmId as any).catch(() => null);
    return firm?.product ? String(firm.product) : null;
  },
});

/** OWNER-VISIBILITY (owner report 2026-12-08): the address the automated
 *  WhatsApp→email fallback CCs so the OWNER always receives a visible copy.
 *  Resolution order: the firm record's createdBy when it holds an email →
 *  the firm's owner-role user → the first admin → any staff email.
 *  Best-effort: a null result simply skips the CC. */
export const resolveAutomatedFallbackCc = internalQuery({
  args: { firmId: v.string() },
  handler: async (ctx, args): Promise<{ ccEmail: string | null; source: string | null }> => {
    const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const firm: any = await ctx.db.get(args.firmId as any).catch(() => null);
    const createdByEmail = String(firm?.createdBy || firm?.created_by || "").trim();
    if (createdByEmail && EMAIL_RE.test(createdByEmail)) {
      return { ccEmail: createdByEmail, source: "firm.createdBy" };
    }
    const users: any[] = await ctx.db
      .query("users")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .take(60);
    const withEmail = users.filter((u: any) => u.email && EMAIL_RE.test(String(u.email)));
    const pick = (roles: string[]) =>
      withEmail.find((u: any) => roles.includes(String(u.role || "").toLowerCase()));
    const owner = pick(["owner", "founder"]);
    if (owner) return { ccEmail: owner.email, source: `user.role=${owner.role}` };
    const admin = pick(["admin", "administrator", "lawyer"]);
    if (admin) return { ccEmail: admin.email, source: `user.role=${admin.role}` };
    if (withEmail.length > 0) return { ccEmail: withEmail[0].email, source: "first-staff-user" };
    return { ccEmail: null, source: null };
  },
});

// ── ROUND 54 (owner spec 2026-12-07, WhatsApp pipeline chunk): the skip log
// writer. A message that was never sent (recipient opted out / 24h window
// closed with no approved template / no email for the fallback) is recorded
// in Messages → Sent as a 'skipped' row with the reason + the fallback
// channel that carried it — never a silent non-event.
const WHATSAPP_SKIP_TEXT: Record<string, string> = {
  recipient_opted_out: "The recipient opted out of WhatsApp messages (STOP / UNSUBSCRIBE). No message was sent — respect the opt-out.",
  outside_24h_window: "The 24-hour WhatsApp session window is closed (no inbound reply within 24h) and free-form sends are barred outside it.",
  no_approved_template: "No approved WhatsApp template was available to reach this recipient outside the 24-hour window.",
  no_email_for_fallback: "The WhatsApp send failed and no email address was on record to fall back to.",
};

export const logWhatsAppSkip = internalMutation({
  args: {
    firmId: v.string(),
    to: v.string(),
    messagePreview: v.optional(v.string()),
    skipReason: v.string(),
    fallbackChannel: v.optional(v.string()),
    fallbackSent: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("automation_logs", {
      firmId: args.firmId,
      messageType: "custom",
      channel: "whatsapp",
      recipient: args.to,
      messagePreview: args.messagePreview?.slice(0, 120),
      direction: "outbound",
      sentAt: Date.now(),
      status: "skipped",
      skipReason: args.skipReason,
      errorClass: args.skipReason,
      errorMessage: WHATSAPP_SKIP_TEXT[args.skipReason] ?? args.skipReason,
      fallbackChannel: args.fallbackChannel,
      triggeredBy: args.fallbackSent ? "whatsapp-pipeline+brevo-fallback" : "whatsapp-pipeline",
    });
  },
});

// ── ROUND 54: the Brevo email fallback's own log row (channel 'email').
export const logWhatsAppEmailFallback = internalMutation({
  args: {
    firmId: v.string(),
    to: v.string(),
    toEmail: v.string(),
    messagePreview: v.optional(v.string()),
    sent: v.boolean(),
    messageId: v.optional(v.string()),
    error: v.optional(v.string()),
    // OWNER-VISIBILITY CC (owner report 2026-12-08): the firm email that
    // also received the fallback copy — recorded so the audit trail shows
    // exactly who saw what.
    ccEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("automation_logs", {
      firmId: args.firmId,
      messageType: "custom",
      channel: "email",
      recipient: args.toEmail,
      messagePreview: (args.messagePreview || "").slice(0, 120) || `WhatsApp fallback (to ${args.to})`,
      direction: "outbound",
      sentAt: Date.now(),
      status: args.sent ? "sent" : "failed",
      senderName: "WhatsApp Fallback",
      messageId: args.messageId,
      ccEmail: args.ccEmail,
      errorMessage: args.error,
      errorClass: args.sent ? undefined : "brevo_fallback_failed",
      triggeredBy: "brevo-fallback",
    });
  },
});

export const sendWhatsAppCore = internalAction({ // ROUND A (C6): internal core (was the public sendWhatsApp). The public gate (auth + firm binding + rate limit) is defined above and delegates here.
  args: {
    to: v.string(),           // Recipient phone number in international format: +2348012345678
    messageText: v.string(),  // Plain text message body (for session/free-form messages)
    // For template messages (required for business-initiated outside 24h window):
    templateName: v.optional(v.string()),
    templateVars: v.optional(v.array(v.string())),
    // Template LOCALE — Meta matches name + language exactly; a template
    // registered under "en_US" is invisible to a send requesting "en"
    // (and vice versa). Callers may pass the locale; default "en". The
    // server retries en_US/en_GB when the name+language pair isn't found
    // (retryTemplateLocales, default true).
    templateLanguage: v.optional(v.string()),
    firmId: v.string(),
    // ── AUTOMATIC TEMPLATE FALLBACK (server-side, 2026-09-12) ──────────
    // THE bug this kills: every cron/scheduled/bulk send went out
    // free-form ONLY, and free-form is rejected by Meta (error 131047)
    // whenever the resident hasn't replied within 24h — so ALL automated
    // reminders failed silently outside the window. The client-side
    // fallback only covered ComposeModal; portals.ts scheduled dispatch,
    // sentry.ts crons and portal invites had nothing.
    // Now: pass `fallback` with a messageType (+ the recipient's data) and
    // this action retries a window-class failure with the firm's MAPPED
    // template — resolved from whatsapp_template_mappings, variables built
    // from templateVarsData, locale chain tried automatically — inside the
    // SAME quota charge. No caller churn: absent `fallback` behaves exactly
    // as before.
    fallback: v.optional(v.object({
      messageType: v.string(),               // AutomationMessageType
      templateVarsData: v.optional(v.object({
        tenantName: v.optional(v.string()),
        amount: v.optional(v.number()),
        totalPayable: v.optional(v.number()),
        serviceCharge: v.optional(v.number()),
        address: v.optional(v.string()),
        firmName: v.optional(v.string()),
        dueDate: v.optional(v.string()),
        messageText: v.optional(v.string()),
        // ── 2026-11-24 payment-slot fields (owner directive: bank details
        // carry the firm's OWN default account). Callers rarely pass
        // these — when a mapped template's varOrder needs bank fields,
        // the send path resolves them from the firm's Settings →
        // Financial Configuration default account below.
        bankName: v.optional(v.string()),
        accountName: v.optional(v.string()),
        accountNumber: v.optional(v.string()),
        paymentKind: v.optional(v.string()),   // "rent" / "service charge" / "invoice"
        daysOverdue: v.optional(v.string()),   // "{{n}} days overdue" slot
        // ── VMS visitor-pass fields (2026-11-24 gap set) — the visitor
        // flow calls sendWhatsAppCore directly with these; the template
        // retry renders them in the labeled slot order.
        visitorName: v.optional(v.string()),
        estateName: v.optional(v.string()),
        tokenCode: v.optional(v.string()),
        visitDate: v.optional(v.string()),
        validUntil: v.optional(v.string()),
        // ── ROUND 53 — the matter title for vega_court_update (the
        // "update on your matter {{2}}" slot); event reminders carry the
        // event title in messageText.
        matterTitle: v.optional(v.string()),
      })),
    })),
    // When a template-first send fails with a name+locale lookup miss,
    // automatically retry the other common English locales (default true).
    retryTemplateLocales: v.optional(v.boolean()),
    // EMAIL E2E TEST (owner spec 2026-12-08): when set, the Brevo email
    // fallback goes to THIS address instead of the contact record's email
    // on file. Test-only — lets the round54 live test point the full
    // WhatsApp→skip→email-fallback pipeline at a Woosh test inbox
    // (pp-vega-e2e-*@woosh.dpdns.org) so delivery is provable end-to-end.
    // Never set by production callers; the contact record stays the source
    // of truth for real sends.
    emailOverride: v.optional(v.string()),
    // Attribution (2026-11-24, owner directive "include a subtle, clean link
    // back to the workspace so recipients see how it was sent"): when true
    // (the DEFAULT — cron/scheduler/portal/VMS callers omit it), free-form
    // sends carry the "— Automated notice … via PracticePro (link)" suffix.
    // The public sendWhatsApp gate passes false (manual compose). Template
    // sends can NEVER carry appended text (Meta requires the exact approved
    // body) — the suffix applies to the free-form attempt only.
    automated: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<{ success: boolean; simulated?: boolean; error?: string; errorClass?: string; messageId?: string; usedTemplate?: boolean }> => {
    // Check and increment quota — type explicitly to avoid circular inference
    const quotaResult: { success: boolean; error?: string; limit?: number } = await ctx.runMutation(
      internal.myFunctions.incrementWhatsAppQuota,
      { firmId: args.firmId }
    );
    if (!quotaResult.success) {
      return { 
        success: false, 
        simulated: false, 
        errorClass: "quota_exceeded",
        error: `Monthly WhatsApp limit reached (${quotaResult.limit}). Please upgrade your plan to continue sending automated messages.` 
      };
    }

    // ── GATEWAY SELECTION (2026-12-13, owner request: "cut out Chakra") ──
    // Direct Meta (WhatsApp Cloud API) when META_WA_ACCESS_TOKEN +
    // META_WA_PHONE_NUMBER_ID are set — no Chakra account, no Chakra
    // subscription, no Chakra 402 "upgrade to a paid plan" gate; Meta
    // bills per conversation directly. Chakra vars otherwise. The payload
    // contract is identical (Chakra's plugin API passes the Cloud API shape
    // through), so every downstream path — template retries, the 24h
    // window, the Brevo fallback, the error classification — is unchanged.
    const WA_CREDS = resolveWhatsAppProvider();
    if ("error" in WA_CREDS) {
      // Return error instead of throwing — throwing crashes the calling action
      // (e.g. createPortalInvite) even after the invite record is already created.
      return { success: false, simulated: true, errorClass: "not_configured", error: WA_CREDS.error };
    }
    const TOKEN = WA_CREDS.token;

    // Normalise phone to E.164 digits (no "+") for Meta's API.
    // Handles the shapes actually stored in the DB: "+234801...", "234801...",
    // "0801234..." (local NG), and "801234..." (local NG without leading 0).
    const normalised = normalisePhoneForMeta(args.to);
    if (!normalised) {
      return {
        success: false,
        simulated: false,
        errorClass: "invalid_phone",
        error: `Invalid WhatsApp recipient phone number: "${args.to}" — must be a valid phone in international format.`,
      };
    }


    // ── ROUND 54 (owner spec 2026-12-07, WhatsApp pipeline): the opt-out gate
    // + the 24h session window, resolved BEFORE any gateway call. A doomed
    // free-form send is never attempted — the skip is logged to Messages →
    // Sent and the Brevo email fallback carries the message instead.
    const waState: {
      contactEmail?: string | null;
      contactName?: string | null;
      userEmail?: string | null;
      lastInboundAtMs?: number | null;
      optedOut?: boolean;
    } | null = await ctx
      .runQuery(internal.whatsappOptIn.resolveWhatsAppWindowState, {
        phone: normalised,
        // The SENDER's firm enables the compound by_firm_contact seek on
        // the opt-out ledger (a contactKey-only seek on that index throws).
        firmId: args.firmId,
      })
      .catch(() => null);

    // The Brevo email fallback (ROUND 54): used when the WhatsApp send is
    // skipped or fails and the recipient's email is on record. NEVER used
    // for an opted-out recipient — a STOP is a STOP.
    const attemptBrevoFallback = async (): Promise<
      { sent: boolean; messageId?: string; reason?: string } | undefined
    > => {
      // EMAIL E2E TEST (owner spec 2026-12-08): the emailOverride arg
      // redirects the fallback to a test inbox (see the args comment above).
      const email = args.emailOverride?.trim() || waState?.contactEmail || waState?.userEmail || null;
      const nameHint = waState?.contactName || undefined;
      // OWNER-VISIBILITY CC (owner report 2026-12-08): every automated
      // fallback email also lands in the firm's owner/admin inbox — the
      // client record's email on file may be a placeholder nobody checks.
      const ccInfo = await ctx
        .runQuery(internal.communications.resolveAutomatedFallbackCc, { firmId: args.firmId })
        .catch(() => null);
      const ccEmail = ccInfo?.ccEmail && ccInfo.ccEmail !== email ? ccInfo.ccEmail : undefined;
      if (!email) {
        await ctx.runMutation(internal.communications.logWhatsAppSkip, {
          firmId: args.firmId,
          to: normalised,
          messagePreview: args.messageText,
          skipReason: "no_email_for_fallback",
        }).catch(() => undefined);
        return { sent: false, reason: "no_email_for_fallback" };
      }
      const subject = args.fallback?.messageType
        ? `PracticePro ${String(args.fallback.messageType).replace(/_/g, " ")}`
        : "PracticePro message";
      // 2026-12-13 (owner spec): the WhatsApp→email fallback wears the
      // branded automated shell (firm letterhead + automated notice +
      // unsubscribe footer via emailBranding) and, for resident/client
      // message types, a "Go to Portal" CTA deep-linked to the portal
      // login with the recipient's email prefilled — never the bare
      // unbranded <p> paragraphs it used to be, and never the marketing
      // landing page.
      const portalCta = portalCtaForMessageType(args.fallback?.messageType, email);
      const html = [
        `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px 20px;">`,
        ...(args.messageText || "").split(/\n+/).filter(Boolean).map((line) => `<p style="color:#1f2937;font-size:15px;line-height:1.7;margin:0 0 12px;">${line}</p>`),
        portalCta ? emailCtaButton(portalCta.url, portalCta.label) : "",
        `<div style="margin-top:24px;padding-top:12px;border-top:1px solid #e2e8f0;font-size:11px;line-height:1.7;color:#94a3b8;">`,
        `<div>This is an automated message sent via PracticePro. If it reached you in error, please disregard it.</div>`,
        `<div style="margin-top:4px;">Powered by <span style="font-weight:600;color:#64748b;">PracticePro Systems</span></div>`,
        `</div>`,
        `</div>`,
      ].join("") || "<p>(no message body)</p>";
      let sent = false;
      let messageId: string | undefined;
      let error: string | undefined;
      try {
        const res: any = await ctx.runAction(internal.communications.sendEmailCore, {
          to: email,
          toName: nameHint,
          subject,
          htmlContent: html,
          firmId: args.firmId,
          ...(ccEmail ? { cc: ccEmail } : {}),
        });
        sent = Boolean(res?.success);
        messageId = res?.messageId;
        error = res?.error;
      } catch (e: any) {
        error = e?.message || String(e);
      }
      await ctx.runMutation(internal.communications.logWhatsAppEmailFallback, {
        firmId: args.firmId,
        to: normalised,
        toEmail: email,
        messagePreview: args.messageText,
        sent,
        messageId,
        error,
        ...(ccEmail ? { ccEmail } : {}),
      }).catch(() => undefined);
      return sent ? { sent: true, messageId } : { sent: false, reason: error || "brevo_fallback_failed" };
    };

    // (a) OPT-OUT GATE: STOP/UNSUBSCRIBE on the number (the state machine in
    // convex/whatsappOptIn.ts) or the message_opt_outs ledger. No message is
    // sent and NO email fallback fires — the opt-out is respected.
    if (waState?.optedOut) {
      await ctx.runMutation(internal.communications.logWhatsAppSkip, {
        firmId: args.firmId,
        to: normalised,
        messagePreview: args.messageText,
        skipReason: "recipient_opted_out",
      }).catch(() => undefined);
      return {
        success: false,
        simulated: false,
        skipped: true,
        skipReason: "recipient_opted_out",
        errorClass: "recipient_opted_out",
        error: WHATSAPP_SKIP_TEXT.recipient_opted_out,
      } as any;
    }

    // Raw gateway send — one helper used by the first attempt AND every
    // retry (template/locale) so quota is charged once per logical message.
    // The URL is the resolved provider's /messages endpoint (Meta Graph or
    // Chakra's pass-through of the same).
    const url = whatsappMessagesUrl(WA_CREDS);
    const doSend = async (payload: any): Promise<{
      ok: boolean; httpStatus: number; data: any; raw: string;
      error?: string; errorClass?: string; messageId?: string;
    }> => {
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${TOKEN}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });
        // Parse defensively: the gateway sometimes returns non-JSON bodies
        // (HTML error pages, empty bodies on 502s). response.json() would THROW
        // on those and hide the HTTP status.
        const raw = await response.text();
        let data: any = null;
        try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
        if (!response.ok || !data) {
          const parsed = extractWaError(data);
          const errText = parsed ?? (raw && raw.length > 0 ? raw.slice(0, 300) : null);
          await logError(ctx, {
            scope: "messaging", name: `communications:whatsapp:${WA_CREDS.provider}ApiError`,
            error: new Error(`${whatsappProviderLabel(WA_CREDS)} API error (HTTP ${response.status})`),
            severity: "warning",
            context: { status: response.status, body: raw.slice(0, 500) },
          });
          // 402 is Chakra's billing gate (template sends disabled on the
          // current plan) — classify it so the admin UI can show the upgrade
          // banner and disabled send instead of a cryptic raw error. (Direct
          // Meta never returns 402 — the classification is simply inert there.)
          const errorClass = classifyWhatsAppError(errText, response.status);
          return {
            ok: false, httpStatus: response.status, data, raw,
            errorClass,
            error: explainWhatsAppError(errText, response.status) ??
              `${whatsappProviderLabel(WA_CREDS)} gateway error (HTTP ${response.status})${errText ? `: ${errText}` : " — empty response body"}`,
          };
        }
        // STRICT success verification: a 200 from the gateway is NOT proof of
        // delivery. Meta's contract returns messages[0].id for every accepted
        // send; anything else is a failure so logs never claim a phantom send.
        const messageId = data?.messages?.[0]?.id;
        if (!messageId) {
          const parsed = extractWaError(data);
          await logError(ctx, {
            scope: "messaging", name: "communications:whatsapp:noMessageId",
            error: new Error("Gateway 200 but no Meta message id — treating as failure"),
            severity: "warning",
            context: { body: raw.slice(0, 500) },
          });
          return {
            ok: false, httpStatus: response.status, data, raw,
            errorClass: classifyWhatsAppError(parsed, response.status),
            error: (parsed && explainWhatsAppError(parsed, response.status)) ||
              "WhatsApp gateway accepted the request but returned no message id — message NOT delivered.",
          };
        }
        return { ok: true, httpStatus: response.status, data, raw, messageId };
      } catch (error: any) {
        await logError(ctx, {
          scope: "messaging", name: "communications:whatsapp:sendFailed",
          error,
        });
        // httpStatus 0 = the fetch itself threw (network/DNS/timeout) —
        // classified as service_unavailable, never a silent "unknown".
        return { ok: false, httpStatus: 0, data: null, raw: "", errorClass: "service_unavailable", error: explainWhatsAppError(error?.message || String(error), 0) };
      }
    };

    // ── Gateway health tracking (402 billing gate) ──────────────────────
    // A plan-upgrade/payment failure marks the firm's WhatsApp as blocked
    // (banner + disabled send in the admin UI); a successful send clears
    // it. Best-effort: health tracking must never break a send.
    const recordHealth = async (result: { success: boolean; errorClass?: string; error?: string }) => {
      try {
        const blocked =
          !result.success &&
          (result.errorClass === "plan_upgrade_required" || result.errorClass === "payment_issue");
        await ctx.runMutation(internal.communications.recordWhatsAppGatewayHealth, {
          firmId: args.firmId,
          blocked,
          errorClass: blocked ? result.errorClass : undefined,
          reason: blocked ? (result.error ?? "") : undefined,
        });
      } catch (e: any) {
        await logError(ctx, {
          scope: "messaging", name: "communications:whatsapp:gatewayHealthWrite",
          error: e, severity: "warning", firmId: args.firmId,
        });
      }
    };

    const templatePayload = (name: string, language: string, vars?: string[]) => ({
      messaging_product: "whatsapp",
      to: normalised,
      type: "template",
      template: {
        name,
        language: { code: language },
        components: vars?.length
          ? [{
              type: "body",
              parameters: vars.map(v => ({ type: "text", text: v })),
            }]
          : [],
      },
    });

    // ── SEND PATH 1: template-first (explicit templateName) ──────────────
    if (args.templateName) {
      const langs = [args.templateLanguage || "en", "en", "en_US", "en_GB"]
        .filter((l, i, a) => a.indexOf(l) === i);
      // Locale retry: try the requested locale; on a name+locale lookup
      // miss, walk the chain (unless the caller disabled it).
      const tryLocales = args.retryTemplateLocales === false ? [langs[0]] : langs;
      let last: Awaited<ReturnType<typeof doSend>> | null = null;
      for (const locale of tryLocales) {
        const attempt = await doSend(templatePayload(
          args.templateName, locale, args.templateVars
        ));
        if (attempt.ok) {
          const out = { success: true, simulated: false, messageId: attempt.messageId, usedTemplate: true };
          await recordHealth(out);
          return out;
        }
        last = attempt;
        // Only a name+language lookup miss justifies another locale.
        if (!isTemplateNotFoundError(attempt.error)) break;
      }
      const out = { success: false, simulated: false, error: last?.error, errorClass: last?.errorClass };
      await recordHealth(out);
      return out;
    }

    // ── SEND PATH 2: free-form first, template fallback on window errors ─
    // Automated free-form sends carry the attribution suffix (2026-11-24):
    // "— Automated notice from <firm> via PracticePro (link)". Best-effort
    // firm-name lookup — a failed lookup still suffixes without the name.
    // The raw messageText stays untouched for the template retry below
    // (a template body is Meta-fixed and must never carry appended text).
    // ROUND 54 (WhatsApp pipeline): the 24h window is checked BEFORE the
    // free-form attempt — a recipient who hasn't replied within 24h can
    // never be free-form messaged, so the doomed gateway call is skipped
    // entirely, the skip is recorded in Messages → Sent, and the mapped
    // template (or the Brevo email fallback) carries the message.
    const windowOpen = isWithin24hWindow(waState?.lastInboundAtMs ?? null);
    const freeFormBlocked = !args.templateName && !windowOpen;
    const isAutomated = args.automated !== false;
    let freeFormBody = args.messageText;
    if (isAutomated) {
      let firmName: string | null = null;
      try {
        firmName = await ctx.runQuery(
          internal.communications.getFirmNameInternal,
          { firmId: args.firmId },
        );
      } catch (e: any) {
        await logError(ctx, {
          scope: "messaging", name: "communications:whatsapp:firmNameLookup",
          error: e, severity: "warning", firmId: args.firmId,
        });
      }
      freeFormBody = `${args.messageText}${buildAutomatedWhatsAppSuffix(firmName)}`;
    }
    // ROUND 54: the free-form attempt is SKIPPED when the 24h window is
    // closed — Meta would reject it with 131047 anyway, so the doomed gateway
    // call is never made. `free` becomes a synthetic window-class failure so
    // the template retry (and then the Brevo fallback) flow unchanged.
    const free = freeFormBlocked
      ? ({ ok: false, httpStatus: 0, data: null, raw: "", errorClass: "outside_24h_window", error: WHATSAPP_SKIP_TEXT.outside_24h_window } as Awaited<ReturnType<typeof doSend>>)
      : await doSend({
          messaging_product: "whatsapp",
          to: normalised,
          type: "text",
          text: { preview_url: false, body: freeFormBody },
        });
    if (free.ok) {
      const out = { success: true, simulated: false, messageId: free.messageId };
      await recordHealth(out);
      return out;
    }

    // Window-class failure (resident hasn't replied in 24h — or the ROUND 54
    // pre-check blocked the attempt) + a mapping for this message type →
    // retry with the firm's approved template. THIS is the branch that makes
    // automated reminders actually deliverable.
    if (args.fallback && (isWhatsAppWindowError(free.error) || free.errorClass === "outside_24h_window")) {
      const mapping = await resolveFirmTemplateMapping(ctx, args.firmId, args.fallback.messageType);
      if (mapping) {
        // ── 2026-11-24: BANK DETAILS CARRY THE FIRM'S OWN DEFAULT ACCOUNT.
        // When the mapped template's varOrder includes bank slots (inferred
        // from the template body's "Bank:/Account Name:/Account Number:"
        // labels) and the caller didn't supply them, resolve the firm's
        // default account (Settings → Financial Configuration; isDefault
        // first, then the first listed account). When the firm has NOT set
        // any account, buildTemplateVarsForOrder's honest "contact the
        // office" copy fills the slots — a fake number never goes out.
        const varData: any = args.fallback.templateVarsData ?? { messageText: args.messageText };
        const needsBank = (mapping.varOrder || []).some((f) =>
          f === "bankName" || f === "accountName" || f === "accountNumber");
        if (needsBank && !varData.bankName && !varData.accountNumber) {
          try {
            const bank = await ctx.runQuery(
              internal.whatsappTemplates.getFirmDefaultBankAccountInternal,
              { firmId: args.firmId },
            );
            if (bank) {
              varData.bankName = varData.bankName || bank.bankName;
              varData.accountName = varData.accountName || bank.accountName;
              varData.accountNumber = varData.accountNumber || bank.accountNumber;
            }
          } catch (e: any) {
            await logError(ctx, {
              scope: "messaging", name: "communications:whatsapp:bankLookup",
              error: e, severity: "warning", firmId: args.firmId,
            });
          }
        }
        const vars = buildTemplateVarsForOrder(mapping.varOrder, varData);
        const langs = [mapping.templateLanguage || "en", "en", "en_US", "en_GB"]
          .filter((l, i, a) => a.indexOf(l) === i);
        let last: Awaited<ReturnType<typeof doSend>> | null = null;
        for (const locale of langs) {
          const attempt = await doSend(templatePayload(
            mapping.templateName, locale, vars.length ? vars : undefined
          ));
          if (attempt.ok) {
            const out = { success: true, simulated: false, messageId: attempt.messageId, usedTemplate: true };
            await recordHealth(out);
            return out;
          }
          last = attempt;
          if (!isTemplateNotFoundError(attempt.error)) break;
        }
        // Template retry failed — report the template error (the more
        // actionable one) but keep the original window explanation.
        // ROUND 54 (WhatsApp pipeline): the Brevo email fallback carries
        // the message when the template path can't — logged in Messages →
        // Sent with the skip reason + the fallback channel.
        const fallbackEmail = await attemptBrevoFallback();
        const out = {
          success: false, simulated: false, usedTemplate: true,
          error: last?.error
            ? `${last.error} (free-form was rejected: ${free.error})`
            : free.error,
          errorClass: last?.errorClass ?? free.errorClass,
          skipped: freeFormBlocked,
          skipReason: freeFormBlocked ? "no_approved_template" : undefined,
          fallbackEmail,
        };
        await recordHealth(out);
        if (fallbackEmail?.sent) {
          await ctx.runMutation(internal.communications.logWhatsAppSkip, {
            firmId: args.firmId,
            to: normalised,
            messagePreview: args.messageText,
            skipReason: freeFormBlocked ? "no_approved_template" : "outside_24h_window",
            fallbackChannel: "email",
            fallbackSent: true,
          }).catch(() => undefined);
        }
        return out;
      }
    }

    // No mapped template (or no fallback requested) — the ROUND 54 email
    // fallback is the LAST resort: the WhatsApp skip/failure row + the
    // fallback's own email row land in Messages → Sent together.
    {
      const fallbackEmail = await attemptBrevoFallback();
      const skipReason = freeFormBlocked
        ? "outside_24h_window"
        : (free.errorClass ?? "send_failed");
      if (freeFormBlocked) {
        await ctx.runMutation(internal.communications.logWhatsAppSkip, {
          firmId: args.firmId,
          to: normalised,
          messagePreview: args.messageText,
          skipReason,
          fallbackChannel: fallbackEmail?.sent ? "email" : undefined,
          fallbackSent: fallbackEmail?.sent,
        }).catch(() => undefined);
      }
      const out = freeFormBlocked
        ? {
            success: false, simulated: false,
            error: WHATSAPP_SKIP_TEXT.outside_24h_window,
            errorClass: "outside_24h_window",
            skipped: true, skipReason,
            fallbackEmail,
          }
        : { success: false, simulated: false, error: free.error, errorClass: free.errorClass, fallbackEmail };
      await recordHealth(out);
      return out;
    }
  },
});

// ─── Template-fallback helpers (server twins of deliveryErrors.ts) ─────────

interface ServerFirmTemplateMapping {
  templateName: string;
  templateLanguage: string;
  varOrder?: string[];
}

/** Read the firm's mapping for a message type (actions read via runQuery). */
async function resolveFirmTemplateMapping(
  ctx: any,
  firmId: string,
  messageType: string
): Promise<ServerFirmTemplateMapping | null> {
  try {
    const doc = await ctx.runQuery(
      internal.whatsappTemplates.getFirmTemplateMappingInternal,
      { firmId, messageType }
    );
    if (!doc?.templateName) return null;
    return {
      templateName: String(doc.templateName),
      templateLanguage: String(doc.templateLanguage || "en"),
      varOrder: Array.isArray(doc.varOrder) ? doc.varOrder.map(String) : undefined,
    };
  } catch (e: any) {
    await logError(ctx, {
      scope: "messaging", name: "communications:whatsapp:mappingLookup",
      error: e, severity: "warning",
    });
    return null;
  }
}

/**
 * Build ordered template variable values from a varOrder + recipient data.
 * Mirrors buildVarsForOrder in src/utils/deliveryErrors.ts (the Convex
 * bundle can't import client modules — duplicated deliberately).
 *
 * 2026-11-24 payment slots: bank fields default to honest "contact the
 * office" copy when the firm has no default account — NEVER a fabricated
 * account number. paymentKind defaults to "payment" (reads correctly in
 * "your {{paymentKind}} of NGN …"), daysOverdue to "several".
 */
export function buildTemplateVarsForOrder(
  order: string[] | undefined | null,
  r: {
    tenantName?: string; amount?: number; totalPayable?: number;
    serviceCharge?: number; address?: string; firmName?: string;
    dueDate?: string; messageText?: string; matterTitle?: string;
    bankName?: string; accountName?: string; accountNumber?: string;
    paymentKind?: string; daysOverdue?: string;
    visitorName?: string; estateName?: string; tokenCode?: string;
    visitDate?: string; validUntil?: string;
  }
): string[] {
  const naira = (n?: number) => `₦${(n || 0).toLocaleString("en-NG")}`;
  if (!order || order.length === 0) {
    // Legacy default: [name, amount, address]
    return [
      r.tenantName || "Resident",
      (r.amount || 0).toLocaleString("en-NG"),
      r.address || "your unit",
    ];
  }
  return order.map((f) => {
    switch (f) {
      case "tenantName": return r.tenantName || "Resident";
      case "amount":
        // A service-charge alert carries its figure in serviceCharge (and
        // a receipt in totalPayable) — the "amount" slot must never
        // render 0 when one of those is present.
        if (r.amount != null) return r.amount.toLocaleString("en-NG");
        if (r.totalPayable != null) return r.totalPayable.toLocaleString("en-NG");
        if (r.serviceCharge != null) return r.serviceCharge.toLocaleString("en-NG");
        return "0";
      case "totalPayable": return r.totalPayable != null ? r.totalPayable.toLocaleString("en-NG") : naira(r.amount);
      case "serviceCharge": return (r.serviceCharge || 0).toLocaleString("en-NG");
      case "address": return r.address || "your unit";
      case "firmName": return r.firmName || "Management";
      case "dueDate": return r.dueDate || "the due date";
      case "messageText": return r.messageText || "";
      // ── ROUND 53: the matter title — vega_court_update's second slot
      // ("an update on your matter {{2}}").
      case "matterTitle": return r.matterTitle || "your matter";
      // ── payment slots (bank details = the firm's default account; the
      // "contact the office" copy is the unset-account fallback).
      case "bankName": return r.bankName || "Not yet set";
      case "accountName": return r.accountName || "Please contact the office";
      case "accountNumber": return r.accountNumber || "for transfer details";
      case "paymentKind": return r.paymentKind || "payment";
      case "daysOverdue": return r.daysOverdue || "several";
      // ── VMS visitor-pass fields (2026-11-24 gap set) — defaults read
      // naturally inside the template's labeled lines; a missing code is
      // stated honestly, never a fabricated one.
      case "visitorName": return r.visitorName || "Visitor";
      case "estateName": return r.estateName || "the estate";
      case "tokenCode": return r.tokenCode || "issued at the gate";
      case "visitDate": return r.visitDate || "the visit date";
      case "validUntil": return r.validUntil || "the end of the day";
      default: return String(f);
    }
  });
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Normalise a phone number to E.164 digits without "+" (Meta Cloud API form).
 * TASK 94 (2026-11-25): now delegates to the canonical Nigerian normaliser
 * in ./ngPhone (one rule set for the whole Sentry Pass / WhatsApp chain).
 * Handles every real-world shape: "+234801…", "234801…", "0801234…",
 * "801234…" (local NG), "0201234…" (02x local), AND the double-prefix
 * mistakes ("0234801…", "2340801…", "00234801…") which are repaired
 * rather than re-prefixed — "234" is never appended twice.
 * Returns null when the input can't be a valid phone number.
 */
export function normalisePhoneForMeta(raw: string): string | null {
  const e164 = normaliseNgPhone(raw);
  return e164 || null;
}

/**
 * Extract a human-readable error from a Chakra/Meta error body.
 *
 * SHAPES (learned the hard way — "Unknown WhatsApp gateway error" bug):
 * 1. Chakra wrapper: { _data, _meta, _errors: ["..."] }  ← THE one we missed
 * 2. Meta Graph:      { error: { message, type, code, error_data: { message } } }
 * 3. Meta Graph alt:  { error: "string" } or { message: "..." }
 * 4. Meta errors array: { errors: [{ message, code }] }
 * 5. Anything else:   null (caller falls back to HTTP status + raw body text)
 */
export function extractWaError(data: any): string | null {
  if (!data) return null;
  if (typeof data.error === "string") return data.error;
  if (data.error?.message) {
    const code = data.error?.code ? ` (code ${data.error.code})` : "";
    const detail = data.error?.error_data?.details || data.error?.error_data?.message;
    const sub = detail ? ` — ${detail}` : "";
    return `${data.error.message}${code}${sub}`;
  }
  // Chakra's documented envelope: errors ride in _errors (array of strings)
  if (Array.isArray(data._errors) && data._errors.length > 0) {
    return data._errors.map((e: any) => (typeof e === "string" ? e : e?.message || JSON.stringify(e))).join("; ");
  }
  if (Array.isArray(data.errors) && data.errors.length > 0) {
    return data.errors.map((e: any) => {
      const code = e?.code ? ` (code ${e.code})` : "";
      return `${e?.message || JSON.stringify(e)}${code}`;
    }).join("; ");
  }
  if (data.message) return String(data.message);
  if (typeof data._data === "string" && data._data) return data._data;
  return null;
}

/**
 * Detect the WhatsApp 24-hour customer-service-window error class — the
 * #1 reason business-initiated free-form sends fail (Meta error 131047
 * "Re-engagement message" / "more than 24 hours have passed"). When the
 * resident hasn't replied within 24h, Meta only accepts messages sent via
 * an APPROVED TEMPLATE. Surfacing this distinction turns a cryptic
 * provider error into an actionable instruction.
 */
export function isWhatsAppWindowError(error: string | null | undefined): boolean {
  if (!error) return false;
  const e = error.toLowerCase();
  return (
    e.includes("131047") ||
    e.includes("re-engagement") ||
    e.includes("reengagement") ||
    e.includes("more than 24 hours") ||
    e.includes("24 hours have passed") ||
    e.includes("outside the 24") ||
    e.includes("support window") ||
    e.includes("customer service window") ||
    (e.includes("template") && (e.includes("required") || e.includes("only allowed")))
  );
}

/**
 * Does this provider error mean "the name+language template pair wasn't
 * found on the WhatsApp Business account"? Meta looks up templates by
 * NAME + LOCALE — a template registered under "en_US" (or "en_GB") is
 * invisible to a send that requests "en". Server-side twin of
 * deliveryErrors.ts isTemplateNotFoundError (kept in sync deliberately:
 * the Convex bundle can't import client modules).
 */
export function isTemplateNotFoundError(error: string | null | undefined): boolean {
  if (!error) return false;
  const e = error.toLowerCase();
  return (
    e.includes("132000") ||
    e.includes("132001") ||
    e.includes("132002") ||
    (/template/.test(e) && /does not exist|not found|not exist|unavailable|no template/.test(e)) ||
    (/language/.test(e) && /does not match|not match|mismatch/.test(e))
  );
}

// ─── Error classes: the machine-readable reason for every failed send ───────
//
// 2026-09-12 (Task 37 live test): the WhatsApp Live Test workflow proved the
// definitive root cause of every failed template send — Chakra returns HTTP
// 402 with "Template Message sending is disabled. You need to upgrade to a
// paid plan." A billing gate, not a code bug. These classes make that (and
// every other failure family) a first-class value stored on each failed
// message record, so the UI can show a mapped reason, a persistent admin
// banner with the Chakra billing link, and a disabled send button — instead
// of a raw provider string the user can't act on.

export type WhatsAppErrorClass =
  | "plan_upgrade_required" // 402 + "Template Message sending is disabled"
  | "payment_issue"         // 402 (other billing failures)
  | "auth_failed"           // 401/403 / code 190 / token problems
  | "rate_limited"          // 429
  | "service_unavailable"   // 5xx / network-level failures
  | "window"                // 24h customer-service window (131047)
  | "template_not_found"    // name+language lookup miss (132000-class)
  | "param_mismatch"        // template variable count/order mismatch
  | "recipient_invalid"     // Meta rejected the recipient's number (1310xx)
  | "quota_exceeded"        // app-side monthly send quota
  | "not_configured"        // missing CHAKRA_* environment variables
  | "invalid_phone"         // app-side phone normalisation failed
  | "unknown";

/**
 * The short, user-facing mapped reason for each error class. The message log
 * shows THIS by default; the raw provider string stays on the record behind
 * an admin-only "Details" toggle. Client twin (same keys) lives in
 * src/utils/deliveryErrors.ts.
 */
export const WHATSAPP_ERROR_CLASS_MESSAGES: Record<WhatsAppErrorClass, string> = {
  plan_upgrade_required: "WhatsApp plan upgrade required — Chakra billing. Template messages blocked.",
  payment_issue: "WhatsApp payment issue. Check Chakra + Meta Business billing.",
  auth_failed: "WhatsApp authentication failed. Check Chakra token.",
  rate_limited: "Rate limited. Retry in a few minutes.",
  service_unavailable: "WhatsApp service temporarily unavailable. Retrying…",
  window: "Outside the 24-hour WhatsApp window — an approved template is required for business-initiated messages.",
  template_not_found: "Template not found — the name or language doesn't match what's registered. Sync from Meta in Settings.",
  param_mismatch: "Template variables don't match what was sent (count/order). Check the variable order in Settings.",
  recipient_invalid: "WhatsApp rejected the recipient's number. Check the resident's phone in their record.",
  quota_exceeded: "Monthly WhatsApp limit reached. Upgrade your plan to continue sending automated messages.",
  not_configured: "WhatsApp is not configured on this deployment — CHAKRA_* environment variables are missing.",
  invalid_phone: "The recipient's phone number isn't a valid WhatsApp number.",
  unknown: "Unknown WhatsApp gateway error.",
};

/**
 * Map a provider error (text + optional HTTP status) to ONE error class.
 *
 * Status-based classes are checked FIRST — the 402 billing gate, auth,
 * rate-limit and 5xx verdicts come from the gateway's HTTP status line and
 * are more specific than any text matching. Text-only calls (no status)
 * fall through to the original text classes, so pre-existing callers and
 * stored error strings keep classifying correctly.
 */
export function classifyWhatsAppError(
  error: string | null | undefined,
  httpStatus?: number
): WhatsAppErrorClass {
  const e = (error || "").toLowerCase();
  // The billing gate is identifiable by text alone (Chakra's message is
  // unambiguous) so legacy records without a stored status classify too.
  const isPlanDisabledText =
    e.includes("template message sending is disabled") ||
    e.includes("upgrade to a paid plan");
  if (httpStatus === 402 || isPlanDisabledText) {
    return isPlanDisabledText ? "plan_upgrade_required" : "payment_issue";
  }
  if (httpStatus === 401 || httpStatus === 403) return "auth_failed";
  if (httpStatus === 429 || e.includes("rate limit")) return "rate_limited";
  // httpStatus 0 = the fetch itself threw (network/DNS/timeout).
  if (httpStatus === 0 || (httpStatus != null && httpStatus >= 500)) {
    return "service_unavailable";
  }
  if (/network|econnreset|etimedout|socket hang up|fetch failed|service unavailable/i.test(e)) {
    return "service_unavailable";
  }
  if (isWhatsAppWindowError(error)) return "window";
  if (isTemplateNotFoundError(error)) return "template_not_found";
  if (/param.*mismatch|incorrect.*param|number of parameters|placeholders|1320[0-9][0-9]/i.test(e)) {
    return "param_mismatch";
  }
  if (/\(code 190\)|access token|unauthorized|invalid.*token/i.test(e)) return "auth_failed";
  if (/\(code 1310(4[0-9]|5[0-9])\)|recipient|phone number.*not.*valid/i.test(e)) {
    return "recipient_invalid";
  }
  return "unknown";
}

/**
 * Append an actionable hint to WhatsApp send errors so users see WHY the
 * send failed and what to do, not just the provider's raw text.
 *
 * 2026-09-12: extended with the status-based classes (402 billing gate /
 * 401 / 403 / 429 / 5xx / network). The original five text classes keep
 * their exact messages — existing callers and tests are unchanged.
 */
export function explainWhatsAppError(
  error: string | null | undefined,
  httpStatus?: number
): string {
  if (!error) return "Unknown WhatsApp gateway error.";
  switch (classifyWhatsAppError(error, httpStatus)) {
    case "plan_upgrade_required":
      return `${error} — WhatsApp plan upgrade required: Chakra billing blocks template messages on the current plan. Upgrade at ${CHAKRA_WHATSAPP_BILLING_URL}`;
    case "payment_issue":
      return `${error} — WhatsApp payment issue. Check Chakra + Meta Business billing.`;
    case "auth_failed":
      return `${error} — WhatsApp authentication failed. Check the Chakra token: re-issue it in Chakra Chat (WhatsApp setup) and update CHAKRA_ACCESS_TOKEN in the Convex dashboard.`;
    case "rate_limited":
      return `${error} — Rate limited. Retry in a few minutes.`;
    case "service_unavailable":
      return `${error} — WhatsApp service temporarily unavailable. Retrying… If it persists, check the Chakra/Meta status.`;
    case "window":
      return `${error} — WhatsApp only delivers free-form messages within 24 hours of the resident's last reply. Business-initiated messages need an approved template (Settings → WhatsApp Templates). The resident can also message you first to open the 24-hour window.`;
    case "template_not_found":
      return `${error} — the template name or language doesn't match what's registered on this WhatsApp account. Open Settings → WhatsApp Templates and press "Sync from Meta" to see your exact approved template names, languages and variable counts, then map them to your message types.`;
    case "param_mismatch":
      return `${error} — the template's variables don't match what was sent (count/order). Check the variable order in Settings → WhatsApp Templates.`;
    case "recipient_invalid":
      return `${error} — WhatsApp rejected the recipient's number (not a WhatsApp user, or invalid format). Check the resident's phone in their record.`;
    default:
      return error;
  }
}

// ─── Gateway health: persistent 402-blocked state per firm ──────────────────
//
// Written by sendWhatsApp after every send: a plan-upgrade/payment failure
// marks the firm's WhatsApp BLOCKED (admin banner + disabled send in the
// UI); any successful send clears it. Lives on whatsapp_settings so the UI
// reads one row instead of scanning logs.

export const recordWhatsAppGatewayHealth = internalMutation({
  args: {
    firmId: v.string(),
    blocked: v.boolean(),
    errorClass: v.optional(v.string()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("whatsapp_settings")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .first();
    if (args.blocked) {
      const patch = {
        gatewayBlockedClass: args.errorClass ?? "unknown",
        gatewayBlockedReason: (args.reason ?? "").slice(0, 300),
        gatewayBlockedAt: Date.now(),
      };
      if (existing) await ctx.db.patch(existing._id, patch);
      else await ctx.db.insert("whatsapp_settings", { firmId: args.firmId, ...patch });
    } else if (existing?.gatewayBlockedClass) {
      // Clear (Convex patch can't write undefined — "" is the clear value).
      await ctx.db.patch(existing._id, {
        gatewayBlockedClass: "",
        gatewayBlockedReason: "",
        gatewayBlockedAt: 0,
      });
    }
    return { success: true };
  },
});

// ─── Retry all failed (last 24h) ────────────────────────────────────────────

/**
 * Failed WhatsApp automation_logs from the last 24h for a firm (bounded).
 * Internal query — read by the retryFailedWhatsApp action.
 */
export const listFailedWhatsAppLogs = internalQuery({
  args: { firmId: v.string(), since: v.number() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("automation_logs")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .filter((q) =>
        q.and(
          q.eq(q.field("channel"), "whatsapp"),
          q.eq(q.field("status"), "failed"),
          q.gte(q.field("sentAt"), args.since)
        )
      )
      .take(50);
  },
});

/**
 * Best-effort recipient context for a retry: the unit/property record the
 * log points at (tenant name, rent, service charge, address) so the firm's
 * template variables fill with REAL values instead of placeholders.
 */
export const getLogRecipientContext = internalQuery({
  args: { propertyId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!args.propertyId) return null;
    try {
      const p: any = await ctx.db.get(args.propertyId as any);
      if (!p) return null;
      const rd = p.rentalDetails || {};
      // Item 2 (0-valid resolution): `|| undefined` used to swallow a REAL 0
      // (exempt unit) into a dropped template variable, which shifts param
      // counts and fails approved-template sends. 0 stays 0; only junk (NaN)
      // falls back to undefined.
      const scRaw = Number(rd.serviceChargeAmount ?? rd.serviceCharge ?? 0);
      return {
        tenantName: p.tenantName || undefined,
        rentAmount: Number(rd.rentAmount ?? p.rentAmount ?? 0) || undefined,
        serviceCharge: Number.isFinite(scRaw) ? scRaw : undefined,
        propertyAddress: p.propertyAddress || p.address || undefined,
      };
    } catch {
      return null;
    }
  },
});

/**
 * "Retry all failed (last 24h)" — re-routes every failed WhatsApp send from
 * the last 24 hours through the SAME sendWhatsApp helper (free-form first,
 * automatic approved-template fallback when Meta rejects with the 24h window
 * error — which IS "respecting the 24-hour window"). Each log row is updated
 * to the real outcome; a successful retry clears the stored failure reason.
 * Capped at 50 per invocation so a runaway loop can't flood the gateway.
 */
export const retryFailedWhatsApp = action({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ attempted: number; succeeded: number; stillFailed: number; errors: string[] }> => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const since = Date.now() - 24 * 60 * 60 * 1000;
    const logs: any[] = await ctx.runQuery(internal.communications.listFailedWhatsAppLogs, {
      firmId: auth.firmId,
      since,
    });
    let attempted = 0;
    let succeeded = 0;
    let stillFailed = 0;
    const errors: string[] = [];
    for (const log of logs.slice(0, 50)) {
      attempted++;
      try {
        const context = log.unitId
          ? await ctx.runQuery(internal.communications.getLogRecipientContext, { propertyId: log.unitId })
          : null;
        const res: any = await ctx.runAction(internal.communications.sendWhatsAppCore, {
          firmId: auth.firmId,
          to: log.recipient,
          messageText: log.messageContent || log.messagePreview || "",
          fallback: {
            messageType: log.messageType || "custom",
            templateVarsData: {
              tenantName: context?.tenantName || undefined,
              amount: context?.rentAmount,
              serviceCharge: context?.serviceCharge,
              address: context?.propertyAddress,
              messageText: log.messageContent || log.messagePreview || "",
            },
          },
        });
        if (res?.success) {
          succeeded++;
        } else {
          stillFailed++;
          if (res?.error) errors.push(String(res.error).slice(0, 200));
        }
        // Correct the log row to the REAL outcome (same mutation the
        // scheduled-message dispatcher uses).
        await ctx.runMutation(internal.sentry.updateAutomationLogStatus, {
          logId: log._id,
          status: res?.success ? "sent" : "failed",
          errorMessage: res?.success ? undefined : res?.error,
          errorClass: res?.success ? undefined : res?.errorClass,
          messageId: res?.messageId,
        });
      } catch (e: any) {
        stillFailed++;
        const msg = e?.message || "Retry failed";
        errors.push(msg.slice(0, 200));
        try {
          await ctx.runMutation(internal.sentry.updateAutomationLogStatus, {
            logId: log._id,
            status: "failed",
            errorMessage: msg,
            errorClass: "unknown",
          });
        } catch { /* best-effort log correction */ }
      }
    }
    return { attempted, succeeded, stillFailed, errors: errors.slice(0, 5) };
  },
});

/**
 * internalMutation: purgeOldEmailDeliveries — retention for the delivery
 * audit trail (intelligence round, 2026-12-23).
 *
 * The audit found email_deliveries growing UNBOUNDED (one row per
 * sendEmailCore attempt, forever). One year of delivery records is ample
 * for provider troubleshooting, delivery audits and the founder
 * Environment panel; NDPA storage limitation says older rows should not
 * sit in the database indefinitely. Telescoping capped delete (20 batches
 * × 300 rows per daily run) — the purge itself can never become a load
 * event. Rows carry recipient address + status only (never message
 * bodies), so the deletion is a retention operation, not a content loss.
 */
export const EMAIL_DELIVERY_RETENTION_DAYS = 365;

export const purgeOldEmailDeliveries = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - EMAIL_DELIVERY_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    let deleted = 0;
    for (let i = 0; i < 20; i++) {
      const stale = await ctx.db
        .query("email_deliveries")
        .withIndex("by_created", (q: any) => q.lt("createdAt", cutoff))
        .order("asc")
        .take(300);
      if (stale.length === 0) break;
      for (const row of stale) {
        await ctx.db.delete(row._id);
        deleted++;
      }
    }
    return { deleted, cutoff };
  },
});



import { query } from "./_generated/server";
import { v } from "convex/values";
import { requireFounderCaller } from "./callerAuth";
// CENTRAL EMAIL REGISTRY (2026-12-22): the founder diagnostics panel reads
// the email identity registry snapshot + recent delivery failures from here
// (founder-only, derived from a verified session — no secrets, ever).
import { resolveEmailRegistry } from "./emailRegistry";

/**
 * V1-B (SEC-16): the old PUBLIC `debug_env:checkEnv` query — which reported
 * which secrets are configured on the production deployment (mailer keys,
 * Brevo, Chakra, FCM service-account shape) to ANY anonymous internet
 * caller, and which the production-deploy workflow even probed as its
 * liveness check — is REMOVED. Its diagnostics now live inside
 * `getEnvStatus`, a founder-only query derived from a verified session
 * (the Founder App's Settings → Environment panel). The workflow probe now
 * uses the public `myFunctions:ping` liveness query.
 *
 * (An internal-twin + ctx.runQuery wrapper was tried first: a public
 * function referencing a same-module internal function through the
 * generated api types creates a type circularity — TS7022 — that leaked
 * `any`/`{}` inference into unrelated modules. Inlined here instead.)
 */
export const getEnvStatus = query({
  args: { sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounderCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });

    const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    let fcmProjectId: string | null = null;
    let fcmValidShape = false;
    if (serviceAccount) {
      try {
        const parsed = JSON.parse(serviceAccount);
        fcmProjectId = parsed.project_id || null;
        fcmValidShape = !!(parsed.project_id && parsed.client_email && parsed.private_key);
      } catch {
        fcmValidShape = false;
      }
    }
    return {
      hasPracticeProMailer: !!process.env.PracticePro_Vega_Mailer,
      mailerPrefix: process.env.PracticePro_Vega_Mailer ? process.env.PracticePro_Vega_Mailer.substring(0, 5) : null,
      hasBrevoApiKey: !!process.env.BREVO_API_KEY,
      hasBrevoSenderEmail: !!process.env.BREVO_SENDER_EMAIL,
      hasChakraToken: !!process.env.CHAKRA_ACCESS_TOKEN,
      hasChakraPluginId: !!process.env.CHAKRA_PLUGIN_ID,
      hasChakraPhoneId: !!process.env.CHAKRA_PHONE_NUMBER_ID,
      // ─── Push notifications (Sept 2026 fix) ────────────────────────────
      // FCM_SERVER_KEY is intentionally NOT reported as usable: Google shut
      // down the legacy FCM API in June 2024 — only the service account works.
      hasFcmServiceAccount: fcmValidShape,
      fcmProjectId,
      hasLegacyFcmServerKey: !!process.env.FCM_SERVER_KEY,
      // ─── Central email registry snapshot (2026-12-22) ──────────────────
      // Per-identity configured flags + configuration warnings + the Woosh
      // receive-only key state. Addresses are public by nature; no secrets.
      emailRegistry: resolveEmailRegistry(process.env),
      hasWooshApiKey: !!process.env.WOOSH_API_KEY,
    };
  },
});

/**
 * CENTRAL EMAIL DELIVERIES (2026-12-22): recent failed sends from
 * email_deliveries (convex/communications.ts records every attempt). The
 * founder panel shows these so a provider outage or misconfiguration is
 * VISIBLE instead of silently eating account/billing/legal notifications.
 * Bounded to the newest 20 failures; rows carry recipient/subject/error
 * metadata only — never message bodies.
 */
export const recentEmailDeliveryFailures = query({
  args: { sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounderCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const rows = await ctx.db
      .query("email_deliveries")
      .withIndex("by_created", (q) => q.gte("createdAt", 0))
      .order("desc")
      .take(60);
    return rows
      .filter((r: any) => r.status !== "sent")
      .slice(0, 20)
      .map((r: any) => ({
        _id: String(r._id),
        provider: r.provider,
        to: r.to,
        subject: r.subject ?? null,
        status: r.status,
        error: r.error ?? null,
        attempts: r.attempts ?? null,
        createdAt: r.createdAt,
      }));
  },
});

/**
 * LAST OUTBOUND OUTCOME (2026-12-23): the newest SENT and newest FAILED
 * rows from email_deliveries, for the founder panel's "last successful
 * outbound / last failure" state. Provider acceptance (status "sent") is
 * reported as such — it is NOT claimed as final inbox delivery; the live
 * E2E rig (internal.emailE2ETest via the email-e2e-test workflow) is the
 * delivery-confirmation instrument.
 */
export const lastEmailDeliveryOutcome = query({
  args: { sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounderCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const rows = await ctx.db
      .query("email_deliveries")
      .withIndex("by_created", (q) => q.gte("createdAt", 0))
      .order("desc")
      .take(60);
    const shape = (r: any) =>
      r
        ? {
            provider: r.provider ?? null,
            to: r.to ?? null,
            subject: r.subject ?? null,
            status: r.status ?? null,
            error: r.error ?? null,
            messageId: r.messageId ?? null,
            createdAt: r.createdAt ?? null,
          }
        : null;
    const lastSent = rows.find((r: any) => r.status === "sent") ?? null;
    const lastFailure = rows.find((r: any) => r.status !== "sent") ?? null;
    return {
      lastSent: shape(lastSent),
      lastFailure: shape(lastFailure),
      // Honest annotation: "sent" = the provider accepted the message. It is
      // not proof of final inbox delivery.
      sentMeansProviderAccepted: true,
    };
  },
});

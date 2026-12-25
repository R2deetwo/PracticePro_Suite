/**
 * convex/whatsappProvider.ts — the ONE place the WhatsApp gateway is chosen.
 *
 * OWNER REQUEST (2026-12-13): "can i do it without chakra and just log in to
 * my meta?" — YES. Two interchangeable gateways, selected purely by the
 * Convex environment (no code change, no deploy shape change):
 *
 *   1. DIRECT META — WhatsApp Cloud API. Set in the Convex dashboard:
 *        META_WA_ACCESS_TOKEN   — a PERMANENT access token minted in Meta
 *                                 Business Manager (Business settings →
 *                                 System users → Add app → permissions
 *                                 whatsapp_business_messaging) — this is the
 *                                 "log in to my Meta" part.
 *        META_WA_PHONE_NUMBER_ID — the phone-number id of the WhatsApp
 *                                 Business number (Business settings →
 *                                 WhatsApp Manager → phone-number details).
 *        META_WA_API_VERSION (optional, default v21.0)
 *      Sends go straight to https://graph.facebook.com/<ver>/<phoneId>/messages.
 *      NO Chakra account, NO Chakra subscription, NO Chakra 402
 *      "Template Message sending is disabled — upgrade to a paid plan" gate.
 *      Meta bills per conversation directly (user-initiated service
 *      conversations have a free monthly allotment — the "free messages"
 *      tier). Templates are created/approved in Meta Business Manager (or
 *      keep the Chakra vars alive just for the template-sync tooling).
 *
 *   2. CHAKRA (chakrahq.com) — the legacy plugin gateway:
 *        CHAKRA_ACCESS_TOKEN + CHAKRA_PLUGIN_ID + CHAKRA_PHONE_NUMBER_ID
 *        (+ CHAKRA_WA_API_VERSION, default v19.0).
 *
 * The message payload contract is IDENTICAL for both — Chakra's plugin API
 * is a pass-through of the WhatsApp Cloud API message shape — so the send
 * core, template retries and error-envelope parsing work unchanged either
 * way. Direct Meta takes precedence the moment BOTH of its vars are present.
 */

export interface WhatsAppProviderCreds {
  provider: "meta" | "chakra";
  token: string;
  phoneId: string;
  apiVersion: string;
  pluginId?: string;
}

export type WhatsAppProvider =
  | WhatsAppProviderCreds
  | { error: string };

/** Resolve the active gateway from the environment. Pure — no ctx, no IO. */
export function resolveWhatsAppProvider(): WhatsAppProvider {
  const metaToken = process.env.META_WA_ACCESS_TOKEN || null;
  const metaPhone = process.env.META_WA_PHONE_NUMBER_ID || null;

  // Direct Meta wins when BOTH vars are present — that is the explicit
  // "cut out Chakra" configuration.
  if (metaToken && metaPhone) {
    return {
      provider: "meta",
      token: metaToken,
      phoneId: metaPhone,
      apiVersion: process.env.META_WA_API_VERSION || "v21.0",
    };
  }

  const chakraToken = process.env.CHAKRA_ACCESS_TOKEN;
  const chakraPlugin = process.env.CHAKRA_PLUGIN_ID;
  const chakraPhone = process.env.CHAKRA_PHONE_NUMBER_ID;
  if (chakraToken && chakraPlugin && chakraPhone) {
    return {
      provider: "chakra",
      token: chakraToken,
      phoneId: chakraPhone,
      apiVersion: process.env.CHAKRA_WA_API_VERSION || "v19.0",
      pluginId: chakraPlugin,
    };
  }

  // Neither is usable — build the exact reason so the admin UI can tell the
  // operator precisely which var to add (and which provider it selects).
  const parts: string[] = [];
  if (metaToken && !metaPhone) {
    parts.push(
      "META_WA_PHONE_NUMBER_ID (META_WA_ACCESS_TOKEN is set, so the direct-Meta provider is selected — add the phone-number id to complete it)"
    );
  }
  if (!metaToken && !chakraToken) {
    parts.push("META_WA_ACCESS_TOKEN (direct Meta) or CHAKRA_ACCESS_TOKEN (Chakra)");
  }
  if (!metaPhone && !chakraPhone) {
    parts.push("META_WA_PHONE_NUMBER_ID (direct Meta) or CHAKRA_PHONE_NUMBER_ID (Chakra)");
  }
  if (!metaToken && !chakraToken && !chakraPlugin) {
    parts.push("CHAKRA_PLUGIN_ID (when using Chakra)");
  }
  return {
    error:
      `WhatsApp gateway not configured. ${parts.join("; ")}. ` +
      "Direct Meta (no Chakra account, no Chakra billing): META_WA_ACCESS_TOKEN + META_WA_PHONE_NUMBER_ID " +
      "(+ optional META_WA_API_VERSION). Chakra: CHAKRA_ACCESS_TOKEN + CHAKRA_PLUGIN_ID + CHAKRA_PHONE_NUMBER_ID.",
  };
}

/** The /messages endpoint for the resolved gateway. */
export function whatsappMessagesUrl(creds: WhatsAppProviderCreds): string {
  if (creds.provider === "meta") {
    return `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneId}/messages`;
  }
  return `https://api.chakrahq.com/v1/ext/plugin/whatsapp/${creds.pluginId}/api/${creds.apiVersion}/${creds.phoneId}/messages`;
}

/** Human label for logs and operator-facing errors. */
export function whatsappProviderLabel(creds: WhatsAppProviderCreds): string {
  return creds.provider === "meta" ? "Meta Cloud API" : "Chakra";
}

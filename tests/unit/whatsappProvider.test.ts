/**
 * WhatsApp gateway selection — the "cut out Chakra" contract (2026-12-13).
 *
 * OWNER REQUEST: "why do i now have to have a chakra subscription? … can i
 * do it without chakra and just log in to my meta?" — YES: setting
 * META_WA_ACCESS_TOKEN + META_WA_PHONE_NUMBER_ID in the Convex environment
 * switches every production send to Meta's WhatsApp Cloud API directly
 * (graph.facebook.com) — no Chakra account, no Chakra billing, no Chakra
 * 402 "Template Message sending is disabled. You need to upgrade to a paid
 * plan" gate. The CHAKRA_* vars keep the legacy gateway. This suite locks:
 *
 *   1. Direct Meta wins the moment BOTH of its vars are present.
 *   2. Chakra remains the default when only its vars are set (no forced
 *      migration, no deploy-shape change).
 *   3. A HALF-configured provider never silently mixes credentials from
 *      both gateways — the exact missing variable is named instead.
 *   4. Nothing set → a not-configured error naming BOTH provider paths.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  resolveWhatsAppProvider,
  whatsappMessagesUrl,
  whatsappProviderLabel,
} from "../../convex/whatsappProvider";

const ENV_KEYS = [
  "META_WA_ACCESS_TOKEN",
  "META_WA_PHONE_NUMBER_ID",
  "META_WA_API_VERSION",
  "CHAKRA_ACCESS_TOKEN",
  "CHAKRA_PLUGIN_ID",
  "CHAKRA_PHONE_NUMBER_ID",
  "CHAKRA_WA_API_VERSION",
];

describe("resolveWhatsAppProvider — gateway selection (cut out Chakra)", () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete (process.env as any)[k];
    }
  });
  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete (process.env as any)[k];
      else (process.env as any)[k] = saved[k];
    }
  });

  it("direct Meta (Cloud API) wins when BOTH META_WA_* vars are set — the cut-out-Chakra configuration", () => {
    process.env.META_WA_ACCESS_TOKEN = "EAAx-meta-system-user-token";
    process.env.META_WA_PHONE_NUMBER_ID = "123456789012345";
    const creds = resolveWhatsAppProvider() as any;
    expect(creds.provider).toBe("meta");
    expect(creds.token).toBe("EAAx-meta-system-user-token");
    expect(creds.phoneId).toBe("123456789012345");
    expect(creds.apiVersion).toBe("v21.0");
    expect(whatsappMessagesUrl(creds)).toBe(
      "https://graph.facebook.com/v21.0/123456789012345/messages"
    );
    expect(whatsappProviderLabel(creds)).toBe("Meta Cloud API");
    // Chakra env vars may coexist (template tooling) but must NOT be chosen.
    process.env.CHAKRA_ACCESS_TOKEN = "chakra-tok";
    process.env.CHAKRA_PLUGIN_ID = "plug-1";
    process.env.CHAKRA_PHONE_NUMBER_ID = "987";
    const again = resolveWhatsAppProvider() as any;
    expect(again.provider).toBe("meta");
  });

  it("Chakra stays the gateway when only its vars are set (legacy default)", () => {
    process.env.CHAKRA_ACCESS_TOKEN = "chakra-tok";
    process.env.CHAKRA_PLUGIN_ID = "plug-1";
    process.env.CHAKRA_PHONE_NUMBER_ID = "987";
    const creds = resolveWhatsAppProvider() as any;
    expect(creds.provider).toBe("chakra");
    expect(whatsappMessagesUrl(creds)).toBe(
      "https://api.chakrahq.com/v1/ext/plugin/whatsapp/plug-1/api/v19.0/987/messages"
    );
    expect(whatsappProviderLabel(creds)).toBe("Chakra");
  });

  it("half-configured Meta (token but no phone id) names the exact missing var — never a mixed provider", () => {
    process.env.META_WA_ACCESS_TOKEN = "EAAx-meta-token";
    const result = resolveWhatsAppProvider() as any;
    expect(result.error).toBeTruthy();
    expect(result.error).toContain("META_WA_PHONE_NUMBER_ID");
    // A Chakra phone id present does NOT rescue a half-Meta config either —
    // mixing a Meta token with a Chakra phone id would be a broken send.
    process.env.CHAKRA_PHONE_NUMBER_ID = "987";
    const still = resolveWhatsAppProvider() as any;
    expect(still.error).toBeTruthy();
    expect(still.error).toContain("META_WA_PHONE_NUMBER_ID");
  });

  it("nothing set → a not-configured error naming BOTH provider paths", () => {
    const result = resolveWhatsAppProvider() as any;
    expect(result.error).toBeTruthy();
    expect(result.error).toContain("META_WA_ACCESS_TOKEN");
    expect(result.error).toContain("CHAKRA_PLUGIN_ID");
    expect(result.error).toContain("META_WA_PHONE_NUMBER_ID");
  });

  it("custom Meta API version is honoured", () => {
    process.env.META_WA_ACCESS_TOKEN = "t";
    process.env.META_WA_PHONE_NUMBER_ID = "42";
    process.env.META_WA_API_VERSION = "v22.0";
    const creds = resolveWhatsAppProvider() as any;
    expect(whatsappMessagesUrl(creds)).toBe(
      "https://graph.facebook.com/v22.0/42/messages"
    );
  });

  it("custom Chakra API version keeps its default (v19.0) untouched", () => {
    process.env.CHAKRA_ACCESS_TOKEN = "t";
    process.env.CHAKRA_PLUGIN_ID = "p";
    process.env.CHAKRA_PHONE_NUMBER_ID = "42";
    const creds = resolveWhatsAppProvider() as any;
    expect(creds.apiVersion).toBe("v19.0");
    process.env.CHAKRA_WA_API_VERSION = "v20.0";
    const bumped = resolveWhatsAppProvider() as any;
    expect(bumped.apiVersion).toBe("v20.0");
  });
});

describe("SOURCE CONTRACT — the send cores route through the shared resolver", () => {
  const comms = read("convex/communications.ts");
  const templates = read("convex/whatsappTemplates.ts");

  function read(p: string) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require("node:fs").readFileSync(
      require("node:path").join(__dirname, "..", "..", p),
      "utf-8"
    );
  }

  it("communications.sendWhatsAppCore resolves the provider + builds the URL through the module", () => {
    expect(comms).toContain("resolveWhatsAppProvider()");
    expect(comms).toContain("whatsappMessagesUrl(WA_CREDS)");
    // No raw Chakra URL construction survives in the send core.
    expect(comms).not.toContain(
      "const url = `https://api.chakrahq.com/v1/ext/plugin/whatsapp/"
    );
  });

  it("whatsappTemplates.testWhatsAppTemplate resolves the same provider (test sends follow production)", () => {
    expect(templates).toContain("resolveWhatsAppProvider()");
    expect(templates).toContain("whatsappMessagesUrl(creds)");
  });
});

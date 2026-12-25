/**
 * ROUND 54 (owner spec 2026-12-07, WhatsApp pipeline chunk) — the TYPED
 * template registry. Six canonical templates, each with its key/name/
 * language/category/ordered parameters; the firm's LIVE status (synced from
 * Meta by whatsappTemplates.syncWhatsAppTemplates into whatsapp_templates)
 * is joined per-firm by getRegistryStatus, and UNAPPROVED templates surface
 * as the approval table (the admin creates + approves them in WhatsApp
 * Manager — an unapproved template NEVER sends).
 *
 * The create payloads live in whatsappTemplates.ts REGISTRY_TEMPLATE_DEFS
 * (the same VegaTemplateDef shape the proven createVegaTemplates machinery
 * already drives) — this module owns the registry's TYPED metadata and the
 * status join. Pure data, no gateway calls.
 */
import { query } from "./_generated/server";
import { v } from "convex/values";
import { requireFirmUser } from "./authHelpers";

export interface RegistryTemplateEntry {
  /** The registry key (also the message type for mappings). */
  key: string;
  /** The template name on Meta (also the lookup key in whatsapp_templates). */
  name: string;
  language: "en" | "en_US" | "en_GB";
  category: "UTILITY" | "MARKETING";
  /** What the template is for (the approval table's copy). */
  purpose: string;
  /** The ordered {{n}} slots, named. */
  orderedParams: string[];
}

export const WHATSAPP_TEMPLATE_REGISTRY: RegistryTemplateEntry[] = [
  {
    key: "welcome_optin_handshake",
    name: "welcome_optin_handshake",
    language: "en",
    category: "UTILITY",
    purpose: "The opt-in handshake sent when a client/resident is opted in from their record — confirms the number and sets expectations.",
    orderedParams: ["recipientName", "firmName"],
  },
  {
    key: "lawyer_hearing_reminder",
    name: "lawyer_hearing_reminder",
    language: "en",
    category: "UTILITY",
    purpose: "Hearing reminder to the responsible lawyer (7/3/1-day ladder) outside the 24h window.",
    orderedParams: ["lawyerName", "matterTitle", "hearingDate", "court"],
  },
  {
    key: "client_hearing_reminder",
    name: "client_hearing_reminder",
    language: "en",
    category: "UTILITY",
    purpose: "Hearing reminder to the matter's client — the court date in the client's pocket.",
    orderedParams: ["clientName", "matterTitle", "hearingDate", "court"],
  },
  {
    key: "client_case_update",
    name: "client_case_update",
    language: "en",
    category: "UTILITY",
    purpose: "Post-court / adjournment / filing / fee-milestone case update to the client.",
    orderedParams: ["clientName", "matterTitle", "updateText"],
  },
  {
    key: "client_billing_reminder",
    name: "client_billing_reminder",
    language: "en",
    category: "UTILITY",
    purpose: "Invoice / fee billing reminder to the client with the amount and due date.",
    orderedParams: ["clientName", "reference", "amount", "dueDate"],
  },
  {
    key: "resident_rent_service_reminder",
    name: "resident_rent_service_reminder",
    language: "en",
    category: "UTILITY",
    purpose: "Rent / service-charge reminder to a resident (Atrium) with the period, amount and due date.",
    orderedParams: ["residentName", "period", "amount", "dueDate"],
  },
];

export interface RegistryStatusRow extends RegistryTemplateEntry {
  /** LIVE Meta status joined from the firm's synced whatsapp_templates:
   *  APPROVED | PENDING | REJECTED | MISSING (never synced/created). */
  status: "APPROVED" | "PENDING" | "REJECTED" | "MISSING";
  /** Meta's template id when a row exists. */
  metaId?: string;
}

/** The registry joined with the firm's live template status — the approval
 *  table's data source (unapproved rows are the table's content). */
export const getRegistryStatus = query({
  args: { userEmail: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args): Promise<RegistryStatusRow[]> => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const rows: RegistryStatusRow[] = [];
    for (const entry of WHATSAPP_TEMPLATE_REGISTRY) {
      let live: any = null;
      try {
        live = await ctx.db
          .query("whatsapp_templates")
          .withIndex("by_firm_name", (q: any) =>
            q.eq("firmId", auth.firmId).eq("name", entry.name),
          )
          .first();
      } catch {
        live = null;
      }
      const raw = String(live?.status ?? "").toUpperCase();
      const status = live
        ? raw === "APPROVED"
          ? "APPROVED"
          : raw === "PENDING"
            ? "PENDING"
            : raw === "REJECTED"
              ? "REJECTED"
              : "MISSING"
        : "MISSING";
      rows.push({ ...entry, status, metaId: live?.metaId ?? undefined });
    }
    return rows;
  },
});

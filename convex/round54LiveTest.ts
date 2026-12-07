/**
 * ROUND 54 (owner spec 2026-12-07) — the Femi Owolabi LIVE TEST internals.
 *
 * Same trust model as whatsappDiagnostics: INTERNAL functions only —
 * invocable solely with the production deploy key (the round54-live-test
 * workflow), never from a client. Everything here is read-only except the
 * ONE idempotent precondition fix the Round-53 audit §6.1 called for: the
 * Femi Owolabi & Rashid matter was created without a linked client contact,
 * which silently skips EVERY client-facing automation for the matter
 * (no_client_on_matter). linkOwolabiClient finds the contact by the
 * matter's own title parts and links it — audited, idempotent, and only
 * when the contact is unambiguous.
 *
 * The live test itself (the workflow):
 *   1. resolveFemiOwolabiTarget — the matter, the client contact state
 *      (email / phone / WhatsApp opt-in / session clock) and the firm.
 *   2. linkOwolabiClient — the idempotent precondition fix.
 *   3. sendWhatsAppCore free-form to the client's number — outside the
 *      24h window this must SKIP (outside_24h_window) and fall back to the
 *      Brevo email — the round-54 pipeline, live, with the Sent-tab rows.
 *   4. dumpRecentAutomationLogs — the proof: the skip row (status
 *      'skipped', skipReason, fallbackChannel) + the fallback email row.
 */
import { internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";

/** The matter-title fragment that identifies the owner's test matter. */
const OWOLABI_TITLE_RE = /femi\s+owolabi/i;
/** The contact-name fragment that identifies its client record. */
const OWOLABI_CONTACT_RE = /femi\s+owolabi/i;

interface Target {
  firmId: string | null;
  matter: {
    id: string;
    title: string;
    clientId: string | null;
    nextAdjournedDate: string | null;
    status: string | null;
  } | null;
  clientContact: {
    id: string;
    name: string | null;
    email: string | null;
    phone: string | null;
    whatsappNumber: string | null;
    whatsappOptIn: boolean | null;
    whatsappOptInAt: string | null;
    lastInboundWhatsAppAt: string | null;
  } | null;
  /** The matching contact count (ambiguity guard for the link step). */
  candidateContactCount: number;
  linked: boolean;
}

async function resolveTarget(ctx: any): Promise<Target> {
  const matters: any[] = await ctx.db.query("matters").collect();
  const matter = matters.find((m) => OWOLABI_TITLE_RE.test(String(m.title || ""))) || null;
  let firmId: string | null = matter?.firmId ?? null;
  let contact: any = null;
  let candidates: any[] = [];
  if (matter) {
    const contacts: any[] = await ctx.db.query("contacts").collect();
    if (matter.clientId) {
      contact = contacts.find((c) => String(c._id) === String(matter.clientId)) ||
        contacts.find((c) => String(c.id) === String(matter.clientId)) || null;
    }
    if (!contact) {
      candidates = contacts.filter(
        (c) => OWOLABI_CONTACT_RE.test(String(c.name || "")) && String(c.firmId || "") === String(matter.firmId || ""),
      );
      contact = candidates.length === 1 ? candidates[0] : null;
    }
  } else {
    // No matter: still surface the firm's candidate contacts for the report.
    const contacts: any[] = await ctx.db.query("contacts").collect();
    candidates = contacts.filter((c) => OWOLABI_CONTACT_RE.test(String(c.name || "")));
    if (!firmId && candidates.length > 0) firmId = candidates[0].firmId ?? null;
    contact = candidates.length === 1 ? candidates[0] : null;
  }
  return {
    firmId,
    matter: matter
      ? {
          id: String(matter._id),
          title: matter.title ?? "",
          clientId: matter.clientId ?? null,
          nextAdjournedDate: matter.nextAdjournedDate ?? null,
          status: matter.status ?? null,
        }
      : null,
    clientContact: contact
      ? {
          id: String(contact._id),
          name: contact.name ?? null,
          email: contact.email ?? null,
          phone: contact.phone ?? null,
          whatsappNumber: contact.whatsappNumber ?? null,
          whatsappOptIn: contact.whatsappOptIn ?? null,
          whatsappOptInAt: contact.whatsappOptInAt ?? null,
          lastInboundWhatsAppAt: contact.lastInboundWhatsAppAt ?? null,
        }
      : null,
    candidateContactCount: candidates.length,
    linked: Boolean(matter?.clientId && contact),
  };
}

/** (1) The read-only target report — the matter + the client record's
 *  channel state (the §6.1 preconditions, checked live). */
export const resolveFemiOwolabiTarget = internalQuery({
  args: {},
  handler: async (ctx): Promise<Target> => resolveTarget(ctx),
});

/** (2) The idempotent precondition fix — link the matter to its client
 *  contact ONLY when exactly one unambiguous candidate exists. Audited. */
export const linkOwolabiClient = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ linked: boolean; reason: string }> => {
    const target = await resolveTarget(ctx);
    if (!target.matter) return { linked: false, reason: "no_femi_owolabi_matter_found" };
    if (target.matter.clientId && target.clientContact) {
      return { linked: true, reason: "already_linked" };
    }
    if (target.candidateContactCount !== 1) {
      return {
        linked: false,
        reason: `ambiguous_or_missing_contact (${target.candidateContactCount} candidates) — link manually`,
      };
    }
    const contact = target.clientContact!;
    await ctx.db.patch(target.matter.id as any, {
      clientId: contact.id,
      updatedAt: new Date().toISOString(),
    } as any);
    await ctx.db.insert("securityEvents", {
      eventType: "round54_live_test_client_link",
      details: `Round-54 live test linked matter "${target.matter.title}" to client contact "${contact.name}" (${contact.id}).`,
      timestamp: Date.now(),
    });
    return { linked: true, reason: `linked_to ${contact.name}` };
  },
});

/** (5) The proof: the most recent automation_logs rows (the Sent tab's
 *  source) — channel, status, skipReason, fallbackChannel, errorClass. */
export const dumpRecentAutomationLogs = internalQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = Math.min(40, Math.max(1, args.limit ?? 20));
    const rows: any[] = await ctx.db.query("automation_logs").withIndex("by_sentAt").order("desc").collect();
    return rows.slice(0, limit).map((row: any) => ({
      firmId: row.firmId,
      channel: row.channel,
      status: row.status,
      messageType: row.messageType,
      recipient: row.recipient,
      skipReason: row.skipReason ?? null,
      fallbackChannel: row.fallbackChannel ?? null,
      errorClass: row.errorClass ?? null,
      messagePreview: (row.messagePreview || "").slice(0, 80),
      sentAt: row.sentAt,
      triggeredBy: row.triggeredBy ?? null,
    }));
  },
});

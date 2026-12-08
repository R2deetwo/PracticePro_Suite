/**
 * EMAIL E2E TEST (owner spec 2026-12-08) — the live email pipeline test
 * rig, in the same trust model as round54LiveTest/whatsappDiagnostics:
 * INTERNAL functions only, invocable solely with the production deploy key
 * (the email-e2e-test workflow), never from a client.
 *
 * WHY: the owner's report "the provider said sent:true but I never saw the
 * email" cannot be diagnosed from `success:true` alone — Brevo ACCEPTING a
 * message (202 Accepted + messageId) is not DELIVERY. This rig closes the
 * loop three ways:
 *   1. sendLiveTestEmail — sends a marker-stamped email through the SAME
 *      sendEmailCore the production fallbacks use, then polls Brevo's
 *      GET /v3/smtp/email/{messageId} event feed for the real outcome
 *      (delivered / blocked / softBounce / hardBounce / spam / deferred…).
 *   2. checkBrevoMessage — fetches the event feed for an EXISTING Brevo
 *      messageId (e.g. the round-54 send to Femi Owolabi whose SMTP id is
 *      in the Messages → Sent audit trail) so "provider said sent but the
 *      recipient saw nothing" gets a provider-level answer: delivered,
 *      blocked by the receiver, bounced, spam-foldered, or never left.
 *   3. Both return the exact evidence (event names + timestamps) instead
 *      of an unverifiable boolean.
 *
 * The receiving side of the test is the owner's own email-testing tool
 * (Woosh, https://woosh.dpdns.org) — a receive-only disposable-inbox
 * service with an API. The workflow targets pp-vega-e2e-*@woosh.dpdns.org
 * inboxes; the inbox arrival is verified out-of-band against the Woosh
 * API. Woosh cannot send, so nothing here can loop back into itself.
 */
import { internalAction, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";

/** Resolve the firm for a live test send (the Femi Owolabi matter's firm
 *  when present — consistent with round54LiveTest — else the first firm). */
export const resolveE2EFirm = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ firmId: string | null; firmName: string | null; source: string }> => {
    const matters: any[] = await ctx.db.query("matters").collect();
    const matter = matters.find((m) => /femi\s+owolabi/i.test(String(m.title || "")));
    if (matter?.firmId) {
      const firm: any = await ctx.db.get(matter.firmId);
      if (firm) return { firmId: String(firm._id), firmName: String(firm.name || ""), source: "femi_owolabi_matter" };
    }
    const firm: any = await ctx.db.query("firms").first();
    if (firm) return { firmId: String(firm._id), firmName: String(firm.name || ""), source: "first_firm" };
    return { firmId: null, firmName: null, source: "none" };
  },
});

interface BrevoEvent { name: string; at: string | null; email?: string }

/** Poll Brevo's event feed for a messageId and return the events verbatim. */
async function fetchBrevoEvents(
  apiKey: string,
  messageId: string,
  pollSeconds: number,
): Promise<{ ok: boolean; status?: number; events: BrevoEvent[]; error?: string }> {
  const clean = String(messageId || "").replace(/^<|>$/g, "").trim();
  if (!clean) return { ok: false, events: [], error: "empty messageId" };
  const deadline = Date.now() + pollSeconds * 1000;
  let status = 0;
  let events: BrevoEvent[] = [];
  let lastError = "";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(
        `https://api.brevo.com/v3/smtp/email/${encodeURIComponent(clean)}`,
        { headers: { "Accept": "application/json", "api-key": apiKey } },
      );
      status = res.status;
      if (res.ok) {
        const data: any = await res.json().catch(() => null);
        events = Array.isArray(data?.events)
          ? data.events.map((e: any) => ({
              name: String(e?.event || "unknown"),
              at: e?.ts ? new Date(e.ts * 1000).toISOString() : null,
              email: e?.email ? String(e.email) : undefined,
            }))
          : [];
        return { ok: true, status, events };
      }
      if (status === 404) {
        // Not yet indexed by Brevo's event store — keep polling briefly.
        lastError = "messageId not found yet (404)";
      } else {
        lastError = `Brevo events API error ${status}: ${(await res.text()).slice(0, 300)}`;
        return { ok: false, status, events: [], error: lastError };
      }
    } catch (e: any) {
      lastError = e?.message || String(e);
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  return { ok: false, status, events: [], error: lastError || "poll timed out" };
}

const VERDICT_FROM_EVENTS = (events: BrevoEvent[]): string => {
  const names = events.map((e) => e.name);
  if (names.includes("delivered")) return "DELIVERED";
  if (names.includes("blocked")) return "BLOCKED (provider or receiver blocked the message)";
  if (names.includes("spam")) return "SPAM-FOLDERED (receiver classified it as spam)";
  if (names.includes("hardBounce")) return "HARD-BOUNCED (address does not exist / rejected permanently)";
  if (names.includes("softBounce")) return "SOFT-BOUNCED (temporary receiver failure — may retry or die)";
  if (names.includes("invalid")) return "INVALID ADDRESS (receiver rejected the envelope)";
  if (names.includes("deferred")) return "DEFERRED (receiver throttling — retrying; watch for delivered)";
  if (names.includes("sent")) return "SENT-ONLY (Brevo accepted and dispatched; no receiver confirmation yet)";
  return events.length ? `UNKNOWN (${names.join(", ")})` : "NO-EVENTS-YET";
};

/** The full verdict shape — explicitly annotated because the generated API
 *  types reference this module (self-reference would make inference
 *  circular without the annotation). */
interface EmailE2EVerdict {
  success: boolean;
  marker: string;
  stamp: string;
  to?: string;
  subject?: string;
  firm?: { id: string | null; name: string | null; source: string };
  send?: { success: boolean; simulated?: boolean; error?: string; messageId?: string };
  brevoEvents?: { ok: boolean; status?: number; events: BrevoEvent[]; error?: string };
  brevoVerdict?: string;
  error?: string;
}

interface CheckMessageVerdict {
  ok: boolean;
  messageId?: string;
  brevoEvents?: { ok: boolean; status?: number; events: BrevoEvent[]; error?: string };
  verdict?: string;
  error?: string;
}

/** THE live send: marker-stamped email through sendEmailCore + the real
 *  Brevo delivery events. Everything needed to answer "did it arrive?" in
 *  one JSON verdict. */
export const sendLiveTestEmail = internalAction({
  args: {
    to: v.string(),
    subject: v.optional(v.string()),
    note: v.optional(v.string()),
    // Extra wait for Brevo's event feed (default 45s, max 120s).
    eventPollSeconds: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<EmailE2EVerdict> => {
    const BREVO_API_KEY = process.env.PracticePro_Vega_Mailer || process.env.BREVO_API_KEY;
    const firm = await ctx.runQuery(internal.emailE2ETest.resolveE2EFirm, {});
    const stamp = new Date().toISOString();
    const marker = `PP-E2E-${Date.now()}`;
    const subject = args.subject?.trim() || `PracticePro email E2E test ${marker}`;
    const note = args.note?.trim() || "Live end-to-end pipeline test of the PracticePro Vega email path (Brevo).";
    const firmName = firm.firmName || "PracticePro";
    const html = [
      `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;">`,
      `<h2 style="color:#1e293b;margin-bottom:4px;">PracticePro email test</h2>`,
      `<p style="color:#475569;margin-top:0;">${note}</p>`,
      `<table style="border-collapse:collapse;width:100%;margin:16px 0;">`,
      `<tr><td style="padding:6px 10px;background:#f1f5f9;border:1px solid #e2e8f0;font-weight:bold;">Marker</td><td style="padding:6px 10px;background:#f1f5f9;border:1px solid #e2e8f0;">${marker}</td></tr>`,
      `<tr><td style="padding:6px 10px;border:1px solid #e2e8f0;font-weight:bold;">Sent at (UTC)</td><td style="padding:6px 10px;border:1px solid #e2e8f0;">${stamp}</td></tr>`,
      `<tr><td style="padding:6px 10px;background:#f1f5f9;border:1px solid #e2e8f0;font-weight:bold;">Firm</td><td style="padding:6px 10px;background:#f1f5f9;border:1px solid #e2e8f0;">${firmName}</td></tr>`,
      `<tr><td style="padding:6px 10px;border:1px solid #e2e8f0;font-weight:bold;">Path</td><td style="padding:6px 10px;border:1px solid #e2e8f0;">internal.communications.sendEmailCore → Brevo SMTP</td></tr>`,
      `</table>`,
      `<p style="color:#64748b;font-size:13px;">If you can read this in the test inbox, the production email pipeline delivers end-to-end. Reply address: the firm's verified Brevo sender.</p>`,
      `</div>`,
    ].join("");

    if (!firm.firmId) {
      return { success: false, error: "No firm resolvable for the test send — create a firm first.", marker, stamp };
    }
    if (!BREVO_API_KEY) {
      return { success: false, error: "Brevo API key missing on this deployment — nothing was sent.", marker, stamp };
    }

    const sendResult: any = await ctx.runAction(internal.communications.sendEmailCore, {
      to: args.to.trim(),
      toName: `E2E test (${args.to.trim()})`,
      subject,
      htmlContent: html,
      firmId: firm.firmId,
      senderName: firmName,
    });

    const events = sendResult?.success && sendResult?.messageId
      ? await fetchBrevoEvents(BREVO_API_KEY, String(sendResult.messageId), Math.min(120, Math.max(10, args.eventPollSeconds ?? 45)))
      : { ok: false, events: [], error: "no messageId — send did not succeed" };

    return {
      success: Boolean(sendResult?.success),
      marker,
      stamp,
      to: args.to.trim(),
      subject,
      firm: { id: firm.firmId, name: firm.firmName, source: firm.source },
      send: sendResult,
      brevoEvents: events,
      brevoVerdict: VERDICT_FROM_EVENTS(events.events),
    };
  },
});

/** The diagnostic: Brevo's event feed for an EXISTING messageId — the
 *  answer to "the provider said sent but nobody saw the email". */
export const checkBrevoMessage = internalAction({
  args: {
    messageId: v.string(),
    eventPollSeconds: v.optional(v.number()),
  },
  handler: async (_ctx, args): Promise<CheckMessageVerdict> => {
    const BREVO_API_KEY = process.env.PracticePro_Vega_Mailer || process.env.BREVO_API_KEY;
    if (!BREVO_API_KEY) return { ok: false, error: "Brevo API key missing on this deployment." };
    const events = await fetchBrevoEvents(
      BREVO_API_KEY,
      args.messageId,
      Math.min(120, Math.max(5, args.eventPollSeconds ?? 30)),
    );
    return {
      ok: events.ok,
      messageId: args.messageId,
      brevoEvents: events,
      verdict: VERDICT_FROM_EVENTS(events.events),
    };
  },
});

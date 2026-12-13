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

// ─── ROLE MATRIX (owner spec 2026-12-13) ─────────────────────────────────────
//
// "here are emails you can use to run some of the end to end tests… have them
//  shared into the different accounts such as app user, resident, client,
//  landlord (who receives or shares with the property manager / app user in
//  some cases). i need to see the emails and what they look like."
//
// THE EMAILS ARE THE REAL PRODUCTION TEMPLATES — not new designs. Each body
// below is a faithful copy of the exact HTML/text the production pipeline
// sends for that role today (same rail: internal.communications.sendEmailCore
// → Brevo, same sender identity, same subject shape), with E2E sample data
// and a marker-stamped subject for inbox correlation:
//
//   app_user   → "New Task Assigned" (myFunctions createTask external-assignee
//                email — green gradient template)
//   app_user   → "New Payment Proof Submitted" admin notification
//                (portals.sendAdminNotificationEmail — the share-with-the-
//                property-manager case when a landlord/resident submits proof)
//   resident   → "You're Invited: Residents' Portal" (portals.createPortalInvite)
//   resident   → rent reminder (communications.sendWhatsAppCore's Brevo email
//                fallback shape — plain paragraphs, subject
//                "PracticePro rent reminder")
//   client     → retainer invoice (retainerBilling.processOutboxEntry —
//                plain paragraphs, subject "Invoice … from <firm>")
//   landlord   → payment receipt (the payment_receipt email-fallback shape,
//                subject "PracticePro payment receipt")
//
// INTERNAL action — invocable only with the production deploy key via the
// email-e2e-test workflow (mode=role_matrix), never from a client.

interface RoleSendOutcome {
  role: string;
  to: string;
  subject: string;
  send: { success: boolean; simulated?: boolean; error?: string; messageId?: string } | null;
  brevoVerdict?: string;
}

interface RoleEmailVerdict {
  success: boolean;
  marker: string;
  stamp: string;
  firm?: { id: string | null; name: string | null; source: string };
  roles: RoleSendOutcome[];
  error?: string;
}

const E2E_FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;";

/** Small "this is the E2E copy" banner so the inbox copy is self-explanatory. */
function e2eBannerHtml(marker: string, stamp: string): string {
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">` +
    `<tr><td style="background:#f1f5f9;border:1px dashed #94a3b8;border-radius:8px;padding:10px 14px;">` +
    `<p style="${E2E_FONT}font-size:11px;color:#64748b;margin:0;line-height:1.5;">` +
    `E2E pipeline test &middot; marker <strong>${marker}</strong> &middot; sent ${stamp} UTC &middot; this is the production template with sample data.` +
    `</p></td></tr></table>`
  );
}

/** The EXACT production task-assigned template (myFunctions.ts createTask). */
function buildTaskAssignedHtml(
  assigneeName: string, creatorName: string, title: string, description: string,
  dueDate: string, marker: string, stamp: string,
): string {
  return `<!DOCTYPE html>
<html lang="en" style="margin:0;padding:0;">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#f4f6f8;-webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;min-height:100vh;">
    <tr>
      <td align="center" style="padding:40px 16px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
          <tr>
            <td style="background:linear-gradient(135deg,#0F172A 0%,#16A34A 100%);border-radius:16px 16px 0 0;padding:28px 32px 20px;text-align:center;">
              <span style="${E2E_FONT}font-size:26px;font-weight:900;color:#ffffff;letter-spacing:-0.5px;">Practice<span style="color:#16A34A;">Pro</span></span>
            </td>
          </tr>
          <tr>
            <td style="background:#ffffff;padding:32px 32px 24px;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
              ${e2eBannerHtml(marker, stamp)}
              <p style="${E2E_FONT}font-size:17px;font-weight:600;color:#1a202c;margin:0 0 8px;">Hello ${assigneeName},</p>
              <p style="${E2E_FONT}font-size:15px;line-height:1.7;color:#4a5568;margin:0 0 20px;">
                ${creatorName} has assigned you a task:
              </p>
              <div style="background:#f8fafc;padding:16px;border-radius:8px;margin:16px 0;border-left:4px solid #16A34A;">
                <h3 style="margin:0 0 8px;${E2E_FONT}color:#0F172A;">${title}</h3>
                <p style="color:#64748b;margin:0;${E2E_FONT}">${description}</p>
                <p style="color:#dc2626;margin:8px 0 0;${E2E_FONT}"><strong>Due: ${dueDate}</strong></p>
              </div>
              <p style="${E2E_FONT}font-size:15px;line-height:1.7;color:#4a5568;margin:0 0 20px;">
                Please log in to your portal to view and complete this task.
              </p>
              <div style="text-align:center;margin:28px 0 32px;">
                <a href="https://practice-pro-vega.vercel.app" style="display:inline-block;background-color:#16A34A;color:#ffffff;padding:14px 28px;font-size:15px;font-weight:700;text-decoration:none;border-radius:8px;${E2E_FONT}">Go to Portal</a>
              </div>
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;border-radius:0 0 16px 16px;padding:20px 32px;border-top:1px solid #e2e8f0;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
              <p style="text-align:center;${E2E_FONT}font-size:12px;color:#94a3b8;margin:0;">PracticePro Systems Limited &bull; Practice Management</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/** The EXACT production admin-notification template (portals.sendAdminNotificationEmail). */
function buildAdminNotificationHtml(
  title: string, body: string, marker: string, stamp: string,
): string {
  return `<!DOCTYPE html>
<html lang="en" style="margin:0;padding:0;">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#f8fafc;-webkit-text-size-adjust:100%;${E2E_FONT.replace(/;$/, "")}">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;min-height:100vh;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px -2px rgba(0,0,0,0.08);">
          <tr>
            <td style="background:linear-gradient(135deg,#10b981 0%,#059669 100%);padding:24px 32px;text-align:center;">
              <span style="font-size:22px;font-weight:900;color:#ffffff;letter-spacing:-0.5px;">Practice<span style="color:#fef3c7;">Pro</span></span>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              ${e2eBannerHtml(marker, stamp)}
              <h1 style="font-size:18px;font-weight:700;color:#0f172a;margin:0 0 8px;">${title}</h1>
              <p style="font-size:14px;line-height:1.6;color:#475569;margin:0 0 16px;white-space:pre-line;">${body}</p>
              <div style="margin-top:24px;padding:16px;background:#f1f5f9;border-radius:10px;border-left:3px solid #10b981;">
                <p style="font-size:12px;color:#64748b;margin:0;">This notification was sent because a portal user took an action that requires your attention. You can manage which notifications you receive in Settings &rarr; Notifications.</p>
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;">
              <p style="font-size:11px;color:#94a3b8;margin:0;">PracticePro Systems Limited &middot; Lagos, Nigeria</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/** The EXACT production portal-invite template (portals.createPortalInvite). */
function buildPortalInviteHtml(
  greetingName: string, portalLabel: string, inviteUrl: string,
  marker: string, stamp: string,
): string {
  return `<!DOCTYPE html>
<html lang="en" style="margin:0;padding:0;">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#0c1222;-webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;min-height:100vh;">
    <tr>
      <td align="center" style="padding:40px 16px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
          <!-- Header -->
          <tr>
            <td style="background:#ffffff;border-radius:12px 12px 0 0;padding:32px 40px 24px;text-align:center;border-bottom:3px solid #0ea5e9;">
              <span style="${E2E_FONT}font-size:28px;font-weight:900;color:#0f172a;letter-spacing:-0.5px;">Practice<span style="color:#0ea5e9;">Pro</span></span>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="background:#ffffff;padding:36px 40px 28px;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
              ${e2eBannerHtml(marker, stamp)}
              <h1 style="${E2E_FONT}font-size:24px;font-weight:800;color:#0f172a;margin:0 0 12px;line-height:1.3;">Set Up Your Portal Access</h1>
              <p style="${E2E_FONT}font-size:15px;line-height:1.7;color:#475569;margin:0 0 28px;">
                Hello ${greetingName},<br/><br/>
                Your property manager has invited you to access the <strong style="color:#0f172a;">${portalLabel}</strong> on PracticePro.<br/><br/>
                Through the portal, you can view your lease details, payment history, important notices, and communicate directly with your property management team.
              </p>

              <!-- CTA Button -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center" style="padding:4px 0 28px;">
                    <a href="${inviteUrl}" style="display:inline-block;padding:16px 48px;background:#0ea5e9;color:#ffffff;${E2E_FONT}font-weight:700;font-size:15px;border-radius:10px;text-decoration:none;letter-spacing:0.3px;">
                      Set Up My Password
                    </a>
                  </td>
                </tr>
              </table>

              <p style="${E2E_FONT}font-size:13px;color:#94a3b8;line-height:1.6;margin:0 0 8px;">
                Or copy and paste this link:
              </p>
              <p style="font-family:monospace;font-size:12px;color:#0ea5e9;word-break:break-all;margin:0 0 24px;">
                <a href="${inviteUrl}" style="color:#0ea5e9;text-decoration:none;">${inviteUrl}</a>
              </p>

              <!-- Expiry notice -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="background:#f1f5f9;border-radius:8px;padding:12px 16px;">
                    <p style="${E2E_FONT}font-size:12px;color:#64748b;margin:0;line-height:1.5;">
                      This invitation expires in 7 days. If you did not expect this invitation, you can safely ignore this email.
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background:#ffffff;border-radius:0 0 12px 12px;padding:20px 40px;border-top:1px solid #e2e8f0;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
              <p style="${E2E_FONT}font-size:11px;color:#94a3b8;text-align:center;margin:0 0 4px;">
                PracticePro Systems Limited &middot; Lagos, Nigeria
              </p>
              <p style="${E2E_FONT}font-size:10px;color:#cbd5e1;text-align:center;margin:0;">
                NDPA 2023 Compliant &middot; ISO 27001 Aligned &middot; AES-256 Encrypted
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export const sendLiveRoleEmails = internalAction({
  args: {
    appUserEmail: v.string(),
    residentEmail: v.string(),
    clientEmail: v.string(),
    landlordEmail: v.string(),
    note: v.optional(v.string()),
    eventPollSeconds: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<RoleEmailVerdict> => {
    const BREVO_API_KEY = process.env.PracticePro_Vega_Mailer || process.env.BREVO_API_KEY;
    const firm = await ctx.runQuery(internal.emailE2ETest.resolveE2EFirm, {});
    const stamp = new Date().toISOString();
    const marker = `PP-E2E-ROLE-${Date.now()}`;
    const verdict: RoleEmailVerdict = {
      success: false,
      marker,
      stamp,
      firm: { id: firm.firmId, name: firm.firmName, source: firm.source },
      roles: [],
    };

    if (!firm.firmId) {
      verdict.error = "No firm resolvable for the test send — create a firm first.";
      return verdict;
    }
    if (!BREVO_API_KEY) {
      verdict.error = "Brevo API key missing on this deployment — nothing was sent.";
      return verdict;
    }

    const firmName = firm.firmName || "PracticePro";
    const inviteUrl = "https://practice-pro-vega.vercel.app?token=pp-e2e-sample-invite-token";
    const pollSeconds = Math.min(30, Math.max(8, args.eventPollSeconds ?? 15));

    // The six real production templates, mapped onto the four owner inboxes.
    const sends: { role: string; to: string; subject: string; htmlContent: string }[] = [
      {
        // APP USER (workspace practitioner) — what a staff member receives
        // when a task is assigned to them (createTask external path).
        role: "app_user__task_assigned",
        to: args.appUserEmail,
        subject: `[E2E ${marker}] New Task Assigned: Prepare tenancy file — Block C, Unit 7`,
        htmlContent: buildTaskAssignedHtml(
          "Chigozie", firmName, "Prepare tenancy file — Block C, Unit 7",
          "Compile the executed tenancy agreement, inventory and last payment receipts for the Block C renewal review.",
          "20/12/2026", marker, stamp,
        ),
      },
      {
        // APP USER / PROPERTY MANAGER — the share-with-the-PM case: what the
        // property manager receives when a landlord/resident submits a
        // payment proof from the portal (sendAdminNotificationEmail).
        role: "app_user__payment_proof_submitted",
        to: args.appUserEmail,
        subject: `[E2E ${marker}] New Payment Proof Submitted`,
        htmlContent: buildAdminNotificationHtml(
          "New Payment Proof Submitted",
          `Adeola Balogun (landlord) submitted a payment proof for the tenancy at Plot 12, Test Close.\n\nAmount: NGN 450,000\nReference: TRF-E2E-${Date.now()}\nSubmitted: just now\n\nOpen the Payment Proofs screen to review and confirm the payment.`,
          marker, stamp,
        ),
      },
      {
        // RESIDENT — the portal invite (createPortalInvite, email channel).
        role: "resident__portal_invite",
        to: args.residentEmail,
        subject: `[E2E ${marker}] You're Invited: Residents' Portal on PracticePro`,
        htmlContent: buildPortalInviteHtml(
          "Ngozi", "Residents' Portal", inviteUrl, marker, stamp,
        ),
      },
      {
        // RESIDENT — the rent reminder exactly as the automated WhatsApp→
        // email fallback delivers it (plain paragraphs, same subject).
        role: "resident__rent_reminder_fallback",
        to: args.residentEmail,
        subject: `[E2E ${marker}] PracticePro rent reminder`,
        htmlContent: [
          e2eBannerHtml(marker, stamp),
          `<p>Hello Ngozi,</p>`,
          `<p>This is a reminder that your rent of NGN 450,000 for Plot 12, Test Close is due on 31/12/2026.</p>`,
          `<p>Total payable this cycle: NGN 562,500 (rent + service charge).</p>`,
          `<p>Please arrange payment to your property manager's account on file and upload your proof in the Residents' Portal.</p>`,
          `<p>&mdash; ${firmName}, via PracticePro</p>`,
        ].join(""),
      },
      {
        // CLIENT — the retainer invoice exactly as retainerBilling's
        // processOutboxEntry sends it.
        role: "client__retainer_invoice",
        to: args.clientEmail,
        subject: `[E2E ${marker}] Invoice INV-E2E-0001 from ${firmName}`,
        htmlContent: [
          e2eBannerHtml(marker, stamp),
          `<p>Dear Barr. Emeka,</p>`,
          `<p>Your retainer invoice <strong>INV-E2E-0001</strong> for <strong>&#8358;750,000</strong> (covering: December 2026 retainer services) has been issued and is due on 31/12/2026.</p>`,
          `<p>Please arrange payment according to our agreed terms and reply to this email with your payment evidence.</p>`,
          `<p>Thank you.</p>`,
        ].join(""),
      },
      {
        // LANDLORD — the payment receipt as the payment_receipt email
        // fallback delivers it.
        role: "landlord__payment_receipt",
        to: args.landlordEmail,
        subject: `[E2E ${marker}] PracticePro payment receipt`,
        htmlContent: [
          e2eBannerHtml(marker, stamp),
          `<p>Dear Adeola,</p>`,
          `<p>This is to confirm the rent payment received for Plot 12, Test Close.</p>`,
          `<p>Amount: NGN 450,000</p>`,
          `<p>Receipt No: RCP-E2E-0001</p>`,
          `<p>Payment date: ${stamp.slice(0, 10)}</p>`,
          `<p>Your property manager has been notified and the ledger has been updated.</p>`,
          `<p>&mdash; ${firmName}, via PracticePro</p>`,
        ].join(""),
      },
    ];

    for (const send of sends) {
      const outcome: RoleSendOutcome = {
        role: send.role,
        to: send.to,
        subject: send.subject,
        send: null,
      };
      try {
        const res: any = await ctx.runAction(internal.communications.sendEmailCore, {
          to: send.to.trim(),
          toName: `E2E ${send.role} (${send.to.trim()})`,
          subject: send.subject,
          htmlContent: send.htmlContent,
          firmId: firm.firmId,
          senderName: firmName,
        });
        outcome.send = {
          success: Boolean(res?.success),
          simulated: res?.simulated || undefined,
          error: res?.error,
          messageId: res?.messageId,
        };
        if (res?.success && res?.messageId) {
          const events = await fetchBrevoEvents(BREVO_API_KEY, String(res.messageId), pollSeconds);
          outcome.brevoVerdict = VERDICT_FROM_EVENTS(events.events);
        } else {
          outcome.brevoVerdict = "NOT-SENT (no Brevo messageId — see send.error)";
        }
      } catch (e: any) {
        outcome.send = { success: false, error: e?.message || String(e) };
        outcome.brevoVerdict = "NOT-SENT (sendEmailCore threw)";
      }
      verdict.roles.push(outcome);
    }

    verdict.success = verdict.roles.every((r) => r.send?.success === true);
    return verdict;
  },
});

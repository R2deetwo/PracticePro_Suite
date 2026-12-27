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
import { buildAutomatedEmailHtml } from "./emailBranding";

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

/** Poll Brevo's event feed for a messageId and return the events verbatim.
 *  (exported 2026-12-23 for emailOps — one implementation, two consumers.) */
export async function fetchBrevoEvents(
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

export const VERDICT_FROM_EVENTS = (events: BrevoEvent[]): string => {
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

// ─── ROLE MATRIX (owner spec 2026-12-13, overhauled) ───────────────────────
//
// "here are emails you can use to run some of the end to end tests… have them
//  shared into the different accounts such as app user, resident, client,
//  landlord (who receives or shares with the property manager / app user in
//  some cases). i need to see the emails and what they look like."
//
// THE EMAILS ARE THE REAL PRODUCTION TEMPLATES — the post-2026-12-13
// overhaul, not the pre-overhaul shapes. Every body below mirrors the exact
// template the production pipeline now sends for that role (same rail:
// internal.communications.sendEmailCore → Brevo, same sender identity), with
// E2E sample data and a marker-stamped subject for inbox correlation:
//
//   app_user   → "New Task Assigned" (myFunctions createTask INTERNAL-assignee
//                email): staff greeting by name, "Log In" CTA deep-linked to
//                /tasks/<id>?login=atrium — the workspace, never the portal
//                and never the marketing landing page
//   app_user   → "New Payment Proof Submitted" (portals.submitPaymentProof →
//                notifyFirmAdmins → sendAdminNotificationEmail): the RESIDENT
//                is named as the submitter (never "(landlord)"), "Log In —
//                Review in Payment Proofs" CTA → /billing?billingTab=inbox
//   resident   → "You're Invited: Residents' Portal" (createPortalInvite;
//                Set Up My Password → /setup-password?token=…)
//   resident   → rent reminder (processScheduledMessages →
//                buildAutomatedEmailHtml): firm letterhead, payment link,
//                "Go to Portal" CTA → /portal/tenant/login?email=…
//   resident   → payment receipt (same branded shell, transactional — no
//                unsubscribe link): "Go to Portal" CTA
//   client     → fee note (retainerBilling.processOutboxEntry): "Dear Mr.
//                Emeka Okafor", itemized rows, Vega badge, "Pay Invoice in
//                Portal" CTA → /portal/client/login?email=…
//   landlord   → rent collection notice: rent received from the tenant, net
//                remittance per the management agreement — landlords are NOT
//                portal users, so no portal CTA (the property manager handles
//                remittance/statement)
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

/** The EXACT post-overhaul INTERNAL task-assigned template
 *  (myFunctions.ts createTask — internal team assignee): staff greeting,
 *  "Log In" CTA deep-linked to the task inside the workspace
 *  (/tasks/<id>?login=atrium). */
function buildTaskAssignedHtml(
  assigneeName: string, creatorName: string, title: string, description: string,
  dueDate: string, loginUrl: string, marker: string, stamp: string,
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
                ${creatorName} assigned you an internal task:
              </p>
              <div style="background:#f8fafc;padding:16px;border-radius:8px;margin:16px 0;border-left:4px solid #16A34A;">
                <h3 style="margin:0 0 8px;${E2E_FONT}color:#0F172A;">${title}</h3>
                <p style="color:#64748b;margin:0;${E2E_FONT}">${description}</p>
                <p style="color:#dc2626;margin:8px 0 0;${E2E_FONT}"><strong>Due: ${dueDate}</strong></p>
              </div>
              <p style="${E2E_FONT}font-size:15px;line-height:1.7;color:#4a5568;margin:0 0 20px;">
                Open the task in your workspace to see the full brief, attach files and update its status.
              </p>
              <div style="text-align:center;margin:28px 0 32px;">
                <a href="${loginUrl}" style="display:inline-block;background-color:#16A34A;color:#ffffff;padding:14px 28px;font-size:15px;font-weight:700;text-decoration:none;border-radius:8px;${E2E_FONT}">Log In</a>
              </div>
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;border-radius:0 0 16px 16px;padding:20px 32px;border-top:1px solid #e2e8f0;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
              <p style="text-align:center;${E2E_FONT}font-size:12px;color:#94a3b8;margin:0;">PracticePro Systems Limited &bull; Atrium &bull; Property Management</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/** The EXACT post-overhaul admin-notification template
 *  (portals.sendAdminNotificationEmail): staff greeting + the per-type
 *  "Log In" CTA (payment proofs → /billing?billingTab=inbox&login=atrium). */
function buildAdminNotificationHtml(
  recipientName: string, title: string, body: string,
  ctaUrl: string, ctaLabel: string, marker: string, stamp: string,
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
            <td style="background:linear-gradient(135deg,#059669 0%,#0F172A 100%);padding:24px 32px;text-align:center;">
              <span style="font-size:22px;font-weight:900;color:#ffffff;letter-spacing:-0.5px;">Practice<span style="color:#fef3c7;">Pro</span></span>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              ${e2eBannerHtml(marker, stamp)}
              <p style="font-size:15px;font-weight:600;color:#0f172a;margin:0 0 8px;">Hello ${recipientName},</p>
              <h1 style="font-size:18px;font-weight:700;color:#0f172a;margin:0 0 8px;">${title}</h1>
              <p style="font-size:14px;line-height:1.6;color:#475569;margin:0 0 16px;white-space:pre-line;">${body}</p>
              <div style="text-align:center;margin:24px 0 8px;">
                <a href="${ctaUrl}" style="display:inline-block;background-color:#059669;color:#ffffff;padding:14px 32px;font-size:15px;font-weight:700;text-decoration:none;border-radius:8px;">${ctaLabel}</a>
              </div>
              <div style="margin-top:24px;padding:16px;background:#f1f5f9;border-radius:10px;border-left:3px solid #059669;">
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
    // The invite link shape production uses: /setup-password?token=<token>
    // (resolvePortalBase → `${origin}/setup-password`), never the bare origin.
    const inviteUrl = "https://practice-pro-suite.vercel.app/setup-password?token=pp-e2e-sample-invite-token";
    const pollSeconds = Math.min(30, Math.max(8, args.eventPollSeconds ?? 15));

    // Deep links — the post-overhaul CTA routing (owner spec 2026-12-13):
    // internal staff → "Log In" → workspace; residents/clients → "Go to
    // Portal" → their portal login (email prefilled).
    const TASK_LOGIN_URL = "https://practice-pro-suite.vercel.app/tasks/e2e-tenancy-file-0001?login=atrium";
    const PROOFS_LOGIN_URL = "https://practice-pro-suite.vercel.app/billing?billingTab=inbox&login=atrium";
    const residentPortalUrl = (email: string) =>
      `https://practice-pro-suite.vercel.app/portal/tenant/login?email=${encodeURIComponent(email.trim().toLowerCase())}`;
    const clientPortalUrl = (email: string) =>
      `https://practice-pro-suite.vercel.app/portal/client/login?email=${encodeURIComponent(email.trim().toLowerCase())}`;

    // The real production templates, mapped onto the four owner inboxes.
    const sends: { role: string; to: string; subject: string; htmlContent: string }[] = [
      {
        // APP USER (workspace practitioner) — what a staff member receives
        // when an INTERNAL task is assigned to them (createTask internal
        // path): staff greeting + "Log In" CTA → the task in the workspace.
        role: "app_user__task_assigned",
        to: args.appUserEmail,
        subject: `[E2E ${marker}] New Task Assigned: Prepare tenancy file — Block C, Unit 7`,
        htmlContent: buildTaskAssignedHtml(
          "Chigozie", firmName, "Prepare tenancy file — Block C, Unit 7",
          "Compile the executed tenancy agreement, inventory schedule and last payment receipts for the Block C renewal review.",
          "20/12/2026", TASK_LOGIN_URL, marker, stamp,
        ),
      },
      {
        // APP USER / PROPERTY MANAGER — what the property manager receives
        // when a RESIDENT submits a payment proof from the portal
        // (submitPaymentProof → notifyFirmAdmins → sendAdminNotificationEmail).
        // THE ACTOR IS THE RESIDENT/TENANT — the payer — never "(landlord)"
        // (a landlord receives rent remittances; a tenant submits payment
        // proofs). CTA opens the Payment Proofs review screen in Financials.
        role: "app_user__payment_proof_submitted",
        to: args.appUserEmail,
        subject: `[E2E ${marker}] New Payment Proof Submitted`,
        htmlContent: buildAdminNotificationHtml(
          "Chigozie", "New Payment Proof Submitted",
          `Ngozi Eze (Resident) submitted a payment proof of ₦450,000 for the tenancy at Plot 12, Test Close.\n\nReference: TRF-E2E-${Date.now()}\nSubmitted: just now\n\nOpen the Payment Proofs screen to review and confirm the payment.`,
          PROOFS_LOGIN_URL, "Log In — Review in Payment Proofs",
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
        // RESIDENT — the rent reminder exactly as the automation engine's
        // email channel delivers it (processScheduledMessages →
        // buildAutomatedEmailHtml): firm letterhead, the payment link, a
        // "Go to Portal" CTA and the automated/unsubscribe footer.
        role: "resident__rent_reminder",
        to: args.residentEmail,
        subject: `[E2E ${marker}] Rent reminder — ${firmName}`,
        htmlContent: e2eBannerHtml(marker, stamp) + buildAutomatedEmailHtml({
          firmId: String(firm.firmId),
          firmName,
          body:
            `Hi Ngozi Eze,\n\n` +
            `A reminder that your rent of ₦450,000 for Unit 7, Block C at Plot 12, Test Close is due on 31/12/2026.\n\n` +
            `Total payable this cycle: ₦562,500 (rent ₦450,000 + service charge ₦112,500).\n\n` +
            `Pay securely: ${residentPortalUrl(args.residentEmail)}\n` +
            `If you have already paid, please upload your receipt in the portal so we can confirm quickly.\n\n` +
            `Thank you,\n${firmName}`,
          contactKey: args.residentEmail.trim().toLowerCase(),
          portalCta: { label: "Go to Portal", url: residentPortalUrl(args.residentEmail) },
        }),
      },
      {
        // RESIDENT — the payment receipt exactly as the payment_receipt
        // email channel delivers it: same branded shell, transactional
        // (no unsubscribe link — "it concerns your tenancy"), "Go to Portal" CTA.
        role: "resident__payment_receipt",
        to: args.residentEmail,
        subject: `[E2E ${marker}] Payment receipt — ${firmName}`,
        htmlContent: e2eBannerHtml(marker, stamp) + buildAutomatedEmailHtml({
          firmId: String(firm.firmId),
          firmName,
          body:
            `Dear Ngozi Eze,\n\n` +
            `We confirm receipt of your rent payment of ₦450,000 for Plot 12, Test Close (December 2026 cycle).\n\n` +
            `Receipt No: RCP-E2E-0001\n` +
            `Payment date: ${stamp.slice(0, 10)}\n\n` +
            `Your account is now fully settled. Thank you for your prompt payment.`,
          contactKey: null,
          includeUnsubscribe: false,
          portalCta: { label: "Go to Portal", url: residentPortalUrl(args.residentEmail) },
        }),
      },
      {
        // CLIENT — the fee note (retainer invoice) exactly as
        // retainerBilling's processOutboxEntry now sends it: a law-firm fee
        // note addressed to a CLIENT ("Dear Mr. Emeka Okafor"), itemized
        // rows, Vega branding, and a "Pay Invoice in Portal" CTA deep-linked
        // to the Client Portal login — not "reply with your payment evidence".
        role: "client__fee_note",
        to: args.clientEmail,
        subject: `[E2E ${marker}] Fee Note INV-E2E-0001 from ${firmName}`,
        htmlContent: e2eBannerHtml(marker, stamp) + [
          `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px 20px;">`,
          `<div style="border-bottom:3px solid #1E3A8A;padding-bottom:12px;margin-bottom:20px;">`,
          `<span style="font-size:18px;font-weight:700;color:#0f172a;">${firmName}</span>`,
          `<span style="display:inline-block;margin-left:10px;font-size:11px;font-weight:800;color:#1E3A8A;background:#EFF6FF;padding:3px 10px;border-radius:6px;letter-spacing:1.5px;">VEGA</span>`,
          `</div>`,
          `<p style="color:#1f2937;font-size:15px;line-height:1.7;">Dear Mr. Emeka Okafor,</p>`,
          `<p style="color:#1f2937;font-size:15px;line-height:1.7;">Your fee note for this billing cycle is ready:</p>`,
          `<div style="margin:16px 0;">`,
          `<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #f1f5f9;"><span style="font-size:13px;color:#64748b;font-weight:600;">Fee Note</span><span style="font-size:13px;color:#1e293b;font-weight:700;">INV-E2E-0001</span></div>`,
          `<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #f1f5f9;"><span style="font-size:13px;color:#64748b;font-weight:600;">Covers</span><span style="font-size:13px;color:#1e293b;font-weight:700;">December 2026 retainer services</span></div>`,
          `<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #f1f5f9;"><span style="font-size:13px;color:#64748b;font-weight:600;">Amount Due</span><span style="font-size:13px;color:#1e293b;font-weight:700;">₦750,000</span></div>`,
          `<div style="display:flex;justify-content:space-between;padding:8px 0;"><span style="font-size:13px;color:#64748b;font-weight:600;">Due Date</span><span style="font-size:13px;color:#1e293b;font-weight:700;">31/12/2026</span></div>`,
          `</div>`,
          `<div style="text-align:center;margin:24px 0 8px;">`,
          `<a href="${clientPortalUrl(args.clientEmail)}" style="display:inline-block;background-color:#1E3A8A;color:#ffffff;padding:14px 32px;font-size:15px;font-weight:700;text-decoration:none;border-radius:8px;">Pay Invoice in Portal</a>`,
          `</div>`,
          `<p style="color:#64748b;font-size:12px;line-height:1.6;margin:0 0 8px;">In your Client Portal you can review the itemized fee note, pay securely by card (Paystack) or bank transfer, and upload your payment evidence — the firm confirms receipt directly in the portal.</p>`,
          `<p style="margin:16px 0 0;color:#64748b;font-size:11px;line-height:1.6;border-top:1px solid #e2e8f0;padding-top:12px;">Sent via <span style="font-weight:600;color:#64748b;">Vega</span> on behalf of ${firmName} — built by PracticePro.</p>`,
          `</div>`,
        ].join(""),
      },
      {
        // LANDLORD — the rent-collection notice. Real-world casting (owner
        // spec 2026-12-13): the TENANT pays the rent; the LANDLORD receives
        // the collection confirmation + remittance expectation. Landlords are
        // NOT portal users in this system — so NO portal CTA and NO
        // "Log In": the property manager handles remittance and statements.
        role: "landlord__rent_collection_notice",
        to: args.landlordEmail,
        subject: `[E2E ${marker}] Rent collected — Plot 12, Test Close (December 2026)`,
        htmlContent: e2eBannerHtml(marker, stamp) + buildAutomatedEmailHtml({
          firmId: String(firm.firmId),
          firmName,
          body:
            `Dear Mrs. Adeola Balogun,\n\n` +
            `This is to confirm that rent has been collected on your property at Plot 12, Test Close.\n\n` +
            `Tenant: Ngozi Eze (Unit 7, Block C)\n` +
            `Amount received: ₦450,000\n` +
            `Cycle: December 2026\n` +
            `Receipt No: RCP-E2E-0001\n` +
            `Payment date: ${stamp.slice(0, 10)}\n\n` +
            `The tenancy ledger has been updated. In line with your management agreement, the net remittance (after the agreed management fee) will be paid into your designated account following reconciliation, and your statement is available from your property manager on request.\n\n` +
            `${firmName}`,
          contactKey: null,
          includeUnsubscribe: false,
          portalCta: null,
        }),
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

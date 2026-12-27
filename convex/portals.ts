import { mutation, query, action, internalQuery, internalMutation, internalAction } from "./_generated/server";
import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import { logError } from "./observability";
import { requireFirmUser } from "./authHelpers";
import { requireStaffCaller, requirePortalCaller, resolveCaller, assertSameFirm } from "./callerAuth";
import { withCronReporting } from "./observability";
import { buildAutomatedEmailHtml, portalCtaForMessageType, workspaceLoginUrl, portalLoginUrl, RESIDENT_MESSAGE_TYPES, CLIENT_MESSAGE_TYPES } from "./emailBranding";
// Task 48: Automation Studio rule engine — participant-sent portal
// attachments fire the document_uploaded trigger (see sendPortalMessage).
import { dispatchWorkflowEvent } from "./workflowEvents";
// ROUND B (money truth): ledger booking for proof settlements (H1), amount
// rounding (M5) and registry-validated charge types.
import { makeTxHash } from "./sentry";
import { assertValidChargeType } from "./chargeTypes";
import { roundMoney } from "./moneyUtils";
// V3 contact identity: shared phone matching (local vs E.164 forms).
import { phonesMatch } from "./contactIntegrity";
// V2 FINANCIAL TRUTH: the one outstanding-balance contract (server-computed
// for the portal — the client never recomputes money).
import { invoiceOutstanding, computeClientFinancialSummary } from "./invoiceFinancials";
// ROUND 53 (owner spec 2026-12-06): per-user reminder channel preferences —
// consulted at DELIVERY time (a preference change is honoured even for
// rows already queued).
import { userWhatsAppOptIn, userWhatsAppNumber, userEmailRemindersOn } from "./reminderChannels";
// V3 contact identity (E.164 forms for contact phones).
import { normaliseNgPhone } from "./ngPhone";

// ─── QUERY BOUNDING POLICY (Item 4, perf — 2026-09-12) ────────────────────────
// Every read in this module is BOUNDED. Unbounded `.collect()` calls were
// replaced with calibrated `.take(n)` caps (same array return, capped read):
//   • per-entity streams (messages/tickets/requests/invites/notices): 100–500
//   • per-firm directories (contacts/properties/matters/ledger): 1000–2000
//   • whole-table fallback scans (users/properties by tenant email — dual-
//     field or nested-array matches no index can serve): 2000, commented
// Post-filters that scanned firm rows were moved onto indexes:
//   • users.by_firm_role (compound) — admin lookups
//   • tasks.by_custom_id (existing) — client-visible id lookups
// Caps preserve newest-first reads (order → take). No public function
// signature changed. Sizes live far below these caps today; the caps turn
// unbounded growth into a documented truncation instead of an OOM.

// ─── Portal Access Token Generator ──────────────────────────────────────────
// Generates a UUID v4 token for portal URLs.
// Format: 8-4-4-4-12 hex chars (e.g. "2e71135d-003e-42dd-83ff-9f7988e7c6ac")
// These tokens are used in URLs like /portal/tenant/{token} for identification
// and bookmarkability — NOT for authentication.
// SECURITY: crypto.randomUUID (was Math.random — predictable PRNG; predictable
// portal tokens enabled URL enumeration).
function generatePortalAccessToken(): string {
  return crypto.randomUUID();
}

// ─── ROUND A (C2/C3): portal-caller alias set ──────────────────────────────
// Portal identity is SESSION-derived. These portal endpoints previously
// trusted caller-supplied tenantId/clientId/email strings — anyone who knew
// a resident's email could read their ledger/documents/messages or forge
// tickets/messages under their name. A caller-supplied identity is now
// accepted ONLY when it is one of the caller's own alias keys; otherwise
// reads are rebound to the session identity and writes are rejected.
// Aliases cover every key shape legacy data uses for the same person:
//   • the user's Convex _id (the current model)
//   • the login email / tokenIdentifier (legacy portals keyed on it)
//   • the legacy contact id linked on the user row (`tenantId`)
function portalCallerAliases(caller: any): Set<string> {
  const aliases = new Set<string>();
  if (caller?._id) aliases.add(String(caller._id));
  if (caller?.email) aliases.add(String(caller.email).toLowerCase());
  const token = (caller as any)?.tokenIdentifier;
  if (token) aliases.add(String(token).toLowerCase());
  const legacy = (caller as any)?.tenantId;
  if (legacy) aliases.add(String(legacy));
  return aliases;
}

// ─── ROUND A2: portal-caller aliases extended with the caller's linked
// contact record. Client-portal rows (matters, service requests, client
// messages, invoices) key on the CONTACT id, not the user id — the alias
// set must cover both shapes so identity rebinding preserves legacy data
// while still refusing every foreign id.
// EXPORTED (2026-12-16): the fee module's portal reads (getClientFeesForPortal,
// submitFeePaymentProof) resolve the same contact↔caller binding — one
// implementation, one behaviour.
export async function portalCallerExtendedAliases(
  ctx: any,
  caller: any,
  firmId?: string
): Promise<{ aliases: Set<string>; contact: any | null }> {
  const aliases = portalCallerAliases(caller);
  let contact: any = null;
  const firm = firmId || (caller as any).firmId;
  if (firm) {
    const contacts = await ctx.db
      .query("contacts")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firm))
      .take(2000);
    const email = String((caller as any).email || "").toLowerCase();
    contact = contacts.find((c: any) =>
      String(c.userId || "") === String(caller._id) ||
      (email && String(c.email || "").toLowerCase() === email)
    ) || null;
    if (contact) aliases.add(String(contact._id));
  }
  return { aliases, contact };
}

// ─── Maintenance Tickets ────────────────────────────────────────────────

export const createMaintenanceTicket = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    firmId: v.string(),
    propertyId: v.string(),
    unitId: v.optional(v.string()),
    tenantId: v.optional(v.string()),
    tenantName: v.optional(v.string()),
    subject: v.string(),
    description: v.string(),
    category: v.union(v.literal("plumbing"), v.literal("electrical"), v.literal("structural"), v.literal("other")),
    // NEW: admin-configured type key (from service_request_types). If absent,
    // we fall back to the legacy `category` field for backward compat.
    requestTypeKey: v.optional(v.string()),
    requestTypeLabel: v.optional(v.string()),
    attachments: v.optional(v.array(v.string())), // Convex storage IDs for images/PDFs
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const { attachments, requestTypeKey, requestTypeLabel, sessionToken: _st, ...rest } = args;

    // ── ROUND A (C3): forged-ticket gate ────────────────────────────────
    //    sessionToken was previously destructured into _st and DISCARDED —
    //    anyone could file a ticket into any firm under any tenant name,
    //    each firing admin notifications + FCM. Now: portal-caller auth,
    //    firm binding, and the submitter identity (tenantId) is accepted
    //    only when it is one of the caller's own alias keys (legacy portals
    //    key conversations on the email/contact id — binding preserves
    //    those threads while making forged submissions impossible).
    const ticketCaller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken });
    assertSameFirm(ticketCaller, args.firmId);
    const ticketAliases = portalCallerAliases(ticketCaller);
    if (args.tenantId && !ticketAliases.has(String(args.tenantId))) {
      throw new Error("Not authorized: maintenance tickets can only be filed by the signed-in resident.");
    }
    if (!args.tenantId) (rest as any).tenantId = String(ticketCaller._id);
    (rest as any).tenantName = (ticketCaller as any).name || args.tenantName || "Resident";
    const ticketId = await ctx.db.insert("maintenance_tickets", {
      ...rest,
      requestTypeKey: requestTypeKey ?? undefined,
      requestTypeLabel: requestTypeLabel ?? undefined,
      // Schema uses 'images' field, not 'attachments' — map accordingly
      images: attachments ?? [],
      status: "open",
      priority: "medium",
      createdAt: now,
      updatedAt: now,
    });

    // 2. CRITICAL WIRING — also create a portal_message in the resident's
    //    conversation thread so the practitioner sees it in their unified
    //    inbox. Without this, tickets would disappear into the database and
    //    the practitioner would never know a request was submitted.
    //
    //    ATOMICITY FIX (Phase 3): this block was previously wrapped in a
    //    try/catch that swallowed failures and committed the partial state —
    //    ticket created but invisible (no inbox message, no conversation
    //    link). Convex mutations are all-or-nothing: removing the catch makes
    //    ticket + conversation + message + link commit atomically. On failure
    //    the resident sees the error and can resubmit, instead of the request
    //    silently vanishing into the database.
    let conversationId: string | undefined;
    if (args.tenantId) {
      const conversation = await getOrCreateConversation(ctx, {
        firmId: args.firmId,
        participantId: args.tenantId,
        participantName: args.tenantName,
        participantRole: "Tenant",
        propertyId: args.propertyId,
        unitId: args.unitId,
      });
      conversationId = String(conversation._id);

      const typeLabel = requestTypeLabel || args.category;
      const messageContent = [
        `🔧 New maintenance request — ${typeLabel}`,
        ``,
        `Subject: ${args.subject}`,
        ``,
        `Description:`,
        args.description,
      ].join('\n');

      await ctx.db.insert("portal_messages", {
        firmId: args.firmId,
        conversationId,
        senderId: args.tenantId,
        senderName: args.tenantName,
        senderRole: "Tenant",
        subject: `Maintenance Request: ${args.subject}`,
        content: messageContent,
        attachments: attachments ?? [],
        attachmentNames: [],
        propertyId: args.propertyId,
        unitId: args.unitId,
        status: "unread",
        isRead: false,
        linkedTicketId: String(ticketId),
        requestTypeKey: requestTypeKey ?? undefined,
        requestTypeLabel: requestTypeLabel ?? typeLabel,
        createdAt: now,
        updatedAt: now,
      });

      // Update conversation metadata — bump unread + last message preview
      const existingUnread = (conversation as any).unreadByAdmin || 0;
      await ctx.db.patch(conversation._id, {
        lastMessageAt: now,
        lastMessagePreview: `🔧 Maintenance: ${args.subject}`.substring(0, 80),
        lastMessageBy: "participant",
        unreadByAdmin: existingUnread + 1,
        updatedAt: now,
      });

      // Link the conversation back to the ticket for bi-directional lookup
      await ctx.db.patch(ticketId, { conversationId });
    }

    // 3. Notify all firm admins that a new maintenance ticket was submitted.
    //    This creates an in-app notification (shows in the header bell) AND
    //    schedules an email if the firm has portal_maintenance_ticket enabled.
    //    This was the missing piece — tickets were created but admins were
    //    never alerted, so the notification bell stayed empty.
    try {
      await notifyFirmAdmins(ctx, {
        firmId: args.firmId,
        title: `New maintenance ticket: ${args.subject}`,
        message: `${args.tenantName || 'A resident'} submitted a maintenance request${requestTypeLabel ? ` (${requestTypeLabel})` : ''}: ${args.subject}`,
        type: "portal_maintenance_ticket",
        // BADGE FIX: carry the conversation id so opening the thread in
        // MessagesView can mark THIS notification read (the badge then
        // decrements). Previously link.id was missing → the row could only
        // be cleared by "Mark all read" in the bell.
        link: conversationId
          ? { view: "messaging", initialTab: "inbox", id: conversationId, context: { activeConversationId: conversationId, initialTab: "inbox", selectedInboxId: conversationId } }
          : { view: "messaging", initialTab: "inbox" },
        actorName: args.tenantName,
        actorEmail: undefined,
      });
    } catch (err) {
      await logError(ctx, {
        scope: "messaging", name: "portals:createMaintenanceTicket:notifyAdmins",
        error: err, severity: "warning",
        firmId: args.firmId,
      });
    }

    return ticketId;
  },
});

export const getMaintenanceTicketsByTenant = query({
  args: { tenantId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): this was an unauthenticated tenant read — anyone who
    //    knew a resident's id/email could read their tickets. Portal auth
    //    + ownership binding: the requested tenantId must be one of the
    //    caller's own alias keys.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, userId: args.tenantId });
    if (!portalCallerAliases(caller).has(String(args.tenantId))) {
      throw new Error("Not authorized: you can only view your own maintenance tickets.");
    }
    const tickets = await ctx.db
      .query("maintenance_tickets")
      .withIndex("by_tenant", (q) => q.eq("tenantId", args.tenantId))
      .order("desc")
      .take(500);

    // Also try matching by email in case the tenantId stored is the user's email
    // This handles the case where the invite was created with the email as the tenant ID
    if (tickets.length === 0 && args.tenantId.includes('@')) {
      // The tenantId looks like an email, also search by the user's Convex _id
      const user: any = await ctx.db
        .query("users")
        .withIndex("by_token", (q) => q.eq("tokenIdentifier", args.tenantId.toLowerCase()))
        .first();
      if (user) {
        const byUserId = await ctx.db
          .query("maintenance_tickets")
          .withIndex("by_tenant", (q) => q.eq("tenantId", String(user._id)))
          .order("desc")
          .take(500);
        return byUserId;
      }
    }

    return tickets;
  },
});

export const getMaintenanceTicketsByFirm = query({
  args: { firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): unauthenticated firm-wide read → staff auth + firm
    //    binding (previously any caller could list any firm's tickets).
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    assertSameFirm(auth.user, args.firmId);
    return await ctx.db
      .query("maintenance_tickets")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .order("desc")
      .take(500);
  },
});

/**
 * getTicketById — Fetches a single maintenance ticket by its _id.
 * Used by the MessagesView to display the ticket status bar when a
 * linked ticket conversation is opened.
 */
export const getTicketById = query({
  args: { ticketId: v.id("maintenance_tickets"), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): bare-id read → staff auth + firm binding.
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const ticket = await ctx.db.get(args.ticketId);
    if (!ticket) return null;
    assertSameFirm(auth.user, (ticket as any).firmId);
    return ticket;
  },
});

/**
 * getServiceRequestById — Fetches a single client service request by its _id.
 * Used by the MessagesView to display the ticket status bar when a
 * linked service request conversation is opened.
 */
export const getServiceRequestById = query({
  args: { requestId: v.id("client_service_requests"), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2 sibling): bare-id read → staff auth + firm binding
    //    (same class as getTicketById — fixed in the same stroke).
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const req = await ctx.db.get(args.requestId);
    if (!req) return null;
    assertSameFirm(auth.user, (req as any).firmId);
    return req;
  },
});

// ─── ATRIUM PROGRAMME DEFECT FIXES (2026-12-24, owner defect register) ──────
// D9 — resolution-note enforcement: the staff UIs (MaintenanceQueue +
//      MessagesView) already require/auto-fill a note before resolved/closed;
//      the backend accepted a bare transition. Enforced server-side now.
// D7 — cross-firm assignment: `assignedTo` was patched without validating
//      that the target user exists, is staff (never a portal account) and
//      belongs to the RECORD's firm. Both status mutations + the dedicated
//      assign mutation now validate at the Convex layer.
const RESOLUTION_REQUIRED_STATUSES = new Set(["resolved", "closed"]);
const PORTAL_ASSIGNMENT_ROLES = new Set(["Tenant", "Client"]);

function assertResolutionNotePresent(status: string, resolution: string | undefined, label: "ticket" | "service request"): void {
  if (!RESOLUTION_REQUIRED_STATUSES.has(status)) return;
  if (String(resolution ?? "").trim().length === 0) {
    throw new Error(
      `Validation failed: a resolution note is required when marking this ${label} "${status}" — ` +
      "missing resolution details. Add a short resolution note (it is shown to the requester).",
    );
  }
}

/**
 * D7 assignee validation (shared by updateMaintenanceTicketStatus,
 * updateClientServiceRequestStatus and assignTicketToTeamMember):
 * the assignee must resolve to a real users row, must be a staff identity
 * (never a Tenant/Client portal account), and must belong to the RECORD's
 * firm — not merely the caller's primary firm (a joined-firm caller must
 * not pull an assignee from one of their OTHER firms onto this record).
 * Cross-firm attempts are recorded as security events.
 */
async function assertValidAssignee(ctx: any, assignedTo: string | undefined | null, recordFirmId: string): Promise<void> {
  if (!assignedTo) return;
  const assignee: any = await ctx.db.get(assignedTo as any).catch(() => null);
  if (!assignee) {
    throw new Error("Validation failed: the assigned user does not exist (unknown assignedTo id).");
  }
  if (PORTAL_ASSIGNMENT_ROLES.has(String(assignee.role || ""))) {
    throw new Error("Validation failed: a portal account (resident/client) cannot be assigned a staff ticket.");
  }
  const recordFirm = String(recordFirmId || "");
  const assigneeFirm = String((assignee as any).firmId || "");
  const joined: string[] = (assignee as any).joinedFirmIds || [];
  if (!recordFirm || (assigneeFirm !== recordFirm && !joined.includes(recordFirm))) {
    try {
      await ctx.db.insert("securityEvents", {
        eventType: "cross_firm_assignment_attempt",
        details: `assignment target ${String(assignee._id)} (firm ${assigneeFirm || "none"}) is not authorised for record firm ${recordFirm}`,
        timestamp: Date.now(),
      });
    } catch {}
    throw new Error("Not authorized: the assignee belongs to a different firm than this ticket.");
  }
}

export const updateMaintenanceTicketStatus = mutation({
  args: {
    ticketId: v.id("maintenance_tickets"),
    sessionToken: v.optional(v.string()),
    status: v.union(v.literal("open"), v.literal("in_progress"), v.literal("resolved"), v.literal("closed")),
    resolution: v.optional(v.string()),
    assignedTo: v.optional(v.string()),
    priority: v.optional(v.union(v.literal("low"), v.literal("medium"), v.literal("high"), v.literal("urgent"))),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ── ROUND A (C4): UNCONDITIONAL staff auth. Previously auth ran only
    //    `if (args.userEmail)` — the legit staff UI passed an email WITHOUT
    //    a bearer (so in-app approval ALWAYS failed), while an anonymous
    //    caller that omitted the email sailed through and patched any
    //    firm's ticket. Mirrors the updateClientServiceRequestStatus
    //    retrofit (requireStaffCaller + assertSameFirm).
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const ticket = await ctx.db.get(args.ticketId);
    if (!ticket) {
      throw new Error("Maintenance ticket not found.");
    }
    const joinedFirms: string[] = (caller as any).joinedFirmIds || [];
    const ticketFirm = String((ticket as any).firmId || "");
    if (String((caller as any).firmId || "") !== ticketFirm && !joinedFirms.includes(ticketFirm)) {
      try {
        await ctx.db.insert("securityEvents", {
          eventType: "cross_firm_access_attempt",
          details: `updateMaintenanceTicketStatus: caller (firm ${caller.firmId}) attempted to update ticket ${args.ticketId} owned by firm ${ticketFirm}`,
          timestamp: Date.now(),
        });
      } catch {}
      throw new Error("Not authorized: ticket belongs to a different firm.");
    }
    // ── D9 (2026-12-24): server-side resolution-note enforcement. The staff
    //    UIs already require a note for resolved/closed; a direct API caller
    //    previously could close a ticket without one.
    assertResolutionNotePresent(args.status, args.resolution, "ticket");
    // ── D7 (2026-12-24): the assignee must be a real staff member of the
    //    TICKET's firm — cross-firm and portal-account assignments rejected.
    await assertValidAssignee(ctx, args.assignedTo, ticketFirm);
    // userEmail is the CALLER's auth hint — it is not a column on
    // maintenance_tickets and must never reach the patch (the client-request
    // sibling has always deleted it; this path missed the delete).
    const { ticketId, sessionToken: _st, userEmail: _ue, ...updates } = args;
    await ctx.db.patch(ticketId, { ...updates, updatedAt: Date.now() });

    // ── §9.3 (post-polish round 2026-12-16): the resident hears about EVERY
    // status change, not only the ones that carry a resolution. Previously
    // marking a ticket "In Progress" posted nothing — the update never
    // reached its recipient until they happened to open the portal.
    {
      const ticket: any = await ctx.db.get(ticketId);
      if (ticket?.conversationId) {
        const now = Date.now();
        await ctx.db.insert("portal_messages", {
          firmId: ticket.firmId,
          conversationId: ticket.conversationId,
          senderId: updates.assignedTo || "admin",
          senderName: "Property Manager",
          senderRole: "Admin",
          subject: `Update: ${ticket.subject}`,
          content: `Your maintenance request status is now "${String(updates.status).replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}".${updates.resolution ? `\n\nResolution: ${updates.resolution}` : ""}`,
          attachments: [],
          attachmentNames: [],
          propertyId: ticket.propertyId,
          unitId: ticket.unitId,
          status: "read",
          isRead: false,
          linkedTicketId: String(ticketId),
          requestTypeKey: ticket.requestTypeKey,
          requestTypeLabel: ticket.requestTypeLabel || ticket.category,
          createdAt: now,
          updatedAt: now,
        });
        const conv: any = await ctx.db.get(ticket.conversationId as any);
        if (conv) {
          await ctx.db.patch(conv._id, {
            lastMessageAt: now,
            lastMessagePreview: `✅ Update: ${ticket.subject}`.substring(0, 80),
            lastMessageBy: "admin",
            unreadByParticipant: (conv.unreadByParticipant || 0) + 1,
            updatedAt: now,
          });
        }

        // ─── Email notification to resident on maintenance status update ──
        // Van Clief principle: "the structure IS the orchestration" —
        // if we have the ticket + the resident's email, send a notification.
        // Previously: only in-app notification was created. Residents who
        // don't check the portal regularly would miss status updates.
        if (ticket.tenantEmail) {
          try {
            // 2026-12-13 (owner spec): resident-facing email carries a
            // "Go to Portal" CTA deep-linked to the Resident Portal login
            // with the tenant's email prefilled — never a bare "log in to
            // your portal" paragraph with no link.
            ctx.scheduler.runAfter(0, internal.communications.sendEmailCore as any, {
              to: ticket.tenantEmail,
              toName: ticket.tenantName || undefined,
              subject: `Maintenance Update: ${ticket.subject}`,
              htmlContent: `
                <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px 20px;">
                  <h2 style="color:#0f766e;margin:0 0 16px;font-size:18px;">Maintenance Request Update</h2>
                  <p style="color:#1f2937;font-size:15px;line-height:1.7;">Hello ${ticket.tenantName || 'Resident'},</p>
                  <p style="color:#1f2937;font-size:15px;line-height:1.7;">Your maintenance request "<strong>${ticket.subject}</strong>" has been updated:</p>
                  <p style="color:#1f2937;font-size:15px;line-height:1.7;"><strong>Status:</strong> ${String(updates.status).replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}${updates.resolution ? `<br/><strong>Resolution:</strong> ${updates.resolution}` : ""}</p>
                  <div style="text-align:center;margin:24px 0 8px;">
                    <a href="${portalLoginUrl('tenant', ticket.tenantEmail)}" style="display:inline-block;background-color:#0f766e;color:#ffffff;padding:14px 32px;font-size:15px;font-weight:700;text-decoration:none;border-radius:8px;">Go to Portal</a>
                  </div>
                  <p style="color:#64748b;font-size:12px;line-height:1.6;margin:0 0 8px;">You can view the full conversation, reply and add photos right inside your Residents' Portal.</p>
                  <p style="color:#94a3b8;font-size:11px;line-height:1.6;margin-top:20px;">PracticePro Systems Limited — Lagos, Nigeria</p>
                </div>
              `,
              firmId: ticket.firmId || 'system',
              recordLog: true,
            });
          } catch (emailErr: any) {
            console.warn('[updateMaintenanceTicketStatus] Email to resident failed:', emailErr?.message);
          }
        }

        // ─── 2026-09-14 round 2: REAL FCM PUSH to the resident ─────────
        // "improve messages that are maintenance ... in terms of the app
        // users and their residents": the resident only learned about a
        // status change via email or by opening the app. Push the update
        // to their device instantly — tasks channel (it's their request's
        // status), one tray row per ticket thread, status + resolution as
        // the lock-screen preview. Fire-and-forget: a push failure must
        // never fail the status update.
        try {
          const tenantId = ticket.tenantId
            || (conv ? (conv.participantId ? String(conv.participantId) : null) : null);
          if (tenantId) {
            const statusLabel = String(updates.status).replace(/_/g, " ");
            const pushBody = updates.resolution
              ? `Status: ${statusLabel}. ${updates.resolution}`
              : `Your maintenance request is now ${statusLabel}.`;
            await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
              userIds: [String(tenantId)],
              title: `Maintenance Update: ${ticket.subject}`.slice(0, 60),
              body: pushBody,
              data: {
                type: "portal_maintenance_ticket",
                view: "messaging",
                conversationId: String(ticket.conversationId || ""),
                initialTab: "inbox",
              },
              channelId: "practicepro-tasks",
              tag: ticket.conversationId ? `conversation:${String(ticket.conversationId)}` : undefined,
            });
          }
        } catch (pushErr: any) {
          await logError(ctx, {
            scope: "messaging", name: "portals:updateMaintenanceTicketStatus:pushToResident",
            error: pushErr, severity: "warning",
            context: { ticketId, status: updates.status },
          });
        }
      }
    }
  },
});

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * Four gated orphans removed (this record covers completePortalTask, getPendingScheduledMessages, markPortalMessageRead, getPortalAccessToken): Round A / Round 8 retrofits, all with zero product callers — the live portal surface completes tasks, reads and marks messages, and issues access tokens through the wired paths.
 */

/**
 * cancelMaintenanceTicket — Allows a portal user (tenant) to cancel their
 * own maintenance ticket. Sets status to "cancelled" + stores the reason.
 * Posts a portal_message to the linked conversation so the admin is notified.
 */
export const cancelMaintenanceTicket = mutation({
  args: {
    ticketId: v.id("maintenance_tickets"),
    cancellationNote: v.string(),
    cancelledBy: v.string(), // userId
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    // ── ROUND A (C3): cancelledBy was caller-supplied and trusted — anyone
    //    could cancel any ticket by passing the submitter's id. Now: portal
    //    auth, and BOTH the recorded canceller and the ticket's tenantId
    //    must be the caller's own alias keys.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, userId: args.cancelledBy });
    const aliases = portalCallerAliases(caller);
    if (!aliases.has(String(args.cancelledBy))) {
      throw new Error("Not authorized: you can only cancel your own tickets.");
    }
    const ticket: any = await ctx.db.get(args.ticketId);
    if (!ticket) throw new Error("Ticket not found");
    if (ticket.tenantId && !aliases.has(String(ticket.tenantId))) {
      throw new Error("Not authorized: you can only cancel your own tickets.");
    }
    // Only the ticket's original submitter can cancel it
    if (ticket.tenantId && ticket.tenantId !== args.cancelledBy) {
      throw new Error("Only the original submitter can cancel this ticket");
    }
    await ctx.db.patch(args.ticketId, {
      status: "cancelled",
      cancellationNote: args.cancellationNote,
      cancelledAt: now,
      updatedAt: now,
    });

    // Post a message to the linked conversation so the admin sees the cancellation
    if (ticket.conversationId) {
      try {
        await ctx.db.insert("portal_messages", {
          firmId: ticket.firmId,
          conversationId: ticket.conversationId,
          senderId: args.cancelledBy,
          senderName: ticket.tenantName || "Resident",
          senderRole: "Tenant",
          subject: `Cancelled: ${ticket.subject}`,
          content: `🔧 This maintenance ticket has been cancelled.\n\nReason: ${args.cancellationNote}`,
          attachments: [],
          attachmentNames: [],
          propertyId: ticket.propertyId,
          unitId: ticket.unitId,
          status: "unread",
          isRead: false,
          linkedTicketId: String(args.ticketId),
          requestTypeKey: ticket.requestTypeKey,
          requestTypeLabel: ticket.requestTypeLabel || ticket.category,
          createdAt: now,
          updatedAt: now,
        });
        const conv: any = await ctx.db.get(ticket.conversationId as any);
        if (conv) {
          await ctx.db.patch(conv._id, {
            lastMessageAt: now,
            lastMessagePreview: `🚫 Cancelled: ${ticket.subject}`.substring(0, 80),
            lastMessageBy: "participant",
            unreadByAdmin: (conv.unreadByAdmin || 0) + 1,
            updatedAt: now,
          });
        }
      } catch (err) {
        console.warn("[cancelMaintenanceTicket] conversation message failed:", (err as any)?.message);
      }
    }

    return { success: true };
  },
});

/**
 * cancelClientServiceRequest — Allows a portal user (client) to cancel their
 * own service request. Sets status to "cancelled" + stores the reason.
 * Posts a portal_message to the linked conversation so the admin is notified.
 */
export const cancelClientServiceRequest = mutation({
  args: {
    requestId: v.id("client_service_requests"),
    cancellationNote: v.string(),
    cancelledBy: v.string(), // userId
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    // ── ROUND A (C3 sibling): same forged-canceller hole as
    //    cancelMaintenanceTicket — fixed in the same stroke.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, userId: args.cancelledBy });
    const aliases = portalCallerAliases(caller);
    if (!aliases.has(String(args.cancelledBy))) {
      throw new Error("Not authorized: you can only cancel your own requests.");
    }
    const req: any = await ctx.db.get(args.requestId);
    if (!req) throw new Error("Service request not found");
    if (req.clientId && !aliases.has(String(req.clientId))) {
      throw new Error("Not authorized: you can only cancel your own requests.");
    }
    if (req.clientId && req.clientId !== args.cancelledBy) {
      throw new Error("Only the original submitter can cancel this request");
    }
    await ctx.db.patch(args.requestId, {
      status: "cancelled",
      cancellationNote: args.cancellationNote,
      cancelledAt: now,
      updatedAt: now,
    });

    if (req.conversationId) {
      try {
        await ctx.db.insert("portal_messages", {
          firmId: req.firmId,
          conversationId: req.conversationId,
          senderId: args.cancelledBy,
          senderName: req.clientName || "Client",
          senderRole: "Client",
          subject: `Cancelled: ${req.subject}`,
          content: `📋 This service request has been cancelled.\n\nReason: ${args.cancellationNote}`,
          attachments: [],
          attachmentNames: [],
          matterId: req.matterId,
          status: "unread",
          isRead: false,
          linkedRequestId: String(args.requestId),
          requestTypeKey: req.requestTypeKey,
          requestTypeLabel: req.requestTypeLabel,
          createdAt: now,
          updatedAt: now,
        });
        const conv: any = await ctx.db.get(req.conversationId as any);
        if (conv) {
          await ctx.db.patch(conv._id, {
            lastMessageAt: now,
            lastMessagePreview: `🚫 Cancelled: ${req.subject}`.substring(0, 80),
            lastMessageBy: "participant",
            unreadByAdmin: (conv.unreadByAdmin || 0) + 1,
            updatedAt: now,
          });
        }
      } catch (err) {
        console.warn("[cancelClientServiceRequest] conversation message failed:", (err as any)?.message);
      }
    }

    return { success: true };
  },
});

/**
 * assignTicketToTeamMember — Delegates a maintenance ticket or service
 * request to a specific team member. Posts a portal_message to the
 * linked conversation so the portal user is notified that their request
 * has been assigned.
 */
export const assignTicketToTeamMember = mutation({
  args: {
    requestKind: v.union(v.literal("maintenance"), v.literal("client_service")),
    requestId: v.string(),
    assignedToUserId: v.string(),
    assignedToName: v.optional(v.string()),
    assignedBy: v.string(),
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ─── ROUND A2: this was an UNAUTHENTICATED staff write — anyone could
    //    reassign any ticket and post a message as "Admin". Staff auth +
    //    the record's own firm binding + the assigner bound to the session.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const now = Date.now();
    const table = args.requestKind === "maintenance" ? "maintenance_tickets" : "client_service_requests";
    const record: any = await ctx.db.get(args.requestId as any);
    if (!record) throw new Error("Ticket/request not found");
    assertSameFirm(caller, (record as any).firmId ?? args.firmId);
    // The assigner is always the session caller (audit trail cannot be forged).
    const assignedBy = String(caller._id);
    // ── D7 (2026-12-24): the OLD check compared the assignee against the
    //    CALLER's primary firm and silently passed unresolvable ids and
    //    portal accounts. The record's own firm is the binding scope: the
    //    assignee must be a real staff member of THE RECORD's firm.
    await assertValidAssignee(ctx, args.assignedToUserId, String((record as any).firmId ?? args.firmId));

    await ctx.db.patch(args.requestId as any, {
      assignedTo: args.assignedToUserId,
      status: record.status === "open" ? "in_progress" : record.status,
      updatedAt: now,
    } as any);

    // ─── Auto-create a task for the assigned teammate ──────────────────
    // When a ticket is delegated, a task is created in the teammate's task
    // list so they can track and manage it from their workspace.
    try {
      const ticketLabel = args.requestKind === "maintenance" ? "Maintenance Ticket" : "Service Request";
      const typeLabel = record.requestTypeLabel || record.category || ticketLabel;
      await ctx.db.insert("tasks", {
        firmId: args.firmId,
        title: `${typeLabel}: ${record.subject}`,
        description: `Assigned from conversation. ${record.description || ''}`.substring(0, 500),
        status: "todo",
        priority: record.priority || "medium",
        assignedUsers: [args.assignedToUserId],
        creatorId: assignedBy,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    } catch (taskErr) {
      console.warn("[assignTicketToTeamMember] Task creation failed:", (taskErr as any)?.message);
    }

    // Post a message to the linked conversation
    if (record.conversationId) {
      try {
        const messageContent = `👤 This ${args.requestKind === "maintenance" ? "maintenance ticket" : "service request"} has been assigned to ${args.assignedToName || "a team member"} and is now being processed.`;
        await ctx.db.insert("portal_messages", {
          firmId: args.firmId,
          conversationId: record.conversationId,
          senderId: assignedBy,
          senderName: "Admin",
          senderRole: "Admin",
          subject: `Assigned: ${record.subject}`,
          content: messageContent,
          attachments: [],
          attachmentNames: [],
          propertyId: record.propertyId,
          unitId: record.unitId,
          matterId: record.matterId,
          status: "read",
          isRead: false,
          linkedTicketId: args.requestKind === "maintenance" ? args.requestId : undefined,
          linkedRequestId: args.requestKind === "client_service" ? args.requestId : undefined,
          requestTypeKey: record.requestTypeKey,
          requestTypeLabel: record.requestTypeLabel || record.category,
          createdAt: now,
          updatedAt: now,
        });
        const conv: any = await ctx.db.get(record.conversationId as any);
        if (conv) {
          await ctx.db.patch(conv._id, {
            lastMessageAt: now,
            lastMessagePreview: `👤 Assigned to ${args.assignedToName || "team member"}`.substring(0, 80),
            lastMessageBy: "admin",
            unreadByParticipant: (conv.unreadByParticipant || 0) + 1,
            updatedAt: now,
          });
        }
      } catch (err) {
        console.warn("[assignTicketToTeamMember] conversation message failed:", (err as any)?.message);
      }
    }

    return { success: true };
  },
});

// ─── Service Request Types (admin-configurable catalog) ──────────────────
// Each firm defines its own menu of request types shown in the portal
// (e.g., "Plumbing", "Electrical", "Document Review", "Meeting Request").

const DEFAULT_RESIDENT_TYPES = [
  { key: "plumbing",      label: "Plumbing",             category: "maintenance",     icon: "🔧", defaultPriority: "medium" },
  { key: "electrical",    label: "Electrical",           category: "maintenance",     icon: "⚡", defaultPriority: "medium" },
  { key: "structural",    label: "Structural / Roof",    category: "maintenance",     icon: "🏗️", defaultPriority: "medium" },
  { key: "hvac",          label: "AC / Cooling",         category: "maintenance",     icon: "❄️", defaultPriority: "medium" },
  { key: "appliance",     label: "Appliance Repair",     category: "maintenance",     icon: "🔌", defaultPriority: "low" },
  { key: "pest_control",  label: "Pest Control",         category: "maintenance",     icon: "🐜", defaultPriority: "low" },
  { key: "cleaning",      label: "Cleaning",             category: "maintenance",     icon: "🧹", defaultPriority: "low" },
  { key: "security",      label: "Security / Locks",     category: "maintenance",     icon: "🔐", defaultPriority: "high" },
  { key: "access",        label: "Access / Keys",        category: "administrative",  icon: "🔑", defaultPriority: "medium" },
  { key: "billing_query", label: "Billing Inquiry",      category: "billing",         icon: "💳", defaultPriority: "medium" },
  { key: "other",         label: "Other",                category: "other",           icon: "📝", defaultPriority: "low" },
];

export const CLIENT_PORTAL_DEFAULT_TYPES = [
  { key: "document_review",     label: "Document Review",                 category: "legal",          icon: "📄", defaultPriority: "medium" },
  { key: "schedule_meeting",    label: "Schedule a Meeting",              category: "administrative", icon: "📅", defaultPriority: "medium" },
  { key: "case_status_update",  label: "Case Status Update",              category: "legal",          icon: "📈", defaultPriority: "low"    },
  { key: "billing_inquiry",     label: "Billing Inquiry",                 category: "billing",        icon: "🧾", defaultPriority: "medium" },
  { key: "new_instruction",    label: "New Instruction",                 category: "legal",          icon: "✍️", defaultPriority: "high"   },
  { key: "complaint",           label: "Complaint",                       category: "other",          icon: "⚠️", defaultPriority: "high"   },
  { key: "feedback",            label: "Feedback",                        category: "other",          icon: "💬", defaultPriority: "low"    },
  { key: "court_date_reminder", label: "Court Date / Hearing Reminder",   category: "legal",          icon: "⏰", defaultPriority: "urgent" },
  { key: "document_signing",    label: "Document Signing / Execution",  category: "legal",          icon: "🖊️", defaultPriority: "high"   },
  { key: "payment_reminder",    label: "Payment / Retainer Reminder",    category: "billing",        icon: "💳", defaultPriority: "high"   },
  { key: "other",               label: "Other",                           category: "other",          icon: "📁", defaultPriority: "medium" },
];

/**
 * getServiceRequestTypes — Returns the firm's active service request types
 * for a given portal. If the firm has not configured any types yet, seeds
 * the defaults on first call so the portal is never empty.
 */
export const getServiceRequestTypes = query({
  args: {
    firmId: v.string(),
    portalType: v.union(v.literal("resident"), v.literal("client")),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ─── ROUND A2: firm-scoped catalog read → authenticated caller (portal
    //    or staff — both surfaces render it post-login) + firm binding.
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const types = await ctx.db
      .query("service_request_types")
      .withIndex("by_firm_portal", (q) =>
        q.eq("firmId", args.firmId).eq("portalType", args.portalType)
      )
      .take(500);

    // First-time fallback: return defaults so the portal works immediately.
    // We don't write here (queries must be pure) — the admin UI will persist
    // them on first edit, or the createMaintenanceTicket path can seed them.
    if (types.length === 0) {
      const defaults = args.portalType === "resident" ? DEFAULT_RESIDENT_TYPES : CLIENT_PORTAL_DEFAULT_TYPES;
      return defaults.map((t, i) => ({
        _id: `default_${t.key}`,
        firmId: args.firmId,
        portalType: args.portalType,
        key: t.key,
        label: t.label,
        category: t.category,
        icon: t.icon,
        defaultPriority: t.defaultPriority,
        isActive: true,
        sortOrder: i,
        isDefault: true,
      }));
    }

    return types
      .filter((t: any) => t.isActive)
      .sort((a: any, b: any) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  },
});

/**
 * getAllServiceRequestTypes — Like getServiceRequestTypes but includes
 * INACTIVE types too. Used by the admin config UI so the admin can see
 * and re-enable disabled types.
 */
export const getAllServiceRequestTypes = query({
  args: {
    firmId: v.string(),
    portalType: v.union(v.literal("resident"), v.literal("client")),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ─── ROUND A2: admin config read (includes disabled types) → staff
    //    auth + firm binding.
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
    const types = await ctx.db
      .query("service_request_types")
      .withIndex("by_firm_portal", (q) =>
        q.eq("firmId", args.firmId).eq("portalType", args.portalType)
      )
      .take(500);

    if (types.length === 0) {
      const defaults = args.portalType === "resident" ? DEFAULT_RESIDENT_TYPES : CLIENT_PORTAL_DEFAULT_TYPES;
      return defaults.map((t, i) => ({
        _id: `default_${t.key}`,
        firmId: args.firmId,
        portalType: args.portalType,
        key: t.key,
        label: t.label,
        category: t.category,
        icon: t.icon,
        defaultPriority: t.defaultPriority,
        isActive: true,
        sortOrder: i,
        isDefault: true,
      }));
    }

    return types.sort((a: any, b: any) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  },
});

/**
 * seedDefaultServiceRequestTypes — One-time seeding mutation. Called by the
 * admin UI when the admin opens the Service Request Types config for the
 * first time. Inserts the default catalog so the admin has a starting point
 * to edit/disable/reorder.
 */
export const seedDefaultServiceRequestTypes = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    portalType: v.union(v.literal("resident"), v.literal("client")),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: firmId was trusted — any caller could seed
    // rows into another firm's config.
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
    const existing = await ctx.db
      .query("service_request_types")
      .withIndex("by_firm_portal", (q) =>
        q.eq("firmId", args.firmId).eq("portalType", args.portalType)
      )
      .first();
    if (existing) return; // already seeded

    const defaults = args.portalType === "resident" ? DEFAULT_RESIDENT_TYPES : CLIENT_PORTAL_DEFAULT_TYPES;
    const now = Date.now();
    for (let i = 0; i < defaults.length; i++) {
      const t = defaults[i];
      await ctx.db.insert("service_request_types", {
        firmId: args.firmId,
        portalType: args.portalType,
        key: t.key,
        label: t.label,
        category: t.category,
        icon: t.icon,
        defaultPriority: t.defaultPriority as any,
        isActive: true,
        sortOrder: i,
        createdAt: now,
        updatedAt: now,
      });
    }
  },
});

export const createServiceRequestType = mutation({
  args: {
    firmId: v.string(),
    portalType: v.union(v.literal("resident"), v.literal("client")),
    key: v.string(),
    label: v.string(),
    description: v.optional(v.string()),
    category: v.optional(v.string()),
    defaultPriority: v.optional(v.union(v.literal("low"), v.literal("medium"), v.literal("high"), v.literal("urgent"))),
    icon: v.optional(v.string()),
    // When true (default), auto-creates a notice board entry highlighting
    // the new service type to portal users. Set to false to skip.
    announceToPortal: v.optional(v.boolean()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ─── ROUND A2: admin catalog write (also posts a pinned notice) →
    //    staff auth + firm binding.
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
    const now = Date.now();
    // Compute next sortOrder
    const existing = await ctx.db
      .query("service_request_types")
      .withIndex("by_firm_portal", (q) =>
        q.eq("firmId", args.firmId).eq("portalType", args.portalType)
      )
      .take(500);
    const sortOrder = existing.length;
    const typeId = await ctx.db.insert("service_request_types", {
      firmId: args.firmId,
      portalType: args.portalType,
      key: args.key,
      label: args.label,
      description: args.description,
      category: args.category,
      defaultPriority: args.defaultPriority,
      icon: args.icon,
      isActive: true,
      sortOrder,
      createdAt: now,
      updatedAt: now,
    });

    // Auto-create a notice board entry so portal users are gently notified
    // that a new service type is available. The notice is pinned for 7 days
    // so it surfaces at the top of the portal's notice board.
    if (args.announceToPortal !== false) {
      try {
        const portalLabel = args.portalType === "resident" ? "Residents' Portal" : "Client Portal";
        await ctx.db.insert("portal_notices", {
          firmId: args.firmId,
          authorId: "system",
          authorName: "PracticePro",
          title: `New service available: ${args.label}`,
          body: `A new request type "${args.label}" has been added to the ${portalLabel}. You can now submit requests of this type from your portal.${args.description ? `\n\n${args.description}` : ''}`,
          priority: "normal",
          isPinned: true,
          status: "active",
          expiresAt: now + 7 * 24 * 60 * 60 * 1000, // 7 days
          createdAt: now,
          updatedAt: now,
        });
      } catch (e) {
        console.warn("[createServiceRequestType] Notice board announcement failed:", (e as any)?.message);
      }
    }

    return typeId;
  },
});

export const updateServiceRequestType = mutation({
  args: {
    typeId: v.id("service_request_types"),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    label: v.optional(v.string()),
    description: v.optional(v.string()),
    category: v.optional(v.string()),
    defaultPriority: v.optional(v.union(v.literal("low"), v.literal("medium"), v.literal("high"), v.literal("urgent"))),
    icon: v.optional(v.string()),
    isActive: v.optional(v.boolean()),
    sortOrder: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: bare-id patch — verify caller owns the type.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const type = await ctx.db.get(args.typeId);
    if (!type) throw new Error("Service request type not found");
    assertSameFirm(caller, type.firmId as any);
    const { typeId, sessionToken: _st, ...updates } = args;
    // Strip undefined values so we don't accidentally overwrite with undefined
    const cleanUpdates: any = { updatedAt: Date.now() };
    for (const [k, v] of Object.entries(updates)) {
      if (v !== undefined && k !== "userEmail") cleanUpdates[k] = v;
    }
    await ctx.db.patch(typeId, cleanUpdates);
  },
});

export const deleteServiceRequestType = mutation({
  args: { sessionToken: v.optional(v.string()), typeId: v.id("service_request_types"), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: bare-id delete — verify caller owns the type.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const type = await ctx.db.get(args.typeId);
    if (!type) throw new Error("Service request type not found");
    assertSameFirm(caller, type.firmId as any);
    await ctx.db.delete(args.typeId);
  },
});

// ─── Client Service Requests (Vega / legal portal) ───────────────────────

export const createClientServiceRequest = mutation({
  args: {
    firmId: v.string(),
    clientId: v.optional(v.string()),
    clientName: v.optional(v.string()),
    clientEmail: v.optional(v.string()),
    matterId: v.optional(v.string()),
    requestTypeKey: v.string(),
    requestTypeLabel: v.string(),
    subject: v.string(),
    description: v.string(),
    attachments: v.optional(v.array(v.string())),
    attachmentNames: v.optional(v.array(v.string())),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();

    // ── ROUND A (C3): this mutation had NO auth args at all — anyone could
    //    forge service requests into any firm under any client name.
    //    Portal auth + firm binding + submitter-alias binding (same as
    //    createMaintenanceTicket).
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.clientEmail });
    assertSameFirm(caller, args.firmId);
    const aliases = portalCallerAliases(caller);
    if (args.clientId && !aliases.has(String(args.clientId))) {
      throw new Error("Not authorized: service requests can only be filed by the signed-in client.");
    }
    if (!args.clientId) args.clientId = String(caller._id);
    args.clientName = (caller as any).name || args.clientName || "Client";
    args.clientEmail = String((caller as any).email || args.clientEmail || "").toLowerCase();

    // 1. Insert the client_service_requests row
    const requestId = await ctx.db.insert("client_service_requests", {
      firmId: args.firmId,
      clientId: args.clientId,
      clientName: args.clientName,
      clientEmail: args.clientEmail,
      matterId: args.matterId,
      requestTypeKey: args.requestTypeKey,
      requestTypeLabel: args.requestTypeLabel,
      subject: args.subject,
      description: args.description,
      status: "open",
      priority: "medium",
      attachments: args.attachments ?? [],
      createdAt: now,
      updatedAt: now,
    });

    // 2. CRITICAL WIRING — also create a portal_message in the client's
    //    conversation so the practitioner sees it in their unified inbox.
    let serviceRequestConversationId: string | undefined;
    if (args.clientId) {
      try {
        const conversation = await getOrCreateConversation(ctx, {
          firmId: args.firmId,
          participantId: args.clientId,
          participantName: args.clientName,
          participantEmail: args.clientEmail,
          participantRole: "Client",
          matterId: args.matterId,
        });
        const conversationId = String(conversation._id);
        serviceRequestConversationId = conversationId;

        const messageContent = [
          `📋 New service request — ${args.requestTypeLabel}`,
          ``,
          `Subject: ${args.subject}`,
          ``,
          `Details:`,
          args.description,
        ].join('\n');

        await ctx.db.insert("portal_messages", {
          firmId: args.firmId,
          conversationId,
          senderId: args.clientId,
          senderName: args.clientName,
          senderEmail: args.clientEmail,
          senderRole: "Client",
          subject: `Service Request: ${args.subject}`,
          content: messageContent,
          attachments: args.attachments ?? [],
          attachmentNames: args.attachmentNames ?? [],
          matterId: args.matterId,
          status: "unread",
          isRead: false,
          linkedRequestId: String(requestId),
          requestTypeKey: args.requestTypeKey,
          requestTypeLabel: args.requestTypeLabel,
          createdAt: now,
          updatedAt: now,
        });

        const existingUnread = (conversation as any).unreadByAdmin || 0;
        await ctx.db.patch(conversation._id, {
          lastMessageAt: now,
          lastMessagePreview: `📋 ${args.requestTypeLabel}: ${args.subject}`.substring(0, 80),
          lastMessageBy: "participant",
          unreadByAdmin: existingUnread + 1,
          updatedAt: now,
        });

        // Link the conversation back to the request
        await ctx.db.patch(requestId, { conversationId });
      } catch (err) {
        console.error("[createClientServiceRequest] conversation wiring failed:", err);
      }
    }

    // 3. Notify all firm admins that a new client service request was submitted.
    //    Creates in-app notification (header bell) + email if enabled.
    try {
      await notifyFirmAdmins(ctx, {
        firmId: args.firmId,
        title: `New service request: ${args.subject}`,
        message: `${args.clientName || 'A client'} submitted a service request (${args.requestTypeLabel}): ${args.subject}`,
        type: "portal_service_request",
        // BADGE FIX: conversation link (see portal_maintenance_ticket note).
        link: serviceRequestConversationId
          ? { view: "messaging", initialTab: "inbox", id: serviceRequestConversationId, context: { activeConversationId: serviceRequestConversationId, initialTab: "inbox", selectedInboxId: serviceRequestConversationId } }
          : { view: "messaging", initialTab: "inbox" },
        actorName: args.clientName,
        actorEmail: args.clientEmail,
      });
    } catch (err) {
      await logError(ctx, {
        scope: "messaging", name: "portals:createClientServiceRequest:notifyAdmins",
        error: err, severity: "warning",
        firmId: args.firmId,
      });
    }

    return requestId;
  },
});

export const getClientServiceRequestsByClient = query({
  args: { clientId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: unauthenticated client read (bare clientId) → portal
    //    auth + identity rebinding: a foreign clientId is replaced with
    //    the caller's own, so only the caller's requests can ever return.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const { aliases, contact } = await portalCallerExtendedAliases(ctx, caller);
    if (!aliases.has(String(args.clientId))) args.clientId = contact ? String(contact._id) : String(caller._id);
    return await ctx.db
      .query("client_service_requests")
      .withIndex("by_client", (q) => q.eq("clientId", args.clientId))
      .order("desc")
      .take(500);
  },
});

// ─── ROUND A2: DELETED `getClientServiceRequestsByFirm` — zero callers anywhere in the
//    repository and no authentication (Round 8 precedent: dead +
//    unauthenticated exports are removed, not kept). Was: firm-wide client request read (duplicate of the staff-gated getServiceRequestsByFirm path).

export const updateClientServiceRequestStatus = mutation({
  args: {
    requestId: v.id("client_service_requests"),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    status: v.union(v.literal("open"), v.literal("in_progress"), v.literal("resolved"), v.literal("closed")),
    resolution: v.optional(v.string()),
    assignedTo: v.optional(v.string()),
    priority: v.optional(v.union(v.literal("low"), v.literal("medium"), v.literal("high"), v.literal("urgent"))),
  },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: bare-id patch — verify caller owns the request.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const request = await ctx.db.get(args.requestId);
    if (!request) throw new Error("Service request not found");
    assertSameFirm(caller, request.firmId as any);
    // ── D9 sibling (2026-12-24): same resolution-note contract the staff UI
    //    already enforces for client service requests.
    assertResolutionNotePresent(args.status, args.resolution, "service request");
    // ── D7 sibling: same assignee validation as the maintenance path.
    await assertValidAssignee(ctx, args.assignedTo, String(request.firmId));
    const { requestId, sessionToken: _st, ...updates } = args;
    delete (updates as any).userEmail;
    await ctx.db.patch(requestId, { ...updates, updatedAt: Date.now() });

    // ── §9.3: the client hears about EVERY status change (an "In Progress"
    // the client never hears about is an update that never reached its
    // recipient). The resolution, when present, rides along as before.
    {
      const req: any = await ctx.db.get(requestId);
      if (req?.conversationId) {
        const now = Date.now();
        await ctx.db.insert("portal_messages", {
          firmId: req.firmId,
          conversationId: req.conversationId,
          senderId: updates.assignedTo || "admin",
          senderName: "Legal Team",
          senderRole: "Admin",
          subject: `Update: ${req.subject}`,
          content: `Your service request status is now "${String(updates.status).replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}".${updates.resolution ? `\n\nResolution: ${updates.resolution}` : ""}`,
          attachments: [],
          attachmentNames: [],
          matterId: req.matterId,
          status: "read",
          isRead: false,
          linkedRequestId: String(requestId),
          requestTypeKey: req.requestTypeKey,
          requestTypeLabel: req.requestTypeLabel,
          createdAt: now,
          updatedAt: now,
        });
        const conv: any = await ctx.db.get(req.conversationId as any);
        if (conv) {
          await ctx.db.patch(conv._id, {
            lastMessageAt: now,
            lastMessagePreview: `✅ Update: ${req.subject}`.substring(0, 80),
            lastMessageBy: "admin",
            unreadByParticipant: (conv.unreadByParticipant || 0) + 1,
            updatedAt: now,
          });
        }

        // ─── 2026-09-14 round 2: REAL FCM PUSH to the client ───────────
        // Same gap as maintenance tickets: the client only learned about a
        // status change in-app. Push it instantly (tasks channel, one tray
        // row per thread). Fire-and-forget.
        try {
          const clientId = req.clientId
            || (conv ? (conv.participantId ? String(conv.participantId) : null) : null);
          if (clientId) {
            const statusLabel = String(updates.status).replace(/_/g, " ");
            const pushBody = updates.resolution
              ? `Status: ${statusLabel}. ${updates.resolution}`
              : `Your service request is now ${statusLabel}.`;
            await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
              userIds: [String(clientId)],
              title: `Request Update: ${req.subject}`.slice(0, 60),
              body: pushBody,
              data: {
                type: "portal_service_request",
                view: "messaging",
                conversationId: String(req.conversationId || ""),
                initialTab: "inbox",
              },
              channelId: "practicepro-tasks",
              tag: req.conversationId ? `conversation:${String(req.conversationId)}` : undefined,
            });
          }
        } catch (pushErr: any) {
          await logError(ctx, {
            scope: "messaging", name: "portals:updateClientServiceRequestStatus:pushToClient",
            error: pushErr, severity: "warning",
            context: { requestId, status: updates.status },
          });
        }
      }
    }
  },
});

// ─── ROUND A2: DELETED `getServiceRequestsByFirm` — zero callers anywhere in the
//    repository and no authentication (Round 8 precedent: dead +
//    unauthenticated exports are removed, not kept). Was: firm-wide ticket read (superseded by getMaintenanceTicketsByFirm + staff gate).

/**
 * getMaintenanceTicketsByProperty — Returns all maintenance tickets for a
 * specific property, including a `isStale` flag (true if the ticket has
 * been in its current status for >24 hours without progressing).
 *
 * Used by the PropertyDetailView to show visual indicators on units that
 * have open tickets, and to flag tickets that have been sitting too long.
 */
export const getMaintenanceTicketsByProperty = query({
  args: { propertyId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: bare-propertyId ticket read (subjects carry tenant
    //    context) → staff auth + the property's own firm binding.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    let property: any = null;
    try { property = await ctx.db.get(args.propertyId as any); } catch {}
    if (!property) {
      property = await ctx.db
        .query("properties")
        .filter((q: any) => q.eq(q.field("id"), args.propertyId))
        .first();
    }
    if (!property) throw new Error("Property not found");
    assertSameFirm(caller, (property as any).firmId);
    const tickets = await ctx.db
      .query("maintenance_tickets")
      .withIndex("by_property", (q) => q.eq("propertyId", args.propertyId))
      .order("desc")
      .take(500);

    const now = Date.now();
    const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000; // 24 hours

    return tickets.map((t: any) => ({
      ...t,
      // A ticket is "stale" if it's been in its current status for >24h
      // AND it's not yet resolved/closed/cancelled.
      isStale: (t.status === 'open' || t.status === 'in_progress') &&
               (now - (t.updatedAt || t.createdAt || 0)) > STALE_THRESHOLD_MS,
      ageMs: now - (t.createdAt || 0),
    }));
  },
});

// ─── ROUND A2: DELETED `respondToServiceRequest` — zero callers anywhere in the
//    repository and no authentication (Round 8 precedent: dead +
//    unauthenticated exports are removed, not kept). Was: unauthenticated status patch + message post (superseded by updateMaintenanceTicketStatus / updateClientServiceRequestStatus).

// ─── Portal Invites ─────────────────────────────────────────────────────

/** Generate a crypto-random invite token (12 chars, URL-safe) */
function generateToken(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const arr = new Uint8Array(12);
  // @ts-ignore — crypto available in Convex runtime
  crypto.getRandomValues(arr);
  return Array.from(arr, b => chars[b % chars.length]).join("");
}

/**
 * UX-12 (Phase 1): portal invite links are no longer welded to one
 * hard-coded Vega-branded domain. The client passes the origin of the
 * deployment the admin is actually using; it is accepted only when it is
 * a KNOWN deployment of this app — production, the Cloudflare mirror, or
 * a Vercel preview of this project (all controlled by the project owner,
 * so a hostile staff caller cannot point invite emails at a phishing
 * domain). Unknown origins fall back to production, which is exactly what
 * the old hard-coded behaviour did — but now preview/staging deployments
 * stop silently routing residents to production, and a product-specific
 * origin can be added to the allowlist the day one exists.
 * (Client mirror of this list: src/utils/portalOrigins.ts — keep in sync.)
 */
// 2026-12-27 marketplace cutover: production origin is the org Vercel
// project (practice-pro-suite); the retired practice-pro-vega origin stays
// ALLOWED (frozen surfaces) but is no longer the fallback target.
const PRODUCTION_PORTAL_ORIGIN =
  (typeof process !== "undefined" && process.env.SITE_URL?.replace(/\/$/, "")) ||
  "https://practice-pro-suite.vercel.app";
// PORTAL_ORIGIN_ALLOWLIST (2026-12-24 Atrium staging readiness): an optional
// comma-separated env extension so an ISOLATED staging deployment can
// allowlist its own origin for invite links without a code edit. Production
// never sets it — the effective production allowlist is IDENTICAL to the
// pre-change hard-coded list. Values are trimmed of trailing slashes and
// ignored when empty; unknown origins still fall back to production.
const ENV_PORTAL_ORIGINS: string[] = String(process.env.PORTAL_ORIGIN_ALLOWLIST || "")
  .split(",")
  .map((s: string) => s.trim().replace(/\/+$/, ""))
  .filter(Boolean);
const ALLOWED_PORTAL_ORIGINS = [
  PRODUCTION_PORTAL_ORIGIN,
  "https://practice-pro-vega.vercel.app", // RETIRED 2026-12-27 (402) — frozen-surface tolerance
  "https://practice-pro-vega.prototypechigo.workers.dev",
  "https://practice-pro-vega.woosh-mail.workers.dev", // Cloudflare mirror (migrated to this account 2026-12-23 — RUNBOOK §9)
  ...ENV_PORTAL_ORIGINS,
];
const PREVIEW_ORIGIN_PATTERN = /^https:\/\/practice-pro-(suite|vega)(-[\w-]+)?\.vercel\.app$/;

function resolvePortalBase(origin?: string | null): string {
  const candidate = (origin ?? "").trim().replace(/\/+$/, "");
  const allowed =
    ALLOWED_PORTAL_ORIGINS.includes(candidate) ||
    PREVIEW_ORIGIN_PATTERN.test(candidate);
  return `${allowed ? candidate : PRODUCTION_PORTAL_ORIGIN}/setup-password`;
}

/**
 * createPortalInvite — ACTION (not a plain mutation) so it can call
 * sendEmail / sendWhatsApp via ctx.runAction.
 *
 * 1. Generates a unique token for the magic-link URL
 * 2. Writes the portal_invites record
 * 3. Sends the invitation via the chosen channel (email / whatsapp / both)
 */
export const createPortalInvite = action({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    inviterId: v.string(),
    inviteeEmail: v.optional(v.string()),
    inviteeName: v.optional(v.string()),
    inviteePhone: v.optional(v.string()),
    portalType: v.union(v.literal("client"), v.literal("resident")),
    relatedId: v.optional(v.string()),
    channel: v.optional(v.string()),       // "email" | "whatsapp" | "both" — default "email"
    message: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    origin: v.optional(v.string()),        // UX-12: deployment origin for the invite link (allowlisted)
  },
  handler: async (ctx, args): Promise<{ inviteId: string; token: string; inviteUrl: string; channel: string; emailSent: boolean; emailSimulated: boolean; emailError: string; whatsappSent: boolean; whatsappSimulated: boolean; whatsappSkipped: boolean; whatsappError: string }> => {
    // Round 8 auth retrofit: firmId/inviterId were trusted — any caller could
    // send invites (email/WhatsApp via the firm's sender) for any firm.
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
    const now = Date.now();
    const expiresAt = now + 7 * 24 * 60 * 60 * 1000; // 7 days — security: shorter window reduces risk of wrong-recipient access
    const token = generateToken();
    const channel = args.channel || "email";

    // 0.5. For resident invites, resolve the canonical tenant name from the
    // property/tenancy record. The property record is the source of truth for
    // a tenant's name — NOT the admin's manual input. This prevents name
    // mismatches where the portal shows one name but the property shows another.
    let resolvedInviteeName = args.inviteeName;
    if (args.portalType === "resident" && args.relatedId) {
      try {
        const parts = args.relatedId.split("_");
        const propertyCustomId = parts[0];
        const unitId = parts.length > 1 ? parts.slice(1).join("_") : null;

        const property: any = await ctx.runQuery(internal.portals.findPropertyByCustomId, {
          customId: propertyCustomId,
        });

        if (property) {
          const units = property.units || [];
          if (units.length > 0 && unitId) {
            const unit = units.find((u: any) =>
              u.id === unitId || u.unitName === unitId || u.id === args.relatedId
            );
            if (unit?.tenantName) {
              resolvedInviteeName = unit.tenantName;
            }
          } else if (units.length > 0) {
            // No specific unit matched, try first unit
            if (units[0]?.tenantName) {
              resolvedInviteeName = units[0].tenantName;
            }
          } else {
            // No units array, check property-level tenant name
            const propTenantName = (property as any).rentalDetails?.tenantName || (property as any).tenantName;
            if (propTenantName) {
              resolvedInviteeName = propTenantName;
            }
          }
        }
      } catch (e) {
        // Non-blocking: use the provided name as fallback
      }
    }

    // 1. Insert the invite record
    const inviteId: string = await ctx.runMutation(internal.portals.insertInviteRecord, {
      firmId: args.firmId,
      inviterId: args.inviterId,
      inviteeEmail: args.inviteeEmail,
      inviteeName: resolvedInviteeName,
      inviteePhone: args.inviteePhone,
      portalType: args.portalType,
      relatedId: args.relatedId,
      token,
      channel,
      message: args.message,
      expiresAt,
    });

    // 1.25. For CLIENT invites, auto-create (or update) a contact record AND
    // link them to the specified matter (relatedId = matterId for clients).
    // Without this, the invitee wouldn't appear in the admin's Contacts list,
    // and even after accepting the invite they couldn't see their matters
    // because no contact record would exist to link their userId to.
    if (args.portalType === "client") {
      try {
        await ctx.runMutation(internal.portals.ensureContactForClientInvite, {
          firmId: args.firmId,
          inviteeEmail: args.inviteeEmail,
          inviteeName: resolvedInviteeName,
          inviteePhone: args.inviteePhone,
          matterId: args.relatedId, // relatedId IS the matterId for client invites
        });
      } catch (e) {
        // Non-blocking: the invite is still created. The admin can manually
        // create the contact later if needed.
        console.warn("[createPortalInvite] Contact auto-create failed:", (e as any)?.message);
      }
    }

    // 1.5. Write tenant details back to the unit/property record immediately
    // This ensures the unit has the tenant's name, email, and phone even before
    // they accept the invite and set their password. Without this, getTenantInfo
    // may not find the tenant because the unit has no tenantEmail/tenantName.
    if (args.portalType === "resident" && args.relatedId) {
      try {
        const parts = args.relatedId.split("_");
        const propertyCustomId = parts[0];
        const unitId = parts.length > 1 ? parts.slice(1).join("_") : null;

        const property: any = await ctx.runQuery(internal.portals.findPropertyByCustomId, {
          customId: propertyCustomId,
        });

        if (property) {
          const units = property.units || [];
          if (units.length > 0 && unitId) {
            // Multi-unit: update the specific unit with tenant details
            let unitFound = false;
            const updatedUnits = units.map((u: any) => {
              if (u.id === unitId || u.unitName === unitId || u.id === args.relatedId) {
                unitFound = true;
                return {
                  ...u,
                  tenantName: resolvedInviteeName || u.tenantName,
                  // SECURITY: Only set tenantEmail if the property record
                  // doesn't already have one. This prevents an admin typo
                  // from overwriting the correct email with a wrong one.
                  // The invite email is sent to args.inviteeEmail, but the
                  // property record keeps its original tenantEmail unless
                  // it was empty.
                  tenantEmail: u.tenantEmail || (args.inviteeEmail ? args.inviteeEmail.toLowerCase().trim() : undefined),
                  tenantPhone: args.inviteePhone || u.tenantPhone,
                  // Don't set currentTenantId yet — that's set when the user accepts
                };
              }
              return u;
            });
            if (unitFound) {
              await ctx.runMutation(internal.portals.linkPortalUserToProperty, {
                propertyId: property._id,
                updates: { units: updatedUnits },
              });
            }
          } else {
            // Single property: update property-level tenant fields
            await ctx.runMutation(internal.portals.linkPortalUserToProperty, {
              propertyId: property._id,
              updates: {
                tenantName: resolvedInviteeName || (property as any).tenantName,
                // SECURITY: Same pattern — don't overwrite existing tenantEmail
                tenantEmail: (property as any).tenantEmail || (args.inviteeEmail ? args.inviteeEmail.toLowerCase().trim() : undefined),
              },
            });
          }
        }
      } catch (e) {
        // Non-blocking: if write-back fails, the invite is still created.
        // The tenant details will be written again when they accept the invite.
        console.warn("[createPortalInvite] Tenant detail write-back failed:", (e as any)?.message);
      }
    }

    // 2. Build the magic-link URL (setup-password page, not login)
    // UX-12 (Phase 1): derived from the (allowlisted) deployment origin
    // instead of a hard-coded Vega-branded domain.
    const portalBase = resolvePortalBase(args.origin);
    const inviteUrl = `${portalBase}?token=${token}`;
    const portalLabel = args.portalType === "client" ? "Client Portal" : "Residents' Portal";
    const productName = args.portalType === "client" ? "VEGA" : "ATRIUM";
    const brandingCtx: any = await ctx.runQuery((internal as any).portals.getPortalBrandingContext, {
      firmId: args.firmId,
      propertyId: args.portalType === "resident" ? (args as any).propertyId || (args as any).entityId : undefined,
    });
    // Post-polish round (2026-12-16, §8.1): the name in the invite must
    // match the portal's own context. A CLIENT invite names the FIRM (the
    // legal team) — a Komplete firm's estate name must NEVER bleed into a
    // legal client's invitation. Only RESIDENT invites carry the estate /
    // property name.
    const estateOrPropertyName =
      args.portalType === "client"
        ? (brandingCtx?.firmName || "your legal team")
        : (brandingCtx?.estateName ||
           brandingCtx?.propertyName ||
           brandingCtx?.firmName ||
           "your property");
    const inviteeGreeting = resolvedInviteeName ? resolvedInviteeName : args.inviteeEmail;
    const personalMsg = args.message ? `\n\nPersonal message: ${args.message}` : "";

    // 3. Send via email (skip if no email address provided)
    // The email is a CLEAN INVITE ONLY — it does NOT include the admin's
    // personal message. The admin's message (if any) is delivered as an
    // in-app portal message AFTER the resident logs in and sets up their
    // password. This keeps the email professional and focused on the
    // single call-to-action: set up your password.
    const shouldSendEmail = (channel === "email" || channel === "both") && args.inviteeEmail;
    let emailResult: any = { success: true, simulated: true };
    let emailError = "";
    if (shouldSendEmail) {
      try {
      const htmlBody = `<!DOCTYPE html>
<html lang="en" style="margin:0;padding:0;">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#f8fafc;-webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;min-height:100vh;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">

          <!-- Header -->
          <tr>
            <td style="background:#ffffff;border-radius:12px 12px 0 0;padding:32px 40px 24px;text-align:center;border-bottom:3px solid #0ea5e9;">
              <span style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:28px;font-weight:900;color:#0f172a;letter-spacing:-0.5px;">Practice<span style="color:#0ea5e9;">Pro</span></span>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="background:#ffffff;padding:36px 40px 28px;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
              <h1 style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:24px;font-weight:800;color:#0f172a;margin:0 0 12px;line-height:1.3;">Set Up Your Portal Access</h1>
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;line-height:1.7;color:#475569;margin:0 0 28px;">
                Hello ${inviteeGreeting},<br/><br/>
                ${args.portalType === "client"
                  ? `Your legal team has invited you to access the <strong style="color:#0f172a;">${portalLabel}</strong> for <strong style="color:#0f172a;">${estateOrPropertyName}</strong>.<br/><br/>Through the portal, you can view matter updates, check invoices and payment history, review shared documents, and communicate directly with your legal team.`
                  : `Your property manager has invited you to access the <strong style="color:#0f172a;">${portalLabel}</strong> for <strong style="color:#0f172a;">${estateOrPropertyName}</strong>.<br/><br/>Through the portal, you can view your payment history, check important notices, communicate directly with your property management team, and view your lease details, as the case may be.`}
              </p>

              <!-- CTA Button -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center" style="padding:4px 0 28px;">
                    <a href="${inviteUrl}" style="display:inline-block;padding:16px 48px;background:#0ea5e9;color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-weight:700;font-size:15px;border-radius:10px;text-decoration:none;letter-spacing:0.3px;">
                      Set Up My Password
                    </a>
                  </td>
                </tr>
              </table>

              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:13px;color:#94a3b8;line-height:1.6;margin:0 0 8px;">
                Or copy and paste this link:
              </p>
              <p style="font-family:monospace;font-size:12px;color:#0ea5e9;word-break:break-all;margin:0 0 24px;">
                <a href="${inviteUrl}" style="color:#0ea5e9;text-decoration:none;">${inviteUrl}</a>
              </p>

              <!-- Expiry notice -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="background:#f1f5f9;border-radius:8px;padding:12px 16px;">
                    <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;color:#64748b;margin:0;line-height:1.5;">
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
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:11px;color:#94a3b8;text-align:center;margin:0 0 4px;">
                Powered by PracticePro &middot; PracticePro Systems Limited
              </p>
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:10px;color:#cbd5e1;text-align:center;margin:0;">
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
      emailResult = await ctx.runAction(internal.communications.sendEmailCore, {
        to: args.inviteeEmail!,
        toName: resolvedInviteeName,
        subject: `You're Invited: ${portalLabel} — ${estateOrPropertyName}`,
        htmlContent: htmlBody,
        firmId: args.firmId,
      });
      } catch (emailErr: any) {
        console.error("[createPortalInvite] Email sending failed:", emailErr?.message);
        emailError = emailErr?.message || "Email sending failed";
        emailResult = { success: false, simulated: false, error: emailError };
      }
    }

    // 4. Send via WhatsApp (ROBUSTNESS: also wrapped in try/catch)
    const shouldSendWhatsApp = (channel === "whatsapp" || channel === "both") && args.inviteePhone;
    let waResult: any = { success: true, simulated: true };
    let whatsappError = "";
    if (shouldSendWhatsApp) {
      try {
        const waText = `PracticePro ${portalLabel} Invitation\n\nHello ${inviteeGreeting}, you've been invited to the ${portalLabel}.\n\nClick here to access: ${inviteUrl}\n\nThis link expires in 30 days.${personalMsg}\n\n— PracticePro`;
        waResult = await ctx.runAction(internal.communications.sendWhatsAppCore, {
          to: args.inviteePhone!,
          messageText: waText,
          firmId: args.firmId,
        });
      } catch (waErr: any) {
        console.error("[createPortalInvite] WhatsApp sending failed:", waErr?.message);
        whatsappError = waErr?.message || "WhatsApp sending failed";
        waResult = { success: false, simulated: false, error: whatsappError };
      }
    }

    return {
      inviteId,
      token,
      inviteUrl,
      channel,
      emailSent: emailResult.success && !emailResult.simulated,
      emailSimulated: emailResult.simulated || false,
      emailError,
      whatsappSent: shouldSendWhatsApp && waResult.success && !waResult.simulated,
      whatsappSimulated: shouldSendWhatsApp && (waResult.simulated || false),
      whatsappSkipped: !shouldSendWhatsApp,
      whatsappError,
    };
  },
});

/**
 * Internal mutation — only used by createPortalInvite action to write the DB record.
 * Not exported for direct frontend use.
 */
export const insertInviteRecord = internalMutation({
  // Round 8 auth retrofit: internal-only (called by createPortalInvite).
  // Was public — anyone could insert invite records into any firm.
  args: {
    firmId: v.string(),
    inviterId: v.string(),
    inviteeEmail: v.optional(v.string()),
    inviteeName: v.optional(v.string()),
    inviteePhone: v.optional(v.string()),
    portalType: v.union(v.literal("client"), v.literal("resident")),
    relatedId: v.optional(v.string()),
    token: v.optional(v.string()),
    channel: v.optional(v.string()),
    message: v.optional(v.string()),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();

    // Clean up any existing invites for the same email + firm + portal type.
    // This prevents "invitation already accepted" errors when re-inviting
    // after a previous invite was deleted via the simple deletePortalInvite
    // (which doesn't clean up). We mark old invites as "superseded" rather
    // than deleting them, so there's an audit trail.
    //
    // BUG 15 FIX: We now supersede ALL existing invites for the same email,
    // regardless of firm/portal type. This ensures that stale "accepted" invites
    // from a different context don't block the new invite. We also handle the
    // case where the user account exists with role "Pending" (cleaned up by
    // deletePortalInviteAndCleanup) — in that case, the user should be treated
    // as a fresh invitee.
    const email = (args.inviteeEmail || "").toLowerCase().trim();
    if (email) {
      const existingInvites = await ctx.db
        .query("portal_invites")
        .withIndex("by_email", (q) => q.eq("inviteeEmail", email))
        .take(100);

      for (const inv of existingInvites) {
        // Supersede ALL invites for this email, regardless of firm/portal type.
        // This is more aggressive but prevents the "already accepted" dead-end.
        if (inv.status === "pending" || inv.status === "accepted") {
          await ctx.db.patch(inv._id, {
            status: "superseded",
            updatedAt: now,
          });
        }
      }
    }

    return await ctx.db.insert("portal_invites", {
      firmId: args.firmId,
      inviterId: args.inviterId,
      inviteeEmail: args.inviteeEmail,
      inviteeName: args.inviteeName,
      inviteePhone: args.inviteePhone,
      portalType: args.portalType,
      relatedId: args.relatedId,
      token: args.token ?? undefined,
      channel: args.channel,
      message: args.message,
      status: "pending",
      expiresAt: args.expiresAt,
      createdAt: now,
      updatedAt: now,
    });
  },
});

/**
 * ensureContactForClientInvite — Internal mutation that auto-creates (or
 * updates) a contact record for a client portal invitee AND links them to
 * the specified matter.
 *
 * Why this exists:
 *   Previously, when an admin invited a client to the portal and selected
 *   a matter to link, the invite was created but NO contact record was.
 *   That meant:
 *     1. The portal user couldn't see their matters (getClientContactByUserId
 *        returns null because no contact has their userId).
 *     2. The matter wasn't actually linked to them (matter.clientId stays null).
 *     3. The admin couldn't find the invitee in their Contacts list.
 *
 *   Now, when createPortalInvite runs for a CLIENT invite with a relatedId
 *   (matterId), this mutation:
 *     1. Looks for an existing contact by email (case-insensitive).
 *     2. If found, patches it with the invitee's name/phone if missing.
 *     3. If not found, inserts a new contact record.
 *     4. If a matterId was provided, links the contact to that matter by
 *        setting matter.clientId AND adding the matter to contact.matterIds.
 *
 *   The contact's `userId` field is NOT set here — it's set later when the
 *   invitee accepts the invite and creates their portal user account (see
 *   setupPortalPassword → linkPortalUserToContact).
 */
export const ensureContactForClientInvite = internalMutation({
  // Round 8 auth retrofit: internal-only (called by createPortalInvite).
  args: {
    firmId: v.string(),
    inviteeEmail: v.optional(v.string()),
    inviteeName: v.optional(v.string()),
    inviteePhone: v.optional(v.string()),
    matterId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const email = (args.inviteeEmail || "").toLowerCase().trim();
    if (!email && !args.inviteeName) {
      return { contactId: null, created: false, reason: "no identifier" };
    }

    // V3 (V-MATTER-16): email-first SAFE resolution.
    // • Email present → match by email ONLY. The old name fallback is what
    //   minted duplicates / stole identities: an invite for "Tunde Johnson"
    //   with tunde@newmail.com linked (or created) a contact belonging to a
    //   DIFFERENT person who happened to share the display name.
    // • Email absent (WhatsApp-only invites) → digits-normalised phone
    //   match, then exact-name match — but only when it is UNIQUE (an
    //   ambiguous name match creates a fresh contact rather than guessing).
    const allContacts = await ctx.db
      .query("contacts")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    let contact: any = null;
    let matchMethod: "email" | "phone" | "name" | "created" = "created";
    if (email) {
      contact =
        allContacts.find((c: any) => (c.email || "").toLowerCase().trim() === email) || null;
      if (contact) matchMethod = "email";
    } else if (args.inviteePhone) {
      // phonesMatch: full-digit equality OR the trailing local core
      // (0803… local vs 234803… E.164 — the same number, two formats).
      contact =
        allContacts.find((c: any) => phonesMatch(c.phone, args.inviteePhone)) || null;
      if (contact) matchMethod = "phone";
    }
    if (!contact && !email && args.inviteeName) {
      // No email, no phone match: exact-name match is the last resort and
      // only when exactly ONE contact carries that name.
      const nameMatches = allContacts.filter(
        (c: any) =>
          (c.name || "").toLowerCase().trim() ===
          (args.inviteeName || "").toLowerCase().trim()
      );
      if (nameMatches.length === 1) {
        contact = nameMatches[0];
        matchMethod = "name";
      }
    }

    const now = new Date().toISOString();

    if (contact) {
      // 2a. Patch the existing contact with any missing info
      const patch: any = { updatedAt: now };
      if (!contact.name && args.inviteeName) patch.name = args.inviteeName;
      if (!contact.email && email) patch.email = email;
      if (!contact.phone && args.inviteePhone) patch.phone = args.inviteePhone;
      await ctx.db.patch(contact._id, patch);
    } else {
      // 2b. Create a new contact record
      const newContactId = await ctx.db.insert("contacts", {
        firmId: args.firmId,
        name: args.inviteeName || email,
        email: email || undefined,
        phone: args.inviteePhone || undefined,
        contactType: "Client",
        category: "Client",
        matterIds: args.matterId ? [args.matterId] : [],
        createdAt: now,
        updatedAt: now,
      });
      contact = await ctx.db.get(newContactId);
    }

    if (!contact) {
      return { contactId: null, created: false, reason: "contact resolution failed" };
    }

    // 3. Link the contact to the matter (if a matterId was provided)
    if (args.matterId) {
      try {
        const matter: any = await ctx.db.get(args.matterId as any);
        if (matter) {
          // Set matter.clientId so the matter shows up in the portal user's
          // matters list (getClientMattersByUserId filters by clientId).
          if (!matter.clientId || String(matter.clientId) !== String(contact._id)) {
            await ctx.db.patch(args.matterId as any, {
              clientId: String(contact._id),
              updatedAt: now,
            } as any);
          }
          // Also add the matter to the contact's matterIds array (dedup)
          const existingMatterIds: string[] = (contact as any).matterIds || [];
          if (!existingMatterIds.includes(args.matterId)) {
            const updatedMatterIds = [...existingMatterIds, args.matterId];
            await ctx.db.patch(contact._id, {
              matterIds: updatedMatterIds,
              updatedAt: now,
            } as any);
          }
        }
      } catch (e) {
        console.warn("[ensureContactForClientInvite] Matter linking failed:", (e as any)?.message);
      }
    }

    return {
      contactId: String(contact._id),
      created: matchMethod === "created",
      matchMethod,
      matterLinked: !!args.matterId,
    };
  },
});

/**
 * linkPortalUserToContact — Called when a portal user accepts their invite
 * and creates their user account. Patches the contact record's `userId`
 * field so getClientContactByUserId can find it.
 *
 * Without this, the contact exists but the portal user can't see their
 * matters because the contact has no userId linkage.
 */
export const linkPortalUserToContact = internalMutation({
  // Round 8 auth retrofit: internal-only (called by the invite-acceptance
  // flow). Was public — anyone could relink another firm's contacts.
  args: {
    firmId: v.string(),
    userId: v.string(),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const email = (args.email || "").toLowerCase().trim();
    const allContacts = await ctx.db
      .query("contacts")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    // V3 (V-MATTER-16): email-first SAFE resolution — identical rules to
    // ensureContactForClientInvite. An email-bearing user is matched on
    // email ONLY (the name fallback linked strangers who shared a display
    // name); a name match is the last resort for email-less users and only
    // when unique.
    let contact: any = null;
    if (email) {
      contact =
        allContacts.find(
          (c: any) => (c.email || "").toLowerCase().trim() === email
        ) || null;
    } else if (args.name) {
      const nameMatches = allContacts.filter(
        (c: any) =>
          (c.name || "").toLowerCase().trim() ===
          (args.name || "").toLowerCase().trim()
      );
      if (nameMatches.length === 1) contact = nameMatches[0];
    }

    if (!contact) return { contactId: null, linked: false };

    // Patch the userId onto the contact if it's not already set
    if (!(contact as any).userId || (contact as any).userId !== args.userId) {
      await ctx.db.patch(contact._id, {
        userId: args.userId,
        updatedAt: new Date().toISOString(),
      } as any);
    }
    return { contactId: String(contact._id), linked: true };
  },
});

/**
 * resendPortalInvite — action that updates the existing record's expiry + token,
 * then re-sends via the stored channel.
 */
export const resendPortalInvite = action({
  args: {
    inviteId: v.id("portal_invites"),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    origin: v.optional(v.string()),        // UX-12: deployment origin for the invite link (allowlisted)
  },
  handler: async (ctx, args): Promise<{
    token: string;
    emailSent: boolean;
    emailSimulated: boolean;
    emailSkipped: boolean;
    whatsappSent: boolean;
    whatsappSimulated: boolean;
    whatsappSkipped: boolean;
  }> => {
    // Round 8 auth retrofit: was a bare-id action that regenerated invite
    // tokens and re-sent email/WhatsApp — verify the caller owns the invite.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const existing: any = await ctx.runQuery(internal.portals.getPortalInviteById, { inviteId: args.inviteId });
    if (!existing) throw new Error("Invitation not found");
    if (existing.status === "revoked") throw new Error("Cannot resend a revoked invitation");
    assertSameFirm(caller, existing.firmId as any);

    // Refresh token + expiry on the existing record
    const newToken = generateToken();
    const now = Date.now();
    const expiresAt = now + 7 * 24 * 60 * 60 * 1000; // 7 days
    await ctx.runMutation(internal.portals.updateInviteRecord, {
      inviteId: args.inviteId,
      updates: { token: newToken, status: "pending", expiresAt, updatedAt: now },
    });

    // Re-send via stored channel
    // UX-12 (Phase 1): derived from the (allowlisted) deployment origin
    // instead of a hard-coded Vega-branded domain.
    const portalBase = resolvePortalBase(args.origin);
    const inviteUrl = `${portalBase}?token=${newToken}`;
    const portalLabel = existing.portalType === "client" ? "Client Portal" : "Residents' Portal";
    const productName = existing.portalType === "client" ? "VEGA" : "ATRIUM";
    const brandingCtx: any = await ctx.runQuery(internal.portals.getPortalBrandingContext, {
      firmId: existing.firmId,
      propertyId: existing.propertyId,
    });
    // §8.1: same portal-type-aware rule as the create path — a CLIENT
    // resend names the FIRM; only resident invites carry the estate name.
    const estateOrPropertyName =
      existing.portalType === "client"
        ? (brandingCtx?.firmName || "your legal team")
        : (brandingCtx?.estateName ||
           brandingCtx?.propertyName ||
           brandingCtx?.firmName ||
           "your property");
    const channel = existing.channel || "email";

    let emailResult: any = { success: true, simulated: true };
    if ((channel === "email" || channel === "both") && existing.inviteeEmail) {
      try {
      const htmlBody = `<!DOCTYPE html>
<html lang="en" style="margin:0;padding:0;">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#0c1222;-webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0c1222;min-height:100vh;">
    <tr>
      <td align="center" style="padding:40px 16px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
          <tr>
            <td style="background:linear-gradient(135deg,#1e293b 0%,#0f172a 100%);border-radius:16px 16px 0 0;padding:28px 32px 20px;text-align:center;border-bottom:3px solid #f59e0b;">
              <span style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:26px;font-weight:900;color:#ffffff;letter-spacing:-0.5px;">Practice<span style="color:#f59e0b;">Pro</span></span>
              <span style="display:inline-block;margin-left:10px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:13px;font-weight:800;color:#a78bfa;background:rgba(167,139,250,0.15);padding:3px 10px;border-radius:6px;letter-spacing:1.5px;vertical-align:middle;">${productName}</span>
            </td>
          </tr>
          <tr>
            <td style="background:#0f172a;padding:32px 32px 24px;border-left:1px solid rgba(255,255,255,0.06);border-right:1px solid rgba(255,255,255,0.06);">
              <h1 style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:22px;font-weight:700;color:#ffffff;margin:0 0 8px;">Reminder: ${portalLabel} Invitation</h1>
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;line-height:1.7;color:#94a3b8;margin:0 0 24px;">
                Hello ${existing.inviteeName || existing.inviteeEmail},<br/><br/>
                This is a reminder about your invitation to the <strong style="color:#e2e8f0;">${portalLabel}</strong> for <strong style="color:#e2e8f0;">${estateOrPropertyName}</strong>. Your secure link has been refreshed. Set up your password to gain access.
              </p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center" style="padding:8px 0 24px;">
                    <a href="${inviteUrl}" style="display:inline-block;padding:16px 40px;background:linear-gradient(135deg,#f59e0b 0%,#d97706 100%);color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-weight:700;font-size:15px;border-radius:12px;text-decoration:none;box-shadow:0 4px 20px rgba(245,158,11,0.35);letter-spacing:0.2px;">
                      Set Up Your Password
                    </a>
                  </td>
                </tr>
              </table>
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:13px;color:#64748b;line-height:1.6;margin:0 0 6px;">
                Or copy and paste this link:
              </p>
              <p style="font-family:monospace;font-size:12px;color:#60a5fa;word-break:break-all;margin:0 0 20px;">
                <a href="${inviteUrl}" style="color:#60a5fa;">${inviteUrl}</a>
              </p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="background:rgba(234,179,8,0.08);border:1px solid rgba(234,179,8,0.15);border-radius:8px;padding:10px 14px;">
                    <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;color:#fbbf24;margin:0;line-height:1.5;">
                      &#9888;&#65039; This invitation expires in <strong>30 days</strong>.
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="background:#0f172a;border-radius:0 0 16px 16px;padding:20px 32px;border-top:1px solid rgba(255,255,255,0.04);border-left:1px solid rgba(255,255,255,0.06);border-right:1px solid rgba(255,255,255,0.06);">
              <div style="text-align:center;">
                <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:11px;color:#475569;margin:0 0 4px;">Powered by PracticePro &middot; PracticePro Systems Limited</p>
                <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:10px;color:#334155;margin:0;">NDPA 2023 Compliant &middot; ISO 27001 Aligned &middot; AES-256 Encrypted</p>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
      emailResult = await ctx.runAction(internal.communications.sendEmailCore, {
        to: existing.inviteeEmail!,
        toName: existing.inviteeName,
        subject: `Reminder: ${portalLabel} Invitation — ${estateOrPropertyName}`,
        htmlContent: htmlBody,
        firmId: existing.firmId,
      });
      } catch (emailErr: any) {
        console.error("[resendPortalInvite] Email sending failed:", emailErr?.message);
        emailResult = { success: false, simulated: false, error: emailErr?.message };
      }
    }

    let waResult: any = { success: true, simulated: true };
    if ((channel === "whatsapp" || channel === "both") && existing.inviteePhone) {
      try {
        const waText = `Reminder: PracticePro ${portalLabel} Invitation\n\nHello ${existing.inviteeName || existing.inviteeEmail}, your portal link has been refreshed.\n\nClick here: ${inviteUrl}\n\nExpires in 30 days.\n\n— PracticePro`;
        waResult = await ctx.runAction(internal.communications.sendWhatsAppCore, {
          to: existing.inviteePhone,
          messageText: waText,
          firmId: existing.firmId,
        });
      } catch (waErr: any) {
        console.error("[resendPortalInvite] WhatsApp sending failed:", waErr?.message);
        waResult = { success: false, simulated: false, error: waErr?.message };
      }
    }

    // Determine what was actually sent vs skipped
    const emailSkipped = !existing.inviteeEmail && (channel === "email" || channel === "both");
    const waSkipped = !existing.inviteePhone && (channel === "whatsapp" || channel === "both");

    return {
      token: newToken,
      emailSent: emailResult.success && !emailResult.simulated && !emailSkipped,
      emailSimulated: emailResult.simulated || false,
      emailSkipped,
      whatsappSent: waResult.success && !waResult.simulated && !waSkipped,
      whatsappSimulated: waResult.simulated || false,
      whatsappSkipped: waSkipped,
    };
  },
});

/** Internal mutation to update an invite record */
// Round 8 auth retrofit: updateInviteRecord was converted from a PUBLIC
// mutation to an INTERNAL mutation — its only callers are inside this
// module (the invite-token lifecycle). It previously let any internet
// caller patch ANY invite record by raw id.
export const updateInviteRecord = internalMutation({
  args: {
    inviteId: v.id("portal_invites"),
    sessionToken: v.optional(v.string()),
    updates: v.any(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.inviteId, args.updates);
  },
});

// ─── ROUND A2: `getPortalInviteById` was a PUBLIC bare-id invite read
//    (returned live invitation tokens to anyone). Its only caller is the
//    staff-authenticated resendPortalInvite action, so the function is now
//    INTERNAL — off the public API surface entirely, and unreachable except
//    from trusted server-side code.
export const getPortalInviteById = internalQuery({
  args: { inviteId: v.id("portal_invites") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.inviteId);
  },
});

export const getPortalInvitesByFirm = query({
  args: { firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: the invite directory contains LIVE invitation tokens —
    //    it was readable by anyone. Staff auth + firm binding.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    return await ctx.db
      .query("portal_invites")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .order("desc")
      .take(100);
  },
});

// Round 8 auth retrofit: acceptPortalInvite was DELETED (zero callers,
// unauthenticated patch of any invite/user record by raw id).

export const revokePortalInvite = mutation({
  args: { sessionToken: v.optional(v.string()), inviteId: v.id("portal_invites"), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: bare-id patch — verify caller owns the invite.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const invite = await ctx.db.get(args.inviteId);
    if (!invite) throw new Error("Invite not found");
    assertSameFirm(caller, invite.firmId as any);

    // Toggle: if currently revoked, restore to accepted; if active/pending, revoke
    if (invite.status === "revoked") {
      // Restore access: set back to accepted, re-verify the user
      await ctx.db.patch(args.inviteId, {
        status: "accepted",
        updatedAt: Date.now(),
      });

      // Also restore the portal user's access
      const email = (invite.inviteeEmail || "").toLowerCase().trim();
      if (email) {
        const user = await ctx.db
          .query("users")
          .withIndex("by_token", (q) => q.eq("tokenIdentifier", email))
          .first();

        if (user && (user as any).role === "Pending") {
          const portalRole = invite.portalType === "client" ? "Client" : "Tenant";
          await ctx.db.patch(user._id, {
            role: portalRole,
            isVerified: true,
            emailVerified: true,
          } as any);
        }
      }
    } else {
      // Revoke: mark as revoked, suspend the user's portal access
      await ctx.db.patch(args.inviteId, {
        status: "revoked",
        updatedAt: Date.now(),
      });

      // Suspend the user's portal access (but don't reset — they can be restored)
      const email = (invite.inviteeEmail || "").toLowerCase().trim();
      if (email) {
        const user = await ctx.db
          .query("users")
          .withIndex("by_token", (q) => q.eq("tokenIdentifier", email))
          .first();

        if (user) {
          const role = (user as any).role;
          if (role === "Client" || role === "Tenant" || role === "Portal User") {
            await ctx.db.patch(user._id, {
              isVerified: false,
              portalPresenceHidden: true,
            } as any);
          }
        }
      }
    }
  },
});

/** Permanently delete a portal invite record (removes it from the list entirely) */
export const deletePortalInvite = mutation({
  args: { sessionToken: v.optional(v.string()), inviteId: v.id("portal_invites"), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: bare-id delete — verify caller owns the invite.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const invite = await ctx.db.get(args.inviteId);
    if (!invite) throw new Error("Invite not found");
    assertSameFirm(caller, invite.firmId as any);
    await ctx.db.delete(args.inviteId);
  },
});

/**
 * deletePortalInviteAndCleanup — HARD-DELETES a portal invite AND resets
 * the associated portal user account so the same email can be re-invited cleanly.
 *
 * User-facing semantics (Task ID 9 fix):
 *   - DELETE button = record disappears forever. The invite is removed from
 *     the list entirely (not just marked as "revoked"). The admin can no
 *     longer see it. The user's portal account is also reset to Pending so
 *     they can be re-invited cleanly.
 *   - REVOKE button (separate) = soft state. The invite stays in the list
 *     with status="revoked". The admin can unrevoke it later.
 *
 * This distinction matters: previously DELETE was implemented as a soft
 * revoke, so deleted portal access items kept showing up in the list with
 * a "revoked" badge — confusing the admin and cluttering the UI.
 *
 * Steps:
 * 1. HARD-DELETE the specified portal_invites record (ctx.db.delete)
 * 2. HARD-DELETE any OTHER invite records for the same email (cascade)
 *    — the admin's intent with Delete is to remove ALL portal access for
 *    this person, not just one invite row.
 * 3. Find the user with the matching email + Client/Tenant role
 * 4. Reset their role, verification, password, and portal-specific fields so
 *    they're treated as a brand-new invitee (Bug 16 fix: thorough cleanup).
 *    firmId and product are PRESERVED so re-invite flows don't break.
 *
 * SAFETY: resolveFirmFromInvite has fallbacks that search property records
 * when no invite is found, so deleting invite records does NOT break
 * firmId resolution for users who still need it.
 */
export const deletePortalInviteAndCleanup = mutation({
  args: {
    inviteId: v.id("portal_invites"),
    sessionToken: v.optional(v.string()),
    inviteeEmail: v.optional(v.string()),
    inviteePhone: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: bare-id delete + user-account reset — verify
    // the caller owns the invite.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const email = (args.inviteeEmail || "").toLowerCase().trim();

    // 0. Read the target invite first (we need its relatedId for user lookup later)
    const targetInvite = await ctx.db.get(args.inviteId);
    if (targetInvite) {
      assertSameFirm(caller, (targetInvite as any).firmId as any);
    }

    // 1. HARD-DELETE the specified invite record. The admin clicked Delete,
    //    not Revoke — the record must disappear from the list entirely.
    if (targetInvite) {
      try {
        await ctx.db.delete(args.inviteId);
      } catch (e) {
        // Already deleted by a concurrent call — non-fatal
      }
    }

    // 2. HARD-DELETE any OTHER invite records for the same email (cascade).
    //    The admin's intent with Delete is to remove ALL portal access for
    //    this person, not just one invite row. Pending invites, accepted
    //    invites, AND previously-revoked invites for this email all go away.
    if (email) {
      const otherInvites = await ctx.db
        .query("portal_invites")
        .withIndex("by_email", (q) => q.eq("inviteeEmail", email))
        .take(100);

      for (const inv of otherInvites) {
        if (String(inv._id) === String(args.inviteId)) continue; // Already deleted above
        try {
          await ctx.db.delete(inv._id);
        } catch (e) { /* ignore — best-effort cascade */ }
      }
    }

    // 3. Find and reset the associated portal user
    //    Search by email first, then by phone (for WhatsApp-only invites)
    let existingUser = email
      ? await ctx.db
          .query("users")
          .withIndex("by_token", (q) => q.eq("tokenIdentifier", email))
          .first()
      : null;

    // Fallback: try to find user by phone if email search failed (WhatsApp-only invites)
    if (!existingUser && args.inviteePhone) {
      const phone = args.inviteePhone.trim();
      // Bounded whole-table scan (dual-field phone match — no index serves
      // phone || phoneNumber); take() caps the read.
      const allUsers = await ctx.db.query("users").take(2000);
      existingUser = allUsers.find((u: any) => {
        const userPhone = (u.phone || u.phoneNumber || "").trim();
        return userPhone === phone;
      }) || null;
    }

    // Also try to find user from the invite's relatedId if we still can't find them
    if (!existingUser && targetInvite) {
      const relatedId = (targetInvite as any).relatedId;
      if (relatedId) {
        // For resident invites, the relatedId might contain the unit/property reference
        // Try finding a user with this email stored in a different field
        // Bounded scan (email || tokenIdentifier dual-field match).
        const allUsers = await ctx.db.query("users").take(2000);
        existingUser = allUsers.find((u: any) => {
          const uEmail = (u.email || u.tokenIdentifier || "").toLowerCase().trim();
          return uEmail && email && uEmail === email;
        }) || null;
      }
    }

    if (!existingUser) return;

    // Only reset if the user has a Client or Tenant role (portal user)
    const role = (existingUser as any).role;
    if (role === "Client" || role === "Tenant" || role === "Portal User") {
      // Reset the user so they can't log in, but PRESERVE firmId and product.
      // These fields are essential for data loading — without firmId, the portal
      // queries all use 'skip' and show infinite skeleton screens. The firmId
      // will be updated by setupPortalPassword if the user is re-invited to a
      // different firm, or kept as-is if re-invited to the same firm.
      await ctx.db.patch(existingUser._id, {
        isVerified: false,
        emailVerified: false,
        password: undefined,
        role: "Pending",
        // IMPORTANT: firmId and product are KEPT intentionally.
        // Clearing them was the root cause of the permanent skeleton bug.
        // setupPortalPassword will update them on re-invite if needed.
        portalPresenceHidden: undefined,
        onboardingCompleted: false,
      } as any);
    }
  },
});

/** Look up an invite by its token — used by portal login pages for magic-link flow */
export const getInviteByToken = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const results = await ctx.db
      .query("portal_invites")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .take(100);
    return results[0] || null;
  },
});

/** Accept an invite by token — marks it as accepted (called when invitee visits the magic link) */
export const acceptPortalInviteByToken = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const results = await ctx.db
      .query("portal_invites")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .take(100);
    const invite = results[0];
    if (!invite) throw new Error("Invalid invitation link");
    if (invite.status === "accepted") return invite; // already accepted, that's fine
    if (invite.status === "revoked") throw new Error("This invitation has been revoked");
    if (invite.status === "expired" || invite.expiresAt < Date.now()) {
      await ctx.db.patch(invite._id, { status: "expired", updatedAt: Date.now() });
      throw new Error("This invitation has expired. Please request a new one.");
    }
    await ctx.db.patch(invite._id, {
      status: "accepted",
      acceptedAt: Date.now(),
      termsAcceptedAt: Date.now(),
      updatedAt: Date.now(),
    });
    return invite;
  },
});

export const getPortalInvitesByEmail = query({
  args: { email: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: email probe over invite records (returns live tokens)
    //    → staff auth + results scoped to the caller's own firm only.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const rows = await ctx.db
      .query("portal_invites")
      .withIndex("by_email", (q) => q.eq("inviteeEmail", args.email))
      .take(100);
    return rows.filter((inv: any) => String(inv.firmId ?? "") === String((caller as any).firmId));
  },
});

/**
 * verifyInviteToken — validates a portal invite token and returns
 * the invite details + whether the user already has an account.
 * Used by the /setup-password page to determine what to show.
 *
 * ROBUSTNESS FIX: If the invite is "accepted" but the user's role is
 * "Pending" (meaning their access was deleted via deletePortalInviteAndCleanup
 * and they need to re-setup), we allow them to proceed. This prevents the
 * "invitation already accepted" dead-end when a user is re-invited after
 * their portal access was removed.
 */
export const verifyInviteToken = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const results = await ctx.db
      .query("portal_invites")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .take(100);
    const invite = results[0] || null;

    if (!invite) {
      return { valid: false, reason: "not_found" } as const;
    }

    // Check expiry (note: we don't patch status here since this is a query/read-only)
    if (invite.expiresAt < Date.now()) {
      return { valid: false, reason: "expired", portalType: invite.portalType } as const;
    }

    if (invite.status === "revoked") {
      return { valid: false, reason: "revoked", portalType: invite.portalType } as const;
    }

    // Check if the user exists and their current state
    const email = invite.inviteeEmail?.toLowerCase().trim();
    let existingUser: any = null;
    if (email) {
      existingUser = await ctx.db
        .query("users")
        .withIndex("by_token", (q) => q.eq("tokenIdentifier", email))
        .first();
      // Case-insensitive fallback
      if (!existingUser) {
        existingUser = await ctx.db
          .query("users")
          .withIndex("by_token", (q) => q.eq("tokenIdentifier", email.toLowerCase()))
          .first();
      }
    }

    if (invite.status === "accepted") {
      // ROBUSTNESS: If the user's role is Pending (their access was reset by
      // deletePortalInviteAndCleanup), allow them to re-accept. This invite
      // might be a stale record from before the cleanup ran. The user needs
      // to set up their password again, so we should let them through.
      // Bug 15 fix: Also check if the user doesn't exist at all (was deleted),
      // or if they have no password (fully cleaned up).
      const userRole = existingUser?.role;
      const isUserUnverified = existingUser && !existingUser.isVerified;
      const hasNoPassword = existingUser && !(existingUser as any).password;
      const hasNoFirmId = existingUser && !existingUser.firmId;
      if (userRole === "Pending" || isUserUnverified || hasNoPassword || hasNoFirmId) {
        // User was reset — allow re-accepting this invite
        // Fall through to return valid: true
      } else {
        return { valid: false, reason: "already_accepted", portalType: invite.portalType } as const;
      }
    }

    // Token is valid and pending — check if user already has an account
    return {
      valid: true,
      invite: {
        _id: invite._id,
        inviteeEmail: invite.inviteeEmail,
        inviteeName: invite.inviteeName,
        portalType: invite.portalType,
        firmId: invite.firmId,
        relatedId: invite.relatedId,
        expiresAt: invite.expiresAt,
      },
      hasAccount: !!existingUser,
      hasPassword: !!(existingUser as any)?.password,
    } as const;
  },
});

// ─── Internal helpers for portal user → property linking ──────────────────
// These are used by the setupPortalPassword action, which cannot directly
// access ctx.db (actions don't have database access). Instead, they use
// ctx.runQuery / ctx.runMutation to delegate to these internal functions.

export const findPropertyByCustomId = internalQuery({
  args: { customId: v.string() },
  handler: async (ctx, args) => {
    // Try by custom id field (using by_custom_id index)
    const byCustomId = await ctx.db
      .query("properties")
      .withIndex("by_custom_id", (q) => q.eq("id", args.customId))
      .first();
    if (byCustomId) return byCustomId;

    // Try by Convex _id
    try {
      const byDocId = await ctx.db.get(args.customId as any);
      if (byDocId) return byDocId;
    } catch {}

    return null;
  },
});

export const linkPortalUserToProperty = internalMutation({
  args: {
    propertyId: v.id("properties"),
    // OPS-14 (2026-12-10 audit, D6 widen step): the "updates" blob now has a
    // REAL contract — exactly the tenant-link keys every call site uses,
    // mirroring the properties table's nullable strings. Unknown keys are
    // rejected at the boundary instead of being blind-patched onto a
    // property document.
    updates: v.object({
      units: v.optional(v.array(v.any())),
      currentTenantId: v.optional(v.string()),
      tenantId: v.optional(v.string()),
      tenantName: v.optional(v.string()),
      tenantEmail: v.optional(v.string()),
      tenantPhone: v.optional(v.string()),
    }),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.propertyId, args.updates as any);
  },
});

// ─── Setup Portal Password (Invite Acceptance) ──────────────────────────

/**
 * setupPortalPassword — ACTION that completes the invite flow:
 * 1. Validates the invite token (must be pending + unexpired)
 * 2. If user exists → sets their password + marks verified
 * 3. If user doesn't exist → creates a new user record with the password
 * 4. Marks the invite as accepted
 * 5. Clears the token to prevent replay attacks
 */
export const setupPortalPassword = action({
  args: {
    token: v.string(),
    password: v.string(),
    name: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ success: boolean; message?: string; email?: string; code?: string }> => {
    // 1. Validate the invite
    const invite = await ctx.runQuery(api.portals.getInviteByToken, { token: args.token });
    if (!invite) return { success: false, message: "Invalid invitation link." };
    if (invite.status === "revoked") return { success: false, message: "This invitation has been revoked." };
    if (invite.status === "expired" || invite.expiresAt < Date.now()) {
      await ctx.runMutation(internal.portals.updateInviteRecord, {
        inviteId: invite._id,
        updates: { status: "expired", updatedAt: Date.now() },
      });
      return { success: false, message: "This invitation has expired. Please request a new one." };
    }

    // ROBUSTNESS: If the invite was already accepted but the user's account was
    // reset (role=Pending, isVerified=false, no password, no firmId), allow them
    // to re-accept. This can happen when deletePortalInviteAndCleanup resets the
    // user but a stale invite record still exists with status "accepted" and a
    // valid token. (Bug 15 fix: more thorough reset detection)
    if (invite.status === "accepted") {
      const emailCheck = (invite.inviteeEmail || "").toLowerCase().trim();
      // TASK 21 FIX: read the RAW record — the public getUser strips the
      // password field, so `!existingUserCheck.password` was ALWAYS true and
      // every accepted invite looked "reset" (the re-accept guard never
      // fired). getUserForAuth is the internal full-field lookup.
      const existingUserCheck: any = await ctx.runQuery(internal.myFunctions.getUserForAuth, { tokenIdentifier: emailCheck });
      const wasReset = existingUserCheck?.role === "Pending"
        || (existingUserCheck && !existingUserCheck.isVerified)
        || (existingUserCheck && !(existingUserCheck as any).password)
        || (existingUserCheck && !existingUserCheck.firmId);
      if (!wasReset) {
        return { success: false, message: "This invitation has already been used." };
      }
      // User was reset — allow re-accepting this invite (fall through)
    }

    const email = (invite.inviteeEmail || "").toLowerCase().trim();
    if (!email) return { success: false, message: "This invitation has no email address associated." };

    // 1.5. For resident invites, resolve the canonical tenant name from the
    // property/tenancy record. The property record is the source of truth for
    // a tenant's name — NOT the invite. This ensures the user's name always
    // matches the property record.
    let canonicalTenantName: string | null = null;
    if (invite.portalType === "resident" && invite.relatedId) {
      try {
        const parts = invite.relatedId.split("_");
        const propertyCustomId = parts[0];
        const unitId = parts.length > 1 ? parts.slice(1).join("_") : null;

        const property: any = await ctx.runQuery(internal.portals.findPropertyByCustomId, {
          customId: propertyCustomId,
        });

        if (property) {
          const units = property.units || [];
          if (units.length > 0 && unitId) {
            const unit = units.find((u: any) =>
              u.id === unitId || u.unitName === unitId || u.id === invite.relatedId
            );
            if (unit?.tenantName) {
              canonicalTenantName = unit.tenantName;
            }
          } else if (units.length > 0) {
            if (units[0]?.tenantName) {
              canonicalTenantName = units[0].tenantName;
            }
          } else {
            const propTenantName = (property as any).rentalDetails?.tenantName || (property as any).tenantName;
            if (propTenantName) {
              canonicalTenantName = propTenantName;
            }
          }
        }
      } catch (e) {
        // Non-blocking: use invite name as fallback
      }
    }

    // 2. Hash the password
    const hashedPassword = await ctx.runAction(internal.authUtils.hashPassword, { password: args.password });

    // 3. Check if user exists
    const existingUser: any = await ctx.runQuery(api.myFunctions.getUser, { tokenIdentifier: email });

    // ── SAFETY: Refuse to attach a portal role to an existing admin/internal account ──
    // The "residents see admin dashboard" bug occurred because the same email
    // existed as BOTH an Admin user record AND a Tenant user record. When the
    // admin accepted a portal invite using their admin email, setupPortalPassword
    // updated the Admin record's password (and isVerified flag) but left the
    // role as Admin — so the user could log in via the portal but ended up in
    // the admin dashboard.
    //
    // Going forward: if the email is already used by an Admin / Lawyer /
    // Paralegal / ExternalCounsel account in this firm, refuse the invite
    // acceptance with a clear error. The admin must use a different email
    // address for the portal user (e.g. resident+unit@..., or a personal
    // email), or have the conflicting admin account deleted first.
    //
    // The check is scoped to the SAME FIRM — we don't block a portal invite
    // if the email is an admin in a different firm (that's a separate person
    // who happens to share the email).
    if (existingUser) {
      const ADMIN_ROLES = new Set(["Admin", "Lawyer", "Paralegal", "ExternalCounsel"]);
      const sameFirm = existingUser.firmId === invite.firmId;
      if (sameFirm && ADMIN_ROLES.has(existingUser.role)) {
        return {
          success: false,
          message: `This email is already registered as ${existingUser.role === "Admin" ? "an administrator" : "a " + existingUser.role.toLowerCase()} account in your firm. Please use a different email address for the portal user, or delete the existing admin account first.`,
          code: "EMAIL_CONFLICTS_WITH_ADMIN" as const,
        };
      }
    }

    // Track the portal user's Convex _id so we can link them to their property/unit
    let portalUserDocId: string | null = null;

    if (existingUser) {
      // Update existing user: set password + mark verified
      // Also upgrade their role to Client/Tenant if they were a "Portal User"
      // or had no role assigned, so the frontend can route them correctly.
      const portalRole = invite.portalType === "client" ? "Client" : "Tenant";
      const needsRoleUpdate = !existingUser.role
        || existingUser.role === "Portal User"
        || existingUser.role === "Pending";
      // Ensure firmId is always set — portal users need it for the ProductContext
      // to derive the correct product and for data loading to work properly.
      // When an existing user is re-invited after portal access deletion, their
      // firmId might have been cleared or might never have been set.
      const needsFirmId = !existingUser.firmId || existingUser.firmId !== invite.firmId;
      portalUserDocId = String(existingUser._id);
      // Ensure the user has a portal access token (for token-based URLs)
      const accessToken = (existingUser as any).portalAccessToken || generatePortalAccessToken();
      await ctx.runMutation(internal.myFunctions.updateUserSecurityFields, {
        userId: existingUser._id,
        fields: {
          password: hashedPassword,
          isVerified: true,
          emailVerified: true,
          verificationCode: null,
          // For tenant users, always sync name with the property record (source of truth)
          ...(canonicalTenantName ? { name: canonicalTenantName } : (args.name && !existingUser.name ? { name: args.name } : {})),
          ...(needsRoleUpdate ? { role: portalRole } : {}),
          ...(needsFirmId ? { firmId: invite.firmId } : {}),
          // Online presence privacy: property/resident portals default to hidden
          portalPresenceHidden: invite.portalType === "resident" ? true : (existingUser as any).portalPresenceHidden ?? false,
          // Portal access token for URL routing
          portalAccessToken: accessToken,
        },
      });
    } else {
      // Create new user record for this portal user
      // Use the proper UserRole (Client / Tenant) so the frontend can route
      // them to the correct portal view automatically.
      const portalProduct = invite.portalType === "client" ? "legal" : "property";
      const portalRole = invite.portalType === "client" ? "Client" : "Tenant";
      const userName = canonicalTenantName || args.name || invite.inviteeName || email.split("@")[0];
      // Generate a unique portal access token for URL routing
      const accessToken = generatePortalAccessToken();
      const newUserId = await ctx.runMutation(internal.myFunctions.createUser, {
        tokenIdentifier: email,
        name: userName,
        email: email,
        password: hashedPassword,
        role: portalRole,
        product: portalProduct,
        onboardingCompleted: false,
        isVerified: true,
        emailVerified: true,
        firmId: invite.firmId,
        avatarUrl: `https://ui-avatars.com/api/?name=${encodeURIComponent(userName)}&background=random`,
        // Online presence privacy: property/resident portals default to hidden
        // (portal users can't see if the manager is online). Legal/client portals
        // default to visible (clients can see if their lawyer is online).
        portalPresenceHidden: invite.portalType === "resident",
        portalAccessToken: accessToken,
      });
      portalUserDocId = String(newUserId);
    }

    // 3.5. Link portal user to property/unit if relatedId was provided
    // This is critical for getTenantInfo to find the tenant's property assignment.
    // When setupPortalPassword creates a new user, the property's unit record
    // may still point to a stale contact ID or email instead of the new Convex _id.
    if (invite.relatedId && invite.portalType === "resident" && portalUserDocId) {
      try {
        // Parse the relatedId format:
        // "propertyId_unitId" for multi-unit properties (composite key)
        // just "propertyId" for single properties
        const parts = invite.relatedId.split("_");
        const propertyCustomId = parts[0];
        const unitId = parts.length > 1 ? parts.slice(1).join("_") : null;

        // Find the property using internal query (actions cannot use ctx.db directly)
        const property: any = await ctx.runQuery(internal.portals.findPropertyByCustomId, {
          customId: propertyCustomId,
        });

        if (property) {
          const units = property.units || [];
          // Use the canonical tenant name from the property record (source of truth)
          // Fall back to the portal user's name or invite data if property lookup failed
          const tenantName = canonicalTenantName || invite.inviteeName || email.split("@")[0];

          if (units.length > 0 && unitId) {
            // Multi-unit property: update the specific unit
            let unitFound = false;
            const updatedUnits = units.map((u: any) => {
              if (u.id === unitId || u.unitName === unitId || u.id === invite.relatedId) {
                unitFound = true;
                return {
                  ...u,
                  currentTenantId: portalUserDocId,
                  tenantId: portalUserDocId,
                  tenantEmail: email,
                  tenantName: tenantName,
                  tenantPhone: invite.inviteePhone || u.tenantPhone,
                };
              }
              return u;
            });
            if (unitFound) {
              await ctx.runMutation(internal.portals.linkPortalUserToProperty, {
                propertyId: property._id,
                updates: { units: updatedUnits },
              });
            }
          } else {
            // Single property (no units or no unitId): update property-level tenant
            await ctx.runMutation(internal.portals.linkPortalUserToProperty, {
              propertyId: property._id,
              updates: {
                currentTenantId: portalUserDocId,
                tenantId: portalUserDocId,
                tenantEmail: email,
                tenantName: tenantName,
                tenantPhone: invite.inviteePhone,
              },
            });
          }
        }
      } catch (linkErr) {
        // Non-blocking: if linking fails, the user can still access the portal.
        // getTenantInfo will try to find them by email as a fallback.
        console.warn("Portal user-property linking failed:", linkErr);
      }
    }

    // 4. Mark invite as accepted (including terms acceptance timestamp)
    await ctx.runMutation(internal.portals.updateInviteRecord, {
      inviteId: invite._id,
      updates: {
        status: "accepted",
        acceptedAt: Date.now(),
        termsAcceptedAt: Date.now(),
        updatedAt: Date.now(),
        // Clear token to prevent replay attacks — the invite is now consumed
        token: undefined,
      },
    });

    // 4.5. For CLIENT invites, link the portal user to their contact record.
    // This patches the contact's `userId` field so getClientContactByUserId
    // can find it — without this, the portal user can't see their matters
    // even though the contact + matter linkage was created at invite time.
    if (invite.portalType === "client" && portalUserDocId) {
      try {
        await ctx.runMutation(internal.portals.linkPortalUserToContact, {
          firmId: invite.firmId,
          userId: portalUserDocId,
          email,
          name: args.name || invite.inviteeName || undefined,
        });
      } catch (e) {
        // Non-blocking — the user can still log in. The admin can manually
        // link the contact later if needed.
        console.warn("[setupPortalPassword] Contact linking failed:", (e as any)?.message);
      }
    }

    return { success: true, email };
  },
});

/**
 * selfHealClientContactLink — Called from the Client Portal on first load
 * when the contact lookup returns null. Patches the contact's `userId`
 * field using the current user's email/name, so the portal can find the
 * contact and show the user's matters.
 *
 * This is a back-fill for users who accepted invites BEFORE the
 * linkPortalUserToContact step was added to setupPortalPassword. It's
 * safe to call repeatedly — it's a no-op if the contact is already linked.
 */
export const selfHealClientContactLink = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userId: v.string(),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: firmId/userId were trusted — any caller could
    // relink another firm's contact records. Verify the caller is the
    // portal user themselves and firm-scoped.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userId: args.userId, userEmail: args.email });
    assertSameFirm(caller, args.firmId);
    const email = (args.email || "").toLowerCase().trim();
    if (!email && !args.name) return { contactId: null, linked: false };

    const allContacts = await ctx.db
      .query("contacts")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    // Find by email first, then by name
    let contact = email
      ? allContacts.find((c: any) => (c.email || "").toLowerCase() === email)
      : null;
    if (!contact && args.name) {
      contact = allContacts.find((c: any) =>
        (c.name || "").toLowerCase() === args.name!.toLowerCase()
      ) || null;
    }

    if (!contact) return { contactId: null, linked: false };

    // Patch the userId if missing or stale
    if (!(contact as any).userId || (contact as any).userId !== args.userId) {
      await ctx.db.patch(contact._id, {
        userId: args.userId,
        updatedAt: new Date().toISOString(),
      } as any);
    }
    return { contactId: String(contact._id), linked: true };
  },
});

/**
 * registerForPushNotifications — Called from the mobile app when the user
 * grants notification permission. Sets pushNotificationEnabled=true on the
 * user record so the backend knows to send push (and skip email) for this
 * user. This is the "smart delivery" switch: push OR email, not both.
 */
export const registerForPushNotifications = mutation({
  args: { sessionToken: v.optional(v.string()), userId: v.string() },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: userId was trusted — any caller could flip
    // another user's smart-delivery switch. Resolve the real user first.
    await resolveCaller(ctx, { sessionToken: args.sessionToken, userId: args.userId });
    const now = Date.now();
    try {
      await ctx.db.patch(args.userId as any, {
        pushNotificationEnabled: true,
        pushNotificationRegisteredAt: now,
        updatedAt: new Date().toISOString(),
      } as any);
      return { success: true };
    } catch (err: any) {
      console.warn("[registerForPushNotifications] Failed:", err?.message);
      return { success: false, error: err?.message };
    }
  },
});

/**
 * unregisterFromPushNotifications — Called when the user revokes
 * notification permission or uninstalls the app. Clears the flag so
 * the backend falls back to email delivery.
 */
// Round 8 auth retrofit: unregisterFromPushNotifications was DELETED (zero callers,
// unauthenticated patch of any invite/user record by raw id).

/**
 * repairPortalUserFirmId — Repairs a portal user whose firmId is missing.
 * Called from the frontend when the portal detects it can't resolve a firmId.
 * Looks up the firm via invite records and user record, then patches the user.
 */
export const repairPortalUserFirmId = mutation({
  args: { email: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── R16 strict: SELF-REPAIR ONLY ─────────────────────────────────────
    // This mutation patches user records (role restore, firmId relink) and
    // previously accepted a bare caller-supplied email — anyone could patch
    // any user. Now the caller must present a valid bearer session AND be
    // the account owner (the email arg must match the session's user).
    // Called from (a) the frontend "Repair My Account" flow with the
    // resident's own bearer and (b) verifyLogin's auto-repair with the
    // just-issued session token for the same user.
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken });
    const callerEmail = String((caller as any).tokenIdentifier || (caller as any).email || "").toLowerCase().trim();
    if (callerEmail !== args.email.toLowerCase().trim()) {
      throw new Error("Unauthorized. You can only repair your own account.");
    }

    const email = args.email.toLowerCase().trim();

    // 1. Find the user
    const user = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", email))
      .first();

    if (!user) return { success: false, message: "User not found." };

    // 1.5. If the user's role is "Pending" (from deletePortalInviteAndCleanup),
    // we also need to restore their role so they can access the portal.
    // Determine the correct role from invite records or user's product field.
    const needsRoleRestore = (user as any).role === "Pending";
    const userProduct = (user as any).product;

    // 1.6. If firmId is set, verify it's valid by checking if the user has
    // properties in that firm. A wrong firmId (from a previous firm) causes
    // getTenantInfo to search the wrong firm and return empty results.
    if (user.firmId) {
      const firmProperties = await ctx.db
        .query("properties")
        .withIndex("by_firm", (q) => q.eq("firmId", user.firmId!))
        .take(2000);

      // Check if the user is linked to any property in this firm
      const userId = String(user._id);
      let foundInFirm = false;
      for (const prop of firmProperties) {
        const propTenantId = (prop as any).currentTenantId || (prop as any).tenantId;
        const propTenantEmail = ((prop as any).rentalDetails?.tenantEmail || (prop as any).tenantEmail || "").toLowerCase();
        if (propTenantId === userId || propTenantId === email ||
            (propTenantEmail && email && propTenantEmail === email)) {
          foundInFirm = true;
          break;
        }
        const units = (prop as any).units || [];
        for (const unit of units) {
          const unitTenantId = unit.currentTenantId || unit.tenantId;
          const unitTenantEmail = (unit.tenantEmail || '').toLowerCase();
          if (unitTenantId === userId || unitTenantId === email ||
              (unitTenantEmail && email && unitTenantEmail === email)) {
            foundInFirm = true;
            break;
          }
        }
        if (foundInFirm) break;
      }

      if (foundInFirm) {
        // firmId is valid — user has properties in this firm
        // Still restore role if needed
        if (needsRoleRestore) {
          const invites = await ctx.db
            .query("portal_invites")
            .withIndex("by_email", (q) => q.eq("inviteeEmail", email))
            .take(100);
          const activeInvite = invites.find(inv => inv.status !== 'revoked' && inv.firmId);
          const portalRole = activeInvite?.portalType === 'client' ? 'Client' : 'Tenant';
          await ctx.db.patch(user._id, {
            role: portalRole,
            isVerified: true,
            emailVerified: true,
          } as any);
          return { success: true, firmId: user.firmId, message: "firmId valid, role restored." };
        }
        return { success: true, firmId: user.firmId, message: "firmId already set and valid." };
      }

      // firmId is set but user has NO properties in that firm — it's stale/wrong.
      // Continue below to find the correct firmId from invite/property records.
    }

    // 2. Try to find firmId from invite records
    const invites = await ctx.db
      .query("portal_invites")
      .withIndex("by_email", (q) => q.eq("inviteeEmail", email))
      .take(100);

    const sorted = invites
      .filter(inv => inv.firmId)
      .sort((a, b) => {
        const aActive = a.status !== 'revoked' ? 1 : 0;
        const bActive = b.status !== 'revoked' ? 1 : 0;
        if (aActive !== bActive) return bActive - aActive;
        return (b._creationTime || 0) - (a._creationTime || 0);
      });

    const foundFirmId = sorted[0]?.firmId;

    if (foundFirmId) {
      const portalProduct = sorted[0].portalType === 'client' ? 'legal' : 'property';
      const portalRole = sorted[0].portalType === 'client' ? 'Client' : 'Tenant';
      const patchData: any = {
        firmId: foundFirmId,
        product: portalProduct,
      };
      // Also restore role and verification if the user was reset by deletePortalInviteAndCleanup
      if (needsRoleRestore) {
        patchData.role = portalRole;
        patchData.isVerified = true;
        patchData.emailVerified = true;
      }
      await ctx.db.patch(user._id, patchData);
      return { success: true, firmId: foundFirmId, message: "firmId repaired from invite record." + (needsRoleRestore ? " Role restored." : "") };
    }

    // 3. Try to find firmId from property records
    const allProperties = await ctx.db.query("properties").take(2000);
    for (const prop of allProperties) {
      const propTenantId = (prop as any).currentTenantId || (prop as any).tenantId;
      if (String(propTenantId).toLowerCase() === email && prop.firmId) {
        const patchData: any = {
          firmId: prop.firmId,
          product: 'property',
        };
        if (needsRoleRestore) {
          patchData.role = 'Tenant';
          patchData.isVerified = true;
          patchData.emailVerified = true;
        }
        await ctx.db.patch(user._id, patchData);
        return { success: true, firmId: prop.firmId, message: "firmId repaired from property record." + (needsRoleRestore ? " Role restored." : "") };
      }
      const units = (prop as any).units || [];
      for (const unit of units) {
        const unitTenantEmail = (unit.tenantEmail || '').toLowerCase();
        if (unitTenantEmail === email && prop.firmId) {
          const patchData: any = {
            firmId: prop.firmId,
            product: 'property',
          };
          if (needsRoleRestore) {
            patchData.role = 'Tenant';
            patchData.isVerified = true;
            patchData.emailVerified = true;
          }
          await ctx.db.patch(user._id, patchData);
          return { success: true, firmId: prop.firmId, message: "firmId repaired from property unit record." + (needsRoleRestore ? " Role restored." : "") };
        }
      }
    }

    return { success: false, message: "Could not find firmId from any source." };
  },
});

/**
 * relinkPortalUserToProperty — Self-healing mutation that re-links a portal user
 * to their property/unit if the currentTenantId link is broken.
 *
 * This is called from the frontend when getTenantInfo returns empty results
 * (tenant not found in any property). It searches all properties for a matching
 * tenant by email and updates the currentTenantId to the user's Convex _id.
 */
export const relinkPortalUserToProperty = mutation({
  args: { email: v.string(), firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: this mutation REWRITES PROPERTY TENANCY LINKS and was
    //    callable by anyone for any email in any firm. Portal auth: the
    //    caller may only relink THEMSELVES (a foreign email is rebound to
    //    the session's own) and only inside their own firm.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const emailLower = String((caller as any).email || args.email || "").toLowerCase().trim();

    // Find the user by email
    const user = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", emailLower))
      .first();

    if (!user) return { success: false, message: "User not found." };

    const userId = String(user._id);

    // Search all properties for this firm
    const properties = await ctx.db
      .query("properties")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    let linked = false;

    for (const prop of properties) {
      const units = (prop as any).units || [];
      let needsUpdate = false;

      if (units.length > 0) {
        // Multi-unit property: check each unit for email match
        const updatedUnits = units.map((u: any) => {
          const unitTenantEmail = (u.tenantEmail || '').toLowerCase();
          const unitTenantId = u.currentTenantId || u.tenantId;

          // Match by email or by currentTenantId that's an email (not a Convex _id)
          const matchesByEmail = unitTenantEmail === emailLower;
          const matchesById = unitTenantId === emailLower || unitTenantId === userId;
          const hasStaleLink = unitTenantId && unitTenantId !== userId &&
              !unitTenantId.startsWith("k") && unitTenantId.includes("@");

          if ((matchesByEmail || matchesById || hasStaleLink) && u.currentTenantId !== userId) {
            needsUpdate = true;
            return {
              ...u,
              currentTenantId: userId,
              tenantId: userId,
              tenantEmail: emailLower,
            };
          }
          return u;
        });

        if (needsUpdate) {
          await ctx.db.patch(prop._id, { units: updatedUnits } as any);
          linked = true;
        }
      } else {
        // Single property: check property-level tenant
        const propTenantId = (prop as any).currentTenantId || (prop as any).tenantId;
        const propTenantEmail = ((prop as any).rentalDetails?.tenantEmail || (prop as any).tenantEmail || "").toLowerCase();

        const matchesByEmail = propTenantEmail === emailLower;
        const matchesById = propTenantId === emailLower || propTenantId === userId;

        if ((matchesByEmail || matchesById) && propTenantId !== userId) {
          await ctx.db.patch(prop._id, {
            currentTenantId: userId,
            tenantId: userId,
            tenantEmail: emailLower,
          } as any);
          linked = true;
        }
      }
    }

    return { success: true, linked, message: linked ? "Portal user re-linked to property." : "No matching property found to link." };
  },
});

// ─── Scheduled Messages ─────────────────────────────────────────────────

export const getScheduledMessagesByFirm = query({
  args: { firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): unauthenticated firm read → staff auth + firm binding.
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    assertSameFirm(auth.user, args.firmId);
    return await ctx.db
      .query("scheduled_messages")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .order("desc")
      .take(500);
  },
});

export const createScheduledMessage = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    propertyId: v.optional(v.string()),
    unitId: v.optional(v.string()),
    tenantIds: v.optional(v.array(v.string())),
    messageType: v.string(),
    channel: v.union(v.literal("whatsapp"), v.literal("email"), v.literal("sms")),
    content: v.string(),
    scheduledFor: v.number(),
    isAutomation: v.optional(v.boolean()),
    triggeredBy: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    // MESSAGES UX FIX (2026-09-14): the Scheduled tab's form previously
    // created rows with NO resolvable recipient (tenantIds empty) — the cron
    // could only fail them with "no email address could be resolved". The
    // dispatch path already prefers the contact embedded at scheduling
    // time (recipientEmail/recipientPhone), so the form now passes it.
    recipientEmail: v.optional(v.string()),
    recipientPhone: v.optional(v.string()),
    recipientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: firmId was trusted — any caller could schedule
    // messages into another firm's pipeline.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
    // MESSAGES UX FIX: reject rows the dispatch cron could never deliver —
    // a scheduled message with no resolvable recipient is a silent failure.
    const hasTenantRecipients = !!(args.tenantIds && args.tenantIds.length > 0);
    if (args.channel === "email" && !args.recipientEmail && !hasTenantRecipients) {
      throw new Error("Enter the recipient's email address (or select recipients) to schedule an email.");
    }
    if (args.channel === "whatsapp" && !args.recipientPhone && !hasTenantRecipients) {
      throw new Error("Enter the recipient's phone number (or select recipients) to schedule a WhatsApp message.");
    }
    if (args.scheduledFor <= Date.now()) {
      throw new Error("Pick a future date and time — messages due now are sent immediately from the compose window.");
    }
    const { sessionToken: _st, ...record } = args;
    const now = Date.now();
    return await ctx.db.insert("scheduled_messages", {
      ...record,
      triggeredBy: args.triggeredBy || caller.email || undefined,
      status: "scheduled",
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const cancelScheduledMessage = mutation({
  args: { sessionToken: v.optional(v.string()), messageId: v.id("scheduled_messages"), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: bare-id patch — verify caller owns the message.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const message = await ctx.db.get(args.messageId);
    if (!message) throw new Error("Scheduled message not found");
    assertSameFirm(caller, message.firmId as any);
    await ctx.db.patch(args.messageId, {
      status: "cancelled",
      updatedAt: Date.now(),
    });
  },
});

/**
 * ROUND 53 (owner spec 2026-12-06) — dispatcher-side recipient resolution.
 *
 * The pre-Round-53 dispatcher resolved every tenantId through
 * getUser({tokenIdentifier}) — which NEVER matches the custom user ids the
 * lawyer reminder rows carry (and read phone fields the users table didn't
 * have), so court/event reminders to assigned lawyers failed with "No phone
 * number could be resolved" on every dispatch. Resolution order now:
 *   1. USERS (by custom id, then Convex _id) — the lawyer/team reminders;
 *      the WhatsApp leg is gated by notificationPreferences.whatsapp
 *      (default true) and the number is the purpose-specific
 *      whatsappNumber (phone as fallback), E.164 digits.
 *   2. CONTACTS (by custom id) — the Atrium tenant sends; contact rows
 *      honour message_opt_outs (checked below), not user preferences.
 *   3. Legacy getUser({tokenIdentifier}) — pre-Round-53 rows only.
 */
interface ReminderRecipient {
  id: string;
  name?: string | null;
  email?: string | null;
  /** E.164 digits (no "+") — the Meta-ready WhatsApp destination. */
  whatsappNumber: string | null;
  whatsappOptIn: boolean;
  emailOptIn: boolean;
}

async function resolveReminderRecipients(ctx: any, msg: any): Promise<ReminderRecipient[]> {
  const ids: string[] = Array.isArray(msg?.tenantIds) ? msg.tenantIds.map(String) : [];
  if (ids.length === 0) return [];
  let candidates: any = null;
  try {
    candidates = await ctx.runQuery(internal.myFunctions.getReminderRecipientCandidates, {
      firmId: String(msg.firmId),
      ids,
    });
  } catch { /* best-effort — the legacy lookup below still runs */ }
  const out: ReminderRecipient[] = [];
  const seen = new Set<string>();
  const pushUser = (u: any, key: string) => {
    if (!u || seen.has(key)) return;
    seen.add(key);
    out.push({
      id: key,
      name: u.name ?? null,
      email: u.email ?? null,
      whatsappNumber: userWhatsAppNumber(u),
      whatsappOptIn: userWhatsAppOptIn(u),
      emailOptIn: userEmailRemindersOn(u),
    });
  };
  const pushContact = (c: any, key: string) => {
    if (!c || seen.has(key)) return;
    seen.add(key);
    const raw = (c.phone || "").toString();
    out.push({
      id: key,
      name: c.name ?? null,
      email: c.email ?? null,
      whatsappNumber: raw ? normaliseNgPhone(raw) || null : null,
      // Contacts have no per-channel user prefs — message_opt_outs (the
      // dispatch-time opt-out checked below) governs them.
      whatsappOptIn: true,
      emailOptIn: true,
    });
  };
  for (const id of ids) {
    const u = (candidates?.users || []).find(
      (x: any) => String(x.id) === id || String(x._id) === id,
    );
    if (u) { pushUser(u, id); continue; }
    const c = (candidates?.contacts || []).find(
      (x: any) => String(x.id) === id || String(x._id) === id,
    );
    if (c) { pushContact(c, id); continue; }
    // Legacy fallback: pre-Round-53 rows carrying portal tokenIdentifiers.
    try {
      const tenant: any = await ctx.runQuery(api.myFunctions.getUser, { tokenIdentifier: id });
      if (tenant) pushUser(tenant, id);
    } catch { /* unresolved — the caller surfaces "no recipient" honestly */ }
  }
  return out;
}

/**
 * processScheduledMessages — Internal ACTION called by cron every 5 minutes.
 * Finds all scheduled messages whose scheduledFor time has passed and
 * ACTUALLY SENDS them via the appropriate channel (Brevo email / Chakra WhatsApp).
 * Then creates a portal_message in the recipient's conversation so the sent
 * message appears in All Conversations.
 *
 * NOTE: This was previously an internalMutation which CANNOT call actions
 * (ctx.runAction). That's why messages were only marked as "sent" without
 * actually being delivered. Now it's an internalAction which CAN call
 * ctx.runAction to actually send via Brevo/Chakra.
 *
 * MESSAGES DELIVERY FIX (the false-"sent" bug): this dispatcher previously
 * (a) ignored the sendEmail/sendWhatsApp RESULT — provider failures return
 * { success: false } without throwing, so failed sends were marked "sent";
 * (b) resolved recipients via getUser(tokenIdentifier=tenantId), which
 * doesn't match how tenantIds are stored, so dispatch silently no-op'd;
 * (c) never corrected the linked automation_logs row. Now it verifies the
 * provider result, uses the contact embedded on the scheduled_message
 * (falling back to the user lookup), and writes the REAL outcome back to
 * both the scheduled_message and its automation_logs row.
 */
export const processScheduledMessages = internalAction({
  args: {},
  handler: withCronReporting("crons:processScheduledMessages", async (ctx, _args) => {
    const now = Date.now();
    // Recovery first: flip crashed "sending" rows back to "scheduled" so
    // this run picks them up (and the queue UI never shows a zombie send).
    await ctx.runMutation(internal.portals.reclaimStaleSending, {});
    // Query due messages via a helper query
    const dueMessages: any[] = await ctx.runQuery(internal.portals.getDueScheduledMessages, {});
    let processed = 0;
    let sent = 0;
    let failed = 0;
    // AUTOMATION DIGEST (2026-09-14): per-firm sent/failed tallies for this
    // dispatch run — after the loop, each firm with automation activity gets
    // ONE admin notification (in-app + push, Messages channel, deep-links to
    // the Scheduled tab). Firm names are cached per run for the resident
    // push titles in createConversationFromScheduled.
    const automationDigest = new Map<string, { sent: number; failed: number }>();
    const firmNamesByFirm = new Map<string, string>();
    const getFirmName = async (firmId: string): Promise<string> => {
      const key = String(firmId);
      if (firmNamesByFirm.has(key)) return firmNamesByFirm.get(key)!;
      let name = "PracticePro";
      try {
        name = (await ctx.runQuery(internal.automationEngine.getFirmName, { firmId: key })) || "PracticePro";
      } catch {}
      firmNamesByFirm.set(key, name);
      return name;
    };

    for (const msg of dueMessages) {
      try {
        // ATOMIC CLAIM (2026-09-14): mark "scheduled"→"sending" BEFORE any
        // provider call. Overlapping processor runs can no longer both send
        // the same row — the second claim returns alreadyClaimed and skips.
        const claim: any = await ctx.runMutation(internal.portals.claimScheduledMessage, { messageId: msg._id });
        if (!claim?.claimed) {
          continue;
        }

        // DISPATCH-TIME OPT-OUT (defense in depth): the engine checks at
        // enqueue, but a recipient may have unsubscribed since the row was
        // queued — honour it here too, even for rows queued before opt-out.
        const optOutKey = (msg.recipientEmail || msg.recipientPhone || "").toString().toLowerCase();
        if (msg.isAutomation && optOutKey) {
          try {
            const optedOut = await ctx.runQuery(internal.automationEngine.isContactOptedOut, {
              firmId: msg.firmId, contactKey: optOutKey,
            });
            if (optedOut) {
              await ctx.runMutation(internal.portals.updateScheduledMessageStatus, {
                messageId: msg._id,
                status: "cancelled",
                failureReason: "recipient_opted_out",
              });
              continue;
            }
          } catch {}
        }

        let sendSuccess = false;
        let sendError = '';
        // MAPPED failure class (Task 39/Item 1) — carried through to the
        // automation_log so the Sent tab shows the mapped reason.
        let sendErrorClass: string | undefined;
        let providerMessageId: string | undefined;

        // ── Actually send the message via the appropriate channel ──
        if (msg.channel === "email") {
          // Recipient emails: the contact embedded at scheduling time
          // (preferred), else fall back to resolving each tenantId.
          const emails: { email: string; name?: string }[] = [];
          if (msg.recipientEmail) {
            emails.push({ email: msg.recipientEmail, name: msg.recipientName });
          } else if (msg.tenantIds && msg.tenantIds.length > 0) {
            // ROUND 53: resolve ids → users (channel preference honoured)
            // → contacts → legacy tokenIdentifiers.
            const recipients = await resolveReminderRecipients(ctx, msg);
            for (const rcpt of recipients) {
              if (!rcpt.emailOptIn) continue;
              if (rcpt.email) emails.push({ email: rcpt.email, name: rcpt.name || undefined });
            }
          }
          if (emails.length === 0) {
            sendError = sendError || "No email address could be resolved for this message";
          }
          // AUTOMATED-EMAIL BRANDING (2026-09-14): system-sent emails wear the
          // letterhead + the footer the user specified — "this is an automated
          // message", an unsubscribe link, and a small "Powered by PracticePro
          // Systems" line. Manual sends keep their composer-provided HTML.
          // 2026-12-13 (owner spec): the branded shell now applies by MESSAGE
          // TYPE too (a payment receipt is a resident-facing automated notice
          // even when the row wasn't engine-enqueued), and resident/client
          // message types gain a "Go to Portal" CTA deep-linked to the
          // portal login with the recipient's email prefilled — never the
          // marketing landing page.
          let firmNameForEmail = "PracticePro";
          const typeIsAutomatedShell = !!msg.isAutomation || RESIDENT_MESSAGE_TYPES.has(String(msg.messageType)) || CLIENT_MESSAGE_TYPES.has(String(msg.messageType));
          if (typeIsAutomatedShell) {
            firmNameForEmail = await getFirmName(String(msg.firmId));
          }
          for (const rcpt of emails) {
            try {
              // VERIFY the provider result — a returned failure is NOT an
              // exception, it must be checked explicitly.
              const result: any = await ctx.runAction(internal.communications.sendEmailCore, {
                firmId: msg.firmId,
                to: rcpt.email,
                toName: rcpt.name || rcpt.email,
                subject: msg.messageType ? `${msg.messageType.replace(/_/g, ' ')}` : 'Message from your Property Manager',
                htmlContent: typeIsAutomatedShell
                  ? buildAutomatedEmailHtml({
                      firmId: String(msg.firmId),
                      firmName: firmNameForEmail,
                      body: msg.content,
                      contactKey: rcpt.email.toLowerCase(),
                      // Transactional receipts keep the unsubscribe footer
                      // (includeUnsubscribe false keeps the "concerns your
                      // tenancy" line) but still get the branded shell +
                      // portal CTA.
                      ...(msg.messageType === "payment_receipt" ? { includeUnsubscribe: false } : {}),
                      portalCta: portalCtaForMessageType(msg.messageType, rcpt.email),
                    })
                  : `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:20px;"><p style="white-space:pre-line;">${msg.content}</p></div>`,
              });
              if (result?.success && !result?.simulated) {
                sendSuccess = true;
                providerMessageId = result?.messageId || providerMessageId;
              } else {
                sendError = result?.error || 'Email send failed';
                console.warn(`[processScheduledMessages] Email failed for ${rcpt.email}:`, sendError);
              }
            } catch (emailErr: any) {
              sendError = emailErr?.message || 'Email send failed';
              console.warn(`[processScheduledMessages] Email failed for ${rcpt.email}:`, sendError);
            }
          }
        } else if (msg.channel === "whatsapp") {
          // Recipient phones: embedded contact first, else tenantId lookup.
          const phones: string[] = [];
          if (msg.recipientPhone) {
            phones.push(msg.recipientPhone);
          } else if (msg.tenantIds && msg.tenantIds.length > 0) {
            // ROUND 53 (owner spec 2026-12-06): users first (lawyer/team
            // reminder rows — notificationPreferences.whatsapp gates the leg,
            // whatsappNumber is the destination), then contacts (Atrium
            // tenants), then the legacy tokenIdentifier lookup. THIS is the
            // fix that makes the lawyer court/event reminders resolvable at
            // dispatch time — the pre-Round-53 lookup never matched a custom
            // user id and the users table had no phone fields at all.
            const recipients = await resolveReminderRecipients(ctx, msg);
            for (const rcpt of recipients) {
              if (!rcpt.whatsappOptIn) continue; // user turned the channel off
              if (rcpt.whatsappNumber) phones.push(rcpt.whatsappNumber);
            }
            if (phones.length === 0 && recipients.length > 0 && recipients.every((r) => !r.whatsappOptIn)) {
              sendError = sendError || "Recipient(s) have WhatsApp reminders turned off (notificationPreferences.whatsapp = false)";
            }
          }
          if (phones.length === 0) {
            sendError = sendError || "No phone number could be resolved for this message";
          }
          for (const phone of phones) {
            try {
              // VERIFY the provider result — see email branch.
              // 2026-09-12: pass `fallback` so a free-form rejection (Meta
              // error 131047 — resident hasn't replied within 24h) retries
              // with the firm's mapped template. THIS was the gap: every
              // cron reminder went out free-form only and failed silently
              // outside the 24-hour window.
              const msgAny = msg as any;
              const result: any = await ctx.runAction(internal.communications.sendWhatsAppCore, {
                firmId: msg.firmId,
                to: phone,
                messageText: msg.content,
                fallback: {
                  messageType: msg.messageType,
                  templateVarsData: {
                    ...(msgAny.templateData || {}),
                    tenantName: msgAny.templateData?.tenantName || msg.recipientName || undefined,
                    messageText: msgAny.templateData?.messageText || msg.content,
                  },
                },
              });
              if (result?.success && !result?.simulated) {
                sendSuccess = true;
                providerMessageId = result?.messageId || providerMessageId;
              } else {
                sendError = result?.error || 'WhatsApp send failed';
                sendErrorClass = result?.errorClass;
                console.warn(`[processScheduledMessages] WhatsApp failed for ${phone}:`, sendError);
              }
            } catch (waErr: any) {
              sendError = waErr?.message || 'WhatsApp send failed';
              console.warn(`[processScheduledMessages] WhatsApp failed for ${phone}:`, sendError);
            }
          }
        } else if (msg.channel === "sms") {
          sendError = "SMS provider not configured";
        } else {
          sendError = "Unknown channel";
        }

        // ── Update the scheduled message status ──
        if (sendSuccess) {
          await ctx.runMutation(internal.portals.updateScheduledMessageStatus, {
            messageId: msg._id,
            status: "sent",
            sentAt: now,
          });
          sent++;
        } else {
          await ctx.runMutation(internal.portals.updateScheduledMessageStatus, {
            messageId: msg._id,
            status: "failed",
            failureReason: sendError || "No recipients or unknown channel",
          });
          failed++;
        }

        // ── Correct the linked automation_log to the REAL outcome ──
        // Without this, the Messages screen keeps showing the optimistic
        // pre-dispatch status forever, even when delivery failed.
        if (msg.automationLogId) {
          try {
            await ctx.runMutation(internal.sentry.updateAutomationLogStatus, {
              logId: msg.automationLogId,
              status: sendSuccess ? "sent" : "failed",
              errorMessage: sendSuccess ? undefined : (sendError || "Delivery failed"),
              errorClass: sendSuccess ? undefined : sendErrorClass,
              messageId: providerMessageId,
            });
          } catch (logPatchErr: any) {
            console.warn(`[processScheduledMessages] automation_log status update failed:`, logPatchErr?.message);
          }
        }

        // ── Wire sent message into All Conversations ──
        // Skip for non-portal messages (court reminders, etc.) where skipConversation is true
        if (sendSuccess && msg.tenantIds && msg.tenantIds.length > 0 && !msg.skipConversation) {
          await ctx.runMutation(internal.portals.createConversationFromScheduled, {
            firmId: msg.firmId,
            tenantIds: msg.tenantIds,
            content: msg.content,
            messageType: msg.messageType,
            propertyId: msg.propertyId,
            triggeredBy: msg.triggeredBy,
            // Automation provenance — stamps the thread message + drives
            // the "Automated" conversation tag (never a false "Replied").
            isAutomation: msg.isAutomation === true,
            scheduledMessageId: msg._id,
            workflowKey: (msg as any).workflowKey,
            stepKey: (msg as any).stepKey,
            firmName: firmNamesByFirm.get(String(msg.firmId)) || undefined,
          });
        }

        // ── Automation digest aggregation (admin accountability) ──
        // One notification per FIRM per dispatch run — never one per
        // message (a 100-unit estate must not receive 100 pushes at
        // 08:05). Fires after the loop via notifyAutomationDigest.
        if (msg.isAutomation === true) {
          const key = String(msg.firmId);
          const agg = automationDigest.get(key) || { sent: 0, failed: 0 };
          if (sendSuccess) agg.sent += 1; else agg.failed += 1;
          automationDigest.set(key, agg);
        }

        processed++;
      } catch (e: any) {
        console.error(`[processScheduledMessages] Failed for msg ${msg._id}:`, e?.message);
        try {
          await ctx.runMutation(internal.portals.updateScheduledMessageStatus, {
            messageId: msg._id,
            status: "failed",
            failureReason: e.message || "Unknown error",
          });
          if (msg.automationLogId) {
            await ctx.runMutation(internal.sentry.updateAutomationLogStatus, {
              logId: msg.automationLogId,
              status: "failed",
              errorMessage: e.message || "Unknown error",
            });
          }
        } catch {}
        failed++;
        // The per-message catch is ALSO a dispatch outcome — count it in the
        // digest so a firm whose sends exploded in exceptions still hears.
        if (msg.isAutomation === true) {
          const key = String(msg.firmId);
          const agg = automationDigest.get(key) || { sent: 0, failed: 0 };
          agg.failed += 1;
          automationDigest.set(key, agg);
        }
      }
    }

    // ── AUTOMATION DIGEST: notify each firm's admins (one notification per
    // firm per run). This is the accountability layer the user asked for —
    // "knowing when an automated message has been sent out" — without
    // per-message push spam. Failures are always included; an all-sent run
    // gets a calmer wording. Fire-and-forget per firm: a digest failure
    // must never fail the dispatch action.
    for (const [firmId, agg] of automationDigest) {
      if (agg.sent + agg.failed === 0) continue;
      try {
        await ctx.runMutation(internal.portals.notifyAutomationDigest, {
          firmId,
          sent: agg.sent,
          failed: agg.failed,
        });
      } catch (digestErr: any) {
        console.warn(`[processScheduledMessages] digest notify failed for ${firmId}:`, digestErr?.message);
      }
    }

    return { processed, sent, failed };
  },),
});

/**
 * getDueScheduledMessages — Internal query used by processScheduledMessages
 * to fetch messages whose scheduledFor time has passed.
 */
export const getDueScheduledMessages = internalQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const dueMessages = await ctx.db
      .query("scheduled_messages")
      .withIndex("by_status", (q) => q.eq("status", "scheduled"))
      .take(500);
    return dueMessages.filter((m) => m.scheduledFor <= now);
  },
});

/**
 * reclaimStaleSending — Internal mutation called at the START of every
 * processor run. Rows stuck in "sending" for >10 minutes (a crashed or
 * timed-out dispatch action) are flipped back to "scheduled" so the next
 * run retries them. Without this, one crash would strand a message in
 * "sending" forever while the queue UI shows it as perpetually dispatching.
 */
export const reclaimStaleSending = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - 10 * 60_000;
    const stale = await ctx.db
      .query("scheduled_messages")
      .withIndex("by_status", (q) => q.eq("status", "sending"))
      .take(100);
    let reclaimed = 0;
    for (const m of stale) {
      if ((m.updatedAt || m.scheduledFor || 0) < cutoff) {
        await ctx.db.patch(m._id, { status: "scheduled", updatedAt: Date.now() });
        reclaimed++;
      }
    }
    return { reclaimed };
  },
});

/**
 * claimScheduledMessage — Internal mutation: transactional claim of a due
 * row ("scheduled" → "sending"). Two overlapping processor runs fetch the
 * same due list; the SECOND claim finds the row already in "sending" and
 * returns alreadyClaimed=true, so only one run performs the actual provider
 * send. This closes the double-send window the old after-the-fact status
 * write left open for the entire duration of provider calls.
 */
export const claimScheduledMessage = internalMutation({
  args: { messageId: v.id("scheduled_messages") },
  handler: async (ctx, args) => {
    const m = await ctx.db.get(args.messageId);
    if (!m) return { claimed: false, alreadyClaimed: true, reason: "missing" };
    if (m.status !== "scheduled") return { claimed: false, alreadyClaimed: true, reason: m.status };
    await ctx.db.patch(args.messageId, { status: "sending", updatedAt: Date.now() });
    return { claimed: true, alreadyClaimed: false };
  },
});

/**
 * updateScheduledMessageStatus — Internal mutation to update a scheduled
 * message's status (sent/failed). Called by processScheduledMessages.
 */
export const updateScheduledMessageStatus = internalMutation({
  args: {
    messageId: v.id("scheduled_messages"),
    status: v.union(v.literal("sent"), v.literal("failed"), v.literal("cancelled")),
    sentAt: v.optional(v.number()),
    failureReason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    await ctx.db.patch(args.messageId, {
      status: args.status,
      sentAt: args.sentAt,
      failureReason: args.failureReason,
      updatedAt: now,
    });
  },
});

/**
 * createConversationFromScheduled — Internal mutation that creates a
 * portal_message in each recipient's conversation when a scheduled
 * message is successfully sent. This makes the sent message appear in
 * All Conversations alongside real-time messages.
 *
 * AUTOMATION TRACKING (2026-09-14, user directive "a robust system that
 * keeps everyone accountable and everything well tracked"):
 *   • Provenance: every engine-generated portal_message is stamped with
 *     isAutomation + scheduledMessageId + workflowKey/stepKey, and the
 *     conversation gets lastMessageIsAutomation — so the admin inbox shows
 *     an "Automated" tag instead of a misleading "Replied" (the founder was
 *     told a human replied when a scheduled robot had), and the thread can
 *     trace the message back to its delivery record.
 *   • Resident push: automated messages fire the SAME FCM push a manual
 *     admin reply does (Messages channel, per-conversation tag, badge =
 *     unread count, 90-char lock-screen preview) — previously residents
 *     only learned about automated notices on their next app open.
 */
export const createConversationFromScheduled = internalMutation({
  args: {
    firmId: v.string(),
    tenantIds: v.array(v.string()),
    content: v.string(),
    messageType: v.optional(v.string()),
    propertyId: v.optional(v.string()),
    triggeredBy: v.optional(v.string()),
    // Automation provenance (all optional — manual scheduled sends leave
    // them unset and behave exactly as before).
    isAutomation: v.optional(v.boolean()),
    scheduledMessageId: v.optional(v.id("scheduled_messages")),
    workflowKey: v.optional(v.string()),
    stepKey: v.optional(v.string()),
    firmName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    for (const tenantId of args.tenantIds) {
      try {
        const conversation = await getOrCreateConversation(ctx, {
          firmId: args.firmId,
          participantId: tenantId,
          participantRole: "Tenant",
          propertyId: args.propertyId,
        });
        const conversationId = String(conversation._id);

        await ctx.db.insert("portal_messages", {
          firmId: args.firmId,
          conversationId,
          senderId: args.triggeredBy || "system",
          senderName: "Automated",
          senderRole: "Admin",
          subject: args.messageType ? `Automated: ${args.messageType}` : "Scheduled Message",
          content: args.content,
          attachments: [],
          attachmentNames: [],
          propertyId: args.propertyId,
          status: "read",
          isRead: false,
          // Automation provenance — the audit trail (see docblock).
          isAutomation: args.isAutomation === true ? true : undefined,
          scheduledMessageId: args.scheduledMessageId,
          workflowKey: args.workflowKey,
          stepKey: args.stepKey,
          createdAt: now,
          updatedAt: now,
        });

        const nextUnread = ((conversation as any).unreadByParticipant || 0) + 1;
        await ctx.db.patch(conversation._id, {
          lastMessageAt: now,
          lastMessagePreview: `📤 ${args.content.substring(0, 70)}`.substring(0, 80),
          lastMessageBy: "admin",
          // Automated send → "Automated" tag, never a false "Replied".
          lastMessageIsAutomation: args.isAutomation === true ? true : false,
          unreadByParticipant: nextUnread,
          updatedAt: now,
        });

        // ── Resident push (same treatment as a manual admin reply) ──
        // Fire-and-forget: a push failure must never fail the send.
        // Smart categorization: Messages channel (MAX importance),
        // per-conversation tag so notices collapse into one tray row,
        // badge = the resident's unread count, body = real preview text.
        try {
          const preview = (args.content || "").replace(/\s+/g, " ").trim();
          const shortPreview = preview.length > 90 ? preview.slice(0, 89).trimEnd() + "…" : preview;
          const pushTitle = args.firmName || "Your property manager";
          await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
            userIds: [tenantId],
            title: pushTitle,
            body: shortPreview || "sent you an automated message",
            data: {
              type: "portal_reply",
              view: "messaging",
              conversationId,
              senderName: pushTitle,
            },
            channelId: "practicepro-messages",
            tag: `conversation:${conversationId}`,
            notificationCount: nextUnread,
          });
        } catch (pushErr: any) {
          console.warn("[createConversationFromScheduled] Resident push failed:", pushErr?.message);
        }
      } catch (err) {
        console.warn("[createConversationFromScheduled] Failed:", (err as any)?.message);
      }
    }
  },
});

// ─── Tenant Ledger for Portal ───────────────────────────────────────────

/**
 * getTenantInfo — Resolves the tenant's property/unit assignments using their
 * user ID and email. This is critical because the tenantId stored in
 * properties/units may be the user's Convex _id OR their email, depending
 * on how the invite was created. This query normalizes both cases.
 *
 * Returns: { tenantId, properties, units } where tenantId is the canonical
 * ID that should be used for all other portal queries.
 */
export const getTenantInfo = query({
  args: { firmId: v.string(), userId: v.string(), email: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): this was an unauthenticated tenant read — knowing a
    //    resident's email let anyone enumerate their properties/units.
    //    Portal auth + firm binding; the tenant identity (userId/email) is
    //    rebound to the session's own aliases when the caller-supplied
    //    values are not the caller's own (attacker-supplied victims' ids
    //    are dropped, the session's own keys still resolve legacy data).
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const aliases = portalCallerAliases(caller);
    if (!aliases.has(String(args.userId))) args.userId = String(caller._id);
    if (args.email && !aliases.has(String(args.email).toLowerCase())) args.email = String((caller as any).email || args.email);
    const emailLower = (args.email || "").toLowerCase().trim();

    // ESTATE COMMUNITY FEATURES — fetch the firm record so we can read
    // its settings.communityFeatures in the return. The resident portal
    // shows the Community tab only when at least one module is enabled.
    // args.firmId may be a Convex _id OR a legacy custom string id — try
    // ctx.db.get first (fast path for Convex _id), then fall back to a
    // filter query on the custom `id` field.
    let firm: any = null;
    try {
      firm = await ctx.db.get(args.firmId as any);
    } catch {}
    if (!firm) {
      firm = await ctx.db
        .query("firms")
        .filter((q: any) => q.eq(q.field("id"), args.firmId))
        .first();
    }
    const communityFeatures = firm?.settings?.communityFeatures || null;

    const properties = await ctx.db
      .query("properties")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    // Also resolve the user's Convex _id from their email, in case the
    // property record stores the _id but we were passed the email as userId
    let resolvedConvexId: string | null = null;
    if (emailLower) {
      const userByEmail = await ctx.db
        .query("users")
        .withIndex("by_token", (q) => q.eq("tokenIdentifier", emailLower))
        .first();
      if (userByEmail) {
        resolvedConvexId = String(userByEmail._id);
      }
    }

    // Build a set of all possible IDs that could match this tenant
    const possibleIds = new Set<string>();
    possibleIds.add(args.userId);
    if (emailLower) possibleIds.add(emailLower);
    if (resolvedConvexId) possibleIds.add(resolvedConvexId);

    // Search for tenant in properties using all possible IDs + email
    const tenantProperties: any[] = [];
    const tenantUnits: any[] = [];
    let resolvedTenantId = args.userId;

    for (const prop of properties) {
      // Check property-level tenant (legacy single-tenant model)
      const propTenantId = (prop as any).currentTenantId || (prop as any).tenantId;
      const propTenantEmail = ((prop as any).rentalDetails?.tenantEmail || (prop as any).tenantEmail || "").toLowerCase();

      const matchesProperty = possibleIds.has(propTenantId) ||
          possibleIds.has(String(propTenantId)) ||
          (propTenantEmail && emailLower && propTenantEmail === emailLower);

      if (matchesProperty) {
        tenantProperties.push({
          id: String(prop._id),
          name: (prop as any).name || prop.address || 'Unnamed Property',
          address: prop.address,
          tenantName: (prop as any).rentalDetails?.tenantName || (prop as any).tenantName || null,
        });
        if (propTenantId && !possibleIds.has(propTenantId)) {
          resolvedTenantId = propTenantId;
        }
      }

      // Check unit-level tenants (multi-unit model)
      const units = (prop as any).units || [];
      for (const unit of units) {
        const unitTenantId = unit.currentTenantId || unit.tenantId;
        const unitTenantEmail = (unit.tenantEmail || '').toLowerCase();

        const matchesUnit = possibleIds.has(unitTenantId) ||
            possibleIds.has(String(unitTenantId)) ||
            (unitTenantEmail && emailLower && unitTenantEmail === emailLower);

        if (matchesUnit) {
          // Resolve unit name with robust fallbacks:
          // Try name → unitName → label → "Unit {index+1}" → id as last resort
          const unitIdx = units.indexOf(unit);
          const resolvedUnitName = unit.name || unit.unitName || unit.label
            || (typeof unitIdx === 'number' && unitIdx >= 0 ? `Unit ${unitIdx + 1}` : null)
            || unit.id || null;
          tenantUnits.push({
            id: unit.id || unit._id,
            name: resolvedUnitName,
            unitName: resolvedUnitName,
            propertyId: String(prop._id),
            propertyName: (prop as any).name || prop.address || 'Unnamed Property',
            propertyAddress: prop.address,
            amenities: unit.amenities || [],
            tenantName: unit.tenantName || null,
          });
          if (unitTenantId && !possibleIds.has(unitTenantId)) {
            resolvedTenantId = unitTenantId;
          }
        }
      }
    }

    // Determine primary property/unit for this tenant (first match)
    // FIX: If no unit-level match was found but we have a property-level match,
    // try to find the unit on that property whose tenant matches. This handles
    // the legacy case where PMs linked tenants at the property level via
    // currentTenantId/tenantId/tenantEmail but didn't explicitly populate
    // the units array with a matching entry.
    let primaryUnit = tenantUnits.length > 0 ? tenantUnits[0] : null;

    // Fallback: search the primary property's units array for a matching tenant
    if (!primaryUnit && tenantProperties.length > 0) {
      const fallbackProp = tenantProperties[0];
      try {
        const propRecord: any = await ctx.db.get(fallbackProp.id as any);
        if (propRecord?.units && Array.isArray(propRecord.units)) {
          // Try to find a unit whose tenant matches
          const matchingUnit = propRecord.units.find((u: any) => {
            const uTenantId = u.currentTenantId || u.tenantId || u.tenantEmail?.toLowerCase();
            // FIX (TS2304): `email` was not in scope — the function defines
            // emailLower = (args.email || "").toLowerCase().trim()
            return possibleIds.has(String(uTenantId)) ||
                   (emailLower && u.tenantEmail?.toLowerCase() === emailLower);
          });
          // If no exact match but there's only 1 unit, use it (single-unit property)
          const fallbackUnit = matchingUnit || (propRecord.units.length === 1 ? propRecord.units[0] : null);
          if (fallbackUnit) {
            const resolvedUnitName = fallbackUnit.name || fallbackUnit.unitName || fallbackUnit.label || `Unit ${propRecord.units.indexOf(fallbackUnit) + 1}`;
            primaryUnit = {
              id: fallbackUnit.id || String(propRecord.units.indexOf(fallbackUnit)),
              name: resolvedUnitName,
              unitName: resolvedUnitName,
              label: fallbackUnit.label || resolvedUnitName,
              propertyId: String(propRecord._id),
              propertyName: (propRecord as any).name || propRecord.address || 'Unnamed Property',
              propertyAddress: propRecord.address,
              amenities: fallbackUnit.amenities || [],
              tenantName: fallbackUnit.tenantName || null,
            };
          }
        }
      } catch {}
    }

    // Fetch the full property record for the primary unit/property so we can
    // access rentCollectionMode (for Management-Only suppression in the portal).
    // Without this, the portal can't know whether to hide Pay Rent / Lease Agreement.
    let primaryPropertyRecord: any = null;
    if (primaryUnit?.propertyId) {
      try { primaryPropertyRecord = await ctx.db.get(primaryUnit.propertyId as any); } catch {}
    }
    if (!primaryPropertyRecord && tenantProperties.length > 0) {
      try { primaryPropertyRecord = await ctx.db.get(tenantProperties[0].id as any); } catch {}
    }

    const primaryProperty = primaryUnit
      ? { id: primaryUnit.propertyId, name: primaryUnit.propertyName, address: primaryUnit.propertyAddress }
      : tenantProperties.length > 0 ? tenantProperties[0] : null;

    // Resolve the canonical tenant name from the property/tenancy record
    // This is the source of truth — used by the portal to display the tenant's name
    const resolvedTenantName = primaryUnit?.tenantName
      || tenantProperties.find(p => p.tenantName)?.tenantName
      || null;

    // ─── ROUND B (H10): SERVER-SIDE OUTSTANDING BALANCE ───────────────────
    // The resident dashboard's "Outstanding Balance" card read
    // `tenantInfo.outstandingBalance` — a field this query NEVER returned, so
    // every defaulting resident saw "All Caught Up" / ₦0 regardless of
    // arrears. Now the figure is computed from the same obligations store the
    // dues tab, reminder engine and wallet auto-deduct use (service_charges):
    // for every charge of THIS tenant that is not PAID_FULLY, the outstanding
    // is (outstandingBalance ?? amount) minus any credit carried forward —
    // so the dashboard card, the Dues tab and the collections engine can
    // never disagree by construction.
    let outstandingBalance = 0;
    try {
      const firmCharges = await ctx.db
        .query("service_charges")
        .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
        .take(2000);
      for (const charge of firmCharges) {
        if (charge.serviceChargeStatus === "PAID_FULLY") continue;
        if (!charge.tenantId || !possibleIds.has(String(charge.tenantId))) continue;
        const owed = Math.max(0, roundMoney((charge.outstandingBalance ?? charge.amount) - (charge.creditCarriedForward ?? 0)));
        outstandingBalance = roundMoney(outstandingBalance + owed);
      }
    } catch { /* never block the portal shell on the arrears sum */ }

    return {
      tenantId: resolvedTenantId,
      properties: tenantProperties,
      units: tenantUnits,
      // Convenience fields for maintenance ticket creation
      primaryPropertyId: primaryProperty?.id || null,
      primaryUnitId: primaryUnit?.id || null,
      primaryPropertyName: primaryProperty?.name || (primaryProperty?.address ? primaryProperty.address.split(',')[0] : null),
      primaryUnitName: primaryUnit?.unitName || primaryUnit?.name || primaryUnit?.label || null,
      primaryPropertyAddress: primaryProperty?.address || null,
      // Per-property VMS override — AND-gated with firm-level portal_settings.vmsEnabled.
      // When false, residents of THIS property see "Feature Not Yet Active" even if
      // firm VMS is on. Defaults to true (backward compat for properties without the field).
      primaryPropertyVmsEnabled: primaryProperty?.automationSettings?.vmsEnabled ?? true,
      // ─── MANAGEMENT-ONLY SUPPORT ───────────────────────────────────
      // Exposes the property's rentCollectionMode so the portal can hide
      // Pay Rent, suppress Lease Agreement, and gray out service charge/
      // utility modules when the property is marked 'Management Only (No Rent)'.
      // Falls back to 'Full (Collect Rent)' for properties without the field.
      primaryRentCollectionMode: primaryPropertyRecord?.rentCollectionMode || 'Full (Collect Rent)',
      // ─── CORE SERVICES (Configurable-by-Default) ──────────────────
      // Per-property service toggles. When false, the service icon is
      // grayed out in the Resident Portal with a tooltip. Defaults to
      // all-active for backward compatibility.
      primaryCoreServices: {
        serviceCharge: primaryPropertyRecord?.coreServices?.serviceCharge ?? true,
        electricity: primaryPropertyRecord?.coreServices?.electricity ?? true,
        internet: primaryPropertyRecord?.coreServices?.internet ?? true,
        wasteManagement: primaryPropertyRecord?.coreServices?.wasteManagement ?? true,
      },
      // Custom fees configured by the property manager
      primaryCustomFees: primaryPropertyRecord?.customFees || [],
      // Canonical tenant name from the property record (source of truth)
      tenantName: resolvedTenantName,
      // ROUND B (H10): the resident's real arrears figure (see computation
      // above) — the dashboard card now displays actual outstanding dues.
      outstandingBalance,
      // ESTATE COMMUNITY FEATURES — surfaced so the resident portal can show
      // the Community tab only when at least one module is enabled by the
      // admin. Admin controls this via Settings → Estate Community.
      communityFeatures,
    };
  },
});

/**
 * resolveFirmFromInvite — Fallback for portal users whose firmId is missing.
 * Looks up the most recent portal invite for this email to find the firmId.
 * Also checks revoked invites as a last-resort fallback.
 * Also searches property records for a matching tenant email.
 *
 * NOTE: As of Task ID 9, the DELETE button hard-deletes invite records
 * (ctx.db.delete), so deleted invites no longer appear in this query's
 * results. The property-record fallback below handles the case where the
 * user was deleted and re-invited cleanly.
 */
export const resolveFirmFromInvite = query({
  args: { email: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: this was an UNAUTHENTICATED account-existence oracle —
    //    probing any email returned which firm that person belongs to (and
    //    confirm they are a resident/client of it). Every caller is a
    //    POST-LOGIN surface resolving the signed-in user's own firm, so it
    //    now requires a session and rebinds a foreign email to the caller's.
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const aliases = portalCallerAliases(caller);
    const probed = String(args.email || "").toLowerCase().trim();
    const email = aliases.has(probed)
      ? probed
      : String((caller as any).email || probed).toLowerCase().trim();

    // 1. Check portal_invites for the most recent invite with a firmId.
    //    (Includes revoked/accepted — REVOKE keeps the record; DELETE removes it.
    //    As of Task ID 9, DELETE uses ctx.db.delete so deleted records no longer
    //    appear here. The property-record fallback below handles deleted users.)
    const invites = await ctx.db
      .query("portal_invites")
      .withIndex("by_email", (q) => q.eq("inviteeEmail", email))
      .take(100);

    // Sort by creation time descending (most recent first)
    // Prefer active/accepted invites over revoked ones
    const sorted = invites.sort((a, b) => {
      // Active/accepted invites rank higher than revoked ones
      const aActive = a.status !== 'revoked' ? 1 : 0;
      const bActive = b.status !== 'revoked' ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      return (b._creationTime || 0) - (a._creationTime || 0);
    });
    const latestInvite = sorted.find(inv => inv.firmId);

    if (latestInvite?.firmId) {
      return {
        firmId: latestInvite.firmId,
        portalType: latestInvite.portalType,
        source: 'invite' as const,
      };
    }

    // 2. Check if the user has a firmId on their user record
    const user = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", email))
      .first();

    if (user?.firmId) {
      return {
        firmId: user.firmId,
        portalType: (user as any).product === 'atrium' ? 'resident' as const : 'client' as const,
        source: 'user_record' as const,
      };
    }

    // 3. Last-resort: search all properties for a unit/tenant matching this email
    //    This handles the edge case where invite records are missing but the
    //    tenant is linked to a property by email.
    const allProperties = await ctx.db.query("properties").take(2000);
    for (const prop of allProperties) {
      // Check property-level tenant
      const propTenantId = (prop as any).currentTenantId || (prop as any).tenantId;
      if (String(propTenantId).toLowerCase() === email) {
        if (prop.firmId) {
          return {
            firmId: prop.firmId,
            portalType: 'resident' as const,
            source: 'property' as const,
          };
        }
      }
      // Check unit-level tenants
      const units = (prop as any).units || [];
      for (const unit of units) {
        const unitTenantEmail = (unit.tenantEmail || '').toLowerCase();
        if (unitTenantEmail === email || String(unit.currentTenantId || unit.tenantId || '').toLowerCase() === email) {
          if (prop.firmId) {
            return {
              firmId: prop.firmId,
              portalType: 'resident' as const,
              source: 'property_unit' as const,
            };
          }
        }
      }
    }

    return null;
  },
});

export const getTenantLedger = query({
  args: { firmId: v.string(), tenantId: v.string(), email: v.optional(v.string()), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): unauthenticated tenant financial read — anyone who
    //    knew a resident's email could read their full ledger. Portal auth
    //    + firm binding + session-derived tenant identity.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const aliases = portalCallerAliases(caller);
    if (!aliases.has(String(args.tenantId))) args.tenantId = String(caller._id);
    if (args.email && !aliases.has(String(args.email).toLowerCase())) args.email = String((caller as any).email || "") || undefined;
    // Find all properties where this tenant is assigned
    const properties = await ctx.db
      .query("properties")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    // Collect all possible tenant IDs (direct ID + email + IDs from matching properties/units)
    const possibleTenantIds = new Set([args.tenantId]);

    // Also include the email as a possible tenantId, since ledger entries
    // might be stored with the email instead of the Convex _id
    if (args.email) {
      possibleTenantIds.add(args.email.toLowerCase());
    }

    // Also try to resolve the user's Convex _id from their email,
    // in case the tenantId is their _id but entries use the email
    if (args.email) {
      const user: any = await ctx.db
        .query("users")
        .withIndex("by_token", (q) => q.eq("tokenIdentifier", args.email!.toLowerCase()))
        .first();
      if (user) {
        possibleTenantIds.add(String(user._id));
      }
    }

    for (const prop of properties) {
      const propTenantId = (prop as any).currentTenantId || (prop as any).tenantId;
      if (propTenantId === args.tenantId || (args.email && propTenantId === args.email.toLowerCase())) {
        // Found a property — also check if units have different IDs
        if (propTenantId) possibleTenantIds.add(propTenantId);
      }
      const units = (prop as any).units || [];
      for (const unit of units) {
        const unitTenantId = unit.currentTenantId || unit.tenantId;
        const unitTenantEmail = (unit.tenantEmail || '').toLowerCase();
        if (unitTenantId === args.tenantId || (args.email && (unitTenantId === args.email.toLowerCase() || unitTenantEmail === args.email.toLowerCase()))) {
          if (unitTenantId) possibleTenantIds.add(unitTenantId);
          if (propTenantId && propTenantId !== args.tenantId) possibleTenantIds.add(propTenantId);
        }
      }
    }

    // Get ledger entries matching any of the possible tenant IDs
    const allLedger = await ctx.db
      .query("ledger_entries")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    // FINANCIAL LIFECYCLE (accounting-integrity round): voided and
    // test-marked entries never count toward what a resident owes — the
    // tenant's outstanding balance must not include the firm's reversal
    // annotations or its test noise.
    return allLedger.filter(e =>
      e.tenantId &&
      possibleTenantIds.has(e.tenantId) &&
      e.recordStatus !== "voided" &&
      e.recordStatus !== "test"
    );
  },
});

// ─── Tenant Service Charges (tenant-scoped replacement for sentry.getServiceChargesByFirm) ──
// SECURITY: The tenant portal previously called the FIRM-WIDE
// sentry.getServiceChargesByFirm and filtered client-side — leaking every
// other tenant's charges to anyone with a portal login. This endpoint
// filters SERVER-SIDE, returning only charges tied to the calling tenant
// (same possibleTenantIds resolution as getTenantLedger above).

export const getTenantServiceCharges = query({
  args: { firmId: v.string(), tenantId: v.string(), email: v.optional(v.string()), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): same class as getTenantLedger — portal auth + firm
    //    binding + session-derived tenant identity.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const scAliases = portalCallerAliases(caller);
    if (!scAliases.has(String(args.tenantId))) args.tenantId = String(caller._id);
    if (args.email && !scAliases.has(String(args.email).toLowerCase())) args.email = String((caller as any).email || "") || undefined;
    const properties = await ctx.db
      .query("properties")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    // Collect all possible tenant IDs (direct ID + email + resolved user _id
    // + ids discovered on matching properties/units)
    const possibleTenantIds = new Set<string>([args.tenantId]);
    if (args.email) possibleTenantIds.add(args.email.toLowerCase());
    if (args.email) {
      const user: any = await ctx.db
        .query("users")
        .withIndex("by_token", (q) => q.eq("tokenIdentifier", args.email!.toLowerCase()))
        .first();
      if (user) possibleTenantIds.add(String(user._id));
    }
    for (const prop of properties) {
      const propTenantId = (prop as any).currentTenantId || (prop as any).tenantId;
      if (propTenantId && (propTenantId === args.tenantId || (args.email && propTenantId === args.email.toLowerCase()))) {
        possibleTenantIds.add(propTenantId);
      }
      for (const unit of (prop as any).units || []) {
        const unitTenantId = unit.currentTenantId || unit.tenantId;
        if (unitTenantId && (unitTenantId === args.tenantId || (args.email && unitTenantId === args.email.toLowerCase()))) {
          possibleTenantIds.add(unitTenantId);
        }
      }
    }

    const allCharges = await ctx.db
      .query("service_charges")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(1000);

    // SERVER-SIDE tenant filter — other tenants' charges never leave the server
    return allCharges.filter((sc: any) => sc.tenantId && possibleTenantIds.has(sc.tenantId));
  },
});

// ─── Inbound Messages for Tenant Portal ─────────────────────────────────

export const getInboundMessagesByTenant = query({
  args: { tenantId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): unauthenticated tenant inbox read — anyone could
    //    read any resident's inbound messages. Portal auth + ownership
    //    binding (the requested tenantId must be the caller's own alias).
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, userId: args.tenantId });
    if (!portalCallerAliases(caller).has(String(args.tenantId))) {
      throw new Error("Not authorized: you can only view your own messages.");
    }
    const messages = await ctx.db
      .query("atrium_inbound_messages")
      .withIndex("by_tenant", (q) => q.eq("tenantId", args.tenantId))
      .order("desc")
      .take(500);

    // Fallback: also try by user's Convex _id if the tenantId looks like an email
    if (messages.length === 0 && args.tenantId.includes('@')) {
      const user: any = await ctx.db
        .query("users")
        .withIndex("by_token", (q) => q.eq("tokenIdentifier", args.tenantId.toLowerCase()))
        .first();
      if (user) {
        return await ctx.db
          .query("atrium_inbound_messages")
          .withIndex("by_tenant", (q) => q.eq("tenantId", String(user._id)))
          .order("desc")
          .take(500);
      }
    }

    return messages;
  },
});

// ─── Client Documents for Portal ────────────────────────────────────────

export const getClientDocuments = query({
  args: { firmId: v.string(), contactId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── V1-C (CP-1/CP-3): the client document vault was empty on both
    //    surfaces — this query rebound the contactId to the USER id (basic
    //    alias set) while matters key on the CONTACT id, so the matter
    //    match never hit; and had delivery worked, the projection would
    //    have exposed every unshared document's metadata. Now:
    //    portal auth + firm binding (unchanged), the SAME extended-alias
    //    resolution as the sibling reads (messages/activity/invoices —
    //    the established portal authentication pattern), server-side
    //    document visibility, and a read-side repair of the
    //    matterId/snapshot split-brain (V-MATTER-13) — no row is rewritten.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const { aliases, contact } = await portalCallerExtendedAliases(ctx, caller, args.firmId);
    if (!aliases.has(String(args.contactId))) args.contactId = contact ? String(contact._id) : String(caller._id);
    // Find matters for this contact (server-derived: the caller's own
    // matters only — the client's ownership of the associated matter is
    // established here, never by the caller's claim).
    const matters = await ctx.db
      .query("matters")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    const clientMatters = matters.filter(m => m.clientId === args.contactId);
    const matterIds = clientMatters.map(m => String(m._id));

    if (matterIds.length === 0) return [];

    // Get documents for those matters
    const allDocs = await ctx.db
      .query("documents")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(1000);

    // Also build a map of matterId -> matter title for enrichment
    const matterMap = new Map(clientMatters.map(m => [String(m._id), m.title || ""]));

    // V-MATTER-13 (read-side only): a document's matter linkage is stored
    // under EITHER convention — `matterId` (portal/batch uploads) or the
    // legacy `matter: {id, title}` snapshot (the main upload form). Resolve
    // across both, WITHOUT rewriting any historical row.
    const resolveDocMatter = (d: any): string | null => {
      if (d.matterId && matterIds.includes(String(d.matterId))) return String(d.matterId);
      const snap = d.matter as any;
      const snapId = snap?.id ? String(snap.id) : (typeof snap === "string" ? String(snap) : null);
      if (snapId && matterIds.includes(snapId)) return snapId;
      return null;
    };

    // CP-3: server-side visibility — a document reaches the client ONLY
    // when it was explicitly shared with them (isSharedWithClient) or they
    // uploaded it themselves (uploadedBy is one of the session caller's own
    // alias keys — the same person, session-derived). Staff-only and
    // unshared documents are excluded BEFORE the projection: their titles,
    // review/signature status and source never leave the server.
    return allDocs
      .map(d => ({ d, matterId: resolveDocMatter(d) }))
      .filter((row): row is { d: any; matterId: string } =>
        row.matterId !== null &&
        (row.d.isSharedWithClient === true || aliases.has(String(row.d.uploadedBy ?? ""))))
      .map(({ d, matterId }) => ({
        _id: d._id,
        title: d.title,
        matterId,
        matterTitle: matterMap.get(matterId) || null,
        dateFiled: d.dateFiled,
        isSharedWithClient: d.isSharedWithClient,
        clientReviewStatus: d.clientReviewStatus,
        isSignatureRequested: d.isSignatureRequested,
        source: d.source,
        createdAt: d.createdAt,
      }));
  },
});

// ─── Client Messages for Portal ─────────────────────────────────────────

export const getClientMessages = query({
  args: { firmId: v.string(), contactId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: unauthenticated client message read (bare contactId) → portal
    //    auth + firm binding + contactId rebound to the caller's own
    //    contact/user aliases (a foreign contactId returns nothing).
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const { aliases, contact } = await portalCallerExtendedAliases(ctx, caller, args.firmId);
    if (!aliases.has(String(args.contactId))) args.contactId = contact ? String(contact._id) : String(caller._id);
    // Find matters for this contact
    const matters = await ctx.db
      .query("matters")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    const clientMatters = matters.filter(m => m.clientId === args.contactId);
    const matterIds = clientMatters.map(m => String(m._id));

    if (matterIds.length === 0) return [];

    // Get client messages for those matters
    const allMessages = await ctx.db
      .query("clientMessages")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(500);

    // Build matter title map
    const matterMap = new Map(clientMatters.map(m => [String(m._id), m.title || ""]));

    // Collect unique author IDs to look up names
    const filteredMessages = allMessages.filter(m => matterIds.includes(m.matterId || ""));
    const authorIds = [...new Set(filteredMessages.map(m => m.authorId).filter(Boolean))];

    // Query firm users once and build a name map
    const firmUsers = await ctx.db
      .query("users")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(200);
    const authorNameMap = new Map<string, string>();
    for (const aid of authorIds) {
      const found = firmUsers.find(u => u.id === aid || u.tokenIdentifier === aid || String(u._id) === aid);
      if (found) authorNameMap.set(aid!, found.name || "");
    }

    return filteredMessages
      .sort((a, b) => {
        const tA = a.timestamp ? new Date(a.timestamp).getTime() : 0;
        const tB = b.timestamp ? new Date(b.timestamp).getTime() : 0;
        return tB - tA;
      })
      .slice(0, 50)
      .map(m => ({
        _id: m._id,
        matterId: m.matterId,
        matterTitle: matterMap.get(m.matterId || "") || "",
        authorId: m.authorId,
        authorName: authorNameMap.get(m.authorId || "") || "",
        content: m.content,
        timestamp: m.timestamp,
        isRead: m.isRead,
      }));
  },
});

// ─── Client Activity for Portal ─────────────────────────────────────────

export const getClientActivity = query({
  args: { firmId: v.string(), contactId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: unauthenticated client activity read (bare contactId) → portal
    //    auth + firm binding + contactId rebound to the caller's own
    //    contact/user aliases (a foreign contactId returns nothing).
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const { aliases, contact } = await portalCallerExtendedAliases(ctx, caller, args.firmId);
    if (!aliases.has(String(args.contactId))) args.contactId = contact ? String(contact._id) : String(caller._id);
    // Find matters for this contact
    const matters = await ctx.db
      .query("matters")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    const clientMatters = matters.filter(m => m.clientId === args.contactId);
    const matterIds = clientMatters.map(m => String(m._id));

    if (matterIds.length === 0) return [];

    // Get firm activity for those matters
    const allActivity = await ctx.db
      .query("firmActivity")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(500);

    return allActivity
      .filter(a => a.matterId && matterIds.includes(a.matterId))
      .sort((a, b) => {
        const tA = a.timestamp ? new Date(a.timestamp).getTime() : 0;
        const tB = b.timestamp ? new Date(b.timestamp).getTime() : 0;
        return tB - tA;
      })
      .slice(0, 10)
      .map(a => ({
        _id: a._id,
        userId: a.userId,
        userName: a.userName,
        action: a.action,
        targetType: a.targetType,
        targetName: a.targetName,
        matterId: a.matterId,
        timestamp: a.timestamp,
      }));
  },
});

// ─── Client Invoices for Portal ─────────────────────────────────────────

export const getClientInvoices = query({
  args: { firmId: v.string(), contactId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── V1-C (CP-5): this read previously returned the FULL invoice
    //    document to the client — voidReason, voidedByEmail, auditId,
    //    priorStatus, providerReference, paymentDetails and all — and
    //    with no recordStatus filter, voided and test invoices reached
    //    the portal as outstanding obligations. Now: recordStatus
    //    quarantine + a minimal client-safe projection. The invoice↔
    //    matter matching already handles both id conventions (the same
    //    read-side split-brain repair as documents).
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const { aliases, contact } = await portalCallerExtendedAliases(ctx, caller, args.firmId);
    if (!aliases.has(String(args.contactId))) args.contactId = contact ? String(contact._id) : String(caller._id);
    // Find matters for this contact
    const matters = await ctx.db
      .query("matters")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    // ─── V2 (V-FIN-1): the client↔matter relationship holds BOTH id
    //    conventions in live data. Matters created through the app store
    //    the contact's CUSTOM id (`c.id`, a UUID) in clientId; matters
    //    created through portal-era flows store the contact's CONVEX _id.
    //    The pre-V2 filter matched only the Convex _id, so every client
    //    whose matters used the app convention saw an EMPTY financials
    //    tab. Resolve against every shape the caller's contact actually
    //    has — verified against representative fixtures in
    //    tests/unit/roundV2FinancialTruth.test.ts.
    const clientContactIds = new Set<string>();
    if (contact) {
      if (contact._id) clientContactIds.add(String(contact._id));
      if ((contact as any).id) clientContactIds.add(String((contact as any).id));
    }
    // The caller may legitimately pass either shape (aliases already
    // verified it belongs to them).
    clientContactIds.add(String(args.contactId));
    for (const a of aliases) clientContactIds.add(String(a));

    const clientMatters = matters.filter(m => clientContactIds.has(String(m.clientId ?? "")));
    // ─── V2 (V-FIN-1): invoices reference matters by EITHER the matter's
    //    Convex _id (inv.matterId) or the matter's CUSTOM id (the
    //    matter:{id,title} snapshot the invoice forms persist). The match
    //    set must contain both shapes for every client matter.
    const matterIds = new Set<string>();
    const matterTitleById = new Map<string, string>();
    for (const m of clientMatters) {
      matterIds.add(String(m._id));
      if ((m as any).id) matterIds.add(String((m as any).id));
      matterTitleById.set(String(m._id), m.title || "");
      if ((m as any).id) matterTitleById.set(String((m as any).id), m.title || "");
    }

    if (matterIds.size === 0) return [];

    // Get invoices for those matters
    const allInvoices = await ctx.db
      .query("invoices")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(1000);

    const resolveInvMatter = (inv: any): string | null => {
      const matterField = inv.matter as any;
      const candidates = [
        inv.matterId ? String(inv.matterId) : null,
        matterField?.id ? String(matterField.id) : null,
        typeof matterField === "string" ? String(matterField) : null,
      ].filter(Boolean);
      for (const c of candidates) {
        if (matterIds.has(String(c))) return String(c);
      }
      return null;
    };

    // CP-5 filter: voided and test invoices are quarantined from the
    // client view entirely — they can never render as outstanding
    // obligations. `recordStatus` is the lifecycle authority; the 'Void'
    // status check is belt-and-braces for rows voided by pre-lifecycle
    // status flips that predate the recordStatus cluster.
    return allInvoices
      .map(inv => ({ inv, matterId: resolveInvMatter(inv) }))
      .filter((row): row is { inv: any; matterId: string } =>
        row.matterId !== null &&
        row.inv.recordStatus !== "voided" &&
        row.inv.recordStatus !== "test" &&
        row.inv.status !== "Void")
      // CP-5 projection: minimal client-safe invoice. The internal
      // lifecycle cluster (voidReason, voidedByEmail, voidedAt, auditId,
      // priorStatus, recordStatus), the Paystack integration fields
      // (provider, providerReference, paymentMethod), the `client` blob
      // and any paymentDetails beyond the three payment-instruction fields
      // are NEVER returned to the portal.
      //
      // V2 (V-FIN-1/12): paymentDetails is now projected as exactly the
      // three fields a client needs to pay by bank transfer (bankName,
      // accountNumber, accountName) — these are the same details a firm
      // prints on its invoice letterhead. `outstanding` is computed
      // SERVER-SIDE with the one contract so the portal never recomputes
      // money (the pre-V2 portal summed `inv.totalAmount || inv.amount` —
      // fields that do not exist on invoices — and showed ₦0 forever).
      .map(({ inv, matterId }) => ({
        _id: inv._id,
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        status: inv.status,
        issueDate: inv.issueDate,
        dueDate: inv.dueDate,
        paidDate: inv.paidDate,
        lineItems: inv.lineItems,
        subTotal: inv.subTotal,
        taxAmount: inv.taxAmount,
        total_amount: inv.total_amount,
        amountPaid: typeof inv.amountPaid === "number" ? inv.amountPaid : 0,
        outstanding: invoiceOutstanding(inv),
        paymentDetails: inv.paymentDetails ? {
          bankName: (inv.paymentDetails as any).bankName ?? null,
          accountNumber: (inv.paymentDetails as any).accountNumber ?? null,
          accountName: (inv.paymentDetails as any).accountName ?? null,
        } : null,
        matter: { id: matterId, title: matterTitleById.get(matterId) || "" },
      }));
  },
});

// ─── Client Financial Summary (V2 — V-FIN-1: the authoritative balance) ─────

/**
 * getClientFinancialSummary — the SERVER-COMPUTED outstanding balance for a
 * portal client. One definition (invoiceFinancials.computeClientFinancialSummary),
 * reused by every client-facing surface so five different formulas can never
 * disagree again: the dashboard hero card, the financials tab, the billing
 * tab, and anything future — all render THIS number.
 *
 * Voided/test records are excluded (annotations, not money), partially-paid
 * invoices contribute their true remainder, and past-due open invoices are
 * totalled separately as overdueBalance.
 */
export const getClientFinancialSummary = query({
  args: { firmId: v.string(), contactId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const { aliases, contact } = await portalCallerExtendedAliases(ctx, caller, args.firmId);
    if (!aliases.has(String(args.contactId))) args.contactId = contact ? String(contact._id) : String(caller._id);

    const matters = await ctx.db
      .query("matters")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    // Same dual-convention resolution as getClientInvoices (V-FIN-1).
    const clientContactIds = new Set<string>();
    if (contact) {
      if (contact._id) clientContactIds.add(String(contact._id));
      if ((contact as any).id) clientContactIds.add(String((contact as any).id));
    }
    clientContactIds.add(String(args.contactId));
    for (const a of aliases) clientContactIds.add(String(a));

    const clientMatters = matters.filter(m => clientContactIds.has(String(m.clientId ?? "")));
    if (clientMatters.length === 0) {
      return { outstandingBalance: 0, openInvoiceCount: 0, paidTotal: 0, overdueBalance: 0 };
    }

    const matterIds = new Set<string>();
    for (const m of clientMatters) {
      matterIds.add(String(m._id));
      if ((m as any).id) matterIds.add(String((m as any).id));
    }

    const allInvoices = await ctx.db
      .query("invoices")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(1000);

    const clientInvoices = allInvoices.filter((inv: any) => {
      if (inv.recordStatus === "voided" || inv.recordStatus === "test" || inv.status === "Void") return false;
      const matterField = inv.matter as any;
      const candidates = [
        inv.matterId ? String(inv.matterId) : null,
        matterField?.id ? String(matterField.id) : null,
        typeof matterField === "string" ? String(matterField) : null,
      ].filter(Boolean);
      return candidates.some((c: string | null) => c !== null && matterIds.has(c));
    });

    return computeClientFinancialSummary(clientInvoices as any);
  },
});
// ─── Client Contact Lookup for Portal ──────────────────────────────────────

/**
 * getClientContactByUserId — Finds the contact record for a portal client
 * using their user ID. This is needed because the DataProvider skips loading
 * firm data for portal users, so matterState.contacts is empty. The
 * ClientDashboard uses this to find the contactId needed for its portal queries.
 *
 * Also searches by email as a fallback — the contact's userId field might
 * not always match the user's Convex _id (e.g. if the contact was created
 * before the portal user account existed).
 */
export const getClientContactByUserId = query({
  args: { firmId: v.string(), userId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: unauthenticated contact-record read (name, email,
    //    phone, address) → portal auth + firm binding + userId rebound to
    //    the caller's own aliases — a foreign userId can only ever resolve
    //    the caller's own contact.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const aliases = portalCallerAliases(caller);
    if (!aliases.has(String(args.userId))) args.userId = String(caller._id);
    const contacts = await ctx.db
      .query("contacts")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    // First try matching by userId field
    let contact = contacts.find(c => c.userId === args.userId) || null;

    // If not found, try to match by looking up the user's email and matching
    // the contact's email field. This handles the case where the contact was
    // created before the portal user account existed.
    if (!contact) {
      // Try to look up the user by their Convex _id to get their email
      let user: any = null;
      try { user = await ctx.db.get(args.userId as any); } catch {}

      // If that didn't work, the userId might be an email-based tokenIdentifier
      if (!user) {
        user = await ctx.db
          .query("users")
          .withIndex("by_token", (q) => q.eq("tokenIdentifier", args.userId.toString()))
          .first();
      }

      const userEmail = user?.email?.toLowerCase();
      if (userEmail) {
        contact = contacts.find(c =>
          (c as any).email?.toLowerCase() === userEmail
        ) || null;
      }

      // Also try matching contact by userId against the user's _id as a string
      if (!contact && user) {
        const userDocId = String(user._id);
        contact = contacts.find(c => c.userId === userDocId) || null;
      }
    }

    return contact;
  },
});

/**
 * getClientMattersByUserId — Returns the matters for a portal client,
 * looking up the contact by userId first. This avoids the ClientDashboard
 * needing to depend on matterState (which is empty for portal users).
 *
 * Also searches by email as a fallback for the same reason as
 * getClientContactByUserId.
 */
export const getClientMattersByUserId = query({
  args: { firmId: v.string(), userId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: unauthenticated matter-list read → portal auth + firm
    //    binding + userId rebound to the caller's own aliases.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const aliases = portalCallerAliases(caller);
    if (!aliases.has(String(args.userId))) args.userId = String(caller._id);
    // Find the contact for this user
    const contacts = await ctx.db
      .query("contacts")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    let clientContact = contacts.find(c => c.userId === args.userId);

    // Fallback: search by email
    if (!clientContact) {
      let user: any = null;
      try { user = await ctx.db.get(args.userId as any); } catch {}
      if (!user) {
        user = await ctx.db
          .query("users")
          .withIndex("by_token", (q) => q.eq("tokenIdentifier", args.userId.toString()))
          .first();
      }
      const userEmail = user?.email?.toLowerCase();
      if (userEmail) {
        clientContact = contacts.find(c =>
          (c as any).email?.toLowerCase() === userEmail
        );
      }
      if (!clientContact && user) {
        clientContact = contacts.find(c => c.userId === String(user._id));
      }
    }

    if (!clientContact) return [];

    // Find matters for this contact
    const matters = await ctx.db
      .query("matters")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    // ─── V2 (V-FIN-1): matters hold EITHER the contact's Convex _id or its
    //    CUSTOM id in clientId (both conventions exist in live data — the
    //    app forms store the custom id, portal-era flows stored the _id).
    //    Match both; the single-shape filter returned [] for every client
    //    whose matters were created through the app forms.
    const contactIds = new Set<string>([String(clientContact._id)]);
    if ((clientContact as any).id) contactIds.add(String((clientContact as any).id));

    const clientMatters = matters
      .filter(m => contactIds.has(String(m.clientId ?? "")))
      // V3 (V-MATTER-4): archived matters are deliberately hidden from the
      // client portal — they exist for the firm's audit/restore workflow,
      // not as active client work.
      .filter(m => m.status !== "Archived");

    // ROUND 1 — C4 (client-safe order status, read-only): the client sees
    // ONLY counts (active + overdue compliance deadlines) — matter progress
    // the same way nextAdjournedDate is. The order's own text is INTERNAL
    // (the verbatim order + the chain's reasons never enter the portal
    // projection) — the D8 discipline of docs/audit/court-orders.md.
    // Post-polish round (2026-12-16, §8.2): resolve the assigned team's NAMES
    // server-side (same id-matching rule getClientPortalMessages uses) so the
    // portal matters list can show the real lawyer names instead of falling
    // back to the firm name once per assigned user id.
    const assignedIds = [...new Set(clientMatters.flatMap(m => (m.assignedUsers || [])).filter(Boolean))];
    const assignedNameMap = new Map<string, string>();
    if (assignedIds.length > 0) {
      const firmUsers = await ctx.db
        .query("users")
        .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
        .take(200);
      for (const uid of assignedIds) {
        const found = firmUsers.find(u => u.id === uid || u.tokenIdentifier === uid || String(u._id) === uid);
        if (found?.name) assignedNameMap.set(String(uid), found.name);
      }
    }

    const todayDayKey = new Date(Date.now() + 60 * 60_000).toISOString().slice(0, 10);
    const orderCountsByMatter = new Map<string, { active: number; overdue: number }>();
    const orderRows = (await ctx.db
      .query("court_orders")
      .withIndex("by_firm", (q: any) => q.eq("firmId", String(args.firmId)))
      .take(5000)) as any[];
    for (const order of orderRows) {
      const key = String(order.matterId || "");
      if (!key || String(order.firmId || "") !== String(args.firmId)) continue;
      if ((order.status || "active") !== "active") continue;
      const counts = orderCountsByMatter.get(key) ?? { active: 0, overdue: 0 };
      counts.active += 1;
      const deadline = String(order.complianceDeadline || "").slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(deadline) && deadline < todayDayKey) counts.overdue += 1;
      orderCountsByMatter.set(key, counts);
    }

    return clientMatters
      .map(m => {
        const idKey = String(m._id);
        const counts = orderCountsByMatter.get(idKey) ?? { active: 0, overdue: 0 };
        return ({
        id: idKey,
        title: m.title,
        suitNumber: m.suitNumber,
        referenceNumber: m.referenceNumber,
        stage: m.stage,
        status: m.status,
        type: m.type,
        nextAdjournedDate: m.nextAdjournedDate,
        stageLastUpdated: m.stageLastUpdated,
        assignedUsers: m.assignedUsers,
        // §8.2: the resolved, deduplicated team names for the matters card.
        assignedUserNames: [...new Set((m.assignedUsers || [])
          .map((uid: string) => assignedNameMap.get(String(uid)))
          .filter((n?: string): n is string => !!n))],
        clientId: m.clientId,
        // PORTAL MATTER DETAIL FIX: ClientMatterDetailView renders the client
        // action-items checklist — previously this field was missing from the
        // mapping, so the tab always showed empty for portal users.
        clientActionItems: (m as any).clientActionItems,
        // ROUND 1 — C4: client-safe order compliance counts (read-only).
        activeOrderCount: counts.active,
        overdueOrderCount: counts.overdue,
        }) as any;
      });
  },
});

// ─── Portal Messaging (Conversation-Based) ────────────────────────────────

/**
 * getOrCreateConversation — Finds or creates a portal conversation for a
 * specific portal user + firm pair. Conversations are 1:1 between a portal
 * user and the firm. If a matterId is provided, it scopes the conversation.
 *
 * EXPORTED (2026-12-16): the fee module reuses this one conversation
 * resolver for fee reminders / proof threads — clients get ONE thread with
 * the firm, and payment conversations land in the same inbox.
 */
export async function getOrCreateConversation(
  ctx: any,
  args: {
    firmId: string;
    participantId: string;
    participantName?: string;
    participantEmail?: string;
    participantRole: string;
    propertyId?: string;
    unitId?: string;
    matterId?: string;
  }
) {
  const now = Date.now();

  // Try to find an existing conversation for this participant + firm
  const existing = await ctx.db
    .query("portal_conversations")
    .withIndex("by_firm_participant", (q: any) =>
      q.eq("firmId", args.firmId).eq("participantId", args.participantId)
    )
    .first();

  if (existing) {
    // Update participant info in case it changed
    await ctx.db.patch(existing._id, {
      participantName: args.participantName ?? existing.participantName,
      participantEmail: args.participantEmail ?? existing.participantEmail,
      propertyId: args.propertyId ?? existing.propertyId,
      unitId: args.unitId ?? existing.unitId,
      matterId: args.matterId ?? existing.matterId,
      updatedAt: now,
    });
    return existing;
  }

  // Create new conversation
  const conversationId = await ctx.db.insert("portal_conversations", {
    firmId: args.firmId,
    participantId: args.participantId,
    participantName: args.participantName,
    participantEmail: args.participantEmail,
    participantRole: args.participantRole,
    propertyId: args.propertyId,
    unitId: args.unitId,
    matterId: args.matterId,
    lastMessageAt: now,
    lastMessagePreview: '',
    lastMessageBy: '',
    unreadByAdmin: 0,
    unreadByParticipant: 0,
    createdAt: now,
    updatedAt: now,
  });

  return await ctx.db.get(conversationId);
}

/**
 * sendPortalMessage — Allows a portal user (Tenant/Client) to send a message
 * to their firm admin. Automatically creates or continues a conversation.
 * Supports file attachments (Convex storage IDs + original filenames).
 *
 * THREADING FIX: If `conversationId` is provided (i.e. user is viewing an
 * existing conversation), the message is added to that conversation directly.
 * Without this, getOrCreateConversation might create a duplicate conversation
 * if the firmId/participantId index lookup has any issues.
 */
export const sendPortalMessage = mutation({
  args: {
    firmId: v.string(),
    senderId: v.string(),
    senderName: v.optional(v.string()),
    senderEmail: v.optional(v.string()),
    senderRole: v.string(), // "Tenant" or "Client"
    subject: v.optional(v.string()),
    content: v.string(),
    attachments: v.optional(v.array(v.string())), // Convex storage IDs
    attachmentNames: v.optional(v.array(v.string())), // original filenames
    propertyId: v.optional(v.string()),
    unitId: v.optional(v.string()),
    matterId: v.optional(v.string()),
    // ── ADMIN → CLIENT PORTAL FIX (2026-12-16, owner brief §1) ──────────
    // When STAFF send to a CLIENT's portal, the conversation must key on the
    // CLIENT's portal user id — previously an admin-origin message without a
    // unitId keyed the thread on the ADMIN's own id, so the client never saw
    // it. The caller passes the client contact's linked portal userId
    // (contact.userId) here; it is validated to belong to the same firm
    // before use. Tenant sends via unitId keep working unchanged.
    participantId: v.optional(v.string()),
    // CRITICAL: Pass the active conversation ID to ensure messages continue in
    // the same thread. Without this, the backend might create a new conversation.
    conversationId: v.optional(v.string()),
    // Sub-threading: when a portal user replies within a specific ticket's
    // thread, pass the ticket ID so the reply is grouped under that ticket.
    threadTicketId: v.optional(v.string()),
    requestActionType: v.optional(v.string()),
    requestUnitName: v.optional(v.string()),
    requestPropertyName: v.optional(v.string()),
    requestPropertyAddress: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    let conversation: any;

    // ── ROUND A (C3): message impersonation gate ────────────────────────
    //    sendPortalMessage previously trusted caller-supplied
    //    senderId/senderRole — anyone could inject a message posing as the
    //    property manager ("your payment is confirmed") into any resident
    //    conversation. Now: the sender is authenticated (staff session for
    //    admin-origin messages, portal session for resident/client
    //    messages), the firm is bound to the caller's own firm, and the
    //    recorded senderId must be one of the caller's own alias keys
    //    (legacy threads keyed on email/contact ids keep working).
    const adminOrigin = args.senderRole === 'admin' || args.senderRole === 'Admin';
    const msgCaller = adminOrigin
      ? await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.senderEmail, firmId: args.firmId })
      : await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.senderEmail, userId: args.senderId });
    assertSameFirm(msgCaller, args.firmId);
    const msgAliases = portalCallerAliases(msgCaller);
    if (!msgAliases.has(String(args.senderId || ""))) {
      throw new Error(adminOrigin
        ? "Not authorized: admin messages can only be sent by the signed-in staff member."
        : "Not authorized: portal messages can only be sent by the signed-in resident.");
    }
    args.senderName = args.senderName || (msgCaller as any).name || undefined;
    if (!args.senderEmail && (msgCaller as any).email) args.senderEmail = (msgCaller as any).email;

    // ── ADMIN → RESIDENT MESSAGE FIX ──────────────────────────────────
    // When an admin sends a portal message (receipt, broadcast, etc.),
    // the conversation's participantId must be the RESIDENT's userId,
    // NOT the admin's userId. Otherwise the resident never sees the
    // message (they query by their own userId).
    // We detect admin-originated messages by senderRole and resolve
    // the resident's userId from the unitId.
    let effectiveParticipantId = args.senderId;
    let effectiveParticipantName = args.senderName;
    let effectiveParticipantEmail = args.senderEmail;
    let effectiveParticipantRole = args.senderRole;
    const isAdminMessage = args.senderRole === 'admin' || args.senderRole === 'Admin';

    if (isAdminMessage && args.unitId) {
      // Look up the property/unit to find the tenant's userId
      try {
        // Phase 4 (perf): index seek via properties.by_custom_id (previously
        // a full properties table scan per admin portal message)
        const unit: any = await ctx.db
          .query("properties")
          .withIndex("by_custom_id", (q: any) => q.eq("id", args.unitId))
          .first();
        if (unit) {
          // Check if there's a portal user linked to this unit
          const rd = unit.rentalDetails || {};
          const tenantEmail = rd.tenantEmail;
          if (tenantEmail) {
            // Find the portal user by email
            // Phase 4 (perf): index seek via users.by_email
            const portalUser: any = await ctx.db
              .query("users")
              .withIndex("by_email", (q: any) => q.eq("email", tenantEmail.toLowerCase().trim()))
              .first();
            if (portalUser) {
              effectiveParticipantId = String(portalUser._id);
              effectiveParticipantName = portalUser.name || rd.tenantName || args.senderName;
              effectiveParticipantEmail = portalUser.email || tenantEmail;
              effectiveParticipantRole = portalUser.role || 'Tenant';
            }
          }
        }
      } catch (e) {
        // Best-effort — if lookup fails, fall back to senderId
        console.warn("[sendPortalMessage] Failed to resolve tenant userId from unitId:", e);
      }
    }

    // ── ADMIN → CLIENT PORTAL (2026-12-16): staff messaging a CLIENT's ──
    // portal inbox passes the client contact's linked portal userId
    // (contact.userId). The id is verified to be a real user of THIS firm
    // with a portal role before the thread keys on it — otherwise the
    // caller-supplied value is ignored (same refuse-foreign-ids rule the
    // rest of this module applies). It takes precedence over the unitId
    // lookup: an explicit, validated recipient id outranks a best-effort
    // unit-to-tenant guess.
    if (isAdminMessage && args.participantId) {
      try {
        const candidate: any = await ctx.db.get(args.participantId as any);
        const candidateFirm = String(candidate?.firmId || "");
        const candidateRole = String(candidate?.role || "");
        const isPortalRole = candidateRole === "Client" || candidateRole === "Tenant" || candidateRole === "Portal User";
        if (candidate && candidateFirm === String(args.firmId) && isPortalRole) {
          effectiveParticipantId = String(candidate._id);
          effectiveParticipantName = candidate.name || args.senderName;
          effectiveParticipantEmail = candidate.email || effectiveParticipantEmail;
          effectiveParticipantRole = candidateRole;
        } else {
          console.warn("[sendPortalMessage] participantId is not a portal user of this firm — ignored.");
        }
      } catch (e) {
        console.warn("[sendPortalMessage] Failed to resolve participantId:", e);
      }
    }

    // If a conversationId was provided, use it directly (threading fix)
    if (args.conversationId) {
      const existing = await ctx.db.get(args.conversationId as any);
      if (!existing) throw new Error("Conversation not found");
      conversation = existing;
      // 2026-09-14 (identity-loss guard): `??` only skips undefined/null — an
      // EMPTY STRING overwrites. A tenant client whose user record has
      // name "" used to wipe participantName here, and the thread header
      // flipped to "Unknown" mid-conversation. Only non-empty values patch.
      await ctx.db.patch(existing._id, {
        participantName: (typeof effectiveParticipantName === "string" && effectiveParticipantName.trim())
          ? effectiveParticipantName
          : (existing as any).participantName,
        participantEmail: (typeof effectiveParticipantEmail === "string" && effectiveParticipantEmail.trim())
          ? effectiveParticipantEmail
          : (existing as any).participantEmail,
        updatedAt: now,
      } as any);
    } else {
      // No conversation specified — get or create one using the RESIDENT's id
      conversation = await getOrCreateConversation(ctx, {
        firmId: args.firmId,
        participantId: effectiveParticipantId,
        participantName: effectiveParticipantName,
        participantEmail: effectiveParticipantEmail,
        participantRole: effectiveParticipantRole,
        propertyId: args.propertyId,
        unitId: args.unitId,
        matterId: args.matterId,
      });
    }

    const conversationId = String(conversation._id);

    // Insert the message
    const messageId = await ctx.db.insert("portal_messages", {
      firmId: args.firmId,
      conversationId,
      senderId: args.senderId,
      senderName: args.senderName,
      senderEmail: args.senderEmail,
      // Normalize senderRole casing: 'admin' → 'Admin' for consistent
      // filtering in mark-as-read queries (which compare === 'Admin')
      senderRole: isAdminMessage ? "Admin" : args.senderRole,
      subject: args.subject,
      content: args.content,
      attachments: args.attachments ?? [],
      attachmentNames: args.attachmentNames ?? [],
      propertyId: args.propertyId,
      unitId: args.unitId,
      matterId: args.matterId ?? conversation.matterId,
      status: "unread",
      isRead: false,
      threadTicketId: args.threadTicketId ?? undefined,
      requestActionType: args.requestActionType ?? undefined,
      requestActionStatus: args.requestActionType ? "pending" : undefined,
      requestUnitName: args.requestUnitName ?? undefined,
      requestPropertyName: args.requestPropertyName ?? undefined,
      requestPropertyAddress: args.requestPropertyAddress ?? undefined,
      createdAt: now,
      updatedAt: now,
    });

    // If there are attachments and a matterId, link files to the matter's documents
    if (args.attachments && args.attachments.length > 0) {
      const matterId = args.matterId ?? conversation.matterId;
      if (matterId) {
        for (let i = 0; i < args.attachments.length; i++) {
          const storageId = args.attachments[i];
          const fileName = args.attachmentNames?.[i] || 'attachment';
          const docId = await ctx.db.insert("documents", {
            firmId: args.firmId,
            title: fileName,
            matterId,
            file: storageId,
            source: "portal_message",
            uploadedBy: args.senderId,
            isSharedWithClient: true,
            createdAt: now as any,
            updatedAt: now as any,
          });
          // ─── WORKFLOW INTELLIGENCE EVENT BACKBONE: document_uploaded ──
          // A PARTICIPANT-sent attachment IS a client document upload —
          // that is exactly what the "New Document Review" recipe
          // (triggerValue 'client_portal') means. Now routed through the
          // backbone so the upload is ALSO recorded in the workflow_events
          // execution-history ledger (rules behaviour unchanged). Non-blocking.
          if (!isAdminMessage) {
            try {
              await dispatchWorkflowEvent(ctx, {
                firmId: args.firmId,
                type: "document_uploaded",
                entityType: "document",
                entityId: String(docId),
                title: fileName,
                detail: "Client portal upload",
                ruleEvent: {
                  triggerType: "document_uploaded",
                  value: "client_portal",
                  entityId: String(docId),
                  document: {
                    title: fileName,
                    source: "client_portal",
                    matterId: String(matterId),
                    uploadedBy: args.senderId,
                  },
                },
              });
            } catch (ruleErr: any) {
              console.warn("[sendPortalMessage] workflow event dispatch failed (non-blocking):", ruleErr?.message);
            }
          }
        }
      }
    }

    // Update conversation metadata
    // For admin-originated messages: lastMessageBy = 'admin', increment
    // unreadByParticipant (so the resident sees a badge).
    // For resident-originated messages: lastMessageBy = 'participant',
    // increment unreadByAdmin (so the PM sees a badge).
    if (isAdminMessage) {
      await ctx.db.patch(conversation._id, {
        lastMessageAt: now,
        lastMessagePreview: args.content.substring(0, 80),
        lastMessageBy: "admin",
        // Human sender — clears any prior "Automated" tag on the thread.
        lastMessageIsAutomation: false,
        unreadByParticipant: (conversation.unreadByParticipant || 0) + 1,
        updatedAt: now,
      });
    } else {
      await ctx.db.patch(conversation._id, {
        lastMessageAt: now,
        lastMessagePreview: args.content.substring(0, 80),
        lastMessageBy: "participant",
        unreadByAdmin: (conversation.unreadByAdmin || 0) + 1,
        updatedAt: now,
      });
    }

    // Notify firm admins that a portal user sent a new message — creates
    // in-app notification (header bell) + email if enabled. (Tickets and
    // service requests have their own dedicated notifications via
    // createMaintenanceTicket / createClientServiceRequest, so we don't
    // double-notify here. sendPortalMessage is only called for free-form
    // chat messages from the portal.)
    //
    // P0 notification-dedup fix (2026-12-19, brief §8): this used to fire
    // UNCONDITIONALLY — every STAFF-originated message (receipt issuance,
    // manual replies) spammed EVERY admin's bell + FCM with
    // "New portal message from {sender}: {sender} sent: …" — the sender
    // prefix doubled into the body and the receipt body was quoted into
    // the bell. Staff-origin sends no longer self-notify; resident-origin
    // messages keep notifying. Receipt issuance notifications now come
    // exclusively from receipts.issueReceipt (one clean "Receipt issued"
    // event, deduped by construction).
    if (!isAdminMessage) {
        try {
            const isSentryRequest = args.requestActionType === "sentry_pass_enable";
            const unitBadge = args.requestUnitName ? ` (Unit ${args.requestUnitName})` : '';
            const propSuffix = args.requestPropertyName ? ` at ${args.requestPropertyName}` : '';
            await notifyFirmAdmins(ctx, {
                firmId: args.firmId,
                title: isSentryRequest
                    ? `Sentry Pass Request from ${args.senderName || 'Resident'}${unitBadge}`
                    : `New portal message from ${args.senderName || 'portal user'}`,
                // Redundant sender prefix removed (brief §8): the title already
                // names the sender — the body carries only the content.
                message: isSentryRequest
                    ? `${args.senderName || 'A resident'} requested Sentry Pass activation${args.requestUnitName ? ` for Unit ${args.requestUnitName}` : ''}${propSuffix}.`
                    : `${args.content.substring(0, 140)}${args.content.length > 140 ? '...' : ''}`,
                type: "portal_new_message",
                // Deep-link straight to the client_tenant conversation in MessagesView
                // (selectedInboxType: "conversation") without triggering team-DM routing.
                link: {
                    view: "messaging",
                    initialTab: "inbox",
                    id: String(conversationId),
                    context: {
                        initialTab: "inbox",
                        selectedInboxId: String(conversationId),
                        selectedInboxType: "conversation",
                        ...(isSentryRequest ? {
                            requestActionType: "sentry_pass_enable",
                            settingsTargetId: "portal-access",
                        } : {}),
                    },
                },
                actorName: args.senderName,
                actorEmail: args.senderEmail,
            });
        } catch (err) {
            console.warn("[sendPortalMessage] Failed to notify admins:", (err as any)?.message);
        }
    }

    return { messageId, conversationId };
  },
});

/**
 * sendAdminReply — Admin sends a reply within a portal conversation.
 * Creates a new message with senderRole "Admin" and updates the conversation.
 */
export const sendAdminReply = mutation({
  args: {
    conversationId: v.string(),
    firmId: v.string(),
    adminId: v.string(),
    adminName: v.optional(v.string()),
    content: v.string(),
    attachments: v.optional(v.array(v.string())),
    attachmentNames: v.optional(v.array(v.string())),
    // Sub-threading: when replying within a specific ticket's thread,
    // pass the ticket ID so the reply is grouped under that ticket.
    threadTicketId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();

    // Get the conversation
    const conversationRaw = await ctx.db.get(args.conversationId as any);
    if (!conversationRaw) throw new Error("Conversation not found");
    const conversation = conversationRaw as any;

    // ── ROUND A (C3): adminId was caller-supplied and trusted — anyone
    //    could pose as any staff member in any firm's conversation. Now:
    //    staff auth, firm binding against the CONVERSATION's own firm, and
    //    adminId must be the caller's own alias key.
    const replyCaller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(replyCaller, (conversation as any).firmId);
    if (!portalCallerAliases(replyCaller).has(String(args.adminId || ""))) {
      throw new Error("Not authorized: replies can only be sent by the signed-in staff member.");
    }
    args.adminName = args.adminName || (replyCaller as any).name || "Admin";

    // Insert the admin's reply as a new message in the conversation
    const messageId = await ctx.db.insert("portal_messages", {
      firmId: args.firmId,
      conversationId: args.conversationId,
      senderId: args.adminId,
      senderName: args.adminName || "Admin",
      senderEmail: undefined,
      senderRole: "Admin",
      content: args.content,
      attachments: args.attachments ?? [],
      attachmentNames: args.attachmentNames ?? [],
      propertyId: conversation.propertyId,
      unitId: conversation.unitId,
      matterId: conversation.matterId,
      status: "read",
      isRead: false, // not yet read by the portal user
      threadTicketId: args.threadTicketId ?? undefined,
      createdAt: now,
      updatedAt: now,
    });

    // If attachments and matterId, link files to matter documents
    if (args.attachments && args.attachments.length > 0 && conversation.matterId) {
      for (let i = 0; i < args.attachments.length; i++) {
        const storageId = args.attachments[i];
        const fileName = args.attachmentNames?.[i] || 'attachment';
        await ctx.db.insert("documents", {
          firmId: args.firmId,
          title: fileName,
          matterId: conversation.matterId,
          file: storageId,
          source: "portal_message",
          uploadedBy: args.adminId,
          isSharedWithClient: true,
          createdAt: now as any,
          updatedAt: now as any,
        });
      }
    }

    // Update conversation metadata
    await ctx.db.patch(conversation._id, {
      lastMessageAt: now,
      lastMessagePreview: args.content.substring(0, 80),
      lastMessageBy: "admin",
      // Human admin reply — replaces the "Automated" tag with "Replied".
      lastMessageIsAutomation: false,
      unreadByParticipant: (conversation.unreadByParticipant || 0) + 1,
      updatedAt: now,
    });

    // REAL FCM PUSH to the participant's devices (2026-09-14: "no push when
    // I send a message"). The tenant/client gets a notification-shade push
    // when the admin replies — previously only an in-app row they'd see on
    // their next app open. participantId is a users-table id; portal users
    // who log in on the APK register device tokens automatically.
    // Fire-and-forget: a push failure never fails the reply.
    //
    // SMART CATEGORIZATION (2026-09-14): messages channel (MAX importance),
    // per-conversation tag so N replies collapse into one tray row, badge =
    // the participant's unread count, and the body carries the ACTUAL reply
    // text (lock-screen readable preview).
    try {
      const participantId = conversation.participantId ? String(conversation.participantId) : null;
      if (participantId) {
        const replyPreview = (args.content || "").replace(/\s+/g, " ").trim();
        const shortReply = replyPreview.length > 90 ? replyPreview.slice(0, 89).trimEnd() + "…" : replyPreview;
        const replyTitle = args.adminName || "Your property manager";
        await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
          userIds: [participantId],
          title: replyTitle,
          body: shortReply || "replied to your message",
          data: {
            type: "portal_reply",
            view: "messaging",
            conversationId: args.conversationId,
            senderName: replyTitle,
          },
          channelId: "practicepro-messages",
          tag: `conversation:${args.conversationId}`,
          notificationCount: (conversation.unreadByParticipant || 0) + 1,
        });
      }
    } catch (e: any) {
      console.warn("[sendAdminReply] Push dispatch failed:", (e as any)?.message);
    }

    // Also mark any unread participant messages in this conversation as read
    // (admin is viewing the conversation, so mark participant messages as read)
    const participantMessages = await ctx.db
      .query("portal_messages")
      .withIndex("by_conversation", (q: any) => q.eq("conversationId", args.conversationId))
      .take(500);
    for (const msg of participantMessages) {
      if (msg.senderRole !== "Admin" && !msg.isRead) {
        await ctx.db.patch(msg._id, { isRead: true, status: "read", updatedAt: now });
      }
    }

    return { messageId };
  },
});

/**
 * getPortalConversationsByFirm — Gets all conversations for a firm (admin side).
 * Returns conversations sorted by most recent message first.
 */
export const getPortalConversationsByFirm = query({
  args: { firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: staff inbox read (participant names/emails/previews) →
    //    staff auth + firm binding.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const conversations = await ctx.db
      .query("portal_conversations")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .take(500);
    // 2026-09-14 (identity-loss repair): conversations whose participantName
    // was wiped (legacy empty-string patch path) resolve it from the
    // participant's user record — in-memory, so the inbox list and thread
    // headers show the resident's name again without a backfill.
    const broken = conversations.filter(
      (c: any) => !(typeof (c as any).participantName === "string" && (c as any).participantName!.trim())
    );
    if (broken.length === 0) {
      return conversations.sort((a: any, b: any) => (b.lastMessageAt || 0) - (a.lastMessageAt || 0));
    }
    const nameById = new Map<string, string>();
    for (const c of broken as any[]) {
      const pid = c.participantId ? String(c.participantId) : null;
      if (!pid || nameById.has(pid)) continue;
      try {
        const u: any = await ctx.db
          .query("users")
          .withIndex("by_custom_id", (q: any) => q.eq("id", pid))
          .first();
        if (u?.name) { nameById.set(pid, String(u.name)); continue; }
      } catch { /* try _id shape next */ }
      try {
        const u2: any = await ctx.db.get(pid as any);
        if (u2?.name) nameById.set(pid, String(u2.name));
      } catch { /* unresolved */ }
    }
    const healed = (conversations as any[]).map((c: any) => {
      if (typeof c.participantName === "string" && c.participantName.trim()) return c;
      const name = c.participantId ? nameById.get(String(c.participantId)) : undefined;
      return name ? { ...c, participantName: name } : c;
    });
    // Sort by lastMessageAt descending
    return healed.sort((a: any, b: any) => (b.lastMessageAt || 0) - (a.lastMessageAt || 0));
  },
});

/**
 * getPortalConversationsByParticipant — Gets conversations for a specific portal user.
 */
export const getPortalConversationsByParticipant = query({
  args: { participantId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: unauthenticated conversation read (bare participantId)
    //    → portal auth + participantId rebound to the caller's own aliases
    //    (user _id, email, legacy contact id). Foreign ids return nothing.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const { aliases, contact } = await portalCallerExtendedAliases(ctx, caller);
    if (!aliases.has(String(args.participantId))) args.participantId = contact ? String(contact._id) : String(caller._id);
    return await ctx.db
      .query("portal_conversations")
      .withIndex("by_participant", (q: any) => q.eq("participantId", args.participantId))
      .take(500);
  },
});

/**
 * getConversationMessages — Gets all messages within a conversation, sorted
 * chronologically (oldest first) for chat-style display.
 */
export const getConversationMessages = query({
  args: { conversationId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: bare-conversationId message read served BOTH the staff
    //    inbox and resident/client threads with no auth — knowing a
    //    conversation id returned the whole thread. Session auth: staff
    //    must match the conversation's firm; a portal user must BE the
    //    conversation's participant (IDOR closed).
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const conversation: any = await ctx.db.get(args.conversationId as any);
    if (!conversation) throw new Error("Conversation not found");
    const callerRole = String((caller as any).role || "");
    if (callerRole === "Tenant" || callerRole === "Client") {
      const { aliases } = await portalCallerExtendedAliases(ctx, caller, (conversation as any).firmId);
      const pid = String((conversation as any).participantId || "");
      if (!aliases.has(pid)) {
        throw new Error("Not authorized: this conversation belongs to another user.");
      }
    } else {
      assertSameFirm(caller, (conversation as any).firmId);
    }
    const messages = await ctx.db
      .query("portal_messages")
      .withIndex("by_conversation", (q: any) => q.eq("conversationId", args.conversationId))
      .take(500);
    // 2026-09-14 (identity-loss repair): rows saved without senderName
    // (older send paths / empty-string client fields) resolve their display
    // name from the conversation's participant record so threads never
    // render "Unknown sender" mid-conversation. In-memory only.
    const participantName = conversation?.participantName;
    const needsLookup = messages.some(
      (m: any) => !(typeof m.senderName === "string" && m.senderName.trim())
    );
    if (!needsLookup) return messages.sort((a: any, b: any) => (a.createdAt || 0) - (b.createdAt || 0));
    const nameById = new Map<string, string>();
    for (const m of messages as any[]) {
      const sid = m?.senderId ? String(m.senderId) : null;
      if (!sid || nameById.has(sid)) continue;
      try {
        const u: any = await ctx.db
          .query("users")
          .withIndex("by_custom_id", (q: any) => q.eq("id", sid))
          .first();
        if (u?.name) { nameById.set(sid, String(u.name)); continue; }
      } catch { /* try _id shape next */ }
      try {
        const u2: any = await ctx.db.get(sid as any);
        if (u2?.name) nameById.set(sid, String(u2.name));
      } catch { /* unresolved */ }
    }
    const enriched = (messages as any[]).map((m: any) => {
      if (typeof m.senderName === "string" && m.senderName.trim()) return m;
      const viaUser = m?.senderId ? nameById.get(String(m.senderId)) : undefined;
      const viaParticipant = String(m.senderRole || "").toLowerCase() === "admin"
        ? undefined
        : (participantName || undefined);
      const name = viaUser || viaParticipant;
      return name ? { ...m, senderName: name } : m;
    });
    return enriched.sort((a: any, b: any) => (a.createdAt || 0) - (b.createdAt || 0));
  },
});

/**
 * markConversationReadByAdmin — Admin marks all participant messages in a
 * conversation as read. Used when admin opens a conversation.
 */
export const markConversationReadByAdmin = mutation({
  args: { conversationId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const conversation = await ctx.db.get(args.conversationId as any);
    if (!conversation) return;

    // ── ROUND A (C3 sibling): unauthenticated write → staff auth + firm
    //    binding (same class as markConversationReadByParticipant).
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, (conversation as any).firmId);

    // Reset admin unread count
    await ctx.db.patch(conversation._id, { unreadByAdmin: 0, updatedAt: now });

    // Mark all participant messages as read
    const messages = await ctx.db
      .query("portal_messages")
      .withIndex("by_conversation", (q: any) => q.eq("conversationId", args.conversationId))
      .take(500);
    for (const msg of messages) {
      if (msg.senderRole !== "Admin" && !msg.isRead) {
        await ctx.db.patch(msg._id, { isRead: true, status: "read", updatedAt: now });
      }
    }
  },
});

/**
 * markConversationReadByParticipant — Portal user marks admin replies as read.
 */
export const markConversationReadByParticipant = mutation({
  args: { conversationId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const conversation = await ctx.db.get(args.conversationId as any);
    if (!conversation) return;

    // ── ROUND A (C3): unauthenticated write → portal auth + firm binding
    //    + participant binding (a resident may only clear their OWN
    //    conversation's unread state).
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, (conversation as any).firmId);
    if (!portalCallerAliases(caller).has(String((conversation as any).participantId || ""))) {
      throw new Error("Not authorized: you can only mark your own conversations as read.");
    }

    await ctx.db.patch(conversation._id, { unreadByParticipant: 0, updatedAt: now });

    const messages = await ctx.db
      .query("portal_messages")
      .withIndex("by_conversation", (q: any) => q.eq("conversationId", args.conversationId))
      .take(500);
    for (const msg of messages) {
      if (msg.senderRole === "Admin" && !msg.isRead) {
        await ctx.db.patch(msg._id, { isRead: true, updatedAt: now });
      }
    }
  },
});

/**
 * markInboundMessagesReadByTenant — Tenant marks all inbound messages addressed
 * to them as read. Fixes the "Messages badge won't disappear after reading"
 * bug: the badge counted unread atrium_inbound_messages, but no mutation
 * existed to mark them as read — only portal_messages had a mark-read path.
 *
 * Called by TenantPortal's MessagesTab when the tab is opened. Marks ALL
 * inbound messages for the tenant as read in a single batch.
 *
 * Args:
 *   tenantId: The tenant's user ID (Convex _id) OR email — matches the
 *             getInboundMessagesByTenant query's lookup logic.
 *
 * Returns: { marked: number } — count of messages updated.
 */
export const markInboundMessagesReadByTenant = mutation({
  args: { tenantId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const now = Date.now();

    // ── ROUND A (C3): unauthenticated write → portal auth + ownership
    //    binding (the requested tenantId must be the caller's own alias).
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, userId: args.tenantId });
    if (!portalCallerAliases(caller).has(String(args.tenantId))) {
      throw new Error("Not authorized: you can only mark your own messages as read.");
    }

    // Primary: lookup by tenantId directly
    let messages = await ctx.db
      .query("atrium_inbound_messages")
      .withIndex("by_tenant", (q) => q.eq("tenantId", args.tenantId))
      .take(500);

    // Fallback: if tenantId looks like an email, resolve to the user's Convex _id
    // and look up by that. This mirrors getInboundMessagesByTenant's fallback logic.
    if (messages.length === 0 && args.tenantId.includes("@")) {
      const user: any = await ctx.db
        .query("users")
        .withIndex("by_token", (q) => q.eq("tokenIdentifier", args.tenantId.toLowerCase()))
        .first();
      if (user) {
        messages = await ctx.db
          .query("atrium_inbound_messages")
          .withIndex("by_tenant", (q) => q.eq("tenantId", String(user._id)))
          .take(500);
      }
    }

    let marked = 0;
    for (const msg of messages) {
      if (!msg.isRead) {
        await ctx.db.patch(msg._id, { isRead: true });
        marked++;
      }
    }
    return { marked };
  },
});

/**
 * softDeletePortalMessage — Allows a portal user to soft-delete a message they sent.
 * The message is marked as deleted but preserved in the database so the admin
 * side retains the record. Portal users can only delete their own messages.
 * Admin users cannot delete portal messages — they are the record keepers.
 */
export const softDeletePortalMessage = mutation({
  args: { messageId: v.string(), requesterId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: the requesterId was CALLER-SUPPLIED — anyone could pair
    //    a known message id with the victim's sender id and delete it.
    //    Session auth runs FIRST (an unauthenticated caller learns nothing,
    //    not even whether the message exists); the caller must BE one of the
    //    message sender's aliases; deletedBy binds to the session caller.
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const message = await ctx.db.get(args.messageId as any) as any;
    if (!message) throw new Error("Message not found");

    const { aliases } = await portalCallerExtendedAliases(ctx, caller, message.firmId);
    if (!aliases.has(String(message.senderId || ""))) {
      throw new Error("You can only delete your own messages");
    }
    const requesterId = String(caller._id);

    const now = Date.now();
    await ctx.db.patch(message._id, {
      isDeleted: true,
      deletedBy: requesterId,
      deletedAt: now,
      updatedAt: now,
    });

    // Update the conversation's last message preview if this was the last message
    if (message.conversationId) {
      const conversation = await ctx.db.get(message.conversationId as any);
      if (conversation) {
        const remainingMessages = await ctx.db
          .query("portal_messages")
          .withIndex("by_conversation", (q: any) => q.eq("conversationId", message.conversationId))
          .order("desc")
          .take(500);

        const lastVisible = remainingMessages.find((m: any) => !m.isDeleted);
        if (lastVisible) {
          await ctx.db.patch(conversation._id, {
            lastMessagePreview: (lastVisible as any).content?.substring(0, 100) || "Message deleted",
            updatedAt: now,
          });
        }
      }
    }

    return { success: true };
  },
});

/**
 * adminDeletePortalMessage — Admin deletes any portal message in their firm.
 *
 * Unlike softDeletePortalMessage (which only allows the SENDER to delete
 * their own messages), this mutation allows an admin to delete ANY message
 * in a conversation — including messages sent by the portal user.
 *
 * Use case: the admin is reviewing a conversation in MessagesView and wants
 * to remove an inappropriate or test message. The admin clicks the delete
 * button on the individual chat bubble; this mutation is called.
 *
 * Security:
 *   - The message must belong to a conversation whose firmId matches the
 *     admin's firmId. Cross-firm deletion is refused.
 *   - The message is soft-deleted (isDeleted: true) so the admin retains
 *     the record for compliance/audit purposes — same as the sender-side
 *     soft-delete. The UI filters isDeleted messages so they disappear
 *     from the conversation view.
 *
 * Args:
 *   messageId: The _id of the portal_messages record to delete.
 *   adminId: The admin's user _id (for the deletedBy audit field).
 *   firmId: The admin's firmId (for the cross-firm guard).
 */
export const adminDeletePortalMessage = mutation({
  args: {
    messageId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    adminId: v.string(),
    firmId: v.string(),
  },
  handler: async (ctx, args) => {
    // ─── ROUND A2: the previous "cross-firm guard" compared against a
    //    CALLER-SUPPLIED firmId and verified NO session at all — anyone
    //    could soft-delete any portal message by id. Staff auth + the
    //    server-side record's firm + deletedBy bound to the session caller.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const message = await ctx.db.get(args.messageId as any) as any;
    if (!message) throw new Error("Message not found");

    let messageFirmId = message.firmId;
    if (!messageFirmId && message.conversationId) {
      const conversation = await ctx.db.get(message.conversationId as any) as any;
      if (conversation) {
        messageFirmId = conversation.firmId;
      }
    }
    if (messageFirmId) {
      assertSameFirm(caller, messageFirmId);
    }
    const adminId = String(caller._id);

    const now = Date.now();
    await ctx.db.patch(message._id, {
      isDeleted: true,
      deletedBy: adminId,
      deletedAt: now,
      updatedAt: now,
    });

    // Update the conversation's last message preview if this was the last message
    if (message.conversationId) {
      const conversation = await ctx.db.get(message.conversationId as any);
      if (conversation) {
        const remainingMessages = await ctx.db
          .query("portal_messages")
          .withIndex("by_conversation", (q: any) => q.eq("conversationId", message.conversationId))
          .order("desc")
          .take(500);

        const lastVisible = remainingMessages.find((m: any) => !m.isDeleted);
        if (lastVisible) {
          await ctx.db.patch(conversation._id, {
            lastMessagePreview: (lastVisible as any).content?.substring(0, 100) || "Message deleted",
            updatedAt: now,
          });
        }
      }
    }

    return { success: true };
  },
});

/**
 * hardDeleteConversation — Admin hard-deletes an entire conversation record.
 *
 * Used by the bulk-delete-conversations feature in MessagesView. The caller
 * should first soft-delete all messages in the conversation (via
 * adminDeletePortalMessage) for compliance, then call this to remove the
 * conversation record itself so it disappears from the list.
 *
 * Security: Cross-firm guard — admin can only delete conversations in
 * their own firm.
 *
 * Args:
 *   conversationId: The _id of the portal_conversations record to delete.
 */
export const hardDeleteConversation = mutation({
  args: { conversationId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: the old comment literally admitted there was no firm
    //    check ("the caller already verifies") — a client-side check is
    //    not security. Staff auth + the conversation's own firm binding.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const conversation = await ctx.db.get(args.conversationId as any) as any;
    if (!conversation) return { success: true, message: "Already deleted" };
    assertSameFirm(caller, (conversation as any).firmId);

    await ctx.db.delete(args.conversationId as any);
    return { success: true };
  },
});

/**
 * getPortalMessagesByFirm — Gets all portal messages for a firm (admin side).
 * Kept for backward compat; new code should use getPortalConversationsByFirm.
 */
export const getPortalMessagesByFirm = query({
  args: { firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: firm-wide message read (legacy staff surface) → staff
    //    auth + firm binding.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    return await ctx.db
      .query("portal_messages")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .order("desc")
      .take(500);
  },
});

// ─── ROUND A2: DELETED `getPortalMessagesBySender` — zero callers anywhere in the
//    repository and no authentication (Round 8 precedent: dead +
//    unauthenticated exports are removed, not kept). Was: per-sender message read (superseded by getPortalConversationsByParticipant).

/**
 * replyToPortalMessage — Admin replies to a portal message.
 * DEPRECATED: New code should use sendAdminReply for conversation-based threading.
 * Kept for backward compat — creates a legacy reply on the original message.
 */
export const replyToPortalMessage = mutation({
  args: {
    messageId: v.id("portal_messages"),
    replyContent: v.string(),
    replierName: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ─── ROUND A2: deprecated-but-live admin reply — was UNAUTHENTICATED
    //    (anyone could patch any message and post as "Admin"). Staff auth +
    //    the message's own firm binding.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const now = Date.now();
    const originalMsg = await ctx.db.get(args.messageId);
    if (!originalMsg) throw new Error("Message not found");
    let msgFirmId = (originalMsg as any).firmId;
    if (!msgFirmId && (originalMsg as any).conversationId) {
      const conv: any = await ctx.db.get((originalMsg as any).conversationId as any);
      if (conv) msgFirmId = conv.firmId;
    }
    if (msgFirmId) assertSameFirm(caller, msgFirmId as any);

    // Legacy: patch the original message
    await ctx.db.patch(args.messageId, {
      replyContent: args.replyContent,
      repliedAt: now,
      status: "replied",
      updatedAt: now,
    });

    // Also create a proper threaded message if the conversation exists
    if (originalMsg.conversationId) {
      const conversationRaw = await ctx.db.get(originalMsg.conversationId as any);
      const conversation = conversationRaw as any;
      if (conversation) {
        await ctx.db.insert("portal_messages", {
          firmId: originalMsg.firmId,
          conversationId: originalMsg.conversationId,
          senderId: "admin",
          senderName: args.replierName || "Admin",
          senderEmail: undefined,
          senderRole: "Admin",
          content: args.replyContent,
          attachments: [],
          attachmentNames: [],
          propertyId: originalMsg.propertyId,
          unitId: originalMsg.unitId,
          matterId: originalMsg.matterId,
          status: "read",
          isRead: false,
          createdAt: now,
          updatedAt: now,
        });

        await ctx.db.patch(conversation._id, {
          lastMessageAt: now,
          lastMessagePreview: args.replyContent.substring(0, 80),
          lastMessageBy: "admin",
          // Human admin reply — replaces the "Automated" tag with "Replied".
          lastMessageIsAutomation: false,
          unreadByParticipant: (conversation.unreadByParticipant || 0) + 1,
          updatedAt: now,
        });
      }
    }

    return { success: true };
  },
});

// ─── ROUND A2: DELETED `getPortalMessageById` — zero callers anywhere in the
//    repository and no authentication (Round 8 precedent: dead +
//    unauthenticated exports are removed, not kept). Was: bare-id message read (message threads are served by getConversationMessages).

// ─── Payment Proof Upload ────────────────────────────────────────────────

// ─── ROUND B (H1): the shared proof-settlement core ────────────────────────
// Approving/verifying a payment proof used to be a FINANCIAL NO-OP: the
// status flipped and reminders cancelled, but no ledger entry was written,
// no charge was settled, no invoice was paid — money received through the
// PRIMARY collection rail (manual transfer proofs + Paystack verifications)
// was invisible in every ledger, cash-flow and reconciliation view unless a
// staff member manually double-entered it. This core books the money
// ATOMICALLY with the approval, exactly once per proof (idempotency key
// `proof-approved-{proofId}`), and is shared by all three settlement paths:
//   1. staff approval (updatePaymentProofStatus — this module),
//   2. the Paystack webhook verification (paystack.ts → settleApprovedProof),
//   3. submitPaymentProof's self-heal (webhook landed before the proof row).
async function settleProofInternal(
  ctx: any,
  opts: {
    proof: any;
    proofId: string;
    source: "staff" | "webhook" | "submit_selfheal";
    actorEmail?: string | null;
    confirmedAmount?: number;
    chargeType?: string;
    serviceChargeId?: string;
  }
): Promise<{ ledgerEntryId: any; duplicate: boolean; chargeSettled: boolean; bookedAmount: number }> {
  const { proof, proofId } = opts;
  const idempotencyKey = `proof-approved-${proofId}`;

  // Idempotent: a proof settles EXACTLY once. Re-approval, a webhook
  // redelivery or a staff/webhook race all find the existing ledger row and
  // no-op. (Retiring a booked proof is the audited VOID lifecycle — never a
  // second settlement or a silent edit.)
  const existing = await ctx.db
    .query("ledger_entries")
    .withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", idempotencyKey))
    .first();
  if (existing) {
    return { ledgerEntryId: existing._id, duplicate: true, chargeSettled: false, bookedAmount: (existing as any).amount };
  }

  // The amount that actually moved. Priority: the confirmed figure (staff
  // review input, or the Paystack-verified amount for webhook settlements)
  // over the tenant-supplied claim on the proof.
  const claimed = typeof proof.amount === "number" ? proof.amount : 0;
  const bookedAmount = opts.confirmedAmount !== undefined ? opts.confirmedAmount : claimed;
  if (typeof bookedAmount !== "number" || !isFinite(bookedAmount) || roundMoney(bookedAmount) <= 0) {
    throw new Error(
      "This proof has no usable amount. Enter the confirmed amount before approving — an approval must book real money to the ledger."
    );
  }
  const amount = roundMoney(bookedAmount);

  // The ledger type is registry-validated like every other ledger write.
  const chargeType = opts.chargeType || "rent";
  await assertValidChargeType(ctx, String(proof.firmId), "ledger", chargeType);

  const now = Date.now();
  const ledgerEntryId = await ctx.db.insert("ledger_entries", {
    firmId: proof.firmId,
    propertyId: proof.propertyId ?? undefined,
    unitId: proof.unitId || proof.propertyId || "unassigned",
    tenantId: proof.tenantId ?? undefined,
    amount,
    type: chargeType,
    status: "cleared",
    timestamp: now,
    txHash: makeTxHash(String(proof.firmId), proof.unitId || proof.propertyId || "unassigned", amount, now, chargeType),
    channel: proof.paymentMethod === "paystack"
      ? `Paystack${proof.paystackReference ? ` (${proof.paystackReference})` : ""}`
      : "Payment proof (approved)",
    paymentRef: proofId,
    idempotencyKey,
    description: `Payment proof approved — ${proof.tenantName || proof.tenantEmail || "tenant"}${proof.period ? ` (${proof.period})` : ""}` +
      (opts.confirmedAmount !== undefined && Math.abs(opts.confirmedAmount - claimed) > 0.01
        ? ` [verified amount ₦${amount.toLocaleString()} — proof claimed ₦${roundMoney(claimed).toLocaleString()}]`
        : ""),
  });

  // Link the proof to its ledger row (reconciliation join key) and correct
  // the proof's amount to the verified figure when they differ. ROUND F (F2):
  // when the approver linked an open charge, persist THAT linkage too — the
  // unallocated-payments queue distinguishes "tied to an obligation" from
  // "money with no obligation attached" by this field.
  await ctx.db.patch(proofId as any, {
    ledgerEntryId: String(ledgerEntryId),
    ...(opts.serviceChargeId ? { linkedChargeId: String(opts.serviceChargeId) } : {}),
    ...(opts.confirmedAmount !== undefined && Math.abs(opts.confirmedAmount - claimed) > 0.01
      ? { amount }
      : {}),
  } as any);

  // Optional charge linkage: settle the referenced service charge in the
  // same transaction (the approver picked it in the review UI).
  let chargeSettled = false;
  if (opts.serviceChargeId) {
    const sc: any = await ctx.db.get(opts.serviceChargeId as any);
    if (!sc) throw new Error("Linked service charge not found.");
    if (String(sc.firmId) !== String(proof.firmId)) {
      throw new Error("Not authorized: linked service charge belongs to a different firm.");
    }
    const totalAmount = sc.amount;
    const previouslyPaid = sc.amountPaidThisCycle ?? 0;
    const rawOutstanding = roundMoney(totalAmount - previouslyPaid - amount);
    const outstanding = Math.max(0, rawOutstanding);
    const credit = rawOutstanding < 0 ? roundMoney(-rawOutstanding) : (sc.creditCarriedForward ?? 0);
    const fullyPaid = outstanding <= 0;
    await ctx.db.patch(sc._id, {
      serviceChargeStatus: fullyPaid ? "PAID_FULLY" : "PARTIALLY_PAID",
      outstandingBalance: fullyPaid ? 0 : outstanding,
      amountPaidThisCycle: fullyPaid ? 0 : roundMoney(previouslyPaid + amount),
      creditCarriedForward: credit,
      lastPaidDate: now,
      ...(fullyPaid ? {
        nextDueDate: now + (sc.cycle === "Monthly" ? 30 * 86400000 : sc.cycle === "Quarterly" ? 90 * 86400000 : 365 * 86400000),
        isDefaulter: false, daysOverdue: 0, penaltyApplied: false,
      } : {}),
      consecutiveReminderCount: 0,
      remindersPaused: false,
    } as any);
    chargeSettled = true;
  }

  // Audit trail (M24 for the money path): who/when/what settled this proof.
  try {
    await ctx.db.insert("financial_audit_log", {
      firmId: String(proof.firmId),
      tableName: "payment_proofs",
      recordId: proofId,
      action: "settle",
      actorEmail: opts.actorEmail ?? null,
      actorUserId: null,
      reason: `Payment proof settled via ${opts.source} — ledger entry booked (₦${amount.toLocaleString()}, ${chargeType})`,
      afterState: { ledgerEntryId: String(ledgerEntryId), amount, chargeType, serviceChargeId: opts.serviceChargeId ?? null },
      metadata: { source: opts.source },
      createdAt: now,
    });
  } catch { /* audit write must never fail the settlement */ }

  return { ledgerEntryId, duplicate: false, chargeSettled, bookedAmount: amount };
}

/** ROUND B (H1): cross-module settlement entry point (the Paystack webhook
 *  calls this after verifying charge.success for a proof's reference). */
export const settleApprovedProof = internalMutation({
  args: {
    proofId: v.string(),
    source: v.string(),                    // 'webhook' | 'submit_selfheal'
    confirmedAmount: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const proof: any = await ctx.db.get(args.proofId as any);
    if (!proof) throw new Error("Payment proof not found.");
    return await settleProofInternal(ctx, {
      proof, proofId: args.proofId,
      source: args.source === "webhook" ? "webhook" : "submit_selfheal",
      confirmedAmount: args.confirmedAmount,
    });
  },
});

/**
 * submitPaymentProof — Allows a tenant to submit proof of payment (receipt/stub)
 * for review by their property manager. Creates a record with the uploaded file.
 */
export const submitPaymentProof = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    tenantId: v.string(),
    tenantName: v.optional(v.string()),
    tenantEmail: v.optional(v.string()),
    propertyId: v.optional(v.string()),
    unitId: v.optional(v.string()),
    amount: v.optional(v.number()),
    period: v.optional(v.string()),
    description: v.optional(v.string()),
    storageIds: v.array(v.string()),
    // ─── UNIFIED PAYMENT PIPELINE ──────────────────────────────────
    // paymentMethod: 'bank_transfer' (manual upload) or 'paystack' (inline SDK)
    // paystackReference: Paystack transaction reference (for Paystack payments)
    // status: initial status — 'pending_review' for bank transfer,
    //         'pending_verification' for Paystack (awaiting webhook confirmation)
    paymentMethod: v.optional(v.string()),
    paystackReference: v.optional(v.string()),
    status: v.optional(v.string()),
    // P11: Idempotency key — prevents duplicate payment proofs on double-submit
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: firmId/tenantId/tenantName were all caller-
    // supplied and trusted — anyone could forge payment proofs into any
    // firm's review queue. Verify the caller is the tenant portal user.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken,
      userEmail: args.tenantEmail,
      userId: args.tenantId,
    });
    assertSameFirm(caller, args.firmId);

    // H19 DEDUP: If idempotencyKey is provided, check for an existing record.
    // If found, return the existing _id instead of creating a duplicate.
    if (args.idempotencyKey) {
      const existing = await ctx.db
        .query("payment_proofs")
        .withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", args.idempotencyKey))
        .first();
      if (existing) {
        return existing._id;
      }
    }
    const now = Date.now();
    // ── ROUND A (H19): the proof's initial status is SERVER-DERIVED.
    //    Previously `status: args.status || 'pending_review'` accepted a
    //    free caller-supplied string — a tenant could submit a proof already
    //    marked 'approved' and it entered the books as approved. The arg is
    //    still accepted for call-site compatibility but is NEVER trusted:
    //    bank-transfer uploads are always pending_review; Paystack-initiated
    //    uploads are always pending_verification (the webhook/verify flow
    //    is the only thing that can confirm them).
    const initialStatus = args.paymentMethod === 'paystack' ? 'pending_verification' : 'pending_review';
    // ── ROUND B (M5): a stated amount must be a positive number — a 0 /
    //    negative / NaN "payment" claim must never enter the review queue.
    if (args.amount !== undefined) {
      const validated = roundMoney(args.amount);
      if (!isFinite(validated) || validated <= 0) {
        throw new Error("The payment amount must be greater than zero.");
      }
      args.amount = validated;
    }
    const proofId = await ctx.db.insert("payment_proofs", {
      firmId: args.firmId,
      tenantId: args.tenantId,
      tenantName: args.tenantName,
      tenantEmail: args.tenantEmail,
      propertyId: args.propertyId,
      unitId: args.unitId,
      amount: args.amount,
      period: args.period,
      description: args.description,
      storageIds: args.storageIds,
      paymentMethod: args.paymentMethod || 'bank_transfer',
      paystackReference: args.paystackReference,
      status: initialStatus,
      idempotencyKey: args.idempotencyKey,
      createdAt: now,
      updatedAt: now,
    });

    // ── ROUND B (M7): the webhook/proof race, self-healed. The Paystack
    //    webhook (recordPaystackEvent) only settles a proof it can FIND —
    //    if it lands before this insert commits, the proof used to strand in
    //    'pending_verification' forever (the event row was already recorded,
    //    so even Paystack's redelivery short-circuited as a duplicate).
    //    Now the submission itself checks whether a verified charge.success
    //    for THIS reference already exists and settles in the same
    //    transaction — exactly-once either way (shared idempotency key).
    if (args.paymentMethod === 'paystack' && args.paystackReference) {
      try {
        const priorEvent = await ctx.db
          .query("paystackEvents")
          .withIndex("by_reference", (q: any) => q.eq("reference", args.paystackReference))
          .filter((q: any) => q.eq(q.field("eventType"), "charge.success"))
          .first();
        if (priorEvent) {
          const inserted: any = await ctx.db.get(proofId);
          await settleProofInternal(ctx, {
            proof: inserted, proofId: String(proofId),
            source: "submit_selfheal",
            confirmedAmount: typeof priorEvent.amount === "number" ? priorEvent.amount : undefined,
          });
          await ctx.db.patch(proofId, { status: "verified", updatedAt: Date.now() } as any);
        }
      } catch (e: any) {
        // Self-heal is best-effort: the webhook path (or staff review)
        // remains the fallback — never fail the proof submission for it.
        console.warn("[paymentProof] webhook self-heal failed:", e?.message);
      }
    }

    // PAYMENT SUPPRESSION (restored 2026-09-14, Automation Engine): the
    // moment a tenant uploads a receipt, HOLD their pending automated
    // reminders (status → "paused"). If verification approves the payment
    // the hold becomes permanent (cancelled); if it is rejected the paused
    // ladder resumes so the day-of and late-notice sequence follows — the
    // exact WhatsApp-era behaviour the user asked to carry over.
    if (initialStatus === 'pending_review') {
      try {
        await ctx.runMutation(internal.automationEngine.onPaymentProofSubmitted, {
          firmId: args.firmId,
          tenantKey: args.tenantId,
          unitId: args.unitId,
          tenantEmail: args.tenantEmail || undefined,
        });
      } catch (e: any) {
        console.warn("[paymentProof] suppression hold failed:", e?.message);
      }
    }

    // ── NOTIFY THE PROPERTY MANAGER (owner spec 2026-12-13) ────────────
    // portal_payment_proof was DEFINED in NOTIFICATION_TYPE_DEFAULTS but
    // never fired — a resident could submit a payment proof and the firm's
    // review queue filled silently: no bell, no push, no email. Now the
    // same notifyFirmAdmins rail as tickets/service requests alerts the
    // admin team, with the REAL-WORLD actor cast correctly: the RESIDENT /
    // TENANT is the payer/submitter (never "the landlord" — a landlord
    // receives rent remittances; a tenant submits payment proofs). The
    // in-app notification deep-links to Financials → Payment Proofs.
    try {
      const submitter = args.tenantName || "A resident";
      const amountNote = args.amount ? ` of ₦${args.amount.toLocaleString("en-NG")}` : "";
      await notifyFirmAdmins(ctx, {
        firmId: args.firmId,
        title: "New Payment Proof Submitted",
        message: `${submitter} (Resident) submitted a payment proof${amountNote} for review.\n\nReference: ${args.paystackReference || args.idempotencyKey || String(proofId)}\nSubmitted: just now\n\nOpen the Payment Proofs screen to review and confirm the payment.`,
        type: "portal_payment_proof",
        link: { view: "billing", context: { billingTab: "inbox" } },
        actorName: args.tenantName || undefined,
        actorEmail: args.tenantEmail || undefined,
      });
    } catch (e: any) {
      console.warn("[paymentProof] admin notification failed:", e?.message);
    }

    return proofId;
  },
});

/**
 * getPaymentProofsByFirm — Gets all payment proof submissions for a firm (admin side).
 */
export const getPaymentProofsByFirm = query({
  args: { firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): unauthenticated firm read (receipt storageIds +
    //    tenant identities) → staff auth + firm binding.
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    assertSameFirm(auth.user, args.firmId);
    return await ctx.db
      .query("payment_proofs")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .order("desc")
      .take(200);
  },
});

/**
 * getPaymentProofsByTenant — Gets payment proof submissions by a specific tenant.
 */
export const getPaymentProofsByTenant = query({
  args: { tenantId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): unauthenticated tenant read (receipt storageIds) →
    //    portal auth + ownership binding.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, userId: args.tenantId });
    if (!portalCallerAliases(caller).has(String(args.tenantId))) {
      throw new Error("Not authorized: you can only view your own payment proofs.");
    }
    return await ctx.db
      .query("payment_proofs")
      .withIndex("by_tenant", (q) => q.eq("tenantId", args.tenantId))
      .order("desc")
      .take(200);
  },
});

/**
 * updatePaymentProofStatus — Admin updates the status of a payment proof submission.
 */
export const updatePaymentProofStatus = mutation({
  args: {
    proofId: v.id("payment_proofs"),
    sessionToken: v.optional(v.string()),
    status: v.union(v.literal("pending_review"), v.literal("approved"), v.literal("rejected")),
    adminNote: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    // ─── ROUND B (H1): approval is now a BOOKING. The approver may supply:
    //    confirmedAmount — the verified figure when the proof has no usable
    //    amount (or the tenant's claim is wrong); chargeType — what the
    //    payment was for (registry-validated, default 'rent');
    //    serviceChargeId — an open service charge to settle with this
    //    payment in the same transaction.
    confirmedAmount: v.optional(v.number()),
    chargeType: v.optional(v.string()),
    serviceChargeId: v.optional(v.id("service_charges")),
  },
  handler: async (ctx, args) => {
    // ── ROUND A (C4): UNCONDITIONAL staff auth. Previously auth ran only
    //    `if (args.userEmail)` — the legit UI (PaymentProofsTab) passed an
    //    email WITHOUT a bearer, so in-app approve/reject ALWAYS failed;
    //    an anonymous caller omitting the email sailed through and set any
    //    firm's proof to approved/rejected. Now: staff auth + firm binding
    //    against the proof's own firm (keeps the securityEvents audit).
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const proof = await ctx.db.get(args.proofId);
    if (!proof) {
      throw new Error("Payment proof not found.");
    }
    const joinedFirms: string[] = (caller as any).joinedFirmIds || [];
    const proofFirm = String((proof as any).firmId || "");
    if (String((caller as any).firmId || "") !== proofFirm && !joinedFirms.includes(proofFirm)) {
      try {
        await ctx.db.insert("securityEvents", {
          eventType: "cross_firm_access_attempt",
          details: `updatePaymentProofStatus: caller (firm ${caller.firmId}) attempted to update proof ${args.proofId} owned by firm ${proofFirm}`,
          timestamp: Date.now(),
        });
      } catch {}
      throw new Error("Not authorized: payment proof belongs to a different firm.");
    }
    const { proofId, sessionToken: _st, confirmedAmount, chargeType, serviceChargeId, ...updates } = args;

    // ── ROUND B (H1): approving a proof BOOKS THE MONEY — same transaction.
    //    Before this round the approval was a financial no-op (status flip +
    //    reminder cancellation only): every naira collected through the proof
    //    rail was missing from the ledger until someone re-entered it by
    //    hand. Rejection books nothing; re-approval of an already-settled
    //    proof is an idempotent no-op (the original entry stays booked —
    //    retiring it is the audited void lifecycle).
    let settlement: { ledgerEntryId: any; duplicate: boolean; chargeSettled: boolean; bookedAmount: number } | null = null;
    if (args.status === "approved") {
      settlement = await settleProofInternal(ctx, {
        proof, proofId: String(args.proofId),
        source: "staff",
        actorEmail: (caller as any).email ?? args.userEmail ?? null,
        confirmedAmount,
        chargeType,
        serviceChargeId,
      });
    }

    await ctx.db.patch(proofId, {
      ...updates,
      reviewedAt: Date.now(),
      reviewedBy: String((caller as any).email || args.userEmail || "staff"),
      updatedAt: Date.now(),
    });

    // PAYMENT SUPPRESSION OUTCOMES (Automation Engine, 2026-09-14):
    //   approved → cancel the paused collection ladder for this tenant
    //   (payment verified by a human — no more reminders this period).
    //   rejected → resume the paused ladder (day-of / late notices follow
    //   naturally, exactly as the user described the WhatsApp-era flow).
    const proofAny = proof as any;
    try {
      if (args.status === "approved") {
        await ctx.runMutation(internal.automationEngine.onPaymentProofApproved, {
          firmId: String(proofAny.firmId),
          tenantKey: proofAny.tenantId || undefined,
          unitId: proofAny.unitId || undefined,
          tenantEmail: proofAny.tenantEmail || undefined,
        });
      } else if (args.status === "rejected") {
        await ctx.runMutation(internal.automationEngine.onPaymentProofRejected, {
          firmId: String(proofAny.firmId),
          tenantKey: proofAny.tenantId || undefined,
          unitId: proofAny.unitId || undefined,
          tenantEmail: proofAny.tenantEmail || undefined,
        });
      }
    } catch (e: any) {
      console.warn("[paymentProof] suppression outcome hook failed:", e?.message);
    }

    return settlement
      ? { success: true, ledgerEntryId: settlement.ledgerEntryId, bookedAmount: settlement.bookedAmount, chargeSettled: settlement.chargeSettled, duplicate: settlement.duplicate }
      : { success: true };
  },
});

// ─── Tenant Documents for Portal ────────────────────────────────────────

/**
 * getTenantDocuments — Returns documents shared with a tenant's property.
 * For tenants, documents come from documents linked to the property's matterId,
 * plus any documents shared with the tenant specifically.
 */
export const getTenantDocuments = query({
  args: { firmId: v.string(), tenantId: v.string(), email: v.optional(v.string()), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): unauthenticated tenant document read → portal auth
    //    + firm binding + session-derived tenant identity.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const aliases = portalCallerAliases(caller);
    if (!aliases.has(String(args.tenantId))) args.tenantId = String(caller._id);
    if (args.email && !aliases.has(String(args.email).toLowerCase())) args.email = String((caller as any).email || "") || undefined;
    // Find properties where this tenant is assigned
    const properties = await ctx.db
      .query("properties")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    const tenantPropertyIds: string[] = [];
    const tenantMatterIds: string[] = [];

    for (const prop of properties) {
      const propTenantId = (prop as any).currentTenantId || (prop as any).tenantId;
      const matchesTenant = propTenantId === args.tenantId ||
        propTenantId === args.email ||
        String(propTenantId).toLowerCase() === (args.email || '').toLowerCase();

      if (matchesTenant) {
        tenantPropertyIds.push(String(prop._id));
        if (prop.matterId) tenantMatterIds.push(prop.matterId);
      }

      // Also check unit-level tenants
      const units = (prop as any).units || [];
      for (const unit of units) {
        const unitTenantId = unit.currentTenantId || unit.tenantId;
        const unitTenantEmail = (unit.tenantEmail || '').toLowerCase();
        const matchesUnit = unitTenantId === args.tenantId ||
          unitTenantId === args.email ||
          String(unitTenantId).toLowerCase() === (args.email || '').toLowerCase() ||
          (unitTenantEmail && unitTenantEmail === (args.email || '').toLowerCase());

        if (matchesUnit && !tenantPropertyIds.includes(String(prop._id))) {
          tenantPropertyIds.push(String(prop._id));
          if (prop.matterId && !tenantMatterIds.includes(prop.matterId)) {
            tenantMatterIds.push(prop.matterId);
          }
        }
      }
    }

    if (tenantMatterIds.length === 0 && tenantPropertyIds.length === 0) return [];

    // Get all documents for the firm and filter by relevant matter/property
    const allDocs = await ctx.db
      .query("documents")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(1000);

    // Filter documents that are explicitly shared with the tenant by the property manager
    // Only show documents where isSharedWithClient is true — this is the PM's explicit
    // selection of which documents should be visible on the portal
    return allDocs
      .filter(d => {
        const docMatterId =
          (d.matterId as any) ??
          ((d as any).matter && typeof (d as any).matter === "object" ? (d as any).matter.id : (d as any).matter);
        const matchesMatter = docMatterId && tenantMatterIds.includes(docMatterId as any);
        const isShared = d.isSharedWithClient === true;
        return matchesMatter && isShared;
      })
      .map(d => ({
        _id: d._id,
        title: d.title,
        matterId: d.matterId,
        dateFiled: d.dateFiled,
        isSharedWithClient: d.isSharedWithClient,
        clientReviewStatus: d.clientReviewStatus,
        isSignatureRequested: d.isSignatureRequested,
        source: d.source,
        content: d.content,
        createdAt: d.createdAt,
      }));
  },
});

/**
 * getPortalUserConsentRecords — Returns consent/acceptance records for a portal user.
 * Looks up portal_invites for the user's email and returns terms acceptance info.
 */
export const getPortalUserConsentRecords = query({
  args: { email: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: consent records by bare email → portal auth + the
    //    email rebound to the caller's own aliases (the resident portal
    //    reads ITS OWN records; probing anyone else's returns their own).
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const aliases = portalCallerAliases(caller);
    const probed = String(args.email || "").toLowerCase().trim();
    const email = aliases.has(probed) ? probed : String((caller as any).email || "").toLowerCase().trim();
    if (!email) return [];

    const invites = await ctx.db
      .query("portal_invites")
      .withIndex("by_email", (q) => q.eq("inviteeEmail", email))
      .take(100);

    return invites
      .filter(inv => inv.status === 'accepted' && inv.termsAcceptedAt)
      .map(inv => ({
        _id: inv._id,
        portalType: inv.portalType,
        termsAcceptedAt: inv.termsAcceptedAt,
        acceptedAt: inv.acceptedAt,
        inviteeName: inv.inviteeName,
        inviteeEmail: inv.inviteeEmail,
        firmId: inv.firmId,
        createdAt: inv.createdAt,
      }));
  },
});

/**
 * getTenantLeaseDetails — Returns lease/rental details for a tenant's property.
 * Pulls rentalDetails from the property record and tenancy information.
 */
export const getTenantLeaseDetails = query({
  args: { firmId: v.string(), tenantId: v.string(), email: v.optional(v.string()), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): unauthenticated lease read → portal auth + firm
    //    binding + session-derived tenant identity.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const aliases = portalCallerAliases(caller);
    if (!aliases.has(String(args.tenantId))) args.tenantId = String(caller._id);
    if (args.email && !aliases.has(String(args.email).toLowerCase())) args.email = String((caller as any).email || "") || undefined;
    const properties = await ctx.db
      .query("properties")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(2000);

    const leases: any[] = [];

    for (const prop of properties) {
      const propTenantId = (prop as any).currentTenantId || (prop as any).tenantId;
      const matchesTenant = propTenantId === args.tenantId ||
        propTenantId === args.email ||
        String(propTenantId).toLowerCase() === (args.email || '').toLowerCase();

      if (matchesTenant) {
        leases.push({
          propertyId: String(prop._id),
          propertyName: (prop as any).name || prop.address || 'Unnamed Property',
          propertyAddress: prop.address,
          propertyType: prop.propertyType,
          ownershipType: prop.ownershipType,
          rentalDetails: (prop as any).rentalDetails || null,
          category: prop.category,
          status: prop.status,
        });
      }

      // Also check unit-level tenants
      const units = (prop as any).units || [];
      for (const unit of units) {
        const unitTenantId = unit.currentTenantId || unit.tenantId;
        const unitTenantEmail = (unit.tenantEmail || '').toLowerCase();
        const matchesUnit = unitTenantId === args.tenantId ||
          unitTenantId === args.email ||
          String(unitTenantId).toLowerCase() === (args.email || '').toLowerCase() ||
          (unitTenantEmail && unitTenantEmail === (args.email || '').toLowerCase());

        if (matchesUnit) {
          leases.push({
            propertyId: String(prop._id),
            propertyName: (prop as any).name || prop.address || 'Unnamed Property',
            propertyAddress: prop.address,
            unitName: unit.name || unit.unitName || unit.label,
            unitId: unit.id,
            propertyType: prop.propertyType,
            ownershipType: prop.ownershipType,
            rentalDetails: (prop as any).rentalDetails || null,
            unitDetails: {
              tenantName: unit.tenantName,
              rentAmount: unit.rentAmount,
              leaseStart: unit.leaseStart || unit.leaseStartDate,
              leaseEnd: unit.leaseEnd || unit.leaseEndDate,
            },
            category: prop.category,
            status: prop.status,
          });
        }
      }
    }

    // Also check tenancies table
    const tenancies = await ctx.db
      .query("tenancies")
      .withIndex("by_tenant", (q) => q.eq("tenantId", args.tenantId))
      .take(200);

    for (const tenancy of tenancies) {
      // Check if we already have this property in the leases
      const propId = tenancy.propertyId;
      const exists = leases.find(l => l.propertyId === propId);
      if (!exists) {
        const prop: any = await ctx.db.get(propId as any);
        leases.push({
          propertyId: propId,
          propertyName: prop ? (prop.name || prop.address || 'Unnamed Property') : 'Unknown Property',
          propertyAddress: prop?.address || null,
          propertyType: prop?.propertyType || null,
          ownershipType: prop?.ownershipType || null,
          rentalDetails: prop?.rentalDetails || null,
          tenancyDetails: {
            startDate: tenancy.startDate,
            endDate: tenancy.endDate,
            rentAmount: tenancy.rentAmount,
            paymentFrequency: tenancy.paymentFrequency,
            status: tenancy.status,
          },
          category: prop?.category || null,
          status: prop?.status || null,
        });
      }
    }

    return leases;
  },
});

/**
 * getClientConsentRecords — Returns consent/acceptance records for a client portal user.
 * Uses the same portal_invites data as getPortalUserConsentRecords but named
 * separately for semantic clarity in the client dashboard.
 */
export const getClientConsentRecords = query({
  args: { email: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: consent records by bare email → portal auth + the
    //    email rebound to the caller's own aliases.
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const aliases = portalCallerAliases(caller);
    const probed = String(args.email || "").toLowerCase().trim();
    const email = aliases.has(probed) ? probed : String((caller as any).email || "").toLowerCase().trim();
    if (!email) return [];

    const invites = await ctx.db
      .query("portal_invites")
      .withIndex("by_email", (q) => q.eq("inviteeEmail", email))
      .take(100);

    return invites
      .filter(inv => inv.status === 'accepted')
      .map(inv => ({
        _id: inv._id,
        portalType: inv.portalType,
        termsAcceptedAt: inv.termsAcceptedAt,
        acceptedAt: inv.acceptedAt,
        inviteeName: inv.inviteeName,
        inviteeEmail: inv.inviteeEmail,
        firmId: inv.firmId,
        createdAt: inv.createdAt,
      }));
  },
});

// ─── Firm Portal Settings ────────────────────────────────────────────────

/**
 * getFirmPortalSettings — Gets portal settings for a firm, including
 * whether portal messaging is enabled for tenants and clients.
 */
export const getFirmPortalSettings = query({
  args: { firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): unauthenticated read → authenticated caller (staff
    //    or portal) + firm binding (read by both the resident portal and
    //    the admin Portal Access settings screen).
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const settings = await ctx.db
      .query("portal_settings")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .first();
    // ── VMS CAPABILITY (2026-11-27): additive field — the founder-approved
    //    entitlement flag from the FIRM record (distinct from the operational
    //    portal_settings.vmsEnabled toggle below). The resident portal
    //    AND-gates the Visitors tab on it; the admin Portal Access section
    //    swaps its operational toggles for the request-access card when it
    //    is false. Backend enforcement lives in assertVmsEntitlement.
    //    Two-form firm lookup (custom id field, then raw Convex _id) — the
    //    same convention as the VMS entitlement family.
    let vmsFirm: any = await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), args.firmId))
      .first();
    if (!vmsFirm) {
      try { vmsFirm = await ctx.db.get(args.firmId as any); } catch { /* not a valid Convex id */ }
    }
    const vmsCapability = vmsFirm ? vmsFirm.vmsEnabled === true : false;
    // Default settings if none exist — the SAME defaults the upsert path
    // writes for a brand-new row (Round QA §1: the two return shapes now
    // agree, so the client sees one honest type instead of a 3-field
    // object that silently lacked the VMS fields).
    if (!settings) {
      return {
        tenantMessagingEnabled: false,
        clientMessagingEnabled: false,
        paymentProofUploadEnabled: true,
        vmsEnabled: false,
        vmsGatekeeperNotifications: false,
        vmsResidentNotifications: false,
        vmsGracePeriodMinutes: 30,
        vmsDefaultExpiryHours: 6,
        vmsBusinessExpiryHours: 2,
        vmsCapability,
      };
    }
    return { ...settings, vmsCapability };
  },
});

/**
 * updateFirmPortalSettings — Updates portal settings for a firm.
 * Admins use this to enable/disable tenant messaging, client messaging, etc.
 */
export const updateFirmPortalSettings = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    tenantMessagingEnabled: v.optional(v.boolean()),
    clientMessagingEnabled: v.optional(v.boolean()),
    paymentProofUploadEnabled: v.optional(v.boolean()),
    // VMS settings
    vmsEnabled: v.optional(v.boolean()),
    vmsGatekeeperNotifications: v.optional(v.boolean()),
    vmsResidentNotifications: v.optional(v.boolean()),
    vmsGracePeriodMinutes: v.optional(v.number()),
    vmsDefaultExpiryHours: v.optional(v.number()),
    // Unified Pass (2026-12-15): tight window cap for Business / Delivery passes
    vmsBusinessExpiryHours: v.optional(v.number()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ── ROUND A (C4): UNCONDITIONAL staff auth — previously `if (args.userEmail)`
    //    meant anonymous callers could rewrite any firm's portal settings.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const joinedFirms: string[] = (caller as any).joinedFirmIds || [];
    const settingsFirm = String(args.firmId || "");
    if (String((caller as any).firmId || "") !== settingsFirm && !joinedFirms.includes(settingsFirm)) {
      try {
        await ctx.db.insert("securityEvents", {
          eventType: "cross_firm_access_attempt",
          details: `updateFirmPortalSettings: caller (firm ${caller.firmId}) attempted to update settings for firm ${settingsFirm}`,
          timestamp: Date.now(),
        });
      } catch {}
      throw new Error("Not authorized: cannot update settings for a different firm.");
    }
    const { firmId, userEmail, sessionToken: _st, ...updates } = args;
    const existing = await ctx.db
      .query("portal_settings")
      .withIndex("by_firm", (q) => q.eq("firmId", firmId))
      .first();

    if (existing) {
      // Strip userEmail before patching — it's not a field in portal_settings
      const { userEmail: _ignored, ...patchData } = updates as any;
      await ctx.db.patch(existing._id, { ...patchData, updatedAt: Date.now() });
    } else {
      const { userEmail: _ignored, ...insertData } = updates as any;
      await ctx.db.insert("portal_settings", {
        firmId,
        ...insertData,
        tenantMessagingEnabled: updates.tenantMessagingEnabled ?? false,
        clientMessagingEnabled: updates.clientMessagingEnabled ?? false,
        paymentProofUploadEnabled: updates.paymentProofUploadEnabled ?? true,
        vmsEnabled: updates.vmsEnabled ?? false,
        vmsGatekeeperNotifications: updates.vmsGatekeeperNotifications ?? false,
        vmsResidentNotifications: updates.vmsResidentNotifications ?? false,
        vmsGracePeriodMinutes: updates.vmsGracePeriodMinutes ?? 30,
        vmsDefaultExpiryHours: updates.vmsDefaultExpiryHours ?? 6,
        vmsBusinessExpiryHours: updates.vmsBusinessExpiryHours ?? 2,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    }
  },
});

/**
 * decideResidentSentryPassRequest — One-click Activate / Decline from a
 * resident's Sentry Pass enablement request card inside Messages.
 *
 * When activated:
 *  - Frictionlessly enables Sentry Pass capability on the firm (vmsEnabled: true)
 *    and operational portal_settings (vmsEnabled: true) + property override if needed
 *    (no blocking paywall dead-end; billing follows the existing add-on pricing).
 *  - Persists requestActionStatus ("approved" | "declined") on the portal_messages row.
 *  - Posts an in-thread confirmation reply so the resident sees immediate feedback.
 */
export const decideResidentSentryPassRequest = mutation({
  args: {
    messageId: v.id("portal_messages"),
    decision: v.union(v.literal("activate"), v.literal("decline")),
    firmId: v.string(),
    adminId: v.string(),
    adminName: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requireStaffCaller(ctx, {
      sessionToken: args.sessionToken,
      userEmail: args.userEmail,
      firmId: args.firmId,
    });
    assertSameFirm(caller, args.firmId);

    const msg: any = await ctx.db.get(args.messageId);
    if (!msg) throw new Error("Request message not found");
    if (String(msg.firmId || "") !== String(args.firmId)) {
      throw new Error("Not authorized: cross-firm request action denied.");
    }
    if (msg.requestActionStatus && msg.requestActionStatus !== "pending") {
      return { success: true, alreadyDecided: true, status: msg.requestActionStatus };
    }

    const now = Date.now();
    const newStatus = args.decision === "activate" ? "approved" : "declined";
    const actorName = args.adminName || (caller as any).name || "Property Manager";

    await ctx.db.patch(msg._id, {
      requestActionStatus: newStatus,
      requestDecidedAt: now,
      requestDecidedBy: String(args.adminId || (caller as any)._id || ""),
      requestDecidedByName: actorName,
      status: "replied",
      isRead: true,
      updatedAt: now,
    } as any);

    if (args.decision === "activate") {
      // 1. Ensure firm-level vmsEnabled capability is active (frictionless add-on activation)
      let firmRow: any = await ctx.db
        .query("firms")
        .filter((q: any) => q.eq(q.field("id"), args.firmId))
        .first();
      if (!firmRow) {
        try { firmRow = await ctx.db.get(args.firmId as any); } catch { /* ignore */ }
      }
      if (firmRow) {
        // CRASH FIX (owner report: "Visitors — Something Went Wrong" right
        // after activating SentryPass): activation previously set ONLY
        // vmsEnabled/vmsRequestStatus, but every VMS query the Visitors tab
        // mounts (getResidentTokens) runs assertVmsEntitlementReadOnly →
        // assertVmsEntitlementCore, whose add-on gate THROWS VMS_ADDON_REQUIRED
        // when firm.subscriptionAddons.vms is missing/none — so the freshly
        // enabled tab crashed, and "Try Again" re-threw (the Convex watch
        // keeps the stored error). Granting SentryPass now also seeds the
        // add-on grant, mirroring exactly what startVmsAddonTrial /
        // seedVmsPersonas write. A still-active trial/active grant is kept
        // untouched; an EXPIRED/SUSPENDED grant is left as-is (the resident
        // UI maps that entitlement error to a graceful disabled state).
        const existingVmsAddon = (firmRow.subscriptionAddons as any)?.vms;
        const addonHealthy = existingVmsAddon
          && (existingVmsAddon.status === 'trial' || existingVmsAddon.status === 'active');
        const updatedAddons = addonHealthy
          ? (firmRow.subscriptionAddons as any)
          : {
              ...((firmRow.subscriptionAddons as any) || {}),
              vms: {
                status: 'trial',
                trialStartsAt: now,
                trialEndsAt: now + 30 * 24 * 60 * 60 * 1000, // 30 days, same as startVmsAddonTrial
              },
            };
        await ctx.db.patch(firmRow._id, {
          vmsEnabled: true,
          vmsRequestStatus: "approved",
          vmsApprovedAt: firmRow.vmsApprovedAt ?? now,
          subscriptionAddons: updatedAddons,
        } as any);
      }

      // 2. Ensure portal_settings.vmsEnabled is true
      const existingSettings = await ctx.db
        .query("portal_settings")
        .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
        .first();
      if (existingSettings) {
        await ctx.db.patch(existingSettings._id, {
          vmsEnabled: true,
          updatedAt: now,
        });
      } else {
        await ctx.db.insert("portal_settings", {
          firmId: args.firmId,
          tenantMessagingEnabled: true,
          clientMessagingEnabled: false,
          paymentProofUploadEnabled: true,
          vmsEnabled: true,
          vmsGatekeeperNotifications: true,
          vmsResidentNotifications: true,
          vmsGracePeriodMinutes: 30,
          vmsDefaultExpiryHours: 6,
          createdAt: now,
          updatedAt: now,
        });
      }

      // 3. Ensure per-property automationSettings.vmsEnabled is not explicitly false
      if (msg.propertyId) {
        const propRow: any = await ctx.db
          .query("properties")
          .withIndex("by_custom_id", (q: any) => q.eq("id", msg.propertyId))
          .first();
        if (propRow && propRow.automationSettings?.vmsEnabled === false) {
          await ctx.db.patch(propRow._id, {
            automationSettings: {
              ...(propRow.automationSettings || {}),
              vmsEnabled: true,
            },
          } as any);
        }
      }
    }

    // Post in-thread confirmation/decline feedback for the resident
    const unitPart = msg.requestUnitName ? `Unit ${msg.requestUnitName}` : "your unit";
    const propPart = msg.requestPropertyName ? ` at ${msg.requestPropertyName}` : "";
    const replyContent = args.decision === "activate"
      ? `✅ Sentry Pass has been activated for ${unitPart}${propPart}. You can now open the Visitors tab in your Residents' Portal to generate 6-digit visitor access codes.`
      : `Your request to enable Sentry Pass for ${unitPart}${propPart} was declined by ${actorName}. Please reply here if you have any questions.`;

    if (msg.conversationId) {
      await ctx.db.insert("portal_messages", {
        firmId: args.firmId,
        conversationId: String(msg.conversationId),
        senderId: String(args.adminId || (caller as any)._id || "admin"),
        senderName: actorName,
        senderRole: "Admin",
        subject: args.decision === "activate" ? "Sentry Pass Activated" : "Sentry Pass Request Declined",
        content: replyContent,
        attachments: [],
        attachmentNames: [],
        propertyId: msg.propertyId,
        unitId: msg.unitId,
        status: "unread",
        isRead: false,
        createdAt: now,
        updatedAt: now,
      });
      const conv: any = await ctx.db.get(msg.conversationId as any);
      if (conv) {
        await ctx.db.patch(conv._id, {
          lastMessageAt: now,
          lastMessagePreview: replyContent.substring(0, 80),
          lastMessageBy: "admin",
          lastMessageIsAutomation: false,
          unreadByParticipant: (conv.unreadByParticipant || 0) + 1,
          unreadByAdmin: 0,
          updatedAt: now,
        });
      }
    }

    return { success: true, status: newStatus };
  },
});

// ═══════════════════════════════════════════════════════════════════════════════
// NOTICE BOARD — Property managers post notices visible to all tenants
// ═══════════════════════════════════════════════════════════════════════════════

/** Create a new notice (admin only) — automatically triggers email notifications server-side */
export const createNotice = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    authorId: v.string(),
    authorName: v.optional(v.string()),
    title: v.string(),
    body: v.string(),
    priority: v.union(v.literal("normal"), v.literal("important"), v.literal("urgent")),
    isPinned: v.optional(v.boolean()),
    propertyId: v.optional(v.string()),
    unitId: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // P6 SECURITY FIX: Verify caller belongs to the firm they're posting a notice for.
    // The authenticated firm (auth.firmId) is the trusted source of truth —
    // args.firmId is user-supplied and only used for the cross-firm check.
    // All subsequent writes/logs/scheduler calls use auth.firmId, not args.firmId.
    // P6 SECURITY FIX (ROUND A C4): UNCONDITIONAL staff auth — previously
    // `if (args.userEmail)` meant anonymous callers could post notices to
    // any firm's residents.
    const noticeCaller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    let authFirmId = args.firmId;
    {
      const joinedFirms: string[] = (noticeCaller as any).joinedFirmIds || [];
      const noticeFirm = String(args.firmId || "");
      if (String((noticeCaller as any).firmId || "") !== noticeFirm && !joinedFirms.includes(noticeFirm)) {
        try {
          await ctx.db.insert("securityEvents", {
            eventType: "cross_firm_access_attempt",
            details: `createNotice: caller (firm ${noticeCaller.firmId}) attempted to post notice for firm ${noticeFirm}`,
            timestamp: Date.now(),
          });
        } catch {}
        throw new Error("Not authorized: cannot post notices for a different firm.");
      }
      // Trust the authenticated firmId over the user-supplied one.
      if ((noticeCaller as any).firmId) authFirmId = (noticeCaller as any).firmId;
    }
    const now = Date.now();
    const noticeId = await ctx.db.insert("portal_notices", {
      firmId: authFirmId,
      authorId: args.authorId,
      authorName: args.authorName,
      title: args.title,
      body: args.body,
      priority: args.priority,
      isPinned: args.isPinned ?? false,
      propertyId: args.propertyId,
      unitId: args.unitId,
      status: "active",
      expiresAt: args.expiresAt,
      createdAt: now,
      updatedAt: now,
    });

    // TASK 20: Schedule email notification NON-BLOCKING. The scheduler
    // returns immediately — the actual email sending happens asynchronously.
    // Don't await it (the await just confirms scheduling, but removing it
    // makes the intent clearer).
    try {
      ctx.scheduler.runAfter(0, internal.portals.sendNoticeEmailsForFirm, {
        firmId: authFirmId,
        noticeTitle: args.title,
        noticeBody: args.body,
        noticePriority: args.priority,
        noticePropertyId: args.propertyId,
      });
    } catch (e) {
      console.warn("[createNotice] Failed to schedule notice emails:", (e as any)?.message);
    }

    // TASK 20: Log activity NON-BLOCKING. Wrap in try-catch so that if
    // logActivity fails (e.g., schema mismatch, timeout), the notice
    // creation still succeeds. The notice IS already in the DB at this point.
    try {
      await ctx.runMutation(internal.myFunctions.logActivity, {
        firmId: authFirmId,
        userId: args.authorId,
        userName: args.authorName,
        action: "Posted notice",
        targetType: "notice",
        targetId: String(noticeId),
        targetName: args.title,
      });
    } catch (e) {
      console.warn("[createNotice] Failed to log activity:", (e as any)?.message);
    }

    return noticeId;
  },
});

// ─── ROUND A2: DELETED `updateNotice` — zero callers anywhere in the
//    repository and no authentication (Round 8 precedent: dead +
//    unauthenticated exports are removed, not kept). Was: bare-id notice patch, zero callers, and its sessionToken arg was never checked.

/** Archive (soft-delete) a notice (admin only) */
export const archiveNotice = mutation({
  args: { noticeId: v.id("portal_notices"), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: was UNAUTHENTICATED (bare-id patch + activity log) →
    //    staff auth + the notice's own firm binding.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const notice = await ctx.db.get(args.noticeId);
    if (!notice) throw new Error("Notice not found");
    assertSameFirm(caller, notice.firmId as any);

    await ctx.db.patch(args.noticeId, { status: "archived", updatedAt: Date.now() });

    // Log activity
    if (notice) {
      await ctx.runMutation(internal.myFunctions.logActivity, {
        firmId: notice.firmId as string,
        action: "Archived notice",
        targetType: "notice",
        targetId: args.noticeId,
        targetName: notice.title as string,
      });
    }
  },
});

/** Restore an archived notice (admin only) */
export const restoreNotice = mutation({
  args: { noticeId: v.id("portal_notices"), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: was UNAUTHENTICATED (bare-id patch) → staff auth +
    //    the notice's own firm binding.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const notice = await ctx.db.get(args.noticeId);
    if (!notice) throw new Error("Notice not found");
    assertSameFirm(caller, notice.firmId as any);

    await ctx.db.patch(args.noticeId, { status: "active", updatedAt: Date.now() });

    // Log activity
    if (notice) {
      await ctx.runMutation(internal.myFunctions.logActivity, {
        firmId: notice.firmId as string,
        action: "Restored notice",
        targetType: "notice",
        targetId: args.noticeId,
        targetName: notice.title as string,
      });
    }
  },
});

/** Get all active notices for a firm (used by tenant portal).
 *  Automatically filters out expired notices and sorts: pinned first,
 *  then by priority (urgent → important → normal), then by recency. */
export const getActiveNotices = query({
  args: {
    firmId: v.string(),
    propertyId: v.optional(v.string()),
    unitId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ── ROUND A (C2): unauthenticated firm notice read → portal auth +
    //    firm binding (notices carry arrears/notice content for residents).
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const now = Date.now();
    const allNotices = await ctx.db
      .query("portal_notices")
      .withIndex("by_firm_status", (q) => q.eq("firmId", args.firmId).eq("status", "active"))
      .take(200);

    // Filter: remove expired, and scope to property/unit if specified
    const filtered = allNotices.filter((n) => {
      // Remove expired notices
      if (n.expiresAt && n.expiresAt < now) return false;
      // If propertyId specified on notice, only show to matching property or global (no propertyId)
      if (n.propertyId && args.propertyId && n.propertyId !== args.propertyId) return false;
      // If notice has no propertyId, it's global — show to everyone
      // If unitId specified on notice, only show to matching unit
      if (n.unitId && args.unitId && n.unitId !== args.unitId) return false;
      // If notice has a propertyId but no unitId, show to all units in that property
      return true;
    });

    // Sort: pinned first, then by priority weight, then by recency
    const priorityWeight: Record<string, number> = { urgent: 0, important: 1, normal: 2 };
    filtered.sort((a, b) => {
      // Pinned first
      const aPin = a.isPinned ? 0 : 1;
      const bPin = b.isPinned ? 0 : 1;
      if (aPin !== bPin) return aPin - bPin;
      // Then by priority
      const aPri = priorityWeight[a.priority] ?? 2;
      const bPri = priorityWeight[b.priority] ?? 2;
      if (aPri !== bPri) return aPri - bPri;
      // Then by recency (newest first)
      return b.createdAt - a.createdAt;
    });

    return filtered;
  },
});

/** Get all notices for a firm (admin view — includes archived) */
export const getAllNotices = query({
  args: {
    firmId: v.string(),
    status: v.optional(v.union(v.literal("active"), v.literal("archived"))),
    propertyId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ─── ROUND A2: admin notice board read (includes archived/draft
    //    content) → staff auth + firm binding.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    // TASK 20: Use a simple table scan instead of index-based query.
    // This is less efficient but more resilient — if an index is missing
    // or not yet deployed, the query still works. For a typical firm with
    // a few dozen notices, the performance difference is negligible.
    const allNotices = await ctx.db.query("portal_notices").take(500);

    // Filter by firmId
    let results = allNotices.filter((n: any) => n.firmId === args.firmId);

    // Filter by status if specified
    if (args.status) {
      results = results.filter((n: any) => n.status === args.status);
    }

    // Filter by propertyId if specified
    if (args.propertyId) {
      results = results.filter((n: any) => !n.propertyId || n.propertyId === args.propertyId);
    }

    // Sort by createdAt descending (newest first)
    results.sort((a: any, b: any) => (b.createdAt || 0) - (a.createdAt || 0));

    return results;
  },
});

// ─── ROUND A2: DELETED `getNotice` — zero callers anywhere in the
//    repository and no authentication (Round 8 precedent: dead +
//    unauthenticated exports are removed, not kept). Was: bare-id notice read (superseded by getAllNotices, staff-gated).

// ─── ROUND A2: DELETED `resolvePortalUserByToken` — zero callers anywhere in the
//    repository and no authentication (Round 8 precedent: dead +
//    unauthenticated exports are removed, not kept). Was: portalAccessToken → email/name/firmId lookup with no callers (App.tsx reads the token from the session user object, not the API).

/**
 * ensurePortalAccessToken — Generates a portal access token for a user if they
 * don't have one. Returns the existing or new token. Called on login/portal load.
 */
export const ensurePortalAccessToken = mutation({
  args: { email: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ── ROUND A (C3): this was an UNAUTHENTICATED user-record write —
    //    anyone could mint/rotate a portal access token for any user by
    //    email. Now: portal auth, and the token is only ever minted for
    //    the CALLER's own account (args.email is rebound to the session
    //    identity; a caller-supplied email for someone else is ignored).
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    if (!portalCallerAliases(caller).has(String(args.email).toLowerCase())) {
      args.email = String((caller as any).email || args.email);
    }
    const email = args.email.toLowerCase().trim();
    const user = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", email))
      .first();

    if (!user) return null;
    const existingToken = (user as any).portalAccessToken;
    if (existingToken) return existingToken;

    // Generate a unique token (ensure no collision)
    let token = generatePortalAccessToken();
    let attempts = 0;
    while (attempts < 10) {
      const existing = await ctx.db
        .query("users")
        .withIndex("by_portal_access_token", (q) => q.eq("portalAccessToken", token))
        .first();
      if (!existing) break;
      token = generatePortalAccessToken();
      attempts++;
    }

    await ctx.db.patch(user._id, { portalAccessToken: token } as any);
    return token;
  },
});

// ═══════════════════════════════════════════════════════════════════════════════
// NOTIFICATION PREFERENCES — Per-firm email toggle settings
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * notifyAutomationDigest — internalMutation called by the
 * processScheduledMessages dispatch action after a run, once per firm with
 * automation activity. Creates ONE in-app notification + ONE FCM push for
 * the firm's admin team summarising what the automation engine just did
 * ("12 automated messages sent, 2 failed — review in Scheduled").
 *
 * USER DIRECTIVE (2026-09-14): "we need to ensure there is some way of
 * tracking this and know when an automated message has been sent out…
 * a robust system that keeps everyone accountable." The digest is the
 * push-side answer; the Scheduled tab's Live queue + history and the
 * Outbox's automation_logs are the full audit trail it links to.
 *
 * Deliberately ONE digest per firm per dispatch run (never per message):
 * a 100-unit estate sends ~100 ladder messages in the 08:00 WAT batch —
 * per-message pushes would be an un-installable spam storm.
 */
export const notifyAutomationDigest = internalMutation({
  args: { firmId: v.string(), sent: v.number(), failed: v.number() },
  handler: async (ctx, args) => {
    const total = args.sent + args.failed;
    if (total <= 0) return { success: true, skipped: true };
    const title = args.failed > 0
      ? `Automation: ${args.failed} of ${total} message${total === 1 ? "" : "s"} failed`
      : `Automation sent ${args.sent} message${args.sent === 1 ? "" : "s"}`;
    // ROUND 53 (badge-parity fix): the delivery history — per-message send
    // status, provider response and the reason for every failure — lives in
    // the SENT tab (OutboxTab, automation_logs). The Scheduled tab only shows
    // the live queue + a capped recent-dispatch list, so both the copy and
    // the deep link now point at Sent (the tab whose badge also carries the
    // unread digest count, cleared on visit).
    const message = args.failed > 0
      ? `${args.sent} automated message${args.sent === 1 ? "" : "s"} delivered, ${args.failed} failed — check Messages → Sent for the failure reasons and follow-up.`
      : `Automated reminders went out to ${args.sent} recipient${args.sent === 1 ? "" : "s"}. Full delivery history is in Messages → Sent.`;
    await notifyFirmAdmins(ctx, {
      firmId: args.firmId,
      title,
      message,
      type: "automation_digest",
      link: { view: "messaging", context: { initialTab: "outbox" } },
    });
    return { success: true };
  },
});

/**
 * notifyFirmAdmins — Internal helper that creates an in-app notification
 * for every Admin/Lawyer/Paralegal in the firm AND optionally schedules an
 * email notification. Used by createMaintenanceTicket, createClientServiceRequest,
 * sendPortalMessage, and other portal-inbound mutations so the practitioner
 * is alerted that a portal user has taken an action that needs attention.
 *
 * This is the missing piece that made the notification bell appear empty —
 * portal submissions created records but never created notifications for
 * the admin team.
 */
async function notifyFirmAdmins(
  ctx: any,
  args: {
    firmId: string;
    title: string;
    message: string;
    type: string;             // notification type key (see NOTIFICATION_TYPE_DEFAULTS)
    link?: any;               // navigation context for the in-app notification
    actionLink?: string;      // optional URL
    actorName?: string;       // portal user's name (for the email body)
    actorEmail?: string;
  }
) {
  const now = new Date().toISOString();

  // 1. Find all admin-team users in the firm (Admin, Lawyer, Paralegal, ExternalCounsel)
  const allUsers = await ctx.db
    .query("users")
    .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
    .take(200);
  const adminRoles = new Set(["Admin", "Lawyer", "Paralegal", "ExternalCounsel"]);
  const admins = allUsers.filter((u: any) => adminRoles.has(u.role));

  // 2. Create an in-app notification for each admin
  for (const admin of admins) {
    try {
      await ctx.db.insert("notifications", {
        firmId: args.firmId,
        userId: String(admin._id),
        title: args.title,
        message: args.message,
        type: args.type,
        link: args.link,
        actionLink: args.actionLink,
        timestamp: Date.now(),
        isRead: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    } catch (e) {
      console.warn("[notifyFirmAdmins] Failed to create notification for admin:", (e as any)?.message);
    }
  }

  // 2.5 REAL FCM PUSH to the admins' devices (2026-09-14). This function's
  //     old comment assumed "the frontend polls for new notifications and
  //     triggers a local notification" — no such polling exists anywhere in
  //     the client, so portal submissions never reached anyone's notification
  //     shade. Dispatch a real FCM push to every admin with a registered
  //     device; admins without tokens still get the email from step 3.
  //     Fire-and-forget: a push failure never blocks the portal submission.
  try {
    // Smart categorization (2026-09-14): channelId auto-derived from args.type
    // (portal_new_message → messages channel; maintenance/service requests →
    // tasks channel) by dispatchFcm. Per-conversation tag groups each portal
    // thread into ONE tray row; the body already carries the real preview.
    const conversationTag = args.link?.id
      ? `conversation:${String(args.link.id)}`
      : args.link?.context?.activeConversationId
        ? `conversation:${String(args.link.context.activeConversationId)}`
        : undefined;
    await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
      userIds: admins.map((a: any) => String(a._id)),
      title: args.title,
      body: args.message,
      data: {
        type: args.type,
        view: args.link?.view || "messaging",
        conversationId: String(args.link?.id || args.link?.context?.activeConversationId || ""),
        // ROUND 53: forward the intended landing tab (e.g. "outbox" for
        // automation digests) so tapping the push opens the SAME surface the
        // in-app notification row deep-links to — previously the payload had
        // no initialTab and every push tap fell back to Conversations.
        initialTab: args.link?.context?.initialTab || "",
      },
      ...(conversationTag ? { tag: conversationTag } : {}),
    });
  } catch (e: any) {
    console.warn("[notifyFirmAdmins] Push dispatch failed:", (e as any)?.message);
  }

  // 3. Schedule an email notification — BUT only if the primary admin hasn't
  //    registered for push notifications. Smart delivery: push OR email, not both.
  //    If the admin has the mobile app installed, step 2.5 dispatches a REAL
  //    FCM push to their registered device tokens. No need to spam their inbox too.
  try {
    const emailEnabled = await isEmailNotificationEnabled(ctx, args.firmId, args.type);
    if (emailEnabled) {
      // Find the firm's primary admin email (first Admin user)
      const primaryAdmin = admins.find((u: any) => u.role === "Admin") || admins[0];
      // SMART DELIVERY: skip email if the admin has push notifications enabled —
      // step 2.5 dispatches a REAL FCM push to their registered devices, so
      // email on top would be double-notification spam.
      const hasPushEnabled = primaryAdmin && (primaryAdmin as any).pushNotificationEnabled === true;
      if (primaryAdmin?.email && !hasPushEnabled) {
        ctx.scheduler.runAfter(0, internal.portals.sendAdminNotificationEmail, {
          firmId: args.firmId,
          toEmail: primaryAdmin.email,
          toName: primaryAdmin.name || "Admin",
          title: args.title,
          body: args.message + (args.actorName ? `\n\nFrom: ${args.actorName}${args.actorEmail ? ` (${args.actorEmail})` : ''}` : ''),
          notificationType: args.type,
        });
      }
    }
  } catch (e) {
    console.warn("[notifyFirmAdmins] Failed to schedule email:", (e as any)?.message);
  }
}

/**
 * NOTIFICATION_TYPE_DEFAULTS — Source of truth for every notification type.
 * Each entry: { label, category, defaultEnabled, alwaysOn, description }
 *
 * defaultEnabled = whether email is ON when the firm has no saved preference.
 * alwaysOn       = cannot be toggled off (system-critical emails).
 */
export const NOTIFICATION_TYPE_DEFAULTS: Record<string, {
  label: string;
  category: "property" | "legal" | "portal" | "system";
  defaultEnabled: boolean;
  alwaysOn?: boolean;
  description: string;
}> = {
  // ── Property / Atrium (Resident-facing) ──
  notice_board_post:     { label: "Notice Board Post",      category: "property", defaultEnabled: true,  description: "A new notice is published on the notice board" },
  portal_message:        { label: "New Portal Message",     category: "property", defaultEnabled: true,  description: "Admin sends a message to a resident" },
  rent_reminder:         { label: "Rent Reminder",          category: "property", defaultEnabled: true,  description: "Upcoming or overdue rent reminder" },
  late_payment_notice:   { label: "Late Payment Notice",    category: "property", defaultEnabled: true,  description: "Formal notice of overdue payment" },
  payment_receipt:       { label: "Payment Receipt",        category: "property", defaultEnabled: true,  description: "Confirmation of a received payment" },
  service_charge_alert:  { label: "Service Charge Alert",   category: "property", defaultEnabled: true,  description: "New or updated service charge" },
  service_charge_due:    { label: "Service Charge Due",     category: "property", defaultEnabled: true,  description: "Service charge payment is due" },
  maintenance_update:    { label: "Maintenance Update",     category: "property", defaultEnabled: false, description: "Status change on a maintenance ticket" },
  access_restriction:    { label: "Access Restriction",     category: "property", defaultEnabled: true,  description: "Property access restriction notice" },
  lease_renewal:         { label: "Lease Renewal Notice",   category: "property", defaultEnabled: true,  description: "Lease renewal reminder or notice" },
  penalty_notice:        { label: "Penalty Notice",         category: "property", defaultEnabled: true,  description: "Late fee or penalty issued" },
  default_notice:        { label: "Default Notice",         category: "property", defaultEnabled: true,  description: "Formal default notice before legal action" },
  eviction_notice:       { label: "Eviction Notice",        category: "property", defaultEnabled: true,  description: "Formal eviction notice" },

  // ── Legal / Vega (Client-facing) ──
  matter_activation:     { label: "Matter Activation",      category: "legal",    defaultEnabled: false, description: "A new matter is activated for a client" },
  document_upload:       { label: "Document Upload",        category: "legal",    defaultEnabled: false, description: "New document added to a matter" },
  task_assignment:       { label: "Task Assignment",        category: "legal",    defaultEnabled: false, description: "A task is assigned to a team member" },
  court_filing:          { label: "Court Filing Update",    category: "legal",    defaultEnabled: false, description: "Update on a court filing" },
  deadline_reminder:     { label: "Deadline Reminder",      category: "legal",    defaultEnabled: true,  description: "Upcoming filing or statutory deadline" },

  // ── Portal / Account ──
  portal_invitation:     { label: "Portal Invitation",      category: "portal",   defaultEnabled: true,  alwaysOn: true, description: "Invitation to join the portal" },
  password_reset:        { label: "Password Reset",         category: "portal",   defaultEnabled: true,  alwaysOn: true, description: "Password reset request" },
  portal_access_revoked: { label: "Portal Access Revoked",  category: "portal",   defaultEnabled: true,  description: "Portal access has been revoked" },

  // ── Portal Inbound (admin-facing — when a portal user submits something) ──
  // These notify the PRACTITIONER that a portal user has taken an action
  // that needs their attention. Email + in-app notification to all admins.
  portal_new_message:        { label: "New Portal Message",       category: "portal", defaultEnabled: true,  description: "A client or resident sent a new portal message" },
  portal_maintenance_ticket: { label: "New Maintenance Ticket",   category: "portal", defaultEnabled: true,  description: "A resident submitted a new maintenance ticket" },
  portal_service_request:    { label: "New Service Request",      category: "portal", defaultEnabled: true,  description: "A client submitted a new service request" },
  portal_payment_proof:      { label: "Payment Proof Submitted",  category: "portal", defaultEnabled: true,  description: "A resident uploaded a payment proof for review" },

  // ── Automation digest (admin-facing — accountability for engine sends) ──
  // One per firm per dispatch run: "Automation sent 12 messages" /
  // "3 of 15 failed". Push + in-app always; email OFF by default (the
  // Scheduled tab is the audit trail, the push is the heads-up).
  automation_digest:     { label: "Automation Digest",       category: "property", defaultEnabled: false, description: "Summary when scheduled automations send or fail" },

  // ── System ──
  verification_code:     { label: "Verification Code",      category: "system",   defaultEnabled: true,  alwaysOn: true, description: "Email verification during signup" },
  security_breach:       { label: "Security Breach",        category: "system",   defaultEnabled: true,  alwaysOn: true, description: "NDPA breach notification" },
};

/** Get notification preferences for a firm (returns merged with defaults) */
export const getNotificationPreferences = query({
  args: { firmId: v.string(), sessionToken: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // ─── ROUND A2: firm settings read → staff auth + firm binding (the
    //    paired updateNotificationPreferences mutation was already gated).
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
    const row = await ctx.db
      .query("notification_preferences")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .first();

    const saved: Record<string, boolean> = row?.preferences ?? {};
    // Merge: saved overrides defaults
    const merged: Record<string, { enabled: boolean; alwaysOn: boolean }> = {};
    for (const [key, meta] of Object.entries(NOTIFICATION_TYPE_DEFAULTS)) {
      merged[key] = {
        enabled: saved[key] ?? meta.defaultEnabled,
        alwaysOn: !!meta.alwaysOn,
      };
    }
    return { preferences: merged, _id: row?._id };
  },
});

/** Update (or create) notification preferences for a firm */
export const updateNotificationPreferences = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    preferences: v.any(), // { [typeKey: string]: boolean }
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: firmId was trusted — any caller could rewrite
    // another firm's notification preferences.
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail, firmId: args.firmId });
    const now = Date.now();
    const existing = await ctx.db
      .query("notification_preferences")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .first();

    if (existing) {
      // Merge new preferences with existing
      const current = (existing.preferences as Record<string, boolean>) ?? {};
      const updated = { ...current, ...args.preferences };
      // Strip alwaysOn keys — they can never be turned off
      for (const [key, val] of Object.entries(updated)) {
        const meta = NOTIFICATION_TYPE_DEFAULTS[key];
        if (meta?.alwaysOn) updated[key] = true;
      }
      await ctx.db.patch(existing._id, { preferences: updated, updatedAt: now });
    } else {
      // First-time — ensure alwaysOn keys stay on
      const prefs: Record<string, boolean> = { ...args.preferences };
      for (const [key, val] of Object.entries(prefs)) {
        const meta = NOTIFICATION_TYPE_DEFAULTS[key];
        if (meta?.alwaysOn) prefs[key] = true;
      }
      await ctx.db.insert("notification_preferences", {
        firmId: args.firmId,
        preferences: prefs,
        createdAt: now,
        updatedAt: now,
      });
    }
  },
});

/** Check if a given notification type has email enabled for a firm */
export async function isEmailNotificationEnabled(
  ctx: any,
  firmId: string,
  typeKey: string,
): Promise<boolean> {
  const row: any = await ctx.db
    .query("notification_preferences")
    .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
    .first();

  const meta = NOTIFICATION_TYPE_DEFAULTS[typeKey];
  if (!meta) return false; // Unknown type — don't send
  if (meta.alwaysOn) return true; // Can never be turned off

  const saved: Record<string, boolean> = (row?.preferences as Record<string, boolean>) ?? {};
  return saved[typeKey] ?? meta.defaultEnabled;
}

// ═══════════════════════════════════════════════════════════════════════════════
// NOTICE EMAIL — Send email notification to residents when a notice is posted
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * sendNoticeEmails — Called after createNotice. Sends a light-mode email
 * to all accepted resident portal users in the targeted property (or all
 * residents if the notice is global). Respects notification preferences.
 *
 * All required data is passed as arguments to avoid circular internalAction
 * references within the same module.
 */
export const sendNoticeEmails = internalAction({
  args: {
    firmId: v.string(),
    noticeTitle: v.string(),
    noticeBody: v.string(),
    noticePriority: v.string(),
    noticePropertyId: v.optional(v.string()),
    recipients: v.array(v.object({
      name: v.string(),
      email: v.string(),
      relatedId: v.optional(v.string()),
    })),
  },
  handler: async (ctx, args): Promise<{ sent: number; total: number }> => {
    if (args.recipients.length === 0) {
      return { sent: 0, total: 0 };
    }

    // Filter to residents linked to the targeted property (if specified)
    const targetedResidents = args.noticePropertyId
      ? args.recipients.filter((r) => !r.relatedId || r.relatedId === args.noticePropertyId)
      : args.recipients;

    if (targetedResidents.length === 0) {
      return { sent: 0, total: args.recipients.length };
    }

    // Build and send light-mode email to each resident
    let sent = 0;
    const priorityLabel = args.noticePriority === "urgent" ? "URGENT" :
                          args.noticePriority === "important" ? "Important" : "";

    for (const resident of targetedResidents) {
      try {
        const htmlBody = buildLightModeNotificationEmail({
          recipientName: resident.name || "Resident",
          subject: `${priorityLabel ? `[${priorityLabel}] ` : ''}${args.noticeTitle}`,
          bodyContent: args.noticeBody,
          productName: "ATRIUM",
          brandColor: "#16A34A",
          gradientEnd: "#0F172A",
          portalLabel: "Residents' Portal",
          ctaLabel: "View Notice",
          ctaUrl: `${PRODUCTION_PORTAL_ORIGIN}/portal/tenant/login`,
        });

        await ctx.runAction(internal.communications.sendEmailCore, {
          to: resident.email,
          toName: resident.name || "Resident",
          subject: `${priorityLabel ? `[${priorityLabel}] ` : ''}New Notice: ${args.noticeTitle}`,
          htmlContent: htmlBody,
          firmId: args.firmId,
        });
        sent++;
      } catch (err: any) {
        console.error(`[sendNoticeEmails] Failed for ${resident.email}:`, err?.message);
      }
    }
    return { sent, total: targetedResidents.length };
  },
});

/**
 * sendNoticeEmailsForFirm — Server-side orchestrator called by createNotice.
 * Queries portal invites, checks notification preferences, and sends emails.
 * This eliminates the fragile client-side email orchestration pattern.
 */
export const sendNoticeEmailsForFirm = internalAction({
  args: {
    firmId: v.string(),
    noticeTitle: v.string(),
    noticeBody: v.string(),
    noticePriority: v.string(),
    noticePropertyId: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ sent: number; total: number; skipped: boolean }> => {
    // Step 1: Check if notice_board_post emails are enabled for this firm
    const prefsRow: any = await ctx.runQuery(internal.portals.getNotificationPreferencesInternal, {
      firmId: args.firmId,
    });
    const saved: Record<string, boolean> = prefsRow?.preferences ?? {};
    const meta = NOTIFICATION_TYPE_DEFAULTS["notice_board_post"];
    const emailsEnabled = meta && (saved["notice_board_post"] ?? meta.defaultEnabled);

    if (!emailsEnabled) {
      return { sent: 0, total: 0, skipped: true };
    }

    // Step 2: Fetch all accepted resident portal invites for this firm
    const invites: any[] = await ctx.runQuery(internal.portals.getFirmPortalInvitesInternal, {
      firmId: args.firmId,
    });

    const residents = invites
      .filter((inv: any) => inv.portalType === "resident" && inv.status === "accepted" && inv.inviteeEmail)
      .map((inv: any) => ({
        name: inv.inviteeName || "Resident",
        email: inv.inviteeEmail,
        relatedId: inv.relatedId || undefined,
      }));

    if (residents.length === 0) {
      return { sent: 0, total: 0, skipped: false };
    }

    // Step 3: Filter by property if the notice is property-scoped
    const targetedResidents = args.noticePropertyId
      ? residents.filter((r) => !r.relatedId || r.relatedId === args.noticePropertyId)
      : residents;

    if (targetedResidents.length === 0) {
      return { sent: 0, total: residents.length, skipped: false };
    }

    // Step 4: Build and send light-mode email to each resident
    let sent = 0;
    const priorityLabel = args.noticePriority === "urgent" ? "URGENT" :
                          args.noticePriority === "important" ? "Important" : "";

    for (const resident of targetedResidents) {
      try {
        const htmlBody = buildLightModeNotificationEmail({
          recipientName: resident.name || "Resident",
          subject: `${priorityLabel ? `[${priorityLabel}] ` : ''}${args.noticeTitle}`,
          bodyContent: args.noticeBody,
          productName: "ATRIUM",
          brandColor: "#16A34A",
          gradientEnd: "#0F172A",
          portalLabel: "Residents' Portal",
          ctaLabel: "View Notice",
          ctaUrl: `${PRODUCTION_PORTAL_ORIGIN}/portal/tenant/login`,
        });

        await ctx.runAction(internal.communications.sendEmailCore, {
          to: resident.email,
          toName: resident.name || "Resident",
          subject: `${priorityLabel ? `[${priorityLabel}] ` : ''}New Notice: ${args.noticeTitle}`,
          htmlContent: htmlBody,
          firmId: args.firmId,
        });
        sent++;
      } catch (err: any) {
        console.error(`[sendNoticeEmailsForFirm] Failed for ${resident.email}:`, err?.message);
      }
    }
    return { sent, total: targetedResidents.length, skipped: false };
  },
});

/**
 * getNotificationPreferencesInternal — Internal query used by sendNoticeEmailsForFirm
 * to check preferences without exposing to the public API.
 */
export const getNotificationPreferencesInternal = internalQuery({
  args: { firmId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("notification_preferences")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .first();
  },
});

/**
 * getFirmPortalInvitesInternal — Internal query used by sendNoticeEmailsForFirm.
 */
export const getFirmPortalInvitesInternal = internalQuery({
  args: { firmId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("portal_invites")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .take(100);
  },
});

// ─── ROUND A2: DELETED `getFirmPortalInvites` — zero callers anywhere in the
//    repository and no authentication (Round 8 precedent: dead +
//    unauthenticated exports are removed, not kept). Was: duplicate of getPortalInvitesByFirm (which is now staff-gated).

/**
 * buildLightModeNotificationEmail — Generates a professional light-mode HTML
 * email for any notification type. NOT used for portal invitations (which
 * retain their dark theme).
 *
 * EXPORTED (2026-12-16): the fee module's reminder/validation emails use
 * this same branded template — every client-facing notification email
 * renders from ONE builder.
 */
export function buildLightModeNotificationEmail(opts: {
  recipientName: string;
  subject: string;
  bodyContent: string;
  productName: string;
  brandColor: string;
  gradientEnd: string;
  portalLabel: string;
  ctaLabel?: string;
  ctaUrl?: string;
}): string {
  const ctaBlock = opts.ctaUrl && opts.ctaLabel ? `
    <div style="text-align:center;margin:28px 0 32px;">
      <a href="${opts.ctaUrl}" style="display:inline-block;background-color:${opts.brandColor};color:#ffffff;padding:14px 28px;font-size:15px;font-weight:700;text-decoration:none;border-radius:8px;">${opts.ctaLabel}</a>
    </div>` : '';

  return `<!DOCTYPE html>
<html lang="en" style="margin:0;padding:0;">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#f4f6f8;-webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;min-height:100vh;">
    <tr>
      <td align="center" style="padding:40px 16px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">

          <!-- Header -->
          <tr>
            <td style="background:linear-gradient(135deg,#0d1b2a 0%,${opts.gradientEnd} 100%);border-radius:16px 16px 0 0;padding:28px 32px 20px;text-align:center;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="text-align:center;">
                    <span style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:26px;font-weight:900;color:#ffffff;letter-spacing:-0.5px;">Practice<span style="color:${opts.brandColor};">Pro</span></span>
                    <span style="display:inline-block;margin-left:10px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;font-weight:800;color:${opts.brandColor};background:rgba(255,255,255,0.1);padding:3px 10px;border-radius:6px;letter-spacing:1.5px;vertical-align:middle;">${opts.productName}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="background:#ffffff;padding:32px 32px 24px;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:17px;font-weight:600;color:#1a202c;margin:0 0 8px;">Hello ${opts.recipientName},</p>
              <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;line-height:1.7;color:#4a5568;margin:0 0 20px;">
                ${opts.bodyContent.replace(/\n/g, '<br/>')}
              </p>
              ${ctaBlock}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background:#f8fafc;border-radius:0 0 16px 16px;padding:20px 32px;border-top:1px solid #e2e8f0;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="text-align:center;">
                    <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:11px;color:#a0aec0;margin:0 0 4px;">
                      PracticePro Systems Limited &middot; Lagos, Nigeria
                    </p>
                    <p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:10px;color:#cbd5e0;margin:0;">
                      NDPA 2023 Compliant &middot; ISO 27001 Aligned &middot; AES-256 Encrypted
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * sendAdminNotificationEmail — Internal action that sends an email
 * notification to a practitioner (admin) when a portal user takes an
 * action that needs their attention (new message, new ticket, new
 * service request, payment proof submitted).
 *
 * Called by notifyFirmAdmins() via the scheduler. Runs asynchronously
 * so the portal user's mutation returns immediately.
 */
export const sendAdminNotificationEmail = internalAction({
  args: {
    firmId: v.string(),
    toEmail: v.string(),
    toName: v.string(),
    title: v.string(),
    body: v.string(),
    notificationType: v.string(),
  },
  handler: async (ctx, args) => {
    try {
      // 2026-12-13 (owner spec): this is an INTERNAL staff notification —
      // the recipient is the firm's own team member, so the CTA is a
      // "Log In" button deep-linked to the exact workspace screen the
      // notification is about (never "Go to Portal", never the marketing
      // landing page): a submitted payment proof opens the Payment Proofs
      // review screen in Financials; messages/tickets/service requests
      // open the Messaging inbox; automation digests open Messages.
      // The firm's product picks the login-modal theme (Atrium emerald for
      // property firms, Vega blue for legal).
      let firmProduct: string | null = null;
      try {
        const firmInfo = await ctx.runQuery(internal.communications.getFirmProductInternal, {
          firmId: args.firmId,
        });
        firmProduct = firmInfo ?? null;
      } catch { /* best-effort theming */ }

      const deepPath = args.notificationType === "portal_payment_proof"
        ? "/billing?billingTab=inbox"
        : "/messaging";
      const ctaUrl = workspaceLoginUrl(firmProduct, deepPath);
      const ctaLabel = args.notificationType === "portal_payment_proof"
        ? "Log In — Review in Payment Proofs"
        : "Log In";
      const brandColor = firmProduct === "legal" ? "#1E3A8A" : "#059669";

      const htmlBody = `<!DOCTYPE html>
<html lang="en" style="margin:0;padding:0;">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#f8fafc;-webkit-text-size-adjust:100%;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;min-height:100vh;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px -2px rgba(0,0,0,0.08);">
          <!-- Header -->
          <tr>
            <td style="background:linear-gradient(135deg,${brandColor} 0%,#0F172A 100%);padding:24px 32px;text-align:center;">
              <span style="font-size:22px;font-weight:900;color:#ffffff;letter-spacing:-0.5px;">Practice<span style="color:#fef3c7;">Pro</span></span>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding:32px;">
              <p style="font-size:15px;font-weight:600;color:#0f172a;margin:0 0 8px;">Hello ${args.toName || 'there'},</p>
              <h1 style="font-size:18px;font-weight:700;color:#0f172a;margin:0 0 8px;">${args.title}</h1>
              <p style="font-size:14px;line-height:1.6;color:#475569;margin:0 0 16px;white-space:pre-line;">${args.body}</p>
              <div style="text-align:center;margin:24px 0 8px;">
                <a href="${ctaUrl}" style="display:inline-block;background-color:${brandColor};color:#ffffff;padding:14px 32px;font-size:15px;font-weight:700;text-decoration:none;border-radius:8px;">${ctaLabel}</a>
              </div>
              <div style="margin-top:24px;padding:16px;background:#f1f5f9;border-radius:10px;border-left:3px solid ${brandColor};">
                <p style="font-size:12px;color:#64748b;margin:0;">This notification was sent because a portal user took an action that requires your attention. You can manage which notifications you receive in Settings → Notifications.</p>
              </div>
            </td>
          </tr>
          <!-- Footer -->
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

      await ctx.runAction(internal.communications.sendEmailCore, {
        firmId: args.firmId,
        to: args.toEmail,
        toName: args.toName,
        subject: args.title,
        htmlContent: htmlBody,
      });
    } catch (err: any) {
      console.error(`[sendAdminNotificationEmail] Failed for ${args.toEmail}:`, err?.message);
    }
  },
});

// ─── FIRM TRANSFER DETAILS (resident portal bank-transfer checkout) ────────
// 2026-11-24 owner directive: "for the bank details, it should carry the
// firm's own default account from settings." The resident portal's
// Manual Bank Transfer option used to show the PLATFORM's corporate
// account (organization_payout_details — PracticePro Systems Limited),
// which is for subscription/add-on checkout, NOT for rent. Residents pay
// the FIRM (their property manager reviews the payment proof), so the
// transfer instructions must be the firm's own DEFAULT account from
// Settings → Financial Configuration (isDefault first, then the first
// listed). Returns null when the firm has not published any account —
// the portal then shows a clear "contact your property manager" notice
// instead of a fake [Bank Name] / 0000000000 placeholder.
export const getFirmTransferDetails = query({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ bankName: string; accountName: string; accountNumber: string } | null> => {
    const caller = await requirePortalCaller(ctx, {
      sessionToken: args.sessionToken,
      userEmail: args.userEmail,
    });
    assertSameFirm(caller, args.firmId);
    const firm: any = await ctx.db.get(args.firmId as any).catch(() => null);
    const accounts: any[] = Array.isArray(firm?.bankAccounts) ? firm.bankAccounts : [];
    const acct = accounts.find((a: any) => a && a.isDefault) || accounts[0] || null;
    if (!acct || !acct.accountNumber) return null;
    return {
      bankName: String(acct.bankName || ""),
      accountName: String(acct.accountName || firm?.name || ""),
      accountNumber: String(acct.accountNumber || ""),
    };
  },
});

export const getPortalBrandingContext = internalQuery({
  args: {
    firmId: v.string(),
    propertyId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const firm: any = await ctx.db.get(args.firmId as any).catch(() => null);
    let property: any = null;
    if (args.propertyId) {
      property = await ctx.db.get(args.propertyId as any).catch(() => null);
      if (!property) {
        property = await ctx.db
          .query("properties")
          .withIndex("by_custom_id", (q) => q.eq("id", args.propertyId!))
          .first()
          .catch(() => null);
      }
    }
    const estateName =
      String(firm?.settings?.estateName || firm?.settings?.portalName || "").trim() || undefined;
    const propertyName =
      String(property?.estateName || property?.name || property?.address || "").trim() || undefined;
    const firmName = String(firm?.name || "").trim() || undefined;
    return { estateName, propertyName, firmName };
  },
});

// ─── RESIDENTS' PORTAL ESTATE DIRECTORY (2026-12-16, owner brief §2) ─────
/**
 * The resident-facing "who to contact" list for the resident's OWN estate:
 * the contacts the firm tagged as its PM / FM / CSO / gatehouse /
 * maintenance role-holders AND flagged showInResidentDirectory.
 *
 * Guarded twice:
 *   1. requirePortalCaller + assertSameFirm — portal identity, right firm.
 *   2. RESIDENCY — the caller must actually live on the requested estate
 *      (the property's currentTenantId/tenantId or the tenancy email), so a
 *      resident of estate A can never enumerate estate B's staff contacts.
 *
 * PROJECTION: name, role, phone, WhatsApp, email, duty hours — nothing else.
 * Contact notes, matter links, portal/account fields and every other column
 * on the contact row NEVER cross this boundary (owner brief §2: "keeping
 * private internal-only notes/staff records strictly hidden").
 */
export const getResidentEstateDirectory = query({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);

    const property: any = await ctx.db.get(args.propertyId as any).catch(() => null);
    if (!property || String(property.firmId) !== String(args.firmId)) {
      throw new Error("Not authorized: estate not found in your workspace.");
    }

    // RESIDENCY CHECK — the caller is a legitimate resident of THIS estate
    // when ANY of the product's three residency representations matches:
    //   (a) the property-level tenant id / rentalDetails.tenantEmail (the
    //       legacy single-tenant model — the original check),
    //   (b) an embedded unit row of the property names them (units[]
    //       .currentTenantId / tenantEmail) — the multi-unit estate model,
    //   (c) an ACTIVE tenancy row exists for this caller on this property
    //       (tenancies.tenantUserId / tenantEmail, status === "active") —
    //       the unit-level tenancy model used by the resident lifecycle.
    // Defect F3 (2026-12-24): the check was (a)-only, so a resident of Unit 2
    // of the same estate was wrongly denied their own estate's directory.
    // Every match is scoped to args.propertyId: a resident of another estate
    // (or another firm's estate) matches nothing, and an ENDED tenancy does
    // not grant access (expired residency stays denied).
    const callerId = String(caller._id);
    const callerEmail = String((caller as any).email || "").toLowerCase().trim();
    const propTenantId = String(property.currentTenantId || property.tenantId || "");
    const propTenantEmail = String(
      property.rentalDetails?.tenantEmail || property.tenantEmail || "",
    ).toLowerCase().trim();
    let livesHere =
      (!!propTenantId && propTenantId === callerId) ||
      (!!callerEmail && !!propTenantEmail && propTenantEmail === callerEmail);
    if (!livesHere) {
      // (b) embedded unit rows on the property document.
      const units: any[] = Array.isArray(property.units) ? property.units : [];
      livesHere = units.some((u: any) =>
        (u?.currentTenantId && String(u.currentTenantId) === callerId) ||
        (!!callerEmail && !!u?.tenantEmail &&
          String(u.tenantEmail).toLowerCase().trim() === callerEmail),
      );
    }
    if (!livesHere) {
      // (c) unit-level tenancies. The by_tenant_user seek is naturally
      //     bounded (one caller's tenancy history); the email fallback reads
      //     the property's tenancy stream (bounded take per the module's
      //     bounding policy) and matches the caller's email.
      const mine: any[] = await ctx.db
        .query("tenancies")
        .withIndex("by_tenant_user", (q: any) => q.eq("tenantUserId", callerId))
        .collect();
      livesHere = mine.some(
        (t) => String(t.propertyId) === String(args.propertyId) && t.status === "active",
      );
      if (!livesHere && callerEmail) {
        const estateTenancies: any[] = await ctx.db
          .query("tenancies")
          .withIndex("by_property", (q: any) => q.eq("propertyId", args.propertyId))
          .take(500);
        livesHere = estateTenancies.some(
          (t) =>
            t.status === "active" &&
            !!t.tenantEmail &&
            String(t.tenantEmail).toLowerCase().trim() === callerEmail,
        );
      }
    }
    if (!livesHere) {
      throw new Error("Not authorized: you are not a resident of this estate.");
    }

    const rows: any[] = await ctx.db
      .query("contacts")
      .withIndex("by_operational_estate", (q: any) =>
        q.eq("firmId", String(args.firmId)).eq("operationalEstateId", args.propertyId))
      .collect();

    const ROLE_ORDER: Record<string, number> = { pm: 0, fm: 1, cso: 2, gatehouse: 3, maintenance: 4 };
    return rows
      .filter((c) =>
        !!c.operationalRole &&
        c.showInResidentDirectory === true &&
        !c.isArchived &&
        !c.mergedIntoId)
      .map((c) => ({
        id: String(c._id),
        name: String(c.name || ""),
        role: String(c.operationalRole),
        phone: c.phone ? String(c.phone) : null,
        whatsapp: c.whatsappNumber ? String(c.whatsappNumber) : null,
        email: c.email ? String(c.email) : null,
        dutyHours: c.dutyHours ? String(c.dutyHours) : null,
      }))
      .sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9));
  },
});

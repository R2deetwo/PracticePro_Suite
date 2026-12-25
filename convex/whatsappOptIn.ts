/**
 * ROUND 54 (owner spec 2026-12-07) — the WhatsApp (Chakra) opt-in / session
 * state machine: one home for the inbound webhook's writes, the one-click
 * opt-in actions on client/resident records, and the pure rules the send
 * path consults.
 *
 * THE MODEL (mirrors the schema comment):
 *   • whatsappOptIn absent  = legacy default-allowed (message_opt_outs and
 *     notificationPreferences keep governing) — never a silent regression
 *     for existing reminder flows;
 *   • whatsappOptIn true    = the explicit handshake ran (the one-click
 *     button on the client/resident record, or the inbound START keyword);
 *     whatsappOptInAt stamps the moment;
 *   • whatsappOptIn false   = opted out — written by the inbound
 *     STOP/UNSUBSCRIBE keyword (which also lands a message_opt_outs row so
 *     EVERY existing gate honours it immediately) or an explicit opt-out;
 *   • lastInboundWhatsAppAt = advances on EVERY inbound message — the clock
 *     of Meta's 24-hour free-form session window. sendWhatsAppCore consults
 *     it BEFORE the free-form attempt, so a doomed send is never made: the
 *     skip is recorded in Messages → Sent and the Brevo email fallback
 *     carries the message instead.
 *
 * Pure rules are exported for tests (tests/unit/whatsappOptIn.test.ts).
 */
import { internalMutation, internalQuery, query, mutation, action } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { requireFirmUser } from "./authHelpers";
import { normaliseNgPhone } from "./ngPhone";

// ─── PURE RULES (exported for tests) ───────────────────────────────────────

/** The inbound keywords that flip the opt-in state. Word-boundary anchored so
 *  "stop" never matches "stopped" — and a plain "STOP" is the whole signal. */
const STOP_RE = /^\s*(?:stop|unsubscribe|opt[-\s]?out|stop\s+messages)\s*[.!]?\s*$/i;
const START_RE = /^\s*(?:start|subscribe|resubscribe|opt[-\s]?in)\s*[.!]?\s*$/i;

/** Classify an inbound WhatsApp text: 'stop' | 'start' | null. Pure. */
export function parseWhatsAppOptKeyword(text: string): "stop" | "start" | null {
  const trimmed = String(text || "").trim();
  if (!trimmed) return null;
  if (STOP_RE.test(trimmed)) return "stop";
  if (START_RE.test(trimmed)) return "start";
  return null;
}

/** Meta's free-form session window, in ms. */
export const WHATSAPP_SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;

/** True when the last inbound message is still inside the 24h window.
 *  A missing/absent last-inbound means the window is CLOSED (a recipient
 *  who has never replied cannot be free-form messaged). Pure. */
export function isWithin24hWindow(lastInboundAtMs?: number | null, nowMs?: number): boolean {
  if (typeof lastInboundAtMs !== "number" || !Number.isFinite(lastInboundAtMs)) return false;
  const now = typeof nowMs === "number" ? nowMs : Date.now();
  return now - lastInboundAtMs <= WHATSAPP_SESSION_WINDOW_MS && lastInboundAtMs <= now + 5 * 60 * 1000;
}

// ─── SHARED PHONE RESOLUTION (the sentry.ts format-resilient seek) ─────────

/** The phone shapes a stored contact/user phone may take for one number. */
export function phoneShapesFor(raw: string): string[] {
  const digits = String(raw || "").replace(/\D/g, "");
  const rawTrim = String(raw || "").trim();
  return Array.from(
    new Set(
      [
        rawTrim,
        digits,
        digits ? `+${digits}` : "",
        digits.length >= 10 ? `0${digits.slice(-10)}` : "",
        digits.length >= 10 ? digits.slice(-10) : "",
      ].filter(Boolean),
    ),
  );
}

interface RecipientRows {
  contactIds: any[];
  contactFirmId?: string | null;
  contactEmail?: string;
  contactName?: string;
  contactWhatsAppOptIn?: boolean | undefined;
  contactLastInboundAt?: number | null;
  userIds: any[];
  userEmail?: string;
  userWhatsAppOptIn?: boolean | undefined;
  userLastInboundAt?: number | null;
}

/** Resolve every contact/user row a phone number maps to + their WhatsApp
 *  state (used by the webhook writes, the one-click opt-in and the send
 *  path's window check). Read-only. */
export async function resolveWhatsAppRecipientRows(ctx: any, raw: string): Promise<RecipientRows> {
  const shapes = phoneShapesFor(raw);
  let contacts: any[] = [];
  for (const shape of shapes) {
    const hits = await ctx.db
      .query("contacts")
      .withIndex("by_phone", (q: any) => q.eq("phone", shape))
      .take(20);
    if (hits.length > 0) {
      contacts = hits;
      break;
    }
  }
  // Users: whatsappNumber preferred (stored "+234…" display form), phone
  // fallback — both probed through the same shape set.
  let users: any[] = [];
  for (const shape of shapes) {
    const hits = await ctx.db
      .query("users")
      .filter((u: any) => u.whatsappNumber === shape || u.phone === shape)
      .take(20);
    if (hits.length > 0) {
      users = hits;
      break;
    }
  }
  const first = contacts[0] as any;
  const firstUser = users[0] as any;
  const toMs = (value: unknown): number | null => {
    if (typeof value !== "string" || !value) return null;
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  };
  return {
    contactIds: contacts.map((c: any) => c._id),
    contactFirmId: first?.firmId ?? null,
    contactEmail: first?.email ?? undefined,
    contactName: first?.name ?? undefined,
    contactWhatsAppOptIn: first?.whatsappOptIn,
    contactLastInboundAt: toMs(first?.lastInboundWhatsAppAt),
    userIds: users.map((u: any) => u._id),
    userEmail: firstUser?.email ?? undefined,
    userWhatsAppOptIn: firstUser?.whatsappOptIn,
    userLastInboundAt: toMs(firstUser?.lastInboundWhatsAppAt),
  };
}

/** The state the send path consults: window clock + explicit opt-outs.
 *  firmId (the SENDER's firm) enables the compound by_firm_contact seek;
 *  without it the ledger check falls back to a bounded scan. */
export const resolveWhatsAppWindowState = internalQuery({
  args: { phone: v.string(), firmId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const rows = await resolveWhatsAppRecipientRows(ctx, args.phone);
    const digits = String(args.phone || "").replace(/\D/g, "");
    let optOutRow = false;
    if (digits) {
      let outs: any[] = [];
      if (args.firmId) {
        // Compound index ["firmId", "contactKey"] — constrain the PREFIX
        // (a contactKey-only seek on this index is invalid and throws).
        try {
          outs = await ctx.db
            .query("message_opt_outs")
            .withIndex("by_firm_contact", (q: any) =>
              q.eq("firmId", args.firmId as string).eq("contactKey", digits),
            )
            .take(5);
        } catch {
          outs = [];
        }
      }
      if (outs.length === 0) {
        try {
          outs = await ctx.db
            .query("message_opt_outs")
            .filter((row: any) => row.contactKey === digits && (row.channel === "whatsapp" || row.channel === "all"))
            .take(5);
        } catch {
          outs = [];
        }
      }
      optOutRow = outs.some((row: any) => row.channel === "whatsapp" || row.channel === "all");
    }
    const lastInboundAtMs = Math.max(
      Number(rows.contactLastInboundAt ?? 0) || 0,
      Number(rows.userLastInboundAt ?? 0) || 0,
    ) || null;
    return {
      contactEmail: rows.contactEmail ?? null,
      contactName: rows.contactName ?? null,
      userEmail: rows.userEmail ?? null,
      lastInboundAtMs,
      optedOut:
        rows.contactWhatsAppOptIn === false ||
        rows.userWhatsAppOptIn === false ||
        optOutRow,
    };
  },
});

// ─── INBOUND (webhook writes) ───────────────────────────────────────────────

/** Advance the 24h session clock on every matching contact/user row. */
export const recordWhatsAppInbound = internalMutation({
  args: { phone: v.string(), receivedAtMs: v.number() },
  handler: async (ctx, args) => {
    const rows = await resolveWhatsAppRecipientRows(ctx, args.phone);
    const stamp = new Date(args.receivedAtMs).toISOString();
    for (const id of rows.contactIds) {
      await ctx.db.patch(id, { lastInboundWhatsAppAt: stamp });
    }
    for (const id of rows.userIds) {
      await ctx.db.patch(id, { lastInboundWhatsAppAt: stamp });
    }
    return { contacts: rows.contactIds.length, users: rows.userIds.length };
  },
});

/** STOP / START keyword handling: flip the opt-in state by phone.
 *  firmId (optional fallback) helps the opt-out-ledger seek when the
 *  resolved contact carries no firm of its own. */
export const setWhatsAppOptStatusByPhone = internalMutation({
  args: {
    phone: v.string(),
    optIn: v.boolean(),
    receivedAtMs: v.optional(v.number()),
    firmId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const rows = await resolveWhatsAppRecipientRows(ctx, args.phone);
    const digits = String(args.phone || "").replace(/\D/g, "");
    const nowMs = args.receivedAtMs ?? Date.now();
    if (args.optIn) {
      const stamp = new Date(nowMs).toISOString();
      for (const id of rows.contactIds) {
        await ctx.db.patch(id, {
          whatsappOptIn: true,
          whatsappOptInAt: stamp,
          lastInboundWhatsAppAt: stamp,
        });
      }
      for (const id of rows.userIds) {
        await ctx.db.patch(id, {
          whatsappOptIn: true,
          whatsappOptInAt: stamp,
          lastInboundWhatsAppAt: stamp,
        });
      }
      // Lift any whatsapp/all opt-out ledger rows for this number (the
      // rows carry the firm — seek via the resolved contact's firm, else a
      // bounded scan).
      if (digits) {
        const firmKey = rows.contactFirmId || args.firmId || "";
        let outs: any[] = [];
        if (firmKey) {
          try {
            outs = await ctx.db
              .query("message_opt_outs")
              .withIndex("by_firm_contact", (q: any) => q.eq("firmId", firmKey).eq("contactKey", digits))
              .take(20);
          } catch {
            outs = [];
          }
        }
        if (outs.length === 0) {
          try {
            outs = await ctx.db
              .query("message_opt_outs")
              .filter((row: any) => row.contactKey === digits && (row.channel === "whatsapp" || row.channel === "all"))
              .take(20);
          } catch {
            outs = [];
          }
        }
        for (const row of outs) await ctx.db.delete(row._id);
      }
    } else {
      const stamp = new Date(nowMs).toISOString();
      for (const id of rows.contactIds) {
        await ctx.db.patch(id, { whatsappOptIn: false, lastInboundWhatsAppAt: stamp });
      }
      for (const id of rows.userIds) {
        await ctx.db.patch(id, { whatsappOptIn: false, lastInboundWhatsAppAt: stamp });
      }
      // Land the ledger row so EVERY existing gate honours the STOP
      // immediately (contacts, scheduled messages, service charges).
      if (digits && rows.contactIds.length > 0) {
        const outs = await ctx.db
          .query("message_opt_outs")
          .withIndex("by_firm_contact", (q: any) => q.eq("contactKey", digits))
          .filter((row: any) => row.channel === "whatsapp")
          .take(1);
        if (outs.length === 0) {
          await ctx.db.insert("message_opt_outs", {
            firmId: rows.contactFirmId || "unknown",
            contactKey: digits,
            channel: "whatsapp",
            token: `stop_${digits}_${nowMs}`,
            source: "whatsapp_stop",
            createdAt: nowMs,
          });
        }
      }
    }
    return { contacts: rows.contactIds.length, users: rows.userIds.length };
  },
});

// ─── ONE-CLICK OPT-IN (client / resident records) ──────────────────────────

/** The contact's WhatsApp state for the UI card (read, authed). */
export const getContactWhatsAppOptState = query({
  args: { contactId: v.string(), userEmail: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const contact = (await ctx.db.get(args.contactId as any)) as any;
    if (!contact || contact.firmId !== auth.firmId) return null;
    return {
      whatsappNumber: contact.whatsappNumber ?? null,
      phone: contact.phone ?? null,
      email: contact.email ?? null,
      whatsappOptIn: contact.whatsappOptIn ?? null,
      whatsappOptInAt: contact.whatsappOptInAt ?? null,
      lastInboundWhatsAppAt: contact.lastInboundWhatsAppAt ?? null,
      name: contact.name ?? null,
    };
  },
});

/** Flip a contact's WhatsApp opt-in (the one-click button). Opting IN stamps
 *  the moment, lifts whatsapp opt-out ledger rows and normalises the
 *  dedicated WhatsApp number from the phone field when empty. Opting OUT
 *  lands the ledger row every gate honours. */
export const setContactWhatsAppOptIn = mutation({
  args: {
    contactId: v.string(),
    optIn: v.boolean(),
    userEmail: v.string(),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const contact = (await ctx.db.get(args.contactId as any)) as any;
    if (!contact || contact.firmId !== auth.firmId) {
      throw new Error("Contact not found in this firm.");
    }
    const now = new Date().toISOString();
    const patch: Record<string, unknown> = {};
    if (args.optIn) {
      patch.whatsappOptIn = true;
      patch.whatsappOptInAt = now;
      if (!(contact as any).whatsappNumber && contact.phone) {
        const normalised = normaliseNgPhone(contact.phone);
        if (normalised) patch.whatsappNumber = `+${normalised}`;
      }
    } else {
      patch.whatsappOptIn = false;
    }
    await ctx.db.patch(args.contactId as any, { ...patch, updatedAt: now } as any);

    // Ledger maintenance so every other gate agrees with the flip.
    const digits = normaliseNgPhone((contact as any).whatsappNumber || contact.phone || "");
    if (digits) {
      const outs = await ctx.db
        .query("message_opt_outs")
        .withIndex("by_firm_contact", (q: any) => q.eq("contactKey", digits))
        .filter((row: any) => row.channel === "whatsapp" || row.channel === "all")
        .take(20);
      if (args.optIn) {
        for (const row of outs) await ctx.db.delete(row._id);
      } else if (outs.length === 0) {
        await ctx.db.insert("message_opt_outs", {
          firmId: contact.firmId ?? auth.firmId,
          contactKey: digits,
          channel: "whatsapp",
          token: `manual_${digits}_${Date.now()}`,
          source: "manual",
          createdAt: Date.now(),
        });
      }
    }
    return { ok: true, whatsappNumber: (patch.whatsappNumber as string) ?? (contact as any).whatsappNumber ?? null };
  },
});

/** Everything the handshake action needs, resolved in ONE internal query
 *  (actions have no ctx.db). Contact fields + the firm's APPROVED welcome
 *  template + the firm's display name. */
export const handshakeContextInternal = internalQuery({
  args: { contactId: v.string(), firmId: v.string() },
  handler: async (ctx, args) => {
    const contact = (await ctx.db.get(args.contactId as any)) as any;
    if (!contact || contact.firmId !== args.firmId) return null;
    let approved = false;
    try {
      const rows = await ctx.db
        .query("whatsapp_templates")
        .withIndex("by_firm_name", (q: any) =>
          q.eq("firmId", args.firmId).eq("name", "welcome_optin_handshake"),
        )
        .take(5);
      approved = rows.some((row: any) => String(row.status).toUpperCase() === "APPROVED");
    } catch {
      approved = false;
    }
    let firmName = "";
    try {
      const firm = (await ctx.db.get(args.firmId as any)) as any;
      firmName = firm?.name || "";
    } catch { /* best-effort */ }
    return {
      name: contact.name || "",
      number: normaliseNgPhone(contact.whatsappNumber || contact.phone || ""),
      approved,
      firmName,
    };
  },
});

/** Send the registry's WELCOME OPT-IN HANDSHAKE template (only when the
 *  firm's copy is APPROVED on Meta — unapproved templates never send). */
export const sendWhatsAppOptInHandshake = action({
  args: { contactId: v.string(), userEmail: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ sent: boolean; reason?: string }> => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const info = await ctx.runQuery(internal.whatsappOptIn.handshakeContextInternal, {
      contactId: args.contactId,
      firmId: auth.firmId,
    });
    if (!info) {
      return { sent: false, reason: "Contact not found in this firm." };
    }
    if (!info.number) return { sent: false, reason: "No valid WhatsApp number on the record." };
    if (!info.approved) {
      return { sent: false, reason: "The welcome template is not approved yet — approve it in WhatsApp Manager." };
    }
    const result = await ctx.runAction(internal.communications.sendWhatsAppInternal, {
      to: `+${info.number}`,
      messageText: "",
      firmId: auth.firmId,
      templateName: "welcome_optin_handshake",
      templateVars: [info.name || "there", info.firmName || "our firm"],
      automated: false,
    });
    return { sent: Boolean((result as any)?.success), reason: (result as any)?.error };
  },
});

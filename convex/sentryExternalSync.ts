/**
 * sentryExternalSync.ts — external PMS/FM integration hooks (standalone plan
 * Phase 1, 2026-12-15) — backend only, NO UI yet.
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The Gemini spec the plan carries: an external property-management system
 * stays the system of record for unit/resident ACCESS; Sentry mirrors it.
 *
 *   INBOUND  syncExternalUnitStatus — the external PMS pushes
 *   { estateId, externalUnitId | unitId, externalResidentId?, accessStatus }.
 *   Two entry doors:
 *     • POST /sentry/sync (http.ts) — HMAC-SHA256 signed with
 *       SENTRY_SYNC_WEBHOOK_SECRET (X-Sentry-Sync-Signature-256; fail-closed
 *       exactly like the Chakra webhook), OR
 *     • the admin mutation (firm session) — for CSV import / manual sync.
 *   Patches the matching tenancies (+ contact) with accessStatus.
 *
 *   OUTBOUND dispatchGateEventWebhook — on every check-in/check-out, when
 *   the estate has settings.outboundWebhookUrl set, POST the event payload
 *   extended with externalUnitId / externalResidentId when the tenancy
 *   carries them, so external systems can match events to their records.
 *   Signed the same way. Best-effort: never blocks the gate transaction.
 *
 *   ENFORCEMENT (in visitorManagement.generateVisitorToken): when the
 *   estate sets properties.enforceActiveUnitStatus and the resident's
 *   active tenancy is synced 'suspended', NEW pass creation is blocked —
 *   verification of EXISTING passes stays fast (the spec's split).
 *
 * MODULE BOUNDARY (plan Phase 1 rule 1): this module imports ONLY shared
 * auth/crypto/slug helpers + sentryPortalCore — never Atrium financial or
 * legal modules. Pinned by tests/unit/sentryPortal.test.ts.
 */
import { internalAction, internalMutation, mutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { requireFirmUser } from "./authHelpers";
import { checkRateLimit } from "./securityHelpers";
import { getSentryEstateSettingsRow } from "./sentryPortalCore";

// ─── Pure: the outbound gate-event payload builder (unit-tested) ───────────

export interface GateEventInput {
  event: "check_in" | "check_out";
  estateId: string;
  estateName?: string | null;
  unitId?: string | null;
  unitName?: string | null;
  externalUnitId?: string | null;
  externalResidentId?: string | null;
  residentId?: string | null;
  residentName?: string | null;
  visitorName: string;
  visitType?: string | null;
  timestamp: number;
  shiftLabel?: string | null;
}

export interface GateEventPayload {
  event: "check_in" | "check_out";
  estateId: string;
  estateName: string | null;
  unitId: string | null;
  unitName: string | null;
  /** Present only when the tenancy carries a PMS unit id (the plan's
   *  requirement: external systems match events to their own records). */
  externalUnitId?: string;
  externalResidentId?: string;
  residentId: string | null;
  residentName: string | null;
  visitorName: string;
  visitType: "personal" | "business";
  timestamp: number;
  admittedByShiftLabel: string | null;
}

/** Build the outbound payload (pure — pinned by tests). */
export function buildGateEventPayload(input: GateEventInput): GateEventPayload {
  const payload: GateEventPayload = {
    event: input.event,
    estateId: String(input.estateId),
    estateName: input.estateName ?? null,
    unitId: input.unitId ? String(input.unitId) : null,
    unitName: input.unitName ?? null,
    residentId: input.residentId ? String(input.residentId) : null,
    residentName: input.residentName ?? null,
    visitorName: input.visitorName,
    visitType: (input.visitType === "business" ? "business" : "personal"),
    timestamp: input.timestamp,
    admittedByShiftLabel: input.shiftLabel ?? null,
  };
  if (input.externalUnitId) payload.externalUnitId = String(input.externalUnitId);
  if (input.externalResidentId) payload.externalResidentId = String(input.externalResidentId);
  return payload;
}

// ─── Inbound: sync accessStatus from the external PMS ──────────────────────

/**
 * The shared core (admin mutation + HMAC webhook both land here).
 * Matches:
 *   • tenancies by (propertyId, externalUnitId) — the PMS's unit id, OR
 *   • tenancies by (propertyId, unitId) — the internal Convex id / unitKey
 *     the PMS was configured with, and
 *   • contacts by (firmId, externalResidentId) — resident-level suspensions.
 * Never creates rows; it only flips accessStatus on what exists.
 */
export const syncExternalUnitStatusInternal = internalMutation({
  args: {
    firmId: v.optional(v.string()),
    propertyId: v.string(),
    externalUnitId: v.optional(v.string()),
    unitId: v.optional(v.string()),
    externalResidentId: v.optional(v.string()),
    accessStatus: v.union(v.literal("active"), v.literal("suspended")),
    source: v.optional(v.string()), // 'webhook' | 'admin' | 'csv'
    actorName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const status = args.accessStatus;
    const touchedTenancies: any[] = [];

    // 1. Tenancies by the PMS's unit id.
    if (args.externalUnitId) {
      const rows: any[] = await ctx.db
        .query("tenancies")
        .withIndex("by_property_external_unit", (q: any) =>
          q.eq("propertyId", args.propertyId).eq("externalUnitId", args.externalUnitId))
        .collect();
      touchedTenancies.push(...rows);
    }
    // 2. Tenancies by the internal unit id / unitKey (any of the 4 shapes —
    //    fall back to a by_property scan + exact compare).
    if (args.unitId) {
      const all: any[] = await ctx.db
        .query("tenancies")
        .withIndex("by_property", (q: any) => q.eq("propertyId", args.propertyId))
        .collect();
      for (const t of all) {
        if (touchedTenancies.some((x) => String(x._id) === String(t._id))) continue;
        const ids = [t.unitId, t.unitKey, t.unitName];
        if (ids.some((id) => id != null && String(id) === String(args.unitId))) {
          touchedTenancies.push(t);
        }
      }
    }

    let patchedTenancies = 0;
    for (const t of touchedTenancies) {
      await ctx.db.patch(t._id, {
        accessStatus: status,
        updatedAt: new Date(now).toISOString(),
      });
      patchedTenancies++;
      // Keep the tenancy's contact in step when it is resolvable.
      if (t.tenantContactId) {
        const contact: any = await ctx.db.get(t.tenantContactId).catch(() => null);
        if (contact) {
          await ctx.db.patch(contact._id, { accessStatus: status });
        }
      }
    }

    // 3. Resident-level: contacts by externalResidentId.
    let patchedContacts = 0;
    if (args.externalResidentId && args.firmId) {
      const rows: any[] = await ctx.db
        .query("contacts")
        .withIndex("by_firm_external_resident", (q: any) =>
          q.eq("firmId", args.firmId).eq("externalResidentId", args.externalResidentId))
        .collect();
      for (const c of rows) {
        await ctx.db.patch(c._id, { accessStatus: status });
        patchedContacts++;
      }
    }

    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId ?? "",
        actorName: args.actorName || `External sync (${args.source ?? "webhook"})`,
        actorRole: "system",
        action: "update",
        resource: "sentry_external_sync",
        resourceId: args.propertyId,
        metadata: {
          propertyId: args.propertyId,
          externalUnitId: args.externalUnitId ?? null,
          unitId: args.unitId ?? null,
          externalResidentId: args.externalResidentId ?? null,
          accessStatus: status,
          tenancies: patchedTenancies,
          contacts: patchedContacts,
        },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    return { tenancies: patchedTenancies, contacts: patchedContacts, accessStatus: status };
  },
});

/** Admin door (firm session) — CSV import / manual sync. */
export const syncExternalUnitStatus = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    externalUnitId: v.optional(v.string()),
    unitId: v.optional(v.string()),
    externalResidentId: v.optional(v.string()),
    accessStatus: v.union(v.literal("active"), v.literal("suspended")),
    source: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  // Annotation breaks the TS7022 self-reference cycle (internal.sentry-
  // ExternalSync's generated type includes this module — same cure as
  // sentryPortal.ts).
  handler: async (ctx, args): Promise<{ tenancies: number; contacts: number; accessStatus: "active" | "suspended" }> => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    const allowed = await checkRateLimit(ctx, `sentry-sync:${args.firmId}`, 120, 60_000);
    if (!allowed) throw new Error("Too many sync calls — wait a moment.");

    return await ctx.runMutation(internal.sentryExternalSync.syncExternalUnitStatusInternal, {
      firmId: args.firmId,
      propertyId: args.propertyId,
      externalUnitId: args.externalUnitId,
      unitId: args.unitId,
      externalResidentId: args.externalResidentId,
      accessStatus: args.accessStatus,
      source: args.source ?? "admin",
      actorName: user.name || user.email || "Admin",
    });
  },
});

// ─── Outbound: gate-event webhook (check-in / check-out) ───────────────────

/**
 * Scheduled by visitorManagement on every check-in/check-out. Delivery is
 * best-effort: a failure logs to the audit trail and never surfaces at the
 * gate. The payload is signed X-Sentry-Sync-Signature-256 (HMAC-SHA256 of
 * the RAW body with SENTRY_SYNC_WEBHOOK_SECRET) when that secret is set —
 * unsigned-but-delivered when not (the estate opted into a plain webhook).
 */
export const dispatchGateEventWebhook = internalAction({
  args: {
    propertyId: v.string(),
    payload: v.any(), // GateEventPayload (validated by the builder)
  },
  handler: async (ctx, args) => {
    let url: string | null = null;
    try {
      const settings: any = await getSentryEstateSettingsRow(ctx, args.propertyId);
      url = settings?.outboundWebhookUrl || null;
    } catch {
      return; // settings unreadable — nothing to send
    }
    if (!url || !/^https?:\/\//i.test(url)) return;

    const body = JSON.stringify(args.payload);
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-sentry-event": String((args.payload as any)?.event ?? ""),
    };
    const secret = process.env.SENTRY_SYNC_WEBHOOK_SECRET;
    if (secret) {
      // Same Web Crypto HMAC the Chakra inbound webhook uses (proven in
      // production) — inline here so this action has no import cycle.
      const encoder = new TextEncoder();
      const key = await crypto.subtle.importKey(
        "raw",
        encoder.encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
      headers["x-sentry-sync-signature-256"] = Array.from(new Uint8Array(sig))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }

    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(10_000),
      });
      await ctx.runMutation(internal.sentryExternalSync.noteWebhookDelivery, {
        propertyId: args.propertyId,
        url,
        status: `delivered (${res.status})`,
        event: String((args.payload as any)?.event ?? ""),
      });
    } catch (err: any) {
      await ctx.runMutation(internal.sentryExternalSync.noteWebhookDelivery, {
        propertyId: args.propertyId,
        url,
        status: `failed: ${String(err?.message || err).slice(0, 120)}`,
        event: String((args.payload as any)?.event ?? ""),
      });
    }
  },
});

/** Delivery diagnostics (audit trail only — never a new readable surface). */
export const noteWebhookDelivery = internalMutation({
  args: { propertyId: v.string(), url: v.string(), status: v.string(), event: v.string() },
  handler: async (ctx, args) => {
    try {
      await ctx.db.insert("audit_logs", {
        firmId: "",
        actorName: "Sentry external sync (system)",
        actorRole: "system",
        action: "update",
        resource: "sentry_gate_event_webhook",
        resourceId: args.propertyId,
        metadata: { url: args.url, status: args.status, event: args.event },
        timestamp: Date.now(),
      });
    } catch { /* best-effort */ }
  },
});

// ─── Inbound door 2: the HMAC-signed HTTP webhook (http.ts registers it) ───

import { httpAction } from "./_generated/server";
// The generic HMAC-SHA256 helper the Chakra inbound webhook uses (proven in
// production) — same primitive, different secret (SENTRY_SYNC_WEBHOOK_SECRET).
import { computeChakraSignature, stripSignaturePrefix, timingSafeEqualStr } from "./sentryWebhook";

/**
 * POST /sentry/sync — the external PMS's push door. Fail-closed exactly like
 * the Chakra webhook: secret unset → 503, header missing → 400, bad HMAC →
 * 401. The HMAC IS the auth (no admin session on this path).
 *
 * Body: { estateId, externalUnitId?, unitId?, externalResidentId?,
 *         accessStatus: 'active' | 'suspended' }
 */
export const handleSentrySyncWebhook = httpAction(async (ctx, request) => {
  const secret = process.env.SENTRY_SYNC_WEBHOOK_SECRET;
  if (!secret) {
    return new Response(
      "SENTRY_SYNC_WEBHOOK_SECRET not configured — sync webhook rejected. Set it in the Convex dashboard.",
      { status: 503 }
    );
  }
  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return new Response("Unreadable body", { status: 400 });
  }
  const provided = request.headers.get("X-Sentry-Sync-Signature-256");
  if (!provided) {
    return new Response("Missing X-Sentry-Sync-Signature-256 header", { status: 400 });
  }
  const expected = await computeChakraSignature(secret, rawBody);
  if (!timingSafeEqualStr(stripSignaturePrefix(provided).toLowerCase(), expected)) {
    return new Response("Invalid signature", { status: 401 });
  }

  let body: any;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  const estateId = String(body?.estateId || body?.propertyId || "");
  const accessStatus = body?.accessStatus;
  if (!estateId || (accessStatus !== "active" && accessStatus !== "suspended")) {
    return new Response("Body must carry estateId and accessStatus ('active'|'suspended')", { status: 400 });
  }

  // Resolve the estate's firm for the contact-level lookup (best-effort —
  // the property row is the source of truth, never caller-supplied).
  let firmId: string | undefined;
  try {
    const property: any = await ctx.runQuery(internal.sentryPortal.lookupPropertyQuery, { propertyId: estateId });
    firmId = property?.firmId ?? undefined;
  } catch { /* property may be an unknown estate — the sync simply matches nothing */ }

  const out = await ctx.runMutation(internal.sentryExternalSync.syncExternalUnitStatusInternal, {
    firmId,
    propertyId: estateId,
    externalUnitId: body?.externalUnitId ? String(body.externalUnitId) : undefined,
    unitId: body?.unitId ? String(body.unitId) : undefined,
    externalResidentId: body?.externalResidentId ? String(body.externalResidentId) : undefined,
    accessStatus,
    source: "webhook",
    actorName: "External PMS (webhook)",
  });
  return new Response(JSON.stringify(out), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
});

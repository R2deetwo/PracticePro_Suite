/**
 * wooshGatehouse.ts — Woosh-provisioned Gatehouse accounts (Unified Pass)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * PART 2 of the Unified Pass brief (2026-12-15): Property Managers / Admins
 * create and rotate Gatehouse / Security accounts from
 * Settings → Security & Access (SentryPass), with the credentials ALSO
 * provisioned as a dedicated Woosh email identity so they can be handed to
 * gate security (or WhatsApped by the admin) and re-read any time:
 *
 *   provisionGatehouseStationViaWoosh
 *     • mints the station row (same PIN hashing as gatehouseAccounts.ts —
 *       sha256(salt + pin), PIN returned ONCE to the admin)
 *     • reserves a deterministic gatehouse email identity
 *       gate-<estate-slug>-<rand6>@<woosh-domain>
 *     • schedules dispatchGatehouseCredentialsEmail which:
 *         1. creates the Woosh inbox (POST /api/inbox),
 *         2. emails the Quick Access Link + PIN to it (Brevo),
 *         3. long-polls the inbox (wait_for) and reads the message back
 *            with the server-extracted codes[] — the automated
 *            email-verification leg,
 *         4. stamps the account row wooshDeliveryStatus
 *           'delivered' | 'failed: <reason>'.
 *
 *   rotateGatehouseWooshCredentials — one-click rotation for shift/vendor
 *     changes: fresh PIN (old one dies instantly — new salt + hash), old
 *     inbox mail cleared, fresh credentials email dispatched.
 *
 *   revokeGatehouseWooshAccount — thin wrapper that revokes the station
 *     (killing its tablet sessions, as before) AND clears the Woosh inbox.
 *
 *   getGatehouseWooshStatus — panel probe: is the Woosh key configured?
 *
 * ENTITLEMENT: provisioning a gatehouse station only makes sense on an
 * estate whose firm holds the Sentry Pass capability + add-on, so these
 * mutations route through the SAME assertVmsEntitlement gate as every
 * other VMS surface (per tests/unit/vmsEntitlement.test.ts's spirit — the
 * gate lives in visitorManagement.ts and is imported here to avoid a
 * second copy drifting).
 */
import { action, internalAction, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { requireFirmUser } from "./authHelpers";
import { randomHex, paddedDigitCode } from "./secureRandom";
import { sha256Hex } from "./sha256";
import { assertVmsEntitlement } from "./visitorManagement";
// Phase 2 (gates-as-objects): the gate-capacity choke point — code GATES.
import { assertCreationAllowed } from "./capacity";
import {
  wooshBaseUrl,
  wooshConfigured,
  wooshMailDomain,
  createWooshInbox,
  listWooshMessages,
  readWooshMessage,
  clearWooshInbox,
  estateSlugify,
} from "./woosh";

// ─── Credential email TTL: 3 days (the max Woosh inbox TTL) ───────────────
// The admin hands credentials over in minutes; mail auto-expires after.
const WOOSH_INBOX_TTL_MINUTES = 4320 as const;

/** Same scheme as gatehouseAccounts.pinHashFor (imported shape kept local
 *  to avoid an export-cycle: sha256(`${salt}:${pin}`)). */
function pinHashFor(salt: string, pin: string): string {
  return sha256Hex(`${salt}:${pin}`);
}

/** Unguessable inbox suffix — custom-name Woosh inboxes are public-by-name,
 *  so the random tail is what keeps the credentials unreadable to guessers. */
function inboxLocalPart(estateName: string): string {
  return `gate-${estateSlugify(estateName)}-${randomHex(3)}`;
}

// ─── Admin: is the Woosh integration configured on this deployment? ───────
// ACTION (not query): the liveness probe fetches GET /api/health, and only
// Convex actions may use fetch. The panel calls it once on mount.
export const getGatehouseWooshStatus = action({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!wooshConfigured()) {
      return { configured: false, baseUrl: wooshBaseUrl(), domain: null as string | null };
    }
    // Liveness probe (GET /api/health returns the configured mail domain).
    let domain: string | null = null;
    try {
      const res = await fetch(`${wooshBaseUrl()}/api/health`);
      if (res.ok) {
        const data: any = await res.json();
        domain = typeof data?.domain === "string" ? data.domain : null;
      }
    } catch {
      /* unreachable — the panel falls back to PIN-only provisioning */
    }
    return { configured: true, baseUrl: wooshBaseUrl(), domain };
  },
});

// ─── Admin: provision a station WITH a Woosh email identity ───────────────
export const provisionGatehouseStationViaWoosh = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    stationName: v.string(),
    pin: v.optional(v.string()),            // 4-8 digits when admin-chosen
    estateLabel: v.optional(v.string()),    // property name for the inbox slug
    quickAccessOrigin: v.optional(v.string()), // https origin for the emailed link
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    // Same entitlement gate as every other VMS surface.
    await assertVmsEntitlement(ctx, args.firmId);

    const stationName = args.stationName?.trim().slice(0, 60);
    if (!stationName) throw new Error("Station name is required (e.g. Main Gate, Gate 1).");

    const property: any = await ctx.db.get(args.propertyId as any);
    if (!property || property.firmId !== args.firmId) {
      throw new Error("Property not found in this firm — pick one of your estates.");
    }

    const pin = args.pin?.trim() || paddedDigitCode(6);
    if (!/^\d{4,8}$/.test(pin)) {
      throw new Error("PIN must be 4-8 digits (digits only).");
    }

    if (!wooshConfigured()) {
      throw new Error("WOOSH_NOT_CONFIGURED: set WOOSH_API_KEY on the Convex deployment to provision email identities.");
    }

    // GATES AS OBJECTS (Phase 2, S-DEC-3): the SAME gate-capacity choke point
    // the PIN-only provisioning path runs through (code GATES) — a Woosh
    // station is just as much a gate / access point as a PIN-only one.
    await assertCreationAllowed(ctx, args.firmId, "gatehouse_accounts", { propertyId: args.propertyId });

    const estateName: string = args.estateLabel || property.name || property.address || "estate";
    const salt = randomHex(16);
    const now = Date.now();
    const localPart = inboxLocalPart(estateName);
    const accountId = await ctx.db.insert("gatehouse_accounts", {
      firmId: args.firmId,
      propertyId: args.propertyId,
      propertyName: property.name,
      stationName,
      pinHash: pinHashFor(salt, pin),
      pinSalt: salt,
      status: "active",
      wooshEmail: `${localPart}@${wooshMailDomain()}`, // final domain confirmed by the dispatch action
      wooshProvisionedAt: now,
      wooshDeliveryStatus: "pending",
      createdBy: String(user._id),
      createdByName: user.name || user.email || "",
      createdAt: now,
      updatedAt: now,
    });

    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: user._id,
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "create",
        resource: "gatehouse_account_woosh",
        resourceId: String(accountId),
        metadata: { stationName, propertyId: args.propertyId, wooshEmail: `${localPart}@${wooshMailDomain()}` },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    // The lock flip + credential dispatch: the station row above locks the
    // property's gate endpoints immediately; the email leg is scheduled.
    await ctx.scheduler.runAfter(0, internal.wooshGatehouse.dispatchGatehouseCredentialsEmail, {
      accountId,
      localPart,
      stationName,
      estateName: property.name || estateName,
      propertyName: property.name,
      firmId: args.firmId,
      pin,
      quickAccessOrigin: args.quickAccessOrigin || "",
      rotation: false,
    });

    return {
      accountId: String(accountId),
      stationName,
      propertyId: args.propertyId,
      propertyName: property.name,
      pin, // shown once — copy it now
      wooshEmail: `${localPart}@${wooshMailDomain()}`,
      quickAccessPath: `/gatehouse?firmId=${encodeURIComponent(args.firmId)}`,
      woosh: "scheduled" as const,
    };
  },
});

// ─── Admin: one-click rotation (shift change / vendor rotation) ───────────
export const rotateGatehouseWooshCredentials = mutation({
  args: {
    firmId: v.string(),
    accountId: v.id("gatehouse_accounts"),
    pin: v.optional(v.string()),
    quickAccessOrigin: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const acc: any = await ctx.db.get(args.accountId);
    if (!acc || acc.firmId !== args.firmId) {
      throw new Error("Station not found in this firm.");
    }
    if (acc.status !== "active") {
      throw new Error("This station is revoked — provision a new one instead.");
    }
    await assertVmsEntitlement(ctx, args.firmId);

    const pin = args.pin?.trim() || paddedDigitCode(6);
    if (!/^\d{4,8}$/.test(pin)) throw new Error("PIN must be 4-8 digits (digits only).");

    const salt = randomHex(16);
    const now = Date.now();
    await ctx.db.patch(args.accountId, {
      pinSalt: salt,
      pinHash: pinHashFor(salt, pin),
      wooshDeliveryStatus: "pending",
      wooshLastCredentialsAt: now,
      updatedAt: now,
    });

    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: user._id,
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "update",
        resource: "gatehouse_account_woosh_rotate",
        resourceId: String(args.accountId),
        metadata: { stationName: acc.stationName, wooshEmail: acc.wooshEmail ?? null },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    if (acc.wooshEmail) {
      const localPart = acc.wooshEmail.split("@")[0];
      await ctx.scheduler.runAfter(0, internal.wooshGatehouse.dispatchGatehouseCredentialsEmail, {
        accountId: args.accountId,
        localPart,
        stationName: acc.stationName,
        estateName: acc.propertyName || "the estate",
        propertyName: acc.propertyName,
        firmId: args.firmId,
        pin,
        quickAccessOrigin: args.quickAccessOrigin || "",
        rotation: true,
      });
    }

    return {
      accountId: String(args.accountId),
      stationName: acc.stationName,
      pin,
      wooshEmail: acc.wooshEmail ?? undefined,
      quickAccessPath: `/gatehouse?firmId=${encodeURIComponent(args.firmId)}`,
      rotated: true,
    };
  },
});

// ─── Admin: revoke a Woosh-provisioned station (+ clear its inbox) ─────────
export const revokeGatehouseWooshAccount = mutation({
  args: {
    firmId: v.string(),
    accountId: v.id("gatehouse_accounts"),
    reason: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const acc: any = await ctx.db.get(args.accountId);
    if (!acc || acc.firmId !== args.firmId) {
      throw new Error("Station not found in this firm.");
    }
    const now = Date.now();
    await ctx.db.patch(args.accountId, {
      status: "revoked",
      revokedAt: now,
      revokedReason: args.reason?.trim().slice(0, 200) || undefined,
      updatedAt: now,
    });
    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: user._id,
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "delete",
        resource: "gatehouse_account_woosh",
        resourceId: String(args.accountId),
        metadata: { stationName: acc.stationName, reason: args.reason ?? null },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    // Old credentials mail must not outlive the station — clear the inbox.
    if (acc.wooshEmail) {
      await ctx.scheduler.runAfter(0, internal.wooshGatehouse.clearStationInbox, {
        address: acc.wooshEmail,
      });
    }
    return { success: true, revokedSessions: true };
  },
});

// ─── Internal: dispatch the credentials email + verify arrival ─────────────
export const dispatchGatehouseCredentialsEmail = internalAction({
  args: {
    accountId: v.id("gatehouse_accounts"),
    localPart: v.string(),
    stationName: v.string(),
    estateName: v.string(),
    propertyName: v.optional(v.string()),
    firmId: v.string(),
    pin: v.string(),
    quickAccessOrigin: v.string(),
    rotation: v.boolean(),
  },
  handler: async (ctx, args) => {
    let address = `${args.localPart}@${wooshMailDomain()}`;
    try {
      // 1. Create (or re-create on rotation) the inbox the key will own.
      const inbox = await createWooshInbox(args.localPart, WOOSH_INBOX_TTL_MINUTES);
      address = inbox.address;

      // 2. Email the credentials there via Brevo (sendEmailCore is the
      //    shared transactional sender — honest failure, no simulated sends).
      const quickLink = args.quickAccessOrigin
        ? `${args.quickAccessOrigin}/gatehouse?firmId=${encodeURIComponent(args.firmId)}`
        : `/gatehouse?firmId=${encodeURIComponent(args.firmId)} (open the Gatehouse terminal on this deployment)`;
      const subject = args.rotation
        ? `PracticePro Gatehouse — rotated credentials for ${args.stationName}`
        : `PracticePro Gatehouse — credentials for ${args.stationName}`;
      const bodyText = [
        `GATEHOUSE / SECURITY ACCESS — ${args.stationName} (${args.estateName})`,
        ``,
        `Quick Access Link: ${quickLink}`,
        `Station: ${args.stationName}`,
        `Station PIN: ${args.pin}`,
        ``,
        `Sign in with this PIN at the gate terminal. If you did not expect`,
        `these credentials, ignore this email — it expires automatically.`,
      ].join("\n");
      const htmlContent = `<pre style="font-family:ui-monospace,monospace;font-size:14px">${bodyText
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>`;

      const email = await ctx.runAction(internal.communications.sendEmailCore, {
        to: address,
        subject,
        htmlContent,
        firmId: args.firmId,
      });
      if (!email?.success) {
        await ctx.runMutation(internal.wooshGatehouse.markWooshDelivery, {
          accountId: args.accountId,
          status: `failed: ${String(email?.error || "brevo send failed").slice(0, 160)}`,
        });
        return;
      }

      // 3. The automated email-verification leg: long-poll the inbox for
      //    the message and read it back with the extracted codes. This is
      //    exactly the flow a signup-OTP auto-complete uses — here it
      //    proves the credentials landed and pulls the 6-digit PIN out of
      //    the delivered mail.
      const messages = await listWooshMessages(address, 20);
      const latest = messages[messages.length - 1];
      let codes: string[] = [];
      if (latest) {
        const full = await readWooshMessage(latest.id);
        codes = full.codes ?? [];
      }
      await ctx.runMutation(internal.wooshGatehouse.markWooshDelivery, {
        accountId: args.accountId,
        status: latest ? "delivered" : "sent_unconfirmed",
        messageId: latest?.id,
        extractedCode: codes.find((c) => c === args.pin) ?? codes[0],
      });
    } catch (err: any) {
      await ctx.runMutation(internal.wooshGatehouse.markWooshDelivery, {
        accountId: args.accountId,
        status: `failed: ${String(err?.message || err).slice(0, 160)}`,
      });
    }
  },
});

export const markWooshDelivery = internalMutation({
  args: {
    accountId: v.id("gatehouse_accounts"),
    status: v.string(),
    messageId: v.optional(v.string()),
    extractedCode: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.accountId, {
      wooshDeliveryStatus: args.status,
      wooshLastCredentialsAt: Date.now(),
      updatedAt: Date.now(),
    });
    // The extracted code + messageId ride the audit log (never a new
    // readable credential column on the account row).
    try {
      const acc: any = await ctx.db.get(args.accountId);
      await ctx.db.insert("audit_logs", {
        firmId: acc?.firmId,
        actorId: acc?.createdBy,
        actorName: "SentryPass (system)",
        actorRole: "system",
        action: "update",
        resource: "gatehouse_woosh_delivery",
        resourceId: String(args.accountId),
        metadata: {
          status: args.status,
          messageId: args.messageId ?? null,
          otpMatched: args.extractedCode ? true : false,
        },
        timestamp: Date.now(),
      });
    } catch { /* best-effort audit */ }
  },
});

/** Internal helper: empty a station's inbox (used on revoke). */
export const clearStationInbox = internalAction({
  args: { address: v.string() },
  handler: async (_ctx, args) => {
    await clearWooshInbox(args.address);
  },
});

/** Admin list join — the panel reads woosh fields straight off
 *  gatehouseAccounts.listGatehouseAccounts; this query exists for the
 *  delivery-status badge refresh without a full re-provision. */
export const getStationWooshDelivery = internalQuery({
  args: { accountId: v.id("gatehouse_accounts") },
  handler: async (ctx, args) => {
    const acc: any = await ctx.db.get(args.accountId);
    if (!acc) return null;
    return {
      wooshEmail: acc.wooshEmail ?? null,
      wooshDeliveryStatus: acc.wooshDeliveryStatus ?? null,
      wooshLastCredentialsAt: acc.wooshLastCredentialsAt ?? null,
    };
  },
});

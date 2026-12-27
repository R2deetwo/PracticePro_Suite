/**
 * ROUND 2 — Workstream D3: kobo fee templates + fee entries — the firm's
 * own schedule and the per-matter fee record.
 * ─────────────────────────────────────────────────────────────────────────
 * Before this module a matter's fees existed only as two billing-model
 * numbers (hourlyRate / fixedFeeAmount — the D0 audit's F1) with zero
 * per-item structure: "what will this matter cost in filing fees?" had no
 * record, no schedule, no rollup.
 *
 * MONEY DISCIPLINE (the house rule, made enforceable):
 *   - every amount is an INTEGER KOBO — the client converts naira with
 *     toKobo (src/utils/money.ts) before submit; the server REJECTS
 *     non-integers and negatives, so a float can never land (the C11
 *     audit's "full migration to integer kobo for NEW tables", executed);
 *   - the schedules are FIRM-AUTHORED and seeded EMPTY: Nigeria's court
 *     filing fees are NOT hardcoded here — an invented fee is worse than
 *     no fee (the anti-fabrication rule);
 *   - the invoice fence (convex/invoiceFence.ts) and the estate charge-
 *     types module are untouched: a fee entry is a RECORD, never a ledger
 *     write;
 *   - templates are soft-disabled, never hard-deleted (entries reference
 *     them; the ledger-only-grows spirit).
 *
 * SECURITY (server-enforced — the B1 guard family): requireFirmUser bearer
 * session, firm ownership (templates AND entries are firm-scoped), and
 * private-matter visibility on every entry write/read (a caller who cannot
 * SEE the matter cannot record or read its fees). Idempotency-key
 * double-submit protection on recording.
 *
 * No money moves here: nothing in this module creates an invoice, touches
 * trust/wallet balances, or writes any FINANCIAL_TABLES row.
 */

import { v } from "convex/values";
import { query, mutation, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireFirmUser } from "./authHelpers";
import { requirePortalCaller, assertSameFirm } from "./callerAuth";
import { resolveMatterAnyId, insertFirmActivity } from "./matterLifecycle";
import { loadVisibility, filterByMatter } from "./matterVisibility";
import { lagosTodayDayKey, isRealDayKey } from "./proceedings";
import {
  getOrCreateConversation,
  portalCallerExtendedAliases,
  buildLightModeNotificationEmail,
} from "./portals";

// ─── The kobo discipline ────────────────────────────────────────────────────

/** The hard ceiling on any single fee: ₦1,000,000,000.00 in kobo — a
 * bounded guardrail, not a legal opinion. */
export const MAX_FEE_KOBO = 100_000_000_000;

/** Integer kobo or refused — the money boundary this module enforces. */
export function assertKoboAmount(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${what} must be a number of kobo — convert naira with toKobo before submit.`);
  }
  if (!Number.isInteger(value)) {
    throw new Error(`${what} must be an integer number of kobo (no fractional kobo exists) — convert naira with toKobo before submit.`);
  }
  if (value < 0) {
    throw new Error(`${what} cannot be negative — a fee is not a credit note.`);
  }
  if (value > MAX_FEE_KOBO) {
    throw new Error(`${what} exceeds the ₦1bn ceiling — check the amount.`);
  }
  return value;
}

const TEMPLATE_NAME_LIMIT = 200;
const CATEGORY_LIMIT = 100;
const DESCRIPTION_LIMIT = 2000;
const NOTES_LIMIT = 2000;
const FEE_KINDS = new Set(["professional_fee", "disbursement"]);
const BILLING_TIMINGS = new Set(["standard", "pre_appearance", "post_appearance"]);

function validateFeeClassification(feeKind?: string, billingTiming?: string) {
  if (feeKind && !FEE_KINDS.has(feeKind)) {
    throw new Error("Choose Professional fee or Reimbursable disbursement.");
  }
  if (billingTiming && !BILLING_TIMINGS.has(billingTiming)) {
    throw new Error("Choose a valid billing timing.");
  }
}

// ─── saveFeeTemplate — the firm authors its own schedule ────────────────────

export const saveFeeTemplate = mutation({
  args: {
    /** Bearer session token (R16 identity rule — the only accepted proof). */
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    /** When given, the EXISTING template is updated (firm-owned only). */
    templateId: v.optional(v.string()),
    name: v.string(),
    category: v.optional(v.string()),
    feeKind: v.optional(v.string()),
    billingTiming: v.optional(v.string()),
    /** INTEGER KOBO — the client converts with toKobo before submit. */
    amountKobo: v.number(),
    description: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only manage fee templates for your own firm.");
    }

    const now = new Date().toISOString();

    const name = String(args.name || "").trim();
    if (!name) {
      throw new Error("The fee template needs a name — what the fee is for.");
    }
    if (name.length > TEMPLATE_NAME_LIMIT) {
      throw new Error(`The fee template name exceeds the ${TEMPLATE_NAME_LIMIT}-character limit.`);
    }
    const category = String(args.category || "").trim();
    if (category.length > CATEGORY_LIMIT) {
      throw new Error(`The category exceeds the ${CATEGORY_LIMIT}-character limit.`);
    }
    const description = String(args.description || "").trim();
    if (description.length > DESCRIPTION_LIMIT) {
      throw new Error(`The description exceeds the ${DESCRIPTION_LIMIT}-character limit.`);
    }
    const amountKobo = assertKoboAmount(args.amountKobo, "The fee amount");
    validateFeeClassification(args.feeKind, args.billingTiming);

    const viewerId = String(auth.userId || "");
    const viewerName = String((auth.user as any).name || "");

    // Update path: the EXISTING template, in this firm, only.
    if (args.templateId) {
      const existing = await ctx.db.get(args.templateId as any);
      if (!existing || String((existing as any).firmId || "") !== String(args.firmId)) {
        throw new Error(`Fee template ${args.templateId} not found in this firm.`);
      }
      await ctx.db.patch(args.templateId as any, {
        name,
        category: category || null,
        feeKind: args.feeKind || null,
        billingTiming: args.billingTiming || null,
        amountKobo,
        description: description || null,
        updatedAt: now,
      });
      return { success: true, templateId: args.templateId, updated: true };
    }

    const templateId = await ctx.db.insert("fee_templates", {
      firmId: String(args.firmId),
      name,
      category: category || null,
      feeKind: args.feeKind || null,
      billingTiming: args.billingTiming || null,
      amountKobo,
      description: description || null,
      isActive: true,
      createdById: viewerId,
      createdByName: viewerName,
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    });

    try {
      await insertFirmActivity(ctx, {
        firmId: String(args.firmId),
        userId: viewerId,
        userName: viewerName,
        action: "Added a fee template",
        targetType: "Firm",
        targetId: String(args.firmId),
        targetName: name,
        metadata: { name, category: category || null, amountKobo },
      });
    } catch {
      // The audit insert is the one non-blocking write.
    }

    return { success: true, templateId, updated: false };
  },
});

// ─── setFeeTemplateActive — soft-disable only, never a hard delete ──────────

export const setFeeTemplateActive = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    templateId: v.string(),
    isActive: v.boolean(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only manage fee templates for your own firm.");
    }
    const existing = await ctx.db.get(args.templateId as any);
    if (!existing || String((existing as any).firmId || "") !== String(args.firmId)) {
      throw new Error(`Fee template ${args.templateId} not found in this firm.`);
    }
    await ctx.db.patch(args.templateId as any, {
      isActive: Boolean(args.isActive),
      updatedAt: new Date().toISOString(),
    });
    return { success: true, templateId: args.templateId, isActive: Boolean(args.isActive) };
  },
});

// ─── listFeeTemplates — the firm's schedule (active first, name order) ──────

export const listFeeTemplates = query({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only read fee templates for your own firm.");
    }
    const rows = (await ctx.db
      .query("fee_templates")
      .withIndex("by_firm", (q: any) => q.eq("firmId", String(args.firmId)))
      .take(1001)) as any[];
    const overflow = rows.length > 1000;
    const capped = overflow ? rows.slice(0, 1000) : rows;
    // Deterministic: active first, then name ascending (stable across re-reads).
    capped.sort((a: any, b: any) => {
      const aa = a.isActive ? 0 : 1;
      const bb = b.isActive ? 0 : 1;
      if (aa !== bb) return aa - bb;
      const na = String(a.name || "").toLowerCase();
      const nb = String(b.name || "").toLowerCase();
      if (na !== nb) return na < nb ? -1 : 1;
      return String(a._id).localeCompare(String(b._id));
    });
    return { templates: capped, overflow };
  },
});

// ─── recordFeeEntry — the per-matter record ─────────────────────────────────

/**
 * THE fee_entries insert core (D3 sole-writer guarantee). Both the
 * authenticated mutation (recordFeeEntry) and the demo litigation seeder
 * route through this one function, so convex/fees.ts remains the ONLY
 * file that ever inserts into the money tables — a new writer must route
 * through here or the static guard (checkFeeWriters.mjs) fails CI.
 */
export async function insertFeeEntryCore(
    ctx: any,
    row: {
        firmId: string;
        matterId: string;
        templateId?: string | null;
        label: string;
        amountKobo: number;
        incurredOn: string;
        paidOn?: string | null;
        notes?: string | null;
        feeKind?: string | null;
        billingTiming?: string | null;
        /** Derived from billingTiming === "pre_appearance" (recordFeeEntry). */
        requiresPreAppearance?: boolean | null;
        recordedById?: string | null;
        recordedByName?: string | null;
        idempotencyKey?: string | null;
        id: string;
        createdAt: string;
        updatedAt: string;
    },
): Promise<string> {
    return await ctx.db.insert("fee_entries", row);
}

export const recordFeeEntry = mutation({
  args: {
    /** Bearer session token (R16 identity rule — the only accepted proof). */
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    matterId: v.string(),
    /** The template this entry came from — must exist in the same firm. */
    templateId: v.optional(v.string()),
    /** What the fee was — required (the template's name may prefill it). */
    label: v.string(),
    /** INTEGER KOBO — the client converts with toKobo before submit. */
    amountKobo: v.number(),
    /** The day the fee was incurred (YYYY-MM-DD, today-or-past). */
    incurredOn: v.string(),
    /** The day it was paid (YYYY-MM-DD, today-or-past, ≥ incurredOn). */
    paidOn: v.optional(v.string()),
    notes: v.optional(v.string()),
    feeKind: v.optional(v.string()),
    billingTiming: v.optional(v.string()),
    /** Double-submit guard — client UUID; one row per firm+key. */
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only record fees on matters in your own firm.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), args.matterId);
    if (!matter) {
      throw new Error(`Matter ${args.matterId} not found in this firm.`);
    }
    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      throw new Error(
        "This matter is restricted. Only the lawyers assigned to it can record its fees."
      );
    }

    const now = new Date().toISOString();
    const today = lagosTodayDayKey();

    // Idempotency — a retried double-submit writes nothing.
    if (args.idempotencyKey) {
      const existing = (await ctx.db
        .query("fee_entries")
        .withIndex("by_firm_idempotency", (q: any) =>
          q.eq("firmId", String(args.firmId)).eq("idempotencyKey", String(args.idempotencyKey))
        )
        .first()) as any;
      if (existing) {
        return {
          success: true,
          duplicate: true,
          entryId: existing._id,
          amountKobo: existing.amountKobo ?? 0,
          paidOn: existing.paidOn ?? null,
        };
      }
    }

    // Deterministic shape validation (BEFORE any write).
    const label = String(args.label || "").trim();
    if (!label) {
      throw new Error("The fee needs a label — what it was for.");
    }
    if (label.length > TEMPLATE_NAME_LIMIT) {
      throw new Error(`The fee label exceeds the ${TEMPLATE_NAME_LIMIT}-character limit.`);
    }
    const amountKobo = assertKoboAmount(args.amountKobo, "The fee amount");
    validateFeeClassification(args.feeKind, args.billingTiming);
    const notes = String(args.notes || "").trim();
    if (notes.length > NOTES_LIMIT) {
      throw new Error(`The notes exceed the 2,000-character limit.`);
    }

    const incurredOn = String(args.incurredOn || "").slice(0, 10);
    if (!isRealDayKey(incurredOn)) {
      throw new Error("The incurred date must be a real calendar date (YYYY-MM-DD).");
    }
    if (incurredOn > today) {
      throw new Error(
        `The incurred date (${incurredOn}) is in the future — a fee that has not been incurred cannot be recorded. ` +
        `Today in Lagos is ${today}.`
      );
    }

    let paidOn: string | null = null;
    const paidRaw = String(args.paidOn || "").slice(0, 10);
    if (paidRaw) {
      if (!isRealDayKey(paidRaw)) {
        throw new Error(`The paid date (${paidRaw}) is not a real calendar date.`);
      }
      if (paidRaw > today) {
        throw new Error(
          `The paid date (${paidRaw}) is in the future — a payment that has not happened cannot be recorded. ` +
          `Today in Lagos is ${today}.`
        );
      }
      if (paidRaw < incurredOn) {
        throw new Error(`The paid date (${paidRaw}) cannot precede the day the fee was incurred (${incurredOn}).`);
      }
      paidOn = paidRaw;
    }

    // The template linkage is REAL or refused (same firm).
    if (args.templateId) {
      const template = await ctx.db.get(args.templateId as any);
      if (!template || String((template as any).firmId || "") !== String(args.firmId)) {
        throw new Error(
          "The linked fee template does not exist in this firm — an entry cannot cite a template the firm never authored."
        );
      }
    }

    const viewerId = String(auth.userId || "");
    const viewerName = String((auth.user as any).name || "");

    const entryId = await insertFeeEntryCore(ctx, {
      firmId: String(args.firmId),
      matterId: String(args.matterId),
      templateId: args.templateId || null,
      label,
      amountKobo,
      incurredOn,
      paidOn,
      notes: notes || null,
      feeKind: args.feeKind || null,
      billingTiming: args.billingTiming || null,
      requiresPreAppearance: args.billingTiming === "pre_appearance",
      recordedById: viewerId,
      recordedByName: viewerName,
      idempotencyKey: args.idempotencyKey || null,
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    });

    try {
      await insertFirmActivity(ctx, {
        firmId: String(args.firmId),
        userId: viewerId,
        userName: viewerName,
        action: "Recorded a fee",
        targetType: "Matter",
        targetId: String((matter as any).id || matter._id),
        targetName: (matter as any).title || "",
        matterId: String(args.matterId),
        metadata: { label, amountKobo, incurredOn, paidOn, templateId: args.templateId || null, feeKind: args.feeKind || null, billingTiming: args.billingTiming || null },
      });
    } catch {
      // Non-blocking: the entry landed.
    }

    return { success: true, duplicate: false, entryId, amountKobo, paidOn };
  },
});

// ─── getFeeEntriesForMatter — the visibility-filtered read ──────────────────

export const getFeeEntriesForMatter = query({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    matterId: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only read fees for matters in your own firm.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), args.matterId);
    if (!matter) return { entries: [], overflow: false };

    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      // Never confirm the matter exists to a caller who cannot see it.
      return { entries: [], overflow: false };
    }

    const seek = async (convention: string) =>
      (await ctx.db
        .query("fee_entries")
        .withIndex("by_matter", (q: any) => q.eq("matterId", convention))
        .take(501)) as any[];

    const rows = await seek(String(args.matterId));
    const canonical = String(matter._id);
    if (canonical && canonical !== String(args.matterId)) {
      const also = await seek(canonical);
      const seen = new Set(rows.map((r: any) => String(r._id)));
      for (const r of also) if (!seen.has(String(r._id))) rows.push(r);
    }

    const overflow = rows.length > 500;
    const capped = overflow ? rows.slice(0, 500) : rows;

    // Deterministic order: newest incurred first (ties by created, then id).
    capped.sort((a: any, b: any) => {
      const da = String(a.incurredOn || "");
      const db = String(b.incurredOn || "");
      if (da !== db) return da < db ? 1 : -1;
      const ra = String(a.createdAt || "");
      const rb = String(b.createdAt || "");
      if (ra !== rb) return ra < rb ? 1 : -1;
      return String(b.id || b._id).localeCompare(String(a.id || a._id));
    });

    const visible = filterByMatter(capped, scope, (r: any) => r.matterId);
    return { entries: visible, overflow };
  },
});

// ════════════════════════════════════════════════════════════════════════════
// FEE SETTLEMENT, PORTAL REMINDERS & PAYMENT PROOFS (2026-12-16, owner brief
// §4.2–4.5). Everything in this section stays inside the module's own rules:
// convex/fees.ts remains the SOLE writer of fee_entries; paidOn remains the
// single settlement authority; every amount is read/displayed as integer
// kobo; no invoice, ledger or wallet row is ever touched.
//
// The delivery surfaces:
//   • sendFeePaymentReminder — active-portal clients get the reminder as an
//     in-app PORTAL message (zero messaging cost) + a light email ALERT
//     pointing them at the portal; not-yet-activated clients get the full
//     courteous reminder email directly (the email fallback).
//   • submitFeePaymentProof — the CLIENT uploads a receipt/teller/transfer
//     confirmation against a due fee; the firm is notified in-app + by push.
//   • validateFeePaymentProof — the lawyer/admin approves (fee settles into
//     Paid via paidOn, client notified in the thread + by push + email) or
//     declines it (fee stays unpaid, client notified with the reason).
//   • getClientFeesForPortal — the client-safe portal read (Due fees + Paid
//     records) with the matter/hearing context.
// ════════════════════════════════════════════════════════════════════════════

/** "2027-01-04" → "04/01/2027" — the Nigerian DD/MM/YYYY the portal and
 * reminder copy speak. Non-matching keys pass through untouched. */
function dayKeyToDmy(dayKey: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(dayKey || "");
}

/** Format integer kobo as "₦2,000.00" — the reminder/proof copy currency. */
function koboToNairaLabel(amountKobo: number | null | undefined): string {
  const k = typeof amountKobo === "number" && Number.isFinite(amountKobo) ? amountKobo : 0;
  return `₦${(k / 100).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The firm's display name for reminder/proof copy (best-effort: "our firm"
 * when the record is missing a name — a send must never fail on branding). */
async function resolveFirmName(ctx: any, firmId: string): Promise<string> {
  try {
    const firm: any = await ctx.db.get(firmId as any);
    return String(firm?.name || "") || "our firm";
  } catch {
    return "our firm";
  }
}

/** The courteous reminder body (owner-specified wording, §4.3). */
function buildReminderBody(opts: {
  clientName: string;
  feeLabel: string;
  amountLabel: string;
  hearingDayKey?: string | null;
  hearingStage?: string | null;
  firmName: string;
}): string {
  const hearingPart = opts.hearingDayKey
    ? `due ahead of the upcoming ${opts.hearingStage ? opts.hearingStage.toLowerCase() : "hearing"} on ${dayKeyToDmy(String(opts.hearingDayKey))}`
    : "due";
  return (
    `Dear ${opts.clientName}, this is a friendly reminder that your ${opts.feeLabel} (${opts.amountLabel}) is ${hearingPart}. ` +
    `We encourage you to make payment before the hearing date. ` +
    `Please contact our office to arrange payment or let us know if you have already done so.\n\n` +
    `Kind regards,\n${opts.firmName}`
  );
}

/** The reminder subject — full matter parties + the hearing/mention stage. */
function buildReminderSubject(matterTitle: string, stage?: string | null): string {
  const s = String(stage || "").trim();
  return s ? `Payment Reminder: ${matterTitle} — ${s}` : `Payment Reminder: ${matterTitle}`;
}

/** The client portal login route — the email CTA for portal alerts. */
const CLIENT_PORTAL_LOGIN_URL =
  ((typeof process !== "undefined" && process.env.SITE_URL?.replace(/\/$/, "")) ||
    "https://practice-pro-suite.vercel.app") + "/portal/client/login";

/**
 * resolveMatterClientContact — the matter's client contact, across BOTH id
 * conventions (app forms store the contact's custom id in clientId; portal-era
 * flows stored the Convex _id — the same split-brain rule getClientInvoices
 * applies). Returns null when the matter has no resolvable client contact.
 */
async function resolveMatterClientContact(ctx: any, firmId: string, clientId: string | null | undefined) {
  if (!clientId) return null;
  const contacts = (await ctx.db
    .query("contacts")
    .withIndex("by_firm", (q: any) => q.eq("firmId", String(firmId)))
    .take(2000)) as any[];
  return (
    contacts.find((c: any) => String(c._id) === String(clientId)) ||
    contacts.find((c: any) => String(c.id || "") === String(clientId)) ||
    null
  );
}

/**
 * resolveActivePortalUser — the contact's ACTIVE portal account. contact.userId
 * is stamped by the invite-acceptance flow (linkPortalUserToContact); an
 * account counts as active only when the user row still exists, belongs to the
 * firm, is a portal role, and was not suspended by a portal-access revoke
 * (isVerified: false). Returns the portal user row or null.
 */
async function resolveActivePortalUser(ctx: any, contact: any) {
  const uid = String((contact as any).userId || "");
  if (!uid) return null;
  let user: any = null;
  try {
    user = await ctx.db.get(uid as any);
  } catch {
    return null;
  }
  if (!user) return null;
  const role = String((user as any).role || "");
  const isPortalRole = role === "Client" || role === "Tenant" || role === "Portal User";
  if (!isPortalRole) return null;
  if ((user as any).isVerified === false) return null;
  return user;
}

/**
 * notifyFeeAdmins — in-app notification + FCM push to the firm's fee handlers
 * (Admin/Lawyer/Paralegal/ExternalCounsel) when a client submits payment
 * proof. Fire-and-forget by contract: a notification failure never fails the
 * submission itself.
 */
async function notifyFeeAdmins(
  ctx: any,
  args: {
    firmId: string;
    title: string;
    message: string;
    matterId?: string | null;
  }
) {
  const now = Date.now();
  const allUsers = (await ctx.db
    .query("users")
    .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
    .take(200)) as any[];
  const adminRoles = new Set(["Admin", "Lawyer", "Paralegal", "ExternalCounsel"]);
  const admins = allUsers.filter((u: any) => adminRoles.has(u.role));
  for (const admin of admins) {
    try {
      await ctx.db.insert("notifications", {
        firmId: args.firmId,
        userId: String(admin._id),
        title: args.title,
        message: args.message,
        type: "portal_new_message",
        link: {
          view: "matterDetail",
          id: args.matterId || undefined,
        },
        timestamp: now,
        isRead: false,
        createdAt: now,
        updatedAt: now,
      });
    } catch (e: any) {
      console.warn("[notifyFeeAdmins] notification insert failed:", e?.message);
    }
  }
  try {
    await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
      userIds: admins.map((a: any) => String(a._id)),
      title: args.title,
      body: args.message,
      data: {
        type: "portal_new_message",
        view: "matterDetail",
        matterId: args.matterId || undefined,
      },
    });
  } catch (e: any) {
    console.warn("[notifyFeeAdmins] push dispatch failed:", e?.message);
  }
}

/**
 * deliverFeeReminderEmail — the scheduled email leg (internal action). Two
 * modes:
 *   • "portal_notice" — the client HAS an active portal account: a light
 *     branded ALERT ("you have a new portal message" + summary + Open Your
 *     Portal CTA). The full reminder lives in the portal thread.
 *   • "direct" — no portal account: the full courteous reminder email
 *     itself (the direct email fallback).
 *   • "proof_validated" — the firm validated the client's payment proof: a
 *     clean confirmation pointing back at the portal's paid records.
 * replyTo (when a staff sender is known) is validated by sendEmailCore and
 * arrives at Brevo in the object shape it requires.
 */
export const deliverFeeReminderEmail = internalAction({
  args: {
    firmId: v.string(),
    mode: v.union(v.literal("portal_notice"), v.literal("direct"), v.literal("proof_validated")),
    to: v.string(),
    toName: v.string(),
    // The staff member who triggered the action — becomes the reply-to.
    senderStaffEmail: v.optional(v.string()),
    firmName: v.string(),
    clientName: v.string(),
    // The composed reminder text (shared by portal thread + direct email).
    reminderBody: v.optional(v.string()),
    reminderSubject: v.optional(v.string()),
    feeLabel: v.optional(v.string()),
    amountLabel: v.optional(v.string()),
    hearingDayKey: v.optional(v.string()),
    hearingStage: v.optional(v.string()),
  },
  handler: async (_ctx, args) => {
    const to = String(args.to || "").trim();
    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      // No deliverable address — nothing to send; the portal thread (mode
      // portal_notice) or the activity log still carries the content.
      return { success: false, error: "No deliverable client email address." };
    }

    let subject = "";
    let html = "";
    if (args.mode === "portal_notice") {
      subject = `New portal message from ${args.firmName}${args.reminderSubject ? ` — ${args.reminderSubject}` : ""}`;
      const summary =
        `You have a new message from ${args.firmName} in your Client Portal.` +
        (args.feeLabel
          ? ` It is a friendly reminder that your ${args.feeLabel} (${args.amountLabel})` +
            (args.hearingDayKey ? ` is due ahead of the upcoming ${args.hearingStage ? args.hearingStage.toLowerCase() : "hearing"} on ${dayKeyToDmy(String(args.hearingDayKey))}.` : " is due.")
          : "") +
        ` Open your portal to read the full message and reply.`;
      html = buildLightModeNotificationEmail({
        recipientName: args.clientName || "Client",
        subject,
        bodyContent: summary,
        productName: "VEGA",
        brandColor: "#16A34A",
        gradientEnd: "#0F172A",
        portalLabel: "Client Portal",
        ctaLabel: "Open Your Portal",
        ctaUrl: CLIENT_PORTAL_LOGIN_URL,
      });
    } else if (args.mode === "proof_validated") {
      subject = `Payment confirmed — ${args.feeLabel ? `${args.feeLabel}` : "your payment"} has been recorded`;
      const body =
        `Dear ${args.clientName}, thank you — the payment proof you submitted${args.feeLabel ? ` for your ${args.feeLabel} (${args.amountLabel})` : ""} has been confirmed by ${args.firmName}. ` +
        `The payment is now reflected in your Paid records in the Client Portal, and your outstanding balance has been updated.`;
      html = buildLightModeNotificationEmail({
        recipientName: args.clientName || "Client",
        subject,
        bodyContent: body,
        productName: "VEGA",
        brandColor: "#16A34A",
        gradientEnd: "#0F172A",
        portalLabel: "Client Portal",
        ctaLabel: "View Your Paid Records",
        ctaUrl: CLIENT_PORTAL_LOGIN_URL,
      });
    } else {
      // Direct fallback — the full courteous reminder email.
      subject = args.reminderSubject || `Payment Reminder from ${args.firmName}`;
      html = buildLightModeNotificationEmail({
        recipientName: args.clientName || "Client",
        subject,
        bodyContent: args.reminderBody || "",
        productName: "VEGA",
        brandColor: "#16A34A",
        gradientEnd: "#0F172A",
        portalLabel: "Client Portal",
        ctaLabel: "Open Your Portal",
        ctaUrl: CLIENT_PORTAL_LOGIN_URL,
      });
    }

    // Annotated: the awaited runAction result is typed explicitly so the
    // handler's return type cannot cycle through the internal reference.
    const result = (await (_ctx as any).runAction(internal.communications.sendEmailCore, {
      to,
      toName: args.toName || args.clientName,
      subject,
      htmlContent: html,
      firmId: args.firmId,
      senderName: args.firmName,
      ...(args.senderStaffEmail ? { replyTo: args.senderStaffEmail } : {}),
    })) as { success: boolean; simulated?: boolean; error?: string; messageId?: string };
    return result;
  },
});

// ─── markFeeEntryPaid — the firm settles a fee NOW (owner brief §4.4) ───────

/**
 * markFeeEntryPaid — the "Mark as paid" action beside "Send payment reminder"
 * on an unpaid fee. Stamps paidOn (the single settlement authority), records
 * HOW it was settled (paidVia: 'manual'), and leaves the reactive rollups
 * (Incurred / Paid / Outstanding) and the portal's Paid records to update
 * themselves from the row. Backdating is allowed within the module's existing
 * discipline: a real calendar day, today-or-past, never before incurredOn.
 */
export const markFeeEntryPaid = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    entryId: v.string(),
    /** YYYY-MM-DD — defaults to today in Lagos. */
    paidOn: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only mark fees paid in your own firm.");
    }
    const entry = await ctx.db.get(args.entryId as any);
    if (!entry || String((entry as any).firmId || "") !== String(args.firmId)) {
      throw new Error(`Fee entry ${args.entryId} not found in this firm.`);
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), String((entry as any).matterId || ""));
    if (!matter) {
      throw new Error("The matter for this fee could not be found in this firm.");
    }
    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      throw new Error("This matter is restricted. Only the lawyers assigned to it can mark its fees paid.");
    }
    if ((entry as any).paidOn) {
      throw new Error("This fee is already marked as paid.");
    }

    const today = lagosTodayDayKey();
    const incurredOn = String((entry as any).incurredOn || "").slice(0, 10);
    let paidOn = String(args.paidOn || "").slice(0, 10) || today;
    if (!isRealDayKey(paidOn)) {
      throw new Error(`The paid date (${paidOn}) is not a real calendar date.`);
    }
    if (paidOn > today) {
      throw new Error(
        `The paid date (${paidOn}) is in the future — a payment that has not happened cannot be recorded. Today in Lagos is ${today}.`
      );
    }
    if (incurredOn && paidOn < incurredOn) {
      throw new Error(`The paid date (${paidOn}) cannot precede the day the fee was incurred (${incurredOn}).`);
    }

    const now = new Date().toISOString();
    const viewerId = String(auth.userId || "");
    const viewerName = String((auth.user as any).name || "");

    await ctx.db.patch(entry._id, {
      paidOn,
      paidVia: "manual",
      updatedAt: now,
    } as any);

    const note = String(args.note || "").trim();
    if (note) {
      await ctx.db.patch(entry._id, { notes: note } as any);
    }

    try {
      await insertFirmActivity(ctx, {
        firmId: String(args.firmId),
        userId: viewerId,
        userName: viewerName,
        action: "Marked a fee as paid",
        targetType: "Matter",
        targetId: String((matter as any).id || matter._id),
        targetName: (matter as any).title || "",
        matterId: String((entry as any).matterId || ""),
        metadata: {
          entryId: String(entry._id),
          label: (entry as any).label,
          amountKobo: (entry as any).amountKobo,
          paidOn,
          paidVia: "manual",
        },
      });
    } catch {
      // Non-blocking: the settlement landed.
    }

    return { success: true, entryId: String(entry._id), paidOn };
  },
});

// ─── sendFeePaymentReminder — portal-first delivery with email alert ────────

/**
 * sendFeePaymentReminder — the server-composed "Send payment reminder" for an
 * unpaid fee (owner brief §4.2/§4.3).
 *
 * Delivery, in order of preference:
 *   1. ACTIVE PORTAL CLIENT → the courteous reminder lands as an in-app
 *      PORTAL message on the client's conversation (zero messaging cost),
 *      an FCM push fires, and a light branded email ALERT goes out
 *      ("new portal message" + summary + Open Your Portal CTA).
 *   2. NO PORTAL ACCOUNT → the same courteous reminder goes out as the
 *      direct email fallback (the full text, not the alert).
 *
 * The subject carries the full matter parties + the hearing/mention stage
 * (e.g. "Payment Reminder: Nigerian Sinotruk Ltd v. Chinedu & Sons Nigeria
 * Limited — For Hearing"); the body uses the owner-specified courteous
 * wording with the hearing date in Nigerian DD/MM/YYYY. Every send stamps
 * lastReminderAt/reminderCount on the fee row so repeat nudges are visible.
 */
export const sendFeePaymentReminder = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    entryId: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only send reminders for your own firm's fees.");
    }
    const entry = await ctx.db.get(args.entryId as any);
    if (!entry || String((entry as any).firmId || "") !== String(args.firmId)) {
      throw new Error(`Fee entry ${args.entryId} not found in this firm.`);
    }
    if ((entry as any).paidOn) {
      throw new Error("This fee is already paid — no reminder needed.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), String((entry as any).matterId || ""));
    if (!matter) {
      throw new Error("The matter for this fee could not be found in this firm.");
    }
    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      throw new Error("This matter is restricted. Only the lawyers assigned to it can send its fee reminders.");
    }

    const contact = await resolveMatterClientContact(ctx, String(args.firmId), (matter as any).clientId);
    if (!contact) {
      throw new Error("This matter has no client contact to remind. Add a client to the matter first.");
    }

    const firmName = await resolveFirmName(ctx, String(args.firmId));
    const clientName = String(contact.name || "Client");
    const feeLabel = String((entry as any).label || "fee");
    const amountLabel = koboToNairaLabel((entry as any).amountKobo);
    const hearingDayKey = String((matter as any).nextAdjournedDate || "").slice(0, 10) || null;
    const hearingStage = String((matter as any).stage || "").trim() || null;
    const reminderSubject = buildReminderSubject(String((matter as any).title || "your matter"), hearingStage);
    const reminderBody = buildReminderBody({
      clientName,
      feeLabel,
      amountLabel,
      hearingDayKey,
      hearingStage,
      firmName,
    });

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const viewerId = String(auth.userId || "");
    const viewerName = String((auth.user as any).name || "");
    const senderStaffEmail = String(auth.user?.email || "") || undefined;

    // Resolve the client's ACTIVE portal account (revoked/suspended ⇒ null).
    const portalUser = await resolveActivePortalUser(ctx, contact);

    let deliveredVia: "portal+email" | "email" = "email";
    let portalMessageSent = false;
    let portalConversationId: string | null = null;

    if (portalUser) {
      // ── 1. Portal-first: in-app message on the client's conversation ──
      const conversation = await getOrCreateConversation(ctx, {
        firmId: String(args.firmId),
        participantId: String(portalUser._id),
        participantName: clientName,
        participantEmail: String(contact.email || (portalUser as any).email || ""),
        participantRole: String((portalUser as any).role || "Client"),
        matterId: String((matter as any)._id || (matter as any).id || ""),
      });
      const conversationId = String(conversation._id);
      await ctx.db.insert("portal_messages", {
        firmId: String(args.firmId),
        conversationId,
        senderId: viewerId,
        senderName: viewerName,
        senderEmail: senderStaffEmail,
        senderRole: "Admin",
        subject: reminderSubject,
        content: reminderBody,
        attachments: [],
        attachmentNames: [],
        matterId: String((matter as any)._id || (matter as any).id || ""),
        status: "unread",
        isRead: false,
        createdAt: now,
        updatedAt: now,
      });
      const nextUnread = ((conversation as any).unreadByParticipant || 0) + 1;
      await ctx.db.patch(conversation._id, {
        lastMessageAt: now,
        lastMessagePreview: reminderBody.substring(0, 80),
        lastMessageBy: "admin",
        lastMessageIsAutomation: false,
        unreadByParticipant: nextUnread,
        updatedAt: now,
      } as any);

      // FCM push — the client's device, same treatment as a staff reply.
      try {
        const shortPreview = reminderBody.replace(/\s+/g, " ").trim();
        await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
          userIds: [String(portalUser._id)],
          title: reminderSubject,
          body: shortPreview.length > 140 ? `${shortPreview.slice(0, 139).trimEnd()}…` : shortPreview,
          data: {
            type: "portal_reply",
            view: "messaging",
            conversationId,
            senderName: viewerName || firmName,
          },
          channelId: "practicepro-messages",
          tag: `conversation:${conversationId}`,
          notificationCount: nextUnread,
        });
      } catch (e: any) {
        console.warn("[sendFeePaymentReminder] push failed (non-blocking):", e?.message);
      }

      portalMessageSent = true;
      portalConversationId = conversationId;
      deliveredVia = "portal+email";
    }

    // ── 2. The email leg (alert for portal clients, full copy otherwise) ──
    const clientEmail = String(contact.email || (portalUser as any)?.email || "").trim();
    let emailScheduled = false;
    if (clientEmail) {
      await ctx.scheduler.runAfter(0, internal.fees.deliverFeeReminderEmail, {
        firmId: String(args.firmId),
        mode: portalUser ? "portal_notice" : "direct",
        to: clientEmail,
        toName: clientName,
        senderStaffEmail,
        firmName,
        clientName,
        reminderBody,
        reminderSubject,
        feeLabel,
        amountLabel,
        hearingDayKey: hearingDayKey || undefined,
        hearingStage: hearingStage || undefined,
      });
      emailScheduled = true;
    }

    // Stamp the reminder audit trail on the fee row.
    await ctx.db.patch(entry._id, {
      lastReminderAt: nowIso,
      reminderCount: (typeof (entry as any).reminderCount === "number" ? (entry as any).reminderCount : 0) + 1,
      updatedAt: nowIso,
    } as any);

    try {
      await insertFirmActivity(ctx, {
        firmId: String(args.firmId),
        userId: viewerId,
        userName: viewerName,
        action: portalUser ? "Sent a payment reminder via the client portal" : "Sent a payment reminder by email",
        targetType: "Matter",
        targetId: String((matter as any).id || matter._id),
        targetName: (matter as any).title || "",
        matterId: String((entry as any).matterId || ""),
        metadata: {
          entryId: String(entry._id),
          label: feeLabel,
          amountKobo: (entry as any).amountKobo,
          deliveredVia,
          emailFallback: emailScheduled,
        },
      });
    } catch {
      // Non-blocking.
    }

    return {
      success: true,
      deliveredVia,
      portalMessageSent,
      portalConversationId,
      emailScheduled,
      hasPortalAccount: Boolean(portalUser),
    };
  },
});

// ─── Client-portal reads + payment proofs (owner brief §4.5) ────────────────

/**
 * getClientFeesForPortal — the client-safe read of the fees recorded on the
 * caller's own matters (Due fees + Paid records for the portal Financials
 * tab). Portal-caller auth: the caller sees only fees on matters linked to
 * THEIR contact record (both id conventions), never another client's.
 * The projection carries what the client needs to act: label, amount,
 * matter + hearing context, status, and their own proof lifecycle.
 */
export const getClientFeesForPortal = query({
  args: {
    firmId: v.string(),
    contactId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const { aliases, contact } = await portalCallerExtendedAliases(ctx, caller, args.firmId);
    if (!contact) return [];

    // The caller may pass either contact-id shape — verify it is theirs.
    const callerContactIds = new Set<string>([String(contact._id)]);
    if ((contact as any).id) callerContactIds.add(String((contact as any).id));
    for (const a of aliases) callerContactIds.add(String(a));

    const matters = (await ctx.db
      .query("matters")
      .withIndex("by_firm", (q: any) => q.eq("firmId", String(args.firmId)))
      .take(2000)) as any[];
    const clientMatters = matters
      .filter((m: any) => callerContactIds.has(String(m.clientId ?? "")))
      .filter((m: any) => m.status !== "Archived");

    const matterById = new Map<string, any>();
    const matterIds = new Set<string>();
    for (const m of clientMatters) {
      matterById.set(String(m._id), m);
      matterIds.add(String(m._id));
      if ((m as any).id) {
        matterById.set(String((m as any).id), m);
        matterIds.add(String((m as any).id));
      }
    }
    if (matterIds.size === 0) return [];

    // Seek fee entries under BOTH matter-id conventions (same read-side
    // split-brain repair as getFeeEntriesForMatter).
    const seen = new Set<string>();
    const rows: any[] = [];
    for (const mid of matterIds) {
      const found = (await ctx.db
        .query("fee_entries")
        .withIndex("by_matter", (q: any) => q.eq("matterId", mid))
        .take(500)) as any[];
      for (const r of found) {
        const key = String(r._id);
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(r);
      }
    }

    const feeMatter = (r: any) => {
      const m = matterById.get(String(r.matterId || ""));
      return m
        ? {
            id: String(m._id),
            title: m.title || "",
            stage: m.stage || "",
            status: m.status || "",
            nextAdjournedDate: (m as any).nextAdjournedDate || null,
          }
        : null;
    };

    return rows
      .map((r) => ({
        _id: String(r._id),
        label: r.label || "",
        amountKobo: typeof r.amountKobo === "number" ? r.amountKobo : 0,
        incurredOn: r.incurredOn || null,
        paidOn: r.paidOn || null,
        paidVia: r.paidVia || null,
        feeKind: r.feeKind || null,
        billingTiming: r.billingTiming || null,
        requiresPreAppearance: r.requiresPreAppearance === true,
        matter: feeMatter(r),
        paymentProofStatus: r.paymentProofStatus || null,
        paymentProofFileName: r.paymentProofFileName || null,
        paymentProofNote: r.paymentProofNote || null,
        paymentProofSubmittedAt: r.paymentProofSubmittedAt || null,
        paymentProofValidatedAt: r.paymentProofValidatedAt || null,
      }))
      .sort((a, b) => {
        // Due (unpaid) first — newest incurred first inside each group;
        // the Paid records trail behind in the same order.
        const ua = a.paidOn ? 1 : 0;
        const ub = b.paidOn ? 1 : 0;
        if (ua !== ub) return ua - ub;
        const da = String(a.incurredOn || "");
        const db = String(b.incurredOn || "");
        if (da !== db) return da < db ? 1 : -1;
        return String(b._id).localeCompare(String(a._id));
      });
  },
});

/**
 * getFeeProofUrl — the firm-side signed read URL for a client-submitted
 * payment proof (receipt / teller / transfer confirmation). Visibility rules
 * match the fee entries themselves: the caller's firm owns the row and can
 * see the matter.
 */
export const getFeeProofUrl = query({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    entryId: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized.");
    }
    const entry = await ctx.db.get(args.entryId as any);
    if (!entry || String((entry as any).firmId || "") !== String(args.firmId)) {
      throw new Error("Fee entry not found in this firm.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), String((entry as any).matterId || ""));
    if (!matter) return { url: null };
    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) return { url: null };
    const storageId = String((entry as any).paymentProofStorageId || "");
    if (!storageId) return { url: null };
    const url = await ctx.storage.getUrl(storageId as any);
    return { url: url || null };
  },
});

/**
 * submitFeePaymentProof — the CLIENT submits payment proof (receipt / teller /
 * transfer confirmation) against a DUE fee on their own matter. The file was
 * already uploaded through the portal-scoped storage pipeline
 * (generatePortalUploadUrl); this lands the proof on the fee row, posts a
 * message into the client's own conversation thread so the exchange is
 * visible end-to-end, and notifies the fee handlers in-app + by push.
 */
export const submitFeePaymentProof = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    entryId: v.string(),
    storageId: v.string(),
    fileName: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requirePortalCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    assertSameFirm(caller, args.firmId);
    const { aliases, contact } = await portalCallerExtendedAliases(ctx, caller, args.firmId);
    if (!contact) {
      throw new Error("Your portal account is not linked to a client record yet — ask your legal team to relink it.");
    }

    const entry = await ctx.db.get(args.entryId as any);
    if (!entry || String((entry as any).firmId || "") !== String(args.firmId)) {
      throw new Error("This fee record was not found.");
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), String((entry as any).matterId || ""));
    if (!matter) {
      throw new Error("The matter for this fee could not be found.");
    }
    // The proof can only ride on a fee of the CALLER'S OWN matter.
    const callerContactIds = new Set<string>([String(contact._id)]);
    if ((contact as any).id) callerContactIds.add(String((contact as any).id));
    for (const a of aliases) callerContactIds.add(String(a));
    if (!callerContactIds.has(String((matter as any).clientId ?? ""))) {
      throw new Error("Not authorized: this fee does not belong to your matters.");
    }
    if ((entry as any).paidOn) {
      throw new Error("This fee is already marked as paid — no proof is needed.");
    }
    const fileName = String(args.fileName || "").trim().slice(0, 200) || "payment-proof";
    const note = String(args.note || "").trim().slice(0, 1000) || undefined;

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const submitterName = String(contact.name || (caller as any).name || "Client");
    const submitterId = String(contact._id);

    await ctx.db.patch(entry._id, {
      paymentProofStatus: "submitted",
      paymentProofStorageId: String(args.storageId),
      paymentProofFileName: fileName,
      paymentProofNote: note || null,
      paymentProofSubmittedById: submitterId,
      paymentProofSubmittedByName: submitterName,
      paymentProofSubmittedAt: nowIso,
      updatedAt: nowIso,
    } as any);

    // The exchange lives in the client's conversation thread too — both sides
    // see the submission (and the firm's validation) in the same inbox.
    const matterId = String((matter as any)._id || (matter as any).id || "");
    const matterTitle = String((matter as any).title || "");
    const feeTitle = String((entry as any).label || "fee");
    const proofContent =
      `Payment proof submitted for "${feeTitle}" (${koboToNairaLabel((entry as any).amountKobo)})` +
      (matterTitle ? ` on matter "${matterTitle}".` : ".") +
      `\n\nAttached file: ${fileName}` +
      (note ? `\nClient note: ${note}` : "") +
      `\n\nAwaiting confirmation from your legal team.`;
    try {
      const conversation = await getOrCreateConversation(ctx, {
        firmId: String(args.firmId),
        participantId: String(caller._id),
        participantName: submitterName,
        participantEmail: String((caller as any).email || contact.email || ""),
        participantRole: String((caller as any).role || "Client"),
        matterId,
      });
      const conversationId = String(conversation._id);
      await ctx.db.insert("portal_messages", {
        firmId: String(args.firmId),
        conversationId,
        senderId: String(caller._id),
        senderName: submitterName,
        senderEmail: String((caller as any).email || contact.email || ""),
        senderRole: String((caller as any).role || "Client"),
        subject: `Payment proof submitted — ${String((entry as any).label || "fee")}`,
        content: proofContent,
        attachments: [String(args.storageId)],
        attachmentNames: [fileName],
        matterId,
        status: "unread",
        isRead: false,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.patch(conversation._id, {
        lastMessageAt: now,
        lastMessagePreview: proofContent.substring(0, 80),
        lastMessageBy: "participant",
        unreadByAdmin: ((conversation as any).unreadByAdmin || 0) + 1,
        updatedAt: now,
      } as any);
    } catch (e: any) {
      console.warn("[submitFeePaymentProof] thread message failed (non-blocking):", e?.message);
    }

    await notifyFeeAdmins(ctx, {
      firmId: String(args.firmId),
      title: `Payment proof submitted — ${String((entry as any).label || "fee")}`,
      message: `${submitterName} submitted payment proof (${fileName}) for ${koboToNairaLabel((entry as any).amountKobo)}${matterTitle ? ` on "${matterTitle}"` : ""}. Open the matter's Fees card to validate it.`,
      matterId,
    });

    return { success: true, entryId: String(entry._id), paymentProofStatus: "submitted" };
  },
});

/**
 * validateFeePaymentProof — the lawyer/authorized firm admin reviews a
 * client-submitted payment proof (owner brief §4.5).
 *
 *   approve=true  → paidOn is stamped today in Lagos (the single settlement
 *                   authority), paidVia='portal_proof', the proof lifecycle
 *                   closes as 'validated', the client's Paid records and the
 *                   outstanding balance update reactively, and the client is
 *                   notified cleanly (thread message + FCM push + email).
 *   approve=false → the proof is 'rejected' (with the reviewer's note), the
 *                   fee STAYS unpaid, and the client is told why in-thread.
 */
export const validateFeePaymentProof = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    firmId: v.string(),
    entryId: v.string(),
    approve: v.boolean(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (!auth.firmId || String(auth.firmId) !== String(args.firmId)) {
      throw new Error("Unauthorized. You can only validate proofs in your own firm.");
    }
    const entry = await ctx.db.get(args.entryId as any);
    if (!entry || String((entry as any).firmId || "") !== String(args.firmId)) {
      throw new Error(`Fee entry ${args.entryId} not found in this firm.`);
    }
    const matter = await resolveMatterAnyId(ctx, String(args.firmId), String((entry as any).matterId || ""));
    if (!matter) {
      throw new Error("The matter for this fee could not be found in this firm.");
    }
    const scope = await loadVisibility(ctx, auth.user as any, String(args.firmId));
    if (!scope.canSee(matter as any)) {
      throw new Error("This matter is restricted. Only the lawyers assigned to it can validate its payment proofs.");
    }
    if (String((entry as any).paymentProofStatus || "") !== "submitted") {
      throw new Error("There is no submitted payment proof awaiting review on this fee.");
    }
    if ((entry as any).paidOn) {
      throw new Error("This fee is already marked as paid.");
    }

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const today = lagosTodayDayKey();
    const viewerId = String(auth.userId || "");
    const viewerName = String((auth.user as any).name || "");
    const firmName = await resolveFirmName(ctx, String(args.firmId));
    const feeLabel = String((entry as any).label || "fee");
    const amountLabel = koboToNairaLabel((entry as any).amountKobo);
    const reviewerNote = String(args.note || "").trim().slice(0, 1000) || undefined;

    // Resolve the client contact + portal account for the notification leg.
    const contact = await resolveMatterClientContact(ctx, String(args.firmId), (matter as any).clientId);
    const portalUser = contact ? await resolveActivePortalUser(ctx, contact) : null;

    if (args.approve) {
      const incurredOn = String((entry as any).incurredOn || "").slice(0, 10);
      let paidOn = today;
      if (incurredOn && paidOn < incurredOn) paidOn = incurredOn;
      await ctx.db.patch(entry._id, {
        paidOn,
        paidVia: "portal_proof",
        paymentProofStatus: "validated",
        paymentProofValidatedById: viewerId,
        paymentProofValidatedByName: viewerName,
        paymentProofValidatedAt: nowIso,
        updatedAt: nowIso,
      } as any);

      // Notify the client cleanly: thread message + push + light email.
      if (portalUser) {
        const validatedBody =
          `Dear ${String(contact?.name || "Client")}, thank you — your payment of ${amountLabel} for "${feeLabel}"` +
          `${String((matter as any).title || "") ? ` on "${String((matter as any).title || "")}"` : ""} has been confirmed by ${viewerName}. ` +
          `The payment now appears in your Paid records in the Client Portal and your outstanding balance has been updated.` +
          (reviewerNote ? `\n\nNote from ${firmName}: ${reviewerNote}` : "");
        try {
          const conversation = await getOrCreateConversation(ctx, {
            firmId: String(args.firmId),
            participantId: String(portalUser._id),
            participantName: String(contact?.name || ""),
            participantEmail: String(contact?.email || (portalUser as any).email || ""),
            participantRole: String((portalUser as any).role || "Client"),
            matterId: String((matter as any)._id || (matter as any).id || ""),
          });
          const conversationId = String(conversation._id);
          await ctx.db.insert("portal_messages", {
            firmId: String(args.firmId),
            conversationId,
            senderId: viewerId,
            senderName: viewerName,
            senderEmail: String(auth.user?.email || "") || undefined,
            senderRole: "Admin",
            subject: `Payment confirmed — ${feeLabel}`,
            content: validatedBody,
            attachments: [],
            attachmentNames: [],
            matterId: String((matter as any)._id || (matter as any).id || ""),
            status: "unread",
            isRead: false,
            createdAt: now,
            updatedAt: now,
          });
          const nextUnread = ((conversation as any).unreadByParticipant || 0) + 1;
          await ctx.db.patch(conversation._id, {
            lastMessageAt: now,
            lastMessagePreview: validatedBody.substring(0, 80),
            lastMessageBy: "admin",
            lastMessageIsAutomation: false,
            unreadByParticipant: nextUnread,
            updatedAt: now,
          } as any);
          try {
            await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
              userIds: [String(portalUser._id)],
              title: `Payment confirmed — ${feeLabel}`,
              body: `Your payment of ${amountLabel} has been recorded. It now appears in your Paid records.`,
              data: {
                type: "portal_reply",
                view: "messaging",
                conversationId,
                senderName: viewerName || firmName,
              },
              channelId: "practicepro-messages",
              tag: `conversation:${conversationId}`,
              notificationCount: nextUnread,
            });
          } catch (e: any) {
            console.warn("[validateFeePaymentProof] push failed (non-blocking):", e?.message);
          }
        } catch (e: any) {
          console.warn("[validateFeePaymentProof] thread message failed (non-blocking):", e?.message);
        }
      }
      const clientEmail = String(contact?.email || (portalUser as any)?.email || "").trim();
      if (clientEmail) {
        await ctx.scheduler.runAfter(0, internal.fees.deliverFeeReminderEmail, {
          firmId: String(args.firmId),
          mode: "proof_validated",
          to: clientEmail,
          toName: String(contact?.name || "Client"),
          senderStaffEmail: String(auth.user?.email || "") || undefined,
          firmName,
          clientName: String(contact?.name || "Client"),
          feeLabel,
          amountLabel,
        });
      }

      try {
        await insertFirmActivity(ctx, {
          firmId: String(args.firmId),
          userId: viewerId,
          userName: viewerName,
          action: "Validated a client payment proof",
          targetType: "Matter",
          targetId: String((matter as any).id || matter._id),
          targetName: (matter as any).title || "",
          matterId: String((entry as any).matterId || ""),
          metadata: {
            entryId: String(entry._id),
            label: feeLabel,
            amountKobo: (entry as any).amountKobo,
            paidOn,
            paidVia: "portal_proof",
          },
        });
      } catch {
        // Non-blocking.
      }

      return { success: true, entryId: String(entry._id), paymentProofStatus: "validated", paidOn };
    }

    // ── Rejected: the fee STAYS unpaid; the client is told why. ──────────
    await ctx.db.patch(entry._id, {
      paymentProofStatus: "rejected",
      paymentProofValidatedById: viewerId,
      paymentProofValidatedByName: viewerName,
      paymentProofValidatedAt: nowIso,
      updatedAt: nowIso,
    } as any);

    if (portalUser) {
      const rejectedBody =
        `Dear ${String(contact?.name || "Client")}, the payment proof you submitted for "${feeLabel}" (${amountLabel})` +
        ` could not be confirmed by ${firmName}.` +
        (reviewerNote ? `\n\nReason: ${reviewerNote}` : "\n\nPlease contact our office so we can resolve it together.") +
        `\n\nThe fee remains due on your account.`;
      try {
        const conversation = await getOrCreateConversation(ctx, {
          firmId: String(args.firmId),
          participantId: String(portalUser._id),
          participantName: String(contact?.name || ""),
          participantEmail: String(contact?.email || (portalUser as any).email || ""),
          participantRole: String((portalUser as any).role || "Client"),
          matterId: String((matter as any)._id || (matter as any).id || ""),
        });
        const conversationId = String(conversation._id);
        await ctx.db.insert("portal_messages", {
          firmId: String(args.firmId),
          conversationId,
          senderId: viewerId,
          senderName: viewerName,
          senderEmail: String(auth.user?.email || "") || undefined,
          senderRole: "Admin",
          subject: `Payment proof could not be confirmed — ${feeLabel}`,
          content: rejectedBody,
          attachments: [],
          attachmentNames: [],
          matterId: String((matter as any)._id || (matter as any).id || ""),
          status: "unread",
          isRead: false,
          createdAt: now,
          updatedAt: now,
        });
        const nextUnread = ((conversation as any).unreadByParticipant || 0) + 1;
        await ctx.db.patch(conversation._id, {
          lastMessageAt: now,
          lastMessagePreview: rejectedBody.substring(0, 80),
          lastMessageBy: "admin",
          lastMessageIsAutomation: false,
          unreadByParticipant: nextUnread,
          updatedAt: now,
        } as any);
        try {
          await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
            userIds: [String(portalUser._id)],
            title: `Payment proof needs attention — ${feeLabel}`,
            body: `${firmName} could not confirm the proof you submitted. The fee remains due — please see the message in your portal.`,
            data: {
              type: "portal_reply",
              view: "messaging",
              conversationId,
              senderName: viewerName || firmName,
            },
            channelId: "practicepro-messages",
            tag: `conversation:${conversationId}`,
            notificationCount: nextUnread,
          });
        } catch (e: any) {
          console.warn("[validateFeePaymentProof] rejection push failed (non-blocking):", e?.message);
        }
      } catch (e: any) {
        console.warn("[validateFeePaymentProof] rejection thread message failed (non-blocking):", e?.message);
      }
    }

    try {
      await insertFirmActivity(ctx, {
        firmId: String(args.firmId),
        userId: viewerId,
        userName: viewerName,
        action: "Declined a client payment proof",
        targetType: "Matter",
        targetId: String((matter as any).id || matter._id),
        targetName: (matter as any).title || "",
        matterId: String((entry as any).matterId || ""),
        metadata: {
          entryId: String(entry._id),
          label: feeLabel,
          amountKobo: (entry as any).amountKobo,
          note: reviewerNote || null,
        },
      });
    } catch {
      // Non-blocking.
    }

    return { success: true, entryId: String(entry._id), paymentProofStatus: "rejected" };
  },
});

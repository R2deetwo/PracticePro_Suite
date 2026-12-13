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
import { query, mutation } from "./_generated/server";
import { requireFirmUser } from "./authHelpers";
import { resolveMatterAnyId, insertFirmActivity } from "./matterLifecycle";
import { loadVisibility, filterByMatter } from "./matterVisibility";
import { lagosTodayDayKey, isRealDayKey } from "./proceedings";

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

    const entryId = await ctx.db.insert("fee_entries", {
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

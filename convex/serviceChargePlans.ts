/**
 * serviceChargePlans.ts — PHASE 5 CRUD (owner-approved design, 2026-12-18).
 *
 * Staff-authed, firm-scoped CRUD for the three additive tables:
 *   service_charge_plans     — the standard bundle per property
 *   service_charge_addons    — the optional add-on catalogue per property
 *   unit_addon_selections    — a unit's opt-in/opt-out state with consent
 *
 * Auth is the estateOperations pattern — requireStaffCaller quartet + the
 * estate-in-firm check (dual-shape id: Convex _id or the custom `id`) —
 * NOT the legacy requireSentryAuth. Every write is additive: nothing here
 * touches tenancy-ledger rows, historical service_charges demands, or any
 * existing table. A tariff change bumps the plan's version; demands keep
 * the snapshot they were billed under.
 */
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireStaffCaller } from "./callerAuth";
import {
  reconcileComponents,
  type PlanComponent,
  type ServiceChargePlanLike,
} from "./planResolution";

const FREQUENCIES = ["Monthly", "Quarterly", "Bi-Annually", "Annually"] as const;
type Frequency = (typeof FREQUENCIES)[number];

function assertFrequency(f: unknown, what: string): Frequency {
  if (typeof f === "string" && (FREQUENCIES as readonly string[]).includes(f)) return f as Frequency;
  throw new Error(`${what} must be one of ${FREQUENCIES.join(", ")}.`);
}

/**
 * Dual-shape estate resolution (Convex _id or the custom `id`), with the
 * same firm-scoping error contract as estateOperations.assertEstateInFirm.
 */
async function resolveEstateInFirm(ctx: any, propertyId: string, firmId: string): Promise<any> {
  let property: any = null;
  try {
    property = await ctx.db.get(propertyId as any);
  } catch {}
  if (!property) {
    property = await ctx.db
      .query("properties")
      .withIndex("by_custom_id", (q: any) => q.eq("id", propertyId))
      .first();
  }
  if (!property) throw new Error("Estate not found — pick one of your properties.");
  if (String(property.firmId) !== String(firmId)) {
    throw new Error("Not authorized: estate belongs to another firm.");
  }
  return property;
}

// ─── Queries (staff-read, firm-scoped) ─────────────────────────────────────

export const listPlans = query({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    const property = await resolveEstateInFirm(ctx, args.propertyId, String(user.firmId ?? args.firmId));
    return (await ctx.db
      .query("service_charge_plans")
      .withIndex("by_firm_property", (q: any) => q.eq("firmId", property.firmId).eq("propertyId", String(property._id)))
      .collect()) as any[];
  },
});

export const listAddons = query({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    const property = await resolveEstateInFirm(ctx, args.propertyId, String(user.firmId ?? args.firmId));
    return (await ctx.db
      .query("service_charge_addons")
      .withIndex("by_firm_property", (q: any) => q.eq("firmId", property.firmId).eq("propertyId", String(property._id)))
      .collect()) as any[];
  },
});

export const listSelections = query({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    const property = await resolveEstateInFirm(ctx, args.propertyId, String(user.firmId ?? args.firmId));
    return (await ctx.db
      .query("unit_addon_selections")
      .withIndex("by_firm", (q: any) => q.eq("firmId", property.firmId))
      .take(5000)) as any[];
  },
});

// ─── Plan writes ───────────────────────────────────────────────────────────

/**
 * savePlan — create or update the property's standard bundle. Every edit
 * bumps `version` (demands snapshot the version they were billed under, so
 * a tariff change NEVER rewrites history). Itemised components must
 * reconcile to the declared total — a mismatch is a rejection, not a
 * fabricated bill. At most ONE active plan per property: activating a plan
 * archives the property's other active plan (effectiveTo set, active
 * false) — the additive-only convention preserves every row.
 */
export const savePlan = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    planId: v.optional(v.string()),
    name: v.string(),
    components: v.optional(v.array(v.object({ label: v.string(), amount: v.optional(v.number()) }))),
    billingFrequency: v.string(),
    amount: v.optional(v.number()),
    allocationMethod: v.union(v.literal("flat"), v.literal("unit_override")),
    // ATRIUM §3.1 — the estate's billing arrangement for the standard
    // bundle: 'per_component' (legacy) or 'consolidated' (one demand per
    // unit per billing period, components breakdown attached).
    demandMode: v.optional(v.union(v.literal("per_component"), v.literal("consolidated"))),
    effectiveFrom: v.optional(v.number()),
    active: v.boolean(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    const firmId = String(user.firmId ?? args.firmId);
    const property = await resolveEstateInFirm(ctx, args.propertyId, firmId);
    const propertyId = String(property._id);

    if (!args.name || !args.name.trim()) throw new Error("The bundle needs a name.");
    const billingFrequency = assertFrequency(args.billingFrequency, "Billing frequency");
    if (args.amount !== undefined && (isNaN(args.amount) || args.amount < 0)) {
      throw new Error("The bundle total cannot be negative.");
    }

    const reconciliation = reconcileComponents(args.components as PlanComponent[] | undefined, args.amount ?? null);
    if (!reconciliation.ok) throw new Error(reconciliation.error!);

    const now = Date.now();
    const existing = args.planId ? ((await ctx.db.get(args.planId as any)) as any) : null;
    if (existing) {
      if (String(existing.firmId) !== firmId) {
        throw new Error("Not authorized: this plan belongs to another firm.");
      }
      if (String(existing.propertyId) !== propertyId) {
        throw new Error("Not authorized: this plan belongs to another estate.");
      }
      const patch: Record<string, any> = {
        name: args.name.trim(),
        components: args.components,
        billingFrequency,
        amount: args.amount,
        allocationMethod: args.allocationMethod,
        demandMode: args.demandMode,
        effectiveFrom: args.effectiveFrom,
        active: args.active,
        version: (existing.version ?? 1) + 1,
        updatedAt: now,
      };
      await ctx.db.patch(existing._id, patch);
      // Single-active-plan invariant (archive siblings when activating).
      if (args.active) {
        const siblings = (await ctx.db
          .query("service_charge_plans")
          .withIndex("by_firm_property", (q: any) => q.eq("firmId", firmId).eq("propertyId", propertyId))
          .collect()) as any[];
        for (const sib of siblings) {
          if (String(sib._id) !== String(existing._id) && sib.active) {
            await ctx.db.patch(sib._id, { active: false, effectiveTo: now });
          }
        }
      }
      return { planId: String(existing._id), version: patch.version };
    }

    // Create — when active, archive any other active plan for the property.
    if (args.active) {
      const siblings = (await ctx.db
        .query("service_charge_plans")
        .withIndex("by_firm_property", (q: any) => q.eq("firmId", firmId).eq("propertyId", propertyId))
        .collect()) as any[];
      for (const sib of siblings) {
        if (sib.active) {
          await ctx.db.patch(sib._id, { active: false, effectiveTo: now });
        }
      }
    }
    const planId = await ctx.db.insert("service_charge_plans", {
      firmId,
      propertyId,
      name: args.name.trim(),
      components: args.components,
      billingFrequency,
      amount: args.amount,
      allocationMethod: args.allocationMethod,
      demandMode: args.demandMode,
      effectiveFrom: args.effectiveFrom,
      effectiveTo: undefined,
      active: args.active,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    return { planId: String(planId), version: 1 };
  },
});

// ─── Add-on writes ────────────────────────────────────────────────────────

export const saveAddon = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    addonId: v.optional(v.string()),
    name: v.string(),
    description: v.optional(v.string()),
    amount: v.number(),
    frequency: v.string(),
    available: v.boolean(),
    effectiveFrom: v.optional(v.number()),
    eligibility: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    const firmId = String(user.firmId ?? args.firmId);
    const property = await resolveEstateInFirm(ctx, args.propertyId, firmId);
    const propertyId = String(property._id);

    if (!args.name || !args.name.trim()) throw new Error("The add-on needs a name.");
    if (isNaN(args.amount) || args.amount < 0) throw new Error("The add-on amount cannot be negative.");
    const frequency = assertFrequency(args.frequency, "Add-on frequency");

    const now = Date.now();
    const existing = args.addonId ? ((await ctx.db.get(args.addonId as any)) as any) : null;
    if (existing) {
      if (String(existing.firmId) !== firmId || String(existing.propertyId) !== propertyId) {
        throw new Error("Not authorized: this add-on belongs to another estate.");
      }
      await ctx.db.patch(existing._id, {
        name: args.name.trim(),
        description: args.description,
        amount: args.amount,
        frequency,
        available: args.available,
        effectiveFrom: args.effectiveFrom,
        eligibility: args.eligibility,
        updatedAt: now,
      });
      return { addonId: String(existing._id) };
    }
    const addonId = await ctx.db.insert("service_charge_addons", {
      firmId,
      propertyId,
      name: args.name.trim(),
      description: args.description,
      amount: args.amount,
      frequency,
      available: args.available,
      effectiveFrom: args.effectiveFrom,
      eligibility: args.eligibility,
      createdAt: now,
      updatedAt: now,
    });
    return { addonId: String(addonId) };
  },
});

export const setAddonAvailability = mutation({
  args: {
    firmId: v.string(),
    addonId: v.string(),
    available: v.boolean(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    const addon: any = await ctx.db.get(args.addonId as any);
    if (!addon) throw new Error("Add-on not found.");
    if (String(addon.firmId) !== String(user.firmId ?? args.firmId)) {
      throw new Error("Not authorized: this add-on belongs to another firm.");
    }
    await ctx.db.patch(addon._id, { available: args.available, updatedAt: Date.now() });
    return { success: true };
  },
});

// ─── Unit selections (consent + effective dating) ──────────────────────────

/**
 * setUnitAddonSelection — record a unit's opt-in/opt-out for an add-on.
 * ALWAYS append-only: every call inserts a NEW selection row (the history
 * is the audit trail); the resolver reads the latest effective state.
 * Consent is stamped (consentedAt/By) — no backdating without a note.
 */
export const setUnitAddonSelection = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    addonId: v.string(),
    unitKey: v.string(),
    unitLabel: v.optional(v.string()),
    status: v.union(
      v.literal("pending"), v.literal("active"),
      v.literal("opted_out"), v.literal("cancelled"),
    ),
    effectiveFrom: v.number(),
    agreedAmount: v.optional(v.number()),
    notes: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, {
      userEmail: args.userEmail,
      sessionToken: args.sessionToken,
      firmId: args.firmId,
    });
    const firmId = String(user.firmId ?? args.firmId);
    const property = await resolveEstateInFirm(ctx, args.propertyId, firmId);
    const propertyId = String(property._id);

    const addon: any = await ctx.db.get(args.addonId as any);
    if (!addon) throw new Error("Add-on not found.");
    if (String(addon.firmId) !== firmId) {
      throw new Error("Not authorized: this add-on belongs to another firm.");
    }
    if (!args.unitKey || !String(args.unitKey).trim()) {
      throw new Error("A unit must be selected.");
    }
    if (isNaN(args.effectiveFrom)) throw new Error("An effective date is required.");

    const now = Date.now();
    const auditNote = args.notes && args.notes.trim() ? args.notes.trim() : undefined;
    // No backdating without an audit note: an effectiveFrom in the past is
    // only accepted when the caller wrote WHY.
    if (args.effectiveFrom < now - 86400000 && !auditNote) {
      throw new Error(
        "Back-dated effective dates need a note explaining why (the consent audit trail)."
      );
    }

    const selectionId = await ctx.db.insert("unit_addon_selections", {
      firmId,
      propertyId,
      addonId: args.addonId,
      unitKey: String(args.unitKey).trim(),
      unitLabel: args.unitLabel,
      status: args.status,
      effectiveFrom: args.effectiveFrom,
      agreedAmount: args.agreedAmount,
      consentedAt: new Date(now).toISOString(),
      consentedBy: String(user.email || user._id || "staff"),
      notes: auditNote,
      createdAt: now,
    });
    return { selectionId: String(selectionId) };
  },
});

// Exposed for tests + the config UI's display logic.
export type { ServiceChargePlanLike };

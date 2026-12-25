/**
 * convex/utilityBilling.ts — ATRIUM §3.3: SEPARATELY configured utility
 * billing (electricity, water, other metered/flat/allocated utilities).
 *
 * Utilities are NEVER part of the standard service-charge bundle: they have
 * their own effective-dated tariffs, their own meter records and their own
 * readings, and a demand is computed ONLY from recorded data —
 *   metered     → consumption (from the period's reading) × tariff rate
 *   flat        → the tariff's flat per-unit amount
 *   allocation  → the tariff's pool distributed across units by the
 *                 configured basis (largest-remainder, kobo-exact: the
 *                 allocated amounts always sum to the pool exactly)
 * A unit with no reading for the period is SKIPPED, never estimated.
 *
 * The resulting demand is a `service_charges` row stamped with
 * utilityKind / tariffId / tariffVersion / consumptionSnapshot /
 * demandKey ("util:{firm}:{unitKey}:{kind}:{periodKey}") — it rides the
 * SAME obligation → payment → receipt rails as every other estate charge.
 * THIS IS NOT A PARALLEL BILLING SYSTEM (§3 preamble). Tariffs version like
 * plans: a demand snapshots the tariff version it was billed under, so a
 * later rate change never rewrites an issued demand.
 */
import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";
import { unitsOfProperty } from "./planResolution";

/**
 * Dual-shape estate resolution (Convex _id or the custom `id`), with the
 * same firm-scoping error contract as serviceChargePlans.resolveEstateInFirm
 * (kept locally: that helper is file-private by design).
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

// ─── Pure helpers (tested) ──────────────────────────────────────────────────

/** Metered amount: consumption × unit rate, kobo-exact (rounded to the kobo). */
export function computeMeteredAmountKobo(consumption: number, unitRateKobo: number): number {
    if (!Number.isFinite(consumption) || consumption < 0) return 0;
    if (!Number.isFinite(unitRateKobo) || unitRateKobo < 0) return 0;
    return Math.round(consumption * unitRateKobo);
}

/** Flat amount per unit for a period (already kobo). */
export function computeFlatAmountKobo(flatAmountKobo: number | null | undefined): number {
    if (!Number.isFinite(Number(flatAmountKobo)) || Number(flatAmountKobo) < 0) return 0;
    return Math.round(Number(flatAmountKobo));
}

/**
 * Largest-remainder allocation: distribute `totalKobo` across weights so
 * the parts are proportional AND sum EXACTLY to the total (no kobo lost or
 * invented). Zero total → all zeros. Zero/negative weights get nothing.
 */
export function allocateKoboByWeights(totalKobo: number, weights: number[]): number[] {
    const n = weights.length;
    if (n === 0) return [];
    const safeTotal = Number.isFinite(totalKobo) && totalKobo > 0 ? Math.round(totalKobo) : 0;
    const safeWeights = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
    const sum = safeWeights.reduce((s, w) => s + w, 0);
    if (safeTotal === 0 || sum <= 0) return safeWeights.map(() => 0);
    const exact = safeWeights.map((w) => (w / sum) * safeTotal);
    const floors = exact.map((v) => Math.floor(v));
    let remainder = safeTotal - floors.reduce((s, v) => s + v, 0);
    // Distribute the leftover kobo to the largest fractional remainders.
    const order = exact
        .map((v, i) => ({ i, frac: v - Math.floor(v) }))
        .sort((a, b) => b.frac - a.frac);
    const out = floors;
    for (const { i } of order) {
        if (remainder <= 0) break;
        out[i] += 1;
        remainder -= 1;
    }
    return out;
}

/** 'YYYY-MM' → 'January 2026' (the demand's human billing period label). */
export function periodLabelFor(periodKey: string): string {
    const m = /^(\d{4})-(\d{2})$/.exec(String(periodKey || "").trim());
    if (!m) return String(periodKey || "");
    const names = ["January", "February", "March", "April", "May", "June", "July",
        "August", "September", "October", "November", "December"];
    return `${names[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** Inclusive start / exclusive end of a 'YYYY-MM' period (epoch ms). */
export function periodWindowFor(periodKey: string): { startMs: number; endMs: number } | null {
    const m = /^(\d{4})-(\d{2})$/.exec(String(periodKey || "").trim());
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    if (mo < 0 || mo > 11) return null;
    return { startMs: Date.UTC(y, mo, 1), endMs: Date.UTC(y, mo + 1, 1) };
}

export function utilityDemandKey(firmId: string, unitKey: string, utilityKind: string, periodKey: string): string {
    return `util:${firmId}:${unitKey}:${utilityKind}:${periodKey}`;
}

const CATEGORY_FOR_KIND: Record<string, string> = {
    electricity: "Electricity",
    water: "Water",
    other: "Other",
};
export function categoryForUtilityKind(kind: string): string {
    return CATEGORY_FOR_KIND[String(kind || "other").toLowerCase()] || "Other";
}

// ─── Records: tariffs, meters, readings ────────────────────────────────────

export const listTariffs = query({
    args: { firmId: v.string(), propertyId: v.string(), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
    handler: async (ctx, args) => {
        await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
        await resolveEstateInFirm(ctx, args.propertyId, args.firmId);
        return await ctx.db
            .query("utility_tariffs")
            .withIndex("by_firm_property", (q: any) => q.eq("firmId", args.firmId).eq("propertyId", args.propertyId))
            .collect();
    },
});

export const saveTariff = mutation({
    args: {
        firmId: v.string(),
        propertyId: v.string(),
        tariffId: v.optional(v.string()),
        utilityKind: v.string(),
        label: v.string(),
        chargeMode: v.union(v.literal("metered"), v.literal("flat"), v.literal("allocation")),
        unitRateKobo: v.optional(v.number()),
        flatAmountKobo: v.optional(v.number()),
        allocationBasis: v.optional(v.union(v.literal("equal"), v.literal("unit_size"), v.literal("occupancy"))),
        cycle: v.union(v.literal("Monthly"), v.literal("Quarterly"), v.literal("Bi-Annually"), v.literal("Annually")),
        effectiveFrom: v.optional(v.number()),
        effectiveTo: v.optional(v.number()),
        active: v.boolean(),
        notes: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        sessionToken: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
        await resolveEstateInFirm(ctx, args.propertyId, args.firmId);

        // Mode/amount coherence — refuse configurations that would bill a guess.
        if (args.chargeMode === "metered" && !(Number(args.unitRateKobo) >= 0)) {
            throw new Error("A metered tariff requires a per-unit rate (kobo).");
        }
        if (args.chargeMode === "flat" && !(Number(args.flatAmountKobo) >= 0)) {
            throw new Error("A flat-rate tariff requires the flat per-unit amount (kobo).");
        }
        if (args.chargeMode === "allocation") {
            if (!(Number(args.flatAmountKobo) > 0)) throw new Error("An allocation tariff requires the pool amount to distribute (kobo).");
            if (!args.allocationBasis) throw new Error("An allocation tariff requires a basis (equal, unit size or occupancy).");
        }
        const now = Date.now();
        const patch = {
            utilityKind: String(args.utilityKind).toLowerCase(),
            label: args.label,
            chargeMode: args.chargeMode,
            unitRateKobo: args.unitRateKobo,
            flatAmountKobo: args.flatAmountKobo,
            allocationBasis: args.allocationBasis,
            cycle: args.cycle,
            effectiveFrom: args.effectiveFrom,
            effectiveTo: args.effectiveTo,
            active: args.active,
            notes: args.notes,
            updatedAt: now,
        };

        if (args.tariffId) {
            const existing: any = await ctx.db.get(args.tariffId as any);
            if (!existing || existing.firmId !== args.firmId) throw new Error("Tariff not found in this organisation.");
            // Version bump on every edit — issued demands keep their snapshot.
            await ctx.db.patch(existing._id, { ...patch, version: (existing.version ?? 1) + 1 });
            return { tariffId: String(existing._id), version: (existing.version ?? 1) + 1 };
        }
        const id = await ctx.db.insert("utility_tariffs", {
            firmId: args.firmId,
            propertyId: args.propertyId,
            ...patch,
            version: 1,
            createdBy: args.userEmail ?? undefined,
            createdAt: now,
        });
        return { tariffId: String(id), version: 1 };
    },
});

export const listMeters = query({
    args: { firmId: v.string(), propertyId: v.string(), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
    handler: async (ctx, args) => {
        await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
        await resolveEstateInFirm(ctx, args.propertyId, args.firmId);
        return await ctx.db
            .query("utility_meters")
            .withIndex("by_firm_property", (q: any) => q.eq("firmId", args.firmId).eq("propertyId", args.propertyId))
            .collect();
    },
});

export const saveMeter = mutation({
    args: {
        firmId: v.string(),
        propertyId: v.string(),
        meterId: v.optional(v.string()),
        unitKey: v.string(),
        unitLabel: v.optional(v.string()),
        utilityKind: v.string(),
        meterNumber: v.optional(v.string()),
        label: v.optional(v.string()),
        active: v.boolean(),
        userEmail: v.optional(v.string()),
        sessionToken: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
        await resolveEstateInFirm(ctx, args.propertyId, args.firmId);
        const now = Date.now();
        const patch = {
            unitKey: args.unitKey,
            unitLabel: args.unitLabel,
            utilityKind: String(args.utilityKind).toLowerCase(),
            meterNumber: args.meterNumber,
            label: args.label,
            active: args.active,
            updatedAt: now,
        };
        if (args.meterId) {
            const existing: any = await ctx.db.get(args.meterId as any);
            if (!existing || existing.firmId !== args.firmId) throw new Error("Meter not found in this organisation.");
            await ctx.db.patch(existing._id, patch);
            return { meterId: String(existing._id) };
        }
        const id = await ctx.db.insert("utility_meters", {
            firmId: args.firmId,
            propertyId: args.propertyId,
            ...patch,
            createdAt: now,
        });
        return { meterId: String(id) };
    },
});

export const listReadings = query({
    args: { firmId: v.string(), propertyId: v.string(), periodKey: v.optional(v.string()), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
    handler: async (ctx, args) => {
        await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
        await resolveEstateInFirm(ctx, args.propertyId, args.firmId);
        const meters = await ctx.db
            .query("utility_meters")
            .withIndex("by_firm_property", (q: any) => q.eq("firmId", args.firmId).eq("propertyId", args.propertyId))
            .collect();
        const meterIds = new Set((meters as any[]).map((m) => String(m._id)));
        const rows: any[] = [];
        for (const meter of meters as any[]) {
            const readings = await ctx.db
                .query("utility_meter_readings")
                .withIndex("by_meter", (q: any) => q.eq("meterId", String(meter._id)))
                .collect();
            for (const r of readings as any[]) {
                if (args.periodKey && r.periodKey !== args.periodKey) continue;
                rows.push({ ...r, meter: { unitKey: meter.unitKey, unitLabel: meter.unitLabel, utilityKind: meter.utilityKind, meterNumber: meter.meterNumber } });
            }
            void meterIds;
        }
        rows.sort((a, b) => String(b.periodKey).localeCompare(String(a.periodKey)));
        return rows.slice(0, 300);
    },
});

export const recordReading = mutation({
    args: {
        firmId: v.string(),
        meterId: v.string(),
        periodKey: v.string(),
        previousValue: v.number(),
        currentValue: v.number(),
        readDate: v.string(),
        notes: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        sessionToken: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
        const meter: any = await ctx.db.get(args.meterId as any);
        if (!meter || meter.firmId !== args.firmId) throw new Error("Meter not found in this organisation.");
        if (!/^\d{4}-\d{2}$/.test(args.periodKey)) throw new Error("periodKey must be 'YYYY-MM'.");
        if (!Number.isFinite(args.previousValue) || args.previousValue < 0) throw new Error("The previous reading must be a non-negative number.");
        if (!Number.isFinite(args.currentValue) || args.currentValue < 0) throw new Error("The current reading must be a non-negative number.");
        if (args.currentValue < args.previousValue) {
            throw new Error(
                `The current reading (${args.currentValue}) is lower than the previous reading (${args.previousValue}). ` +
                `For a meter rollover or replacement, record the change in the notes and enter the previous reading as 0 with the meter's new base value.`
            );
        }
        const consumption = args.currentValue - args.previousValue;

        // One reading per meter per period — a re-entry patches nothing and
        // refuses loudly (readings are measurement records, not estimates).
        const existing = await ctx.db
            .query("utility_meter_readings")
            .withIndex("by_meter_period", (q: any) => q.eq("meterId", String(meter._id)).eq("periodKey", args.periodKey))
            .first();
        if (existing) {
            throw new Error(`A reading for this meter in ${args.periodKey} already exists (recorded ${new Date(Number(existing.createdAt ?? 0)).toISOString().slice(0, 10)}). Readings are immutable — correct data goes in the next period's reading.`);
        }

        const id = await ctx.db.insert("utility_meter_readings", {
            firmId: args.firmId,
            meterId: String(meter._id),
            periodKey: args.periodKey,
            previousValue: args.previousValue,
            currentValue: args.currentValue,
            consumption,
            readDate: args.readDate,
            readByEmail: args.userEmail ?? undefined,
            notes: args.notes,
            createdAt: Date.now(),
        });
        return { readingId: String(id), consumption };
    },
});

// ─── §3.3 The billing writer — metered / flat / allocation → service_charges ─

export const billUtilityPeriod = mutation({
    args: {
        firmId: v.string(),
        propertyId: v.string(),
        periodKey: v.string(), // 'YYYY-MM'
        userEmail: v.optional(v.string()),
        sessionToken: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
        await resolveEstateInFirm(ctx, args.propertyId, args.firmId);
        const window = periodWindowFor(args.periodKey);
        if (!window) throw new Error("periodKey must be 'YYYY-MM'.");
        const now = Date.now();
        const periodLabel = periodLabelFor(args.periodKey);

        const property: any = await ctx.db.get(args.propertyId as any);
        if (!property || String(property.firmId) !== args.firmId) throw new Error("Property not found in this organisation.");

        const tariffs = await ctx.db
            .query("utility_tariffs")
            .withIndex("by_firm_property", (q: any) => q.eq("firmId", args.firmId).eq("propertyId", args.propertyId))
            .collect();
        const activeTariffs = (tariffs as any[]).filter((t) =>
            t.active &&
            (t.effectiveFrom === undefined || t.effectiveFrom <= now) &&
            (t.effectiveTo === undefined || t.effectiveTo >= now));
        if (activeTariffs.length === 0) {
            throw new Error("No active utility tariff for this property — configure one first. Nothing is billed on a guess.");
        }

        const meters = await ctx.db
            .query("utility_meters")
            .withIndex("by_firm_property", (q: any) => q.eq("firmId", args.firmId).eq("propertyId", args.propertyId))
            .collect();
        const units = unitsOfProperty(property);

        let created = 0;
        let skippedExisting = 0;
        const skippedNoReading: string[] = [];

        for (const tariff of activeTariffs) {
            const kind = String(tariff.utilityKind).toLowerCase();
            if (tariff.chargeMode === "metered") {
                const kindMeters = (meters as any[]).filter((m) => m.utilityKind === kind && m.active);
                if (kindMeters.length === 0) {
                    skippedNoReading.push(`${tariff.label}: no active meters configured`);
                    continue;
                }
                for (const meter of kindMeters) {
                    const reading: any = await ctx.db
                        .query("utility_meter_readings")
                        .withIndex("by_meter_period", (q: any) => q.eq("meterId", String(meter._id)).eq("periodKey", args.periodKey))
                        .first();
                    if (!reading) {
                        skippedNoReading.push(`${tariff.label} · ${meter.unitLabel || meter.unitKey}: no reading for ${args.periodKey}`);
                        continue;
                    }
                    const amountKobo = computeMeteredAmountKobo(reading.consumption, Number(tariff.unitRateKobo ?? 0));
                    if (amountKobo <= 0) continue;
                    const demandKey = utilityDemandKey(args.firmId, String(meter.unitKey), kind, args.periodKey);
                    const existing = await ctx.db
                        .query("service_charges")
                        .withIndex("by_firm_demand", (q: any) => q.eq("firmId", args.firmId).eq("demandKey", demandKey))
                        .first();
                    if (existing) { skippedExisting += 1; continue; }
                    const amountNaira = Math.round((amountKobo / 100) * 100) / 100;
                    await ctx.db.insert("service_charges", {
                        firmId: args.firmId,
                        unitId: String(meter.unitKey),
                        category: categoryForUtilityKind(kind),
                        amount: amountNaira,
                        cycle: "Monthly",
                        nextDueDate: window.endMs,
                        isDefaulter: false,
                        daysOverdue: 0,
                        serviceChargeStatus: "UNPAID",
                        outstandingBalance: amountNaira,
                        amountPaidThisCycle: 0,
                        componentsSnapshot: [{
                            label: `${tariff.label} — ${periodLabel}: ${reading.consumption} units × ${(Number(tariff.unitRateKobo ?? 0) / 100).toLocaleString()}`,
                            amount: amountNaira,
                        }],
                        utilityKind: kind,
                        tariffId: String(tariff._id),
                        tariffVersion: Number(tariff.version ?? 1),
                        consumptionSnapshot: {
                            meterId: String(meter._id),
                            meterNumber: meter.meterNumber ?? null,
                            previousValue: reading.previousValue,
                            currentValue: reading.currentValue,
                            consumption: reading.consumption,
                            readDate: reading.readDate,
                        },
                        demandKey,
                        billingPeriod: periodLabel,
                        demandEffectiveFrom: now,
                    });
                    created += 1;
                }
            } else if (tariff.chargeMode === "flat") {
                const amountKobo = computeFlatAmountKobo(tariff.flatAmountKobo);
                if (amountKobo <= 0) continue;
                for (const unit of units) {
                    if (!unit.unitId) continue;
                    const unitKey = (property as any)?.units?.length > 0
                        ? `${(property as any).id || (property as any)._id}_${unit.unitId}`
                        : String(unit.unitId);
                    const demandKey = utilityDemandKey(args.firmId, unitKey, kind, args.periodKey);
                    const existing = await ctx.db
                        .query("service_charges")
                        .withIndex("by_firm_demand", (q: any) => q.eq("firmId", args.firmId).eq("demandKey", demandKey))
                        .first();
                    if (existing) { skippedExisting += 1; continue; }
                    const amountNaira = Math.round((amountKobo / 100) * 100) / 100;
                    await ctx.db.insert("service_charges", {
                        firmId: args.firmId,
                        unitId: unit.unitId,
                        tenantId: unit.tenantId ?? undefined,
                        category: categoryForUtilityKind(kind),
                        amount: amountNaira,
                        cycle: "Monthly",
                        nextDueDate: window.endMs,
                        isDefaulter: false,
                        daysOverdue: 0,
                        serviceChargeStatus: "UNPAID",
                        outstandingBalance: amountNaira,
                        amountPaidThisCycle: 0,
                        componentsSnapshot: [{
                            label: `${tariff.label} — ${periodLabel} (flat rate)`,
                            amount: amountNaira,
                        }],
                        utilityKind: kind,
                        tariffId: String(tariff._id),
                        tariffVersion: Number(tariff.version ?? 1),
                        demandKey,
                        billingPeriod: periodLabel,
                        demandEffectiveFrom: now,
                    });
                    created += 1;
                }
            } else {
                // allocation — distribute the pool by the configured basis.
                const poolKobo = computeFlatAmountKobo(tariff.flatAmountKobo);
                if (poolKobo <= 0) continue;
                const basis = String(tariff.allocationBasis || "equal");
                const weights = units.map((u: any) => {
                    if (basis === "unit_size") return Number(u.size) > 0 ? Number(u.size) : 1;
                    if (basis === "occupancy") return Number(u.occupancy) > 0 ? Number(u.occupancy) : 1;
                    return 1; // equal
                });
                const shares = allocateKoboByWeights(poolKobo, weights);
                for (let i = 0; i < units.length; i++) {
                    const unit = units[i];
                    const shareKobo = shares[i] ?? 0;
                    if (!unit.unitId || shareKobo <= 0) continue;
                    const unitKey = (property as any)?.units?.length > 0
                        ? `${(property as any).id || (property as any)._id}_${unit.unitId}`
                        : String(unit.unitId);
                    const demandKey = utilityDemandKey(args.firmId, unitKey, kind, args.periodKey);
                    const existing = await ctx.db
                        .query("service_charges")
                        .withIndex("by_firm_demand", (q: any) => q.eq("firmId", args.firmId).eq("demandKey", demandKey))
                        .first();
                    if (existing) { skippedExisting += 1; continue; }
                    const amountNaira = Math.round((shareKobo / 100) * 100) / 100;
                    await ctx.db.insert("service_charges", {
                        firmId: args.firmId,
                        unitId: unit.unitId,
                        tenantId: unit.tenantId ?? undefined,
                        category: categoryForUtilityKind(kind),
                        amount: amountNaira,
                        cycle: "Monthly",
                        nextDueDate: window.endMs,
                        isDefaulter: false,
                        daysOverdue: 0,
                        serviceChargeStatus: "UNPAID",
                        outstandingBalance: amountNaira,
                        amountPaidThisCycle: 0,
                        componentsSnapshot: [{
                            label: `${tariff.label} — ${periodLabel} (allocated by ${basis}; pool ${(poolKobo / 100).toLocaleString()})`,
                            amount: amountNaira,
                        }],
                        utilityKind: kind,
                        tariffId: String(tariff._id),
                        tariffVersion: Number(tariff.version ?? 1),
                        consumptionSnapshot: { allocationBasis: basis, poolKobo, shareKobo },
                        demandKey,
                        billingPeriod: periodLabel,
                        demandEffectiveFrom: now,
                    });
                    created += 1;
                }
            }
        }

        return {
            created,
            skippedExisting,
            skippedNoReading,
            periodLabel,
            note: "Demands land in Service Charges with the tariff/reading breakdown attached. Units without a reading were skipped — never estimated.",
        };
    },
});

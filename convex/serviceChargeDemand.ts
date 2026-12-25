/**
 * convex/serviceChargeDemand.ts — ATRIUM §3.1/§3.2: the CONSOLIDATED
 * service-charge demand (one demand per unit per billing period, carrying
 * the full component breakdown).
 *
 * ARCHITECTURE (no parallel billing system):
 *   • The demand lands in `service_charges` — the SAME obligation table,
 *     paid through the SAME markChargeAsPaid / ledger / receipt rails as
 *     every other estate charge.
 *   • The per-period dedupe identity is `demandKey`
 *     ("sc:{firmId}:{unitKey}:{periodKey}") with the `by_firm_demand`
 *     index — a retried writer PATCHES nothing and CREATES nothing: it
 *     finds the original demand and skips. A billing period can never be
 *     double-billed, and re-running the cron is always safe.
 *   • The component breakdown is stamped at FIRST ISSUE ONLY
 *     (componentsSnapshot + snapshotVersion + planId): a later plan edit
 *     bumps the plan version but never rewrites demands already issued —
 *     same contract as the legacy stamp, enforced at the writer level too.
 *   • The itemised components must reconcile exactly to the demand amount
 *     (reconcileComponents from the pure planResolution brain) — a plan
 *     whose breakdown disagrees with its total is refused loudly, never
 *     billed on a guess.
 *   • Plans configured demandMode 'consolidated' are SKIPPED by the legacy
 *     per-component reset (sentry.ts) — the two writers can never both bill
 *     the same unit.
 *
 * Pure helpers are exported for tests; the internalMutation is the only
 * writer and runs from a cron (crons.ts).
 */
import { internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { reconcileComponents, resolvePlanStandardAmount, unitsOfProperty } from "./planResolution";

// ─── Pure helpers (tested) ──────────────────────────────────────────────────

export interface DemandPeriod {
    /** 'YYYY-MM' period key. */
    key: string;
    /** 'January 2026' — the human label stamped on the demand. */
    label: string;
    /** Inclusive month start (epoch ms). */
    startMs: number;
    /** Exclusive month end (epoch ms). */
    endMs: number;
}

/** The Monthly billing period containing `nowMs`. */
export function monthlyPeriodFor(nowMs: number): DemandPeriod {
    const d = new Date(nowMs);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth(); // 0-based
    const key = `${y}-${String(m + 1).padStart(2, "0")}`;
    const label = `${["January", "February", "March", "April", "May", "June", "July",
        "August", "September", "October", "November", "December"][m]} ${y}`;
    const startMs = Date.UTC(y, m, 1);
    const endMs = Date.UTC(y, m + 1, 1);
    return { key, label, startMs, endMs };
}

/** The per-period dedupe identity for a consolidated demand. */
export function consolidatedDemandKey(firmId: string, unitKey: string, periodKey: string): string {
    return `sc:${firmId}:${unitKey}:${periodKey}`;
}

export interface ConsolidatedDemandSpec {
    firmId: string;
    propertyId: string;
    planId: string;
    planVersion: number;
    unitId: string;
    unitKey: string;
    unitLabel?: string;
    tenantId?: string;
    amount: number;
    components: Array<{ label: string; amount?: number }>;
    period: DemandPeriod;
    nowMs: number;
}

/**
 * Resolve ONE consolidated demand for a unit under an active plan. Refuses
 * (ok: false) when the plan is not a Monthly flat consolidated plan in its
 * window, when the amount is unusable, or when the itemised components do
 * not reconcile to the total — bills must reconcile exactly (§3.1).
 */
export function resolveConsolidatedDemands(
    plan: any,
    property: any,
    nowMs: number,
): { ok: boolean; specs: Array<Omit<ConsolidatedDemandSpec, "firmId" | "nowMs">>; error?: string } {
    if (!plan || !plan.active) return { ok: true, specs: [] };
    if (plan.demandMode !== "consolidated") return { ok: true, specs: [] };
    if (plan.billingFrequency !== "Monthly") return { ok: true, specs: [] };
    const amount = resolvePlanStandardAmount(plan, nowMs);
    if (amount === null) return { ok: true, specs: [] };

    // Reconciliation gate — the SAME pure check the plan editor enforces;
    // applied again at issue time so a corrupted plan can never bill.
    const recon = reconcileComponents(plan.components, amount);
    if (!recon.ok) return { ok: false, specs: [], error: recon.error };

    const propertyId = String(property?._id ?? property?.id ?? "");
    if (!propertyId) return { ok: true, specs: [] };

    const units = unitsOfProperty(property);
    const period = monthlyPeriodFor(nowMs);
    const specs: Array<Omit<ConsolidatedDemandSpec, "firmId" | "nowMs">> = [];
    for (const unit of units) {
        if (!unit.unitId) continue;
        // unitKey — the tenancy-ledger composite identity (same shape the
        // plan editor and the add-on resolver build).
        const unitKey = (property as any)?.units?.length > 0
            ? `${(property as any).id || (property as any)._id}_${unit.unitId}`
            : String(unit.unitId);
        specs.push({
            propertyId,
            planId: String(plan._id),
            planVersion: Number(plan.version ?? 1),
            unitId: unit.unitId,
            unitKey,
            unitLabel: unit.label,
            tenantId: unit.tenantId,
            amount,
            components: Array.isArray(plan.components) ? plan.components : [],
            period,
        });
    }
    return { ok: true, specs };
}

// ─── The writer (cron-driven, idempotent) ───────────────────────────────────

/**
 * Generate consolidated demands for every active Monthly consolidated plan.
 * Idempotent per (firmId, demandKey): a demand already issued for the
 * period is left exactly as it is — its payments, status and snapshot are
 * never rewritten by a later run or a later plan edit.
 */
export const generateConsolidatedDemands = internalMutation({
    args: {},
    handler: async (ctx) => {
        const now = Date.now();
        const period = monthlyPeriodFor(now);
        let created = 0;
        let skippedExisting = 0;
        const refusals: string[] = [];

        const plans = await ctx.db.query("service_charge_plans").take(5000);
        for (const plan of plans as any[]) {
            if (!plan || !plan.active) continue;
            if (plan.demandMode !== "consolidated") continue;
            if (plan.billingFrequency !== "Monthly") continue;
            const amount = resolvePlanStandardAmount(plan, now);
            if (amount === null) continue;

            const recon = reconcileComponents(plan.components, amount);
            if (!recon.ok) {
                refusals.push(`plan ${String(plan._id)} (${plan.name ?? "unnamed"}): ${recon.error}`);
                continue;
            }

            const property: any = await ctx.db.get(plan.propertyId as any);
            if (!property) continue;

            for (const unit of unitsOfProperty(property)) {
                if (!unit.unitId) continue;
                const unitKey = (property as any)?.units?.length > 0
                    ? `${(property as any).id || (property as any)._id}_${unit.unitId}`
                    : String(unit.unitId);
                const demandKey = consolidatedDemandKey(String(plan.firmId), unitKey, period.key);

                const existing = await ctx.db
                    .query("service_charges")
                    .withIndex("by_firm_demand", (q: any) =>
                        q.eq("firmId", String(plan.firmId)).eq("demandKey", demandKey))
                    .first();
                if (existing) {
                    // The period is already demanded — NEVER rewrite it.
                    skippedExisting += 1;
                    continue;
                }

                await ctx.db.insert("service_charges", {
                    firmId: String(plan.firmId),
                    unitId: unit.unitId,
                    tenantId: unit.tenantId ?? undefined,
                    // The consolidated demand is THE standard service charge.
                    category: "Service Charge",
                    amount,
                    cycle: "Monthly",
                    nextDueDate: period.endMs,
                    isDefaulter: false,
                    daysOverdue: 0,
                    serviceChargeStatus: "UNPAID",
                    outstandingBalance: amount,
                    amountPaidThisCycle: 0,
                    // Plan provenance — stamped ONCE at first issue.
                    planId: String(plan._id),
                    snapshotVersion: Number(plan.version ?? 1),
                    componentsSnapshot: Array.isArray(plan.components) ? plan.components : undefined,
                    demandEffectiveFrom: now,
                    // Per-period identity + label.
                    demandKey,
                    billingPeriod: period.label,
                    lastResetAt: undefined,
                });
                created += 1;
            }
        }

        return { created, skippedExisting, refusals };
    },
});

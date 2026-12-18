/**
 * capacity.ts — C-B: SoftGate revival — creation-time capacity enforcement
 * (owner go-ahead 2026-12-18; doc 05 §4 rules bind unchanged).
 *
 * THE RULES (docs/audits/05_capacity_stance_recommendation.md §4):
 *   1. The gate goes on CREATION, the prompt goes BEFORE the wall.
 *   2. Enforce only what is published, publish only what is enforced.
 *   3. Existing records are NEVER touched — nothing is blocked, edited or
 *      locked retroactively; only the creation of the N+1th thing is gated.
 *   4. 80% soft prompts are a CLIENT concern (SoftGateModal); the server is
 *      the wall with structured, translatable errors.
 *
 * Enforced surfaces (exactly the C-B scope):
 *   - VEGA seats       (users)        1 / 5 / unlimited
 *   - VEGA matters     (matters)      10 active on Core, unlimited above
 *   - ATRIUM units     (properties)   included 10/25/100; hard cap 25/70/400;
 *                                     between them: allowed, TRACKED, unbilled
 *   - ATRIUM tenants   (contacts)     15 / 40 / unlimited
 *
 * Trial awareness: every limit resolves through effectiveFirmPlan — a firm
 * trialing Growth gets Growth limits; an expired firm is on Core.
 *
 * Trial grace: `trialExpiredAt` (now a real schema field) starts a 7-day
 * grace window. During grace the SAME published Core caps apply (creation-
 * time only — reading and editing existing records is untouched), but every
 * gate error names the grace and points at choosing a plan, so the lapse is
 * a conversation instead of the old silent revert.
 *
 * Overage counter: units created beyond the included ladder are recorded on
 * firms.overageUnits (recomputed, idempotent) — tracked, NOT billed. This
 * is Stage 1; Stage 2 (invoicing) waits for [D14] Paystack.
 */
import {
  ATRIUM_LIMITS,
  effectiveFirmPlan,
  getTierLimitsForFirm,
} from "./tierLimits";

/** Roles that do NOT consume a staff seat (mirror of FirmSettings' filter). */
const PORTAL_ROLES = new Set(["Client", "Tenant", "External Counsel", "Pending"]);

/** Structured error prefix — the client's SoftGate wiring matches on this. */
export const CAPACITY_LIMIT = "CAPACITY_LIMIT";

export type CapacityCode = "SEATS" | "MATTERS" | "UNITS" | "TENANTS";

/** The 7-day read-only-grace window after trial expiry (doc 05 §4). */
export const TRIAL_GRACE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

function capacityError(code: CapacityCode, message: string): Error {
  return new Error(`${CAPACITY_LIMIT}[${code}] ${message}`);
}

/** Grace state + the shared "choose a plan" suffix for gate messages. */
function trialGraceSuffix(firm: any, now: number): string {
  const expiredAt = typeof firm?.trialExpiredAt === "number" ? firm.trialExpiredAt : null;
  if (!expiredAt) return "";
  const elapsed = now - expiredAt;
  if (elapsed < 0 || elapsed >= TRIAL_GRACE_DAYS * DAY_MS) return "";
  const daysLeft = Math.max(1, Math.ceil((TRIAL_GRACE_DAYS * DAY_MS - elapsed) / DAY_MS));
  return (
    ` Your trial ended — your data is safe and readable. ` +
    `${daysLeft} day${daysLeft === 1 ? "" : "s"} left in the grace window to choose a plan.`
  );
}

/**
 * The unit-walk rule, identical to backfillTenanciesFromUnits: a property
 * row with no embedded units IS one unit (property-as-unit); a row with
 * embedded units contributes exactly units.length.
 */
export function countUnitsAcrossProperties(properties: any[]): number {
  let total = 0;
  for (const p of properties || []) {
    const units: any[] = Array.isArray(p?.units) ? p.units : [];
    total += units.length === 0 ? 1 : units.length;
  }
  return total;
}

async function takeByFirm(ctx: any, table: string, firmId: string, bound = 5000): Promise<any[]> {
  return (await ctx.db
    .query(table)
    .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
    .take(bound)) as any[];
}

async function countStaffUsers(ctx: any, firmId: string): Promise<number> {
  const users = await takeByFirm(ctx, "users", firmId);
  return (users as any[]).filter((u) => !PORTAL_ROLES.has(String(u?.role || ""))).length;
}

async function countActiveMatters(ctx: any, firmId: string): Promise<number> {
  const matters = (await ctx.db
    .query("matters")
    .withIndex("by_status", (q: any) => q.eq("firmId", firmId).eq("status", "Active"))
    .take(5000)) as any[];
  return matters.length;
}

async function countTenantContacts(ctx: any, firmId: string): Promise<number> {
  const contacts = await takeByFirm(ctx, "contacts", firmId);
  return (contacts as any[]).filter((c) => String(c?.category || "") === "Tenant").length;
}

export interface UnitLadder {
  included: number | null; // null = unlimited
  forcedCap: number | null; // null = unlimited
}

/**
 * The published unit ladder for the firm's EFFECTIVE plan (K-3 aware via
 * getTierLimitsForFirm: a unified firm without a Komplete plan gets its
 * plan's depth on the Atrium dimension set; an entitled unified firm is
 * unlimited and never gated).
 */
export function unitLadderFor(firm: any): UnitLadder {
  const plan = effectiveFirmPlan(firm);
  const limits = getTierLimitsForFirm(plan, firm?.product);
  if (limits.maxUnits === null) return { included: null, forcedCap: null };
  const atrium = (ATRIUM_LIMITS as any)[plan] || (ATRIUM_LIMITS as any).Core;
  return {
    included: limits.maxUnits,
    forcedCap: typeof atrium?.forcedUpgradeCap === "number" ? atrium.forcedUpgradeCap : null,
  };
}

/**
 * The one gate every capacity-checked creation path calls. Throws a
 * CAPACITY_LIMIT[code] error when the creation would cross a published cap;
 * recomputes firms.overageUnits after a legitimate overage-unit creation.
 * READ-ONLY for every existing record.
 */
export async function assertCreationAllowed(
  ctx: any,
  firmId: string,
  table: string,
  data: Record<string, any>
): Promise<void> {
  const firm: any = await ctx.db.get(firmId as any).catch(() => null);
  if (!firm) return; // unknown firm → other auth layers already handled it
  const now = Date.now();
  const plan = effectiveFirmPlan(firm);
  const limits = getTierLimitsForFirm(plan, firm.product);
  const grace = trialGraceSuffix(firm, now);

  if (table === "users") {
    const cap = limits.maxUsers;
    if (cap === null) return;
    const staff = await countStaffUsers(ctx, firmId);
    if (staff >= cap) {
      throw capacityError(
        "SEATS",
        `You've reached the ${cap}-seat limit on the ${plan} plan. ` +
          `Existing teammates keep full access — upgrade to add seat ${cap + 1}.${grace}`
      );
    }
    return;
  }

  if (table === "matters") {
    const cap = limits.maxActiveMatters;
    if (cap === null) return;
    const active = await countActiveMatters(ctx, firmId);
    if (active >= cap) {
      throw capacityError(
        "MATTERS",
        `You've reached the ${cap}-active-matter limit on the ${plan} plan. ` +
          `Close or archive a matter to free a slot, or upgrade for unlimited matters.${grace}`
      );
    }
    return;
  }

  if (table === "properties") {
    const ladder = unitLadderFor(firm);
    if (ladder.forcedCap === null) return;
    const properties = await takeByFirm(ctx, "properties", firmId);
    const currentUnits = countUnitsAcrossProperties(properties);
    if (currentUnits >= ladder.forcedCap) {
      throw capacityError(
        "UNITS",
        `You've reached the ${ladder.forcedCap}-unit hard cap on the ${plan} plan ` +
          `(${ladder.included} included, then overage). Every existing unit keeps working — ` +
          `upgrade to continue adding units.${grace}`
      );
    }
    // Tracked, unbilled overage (Stage 1): recompute the counter for the
    // projected state. Idempotent — no increment races, no double counting.
    if (ladder.included !== null) {
      const projected = currentUnits + 1;
      const overage = Math.max(0, projected - ladder.included);
      if (overage !== (firm.overageUnits ?? 0)) {
        await ctx.db.patch(firm._id, { overageUnits: overage });
      }
    }
    return;
  }

  if (table === "contacts" && String(data?.category || "") === "Tenant") {
    const cap = limits.maxActiveTenants;
    if (cap === null) return;
    const tenants = await countTenantContacts(ctx, firmId);
    if (tenants >= cap) {
      throw capacityError(
        "TENANTS",
        `You've reached the ${cap}-tenant limit on the ${plan} plan. ` +
          `Existing residents keep their portals and ledgers — upgrade to add more tenants.${grace}`
      );
    }
    return;
  }
}

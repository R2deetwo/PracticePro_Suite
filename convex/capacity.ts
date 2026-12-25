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
 *   - SENTRY (Phase 2, firms.product === 'sentry' ONLY — tierLimits.SENTRY_LIMITS):
 *     estates (properties) · gates (active gatehouse stations) ·
 *     staffAccounts (non-portal users) · units (roster tenancies).
 *     Codes ESTATES / GATES / STAFF_ACCOUNTS / UNITS. Atrium/Vega/Komplete
 *     firms never read the Sentry table — their branches are byte-identical.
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
  sentryCapacityForPlan,
  type SentryCapacity,
} from "./tierLimits";
// ATRIUM SHORTLET: the single-source catalogue (no import cycle —
// shortletTiers imports nothing from capacity/tierLimits).
import { shortletCapacityFor } from "./shortletTiers";
// S-ARCH-2/3 (Phase 3): the plan blob resolves the tier BEFORE the interim
// effective-plan fallback, and firms holding an active standalone Sentry
// plan (incl. converted Atrium workspaces) route to the Sentry branch.
import {
  sentryActivePlanName,
  sentryPlanIsActive,
} from "./sentryTiers";

/** Roles that do NOT consume a staff seat (mirror of FirmSettings' filter). */
const PORTAL_ROLES = new Set(["Client", "Tenant", "External Counsel", "Pending"]);

/** Structured error prefix — the client's SoftGate wiring matches on this. */
export const CAPACITY_LIMIT = "CAPACITY_LIMIT";

export type CapacityCode =
  | "SEATS" | "MATTERS" | "UNITS" | "TENANTS"
  // Sentry (Phase 2): the standalone organisation's dimension set.
  | "ESTATES" | "GATES" | "STAFF_ACCOUNTS"
  // Atrium Shortlet (ADR-0008 D6): creation-time caps for Shortlet firms.
  | "SHORTLET_LISTINGS";

/** Tables whose CREATION is capacity-gated for standalone Sentry organisations. */
export const SENTRY_CAPACITY_TABLES = ["properties", "tenancies", "gatehouse_accounts", "users"] as const;

/** A standalone Sentry organisation (firms.product === 'sentry'). */
export function isSentryProduct(firm: any): boolean {
  return String(firm?.product ?? "").toLowerCase() === "sentry";
}

/** The Sentry capacity for a firm record, or null when the firm neither is a
 *  standalone Sentry organisation nor holds an active standalone Sentry plan.
 *  Resolution order (S-ARCH-4 completion, Phase 3): an ACTIVE plan blob's
 *  tier first (the entitlement truth — covers converted Atrium workspaces
 *  whose product stayed 'atrium'), then the trial-resolved subscriptionPlan
 *  (covers founder-assigned tiers via activateFirmSubscription), then the
 *  Phase 2 interim defaults for Core/unassigned organisations. */
export function sentryCapacityFor(firm: any): SentryCapacity | null {
  if (!isSentryProduct(firm) && !sentryPlanIsActive(firm)) return null;
  const activePlan = sentryActivePlanName(firm);
  if (activePlan) return sentryCapacityForPlan(activePlan);
  return sentryCapacityForPlan(effectiveFirmPlan(firm));
}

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

async function countSentryActiveUnits(ctx: any, firmId: string): Promise<number> {
  const tenancies = await takeByFirm(ctx, "tenancies", firmId);
  return (tenancies as any[]).filter((t) => String(t?.status || "") === "active").length;
}

async function countSentryActiveStations(ctx: any, firmId: string): Promise<number> {
  const stations: any[] = await ctx.db
    .query("gatehouse_accounts")
    .withIndex("by_firm_status", (q: any) => q.eq("firmId", firmId).eq("status", "active"))
    .take(5000);
  return stations.length;
}

/** Firm lookup that also accepts the legacy custom `id` field (the two-form
 *  lookup the Sentry engine uses — firms.id OR the Convex _id). Used ONLY by
 *  the Sentry branch; the pre-existing branches keep their exact `get` semantics. */
async function resolveFirmLoose(ctx: any, firmId: string): Promise<any | null> {
  const direct = await ctx.db.get(firmId as any).catch(() => null);
  if (direct) return direct;
  try {
    return await ctx.db
      .query("firms")
      .filter((q: any) => q.eq(q.field("id"), firmId))
      .first();
  } catch {
    return null;
  }
}

/**
 * SENTRY (Phase 2; extended Phase 3): the standalone organisation's creation
 * gate. Same rules as every other branch — creation only, structured
 * CAPACITY_LIMIT[code] error, existing records untouched. `additional` is the
 * number of things the caller is about to create (roster imports create many
 * rows in one call). A firm holding an ACTIVE standalone Sentry plan routes
 * here even when its product stayed 'atrium' (the add-on → plan migration,
 * audit §13.4): the plan's tier dimensions then govern its Sentry creations
 * prospectively — existing records are never gated.
 */
async function assertSentryCreationAllowed(
  ctx: any,
  firm: any,
  firmId: string,
  table: string,
  additional: number,
): Promise<void> {
  // S-ARCH-4 completion (Phase 3): resolve the capacity from the active plan
  // tier first, falling back to the interim defaults for Core organisations.
  const limits = sentryCapacityFor(firm) ?? sentryCapacityForPlan(effectiveFirmPlan(firm));
  const grace = trialGraceSuffix(firm, Date.now());
  // The gate counts CREATIONS. `additional` is how many rows the caller is
  // about to create; a roster re-import that matches only existing units
  // passes 0 — nothing is created, so nothing is gated (the cap is never a
  // trap for the records an organisation already holds). A non-finite or
  // negative count is a caller bug and resolves to the safe default: one.
  const floored = Math.floor(Number(additional));
  const adding = Number.isFinite(floored) && floored >= 0 ? floored : 1;
  if (adding === 0) return;

  if (table === "properties") {
    const cap = limits.estates;
    if (cap === null) return;
    const estates = (await takeByFirm(ctx, "properties", firmId)).length;
    if (estates + adding > cap) {
      throw capacityError(
        "ESTATES",
        `This Sentry organisation holds ${estates} of its ${cap} facilities. ` +
          `Every existing facility keeps working — only the next one is paused until capacity is added.${grace}`,
      );
    }
    return;
  }

  if (table === "gatehouse_accounts") {
    const cap = limits.gates;
    if (cap === null) return;
    const gates = await countSentryActiveStations(ctx, firmId);
    if (gates + adding > cap) {
      throw capacityError(
        "GATES",
        `This Sentry organisation has ${gates} of its ${cap} gate stations (access points) active. ` +
          `Existing gates keep working — revoke a station to free a slot, or add capacity for another gate.${grace}`,
      );
    }
    return;
  }

  if (table === "users") {
    const cap = limits.staffAccounts;
    if (cap === null) return;
    const staff = await countStaffUsers(ctx, firmId);
    if (staff + adding > cap) {
      throw capacityError(
        "STAFF_ACCOUNTS",
        `This Sentry organisation has ${staff} of its ${cap} staff accounts. ` +
          `Existing accounts keep full access — only the next one is paused until capacity is added.${grace}`,
      );
    }
    return;
  }

  if (table === "tenancies") {
    const cap = limits.units;
    if (cap === null) return;
    const units = await countSentryActiveUnits(ctx, firmId);
    if (units + adding > cap) {
      throw capacityError(
        "UNITS",
        `This Sentry organisation manages ${units} of its ${cap} units. ` +
          `Existing units and their passes keep working — only new units are paused until capacity is added.${grace}`,
      );
    }
    return;
  }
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
 *
 * `additional` (default 1) is how many records the caller is about to create
 * in this operation — a roster import of N rows passes N. Existing callers
 * are unchanged (they create one record per call).
 *
 * SENTRY (Phase 2 + 3): for firms.product === 'sentry' — or any firm holding
 * an ACTIVE standalone Sentry plan blob (the add-on → plan migration, audit
 * §13.4) — the four Sentry tables route to assertSentryCreationAllowed
 * (codes ESTATES / GATES / STAFF_ACCOUNTS / UNITS). Other firms never reach
 * that branch — the Atrium/Vega/Komplete behaviour below is byte-identical.
 */
export async function assertCreationAllowed(
  ctx: any,
  firmId: string,
  table: string,
  data: Record<string, any>,
  additional = 1,
): Promise<void> {
  // ATRIUM SHORTLET (ADR-0008 D6): Shortlet firms gate LISTING creation with
  // the shortletTiers catalogue. Shortlet firms never read the Atrium ladder.
  if (table === "shortlet_listings") {
    const firm: any = await ctx.db.get(firmId as any).catch(() => null);
    if (!firm || String(firm.product ?? "") !== "shortlet") return;
    const cap = shortletCapacityFor(effectiveFirmPlan(firm));
    if (cap.listings === null) return;
    const current = await takeByFirm(ctx, "shortlet_listings", firmId);
    const active = (current as any[]).filter((l: any) => l.status !== "suspended").length;
    if (active + additional > cap.listings) {
      throw capacityError(
        "SHORTLET_LISTINGS",
        `You've reached the ${cap.listings}-listing limit of your Atrium Shortlet plan. ` +
          `Existing listings keep working — upgrade to add more.`
      );
    }
    return;
  }
  if ((SENTRY_CAPACITY_TABLES as readonly string[]).includes(table)) {
    const sentryFirm = await resolveFirmLoose(ctx, firmId);
    if (sentryFirm && (isSentryProduct(sentryFirm) || sentryPlanIsActive(sentryFirm))) {
      await assertSentryCreationAllowed(ctx, sentryFirm, firmId, table, additional);
      return;
    }
  }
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

/**
 * S-ARCH-4 visibility (Phase 3): the four Sentry creation dimensions' CURRENT
 * counts — the same numbers the creation gate compares against the tier caps.
 * Read-only; used by sentryPlanBilling.getSentryPlanUsage so the organisation
 * can see what it consumes vs its plan (audit §14-PH3 "usage visibility").
 * Exported from the capacity module so the counters can never drift apart
 * from the gate that enforces them.
 */
export async function collectSentryUsageCounts(
  ctx: any,
  firmId: string,
): Promise<{ estates: number; gates: number; staffAccounts: number; units: number }> {
  const [estates, gates, staffAccounts, units] = await Promise.all([
    (async () => (await takeByFirm(ctx, "properties", firmId)).length)(),
    countSentryActiveStations(ctx, firmId),
    countStaffUsers(ctx, firmId),
    countSentryActiveUnits(ctx, firmId),
  ]);
  return { estates, gates, staffAccounts, units };
}

/**
 * capacityGate.ts — C-B client brain (owner go 2026-12-18): the SoftGate
 * revival's client half. The server (convex/capacity.ts) is THE wall;
 * this module gives the UI the same truth earlier:
 *
 *   - where the firm stands against each published allowance
 *     (seats / active matters / the ATRIUM unit ladder / tenants),
 *   - the 80% soft-prompt moment (doc 05 §4: "the prompt goes BEFORE the
 *     wall") — once per session per dimension,
 *   - the upgrade target plan + real prices for SoftGateModal,
 *   - parsing the server's structured `CAPACITY_LIMIT[code]` errors into
 *     the same gate shape so a hard block and a soft prompt render alike.
 *
 * Plan resolution mirrors the server's K-3 rule (convex/tierLimits.ts):
 * a unified product WITHOUT a Komplete/Enterprise plan gets its plan's
 * depth on the VEGA and ATRIUM dimension sets; an entitled unified firm
 * is unlimited and never gated. Trial-aware: trialPlan wins while
 * trialEndsAt is in the future.
 */
import {
  ATRIUM_TIERS,
  KOMPLETE_TIER,
  UNIFIED_TIERS,
  VEGA_TIERS,
  type TierDef,
  type TierId,
} from '../constants/tiers';

export type CapacityCode = 'SEATS' | 'MATTERS' | 'UNITS' | 'TENANTS';

/** Plan ids as they occur on the firm record — TierId plus the unified tier. */
export type ClientPlanId = TierId | 'Komplete';

export type CapacityStatus = 'ok' | 'soft' | 'overage' | 'blocked';

/** The server's structured marker — convex/capacity.ts throws this shape. */
export const CAPACITY_LIMIT = 'CAPACITY_LIMIT';

export function parseCapacityCode(message: unknown): CapacityCode | null {
  const m = typeof message === 'string' ? message : '';
  const match = m.match(new RegExp(`${CAPACITY_LIMIT}\\[(SEATS|MATTERS|UNITS|TENANTS)\\]`));
  return (match?.[1] as CapacityCode) || null;
}

/** The 7-day read-only grace window after trial expiry (doc 05 §4). */
export const TRIAL_GRACE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface FirmPlanShape {
  subscriptionPlan?: string | null;
  trialPlan?: string | null;
  trialEndsAt?: number | null;
  trialExpiredAt?: number | null;
  product?: string | null;
}

/** Trial-aware effective plan — the client mirror of effectiveFirmPlan. */
export function effectiveClientPlan(firm: FirmPlanShape, now = Date.now()): ClientPlanId {
  const trialing = !!(firm?.trialPlan && firm.trialEndsAt && firm.trialEndsAt > now);
  const plan = (trialing ? firm.trialPlan : firm.subscriptionPlan) || 'Core';
  return plan as ClientPlanId;
}

/** The unified firm is entitled (Komplete/Enterprise plan) — unlimited. */
function isUnifiedEntitled(plan: ClientPlanId): boolean {
  return plan === 'Komplete' || plan === 'Enterprise';
}

export interface CapacityLimits {
  maxUsers: number | null;
  maxUnits: number | null;
  maxActiveTenants: number | null;
  maxActiveMatters: number | null;
}

/** K-3 client mirror of getTierLimitsForFirm (convex/tierLimits.ts). */
export function resolveCapacityLimits(firm: FirmPlanShape, now = Date.now()): CapacityLimits {
  const plan = effectiveClientPlan(firm, now);
  const unified = firm?.product === 'unified' || firm?.product === 'komplete';
  if (unified && isUnifiedEntitled(plan)) {
    const t = plan === 'Komplete' ? KOMPLETE_TIER : UNIFIED_TIERS[plan];
    return {
      maxUsers: t?.maxUsers ?? null,
      maxUnits: t?.maxUnits ?? null,
      maxActiveTenants: t?.maxActiveTenants ?? null,
      maxActiveMatters: t?.maxActiveMatters ?? null,
    };
  }
  if (unified) {
    // K-3: plan-depth on BOTH dimension sets. (plan cannot be 'Komplete'
    // here — the entitled branch above handled it.)
    const p = plan as TierId;
    const vega = VEGA_TIERS[p] || VEGA_TIERS.Core;
    const atrium = ATRIUM_TIERS[p] || ATRIUM_TIERS.Core;
    return {
      maxUsers: vega.maxUsers,
      maxUnits: atrium.maxUnits,
      maxActiveTenants: atrium.maxActiveTenants,
      maxActiveMatters: vega.maxActiveMatters,
    };
  }
  const vega = VEGA_TIERS[plan as TierId] || VEGA_TIERS.Core;
  const atrium = ATRIUM_TIERS[plan as TierId] || ATRIUM_TIERS.Core;
  const legalCapable = firm?.product !== 'property' && firm?.product !== 'atrium';
  return {
    maxUsers: vega.maxUsers,
    maxActiveMatters: legalCapable ? vega.maxActiveMatters : null,
    maxUnits: atrium.maxUnits,
    maxActiveTenants: atrium.maxActiveTenants,
  };
}

/** The ATRIUM ladder: included units + the hard forcedUpgradeCap. */
export function unitLadderForClient(firm: FirmPlanShape, now = Date.now()): { included: number | null; forcedCap: number | null } {
  const plan = effectiveClientPlan(firm, now);
  const limits = resolveCapacityLimits(firm, now);
  if (limits.maxUnits === null) return { included: null, forcedCap: null };
  const atrium = ATRIUM_TIERS[plan as TierId] || ATRIUM_TIERS.Core;
  return { included: limits.maxUnits, forcedCap: atrium.forcedUpgradeCap ?? null };
}

/**
 * Trial grace state: `trialExpiredAt` set and within the 7-day window.
 * The firm is readable everywhere; creation gates speak in grace language.
 */
export function trialGraceState(firm: FirmPlanShape, now = Date.now()): { active: boolean; daysLeft: number } {
  const expiredAt = typeof firm?.trialExpiredAt === 'number' ? firm.trialExpiredAt : null;
  if (!expiredAt) return { active: false, daysLeft: 0 };
  const elapsed = now - expiredAt;
  if (elapsed < 0 || elapsed >= TRIAL_GRACE_DAYS * DAY_MS) return { active: false, daysLeft: 0 };
  return {
    active: true,
    daysLeft: Math.max(1, Math.ceil((TRIAL_GRACE_DAYS * DAY_MS - elapsed) / DAY_MS)),
  };
}

export interface UpgradeTarget {
  plan: string;
  monthlyPrice: number;
  annualPrice: number;
  annualOnly?: boolean;
  featureUnlocked: string;
}

const fmtFeature = (t: TierDef, dimension: CapacityCode): string => {
  switch (dimension) {
    case 'SEATS':
      return t.maxUsers === null ? 'unlimited seats' : `up to ${t.maxUsers} seats`;
    case 'MATTERS':
      return 'unlimited active matters';
    case 'UNITS':
      return t.maxUnits === null
        ? 'unlimited managed units'
        : `up to ${t.maxUnits} included units${t.overageRate ? ` (+₦${t.overageRate}/unit/month beyond)` : ''}`;
    case 'TENANTS':
      return t.maxActiveTenants === null ? 'unlimited tenants' : `up to ${t.maxActiveTenants} tenants`;
  }
};

/** The smallest plan above the current one on this dimension (real prices). */
export function upgradeTargetFor(firm: FirmPlanShape, dimension: CapacityCode, now = Date.now()): UpgradeTarget | null {
  const plan = effectiveClientPlan(firm, now);
  const unified = firm?.product === 'unified' || firm?.product === 'komplete';
  if (unified && isUnifiedEntitled(plan)) return null; // nothing higher exists
  if (unified) {
    const t = KOMPLETE_TIER;
    return {
      plan: 'Komplete',
      monthlyPrice: t.monthlyPrice ?? t.annualPrice ?? 0,
      annualPrice: t.annualPrice ?? 0,
      annualOnly: t.monthlyPrice === null,
      featureUnlocked: 'unlimited seats, matters, units and tenants across legal and property',
    };
  }
  const ladder: TierId[] = firm?.product === 'property' || firm?.product === 'atrium'
    ? ['Core', 'Growth', 'Pro', 'Enterprise']
    : ['Core', 'Growth', 'Pro', 'Enterprise'];
  const tiers = firm?.product === 'property' || firm?.product === 'atrium' ? ATRIUM_TIERS : VEGA_TIERS;
  const idx = ladder.indexOf(plan as TierId);
  const nextId = idx === -1 ? 'Growth' : ladder[Math.min(idx + 1, ladder.length - 1)];
  const t = tiers[nextId] || tiers.Pro;
  if (!t) return null;
  return {
    plan: String(t.label || nextId),
    monthlyPrice: t.monthlyPrice ?? t.annualPrice ?? 0,
    annualPrice: t.annualPrice ?? 0,
    annualOnly: t.monthlyPrice === null,
    featureUnlocked: fmtFeature(t, dimension),
  };
}

export interface CapacityView {
  code: CapacityCode;
  /** Current count (for UNITS: units including the one about to be added). */
  count: number;
  cap: number | null;
  /** UNITS only: the plan's included ladder (null = unlimited). */
  included?: number | null;
  /** count / cap, 0..1 (null cap → 0). */
  percent: number;
  status: CapacityStatus;
  trigger: string;
  target: UpgradeTarget | null;
  grace: { active: boolean; daysLeft: number };
}

const STATUS_AT_SOFT = 0.8;

function plainStatus(count: number, cap: number | null): CapacityStatus {
  if (cap === null) return 'ok';
  if (count >= cap) return 'blocked';
  if (cap > 0 && count / cap >= STATUS_AT_SOFT) return 'soft';
  return 'ok';
}

export function seatCapacity(firm: FirmPlanShape, staffCount: number, now = Date.now()): CapacityView {
  const cap = resolveCapacityLimits(firm, now).maxUsers;
  const target = upgradeTargetFor(firm, 'SEATS', now);
  const status = plainStatus(staffCount, cap);
  const grace = trialGraceState(firm, now);
  return {
    code: 'SEATS',
    count: staffCount,
    cap,
    percent: cap ? Math.min(1, staffCount / cap) : 0,
    status,
    trigger:
      status === 'blocked'
        ? `You've reached the ${cap}-seat limit on your current plan.`
        : `${staffCount} of ${cap} seats in use — approaching your plan's limit.`,
    target,
    grace,
  };
}

export function matterCapacity(firm: FirmPlanShape, activeMatters: number, now = Date.now()): CapacityView {
  const cap = resolveCapacityLimits(firm, now).maxActiveMatters;
  const target = upgradeTargetFor(firm, 'MATTERS', now);
  const status = plainStatus(activeMatters, cap);
  const grace = trialGraceState(firm, now);
  return {
    code: 'MATTERS',
    count: activeMatters,
    cap,
    percent: cap ? Math.min(1, activeMatters / cap) : 0,
    status,
    trigger:
      status === 'blocked'
        ? `You've reached the ${cap}-active-matter limit on your current plan.`
        : `${activeMatters} of ${cap} active matters — approaching your plan's limit.`,
    target,
    grace,
  };
}

export function tenantCapacity(firm: FirmPlanShape, tenantCount: number, now = Date.now()): CapacityView {
  const cap = resolveCapacityLimits(firm, now).maxActiveTenants;
  const target = upgradeTargetFor(firm, 'TENANTS', now);
  const status = plainStatus(tenantCount, cap);
  const grace = trialGraceState(firm, now);
  return {
    code: 'TENANTS',
    count: tenantCount,
    cap,
    percent: cap ? Math.min(1, tenantCount / cap) : 0,
    status,
    trigger:
      status === 'blocked'
        ? `You've reached the ${cap}-tenant limit on your current plan.`
        : `${tenantCount} of ${cap} tenants — approaching your plan's limit.`,
    target,
    grace,
  };
}

/**
 * The unit ladder view. `currentUnits` is the firm's units BEFORE the
 * creation being considered; the view projects count+1 (the thing the user
 * is about to do). Between the included ladder and the forcedUpgradeCap the
 * status is 'overage' — allowed, TRACKED, unbilled (Stage 1).
 */
export function unitCapacity(firm: FirmPlanShape, currentUnits: number, now = Date.now()): CapacityView {
  const ladder = unitLadderForClient(firm, now);
  const target = upgradeTargetFor(firm, 'UNITS', now);
  const grace = trialGraceState(firm, now);
  const projected = currentUnits + 1;
  const cap = ladder.forcedCap;
  let status: CapacityStatus = 'ok';
  if (cap !== null && currentUnits >= cap) status = 'blocked';
  else if (ladder.included !== null && projected > ladder.included) status = 'overage';
  else if (ladder.included !== null && projected / ladder.included >= STATUS_AT_SOFT) status = 'soft';
  const trigger =
    status === 'blocked'
      ? `You've reached the ${cap}-unit hard cap on your current plan (${ladder.included} included, then overage).`
      : status === 'overage'
        ? `Unit ${projected} is beyond your ${ladder.included} included units — it is allowed and tracked; your plan hard-stops at ${cap}.`
        : `Unit ${projected} of ${ladder.included} included — approaching your plan's ladder.`;
  return {
    code: 'UNITS',
    count: projected,
    cap,
    included: ladder.included,
    percent: cap ? Math.min(1, projected / cap) : 0,
    status,
    trigger,
    target,
    grace,
  };
}

/**
 * The grace sentence appended to hard-block toasts when the trial has
 * lapsed (mirrors the server's suffix — client toasts for pre-checked
 * blocks use it too, so both walls speak the same language).
 */
export function graceSentence(firm: FirmPlanShape, now = Date.now()): string {
  const { active, daysLeft } = trialGraceState(firm, now);
  if (!active) return '';
  return ` Your trial ended — your data is safe and readable. ${daysLeft} day${daysLeft === 1 ? '' : 's'} left in the grace window to choose a plan.`;
}

/**
 * Client mirror of the server's unit-walk rule (convex/capacity.ts
 * countUnitsAcrossProperties, which mirrors backfillTenanciesFromUnits):
 * a property row with no embedded units IS one unit; a row with embedded
 * units contributes exactly units.length.
 */
export function countFirmUnitsClient(properties: unknown): number {
  const list = Array.isArray(properties) ? properties : [];
  let total = 0;
  for (const p of list as any[]) {
    const units: any[] = Array.isArray(p?.units) ? p.units : [];
    total += units.length === 0 ? 1 : units.length;
  }
  return total;
}

// ─── Session-once soft prompts ─────────────────────────────────────────
// The 80% prompt fires ONCE per session per dimension — a heads-up, not a
// nag. Closing SoftGateModal ("Not now") lets the user continue working;
// the prompt does not re-fire until the next session.
const softPromptShown = new Set<CapacityCode>();

export function shouldShowSoftPrompt(code: CapacityCode): boolean {
  if (softPromptShown.has(code)) return false;
  softPromptShown.add(code);
  return true;
}

export function resetSoftPromptsForTests(): void {
  softPromptShown.clear();
}

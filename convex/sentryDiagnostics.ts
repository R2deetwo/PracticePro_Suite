/**
 * sentryDiagnostics.ts — internal ops diagnostics for STANDALONE SENTRY
 * provisioning (2026-12-24 "VMS not available on this workspace" repair).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * INTERNAL ONLY (internalQuery — never callable from the client bundle;
 * runs via the Convex dashboard function runner or the deploy-key CLI):
 *
 *   npx convex run sentryDiagnostics:standaloneSentryProvisioningState \
 *     '{"firmId":"<id>"}' [--prod]
 *
 * Returns the ONE authoritative read of a standalone Sentry organisation:
 * the canonical product, the VMS product-mode classification (what
 * getVmsAccessState reports), the capability flag, the trial/plan window
 * (server time), and the entitlement snapshot — the exact facts the
 * 2026-12-24 incident turned on. Read-only; it patches nothing, so it is
 * safe to run against any production organisation at any time.
 */
import { internalQuery } from "./_generated/server";
import { v } from "convex/values";
import {
  resolveVmsEntitlementSource,
  vmsEntitlementSnapshotOf,
  isStandaloneSentryProduct,
  VMS_PERIOD_GRACE_MS,
} from "./visitorManagement";
import { sentryPlanStateOf } from "./sentryTiers";

export const standaloneSentryProvisioningState = internalQuery({
  args: { firmId: v.string() },
  handler: async (ctx, args) => {
    const firm: any = await ctx.db.get(args.firmId as any);
    if (!firm) return { found: false as const };

    const now = Date.now();
    const product = String(firm.product || '').toLowerCase().trim();
    // Mirror myFunctions.vmsProductMode EXACTLY (keep in sync — the repair
    // that re-classified 'sentry' lives there; this diagnostic exists to
    // prove the classification from production data).
    const productMode =
      product === 'property' || product === 'atrium' ? 'property'
      : product === 'unified' || product === 'komplete' ? 'unified'
      : product === 'sentry' ? 'sentry'
      : 'legal';

    const vmsAddon = (firm.subscriptionAddons as any)?.vms ?? null;
    const trialEndsAt = typeof vmsAddon?.trialEndsAt === 'number' ? vmsAddon.trialEndsAt : null;
    const trialStartsAt = typeof vmsAddon?.trialStartsAt === 'number' ? vmsAddon.trialStartsAt : null;
    const planState = sentryPlanStateOf(firm, now);

    return {
      found: true as const,
      firmId: args.firmId,
      name: firm.name ?? null,
      product,
      standaloneSentry: isStandaloneSentryProduct(firm),
      // The classification getVmsAccessState reports (the 2026-12-24 defect:
      // 'sentry' firms previously resolved 'legal' here).
      productMode,
      vmsEnabled: firm.vmsEnabled === true,
      entitlementSource: resolveVmsEntitlementSource(firm, now),
      entitlementSnapshot: vmsEntitlementSnapshotOf(firm, now),
      trial: vmsAddon
        ? {
            status: String(vmsAddon.status ?? 'none'),
            source: vmsAddon.source ?? null,
            trialStartsAt,
            trialEndsAt,
            trialWindowMs: trialStartsAt && trialEndsAt ? trialEndsAt - trialStartsAt : null,
            daysRemaining: trialEndsAt ? Math.max(0, Math.ceil((trialEndsAt - now) / (24 * 60 * 60 * 1000))) : null,
            trialActive: vmsAddon.status === 'trial' && trialEndsAt !== null && trialEndsAt >= now,
            boundaryRule: 'entitled while now <= trialEndsAt (expiry is the instant AFTER trialEndsAt)',
          }
        : null,
      plan: planState.activePlan
        ? {
            name: planState.activePlan,
            status: planState.status,
            permanent: planState.permanent,
            lapsed: planState.lapsed,
            inGrace: planState.inGrace,
            periodEndsAt: planState.periodEndsAt,
            graceMs: VMS_PERIOD_GRACE_MS,
          }
        : null,
      trialPlanFields: {
        subscriptionPlan: firm.subscriptionPlan ?? null,
        trialPlan: firm.trialPlan ?? null,
        trialStartsAt: typeof firm.trialStartsAt === 'number' ? firm.trialStartsAt : null,
        trialEndsAt: typeof firm.trialEndsAt === 'number' ? firm.trialEndsAt : null,
        adminStatus: firm.adminStatus ?? null,
      },
      checkedAt: now,
    };
  },
});

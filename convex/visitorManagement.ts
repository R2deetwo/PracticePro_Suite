/**
 * Visitor Management System (VMS)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Gated-estate visitor access tokens. Residents generate 6-digit codes
 * for their visitors; gatekeepers verify at the gate.
 *
 * TWO DELIVERY MODES:
 *   1. client_share — resident shares via their own WhatsApp (wa.me deep link)
 *   2. portal_api   — backend sends WhatsApp via Chakra API gateway
 *
 * TOKEN SECURITY:
 *   6-digit codes are generated using crypto.getRandomValues for
 *   cryptographic randomness. Collision check: no two active tokens
 *   in the same estate can share the same code. If a collision is
 *   detected, a new code is generated (max 10 retries).
 *
 * GRACE PERIOD:
 *   Configurable buffer (default 30 min) allows entry slightly before
 *   or after the rigid expiry window. The verify endpoint accepts
 *   codes within [visitDate - grace, expiresAt + grace].
 *
 * OFFLINE FALLBACK:
 *   The gatekeeper UI caches the last 100 verified tokens in
 *   localStorage. If the network is down, the gatekeeper can still
 *   verify against the cache (with a warning that it's offline mode).
 *
 * PASS AUTHORS (Sentry standalone productisation Phase 2):
 *   Resident — generateVisitorToken (the tenant-portal path, unchanged).
 *   Estate admin — issueVisitorPass (pre-authorisation for a directory host).
 *   Gate operator — recordWalkInVisitor (the walk-in flow, when the estate
 *   allows it). All three mint through ONE core (mintVisitorPass) into ONE
 *   table and verify through ONE state machine below.
 */

import { mutation, query, internalMutation, internalQuery, internalAction } from "./_generated/server";
import { v } from "convex/values";
import { resolveCaller } from "./callerAuth";
import { createUnreadNotification } from "./notificationCounters";
import { api, internal } from "./_generated/api";
import { paddedDigitCode, codeFromCharset } from "./secureRandom";
import { checkRateLimit } from "./securityHelpers";
import { requireFirmUser } from "./authHelpers";
import { normaliseNgPhone } from "./ngPhone";
import {
  propertyHasActiveStations,
  resolveStationSession,
  touchStationSession,
} from "./gatehouseAccounts";
import {
  recordSecurityEvent,
  resolvePortalSession,
  touchPortalSession,
  getSentryEstateSettingsRow,
  type ResolvedPortalSession,
} from "./sentryPortalCore";
// SENTRY EXTERNAL SYNC (standalone plan Phase 1): the outbound gate-event
// webhook payload builder (pure) — dispatched from check-in/check-out.
import { buildGateEventPayload } from "./sentryExternalSync";
// S-ARCH-2/3 (Phase 3): the plan catalogue + the plan blob resolver. The
// entitlement gate gains the PLAN arm (standalone plan outranks the add-on
// blob, trial and founder-permanent rows) and the tier feature flags
// (walk-ins, webhooks, retention, reusable-pass policy) enforce here.
import {
  sentryPlanStateOf,
  sentryPlanIsActive,
  sentryTierForPlan,
  SENTRY_PLAN_GRACE_MS,
  type SentryTierDef,
} from "./sentryTiers";

// ─── ROUND SENTRY 4: passRef (non-guessable pass identifier) ──────────────
// 12 chars from an ambiguity-free 31-symbol alphabet (no I/L/O/0/1) drawn
// via the crypto-secure rejection-sampling helpers (secureRandom). ~59.5
// bits of entropy — enumeration is not a practical attack. The 6-digit PIN
// stays for fast typing; the passRef is the machine-verifiable identifier
// (links/QR/audit joins) and never doubles as the PIN.
const PASSREF_CHARSET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // 23 letters + 8 digits
const PASSREF_LENGTH = 12;
function generatePassRef(): string {
  return codeFromCharset(PASSREF_CHARSET, PASSREF_LENGTH);
}

// ─── TASK 94 (2026-11-25): GATEHOUSE STATION ACCESS GUARD ────────────────
// Once a property has ≥1 ACTIVE gatehouse station (provisioned by the
// estate admin), every gate endpoint below requires a valid station
// session token. Before any station exists, the endpoint keeps the legacy
// anonymous behaviour (firms that never provisioned see no change).
// A station session can ONLY reach this verification surface — the token
// is accepted nowhere else in the platform.
const GATEHOUSE_LOCKED_ERROR =
  "GATEHOUSE_SESSION_REQUIRED: This estate's gate terminal is locked. Log in with your station PIN (your estate admin has it).";

/** Query-safe check (no write): 'legacy' | 'station' | 'portal'. Throws the
 *  lock error when the property is station-locked and NEITHER a station
 *  session NOR a /sentry portal session (Chunk 5.2: either proof opens the
 *  gate — the portal session carries its own estate scope + shift binding)
 *  could be resolved. */
async function gatehouseAccessState(
  ctx: any,
  propertyId: string,
  stationToken?: string,
  portalToken?: string | null,
): Promise<"legacy" | "station" | "portal"> {
  if (!(await propertyHasActiveStations(ctx, propertyId))) return "legacy";
  const station = await resolveStationSession(ctx, propertyId, stationToken);
  if (station) return "station";
  const portal = await resolvePortalSession(ctx, portalToken || undefined);
  if (portal && String(portal.propertyId) === String(propertyId)) return "portal";
  throw new Error(GATEHOUSE_LOCKED_ERROR);
}

/** Mutation guard — throws when the property is station-locked and neither
 *  a station session nor a scoped /sentry portal session was resolved. */
async function requireGatehouseAccess(
  ctx: any,
  propertyId: string,
  stationToken?: string,
  portalToken?: string | null,
): Promise<"legacy" | "station" | "portal" | null> {
  if (!(await propertyHasActiveStations(ctx, propertyId))) return null;
  const station = await resolveStationSession(ctx, propertyId, stationToken);
  if (station) {
    await touchStationSession(ctx, stationToken);
    return "station";
  }
  const portal = await resolvePortalSession(ctx, portalToken || undefined);
  if (portal && String(portal.propertyId) === String(propertyId)) {
    await touchPortalSession(ctx, portalToken || undefined);
    return "portal";
  }
  throw new Error(GATEHOUSE_LOCKED_ERROR);
}

// ─── TASK 94: the canonical VMS add-on billing gate ──────────────────────
// ─── 2026-11-27 RESTRUCTURE: capability + billing, enforced on EVERY VMS
// query/mutation in this module (the owner's entitlement-gating brief).
//
// The gate is TWO layers, both server-side — never a plan-name check in a
// UI component:
//   1. PRODUCT SCOPE — Vega (legal-only) workspaces can never hold VMS.
//   2. CAPABILITY — firms.vmsEnabled === true, granted ONLY by founder
//      approval (decideVmsAccessRequest in myFunctions.ts) or by the
//      one-off entitlement backfill (migrations.backfillVmsEntitlementFlags)
//      that grandfathered firms already holding an active/trial add-on
//      at cutover. Absent flag = not enabled. The platform founder's own
//      firm keeps its historic bypass (dogfooding/testing path).
//   3. BILLING — the separately-purchased add-on
//      (firm.subscriptionAddons.vms) per the owner rule 2026-11-22: every
//      plan, Komplete and Enterprise included. (Same rules as the former
//      inline gate in generateVisitorToken — TASK 94 extracted it, this
//      restructure adds the capability layer above it.)

/** Resolves a firm by its custom `id` field, falling back to a raw Convex
 *  _id (the established two-form lookup across this module's callers). */
export async function resolveVmsFirm(ctx: any, firmId: string): Promise<any | null> {
  let firm: any = await ctx.db
    .query("firms")
    .filter((q: any) => q.eq(q.field("id"), firmId))
    .first();
  if (!firm) {
    try { firm = await ctx.db.get(firmId as any); } catch { /* not a valid Convex id */ }
  }
  return firm || null;
}

/** The platform founder's own firm — pre-dates the capability flags
 *  (testing + dogfooding path); deliberately preserved.
 *  H-8 FIX (Sentry Access, 2026-12-20): the user-controlled
 *  `firm.name.includes("practicepro")` heuristic is GONE — a customer
 *  naming their firm "PracticePro Estates Ltd" could bypass BOTH the
 *  capability gate and the paid add-on gate. Only server-trusted anchors
 *  remain: the firm's registered e-mail domain / exact address, and the
 *  reserved firm id. */
function isFounderFirm(firm: any): boolean {
  const founderEmail = (firm.email || '').toLowerCase();
  // 2026-12-23: the @practicepro.ng endsWith clause was REMOVED — that domain
  // is REJECTED (non-existent, NXDOMAIN) and must not trigger operational
  // configuration (and could be registered by a third party).
  return founderEmail === 'practiceprosystems@gmail.com'
    || firm.id === 'practicepro';
}

/** VEGA WORKSPACES — VMS is not applicable to legal-only products.
 *  STANDALONE SENTRY note (2026-12-24 repair): 'sentry' is the standalone
 *  Sentry Access organisation's OWN product — it is NOT legal-only and must
 *  never resolve into this predicate (the 2026-12-24 incident had the
 *  classification layer, not this predicate, map 'sentry' onto the Vega
 *  bucket). The Vega/VEGA boundary itself is preserved untouched. */
function isLegalOnlyProduct(firm: any): boolean {
  const product = String(firm.product || '').toLowerCase().trim();
  return product === 'legal' || product === 'vega';
}

/** True for a STANDALONE Sentry Access organisation (product 'sentry') —
 *  the 2026-12-24 entitlement-brief Case A. Its trial/plan entitles on its
 *  own; ATRIUM add-on copy never applies to it. Exported PURE for the
 *  standalone-entitlement tests and the diagnostics query. */
export function isStandaloneSentryProduct(firm: any): boolean {
  return String(firm?.product || '').toLowerCase().trim() === 'sentry';
}

/** Core entitlement check. `allowWrites` MUST be false from Convex QUERIES
 *  (queries cannot patch the trial-expiry transition; the mutation paths
 *  perform it). Throwing surfaces the code to the client, which maps each
 *  prefix to its tailored UI screen (VMS_NOT_AVAILABLE / VMS_NOT_ENABLED /
 *  VMS_ADDON_REQUIRED / VMS_TRIAL_EXPIRED / VMS_SUBSCRIPTION_EXPIRED).
 *
 *  S-ARCH-3 PRECEDENCE (Phase 3, founder-ruled): after the product +
 *  capability layers, the arms resolve IN ORDER —
 *      standalone plan  >  ₦7,500 add-on blob  >  trial  >  founder-permanent
 *  An organisation holding an ACTIVE standalone Sentry plan is entitled
 *  through the PLAN arm and never reaches the add-on/trial arms (its trial
 *  or superseded add-on blob cannot lapse its access) — and the purchase
 *  guards in myFunctions/sentryPlanBilling refuse the reverse purchase so
 *  an Atrium customer is never double-charged. The plan arm's expiry rides
 *  the SAME lazy-write machinery as the add-on arms: a period that lapsed
 *  beyond the grace window is flipped to 'expired' in-place (mutations
 *  only) and refuses with VMS_SUBSCRIPTION_EXPIRED. */
async function assertVmsEntitlementCore(
  ctx: any,
  firmId: string,
  allowWrites: boolean,
): Promise<void> {
  const firm = await resolveVmsFirm(ctx, firmId);
  if (!firm) return; // no firm record to enforce against — caller-level auth still applies

  // 1. PRODUCT SCOPE — Vega never holds VMS (Forbidden, not paywall).
  //    STANDALONE SENTRY (2026-12-24): a standalone Sentry organisation is
  //    its own product — isLegalOnlyProduct does NOT match it, so the Vega
  //    Forbidden card can never render for a legitimate Sentry org.
  if (isLegalOnlyProduct(firm)) {
    throw new Error(
      "VMS_NOT_AVAILABLE: VMS (SentryPass) is not available on Vega legal workspaces. It is an Atrium estate-operations add-on."
    );
  }

  // 2. CAPABILITY GATE — founder approval flag on the workspace record.
  //    STANDALONE SENTRY (2026-12-24): the capability was granted
  //    automatically at org creation (S-DEC-4); a standalone org without it
  //    gets SENTRY copy, never the Atrium request-access message.
  if (firm.vmsEnabled !== true && !isFounderFirm(firm)) {
    throw new Error(
      isStandaloneSentryProduct(firm)
        ? "VMS_NOT_ENABLED: This Sentry organisation's Sentry capability is not active. Contact support or subscribe from Sentry admin → Plans & billing."
        : "VMS_NOT_ENABLED: VMS (SentryPass) is not enabled for this workspace. A firm admin can request access under Settings → Security & Access — the founder reviews each estate."
    );
  }

  // 3. PLAN ARM (Phase 3, S-ARCH-3) — the standalone plan outranks every
  //    billing arm below it. A purchased/founder-assigned Sentry plan (the
  //    plan blob, or a product-'sentry' subscriptionPlan set by the admin
  //    machinery) entitles the organisation on its own: the trial blob and
  //    a superseded add-on are irrelevant while the plan lives. A 'cancelled'
  //    blob stays entitled until its period lapses (cancel-at-period-end).
  const planState = sentryPlanStateOf(firm);
  if (planState.activePlan) {
    if (planState.status !== 'expired' && planState.status !== 'superseded') {
      if (planState.permanent) return; // founder/renewal-managed row — no period
      if (planState.lapsed) {
        // PLAN EXPIRY — the lazy-write arm (same machinery as the add-on
        // arms below): mark the blob expired once, then refuse. Renewal is
        // the purchase path (sentryPlanBilling.purchaseSentryPlanWithPayment);
        // dunning notices rode the grace window before this point.
        if (allowWrites && planState.blob) {
          await ctx.db.patch(firm._id, {
            subscriptionAddons: {
              ...(firm.subscriptionAddons as any || {}),
              sentryPlan: { ...planState.blob, status: 'expired' as const },
            },
            updatedAt: new Date().toISOString(),
          });
        }
        throw new Error(
          "VMS_SUBSCRIPTION_EXPIRED: Your Sentry plan subscription has lapsed. Renew it from your Sentry admin to continue — your estates, hosts and gate history are safe."
        );
      }
      return; // active within its period (grace included)
    }
    // expired/superseded blob → fall through to the lower arms
  }

  // 4. ADD-ON GATE (owner rule, 2026-11-22) ────────────────────────────
  // Sentry Pass (VMS) is ALWAYS a separately-purchased add-on for every
  // plan — Komplete and Enterprise included. The Aug 2026 tier-based
  // bypass ("included at no extra cost on Komplete") is REVERSED by the
  // owner: "the sentry pass should always be an add-on that can be
  // gotten by anybody if they want… it shouldn't come automatically
  // with complete." Every firm passes the same add-on status check.
  // (A standalone PLAN holder never reaches here — the plan arm above
  // already returned.)
  const vmsAddon = (firm.subscriptionAddons as any)?.vms;
  if (
    !vmsAddon
    // Phase 3: a SUPERSEDED blob (the plan migration kept it for history) and
    // a CANCELLED one are NOT entitlements — a firm whose plan expired cannot
    // resurrect the entitlement through the preserved add-on row.
    || vmsAddon.status === 'none'
    || vmsAddon.status === 'expired'
    || vmsAddon.status === 'suspended'
    || vmsAddon.status === 'superseded'
    || vmsAddon.status === 'cancelled'
  ) {
    if (!isFounderFirm(firm)) {
      // SENTRY STANDALONE (2026-12-24, brief §7): a standalone Sentry
      // organisation that somehow lost its capability gets SENTRY copy —
      // never the Atrium add-on message.
      throw new Error(isStandaloneSentryProduct(firm)
        ? "VMS_ADDON_REQUIRED: This Sentry organisation does not hold an active Sentry entitlement. Subscribe from Sentry admin → Plans & billing to continue."
        : "VMS_ADDON_REQUIRED: Your firm does not have an active Visitor Management System add-on. Please ask your firm admin to subscribe in Settings → Subscription → Add-ons.");
    }
  } else if (vmsAddon.status === 'trial' && vmsAddon.trialEndsAt && vmsAddon.trialEndsAt < Date.now()) {
    // Trial has expired — auto-mark as expired (mutations only)
    if (allowWrites) {
      vmsAddon.status = 'expired';
      await ctx.db.patch(firm._id, {
        subscriptionAddons: { ...(firm.subscriptionAddons as any || {}), vms: vmsAddon },
      });
    }
    // SENTRY STANDALONE (2026-12-24, brief §7): the standalone 30-day trial
    // renews through SENTRY admin → Plans & billing — the same VMS_TRIAL_EXPIRED
    // code (the client maps by prefix), but never the Atrium add-on copy.
    throw new Error(isStandaloneSentryProduct(firm)
      ? "VMS_TRIAL_EXPIRED: Your 30-day Sentry trial has ended. Subscribe from Sentry admin → Plans & billing to continue — your estates, hosts and gate history are safe."
      : "VMS_TRIAL_EXPIRED: Your 30-day VMS trial has ended. Please subscribe to the VMS add-on in Settings → Subscription → Add-ons to continue generating visitor codes.");
  } else if (
    // SENTRY ACCESS (2026-12-20): paid self-serve subscriptions carry a
    // `periodEndsAt` (a 30-day window set by the purchase path). After a
    // 7-day grace the add-on auto-expires exactly like a lapsed trial —
    // self-serve subscriptions that lapse stop generating codes instead of
    // running forever. Rows WITHOUT periodEndsAt (founder-activated
    // legacy/renewal-managed rows) keep today's behaviour.
    vmsAddon.status === 'active'
    && typeof vmsAddon.periodEndsAt === 'number'
    && vmsAddon.periodEndsAt < Date.now() - VMS_PERIOD_GRACE_MS
  ) {
    if (allowWrites) {
      vmsAddon.status = 'expired';
      await ctx.db.patch(firm._id, {
        subscriptionAddons: { ...(firm.subscriptionAddons as any || {}), vms: vmsAddon },
      });
    }
    throw new Error("VMS_SUBSCRIPTION_EXPIRED: The Sentry add-on subscription has lapsed. Renew it in Settings → Subscription → Add-ons to continue.");
  }
}

/** Grace window before a lapsed self-serve VMS period auto-expires. */
export const VMS_PERIOD_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * READ-ONLY entitlement snapshot (product-scoped PWA round, 2026-12-22).
 *
 * A NON-THROWING mirror of assertVmsEntitlementCore's arms, for surfaces
 * that must ASK "does this firm hold Sentry access?" without running the
 * gate (the product-surface access resolver in sessions.ts — the Sentry
 * PWA admission check). The HARD enforcement stays in assertVmsEntitlement:
 * every VMS query/mutation still runs the real gate, so this snapshot can
 * never grant anything by itself — a divergence in the conservative
 * direction only costs a mismatch screen, never access.
 *
 * Mirrors the arm order exactly (keep in sync): product scope → capability
 * (vmsEnabled / founder) → PLAN arm (standalone plan outranks everything
 * below; lapsed = not entitled) → add-on arm (trial / paid period with the
 * same 7-day grace, read-only: no lazy expiry flip here, a lapsed blob
 * simply reads not-entitled).
 */
export function vmsEntitlementSnapshotOf(
  firm: any,
  now: number = Date.now(),
): { entitled: boolean; reason: string; capability: boolean; planActive: boolean; addonStatus: string } {
  const addonStatus = String(firm?.subscriptionAddons?.vms?.status ?? 'none');

  // 1. PRODUCT SCOPE — Vega never holds VMS.
  if (isLegalOnlyProduct(firm)) {
    return { entitled: false, reason: 'product_scope', capability: false, planActive: false, addonStatus };
  }

  // 2. CAPABILITY GATE — founder approval flag on the workspace record.
  const capability = firm?.vmsEnabled === true || isFounderFirm(firm);
  if (!capability) {
    return { entitled: false, reason: 'not_enabled', capability: false, planActive: false, addonStatus };
  }

  // 3. PLAN ARM — an ACTIVE standalone plan entitles on its own.
  const planState = sentryPlanStateOf(firm, now);
  if (planState.activePlan && planState.status !== 'expired' && planState.status !== 'superseded') {
    if (planState.permanent) {
      return { entitled: true, reason: 'plan_permanent', capability: true, planActive: true, addonStatus };
    }
    if (planState.lapsed) {
      return { entitled: false, reason: 'plan_expired', capability: true, planActive: true, addonStatus };
    }
    return { entitled: true, reason: 'plan', capability: true, planActive: true, addonStatus };
  }

  // 4. ADD-ON ARM (owner rule 2026-11-22 — never bundled into any plan).
  const vmsAddon = firm?.subscriptionAddons?.vms;
  if (
    !vmsAddon
    || vmsAddon.status === 'none'
    || vmsAddon.status === 'expired'
    || vmsAddon.status === 'suspended'
    || vmsAddon.status === 'superseded'
    || vmsAddon.status === 'cancelled'
  ) {
    // Founder firms ride the same bypass the assert grants them.
    return {
      entitled: isFounderFirm(firm),
      reason: isFounderFirm(firm) ? 'founder' : 'addon_required',
      capability: true,
      planActive: false,
      addonStatus,
    };
  }
  if (vmsAddon.status === 'trial' && typeof vmsAddon.trialEndsAt === 'number' && vmsAddon.trialEndsAt < now) {
    return { entitled: false, reason: 'trial_expired', capability: true, planActive: false, addonStatus };
  }
  if (
    vmsAddon.status === 'active'
    && typeof vmsAddon.periodEndsAt === 'number'
    && vmsAddon.periodEndsAt < now - VMS_PERIOD_GRACE_MS
  ) {
    return { entitled: false, reason: 'subscription_expired', capability: true, planActive: false, addonStatus };
  }
  return { entitled: true, reason: 'addon', capability: true, planActive: false, addonStatus };
}

/** Mutation-safe entitlement gate (performs the trial-expiry transition). */
export async function assertVmsEntitlement(ctx: any, firmId: string): Promise<void> {
  await assertVmsEntitlementCore(ctx, firmId, true);
}

/** Query-safe entitlement gate (no writes — Convex queries cannot patch). */
export async function assertVmsEntitlementReadOnly(ctx: any, firmId: string): Promise<void> {
  await assertVmsEntitlementCore(ctx, firmId, false);
}

/**
 * COMMAND CENTRE PHASE 2 (estate-ops audit §7.3, 2026-12-17): a NON-THROWING
 * soft check over the SAME three-layer gate (product → capability → add-on).
 * The Operational Overview must not die for firms without the VMS add-on —
 * it simply reports no visitor counters. Report MUTATIONS (getSentryOnSite
 * etc.) stay unpollable from the overview (audit §8.3); this check exists so
 * the overview's direct table reads are only performed for entitled firms.
 */
export async function firmHasVmsEntitlementSoft(ctx: any, firmId: string): Promise<boolean> {
  try {
    await assertVmsEntitlementCore(ctx, firmId, false);
    return true;
  } catch {
    return false;
  }
}

// ─── S-ARCH-3 (Phase 3): the pure PRECEDENCE RESOLVER ─────────────────────
/**
 * Which billing arm entitles this firm RIGHT NOW? Pure over the firm record
 * — the same order the gate enforces:
 *     'plan'    — an active standalone Sentry plan (the plan blob, or a
 *                 product-'sentry' subscriptionPlan the admin machinery set).
 *                 Lapsed-beyond-grace plans are NOT 'plan' (the gate expires
 *                 them); the lower arms still resolve.
 *     'addon'   — the ₦7,500 add-on blob, paid + within its period grace.
 *     'trial'   — the 30-day add-on trial blob, inside its window.
 *     'founder' — a founder-permanent row: an active add-on blob WITHOUT a
 *                 periodEndsAt (legacy/renewal-managed), or the platform
 *                 founder's own firm with nothing else.
 *     'none'    — nothing active (expired trial / lapsed add-on / absent).
 * Exported for the usage-visibility query (getSentryPlanUsage) and tests —
 * the gate stays the single ENFORCEMENT point; this is its readable mirror.
 */
export function resolveVmsEntitlementSource(firm: any, now: number = Date.now()):
  'plan' | 'addon' | 'trial' | 'founder' | 'none' {
  if (!firm) return 'none';
  const planState = sentryPlanStateOf(firm, now);
  if (
    planState.activePlan &&
    planState.status !== 'expired' && planState.status !== 'superseded' &&
    (planState.permanent || !planState.lapsed)
  ) {
    return 'plan';
  }
  const vmsAddon = (firm.subscriptionAddons as any)?.vms;
  if (vmsAddon) {
    if (vmsAddon.status === 'active') {
      // A paid row WITH a period rides its grace; a row WITHOUT a period
      // is the founder-activated/permanent class (the 4th precedence arm).
      if (typeof vmsAddon.periodEndsAt !== 'number') return 'founder';
      if (vmsAddon.periodEndsAt >= now - VMS_PERIOD_GRACE_MS) return 'addon';
      return 'none'; // lapsed beyond grace
    }
    if (
      vmsAddon.status === 'trial' &&
      typeof vmsAddon.trialEndsAt === 'number' &&
      vmsAddon.trialEndsAt >= now
    ) {
      return 'trial';
    }
  }
  if (isFounderFirm(firm)) return 'founder';
  return 'none';
}

// ─── S-ARCH-2 (Phase 3): tier feature enforcement ─────────────────────────
/**
 * The tier a firm's LIVE plan resolves to, or null (no plan / non-plan firm —
 * their behaviour is governed exactly as before this phase; the per-estate
 * settings and the Phase 2 defaults rule).
 */
function liveSentryTier(firm: any): SentryTierDef | null {
  if (!sentryPlanIsActive(firm)) return null;
  const state = sentryPlanStateOf(firm);
  return state.tier ?? sentryTierForPlan(state.activePlan);
}

/**
 * Feature-flag enforcement for plan-holding organisations (S-ARCH-2
 * dimensions made enforceable): 'walkIns' and 'webhooks'. Firms WITHOUT a
 * live plan return untouched — the pre-plan behaviour (estate policy governs
 * walk-ins; any entitled estate may configure a webhook) is unchanged, so
 * nothing regresses for Atrium add-on customers. A plan holder whose tier
 * lacks the flag is refused with a structured SENTRY_TIER_LIMIT error.
 */
export async function assertSentryTierFeature(
  ctx: any,
  firmId: string,
  flag: 'walkIns' | 'webhooks',
  featureLabel: string,
): Promise<void> {
  const firm = await resolveVmsFirm(ctx, firmId);
  if (!firm) return;
  const tier = liveSentryTier(firm);
  if (!tier) return;
  if (tier.flags[flag]) return;
  throw new Error(
    `SENTRY_TIER_LIMIT: ${featureLabel} is not part of the organisation's current Sentry plan (${tier.name}). ` +
    `Upgrade the plan to switch it on — everything already configured keeps working.`
  );
}

/** The tier's MAX gate-log retention (days) for a live plan, or null when the
 *  firm has no plan (the platform's 30–180 clamp applies unchanged). Used by
 *  saveSentryEstateSettings to cap the estate's retention window
 *  prospectively — existing settings are never rewritten. */
export async function sentryTierRetentionMax(ctx: any, firmId: string): Promise<number | null> {
  const firm = await resolveVmsFirm(ctx, firmId);
  if (!firm) return null;
  const tier = liveSentryTier(firm);
  return tier ? tier.dimensions.retentionDays : null;
}

/** Property-scoped variant for the gatehouse endpoints: resolves the
 *  property row → its firm, then runs the SAME entitlement core. */
async function assertVmsEntitlementForProperty(
  ctx: any,
  propertyId: string,
  allowWrites: boolean,
): Promise<void> {
  const property: any = await ctx.db.get(propertyId as any).catch(() => null);
  if (!property?.firmId) return; // unknown property — the token lookups below fail safely
  await assertVmsEntitlementCore(ctx, String(property.firmId), allowWrites);
}

/** Resolve the firm that owns an estate (H-3 firm-attribution stamping).
 *  Returns undefined for unknown/unlinked estates — event writes simply
 *  stay unattributed, exactly as before, but never misattributed. */
async function resolvePropertyFirmId(ctx: any, propertyId: string): Promise<string | undefined> {
  try {
    const property: any = await ctx.db.get(propertyId as any);
    return property?.firmId ? String(property.firmId) : undefined;
  } catch {
    return undefined;
  }
}

// ─── Token Code Generation ───────────────────────────────────────────────

/**
 * Generates a cryptographically random 6-digit code, zero-padded.
 * SECURITY: draws from crypto.randomUUID entropy (was Math.random — a
 * predictable PRNG). crypto.randomUUID IS available in mutations
 * (verified in production by convex/impersonation.ts).
 */
function generate6DigitCode(): string {
  return paddedDigitCode(6);
}

/**
 * Generates a unique 6-digit code for an estate, checking for collisions
 * against active tokens in the same property over a rolling 24h window.
 * Max 10 retries before giving up (extremely unlikely).
 * ROUND SENTRY 2: exported so the arrival-request approval path mints
 * passes through the IDENTICAL uniqueness rule.
 */
export async function generateUniqueCode(ctx: any, propertyId: string): Promise<string> {
  const now = Date.now();
  const twentyFourHoursAgo = now - 24 * 60 * 60 * 1000;

  for (let attempt = 0; attempt < 10; attempt++) {
    const code = generate6DigitCode();

    // Check for collisions: any token with this code in this property
    // that was created in the last 24h and isn't expired/revoked
    const existing = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_property_code", (q: any) => q.eq("propertyId", propertyId).eq("tokenCode", code))
      .filter((q: any) =>
        q.gte(q.field("createdAt"), twentyFourHoursAgo) &&
        q.neq(q.field("status"), "expired") &&
        q.neq(q.field("status"), "revoked")
      )
      .first();

    if (!existing) return code;
  }
  throw new Error("Failed to generate unique token code after 10 attempts. Please try again.");
}

// ─── Message Template ────────────────────────────────────────────────────
// 2026-12-15 (Unified Pass): the WhatsApp-native card format. Bold rides
// WhatsApp's *asterisk* markup (what the resident's own "Share via My
// WhatsApp" flow renders), heavy ━ rules separate the credential block,
// the Destination line ALWAYS carries unit + estate + full street address
// (never "the estate" alone), and the Access Code sits directly under
// Destination and above Valid Until so the guard reads it in one glance.
// The old 🛡️ glyph is retired — it rendered as a broken box on half the
// gate's feature phones.
const SENTRY_MESSAGE_RULE = "━━━━━━━━━━━━━━━━━━━━";

function buildVisitorMessage(
  visitorName: string,
  estateName: string,
  tokenCode: string,
  visitDate: string,
  expiresAt: number,
  address: string,
  mapsLink: string,
  residentName?: string,
  unitName?: string,
  visitType?: "personal" | "business",
): string {
  const expiryTime = new Date(expiresAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const expiryDay = new Date(expiresAt).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const destinationParts = [
    unitName ? `Unit ${unitName}` : "",
    estateName || "the estate",
    address || "",
  ].filter(Boolean).join(", ");
  const visitTypeLabel = visitType === "business" ? "Business / Delivery" : "Personal / Guest";

  return `*SENTRYPASS VISITOR PASS*
${SENTRY_MESSAGE_RULE}
*Host:* ${residentName || "Resident"}
*Destination:* ${destinationParts}
*Visit Type:* ${visitTypeLabel}
*Access Code:* *[ ${tokenCode} ]*
*Valid Until:* ${expiryDay} ${expiryTime}
${SENTRY_MESSAGE_RULE}
Please present this pass at the main security gate upon arrival.`;
}

function buildMapsLink(address: string): string {
  return `https://maps.google.com/?q=${encodeURIComponent(address)}`;
}

// ─── Mutation: Generate Visitor Token ────────────────────────────────────

export const generateVisitorToken = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    unitId: v.optional(v.string()),
    residentId: v.string(),         // currentUser.id (Convex _id of the user)
    visitorName: v.string(),
    visitorPhone: v.string(),
    visitDate: v.string(),           // YYYY-MM-DD
    expiryWindowHours: v.number(),   // 1, 2, 6, 12, or 24
    deliveryMethod: v.union(v.literal("client_share"), v.literal("portal_api")),
    sessionToken: v.optional(v.string()),
    // ROUND SENTRY 1 (all optional, display-only — never widens the window):
    expectedArrival: v.optional(v.string()),  // "HH:MM" 24h
    accessNote: v.optional(v.string()),       // ≤120 chars, gate instructions
    // 2026-12-15 (Unified Pass): the nature of the visit. 'business' passes
    // (deliveries, vendors, contractors) default to a TIGHT window (admin-
    // configurable via portal_settings.vmsBusinessExpiryHours, default 2h)
    // and the gate terminal badges them Business / Delivery.
    visitType: v.optional(v.union(v.literal("personal"), v.literal("business"))),
    // SENTRY ACCESS (2026-12-20): multi-entry passes — when true the pass
    // survives check-out (returns to 'active') until it expires. Default
    // false = today's single-cycle semantics.
    reusable: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    // ─── CALLER IDENTITY (R16 strict cutover) ───────────────────────────
    // The previous gate (ctx.auth.getUserIdentity) could never pass under
    // this app's custom auth — Convex Auth is not configured, so identity
    // was always null and EVERY token generation threw "Not authenticated".
    // (This is why Komplete firms still hit a wall despite the tier bypass
    // below — the function was dead for everyone.) Resolve the caller from
    // the bearer session and bind possession to the resident record.
    const caller = await resolveCaller(ctx, {
      sessionToken: args.sessionToken,
      userId: args.residentId,
    });
    if (String(caller._id) !== String(args.residentId)) {
      throw new Error("Not authorized: visitor codes can only be generated for the signed-in resident.");
    }
    if (caller.firmId && caller.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }

    // ─── VMS ENTITLEMENT GATE (canonical, 2026-11-27) ──────────────
    // Product scope (Vega forbidden) + capability (firms.vmsEnabled,
    // founder approval) + add-on billing (owner rule 2026-11-22) — ONE
    // shared gate for every VMS mutation/query in this module. The old
    // inline copy lives on verbatim inside assertVmsEntitlementCore.
    await assertVmsEntitlement(ctx, args.firmId);

    // ─── TENANT ISOLATION (H-1 fix, Sentry Access 2026-12-20) ──────
    // The property was fetched for gate display but NEVER checked against
    // the caller's firm — a resident of estate A could mint a pass whose
    // propertyId pointed at estate B of another customer, and the pass
    // verified at B's gate. The estate MUST belong to the firm on the
    // mint (the same check staff-pass issuance and roster import make).
    const property: any = await ctx.db.get(args.propertyId as any);
    if (!property) throw new Error("Property not found");
    if (String(property.firmId) !== String(args.firmId)) {
      throw new Error("Property not found in this firm — pick one of your estates.");
    }
    // ─── PROPERTY-LEVEL SENTRYPASS GATE (E-suite contract, 2026-12-24) ──
    // The portal hides VMS entirely when the estate's
    // automationSettings.vmsEnabled is explicitly false
    // (getTenantInfo.primaryPropertyVmsEnabled — absent means enabled). The
    // BACKEND must enforce the same AND-gate: a pass minted on a disabled
    // estate would verify at a gatehouse that product says has no Sentry.
    // Fail closed with a structured, actionable error.
    if (property.automationSettings?.vmsEnabled === false) {
      throw new Error(
        "VMS_DISABLED_ESTATE: SentryPass is switched off for this estate. Your property manager can enable it under the estate's automation settings.",
      );
    }
    if (!caller.firmId) {
      // A session with no firm never mints (the firm binding above would
      // otherwise be unenforceable for firm-less callers).
      throw new Error("Not authorized: your account is not linked to a workspace.");
    }

    // ─── SENTRY PORTAL (CSO brief, Chunk 5.1): per-resident creation rate
    //    limits — pass minting is a signed-in-resident action, so the caps
    //    ride the caller's identity (5/hour, 20/day), NOT the public
    //    per-property throttles. Checked AFTER entitlement so an
    //    unapproved estate never even counts.
    const mintHourly = await checkRateLimit(ctx, `vms-mint-hour:${args.residentId}`, 5, 60 * 60 * 1000);
    const mintDaily = await checkRateLimit(ctx, `vms-mint-day:${args.residentId}`, 20, 24 * 60 * 60 * 1000);
    if (!mintHourly || !mintDaily) {
      throw new Error(
        !mintHourly
          ? "You have created several visitor passes in the last hour. Please wait a bit before creating another."
          : "You have reached today's visitor pass limit (20). Please try again tomorrow."
      );
    }

    // ─── TASK 94: canonical Nigerian phone normalisation at INSERT time ─
    // "0801…", "+234801…", "234801…", the double-prefix shapes — all land
    // in the row (and every WhatsApp send) as clean E.164 digits. An
    // unrecognisable number is rejected UP FRONT with a clear message
    // instead of failing silently at dispatch time.
    const visitorPhoneE164 = normaliseNgPhone(args.visitorPhone);
    if (!visitorPhoneE164) {
      throw new Error(
        `VISITOR_PHONE_INVALID: "${args.visitorPhone}" is not a valid Nigerian phone number. Use a local format (0801…, 0701…, 0812…, 0901…, 0913…, 020…) or international (+234… / 234…).`
      );
    }

    // ── SENTRY EXTERNAL SYNC (standalone plan Phase 1, the Gemini spec) ──
    // (the estate row was already fetched + firm-bound above — H-1)
    // When the estate turns on enforceActiveUnitStatus, a unit whose synced
    // accessStatus is 'suspended' (pushed by the external PMS via
    // syncExternalUnitStatus) blocks NEW pass creation for its resident.
    // Verification of EXISTING passes stays fast — nothing below the mint
    // path changes.
    if (property.enforceActiveUnitStatus === true) {
      const tenancies: any[] = await ctx.db
        .query("tenancies")
        .withIndex("by_tenant_user", (q: any) => q.eq("tenantUserId", args.residentId))
        .collect();
      const mine = tenancies.filter(
        (t) => String(t.propertyId) === String(args.propertyId) && t.status === "active",
      );
      const suspendedTenancy = mine.find((t) => t.accessStatus === "suspended");
      const suspendedContact: any = suspendedTenancy?.tenantContactId
        ? await ctx.db.get(suspendedTenancy.tenantContactId).catch(() => null)
        : null;
      if (suspendedTenancy || suspendedContact?.accessStatus === "suspended") {
        throw new Error(
          "UNIT_ACCESS_SUSPENDED: your unit's access is currently suspended at this estate (synced from your property manager's system). Contact your property manager — existing passes are unaffected."
        );
      }
    }

    // Fetch resident user record by _id
    const resident: any = await ctx.db.get(args.residentId as any);
    const residentName = resident?.name || resident?.email || "Resident";
    const residentPhone = resident?.phone || resident?.phoneNumber || "";

    // Fetch unit if provided. SENTRY ACCESS: when the resident has active
    // tenancies at THIS estate, the requested unit must be one of theirs —
    // residents mint passes for their own address, not a neighbour's.
    // unitId is an OPAQUE key (tenancy model: "raw caller-supplied unit key,
    // any of the 4 shapes" — e.g. the embedded-unit id "a1-u1-<run>"), so
    // the row lookup is BEST-EFFORT: a non-Convex-id unit key contributes
    // no display name instead of crashing the whole mint (E-suite fix,
    // 2026-12-24: legal unit keys threw "Unable to decode ID" here).
    let unitName: string | undefined;
    if (args.unitId) {
      const unit: any = await ctx.db.get(args.unitId as any).catch(() => null);
      if (unit) unitName = unit.name || unit.unitName;
    }
    const myTenancies: any[] = await ctx.db
      .query("tenancies")
      .withIndex("by_tenant_user", (q: any) => q.eq("tenantUserId", args.residentId))
      .collect();
    const myTenanciesHere = myTenancies.filter(
      (t) => String(t.propertyId) === String(args.propertyId) && t.status === "active",
    );
    if (args.unitId && myTenanciesHere.length > 0) {
      const owned = myTenanciesHere.some((t) =>
        [t.unitId, t.unitKey, t.unitName].some(
          (id: any) => id != null && String(id) === String(args.unitId),
        ),
      );
      if (!owned) {
        throw new Error("Not authorized: that unit is not one of your units at this estate.");
      }
    }

    // ─── THE SHARED MINT (Sentry Phase 2) ────────────────────────────────
    // Everything from the unique code to the WhatsApp leg is the ONE pass
    // pipeline — now a shared core so the administrator pre-authorisation
    // (issueVisitorPass) and the gate walk-in recorder (recordWalkInVisitor)
    // mint through the IDENTICAL rules instead of a fork. The resident-only
    // checks stay above: identity, unit ownership, the suspended-unit guard.
    return mintVisitorPass(ctx, {
      firmId: args.firmId,
      propertyId: args.propertyId,
      property,
      residentId: args.residentId,
      residentName,
      residentPhone,
      unitId: args.unitId,
      unitName,
      visitorName: args.visitorName,
      visitorPhone: visitorPhoneE164,
      visitDate: args.visitDate,
      expiryWindowHours: args.expiryWindowHours,
      deliveryMethod: args.deliveryMethod,
      visitType: args.visitType ?? "personal",
      reusable: args.reusable,
      expectedArrival: args.expectedArrival,
      accessNote: args.accessNote,
    });
  },
});

// ═══════════════════════════════════════════════════════════════════════════
// SENTRY STANDALONE PRODUCTISATION PHASE 2 (brief §14-PH2, §7C):
// ADMIN-AUTHORED VISITOR AUTHORISATION + THE WALK-IN GATE FLOW.
//
// Before this block the ONLY author was the signed-in resident. A standalone
// customer has no tenant portal, so its hosts could never mint — the estate
// administrator now pre-authorises a visitor for a host from the directory
// (issueVisitorPass), and a signed-in gate operator can record a walk-in at
// the gate when the estate allows it (recordWalkInVisitor). Both mint through
// mintVisitorPass — the SAME integrity checks the resident path enforces
// (entitlement, H-1 estate binding, suspended-unit guard, phone validation,
// validity window, duplicate-pass guard) and the SAME verify → check-in →
// check-out state machine. No second pass table, no second verification.
// ═══════════════════════════════════════════════════════════════════════════

/** The one pass-mint throttle (identity-keyed; budgets differ by author). */
async function assertMintThrottle(
  ctx: any,
  key: string,
  hourlyCap: number,
  dailyCap: number,
): Promise<void> {
  const mintHourly = await checkRateLimit(ctx, `vms-mint-hour:${key}`, hourlyCap, 60 * 60 * 1000);
  const mintDaily = await checkRateLimit(ctx, `vms-mint-day:${key}`, dailyCap, 24 * 60 * 60 * 1000);
  if (!mintHourly || !mintDaily) {
    throw new Error(
      !mintHourly
        ? "You have created several visitor passes in the last hour. Please wait a bit before creating another."
        : `You have reached today's visitor pass limit (${dailyCap}). Please try again tomorrow.`
    );
  }
}

/** Canonical TASK 94 phone normalisation at INSERT time — "0801…", "+234801…",
 *  "234801…", the double-prefix shapes — all land in the row as clean E.164
 *  digits; an unrecognisable number is rejected UP FRONT with a clear
 *  message instead of failing silently at dispatch time. */
function normaliseVisitorPhone(raw: string): string {
  const e164 = normaliseNgPhone(raw);
  if (!e164) {
    throw new Error(
      `VISITOR_PHONE_INVALID: "${raw}" is not a valid Nigerian phone number. Use a local format (0801…, 0701…, 0812…, 0901…, 0913…, 020…) or international (+234… / 234…).`
    );
  }
  return e164;
}

/**
 * A host tenancy at THIS estate for THIS firm, resolved by id. Returns the
 * row only when it belongs to the property's firm, sits on the named estate
 * and is ACTIVE — a deactivated (moved-out) host can never be named on a new
 * pass. `reason` names the rejection for the caller's error.
 */
async function resolveActiveHostTenancy(
  ctx: any,
  tenancyId: string,
  property: any,
): Promise<{ host: any | null; reason: string | null }> {
  const host: any = await ctx.db.get(tenancyId as any).catch(() => null);
  if (!host) return { host: null, reason: "That host record no longer exists — pick another from the directory." };
  if (String(host.firmId ?? property.firmId) !== String(property.firmId)) {
    return { host: null, reason: "That host belongs to another organisation." };
  }
  if (String(host.propertyId) !== String(property._id)) {
    return { host: null, reason: "That host lives at another estate — pick a host at this facility." };
  }
  if (String(host.status ?? "active") !== "active") {
    return { host: null, reason: "That host is deactivated — reactivate them in the directory first." };
  }
  return { host, reason: null };
}

/** The host's linked contact row (the roster writes tenantContactId). */
async function hostContact(ctx: any, host: any): Promise<any | null> {
  if (!host?.tenantContactId) return null;
  try {
    return await ctx.db.get(host.tenantContactId);
  } catch {
    return null;
  }
}

/** The suspended-unit guard (enforceActiveUnitStatus) for a NAMED host — the
 *  same integrity rule the resident path applies to the caller's own unit. */
async function assertHostUnitNotSuspended(ctx: any, property: any, host: any): Promise<void> {
  if (property.enforceActiveUnitStatus !== true) return;
  const contact = await hostContact(ctx, host);
  if (host?.accessStatus === "suspended" || contact?.accessStatus === "suspended") {
    throw new Error(
      "UNIT_ACCESS_SUSPENDED: this host's unit access is currently suspended at this estate (synced from the property manager's system). Contact the property manager — existing passes are unaffected."
    );
  }
}

/** The host's display identity for the pass row (name + WhatsApp-able phone). */
async function hostIdentity(ctx: any, host: any): Promise<{ name: string; phone: string }> {
  const contact = await hostContact(ctx, host);
  return {
    name: String(host?.tenantName || contact?.name || "Resident"),
    phone: String(host?.tenantPhone || contact?.phone || ""),
  };
}

export interface VisitorPassMintInput {
  firmId: string;
  propertyId: string;
  /** ALREADY firm-bound by the caller (H-1) — the core never re-checks. */
  property: any;
  /** The pass's resident/host anchor (a users._id when one exists). */
  residentId: string;
  residentName: string;
  residentPhone: string;
  unitId?: string;
  unitName?: string;
  visitorName: string;
  /** Already normalised E.164 (normaliseVisitorPhone) — "" when absent. */
  visitorPhone: string;
  visitDate: string;                // YYYY-MM-DD
  expiryWindowHours: number;        // 1, 2, 6, 12, or 24
  deliveryMethod: "client_share" | "portal_api" | "none";
  visitType: "personal" | "business";
  reusable?: boolean;
  expectedArrival?: string;         // "HH:MM" 24h, display-only
  accessNote?: string;              // ≤120 chars, display-only gate instructions
  passCategory?: "visitor" | "walk_in";
  issuedBy?: string;
  issuedByName?: string;
}

/**
 * THE SHARED MINT — the one pass pipeline. Verbatim behaviour of the
 * generateVisitorToken tail before Phase 2 extracted it: unique 6-digit code
 * + non-guessable passRef, visit-date validity, the estate's grace + business
 * window, the Unified Pass expiry anchor (max(visitDate 00:00, NOW)), the
 * duplicate-pass guard, the display-only caps, the insert and the WhatsApp
 * leg. Callers own identity, entitlement, H-1, throttling, phone validation
 * and host/unit resolution BEFORE calling in.
 */
async function mintVisitorPass(ctx: any, args: VisitorPassMintInput): Promise<any> {
  const property = args.property;

  // ─── S-ARCH-2 (Phase 3): the plan's reusable-pass policy ──────────
  // A plan holder on a tier whose reusablePasses policy is 'single' cannot
  // mint multi-entry passes. Every tier in the catalogue ships 'included'
  // today, so this arm is dormant-but-tested machinery (enforce only what
  // the catalogue carries); firms without a live plan are untouched.
  if (args.reusable === true) {
    const mintFirm = await resolveVmsFirm(ctx, args.firmId);
    const tier = mintFirm ? liveSentryTier(mintFirm) : null;
    if (tier && tier.dimensions.reusablePasses === 'single') {
      throw new Error(
        `SENTRY_TIER_LIMIT: multi-entry (reusable) passes are not part of the organisation's current Sentry plan (${tier.name}).`
      );
    }
  }

  // Generate unique 6-digit code + non-guessable passRef (ROUND SENTRY 4).
  // passRef collision is a 31^-12 event; we still re-roll once on a hit.
  const tokenCode = await generateUniqueCode(ctx, args.propertyId);
  let passRef = generatePassRef();
  for (let i = 0; i < 3; i++) {
    const clash = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_property_passref", (q: any) => q.eq("propertyId", args.propertyId).eq("passRef", passRef))
      .first();
    if (!clash) break;
    passRef = generatePassRef();
  }

  // ── EXPIRY ANCHOR (Unified Pass fix, 2026-12-15) ──────────────────
  // The old math anchored the window at visitDate 00:00 — a 6-hour pass
  // generated at 14:00 expired at 06:00 that morning: born expired, and
  // the resident saw "Active" flip to "Expired" the moment the cron
  // swept. The window now anchors at max(visitDate 00:00, NOW):
  //   • same-day pass  → NOW + window (a fresh 6h pass is live for 6h)
  //   • future-dated pass → visitDate 00:00 + window (unchanged: a pass
  //     for Friday is still not_yet_valid until Friday's grace opens)
  const visitStartMs = visitDayStartMs(args.visitDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(args.visitDate || "")) || Number.isNaN(visitStartMs)) {
    throw new Error("Invalid visit date — use YYYY-MM-DD.");
  }

  // Read grace period + business window from portal settings
  // (admin-configurable). Previously hardcoded to 30 minutes — now honors
  // the admin setting from PortalAccessSettings (vmsGracePeriodMinutes).
  const portalSettings = await ctx.db
    .query("portal_settings")
    .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
    .first();
  const gracePeriodMinutes = portalSettings?.vmsGracePeriodMinutes ?? 30;

  // Business / Delivery passes cap at the estate's configured tight
  // window (default 2h) — a courier should not hold a 24h estate code.
  const visitType = args.visitType ?? "personal";
  const businessWindowHours = Math.max(1, Math.min(24, portalSettings?.vmsBusinessExpiryHours ?? 2));
  const windowHours = visitType === "business"
    ? Math.min(Math.max(args.expiryWindowHours, 1), businessWindowHours)
    : Math.min(Math.max(args.expiryWindowHours, 1), 24);

  const anchor = Math.max(visitStartMs, Date.now());
  const expiresAt = anchor + windowHours * 60 * 60 * 1000;

  // ─── DUPLICATE-PASS GUARD (owner report 2026-12-08: the gatehouse kept
  //     seeing several records for ONE visitor). A second active pass for
  //     the same visitor + property + visit date is returned as-is instead
  //     of inserted — double-taps and repeat generations reuse the SAME
  //     code, so the gate lookup never splits one visit across records.
  //     Phase 2: a PHONE-LESS pass (a walk-in without a number) has no
  //     identity key — it never joins the guard, in either direction.
  if (args.visitorPhone) {
    const existingRows = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_property", (q: any) => q.eq("propertyId", args.propertyId))
      .filter((q: any) =>
        q.and(
          q.eq(q.field("visitorPhone"), args.visitorPhone),
          q.eq(q.field("visitDate"), args.visitDate),
          q.eq(q.field("status"), "active"),
        ),
      )
      .take(5);
    const existing = existingRows.find((t: any) => t.expiresAt > Date.now());
    if (existing) {
      return {
        tokenId: existing._id,
        tokenCode: existing.tokenCode,
        passRef: existing.passRef,
        expiresAt: existing.expiresAt,
        visitorPhone: existing.visitorPhone,
        reused: true,
        message: `An active pass for ${args.visitorName} on ${args.visitDate} already exists — code ${existing.tokenCode} (reused, no duplicate created).`,
        whatsappScheduled: false,
      };
    }
  }

  // ROUND SENTRY 1: enforce the display-only caps before insert.
  const expectedArrival = args.expectedArrival?.trim() || undefined;
  if (expectedArrival && !/^([01]\d|2[0-3]):[0-5]\d$/.test(expectedArrival)) {
    throw new Error("Invalid expected arrival time — use HH:MM (24-hour).");
  }
  const accessNote = args.accessNote?.trim().slice(0, 120) || undefined;

  const now = Date.now();
  const tokenId = await ctx.db.insert("visitor_tokens", {
    firmId: args.firmId,
    propertyId: args.propertyId,
    propertyName: property.name,
    propertyAddress: property.address,
    unitId: args.unitId,
    unitName: args.unitName,
    residentId: args.residentId,
    residentName: args.residentName,
    residentPhone: args.residentPhone || undefined,
    visitorName: args.visitorName,
    visitorPhone: args.visitorPhone,
    expectedArrival,
    accessNote,
    visitType,
    tokenCode,
    passRef,
    deliveryMethod: args.deliveryMethod,
    status: "active",
    reusable: args.reusable === true,
    visitDate: args.visitDate,
    expiresAt,
    expiryWindowHours: windowHours,
    gracePeriodMinutes,
    ...(args.passCategory ? { passCategory: args.passCategory } : {}),
    ...(args.issuedBy ? { issuedBy: args.issuedBy } : {}),
    ...(args.issuedByName ? { issuedByName: args.issuedByName } : {}),
    createdAt: now,
    updatedAt: now,
  });

  // If portal_api delivery, schedule the WhatsApp send as an action
  // (mutations can't call actions directly, so we return a flag and
  // the frontend triggers the send action, OR we use scheduler)
  if (args.deliveryMethod === "portal_api") {
    // Schedule the WhatsApp send — non-blocking, runs after mutation completes
    await ctx.scheduler.runAfter(0, internal.visitorManagement.sendVisitorWhatsApp, {
      tokenId,
      visitorName: args.visitorName,
      visitorPhone: args.visitorPhone,
      estateName: property.name || "the estate",
      tokenCode,
      visitDate: args.visitDate,
      expiresAt,
      address: property.address || "",
      firmId: args.firmId,
      unitName: args.unitName,
      residentName: args.residentName,
      visitType,
    });
  }

  return {
    tokenId,
    tokenCode,
    passRef,
    expiresAt,
    visitorPhone: args.visitorPhone,
    message: args.deliveryMethod === "client_share"
      ? buildVisitorMessage(
          args.visitorName,
          property.name || "the estate",
          tokenCode,
          args.visitDate,
          expiresAt,
          property.address || "",
          buildMapsLink(property.address || ""),
          args.residentName,
          args.unitName,
          visitType,
        )
      : undefined,
    whatsappScheduled: args.deliveryMethod === "portal_api",
  };
}

// ─── Mutation: issueVisitorPass — ADMIN pre-authorisation (Phase 2) ──────
// An estate administrator pre-authorises a visitor FOR A HOST from the
// directory. Same integrity checks as the resident path: VMS entitlement,
// H-1 estate↔firm binding, the host must be an ACTIVE tenancy at this estate,
// the suspended-unit guard, canonical phone validation, the mint throttle,
// then the SHARED mint (unique code/passRef, validity window, duplicate-pass
// guard). The pass is an ordinary VISITOR pass (passCategory 'visitor'): it
// verifies, checks in and out through the unchanged gate state machine;
// issuedBy/issuedByName record the authorising administrator.
//   residentId = the host's portal user when one exists (so the host sees
//   the pass in their own portal and may revoke it), else the issuing admin
//   (the same possession anchor staff passes use, so the admin can revoke).
export const issueVisitorPass = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    hostTenancyId: v.id("tenancies"),    // the host — an ACTIVE directory/tenancy row at this estate
    visitorName: v.string(),
    visitorPhone: v.string(),
    visitDate: v.string(),              // YYYY-MM-DD
    expiryWindowHours: v.number(),      // 1, 2, 6, 12, or 24
    deliveryMethod: v.union(v.literal("client_share"), v.literal("portal_api")),
    visitType: v.optional(v.union(v.literal("personal"), v.literal("business"))),
    reusable: v.optional(v.boolean()),
    expectedArrival: v.optional(v.string()),
    accessNote: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    // ─── VMS ENTITLEMENT GATE (canonical) — the SAME gate as the resident path.
    await assertVmsEntitlement(ctx, args.firmId);

    // ─── H-1 TENANT ISOLATION — the estate must belong to this firm.
    const property: any = await ctx.db.get(args.propertyId as any);
    if (!property) throw new Error("Property not found");
    if (String(property.firmId) !== String(args.firmId)) {
      throw new Error("Property not found in this firm — pick one of your estates.");
    }

    // ─── MINT THROTTLE — an office authors for many hosts, so the budget is
    //    the administrator's (30/hour, 100/day) — still bounded, still keyed
    //    on the authenticated identity (never a client-supplied one).
    await assertMintThrottle(ctx, `admin:${user._id}`, 30, 100);

    // ─── TASK 94: canonical phone normalisation at INSERT time.
    const visitorPhoneE164 = normaliseVisitorPhone(args.visitorPhone);

    // ─── THE HOST — an ACTIVE tenancy at THIS estate, or nothing mints.
    const { host, reason } = await resolveActiveHostTenancy(ctx, args.hostTenancyId, property);
    if (!host) throw new Error(reason || "Pick a host at this estate.");

    // ─── SUSPENDED-UNIT GUARD (same rule as the resident path).
    await assertHostUnitNotSuspended(ctx, property, host);

    const visitorName = args.visitorName?.trim().slice(0, 80);
    if (!visitorName) throw new Error("Visitor name is required.");

    const identity = await hostIdentity(ctx, host);
    const minted = await mintVisitorPass(ctx, {
      firmId: args.firmId,
      propertyId: args.propertyId,
      property,
      residentId: String(host.tenantUserId || user._id),
      residentName: identity.name,
      residentPhone: identity.phone,
      unitId: host.unitId ? String(host.unitId) : undefined,
      unitName: host.unitName ? String(host.unitName) : undefined,
      visitorName,
      visitorPhone: visitorPhoneE164,
      visitDate: args.visitDate,
      expiryWindowHours: args.expiryWindowHours,
      deliveryMethod: args.deliveryMethod,
      visitType: args.visitType ?? "personal",
      reusable: args.reusable,
      expectedArrival: args.expectedArrival,
      accessNote: args.accessNote,
      passCategory: "visitor",
      issuedBy: String(user._id),
      issuedByName: user.name || user.email || "",
    });

    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: String(user._id),
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "create",
        resource: "sentry_visitor_pass_admin",
        resourceId: String(minted.tokenId),
        metadata: {
          visitorName, propertyId: args.propertyId, hostTenancyId: String(args.hostTenancyId),
          unitName: host.unitName ?? null, visitDate: args.visitDate, reused: minted.reused === true,
        },
        timestamp: Date.now(),
      });
    } catch { /* best-effort audit */ }

    return {
      ...minted,
      visitorName,
      hostName: identity.name,
      unitName: host.unitName ? String(host.unitName) : null,
      issuedByName: user.name || user.email || "",
    };
  },
});

// ─── Walk-in gate flow (Phase 2) ──────────────────────────────────────────

/** A walk-in pass is short: the visitor is already at the gate. */
export const WALK_IN_WINDOW_HOURS = 4;

/** Lagos operational date for a walk-in (WAT = UTC+1, no DST). */
function walkInToday(): string {
  return new Date(Date.now() + 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * The LAGOS (WAT, UTC+1) midnight of a YYYY-MM-DD day key, in epoch ms.
 *
 * WHY (2027-01-01, CI run 53214494183 + the Sentry acceptance journey): every
 * visitor day key here is a LAGOS day (walkInToday, visitDate keys), but
 * `new Date(key + "T00:00:00")` parses it in the SERVER'S LOCAL ZONE — UTC on
 * CI and Vercel. That shifted every window by one hour and left a daily dead
 * zone (23:00–00:00 UTC = 00:00–01:00 Lagos) in which a freshly minted
 * same-day pass read as "future-dated" (its expiry anchored at tomorrow's
 * UTC midnight) and as "not valid yet" at the gate. Day keys are Lagos days;
 * their midnight is Lagos midnight, wherever the server runs.
 */
export function visitDayStartMs(dayKey: string): number {
  const [y, m, d] = String(dayKey).slice(0, 10).split("-").map(Number);
  return Date.UTC(y, m - 1, d) - 60 * 60 * 1000;
}

/** The gate-log default day: the Lagos day (the estate's own calendar). */
function gateLogToday(): string {
  return walkInToday();
}

/** Does the estate allow walk-in recording at the gate? (pure over the row) */
export function walkInAllowed(settingsRow: any): boolean {
  return settingsRow?.walkInPolicy === "allowed";
}

/**
 * STRICT gate-operator proof for the walk-in surfaces: a valid station session
 * OR a /sentry portal session scoped to THIS estate. Unlike
 * requireGatehouseAccess there is NO legacy-anonymous fall-through — minting
 * a pass at the gate is never an unauthenticated write, even on an estate
 * that never provisioned a station. `touch` refreshes lastSeenAt (mutations
 * only — queries cannot write).
 *
 * EXPORTED for the incident module (sentryIncidents.ts, 2026-12-24): gate
 * operators report incidents with the SAME authorisation proof as walk-ins —
 * one operator definition, never a second one.
 */
export async function requireGatehouseOperator(
  ctx: any,
  propertyId: string,
  stationToken?: string,
  portalToken?: string,
  touch = true,
): Promise<{ kind: "station" | "portal"; label: string; issuedBy: string }> {
  const station = await resolveStationSession(ctx, propertyId, stationToken);
  if (station) {
    if (touch) await touchStationSession(ctx, stationToken);
    return { kind: "station", label: station.stationName, issuedBy: `station:${station.accountId}` };
  }
  const portal: ResolvedPortalSession | null = await resolvePortalSession(ctx, portalToken || undefined);
  if (portal && String(portal.propertyId) === String(propertyId)) {
    if (touch) await touchPortalSession(ctx, portalToken);
    return {
      kind: "portal",
      label: portal.shiftLabel || "Gatehouse portal",
      issuedBy: portal.shiftId ? `shift:${portal.shiftId}` : "portal",
    };
  }
  throw new Error(
    "GATEHOUSE_SESSION_REQUIRED: recording a walk-in needs a gate session — sign the gate tablet in with its station PIN, or use the /sentry portal. Provisioning a station requires the estate admin."
  );
}

/** Public policy read for the gate panels: may this estate record walk-ins,
 *  and for how long is a walk-in pass valid? A boolean policy + a window —
 *  no PII; unknown estates read as disabled. */
export const getEstateWalkInPolicy = query({
  args: { propertyId: v.string() },
  handler: async (ctx, args) => {
    const row = await getSentryEstateSettingsRow(ctx, args.propertyId);
    return {
      walkInPolicy: walkInAllowed(row) ? ("allowed" as const) : ("disabled" as const),
      windowHours: WALK_IN_WINDOW_HOURS,
    };
  },
});

/** The estate's ACTIVE hosts for the gate's "visiting" pick — names + units
 *  only (no phones), gated behind a station or portal session scoped to the
 *  estate (the gate must not become a resident directory oracle). */
export const listEstateHostsForGate = query({
  args: {
    propertyId: v.string(),
    stationToken: v.optional(v.string()),
    portalToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireGatehouseOperator(ctx, args.propertyId, args.stationToken, args.portalToken, false);
    const rows: any[] = await ctx.db
      .query("tenancies")
      .withIndex("by_property", (q: any) => q.eq("propertyId", args.propertyId))
      .filter((q: any) => q.eq(q.field("status"), "active"))
      .take(200);
    return rows
      .map((t: any) => ({
        tenancyId: String(t._id),
        tenantName: t.tenantName || null,
        unitName: t.unitName || t.unitKey || null,
      }))
      .sort((a: any, b: any) => String(a.unitName ?? "").localeCompare(String(b.unitName ?? "")));
  },
});

// ─── Mutation: recordWalkInVisitor — the walk-in gate flow (Phase 2) ──────
// A visitor arrives with no pass. When the estate allows walk-ins, the
// signed-in gate operator (station PIN or /sentry portal) records them here:
// the SAME mint (unique code/passRef, window anchored at NOW, duplicate-pass
// guard) writes an ordinary VISITOR pass flagged passCategory 'walk_in', which
// then walks the UNCHANGED gate state machine — verifyToken → checkInVisitor
// → checkOutVisitor — so the gate log carries a real record. Disabled estates
// refuse; no session refuses; a suspended host unit refuses.
export const recordWalkInVisitor = mutation({
  args: {
    propertyId: v.string(),
    stationToken: v.optional(v.string()),   // station session (the gate tablet)
    portalToken: v.optional(v.string()),    // /sentry portal session (CSO or shift)
    visitorName: v.string(),
    visitorPhone: v.optional(v.string()),  // optional — the visitor is present
    hostTenancyId: v.optional(v.id("tenancies")), // who they are visiting (optional)
    purpose: v.optional(v.string()),       // ≤120 chars → the pass's access note
    visitType: v.optional(v.union(v.literal("personal"), v.literal("business"))),
  },
  handler: async (ctx, args) => {
    // Per-estate creation throttle (the gate endpoints' 30/min family).
    const allowed = await checkRateLimit(ctx, `vms-walkin:${args.propertyId}`, 30, 60_000);
    if (!allowed) {
      throw new Error("Too many walk-in recordings. Please wait a moment and try again.");
    }
    // ─── VMS ENTITLEMENT GATE — the estate's firm must hold the capability.
    await assertVmsEntitlementForProperty(ctx, args.propertyId, true);
    // ─── OPERATOR — a gate session is mandatory (never anonymous minting).
    const operator = await requireGatehouseOperator(ctx, args.propertyId, args.stationToken, args.portalToken);

    const property: any = await ctx.db.get(args.propertyId as any).catch(() => null);
    if (!property?.firmId) throw new Error("Estate not found.");

    // ─── S-ARCH-2 (Phase 3): the tier's walk-in feature flag ──────────
    // Plan-holding organisations on a tier without the walk-in flag are
    // refused here (and at the policy switch below); firms without a plan
    // keep the exact Phase 2 behaviour (the estate policy governs).
    await assertSentryTierFeature(
      ctx, String(property.firmId), 'walkIns',
      'Walk-in recording at the gate',
    );

    // ─── CONFIGURATION — the estate admin opts the estate in.
    const settingsRow = await getSentryEstateSettingsRow(ctx, args.propertyId);
    if (!walkInAllowed(settingsRow)) {
      throw new Error(
        "WALK_IN_DISABLED: this estate has not enabled walk-in recording. The estate admin turns it on under Sentry admin → Visitor authorisation."
      );
    }

    const visitorName = args.visitorName?.trim().slice(0, 80);
    if (!visitorName) throw new Error("Visitor name is required.");
    // Optional phone — validated when present (the same canonical rule).
    const visitorPhoneE164 = args.visitorPhone?.trim() ? normaliseVisitorPhone(args.visitorPhone) : "";

    let host: any = null;
    if (args.hostTenancyId) {
      const resolved = await resolveActiveHostTenancy(ctx, args.hostTenancyId, property);
      if (!resolved.host) throw new Error(resolved.reason || "Pick a host at this estate.");
      host = resolved.host;
      await assertHostUnitNotSuspended(ctx, property, host);
    }
    const identity = host ? await hostIdentity(ctx, host) : { name: "Walk-in (no host)", phone: "" };

    const minted = await mintVisitorPass(ctx, {
      firmId: String(property.firmId),
      propertyId: args.propertyId,
      property,
      residentId: host?.tenantUserId ? String(host.tenantUserId) : `walk-in:${args.propertyId}`,
      residentName: identity.name,
      residentPhone: identity.phone,
      unitId: host?.unitId ? String(host.unitId) : undefined,
      unitName: host?.unitName ? String(host.unitName) : undefined,
      visitorName,
      visitorPhone: visitorPhoneE164,
      visitDate: walkInToday(),
      expiryWindowHours: WALK_IN_WINDOW_HOURS,
      deliveryMethod: "none",          // the visitor is at the gate — nothing to dispatch
      visitType: args.visitType ?? "personal",
      accessNote: args.purpose,
      passCategory: "walk_in",
      issuedBy: operator.issuedBy,
      issuedByName: operator.label,
    });

    try {
      await ctx.db.insert("audit_logs", {
        firmId: String(property.firmId),
        actorId: operator.issuedBy,
        actorName: operator.label,
        actorRole: "gatehouse",
        action: "create",
        resource: "sentry_walk_in",
        resourceId: String(minted.tokenId),
        metadata: {
          propertyId: args.propertyId, visitorName, hostTenancyId: args.hostTenancyId ? String(args.hostTenancyId) : null,
          unitName: host?.unitName ?? null, visitType: args.visitType ?? "personal", reused: minted.reused === true,
        },
        timestamp: Date.now(),
      });
    } catch { /* best-effort audit */ }

    return {
      ...minted,
      visitorName,
      walkIn: true,
      hostName: host ? identity.name : null,
      unitName: host?.unitName ? String(host.unitName) : null,
      recordedBy: operator.label,
    };
  },
});

// ─── Internal Action: Send Visitor WhatsApp ──────────────────────────────

export const sendVisitorWhatsApp = internalAction({
  args: {
    tokenId: v.id("visitor_tokens"),
    visitorName: v.string(),
    visitorPhone: v.string(),
    estateName: v.string(),
    tokenCode: v.string(),
    visitDate: v.string(),
    expiresAt: v.number(),
    address: v.string(),
    firmId: v.string(),
    unitName: v.optional(v.string()),
    residentName: v.optional(v.string()),
    visitType: v.optional(v.union(v.literal("personal"), v.literal("business"))),
  },
  handler: async (ctx, args) => {
    const mapsLink = buildMapsLink(args.address);
    const messageText = buildVisitorMessage(
      args.visitorName,
      args.estateName,
      args.tokenCode,
      args.visitDate,
      args.expiresAt,
      args.address,
      mapsLink,
      args.residentName,
      args.unitName,
      args.visitType,
    );
    // Validity strings for the visitor_pass template retry — same format
    // buildVisitorMessage renders (en-GB short weekday/date + HH:MM).
    const passValidUntil =
      new Date(args.expiresAt).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) +
      ", " +
      new Date(args.expiresAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

    try {
      const result = await ctx.runAction(internal.communications.sendWhatsAppCore, {
        to: args.visitorPhone,
        messageText,
        firmId: args.firmId,
        // ── 2026-11-24 gap set: a visitor is a BRAND-NEW number — the
        // free-form pass send is always outside the 24h window, so Meta
        // rejects it with 131047. The fallback retries with the firm's
        // mapped visitor_pass template (auto-mapped once Meta approves
        // it); until then it behaves exactly as before (no mapping → no
        // retry). The rich free-form version still goes first and wins
        // whenever the window happens to be open.
        fallback: {
          messageType: "visitor_pass",
          templateVarsData: {
            visitorName: args.visitorName,
            estateName: args.estateName,
            tokenCode: args.tokenCode,
            visitDate: args.visitDate,
            validUntil: passValidUntil,
          },
        },
      });

      // Update token with send result — including the failure class +
      // message so the resident portal can show Delivered / Failed (reason)
      // instead of a silent console.error (TASK 94 diagnostics).
      await ctx.runMutation(internal.visitorManagement.markWhatsAppSent, {
        tokenId: args.tokenId,
        success: result.success,
        sentAt: result.success ? Date.now() : undefined,
        errorClass: result.success ? undefined : (result as any).errorClass,
        error: result.success ? undefined : (result as any).error,
      });

      if (!result.success) {
        console.error("[VMS] WhatsApp send failed:", result.error);
      }
    } catch (err: any) {
      console.error("[VMS] WhatsApp send error:", err.message);
      await ctx.runMutation(internal.visitorManagement.markWhatsAppSent, {
        tokenId: args.tokenId,
        success: false,
        errorClass: "service_unavailable",
        error: err?.message || "WhatsApp dispatch crashed before sending.",
      });
    }
  },
});

export const markWhatsAppSent = internalMutation({
  args: {
    tokenId: v.id("visitor_tokens"),
    success: v.boolean(),
    sentAt: v.optional(v.number()),
    errorClass: v.optional(v.string()),   // TASK 94: persisted diagnostics —
    error: v.optional(v.string()),        // the portal renders Failed (reason) per code
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.tokenId, {
      whatsappSentAt: args.success ? args.sentAt : undefined,
      whatsappErrorClass: args.success ? undefined : (args.errorClass || "unknown"),
      whatsappError: args.success ? undefined : (args.error || "Send failed"),
      updatedAt: Date.now(),
    });
  },
});

// ─── Verify Token (Gatekeeper) ────────────────────────────────────────
// ROUND 20: this was a `query` and CRASHED IN PRODUCTION on every call —
// Convex queries are strictly read-only, and the C8 throttle writes
// (checkRateLimit inserts/patches the rateLimits table), so the calling
// page rendered once and then fell into the error boundary (the gate
// verify flow and the Security & Access estate pickers). It is a mutation
// now: same args, same response, same throttle — writes are legal, and
// the counter keeps the brute-force sweep cap real.

/**
 * SENTRY PORTAL hardening (CSO brief, Chunk 5.1): every INVALID 6-digit
 * lookup is persisted as a security event, and a per-estate invalid-attempt
 * budget (10 / 10 min) schedules the CSO alert when breached — repeated
 * guessing is recorded AND reported, not just throttled. Returns the
 * original failure shape so the verifier reads identically.
 */
async function noteInvalidAttempt<T>(
  ctx: any,
  args: { propertyId: string },
  failure: T,
): Promise<T> {
  await recordSecurityEvent(ctx, "sentry_verify_invalid", {
    propertyId: args.propertyId,
    // H-3: firm-attributed so estate-scoped reports/alerts can trust it.
    firmId: await resolvePropertyFirmId(ctx, args.propertyId),
    stage: "invalid_lookup",
  });
  const stillAllowed = await checkRateLimit(ctx, `sentry-invalid:${args.propertyId}`, 10, 10 * 60 * 1000);
  if (!stillAllowed) {
    try {
      await ctx.scheduler.runAfter(0, internal.sentryPortal.alertCsoInvalidAttempts, {
        propertyId: args.propertyId,
      });
    } catch { /* best-effort — the alert action self-throttles 1/hour */ }
  }
  return failure;
}

export const verifyToken = mutation({
  args: {
    tokenCode: v.optional(v.string()),   // ROUND SENTRY: either identifier works
    passRef: v.optional(v.string()),     // alone — code OR passRef (not both needed)
    propertyId: v.string(),
    stationToken: v.optional(v.string()), // TASK 94: required once the property has an active gatehouse station
    // SENTRY PORTAL (CSO brief): /sentry portal session token — either
    // proof opens the gate. The session's estate scope MUST match the
    // requested propertyId (never trust client metadata; a code from one
    // estate never validates at another).
    portalToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();

    // ── SENTRY PORTAL: resolve + tenant-scope the caller's session BEFORE
    //    anything else. A portal session for a DIFFERENT estate is a hard
    //    reject (cross-estate code probing) — recorded, never surfaced.
    const portalSession: ResolvedPortalSession | null = args.portalToken
      ? await resolvePortalSession(ctx, args.portalToken)
      : null;
    if (args.portalToken) {
      if (!portalSession || String(portalSession.propertyId) !== String(args.propertyId)) {
        await recordSecurityEvent(ctx, "sentry_verify_invalid", {
          propertyId: args.propertyId,
          firmId: await resolvePropertyFirmId(ctx, args.propertyId),
          stage: "cross_estate_portal_session",
          code: args.tokenCode ?? null,
          passRef: args.passRef ?? null,
        });
        return {
          valid: false,
          reason: "invalid",
          message: "Code not recognized. Please check and try again.",
        };
      }
    }

    // ─── VMS ENTITLEMENT GATE (2026-11-27): the estate's firm must hold
    //    the capability + add-on — an unapproved estate's terminal shows
    //    the gate error instead of verifying codes. Runs before the
    //    station lock so an unapproved estate never reaches token data.
    await assertVmsEntitlementForProperty(ctx, args.propertyId, true);

    // ── TASK 94: gatehouse station lock. Thrown inside a query surfaces as
    //    the terminal's error banner; the terminal UI in station mode
    //    always carries the token so legitimate guards never see this.
    //    A /sentry portal session (station OR CSO kind) is equally valid.
    await gatehouseAccessState(ctx, args.propertyId, args.stationToken, args.portalToken);

    // ROUND SENTRY 4: exactly one identifier must be presented, upper-cased
    // for passRef (case-insensitive typing at the gate).
    const ref = args.passRef?.trim().toUpperCase() || undefined;
    const code = args.tokenCode?.trim() || undefined;
    if (!ref && !code) {
      return { valid: false, reason: "invalid", message: "Enter a code first." };
    }

    // ── ROUND A (C8): brute-force throttle + PII minimization. ─────────
    //    verifyToken previously returned visitor phone + resident name +
    //    estate address for a 6-digit code with NO rate limit — a scripted
    //    sweep over the 10^6 code space (propertyId is public in the
    //    gatehouse URL) harvested visitor/resident PII. Now: 30 verifies
    //    per minute per property (checkRateLimit logs a rate_limit_exceeded
    //    security event on the 31st), and the response carries ONLY what
    //    the gate display and the check-in flow actually need — fields
    //    already printed on the visitor's own Sentry Pass message. No
    //    phone numbers, no street addresses, no internal Convex ids.
    const allowed = await checkRateLimit(ctx, `vms-verify:${args.propertyId}`, 30, 60_000);
    if (!allowed) {
      return {
        valid: false,
        reason: "rate_limited",
        message: "Too many verification attempts. Please wait a moment and try again.",
      };
    }

    // Find token by (code | passRef) + property (ROUND SENTRY 4: passRef
    // lookups ride the by_property_passref index — same semantics, ~59.5-bit
    // identifier instead of the 20-bit PIN)
    let token: any = null;
    if (ref) {
      token = await ctx.db
        .query("visitor_tokens")
        .withIndex("by_property_passref", (q: any) => q.eq("propertyId", args.propertyId).eq("passRef", ref))
        .first();
    }
    if (!token && code) {
      token = await ctx.db
        .query("visitor_tokens")
        .withIndex("by_property_code", (q: any) => q.eq("propertyId", args.propertyId).eq("tokenCode", code))
        .first();
    }

    if (!token) {
      return noteInvalidAttempt(ctx, args, {
        valid: false,
        reason: "invalid",
        message: "Code not recognized. Please check and try again.",
      });
    }

    // Check if revoked
    if (token.status === "revoked") {
      // ROUND A (C8): failure responses no longer echo the visitor's name —
      // an invalid probe learns nothing beyond the code's status.
      return {
        valid: false,
        reason: "revoked",
        message: "This code has been revoked by the resident.",
      };
    }

    // Check if already used (checked in but not checked out)
    if (token.status === "used" && token.checkedInAt && !token.checkedOutAt) {
      return {
        valid: false,
        reason: "already_inside",
        message: "This visitor is already checked in.",
        // Unified Pass (2026-12-15): the on-site badge needs the visit type
        // + expiry for the Business / Delivery overstayed warning — still
        // nothing beyond what the pass itself printed (no PII added).
        visitType: token.visitType ?? "personal",
        expiresAt: token.expiresAt,
      };
    }

    // Check if already used and checked out
    if (token.status === "used" && token.checkedOutAt) {
      return {
        valid: false,
        reason: "used",
        message: "This code has already been used.",
      };
    }

    // Check expiry with grace period
    const graceMs = (token.gracePeriodMinutes || 30) * 60 * 1000;
    const visitStart = visitDayStartMs(token.visitDate);
    const validFrom = visitStart - graceMs; // grace before visit date
    const validUntil = token.expiresAt + graceMs; // grace after expiry

    if (now < validFrom) {
      return {
        valid: false,
        reason: "not_yet_valid",
        message: `This code is valid from ${new Date(validFrom).toLocaleString("en-GB")}.`,
        validFrom,
      };
    }

    if (now > validUntil) {
      return {
        valid: false,
        reason: "expired",
        message: "This code has expired.",
        expiredAt: token.expiresAt,
      };
    }

    // Valid! Minimal projection — these fields are all already printed on
    // the visitor's own Sentry Pass message (buildVisitorMessage); nothing
    // beyond them is exposed. visitorPhone / address / internal ids are
    // deliberately absent (ROUND A C8). ROUND SENTRY 1 adds the display-only
    // expectedArrival + accessNote (the gate instructions the Sentry brief §3
    // asks the gatehouse to see) — still nothing the visitor wasn't told.
    // TASK 94 adds passCategory/staffRole so the gate shows a STAFF badge
    // (worker movement, not a guest visit) on admin-issued passes.
    return {
      valid: true,
      visitorName: token.visitorName,
      estateName: token.propertyName,
      unitName: token.unitName,
      residentName: token.residentName,
      passCategory: token.passCategory ?? "visitor",
      staffRole: token.staffRole,
      issuedByName: token.issuedByName,
      expectedArrival: token.expectedArrival,
      accessNote: token.accessNote,
      visitType: token.visitType ?? "personal",
      expiresAt: token.expiresAt,
      visitDate: token.visitDate,
      gracePeriodMinutes: token.gracePeriodMinutes || 30,
    };
  },
});

// ─── Mutation: Check In Visitor ──────────────────────────────────────────

export const checkInVisitor = mutation({
  args: {
    tokenCode: v.optional(v.string()),
    passRef: v.optional(v.string()),
    propertyId: v.string(),
    gatekeeperId: v.optional(v.string()),
    gatekeeperName: v.optional(v.string()),
    stationToken: v.optional(v.string()), // TASK 94: station session when the property is locked
    // SENTRY PORTAL (CSO brief): /sentry portal session — check-ins made
    // through it are tagged with the active shift credential
    // ("Shift #14 · gatehouse.<estate>.<rand>") on the audit log.
    portalToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ── ROUND A (C8): check-in now requires POSSESSION OF THE 6-DIGIT
    //    CODE. It previously took a bare tokenId — an enumerable Convex id
    //    leaked by the public getGatehouseLogs board — so anyone could
    //    check any visitor in/out of any estate. The token row is now
    //    resolved by (propertyId, tokenCode) exactly like verifyToken, and
    //    the same per-property throttle applies. ROUND SENTRY 4: passRef is
    //    an equally-valid possession proof; ROUND SENTRY 5: every failure
    //    path is persisted as a security event so the denied/unauthorised
    //    attempts report has real data to show.
    const allowed = await checkRateLimit(ctx, `vms-checkin:${args.propertyId}`, 30, 60_000);
    if (!allowed) {
      throw new Error("Too many check-in attempts. Please wait a moment and try again.");
    }
    // ─── VMS ENTITLEMENT GATE (2026-11-27) — capability + add-on, before
    //    the station lock: an unapproved estate cannot check visitors in.
    await assertVmsEntitlementForProperty(ctx, args.propertyId, true);
    // ── TASK 94: gatehouse station lock (throws when locked + no session).
    // ── SENTRY PORTAL: a scoped portal session is equally valid proof; the
    //    resolved shift (server-side, never client-supplied) names the
    //    gatekeeper on the log row.
    const portalSession: ResolvedPortalSession | null = args.portalToken
      ? await resolvePortalSession(ctx, args.portalToken)
      : null;
    const shiftLabel = portalSession?.shiftLabel ?? null;
    await requireGatehouseAccess(ctx, args.propertyId, args.stationToken, args.portalToken);
    const ref = args.passRef?.trim().toUpperCase() || undefined;
    const code = args.tokenCode?.trim() || undefined;
    const propertyFirmId = await resolvePropertyFirmId(ctx, args.propertyId);
    const failAudit = async (eventType: string, stage: string, extra?: Record<string, any>) => {
      try {
        await ctx.db.insert("securityEvents", {
          // H-3 (Sentry Access, 2026-12-20): every gate-surface event carries
          // the estate's firm so the security report can scope swept rows to
          // the caller's firm instead of leaking other estates' attempts.
          firmId: propertyFirmId,
          eventType,
          details: JSON.stringify({ propertyId: args.propertyId, code: code ?? null, passRef: ref ?? null, stage, gatekeeper: args.gatekeeperName || args.gatekeeperId || null, ...extra }),
          timestamp: Date.now(),
        });
      } catch { /* audit is best-effort; never blocks the gate error */ }
    };
    const resolveToken = async (): Promise<any | null> => {
      if (ref) {
        const byRef = await ctx.db
          .query("visitor_tokens")
          .withIndex("by_property_passref", (q: any) => q.eq("propertyId", args.propertyId).eq("passRef", ref))
          .first();
        if (byRef) return byRef;
      }
      if (code) {
        return await ctx.db
          .query("visitor_tokens")
          .withIndex("by_property_code", (q: any) => q.eq("propertyId", args.propertyId).eq("tokenCode", code))
          .first();
      }
      return null;
    };
    let token: any = await resolveToken();
    if (!token) {
      await failAudit("sentry_pass_attempt_rejected", "checkin_unknown_code");
      throw new Error("Code not recognized for this estate — cannot check in");
    }
    if (token.status !== "active") {
      // IDEMPOTENT GATE (owner report 2026-12-08: "record them cleanly
      // without duplicating records"): a second scan of an already-used
      // pass is a confirmed check-in, not an error — the same visit must
      // not appear twice in the gate log. A stale row carries the original
      // timestamp; anything else (revoked/expired) stays a hard stop.
      if (token.status === "used" && token.checkedInAt) {
        return {
          success: true,
          alreadyCheckedIn: true,
          checkedInAt: token.checkedInAt,
          checkedInBy: token.checkedInBy || null,
          visitorName: token.visitorName,
        };
      }
      await failAudit("sentry_pass_attempt_rejected", `checkin_${token.status}_pass`);
      throw new Error(`Token is ${token.status}, cannot check in`);
    }

    // ─── EXPIRY ENFORCEMENT AT THE GATE (2026-12-25 defect closure) ──────
    // verifyToken (the public validation) has always enforced the pass's
    // validity window with grace — but the CHECK-IN write only tested
    // `status === "active"`, so a pass past its expiresAt (+ grace) was
    // still admitted. Found in live production verification: a pass issued
    // for 2026-12-24 was checked in on 2026-12-25. The gate now applies the
    // SAME window verifyToken applies, and persists the refusal as a
    // security event exactly like the other denied paths.
    {
      const graceMs = (token.gracePeriodMinutes || 30) * 60 * 1000;
      const visitStart = visitDayStartMs(token.visitDate);
      const validFrom = visitStart - graceMs;
      const validUntil = Number(token.expiresAt) + graceMs;
      const checkMs = Date.now();
      if (checkMs < validFrom) {
        await failAudit("sentry_pass_attempt_rejected", "checkin_not_yet_valid");
        throw new Error("Code is not valid yet — cannot check in");
      }
      if (checkMs > validUntil) {
        await failAudit("sentry_pass_attempt_rejected", "checkin_expired");
        throw new Error("Code has expired — cannot check in");
      }
    }

    const now = Date.now();
    await ctx.db.patch(token._id, {
      status: "used",
      checkedInAt: now,
      // RE-ENTRY (Sentry Access 2026-12-20): a reusable pass returning to
      // the gate carries the PREVIOUS cycle's exit stamp — clear it so the
      // row describes exactly one in-estate presence.
      checkedOutAt: undefined,
      checkedInBy: shiftLabel || args.gatekeeperName || args.gatekeeperId || "Gatekeeper device",
      // SENTRY PORTAL: which rotating shift credential admitted this
      // visitor — the CSO/PM audit trail ("Shift #14 · gatehouse.<…>").
      admittedByShiftId: portalSession?.shiftId ?? undefined,
      admittedByShiftLabel: shiftLabel ?? undefined,
      updatedAt: now,
    });

    // ─── TASK VMS-E2E (2026-11-28): arrival notifications, WIRED ────────
    // Security & Access ships two admin toggles — "Send WhatsApp to
    // resident when visitor arrives" (vmsResidentNotifications) and the
    // legacy gatekeeper toggle — that persisted settings NOTHING read:
    // the advertised arrival notification never fired. Now, when the
    // estate admin has the resident toggle ON, a check-in (a) lands an
    // in-app bell notification on the host's account — visitor passes
    // notify the RESIDENT, staff passes notify the ISSUING ADMIN — and
    // (b) schedules the resident-arrival WhatsApp when the host's phone
    // is on the pass. Best-effort: a notification failure must NEVER
    // block or roll back a gate check-in.
    try {
      const settings: any = await ctx.db
        .query("portal_settings")
        .withIndex("by_firm", (q: any) => q.eq("firmId", token.firmId))
        .first();
      if (settings?.vmsResidentNotifications === true) {
        const isStaff = token.passCategory === "staff";
        const gatekeeper = args.gatekeeperName || args.gatekeeperId || "the gatehouse";
        try {
          await createUnreadNotification(ctx, {
            userId: String(token.residentId),
            firmId: token.firmId,
            title: isStaff ? "Worker checked in" : "Your visitor has arrived",
            body: isStaff
              ? `${token.visitorName}${token.staffRole ? ` (${token.staffRole})` : ""} checked in at ${token.propertyName || "the estate"} — gate: ${gatekeeper}.`
              : `${token.visitorName} was checked in at ${token.propertyName || "the estate"} by ${gatekeeper}.`,
            type: "security",
            priority: "normal",
            actionType: "dismiss",
            isRead: false,
            createdAt: now,
          });
        } catch { /* bell row is best-effort */ }
        if (token.residentPhone) {
          await ctx.scheduler.runAfter(0, internal.visitorManagement.sendResidentArrivalWhatsApp, {
            firmId: token.firmId,
            residentPhone: token.residentPhone,
            visitorName: token.visitorName,
            propertyName: token.propertyName || "the estate",
            unitName: token.unitName,
            staffRole: token.staffRole,
            gatekeeperName: gatekeeper,
            checkedInAt: now,
            passCategory: token.passCategory ?? "visitor",
          });
        }
      }
    } catch { /* notifications never block the gate */ }

    // ── SENTRY EXTERNAL SYNC (standalone plan Phase 1): the outbound
    //    gate-event webhook. Best-effort — scheduled, never blocking. The
    //    payload carries externalUnitId / externalResidentId when the
    //    resident's tenancy has them, so the external PMS can match the
    //    event to its own records.
    try {
      const residentTenancies: any[] = await ctx.db
        .query("tenancies")
        .withIndex("by_tenant_user", (q: any) => q.eq("tenantUserId", String(token.residentId)))
        .collect();
      const tenancy = residentTenancies.find(
        (t) => String(t.propertyId) === String(args.propertyId) && t.status === "active",
      );
      await ctx.scheduler.runAfter(0, internal.sentryExternalSync.dispatchGateEventWebhook, {
        propertyId: args.propertyId,
        payload: buildGateEventPayload({
          event: "check_in",
          estateId: args.propertyId,
          estateName: token.propertyName,
          unitId: token.unitId ?? null,
          unitName: token.unitName ?? null,
          externalUnitId: tenancy?.externalUnitId ?? null,
          externalResidentId: tenancy?.externalResidentId ?? null,
          residentId: String(token.residentId),
          residentName: token.residentName,
          visitorName: token.visitorName,
          visitType: token.visitType ?? "personal",
          timestamp: now,
          shiftLabel,
        }),
      });
    } catch { /* the webhook is best-effort — never blocks the gate */ }

    return { success: true, checkedInAt: now };
  },
});

// ─── Internal Action: Resident Arrival WhatsApp ─────────────────────────
// The WhatsApp leg of the arrival notification (fired by checkInVisitor
// via the scheduler when the admin toggle is ON and the host's phone is
// on the pass). Free-form send; a failure is logged, never surfaced at
// the gate — the in-app bell row above already carries the signal.

export const sendResidentArrivalWhatsApp = internalAction({
  args: {
    firmId: v.string(), // sendWhatsAppCore binds the WhatsApp sender to the firm's own credentials
    residentPhone: v.string(),
    visitorName: v.string(),
    propertyName: v.string(),
    unitName: v.optional(v.string()),
    staffRole: v.optional(v.string()),
    gatekeeperName: v.string(),
    checkedInAt: v.number(),
    passCategory: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const time = new Date(args.checkedInAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    const isStaff = args.passCategory === "staff";
    const messageText =
      `🛡️ SENTRY PASS — ${isStaff ? "WORKER CHECKED IN" : "VISITOR ARRIVED"}\n` +
      `----------------------------------------\n` +
      `${isStaff ? "Worker" : "Visitor"}: ${args.visitorName}${args.staffRole ? ` (${args.staffRole})` : ""}\n` +
      `Estate: ${args.propertyName}${args.unitName ? `, Unit ${args.unitName}` : ""}\n` +
      `Checked in: ${time} by ${args.gatekeeperName}`;
    try {
      const result = await ctx.runAction(internal.communications.sendWhatsAppCore, {
        firmId: args.firmId,
        to: args.residentPhone,
        messageText,
      });
      if (!result.success) {
        console.error("[VMS] Resident arrival WhatsApp failed:", (result as any).error);
      }
    } catch (err: any) {
      console.error("[VMS] Resident arrival WhatsApp error:", err?.message);
    }
  },
});

// ─── Mutation: Check Out Visitor ─────────────────────────────────────────

export const checkOutVisitor = mutation({
  args: {
    tokenCode: v.optional(v.string()),
    passRef: v.optional(v.string()),
    propertyId: v.string(),
    stationToken: v.optional(v.string()), // TASK 94: station session when the property is locked
    portalToken: v.optional(v.string()), // SENTRY PORTAL: scoped portal session (shift-tagged departures)
  },
  handler: async (ctx, args) => {
    // ── ROUND A (C8): same code-possession requirement as checkInVisitor
    //    (was a bare tokenId — anyone could check visitors out of any
    //    estate by id). Plus the per-property throttle.
    const allowed = await checkRateLimit(ctx, `vms-checkout:${args.propertyId}`, 30, 60_000);
    if (!allowed) {
      throw new Error("Too many check-out attempts. Please wait a moment and try again.");
    }
    // ─── VMS ENTITLEMENT GATE (2026-11-27) — capability + add-on.
    await assertVmsEntitlementForProperty(ctx, args.propertyId, true);
    // ── TASK 94: gatehouse station lock. ── SENTRY PORTAL: portal sessions
    //    are equally valid proof (estate-scoped server-side).
    const portalSession: ResolvedPortalSession | null = args.portalToken
      ? await resolvePortalSession(ctx, args.portalToken)
      : null;
    await requireGatehouseAccess(ctx, args.propertyId, args.stationToken, args.portalToken);
    const ref = args.passRef?.trim().toUpperCase() || undefined;
    const code = args.tokenCode?.trim() || undefined;
    let token: any = null;
    if (ref) {
      token = await ctx.db
        .query("visitor_tokens")
        .withIndex("by_property_passref", (q: any) => q.eq("propertyId", args.propertyId).eq("passRef", ref))
        .first();
    }
    if (!token && code) {
      token = await ctx.db
        .query("visitor_tokens")
        .withIndex("by_property_code", (q: any) => q.eq("propertyId", args.propertyId).eq("tokenCode", code))
        .first();
    }
    if (!token) throw new Error("Code not recognized for this estate — cannot check out");
    if (!token.checkedInAt) throw new Error("Visitor has not checked in");

    const now = Date.now();
    await ctx.db.patch(token._id, {
      checkedOutAt: now,
      // SENTRY ACCESS (2026-12-20): REUSABLE passes return to 'active' at
      // check-out — the guest can come and go until the pass expires.
      // Single-use passes flip to 'used' exactly as before.
      status: token.reusable === true ? "active" : "used",
      // SENTRY PORTAL: a portal-session check-out carries the shift tag
      // too (the arrival row already holds the admitting shift).
      checkedInBy: token.checkedInBy ?? (portalSession?.shiftLabel ?? undefined),
      updatedAt: now,
    });

    // ── SENTRY EXTERNAL SYNC (standalone plan Phase 1): the outbound
    //    check-out webhook — same shape as check-in, external ids included.
    try {
      const residentTenancies: any[] = await ctx.db
        .query("tenancies")
        .withIndex("by_tenant_user", (q: any) => q.eq("tenantUserId", String(token.residentId)))
        .collect();
      const tenancy = residentTenancies.find(
        (t) => String(t.propertyId) === String(args.propertyId) && t.status === "active",
      );
      await ctx.scheduler.runAfter(0, internal.sentryExternalSync.dispatchGateEventWebhook, {
        propertyId: args.propertyId,
        payload: buildGateEventPayload({
          event: "check_out",
          estateId: args.propertyId,
          estateName: token.propertyName,
          unitId: token.unitId ?? null,
          unitName: token.unitName ?? null,
          externalUnitId: tenancy?.externalUnitId ?? null,
          externalResidentId: tenancy?.externalResidentId ?? null,
          residentId: String(token.residentId),
          residentName: token.residentName,
          visitorName: token.visitorName,
          visitType: token.visitType ?? "personal",
          timestamp: now,
          shiftLabel: portalSession?.shiftLabel ?? token.checkedInBy ?? null,
        }),
      });
    } catch { /* best-effort — never blocks the gate */ }

    return { success: true, checkedOutAt: now };
  },
});

// ─── Mutation: Revoke Token ──────────────────────────────────────────────

export const revokeVisitorToken = mutation({
  args: {
    tokenId: v.id("visitor_tokens"),
    reason: v.optional(v.string()),
    residentId: v.string(),  // for authorization check
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // R16 strict: resolve the caller from the bearer session (the previous
    // ctx.auth gate never passed under custom auth — dead check). The
    // possession check below binds revocation to the creating resident.
    const caller = await resolveCaller(ctx, {
      sessionToken: args.sessionToken,
      userId: args.residentId,
    });
    if (String(caller._id) !== String(args.residentId)) {
      throw new Error("Not authorized: only the resident who created this code can revoke it.");
    }

    const token: any = await ctx.db.get(args.tokenId);
    if (!token) throw new Error("Token not found");

    // ─── VMS ENTITLEMENT GATE (2026-11-27) — the token's firm must still
    //    hold the capability + add-on (revocation is a VMS write).
    await assertVmsEntitlement(ctx, String(token.firmId));

    // Only the resident who created it can revoke
    if (token.residentId !== args.residentId) {
      throw new Error("Only the resident who created this code can revoke it");
    }

    const now = Date.now();
    await ctx.db.patch(args.tokenId, {
      status: "revoked",
      revokedAt: now,
      revokedReason: args.reason,
      updatedAt: now,
    });

    return { success: true };
  },
});

// ─── Query: Get Resident's Tokens ────────────────────────────────────────

export const getResidentTokens = query({
  args: {
    firmId: v.string(),
    residentId: v.string(),
    status: v.optional(v.string()), // filter by status, or all
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // SECURITY (R16 strict cutover): the caller must present a valid bearer
    // session and may only view their OWN tokens. The previous email lookup
    // accepted any caller-supplied email (spoofable); the Convex-Auth branch
    // never fired under custom auth. Portal roles (Tenant/Client) are
    // EXPECTED here — this is the resident-facing portal endpoint — so we
    // resolve identity directly instead of using requireFirmUser.
    const user: any = await resolveCaller(ctx, {
      sessionToken: args.sessionToken,
      userId: args.residentId,
    });
    if (!user) {
      throw new Error("Unauthenticated: user account not found.");
    }
    // The caller may only view their OWN tokens
    if (String(user._id) !== args.residentId) {
      throw new Error("Not authorized: you can only view your own visitor tokens.");
    }
    // Cross-check the resident belongs to the claimed firm
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    // Suspension check
    const suspension = await ctx.db
      .query("suspendedUsers")
      .withIndex("by_user", (q: any) => q.eq("userId", user._id))
      .first();
    if (suspension) {
      throw new Error(`Account suspended: ${suspension.reason || "Contact support."}`);
    }

    // ─── VMS ENTITLEMENT GATE (2026-11-27, query-safe read variant) — the
    //    firm must hold the capability; the resident portal maps the error
    //    to its disabled state.
    await assertVmsEntitlementReadOnly(ctx, args.firmId);

    let q = ctx.db
      .query("visitor_tokens")
      .withIndex("by_firm_resident", (q: any) => q.eq("firmId", args.firmId).eq("residentId", args.residentId));

    const tokens = await q.collect();

    // RESIDENT HISTORY CLEARING (2026-12-15): rows the resident has cleared
    // from their own history VIEW (residentClearedAt) are hidden here. The
    // estate gate log / CSO audit chain still sees them until the retention
    // purge — a personal view preference never edits the security record.
    const visible = tokens.filter((t: any) => !t.residentClearedAt);

    // Filter by status if provided
    const filtered = args.status ? visible.filter((t: any) => t.status === args.status) : visible;

    // Sort by createdAt desc
    return filtered.sort((a: any, b: any) => b.createdAt - a.createdAt);
  },
});

// ─── Mutation: Clear my visitor pass history (RESIDENT, own view only) ──
// 2026-12-15 (PM/FM cadence brief, Legal/Data Retention chunk): a resident
// may clear their OWN pass-history view at any time. This stamps
// residentClearedAt on their unit's visitor tokens — the resident portal
// list hides them (getResidentTokens) while the estate gate log / CSO
// audit chain and the retention purge are untouched: clearing a personal
// view NEVER deletes or edits the estate security record.
export const clearMyVisitorPassHistory = mutation({
  args: {
    firmId: v.string(),
    residentId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx: any, args) => {
    // Same strict identity contract as getResidentTokens: bearer session,
    // own tokens only, firm match, suspension check.
    const user: any = await resolveCaller(ctx, {
      sessionToken: args.sessionToken,
      userId: args.residentId,
    });
    if (!user) throw new Error("Unauthenticated: user account not found.");
    if (String(user._id) !== args.residentId) {
      throw new Error("Not authorized: you can only clear your own pass history.");
    }
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    const suspension = await ctx.db
      .query("suspendedUsers")
      .withIndex("by_user", (q: any) => q.eq("userId", user._id))
      .first();
    if (suspension) {
      throw new Error(`Account suspended: ${suspension.reason || "Contact support."}`);
    }

    const now = Date.now();
    const tokens: any[] = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_firm_resident", (q: any) => q.eq("firmId", args.firmId).eq("residentId", args.residentId))
      .collect();
    // Only stamp rows not already cleared; LIVE passes keep functioning at
    // the gate either way (this is a VIEW flag, never an access revocation).
    let cleared = 0;
    for (const t of tokens) {
      if (t.residentClearedAt) continue;
      await ctx.db.patch(t._id, { residentClearedAt: now });
      cleared++;
    }

    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: user._id,
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "clear_view",
        resource: "visitor_tokens",
        metadata: { residentId: args.residentId, cleared, viewOnly: true },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    return { success: true, cleared };
  },
});

// ─── Query: Get Gatehouse Logs (for a property) ──────────────────────────
// PUBLIC endpoint (used by /gatehouse tablets without login — by design).
// SECURITY: returns a MINIMAL projection. The full token document contains
// PII (visitor phone, resident ids, delivery details) that the gatehouse UI
// never displays — leaking it to an unauthenticated caller who knows a
// propertyId was an information-disclosure hole. Only the fields the
// gatehouse board actually renders are returned.

export const getGatehouseLogs = mutation({
  // ROUND 20: was a `query` — the write-based throttle below is illegal in
  // a read-only Convex query and threw on every call in production.
  args: {
    propertyId: v.string(),
    date: v.optional(v.string()), // YYYY-MM-DD, defaults to today
    stationToken: v.optional(v.string()), // TASK 94: station session when the property is locked
  },
  handler: async (ctx, args) => {
    // ── ROUND A (C8): same minimal projection as before (this board is
    //    public-by-design for the gatehouse tablet), now throttled.
    const allowed = await checkRateLimit(ctx, `vms-logs:${args.propertyId}`, 60, 60_000);
    if (!allowed) {
      throw new Error("Too many requests. Please wait a moment and try again.");
    }
    // ─── VMS ENTITLEMENT GATE (2026-11-27) — capability + add-on.
    await assertVmsEntitlementForProperty(ctx, args.propertyId, true);
    // ── TASK 94: gatehouse station lock.
    // ── ATR-08 residual (platform audit 2026-12-10): the access MODE now
    //    decides code visibility. STATION properties (a gatehouse account
    //    exists) only serve logs to a VERIFIED station session — full codes.
    //    LEGACY properties (anonymous tablet surface) get the board WITHOUT
    //    harvestable codes: tokenCode is masked to its first two characters
    //    so a pass can be visually recognised but the endpoint can no longer
    //    be anonymously polled for every active code (60/min rate limit
    //    + VMS entitlement gate still apply). Visitor verification on legacy
    //    properties goes through the rate-limited verifyVisitorToken path.
    const accessMode = await gatehouseAccessState(ctx, args.propertyId, args.stationToken);
    const codesVisible = accessMode === "station";
    const targetDate = args.date || gateLogToday();
    const dayStart = visitDayStartMs(targetDate);
    const dayEnd = dayStart + 24 * 60 * 60 * 1000;

    const tokens = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_property", (q: any) => q.eq("propertyId", args.propertyId))
      .filter((q: any) =>
        q.gte(q.field("createdAt"), dayStart) &&
        q.lt(q.field("createdAt"), dayEnd)
      )
      .collect();

    // Minimal projection — gatehouse board needs only these fields
    const projected = tokens.map((t: any) => ({
      _id: t._id,
      visitorName: t.visitorName,
      // ATR-08 residual: full codes only through a verified station session;
      // the anonymous legacy surface gets a recognisable prefix + mask.
      tokenCode: codesVisible
        ? t.tokenCode
        : `${String(t.tokenCode || "").slice(0, 2)}••••${String(t.tokenCode || "").slice(-1)}`,
      passCategory: t.passCategory ?? "visitor",   // TASK 94: STAFF badge at the gate
      staffRole: t.staffRole,
      checkedInAt: t.checkedInAt,
      checkedOutAt: t.checkedOutAt,
      status: t.status,
    }));

    // Sort by checkedInAt desc (most recent first), tokens without check-in at the end
    return projected.sort((a: any, b: any) => {
      const aTime = a.checkedInAt || 0;
      const bTime = b.checkedInAt || 0;
      return bTime - aTime;
    });
  },
});

// ─── Query: Get Properties for Gatekeeper ────────────────────────────────
// Returns all properties for a firm so the gatekeeper can select their estate
// ROUND 20: `query` → `mutation` — the throttle writes, and writes are
// illegal in a Convex query, so every call threw in production and took
// the whole Security & Access page (and the gatehouse estate picker)
// into the error boundary after its first paint. Callers load it once
// on mount instead of subscribing (src/hooks/useGatehouseProperties.ts).

export const getGatekeeperProperties = mutation({
  args: { firmId: v.string() },
  handler: async (ctx, args) => {
    // ── ROUND A (C8): this was a fully public directory of firm property
    //    names + addresses. The estate picker only needs names; the
    //    address is dropped from the response and the listing is throttled
    //    (30/min per firm) to stop scripted enumeration.
    const allowed = await checkRateLimit(ctx, `vms-properties:${args.firmId}`, 30, 60_000);
    if (!allowed) {
      throw new Error("Too many requests. Please wait a moment and try again.");
    }
    // ─── VMS ENTITLEMENT GATE (2026-11-27) — the gatehouse estate picker is
    //    a VMS surface: capability + add-on required.
    await assertVmsEntitlement(ctx, args.firmId);
    const properties = await ctx.db
      .query("properties")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();

    return properties.map((p: any) => ({
      id: p._id,
      name: p.name,
    }));
  },
});

// ─── Cron: Cleanup Expired Tokens ────────────────────────────────────────
// Runs every 15 minutes, marks tokens as "expired" past their grace period

export const cleanupExpiredTokens = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();

    // Find all active tokens whose expiry + grace period has passed
    const activeTokens = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_status", (q: any) => q.eq("status", "active"))
      .collect();

    let expiredCount = 0;
    for (const token of activeTokens) {
      const graceMs = (token.gracePeriodMinutes || 30) * 60 * 1000;
      const validUntil = token.expiresAt + graceMs;

      if (now > validUntil) {
        await ctx.db.patch(token._id, {
          status: "expired",
          updatedAt: now,
        });
        expiredCount++;
      }
    }

    return { expiredCount };
  },
});

// ═══════════════════════════════════════════════════════════════════════════
// ROUND SENTRY — §3 gatehouse operations, §5 estate-admin reports
// ═══════════════════════════════════════════════════════════════════════════

// ─── Mutation: Record Denied Entry (§3, §5) ──────────────────────────────
// PUBLIC (gatehouse tablet, no login) but rate-limited. The gatekeeper
// records a refusal AT THE GATE: it lands in securityEvents as a
// 'sentry_denied_entry' row (the denied-entry report reads these) with a
// minimal payload — property, the identifier that was presented (code OR
// passRef, never both echoed with PII), the announced name, one reason.
// If the presented identifier matches a known token, its id is attached
// for the join; we do NOT mutate the token's lifecycle (a denial at the
// gate does not consume or revoke the pass).
export const recordDeniedEntry = mutation({
  args: {
    propertyId: v.string(),
    propertyName: v.optional(v.string()),
    tokenCode: v.optional(v.string()),
    passRef: v.optional(v.string()),
    visitorName: v.optional(v.string()),   // as announced at the gate
    reason: v.string(),                    // free text, ≤200 chars
    gatekeeperName: v.optional(v.string()),
    stationToken: v.optional(v.string()), // TASK 94: station session when the property is locked
  },
  handler: async (ctx, args) => {
    const allowed = await checkRateLimit(ctx, `vms-denied:${args.propertyId}`, 30, 60_000);
    if (!allowed) {
      throw new Error("Too many requests. Please wait a moment and try again.");
    }
    // ─── VMS ENTITLEMENT GATE (2026-11-27) — capability + add-on.
    await assertVmsEntitlementForProperty(ctx, args.propertyId, true);
    // ── TASK 94: gatehouse station lock.
    await requireGatehouseAccess(ctx, args.propertyId, args.stationToken);

    const code = args.tokenCode?.trim() || undefined;
    const ref = args.passRef?.trim().toUpperCase() || undefined;
    if (!args.reason?.trim()) throw new Error("A reason is required to record a denial.");

    // Best-effort join to a token row (id only — no lifecycle change)
    let tokenId: string | undefined;
    if (ref) {
      const byRef = await ctx.db
        .query("visitor_tokens")
        .withIndex("by_property_passref", (q: any) => q.eq("propertyId", args.propertyId).eq("passRef", ref))
        .first();
      if (byRef) tokenId = byRef._id;
    }
    if (!tokenId && code) {
      const byCode = await ctx.db
        .query("visitor_tokens")
        .withIndex("by_property_code", (q: any) => q.eq("propertyId", args.propertyId).eq("tokenCode", code))
        .first();
      if (byCode) tokenId = byCode._id;
    }

    await ctx.db.insert("securityEvents", {
      // H-3: denied entries are firm-attributed (the security report
      // filters swept rows by firm — unattributed rows leak elsewhere).
      firmId: await resolvePropertyFirmId(ctx, args.propertyId),
      eventType: "sentry_denied_entry",
      details: JSON.stringify({
        propertyId: args.propertyId,
        propertyName: args.propertyName ?? null,
        tokenCode: code ?? null,
        passRef: ref ?? null,
        tokenId: tokenId ?? null,
        visitorName: args.visitorName?.trim().slice(0, 80) || null,
        reason: args.reason.trim().slice(0, 200),
        gatekeeper: args.gatekeeperName || null,
      }),
      timestamp: Date.now(),
    });

    return { success: true, tokenId: tokenId ?? null };
  },
});

// ─── Query: Search Expected Visitors (§3) ────────────────────────────────
// PUBLIC (gatehouse). One box, two dimensions: matches the visitor NAME
// (case-insensitive contains) or an exact/-prefix code|passRef. Returns
// the same minimal projection as getGatehouseLogs plus expectedArrival +
// accessNote (the "relevant access instructions" the brief asks for).
export const searchExpectedVisitors = mutation({
  // ROUND 20: was a `query` — the write-based throttle is illegal in a
  // read-only Convex query and threw on every search in production.
  args: {
    propertyId: v.string(),
    date: v.optional(v.string()),      // YYYY-MM-DD; defaults to today
    term: v.string(),                 // name / code / passRef (≥2 chars)
    stationToken: v.optional(v.string()), // TASK 94: station session when the property is locked
  },
  handler: async (ctx, args) => {
    const allowed = await checkRateLimit(ctx, `vms-search:${args.propertyId}`, 30, 60_000);
    if (!allowed) {
      throw new Error("Too many searches. Please wait a moment and try again.");
    }
    // ─── VMS ENTITLEMENT GATE (2026-11-27) — capability + add-on.
    await assertVmsEntitlementForProperty(ctx, args.propertyId, true);
    // ── TASK 94: gatehouse station lock.
    await gatehouseAccessState(ctx, args.propertyId, args.stationToken);
    const term = args.term.trim();
    if (term.length < 2) return [];

    const targetDate = args.date || new Date().toISOString().split("T")[0];
    const rows = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_property", (q: any) => q.eq("propertyId", args.propertyId))
      .filter((q: any) => q.eq(q.field("visitDate"), targetDate))
      .collect();

    const needle = term.toLowerCase();
    const hits = rows.filter((t: any) => {
      const nameHit = (t.visitorName || "").toLowerCase().includes(needle);
      const codeHit = (t.tokenCode || "").startsWith(term.replace(/\s+/g, ""));
      const refHit = (t.passRef || "").toUpperCase().startsWith(term.toUpperCase());
      return nameHit || codeHit || refHit;
    });

    // ─── DUPLICATE COLLAPSE (owner report 2026-12-08): legacy data may hold
    // several passes for one visitor + day (the pre-guard era). The gate
    // sees ONE row per visitor — the ACTIVE pass when one exists, else the
    // most recent — so staff never check the same visit in twice.
    const byVisitor = new Map<string, any[]>();
    for (const t of hits) {
      const key = `${(t.visitorName || "").toLowerCase()}|${t.visitorPhone || ""}`;
      const list = byVisitor.get(key) || [];
      list.push(t);
      byVisitor.set(key, list);
    }
    const collapsed: any[] = [];
    for (const list of byVisitor.values()) {
      const preferred =
        list.find((t) => t.status === "active") ||
        list.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
      collapsed.push({ ...preferred, duplicatePassCount: list.length });
    }

    return collapsed
      .map((t: any) => ({
        visitorName: t.visitorName,
        tokenCode: t.tokenCode,
        passRef: t.passRef,
        unitName: t.unitName,
        residentName: t.residentName,
        passCategory: t.passCategory ?? "visitor",   // TASK 94: STAFF badge at the gate
        staffRole: t.staffRole,
        status: t.status,
        expectedArrival: t.expectedArrival,
        accessNote: t.accessNote,
        visitDate: t.visitDate,
        expiresAt: t.expiresAt,
        checkedInAt: t.checkedInAt,
        checkedOutAt: t.checkedOutAt,
      }))
      .sort((a: any, b: any) => (b.checkedInAt || 0) - (a.checkedInAt || 0))
      .slice(0, 25);
  },
});

// ─── Estate-admin reports (§5) ───────────────────────────────────────────
// Mutations (not queries) on purpose: each run FIRST writes an audit_logs
// row (who pulled which report, when, scope) and then returns the data —
// the audit trail the brief §4/§7.10 demands. Auth: requireFirmUser
// (bearer session, firm-scoped) — the gatehouse public endpoints never
// reach these.

async function reportAudit(
  ctx: any,
  user: any,
  report: string,
  scope: Record<string, any>,
): Promise<void> {
  try {
    await ctx.db.insert("audit_logs", {
      firmId: user.firmId,
      actorId: user._id,
      actorName: user.name || user.email || "",
      actorRole: user.role || "firm_user",
      action: "read",
      resource: "sentry_report",
      resourceId: report,
      metadata: { report, ...scope },
      timestamp: Date.now(),
    });
  } catch { /* best-effort audit; the report still returns */ }
}

const REPORT_PROJECTION = (t: any) => ({
  visitorName: t.visitorName,
  unitName: t.unitName,
  residentName: t.residentName,
  tokenCode: t.tokenCode,
  passRef: t.passRef,
  status: t.status,
  visitDate: t.visitDate,
  expectedArrival: t.expectedArrival,
  accessNote: t.accessNote,
  expiresAt: t.expiresAt,
  checkedInAt: t.checkedInAt,
  checkedInBy: t.checkedInBy,
  checkedOutAt: t.checkedOutAt,
  revokedAt: t.revokedAt,
  revokedReason: t.revokedReason,
  createdAt: t.createdAt,
});

// 5a — Daily visitor log: everyone whose pass is FOR the given date
// (visitDate-scoped, unlike the gatehouse board's createdAt filter).
export const getSentryDailyReport = mutation({
  args: {
    propertyId: v.optional(v.string()),
    date: v.string(),                   // YYYY-MM-DD
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    // ─── VMS ENTITLEMENT GATE (2026-11-27) — reports are VMS surfaces.
    await assertVmsEntitlement(ctx, String(user.firmId || ''));
    await reportAudit(ctx, user, "daily", { propertyId: args.propertyId ?? "all", date: args.date });

    let rows: any[] = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_firm", (q: any) => q.eq("firmId", user.firmId))
      .filter((q: any) => q.eq(q.field("visitDate"), args.date))
      .collect();
    if (args.propertyId) rows = rows.filter((t: any) => t.propertyId === args.propertyId);

    const counts = { expected: 0, onSite: 0, completed: 0, expired: 0, revoked: 0, active: 0 };
    for (const t of rows) {
      if (t.checkedInAt && !t.checkedOutAt) counts.onSite++;
      else if (t.checkedInAt && t.checkedOutAt) counts.completed++;
      else if (t.status === "expired") counts.expired++;
      else if (t.status === "revoked") counts.revoked++;
      else if (t.status === "active") { counts.expected++; counts.active++; }
    }

    return {
      date: args.date,
      counts,
      visitors: rows.map(REPORT_PROJECTION).sort((a: any, b: any) => (b.checkedInAt || 0) - (a.checkedInAt || 0)),
    };
  },
});

// 5b — Currently on-site across the estate (checked in, not yet out).
export const getSentryOnSite = mutation({
  args: {
    propertyId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    // ─── VMS ENTITLEMENT GATE (2026-11-27) — reports are VMS surfaces.
    await assertVmsEntitlement(ctx, String(user.firmId || ''));
    await reportAudit(ctx, user, "on_site", { propertyId: args.propertyId ?? "all" });

    const rows: any[] = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_firm", (q: any) => q.eq("firmId", user.firmId))
      .collect();
    const onSite = rows.filter(
      (t: any) => t.checkedInAt && !t.checkedOutAt && (!args.propertyId || t.propertyId === args.propertyId),
    );
    return onSite.map(REPORT_PROJECTION).sort((a: any, b: any) => (b.checkedInAt || 0) - (a.checkedInAt || 0));
  },
});

// 5c — Historical access records over a date range (visitDate-scoped).
export const getSentryHistorical = mutation({
  args: {
    from: v.string(),                   // YYYY-MM-DD inclusive
    to: v.string(),                     // YYYY-MM-DD inclusive
    propertyId: v.optional(v.string()),
    limit: v.optional(v.number()),      // default 200, max 500
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    // ─── VMS ENTITLEMENT GATE (2026-11-27) — reports are VMS surfaces.
    await assertVmsEntitlement(ctx, String(user.firmId || ''));
    const cap = Math.min(Math.max(args.limit ?? 200, 1), 500);
    await reportAudit(ctx, user, "historical", { from: args.from, to: args.to, propertyId: args.propertyId ?? "all", limit: cap });

    const rows: any[] = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_firm", (q: any) => q.eq("firmId", user.firmId))
      .collect();
    const scoped = rows.filter(
      (t: any) =>
        t.visitDate >= args.from &&
        t.visitDate <= args.to &&
        (!args.propertyId || t.propertyId === args.propertyId),
    );
    return {
      total: scoped.length,
      truncated: scoped.length > cap,
      records: scoped
        .sort((a: any, b: any) => (b.checkedInAt || b.createdAt || 0) - (a.checkedInAt || a.createdAt || 0))
        .slice(0, cap)
        .map(REPORT_PROJECTION),
    };
  },
});

// 5d — Denied entries + unauthorised/expired pass attempts + verify throttle
// events, over a timestamp range. Reads securityEvents only (the token
// lifecycle is already covered by 5a/5c).
export const getSentrySecurityReport = mutation({
  args: {
    from: v.number(),                   // Unix ms inclusive
    to: v.number(),                     // Unix ms inclusive
    propertyId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    // ─── VMS ENTITLEMENT GATE (2026-11-27) — reports are VMS surfaces.
    await assertVmsEntitlement(ctx, String(user.firmId || ''));
    await reportAudit(ctx, user, "security", { from: args.from, to: args.to, propertyId: args.propertyId ?? "all" });

    const events: any[] = await ctx.db
      .query("securityEvents")
      .withIndex("by_firm", (q: any) => q.eq("firmId", user.firmId))
      .collect();
    // by_firm only covers rows written WITH a firmId. The type-index sweep
    // below widens the net for rows whose firm was unknown at write time —
    // H-3 FIX (Sentry Access, 2026-12-20): every swept row must ALSO carry
    // THIS firm's id. Previously rows written without a firmId (denied
    // entries, throttles, gate rejections) were returned to ANY entitled
    // firm — including other estates' attempted codes in their details.
    // Rows still missing a firmId (all pre-fix rows) are dropped here and
    // fade out as the post-fix writes age in.
    const globalish: any[] = (await ctx.db
      .query("securityEvents")
      .withIndex("by_type", (q: any) => q.eq("eventType", "sentry_denied_entry"))
      .collect()).concat(
      await ctx.db.query("securityEvents")
        .withIndex("by_type", (q: any) => q.eq("eventType", "sentry_pass_attempt_rejected"))
        .collect(),
    ).concat(
      await ctx.db.query("securityEvents")
        .withIndex("by_type", (q: any) => q.eq("eventType", "rate_limit_exceeded"))
        .collect(),
    ).filter((e: any) => String(e.firmId ?? "") === String(user.firmId));

    const seen = new Set<string>();
    const all = [...events, ...globalish].filter((e: any) => {
      const key = String(e._id ?? `${e.eventType}:${e.timestamp}:${e.details ?? ""}`);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const parsed = all
      .filter((e: any) => e.timestamp >= args.from && e.timestamp <= args.to)
      .filter((e: any) => {
        if (e.eventType !== "sentry_denied_entry" && e.eventType !== "sentry_pass_attempt_rejected" && e.eventType !== "rate_limit_exceeded") return false;
        if (e.eventType === "rate_limit_exceeded" && !(String(e.details ?? "").includes("vms-"))) return false;
        return true;
      })
      .map((e: any) => {
        let detail: any = null;
        try { detail = e.details ? JSON.parse(e.details) : null; } catch { detail = null; }
        const scopeOk = !args.propertyId || (detail && detail.propertyId === args.propertyId) || (e.eventType === "rate_limit_exceeded" && String(e.details ?? "").includes(args.propertyId) === true);
        if (!scopeOk) return null;
        return {
          eventType: e.eventType,
          timestamp: e.timestamp,
          detail,
          raw: e.eventType === "rate_limit_exceeded" ? (e.details ?? null) : null,
        };
      })
      .filter(Boolean)
      .sort((a: any, b: any) => b.timestamp - a.timestamp);

    const counts = {
      denied: parsed.filter((p: any) => p.eventType === "sentry_denied_entry").length,
      rejectedPassAttempts: parsed.filter((p: any) => p.eventType === "sentry_pass_attempt_rejected").length,
      throttled: parsed.filter((p: any) => p.eventType === "rate_limit_exceeded").length,
    };
    return { counts, events: parsed.slice(0, 300) };
  },
});

// ═══════════════════════════════════════════════════════════════════════════
// TASK 94 (2026-11-25) — QUIET IN-HOUSE STAFF TIME-TRACKING (Sentry Pass §2
// repurposed per the owner's direction). Pass-request capability is NOT a
// visitor-facing gate workflow any more: residents' guests get their pass
// from the resident (the primary dispatch flow above), and code issuance
// for workers/service staff lives HERE — quiet, estate-admin-scoped, no
// WhatsApp, arrival + departure stamped by the SAME gate check-in /
// check-out the visitor passes already use.
// ═══════════════════════════════════════════════════════════════════════════

// ─── Mutation: issueStaffPass (estate admin, requireFirmUser) ────────────
// Issues a worker's pass: a visitor_tokens row with passCategory 'staff',
// minted through the IDENTICAL billing gate + unique-code + passRef rules
// as the resident flow. The worker presents the 6-digit code (or passRef)
// at the gate; check-in/check-out logs arrival/departure; the admin sees
// the movement log via getStaffAttendance. residentId is bound to the
// ISSUING ADMIN so they can revoke their own staff passes through the
// existing revokeVisitorToken possession check.
export const issueStaffPass = mutation({
  args: {
    firmId: v.string(),
    propertyId: v.string(),
    staffName: v.string(),
    staffRole: v.optional(v.string()),       // 'Cleaner', 'Security', 'Technician'…
    visitDate: v.string(),                   // YYYY-MM-DD
    expiryWindowHours: v.number(),           // 1–24
    accessNote: v.optional(v.string()),     // ≤120 chars, gate instructions
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }

    // Same VMS add-on billing gate as every other pass issuance.
    await assertVmsEntitlement(ctx, args.firmId);

    const property: any = await ctx.db.get(args.propertyId as any);
    if (!property || property.firmId !== args.firmId) {
      throw new Error("Property not found in this firm — pick one of your estates.");
    }

    const staffName = args.staffName?.trim().slice(0, 80);
    if (!staffName) throw new Error("Worker name is required.");
    const staffRole = args.staffRole?.trim().slice(0, 40) || undefined;
    const accessNote = args.accessNote?.trim().slice(0, 120) || undefined;

    const window = Math.min(Math.max(args.expiryWindowHours, 1), 24);
    const tokenCode = await generateUniqueCode(ctx, args.propertyId);
    let passRef = generatePassRef();
    for (let i = 0; i < 3; i++) {
      const clash = await ctx.db
        .query("visitor_tokens")
        .withIndex("by_property_passref", (q: any) => q.eq("propertyId", args.propertyId).eq("passRef", passRef))
        .first();
      if (!clash) break;
      passRef = generatePassRef();
    }

    // ── EXPIRY ANCHOR (Unified Pass fix, 2026-12-15): same-day staff
    // passes anchor at NOW (see generateVisitorToken); future-dated staff
    // passes keep the visitDate 00:00 anchor.
    const visitStartMs = visitDayStartMs(args.visitDate);
    if (Number.isNaN(visitStartMs)) throw new Error("Invalid visit date — use YYYY-MM-DD.");
    const expiresAt = Math.max(visitStartMs, Date.now()) + window * 60 * 60 * 1000;

    const portalSettings = await ctx.db
      .query("portal_settings")
      .withIndex("by_firm", (q) => q.eq("firmId", args.firmId))
      .first();
    const gracePeriodMinutes = portalSettings?.vmsGracePeriodMinutes ?? 30;

    const now = Date.now();
    const tokenId = await ctx.db.insert("visitor_tokens", {
      firmId: args.firmId,
      propertyId: args.propertyId,
      propertyName: property.name,
      propertyAddress: property.address,
      residentId: String(user._id),          // issuing admin (revocation possession)
      residentName: `${user.name || user.email || ""} (estate admin)`,
      residentPhone: undefined,
      visitorName: staffName,                // the WORKER's name — shown at the gate
      visitorPhone: "",                     // quiet: no WhatsApp dispatch, ever
      passCategory: "staff",
      issuedBy: String(user._id),
      issuedByName: user.name || user.email || "",
      staffRole,
      expectedArrival: undefined,
      accessNote,
      tokenCode,
      passRef,
      deliveryMethod: "none",
      status: "active",
      visitDate: args.visitDate,
      expiresAt,
      expiryWindowHours: window,
      gracePeriodMinutes,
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
        resource: "sentry_staff_pass",
        resourceId: String(tokenId),
        metadata: { staffName, staffRole: staffRole ?? null, propertyId: args.propertyId, visitDate: args.visitDate },
        timestamp: now,
      });
    } catch { /* best-effort audit */ }

    return {
      tokenId: String(tokenId),
      tokenCode,
      passRef,
      staffName,
      staffRole,
      visitDate: args.visitDate,
      expiresAt,
    };
  },
});

// ─── Mutation: getStaffAttendance (estate admin, requireFirmUser) ────────
// The quiet movement/attendance log: every staff pass in a date range with
// arrival (checkedInAt) / departure (checkedOutAt) + duration, plus a
// per-worker-per-day rollup. Audit-logged like the §5 reports.
export const getStaffAttendance = mutation({
  args: {
    firmId: v.string(),
    from: v.string(),                        // YYYY-MM-DD inclusive
    to: v.string(),                          // YYYY-MM-DD inclusive
    propertyId: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    if (user.firmId && user.firmId !== args.firmId) {
      throw new Error("Not authorized: firm mismatch.");
    }
    // ─── VMS ENTITLEMENT GATE (2026-11-27) — attendance is a VMS surface.
    await assertVmsEntitlement(ctx, args.firmId);
    try {
      await ctx.db.insert("audit_logs", {
        firmId: args.firmId,
        actorId: user._id,
        actorName: user.name || user.email || "",
        actorRole: user.role || "firm_user",
        action: "read",
        resource: "sentry_report",
        resourceId: "staff_attendance",
        metadata: { from: args.from, to: args.to, propertyId: args.propertyId ?? "all" },
        timestamp: Date.now(),
      });
    } catch { /* best-effort audit */ }

    const rows: any[] = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_firm_category", (q: any) => q.eq("firmId", args.firmId).eq("passCategory", "staff"))
      .collect();

    const scoped = rows.filter(
      (t: any) =>
        t.visitDate >= args.from &&
        t.visitDate <= args.to &&
        (!args.propertyId || t.propertyId === args.propertyId),
    );

    const records = scoped
      .sort((a: any, b: any) => (a.visitDate || "").localeCompare(b.visitDate || "") || (a.createdAt || 0) - (b.createdAt || 0))
      .map((t: any) => ({
        staffName: t.visitorName,
        staffRole: t.staffRole,
        propertyName: t.propertyName,
        propertyId: t.propertyId,
        tokenCode: t.tokenCode,
        passRef: t.passRef,
        visitDate: t.visitDate,
        issuedByName: t.issuedByName,
        status: t.status,
        arrivedAt: t.checkedInAt ?? null,
        departedAt: t.checkedOutAt ?? null,
        durationMinutes:
          t.checkedInAt && t.checkedOutAt
            ? Math.round((t.checkedOutAt - t.checkedInAt) / 60000)
            : null,
        expiredAt: t.expiresAt,
        revoked: t.status === "revoked",
      }));

    // Per worker per day rollup: first arrival, last departure, entries.
    const rollup = new Map<string, {
      staffName: string; visitDate: string; firstArrivedAt: number | null;
      lastDepartedAt: number | null; entries: number;
    }>();
    for (const r of records) {
      const key = `${r.staffName}|${r.visitDate}`;
      const cur = rollup.get(key) ?? {
        staffName: r.staffName, visitDate: r.visitDate,
        firstArrivedAt: r.arrivedAt, lastDepartedAt: r.departedAt, entries: 0,
      };
      cur.entries += 1;
      if (r.arrivedAt != null && (cur.firstArrivedAt == null || r.arrivedAt < cur.firstArrivedAt)) cur.firstArrivedAt = r.arrivedAt;
      if (r.departedAt != null && (cur.lastDepartedAt == null || r.departedAt > cur.lastDepartedAt)) cur.lastDepartedAt = r.departedAt;
      rollup.set(key, cur);
    }

    return {
      from: args.from,
      to: args.to,
      total: records.length,
      records,
      rollup: [...rollup.values()].sort(
        (a, b) => (a.visitDate || "").localeCompare(b.visitDate || "") || a.staffName.localeCompare(b.staffName),
      ),
    };
  },
});

/**
 * Internal snapshot read for the product-surface access resolver
 * (sessions.resolveProductSurfaceAccess). Returns the firm's read-only
 * Sentry entitlement state (vmsEntitlementSnapshotOf) — never a grant by
 * itself; the real assertVmsEntitlement gate still runs on every VMS call.
 * v.string() rather than v.id("firms"): the users table stores firmId as a
 * plain nullable string, so the resolver's value is not the branded Id
 * type; the only caller passes a firmId it read from a users row, and
 * db.get on a malformed id resolves null.
 */
export const resolveVmsEntitlementSnapshot = internalQuery({
  args: { firmId: v.string() },
  handler: async (ctx, args) => {
    const firm: any = await ctx.db.get(args.firmId as any);
    if (!firm) return null;
    return vmsEntitlementSnapshotOf(firm);
  },
});

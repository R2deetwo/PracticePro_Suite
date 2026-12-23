import { resolveUserBySessionToken } from "./sessions";

import { query, mutation, action, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { internal, api } from "./_generated/api";
import { getMaxUsersForFirm, resolveTierLimitsForFirm, effectiveFirmPlan, getDisplayPlan } from "./tierLimits";
import { randomHex } from "./secureRandom";

// ─── QUERY BOUNDING POLICY (Item 4, perf — 2026-09-12) ────────────────────────
// Every read in this module is BOUNDED. Founder analytics are PLATFORM-WIDE
// by nature (firms/users/matters/presence/analytics_events across all
// tenants) — each read carries a documented cap (500–5000) instead of an
// unbounded scan; KPIs computed from these reads are accurate up to the cap
// (documented truncation, never an OOM). Firm-scoped reads use by_firm with
// per-firm caps. No public function signature changed.

// ─── Platform Subscription Pricing ───────────────────────────────────
// PRIVACY: The founder dashboard ONLY tracks platform subscription
// revenue (what firms pay PracticePro). It does NOT track client-level
// invoices, accounts receivable, or any firm-internal financial data.
// That data belongs exclusively to the firm and is never exposed to
// the platform founder.
//
// These prices mirror src/constants/tiers.ts. If those change, update
// here too.
// PRICING AUDIT: Split into product-aware maps (Vega vs Atrium have different prices).
// Komplete is annual-only (monthly = 0).
const VEGA_PLAN_MONTHLY_PRICE: Record<string, number> = {
  Core: 0,
  Growth: 45000,
  Pro: 80000,
  Enterprise: 0,
};
const VEGA_PLAN_ANNUAL_PRICE: Record<string, number> = {
  Core: 0,
  Growth: 432000,
  Pro: 768000,
  Enterprise: 0,
};
const ATRIUM_PLAN_MONTHLY_PRICE: Record<string, number> = {
  // COMMERCIAL RESET 2026-12-22 — mirrors src/constants/tiers.ts ATRIUM_TIERS
  // (pinned by tests/unit/atriumCommercialReset.test.ts).
  Core: 29000,       // Starter
  Growth: 78000,
  Pro: 195000,
  Enterprise: 0,
};
const ATRIUM_PLAN_ANNUAL_PRICE: Record<string, number> = {
  Core: 290000,      // Starter
  Growth: 780000,
  Pro: 1950000,
  Enterprise: 0,
};
const KOMPLETE_ANNUAL_PRICE = 2500000;  // FIX: Repriced from 2.2M to 2.5M

/**
 * Calculate the platform subscription revenue for a single firm.
 * Returns the annualized revenue based on the firm's plan, product, and billing interval.
 * Returns 0 for Core (free) or unknown plans.
 * PRICING AUDIT: now product-aware (Vega vs Atrium have different prices).
 */
function calcPlatformRevenue(firm: any): number {
  const plan = firm.subscriptionPlan || 'Core';
  const interval = firm.billingInterval || 'monthly';
  const product = firm.product || 'legal';

  // Komplete (unified) is annual-only
  if (plan === 'Komplete' || product === 'unified') {
    return KOMPLETE_ANNUAL_PRICE;
  }

  // Product-aware pricing
  if (product === 'property' || product === 'atrium') {
    if (interval === 'annual') {
      return ATRIUM_PLAN_ANNUAL_PRICE[plan] || 0;
    }
    return (ATRIUM_PLAN_MONTHLY_PRICE[plan] || 0) * 12;
  }

  // Vega (legal) — default
  if (interval === 'annual') {
    return VEGA_PLAN_ANNUAL_PRICE[plan] || 0;
  }
  return (VEGA_PLAN_MONTHLY_PRICE[plan] || 0) * 12;
}

/**
 * Calculate the monthly platform subscription amount for a firm.
 * This is what the firm pays PracticePro per month.
 * PRICING AUDIT: now product-aware.
 */
function calcMonthlySubscription(firm: any): number {
  const plan = firm.subscriptionPlan || 'Core';
  const interval = firm.billingInterval || 'monthly';
  const product = firm.product || 'legal';

  // Komplete (unified) is annual-only
  if (plan === 'Komplete' || product === 'unified') {
    return Math.round(KOMPLETE_ANNUAL_PRICE / 12);
  }

  // Product-aware pricing
  if (product === 'property' || product === 'atrium') {
    if (interval === 'annual') {
      return Math.round((ATRIUM_PLAN_ANNUAL_PRICE[plan] || 0) / 12);
    }
    return ATRIUM_PLAN_MONTHLY_PRICE[plan] || 0;
  }

  // Vega (legal) — default
  if (interval === 'annual') {
    return Math.round((VEGA_PLAN_ANNUAL_PRICE[plan] || 0) / 12);
  }
  return VEGA_PLAN_MONTHLY_PRICE[plan] || 0;
}

/**
 * ADM-03 (platform audit 2026-12-10): subscription-state classifier.
 *
 * A firm counts toward REAL MRR / revenue only when it is neither on an
 * active trial nor suspended. Trials keep billingPlan at 'Core' (K-3), but
 * the revenue sums previously ran over EVERY firm at its plan list price —
 * so trial firms, pending cancellations and suspended/churned accounts all
 * inflated the platform's revenue picture (the audit's "MRR trial
 * inflation" finding). The unfiltered list-price sum is kept as a separate
 * PLAN-VALUE metric, never labelled revenue.
 */
function firmSubscriptionState(firm: any): "trial" | "suspended" | "paying" {
  const onTrial = !!(firm.trialEndsAt && firm.trialPlan && firm.trialEndsAt > Date.now());
  if (onTrial) return "trial";
  const status = String(firm.adminStatus || "active").toLowerCase();
  if (status === "suspended") return "suspended";
  return "paying";
}

function isPayingFirm(firm: any): boolean {
  return firmSubscriptionState(firm) === "paying";
}

/**
 * ADM-01 (platform audit 2026-12-10): server-side founder audit writer.
 *
 * Founder mutations previously logged their own actions via a CLIENT-called
 * mutation (logAdminAction → analytics_events) — a trail that existed only
 * when the UI remembered to call it. Every sensitive founder mutation now
 * writes an append-only audit_logs row SERVER-SIDE (best-effort: the audit
 * write must never break the action it witnesses). Rows land in the same
 * audit_logs table the gatehouse/VMS/consent writers use, and the founder
 * Audit Logs view reads them through getAuditTrail.
 */
async function logFounderAudit(
  ctx: any,
  founder: any,
  entry: {
    action: string;
    resource: string;
    resourceId?: string | null;
    resourceName?: string | null;
    targetFirmId?: string | null;
    metadata?: Record<string, any>;
  },
): Promise<void> {
  try {
    await ctx.db.insert("audit_logs", {
      firmId: entry.targetFirmId || "system",
      actorId: String(founder?._id || ""),
      actorName: founder?.name || founder?.email || "founder",
      actorRole: "Founder",
      action: entry.action,
      resource: entry.resource,
      resourceId: entry.resourceId ?? undefined,
      resourceName: entry.resourceName ?? undefined,
      metadata: entry.metadata ?? undefined,
      timestamp: Date.now(),
    });
  } catch (e) {
    console.warn("[logFounderAudit] audit insert failed:", e);
  }
}

/**
 * requireFounder — server-side access control for founder-only data.
 *
 * CRITICAL SECURITY: All founder metrics queries MUST call this helper
 * at the top of their handler. Without it, ANY authenticated user (or
 * even an unauthenticated user who knows the Convex URL) can call these
 * queries and see ALL firms, ALL users, ALL revenue, ALL matters —
 * which is a catastrophic data breach.
 *
 * ROLE SEPARATION:
 *   - role='Admin'  = firm-level admin (a law firm administrator).
 *                     These users manage their OWN firm in the consumer app.
 *                     They must NOT have access to platform-wide data.
 *   - role='Founder' = platform-level founder (PracticePro owner).
 *                     Only this role can access the Founder APK's dashboard.
 *
 * This helper:
 *   1. Looks up the caller by their tokenIdentifier (email).
 *   2. Verifies their role is exactly 'Founder'.
 *   3. Throws an Authorization error if not.
 */
export async function requireFounder(ctx: any, tokenIdentifier?: string, sessionToken?: string | null): Promise<any> {
  // R16b (plan Round 16): founder identity is SESSION-VERIFIED. The legacy
  // email-only form (caller-supplied tokenIdentifier) was spoofable — anyone
  // who knew the founder's email could suspend users, block IPs, flip
  // feature flags, and approve subscription requests. Burn-in style: no
  // legacy acceptance path. The tokenIdentifier parameter is kept in the
  // signature so call sites don't churn — it is IGNORED.
  if (!sessionToken) {
    throw new Error("Unauthenticated: a verified session is required. Please sign in again.");
  }
  const user: any = await resolveUserBySessionToken(ctx, sessionToken);
  if (!user) {
    throw new Error("Unauthenticated: the session token is invalid, expired, or revoked. Please sign in again.");
  }
  if (String(user.role || '') !== 'Founder') {
    throw new Error(`Unauthorized: founder access required. Your role is '${user.role || 'unknown'}'. Firm administrators must use the consumer app, not the Founder APK.`);
  }
  return user;
}

/**
 * query: getFounderMetrics
 * ENHANCED: Provides rich statistics for the Founder's Dashboard,
 * including practice area breakdowns, top firms, and daily growth curves.
 *
 * SECURITY: Requires admin authentication via tokenIdentifier.
 */
export const getFounderMetrics = query({
  args: { tokenIdentifier: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);
    // 1. Fetch data
    // PRIVACY: We do NOT fetch the invoices table. Client invoices are
    // private firm data and must never be exposed to the platform founder.
    // Platform revenue is calculated from subscription plans, not from
    // client billing.
    // Bounded platform reads (Item 4): KPIs are computed from at most these
    // caps — documented truncation, never an unbounded scan.
    const [events, firms, users, mattersAll] = await Promise.all([
      ctx.db.query("analytics_events").take(2000),
      ctx.db.query("firms").take(500),
      ctx.db.query("users").take(5000),
      ctx.db.query("matters").take(5000)
    ]);
    // ROUND 1-A2 (private-matter visibility): PRIVATE matters are excluded
    // from every founder aggregate — the founder is never an assignee, so
    // a private matter's existence is not platform data.
    const matters = (mattersAll as any[]).filter((m: any) => !m.isPrivate);

    // 2. Core KPIs
    // Filter out Founder role users — they're platform staff, not customers.
    const customerUsers = users.filter((u: any) => u.role !== 'Founder');
    const totalMatters = matters.length;
    const totalFirms = firms.length;
    const totalUsers = customerUsers.length;

    // PRIVACY: Platform subscription revenue — calculated from each firm's
    // subscription plan, NOT from client invoices. This is the only
    // financial data the founder should see: what firms pay PracticePro.
    // ADM-03 (platform audit 2026-12-10): the sums previously ran over EVERY
    // firm at list price — active trials and suspended/churned accounts
    // included — inflating MRR and annual revenue. Revenue now counts PAYING
    // firms only; the unfiltered list-price sum is kept as a clearly-labelled
    // plan-value companion metric.
    const payingFirms = firms.filter((f: any) => isPayingFirm(f));
    const platformRevenue = payingFirms.reduce((sum, f) => sum + calcPlatformRevenue(f), 0);
    const monthlyRecurringRevenue = payingFirms.reduce((sum, f) => sum + calcMonthlySubscription(f), 0);
    const planValueAllFirms = firms.reduce((sum, f) => sum + calcMonthlySubscription(f), 0);

    // 3. Practice Area Heatmap
    const areaMap: Record<string, number> = {};
    matters.forEach(m => {
        const area = m.type || "General";
        areaMap[area] = (areaMap[area] || 0) + 1;
    });
    const practiceAreaStats = Object.keys(areaMap).map(area => ({
        area,
        count: areaMap[area]
    })).sort((a, b) => b.count - a.count);

    // 4. Daily Growth History (Cumulative for last 30 days)
    const thirtyDaysAgo = Date.now() - (30 * 24 * 60 * 60 * 1000);
    const dailyGrowthMap: Record<string, number> = {};
    
    // Initialize last 30 days
    for (let i = 0; i < 30; i++) {
        const d = new Date(Date.now() - (i * 24 * 60 * 60 * 1000));
        dailyGrowthMap[d.toISOString().split('T')[0]] = 0;
    }

    matters.forEach(m => {
        const date = new Date(m._creationTime).toISOString().split('T')[0];
        if (dailyGrowthMap[date] !== undefined) {
            dailyGrowthMap[date]++;
        }
    });

    const dailyGrowth = Object.keys(dailyGrowthMap).sort().map(date => ({
        date,
        count: dailyGrowthMap[date]
    }));

    // 5. Top 5 Firms by Volume (includes product for filter)
    const firmMatters: Record<string, number> = {};
    matters.forEach(m => {
        if (m.firmId) firmMatters[m.firmId] = (firmMatters[m.firmId] || 0) + 1;
    });

    const topFirms = firms
        .map(f => ({
            name: f.name,
            matters: firmMatters[f._id] || 0,
            product: (f as any).product || 'unified',
        }))
        .sort((a, b) => b.matters - a.matters)
        .slice(0, 10);

    // ─── Per-product breakdown (legal / property / unified) ───────────
    // Includes per-product MRR and revenue so the dashboard can show
    // product-specific KPIs when the founder taps Atrium/Vega/Komplete.
    const PRODUCTS = ["legal", "property", "unified"] as const;
    const productBreakdown = PRODUCTS.map(product => {
      const productFirms = firms.filter((f: any) => (f.product || "unified") === product);
      const productFirmIds = new Set(productFirms.map((f: any) => f._id));
      const productUsers = users.filter((u: any) =>
        (u.product || "unified") === product || productFirmIds.has(u.firmId)
      );
      const productMatters = matters.filter((m: any) => productFirmIds.has(m.firmId));
      // ADM-03: per-product MRR/revenue count paying firms only (same rule
      // as the platform totals — trials and suspended firms excluded).
      const productPayingFirms = productFirms.filter((f: any) => isPayingFirm(f));
      const productMRR = productPayingFirms.reduce((sum, f) => sum + calcMonthlySubscription(f), 0);
      const productRevenue = productPayingFirms.reduce((sum, f) => sum + calcPlatformRevenue(f), 0);
      return {
        product,
        firms: productFirms.length,
        users: productUsers.length,
        matters: productMatters.length,
        mrr: productMRR,
        revenue: productRevenue,
      };
    });

    // 6. Active User Tracking (Last 24h)
    // Filter out Founder users — they're platform staff, not customers.
    const activeThreshold = Date.now() - (24 * 60 * 60 * 1000);
    // Phase 4 (perf): bounded read (was an unbounded presence collect)
    const presenceData = await ctx.db.query("presence").take(5000);
    const activeUserIds = new Set(presenceData.filter((p: any) => p.updatedAt > activeThreshold).map(p => p.userId));
    
    // Fallback: If no presence, show recent signups as active
    const activeUserList = customerUsers
        .filter((u: any) => activeUserIds.has(u._id) || (u._creationTime || 0) > activeThreshold)
        .map((u: any) => ({ name: u.email }));

    // ─── Recent Activity (filtered — no noise, no client data) ──────
    // Filter out:
    //   - Low-value events (logouts, page views, etc.)
    //   - Client-specific events (ALOA searches, chat messages, etc.)
    //     These are private to each firm and must NOT appear in the
    //     founder's audit log.
    const NOISE_PATTERNS = [
      'user_logout', 'page_view', 'sidebar_toggle', 'modal_open',
      'modal_close', 'notification_read', 'toast_dismissed',
      'Demo Signup', 'sendHeartbeat',
      // D15 usage telemetry: module_open is a high-volume counter event —
      // it feeds getModuleUsageSummary's aggregate, not this audit feed.
      'module_open',
      // Client-specific events — must not appear in admin app
      'aloa', 'search', 'chat_message', 'draft_generated',
      'ai_request', 'gemini', 'citation', 'research_',
      'document_generated', 'form_submit',
    ];
    const isNoise = (eventStr: string) => {
      const lower = (eventStr || '').toLowerCase();
      return NOISE_PATTERNS.some(n => lower.includes(n.toLowerCase()));
    };

    // ─── Resolve user IDs to emails for readability ───────────────────
    // Build a lookup map from userId → email so the audit log shows
    // "john@example.com" instead of raw Convex IDs like "k7m2n3...".
    const userEmailMap = new Map<string, string>();
    users.forEach((u: any) => {
      const id = String(u._id || u.id || '');
      if (id && u.email) userEmailMap.set(id, u.email);
    });

    const meaningfulEvents = events
      .filter((e: any) => !isNoise(e.event || ''))
      .map((e: any) => ({
        ...e,
        actorEmail: userEmailMap.get(String(e.userId || '')) || null,
      }))
      .sort((a: any, b: any) => (b.timestamp || b._creationTime || 0) - (a.timestamp || a._creationTime || 0))
      .slice(0, 50);

    return {
      totalMatters,
      totalFirms,
      totalUsers,
      // PRIVACY: Platform subscription revenue, NOT client invoice totals.
      platformRevenue,           // Annualized platform revenue (PAYING firms only — ADM-03)
      monthlyRecurringRevenue,   // MRR — what PAYING firms pay PracticePro per month (trials/suspended excluded — ADM-03)
      planValueAllFirms,         // ADM-03 companion: list-price sum over ALL firms incl. trials/suspended — plan value, NOT revenue
      payingFirmCount: payingFirms.length,
      trialFirmCount: firms.filter((f: any) => firmSubscriptionState(f) === "trial").length,
      suspendedFirmCount: firms.filter((f: any) => firmSubscriptionState(f) === "suspended").length,
      productBreakdown,          // Per-product metrics including MRR (paying firms only)
      practiceAreaStats,
      dailyGrowth,
      topFirms,
      activeUserList,
      recentActivity: meaningfulEvents,
      lastUpdated: new Date().toISOString()
    };
  },
});

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * Seven requireFounder-gated orphans removed (this record covers triggerManualRefresh, recordFounderSignalSeen, cleanupDuplicateBroadcastNotifications, globalSearch, setFeatureFlag, getFeatureFlags, getVisitorAnalytics): all had zero product callers — the Founder App never shipped surfaces for them. The wired founder console functions (getSecurityEventsForAdmin, getAllPresenceForAdmin, the approvals, the metrics feeds) are untouched.
 */

/**
 * query: getAllFirmsForAdmin
 * Returns all firms enriched with their users, matter counts, and
 * PLATFORM-ONLY subscription billing fields.
 *
 * PRIVACY: This query does NOT fetch or return client-level invoices,
 * accounts receivable, or any firm-internal financial data. The only
 * financial data returned is the firm's platform subscription status
 * (what they pay PracticePro). Client financials are private to each
 * firm and are never exposed to the platform founder.
 */
export const getAllFirmsForAdmin = query({
  args: { tokenIdentifier: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);
    try {
      const fetchTable = async (table: string) => {
        try {
          // Bounded dump (Item 4): founder table browser reads at most 1000 rows.
          return await ctx.db.query(table as any).take(1000);
        } catch (e) {
          console.warn(`[Convex] Could not fetch ${table}:`, e);
          return [];
        }
      };

      // PRIVACY: We do NOT fetch the invoices table. Client invoices are
      // private firm data. Platform billing is calculated from the firm's
      // subscription plan, not from client billing records.
      const [firms, users, matters] = await Promise.all([
        fetchTable("firms"),
        fetchTable("users"),
        fetchTable("matters"),
      ]);

      return firms.map((firm: any) => {
        const firmUsers = users.filter((u: any) => u.firmId === firm._id || (u.joinedFirmIds && Array.isArray(u.joinedFirmIds) && u.joinedFirmIds.includes(firm._id)));
        const firmMatters = matters.filter((m: any) => m.firmId === firm._id);
        const adminUser = firmUsers.find((u: any) => u.role === 'Admin');

        // Platform subscription data (what the firm pays PracticePro)
        const monthlySubscription = calcMonthlySubscription(firm);
        const annualSubscription = calcPlatformRevenue(firm);

        return {
          id: firm._id,
          firmName: firm.name || 'Unnamed Firm',
          adminEmail: adminUser?.email || adminUser?.tokenIdentifier || firm.createdBy || 'unknown',
          // K-3: trial-aware — a firm trialing Komplete displays Enterprise
          // for the trial window; a unified firm on a lower plan displays its
          // REAL plan (the honest state post-trial).
          plan: getDisplayPlan(effectiveFirmPlan(firm as any), firm.product),
          status: firm.adminStatus || 'active',
          product: firm.product || 'legal', // actual product: 'legal' | 'property' | 'unified'
          userCount: firmUsers.length,
          // PRIVACY: Platform subscription billing — NOT client invoices
          billingInterval: firm.billingInterval || 'monthly',
          nextBillingDate: firm.nextBillingDate || '—',
          monthlySubscription,       // What they pay PracticePro per month
          annualSubscription,        // Annualized platform revenue from this firm
          setupFeePaid: firm.setupFeePaid || false,
          subscriptionStatus: firm.setupFeePaid ? 'active' : 'pending',
          // CRO AUDIT Track B — trial fields for the founder dashboard.
          // When trialEndsAt is in the future, the firm is on active trial of
          // trialPlan (its billingPlan stays at 'Core' until the trial converts).
          trialStartsAt: firm.trialStartsAt || null,
          trialEndsAt: firm.trialEndsAt || null,
          trialPlan: firm.trialPlan || null,
          isOnTrial: !!(firm.trialEndsAt && firm.trialPlan && firm.trialEndsAt > Date.now()),
          trialDaysRemaining: firm.trialEndsAt
            ? Math.max(0, Math.ceil((firm.trialEndsAt - Date.now()) / (24 * 60 * 60 * 1000)))
            : 0,
          joinedAt: firm._creationTime ? new Date(firm._creationTime).toISOString().split('T')[0] : 'Unknown',
          lastActive: firm.lastActive || (firm._creationTime ? new Date(firm._creationTime).toISOString().split('T')[0] : 'Unknown'),
          ingestionAccess: firm.ingestionAccess !== false,
          matterCount: firmMatters.length,
          notes: firm.adminNotes || '',
          firmSpecialties: firm.firmSpecialties || [],
          inviteCode: firm.inviteCode || '',
          address: firm.address || '',
        };
      });
    } catch (error) {
      console.error("Critical error in getAllFirmsForAdmin:", error);
      // Return empty array instead of throwing — prevents the admin APK
      // from crashing when a single firm record has bad data.
      return [];
    }
  },
});

/**
 * mutation: updateFirmAdminSettings
 * Allows the admin panel to update billing plan, status, notes, and ingestion access.
 */
export const updateFirmAdminSettings = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    tokenIdentifier: v.string(),
    firmId: v.string(),
    settings: v.object({
      subscriptionPlan: v.optional(v.string()),
      adminStatus: v.optional(v.string()),
      ingestionAccess: v.optional(v.boolean()),
      billingInterval: v.optional(v.string()),
      adminNotes: v.optional(v.string()),
      nextBillingDate: v.optional(v.string()),
    }),
  },
  handler: async (ctx, args) => {
    const founder = await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);
    const cleanSettings: any = {};
    Object.entries(args.settings).forEach(([k, v]) => {
      if (v !== undefined) cleanSettings[k] = v;
    });

    // PLAN CHANGE DETECTION — compare old plan vs new plan to determine
    // if this is an UPGRADE or DOWNGRADE, then dispatch the appropriate
    // celebratory or warning notification to all firm users.
    let planChangeType: 'upgrade' | 'downgrade' | null = null;
    let newPlan: string | undefined;
    let oldPlan: string | undefined;

    if (cleanSettings.subscriptionPlan) {
      newPlan = cleanSettings.subscriptionPlan;
      const firm: any = await ctx.db.get(args.firmId as any);
      oldPlan = firm?.subscriptionPlan;

      if (oldPlan && oldPlan !== newPlan) {
        // Plan rank hierarchy: core < growth < komplete (arbitrary names
        // may vary, so we use a simple rank map)
        const PLAN_RANK: Record<string, number> = {
          'core': 1, 'starter': 1, 'free': 1,
          'growth': 2, 'pro': 2, 'atrium': 2, 'vega': 2,
          'komplete': 3, 'unified': 3, 'enterprise': 4,
        };
        const oldRank = PLAN_RANK[(oldPlan || '').toLowerCase()] || 0;
        const newRank = PLAN_RANK[(newPlan || '').toLowerCase()] || 0;
        planChangeType = newRank > oldRank ? 'upgrade' : 'downgrade';
      }
    }

    await ctx.db.patch(args.firmId as any, cleanSettings);

    // DISPATCH PLAN CHANGE NOTIFICATION to all firm users
    if (planChangeType && newPlan) {
      const now = new Date().toISOString();
      const firmUsers = await ctx.db
        .query("users")
        .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
        .take(200);

      const title = planChangeType === 'upgrade'
        ? 'Plan Upgraded'
        : 'Plan Updated';
      const message = planChangeType === 'upgrade'
        ? `Your account has been upgraded to the ${newPlan} plan! All premium features and expanded limits are now unlocked.`
        : `Your account has been transitioned to the ${newPlan} plan. Some higher-tier features may now be restricted.`;

      for (const u of firmUsers) {
        await ctx.db.insert("notifications", {
          firmId: args.firmId,
          userId: u._id,
          title,
          message,
          type: planChangeType === 'upgrade' ? 'subscription_activated' : 'subscription_changed',
          link: { view: 'settings', id: null, context: { settingsTargetId: 'billing' } },
          timestamp: Date.now(),
          isRead: false,
        } as any);
      }
    }

    // ADM-01: server-side audit row for the plan/status/interval change.
    await logFounderAudit(ctx, founder, {
      action: "firm_admin_settings_updated",
      resource: "firm",
      resourceId: args.firmId,
      targetFirmId: args.firmId,
      metadata: {
        changed: Object.keys(cleanSettings),
        subscriptionPlan: cleanSettings.subscriptionPlan ?? null,
        adminStatus: cleanSettings.adminStatus ?? null,
        billingInterval: cleanSettings.billingInterval ?? null,
        planChangeType: planChangeType ?? null,
        adminEmail: founder.email,
      },
    });

    return { success: true };
  },
});

/**
 * query: getFounderAlerts
 * Returns founder-grade signals the Founder APK surfaces both as a
 * "Signals" tab and as LOCAL notifications on the device:
 *
 *   - newUsers24h / newUsers7d  : signups worth celebrating
 *   - churnRisks                 : users who haven't been seen in 14+ days
 *   - newFirms24h                : new firm sign-ups
 *   - scalingSignals             : computed health-of-platform flags
 *                                  (active ratio, matter velocity,
 *                                   revenue per firm, plan concentration)
 *   - productBreakdown           : per-product metrics for legal / property
 *                                  / unified — firms, users, matters, and
 *                                  7-day matter velocity, so the founder
 *                                  can decide which product to push.
 *   - lastUpdated                 : ISO timestamp
 *
 * All thresholds are intentionally conservative — we'd rather surface a
 * signal late than cry wolf.
 */
export const getFounderAlerts = query({
  args: { tokenIdentifier: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);
    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;
    const churnThreshold = now - (14 * DAY);
    const inactiveThreshold = now - (30 * DAY);

    // PRIVACY: We do NOT fetch the invoices table. Platform revenue is
    // calculated from subscription plans, not from client billing.
    // Bounded platform reads (Item 4): documented caps, never unbounded.
    // ROUND 1-A2: private matters are excluded from alert aggregates (same
    // founder rule as getFounderMetrics).
    const [firms, users, mattersAll, presence] = await Promise.all([
      ctx.db.query("firms").take(500),
      ctx.db.query("users").take(5000),
      ctx.db.query("matters").take(5000),
      ctx.db.query("presence").take(5000),
    ]);
    // ROUND 1-A2: private matters are excluded from alert aggregates (same
    // founder rule as getFounderMetrics).
    const matters = (mattersAll as any[]).filter((m: any) => !m.isPrivate);

    // ─── New users / firms ────────────────────────────────────────────
    // ONLY count firm team signups (Admin, Lawyer, Paralegal) — NOT portal
    // users (Tenant, Client, Resident, Portal User). Portal user activity
    // is attributed to the firm/org level for engagement tracking, but the
    // founder should NOT see individual portal user PII (names, emails).
    // This protects client/resident privacy while still tracking adoption.
    const FIRM_TEAM_ROLES = ['Admin', 'Lawyer', 'Paralegal'];
    const customerUsersAlerts = users.filter((u: any) => FIRM_TEAM_ROLES.includes(u.role));
    const newUsers24h = customerUsersAlerts.filter((u: any) => (u._creationTime || 0) > now - DAY);
    const newUsers7d  = customerUsersAlerts.filter((u: any) => (u._creationTime || 0) > now - (7 * DAY));
    const newFirms24h = firms.filter((f: any) => (f._creationTime || 0) > now - DAY);

    // ─── Churn signals ────────────────────────────────────────────────
    // A user is a churn risk if:
    //   - they've existed for >14 days AND
    //   - they have no presence record in the last 14 days AND
    //   - they have no presence record at all OR lastSeen < churnThreshold
    const presenceByUser = new Map<string, number>();
    presence.forEach((p: any) => {
      const ts = p.updatedAt || p._creationTime || 0;
      const cur = presenceByUser.get(p.userId) || 0;
      if (ts > cur) presenceByUser.set(p.userId, ts);
    });

    const churnRisks = customerUsersAlerts
      .filter((u: any) => {
        const created = u._creationTime || 0;
        if (created > churnThreshold) return false; // too new
        const lastSeen = presenceByUser.get(u._id) || 0;
        // If we have presence data and they're active, not a risk.
        if (lastSeen > churnThreshold) return false;
        // If we have no presence data, only flag if user is older than 30d
        if (lastSeen === 0 && created > inactiveThreshold) return false;
        return true;
      })
      .map((u: any) => ({
        name: u.name || u.email || 'Unknown',
        email: u.email || '',
        firmId: u.firmId || null,
        daysSinceSeen: Math.floor((now - (presenceByUser.get(u._id) || u._creationTime || now)) / DAY),
      }))
      .sort((a, b) => b.daysSinceSeen - a.daysSinceSeen)
      .slice(0, 25);

    // ─── Active users (last 24h) ──────────────────────────────────────
    const activeUserIds = new Set(
      presence.filter((p: any) => (p.updatedAt || p._creationTime || 0) > now - DAY).map((p: any) => p.userId)
    );
    const activeCount = customerUsersAlerts.filter((u: any) => activeUserIds.has(u._id)).length;

    // ─── Matter velocity (7-day vs prior 7-day) ───────────────────────
    const mattersLast7d = matters.filter((m: any) => (m._creationTime || 0) > now - (7 * DAY)).length;
    const mattersPrior7d = matters.filter((m: any) => {
      const t = m._creationTime || 0;
      return t > now - (14 * DAY) && t <= now - (7 * DAY);
    }).length;
    const matterVelocityDelta = mattersLast7d - mattersPrior7d;

    // ─── Platform Revenue (subscription-based, NOT client invoices) ───
    // PRIVACY: This is what firms pay PracticePro, calculated from their
    // subscription plan. NOT the sum of client invoices.
    // ADM-03: paying firms only — trials and suspended firms excluded.
    const payingFirms = firms.filter((f: any) => isPayingFirm(f));
    const platformRevenue = payingFirms.reduce((sum, f) => sum + calcPlatformRevenue(f), 0);
    const monthlyRecurringRevenue = payingFirms.reduce((sum, f) => sum + calcMonthlySubscription(f), 0);
    const revenuePerFirm = payingFirms.length > 0 ? monthlyRecurringRevenue / payingFirms.length : 0;

    // ─── Plan concentration (top plan share) ──────────────────────────
    const planMap: Record<string, number> = {};
    firms.forEach((f: any) => {
      const p = f.subscriptionPlan || "Core";
      planMap[p] = (planMap[p] || 0) + 1;
    });
    const planEntries = Object.entries(planMap).sort((a, b) => b[1] - a[1]);
    const topPlan = planEntries[0]?.[0] || "Core";
    const topPlanShare = firms.length > 0 ? ((planEntries[0]?.[1] || 0) / firms.length) : 0;

    // ─── Per-product breakdown (legal / property / unified) ───────────
    // `product` field on firms/users holds one of these values; missing
    // or null defaults to "unified" (the broad SaaS tier).
    const PRODUCTS = ["legal", "property", "unified"] as const;
    const productBreakdown = PRODUCTS.map(product => {
      const productFirms = firms.filter((f: any) => (f.product || "unified") === product);
      const productFirmIds = new Set(productFirms.map((f: any) => f._id));
      const productUsers = users.filter((u: any) => (u.product || "unified") === product || productFirmIds.has(u.firmId));
      const productMatters = matters.filter((m: any) => productFirmIds.has(m.firmId));
      const productMatters7d = productMatters.filter((m: any) => (m._creationTime || 0) > now - (7 * DAY)).length;
      // PRIVACY: Platform subscription revenue per product, NOT client invoices
      // ADM-03: paying firms only (trials/suspended excluded).
      const productPayingFirms = productFirms.filter((f: any) => isPayingFirm(f));
      const productRevenue = productPayingFirms.reduce((sum, f) => sum + calcPlatformRevenue(f), 0);
      return {
        product,
        firms: productFirms.length,
        users: productUsers.length,
        matters: productMatters.length,
        matters7d: productMatters7d,
        revenue: productRevenue,
      };
    });

    // ─── Scaling signals (computed flags) ─────────────────────────────
    const activeRatio = customerUsersAlerts.length > 0 ? activeCount / customerUsersAlerts.length : 0;
    const scalingSignals: { id: string; severity: "info" | "warning" | "critical"; title: string; detail: string; }[] = [];

    if (activeRatio < 0.20 && customerUsersAlerts.length >= 10) {
      scalingSignals.push({
        id: "low-active-ratio",
        severity: activeRatio < 0.10 ? "critical" : "warning",
        title: "Low active-user ratio",
        detail: `${Math.round(activeRatio * 100)}% of users active in the last 24h (${activeCount}/${customerUsersAlerts.length}). Consider a re-engagement push.`,
      });
    }
    if (matterVelocityDelta < 0 && (mattersLast7d + mattersPrior7d) >= 10) {
      scalingSignals.push({
        id: "matter-velocity-down",
        severity: "warning",
        title: "Matter creation slowing down",
        detail: `${mattersLast7d} matters in the last 7 days vs ${mattersPrior7d} the week before (${Math.abs(matterVelocityDelta)} drop).`,
      });
    } else if (matterVelocityDelta > 0 && mattersLast7d >= 5) {
      scalingSignals.push({
        id: "matter-velocity-up",
        severity: "info",
        title: "Matter creation accelerating",
        detail: `${mattersLast7d} matters in the last 7 days vs ${mattersPrior7d} the week before (+${matterVelocityDelta}). Scaling well — ensure capacity.`,
      });
    }
    if (topPlanShare > 0.7 && firms.length >= 10) {
      scalingSignals.push({
        id: "plan-concentration",
        severity: "warning",
        title: `Plan concentration: ${topPlan}`,
        detail: `${Math.round(topPlanShare * 100)}% of firms are on the "${topPlan}" plan. Diversify by upselling or launching adjacent products.`,
      });
    }
    if (churnRisks.length >= 5) {
      scalingSignals.push({
        id: "churn-pool-growing",
        severity: churnRisks.length >= 10 ? "critical" : "warning",
        title: "Churn risk pool growing",
        detail: `${churnRisks.length} users haven't been seen in 14+ days. Reach out before they fully churn.`,
      });
    }

    // OPS-18 (2026-12-10 audit): skipped/failed nightly backups surface as a
    // CRITICAL founder signal — the platform may be running without any
    // recoverable copy. backups.ts emits securityEvents(type "backup_failed")
    // on skip (NO_TARGETS_CONFIGURED) or on any failed target, de-duplicated
    // to one event per 12h, so this count stays meaningful.
    const backupFailures24h = (await ctx.db
      .query("securityEvents")
      .withIndex("by_type", (q: any) => q.eq("eventType", "backup_failed"))
      .order("desc")
      .take(10))
      .filter((e: any) => (e.timestamp || 0) > now - DAY);
    if (backupFailures24h.length > 0) {
      scalingSignals.push({
        id: "backup-failed",
        severity: "critical",
        title: "Nightly backup failed or skipped",
        detail: `${backupFailures24h.length} backup failure event${backupFailures24h.length !== 1 ? "s" : ""} in the last 24h. Latest: ${String(backupFailures24h[0]?.details || "unknown reason").slice(0, 160)}. Fix GITHUB_BACKUP_* / TELEGRAM_* config or the failing target before data loss.`,
      });
    }
    if (newFirms24h.length > 0) {
      scalingSignals.push({
        id: "new-firms",
        severity: "info",
        title: `${newFirms24h.length} new firm${newFirms24h.length !== 1 ? "s" : ""} in 24h`,
        detail: newFirms24h.map((f: any) => f.name || "Unnamed").slice(0, 3).join(", "),
      });
    }
    // Push-product recommendation: surface the product with the highest
    // 7-day velocity / firm ratio (i.e., the one growing fastest per
    // customer) — that's the product most worth pushing.
    const pushCandidates = productBreakdown
      .filter(p => p.firms > 0)
      .map(p => ({
        product: p.product,
        velocityPerFirm: p.matters7d / p.firms,
        firms: p.firms,
        matters7d: p.matters7d,
      }))
      .sort((a, b) => b.velocityPerFirm - a.velocityPerFirm);
    const pushProduct = pushCandidates[0] || null;

    return {
      newUsers24h: newUsers24h.map((u: any) => ({ name: u.name || u.email || "Unknown", email: u.email || "", product: u.product || "unified" })),
      newUsers24hCount: newUsers24h.length,
      newUsers7dCount: newUsers7d.length,
      newFirms24h: newFirms24h.map((f: any) => ({ name: f.name || "Unnamed Firm", product: f.product || "unified" })),
      newFirms24hCount: newFirms24h.length,
      churnRisks,
      churnRiskCount: churnRisks.length,
      activeCount,
      totalUsers: customerUsersAlerts.length,
      totalFirms: firms.length,
      mattersLast7d,
      mattersPrior7d,
      matterVelocityDelta,
      // PRIVACY: Platform subscription revenue, NOT client invoices
      platformRevenue,
      monthlyRecurringRevenue,
      revenuePerFirm,
      topPlan,
      topPlanShare,
      productBreakdown,
      pushProduct,
      scalingSignals,
      // OPS-18: founder APK shows this beside the signal so the nightly
      // backup health is glanceable.
      backupFailures24hCount: backupFailures24h.length,
      lastUpdated: new Date().toISOString(),
    };
  },
});

/**
 * query: founderSignupOpen — a pre-auth BOOLEAN for the login screen.
 *
 * WHY THIS EXISTS (2026-11-19, founder security review): the Founder APK
 * login screen still showed its "Create Account" tab long after bootstrap
 * closed. The server always refused (createFounderAccount is
 * bootstrap-only — countFounders gate), but SHOWING a signup tab on a
 * distributed APK invites confusion and probing. The login screen now
 * queries this and hides signup entirely once a Founder exists.
 *
 * SECURITY: returns exactly one boolean — "is this deployment still
 * founder-less?" — and grants no privilege (identity-audit allowlisted:
 * the pre-auth login gateway needs it, same class as checkEmailAvailability).
 */
export const founderSignupOpen = query({
  args: {},
  handler: async (ctx) => {
    // Full scan, no index — mirrors countFounders (same bootstrap-era
    // rarity; not worth a schema index + type regen).
    const allUsers = await ctx.db.query("users").take(2000);
    const founders = allUsers.filter((u: any) => u.role === "Founder").length;
    return { open: founders === 0 };
  },
});

/**
 * action: createFounderAccount
 *
 * Creates a new user with role='Founder'. This is the signup flow for
 * the Founder APK — the founder enters their name, email, and password,
 * and this action creates their account.
 *
 * SECURITY:
 *   - This is a PUBLIC action (no auth required to call it) because the
 *     founder needs to create their account before they can log in.
 *   - However, it ONLY creates role='Founder' users — never 'Admin' or
 *     other consumer-app roles.
 *   - If a user with this email already exists, the action refuses to
 *     overwrite their role (prevents privilege escalation).
 *   - The password is hashed server-side with PBKDF2-SHA512.
 *
 * AFTER SIGNUP:
 *   The founder can immediately log in via verifyLogin (same as consumer
 *   app) and the Founder APK will recognize their role='Founder' and
 *   grant access to the dashboard.
 */
export const createFounderAccount = action({
  args: {
    fullName: v.string(),
    email: v.string(),
    password: v.string(),
  },
  handler: async (ctx, args): Promise<{ success: boolean; message?: string }> => {
    const token = args.email.toLowerCase().trim();

    // R16b: BOOTSTRAP-ONLY. This endpoint previously minted a Founder
    // account for ANY caller with any unused email — combined with the
    // email-only requireFounder guard, that was a full privilege-
    // escalation chain (fresh founder → suspend users / block IPs / flip
    // flags). It now refuses to run once ANY Founder exists. Platform
    // founders are provisioned by the existing account + login flow.
    const founders = await ctx.runQuery(internal.founderMetrics.countFounders, {});
    if ((founders as any)?.count > 0) {
      return {
        success: false,
        message: "Founder signup is closed. A founder account already exists on this platform. Please log in instead.",
      };
    }

    // 1. Check if a user with this email already exists
    const existing: any = await ctx.runQuery(api.myFunctions.getUser, {
      tokenIdentifier: token,
    });

    if (existing) {
      if (existing.role === 'Founder') {
        return {
          success: false,
          message: "A founder account with this email already exists. Please log in instead.",
        };
      }
      return {
        success: false,
        message: `This email is already registered as a ${existing.role || 'user'} account. Use a different email for your founder account.`,
      };
    }

    // 2. Hash the password server-side with PBKDF2-SHA512
    const passwordHash: string = await ctx.runAction(
      internal.authUtils.hashPassword,
      { password: args.password }
    ) as string;

    // 3. Create the user with role='Founder'
    await ctx.runMutation(internal.myFunctions.createUser, {
      name: args.fullName,
      email: token,
      tokenIdentifier: token,
      role: 'Founder',
      password: passwordHash,
      isVerified: true,
      emailVerified: true,
      product: 'unified',
    });

    return { success: true };
  },
});

/**
 * action: broadcastNotification
 *
 * Sends a platform-wide announcement to all users matching the target
 * product. Supports in-app notifications, email, or both.
 *
 * This is the founder's broadcast console — used for announcements like
 * "New Feature Available", "Scheduled Maintenance", "Milestone Celebration".
 *
 * Target products:
 *   - 'all'      → All users regardless of product
 *   - 'legal'    → Vega users only
 *   - 'property' → Atrium users only
 *   - 'unified'  → Komplete users only
 *
 * Channels:
 *   - 'inapp' → Creates a notification row for each user
 *   - 'email' → Sends an email via Brevo
 *   - 'both'  → Does both
 */
export const broadcastNotification = action({
  args: {
    sessionToken: v.optional(v.string()),
    tokenIdentifier: v.string(),
    targetProduct: v.string(),
    // P0 AUDIT FIX (2026-12-10): optional firm scoping. The Organizations
    // Hub "Direct Message" action previously reached EVERY user of a
    // product (~whole platform) while its UI claimed a message to one
    // organization. When targetFirmId is provided the audience is
    // restricted to that firm's users; platform-wide broadcasts
    // (BroadcastConsole) omit it and are unchanged.
    targetFirmId: v.optional(v.string()),
    channel: v.string(),
    theme: v.string(),
    title: v.string(),
    message: v.string(),
    deepLink: v.optional(v.string()),
    persistenceMode: v.optional(v.string()),
    expiresAt: v.optional(v.number()), // Auto-expiry timestamp (for maintenance notices)
  },
  handler: async (ctx, args) => {
    // Actions can't use ctx.db directly — use internal query for auth check
    await ctx.runQuery(internal.founderMetrics.checkFounderRole, {
      tokenIdentifier: args.tokenIdentifier,
      sessionToken: args.sessionToken ?? "",
    });
    const rawUsers = await ctx.runQuery(internal.myFunctions.getAllUsersForBroadcast, {
      targetProduct: args.targetProduct,
      targetFirmId: args.targetFirmId,
    });

    // Generate a unique broadcastId for this broadcast — used to group
    // all per-user notification rows created by this single broadcast.
    // This lets the admin "archive" (delete) all rows for a broadcast
    // in one operation, and lets the client track dismissal per-broadcast.
    // SECURITY: crypto-secure id (was Math.random — predictable PRNG)
    const broadcastId = `broadcast_${Date.now()}_${randomHex(8)}`;
    const persistenceMode = args.persistenceMode || 'permanent';

    // SECOND-LAYER DEDUP: The query already deduplicates by email, but
    // we add a second check here by _id as well — defense in depth.
    // This ensures we NEVER create duplicate notifications for the same
    // user, even if the query returns duplicates for any reason.
    const seenIds = new Set<string>();
    const seenEmails = new Set<string>();
    const allUsers = (rawUsers as any[]).filter((u: any) => {
      const id = String(u._id || '');
      const email = (u.email || '').toLowerCase().trim();
      if (id && seenIds.has(id)) return false;
      if (email && seenEmails.has(email)) return false;
      if (id) seenIds.add(id);
      if (email) seenEmails.add(email);
      return true;
    });

    let recipientCount = 0;

    // 2. Create in-app notifications
    if (args.channel === 'inapp' || args.channel === 'both') {
      for (const user of allUsers) {
        await ctx.runMutation(internal.myFunctions.createBroadcastNotification, {
          userId: user._id,
          firmId: user.firmId || 'system',
          title: args.title,
          message: args.message,
          theme: args.theme,
          deepLink: args.deepLink || undefined,
          targetProduct: args.targetProduct,
          persistenceMode,
          broadcastId,
          expiresAt: args.expiresAt,
        });
        recipientCount++;
      }
    }

    // 3. Send emails (deduplicated — one per unique email)
    if (args.channel === 'email' || args.channel === 'both') {
      const emailedSet = new Set<string>();
      for (const user of allUsers) {
        if (user.email && !emailedSet.has(user.email)) {
          emailedSet.add(user.email);
          try {
            await ctx.runAction(internal.myFunctions.sendBroadcastEmail, {
              to: user.email,
              title: args.title,
              message: args.message,
              theme: args.theme,
            });
            if (args.channel === 'email') recipientCount++;
          } catch (e) {
            console.warn('[broadcast] Email failed for', user.email, e);
          }
        }
      }
    }

    // 4. Log the broadcast
    await ctx.runMutation(internal.myFunctions.logBroadcastEvent, {
      targetProduct: args.targetProduct,
      channel: args.channel,
      theme: args.theme,
      title: args.title,
      recipientCount,
    });

    return { success: true, recipientCount };
  },
});

// ═════════════════════════════════════════════════════════════════════
// FOUNDER APP FEATURES — Impersonation, Health, Export, Audit, Search
// ═════════════════════════════════════════════════════════════════════

/**
 * query: getFirmHealthDetails
 * Returns detailed health metrics for a single firm — used by the
 * firm health dashboard in the founder app.
 *
 * Returns:
 *   - daysSinceLastLogin (per user)
 *   - seatsUsed vs maxSeats (correct tier-based seat limits)
 *   - feature adoption flags (hasUsedEsign, hasUsedVoiceDictation, etc.)
 *   - recent activity count (last 7 days)
 *   - churn risk score
 *   - usage limits: maxUsers, maxUnits, maxActiveTenants, maxActiveMatters,
 *     maxManagedProperties, maxCaseFileStorageGb, whatsappLimit
 *   - current usage: seatsUsed, unitsUsed, tenantsCount, mattersCount,
 *     propertiesCount
 *   - usage percentages for "approaching limit" indicators
 */
export const getFirmHealthDetails = query({
  args: { tokenIdentifier: v.string(), firmId: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);

    const [firm, users, mattersAll, presence, events, properties] = await Promise.all([
      ctx.db.get(args.firmId as any),
      ctx.db.query("users").withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId)).take(200),
      ctx.db.query("matters").withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId)).take(500),
      ctx.db.query("presence").withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId)).take(500),
      ctx.db.query("analytics_events").filter((q: any) => q.eq(q.field("firmId"), args.firmId)).take(200),
      ctx.db.query("properties").withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId)).take(500),
    ]);
    // ROUND 1-A2: private matters are excluded from firm-health aggregates.
    const matters = (mattersAll as any[]).filter((m: any) => !m.isPrivate);

    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;

    // Per-user activity
    const userHealth = users.map((u: any) => {
      const userPresence = presence.find((p: any) => p.userId === u._id);
      const lastSeen = userPresence?.updatedAt || u._creationTime || 0;
      const daysSinceLogin = Math.floor((now - lastSeen) / DAY);
      return {
        userId: u._id,
        name: u.name || u.email || 'Unknown',
        email: u.email || '',
        role: u.role || 'Unknown',
        daysSinceLogin,
        lastSeen: lastSeen ? new Date(lastSeen).toISOString() : null,
      };
    });

    // Feature adoption (check if any user has used these features)
    const recentEvents = events.filter((e: any) => (e.timestamp || 0) > now - 7 * DAY);
    const hasUsedEsign = events.some((e: any) => (e.event || '').toLowerCase().includes('esign') || (e.event || '').toLowerCase().includes('signature'));
    const hasUsedVoiceDictation = events.some((e: any) => (e.event || '').toLowerCase().includes('voice') || (e.event || '').toLowerCase().includes('dictation'));
    const hasUsedDraftPro = events.some((e: any) => (e.event || '').toLowerCase().includes('draft'));
    const hasUsedResearch = events.some((e: any) => (e.event || '').toLowerCase().includes('research'));

    // ─── CORRECT SEAT LIMITS ───────────────────────────────────────────
    // OLD BUG: used firm.maxUnits (property units) as maxSeats — showed
    // 999999 for Vega firms and ∞ for Core firms.
    // FIX: use getMaxUsersForFirm() which returns the correct tier-based
    // seat limit (1 for Core, 5 for Growth, null for Pro/Enterprise/Komplete).
    const plan = effectiveFirmPlan(firm as any);
    const product = (firm as any)?.product || 'legal';
    const seatsUsed = users.length;
    const maxSeats = getMaxUsersForFirm(plan, product); // null = unlimited

    // KOMPLETE = ENTERPRISE — but only when ENTITLED (Komplete/Enterprise
    // plan, trial-aware). A unified product on a lower plan displays its
    // real plan.
    const displayPlan = getDisplayPlan(plan, product);

    // ─── USAGE LIMITS & CURRENT USAGE ──────────────────────────────────
    // K-3: trial-aware limits — a firm trialing Komplete keeps unlimited
    // limits for the trial window and honestly loses them at expiry.
    const tierLimits = resolveTierLimitsForFirm(firm as any);

    // Current usage counts
    const unitsUsed = properties.length; // property units
    const propertiesCount = properties.length;
    const mattersCount = matters.length;
    const activeMattersCount = matters.filter((m: any) =>
      m.status === 'Active' || m.status === 'In Progress' || m.status === 'Open'
    ).length;

    // Count tenants (contacts with role Tenant, or residents in properties)
    const tenantsCount = users.filter((u: any) =>
      u.role === 'Tenant' || u.role === 'Resident'
    ).length;

    // Usage percentages (null = unlimited, so no percentage)
    const usagePercent = (used: number, max: number | null): number | null => {
      if (max === null || max === undefined) return null;
      if (max === 0) return 0;
      return Math.round((used / max) * 100);
    };

    const seatsUsagePercent = usagePercent(seatsUsed, maxSeats);
    const unitsUsagePercent = usagePercent(unitsUsed, tierLimits.maxUnits);
    const tenantsUsagePercent = usagePercent(tenantsCount, tierLimits.maxActiveTenants);
    const mattersUsagePercent = usagePercent(activeMattersCount, tierLimits.maxActiveMatters);

    // Churn risk score (0-100, higher = more risk)
    const activeUsers = userHealth.filter((u: any) => u.daysSinceLogin < 7).length;
    const activeRatio = users.length > 0 ? activeUsers / users.length : 0;
    const churnRiskScore = Math.round(
      (1 - activeRatio) * 50 + // 50% weight: active ratio
      (userHealth.every((u: any) => u.daysSinceLogin > 14) ? 30 : 0) + // 30%: all inactive
      (recentEvents.length < 5 ? 20 : 0) // 20%: low activity
    );

    return {
      firmId: args.firmId,
      firmName: (firm as any)?.name || 'Unknown',
      plan: displayPlan, // Komplete shows as "Enterprise"
      product,
      seatsUsed,
      maxSeats,
      userHealth,
      featureAdoption: {
        hasUsedEsign,
        hasUsedVoiceDictation,
        hasUsedDraftPro,
        hasUsedResearch,
      },
      recentActivityCount: recentEvents.length,
      churnRiskScore,
      totalMatters: matters.length,
      joinedAt: (firm as any)?._creationTime ? new Date((firm as any)._creationTime).toISOString() : 'Unknown',

      // ─── USAGE LIMITS (tier-based) ───────────────────────────────
      tierLimits: {
        maxUsers: tierLimits.maxUsers,
        maxUnits: tierLimits.maxUnits,
        maxManagedProperties: tierLimits.maxManagedProperties,
        maxActiveTenants: tierLimits.maxActiveTenants,
        maxActiveMatters: tierLimits.maxActiveMatters,
        maxCaseFileStorageGb: tierLimits.maxCaseFileStorageGb,
        whatsappLimit: tierLimits.whatsappLimit,
      },

      // ─── CURRENT USAGE ───────────────────────────────────────────
      usage: {
        seatsUsed,
        unitsUsed,
        propertiesCount,
        tenantsCount,
        mattersCount,
        activeMattersCount,
      },

      // ─── USAGE PERCENTAGES (for "approaching limit" indicators) ──
      // null = unlimited (no % shown). 80%+ = warning, 100%+ = at limit.
      usagePercentages: {
        seats: seatsUsagePercent,
        units: unitsUsagePercent,
        tenants: tenantsUsagePercent,
        matters: mattersUsagePercent,
      },
    };
  },
});

/**
 * mutation: logAdminAction
 * Logs an admin action for audit trail — separate from analytics_events.
 * Used for: firm suspension, plan changes, impersonation, broadcasts.
 */
export const logAdminAction = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    tokenIdentifier: v.string(),
    action: v.string(),
    targetFirmId: v.optional(v.string()),
    targetUserId: v.optional(v.string()),
    details: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const founder = await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);

    await ctx.db.insert("analytics_events", {
      firmId: "system",
      userId: args.tokenIdentifier,
      event: `ADMIN ACTION: ${args.action}`,
      properties: {
        targetFirmId: args.targetFirmId,
        targetUserId: args.targetUserId,
        details: args.details,
        adminEmail: args.tokenIdentifier,
        timestamp: Date.now(),
      },
      timestamp: Date.now(),
    });

    // ADM-01 (platform audit 2026-12-10): the admin-action trail previously
    // lived ONLY in analytics_events (product telemetry) via this
    // client-called mutation. The action now also lands in the append-only
    // audit_logs table so the founder Audit Logs view shows REAL trail rows.
    await logFounderAudit(ctx, founder, {
      action: "founder_admin_action",
      resource: "platform",
      resourceId: args.targetFirmId || args.targetUserId || undefined,
      targetFirmId: args.targetFirmId || undefined,
      metadata: {
        adminAction: args.action,
        details: args.details ?? null,
        targetUserId: args.targetUserId ?? null,
        adminEmail: founder.email,
      },
    });

    return { success: true };
  },
});

/**
 * query: getAdminActionLog
 * Returns admin actions for the audit log — separate from user activity.
 */
export const getAdminActionLog = query({
  args: { tokenIdentifier: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);

    const events = await ctx.db
      .query("analytics_events")
      .filter((q: any) => q.eq(q.field("firmId"), "system"))
      .take(500);

    return events
      .filter((e: any) => (e.event || '').startsWith("ADMIN ACTION:") || (e.event || '').startsWith("Broadcast sent:"))
      .sort((a: any, b: any) => (b.timestamp || 0) - (a.timestamp || 0))
      .slice(0, 100);
  },
});

/**
 * query: getAuditTrail — ADM-01 (platform audit 2026-12-10).
 *
 * The founder "Audit Logs" view previously rendered the last 50 analytics
 * events — a PRODUCT TELEMETRY feed — while the REAL server-side audit
 * trail (audit_logs: append-only rows written by the gatehouse, VMS,
 * consent and — since this round — founder-mutation writers) had no reader
 * at all. This query is the honest reader: founder-session-gated, newest
 * first, bounded. The trail begins where server-side writers begin; the
 * view labels the source truthfully instead of passing analytics off as
 * an audit trail.
 */
export const getAuditTrail = query({
  args: {
    tokenIdentifier: v.string(),
    sessionToken: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);
    const limit = Math.max(1, Math.min(args.limit ?? 200, 500));

    // Newest first. audit_logs is append-only, so _creation_time ordering
    // matches the written timestamp order (bounded read — never a full scan).
    const rows = await ctx.db
      .query("audit_logs")
      .order("desc")
      .take(limit);

    // Resolve firm display names (bounded read — same cap as the metrics
    // queries). Unresolved ids render as their raw id; the system scope
    // renders as "System".
    const firms = await ctx.db.query("firms").take(500);
    const firmNameById = new Map<string, string>();
    for (const f of firms as any[]) {
      firmNameById.set(String(f._id), f.name || f.firmName || String(f._id));
    }

    return {
      rows: rows.map((r: any) => ({
        _id: String(r._id),
        firmId: r.firmId ?? null,
        firmName: r.firmId === "system"
          ? "System"
          : (firmNameById.get(String(r.firmId)) || String(r.firmId || "—")),
        actorId: r.actorId ?? null,
        actorName: r.actorName ?? "Unknown actor",
        actorRole: r.actorRole ?? null,
        action: r.action ?? "unknown",
        resource: r.resource ?? "unknown",
        resourceId: r.resourceId ?? null,
        resourceName: r.resourceName ?? null,
        metadata: r.metadata ?? null,
        timestamp: r.timestamp ?? null,
      })),
      count: rows.length,
      // complete: this page IS the whole trail within the bound.
      complete: rows.length < limit,
    };
  },
});

/**
 * query: getSystemErrors
 *
 * 2026-11-22 UNIFICATION (founder bug report): this view used to read
 * `analytics_events` — client-side product analytics filtered to names
 * containing error/fail/exception — while the ALOA X watchdog counted the
 * `error_events` table (server-side cron/webhook/action failures captured
 * by observability.ts). The founder saw "11 backend errors in 24h" in
 * Aloa X and "0 errors in the last 7 days — all systems operational"
 * here: two different tables, two different definitions, one
 * contradictory screen pair.
 *
 * Both surfaces now read the SAME table (`error_events`) with the SAME
 * time windows (24h / 7d), so the numbers can never drift apart again.
 * Aloa X's "backend errors" alert deep-links here for the stack traces.
 */
export const getSystemErrors = query({
  args: { tokenIdentifier: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);

    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;
    const week7d = now - 7 * DAY;

    // Bounded read of the server-side error telemetry (30-day retention,
    // 1000-row hard cap per scope in observability.ts — 200 is generous).
    const rows = await ctx.db
      .query("error_events")
      .withIndex("by_timestamp", (q: any) => q.gte("timestamp", week7d))
      .order("desc")
      .take(200);

    const errors24h = rows.filter((e: any) => e.timestamp >= now - DAY).length;

    return {
      // Windowed counts — the header shows both so the number Aloa X
      // quotes ("N in 24h") is literally on this screen too.
      errors24h,
      errors7d: rows.length,
      errors: rows.map((e: any) => ({
        id: e._id,
        scope: e.scope ?? "unknown",      // cron | webhook | action | http
        name: e.name ?? "unknown",        // e.g. 'crons:runSubscriptionDunning'
        message: e.message ?? "",
        stack: e.stack ?? null,           // expandable in the UI
        context: e.context ?? null,       // JSON string with extra detail
        severity: e.severity ?? "error",  // error | warning
        timestamp: e.timestamp,
        timeAgoDays: Math.floor((now - (e.timestamp || 0)) / DAY),
      })),
    };
  },
});

/**
 * mutation: exportFounderData
 * Returns data formatted for CSV export — firm list with all billing
 * details.
 *
 * ADM-05 (audit fix): exports of platform personal data are now audited
 * SERVER-SIDE. This used to be a bare query (queries cannot write), so the
 * only trace of a founder pulling every firm's admin emails lived in the
 * client's memory. It is a MUTATION now: the append-only audit_logs row is
 * written by the same server round-trip that returns the rows — an export
 * cannot happen without its witness. Founder-gated as before.
 */
export const exportFounderData = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    tokenIdentifier: v.string(),
    exportType: v.union(v.literal("firms"), v.literal("mrr"), v.literal("churn")),
  },
  handler: async (ctx, args) => {
    const founder = await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);

    // Bounded platform reads (Item 4): documented caps, never unbounded.
    // ROUND 1-A2: private matters are excluded from the export (same
    // founder rule as getFounderMetrics).
    const [firms, users, mattersAll] = await Promise.all([
      ctx.db.query("firms").take(500),
      ctx.db.query("users").take(5000),
      ctx.db.query("matters").take(5000),
    ]);
    // ROUND 1-A2: private matters are excluded from the export (same
    // founder rule as getFounderMetrics).
    const matters = (mattersAll as any[]).filter((m: any) => !m.isPrivate);

    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;

    let rows: any[];
    if (args.exportType === "firms") {
      rows = firms.map((f: any) => ({
        firmName: f.name || 'Unnamed',
        adminEmail: users.find((u: any) => u.firmId === f._id && u.role === 'Admin')?.email || '',
        product: f.product || 'legal',
        plan: f.subscriptionPlan || 'Core',
        status: f.adminStatus || 'active',
        userCount: users.filter((u: any) => u.firmId === f._id).length,
        matterCount: matters.filter((m: any) => m.firmId === f._id).length,
        monthlySubscription: calcMonthlySubscription(f),
        annualSubscription: calcPlatformRevenue(f),
        joinedAt: f._creationTime ? new Date(f._creationTime).toISOString().split('T')[0] : 'Unknown',
      }));
    } else if (args.exportType === "mrr") {
      rows = firms.map((f: any) => ({
        firmName: f.name || 'Unnamed',
        product: f.product || 'legal',
        plan: f.subscriptionPlan || 'Core',
        billingInterval: f.billingInterval || 'monthly',
        monthlySubscription: calcMonthlySubscription(f),
        annualSubscription: calcPlatformRevenue(f),
        setupFeePaid: f.setupFeePaid ? 'Yes' : 'No',
      }));
    } else {
      // churn — bounded platform read (presence rows ≈ one per user)
      const presence = await ctx.db.query("presence").take(5000);
      rows = firms.map((f: any) => {
        const firmUsers = users.filter((u: any) => u.firmId === f._id);
        const firmPresence = presence.filter((p: any) => p.firmId === f._id);
        const lastActivity = Math.max(
          ...firmPresence.map((p: any) => p.updatedAt || 0),
          ...firmUsers.map((u: any) => u._creationTime || 0),
          f._creationTime || 0
        );
        const daysSinceActive = Math.floor((now - lastActivity) / DAY);
        return {
          firmName: f.name || 'Unnamed',
          plan: f.subscriptionPlan || 'Core',
          userCount: firmUsers.length,
          daysSinceActive,
          churnRisk: daysSinceActive > 30 ? 'HIGH' : daysSinceActive > 14 ? 'MEDIUM' : 'LOW',
          lastActive: lastActivity > 0 ? new Date(lastActivity).toISOString().split('T')[0] : 'Unknown',
        };
      }).sort((a: any, b: any) => b.daysSinceActive - a.daysSinceActive);
    }

    // ADM-05: the export leaves a server-side witness — append-only, same
    // round-trip as the data, so an export cannot happen unlogged. The
    // firms/churn exports carry admin emails and user counts (personal
    // data under NDPA).
    await logFounderAudit(ctx, founder, {
      action: "platform_data_exported",
      resource: "export",
      metadata: {
        exportType: args.exportType,
        rowCount: rows.length,
        exportedAt: now,
      },
    });

    return rows;
  },
});

/**
 * internal query: countFounders
 * R16b: used by createFounderAccount to enforce bootstrap-only founder
 * signup (once any Founder exists, no more may be minted from the public
 * endpoint).
 */
export const countFounders = internalQuery({
  args: {},
  handler: async (ctx, _args) => {
    // Full scan, no index: this runs only on founder-signup attempts (a
    // rare, bootstrap-era path) — not worth a schema index + type regen.
    const allUsers = await ctx.db.query("users").take(2000);
    const count = allUsers.filter((u: any) => u.role === "Founder").length;
    return { count };
  },
});

/**
 * internal query: checkFounderRole
 * Used by actions (which can't access ctx.db directly) to verify
 * that the caller has Founder role. Returns the user record or throws.
 */
export const checkFounderRole = internalQuery({
  args: { tokenIdentifier: v.optional(v.string()), sessionToken: v.string() },
  handler: async (ctx, args) => {
    // R16b: session-verified (was caller-supplied email lookup — spoofable).
    const user: any = await resolveUserBySessionToken(ctx, args.sessionToken);
    if (!user) {
      throw new Error("Unauthenticated: the session token is invalid, expired, or revoked. Please sign in again.");
    }
    if (String(user.role || '') !== 'Founder') {
      throw new Error("Unauthorized: founder access required.");
    }
    return user;
  },
});

// ════════════════════════════════════════════════════════════════════════════
// CRO AUDIT TRACK A — FOUNDER-FACING SUBSCRIPTION REQUEST QUERIES
// ════════════════════════════════════════════════════════════════════════════
// These queries expose the new subscriptionRequests table to the founder
// admin app. The founder can see all pending payment reports, approve them
// (which flips firm.subscriptionPlan via approveSubscriptionRequestAsFounder), or
// reject them (which leaves the firm on its current plan).
// ════════════════════════════════════════════════════════════════════════════

/**
 * getSubscriptionRequests — returns subscription requests filtered by status.
 * Default: 'pending_review' (the most actionable). Also supports 'all',
 * 'approved', 'rejected', 'auto_reverted', 'expired'.
 */
export const getSubscriptionRequests = query({
  args: {
    sessionToken: v.optional(v.string()),
    tokenIdentifier: v.string(),
    status: v.optional(v.string()),  // 'pending_review' | 'all' | 'approved' | etc.
  },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);
    const status = args.status || 'pending_review';

    const requests = status === 'all'
      ? await ctx.db.query("subscriptionRequests").order("desc").take(200)
      : await ctx.db
          .query("subscriptionRequests")
          .withIndex("by_status", (q: any) => q.eq("status", status))
          .order("desc")
          .take(200);

    // Enrich with firm + user info
    const firmCache = new Map<string, any>();
    const userCache = new Map<string, any>();
    const enriched = await Promise.all((requests || []).map(async (r: any) => {
      let firm = firmCache.get(r.firmId);
      if (!firm && r.firmId) {
        try { firm = await ctx.db.get(r.firmId as any); } catch { firm = null; }
        if (firm) firmCache.set(r.firmId, firm);
      }
      let user = userCache.get(r.userId);
      if (!user && r.userId) {
        try { user = await ctx.db.get(r.userId as any); } catch { user = null; }
        if (user) userCache.set(r.userId, user);
      }
      return {
        id: r._id,
        firmId: r.firmId,
        firmName: firm?.name || 'Unknown Firm',
        firmProduct: firm?.product || 'unified',
        userEmail: r.userEmail || user?.email || '',
        userName: user?.name || '',
        currentPlan: r.currentPlan || 'Core',
        requestedPlan: r.requestedPlan,
        billingInterval: r.billingInterval || 'annual',
        amount: r.amount || 0,
        transactionReference: r.transactionReference || '',
        status: r.status,
        paymentProofStorageId: r.paymentProofStorageId || null,
        paymentProofNote: r.paymentProofNote || null,
        requestedAt: r.requestedAt,
        reviewedAt: r.reviewedAt || null,
        reviewedBy: r.reviewedBy || null,
        autoRevertAt: r.autoRevertAt || null,
        adminNotes: r.adminNotes || null,
        // CRO AUDIT — discount fields
        discountPercent: r.discountPercent || null,
        discountedAmount: r.discountedAmount || null,
        discountReason: r.discountReason || null,
      };
    }));

    return enriched;
  },
});

/**
 * getSubscriptionRequestStats — high-level stats for the founder dashboard.
 * Returns counts by status + total pending NGN volume.
 */
export const getSubscriptionRequestStats = query({
  args: { tokenIdentifier: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);

    const all = await ctx.db.query("subscriptionRequests").take(500);
    const now = Date.now();

    const stats = {
      pending: 0,
      pendingAmountNaira: 0,
      approved: 0,
      rejected: 0,
      autoReverted: 0,
      expiringSoon: 0,  // pending + autoRevertAt within 24h
    };

    for (const r of all) {
      const status = (r as any).status;
      const amount = (r as any).amount || 0;
      const autoRevertAt = (r as any).autoRevertAt;
      if (status === 'pending_review') {
        stats.pending++;
        stats.pendingAmountNaira += amount;
        if (autoRevertAt && (autoRevertAt - now) < 24 * 60 * 60 * 1000) {
          stats.expiringSoon++;
        }
      } else if (status === 'approved') {
        stats.approved++;
      } else if (status === 'rejected') {
        stats.rejected++;
      } else if (status === 'auto_reverted') {
        stats.autoReverted++;
      }
    }

    return stats;
  },
});

/**
 * approveSubscriptionRequestAsFounder — founder-only subscription approval
 * (the canonical path since ROUND D (D5) deleted the dead myFunctions
 * twin). Logs the admin action and carries the revenue-leak guard #9.
 *
 * CRO AUDIT — DISCOUNTING SYSTEM: founder can pass discountPercent (0-100)
 * and discountReason. The discountedAmount is computed server-side as
 * amount * (1 - discountPercent/100) and stored on the request row for
 * audit + revenue reporting.
 *
 * NOTE: the actual plan flip happens directly here (founders don't have a
 * firmId, so firm-member gates never applied to them).
 */
export const approveSubscriptionRequestAsFounder = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    tokenIdentifier: v.string(),
    requestId: v.string(),
    adminNotes: v.optional(v.string()),
    // CRO AUDIT — discounting system
    discountPercent: v.optional(v.number()),   // 0-100
    discountReason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const founder = await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);

    // Fetch the request first so we can log the details
    const request: any = await ctx.db.get(args.requestId as any);
    if (!request) throw new Error("Subscription request not found.");
    if (request.status !== 'pending_review') {
      throw new Error(`Request is not pending (current status: ${request.status}).`);
    }

    // CRO AUDIT — compute discounted amount if discount provided
    const discountPercent = Math.max(0, Math.min(100, args.discountPercent || 0));
    const originalAmount = request.amount || 0;
    const discountedAmount = Math.round(originalAmount * (1 - discountPercent / 100));

    // ── ROUND D (D5): REVENUE-LEAK FIX #9, ported from the dead twin. ──
    // myFunctions.approveSubscriptionRequest carried this guard, but that
    // function had ZERO callers — the twin drift meant every approval ran
    // through THIS variant, which flipped subscriptionPlan WITHOUT flipping
    // firm.product. A Komplete (unified) firm downgraded to a single-product
    // plan kept product='unified', and getTierLimitsForFirm treats ANY
    // unified-product firm as all-unlimited — every Komplete feature at the
    // cheaper plan's price (~₦400K+/yr leaked per downgraded firm).
    const firm: any = await ctx.db.get(request.firmId as any);
    const firmProduct = String(firm?.product || '').toLowerCase();
    const isUnifiedFirm = firmProduct === 'unified' || firmProduct === 'komplete';
    const targetProduct = request.requestedProduct
      ? String(request.requestedProduct).toLowerCase()
      : null;

    // Validate target product when present
    if (targetProduct && targetProduct !== 'property' && targetProduct !== 'legal' && targetProduct !== 'atrium' && targetProduct !== 'vega') {
      throw new Error(`Invalid requestedProduct '${request.requestedProduct}'. Must be 'property' (Atrium) or 'legal' (Vega).`);
    }
    const normalizedTarget = targetProduct === 'atrium' ? 'property' : targetProduct === 'vega' ? 'legal' : targetProduct;

    // GUARD: unified firm + non-Komplete target plan + no product specified
    // → ambiguous legacy request. Refuse rather than silently leak revenue.
    if (isUnifiedFirm && request.requestedPlan !== 'Komplete' && !normalizedTarget) {
      throw new Error(
        `Ambiguous downgrade: firm is on the Komplete (unified) product but the request targets plan ` +
        `'${request.requestedPlan}' without specifying the target product. Reject this request and ask the ` +
        `firm to re-submit from Settings → Billing (the new flow records the target product automatically).`
      );
    }

    // Patch the request directly — founders don't have a firmId (they're
    // platform-level users, not firm members), so the firm-member gate in
    // the old myFunctions approval path never applied to them.
    const now = new Date().toISOString();
    await ctx.db.patch(args.requestId as any, {
      status: 'approved',
      reviewedAt: now,
      reviewedBy: founder.email,
      adminNotes: args.adminNotes || null,
      // CRO AUDIT — store discount info for audit + revenue reporting
      discountPercent,
      discountedAmount,
      discountReason: args.discountReason || null,
      updatedAt: now,
    } as any);

    // Flip the firm's subscriptionPlan (+ product when changing products —
    // the leak itself) + clear trial fields
    await ctx.db.patch(request.firmId, {
      subscriptionPlan: request.requestedPlan,
      ...(normalizedTarget && normalizedTarget !== firmProduct ? { product: normalizedTarget } : {}),
      setupFeePaid: true,
      adminStatus: 'active',
      trialStartsAt: null,
      trialEndsAt: null,
      trialPlan: null,
      // C-B: a confirmed payment ends the grace window — the banner and the
      // grace-flavoured gate messages must not outlive the upgrade.
      trialExpiredAt: null,
      billingInterval: request.billingInterval,
      nextBillingDate: computeNextBillingDate(request.billingInterval, now),
      updatedAt: now,
    } as any);

    // Notify the requesting user — include discount info if applied
    if (request.userId) {
      try {
        const discountMsg = discountPercent > 0
          ? ` A ${discountPercent}% discount was applied — your actual amount due is ₦${discountedAmount.toLocaleString()}.`
          : '';
        await ctx.db.insert("notifications", {
          firmId: request.firmId,
          userId: request.userId,
          title: 'Subscription Activated',
          // FIX: Say "PracticePro Team" instead of the founder's personal email.
          // The user doesn't know who the founder is — they just need to know
          // their subscription was confirmed by the PracticePro team.
          message: `Your upgrade to ${request.requestedPlan} has been confirmed by the PracticePro Team. Enjoy the new features!${discountMsg}`,
          type: 'subscription_activated',
          timestamp: Date.now(),
          isRead: false,
        } as any);
      } catch (e) {
        console.warn('[approveSubscriptionRequestAsFounder] Notification insert failed:', e);
      }
    }

    // Log the admin action (uses analytics_events table — same as logAdminAction)
    try {
      await ctx.db.insert("analytics_events", {
        firmId: "system",
        userId: args.tokenIdentifier,
        event: 'ADMIN ACTION: APPROVED SUBSCRIPTION REQUEST',
        properties: {
          targetFirmId: request.firmId,
          targetUserId: request.userId,
          adminEmail: founder.email,
          details: `Approved ${request.currentPlan} → ${request.requestedPlan} (${request.billingInterval}). Original: ₦${originalAmount}. Discount: ${discountPercent}% (${args.discountReason || 'no reason given'}). Final: ₦${discountedAmount}. Reference: ${request.transactionReference}. Notes: ${args.adminNotes || 'none'}`,
          timestamp: Date.now(),
        },
        timestamp: Date.now(),
      });
    } catch (e) {
      console.warn('[approveSubscriptionRequestAsFounder] Log insert failed:', e);
    }

    // ADM-01: server-side audit row — plan approvals move real money terms.
    await logFounderAudit(ctx, founder, {
      action: "subscription_request_approved",
      resource: "subscription_request",
      resourceId: args.requestId,
      targetFirmId: request.firmId,
      metadata: {
        planChange: `${request.currentPlan} → ${request.requestedPlan}`,
        billingInterval: request.billingInterval ?? null,
        discountPercent,
        discountedAmount,
        adminEmail: founder.email,
      },
    });

    return { success: true, discountedAmount, discountPercent };
  },
});

/**
 * rejectSubscriptionRequestAsFounder — founder-only subscription rejection
 * (the canonical path since ROUND D (D5) deleted the dead myFunctions
 * twin). Same pattern as approve: patch directly + log.
 */
export const rejectSubscriptionRequestAsFounder = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    tokenIdentifier: v.string(),
    requestId: v.string(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const founder = await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);

    const request: any = await ctx.db.get(args.requestId as any);
    if (!request) throw new Error("Subscription request not found.");
    if (request.status !== 'pending_review') {
      throw new Error(`Request is not pending (current status: ${request.status}).`);
    }

    const now = new Date().toISOString();
    await ctx.db.patch(args.requestId as any, {
      status: 'rejected',
      reviewedAt: now,
      reviewedBy: founder.email,
      adminNotes: args.reason || null,
      updatedAt: now,
    } as any);

    // Notify the requesting user
    if (request.userId) {
      try {
        await ctx.db.insert("notifications", {
          firmId: request.firmId,
          userId: request.userId,
          title: 'Subscription Request Update',
          message: `Your upgrade request could not be verified. Reason: ${args.reason || 'Payment not confirmed. Please contact support.'}`,
          type: 'subscription_rejected',
          timestamp: Date.now(),
          isRead: false,
        } as any);
      } catch (e) {
        console.warn('[rejectSubscriptionRequestAsFounder] Notification insert failed:', e);
      }
    }

    // Log the admin action
    try {
      await ctx.db.insert("analytics_events", {
        firmId: "system",
        userId: args.tokenIdentifier,
        event: 'ADMIN ACTION: REJECTED SUBSCRIPTION REQUEST',
        properties: {
          targetFirmId: request.firmId,
          targetUserId: request.userId,
          adminEmail: founder.email,
          details: `Rejected ${request.currentPlan} → ${request.requestedPlan}. Reason: ${args.reason || 'none'}`,
          timestamp: Date.now(),
        },
        timestamp: Date.now(),
      });
    } catch (e) {
      console.warn('[rejectSubscriptionRequestAsFounder] Log insert failed:', e);
    }

    // ADM-01: server-side audit row.
    await logFounderAudit(ctx, founder, {
      action: "subscription_request_rejected",
      resource: "subscription_request",
      resourceId: args.requestId,
      targetFirmId: request.firmId,
      metadata: {
        planChange: `${request.currentPlan} → ${request.requestedPlan}`,
        reason: args.reason ?? null,
        adminEmail: founder.email,
      },
    });

    return { success: true };
  },
});

/**
 * Helper — compute the next billing date given an interval and start ISO.
 */
function computeNextBillingDate(interval: string, startIso: string): string {
  const start = new Date(startIso);
  if (interval === 'monthly') {
    start.setMonth(start.getMonth() + 1);
  } else {
    start.setFullYear(start.getFullYear() + 1);
  }
  return start.toISOString();
}

/**
 * getTrialMetrics — for the founder dashboard trial funnel.
 * Returns counts of active trials, trials ending soon (4 days), trials
 * ending today, and total trials started (lifetime).
 */
export const getTrialMetrics = query({
  args: { tokenIdentifier: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);
    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;

    // Fetch all firms with trialEndsAt set
    const firms = await ctx.db
      .query("firms")
      .withIndex("by_trial_ends", (q: any) => q.gte("trialEndsAt", 0))
      .take(1000);

    let activeTrials = 0;
    let endingIn4Days = 0;
    let endingToday = 0;
    let expiredUncleared = 0;  // firms whose trialEndsAt < now but trialPlan still set
    let totalTrialsStarted = 0;

    for (const f of firms) {
      const endsAt = (f as any).trialEndsAt;
      const plan = (f as any).trialPlan;
      if (!endsAt || !plan) continue;
      totalTrialsStarted++;
      if (endsAt > now) {
        activeTrials++;
        const msRemaining = endsAt - now;
        if (msRemaining < DAY) endingToday++;
        else if (msRemaining < 4 * DAY) endingIn4Days++;
      } else {
        // trialEndsAt is in the past but trialPlan still set → cron hasn't
        // cleared it yet (runs daily at 0:05 UTC).
        expiredUncleared++;
      }
    }

    return {
      activeTrials,
      endingIn4Days,
      endingToday,
      expiredUncleared,
      totalTrialsStarted,
    };
  },
});

// ════════════════════════════════════════════════════════════════════════════
// CRO AUDIT — ADD-ONS SYSTEM (Founder-facing queries + mutations)
// ════════════════════════════════════════════════════════════════════════════

/**
 * getAddonRequests — returns add-on requests filtered by status.
 * Default: 'pending_review'. Founder dashboard uses this to surface
 * pending add-on purchases for approval.
 */
export const getAddonRequests = query({
  args: {
    sessionToken: v.optional(v.string()),
    tokenIdentifier: v.string(),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);
    const status = args.status || 'pending_review';

    const requests = status === 'all'
      ? await ctx.db.query("subscriptionAddons").order("desc").take(200)
      : await ctx.db
          .query("subscriptionAddons")
          .withIndex("by_status", (q: any) => q.eq("status", status))
          .order("desc")
          .take(200);

    // Enrich with firm name
    const firmCache = new Map<string, any>();
    const enriched = await Promise.all((requests || []).map(async (r: any) => {
      let firm = firmCache.get(r.firmId);
      if (!firm && r.firmId) {
        try { firm = await ctx.db.get(r.firmId as any); } catch { firm = null; }
        if (firm) firmCache.set(r.firmId, firm);
      }
      return {
        id: r._id,
        firmId: r.firmId,
        firmName: firm?.name || 'Unknown Firm',
        userEmail: r.userEmail || '',
        addonId: r.addonId,
        addonName: r.addonName,
        billingInterval: r.billingInterval,
        amount: r.amount || 0,
        quantity: r.quantity || 1,
        status: r.status,
        notes: r.notes || null,
        requestedAt: r.requestedAt,
        activatedAt: r.activatedAt || null,
        cancelledAt: r.cancelledAt || null,
        reviewedBy: r.reviewedBy || null,
        discountPercent: r.discountPercent || null,
        discountedAmount: r.discountedAmount || null,
        discountReason: r.discountReason || null,
      };
    }));

    return enriched;
  },
});

/**
 * approveAddonRequestAsFounder — activates a pending add-on request.
 * Optionally applies a discount. The firm sees the add-on as 'active'
 * in their Billing & Plans page.
 */
export const approveAddonRequestAsFounder = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    tokenIdentifier: v.string(),
    requestId: v.string(),
    discountPercent: v.optional(v.number()),
    discountReason: v.optional(v.string()),
    adminNotes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const founder = await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);

    const request: any = await ctx.db.get(args.requestId as any);
    if (!request) throw new Error("Add-on request not found.");
    if (request.status !== 'pending_review') {
      throw new Error(`Request is not pending (current status: ${request.status}).`);
    }

    const discountPercent = Math.max(0, Math.min(100, args.discountPercent || 0));
    const originalAmount = request.amount || 0;
    const discountedAmount = Math.round(originalAmount * (1 - discountPercent / 100));

    const now = new Date().toISOString();
    await ctx.db.patch(args.requestId as any, {
      status: 'active',
      activatedAt: now,
      reviewedBy: founder.email,
      discountPercent,
      discountedAmount,
      discountReason: args.discountReason || null,
      notes: args.adminNotes || request.notes,
      updatedAt: now,
    } as any);

    // Notify the requesting user
    if (request.userId) {
      try {
        const discountMsg = discountPercent > 0
          ? ` A ${discountPercent}% discount was applied — your actual amount due is ₦${discountedAmount.toLocaleString()}.`
          : '';
        await ctx.db.insert("notifications", {
          firmId: request.firmId,
          userId: request.userId,
          title: 'Add-On Activated',
          message: `Your ${request.addonName} add-on has been activated.${discountMsg}`,
          type: 'addon_activated',
          timestamp: Date.now(),
          isRead: false,
        } as any);
      } catch (e) {
        console.warn('[approveAddonRequestAsFounder] Notification insert failed:', e);
      }
    }

    // Log the admin action
    try {
      await ctx.db.insert("analytics_events", {
        firmId: "system",
        userId: args.tokenIdentifier,
        event: 'ADMIN ACTION: APPROVED ADD-ON REQUEST',
        properties: {
          targetFirmId: request.firmId,
          targetUserId: request.userId,
          adminEmail: founder.email,
          details: `Approved ${request.addonName} (qty ${request.quantity || 1}). Original: ₦${originalAmount}. Discount: ${discountPercent}%. Final: ₦${discountedAmount}. Notes: ${args.adminNotes || 'none'}`,
          timestamp: Date.now(),
        },
        timestamp: Date.now(),
      });
    } catch (e) {
      console.warn('[approveAddonRequestAsFounder] Log insert failed:', e);
    }

    // ADM-01: server-side audit row — add-on grants change billing entitlements.
    await logFounderAudit(ctx, founder, {
      action: "addon_request_approved",
      resource: "addon_request",
      resourceId: args.requestId,
      targetFirmId: request.firmId ?? null,
      metadata: {
        addonName: request.addonName ?? null,
        discountPercent,
        discountedAmount,
        adminEmail: founder.email,
      },
    });

    return { success: true, discountedAmount, discountPercent };
  },
});

/**
 * rejectAddonRequestAsFounder — rejects a pending add-on request.
 */
export const rejectAddonRequestAsFounder = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    tokenIdentifier: v.string(),
    requestId: v.string(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const founder = await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);

    const request: any = await ctx.db.get(args.requestId as any);
    if (!request) throw new Error("Add-on request not found.");
    if (request.status !== 'pending_review') {
      throw new Error(`Request is not pending (current status: ${request.status}).`);
    }

    const now = new Date().toISOString();
    await ctx.db.patch(args.requestId as any, {
      status: 'cancelled',  // reuse 'cancelled' status for rejected too
      cancelledAt: now,
      reviewedBy: founder.email,
      notes: args.reason || null,
      updatedAt: now,
    } as any);

    if (request.userId) {
      try {
        await ctx.db.insert("notifications", {
          firmId: request.firmId,
          userId: request.userId,
          title: 'Add-On Request Update',
          message: `Your ${request.addonName} add-on request could not be verified. Reason: ${args.reason || 'Please contact support.'}`,
          type: 'addon_rejected',
          timestamp: Date.now(),
          isRead: false,
        } as any);
      } catch (e) {
        console.warn('[rejectAddonRequestAsFounder] Notification insert failed:', e);
      }
    }

    // ADM-01: server-side audit row.
    await logFounderAudit(ctx, founder, {
      action: "addon_request_rejected",
      resource: "addon_request",
      resourceId: args.requestId,
      targetFirmId: request.firmId ?? null,
      metadata: {
        addonName: request.addonName ?? null,
        reason: args.reason ?? null,
        adminEmail: founder.email,
      },
    });

    return { success: true };
  },
});

// ── Real-Time Presence for Admin Dashboard ──────────────────────────────
// Returns all currently-online users across ALL firms, for the founder's
// admin dashboard. Each entry includes the user's name, email, firm name,
// and how long ago their last heartbeat was.
export const getAllPresenceForAdmin = query({
  args: { tokenIdentifier: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);

    const ACTIVE_THRESHOLD = 90 * 1000; // 90 seconds — heartbeat fires every 20s
    const cutoff = Date.now() - ACTIVE_THRESHOLD;

    // Fetch all presence records updated within the active window
    // Bounded table scan with post-filter (recency window — no updatedAt
    // index on presence; rows ≈ one per user, capped at 5000).
    const activePresence = await ctx.db
      .query("presence")
      .filter((q: any) => q.gte(q.field("updatedAt"), cutoff))
      .take(5000);

    if (activePresence.length === 0) return [];

    // Enrich with user + firm details
    const result: any[] = [];
    for (const p of activePresence) {
      let userName = p.userName || 'Unknown';
      let userEmail = '';
      let firmName = '';
      let product = '';

      // Fetch user details
      try {
        const user: any = await ctx.db.get(p.userId as any);
        if (user) {
          userName = user.name || userName;
          userEmail = user.email || '';
          product = user.product || '';
        }
      } catch {}

      // Fetch firm name
      if (p.firmId) {
        try {
          const firm: any = await ctx.db.get(p.firmId as any);
          if (firm) firmName = firm.name || '';
        } catch {}
      }

      result.push({
        userId: p.userId,
        userName,
        userEmail,
        firmId: p.firmId,
        firmName,
        product,
        lastSeen: p.updatedAt,
        secondsAgo: Math.round((Date.now() - (p.updatedAt || Date.now())) / 1000),
        isOnline: true,
      });
    }

    // Group by firm for the admin dashboard
    return result.sort((a, b) => b.lastSeen - a.lastSeen);
  },
});

// ── Security Events Log ─────────────────────────────────────────────────
// Returns recent security-relevant events for the admin Security Center.
export const getSecurityEventsForAdmin = query({
  args: { tokenIdentifier: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);

    // Fetch recent security-relevant events from analytics_events
    const recentEvents = await ctx.db
      .query("analytics_events")
      .filter((q: any) =>
        q.or(
          q.eq(q.field("event"), "login_failed"),
          q.eq(q.field("event"), "disposable_email_blocked"),
          q.eq(q.field("event"), "unauthorized_access"),
          q.eq(q.field("event"), "signup_blocked"),
        )
      )
      .order("desc")
      .take(50);

    return recentEvents.map((e: any) => ({
      id: e._id,
      eventType: e.event,
      email: e.properties?.email || '',
      ip: e.properties?.ip || '',
      details: e.properties?.details || e.event,
      timestamp: e.timestamp,
    }));
  },
});

/**
 * query: getAloaUsageStats
 *
 * PRIVACY-SAFE ALOA usage analytics for the founder app.
 *
 * Returns AGGREGATE COUNTS ONLY — never returns message content,
 * tool results, or error details. The founder can see:
 *   - Total AI messages across the platform (today/7d/30d)
 *   - Per-firm breakdown (message count, conversation count, error rate,
 *     last activity timestamp, top tool actions, models used)
 *   - Platform-wide tool-action distribution
 *   - Platform-wide error rate
 *
 * This fixes the issue where ALOA usage was completely invisible to the
 * founder after the privacy lockdown. The lockdown correctly stopped
 * exposing message CONTENT — but it also accidentally blocked all
 * aggregate usage stats. This query restores visibility without
 * compromising privacy.
 */
export const getAloaUsageStats = query({
  args: { tokenIdentifier: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);

    const now = Date.now();
    const oneDayAgo = now - 24 * 60 * 60 * 1000;
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
    const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;

    // Fetch all ALOA messages (indexed by firm)
    // We take a large batch to aggregate — this is fine for a few thousand messages
    const allMessages = await ctx.db
      .query("aloaMessages")
      .order("desc")
      .take(5000);

    // Fetch all ALOA conversations for conversation counts
    const allConversations = await ctx.db
      .query("aloaConversations")
      .take(2000);

    // ─── Platform-wide stats ──────────────────────────────────────────────
    const totalMessages = allMessages.length;
    const messagesToday = allMessages.filter((m: any) => m.createdAt > oneDayAgo).length;
    const messages7d = allMessages.filter((m: any) => m.createdAt > sevenDaysAgo).length;
    const messages30d = allMessages.filter((m: any) => m.createdAt > thirtyDaysAgo).length;
    const errorCount = allMessages.filter((m: any) => m.isError).length;
    const errorRate = totalMessages > 0 ? (errorCount / totalMessages) * 100 : 0;

    // Tool action distribution (aggregate, no content)
    // NOTE: toolAction can be either a string (legacy) or an object
    // { type: 'modal', modalType: 'demoUpsell', ... } (current).
    // When it's an object, we extract the .type string as the action label
    // so the distribution chart shows "modal", "navigate", etc. instead of
    // "[object Object]" (which happens when JS coerces an object to a key).
    const toolActionCounts: Record<string, number> = {};
    for (const msg of allMessages) {
      if (msg.toolAction) {
        const actionLabel = typeof msg.toolAction === 'string'
          ? msg.toolAction
          : (msg.toolAction as any)?.type || (msg.toolAction as any)?.modalType || 'unknown_action';
        toolActionCounts[actionLabel] = (toolActionCounts[actionLabel] || 0) + 1;
      }
    }

    // Model distribution
    // NOTE: modelUsed should be a string, but defensive-coerce in case
    // an object slipped through (e.g. from a proxy response).
    const modelCounts: Record<string, number> = {};
    for (const msg of allMessages) {
      if (msg.modelUsed) {
        const modelLabel = typeof msg.modelUsed === 'string'
          ? msg.modelUsed
          : String(msg.modelUsed);
        modelCounts[modelLabel] = (modelCounts[modelLabel] || 0) + 1;
      }
    }

    // ─── Per-firm breakdown ───────────────────────────────────────────────
    const firmStatsMap: Record<string, {
      firmId: string;
      messageCount: number;
      conversationCount: number;
      errorCount: number;
      lastActivity: number;
      toolActions: Record<string, number>;
    }> = {};

    // Aggregate messages by firm
    for (const msg of allMessages) {
      const firmId = msg.firmId || 'unknown';
      if (!firmStatsMap[firmId]) {
        firmStatsMap[firmId] = {
          firmId,
          messageCount: 0,
          conversationCount: 0,
          errorCount: 0,
          lastActivity: 0,
          toolActions: {},
        };
      }
      firmStatsMap[firmId].messageCount++;
      if (msg.isError) firmStatsMap[firmId].errorCount++;
      if (msg.createdAt > firmStatsMap[firmId].lastActivity) {
        firmStatsMap[firmId].lastActivity = msg.createdAt;
      }
      if (msg.toolAction) {
        // Same defensive extraction as the platform-wide distribution above
        const actionLabel = typeof msg.toolAction === 'string'
          ? msg.toolAction
          : (msg.toolAction as any)?.type || (msg.toolAction as any)?.modalType || 'unknown_action';
        firmStatsMap[firmId].toolActions[actionLabel] =
          (firmStatsMap[firmId].toolActions[actionLabel] || 0) + 1;
      }
    }

    // Aggregate conversations by firm
    for (const conv of allConversations) {
      const firmId = conv.firmId || 'unknown';
      if (!firmStatsMap[firmId]) {
        firmStatsMap[firmId] = {
          firmId,
          messageCount: 0,
          conversationCount: 0,
          errorCount: 0,
          lastActivity: 0,
          toolActions: {},
        };
      }
      firmStatsMap[firmId].conversationCount++;
    }

    // Fetch firm names for display
    // NOTE: firmId on messages can be either a Convex _id or a custom UUID
    // (the frontend uses both). ctx.db.get only works with Convex IDs —
    // for custom UUIDs we fall back to querying the firms table by the
    // custom `id` field. This fixes the "Unknown Firm" issue where active
    // queries were attributed to 'Unknown Firm' because the lookup threw.
    const firmIds = Object.keys(firmStatsMap).filter(id => id !== 'unknown');
    const firmNames: Record<string, { name: string; product: string }> = {};
    for (const firmId of firmIds) {
      try {
        // Strategy 1: Try as Convex _id (fast path)
        let firm: any = await ctx.db.get(firmId as any);
        // Strategy 2: Query by custom `id` field (for UUID firmIds)
        if (!firm) {
          firm = await ctx.db
            .query("firms")
            .filter((q: any) => q.eq(q.field("id"), firmId))
            .first();
        }
        if (firm) {
          firmNames[firmId] = {
            name: (firm as any).name || 'Unknown Firm',
            product: (firm as any).product || 'vega',
          };
        }
      } catch {}
    }

    // Build per-firm array (sorted by message count desc)
    const perFirm = Object.values(firmStatsMap)
      .map(stat => ({
        firmId: stat.firmId,
        firmName: firmNames[stat.firmId]?.name || 'Unknown Firm',
        product: firmNames[stat.firmId]?.product || 'unknown',
        messageCount: stat.messageCount,
        conversationCount: stat.conversationCount,
        errorCount: stat.errorCount,
        errorRate: stat.messageCount > 0 ? (stat.errorCount / stat.messageCount) * 100 : 0,
        lastActivity: stat.lastActivity,
        lastActivityAgo: stat.lastActivity > 0 ? Math.round((now - stat.lastActivity) / 1000 / 60) : null, // minutes ago
        topToolActions: Object.entries(stat.toolActions)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([action, count]) => ({ action, count })),
      }))
      .sort((a, b) => b.messageCount - a.messageCount);

    // Active AI firms (used ALOA in last 7 days)
    const activeAiFirms = perFirm.filter(f => f.lastActivity > sevenDaysAgo).length;

    return {
      platform: {
        totalMessages,
        messagesToday,
        messages7d,
        messages30d,
        totalConversations: allConversations.length,
        errorCount,
        errorRate: Math.round(errorRate * 100) / 100,
        activeAiFirms,
        totalAiFirms: perFirm.length,
      },
      toolActionDistribution: Object.entries(toolActionCounts)
        .sort((a, b) => b[1] - a[1])
        .map(([action, count]) => ({ action, count })),
      modelDistribution: Object.entries(modelCounts)
        .sort((a, b) => b[1] - a[1])
        .map(([model, count]) => ({ model, count })),
      perFirm: perFirm.slice(0, 50), // Top 50 firms by usage
    };
  },
});


// ─── D15 minimal usage telemetry — the Evidence aggregate (2026-12-18) ───────
// The simplification programme (docs/audits/04) needed real adoption signal:
// until now every usage judgement was honestly labelled "architectural
// inference". module_open events (nav / Settings / Financials / Help opens)
// now flow into analytics_events via the staff-gated analytics:trackEvent
// mutation; this founder-gated query aggregates them into the per-module /
// per-day counts the next Evidence column will cite. Privacy: counts and
// module NAMES only — no user ids, no content, no firm record data.
export const getModuleUsageSummary = query({
  args: {
    tokenIdentifier: v.string(),
    sessionToken: v.optional(v.string()),
    days: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);
    const days = Math.min(Math.max(args.days ?? 30, 1), 90);
    const since = Date.now() - days * 24 * 60 * 60 * 1000;

    // Bounded read (Item 4 policy): analytics_events via the by_timestamp
    // index, capped at 5000 rows — module_open is a counter event, so the
    // cap is documented truncation, never an OOM.
    const events = (await ctx.db
      .query("analytics_events")
      .withIndex("by_timestamp", (q: any) => q.gte("timestamp", since))
      .take(5000)) as any[];

    const moduleOpens = events.filter((e) => e.event === 'module_open');
    const byModule = new Map<string, number>();
    const byDay = new Map<string, number>();
    const firms = new Set<string>();
    const byFirm = new Map<string, number>();

    for (const e of moduleOpens) {
      const moduleName = String(e.properties?.module || 'unknown');
      byModule.set(moduleName, (byModule.get(moduleName) || 0) + 1);
      if (typeof e.timestamp === 'number') {
        const day = new Date(e.timestamp).toISOString().slice(0, 10);
        byDay.set(day, (byDay.get(day) || 0) + 1);
      }
      if (e.firmId) {
        firms.add(String(e.firmId));
        byFirm.set(String(e.firmId), (byFirm.get(String(e.firmId)) || 0) + 1);
      }
    }

    return {
      days,
      totalModuleOpens: moduleOpens.length,
      sampledRows: events.length,
      truncated: events.length >= 5000,
      distinctFirms: firms.size,
      topModules: Array.from(byModule.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 25)
        .map(([module, opens]) => ({ module, opens })),
      opensByDay: Array.from(byDay.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(-days)
        .map(([day, opens]) => ({ day, opens })),
      topFirms: Array.from(byFirm.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 20)
        .map(([firmId, opens]) => ({ firmId, opens })),
    };
  },
});

/**
 * getProductActivityDigest — founder-gated daily operational-activity
 * digest across ALL THREE PRODUCTS (intelligence round, 2026-12-23).
 *
 * Reads ONLY the derived layer (usage_snapshots.telemetry — the plain
 * counters aggregateDailyMetrics computes nightly from the existing
 * operational records). No operational documents are read here, no record
 * content, no ids — this is exactly the aggregation boundary the
 * three-layer architecture mandates: founder intelligence consumes
 * rollups, never customer records.
 *
 * Answers, with measured facts (not estimates):
 *   - which firms showed product activity yesterday / this week
 *   - VEGA workflow volume (matters created, invoices issued, documents
 *     uploaded, tasks completed)
 *   - Atrium tenancy flow (allocations / renewals / endings)
 *   - Sentry gate pressure (check-ins, check-outs, denied entries,
 *     rejected passes)
 *   - adoption signal (module opens) per product
 */
export const getProductActivityDigest = query({
  args: {
    tokenIdentifier: v.string(),
    sessionToken: v.optional(v.string()),
    days: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireFounder(ctx, args.tokenIdentifier, args.sessionToken);
    const days = Math.min(Math.max(args.days ?? 7, 1), 30);

    // Window: the last N UTC days (inclusive of today's partial snapshot).
    const dayKeys: string[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      dayKeys.push(d.toISOString().slice(0, 10));
    }

    // Firm product identity — one bounded read, mirrors getFounderMetrics.
    const firms = await ctx.db.query("firms").take(500);
    const firmProduct = new Map<string, string>();
    for (const f of firms as any[]) {
      const raw = String(f.product || 'unknown');
      const norm = raw === 'legal' || raw === 'vega' ? 'vega'
        : raw === 'property' || raw === 'atrium' ? 'atrium'
        : raw === 'unified' || raw === 'komplete' ? 'komplete'
        : raw;
      firmProduct.set(String(f._id), norm);
    }

    // Snapshot reads are bounded per firm per day (compound index).
    const totals = {
      moduleOpens: 0,
      matterCreated: 0, invoiceIssued: 0, documentUploaded: 0, taskCompleted: 0,
      tenancyAllocated: 0, tenancyRenewed: 0, tenancyEnded: 0,
      gateCheckIns: 0, gateCheckOuts: 0, deniedEntries: 0, rejectedPasses: 0,
    };
    const byProduct: Record<string, { firms: number; moduleOpens: number; operationalEvents: number }> = {};
    const perDay: { date: string; moduleOpens: number; operationalEvents: number }[] = dayKeys.map((date) => ({
      date, moduleOpens: 0, operationalEvents: 0,
    }));
    const dayIndex = new Map(dayKeys.map((d, i) => [d, i]));
    const activeFirms = new Set<string>();
    let snapshotsRead = 0;

    for (const firm of firms as any[]) {
      for (const date of dayKeys) {
        const snap = await ctx.db
          .query("usage_snapshots")
          .withIndex("by_firm_date", (q: any) =>
            q.eq("firmId", String(firm._id)).eq("date", date))
          .first();
        if (!snap) continue;
        snapshotsRead++;
        const t: any = snap.telemetry;
        if (!t) continue;
        activeFirms.add(String(firm._id));

        const moduleOpens = Number(t.moduleOpens || 0);
        const operational = Number(t.workflow?.matterCreated || 0)
          + Number(t.workflow?.invoiceIssued || 0)
          + Number(t.workflow?.documentUploaded || 0)
          + Number(t.workflow?.taskCompleted || 0)
          + Number(t.workflow?.tenancyAllocated || 0)
          + Number(t.workflow?.tenancyRenewed || 0)
          + Number(t.workflow?.tenancyEnded || 0)
          + Number(t.sentry?.gateCheckIns || 0)
          + Number(t.sentry?.gateCheckOuts || 0)
          + Number(t.sentry?.deniedEntries || 0)
          + Number(t.sentry?.rejectedPasses || 0);

        totals.moduleOpens += moduleOpens;
        totals.matterCreated += Number(t.workflow?.matterCreated || 0);
        totals.invoiceIssued += Number(t.workflow?.invoiceIssued || 0);
        totals.documentUploaded += Number(t.workflow?.documentUploaded || 0);
        totals.taskCompleted += Number(t.workflow?.taskCompleted || 0);
        totals.tenancyAllocated += Number(t.workflow?.tenancyAllocated || 0);
        totals.tenancyRenewed += Number(t.workflow?.tenancyRenewed || 0);
        totals.tenancyEnded += Number(t.workflow?.tenancyEnded || 0);
        totals.gateCheckIns += Number(t.sentry?.gateCheckIns || 0);
        totals.gateCheckOuts += Number(t.sentry?.gateCheckOuts || 0);
        totals.deniedEntries += Number(t.sentry?.deniedEntries || 0);
        totals.rejectedPasses += Number(t.sentry?.rejectedPasses || 0);

        const product = firmProduct.get(String(firm._id)) || 'unknown';
        if (!byProduct[product]) byProduct[product] = { firms: 0, moduleOpens: 0, operationalEvents: 0 };
        byProduct[product].moduleOpens += moduleOpens;
        byProduct[product].operationalEvents += operational;

        const di = dayIndex.get(date);
        if (di !== undefined) {
          perDay[di].moduleOpens += moduleOpens;
          perDay[di].operationalEvents += operational;
        }
      }
    }
    for (const [product, stats] of Object.entries(byProduct)) {
      stats.firms = (firms as any[]).filter((f) => (firmProduct.get(String(f._id)) || 'unknown') === product).length;
    }

    return {
      days,
      snapshotsRead,
      activeFirmsWithTelemetry: activeFirms.size,
      totals,
      byProduct,
      perDay,
      // Honest-truncation contract: the digest reads capped snapshots, so
      // large platforms see a documented bound, never a silent partial.
      bounded: { firmsCap: 500, daysCap: 30 },
    };
  },
});

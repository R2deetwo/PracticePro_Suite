
import { mutation, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";
import {
    isValidTelemetryEventName,
    areTelemetryPropertiesValid,
    normalizeProduct,
    MAX_BATCH_EVENTS,
} from "./telemetryCatalog";

// ─── Unified batch ingestion (intelligence round, 2026-12-23) ──────────────

/** How far back a clientEventId can be deduplicated (7 days — a client
 *  retry storm older than this is a new event, not a replay). */
const DEDUPE_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

/** UTC calendar day ("YYYY-MM-DD") for a given epoch-ms moment. The single
 *  date definition for every snapshot/aggregation writer. */
export function utcDayFor(ms: number): string {
    return new Date(ms).toISOString().slice(0, 10);
}

/** Start-of-UTC-day epoch-ms for a "YYYY-MM-DD" string. */
export function utcDayStartMs(date: string): number {
    return Date.parse(`${date}T00:00:00.000Z`);
}

/**
 * mutation: trackEvent
 * Used to record an analytics event from the app.
 * Compatible with the Founder's Dashboard Project.
 *
 * Round 8 auth retrofit: firmId/userId were caller-supplied and trusted —
 * anyone could forge analytics rows for any firm/user. The caller is now
 * resolved against the users table and firm-scoped.
 *
 * Round 8 dead-code removal: getUsersList / getFirmsList (no-args dumps of
 * every user email + firm directory), getDashboardData (global snapshots),
 * getUserActivity / getFirmActivity (cross-firm analytics feeds) all had
 * ZERO callers after the admin dashboard redesign and leaked cross-firm
 * data to any unauthenticated caller. They were deleted.
 *
 * 2026-12-28 hotfix: firmId/userId are now OPTIONAL in the validator.
 * The anonymous-funnel branch below was added 2026-09-23, but the
 * validator still required firmId/userId — so every landing page_view
 * was rejected by ArgumentValidationError BEFORE the handler could run
 * (the live "missing the required field firmId" spam in prod logs, and
 * the visitor funnel recording nothing). The handler already defaulted
 * both fields ('public' / 'anonymous'), so the validator is the only
 * thing that changed — the anonymous safe-list and staff auth are
 * untouched.
 */
export const trackEvent = mutation({
  args: {
    firmId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userId: v.optional(v.string()),
    event: v.string(),
    properties: v.any(),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // 2026-09-23 ALOA audit fix — ANONYMOUS FUNNEL EVENTS.
    // The landing page fires `page_view` via a bare fetch (no session, no
    // firm, no user) so the founder's visitor analytics can measure
    // landing effectiveness. Those calls were rejected by BOTH the
    // required-field validator (missing firmId/userId) and
    // requireStaffCaller — every public page view failed with an
    // ArgumentValidationError in the Convex log and the visitor funnel
    // recorded NOTHING. Anonymous events are now accepted for a strict
    // safe-list of funnel event names and stored with public markers;
    // everything else still requires a verified staff caller.
    const ANONYMOUS_SAFE_EVENTS = new Set(['page_view']);
    const hasIdentityContext = !!(args.sessionToken || args.userEmail || args.userId);
    if (!hasIdentityContext) {
      if (!ANONYMOUS_SAFE_EVENTS.has(args.event)) {
        throw new Error(
          "Unauthenticated: this analytics event requires a signed-in caller."
        );
      }
      await ctx.db.insert("analytics_events", {
        firmId: args.firmId || 'public',
        userId: 'anonymous',
        event: args.event,
        properties: args.properties,
        timestamp: Date.now(),
      });
      return;
    }
    await requireStaffCaller(ctx, { sessionToken: args.sessionToken,
      userEmail: args.userEmail,
      userId: args.userId,
      firmId: args.firmId,
    });
    await ctx.db.insert("analytics_events", {
      firmId: args.firmId || 'unknown',
      userId: args.userId || 'unknown',
      event: args.event,
      properties: args.properties,
      timestamp: Date.now(),
    });
  },
});

/**
 * mutation: trackEvents — BATCH telemetry ingestion (the unified
 * intelligence foundation's writer).
 *
 * Why a batch sibling of trackEvent: the D15 client (usageTelemetry.ts)
 * queues module_open events and flushes on an idle timer; before this
 * mutation every queued event cost one HTTP round-trip + one mutation
 * execution. One batched call per flush cuts N function executions to 1
 * while producing the exact same rows.
 *
 * Contract:
 *   - ONE staff-caller resolution per batch (the batch rides the signed-in
 *     session; every event is attributed to that verified caller — the
 *     client can never attribute an event to another user/firm).
 *   - Server-authoritative timestamp (Date.now() at ingestion).
 *   - Server-authoritative product attribution (resolved from the firms
 *     record, never from client args).
 *   - Per-event catalog gates (name + properties) from telemetryCatalog.ts
 *     — invalid events are SKIPPED (counted, never written) instead of
 *     failing the batch; one malformed event cannot poison its siblings.
 *   - Idempotency: a caller-supplied clientEventId is checked against
 *     by_client_event before insert; duplicates are skipped silently so
 *     client retries / pagehide+timer double-flushes never double-count.
 *   - Legacy trackEvent keeps its exact behaviour (including the anonymous
 *     page_view funnel) — this mutation is additive.
 */
export const trackEvents = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userId: v.string(),
    userEmail: v.optional(v.string()),
    source: v.optional(v.string()),
    events: v.array(v.object({
      event: v.string(),
      properties: v.optional(v.any()),
      clientEventId: v.optional(v.string()),
    })),
  },
  handler: async (ctx, args) => {
    // Exactly one identity verification for the whole batch — same posture
    // and same guarantee as trackEvent (Round 8 retrofit).
    await requireStaffCaller(ctx, {
      sessionToken: args.sessionToken,
      userEmail: args.userEmail,
      userId: args.userId,
      firmId: args.firmId,
    });

    // Server-authoritative product attribution from the firm record.
    const firm = (await ctx.db.get(args.firmId as any)) as any;
    const product = normalizeProduct(firm?.product);
    const source = typeof args.source === 'string' ? args.source.slice(0, 40) : 'usageTelemetry';

    // Never process more than MAX_BATCH_EVENTS — the client queue caps
    // itself, so a larger array is client misuse; process the head and
    // report the rest as skipped.
    const batch = args.events.slice(0, MAX_BATCH_EVENTS);
    const dedupeWindowStart = Date.now() - DEDUPE_LOOKBACK_MS;

    let accepted = 0;
    let skipped = 0;

    for (const item of batch) {
      // Catalog gates — a counter-telemetry stream, not a content store.
      if (!isValidTelemetryEventName(item.event) ||
          !areTelemetryPropertiesValid(item.properties)) {
        skipped++;
        continue;
      }

      // Idempotency — skip events this client already got acknowledged.
      if (item.clientEventId) {
        const dupe = await ctx.db
          .query("analytics_events")
          .withIndex("by_client_event", (q: any) =>
            q.eq("clientEventId", item.clientEventId))
          .first();
        if (dupe && dupe.timestamp >= dedupeWindowStart) {
          skipped++;
          continue;
        }
      }

      await ctx.db.insert("analytics_events", {
        firmId: args.firmId || 'unknown',
        userId: args.userId || 'unknown',
        event: item.event,
        properties: item.properties ?? {},
        timestamp: Date.now(),
        product,
        source,
        clientEventId: item.clientEventId,
      });
      accepted++;
    }

    return { accepted, skipped };
  },
});

/**
 * internalMutation: aggregateDailyMetrics
 * Background task to take nightly snapshots of firm growth and health.
 *
 * DATE FIX (intelligence round, 2026-12-23): the cron registration used to
 * pass `{ date: new Date().toISOString()… }` — evaluated at DEPLOY time,
 * so every nightly run stamped the same deploy date into usage_snapshots,
 * piling rows onto one calendar day and corrupting matterGrowth / health
 * history (the "previous day" lookup read the wrong row). The date now
 * defaults to the UTC day computed INSIDE the run; the arg remains for
 * explicit/replay invocations (tests, backfills).
 *
 * TELEMETRY COUNTERS (same round): each snapshot now also carries the
 * firm's operational-activity counters for that UTC day, derived from
 * EXISTING records only — no new collection, no content, no ids:
 *   - moduleOpens: adoption signal already in analytics_events
 *   - workflow.*: the workflow_events ledger (15 typed lifecycle events
 *     shared by VEGA + Atrium writers)
 *   - sentry.*: visitor_tokens gate activity + securityEvents
 *     denied/rejected counts
 * All reads are index-bounded with documented caps (Item 4 policy).
 */
export const aggregateDailyMetrics = internalMutation({
  args: { date: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // Compute the day INSIDE the run (server clock) unless explicitly given.
    const date = args.date ?? utcDayFor(Date.now());
    const dayStartMs = utcDayStartMs(date);
    const dayEndMs = dayStartMs + 24 * 60 * 60 * 1000;

    // 1. Get all firms
    const firms = await ctx.db.query("firms").take(500);

    for (const firm of firms) {
      // Aggregate matters
      const matters = await ctx.db
        .query("matters")
        .withIndex("by_firm", (q) => q.eq("firmId", firm._id))
        .take(1000);

      // Aggregate users
      const users = await ctx.db
        .query("users")
        .withIndex("by_firm", (q) => q.eq("firmId", firm._id))
        .take(500);

      // Aggregate revenue (assuming invoices)
      const invoices = await ctx.db
        .query("invoices")
        .withIndex("by_firm", (q) => q.eq("firmId", firm._id))
        .take(500);
      const revenue = invoices
        .filter((i: any) => i.status === "Paid")
        .reduce((sum: number, i: any) => sum + (i.total_amount || 0), 0);

      // ── Daily operational-activity counters (from EXISTING records) ──
      // Every read is index-bounded; counters are plain counts (never ids,
      // never content). Caps documented per read (Item 4 policy).
      const moduleOpens = (await ctx.db
        .query("analytics_events")
        .withIndex("by_firm_event", (q: any) =>
          q.eq("firmId", firm._id as string).eq("event", "module_open"))
        .filter((q: any) => q.gte(q.field("timestamp"), dayStartMs))
        .take(1000))
        .filter((e: any) => e.timestamp < dayEndMs).length;

      // workflow_events ledger — one compound-index seek per day window.
      const workflowRows = (await ctx.db
        .query("workflow_events")
        .withIndex("by_firm_created", (q: any) =>
          q.eq("firmId", firm._id as string)
           .gte("createdAt", dayStartMs)
           .lt("createdAt", dayEndMs))
        .take(500)) as any[];
      const countType = (t: string) => workflowRows.filter((w) => w.type === t).length;
      const workflow = {
        matterCreated: countType('matter_created'),
        invoiceIssued: countType('invoice_issued'),
        documentUploaded: countType('document_uploaded'),
        taskCompleted: countType('task_completed'),
        tenancyAllocated: countType('tenancy_allocated'),
        tenancyRenewed: countType('tenancy_renewed'),
        tenancyEnded: countType('tenancy_ended'),
      };

      // Sentry gate activity — visitor_tokens carries checkedIn/checkedOut
      // embedded; the by_firm index bounds the read (cap 1000, same as the
      // existing daily report). securityEvents supplies denied/rejected.
      const tokens = (await ctx.db
        .query("visitor_tokens")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firm._id as string))
        .take(1000)) as any[];
      const sentry = {
        gateCheckIns: tokens.filter((t) => t.checkedInAt && t.checkedInAt >= dayStartMs && t.checkedInAt < dayEndMs).length,
        gateCheckOuts: tokens.filter((t) => t.checkedOutAt && t.checkedOutAt >= dayStartMs && t.checkedOutAt < dayEndMs).length,
        deniedEntries: 0,
        rejectedPasses: 0,
      };
      const securityRows = (await ctx.db
        .query("securityEvents")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firm._id as string))
        .take(500)) as any[];
      for (const s of securityRows) {
        if (!(s.timestamp >= dayStartMs && s.timestamp < dayEndMs)) continue;
        if (s.eventType === 'sentry_denied_entry') sentry.deniedEntries++;
        if (s.eventType === 'sentry_pass_attempt_rejected') sentry.rejectedPasses++;
      }

      const snapshot = {
        date,
        firmId: firm._id as string,
        totalMatters: matters.length,
        activeUsers: users.length,
        revenueToDate: revenue,
        telemetry: { moduleOpens, workflow, sentry },
      };

      // Check for existing snapshot for this date and firm
      const existing = await ctx.db
        .query("usage_snapshots")
        .withIndex("by_firm_date", (q) =>
          q.eq("firmId", firm._id as string).eq("date", date)
        )
        .first();

      if (existing) {
        await ctx.db.patch(existing._id, snapshot);
      } else {
        await ctx.db.insert("usage_snapshots", snapshot);
      }

      // 2. Health score calculation
      const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
      const recentLogins = (await ctx.db
          .query("presence")
          .withIndex("by_firm", (q) => q.eq("firmId", firm._id as string))
          .take(1000))
          .filter((p: any) => p.updatedAt && p.updatedAt > oneDayAgo).length;


      const previousDate = new Date(date);
      previousDate.setDate(previousDate.getDate() - 1);
      const isoPrevDate = previousDate.toISOString().split("T")[0];

      const prevSnapshot = await ctx.db
        .query("usage_snapshots")
        .withIndex("by_firm_date", (q) =>
          q.eq("firmId", firm._id as string).eq("date", isoPrevDate)
        )
        .first();

      const matterGrowth = matters.length - (prevSnapshot?.totalMatters || 0);

      // Score 0-100: weighted average (base 50, +10 per login, +5 per new matter)
      const score = Math.min(100, Math.max(0, (recentLogins * 10) + (matterGrowth * 5) + 50));

      const healthRecord = {
        firmId: firm._id as string,
        score,
        factors: { recentLogins, matterGrowth }
      };

      const existingHealth = await ctx.db
          .query("firm_health_scores")
          .withIndex("by_firm", (q) => q.eq("firmId", firm._id as string))
          .first();

      if (existingHealth) {
          await ctx.db.patch(existingHealth._id, healthRecord);
      } else {
          await ctx.db.insert("firm_health_scores", healthRecord);
      }
    }
  },
});

/**
 * internalMutation: purgeOldAnalyticsEvents — NDPA storage-limitation
 * retention for the telemetry ledger (intelligence round, 2026-12-23).
 *
 * analytics_events is the product-telemetry layer (layer B of the
 * three-layer architecture): it exists to answer adoption/usage questions,
 * not to be a second copy of the operational database. 180 days is the
 * agreed retention window — long enough for year-over-week adoption
 * trendlines inside a quarter-scale view, short enough to honour the
 * Nigeria Data Protection Act 2023 storage-limitation principle. The
 * derived layer (usage_snapshots / firm_health_scores) keeps the durable
 * aggregates; purging raw events never destroys the intelligence.
 *
 * Capped per run (telescoping delete: 20 batches × 300 rows) so the daily
 * job can never turn into an unbounded write workload.
 */
export const ANALYTICS_RETENTION_DAYS = 180;

export const purgeOldAnalyticsEvents = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - ANALYTICS_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    let deleted = 0;
    for (let i = 0; i < 20; i++) {
      const stale = await ctx.db
        .query("analytics_events")
        .withIndex("by_timestamp", (q: any) => q.lt("timestamp", cutoff))
        .order("asc")
        .take(300);
      if (stale.length === 0) break;
      for (const row of stale) {
        await ctx.db.delete(row._id);
        deleted++;
      }
    }
    return { deleted, cutoff };
  },
});

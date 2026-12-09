import { internalMutation, internalAction, internalQuery, query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { logError } from "./observability";
import { internal } from "./_generated/api";
import { requireStaffCaller, assertSameFirm } from "./callerAuth";
import { BACKGROUND_MODEL } from "./aiModels";
// ROUND 49 (owner spec 2026-12-03): pure legal court-reminder logic — client
// recipient resolution (client-only safeguards), dedup keys, client-safe /
// lawyer reminder templates.
import {
  resolveClientRecipient,
  legacyCourtReminderDedupKey,
  courtReminderDedupKey,
  hearingDayKey,
  hearingDateLabel,
  buildClientCourtReminderMessage,
  buildLawyerCourtReminderMessage,
  // ROUND 53 (owner spec 2026-12-06): scheduled-event reminder helpers.
  eventReminderDedupKey,
  buildEventReminderMessage,
  // ROUND 1 — C3: order-compliance deadline reminder helpers (the third
  // sibling scan: 7/2/0-day pre-deadline + the overdue pass).
  orderDeadlineDedupKey,
  orderDaysUntilDeadline,
  orderDeadlineMilestoneFor,
  orderPreviewOf,
  buildOrderDeadlineReminderMessage,
  buildOrderOverdueReminderMessage,
  // UI polish round (owner spec): file-review reminder helpers — the
  // fourth sibling scan (in-app only).
  reviewReminderMilestoneFor,
  lagosDayKeyOfIso,
  buildReviewReminderTitle,
  buildReviewReminderMessage,
} from "./legalCourtReminderLogic";
// ROUND 1 — C1/C3: the Lagos wall-clock day key (the single definition of
// "now" for the order-deadline scan's day arithmetic).
import { lagosTodayDayKey } from "./proceedings";
// ROUND 53: per-user reminder channel preferences (default-true) + the
// assigned user's WhatsApp destination.
import { userInAppRemindersOn, userWhatsAppNumber } from "./reminderChannels";

// ─── QUERY BOUNDING POLICY (Item 4, perf — 2026-09-12) ────────────────────────
// Every read in this module is BOUNDED — all 15 former .collect() terminals
// were index-scoped (by_firm / by_status) and now carry calibrated .take(n)
// caps (tasks 100, insights/messages/events 500, service_charges 1000,
// matters/properties 2000). No public function signature changed.


// ─────────────────────────────────────────────────────────────────────────────
// PROACTIVE INTELLIGENCE ENGINE — Phase 2
//
// This module runs server-side crons that make ARIA proactive rather than
// purely reactive. Three core capabilities:
//
//   1. DEADLINE SCANNER — Scans tasks/events for upcoming & overdue deadlines
//   2. ANOMALY DETECTOR — Flags unusual patterns (stalled matters, revenue drops, etc.)
//   3. AI MORNING BRIEFING — Generates a concise daily briefing per firm
//
// All findings are written to the `proactive_insights` table and surfaced
// as in-app notifications.  The morning briefing is additionally stored as a
// special conversation in `aloaConversations` so it appears in ARIA chat.
// ─────────────────────────────────────────────────────────────────────────────

// ─── TYPES (inline for Convex portability) ──────────────────────────────────

type InsightCategory = "deadline" | "anomaly" | "briefing";
type InsightSeverity = "info" | "warning" | "critical";

// ─── QUERIES ────────────────────────────────────────────────────────────────

/**
 * Fetch un-dismissed insights for a firm, newest first.
 *
 * ROUND D (D6): this read was UNAUTHENTICATED — any caller with any firmId
 * could read another firm's deadline/anomaly/briefing insights (matter
 * titles, client names in the bodies). Retrofit follows dismissInsight's
 * Round 8 pattern: session-verified staff caller + firm binding.
 */
export const getInsights = query({
  args: {
    firmId: v.string(),
    category: v.optional(v.string()),
    dismissed: v.optional(v.boolean()),
    limit: v.optional(v.number()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, { firmId, category, dismissed, limit, sessionToken, userEmail }) => {
    const caller = await requireStaffCaller(ctx, { sessionToken, userEmail });
    assertSameFirm(caller, firmId as any);
    let q = ctx.db
      .query("proactive_insights")
      .withIndex("by_firm", (q) => q.eq("firmId", firmId));

    let results = await q.order("desc").take(limit ?? 50);

    if (category !== undefined) {
      results = results.filter((r) => r.category === category);
    }
    if (dismissed !== undefined) {
      results = results.filter((r) => (r.dismissed ?? false) === dismissed);
    }
    return results;
  },
});

/**
 * ROUND D (D6) — DELETION RECORD.
 *
 * getLatestBriefing and getInsightCounts removed: both were UNAUTHENTICATED
 * firmId-only reads with ZERO frontend callers — a cross-firm read hole with
 * no product value to preserve. The briefing surface is NOT dead:
 * storeBriefing writes each morning's briefing BOTH as a proactive_insights
 * row (rendered via the now-gated getInsights, including the AloaChat
 * briefing button) AND as an "☀️ Morning Briefing" ARIA conversation, so
 * the cron's output remains fully visible without these twins.
 */

// ─── MUTATIONS ──────────────────────────────────────────────────────────────

/** Dismiss an insight so it no longer appears in the feed. */
export const dismissInsight = mutation({
  args: {
    insightId: v.id("proactive_insights"),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Round 8 auth retrofit: dismissing was a bare id patch — any internet
    // caller could dismiss any firm's insights. Verify the caller owns it.
    const caller = await requireStaffCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const insight = await ctx.db.get(args.insightId);
    if (!insight) throw new Error("Insight not found");
    assertSameFirm(caller, insight.firmId as any);
    await ctx.db.patch(args.insightId, { dismissed: true, dismissedAt: Date.now() });
  },
});
// ─── CRON-TRIGGERED INTERNAL MUTATIONS ──────────────────────────────────────

/**
 * DEADLINE SCANNER (runs every 6 hours)
 *
 * Scans all firms for:
 *   - Tasks with dueDate within 48 hours (warning)
 *   - Tasks with dueDate in the past (critical / overdue)
 *   - Events (court dates) within 72 hours (warning) or past (critical)
 *   - Service charges overdue by 14+ days (critical — revenue at risk)
 *
 * Deduplicates by generating a deterministic key per entity+date so the same
 * insight isn't re-created on every scan.
 */
export const scanDeadlines = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const FORTY_EIGHT_H = 48 * 3600000;
    const SEVENTY_TWO_H = 72 * 3600000;
    const FOURTEEN_DAYS = 14 * 86400000;
    const todayStr = new Date().toISOString().split("T")[0]; // for dedup
    let created = 0;

    // Fetch all firms
    const firms = await ctx.db.query("firms").take(500);

    for (const firm of firms) {
      const firmId = firm._id as string;

      // ── TASKS ──────────────────────────────────────────────────────
      const tasks = await ctx.db
        .query("tasks")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .take(100);

      const pendingTasks = tasks.filter(
        (t) => t.status !== "Done" && t.status !== "done" && t.dueDate
      );

      for (const task of pendingTasks) {
        const due = typeof task.dueDate === "string"
          ? new Date(task.dueDate).getTime()
          : (task.dueDate as unknown as number);

        if (isNaN(due)) continue;

        const diff = due - now;
        let severity: InsightSeverity | null = null;
        let title = "";
        let body = "";

        if (diff < 0) {
          // Overdue
          const daysLate = Math.floor(Math.abs(diff) / 86400000);
          severity = "critical";
          title = `Overdue Task: ${task.title}`;
          body = `"${task.title}" was due ${daysLate} day(s) ago and is still incomplete.`;
        } else if (diff <= FORTY_EIGHT_H) {
          // Due within 48h
          const hoursLeft = Math.floor(diff / 3600000);
          severity = "warning";
          title = `Task Due Soon: ${task.title}`;
          body = `"${task.title}" is due in ${hoursLeft} hour(s).`;
        }

        if (severity) {
          const dedupKey = `deadline|task|${task._id}|${todayStr}`;
          const existing = await ctx.db
            .query("proactive_insights")
            .withIndex("by_firm_dedup", (q) => q.eq("firmId", firmId).eq("dedupKey", dedupKey))
            .first();

          if (!existing) {
            await ctx.db.insert("proactive_insights", {
              firmId,
              category: "deadline",
              severity,
              title,
              body,
              entityType: "task",
              entityId: task._id as string,
              dedupKey,
              dismissed: false,
              createdAt: now,
            });

            // Also create an in-app notification
            await ctx.db.insert("notifications", {
              firmId,
              userId: (task as any).assignedTo ?? firm.created_by ?? firm.createdBy ?? "",
              title,
              message: body,
              type: "deadline_reminder",
              isRead: false,
              createdAt: Date.now(),
            });

            created++;
          }
        }
      }

      // ── EVENTS (Court Dates / Hearings) ────────────────────────────
      const events = await ctx.db
        .query("events")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .take(500);

      const futureEvents = events.filter((e) => e.date);

      for (const event of futureEvents) {
        const eventTime = typeof event.date === "string"
          ? new Date(event.date).getTime()
          : (event.date as unknown as number);

        if (isNaN(eventTime)) continue;

        const diff = eventTime - now;
        let severity: InsightSeverity | null = null;
        let title = "";
        let body = "";

        if (diff < 0) {
          // Past event — might be missed
          severity = "info";
          title = `Past Event: ${event.title}`;
          body = `"${event.title}" was scheduled for ${new Date(eventTime).toLocaleDateString("en-NG")}. Verify outcome is recorded.`;
        } else if (diff <= SEVENTY_TWO_H) {
          severity = "warning";
          const hoursLeft = Math.floor(diff / 3600000);
          title = `Upcoming: ${event.title}`;
          body = `"${event.title}" is scheduled in ${hoursLeft} hour(s). Ensure preparation is complete.`;
        }

        if (severity) {
          const dedupKey = `deadline|event|${event._id}|${todayStr}`;
          const existing = await ctx.db
            .query("proactive_insights")
            .withIndex("by_firm_dedup", (q) => q.eq("firmId", firmId).eq("dedupKey", dedupKey))
            .first();

          if (!existing) {
            await ctx.db.insert("proactive_insights", {
              firmId,
              category: "deadline",
              severity,
              title,
              body,
              entityType: "event",
              entityId: event._id as string,
              dedupKey,
              dismissed: false,
              createdAt: now,
            });
            created++;
          }
        }
      }

      // ── SERVICE CHARGES (Atrium) — long-overdue revenue risk ───────
      const overdueCharges = await ctx.db
        .query("service_charges")
        .withIndex("by_firm_defaulter", (q) => q.eq("firmId", firmId).eq("isDefaulter", true))
        .take(1000);

      for (const charge of overdueCharges) {
        if ((charge.daysOverdue ?? 0) >= 14) {
          const dedupKey = `deadline|sc|${charge._id}|${todayStr}`;
          const existing = await ctx.db
            .query("proactive_insights")
            .withIndex("by_firm_dedup", (q) => q.eq("firmId", firmId).eq("dedupKey", dedupKey))
            .first();

          if (!existing) {
            await ctx.db.insert("proactive_insights", {
              firmId,
              category: "deadline",
              severity: "critical",
              title: `Revenue at Risk: ${charge.category} Service Charge`,
              body: `${charge.category} service charge for unit ${charge.unitId} is ${charge.daysOverdue} days overdue. Amount: ₦${charge.amount.toLocaleString()}. Consider escalating to formal demand.`,
              entityType: "service_charge",
              entityId: charge._id as string,
              dedupKey,
              dismissed: false,
              createdAt: now,
            });
            created++;
          }
        }
      }
    }

    return { created };
  },
});

/**
 * ANOMALY DETECTOR (runs daily at 6 AM UTC / 7 AM WAT)
 *
 * Scans for:
 *   - Stalled matters (no activity in 14+ days while still "Active")
 *   - High overdue ratios (Atrium: >50% of service charges are defaulters)
 *   - Inactive users (team members who haven't been seen in 14+ days)
 *   - Unread inbound messages older than 48 hours (Atrium)
 *   - Matters with no assigned users
 */
export const detectAnomalies = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    // Stale matter threshold: 30 days (was 14 — too aggressive)
    const STALE_THRESHOLD = 30 * 86400000;
    const FORTY_EIGHT_H = 48 * 3600000;
    const todayStr = new Date().toISOString().split("T")[0];
    let created = 0;

    const firms = await ctx.db.query("firms").take(500);

    for (const firm of firms) {
      const firmId = firm._id as string;

      // ─── BATCH: Fetch all non-dismissed insights for this firm ONCE ──
      // Previously: 2 DB queries per matter (dedup check + entity check)
      // = 1000 queries for a firm with 500 matters. Now: 1 query.
      const allFirmInsights = await ctx.db
        .query("proactive_insights")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .filter((q) => q.eq(q.field("dismissed"), false))
        .take(500);
      const existingDedupKeys = new Set(allFirmInsights.map((i) => i.dedupKey));
      const existingEntities = new Set(allFirmInsights.map((i) => `${i.entityType}:${i.entityId}`));

      // ── STALLED MATTERS ────────────────────────────────────────────
      // Phase 4 (perf): index seek for Active matters only (matters.by_status)
      // — closed/archived matters are no longer read into the cron's memory.
      const activeMatters = await ctx.db
        .query("matters")
        .withIndex("by_status", (q) => q.eq("firmId", firmId).eq("status", "Active"))
        .take(2000);

      for (const matter of activeMatters) {
        const lastUpdate = matter.updatedAt
          ? (typeof matter.updatedAt === "string"
              ? new Date(matter.updatedAt).getTime()
              : matter.updatedAt as number)
          : matter._creationTime;

        if (now - lastUpdate > STALE_THRESHOLD) {
          // ── ACTIVITY CROSS-CHECK (Phase 4 / audit 3.2) ───────────────
          // A matter whose ROW is old may still be actively worked on —
          // recent document uploads or note edits mean it is NOT stalled.
          // Probe the newest document + note for this matter (by_matter
          // index, newest-first) before creating a false "Stalled" insight.
          // The matterId forms (Convex _id vs legacy id copy) are the same
          // string in practice; probe both defensively.
          const matterIdForms = new Set<string>([String(matter._id)]);
          if (matter.id && String(matter.id) !== String(matter._id)) {
            matterIdForms.add(String(matter.id));
          }

          const toTs = (v: unknown): number => {
            if (typeof v === "string") {
              const t = new Date(v).getTime();
              return Number.isNaN(t) ? 0 : t;
            }
            return typeof v === "number" ? v : 0;
          };

          let latestActivity = lastUpdate;
          for (const mid of matterIdForms) {
            const [newestDoc, newestNote] = await Promise.all([
              ctx.db
                .query("documents")
                .withIndex("by_matter", (q) => q.eq("matterId", mid))
                .order("desc")
                .first(),
              ctx.db
                .query("notePages")
                .withIndex("by_matter", (q) => q.eq("matterId", mid))
                .order("desc")
                .first(),
            ]);
            latestActivity = Math.max(
              latestActivity,
              toTs(newestDoc?.updatedAt ?? newestDoc?.createdAt),
              newestDoc?._creationTime ?? 0,
              toTs(newestNote?.updatedAt ?? newestNote?.createdAt),
              newestNote?._creationTime ?? 0,
            );
          }

          if (now - latestActivity > STALE_THRESHOLD) {
            const daysStalled = Math.floor((now - latestActivity) / 86400000);
            const stallBucket = daysStalled < 60 ? '30-60' : daysStalled < 90 ? '60-90' : '90+';
            const dedupKey = `anomaly|stalled|${matter._id}|${stallBucket}`;

            // In-memory check — NO DB query needed
            if (!existingDedupKeys.has(dedupKey) && !existingEntities.has(`matter:${matter._id}`)) {
              await ctx.db.insert("proactive_insights", {
                firmId,
                category: "anomaly",
                severity: "warning",
                title: `Stalled Matter: ${matter.title}`,
                body: `"${matter.title}" has had no activity in ${daysStalled} days (no matter updates, document uploads, or note edits). Consider a status review or task assignment.`,
                entityType: "matter",
                entityId: matter._id as string,
                dedupKey,
                dismissed: false,
                createdAt: now,
              });
              existingDedupKeys.add(dedupKey);
              existingEntities.add(`matter:${matter._id}`);
              created++;
            }
          }
        }

        // ── UNASSIGNED MATTERS ──────────────────────────────────────
        if (
          !matter.assignedUsers ||
          (Array.isArray(matter.assignedUsers) && matter.assignedUsers.length === 0)
        ) {
          const dedupKey = `anomaly|unassigned|${matter._id}`;

          // In-memory check — NO DB query needed
          if (!existingDedupKeys.has(dedupKey)) {
            await ctx.db.insert("proactive_insights", {
              firmId,
              category: "anomaly",
              severity: "info",
              title: `Unassigned Matter: ${matter.title}`,
              body: `"${matter.title}" has no team members assigned. Assign counsel to ensure timely progress.`,
              entityType: "matter",
              entityId: matter._id as string,
              dedupKey,
              dismissed: false,
              createdAt: now,
            });
            existingDedupKeys.add(dedupKey);
            created++;
          }
        }
      }

      // ── HIGH DEFAULTER RATIO (Atrium) ──────────────────────────────
      const allCharges = await ctx.db
        .query("service_charges")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .take(1000);

      if (allCharges.length >= 3) {
        const defaulters = allCharges.filter((c) => c.isDefaulter).length;
        const ratio = defaulters / allCharges.length;

        if (ratio > 0.5) {
          const dedupKey = `anomaly|defaulter_ratio|${firmId}|${todayStr}`;
          const existing = await ctx.db
            .query("proactive_insights")
            .withIndex("by_firm_dedup", (q) => q.eq("firmId", firmId).eq("dedupKey", dedupKey))
            .first();

          if (!existing) {
            await ctx.db.insert("proactive_insights", {
              firmId,
              category: "anomaly",
              severity: "critical",
              title: "High Defaulter Ratio Detected",
              body: `${Math.round(ratio * 100)}% of service charges (${defaulters}/${allCharges.length}) are in default. Revenue recovery should be prioritized. Consider batch-issuing formal demand notices.`,
              entityType: "firm",
              entityId: firmId,
              dedupKey,
              dismissed: false,
              createdAt: now,
            });
            created++;
          }
        }
      }

      // ── UNREAD INBOUND MESSAGES (Atrium) ───────────────────────────
      const unreadInbound = await ctx.db
        .query("atrium_inbound_messages")
        .withIndex("by_firm_read", (q) => q.eq("firmId", firmId).eq("isRead", false))
        .take(500);

      const oldUnread = unreadInbound.filter((m) => now - m.receivedAt > FORTY_EIGHT_H);

      if (oldUnread.length >= 3) {
        const dedupKey = `anomaly|unread_msgs|${firmId}|${todayStr}`;
        const existing = await ctx.db
          .query("proactive_insights")
          .withIndex("by_firm_dedup", (q) => q.eq("firmId", firmId).eq("dedupKey", dedupKey))
          .first();

        if (!existing) {
          await ctx.db.insert("proactive_insights", {
            firmId,
            category: "anomaly",
            severity: "warning",
            title: `${oldUnread.length} Unread Tenant Messages`,
            body: `${oldUnread.length} inbound tenant messages have been unread for over 48 hours. Delayed responses may impact tenant satisfaction.`,
            entityType: "firm",
            entityId: firmId,
            dedupKey,
            dismissed: false,
            createdAt: now,
          });
          created++;
        }
      }
    }

    return { created };
  },
});

/**
 * AI MORNING BRIEFING (runs daily at 6:30 AM UTC / 7:30 AM WAT)
 *
 * For each firm with active users, generates a concise AI-powered briefing
 * that summarizes:
 *   - Overdue deadlines & upcoming court dates
 *   - Stalled matters & anomalies
 *   - Atrium: Revenue at risk, defaulter count
 *   - Suggested priorities for the day
 *
 * The briefing is stored both as a `proactive_insight` and as an
 * `aloaConversations` entry so it appears in the ARIA chat panel.
 */
export const generateMorningBriefing = internalAction({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const todayStr = new Date().toISOString().split("T")[0];
    let briefingsCreated = 0;

    // Fetch all firms
    const firms: any[] = await ctx.runQuery(internal.proactive.getFirmsForBriefing, {});

    for (const firm of firms) {
      const firmId = firm._id as string;
      const productName = (firm as any).product || "legal";

      // ── GATHER DATA ──────────────────────────────────────────────
      const data: any = await ctx.runQuery(internal.proactive.getBriefingData, { firmId });

      // Build a compact text summary for the AI
      const briefingPrompt = buildBriefingPrompt(data, productName, firm.name);

      // ── CALL AI ──────────────────────────────────────────────────
      const apiKey = process.env.GEMINI_API_KEY || process.env.GEMINI_DEMO_KEY;
      if (!apiKey) {
        await logError(ctx, {
          scope: "automation", name: "proactive:briefing:missingApiKey",
          error: new Error("GEMINI_API_KEY not set — briefing skipped"),
          severity: "warning", firmId,
        });
        continue;
      }

      try {
        const aiResponse = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${BACKGROUND_MODEL}:generateContent`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify({
              contents: [{ parts: [{ text: briefingPrompt }] }],
              generationConfig: {
                temperature: 0.7,
                // 1024 can be starved by thinking tokens on thinking-capable
                // models (they count against maxOutputTokens — see the
                // landing-chat truncation, 2026-11-18). 2048 keeps briefings
                // whole.
                maxOutputTokens: 2048,
              },
            }),
          }
        );

        if (!aiResponse.ok) {
          await logError(ctx, {
            scope: "automation", name: "proactive:briefing:aiCallFailed",
            error: new Error(`Gemini call failed: ${aiResponse.statusText}`),
            severity: "warning", firmId,
          });
          continue;
        }

        const aiData = await aiResponse.json();
        const briefingText =
          aiData?.candidates?.[0]?.content?.parts?.[0]?.text ??
          "Unable to generate briefing this morning. Please check your deadlines manually.";

        // ── STORE INSIGHT ──────────────────────────────────────────
        const dedupKey = `briefing|${firmId}|${todayStr}`;
        const existing = await ctx.runQuery(internal.proactive.findInsightByDedup, {
          firmId,
          dedupKey,
        });

        if (!existing) {
          await ctx.runMutation(internal.proactive.storeBriefing, {
            firmId,
            briefingText,
            dedupKey,
            createdAt: now,
          });
          briefingsCreated++;
        }
      } catch (err) {
        await logError(ctx, {
          scope: "automation", name: "proactive:briefing:generation",
          error: err, firmId,
        });
      }
    }

    return { briefingsCreated };
  },
});

// ─── HELPER QUERIES / MUTATIONS (called by the action above) ────────────────

export const getFirmsForBriefing = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("firms").take(500);
  },
});

export const getBriefingData = internalQuery({
  args: { firmId: v.string() },
  handler: async (ctx, { firmId }) => {
    const now = Date.now();
    const SEVENTY_TWO_H = 72 * 3600000;

    // Tasks
    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_firm", (q) => q.eq("firmId", firmId))
      .take(100);

    const overdueTasks = tasks.filter(
      (t) =>
        t.dueDate &&
        t.status !== "Done" &&
        t.status !== "done" &&
        (typeof t.dueDate === "string" ? new Date(t.dueDate).getTime() : t.dueDate as number) < now
    );
    const upcomingTasks = tasks.filter(
      (t) =>
        t.dueDate &&
        t.status !== "Done" &&
        t.status !== "done" &&
        (typeof t.dueDate === "string" ? new Date(t.dueDate).getTime() : t.dueDate as number) - now > 0 &&
        (typeof t.dueDate === "string" ? new Date(t.dueDate).getTime() : t.dueDate as number) - now <= SEVENTY_TWO_H
    );

    // Events
    const events = await ctx.db
      .query("events")
      .withIndex("by_firm", (q) => q.eq("firmId", firmId))
      .take(500);

    const upcomingEvents = events
      .filter((e) => {
        if (!e.date) return false;
        const t = typeof e.date === "string" ? new Date(e.date).getTime() : (e.date as number);
        return t > now && t - now <= SEVENTY_TWO_H;
      })
      .slice(0, 10);

    // Matters
    const matters = await ctx.db
      .query("matters")
      .withIndex("by_firm", (q) => q.eq("firmId", firmId))
      .take(2000);

    const activeMatters = matters.filter((m) => m.status === "Active");
    const stalledMatters = activeMatters.filter((m) => {
      const lastUpdate = m.updatedAt
        ? (typeof m.updatedAt === "string" ? new Date(m.updatedAt).getTime() : m.updatedAt as number)
        : m._creationTime;
      return now - lastUpdate > 14 * 86400000;
    });

    // Atrium-specific: Service charges & defaults
    const serviceCharges = await ctx.db
      .query("service_charges")
      .withIndex("by_firm", (q) => q.eq("firmId", firmId))
      .take(1000);

    const defaulters = serviceCharges.filter((c) => c.isDefaulter);
    const totalRevenueAtRisk = defaulters.reduce((sum, c) => sum + c.amount, 0);

    // Properties
    const properties = await ctx.db
      .query("properties")
      .withIndex("by_firm", (q) => q.eq("firmId", firmId))
      .take(2000);

    // Recent insights (anomalies already detected)
    const recentAnomaliesRaw = await ctx.db
      .query("proactive_insights")
      .withIndex("by_firm_category", (q) => q.eq("firmId", firmId).eq("category", "anomaly"))
      .order("desc")
      .take(5);

    const recentAnomalies = recentAnomaliesRaw as any[];

    return {
      overdueTasks: overdueTasks.slice(0, 10).map((t) => ({
        title: t.title,
        dueDate: t.dueDate,
        priority: t.priority,
      })),
      upcomingTasks: upcomingTasks.slice(0, 10).map((t) => ({
        title: t.title,
        dueDate: t.dueDate,
        priority: t.priority,
      })),
      upcomingEvents: upcomingEvents.map((e) => ({
        title: e.title,
        date: e.date,
      })),
      activeMatters: activeMatters.length,
      stalledMatters: stalledMatters.length,
      totalMatters: matters.length,
      defaulters: defaulters.length,
      totalServiceCharges: serviceCharges.length,
      totalRevenueAtRisk,
      totalProperties: properties.length,
      occupiedProperties: properties.filter((p: any) => p.status === "Occupied").length,
      vacantProperties: properties.filter((p: any) => p.status === "Vacant").length,
      recentAnomalies: recentAnomalies.map((a: any) => ({
        title: a.title,
        severity: a.severity,
      })),
    };
  },
});

export const findInsightByDedup = internalQuery({
  args: { firmId: v.string(), dedupKey: v.string() },
  handler: async (ctx, { firmId, dedupKey }) => {
    return await ctx.db
      .query("proactive_insights")
      .withIndex("by_firm_dedup", (q) => q.eq("firmId", firmId).eq("dedupKey", dedupKey))
      .first();
  },
});

export const storeBriefing = internalMutation({
  args: {
    firmId: v.string(),
    briefingText: v.string(),
    dedupKey: v.string(),
    createdAt: v.number(),
  },
  handler: async (ctx, { firmId, briefingText, dedupKey, createdAt }) => {
    // 1. Store as a proactive insight
    await ctx.db.insert("proactive_insights", {
      firmId,
      category: "briefing",
      severity: "info",
      title: `Morning Briefing — ${new Date().toLocaleDateString("en-NG", { weekday: "long", day: "numeric", month: "long" })}`,
      body: briefingText,
      entityType: "firm",
      entityId: firmId,
      dedupKey,
      dismissed: false,
      createdAt,
    });

    // 2. Also store as an ARIA conversation so it appears in chat
    //    We'll create a conversation titled "Morning Briefing" and add the
    //    briefing as the first model message.
    const conversationId = await ctx.db.insert("aloaConversations", {
      firmId,
      userId: "proactive_engine",
      title: `☀️ Morning Briefing — ${new Date().toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short" })}`,
      createdAt,
      updatedAt: createdAt,
    });

    await ctx.db.insert("aloaMessages", {
      conversationId: conversationId as string,
      firmId,
      id: `briefing_${Date.now()}`,
      role: "model",
      content: briefingText,
      modelUsed: BACKGROUND_MODEL,
      createdAt,
    });

    return { success: true, conversationId };
  },
});

// ─── PROMPT BUILDER ─────────────────────────────────────────────────────────

function buildBriefingPrompt(data: any, productName: string, firmName: string): string {
  const isAtrium = productName === "property" || productName === "unified";
  const today = new Date().toLocaleDateString("en-NG", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  return `You are ARIA, the AI assistant for ${firmName}. Generate a concise, professional morning briefing for today, ${today}.

RULES:
- Be conversational but professional, like a senior associate briefing the principal
- Use Nigerian English conventions
- Keep it under 300 words
- Lead with the most urgent items
- End with 1-2 suggested priorities for the day
- Do NOT use generic AI phrases like "As an AI" or "I'm here to help"
- Do NOT use markdown headers (##), use bold (**text**) for emphasis instead
- If a section has zero items, omit it entirely rather than saying "None"

FIRM DATA:
${isAtrium ? `
**Property Portfolio:** ${data.totalProperties} properties (${data.occupiedProperties} occupied, ${data.vacantProperties} vacant)
**Service Charges:** ${data.totalServiceCharges} tracked, ${data.defaulters} in default
**Revenue at Risk:** ₦${data.totalRevenueAtRisk.toLocaleString()}
` : `
**Matters:** ${data.totalMatters} total, ${data.activeMatters} active, ${data.stalledMatters} stalled (no activity in 14+ days)
`}

**Overdue Tasks (${data.overdueTasks.length}):**
${data.overdueTasks.map((t: any) => `- ${t.title} (${t.priority || "Medium"} Priority)`).join("\n") || "None"}

**Upcoming Deadlines (next 72h):**
${data.upcomingTasks.map((t: any) => `- ${t.title} (Due: ${typeof t.dueDate === "string" ? t.dueDate : new Date(t.dueDate).toLocaleDateString("en-NG")})`).join("\n") || "None"}

**Upcoming Events (next 72h):**
${data.upcomingEvents.map((e: any) => `- ${e.title} (${typeof e.date === "string" ? e.date : new Date(e.date).toLocaleDateString("en-NG")})`).join("\n") || "None"}

**Active Anomalies:**
${data.recentAnomalies.map((a: any) => `- [${a.severity.toUpperCase()}] ${a.title}`).join("\n") || "None"}

Generate the morning briefing now.`;
}

// ─── COURT DATE REMINDERS ────────────────────────────────────────────────────
// Scans matters with nextAdjournedDate set (falling back to the earliest
// upcoming matter-linked COURT HEARING calendar event when the matter has no
// explicit next date). For each matter where the hearing date is 7, 3, or
// 1 day(s) away:
//   • the ASSIGNED LAWYERS get the internal reminder (WhatsApp, assignedUsers)
//     — no client-visible strategy, just the hearing facts;
//   • the firm's REPRESENTED CLIENT gets a client-safe reminder (WhatsApp
//     alongside email fallback) — resolved STRICTLY from matter.clientId's
//     own contact record with a valid Nigerian number, so an opposing party
//     or opposing counsel can never be targeted (ROUND 49 owner spec).
//
// Every send writes an automation_logs row carrying matterId + matterTitle
// (the Matter + Messages audit trail) and a scheduled_messages row whose
// dedup key = matterId + hearingDate + offsetDays + recipient — so a matter
// edit or re-save never double-sends, and a MOVED hearing legitimately
// re-arms its reminders. Legacy pre-Round-49 markers are still honoured so
// the upgrade can't double-send in-flight rows.

export const sendCourtReminders = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const ONE_DAY = 86400000;
    const milestones = [
      { days: 7, label: "7 days" },
      { days: 3, label: "3 days" },
      { days: 1, label: "1 day" },
    ];
    let created = 0;

    // Fetch all firms
    const firms = await ctx.db.query("firms").take(500);

    for (const firm of firms) {
      const firmId = firm._id as string;

      // ── TIER GATE: Court Date Reminders is a Growth+ feature ──
      // FIX: Moved from Pro-only to Growth+ (Growth, Pro, Enterprise, Komplete).
      // Court date reminders are a safety net — a missed court date is a
      // malpractice-level risk. The marginal cost (~₦10/WhatsApp message)
      // is negligible compared to the value of preventing a missed hearing.
      const plan = (firm as any).subscriptionPlan;
      const trialPlan = (firm as any).trialPlan;
      const effectivePlan = trialPlan || plan; // Use trial plan if on active trial
      if (effectivePlan !== 'Growth' && effectivePlan !== 'Pro' && effectivePlan !== 'Enterprise' && effectivePlan !== 'Komplete') continue;

      // Query all matters for this firm that have a nextAdjournedDate
      const matters = await ctx.db
        .query("matters")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .take(2000);

      // ROUND 49: matter-linked COURT HEARING events are the fallback hearing
      // source for matters with no explicit nextAdjournedDate — one pass per
      // firm, earliest upcoming court event per matter.
      const courtEventAliases = ["court hearing", "hearing", "arraignment", "mention", "trial", "ruling", "judgment"];
      const upcomingCourtEventByMatter = new Map<string, number>();
      const events = await ctx.db
        .query("events")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .take(2000);
      for (const ev of events as any[]) {
        if (!ev.matterId) continue;
        const type = (ev.type || "").toString().toLowerCase();
        if (!courtEventAliases.some((a) => type.includes(a))) continue;
        const when = new Date(ev.date).getTime();
        if (isNaN(when) || when < now) continue;
        const prev = upcomingCourtEventByMatter.get(String(ev.matterId));
        if (prev === undefined || when < prev) upcomingCourtEventByMatter.set(String(ev.matterId), when);
      }

      for (const matter of matters) {
        // Hearing source: explicit nextAdjournedDate first; else the earliest
        // upcoming matter-linked court calendar event.
        let hearingMs: number;
        if (matter.nextAdjournedDate) {
          hearingMs = new Date(matter.nextAdjournedDate).getTime();
        } else {
          const fallback = upcomingCourtEventByMatter.get(String(matter._id));
          if (fallback === undefined) continue;
          hearingMs = fallback;
        }
        if (isNaN(hearingMs)) continue;

        const matterId = String(matter._id);
        const matterTitle = (matter.title || "Matter").toString();

        // ROUND 49: resolve the firm's represented client ONCE per matter —
        // strictly from matter.clientId's own contact record (never parties /
        // opposing counsel). Also honoured: message_opt_outs at dispatch time.
        let client: any = null;
        if (matter.clientId) {
          try {
            const byCustomId = await ctx.db
              .query("contacts")
              .withIndex("by_custom_id", (q) => q.eq("id", matter.clientId))
              .first();
            client = byCustomId || (await ctx.db.get(matter.clientId as any)) || null;
          } catch { /* invalid id shape — treated as no client */ }
        }
        const clientDecision = resolveClientRecipient(matter as any, client);

        // Calculate days until hearing
        const daysUntil = Math.floor((hearingMs - now) / ONE_DAY);

        // Check each milestone
        for (const milestone of milestones) {
          if (daysUntil !== milestone.days) continue;

          // Duplicate check: look for existing scheduled message with the same
          // matter + milestone — honour BOTH the Round-49 key (matter + hearing
          // date + offset + recipient) and the legacy marker.
          const existing = await ctx.db
            .query("scheduled_messages")
            .withIndex("by_firm", (q) => q.eq("firmId", firmId))
            .filter((q) => q.eq(q.field("messageType"), "court_reminder"))
            .filter((q) => q.eq(q.field("status"), "scheduled"))
            .take(500);

          const legacyTeamKey = legacyCourtReminderDedupKey(matterId, milestone.days);
          const dayKey = hearingDayKey(matter.nextAdjournedDate || new Date(hearingMs).toISOString());
          const teamKey = courtReminderDedupKey({ matterId, hearingDayKey: dayKey, offsetDays: milestone.days, recipientKey: "team" });
          const clientKey = courtReminderDedupKey({ matterId, hearingDayKey: dayKey, offsetDays: milestone.days, recipientKey: "client" });
          const alreadyScheduledFor = (key: string) =>
            existing.some((msg: any) => msg.content?.includes(key) || msg.dedupKey === key);

          // ── Internal reminder to the assigned lawyers (team key) ──
          const assignedUsers = (matter as any).assignedUsers || [];
          if (assignedUsers.length > 0 && !alreadyScheduledFor(teamKey) && !alreadyScheduledFor(legacyTeamKey)) {
            const dateLabel = hearingDateLabel(matter.nextAdjournedDate || new Date(hearingMs).toISOString());
            const content = buildLawyerCourtReminderMessage({
              matter: matter as any,
              daysLabel: milestone.label,
              dateLabel,
            }) + `\n<!--${teamKey}-->`;

            // audit row (Matter + Messages trail)
            const logId = await ctx.db.insert("automation_logs", {
              firmId,
              matterId,
              matterTitle,
              messageType: "court_reminder",
              channel: "whatsapp",
              recipient: `${matterTitle} — assigned lawyers`,
              messagePreview: content.slice(0, 120),
              messageContent: content,
              direction: "outbound",
              senderName: "Court Reminders",
              sentAt: now,
              status: "sending",
            });

            await ctx.db.insert("scheduled_messages", {
              firmId,
              messageType: "court_reminder",
              channel: "whatsapp",
              content,
              scheduledFor: now, // deliver immediately
              status: "scheduled",
              isAutomation: true,
              tenantIds: assignedUsers, // lawyer userIds
              skipConversation: true, // don't create portal conversation
              dedupKey: teamKey,
              automationLogId: logId,
              createdAt: now,
              updatedAt: now,
            });
            created++;
          }

          // ── Client-safe reminder to the firm's represented client ──
          if (clientDecision.ok && !alreadyScheduledFor(clientKey)) {
            const dateLabel = hearingDateLabel(matter.nextAdjournedDate || new Date(hearingMs).toISOString());
            const firmName = (firm as any).name || "PracticePro";
            const clientContent = buildClientCourtReminderMessage({
              matter: matter as any,
              clientName: clientDecision.name,
              daysLabel: milestone.label,
              dateLabel,
              firmName,
            }) + `\n<!--${clientKey}-->`;

            const logId = await ctx.db.insert("automation_logs", {
              firmId,
              matterId,
              matterTitle,
              messageType: "court_reminder",
              channel: "whatsapp",
              recipient: `+${clientDecision.phone}`,
              messagePreview: clientContent.slice(0, 120),
              messageContent: clientContent,
              direction: "outbound",
              senderName: "Court Reminders",
              sentAt: now,
              status: "sending",
            });

            await ctx.db.insert("scheduled_messages", {
              firmId,
              messageType: "court_reminder",
              channel: "whatsapp",
              content: clientContent,
              scheduledFor: now,
              status: "scheduled",
              isAutomation: true,
              recipientPhone: clientDecision.phone,
              recipientName: clientDecision.name,
              skipConversation: true,
              dedupKey: clientKey,
              automationLogId: logId,
              createdAt: now,
              updatedAt: now,
            });
            created++;
          }
        }
      }
    }

    return { created };
  },
});

// ─── SCHEDULED-EVENT REMINDERS (ROUND 53, owner spec 2026-12-06) ────────────
//
// The court flow above owns MATTER hearings (nextAdjournedDate + the
// matter-linked court-event fallback). This scan owns everything ELSE on
// the firm calendar that carries assigned users — filing deadlines,
// depositions, client meetings, limitation dates — the "lawyer calendar
// event / filing deadline" leg of the 7/3/1-day promise. Court-HEARING
// types LINKED TO A MATTER are excluded here (the matter flow owns them —
// no double-send); standalone court events with no matter linkage keep
// their reminders through this path.
//
// Per assignee, on each 7/3/1 milestone:
//  • IN-APP notification row (gated by notificationPreferences.inApp,
//    default true) — lands in the notification centre with a calendar link;
//  • a scheduled_messages WhatsApp row whose recipientPhone is NOT
//    embedded on purpose — processScheduledMessages resolves the assignee's
//    whatsappNumber and honours notificationPreferences.whatsapp AT
//    DELIVERY time, so a preference change is respected even for rows
//    already queued (the Round-53 dispatcher contract).
// Dedup key: event + date + offset + recipient — a moved event re-arms,
// a re-saved one does not. Every WhatsApp send logs an automation_logs row
// (messageType "event_reminder") linked back to the scheduled row.
export const sendEventReminders = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const ONE_DAY = 86400000;
    const milestones = [
      { days: 7, label: "7 days" },
      { days: 3, label: "3 days" },
      { days: 1, label: "1 day" },
    ];
    // Same court-hearing vocabulary the court flow uses (kept local so this
    // scan stays self-contained; the two flows intentionally share spelling).
    const courtEventAliases = ["court hearing", "hearing", "arraignment", "mention", "trial", "ruling", "judgment"];
    let created = 0;

    const firms = await ctx.db.query("firms").take(500);

    for (const firm of firms) {
      const firmId = firm._id as string;

      // ── TIER GATE — same safety-net posture as the court flow (Growth+).
      const plan = (firm as any).subscriptionPlan;
      const trialPlan = (firm as any).trialPlan;
      const effectivePlan = trialPlan || plan;
      if (effectivePlan !== 'Growth' && effectivePlan !== 'Pro' && effectivePlan !== 'Enterprise' && effectivePlan !== 'Komplete') continue;

      const events = await ctx.db
        .query("events")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .take(2000);

      for (const ev of events as any[]) {
        let assignedUsers: string[] = Array.isArray(ev.assignedUsers) ? ev.assignedUsers : [];
        if (assignedUsers.length === 0) continue;

        // ROUND 1-A2 (private-matter visibility — reminder recipient rule):
        // an event linked to a PRIVATE matter may only notify the matter's
        // own assignedUsers. Crons carry no caller, so the rule is absolute
        // (not caller-relative): non-assigned event assignees are dropped,
        // and an event whose recipient set empties is skipped entirely.
        if (ev.matterId) {
          let matterRow: any = null;
          try {
            matterRow = await ctx.db
              .query("matters")
              .withIndex("by_firm", (q) => q.eq("firmId", firmId))
              .filter((q) => q.eq(q.field("id"), String(ev.matterId)))
              .first();
            if (!matterRow) matterRow = (await ctx.db.get(ev.matterId as any)) || null;
          } catch { /* invalid id shape — treated as no matter link */ }
          if (matterRow && matterRow.isPrivate) {
            const matterAssignees = new Set(
              (matterRow.assignedUsers || []).map((a: any) => String(a))
            );
            const restricted = assignedUsers.filter((a) => matterAssignees.has(String(a)));
            if (restricted.length === 0) continue;
            if (restricted.length < assignedUsers.length) {
              console.log(
                `[A2] sendEventReminders: private matter ${String(matterRow._id)} — event ${String(ev._id)} recipients restricted to ${restricted.length}/${assignedUsers.length} assigned lawyers`
              );
              assignedUsers = restricted;
            }
          }
        }

        const type = (ev.type || "").toString().toLowerCase();
        const isCourtType = courtEventAliases.some((a) => type.includes(a));
        // Matter-linked hearings are the court flow's — never double-send.
        if (isCourtType && ev.matterId) continue;

        const when = new Date(ev.date).getTime();
        if (isNaN(when) || when < now) continue;

        const daysUntil = Math.floor((when - now) / ONE_DAY);
        const milestone = milestones.find((m) => m.days === daysUntil);
        if (!milestone) continue;

        const eventId = String(ev._id);
        const eventTitle = (ev.title || ev.type || "Calendar event").toString();
        const dateLabel = hearingDateLabel(ev.date);
        const dayKey = hearingDayKey(ev.date);

        // Duplicate check — same bounded pattern as the court flow.
        const existing = await ctx.db
          .query("scheduled_messages")
          .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
          .filter((q) => q.eq(q.field("messageType"), "event_reminder"))
          .filter((q) => q.eq(q.field("status"), "scheduled"))
          .take(500);
        const alreadyScheduledFor = (key: string) =>
          existing.some((msg: any) => msg.dedupKey === key || msg.content?.includes(key));

        for (const assigneeId of assignedUsers) {
          // Resolve the assigned user — custom id first, then Convex _id
          // (the same convention the task-assignment flow uses).
          let user: any = null;
          try {
            user = await ctx.db
              .query("users")
              .withIndex("by_custom_id", (q: any) => q.eq("id", String(assigneeId)))
              .first();
          } catch { /* invalid shape — try the _id form below */ }
          if (!user) {
            try { user = await ctx.db.get(assigneeId as any); } catch { /* not an _id either */ }
          }
          if (!user) continue;

          const userName = (user.name || "there").toString();
          const recipientKey = `user:${String(user.id || user._id)}`;
          const dedupKey = eventReminderDedupKey({ eventId, dayKey, offsetDays: milestone.days, recipientKey });

          // ── In-app leg (notification centre) ──
          if (userInAppRemindersOn(user) && !alreadyScheduledFor(dedupKey)) {
            const notificationId = crypto.randomUUID();
            await ctx.db.insert("notifications", {
              id: notificationId,
              firmId,
              userId: String(assigneeId),
              title: `Upcoming: ${eventTitle}`,
              message: `"${eventTitle}"${ev.type ? ` (${ev.type})` : ""} is on ${dateLabel || (ev.date || "the scheduled date")} — ${milestone.label} away.`,
              type: "event_reminder",
              isRead: false,
              link: { view: "calendar", id: ev.id ?? eventId, context: { eventId, reminderType: `days_${milestone.days}` } },
              timestamp: Date.now(),
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
          }

          // ── WhatsApp leg — no embedded number BY DESIGN: the dispatcher
          // resolves whatsappNumber + notificationPreferences.whatsapp at
          // delivery time (Round 53 contract). Without a stored number there
          // is no destination — skip the row (the in-app leg fired above).
          if (!userWhatsAppNumber(user)) continue;
          if (alreadyScheduledFor(dedupKey)) continue;

          const content = buildEventReminderMessage({
            eventTitle,
            eventType: (ev.type || "").toString(),
            daysLabel: milestone.label,
            dateLabel,
          }) + `\n<!--${dedupKey}-->`;

          const logId = await ctx.db.insert("automation_logs", {
            firmId,
            matterId: ev.matterId || undefined,
            matterTitle: ev.matterTitle || (ev.matterId ? eventTitle : undefined),
            messageType: "event_reminder",
            channel: "whatsapp",
            recipient: `${eventTitle} — ${userName}`,
            messagePreview: content.slice(0, 120),
            messageContent: content,
            direction: "outbound",
            senderName: "Event Reminders",
            sentAt: now,
            status: "sending",
          });

          await ctx.db.insert("scheduled_messages", {
            firmId,
            messageType: "event_reminder",
            channel: "whatsapp",
            content,
            scheduledFor: now, // deliver on the next 5-minute dispatch pass
            status: "scheduled",
            isAutomation: true,
            tenantIds: [String(user.id || user._id)],
            recipientName: userName,
            skipConversation: true, // internal lawyer reminder — not a portal message
            dedupKey,
            templateData: {
              tenantName: userName,
              messageText: eventTitle,
              dueDate: dateLabel,
            },
            automationLogId: logId,
            createdAt: now,
            updatedAt: now,
          });
          created++;
        }
      }
    }

    return { created };
  },
});

// ─── ROUND 1 — C3: ORDER-DEADLINE REMINDERS ───────────────────────────────
//
// The third sibling scan (docs/audit/court-orders.md): a court order with
// a compliance deadline is a malpractice-level alarm the hearing scans
// never covered — "written address within 30 days" computes to a date, and
// nothing watched that date. Cadence (owner spec, deliberately distinct
// from the hearings' 7/3/1): 7 / 2 / 0 days BEFORE the deadline plus an
// OVERDUE pass AFTER it lapses unmet — an order past its deadline with no
// compliance recorded is a LOUDER alarm than an approaching one.
//
// Recipients: the matter's assigned lawyers (the internal leg — the
// order's own verbatim text may ride; the client-safe leg is C4). The
// scan reads court_orders by firm+status ('active'), uses the same
// per-recipient resolution + dedup + opt-out-at-dispatch discipline as
// the event leg, and applies the A2 private-matter recipient rule
// absolutely (a cron carries no caller): an order on a private matter
// may only notify the matter's own assignees.

export const sendOrderDeadlineReminders = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const todayDayKey = lagosTodayDayKey();
    let created = 0;

    const firms = await ctx.db.query("firms").take(500);

    for (const firm of firms) {
      const firmId = firm._id as string;

      // ── TIER GATE — same safety-net posture as the court/event scans.
      const plan = (firm as any).subscriptionPlan;
      const trialPlan = (firm as any).trialPlan;
      const effectivePlan = trialPlan || plan;
      if (effectivePlan !== 'Growth' && effectivePlan !== 'Pro' && effectivePlan !== 'Enterprise' && effectivePlan !== 'Komplete') continue;

      // Active orders only — complied/vacated orders owe nobody a nudge.
      const orders = (await ctx.db
        .query("court_orders")
        .withIndex("by_firm_status", (q: any) =>
          q.eq("firmId", firmId).eq("status", "active")
        )
        .take(2000)) as any[];

      for (const order of orders) {
        const deadlineDayKey = String(order.complianceDeadline || "").slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(deadlineDayKey)) continue; // no deadline tracked

        const daysUntil = orderDaysUntilDeadline(deadlineDayKey, todayDayKey);
        if (Number.isNaN(daysUntil)) continue;
        const milestone = orderDeadlineMilestoneFor(daysUntil);
        if (!milestone) continue; // not a 7/2/0-day approach, not yet lapsed

        const orderId = String(order._id);
        const orderType = (order.orderType || "").toString().trim();
        const matterId = String(order.matterId || "");
        const madeOnDayKey = String(order.madeOn || "").slice(0, 10);
        const deadlineLabel = hearingDateLabel(deadlineDayKey);
        const madeOnLabel = hearingDateLabel(madeOnDayKey) || madeOnDayKey;
        const orderPreview = orderPreviewOf(order.description);
        const overdueDays = daysUntil < 0 ? Math.abs(daysUntil) : 0;
        const overdueLabel =
          overdueDays === 1 ? "1 day" : `${overdueDays} days`;

        // The matter's roster — recipients + the A2 private-matter rule.
        let matterRow: any = null;
        if (matterId) {
          try {
            matterRow = await ctx.db
              .query("matters")
              .withIndex("by_firm", (q) => q.eq("firmId", firmId))
              .filter((q) => q.eq(q.field("id"), matterId))
              .first();
            if (!matterRow) matterRow = (await ctx.db.get(matterId as any)) || null;
          } catch { /* invalid id shape — treated as no matter link */ }
        }
        // No resolvable matter row — nothing to notify: never fall back to
        // a firm-wide blast (the A2 privacy rule: silence beats a leak).
        if (!matterRow) continue;
        const matterTitle = (matterRow.title || "a matter").toString();
        let assignedUsers: string[] = Array.isArray(matterRow.assignedUsers)
          ? (matterRow.assignedUsers || []).map((a: any) => String(a))
          : [];
        if (assignedUsers.length === 0) continue;

        // Duplicate check — same bounded pattern as the other legs.
        const existing = await ctx.db
          .query("scheduled_messages")
          .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
          .filter((q) => q.eq(q.field("messageType"), "order_deadline"))
          .filter((q) => q.eq(q.field("status"), "scheduled"))
          .take(500);
        const alreadyScheduledFor = (key: string) =>
          existing.some((msg: any) => msg.dedupKey === key || msg.content?.includes(key));

        for (const assigneeId of assignedUsers) {
          // Resolve the assigned user — custom id first, then Convex _id.
          let user: any = null;
          try {
            user = await ctx.db
              .query("users")
              .withIndex("by_custom_id", (q: any) => q.eq("id", String(assigneeId)))
              .first();
          } catch { /* invalid shape — try the _id form below */ }
          if (!user) {
            try { user = await ctx.db.get(assigneeId as any); } catch { /* not an _id either */ }
          }
          if (!user) continue;

          const userName = (user.name || "there").toString();
          const recipientKey = `user:${String(user.id || user._id)}`;
          const dedupKey = orderDeadlineDedupKey({
            orderId,
            deadlineDayKey,
            offset: milestone.offset,
            recipientKey,
          });

          // ── In-app leg (notification centre) ──
          // Idempotent on its OWN table (C3 discipline): the WhatsApp leg's
          // scheduled-row dedup does not cover a no-WhatsApp assignee — the
          // event scan's gap, designed out here. The link context carries
          // orderId + deadline + reminderType, so a re-scan sends nothing
          // twice while a CORRECTED deadline (new day in the context)
          // legitimately re-notifies.
          if (userInAppRemindersOn(user) && !alreadyScheduledFor(dedupKey)) {
            const priorNotifications = (await ctx.db
              .query("notifications")
              .withIndex("by_user", (q: any) => q.eq("userId", String(assigneeId)))
              .take(200)) as any[];
            const alreadyNotified = priorNotifications.some(
              (n: any) =>
                n.link &&
                String(n.link.context?.orderId) === orderId &&
                String(n.link.context?.deadlineDayKey) === deadlineDayKey &&
                String(n.link.context?.reminderType) === String(milestone.offset)
            );
            if (!alreadyNotified) {
              const notificationId = crypto.randomUUID();
              const headline = milestone.offset === "overdue"
                ? `Order deadline OVERDUE: ${matterTitle}`
                : `Order deadline ${milestone.label}: ${matterTitle}`;
              const message = milestone.offset === "overdue"
                ? `The ${orderType || "order"} made ${madeOnLabel} required compliance by ${deadlineLabel || deadlineDayKey} — ${overdueLabel} ago, and compliance is not yet recorded.`
                : `The ${orderType || "order"} made ${madeOnLabel} requires compliance by ${deadlineLabel || deadlineDayKey} — ${milestone.label}.`;
              await ctx.db.insert("notifications", {
                id: notificationId,
                firmId,
                userId: String(assigneeId),
                title: headline,
                message,
                type: "order_deadline",
                isRead: false,
                link: {
                  view: "matter",
                  id: matterId,
                  context: { orderId, deadlineDayKey, reminderType: String(milestone.offset) },
                },
                timestamp: Date.now(),
                createdAt: Date.now(),
                updatedAt: Date.now(),
              });
            }
          }

          // ── WhatsApp leg — the dispatcher resolves whatsappNumber +
          //     notificationPreferences.whatsapp (and message_opt_outs) at
          //     delivery time, exactly like the event leg.
          if (!userWhatsAppNumber(user)) continue;
          if (alreadyScheduledFor(dedupKey)) continue;

          const content =
            (milestone.offset === "overdue"
              ? buildOrderOverdueReminderMessage({
                  matterTitle,
                  orderType,
                  deadlineLabel: deadlineLabel || deadlineDayKey,
                  overdueDaysLabel: overdueLabel,
                  orderPreview,
                })
              : buildOrderDeadlineReminderMessage({
                  matterTitle,
                  orderType,
                  madeOnLabel: madeOnLabel || madeOnDayKey,
                  deadlineLabel: deadlineLabel || deadlineDayKey,
                  daysLabel: milestone.label,
                  orderPreview,
                })) + `\n<!--${dedupKey}-->`;

          const logId = await ctx.db.insert("automation_logs", {
            firmId,
            matterId,
            matterTitle,
            messageType: "order_deadline",
            channel: "whatsapp",
            recipient: `${matterTitle} — ${userName}`,
            messagePreview: content.slice(0, 120),
            messageContent: content,
            direction: "outbound",
            senderName: "Order Deadlines",
            sentAt: now,
            status: "sending",
          });

          await ctx.db.insert("scheduled_messages", {
            firmId,
            messageType: "order_deadline",
            channel: "whatsapp",
            content,
            scheduledFor: now, // deliver on the next 5-minute dispatch pass
            status: "scheduled",
            isAutomation: true,
            tenantIds: [String(user.id || user._id)],
            recipientName: userName,
            skipConversation: true, // internal lawyer reminder — not a portal message
            dedupKey,
            templateData: {
              tenantName: userName,
              messageText: `Order deadline — ${matterTitle}`,
              dueDate: deadlineLabel || deadlineDayKey,
            },
            automationLogId: logId,
            createdAt: now,
            updatedAt: now,
          });
          created++;
        }
      }
    }

    return { created };
  },
});

// ─── ROUND G (§4): PROPERTY PORTFOLIO PROACTIVE SCAN ─────────────────────────
//
// The proactive engine was built legal-practice-first: deadlines scanned
// tasks/events/court dates and service charges; anomalies scanned
// matters. NOTHING watched the two things a property manager most needs
// to hear about unprompted:
//   1. LEASES ABOUT TO EXPIRE — a lease that lapses silently is a void,
//      a squatter, or a panicked renewal negotiation, depending on the
//      week the manager notices it.
//   2. MONEY WAITING IN THE RECONCILIATION QUEUES (Round F) — settled
//      payments with no charge linkage and no active match are income
//      that has arrived but not been applied; credits carried forward
//      are tenants' money sitting idle. Work waiting, not lost — but
//      only if someone opens the console.
//
// This scan runs daily (crons.ts, 06:05 UTC — right after detectAnomalies
// so the 06:15 briefing picks the insights up) and writes ordinary
// proactive_insights rows: deduped, dismissible, and visible in the
// same feed + morning briefing as every other insight. Read-only scan +
// insert; it mutates no financial record (§6).

/** Days before lease end at which we escalate. */
const LEASE_WARN_DAYS = 60;
const LEASE_CRITICAL_DAYS = 30;

/**
 * Classify a lease end date into its insight window.
 * Pure — unit-tested directly.
 *   - 'expired'    → already past (critical; the lapse has happened)
 *   - 'critical30' → ends within 30 days
 *   - 'warning60'  → ends within 31–60 days
 *   - null         → farther out (or unparsable) → no insight
 */
export function leaseExpiryWindow(
  leaseEndIso: unknown,
  nowMs: number,
): "expired" | "critical30" | "warning60" | null {
  if (typeof leaseEndIso !== "string" || !leaseEndIso.trim()) return null;
  const end = new Date(leaseEndIso).getTime();
  if (Number.isNaN(end)) return null;
  const daysLeft = Math.floor((end - nowMs) / 86400000);
  if (daysLeft < 0) return "expired";
  if (daysLeft <= LEASE_CRITICAL_DAYS) return "critical30";
  if (daysLeft <= LEASE_WARN_DAYS) return "warning60";
  return null;
}

/** ISO-8601 week key (e.g. "2026-W46") — the dedup cadence for the
 *  unallocated-payments insight: once a week is often enough to say
 *  "there is money waiting", without nagging daily. Pure. */
export function isoWeekKey(ms: number): string {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const thursday = new Date(d);
  thursday.setUTCDate(d.getUTCDate() - day + 3); // this week's Thursday
  const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((thursday.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export const scanPropertyPortfolio = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const todayStr = new Date(now).toISOString().split("T")[0];
    let created = 0;

    const firms = await ctx.db.query("firms").take(500);

    for (const firm of firms) {
      const firmId = firm._id as string;

      // ── Batch: this firm's live insights, once ──────────────────────
      const firmInsights = await ctx.db
        .query("proactive_insights")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .filter((q) => q.eq(q.field("dismissed"), false))
        .take(500);
      const existingDedupKeys = new Set(firmInsights.map((i) => i.dedupKey));

      // ── 1. LEASE EXPIRY — every unit (both storage shapes), plus the
      //       legacy single-unit rental details on the property itself.
      const properties = await ctx.db
        .query("properties")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .take(1000);

      for (const prop of properties) {
        const address = String(prop.address ?? "Unnamed property");
        const propId = String(prop._id);

        // Collect (label, leaseEnd, unitKey) for every unit + legacy shape.
        const leaseTargets: Array<{ label: string; leaseEnd: unknown; unitKey: string }> = [];
        const units = Array.isArray((prop as any).units) ? (prop as any).units : [];
        for (const u of units) {
          const r = (u as any).rentalDetails ?? u;
          if (r && typeof r === "object" && r.leaseEnd) {
            const unitName = String(u.unitName ?? "Unit");
            const tenant = String(
              r.tenantName ??
              `${r.occupantFirstName ?? ""} ${r.occupantLastName ?? ""}`.trim() ??
              "",
            ).trim();
            leaseTargets.push({
              label: tenant ? `${unitName} (${tenant}) at ${address}` : `${unitName} at ${address}`,
              leaseEnd: r.leaseEnd,
              unitKey: String(u.id ?? `${propId}:${unitName}`),
            });
          }
        }
        // Legacy single-unit property: rental details on the property row.
        const legacy = (prop as any).rentalDetails;
        if (!units.length && legacy && typeof legacy === "object" && legacy.leaseEnd) {
          leaseTargets.push({
            label: address,
            leaseEnd: legacy.leaseEnd,
            unitKey: propId,
          });
        }

        for (const target of leaseTargets) {
          const window = leaseExpiryWindow(target.leaseEnd, now);
          if (!window) continue;

          // Dedup per unit + window-bucket + month, so a lease escalates
          // warning60 → critical30 → expired exactly once each, and the
          // expired nag repeats monthly at most.
          const endMonth = String(target.leaseEnd).slice(0, 7);
          const dedupKey = `property|lease_expiry|${target.unitKey}|${window}|${window === "expired" ? endMonth : todayStr.slice(0, 7)}`;
          if (existingDedupKeys.has(dedupKey)) continue;

          const daysLeft = Math.floor(
            (new Date(String(target.leaseEnd)).getTime() - now) / 86400000,
          );
          const severity: InsightSeverity = window === "warning60" ? "warning" : "critical";
          const title =
            window === "expired"
              ? `Lease Expired: ${target.label}`
              : window === "critical30"
                ? `Lease Ends in ${Math.max(0, daysLeft)} Day(s): ${target.label}`
                : `Lease Ends in ${daysLeft} Day(s): ${target.label}`;
          const body =
            window === "expired"
              ? `The lease for ${target.label} has already ended (ended ${String(target.leaseEnd).slice(0, 10)}). Act now: renew, serve a notice to quit, or begin possession proceedings — an unwritten arrangement is how disputes start.`
              : `The lease for ${target.label} ends on ${String(target.leaseEnd).slice(0, 10)} (${daysLeft} day(s)). Decide early: renew (with a rent review), or start the notice process — statutory notice periods run from weeks to months by tenancy type.`;

          await ctx.db.insert("proactive_insights", {
            firmId,
            category: "property",
            severity,
            title: title.slice(0, 180),
            body,
            entityType: "property",
            entityId: propId,
            dedupKey,
            dismissed: false,
            createdAt: now,
          });
          existingDedupKeys.add(dedupKey);
          created++;
        }
      }

      // ── 2. MONEY WAITING — the Round F reconciliation queues.
      //       EXACTLY the queue semantics of getUnallocatedPayments
      //       (reconciliationWorkflow.ts): settled = approved OR verified,
      //       with money, no linkedChargeId, no ACTIVE match — plus
      //       charges holding creditCarriedForward. The scan and the
      //       console must never disagree about what is waiting.
      const allProofs = await ctx.db
        .query("payment_proofs")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .take(3000);

      const activeMatches = await ctx.db
        .query("reconciliation_matches")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .take(3000);
      const activeMatchProofs = new Set(
        activeMatches
          .filter((m) => String(m.status ?? "") === "active")
          .map((m) => String(m.proofId)),
      );

      const unmatchedProofs = (allProofs as any[]).filter((p) => {
        const settled = String(p.status ?? "") === "approved" || String(p.status ?? "") === "verified";
        if (!settled) return false;
        const hasMoney = typeof p.amount === "number" && p.amount > 0;
        if (!hasMoney) return false;
        if (p.linkedChargeId) return false;
        if (activeMatchProofs.has(String(p._id))) return false;
        return true;
      });

      const chargesWithCredit = await ctx.db
        .query("service_charges")
        .withIndex("by_firm", (q) => q.eq("firmId", firmId))
        .take(500);
      const creditsWaiting = chargesWithCredit.filter(
        (c) => Number((c as any).creditCarriedForward) > 0,
      );

      if (unmatchedProofs.length > 0 || creditsWaiting.length > 0) {
        // Weekly cadence: the queue state changes as staff work it; a
        // weekly nudge beats a daily red dot nobody reads.
        const weekKey = isoWeekKey(now);
        const dedupKey = `property|unallocated|${weekKey}`;
        if (!existingDedupKeys.has(dedupKey)) {
          const parts: string[] = [];
          if (unmatchedProofs.length > 0) {
            parts.push(
              `${unmatchedProofs.length} settled payment(s) with no charge linkage or match — money received but not applied to any obligation`,
            );
          }
          if (creditsWaiting.length > 0) {
            parts.push(
              `${creditsWaiting.length} charge(s) holding credit carried forward — residents' money waiting to be consumed by the next cycle`,
            );
          }
          await ctx.db.insert("proactive_insights", {
            firmId,
            category: "property",
            severity: "warning",
            title: `Money Waiting in Reconciliation: ${unmatchedProofs.length} payment(s), ${creditsWaiting.length} credit(s)`,
            body: `${parts.join("; ")}. Open Financials → Reconcile to match payments to charges. Nothing is lost — this is work waiting.`,
            entityType: "firm",
            entityId: firmId,
            dedupKey,
            dismissed: false,
            createdAt: now,
          });
          existingDedupKeys.add(dedupKey);
          created++;
        }
      }
    }

    return { created };
  },
});

// ─── UI polish round (owner spec): FILE-REVIEW REMINDER NOTIFICATIONS ──────
//
// The fourth sibling scan: matters.reviewReminder (the bell presets) now
// reaches the NOTIFICATION CENTRE — an overdue or imminent file review is
// unmistakable (bell badge), not just a quiet chip on the list row. Cadence
// (mirroring the order-deadline scan's asymmetry): 3 / 2 / 1 days BEFORE
// the review date, ON the day, and on EVERY day it stays overdue
// uncompleted — completing the review (the "Mark as reviewed" action) is
// what stops it.
//
// IN-APP ONLY by design: no WhatsApp leg, no scheduled_messages row, no
// automation log — the notifications table is free, so this scan carries
// NO tier gate (practice hygiene, not a paid safety-net channel).
// Recipients are EXACTLY the matter's roster (the A2 private-matter rule,
// by construction — the same recipient discipline as the event scan).

export const sendReviewReminders = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const todayDayKey = lagosTodayDayKey();
    let created = 0;

    const firms = await ctx.db.query("firms").take(500);

    for (const firm of firms) {
      const firmId = firm._id as string;

      const matters = (await ctx.db
        .query("matters")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .take(2000)) as any[];

      for (const matter of matters) {
        const reminder = (matter as any).reviewReminder;
        // Active reminders only — a completed (dismissed) or cleared review
        // owes nobody a notification.
        if (!reminder || !reminder.remindAt || reminder.dismissed) continue;

        const remindDayKey = lagosDayKeyOfIso(String(reminder.remindAt));
        if (!remindDayKey) continue;

        const daysUntil = orderDaysUntilDeadline(remindDayKey, todayDayKey);
        if (Number.isNaN(daysUntil)) continue;
        const milestone = reviewReminderMilestoneFor(daysUntil);
        if (!milestone) continue; // quiet until the 3-day window opens

        const matterId = String(matter._id);
        const matterTitle = (matter.title || "a matter").toString();
        const assignedUsers = Array.isArray(matter.assignedUsers)
          ? (matter.assignedUsers || []).map((a: any) => String(a))
          : [];
        // The roster is the recipient set — an unrostered firm member (or an
        // empty roster) is never notified; a private matter's own assignees
        // are exactly the roster (A2 by construction).
        if (assignedUsers.length === 0) continue;

        const dateLabel = hearingDateLabel(remindDayKey) || remindDayKey;
        const title = buildReviewReminderTitle({
          matterTitle,
          kind: milestone.kind,
          label: milestone.label,
        });
        const message = buildReviewReminderMessage({
          matterTitle,
          dateLabel,
          kind: milestone.kind,
          label: milestone.label,
        });

        for (const assigneeId of assignedUsers) {
          // Resolve the assigned user — custom id first, then Convex _id.
          let user: any = null;
          try {
            user = await ctx.db
              .query("users")
              .withIndex("by_custom_id", (q: any) => q.eq("id", String(assigneeId)))
              .first();
          } catch { /* invalid shape — try the _id form below */ }
          if (!user) {
            try { user = await ctx.db.get(assigneeId as any); } catch { /* not an _id either */ }
          }
          if (!user) continue;
          if (!userInAppRemindersOn(user)) continue;

          // Idempotent on the notifications table itself (the C3 in-app
          // discipline): the link context carries matterId + the reminder's
          // day key + the milestone kind, so a same-day re-scan double-sends
          // nothing while a RESCHEDULED reminder (new day key) legitimately
          // re-notifies, and each overdue day is a fresh, honest nag.
          const priorNotifications = (await ctx.db
            .query("notifications")
            .withIndex("by_user", (q: any) => q.eq("userId", String(assigneeId)))
            .take(200)) as any[];
          const alreadyNotified = priorNotifications.some(
            (n: any) =>
              n.link &&
              String(n.link.context?.matterId) === matterId &&
              String(n.link.context?.remindAtDayKey) === remindDayKey &&
              String(n.link.context?.kind) === milestone.kind
          );
          if (alreadyNotified) continue;

          const notificationId = crypto.randomUUID();
          await ctx.db.insert("notifications", {
            id: notificationId,
            firmId,
            userId: String(assigneeId),
            title,
            message,
            type: "review_reminder",
            isRead: false,
            link: {
              view: "matter",
              id: matterId,
              context: { matterId, remindAtDayKey: remindDayKey, kind: milestone.kind },
            },
            timestamp: now,
            createdAt: now,
            updatedAt: now,
          });
          created++;
        }
      }
    }

    return { created };
  },
});

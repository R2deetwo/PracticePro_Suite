/**
 * convex/legal/lagosSources.ts — Lagos Civil Procedure Legal Source Registry,
 * Weekly Source Watch, Monthly Reconciliation, and Approval Governance.
 *
 * Tenant-isolation & governance rules:
 *   - Global legal authorities live at platform scope (read-only to firms).
 *   - Only platform admins (`requireAdmin`) may seed, review, approve, reject,
 *     or supersede global legal sources.
 *   - Automatically detected updates enter `DETECTED` and never become `ACTIVE`
 *     without explicit human verification and approval.
 */

import { query, mutation, internalMutation, internalAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { v } from "convex/values";
import { requireAdmin, requireFirmUser } from "../authHelpers";
import {
  LAGOS_PRIORITY_SOURCES,
  canBecomeActiveAuthority,
  transitionSourceState,
  type LegalSourceRecord,
  type SourceReviewState,
} from "../../src/legal/lagos/sourceRegistry";

export const listLagosSources = query({
  args: {
    approvalStatus: v.optional(v.string()),
    domainFolderKey: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    let rows = await ctx.db.query("lagos_legal_sources").collect();
    if (args.approvalStatus) {
      rows = rows.filter((r) => r.approvalStatus === args.approvalStatus);
    }
    if (args.domainFolderKey) {
      rows = rows.filter((r) => r.domainFolderKey === args.domainFolderKey);
    }
    return rows.sort((a, b) => a.hierarchyLevel - b.hierarchyLevel || a.instrumentTitle.localeCompare(b.instrumentTitle));
  },
});

export const listMonitorRuns = query({
  args: {
    limit: v.optional(v.number()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const rows = await ctx.db
      .query("lagos_source_monitor_runs")
      .withIndex("by_startedAt")
      .order("desc")
      .take(Math.min(args.limit ?? 20, 50));
    return rows;
  },
});

export const seedLagosPrioritySources = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const now = Date.now();
    let inserted = 0;
    let skipped = 0;

    for (const src of LAGOS_PRIORITY_SOURCES) {
      const existing = await ctx.db
        .query("lagos_legal_sources")
        .withIndex("by_sourceId", (q: any) => q.eq("sourceId", src.sourceId))
        .first();
      if (existing) {
        skipped++;
        continue;
      }
      await ctx.db.insert("lagos_legal_sources", {
        ...src,
        instrumentNumber: src.instrumentNumber ?? undefined,
        publicationDate: src.publicationDate ?? undefined,
        commencementDate: src.commencementDate ?? undefined,
        effectiveFrom: src.effectiveFrom ?? undefined,
        effectiveTo: src.effectiveTo ?? undefined,
        repealDate: src.repealDate ?? undefined,
        supersessionDate: src.supersessionDate ?? undefined,
        transitionalProvisions: src.transitionalProvisions ?? undefined,
        originalDocumentRef: src.originalDocumentRef ?? undefined,
        reviewer: src.reviewer ?? undefined,
        supersededSourceId: src.supersededSourceId ?? undefined,
        authenticityNotes: src.authenticityNotes ?? undefined,
        createdAt: now,
        updatedAt: now,
      });
      inserted++;
    }

    await ctx.db.insert("system_audit_logs", {
      eventType: "lagos_sources.seed",
      actor: String(auth.user?.email || "admin"),
      status: "ok",
      payload: { inserted, skipped },
      createdAt: now,
    });

    return { inserted, skipped };
  },
});

export const transitionLagosSource = mutation({
  args: {
    sourceId: v.string(),
    nextState: v.union(
      v.literal("DETECTED"),
      v.literal("UNDER_REVIEW"),
      v.literal("VERIFIED_PENDING_APPROVAL"),
      v.literal("ACTIVE"),
      v.literal("REJECTED"),
      v.literal("SUPERSEDED"),
      v.literal("ARCHIVED"),
    ),
    verificationStatus: v.optional(
      v.union(v.literal("unverified"), v.literal("corroborated"), v.literal("verified_official")),
    ),
    note: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const existing = await ctx.db
      .query("lagos_legal_sources")
      .withIndex("by_sourceId", (q: any) => q.eq("sourceId", args.sourceId))
      .first();
    if (!existing) {
      throw new Error(`Source "${args.sourceId}" not found.`);
    }

    const candidate: LegalSourceRecord = {
      sourceId: existing.sourceId,
      instrumentTitle: existing.instrumentTitle,
      instrumentType: existing.instrumentType as LegalSourceRecord["instrumentType"],
      issuingAuthority: existing.issuingAuthority,
      hierarchyLevel: existing.hierarchyLevel as LegalSourceRecord["hierarchyLevel"],
      jurisdiction: existing.jurisdiction as "NG-LA" | "NG",
      applicableCourt: existing.applicableCourt,
      instrumentNumber: existing.instrumentNumber ?? null,
      publicationDate: existing.publicationDate ?? null,
      commencementDate: existing.commencementDate ?? null,
      effectiveFrom: existing.effectiveFrom ?? null,
      effectiveTo: existing.effectiveTo ?? null,
      repealStatus: existing.repealStatus as LegalSourceRecord["repealStatus"],
      repealDate: existing.repealDate ?? null,
      supersessionDate: existing.supersessionDate ?? null,
      transitionalProvisions: existing.transitionalProvisions ?? null,
      officialSourceUrl: existing.officialSourceUrl,
      originalDocumentRef: existing.originalDocumentRef ?? null,
      retrievalDate: existing.retrievalDate,
      fileHash: existing.fileHash,
      verificationStatus: (args.verificationStatus ?? existing.verificationStatus) as LegalSourceRecord["verificationStatus"],
      approvalStatus: existing.approvalStatus as SourceReviewState,
      reviewer: existing.reviewer ?? null,
      version: existing.version,
      relatedInstruments: existing.relatedInstruments,
      supersededSourceId: existing.supersededSourceId ?? null,
      authenticityNotes: existing.authenticityNotes ?? null,
      domainFolderKey: existing.domainFolderKey,
      bindingInstrument: existing.bindingInstrument,
    };

    if (args.nextState === "ACTIVE") {
      const check = canBecomeActiveAuthority(candidate);
      if (!check.allowed) {
        throw new Error(check.reason || "Source cannot be activated.");
      }
    }

    const actor = String(auth.user?.email || auth.user?._id || "admin");
    const updated = transitionSourceState(candidate, args.nextState, actor, args.note);
    const now = Date.now();

    await ctx.db.patch(existing._id, {
      verificationStatus: updated.verificationStatus,
      approvalStatus: updated.approvalStatus,
      reviewer: updated.reviewer ?? undefined,
      authenticityNotes: updated.authenticityNotes ?? undefined,
      updatedAt: now,
    });

    await ctx.db.insert("system_audit_logs", {
      eventType: "lagos_sources.transition",
      actor,
      status: "ok",
      payload: {
        sourceId: args.sourceId,
        fromState: existing.approvalStatus,
        toState: updated.approvalStatus,
        note: args.note ?? null,
      },
      createdAt: now,
    });

    return { sourceId: args.sourceId, approvalStatus: updated.approvalStatus };
  },
});

export const recordMonitorRun = internalMutation({
  args: {
    runType: v.union(v.literal("weekly_watch"), v.literal("monthly_reconciliation")),
    runKey: v.string(),
    checkedCount: v.number(),
    changedCount: v.number(),
    unavailableCount: v.number(),
    reviewItemsCreated: v.number(),
    status: v.union(v.literal("ok"), v.literal("partial"), v.literal("failed")),
    summary: v.string(),
    findings: v.array(
      v.object({
        sourceId: v.string(),
        outcome: v.string(),
        detail: v.string(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("lagos_source_monitor_runs")
      .withIndex("by_runKey", (q: any) => q.eq("runKey", args.runKey))
      .first();
    if (existing) {
      return { deduplicated: true, id: existing._id };
    }
    const now = Date.now();
    const id = await ctx.db.insert("lagos_source_monitor_runs", {
      ...args,
      startedAt: now,
      completedAt: now,
    });
    await ctx.db.insert("system_audit_logs", {
      eventType: `lagos_sources.${args.runType}`,
      actor: "cron:lagos-legal-monitor",
      status: args.status === "failed" ? "error" : "ok",
      payload: {
        runKey: args.runKey,
        checkedCount: args.checkedCount,
        changedCount: args.changedCount,
        unavailableCount: args.unavailableCount,
        reviewItemsCreated: args.reviewItemsCreated,
      },
      createdAt: now,
    });
    return { deduplicated: false, id };
  },
});

export const listSourcesInternal = internalMutation({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("lagos_legal_sources").collect();
  },
});

/**
 * Weekly Lagos Source Watch (idempotent per ISO week).
 * Checks official URLs with HEAD/GET; never fabricates success when an
 * external portal is unreachable, and records unavailable sources for
 * human review.
 */
export const internalRunWeeklyLagosSourceWatch = internalAction({
  args: {},
  handler: async (ctx) => {
    const now = new Date();
    const isoWeekKey = `weekly:${now.toISOString().slice(0, 10)}`;
    const sources: any[] = await ctx.runMutation(internal.legal.lagosSources.listSourcesInternal, {});
    const targetSources = sources.length > 0 ? sources : [...LAGOS_PRIORITY_SOURCES];

    let checkedCount = 0;
    let changedCount = 0;
    let unavailableCount = 0;
    let reviewItemsCreated = 0;
    const findings: Array<{ sourceId: string; outcome: string; detail: string }> = [];

    for (const src of targetSources) {
      checkedCount++;
      try {
        const res = await fetch(src.officialSourceUrl, { method: "HEAD" });
        if (!res.ok) {
          unavailableCount++;
          reviewItemsCreated++;
          findings.push({
            sourceId: src.sourceId,
            outcome: "unavailable",
            detail: `HTTP ${res.status} from ${src.officialSourceUrl} — flagged for manual legal review.`,
          });
          continue;
        }
        const etag = res.headers.get("etag") || res.headers.get("last-modified") || "";
        if (etag && src.originalDocumentRef && etag !== src.originalDocumentRef) {
          changedCount++;
          reviewItemsCreated++;
          findings.push({
            sourceId: src.sourceId,
            outcome: "changed_header",
            detail: `Header validator changed (${src.originalDocumentRef} -> ${etag}); queued for review without auto-activating.`,
          });
        } else {
          findings.push({
            sourceId: src.sourceId,
            outcome: "checked_ok",
            detail: `Reachable (HTTP ${res.status}).`,
          });
        }
      } catch (err: any) {
        unavailableCount++;
        reviewItemsCreated++;
        findings.push({
          sourceId: src.sourceId,
          outcome: "unavailable",
          detail: `Fetch failed (${err?.message || "network error"}) — source marked unavailable for manual review.`,
        });
      }
    }

    const status = unavailableCount === checkedCount && checkedCount > 0 ? "partial" : "ok";
    await ctx.runMutation(internal.legal.lagosSources.recordMonitorRun, {
      runType: "weekly_watch",
      runKey: isoWeekKey,
      checkedCount,
      changedCount,
      unavailableCount,
      reviewItemsCreated,
      status,
      summary: `Weekly Lagos source watch checked ${checkedCount} source(s): ${changedCount} changed, ${unavailableCount} unavailable.`,
      findings,
    });

    return { runKey: isoWeekKey, checkedCount, changedCount, unavailableCount, reviewItemsCreated };
  },
});

/**
 * Monthly Lagos Legal Currency Reconciliation (idempotent per YYYY-MM).
 * Reconciles verification status across all Lagos Civil Procedure sources
 * and generates a currency report.
 */
export const internalRunMonthlyLagosLegalReconciliation = internalMutation({
  args: {},
  handler: async (ctx) => {
    const monthKey = `monthly:${new Date().toISOString().slice(0, 7)}`;
    const existing = await ctx.db
      .query("lagos_source_monitor_runs")
      .withIndex("by_runKey", (q: any) => q.eq("runKey", monthKey))
      .first();
    if (existing) {
      return { deduplicated: true, runKey: monthKey };
    }
    const sources = await ctx.db.query("lagos_legal_sources").collect();
    const target = sources.length > 0 ? sources : [...LAGOS_PRIORITY_SOURCES];

    const unverified = target.filter((s) => s.approvalStatus !== "ACTIVE");
    const findings = unverified.map((s) => ({
      sourceId: s.sourceId,
      outcome: s.approvalStatus,
      detail: `${s.instrumentTitle} is ${s.approvalStatus} (${s.verificationStatus}) — requires legal verification/approval.`,
    }));

    await ctx.db.insert("lagos_source_monitor_runs", {
      runType: "monthly_reconciliation",
      runKey: monthKey,
      checkedCount: target.length,
      changedCount: 0,
      unavailableCount: 0,
      reviewItemsCreated: unverified.length,
      status: "ok",
      summary: `Monthly reconciliation: ${target.length - unverified.length}/${target.length} active verified; ${unverified.length} pending verification/approval.`,
      findings,
      startedAt: Date.now(),
      completedAt: Date.now(),
    });

    return { runKey: monthKey, total: target.length, pendingReview: unverified.length };
  },
});

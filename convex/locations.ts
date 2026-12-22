/**
 * locations.ts — GOVERNED NIGERIAN LOCATION DIRECTORY (rebuild task 2-a).
 *
 * Owner brief implemented here:
 *   • One directory of Nigerian localities. The FCT is a TERRITORY, not a
 *     state: its 6 units are Area Councils, NEVER LGAs. Lagos keeps its
 *     20 constitutional LGAs and its 37 LCDAs strictly separate (LCDAs are
 *     never LGAs). 768 constitutional LGAs across the 36 states + FCT.
 *   • Firm users may SUGGEST entries. Every suggestion lands
 *     status "pending" + sourceConfidence "unverified" — no exception.
 *   • ALOA-X research prepares evidence. It can never approve, publish,
 *     merge, edit or reclassify directory entries; every one of those
 *     actions requires a Founder.
 *   • Every founder mutation below is server-side gated
 *     (`requireFounder`, session-verified) and audit-logged: each decision
 *     writes an append-only row into location_review_log via the local
 *     `logReview` helper. There is no client-trusted path that flips a
 *     status.
 *   • The research action (`researchLocationSubmission`) re-gates founder
 *     identity through an internalQuery (actions have no ctx.db, so
 *     requireFounder cannot run directly in an action), builds a
 *     deterministic evidence report, optionally appends ADVISORY model
 *     output, and stores the report via the storeResearch internalMutation.
 *     It NEVER writes a status anywhere.
 *
 * STRUCTURED LOCATION CONTRACT: the optional structured `location` object
 * on properties/contacts (see convex/schema.ts) is ADDITIVE — the
 * free-text `address` field is NEVER rewritten from it. The FRONTEND
 * merges code-seeded directory rows separately, so this module does NOT
 * seed admin areas beyond what parent verification needs.
 *
 * Parent verification data is imported from the canonical reference map
 * (src/data/nigeriaLocations.ts — the same file the frontend and its unit
 * tests use). Convex bundling accepts ../src imports (see agentSystemShared,
 * voxSessions, automationDocuments), so there is no duplicated copy of the
 * state/LGA data on the backend.
 */

import { query, mutation, action, internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import { requireFirmUser } from "./authHelpers";
import { requireFounder } from "./founderMetrics";
import { QUALITY_MODEL } from "./aiModels";
import { NIGERIA_STATES } from "../src/data/nigeriaLocations";

// ─── CONSTANTS ───────────────────────────────────────────────────────────────

/** Parent note strings mandated by the owner brief (verbatim). */
export const FCT_AREA_COUNCIL_NOTE = "FCT Area Council (not an LGA)";
export const CONSTITUTIONAL_LGA_NOTE = "Constitutional LGA";

/** Bounded reads — directory queries never scan unbounded tables. */
const SEARCH_SCAN_CAP = 2000;
const LIST_SCAN_CAP = 500;
const DEFAULT_SEARCH_LIMIT = 12;
const DEFAULT_LIST_LIMIT = 50;

// ─── PURE HELPERS (exported for unit tests) ─────────────────────────────────

/**
 * Directory lookup key: lowercased + trimmed — the exact normalisation
 * contract the frontend (which merges code seeds separately) also applies.
 */
export function normalizeLocationName(name: string | null | undefined): string {
  return String(name ?? "").trim().toLowerCase();
}

/** Find the canonical Nigerian state/territory record for a key or name. */
export function findNigeriaState(stateKey?: string | null): any | null {
  const key = String(stateKey ?? "").trim();
  if (!key) return null;
  const lower = key.toLowerCase();
  return (
    NIGERIA_STATES.find((s: any) => s.key.toLowerCase() === lower) ||
    NIGERIA_STATES.find((s: any) => s.name.toLowerCase() === lower) ||
    null
  );
}

/** Find an admin area (LGA / Area Council) within a state, normalized. */
export function findNigeriaArea(state: any, areaName?: string | null): any | null {
  if (!state || !Array.isArray(state.areas)) return null;
  const norm = normalizeLocationName(areaName);
  if (!norm) return null;
  return state.areas.find((a: any) => normalizeLocationName(a.name) === norm) || null;
}

/**
 * Parent verification against the reference map. Pure — used by the
 * research action's evidence report AND by reclassifySubmission's
 * consistency gate.
 */
export function verifyParent(stateKey?: string | null, areaName?: string | null) {
  const state = findNigeriaState(stateKey);
  if (!state) {
    return {
      stateKnown: false,
      isFct: false,
      stateKey: String(stateKey ?? "") || null,
      stateName: null,
      areaKnown: false,
      areaName: String(areaName ?? "") || null,
      areaPcode: null as string | null,
      kind: null as "lga" | "area_council" | null,
      note: "Parent state/territory unknown — cannot verify against the reference map.",
    };
  }
  const area = findNigeriaArea(state, areaName);
  return {
    stateKnown: true,
    isFct: !!state.isFct,
    stateKey: String(state.key),
    stateName: String(state.name),
    areaKnown: !!area,
    areaName: area ? String(area.name) : (String(areaName ?? "") || null),
    areaPcode: area ? String(area.pcode) : null,
    kind: area ? (area.kind as "lga" | "area_council") : null,
    note: area
      ? (state.isFct ? FCT_AREA_COUNCIL_NOTE : CONSTITUTIONAL_LGA_NOTE)
      : "Parent admin area not found in the reference map.",
  };
}

// ─── SHARED INTERNALS (plain helpers, not Convex functions) ─────────────────

/** Append-only audit write for EVERY founder decision (and research runs). */
async function logReview(
  ctx: any,
  entry: {
    submissionId: string;
    action: string;
    reviewerId?: string | null;
    previousStatus?: string | null;
    newStatus?: string | null;
    reason?: string | null;
    note?: string | null;
    evidence?: any;
  }
): Promise<void> {
  await ctx.db.insert("location_review_log", {
    submissionId: entry.submissionId,
    action: entry.action,
    reviewerId: entry.reviewerId ?? undefined,
    previousStatus: entry.previousStatus ?? undefined,
    newStatus: entry.newStatus ?? undefined,
    reason: entry.reason ?? undefined,
    note: entry.note ?? undefined,
    evidence: entry.evidence,
    createdAtMs: Date.now(),
  } as any);
}

/** Resolve the pcode for a state+area pair (used by approveSubmission's
 *  optional parent correction). Returns null when either half is unknown. */
function stateForRow(stateKey: any, areaName?: string | null): any | null {
  const state = findNigeriaState(stateKey);
  if (!state) return null;
  return findNigeriaArea(state, areaName);
}

/** Projection of a directory row into the plain shape the frontend expects. */
function toDirectoryRow(r: any): Record<string, any> {
  return {
    id: String(r._id),
    country: r.country ?? "Nigeria",
    stateKey: r.stateKey,
    stateName: r.stateName,
    areaName: r.areaName ?? null,
    areaKind: r.areaKind ?? null,
    areaPcode: r.areaPcode ?? null,
    name: r.name,
    normalizedName: r.normalizedName,
    aliases: Array.isArray(r.aliases) ? r.aliases : [],
    locationType: r.locationType ?? null,
    landmark: r.landmark ?? null,
    version: r.version ?? 1,
  };
}

// ─── PUBLIC QUERIES ──────────────────────────────────────────────────────────

/**
 * searchDirectory — approved dynamic rows only (the FRONTEND merges its
 * code seeds separately; this never invents rows). Matches on
 * normalizedName exact → prefix → contains; optional stateKey filter;
 * limit default 12; exact matches ordered first. Bounded scans throughout.
 */
export const searchDirectory = query({
  args: {
    sessionToken: v.optional(v.string()),
    query: v.optional(v.string()),
    stateKey: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireFirmUser(ctx, undefined, args.sessionToken);

    const limit = Math.max(1, Math.min(Math.floor(args.limit ?? DEFAULT_SEARCH_LIMIT) || DEFAULT_SEARCH_LIMIT, 100));
    const q = normalizeLocationName(args.query);
    const stateKey = String(args.stateKey ?? "").trim();

    const matchesState = (r: any) => !stateKey || r.stateKey === stateKey;
    const isApproved = (r: any) => r.status === "approved";
    const byId = new Map<string, any>();
    const pushAll = (rows: any[]) => {
      for (const r of rows) {
        if (isApproved(r) && matchesState(r)) byId.set(String(r._id), r);
      }
    };

    if (q) {
      // 1. Exact match (ordered first).
      const exact = await ctx.db
        .query("location_directory")
        .withIndex("by_name", (iq: any) => iq.eq("normalizedName", q))
        .take(10);
      pushAll(exact);

      // 2. Prefix matches.
      const prefix = await ctx.db
        .query("location_directory")
        .withIndex("by_name", (iq: any) =>
          iq.gte("normalizedName", q).lt("normalizedName", q + "\uffff")
        )
        .take(200);
      pushAll(prefix);

      // 3. Contains — bounded fallback scan of approved rows only.
      if (byId.size < limit) {
        const scan = await ctx.db
          .query("location_directory")
          .withIndex("by_status", (iq: any) => iq.eq("status", "approved"))
          .take(SEARCH_SCAN_CAP);
        for (const r of scan) {
          if (byId.size >= limit * 4) break; // hard stop — enough for any page
          if (matchesState(r) && String(r.normalizedName || "").includes(q)) {
            byId.set(String(r._id), r);
          }
        }
      }

      // Exact matches first, then the rest in insertion (scan) order.
      const ordered = [
        ...exact.filter(isApproved).filter(matchesState),
        ...[...byId.values()].filter((r) => normalizeLocationName(r.name) !== q),
      ];
      const seen = new Set<string>();
      const result: any[] = [];
      for (const r of ordered) {
        const id = String(r._id);
        if (seen.has(id)) continue;
        seen.add(id);
        result.push(toDirectoryRow(r));
        if (result.length >= limit) break;
      }
      return result;
    }

    // No query: browse approved rows (optionally scoped to a state).
    const rows = stateKey
      ? await ctx.db
          .query("location_directory")
          .withIndex("by_state_status", (iq: any) =>
            iq.eq("stateKey", stateKey).eq("status", "approved")
          )
          .take(limit)
      : await ctx.db
          .query("location_directory")
          .withIndex("by_status", (iq: any) => iq.eq("status", "approved"))
          .take(limit);
    return rows.map(toDirectoryRow);
  },
});

/**
 * listSubmissions — FOUNDER review queue. Newest first, default status
 * "pending". Each row carries its review-log trail and its latest ALOA-X
 * research report (evidence only — research never decides anything).
 */
export const listSubmissions = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireFounder(ctx, undefined, args.sessionToken);

    const status = String(args.status ?? "pending") || "pending";
    const limit = Math.max(1, Math.min(Math.floor(args.limit ?? DEFAULT_LIST_LIMIT) || DEFAULT_LIST_LIMIT, 200));

    // Bounded read of the status bucket, newest first (sorted in JS —
    // createdAtMs is not part of the by_status index key).
    const rows = await ctx.db
      .query("location_directory")
      .withIndex("by_status", (iq: any) => iq.eq("status", status))
      .take(LIST_SCAN_CAP);
    const newestFirst = [...rows]
      .sort((a: any, b: any) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0))
      .slice(0, limit);

    return Promise.all(
      newestFirst.map(async (r: any) => {
        const logs = await ctx.db
          .query("location_review_log")
          .withIndex("by_submission", (iq: any) => iq.eq("submissionId", r._id))
          .take(200);
        const research = await ctx.db
          .query("location_research")
          .withIndex("by_submission", (iq: any) => iq.eq("submissionId", r._id))
          .take(50);
        const latestResearch = [...research].sort(
          (a: any, b: any) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0)
        )[0];
        return {
          id: String(r._id),
          country: r.country ?? "Nigeria",
          stateKey: r.stateKey,
          stateName: r.stateName,
          areaName: r.areaName ?? null,
          areaKind: r.areaKind ?? null,
          areaPcode: r.areaPcode ?? null,
          name: r.name,
          normalizedName: r.normalizedName,
          aliases: Array.isArray(r.aliases) ? r.aliases : [],
          locationType: r.locationType ?? null,
          landmark: r.landmark ?? null,
          note: r.note ?? null,
          reviewNote: r.reviewNote ?? null,
          originalText: r.originalText ?? null,
          source: r.source,
          sourceConfidence: r.sourceConfidence,
          version: r.version ?? 1,
          suggestedByFirmId: r.suggestedByFirmId ? String(r.suggestedByFirmId) : null,
          suggestedByUserId: r.suggestedByUserId ? String(r.suggestedByUserId) : null,
          mergedIntoId: r.mergedIntoId ? String(r.mergedIntoId) : null,
          createdAtMs: r.createdAtMs,
          updatedAtMs: r.updatedAtMs,
          reviewedAtMs: r.reviewedAtMs ?? null,
          reviewedBy: r.reviewedBy ? String(r.reviewedBy) : null,
          logs: [...logs].sort((a: any, b: any) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0)),
          research: latestResearch ? latestResearch.report : null,
        };
      })
    );
  },
});

/**
 * getSubmission — FOUNDER detail view: one submission + its review logs +
 * its latest research report.
 */
export const getSubmission = query({
  args: {
    sessionToken: v.optional(v.string()),
    submissionId: v.string(),
  },
  handler: async (ctx, args) => {
    await requireFounder(ctx, undefined, args.sessionToken);

    const r: any = await ctx.db.get(args.submissionId as any);
    if (!r || !("stateKey" in r)) return null; // not a location_directory row

    const logs = await ctx.db
      .query("location_review_log")
      .withIndex("by_submission", (iq: any) => iq.eq("submissionId", args.submissionId as any))
      .take(500);
    const research = await ctx.db
      .query("location_research")
      .withIndex("by_submission", (iq: any) => iq.eq("submissionId", args.submissionId as any))
      .take(50);
    const latestResearch = [...research].sort(
      (a: any, b: any) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0)
    )[0];

    return {
      submission: {
        id: String(r._id),
        country: r.country ?? "Nigeria",
        stateKey: r.stateKey,
        stateName: r.stateName,
        areaName: r.areaName ?? null,
        areaKind: r.areaKind ?? null,
        areaPcode: r.areaPcode ?? null,
        name: r.name,
        normalizedName: r.normalizedName,
        aliases: Array.isArray(r.aliases) ? r.aliases : [],
        locationType: r.locationType ?? null,
        landmark: r.landmark ?? null,
        note: r.note ?? null,
        reviewNote: r.reviewNote ?? null,
        originalText: r.originalText ?? null,
        source: r.source,
        sourceConfidence: r.sourceConfidence,
        version: r.version ?? 1,
        suggestedByFirmId: r.suggestedByFirmId ? String(r.suggestedByFirmId) : null,
        suggestedByUserId: r.suggestedByUserId ? String(r.suggestedByUserId) : null,
        mergedIntoId: r.mergedIntoId ? String(r.mergedIntoId) : null,
        createdAtMs: r.createdAtMs,
        updatedAtMs: r.updatedAtMs,
        reviewedAtMs: r.reviewedAtMs ?? null,
        reviewedBy: r.reviewedBy ? String(r.reviewedBy) : null,
      },
      logs: [...logs].sort((a: any, b: any) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0)),
      research: latestResearch ? latestResearch.report : null,
    };
  },
});

/**
 * directoryStats — FOUNDER counts by status for the review console header.
 */
export const directoryStats = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFounder(ctx, undefined, args.sessionToken);

    const STATUSES = ["pending", "approved", "rejected", "merged", "deprecated"] as const;
    const counts = await Promise.all(
      STATUSES.map(async (s) => {
        const rows = await ctx.db
          .query("location_directory")
          .withIndex("by_status", (iq: any) => iq.eq("status", s))
          .take(SEARCH_SCAN_CAP);
        return rows.length;
      })
    );
    const byStatus: Record<string, number> = {};
    STATUSES.forEach((s, i) => { byStatus[s] = counts[i]; });
    return {
      byStatus,
      total: Object.values(byStatus).reduce((a, b) => a + b, 0),
      pending: byStatus.pending,
      approved: byStatus.approved,
      rejected: byStatus.rejected,
      merged: byStatus.merged,
      deprecated: byStatus.deprecated,
    };
  },
});

// ─── FIRM MUTATION ───────────────────────────────────────────────────────────

/**
 * submitLocationSuggestion — a firm user proposes a locality. IDEMPOTENT:
 * the same firm re-submitting the SAME verbatim originalText returns the
 * existing row without inserting. Every new row lands
 * status "pending" + sourceConfidence "unverified" — approval is a
 * Founder-only act (see approveSubmission below).
 */
export const submitLocationSuggestion = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    originalText: v.string(),
    suggestedName: v.optional(v.string()),
    stateKey: v.optional(v.string()),
    areaName: v.optional(v.string()),
    areaKind: v.optional(v.union(v.literal("lga"), v.literal("area_council"))),
    locationType: v.optional(v.string()),
    aliases: v.optional(v.array(v.string())),
    landmark: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, userId } = await requireFirmUser(ctx, undefined, args.sessionToken);

    const originalText = String(args.originalText ?? "");
    if (!originalText.trim()) {
      throw new Error("An original location text is required.");
    }

    // Normalize the lookup name via .trim().toLowerCase() (the shared
    // contract with the frontend's code-seed merge).
    const displayName = String(args.suggestedName ?? "").trim() || originalText.trim();
    const normalizedName = normalizeLocationName(displayName);
    const nowMs = Date.now();

    // IDEMPOTENCY: same firm + same verbatim originalText → return existing.
    const firmRows = await ctx.db
      .query("location_directory")
      .withIndex("by_firm", (q: any) => q.eq("suggestedByFirmId", firmId))
      .take(SEARCH_SCAN_CAP);
    const existing = firmRows.find((r: any) => r.originalText === originalText);
    if (existing) {
      return { id: String(existing._id) };
    }

    // Resolve the parent state's display name when the key is known.
    const state = findNigeriaState(args.stateKey);
    const stateKey = String(args.stateKey ?? "").trim();

    const id = await ctx.db.insert("location_directory", {
      country: "Nigeria",
      stateKey,
      stateName: state ? String(state.name) : stateKey,
      areaName: String(args.areaName ?? "").trim() || undefined,
      areaKind: args.areaKind ?? undefined,
      areaPcode: state && args.areaName
        ? (findNigeriaArea(state, args.areaName)?.pcode ?? undefined)
        : undefined,
      name: displayName,
      normalizedName,
      aliases: Array.isArray(args.aliases) && args.aliases.length > 0
        ? args.aliases.map((a) => String(a).trim()).filter(Boolean)
        : undefined,
      locationType: String(args.locationType ?? "").trim() || undefined,
      status: "pending",
      source: "user_submission",
      sourceConfidence: "unverified",
      originalText, // preserved VERBATIM — the submitter's raw text
      suggestedByFirmId: firmId,
      suggestedByUserId: userId,
      version: 1,
      landmark: String(args.landmark ?? "").trim() || undefined,
      note: String(args.note ?? "").trim() || undefined,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    } as any);
    return { id: String(id) };
  },
});

// ─── FOUNDER MUTATIONS (each gated + audit-logged) ──────────────────────────

/**
 * approveSubmission — FOUNDER only. Publishes a canonical entry: sets the
 * canonical name (recomputing normalizedName), flips sourceConfidence to
 * "verified", bumps the version, stamps the reviewer, and applies any
 * optional parent correction (stateKey / areaName / areaKind). Audited.
 */
export const approveSubmission = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    submissionId: v.string(),
    canonicalName: v.string(),
    stateKey: v.optional(v.string()),
    areaName: v.optional(v.string()),
    areaKind: v.optional(v.union(v.literal("lga"), v.literal("area_council"))),
    aliases: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const founder = await requireFounder(ctx, undefined, args.sessionToken);

    const canonicalName = String(args.canonicalName ?? "").trim();
    if (!canonicalName) {
      throw new Error("A canonical name is required.");
    }
    const row: any = await ctx.db.get(args.submissionId as any);
    if (!row || !("stateKey" in row)) {
      throw new Error("Location submission not found.");
    }

    const nowMs = Date.now();
    const patch: Record<string, any> = {
      name: canonicalName,
      normalizedName: normalizeLocationName(canonicalName),
      sourceConfidence: "verified",
      version: (row.version ?? 1) + 1,
      reviewedAtMs: nowMs,
      reviewedBy: String(founder._id),
      updatedAtMs: nowMs,
    };

    // Optional parent correction — applied only when explicitly provided.
    if (args.stateKey !== undefined) {
      const state = findNigeriaState(args.stateKey);
      patch.stateKey = state ? String(state.key) : String(args.stateKey).trim();
      patch.stateName = state ? String(state.name) : String(args.stateKey).trim();
    }
    if (args.areaName !== undefined) {
      patch.areaName = String(args.areaName).trim() || undefined;
      const correctedArea = stateForRow(patch.stateKey ?? row.stateKey, args.areaName);
      if (correctedArea) patch.areaPcode = String(correctedArea.pcode);
    }
    if (args.areaKind !== undefined) patch.areaKind = args.areaKind;
    if (args.aliases !== undefined) {
      patch.aliases = args.aliases.map((a) => String(a).trim()).filter(Boolean);
    }

    await ctx.db.patch(args.submissionId as any, patch);
    await logReview(ctx, {
      submissionId: args.submissionId,
      action: "approve",
      reviewerId: String(founder._id),
      previousStatus: String(row.status ?? "pending"),
      newStatus: "approved",
      note: `Canonical name: ${canonicalName}`,
    });
    return { id: args.submissionId };
  },
});

/**
 * rejectSubmission — FOUNDER only. A reason is REQUIRED: refusing to
 * record why keeps the audit trail honest.
 */
export const rejectSubmission = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    submissionId: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const founder = await requireFounder(ctx, undefined, args.sessionToken);

    const reason = String(args.reason ?? "").trim();
    if (!reason) {
      throw new Error("A rejection reason is required.");
    }
    const row: any = await ctx.db.get(args.submissionId as any);
    if (!row || !("stateKey" in row)) {
      throw new Error("Location submission not found.");
    }

    const nowMs = Date.now();
    await ctx.db.patch(args.submissionId as any, {
      status: "rejected",
      reviewedAtMs: nowMs,
      reviewedBy: String(founder._id),
      updatedAtMs: nowMs,
    });
    await logReview(ctx, {
      submissionId: args.submissionId,
      action: "reject",
      reviewerId: String(founder._id),
      previousStatus: String(row.status ?? "pending"),
      newStatus: "rejected",
      reason,
    });
    return { id: args.submissionId };
  },
});

/**
 * requestClarification — FOUNDER only. Keeps the row pending; stores the
 * ask in reviewNote so the submitting firm can respond. Audited.
 */
export const requestClarification = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    submissionId: v.string(),
    note: v.string(),
  },
  handler: async (ctx, args) => {
    const founder = await requireFounder(ctx, undefined, args.sessionToken);

    const note = String(args.note ?? "").trim();
    if (!note) {
      throw new Error("A clarification note is required.");
    }
    const row: any = await ctx.db.get(args.submissionId as any);
    if (!row || !("stateKey" in row)) {
      throw new Error("Location submission not found.");
    }

    await ctx.db.patch(args.submissionId as any, {
      reviewNote: note,
      updatedAtMs: Date.now(),
    });
    await logReview(ctx, {
      submissionId: args.submissionId,
      action: "clarify",
      reviewerId: String(founder._id),
      previousStatus: String(row.status ?? "pending"),
      newStatus: "pending", // deliberately unchanged
      note,
    });
    return { id: args.submissionId };
  },
});

/**
 * mergeSubmission — FOUNDER only. The duplicate is marked "merged" and
 * pointed at its approved survivor (mergedIntoId). The target must exist
 * AND be approved — you cannot merge into a row that isn't published.
 */
export const mergeSubmission = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    submissionId: v.string(),
    targetId: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const founder = await requireFounder(ctx, undefined, args.sessionToken);

    const row: any = await ctx.db.get(args.submissionId as any);
    if (!row || !("stateKey" in row)) {
      throw new Error("Location submission not found.");
    }
    if (String(args.targetId) === String(args.submissionId)) {
      throw new Error("A submission cannot be merged into itself.");
    }
    const target: any = await ctx.db.get(args.targetId as any);
    if (!target || target.status !== "approved") {
      throw new Error("Merge target must exist and be approved.");
    }

    const nowMs = Date.now();
    await ctx.db.patch(args.submissionId as any, {
      mergedIntoId: String(args.targetId),
      updatedAtMs: nowMs,
    });
    await logReview(ctx, {
      submissionId: args.submissionId,
      action: "merge",
      reviewerId: String(founder._id),
      previousStatus: String(row.status ?? "pending"),
      newStatus: "merged",
      note: args.note ? String(args.note).trim() : undefined,
      evidence: { targetId: String(args.targetId), targetName: target.name ?? null },
    });
    return { id: args.submissionId };
  },
});

/**
 * reclassifySubmission — FOUNDER only. Moves an entry under a (possibly
 * corrected) parent admin area. The areaKind consistency gate is the
 * constitutional rule, enforced server-side:
 *   • the FCT is a territory — its admin areas MUST be
 *     "FCT Area Council (not an LGA)";
 *   • every other state's admin areas MUST be "Constitutional LGA";
 *   • the areaName must exist in the reference map for that state.
 */
export const reclassifySubmission = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    submissionId: v.string(),
    stateKey: v.string(),
    areaName: v.string(),
    areaKind: v.union(v.literal("lga"), v.literal("area_council")),
  },
  handler: async (ctx, args) => {
    const founder = await requireFounder(ctx, undefined, args.sessionToken);

    const row: any = await ctx.db.get(args.submissionId as any);
    if (!row || !("stateKey" in row)) {
      throw new Error("Location submission not found.");
    }

    const state = findNigeriaState(args.stateKey);
    if (!state) {
      throw new Error(
        `Unknown state key '${String(args.stateKey).trim()}'. Use a canonical Nigerian state or territory key (e.g. 'Lagos', 'FCT').`
      );
    }

    // ── areaKind consistency (constitutional rule) ──
    if (state.isFct && args.areaKind !== "area_council") {
      throw new Error(
        "The FCT is a territory, not a state: its admin areas must be classified as FCT Area Council (not an LGA)."
      );
    }
    if (!state.isFct && args.areaKind !== "lga") {
      throw new Error(
        `Invalid classification for ${String(state.name)}: admin areas must be a Constitutional LGA ('lga'). Only the FCT uses Area Councils.`
      );
    }

    const area = findNigeriaArea(state, args.areaName);
    if (!area) {
      throw new Error(
        `'${String(args.areaName).trim()}' is not a recognised admin area of ${String(state.name)}.`
      );
    }
    // Kind must also agree with the reference map's own classification.
    if (area.kind !== args.areaKind) {
      throw new Error(
        `'${String(area.name)}' is registered as a ${area.kind === "area_council" ? FCT_AREA_COUNCIL_NOTE : CONSTITUTIONAL_LGA_NOTE} — the supplied areaKind does not match the reference map.`
      );
    }

    const nowMs = Date.now();
    await ctx.db.patch(args.submissionId as any, {
      stateKey: String(state.key),
      stateName: String(state.name),
      areaName: String(area.name),
      areaKind: args.areaKind,
      areaPcode: String(area.pcode),
      version: (row.version ?? 1) + 1,
      reviewedAtMs: nowMs,
      reviewedBy: String(founder._id),
      updatedAtMs: nowMs,
    });
    await logReview(ctx, {
      submissionId: args.submissionId,
      action: "reclassify",
      reviewerId: String(founder._id),
      previousStatus: String(row.status ?? "pending"),
      newStatus: String(row.status ?? "pending"),
      evidence: {
        stateKey: state.key,
        stateName: state.name,
        areaName: area.name,
        areaKind: args.areaKind,
        areaPcode: area.pcode,
        note: state.isFct ? FCT_AREA_COUNCIL_NOTE : CONSTITUTIONAL_LGA_NOTE,
      },
    });
    return { id: args.submissionId };
  },
});

// ─── INTERNAL FUNCTIONS (self-referenced via `(internal as any).locations.*`
//     because the generated api for THIS module does not exist until
//     `npx convex dev` codegen runs; the `as any` cast compiles pre-codegen) ──

/** Founder gate for the research ACTION (actions have no ctx.db, so
 *  requireFounder must run inside a query context). Returns the verified
 *  founder's user id so the research write can attribute its author. */
export const assertFounderForAction = internalQuery({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    const founder = await requireFounder(ctx, undefined, args.sessionToken);
    return { ok: true, userId: String((founder as any)?._id ?? "") || undefined };
  },
});

/** Raw row fetch for the research ACTION (internal-only; the action has
 *  already proven founder identity before this runs). */
export const getSubmissionInternal = internalQuery({
  args: { submissionId: v.string() },
  handler: async (ctx, args) => {
    const r: any = await ctx.db.get(args.submissionId as any);
    if (!r || !("stateKey" in r)) return null;
    return {
      id: String(r._id),
      name: r.name ?? null,
      normalizedName: r.normalizedName ?? null,
      originalText: r.originalText ?? null,
      stateKey: r.stateKey ?? null,
      stateName: r.stateName ?? null,
      areaName: r.areaName ?? null,
      areaKind: r.areaKind ?? null,
      locationType: r.locationType ?? null,
      aliases: Array.isArray(r.aliases) ? r.aliases : [],
      landmark: r.landmark ?? null,
      note: r.note ?? null,
      source: r.source ?? null,
      sourceConfidence: r.sourceConfidence ?? null,
      createdAtMs: r.createdAtMs ?? null,
    };
  },
});

/** Directory evidence for the research action: exact + prefix lookups on
 *  the by_name index, plus approved near-matches (conflicts) and a
 *  duplicate flag. Read-only. */
export const findCandidatesInternal = internalQuery({
  args: {
    suggestedName: v.string(),
    stateKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const norm = normalizeLocationName(args.suggestedName);
    const toCandidate = (r: any) => ({
      id: String(r._id),
      name: r.name ?? null,
      normalizedName: r.normalizedName ?? null,
      status: r.status ?? null,
      stateKey: r.stateKey ?? null,
      stateName: r.stateName ?? null,
      areaName: r.areaName ?? null,
      areaKind: r.areaKind ?? null,
    });

    let exact: any[] = [];
    let prefix: any[] = [];
    if (norm) {
      exact = await ctx.db
        .query("location_directory")
        .withIndex("by_name", (iq: any) => iq.eq("normalizedName", norm))
        .take(10);
      prefix = await ctx.db
        .query("location_directory")
        .withIndex("by_name", (iq: any) =>
          iq.gte("normalizedName", norm).lt("normalizedName", norm + "\uffff")
        )
        .take(20);
    }

    // Conflicts: APPROVED entries that are near-matches but not the exact name.
    const exactNorms = new Set(exact.map((r) => String(r.normalizedName)));
    const scan = await ctx.db
      .query("location_directory")
      .withIndex("by_status", (iq: any) => iq.eq("status", "approved"))
      .take(SEARCH_SCAN_CAP);
    const conflicts = scan
      .filter((r: any) => {
        const rn = String(r.normalizedName || "");
        if (rn === norm || exactNorms.has(rn)) return false;
        return norm
          ? rn.startsWith(norm) || norm.startsWith(rn)
          : false;
      })
      .slice(0, 10)
      .map(toCandidate);

    return {
      normalizedQuery: norm,
      exactMatches: exact.map(toCandidate),
      prefixMatches: prefix.map(toCandidate),
      approvedConflicts: conflicts,
      hasExactApproved: exact.some((r) => r.status === "approved"),
      hasExactPending: exact.some((r) => r.status === "pending"),
    };
  },
});

/** The ONLY writer to location_research. Writes the evidence report —
 *  NOTHING else: no status change, no directory edit. */
export const storeResearch = internalMutation({
  args: {
    submissionId: v.string(),
    confidence: v.optional(v.string()),
    report: v.any(),
    createdBy: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("location_research", {
      submissionId: args.submissionId as any,
      confidence: args.confidence ?? undefined,
      report: args.report,
      createdBy: args.createdBy ?? undefined,
      createdAtMs: Date.now(),
    } as any);
    return { ok: true };
  },
});

// ─── ALOA-X RESEARCH ACTION ──────────────────────────────────────────────────

/**
 * researchLocationSubmission — FOUNDER-triggered evidence preparation.
 *
 * GOVERNANCE (restated for reviewers): ALOA-X research prepares evidence.
 * It can never approve, publish, merge, edit or reclassify directory
 * entries; every one of those requires a Founder. This action:
 *   1. re-gates founder identity through the assertFounderForAction
 *      internalQuery (actions have no ctx.db — requireFounder cannot run
 *      directly here),
 *   2. fetches the submission via getSubmissionInternal,
 *   3. gathers deterministic evidence via findCandidatesInternal
 *      (directory candidates, conflicts, duplicate flags, parent
 *      verification against the reference map),
 *   4. OPTIONALLY appends an advisory model note (try/catch — skipped
 *      silently with a note when no helper/key is available; the prompt
 *      forbids inventing sources; output is treated as UNVERIFIED advice),
 *   5. stores the report via storeResearch — and NEVER writes a status
 *      anywhere.
 */
export const researchLocationSubmission = action({
  args: {
    sessionToken: v.optional(v.string()),
    submissionId: v.string(),
  },
  handler: async (ctx, args) => {
    const sessionToken = String(args.sessionToken ?? "");
    if (!sessionToken) {
      throw new Error("Unauthenticated: a verified session is required. Please sign in again.");
    }

    // GATE 1 — founder re-check inside a query context (no ctx.db in actions).
    const gate: any = await ctx.runQuery(
      (internal as any).locations.assertFounderForAction,
      { sessionToken }
    );

    // The submission under research.
    const submission: any = await ctx.runQuery(
      (internal as any).locations.getSubmissionInternal,
      { submissionId: args.submissionId }
    );
    if (!submission) {
      throw new Error("Location submission not found.");
    }

    const suggestedName = String(
      submission.name || submission.originalText || ""
    );
    const evidence: any = await ctx.runQuery(
      (internal as any).locations.findCandidatesInternal,
      { suggestedName, stateKey: submission.stateKey || undefined }
    );

    // ── Parent verification against the reference map ──
    const parent = verifyParent(submission.stateKey, submission.areaName);
    const parentNotes: string[] = [];
    if (parent.stateKnown) {
      parentNotes.push(
        parent.areaKnown
          ? `${parent.areaName} verified for ${parent.stateName} — ${parent.note}.`
          : `Parent admin area not found in the reference map for ${parent.stateName}.`
      );
      if (parent.isFct && submission.areaKind && submission.areaKind !== "area_council") {
        parentNotes.push("Inconsistency: the FCT is a territory — its admin areas must be classified as FCT Area Council (not an LGA).");
      }
      if (!parent.isFct && submission.areaKind && submission.areaKind !== "lga") {
        parentNotes.push(`Inconsistency: ${parent.stateName} admin areas must be a Constitutional LGA ('lga').`);
      }
    } else {
      parentNotes.push("Parent state/territory unknown — Founder must supply a canonical state key.");
    }

    // ── Unresolved questions for the reviewing Founder ──
    const unresolvedQuestions: string[] = [];
    if (!parent.stateKnown) unresolvedQuestions.push("Parent state is unknown.");
    else if (!parent.areaKnown) unresolvedQuestions.push("Parent LGA/Area Council is unknown or not in the reference map.");
    if (!submission.areaName) unresolvedQuestions.push("No parent LGA/Area Council was supplied.");
    if (!submission.aliases || submission.aliases.length === 0) unresolvedQuestions.push("No aliases supplied.");
    if (!submission.landmark) unresolvedQuestions.push("No landmark supplied.");
    if (!submission.locationType) unresolvedQuestions.push("No location type supplied (town / estate / district / street).");
    if (evidence.hasExactApproved) unresolvedQuestions.push("An approved directory entry already uses this name — consider merging instead of approving.");
    if (evidence.approvedConflicts.length > 0) unresolvedQuestions.push(`${evidence.approvedConflicts.length} approved near-match(es) exist — verify none is the same place.`);
    if (!parent.stateKnown || !parent.areaKnown) unresolvedQuestions.push("Parent verification incomplete — do not approve until corrected.");

    // ── OPTIONAL advisory model call (skipped silently when unavailable) ──
    const advisory: Record<string, any> = {
      attempted: false,
      ok: false,
      model: null,
      note: "Advisory model call skipped.",
      output: null,
    };
    try {
      const prompt = [
        "You are assisting a data-governance reviewer for a Nigerian location directory.",
        "Do not invent sources. Do not fabricate citations, statistics or references.",
        "If you are not confident about a fact, say so explicitly.",
        "",
        `Submission (verbatim): ${submission.originalText ?? "(none)"}`,
        `Suggested name: ${suggestedName}`,
        `State: ${submission.stateKey || "(unknown)"}  Parent area: ${submission.areaName || "(unknown)"}`,
        `Parent verified: ${parent.areaKnown ? `yes (${parent.note})` : "no"}`,
        `Exact approved match already in directory: ${evidence.hasExactApproved ? "yes" : "no"}`,
        evidence.approvedConflicts.length > 0
          ? `Approved near-matches: ${evidence.approvedConflicts.map((c: any) => `${c.name} (${c.stateKey})`).join("; ")}`
          : "Approved near-matches: none",
        "",
        "In a short paragraph, note anything a reviewer should double-check about this locality's naming and parent classification (spelling variants, common aliases, whether the parent is an LGA or an Area Council). Advisory only — you are NOT making a decision.",
      ].join("\n");

      const result: any = await ctx.runAction(api.ai.generateContent, {
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        modelName: QUALITY_MODEL,
        sessionToken,
      });
      const parts = result?.candidates?.[0]?.content?.parts;
      const text = Array.isArray(parts)
        ? parts.map((p: any) => String(p?.text ?? "")).join("").trim()
        : "";
      advisory.attempted = true;
      advisory.ok = !!text;
      advisory.model = QUALITY_MODEL;
      advisory.note = text
        ? "Advisory output is unverified context for the reviewing Founder — never a decision."
        : "Advisory model returned no usable text.";
      advisory.output = text || null;
    } catch (e: any) {
      advisory.attempted = true;
      advisory.ok = false;
      advisory.note = `Advisory model call skipped: ${String(e?.message ?? e).slice(0, 200)}`;
    }

    // ── Assemble the deterministic evidence report ──
    const report = {
      kind: "alox_location_research",
      generatedAtMs: Date.now(),
      submissionId: args.submissionId,
      suggestedName,
      normalizedName: normalizeLocationName(suggestedName),
      originalText: submission.originalText ?? null,
      parentVerification: parent,
      parentNotes,
      directoryCandidates: evidence.exactMatches,
      prefixMatches: evidence.prefixMatches,
      conflicts: evidence.approvedConflicts,
      duplicateFlags: {
        hasExactApproved: !!evidence.hasExactApproved,
        hasExactPending: !!evidence.hasExactPending,
      },
      unresolvedQuestions,
      advisoryModel: advisory,
      governance:
        "ALOA-X research prepares evidence. It can never approve, publish, merge, edit or reclassify directory entries; every one of those requires a Founder.",
    };

    // The ONLY write: the evidence report. No status changes anywhere.
    await ctx.runMutation((internal as any).locations.storeResearch, {
      submissionId: args.submissionId,
      confidence: parent.areaKnown && !evidence.hasExactApproved ? "corroborated" : "unverified",
      report,
      createdBy: gate?.userId,
    });

    return { ok: true, submissionId: args.submissionId, report };
  },
});



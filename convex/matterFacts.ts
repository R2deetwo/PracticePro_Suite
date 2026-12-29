/**
 * convex/matterFacts.ts — Matter Facts Ledger backend (P4).
 *
 * Security & Tenant Isolation:
 *   - Every query and mutation resolves the caller via `requireFirmUser`
 *     (session-bearer only) and enforces `matter.firmId === auth.firmId`
 *     plus private-matter access checks (`isPrivate` + `assignedUsers`).
 *   - Every verification, dispute, correction, supersession, rejection, and
 *     provenance addition writes an immutable `matter_fact_audit` entry.
 */

import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { requireFirmUser } from "./authHelpers";
import {
  buildFactDedupeKey,
  extractCandidateFactsFromText,
  initialStatusForExtraction,
  type FactCategory,
  type FactSourceType,
} from "../src/legal/matterFacts";

async function assertMatterAccess(ctx: any, auth: any, matterId: string) {
  const matter: any = await ctx.db.get(matterId as any);
  if (!matter || matter.firmId !== auth.firmId) {
    throw new Error("Matter not found or access denied.");
  }
  if (matter.isPrivate) {
    const uid = String(auth.user?._id || "");
    const assigned: string[] = Array.isArray(matter.assignedUsers) ? matter.assignedUsers : [];
    const role = String(auth.user?.role || "").toUpperCase();
    if (!assigned.includes(uid) && role !== "ADMIN" && role !== "FOUNDER") {
      throw new Error("Access denied to private matter.");
    }
  }
  return matter;
}

export const listMatterFacts = query({
  args: {
    matterId: v.string(),
    status: v.optional(v.string()),
    category: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    await assertMatterAccess(ctx, auth, args.matterId);

    let rows = await ctx.db
      .query("matter_facts")
      .withIndex("by_matter", (q: any) => q.eq("matterId", args.matterId))
      .collect();

    rows = rows.filter((r: any) => r.firmId === auth.firmId);
    if (args.status) rows = rows.filter((r: any) => r.status === args.status);
    if (args.category) rows = rows.filter((r: any) => r.category === args.category);

    return rows.sort((a: any, b: any) => b.createdAt - a.createdAt);
  },
});

export const getMatterFactHistory = query({
  args: {
    matterId: v.string(),
    factId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    await assertMatterAccess(ctx, auth, args.matterId);

    const rows = args.factId
      ? await ctx.db
          .query("matter_fact_audit")
          .withIndex("by_fact", (q: any) => q.eq("factId", args.factId!))
          .collect()
      : await ctx.db
          .query("matter_fact_audit")
          .withIndex("by_matter", (q: any) => q.eq("matterId", args.matterId))
          .collect();

    return rows
      .filter((r: any) => r.firmId === auth.firmId)
      .sort((a: any, b: any) => b.createdAt - a.createdAt);
  },
});

export const createMatterFact = mutation({
  args: {
    matterId: v.string(),
    category: v.string(),
    statement: v.string(),
    entityName: v.optional(v.string()),
    entityRole: v.optional(v.string()),
    resolvedContactId: v.optional(v.string()),
    eventDateISO: v.optional(v.string()),
    eventDateEndISO: v.optional(v.string()),
    datePrecision: v.optional(v.string()),
    sourceType: v.string(),
    sourceRef: v.string(),
    sourceDocumentId: v.optional(v.string()),
    sourceDocumentVersion: v.optional(v.number()),
    sourcePage: v.optional(v.number()),
    sourceParagraph: v.optional(v.string()),
    sourceExcerpt: v.optional(v.string()),
    sourceConversationId: v.optional(v.string()),
    sourceTranscript: v.optional(v.string()),
    suppliedBy: v.optional(v.string()),
    extractionMethod: v.optional(v.string()),
    notes: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    await assertMatterAccess(ctx, auth, args.matterId);

    const statement = args.statement.trim();
    if (!statement) throw new Error("Fact statement cannot be empty.");

    const extractionMethod = (args.extractionMethod || "manual") as "manual" | "deterministic_dictation" | "ai_assisted";
    const initial = initialStatusForExtraction(extractionMethod, args.sourceType as FactSourceType);
    const dedupeKey = buildFactDedupeKey(args.matterId, args.sourceRef, statement);

    const existing = await ctx.db
      .query("matter_facts")
      .withIndex("by_matter_dedupe", (q: any) => q.eq("matterId", args.matterId).eq("dedupeKey", dedupeKey))
      .first();
    if (existing && existing.firmId === auth.firmId) {
      return { id: existing._id, deduplicated: true };
    }

    const now = Date.now();
    const nowISO = new Date(now).toISOString();
    const actorId = String(auth.user?._id || "");
    const actorName = String(auth.user?.name || auth.user?.email || "Lawyer");

    const id = await ctx.db.insert("matter_facts", {
      firmId: auth.firmId,
      matterId: args.matterId,
      category: args.category as FactCategory,
      statement,
      entityName: args.entityName?.trim() || undefined,
      entityRole: args.entityRole?.trim() || undefined,
      resolvedContactId: args.resolvedContactId || undefined,
      eventDateISO: args.eventDateISO || undefined,
      eventDateEndISO: args.eventDateEndISO || undefined,
      datePrecision: args.datePrecision || (args.eventDateISO ? "exact" : "unknown"),
      sourceType: args.sourceType,
      sourceRef: args.sourceRef.trim(),
      sourceDocumentId: args.sourceDocumentId || undefined,
      sourceDocumentVersion: args.sourceDocumentVersion ?? undefined,
      sourcePage: args.sourcePage ?? undefined,
      sourceParagraph: args.sourceParagraph || undefined,
      sourceExcerpt: args.sourceExcerpt || undefined,
      sourceConversationId: args.sourceConversationId || undefined,
      sourceTranscript: args.sourceTranscript || undefined,
      suppliedBy: args.suppliedBy || undefined,
      capturedAt: nowISO,
      extractionMethod,
      status: initial.status,
      evidentialStatus: initial.evidentialStatus,
      confidence: extractionMethod === "manual" ? "high" : "medium",
      disputed: initial.evidentialStatus === "contested",
      contradictsFactIds: [],
      provenanceLinks: [
        {
          sourceType: args.sourceType,
          sourceRef: args.sourceRef.trim(),
          sourceDocumentId: args.sourceDocumentId || undefined,
          sourcePage: args.sourcePage ?? undefined,
          sourceParagraph: args.sourceParagraph || undefined,
          sourceExcerpt: args.sourceExcerpt || undefined,
          capturedAt: nowISO,
        },
      ],
      dedupeKey,
      notes: args.notes || undefined,
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert("matter_fact_audit", {
      firmId: auth.firmId,
      matterId: args.matterId,
      factId: String(id),
      action: "created",
      toStatus: initial.status,
      actorId,
      actorName,
      detail: `Created from ${args.sourceType} (${args.sourceRef.trim()})`,
      createdAt: now,
    });

    return { id, deduplicated: false };
  },
});

export const extractMatterFactsFromInput = mutation({
  args: {
    matterId: v.string(),
    text: v.string(),
    sourceRef: v.string(),
    defaultSourceType: v.optional(v.string()),
    sourceDocumentId: v.optional(v.string()),
    sourceConversationId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    await assertMatterAccess(ctx, auth, args.matterId);

    const candidates = extractCandidateFactsFromText({
      matterId: args.matterId,
      text: args.text,
      sourceRef: args.sourceRef,
      defaultSourceType: (args.defaultSourceType as FactSourceType) || "dictation",
    });

    const now = Date.now();
    const nowISO = new Date(now).toISOString();
    const actorId = String(auth.user?._id || "");
    const actorName = String(auth.user?.name || auth.user?.email || "Lawyer");
    const insertedIds: string[] = [];
    let skippedDuplicates = 0;

    for (const c of candidates) {
      const existing = await ctx.db
        .query("matter_facts")
        .withIndex("by_matter_dedupe", (q: any) => q.eq("matterId", args.matterId).eq("dedupeKey", c.dedupeKey))
        .first();
      if (existing && existing.firmId === auth.firmId) {
        skippedDuplicates++;
        continue;
      }

      const id = await ctx.db.insert("matter_facts", {
        firmId: auth.firmId,
        matterId: args.matterId,
        category: c.category,
        statement: c.statement,
        structuredValue: c.amountNaira ? { amountNaira: c.amountNaira, dateISO: c.eventDateISO ?? undefined, datePrecision: c.datePrecision } : undefined,
        eventDateISO: c.eventDateISO ?? undefined,
        datePrecision: c.datePrecision,
        sourceType: c.sourceType,
        sourceRef: args.sourceRef.trim(),
        sourceDocumentId: args.sourceDocumentId || undefined,
        sourceConversationId: args.sourceConversationId || undefined,
        sourceTranscript: args.text,
        capturedAt: nowISO,
        extractionMethod: "deterministic_dictation",
        status: c.status,
        evidentialStatus: c.evidentialStatus,
        confidence: "medium",
        disputed: c.possibleContradictionWithIndex.length > 0 || c.evidentialStatus === "contested",
        contradictsFactIds: [],
        provenanceLinks: [
          {
            sourceType: c.sourceType,
            sourceRef: args.sourceRef.trim(),
            sourceDocumentId: args.sourceDocumentId || undefined,
            sourceExcerpt: c.statement,
            capturedAt: nowISO,
          },
        ],
        dedupeKey: c.dedupeKey,
        createdBy: actorId,
        createdAt: now,
        updatedAt: now,
      });

      insertedIds.push(String(id));
      await ctx.db.insert("matter_fact_audit", {
        firmId: auth.firmId,
        matterId: args.matterId,
        factId: String(id),
        action: "extracted",
        toStatus: c.status,
        actorId,
        actorName,
        detail: `Progressive extraction (${c.sourceType})`,
        createdAt: now,
      });
    }

    return { insertedCount: insertedIds.length, skippedDuplicates, insertedIds };
  },
});

export const reviewMatterFact = mutation({
  args: {
    factId: v.string(),
    action: v.union(
      v.literal("verify"),
      v.literal("reject"),
      v.literal("dispute"),
      v.literal("require_confirmation"),
    ),
    note: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const fact: any = await ctx.db.get(args.factId as any);
    if (!fact || fact.firmId !== auth.firmId) {
      throw new Error("Fact not found or access denied.");
    }
    await assertMatterAccess(ctx, auth, fact.matterId);

    if (fact.status === "SUPERSEDED" || fact.status === "CORRECTED") {
      throw new Error(`Cannot ${args.action} a fact that is already ${fact.status}.`);
    }

    const now = Date.now();
    const nowISO = new Date(now).toISOString();
    const actorId = String(auth.user?._id || "");
    const actorName = String(auth.user?.name || auth.user?.email || "Lawyer");

    let nextStatus = fact.status;
    let nextDisputed = fact.disputed === true;
    let nextEvidential = fact.evidentialStatus;

    if (args.action === "verify") {
      nextStatus = "VERIFIED";
      nextDisputed = false;
      if (nextEvidential === "unverified_assertion") nextEvidential = "source_verified";
    } else if (args.action === "reject") {
      nextStatus = "REJECTED";
    } else if (args.action === "dispute") {
      nextStatus = "DISPUTED";
      nextDisputed = true;
      nextEvidential = "contested";
    } else if (args.action === "require_confirmation") {
      nextStatus = "REQUIRES_CONFIRMATION";
    }

    await ctx.db.patch(fact._id, {
      status: nextStatus,
      disputed: nextDisputed,
      evidentialStatus: nextEvidential,
      reviewerId: actorId,
      reviewerName: actorName,
      reviewedAt: nowISO,
      notes: args.note ? `${fact.notes ? `${fact.notes} | ` : ""}${args.note}` : fact.notes,
      updatedAt: now,
    });

    await ctx.db.insert("matter_fact_audit", {
      firmId: auth.firmId,
      matterId: fact.matterId,
      factId: String(fact._id),
      action: args.action,
      fromStatus: fact.status,
      toStatus: nextStatus,
      actorId,
      actorName,
      detail: args.note || undefined,
      createdAt: now,
    });

    return { factId: String(fact._id), status: nextStatus };
  },
});

export const correctOrSupersedeFact = mutation({
  args: {
    factId: v.string(),
    newStatement: v.string(),
    newEventDateISO: v.optional(v.string()),
    newDatePrecision: v.optional(v.string()),
    reason: v.string(),
    mode: v.optional(v.union(v.literal("CORRECTED"), v.literal("SUPERSEDED"))),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const original: any = await ctx.db.get(args.factId as any);
    if (!original || original.firmId !== auth.firmId) {
      throw new Error("Fact not found or access denied.");
    }
    await assertMatterAccess(ctx, auth, original.matterId);

    const reason = args.reason.trim();
    if (!reason) throw new Error("Correction reason is required.");

    const now = Date.now();
    const nowISO = new Date(now).toISOString();
    const actorId = String(auth.user?._id || "");
    const actorName = String(auth.user?.name || auth.user?.email || "Lawyer");
    const mode = args.mode || "CORRECTED";

    const newId = await ctx.db.insert("matter_facts", {
      firmId: auth.firmId,
      matterId: original.matterId,
      category: original.category,
      statement: args.newStatement.trim(),
      entityName: original.entityName,
      entityRole: original.entityRole,
      resolvedContactId: original.resolvedContactId,
      eventDateISO: args.newEventDateISO ?? original.eventDateISO,
      eventDateEndISO: original.eventDateEndISO,
      datePrecision: args.newDatePrecision ?? original.datePrecision,
      sourceType: original.sourceType,
      sourceRef: original.sourceRef,
      sourceDocumentId: original.sourceDocumentId,
      sourceDocumentVersion: original.sourceDocumentVersion,
      sourcePage: original.sourcePage,
      sourceParagraph: original.sourceParagraph,
      sourceExcerpt: original.sourceExcerpt,
      sourceConversationId: original.sourceConversationId,
      sourceTranscript: original.sourceTranscript,
      suppliedBy: original.suppliedBy,
      capturedAt: nowISO,
      extractionMethod: original.extractionMethod,
      status: "REQUIRES_CONFIRMATION",
      evidentialStatus: original.evidentialStatus,
      confidence: original.confidence,
      disputed: original.disputed,
      supersedesFactId: String(original._id),
      correctionReason: reason,
      contradictsFactIds: original.contradictsFactIds || [],
      provenanceLinks: original.provenanceLinks || [],
      dedupeKey: buildFactDedupeKey(original.matterId, original.sourceRef, args.newStatement),
      reviewerId: actorId,
      reviewerName: actorName,
      reviewedAt: nowISO,
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(original._id, {
      status: mode,
      supersededByFactId: String(newId),
      correctionReason: reason,
      reviewerId: actorId,
      reviewerName: actorName,
      reviewedAt: nowISO,
      updatedAt: now,
    });

    await ctx.db.insert("matter_fact_audit", {
      firmId: auth.firmId,
      matterId: original.matterId,
      factId: String(original._id),
      action: mode.toLowerCase(),
      fromStatus: original.status,
      toStatus: mode,
      actorId,
      actorName,
      detail: `${reason} (replaced by ${String(newId)})`,
      createdAt: now,
    });

    return { originalId: String(original._id), newFactId: String(newId), status: mode };
  },
});

export const addFactProvenance = mutation({
  args: {
    factId: v.string(),
    sourceType: v.string(),
    sourceRef: v.string(),
    sourceDocumentId: v.optional(v.string()),
    sourcePage: v.optional(v.number()),
    sourceParagraph: v.optional(v.string()),
    sourceExcerpt: v.optional(v.string()),
    contradictory: v.optional(v.boolean()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const fact: any = await ctx.db.get(args.factId as any);
    if (!fact || fact.firmId !== auth.firmId) {
      throw new Error("Fact not found or access denied.");
    }
    await assertMatterAccess(ctx, auth, fact.matterId);

    const now = Date.now();
    const nowISO = new Date(now).toISOString();
    const links = Array.isArray(fact.provenanceLinks) ? [...fact.provenanceLinks] : [];
    links.push({
      sourceType: args.sourceType,
      sourceRef: args.sourceRef.trim(),
      sourceDocumentId: args.sourceDocumentId || undefined,
      sourcePage: args.sourcePage ?? undefined,
      sourceParagraph: args.sourceParagraph || undefined,
      sourceExcerpt: args.sourceExcerpt || undefined,
      capturedAt: nowISO,
    });

    await ctx.db.patch(fact._id, {
      provenanceLinks: links,
      ...(args.contradictory ? { disputed: true, status: "DISPUTED", evidentialStatus: "contested" } : {}),
      updatedAt: now,
    });

    await ctx.db.insert("matter_fact_audit", {
      firmId: auth.firmId,
      matterId: fact.matterId,
      factId: String(fact._id),
      action: args.contradictory ? "contradictory_source_added" : "supporting_source_added",
      actorId: String(auth.user?._id || ""),
      actorName: String(auth.user?.name || auth.user?.email || "Lawyer"),
      detail: `${args.sourceType}: ${args.sourceRef.trim()}`,
      createdAt: now,
    });

    return { factId: String(fact._id), provenanceCount: links.length };
  },
});

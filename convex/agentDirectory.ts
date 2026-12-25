import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { requireAdmin } from "./authHelpers";
import { AGENT_REGISTRY } from "../src/agent-system/registry.ts";
import { DEFAULT_FOLDER_TAXONOMY } from "../src/agent-system/folders.ts";
import { SYSTEM_FIRM_ID, requireFirmContext } from "./agentSystemShared";

/**
 * Layer 1 — Agent Directory.
 *
 * The registry is seeded from src/agent-system/registry.ts, which the Phase 0
 * audit built from the actual implementation files. Seeding is idempotent and
 * admin-only. Firms may disable an agent for their own tenant (an override
 * row scoped to the firm) and assign folders to agents; they cannot edit the
 * global registry.
 */

export const seedAgentDirectory = mutation({
  args: { userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const now = Date.now();
    let agentsUpserted = 0;
    for (const spec of AGENT_REGISTRY) {
      const existing = await ctx.db
        .query("agentDirectory")
        .withIndex("by_agentKey", (q: any) => q.eq("agentKey", spec.agentKey))
        .filter((q: any) => q.eq(q.field("firmId"), SYSTEM_FIRM_ID))
        .first();
      const row = {
        firmId: SYSTEM_FIRM_ID,
        agentKey: spec.agentKey,
        name: spec.name,
        product: spec.product,
        purpose: spec.purpose,
        instructionSource: spec.instructionSource,
        executionMode: spec.executionMode,
        model: spec.model,
        tools: spec.tools,
        outputType: spec.outputType,
        auditWeaknesses: spec.auditWeaknesses,
        recommendation: spec.recommendation,
        status: "active",
        updatedAt: now,
      };
      if (existing) {
        await ctx.db.patch(existing._id, row);
      } else {
        await ctx.db.insert("agentDirectory", { ...row, createdAt: now });
      }
      agentsUpserted++;
    }

    // Default folder taxonomy (system scope) — idempotent by key.
    let foldersUpserted = 0;
    const existingFolders = await ctx.db
      .query("knowledgeFolders")
      .withIndex("by_firm", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID))
      .collect();
    const byKey = new Map(existingFolders.map((f) => [f.key, f]));
    // Two passes so parents exist before children reference them.
    for (const pass of [0, 1]) {
      for (const seed of DEFAULT_FOLDER_TAXONOMY) {
        const hasParent = !!seed.parentKey;
        if ((pass === 0) === hasParent) continue; // pass 0: roots; pass 1: children
        const parent = seed.parentKey ? byKey.get(seed.parentKey) : undefined;
        const row = {
          firmId: SYSTEM_FIRM_ID,
          key: seed.key,
          name: seed.name,
          folderClass: seed.folderClass,
          parentId: parent ? parent._id : undefined,
          product: seed.product,
          jurisdiction: seed.jurisdiction,
          authorityFloor: seed.authorityFloor,
          inheritanceMode: "strict",
          description: seed.description,
          sortOrder: DEFAULT_FOLDER_TAXONOMY.indexOf(seed),
          updatedAt: now,
        };
        const existing = byKey.get(seed.key);
        if (existing) {
          await ctx.db.patch(existing._id, row);
        } else {
          const id = await ctx.db.insert("knowledgeFolders", { ...row, createdAt: now });
          byKey.set(seed.key, { _id: id, key: seed.key } as any);
        }
        foldersUpserted++;
      }
    }

    // Default agent ↔ folder assignments (system scope), keyed by folder class.
    const folders = await ctx.db
      .query("knowledgeFolders")
      .withIndex("by_firm", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID))
      .collect();
    let assignmentsUpserted = 0;
    for (const spec of AGENT_REGISTRY) {
      for (const role of spec.defaultFolderRoles) {
        const folder = folders.find((f) => f.folderClass === role && f.product === "all");
        if (!folder) continue;
        const existing = await ctx.db
          .query("agentFolderAssignments")
          .withIndex("by_agent", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID).eq("agentKey", spec.agentKey))
          .filter((q: any) => q.eq(q.field("folderId"), folder._id))
          .first();
        if (!existing) {
          await ctx.db.insert("agentFolderAssignments", {
            firmId: SYSTEM_FIRM_ID,
            agentKey: spec.agentKey,
            folderId: folder._id,
            role,
            createdAt: now,
          });
          assignmentsUpserted++;
        }
      }
    }

    return { agentsUpserted, foldersUpserted, assignmentsUpserted };
  },
});

export const listAgents = query({
  args: { userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    const systemAgents = await ctx.db
      .query("agentDirectory")
      .withIndex("by_firm", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID))
      .collect();
    const firmOverrides = await ctx.db
      .query("agentDirectory")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const overrideByKey = new Map(firmOverrides.map((a) => [a.agentKey, a]));
    return systemAgents
      .map((agent) => {
        const override = overrideByKey.get(agent.agentKey);
        return { ...agent, status: override?.status ?? agent.status, firmOverride: !!override };
      })
      .sort((a, b) => a.agentKey.localeCompare(b.agentKey));
  },
});

export const getAgent = query({
  args: { agentKey: v.string(), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFirmContext(ctx, args.sessionToken);
    return await ctx.db
      .query("agentDirectory")
      .withIndex("by_agentKey", (q: any) => q.eq("agentKey", args.agentKey))
      .filter((q: any) => q.eq(q.field("firmId"), SYSTEM_FIRM_ID))
      .first();
  },
});

export const setAgentStatusForFirm = mutation({
  args: { agentKey: v.string(), status: v.union(v.literal("active"), v.literal("disabled")), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const system = await ctx.db
      .query("agentDirectory")
      .withIndex("by_agentKey", (q: any) => q.eq("agentKey", args.agentKey))
      .filter((q: any) => q.eq(q.field("firmId"), SYSTEM_FIRM_ID))
      .first();
    if (!system) throw new Error(`Unknown agent "${args.agentKey}"`);
    const existing = await ctx.db
      .query("agentDirectory")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .filter((q: any) => q.eq(q.field("agentKey"), args.agentKey))
      .first();
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, { status: args.status, updatedAt: now });
      return existing._id;
    }
    return await ctx.db.insert("agentDirectory", {
      firmId,
      agentKey: args.agentKey,
      name: system.name,
      product: system.product,
      purpose: system.purpose,
      instructionSource: system.instructionSource,
      executionMode: system.executionMode,
      model: system.model,
      outputType: system.outputType,
      status: args.status,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const listAgentAssignments = query({
  args: { agentKey: v.optional(v.string()), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    const folders = new Map((await loadVisibleFolders(ctx, firmId)).map((f) => [f._id, f]));
    const collect = async (scope: string) => {
      let chain: any = ctx.db.query("agentFolderAssignments").withIndex("by_firm", (q: any) => q.eq("firmId", scope));
      if (args.agentKey) chain = chain.filter((q: any) => q.eq(q.field("agentKey"), args.agentKey));
      return await chain.collect();
    };
    const assignments = [...(await collect(SYSTEM_FIRM_ID)), ...(await collect(firmId))];
    return assignments
      .filter((a) => folders.has(a.folderId))
      .map((a) => ({ ...a, folderName: folders.get(a.folderId)?.name, folderClass: folders.get(a.folderId)?.folderClass }));
  },
});

export const assignFolderToAgent = mutation({
  args: { agentKey: v.string(), folderId: v.id("knowledgeFolders"), role: v.optional(v.string()), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const visible = await loadVisibleFolders(ctx, firmId);
    const folder = visible.find((f) => f._id === args.folderId);
    if (!folder) throw new Error("Folder not found in this firm's scope.");
    const existing = await ctx.db
      .query("agentFolderAssignments")
      .withIndex("by_agent", (q: any) => q.eq("firmId", firmId).eq("agentKey", args.agentKey))
      .filter((q: any) => q.eq(q.field("folderId"), args.folderId))
      .first();
    if (existing) return existing._id;
    return await ctx.db.insert("agentFolderAssignments", {
      firmId,
      agentKey: args.agentKey,
      folderId: args.folderId,
      role: args.role ?? folder.folderClass,
      createdAt: Date.now(),
    });
  },
});

export const unassignFolderFromAgent = mutation({
  args: { assignmentId: v.string(), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    let assignment: any = null;
    try {
      assignment = await ctx.db.get(args.assignmentId as any);
    } catch (_e) {
      assignment = null;
    }
    if (!assignment) throw new Error("Assignment not found.");
    if (assignment.firmId !== firmId) {
      console.warn(`SECURITY ALERT: firm ${firmId} attempted to unassign ${assignment.firmId} assignment ${args.assignmentId}`);
      throw new Error("Forbidden: system assignments cannot be removed by a firm.");
    }
    await ctx.db.delete(args.assignmentId as any);
    return { deleted: true };
  },
});

async function loadVisibleFolders(ctx: any, firmId: string) {
  const systemFolders = await ctx.db
    .query("knowledgeFolders")
    .withIndex("by_firm", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID))
    .collect();
  const firmFolders = await ctx.db
    .query("knowledgeFolders")
    .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
    .collect();
  return [...systemFolders, ...firmFolders];
}

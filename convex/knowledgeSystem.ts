import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { requireAdmin, isAdminUser } from "./authHelpers";
import { FOLDER_CLASSES, resolveFolderMetadata, validateItemAgainstFolder, type FolderLike } from "../src/agent-system/folders.ts";
import { authorityRank, detectConflicts, normaliseJurisdiction } from "../src/agent-system/authority.ts";
import { renderKnowledgeContext, rankByTopicHint, selectKnowledge } from "../src/agent-system/knowledgeContext.ts";
import {
  SKILL_CATALOGUE,
  inferTaskTypeFromText,
  inferTaskTypesFromText,
  matchSkills,
  renderSkillProcedures,
  skillVersionsOf,
  type SkillSpec,
} from "../src/agent-system/skillCatalogue.ts";
import { skillKeysForAgent } from "./skillDirectory";
import {
  SYSTEM_FIRM_ID,
  loadAssignedFolderIds,
  loadCandidatesInFolders,
  loadFoldersForFirm,
  normaliseTopic,
  requireFirmContext,
  resolveFirmJurisdictions,
} from "./agentSystemShared";

/**
 * Layer 2 — Knowledge & Folder System.
 *
 * Folders: system taxonomy (A–F) + firm folders, metadata inheritance.
 * Items: reference data with authority, jurisdiction, status, versioning.
 *  - createKnowledgeItem        → status "draft" (admin may create approved)
 *  - approveKnowledgeItem       → approved (admin only) + conflict recompute
 *  - createKnowledgeItemVersion → new draft version superseding the current one
 *  - rollbackKnowledgeItem      → previous version restored, current archived
 * System rows are read-only for firms; all writes are firm-scoped.
 */

const folderLike = (doc: any): FolderLike => ({
  _id: doc._id,
  key: doc.key,
  name: doc.name,
  folderClass: doc.folderClass,
  parentId: doc.parentId ?? null,
  product: doc.product,
  jurisdiction: doc.jurisdiction,
  authorityFloor: doc.authorityFloor ?? null,
  inheritanceMode: doc.inheritanceMode ?? null,
});

function foldersById(folders: any[]): Map<string, FolderLike> {
  return new Map(folders.map((f) => [f._id, folderLike(f)]));
}

async function recomputeFirmConflicts(ctx: any, firmId: string) {
  const firmItems = await ctx.db
    .query("knowledgeItems")
    .withIndex("by_firm_status", (q: any) => q.eq("firmId", firmId).eq("status", "approved"))
    .collect();
  const systemItems = await ctx.db
    .query("knowledgeItems")
    .withIndex("by_firm_status", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID).eq("status", "approved"))
    .collect();
  const all = [...firmItems, ...systemItems];

  // Clear stale flags on firm rows (system rows are never written here).
  for (const item of firmItems) {
    if (item.conflictWithItemId || item.conflictNote) {
      await ctx.db.patch(item._id, { conflictWithItemId: undefined, conflictNote: undefined, updatedAt: Date.now() });
    }
  }

  const conflicts = detectConflicts(
    all.map((i) => ({
      id: i._id,
      topicKey: i.topicKey,
      status: i.status,
      authorityRank: i.authorityRank,
      jurisdiction: i.jurisdiction,
      content: i.content,
      createdAt: i.createdAt,
      verifiedAt: i.verifiedAt,
      version: i.version,
    })),
  );
  let flagged = 0;
  for (const conflict of conflicts) {
    const [leftId, rightId] = conflict.itemIds;
    const note = `Conflicts with the other entry on "${conflict.topicKey}". ${conflict.reason}`;
    for (const [me, other] of [
      [leftId, rightId],
      [rightId, leftId],
    ]) {
      const mine = all.find((i) => i._id === me);
      if (!mine || mine.firmId !== firmId) continue;
      await ctx.db.patch(mine._id, { conflictWithItemId: other, conflictNote: note, updatedAt: Date.now() });
      flagged++;
    }
  }
  return { conflicts: conflicts.length, flagged };
}

// ─── Folders ────────────────────────────────────────────────────────────────

export const listFolders = query({
  args: { userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    const folders = await loadFoldersForFirm(ctx, firmId);
    const byId = foldersById(folders);
    const itemsPerFolder = new Map<string, number>();
    for (const folder of folders) {
      const count = await ctx.db
        .query("knowledgeItems")
        .withIndex("by_folder", (q: any) => q.eq("folderId", folder._id))
        .filter((q: any) => q.neq(q.field("status"), "archived"))
        .collect();
      itemsPerFolder.set(folder._id, count.filter((i) => i.firmId === firmId || i.firmId === SYSTEM_FIRM_ID).length);
    }
    return folders.map((f) => {
      let meta;
      try {
        meta = resolveFolderMetadata(folderLike(f), byId);
      } catch (e) {
        meta = { product: f.product, jurisdiction: f.jurisdiction, authorityFloor: f.authorityFloor, inheritanceMode: f.inheritanceMode, pathIds: [], floorClamped: false, error: String(e) };
      }
      return { ...f, isSystem: f.firmId === SYSTEM_FIRM_ID, itemCount: itemsPerFolder.get(f._id) ?? 0, effective: meta };
    });
  },
});

export const createFolder = mutation({
  args: {
    key: v.string(),
    name: v.string(),
    folderClass: v.string(),
    parentId: v.optional(v.id("knowledgeFolders")),
    product: v.optional(v.string()),
    jurisdiction: v.optional(v.string()),
    authorityFloor: v.optional(v.number()),
    description: v.optional(v.string()),
    userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    if (!FOLDER_CLASSES.some((c) => c.key === args.folderClass)) throw new Error("Invalid folder class.");
    const key = args.key.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    if (!key) throw new Error("Folder key is required.");
    const duplicate = await ctx.db
      .query("knowledgeFolders")
      .withIndex("by_firm_key", (q: any) => q.eq("firmId", firmId).eq("key", key))
      .first();
    if (duplicate) throw new Error(`A folder with key "${key}" already exists.`);

    const folders = await loadFoldersForFirm(ctx, firmId);
    const byId = foldersById(folders);
    let parent: any = null;
    if (args.parentId) {
      parent = folders.find((f) => f._id === args.parentId);
      if (!parent) throw new Error("Parent folder not found in this firm's scope.");
    }
    const product = args.product ?? (parent ? "inherit" : "all");
    const jurisdiction = args.jurisdiction ? normaliseJurisdiction(args.jurisdiction) : parent ? "inherit" : "NG";
    const floor = args.authorityFloor ?? null;
    if (parent && floor !== null) {
      const parentMeta = resolveFolderMetadata(folderLike(parent), byId);
      if (parentMeta.inheritanceMode === "strict" && floor < parentMeta.authorityFloor) {
        throw new Error(`Strict inheritance: the authority floor cannot be weaker than the parent's (${parentMeta.authorityFloor}).`);
      }
    }
    const now = Date.now();
    return await ctx.db.insert("knowledgeFolders", {
      firmId,
      key,
      name: args.name.trim(),
      folderClass: args.folderClass,
      parentId: args.parentId,
      product,
      jurisdiction,
      authorityFloor: floor ?? undefined,
      inheritanceMode: "strict",
      description: args.description,
      sortOrder: folders.length,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateFolder = mutation({
  args: {
    folderId: v.id("knowledgeFolders"),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    authorityFloor: v.optional(v.number()),
    jurisdiction: v.optional(v.string()),
    userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const folder = await ctx.db.get(args.folderId);
    if (!folder) throw new Error("Folder not found.");
    if (folder.firmId !== firmId) throw new Error("Forbidden: system folders cannot be edited by a firm.");
    const patch: any = { updatedAt: Date.now() };
    if (args.name !== undefined) patch.name = args.name.trim();
    if (args.description !== undefined) patch.description = args.description;
    if (args.jurisdiction !== undefined) patch.jurisdiction = normaliseJurisdiction(args.jurisdiction);
    if (args.authorityFloor !== undefined) {
      const folders = await loadFoldersForFirm(ctx, firmId);
      const byId = foldersById(folders);
      if (folder.parentId) {
        const parent = byId.get(folder.parentId);
        if (parent) {
          const parentMeta = resolveFolderMetadata(parent, byId);
          if (parentMeta.inheritanceMode === "strict" && args.authorityFloor < parentMeta.authorityFloor) {
            throw new Error(`Strict inheritance: the authority floor cannot be weaker than the parent's (${parentMeta.authorityFloor}).`);
          }
        }
      }
      patch.authorityFloor = args.authorityFloor;
    }
    await ctx.db.patch(args.folderId, patch);
    return { updated: true };
  },
});

// ─── Knowledge items ────────────────────────────────────────────────────────

export const listKnowledgeItems = query({
  args: {
    folderId: v.optional(v.id("knowledgeFolders")),
    status: v.optional(v.string()),
    includeArchived: v.optional(v.boolean()),
    userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    const systemRows = await ctx.db
      .query("knowledgeItems")
      .withIndex("by_firm", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID))
      .collect();
    const firmRows = await ctx.db
      .query("knowledgeItems")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    return [...systemRows, ...firmRows]
      .filter((i) => (args.folderId ? i.folderId === args.folderId : true))
      .filter((i) => (args.status ? i.status === args.status : true))
      .filter((i) => (args.includeArchived ? true : i.status !== "archived"))
      .map((i) => ({ ...i, isSystem: i.firmId === SYSTEM_FIRM_ID }))
      .sort((a, b) => b.createdAt - a.createdAt);
  },
});

export const createKnowledgeItem = mutation({
  args: {
    folderId: v.id("knowledgeFolders"),
    title: v.string(),
    content: v.string(),
    topicKey: v.optional(v.string()),
    summary: v.optional(v.string()),
    authority: v.string(),
    citation: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    jurisdiction: v.optional(v.string()),
    product: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    sourceType: v.optional(v.string()),
    storageId: v.optional(v.id("_storage")),
    approveImmediately: v.optional(v.boolean()),
    userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmContext(ctx, args.sessionToken);
    const folders = await loadFoldersForFirm(ctx, firmId);
    const folder = folders.find((f) => f._id === args.folderId);
    if (!folder) throw new Error("Folder not found in this firm's scope.");
    const meta = resolveFolderMetadata(folderLike(folder), foldersById(folders));

    const rank = authorityRank(args.authority);
    const jurisdiction = normaliseJurisdiction(args.jurisdiction ?? meta.jurisdiction);
    const product = args.product ?? (meta.product === "all" ? "all" : meta.product);
    const violations = validateItemAgainstFolder({ authorityRank: rank, jurisdiction, product }, meta);
    if (violations.length) throw new Error(violations.join(" "));

    const isAdmin = user?.role === "Admin";
    const approved = !!args.approveImmediately && isAdmin;
    const now = Date.now();
    const id = await ctx.db.insert("knowledgeItems", {
      firmId,
      folderId: args.folderId,
      title: args.title.trim(),
      topicKey: normaliseTopic(args.topicKey ?? args.title),
      summary: args.summary,
      content: args.content,
      authorityRank: rank,
      authorityLabel: args.authority,
      citation: args.citation,
      sourceUrl: args.sourceUrl,
      jurisdiction,
      product,
      status: approved ? "approved" : "draft",
      version: 1,
      verifiedAt: approved ? now : undefined,
      verifiedBy: approved ? String(user?._id ?? "") : undefined,
      tags: args.tags,
      sourceType: args.sourceType ?? "manual",
      storageId: args.storageId,
      createdBy: String(user?._id ?? ""),
      createdAt: now,
      updatedAt: now,
    });
    if (approved) await recomputeFirmConflicts(ctx, firmId);
    return { id, status: approved ? "approved" : "draft" };
  },
});

export const approveKnowledgeItem = mutation({
  args: { itemId: v.id("knowledgeItems"), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const item = await ctx.db.get(args.itemId);
    if (!item) throw new Error("Knowledge item not found.");
    if (item.firmId !== firmId) throw new Error("Forbidden: only this firm's knowledge items can be approved here.");
    const now = Date.now();
    await ctx.db.patch(args.itemId, { status: "approved", verifiedAt: now, verifiedBy: String(user?._id ?? ""), updatedAt: now });
    // Approving a new version archives the version it supersedes.
    if (item.supersedesItemId) {
      const previous = await ctx.db.get(item.supersedesItemId);
      if (previous && previous.firmId === firmId) {
        await ctx.db.patch(previous._id, { status: "archived", updatedAt: now });
      }
    }
    const conflicts = await recomputeFirmConflicts(ctx, firmId);
    return { approved: true, ...conflicts };
  },
});

export const createKnowledgeItemVersion = mutation({
  args: {
    itemId: v.id("knowledgeItems"),
    title: v.optional(v.string()),
    content: v.string(),
    summary: v.optional(v.string()),
    citation: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    jurisdiction: v.optional(v.string()),
    authority: v.optional(v.string()),
    approveImmediately: v.optional(v.boolean()),
    userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmContext(ctx, args.sessionToken);
    const current = await ctx.db.get(args.itemId);
    if (!current) throw new Error("Knowledge item not found.");
    if (current.firmId !== firmId) throw new Error("Forbidden: versions can only be created for this firm's knowledge items.");

    const folders = await loadFoldersForFirm(ctx, firmId);
    const folder = current.folderId ? folders.find((f) => f._id === current.folderId) : undefined;
    const meta = folder ? resolveFolderMetadata(folderLike(folder), foldersById(folders)) : null;
    const rank = args.authority ? authorityRank(args.authority) : current.authorityRank;
    const jurisdiction = normaliseJurisdiction(args.jurisdiction ?? current.jurisdiction);
    if (meta) {
      const violations = validateItemAgainstFolder({ authorityRank: rank, jurisdiction, product: current.product }, meta);
      if (violations.length) throw new Error(violations.join(" "));
    }

    const isAdmin = user?.role === "Admin";
    const approved = !!args.approveImmediately && isAdmin;
    const now = Date.now();
    const newId = await ctx.db.insert("knowledgeItems", {
      firmId,
      folderId: current.folderId,
      title: (args.title ?? current.title).trim(),
      topicKey: current.topicKey,
      summary: args.summary ?? current.summary,
      content: args.content,
      authorityRank: rank,
      authorityLabel: args.authority ?? current.authorityLabel,
      citation: args.citation ?? current.citation,
      sourceUrl: args.sourceUrl ?? current.sourceUrl,
      jurisdiction,
      product: current.product,
      status: approved ? "approved" : "draft",
      version: (current.version ?? 1) + 1,
      supersedesItemId: current._id,
      verifiedAt: approved ? now : undefined,
      verifiedBy: approved ? String(user?._id ?? "") : undefined,
      tags: current.tags,
      sourceType: current.sourceType,
      createdBy: String(user?._id ?? ""),
      createdAt: now,
      updatedAt: now,
    });
    if (approved) {
      await ctx.db.patch(current._id, { status: "archived", updatedAt: now });
      await recomputeFirmConflicts(ctx, firmId);
    }
    return { id: newId, version: (current.version ?? 1) + 1, status: approved ? "approved" : "draft" };
  },
});

export const rollbackKnowledgeItem = mutation({
  args: { itemId: v.id("knowledgeItems"), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const current = await ctx.db.get(args.itemId);
    if (!current) throw new Error("Knowledge item not found.");
    if (current.firmId !== firmId) throw new Error("Forbidden: rollback is limited to this firm's knowledge items.");
    if (!current.supersedesItemId) throw new Error("This is the first version — nothing to roll back to.");
    const previous = await ctx.db.get(current.supersedesItemId);
    if (!previous || previous.firmId !== firmId) throw new Error("Previous version not found.");
    const now = Date.now();
    await ctx.db.patch(current._id, { status: "archived", updatedAt: now });
    await ctx.db.patch(previous._id, { status: "approved", updatedAt: now });
    const conflicts = await recomputeFirmConflicts(ctx, firmId);
    return { rolledBackTo: previous._id, version: previous.version, ...conflicts };
  },
});

export const archiveKnowledgeItem = mutation({
  args: { itemId: v.id("knowledgeItems"), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const item = await ctx.db.get(args.itemId);
    if (!item) throw new Error("Knowledge item not found.");
    if (item.firmId !== firmId) throw new Error("Forbidden: only this firm's knowledge items can be archived here.");
    await ctx.db.patch(args.itemId, { status: "archived", updatedAt: Date.now() });
    return { archived: true };
  },
});

export const recomputeConflicts = mutation({
  args: { userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    return await recomputeFirmConflicts(ctx, firmId);
  },
});

// ─── Retrieval (used by chat, DraftPro and the server pipeline) ───────────

export const getAgentKnowledge = query({
  args: {
    agentKey: v.string(),
    product: v.string(),
    topicHint: v.optional(v.string()),
    authorityFloor: v.optional(v.number()),
    maxItems: v.optional(v.number()),
    userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    const folders = await loadFoldersForFirm(ctx, firmId);
    const byId = new Map(folders.map((f) => [f._id, f]));
    const assigned = await loadAssignedFolderIds(ctx, firmId, args.agentKey);
    const candidates = await loadCandidatesInFolders(ctx, firmId, assigned, byId);
    const firmJurisdictions = await resolveFirmJurisdictions(ctx, firmId);
    const selection = selectKnowledge(candidates, {
      firmJurisdictions,
      product: args.product,
      allowedFolderIds: assigned,
      authorityFloor: args.authorityFloor ?? null,
      maxItems: args.maxItems ?? 12,
    });
    // Topic hint: prefer items whose title/topic overlaps the hint, without
    // dropping the rest (shared pure helper — unit-tested in knowledgeContext).
    const rankedSelection = {
      ...selection,
      selected: rankByTopicHint(selection.selected, args.topicHint),
    };
    return {
      selected: rankedSelection.selected,
      excluded: selection.excluded,
      conflicts: selection.conflicts,
      truncated: selection.truncated,
      rendered: renderKnowledgeContext(rankedSelection),
    };
  },
});

/** Skills-table row → SkillSpec shape for the pure selection functions. */
function rowToSkillSpec(row: any): SkillSpec {
  return {
    skillKey: row.skillKey,
    name: row.name,
    description: row.description,
    activation: {
      triggers: row.activation?.triggers ?? [],
      taskTypes: row.activation?.taskTypes ?? [],
      requiredContext: row.activation?.requiredContext ?? [],
    },
    domain: row.domain,
    jurisdiction: row.jurisdiction,
    product: row.product,
    procedure: row.procedure,
    references: row.referenceFolderKeys ?? [],
    templates: row.templateFolderKeys ?? [],
    tools: row.tools ?? [],
    outputContract: {
      shape: row.outputContract?.shape ?? "",
      qualityProfile: row.outputContract?.qualityProfile ?? null,
      limitations: row.outputContract?.limitations ?? [],
      humanReviewRequired: !!row.outputContract?.humanReviewRequired,
    },
    requires: row.requires ?? [],
    conflictsWith: row.conflictsWith ?? [],
    status: row.status,
    ...(row.visibility ? { visibility: row.visibility as SkillSpec["visibility"] } : {}),
    version: row.version ?? 1,
    changelog: row.changelog ?? "",
  };
}

/**
 * SKILL-DRIVEN ARCHITECTURE — Phase 3: per-turn progressive loading.
 *
 * Catalogue (always present, tiny) is fetched separately via
 * skillDirectory.getSkillCatalogue. THIS query is the per-turn selection:
 * given the PII-stripped last user message (topicHint — the same signal the
 * BRAIN and Rules & Forms channels already use) and the inferred task type,
 * it returns (a) the matched skills' procedure blocks (instruction content,
 * rides inside the agent_instructions envelope) and (b) folder knowledge
 * ranked by the existing selectKnowledge with a folderIds allow-list derived
 * from the matched skills — INTERSECTED with the agent's folder assignments
 * (skills inherit their reference channels from folder assignments; a skill
 * whose folders are not assigned to the agent contributes no knowledge).
 *
 * Degrade-to-plain-chat contract: failures upstream surface as empty results;
 * the chat falls back to today's static knowledge block.
 */
export const getSkillContext = query({
  args: {
    agentKey: v.string(),
    product: v.string(),
    topicHint: v.optional(v.string()),
    taskType: v.optional(v.string()),
    // PHASE 2: caller-supplied task types UNIONED with the server-side
    // inference (never a replacement) — a long client narrative carries an
    // intent the keyword signals cannot see, so the caller may add
    // 'matter_intake' when its own detector says so.
    extraTaskTypes: v.optional(v.array(v.string())),
    contextKeys: v.optional(v.array(v.string())),
    maxItems: v.optional(v.number()),
    maxChars: v.optional(v.number()),
    userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);

    // 1. The registry (system scope) + per-firm disables, in catalogue order.
    const bound = new Set(skillKeysForAgent(args.agentKey));
    if (!bound.size) {
      return { matched: [], rejected: [], procedures: null, references: null, knowledgeItemIds: [], skillVersions: [] };
    }
    const firmOverrides = await ctx.db
      .query("skills")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const disabled = new Set(firmOverrides.filter((s: any) => s.status === "disabled").map((s: any) => s.skillKey));
    const systemSkills = await ctx.db
      .query("skills")
      .withIndex("by_firm", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID))
      .collect();
    const catalogueOrder = new Map(SKILL_CATALOGUE.map((s, i) => [s.skillKey, i]));
    const specs = systemSkills
      .filter((s: any) => bound.has(s.skillKey) && !disabled.has(s.skillKey))
      .map(rowToSkillSpec)
      .sort((a: SkillSpec, b: SkillSpec) => (catalogueOrder.get(a.skillKey) ?? 999) - (catalogueOrder.get(b.skillKey) ?? 999));

    // 2. Pure, deterministic matching (lifecycle gate inside: experimental never loads).
    //    Skills Upgrade Phase 1 (matching engine): the matcher receives the FULL
    //    multi-label task-type set inferred from the same PII-stripped hint — a
    //    legal message routinely carries more than one intent. The single label
    //    stays for explicitly-passed callers; with no hint and no taskType the
    //    effective set is empty, exactly the pre-Phase-1 behaviour.
    const taskType = args.taskType ?? inferTaskTypeFromText(args.topicHint ?? "");
    const inferredTaskTypes = args.topicHint
      ? inferTaskTypesFromText(args.topicHint)
      : (args.taskType ? [args.taskType] : []);
    // UNION, never a replacement: the caller may add a task type the keyword
    // inference missed, but it can never remove one.
    const taskTypes = [...new Set([...inferredTaskTypes, ...(args.extraTaskTypes ?? [])])];
    // Engineering Intelligence gate: internal-visibility skills activate ONLY
    // for Admin callers (the owner). For every ordinary user the matcher
    // rejects them with 'internal_only' before any trigger is even considered,
    // so the meta-skill can never leak into a user's turn.
    const includeInternal = await isAdminUser(ctx, args.userEmail, args.sessionToken);
    const match = matchSkills(specs, {
      product: args.product,
      taskType,
      taskTypes,
      topicHint: args.topicHint,
      contextKeys: args.contextKeys ?? [],
      allowedSkillKeys: [...bound],
      includeInternal,
    });
    if (!match.matched.length) {
      return { matched: [], rejected: match.rejected, procedures: null, references: null, knowledgeItemIds: [], skillVersions: [] };
    }

    // 3. Reference channels: matched skills' folder keys ∩ the agent's assigned folders.
    const folders = await loadFoldersForFirm(ctx, firmId);
    const assigned = new Set(await loadAssignedFolderIds(ctx, firmId, args.agentKey));
    const skillFolderIds = Array.from(
      new Set(
        match.matched
          .flatMap((s) => [...s.references, ...s.templates])
          .map((key) => folders.find((f: any) => f.key === key)?._id)
          .filter((id): id is string => !!id && assigned.has(id)),
      ),
    );

    // 4. Budget-capped selection under the existing authority/jurisdiction rules.
    let references: string | null = null;
    let knowledgeItemIds: string[] = [];
    if (skillFolderIds.length) {
      const byId = new Map(folders.map((f: any) => [f._id, f]));
      const candidates = await loadCandidatesInFolders(ctx, firmId, skillFolderIds, byId);
      const firmJurisdictions = await resolveFirmJurisdictions(ctx, firmId);
      const selection = selectKnowledge(candidates, {
        firmJurisdictions,
        product: args.product,
        allowedFolderIds: skillFolderIds,
        maxItems: args.maxItems ?? 6,
        maxChars: args.maxChars ?? 12000,
      });
      const ranked = rankByTopicHint(selection.selected, args.topicHint);
      references = renderKnowledgeContext({ ...selection, selected: ranked });
      knowledgeItemIds = ranked.map((i: any) => i.id);
    }

    return {
      matched: match.matched.map((s) => ({ skillKey: s.skillKey, name: s.name, version: s.version })),
      rejected: match.rejected,
      procedures: renderSkillProcedures(match.matched),
      references,
      knowledgeItemIds,
      skillVersions: skillVersionsOf(match.matched),
    };
  },
});

export const getKnowledgeDashboard = query({
  args: { userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    const firmItems = await ctx.db
      .query("knowledgeItems")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const folders = await loadFoldersForFirm(ctx, firmId);
    const byStatus = { draft: 0, approved: 0, archived: 0 } as Record<string, number>;
    for (const item of firmItems) byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
    const openConflicts = firmItems.filter((i) => !!i.conflictWithItemId && i.status === "approved").length;
    const byClass: Record<string, number> = {};
    for (const folder of folders) {
      byClass[folder.folderClass] = (byClass[folder.folderClass] ?? 0) + firmItems.filter((i) => i.folderId === folder._id && i.status !== "archived").length;
    }
    return {
      folders: folders.length,
      systemFolders: folders.filter((f) => f.firmId === SYSTEM_FIRM_ID).length,
      itemsByStatus: byStatus,
      itemsByClass: byClass,
      openConflicts,
      weakSources: firmItems.filter((i) => i.status === "approved" && i.authorityRank >= 7).length,
      recentItems: firmItems
        .filter((i) => i.status !== "archived")
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 8)
        .map((i) => ({ id: i._id, title: i.title, status: i.status, authorityRank: i.authorityRank, jurisdiction: i.jurisdiction, version: i.version, conflict: !!i.conflictWithItemId })),
    };
  },
});

// ─── Agent feedback (reuses user_feedback — no duplicate table) ────────────

export const submitAgentFeedback = mutation({
  args: {
    agentId: v.string(),
    message: v.string(),
    rating: v.optional(v.number()),
    category: v.optional(v.string()),
    executionId: v.optional(v.id("agentExecutions")),
    evaluationId: v.optional(v.id("agentEvaluations")),
    idempotencyKey: v.optional(v.string()),
    userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmContext(ctx, args.sessionToken);
    if (args.idempotencyKey) {
      const recent = await ctx.db
        .query("user_feedback")
        .withIndex("by_user_id", (q: any) => q.eq("userId", String(user._id)))
        .order("desc")
        .take(100);
      const dupe = recent.find((f) => f.idempotencyKey === args.idempotencyKey);
      if (dupe) return { id: dupe._id, duplicate: true };
    }
    const id = await ctx.db.insert("user_feedback", {
      firmId,
      userId: String(user._id),
      userName: user.name || "",
      userEmail: user.email || args.userEmail || "",
      type: "agent_feedback",
      title: `Feedback on ${args.agentId}`,
      message: args.message,
      rating: args.rating,
      status: "open",
      source: "agent_system",
      agentId: args.agentId,
      executionId: args.executionId,
      evaluationId: args.evaluationId,
      category: args.category ?? "other",
      idempotencyKey: args.idempotencyKey,
      timestamp: Date.now(),
    });
    return { id, duplicate: false };
  },
});

export const listAgentFeedback = query({
  args: { agentId: v.optional(v.string()), limit: v.optional(v.number()), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    let rows = await ctx.db
      .query("user_feedback")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    if (args.agentId) rows = rows.filter((r) => r.agentId === args.agentId);
    return rows
      .filter((r) => !!r.agentId)
      .filter((r) => !r.deletedAt)
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, args.limit ?? 50);
  },
});

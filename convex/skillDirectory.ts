import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { requireAdmin, isAdminUser } from "./authHelpers";
import { SKILL_CATALOGUE, PRODUCTION_SKILL_STATUSES, type SkillSpec } from "../src/agent-system/skillCatalogue.ts";
import { AGENT_REGISTRY, findAgentSpec } from "../src/agent-system/registry.ts";
import { SYSTEM_FIRM_ID, requireFirmContext } from "./agentSystemShared";

/**
 * Layer 6 — Skill Directory (skill-driven architecture, Phase 2).
 *
 * The registry is seeded from src/agent-system/skillCatalogue.ts (the compiled
 * form of ai/skills/<key>/SKILL.md, drift-pinned by the Node test suite) —
 * the exact pattern convex/agentDirectory.ts uses for AGENT_REGISTRY. Seeding
 * is idempotent and admin-only. Firms may disable a skill for their own
 * tenant (an override row scoped to the firm); they cannot edit the global
 * registry.
 *
 * Phase 2 exit criterion: registered, versioned, lifecycle-statused — this
 * module is not consumed by chat or drafting yet (Phase 3 wires that).
 */

/** The seed row for a SkillSpec — folder keys stay keys; ids resolve at selection time. */
function skillRow(spec: SkillSpec, now: number) {
  return {
    name: spec.name,
    description: spec.description,
    domain: spec.domain,
    jurisdiction: spec.jurisdiction,
    product: spec.product,
    activation: {
      triggers: [...spec.activation.triggers],
      taskTypes: [...spec.activation.taskTypes],
      requiredContext: [...(spec.activation.requiredContext ?? [])],
    },
    procedure: spec.procedure,
    referenceFolderKeys: [...spec.references],
    templateFolderKeys: [...spec.templates],
    tools: [...spec.tools],
    outputContract: {
      shape: spec.outputContract.shape,
      qualityProfile: spec.outputContract.qualityProfile ?? null,
      limitations: [...spec.outputContract.limitations],
      humanReviewRequired: spec.outputContract.humanReviewRequired,
    },
    requires: spec.requires ? [...spec.requires] : undefined,
    conflictsWith: spec.conflictsWith ? [...spec.conflictsWith] : undefined,
    status: spec.status,
    visibility: spec.visibility,
    version: spec.version,
    changelog: spec.changelog,
    updatedAt: now,
  };
}

export const seedSkillDirectory = mutation({
  args: { userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const now = Date.now();
    let skillsUpserted = 0;
    for (const spec of SKILL_CATALOGUE) {
      const existing = await ctx.db
        .query("skills")
        .withIndex("by_skillKey", (q: any) => q.eq("skillKey", spec.skillKey))
        .filter((q: any) => q.eq(q.field("firmId"), SYSTEM_FIRM_ID))
        .first();
      const row = skillRow(spec, now);
      if (existing) {
        await ctx.db.patch(existing._id, row);
      } else {
        await ctx.db.insert("skills", { ...row, firmId: SYSTEM_FIRM_ID, skillKey: spec.skillKey, createdAt: now });
      }
      skillsUpserted++;
    }
    // Retire registry rows whose skill was removed from the in-repo catalogue
    // (idempotency includes removals — the directory can never drift).
    const systemRows = await ctx.db
      .query("skills")
      .withIndex("by_firm", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID))
      .collect();
    const liveKeys = new Set(SKILL_CATALOGUE.map((s) => s.skillKey));
    let skillsRetired = 0;
    for (const row of systemRows) {
      if (!liveKeys.has(row.skillKey) && row.status !== "deprecated") {
        await ctx.db.patch(row._id, { status: "deprecated", updatedAt: now });
        skillsRetired++;
      }
    }
    return { skillsUpserted, skillsRetired };
  },
});

/** Skill keys an agent may activate — from the in-repo agent registry bindings (least privilege). */
export function skillKeysForAgent(agentKey: string): string[] {
  return [...(findAgentSpec(agentKey)?.skills ?? [])];
}

export const listSkills = query({
  args: { userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    // Engineering Intelligence gate: internal-visibility skills are BACK-END
    // only — Admins (the owner) see them here with full configuration;
    // ordinary firm users never see the rows at all, not even their metadata.
    const admin = await isAdminUser(ctx, args.userEmail, args.sessionToken);
    const systemSkills = (await ctx.db
      .query("skills")
      .withIndex("by_firm", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID))
      .collect()).filter((s: any) => admin || s.visibility !== "internal");
    const firmOverrides = await ctx.db
      .query("skills")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const overrideByKey = new Map(firmOverrides.map((s) => [s.skillKey, s]));
    // Catalogue order is the deterministic selection order — keep it.
    const order = new Map(SKILL_CATALOGUE.map((s, i) => [s.skillKey, i]));
    return systemSkills
      .map((skill) => {
        const override = overrideByKey.get(skill.skillKey);
        return {
          ...skill,
          firmStatus: override?.status ?? "active",
          firmOverride: !!override,
          lifecycleStatus: skill.status,
          agents: AGENT_REGISTRY.filter((a) => (a.skills ?? []).includes(skill.skillKey)).map((a) => a.agentKey),
        };
      })
      .sort((a, b) => (order.get(a.skillKey) ?? 999) - (order.get(b.skillKey) ?? 999));
  },
});

export const getSkill = query({
  args: { skillKey: v.string(), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireFirmContext(ctx, args.sessionToken);
    const row = await ctx.db
      .query("skills")
      .withIndex("by_skillKey", (q: any) => q.eq("skillKey", args.skillKey))
      .filter((q: any) => q.eq(q.field("firmId"), SYSTEM_FIRM_ID))
      .first();
    // Internal-visibility skills are back-end only: not served here for any
    // ordinary caller (the owner reads them via listSkills in the admin panel).
    if (row && (row as any).visibility === "internal") return null;
    return row;
  },
});

/**
 * Skill usage evidence — built on the records the architecture ALREADY writes
 * (no second telemetry subsystem):
 *   • `aloaMessages.metadata.skills` — which skills were active on each chat
 *     turn (written by AloaChat's per-turn skill selection).
 *   • `agentExecutions.skillVersions` — which skills an execution recorded
 *     (accepted by startExecution/completeExecution).
 *   • `agentEvaluations` — deterministic QC results joined through the
 *     execution's evaluationId.
 *
 * Three different measurements are deliberately kept apart:
 *   invocations  = the skill actually ran (a turn used it);
 *   executions   = recorded runs, split completed vs failed — a failed run is
 *                  never presented as a success;
 *   evaluation   = only real QC/evaluation results, with no result reported
 *                  when none exists. A registered, enabled or frequently-run
 *                  skill is NOT thereby "accurate".
 *
 * Additive read model: nothing is written here, so existing behaviour is
 * unchanged. Rows that never recorded skills simply report no usage.
 */
export const getSkillUsage = query({
  args: {
    windowDays: v.optional(v.number()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    const windowDays = Math.min(365, Math.max(1, Math.round(args.windowDays ?? 30)));
    const since = Date.now() - windowDays * 24 * 60 * 60 * 1000;

    type Acc = {
      invocations: number;
      lastUsedAt: number | null;
      executions: number;
      completed: number;
      failed: number;
      evaluations: number;
      scoreTotal: number;
      passed: number;
    };
    const acc = new Map<string, Acc>();
    const slot = (skillKey: string): Acc => {
      let a = acc.get(skillKey);
      if (!a) {
        a = { invocations: 0, lastUsedAt: null, executions: 0, completed: 0, failed: 0, evaluations: 0, scoreTotal: 0, passed: 0 };
        acc.set(skillKey, a);
      }
      return a;
    };

    // ── Source 1: chat turns that recorded skills ─────────────────────
    let turnsWithSkills = 0;
    const messages = await ctx.db
      .query("aloaMessages")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    for (const message of messages) {
      const skills = (message as any).metadata?.skills;
      if (!Array.isArray(skills) || skills.length === 0) continue;
      if ((message as any).createdAt < since) continue;
      turnsWithSkills++;
      for (const s of skills) {
        const key = typeof s?.skillKey === "string" ? s.skillKey : null;
        if (!key) continue;
        const a = slot(key);
        a.invocations++;
        const at = (message as any).createdAt;
        if (typeof at === "number" && (a.lastUsedAt === null || at > a.lastUsedAt)) a.lastUsedAt = at;
      }
    }

    // ── Source 2: executions that recorded skills ────────────────────
    const evaluations = await ctx.db
      .query("agentEvaluations")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const evaluationById = new Map(evaluations.map((e: any) => [String(e.executionId), e]));

    let executionsWithSkills = 0;
    const executions = await ctx.db
      .query("agentExecutions")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    for (const execution of executions) {
      const skills = (execution as any).skillVersions;
      if (!Array.isArray(skills) || skills.length === 0) continue;
      if ((execution as any).startedAt < since) continue;
      executionsWithSkills++;
      const evaluation = (execution as any).evaluationId
        ? evaluationById.get(String((execution as any).evaluationId))
        : undefined;
      for (const s of skills) {
        const key = typeof s?.skillKey === "string" ? s.skillKey : null;
        if (!key) continue;
        const a = slot(key);
        a.executions++;
        if (execution.status === "completed") a.completed++;
        if (execution.status === "failed") a.failed++;
        if (evaluation) {
          a.evaluations++;
          a.scoreTotal += evaluation.score;
          if (evaluation.passed) a.passed++;
        }
      }
    }

    return {
      windowDays,
      totals: { turnsWithSkills, executionsWithSkills },
      skills: [...acc.entries()]
        .map(([skillKey, a]) => ({
          skillKey,
          invocations: a.invocations,
          lastUsedAt: a.lastUsedAt,
          executions: { total: a.executions, completed: a.completed, failed: a.failed },
          evaluation: {
            count: a.evaluations,
            avgScore: a.evaluations ? Math.round(a.scoreTotal / a.evaluations) : null,
            passRate: a.evaluations ? Math.round((a.passed / a.evaluations) * 100) : null,
          },
        }))
        .sort((a, b) => b.invocations - a.invocations || (b.executions.total - a.executions.total)),
    };
  },
});

/**
 * The always-present, tiny chat catalogue: key, name, one-line description,
 * activation triggers, version — filtered to the production lifecycle
 * (tested/approved), the product, the agent's bindings, and the firm's
 * per-firm enable/disable override. Rendered by renderSkillCatalogueBlock
 * (Phase 3). Empty result = skills not seeded (or none applicable) → chat
 * degrades to today's behaviour.
 */
export const getSkillCatalogue = query({
  args: {
    agentKey: v.string(),
    product: v.string(),
    userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    const bound = new Set(skillKeysForAgent(args.agentKey));
    if (!bound.size) return [];
    const firmOverrides = await ctx.db
      .query("skills")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const disabled = new Set(firmOverrides.filter((s) => s.status === "disabled").map((s) => s.skillKey));
    const systemSkills = await ctx.db
      .query("skills")
      .withIndex("by_firm", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID))
      .collect();
    const order = new Map(SKILL_CATALOGUE.map((s, i) => [s.skillKey, i]));
    return systemSkills
      .filter((s) => bound.has(s.skillKey))
      .filter((s) => !disabled.has(s.skillKey))
      .filter((s) => (PRODUCTION_SKILL_STATUSES as readonly string[]).includes(s.status))
      // Engineering Intelligence gate: internal-visibility skills are back-end
      // only — they never appear in the user-facing chat catalogue, for ANY
      // caller (the owner inspects them via listSkills in the admin panel).
      .filter((s) => (s as any).visibility !== "internal")
      .filter((s) => s.product === "all" || s.product === args.product)
      .map((s) => ({
        skillKey: s.skillKey,
        name: s.name,
        description: s.description,
        activation: {
          triggers: (s.activation as any)?.triggers ?? [],
          taskTypes: (s.activation as any)?.taskTypes ?? [],
        },
        status: s.status as "tested" | "approved",
        version: s.version,
      }))
      .sort((a, b) => (order.get(a.skillKey) ?? 999) - (order.get(b.skillKey) ?? 999));
  },
});

export const setSkillStatusForFirm = mutation({
  args: { skillKey: v.string(), status: v.union(v.literal("active"), v.literal("disabled")), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const system = await ctx.db
      .query("skills")
      .withIndex("by_skillKey", (q: any) => q.eq("skillKey", args.skillKey))
      .filter((q: any) => q.eq(q.field("firmId"), SYSTEM_FIRM_ID))
      .first();
    if (!system) throw new Error(`Unknown skill "${args.skillKey}"`);
    const existing = await ctx.db
      .query("skills")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .filter((q: any) => q.eq(q.field("skillKey"), args.skillKey))
      .first();
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, { status: args.status, updatedAt: now });
      return existing._id;
    }
    return await ctx.db.insert("skills", {
      firmId,
      skillKey: system.skillKey,
      name: system.name,
      description: system.description,
      domain: system.domain,
      jurisdiction: system.jurisdiction,
      product: system.product,
      activation: system.activation,
      procedure: system.procedure,
      referenceFolderKeys: system.referenceFolderKeys,
      templateFolderKeys: system.templateFolderKeys,
      tools: system.tools,
      outputContract: system.outputContract,
      status: args.status,
      version: system.version,
      changelog: system.changelog,
      createdAt: now,
      updatedAt: now,
    });
  },
});

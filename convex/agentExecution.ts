import { query, mutation, action } from "./_generated/server";
import { v } from "convex/values";
import { api } from "./_generated/api";
import { requireFirmContext, loadAssignedFolderIds, loadCandidatesInFolders, loadFoldersForFirm, resolveFirmJurisdictions } from "./agentSystemShared";
import { runDraftingPipeline as executePipeline, type DraftTask, type StageRecord } from "../src/agent-system/draftingPipeline.ts";
import { evaluateDraft } from "../src/agent-system/qualityReview.ts";
import { DRAFT_QUALITY_BAR, getAloaProtocol } from "../src/constants/aloaPrompts";
import { buildJurisdictionContextBlock } from "../src/utils/jurisdictionConfig";
import { normaliseJurisdiction } from "../src/agent-system/authority.ts";

/**
 * Layer 3 — Execution Engine.
 *
 * `runDraftingPipeline` (action) is the server-side entry point: it hydrates
 * the context from the firm's knowledge folders, runs the shared 7-stage
 * pipeline, generates through the EXISTING Gemini proxy (convex/ai.ts — the
 * same key resolution and request path the rest of the app uses), evaluates
 * the draft and persists an execution + evaluation. Clients that generate
 * locally (DraftPro / streamDraft) use the mutations below to record their
 * own runs so every execution lands in the same ledger.
 */

const PIPELINE_MODEL = "gemini-2.5-flash";

async function buildProtocolForTask(ctx: any, firmId: string, task: DraftTask): Promise<string> {
  let firm: any = null;
  try {
    firm = await ctx.db.get(firmId);
  } catch (_e) {
    firm = null;
  }
  const isProperty = task.product === "atrium";
  const signerContext = task.signer?.name || task.signer?.title
    ? { signerName: task.signer?.name || "[SIGNER NAME]", signerTitle: task.signer?.title || "[SIGNER TITLE]", userRole: task.signer?.title || "" }
    : null;
  const protocol = getAloaProtocol(task.product === "komplete", signerContext, isProperty ? "property" : task.product);
  const jurisdictionBlock = buildJurisdictionContextBlock(firm?.defaultStateOfPractice ?? null, {
    secondaryStates: firm?.statesOfPractice,
    practiceAreas: firm?.practiceProfile?.practiceAreas || firm?.firmSpecialties,
    focusAreas: firm?.practiceProfile?.focusAreas,
    isPropertyContext: isProperty,
  });
  return `${protocol}\n\n${DRAFT_QUALITY_BAR}\n\n${jurisdictionBlock}`;
}

export const runDraftingPipeline = action({
  args: {
    task: v.any(),
    agentKey: v.optional(v.string()),
    matterId: v.optional(v.id("matters")),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmContext(ctx, args.userEmail);
    const task = args.task as DraftTask;
    const agentKey = args.agentKey ?? "drafting";

    // Matter facts are reference data; only this firm's matter may be read.
    if (args.matterId) {
      const matter = await ctx.db.get(args.matterId);
      if (!matter || matter.firmId !== firmId) throw new Error("Matter not found in this firm.");
      const facts = [
        `Title: ${matter.title || ""}`,
        `Type: ${matter.type || ""}${matter.subCategory ? ` / ${matter.subCategory}` : ""}`,
        `Court: ${matter.court || ""}${matter.judicialDivision ? ` (${matter.judicialDivision})` : ""}`,
        `Suit number: ${matter.suitNumber || ""}`,
        `Status: ${matter.status || ""}`,
        Array.isArray(matter.parties) && matter.parties.length ? `Parties: ${JSON.stringify(matter.parties)}` : "",
      ].filter(Boolean);
      task.matterContext = [task.matterContext, ...facts].filter(Boolean).join("\n");
      if (matter.court && !task.jurisdictionHint) task.jurisdictionHint = matter.judicialDivision || matter.court;
    }

    task.firmJurisdictions = await resolveFirmJurisdictions(ctx, firmId);
    if (task.jurisdictionHint && normaliseJurisdiction(task.jurisdictionHint) === "NG" && task.jurisdictionHint.length > 3) {
      // A free-text court/division hint that is not a state name adds no jurisdiction — leave it to the firm default.
      task.jurisdictionHint = null;
    }

    const folders = await loadFoldersForFirm(ctx, firmId);
    const byId = new Map(folders.map((f) => [f._id, f]));
    const assigned = await loadAssignedFolderIds(ctx, firmId, agentKey);
    const candidates = await loadCandidatesInFolders(ctx, firmId, assigned, byId);
    const protocol = await buildProtocolForTask(ctx, firmId, task);

    const startedAt = Date.now();
    const executionId = await ctx.db.insert("agentExecutions", {
      firmId,
      agentKey,
      userId: String(user._id),
      executionType: "drafting_pipeline",
      status: "running",
      documentCategory: task.documentCategory ?? undefined,
      model: PIPELINE_MODEL,
      input: { instructions: task.instructions, product: task.product, signer: task.signer ?? null },
      stages: [],
      matterId: args.matterId,
      startedAt,
    });

    const stages: StageRecord[] = [];
    const result = await executePipeline(task, {
      buildProtocol: () => protocol,
      retrieveKnowledgeCandidates: () => candidates,
      allowedFolderIds: assigned,
      generate: async (_hydrated, systemInstruction, userPrompt) => {
        const response: any = await ctx.runAction(api.ai.generateContent, {
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          systemInstruction: { parts: [{ text: systemInstruction }] },
          modelName: PIPELINE_MODEL,
          generationConfig: { temperature: 0.2, responseMimeType: "text/plain" },
        });
        const text = (response?.candidates?.[0]?.content?.parts || [])
          .map((p: any) => p.text || "")
          .join("")
          .trim();
        if (!text) throw new Error(response?.error?.message || "The model returned an empty draft.");
        return { html: text, model: PIPELINE_MODEL };
      },
      onStage: (record) => {
        stages.push(record);
      },
    });

    let evaluationId: string | undefined;
    if (result.evaluation) {
      evaluationId = await ctx.db.insert("agentEvaluations", {
        firmId,
        executionId,
        agentKey,
        documentCategory: result.evaluation.category,
        profileVersion: result.evaluation.profileVersion,
        score: result.evaluation.score,
        passed: result.evaluation.passed,
        findings: result.evaluation.findings,
        reviewer: "deterministic",
        createdAt: Date.now(),
      });
    }

    await ctx.db.patch(executionId, {
      status: result.status,
      documentCategory: result.classification?.category ?? task.documentCategory ?? undefined,
      stages,
      output: result.draft ?? undefined,
      knowledgeItemIds: result.knowledge?.selected.map((i) => i.id as any) ?? [],
      evaluationId,
      errorMessage: result.error,
      finishedAt: Date.now(),
    });

    const { hydrated: _hydrated, ...lean } = result;
    return { executionId, evaluationId, ...lean };
  },
});

// ─── Ledger for client-run executions (DraftPro / streamDraft) ─────────────

export const startExecution = mutation({
  args: {
    agentKey: v.string(),
    executionType: v.optional(v.string()),
    documentCategory: v.optional(v.string()),
    model: v.optional(v.string()),
    input: v.optional(v.any()),
    matterId: v.optional(v.id("matters")),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmContext(ctx, args.userEmail);
    return await ctx.db.insert("agentExecutions", {
      firmId,
      agentKey: args.agentKey,
      userId: String(user._id),
      executionType: args.executionType ?? "drafting_pipeline",
      status: "running",
      documentCategory: args.documentCategory,
      model: args.model,
      input: args.input,
      stages: [],
      matterId: args.matterId,
      startedAt: Date.now(),
    });
  },
});

export const completeExecution = mutation({
  args: {
    executionId: v.id("agentExecutions"),
    status: v.string(),
    stages: v.optional(v.array(v.any())),
    output: v.optional(v.any()),
    documentCategory: v.optional(v.string()),
    model: v.optional(v.string()),
    knowledgeItemIds: v.optional(v.array(v.id("knowledgeItems"))),
    evaluation: v.optional(v.any()),
    errorMessage: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.userEmail);
    const execution = await ctx.db.get(args.executionId);
    if (!execution || execution.firmId !== firmId) throw new Error("Execution not found in this firm.");
    let evaluationId: string | undefined;
    if (args.evaluation) {
      const e = args.evaluation;
      evaluationId = await ctx.db.insert("agentEvaluations", {
        firmId,
        executionId: args.executionId,
        agentKey: execution.agentKey,
        documentCategory: e.category,
        profileVersion: e.profileVersion,
        score: e.score,
        passed: e.passed,
        findings: e.findings ?? [],
        reviewer: "deterministic",
        createdAt: Date.now(),
      });
    }
    await ctx.db.patch(args.executionId, {
      status: args.status,
      stages: args.stages ?? execution.stages,
      output: args.output ?? execution.output,
      documentCategory: args.documentCategory ?? execution.documentCategory,
      model: args.model ?? execution.model,
      knowledgeItemIds: args.knowledgeItemIds ?? execution.knowledgeItemIds,
      evaluationId,
      errorMessage: args.errorMessage,
      finishedAt: Date.now(),
    });
    return { executionId: args.executionId, evaluationId };
  },
});

export const failExecution = mutation({
  args: { executionId: v.id("agentExecutions"), errorMessage: v.string(), stages: v.optional(v.array(v.any())), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.userEmail);
    const execution = await ctx.db.get(args.executionId);
    if (!execution || execution.firmId !== firmId) throw new Error("Execution not found in this firm.");
    await ctx.db.patch(args.executionId, { status: "failed", errorMessage: args.errorMessage, stages: args.stages ?? execution.stages, finishedAt: Date.now() });
    return { executionId: args.executionId };
  },
});

export const listExecutions = query({
  args: { agentKey: v.optional(v.string()), status: v.optional(v.string()), limit: v.optional(v.number()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.userEmail);
    let rows = await ctx.db
      .query("agentExecutions")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    if (args.agentKey) rows = rows.filter((r) => r.agentKey === args.agentKey);
    if (args.status) rows = rows.filter((r) => r.status === args.status);
    return rows.sort((a, b) => b.startedAt - a.startedAt).slice(0, args.limit ?? 50);
  },
});

export const getExecution = query({
  args: { executionId: v.id("agentExecutions"), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.userEmail);
    const execution = await ctx.db.get(args.executionId);
    if (!execution || execution.firmId !== firmId) return null;
    const evaluation = execution.evaluationId ? await ctx.db.get(execution.evaluationId) : null;
    return { execution, evaluation };
  },
});

/** Re-run the deterministic QC on a stored output (regression testing after an improvement). */
export const evaluateExecutionOutput = mutation({
  args: { executionId: v.id("agentExecutions"), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.userEmail);
    const execution = await ctx.db.get(args.executionId);
    if (!execution || execution.firmId !== firmId) throw new Error("Execution not found in this firm.");
    const html = typeof execution.output === "string" ? execution.output : "";
    const category = (execution.documentCategory || "court_process") as any;
    const subType = (execution.input as any)?.courtProcessSubType;
    const evaluation = evaluateDraft(html, category, subType);
    const evaluationId = await ctx.db.insert("agentEvaluations", {
      firmId,
      executionId: args.executionId,
      agentKey: execution.agentKey,
      documentCategory: evaluation.category,
      profileVersion: evaluation.profileVersion,
      score: evaluation.score,
      passed: evaluation.passed,
      findings: evaluation.findings,
      reviewer: "regression",
      createdAt: Date.now(),
    });
    return { evaluationId, score: evaluation.score, passed: evaluation.passed };
  },
});

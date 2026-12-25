import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { requireAdmin } from "./authHelpers";
import { SYSTEM_FIRM_ID, requireFirmContext } from "./agentSystemShared";
import { evaluateDraft } from "../src/agent-system/qualityReview.ts";

/**
 * Layer 5 — Continuous Improvement.
 *
 * Workflow: proposed → under_review → approved | rejected ; approved →
 * superseded (when a newer proposal replaces it). Approval of a proposal that
 * targets a knowledge item creates a new approved version of that item and
 * runs a regression check: every recent execution of the agent is
 * re-evaluated with the current QC profile and compared with its stored
 * score, so an improvement that lowers quality is visible immediately.
 *
 * Institutional learning never leaves the firm: proposals, evidence and
 * regression results are firm-scoped rows.
 */

export const PROPOSAL_STATUSES = ["proposed", "under_review", "approved", "rejected", "superseded"] as const;

export const createProposal = mutation({
  args: {
    title: v.string(),
    problem: v.string(),
    proposal: v.string(),
    agentKey: v.optional(v.string()),
    targetItemId: v.optional(v.id("knowledgeItems")),
    proposedContent: v.optional(v.string()),
    evidence: v.optional(v.any()),
    supersedesProposalId: v.optional(v.id("improvementProposals")),
    userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmContext(ctx, args.sessionToken);
    if (args.targetItemId) {
      const item = await ctx.db.get(args.targetItemId);
      if (!item || item.firmId !== firmId) throw new Error("Target knowledge item not found in this firm.");
    }
    const now = Date.now();
    const id = await ctx.db.insert("improvementProposals", {
      firmId,
      agentKey: args.agentKey,
      title: args.title.trim(),
      problem: args.problem,
      proposal: args.proposal,
      evidence: { ...(args.evidence ?? {}), proposedContent: args.proposedContent ?? null },
      status: "proposed",
      targetItemId: args.targetItemId,
      supersedesProposalId: args.supersedesProposalId,
      createdBy: String(user._id),
      createdAt: now,
      updatedAt: now,
    });
    return { id };
  },
});

export const listProposals = query({
  args: { status: v.optional(v.string()), agentKey: v.optional(v.string()), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    let rows = await ctx.db
      .query("improvementProposals")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    if (args.status) rows = rows.filter((r) => r.status === args.status);
    if (args.agentKey) rows = rows.filter((r) => r.agentKey === args.agentKey);
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  },
});

export const startReview = mutation({
  args: { proposalId: v.id("improvementProposals"), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    const proposal = await ctx.db.get(args.proposalId);
    if (!proposal || proposal.firmId !== firmId) throw new Error("Proposal not found in this firm.");
    if (proposal.status !== "proposed") throw new Error(`Only proposals in status "proposed" can enter review (current: ${proposal.status}).`);
    await ctx.db.patch(args.proposalId, { status: "under_review", updatedAt: Date.now() });
    return { status: "under_review" };
  },
});

export const rejectProposal = mutation({
  args: { proposalId: v.id("improvementProposals"), reviewNote: v.optional(v.string()), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const proposal = await ctx.db.get(args.proposalId);
    if (!proposal || proposal.firmId !== firmId) throw new Error("Proposal not found in this firm.");
    if (!["proposed", "under_review"].includes(proposal.status)) throw new Error(`Cannot reject a proposal in status ${proposal.status}.`);
    await ctx.db.patch(args.proposalId, { status: "rejected", reviewedBy: String(user._id), reviewedAt: Date.now(), reviewNote: args.reviewNote, updatedAt: Date.now() });
    return { status: "rejected" };
  },
});

export const approveProposal = mutation({
  args: { proposalId: v.id("improvementProposals"), reviewNote: v.optional(v.string()), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireAdmin(ctx, args.userEmail, args.sessionToken);
    const proposal = await ctx.db.get(args.proposalId);
    if (!proposal || proposal.firmId !== firmId) throw new Error("Proposal not found in this firm.");
    if (!["proposed", "under_review"].includes(proposal.status)) throw new Error(`Cannot approve a proposal in status ${proposal.status}.`);
    const now = Date.now();

    // 1. Apply to the targeted knowledge item: new approved version, old one archived.
    let appliedItemVersion: number | undefined;
    if (proposal.targetItemId) {
      const target = await ctx.db.get(proposal.targetItemId);
      if (target && target.firmId === firmId) {
        const proposedContent = (proposal.evidence as any)?.proposedContent;
        const newId = await ctx.db.insert("knowledgeItems", {
          firmId,
          folderId: target.folderId,
          title: target.title,
          topicKey: target.topicKey,
          summary: target.summary,
          content: typeof proposedContent === "string" && proposedContent.trim() ? proposedContent : target.content,
          authorityRank: target.authorityRank,
          authorityLabel: target.authorityLabel,
          citation: target.citation,
          sourceUrl: target.sourceUrl,
          jurisdiction: target.jurisdiction,
          product: target.product,
          status: "approved",
          version: (target.version ?? 1) + 1,
          supersedesItemId: target._id,
          verifiedAt: now,
          verifiedBy: String(user._id),
          tags: target.tags,
          sourceType: target.sourceType,
          createdBy: String(user._id),
          createdAt: now,
          updatedAt: now,
        });
        await ctx.db.patch(target._id, { status: "archived", updatedAt: now });
        appliedItemVersion = (target.version ?? 1) + 1;
        // Keep the proposal pointing at the live version.
        await ctx.db.patch(args.proposalId, { targetItemId: newId });
      }
    }

    // 2. Regression check — re-evaluate recent executions of the agent.
    const regressions: { executionId: string; before: number; after: number }[] = [];
    let before = 0;
    let after = 0;
    let ran = false;
    if (proposal.agentKey) {
      const executions = await ctx.db
        .query("agentExecutions")
        .withIndex("by_firm_agent", (q: any) => q.eq("firmId", firmId).eq("agentKey", proposal.agentKey as string))
        .filter((q: any) => q.eq(q.field("status"), "completed"))
        .collect();
      const recent = executions.sort((a, b) => b.startedAt - a.startedAt).slice(0, 20);
      let beforeSum = 0;
      let afterSum = 0;
      let count = 0;
      for (const execution of recent) {
        const stored = execution.evaluationId ? await ctx.db.get(execution.evaluationId) : null;
        if (!stored) continue;
        const html = typeof execution.output === "string" ? execution.output : "";
        const fresh = evaluateDraft(html, stored.documentCategory as any, (execution.input as any)?.courtProcessSubType);
        count += 1;
        beforeSum += stored.score;
        afterSum += fresh.score;
        if (fresh.score < stored.score) regressions.push({ executionId: execution._id, before: stored.score, after: fresh.score });
      }
      ran = count > 0;
      before = count ? Math.round(beforeSum / count) : 0;
      after = count ? Math.round(afterSum / count) : 0;
    }

    // 3. Supersede the proposal this one replaces.
    if (proposal.supersedesProposalId) {
      const previous = await ctx.db.get(proposal.supersedesProposalId);
      if (previous && previous.firmId === firmId && previous.status === "approved") {
        await ctx.db.patch(previous._id, { status: "superseded", updatedAt: now });
      }
    }

    await ctx.db.patch(args.proposalId, {
      status: "approved",
      reviewedBy: String(user._id),
      reviewedAt: now,
      reviewNote: args.reviewNote,
      appliedItemVersion,
      regressionResult: { ran, before, after, regressions, checkedAt: now },
      updatedAt: now,
    });
    return { status: "approved", appliedItemVersion, regression: { ran, before, after, regressions: regressions.length } };
  },
});

export const getDashboard = query({
  args: { userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    const since = Date.now() - 30 * 24 * 60 * 60 * 1000;

    const systemAgents = await ctx.db
      .query("agentDirectory")
      .withIndex("by_firm", (q: any) => q.eq("firmId", SYSTEM_FIRM_ID))
      .collect();
    const overrides = await ctx.db
      .query("agentDirectory")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const disabled = new Set(overrides.filter((o) => o.status === "disabled").map((o) => o.agentKey));

    const folders = await ctx.db
      .query("knowledgeFolders")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const items = await ctx.db
      .query("knowledgeItems")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const openConflicts = items.filter((i) => i.status === "approved" && !!i.conflictWithItemId).length;

    const executions = await ctx.db
      .query("agentExecutions")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const recentExecutions = executions.filter((e) => e.startedAt >= since);
    const byStatus: Record<string, number> = {};
    for (const e of recentExecutions) byStatus[e.status] = (byStatus[e.status] ?? 0) + 1;

    const evaluations = await ctx.db
      .query("agentEvaluations")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const recentEvaluations = evaluations.filter((e) => e.createdAt >= since);
    const avgScore = recentEvaluations.length ? Math.round(recentEvaluations.reduce((s, e) => s + e.score, 0) / recentEvaluations.length) : null;
    const passRate = recentEvaluations.length ? Math.round((recentEvaluations.filter((e) => e.passed).length / recentEvaluations.length) * 100) : null;

    const proposals = await ctx.db
      .query("improvementProposals")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    const proposalsByStatus: Record<string, number> = {};
    for (const p of proposals) proposalsByStatus[p.status] = (proposalsByStatus[p.status] ?? 0) + 1;

    const feedback = (await ctx.db
      .query("user_feedback")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect()).filter((f: any) => !!f.agentId);
    const feedbackByCategory: Record<string, number> = {};
    for (const f of feedback) {
      const key = f.category ?? "other";
      feedbackByCategory[key] = (feedbackByCategory[key] ?? 0) + 1;
    }

    return {
      agents: { total: systemAgents.length, disabled: disabled.size, firmOverrides: overrides.length },
      folders: { firm: folders.length, system: 0 },
      knowledge: {
        total: items.filter((i) => i.status !== "archived").length,
        approved: items.filter((i) => i.status === "approved").length,
        draft: items.filter((i) => i.status === "draft").length,
        openConflicts,
        weakSources: items.filter((i) => i.status === "approved" && i.authorityRank >= 7).length,
      },
      executions: { last30Days: recentExecutions.length, byStatus },
      quality: { evaluations30Days: recentEvaluations.length, avgScore, passRate },
      proposals: proposalsByStatus,
      feedback: feedbackByCategory,
    };
  },
});

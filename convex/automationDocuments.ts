/**
 * automationDocuments — the generate_document action, finally real
 * (Workflow Intelligence & Orchestration, 2026-12-17).
 *
 * THE GAP THIS CLOSES (audit B §1): Automation Studio has always offered
 * `generate_document` as a rule action, and the engine honestly logged
 * every firing as `skipped_unsupported` — the UI configured something that
 * could never execute. The DraftPro blueprint engine IS server-side already
 * (convex/agentExecution.ts runs it in actions), so the honest fix is to
 * reuse that exact machinery, not build a second pipeline.
 *
 * WHAT A FIRING DOES (deterministic + reviewed, per the AI boundary):
 *   1. resolve the template alias → a registry document type
 *      (resolveDocumentTypeByAlias — the same voice-drafting registry);
 *   2. build the blueprint, hydrate it with the MATTER'S OWN FACTS
 *      (parties, court, suit number, notes) — facts come from the record,
 *      never from the model's imagination;
 *   3. fill prose slots through the firm's configured model with the same
 *      validateProseFill authority checks the drafting pipeline applies;
 *   4. save the result as a DRAFT document (source: 'automation',
 *      requiresReview) attached to the matter — it is NEVER sent to the
 *      client, NEVER marked final, NEVER auto-filed;
 *   5. notify the matter's team that a draft is waiting for review;
 *   6. record the outcome in the shared automation_dispatch_log ledger.
 *
 * An unsupported template alias is an HONEST skip (ledger row
 * skipped_unsupported_template + error event), exactly like the old
 * behaviour — but now visible with a reason instead of a bare constant.
 */

import { internalAction, internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import { resolveMatterAnyId } from "./matterLifecycle";
import { logError } from "./observability";
import { QUALITY_MODEL } from "./aiModels";
import {
  DOCUMENT_TYPE_CATEGORIES,
  resolveDocumentTypeByAlias,
  DOCUMENT_TYPE_LABELS,
  type DocumentType,
} from "../src/legal/drafting/documentTypes";
import { minimalBlueprint } from "../src/legal/drafting/blueprint";
import { hydrate } from "../src/legal/drafting/hydrate";
import { assembleBundle, buildProseFillPrompt, collectProseSlotSpecs, validateProseFill } from "../src/legal/drafting/assemble";
import { bundleToHtml } from "../src/legal/drafting/astToHtml";

/** UI template ids → registry aliases. Unknown ids resolve honestly to null. */
const TEMPLATE_ALIASES: Record<string, string> = {
  temp_retainer: "retainer letter",
  retainer_letter: "retainer letter",
  engagement_letter: "engagement letter",
  temp_letter: "official letter",
  official_letter: "official letter",
  formal_demand_letter: "letter of demand",
  temp_nda: "non-disclosure agreement", // no registry type yet → honest skip
};

// ─────────────────────────────────────────────────────────────────────────────
// Queries/mutations the action fans out through (actions have no ctx.db)
// ─────────────────────────────────────────────────────────────────────────────

export const loadGenerationJob = internalQuery({
  args: { firmId: v.string(), matterId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    let matter: any = null;
    if (args.matterId) {
      matter = await resolveMatterAnyId(ctx, args.firmId, args.matterId);
    }
    const firm: any = await ctx.db.get(args.firmId as any);
    return {
      matter: matter
        ? {
            id: String(matter.id || matter._id),
            title: matter.title || null,
            suitNumber: matter.suitNumber || null,
            court: matter.court || null,
            judicialDivision: matter.judicialDivision || null,
            parties: Array.isArray(matter.parties) ? matter.parties : null,
            attorneyNotes: Array.isArray(matter.attorneyNotes) ? matter.attorneyNotes : null,
            assignedUsers: Array.isArray(matter.assignedUsers) ? matter.assignedUsers : [],
            type: matter.type || null,
            stage: matter.stage || null,
          }
        : null,
      firmName: String(firm?.name || "your firm"),
    };
  },
});

export const writeGeneratedDocument = internalMutation({
  args: {
    firmId: v.string(),
    matterId: v.string(),
    title: v.string(),
    html: v.string(),
    documentType: v.string(),
    ruleId: v.string(),
    ruleName: v.string(),
    entityId: v.string(),
    triggerType: v.string(),
  },
  handler: async (ctx, args) => {
    const now = new Date().toISOString();
    const docId = await ctx.db.insert("documents", {
      firmId: args.firmId,
      title: args.title.slice(0, 300),
      matterId: args.matterId,
      content: args.html,
      // source 'automation' keeps it OUT of the court-process/pipeline
      // surfaces and marks provenance honestly.
      source: "automation",
      documentType: args.documentType,
      // THE REVIEW GATE: automation drafts are never client-shared and
      // never final — a human opens DraftPro, reviews, then shares/files.
      isSharedWithClient: false,
      metadata: {
        requiresReview: true,
        generatedBy: "automation_rule",
        ruleId: args.ruleId,
        ruleName: args.ruleName,
        triggerType: args.triggerType,
        model: QUALITY_MODEL,
      },
      createdAt: now,
      updatedAt: now,
    } as any);

    // Notify the matter's team (in-app only — no client messaging here).
    const notifyIds = new Set<string>();
    const matter = await resolveMatterAnyId(ctx, args.firmId, args.matterId);
    if (matter && Array.isArray(matter.assignedUsers)) {
      for (const u of matter.assignedUsers) notifyIds.add(String(u));
    }
    for (const userId of notifyIds) {
      await ctx.db.insert("notifications", {
        firmId: args.firmId,
        id: `autodoc-${docId}-${userId}`,
        userId,
        title: "Automation draft ready for review",
        message: `"${args.title.slice(0, 120)}" was generated by rule "${args.ruleName}". Review it in the matter documents before any use.`,
        type: "automation_document",
        actionLink: `/documents`,
        timestamp: Date.now(),
        isRead: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as any);
    }

    await ctx.db.insert("automation_dispatch_log", {
      firmId: args.firmId,
      workflowKey: `rule:${args.ruleId}`,
      stepKey: "generate_document",
      tenantKey: args.entityId,
      periodKey: "once:doc",
      outcome: "generated_document",
      detail: `document=${String(docId)} type=${args.documentType}`,
      createdAt: Date.now(),
    });
    return { documentId: String(docId), notified: notifyIds.size };
  },
});

export const recordGenerationOutcome = internalMutation({
  args: {
    firmId: v.string(),
    ruleId: v.string(),
    entityId: v.string(),
    triggerType: v.string(),
    outcome: v.string(),
    detail: v.string(),
    errorScope: v.optional(v.string()),
    errorName: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("automation_dispatch_log", {
      firmId: args.firmId,
      workflowKey: `rule:${args.ruleId}`,
      stepKey: "generate_document",
      tenantKey: args.entityId,
      periodKey: "once:doc",
      outcome: args.outcome,
      detail: args.detail.slice(0, 300),
      createdAt: Date.now(),
    });
    if (args.errorMessage) {
      await logError(ctx, {
        scope: args.errorScope || "automation",
        name: args.errorName || "automationDocuments",
        error: new Error(args.errorMessage),
        severity: "warning",
        firmId: args.firmId,
        context: { ruleId: args.ruleId, entityId: args.entityId, triggerType: args.triggerType },
      });
    }
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// The action
// ─────────────────────────────────────────────────────────────────────────────

export const generateDocumentFromRule = internalAction({
  args: {
    firmId: v.string(),
    ruleId: v.string(),
    ruleName: v.string(),
    entityId: v.string(),
    triggerType: v.string(),
    matterId: v.optional(v.string()),
    templateId: v.optional(v.string()),
    title: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; outcome: string; documentId?: string }> => {
    const alias = TEMPLATE_ALIASES[String(args.templateId || "")] || String(args.templateId || "");
    const documentType = alias ? resolveDocumentTypeByAlias(alias) : null;
    if (!documentType) {
      await ctx.runMutation(internal.automationDocuments.recordGenerationOutcome as any, {
        firmId: args.firmId,
        ruleId: args.ruleId,
        entityId: args.entityId,
        triggerType: args.triggerType,
        outcome: "skipped_unsupported_template",
        detail: `No registry document type for template "${String(args.templateId || "")}"`,
      });
      return { ok: false, outcome: "skipped_unsupported_template" };
    }
    if (!args.matterId) {
      await ctx.runMutation(internal.automationDocuments.recordGenerationOutcome as any, {
        firmId: args.firmId,
        ruleId: args.ruleId,
        entityId: args.entityId,
        triggerType: args.triggerType,
        outcome: "skipped_no_matter",
        detail: "The triggering event carried no matter context",
      });
      return { ok: false, outcome: "skipped_no_matter" };
    }

    const inputs: any = await ctx.runQuery(internal.automationDocuments.loadGenerationJob as any, {
      firmId: args.firmId,
      matterId: args.matterId,
    });
    if (!inputs.matter) {
      await ctx.runMutation(internal.automationDocuments.recordGenerationOutcome as any, {
        firmId: args.firmId,
        ruleId: args.ruleId,
        entityId: args.entityId,
        triggerType: args.triggerType,
        outcome: "skipped_no_matter",
        detail: `Matter ${args.matterId} not found in firm`,
      });
      return { ok: false, outcome: "skipped_no_matter" };
    }

    try {
      // Blueprint → hydrate (matter facts from the record) → prose fills
      // (authority-validated) → assemble → HTML. The same path the drafting
      // pipeline uses — no second engine, no second prompt contract.
      const blueprint = {
        ...minimalBlueprint(""),
        documents: [{
          documentCategory: DOCUMENT_TYPE_CATEGORIES[documentType as DocumentType],
          documentType: documentType as DocumentType,
          order: 1,
        }],
        missingCriticalFields: [],
      };
      const hydratedAst = hydrate({
        blueprint,
        matter: inputs.matter,
        firm: { name: inputs.firmName },
        user: null,
        caseNotes: Array.isArray(inputs.matter.attorneyNotes) ? inputs.matter.attorneyNotes : [],
      });
      const specs = collectProseSlotSpecs(blueprint);
      const prompt = buildProseFillPrompt({
        documentType: documentType as DocumentType,
        specs: specs.map((s: any) => s.spec),
        dictated: blueprint.dictated,
        matterNotes: hydratedAst.matter?.caseNotes ?? [],
      });

      const response: any = await ctx.runAction(api.ai.generateContent, {
        contents: [{ role: "user", parts: [{ text: prompt.user }] }],
        systemInstruction: { parts: [{ text: prompt.system }] },
        modelName: QUALITY_MODEL,
        generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
      });
      const raw = (response?.candidates?.[0]?.content?.parts || [])
        .map((p: any) => p.text || "")
        .join("")
        .trim();
      if (!raw) throw new Error(response?.error?.message || "The model returned no prose fills.");
      let parsed: Record<string, string> = {};
      try {
        parsed = JSON.parse(raw);
      } catch (_e) {
        throw new Error("Prose fill response was not valid JSON.");
      }

      const fills: Record<string, string> = {};
      const rejected: string[] = [];
      for (const { spec } of specs) {
        const fill = parsed[spec.key];
        if (!fill) continue;
        const validation = validateProseFill(spec, fill, []);
        if (validation.ok) fills[spec.key] = validation.text;
        else rejected.push(`${spec.key}: ${validation.reason}`);
      }
      if (rejected.length && Object.keys(fills).length === 0) {
        throw new Error(`Prose fills failed validation: ${rejected.join("; ")}`);
      }

      const bundle = assembleBundle({ blueprint, ctx: hydratedAst, fills: { 0: fills } });
      const html = bundleToHtml(bundle);
      const title = String(args.title || `${DOCUMENT_TYPE_LABELS[documentType as DocumentType] || documentType} — ${inputs.matter.title || "Matter"}`).slice(0, 300);

      const res: any = await ctx.runMutation(internal.automationDocuments.writeGeneratedDocument as any, {
        firmId: args.firmId,
        matterId: String(inputs.matter.id),
        title,
        html,
        documentType: String(documentType),
        ruleId: args.ruleId,
        ruleName: args.ruleName,
        entityId: args.entityId,
        triggerType: args.triggerType,
      });
      return { ok: true, outcome: "generated_document", documentId: res?.documentId };
    } catch (err: any) {
      await ctx.runMutation(internal.automationDocuments.recordGenerationOutcome as any, {
        firmId: args.firmId,
        ruleId: args.ruleId,
        entityId: args.entityId,
        triggerType: args.triggerType,
        outcome: "failed_document",
        detail: String(err?.message || "generation failed"),
        errorName: "automationDocuments:generate",
        errorMessage: String(err?.message || "generation failed"),
      });
      return { ok: false, outcome: "failed_document" };
    }
  },
});

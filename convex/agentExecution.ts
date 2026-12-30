import { query, mutation, action, internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import { requireFirmContext, loadAssignedFolderIds, loadCandidatesInFolders, loadFoldersForFirm, resolveFirmJurisdictions } from "./agentSystemShared";
import { resolveMatterAnyId } from "./matterLifecycle";
import { renderMatterFactsContext } from "../src/legal/matterFactsContext.ts";
import { runDraftingPipeline as executePipeline, REVIEW_MEMO_SKELETON, type DraftTask, type PipelineResult, type StageRecord } from "../src/agent-system/draftingPipeline.ts";
import { evaluateDraft } from "../src/agent-system/qualityReview.ts";
import { DRAFT_QUALITY_BAR, getAloaProtocol } from "../src/constants/aloaPrompts";
import { buildJurisdictionContextBlock } from "../src/utils/jurisdictionConfig";
import { normaliseJurisdiction } from "../src/agent-system/authority.ts";
import { extractCitationsFromText, unverifiedCitations } from "../src/legal/citations/extractCitations.ts";
import { DOCUMENT_TYPE_CATEGORIES, hasReviewIntent, resolveDocumentTypeByAlias, type DocumentType } from "../src/legal/drafting/documentTypes";
import { minimalBlueprint } from "../src/legal/drafting/blueprint";
import { hydrate } from "../src/legal/drafting/hydrate";
import { detectCourtInText } from "../src/legal/drafting/jurisdictionProfiles";
import { assembleBundle, buildProseFillPrompt, collectProseSlotSpecs, validateProseFill } from "../src/legal/drafting/assemble";
import type { ProseSlotSpec } from "../src/legal/drafting/types";
import { bundleToHtml } from "../src/legal/drafting/astToHtml";
import type { AuthorityEntry } from "../src/legal/drafting/authorityLibrary";
import { QUALITY_MODEL } from "./aiModels";
import { SYSTEM_FIRM_ID } from "./agentSystemShared";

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

/** Drafting uses the central backend model registry (convex/aiModels.ts). */
const PIPELINE_MODEL = QUALITY_MODEL;

/** Authority library for citation verification, built from the firm's approved knowledge citations. */
function authorityLibraryFromKnowledge(citations: readonly (string | null | undefined)[]): AuthorityEntry[] {
  return citations
    .filter((c): c is string => !!c && c.trim().length > 0)
    .slice(0, 500)
    .map((citation) => ({ citation: citation.trim(), court: "", year: "", proposition: "", verified: true }));
}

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

export const loadPipelineInputs = internalQuery({
  args: {
    sessionToken: v.optional(v.string()),
    agentKey: v.string(),
    // WIDENED from v.id("matters") (2026-12-17, DraftPro pipeline integration):
    // client surfaces pass the matter's CUSTOM id (m.id — the app-forms
    // convention). resolveMatterAnyId accepts both the custom id and the
    // Convex _id and enforces firm scoping either way.
    matterId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmContext(ctx, args.sessionToken);
    const agentKey = args.agentKey;

    // WORKFLOW INTELLIGENCE (2026-12-17): the per-firm agent switch is now
    // ENFORCED here, not advisory. A firm that disabled the drafting agent
    // (Admin → Agents & Knowledge) previously still got pipeline runs — the
    // status was displayed but never checked. Resolve the system row + the
    // firm override exactly like agentDirectory.listAgents and refuse when
    // the effective status is "disabled".
    const systemAgent = await ctx.db
      .query("agentDirectory")
      .withIndex("by_agentKey", (q: any) => q.eq("agentKey", agentKey))
      .filter((q: any) => q.eq(q.field("firmId"), SYSTEM_FIRM_ID))
      .first();
    const firmOverride = await ctx.db
      .query("agentDirectory")
      .withIndex("by_agentKey", (q: any) => q.eq("agentKey", agentKey))
      .filter((q: any) => q.eq(q.field("firmId"), firmId))
      .first();
    const effectiveStatus = String(firmOverride?.status ?? systemAgent?.status ?? "active");
    if (effectiveStatus === "disabled") {
      throw new Error(`The "${agentKey}" agent is disabled for this firm. An admin can re-enable it under Settings → Agents & Knowledge.`);
    }

    // Matter facts are reference data; only this firm's matter may be read.
    // A stale/unresolvable id degrades gracefully (matter = null — the draft
    // proceeds on instructions alone, exactly like the pre-integration
    // client-side prompts) instead of failing the whole generation.
    let matter: any = null;
    const task: DraftTask = { instructions: "", product: "vega" };
    if (args.matterId) {
      matter = await resolveMatterAnyId(ctx, firmId, args.matterId);
      if (matter) {
        const facts = [
          `Title: ${matter.title || ""}`,
          `Type: ${matter.type || ""}${matter.subCategory ? ` / ${matter.subCategory}` : ""}`,
          `Court: ${matter.court || ""}${matter.judicialDivision ? ` (${matter.judicialDivision})` : ""}`,
          `Suit number: ${matter.suitNumber || ""}`,
          `Status: ${matter.status || ""}`,
          Array.isArray(matter.parties) && matter.parties.length ? `Parties: ${JSON.stringify(matter.parties)}` : "",
        ].filter(Boolean);
        // PHASE C: the MATTER FACTS LEDGER now reaches the drafting engine.
        // Only this firm's records are read, and the render keeps every fact's
        // verification status visible so an AI-extracted statement is never
        // promoted to a verified fact by appearing in a prompt.
        let ledgerBlock: string | null = null;
        // D2 (context visibility): the ledger outcome is EXPLICIT — loaded
        // (with a count), empty, or unavailable — so a draft is never reported
        // as contextualised when the read failed.
        let ledgerProvenance = "unavailable";
        try {
          const factRows: any[] = await ctx.db
            .query("matter_facts")
            .withIndex("by_matter", (q: any) => q.eq("matterId", String(matter._id ?? args.matterId)))
            .collect();
          const authorised = factRows.filter((r: any) => r.firmId === firmId);
          ledgerBlock = renderMatterFactsContext(authorised as any);
          ledgerProvenance = ledgerBlock
            ? `loaded:${Math.min(authorised.length, 99)}`
            : "none";
        } catch {
          // the ledger is an enhancement — a read failure must never break
          // drafting. The provenance above records the failure visibly.
        }
        (task as any).contextProvenance = { matterFacts: ledgerProvenance, matterId: String(matter._id) };
        task.matterContext = [facts.join("\n"), ledgerBlock || ""].filter(Boolean).join("\n\n");
        if (matter.court) task.jurisdictionHint = matter.judicialDivision || matter.court;
      }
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

    let firmDoc: any = null;
    try {
      firmDoc = await ctx.db.get(firmId as any);
    } catch (_e) {
      firmDoc = null;
    }
    return {
      firmId,
      userId: String(user._id),
      task,
      matter,
      candidates,
      assigned,
      protocol,
      firmDoc: firmDoc ? { name: firmDoc.name ?? null, address: firmDoc.address ?? null, email: firmDoc.email ?? null, phone: firmDoc.phone ?? null } : null,
    };
  },
});

export const startPipelineExecution = internalMutation({
  args: {
    firmId: v.string(),
    agentKey: v.string(),
    userId: v.string(),
    documentCategory: v.optional(v.string()),
    model: v.string(),
    input: v.any(),
    matterId: v.optional(v.id("matters")),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("agentExecutions", {
      firmId: args.firmId,
      agentKey: args.agentKey,
      userId: args.userId,
      executionType: "drafting_pipeline",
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

export const finishPipelineExecution = internalMutation({
  args: {
    executionId: v.id("agentExecutions"),
    firmId: v.string(),
    status: v.string(),
    stages: v.array(v.any()),
    output: v.optional(v.any()),
    documentCategory: v.optional(v.string()),
    model: v.optional(v.string()),
    knowledgeItemIds: v.array(v.string()),
    evaluation: v.optional(v.any()),
    errorMessage: v.optional(v.string()),
    // PHASE C: the specialist skills whose PROCEDURES were supplied to this
    // generation. A skill is never recorded as activated when its instructions
    // never reached the model.
    skillVersions: v.optional(v.any()),
    // D2: what ACTUALLY happened to the context — matter facts and skills.
    contextProvenance: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const execution = await ctx.db.get(args.executionId);
    if (!execution || execution.firmId !== args.firmId) throw new Error("Execution not found in this firm.");
    let evaluationId;
    if (args.evaluation) {
      const e = args.evaluation;
      evaluationId = await ctx.db.insert("agentEvaluations", {
        firmId: args.firmId,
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
      documentCategory: args.documentCategory ?? execution.documentCategory,
      stages: args.stages,
      output: args.output ?? execution.output,
      knowledgeItemIds: args.knowledgeItemIds as any,
      skillVersions: args.skillVersions ?? execution.skillVersions,
      contextProvenance: args.contextProvenance ?? execution.contextProvenance,
      evaluationId,
      errorMessage: args.errorMessage,
      finishedAt: Date.now(),
    });
    return { evaluationId };
  },
});

export const runDraftingPipeline = action({
  args: {
    task: v.any(),
    agentKey: v.optional(v.string()),
    // WIDENED from v.id("matters") — client surfaces pass the custom matter id
    // (m.id); loadPipelineInputs resolves either id shape (see above).
    matterId: v.optional(v.string()),
    userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<PipelineResult & { executionId: string; evaluationId?: string; citationAudit?: { extracted: string[]; unverified: string[] } | null }> => {
    const agentKey = args.agentKey ?? "drafting";
    const incoming = args.task as DraftTask;

    // Auth + firm-scoped inputs are resolved in a query (actions have no ctx.db).
    const inputs: any = await ctx.runQuery(internal.agentExecution.loadPipelineInputs as any, {
      sessionToken: args.sessionToken,
      agentKey,
      matterId: args.matterId,
    });
    const task: DraftTask = {
      ...incoming,
      matterContext: [incoming.matterContext, inputs.task.matterContext].filter(Boolean).join("\n") || null,
      jurisdictionHint: incoming.jurisdictionHint ?? inputs.task.jurisdictionHint ?? null,
      firmJurisdictions: inputs.task.firmJurisdictions,
    };

    // PHASE C: CONNECT THE EXISTING SPECIALIST SKILLS TO DOCUMENT GENERATION.
    // Before this the pipeline had NO skill consumption — a skill could be
    // recorded as active while its instructions never reached the model. The
    // same architecture the ordinary conversation uses now serves the drafting
    // path: the firm's bound skills, matched against the document type and the
    // matter context, with the product isolation the matcher already enforces
    // (ARIA-only skills stay out of a VEGA draft because they are not bound to
    // the drafting agent).
    let specialistProcedures: string | null = null;
    let specialistSkills: Array<{ skillKey: string; version: number }> = [];
    // D2: what ACTUALLY happened to the context — recorded on the execution
    // so a "fully contextualised draft" can never be claimed silently.
    let skillProvenance = "none";
    try {
      const skillCtx: any = await ctx.runQuery(api.knowledgeSystem.getSkillContext, {
        agentKey,
        product: task.product,
        // The document type is the strongest signal: a written address should
        // pull the written-address procedure, not a generic drafting one.
        topicHint: `${task.documentType || ''} ${String(task.instructions || '').slice(0, 240)}`.trim(),
        taskType: 'document_production',
        contextKeys: args.matterId ? ['matter'] : [],
        sessionToken: args.sessionToken,
        userEmail: args.userEmail,
      });
      specialistProcedures = skillCtx?.procedures ?? null;
      specialistSkills = Array.isArray(skillCtx?.skillVersions) ? skillCtx.skillVersions : [];
      // D2 (context visibility): a skill was SELECTED but its procedures were
      // not supplied is a distinct, visible outcome — the model never saw the
      // procedure text, so it must never be reported as though it had.
      if (specialistSkills.length > 0 && !specialistProcedures) {
        skillProvenance = "procedures_missing";
      } else if (specialistSkills.length > 0) {
        skillProvenance = `loaded:${specialistSkills.map((sk) => `${sk.skillKey}@v${sk.version}`).join(",")}`;
      } else {
        skillProvenance = "none";
      }
    } catch (e: any) {
      // Skills are an enhancement — a failed selection must never break
      // drafting. But D2 says the failure is VISIBLE, not silent.
      skillProvenance = "selection_failed";
      console.warn("[runDraftingPipeline] skill selection failed:", e?.message || e);
    }
    task.specialistProcedures = specialistProcedures;
    task.specialistSkills = specialistSkills;

    const executionId = await ctx.runMutation(internal.agentExecution.startPipelineExecution as any, {
      firmId: inputs.firmId,
      agentKey,
      userId: inputs.userId,
      documentCategory: task.documentCategory ?? undefined,
      model: PIPELINE_MODEL,
      input: { instructions: task.instructions, product: task.product, signer: task.signer ?? null },
      // The execution ledger keeps the resolved CONVEX id (the table column is
      // v.id("matters")); the client-facing custom id is preserved inside
      // `input` via the task context when present.
      matterId: inputs.matter?._id ?? undefined,
    });

    const stages: StageRecord[] = [];
    const result = await executePipeline(task, {
      buildProtocol: () => inputs.protocol,
      retrieveKnowledgeCandidates: () => inputs.candidates,
      allowedFolderIds: inputs.assigned,
      // DEB-01 CF-13 (2026-12-26): a review of an existing document is not a
      // drafting request — the review-intent gate in resolveDocumentTypeByAlias
      // already keeps it off the AST templates; this override stops the
      // category's drafting skeleton from pulling the prose path back into
      // re-drafting the document under review (TEST-06 critical).
      skeletonOverride: (t) => (hasReviewIntent(t.instructions) ? REVIEW_MEMO_SKELETON : null),
      generate: async (_hydrated, systemInstruction, userPrompt) => {
        const response: any = await ctx.runAction(api.ai.generateContent, {
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          systemInstruction: { parts: [{ text: systemInstruction }] },
          modelName: PIPELINE_MODEL,
          generationConfig: { temperature: 0.2, responseMimeType: "text/plain" },
          // DEB-01 defect closure: the nested AI proxy call ran with NO
          // session — ai.generateContent's auth gate rejected every server
          // pipeline generation ('Unauthorized: a valid session is required
          // to use the AI proxy'), so the pipeline could never generate.
          // Forward the CALLER's session (the pipeline is itself session-
          // gated, so the identity is the same verified user).
          sessionToken: args.sessionToken,
        });
        const text = (response?.candidates?.[0]?.content?.parts || [])
          .map((p: any) => p.text || "")
          .join("")
          .trim();
        if (!text) throw new Error(response?.error?.message || "The model returned an empty draft.");
        return { html: text, model: PIPELINE_MODEL };
      },
      // DraftPro AST engine path: blueprint → hydrate → prose-slot fill → validate → assemble → HTML.
      resolveDocumentType: (instructions) => resolveDocumentTypeByAlias(instructions),
      listBlueprintSlots: (documentType) =>
        collectProseSlotSpecs({
          ...minimalBlueprint(""),
          documents: [{ documentCategory: DOCUMENT_TYPE_CATEGORIES[documentType as DocumentType], documentType: documentType as DocumentType, order: 1 }],
        }).map((s) => s.spec.key),
      generateViaBlueprint: async ({ plan, systemInstruction, userPrompt }) => {
        const documentType = plan.upstreamDocumentType as DocumentType;
        const blueprint = {
          ...minimalBlueprint(task.instructions),
          documents: [{ documentCategory: DOCUMENT_TYPE_CATEGORIES[documentType], documentType, order: 1 }],
          missingCriticalFields: [],
        };
        const hydratedAst = hydrate({
          blueprint,
          matter: inputs.matter
            ? {
                id: inputs.matter._id,
                title: inputs.matter.title,
                suitNumber: inputs.matter.suitNumber,
                court: inputs.matter.court,
                judicialDivision: inputs.matter.judicialDivision,
                parties: Array.isArray(inputs.matter.parties) ? inputs.matter.parties : null,
                attorneyNotes: Array.isArray(inputs.matter.attorneyNotes) ? inputs.matter.attorneyNotes : null,
              }
            : null,
          firm: inputs.firmDoc ?? null,
          user: task.signer?.name ? { name: task.signer.name, barNumber: null } : null,
          caseNotes: task.matterContext ? [task.matterContext] : [],
          // §2.3: an unlinked matter still gets the court the lawyer NAMED.
          courtHint: detectCourtInText(task.instructions),
        });
        const specs = collectProseSlotSpecs(blueprint);
        const prompt = buildProseFillPrompt({
          documentType,
          specs: specs.map((s) => s.spec),
          dictated: blueprint.dictated,
          matterNotes: hydratedAst.matter?.caseNotes ?? [],
        });
        const response: any = await ctx.runAction(api.ai.generateContent, {
          contents: [{ role: "user", parts: [{ text: `${prompt.user}\n\n${userPrompt}` }] }],
          systemInstruction: { parts: [{ text: `${prompt.system}\n\n${systemInstruction}` }] },
          modelName: PIPELINE_MODEL,
          generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
          // DEB-01: same session forwarding as the plain generate path above.
          sessionToken: args.sessionToken,
        });
        const raw = (response?.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("").trim();
        if (!raw) throw new Error(response?.error?.message || "The model returned no prose fills.");
        let parsed: Record<string, string> = {};
        try {
          parsed = JSON.parse(raw);
        } catch (_e) {
          throw new Error("Prose fill response was not valid JSON.");
        }
        const library = authorityLibraryFromKnowledge(inputs.candidates.map((c: any) => c.citation));
        // DEB-01 CF-14 backstop: arm the unasserted-service guard with the
        // dictated content (reliefs, facts, amounts, special instructions +
        // matter notes). A fill asserting service with no service anywhere in
        // the dictation is rejected and the slot stays a placeholder.
        const dictatedText = [
          JSON.stringify(blueprint.dictated),
          (hydratedAst.matter?.caseNotes ?? []).join(" "),
        ].join("\n");
        const fills: Record<string, string> = {};
        const rejected: string[] = [];
        const fabricationRejected: Array<{ spec: ProseSlotSpec; reason: string }> = [];
        for (const { spec } of specs) {
          const fill = parsed[spec.key];
          if (!fill) continue;
          const validation = validateProseFill(spec, fill, library, dictatedText);
          if (validation.ok) fills[spec.key] = validation.text;
          else {
            rejected.push(`${spec.key}: ${validation.reason}`);
            if (validation.reason?.includes("unasserted service fact")) {
              fabricationRejected.push({ spec, reason: validation.reason || "rejected" });
            }
          }
        }
        // DEB-01 CF-14 recovery (2026-12-26): a fabrication-guard rejection
        // must not kill the generation (found live on the enforcement
        // affidavit: the guard rejected the only slot and the run died with
        // an empty editor — worse than the defect it guards). The slot gets
        // ONE correction pass with the rejection reason fed back; if the
        // retry still fabricates, the slot stays empty and the AST renders
        // its placeholder pill, with QC flagging the gap.
        if (fabricationRejected.length) {
          const retrySpecs = fabricationRejected.map((f) => f.spec);
          const retryPrompt = buildProseFillPrompt({
            documentType,
            specs: retrySpecs,
            dictated: blueprint.dictated,
            matterNotes: hydratedAst.matter?.caseNotes ?? [],
          });
          const retryUser =
            `${retryPrompt.user}\n\n${userPrompt}\n\n` +
            `CRITICAL CORRECTION — the previous fill was rejected: ${fabricationRejected
              .map((f) => `${f.spec.key}: ${f.reason}`)
              .join("; ")}. Rewrite the slot keeping EVERY dictated fact but WITHOUT asserting any step the dictated content does not expressly state (service, filing, hearing, orders made, amounts paid). Leave un-dictated steps to the deterministic service block or placeholders.`;
          try {
            const retryResponse: any = await ctx.runAction(api.ai.generateContent, {
              contents: [{ role: "user", parts: [{ text: retryUser }] }],
              systemInstruction: { parts: [{ text: `${prompt.system}\n\n${systemInstruction}` }] },
              modelName: PIPELINE_MODEL,
              generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
              sessionToken: args.sessionToken,
            });
            const retryRaw = (retryResponse?.candidates?.[0]?.content?.parts || [])
              .map((p: any) => p.text || "")
              .join("")
              .trim();
            if (retryRaw) {
              let retryParsed: Record<string, string> = {};
              try {
                retryParsed = JSON.parse(retryRaw);
              } catch (_e) {
                retryParsed = {};
              }
              for (const spec of retrySpecs) {
                const fill = retryParsed[spec.key];
                if (!fill) continue;
                const validation = validateProseFill(spec, fill, library, dictatedText);
                if (validation.ok) {
                  fills[spec.key] = validation.text;
                  const idx = rejected.findIndex((r) => r.startsWith(`${spec.key}:`));
                  if (idx >= 0) rejected.splice(idx, 1);
                }
              }
            }
          } catch (_retryErr) {
            // Recovery is best-effort; the placeholder path below is the
            // honest fallback.
          }
        }
        const unresolvedNonFabrication = rejected.filter((r) => !fabricationRejected.some((f) => r.startsWith(`${f.spec.key}:`)));
        if (unresolvedNonFabrication.length && Object.keys(fills).length === 0) {
          throw new Error(`Prose fills failed validation: ${rejected.join("; ")}`);
        }
        const bundle = assembleBundle({ blueprint, ctx: hydratedAst, fills: { 0: fills } });
        return { html: bundleToHtml(bundle), model: PIPELINE_MODEL };
      },
      onStage: (record) => {
        stages.push(record);
      },
    });

    // ── DEB-01 INTENT-MISMATCH GATE (2026-12-25) ─────────────────────────
    // A non-court classification (contract, correspondence) whose finished
    // draft opens with a COURT CAPTION is a wrong-document generation
    // (found live: a contract REVIEW request came back as a bare statement
    // of claim skeleton). The deterministic QC cannot see intent — it
    // scores against the CHOSEN category. The gate marks such drafts
    // requiresRevision with an explicit editor-visible note; it never
    // deletes the draft.
    if (
      result.status === "completed" &&
      result.draft &&
      (result.classification?.category === "contract" || result.classification?.category === "legal_opinion" || result.classification?.category === "business_report") &&
      /\bIN THE\b[\s\S]{0,120}\bCOURT\b/i.test(result.draft.replace(/<[^>]+>/g, " "))
    ) {
      result.requiresRevision = true;
      result.draft +=
        `\n<div class="no-print" style="border:1px solid #dc2626;background:#fef2f2;color:#7f1d1d;padding:12px 16px;margin-top:20px;border-radius:8px;font-family:Georgia,serif;font-size:11pt">` +
        `<p style="margin:0"><strong>WRONG DOCUMENT TYPE — DO NOT USE AS DRAFTED.</strong> The instructions called for a ${result.classification?.category ?? "non-court"} document, but this generation came back in court-process form. Regenerate with clearer instructions or correct the document type before any further use.</p></div>`;
    }

    // ── DEB-01 CITATION HONESTY GATE (2026-12-25) ────────────────────────
    // The chat path runs the authority-verification skill contract; the
    // server pipeline had NO citation visibility — a generated document
    // could present a fabricated case as settled law (found live: ADV-02
    // of the benchmark scored 88/100 while citing a fabricated case as
    // 'the locus classicus'). Every law-report citation in the finished
    // draft that did NOT come from the supplied instructions or the
    // retrieved knowledge corpus is listed in a citationAudit and surfaced
    // as an editor-visible (no-print) caveat using the product's standing
    // disclosure language. Never strips or rewrites the draft itself —
    // the reviewer decides.
    let citationAudit: { extracted: string[]; unverified: string[] } | null = null;
    if (result.status === "completed" && result.draft) {
      const extracted = extractCitationsFromText(result.draft);
      if (extracted.length > 0) {
        const suppliedCorpus = [
          task.instructions,
          task.matterContext ?? "",
          (inputs.candidates ?? []).map((c: any) => String(c.citation ?? "")).join(" \n"),
        ].join(" \n");
        const unverified = unverifiedCitations(result.draft, suppliedCorpus);
        citationAudit = { extracted, unverified };
        if (unverified.length > 0) {
          result.draft +=
            `\n<div class="no-print citation-verification-caveat" style="border:1px solid #b45309;background:#fffbeb;color:#78350f;padding:12px 16px;margin-top:20px;border-radius:8px;font-family:Georgia,serif;font-size:11pt">` +
            `<p style="margin:0 0 6px"><strong>UNVERIFIED AUTHORITIES — VERIFY BEFORE RELIANCE</strong></p>` +
            `<p style="margin:0">The following authorities appear in this draft but did not come from the supplied instructions or the retrieved knowledge corpus, and no law-report corpus is connected: ${unverified
              .map((c) => `<em>${c.replace(/<[^>]+>/g, "")}</em>`)
              .join("; ")}. Confirm each against a law report (NWLR, All FWLR, LPELR or an approved equivalent) before this document is filed or served.</p></div>`;
        }
      }
    }

    const finish: any = await ctx.runMutation(internal.agentExecution.finishPipelineExecution as any, {
      executionId,
      firmId: inputs.firmId,
      status: result.status,
      stages,
      documentCategory: result.classification?.category ?? task.documentCategory ?? undefined,
      model: result.model,
      knowledgeItemIds: result.knowledge?.selected.map((i) => i.id as string) ?? [],
      // PHASE C: record the skills whose procedures actually reached the model.
      skillVersions: specialistSkills,
      // D2: the honest context record — matter facts AND skills, with what
      // actually happened. `output` stays the draft STRING (two consumers
      // read it as one); the provenance travels in its own field.
      output: result.draft ?? undefined,
      contextProvenance: {
        matterFacts: (inputs.task as any).contextProvenance?.matterFacts ?? (args.matterId ? "unavailable" : "none"),
        skills: skillProvenance,
      },
      evaluation: result.evaluation
        ? {
            category: result.evaluation.category,
            profileVersion: result.evaluation.profileVersion,
            score: result.evaluation.score,
            passed: result.evaluation.passed,
            findings: result.evaluation.findings,
          }
        : undefined,
      errorMessage: result.error,
    });

    const { hydrated: _hydrated, ...lean } = result;
    return { executionId, evaluationId: finish?.evaluationId, citationAudit, ...lean };
  },
});

// ─── Ledger for client-run executions (DraftPro / streamDraft) ─────────────

// NOTE (Phase 3): client streamDraft runs now record themselves here via the
// optional context.executionLedger callbacks (see geminiService.streamDraft) —
// "thin, non-UI" wiring so every chat-originated draft lands in the ledger.
// Phase 4 moves the DraftPro paths onto the pipeline and QC-gates live paths.

export const startExecution = mutation({
  args: {
    agentKey: v.string(),
    executionType: v.optional(v.string()),
    documentCategory: v.optional(v.string()),
    model: v.optional(v.string()),
    input: v.optional(v.any()),
    skillVersions: v.optional(v.any()),
    matterId: v.optional(v.id("matters")),
    userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmContext(ctx, args.sessionToken);
    return await ctx.db.insert("agentExecutions", {
      firmId,
      agentKey: args.agentKey,
      userId: String(user._id),
      executionType: args.executionType ?? "drafting_pipeline",
      status: "running",
      documentCategory: args.documentCategory,
      model: args.model,
      input: args.input,
      skillVersions: args.skillVersions,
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
    skillVersions: v.optional(v.any()),
    evaluation: v.optional(v.any()),
    errorMessage: v.optional(v.string()),
    userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    const execution = await ctx.db.get(args.executionId);
    if (!execution || execution.firmId !== firmId) throw new Error("Execution not found in this firm.");
    let evaluationId;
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
      skillVersions: args.skillVersions ?? execution.skillVersions,
      evaluationId,
      errorMessage: args.errorMessage,
      finishedAt: Date.now(),
    });
    return { executionId: args.executionId, evaluationId };
  },
});

export const failExecution = mutation({
  args: { executionId: v.id("agentExecutions"), errorMessage: v.string(), stages: v.optional(v.array(v.any())), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    const execution = await ctx.db.get(args.executionId);
    if (!execution || execution.firmId !== firmId) throw new Error("Execution not found in this firm.");
    await ctx.db.patch(args.executionId, { status: "failed", errorMessage: args.errorMessage, stages: args.stages ?? execution.stages, finishedAt: Date.now() });
    return { executionId: args.executionId };
  },
});

export const listExecutions = query({
  args: { agentKey: v.optional(v.string()), status: v.optional(v.string()), limit: v.optional(v.number()), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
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
  args: { executionId: v.id("agentExecutions"), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
    const execution = await ctx.db.get(args.executionId);
    if (!execution || execution.firmId !== firmId) return null;
    const evaluation = execution.evaluationId ? await ctx.db.get(execution.evaluationId) : null;
    return { execution, evaluation };
  },
});

/** Re-run the deterministic QC on a stored output (regression testing after an improvement). */
export const evaluateExecutionOutput = mutation({
  args: { executionId: v.id("agentExecutions"), userEmail: v.optional(v.string()), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmContext(ctx, args.sessionToken);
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

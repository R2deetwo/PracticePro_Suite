/**
 * DraftPro → shared seven-stage pipeline ROUTING GUARD (2026-12-17).
 *
 * Phase 7 of the DraftPro pipeline integration: no primary DraftPro
 * document-generation route may bypass the shared pipeline
 * (convex/agentExecution.runDraftingPipeline) by calling
 * `aiService.streamDraft` directly. This battery pins the routing in
 * source, so a future regression cannot quietly reintroduce the bypass:
 *
 *   1. DraftProEditor — the in-editor drafting effect and Redraft submit
 *      through the pipeline action with a buildDraftProTask request. The
 *      ONE remaining `aiService.streamDraft` call is the ALOA selection
 *      rewrite (improve/expand/summarise/explain) — passage EDITING, not
 *      document generation, and a legitimate internal use.
 *   2. DocumentForm — "Draft with AI" routes through the pipeline.
 *   3. AloaChat — the background packet pre-drafting routes through the
 *      pipeline.
 *   4. The server action still resolves BOTH matter id conventions
 *      (custom `id` + Convex `_id`) and keeps the agentExecutions ledger
 *      contract (resolved _id persisted, evaluation recorded).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("DraftPro generation routing (no streamDraft bypass)", () => {
  it("DraftProEditor drafts through the shared pipeline action", () => {
    const src = read("src/components/documents/tiptap/DraftProEditor.tsx");
    expect(src).toContain("useAction(api.agentExecution.runDraftingPipeline)");
    // The drafting effect builds the task through the shared client helper
    // and submits it with the linked matter id + session auth.
    expect(src).toContain("buildDraftProTask({");
    expect(src).toContain("matterId: linkedMatterId || undefined");
    expect(src).toContain("sessionToken: bearerToken ?? undefined");
  });

  it("DraftProEditor keeps exactly ONE streamDraft call — the ALOA selection rewrite, not generation", () => {
    const src = read("src/components/documents/tiptap/DraftProEditor.tsx");
    const occurrences = src.split("aiService.streamDraft(").length - 1;
    expect(occurrences).toBe(1);
    // The remaining call lives inside runAloaOnSelection (passage editing):
    // it comes after that declaration and its context is the selected
    // passage, never the drafting prompt.
    const idx = src.indexOf("aiService.streamDraft(");
    const scopeStart = src.lastIndexOf("runAloaOnSelection", idx);
    expect(scopeStart).toBeGreaterThan(-1);
    const window = src.slice(Math.max(0, idx - 600), idx);
    expect(window).toContain("Selected passage:");
    expect(window).not.toContain("activeDraftPrompt");
    // And it is NOT inside the drafting effect: the effect has no stream call.
    const effectStart = src.indexOf("AI Drafting Engine");
    const effectEnd = src.indexOf("}, [editor, activeDraftPrompt, appState]);");
    const effectBody = src.slice(effectStart, effectEnd);
    expect(effectBody).not.toContain("aiService.streamDraft(");
  });

  it("DocumentForm 'Draft with AI' routes through the shared pipeline", () => {
    const src = read("src/components/forms/DocumentForm.tsx");
    expect(src.split("aiService.streamDraft(").length - 1).toBe(0);
    expect(src).toContain("useAction(api.agentExecution.runDraftingPipeline)");
    expect(src).toContain("buildDraftProTask({");
    expect(src).toContain("matterId: matterId || undefined");
  });

  it("AloaChat background packet drafting routes through the shared pipeline", () => {
    const src = read("src/components/aloa/AloaChat.tsx");
    expect(src.split("aiService.streamDraft(").length - 1).toBe(0);
    expect(src).toContain("useAction(api.agentExecution.runDraftingPipeline)");
    expect(src).toContain("buildDraftProTask({");
  });

  it("the server action resolves both matter id conventions and keeps the ledger contract", () => {
    const src = read("convex/agentExecution.ts");
    // The client passes the CUSTOM matter id (m.id); the inputs query
    // resolves it through resolveMatterAnyId (custom id OR Convex _id,
    // firm-scoped either way).
    expect(src).toContain('matterId: v.optional(v.string())');
    expect(src).toContain("resolveMatterAnyId(ctx, firmId, args.matterId)");
    // The execution ledger stores the resolved CONVEX id (the table column
    // stays v.id("matters")).
    expect(src).toContain("matterId: inputs.matter?._id ?? undefined");
  });

  it("the legacy direct streamDraft still exists for legitimate internal uses", () => {
    const service = read("src/services/aiService.ts");
    expect(service).toContain("export const streamDraft");
  });
});

/**
 * Client-side helpers for wiring the drafting pipeline into the app
 * (DraftPro generation overlay, ALOA/ARIA "draft it" hand-off).
 *
 * The pipeline itself runs on the server (convex/agentExecution.runDraftingPipeline)
 * so knowledge retrieval, generation, QC and the execution ledger share one
 * implementation. These helpers only shape the request and explain the result.
 *
 * No Convex imports: unit-tested with Node's native TypeScript runner.
 */

import { CATEGORY_LABELS, type DocumentCategory } from './qcProfiles.ts';
import type { DraftTask, PipelineResult } from './draftingPipeline.ts';

export type ClientProduct = 'legal' | 'property' | 'unified' | 'vega' | 'atrium' | 'komplete' | string | undefined;

/** Map the app's product vocabulary (firms/users use legal|property|unified) to the pipeline's. */
export function toPipelineProduct(product: ClientProduct): DraftTask['product'] {
  if (product === 'property' || product === 'atrium') return 'atrium';
  if (product === 'unified' || product === 'komplete') return 'komplete';
  return 'vega';
}

export function buildDraftTask(input: {
  instructions: string;
  product: ClientProduct;
  documentCategory?: DocumentCategory | null;
  jurisdictionHint?: string | null;
  matterContext?: string | null;
  signer?: { name?: string; title?: string } | null;
}): DraftTask {
  return {
    instructions: String(input.instructions || '').trim(),
    product: toPipelineProduct(input.product),
    documentCategory: input.documentCategory ?? null,
    jurisdictionHint: input.jurisdictionHint ?? null,
    matterContext: input.matterContext ?? null,
    signer: input.signer ?? null,
  };
}

/**
 * DraftPro surfaces (editor drafting / redraft, document form, ALOA packet
 * pre-drafting) build their request here so EVERY DraftPro generation route
 * submits the same shaped task to the shared seven-stage pipeline
 * (convex/agentExecution.runDraftingPipeline).
 *
 * Separation rules (mirrors the pipeline's own contract):
 *  - `instructions` stay the authoritative drafting request.
 *  - matter facts, the firm's procedural blueprint track and extra client-only
 *    facts are REFERENCE DATA → matterContext (the pipeline sanitises and
 *    labels them as such — injected instructions inside them are stripped).
 *  - jurisdiction comes from the MATTER RECORD server-side (loadPipelineInputs
 *    resolves the matter by id and derives the hint); the client deliberately
 *    does not second-guess it.
 */
export interface DraftProTaskInput {
  instructions: string;
  product: ClientProduct;
  /** The linked matter record (client shape) — id is passed separately as `matterId`. */
  matter?: {
    title?: string;
    type?: string;
    subCategory?: string;
    court?: string;
    judicialDivision?: string;
    suitNumber?: string;
    stage?: string;
  } | null;
  /** The firm's own procedural track for the matter's workflow sub-category (reference data). */
  blueprintTrack?: string | null;
  /** Client-only facts the server cannot derive (e.g. the client contact name). */
  extraMatterFacts?: string[];
  signer?: { name?: string; title?: string } | null;
  /** Structured DraftPro document type (owner brief 2026-12-29 §1.1). */
  documentType?: string | null;
}

export function buildDraftProTask(input: DraftProTaskInput): DraftTask {
  const m = input.matter || null;
  const facts: string[] = [];
  if (m?.title) facts.push(`Matter: ${m.title}`);
  if (m?.type) facts.push(`Matter type: ${m.type}${m.subCategory ? ` / ${m.subCategory}` : ''}`);
  if (m?.court) facts.push(`Court: ${m.court}${m.judicialDivision ? ` (${m.judicialDivision})` : ''}`);
  if (m?.suitNumber) facts.push(`Suit number: ${m.suitNumber}`);
  if (m?.stage) facts.push(`Matter stage: ${m.stage}`);
  for (const line of input.extraMatterFacts || []) {
    if (line && String(line).trim()) facts.push(String(line).trim());
  }
  if (input.blueprintTrack && String(input.blueprintTrack).trim()) {
    facts.push(String(input.blueprintTrack).trim());
  }
  const signer = input.signer?.name || input.signer?.title
    ? { name: input.signer?.name, title: input.signer?.title }
    : null;
  return {
    instructions: String(input.instructions || '').trim(),
    product: toPipelineProduct(input.product),
    matterContext: facts.length ? facts.join('\n') : null,
    signer,
    documentType: input.documentType ?? null,
  };
}

/** One-line human summary for toasts/activity log. */
export function describePipelineResult(result: PipelineResult): string {
  if (result.status === 'failed') return `Drafting failed: ${result.error ?? 'unknown error'}`;
  const category = result.classification ? CATEGORY_LABELS[result.classification.category] : 'Document';
  const qc = result.evaluation ? ` — QC ${result.evaluation.score}/100 (${result.evaluation.passed ? 'passed' : 'needs revision'})` : '';
  const conflicts = result.knowledge?.conflicts.length ? ` — ${result.knowledge.conflicts.length} knowledge conflict(s) flagged` : '';
  return `${category} drafted${qc}${conflicts}`;
}

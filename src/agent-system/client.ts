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

/** One-line human summary for toasts/activity log. */
export function describePipelineResult(result: PipelineResult): string {
  if (result.status === 'failed') return `Drafting failed: ${result.error ?? 'unknown error'}`;
  const category = result.classification ? CATEGORY_LABELS[result.classification.category] : 'Document';
  const qc = result.evaluation ? ` — QC ${result.evaluation.score}/100 (${result.evaluation.passed ? 'passed' : 'needs revision'})` : '';
  const conflicts = result.knowledge?.conflicts.length ? ` — ${result.knowledge.conflicts.length} knowledge conflict(s) flagged` : '';
  return `${category} drafted${qc}${conflicts}`;
}

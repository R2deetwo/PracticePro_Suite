import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDraftTask, describePipelineResult, toPipelineProduct } from '../../src/agent-system/client.ts';
import type { PipelineResult } from '../../src/agent-system/draftingPipeline.ts';

test('app product vocabulary maps to the pipeline product (vega | atrium | komplete)', () => {
  assert.equal(toPipelineProduct('legal'), 'vega');
  assert.equal(toPipelineProduct('property'), 'atrium');
  assert.equal(toPipelineProduct('unified'), 'komplete');
  assert.equal(toPipelineProduct(undefined), 'vega');
});

test('buildDraftTask trims instructions and carries signer, category and jurisdiction', () => {
  const task = buildDraftTask({
    instructions: '  Draft an affidavit of service  ',
    product: 'property',
    documentCategory: 'affidavit',
    jurisdictionHint: 'Lagos',
    matterContext: 'Facts',
    signer: { name: 'Ada Obi', title: 'Property Manager' },
  });
  assert.equal(task.instructions, 'Draft an affidavit of service');
  assert.equal(task.product, 'atrium');
  assert.equal(task.documentCategory, 'affidavit');
  assert.equal(task.jurisdictionHint, 'Lagos');
  assert.equal(task.signer?.name, 'Ada Obi');
  assert.deepEqual(buildDraftTask({ instructions: 'x', product: 'legal' }).signer, null);
});

test('describePipelineResult summarises success, revision, failure and conflicts', () => {
  const base = { status: 'completed', stages: [], requiresRevision: false } as unknown as PipelineResult;
  const ok = describePipelineResult({ ...base, classification: { category: 'affidavit', confidence: 1, explicit: false, evidence: [] }, evaluation: { score: 95, passed: true }, knowledge: null } as unknown as PipelineResult);
  assert.equal(ok, 'Affidavit / Statutory Declaration drafted — QC 95/100 (passed)');

  const revision = describePipelineResult({ ...base, classification: { category: 'contract', confidence: 1, explicit: true, evidence: [] }, evaluation: { score: 50, passed: false }, knowledge: null } as unknown as PipelineResult);
  assert.ok(revision.includes('needs revision'));

  const conflict = describePipelineResult({ ...base, classification: { category: 'affidavit', confidence: 1, explicit: false, evidence: [] }, evaluation: { score: 90, passed: true }, knowledge: { conflicts: [{}, {}] } } as unknown as PipelineResult);
  assert.ok(conflict.includes('2 knowledge conflict(s) flagged'));

  assert.equal(describePipelineResult({ ...base, status: 'failed', error: 'model unavailable' } as unknown as PipelineResult), 'Drafting failed: model unavailable');
});

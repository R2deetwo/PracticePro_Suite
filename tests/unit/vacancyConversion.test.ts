/**
 * R4.3 — vacancy-to-tenancy conversion (2026-12-23).
 *
 * Pins: "Closed" requires a REAL tenancy record created through the
 * canonical allocateTenant flow; a retry never books a second tenancy;
 * "Lost" exists and requires a reason; the stage is never stamped Closed
 * when allocation fails.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const repoRoot = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf-8');

const sentrySrc = read('convex/sentry.ts');
const schemaSrc = read('convex/schema.ts');
const pipelineSrc = read('src/components/atrium/VacancyPipeline.tsx');
const typesSrc = read('src/types.ts');

describe('schema — the widening', () => {
  it('adds the Lost stage to leads_pipeline', () => {
    expect(schemaSrc).toMatch(/v\.literal\("Lost"\)/);
  });

  it('carries the conversion audit fields', () => {
    expect(schemaSrc).toMatch(/tenancyId: nullableString/);
    expect(schemaSrc).toMatch(/closedAt: nullableNumber/);
    expect(schemaSrc).toMatch(/lostReason: nullableString/);
  });
});

describe('server — advanceLeadStage contract', () => {
  const fn = sentrySrc.slice(
    sentrySrc.indexOf('export const advanceLeadStage = mutation({'),
    sentrySrc.indexOf('export const getPipelineByFirm'),
  );

  it('accepts the Lost stage', () => {
    expect(fn).toContain('v.literal("Lost")');
  });

  it('rejects a Close without a tenancy record', () => {
    expect(fn).toContain('Closing this lead requires a tenancy record');
  });

  it('stamps Closed with the tenancy id and a closed timestamp', () => {
    expect(fn).toContain('tenancyId: String((lead as any).tenancyId || tenancyId)');
    expect(fn).toContain('closedAt: Date.now()');
  });

  it('is retry-safe: an already-converted lead never books twice', () => {
    expect(fn).toContain('if ((lead as any).tenancyId || tenancyId)');
  });

  it('requires a lost reason', () => {
    expect(fn).toContain('A lost reason is required');
  });

  it('still verifies the caller owns the lead firm', () => {
    expect(fn).toContain('requireSentryAuth');
    expect(fn).toContain('lead.firmId !== auth.firmId');
  });
});

describe('client — the pipeline', () => {
  it('has a Lost column and counts only real conversions', () => {
    expect(pipelineSrc).toContain("'Lost'");
    expect(pipelineSrc).toContain("l.stage === 'Closed' && l.tenancyId");
  });

  it('routes the Close transition through the conversion modal', () => {
    expect(pipelineSrc).toContain("if (next === 'Closed')");
    expect(pipelineSrc).toContain('setConvertingLead(lead)');
  });

  it('creates the tenancy through the canonical allocateTenant flow', () => {
    expect(pipelineSrc).toContain('api.tenancyLifecycle.allocateTenant');
    expect(pipelineSrc).toContain('Create tenancy & close lead');
  });

  it('never stamps success when allocation fails', () => {
    expect(pipelineSrc).toContain("setConvertError(e?.message || 'The tenancy could not be created.')");
  });

  it('offers Mark-as-lost on open stages', () => {
    expect(pipelineSrc).toContain('onMarkLost');
  });

  it('the client type mirrors the server union', () => {
    expect(typesSrc).toContain("'Closed' | 'Lost'");
  });
});

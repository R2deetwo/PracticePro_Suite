/**
 * plan — turns a validated workbook into the change plan the user reviews.
 * ===========================================================================
 * A dry run must answer four questions before anything is written:
 *   • which rows create new records;
 *   • which rows update an existing record (and which one);
 *   • which rows are already unchanged and can be skipped;
 *   • what the server should compare against so a concurrent edit is never
 *     overwritten.
 *
 * Matching order (never guess):
 *   1. an explicit Record ID that exists in the workspace;
 *   2. the entity's natural key (contact email/phone, matter reference,
 *      property name) when it matches exactly one record;
 *   3. otherwise a new record.
 * Ambiguity has already been rejected by the validator.
 */

import {
  SAMPLE_MARKER_FIELD,
  SAMPLE_PROVENANCE,
  SAMPLE_PROVENANCE_FIELD,
  getPortabilityEntityByKey,
  type PortabilityEntity,
} from './entityRegistry';
import type { WorkbookValidation, ValidationIssue, ValidatedRow } from './validation';
import { normalizeNaturalKeyValue } from './validation';

export interface ImportPlanRow {
  entity: string;
  rowIndex: number;
  /** Stable per import: used as the idempotency key on the server. */
  rowKey: string;
  action: 'create' | 'update' | 'skip';
  recordId: string | null;
  data: Record<string, unknown>;
  expectedUpdatedAt: number | null;
  reason?: string;
}

export interface EntityPlan {
  entity: PortabilityEntity;
  rows: ImportPlanRow[];
  created: number;
  updated: number;
  skipped: number;
}

export interface ImportPlan {
  entities: EntityPlan[];
  created: number;
  updated: number;
  skipped: number;
  sample: boolean;
  issues: ValidationIssue[];
}

function toEpochMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function findById(rows: any[], id: string): any | null {
  if (!id) return null;
  return rows.find((row) => row && (String(row.id ?? '') === id || String(row._id ?? '') === id)) ?? null;
}

function naturalKeyOf(entity: PortabilityEntity, values: Record<string, unknown>): string {
  if (!entity.naturalKey) return '';
  const primary = values[entity.naturalKey.field]
    ?? (entity.naturalKey.fallbackField ? values[entity.naturalKey.fallbackField] : '');
  return normalizeNaturalKeyValue(primary, entity.naturalKey.normalize);
}

function findByNaturalKey(entity: PortabilityEntity, rows: any[], natural: string): any[] {
  if (!natural || !entity.naturalKey) return [];
  return rows.filter((row) => {
    const primary = row[entity.naturalKey!.field]
      ?? (entity.naturalKey!.fallbackField ? row[entity.naturalKey!.fallbackField] : '');
    return normalizeNaturalKeyValue(primary, entity.naturalKey!.normalize) === natural;
  });
}

function valueEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (typeof a === 'number' && typeof b === 'string') return String(a) === b;
  if (typeof a === 'string' && typeof b === 'number') return a === String(b);
  if (typeof a === 'boolean' && typeof b === 'string') {
    return (a ? 'Yes' : 'No') === b || String(a) === b;
  }
  return false;
}

function planRow(
  entity: PortabilityEntity,
  existingRows: any[],
  row: ValidatedRow,
  sample: boolean,
  issues: ValidationIssue[],
): ImportPlanRow {
  const baseValues = { ...row.values };
  // Reference columns carry the resolved target id when one was found.
  for (const [field, resolved] of Object.entries(row.resolvedReferences)) {
    baseValues[field] = resolved;
  }

  let existing: any = null;
  let action: ImportPlanRow['action'] = 'create';
  let reason: string | undefined;

  if (row.recordId) {
    existing = findById(existingRows, row.recordId);
    if (!existing) {
      reason = 'Record ID was not found in this workspace; a new record will be created.';
      issues.push({
        level: 'warning',
        code: 'record-id-not-found',
        entity: entity.key,
        row: row.rowIndex,
        message: `Row ${row.rowIndex}: Record ID "${row.recordId}" was not found; a new record will be created.`,
      });
    } else {
      action = 'update';
    }
  }

  if (!existing && entity.naturalKey) {
    const natural = naturalKeyOf(entity, baseValues);
    const matches = findByNaturalKey(entity, existingRows, natural);
    if (matches.length > 1) {
      issues.push({
        level: 'warning',
        code: 'ambiguous-natural-key',
        entity: entity.key,
        row: row.rowIndex,
        message: `Row ${row.rowIndex}: ${entity.naturalKey.normalize} "${natural}" matches ${matches.length} existing ${entity.label.toLowerCase()} — skipped instead of guessing.`,
      });
      return {
        entity: entity.key,
        rowIndex: row.rowIndex,
        rowKey: `${entity.key}:ambiguous-${row.rowIndex}`,
        action: 'skip',
        recordId: null,
        data: baseValues,
        expectedUpdatedAt: null,
        reason: 'Ambiguous natural key — resolve the duplicate records first.',
      };
    }
    if (matches.length === 1) {
      existing = matches[0];
      action = 'update';
    }
  }

  const data: Record<string, unknown> = { ...baseValues };
  let expectedUpdatedAt: number | null = null;

  if (existing && action === 'update') {
    expectedUpdatedAt = toEpochMs(existing.updatedAt ?? existing._updatedAt);
    const changed = Object.entries(data).some(([field, value]) => {
      if (!(field in existing)) return value !== undefined;
      return !valueEquals(value, existing[field]);
    });
    if (!changed) {
      action = 'skip';
      reason = 'Unchanged — the workbook value already matches the workspace.';
    }
  }

  if (sample && action === 'create') {
    data[SAMPLE_MARKER_FIELD] = true;
    data[SAMPLE_PROVENANCE_FIELD] = SAMPLE_PROVENANCE;
  }

  const natural = naturalKeyOf(entity, baseValues);
  const rowKey = `${entity.key}:${row.recordId || natural || `row-${row.rowIndex}`}`;
  return {
    entity: entity.key,
    rowIndex: row.rowIndex,
    rowKey,
    action,
    recordId: existing ? (existing.id ?? existing._id ?? row.recordId ?? null) : null,
    data,
    expectedUpdatedAt,
    reason,
  };
}

/** Build the full dry-run plan from a validated workbook. */
export function buildImportPlan(
  validation: WorkbookValidation,
  existingState: Record<string, any[]>,
): ImportPlan {
  const issues: ValidationIssue[] = [...validation.issues];
  const entityPlans: EntityPlan[] = [];
  let created = 0;
  let updated = 0;
  let skipped = 0;

  for (const entityValidation of validation.entities) {
    const entity = getPortabilityEntityByKey(entityValidation.entity.key)!;
    const existingRows = (existingState[entity.key] ?? []) as any[];
    const rows = entityValidation.rows.map((row) => planRow(entity, existingRows, row, validation.sampleMode, issues));
    const counts = rows.reduce(
      (acc, row) => {
        if (row.action === 'create') acc.created += 1;
        else if (row.action === 'update') acc.updated += 1;
        else acc.skipped += 1;
        return acc;
      },
      { created: 0, updated: 0, skipped: 0 },
    );
    created += counts.created;
    updated += counts.updated;
    skipped += counts.skipped;
    entityPlans.push({ entity, rows, ...counts });
  }

  return { entities: entityPlans, created, updated, skipped, sample: validation.sampleMode, issues };
}

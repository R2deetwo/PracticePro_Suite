/**
 * validation — dry-run validation for imported workbooks and CSV files.
 * ===========================================================================
 * Nothing here writes data. The validator proves, before any server call,
 * that a workbook is structurally sound and that its values fit the catalog:
 * headers, required fields, enums, dates, money, booleans, duplicate natural
 * keys, duplicate record ids and foreign-key references.
 *
 * The output is consumed by `plan.ts` (the change plan the administrator
 * reviews) and by the UI (issues are shown before the commit button unlocks).
 *
 * AMBIGUITY POLICY: an email or phone that matches two existing contacts is
 * never guessed — it is reported as an error and the import is blocked until
 * the administrator resolves it.
 */

import {
  META_SHEET_NAME,
  WORKBOOK_SCHEMA_VERSION,
  getPortabilityEntityBySheet,
  isImportableColumn,
  type PortabilityColumn,
  type PortabilityEntity,
} from './entityRegistry';
import type { ParsedSheet, ParsedWorkbook } from './xlsxReader';

export interface ValidationIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  entity?: string;
  row?: number;
  column?: string;
}

export interface ValidatedRow {
  entity: string;
  /** 1-based spreadsheet row number (the header is row 1). */
  rowIndex: number;
  recordId: string;
  values: Record<string, unknown>;
  /** Field → resolved target record id for reference columns. */
  resolvedReferences: Record<string, string>;
}

export interface EntityValidation {
  entity: PortabilityEntity;
  rows: ValidatedRow[];
}

export interface WorkbookValidation {
  ok: boolean;
  issues: ValidationIssue[];
  entities: EntityValidation[];
  meta: Record<string, string> | null;
  sampleMode: boolean;
}

export interface ValidationOptions {
  product?: string;
  existingState?: Record<string, any[]>;
  maxRowsPerEntity?: number;
  maxIssues?: number;
}

const REFERENCE_TARGETS: Record<string, string> = {
  clientId: 'contacts',
  contactId: 'contacts',
  matterId: 'matters',
  propertyId: 'properties',
  notebookId: 'noteNotebooks',
  authorId: 'users',
  userId: 'users',
  user_id: 'users',
  billedInInvoiceId: 'invoices',
  categoryId: 'documentCategories',
};

export const VALID_EXPORT_MODES = ['live', 'sample', 'template', 'backup'] as const;

export function normalizeProductScope(product?: string): string {
  if (product === 'vega') return 'legal';
  if (product === 'atrium') return 'property';
  return product ?? '';
}

export function normalizeNaturalKeyValue(value: unknown, kind: string): string {
  const raw = value == null ? '' : String(value).trim();
  if (!raw) return '';
  if (kind === 'email') return raw.toLowerCase();
  if (kind === 'phone') return raw.replace(/[^\d]/g, '');
  return raw.toLowerCase().replace(/\s+/g, ' ');
}

function headerKey(header: string): string {
  return header.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function matchColumn(header: string, columns: PortabilityColumn[]): PortabilityColumn | undefined {
  const normalized = headerKey(header);
  if (!normalized) return undefined;
  return columns.find((c) => c.header === header)
    ?? columns.find((c) => headerKey(c.header) === normalized)
    ?? columns.find((c) => headerKey(c.key) === normalized);
}

function isRecordIdHeader(header: string): boolean {
  const normalized = headerKey(header);
  return normalized === 'recordid' || normalized === 'id' || normalized === 'practiceproid';
}

function parseMoney(raw: string): number | null {
  const cleaned = raw.replace(/[^0-9.-]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/** Excel 1900 date-system serial → ISO date (epoch 1899-12-30). */
export function excelSerialToIso(serial: number): string {
  const ms = Date.UTC(1899, 11, 30) + Math.round(serial * 86400000);
  return new Date(ms).toISOString().slice(0, 10);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

function parseDateCell(raw: string, column: PortabilityColumn): string | null {
  const value = raw.trim();
  if (!value) return '';
  if (ISO_DATE.test(value)) return value;
  if (ISO_DATETIME.test(value)) {
    return value.includes('T') ? value : value.replace(' ', 'T');
  }
  // Excel serial dates arrive as bare numbers.
  if (/^\d+(\.\d+)?$/.test(value)) {
    const serial = Number(value);
    if (serial >= 1 && serial <= 80000) return excelSerialToIso(serial);
  }
  return null;
}

interface CellResult {
  ok: boolean;
  value?: unknown;
  error?: string;
}

function parseCell(column: PortabilityColumn, raw: string): CellResult {
  const value = raw.trim();
  switch (column.kind) {
    case 'number': {
      const num = Number(value.replace(/,/g, ''));
      return value === '' ? { ok: true, value: undefined } : Number.isFinite(num) ? { ok: true, value: num } : { ok: false, error: 'not a number' };
    }
    case 'money': {
      if (value === '') return { ok: true, value: undefined };
      const num = parseMoney(value);
      return num === null ? { ok: false, error: 'not a valid amount' } : { ok: true, value: num };
    }
    case 'date': {
      const date = parseDateCell(value, column);
      if (date === null) return { ok: false, error: 'use YYYY-MM-DD (or an Excel date)' };
      return { ok: true, value: date };
    }
    case 'boolean': {
      const lower = value.toLowerCase();
      if (lower === '' ) return { ok: true, value: undefined };
      if (['yes', 'true', '1'].includes(lower)) return { ok: true, value: true };
      if (['no', 'false', '0'].includes(lower)) return { ok: true, value: false };
      return { ok: false, error: 'use Yes/No or true/false' };
    }
    case 'enum': {
      if (value === '') return { ok: true, value: undefined };
      const match = (column.enum ?? []).find((option) => option.toLowerCase() === value.toLowerCase());
      return match ? { ok: true, value: match } : { ok: false, error: `must be one of: ${(column.enum ?? []).join(', ')}` };
    }
    case 'json': {
      if (value === '') return { ok: true, value: undefined };
      try {
        return { ok: true, value: JSON.parse(value) };
      } catch {
        return { ok: false, error: 'not valid JSON' };
      }
    }
    default:
      return { ok: true, value: value === '' ? undefined : value };
  }
}

interface ExistingIndex {
  byId: Map<string, any>;
  byNaturalKey: Map<string, any[]>;
}

function indexExisting(entity: PortabilityEntity, rows: any[]): ExistingIndex {
  const byId = new Map<string, any>();
  const byNaturalKey = new Map<string, any[]>();
  for (const row of rows ?? []) {
    if (!row) continue;
    for (const key of ['id', '_id']) {
      const id = row[key];
      if (id != null && String(id) !== '') byId.set(String(id), row);
    }
    if (entity.naturalKey) {
      const raw = row[entity.naturalKey.field] ?? row[entity.naturalKey.fallbackField ?? ''];
      const normalized = normalizeNaturalKeyValue(raw, entity.naturalKey.normalize);
      if (normalized) {
        const list = byNaturalKey.get(normalized) ?? [];
        list.push(row);
        byNaturalKey.set(normalized, list);
      }
    }
  }
  return { byId, byNaturalKey };
}

/** Validate a parsed workbook (or a single CSV sheet wrapped as a workbook). */
export function validateWorkbook(
  input: ParsedWorkbook,
  options: ValidationOptions = {},
): WorkbookValidation {
  const issues: ValidationIssue[] = [];
  const maxIssues = options.maxIssues ?? 100;
  const maxRowsPerEntity = options.maxRowsPerEntity ?? 10000;
  const push = (issue: ValidationIssue) => {
    if (issues.length < maxIssues) issues.push(issue);
  };

  const product = normalizeProductScope(options.product);
  let sampleMode = false;

  if (input.meta) {
    const schema = input.meta.schemaVersion;
    if (schema !== undefined && Number(schema) !== WORKBOOK_SCHEMA_VERSION) {
      push({
        level: 'error',
        code: 'unsupported-schema',
        message: `Workbook schema version ${schema} is not supported (expected ${WORKBOOK_SCHEMA_VERSION}).`,
      });
    }
    const scope = normalizeProductScope(input.meta.productScope);
    if (product && scope && scope !== 'unified' && scope !== product) {
      push({
        level: 'error',
        code: 'product-scope-mismatch',
        message: `This workbook belongs to the ${scope} product but the active workspace is ${product}.`,
      });
    }
    const mode = input.meta.exportMode ?? '';
    if (!(VALID_EXPORT_MODES as readonly string[]).includes(mode)) {
      push({ level: 'warning', code: 'unknown-export-mode', message: `Unknown export mode "${mode}".` });
    }
    sampleMode = mode === 'sample';
  } else {
    push({ level: 'warning', code: 'missing-meta', message: 'Workbook has no _meta sheet; headers are validated directly.' });
  }

  const validated: EntityValidation[] = [];
  const indexes = new Map<string, ExistingIndex>();
  const entityStates = new Map<string, any[]>();
  for (const entity of options.existingState ? Object.keys(options.existingState) : []) {
    const rows = (options.existingState as Record<string, any[]>)[entity];
    if (Array.isArray(rows)) entityStates.set(entity, rows);
  }
  for (const entity of ['contacts', 'properties', 'matters']) {
    const def = getPortabilityEntityBySheet(entity === 'contacts' ? 'Contacts' : entity === 'properties' ? 'Properties' : 'Matters');
    if (def) indexes.set(def.key, indexExisting(def, entityStates.get(def.key) ?? []));
  }

  for (const sheet of input.sheets) {
    if (sheet.name === META_SHEET_NAME) continue;
    const entity = getPortabilityEntityBySheet(sheet.name);
    if (!entity) {
      push({ level: 'error', code: 'unknown-sheet', entity: sheet.name, message: `Worksheet "${sheet.name}" does not match any importable entity.` });
      continue;
    }
    if (!entity.importable) {
      push({
        level: 'warning',
        code: 'export-only',
        entity: entity.key,
        message: `"${sheet.name}" is export-only (financial or file records); it was skipped.`,
      });
      continue;
    }

    const columns = entity.columns;
    const headerMatches = new Map<number, PortabilityColumn | 'recordId'>();
    const seenColumns = new Set<string>();
    const requiredSeen = new Set<string>();
    const ignoredColumns = new Set<string>();
    let recordIdIndex: number | null = null;

    sheet.headers.forEach((header, index) => {
      if (!header || !header.trim()) {
        push({ level: 'error', code: 'blank-header', entity: entity.key, column: header, message: `Column ${index + 1} has a blank header.` });
        return;
      }
      if (isRecordIdHeader(header)) {
        recordIdIndex = index;
        headerMatches.set(index, 'recordId');
        return;
      }
      const column = matchColumn(header, columns);
      if (!column) {
        push({
          level: 'error',
          code: 'unexpected-column',
          entity: entity.key,
          column: header,
          message: `"${header}" is not a recognised column for ${entity.label}.`,
        });
        return;
      }
      if (seenColumns.has(column.key)) {
        push({ level: 'error', code: 'duplicate-column', entity: entity.key, column: header, message: `Column "${header}" appears twice.` });
        return;
      }
      seenColumns.add(column.key);
      if (column.required) requiredSeen.add(column.key);
      headerMatches.set(index, column);
    });

    for (const column of columns) {
      if (column.required && !requiredSeen.has(column.key)) {
        push({
          level: 'error',
          code: 'missing-column',
          entity: entity.key,
          column: column.header,
          message: `Required column "${column.header}" is missing from ${sheet.name}.`,
        });
      }
    }

    if (issues.some((issue) => issue.level === 'error' && issue.entity === entity.key && issue.code !== 'row-error')) {
      // Structural header errors already make this sheet unusable; still parse
      // rows so the user sees the full extent of the damage, but cap it.
    }

    const index = indexes.get(entity.key) ?? indexExisting(entity, entityStates.get(entity.key) ?? []);
    indexes.set(entity.key, index);
    const seenNatural = new Map<string, number>();
    const seenRecordIds = new Map<string, number>();
    const rows: ValidatedRow[] = [];
    const dataRows = sheet.rows.slice(0, maxRowsPerEntity + 1);
    if (sheet.rows.length > maxRowsPerEntity) {
      push({ level: 'error', code: 'too-many-rows', entity: entity.key, message: `${sheet.name} has ${sheet.rows.length} rows; the limit is ${maxRowsPerEntity}.` });
    }

    dataRows.slice(0, maxRowsPerEntity).forEach((cells, rowOffset) => {
      const rowIndex = rowOffset + 2; // header is row 1
      const values: Record<string, unknown> = {};
      const resolvedReferences: Record<string, string> = {};
      let recordId = '';
      let rowHasError = false;

      if (cells.length > sheet.headers.length) {
        push({
          level: 'error',
          code: 'extra-cells',
          entity: entity.key,
          row: rowIndex,
          message: `Row ${rowIndex} has more cells than headers.`,
        });
        rowHasError = true;
      }

      for (let cellIndex = 0; cellIndex < sheet.headers.length; cellIndex++) {
        const matched = headerMatches.get(cellIndex);
        const raw = (cells[cellIndex] ?? '').trim();
        if (!matched) continue;
        if (matched === 'recordId') {
          recordId = raw;
          continue;
        }
        if (!isImportableColumn(matched)) {
          // Export-only columns (e.g. matters Next AdjournedDate, which is
          // owned by the proceedings transaction) are accepted and ignored.
          if (raw !== '' && !ignoredColumns.has(matched.key)) {
            ignoredColumns.add(matched.key);
            push({
              level: 'warning',
              code: 'export-only-column',
              entity: entity.key,
              row: rowIndex,
              column: matched.header,
              message: `"${matched.header}" is export-only and will be ignored by the import.`,
            });
          }
          continue;
        }
        const parsed = parseCell(matched, raw);
        if (!parsed.ok) {
          push({
            level: 'error',
            code: 'invalid-value',
            entity: entity.key,
            row: rowIndex,
            column: matched.header,
            message: `Row ${rowIndex}: "${matched.header}" ${parsed.error}.`,
          });
          rowHasError = true;
          continue;
        }
        if (raw === '' && matched.required) {
          push({
            level: 'error',
            code: 'required',
            entity: entity.key,
            row: rowIndex,
            column: matched.header,
            message: `Row ${rowIndex}: "${matched.header}" is required.`,
          });
          rowHasError = true;
          continue;
        }
        if (parsed.value !== undefined) values[matched.field] = parsed.value;
      }

      if (entity.naturalKey) {
        const primary = values[entity.naturalKey.field] ?? (entity.naturalKey.fallbackField ? values[entity.naturalKey.fallbackField] : '');
        const natural = normalizeNaturalKeyValue(primary, entity.naturalKey.normalize);
        if (natural) {
          // Ambiguity against EXISTING workspace records is a hard stop: two
          // contacts sharing an email must never be resolved by guessing.
          const existingIndex = indexes.get(entity.key) ?? indexExisting(entity, entityStates.get(entity.key) ?? []);
          indexes.set(entity.key, existingIndex);
          const candidates = existingIndex.byNaturalKey.get(natural) ?? [];
          if (candidates.length > 1) {
            push({
              level: 'error',
              code: 'ambiguous-natural-key',
              entity: entity.key,
              row: rowIndex,
              column: entity.naturalKey.normalize,
              message: `Row ${rowIndex}: ${entity.naturalKey.normalize} "${String(primary)}" matches ${candidates.length} existing ${entity.label.toLowerCase()} — resolve the ambiguity before importing.`,
            });
            rowHasError = true;
          }
          const previous = seenNatural.get(natural);
          if (previous !== undefined) {
            push({
              level: 'error',
              code: 'duplicate-natural-key',
              entity: entity.key,
              row: rowIndex,
              message: `Row ${rowIndex} repeats the ${entity.naturalKey.normalize} key already used on row ${previous}.`,
            });
            rowHasError = true;
          } else {
            seenNatural.set(natural, rowIndex);
          }
        }
      }

      if (recordId) {
        const previous = seenRecordIds.get(recordId);
        if (previous !== undefined) {
          push({
            level: 'error',
            code: 'duplicate-record-id',
            entity: entity.key,
            row: rowIndex,
            message: `Row ${rowIndex} repeats Record ID "${recordId}" from row ${previous}.`,
          });
          rowHasError = true;
        } else {
          seenRecordIds.set(recordId, rowIndex);
        }
      }

      for (const column of columns) {
        if (column.kind !== 'reference' || column.derived) continue;
        const rawValue = values[column.field];
        if (rawValue == null || String(rawValue).trim() === '') continue;
        const targetKey = REFERENCE_TARGETS[column.field];
        const target = targetKey ? getPortabilityEntityBySheet(
          targetKey === 'contacts' ? 'Contacts' : targetKey === 'properties' ? 'Properties' : targetKey === 'matters' ? 'Matters' : targetKey,
        ) : undefined;
        if (!target) {
          push({
            level: 'warning',
            code: 'unverifiable-reference',
            entity: entity.key,
            row: rowIndex,
            column: column.header,
            message: `Row ${rowIndex}: "${column.header}" references "${rawValue}" which cannot be verified here.`,
          });
          continue;
        }
        const targetIndex = indexes.get(target.key) ?? indexExisting(target, entityStates.get(target.key) ?? []);
        indexes.set(target.key, targetIndex);
        const asId = targetIndex.byId.get(String(rawValue));
        if (asId) {
          resolvedReferences[column.field] = recordIdOfValue(asId);
          continue;
        }
        if (target.naturalKey) {
          const normalized = normalizeNaturalKeyValue(rawValue, target.naturalKey.normalize);
          const candidates = targetIndex.byNaturalKey.get(normalized) ?? [];
          if (candidates.length === 1) {
            resolvedReferences[column.field] = recordIdOfValue(candidates[0]);
            continue;
          }
          if (candidates.length > 1) {
            push({
              level: 'error',
              code: 'ambiguous-reference',
              entity: entity.key,
              row: rowIndex,
              column: column.header,
              message: `Row ${rowIndex}: "${rawValue}" matches ${candidates.length} ${target.label.toLowerCase()} — resolve the ambiguity before importing.`,
            });
            rowHasError = true;
            continue;
          }
        }
        push({
          level: 'warning',
          code: 'unresolved-reference',
          entity: entity.key,
          row: rowIndex,
          column: column.header,
          message: `Row ${rowIndex}: "${column.header}" value "${rawValue}" does not match an existing ${target.label.toLowerCase()}.`,
        });
      }

      if (!rowHasError) {
        rows.push({ entity: entity.key, rowIndex, recordId, values, resolvedReferences });
      }
    });

    validated.push({ entity, rows });
  }

  return {
    ok: !issues.some((issue) => issue.level === 'error'),
    issues,
    entities: validated,
    meta: input.meta,
    sampleMode,
  };
}

function recordIdOfValue(row: any): string {
  const id = row?.id ?? row?._id;
  return id == null ? '' : String(id);
}

/** Wrap a single CSV sheet as a one-sheet workbook for the validator. */
export function csvAsWorkbook(entity: PortabilityEntity, csv: { headers: string[]; rows: string[][] }, meta?: Record<string, string>): ParsedWorkbook {
  const sheet: ParsedSheet = { name: entity.sheetName, headers: csv.headers, rows: csv.rows };
  const sheets: ParsedSheet[] = [sheet];
  if (meta) {
    sheets.unshift({
      name: META_SHEET_NAME,
      headers: ['Field', 'Value'],
      rows: Object.entries(meta).map(([key, value]) => [key, value]),
    });
  }
  return { sheets, meta: meta ?? null };
}

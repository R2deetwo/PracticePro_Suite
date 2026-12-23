/**
 * importService — file → parsed workbook → validated dry run.
 * ===========================================================================
 * Parsing is client-side. Nothing is sent to the server until the
 * administrator has reviewed the dry-run plan and confirmed the privacy
 * notice. Legacy binary .xls files and macro-enabled workbooks are rejected
 * with a clear message (never parsed).
 */

import { parseCsv, stripBom } from './csv';
import {
  csvAsWorkbook,
  validateWorkbook,
  type ValidationOptions,
  type WorkbookValidation,
} from './validation';
import { readXlsxFile, type ParsedWorkbook } from './xlsxReader';
import {
  WORKBOOK_SCHEMA_VERSION,
  getPortabilityEntityByKey,
  type PortabilityEntity,
} from './entityRegistry';

export const MAX_IMPORT_FILE_BYTES = 15 * 1024 * 1024;

export interface ParsedImport {
  workbook: ParsedWorkbook;
  format: 'xlsx' | 'csv';
  entity?: PortabilityEntity;
}

const REJECTED_EXTENSIONS: Record<string, string> = {
  '.xls': 'Legacy .xls workbooks are not supported. Save the file as .xlsx and try again.',
  '.xlsm': 'Macro-enabled workbooks are not accepted. Save the file as a plain .xlsx.',
  '.xlsb': 'Binary .xlsb workbooks are not supported. Save the file as .xlsx.',
  '.ods': 'OpenDocument spreadsheets are not supported. Export as .xlsx from LibreOffice.',
};

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.slice(dot).toLowerCase() : '';
}

function entityFromFilename(filename: string): PortabilityEntity | undefined {
  const base = filename.toLowerCase().replace(/\.[^.]+$/, '').replace(/[^a-z0-9]/g, '');
  return getPortabilityEntityByKey(base)
    ?? getPortabilityEntityByKey(base.replace(/s$/, ''))
    ?? undefined;
}

/** Parse a CSV text as one entity sheet (also used directly by tests). */
export function parseCsvImport(text: string, entityKey: string): ParsedImport {
  const entity = getPortabilityEntityByKey(entityKey);
  if (!entity) throw new Error(`Unknown import entity "${entityKey}".`);
  const csv = parseCsv(stripBom(text));
  if (csv.headers.length === 0) throw new Error('The CSV file is empty.');
  const workbook = csvAsWorkbook(entity, csv, {
    schemaVersion: String(WORKBOOK_SCHEMA_VERSION),
    exportMode: 'live',
    formatVersion: '1',
  });
  return { workbook, format: 'csv', entity };
}

/** Parse an uploaded .xlsx or .csv file. */
export async function parseImportFile(file: File, entityKey?: string): Promise<ParsedImport> {
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    throw new Error(`"${file.name}" is too large (${Math.round(file.size / 1024 / 1024)} MB; limit 15 MB).`);
  }
  const ext = extensionOf(file.name);
  if (REJECTED_EXTENSIONS[ext]) throw new Error(REJECTED_EXTENSIONS[ext]);
  if (ext === '.csv') {
    const key = entityKey ?? entityFromFilename(file.name)?.key;
    if (!key) throw new Error('Select the entity this CSV contains before importing.');
    const text = await file.text();
    return parseCsvImport(text, key);
  }
  if (ext !== '.xlsx') {
    throw new Error('Unsupported file type. Import a .xlsx workbook or a .csv file.');
  }
  const workbook = await readXlsxFile(file);
  return { workbook, format: 'xlsx' };
}

/** Validate a parsed import against the catalog and the current workspace. */
export function validateImport(
  parsed: ParsedImport,
  options: ValidationOptions,
): WorkbookValidation {
  return validateWorkbook(parsed.workbook, options);
}

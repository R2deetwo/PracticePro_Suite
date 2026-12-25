/**
 * csv — RFC-4180 parsing and formula-safe formatting for the portability engine.
 * ===========================================================================
 * The existing `src/utils/csvExport.ts` already owns the cell-quoting rule used
 * by the report suites; this module reuses it and adds what a portability
 * engine needs: a correct parser (the legacy roster parser toggles on every
 * quote character and cannot read escaped quotes), BOM handling, and formula
 * neutralisation for CSV exports.
 *
 * FORMULA-INJECTION POLICY
 *   A CSV cell whose raw string value starts with '=', '+', '-', '@' (or a
 *   tab/CR) is prefixed with an apostrophe. Excel then treats the cell as
 *   text and never evaluates it. The apostrophe is not displayed by Excel and
 *   the stored value is untouched — only the exported representation changes.
 *   XLSX exports do not need this because every cell is written as an inline
 *   string (t="inlineStr"), which is a text cell by definition.
 */

import { csvField } from '../utils/csvExport';

export const CSV_BOM = '\uFEFF';

/** Strip a leading UTF-8 BOM from file text (Excel writes one by default). */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Prefix dangerous leading characters so a CSV cell is never a formula. */
export function neutralizeFormula(value: unknown): unknown {
  if (typeof value !== 'string' || value.length === 0) return value;
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** Quote one value for CSV, neutralising formula triggers in string cells. */
export function csvCell(value: unknown): string {
  return csvField(neutralizeFormula(value));
}

/** Build a complete RFC-4180 CSV document (CRLF rows, no BOM). */
export function toCsv(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  const lines = [headers.map((h) => csvField(h)).join(',')];
  for (const row of rows) {
    lines.push(row.map((v) => csvCell(v)).join(','));
  }
  return lines.join('\r\n');
}

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
}

/**
 * Parse RFC-4180 CSV: double quotes escaped by doubling, CRLF or LF rows,
 * trailing newline tolerated. Throws on an unterminated quoted field.
 */
export function parseCsv(text: string): ParsedCsv {
  const src = stripBom(text);
  const records: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\r') {
      if (src[i + 1] === '\n') i += 1;
      row.push(field);
      records.push(row);
      row = [];
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\n') {
      row.push(field);
      records.push(row);
      row = [];
      field = '';
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (inQuotes) throw new Error('Malformed CSV: unterminated quoted field.');
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    records.push(row);
  }

  if (records.length === 0) return { headers: [], rows: [] };
  const [headers, ...rows] = records;
  return { headers: headers.map((h) => h.trim()), rows };
}

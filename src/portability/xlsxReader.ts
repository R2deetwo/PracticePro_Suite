/**
 * xlsxReader — strict OOXML workbook reader (JSZip + DOMParser, no new deps).
 * ===========================================================================
 * Reads the workbook shapes this application produces and the shapes Excel
 * and Google Sheets produce for them: shared strings, inline strings, cached
 * formula results, booleans, numbers and dates as serial values.
 *
 * SECURITY / RESOURCE LIMITS (the advisory requires bounded parsing):
 *   - file size, part count, sheet count, rows per sheet, cells per row and
 *     shared-string count are capped;
 *   - formulas are NEVER evaluated — only the cached result is read;
 *   - macros and embedded objects are not loaded (the package parts are
 *     simply ignored); a file that is not a valid .xlsx package is rejected;
 *   - XML parsing errors reject the whole file.
 *
 * DOMParser is available in browsers and in the jsdom test environment. A
 * missing parser is reported honestly instead of falling back to regex.
 */

import JSZip from 'jszip';
import { META_SHEET_NAME } from './entityRegistry';

export interface ParsedSheet {
  name: string;
  headers: string[];
  /** Raw cell text, exactly as stored (numbers remain strings). */
  rows: string[][];
}

export interface ParsedWorkbook {
  sheets: ParsedSheet[];
  /** The _meta sheet as key/value pairs, when present. */
  meta: Record<string, string> | null;
}

export interface ReadLimits {
  maxFileBytes: number;
  maxParts: number;
  maxSheets: number;
  maxRowsPerSheet: number;
  maxCellsPerRow: number;
  maxSharedStrings: number;
  maxPartChars: number;
}

export const DEFAULT_READ_LIMITS: ReadLimits = {
  maxFileBytes: 15 * 1024 * 1024,
  maxParts: 200,
  maxSheets: 40,
  maxRowsPerSheet: 20000,
  maxCellsPerRow: 200,
  maxSharedStrings: 200000,
  maxPartChars: 8 * 1024 * 1024,
};

function parseXml(text: string, part: string): Document {
  if (typeof DOMParser === 'undefined') {
    throw new Error('XLSX parsing requires a DOM parser (browser or jsdom).');
  }
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error(`Malformed workbook part: ${part}`);
  }
  return doc;
}

function textOf(element: Element | null | undefined): string {
  return element?.textContent ?? '';
}

function columnIndexOf(reference: string): number {
  const letters = reference.match(/^[A-Z]+/i)?.[0] ?? '';
  let index = 0;
  for (const ch of letters.toUpperCase()) {
    index = index * 26 + (ch.charCodeAt(0) - 64);
  }
  return Math.max(0, index - 1);
}

async function readPart(zip: JSZip, name: string, limits: ReadLimits): Promise<string> {
  const entry = zip.file(name);
  if (!entry || entry.dir) throw new Error(`Workbook part missing: ${name}`);
  const declared = (entry as any)._data?.uncompressedSize;
  if (typeof declared === 'number' && declared > limits.maxPartChars * 2) {
    throw new Error(`Workbook part too large: ${name}`);
  }
  const text = await entry.async('string');
  if (text.length > limits.maxPartChars) {
    throw new Error(`Workbook part too large: ${name}`);
  }
  return text;
}

function sharedStrings(zip: JSZip, limits: ReadLimits): Promise<string[]> {
  if (!zip.file('xl/sharedStrings.xml')) return Promise.resolve([]);
  return readPart(zip, 'xl/sharedStrings.xml', limits).then((text) => {
    const doc = parseXml(text, 'xl/sharedStrings.xml');
    const items = Array.from(doc.getElementsByTagName('si'));
    if (items.length > limits.maxSharedStrings) {
      throw new Error('Workbook has too many shared strings.');
    }
    return items.map((si) => Array.from(si.getElementsByTagName('t')).map(textOf).join(''));
  });
}

/** Read one worksheet into a row matrix. */
async function readSheet(
  zip: JSZip,
  path: string,
  shared: string[],
  limits: ReadLimits,
): Promise<string[][]> {
  const text = await readPart(zip, path, limits);
  const doc = parseXml(text, path);
  const rowElements = Array.from(doc.getElementsByTagName('row'));
  if (rowElements.length > limits.maxRowsPerSheet) {
    throw new Error(`Worksheet ${path} has too many rows.`);
  }
  const matrix: string[][] = [];
  for (const rowEl of rowElements) {
    const cells = Array.from(rowEl.getElementsByTagName('c'));
    if (cells.length > limits.maxCellsPerRow) {
      throw new Error(`Worksheet ${path} has too many cells in a row.`);
    }
    const rowNumber = Number(rowEl.getAttribute('r') || matrix.length + 1);
    while (matrix.length < rowNumber - 1) matrix.push([]);
    const out: string[] = [];
    for (const cellEl of cells) {
      const ref = cellEl.getAttribute('r') ?? '';
      const index = columnIndexOf(ref);
      const type = cellEl.getAttribute('t') ?? '';
      const v = textOf(cellEl.getElementsByTagName('v')[0]);
      let value = '';
      if (type === 's') {
        const idx = Number(v);
        value = Number.isInteger(idx) ? (shared[idx] ?? '') : '';
      } else if (type === 'inlineStr') {
        value = Array.from(cellEl.getElementsByTagName('t')).map(textOf).join('');
      } else {
        value = v;
      }
      while (out.length < index) out.push('');
      out[index] = value;
    }
    matrix.push(out);
  }
  return matrix;
}

function metaFromRows(rows: string[][]): Record<string, string> | null {
  if (rows.length === 0) return null;
  const meta: Record<string, string> = {};
  for (const row of rows) {
    if (row.length >= 2 && row[0]) meta[row[0].trim()] = row[1] ?? '';
  }
  return Object.keys(meta).length > 0 ? meta : null;
}

/** Parse an .xlsx package (ArrayBuffer or Uint8Array) into sheets. */
export async function readXlsx(
  data: ArrayBuffer | Uint8Array,
  limits: ReadLimits = DEFAULT_READ_LIMITS,
): Promise<ParsedWorkbook> {
  const bytes = data instanceof Uint8Array ? data.byteLength : data.byteLength;
  if (bytes > limits.maxFileBytes) {
    throw new Error(`Workbook is too large (${Math.round(bytes / 1024 / 1024)} MB; limit ${Math.round(limits.maxFileBytes / 1024 / 1024)} MB).`);
  }
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data as any);
  } catch {
    throw new Error('This file is not a valid .xlsx workbook.');
  }
  const names = Object.keys(zip.files).filter((name) => !zip.files[name].dir);
  if (names.length > limits.maxParts) throw new Error('Workbook has too many parts.');
  if (!zip.file('xl/workbook.xml') || !zip.file('[Content_Types].xml')) {
    throw new Error('This file is not a valid .xlsx workbook.');
  }

  const workbookDoc = parseXml(await readPart(zip, 'xl/workbook.xml', limits), 'xl/workbook.xml');
  const sheetEls = Array.from(workbookDoc.getElementsByTagName('sheet'));
  if (sheetEls.length === 0) throw new Error('Workbook contains no worksheets.');
  if (sheetEls.length > limits.maxSheets) throw new Error('Workbook has too many worksheets.');

  const relsDoc = parseXml(await readPart(zip, 'xl/_rels/workbook.xml.rels', limits), 'xl/_rels/workbook.xml.rels');
  const rels = new Map<string, string>();
  for (const rel of Array.from(relsDoc.getElementsByTagName('Relationship'))) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    if (id && target) rels.set(id, target);
  }

  const shared = await sharedStrings(zip, limits);
  const sheets: ParsedSheet[] = [];
  for (const sheetEl of sheetEls) {
    const name = sheetEl.getAttribute('name') ?? 'Sheet';
    const relId = sheetEl.getAttribute('r:id') ?? sheetEl.getAttribute('id') ?? '';
    const target = rels.get(relId);
    if (!target) throw new Error(`Worksheet "${name}" has no relationship target.`);
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    const matrix = await readSheet(zip, path, shared, limits);
    const headers = (matrix[0] ?? []).map((h) => h.trim());
    const rows = matrix.slice(1).filter((r) => r.some((cell) => cell.trim() !== ''));
    sheets.push({ name, headers, rows });
  }

  const metaSheet = sheets.find((sheet) => sheet.name === META_SHEET_NAME);
  return {
    sheets,
    meta: metaSheet ? metaFromRows([metaSheet.headers, ...metaSheet.rows]) : null,
  };
}

/** Convenience: read a File and return the parsed workbook. */
export async function readXlsxFile(file: File, limits: ReadLimits = DEFAULT_READ_LIMITS): Promise<ParsedWorkbook> {
  if (file.size > limits.maxFileBytes) {
    throw new Error(`"${file.name}" is too large (${Math.round(file.size / 1024 / 1024)} MB; limit ${Math.round(limits.maxFileBytes / 1024 / 1024)} MB).`);
  }
  const buffer = await file.arrayBuffer();
  return readXlsx(buffer, limits);
}

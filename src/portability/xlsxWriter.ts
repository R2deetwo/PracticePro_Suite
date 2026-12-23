/**
 * xlsxWriter — multi-sheet OOXML workbook writer (JSZip, no new dependency).
 * ===========================================================================
 * The repository already ships a proven minimal OOXML writer for the tax pack
 * (`src/utils/taxPackExport.ts`). This module generalises that pattern for the
 * portability engine: multiple sheets, typed cells, safe inline strings and a
 * deterministic package structure that Microsoft Excel and Google Sheets open.
 *
 * SECURITY
 *   - Every text cell is written as t="inlineStr", so a value beginning with
 *     '=' can never become a formula. Formulas are never evaluated here.
 *   - Numbers/booleans are typed cells; strings are inline strings.
 *   - No macros, no external links, no embedded objects are emitted.
 *
 * Why not exceljs? The published package unpacks to ~21.8 MB and would
 * duplicate a writer that already exists; see the readiness report §6.
 */

import JSZip from 'jszip';

export interface XlsxSheet {
  name: string;
  headers: readonly string[];
  rows: ReadonlyArray<ReadonlyArray<unknown>>;
}

function xmlEscape(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function columnName(index: number): string {
  let name = '';
  let current = index + 1;
  while (current > 0) {
    const remainder = (current - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    current = Math.floor((current - 1) / 26);
  }
  return name;
}

function cellXml(reference: string, value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${reference}"><v>${value}</v></c>`;
  }
  if (typeof value === 'boolean') {
    return `<c r="${reference}" t="b"><v>${value ? 1 : 0}</v></c>`;
  }
  if (value === null || value === undefined) {
    return `<c r="${reference}"/>`;
  }
  return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/**
 * Build a real .xlsx Blob. Sheet names are sanitised to Excel's 31-character
 * limit; invalid path characters are replaced.
 */
export async function buildXlsx(sheets: XlsxSheet[]): Promise<Blob> {
  if (sheets.length === 0) throw new Error('A workbook needs at least one worksheet.');
  const zip = new JSZip();
  const safeSheets = sheets.map((sheet) => ({
    ...sheet,
    name: sheet.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet',
  }));

  zip.file('[Content_Types].xml', [
    XML_HEAD,
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    ...safeSheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`),
    '</Types>',
  ].join(''));

  zip.file('_rels/.rels', `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);

  zip.file('xl/workbook.xml', [
    XML_HEAD,
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>',
    ...safeSheets.map((sheet, index) => `<sheet name="${xmlEscape(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`),
    '</sheets></workbook>',
  ].join(''));

  zip.file('xl/_rels/workbook.xml.rels', [
    XML_HEAD,
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    ...safeSheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`),
    '</Relationships>',
  ].join(''));

  safeSheets.forEach((sheet, index) => {
    const matrix = [sheet.headers.map((h) => h), ...sheet.rows];
    const rowsXml = matrix.map((row, rowIndex) => {
      const cells = row.map((value, colIndex) => cellXml(`${columnName(colIndex)}${rowIndex + 1}`, value)).join('');
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    }).join('');
    zip.file(
      `xl/worksheets/sheet${index + 1}.xml`,
      `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`,
    );
  });

  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** Web download via the standard anchor mechanism. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

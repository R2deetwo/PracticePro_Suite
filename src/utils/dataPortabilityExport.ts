/**
 * dataPortabilityExport — CSV/ZIP data portability (owner brief 2026-12-15).
 * ─────────────────────────────────────────────────────────────────────────────
 * Lawyers and non-technical users cannot work with raw `.json` dumps, so the
 * Data Portability surface (Settings → Data & Export) exports SPREADSHEETS:
 *
 *   • a single category/table  → one clean `.csv` (matters.csv, contacts.csv,
 *     properties.csv, invoices.csv, tasks.csv, …);
 *   • the full workspace bundle → a `.zip` archive of those categorized CSVs
 *     plus a plain-text README.txt manifest explaining what each file holds.
 *
 * Every CSV carries a UTF-8 BOM (\uFEFF) so Microsoft Excel and Google Sheets
 * open the Naira symbol (₦) and other text cleanly instead of mojibake.
 * Cell building reuses the report suite's RFC-4180 quoting (utils/csvExport).
 *
 * Columns are CURATED per entity (human-readable headers, a stable order,
 * nested values flattened to compact JSON) — not a raw key dump. Values pass
 * through exactly as stored; nothing is computed or invented here.
 *
 * DATA-PORTABILITY UPGRADE (2026-12-23): this module is now the legacy CSV/ZIP
 * adapter over the ONE shared catalog in src/portability/entityRegistry.ts.
 * XLSX exports, templates, sample workbooks and local backups use the catalog
 * directly (src/portability/exportService.ts). Do not add a second catalog.
 */

import JSZip from 'jszip';
import { csvField, downloadCsv } from './csvExport';
import { PORTABILITY_CATALOG } from '../portability/entityRegistry';
import { displayValue } from '../portability/columnValues';

/** Render one spreadsheet cell: scalars as-is, objects/arrays as compact JSON. */
export function toCell(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'object') {
        try {
            return JSON.stringify(value);
        } catch {
            return String(value);
        }
    }
    return String(value);
}

export interface PortabilityColumn {
    /** Human-readable column header. */
    header: string;
    /** Pulls the value from a row (nested paths allowed; unknown → ''). */
    value: (row: any) => unknown;
}

export interface PortabilityEntityDef {
    /** The AppState table key ('matters', 'contacts', …). */
    key: string;
    /** Download filename inside the bundle and for single-category exports. */
    file: string;
    /** Short UI label (single-category buttons, README). */
    label: string;
    /** One-line README description of what the file contains. */
    description: string;
    /** Curated, ordered columns. */
    columns: PortabilityColumn[];
    /** Product gate: 'legal' hides the entity on Atrium, 'property' on Vega. */
    product?: 'legal' | 'property';
}

/**
 * The legacy entity list, derived from the shared catalog so CSV, ZIP, XLSX,
 * templates and backups can never drift apart. Display rendering is the
 * shared `displayValue` rule (booleans Yes/No, arrays joined, nested paths).
 */
export const PORTABILITY_ENTITIES: PortabilityEntityDef[] = PORTABILITY_CATALOG.map((entity) => ({
    key: entity.key,
    file: entity.file,
    label: entity.label,
    description: entity.description,
    ...(entity.product ? { product: entity.product } : {}),
    columns: entity.columns.map((column) => ({
        header: column.header,
        value: (row: any) => displayValue(column, row),
    })),
}));

/** Look up an entity definition by its AppState table key. */
export function getPortabilityEntity(key: string): PortabilityEntityDef | undefined {
    return PORTABILITY_ENTITIES.find((e) => e.key === key);
}

/**
 * Formula-injection guard for CSV: a string cell that starts with '=', '+',
 * '-', '@' (or a tab/CR) is prefixed with an apostrophe so Excel treats it
 * as text. Numbers are untouched; the stored value never changes.
 */
function csvSafeCell(value: unknown): string {
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(value)) return `'${value}`;
    return toCell(value);
}

/** Build the CSV body (header row + data rows, RFC-4180, CRLF). No BOM. */
export function buildEntityCsv(def: PortabilityEntityDef, rows: unknown[]): string {
    const lines = [def.columns.map((c) => csvField(c.header)).join(',')];
    for (const row of rows || []) {
        lines.push(def.columns.map((c) => csvField(csvSafeCell(c.value(row)))).join(','));
    }
    return lines.join('\r\n');
}

/** CSV with the UTF-8 BOM — the exact bytes that ship inside the ZIP. */
export function entityCsvWithBom(def: PortabilityEntityDef, rows: unknown[]): string {
    return `\uFEFF${buildEntityCsv(def, rows)}`;
}

/** Single-category export: download one clean `.csv` (e.g. matters.csv). */
export function downloadEntityCsv(key: string, rows: unknown[]): void {
    const def = getPortabilityEntity(key);
    if (!def) throw new Error(`Unknown export category: ${key}`);
    downloadCsv(def.file, buildEntityCsv(def, rows));
}

export interface PortabilityBundleMeta {
    firmName?: string;
    firmId?: string;
    product?: string;
    exportedBy?: string;
}

/** The categories included in a bundle: product-appropriate, non-empty tables. */
export function collectPortabilityCategories(
    state: Record<string, any>,
    product?: string,
): Array<{ def: PortabilityEntityDef; rows: unknown[] }> {
    // Firm records carry either the capability names (legal/property/unified)
    // or the brand names (vega/atrium) — normalize to the capability set.
    const normalized =
        product === 'vega' ? 'legal'
        : product === 'atrium' ? 'property'
        : (product as 'legal' | 'property' | 'unified' | undefined);
    return PORTABILITY_ENTITIES.filter((def) => {
        if (!def.product) return true;
        if (def.product === 'legal') return normalized === 'legal' || normalized === 'unified' || normalized === undefined;
        return normalized === 'property' || normalized === 'unified' || normalized === undefined;
    })
        .map((def) => ({ def, rows: (state as any)[def.key] || [] }))
        .filter(({ rows }) => Array.isArray(rows) && rows.length > 0);
}

/** The README.txt manifest shipped at the root of the bundle. */
export function buildPortabilityReadme(
    categories: Array<{ def: PortabilityEntityDef; rows: unknown[] }>,
    meta: PortabilityBundleMeta,
): string {
    const exportedAt = new Date();
    const lines: string[] = [
        'PRACTICEPRO DATA EXPORT',
        '=======================',
        `Exported: ${exportedAt.toISOString()}`,
        meta.firmName ? `Firm: ${meta.firmName}` : '',
        meta.firmId ? `Firm ID: ${meta.firmId}` : '',
        meta.product ? `Product: ${meta.product}` : '',
        meta.exportedBy ? `Exported by: ${meta.exportedBy}` : '',
        '',
        'This archive contains your workspace data as categorized CSV',
        'spreadsheets. The files are UTF-8 with a BOM, so they open cleanly',
        'in Microsoft Excel and Google Sheets (Naira amounts and text render',
        'correctly). Empty categories are omitted.',
        '',
        'FILES',
        '-----',
    ].filter((l) => l !== '');
    for (const { def, rows } of categories) {
        lines.push(`${def.file} (${rows.length} row${rows.length === 1 ? '' : 's'}) — ${def.description}`);
    }
    lines.push(
        '',
        'NOTES',
        '-----',
        '• Values are exported exactly as stored in PracticePro.',
        '• The XLSX export (Settings → Data & Export) adds a Record ID column',
        '  to every sheet so rows can be cross-referenced across files.',
        '• This export is a snapshot for your records — restoring it back',
        '  into PracticePro is not an automated process.',
    );
    return lines.join('\r\n');
}

/** Full workspace bundle: a `.zip` of categorized CSVs + README.txt. */
export async function downloadPortabilityZip(
    state: Record<string, any>,
    meta: PortabilityBundleMeta,
): Promise<string> {
    const categories = collectPortabilityCategories(state, meta.product);
    const zip = new JSZip();
    zip.file('README.txt', buildPortabilityReadme(categories, meta));
    for (const { def, rows } of categories) {
        zip.file(def.file, entityCsvWithBom(def, rows));
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const filename = `practicepro-export-${new Date().toISOString().split('T')[0]}.zip`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return filename;
}

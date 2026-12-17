/**
 * PP Sheets integration contract (owner brief 2026-12-17 §7).
 * ─────────────────────────────────────────────────────────────────────────────
 * PP Sheets — the in-app spreadsheet workspace — is a SEPARATE, later
 * implementation. This module is the CONTRACT between Financials and that
 * future app: every financial dataset that should be openable in PP Sheets
 * is expressed as a `SheetsDataset`, and the existing CSV exports already
 * flow through it, so the day PP Sheets lands it consumes the same shape
 * without rewriting Financials.
 *
 * Rules baked into the contract (brief §8–§9):
 *   - Datasets are SNAPSHOTS: `mode: 'snapshot'` and a generation timestamp.
 *     Editing a spreadsheet made from a dataset must never write back to the
 *     authoritative financial records.
 *   - Provenance is mandatory: which product, module and source produced
 *     the rows, so a spreadsheet can always say where its data came from.
 *   - Columns carry a type so the future grid can format dates, currency
 *     and numbers without guessing. Values are the SAME values the source
 *     view renders — nothing is recomputed here.
 */

export type SheetsColumnType = 'string' | 'number' | 'currency' | 'date' | 'boolean';

export interface SheetsColumn {
    key: string;
    label: string;
    type: SheetsColumnType;
}

export interface SheetsProvenance {
    /** Which product surface the data came from: 'vega' | 'atrium' | 'komplete'. */
    product: string;
    /** The Financials area, e.g. 'reports' | 'ledger' | 'reconciliation'. */
    module: string;
    /** The specific source, e.g. 'rentRoll' | 'financial-ledger' | 'unallocated-queue'. */
    source: string;
    /** Optional entity scope (property, client, matter) when the view is scoped. */
    entity?: string;
    /** Optional reporting period label the view was filtered to. */
    period?: string;
    /** ISO timestamp of snapshot generation. */
    generatedAt: string;
    /** Snapshots only for now — PP Sheets edits never touch source records. */
    mode: 'snapshot';
}

export interface SheetsDataset {
    /** Human document name, e.g. "Rent roll — snapshot". */
    name: string;
    columns: SheetsColumn[];
    /** Row objects keyed by column.key; values verbatim from the source view. */
    rows: Record<string, unknown>[];
    provenance: SheetsProvenance;
}

export function buildSheetsDataset(
    name: string,
    columns: SheetsColumn[],
    rows: Record<string, unknown>[],
    provenance: Omit<SheetsProvenance, 'generatedAt' | 'mode'> & { generatedAt?: string },
): SheetsDataset {
    return {
        name,
        columns,
        rows,
        provenance: {
            ...provenance,
            generatedAt: provenance.generatedAt ?? new Date().toISOString(),
            mode: 'snapshot',
        },
    };
}

/** Column keys in declared order — the CSV/export column contract. */
export function sheetsColumnKeys(dataset: SheetsDataset): string[] {
    return dataset.columns.map((c) => c.key);
}

/** Header labels in declared order (for CSV export or a future grid header). */
export function sheetsColumnLabels(dataset: SheetsDataset): string[] {
    return dataset.columns.map((c) => c.label);
}

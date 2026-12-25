/**
 * exportService — workbook assembly for live exports, templates and backups.
 * ===========================================================================
 * All three surfaces share one contract: a leading _meta sheet describing
 * schema version, product scope, export mode, time and dataset coverage; one
 * sheet per entity with a stable Record ID column and curated headers.
 *
 * HONESTY RULES
 *   - A local backup is built from local application data only. It never
 *     calls Convex snapshot/export infrastructure, and its manifest states the
 *     last cloud synchronisation and whether the copy may be stale.
 *   - A live export built from application state can be truncated by the
 *     getFirmData caps; the manifest carries the coverage/overflow note so a
 *     user is never told an incomplete export is complete.
 *   - Binary attachments are never included.
 */

import { isNativePlatform } from '../utils/capacitor';
import {
  META_SHEET_NAME,
  SAMPLE_PROVENANCE,
  WORKBOOK_SCHEMA_VERSION,
  entitiesForProduct,
  importableEntities,
  type PortabilityEntity,
} from './entityRegistry';
import { buildXlsx, downloadBlob, type XlsxSheet } from './xlsxWriter';
import { buildSampleSheets, entitySheetsFor } from './sampleData';

export interface WorkbookMeta {
  product?: string;
  firmName?: string;
  firmId?: string;
  exportedBy?: string;
  mode: 'live' | 'sample' | 'template' | 'backup';
  coverage?: string;
  lastCloudSyncAt?: string | null;
  stale?: boolean;
  notice?: string;
}

export function metaSheet(meta: WorkbookMeta): XlsxSheet {
  return {
    name: META_SHEET_NAME,
    headers: ['Field', 'Value'],
    rows: [
      ['schemaVersion', String(WORKBOOK_SCHEMA_VERSION)],
      ['formatVersion', '1'],
      ['productScope', meta.product ?? ''],
      ['exportedAt', new Date().toISOString()],
      ['exportMode', meta.mode],
      ...(meta.firmName ? [['firmName', meta.firmName]] : []),
      ...(meta.firmId ? [['firmId', meta.firmId]] : []),
      ...(meta.exportedBy ? [['exportedBy', meta.exportedBy]] : []),
      ...(meta.coverage ? [['coverage', meta.coverage]] : []),
      ...(meta.lastCloudSyncAt !== undefined ? [['lastCloudSyncAt', meta.lastCloudSyncAt ?? 'never']] : []),
      ...(meta.stale !== undefined ? [['stale', meta.stale ? 'Yes' : 'No']] : []),
      ...(meta.mode === 'sample' ? [['sampleProvenance', SAMPLE_PROVENANCE]] : []),
      ...(meta.notice ? [['notice', meta.notice]] : []),
    ],
  };
}

function coverageOf(state: Record<string, any[]>, entities: PortabilityEntity[], overflowTables?: string[]): string {
  let tables = 0;
  let rows = 0;
  for (const entity of entities) {
    const list = state[entity.key];
    if (Array.isArray(list) && list.length > 0) {
      tables += 1;
      rows += list.length;
    }
  }
  const base = `${tables} tables, ${rows} rows`;
  return overflowTables && overflowTables.length > 0
    ? `${base}; truncated at the application row cap: ${overflowTables.join(', ')}`
    : base;
}

/** Full live export: one sheet per non-empty product-appropriate entity. */
export function buildLiveSheets(
  state: Record<string, any[]>,
  meta: WorkbookMeta,
  overflowTables?: string[],
): XlsxSheet[] {
  const entities = entitiesForProduct(meta.product);
  return [
    metaSheet({ ...meta, coverage: meta.coverage ?? coverageOf(state, entities, overflowTables) }),
    ...entitySheetsFor(state, entities),
  ];
}

/** Blank template workbook: headers only, for the importable entities. */
export function buildTemplateSheets(product?: string, entityKeys?: string[]): XlsxSheet[] {
  const allowed = importableEntities().filter((entity) => entitiesForProduct(product).includes(entity));
  const chosen = entityKeys && entityKeys.length > 0 ? allowed.filter((entity) => entityKeys.includes(entity.key)) : allowed;
  return [
    metaSheet({
      product,
      mode: 'template',
      notice: 'Blank template. Fill the rows and import; Record ID blank creates a new record.',
    }),
    ...chosen.map((entity) => ({
      name: entity.sheetName,
      headers: ['Record ID', ...entity.columns.map((c) => c.header)],
      rows: [] as never[][],
    })),
  ];
}

/** Local backup: local data only, with the synchronisation manifest. */
export function buildBackupSheets(
  state: Record<string, any[]>,
  meta: WorkbookMeta,
  overflowTables?: string[],
): XlsxSheet[] {
  const entities = entitiesForProduct(meta.product);
  return [
    metaSheet({
      ...meta,
      coverage: meta.coverage ?? coverageOf(state, entities, overflowTables),
      notice: meta.notice ?? "Built from this device's local application data. It never calls a Convex snapshot export and is not a cloud backup.",
    }),
    ...entitySheetsFor(state, entities),
  ];
}

/** Sample dataset workbook (fictitious, marked by the import pipeline). */
export function buildSampleWorkbook(product?: string): XlsxSheet[] {
  return buildSampleSheets(product);
}

export async function workbookBlob(sheets: XlsxSheet[]): Promise<Blob> {
  return buildXlsx(sheets);
}

export type SaveOutcome = 'web' | 'native-share' | 'native-fallback';

/**
 * Save a workbook. Web uses the standard download; a native build tries the
 * Web Share API when it supports files (the Capacitor Filesystem/Share plugins
 * are not installed in this build — see readiness report §6) and otherwise
 * falls back to the anchor download so the caller can report honestly.
 */
export async function saveWorkbook(sheets: XlsxSheet[], filename: string): Promise<SaveOutcome> {
  const blob = await workbookBlob(sheets);
  if (isNativePlatform()) {
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
      share?: (data: ShareData) => Promise<void>;
    };
    try {
      if (nav.canShare && nav.share) {
        const file = new File([blob], filename, { type: blob.type });
        if (nav.canShare({ files: [file] })) {
          await nav.share({ files: [file], title: filename });
          return 'native-share';
        }
      }
    } catch {
      // User cancelled or share is unavailable — fall through to download.
    }
    downloadBlob(blob, filename);
    return 'native-fallback';
  }
  downloadBlob(blob, filename);
  return 'web';
}

export function datedFilename(prefix: string): string {
  const day = new Date().toISOString().slice(0, 10);
  return `${prefix}-${day}.xlsx`;
}

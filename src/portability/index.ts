/**
 * portability — public surface of the shared data-portability engine.
 * ===========================================================================
 * One import path for the catalog, workbook contract, XLSX reader/writer,
 * CSV parser, validator, change planner, sample generator and export/import
 * services. New UI code imports from here; the legacy CSV/ZIP adapter lives
 * in src/utils/dataPortabilityExport.ts and consumes the same catalog.
 */

export * from './entityRegistry';
export * from './columnValues';
export * from './csv';
export * from './xlsxWriter';
export * from './xlsxReader';
export * from './validation';
export * from './plan';
export * from './sampleData';
export * from './exportService';
export * from './importService';

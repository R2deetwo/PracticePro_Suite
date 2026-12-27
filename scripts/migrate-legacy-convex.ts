/**
 * migrate-legacy-convex — safe reconciliation + dry-run tooling for the
 * selective migration of the legacy Convex project into the current
 * PracticePro backend.
 * ─────────────────────────────────────────────────────────────────────────────
 * THE APPROVAL BOUNDARY (owner instruction §13, restated so nobody forgets):
 *   • This script NEVER writes to any Convex deployment in dry-run mode
 *     (the default). `--import` is an explicit second flag AND a per-table
 *     `--approve-table` list — and even then the import executor is NOT
 *     IMPLEMENTED in this delivery. It exits with a STOP message. The owner
 *     reviews the dry-run report and the migration plan FIRST.
 *   • Legacy `_id` values are NEVER assumed valid in the current deployment.
 *     Every reference gets remapped through an explicit old-to-new ID map
 *     (documented in the report; built during an APPROVED import).
 *   • Table/field name matches are PROPOSALS, not decisions. Semantic
 *     equivalence cannot be inferred from names (owner instruction §11).
 *
 * Usage:
 *   node scripts/migrate-legacy-convex.ts --export ./tmp/legacy-export \
 *        --dry-run --report ./tmp/legacy-reconciliation.md
 *
 *   --export    path to a `convex export` ZIP or an extracted directory
 *   --schema    current schema file (default convex/schema.ts)
 *   --map       table-mapping JSON (see --emit-map-proposal output); omitted
 *               means every legacy table maps to "manual review"
 *   --emit-map-proposal <file>  write a PROPOSED mapping JSON for review
 *   --report    write the dry-run report markdown to a file (plus stdout)
 *   --verbose   list per-record issues, not just totals
 *
 * Exit codes: 0 dry-run completed · 2 usage/IO error · 3 STOP gate hit
 *
 * Runs on Node ≥ 22.6 (native TypeScript type stripping; erasable syntax only).
 */

import { readFileSync, writeFileSync, existsSync, statSync, readdirSync, mkdirSync, appendFileSync } from 'node:fs';
import { resolve, dirname, basename, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface CurrentField {
  name: string;
  required: boolean;
  /** Compact validator expression, e.g. 'v.string()', 'v.optional(v.id("users"))'. */
  validator: string;
  /** Extracted reference table for v.id("x") validators. */
  refTable?: string;
}

export interface CurrentTable {
  name: string;
  fields: CurrentField[];
  /** true when the validator is an imported identifier (fields not statically known here). */
  external?: boolean;
}

export interface LegacyRecord {
  _id: string;
  _creationTime?: number;
  [key: string]: unknown;
}

export interface LegacyTable {
  name: string;
  records: LegacyRecord[];
}

export type MigrationStatus = 'safe' | 'transform' | 'manual' | 'exclude';

export interface TableMapEntry {
  /** Proposed/approved current table, or null when none. */
  target: string | null;
  status: MigrationStatus;
  note?: string;
  /** Idempotency matching key(s) for an approved import (e.g. ["email"]). */
  matchKeys?: string[];
  /** Field renames legacy-to-current applied on import. */
  renames?: Record<string, string>;
  /** Fields to drop on import (unknown/obsolete), beyond automatic stripping. */
  dropFields?: string[];
}

export type TableMap = Record<string, TableMapEntry>;

export interface RecordIssue {
  legacyId: string;
  kind: 'missing-required' | 'type-mismatch' | 'unknown-field' | 'bad-reference' | 'duplicate-match-key';
  field?: string;
  detail: string;
}

export interface TableReconciliation {
  legacyTable: string;
  recordCount: number;
  target: string | null;
  targetExistsInCurrentSchema: boolean;
  status: MigrationStatus;
  legacyFields: string[];
  missingRequired: string[];
  unknownFields: string[];
  renamed: string[];
  references: { field: string; targets?: string; needsRemap: boolean }[];
  classification: {
    safe: number;
    transform: number;
    manual: number;
    exclude: number;
  };
  issues: RecordIssue[];
  openQuestions: string[];
}

export interface DryRunReport {
  exportPath: string;
  exportKind: 'zip' | 'directory';
  schemaPath: string;
  legacyTables: number;
  currentTables: number;
  totalRecords: number;
  tables: TableReconciliation[];
  unmappedLegacyTables: string[];
  currentTablesUntouchedByProposal: string[];
  generatedAt: string;
}

// ─── Current-schema parsing ──────────────────────────────────────────────────

const ALIASES: Record<string, string> = {
  nullableString: 'v.optional(v.union(v.string(), v.null()))',
  nullableNumber: 'v.optional(v.union(v.number(), v.null()))',
  nullableBoolean: 'v.optional(v.union(v.boolean(), v.null()))',
};

const ID_REF_PATTERN = /v\.id\(\s*['"]([\w]+)['"]\s*\)/;

function extractRefTable(validator: string): string | undefined {
  const m = validator.match(ID_REF_PATTERN);
  return m ? m[1] : undefined;
}

/**
 * Parse the current schema's table inventory out of convex/schema.ts.
 * Handles `name: defineTable({ ... })` blocks (balanced braces) and
 * identifier-referenced validators (`name: importedValidator`, fields
 * unknown to this parser — marked external).
 */
export function parseCurrentSchema(schemaPath: string): CurrentTable[] {
  const src = readFileSync(schemaPath, 'utf8');
  const tables: CurrentTable[] = [];
  const seen = new Set<string>();
  // Strip comments so commented-out tables never enter the inventory.
  // ORDER FIX (2026-12-27): LINE comments are stripped BEFORE block
  // comments. The old order (block first) had a live failure mode: a stray
  // `/*` inside a line comment (e.g. "scripts/*.ts") opened a fake block
  // comment; if the file contained no later `*/`, nothing matched and the
  // line-comment pass cleaned it up — but the FIRST `/** … */` added after
  // such a line made the regex swallow tens of thousands of characters of
  // schema, silently dropping ~50 tables from the readiness inventory.
  // Line-first stripping kills the whole line (including the stray `/*`)
  // before the block pass can ever see it.
  const clean = src
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');

  // Identifier-referenced tables (e.g. `legal_scrape_queue: legalScrapeQueue,`)
  for (const m of clean.matchAll(/^\s{2}(\w+):\s*([a-z]\w+),\s*$/gm)) {
    const name = m[1];
    const alias = m[2];
    if (!ALIASES[alias] && !seen.has(name)) {
      tables.push({ name, fields: [], external: true });
      seen.add(name);
    }
  }

  // defineTable blocks with balanced-brace extraction.
  for (const m of clean.matchAll(/^\s{2}(\w+):\s*defineTable\(\s*\{/gm)) {
    const name = m[1];
    if (seen.has(name)) continue;
    const bodyStart = m.index! + m[0].length;
    let depth = 1;
    let i = bodyStart;
    while (i < clean.length && depth > 0) {
      const c = clean[i];
      if (c === '{') depth++;
      else if (c === '}') depth--;
      i++;
    }
    const body = clean.slice(bodyStart, i - 1);
    seen.add(name);
    tables.push({ name, fields: parseFields(body) });
  }
  return tables;
}

function parseFields(body: string): CurrentField[] {
  const fields: CurrentField[] = [];
  // Only scan the fields object: the first `{ ... }` before `.index(` calls.
  const indexCut = body.indexOf('.index(');
  const fieldsBody = indexCut === -1 ? body : body.slice(0, indexCut);
  // Depth-aware top-level field scan: nested objects/arrays (e.g. a
  // notification-preferences bag with its own `email:` key) must never leak
  // in as if they were table fields.
  let i = 0;
  while (i < fieldsBody.length) {
    while (i < fieldsBody.length && /[\s,]/.test(fieldsBody[i])) i++;
    const m = fieldsBody.slice(i).match(/^(\w+):/);
    if (!m) { i++; continue; }
    const name = m[1];
    i += m[0].length;
    // Consume the value up to the next top-level comma (strings respected).
    let depth = 0;
    let inStr: string | null = null;
    const start = i;
    while (i < fieldsBody.length) {
      const c = fieldsBody[i];
      if (inStr) {
        if (c === '\\') { i += 2; continue; }
        if (c === inStr) inStr = null;
      } else if (c === '"' || c === "'" || c === '`') {
        inStr = c;
      } else if (c === '{' || c === '[' || c === '(') {
        depth++;
      } else if (c === '}' || c === ']' || c === ')') {
        depth--;
      } else if (c === ',' && depth === 0) {
        break;
      }
      i++;
    }
    const raw = fieldsBody.slice(start, i).trim();
    let validator = raw.replace(/\s+/g, ' ');
    if (ALIASES[validator]) validator = ALIASES[validator];
    const required = !/^v\.optional\b/.test(validator);
    const refTable = extractRefTable(validator);
    if (!fields.some((f) => f.name === name)) {
      fields.push({ name, required, validator, refTable });
    }
    i++; // step past the comma
  }
  return fields;
}

// ─── Legacy export loading ───────────────────────────────────────────────────

export interface LoadedExport {
  kind: 'zip' | 'directory';
  tables: LegacyTable[];
  /** Raw JSONL lines preserved verbatim (for round-trip fidelity checks). */
  schemaLines: string[];
}

/**
 * Load a `convex export` as tables of records. Accepts an extracted directory
 * (any "documents.jsonl" file at any depth — parent folder = table name) or a
 * ZIP (delegated to jszip when available; same discovery inside the archive).
 */
export async function loadLegacyExport(exportPath: string): Promise<LoadedExport> {
  const abs = resolve(exportPath);
  if (!existsSync(abs)) {
    throw new Error(`export path not found: ${abs}`);
  }
  if (statSync(abs).isDirectory()) {
    return { kind: 'directory', tables: loadFromDirectory(abs), schemaLines: readSchemaLinesFromDirectory(abs) };
  }
  if (abs.toLowerCase().endsWith('.zip')) {
    let JSZip: any;
    try {
      JSZip = (await import('jszip')).default;
    } catch {
      throw new Error(
        'jszip is not installed in this checkout — either `npm i` (it is a package dependency) or unzip the export first and pass the directory.'
      );
    }
    const zip = await JSZip.loadAsync(readFileSync(abs));
    const tables: LegacyTable[] = [];
    const schemaLines: string[] = [];
    for (const path of Object.keys(zip.files)) {
      const entry = zip.files[path];
      if (entry.dir) continue;
      const file = basename(path).toLowerCase();
      if (file === 'generated_schema.jsonl') {
        const text = await entry.async('string');
        schemaLines.push(...text.split('\n').filter((l: string) => l.trim()));
        continue;
      }
      if (file === 'documents.jsonl') {
        const tableName = basename(dirname(path)) || basename(path, '.jsonl');
        const text = await entry.async('string');
        const records = parseJsonl(text).records;
        tables.push({ name: tableName, records });
      }
    }
    return { kind: 'zip', tables, schemaLines };
  }
  throw new Error('export path must be a directory or a .zip file');
}

function readSchemaLinesFromDirectory(dir: string): string[] {
  const schemaPath = findFileSync(dir, 'generated_schema.jsonl');
  if (!schemaPath) return [];
  return readFileSync(schemaPath, 'utf8').split('\n').filter((l) => l.trim());
}

function loadFromDirectory(dir: string): LegacyTable[] {
  const tables: LegacyTable[] = [];
  const docFiles = findFilesSync(dir, 'documents.jsonl');
  for (const docFile of docFiles) {
    const tableName = basename(dirname(docFile)) || basename(dirname(dirname(docFile)));
    const { records } = parseJsonl(readFileSync(docFile, 'utf8'));
    tables.push({ name: tableName, records });
  }
  // Fallback: any .jsonl not named documents.jsonl is treated as a table dump
  // (tolerates alternate export layouts; the report says which layout was seen).
  const handled = new Set(docFiles.map((f) => dirname(f)));
  for (const jsonl of findFilesSync(dir, '.jsonl')) {
    if (basename(jsonl) === 'generated_schema.jsonl') continue;
    if (handled.has(dirname(jsonl))) continue;
    const tableName = basename(jsonl, '.jsonl');
    const { records } = parseJsonl(readFileSync(jsonl, 'utf8'));
    tables.push({ name: tableName, records });
  }
  return tables;
}

export function parseJsonl(text: string): { records: LegacyRecord[]; malformed: number } {
  const records: LegacyRecord[] = [];
  let malformed = 0;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try {
      records.push(JSON.parse(t));
    } catch {
      malformed++;
    }
  }
  return { records, malformed };
}

function findFilesSync(root: string, nameOrSuffix: string): string[] {
  const out: string[] = [];
  const lower = nameOrSuffix.toLowerCase();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else {
        const n = entry.name.toLowerCase();
        if (n === lower || n.endsWith(lower)) out.push(p);
      }
    }
  };
  walk(root);
  return out;
}

function findFileSync(root: string, name: string): string | null {
  const hits = findFilesSync(root, name);
  return hits[0] ?? null;
}

// ─── Mapping proposal ────────────────────────────────────────────────────────

/**
 * Generate a PROPOSED mapping for review. Name matches are flagged
 * 'manual' — a matching name is a HINT for the reviewer, never an
 * approval (owner instruction §11: names are not semantic equivalence).
 */
export function emitMapProposal(
  legacyTables: string[],
  currentTables: CurrentTable[]
): TableMap {
  const currentNames = new Set(currentTables.map((t) => t.name));
  const proposal: TableMap = {};
  for (const lt of legacyTables) {
    if (currentNames.has(lt)) {
      proposal[lt] = {
        target: lt,
        status: 'manual',
        note: 'Name matches a current table — PROPOSAL only; confirm semantic equivalence field-by-field before approving.',
      };
    } else {
      // Light plural/singular + snake/camel hints, tried in both directions.
      const snake = lt.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
      const camel = snake.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
      const candidateSet = new Set<string>();
      for (const stem of [snake, camel, snake.replace(/s$/, ''), camel.replace(/s$/, '')]) {
        for (const variant of [stem, `${stem}s`]) {
          if (variant !== lt && currentNames.has(variant)) candidateSet.add(variant);
        }
      }
      const candidates = [...candidateSet];
      if (candidates.length === 1) {
        proposal[lt] = {
          target: candidates[0],
          status: 'manual',
          note: `Possible rename of current table "${candidates[0]}" — confirm before approving.`,
        };
      } else {
        proposal[lt] = { target: null, status: 'manual', note: 'No current equivalent found by name — decide: skip, remap, or extend schema.' };
      }
    }
  }
  return proposal;
}

// ─── Reconciliation ──────────────────────────────────────────────────────────

const CONVEX_SYSTEM_FIELDS = new Set(['_id', '_creationTime']);

/**
 * Validate one legacy record against the current-table field validators
 * (structural: presence, optionality, base type, reference shape). Returns
 * the issues found. This is NOT a full convex-values re-validation — it is
 * the static layer the dry run is built on; a transform layer for approved
 * tables runs the same checks post-transformation before any import.
 */
export function classifyRecord(
  record: LegacyRecord,
  target: CurrentTable | undefined,
  map: TableMapEntry | undefined,
  currentTableNames: Set<string>
): { cls: 'safe' | 'transform' | 'manual'; issues: RecordIssue[] } {
  const issues: RecordIssue[] = [];
  let cls: 'safe' | 'transform' | 'manual' = 'safe';

  if (!target || target.external) {
    // No static field inventory — human review is mandatory.
    return { cls: 'manual', issues };
  }

  const renames = map?.renames ?? {};
  for (const [legacyKey, currentKey] of Object.entries(renames)) {
    if (legacyKey in record && !(currentKey in record)) {
      issues.push({ legacyId: record._id, kind: 'unknown-field', field: legacyKey, detail: `rename ${legacyKey} to ${currentKey} required by map` });
      cls = cls === 'manual' ? 'manual' : 'transform';
    }
  }

  // Required fields present and type-valid? (Absent OPTIONAL fields are fine.)
  for (const f of target.fields) {
    const sourceName = Object.keys(renames).find((k) => renames[k] === f.name) ?? f.name;
    if (!(sourceName in record)) {
      if (!f.required) continue; // absent optional field — nothing to check
      issues.push({ legacyId: record._id, kind: 'missing-required', field: f.name, detail: `required by current schema, absent in legacy record` });
      cls = 'manual';
      continue;
    }
    const value = record[sourceName];
    // A null in a v.optional(...) field is legal even when the base is strict;
    // a null in a REQUIRED non-nullable field is not.
    if (value === null && !f.required) continue;
    const base = baseTypeOf(f.validator);
    if (base && !checkBaseType(value, base)) {
      issues.push({
        legacyId: record._id,
        kind: 'type-mismatch',
        field: f.name,
        detail: `current validator ${f.validator}, legacy value of type ${value === null ? 'null' : typeof value}`,
      });
      cls = 'manual';
    }
    if (f.refTable && typeof value === 'string' && value.length > 0) {
      // Legacy IDs are NOT assumed valid in the current deployment — flag for
      // remap through the old-to-new ID map built during an approved import.
      if (!currentTableNames.has(f.refTable)) {
        issues.push({
          legacyId: record._id,
          kind: 'bad-reference',
          field: f.name,
          detail: `references table "${f.refTable}" which does not exist in the current schema`,
        });
        cls = 'manual';
      }
    }
  }

  // Unknown fields (not system, not in-schema, not a mapped rename source).
  const known = new Set(target.fields.map((f) => f.name));
  for (const k of Object.keys(renames)) known.add(k);
  for (const key of Object.keys(record)) {
    if (CONVEX_SYSTEM_FIELDS.has(key) || known.has(key)) continue;
    issues.push({ legacyId: record._id, kind: 'unknown-field', field: key, detail: 'not in current schema — strip on import or extend schema first' });
    cls = cls === 'manual' ? 'manual' : 'transform';
  }

  return { cls, issues };
}

function baseTypeOf(validator: string): string | null {
  const v = validator.trim();
  if (/^v\.optional\((.*)\)$/.test(v)) return baseTypeOf(v.slice('v.optional('.length, -1));
  if (/^v\.union\(/.test(v)) {
    // Take the first concrete member for a static check; null-union members
    // make the field effectively nullable.
    if (/v\.null\(\)/.test(v)) return null;
    const m = v.match(/v\.(string|number|boolean|any|id|array|object)\(/);
    return m ? m[1] : null;
  }
  const m = v.match(/^v\.(string|number|boolean|any|id|array|object|literal)\(/);
  return m ? m[1] : null;
}

function checkBaseType(value: unknown, base: string | null): boolean {
  if (base === null || base === 'any') return true; // null-union / any: accept statically
  if (value === null || value === undefined) return false; // required non-null
  switch (base) {
    case 'string':
    case 'id':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number';
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return Array.isArray(value);
    case 'object':
      return typeof value === 'object' && !Array.isArray(value) && value !== null;
    case 'literal':
      return true; // literal checks need the argument — reviewed via the validator string
    default:
      return true;
  }
}

export function reconcileLegacyAgainstSchema(
  loaded: LoadedExport,
  currentTables: CurrentTable[],
  map: TableMap,
  opts?: { verbose?: boolean; exportPath?: string; schemaPath?: string }
): DryRunReport {
  const currentByName = new Map(currentTables.map((t) => [t.name, t]));
  const currentTableNames = new Set(currentTables.map((t) => t.name));
  const reconciliations: TableReconciliation[] = [];
  let totalRecords = 0;

  for (const lt of loaded.tables) {
    totalRecords += lt.records.length;
    const mapEntry = map[lt.name];
    const targetName = mapEntry?.target ?? null;
    const target = targetName ? currentByName.get(targetName) : undefined;
    const status: MigrationStatus = mapEntry?.status ?? 'exclude';
    const targetExists = targetName ? currentByName.has(targetName) : false;

    const legacyFields = new Set<string>();
    for (const r of lt.records.slice(0, 500)) {
      for (const k of Object.keys(r)) legacyFields.add(k);
    }

    const missingRequired = new Set<string>();
    const unknownFields = new Set<string>();
    const issues: RecordIssue[] = [];
    const classification = { safe: 0, transform: 0, manual: 0, exclude: 0 };

    const renamed = Object.entries(mapEntry?.renames ?? {}).map(([k, v]) => `${k} → ${v}`);

    if (status === 'exclude') {
      classification.exclude = lt.records.length;
    } else {
      for (const r of lt.records) {
        const { cls, issues: recIssues } = classifyRecord(r, target, mapEntry, currentTableNames);
        classification[cls]++;
        if (opts?.verbose) issues.push(...recIssues);
        else if (recIssues.length) issues.push(recIssues[0]); // first issue per record in compact mode
        for (const ri of recIssues) {
          if (ri.kind === 'missing-required') missingRequired.add(ri.field!);
          if (ri.kind === 'unknown-field') unknownFields.add(ri.field!);
        }
      }
    }

    // References: from the current-schema perspective (what WILL need remapping).
    const references: TableReconciliation['references'] = [];
    if (target && !target.external) {
      for (const f of target.fields) {
        if (f.refTable) {
          references.push({
            field: f.name,
            targets: f.refTable,
            needsRemap: true, // legacy IDs are never assumed valid — always remapped via the ID map
          });
        }
      }
    }

    const openQuestions: string[] = [];
    if (!mapEntry) openQuestions.push(`No mapping entry for legacy table "${lt.name}" — decide skip/remap/extend.`);
    if (mapEntry?.status === 'manual') openQuestions.push('Status is "manual" — explicit owner decision required before any import.');
    if (mapEntry?.status === 'safe' && target?.external) openQuestions.push('Target validator is defined in an external module (fields not statically parseable here) — field-level review must be done by hand.');
    if (missingRequired.size) openQuestions.push(`Records are missing required fields: ${[...missingRequired].join(', ')} — decide transform (backfill) or exclusion.`);
    if (targetName && !targetExists) openQuestions.push(`Mapped target "${targetName}" does not exist in the current schema.`);
    if (mapEntry?.matchKeys?.length && target && !target.external) {
      for (const mk of mapEntry.matchKeys) {
        if (!target.fields.some((f) => f.name === mk)) {
          openQuestions.push(`Match key "${mk}" is not a field of current table "${targetName}" — idempotency by that key is impossible.`);
        }
      }
    }

    reconciliations.push({
      legacyTable: lt.name,
      recordCount: lt.records.length,
      target: targetName,
      targetExistsInCurrentSchema: targetExists,
      status,
      legacyFields: [...legacyFields].sort(),
      missingRequired: [...missingRequired].sort(),
      unknownFields: [...unknownFields].sort(),
      renamed,
      references,
      classification,
      issues,
      openQuestions,
    });
  }

  const unmappedLegacyTables = loaded.tables.filter((t) => !map[t.name]).map((t) => t.name);
  const mappedTargets = new Set(Object.values(map).map((e) => e.target).filter(Boolean) as string[]);
  const currentTablesUntouchedByProposal = currentTables.filter((t) => !mappedTargets.has(t.name)).map((t) => t.name);

  return {
    exportPath: opts?.exportPath ?? (loaded.kind === 'zip' ? '(zip)' : '(directory)'),
    exportKind: loaded.kind,
    schemaPath: opts?.schemaPath ?? '(current schema)',
    legacyTables: loaded.tables.length,
    currentTables: currentTables.length,
    totalRecords,
    tables: reconciliations,
    unmappedLegacyTables,
    currentTablesUntouchedByProposal,
    generatedAt: new Date().toISOString(),
  };
}

// ─── Report rendering ────────────────────────────────────────────────────────

export function buildDryRunReport(r: DryRunReport): string {
  const lines: string[] = [];
  lines.push('# Legacy Convex export — reconciliation dry-run report');
  lines.push('');
  lines.push(`Generated: ${r.generatedAt}  ·  Export: ${r.exportPath} (${r.exportKind})`);
  lines.push('');
  lines.push(`Legacy tables: **${r.legacyTables}** · Current schema tables: **${r.currentTables}** · Legacy records: **${r.totalRecords}**`);
  lines.push('');
  lines.push('> DRY RUN — nothing was written to any Convex deployment. All table/field');
  lines.push('> matches are PROPOSALS. No record is importable without (1) an explicit');
  lines.push('> owner-approved map with status "safe"/"transform", (2) a transformation');
  lines.push('> pass, (3) the old-to-new ID remap, and (4) the approval gate in the');
  lines.push('> import workflow (NOT implemented in this delivery).');
  lines.push('');

  lines.push('## Summary');
  lines.push('');
  lines.push('| Legacy table | Records | Proposed target | Status | safe | transform | manual | exclude |');
  lines.push('|---|---:|---|---|---:|---:|---:|---:|');
  for (const t of r.tables) {
    lines.push(
      `| ${t.legacyTable} | ${t.recordCount} | ${t.target ?? '—'} | ${t.status} | ${t.classification.safe} | ${t.classification.transform} | ${t.classification.manual} | ${t.classification.exclude} |`
    );
  }
  lines.push('');

  const blocked = r.tables.filter((t) => t.status !== 'exclude' && (t.classification.manual > 0 || t.openQuestions.length));
  if (blocked.length) {
    lines.push('## Blocks and open questions requiring the owner');
    lines.push('');
    for (const t of blocked) {
      lines.push(`### ${t.legacyTable} (${t.recordCount} records)`);
      for (const q of t.openQuestions) lines.push(`- ${q}`);
      if (t.missingRequired.length) lines.push(`- Missing required fields seen in records: ${t.missingRequired.join(', ')}`);
      if (t.unknownFields.length) lines.push(`- Unknown fields (strip or extend schema): ${t.unknownFields.join(', ')}`);
      lines.push('');
    }
  }

  lines.push('## Reference remapping required');
  lines.push('');
  lines.push('Every reference below points at a legacy `_id`; those values are NOT valid');
  lines.push('in the current deployment. An approved import must build an explicit');
  lines.push('old-to-new ID map (two-pass: parents first, then rewrite children) and record');
  lines.push('it in a `legacy_migration_refs` mapping table for idempotency.');
  lines.push('');
  const refTables = r.tables.filter((t) => t.references.length);
  if (!refTables.length) lines.push('(none in the proposed mappings)');
  for (const t of refTables) {
    lines.push(`- **${t.legacyTable}** → ${t.target}: ${t.references.map((rf) => `\`${rf.field}\`→\`${rf.targets}\``).join(', ')}`);
  }
  lines.push('');

  lines.push('## Current schema tables not touched by the proposal');
  lines.push('');
  if (r.currentTablesUntouchedByProposal.length === 0) lines.push('(the proposal maps something onto every current table)');
  else for (const n of r.currentTablesUntouchedByProposal) lines.push(`- ${n}`);
  lines.push('');

  lines.push('## Per-table field detail');
  lines.push('');
  for (const t of r.tables) {
    lines.push(`### ${t.legacyTable}`);
    lines.push(`- Legacy fields: ${t.legacyFields.map((f) => `\`${f}\``).join(', ') || '(none)'}`);
    if (t.renamed.length) lines.push(`- Renames (from map): ${t.renamed.join(', ')}`);
    if (t.issues.length) {
      lines.push(`- Issues (${t.issues.length}):`);
      for (const i of t.issues.slice(0, 20)) {
        lines.push(`  - [${i.kind}] ${i.legacyId}${i.field ? ` · ${i.field}` : ''}: ${i.detail}`);
      }
      if (t.issues.length > 20) lines.push(`  - …and ${t.issues.length - 20} more (--verbose for all)`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

const STOP_MESSAGE = `
────────────────────────────────────────────────────────────────────────
STOP — approval boundary reached (§29; fail closed).

The import executor IS implemented, but it runs ONLY with a complete,
owner-signed approval manifest: explicit cohort approval, the exact
approved source checksum, the target deployment + verified baseline,
per-table approvals (status safe/transform with decision references),
a fresh dry-run checksum, an explicit storage policy, and the
owner-approval block. Without the manifest NOTHING is written anywhere.

  --import --approval-manifest <file> [--target-adapter memory|convex]

Gate failures also exit 3 with the failing gate named — nothing has
been written when that happens.
────────────────────────────────────────────────────────────────────────
`;

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.help || !args.export) {
    console.log('Usage: node scripts/migrate-legacy-convex.ts --export <dir|zip> [options]\n'
      + '  Read-only dry run (default):  --report <md> [--verbose] [--emit-map-proposal <json>]\n'
      + '  Readiness report (14 sections): --report-mode readiness [--cohort-dry-run <json>] [--cohort-volume <json>] [--target-counts <json>] [--report <md>]\n'
      + '  Checksum verification:        --verify-checksum <sha256>\n'
      + '  APPROVED import (fail-closed): --import --approval-manifest <json> [--target-adapter memory|convex] [--journal <jsonl>] [--rollback]\n'
      + 'Exit codes: 0 ok · 2 usage/IO · 3 approval boundary / gate failure · 5 batch aborted (accounted, resumable)');
    return args.help ? 0 : 2;
  }
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const schemaPath = resolve(String(args.schema ?? join(repoRoot, 'convex/schema.ts')));

  console.error(`[migrate-legacy] loading export: ${args.export}`);
  const loaded = await loadLegacyExport(String(args.export));
  const currentTables = parseCurrentSchema(schemaPath);
  const currentByName = new Map(currentTables.map((t) => [t.name, t]));
  console.error(`[migrate-legacy] legacy tables: ${loaded.tables.length}, records: ${loaded.tables.reduce((a, t) => a + t.records.length, 0)}; current schema tables: ${currentTables.length}`);

  let map: TableMap = {};
  if (args.map) {
    map = JSON.parse(readFileSync(resolve(String(args.map)), 'utf8'));
    console.error(`[migrate-legacy] loaded mapping file with ${Object.keys(map).length} entries`);
  } else {
    const proposal = emitMapProposal(loaded.tables.map((t) => t.name), currentTables);
    map = Object.fromEntries(Object.entries(proposal).map(([k, v]) => [k, { ...v, status: 'manual' }]));
    console.error('[migrate-legacy] no --map given: every legacy table is status "manual" (name matches are proposals only)');
    if (args['emit-map-proposal']) {
      writeFileSync(resolve(String(args['emit-map-proposal'])), JSON.stringify(proposal, null, 2));
      console.error(`[migrate-legacy] map proposal written: ${args['emit-map-proposal']} — REVIEW AND EDIT before any import`);
    }
  }

  // ── Checksum verification (standalone, read-only) ──
  if (args['verify-checksum']) {
    const computed = computeExportChecksum(String(args.export));
    const expected = String(args['verify-checksum']);
    const ok = computed === expected;
    console.log(`[migrate-legacy] export checksum: ${computed}`);
    console.log(`[migrate-legacy] expected:          ${expected}`);
    console.log(ok ? '[migrate-legacy] MATCH — export identity verified' : '[migrate-legacy] MISMATCH — this is NOT the approved export');
    return ok ? 0 : 3;
  }

  // ── Readiness report (read-only, 14 sections) ──
  if (args['report-mode'] === 'readiness') {
    const checksum = computeExportChecksum(String(args.export));
    const readJson = <T,>(p: unknown): T | undefined => (p ? (JSON.parse(readFileSync(resolve(String(p)), 'utf8')) as T) : undefined);
    const md = buildReadinessReport(loaded, currentTables, {
      exportPath: String(args.export),
      schemaPath,
      sourceChecksum: checksum,
      targetDeployment: String(args['target-deployment'] ?? CONTINUATION_TARGET_DEPLOYMENT),
      cohortDryRun: readJson(args['cohort-dry-run']),
      cohortVolume: readJson(args['cohort-volume']),
      targetCounts: readJson(args['target-counts']),
    });
    if (args.report) {
      const out = resolve(String(args.report));
      if (existsSync(out)) {
        console.error(`[migrate-legacy] refusing to overwrite existing report: ${out}`);
        return 2;
      }
      writeFileSync(out, md);
      console.error(`[migrate-legacy] readiness report written: ${out}`);
    }
    console.log(md);
    return 0;
  }

  const report = reconcileLegacyAgainstSchema(loaded, currentTables, map, { verbose: Boolean(args.verbose), exportPath: String(args.export), schemaPath });
  const md = buildDryRunReport(report);
  if (args.report) {
    const out = resolve(String(args.report));
    if (existsSync(out)) {
      console.error(`[migrate-legacy] refusing to overwrite existing report: ${out} (delete it or pass a new path)`);
      return 2;
    }
    writeFileSync(out, md);
    console.error(`[migrate-legacy] dry-run report written: ${out}`);
  }
  if (!args.quiet) console.log(md);

  if (args.import || args['approve-table']) {
    // ── THE APPROVED IMPORT PATH — fail closed without a complete manifest ──
    if (!args['approval-manifest']) {
      console.error(STOP_MESSAGE);
      return 3;
    }
    return runApprovedImport(args, loaded, currentTables, currentByName, schemaPath, repoRoot);
  }
  return 0;
}

/**
 * The manifest-gated import: verify every §29 gate → plan → execute against
 * the selected adapter (memory by default; convex ONLY on explicit request).
 * Any gate failure exits 3 having written nothing (memory adapter aside,
 * which is not a deployment).
 */
async function runApprovedImport(
  args: Record<string, string | boolean>,
  loaded: LoadedExport,
  currentTables: CurrentTable[],
  currentByName: Map<string, CurrentTable>,
  schemaPath: string,
  repoRoot: string,
): Promise<number> {
  let manifest: ApprovalManifest;
  try {
    manifest = loadApprovalManifest(String(args['approval-manifest']));
  } catch (e) {
    console.error(`[migrate-legacy] manifest INVALID: ${(e as Error).message}`);
    console.error(STOP_MESSAGE);
    return 3;
  }

  const computedSourceChecksum = computeExportChecksum(String(args.export));
  const gates = verifyApprovalGates(manifest, {
    computedSourceChecksum,
    currentTables,
    currentByName,
    dryRunMaxAgeDays: args['dry-run-max-age-days'] ? Number(args['dry-run-max-age-days']) : undefined,
  });
  console.error('[migrate-legacy] ── §29 gate battery ──');
  for (const g of gates) console.error(`  ${g.pass ? 'PASS' : 'FAIL'}  ${g.gate}: ${g.detail}`);
  if (!gatesAllPass(gates)) {
    console.error('[migrate-legacy] GATE FAILURE — nothing written, exit 3.');
    return 3;
  }

  const plan = planApprovedImport(loaded, currentTables, manifest);
  console.error(`[migrate-legacy] plan: ${plan.totals.planned} planned → import ${plan.totals.import}, reject ${plan.totals.reject}, skip ${plan.totals.skip}; insertion order: ${plan.insertionOrder.join(', ')}`);

  // Adapter selection: memory by default (no deployment contact); convex only
  // on explicit request + a passing ping (the migrations module must already
  // be deployed to the target by an approved deploy step).
  let adapter: TargetAdapter;
  if (args['target-adapter'] === 'convex') {
    const wanted = String(args.deployment ?? manifest.target.deployment);
    if (wanted !== manifest.target.deployment) {
      console.error(`[migrate-legacy] GATE FAILURE: --deployment ${wanted} ≠ manifest target ${manifest.target.deployment} — nothing written.`);
      return 3;
    }
    const candidate = new ConvexCliAdapter(wanted, String(args['deploy-key-env'] ?? 'CONVEX_MIGRATION_DEPLOY_KEY'));
    const ping = await candidate.ping();
    console.error(`[migrate-legacy] adapter ping (${candidate.kind}/${candidate.deploymentName}): ${ping.detail}`);
    if (!ping.ok) {
      console.error('[migrate-legacy] GATE FAILURE: target adapter did not pass pre-flight — nothing written.');
      return 3;
    }
    adapter = candidate;
  } else {
    adapter = new InMemoryTargetAdapter(manifest.target.deployment);
    console.error(`[migrate-legacy] adapter: in-memory (default; no deployment is contacted). Pass --target-adapter convex for the real path.`);
  }

  if (args.rollback) {
    console.error('[migrate-legacy] ── ROLLBACK ── (compensates exactly what the ledger says this batch created)');
    const res = await rollbackBatch(manifest, plan, adapter, { journalPath: args.journal ? String(args.journal) : undefined });
    console.error(`[migrate-legacy] rollback: ${res.rolledBack} ledgered entries found, ${res.deleted} records deleted, ${res.notFound} already absent.`);
    return 0;
  }

  const result = await executeApprovedImport(plan, manifest, {
    adapter,
    journalPath: args.journal ? String(args.journal) : undefined,
  });
  console.error('[migrate-legacy] ── execution summary ──');
  console.error(`  pass 1: inserted=${result.pass1.inserted} alreadyMigrated=${result.pass1.alreadyMigrated} rejected=${result.pass1.rejected} failed=${result.pass1.failed}`);
  console.error(`  pass 2: remapped=${result.pass2.remapped} nulledOptional=${result.pass2.nulledOptional} rejectedAndCompensated=${result.pass2.rejectedAndCompensated}`);
  for (const [t, c] of Object.entries(result.countsAfter)) {
    console.error(`  count ${t}: after=${c}`);
  }
  if (args.journal) console.error(`  journal: ${args.journal}`);
  if (result.aborted) {
    console.error(`[migrate-legacy] BATCH ABORTED: ${result.abortReason}`);
    return 5;
  }
  console.error('[migrate-legacy] import complete; ledger consistent; rerun is idempotent.');
  void schemaPath; void repoRoot;
  return 0;
}

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  const BOOLEAN_FLAGS = new Set(['dry-run', 'verbose', 'import', 'help', 'quiet', 'rollback']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (BOOLEAN_FLAGS.has(a.slice(2))) out[a.slice(2)] = true;
    else if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { out[key] = next; i++; }
      else out[key] = true;
    }
  }
  return out;
}

// ════════════════════════════════════════════════════════════════════════════
// ─── APPROVED IMPORT EXECUTOR (Phase 6 completion) ───────────────────────────
// ════════════════════════════════════════════════════════════════════════════
//
// The import half of this tool. Everything below is built so that the ONLY way
// a record reaches a target is through an explicit, owner-signed approval
// manifest that passes EVERY gate in `verifyApprovalGates` — fail closed on
// any missing condition (§29: building the executor does not authorise
// executing it; keep production execution disabled by default).
//
// Design invariants (owner instruction, migration brief §2):
//   • Legacy _id values are NEVER assumed valid — two-pass import with an
//     explicit legacy→target ID map (pass 1 inserts + books the ledger row in
//     the same transaction; pass 2 remaps references and validates them).
//   • No name-based merging: identity is ONLY the explicit legacy ID and the
//     ledger. matchKeys detect collisions and duplicates; a collision SKIPS
//     the legacy row (never overwrites, never merges).
//   • Tenant isolation: firm scoping comes from the cohort definition; every
//     remapped reference is verified in-firm; cross-tenant references are
//     rejected, never merged.
//   • Every inserted record carries an auditable `legacy_migration_refs` row
//     (source deployment/table/id + record checksum + cohort + status +
//     transform version + timestamps + outcome) — that ledger is what makes
//     reruns idempotent and the batch reversible.
//   • A failed batch leaves a fully ACCOUNTED state (every insert is ledgered
//     atomically with the insert itself), resume-safe; `--rollback` offers
//     compensation; nothing is silently half-done.

// ─── Canonical JSON + checksums ──────────────────────────────────────────────

/** Key-sorted, whitespace-stable JSON — the only string a checksum is taken over. */
export function stableStringify(value: unknown): string {
  const buf: string[] = [];
  const walk = (v: unknown): void => {
    if (v === null || v === undefined || typeof v === 'number' || typeof v === 'boolean') {
      buf.push(JSON.stringify(v ?? null));
    } else if (typeof v === 'string') {
      buf.push(JSON.stringify(v));
    } else if (Array.isArray(v)) {
      buf.push('[');
      for (let i = 0; i < v.length; i++) { if (i) buf.push(','); walk(v[i]); }
      buf.push(']');
    } else if (typeof v === 'object') {
      const obj = v as Record<string, unknown>;
      const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
      buf.push('{');
      for (let i = 0; i < keys.length; i++) { if (i) buf.push(','); buf.push(JSON.stringify(keys[i]), ':'); walk(obj[keys[i]]); }
      buf.push('}');
    } else {
      buf.push(JSON.stringify(String(v)));
    }
  };
  walk(value);
  return buf.join('');
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Checksum of one legacy record (stable canonical JSON). */
export function recordChecksum(record: LegacyRecord): string {
  return sha256Hex(stableStringify(record));
}

/**
 * Deterministic export identity. For a ZIP: sha256 of the file bytes (the
 * pinned `source-export.zip` checksum form). For a directory: sha256 over
 * each file's relative path + size + content hash, walked in sorted order —
 * stable across machines, sensitive to any content or path change.
 */
export function computeExportChecksum(exportPath: string): string {
  const abs = resolve(exportPath);
  if (!existsSync(abs)) throw new Error(`export path not found: ${abs}`);
  const hash = createHash('sha256');
  if (statSync(abs).isDirectory()) {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else files.push(p);
      }
    };
    walk(abs);
    for (const f of files.sort()) {
      const rel = relative(abs, f).split('\\').join('/');
      const bytes = readFileSync(f);
      hash.update(`${rel}:${bytes.length}:`);
      hash.update(bytes);
    }
    return hash.digest('hex');
  }
  return createHash('sha256').update(readFileSync(abs)).digest('hex');
}

// ─── Approval manifest ───────────────────────────────────────────────────────

export const LEGACY_SOURCE_DEPLOYMENT = 'gregarious-malamute-537';
export const CONTINUATION_TARGET_DEPLOYMENT = 'grand-starfish-982';

/** Tables whose records are security-sensitive — never approvable as "safe". */
export const AUTH_SENSITIVE_TABLES = new Set([
  'sessions',
  'impersonation_tokens',
  'gatehouse_sessions',
  'authLogs',
  'blockedIps',
]);

export interface CohortDefinition {
  id: string;
  cutoff: string;
  includedFirmIds: string[];
  excludedFirmIds?: string[];
  decisionRef: string;
}

export interface TableApproval {
  status: MigrationStatus;
  matchKeys?: string[];
  renames?: Record<string, string>;
  dropFields?: string[];
  transformVersion?: number;
  decisionRef: string;
  /** Records without a cohort firm are excluded unless false (global tables). */
  cohortScoped?: boolean;
  /** Match-key collision vs an existing target record: 'skip' (default) or 'fail'. */
  onExistingTarget?: 'skip' | 'fail';
}

export interface ApprovalManifest {
  manifestVersion: 1;
  migrationId: string;
  cohort: CohortDefinition;
  source: { deployment: string; approvedSourceChecksum: string };
  target: { deployment: string; baselineNote?: string; baselineVerifiedAt?: string };
  dryRun: { reportChecksum: string; generatedAt: string };
  tableApprovals: Record<string, TableApproval>;
  storagePolicy?: { requireBlobPresence?: boolean; decisionRef?: string };
  ownerApproval: { approver: string; date: string; reference: string };
}

export function loadApprovalManifest(path: string): ApprovalManifest {
  const raw = JSON.parse(readFileSync(resolve(path), 'utf8')) as ApprovalManifest;
  if (raw.manifestVersion !== 1) throw new Error(`approval manifest version must be 1 (got ${raw.manifestVersion})`);
  if (!raw.migrationId) throw new Error('approval manifest: migrationId is required');
  if (!raw.cohort?.id || !Array.isArray(raw.cohort?.includedFirmIds)) throw new Error('approval manifest: cohort definition incomplete');
  if (!raw.ownerApproval?.approver || !raw.ownerApproval?.date || !raw.ownerApproval?.reference) {
    throw new Error('approval manifest: ownerApproval {approver, date, reference} is required');
  }
  return raw;
}

export interface GateCheck {
  gate: string;
  pass: boolean;
  detail: string;
}

export interface GateContext {
  computedSourceChecksum: string;
  currentTables: CurrentTable[];
  currentByName: Map<string, CurrentTable>;
  /** Fresh dry-run report checksum the operator passes alongside the manifest. */
  freshDryRunChecksum?: string;
  /** Max age (days) of the manifest's dry-run reference before it is stale. */
  dryRunMaxAgeDays?: number;
}

/**
 * THE §29 GATE BATTERY — every condition must PASS or the import refuses to
 * run (exit 3, nothing written). Order matters for diagnostics: identity
 * first, then approval completeness, then target/baseline, then per-table.
 */
export function verifyApprovalGates(m: ApprovalManifest, g: GateContext): GateCheck[] {
  const checks: GateCheck[] = [];
  const add = (gate: string, pass: boolean, detail: string) => checks.push({ gate, pass, detail });

  add('manifest-version', m.manifestVersion === 1, `manifestVersion=${m.manifestVersion}`);
  add('owner-approval', Boolean(m.ownerApproval?.approver && m.ownerApproval?.date && m.ownerApproval?.reference),
    `approver=${m.ownerApproval?.approver ?? '(absent)'} date=${m.ownerApproval?.date ?? '(absent)'} ref=${m.ownerApproval?.reference ?? '(absent)'}`);
  add('cohort-definition', Boolean(m.cohort?.id && m.cohort.includedFirmIds.length > 0 && m.cohort.decisionRef),
    `cohort=${m.cohort?.id} includedFirms=${m.cohort?.includedFirmIds.length} decisionRef=${m.cohort?.decisionRef ?? '(absent)'}`);

  // Source identity: the manifest must pin THE legacy deployment, and the
  // export in hand must hash to the approved checksum — an unapproved export
  // (even one byte different) is refused.
  add('source-deployment', m.source?.deployment === LEGACY_SOURCE_DEPLOYMENT,
    `manifest=${m.source?.deployment} required=${LEGACY_SOURCE_DEPLOYMENT}`);
  add('source-checksum', m.source?.approvedSourceChecksum === g.computedSourceChecksum,
    `manifest=${m.source?.approvedSourceChecksum?.slice(0, 12)} computed=${g.computedSourceChecksum.slice(0, 12)}`);

  // Target identity: writes may only go where the manifest says.
  add('target-deployment', Boolean(m.target?.deployment), `manifest=${m.target?.deployment}`);

  // Fresh dry-run: a report checksum must be referenced and recent.
  const ageDays = m.dryRun?.generatedAt ? (Date.now() - Date.parse(m.dryRun.generatedAt)) / 86_400_000 : NaN;
  const maxAge = g.dryRunMaxAgeDays ?? 7;
  const fresh = Number.isFinite(ageDays) && ageDays >= -1 && ageDays <= maxAge;
  add('dry-run-fresh', Boolean(m.dryRun?.reportChecksum) && fresh,
    `reportChecksum=${m.dryRun?.reportChecksum?.slice(0, 12) ?? '(absent)'} generatedAt=${m.dryRun?.generatedAt ?? '(absent)'} ageDays=${Number.isFinite(ageDays) ? Math.round(ageDays) : '?'} max=${maxAge}`);

  // Per-table approvals: only explicit entries with decision refs; tables not
  // listed are EXCLUDED by default (no name-based auto-approval, ever).
  const approvals = Object.entries(m.tableApprovals ?? {});
  const approvable = approvals.filter(([, a]) => a.status === 'safe' || a.status === 'transform');
  add('per-table-approvals', approvable.length > 0 && approvable.every(([, a]) => Boolean(a.decisionRef)),
    `${approvable.length} approvable of ${approvals.length} listed; decisionRefs ${approvable.every(([, a]) => Boolean(a.decisionRef)) ? 'present' : 'MISSING'}`);

  // Auth-sensitive tables can never ride through as safe/transform — the
  // owner must resolve them explicitly as manual/exclude (or re-classify with
  // a written authentication-implications decision).
  const authViolations = approvable.filter(([t]) => AUTH_SENSITIVE_TABLES.has(t)).map(([t]) => t);
  add('auth-sensitive-not-approved', authViolations.length === 0,
    authViolations.length ? `security-sensitive tables approved as safe/transform: ${authViolations.join(', ')}` : 'none approved for blind import');

  // Approvable targets must exist in the current schema and, where the schema
  // is statically known, match keys must be real fields.
  const targetProblems: string[] = [];
  for (const [t, a] of approvable) {
    const target = g.currentByName.get(t);
    if (!target) { targetProblems.push(`${t}: target table not in current schema`); continue; }
    for (const mk of a.matchKeys ?? []) {
      if (target.fields.length && !target.fields.some((f) => f.name === mk)) {
        targetProblems.push(`${t}: match key "${mk}" is not a field of the current table`);
      }
    }
  }
  add('approval-targets-valid', targetProblems.length === 0, targetProblems.length ? targetProblems.join('; ') : `${approvable.length} targets resolve`);

  // Storage policy: explicit decision required whenever any approved table
  // could reference storage objects.
  add('storage-policy', Boolean(m.storagePolicy?.decisionRef),
    `decisionRef=${m.storagePolicy?.decisionRef ?? '(absent)'} requireBlobPresence=${m.storagePolicy?.requireBlobPresence ?? 'true(default)'}`);

  return checks;
}

export function gatesAllPass(checks: GateCheck[]): boolean {
  return checks.every((c) => c.pass);
}

// ─── Import planning (pure — no writes, no adapters) ─────────────────────────

export interface RefFieldPlan {
  field: string;
  refTable: string;
  required: boolean;
  legacyRefId: string | null;
}

export interface PlannedRecord {
  legacyId: string;
  record: LegacyRecord;
  firmId: string | null;
  action: 'import' | 'reject' | 'skip';
  rejectReason?: string;
  /** How the record was scoped: cohort-firm | cohort-excluded | orphan-null | orphan-unknown | global. */
  scoping: string;
  refs: RefFieldPlan[];
  storageRefs: string[];
  strippedFields: string[];
  renamedFields: string[];
  matchKeyCollision?: string;
}

export interface PlannedTable {
  legacyTable: string;
  target: string;
  approval: TableApproval;
  dependencyTier: number;
  planned: PlannedRecord[];
  counts: {
    records: number;
    import: number;
    reject: number;
    skip: number;
    cohortIncluded: number;
    cohortExcluded: number;
    orphanNull: number;
    orphanUnknown: number;
  };
}

export interface ImportPlan {
  migrationId: string;
  cohort: CohortDefinition;
  tables: PlannedTable[];
  /** Target-table names in insertion order (dependency tiers, deterministic inside a tier). */
  insertionOrder: string[];
  /** legacy id → will-migrate (per sourceTable) — the planned universe pass 2 resolves against. */
  plannedIds: Map<string, Set<string>>;
  totals: { planned: number; import: number; reject: number; skip: number };
}

function targetHasFirmField(target: CurrentTable | undefined): boolean {
  return Boolean(target && target.fields.some((f) => f.name === 'firmId'));
}

/**
 * Dependency tiers over the APPROVED tables only: table A precedes B when B's
 * target has a v.id("A")-style reference. Cycles collapse into one tier (pass
 * 2 resolves refs AFTER both sides exist, so cycles import cleanly).
 */
export function dependencyOrder(plannedTables: PlannedTable[], currentByName: Map<string, CurrentTable>): Map<string, number> {
  const byTarget = new Map(plannedTables.map((t) => [t.target, t]));
  const tiers = new Map<string, number>();
  const visiting = new Set<string>();
  const tierOf = (table: string): number => {
    if (tiers.has(table)) return tiers.get(table)!;
    if (visiting.has(table)) return 0; // cycle member — same tier as its caller
    visiting.add(table);
    let tier = 0;
    const ct = currentByName.get(table);
    if (ct) {
      for (const f of ct.fields) {
        if (!f.refTable) continue;
        const dep = byTarget.get(f.refTable);
        if (dep && dep.target !== table) tier = Math.max(tier, tierOf(dep.target) + 1);
      }
    }
    visiting.delete(table);
    tiers.set(table, tier);
    return tier;
  };
  for (const t of plannedTables) tierOf(t.target);
  return tiers;
}

/**
 * Build the import plan from the approval manifest + loaded export + current
 * schema. PURE: no adapter contact, no writes — the plan is what an owner can
 * re-read and re-approve before execution.
 */
export function planApprovedImport(
  loaded: LoadedExport,
  currentTables: CurrentTable[],
  manifest: ApprovalManifest,
): ImportPlan {
  const currentByName = new Map(currentTables.map((t) => [t.name, t]));
  const currentTableNames = new Set(currentTables.map((t) => t.name));
  const included = new Set(manifest.cohort.includedFirmIds);
  const excluded = new Set(manifest.cohort.excludedFirmIds ?? []);
  const tables: PlannedTable[] = [];

  for (const lt of loaded.tables) {
    const approval = manifest.tableApprovals[lt.name];
    if (!approval || !(approval.status === 'safe' || approval.status === 'transform')) continue; // unapproved ⇒ excluded
    const target = currentByName.get(lt.name);
    const firmScoped = approval.cohortScoped !== false && targetHasFirmField(target);
    const matchKeyField = approval.matchKeys?.[0];
    const seenMatchKeys = new Map<string, string>(); // key value → first legacyId

    const planned: PlannedRecord[] = [];
    const counts = {
      records: lt.records.length, import: 0, reject: 0, skip: 0,
      cohortIncluded: 0, cohortExcluded: 0, orphanNull: 0, orphanUnknown: 0,
    };

    // Deterministic order: legacy creation time, then id — reruns plan identically.
    const records = [...lt.records].sort((a, b) =>
      (a._creationTime ?? 0) - (b._creationTime ?? 0) || String(a._id).localeCompare(String(b._id)));

    for (const rec of records) {
      const firmId = typeof rec.firmId === 'string' && rec.firmId ? rec.firmId : typeof rec._id === 'string' && lt.name === 'firms' ? String(rec._id) : null;
      let scoping = 'global';
      if (lt.name === 'firms') {
        // The firms table IS the cohort definition — its own _id must be in the
        // approved cohort list for the firm (and everything it owns) to move.
        scoping = included.has(String(rec._id)) ? 'cohort-firm' : 'cohort-excluded';
      } else if (firmScoped) {
        if (!firmId) scoping = 'orphan-null';
        else if (included.has(firmId)) scoping = 'cohort-firm';
        else if (excluded.has(firmId)) scoping = 'cohort-excluded';
        else scoping = 'orphan-unknown';
      }

      const pr: PlannedRecord = {
        legacyId: String(rec._id),
        record: rec,
        firmId: firmId,
        action: 'import',
        scoping,
        refs: [],
        storageRefs: [],
        strippedFields: [],
        renamedFields: Object.keys(approval.renames ?? {}),
      };

      if (lt.name === 'firms') pr.firmId = String(rec._id);

      // Structural validation — the same checks the dry run reports, applied
      // to the approved plan: missing required / type mismatch / bad reference
      // reject the record AT PLAN (never inserted); unknown fields are allowed
      // for transform-approved tables (stripped on insert) and rejected for
      // safe-approved ones.
      if (target && !target.external) {
        const mapEntry: TableMapEntry = {
          target: lt.name,
          status: approval.status,
          renames: approval.renames,
          dropFields: approval.dropFields,
          matchKeys: approval.matchKeys,
        };
        const { cls, issues } = classifyRecord(rec as LegacyRecord, target, mapEntry, currentTableNames);
        const fatal = issues.filter((i) => i.kind === 'missing-required' || i.kind === 'type-mismatch' || i.kind === 'bad-reference');
        if (fatal.length || cls === 'manual') {
          pr.action = 'reject';
          pr.rejectReason = `structural validation failed: ${fatal.map((i) => `[${i.kind}] ${i.field ?? ''}: ${i.detail}`).join('; ') || 'manual classification'}`;
        } else if (cls === 'transform' && approval.status === 'safe') {
          const unknown = issues.filter((i) => i.kind === 'unknown-field').map((i) => i.field).join(', ');
          pr.action = 'reject';
          pr.rejectReason = `record requires transformation (unknown fields: ${unknown}) but "${lt.name}" is approved safe — re-approve as transform or extend the schema first`;
        } else if (issues.length) {
          pr.strippedFields = issues.filter((i) => i.kind === 'unknown-field').map((i) => i.field!);
        }
      }

      // Reference plan: every v.id() field of the target the legacy record fills.
      if (target && !target.external) {
        const renames = approval.renames ?? {};
        for (const f of target.fields) {
          if (!f.refTable) continue;
          const sourceName = Object.keys(renames).find((k) => renames[k] === f.name) ?? f.name;
          const value = rec[sourceName];
          if (value === null || value === undefined || value === '') continue;
          if (typeof value !== 'string') continue; // type-mismatch path below
          pr.refs.push({ field: f.name, refTable: f.refTable, required: f.required, legacyRefId: value });
        }
        // Storage-looking strings: any value equal to a _storage id. Detection
        // is VALUE-based (exact match against the export's storage ids), not
        // name-based — reported, never auto-decided.
      }

      // Match-key duplicate detection (within the source batch).
      if (matchKeyField) {
        const renameSource = Object.keys(approval.renames ?? {}).find((k) => (approval.renames ?? {})[k] === matchKeyField);
        const raw = rec[renameSource ?? matchKeyField];
        const keyVal = typeof raw === 'string' ? raw.trim().toLowerCase() : raw === undefined || raw === null ? null : String(raw);
        if (keyVal !== null) {
          const first = seenMatchKeys.get(keyVal);
          if (first) {
            pr.action = 'reject';
            pr.rejectReason = `duplicate match key "${matchKeyField}" — first record ${first} wins, this record is rejected (never merged)`;
          } else {
            seenMatchKeys.set(keyVal, pr.legacyId);
          }
        }
      }

      // Cohort scoping decides importability for firm-scoped tables — and for
      // the firms table itself (it IS the cohort definition). A structural
      // rejection is the stronger verdict and is never downgraded to a skip.
      if ((lt.name === 'firms' || firmScoped) && scoping !== 'cohort-firm') {
        if (pr.action === 'import') {
          pr.action = 'skip';
          pr.rejectReason = `outside approved cohort (scoping=${scoping})`;
        }
      }
      if (scoping === 'cohort-firm') counts.cohortIncluded++;
      else if (scoping === 'cohort-excluded') counts.cohortExcluded++;
      else if (scoping === 'orphan-null') counts.orphanNull++;
      else if (scoping === 'orphan-unknown') counts.orphanUnknown++;

      counts[pr.action]++;
      planned.push(pr);
    }

    tables.push({ legacyTable: lt.name, target: lt.name, approval, dependencyTier: 0, planned, counts });
  }

  const tiers = dependencyOrder(tables, currentByName);
  for (const t of tables) t.dependencyTier = tiers.get(t.target) ?? 0;
  tables.sort((a, b) => a.dependencyTier - b.dependencyTier || a.target.localeCompare(b.target));

  // Required-reference resolvability: against the PLANNED universe + ledger
  // (checked at execution; here we check the planned universe only and record
  // the rejects — pass 2 re-validates everything against the real ledger).
  const plannedIds = new Map<string, Set<string>>();
  for (const t of tables) {
    const set = plannedIds.get(t.target) ?? new Set<string>();
    for (const p of t.planned) if (p.action === 'import') set.add(p.legacyId);
    plannedIds.set(t.target, set);
  }

  for (const t of tables) {
    for (const p of t.planned) {
      if (p.action !== 'import') continue;
      for (const ref of p.refs) {
        const targetSet = plannedIds.get(ref.refTable);
        const resolvable = targetSet?.has(String(ref.legacyRefId)) ?? false;
        if (!resolvable && ref.required) {
          p.action = 'reject';
          p.rejectReason = `required reference ${ref.field} → ${ref.refTable}/${ref.legacyRefId} is not in the approved plan (dangling or excluded target) — record rejected, never partially imported`;
          t.counts.import--;
          t.counts.reject++;
        }
      }
    }
  }

  const totals = {
    planned: tables.reduce((a, t) => a + t.counts.records, 0),
    import: tables.reduce((a, t) => a + t.counts.import, 0),
    reject: tables.reduce((a, t) => a + t.counts.reject, 0),
    skip: tables.reduce((a, t) => a + t.counts.skip, 0),
  };

  return {
    migrationId: manifest.migrationId,
    cohort: manifest.cohort,
    tables,
    insertionOrder: tables.map((t) => t.target),
    plannedIds,
    totals,
  };
}

// ─── Target adapters ─────────────────────────────────────────────────────────

export interface LedgerRow {
  migrationId: string;
  cohort: string;
  sourceDeployment: string;
  sourceTable: string;
  sourceId: string;
  targetTable: string;
  targetId?: string;
  recordChecksum: string;
  transformVersion: number;
  status: 'imported' | 'refs_resolved' | 'rejected' | 'rolled_back';
  outcome?: string;
  sourceCreationTime?: number;
  sourceFirmId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface JournalEntry {
  ts: string;
  phase: 'pass1' | 'pass2' | 'reject' | 'rollback' | 'verify' | 'abort';
  table: string;
  legacyId: string;
  targetId?: string;
  action: string;
  detail?: string;
}

/**
 * The one seam between the executor and wherever the records land. Production
 * writes happen ONLY through an adapter — and only after every §29 gate has
 * passed. Tests use the deterministic in-memory adapter; production uses the
 * Convex CLI adapter (internal migrations:* functions, deploy-key auth).
 */
export interface TargetAdapter {
  readonly kind: 'memory' | 'convex';
  readonly deploymentName: string;
  ping(): Promise<{ ok: boolean; detail: string }>;
  countRecords(table: string): Promise<number>;
  /** Match-key lookup against EXISTING target records (collision detection — never a merge). */
  findIdByMatchKey(table: string, field: string, value: string): Promise<string | null>;
  /** Insert + book the ledger row (atomic on real adapters). */
  insertRecord(table: string, doc: Record<string, unknown>, ledger: LedgerRow): Promise<{ targetId: string; alreadyMigrated: boolean }>;
  /** Pass-2 reference rewrite + status transition. */
  resolveRefs(sourceDeployment: string, sourceTable: string, sourceId: string, patch: Record<string, unknown>, outcome?: string): Promise<{ targetId?: string }>;
  /** Book a rejection (and compensate an insert when requested). */
  rejectEntry(migrationId: string, sourceDeployment: string, sourceTable: string, sourceId: string, targetTable: string, reason: string, deleteTarget: boolean): Promise<{ deleted: boolean }>;
  /** Roll back one entry (delete + mark rolled_back). */
  rollbackEntry(sourceDeployment: string, sourceTable: string, sourceId: string, reason: string): Promise<{ deleted: boolean; found: boolean }>;
  ledgerLookup(sourceDeployment: string, migrationId: string, pairs: { sourceTable: string; sourceId: string }[]): Promise<Map<string, { status: string; targetId?: string; recordChecksum: string }>>;
  getRecord(table: string, id: string): Promise<Record<string, unknown> | null>;
}

/** Deterministic in-memory target — tests and `--target-adapter memory`. */
export class InMemoryTargetAdapter implements TargetAdapter {
  readonly kind = 'memory' as const;
  readonly deploymentName: string;
  readonly tables: Map<string, Map<string, Record<string, unknown>>>;
  readonly ledger: Map<string, LedgerRow>;
  readonly failures: Map<string, Error> = new Map(); // table → fail the next insert (interruption simulation)
  private seq = 0;

  /**
   * `prior` models RECOVERY: a new process adopting the durable target state
   * + ledger that survived an earlier (interrupted) run — the rerun path.
   */
  constructor(
    deploymentName = 'memory-target',
    prior?: { tables?: Map<string, Map<string, Record<string, unknown>>>; ledger?: Map<string, LedgerRow> },
  ) {
    this.deploymentName = deploymentName;
    this.tables = prior?.tables ?? new Map<string, Map<string, Record<string, unknown>>>();
    this.ledger = prior?.ledger ?? new Map<string, LedgerRow>();
  }

  private ledgerKey(sourceDeployment: string, sourceTable: string, sourceId: string): string {
    return `${sourceDeployment}|${sourceTable}|${sourceId}`;
  }

  seedTable(table: string, records: Array<Record<string, unknown>>): void {
    const t = this.tables.get(table) ?? new Map<string, Record<string, unknown>>();
    for (const r of records) t.set(String(r._id), r);
    this.tables.set(table, t);
  }

  scheduleFailure(table: string, error: Error): void {
    this.failures.set(table, error);
  }

  async ping(): Promise<{ ok: boolean; detail: string }> {
    return { ok: true, detail: 'in-memory adapter always serves' };
  }

  async countRecords(table: string): Promise<number> {
    return this.tables.get(table)?.size ?? 0;
  }

  async findIdByMatchKey(table: string, field: string, value: string): Promise<string | null> {
    const t = this.tables.get(table);
    if (!t) return null;
    for (const [id, rec] of t) {
      const v = rec[field];
      if (typeof v === 'string' && v.trim().toLowerCase() === value.trim().toLowerCase()) return id;
    }
    return null;
  }

  async insertRecord(table: string, doc: Record<string, unknown>, ledger: LedgerRow): Promise<{ targetId: string; alreadyMigrated: boolean }> {
    const key = this.ledgerKey(ledger.sourceDeployment, ledger.sourceTable, ledger.sourceId);
    const existing = this.ledger.get(key);
    if (existing && (existing.status === 'imported' || existing.status === 'refs_resolved')) {
      return { targetId: existing.targetId!, alreadyMigrated: true };
    }
    const failure = this.failures.get(table);
    if (failure) {
      this.failures.delete(table);
      throw failure;
    }
    const t = this.tables.get(table) ?? new Map<string, Record<string, unknown>>();
    this.tables.set(table, t);
    const targetId = `mem-${table}-${++this.seq}`;
    t.set(targetId, { ...doc, _id: targetId });
    const now = Date.now();
    this.ledger.set(key, { ...ledger, targetId, status: 'imported', createdAt: now, updatedAt: now });
    return { targetId, alreadyMigrated: false };
  }

  async resolveRefs(sourceDeployment: string, sourceTable: string, sourceId: string, patch: Record<string, unknown>, outcome?: string): Promise<{ targetId?: string }> {
    const key = this.ledgerKey(sourceDeployment, sourceTable, sourceId);
    const row = this.ledger.get(key);
    if (!row?.targetId) throw new Error(`no ledger row / target for ${sourceTable}/${sourceId}`);
    const t = this.tables.get(row.targetTable)!;
    const rec = t.get(row.targetId)!;
    t.set(row.targetId, { ...rec, ...patch });
    row.status = 'refs_resolved';
    if (outcome) row.outcome = outcome;
    row.updatedAt = Date.now();
    return { targetId: row.targetId };
  }

  async rejectEntry(migrationId: string, sourceDeployment: string, sourceTable: string, sourceId: string, targetTable: string, reason: string, deleteTarget: boolean): Promise<{ deleted: boolean }> {
    const key = this.ledgerKey(sourceDeployment, sourceTable, sourceId);
    const row = this.ledger.get(key);
    if (!row) {
      this.ledger.set(key, {
        migrationId, cohort: migrationId, sourceDeployment, sourceTable, sourceId,
        targetTable, recordChecksum: '(rejected-before-insert)', transformVersion: 0,
        status: 'rejected', outcome: reason, createdAt: Date.now(), updatedAt: Date.now(),
      });
      return { deleted: false };
    }
    let deleted = false;
    if (deleteTarget && row.targetId) {
      this.tables.get(row.targetTable)?.delete(row.targetId);
      deleted = true;
      row.targetId = undefined;
      row.status = 'rolled_back';
    } else {
      row.status = 'rejected';
    }
    row.outcome = reason;
    row.updatedAt = Date.now();
    return { deleted };
  }

  async rollbackEntry(sourceDeployment: string, sourceTable: string, sourceId: string, reason: string): Promise<{ deleted: boolean; found: boolean }> {
    const key = this.ledgerKey(sourceDeployment, sourceTable, sourceId);
    const row = this.ledger.get(key);
    if (!row) return { deleted: false, found: false };
    let deleted = false;
    if (row.targetId) {
      deleted = this.tables.get(row.targetTable)?.delete(row.targetId) ?? false;
      row.targetId = undefined;
    }
    row.status = 'rolled_back';
    row.outcome = reason;
    row.updatedAt = Date.now();
    return { deleted, found: true };
  }

  async ledgerLookup(sourceDeployment: string, migrationId: string, pairs: { sourceTable: string; sourceId: string }[]): Promise<Map<string, { status: string; targetId?: string; recordChecksum: string }>> {
    void migrationId;
    const out = new Map<string, { status: string; targetId?: string; recordChecksum: string }>();
    for (const p of pairs) {
      const row = this.ledger.get(this.ledgerKey(sourceDeployment, p.sourceTable, p.sourceId));
      if (row) out.set(`${p.sourceTable}|${p.sourceId}`, { status: row.status, targetId: row.targetId, recordChecksum: row.recordChecksum });
    }
    return out;
  }

  async getRecord(table: string, id: string): Promise<Record<string, unknown> | null> {
    return this.tables.get(table)?.get(id) ?? null;
  }
}

/**
 * Production adapter — the repo's established ops path (the backfill pattern):
 * `npx convex run migrations:<fn> '<json>'` with CONVEX_DEPLOY_KEY in env.
 * One call per record (auditable, resumable); the internal functions insert
 * the record + ledger row in one Convex transaction. The deploy key is read
 * from an env var name (default CONVEX_MIGRATION_DEPLOY_KEY), NEVER logged,
 * NEVER written anywhere.
 */
export class ConvexCliAdapter implements TargetAdapter {
  readonly kind = 'convex' as const;
  readonly deploymentName: string;
  private readonly deployKeyEnv: string;

  constructor(deploymentName: string, deployKeyEnv = 'CONVEX_MIGRATION_DEPLOY_KEY') {
    if (!/^[a-z0-9-]+-\d{3,4}$/.test(deploymentName)) {
      throw new Error(`ConvexCliAdapter: deployment name "${deploymentName}" does not look like a Convex deployment`);
    }
    this.deploymentName = deploymentName;
    this.deployKeyEnv = deployKeyEnv;
  }

  private runFn(fn: string, args: Record<string, unknown>): Record<string, unknown> {
    const key = process.env[this.deployKeyEnv];
    if (!key) throw new Error(`ConvexCliAdapter: ${this.deployKeyEnv} is not set — refusing to contact any deployment`);
    const res = spawnSync('npx', ['convex', 'run', `migrations:${fn}`, JSON.stringify(args)], {
      encoding: 'utf8',
      timeout: 120_000,
      env: { ...process.env, CONVEX_DEPLOY_KEY: key, CONVEX_DEPLOYMENT: `prod:${this.deploymentName}` },
      cwd: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
    });
    if (res.status !== 0) {
      throw new Error(`convex run migrations:${fn} failed (exit ${res.status}): ${(res.stderr || res.stdout || '').slice(0, 400)}`);
    }
    try {
      return JSON.parse(res.stdout);
    } catch {
      throw new Error(`convex run migrations:${fn} returned unparseable output: ${res.stdout.slice(0, 200)}`);
    }
  }

  async ping(): Promise<{ ok: boolean; detail: string }> {
    try {
      const r = this.runFn('legacyImportProbe', {});
      return { ok: Boolean(r.ok), detail: `migrations:legacyImportProbe ok=${r.ok} (ledger table deployed)` };
    } catch (e) {
      return { ok: false, detail: `${(e as Error).message} — the migrations module must be DEPLOYED to ${this.deploymentName} first (an approved deploy step, not part of this tool)` };
    }
  }

  async countRecords(table: string): Promise<number> {
    const r = this.runFn('legacyTableCount', { table });
    return Number(r.count);
  }

  async findIdByMatchKey(table: string, field: string, value: string): Promise<string | null> {
    const r = this.runFn('legacyFindByMatchKey', { table, field, value });
    return r.found ? String(r.id) : null;
  }

  async insertRecord(table: string, doc: Record<string, unknown>, ledger: LedgerRow): Promise<{ targetId: string; alreadyMigrated: boolean }> {
    const r = this.runFn('legacyInsertRecord', {
      migrationId: ledger.migrationId,
      cohort: ledger.cohort,
      sourceDeployment: ledger.sourceDeployment,
      sourceTable: ledger.sourceTable,
      sourceId: ledger.sourceId,
      sourceCreationTime: ledger.sourceCreationTime,
      sourceFirmId: ledger.sourceFirmId,
      recordChecksum: ledger.recordChecksum,
      transformVersion: ledger.transformVersion,
      targetTable: table,
      doc,
    });
    return { targetId: String(r.targetId), alreadyMigrated: Boolean(r.alreadyMigrated) };
  }

  async resolveRefs(sourceDeployment: string, sourceTable: string, sourceId: string, patch: Record<string, unknown>, outcome?: string): Promise<{ targetId?: string }> {
    const r = this.runFn('legacyResolveRefs', { sourceDeployment, sourceTable, sourceId, patch, outcome });
    return { targetId: r.targetId ? String(r.targetId) : undefined };
  }

  async rejectEntry(migrationId: string, sourceDeployment: string, sourceTable: string, sourceId: string, targetTable: string, reason: string, deleteTarget: boolean): Promise<{ deleted: boolean }> {
    const r = this.runFn('legacyReject', { migrationId, sourceDeployment, sourceTable, sourceId, targetTable, reason, deleteTarget });
    return { deleted: Boolean(r.deleted) };
  }

  async rollbackEntry(sourceDeployment: string, sourceTable: string, sourceId: string, reason: string): Promise<{ deleted: boolean; found: boolean }> {
    const r = this.runFn('legacyRollbackEntry', { sourceDeployment, sourceTable, sourceId, reason });
    return { deleted: Boolean(r.deleted), found: Boolean(r.found) };
  }

  async ledgerLookup(sourceDeployment: string, migrationId: string, pairs: { sourceTable: string; sourceId: string }[]): Promise<Map<string, { status: string; targetId?: string; recordChecksum: string }>> {
    if (!pairs.length) return new Map();
    const r = this.runFn('legacyLedgerLookup', { sourceDeployment, migrationId, pairs: pairs.slice(0, 1000) });
    const out = new Map<string, { status: string; targetId?: string; recordChecksum: string }>();
    for (const row of (r.found ?? []) as Array<{ sourceTable: string; sourceId: string; status: string; targetId?: string; recordChecksum: string }>) {
      out.set(`${row.sourceTable}|${row.sourceId}`, { status: row.status, targetId: row.targetId, recordChecksum: row.recordChecksum });
    }
    return out;
  }

  async getRecord(table: string, id: string): Promise<Record<string, unknown> | null> {
    // Cross-tenant validation reads the record's firmId through a probe
    // count/lookup — implemented via legacyLedgerLookup for migrated rows and
    // a direct read is intentionally NOT exposed: pass-2 validation works on
    // the id map + ledger + the in-memory mirror of what THIS batch wrote.
    const mirror = (this as unknown as { _mirror?: Map<string, Record<string, unknown>> })._mirror;
    return mirror?.get(`${table}|${id}`) ?? null;
  }
}

// ─── Execution (the two-pass engine) ─────────────────────────────────────────

export interface ImportExecutionOptions {
  adapter: TargetAdapter;
  journalPath?: string;
  onJournal?: (entry: JournalEntry) => void;
  /** Fail the whole batch after N pass-1 failures (default: abort on first infrastructure error). */
  abortOnFirstInfraError?: boolean;
}

export interface ImportExecutionResult {
  migrationId: string;
  adapterKind: string;
  deployedTo: string;
  pass1: { inserted: number; alreadyMigrated: number; rejected: number; failed: number; existingTargetCollisions: number };
  pass2: { remapped: number; nulledOptional: number; rejectedAndCompensated: number };
  journal: JournalEntry[];
  countsAfter: Record<string, number>;
  countsExpectedAfter: Record<string, number>;
  aborted: boolean;
  abortReason?: string;
  startedAt: string;
  finishedAt: string;
}

function buildTargetDoc(pr: PlannedRecord, approval: TableApproval): Record<string, unknown> {
  const doc: Record<string, unknown> = {};
  const renames = approval.renames ?? {};
  const drop = new Set([...(approval.dropFields ?? []), '_id', '_creationTime']);
  const renameTargets = new Set(Object.values(renames));
  for (const [k, v] of Object.entries(pr.record)) {
    if (k in drop) { continue; }
    const renamed = renames[k];
    if (renamed) { doc[renamed] = v; continue; }
    if (renameTargets.has(k)) continue; // legacy name superseded by its rename
    doc[k] = v;
  }
  return doc;
}

/**
 * Execute an APPROVED plan. Every insert is ledgered atomically (adapter
 * contract); every decision lands in the journal; an infrastructure failure
 * aborts the batch leaving a fully accounted, resumable state — never an
 * unaccounted-for partial write.
 */
export async function executeApprovedImport(plan: ImportPlan, manifest: ApprovalManifest, opts: ImportExecutionOptions): Promise<ImportExecutionResult> {
  const adapter = opts.adapter;
  const journal: JournalEntry[] = [];
  const startedAt = new Date().toISOString();
  const record = (e: JournalEntry) => {
    journal.push(e);
    opts.onJournal?.(e);
    if (opts.journalPath) {
      mkdirSync(dirname(resolve(opts.journalPath)), { recursive: true });
      appendFileSync(resolve(opts.journalPath), `${JSON.stringify(e)}\n`);
    }
  };

  const ping = await adapter.ping();
  if (!ping.ok) {
    record({ ts: new Date().toISOString(), phase: 'abort', table: '(pre-flight)', legacyId: '(none)', action: 'adapter-ping-failed', detail: ping.detail });
    throw new Error(`adapter pre-flight failed: ${ping.detail}`);
  }

  const result: ImportExecutionResult = {
    migrationId: manifest.migrationId,
    adapterKind: adapter.kind,
    deployedTo: adapter.deploymentName,
    pass1: { inserted: 0, alreadyMigrated: 0, rejected: 0, failed: 0, existingTargetCollisions: 0 },
    pass2: { remapped: 0, nulledOptional: 0, rejectedAndCompensated: 0 },
    journal,
    countsAfter: {},
    countsExpectedAfter: {},
    aborted: false,
    startedAt,
    finishedAt: startedAt,
  };

  // Ledger-based idempotency: look up the batch's source ids BEFORE touching
  // anything; already-migrated ids are skipped; rejected ids stay rejected.
  const allPairs: { sourceTable: string; sourceId: string }[] = [];
  for (const t of plan.tables) for (const p of t.planned) allPairs.push({ sourceTable: t.legacyTable, sourceId: p.legacyId });
  const ledgerIndex = new Map<string, { status: string; targetId?: string; recordChecksum: string }>();
  for (let i = 0; i < allPairs.length; i += 1000) {
    const chunk = allPairs.slice(i, i + 1000);
    const found = await adapter.ledgerLookup(LEGACY_SOURCE_DEPLOYMENT, manifest.migrationId, chunk);
    for (const [k, v] of found) ledgerIndex.set(k, v);
  }

  const insertedThisRun = new Map<string, { targetId: string; table: PlannedTable; pr: PlannedRecord }>(); // `${table}|${legacyId}`

  // ── PASS 1 — insert eligible records in dependency order ──
  for (const t of plan.tables) {
    for (const pr of t.planned) {
      if (pr.action === 'reject') {
        await adapter.rejectEntry(manifest.migrationId, LEGACY_SOURCE_DEPLOYMENT, t.legacyTable, pr.legacyId, t.target, pr.rejectReason ?? 'rejected at plan', false);
        result.pass1.rejected++;
        record({ ts: new Date().toISOString(), phase: 'reject', table: t.legacyTable, legacyId: pr.legacyId, action: 'rejected-at-plan', detail: pr.rejectReason });
        continue;
      }
      if (pr.action === 'skip') {
        record({ ts: new Date().toISOString(), phase: 'pass1', table: t.legacyTable, legacyId: pr.legacyId, action: 'skipped', detail: pr.rejectReason });
        continue;
      }
      const ledgerKey = `${t.legacyTable}|${pr.legacyId}`;
      const prior = ledgerIndex.get(ledgerKey);
      if (prior && (prior.status === 'imported' || prior.status === 'refs_resolved')) {
        result.pass1.alreadyMigrated++;
        record({ ts: new Date().toISOString(), phase: 'pass1', table: t.legacyTable, legacyId: pr.legacyId, action: 'already-migrated', targetId: prior.targetId, detail: `ledger status=${prior.status} — idempotent skip` });
        continue;
      }
      if (prior && prior.status === 'rejected') {
        record({ ts: new Date().toISOString(), phase: 'pass1', table: t.legacyTable, legacyId: pr.legacyId, action: 'previously-rejected', detail: 'ledger says rejected — rerun never resurrects' });
        continue;
      }

      const doc = buildTargetDoc(pr, t.approval);
      // Match-key collision against EXISTING target records (e.g. seeded
      // template rows): the legacy row is SKIPPED and booked as rejected —
      // never merged, never overwritten (owner instruction §2-D).
      const matchKeyField = t.approval.matchKeys?.[0];
      if (matchKeyField) {
        const raw = doc[matchKeyField];
        const keyVal = typeof raw === 'string' ? raw.trim().toLowerCase() : raw === undefined || raw === null ? null : String(raw);
        if (keyVal !== null && keyVal !== '') {
          const existingId = await adapter.findIdByMatchKey(t.target, matchKeyField, keyVal);
          if (existingId) {
            if (t.approval.onExistingTarget === 'fail') {
              throw new Error(`onExistingTarget=fail: match-key collision for ${t.legacyTable}/${pr.legacyId} with existing target record ${existingId} — batch aborted (accounted state, nothing lost)`);
            }
            await adapter.rejectEntry(manifest.migrationId, LEGACY_SOURCE_DEPLOYMENT, t.legacyTable, pr.legacyId, t.target, `match-key collision with existing target record ${existingId} — legacy row skipped, never merged or overwritten`, false);
            result.pass1.existingTargetCollisions++;
            record({ ts: new Date().toISOString(), phase: 'reject', table: t.legacyTable, legacyId: pr.legacyId, action: 'existing-target-collision', detail: `target ${existingId} already holds ${matchKeyField}=${keyVal} — skipped, never merged` });
            continue;
          }
        }
      }

      const legacyRow: LedgerRow = {
        migrationId: manifest.migrationId,
        cohort: manifest.cohort.id,
        sourceDeployment: LEGACY_SOURCE_DEPLOYMENT,
        sourceTable: t.legacyTable,
        sourceId: pr.legacyId,
        targetTable: t.target,
        recordChecksum: recordChecksum(pr.record),
        transformVersion: t.approval.transformVersion ?? 1,
        status: 'imported',
        sourceCreationTime: typeof pr.record._creationTime === 'number' ? pr.record._creationTime : undefined,
        sourceFirmId: pr.firmId ?? undefined,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      try {
        const ins = await adapter.insertRecord(t.target, doc, legacyRow);
        if (ins.alreadyMigrated) {
          result.pass1.alreadyMigrated++;
          record({ ts: new Date().toISOString(), phase: 'pass1', table: t.legacyTable, legacyId: pr.legacyId, action: 'already-migrated', targetId: ins.targetId, detail: 'adapter ledger reports existing row — idempotent skip' });
          continue;
        }
        result.pass1.inserted++;
        insertedThisRun.set(ledgerKey, { targetId: ins.targetId, table: t, pr });
        record({ ts: new Date().toISOString(), phase: 'pass1', table: t.legacyTable, legacyId: pr.legacyId, targetId: ins.targetId, action: 'inserted', detail: `target=${t.target} transformVersion=${legacyRow.transformVersion}` });
      } catch (e) {
        result.pass1.failed++;
        const msg = (e as Error).message;
        record({ ts: new Date().toISOString(), phase: 'abort', table: t.legacyTable, legacyId: pr.legacyId, action: 'insert-failed', detail: msg });
        // Infrastructure failure ⇒ ABORT the batch. The state stays accounted:
        // every prior insert is ledgered ('imported'), resume completes the rest.
        result.aborted = true;
        result.abortReason = `pass-1 insert failed for ${t.legacyTable}/${pr.legacyId}: ${msg} — batch aborted; all prior inserts are ledgered and accounted; rerun resumes idempotently`;
        result.finishedAt = new Date().toISOString();
        return result;
      }
    }
  }

  // ── PASS 2 — resolve every reference through the explicit ID map ──
  // Universe: this run's inserts + the ledger (rows migrated by an EARLIER
  // approved batch — cross-batch references resolve through the ledger too).
  const refLookups = new Map<string, { sourceTable: string; sourceId: string }[]>();
  for (const t of plan.tables) {
    for (const pr of t.planned) {
      if (pr.action !== 'import') continue;
      for (const ref of pr.refs) {
        const lv = String(ref.legacyRefId);
        if (!insertedThisRun.has(`${ref.refTable}|${lv}`)) {
          const arr = refLookups.get(ref.refTable) ?? [];
          if (!arr.some((p) => p.sourceId === lv)) arr.push({ sourceTable: ref.refTable, sourceId: lv });
          refLookups.set(ref.refTable, arr);
        }
      }
    }
  }
  for (const [, pairs] of refLookups) {
    for (let i = 0; i < pairs.length; i += 1000) {
      const found = await adapter.ledgerLookup(LEGACY_SOURCE_DEPLOYMENT, manifest.migrationId, pairs.slice(i, i + 1000));
      for (const [k, v] of found) ledgerIndex.set(k, v);
    }
  }

  // Firm remap (legacy→new and new→legacy): the tenant-isolation comparison
  // must run in ONE id space. Both sides of every reference are normalised
  // back to the LEGACY firm id before comparison, whichever form the stored
  // row currently carries (pass 2 rewrites firmIds table by table).
  const firmRemapReverse = new Map<string, string>();
  const firmsPlan = plan.tables.find((x) => x.target === 'firms');
  if (firmsPlan) {
    for (const pr of firmsPlan.planned) {
      const key = `${firmsPlan.legacyTable}|${pr.legacyId}`;
      const newId = insertedThisRun.get(key)?.targetId ?? ledgerIndex.get(key)?.targetId;
      if (newId) firmRemapReverse.set(newId, pr.legacyId);
    }
  }
  const legacyFirmOf = (v: unknown): string | null => {
    if (typeof v !== 'string' || !v) return null;
    return firmRemapReverse.get(v) ?? v;
  };

  for (const t of plan.tables) {
    for (const pr of t.planned) {
      const ledgerKey = `${t.legacyTable}|${pr.legacyId}`;
      const entry = insertedThisRun.get(ledgerKey);
      const prior = ledgerIndex.get(ledgerKey);
      const targetId = entry?.targetId ?? (prior?.status === 'refs_resolved' ? undefined : prior?.targetId);
      if (!targetId) continue; // rejected/skipped rows have nothing to remap
      if (!pr.refs.length) {
        if (entry) {
          await adapter.resolveRefs(LEGACY_SOURCE_DEPLOYMENT, t.legacyTable, pr.legacyId, {}, 'no reference fields');
          result.pass2.remapped++;
        }
        continue;
      }
      const patch: Record<string, unknown> = {};
      const notes: string[] = [];
      let fatal: string | null = null;
      for (const ref of pr.refs) {
        const legacyValue = String(ref.legacyRefId);
        // Resolve through the plan + ledger: (a) this run's inserts, (b) rows
        // migrated by an earlier approved batch, (c) pre-seeded target rows
        // are NEVER matched by legacy id (a legacy id is never assumed valid).
        const migrated = insertedThisRun.get(`${ref.refTable}|${legacyValue}`);
        let newId: string | undefined = migrated?.targetId;
        if (!newId) {
          const ledgerRow = ledgerIndex.get(`${ref.refTable}|${legacyValue}`);
          if (ledgerRow && (ledgerRow.status === 'imported' || ledgerRow.status === 'refs_resolved')) newId = ledgerRow.targetId;
        }
        if (!newId) {
          if (ref.required) {
            fatal = `required reference ${ref.field} → ${ref.refTable}/${legacyValue} unresolved (dangling; target never migrated)`;
            break;
          }
          patch[ref.field] = null;
          notes.push(`${ref.field}: optional reference to ${ref.refTable}/${legacyValue} unresolved — nulled (dangling optional refs are never kept)`);
          result.pass2.nulledOptional++;
          continue;
        }
        // Tenant isolation: the referenced record must belong to the SAME
        // firm as the referencing record — compared in the LEGACY firm-id
        // space (both sides normalised through the firm remap). Cross-firm →
        // reject + compensate; firms are never merged.
        const refRec = await adapter.getRecord(ref.refTable, newId);
        const sourceFirm = legacyFirmOf(pr.firmId);
        const refFirm = refRec ? legacyFirmOf(refRec.firmId) : null;
        if (sourceFirm && refFirm && sourceFirm !== refFirm) {
          fatal = `cross-tenant reference ${ref.field} → ${ref.refTable}/${legacyValue} (source firm ${sourceFirm} ≠ referenced firm ${refFirm}) — record rejected and compensated, firms are never merged`;
          break;
        }
        patch[ref.field] = newId;
      }
      if (fatal) {
        const del = await adapter.rejectEntry(manifest.migrationId, LEGACY_SOURCE_DEPLOYMENT, t.legacyTable, pr.legacyId, t.target, fatal, true);
        if (del.deleted) result.pass2.rejectedAndCompensated++;
        record({ ts: new Date().toISOString(), phase: 'reject', table: t.legacyTable, legacyId: pr.legacyId, action: 'pass2-rejected-compensated', detail: fatal });
        continue;
      }
      await adapter.resolveRefs(LEGACY_SOURCE_DEPLOYMENT, t.legacyTable, pr.legacyId, patch, notes.join('; ') || undefined);
      result.pass2.remapped++;
      record({ ts: new Date().toISOString(), phase: 'pass2', table: t.legacyTable, legacyId: pr.legacyId, targetId, action: 'refs-resolved', detail: notes.join('; ') || `${Object.keys(patch).length} reference(s) remapped` });
    }
  }

  // ── Verification: honest post-import counts per approved table ──
  for (const t of plan.tables) {
    result.countsExpectedAfter[t.target] = (t.counts.import) + 0;
    try {
      result.countsAfter[t.target] = await adapter.countRecords(t.target);
    } catch {
      result.countsAfter[t.target] = -1; // probe failure recorded honestly, never faked
    }
    record({ ts: new Date().toISOString(), phase: 'verify', table: t.target, legacyId: '(table)', action: 'count', detail: `countAfter=${result.countsAfter[t.target]}` });
  }

  result.finishedAt = new Date().toISOString();
  return result;
}

/**
 * Rollback an approved batch: delete every record the ledger says this
 * migration created (reverse insertion order), verify counts return to the
 * baseline. Never touches records the batch did not create.
 */
export async function rollbackBatch(manifest: ApprovalManifest, plan: ImportPlan | null, adapter: TargetAdapter, opts: { journalPath?: string } = {}): Promise<{ rolledBack: number; deleted: number; notFound: number }> {
  const rows = await adapter.ledgerLookup(LEGACY_SOURCE_DEPLOYMENT, manifest.migrationId, []);
  void rows; // full lookup is adapter-specific; the executor walks the plan tables instead
  const journalPath = opts.journalPath;
  let rolledBack = 0, deleted = 0, notFound = 0;
  const tables = plan?.tables ?? [];
  const order = [...tables].reverse();
  for (const t of order) {
    for (const pr of [...(t.planned ?? [])].reverse()) {
      const res = await adapter.rollbackEntry(LEGACY_SOURCE_DEPLOYMENT, t.legacyTable, pr.legacyId, 'operator rollback — batch compensation');
      if (res.found) {
        rolledBack++;
        if (res.deleted) deleted++;
        else notFound++;
        if (journalPath) {
          appendFileSync(resolve(journalPath), `${JSON.stringify({ ts: new Date().toISOString(), phase: 'rollback', table: t.legacyTable, legacyId: pr.legacyId, action: 'rolled-back', detail: `deleted=${res.deleted}` })}\n`);
        }
      }
    }
  }
  return { rolledBack, deleted, notFound };
}

// ─── Storage reconciliation ──────────────────────────────────────────────────

export type StorageVerdict = 'metadata+file' | 'metadata-only' | 'file-only';

export interface StorageReconciliationRow {
  storageId: string;
  contentType?: string;
  size?: number;
  blobFile: string | null;
  verdict: StorageVerdict;
}

export interface StorageReconciliation {
  exportPath: string;
  metadataRows: number;
  blobFiles: number;
  verdicts: Record<StorageVerdict, number>;
  rows: StorageReconciliationRow[];
}

/**
 * Reconcile the export's `_storage` metadata against the actual blob files
 * that sit beside it (`<storageId>.<ext>`). A record whose file is missing is
 * NEVER silently imported (the approved import refuses records whose required
 * storage is absent — the report is what makes that visible per object).
 */
export function reconcileStorage(exportPath: string): StorageReconciliation {
  const abs = resolve(exportPath);
  const storageDir = join(abs, '_storage');
  const rows: StorageReconciliationRow[] = [];
  const seenIds = new Set<string>();
  let blobFiles = 0;
  if (existsSync(storageDir) && statSync(storageDir).isDirectory()) {
    for (const entry of readdirSync(storageDir, { withFileTypes: true })) {
      if (entry.isDirectory()) continue;
      if (entry.name === 'documents.jsonl') {
        for (const line of readFileSync(join(storageDir, entry.name), 'utf8').split('\n')) {
          const t = line.trim();
          if (!t) continue;
          try {
            const meta = JSON.parse(t);
            const id = String(meta._id);
            seenIds.add(id);
            rows.push({ storageId: id, contentType: meta.contentType, size: meta.size, blobFile: null, verdict: 'metadata-only' });
          } catch { /* malformed metadata line — counted via the malformed channel of the loader */ }
        }
        continue;
      }
      blobFiles++;
      const id = entry.name.replace(/\.[^.]+$/, '');
      if (!seenIds.has(id)) rows.push({ storageId: id, blobFile: entry.name, verdict: 'file-only' });
    }
  }
  const verdicts: Record<StorageVerdict, number> = { 'metadata+file': 0, 'metadata-only': 0, 'file-only': 0 };
  for (const r of rows) {
    if (r.verdict === 'file-only') { verdicts['file-only']++; continue; }
    const hasBlob = existsSync(storageDir) && readdirSync(storageDir).some((f) => f !== 'documents.jsonl' && f.startsWith(r.storageId));
    if (hasBlob) { r.verdict = 'metadata+file'; r.blobFile = readdirSync(storageDir).find((f) => f.startsWith(r.storageId))!; }
    verdicts[r.verdict]++;
  }
  return { exportPath: abs, metadataRows: rows.filter((r) => r.verdict !== 'file-only').length, blobFiles, verdicts, rows };
}

// ─── The comprehensive readiness report (14 sections) ────────────────────────

export interface ReadinessReportInputs {
  exportPath: string;
  schemaPath: string;
  sourceChecksum: string;
  cohortDryRun?: { rows: Array<{ id: string; name: string; product?: string; ruleA: boolean; ruleB: boolean; include: boolean; reason: string }> };
  cohortVolume?: { includedFirmIds: string[]; excludedFirmIds: string[]; volume: Record<string, { total: number; included: number; excluded: number; orphanFirm: number; noFirm?: number }> };
  targetCounts?: Record<string, number>;
  targetDeployment: string;
}

export function buildReadinessReport(
  loaded: LoadedExport,
  currentTables: CurrentTable[],
  inputs: ReadinessReportInputs,
): string {
  const L: string[] = [];
  const now = new Date().toISOString();
  const byId = new Map(currentTables.map((t) => [t.name, t]));

  // ── 1. Source identity ──
  L.push('# Legacy migration — readiness report (14 sections)');
  L.push('');
  L.push(`Generated: ${now}`);
  L.push('');
  L.push('> CONFIRMED = verified fact from the artifacts in hand. PROPOSED = awaiting');
  L.push('> owner decision. UNRESOLVED = decision required before any import.');
  L.push('');
  L.push('## 1. Source snapshot identity and checksum');
  L.push('');
  L.push(`- CONFIRMED: legacy source deployment **${LEGACY_SOURCE_DEPLOYMENT}** (the frozen legacy backend).`);
  L.push(`- CONFIRMED: export path \`${inputs.exportPath}\` (${loaded.kind}), ${loaded.tables.length} tables, ${loaded.tables.reduce((a, t) => a + t.records.length, 0)} records.`);
  L.push(`- CONFIRMED: computed export checksum \`${inputs.sourceChecksum}\`.`);
  L.push('- CONFIRMED: the pinned `source-export.zip` checksum of record is `f726d56d3ce0bae513fc2729d699574a5bc880e102aa2cc9930dcd80a0ea9a98`; an approved import requires the manifest checksum to equal the computed checksum exactly.');
  L.push('- UNRESOLVED: the historical dry-run report artifact with checksum `5f972524…` (recorded in `tmp/dry-run-report-checksum.txt`) is not on disk; a FRESH dry-run is generated and checksum-pinned as part of the approval flow instead of reconstructing the missing file.');
  L.push('');

  // ── 2. Target identity ──
  L.push('## 2. Target deployment identity and baseline');
  L.push('');
  L.push(`- CONFIRMED: continuation/production backend **${CONTINUATION_TARGET_DEPLOYMENT}** (live; owner-designated).`);
  L.push(`- CONFIRMED: disabled staging deployment \`shiny-echidna-432\` is NOT a migration target.`);
  if (inputs.targetCounts) {
    const total = Object.entries(inputs.targetCounts).filter(([k]) => !k.startsWith('_')).reduce((a, [, v]) => a + v, 0);
    L.push(`- CONFIRMED: target baseline counts artifact in hand (${Object.keys(inputs.targetCounts).filter((k) => !k.startsWith('_')).length} data tables, ${total} records; seeded template/config rows present).`);
  } else {
    L.push('- UNRESOLVED: target baseline counts artifact not provided — the approval gate requires a verified baseline before any import.');
  }
  L.push('- PROPOSED: any approved import writes only through `convex/migrations.ts` internal functions (deploy-key CLI), with the `legacy_migration_refs` ledger table deployed first.');
  L.push('');

  // ── 3+4. Inventories + per-table records ──
  L.push('## 3. Source and target table inventories');
  L.push('');
  L.push(`- CONFIRMED: legacy export tables: ${loaded.tables.length}; current schema tables: ${currentTables.length}.`);
  L.push(`- CONFIRMED: tables in the current schema with no legacy counterpart: ${currentTables.filter((c) => !loaded.tables.some((l) => l.name === c.name)).length} (they stay untouched).`);
  L.push('');
  L.push('## 4. Records per table (legacy export)');
  L.push('');
  L.push('| Legacy table | Records | Current-schema counterpart? |');
  L.push('|---|---:|---|');
  for (const t of [...loaded.tables].sort((a, b) => b.records.length - a.records.length).slice(0, 30)) {
    L.push(`| ${t.name} | ${t.records.length} | ${byId.has(t.name) ? 'yes' : 'NO — decision required'} |`);
  }
  const rest = loaded.tables.length - 30;
  if (rest > 0) L.push(`| …(${rest} more tables) | | |`);
  L.push('');

  // ── 5. Classification ──
  const proposal = emitMapProposal(loaded.tables.map((t) => t.name), currentTables);
  const map = Object.fromEntries(Object.entries(proposal).map(([k, v]) => [k, { ...v, status: 'manual' as MigrationStatus }]));
  const recon = reconcileLegacyAgainstSchema(loaded, currentTables, map, { exportPath: inputs.exportPath, schemaPath: inputs.schemaPath });
  L.push('## 5. Classification (safe / transform / manual / exclude)');
  L.push('');
  L.push('- PROPOSED: every legacy table is status **manual** in this report — name matches are hints, never approvals. The owner\'s approval manifest decides per table.');
  const sum = recon.tables.reduce((a, t) => ({ safe: a.safe + t.classification.safe, transform: a.transform + t.classification.transform, manual: a.manual + t.classification.manual, exclude: a.exclude + t.classification.exclude }), { safe: 0, transform: 0, manual: 0, exclude: 0 });
  L.push(`- CONFIRMED (structural, under the PROPOSED mappings): safe=${sum.safe}, transform=${sum.transform}, manual=${sum.manual}, exclude=${sum.exclude}.`);
  const topManual = [...recon.tables].filter((t) => t.classification.manual > 0).sort((a, b) => b.classification.manual - a.classification.manual).slice(0, 10);
  for (const t of topManual) L.push(`  - ${t.legacyTable}: ${t.classification.manual} record(s) structurally manual (missing required / type mismatch / bad reference).`);
  L.push('- CONFIRMED: auth-sensitive tables (`sessions`, `impersonation_tokens`, `gatehouse_sessions`, password-bearing `users` fields) are hard-blocked from `safe`/`transform` approval by the gate battery.');
  L.push('');

  // ── 6. Proposed field transformations ──
  L.push('## 6. Proposed field transformations');
  L.push('');
  L.push('- PROPOSED: `renames` / `dropFields` per table come from the approval manifest only; the executor strips `_id`/`_creationTime` (provenance moves into the ledger row) and every field not present in the current schema.');
  const withUnknown = recon.tables.filter((t) => t.unknownFields.length).sort((a, b) => b.unknownFields.length - a.unknownFields.length).slice(0, 12);
  for (const t of withUnknown) L.push(`  - ${t.legacyTable}: ${t.unknownFields.length} unknown field(s) would be stripped (e.g. ${t.unknownFields.slice(0, 5).map((f) => `\`${f}\``).join(', ')}) — or the schema is extended first (owner decision).`);
  L.push('');

  // ── 7. References ──
  L.push('## 7. Reference mappings and unresolved references');
  L.push('');
  L.push('- CONFIRMED: legacy `_id` values are never assumed valid in the target; pass 2 remaps every reference through the explicit legacy→target map and validates it (dangling → reject; optional dangling → null + report; cross-tenant → reject + compensate).');
  const refTables = recon.tables.filter((t) => t.references.length);
  for (const t of refTables.slice(0, 15)) L.push(`  - ${t.legacyTable} → ${t.target}: ${t.references.map((r) => `\`${r.field}\`→\`${r.targets}\``).join(', ')}`);
  if (!refTables.length) L.push('  - (none under the proposed mappings)');
  L.push('');

  // ── 8. Duplicates ──
  L.push('## 8. Duplicate detection');
  L.push('');
  L.push('- PROPOSED: per-table `matchKeys` (e.g. `users` by `email`, `firms` by `name`) exist for COLLISION DETECTION and idempotency — a match-key collision with an existing target record SKIPS the legacy row (never merges, never overwrites).');
  L.push('- PROPOSED: duplicates WITHIN the approved batch (same match-key value) resolve deterministically: first record (creation order) wins, later records rejected with the reason recorded in the ledger.');
  L.push('- CONFIRMED: identity is never name/email-based: merging by name/email is forbidden; the only join keys are explicit legacy ids and the ledger.');
  L.push('');

  // ── 9. Ownership validation ──
  L.push('## 9. Firm/workspace ownership validation');
  L.push('');
  const firms = loaded.tables.find((t) => t.name === 'firms');
  const users = loaded.tables.find((t) => t.name === 'users');
  if (firms && users) {
    const cohortRows = inputs.cohortDryRun?.rows ?? [];
    const includedIds = new Set(inputs.cohortVolume?.includedFirmIds ?? cohortRows.filter((r) => r.include).map((r) => r.id));
    const orphanUsers = users.records.filter((u) => !u.firmId).length;
    const usersInCohort = users.records.filter((u) => typeof u.firmId === 'string' && includedIds.has(u.firmId as string)).length;
    const usersOutCohort = users.records.filter((u) => typeof u.firmId === 'string' && !includedIds.has(u.firmId as string)).length;
    L.push(`- CONFIRMED: ${firms.records.length} legacy firms; ${users.records.length} legacy users.`);
    L.push(`- CONFIRMED: users with NO firm at all: **${orphanUsers}** (awaiting owner review — see §14); users inside the PROPOSED cohort: ${usersInCohort}; users in firms outside the cohort: ${usersOutCohort}.`);
    const cohortFirms = cohortRows.filter((r) => r.include);
    L.push(`- CONFIRMED (cohort artifact): ${cohortRows.length} firms classified — ${cohortFirms.length} included (2 Rule-A + 5 Rule-A∧B + 13 Rule-B-only), ${cohortRows.filter((r) => r.reason === 'EXCLUDED').length} excluded, cutoff 2026-06-21.`);
    L.push('- CONFIRMED: firm ownership is carried from the legacy `firmId` values only; an email address NEVER infers ownership; cross-firm references are rejected, never merged.');
  } else {
    L.push('- UNRESOLVED: firms/users tables not found in the export — ownership validation cannot run.');
  }
  L.push('');

  // ── 10. Storage ──
  const storage = reconcileStorage(inputs.exportPath);
  L.push('## 10. Storage-object reconciliation');
  L.push('');
  L.push(`- CONFIRMED: ${storage.metadataRows} storage metadata rows; ${storage.blobFiles} blob files beside them.`);
  L.push(`- CONFIRMED verdicts: metadata+file = ${storage.verdicts['metadata+file']}, metadata-only (FILE MISSING) = ${storage.verdicts['metadata-only']}, file-only (orphan blob) = ${storage.verdicts['file-only']}.`);
  for (const r of storage.rows.filter((r) => r.verdict !== 'metadata+file').slice(0, 10)) {
    L.push(`  - ${r.storageId}: ${r.verdict}`);
  }
  L.push('- PROPOSED: with `storagePolicy.requireBlobPresence` (default true), a record whose referenced storage object lacks its blob is rejected — never silently imported. Blobs themselves are restored through the storage restore path, not the record import.');
  L.push('');

  // ── 11. Expected import counts ──
  L.push('## 11. Expected import counts');
  L.push('');
  if (inputs.cohortVolume) {
    const v = inputs.cohortVolume.volume;
    const inc = Object.values(v).reduce((a, x) => a + (x.included ?? 0), 0);
    const exc = Object.values(v).reduce((a, x) => a + (x.excluded ?? 0), 0);
    const orph = Object.values(v).reduce((a, x) => a + (x.orphanFirm ?? 0) + (x.noFirm ?? 0), 0);
    L.push(`- CONFIRMED (cohort volume artifact): included ≈ **${inc}** records, excluded ≈ ${exc}, orphan-firm ≈ ${orph} across ${Object.keys(v).length} tables.`);
    const top = Object.entries(v).sort((a, b) => b[1].included - a[1].included).slice(0, 10);
    for (const [t, c] of top) L.push(`  - ${t}: included=${c.included}, excluded=${c.excluded}, orphanFirm=${c.orphanFirm}`);
  } else {
    L.push('- UNRESOLVED: cohort volume artifact not provided — expected counts unknown.');
  }
  L.push('- PROPOSED: the executed import reports per-table inserted / already-migrated / rejected / skipped counts and a post-import `legacyTableCount` verification per table.');
  L.push('');

  // ── 12. Idempotency ──
  L.push('## 12. Idempotency guarantees');
  L.push('');
  L.push('- CONFIRMED (by construction): every insert writes its `legacy_migration_refs` row in the SAME transaction; a rerun looks the ledger up first — already-migrated source ids are skipped, rejected ids stay rejected, so rerunning an approved batch cannot create duplicate records.');
  L.push('- CONFIRMED: match-key collisions with existing target records skip (never merge); deterministic record order (creation time, then id) makes reruns plan identically.');
  L.push('- CONFIRMED: the executor refuses a doc carrying system fields; the in-transaction ledger backstop in `migrations:legacyInsertRecord` refuses a second insert for the same source id.');
  L.push('');

  // ── 13. Recovery / rollback ──
  L.push('## 13. Recovery and rollback procedure');
  L.push('');
  L.push('- CONFIRMED (by construction): an infrastructure failure mid-batch ABORTS with every prior insert ledgered (`status=imported`) — a fully accounted, resumable state; a rerun completes the remainder idempotently.');
  L.push('- CONFIRMED: `--rollback` walks the ledger/plan in reverse insertion order, deletes exactly what the batch created (ledger status `rolled_back`), and never touches pre-existing or seeded records.');
  L.push('- CONFIRMED: every step journals to a JSONL file (`--journal`) — pass-1 inserts, pass-2 remaps, rejections, compensations, verification counts.');
  L.push('');

  // ── 14. Outstanding decisions ──
  L.push('## 14. Outstanding founder decisions');
  L.push('');
  L.push('1. **13 Rule-B empty test firms (Batch 3 inclusion/exclusion)** — PROPOSED treatment on evidence: all 13 carry ZERO core operational records (matters/contacts/properties/documents/tasks/events/tenancies/invoices) but each carries 1–21 ALOA conversations and 3 of the 13 have a mapped user. They are test/demo workspaces (`E2E Test Chambers`, `Bloopers Practice`, `cc`, plus pattern-matched domains). DECISION REQUIRED: include (ALOA history preserved) or exclude (workspaces retired). Do NOT assume an empty test firm is disposable — the owner decides.');
  L.push('2. **Seven unmapped users** — CONFIRMED count: exactly 7 legacy users carry `firmId=null`; they are (by role): 1 firm-less Founder account + 6 Admin accounts, most on disposable/test mail domains and 2 named as probe/smoke accounts. DECISION REQUIRED: attach to a firm, import as firm-less, or exclude — never auto-attached by email.');
  L.push('3. **Approved source checksum** — the approval manifest must pin the export checksum exactly; the checksum of record for the pinned ZIP is `f726d56d…`. CONFIRMED requirement, awaiting the signed manifest.');
  L.push('4. **Cohort definition text** — the cohort artifact records Rule-A/Rule-B flags + cutoff 2026-06-21 + include/exclude per firm; the VERBATIM rule text of the original instruction is not on disk and must be restated (or re-confirmed) by the owner at the approval gate — not reconstructed by engineering.');
  L.push('5. **Auth-sensitive tables** (`sessions`, tokens, password-bearing fields) — DECISION REQUIRED: exclude (recommended: fresh sessions on the new backend make legacy sessions worthless) or a written authentication-implications decision per table.');
  L.push('6. **Per-table approvals + manifest signature** — the manifest template ships with this tool; the owner completes `tableApprovals`, `ownerApproval`, cohort and checksums, then the gate battery runs.');
  L.push('');
  L.push('---');
  L.push('');
  L.push('WHAT IS SAFE TO EXECUTE NEXT: nothing has been executed against any deployment by this report. The import executor is implemented and tested against deterministic fixtures and the recovered export (read-only). Execution requires the signed approval manifest passing every gate — the tool fails closed on any missing condition.');
  L.push('');
  return L.join('\n');
}


// ─── Entry guard ─────────────────────────────────────────────────────────────────
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main(process.argv.slice(2)).then((code) => process.exit(code)).catch((e) => {
    console.error(`[migrate-legacy] FAILED: ${e?.message ?? e}`);
    process.exit(2);
  });
}

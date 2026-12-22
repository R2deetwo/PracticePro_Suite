/**
 * migrate-legacy-convex — safe reconciliation + dry-run tooling for the
 * selective migration of the legacy Convex project into the current
 * PracticePro backend.
 * ─────────────────────────────────────────────────────────────────────────────
 * THE APPROVAL BOUNDARY (owner instruction §13, restated so nobody forgets):
 *   • This script NEVER writes to any Convex deployment in dry-run mode
 *     (the default). `--import` is an explicit second flag AND a per-table
 *     `--approve-table` list AND `--deployment` AND an environment credential
 *     — the controlled import executor runs ONLY then: batches through
 *     `npx convex import`, journal + resume, quarantine for anything not
 *     provably attributable, and a verification report that never mistakes
 *     script success for data recovery.
 *   • Legacy `_id` values are NEVER assumed valid in the current deployment.
 *     The approved-import strategy PRESERVES source IDs (so relationships
 *     stay intact) and then VERIFIES every reference: anything pointing at
 *     a record that was not part of the run is reported as unresolved for
 *     human review — never silently accepted.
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

import { readFileSync, writeFileSync, existsSync, statSync, readdirSync, mkdirSync, renameSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname, basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
  const clean = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');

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
  lines.push('> pass, (3) the ID preservation/remap policy, and (4) the approval gate in');
  lines.push('> the controlled import executor (--import + --approve-table + --deployment');
  lines.push('> + a deployment credential in the environment).');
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

  lines.push('## Reference integrity policy');
  lines.push('');
  lines.push('Every reference below points at a legacy `_id`. The approved import');
  lines.push('PRESERVES source IDs so references survive the move, and the verification');
  lines.push('pass then reports every reference whose target was NOT imported in the');
  lines.push('same run — those need human confirmation (the record may already exist at');
  lines.push('the deployment, or it may be genuinely dangling).');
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

// ─── Controlled import executor (2026-12-22) ────────────────────────────────
//
// Implements the guarded execution phase the dry-run report always deferred
// to an owner-approved future pass. The approval boundary is now ENFORCED IN
// CODE rather than assumed absent:
//
//   • Dry-run stays the default; NOTHING writes unless --import is passed
//     WITH at least one --approve-table AND --deployment AND a deployment
//     credential in the environment. Any shortfall exits 3 with a STOP.
//   • Only tables whose map entry is status 'safe' or 'transform' and whose
//     approved name matches the map can run. 'manual'/'exclude' never import.
//   • Records classified 'manual' (missing required, type mismatch, bad
//     reference, or still-invalid after transform) go to QUARANTINE, never to
//     the deployment (owner instruction: unknown-attribution records migrate
//     to quarantine, they do not get guessed in).
//   • Legacy `_id` values are PRESERVED (strategy: keep original source IDs
//     and relationships so references stay valid at the destination; Convex
//     re-import of an existing _id fails loudly rather than duplicating).
//   • A run journal (one JSON file, updated atomically after every batch)
//     makes runs resumable and idempotent: completed batches are skipped on
//     resume; no batch is ever silently re-run.
//   • The import mechanism is `npx convex import --table <target>` per batch
//     (transactional per call: a failed call writes nothing). The executor
//     never deletes or overwrites existing production records; replacement
//     mode is not offered.
//   • A verification report records what was checked and what still needs a
//     human/dashboard look. Script success is NEVER reported as data
//     recovery success — the report distinguishes the two explicitly.

export interface ImportBatch {
  file: string;
  legacyTable: string;
  target: string;
  from: number;
  to: number;
  count: number;
  ids: string[];
  status: 'pending' | 'imported' | 'failed';
  error?: string;
  parsedImportCount?: number;
}

export interface ImportTableState {
  legacyTable: string;
  target: string;
  sourceCount: number;
  passedValidation: number;
  quarantined: number;
  transformApplied: number;
  batches: ImportBatch[];
}

export interface ImportJournal {
  runId: string;
  deployment: string;
  exportPath: string;
  startedAt: string;
  updatedAt: string;
  batchSize: number;
  tables: Record<string, ImportTableState>;
}

export interface QuarantinedRecord {
  record: LegacyRecord;
  reasons: RecordIssue[];
}

export interface VerificationRow {
  legacyTable: string;
  target: string;
  sourceCount: number;
  passedValidation: number;
  quarantined: number;
  batches: number;
  batchesImported: number;
  batchesFailed: number;
  documentsReportedImported: number;
  idsImported: number;
}

export interface VerificationReport {
  deployment: string;
  runId: string;
  rows: VerificationRow[];
  unresolvedReferences: { table: string; field: string; fromId: string; toId: string; toTable: string }[];
  quarantinedTotal: number;
  completed: boolean;
  notes: string[];
}

export interface ImportRunResult {
  journal: ImportJournal;
  verification: VerificationReport;
  reportMd: string;
}

const IMPORT_CREDENTIAL_VARS = ['CONVEX_DEPLOY_KEY', 'CONVEX_OVERRIDE_ACCESS_TOKEN'];

export function importCredentialVar(): string | null {
  for (const v of IMPORT_CREDENTIAL_VARS) {
    if (typeof process.env[v] === 'string' && (process.env[v] as string).length > 0) return v;
  }
  return null;
}

/**
 * Order approved tables parents-first: if table A carries a v.id() field
 * referencing table B (both approved), B imports before A so a child's
 * reference points at an already-imported parent. Cycles fall back to name
 * order with a note (Convex does not enforce FK existence, so a cycle is a
 * report-ordering concern, not a correctness one).
 */
export function orderApprovedTables(approvedLegacy: string[], map: TableMap, currentTables: CurrentTable[]): { order: string[]; cycleNote: string | null } {
  const currentByName = new Map(currentTables.map((t) => [t.name, t]));
  const targetByLegacy = new Map(approvedLegacy.map((lt) => [lt, map[lt]?.target ?? null]));
  const legacyByTarget = new Map<string, string>();
  for (const [lt, tgt] of targetByLegacy) if (tgt) legacyByTarget.set(tgt, lt);

  const edges = new Map<string, Set<string>>(); // legacyTable -> set of legacyTables it depends on
  for (const lt of approvedLegacy) {
    const tgt = targetByLegacy.get(lt);
    const deps = new Set<string>();
    const cur = tgt ? currentByName.get(tgt) : undefined;
    if (cur && !cur.external) {
      for (const f of cur.fields) {
        if (f.refTable && legacyByTarget.has(f.refTable)) deps.add(legacyByTarget.get(f.refTable)!);
      }
    }
    edges.set(lt, deps);
  }
  const order: string[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  let cycle: string | null = null;
  const visit = (lt: string) => {
    if (visited.has(lt)) return;
    if (visiting.has(lt)) { cycle = lt; return; }
    visiting.add(lt);
    for (const d of edges.get(lt) ?? []) visit(d);
    visiting.delete(lt);
    visited.add(lt);
    order.push(lt);
  };
  for (const lt of [...approvedLegacy].sort()) visit(lt);
  return { order, cycleNote: cycle ? `Reference cycle detected at "${cycle}" — import order fell back to name order.` : null };
}

/**
 * Apply the map's renames and dropFields and strip every field the current
 * schema does not know (the transform layer). Returns the transformed record
 * and whether anything changed, so the caller can re-classify after
 * transformation.
 */
export function transformRecord(record: LegacyRecord, target: CurrentTable, mapEntry?: TableMapEntry): { record: LegacyRecord; changed: boolean } {
  const renames = mapEntry?.renames ?? {};
  const dropFields = new Set(mapEntry?.dropFields ?? []);
  const known = new Set(target.fields.map((f) => f.name));
  for (const src of Object.keys(renames)) known.add(src);
  const out: LegacyRecord = { _id: record._id };
  if (record._creationTime !== undefined) out._creationTime = record._creationTime;
  let changed = false;
  for (const [k, v] of Object.entries(record)) {
    if (k === '_id' || k === '_creationTime') continue;
    if (dropFields.has(k)) { changed = true; continue; }
    if (renames[k]) { out[renames[k]] = v; changed = true; continue; }
    if (!known.has(k)) { changed = true; continue; } // strip unknown fields
    out[k] = v;
  }
  return { record: out, changed };
}

function writeJsonAtomic(path: string, value: unknown): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  renameSync(tmp, path);
}

/** Read a small text file (journal re-load, batch re-parse for verification). */
function rf(path: string, encoding: BufferEncoding): string {
  return readFileSync(path, encoding);
}

/** Write a text file (quarantine JSONL, batch JSONL, verification report). */
function wf(path: string, data: string): void {
  writeFileSync(path, data);
}

/** Default live import: `npx convex import --table <t> --deployment <d> <file>`. */
export function defaultRunImport(args: { file: string; table: string; deployment: string }): { ok: boolean; output: string; parsedCount?: number } {
  try {
    const out = execFileSync('npx', ['convex', 'import', '--table', args.table, '--deployment', args.deployment, args.file], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      shell: process.platform === 'win32',
    });
    const m = out.match(/([0-9][0-9,]*)\s+documents?/i);
    return { ok: true, output: out.slice(-2000), parsedCount: m ? Number(m[1].replace(/,/g, '')) : undefined };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return { ok: false, output: `${e.stdout ?? ''}\n${e.stderr ?? ''}\n${e.message ?? ''}`.slice(-4000) };
  }
}

export interface ImportOptions {
  exportPath: string;
  schemaPath: string;
  map: TableMap;
  approvedLegacyTables: string[];
  deployment: string;
  runDir: string;
  batchSize?: number;
  /** Build batches + journal + quarantine but never call the CLI (extra safety tier). */
  noExecute?: boolean;
  runImportFn?: (args: { file: string; table: string; deployment: string }) => { ok: boolean; output: string; parsedCount?: number };
  now?: () => string;
}

export async function runControlledImport(opts: ImportOptions): Promise<ImportRunResult> {
  const runImport = opts.runImportFn ?? defaultRunImport;
  const now = opts.now ?? (() => new Date().toISOString());
  const batchSize = Math.max(1, opts.batchSize ?? 200);

  // ── Approval validation (fail closed) ──
  const currentTables = parseCurrentSchema(opts.schemaPath);
  const currentByName = new Map(currentTables.map((t) => [t.name, t]));
  const currentTableNames = new Set(currentTables.map((t) => t.name));
  const approved = [...new Set(opts.approvedLegacyTables)];
  if (!approved.length) throw new Error('no tables approved — pass --approve-table at least once');
  for (const lt of approved) {
    const entry = opts.map[lt];
    if (!entry) throw new Error(`approved table "${lt}" has no mapping entry`);
    if (entry.status !== 'safe' && entry.status !== 'transform') {
      throw new Error(`approved table "${lt}" has status "${entry.status}" — only 'safe' or 'transform' tables can import`);
    }
    if (!entry.target || !currentByName.has(entry.target)) {
      throw new Error(`approved table "${lt}" maps to "${entry.target ?? '—'}" which does not exist in the current schema`);
    }
  }

  const loaded = await loadLegacyExport(opts.exportPath);
  const byName = new Map(loaded.tables.map((t) => [t.name, t]));
  const { order, cycleNote } = orderApprovedTables(approved, opts.map, currentTables);

  mkdirSync(opts.runDir, { recursive: true });
  mkdirSync(join(opts.runDir, 'quarantine'), { recursive: true });
  mkdirSync(join(opts.runDir, 'batches'), { recursive: true });

  const journalPath = join(opts.runDir, 'journal.json');
  const journal: ImportJournal = {
    runId: (opts.runDir.split(/[\\/]/).filter(Boolean).pop() ?? 'run'),
    deployment: opts.deployment,
    exportPath: opts.exportPath,
    startedAt: now(),
    updatedAt: now(),
    batchSize,
    tables: {},
  };
  if (existsSync(journalPath)) {
    // Resume: load the existing journal, keep completed batches.
    const prior = JSON.parse(rf(journalPath, 'utf8')) as ImportJournal;
    if (prior.deployment !== opts.deployment) {
      throw new Error(`journal belongs to deployment "${prior.deployment}", refusing to resume against "${opts.deployment}"`);
    }
    journal.startedAt = prior.startedAt;
    journal.tables = prior.tables;
  }

  const quarantinedTotal = { n: 0 };
  const importedIdsByTarget = new Map<string, Set<string>>();
  let runStopped = false; // fail-closed: once a batch fails, later tables must not import

  for (const lt of order) {
    const entry = opts.map[lt];
    const target = currentByName.get(entry.target!)!;
    const legacy = byName.get(lt);
    const state: ImportTableState = journal.tables[lt] ?? {
      legacyTable: lt,
      target: entry.target!,
      sourceCount: legacy?.records.length ?? 0,
      passedValidation: 0,
      quarantined: 0,
      transformApplied: 0,
      batches: [],
    };

    if (!legacy) {
      state.batches = state.batches ?? [];
      journal.tables[lt] = state;
      continue;
    }

    if (!journal.tables[lt]) journal.tables[lt] = state;
    const alreadyClassified = state.passedValidation + state.quarantined > 0 || state.batches.length > 0;

    if (!alreadyClassified) {
      // ── Classify → transform → quarantine / batch files ──
      const cleanRecords: LegacyRecord[] = [];
      const quarantine: QuarantinedRecord[] = [];
      for (const rec of legacy.records) {
        const first = classifyRecord(rec, target, entry, currentTableNames);
        if (first.cls === 'manual') { quarantine.push({ record: rec, reasons: first.issues }); continue; }
        let candidate = rec;
        if (first.cls === 'transform' || (entry.renames && Object.keys(entry.renames).length) || (entry.dropFields && entry.dropFields.length)) {
          const tr = transformRecord(rec, target, entry);
          candidate = tr.record;
          if (tr.changed) state.transformApplied++;
        }
        const second = classifyRecord(candidate, target, entry, currentTableNames);
        if (second.cls === 'manual') { quarantine.push({ record: candidate, reasons: second.issues }); continue; }
        cleanRecords.push(candidate);
      }
      state.passedValidation = cleanRecords.length;
      state.quarantined = quarantine.length;
      quarantinedTotal.n += quarantine.length;
      if (quarantine.length) {
        const qPath = join(opts.runDir, 'quarantine', `${lt}.jsonl`);
        wf(qPath, quarantine.map((q) => JSON.stringify({ _quarantine: { legacyId: q.record._id, reasons: q.reasons }, record: q.record })).join('\n') + '\n');
      }
      for (let i = 0; i < cleanRecords.length; i += batchSize) {
        const slice = cleanRecords.slice(i, i + batchSize);
        const file = join(opts.runDir, 'batches', `${lt}__${String(i).padStart(6, '0')}.jsonl`);
        wf(file, slice.map((r) => JSON.stringify(r)).join('\n') + '\n');
        state.batches.push({
          file,
          legacyTable: lt,
          target: entry.target!,
          from: i,
          to: i + slice.length,
          count: slice.length,
          ids: slice.map((r) => r._id),
          status: 'pending',
        });
      }
      journal.updatedAt = now();
      writeJsonAtomic(journalPath, journal);
    }

    // ── Execute pending batches (resume skips imported/failed ones) ──
    if (runStopped) continue; // journal keeps earlier tables' state; nothing after the failure runs
    for (const batch of state.batches) {
      if (batch.status === 'imported') {
        const set = importedIdsByTarget.get(batch.target) ?? new Set<string>();
        for (const id of batch.ids) set.add(id);
        importedIdsByTarget.set(batch.target, set);
        continue;
      }
      if (batch.status === 'failed') continue; // a failed batch is re-run only on an explicit fresh journal reset — never blind-retried
      if (opts.noExecute) { journal.updatedAt = now(); writeJsonAtomic(journalPath, journal); continue; }
      const res = runImport({ file: batch.file, table: batch.target, deployment: opts.deployment });
      if (res.ok) {
        batch.status = 'imported';
        batch.parsedImportCount = res.parsedCount ?? batch.count;
      } else {
        batch.status = 'failed';
        batch.error = res.output;
      }
      journal.updatedAt = now();
      writeJsonAtomic(journalPath, journal);
      if (res.ok) {
        const set = importedIdsByTarget.get(batch.target) ?? new Set<string>();
        for (const id of batch.ids) set.add(id);
        importedIdsByTarget.set(batch.target, set);
      } else {
        // Fail-closed: stop the WHOLE run on the first failed batch — later
        // tables (children in reference order) must not import on top of a
        // failed parent. Nothing destructive happened (import calls are
        // transactional); the journal records exactly where to resume after
        // the owner inspects the error.
        journal.updatedAt = now();
        writeJsonAtomic(journalPath, journal);
        runStopped = true;
        break;
      }
    }
  }

  // ── Verification ──
  const rows: VerificationRow[] = [];
  for (const lt of order) {
    const st = journal.tables[lt];
    if (!st) continue;
    const imported = st.batches.filter((b) => b.status === 'imported');
    const failed = st.batches.filter((b) => b.status === 'failed');
    rows.push({
      legacyTable: lt,
      target: st.target,
      sourceCount: st.sourceCount,
      passedValidation: st.passedValidation,
      quarantined: st.quarantined,
      batches: st.batches.length,
      batchesImported: imported.length,
      batchesFailed: failed.length,
      documentsReportedImported: imported.reduce((a, b) => a + (b.parsedImportCount ?? b.count), 0),
      idsImported: imported.reduce((a, b) => a + b.ids.length, 0),
    });
  }

  // Reference integrity: for every imported record's v.id() fields (where the
  // referenced table is also an approved target), the referenced _id must
  // have been imported in this run. Anything else is reported as UNRESOLVED
  // for human review — the target may legitimately hold the record already.
  const unresolvedReferences: VerificationReport['unresolvedReferences'] = [];
  const currentByName2 = new Map(currentTables.map((t) => [t.name, t]));
  for (const lt of order) {
    const entry = opts.map[lt];
    const target = currentByName2.get(entry.target!);
    if (!target || target.external) continue;
    const refFields = target.fields.filter((f) => f.refTable);
    if (!refFields.length) continue;
    const st = journal.tables[lt];
    if (!st) continue;
    const importedIdsByLegacy = new Set(st.batches.filter((b) => b.status === 'imported').flatMap((b) => b.ids));
    for (const batch of st.batches.filter((b) => b.status === 'imported')) {
      const text = rf(batch.file, 'utf8');
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        const rec = JSON.parse(line) as LegacyRecord;
        for (const f of refFields) {
          const val = rec[f.name];
          if (typeof val !== 'string' || !val) continue;
          const refTargetLegacy = approved.find((a) => opts.map[a]?.target === f.refTable);
          const knownIds = refTargetLegacy ? importedIdsByTarget.get(f.refTable!) : undefined;
          if (!refTargetLegacy || !knownIds) {
            unresolvedReferences.push({ table: st.target, field: f.name, fromId: rec._id, toId: val, toTable: f.refTable! });
          } else if (!knownIds.has(val) && !importedIdsByLegacy.has(val)) {
            unresolvedReferences.push({ table: st.target, field: f.name, fromId: rec._id, toId: val, toTable: f.refTable! });
          }
        }
      }
    }
  }

  const completed = rows.every((r) => r.batchesFailed === 0);
  const notes: string[] = [
    'Source/target comparison uses the run journal: source counts from the export, imported counts from the import CLI output (parsedCount when the CLI printed one, batch count otherwise).',
    'A dashboard spot-check of one imported record per table is still the owner\u2019s confirmation step — script success is not data recovery.',
    'Unresolved references point at IDs that were NOT imported in this run; they may pre-exist at the deployment or be genuinely dangling — review before sign-off.',
    cycleNote ?? 'Import order was parents-first by v.id() dependency.',
  ];
  if (opts.noExecute) {
    notes.unshift('NO-EXECUTE REHEARSAL — batches, journal and quarantine were built but NOTHING was written to any deployment. "Completed: yes" here means "no failed batches", not "data recovered".');
  }
  const verification: VerificationReport = {
    deployment: opts.deployment,
    runId: journal.runId,
    rows,
    unresolvedReferences,
    quarantinedTotal: quarantinedTotal.n,
    completed,
    notes,
  };

  const md = buildVerificationReportMd(verification);
  wf(join(opts.runDir, 'verification-report.md'), md);
  writeJsonAtomic(journalPath, journal);
  return { journal, verification, reportMd: md };
}

export function buildVerificationReportMd(v: VerificationReport): string {
  const lines: string[] = [];
  lines.push('# Controlled import — verification report');
  lines.push('');
  lines.push(`Run: \`${v.runId}\` · Deployment: \`${v.deployment}\` · Completed: **${v.completed ? 'yes' : 'NO — failed batches present'}**`);
  lines.push('');
  lines.push('| Legacy table | Target | Source | Validated | Quarantined | Batches | Imported batches | Failed | Docs imported | IDs imported |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const r of v.rows) {
    lines.push(`| ${r.legacyTable} | ${r.target} | ${r.sourceCount} | ${r.passedValidation} | ${r.quarantined} | ${r.batches} | ${r.batchesImported} | ${r.batchesFailed} | ${r.documentsReportedImported} | ${r.idsImported} |`);
  }
  lines.push('');
  lines.push(`Quarantined records total: **${v.quarantinedTotal}** (per-table JSONL under \`quarantine/\` with machine-readable reasons).`);
  lines.push('');
  if (v.unresolvedReferences.length) {
    lines.push(`## Unresolved references (${v.unresolvedReferences.length}) — review before sign-off`);
    lines.push('');
    for (const u of v.unresolvedReferences.slice(0, 50)) {
      lines.push(`- ${u.table}.${u.field}: \`${u.fromId}\` → \`${u.toId}\` (target table \`${u.toTable}\`)`);
    }
    if (v.unresolvedReferences.length > 50) lines.push(`- …and ${v.unresolvedReferences.length - 50} more`);
    lines.push('');
  } else {
    lines.push('## Unresolved references');
    lines.push('');
    lines.push('(none among imported records with cross-table references)');
    lines.push('');
  }
  lines.push('## Notes');
  lines.push('');
  for (const n of v.notes) lines.push(`- ${n}`);
  lines.push('');
  return lines.join('\n');
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

const STOP_MESSAGE = `
────────────────────────────────────────────────────────────────────────
STOP — approval boundary reached.

An import can only start when ALL of these are true:
  • --import is passed (explicit second-flag approval), AND
  • --approve-table names every table you approve (map entries must be
    status 'safe' or 'transform' — 'manual'/'exclude' never import), AND
  • --deployment names the TARGET deployment (confirmed identity, not
    assumed), AND
  • a deployment credential is present in the environment
    (CONVEX_DEPLOY_KEY or CONVEX_OVERRIDE_ACCESS_TOKEN — from the custody
    store, never pasted into chat, code, or tracked files).

Recommended sequence (owner):
  1. node scripts/legacy-convex-export.mjs --deployment gregarious-malamute-537
     (the legacy source; a Convex access token from the practicepro-s-projects
     team must be in CONVEX_OVERRIDE_ACCESS_TOKEN)
  2. node scripts/migrate-legacy-convex.ts --export ./tmp/legacy-export.zip
     --report ./tmp/legacy-reconciliation.md   (dry-run review)
  3. Edit the map (status safe/transform, matchKeys, renames, dropFields)
  4. Reconcile the target backup/snapshot FIRST (dashboard export of the
     target deployment) — no import without a fresh target backup
  5. node scripts/migrate-legacy-convex.ts --export <export> --map <map.json>
     --import --approve-table <t1> --approve-table <t2> --deployment grand-starfish-982
     --run-dir ./tmp/migration-runs/<run-id> --batch-size 200
     (add --no-execute for a journal/dry rehearsal of the exact batches)
  6. Resume after any interruption with the SAME command — completed
     batches are skipped via the journal. Failed batches stop the run and
     wait for human inspection; nothing is deleted or overwritten.

Exit codes: 0 ok · 2 usage/IO · 3 approval gate · 5 import batch failed
────────────────────────────────────────────────────────────────────────
`;

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.help || !args.export) {
    console.log('Usage: node scripts/migrate-legacy-convex.ts --export <dir|zip> [--schema convex/schema.ts] [--map <json>] [--emit-map-proposal <file>] [--report <md>] [--dry-run (default)] [--verbose]');
    console.log('      Controlled import (owner-approved only): --import --approve-table <t>... --deployment <deployment> --run-dir <dir> [--batch-size N] [--no-execute]');
    return args.help ? 0 : 2;
  }
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const schemaPath = resolve(String(args.schema ?? join(repoRoot, 'convex/schema.ts')));

  console.error(`[migrate-legacy] loading export: ${args.export}`);
  const loaded = await loadLegacyExport(String(args.export));
  const currentTables = parseCurrentSchema(schemaPath);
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
  console.log(md);

  const approvedTables = ((): string[] => {
    const v = args['approve-table'];
    if (v === undefined) return [];
    if (Array.isArray(v)) return v.map(String);
    return [String(v)];
  })();
  const wantsImport = Boolean(args.import) || approvedTables.length > 0;
  const credentialVar = importCredentialVar();

  // The approval boundary: import requires --import AND >=1 --approve-table
  // AND --deployment AND an environment credential. Any shortfall -> STOP.
  if (wantsImport && (!args.import || !approvedTables.length || !args.deployment || !credentialVar)) {
    if (args.import && !credentialVar) {
      console.error('[migrate-legacy] STOP: no deployment credential in the environment (CONVEX_DEPLOY_KEY or CONVEX_OVERRIDE_ACCESS_TOKEN).');
    }
    console.error(STOP_MESSAGE);
    return 3;
  }

  if (wantsImport) {
    if (!args.map) {
      console.error('[migrate-legacy] STOP: --import requires an explicit --map with statuses you personally set (safe/transform). Never import on a generated name-match proposal.');
      return 3;
    }
    try {
      const runDirArg = String(args['run-dir'] ?? join('./tmp', `migration-run-${nowStamp()}`));
      const result = await runControlledImport({
        exportPath: String(args.export),
        schemaPath,
        map: JSON.parse(readFileSync(resolve(String(args.map)), 'utf8')) as TableMap,
        approvedLegacyTables: approvedTables,
        deployment: String(args.deployment),
        runDir: resolve(runDirArg),
        batchSize: args['batch-size'] ? Number(args['batch-size']) : undefined,
        noExecute: Boolean(args['no-execute']),
      });
      console.log(result.reportMd);
      console.error(`[migrate-legacy] run journal: ${resolve(runDirArg, 'journal.json')}`);
      if (!result.verification.completed) {
        console.error('[migrate-legacy] RUN NOT COMPLETE — failed batches present; inspect journal.json + verification-report.md. Nothing was deleted or overwritten. Resume with the same command after resolving the cause.');
        return 5;
      }
      console.error('[migrate-legacy] all approved batches imported; dashboard spot-check one record per table before declaring the data recovered.');
      return 0;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[migrate-legacy] import refused: ${msg}`);
      return 2;
    }
  }

  return 0;
}

function nowStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

function parseArgs(argv: string[]): Record<string, string | boolean | string[]> {
  const out: Record<string, string | boolean | string[]> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run' || a === '--verbose' || a === '--import' || a === '--no-execute' || a === '--help') out[a.slice(2)] = true;
    else if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        const prev = out[key];
        if (Array.isArray(prev)) prev.push(next);
        else if (prev !== undefined) out[key] = [String(prev), next];
        else out[key] = next;
        i++;
      } else out[key] = true;
    }
  }
  return out;
}

// ─── Entry guard ─────────────────────────────────────────────────────────────
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main(process.argv.slice(2)).then((code) => process.exit(code)).catch((e) => {
    console.error(`[migrate-legacy] FAILED: ${e?.message ?? e}`);
    process.exit(2);
  });
}

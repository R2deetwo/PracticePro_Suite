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

import { readFileSync, writeFileSync, existsSync, statSync, readdirSync } from 'node:fs';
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
STOP — approval boundary reached.

Actual imports are NOT implemented in this delivery, by instruction
(§13: "Do not execute an actual import during this assignment").

Next steps, in order:
  1. Review the dry-run report (every match is a proposal).
  2. Edit/emit the table map: set status 'safe' | 'transform' per table,
     define matchKeys for idempotency and renames/dropFields per table.
  3. Approve the migration plan (transformation layer, two-pass ID
     remap, legacy_migration_refs mapping table, rollback strategy).
  4. Only then is the guarded import executor implemented — per-table
     approvals, dry-run verification first, backup + rollback plan.
────────────────────────────────────────────────────────────────────────
`;

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.help || !args.export) {
    console.log('Usage: node scripts/migrate-legacy-convex.ts --export <dir|zip> [--schema convex/schema.ts] [--map <json>] [--emit-map-proposal <file>] [--report <md>] [--dry-run (default)] [--verbose]');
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

  if (args.import || args['approve-table']) {
    console.error(STOP_MESSAGE);
    return 3;
  }
  return 0;
}

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run' || a === '--verbose' || a === '--import' || a === '--help') out[a.slice(2)] = true;
    else if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { out[key] = next; i++; }
      else out[key] = true;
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

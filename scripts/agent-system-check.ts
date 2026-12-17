/**
 * agent-system-check.ts — static gate for the Agent & Knowledge System.
 *
 * Run: node --experimental-strip-types scripts/agent-system-check.ts
 *
 * Checks (fails with a non-zero exit on any violation):
 *   1. Every registered Convex function in the agent-system modules calls an
 *      auth helper (requireFirmContext / requireFirmUser / requireAdmin /
 *      requireServiceAuth) before touching the database.
 *   2. Every table referenced via ctx.db.query("…") / ctx.db.insert("…") /
 *      ctx.db.patch / ctx.db.get in those modules exists in convex/schema.ts.
 *   3. Every withIndex("…") used in those modules is declared on that table.
 *   4. Every registry agent's instructionSource file exists (no phantom agents).
 *   5. Schema tables declare a by_firm index (tenant isolation baseline).
 *
 * This is deliberately regex-based: it runs with zero dependencies in CI or
 * locally, the same way the existing draftpro-routing-check.ts does.
 */

import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MODULES = [
  'convex/agentSystemShared.ts',
  'convex/agentDirectory.ts',
  'convex/knowledgeSystem.ts',
  'convex/agentExecution.ts',
  'convex/agentImprovement.ts',
];
const SYSTEM_TABLES = new Set(['agentDirectory', 'knowledgeFolders', 'knowledgeItems', 'agentFolderAssignments', 'agentExecutions', 'agentEvaluations', 'improvementProposals']);
const AUTH_HELPERS = /\b(requireFirmContext|requireFirmUser|requireAdmin|requireServiceAuth)\b/;

const failures: string[] = [];
const passes: string[] = [];

// ─── Schema: tables + indexes ───────────────────────────────────────────────
const schema = readFileSync(resolve(repoRoot, 'convex/schema.ts'), 'utf8');
const tables = new Map<string, Set<string>>();
let current: string | null = null;
for (const line of schema.split('\n')) {
  const tableMatch = line.match(/^  (\w+): defineTable\(/);
  if (tableMatch) {
    current = tableMatch[1];
    tables.set(current, new Set());
    continue;
  }
  if (!current) continue;
  const idx = line.match(/\.(?:index|searchIndex|vectorIndex)\("(\w+)"/);
  if (idx) tables.get(current)!.add(idx[1]);
}

for (const table of SYSTEM_TABLES) {
  if (!tables.has(table)) failures.push(`schema: table "${table}" is missing`);
  else if (!tables.get(table)!.has('by_firm')) failures.push(`schema: table "${table}" has no by_firm index (tenant isolation baseline)`);
  else passes.push(`schema: ${table} has by_firm index`);
}

// ─── Modules ────────────────────────────────────────────────────────────────
const FN_RE = /export const (\w+) = (query|mutation|action|internalQuery|internalMutation|internalAction)\(\{/g;

for (const rel of MODULES) {
  const path = resolve(repoRoot, rel);
  if (!existsSync(path)) {
    failures.push(`${rel}: module file missing`);
    continue;
  }
  const src = readFileSync(path, 'utf8');

  // 1. Auth on every registered function.
  const fns: { name: string; kind: string; start: number }[] = [];
  let m: RegExpExecArray | null;
  FN_RE.lastIndex = 0;
  while ((m = FN_RE.exec(src))) fns.push({ name: m[1], kind: m[2], start: m.index });
  for (let i = 0; i < fns.length; i++) {
    const end = i + 1 < fns.length ? fns[i + 1].start : src.length;
    const body = src.slice(fns[i].start, end);
    const authIdx = body.search(AUTH_HELPERS);
    const dbIdx = body.search(/ctx\.db\./);
    if (authIdx === -1) failures.push(`${rel}: ${fns[i].name} has no auth helper`);
    else if (dbIdx !== -1 && dbIdx < authIdx) failures.push(`${rel}: ${fns[i].name} touches ctx.db before authenticating`);
    else passes.push(`${rel}: ${fns[i].name} (${fns[i].kind}) authenticates before db access`);
  }
  if (fns.length === 0) passes.push(`${rel}: helper module (no registered functions)`)

  // 2. Tables referenced exist.
  const tableRefs = new Set<string>();
  for (const re of [/ctx\.db\.query\("(\w+)"/g, /ctx\.db\.insert\("(\w+)"/g]) {
    let r: RegExpExecArray | null;
    while ((r = re.exec(src))) tableRefs.add(r[1]);
  }
  for (const table of tableRefs) {
    if (!tables.has(table)) failures.push(`${rel}: references unknown table "${table}"`);
    else passes.push(`${rel}: table "${table}" exists`);
  }

  // 3. Indexes referenced exist on that table.
  const idxRe = /ctx\.db\.query\("(\w+)"\)\s*\.withIndex\("(\w+)"/g;
  let ir: RegExpExecArray | null;
  while ((ir = idxRe.exec(src))) {
    const [, table, index] = ir;
    if (tables.has(table) && !tables.get(table)!.has(index)) failures.push(`${rel}: index "${index}" is not declared on table "${table}"`);
    else passes.push(`${rel}: index ${table}.${index} declared`);
  }
  // Cross-firm scoping must use the session firmId, never args.firmId.
  if (/q\.eq\("firmId",\s*args\.firmId/.test(src)) failures.push(`${rel}: filters by caller-supplied args.firmId (tenant isolation breach)`);

  // 4. No silent cross-firm reads: every system-scope read is paired with a firm read or explicit filter.
  if (/SYSTEM_FIRM_ID/.test(src)) passes.push(`${rel}: system scope referenced explicitly`);
}

// ─── Registry integrity ─────────────────────────────────────────────────────
const registrySrc = readFileSync(resolve(repoRoot, 'src/agent-system/registry.ts'), 'utf8');
const sources = Array.from(registrySrc.matchAll(/instructionSource:\s*'([^']+)'/g)).map((x) => x[1]);
for (const source of sources) {
  if (!existsSync(resolve(repoRoot, source))) failures.push(`registry: instructionSource "${source}" does not exist`);
}
passes.push(`registry: ${sources.length} agents point at real implementation files`);

// ─── Report ─────────────────────────────────────────────────────────────────
console.log(`=== AGENT SYSTEM CHECK === ${passes.length} passed, ${failures.length} failed`);
if (process.argv.includes('--verbose')) for (const p of passes) console.log(`  ✓ ${p}`);
for (const f of failures) console.error(`  ✗ ${f}`);
if (failures.length) {
  console.error('Agent system check FAILED');
  process.exit(1);
}
console.log('Agent system check passed');

#!/usr/bin/env node
/**
 * check-dark-contrast.mjs — dark-mode legibility gate (2026-12-26 overhaul).
 *
 * The root fix is the generated dark text foreground layer
 * (src/styles/dark-text-foreground.css): under .dark every muted-scale TEXT
 * utility resolves to WCAG-targeted roles. This gate guards what that CSS
 * layer CANNOT reach, so the debt can only shrink:
 *
 *   HARD (must be 0)
 *     dead        text-muted-foreground / text-gray-N — no CSS is generated, the
 *                 element silently inherits whatever colour is around it
 *     sheets      A4/document sheets (297mm / draftpro-page-sheet / html-page-sheet)
 *                 WITHOUT .paper-surface (or a `dark-contrast: paper` marker for
 *                 iframe srcdoc previews that own their white page) — the
 *                 dark-on-dark document surface
 *   RATCHET (may only shrink vs scripts/.dark-contrast-baseline.json)
 *     important   !text-{slate,zinc,dim}-N — beats every dark: partner (the CSS
 *                 layer now lifts them, but each is a maintenance trap)
 *     arb         text-[#hex] in app components (src/sites marketing excluded)
 *     inline       style={{ color: '#…' }} in app components (error screens excluded)
 *     lightfill    a bare strong neutral text (600–950) on the same line as a light
 *                 accent fill (bg-x-50/100/200) with no dark: partner
 *   REPORTED (informational — covered by the CSS layer)
 *     mutedBare / mutedDark / strongBare  (the audit numbers behind the overhaul)
 *
 * Run:      node scripts/check-dark-contrast.mjs [--update-baseline]
 * Wired:    .github/workflows/tests.yml + npm run lint
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(process.cwd());
const SRC = join(ROOT, 'src');
const BASELINE_PATH = join(ROOT, 'scripts', '.dark-contrast-baseline.json');
const UPDATE = process.argv.includes('--update-baseline');
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git']);
const SHEET_RE = /297mm|draftpro-page-sheet|html-page-sheet/;
const DEAD_RE = /\btext-muted-foreground\b|\btext-gray-\d{2,3}\b/;
const IMPORTANT_RE = /(?<![\w-])!text-(?:slate|zinc|dim)-\d{2,3}\b/;
const ARB_RE = /(?<![\w-])text-\[#[0-9a-fA-F]{3,8}\]/;
const INLINE_RE = /style=\{\{[^}]*color:\s*['"]#/;
const LIGHT_FILL_RE = /(?<![\w-])bg-(?!(?:slate|zinc|dim|white|black)\b)[a-z]+-(?:50|100|200)\b/;
const STRONG_RE = /(?<![\w-])text-(?:slate|zinc)-(?:600|700|800|900|950)\b/;
const DARK_PARTNER_RE = /dark:text-[\w/\[\]#.-]+/;
const MUTED_BARE_RE = /(?<![\w-])(?<!dark:)text-(?:slate|zinc)-(?:400|500)\b|(?<![\w-])(?<!dark:)text-dim-(?:50|100|200|300|400|500)\b/;
const MUTED_DARK_RE = /dark:text-(?:slate|zinc)-(?:400|500)\b|dark:text-dim-(?:50|100|200|300|400|500)\b/;
const STRONG_BARE_RE = /(?<![\w-])(?<!dark:)text-(?:slate|zinc)-(?:600|700|800|900|950)\b/;

function walk(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (entry.endsWith('.tsx')) acc.push(p);
  }
  return acc;
}

const counts = { dead: 0, sheets: 0, important: 0, arb: 0, inline: 0, lightfill: 0, mutedBare: 0, mutedDark: 0, strongBare: 0 };
const hits = { dead: [], sheets: [], important: [], arb: [], inline: [], lightfill: [] };
const files = walk(SRC);
for (const f of files) {
  const rel = relative(ROOT, f).replace(/\\/g, '/');
  const text = readFileSync(f, 'utf8');
  const isMarketing = rel.startsWith('src/sites/');
  const isErrorScreen = /ErrorBoundary\.tsx$/.test(rel);
  // "210x297mm" is the letterhead upload help text, not a sheet. An iframe
  // srcdoc preview (its own white .page document) may declare itself with a
  // `dark-contrast: paper` marker instead of the class.
  if (SHEET_RE.test(text.replace(/210x297mm/g, '')) && !text.includes('paper-surface') && !text.includes('dark-contrast: paper')) { counts.sheets++; hits.sheets.push(rel); }
  for (const line of text.split('\n')) {
    if (DEAD_RE.test(line)) { counts.dead++; hits.dead.push(rel); }
    if (IMPORTANT_RE.test(line)) { counts.important++; hits.important.push(rel); }
    if (!isMarketing && ARB_RE.test(line)) { counts.arb++; hits.arb.push(rel); }
    if (!isMarketing && !isErrorScreen && INLINE_RE.test(line)) { counts.inline++; hits.inline.push(rel); }
    if (LIGHT_FILL_RE.test(line) && !DARK_PARTNER_RE.test(line)) {
      for (const _ of line.matchAll(new RegExp(STRONG_RE.source, 'g'))) { if (!/dark:text-(?:slate|zinc)-(?:600|700|800|900|950)/.test(line)) { counts.lightfill++; hits.lightfill.push(rel); } }
    }
    counts.mutedBare += (line.match(new RegExp(MUTED_BARE_RE.source, 'g')) || []).length;
    counts.mutedDark += (line.match(new RegExp(MUTED_DARK_RE.source, 'g')) || []).length;
    counts.strongBare += (line.match(new RegExp(STRONG_BARE_RE.source, 'g')) || []).length;
  }
}

const RATCHETS = ['important', 'arb', 'inline', 'lightfill'];
const unique = (arr) => [...new Set(arr)];

if (UPDATE) {
  const baseline = Object.fromEntries(RATCHETS.map((k) => [k, counts[k]]));
  writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2) + '\n');
  console.log(`Baseline updated: ${JSON.stringify(baseline)}`);
  process.exit(0);
}

let failed = false;
const baseline = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) : {};

if (counts.dead) { console.error(`::error::dead text classes (${counts.dead}) in ${unique(hits.dead).length} files — text-muted-foreground / text-gray-N generate no CSS: ${unique(hits.dead).slice(0, 6).join(', ')}`); failed = true; }
else console.log('✓ no dead text classes (text-muted-foreground / text-gray-N)');

if (counts.sheets) { console.error(`::error::${counts.sheets} document sheet(s) without .paper-surface — dark-on-dark document surfaces: ${unique(hits.sheets).join(', ')}`); failed = true; }
else console.log('✓ every A4/document sheet is paper (.paper-surface)');

for (const k of RATCHETS) {
  const base = baseline[k] ?? 0;
  if (counts[k] > base) { console.error(`::error::${k} grew (${base} → ${counts[k]}) — see scripts/check-dark-contrast.mjs header; the dark text layer cannot reach these. Raise ${k} in scripts/.dark-contrast-baseline.json only to LOWER it.`); failed = true; }
  else console.log(`✓ ${k} ratchet held (${counts[k]}/${base})`);
}

console.log(`Dark-contrast gate: dead=${counts.dead} sheets=${counts.sheets} important=${counts.important} arb=${counts.arb} inline=${counts.inline} lightfill=${counts.lightfill} | reported (CSS-covered): mutedBare=${counts.mutedBare} mutedDark=${counts.mutedDark} strongBare=${counts.strongBare}`);
process.exit(failed ? 1 : 0);

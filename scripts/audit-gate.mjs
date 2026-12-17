#!/usr/bin/env node
/**
 * audit-gate.mjs — OPS-06 dependency-security gate.
 *
 * Runs `npm audit --omit=dev --json` and FAILS CI when any PRODUCTION
 * dependency carries a critical or high advisory that is not consciously
 * triaged in scripts/audit-allowlist.json.
 *
 * Design rules:
 *   - Prod-only (`--omit=dev`): build tooling (vite, eslint, tsc...) never
 *     ships to users; its advisories are tracked in worklog rounds, not gated.
 *   - Moderate/low advisories are REPORTED, not gating — the ratchet philosophy
 *     is: critical/high are incidents, moderate/low are hygiene.
 *   - Every allowlist entry MUST carry a reason and a review-by date; an entry
 *     past its `expires` date fails the gate, so debt cannot hide forever.
 *
 * Run locally:  node scripts/audit-gate.mjs
 * Run in CI:    .github/workflows/tests.yml (after `npm ci`)
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const ALLOWLIST_PATH = join(ROOT, 'scripts', 'audit-allowlist.json');

const BLOCKING = new Set(['critical', 'high']);
const TODAY = new Date().toISOString().slice(0, 10);

let allowlist = { comment: 'see audit-gate.mjs header', entries: {} };
try {
  allowlist = JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8'));
} catch {
  // no allowlist file — everything must be clean; keep going with defaults
}

let raw;
try {
  raw = execFileSync('npm', ['audit', '--omit=dev', '--json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
} catch (err) {
  // npm audit exits non-zero when advisories exist — the JSON is still on stdout
  raw = (err && err.stdout) || '';
  if (!raw) {
    console.error('audit-gate: npm audit produced no output — cannot gate. Failing safe.');
    process.exit(1);
  }
}

let audit;
try {
  audit = JSON.parse(raw);
} catch {
  console.error('audit-gate: could not parse npm audit JSON — failing safe.');
  process.exit(1);
}

const vulns = audit.vulnerabilities || {};
const entries = allowlist.entries || {};

const blocking = [];
const triaged = [];
const minor = [];

for (const [name, v] of Object.entries(vulns)) {
  const severity = v.severity;
  const viaIds = v.via
    .filter((x) => typeof x === 'object')
    .map((x) => x.url ? x.url.split('/').pop() : x.title);

  if (!BLOCKING.has(severity)) {
    minor.push(`${name} (${severity}) via ${viaIds.join(', ')}`);
    continue;
  }

  const entry = entries[name];
  if (!entry) {
    blocking.push(`${name} (${severity}) via ${viaIds.join(', ')} — no allowlist entry`);
    continue;
  }
  if (!entry.reason || !entry.expires) {
    blocking.push(`${name} (${severity}) — allowlist entry missing "reason"/"expires"; triage properly`);
    continue;
  }
  if (entry.expires < TODAY) {
    blocking.push(`${name} (${severity}) — allowlist entry EXPIRED ${entry.expires} ("${entry.reason}"); re-triage or fix`);
    continue;
  }
  triaged.push(`${name} (${severity}) until ${entry.expires} — ${entry.reason}`);
}

console.log(`audit-gate: prod vulnerabilities total=${Object.keys(vulns).length}`);
for (const t of triaged) console.log(`  triaged: ${t}`);
for (const m of minor) console.log(`  minor (non-gating): ${m}`);

if (blocking.length > 0) {
  console.error('');
  console.error(`audit-gate: FAIL — ${blocking.length} blocking production advisories:`);
  for (const b of blocking) console.error(`  BLOCK: ${b}`);
  console.error('  Fix with a non-breaking bump if possible; otherwise add a triaged,');
  console.error('  dated entry to scripts/audit-allowlist.json (reason + expires).');
  process.exit(1);
}

console.log('audit-gate: PASS — no untriaged critical/high advisories in production dependencies.');

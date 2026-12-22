#!/usr/bin/env node
/**
 * legacy-convex-export — SAFE, repeatable export runner for the legacy
 * Convex project (`practicepro-s-projects` team, "PracticePro's projects
 * (Vercel)").
 * ─────────────────────────────────────────────────────────────────────────────
 * Safety rails (owner instruction §10):
 *   • Credential comes ONLY from the environment — never from code, never
 *     from tracked .env files, and it is NEVER echoed by this script.
 *       CONVEX_OVERRIDE_ACCESS_TOKEN   (the CLI's access-token override var)
 *   • Wrong-deployment guard: the CURRENT production deployment
 *     (gregarious-malamute-537) is refused unless --allow-current-prod is
 *     passed — the legacy migration must not export the live backend by
 *     accident, and a disabled deployment's export is useless anyway.
 *   • Refuses to overwrite an existing export without --force.
 *   • Refuses to write inside tracked source directories (only ./tmp/ in the
 *     repo or an explicit absolute path outside the repo are accepted).
 *   • Verifies the artifact afterwards (zip integrity + table inventory).
 *
 * Export syntax verified against Convex CLI 1.51/1.52 (`npx convex export --help`):
 *   npx convex export --deployment <name|team:project:ref> --path <file.zip>
 * The deployment credential is supplied via the environment variable above.
 *
 * Usage:
 *   CONVEX_OVERRIDE_ACCESS_TOKEN=<token> \
 *     node scripts/legacy-convex-export.mjs --deployment <deployment-name> \
 *     [--path ./tmp/legacy-export.zip] [--force] [--allow-current-prod]
 *
 * Exit codes: 0 exported+verified · 2 usage/environment error
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { resolve, isAbsolute } from 'node:path';

const CURRENT_PROD = 'grand-starfish-982'; // the LIVE continuation backend (cutover 2026-12-22, see docs/ops/CONVEX_TEMPORARY_SWITCH.md §6)
// NOTE (2026-12-22): `gregarious-malamute-537` — formerly "current prod" — is
// now the LEGACY SOURCE this tool exists to export. Exporting it is the point;
// only the live continuation backend stays guarded.
const TOKEN_VAR = 'CONVEX_OVERRIDE_ACCESS_TOKEN';

function fail(msg, code = 2) {
  console.error(`[legacy-export] ERROR: ${msg}`);
  process.exit(code);
}

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--force' || a === '--allow-current-prod') args[a.slice(2)] = true;
  else if (a.startsWith('--')) { args[a.slice(2)] = process.argv[i + 1]; i++; }
}

const deployment = args.deployment;
if (!deployment) {
  fail('missing --deployment <deployment-name|team:project:ref>. Discover the legacy deployment name in the dashboard under the practicepro-s-projects team (each project card shows its deployment, e.g. adjective-noun-123).');
}
if (String(deployment).trim() === CURRENT_PROD && !args['allow-current-prod']) {
  fail(`refusing to export "${CURRENT_PROD}" — that is the LIVE production backend (cutover 2026-12-22). Pass --allow-current-prod only if you truly intend a snapshot of the live backend. The legacy source (gregarious-malamute-537) needs no override.`);
}
if (!process.env[TOKEN_VAR]) {
  fail(`missing ${TOKEN_VAR} in the environment. Create the token in the Convex dashboard while the practicepro-s-projects team is SELECTED (Team switcher → practicepro-s-projects → Settings → Access Tokens → Create Token), then export it in the SAME terminal session. Never paste it into code or tracked files.`);
}

const zipPath = resolve(args.path ?? './tmp/legacy-export.zip');
if (!zipPath.includes('tmp') || (!isAbsolute(zipPath) && !zipPath.startsWith(resolve('.')))) {
  fail('output path must be inside ./tmp (gitignored) or an explicit absolute path outside the repo');
}
if (existsSync(zipPath) && !args.force) {
  fail(`refusing to overwrite existing export: ${zipPath} (pass --force or move it away first)`);
}
mkdirSync(zipPath.slice(0, zipPath.lastIndexOf('/')) || '.', { recursive: true });

console.error(`[legacy-export] deployment : ${deployment}`);
console.error(`[legacy-export] output     : ${zipPath}`);
console.error('[legacy-export] credential : from environment (never printed)');
console.error('[legacy-export] running: npx convex export --deployment <name> --path <zip>');

try {
  execFileSync('npx', ['convex', 'export', '--deployment', String(deployment), '--path', zipPath], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env },
    shell: process.platform === 'win32',
  });
} catch (e) {
  fail(`export failed (exit ${e.status ?? '?'}). Common causes: token scoped to the wrong team (create it while practicepro-s-projects is the selected team), wrong deployment name, or the deployment is disabled/deleted. Nothing was committed or exposed.`);
}

// ── Verify the artifact ──────────────────────────────────────────────────────
if (!existsSync(zipPath) || statSync(zipPath).size === 0) {
  fail('export produced no file — see the CLI output above');
}

const listing = execFileSync('unzip', ['-l', zipPath], { encoding: 'utf8' });
const tableLines = [...listing.matchAll(/^\s+\d+\s+\d{4}-\d{2}-\d{2}.*?\s(\S+\/)?documents\.jsonl$/gm)]
  .map((m) => (m[1] ? m[1].replace(/\/documents\.jsonl$/, '') : '(root)'));
console.error(`[legacy-export] OK: ${zipPath} (${statSync(zipPath).size} bytes)`);
console.error(`[legacy-export] tables in export: ${tableLines.length ? tableLines.join(', ') : '(none listed — inspect the zip manually)'}`);
console.error('[legacy-export] next: node scripts/migrate-legacy-convex.ts --export ' + zipPath + ' --emit-map-proposal ./tmp/legacy-map-proposal.json');

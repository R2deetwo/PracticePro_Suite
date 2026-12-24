#!/usr/bin/env node
/**
 * Owner-facing export of one Atrium QA run (brief §6.3): pulls the run +
 * interaction events from the staging QA ledger and writes JSON + CSV.
 *   Usage: ATRIUM_E2E_CONVEX_URL=… ATRIUM_E2E_QA_KEY=… ATRIUM_E2E_RUN_ID=… \
 *          node scripts/export-atrium-qa-ledger.mjs [outdir]
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const required = ["ATRIUM_E2E_CONVEX_URL", "ATRIUM_E2E_QA_KEY", "ATRIUM_E2E_RUN_ID"];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`export refused — missing env: ${missing.join(", ")}`);
  process.exit(1);
}

const runId = process.env.ATRIUM_E2E_RUN_ID;
const outdir = process.argv[2] || "test-results/atrium/ledger-export";
mkdirSync(outdir, { recursive: true });

// HTTP actions live on the deployment's `.convex.site` host; the env var may
// carry either form — normalize to the HTTP-actions host (2026-12-24).
const convexBase = process.env.ATRIUM_E2E_CONVEX_URL.endsWith(".convex.site")
  ? process.env.ATRIUM_E2E_CONVEX_URL
  : process.env.ATRIUM_E2E_CONVEX_URL.replace(".convex.cloud", ".convex.site");

const res = await fetch(`${convexBase}/qa/run?runId=${encodeURIComponent(runId)}`, {
  headers: { "x-qa-seed-key": process.env.ATRIUM_E2E_QA_KEY },
});
if (!res.ok) {
  console.error(`ledger read failed: ${res.status}`);
  process.exit(1);
}
const data = await res.json();

writeFileSync(join(outdir, `qa-run-${runId}.json`), JSON.stringify(data, null, 2));

const cols = [
  "seq", "testCaseId", "eventType", "result", "disposition", "actorAlias", "actorRole",
  "actorLens", "page", "control", "label", "backendFunction", "durationMs", "errorClass",
];
const esc = (v) => `"${String(v ?? "").replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
const csv = [
  cols.join(","),
  ...data.events.map((e) => cols.map((c) => esc(e[c])).join(",")),
].join("\n");
writeFileSync(join(outdir, `qa-run-${runId}.csv`), csv);

console.log(`exported run ${runId}: ${data.events.length} events → ${outdir}`);

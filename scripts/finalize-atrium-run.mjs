#!/usr/bin/env node
/**
 * Finalize the Atrium QA run (owner master brief §6.1): reads the Playwright
 * JSON report (test-results/atrium/run.json), computes the pass/fail/skip
 * totals and records the final status + owner-facing summary in
 * qa_test_runs. Staging only — requires the same env as the suite.
 *   Usage: node scripts/finalize-atrium-run.mjs
 */
import { readFileSync } from "node:fs";

const required = ["ATRIUM_E2E_CONVEX_URL", "ATRIUM_E2E_QA_KEY", "ATRIUM_E2E_RUN_ID"];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`finalize refused — missing env: ${missing.join(", ")}`);
  process.exit(1);
}

const runId = process.env.ATRIUM_E2E_RUN_ID;
const reportPath = process.env.ATRIUM_E2E_REPORT_PATH || "test-results/atrium/run.json";
let totals = { total: 0, passed: 0, failed: 0, skipped: 0, flaky: 0 };
let summary = "no report file found — run aborted before results were written";
let status = "aborted";

try {
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  const specs = report.suites?.flatMap((s) => s.suites?.flatMap((x) => x.specs ?? []) ?? (s.specs ?? [])) ?? [];
  for (const spec of specs) {
    // SKIPPED CHECK MUST COME FIRST: a test.fixme spec reports ok=true in the
    // Playwright JSON, so checking `ok` before `skipped` silently counted
    // every fixme as PASSED (r6 ledger inflation — the owner contract
    // forbids counting unexecuted cases as passes).
    const isSkipped = spec.tests?.some((t) => t.status === "skipped" || t.expectedStatus === "skipped");
    const outcome = isSkipped ? "skipped" : spec.ok ? "passed" : "failed";
    totals.total += 1;
    if (outcome === "passed") totals.passed += 1;
    else if (outcome === "skipped") totals.skipped += 1;
    else totals.failed += 1;
  }
  status = totals.failed === 0 ? "passed" : "failed";
  summary = `${totals.passed}/${totals.total} passed, ${totals.failed} failed, ${totals.skipped} skipped/fixme. Dispositions and interaction evidence are in qa_interaction_events (GET /qa/run/${runId}).`;
} catch (err) {
  summary = `report parse failed: ${err.message}`;
}

// HTTP actions live on the deployment's `.convex.site` host; the env var may
// carry either form — normalize to the HTTP-actions host (2026-12-24).
const convexBase = process.env.ATRIUM_E2E_CONVEX_URL.endsWith(".convex.site")
  ? process.env.ATRIUM_E2E_CONVEX_URL
  : process.env.ATRIUM_E2E_CONVEX_URL.replace(".convex.cloud", ".convex.site");

const res = await fetch(`${convexBase}/qa/runs/finalize`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-qa-seed-key": process.env.ATRIUM_E2E_QA_KEY },
  body: JSON.stringify({
    runId,
    status,
    totals,
    summary,
    reportRef: reportPath,
  }),
});
const body = await res.text();
console.log(`finalize → ${res.status}: ${body}`);
process.exit(res.ok ? 0 : 1);

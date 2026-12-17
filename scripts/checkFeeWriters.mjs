#!/usr/bin/env node
/**
 * checkFeeWriters.mjs — ROUND 2-D3 static guard (the money domain's teeth).
 *
 * convex/fees.ts is the SOLE writer of fee_templates / fee_entries, and
 * src/hooks/useFees.ts is the ONE sanctioned client consumer of api.fees.
 * This guard pins that invariant at the source level:
 *
 *   1. scans convex (top level, .ts) for every mention of the
 *      `fee_templates` / `fee_entries` tables, and src (recursive) for
 *      every `api.fees` consumer — comment-stripped, length-preserving;
 *   2. diffs the found sets against the registers in
 *      convex/feeWriters.allowlist.json;
 *   3. fails on BOTH drift directions (an unregistered toucher / a stale
 *      entry);
 *   4. verifies the dispositions in source: only fees.ts inserts into
 *      either table; the kobo discipline holds (assertKoboAmount on both
 *      write paths; no float acceptance); the client family converts naira
 *      with toKobo BEFORE submit — naira never travels.
 *
 * Exit 0 = green; exit 1 prints the offending files with instructions.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");
const convexDir = join(repoRoot, "convex");
const srcDir = join(repoRoot, "src");
const allowlistPath = join(convexDir, "feeWriters.allowlist.json");

/** Length-preserving comment strip (structure maps 1:1 to raw offsets). */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

function collectFiles(dir, exts, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      collectFiles(join(dir, entry.name), exts, acc);
    } else if (exts.some((e) => entry.name.endsWith(e))) {
      acc.push(join(dir, entry.name));
    }
  }
  return acc;
}

// ── 1. scan ───────────────────────────────────────────────────────────────

const TABLE_TOKENS = ["fee_templates", "fee_entries", "./fees"];
const convexFound = new Set();
for (const f of readdirSync(convexDir)) {
  if (!f.endsWith(".ts") || f === "_generated") continue;
  const src = stripComments(readFileSync(join(convexDir, f), "utf8"));
  if (TABLE_TOKENS.some((t) => src.includes(t))) convexFound.add(f.replace(/\.ts$/, ""));
}

const srcFound = new Set();
for (const f of collectFiles(srcDir, [".ts", ".tsx"])) {
  const src = stripComments(readFileSync(f, "utf8"));
  if (src.includes("api.fees")) srcFound.add(relative(srcDir, f).split(sep).join("/"));
}

// ── 2. diff against the registers ────────────────────────────────────────

if (!existsSync(allowlistPath)) {
  console.error(`[feeWriters] allowlist missing: ${allowlistPath}`);
  process.exit(1);
}
const allowlist = JSON.parse(readFileSync(allowlistPath, "utf8"));
const convexListed = new Set(Object.keys(allowlist.convex || {}));
const srcListed = new Set(Object.keys(allowlist.src || {}));

const convexUnlisted = [...convexFound].filter((m) => !convexListed.has(m)).sort();
const convexStale = [...convexListed].filter((m) => !convexFound.has(m)).sort();
const srcUnlisted = [...srcFound].filter((m) => !srcListed.has(m)).sort();
const srcStale = [...srcListed].filter((m) => !srcFound.has(m)).sort();

// ── 3. the dispositions must hold in source ─────────────────────────────

const enforcement = [];

// 3a. THE SOLE-WRITER RULE: only convex/fees.ts may insert into either
// table — checked across EVERY scanned convex file, listed or not.
for (const f of readdirSync(convexDir)) {
  if (!f.endsWith(".ts") || f === "_generated") continue;
  const name = f.replace(/\.ts$/, "");
  const src = stripComments(readFileSync(join(convexDir, f), "utf8"));
  if (name === "fees") continue;
  if (src.includes('insert("fee_templates"') || src.includes('insert("fee_entries"')) {
    enforcement.push(`${name}: inserts into the fee tables — the ONLY writer is convex/fees.ts. Route the write through it.`);
  }
}

// 3b. the kobo discipline holds in the writer: both write paths validate
// with assertKoboAmount, and no path accepts a raw float amount.
{
  const src = stripComments(readFileSync(join(convexDir, "fees.ts"), "utf8"));
  const assertCalls = (src.match(/assertKoboAmount\(/g) ?? []).length;
  if (assertCalls < 2) {
    enforcement.push(`fees: both write paths (saveFeeTemplate, recordFeeEntry) must validate the amount with assertKoboAmount — found ${assertCalls} calls.`);
  }
  if (!src.includes("Number.isInteger(value)")) {
    enforcement.push("fees: the kobo gate must reject non-integers (Number.isInteger).");
  }
  if (!src.includes("value < 0")) {
    enforcement.push("fees: the kobo gate must reject negatives.");
  }
}

// 3c. the client family converts naira with toKobo BEFORE submit — naira
// never travels.
{
  const hooks = stripComments(readFileSync(join(srcDir, "hooks/useFees.ts"), "utf8"));
  const toKoboCalls = (hooks.match(/toKobo\(/g) ?? []).length;
  if (toKoboCalls < 2) {
    enforcement.push(`hooks/useFees.ts: every naira amount must convert with toKobo before submit — found ${toKoboCalls} call sites.`);
  }
}

// ── 4. report ─────────────────────────────────────────────────────────────

const problems = [];
if (convexUnlisted.length) {
  problems.push(
    `Unregistered convex files touching fee_templates / fee_entries / ./fees: ${convexUnlisted.join(", ")} — route writes through convex/fees.ts and register the file, or register the read.`
  );
}
if (srcUnlisted.length) {
  problems.push(
    `Unregistered src files consuming api.fees: ${srcUnlisted.join(", ")} — the ONLY sanctioned client family is src/hooks/useFees.ts; route every read/write through it.`
  );
}
if (convexStale.length) {
  problems.push(`Stale convex register entries (no longer touch the tables): ${convexStale.join(", ")} — remove them.`);
}
if (srcStale.length) {
  problems.push(`Stale src register entries (no longer consume api.fees): ${srcStale.join(", ")} — remove them.`);
}
problems.push(...enforcement);

if (problems.length) {
  console.error("[feeWriters] guard FAILED — the fee tables are written ONLY by convex/fees.ts and the client reaches them ONLY through src/hooks/useFees.ts (kobo integers end to end):");
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

const convexCount = convexFound.size;
const srcCount = srcFound.size;
console.log(
  `feeWriters: sole-writer guard green — ${convexCount} convex + ${srcCount} src files touching the fee tables, all registered (1 sole writer; ${Math.max(0, convexCount - 1)} server reads; ${srcCount} client-family wrappers).`
);

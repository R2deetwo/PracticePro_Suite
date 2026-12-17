#!/usr/bin/env node
/**
 * checkPartiesWriters.mjs — ROUND 2-D6 static guard (the narrow's teeth).
 *
 * matters.parties is now a TYPED field: the schema narrow (D6) replaced
 * v.array(v.any()) with the LitigationParty validator
 * (convex/litigationPartyContract.ts). This guard pins the migration's
 * invariant at the source level:
 *
 *   1. scans convex (top level, .ts) for every mention of `parties` —
 *      comment-stripped, length-preserving;
 *   2. diffs the found sets against the registers in
 *      convex/partiesWriters.allowlist.json — every toucher registered
 *      with an honest disposition (writer gate / the validator home /
 *      read-only / unrelated prose);
 *   3. fails on BOTH drift directions (an unregistered toucher / a stale
 *      entry);
 *   4. verifies the dispositions in source:
 *        - the NARROW holds: schema.ts declares parties with
 *          litigationPartyValidator and the old v.array(v.any()) is GONE;
 *        - EVERY registered writer (myFunctions, litigationParties,
 *          matterLifecycle, contactIntegrity) imports the contract module —
 *          no writer bypasses the typed path;
 *        - the validator home exports litigationPartyValidator.
 *
 * Exit 0 = green; exit 1 prints the offending files with instructions.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");
const convexDir = join(repoRoot, "convex");
const allowlistPath = join(convexDir, "partiesWriters.allowlist.json");

/** Length-preserving comment strip (structure maps 1:1 to raw offsets). */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

// ── 1. scan ───────────────────────────────────────────────────────────────

const TOKEN = "parties";
const convexFound = new Set();
for (const f of readdirSync(convexDir)) {
  if (!f.endsWith(".ts") || f === "_generated") continue;
  const src = stripComments(readFileSync(join(convexDir, f), "utf8"));
  if (src.includes(TOKEN)) convexFound.add(f.replace(/\.ts$/, ""));
}

// ── 2. diff against the registers ────────────────────────────────────────

if (!existsSync(allowlistPath)) {
  console.error(`[partiesWriters] allowlist missing: ${allowlistPath}`);
  process.exit(1);
}
const allowlist = JSON.parse(readFileSync(allowlistPath, "utf8"));
const convexListed = new Set(Object.keys(allowlist.convex || {}));

const convexUnlisted = [...convexFound].filter((m) => !convexListed.has(m)).sort();
const convexStale = [...convexListed].filter((m) => !convexFound.has(m)).sort();

// ── 3. the dispositions must hold in source ─────────────────────────────

const enforcement = [];

// 3a. THE NARROW HOLDS: the schema declares the typed validator and the
// v.any() is GONE from the parties field.
{
  const src = stripComments(readFileSync(join(convexDir, "schema.ts"), "utf8"));
  if (!src.includes("parties: v.optional(v.array(litigationPartyValidator))")) {
    enforcement.push("schema: the NARROW does not hold — matters.parties must be v.optional(v.array(litigationPartyValidator)) (the typed LitigationParty shape).");
  }
  const narrowedLine = src.split("\n").find((l) => l.includes("parties: v.optional"));
  if (narrowedLine && narrowedLine.includes("v.any()")) {
    enforcement.push("schema: the parties line still carries v.any() — the narrow was reverted.");
  }
}

// 3b. the validator home exports the validator.
{
  const src = stripComments(readFileSync(join(convexDir, "litigationPartyContract.ts"), "utf8"));
  if (!src.includes("export const litigationPartyValidator")) {
    enforcement.push("litigationPartyContract: the validator home must export litigationPartyValidator.");
  }
}

// 3c. EVERY registered writer imports the contract module — no bypass.
const WRITERS = ["myFunctions", "litigationParties", "matterLifecycle", "contactIntegrity"];
for (const name of WRITERS) {
  if (!allowlist.convex?.[name]) continue;
  const src = stripComments(readFileSync(join(convexDir, `${name}.ts`), "utf8"));
  if (!src.includes('from "./litigationPartyContract"')) {
    enforcement.push(`${name}: the registered writer must import the contract module (./litigationPartyContract) — no writer bypasses the typed path.`);
  }
}

// 3d. the backfill exists and is idempotent by construction (the stability
// check rides the key-sorted stringify).
{
  const src = stripComments(readFileSync(join(convexDir, "litigationParties.ts"), "utf8"));
  if (!src.includes("backfillMatterParties")) {
    enforcement.push("litigationParties: the D6 backfill (backfillMatterParties) is missing — the MIGRATE step is part of the recipe.");
  }
  if (!src.includes("stableStringify(result.parties) !== stableStringify(raw)")) {
    enforcement.push("litigationParties: the backfill must skip already-normalized rows (the stableStringify stability check) — idempotency.");
  }
}

// ── 4. report ─────────────────────────────────────────────────────────────

const problems = [];
if (convexUnlisted.length) {
  problems.push(
    `Unregistered convex files mentioning parties: ${convexUnlisted.join(", ")} — if the file writes matters.parties it MUST route through the typed contract (./litigationPartyContract); register it with an honest disposition.`
  );
}
if (convexStale.length) {
  problems.push(`Stale convex register entries (no longer mention parties): ${convexStale.join(", ")} — remove them.`);
}
problems.push(...enforcement);

if (problems.length) {
  console.error("[partiesWriters] guard FAILED — matters.parties is a typed field now; every writer must carry the contract:");
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

const convexCount = convexFound.size;
console.log(
  `partiesWriters: narrow guard green — ${convexCount} convex files mention parties, all registered (the schema narrow + 4 gated writers + ${Math.max(0, convexCount - 5)} registered reads).`
);

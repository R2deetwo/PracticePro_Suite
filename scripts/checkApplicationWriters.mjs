#!/usr/bin/env node
/**
 * checkApplicationWriters.mjs — ROUND 2-D2 static guard.
 *
 * convex/applications.ts is the SOLE writer of matter_applications.status
 * and the ONLY inserter into the append-only application_events chain
 * (docs/audit/round2-workstream-d.md — the C1 discipline applied to
 * applications). This guard pins that invariant at the source level, the
 * same way C5 pinned the court-order writer:
 *
 *   1. scans convex (top level, .ts) for every mention of the
 *      `matter_applications` / `application_events` tables, and src
 *      (recursive) for every `api.applications` consumer —
 *      comment-stripped, length-preserving;
 *   2. diffs the found sets against the registers in
 *      convex/applicationWriters.allowlist.json — the sole writer, the
 *      read-only server consumers, and the ONE sanctioned client family;
 *   3. fails on BOTH drift directions:
 *        - a file touching the tables that is NOT listed → the author must
 *          route writes through convex/applications.ts (the server) and
 *          src/hooks/useApplications.ts (the client), or register the read;
 *        - a listed file that no longer mentions them → the stale entry
 *          must go (the list stays truthful);
 *   4. verifies the dispositions actually hold in source: only
 *      applications.ts inserts into either table; the writer keeps its
 *      discipline (births APPLICATION_BIRTH_STATUS, transitions patch
 *      status: toStatus, exactly ONE ctx.db.patch — the status pointer,
 *      the chain rows insert-only); the client family consumes exactly the
 *      three sanctioned functions.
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
const allowlistPath = join(convexDir, "applicationWriters.allowlist.json");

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

// Server side: any mention of the tables (or the applications module import).
const TABLE_TOKENS = ["matter_applications", "application_events", "./applications"];
const convexFound = new Set();
for (const f of readdirSync(convexDir)) {
  if (!f.endsWith(".ts") || f === "_generated") continue;
  const src = stripComments(readFileSync(join(convexDir, f), "utf8"));
  if (TABLE_TOKENS.some((t) => src.includes(t))) convexFound.add(f.replace(/\.ts$/, ""));
}

// Client side: any consumer of the api.applications module.
const srcFound = new Set();
for (const f of collectFiles(srcDir, [".ts", ".tsx"])) {
  const src = stripComments(readFileSync(f, "utf8"));
  if (src.includes("api.applications")) srcFound.add(relative(srcDir, f).split(sep).join("/"));
}

// ── 2. diff against the registers ────────────────────────────────────────

if (!existsSync(allowlistPath)) {
  console.error(`[applicationWriters] allowlist missing: ${allowlistPath}`);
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

// 3a. THE SOLE-WRITER RULE: only convex/applications.ts may insert into
// either table — checked across EVERY scanned convex file, listed or not.
for (const f of readdirSync(convexDir)) {
  if (!f.endsWith(".ts") || f === "_generated") continue;
  const name = f.replace(/\.ts$/, "");
  const src = stripComments(readFileSync(join(convexDir, f), "utf8"));
  if (name === "applications") continue;
  if (src.includes('insert("matter_applications"')) {
    enforcement.push(`${name}: inserts into matter_applications — the ONLY writer is convex/applications.ts (recordApplication). Route the write through it.`);
  }
  if (src.includes('insert("application_events"')) {
    enforcement.push(`${name}: inserts into application_events — the append-only chain is written ONLY by convex/applications.ts. Route the transition through updateApplicationStatus.`);
  }
}

// 3b. the writer file itself keeps its discipline: births 'pending', the
// transitions patch status via toStatus, exactly ONE patch call, and the
// chain rows are insert-only.
{
  const src = stripComments(readFileSync(join(convexDir, "applications.ts"), "utf8"));
  if (!src.includes("status: APPLICATION_BIRTH_STATUS")) {
    enforcement.push("applications: recordApplication must birth the application with APPLICATION_BIRTH_STATUS — the only status it ever writes.");
  }
  if (!src.includes("status: toStatus")) {
    enforcement.push("applications: updateApplicationStatus is the only status transition — the patch must carry status: toStatus.");
  }
  const patchCount = (src.match(/ctx\.db\.patch\(/g) ?? []).length;
  if (patchCount !== 1) {
    enforcement.push(`applications: exactly ONE ctx.db.patch is allowed (the application's status pointer) — found ${patchCount}. The chain rows are INSERT-ONLY.`);
  }
  if (!src.includes('insert("application_events"')) {
    enforcement.push("applications: the birth + transition event rows must be inserted into application_events.");
  }
}

// 3c. the client family consumes exactly the three sanctioned functions.
{
  const hooks = stripComments(readFileSync(join(srcDir, "hooks/useApplications.ts"), "utf8"));
  if (allowlist.src?.["hooks/useApplications.ts"]) {
    for (const fn of ["getApplicationsForMatter", "recordApplication", "updateApplicationStatus"]) {
      if (!hooks.includes(`api.applications.${fn}`)) {
        enforcement.push(`hooks/useApplications.ts: the sanctioned family must consume api.applications.${fn}.`);
      }
    }
  }
}

// ── 4. report ─────────────────────────────────────────────────────────────

const problems = [];
if (convexUnlisted.length) {
  problems.push(
    `Unregistered convex files touching matter_applications / application_events / ./applications: ${convexUnlisted.join(", ")} — route writes through convex/applications.ts and register the file, or register the read.`
  );
}
if (srcUnlisted.length) {
  problems.push(
    `Unregistered src files consuming api.applications: ${srcUnlisted.join(", ")} — the ONLY sanctioned client family is src/hooks/useApplications.ts; route every read/write through it.`
  );
}
if (convexStale.length) {
  problems.push(`Stale convex register entries (no longer touch the tables): ${convexStale.join(", ")} — remove them.`);
}
if (srcStale.length) {
  problems.push(`Stale src register entries (no longer consume api.applications): ${srcStale.join(", ")} — remove them.`);
}
problems.push(...enforcement);

if (problems.length) {
  console.error("[applicationWriters] guard FAILED — matter_applications.status is written ONLY by convex/applications.ts and the client reaches it ONLY through src/hooks/useApplications.ts:");
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

const convexCount = convexFound.size;
const srcCount = srcFound.size;
console.log(
  `applicationWriters: sole-writer guard green — ${convexCount} convex + ${srcCount} src files touching the application tables, all registered (1 sole writer; ${Math.max(0, convexCount - 1)} server reads; ${srcCount} client-family wrappers).`
);

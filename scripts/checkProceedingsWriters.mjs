#!/usr/bin/env node
/**
 * checkProceedingsWriters.mjs — ROUND 1-B4 static guard.
 *
 * recordProceeding (convex/proceedings.ts) is the SOLE writer of
 * matters.nextAdjournedDate. This guard pins that invariant at the source
 * level, the same way A4 pinned the matters-readers allowlist:
 *
 *   1. scans convex (top level, .ts) and src (recursive, .ts/.tsx) —
 *      comment-stripped, length-preserving — for every mention of
 *      `nextAdjournedDate`;
 *   2. diffs the found sets against the registers in
 *      convex/proceedingsWriters.allowlist.json — the single writer, the
 *      sanctioned client wrapper sites, the read-only consumers, and the
 *      one documented deferral (the offline queue's replay copy);
 *   3. fails on BOTH drift directions:
 *        - a file touching the field that is NOT listed → the author must
 *          route writes through src/hooks/useRecordProceeding.ts (the
 *          transaction wrapper) or register the read;
 *        - a listed file that no longer mentions the field → the stale
 *          entry must go (the list stays truthful);
 *   4. verifies the writer dispositions actually hold in source: wrapper
 *      sites consume recordProceeding / buildRefixArgs /
 *      useRecordProceeding; the MatterForm deferral keeps the born-empty
 *      + delete-before-edit discipline.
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
const allowlistPath = join(convexDir, "proceedingsWriters.allowlist.json");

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

const FIELD = "nextAdjournedDate";

const convexFound = new Set();
for (const f of readdirSync(convexDir)) {
  if (!f.endsWith(".ts") || f === "_generated") continue;
  const src = stripComments(readFileSync(join(convexDir, f), "utf8"));
  if (src.includes(FIELD)) convexFound.add(f.replace(/\.ts$/, ""));
}

const srcFound = new Set();
for (const f of collectFiles(srcDir, [".ts", ".tsx"])) {
  const src = stripComments(readFileSync(f, "utf8"));
  if (src.includes(FIELD)) srcFound.add(relative(srcDir, f).split(sep).join("/"));
}

// ── 2. diff against the registers ────────────────────────────────────────

if (!existsSync(allowlistPath)) {
  console.error(`[proceedingsWriters] allowlist missing: ${allowlistPath}`);
  process.exit(1);
}
const allowlist = JSON.parse(readFileSync(allowlistPath, "utf8"));
const convexListed = new Set(Object.keys(allowlist.convex || {}));
const srcListed = new Set(Object.keys(allowlist.src || {}));

const convexUnlisted = [...convexFound].filter((m) => !convexListed.has(m)).sort();
const convexStale = [...convexListed].filter((m) => !convexFound.has(m)).sort();
const srcUnlisted = [...srcFound].filter((m) => !srcListed.has(m)).sort();
const srcStale = [...srcListed].filter((m) => !srcFound.has(m)).sort();

// ── 3. the writer dispositions must hold in source ──────────────────────

const WRAPPER_MARKER = /recordProceeding|buildRefixArgs|useRecordProceeding/;
const enforcementFailures = [];
for (const [file, disposition] of Object.entries(allowlist.src || {})) {
  const d = String(disposition);
  if (d.startsWith("writer")) {
    const src = stripComments(readFileSync(join(srcDir, file), "utf8"));
    if (!WRAPPER_MARKER.test(src)) {
      enforcementFailures.push(
        `${file}: disposition says writer but the file does not consume recordProceeding / buildRefixArgs / useRecordProceeding`
      );
    }
  }
  if (d.startsWith("deferral")) {
    const src = stripComments(readFileSync(join(srcDir, file), "utf8"));
    if (d.includes("offline queue replay")) {
      if (!src.includes("delete matterData.nextAdjournedDate")) {
        enforcementFailures.push(
          `${file}: the MatterForm deferral lost the edit-path discipline (delete matterData.nextAdjournedDate before the update spread)`
        );
      }
      if (!/nextAdjournedDate\s*=\s*['"]{2}/.test(src) && !src.includes("matterData.nextAdjournedDate = '';")) {
        enforcementFailures.push(
          `${file}: the MatterForm deferral lost the born-empty convention (matterData.nextAdjournedDate = '')`
        );
      }
    }
  }
}
for (const [file, disposition] of Object.entries(allowlist.convex || {})) {
  const d = String(disposition);
  if (d.startsWith("writer")) {
    const src = stripComments(readFileSync(join(convexDir, `${file}.ts`), "utf8"));
    if (!/patch\(matter\._id/.test(src)) {
      enforcementFailures.push(
        `${file}: disposition says writer but the transaction never patches the matter row`
      );
    }
  }
}

let bad = false;
if (convexUnlisted.length) {
  bad = true;
  console.error(
    `[proceedingsWriters] NEW convex file(s) mentioning nextAdjournedDate, not registered: ${convexUnlisted.join(", ")}\n` +
      `  → matters.nextAdjournedDate is written ONLY by convex/proceedings.ts recordProceeding (the transaction).\n` +
      `    A convex file may READ the field; register the read with a disposition in convex/proceedingsWriters.allowlist.json.`
  );
}
if (convexStale.length) {
  bad = true;
  console.error(
    `[proceedingsWriters] stale convex register entries (no longer mention the field): ${convexStale.join(", ")}\n` +
      `  → Remove them — the list must stay truthful.`
  );
}
if (srcUnlisted.length) {
  bad = true;
  console.error(
    `[proceedingsWriters] NEW src file(s) mentioning nextAdjournedDate, not registered: ${srcUnlisted.join(", ")}\n` +
      `  → Writes go ONLY through src/hooks/useRecordProceeding.ts (the recordProceeding transaction wrapper).\n` +
      `    Reads are fine but must be registered with a disposition in convex/proceedingsWriters.allowlist.json.`
  );
}
if (srcStale.length) {
  bad = true;
  console.error(
    `[proceedingsWriters] stale src register entries (no longer mention the field): ${srcStale.join(", ")}\n` +
      `  → Remove them — the list must stay truthful.`
  );
}
if (enforcementFailures.length) {
  bad = true;
  for (const fmsg of enforcementFailures) console.error(`[proceedingsWriters] ${fmsg}`);
}

if (!bad) {
  const writers = Object.entries(allowlist.src || {}).filter(([, d]) => String(d).startsWith("writer")).length;
  console.log(
    `proceedingsWriters: sole-writer guard green — ${convexFound.size} convex + ${srcFound.size} src files touching nextAdjournedDate, all registered (${writers} wrapper sites; 1 deferral).`
  );
  process.exit(0);
}
process.exit(1);

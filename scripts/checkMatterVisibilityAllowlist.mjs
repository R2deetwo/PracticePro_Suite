#!/usr/bin/env node
/**
 * checkMatterVisibilityAllowlist.mjs — ROUND 1-A4 static guard.
 *
 * Every convex module that DIRECTLY reads the `matters` table must be
 * registered in convex/matterVisibility.allowlist.json with an honest
 * disposition (self / enforced / documented deferral). This guard:
 *
 *   1. scans convex/**.ts (comment-stripped, length-preserving) for
 *      direct matters reads — .query("matters"), fetchByFirm("matters"),
 *      and backups' ALL_TABLES dynamic export;
 *   2. diffs the found set against the allowlist keys;
 *   3. fails on BOTH drift directions:
 *        - a module reading matters that is NOT listed → the author must
 *          either consume convex/matterVisibility.ts or write down a
 *          documented deferral;
 *        - a listed module that no longer reads matters → the stale
 *          entry must be removed (the list stays truthful).
 *
 * Exit 0 = green; exit 1 prints the offending modules with instructions.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");
const convexDir = join(repoRoot, "convex");
const allowlistPath = join(convexDir, "matterVisibility.allowlist.json");

// ── 1. scan ───────────────────────────────────────────────────────────────

/** Length-preserving comment strip (structure maps 1:1 to raw offsets). */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

const foundReaders = new Set();
for (const f of readdirSync(convexDir)) {
  if (!f.endsWith(".ts") || f === "matterVisibility.ts" ? false : !f.endsWith(".ts")) {
    // (guard shape kept simple below)
  }
  if (!f.endsWith(".ts")) continue;
  const raw = readFileSync(join(convexDir, f), "utf8");
  const src = stripComments(raw);
  const readsMatters =
    /\.query\(\s*"matters"/s.test(src) ||
    /fetchByFirm\(\s*"matters"/s.test(src) ||
    /getByTable\(\s*"matters"/s.test(src) ||
    /ALL_TABLES/.test(src); // backups' dynamic whole-table export
  if (readsMatters) foundReaders.add(f.replace(/\.ts$/, ""));
}
// The visibility module reads matters by design (its own index seek).
foundReaders.add("matterVisibility");

// ── 2. diff against the allowlist ────────────────────────────────────────

if (!existsSync(allowlistPath)) {
  console.error(`[matterVisibility] allowlist missing: ${allowlistPath}`);
  process.exit(1);
}
const allowlist = JSON.parse(readFileSync(allowlistPath, "utf8"));
const listed = new Set(Object.keys(allowlist.modules || {}));

const unlisted = [...foundReaders].filter((m) => !listed.has(m)).sort();
const stale = [...listed].filter((m) => !foundReaders.has(m)).sort();

// The enforced set must actually hold up (source check).
// `enforced` → the module imports/consumes matterVisibility;
// `enforced-inline` → a deterministic inline rule (crons have no caller;
// founder aggregates are caller-independent) — the source must reference
// isPrivate explicitly.
const MODULE_MARKER = /loadVisibility|filterByMatter|canSee|callerIdAliases/;
const INLINE_MARKER = /isPrivate/;
const enforcementFailures = [];
for (const [mod, disposition] of Object.entries(allowlist.modules || {})) {
  const d = String(disposition);
  if (d.startsWith("enforced")) {
    const src = stripComments(readFileSync(join(convexDir, `${mod}.ts`), "utf8"));
    if (d.startsWith("enforced-inline")) {
      if (!INLINE_MARKER.test(src)) {
        enforcementFailures.push(`${mod}: disposition says enforced-inline but the module never references isPrivate`);
      }
    } else if (!MODULE_MARKER.test(src)) {
      enforcementFailures.push(`${mod}: disposition says enforced but the module does not consume matterVisibility`);
    }
  }
}

let bad = false;
if (unlisted.length) {
  bad = true;
  console.error(
    `[matterVisibility] NEW matters reader(s) not in the allowlist: ${unlisted.join(", ")}\n` +
      `  → Either consume convex/matterVisibility.ts (loadVisibility / filterByMatter / canSee / callerAliases) in every read path,\n` +
      `    or add a DOCUMENTED deferral entry to convex/matterVisibility.allowlist.json explaining why.`
  );
}
if (stale.length) {
  bad = true;
  console.error(
    `[matterVisibility] stale allowlist entries (no longer read matters): ${stale.join(", ")}\n` +
      `  → Remove them — the list must stay truthful.`
  );
}
if (enforcementFailures.length) {
  bad = true;
  for (const fmsg of enforcementFailures) console.error(`[matterVisibility] ${fmsg}`);
}

if (!bad) {
  console.log(
    `matterVisibility allowlist: ${foundReaders.size} direct matters readers, all registered (${[...listed].filter((m) => String(allowlist.modules[m]).startsWith("enforced")).length} enforced) — gate green.`
  );
  process.exit(0);
}
process.exit(1);

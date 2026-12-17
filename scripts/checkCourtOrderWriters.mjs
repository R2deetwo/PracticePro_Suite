#!/usr/bin/env node
/**
 * checkCourtOrderWriters.mjs — ROUND 1-C5 static guard.
 *
 * convex/courtOrders.ts is the SOLE writer of court_orders.status and the
 * ONLY inserter into the append-only court_order_events chain
 * (docs/audit/court-orders.md — the C1 discipline). This guard pins that
 * invariant at the source level, the same way B4 pinned the
 * nextAdjournedDate sole writer:
 *
 *   1. scans convex (top level, .ts) for every mention of the
 *      `court_orders` / `court_order_events` tables, and src (recursive)
 *      for every `api.courtOrders` consumer — comment-stripped,
 *      length-preserving;
 *   2. diffs the found sets against the registers in
 *      convex/courtOrderWriters.allowlist.json — the sole writer, the
 *      read-only server consumers, and the ONE sanctioned client family;
 *   3. fails on BOTH drift directions:
 *        - a file touching the tables that is NOT listed → the author must
 *          route writes through convex/courtOrders.ts (the server) and
 *          src/hooks/useCourtOrders.ts (the client), or register the read;
 *        - a listed file that no longer mentions them → the stale entry
 *          must go (the list stays truthful);
 *   4. verifies the dispositions actually hold in source: only courtOrders.ts
 *      inserts into either table; the scan reads by_firm_status and never
 *      writes; the portal reads counts and never writes; the client family
 *      consumes exactly the three sanctioned functions.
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
const allowlistPath = join(convexDir, "courtOrderWriters.allowlist.json");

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

// Server side: any mention of the tables (or the courtOrders module import).
const TABLE_TOKENS = ["court_orders", "court_order_events", "./courtOrders"];
const convexFound = new Set();
for (const f of readdirSync(convexDir)) {
  if (!f.endsWith(".ts") || f === "_generated") continue;
  const src = stripComments(readFileSync(join(convexDir, f), "utf8"));
  if (TABLE_TOKENS.some((t) => src.includes(t))) convexFound.add(f.replace(/\.ts$/, ""));
}

// Client side: any consumer of the api.courtOrders module.
const srcFound = new Set();
for (const f of collectFiles(srcDir, [".ts", ".tsx"])) {
  const src = stripComments(readFileSync(f, "utf8"));
  if (src.includes("api.courtOrders")) srcFound.add(relative(srcDir, f).split(sep).join("/"));
}

// ── 2. diff against the registers ────────────────────────────────────────

if (!existsSync(allowlistPath)) {
  console.error(`[courtOrderWriters] allowlist missing: ${allowlistPath}`);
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

// 3a. THE SOLE-WRITER RULE: only convex/courtOrders.ts may insert into
// either table — checked across EVERY scanned convex file, listed or not.
for (const f of readdirSync(convexDir)) {
  if (!f.endsWith(".ts") || f === "_generated") continue;
  const name = f.replace(/\.ts$/, "");
  const src = stripComments(readFileSync(join(convexDir, f), "utf8"));
  if (name === "courtOrders") continue;
  if (src.includes('insert("court_orders"')) {
    enforcement.push(`${name}: inserts into court_orders — the ONLY writer is convex/courtOrders.ts (recordCourtOrder). Route the write through it.`);
  }
  if (src.includes('insert("court_order_events"')) {
    enforcement.push(`${name}: inserts into court_order_events — the append-only chain is written ONLY by convex/courtOrders.ts. Route the transition through updateOrderStatus.`);
  }
}

// 3b. the writer file itself keeps its discipline: births 'active', the
// transitions patch status via toStatus, exactly ONE patch call, and the
// chain rows are insert-only.
{
  const src = stripComments(readFileSync(join(convexDir, "courtOrders.ts"), "utf8"));
  if (!src.includes("status: COURT_ORDER_BIRTH_STATUS")) {
    enforcement.push("courtOrders: recordCourtOrder must birth the order with COURT_ORDER_BIRTH_STATUS — the only status it ever writes.");
  }
  if (!src.includes("status: toStatus")) {
    enforcement.push("courtOrders: updateOrderStatus is the only status transition — the patch must carry status: toStatus.");
  }
  const patchCount = (src.match(/ctx\.db\.patch\(/g) ?? []).length;
  if (patchCount !== 1) {
    enforcement.push(`courtOrders: exactly ONE ctx.db.patch is allowed (the order's status pointer) — found ${patchCount}. The chain rows are INSERT-ONLY.`);
  }
  if (!src.includes('insert("court_order_events"')) {
    enforcement.push("courtOrders: the birth + transition event rows must be inserted into court_order_events.");
  }
}

// 3c. the read dispositions hold: the scan reads by_firm_status and never
// writes an order; the portal reads counts and never writes an order; the
// client family consumes exactly the three sanctioned functions.
{
  const proactive = stripComments(readFileSync(join(convexDir, "proactive.ts"), "utf8"));
  if (allowlist.convex?.proactive) {
    if (!proactive.includes('.withIndex("by_firm_status"')) {
      enforcement.push("proactive: the order-deadline scan must read active orders through the by_firm_status index.");
    }
    if (proactive.includes('insert("court_orders"')) {
      enforcement.push("proactive: the scan must never WRITE court_orders.");
    }
  }
  const portals = stripComments(readFileSync(join(convexDir, "portals.ts"), "utf8"));
  if (allowlist.convex?.portals) {
    if (!portals.includes("activeOrderCount")) {
      enforcement.push("portals: the registered disposition is the client-safe counts — activeOrderCount must be there.");
    }
    if (portals.includes('insert("court_orders"')) {
      enforcement.push("portals: the portal projection must never WRITE court_orders.");
    }
  }
  const hooks = stripComments(readFileSync(join(srcDir, "hooks/useCourtOrders.ts"), "utf8"));
  if (allowlist.src?.["hooks/useCourtOrders.ts"]) {
    for (const fn of ["getOrdersForMatter", "recordCourtOrder", "updateOrderStatus"]) {
      if (!hooks.includes(`api.courtOrders.${fn}`)) {
        enforcement.push(`hooks/useCourtOrders.ts: the sanctioned family must consume api.courtOrders.${fn}.`);
      }
    }
    if (!hooks.includes("computeOrderComplianceDeadline")) {
      enforcement.push("hooks/useCourtOrders.ts: the verbatim window must be computed by the SAME engine the server verifies with (computeOrderComplianceDeadline).");
    }
  }
}

// ── 4. report ─────────────────────────────────────────────────────────────

const problems = [];
if (convexUnlisted.length) {
  problems.push(
    `Unregistered convex files touching court_orders / court_order_events / ./courtOrders: ${convexUnlisted.join(", ")} — route writes through convex/courtOrders.ts and register the file, or register the read.`
  );
}
if (srcUnlisted.length) {
  problems.push(
    `Unregistered src files consuming api.courtOrders: ${srcUnlisted.join(", ")} — the ONLY sanctioned client family is src/hooks/useCourtOrders.ts; route every read/write through it.`
  );
}
if (convexStale.length) {
  problems.push(`Stale convex register entries (no longer touch the tables): ${convexStale.join(", ")} — remove them.`);
}
if (srcStale.length) {
  problems.push(`Stale src register entries (no longer consume api.courtOrders): ${srcStale.join(", ")} — remove them.`);
}
problems.push(...enforcement);

if (problems.length) {
  console.error("[courtOrderWriters] guard FAILED — court_orders.status is written ONLY by convex/courtOrders.ts and the client reaches it ONLY through src/hooks/useCourtOrders.ts:");
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

const convexCount = convexFound.size;
const srcCount = srcFound.size;
console.log(
  `courtOrderWriters: sole-writer guard green — ${convexCount} convex + ${srcCount} src files touching the order tables, all registered (1 sole writer; ${Math.max(0, convexCount - 1)} server reads; ${srcCount} client-family wrappers).`
);

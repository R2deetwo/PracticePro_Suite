#!/usr/bin/env node
/**
 * A0 audit tool — call-graph aware enumeration of every Convex callable
 * (query/mutation/action/internal-variants/httpAction route/cron) that transitively
 * reads `matters` or any matter-linked table.
 *
 * Method (mechanical, no inference):
 *  - sanitize() strips comments and blanks string contents but is
 *    LENGTH-PRESERVING, so brace boundaries found on the sanitized text map
 *    1:1 to raw offsets; content regexes then run on raw text.
 *  - defs are extracted per module (surface = query/mutation/action/…,
 *    helpers = plain/arrow functions), plus import edges and
 *    internal.<mod>.<fn> / api.<mod>.<fn> run-call edges.
 *  - transitive closure gives each surface def the set of table reads
 *    reachable from it, with the exact reading sites.
 *
 * The FILTERS-PRIVATE verdict is heuristic (shape of isPrivate handling);
 * every row is hand-verified in docs/audit/private-matters.md.
 *
 * Usage: node scripts/auditPrivateMatters.mjs [--json]
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const CONVEX = join(ROOT, "convex");

function sanitize(src) {
  let out = "";
  let mode = "code";
  for (let i = 0; i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    if (mode === "code") {
      if (c === "/" && n === "/") { mode = "line"; out += "  "; i++; continue; }
      if (c === "/" && n === "*") { mode = "block"; out += "  "; i++; continue; }
      if (c === '"') { mode = "str"; out += '"'; continue; }
      if (c === "'") { mode = "str"; out += "'"; continue; }
      if (c === "`") { mode = "tpl"; out += "`"; continue; }
      out += c; continue;
    }
    if (mode === "line") { if (c === "\n") { mode = "code"; out += "\n"; } else out += " "; continue; }
    if (mode === "block") { if (c === "*" && n === "/") { mode = "code"; out += "  "; i++; } else out += c === "\n" ? "\n" : " "; continue; }
    if (mode === "str" || mode === "tpl") {
      if (mode === "str" && c === '"') { mode = "code"; out += '"'; continue; }
      if (mode === "tpl" && c === "`") { mode = "code"; out += "`"; continue; }
      if (mode === "str" && c === "'") { mode = "code"; out += "'"; continue; }
      out += c === "\n" ? "\n" : " "; continue;
    }
  }
  return out;
}

// ── schema: matter-linked tables ───────────────────────────────────────────
const schemaRaw = readFileSync(join(CONVEX, "schema.ts"), "utf8");
const schemaClean = sanitize(schemaRaw);
const tables = new Map();
{
  const tableRe = /^ {2}([a-zA-Z_][a-zA-Z0-9_]*): defineTable\(\{/gm;
  let m;
  while ((m = tableRe.exec(schemaClean))) {
    const name = m[1];
    const startIdx = m.index + m[0].length - 1;
    let depth = 0, i = startIdx, endIdx = startIdx;
    while (i < schemaClean.length) {
      if (schemaClean[i] === "{") depth++;
      if (schemaClean[i] === "}") { depth--; if (depth === 0) { endIdx = i; break; } }
      i++;
    }
    const fields = new Set();
    for (const line of schemaClean.slice(startIdx, endIdx).split("\n")) {
      const f = line.match(/^ {4,8}([a-zA-Z_][a-zA-Z0-9_]*): /);
      if (f) fields.add(f[1]);
    }
    tables.set(name, { fields });
  }
}
const MATTER_LINK_FIELDS = new Set(["matterId", "matterIds", "associatedMatterId", "matter", "parentMatterId"]);
const matterLinked = new Set(["matters"]);
for (const [name, t] of tables) for (const f of t.fields) if (MATTER_LINK_FIELDS.has(f)) { matterLinked.add(name); break; }

// ── collect modules ───────────────────────────────────────────────────────
function collectTsFiles(dir) {
  const out = [];
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    if (f.name.startsWith("_") || f.name === "schema.ts") continue;
    const p = join(dir, f.name);
    if (f.isDirectory()) out.push(...collectTsFiles(p));
    else if (f.name.endsWith(".ts")) out.push(p);
  }
  return out;
}
const files = collectTsFiles(CONVEX);
const modKey = (p) => relative(CONVEX, p).replace(/\.ts$/, "").replace(/\//g, "/");

// defs: key `${mod}::${name}` → { mod, name, kind, line, body(raw), reads:Set }
const defs = new Map();
const importEdges = new Map(); // `${mod}::${name}` -> Set of `${targetMod}::${name}`
const SURFACE_TYPES = ["query", "mutation", "action", "internalQuery", "internalMutation", "internalAction", "httpAction"];

const surfaceRe = /^(?:export )?const ([a-zA-Z_][a-zA-Z0-9_]*) = (internalQuery|internalMutation|internalAction|httpAction|query|mutation|action)\(/gm;
const fnRe = /^(?:export )?(?:async )?function ([a-zA-Z_][a-zA-Z0-9_]*)\(/gm;
const arrowRe = /^(?:export )?const ([a-zA-Z_][a-zA-Z0-9_]*) = (?:async )*\(/gm;
const constArrRe = /^(?:export )?const ([a-zA-Z_][a-zA-Z0-9_]*) = \[/gm;

function lineOfIdx(src, idx) { return src.slice(0, idx).split("\n").length; }
function blockEnd(clean, openIdx, open, close) {
  let depth = 0, i = openIdx;
  while (i < clean.length) {
    if (clean[i] === open) depth++;
    if (clean[i] === close) { depth--; if (depth === 0) return i; }
    i++;
  }
  return clean.length - 1;
}

function extractDefs(path) {
  const raw = readFileSync(path, "utf8");
  const clean = sanitize(raw);
  const mod = modKey(path);
  const addDef = (name, kind, defIdx, endIdx) => {
    if (defs.has(`${mod}::${name}`)) return; // first def wins (redeclaration rare)
    const body = raw.slice(defIdx, endIdx + 1);
    const reads = new Set();
    let q;
    const qre = /ctx\.db\s*\.query\(\s*["'`]([a-zA-Z_][a-zA-Z0-9_]*)["'`]/g;
    while ((q = qre.exec(body))) reads.add(q[1]);
    const gre = /ctx\.db\s*\.(get|patch|replace|update|delete)\(\s*([a-zA-Z_][a-zA-Z0-9_.]*)/g;
    while ((q = gre.exec(body))) if (/matter/i.test(q[2])) reads.add("matters");
    const ire = /ctx\.db\s*\.insert\(\s*["'`]([a-zA-Z_][a-zA-Z0-9_]*)["'`]/g;
    while ((q = ire.exec(body))) reads.add(q[1] + " (write)");
    // dynamic dispatch: a quoted "matters" string passed to a helper (fetchByFirm("matters"))
    // or listed in a table array — direct regexes cannot see these.
    if (/["'`]matters["'`]/.test(body) && !reads.has("matters")) reads.add("matters (dynamic)");
    defs.set(`${mod}::${name}`, {
      mod, name, kind, line: lineOfIdx(raw, defIdx), body, cleanBody: clean.slice(defIdx, endIdx + 1), reads,
      isPrivateLines: body.split("\n").map((l, i) => l.includes("isPrivate") ? lineOfIdx(raw.slice(0, defIdx), defIdx) + i : 0).filter(Boolean),
    });
  };
  for (const [re, kind] of [[surfaceRe, "surface"], [fnRe, "helper"], [arrowRe, "helper"], [constArrRe, "helper"]]) {
    re.lastIndex = 0; let d;
    while ((d = re.exec(clean))) {
      const name = d[1];
      const openIdx = d.index + d[0].length - 1;
      const open = d[0].endsWith("(") ? "(" : "{";
      // surface: const x = query({ ... }) → open is '(' of query call; walk parens
      // helper fn: function x(args) { body } → open is '(' but we want the BODY: walk braces after ')'
      let endIdx;
      if (re === constArrRe) {
        endIdx = blockEnd(clean, openIdx, "[", "]");
      } else if (kind === "surface" || re === fnRe) {
        const closeP = blockEnd(clean, openIdx, "(", ")");
        if (kind === "surface") { endIdx = closeP; }
        else {
          // function name(args) { … } — body braces after the closing paren
          const braceIdx = clean.indexOf("{", closeP);
          endIdx = blockEnd(clean, braceIdx, "{", "}");
        }
      } else {
        // arrow: const x = (args) => { … } or async (…) => … — walk to first '{' or ';'
        const closeP = blockEnd(clean, openIdx, "(", ")");
        const braceIdx = clean.indexOf("{", closeP);
        endIdx = braceIdx >= 0 && clean.slice(closeP, braceIdx).includes("=>")
          ? blockEnd(clean, braceIdx, "{", "}")
          : clean.length - 1;
      }
      addDef(name, kind === "surface" ? (d[2] || "surface") : kind, d.index, endIdx);
    }
  }
  // imports: import { A, B } from "./mod" (relative only)
  const impRe = /import \{([^}]+)\} from "\.\/([a-zA-Z_./][^"]*)"/g;
  let im;
  while ((im = impRe.exec(raw))) {
    const targetMod = im[2].replace(/^\.\//, "").replace(/\.ts$/, "");
    for (const nm of im[1].split(",").map((s) => s.trim().split(/\s+as\s+/).pop()).filter(Boolean)) {
      importEdges.set(`${mod}::${nm}`, targetMod);
    }
  }
  // run-call edges recorded on defs at closure time
}
for (const p of files) extractDefs(p);

// ── closure ────────────────────────────────────────────────────────────────
const runCallRe = /\b(?:internal|api)\.([a-zA-Z_][a-zA-Z0-9_/]*)\.([a-zA-Z_][a-zA-Z0-9_]*)/g;
function edgesOf(def) {
  const out = [];
  for (const [key, d] of defs) {
    if (d.mod === def.mod && d.name !== def.name) {
      const re = new RegExp(`\\b${d.name}\\b`);
      if (re.test(def.cleanBody)) out.push(key);
    }
  }
  // import edges
  for (const [key, targetMod] of importEdges) {
    const [, nm] = key.split("::");
    if (defs.has(key) && defs.get(key).mod === def.mod && new RegExp(`\\b${nm}\\b`).test(def.cleanBody)) {
      const t = `${targetMod}::${nm}`;
      if (defs.has(t)) out.push(t);
    }
  }
  let rc;
  runCallRe.lastIndex = 0;
  while ((rc = runCallRe.exec(def.cleanBody))) {
    const modPath = rc[1].split("/").pop();
    const t = [...defs.keys()].find((k) => k === `${modPath}::${rc[2]}` || k.endsWith(`/${rc[1]}::${rc[2]}`));
    if (t) out.push(t);
  }
  return out;
}

const closureCache = new Map();
function closure(key, seen = new Set()) {
  if (closureCache.has(key)) return closureCache.get(key);
  if (seen.has(key)) return { reads: new Set(), sites: [] };
  seen.add(key);
  const d = defs.get(key);
  const reads = new Set(d.reads);
  const sites = d.reads.size ? [{ fn: d.name, mod: d.mod, line: d.line, tables: [...d.reads] }] : [];
  for (const e of edgesOf(d)) {
    if (e === key) continue;
    const sub = closure(e, seen);
    sub.reads.forEach((r) => reads.add(r));
    sites.push(...sub.sites);
  }
  const res = { reads, sites };
  closureCache.set(key, res);
  return res;
}

// ── rows ───────────────────────────────────────────────────────────────────
const AUTH_MARKERS = [
  ["requireStaffCaller", "staff"], ["requirePortalCaller", "portal"],
  ["requireFounderCaller", "founder"], ["requireSentryAuth", "sentry"],
  ["requireFirmUser", "firmUser"], ["resolveCaller", "sessionCaller"],
  ["assertSameFirm", "firmMatch"],
];
const rows = [];
for (const [key, d] of defs) {
  if (d.kind === "helper" || !SURFACE_TYPES.includes(d.kind)) continue;
  const cl = closure(key);
  const touched = [...cl.reads].filter((r) => matterLinked.has(r.replace(/ \((write|dynamic)\)/, "")));
  if (!touched.length) continue;
  const callers = [];
  for (const [mk, label] of AUTH_MARKERS) if (d.body.includes(mk)) callers.push(label);
  if (d.kind.startsWith("internal")) callers.push("internal");
  if (d.body.includes("sessionToken")) callers.push("session");
  let verdict = "no";
  if (d.isPrivateLines.length) {
    if (/isPrivate: v\.boolean\(\)/.test(d.body)) verdict = "arg-only";
    else if (/assignedUsers/.test(d.body) && /\.isPrivate/.test(d.body)) verdict = "yes?";
    else verdict = "inspect";
  }
  rows.push({
    fn: d.name, type: d.kind, mod: d.mod, file: `convex/${d.mod}.ts`, line: d.line,
    callerType: callers.length ? callers.join("+") : d.kind,
    reads: [...cl.reads].sort(),
    matterTouched: touched.sort(),
    sites: cl.sites,
    isPrivateVerdict: verdict, isPrivateLines: d.isPrivateLines,
    traversed: closure(key, new Set()).sites.map((s) => `${s.mod}::${s.fn}`).filter((v, i, a) => a.indexOf(v) === i),
  });
}
rows.sort((a, b) => (a.file + a.fn).localeCompare(b.file + b.fn));

// ── http routes + crons (raw text) ────────────────────────────────────────
const httpRaw = readFileSync(join(CONVEX, "http.ts"), "utf8");
const httpClean = sanitize(httpRaw);
const httpRoutes = [];
{
  const routeRe = /http\.route\(\{/g; let r;
  while ((r = routeRe.exec(httpClean))) {
    const endIdx = blockEnd(httpClean, r.index + r[0].length - 1, "{", "}");
    const block = httpRaw.slice(r.index, endIdx + 1);
    const path = block.match(/path: ["'`]([^"'`]*)["'`]/);
    const method = block.match(/method: ["'`]([^"'`]*)["'`]/);
    const handler = block.match(/handler: ([a-zA-Z_][a-zA-Z0-9_]*)/);
    httpRoutes.push({ path: path?.[1], method: method?.[1], handler: handler?.[1] });
  }
}
const cronRaw = readFileSync(join(CONVEX, "crons.ts"), "utf8");
const cronClean = sanitize(cronRaw);
const cronJobs = [];
{
  const cronRe = /crons\.(daily|hourly|weekly|monthly|interval)\(\s*["'`]([^"'`]+)["'`]/g; let r;
  while ((r = cronRe.exec(cronRaw))) {
    const lineNo = lineOfIdx(cronRaw, r.index);
    const seg = cronRaw.slice(r.index, r.index + 300);
    const fnm = seg.match(/internal\.([a-zA-Z_][a-zA-Z0-9_/]*)\.([a-zA-Z_][a-zA-Z0-9_]*)/);
    cronJobs.push({ job: r[2], fn: fnm ? fnm[2] : null, modPath: fnm ? fnm[1] : null, line: lineNo });
  }
}

const out = {
  matterLinkedTables: [...matterLinked].sort(),
  rows, httpRoutes, cronJobs,
  defCount: defs.size,
};
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(out, null, 1));
} else if (process.argv.includes("--md")) {
  emitMarkdown();
} else {
  console.log(`Matter-linked tables (${out.matterLinkedTables.length}): ${out.matterLinkedTables.join(", ")}`);
  console.log(`defs: ${defs.size}; callable rows touching matter-linked: ${rows.length}; httpRoutes: ${httpRoutes.length}; crons: ${cronJobs.length}`);
  for (const x of rows) {
    console.log(`${x.file}:${x.line} ${x.type} ${x.fn} [${x.callerType}] reads={${x.reads.join(",")}} isPrivate=${x.isPrivateVerdict}@${x.isPrivateLines.join(",") || "-"} via=${x.traversed.join("|")}`);
  }
}

function leakOf(r) {
  const linkedReads = r.reads.filter((x) => matterLinked.has(x.replace(/ \((write|dynamic)\)/, "")) && !x.endsWith(" (write)"));
  const writesOnly = linkedReads.length === 0;
  const readsMatters = linkedReads.some((x) => x === "matters" || x === "matters (dynamic)");
  const others = linkedReads.filter((x) => x !== "matters" && x !== "matters (dynamic)");
  if (writesOnly) {
    const wl = r.reads.filter((x) => x.endsWith(" (write)") && matterLinked.has(x.replace(" (write)", "")));
    if (!wl.length) return "N/A — audit/log write only";
    const notifyish = wl.some((x) => /notifications|portal_messages|chatMessages|scheduled_messages|automation_logs|firmActivity/.test(x));
    if (notifyish) return "write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients";
    return "write channel only: " + wl.join(", ");
  }
  const parts = [];
  if (readsMatters) parts.push("private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…)");
  if (others.length) parts.push("matter-linked rows of private matters (" + others.join(", ") + ")");
  return parts.join(" + ");
}

function emitMarkdown() {
  const cronFns = new Map();
  for (const c of cronJobs) if (c.fn) cronFns.set(c.fn, c.job);
  let cur = null;
  const lines = [];
  for (const r of rows) {
    if (r.mod !== cur) { cur = r.mod; lines.push(`\n### convex/${r.mod}.ts\n`); lines.push("| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |"); lines.push("| --- | --- | --- | --- | --- | --- |"); }
    const tables = r.reads.filter((x) => matterLinked.has(x.replace(/ \((write|dynamic)\)/, ""))).join(", ") || "(none direct)";
    const priv = r.isPrivateVerdict === "yes?" ? `yes @ ${r.isPrivateLines.join(",")}` : r.isPrivateVerdict === "arg-only" ? "N/A (flag writer)" : r.isPrivateVerdict === "no" ? "no" : r.isPrivateVerdict;
    const cron = cronFns.has(r.fn) ? `; cron "${cronFns.get(r.fn)}"` : "";
    lines.push(`| \`${r.fn}\` (${r.type}) | ${r.file}:${r.line} | ${tables} | ${r.callerType}${cron} | ${priv} | ${leakOf(r)} |`);
  }
  console.log(lines.join("\n"));
}

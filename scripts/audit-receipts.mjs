#!/usr/bin/env node
/**
 * audit-receipts.mjs — READ-ONLY duplicate-receipt forensics (R1–R5) against
 * the Convex PRODUCTION deployment, via the repo's CONVEX_DEPLOY_KEY secret.
 *
 * Companion to .github/workflows/convex-receipt-audit.yml. Mirrors the
 * authentication/invocation pattern of convex-tenancy-reconcile.yml
 * (CONVEX_DEPLOY_KEY env + `npx convex run`), which is the established
 * deploy-key read pattern in this repo.
 *
 * VERIFIED FACTS (read from the code, do not re-derive):
 *   - The app-side audit function is `receipts:auditDuplicateReceiptIssues`
 *     (convex/receipts.ts:567, `export const auditDuplicateReceiptIssues =
 *     query({...})`). It is a QUERY — it cannot mutate. Args:
 *     { firmId (required), sessionToken?, userEmail?, messageWindow? }.
 *   - It is STAFF-GATED: requireStaffCaller → resolveCaller needs a bearer
 *     session token (convex/callerAuth.ts — R16 strict identity, Phase B
 *     burned in; caller-supplied email/userId are rejected). A
 *     CONVEX_DEPLOY_KEY carries NO user identity, so a bare
 *     `npx convex run receipts:auditDuplicateReceiptIssues` fails with
 *     "Unauthenticated: a verified session is required."
 *   - Therefore the DEFAULT path here is `npx convex run --inline-query`
 *     — inline queries run with deploy-key privileges and CANNOT write
 *     (the same read-only invocation convex-tenancy-reconcile.yml uses for
 *     its discovery/locate steps). The inline query below replicates the
 *     logic of receipts:auditDuplicateReceiptIssues verbatim
 *     (stampedPeriods filter, RC-\d{1,10}-\d+ extraction, same take caps)
 *     and additionally scans `notifications` for the R3 classification.
 *   - When FIRM_ID *and* SESSION_TOKEN are provided, the script ALSO calls
 *     the real `receipts:auditDuplicateReceiptIssues` query as a
 *     cross-check against the app's own logic.
 *
 * CLASSIFICATION (docs/financial/RECEIPT_DUPLICATION_REMEDIATION.md §3):
 *   R1 — duplicate pair: ≥2 DISTINCT RC- numbers delivered into the SAME
 *        portal conversation (the Peter Furlong family: two issuances of
 *        one payment; the period stamp is single-valued, so the stamp
 *        alone cannot prove the pair — conversation co-delivery is the
 *        faithful signal, per the audit query's own docstring).
 *   R2 — retry-duplicated delivery: one RC- number delivered in MORE THAN
 *        ONE portal message (authorised action: soft-delete the LATER
 *        duplicate — NOT done here).
 *   R3 — duplicate notifications: an RC- number quoted by ≥2 notification
 *        rows with at least one still UNREAD (fan-out duplicates; per the
 *        remediation doc NO destructive action is needed — the
 *        pruneReadNotifications cron owns this; count + IDs only).
 *   R4 — delivered but not persisted: RC- numbers present in portal
 *        messages but stamped on NO period row.
 *   R5 — stamped but never delivered: period rows stamped with an RC-
 *        number that has no portal delivery.
 *
 * SAFETY PROPERTIES (this script must keep ALL of them):
 *   1. It only ever invokes Convex QUERIES (inline read-only queries and,
 *      optionally, the verified public query above). No mutation is ever
 *      constructed, no corrections executed — R1–R5 execution stays a
 *      separate, per-item authorised process.
 *   2. It fails closed: exits non-zero if CONVEX_DEPLOY_KEY is missing or
 *      any Convex invocation errors.
 *   3. It never logs the deploy key or the session token.
 *   4. It writes ONLY to stdout, $RUNNER_TEMP/receipt-audit.json and
 *      $GITHUB_STEP_SUMMARY — never to the database, never to the repo.
 *
 * Usage (CI or local):
 *   CONVEX_DEPLOY_KEY=... node scripts/audit-receipts.mjs                 # discovery
 *   CONVEX_DEPLOY_KEY=... FIRM_ID=... node scripts/audit-receipts.mjs     # audit
 *   ... FIRM_ID=... SESSION_TOKEN=... MESSAGE_WINDOW=500 ...              # + cross-check
 */

import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

/* ─── fail-closed environment checks ───────────────────────────────────── */

const DEPLOY_KEY = process.env.CONVEX_DEPLOY_KEY || "";
if (!DEPLOY_KEY) {
    console.error("FATAL: CONVEX_DEPLOY_KEY is not set — refusing to run (fail closed).");
    process.exit(2);
}

const FIRM_ID = (process.env.FIRM_ID || "").trim();
const SESSION_TOKEN = (process.env.SESSION_TOKEN || "").trim();
const MESSAGE_WINDOW = Math.min(Math.max(parseInt(process.env.MESSAGE_WINDOW || "500", 10) || 500, 1), 2000);
const NOTE = process.env.NOTE || "owner-authorized production receipt audit (read-only)";
const RUNNER_TEMP = process.env.RUNNER_TEMP || "";
const STEP_SUMMARY = process.env.GITHUB_STEP_SUMMARY || "";

const RC_NUMBER = /RC-\d{1,10}-\d+/g; // identical pattern to convex/receipts.ts

/* ─── convex CLI helpers ─────────────────────────────────────────────────── */

function convexRun(args, { timeoutMs = 180000 } = {}) {
    const res = spawnSync("npx", ["convex", "run", ...args], {
        encoding: "utf8",
        timeout: timeoutMs,
        env: { ...process.env, CONVEX_DEPLOY_KEY: DEPLOY_KEY },
    });
    if (res.error) {
        console.error(`FATAL: could not execute npx convex run (${res.error.message}).`);
        process.exit(3);
    }
    if (res.status !== 0) {
        console.error(`FATAL: npx convex run ${args[0]} exited ${res.status}.`);
        console.error((res.stderr || "").slice(0, 4000));
        process.exit(3);
    }
    // `convex run` prints the query result as JSON on stdout. Parse tolerantly:
    // slice from the first '{' or '[' to the last '}' or ']' in case the CLI
    // prefixes any log lines.
    const out = (res.stdout || "").trim();
    const start = out.search(/[{[]/);
    if (start < 0) {
        console.error("FATAL: convex run produced no JSON output to parse.");
        if (out) console.error("STDOUT:", out.slice(0, 1000));
        if (res.stderr) console.error("STDERR:", String(res.stderr).slice(0, 1000));
        process.exit(3);
    }
    const raw = out.slice(start);
    try {
        return JSON.parse(raw);
    } catch {
        return JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    }
}

function appendSummary(md) {
    if (!STEP_SUMMARY) return;
    try {
        writeFileSync(STEP_SUMMARY, md, { flag: "a" });
    } catch (e) {
        console.error(`WARN: could not append to GITHUB_STEP_SUMMARY: ${e.message}`);
    }
}

/* ─── discovery mode: no firm id → list firms and stop ──────────────────── */

if (!FIRM_ID) {
    console.log("No FIRM_ID supplied — discovery only: listing firms on production (read-only). Nothing is scanned beyond the firms table and nothing is written.");
    const firms = convexRun(["--inline-query", 'await ctx.db.query("firms").take(500)']);
    const rows = Array.isArray(firms) ? firms : [firms];
    console.log(`Firms on production: ${rows.length}`);
    for (const r of rows) {
        if (r && typeof r === "object") {
            console.log(`- id=${r._id}  name=${JSON.stringify(r.name)}  createdBy=${JSON.stringify(r.createdBy ?? null)}`);
        } else {
            console.log(`- ${JSON.stringify(r)}`);
        }
    }
    appendSummary(
        [
            "## Convex receipt audit (R1–R5) — discovery",
            "",
            "No `firm_id` was supplied, so nothing was scanned and nothing was written.",
            "Re-run this workflow with **firm_id** set to run the read-only duplicate-receipt audit for that firm.",
            "",
            `Firms on production: **${rows.length}**`,
            "",
            ...rows.filter((r) => r && typeof r === "object").map((r) => `- \`${r._id}\` — ${r.name ?? "(unnamed)"}`),
        ].join("\n") + "\n",
    );
    process.exit(0);
}

/* ─── audit mode: read-only forensic scan for one firm ───────────────────── */

// Inline query replicating convex/receipts.ts auditDuplicateReceiptIssues,
// plus the notifications scan used for R3. READ-ONLY by construction:
// inline queries can only read ctx.db. Wrapped in an async IIFE — the exact
// inline-query form proven live by convex-tenancy-reconcile.yml's locate step.
const inlineQuery = [
    "(async () => {",
    `  const FIRM = ${JSON.stringify(FIRM_ID)};`,
    `  const WINDOW = ${MESSAGE_WINDOW};`,
    // 1. Period stamps — identical filter to stampedPeriods() in receipts.ts.
    `  const properties = await ctx.db.query("properties").withIndex("by_firm", (q) => q.eq("firmId", FIRM)).take(2000);`,
    `  const stamps = [];`,
    `  for (const p of properties) {`,
    `    const rd = p.rentalDetails || {};`,
    `    for (const rail of ["scPeriods", "mvPeriods"]) {`,
    `      const periodRows = Array.isArray(rd[rail]) ? rd[rail] : [];`,
    `      for (const r of periodRows) {`,
    `        if (r && Number.isFinite(Number(r.index)) && typeof r.receiptNumber === "string" && r.receiptNumber.startsWith("RC-")) {`,
    `          stamps.push({ propertyId: String(p.id || p._id), unitName: p.unitName || p.description || "", tenantName: rd.tenantName || "", rail, index: Number(r.index), receiptNumber: String(r.receiptNumber) });`,
    `        }`,
    `      }`,
    `    }`,
    `  }`,
    // 2. Portal messages — newest first, same window cap as the app query.
    `  const messages = await ctx.db.query("portal_messages").withIndex("by_firm", (q) => q.eq("firmId", FIRM)).order("desc").take(WINDOW);`,
    `  const messageRows = [];`,
    `  for (const m of messages) {`,
    `    const haystack = (m.subject || "") + "\\n" + (m.content || "");`,
    `    const nums = [...haystack.matchAll(/RC-\\d{1,10}-\\d+/g)].map((x) => x[0]);`,
    `    if (nums.length) {`,
    `      messageRows.push({ id: String(m._id), conversationId: String(m.conversationId || ""), createdAt: m.createdAt || m.updatedAt || 0, subject: String(m.subject || ""), receiptNumbers: [...new Set(nums)] });`,
    `    }`,
    `  }`,
    // 3. Notifications quoting receipt numbers (R3 fan-out evidence).
    `  const notifications = await ctx.db.query("notifications").withIndex("by_firm", (q) => q.eq("firmId", FIRM)).order("desc").take(WINDOW);`,
    `  const notificationRows = [];`,
    `  for (const n of notifications) {`,
    `    const haystack = (n.message || "") + "\\n" + (n.title || "");`,
    `    const nums = [...haystack.matchAll(/RC-\\d{1,10}-\\d+/g)].map((x) => x[0]);`,
    `    if (nums.length) {`,
    `      notificationRows.push({ id: String(n._id), isRead: !!n.isRead, createdAt: n.createdAt || n.timestamp || 0, receiptNumbers: [...new Set(nums)] });`,
    `    }`,
    `  }`,
    `  return { firmId: FIRM, scannedProperties: properties.length, scannedMessages: messageRows.length, scannedNotifications: notificationRows.length, messageWindow: WINDOW, stamps, messages: messageRows, notifications: notificationRows };`,
    "})()",
].join(" ");

console.log(`Scanning firm ${FIRM_ID} for duplicate-receipt issues (READ-ONLY — no mutation is possible or attempted)…`);
const data = convexRun(["--inline-query", inlineQuery], { timeoutMs: 300000 });

/* ─── classification (Node side) ─────────────────────────────────────────── */

const stampIndex = new Map(); // receiptNumber → stamp (single-valued per row)
for (const s of data.stamps || []) {
    if (!stampIndex.has(s.receiptNumber)) stampIndex.set(s.receiptNumber, s);
}

const deliveries = new Map(); // receiptNumber → [{messageId, conversationId, createdAt, subject}]
for (const m of data.messages || []) {
    for (const num of m.receiptNumbers) {
        if (!deliveries.has(num)) deliveries.set(num, []);
        deliveries.get(num).push({ messageId: m.id, conversationId: m.conversationId, createdAt: m.createdAt, subject: m.subject });
    }
}

const rows = [];
for (const [number, msgs] of deliveries) {
    const distinctMsgIds = [...new Set(msgs.map((d) => d.messageId))];
    rows.push({
        receiptNumber: number,
        deliveredMessageCount: distinctMsgIds.length,
        deliveredButNotPersisted: !stampIndex.has(number),
        stamp: stampIndex.get(number) || null,
        messageIds: distinctMsgIds.slice(0, 10),
        conversations: [...new Set(msgs.map((d) => d.conversationId))],
        latestDeliveryAt: Math.max(...msgs.map((d) => d.createdAt || 0)),
    });
}

const duplicateDeliveries = rows.filter((r) => r.deliveredMessageCount > 1); // R2 surface
const deliveredButNotPersisted = rows.filter((r) => r.deliveredButNotPersisted); // R4 surface
const stampedButNeverDelivered = [...stampIndex.values()]
    .filter((s) => !deliveries.has(s.receiptNumber))
    .map((s) => ({ ...s, deliveredMessageCount: 0 })); // R5 surface

// R1 — conversation groups with ≥2 distinct delivered numbers (the
// Peter Furlong family). Unstamped groups are flagged 'unstamped' evidence.
const conversationGroups = new Map(); // conversationId → { numbers:Set, messageIds:Set }
for (const [number, msgs] of deliveries) {
    for (const d of msgs) {
        if (!d.conversationId) continue;
        if (!conversationGroups.has(d.conversationId)) {
            conversationGroups.set(d.conversationId, { numbers: new Set(), messageIds: new Set() });
        }
        const g = conversationGroups.get(d.conversationId);
        g.numbers.add(number);
        g.messageIds.add(d.messageId);
    }
}
const r1Groups = [...conversationGroups.entries()]
    .filter(([, g]) => g.numbers.size >= 2)
    .map(([conversationId, g]) => ({
        conversationId,
        receiptNumbers: [...g.numbers],
        messageIds: [...g.messageIds].slice(0, 10),
    }));

// R3 — RC numbers quoted by ≥2 notification rows with ≥1 still unread.
const notifByNumber = new Map(); // receiptNumber → [{id, isRead, createdAt}]
for (const n of data.notifications || []) {
    for (const num of n.receiptNumbers) {
        if (!notifByNumber.has(num)) notifByNumber.set(num, []);
        notifByNumber.get(num).push({ id: n.id, isRead: n.isRead, createdAt: n.createdAt });
    }
}
const r3Groups = [...notifByNumber.entries()]
    .filter(([, ns]) => ns.length >= 2)
    .map(([number, ns]) => ({
        receiptNumber: number,
        notificationCount: ns.length,
        unreadCount: ns.filter((n) => !n.isRead).length,
        notificationIds: ns.slice(0, 10).map((n) => n.id),
    }));
const r3Actionable = r3Groups.filter((g) => g.unreadCount > 0);

const counts = {
    R1_duplicatePairs: r1Groups.length,
    R2_retryDuplicatedDeliveries: duplicateDeliveries.length,
    R3_duplicateNotificationNumbers_actionable: r3Actionable.length,
    R4_deliveredButNotPersisted: deliveredButNotPersisted.length,
    R5_stampedButNeverDelivered: stampedButNeverDelivered.length,
};

/* ─── optional cross-check: the app-gated query itself ───────────────────── */

let crossCheck = null;
if (SESSION_TOKEN) {
    console.log("SESSION_TOKEN supplied — running the app-gated query receipts:auditDuplicateReceiptIssues as a cross-check (it is a query; it cannot mutate).");
    const args = JSON.stringify({ firmId: FIRM_ID, sessionToken: SESSION_TOKEN, messageWindow: MESSAGE_WINDOW });
    crossCheck = convexRun(["receipts:auditDuplicateReceiptIssues", args], { timeoutMs: 300000 });
} else {
    console.log("No SESSION_TOKEN supplied — skipping the receipts:auditDuplicateReceiptIssues cross-check (it is staff-gated; a deploy key alone cannot pass requireStaffCaller).");
}

/* ─── report ─────────────────────────────────────────────────────────────── */

const report = {
    generatedAt: new Date().toISOString(),
    deployment: "production (via secrets.CONVEX_DEPLOY_KEY — same binding as convex-tenancy-reconcile.yml)",
    mode: "READ-ONLY audit — no mutation function invoked, nothing written to Convex",
    note: NOTE,
    firmId: FIRM_ID,
    scanned: {
        properties: data.scannedProperties ?? 0,
        portalMessages: data.scannedMessages ?? 0,
        notifications: data.scannedNotifications ?? 0,
        messageWindow: MESSAGE_WINDOW,
    },
    counts,
    findings: {
        R1_duplicatePairGroups: r1Groups,
        R2_retryDuplicatedDeliveries: duplicateDeliveries.slice(0, 50),
        R3_duplicateNotificationNumbers: r3Groups.slice(0, 50),
        R4_deliveredButNotPersisted: deliveredButNotPersisted.slice(0, 50),
        R5_stampedButNeverDelivered: stampedButNeverDelivered.slice(0, 50),
    },
    crossCheck: crossCheck ? { source: "receipts:auditDuplicateReceiptIssues", result: crossCheck } : { source: "receipts:auditDuplicateReceiptIssues", skipped: "no SESSION_TOKEN supplied (staff-gated query; deploy key cannot pass requireStaffCaller)" },
};

console.log("\n=== R1–R5 classification counts (READ-ONLY audit) ===");
console.log(`R1 duplicate pairs (≥2 distinct RC- numbers in one conversation): ${counts.R1_duplicatePairs}`);
console.log(`R2 retry-duplicated deliveries (one number in >1 message):         ${counts.R2_retryDuplicatedDeliveries}`);
console.log(`R3 duplicate notification numbers (≥2 rows, ≥1 unread):           ${counts.R3_duplicateNotificationNumbers_actionable}`);
console.log(`R4 delivered but not persisted (no period stamp):                 ${counts.R4_deliveredButNotPersisted}`);
console.log(`R5 stamped but never delivered (no portal delivery):              ${counts.R5_stampedButNeverDelivered}`);

console.log("\n=== Affected record IDs ===");
for (const g of r1Groups.slice(0, 50)) {
    console.log(`R1 conversation=${g.conversationId} numbers=${JSON.stringify(g.receiptNumbers)} messageIds=${JSON.stringify(g.messageIds)}`);
}
for (const r of duplicateDeliveries.slice(0, 50)) {
    console.log(`R2 number=${r.receiptNumber} deliveries=${r.deliveredMessageCount} messageIds=${JSON.stringify(r.messageIds)}${r.stamp ? ` stampProperty=${r.stamp.propertyId}` : ""}`);
}
for (const g of r3Groups.slice(0, 50)) {
    console.log(`R3 number=${g.receiptNumber} notifications=${g.notificationCount} unread=${g.unreadCount} ids=${JSON.stringify(g.notificationIds)}`);
}
for (const r of deliveredButNotPersisted.slice(0, 50)) {
    console.log(`R4 number=${r.receiptNumber} deliveries=${r.deliveredMessageCount} messageIds=${JSON.stringify(r.messageIds)}`);
}
for (const r of stampedButNeverDelivered.slice(0, 50)) {
    console.log(`R5 number=${r.receiptNumber} property=${r.propertyId} unit=${JSON.stringify(r.unitName)} rail=${r.rail} index=${r.index}`);
}

if (crossCheck) {
    console.log("\n=== Cross-check: receipts:auditDuplicateReceiptIssues (app-gated query) ===");
    console.log(JSON.stringify(crossCheck, null, 2));
}

// Machine-readable artifact for the authorised review.
if (RUNNER_TEMP) {
    const outPath = join(RUNNER_TEMP, "receipt-audit.json");
    try {
        writeFileSync(outPath, JSON.stringify(report, null, 2));
        console.log(`\nFull JSON report written to ${outPath}`);
    } catch (e) {
        console.error(`WARN: could not write JSON report: ${e.message}`);
    }
}

/* ─── step summary ───────────────────────────────────────────────────────── */

const summary = [
    "## Convex receipt audit — duplicate receipts (R1–R5)",
    "",
    `- Firm: \`${FIRM_ID}\``,
    `- Mode: **READ-ONLY audit** — no mutation function was invoked; nothing was written to Convex.`,
    `- Scanned: ${data.scannedProperties ?? 0} properties, ${data.scannedMessages ?? 0} portal messages (window ${MESSAGE_WINDOW}), ${data.scannedNotifications ?? 0} notifications.`,
    `- Note: ${NOTE}`,
    "",
    "| Class | Meaning | Count |",
    "|---|---|---|",
    `| R1 | Duplicate pair — ≥2 distinct RC- numbers in one conversation | **${counts.R1_duplicatePairs}** |`,
    `| R2 | Retry-duplicated delivery — one number in >1 message | **${counts.R2_retryDuplicatedDeliveries}** |`,
    `| R3 | Duplicate notifications (≥2 rows, ≥1 unread) — no action per remediation doc | **${counts.R3_duplicateNotificationNumbers_actionable}** |`,
    `| R4 | Delivered but not persisted | **${counts.R4_deliveredButNotPersisted}** |`,
    `| R5 | Stamped but never delivered | **${counts.R5_stampedButNeverDelivered}** |`,
    "",
].join("\n");

const detailBlock = (title, items) => {
    if (!items.length) return `### ${title}\n\n_No findings._\n`;
    return ["### " + title, "", "```json", JSON.stringify(items, null, 2), "```", ""].join("\n");
};

appendSummary(
    summary +
        detailBlock("R1 — duplicate pairs (conversation groups)", r1Groups.slice(0, 50)) +
        detailBlock("R2 — retry-duplicated deliveries", duplicateDeliveries.slice(0, 50)) +
        detailBlock("R3 — duplicate notification numbers", r3Groups.slice(0, 50)) +
        detailBlock("R4 — delivered but not persisted", deliveredButNotPersisted.slice(0, 50)) +
        detailBlock("R5 — stamped but never delivered", stampedButNeverDelivered.slice(0, 50)) +
        (crossCheck
            ? ["### Cross-check — receipts:auditDuplicateReceiptIssues", "", "```json", JSON.stringify(crossCheck, null, 2), "```", ""].join("\n")
            : "### Cross-check — receipts:auditDuplicateReceiptIssues\n\n_Skipped: no SESSION_TOKEN supplied (staff-gated query; the deploy key cannot pass `requireStaffCaller`)._\n") +
        ["### What happens next", "", "R1–R5 **corrections are NOT executed here**. Per `docs/financial/RECEIPT_DUPLICATION_REMEDIATION.md` §3 every item needs an authorised, per-item decision; capture the affected `properties`/`portal_messages`/`automation_logs`/`notifications` rows as evidence before any correction.", ""].join("\n"),
);

console.log("\nAudit complete. Nothing was mutated — corrections remain a separate authorised process.");
process.exit(0);

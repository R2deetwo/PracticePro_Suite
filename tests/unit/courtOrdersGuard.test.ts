/**
 * Round 1 — Workstream C5: workstream closure — the static sole-writer
 * guard + the master battery (docs/audit/court-orders.md).
 *
 * The battery pins:
 *   1. the guard is GREEN from a clean invocation (the register is
 *      truthful in both directions — no unregistered toucher, no stale
 *      entry);
 *   2. npm run lint wires it after checkProceedingsWriters (CI-enforced);
 *   3. the register is complete — the found sets equal the listed sets;
 *   4. chain coherence, source-wide: convex/courtOrders.ts is the ONLY
 *      inserter into court_orders / court_order_events across ALL of
 *      convex/ (the sole-writer invariant); the scan reads by_firm_status
 *      and never writes; the portal reads counts and never writes; the
 *      client family consumes exactly the three sanctioned functions and
 *      computes the verbatim deadline with the SAME engine the server
 *      verifies with;
 *   5. the writer discipline holds in source: births 'active' only,
 *      transitions patch status via toStatus, exactly ONE ctx.db.patch
 *      (the status pointer — the chain rows are insert-only).
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, "../..");
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), "utf8");

/** Length-preserving comment strip (the guard's own discipline). */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

describe("C5: the static sole-writer guard", () => {
  it("runs GREEN from a clean invocation (the register is truthful)", () => {
    const out = execFileSync("node", ["scripts/checkCourtOrderWriters.mjs"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(out).toContain("courtOrderWriters: sole-writer guard green");
    // Offline-First (2027-01-02): +1 src = hooks/useOfflineQueue.ts, the registered replay executor.
    expect(out).toContain("5 convex + 2 src files"); // 5 = courtOrders.ts + schema.ts + +2 registered readers + demoVegaLitigation.ts (routed through the canonical cores)
  });

  // Offline-First Part D3 (2027-01-02): the lint chain gained a NINTH gate (the
  // mutation coverage matrix — no unclassified write site). The meaning of this
  // pin is unchanged: the writer guard runs inside `npm run lint`, in order.
  it("npm run lint wires it after checkProceedingsWriters (CI-enforced)", () => {
    const pkg = JSON.parse(read("package.json"));
    // ROUND 2 — D2: the chain gained checkApplicationWriters.mjs (the
    // applications sole-writer guard) after checkCourtOrderWriters; D3:
    // checkFeeWriters.mjs (the money domain's guard).
    expect(pkg.scripts.lint).toBe(
      "eslint . && node scripts/check-ui-primitives.mjs && node scripts/checkMatterVisibilityAllowlist.mjs && node scripts/checkProceedingsWriters.mjs && node scripts/checkCourtOrderWriters.mjs && node scripts/checkApplicationWriters.mjs && node scripts/checkFeeWriters.mjs && node scripts/checkPartiesWriters.mjs && node scripts/checkConvexFallbacks.mjs && python3 scripts/offline_audit.py --fail-unclassified --json > /dev/null"
    );
  });

  it("the register is complete in BOTH directions (found == listed)", () => {
    // the guard's own scan, re-run here: any drift between source and the
    // register fails this test even if the guard itself were bypassed.
    const tokens = ["court_orders", "court_order_events", "./courtOrders"];
    const convexFound: string[] = [];
    for (const f of readdirSync(resolvePath(repoRoot, "convex"))) {
      if (!f.endsWith(".ts") || f === "_generated") continue;
      const src = stripComments(read(`convex/${f}`));
      if (tokens.some((t) => src.includes(t))) convexFound.push(f.replace(/\.ts$/, ""));
    }
    const srcFound: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(resolvePath(repoRoot, dir), { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(entry.name)) {
          if (stripComments(read(path)).includes("api.courtOrders")) srcFound.push(path.slice(4));
        }
      }
    };
    walk("src");

    const register = JSON.parse(read("convex/courtOrderWriters.allowlist.json"));
    expect([...convexFound].sort()).toEqual(Object.keys(register.convex).sort());
    expect([...srcFound].sort()).toEqual(Object.keys(register.src).sort());
  });

  it("chain coherence, source-wide: convex/courtOrders.ts is the ONLY inserter into either table", () => {
    let violators: string[] = [];
    for (const f of readdirSync(resolvePath(repoRoot, "convex"))) {
      if (!f.endsWith(".ts") || f === "_generated") continue;
      const name = f.replace(/\.ts$/, "");
      const src = stripComments(read(`convex/${f}`));
      if (name === "courtOrders") continue;
      if (src.includes('insert("court_orders"') || src.includes('insert("court_order_events"')) {
        violators.push(name);
      }
    }
    expect(violators).toEqual([]);
  });

  it("the writer discipline holds in source: births 'active', transitions patch toStatus, ONE patch, insert-only events", () => {
    const writer = stripComments(read("convex/courtOrders.ts"));
    expect(writer).toContain("status: COURT_ORDER_BIRTH_STATUS");
    expect(writer).toContain("status: toStatus");
    expect((writer.match(/ctx\.db\.patch\(/g) ?? []).length).toBe(1);
    expect(writer).toContain('insert("court_order_events"');
  });

  it("the scan and the portal keep their read-only dispositions", () => {
    const proactive = stripComments(read("convex/proactive.ts"));
    expect(proactive).toContain('.withIndex("by_firm_status"');
    expect(proactive).not.toContain('insert("court_orders"');
    const portals = stripComments(read("convex/portals.ts"));
    expect(portals).toContain("activeOrderCount");
    expect(portals).not.toContain('insert("court_orders"');
  });

  it("the client family consumes exactly the three sanctioned functions + the engine", () => {
    const hooks = stripComments(read("src/hooks/useCourtOrders.ts"));
    expect(hooks).toContain("api.courtOrders.getOrdersForMatter");
    expect(hooks).toContain("api.courtOrders.recordCourtOrder");
    expect(hooks).toContain("api.courtOrders.updateOrderStatus");
    expect(hooks).toContain("computeOrderComplianceDeadline");
  });

  it("the whole chain, end to end: engine -> transaction -> scan -> surfaces -> guard", () => {
    // the engine the transaction verifies with:
    expect(stripComments(read("convex/courtOrders.ts"))).toContain(
      'import { computeOrderComplianceDeadline } from "../src/legal/courtOrderDeadlines";'
    );
    // the scan reads the table through the C1 index and fires the distinct cadence:
    const proactive = read("convex/proactive.ts");
    expect(proactive).toContain("sendOrderDeadlineReminders");
    expect(proactive).toContain("orderDeadlineMilestoneFor(daysUntil)");
    // the surfaces route through the sanctioned family:
    expect(read("src/components/details/CourtOrdersCard.tsx")).toContain('from "../../hooks/useCourtOrders"');
    expect(read("src/components/aloa/court/MatterBriefing.tsx")).toContain('useCourtOrders(matter.id)');
    expect(read("src/components/aloa/court/useOutcomeSave.ts")).toContain("useRecordCourtOrder");
    // and the guard stands over all of it:
    expect(read("scripts/checkCourtOrderWriters.mjs")).toContain("checkCourtOrderWriters.mjs — ROUND 1-C5 static guard");
  });
});

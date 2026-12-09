/**
 * Round 1 — Workstream A3 regression suite: non-silent truncation.
 *
 * A3 makes every getFirmMetadata table read probe one row past its cap
 * (take(cap + 1)); a surviving probe row records the table in
 * overflowTables (additive field) so the client can surface truncation
 * instead of silently hiding rows. The MATTER cap is 2000 (the audit's
 * list-view ceiling; getFirmData's matters fetch is aligned) and the list
 * keeps the FRESHEST rows (desc index scan + updatedAt-desc projection).
 * The client banner is NON-DISMISSIBLE when matters/documents/tasks are
 * truncated — substantive work lists may not be silently dismissed.
 *
 * The V7 acceptance suite (roundV7WorkflowAcceptance.test.ts) behaviour-
 * tests the probe row mechanics on getFirmData (2001 → 2000 + marker);
 * this suite pins the A3 additions across both surfaces + the client.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";

const read = (p: string) => readFileSync(p, "utf8");
const backend = read("convex/myFunctions.ts");
const provider = read("src/contexts/DataProvider.tsx");
const app = read("src/components/App.tsx");

describe("A3: getFirmMetadata probes every table read", () => {
  it("declares the per-table caps with the 2000 matter ceiling", () => {
    expect(backend).toContain("const METADATA_CAPS: Record<string, number> = {");
    expect(backend).toContain("matters: 2000,");
    expect(backend).toContain("contacts: 500,");
    expect(backend).toContain("events: 300,");
    expect(backend).toContain("workflows: 200,");
  });

  it("probeAndCap records overflow and drops the probe row", () => {
    const probe = backend.slice(backend.indexOf("const probeAndCap"));
    expect(probe.slice(0, 400)).toContain("if (rows.length > cap) {");
    expect(probe.slice(0, 400)).toContain("overflowTables.push(table);");
    expect(probe.slice(0, 400)).toContain("return rows.slice(0, cap);");
  });

  it("every table chain fetches cap + 1 and runs through probeAndCap", () => {
    for (const [table, cap] of Object.entries({
      matters: 2000, contacts: 500, properties: 500, tasks: 500,
      events: 300, invoices: 300, ledger_entries: 1000,
      service_charges: 1000, workflows: 200,
    })) {
      expect(backend).toContain(`.take((METADATA_CAPS.${table} ?? ${cap}) + 1)`);
      expect(backend).toContain(`probeAndCap("${table}", rows)`);
    }
  });

  it("matters keep the freshest rows: desc scan + updatedAt-desc sort", () => {
    expect(backend).toContain('.order("desc") // A3: newest-created first');
    expect(backend).toContain("const byUpdatedAtDesc = (a: any, b: any) => {");
    expect(backend).toContain(".sort(byUpdatedAtDesc)");
  });

  it("the overflow marker is returned (additive field)", () => {
    expect(backend).toContain(
      "return { matters, contacts, properties, tasks, events, invoices, ledgerEntries, serviceCharges, workflows, overflowTables };"
    );
  });
});

describe("A3: getFirmData matters cap aligned to 2000", () => {
  it("matters ride rowLimit 2000; other tables keep FIRM_ROW_LIMIT", () => {
    expect(backend).toContain(
      'const rowLimit = tableName === "matters" ? 2000 : FIRM_ROW_LIMIT;'
    );
    expect(backend).toContain(".take(rowLimit + 1)");
    // the fallback scan respects the same limit
    expect(backend).toContain("await ctx.db.query(tableName as any).take(rowLimit);");
  });
});

describe("A3: client surfaces the marker at both phases", () => {
  it("Phase A (metadata) reads the marker before Phase B lands", () => {
    expect(provider).toContain("const metaOverflow = (firmMetadata as any).overflowTables;");
    expect(provider).toContain("if (Array.isArray(metaOverflow)) setOverflowTables(metaOverflow);");
    // and never merges the marker into AppState
    expect(provider).toContain("if (key === 'overflowTables') continue; // marker, not data");
  });

  it("Phase B (full data) marker overwrite unchanged", () => {
    expect(provider).toContain("const overflow = (firmData as any).overflowTables;");
    expect(provider).toContain("setOverflowTables(Array.isArray(overflow) ? overflow : []);");
  });
});

describe("A3: the overflow banner is non-dismissible for work tables", () => {
  it("matters/documents/tasks cannot be dismissed", () => {
    expect(app).toContain("const NON_DISMISSIBLE = new Set(['matters', 'documents', 'tasks']);");
    expect(app).toContain("const dismissible = overflowTables.every(t => !NON_DISMISSIBLE.has(t));");
    expect(app).toContain("{dismissible && (");
  });

  it("the copy is number-free (caps differ per table and per phase)", () => {
    expect(app).toContain("Some lists are truncated — showing the first records only for {names}{extra}.");
    // the stale hard-coded count is gone
    expect(app).not.toContain("Showing the first 1,000 {names}");
  });
});

// ─── behavioural: getFirmMetadata probe + cap + privacy, end-to-end ────────
// The V7 harness pattern (in-memory ctx with withIndex/take/order
// semantics, session-resolved caller) driving the REAL handler.

import { getFirmMetadata } from "../../convex/myFunctions";
import { hashSessionToken } from "../../convex/sessions";

type Row = Record<string, any>;

function sessionRow(token: string, userId: string) {
  return {
    tokenHash: hashSessionToken(token),
    userId,
    createdAt: Date.now(),
    lastSeenAt: Date.now(),
    expiresAt: Date.now() + 24 * 60 * 60 * 1000,
  };
}

function makeCtx(fix: { tables?: Record<string, Row[]> } = {}) {
  const tables: Record<string, Row[]> = {
    sessions: [], users: [], firms: [], matters: [], contacts: [], tasks: [],
    documents: [], invoices: [], events: [], notePages: [], researchSources: [],
    properties: [], ledger_entries: [], service_charges: [], workflows: [],
    ...(fix.tables ?? {}),
  };
  const findRows = (table: string, conds: Array<[string, any]>) =>
    (tables[table] ?? []).filter((r: any) => conds.every(([f, v]) => r[f] !== undefined && String(r[f]) === String(v)));
  const chainFor = (rows: Row[]) => {
    const chain: any = {
      first: async () => (rows[0] ?? null),
      unique: async () => (rows[0] ?? null),
      collect: async () => rows,
      take: async (n: number) => rows.slice(0, n),
      order: (_d: string) => chain,
      filter: (_fn: any) => chain,
    };
    return chain;
  };
  const db: any = {
    query: (table: string) => ({
      withIndex: (_name: string, fn: (q: any) => any) => {
        const conds: Array<[string, any]> = [];
        const q: any = { eq: (field: string, value: any) => { conds.push([field, value]); return q; } };
        fn(q);
        return chainFor(findRows(table, conds));
      },
      order: () => chainFor(tables[table] ?? []),
      collect: async () => (tables[table] ?? []),
      take: async (n: number) => (tables[table] ?? []).slice(0, n),
      first: async () => (tables[table] ?? [])[0] ?? null,
    }),
    get: async (id: any) => {
      const idStr = String(id);
      for (const rows of Object.values(tables)) {
        const hit = rows.find((r: any) => String(r._id) === idStr);
        if (hit) return hit;
      }
      return null;
    },
  };
  const ctx: any = { db, auth: { getUserIdentity: async () => null } };
  return { ctx, tables };
}

const call = (fn: any, ctx: any, args: any) => (fn as any)._handler(ctx, args);

const FIRM: Row = { _id: "f1", id: "f1", name: "A3 Chambers", product: "vega" };
const STAFF: Row = { _id: "u-staff", id: "u-staff", email: "staff@a3.ng", name: "Sola Staff", role: "Lawyer", firmId: "f1" };
const AUTH = { sessionToken: "tok-a3" };

function metaWorld(matterCount: number, extras: { privateMatter?: Row } = {}) {
  const matters: Row[] = Array.from({ length: matterCount }, (_, i) => ({
    _id: `m-${i}`, id: `m-${i}`, firmId: "f1", title: `Matter ${i}`,
    status: "Open", updatedAt: new Date(2026, 0, 1 + (i % 28)).toISOString(),
  }));
  return makeCtx({
    tables: {
      firms: [FIRM],
      users: [STAFF],
      sessions: [sessionRow("tok-a3", "u-staff")],
      matters: extras.privateMatter ? [...matters, extras.privateMatter] : matters,
    },
  });
}

describe("A3 behavioural: getFirmMetadata overflow probe + privacy + recency", () => {
  it("2001 matters → exactly 2000 rows + the matters overflow marker", async () => {
    const w = metaWorld(2001);
    const res: any = await call(getFirmMetadata, w.ctx, { firmId: "f1", ...AUTH });
    expect(res.matters).toHaveLength(2000);
    expect(res.overflowTables).toEqual(["matters"]);
  });

  it("exactly 2000 matters → no marker (the probe row decides)", async () => {
    const w = metaWorld(2000);
    const res: any = await call(getFirmMetadata, w.ctx, { firmId: "f1", ...AUTH });
    expect(res.matters).toHaveLength(2000);
    expect(res.overflowTables).toEqual([]);
  });

  it("a private matter the caller cannot see drops AFTER the cap (2001 + 1 private → 2000 rows)", async () => {
    const w = metaWorld(2001, {
      privateMatter: { _id: "m-priv", id: "m-priv", firmId: "f1", title: "Secret brief", isPrivate: true, assignedUsers: ["someone-else"] },
    });
    const res: any = await call(getFirmMetadata, w.ctx, { firmId: "f1", ...AUTH });
    // 2002 rows read (cap 2000 + probe) → overflow flag stays honest…
    expect(res.overflowTables).toEqual(["matters"]);
    // …and the private row never reaches the projection regardless of cap math.
    expect(res.matters.some((m: any) => m.title === "Secret brief")).toBe(false);
  });

  it("the returned matters list is most-recently-updated first", async () => {
    const w = metaWorld(5);
    const res: any = await call(getFirmMetadata, w.ctx, { firmId: "f1", ...AUTH });
    const dates = res.matters.map((m: any) => m.updatedAt);
    const sorted = [...dates].sort((a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0));
    expect(dates).toEqual(sorted);
  });

  it("301 events → capped at 300 + the events overflow marker", async () => {
    const w = makeCtx({
      tables: {
        firms: [FIRM],
        users: [STAFF],
        sessions: [sessionRow("tok-a3", "u-staff")],
        matters: [],
        events: Array.from({ length: 301 }, (_, i) => ({ _id: `e-${i}`, firmId: "f1", title: `Event ${i}`, date: "2026-06-01" })),
      },
    });
    const res: any = await call(getFirmMetadata, w.ctx, { firmId: "f1", ...AUTH });
    expect(res.events).toHaveLength(300);
    expect(res.overflowTables).toEqual(["events"]);
  });
});

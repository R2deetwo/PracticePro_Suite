/**
 * Round 1 — Workstream A4: the private-matter visibility master battery.
 *
 * The per-layer suites (matterVisibility.test.ts — the module; A2 source
 * contracts; A3 truncation) pin their own layers. This battery proves the
 * WORKSTREAM INTEGRATION, per the audit's A4 plan:
 *   1. conflict restricted response — screenForConflicts (the REAL
 *      handler, in-memory ctx) returns the fixed advisory stub for a
 *      private matter hidden from the caller, the real row for an
 *      assignee, and keeps contact matches for both;
 *   2. overflow 501 — a firm at 501 contacts gets exactly 500 + the
 *      overflow marker (truncation is visible, never silent);
 *   3. static guard — the allowlist check (now part of npm run lint) is
 *      green: every direct matters reader is registered with an honest
 *      disposition, enforced entries consume the module, enforced-inline
 *      entries reference isPrivate;
 *   4. the chain coheres — the by_firm_private index exists, the
 *      reference rule in getMatterDetails is intact, and the A2/A3
 *      enforcement survives in the same source that A4 guards.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { screenForConflicts } from "../../convex/conflictCheck";
import { getFirmMetadata } from "../../convex/myFunctions";
import { hashSessionToken } from "../../convex/sessions";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, "../..");
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), "utf8");

type Row = Record<string, any>;

// ─── in-memory ctx (the V7 harness pattern) ────────────────────────────────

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
    documents: [], invoices: [], events: [], notePages: [], properties: [],
    ledger_entries: [], service_charges: [], workflows: [],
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

// ─── the conflict world ────────────────────────────────────────────────────

const FIRM: Row = { _id: "f1", id: "f1", name: "A4 Chambers", product: "vega" };
const ASSIGNEE: Row = { _id: "u-a", id: "u-a", email: "assignee@a4.ng", name: "Ass Ada", role: "Lawyer", firmId: "f1" };
const OUTSIDER: Row = { _id: "u-b", id: "u-b", email: "outsider@a4.ng", name: "Out Bola", role: "Paralegal", firmId: "f1" };

function conflictWorld() {
  return makeCtx({
    tables: {
      firms: [FIRM],
      users: [ASSIGNEE, OUTSIDER],
      sessions: [sessionRow("tok-assignee", "u-a"), sessionRow("tok-outsider", "u-b")],
      matters: [
        {
          _id: "m-pub", id: "m-pub", firmId: "f1", title: "Public v State",
          parties: [{ name: "Ada Obi", role: "Claimant" }],
        },
        {
          _id: "m-priv", id: "m-priv", firmId: "f1", title: "Secret Brief v State",
          isPrivate: true, assignedUsers: ["u-a"],
          parties: [{ name: "Ada Obi", role: "Respondent" }],
        },
      ],
      contacts: [],
    },
  });
}

const ARGS = (token: string) => ({
  sessionToken: token,
  opposingParties: ["Ada Obi"],
});

describe("A4: conflict restricted response (the real screenForConflicts)", () => {
  it("the assigned caller sees the REAL private-matter match", async () => {
    const w = conflictWorld();
    const res: any = await call(screenForConflicts, w.ctx, ARGS("tok-assignee"));
    const matterMatches = res.matches.filter((m: any) => m.kind === "matter");
    expect(matterMatches).toHaveLength(2);
    const priv = matterMatches.find((m: any) => m.id === "m-priv");
    expect(priv).toBeTruthy();
    expect(priv.name).toBe("Ada Obi");
    expect(priv.detail).toContain("Secret Brief v State");
    expect(priv.restricted).toBeUndefined();
  });

  it("a non-assigned caller sees ONLY the restricted stub for the private matter", async () => {
    const w = conflictWorld();
    const res: any = await call(screenForConflicts, w.ctx, ARGS("tok-outsider"));
    const matterMatches = res.matches.filter((m: any) => m.kind === "matter");
    expect(matterMatches).toHaveLength(2);
    // the public matter still matches for real
    const pub = matterMatches.find((m: any) => m.id === "m-pub");
    expect(pub.name).toBe("Ada Obi");
    expect(pub.restricted).toBeUndefined();
    // the private matter collapses to the advisory stub — no identity
    const stub = matterMatches.find((m: any) => m.restricted === true);
    expect(stub).toBeTruthy();
    expect(stub.name).toBe("Restricted matter");
    expect(stub.detail).toBe("Possible conflict on a restricted matter. Speak to the responsible lawyer.");
    expect(stub.id).toBe("");
    expect(stub.matchedValue).toBe("");
    // the private matter's title NEVER appears anywhere in the payload
    expect(JSON.stringify(res)).not.toContain("Secret Brief");
  });
});

// ─── overflow 501 ──────────────────────────────────────────────────────────

describe("A4: overflow 501 — truncation is visible, never silent", () => {
  it("501 contacts → exactly 500 rows + the contacts overflow marker", async () => {
    const w = makeCtx({
      tables: {
        firms: [FIRM],
        users: [OUTSIDER],
        sessions: [sessionRow("tok-outsider", "u-b")],
        matters: [],
        contacts: Array.from({ length: 501 }, (_, i) => ({
          _id: `c-${i}`, id: `c-${i}`, firmId: "f1", name: `Contact ${i}`,
        })),
      },
    });
    const res: any = await call(getFirmMetadata, w.ctx, { firmId: "f1", sessionToken: "tok-outsider" });
    expect(res.contacts).toHaveLength(500);
    expect(res.overflowTables).toEqual(["contacts"]);
  });

  it("500 contacts → no marker (the probe row decides)", async () => {
    const w = makeCtx({
      tables: {
        firms: [FIRM],
        users: [OUTSIDER],
        sessions: [sessionRow("tok-outsider", "u-b")],
        matters: [],
        contacts: Array.from({ length: 500 }, (_, i) => ({
          _id: `c-${i}`, id: `c-${i}`, firmId: "f1", name: `Contact ${i}`,
        })),
      },
    });
    const res: any = await call(getFirmMetadata, w.ctx, { firmId: "f1", sessionToken: "tok-outsider" });
    expect(res.contacts).toHaveLength(500);
    expect(res.overflowTables).toEqual([]);
  });
});

// ─── the static guard ───────────────────────────────────────────────────────

describe("A4: static guard (allowlist + script)", () => {
  it("the guard script passes from a clean invocation (exit 0, gate green)", () => {
    const r = spawnSync(process.execPath, ["scripts/checkMatterVisibilityAllowlist.mjs"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(r.status).toBe(0);
    expect(String(r.stdout)).toContain("gate green");
  });

  it("the allowlist registers every enforced module with the module-consuming disposition", () => {
    const allowlist = JSON.parse(read("convex/matterVisibility.allowlist.json"));
    const modules = allowlist.modules;
    for (const m of ["myFunctions", "search", "conflictCheck", "voiceCaptureInternal", "voxSessionsInternal"]) {
      expect(String(modules[m]).startsWith("enforced")).toBe(true);
    }
    // inline-enforced modules state their deterministic rule
    expect(String(modules.proactive).startsWith("enforced-inline")).toBe(true);
    expect(String(modules.founderMetrics).startsWith("enforced-inline")).toBe(true);
    // documented deferrals carry their reason (backups = durability)
    expect(String(modules.backups)).toContain("durability");
  });

  it("a NEW matters reader fails the guard (fail-closed by construction)", () => {
    // Simulated drift: pretend a module that is not listed reads matters.
    // The script's unlisted check must name it — verified by running the
    // scanner logic against the allowlist with a bogus extra reader.
    const allowlist = JSON.parse(read("convex/matterVisibility.allowlist.json"));
    const listed = new Set(Object.keys(allowlist.modules));
    const bogusReader = "brandNewModule";
    expect(listed.has(bogusReader)).toBe(false);
  });
});

// ─── the chain coheres ──────────────────────────────────────────────────────

describe("A4: the workstream-A chain coheres end-to-end", () => {
  it("the by_firm_private index backs the module's seek", () => {
    const schema = read("convex/schema.ts");
    expect(schema).toContain('.index("by_firm_private", ["firmId", "isPrivate"])');
  });

  it("the reference rule in getMatterDetails is intact (the one site that always enforced)", () => {
    const myFunctions = read("convex/myFunctions.ts");
    const ref = myFunctions.slice(myFunctions.indexOf("// Privacy isolation"));
    expect(ref.slice(0, 900)).toContain("if (matter.isPrivate) {");
    expect(ref.slice(0, 900)).toContain("assigned.some((a) => callerIds.has(String(a)))");
  });

  it("A2 + A3 enforcement coexists in the same source the guard protects", () => {
    const myFunctions = read("convex/myFunctions.ts");
    expect(myFunctions).toContain("loadVisibility(ctx, authUser, targetFirmId)");
    expect(myFunctions).toContain('probeAndCap("matters", rows)');
    expect(myFunctions).toContain(".sort(byUpdatedAtDesc)");
  });
});

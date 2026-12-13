/**
 * Round 1 — Workstream A1 regression suite: `convex/matterVisibility.ts`.
 *
 * A1 generalises getMatterDetails' privacy rule into the server-enforced
 * scope every firm-scoped read path will consume in A2:
 *   - `isPrivate` falsy (undefined/null) → visible to all firm staff;
 *   - `isPrivate` truthy → visible only when some `assignedUsers` entry
 *     (stringified) is in the caller's { _id, legacy id, email } alias set;
 *   - `loadVisibility` seeks private matters through the new
 *     `by_firm_private ["firmId","isPrivate"]` index (never a full scan)
 *     and falls back to the firm scan + in-memory filter when the index
 *     is not yet deployed (staging race during deploy windows);
 *   - `filterByMatter` drops linked rows ONLY when their matter reference
 *     (either id convention) names a hidden private matter; unlinked rows
 *     (null/absent matterId) stay visible per spec.
 *
 * The ctx is a minimal double of the Convex surface loadVisibility
 * consumes: db.query("matters").withIndex(name, fn).collect() with
 * optional-boolean index semantics (docs without the field are excluded
 * from the index seek).
 */
import { describe, it, expect } from "vitest";
import {
  callerIdAliases,
  loadVisibility,
  loadVisibilityForAliases,
  filterByMatter,
  filterByMatterRefs,
} from "../../convex/matterVisibility";

// ─── in-memory Convex double ─────────────────────────────────────────────

type MatterDoc = {
  _id: any;
  firmId: string;
  isPrivate?: boolean | null;
  assignedUsers?: (string | null)[] | null;
  id?: string | null; // legacy custom uuid copy
};

/**
 * db.query("matters").withIndex(name, q => q.eq(...)).collect()
 * Emulates optional-boolean index semantics: a seek on by_firm_private
 * only ever returns docs that (a) match the index prefix (firmId) and
 * (b) HAVE the indexed field with the sought value — docs without the
 * field are excluded from the index, which is precisely the property
 * the fallback correctness below depends on.
 */
function makeDb(matters: MatterDoc[], opts: { breakPrivateIndex?: boolean } = {}) {
  return {
    db: {
      query: (table: string) => {
        if (table !== "matters") throw new Error(`unexpected table ${table}`);
        return {
          withIndex: (indexName: string, fn: (q: any) => any) => {
            if (indexName === "by_firm_private") {
              if (opts.breakPrivateIndex) {
                // Simulate the deploy-window race: index not yet live.
                return { collect: async () => { throw new Error("no index by_firm_private"); } };
              }
              // Apply the predicate chain the caller writes.
              const constraints: Record<string, unknown> = {};
              const q = {
                eq: (field: string, value: unknown) => {
                  constraints[field] = value;
                  return q;
                },
              };
              fn(q);
              const firmId = String(constraints.firmId);
              return {
                collect: async () =>
                  matters.filter(
                    (m) =>
                      m.firmId === firmId &&
                      m.isPrivate === true && // docs without the field: excluded
                      constraints.isPrivate === true,
                  ),
              };
            }
            if (indexName === "by_firm") {
              const constraints: Record<string, unknown> = {};
              const q = {
                eq: (field: string, value: unknown) => {
                  constraints[field] = value;
                  return q;
                },
              };
              fn(q);
              const firmId = String(constraints.firmId);
              return { collect: async () => matters.filter((m) => m.firmId === firmId) };
            }
            throw new Error(`unexpected index ${indexName}`);
          },
        };
      },
    },
  };
}

const CALLER = {
  _id: "id-user-1" as any,
  id: "legacy-user-1",
  email: "chamber@firm.ng",
};

const OTHER_FIRM_CALLER = {
  _id: "id-user-2" as any,
  id: null,
  email: null,
};

// ─── callerIdAliases ──────────────────────────────────────────────────────

describe("callerIdAliases", () => {
  it("collects all three stringified aliases, empty dropped", () => {
    const set = callerIdAliases(CALLER);
    expect(set.has("id-user-1")).toBe(true);
    expect(set.has("legacy-user-1")).toBe(true);
    expect(set.has("chamber@firm.ng")).toBe(true);
    expect(set.size).toBe(3);
  });

  it("drops empty/null/undefined aliases, keeps _id", () => {
    const set = callerIdAliases(OTHER_FIRM_CALLER);
    expect(set.has("id-user-2")).toBe(true);
    expect(set.size).toBe(1);
  });
});

// ─── loadVisibility ──────────────────────────────────────────────────────

describe("loadVisibility", () => {
  it("seesAll when the firm has no private matters (fast path)", async () => {
    const db = makeDb([
      { _id: "m1", firmId: "f1", id: null },
      { _id: "m2", firmId: "f1", isPrivate: false, id: null },
    ]);
    const scope = await loadVisibility(db, CALLER, "f1");
    expect(scope.seesAll).toBe(true);
    expect(scope.hiddenMatterIds.size).toBe(0);
  });

  it("hides a private matter from a non-assigned caller in BOTH id conventions", async () => {
    const db = makeDb([
      { _id: "m-priv", firmId: "f1", id: "legacy-priv", isPrivate: true, assignedUsers: ["someone-else"] },
    ]);
    const scope = await loadVisibility(db, CALLER, "f1");
    expect(scope.seesAll).toBe(false);
    expect(scope.hiddenMatterIds.has("m-priv")).toBe(true);
    expect(scope.hiddenMatterIds.has("legacy-priv")).toBe(true);
    expect(scope.hiddenMatterIds.size).toBe(2);
  });

  it("assigned caller (matched by any alias) sees their private matter", async () => {
    const rows: MatterDoc[] = [
      { _id: "m-a", firmId: "f1", id: "legacy-a", isPrivate: true, assignedUsers: [CALLER._id] },
      { _id: "m-b", firmId: "f1", id: null, isPrivate: true, assignedUsers: [CALLER.id] },
      { _id: "m-c", firmId: "f1", id: null, isPrivate: true, assignedUsers: [CALLER.email] },
    ];
    for (const row of rows) {
      const scope = await loadVisibility(makeDb([row]), CALLER, "f1");
      expect(scope.seesAll).toBe(true);
      expect(scope.canSee(row)).toBe(true);
    }
  });

  it("ignores other firms' private matters (firm scoping precedes privacy)", async () => {
    const db = makeDb([
      { _id: "m-x", firmId: "f2", id: "legacy-x", isPrivate: true, assignedUsers: [] },
    ]);
    const scope = await loadVisibility(db, CALLER, "f1");
    expect(scope.seesAll).toBe(true);
  });

  it("null assignedUsers on a private matter hides it from everyone but keeps the rule honest", async () => {
    const db = makeDb([
      { _id: "m-n", firmId: "f1", id: null, isPrivate: true, assignedUsers: null },
    ]);
    const scope = await loadVisibility(db, CALLER, "f1");
    expect(scope.seesAll).toBe(false);
    expect(scope.canSee({ _id: "m-n" as any, isPrivate: true, assignedUsers: null })).toBe(false);
  });

  it("falls back to the firm scan (index deploy race) with identical results", async () => {
    const matters: MatterDoc[] = [
      { _id: "m-priv", firmId: "f1", id: "legacy-priv", isPrivate: true, assignedUsers: ["someone-else"] },
      { _id: "m-open", firmId: "f1", id: null },
      { _id: "m-false", firmId: "f1", id: null, isPrivate: false },
      { _id: "m-mine", firmId: "f1", id: null, isPrivate: true, assignedUsers: [CALLER.email] },
      { _id: "m-other-firm", firmId: "f2", id: null, isPrivate: true, assignedUsers: [] },
    ];
    const viaIndex = await loadVisibility(makeDb(matters), CALLER, "f1");
    const viaFallback = await loadVisibility(makeDb(matters, { breakPrivateIndex: true }), CALLER, "f1");
    expect([...viaIndex.hiddenMatterIds].sort()).toEqual([...viaFallback.hiddenMatterIds].sort());
    expect(viaIndex.seesAll).toBe(false);
    // hidden set contains exactly the two conventions of the one hidden matter
    expect(viaFallback.hiddenMatterIds.has("m-priv")).toBe(true);
    expect(viaFallback.hiddenMatterIds.has("legacy-priv")).toBe(true);
    expect(viaFallback.hiddenMatterIds.size).toBe(2);
  });
});

// ─── filterByMatter ─────────────────────────────────────────────────────

describe("filterByMatter", () => {
  it("seesAll fast path returns the rows untouched", async () => {
    const db = makeDb([{ _id: "m1", firmId: "f1", id: null }]);
    const scope = await loadVisibility(db, CALLER, "f1");
    const rows = [{ matterId: "whatever" }, { matterId: null }];
    expect(filterByMatter(rows, scope, (r: any) => r.matterId)).toEqual(rows);
  });

  it("drops rows referencing a hidden matter by EITHER id convention; unlinked rows stay", async () => {
    const db = makeDb([
      { _id: "m-priv", firmId: "f1", id: "legacy-priv", isPrivate: true, assignedUsers: ["someone-else"] },
    ]);
    const scope = await loadVisibility(db, CALLER, "f1");
    const rows = [
      { matterId: "m-priv" }, // canonical convention
      { matterId: "legacy-priv" }, // legacy convention
      { matterId: "m-public" }, // not hidden
      { matterId: null }, // unlinked — untouched per spec
      { matterId: undefined },
      {}, // no field at all
    ];
    const kept = filterByMatter(rows, scope, (r: any) => r.matterId);
    expect(kept).toEqual([
      { matterId: "m-public" },
      { matterId: null },
      { matterId: undefined },
      {},
    ]);
  });

  it("supports custom accessors (snapshot object matter field)", async () => {
    const db = makeDb([
      { _id: "m-priv", firmId: "f1", id: "legacy-priv", isPrivate: true, assignedUsers: ["someone-else"] },
    ]);
    const scope = await loadVisibility(db, CALLER, "f1");
    const rows = [
      { matter: { id: "legacy-priv", title: "Priv v State" } }, // legacy snapshot
      { matter: { id: "m-public", title: "Open" } },
      { matter: null },
    ];
    const kept = filterByMatter(rows, scope, (r: any) => r.matter?.id);
    expect(kept).toEqual([{ matter: { id: "m-public", title: "Open" } }, { matter: null }]);
  });
});

// ─── canSee (the per-row rule mirrors getMatterDetails) ─────────────────

describe("VisibilityScope.canSee", () => {
  it("public matter (undefined/null isPrivate) is visible to anyone", async () => {
    const db = makeDb([{ _id: "m1", firmId: "f1", id: null }]);
    const scope = await loadVisibility(db, OTHER_FIRM_CALLER, "f1");
    expect(scope.canSee({ _id: "m1" as any, isPrivate: undefined })).toBe(true);
    expect(scope.canSee({ _id: "m1" as any, isPrivate: null })).toBe(true);
    expect(scope.canSee({ _id: "m1" as any, isPrivate: false })).toBe(true);
  });

  it("private matter visible only to assigned (stringified match)", async () => {
    const db = makeDb([]);
    const scope = await loadVisibility(db, CALLER, "f1");
    expect(scope.canSee({ _id: "m1" as any, isPrivate: true, assignedUsers: [String(CALLER._id)] })).toBe(true);
    expect(scope.canSee({ _id: "m1" as any, isPrivate: true, assignedUsers: [CALLER.email] })).toBe(true);
    expect(scope.canSee({ _id: "m1" as any, isPrivate: true, assignedUsers: ["someone-else"] })).toBe(false);
    expect(scope.canSee({ _id: "m1" as any, isPrivate: true, assignedUsers: null })).toBe(false);
  });
});

// ─── A2 additions: filterByMatterRefs + loadVisibilityForAliases ─────────

describe("filterByMatterRefs (array references)", () => {
  it("drops a contact whose ONLY links are hidden private matters", async () => {
    const db = makeDb([
      { _id: "m-priv", firmId: "f1", id: "legacy-priv", isPrivate: true, assignedUsers: ["someone-else"] },
    ]);
    const scope = await loadVisibility(db, CALLER, "f1");
    const rows = [
      { matterIds: ["m-priv"], matterId: null }, // only hidden → dropped
      { matterIds: ["m-priv", "m-open"], matterId: null }, // shared with visible → kept
      { matterIds: [], matterId: null }, // unlinked → kept
      { matterIds: ["legacy-priv"] }, // legacy convention → dropped
      { matterId: "m-priv" }, // legacy singular field → dropped
      { matterIds: ["m-open"] },
    ];
    const kept = filterByMatterRefs(rows, scope, (r: any) => [...(r.matterIds || []), r.matterId]);
    expect(kept).toEqual([
      { matterIds: ["m-priv", "m-open"], matterId: null },
      { matterIds: [], matterId: null },
      { matterIds: ["m-open"] },
    ]);
  });

  it("seesAll fast path returns rows untouched", async () => {
    const db = makeDb([{ _id: "m1", firmId: "f1", id: null }]);
    const scope = await loadVisibility(db, CALLER, "f1");
    const rows = [{ matterIds: ["anything"] }];
    expect(filterByMatterRefs(rows, scope, (r: any) => r.matterIds)).toEqual(rows);
  });
});

describe("loadVisibilityForAliases (internal-helper entry, fail-closed)", () => {
  it("hides every private matter when NO aliases are passed (fail-closed)", async () => {
    const db = makeDb([
      { _id: "m-priv", firmId: "f1", id: "legacy-priv", isPrivate: true, assignedUsers: ["anyone"] },
    ]);
    const scope = await loadVisibilityForAliases(db, [], "f1");
    expect(scope.seesAll).toBe(false);
    expect(scope.hiddenMatterIds.has("m-priv")).toBe(true);
    expect(scope.canSee({ _id: "m-priv" as any, isPrivate: true, assignedUsers: ["anyone"] })).toBe(false);
  });

  it("assignee aliases see their private matter", async () => {
    const db = makeDb([
      { _id: "m-priv", firmId: "f1", id: "legacy-priv", isPrivate: true, assignedUsers: [String(CALLER._id)] },
    ]);
    const scope = await loadVisibilityForAliases(
      db,
      [String(CALLER._id), String(CALLER.id || ""), String(CALLER.email || "")].filter(Boolean),
      "f1"
    );
    expect(scope.seesAll).toBe(true);
  });

  it("empty-string and null aliases are dropped", async () => {
    const db = makeDb([]);
    const scope = await loadVisibilityForAliases(db, ["", null as any, undefined as any], "f1");
    expect(scope.callerIds.size).toBe(0);
  });
});

/**
 * Round 2 — Workstream D6: widen→migrate→narrow, EXECUTED on
 * matters.parties (the reference recipe for the remaining v.any() debt).
 *
 * The battery pins:
 *   1. THE RECIPE — the widen was implicit for this field (v.array(v.any())
 *      is maximally wide), so the recipe ran migrate→narrow: the backfill
 *      (litigationParties.backfillMatterParties) rewrites every stored row
 *      LENIENTLY (junk coerced, unfixable rows dropped-and-counted), and
 *      the schema narrow (litigationPartyValidator) now REFUSES untyped
 *      parties;
 *   2. THE BACKFILL IS IDEMPOTENT — a second run migrates zero (the
 *      key-sorted stableStringify stability check skips already-normalized
 *      rows);
 *   3. EVERY WRITER IS GATED — createItem (the create gate), updateItem
 *      (the D4 gate + the D6 post-strip re-normalize), the restore
 *      (an OLD archive snapshot normalizes leniently — a restore is never
 *      blocked by its archive's age), the contact merge sweep (the remap
 *      keeps rows typed), setMatterParties (D4's writer);
 *   4. THE GUARD — seven lint gates now; the parties register is truthful
 *      in both directions and the narrow holds in source (no v.any() on
 *      the parties line);
 *   5. the validator accepts BOTH writer shapes — the full normalized
 *      shape and the criminal-representative strip (Round 54) — and
 *      refuses the legacy junk.
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "fs";

import { backfillMatterParties } from "../../convex/litigationParties";
import {
  normalizeLitigationParty,
  normalizeLitigationPartiesLenient,
  stableStringify,
  litigationPartyValidator,
} from "../../convex/litigationPartyContract";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, "../..");
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), "utf8");

type Row = Record<string, any>;

function makeCtx(fix: { tables?: Record<string, Row[]> } = {}) {
  const tables: Record<string, Row[]> = { matters: [], ...(fix.tables ?? {}) };
  const db: any = {
    query: (table: string) => {
      const chain: any = {
        take: async (n: number) => (tables[table] ?? []).slice(0, n),
        collect: async () => (tables[table] ?? []),
      };
      return chain;
    },
    patch: async (id: any, value: any) => {
      const hit = (tables.matters ?? []).find((r: any) => String(r._id) === String(id));
      if (hit) Object.assign(hit, value);
      return null;
    },
  };
  return { ctx: { db } as any, tables };
}

const call = (fn: any, ctx: any, args: any) => (fn as any)._handler(ctx, args);

// ─── the legacy fixtures ────────────────────────────────────────────────────

// What a pre-D4 form could store: string booleans, unknown keys, missing
// flags — the v.any() era's shape.
const LEGACY_PARTIES = [
  { id: "p1", name: "Chief Okoro", role: "Claimant", contactId: "c-1", isRepresented: "true", counselNotes: "junk the server must never store" },
  { id: "p2", name: "Eze & Co", role: "Defendant", isRepresentative: "false", capacity: "1st Defendant" },
];

// A row nobody can fix: no id, no name — dropped-and-counted, never invented.
const UNFIXABLE_PARTIES = [
  { id: "p1", name: "Chief Okoro", role: "Claimant" },
  { foo: "bar" },
  { id: "p3" },
];

describe("D6: the recipe — migrate (the lenient backfill), then narrow", () => {
  it("the lenient normalizer coerces legacy junk and strips unknown keys", () => {
    const res = normalizeLitigationPartiesLenient(LEGACY_PARTIES);
    expect(res.dropped).toBe(0);
    expect(res.parties).toEqual([
      { id: "p1", name: "Chief Okoro", contactId: "c-1", role: "Claimant", isRepresentative: false, capacity: null, isRepresented: true },
      { id: "p2", name: "Eze & Co", contactId: null, role: "Defendant", isRepresentative: false, capacity: "1st Defendant", isRepresented: false },
    ]);
  });

  it("the lenient normalizer DROPS unfixable rows and counts them — never invents", () => {
    const res = normalizeLitigationPartiesLenient(UNFIXABLE_PARTIES);
    expect(res.dropped).toBe(2);
    expect(res.parties).toHaveLength(1);
    expect(res.parties[0].id).toBe("p1");
  });

  it("the backfill migrates legacy rows: junk stripped, flags coerced, counts honest", async () => {
    const { ctx, tables } = makeCtx({
      tables: {
        matters: [
          { _id: "m-1", id: "m-1", firmId: "f1", title: "Legacy A", parties: LEGACY_PARTIES },
          { _id: "m-2", id: "m-2", firmId: "f1", title: "No parties row" },
          { _id: "m-3", id: "m-3", firmId: "f1", title: "Unfixable", parties: UNFIXABLE_PARTIES },
        ],
      },
    });
    const res = await call(backfillMatterParties, ctx, {});
    expect(res.scanned).toBe(3);
    expect(res.withParties).toBe(2);
    expect(res.migrated).toBe(2);
    expect(res.droppedRows).toBe(1);
    // the migrated row is the TYPED shape
    expect(tables.matters[0].parties[0]).toEqual({
      id: "p1", name: "Chief Okoro", contactId: "c-1", role: "Claimant",
      isRepresentative: false, capacity: null, isRepresented: true,
    });
    // the dropped rows left the unfixable matter's parties honest (the good row survives)
    expect(tables.matters[2].parties).toHaveLength(1);
    expect(res.complete).toBe(true);
  });

  it("THE BACKFILL IS IDEMPOTENT — the second run migrates zero", async () => {
    const { ctx, tables } = makeCtx({
      tables: {
        matters: [{ _id: "m-1", id: "m-1", firmId: "f1", title: "Legacy", parties: LEGACY_PARTIES }],
      },
    });
    const first = await call(backfillMatterParties, ctx, {});
    expect(first.migrated).toBe(1);
    const second = await call(backfillMatterParties, ctx, {});
    expect(second.migrated).toBe(0);
    expect(second.scanned).toBe(1);
    expect(second.withParties).toBe(1);
    // and the row is untouched by the second pass
    expect(stableStringify(tables.matters[0].parties)).toBe(stableStringify(normalizeLitigationPartiesLenient(LEGACY_PARTIES).parties));
  });

  it("stableStringify is key-order-insensitive — the idempotency instrument", () => {
    expect(stableStringify({ a: 1, b: 2 })).toBe(stableStringify({ b: 2, a: 1 }));
    expect(stableStringify([{ x: 1, y: [2, { z: 3, a: 4 }] }])).toBe(stableStringify([{ y: [2, { a: 4, z: 3 }], x: 1 }]));
    expect(stableStringify({ a: 1 })).not.toBe(stableStringify({ a: 2 }));
  });
});

describe("D6: the narrow — the schema refuses untyped parties", () => {
  // The Convex validator object's declared shape (id/fields/kind are the
  // runtime's own structure — pinned here so a silent widening cannot land).
  const fields = (litigationPartyValidator as any).fields;

  /** Does `row` satisfy the declared validator fields? (The narrow's
   *  semantics, checked structurally — the runtime validates the same way.
   *  v.optional() marks the field with isOptional: "optional" on the inner
   *  validator, not a wrapper kind.) */
  function shapeOk(row: Record<string, unknown>): boolean {
    for (const [key, spec0] of Object.entries(fields) as Array<[string, any]>) {
      const spec = spec0;
      if (spec.isOptional === "optional" && row[key] === undefined) continue;
      const value = row[key];
      if (spec.kind === "string" && typeof value !== "string") return false;
      if (spec.kind === "boolean" && typeof value !== "boolean") return false;
      if (spec.kind === "union") {
        const members = spec.members.map((m: any) => m.kind);
        if (typeof value === "string" && !members.includes("string")) return false;
        if (value === null && !members.includes("null")) return false;
        if (value !== null && typeof value !== "string") return false;
      }
    }
    // no key outside the contract
    return Object.keys(row).every((k) => k in fields);
  }

  it("the validator declares the typed LitigationParty shape (the narrow's contract)", () => {
    expect(fields.id.kind).toBe("string");
    expect(fields.name.kind).toBe("string");
    expect(fields.role.kind).toBe("string");
    expect(fields.contactId.kind).toBe("union"); // string | null
    expect(fields.capacity.kind).toBe("union"); // string | null
    expect(fields.isRepresentative.kind).toBe("boolean");
    expect(fields.isRepresentative.isOptional).toBe("optional");
    expect(fields.isRepresented.kind).toBe("boolean");
    expect(fields.isRepresented.isOptional).toBe("optional");
    // no field carries v.any()
    for (const spec of Object.values(fields) as Array<any>) {
      expect(spec.kind).not.toBe("any");
    }
  });

  it("the validator accepts BOTH writer shapes: the full normalized row and the gated strip", () => {
    // the full normalized shape (normalizeLitigationParty's output)
    const full = {
      id: "p1", name: "Chief Okoro", contactId: "c-1", role: "Claimant",
      isRepresentative: false, capacity: null, isRepresented: true,
    };
    expect(shapeOk(full)).toBe(true);
    // the criminal strip's RAW output (Round 54 drops the two keys) never
    // reaches storage — the D6 gate re-normalizes it first; the GATED shape
    // (capacity re-present as null) is what the schema believes
    const strippedRaw = { id: "p2", name: "State", contactId: null, role: "Respondent", isRepresented: false };
    expect(shapeOk(strippedRaw)).toBe(false); // the narrow refuses the raw strip
    const gated = normalizeLitigationPartiesLenient([strippedRaw]).parties[0];
    expect(shapeOk(gated as unknown as Record<string, unknown>)).toBe(true);
  });

  it("the validator REFUSES the legacy junk the narrow exists to stop", () => {
    // string booleans
    expect(shapeOk({ id: "p1", name: "X", contactId: null, role: "Claimant", isRepresented: "true" })).toBe(false);
    // missing id / name
    expect(shapeOk({ name: "No id" })).toBe(false);
    expect(shapeOk({ id: "p1" })).toBe(false);
    // unknown keys (the v.any() era's junk)
    expect(shapeOk({ id: "p1", name: "X", role: "Claimant", counselNotes: "junk" })).toBe(false);
  });

  it("the narrow HOLDS in source: the parties line carries the typed validator, no v.any()", () => {
    const schema = read("convex/schema.ts");
    expect(schema).toContain("parties: v.optional(v.array(litigationPartyValidator))");
    const line = schema.split("\n").find((l) => l.includes("parties: v.optional"))!;
    expect(line).not.toContain("v.any()");
  });
});

describe("D6: every writer is gated — no path bypasses the typed contract", () => {
  it("the create gate (createItem) normalizes parties on matter creation", () => {
    const src = read("convex/myFunctions.ts");
    expect(src).toContain("const partiesCheck = normalizeLitigationParties(sanitizedData.parties);");
    expect(src).toContain("sanitizedData.parties = partiesCheck.parties;");
  });

  it("the update gate (updateItem) re-normalizes after the criminal strip", () => {
    const src = read("convex/myFunctions.ts");
    expect(src).toContain("const partiesCheck = normalizeLitigationParties(patchData.parties);");
    // the strip still exists (Round 54's criminal discipline, now typed-safe)
    expect(src).toContain("stripCriminalRepresentativeFields(parties)");
  });

  it("the restore gate normalizes OLD archive snapshots leniently — a restore is never blocked", () => {
    const src = read("convex/matterLifecycle.ts");
    expect(src).toContain("normalizeLitigationPartiesLenient((snapshot as any).parties)");
    expect(src).toContain("A restore is never blocked by");
  });

  it("the merge sweep keeps parties typed through the contactId remap", () => {
    const src = read("convex/contactIntegrity.ts");
    expect(src).toContain("normalizeLitigationPartiesLenient(parties)");
    expect(src).toContain("parties: typed.parties");
  });

  it("the D4 writer (setMatterParties) validates strictly — unchanged by the narrow", () => {
    const src = read("convex/litigationParties.ts");
    expect(src).toContain("const check = normalizeLitigationParties(args.parties);");
    expect(src).toContain("if (!check.ok)");
  });
});

describe("D6: the guard — the seventh lint gate", () => {
  it("runs GREEN from a clean invocation (the register is truthful)", () => {
    const out = execFileSync("node", ["scripts/checkPartiesWriters.mjs"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(out).toContain("partiesWriters: narrow guard green");
    // 16 since the agent-system build; 17 since VEGA Chunk 1 (2026-12-20):
    // courtOrderExtraction joined the register as unrelated PROSE — the word
    // 'parties' appears only in the verbatim-extraction instruction (the
    // order's own parties must be copied exactly); the module writes nothing.
    // WP10 (2026-12-25): the demo provisioning seeder joined the register
    // (unrelated-prose disposition) — the count moved 17 → 18.
    expect(out).toContain("18 convex files");
  });

  // Offline-First Part D3 (2027-01-02): the lint chain gained a NINTH gate (the
  // mutation coverage matrix — no unclassified write site). The meaning of this
  // pin is unchanged: the writer guard runs inside `npm run lint`, in order.
  it("npm run lint wires it after checkFeeWriters (CI-enforced — the chain is EIGHT)", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts.lint).toBe(
      "eslint . && node scripts/check-ui-primitives.mjs && node scripts/checkMatterVisibilityAllowlist.mjs && node scripts/checkProceedingsWriters.mjs && node scripts/checkCourtOrderWriters.mjs && node scripts/checkApplicationWriters.mjs && node scripts/checkFeeWriters.mjs && node scripts/checkPartiesWriters.mjs && node scripts/checkConvexFallbacks.mjs && python3 scripts/offline_audit.py --fail-unclassified --json > /dev/null"
    );
  });

  it("the register carries the four gated writers + the validator home + the narrow", () => {
    const allowlist = JSON.parse(read("convex/partiesWriters.allowlist.json"));
    for (const key of ["schema", "litigationPartyContract", "litigationParties", "myFunctions", "matterLifecycle", "contactIntegrity"]) {
      expect(Object.keys(allowlist.convex)).toContain(key);
    }
    // the reader/prose dispositions are honest
    expect(allowlist.convex.conflictCheck).toContain("read");
    expect(allowlist.convex.legalCorpus).toContain("unrelated");
  });

  it("the recipe is documented for the remaining debt (the audit's D6 verdict)", () => {
    const audit = read("docs/audit/round2-workstream-d.md");
    expect(audit).toContain("WIDEN");
    expect(audit).toContain("MIGRATE");
    expect(audit).toContain("NARROW");
    expect(audit).toContain("matters.parties");
  });
});

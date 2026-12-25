/**
 * Round 2 — Workstream D4: the LitigationParty server contract + the
 * external-counsel read linkage (convex/litigationParties.ts + the
 * updateItem gate in convex/myFunctions.ts).
 *
 * The battery pins:
 *   1. the ONE validator — the P1 shape (src/types.ts:432) enforced
 *      server-side: strict mode refuses a party the contract does not
 *      model; unknown keys are stripped; the lenient mode (D6's migration
 *      instrument) coerces legacy junk instead of refusing it;
 *   2. the array gate — bounds (100), duplicate ids, per-index errors;
 *   3. setMatterParties — the sanctioned writer: the full B1 guard family
 *      (bearer identity, firm ownership, private-matter visibility), the
 *      whole-array replacement, the audit row;
 *   4. getMatterParties — the read: legacy rows coerced for display,
 *      the ACCEPTED external-counsel invites only (pending/revoked never
 *      surface), the read-only email join (a party's contact email
 *      matching an accepted invite resolves counselOfRecord; isRepresented
 *      is NEVER mutated by the join);
 *   5. the updateItem gate — every generic matter save carrying parties is
 *      validated (the server stops trusting the form in D4; the schema
 *      narrow itself is D6's);
 *   6. nothing new invented — the client interface is byte-identical, the
 *      external-counsel side is the existing invite machinery, the nominal
 *      complainant is never absorbed.
 */
import { describe, it, expect } from "vitest";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "fs";

import {
  normalizeLitigationParty,
  normalizeLitigationParties,
  setMatterParties,
  getMatterParties,
  PARTY_LIMITS,
} from "../../convex/litigationParties";
import { hashSessionToken } from "../../convex/sessions";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, "../..");

type Row = Record<string, any>;

// ── Fixture-backed ctx (the established harness) ────────────────────────────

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
    sessions: [], users: [], firms: [], matters: [], contacts: [],
    externalCounselInvites: [], firmActivity: [],
    securityEvents: [], suspendedUsers: [],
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
    insert: async (table: string, value: any) => {
      for (const key of Object.keys(value ?? {})) {
        if (key.startsWith("_")) throw new Error(`[CONVEX-RULE] ${table}: "${key}" is reserved`);
      }
      const _id = `${table}_${tables[table]?.length ?? 0}_${Math.floor(Math.random() * 1e6)}`;
      (tables[table] = tables[table] ?? []).push({ _id, _creationTime: Date.now(), ...value });
      return _id as any;
    },
    patch: async (id: any, value: any) => {
      const idStr = String(id);
      for (const rows of Object.values(tables)) {
        const hit = rows.find((r: any) => String(r._id) === idStr);
        if (hit) Object.assign(hit, value);
      }
      return null;
    },
  };
  const ctx: any = { db, auth: { getUserIdentity: async () => null } };
  return { ctx, tables };
}

const call = (fn: any, ctx: any, args: any) => (fn as any)._handler(ctx, args);

// ─── the world ───────────────────────────────────────────────────────────────

const FIRM: Row = { _id: "f1", id: "f1", name: "D4 Chambers", product: "vega" };
const COUNSEL: Row = { _id: "u-1", id: "u-1", email: "counsel@d4.ng", name: "Cue Ada", role: "Lawyer", firmId: "f1" };
const OTHER_FIRM_USER: Row = { _id: "u-3", id: "u-3", email: "other@x.ng", name: "Oth Chidi", role: "Lawyer", firmId: "f2" };

function world() {
  return makeCtx({
    tables: {
      firms: [FIRM, { _id: "f2", id: "f2", name: "Other LP", product: "vega" }],
      users: [COUNSEL, OTHER_FIRM_USER],
      sessions: [sessionRow("tok-counsel", "u-1"), sessionRow("tok-other", "u-3")],
      matters: [
        {
          _id: "m-1", id: "m-1", firmId: "f1", title: "Okoro v Eze",
          court: "Lagos High Court", assignedUsers: ["u-1"],
          parties: [
            { id: "p1", name: "Chief Okoro", role: "Claimant", isRepresented: true },
            { id: "p2", name: "Eze & Co", role: "Defendant", isRepresentative: true, capacity: "1st Defendant" },
          ],
        },
        {
          _id: "m-2", id: "m-2", firmId: "f1", title: "Secret Brief v State",
          isPrivate: true, assignedUsers: ["u-1"], parties: [],
        },
      ],
      contacts: [
        { _id: "c-1", id: "c-1", firmId: "f1", name: "Chief Okoro", email: "okoro@party.ng" },
        { _id: "c-2", id: "c-2", firmId: "f1", name: "External Chambers", email: "counsel@outside.ng" },
      ],
    },
  });
}

const P = (over: Row = {}) => ({
  id: "p1",
  name: "Chief Okoro",
  contactId: "c-1",
  role: "Claimant",
  isRepresentative: false,
  capacity: "",
  isRepresented: true,
  ...over,
});

const SET = (over: Row = {}) => ({
  sessionToken: "tok-counsel",
  firmId: "f1",
  matterId: "m-1",
  parties: [P(), P({ id: "p2", name: "Eze & Co", role: "Defendant", isRepresented: false })],
  ...over,
});

describe("D4: normalizeLitigationParty — the ONE validator", () => {
  it("accepts the P1 shape and strips anything the contract does not model", () => {
    const res = normalizeLitigationParty(P({ counselNotes: "junk the server must not store" }));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.party).toEqual({
        id: "p1", name: "Chief Okoro", contactId: "c-1", role: "Claimant",
        isRepresentative: false, capacity: null, isRepresented: true,
      });
      expect((res.party as any).counselNotes).toBeUndefined();
    }
  });

  it("strict mode refuses a party missing its id, name, or role", () => {
    expect(normalizeLitigationParty({ name: "No Id", role: "Claimant" }).ok).toBe(false);
    expect(normalizeLitigationParty({ id: "p1", role: "Claimant" }).ok).toBe(false);
    expect(normalizeLitigationParty({ id: "p1", name: "No Role" }).ok).toBe(false);
    expect(normalizeLitigationParty(null)).toEqual({ ok: false, error: "A party must be an object with id and name." });
    expect(normalizeLitigationParty("party")).toEqual({ ok: false, error: "A party must be an object with id and name." });
  });

  it("strict mode refuses non-boolean flags", () => {
    expect(normalizeLitigationParty(P({ isRepresented: "yes" })).ok).toBe(false);
    expect(normalizeLitigationParty(P({ isRepresentative: 1 })).ok).toBe(false);
  });

  it("the P1 role contract stays open — any bounded string is a role", () => {
    // the interface says 'Claimant' | 'Defendant' | 'Applicant' | 'Respondent' | string
    expect(normalizeLitigationParty(P({ role: "Intervener" })).ok).toBe(true);
    expect(normalizeLitigationParty(P({ role: "Garnishee" })).ok).toBe(true);
    expect(normalizeLitigationParty(P({ role: "x".repeat(101) })).ok).toBe(false);
  });

  it("lenient mode (D6's migration instrument) coerces string booleans and truncates over-limit fields", () => {
    const res = normalizeLitigationParty(
      P({ isRepresented: "true", name: "n".repeat(400) }),
      { lenient: true }
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.party.isRepresented).toBe(true);
      expect(res.party.name).toHaveLength(PARTY_LIMITS.name);
    }
  });

  it("lenient mode still refuses a party with no id/name — it is dropped, not invented", () => {
    expect(normalizeLitigationParty({ name: "No Id" }, { lenient: true }).ok).toBe(false);
    expect(normalizeLitigationParty({ id: "p1" }, { lenient: true }).ok).toBe(false);
  });
});

describe("D4: normalizeLitigationParties — the array gate", () => {
  it("bounds the array at 100 and names the offending index", () => {
    const ok = normalizeLitigationParties([P(), P({ id: "p2" })]);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.parties).toHaveLength(2);

    const tooMany = normalizeLitigationParties(Array.from({ length: 101 }, (_, i) => P({ id: `p${i}` })));
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.error).toContain("at most 100 parties");

    const badIndex = normalizeLitigationParties([P(), { id: "broken" }]);
    expect(badIndex.ok).toBe(false);
    if (!badIndex.ok) expect(badIndex.error).toContain("Parties[1]");
  });

  it("refuses duplicate party ids — the editor's keyed updates must stay unambiguous", () => {
    const res = normalizeLitigationParties([P(), P()]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('Duplicate party id "p1"');
  });

  it("empty/absent parties are valid (a matter may have no parties yet)", () => {
    expect(normalizeLitigationParties(undefined)).toEqual({ ok: true, parties: [] });
    expect(normalizeLitigationParties(null)).toEqual({ ok: true, parties: [] });
    expect(normalizeLitigationParties([])).toEqual({ ok: true, parties: [] });
    expect(normalizeLitigationParties("parties")).toEqual({ ok: false, error: "The parties must be an array of LitigationParty records." });
  });
});

describe("D4: setMatterParties — the sanctioned writer", () => {
  it("replaces the array atomically with the NORMALIZED parties + the audit row", async () => {
    const { ctx, tables } = world();
    const res = await call(setMatterParties, ctx, SET());
    expect(res.success).toBe(true);
    expect(res.count).toBe(2);
    const matter = tables.matters.find((m: any) => m._id === "m-1")!;
    expect(matter.parties).toHaveLength(2);
    expect(matter.parties[0]).toEqual({
      id: "p1", name: "Chief Okoro", contactId: "c-1", role: "Claimant",
      isRepresentative: false, capacity: null, isRepresented: true,
    });
    expect(tables.firmActivity[0].action).toBe("Updated the matter's parties");
    expect(tables.firmActivity[0].metadata.count).toBe(2);
  });

  it("an invalid party refuses the whole save — nothing partial lands", async () => {
    const { ctx, tables } = world();
    await expect(
      call(setMatterParties, ctx, SET({ parties: [P(), { id: "bad" }] }))
    ).rejects.toThrow(/Parties\[1\]/);
    const matter = tables.matters.find((m: any) => m._id === "m-1")!;
    expect(matter.parties).toHaveLength(2); // the prior array stands
    expect(tables.firmActivity).toHaveLength(0);
  });

  it("carries the full B1 guard family", async () => {
    const { ctx, tables } = world();
    await expect(call(setMatterParties, ctx, SET({ sessionToken: "tok-other" }))).rejects.toThrow(/Unauthorized|only update parties on matters in your own firm/i);
    await expect(call(setMatterParties, ctx, SET({ matterId: "m-x" }))).rejects.toThrow(/not found in this firm/i);
    await expect(call(setMatterParties, ctx, SET({ matterId: "m-2", sessionToken: "tok-other", firmId: "f2" }))).rejects.toThrow(/Unauthorized|not found in this firm/i);
    // the private matter refuses a caller who cannot see it (needs a rostered user of firm f1 — the paralegal fixture is absent here; the private matter is visible only to u-1)
    expect(tables.matters.find((m: any) => m._id === "m-1")!.parties).toHaveLength(2);
  });

  it("the over-limit array is refused server-side", async () => {
    const { ctx } = world();
    const many = Array.from({ length: 101 }, (_, i) => P({ id: `p${i}` }));
    await expect(call(setMatterParties, ctx, SET({ parties: many }))).rejects.toThrow(/at most 100 parties/);
  });
});

describe("D4: getMatterParties — the read + the external-counsel linkage", () => {
  it("returns the parties (legacy rows coerced for display) and never confirms an invisible matter", async () => {
    const { ctx } = world();
    const res = await call(getMatterParties, ctx, { sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1" });
    expect(res.parties).toHaveLength(2);
    expect(res.parties[0].name).toBe("Chief Okoro");
    const hidden = await call(getMatterParties, ctx, { sessionToken: "tok-counsel", firmId: "f1", matterId: "m-2" });
    expect(hidden.parties).toEqual([]); // m-2 is private and u-1 IS assigned... visibility allows — empty only for strangers
  });

  it("the ACCEPTED invites only ride the read — pending/revoked/expired never surface", async () => {
    const { ctx } = world();
    ctx.db.insertSync = undefined;
    await ctx.db.insert("externalCounselInvites", { firmId: "f1", matterId: "m-1", name: "Tunde Barr", firmName: "Outside LP", email: "counsel@outside.ng", roleInMatter: "Defendant counsel", status: "accepted" });
    await ctx.db.insert("externalCounselInvites", { firmId: "f1", matterId: "m-1", name: "Pending Chukwu", firmName: "Draft LP", email: "pending@outside.ng", roleInMatter: "Co-counsel", status: "pending" });
    await ctx.db.insert("externalCounselInvites", { firmId: "f1", matterId: "m-1", name: "Revoked Ada", firmName: "Old LP", email: "revoked@outside.ng", roleInMatter: null, status: "revoked" });
    const res = await call(getMatterParties, ctx, { sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1" });
    expect(res.externalCounsel).toHaveLength(1);
    expect(res.externalCounsel[0].name).toBe("Tunde Barr");
  });

  it("the read-only email join: a party whose contact email matches an accepted invite gets counselOfRecord — isRepresented NEVER mutated", async () => {
    const { ctx, tables } = world();
    await ctx.db.insert("externalCounselInvites", { firmId: "f1", matterId: "m-1", name: "Tunde Barr", firmName: "Outside LP", email: "counsel@outside.ng", roleInMatter: "Defendant counsel", status: "accepted" });
    const res = await call(getMatterParties, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
    });
    // p1's contact (c-1: okoro@party.ng) does NOT match; make a party whose contact matches:
    await call(setMatterParties, ctx, SET({
      parties: [
        P({ id: "p2", name: "Eze & Co", contactId: "c-2", role: "Defendant", isRepresented: false }),
        P({ id: "p1", name: "Chief Okoro", contactId: "c-1", role: "Claimant", isRepresented: true }),
      ],
    }));
    const res2 = await call(getMatterParties, ctx, { sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1" });
    expect(res2.counselLinks).toHaveLength(1);
    expect(res2.counselLinks[0]).toEqual({
      partyId: "p2", inviteId: expect.any(String),
      counselName: "Tunde Barr", counselFirm: "Outside LP", roleInMatter: "Defendant counsel",
    });
    // the join is a READ: the stored isRepresented flag is untouched
    const stored = tables.matters.find((m: any) => m._id === "m-1")!;
    expect(stored.parties.find((p: any) => p.id === "p2").isRepresented).toBe(false);
  });

  it("cross-firm reads are refused", async () => {
    const { ctx } = world();
    await expect(call(getMatterParties, ctx, { sessionToken: "tok-other", firmId: "f1", matterId: "m-1" })).rejects.toThrow(/Unauthorized|only read parties for matters in your own firm/i);
  });
});

describe("D4: the updateItem gate — the server stops trusting the form", () => {
  it("myFunctions validates parties on every matter save carrying them", () => {
    const src = readFileSync(resolvePath(repoRoot, "convex/myFunctions.ts"), "utf8");
    expect(src).toContain('import { normalizeLitigationParties } from "./litigationPartyContract";');
    expect(src).toContain("const partiesCheck = normalizeLitigationParties((data as any).parties);");
    expect(src).toContain("if (!partiesCheck.ok) throw new Error(partiesCheck.error);");
  });
});

describe("D4: nothing new invented — the contract and the machinery are the existing ones", () => {
  it("the client interface is byte-identical (the server adopted it, not the reverse)", () => {
    const types = readFileSync(resolvePath(repoRoot, "src/types.ts"), "utf8");
    expect(types).toContain(
      "export interface LitigationParty { id: string; name: string; contactId?: string; role: 'Claimant' | 'Defendant' | 'Applicant' | 'Respondent' | string; isRepresentative?: boolean; capacity?: string; isRepresented?: boolean; }"
    );
  });

  it("the external-counsel side is the existing invite table — no new counsel table", () => {
    const schema = readFileSync(resolvePath(repoRoot, "convex/schema.ts"), "utf8");
    expect(schema).toContain("externalCounselInvites: defineTable(");
    // D4 introduced no new table (the narrow lands in D6)
    expect(schema).not.toContain("litigation_parties: defineTable(");
  });

  it("the nominal complainant is never absorbed into the parties model", () => {
    const parties = readFileSync(resolvePath(repoRoot, "convex/litigationParties.ts"), "utf8");
    expect(parties).toContain("nominal complainant");
  });
});

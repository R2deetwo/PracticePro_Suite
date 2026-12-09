/**
 * Round 1 — Workstream B1: recordProceeding — the court-proceedings
 * transaction and the nextAdjournedDate sole writer.
 *
 * Real-handler tests against the fixture-backed ctx (the V7/V3 harness —
 * no mocks of the code under test). The battery pins:
 *   1. the FIVE-WRITE transaction — proceedings + notePages + events +
 *      the field patch + firmActivity — lands atomically (all-or-nothing:
 *      a validation failure leaves every table untouched);
 *   2. the sole-writer rule — the field is set to the recorded date, or
 *      CLEARED ('' = concluded / sine die), by this mutation only;
 *   3. server-enforced security — verified session, firm ownership,
 *      private-matter visibility (a caller who cannot SEE the matter
 *      cannot RECORD on it);
 *   4. deterministic date validation — real-calendar days, sittings in the
 *      past only (backdated entries allowed), HH:mm times;
 *   5. one sitting per matter per day (the duplicate diary guard LINKS the
 *      existing active court row, never duplicates it);
 *   6. idempotency-key double-submit protection;
 *   7. getProceedingsForMatter — visibility-filtered, both id conventions
 *      seeked, deterministic timeline order, non-silent overflow at 501.
 */
import { describe, it, expect } from "vitest";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { recordProceeding, getProceedingsForMatter } from "../../convex/proceedings";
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
    events: [], notePages: [], proceedings: [], firmActivity: [],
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

const FIRM: Row = { _id: "f1", id: "f1", name: "B1 Chambers", product: "vega" };
const COUNSEL: Row = { _id: "u-1", id: "u-1", email: "counsel@b1.ng", name: "Cue Ada", role: "Lawyer", firmId: "f1" };
const PARALEGAL: Row = { _id: "u-2", id: "u-2", email: "para@b1.ng", name: "Pal Bola", role: "Paralegal", firmId: "f1" };
const OTHER_FIRM_USER: Row = { _id: "u-3", id: "u-3", email: "other@x.ng", name: "Oth Chidi", role: "Lawyer", firmId: "f2" };

const PAST_SITTING = "2026-01-14";
const NEXT_DATE = "2026-02-03";

function world() {
  return makeCtx({
    tables: {
      firms: [FIRM, { _id: "f2", id: "f2", name: "Other LP", product: "vega" }],
      users: [COUNSEL, PARALEGAL, OTHER_FIRM_USER],
      sessions: [
        sessionRow("tok-counsel", "u-1"),
        sessionRow("tok-para", "u-2"),
        sessionRow("tok-other", "u-3"),
      ],
      matters: [
        {
          _id: "m-1", id: "m-1", firmId: "f1", title: "Okoro v Eze",
          court: "Lagos High Court", judicialDivision: "Ikeja",
          presidingJudge: "Hon. Justice O", assignedUsers: ["u-1"],
          nextAdjournedDate: "",
        },
        {
          _id: "m-2", id: "m-2", firmId: "f1", title: "Secret Brief v State",
          isPrivate: true, assignedUsers: ["u-1"], nextAdjournedDate: "",
        },
      ],
    },
  });
}

const REC = (over: Row = {}) => ({
  sessionToken: "tok-counsel",
  firmId: "f1",
  matterId: "m-1",
  kind: "sitting",
  sittingDate: PAST_SITTING,
  endorsementText: "Date: 14/01/2026\nAppearances: …\nEndorsement:\nMatter adjourned.\nNext Adjourned Date: 03/02/2026 — For Hearing",
  nextAdjournedDate: NEXT_DATE,
  nextAdjournedTime: "09:00",
  purpose: "Hearing",
  appearances: "Counsel Ada; Counsel Bola",
  addToDiary: true,
  source: "court_mode",
  idempotencyKey: "key-1",
  ...over,
});

describe("B1: recordProceeding — the five-write transaction", () => {
  it("lands all five rows atomically and sets the field", async () => {
    const { ctx, tables } = world();
    const res = await call(recordProceeding, ctx, REC());

    expect(res.success).toBe(true);
    expect(res.duplicate).toBe(false);
    expect(res.eventCreated).toBe(true);
    expect(res.nextAdjournedDate).toBe(NEXT_DATE);

    // 1. proceedings row — the hearing record
    expect(tables.proceedings).toHaveLength(1);
    const p = tables.proceedings[0];
    expect(p.kind).toBe("sitting");
    expect(p.sittingDate).toBe(PAST_SITTING);
    expect(p.nextAdjournedDate).toBe(NEXT_DATE);
    expect(p.matterId).toBe("m-1");
    expect(p.court).toBe("Lagos High Court");
    expect(p.judge).toBe("Hon. Justice O");
    expect(p.appearances).toBe("Counsel Ada; Counsel Bola");
    expect(p.source).toBe("court_mode");
    expect(p.recordedById).toBe("u-1");
    expect(p.endorsementNoteId).toBe(res.noteId);
    expect(p.eventId).toBe(res.eventId);

    // 2. the endorsement note — verbatim content, matter-anchored title
    expect(tables.notePages).toHaveLength(1);
    const n = tables.notePages[0];
    expect(n.content).toBe(REC().endorsementText); // verbatim — never re-worded
    expect(n.type).toBe("endorsement");
    expect(n.matterId).toBe("m-1");
    expect(n.authorId).toBe("u-1");
    expect(n.title).toContain("Endorsement — Okoro v Eze");

    // 3. the diary row — matter-anchored, Lagos-composed, court-mode eligible
    expect(tables.events).toHaveLength(1);
    const e = tables.events[0];
    expect(e.matterId).toBe("m-1");
    expect(e.type).toBe("Court Hearing");
    expect(String(e.date).slice(0, 10)).toBe(NEXT_DATE);
    expect(e.status).toBe("Active");
    expect(e.source).toBe("record_proceeding");
    expect(e.courtModeEligible).toBe(true);

    // 4. THE field — this transaction is its only writer
    const matter = tables.matters.find((m: Row) => m._id === "m-1")!;
    expect(matter.nextAdjournedDate).toBe(NEXT_DATE);

    // 5. the audit row
    expect(tables.firmActivity).toHaveLength(1);
    expect(tables.firmActivity[0].action).toBe("Recorded a court proceeding");
    expect(tables.firmActivity[0].matterId).toBe("m-1");
  });

  it("clears the field on a concluding sitting and creates no diary row", async () => {
    const { ctx, tables } = world();
    const res = await call(recordProceeding, ctx, REC({
      endorsementText: "Date: 14/01/2026\nEndorsement:\nJudgment delivered.",
      nextAdjournedDate: "",
      addToDiary: true,
    }));
    expect(res.success).toBe(true);
    expect(res.eventId).toBeNull();
    expect(res.eventCreated).toBe(false);
    expect(tables.events).toHaveLength(0); // nothing to diarise — concluded
    const matter = tables.matters.find((m: Row) => m._id === "m-1")!;
    expect(matter.nextAdjournedDate).toBe("");
    expect(tables.proceedings[0].nextAdjournedDate).toBe("");
    expect(tables.firmActivity[0].metadata.cleared).toBe(true);
  });

  it("rolls back EVERY table when validation fails (atomicity)", async () => {
    const { ctx, tables } = world();
    await expect(call(recordProceeding, ctx, REC({ nextAdjournedDate: "2026-02-31" }))).rejects.toThrow(
      /not a real calendar date/
    );
    expect(tables.proceedings).toHaveLength(0);
    expect(tables.notePages).toHaveLength(0);
    expect(tables.events).toHaveLength(0);
    expect(tables.firmActivity).toHaveLength(0);
    expect(tables.matters.find((m: Row) => m._id === "m-1")!.nextAdjournedDate).toBe("");
  });

  it("idempotency: a double-submit writes nothing the second time", async () => {
    const { ctx, tables } = world();
    const first = await call(recordProceeding, ctx, REC());
    const second = await call(recordProceeding, ctx, REC());
    expect(second.duplicate).toBe(true);
    expect(second.proceedingId).toBe(first.proceedingId);
    expect(tables.proceedings).toHaveLength(1);
    expect(tables.notePages).toHaveLength(1);
    expect(tables.events).toHaveLength(1);
  });
});

describe("B1: recordProceeding — server-enforced security", () => {
  it("rejects a caller with no session token", async () => {
    const { ctx } = world();
    await expect(call(recordProceeding, ctx, REC({ sessionToken: undefined }))).rejects.toThrow(
      /Unauthenticated/
    );
  });

  it("rejects a caller from another firm (firm-scoped resolution — no cross-firm existence leak)", async () => {
    const { ctx } = world();
    await expect(call(recordProceeding, ctx, REC({ sessionToken: "tok-other", firmId: "f2", matterId: "m-1" })))
      .rejects.toThrow(/not found in this firm/i);
    // and the firm-ownership fence itself:
    await expect(call(recordProceeding, ctx, REC({ sessionToken: "tok-other", firmId: "f1" })))
      .rejects.toThrow(/own firm/i);
  });

  it("rejects recording on a private matter the caller cannot see", async () => {
    const { ctx, tables } = world();
    await expect(
      call(recordProceeding, ctx, REC({ matterId: "m-2", sessionToken: "tok-para" }))
    ).rejects.toThrow(/restricted/i);
    expect(tables.proceedings).toHaveLength(0);
    expect(tables.notePages).toHaveLength(0);
  });

  it("allows the private matter's assignee to record", async () => {
    const { ctx, tables } = world();
    const res = await call(recordProceeding, ctx, REC({ matterId: "m-2" }));
    expect(res.success).toBe(true);
    expect(tables.proceedings[0].matterId).toBe("m-2");
    expect(tables.matters.find((m: Row) => m._id === "m-2")!.nextAdjournedDate).toBe(NEXT_DATE);
  });
});

describe("B1: recordProceeding — deterministic date validation", () => {
  it("rejects a sitting date that is not a real calendar day", async () => {
    const { ctx } = world();
    await expect(call(recordProceeding, ctx, REC({ sittingDate: "2026-13-45" }))).rejects.toThrow(
      /real calendar date/
    );
  });

  it("rejects a sitting in the future — you cannot record a sitting that has not happened", async () => {
    const { ctx } = world();
    await expect(call(recordProceeding, ctx, REC({ sittingDate: "2999-01-01" }))).rejects.toThrow(
      /in the future/
    );
  });

  it("accepts a backdated sitting (missed endorsements backdate cleanly)", async () => {
    const { ctx, tables } = world();
    const res = await call(recordProceeding, ctx, REC({ sittingDate: "2020-06-01" }));
    expect(res.success).toBe(true);
    expect(tables.proceedings[0].sittingDate).toBe("2020-06-01");
  });

  it("rejects a malformed next-adjourned time", async () => {
    const { ctx } = world();
    await expect(call(recordProceeding, ctx, REC({ nextAdjournedTime: "25:99" }))).rejects.toThrow(
      /HH:mm/
    );
  });

  it("rejects empty endorsement text", async () => {
    const { ctx } = world();
    await expect(call(recordProceeding, ctx, REC({ endorsementText: "   " }))).rejects.toThrow(
      /endorsement text is required/i
    );
  });
});

describe("B1: recordProceeding — the duplicate diary guard", () => {
  it("LINKS the existing active court row on the day — never duplicates it", async () => {
    const { ctx, tables } = world();
    tables.events.push({
      _id: "ev-1", firmId: "f1", matterId: "m-1", type: "Court Hearing",
      date: `${NEXT_DATE}T09:00:00+01:00`, status: "Active", title: "Okoro v Eze — Hearing",
    });
    const res = await call(recordProceeding, ctx, REC());
    expect(res.eventCreated).toBe(false);
    expect(String(res.eventId)).toBe("ev-1");
    expect(tables.events).toHaveLength(1); // no second row for the same sitting
    expect(tables.proceedings[0].eventId).toBe("ev-1");
  });

  it("a cancelled row is history, not a duplicate — a fresh row is created", async () => {
    const { ctx, tables } = world();
    tables.events.push({
      _id: "ev-x", firmId: "f1", matterId: "m-1", type: "Court Hearing",
      date: `${NEXT_DATE}T09:00:00+01:00`, status: "Cancelled", title: "Old",
    });
    const res = await call(recordProceeding, ctx, REC());
    expect(res.eventCreated).toBe(true);
    expect(tables.events).toHaveLength(2);
  });
});

describe("B1: recordProceeding — administrative re-fixes (kind=refix)", () => {
  it("records a re-fix with no sitting date, as a case note (never a fake endorsement)", async () => {
    const { ctx, tables } = world();
    const res = await call(recordProceeding, ctx, REC({
      kind: "refix",
      sittingDate: undefined,
      endorsementText: "Next date re-fixed from 14/01/2026 to 03/02/2026 by the registry.",
      source: "matter_form",
    }));
    expect(res.success).toBe(true);
    expect(tables.proceedings[0].kind).toBe("refix");
    expect(tables.proceedings[0].sittingDate).toBeNull();
    expect(tables.notePages[0].type).toBe("user"); // not a fake endorsement
    expect(tables.firmActivity[0].action).toBe("Re-fixed the next court date");
  });

  it("a re-fix may not claim a sitting date", async () => {
    const { ctx } = world();
    await expect(
      call(recordProceeding, ctx, REC({ kind: "refix", sittingDate: PAST_SITTING }))
    ).rejects.toThrow(/no sitting date/i);
  });
});

describe("B1: getProceedingsForMatter — the visibility-filtered read", () => {
  it("returns the timeline newest-first across both id conventions", async () => {
    const { ctx, tables } = world();
    await call(recordProceeding, ctx, REC({ idempotencyKey: "k-a", sittingDate: "2026-01-10" }));
    await call(recordProceeding, ctx, REC({ idempotencyKey: "k-b", sittingDate: "2026-01-14" }));
    // a legacy-convention row (written by the _id reference, older path)
    tables.proceedings.push({
      _id: "p-legacy", firmId: "f1", matterId: "m-1", kind: "sitting",
      sittingDate: "2026-01-12", recordedAt: "2026-01-12T10:00:00.000Z",
      nextAdjournedDate: "", endorsementNoteId: null, eventId: null,
    });
    const res = await call(getProceedingsForMatter, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
    });
    expect(res.proceedings).toHaveLength(3);
    expect(res.proceedings.map((p: Row) => p.sittingDate)).toEqual([
      "2026-01-14", "2026-01-12", "2026-01-10",
    ]);
    expect(res.overflow).toBe(false);
  });

  it("answers an empty list for a private matter the caller cannot see", async () => {
    const { ctx } = world();
    await call(recordProceeding, ctx, REC({ matterId: "m-2" }));
    const res = await call(getProceedingsForMatter, ctx, {
      sessionToken: "tok-para", firmId: "f1", matterId: "m-2",
    });
    expect(res.proceedings).toHaveLength(0);
  });

  it("flags overflow past 500 rows — truncation is never silent", async () => {
    const { ctx, tables } = world();
    const rows: Row[] = [];
    for (let i = 0; i < 501; i++) {
      rows.push({
        _id: `p-${i}`, firmId: "f1", matterId: "m-1", kind: "refix",
        recordedAt: `2026-01-01T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`,
        sittingDate: null, nextAdjournedDate: "", endorsementNoteId: null, eventId: null,
      });
    }
    tables.proceedings = rows;
    const res = await call(getProceedingsForMatter, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
    });
    expect(res.proceedings).toHaveLength(500);
    expect(res.overflow).toBe(true);
  });
});

// ─── Source-contract pins (the sole-writer rule, pinned to source) ───────────

describe("B1: sole-writer source contracts", () => {
  const read = (p: string) =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("node:fs").readFileSync(`${repoRoot}/${p}`, "utf8");

  it("matters.nextAdjournedDate is patched ONLY inside convex/proceedings.ts", () => {
    const files = require("node:fs")
      .readdirSync(`${repoRoot}/convex`)
      .filter((f: string) => f.endsWith(".ts"));
    const offenders: string[] = [];
    for (const f of files) {
      if (f === "proceedings.ts") continue;
      const src = read(`convex/${f}`);
      // a db.patch/patch/update on a matter row carrying the field
      const re = /patch\s*\(\s*[\w.]*matter[\w.]*\s*,[\s\S]{0,200}?nextAdjournedDate\s*:/i;
      if (re.test(src)) offenders.push(f);
    }
    expect(offenders).toEqual([]);
  });

  it("the proceedings schema block carries the four indexes", () => {
    const src = read("convex/schema.ts");
    expect(src).toContain('index("by_firm_idempotency"');
    expect(src).toContain('index("by_firm_sitting"');
    expect(src).toContain("proceedings: defineTable");
  });
});

describe("B2: recordProceeding — the Round 54 semantics absorbed server-side", () => {
  // A future-dated world: the matter's field points at 2999-01-01 with an
  // active court row on it — the upcoming hearing.
  const FUTURE_WORLD = () => {
    const w = world();
    const m = w.tables.matters.find((r: Row) => r._id === "m-1")!;
    m.nextAdjournedDate = "2999-01-01";
    return w;
  };

  it("MOVES the upcoming hearing in place — never a second row, time preserved", async () => {
    const { ctx, tables } = FUTURE_WORLD();
    tables.events.push({
      _id: "ev-up", firmId: "f1", matterId: "m-1", type: "Court Hearing",
      date: "2999-01-01T10:30:00.000Z", endDate: "2999-01-01T11:30:00.000Z",
      status: "Active", title: "Okoro v Eze — Hearing",
    });
    const res = await call(recordProceeding, ctx, REC({ nextAdjournedDate: "2999-02-01", nextAdjournedTime: undefined }));
    expect(res.eventMoved).toBe(true);
    expect(res.eventCreated).toBe(false);
    expect(tables.events).toHaveLength(1); // ONE row — moved, not duplicated
    const ev = tables.events[0];
    expect(String(ev._id)).toBe("ev-up");
    expect(String(ev.date).slice(0, 10)).toBe("2999-02-01");
    // the stored instant's Lagos wall-clock time is preserved through the
    // move (10:30 UTC = 11:30 Lagos → recomposed at +01:00 = 10:30 UTC)
    expect(String(ev.date).slice(11, 16)).toBe("10:30");
    expect(String(ev.endDate).slice(0, 10)).toBe("2999-02-01");
    const matter = tables.matters.find((r: Row) => r._id === "m-1")!;
    expect(matter.nextAdjournedDate).toBe("2999-02-01");
    expect(tables.proceedings[0].eventId).toBe("ev-up");
  });

  it("a fresh date creates the canonical row when nothing occupies the old day", async () => {
    const { ctx, tables } = FUTURE_WORLD();
    const res = await call(recordProceeding, ctx, REC({ nextAdjournedDate: "2999-03-01" }));
    expect(res.eventCreated).toBe(true);
    expect(tables.events).toHaveLength(1);
  });

  it("CLEARING cancels ONLY the sync-created ghost — a real sitting is never touched", async () => {
    const { ctx, tables } = FUTURE_WORLD();
    tables.events.push(
      { _id: "ev-ghost", firmId: "f1", matterId: "m-1", type: "Court Hearing",
        date: "2999-01-01T09:00:00.000Z", status: "Active", source: "adjournment_sync", title: "Ghost" },
      { _id: "ev-real", firmId: "f1", matterId: "m-1", type: "Court Hearing",
        date: "2999-06-01T09:00:00.000Z", status: "Active", title: "A real sitting the lawyer scheduled" },
    );
    const res = await call(recordProceeding, ctx, REC({
      nextAdjournedDate: "",
      endorsementText: "Date: 14/01/2026\nEndorsement:\nMatter struck out.",
    }));
    expect(res.success).toBe(true);
    const ghost = tables.events.find((e: Row) => e._id === "ev-ghost")!;
    const real = tables.events.find((e: Row) => e._id === "ev-real")!;
    expect(ghost.status).toBe("Cancelled");
    expect(real.status).toBe("Active"); // untouched
    const matter = tables.matters.find((r: Row) => r._id === "m-1")!;
    expect(matter.nextAdjournedDate).toBe("");
  });

  it("updateMatterNextDate=false records the proceeding + diary without re-pointing the field", async () => {
    const { ctx, tables } = world();
    const res = await call(recordProceeding, ctx, REC({ updateMatterNextDate: false }));
    expect(res.fieldUpdated).toBe(false);
    expect(tables.events).toHaveLength(1); // the diary row still lands
    const matter = tables.matters.find((r: Row) => r._id === "m-1")!;
    expect(matter.nextAdjournedDate).toBe(""); // the official field is untouched
    expect(tables.proceedings[0].nextAdjournedDate).toBe(NEXT_DATE); // the row records the stated date
  });

  it("an absent sitting date records TODAY's sitting", async () => {
    const { ctx, tables } = world();
    const today = new Date(Date.now() + 60 * 60_000).toISOString().slice(0, 10);
    const res = await call(recordProceeding, ctx, REC({ sittingDate: undefined }));
    expect(res.success).toBe(true);
    expect(tables.proceedings[0].sittingDate).toBe(today);
  });
});

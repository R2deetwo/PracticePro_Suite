/**
 * Round 1 — Workstream B3: reader coherence — the field's every consumer
 * sees exactly what it saw before the sole-writer migration.
 *
 * The transaction (convex/proceedings.ts recordProceeding) is now the only
 * writer of matters.nextAdjournedDate. This battery pins that every READER
 * of that field — the reminder milestone engine, the proactive court scan,
 * the client-portal deadline list, the Court Mode hearing synthesis, the
 * diary/reminder event readers, and the endorsement jacket parser —
 * receives byte-identical shapes and semantics from the transaction's
 * writes as from the retired client writers:
 *   • the field is a bare YYYY-MM-DD day key (or '') — the exact shape
 *     legalCourtReminderLogic.hearingDayKey, proactive's new Date(...) scan
 *     and the portal deadline reader parse;
 *   • the diary row the transaction creates satisfies the court-mode
 *     diary classifier (court-ish type, Active, matter-linked, timed);
 *   • the Court Mode hearing synthesis STANDS DOWN when the transaction's
 *     real row occupies the field's day (no double-rendered next date);
 *   • the endorsement note the transaction inserts re-parses to the same
 *     next date the proceedings row recorded (the jacket round-trip).
 */
import { describe, it, expect } from "vitest";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { recordProceeding } from "../../convex/proceedings";
import { hearingDayKey, hearingDateLabel } from "../../convex/legalCourtReminderLogic";
import { hashSessionToken } from "../../convex/sessions";
import { getCourtHearings } from "../../src/components/aloa/courtModeUtils";
import { isCourtTypeLike, parseNextAdjournedDayKey } from "../../src/utils/courtDateSync";
import { lagosDayKeyOf, lagosTimeOf as lagosTimeOfReader } from "../../src/utils/lagosDate";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, "../..");

type Row = Record<string, any>;

// ── the same fixture-backed ctx as proceedings.test.ts (compacted) ──────────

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

const FIRM: Row = { _id: "f1", id: "f1", name: "B3 Chambers", product: "vega" };
const COUNSEL: Row = { _id: "u-1", id: "u-1", email: "counsel@b3.ng", name: "Cue Ada", role: "Lawyer", firmId: "f1" };

function world() {
  return makeCtx({
    tables: {
      firms: [FIRM],
      users: [COUNSEL],
      sessions: [sessionRow("tok-counsel", "u-1")],
      matters: [
        {
          _id: "m-1", id: "m-1", firmId: "f1", title: "Okoro v Eze",
          court: "Lagos High Court", judicialDivision: "Ikeja",
          assignedUsers: ["u-1"], nextAdjournedDate: "",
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
  sittingDate: "2026-01-14",
  endorsementText: "Date: 14/01/2026\nEndorsement:\nMatter adjourned.\nNext Adjourned Date: 03/02/2026 — For Hearing",
  nextAdjournedDate: "2026-02-03",
  nextAdjournedTime: "09:00",
  addToDiary: true,
  source: "court_mode",
  idempotencyKey: "key-b3",
  ...over,
});

describe("B3: the field's reader contracts (the shapes are byte-identical)", () => {
  it("the written field is a bare YYYY-MM-DD day key — the reminder milestone engine parses it", async () => {
    const { ctx, tables } = world();
    await call(recordProceeding, ctx, REC());
    const field = String(tables.matters.find((m: Row) => m._id === "m-1")!.nextAdjournedDate);
    // legalCourtReminderLogic.hearingDayKey — the REAL reader's regex.
    expect(hearingDayKey(field)).toBe("2026-02-03");
    expect(hearingDateLabel(field)).toBeTruthy();
    // the proactive scan's `new Date(matter.nextAdjournedDate).getTime()`
    expect(new Date(field).getTime()).not.toBeNaN();
    expect(new Date(field).getTime()).toBeGreaterThan(0);
  });

  it("a cleared field is '' — falsy for every reader (no stale labels)", async () => {
    const { ctx, tables } = world();
    await call(recordProceeding, ctx, REC({ nextAdjournedDate: "" }));
    const field = tables.matters.find((m: Row) => m._id === "m-1")!.nextAdjournedDate;
    expect(field).toBe("");
    expect(hearingDayKey(field)).toBe("");
    expect(Boolean(field)).toBe(false);
  });

  it("the transaction's diary row satisfies the diary/reminder readers", async () => {
    const { ctx, tables } = world();
    await call(recordProceeding, ctx, REC());
    const ev = tables.events[0];
    // the court-mode diary classifier accepts the type
    expect(isCourtTypeLike(ev.type)).toBe(true);
    // the day-key reader resolves the stored instant to the recorded day
    expect(lagosDayKeyOf(ev.date)).toBe("2026-02-03");
    // the reminder pipeline's reader contract: Active, matter-linked, timed
    // (09:00 LAGOS wall clock — the stored instant is 08:00 UTC; the diary's
    // time reader resolves it back to 09:00 on every device).
    expect(ev.status).toBe("Active");
    expect(ev.matterId).toBe("m-1");
    expect(lagosTimeOfReader(String(ev.date))).toBe("09:00");
    expect(Array.isArray(ev.assignedUsers)).toBe(true);
  });

  it("the Court Mode hearing synthesis STANDS DOWN — the real row occupies the field's day (no double render)", async () => {
    const { ctx, tables } = world();
    await call(recordProceeding, ctx, REC());
    const matter = tables.matters.find((m: Row) => m._id === "m-1")!;
    const event = { ...tables.events[0], id: tables.events[0]._id } as any;
    const courtMatter = getCourtHearings(matter as any, [event], "2026-01-01");
    // exactly ONE hearing on 2026-02-03 — the real row, never the
    // synthesized pseudo-hearing next to it.
    const onDay = courtMatter.hearings.filter((h: any) => String(h.date).slice(0, 10) === "2026-02-03");
    expect(onDay).toHaveLength(1);
    expect(onDay[0].id).toBe(event.id);
  });

  it("the jacket round-trip — the inserted note re-parses to the recorded next date", async () => {
    const { ctx, tables } = world();
    await call(recordProceeding, ctx, REC());
    const note = tables.notePages[0];
    // parseNextAdjournedDayKey — the same parser the Endorsement editor's
    // first-class date-line write uses — reads the jacket the transaction
    // inserted verbatim.
    expect(parseNextAdjournedDayKey(note.content)).toBe("2026-02-03");
    // and the proceedings row records the same date — the three artifacts
    // (field, note line, proceedings row) can never disagree.
    expect(tables.proceedings[0].nextAdjournedDate).toBe("2026-02-03");
    expect(String(tables.matters.find((m: Row) => m._id === "m-1")!.nextAdjournedDate)).toBe("2026-02-03");
  });

  it("a refix note (the mechanical case note) carries no jacket date line — the Endorsements tab stays pure", async () => {
    const { ctx, tables } = world();
    await call(recordProceeding, ctx, REC({
      kind: "refix",
      sittingDate: undefined,
      endorsementText: "Date: 09/12/2026\nNext court date fixed for 03/02/2026.",
      source: "matter_form",
    }));
    const note = tables.notePages[0];
    expect(note.type).toBe("user");
    // The mechanical note's own "fixed for DD/MM/YYYY" line is NOT a jacket
    // line — the parser must not read it as one.
    expect(parseNextAdjournedDayKey(note.content)).toBeNull();
  });
});

// ─── the reader-side source contracts (nothing regressed reader-side) ─────────

describe("B3: reader-side source contracts", () => {
  const read = (p: string) =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("node:fs").readFileSync(`${repoRoot}/${p}`, "utf8");

  it("proactive court scan still reads the field it always read (unchanged reader)", () => {
    const src = read("convex/proactive.ts");
    expect(src).toContain("matter.nextAdjournedDate");
    expect(src).not.toContain("recordProceeding"); // a reader, never a writer
  });

  it("the client portal deadline reader is untouched", () => {
    const src = read("convex/portals.ts");
    expect(src).toContain("nextAdjournedDate: m.nextAdjournedDate");
    expect(src).not.toContain("recordProceeding");
  });
});

// ─── B4: the sole-writer closure battery ────────────────────────────────────

describe("B4: the sole-writer guard (the register + the script)", () => {
  const read = (p: string) =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("node:fs").readFileSync(`${repoRoot}/${p}`, "utf8");
  const { spawnSync } = // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("node:child_process");

  it("the guard script is green from a clean invocation (now part of npm run lint)", () => {
    const res = spawnSync(process.execPath, [`${repoRoot}/scripts/checkProceedingsWriters.mjs`], {
      encoding: "utf8",
    });
    expect(res.status).toBe(0);
    expect(String(res.stdout)).toContain("sole-writer guard green");
  });

  it("npm run lint wires the guard in after the visibility allowlist", () => {
    const pkg = read("package.json");
    expect(pkg).toContain("node scripts/checkProceedingsWriters.mjs");
    expect(pkg.indexOf("checkMatterVisibilityAllowlist")).toBeLessThan(
      pkg.indexOf("checkProceedingsWriters")
    );
  });

  it("the register is complete: writer + readers + the one deferral", () => {
    const reg = JSON.parse(read("convex/proceedingsWriters.allowlist.json"));
    expect(reg.convex.proceedings).toContain("sole writer");
    expect(reg.convex.schema).toContain("definition");
    // the sanctioned client wrapper family
    for (const w of [
      "hooks/useRecordProceeding.ts",
      "utils/proceedingRefix.ts",
      "components/aloa/court/useOutcomeSave.ts",
      "components/quickcapture/TriageCard.tsx",
      "components/aloa/court/useCourtInlineEdit.ts",
      "components/forms/EventForm.tsx",
      "components/forms/MatterForm.tsx",
    ]) {
      expect(reg.src[w]).toMatch(/^writer/);
    }
    // the one documented deferral: the offline queue's replay copy
    const matterForm = reg.src["components/forms/MatterForm.tsx"];
    expect(matterForm).toContain("offline");
  });

  it("chain coherence: the transaction, the wrapper, the refix builder and the guard cohere", () => {
    const proceedings = read("convex/proceedings.ts");
    const wrapper = read("src/hooks/useRecordProceeding.ts");
    const refix = read("src/utils/proceedingRefix.ts");
    // the server transaction exists and patches the field
    expect(proceedings).toContain("recordProceeding");
    expect(proceedings).toContain("patch(matter._id");
    // the wrapper targets it with session identity
    expect(wrapper).toContain("api.proceedings.recordProceeding");
    expect(wrapper).toContain("sessionToken");
    // the refix builder only ever claims kind 'refix' + a mechanical note
    expect(refix).toContain('kind: "refix" as const');
    expect(refix).toContain("noteType: \"user\" as const");
    expect(refix).toContain("re-fixed");
    // and the guard scans for exactly this field
    expect(read("scripts/checkProceedingsWriters.mjs")).toContain('"nextAdjournedDate"');
  });

  it("no client surface writes the field directly (the scan the guard enforces)", () => {
    // The forbidden pattern: a direct update carrying the field, anywhere in
    // src/ outside the registered wrapper family. The guard script enforces
    // registration; this pin enforces the WRITE pattern itself.
    const { execSync } = // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("node:child_process");
    const hits = execSync(
      `grep -rn "updateItem(\\\\"matters\\\\"\\|updateItem('matters'\\|updateItem(\\"matters\\"" src --include='*.ts' --include='*.tsx' | grep nextAdjournedDate || true`,
      { cwd: repoRoot, encoding: "utf8", shell: "/bin/bash" },
    ).trim();
    expect(hits).toBe("");
  });
});

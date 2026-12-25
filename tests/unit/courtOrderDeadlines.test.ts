/**
 * Round 1 — Workstream C2: the deterministic ORDER-compliance deadline
 * engine (src/legal/courtOrderDeadlines.ts) + the server recompute-verify
 * wired into recordCourtOrder (convex/courtOrders.ts).
 *
 * The battery pins:
 *   1. the day-math is the VERIFIED calculator's, reused not re-implemented
 *      — 30 calendar days from 2026-01-14 → 2026-02-13 (Friday, no
 *      rollover); 5 days (business-day range) skip the weekend; a calendar
 *      window landing on a Saturday rolls to Monday; a custom holiday
 *      rolls the last day too;
 *   2. the months path rides cprWindows' calendar-month arithmetic — 1
 *      month from 2026-01-31 is 2026-02-28 (month-length discipline) which
 *      is a Saturday → rolled to Monday 2026-03-02;
 *   3. the windowless order returns UNKNOWN + verify note — never a guess;
 *   4. shape guards: bad day keys, non-integer/zero windows, months > 120,
 *      days > 3650 all throw;
 *   5. orderDeadlineMatches — the pure half of the verify contract;
 *   6. THE RECOMPUTE-VERIFY in the transaction: a 'verbatim' deadline that
 *      disagrees with the order's own window is refused (with the computed
 *      value in the message, nothing lands); a matching one lands; a
 *      'manual' deadline is counsel's own and skips the recompute; a
 *      months window verifies too;
 *   7. the same-module pin — convex/courtOrders.ts imports
 *      computeOrderComplianceDeadline from ../src/legal/courtOrderDeadlines
 *      (the determinism rule, enforceable: no parallel arithmetic).
 */
import { describe, it, expect } from "vitest";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "fs";

import {
  computeOrderComplianceDeadline,
  orderDeadlineMatches,
  ORDER_WINDOWLESS_VERIFY_NOTE,
} from "../../src/legal/courtOrderDeadlines";
import { recordCourtOrder } from "../../convex/courtOrders";
import { hashSessionToken } from "../../convex/sessions";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, "../..");

type Row = Record<string, any>;

const compute = computeOrderComplianceDeadline;

describe("C2: the day-math — the verified calculator, reused not re-implemented", () => {
  it("30 calendar days from 2026-01-14 → 2026-02-13 (a Friday — no rollover)", () => {
    const res = compute({ madeOn: "2026-01-14", windowDays: 30, counting: "days" });
    expect(res).toMatchObject({
      status: "computed",
      deadlineDayKey: "2026-02-13",
      basis: "days",
      isBusinessDays: false,
      rolledToWorkingDay: false,
    });
  });

  it("a 5-day window counts BUSINESS days (the calculator's own threshold)", () => {
    // 2026-01-15 is a Thursday: Fri 16, Mon 19, Tue 20, Wed 21, Thu 22.
    const res = compute({ madeOn: "2026-01-15", windowDays: 5, counting: "days" });
    expect(res).toMatchObject({
      status: "computed",
      deadlineDayKey: "2026-01-22",
      basis: "days",
      isBusinessDays: true,
    });
  });

  it("a calendar window landing on a Saturday rolls to the Monday", () => {
    // 2026-01-14 + 45 days = 2026-02-28 (Saturday) → 2026-03-02 (Monday).
    const res = compute({ madeOn: "2026-01-14", windowDays: 45, counting: "days" });
    expect(res).toMatchObject({
      status: "computed",
      deadlineDayKey: "2026-03-02",
      rolledToWorkingDay: true,
    });
  });

  it("custom holidays roll the last day off (the same discipline)", () => {
    // 30 days lands on 2026-02-13; declaring it a holiday rolls to the
    // Monday 2026-02-16 (Feb 14/15 are the weekend).
    const res = compute({
      madeOn: "2026-01-14",
      windowDays: 30,
      counting: "days",
      customHolidays: ["2026-02-13"],
    });
    expect(res).toMatchObject({ status: "computed", deadlineDayKey: "2026-02-16" });
  });
});

describe("C2: the months path — cprWindows' calendar-month arithmetic", () => {
  it("1 month from 2026-01-31 → month-length discipline → 2026-02-28 (Sat) rolls to Monday", () => {
    const res = compute({ madeOn: "2026-01-31", windowDays: 1, counting: "months" });
    expect(res).toMatchObject({
      status: "computed",
      deadlineDayKey: "2026-03-02",
      basis: "months",
    });
  });

  it("3 months from 2026-11-22 → 2027-02-22 (a Monday — no rollover)", () => {
    const res = compute({ madeOn: "2026-11-22", windowDays: 3, counting: "months" });
    expect(res).toMatchObject({
      status: "computed",
      deadlineDayKey: "2027-02-22",
    });
  });
});

describe("C2: the windowless order — UNKNOWN, never a guess", () => {
  it("no window → unknown + the manual-deadline verify note", () => {
    const res = compute({ madeOn: "2026-01-14", windowDays: null, counting: null });
    expect(res).toEqual({ status: "unknown", verifyNote: ORDER_WINDOWLESS_VERIFY_NOTE });
  });

  it("a window without its counting is still unknown (the caller decides)", () => {
    const res = compute({ madeOn: "2026-01-14", windowDays: 30 });
    expect(res.status).toBe("unknown");
  });
});

describe("C2: shape guards", () => {
  it("refuses a madeOn that is not a YYYY-MM-DD day key", () => {
    expect(() => compute({ madeOn: "14/01/2026", windowDays: 30, counting: "days" })).toThrow(
      /YYYY-MM-DD/
    );
  });

  it("refuses non-integer and zero windows", () => {
    expect(() => compute({ madeOn: "2026-01-14", windowDays: 2.5, counting: "days" })).toThrow(
      /positive whole number/
    );
    expect(() => compute({ madeOn: "2026-01-14", windowDays: 0, counting: "days" })).toThrow(
      /positive whole number/
    );
  });

  it("refuses months > 120 and days > 3650", () => {
    expect(() => compute({ madeOn: "2026-01-14", windowDays: 121, counting: "months" })).toThrow(
      /120 months/
    );
    expect(() => compute({ madeOn: "2026-01-14", windowDays: 3651, counting: "days" })).toThrow(
      /3650 days/
    );
  });
});

describe("C2: orderDeadlineMatches — the pure half of the verify contract", () => {
  it("ok true on a match; ok false + the computed value on a mismatch", () => {
    expect(
      orderDeadlineMatches({
        madeOn: "2026-01-14",
        windowDays: 30,
        counting: "days",
        submittedDeadlineDayKey: "2026-02-13",
      })
    ).toEqual({ ok: true, computed: "2026-02-13" });

    const mismatch = orderDeadlineMatches({
      madeOn: "2026-01-14",
      windowDays: 30,
      counting: "days",
      submittedDeadlineDayKey: "2026-02-23",
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.computed).toBe("2026-02-13");
  });
});

// ── The mutation-level recompute-verify (the transaction half) ──────────────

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
    court_orders: [], court_order_events: [],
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

function world() {
  return makeCtx({
    tables: {
      firms: [{ _id: "f1", id: "f1", name: "C2 Chambers", product: "vega" }],
      users: [{ _id: "u-1", id: "u-1", email: "c@c2.ng", name: "Cue Ada", role: "Lawyer", firmId: "f1" }],
      sessions: [sessionRow("tok-counsel", "u-1")],
      matters: [
        {
          _id: "m-1", id: "m-1", firmId: "f1", title: "Okoro v Eze",
          court: "Lagos High Court", assignedUsers: ["u-1"], nextAdjournedDate: "",
        },
      ],
    },
  });
}

const ORD = (over: Row = {}) => ({
  sessionToken: "tok-counsel",
  firmId: "f1",
  matterId: "m-1",
  orderType: "Order",
  description: "Written address of the defence shall be filed and served within 30 days of today.",
  madeOn: "2026-01-14",
  complianceDeadline: "2026-02-13",
  deadlineSource: "verbatim",
  windowDays: 30,
  counting: "days",
  source: "court_mode",
  idempotencyKey: "c2-key-1",
  ...over,
});

describe("C2: the recompute-verify inside recordCourtOrder", () => {
  it("REFUSES a verbatim deadline that disagrees with the order's own window", async () => {
    const { ctx, tables } = world();
    await expect(
      call(recordCourtOrder, ctx, ORD({
        complianceDeadline: "2026-02-23", // 9 days of hand-mangled math
        idempotencyKey: "bad-1",
      }))
    ).rejects.toThrow(
      /does not match the order's own recorded window.*2026-01-14 \+ 30 days computes to 2026-02-13/s
    );
    // nothing landed — the refusal happened before any write
    expect(tables.court_orders).toHaveLength(0);
    expect(tables.court_order_events).toHaveLength(0);
  });

  it("ACCEPTS the matching verbatim deadline (the engine's own value lands)", async () => {
    const { ctx, tables } = world();
    const res = await call(recordCourtOrder, ctx, ORD({ idempotencyKey: "good-1" }));
    expect(res.success).toBe(true);
    expect(tables.court_orders[0].complianceDeadline).toBe("2026-02-13");
  });

  it("a MANUAL deadline is counsel's own — the recompute is skipped", async () => {
    const { ctx, tables } = world();
    const res = await call(recordCourtOrder, ctx, ORD({
      complianceDeadline: "2030-01-01",
      deadlineSource: "manual",
      windowDays: null,
      counting: null,
      idempotencyKey: "manual-1",
    }));
    expect(res.success).toBe(true);
    expect(tables.court_orders[0].complianceDeadline).toBe("2030-01-01");
  });

  it("a months window verifies too (Nov 22 + 3 months = Feb 22 2027)", async () => {
    const { ctx, tables } = world();
    const res = await call(recordCourtOrder, ctx, ORD({
      madeOn: "2026-11-22",
      complianceDeadline: "2027-02-22",
      windowDays: 3,
      counting: "months",
      idempotencyKey: "months-1",
    }));
    expect(res.success).toBe(true);
    expect(tables.court_orders[0].complianceDeadline).toBe("2027-02-22");

    const { ctx: c2, tables: t2 } = world();
    await expect(
      call(recordCourtOrder, c2, ORD({
        madeOn: "2026-11-22",
        complianceDeadline: "2027-02-23",
        windowDays: 3,
        counting: "months",
        idempotencyKey: "months-2",
      }))
    ).rejects.toThrow(/computes to 2027-02-22/);
    expect(t2.court_orders).toHaveLength(0);
  });

  it("refuses a months window over the 120-month ceiling", async () => {
    const { ctx } = world();
    await expect(
      call(recordCourtOrder, ctx, ORD({ windowDays: 121, counting: "months", complianceDeadline: "2126-01-01" }))
    ).rejects.toThrow(/120 months/);
  });
});

describe("C2: source contracts — no parallel arithmetic anywhere", () => {
  it("the engine imports the verified calculator (never re-implements the day-math)", () => {
    const engine = readFileSync(resolvePath(repoRoot, "src/legal/courtOrderDeadlines.ts"), "utf8");
    expect(engine).toContain(
      'import { calculateCourtDeadline } from "../utils/courtCalculator";'
    );
    expect(engine).toContain('import { addCalendarMonths } from "./cprWindows";');
    // and re-implements none of it (no while-loop day counting in the engine)
    expect(engine).not.toMatch(/while\s*\(\s*days/);
  });

  it("the Convex transaction imports THE SAME module (the same arithmetic on both sides of the wire)", () => {
    const mutation = readFileSync(resolvePath(repoRoot, "convex/courtOrders.ts"), "utf8");
    expect(mutation).toContain(
      'import { computeOrderComplianceDeadline } from "../src/legal/courtOrderDeadlines";'
    );
    expect(mutation).toContain("computeOrderComplianceDeadline({");
  });

  it("cprWindows' month arithmetic is EXPORTED for this reuse (one implementation, honest consumers)", () => {
    const cpr = readFileSync(resolvePath(repoRoot, "src/legal/cprWindows.ts"), "utf8");
    expect(cpr).toContain("export function addCalendarMonths");
  });
});

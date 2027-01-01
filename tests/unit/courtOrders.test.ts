/**
 * Round 1 — Workstream C1: court orders — the structured order record
 * with its append-only status chain.
 *
 * Real-handler tests against the fixture-backed ctx (the V7/V3 harness —
 * no mocks of the code under test). The battery pins:
 *   1. the THREE-WRITE transaction — court_orders + court_order_events
 *      (birth) + firmActivity — lands atomically (all-or-nothing: a
 *      validation failure leaves every table untouched);
 *   2. the status discipline — recordCourtOrder ONLY births 'active';
 *      updateOrderStatus is the ONLY path a status changes, with a
 *      MANDATORY reason, a typed transition table, stale-state rejection
 *      and same-status no-op refusal; history rows are appended, never
 *      mutated;
 *   3. server-enforced security — verified session, firm ownership,
 *      private-matter visibility (a caller who cannot SEE the matter
 *      cannot record on it; no cross-firm existence leak);
 *   4. deterministic date validation — real-calendar days, orders and
 *      compliance dates today-or-past (backdated entries allowed), the
 *      deadline may not precede the order's own madeOn day;
 *   5. shape contracts — description required and bounded, windowDays
 *      integer 1..3650 with its counting, deadline requires its source;
 *   6. the proceeding linkage is REAL or refused (no cross-matter, no
 *      cross-firm, no stale proceeding citations);
 *   7. idempotency-key double-submit protection;
 *   8. getOrdersForMatter — visibility-filtered, both id conventions
 *      seeked, deterministic order, non-silent overflow at 501, event
 *      chains riding with the read.
 */
import { describe, it, expect } from "vitest";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "fs";

import {
  recordCourtOrder,
  updateOrderStatus,
  getOrdersForMatter,
  COURT_ORDER_BIRTH_STATUS,
  isAllowedTransition,
} from "../../convex/courtOrders";
import { computeOrderComplianceDeadline } from "../../src/legal/courtOrderDeadlines";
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

const FIRM: Row = { _id: "f1", id: "f1", name: "C1 Chambers", product: "vega" };
const COUNSEL: Row = { _id: "u-1", id: "u-1", email: "counsel@c1.ng", name: "Cue Ada", role: "Lawyer", firmId: "f1" };
const PARALEGAL: Row = { _id: "u-2", id: "u-2", email: "para@c1.ng", name: "Pal Bola", role: "Paralegal", firmId: "f1" };
const OTHER_FIRM_USER: Row = { _id: "u-3", id: "u-3", email: "other@x.ng", name: "Oth Chidi", role: "Lawyer", firmId: "f2" };

// TIME-BOMB REPAIR (2026-12-30): these fixtures pinned January 2026 as "the recent
// past". By December 2026 those dates had drifted far enough that date validation
// failed on a DIFFERENT field first (e.g. a January return date read as past), and
// the suite failed on main with nothing having changed in the code under test.
// The baseline is now derived from TODAY so every assertion keeps its meaning.
const iso = (offsetDays: number): string => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offsetDays); return d.toISOString().slice(0, 10); };
const PAST_SITTING = iso(-5); // the order was made five days ago
// The deadline must be the verified calculator's own output for that sitting
// (+30 days with the weekend/public-holiday rollover) — the server recomputes and
// rejects a deadline that does not match (the old fixture hard-coded a pair whose
// day-of-week alignment held only for its original dates).
const DEADLINE_ROW = computeOrderComplianceDeadline({ madeOn: PAST_SITTING, windowDays: 30, counting: "days" });
const DEADLINE = (DEADLINE_ROW as any).deadlineDayKey as string;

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
        // Public matter with a wider roster — the paralegal CAN see it.
        {
          _id: "m-3", id: "m-3", firmId: "f1", title: "Ariyo v Bank",
          isPrivate: false, assignedUsers: ["u-1", "u-2"], nextAdjournedDate: "",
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
  madeOn: PAST_SITTING,
  complianceDeadline: DEADLINE,
  deadlineSource: "verbatim",
  windowDays: 30,
  counting: "days",
  source: "court_mode",
  note: "Recorded at the sitting",
  idempotencyKey: "ord-key-1",
  ...over,
});

describe("C1: recordCourtOrder — the three-write transaction", () => {
  it("lands the order row, the birth event row and the audit row atomically", async () => {
    const { ctx, tables } = world();
    const res = await call(recordCourtOrder, ctx, ORD());

    expect(res.success).toBe(true);
    expect(res.duplicate).toBe(false);
    expect(res.status).toBe(COURT_ORDER_BIRTH_STATUS);
    expect(res.complianceDeadline).toBe(DEADLINE);

    // 1. the order row — verbatim description, birth status, the window
    expect(tables.court_orders).toHaveLength(1);
    const o = tables.court_orders[0];
    expect(o.matterId).toBe("m-1");
    expect(o.orderType).toBe("Order");
    expect(o.description).toBe(ORD().description); // verbatim — never re-worded
    expect(o.madeOn).toBe(PAST_SITTING);
    expect(o.complianceDeadline).toBe(DEADLINE);
    expect(o.deadlineSource).toBe("verbatim");
    expect(o.windowDays).toBe(30);
    expect(o.counting).toBe("days");
    expect(o.status).toBe("active");
    expect(o.compliedOn).toBe(null);
    expect(o.recordedById).toBe("u-1");
    expect(o.source).toBe("court_mode");

    // 2. the birth event row — the chain's first link
    expect(tables.court_order_events).toHaveLength(1);
    const e = tables.court_order_events[0];
    expect(e.orderId).toBe(res.orderId);
    expect(e.fromStatus).toBe(null);
    expect(e.toStatus).toBe("active");
    expect(e.reason).toBe("Recorded at the sitting");
    expect(e.actorId).toBe("u-1");

    // 3. the audit row
    expect(tables.firmActivity).toHaveLength(1);
    expect(tables.firmActivity[0].action).toBe("Recorded a court order");
    expect(tables.firmActivity[0].matterId).toBe("m-1");
  });

  it("records without a deadline (nothing tracked) and without a window", async () => {
    const { ctx, tables } = world();
    const res = await call(recordCourtOrder, ctx, ORD({
      complianceDeadline: "", deadlineSource: null, windowDays: null, counting: null,
    }));
    expect(res.success).toBe(true);
    expect(tables.court_orders[0].complianceDeadline).toBe(null);
    expect(tables.court_orders[0].deadlineSource).toBe(null);
    expect(tables.court_orders[0].windowDays).toBe(null);
  });

  it("rolls back EVERY table when validation fails (atomicity)", async () => {
    const { ctx, tables } = world();
    await expect(call(recordCourtOrder, ctx, ORD({ madeOn: iso(30) }))).rejects.toThrow(
      /future/
    );
    // nothing landed anywhere
    expect(tables.court_orders).toHaveLength(0);
    expect(tables.court_order_events).toHaveLength(0);
    expect(tables.firmActivity).toHaveLength(0);
  });

  it("refuses an order with no description", async () => {
    const { ctx } = world();
    await expect(call(recordCourtOrder, ctx, ORD({ description: "   " }))).rejects.toThrow(
      /order text is required/i
    );
  });

  it("refuses a deadline without its source, and a source without its deadline", async () => {
    const { ctx } = world();
    await expect(call(recordCourtOrder, ctx, ORD({ deadlineSource: null }))).rejects.toThrow(
      /deadline requires its source/i
    );
    await expect(call(recordCourtOrder, ctx, ORD({ complianceDeadline: "" }))).rejects.toThrow(
      /deadline source requires a deadline/i
    );
  });

  it("refuses a window without a deadline and a window without its counting", async () => {
    const { ctx } = world();
    await expect(call(recordCourtOrder, ctx, ORD({ complianceDeadline: "", deadlineSource: null }))).rejects.toThrow(
      /window requires its computed deadline/i
    );
    await expect(call(recordCourtOrder, ctx, ORD({ counting: null }))).rejects.toThrow(
      /window requires its counting/i
    );
    await expect(call(recordCourtOrder, ctx, ORD({ windowDays: 30, counting: "fortnights" }))).rejects.toThrow(
      /counting must be one of/i
    );
    await expect(call(recordCourtOrder, ctx, ORD({ windowDays: 30, counting: null }))).rejects.toThrow(
      /window requires its counting/i
    );
  });
});

describe("C1: recordCourtOrder — deterministic date discipline", () => {
  it("refuses a madeOn that is not a real calendar day", async () => {
    const { ctx } = world();
    await expect(call(recordCourtOrder, ctx, ORD({ madeOn: "2026-13-45" }))).rejects.toThrow(
      /real calendar date/i
    );
  });

  it("accepts today (Lagos) as the order day (a MANUAL deadline — counsel's own)", async () => {
    const { ctx, tables } = world();
    const todayLagos = new Date(Date.now() + 60 * 60_000).toISOString().slice(0, 10);
    const res = await call(recordCourtOrder, ctx, ORD({
      madeOn: todayLagos,
      complianceDeadline: "2030-01-01",
      deadlineSource: "manual",
      windowDays: null,
      counting: null,
    }));
    expect(res.success).toBe(true);
    expect(tables.court_orders[0].madeOn).toBe(todayLagos);
  });

  it("refuses a compliance deadline that precedes the order's own day", async () => {
    const { ctx } = world();
    await expect(
      call(recordCourtOrder, ctx, ORD({ complianceDeadline: iso(-6) }))
    ).rejects.toThrow(/cannot precede the day the order was made/i);
  });

  it("refuses a compliance deadline that is not a real calendar day", async () => {
    const { ctx } = world();
    await expect(
      call(recordCourtOrder, ctx, ORD({ complianceDeadline: "2026-02-31" }))
    ).rejects.toThrow(/real calendar date/i);
  });

  it("refuses a nonsensical window (non-integer, zero, over 3650)", async () => {
    const { ctx } = world();
    await expect(call(recordCourtOrder, ctx, ORD({ windowDays: 2.5 }))).rejects.toThrow(
      /whole number of days/i
    );
    await expect(call(recordCourtOrder, ctx, ORD({ windowDays: 0 }))).rejects.toThrow(
      /whole number of days/i
    );
    await expect(call(recordCourtOrder, ctx, ORD({ windowDays: 9999 }))).rejects.toThrow(
      /whole number of days/i
    );
  });
});

describe("C1: recordCourtOrder — server-enforced security", () => {
  it("refuses a caller with no session", async () => {
    const { ctx } = world();
    await expect(call(recordCourtOrder, ctx, ORD({ sessionToken: null }))).rejects.toThrow();
  });

  it("refuses a caller from another firm (with no cross-firm existence leak)", async () => {
    const { ctx, tables } = world();
    await expect(
      call(recordCourtOrder, ctx, ORD({ sessionToken: "tok-other", firmId: "f2" }))
    ).rejects.toThrow(/Unauthorized|not found in this firm/i);
    // firm-scoped resolution: nothing landed, nothing was confirmed
    expect(tables.court_orders).toHaveLength(0);
  });

  it("refuses a caller who cannot SEE a private matter", async () => {
    const { ctx, tables } = world();
    await expect(
      call(recordCourtOrder, ctx, ORD({
        matterId: "m-2", sessionToken: "tok-para",
      }))
    ).rejects.toThrow(/restricted/i);
    expect(tables.court_orders).toHaveLength(0);
  });

  it("allows an ASSIGNEE to record on the private matter", async () => {
    const { ctx, tables } = world();
    const res = await call(recordCourtOrder, ctx, ORD({ matterId: "m-2" }));
    expect(res.success).toBe(true);
    expect(tables.court_orders).toHaveLength(1);
  });

  it("allows a non-assignee on a PUBLIC matter (the paralegal)", async () => {
    const { ctx, tables } = world();
    const res = await call(recordCourtOrder, ctx, ORD({
      matterId: "m-3", sessionToken: "tok-para",
    }));
    expect(res.success).toBe(true);
    expect(tables.court_orders).toHaveLength(1);
  });
});

describe("C1: recordCourtOrder — the proceeding linkage", () => {
  it("links a REAL proceeding on the same matter in the same firm", async () => {
    const { ctx, tables } = world();
    tables.proceedings.push({
      _id: "p-1", firmId: "f1", matterId: "m-1", kind: "sitting",
      sittingDate: PAST_SITTING, recordedAt: `${PAST_SITTING}T10:00:00.000Z`,
    });
    const res = await call(recordCourtOrder, ctx, ORD({ proceedingId: "p-1" }));
    expect(res.success).toBe(true);
    expect(tables.court_orders[0].proceedingId).toBe("p-1");
  });

  it("refuses a proceeding from another matter or firm — no fake citations", async () => {
    const { ctx, tables } = world();
    tables.proceedings.push({
      _id: "p-2", firmId: "f1", matterId: "m-3", kind: "sitting",
      sittingDate: PAST_SITTING, recordedAt: `${PAST_SITTING}T10:00:00.000Z`,
    });
    await expect(call(recordCourtOrder, ctx, ORD({ proceedingId: "p-2" }))).rejects.toThrow(
      /cannot cite a sitting that did not happen/i
    );
    await expect(call(recordCourtOrder, ctx, ORD({ proceedingId: "p-missing" }))).rejects.toThrow(
      /cannot cite a sitting that did not happen/i
    );
  });
});

describe("C1: recordCourtOrder — idempotency", () => {
  it("a retried double-submit writes nothing and reports the existing row", async () => {
    const { ctx, tables } = world();
    const first = await call(recordCourtOrder, ctx, ORD());
    const second = await call(recordCourtOrder, ctx, ORD());
    expect(second.duplicate).toBe(true);
    expect(second.orderId).toBe(first.orderId);
    expect(tables.court_orders).toHaveLength(1);
    expect(tables.court_order_events).toHaveLength(1);
  });

  it("different keys record different orders", async () => {
    const { ctx, tables } = world();
    await call(recordCourtOrder, ctx, ORD());
    await call(recordCourtOrder, ctx, ORD({ idempotencyKey: "ord-key-2" }));
    expect(tables.court_orders).toHaveLength(2);
  });
});

describe("C1: updateOrderStatus — the append-only chain", () => {
  async function orderIn(ctx: any, tables: any) {
    const res = await call(recordCourtOrder, ctx, ORD());
    return res.orderId;
  }

  it("transitions active→complied: appends the event row, patches the pointer, writes the audit", async () => {
    const { ctx, tables } = world();
    const orderId = await orderIn(ctx, tables);

    const res = await call(updateOrderStatus, ctx, {
      sessionToken: "tok-counsel",
      firmId: "f1",
      matterId: "m-1",
      orderId,
      fromStatus: "active",
      toStatus: "complied",
      reason: "Written address filed and served on 2026-02-10.",
    });
    expect(res.success).toBe(true);
    expect(res.status).toBe("complied");

    // the chain GREW (birth + transition), history untouched
    expect(tables.court_order_events).toHaveLength(2);
    const transition = tables.court_order_events[1];
    expect(transition.fromStatus).toBe("active");
    expect(transition.toStatus).toBe("complied");
    expect(transition.reason).toBe("Written address filed and served on 2026-02-10.");
    // the birth row is untouched
    expect(tables.court_order_events[0].toStatus).toBe("active");

    // the pointer moved (the only patched fields)
    const order = tables.court_orders[0];
    expect(order.status).toBe("complied");
    expect(String(order.compliedOn).slice(0, 10)).toBe(
      new Date(Date.now() + 60 * 60_000).toISOString().slice(0, 10)
    );
    // the audit row
    const audits = tables.firmActivity.filter((a: Row) => a.action === "Updated a court order's status");
    expect(audits).toHaveLength(1);
    expect(audits[0].metadata.reason).toBe("Written address filed and served on 2026-02-10.");
  });

  it("accepts an explicit backdated compliance date but refuses a future one", async () => {
    const { ctx, tables } = world();
    const orderId = await orderIn(ctx, tables);
    const res = await call(updateOrderStatus, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      orderId, fromStatus: "active", toStatus: "complied",
      reason: "Filed on the day of the sitting.",
      compliedOn: PAST_SITTING,
    });
    expect(res.compliedOn).toBe(PAST_SITTING);

    const { ctx: c2, tables: t2 } = world();
    const oid2 = await orderIn(c2, t2);
    await expect(call(updateOrderStatus, c2, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      orderId: oid2, fromStatus: "active", toStatus: "complied",
      reason: "x", compliedOn: "2030-01-01",
    })).rejects.toThrow(/future/i);
  });

  it("refuses a transition with NO reason (the owner rule: no silent changes)", async () => {
    const { ctx, tables } = world();
    const orderId = await orderIn(ctx, tables);
    await expect(call(updateOrderStatus, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      orderId, fromStatus: "active", toStatus: "complied", reason: "   ",
    })).rejects.toThrow(/reason is required/i);
    expect(tables.court_orders[0].status).toBe("active"); // untouched
  });

  it("refuses a STALE fromStatus (no double-apply of a concurrent change)", async () => {
    const { ctx, tables } = world();
    const orderId = await orderIn(ctx, tables);
    await call(updateOrderStatus, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      orderId, fromStatus: "active", toStatus: "complied", reason: "Filed.",
    });
    // a second caller still believes the order is 'active'
    await expect(call(updateOrderStatus, ctx, {
      sessionToken: "tok-para", firmId: "f1", matterId: "m-1",
      orderId, fromStatus: "active", toStatus: "vacated", reason: "Set aside.",
    })).rejects.toThrow(/not 'active'/i);
    expect(tables.court_order_events).toHaveLength(2); // nothing appended
  });

  it("refuses a same-status no-op and an unsanctioned transition", async () => {
    const { ctx, tables } = world();
    const orderId = await orderIn(ctx, tables);
    await expect(call(updateOrderStatus, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      orderId, fromStatus: "active", toStatus: "active", reason: "no-op",
    })).rejects.toThrow(/no-op/i);
    await expect(call(updateOrderStatus, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      orderId, fromStatus: "active", toStatus: "deleted", reason: "x",
    })).rejects.toThrow(/target status must be one of/i);
  });

  it("the correction path (complied→active) IS sanctioned with a reason", async () => {
    const { ctx, tables } = world();
    const orderId = await orderIn(ctx, tables);
    await call(updateOrderStatus, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      orderId, fromStatus: "active", toStatus: "complied", reason: "Filed.",
    });
    const res = await call(updateOrderStatus, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      orderId, fromStatus: "complied", toStatus: "active",
      reason: "Wrongly marked — the filing was a draft, not the served address.",
    });
    expect(res.status).toBe("active");
    expect(tables.court_order_events).toHaveLength(3); // birth + comply + correction
    expect(tables.court_orders[0].compliedOn).toBe(null);
  });

  it("carries security: no session, cross-firm, invisible private matter", async () => {
    const { ctx, tables } = world();
    const orderId = await orderIn(ctx, tables);
    await expect(call(updateOrderStatus, ctx, {
      sessionToken: null, firmId: "f1", matterId: "m-1",
      orderId, fromStatus: "active", toStatus: "complied", reason: "x",
    })).rejects.toThrow();
    await expect(call(updateOrderStatus, ctx, {
      sessionToken: "tok-other", firmId: "f2", matterId: "m-1",
      orderId, fromStatus: "active", toStatus: "complied", reason: "x",
    })).rejects.toThrow(/Unauthorized|not found in this firm/i);
    const { ctx: c3, tables: t3 } = world();
    const privateOrder = await call(recordCourtOrder, c3, ORD({ matterId: "m-2" }));
    await expect(call(updateOrderStatus, c3, {
      sessionToken: "tok-para", firmId: "f1", matterId: "m-2",
      orderId: privateOrder.orderId, fromStatus: "active", toStatus: "complied", reason: "x",
    })).rejects.toThrow(/restricted/i);
    expect(t3.court_orders[0].status).toBe("active");
  });

  it("a compliance date is only carried on a 'complied' change", async () => {
    const { ctx, tables } = world();
    const orderId = await orderIn(ctx, tables);
    await expect(call(updateOrderStatus, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      orderId, fromStatus: "active", toStatus: "vacated",
      reason: "Set aside on review.", compliedOn: PAST_SITTING,
    })).rejects.toThrow(/only carried on a 'complied'/i);
  });

  it("isAllowedTransition pins the sanctioned map", () => {
    expect(isAllowedTransition("active", "complied")).toBe(true);
    expect(isAllowedTransition("active", "vacated")).toBe(true);
    expect(isAllowedTransition("complied", "active")).toBe(true);
    expect(isAllowedTransition("complied", "vacated")).toBe(true);
    expect(isAllowedTransition("vacated", "active")).toBe(true);
    expect(isAllowedTransition("active", "active")).toBe(false);
    expect(isAllowedTransition("vacated", "complied")).toBe(false);
  });
});

// helper kept minimal: recordCourtOrder + updateOrderStatus are the only
// mutations under test (the sole-writer family).

describe("C1: getOrdersForMatter — the visibility-filtered read", () => {
  it("returns the orders + their event chains for a visible matter", async () => {
    const { ctx, tables } = world();
    // C2: the deadlines are computed by the SAME engine the mutation verifies with.
    const deadlineFor = (madeOn: string) =>
      computeOrderComplianceDeadline({ madeOn, windowDays: 30, counting: "days" });
    const first = deadlineFor(iso(-10));
    const second = deadlineFor(iso(-4));
    expect(first.status).toBe("computed");
    expect(second.status).toBe("computed");
    const a = await call(recordCourtOrder, ctx, ORD({
      madeOn: iso(-10),
      complianceDeadline: (first as { deadlineDayKey: string }).deadlineDayKey,
    }));
    await call(recordCourtOrder, ctx, ORD({
      idempotencyKey: "k2", madeOn: iso(-4),
      complianceDeadline: (second as { deadlineDayKey: string }).deadlineDayKey,
    }));
    await call(updateOrderStatus, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      orderId: a.orderId, fromStatus: "active", toStatus: "complied", reason: "Filed.",
    });

    const res = await call(getOrdersForMatter, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
    });
    expect(res.orders).toHaveLength(2);
    // deterministic order: newest madeOn first
    expect(res.orders[0].madeOn).toBe(iso(-4));
    expect(res.orders[1].madeOn).toBe(iso(-10));
    // the event chains ride along, chronological
    expect(res.events).toHaveLength(3);
    expect(res.events[0].toStatus).toBe("active");
    expect(res.events[2].toStatus).toBe("complied");
    expect(res.overflow).toBe(false);
  });

  it("never confirms a private matter to a caller who cannot see it", async () => {
    const { ctx, tables } = world();
    await call(recordCourtOrder, ctx, ORD({ matterId: "m-2" }));
    const res = await call(getOrdersForMatter, ctx, {
      sessionToken: "tok-para", firmId: "f1", matterId: "m-2",
    });
    expect(res.orders).toHaveLength(0);
    expect(res.events).toHaveLength(0);
    // the rows exist — the READ is filtered, not the storage
    expect(tables.court_orders).toHaveLength(1);
  });

  it("seek BOTH matter-id conventions (legacy custom id and Convex _id)", async () => {
    const { ctx, tables } = world();
    // a matter whose custom id differs from its Convex _id
    tables.matters.push({
      _id: "convex-9", id: "custom-9", firmId: "f1", title: "Both v Conventions",
      isPrivate: false, assignedUsers: ["u-1"], nextAdjournedDate: "",
    });
    // a row written against the CONVEX _id (the older writer convention)
    tables.court_orders.push({
      _id: "co-legacy", firmId: "f1", matterId: "convex-9", status: "active",
      madeOn: "2025-12-01", createdAt: "2025-12-01T00:00:00.000Z",
    });
    // and a row recorded through the mutation (the custom id convention)
    await call(recordCourtOrder, ctx, ORD({ matterId: "custom-9" }));
    const res = await call(getOrdersForMatter, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "custom-9",
    });
    expect(res.orders).toHaveLength(2);
    // deterministic order: the newer madeOn first
    expect(res.orders[0].madeOn).toBe(PAST_SITTING);
    expect(res.orders[1].madeOn).toBe("2025-12-01");
  });

  it("non-silent overflow: the 501st order sets the marker", async () => {
    const { ctx, tables } = world();
    const rows: Row[] = [];
    for (let i = 0; i < 501; i++) {
      rows.push({
        _id: `co-${i}`, firmId: "f1", matterId: "m-1", status: "active",
        madeOn: "2026-01-0" + (i % 9 + 1), createdAt: `2026-01-01T00:${String(i).padStart(2, "0")}:00.000Z`,
      });
    }
    tables.court_orders.push(...rows);
    const res = await call(getOrdersForMatter, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
    });
    expect(res.overflow).toBe(true);
    expect(res.orders.length).toBe(500);
  });
});

describe("C1: source contracts (the schema and the sole-writer rule)", () => {
  it("the court_orders table carries the C1 fields and indexes", () => {
    const schema = readFileSync(resolvePath(repoRoot, "convex/schema.ts"), "utf8");
    for (const field of [
      "proceedingId: nullableString",
      "orderType: nullableString",
      "description: nullableString",
      "madeOn: nullableString",
      "complianceDeadline: nullableString",
      "deadlineSource: nullableString",
      "windowDays: nullableNumber",
      "counting: nullableString",
      "status: nullableString",
      "compliedOn: nullableString",
    ]) {
      expect(schema).toContain(field);
    }
    for (const index of [
      '.index("by_firm", ["firmId"])',
      '.index("by_matter", ["matterId"])',
      '.index("by_firm_status", ["firmId", "status"])',
      '.index("by_firm_deadline", ["firmId", "complianceDeadline"])',
      '.index("by_firm_idempotency", ["firmId", "idempotencyKey"])',
    ]) {
      // the two new tables' index blocks contain them
      const courtOrdersBlock = schema.slice(
        schema.indexOf("court_orders: defineTable"),
        schema.indexOf("chatMessages: defineTable")
      );
      expect(courtOrdersBlock).toContain(index);
    }
    expect(schema).toContain('.index("by_order", ["orderId"])');
  });

  it("court_orders status is written ONLY in convex/courtOrders.ts (the sole-writer rule, server side)", () => {
    const courtOrdersSrc = readFileSync(
      resolvePath(repoRoot, "convex/courtOrders.ts"),
      "utf8"
    );
    // recordCourtOrder births the only status it ever writes
    expect(courtOrdersSrc).toContain("export const COURT_ORDER_BIRTH_STATUS");
    expect(courtOrdersSrc).toContain("status: COURT_ORDER_BIRTH_STATUS,");
    // updateOrderStatus patches status through the transition path only
    expect(courtOrdersSrc).toContain("status: toStatus,");
    // the append-only rule: events are INSERTED, the chain rows never patched
    const patchCalls = courtOrdersSrc.match(/ctx\.db\.patch\(/g) ?? [];
    expect(patchCalls.length).toBe(1); // the ONE patch: the order's status pointer
    expect(courtOrdersSrc).toContain('await ctx.db.insert("court_order_events"');
  });
});

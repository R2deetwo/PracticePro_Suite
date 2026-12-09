/**
 * Round 1 — Workstream C3: order-compliance deadline reminders —
 * the third sibling scan (docs/audit/court-orders.md).
 *
 * The battery pins:
 *   1. the PURE helpers (legalCourtReminderLogic.ts, C3 block): the
 *      7/2/0-day ladder + the OVERDUE sentinel (deliberately distinct from
 *      the hearings' 7/3/1); the dedup key (order + deadline + offset +
 *      recipient — a corrected deadline re-arms, a re-scan does not
 *      double-send); whole-day arithmetic on bare day keys (no timezone
 *      drift); the milestone classifier; the bounded verbatim order
 *      preview; the reminder templates (approaching + overdue);
 *   2. THE SCAN (proactive.ts sendOrderDeadlineReminders, real handler on
 *      the fixture ctx — the filter-aware harness): fires 7/2/0-day
 *      pre-deadline passes and the overdue pass; skips no-milestone days,
 *      deadline-less orders, complied orders and below-tier firms; dedupes
 *      across re-scans; re-arms when a deadline is corrected; recipients
 *      are EXACTLY the matter's roster (a non-assignee never notified — the
 *      A2 rule by construction); the no-phone assignee gets the in-app leg
 *      only; the WhatsApp leg is stored for the dispatcher's delivery-time
 *      opt-out; every WhatsApp row carries its matter-linked automation
 *      log row;
 *   3. source contracts: the cron slot (daily 06:15 UTC, after the event
 *      scan), the schema/types/message-type registrations, the cadence
 *      constants in proactive.ts.
 */
import { describe, it, expect } from "vitest";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "fs";

import {
  ORDER_DEADLINE_OFFSETS,
  ORDER_OVERDUE_OFFSET,
  orderDeadlineDedupKey,
  orderDaysUntilDeadline,
  orderDeadlineMilestoneFor,
  orderPreviewOf,
  buildOrderDeadlineReminderMessage,
  buildOrderOverdueReminderMessage,
} from "../../convex/legalCourtReminderLogic";
import { sendOrderDeadlineReminders } from "../../convex/proactive";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, "../..");
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), "utf8");

type Row = Record<string, any>;

// ── The filter-aware fixture ctx ───────────────────────────────────────────
// (the scan chains .filter(q => q.eq(q.field("id"), …)) after withIndex —
// unlike the plain harness, the filter predicates are APPLIED here).

function makeCtx(fix: { tables?: Record<string, Row[]> } = {}) {
  const tables: Record<string, Row[]> = {
    firms: [], users: [], matters: [], court_orders: [],
    scheduled_messages: [], notifications: [], automation_logs: [],
    ...(fix.tables ?? {}),
  };
  const findRows = (table: string, conds: Array<[string, any]>) =>
    (tables[table] ?? []).filter((r: any) =>
      conds.every(([f, v]) => r[f] !== undefined && String(r[f]) === String(v)));
  const makeFilterQ = () => ({
    field: (name: string) => ({ field: name }),
    eq: (a: any, b: any) => (row: any) => {
      const fieldName = typeof a === "string" ? a : a.field;
      return String(row[fieldName]) === String(b);
    },
  });
  const chainFor = (rows: Row[]): any => {
    const chain: any = {
      first: async () => (rows[0] ?? null),
      unique: async () => (rows[0] ?? null),
      collect: async () => rows,
      take: async (n: number) => rows.slice(0, n),
      order: (_d: string) => chain,
      filter: (fn: any) => chainFor(rows.filter(fn(makeFilterQ()))),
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
        const hit = rows.find((r: any) => String(r._id) === idStr || String(r.id) === idStr);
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

const call = (fn: any, ctx: any, args: any = {}) => (fn as any)._handler(ctx, args);

// ─── the world ───────────────────────────────────────────────────────────────

/** Today's Lagos day key — the SAME definition the scan uses. */
const todayKey = () => new Date(Date.now() + 60 * 60_000).toISOString().slice(0, 10);
/** A day key N days from today (negative = the past). */
const dayFromNow = (n: number) => {
  const d = new Date(Date.now() + 60 * 60_000 + n * 86_400_000);
  return d.toISOString().slice(0, 10);
};

const FIRM: Row = { _id: "f1", id: "f1", name: "C3 Chambers", product: "vega", subscriptionPlan: "Growth" };
const COUNSEL: Row = {
  _id: "u-1", id: "u-1", email: "c@c3.ng", name: "Cue Ada", role: "Lawyer",
  firmId: "f1", whatsappNumber: "+2348012345678",
};
const NO_PHONE_COLLEAGUE: Row = {
  _id: "u-2", id: "u-2", email: "nophone@c3.ng", name: "No Phone Bola", role: "Lawyer",
  firmId: "f2-placeholder", // overwritten per-world below
};
const OUTSIDER: Row = {
  _id: "u-3", id: "u-3", email: "out@c3.ng", name: "Out Chidi", role: "Lawyer",
  firmId: "f1", whatsappNumber: "+2348099999999",
};

function world(plan: string = "Growth", privateMatter = false) {
  return makeCtx({
    tables: {
      firms: [{ ...FIRM, subscriptionPlan: plan }],
      users: [
        COUNSEL,
        { ...NO_PHONE_COLLEAGUE, firmId: "f1" },
        OUTSIDER,
      ],
      matters: [
        {
          _id: "m-1", id: "m-1", firmId: "f1", title: "Okoro v Eze",
          court: "Lagos High Court", isPrivate: privateMatter,
          assignedUsers: ["u-1", "u-2"], nextAdjournedDate: "",
        },
      ],
    },
  });
}

/** A court order row on m-1 with the given deadline offset (null = none). */
function orderRow(over: Row = {}): Row {
  return {
    _id: "co-1", firmId: "f1", matterId: "m-1", orderType: "Order",
    description: "Written address of the defence shall be filed and served within 30 days of today.",
    madeOn: dayFromNow(-10), status: "active",
    complianceDeadline: dayFromNow(7), deadlineSource: "verbatim",
    windowDays: 30, counting: "days", ...over,
  };
}

// ─── 1. the pure helpers ─────────────────────────────────────────────────────

describe("C3 pure: the 7/2/0 + overdue ladder (distinct from the hearings' 7/3/1)", () => {
  it("ships the 7 / 2 / 0-day pre-deadline offsets", () => {
    expect(ORDER_DEADLINE_OFFSETS).toEqual([7, 2, 0]);
  });

  it("the overdue sentinel is its own offset kind", () => {
    expect(ORDER_OVERDUE_OFFSET).toBe("overdue");
  });

  it("orderDeadlineMilestoneFor fires at 7 / 2 / 0 days before, and on ANY day after lapse", () => {
    expect(orderDeadlineMilestoneFor(7)).toEqual({ offset: 7, label: "7 days" });
    expect(orderDeadlineMilestoneFor(2)).toEqual({ offset: 2, label: "2 days" });
    expect(orderDeadlineMilestoneFor(0)).toEqual({ offset: 0, label: "today" });
    expect(orderDeadlineMilestoneFor(-1)).toEqual({ offset: "overdue", label: "overdue" });
    expect(orderDeadlineMilestoneFor(-45)).toEqual({ offset: "overdue", label: "overdue" });
    // the quiet days — nothing fires
    expect(orderDeadlineMilestoneFor(6)).toBe(null);
    expect(orderDeadlineMilestoneFor(5)).toBe(null);
    expect(orderDeadlineMilestoneFor(1)).toBe(null);
  });

  it("orderDaysUntilDeadline: pure day-key math, positive / zero / negative / invalid", () => {
    expect(orderDaysUntilDeadline("2026-02-13", "2026-01-14")).toBe(30);
    expect(orderDaysUntilDeadline("2026-01-14", "2026-01-14")).toBe(0);
    expect(orderDaysUntilDeadline("2026-01-11", "2026-01-14")).toBe(-3);
    expect(Number.isNaN(orderDaysUntilDeadline("14/01/2026", "2026-01-14"))).toBe(true);
    expect(Number.isNaN(orderDaysUntilDeadline("2026-01-14", ""))).toBe(true);
  });

  it("the dedup key carries order + deadline + offset + recipient (a corrected deadline re-arms)", () => {
    const key = orderDeadlineDedupKey({
      orderId: "co-1",
      deadlineDayKey: "2026-02-13",
      offset: 7,
      recipientKey: "user:u-1",
    });
    expect(key).toBe("order:co-1:deadline:2026-02-13:offset:7:to:user:u-1");
    // the overdue pass has its own key kind
    expect(orderDeadlineDedupKey({
      orderId: "co-1", deadlineDayKey: "2026-02-13", offset: "overdue", recipientKey: "user:u-1",
    })).toContain("offset:overdue:");
  });
});

describe("C3 pure: the verbatim order preview", () => {
  it("takes the first line, clipped to 160 with an ellipsis — never re-worded", () => {
    const long = "A".repeat(300);
    expect(orderPreviewOf(long)).toBe(`${"A".repeat(157)}…`);
    expect(orderPreviewOf("Line one\nLine two")).toBe("Line one");
    expect(orderPreviewOf("  Verbatim order text  ")).toBe("Verbatim order text");
    expect(orderPreviewOf(null)).toBe("");
    expect(orderPreviewOf("   ")).toBe("");
  });

  it("keeps a line of normal length untouched", () => {
    expect(orderPreviewOf("Written address within 30 days of today.")).toBe(
      "Written address within 30 days of today."
    );
  });
});

describe("C3 pure: the reminder templates", () => {
  it("the approaching template carries matter, order made, deadline, the verbatim order", () => {
    const text = buildOrderDeadlineReminderMessage({
      matterTitle: "Okoro v Eze",
      orderType: "Order",
      madeOnLabel: "Wednesday, 14 January 2026",
      deadlineLabel: "Friday, 13 February 2026",
      daysLabel: "7 days",
      orderPreview: "Written address within 30 days of today.",
    });
    expect(text).toContain("📋 ORDER DEADLINE — 7 days");
    expect(text).toContain("Matter: Okoro v Eze");
    expect(text).toContain("Order made: Wednesday, 14 January 2026 (Order)");
    expect(text).toContain("Compliance deadline: Friday, 13 February 2026");
    expect(text).toContain('The order: "Written address within 30 days of today."');
    expect(text).toContain("This is an automated reminder from PracticePro.");
  });

  it("the overdue template says the deadline lapsed and compliance is not recorded — never advises what to do", () => {
    const text = buildOrderOverdueReminderMessage({
      matterTitle: "Okoro v Eze",
      orderType: "Ruling",
      deadlineLabel: "Friday, 13 February 2026",
      overdueDaysLabel: "3 days",
      orderPreview: "Costs of the action.",
    });
    expect(text).toContain("⚠️ ORDER DEADLINE OVERDUE — 3 days ago");
    expect(text).toContain("Matter: Okoro v Eze");
    expect(text).toContain("Order (Ruling) compliance deadline was: Friday, 13 February 2026");
    expect(text).toContain("Compliance is not yet recorded on this order.");
    expect(text).toContain("Record compliance or review the order's status.");
    expect(text).not.toContain("should"); // no advice, ever
  });
});

// ─── 2. THE SCAN — real handler on the fixture ctx ─────────────────────────

describe("C3 scan: sendOrderDeadlineReminders (real handler)", () => {
  it("fires the 7-day, 2-day, same-day and OVERDUE passes — one row each per reachable assignee", async () => {
    const { ctx, tables } = world();
    tables.court_orders.push(
      orderRow({ _id: "co-7", complianceDeadline: dayFromNow(7) }),
      orderRow({ _id: "co-2", complianceDeadline: dayFromNow(2) }),
      orderRow({ _id: "co-0", complianceDeadline: dayFromNow(0) }),
      orderRow({ _id: "co-ov", complianceDeadline: dayFromNow(-3) }),
    );
    const res = await call(sendOrderDeadlineReminders, ctx);
    // u-1 (has WhatsApp) gets all four; u-2 (no phone) gets no WhatsApp leg.
    expect(res.created).toBe(4);
    expect(tables.scheduled_messages).toHaveLength(4);
    expect(tables.notifications).toHaveLength(8); // both assignees, in-app leg
    expect(tables.automation_logs).toHaveLength(4);

    // the four WhatsApp rows: messageType, dedup keys with the right offsets
    const keys = tables.scheduled_messages.map((m: Row) => m.dedupKey).sort();
    expect(keys).toEqual([
      "order:co-0:deadline:" + dayFromNow(0) + ":offset:0:to:user:u-1",
      "order:co-2:deadline:" + dayFromNow(2) + ":offset:2:to:user:u-1",
      "order:co-7:deadline:" + dayFromNow(7) + ":offset:7:to:user:u-1",
      "order:co-ov:deadline:" + dayFromNow(-3) + ":offset:overdue:to:user:u-1",
    ]);
    // the overdue WhatsApp text is the overdue template
    const overdueRow = tables.scheduled_messages.find((m: Row) => m.dedupKey.includes("overdue"))!;
    expect(overdueRow.content).toContain("ORDER DEADLINE OVERDUE");
    // the 7-day row is the approaching template
    const sevenDayRow = tables.scheduled_messages.find((m: Row) => m.dedupKey.includes("offset:7"))!;
    expect(sevenDayRow.content).toContain("📋 ORDER DEADLINE — 7 days");
  });

  it("skips quiet days, deadline-less orders and non-active orders", async () => {
    const { ctx, tables } = world();
    tables.court_orders.push(
      orderRow({ _id: "co-quiet", complianceDeadline: dayFromNow(5) }), // no milestone
      orderRow({ _id: "co-none", complianceDeadline: "" }),            // no deadline tracked
      orderRow({ _id: "co-done", complianceDeadline: dayFromNow(7), status: "complied" }),
      orderRow({ _id: "co-vac", complianceDeadline: dayFromNow(7), status: "vacated" }),
    );
    const res = await call(sendOrderDeadlineReminders, ctx);
    expect(res.created).toBe(0);
    expect(tables.scheduled_messages).toHaveLength(0);
    expect(tables.notifications).toHaveLength(0);
  });

  it("dedupes across re-scans — a second run double-sends nothing", async () => {
    const { ctx, tables } = world();
    tables.court_orders.push(orderRow({}));
    await call(sendOrderDeadlineReminders, ctx);
    expect(tables.scheduled_messages).toHaveLength(1);
    expect(tables.notifications).toHaveLength(2);
    expect(tables.automation_logs).toHaveLength(1);

    const second = await call(sendOrderDeadlineReminders, ctx);
    expect(second.created).toBe(0);
    expect(tables.scheduled_messages).toHaveLength(1); // nothing doubled
    expect(tables.notifications).toHaveLength(2);
    expect(tables.automation_logs).toHaveLength(1);
  });

  it("a CORRECTED deadline re-arms its reminders (the deadline is in the key)", async () => {
    const { ctx, tables } = world();
    tables.court_orders.push(orderRow({ complianceDeadline: dayFromNow(7) }));
    await call(sendOrderDeadlineReminders, ctx);
    expect(tables.scheduled_messages).toHaveLength(1);

    // counsel corrects the deadline to a nearer day
    tables.court_orders[0].complianceDeadline = dayFromNow(2);
    const res = await call(sendOrderDeadlineReminders, ctx);
    expect(res.created).toBe(1); // the new deadline+offset key fires
    expect(tables.scheduled_messages).toHaveLength(2);
    expect(tables.scheduled_messages[1].dedupKey).toContain("offset:2");
  });

  it("recipients are EXACTLY the matter's roster — an outsider with a phone is never notified", async () => {
    const { ctx, tables } = world();
    tables.court_orders.push(orderRow({}));
    await call(sendOrderDeadlineReminders, ctx);
    const notified = tables.scheduled_messages.map((m: Row) => String(m.tenantIds[0]));
    for (const recipient of notified) {
      expect(["u-1", "u-2"]).toContain(recipient);
    }
    expect(notified).not.toContain("u-3"); // same firm, has WhatsApp, NOT on the roster
    expect(notified).toEqual(["u-1"]); // only u-1 has a WhatsApp destination
  });

  it("a private matter notifies only its own assignees (the A2 rule, by construction)", async () => {
    const { ctx, tables } = world("Growth", /* privateMatter */ true);
    tables.court_orders.push(orderRow({}));
    await call(sendOrderDeadlineReminders, ctx);
    // the roster is the recipient set — u-3 (firm member, not an assignee) is absent
    expect(tables.scheduled_messages.map((m: Row) => String(m.tenantIds[0]))).toEqual(["u-1"]);
  });

  it("a below-tier firm (Core) is skipped — the safety-net tier gate", async () => {
    const { ctx, tables } = world("Core");
    tables.court_orders.push(orderRow({}));
    const res = await call(sendOrderDeadlineReminders, ctx);
    expect(res.created).toBe(0);
    expect(tables.scheduled_messages).toHaveLength(0);
  });

  it("every WhatsApp row carries its matter-linked automation log row", async () => {
    const { ctx, tables } = world();
    tables.court_orders.push(orderRow({}));
    await call(sendOrderDeadlineReminders, ctx);
    const msg = tables.scheduled_messages[0];
    const log = tables.automation_logs[0];
    expect(msg.automationLogId).toBe(tables.automation_logs[0]._id);
    expect(log.messageType).toBe("order_deadline");
    expect(log.matterId).toBe("m-1");
    expect(log.matterTitle).toBe("Okoro v Eze");
    expect(log.senderName).toBe("Order Deadlines");
    expect(log.channel).toBe("whatsapp");
    // the row is internal-only (never a portal conversation)
    expect(msg.skipConversation).toBe(true);
    expect(msg.messageType).toBe("order_deadline");
    expect(msg.status).toBe("scheduled");
  });

  it("an assignee without a WhatsApp number gets the IN-APP leg only", async () => {
    const { ctx, tables } = world();
    tables.court_orders.push(orderRow({}));
    await call(sendOrderDeadlineReminders, ctx);
    // u-2 has no phone: no WhatsApp row, but the notification fired
    const waRecipients = tables.scheduled_messages.map((m: Row) => String(m.tenantIds[0]));
    expect(waRecipients).toEqual(["u-1"]);
    const notified = tables.notifications.map((n: Row) => String(n.userId));
    expect(notified.sort()).toEqual(["u-1", "u-2"]);
    const inApp = tables.notifications.find((n: Row) => n.userId === "u-2")!;
    expect(inApp.type).toBe("order_deadline");
    expect(inApp.title).toContain("Order deadline 7 days");
    expect(inApp.link.view).toBe("matter");
  });

  it("the WhatsApp leg is stored for the DISPATCHER's delivery-time opt-out (not pre-filtered)", async () => {
    // The Round 53 contract: whatsapp preference is honoured at DELIVERY
    // time, so the scan stores the row even for a user who has opted out
    // of WhatsApp in-app — the dispatcher's message_opt_outs /
    // notificationPreferences.whatsapp check is the one that decides.
    const { ctx, tables } = world();
    tables.users[0].notificationPreferences = { whatsapp: false };
    tables.court_orders.push(orderRow({}));
    await call(sendOrderDeadlineReminders, ctx);
    expect(tables.scheduled_messages).toHaveLength(1); // stored — dispatch decides
  });

  it("an in-app opt-out suppresses only the notification leg", async () => {
    const { ctx, tables } = world();
    tables.users[0].notificationPreferences = { inApp: false };
    tables.court_orders.push(orderRow({}));
    await call(sendOrderDeadlineReminders, ctx);
    expect(tables.notifications).toHaveLength(1); // only u-2's
    expect(tables.scheduled_messages).toHaveLength(1); // u-1's WhatsApp unaffected
  });

  it("an order whose matter is gone is skipped — never a firm-wide blast", async () => {
    const { ctx, tables } = world();
    tables.court_orders.push(orderRow({ matterId: "m-gone" }));
    const res = await call(sendOrderDeadlineReminders, ctx);
    expect(res.created).toBe(0);
    expect(tables.scheduled_messages).toHaveLength(0);
  });
});

// ─── 3. source contracts ─────────────────────────────────────────────────────

describe("C3 source contracts: the cron slot, the registrations, the cadence", () => {
  it("the cron slot runs daily at 06:15 UTC, right after the event scan", () => {
    const crons = read("convex/crons.ts");
    expect(crons).toContain('"orderDeadlineReminders"');
    expect(crons).toContain("{ hourUTC: 6, minuteUTC: 15 }");
    expect(crons).toContain("internal.proactive.sendOrderDeadlineReminders");
  });

  it("the scan lives in proactive.ts with the distinct cadence vocabulary", () => {
    const proactive = read("convex/proactive.ts");
    expect(proactive).toContain("export const sendOrderDeadlineReminders = internalMutation");
    // 7/2/0 + overdue — NOT the hearings' 7/3/1
    expect(proactive).toContain("orderDeadlineMilestoneFor(daysUntil)");
    expect(proactive).toContain('milestone.offset === "overdue"');
    // reads active orders by firm+status through the C1 index
    expect(proactive).toContain('.withIndex("by_firm_status"');
    // the dedup discipline
    expect(proactive).toContain("orderDeadlineDedupKey({");
    expect(proactive).toContain("msg.dedupKey === key || msg.content?.includes(key)");
  });

  it("the schema union, the app type and the labels register order_deadline", () => {
    expect(read("convex/schema.ts")).toContain('v.literal("order_deadline")');
    expect(read("src/types.ts")).toContain("'order_deadline' | 'delivery_test'");
    const labels = read("src/utils/messageTypes.ts");
    expect(labels).toContain("order_deadline: 'Order Deadline Reminder',");
    expect(labels).toContain("order_deadline:      { fields: [], total: [], note: 'No figures — order facts only' }");
  });

  it("the pure helpers live in legalCourtReminderLogic with the 7/2/0 ladder", () => {
    const logic = read("convex/legalCourtReminderLogic.ts");
    expect(logic).toContain("export const ORDER_DEADLINE_OFFSETS: readonly number[] = [7, 2, 0];");
    expect(logic).toContain("export function orderDeadlineDedupKey(");
    expect(logic).toContain("export function orderDaysUntilDeadline(");
    expect(logic).toContain("export function orderDeadlineMilestoneFor(");
  });
});

/**
 * Round 1 — Workstream C4: the orders surfaces + reader coherence
 * (docs/audit/court-orders.md).
 *
 * The battery pins:
 *   1. THE SANCTIONED CLIENT FAMILY — src/hooks/useCourtOrders.ts is the
 *      only src/ consumer of api.courtOrders.*; identity always the bearer
 *      sessionToken; the verbatim window computed by the SAME engine the
 *      server verifies with (never hand-math);
 *   2. THE SURFACES — the Court Orders card on the Matter Detail
 *      Endorsements tab (read + record + transitions with the mandatory
 *      reason + the overflow notice); the compact drawer chips on the
 *      Court Mode briefing (containment grammar included); the composer's
 *      sitting-order capture recorded AFTER the proceeding lands, linked
 *      by proceedingId, with the honest partial-failure report;
 *   3. THE PORTAL EXTENSION — client-safe COUNTS only (active + overdue),
 *      the order's own text and the chain's reasons never entering the
 *      projection;
 *   4. READER COHERENCE — every display of days-until/overdue runs on the
 *      SAME pure helper the scan uses (orderDaysUntilDeadline), and the
 *      read rows (getOrdersForMatter, real handler) carry exactly the
 *      fields every consumer renders.
 */
import { describe, it, expect } from "vitest";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "fs";

import { orderDaysUntilDeadline } from "../../convex/legalCourtReminderLogic";
import { recordCourtOrder, updateOrderStatus, getOrdersForMatter } from "../../convex/courtOrders";
import { hashSessionToken } from "../../convex/sessions";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, "../..");
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), "utf8");

type Row = Record<string, any>;

// ─── 1. the sanctioned client family ────────────────────────────────────────

describe("C4: the sanctioned client family (src/hooks/useCourtOrders.ts)", () => {
  const hooks = read("src/hooks/useCourtOrders.ts");

  it("is the ONLY src/ consumer of api.courtOrders (the sole client family)", () => {
    const consumers: string[] = [];
    const scan = (dir: string) => {
      for (const entry of require("fs").readdirSync(dir, { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) scan(path);
        else if (/\.(ts|tsx)$/.test(entry.name)) {
          if (readFileSync(path, "utf8").includes("api.courtOrders")) consumers.push(resolvePath(path));
        }
      }
    };
    scan("src");
    expect(consumers.map((p) => p.replace(/\/+$/, ""))).toEqual([
      resolvePath(repoRoot, "src/hooks/useCourtOrders.ts"),
    ]);
  });

  it("identity always travels as the bearer sessionToken (the R16 rule)", () => {
    expect(hooks).toContain("sessionToken: bearerToken ?? undefined");
    expect(hooks).toContain("api.courtOrders.getOrdersForMatter");
    expect(hooks).toContain("api.courtOrders.recordCourtOrder");
    expect(hooks).toContain("api.courtOrders.updateOrderStatus");
  });

  it("a verbatim window is computed by the SAME engine the server verifies with", () => {
    expect(hooks).toContain("import { computeOrderComplianceDeadline } from \"../legal/courtOrderDeadlines\"");
    expect(hooks).toContain("verbatimDeadlineFor");
    expect(hooks).toContain("A recorded window must compute to a deadline");
  });

  it("the read is skipped for demo sessions (no verified bearer)", () => {
    expect(hooks).toContain("demo@practicepro.ng");
    expect(hooks).toContain("overflow: data?.overflow ?? false");
  });
});

// ─── 2. the surfaces ────────────────────────────────────────────────────────

describe("C4: the Court Orders card (matter detail, Endorsements tab)", () => {
  const card = read("src/components/details/CourtOrdersCard.tsx");
  const view = read("src/components/details/MatterDetailView.tsx");

  it("mounts on the Endorsements tab under the notes surface", () => {
    expect(view).toContain("import { CourtOrdersCard } from './CourtOrdersCard';");
    expect(view).toContain("<CourtOrdersCard matterId={matterData.id} />");
  });

  it("uses ONLY the sanctioned hooks — no direct mutation/query construction", () => {
    expect(card).toContain('from "../../hooks/useCourtOrders"');
    expect(card).toContain("useCourtOrders(matterId)");
    expect(card).toContain("useRecordCourtOrder()");
    expect(card).toContain("useUpdateCourtOrderStatus()");
    expect(card).not.toContain("api.courtOrders");
    expect(card).not.toContain("useMutation");
  });

  it("the transition UI carries the mandatory reason + the stale-state contract", () => {
    expect(card).toContain("Reason (required — the status never changes silently)");
    expect(card).toContain("fromStatus: String(order.status || \"active\")");
    expect(card).toContain("toStatus: transitionFor.toStatus");
  });

  it("the verbatim-window deadline is previewed by the same engine, never hand-math", () => {
    expect(card).toContain("import { computeOrderComplianceDeadline, ORDER_WINDOWLESS_VERIFY_NOTE }");
    expect(card).toContain("computeOrderComplianceDeadline({ madeOn: form.madeOn, windowDays: days, counting: form.counting })");
    expect(card).toContain("Computed deadline:");
    expect(card).toContain("{ORDER_WINDOWLESS_VERIFY_NOTE}");
  });

  it("the overflow notice is non-silent (the A3 discipline)", () => {
    expect(card).toContain("{overflow ? (");
    expect(card).toContain("more than 500 court orders");
  });

  it("the status chips are driven by the C1 vocabulary (active/complied/vacated)", () => {
    expect(card).toContain('status === "complied"');
    expect(card).toContain('status === "vacated"');
    expect(card).toContain('return { tone: "warning", label: "Active" };');
  });

  it("the deadline chip runs on the SAME pure helper the scan uses", () => {
    expect(card).toContain('from "../../../convex/legalCourtReminderLogic"');
    expect(card).toContain("orderDaysUntilDeadline(String(deadline).slice(0, 10), lagosToday())");
  });
});

describe("C4: the briefing chips (ALOA pullout drawer)", () => {
  const briefing = read("src/components/aloa/court/MatterBriefing.tsx");

  it("reads through the sanctioned hook and renders the compact chips only", () => {
    expect(briefing).toContain('import { useCourtOrders } from "../../../hooks/useCourtOrders";');
    expect(briefing).toContain("useCourtOrders(matter.id)");
    expect(briefing).toContain("activeOrders");
    expect(briefing).toContain('tracking-widest text-subtle mr-0.5">Orders');
  });

  it("the chips carry the containment grammar (never clipping or spilling)", () => {
    const chipsBlock = briefing.slice(briefing.indexOf("ROUND 1 — C4: the matter's ACTIVE orders"));
    expect(chipsBlock).toContain("min-w-0 max-w-full");
    expect(chipsBlock).toContain("flex-wrap");
    expect(chipsBlock).toContain("break-words");
  });

  it("the days/overdue labels run on the SAME pure helper (reader coherence)", () => {
    expect(briefing).toContain("orderDaysUntilDeadline");
    expect(briefing).toContain('from "../../../../convex/legalCourtReminderLogic"');
    expect(briefing).toContain("orderDaysUntilDeadline(deadline, today)");
    expect(briefing).toContain('"due today"');
    expect(briefing).toContain("overdue");
  });
});

describe("C4: the composer's sitting-order capture", () => {
  const composer = read("src/components/aloa/court/OutcomeComposer.tsx");
  const save = read("src/components/aloa/court/useOutcomeSave.ts");

  it("the capture is opt-in, with the verbatim text + the window + the engine preview", () => {
    expect(composer).toContain("An order was made at this sitting");
    expect(composer).toContain("The order — verbatim");
    expect(composer).toContain("The window the court stated");
    expect(composer).toContain("computeOrderComplianceDeadline");
    expect(composer).toContain("ORDER_WINDOWLESS_VERIFY_NOTE");
  });

  it("the capture rides the save — linked to the landed proceeding", () => {
    expect(save).toContain("order?: SittingOrderCapture | null;");
    expect(save).toContain("args.order && result?.proceedingId");
    expect(save).toContain("proceedingId: String(result.proceedingId)");
    expect(save).toContain('source: "court_mode"');
  });

  it("the partial-failure report is honest: the sitting stands, the order is recoverable", () => {
    expect(save).toContain("The sitting recorded, but the order did not");
    expect(save).toContain("You can record it from the matter's Court Orders card.");
  });

  it("the success toast reports the order and the capture clears", () => {
    expect(save).toContain('" · order recorded"');
    expect(save).toContain("onOrderCleared?.();");
  });
});

// ─── 3. the portal extension (client-safe counts only) ─────────────────────

describe("C4: the portal projection — counts only, never the order's own text", () => {
  const portals = read("convex/portals.ts");

  it("carries the client-safe order counts (active + overdue)", () => {
    expect(portals).toContain("activeOrderCount: counts.active");
    expect(portals).toContain("overdueOrderCount: counts.overdue");
    expect(portals).toContain("client-safe order compliance counts (read-only)");
  });

  it("the order's own text never enters the projection (the D8 discipline)", () => {
    const block = portals.slice(
      portals.indexOf("ROUND 1 — C4 (client-safe order status"),
      portals.indexOf("return clientMatters")
    );
    expect(block).not.toContain("description:");
    expect(block).not.toContain("reason:");
    expect(block).not.toContain("orderType");
  });
});

// ─── 4. reader coherence — the read rows feed every consumer ───────────────

describe("C4: reader coherence — the read model feeds every surface", () => {
  // the fixture-backed handler (the same harness as the C1 battery)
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
        firms: [{ _id: "f1", id: "f1", name: "C4 Chambers", product: "vega" }],
        users: [{ _id: "u-1", id: "u-1", email: "c@c4.ng", name: "Cue Ada", role: "Lawyer", firmId: "f1" }],
        sessions: [sessionRow("tok", "u-1")],
        matters: [{ _id: "m-1", id: "m-1", firmId: "f1", title: "Okoro v Eze", court: "Lagos High Court", assignedUsers: ["u-1"], nextAdjournedDate: "" }],
      },
    });
  }

  it("the read rows carry exactly the fields every surface renders (the card, the chips, the linkage)", async () => {
    const { ctx, tables } = world();
    const deadline = "2026-02-13";
    await call(recordCourtOrder, ctx, {
      sessionToken: "tok", firmId: "f1", matterId: "m-1",
      orderType: "Order", description: "Written address within 30 days of today.",
      madeOn: "2026-01-14", complianceDeadline: deadline,
      deadlineSource: "verbatim", windowDays: 30, counting: "days",
      source: "court_mode",
    });
    const res = await call(getOrdersForMatter, ctx, {
      sessionToken: "tok", firmId: "f1", matterId: "m-1",
    });
    expect(res.orders).toHaveLength(1);
    const order = res.orders[0];
    // every rendered field is present and byte-identical to the write:
    expect(order.orderType).toBe("Order");
    expect(order.description).toBe("Written address within 30 days of today.");
    expect(order.madeOn).toBe("2026-01-14");
    expect(order.complianceDeadline).toBe(deadline);
    expect(order.status).toBe("active");
    expect(order.windowDays).toBe(30);
    expect(order.counting).toBe("days");
    expect(res.events).toHaveLength(1);
    expect(res.events[0].toStatus).toBe("active");
    expect(res.overflow).toBe(false);

    // the deadline chip math — the SAME helper the surfaces and the scan use
    expect(orderDaysUntilDeadline(String(order.complianceDeadline), "2026-02-06")).toBe(7);
    expect(orderDaysUntilDeadline(String(order.complianceDeadline), "2026-02-13")).toBe(0);
    expect(orderDaysUntilDeadline(String(order.complianceDeadline), "2026-02-16")).toBe(-3);
  });

  it("after a transition, the chain row rides the read — every consumer renders the same truth", async () => {
    const { ctx, tables } = world();
    const res = await call(recordCourtOrder, ctx, {
      sessionToken: "tok", firmId: "f1", matterId: "m-1",
      orderType: "Order", description: "Costs reserved.",
      madeOn: "2026-01-14", complianceDeadline: "2026-02-13",
      deadlineSource: "verbatim", windowDays: 30, counting: "days",
    });
    await call(updateOrderStatus, ctx, {
      sessionToken: "tok", firmId: "f1", matterId: "m-1",
      orderId: res.orderId, fromStatus: "active", toStatus: "complied",
      reason: "Bill of costs filed and served.",
    });
    const read = await call(getOrdersForMatter, ctx, {
      sessionToken: "tok", firmId: "f1", matterId: "m-1",
    });
    // the card's status chip renders 'Complied' from THIS row...
    expect(read.orders[0].status).toBe("complied");
    expect(String(read.orders[0].compliedOn).slice(0, 10)).toHaveLength(10);
    // ...and the card's history list renders the chain in order, verbatim reasons
    expect(read.events.map((e: Row) => e.toStatus)).toEqual(["active", "complied"]);
    expect(read.events[1].reason).toBe("Bill of costs filed and served.");
  });
});

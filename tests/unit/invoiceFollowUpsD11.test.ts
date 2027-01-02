/**
 * Atrium D11 regression suite — `invoiceFollowUps:listFollowUps` & follow-up lifecycle.
 *
 * Exercises the REAL Convex query/mutation handlers (`(fn as any)._handler`)
 * against an in-memory Convex DB double + real `sha256Hex` session resolution:
 *   1. Staff auth, session validation, portal rejection, firm isolation.
 *   2. Empty table, single/multiple records, status filter, deterministic sort,
 *      optional/missing fields, resurfacing visibility, zero cross-firm leaks.
 *   3. Full follow-up lifecycle (open, promise_to_pay + expiry, snoozed + expiry,
 *      disputed, resolved, reopened), audit log before/after preservation, and
 *      strict accounting separation (invoices & ledger_entries untouched).
 *   4. Caller gating in Dashboard & RecoveryCentre so unauthenticated/pre-auth
 *      renders skip instead of firing `listFollowUps` without a bearer token.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { listFollowUps, setFollowUpStatus, getFollowUp } from "../../convex/invoiceFollowUps";
import { sha256Hex } from "../../convex/sha256";

const call = (fn: any, ctx: any, args: any) => (fn as any)._handler(ctx, args);

interface MemDbOptions {
  users?: any[];
  sessions?: Record<string, { userId: string; expiresAt: number; revokedAt?: number | null }>;
  followUps?: any[];
  invoices?: any[];
  ledgerEntries?: any[];
}

function makeDbCtx(opts: MemDbOptions = {}) {
  let seq = 1;
  const tables: Record<string, any[]> = {
    users: [...(opts.users || [])],
    sessions: Object.entries(opts.sessions || {}).map(([plain, s], i) => ({
      _id: `sess_${i + 1}`,
      tokenHash: sha256Hex(plain),
      ...s,
    })),
    invoice_follow_ups: [...(opts.followUps || [])],
    financial_audit_log: [],
    invoices: [...(opts.invoices || [])],
    ledger_entries: [...(opts.ledgerEntries || [])],
  };

  const matchFilters = (row: any, filters: Record<string, any>) =>
    Object.entries(filters).every(([k, v]) => row?.[k] === v);

  const db = {
    get: async (id: string) => {
      for (const rows of Object.values(tables)) {
        const hit = rows.find((r) => r._id === id);
        if (hit) return hit;
      }
      return null;
    },
    insert: async (table: string, doc: any) => {
      const _id = `${table}_${seq++}`;
      const row = { _id, _creationTime: Date.now(), ...doc };
      if (!tables[table]) tables[table] = [];
      tables[table].push(row);
      return _id;
    },
    patch: async (id: string, patch: Record<string, any>) => {
      for (const rows of Object.values(tables)) {
        const idx = rows.findIndex((r) => r._id === id);
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], ...patch };
          return;
        }
      }
    },
    query: (table: string) => {
      const rows = tables[table] || [];
      return {
        withIndex: (_idx: string, pred: (q: any) => any) => {
          const filters: Record<string, any> = {};
          const q: any = {
            eq: (field: string, value: any) => {
              filters[field] = value;
              return q;
            },
          };
          pred(q);
          const matched = () => rows.filter((r) => matchFilters(r, filters));
          return {
            first: async () => matched()[0] ?? null,
            collect: async () => [...matched()],
          };
        },
        collect: async () => [...rows],
      };
    },
  };

  return {
    ctx: { db, auth: { getUserIdentity: async () => null } },
    tables,
  };
}

const NOW = Date.now();
const STAFF_A = {
  _id: "u_staff_a",
  _creationTime: NOW,
  email: "admin.a@firm-a.test",
  firmId: "firm-a",
  role: "Admin",
  name: "Admin A",
};
const STAFF_B = {
  _id: "u_staff_b",
  _creationTime: NOW,
  email: "admin.b@firm-b.test",
  firmId: "firm-b",
  role: "Admin",
  name: "Admin B",
};
const PORTAL_A = {
  _id: "u_tenant_a",
  _creationTime: NOW,
  email: "tenant@firm-a.test",
  firmId: "firm-a",
  role: "Tenant",
  name: "Tenant A",
};

const SESSIONS = {
  "tok-staff-a": { userId: "u_staff_a", expiresAt: NOW + 3_600_000, revokedAt: null },
  "tok-staff-b": { userId: "u_staff_b", expiresAt: NOW + 3_600_000, revokedAt: null },
  "tok-portal-a": { userId: "u_tenant_a", expiresAt: NOW + 3_600_000, revokedAt: null },
  "tok-expired": { userId: "u_staff_a", expiresAt: NOW - 10_000, revokedAt: null },
  "tok-revoked": { userId: "u_staff_a", expiresAt: NOW + 3_600_000, revokedAt: NOW - 1_000 },
};

describe("D11 — invoiceFollowUps:listFollowUps backend query", () => {
  it("allows an authorised staff caller with bearer token (with or without optional email)", async () => {
    const { ctx } = makeDbCtx({
      users: [STAFF_A],
      sessions: SESSIONS,
      followUps: [],
    });

    const withoutEmail = await call(listFollowUps, ctx, {
      firmId: "firm-a",
      sessionToken: "tok-staff-a",
    });
    expect(withoutEmail).toEqual([]);

    const withEmail = await call(listFollowUps, ctx, {
      firmId: "firm-a",
      userEmail: "admin.a@firm-a.test",
      sessionToken: "tok-staff-a",
    });
    expect(withEmail).toEqual([]);
  });

  it("rejects missing, invalid, expired, and revoked authentication without swallowing errors", async () => {
    const { ctx } = makeDbCtx({ users: [STAFF_A], sessions: SESSIONS });

    await expect(call(listFollowUps, ctx, { firmId: "firm-a" })).rejects.toThrow(/Unauthenticated/i);
    await expect(call(listFollowUps, ctx, { firmId: "firm-a", sessionToken: "bogus" })).rejects.toThrow(/Unauthenticated/i);
    await expect(call(listFollowUps, ctx, { firmId: "firm-a", sessionToken: "tok-expired" })).rejects.toThrow(/Unauthenticated/i);
    await expect(call(listFollowUps, ctx, { firmId: "firm-a", sessionToken: "tok-revoked" })).rejects.toThrow(/Unauthenticated/i);
  });

  it("blocks portal callers and cross-firm access attempts", async () => {
    const { ctx } = makeDbCtx({
      users: [STAFF_A, STAFF_B, PORTAL_A],
      sessions: SESSIONS,
      followUps: [
        {
          _id: "fu_b1",
          firmId: "firm-b",
          targetType: "invoice",
          targetId: "inv-b1",
          status: "open",
          updatedAt: 100,
        },
      ],
    });

    await expect(
      call(listFollowUps, ctx, { firmId: "firm-a", sessionToken: "tok-portal-a" })
    ).rejects.toThrow(/Portal users do not have access/i);

    await expect(
      call(listFollowUps, ctx, { firmId: "firm-b", sessionToken: "tok-staff-a" })
    ).rejects.toThrow(/different firm/i);

    const aRows = await call(listFollowUps, ctx, { firmId: "firm-a", sessionToken: "tok-staff-a" });
    expect(aRows).toEqual([]);
  });

  it("handles empty, single, multiple statuses, optional/missing fields, filtering, sorting, and resurfacing", async () => {
    const { ctx } = makeDbCtx({
      users: [STAFF_A, STAFF_B],
      sessions: SESSIONS,
      followUps: [
        {
          _id: "fu_1",
          firmId: "firm-a",
          targetType: "invoice",
          targetId: "inv-1",
          status: "promise_to_pay",
          promisedPayDate: "2027-01-01",
          // intentionally omit updatedAt, note, etc. to verify null/optional safety
          createdAt: 1000,
        },
        {
          _id: "fu_2",
          firmId: "firm-a",
          targetType: "invoice",
          targetId: "inv-2",
          status: "snoozed",
          snoozedUntil: "2027-01-10",
          updatedAt: 3000,
        },
        {
          _id: "fu_3",
          firmId: "firm-a",
          targetType: "invoice",
          targetId: "inv-3",
          status: "disputed",
          disputeReason: "Meter reading mismatch",
          updatedAt: 2000,
        },
        {
          _id: "fu_4",
          firmId: "firm-a",
          targetType: "invoice",
          targetId: "inv-4",
          status: "resolved",
          updatedAt: 4000,
        },
        {
          _id: "fu_other_firm",
          firmId: "firm-b",
          targetType: "invoice",
          targetId: "inv-b9",
          status: "open",
          updatedAt: 9999,
        },
      ],
    });

    const allA = await call(listFollowUps, ctx, {
      firmId: "firm-a",
      todayISO: "2027-01-02",
      sessionToken: "tok-staff-a",
    });

    // Firm isolation & deterministic sort (fu_4: 4000, fu_2: 3000, fu_3: 2000, fu_1: createdAt 1000)
    expect(allA.map((r: any) => r._id)).toEqual(["fu_4", "fu_2", "fu_3", "fu_1"]);
    expect(allA.some((r: any) => r.firmId === "firm-b")).toBe(false);

    // Resurfacing & visibility semantics
    const byId = Object.fromEntries(allA.map((r: any) => [r._id, r]));
    expect(byId.fu_1.surface).toBe("resurface");
    expect(byId.fu_1.visible).toBe(true);
    expect(byId.fu_2.surface).toBe("waiting");
    expect(byId.fu_2.visible).toBe(false);
    expect(byId.fu_3.surface).toBe("visible");
    expect(byId.fu_3.visible).toBe(true);
    expect(byId.fu_4.surface).toBe("hidden");
    expect(byId.fu_4.visible).toBe(false);

    // Status filter
    const disputedOnly = await call(listFollowUps, ctx, {
      firmId: "firm-a",
      status: "disputed",
      todayISO: "2027-01-02",
      sessionToken: "tok-staff-a",
    });
    expect(disputedOnly).toHaveLength(1);
    expect(disputedOnly[0]._id).toBe("fu_3");
  });
});

describe("D11 — follow-up lifecycle, audit trail & accounting separation", () => {
  it("transitions through full lifecycle without altering invoice balances or GL entries", async () => {
    const invoiceSnapshot = {
      _id: "inv_row_1",
      firmId: "firm-a",
      id: "inv-100",
      invoiceNumber: "INV-100",
      total_amount: 500_000,
      amountPaid: 100_000,
      creditedAmount: 0,
      status: "Overdue",
    };
    const ledgerSnapshot = {
      _id: "gl_1",
      firmId: "firm-a",
      debitKobo: 50_000_000,
      creditKobo: 50_000_000,
    };

    const { ctx, tables } = makeDbCtx({
      users: [STAFF_A],
      sessions: SESSIONS,
      invoices: [{ ...invoiceSnapshot }],
      ledgerEntries: [{ ...ledgerSnapshot }],
    });

    const getSurface = async (todayISO: string) => {
      const rows = await call(listFollowUps, ctx, {
        firmId: "firm-a",
        todayISO,
        sessionToken: "tok-staff-a",
      });
      return rows.find((r: any) => r.targetId === "inv-100");
    };

    // 1. Open
    await call(setFollowUpStatus, ctx, {
      firmId: "firm-a",
      targetType: "invoice",
      targetId: "inv-100",
      targetNumber: "INV-100",
      status: "open",
      note: "Initial call logged",
      sessionToken: "tok-staff-a",
    });
    let row = await call(getFollowUp, ctx, {
      firmId: "firm-a",
      targetType: "invoice",
      targetId: "inv-100",
      sessionToken: "tok-staff-a",
    });
    expect(row.status).toBe("open");
    expect((await getSurface("2027-01-02")).visible).toBe(true);

    // 2. Promise to pay -> hidden before date, resurfaces after date
    await call(setFollowUpStatus, ctx, {
      firmId: "firm-a",
      targetType: "invoice",
      targetId: "inv-100",
      status: "promise_to_pay",
      promisedPayDate: "2027-01-05",
      sessionToken: "tok-staff-a",
    });
    const beforePromise = await getSurface("2027-01-04");
    expect(beforePromise.visible).toBe(false);
    const afterPromise = await getSurface("2027-01-06");
    expect(afterPromise.surface).toBe("resurface");
    expect(afterPromise.visible).toBe(true);

    // 3. Snoozed -> hidden before date, resurfaces on/after snoozedUntil
    await call(setFollowUpStatus, ctx, {
      firmId: "firm-a",
      targetType: "invoice",
      targetId: "inv-100",
      status: "snoozed",
      snoozedUntil: "2027-01-10",
      sessionToken: "tok-staff-a",
    });
    const beforeSnooze = await getSurface("2027-01-09");
    expect(beforeSnooze.visible).toBe(false);
    const onSnooze = await getSurface("2027-01-10");
    expect(onSnooze.surface).toBe("resurface");
    expect(onSnooze.visible).toBe(true);

    // 4. Disputed -> remains visible
    await call(setFollowUpStatus, ctx, {
      firmId: "firm-a",
      targetType: "invoice",
      targetId: "inv-100",
      status: "disputed",
      disputeReason: "Client questions diesel share",
      sessionToken: "tok-staff-a",
    });
    row = await getSurface("2027-01-12");
    expect(row.status).toBe("disputed");
    expect(row.visible).toBe(true);

    // 5. Resolved -> hidden from active feed
    await call(setFollowUpStatus, ctx, {
      firmId: "firm-a",
      targetType: "invoice",
      targetId: "inv-100",
      status: "resolved",
      note: "Agreed write-off pending",
      sessionToken: "tok-staff-a",
    });
    row = await getSurface("2027-01-12");
    expect(row.status).toBe("resolved");
    expect(row.visible).toBe(false);

    // 6. Reopened -> visible again
    await call(setFollowUpStatus, ctx, {
      firmId: "firm-a",
      targetType: "invoice",
      targetId: "inv-100",
      status: "open",
      note: "Reopened after write-off declined",
      sessionToken: "tok-staff-a",
    });
    row = await getSurface("2027-01-12");
    expect(row.status).toBe("open");
    expect(row.visible).toBe(true);

    // Audit trail captures before/after states
    expect(tables.financial_audit_log.length).toBe(6);
    expect(tables.financial_audit_log[1].beforeState?.status).toBe("open");
    expect(tables.financial_audit_log[1].afterState?.status).toBe("promise_to_pay");
    expect(tables.financial_audit_log[5].beforeState?.status).toBe("resolved");
    expect(tables.financial_audit_log[5].afterState?.status).toBe("open");

    // Accounting state strictly untouched
    expect(tables.invoices[0]).toEqual(invoiceSnapshot);
    expect(tables.ledger_entries[0]).toEqual(ledgerSnapshot);
  });
});

describe("D11 — Dashboard & RecoveryCentre caller gating", () => {
  it("gates listFollowUps on bearerToken (and canViewBilling on Dashboard) and fixes promise_broken filter", () => {
    const dashboardSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/Dashboard.tsx"),
      "utf8"
    );
    const recoverySrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/atrium/RecoveryCentre.tsx"),
      "utf8"
    );

    expect(dashboardSrc).toMatch(/api\.invoiceFollowUps\.listFollowUps,\s*canViewBilling\s*&&\s*coreState\?\.firmDetails\?\.id\s*&&\s*bearerToken\s*&&\s*!isDemoSession/);
    expect(recoverySrc).toMatch(/api\.invoiceFollowUps\.listFollowUps,\s*firmId\s*&&\s*bearerToken/);
    expect(recoverySrc).toContain("fu?.surface === 'resurface'");
    expect(recoverySrc).not.toContain("fu?.surfaces === true");
  });
});

/**
 * Round 2 — Workstream D2: matter applications — the sole-writer family
 * (convex/applications.ts) on the fixture-backed ctx harness, mirroring the
 * C1 court-orders battery.
 *
 * The battery pins:
 *   1. the birth transaction — application row (status 'pending', the only
 *      value recordApplication ever writes) + birth application_events row
 *      + audit row, atomic; the description/type/outcome are the lawyer's
 *      VERBATIM text, never re-worded;
 *   2. the B1 guard family — bearer-session identity, firm ownership,
 *      private-matter visibility (a caller who cannot SEE the matter cannot
 *      record on it), idempotency-key double-submit protection;
 *   3. deterministic shape validation — real calendar dates, filedOn
 *      today-or-past, the return date never precedes the filing, bounded
 *      text;
 *   4. the transitions — MANDATORY reason, stale-state rejection, the typed
 *      transition table, decidedOn/outcome only on 'decided' (and today-or-
 *      past), exactly ONE patch (the status pointer);
 *   5. the read — visibility-filtered, both id conventions, deterministic
 *      filedOn order, non-silent overflow marker at 501, the chains riding
 *      with the read;
 *   6. the source contracts — exactly ONE ctx.db.patch in the module, the
 *      api.d.ts registration, the guard's allowlist in step.
 */
import { describe, it, expect } from "vitest";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "fs";

import {
  recordApplication,
  updateApplicationStatus,
  getApplicationsForMatter,
  APPLICATION_BIRTH_STATUS,
  isAllowedApplicationTransition,
  APPLICATION_STATUSES,
} from "../../convex/applications";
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
    matter_applications: [], application_events: [],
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

const FIRM: Row = { _id: "f1", id: "f1", name: "D2 Chambers", product: "vega" };
const COUNSEL: Row = { _id: "u-1", id: "u-1", email: "counsel@d2.ng", name: "Cue Ada", role: "Lawyer", firmId: "f1" };
const PARALEGAL: Row = { _id: "u-2", id: "u-2", email: "para@d2.ng", name: "Pal Bola", role: "Paralegal", firmId: "f1" };
const OTHER_FIRM_USER: Row = { _id: "u-3", id: "u-3", email: "other@x.ng", name: "Oth Chidi", role: "Lawyer", firmId: "f2" };

// TIME-BOMB REPAIR (2026-12-30): these fixtures pinned January 2026 as "the recent
// past". By December 2026 those dates had drifted far enough that date validation
// failed on a DIFFERENT field first (e.g. a January return date read as past), and
// the suite failed on main with nothing having changed in the code under test.
// The baseline is now derived from TODAY so every assertion keeps its meaning.
const iso = (offsetDays: number): string => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offsetDays); return d.toISOString().slice(0, 10); };
const FILED = iso(-5); // filed five days ago
const RETURN = iso(20); // the court's return date, three weeks out
const DECIDED = iso(-1); // a ruling already delivered (a future decision date is refused)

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

const APP = (over: Row = {}) => ({
  sessionToken: "tok-counsel",
  firmId: "f1",
  matterId: "m-1",
  applicationType: "Motion on Notice",
  description: "Motion on notice brought pursuant to Order 39 Rule 4(1) seeking an order extending the time to file the defence.",
  filedOn: FILED,
  returnDate: RETURN,
  source: "court_mode",
  note: "Filed at the registry this morning",
  idempotencyKey: "app-key-1",
  ...over,
});

describe("D2: the typed transition table", () => {
  it("sanctions pending→decided | pending→withdrawn | decided→pending | withdrawn→pending, nothing else", () => {
    expect(isAllowedApplicationTransition("pending", "decided")).toBe(true);
    expect(isAllowedApplicationTransition("pending", "withdrawn")).toBe(true);
    expect(isAllowedApplicationTransition("decided", "pending")).toBe(true);
    expect(isAllowedApplicationTransition("withdrawn", "pending")).toBe(true);
    expect(isAllowedApplicationTransition("decided", "withdrawn")).toBe(false);
    expect(isAllowedApplicationTransition("withdrawn", "decided")).toBe(false);
    expect(isAllowedApplicationTransition("pending", "pending")).toBe(false);
  });

  it("the vocabulary is pending | decided | withdrawn and birth is 'pending'", () => {
    expect(APPLICATION_STATUSES).toEqual(["pending", "decided", "withdrawn"]);
    expect(APPLICATION_BIRTH_STATUS).toBe("pending");
  });
});

describe("D2: recordApplication — the three-write transaction", () => {
  it("lands the application row, the birth event row and the audit row atomically", async () => {
    const { ctx, tables } = world();
    const res = await call(recordApplication, ctx, APP());

    expect(res.success).toBe(true);
    expect(res.duplicate).toBe(false);
    expect(res.status).toBe(APPLICATION_BIRTH_STATUS);

    // 1. the application row — verbatim description, birth status
    expect(tables.matter_applications).toHaveLength(1);
    const a = tables.matter_applications[0];
    expect(a.matterId).toBe("m-1");
    expect(a.applicationType).toBe("Motion on Notice");
    expect(a.description).toBe(APP().description); // verbatim — never re-worded
    expect(a.filedOn).toBe(FILED);
    expect(a.returnDate).toBe(RETURN);
    expect(a.status).toBe("pending");
    expect(a.decidedOn).toBe(null);
    expect(a.outcome).toBe(null);
    expect(a.recordedById).toBe("u-1");
    expect(a.recordedByName).toBe("Cue Ada");
    expect(a.source).toBe("court_mode");
    expect(a.idempotencyKey).toBe("app-key-1");

    // 2. the birth event row — the chain's first link (fromStatus null)
    expect(tables.application_events).toHaveLength(1);
    const e = tables.application_events[0];
    expect(e.applicationId).toBe(String(a._id));
    expect(e.fromStatus).toBe(null);
    expect(e.toStatus).toBe("pending");
    expect(e.reason).toBe("Filed at the registry this morning");
    expect(e.actorId).toBe("u-1");

    // 3. the audit row
    expect(tables.firmActivity).toHaveLength(1);
    expect(tables.firmActivity[0].action).toBe("Recorded a filed application");
    expect(tables.firmActivity[0].matterId).toBe("m-1");
  });

  it("an empty optional note births with the default reason", async () => {
    const { ctx, tables } = world();
    await call(recordApplication, ctx, APP({ note: "" }));
    expect(tables.application_events[0].reason).toBe("Application recorded");
  });

  it("is idempotent — a retried double-submit writes nothing new", async () => {
    const { ctx, tables } = world();
    const first = await call(recordApplication, ctx, APP());
    const again = await call(recordApplication, ctx, APP());
    expect(again.duplicate).toBe(true);
    expect(String(again.applicationId)).toBe(String(first.applicationId));
    expect(tables.matter_applications).toHaveLength(1);
    expect(tables.application_events).toHaveLength(1);
  });

  it("cross-firm callers are refused", async () => {
    const { ctx, tables } = world();
    await expect(
      call(recordApplication, ctx, APP({ sessionToken: "tok-other" }))
    ).rejects.toThrow(/Unauthorized|only record applications on matters in your own firm/i);
    expect(tables.matter_applications).toHaveLength(0);
  });

  it("a matter outside the firm is not found", async () => {
    const { ctx } = world();
    await expect(
      call(recordApplication, ctx, APP({ matterId: "m-x" }))
    ).rejects.toThrow(/not found in this firm/i);
  });

  it("a private matter refuses a caller who cannot see it (the B1 write-side rule)", async () => {
    const { ctx, tables } = world();
    await expect(
      call(recordApplication, ctx, APP({ matterId: "m-2", sessionToken: "tok-para" }))
    ).rejects.toThrow(/restricted/i);
    expect(tables.matter_applications).toHaveLength(0);
  });

  it("a private matter accepts its assigned lawyer", async () => {
    const { ctx, tables } = world();
    const res = await call(recordApplication, ctx, APP({ matterId: "m-2" }));
    expect(res.success).toBe(true);
    expect(tables.matter_applications).toHaveLength(1);
  });

  it("refuses a blank description — an application records what was moved", async () => {
    const { ctx } = world();
    await expect(call(recordApplication, ctx, APP({ description: "   " }))).rejects.toThrow(/text is required/i);
  });

  it("refuses a description over 20,000 characters", async () => {
    const { ctx } = world();
    await expect(call(recordApplication, ctx, APP({ description: "x".repeat(20001) }))).rejects.toThrow(/20,000-character limit/i);
  });

  it("refuses an application type over 200 characters", async () => {
    const { ctx } = world();
    await expect(call(recordApplication, ctx, APP({ applicationType: "t".repeat(201) }))).rejects.toThrow(/200-character limit/i);
  });

  it("refuses a malformed filing date", async () => {
    const { ctx } = world();
    await expect(call(recordApplication, ctx, APP({ filedOn: "2026-02-30" }))).rejects.toThrow(/real calendar date/i);
  });

  it("refuses a future filing date — an unfiled application cannot be recorded", async () => {
    const { ctx } = world();
    await expect(call(recordApplication, ctx, APP({ filedOn: iso(30) }))).rejects.toThrow(/in the future/i);
  });

  it("refuses a malformed return date", async () => {
    const { ctx } = world();
    await expect(call(recordApplication, ctx, APP({ returnDate: "junk" }))).rejects.toThrow(/real calendar date/i);
  });

  it("refuses a return date before the filing", async () => {
    const { ctx } = world();
    await expect(call(recordApplication, ctx, APP({ returnDate: iso(-6) }))).rejects.toThrow(/cannot precede the day the application was filed/i);
  });

  it("accepts a return date far in the future — the court's own date, recorded as given", async () => {
    const { ctx, tables } = world();
    const res = await call(recordApplication, ctx, APP({ returnDate: "2027-06-01" }));
    expect(res.success).toBe(true);
    expect(tables.matter_applications[0].returnDate).toBe("2027-06-01");
  });

  it("a cross-matter proceeding linkage is refused", async () => {
    const { ctx, tables } = world();
    tables.proceedings.push({ _id: "p-9", firmId: "f1", matterId: "m-3", sittingDate: FILED });
    await expect(call(recordApplication, ctx, APP({ proceedingId: "p-9" }))).rejects.toThrow(/cannot cite a sitting that did not happen/i);
  });

  it("a valid proceeding linkage rides the birth", async () => {
    const { ctx, tables } = world();
    tables.proceedings.push({ _id: "p-1", firmId: "f1", matterId: "m-1", sittingDate: FILED });
    const res = await call(recordApplication, ctx, APP({ proceedingId: "p-1" }));
    expect(res.success).toBe(true);
    expect(tables.matter_applications[0].proceedingId).toBe("p-1");
  });
});

describe("D2: updateApplicationStatus — the only path a status changes", () => {
  async function born(over: Row = {}) {
    const w = world();
    const res = await call(recordApplication, w.ctx, APP(over));
    return { w, id: String(res.applicationId) };
  }

  it("decides the application: the chain row + the status pointer + the outcome (verbatim)", async () => {
    const { w, id } = await born();
    const { ctx, tables } = w;
    const res = await call(updateApplicationStatus, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "decided",
      reason: "Court granted the extension as prayed",
      decidedOn: DECIDED,
      outcome: "Application granted; time extended to 2026-03-01.",
    });
    expect(res.success).toBe(true);
    expect(res.status).toBe("decided");
    expect(res.decidedOn).toBe(DECIDED);

    expect(tables.application_events).toHaveLength(2);
    const e = tables.application_events[1];
    expect(e.fromStatus).toBe("pending");
    expect(e.toStatus).toBe("decided");
    expect(e.reason).toBe("Court granted the extension as prayed");
    expect(e.decidedOn).toBe(DECIDED);

    const a = tables.matter_applications.find((r: any) => String(r._id) === id)!;
    expect(a.status).toBe("decided");
    expect(a.decidedOn).toBe(DECIDED);
    expect(a.outcome).toBe("Application granted; time extended to 2026-03-01.");
  });

  it("a decided change without decidedOn defaults to today in Lagos", async () => {
    const { w, id } = await born();
    const res = await call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "decided",
      reason: "Ruling delivered today",
    });
    const today = new Date(Date.now() + 60 * 60 * 1000).toISOString().slice(0, 10);
    expect(res.decidedOn).toBe(today);
  });

  it("a future decision date is refused", async () => {
    const { w, id } = await born();
    await expect(call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "decided",
      reason: "nonsense", decidedOn: "2027-06-01",
    })).rejects.toThrow(/in the future/i);
  });

  it("a decision date must be a real calendar date", async () => {
    const { w, id } = await born();
    await expect(call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "decided",
      reason: "x", decidedOn: "2026-02-30",
    })).rejects.toThrow(/real calendar date/i);
  });

  it("the MANDATORY reason — a blank reason is refused, nothing lands", async () => {
    const { w, id } = await born();
    const { tables } = w;
    await expect(call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "withdrawn", reason: "   ",
    })).rejects.toThrow(/reason is required/i);
    expect(tables.application_events).toHaveLength(1); // birth only
    expect(tables.matter_applications.find((r: any) => String(r._id) === id)!.status).toBe("pending");
  });

  it("a reason over 2,000 characters is refused", async () => {
    const { w, id } = await born();
    await expect(call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "withdrawn", reason: "r".repeat(2001),
    })).rejects.toThrow(/2,000-character limit/i);
  });

  it("a decision date or outcome on a non-decided change is refused", async () => {
    const { w, id } = await born();
    await expect(call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "withdrawn",
      reason: "withdrawing", decidedOn: DECIDED,
    })).rejects.toThrow(/only carried on a 'decided' change/i);
  });

  it("an outcome over the limit is refused", async () => {
    const { w, id } = await born();
    await expect(call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "decided",
      reason: "ruling", outcome: "o".repeat(20001),
    })).rejects.toThrow(/20,000-character limit/i);
  });

  it("stale-state: a fromStatus that no longer matches is refused (no double-apply)", async () => {
    const { w, id } = await born();
    await call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "decided", reason: "granted",
    });
    await expect(call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "withdrawn", reason: "late",
    })).rejects.toThrow(/is 'decided', not 'pending'/i);
  });

  it("a same-status change is a no-op refusal", async () => {
    const { w, id } = await born();
    await expect(call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "pending", reason: "same",
    })).rejects.toThrow(/no-op/i);
  });

  it("an unsanctioned transition is refused", async () => {
    const { w, id } = await born();
    await call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "withdrawn", reason: "pulled",
    });
    await expect(call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "withdrawn", toStatus: "decided", reason: "skip",
    })).rejects.toThrow(/not a sanctioned transition/i);
  });

  it("corrections are honest: decided→pending lands with a reason", async () => {
    const { w, id } = await born();
    const { ctx, tables } = w;
    await call(updateApplicationStatus, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "decided", reason: "granted",
    });
    const res = await call(updateApplicationStatus, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
      applicationId: id, fromStatus: "decided", toStatus: "pending",
      reason: "Recorded against the wrong application — correcting",
    });
    expect(res.status).toBe("pending");
    const a = tables.matter_applications.find((r: any) => String(r._id) === id)!;
    expect(a.status).toBe("pending");
    expect(a.decidedOn).toBe(null);
    expect(a.outcome).toBe(null);
    expect(tables.application_events).toHaveLength(3);
    expect(tables.application_events[2].toStatus).toBe("pending");
    expect(tables.application_events[2].reason).toContain("correcting");
  });

  it("an application on another matter (or firm) is not updatable through this path", async () => {
    const { w, id } = await born();
    await expect(call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-3",
      applicationId: id, fromStatus: "pending", toStatus: "decided", reason: "x",
    })).rejects.toThrow(/not found on this matter in this firm/i);
    await expect(call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-counsel", firmId: "f2", matterId: "m-1",
      applicationId: id, fromStatus: "pending", toStatus: "decided", reason: "x",
    })).rejects.toThrow(/Unauthorized|only update applications on matters in your own firm/i);
  });

  it("the transition on a private matter refuses an invisible caller", async () => {
    const { w, id } = await born({ matterId: "m-2" });
    await expect(call(updateApplicationStatus, w.ctx, {
      sessionToken: "tok-para", firmId: "f1", matterId: "m-2",
      applicationId: id, fromStatus: "pending", toStatus: "decided", reason: "x",
    })).rejects.toThrow(/restricted/i);
  });
});

describe("D2: getApplicationsForMatter — the visibility-filtered read", () => {
  it("returns the matter's applications newest-filed first with their chains riding", async () => {
    const { ctx } = world();
    await call(recordApplication, ctx, APP({ filedOn: iso(-10), idempotencyKey: "k1" }));
    await call(recordApplication, ctx, APP({ filedOn: iso(-2), idempotencyKey: "k2" }));
    const res = await call(getApplicationsForMatter, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
    });
    expect(res.applications).toHaveLength(2);
    expect(res.applications[0].filedOn).toBe(iso(-2));
    expect(res.applications[1].filedOn).toBe(iso(-10));
    expect(res.events).toHaveLength(2);
    expect(res.overflow).toBe(false);
  });

  it("a caller who cannot see the private matter gets an empty read — never a confirmation", async () => {
    const { ctx } = world();
    await call(recordApplication, ctx, APP({ matterId: "m-2", idempotencyKey: "k3" }));
    const res = await call(getApplicationsForMatter, ctx, {
      sessionToken: "tok-para", firmId: "f1", matterId: "m-2",
    });
    expect(res.applications).toEqual([]);
    expect(res.events).toEqual([]);
  });

  it("cross-firm reads are refused", async () => {
    const { ctx } = world();
    await expect(call(getApplicationsForMatter, ctx, {
      sessionToken: "tok-other", firmId: "f1", matterId: "m-1",
    })).rejects.toThrow(/Unauthorized|only read applications for matters in your own firm/i);
  });

  it("the overflow marker is non-silent at 501 rows", async () => {
    const { ctx } = world();
    for (let i = 0; i < 501; i++) {
      await ctx.db.insert("matter_applications", {
        firmId: "f1", matterId: "m-1", description: `app ${i}`,
        filedOn: FILED, status: "pending",
        id: `a-${i}`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      });
    }
    const res = await call(getApplicationsForMatter, ctx, {
      sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1",
    });
    expect(res.overflow).toBe(true);
    expect(res.applications).toHaveLength(500);
  });
});

describe("D2: the source contracts", () => {
  const read = (p: string) => readFileSync(resolvePath(repoRoot, p), "utf8");

  it("exactly ONE ctx.db.patch in the whole module — the status pointer", () => {
    const src = read("convex/applications.ts");
    const patches = src.match(/ctx\.db\.patch\(/g) ?? [];
    expect(patches.length).toBe(1);
    expect(src).toContain("status: toStatus");
    expect(src).toContain("status: APPLICATION_BIRTH_STATUS");
  });

  it("the chain rows are insert-only — the module never patches application_events", () => {
    const src = read("convex/applications.ts");
    expect(src).toContain('insert("application_events"');
    expect(src).not.toContain('patch("application_events"');
  });

  it("the applications module is registered in the generated api", () => {
    const apiSrc = read("convex/_generated/api.d.ts");
    expect(apiSrc).toContain('import type * as applications from "../applications.js";');
    expect(apiSrc).toContain("applications: typeof applications;");
  });

  it("the guard's allowlist is in step with the source", () => {
    const allowlist = JSON.parse(read("convex/applicationWriters.allowlist.json"));
    expect(Object.keys(allowlist.convex)).toContain("applications");
    expect(Object.keys(allowlist.src)).toContain("hooks/useApplications.ts");
  });
});

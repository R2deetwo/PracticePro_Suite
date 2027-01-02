/**
 * Round 2 — Workstream D3: kobo fee templates + fee entries
 * (convex/fees.ts) on the fixture-backed ctx harness.
 *
 * The battery pins:
 *   1. THE KOBO DISCIPLINE — integer kobo or refused: floats rejected,
 *      negatives rejected, the ₦1bn ceiling enforced; the client family
 *      converts with toKobo BEFORE submit (naira never travels);
 *   2. the schedules are FIRM-AUTHORED and seeded EMPTY — the court filing
 *      fees of Nigeria are nowhere hardcoded (the anti-fabrication rule);
 *   3. the B1 guard family — bearer identity, firm ownership on templates
 *      AND entries, private-matter visibility on entry writes/reads,
 *      idempotency-key double-submit protection;
 *   4. date discipline — real calendar dates, incurredOn today-or-past,
 *      paidOn today-or-past AND ≥ incurredOn;
 *   5. the template linkage is real-or-refused (same firm);
 *   6. the read — visibility-filtered, both id conventions, deterministic
 *      newest-incurred order, overflow at 501;
 *   7. the money fence — the module writes NO financial-table row and
 *      never touches the invoice machinery.
 */
import { describe, it, expect } from "vitest";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "fs";

import {
  saveFeeTemplate,
  setFeeTemplateActive,
  listFeeTemplates,
  recordFeeEntry,
  getFeeEntriesForMatter,
  assertKoboAmount,
  MAX_FEE_KOBO,
} from "../../convex/fees";
import { hashSessionToken } from "../../convex/sessions";
import { toKobo, fromKobo } from "../../src/utils/money";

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
    fee_templates: [], fee_entries: [],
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

const FIRM: Row = { _id: "f1", id: "f1", name: "D3 Chambers", product: "vega" };
const COUNSEL: Row = { _id: "u-1", id: "u-1", email: "counsel@d3.ng", name: "Cue Ada", role: "Lawyer", firmId: "f1" };
const PARALEGAL: Row = { _id: "u-2", id: "u-2", email: "para@d3.ng", name: "Pal Bola", role: "Paralegal", firmId: "f1" };
const OTHER_FIRM_USER: Row = { _id: "u-3", id: "u-3", email: "other@x.ng", name: "Oth Chidi", role: "Lawyer", firmId: "f2" };

// TIME-BOMB REPAIR (2026-12-30): these fixtures pinned January 2026 as "the recent
// past". By December 2026 those dates had drifted far enough that date validation
// failed on a DIFFERENT field first (e.g. a January return date read as past), and
// the suite failed on main with nothing having changed in the code under test.
// The baseline is now derived from TODAY so every assertion keeps its meaning.
const iso = (offsetDays: number): string => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offsetDays); return d.toISOString().slice(0, 10); };
const INCURRED = iso(-5); // incurred five days ago
const PAID = iso(-1); // paid yesterday, after incurred, not in the future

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
          court: "Lagos High Court", assignedUsers: ["u-1"], nextAdjournedDate: "",
        },
        {
          _id: "m-2", id: "m-2", firmId: "f1", title: "Secret Brief v State",
          isPrivate: true, assignedUsers: ["u-1"], nextAdjournedDate: "",
        },
        {
          _id: "m-3", id: "m-3", firmId: "f1", title: "Ariyo v Bank",
          isPrivate: false, assignedUsers: ["u-1", "u-2"], nextAdjournedDate: "",
        },
      ],
    },
  });
}

const TPL = (over: Row = {}) => ({
  sessionToken: "tok-counsel",
  firmId: "f1",
  name: "Filing fee — originating process",
  category: "Filing",
  amountKobo: 5_000_000, // ₦50,000.00
  description: "The firm's own figure for filing an originating process.",
  ...over,
});

const ENTRY = (over: Row = {}) => ({
  sessionToken: "tok-counsel",
  firmId: "f1",
  matterId: "m-1",
  templateId: undefined,
  label: "Filing fee — originating process",
  amountKobo: 5_000_000,
  incurredOn: INCURRED,
  paidOn: PAID,
  notes: "Paid at the registry",
  idempotencyKey: "fee-key-1",
  ...over,
});

describe("D3: the kobo gate (assertKoboAmount)", () => {
  it("accepts integer kobo only", () => {
    expect(assertKoboAmount(5_000_000, "amount")).toBe(5_000_000);
    expect(assertKoboAmount(0, "amount")).toBe(0);
  });

  it("rejects floats — no fractional kobo exists", () => {
    expect(() => assertKoboAmount(1050.5, "amount")).toThrow(/integer number of kobo/);
    expect(() => assertKoboAmount(99.99, "amount")).toThrow(/integer number of kobo/);
  });

  it("rejects non-numbers and negatives", () => {
    expect(() => assertKoboAmount("5000" as any, "amount")).toThrow(/must be a number of kobo/);
    expect(() => assertKoboAmount(NaN, "amount")).toThrow(/must be a number of kobo/);
    expect(() => assertKoboAmount(-1, "amount")).toThrow(/not a credit note/);
  });

  it("enforces the ₦1bn ceiling", () => {
    expect(MAX_FEE_KOBO).toBe(100_000_000_000);
    expect(() => assertKoboAmount(MAX_FEE_KOBO + 1, "amount")).toThrow(/ceiling/);
  });

  it("the house converters agree with the gate (toKobo/fromKobo round-trip)", () => {
    expect(toKobo(50000)).toBe(5_000_000);
    expect(toKobo(0.1 + 0.2)).toBe(30); // the float trap, dodged
    expect(fromKobo(5_000_000)).toBe(50000);
  });
});

describe("D3: saveFeeTemplate — the firm authors its own schedule", () => {
  it("seeds EMPTY: no preset court fees exist anywhere in the module", () => {
    const src = readFileSync(resolvePath(repoRoot, "convex/fees.ts"), "utf8");
    // the anti-fabrication rule: the module hardcodes NO fee amounts
    expect(src).not.toMatch(/FILING_FEE|filing_fee_amount|PRESET_FEES/);
  });

  it("creates the template with the kobo amount as given", async () => {
    const { ctx, tables } = world();
    const res = await call(saveFeeTemplate, ctx, TPL());
    expect(res.success).toBe(true);
    expect(res.updated).toBe(false);
    expect(tables.fee_templates).toHaveLength(1);
    const t = tables.fee_templates[0];
    expect(t.name).toBe("Filing fee — originating process");
    expect(t.amountKobo).toBe(5_000_000);
    expect(t.isActive).toBe(true);
    expect(t.createdByName).toBe("Cue Ada");
    expect(tables.firmActivity[0].action).toBe("Added a fee template");
  });

  it("persists firm-selected charge type and billing timing", async () => {
    const { ctx, tables } = world();
    await call(saveFeeTemplate, ctx, TPL({
      feeKind: "professional_fee",
      billingTiming: "pre_appearance",
    }));
    expect(tables.fee_templates[0]).toMatchObject({
      feeKind: "professional_fee",
      billingTiming: "pre_appearance",
    });
  });

  it("updates an existing template (firm-owned only)", async () => {
    const { ctx, tables } = world();
    const res = await call(saveFeeTemplate, ctx, TPL());
    const updated = await call(saveFeeTemplate, ctx, TPL({ templateId: String(res.templateId), name: "Filing fee (updated)", amountKobo: 6_000_000 }));
    expect(updated.updated).toBe(true);
    expect(tables.fee_templates).toHaveLength(1);
    expect(tables.fee_templates[0].name).toBe("Filing fee (updated)");
    expect(tables.fee_templates[0].amountKobo).toBe(6_000_000);
  });

  it("cross-firm template updates are refused", async () => {
    const { ctx } = world();
    const res = await call(saveFeeTemplate, ctx, TPL());
    await expect(call(saveFeeTemplate, ctx, TPL({ sessionToken: "tok-other", templateId: String(res.templateId) }))).rejects.toThrow(/not found in this firm|Unauthorized/i);
  });

  it("refuses a blank name, an over-limit name, and bad amounts", async () => {
    const { ctx } = world();
    await expect(call(saveFeeTemplate, ctx, TPL({ name: "  " }))).rejects.toThrow(/needs a name/);
    await expect(call(saveFeeTemplate, ctx, TPL({ name: "x".repeat(201) }))).rejects.toThrow(/200-character limit/);
    await expect(call(saveFeeTemplate, ctx, TPL({ amountKobo: 5000.5 }))).rejects.toThrow(/integer number of kobo/);
    await expect(call(saveFeeTemplate, ctx, TPL({ amountKobo: -5 }))).rejects.toThrow(/not a credit note/);
  });
});

describe("D3: setFeeTemplateActive + listFeeTemplates", () => {
  it("soft-disables and re-enables — never a hard delete", async () => {
    const { ctx, tables } = world();
    const res = await call(saveFeeTemplate, ctx, TPL());
    await call(setFeeTemplateActive, ctx, { sessionToken: "tok-counsel", firmId: "f1", templateId: String(res.templateId), isActive: false });
    expect(tables.fee_templates[0].isActive).toBe(false);
    await call(setFeeTemplateActive, ctx, { sessionToken: "tok-counsel", firmId: "f1", templateId: String(res.templateId), isActive: true });
    expect(tables.fee_templates[0].isActive).toBe(true);
    expect(tables.fee_templates).toHaveLength(1); // still there
  });

  it("lists active-first, name-ascending, deterministic", async () => {
    const { ctx } = world();
    await call(saveFeeTemplate, ctx, TPL({ name: "Service fee", amountKobo: 1_000_000 }));
    const z = await call(saveFeeTemplate, ctx, TPL({ name: "Archived fee", amountKobo: 2_000_000 }));
    await call(setFeeTemplateActive, ctx, { sessionToken: "tok-counsel", firmId: "f1", templateId: String(z.templateId), isActive: false });
    await call(saveFeeTemplate, ctx, TPL({ name: "Filing fee", amountKobo: 5_000_000 }));
    const res = await call(listFeeTemplates, ctx, { sessionToken: "tok-counsel", firmId: "f1" });
    expect(res.templates.map((t: any) => t.name)).toEqual(["Filing fee", "Service fee", "Archived fee"]);
  });

  it("cross-firm reads are refused", async () => {
    const { ctx } = world();
    await expect(call(listFeeTemplates, ctx, { sessionToken: "tok-other", firmId: "f1" })).rejects.toThrow(/Unauthorized|only read fee templates for your own firm/i);
  });
});

describe("D3: recordFeeEntry — the per-matter record", () => {
  it("lands the entry + the audit row atomically; kobo as given", async () => {
    const { ctx, tables } = world();
    const res = await call(recordFeeEntry, ctx, ENTRY());
    expect(res.success).toBe(true);
    expect(res.duplicate).toBe(false);
    expect(res.amountKobo).toBe(5_000_000);
    expect(tables.fee_entries).toHaveLength(1);
    const e = tables.fee_entries[0];
    expect(e.matterId).toBe("m-1");
    expect(e.label).toBe("Filing fee — originating process");
    expect(e.amountKobo).toBe(5_000_000);
    expect(e.incurredOn).toBe(INCURRED);
    expect(e.paidOn).toBe(PAID);
    expect(e.recordedByName).toBe("Cue Ada");
    expect(tables.firmActivity[0].action).toBe("Recorded a fee");
  });

  it("persists pre-appearance requirements and rejects unknown workflow labels", async () => {
    const { ctx, tables } = world();
    await call(recordFeeEntry, ctx, ENTRY({
      feeKind: "professional_fee",
      billingTiming: "pre_appearance",
    }));
    expect(tables.fee_entries[0]).toMatchObject({
      feeKind: "professional_fee",
      billingTiming: "pre_appearance",
      requiresPreAppearance: true,
    });

    await expect(call(recordFeeEntry, ctx, ENTRY({
      idempotencyKey: "bad-kind",
      feeKind: "unknown",
    }))).rejects.toThrow(/Choose Professional fee or Reimbursable disbursement/);
    await expect(call(recordFeeEntry, ctx, ENTRY({
      idempotencyKey: "bad-timing",
      billingTiming: "unknown",
    }))).rejects.toThrow(/valid billing timing/);
  });

  it("is idempotent — a retried double-submit writes nothing new", async () => {
    const { ctx, tables } = world();
    const first = await call(recordFeeEntry, ctx, ENTRY());
    const again = await call(recordFeeEntry, ctx, ENTRY());
    expect(again.duplicate).toBe(true);
    expect(String(again.entryId)).toBe(String(first.entryId));
    expect(tables.fee_entries).toHaveLength(1);
  });

  it("a private matter refuses an invisible caller (the money door, too)", async () => {
    const { ctx, tables } = world();
    await expect(call(recordFeeEntry, ctx, ENTRY({ matterId: "m-2", sessionToken: "tok-para" }))).rejects.toThrow(/restricted/i);
    expect(tables.fee_entries).toHaveLength(0);
  });

  it("refuses blank labels, float amounts, and over-limit notes", async () => {
    const { ctx } = world();
    await expect(call(recordFeeEntry, ctx, ENTRY({ label: "  " }))).rejects.toThrow(/needs a label/);
    await expect(call(recordFeeEntry, ctx, ENTRY({ amountKobo: 123.45 }))).rejects.toThrow(/integer number of kobo/);
    await expect(call(recordFeeEntry, ctx, ENTRY({ notes: "n".repeat(2001) }))).rejects.toThrow(/2,000-character limit/);
  });

  it("date discipline: real calendar dates, incurred today-or-past, paid ≥ incurred and today-or-past", async () => {
    const { ctx } = world();
    await expect(call(recordFeeEntry, ctx, ENTRY({ incurredOn: "2026-02-30" }))).rejects.toThrow(/real calendar date/i);
    await expect(call(recordFeeEntry, ctx, ENTRY({ incurredOn: iso(30) }))).rejects.toThrow(/in the future/i);
    await expect(call(recordFeeEntry, ctx, ENTRY({ paidOn: "junk" }))).rejects.toThrow(/real calendar date/i);
    await expect(call(recordFeeEntry, ctx, ENTRY({ paidOn: iso(60) }))).rejects.toThrow(/in the future/i);
    await expect(call(recordFeeEntry, ctx, ENTRY({ paidOn: iso(-6) }))).rejects.toThrow(/cannot precede the day the fee was incurred/i);
  });

  it("a cross-firm template linkage is refused", async () => {
    const { ctx, tables } = world();
    const other = await call(saveFeeTemplate, ctx, TPL({ sessionToken: "tok-other", firmId: "f2" }));
    await expect(call(recordFeeEntry, ctx, ENTRY({ templateId: String(other.templateId) }))).rejects.toThrow(/cannot cite a template the firm never authored/i);
    expect(tables.fee_entries).toHaveLength(0);
  });

  it("a valid template linkage rides the entry", async () => {
    const { ctx, tables } = world();
    const t = await call(saveFeeTemplate, ctx, TPL());
    const res = await call(recordFeeEntry, ctx, ENTRY({ templateId: String(t.templateId) }));
    expect(res.success).toBe(true);
    expect(tables.fee_entries[0].templateId).toBe(String(t.templateId));
  });

  it("cross-firm entry writes are refused", async () => {
    const { ctx, tables } = world();
    await expect(call(recordFeeEntry, ctx, ENTRY({ sessionToken: "tok-other" }))).rejects.toThrow(/Unauthorized|only record fees on matters in your own firm/i);
    expect(tables.fee_entries).toHaveLength(0);
  });
});

describe("D3: getFeeEntriesForMatter — the visibility-filtered read", () => {
  it("returns the matter's entries newest-incurred first", async () => {
    const { ctx } = world();
    await call(recordFeeEntry, ctx, ENTRY({ incurredOn: iso(-10), idempotencyKey: "k1" }));
    await call(recordFeeEntry, ctx, ENTRY({ incurredOn: iso(-3), paidOn: iso(-2), idempotencyKey: "k2" }));
    const res = await call(getFeeEntriesForMatter, ctx, { sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1" });
    expect(res.entries).toHaveLength(2);
    expect(res.entries[0].incurredOn).toBe(iso(-3));
    expect(res.overflow).toBe(false);
  });

  it("an invisible caller gets an empty read — never a confirmation", async () => {
    const { ctx } = world();
    await call(recordFeeEntry, ctx, ENTRY({ matterId: "m-2", idempotencyKey: "k3" }));
    const res = await call(getFeeEntriesForMatter, ctx, { sessionToken: "tok-para", firmId: "f1", matterId: "m-2" });
    expect(res.entries).toEqual([]);
  });

  it("the overflow marker is non-silent at 501 rows", async () => {
    const { ctx } = world();
    for (let i = 0; i < 501; i++) {
      await ctx.db.insert("fee_entries", {
        firmId: "f1", matterId: "m-1", label: `fee ${i}`,
        amountKobo: 100, incurredOn: INCURRED, status: undefined,
        id: `e-${i}`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      });
    }
    const res = await call(getFeeEntriesForMatter, ctx, { sessionToken: "tok-counsel", firmId: "f1", matterId: "m-1" });
    expect(res.overflow).toBe(true);
    expect(res.entries).toHaveLength(500);
  });
});

describe("D3: the money fence — the module never touches the ledger", () => {
  it("writes NO financial-table row (invoices, wallets, trust, ledger)", () => {
    const raw = readFileSync(resolvePath(repoRoot, "convex/fees.ts"), "utf8");
    // comment-stripped (the guard's own discipline) — prose mentions are honest, code is not
    const src = raw
      .replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length))
      .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
    for (const table of ["invoices", "wallet_transactions", "trust_transactions", "ledger_entries", "financial_audit_log"]) {
      expect(src).not.toContain(`insert("${table}"`);
    }
    expect(src).not.toContain("invoiceFence");
  });

  it("the source contracts: both write paths carry the kobo gate; the api registration is in", () => {
    const src = readFileSync(resolvePath(repoRoot, "convex/fees.ts"), "utf8");
    expect((src.match(/assertKoboAmount\(/g) ?? []).length).toBeGreaterThanOrEqual(2);
    const apiSrc = readFileSync(resolvePath(repoRoot, "convex/_generated/api.d.ts"), "utf8");
    expect(apiSrc).toContain('import type * as fees from "../fees.js";');
    expect(apiSrc).toContain("fees: typeof fees;");
  });

  it("the client family converts naira with toKobo BEFORE submit — naira never travels", () => {
    const hooks = readFileSync(resolvePath(repoRoot, "src/hooks/useFees.ts"), "utf8");
    expect(hooks).toContain('import { toKobo } from "../utils/money";');
    // 2 online paths + 1 offline queue path (Offline-First 2027-01-02) — kobo before it is queued, as online
    expect((hooks.match(/toKobo\(args\.amountNaira\)/g) ?? []).length).toBe(3);
  });
});

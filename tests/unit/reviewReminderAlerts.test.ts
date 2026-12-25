/**
 * UI polish round (owner spec): review alerts — banners, notifications and
 * the completion discipline.
 *
 * The battery pins:
 *   1. THE PURE HELPERS (legalCourtReminderLogic.ts): the 3/2/1/0 +
 *      overdue ladder; the Lagos day-key anchor; the title/message
 *      templates;
 *   2. THE SCAN (proactive.ts sendReviewReminders, real handler on the
 *      filter-aware fixture ctx): fires pre-due / due-day / overdue
 *      passes; skips dismissed, cleared, quiet-window and empty-roster
 *      reminders; dedupes same-day re-scans; re-notifies on reschedule;
 *      recipients exactly the matter's roster; NO WhatsApp row is ever
 *      written (in-app only) and NO tier gate excludes a firm;
 *   3. THE COMPLETION DISCIPLINE (the client): "Mark as reviewed"
 *      COMPLETES (dismissed + completedAt stamp, toast feedback) and is
 *      available in every state, vs "Clear" which deletes the reminder
 *      with no completion record — pinned on the chip, the banner and the
 *      dashboard widget;
 *   4. THE BANNER: the matter-detail banner renders for overdue/imminent
 *      (≤ 3 days) reviews only, role="alert", with both actions and the
 *      explained difference;
 *   5. source contracts: the cron slot (06:20 UTC), the scan's wiring.
 */
import { describe, it, expect } from "vitest";
import { resolve as resolvePath, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "fs";

import {
  reviewReminderMilestoneFor,
  lagosDayKeyOfIso,
  buildReviewReminderTitle,
  buildReviewReminderMessage,
} from "../../convex/legalCourtReminderLogic";
import { sendReviewReminders } from "../../convex/proactive";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, "../..");
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), "utf8");

type Row = Record<string, any>;

// ── 1. the pure helpers ─────────────────────────────────────────────────────

describe("review alerts — the pure helpers", () => {
  it("the ladder fires 3/2/1 days before, on the day, and EVERY overdue day", () => {
    expect(reviewReminderMilestoneFor(3)).toEqual({ kind: "pre", offset: 3, label: "in 3 days" });
    expect(reviewReminderMilestoneFor(2)).toEqual({ kind: "pre", offset: 2, label: "in 2 days" });
    expect(reviewReminderMilestoneFor(1)).toEqual({ kind: "pre", offset: 1, label: "tomorrow" });
    expect(reviewReminderMilestoneFor(0)).toEqual({ kind: "due", offset: 0, label: "today" });
    expect(reviewReminderMilestoneFor(-1)).toEqual({ kind: "overdue", offset: "overdue", label: "1 day ago" });
    expect(reviewReminderMilestoneFor(-9)).toEqual({ kind: "overdue", offset: "overdue", label: "9 days ago" });
    // quiet window — nothing fires
    expect(reviewReminderMilestoneFor(4)).toBe(null);
    expect(reviewReminderMilestoneFor(30)).toBe(null);
  });

  it("lagosDayKeyOfIso anchors the instant to the Lagos wall clock", () => {
    // 2026-01-14T23:30Z is already 2026-01-15 in Lagos (+01:00).
    expect(lagosDayKeyOfIso("2026-01-14T23:30:00.000Z")).toBe("2026-01-15");
    expect(lagosDayKeyOfIso("2026-01-14T18:30:00.000Z")).toBe("2026-01-14");
    expect(lagosDayKeyOfIso("2026-01-14T05:30:00.000Z")).toBe("2026-01-14");
    expect(lagosDayKeyOfIso("")).toBe("");
    expect(lagosDayKeyOfIso("not-a-date")).toBe("");
    expect(lagosDayKeyOfIso(null)).toBe("");
  });

  it("the notification title/message templates", () => {
    expect(buildReviewReminderTitle({ matterTitle: "Okoro v Eze", kind: "overdue", label: "2 days ago" }))
      .toBe("File review overdue: Okoro v Eze");
    expect(buildReviewReminderTitle({ matterTitle: "Okoro v Eze", kind: "due", label: "today" }))
      .toBe("File review due today: Okoro v Eze");
    expect(buildReviewReminderTitle({ matterTitle: "Okoro v Eze", kind: "pre", label: "in 2 days" }))
      .toBe("File review in 2 days: Okoro v Eze");

    const overdueMsg = buildReviewReminderMessage({
      matterTitle: "Okoro v Eze", dateLabel: "Friday, 13 February 2026", kind: "overdue", label: "2 days ago",
    });
    expect(overdueMsg).toContain("set for Friday, 13 February 2026 is 2 days ago");
    expect(overdueMsg).toContain("mark it reviewed when done");
    const preMsg = buildReviewReminderMessage({
      matterTitle: "Okoro v Eze", dateLabel: "Friday, 13 February 2026", kind: "pre", label: "in 2 days",
    });
    expect(preMsg).toContain("comes up in 2 days, on Friday, 13 February 2026");
  });
});

// ── 2. the scan (real handler) ─────────────────────────────────────────────

function makeCtx(fix: { tables?: Record<string, Row[]> } = {}) {
  const tables: Record<string, Row[]> = {
    firms: [], users: [], matters: [], notifications: [],
    scheduled_messages: [], automation_logs: [],
    ...(fix.tables ?? {}),
  };
  const findRows = (table: string, conds: Array<[string, any]>) =>
    (tables[table] ?? []).filter((r: any) => conds.every(([f, v]) => r[f] !== undefined && String(r[f]) === String(v)));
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

const dayFromNow = (n: number) => {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [year, month, day] = today.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + n, 12)).toISOString();
};

function world() {
  return makeCtx({
    tables: {
      firms: [{ _id: "f1", id: "f1", name: "RV Chambers", product: "vega", subscriptionPlan: "Core" }],
      users: [{ _id: "u-1", id: "u-1", email: "c@rv.ng", name: "Cue Ada", role: "Lawyer", firmId: "f1" }],
      matters: [
        {
          _id: "m-1", id: "m-1", firmId: "f1", title: "Okoro v Eze",
          status: "Active", assignedUsers: ["u-1"],
          reviewReminder: { remindAt: dayFromNow(-2), dismissed: false },
        },
      ],
    },
  });
}

describe("review alerts — the scan (real handler)", () => {
  it("fires an overdue notification to the matter's roster (no tier gate — in-app only)", async () => {
    const { ctx, tables } = world();
    const res = await call(sendReviewReminders, ctx);
    expect(res.created).toBe(1);
    const n = tables.notifications[0];
    expect(n.type).toBe("review_reminder");
    expect(n.userId).toBe("u-1");
    expect(n.title).toContain("File review overdue: Okoro v Eze");
    expect(n.message).toContain("has not been marked reviewed");
    expect(n.link.view).toBe("matter");
    expect(n.link.context.kind).toBe("overdue");
    // NO WhatsApp leg, NO automation row — in-app only
    expect(tables.scheduled_messages).toHaveLength(0);
    expect(tables.automation_logs).toHaveLength(0);
  });

  it("fires the pre-due and due-day passes at 3/2/1/0 days", async () => {
    for (const [days, kind] of [[3, "pre"], [2, "pre"], [1, "pre"], [0, "due"]] as const) {
      const { ctx, tables } = world();
      tables.matters[0].reviewReminder = { remindAt: dayFromNow(days), dismissed: false };
      const res = await call(sendReviewReminders, ctx);
      expect(res.created).toBe(1);
      expect(tables.notifications[0].link.context.kind).toBe(kind);
    }
  });

  it("skips quiet-window reminders, dismissed reminders, cleared reminders, empty rosters", async () => {
    const { ctx, tables } = world();
    tables.matters[0].reviewReminder = { remindAt: dayFromNow(10), dismissed: false };
    expect((await call(sendReviewReminders, ctx)).created).toBe(0);

    tables.matters[0].reviewReminder = { remindAt: dayFromNow(-2), dismissed: true, completedAt: dayFromNow(0) };
    expect((await call(sendReviewReminders, ctx)).created).toBe(0);

    tables.matters[0].reviewReminder = undefined as any;
    expect((await call(sendReviewReminders, ctx)).created).toBe(0);

    tables.matters[0].reviewReminder = { remindAt: dayFromNow(-2), dismissed: false };
    tables.matters[0].assignedUsers = [];
    expect((await call(sendReviewReminders, ctx)).created).toBe(0);
  });

  it("dedupes a same-day re-scan — a reschedule legitimately re-notifies", async () => {
    const { ctx, tables } = world();
    await call(sendReviewReminders, ctx);
    expect(tables.notifications).toHaveLength(1);
    expect((await call(sendReviewReminders, ctx)).created).toBe(0);
    expect(tables.notifications).toHaveLength(1);

    // counsel reschedules the review further out (new day key in context)
    tables.matters[0].reviewReminder = { remindAt: dayFromNow(2), dismissed: false };
    expect((await call(sendReviewReminders, ctx)).created).toBe(1);
    expect(tables.notifications).toHaveLength(2);
  });

  it("recipients are EXACTLY the matter's roster", async () => {
    const { ctx, tables } = world();
    tables.users.push({ _id: "u-2", id: "u-2", email: "other@rv.ng", name: "Other", role: "Lawyer", firmId: "f1" });
    await call(sendReviewReminders, ctx);
    expect(tables.notifications.map((n: Row) => String(n.userId))).toEqual(["u-1"]);
  });

  it("honours an in-app opt-out (the default-true preference model)", async () => {
    const { ctx, tables } = world();
    tables.users[0].notificationPreferences = { inApp: false };
    expect((await call(sendReviewReminders, ctx)).created).toBe(0);
    expect(tables.notifications).toHaveLength(0);
  });
});

// ── 3. the completion discipline (chip + banner + widget) ──────────────────

describe("review alerts — Mark as reviewed vs Clear, on every surface", () => {
  it("the list chip: completion is ALWAYS available (not overdue-only), stamps completedAt, toasts", () => {
    const chip = read("src/components/InlineMatterReview.tsx");
    expect(chip).toContain("Mark as reviewed — completes this reminder (the badge clears)");
    expect(chip).toContain("completedAt: new Date().toISOString()");
    expect(chip).toContain("Marked as reviewed — the review badge clears");
    // the completion is unconditional — the old `{isDue && (…Mark Done…)}` gate is gone
    expect(chip).not.toContain("{isDue && (");
    expect(chip).not.toContain('title="Mark Done"');
    // the clear action states its own semantics
    expect(chip).toContain("Clear — removes the reminder entirely (no completion record)");
    expect(chip).toContain("Review reminder cleared — no completion record kept.");
  });

  it("the banner: role=alert, overdue/imminent-only, both actions, the explained difference", () => {
    const banner = read("src/components/details/ReviewReminderBanner.tsx");
    expect(banner).toContain('role="alert"');
    expect(banner).toContain("if (daysUntil > 3) return null;");
    expect(banner).toContain("Mark as reviewed");
    expect(banner).toContain("completes the reminder and clears this banner");
    expect(banner).toContain("without a completion record");
    expect(banner).toContain("completedAt: new Date().toISOString()");
    expect(banner).toContain("Review overdue");
    expect(banner).toContain("File review due");
  });

  it("the matter detail view mounts the banner on the header", () => {
    const view = read("src/components/details/MatterDetailView.tsx");
    expect(view).toContain("import ReviewReminderBanner from './ReviewReminderBanner';");
    expect(view).toContain("<ReviewReminderBanner matter={matterData} />");
  });

  it("the dashboard widget: overdue-aware colour + the one-tap completion with feedback", () => {
    const widget = read("src/components/dashboard/FocusMatterWidget.tsx");
    expect(widget).toContain("Marked as reviewed — the review badge clears");
    expect(widget).toContain("'Overdue ' : 'Due '");
    expect(widget).toContain("completedAt: new Date().toISOString()");
  });

  it("the completedAt stamp is part of the model", () => {
    const types = read("src/types.ts");
    expect(types).toContain("completedAt?: string;");
  });
});

// ── 4. source contracts ─────────────────────────────────────────────────────

describe("review alerts — the wiring", () => {
  it("the cron slot runs daily at 06:20 UTC, right after the order scan", () => {
    const crons = read("convex/crons.ts");
    expect(crons).toContain('"reviewReminders"');
    expect(crons).toContain("{ hourUTC: 6, minuteUTC: 20 }");
    expect(crons).toContain("internal.proactive.sendReviewReminders");
  });

  it("the scan reads reminders and writes ONLY notifications (no WhatsApp leg)", () => {
    const proactive = read("convex/proactive.ts");
    expect(proactive).toContain("export const sendReviewReminders = internalMutation");
    expect(proactive).toContain('type: "review_reminder"');
    const scanBlock = proactive.slice(proactive.indexOf("export const sendReviewReminders"));
    expect(scanBlock).not.toContain("scheduled_messages");
    expect(scanBlock).not.toContain("automation_logs");
    expect(scanBlock).not.toContain("subscriptionPlan"); // no tier gate — in-app is free
  });
});

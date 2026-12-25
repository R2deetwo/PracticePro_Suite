/**
 * Delivery 3 — denormalised unread app-notification counter.
 *
 * These tests drive the REAL handlers against a fixture-backed ctx. They cover
 * the public query, every app_notifications writer path found in the repo,
 * idempotency, ownership, backfill/restart, reconciliation and the activation
 * gate. Convex's serializable isolation is not simulated here; the tests assert
 * the read-modify-write edges and the exact-count invariants that make OCC
 * retries safe. A live drift query is used for production verification.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashSessionToken } from "../../convex/sessions";
import {
  getUnreadNotificationCount,
  getUserNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  recordInAppNotification,
  notifyAppUpdate,
} from "../../convex/pushNotifications";
import {
  backfillUnreadCounters,
  reconcileUnreadCounters,
  getUnreadCounterDrift,
  unreadCounterStatus,
  activateUnreadCounters,
  deactivateUnreadCounters,
  createUnreadNotification,
  incrementUnreadCounter,
  markAppNotificationRead,
} from "../../convex/notificationCounters";
import { markNotificationsAsRead, clearAllNotifications } from "../../convex/myFunctions";

type Row = Record<string, any>;

function makeCtx(fix: { tables?: Record<string, Row[]> } = {}) {
  const tables: Record<string, Row[]> = {
    sessions: [],
    users: [],
    firms: [],
    app_notifications: [],
    app_notification_unread_counters: [],
    app_notification_counter_state: [],
    notifications: [],
    securityEvents: [],
    suspendedUsers: [],
    user_push_tokens: [],
    ...(fix.tables ?? {}),
  };

  const compare = (a: any, b: any) => (a < b ? -1 : a > b ? 1 : 0);

  const findRows = (table: string, conds: Array<{ op: string; f: string; v: any }>) =>
    (tables[table] ?? []).filter((r) =>
      conds.every(({ op, f, v }) => {
        const val = r[f];
        if (op === "eq") return String(val) === String(v);
        if (op === "neq") return String(val) !== String(v);
        if (op === "gt") return val !== undefined && val !== null && compare(val, v) > 0;
        if (op === "gte") return val !== undefined && val !== null && compare(val, v) >= 0;
        if (op === "lt") return val !== undefined && val !== null && compare(val, v) < 0;
        if (op === "lte") return val !== undefined && val !== null && compare(val, v) <= 0;
        return true;
      })
    );

  const evalFilter = (rows: Row[], fn: (q: any) => any) => {
    const conds: Array<{ op: string; f: string; v: any }> = [];
    const q: any = {
      field: (f: string) => f,
      eq: (f: any, v: any) => { conds.push({ op: "eq", f: String(f), v }); return q; },
      neq: (f: any, v: any) => { conds.push({ op: "neq", f: String(f), v }); return q; },
      gt: (f: any, v: any) => { conds.push({ op: "gt", f: String(f), v }); return q; },
      gte: (f: any, v: any) => { conds.push({ op: "gte", f: String(f), v }); return q; },
      lt: (f: any, v: any) => { conds.push({ op: "lt", f: String(f), v }); return q; },
      lte: (f: any, v: any) => { conds.push({ op: "lte", f: String(f), v }); return q; },
    };
    try { fn(q); } catch { /* no conditions */ }
    return rows.filter((r) =>
      conds.every(({ op, f, v }) => {
        const val = r[f];
        if (op === "eq") return String(val) === String(v);
        if (op === "neq") return String(val) !== String(v);
        if (op === "gt") return val !== undefined && val !== null && compare(val, v) > 0;
        if (op === "gte") return val !== undefined && val !== null && compare(val, v) >= 0;
        if (op === "lt") return val !== undefined && val !== null && compare(val, v) < 0;
        if (op === "lte") return val !== undefined && val !== null && compare(val, v) <= 0;
        return true;
      })
    );
  };

  const chainFor = (rows: Row[], index?: string) => {
    let sorted = rows;
    if (index === "by_user" || index === "by_key" || index === "by_tokenHash") {
      const key = index === "by_user" ? "userId" : index === "by_key" ? "key" : "tokenHash";
      sorted = [...rows].sort((a, b) => compare(String(a[key]), String(b[key])));
    } else if (index === "by_user_read") {
      sorted = [...rows].sort((a, b) => {
        const u = compare(String(a.userId), String(b.userId));
        if (u !== 0) return u;
        return compare(Number(Boolean(a.isRead)), Number(Boolean(b.isRead)));
      });
    } else if (index === "by_created") {
      sorted = [...rows].sort((a, b) => compare(Number(a.createdAt), Number(b.createdAt)));
    }
    const chain: any = {
      first: async () => sorted[0] ?? null,
      unique: async () => sorted[0] ?? null,
      collect: async () => sorted,
      take: async (n: number) => sorted.slice(0, n),
      order: (dir: string) => {
        if (dir === "desc") {
          sorted = [...sorted].sort((a, b) => compare(Number(b.createdAt ?? 0), Number(a.createdAt ?? 0)));
        }
        return chain;
      },
      filter: (fn: any) => chainFor(evalFilter(sorted, fn)),
    };
    return chain;
  };

  let seq = 0;
  const db: any = {
    query: (table: string) => ({
      withIndex: (name: string, fn: (q: any) => any) => {
        const conds: Array<{ op: string; f: string; v: any }> = [];
        const q: any = {
          eq: (f: any, v: any) => { conds.push({ op: "eq", f: String(f), v }); return q; },
          neq: (f: any, v: any) => { conds.push({ op: "neq", f: String(f), v }); return q; },
          gt: (f: any, v: any) => { conds.push({ op: "gt", f: String(f), v }); return q; },
          gte: (f: any, v: any) => { conds.push({ op: "gte", f: String(f), v }); return q; },
          lt: (f: any, v: any) => { conds.push({ op: "lt", f: String(f), v }); return q; },
          lte: (f: any, v: any) => { conds.push({ op: "lte", f: String(f), v }); return q; },
        };
        fn(q);
        return chainFor(findRows(table, conds), name);
      },
      filter: (fn: any) => chainFor(evalFilter(tables[table] ?? [], fn)),
      order: () => chainFor(tables[table] ?? []),
      collect: async () => tables[table] ?? [],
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
      const _id = `${table}_${++seq}`;
      (tables[table] = tables[table] ?? []).push({ _id, _creationTime: Date.now(), ...value });
      return _id as any;
    },
    patch: async (id: any, value: any) => {
      const idStr = String(id);
      for (const rows of Object.values(tables)) {
        const hit = rows.find((r: any) => String(r._id) === idStr);
        if (!hit) continue;
        for (const [k, v] of Object.entries(value ?? {})) {
          if (v === undefined) delete hit[k];
          else hit[k] = v;
        }
      }
      return null;
    },
    delete: async (id: any) => {
      const idStr = String(id);
      for (const [table, rows] of Object.entries(tables)) {
        const i = rows.findIndex((r: any) => String(r._id) === idStr);
        if (i >= 0) rows.splice(i, 1);
      }
      return null;
    },
  };
  const ctx: any = {
    db,
    auth: { getUserIdentity: async () => null },
    scheduler: { runAfter: () => undefined },
  };
  return { ctx, tables };
}

const call = (fn: any, ctx: any, args: any) => (fn as any)._handler(ctx, args);

const NOW = Date.now();
const session = (token: string, userId: string): Row => ({
  _id: `sess_${token}`,
  tokenHash: hashSessionToken(token),
  userId,
  createdAt: NOW,
  lastSeenAt: NOW,
  expiresAt: NOW + 86_400_000,
});

const user = (id: string, firmId: string, role = "Admin"): Row => ({
  _id: id,
  id,
  email: `${id}@${firmId}.test`,
  name: id,
  role,
  firmId,
});

const notif = (id: string, userId: string, isRead = false, createdAt = NOW): Row => ({
  _id: id,
  userId,
  title: "System alert",
  body: "body",
  type: "system",
  priority: "normal",
  actionType: "dismiss",
  isRead,
  readAt: isRead ? NOW : null,
  createdAt,
});

const counter = (userId: string, unreadCount: number): Row => ({
  _id: `counter_${userId}`,
  userId,
  unreadCount,
  updatedAt: NOW,
});

const state = (over: Row = {}): Row => ({
  _id: "counter_state",
  key: "global",
  ready: false,
  backfillCursor: "",
  reconcileCursor: "",
  reconcileDriftTotal: 0,
  updatedAt: NOW,
  ...over,
});

function baseWorld() {
  return makeCtx({
    tables: {
      firms: [{ _id: "f1", id: "f1", name: "F1" }, { _id: "f2", id: "f2", name: "F2" }],
      users: [
        user("u1", "f1"),
        user("u2", "f1"),
        user("u3", "f2"),
        user("founder", "f1", "Founder"),
      ],
      sessions: [session("tok1", "u1"), session("tok2", "u2"), session("tok3", "u3"), session("tokF", "founder")],
    },
  });
}

describe("getUnreadNotificationCount — ownership and migration safety", () => {
  it("returns 0 for a user with no notifications (legacy and counter paths)", async () => {
    const w = baseWorld();
    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u1", sessionToken: "tok1" })).toBe(0);

    // Counter path: ready state, no counter row = exact zero.
    w.tables.app_notification_counter_state.push(state({ ready: true }));
    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u1", sessionToken: "tok1" })).toBe(0);
  });

  it("uses the legacy exact count until the counter is ready", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(notif("n1", "u1"), notif("n2", "u1"), notif("n3", "u1", true));
    w.tables.app_notification_unread_counters.push(counter("u1", 7)); // deliberately wrong
    w.tables.app_notification_counter_state.push(state({ ready: false }));
    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u1", sessionToken: "tok1" })).toBe(2);
  });

  it("uses the counter once ready (and is reactive to the counter document)", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(notif("n1", "u1"));
    w.tables.app_notification_unread_counters.push(counter("u1", 1));
    w.tables.app_notification_counter_state.push(state({ ready: true }));
    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u1", sessionToken: "tok1" })).toBe(1);

    // A counter patch is what the header subscription reacts to.
    await w.ctx.db.patch("counter_u1", { unreadCount: 4, updatedAt: Date.now() });
    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u1", sessionToken: "tok1" })).toBe(4);
  });

  it("rejects a caller asking for another user's count without touching it", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(notif("n1", "u2"));
    w.tables.app_notification_unread_counters.push(counter("u2", 1));
    w.tables.app_notification_counter_state.push(state({ ready: true }));
    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u2", sessionToken: "tok1" })).toBe(0);
    expect(w.tables.app_notification_unread_counters[0].unreadCount).toBe(1);
  });
});

describe("writer paths — create, read, mark all, bulk", () => {
  it("recordInAppNotification creates the row and the counter in the same mutation", async () => {
    const w = baseWorld();
    w.tables.app_notification_counter_state.push(state({ ready: true }));
    await call(recordInAppNotification, w.ctx, { userId: "u1", title: "A", body: "B", type: "system" });
    await call(recordInAppNotification, w.ctx, { userId: "u1", title: "C", body: "D", type: "system" });
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u1")?.unreadCount).toBe(2);
    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u1", sessionToken: "tok1" })).toBe(2);
  });

  it("notifyAppUpdate (bulk) creates one row and one counter increment per user", async () => {
    const w = baseWorld();
    w.tables.app_notification_counter_state.push(state({ ready: true }));
    const res: any = await call(notifyAppUpdate, w.ctx, {
      tokenIdentifier: "founder@f1.test",
      version: "9.9.9",
      apkUrl: "https://example.test/app.apk",
      sessionToken: "tokF",
    });
    expect(res.success).toBe(true);
    for (const id of ["u1", "u2", "u3", "founder"]) {
      expect(w.tables.app_notification_unread_counters.find((c) => c.userId === id)?.unreadCount).toBe(1);
      expect(w.tables.app_notifications.filter((n) => n.userId === id && !n.isRead).length).toBe(1);
    }
  });

  it("creating an already-read notification does not enter the unread set", async () => {
    const w = baseWorld();
    await createUnreadNotification(w.ctx, {
      userId: "u1", title: "read", body: "b", type: "system",
      priority: "normal", actionType: "dismiss", isRead: true, readAt: NOW, createdAt: NOW,
    });
    expect(w.tables.app_notification_unread_counters).toHaveLength(0);
    expect(w.tables.app_notifications[0].isRead).toBe(true);
  });

  it("markNotificationRead decrements once and is idempotent", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(notif("n1", "u1"));
    w.tables.app_notification_unread_counters.push(counter("u1", 1));
    w.tables.app_notification_counter_state.push(state({ ready: true }));

    expect(await call(markNotificationRead, w.ctx, { notificationId: "n1", sessionToken: "tok1" })).toEqual({ success: true });
    expect(w.tables.app_notification_unread_counters[0].unreadCount).toBe(0);
    expect(w.tables.app_notifications[0].isRead).toBe(true);

    expect(await call(markNotificationRead, w.ctx, { notificationId: "n1", sessionToken: "tok1" })).toEqual({ success: true });
    expect(w.tables.app_notification_unread_counters[0].unreadCount).toBe(0); // not negative
  });

  it("markAllNotificationsRead marks every unread row and sets the exact count to 0", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(
      notif("n1", "u1"), notif("n2", "u1"), notif("n3", "u1"), notif("n4", "u1", true)
    );
    w.tables.app_notification_unread_counters.push(counter("u1", 3));
    w.tables.app_notification_counter_state.push(state({ ready: true }));

    const res: any = await call(markAllNotificationsRead, w.ctx, { userId: "u1", sessionToken: "tok1" });
    expect(res).toEqual({ success: true, count: 3 });
    expect(w.tables.app_notification_unread_counters[0].unreadCount).toBe(0);
    expect(w.tables.app_notifications.filter((n) => n.userId === "u1").every((n) => n.isRead)).toBe(true);

    // Idempotent repeat: no unread rows, count 0, still 0.
    const again: any = await call(markAllNotificationsRead, w.ctx, { userId: "u1", sessionToken: "tok1" });
    expect(again.count).toBe(0);
    expect(w.tables.app_notification_unread_counters[0].unreadCount).toBe(0);
  });

  it("markNotificationsAsRead routes app_notifications through the counter and enforces ownership", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(notif("n1", "u1"), notif("n2", "u2"));
    w.tables.app_notification_unread_counters.push(counter("u1", 1), counter("u2", 1));
    w.tables.app_notification_counter_state.push(state({ ready: true }));

    const own: any = await call(markNotificationsAsRead, w.ctx, { ids: ["n1"], sessionToken: "tok1" });
    expect(own.updated).toBe(1);
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u1")?.unreadCount).toBe(0);

    // u1 cannot mark u2's app notification read; the counter and row stay intact.
    const cross: any = await call(markNotificationsAsRead, w.ctx, { ids: ["n2"], sessionToken: "tok1" });
    expect(cross.updated).toBe(0);
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u2")?.unreadCount).toBe(1);
    expect(w.tables.app_notifications.find((n) => n._id === "n2")?.isRead).toBe(false);
  });

  it("clearAllNotifications leaves app_notifications and their counters untouched", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(notif("n1", "u1"));
    w.tables.app_notification_unread_counters.push(counter("u1", 1));
    w.tables.app_notification_counter_state.push(state({ ready: true }));
    w.tables.notifications.push({ _id: "legacy1", firmId: "f1", userId: "u1", message: "x", isRead: false, createdAt: NOW });

    const res: any = await call(clearAllNotifications, w.ctx, { sessionToken: "tok1" });
    expect(res.success).toBe(true);
    expect(w.tables.app_notifications).toHaveLength(1);
    expect(w.tables.app_notification_unread_counters[0].unreadCount).toBe(1);
  });
});

describe("per-user and per-firm isolation", () => {
  it("two users in one firm have independent counters", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(
      notif("n1", "u1"), notif("n2", "u1"), notif("n3", "u2")
    );
    w.tables.app_notification_unread_counters.push(counter("u1", 2), counter("u2", 1));
    w.tables.app_notification_counter_state.push(state({ ready: true }));

    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u1", sessionToken: "tok1" })).toBe(2);
    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u2", sessionToken: "tok2" })).toBe(1);

    await call(markAllNotificationsRead, w.ctx, { userId: "u1", sessionToken: "tok1" });
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u1")?.unreadCount).toBe(0);
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u2")?.unreadCount).toBe(1);
  });

  it("users in different firms have independent counters", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(
      notif("n1", "u1"), notif("n2", "u1"), notif("n3", "u3"), notif("n4", "u3"), notif("n5", "u3")
    );
    w.tables.app_notification_unread_counters.push(counter("u1", 2), counter("u3", 3));
    w.tables.app_notification_counter_state.push(state({ ready: true }));

    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u1", sessionToken: "tok1" })).toBe(2);
    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u3", sessionToken: "tok3" })).toBe(3);

    await call(markAllNotificationsRead, w.ctx, { userId: "u1", sessionToken: "tok1" });
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u1")?.unreadCount).toBe(0);
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u3")?.unreadCount).toBe(3);
  });

  it("cross-user and cross-firm mutations cannot change another user's counter", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(notif("n1", "u2"), notif("n2", "u3"));
    w.tables.app_notification_unread_counters.push(counter("u2", 1), counter("u3", 1));
    w.tables.app_notification_counter_state.push(state({ ready: true }));

    const one: any = await call(markNotificationRead, w.ctx, { notificationId: "n1", sessionToken: "tok1" });
    expect(one.success).toBe(false);
    const all: any = await call(markAllNotificationsRead, w.ctx, { userId: "u2", sessionToken: "tok1" });
    expect(all.success).toBe(false);
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u2")?.unreadCount).toBe(1);
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u3")?.unreadCount).toBe(1);
  });

  it("increment never goes negative", async () => {
    const w = baseWorld();
    expect(await incrementUnreadCounter(w.ctx, "u1", -5)).toBe(0);
    expect(w.tables.app_notification_unread_counters).toHaveLength(0);
    w.tables.app_notification_unread_counters.push(counter("u1", 2));
    expect(await incrementUnreadCounter(w.ctx, "u1", -5)).toBe(0);
    expect(w.tables.app_notification_unread_counters[0].unreadCount).toBe(0);
  });
});

describe("backfill — existing data, interruption, restart, concurrent writes", () => {
  it("backfills exact counts for existing records in bounded batches", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(
      notif("n1", "u1"), notif("n2", "u1", true), notif("n3", "u2"), notif("n4", "u2"), notif("n5", "u3")
    );

    let guard = 0;
    let res: any;
    do {
      res = await call(backfillUnreadCounters, w.ctx, { limit: 1, maxRows: 2 });
      guard++;
      expect(guard).toBeLessThan(20);
    } while (!res.done);

    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u1")?.unreadCount).toBe(1);
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u2")?.unreadCount).toBe(2);
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u3")?.unreadCount).toBe(1);
    expect(w.tables.app_notification_counter_state[0].backfillCompletedAt).toBeTruthy();
  });

  it("is restartable after an interruption (cursor persists, no duplicate counts)", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(notif("n1", "u1"), notif("n2", "u2"), notif("n3", "u3"));

    const first: any = await call(backfillUnreadCounters, w.ctx, { limit: 1, maxRows: 2 });
    expect(first.done).toBe(false);
    expect(first.cursor).toBeTruthy();
    expect(w.tables.app_notification_counter_state[0].backfillCursor).toBe(first.cursor);

    let guard = 0;
    let res: any = first;
    while (!res.done && guard++ < 10) {
      res = await call(backfillUnreadCounters, w.ctx, { limit: 1, maxRows: 2 });
    }
    expect(res.done).toBe(true);
    expect(w.tables.app_notification_counter_state[0].backfillCursor).toBe("");
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u1")?.unreadCount).toBe(1);
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u2")?.unreadCount).toBe(1);
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u3")?.unreadCount).toBe(1);
  });

  it("does not double-count when mutations land during backfill", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(notif("n1", "u1"));

    // First pass completes for the one existing user.
    let res: any = await call(backfillUnreadCounters, w.ctx, { limit: 10, maxRows: 100 });
    expect(res.done).toBe(true);
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u1")?.unreadCount).toBe(1);

    // A write lands (writer increments to 2) for a new user as well.
    await call(recordInAppNotification, w.ctx, { userId: "u2", title: "new", body: "b", type: "system" });
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u2")?.unreadCount).toBe(1);

    // Re-run backfill: it SETS exact counts, never increments.
    res = await call(backfillUnreadCounters, w.ctx, { limit: 10, maxRows: 100 });
    expect(res.done).toBe(true);
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u1")?.unreadCount).toBe(1);
    expect(w.tables.app_notification_unread_counters.find((c) => c.userId === "u2")?.unreadCount).toBe(1);
  });
});

describe("drift detection, reconciliation and activation gate", () => {
  it("getUnreadCounterDrift reports a wrong counter and reconcile corrects it", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(notif("n1", "u1"), notif("n2", "u1"));
    w.tables.app_notification_unread_counters.push(counter("u1", 9));

    const drift: any = await call(getUnreadCounterDrift, w.ctx, { limit: 10 });
    expect(drift.checked).toBe(1);
    expect(drift.mismatches).toEqual([{ userId: "u1", counter: 9, actual: 2 }]);

    const rec: any = await call(reconcileUnreadCounters, w.ctx, { limit: 10 });
    expect(rec.drifted).toBe(1);
    expect(rec.total).toBe(1);
    expect(w.tables.app_notification_unread_counters[0].unreadCount).toBe(2);

    const after: any = await call(getUnreadCounterDrift, w.ctx, { limit: 10 });
    expect(after.mismatches).toEqual([]);
  });

  it("activation requires backfill and a zero-drift reconcile", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(notif("n1", "u1"), notif("n2", "u1"));

    await expect(call(activateUnreadCounters, w.ctx, {})).rejects.toThrow(/backfill/i);

    // Complete backfill.
    let res: any = await call(backfillUnreadCounters, w.ctx, { limit: 10, maxRows: 100 });
    expect(res.done).toBe(true);
    await expect(call(activateUnreadCounters, w.ctx, {})).rejects.toThrow(/reconciliation/i);

    // Introduce drift, reconcile it away, then activate.
    const createdCounter = w.tables.app_notification_unread_counters.find((c) => c.userId === "u1")!;
    await w.ctx.db.patch(createdCounter._id, { unreadCount: 9, updatedAt: Date.now() });
    let rec: any = await call(reconcileUnreadCounters, w.ctx, { limit: 10 });
    expect(rec.total).toBe(1);
    await expect(call(activateUnreadCounters, w.ctx, {})).rejects.toThrow(/drift/i);

    rec = await call(reconcileUnreadCounters, w.ctx, { limit: 10 });
    expect(rec.total).toBe(0);
    const activated: any = await call(activateUnreadCounters, w.ctx, {});
    expect(activated.activated).toBe(true);

    const status: any = await call(unreadCounterStatus, w.ctx, {});
    expect(status.ready).toBe(true);
    expect(status.backfillComplete).toBe(true);
    expect(status.reconcileComplete).toBe(true);
    expect(status.lastDriftCount).toBe(0);

    // Header now reads the counter.
    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u1", sessionToken: "tok1" })).toBe(2);
  });

  it("deactivate restores the legacy exact count immediately", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(notif("n1", "u1"));
    w.tables.app_notification_unread_counters.push(counter("u1", 7));
    w.tables.app_notification_counter_state.push(state({ ready: true }));

    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u1", sessionToken: "tok1" })).toBe(7);
    await call(deactivateUnreadCounters, w.ctx, {});
    expect(await call(getUnreadNotificationCount, w.ctx, { userId: "u1", sessionToken: "tok1" })).toBe(1);
  });

  it("getUserNotifications is unchanged (list semantics preserved)", async () => {
    const w = baseWorld();
    w.tables.app_notifications.push(notif("n1", "u1"), notif("n2", "u1", true));
    const rows: any = await call(getUserNotifications, w.ctx, { userId: "u1", sessionToken: "tok1", limit: 10 });
    expect(rows).toHaveLength(2);
  });
});


describe("writer wiring — every app_notifications path accounted for", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const read = (rel: string) => readFileSync(join(here, "..", "..", rel), "utf8");

  it("the only direct insert lives in the counter-aware helper", () => {
    const files = [
      "convex/pushNotifications.ts",
      "convex/visitorManagement.ts",
      "convex/myFunctions.ts",
      "convex/notificationCounters.ts",
    ];
    const direct = files.filter((f) => read(f).includes('insert("app_notifications"'));
    expect(direct).toEqual(["convex/notificationCounters.ts"]);
    expect(read("convex/notificationCounters.ts")).toMatch(/export async function createUnreadNotification/);
  });

  it("creators and both app read paths route through the counter helpers", () => {
    const push = read("convex/pushNotifications.ts");
    expect(push).toMatch(/createUnreadNotification\(ctx/);
    expect(push).toMatch(/markAppNotificationRead\(ctx, notification/);
    expect(push).toMatch(/markAllUnreadNotificationsReadForUser\(ctx, args\.userId/);
    expect(push).toMatch(/getCounterState\(ctx\)/);
    expect(push).toMatch(/getUnreadCounter\(ctx, args\.userId\)/);
    expect(read("convex/visitorManagement.ts")).toMatch(/createUnreadNotification\(ctx/);
    expect(read("convex/myFunctions.ts")).toMatch(/isAppNotificationDoc\(doc\)/);
    expect(read("convex/myFunctions.ts")).toMatch(/markAppNotificationRead\(ctx, doc/);
  });

  it("the schema registers the exact userId index and the activation gate table", () => {
    const schema = read("convex/schema.ts");
    expect(schema).toMatch(/app_notification_unread_counters: defineTable/);
    expect(schema).toMatch(/app_notification_counter_state: defineTable/);
    expect(schema).toMatch(/\.index\("by_user", \["userId"\]\)/);
    expect(schema).toMatch(/\.index\("by_key", \["key"\]\)/);
  });

  it("a create landing between a read and mark-all leaves the exact zero count", async () => {
    const w = baseWorld();
    w.tables.app_notification_counter_state.push(state({ ready: true }));
    w.tables.app_notifications.push(notif("n1", "u1"));
    w.tables.app_notification_unread_counters.push(counter("u1", 1));

    await call(recordInAppNotification, w.ctx, { userId: "u1", title: "x", body: "b", type: "system" });
    expect(w.tables.app_notification_unread_counters[0].unreadCount).toBe(2);

    await call(markNotificationRead, w.ctx, { notificationId: "n1", sessionToken: "tok1" });
    expect(w.tables.app_notification_unread_counters[0].unreadCount).toBe(1);

    const all: any = await call(markAllNotificationsRead, w.ctx, { userId: "u1", sessionToken: "tok1" });
    expect(all.count).toBe(1);
    expect(w.tables.app_notification_unread_counters[0].unreadCount).toBe(0);
    expect(w.tables.app_notifications.filter((n) => n.userId === "u1").every((n) => n.isRead)).toBe(true);
  });

  it("drift detection pages with a bounded cursor", async () => {
    const w = baseWorld();
    w.tables.app_notification_unread_counters.push(counter("u1", 0), counter("u2", 0), counter("u3", 0));
    const first: any = await call(getUnreadCounterDrift, w.ctx, { limit: 1 });
    expect(first.checked).toBe(1);
    expect(first.done).toBe(false);
    const second: any = await call(getUnreadCounterDrift, w.ctx, { limit: 1, cursor: first.nextCursor });
    expect(second.checked).toBe(1);
    const third: any = await call(getUnreadCounterDrift, w.ctx, { limit: 1, cursor: second.nextCursor });
    expect(third.checked).toBe(1);
    expect(third.done).toBe(false);
    const fourth: any = await call(getUnreadCounterDrift, w.ctx, { limit: 1, cursor: third.nextCursor });
    expect(fourth.checked).toBe(0);
    expect(fourth.done).toBe(true);
  });
});

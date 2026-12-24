/**
 * convex/notificationCounters.ts — denormalised unread app-notification counter.
 *
 * Delivery 3 (2026-12-24). `getUnreadNotificationCount` used to collect every
 * unread app_notifications row for the signed-in user and return `.length`.
 * The header subscribes to that query, so the unread badge repeatedly paid for
 * full documents just to produce a number.
 *
 * Correctness contract:
 *   - The counter key is the exact `userId` string used by app_notifications.
 *     The legacy query filters on `userId` + `isRead === false` and has no firm
 *     filter, so the counter must not add one. A user with notifications across
 *     firms (or with a null firmId) is counted exactly as before.
 *   - Every write path updates the notification and the counter in the same
 *     Convex mutation transaction. There is no counter queue and no cache.
 *   - Idempotent transitions: marking an already-read notification does not
 *     decrement; marking all read sets the exact count to 0.
 *   - The public query does not trust the counter until the global state row is
 *     `ready`. Until then it uses the legacy exact count, so backfill can never
 *     make the badge show a partial value.
 *
 * Backfill is bounded, cursor-based and restartable. It SETS each user's exact
 * count (never increments), so concurrent writes that increment the counter are
 * not double-counted; Convex's serializable transactions force a retry if the
 * counter changed between read and write.
 *
 * Reconciliation walks the counter table in bounded batches, compares each
 * counter to the actual unread rows and corrects drift. A full pass with zero
 * drift is required before activation.
 */

import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";

export const COUNTER_STATE_KEY = "global";
const DEFAULT_BACKFILL_USERS = 100;
const MAX_BACKFILL_USERS = 500;
const DEFAULT_BACKFILL_ROWS = 5000;
const MAX_BACKFILL_ROWS = 20000;
const DEFAULT_RECONCILE_USERS = 200;
const MAX_RECONCILE_USERS = 1000;

type CounterState = {
  _id: any;
  key: string;
  ready: boolean;
  backfillStartedAt?: number;
  backfillCompletedAt?: number;
  backfillCursor?: string;
  reconcileStartedAt?: number;
  reconcileCompletedAt?: number;
  reconcileCursor?: string;
  reconcileDriftTotal?: number;
  lastReconciledAt?: number;
  lastDriftCount?: number;
  activatedAt?: number;
  updatedAt: number;
};

export async function getCounterState(ctx: any): Promise<CounterState | null> {
  return (await ctx.db
    .query("app_notification_counter_state")
    .withIndex("by_key", (q: any) => q.eq("key", COUNTER_STATE_KEY))
    .first()) as Promise<CounterState | null>;
}

export async function isCounterReady(ctx: any): Promise<boolean> {
  const state = await getCounterState(ctx);
  return Boolean(state && state.ready);
}

async function ensureCounterState(ctx: any): Promise<CounterState> {
  const existing = await getCounterState(ctx);
  if (existing) return existing;
  const now = Date.now();
  const id = await ctx.db.insert("app_notification_counter_state", {
    key: COUNTER_STATE_KEY,
    ready: false,
    backfillCursor: "",
    reconcileCursor: "",
    reconcileDriftTotal: 0,
    updatedAt: now,
  });
  return (await ctx.db.get(id)) as CounterState;
}

export async function getUnreadCounter(ctx: any, userId: string): Promise<any | null> {
  if (!userId) return null;
  return await ctx.db
    .query("app_notification_unread_counters")
    .withIndex("by_user", (q: any) => q.eq("userId", userId))
    .first();
}

/** Read-modify-write one counter. Never returns a negative value. */
export async function incrementUnreadCounter(
  ctx: any,
  userId: string,
  delta: number
): Promise<number> {
  const now = Date.now();
  const existing = await getUnreadCounter(ctx, userId);
  const current = existing ? Number(existing.unreadCount) || 0 : 0;
  const next = Math.max(0, current + (Number(delta) || 0));
  if (existing) {
    if (next !== current) {
      await ctx.db.patch(existing._id, { unreadCount: next, updatedAt: now });
    }
    return next;
  }
  if (delta > 0) {
    await ctx.db.insert("app_notification_unread_counters", {
      userId,
      unreadCount: next,
      updatedAt: now,
    });
  }
  return next;
}

/** Set the exact count (backfill, reconciliation, mark-all-read). */
export async function setUnreadCounter(
  ctx: any,
  userId: string,
  count: number
): Promise<number> {
  const now = Date.now();
  const next = Math.max(0, Math.floor(Number(count) || 0));
  const existing = await getUnreadCounter(ctx, userId);
  if (existing) {
    await ctx.db.patch(existing._id, { unreadCount: next, updatedAt: now });
  } else {
    await ctx.db.insert("app_notification_unread_counters", {
      userId,
      unreadCount: next,
      updatedAt: now,
    });
  }
  return next;
}

/**
 * Insert an app notification and maintain the unread counter atomically.
 * If the counter write fails, the inserted notification is removed so a caller
 * that intentionally swallows notification failures (e.g. the gate check-in)
 * cannot leave an uncounted notification behind.
 */
export async function createUnreadNotification(ctx: any, fields: any): Promise<any> {
  const id = await ctx.db.insert("app_notifications", fields);
  if (fields.isRead === true) return id; // already-read creation: not in the unread set
  try {
    await incrementUnreadCounter(ctx, String(fields.userId), 1);
  } catch (err) {
    try { await ctx.db.delete(id); } catch {}
    throw err;
  }
  return id;
}

/** Mark one app notification read and decrement only on the unread→read edge. */
export async function markAppNotificationRead(
  ctx: any,
  notification: any,
  now: number
): Promise<boolean> {
  if (!notification || notification.isRead === true) return false;
  const previousReadAt = notification.readAt ?? null;
  await ctx.db.patch(notification._id, {
    isRead: true,
    readAt: now,
  });
  try {
    await incrementUnreadCounter(ctx, String(notification.userId), -1);
  } catch (err) {
    // Restore the read state so a caller that swallows the error cannot leave
    // a read notification with an unchanged counter.
    try {
      await ctx.db.patch(notification._id, {
        isRead: false,
        readAt: previousReadAt,
      });
    } catch {}
    throw err;
  }
  return true;
}

/** Mark every unread app notification for one user read; set the counter to 0. */
export async function markAllUnreadNotificationsReadForUser(
  ctx: any,
  userId: string,
  now: number
): Promise<number> {
  const unread = await ctx.db
    .query("app_notifications")
    .withIndex("by_user_read", (q: any) =>
      q.eq("userId", userId).eq("isRead", false)
    )
    .collect();
  for (const notif of unread) {
    await ctx.db.patch(notif._id, {
      isRead: true,
      readAt: now,
    });
  }
  await setUnreadCounter(ctx, userId, 0);
  return unread.length;
}

/** Bounded, restartable exact backfill. Never increments. */
export const backfillUnreadCounters = internalMutation({
  args: {
    limit: v.optional(v.number()),
    maxRows: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    let state = await ensureCounterState(ctx);
    if (state.ready) {
      return { alreadyReady: true, processed: 0, done: true, cursor: "" };
    }
    const limit = Math.max(1, Math.min(args.limit ?? DEFAULT_BACKFILL_USERS, MAX_BACKFILL_USERS));
    const maxRows = Math.max(1, Math.min(args.maxRows ?? DEFAULT_BACKFILL_ROWS, MAX_BACKFILL_ROWS));
    const cursor = state.backfillCursor || "";

    const rows = await ctx.db
      .query("app_notifications")
      .withIndex("by_user", (q: any) =>
        cursor ? q.gt("userId", cursor) : q.gte("userId", "")
      )
      .order("asc")
      .take(maxRows);

    if (!rows.length) {
      await ctx.db.patch(state._id, {
        backfillStartedAt: state.backfillStartedAt ?? now,
        backfillCompletedAt: now,
        backfillCursor: "",
        updatedAt: now,
      });
      return { processed: 0, done: true, cursor: "", scanned: 0, distinct: 0 };
    }

    const distinct: string[] = [];
    const seen = new Set<string>();
    for (const row of rows as any[]) {
      const userId = String(row.userId ?? "");
      if (!userId || seen.has(userId)) continue;
      seen.add(userId);
      distinct.push(userId);
    }

    const batch = distinct.slice(0, limit);
    if (!batch.length) {
      // Defensive: malformed/empty userIds cannot be counted; do not loop.
      await ctx.db.patch(state._id, {
        backfillStartedAt: state.backfillStartedAt ?? now,
        backfillCompletedAt: now,
        backfillCursor: "",
        updatedAt: now,
      });
      return { processed: 0, done: true, cursor: "", scanned: rows.length, distinct: 0 };
    }
    for (const userId of batch) {
      const unread = await ctx.db
        .query("app_notifications")
        .withIndex("by_user_read", (q: any) =>
          q.eq("userId", userId).eq("isRead", false)
        )
        .collect();
      await setUnreadCounter(ctx, userId, unread.length);
    }

    const last = batch[batch.length - 1] || "";
    const reachedEnd = rows.length < maxRows;
    const done = reachedEnd && batch.length === distinct.length;

    await ctx.db.patch(state._id, {
      backfillStartedAt: state.backfillStartedAt ?? now,
      backfillCursor: done ? "" : last,
      backfillCompletedAt: done ? now : state.backfillCompletedAt,
      updatedAt: now,
    });

    return {
      processed: batch.length,
      done,
      cursor: done ? "" : last,
      scanned: rows.length,
      distinct: distinct.length,
    };
  },
});

/** Bounded drift detection (read-only) for live verification. */
export const getUnreadCounterDrift = internalQuery({
  args: { limit: v.optional(v.number()), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const limit = Math.max(1, Math.min(args.limit ?? DEFAULT_RECONCILE_USERS, MAX_RECONCILE_USERS));
    const cursor = args.cursor || "";
    const counters = await ctx.db
      .query("app_notification_unread_counters")
      .withIndex("by_user", (q: any) =>
        cursor ? q.gt("userId", cursor) : q.gte("userId", "")
      )
      .order("asc")
      .take(limit);
    const mismatches: Array<{ userId: string; counter: number; actual: number }> = [];
    for (const counter of counters as any[]) {
      const unread = await ctx.db
        .query("app_notifications")
        .withIndex("by_user_read", (q: any) =>
          q.eq("userId", counter.userId).eq("isRead", false)
        )
        .collect();
      const actual = unread.length;
      if (actual !== Number(counter.unreadCount)) {
        mismatches.push({ userId: counter.userId, counter: Number(counter.unreadCount), actual });
      }
    }
    const last = counters.length ? String((counters as any[])[counters.length - 1].userId) : "";
    return {
      checked: counters.length,
      mismatches,
      done: counters.length < limit,
      nextCursor: last,
    };
  },
});

/** Bounded reconcile: compare each counter to the actual unread rows and correct. */
export const reconcileUnreadCounters = internalMutation({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    let state = await ensureCounterState(ctx);
    const limit = Math.max(1, Math.min(args.limit ?? DEFAULT_RECONCILE_USERS, MAX_RECONCILE_USERS));
    const cursor = state.reconcileCursor || "";

    if (!cursor) {
      // Start a fresh full pass. A completed pass with drift does not satisfy the
      // activation gate until a later pass reports zero drift.
      await ctx.db.patch(state._id, {
        reconcileStartedAt: now,
        reconcileCompletedAt: undefined,
        reconcileDriftTotal: 0,
        updatedAt: now,
      });
      state = (await ctx.db.get(state._id)) as CounterState;
    }

    const counters = await ctx.db
      .query("app_notification_unread_counters")
      .withIndex("by_user", (q: any) =>
        cursor ? q.gt("userId", cursor) : q.gte("userId", "")
      )
      .order("asc")
      .take(limit);

    if (!counters.length) {
      const total = Number(state.reconcileDriftTotal) || 0;
      await ctx.db.patch(state._id, {
        reconcileCursor: "",
        reconcileCompletedAt: now,
        lastReconciledAt: now,
        lastDriftCount: total,
        updatedAt: now,
      });
      return { checked: 0, drifted: 0, total, done: true, mismatches: [] };
    }

    let drifted = 0;
    const mismatches: Array<{ userId: string; counter: number; actual: number }> = [];
    for (const counter of counters as any[]) {
      const unread = await ctx.db
        .query("app_notifications")
        .withIndex("by_user_read", (q: any) =>
          q.eq("userId", counter.userId).eq("isRead", false)
        )
        .collect();
      const actual = unread.length;
      if (actual !== Number(counter.unreadCount)) {
        await ctx.db.patch(counter._id, { unreadCount: actual, updatedAt: now });
        drifted++;
        if (mismatches.length < 10) {
          mismatches.push({ userId: counter.userId, counter: Number(counter.unreadCount), actual });
        }
      }
    }

    const last = String((counters as any[])[counters.length - 1].userId);
    const total = (Number(state.reconcileDriftTotal) || 0) + drifted;
    const done = counters.length < limit;
    await ctx.db.patch(state._id, {
      reconcileCursor: done ? "" : last,
      reconcileCompletedAt: done ? now : undefined,
      reconcileDriftTotal: total,
      lastReconciledAt: now,
      lastDriftCount: total,
      updatedAt: now,
    });
    return { checked: counters.length, drifted, total, done, mismatches };
  },
});

/** Operator visibility: activation gate, cursors and last drift result. */
export const unreadCounterStatus = internalQuery({
  args: {},
  handler: async (ctx) => {
    const state = await getCounterState(ctx);
    return {
      state,
      ready: Boolean(state && state.ready),
      backfillComplete: Boolean(state && state.backfillCompletedAt),
      reconcileComplete: Boolean(state && state.reconcileCompletedAt),
      lastDriftCount: state ? Number(state.lastDriftCount) || 0 : null,
    };
  },
});

/** Flip the header to the counter only after a complete backfill and a zero-drift reconcile. */
export const activateUnreadCounters = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const state = await ensureCounterState(ctx);
    if (state.ready) return { activated: true, already: true };
    if (!state.backfillCompletedAt) {
      throw new Error("Activation blocked: backfill has not completed.");
    }
    if (state.backfillCursor) {
      throw new Error("Activation blocked: backfill cursor is not at the end.");
    }
    if (!state.reconcileCompletedAt) {
      throw new Error("Activation blocked: reconciliation has not completed.");
    }
    if (state.reconcileCursor) {
      throw new Error("Activation blocked: reconciliation cursor is not at the end.");
    }
    if ((Number(state.lastDriftCount) || 0) !== 0) {
      throw new Error(`Activation blocked: last reconciliation reported ${state.lastDriftCount} drift(s).`);
    }
    await ctx.db.patch(state._id, {
      ready: true,
      activatedAt: now,
      updatedAt: now,
    });
    return { activated: true, already: false };
  },
});

/** Rollback lever: stop trusting the counter immediately (legacy exact count resumes). */
export const deactivateUnreadCounters = internalMutation({
  args: {},
  handler: async (ctx) => {
    const state = await getCounterState(ctx);
    if (!state) return { deactivated: false, reason: "not initialised" };
    await ctx.db.patch(state._id, { ready: false, updatedAt: Date.now() });
    return { deactivated: true };
  },
});

/** Detect an app_notifications doc fetched through the generic ctx.db.get path. */
export function isAppNotificationDoc(doc: any): boolean {
  return Boolean(
    doc &&
      "priority" in doc &&
      "body" in doc &&
      "actionType" in doc &&
      typeof doc.userId === "string"
  );
}

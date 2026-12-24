# Denormalised unread notification counter — rollout and operations

Delivery 3, 2026-12-24. Source: `convex/notificationCounters.ts`,
`convex/pushNotifications.ts`, `convex/visitorManagement.ts`,
`convex/myFunctions.ts`.

## Ownership key and schema

- `app_notification_unread_counters`: `{ userId: string, unreadCount: number, updatedAt: number }`, index `by_user`.
- `app_notification_counter_state`: one row with `key: "global"`, activation/backfill/reconcile cursors and `ready`.

The counter is keyed by **userId** — the exact field the legacy
`getUnreadNotificationCount` query indexed (`userId` + `isRead === false`,
no firm filter). A user with notifications across firms, or with a null
`firmId`, is counted exactly as before. `unreadCount` is never negative.

## Write paths maintained

Creators (unread → counter +1 in the same mutation):

- `pushNotifications.notifyAppUpdate` (bulk, one per user).
- `pushNotifications.recordInAppNotification` (internal test/system writes).
- `visitorManagement.checkInVisitor` resident-arrival bell.

Read/status paths:

- `pushNotifications.markNotificationRead` (unread → read, counter −1 once).
- `pushNotifications.markAllNotificationsRead` (every unread row read, counter set to 0).
- `myFunctions.markNotificationsAsRead` when an `app_notifications` ID is
  passed through the generic path: ownership enforced, counter −1 once.

There is no delete or archive path for `app_notifications`. `clearAllNotifications`
deletes only the separate `notifications` table; app rows and counters are
untouched. Creating an already-read app notification is not supported by any
writer; the helper would not count it if it were.

Atomicity: each creator/read transition writes the notification and the counter
in the same Convex mutation transaction. A failed counter write after a creator
insert deletes the inserted row (best-effort notification paths cannot leave an
uncounted row). Idempotent edges: repeated mark-read is a no-op; mark-all sets
the exact count to 0. Retries are safe because Convex replays the whole
transaction.

## Zero-downtime staged rollout

1. **Deploy the code.** The schema and writer paths ship together. The public
   `getUnreadNotificationCount` still returns the **legacy exact count** while
   `app_notification_counter_state.ready` is false, so the header never trusts a
   partially backfilled counter. Every new notification already maintains its
   counter.
2. **Backfill existing records in bounded batches** (never one unbounded scan):
   ```bash
   CONVEX_DEPLOYMENT=dev:grand-starfish-982 \
   CONVEX_DEPLOY_KEY="$CONVEX_DEPLOY_KEY_CONTINUATION" \
     npx convex run notificationCounters:backfillUnreadCounters --prod \
     '{"limit":100,"maxRows":5000}'
   ```
   Repeat until `done: true`. The cursor is persisted in
   `app_notification_counter_state.backfillCursor`; an interrupted run resumes.
   Backfill SETS each user's exact count — it never increments, so a write that
   lands during backfill is not double-counted (Convex serialises the counter
   read/write; a conflict retries the transaction).
3. **Reconcile in bounded batches**:
   ```bash
   npx convex run notificationCounters:reconcileUnreadCounters --prod '{"limit":200}'
   ```
   Repeat until `done: true` and `lastDriftCount: 0`. A pass with drift blocks
   activation; a later zero-drift full pass is required.
4. **Activate the header**:
   ```bash
   npx convex run notificationCounters:unreadCounterStatus --prod '{}'
   npx convex run notificationCounters:activateUnreadCounters --prod '{}'
   ```
   Activation refuses unless backfill is complete, the backfill cursor is at the
   end, reconciliation is complete, the reconcile cursor is at the end and the
   last full pass reported zero drift.
5. **Verify**:
   ```bash
   npx convex run notificationCounters:getUnreadCounterDrift --prod '{"limit":200}'
   ```
   Page with `cursor` until `done: true`; `mismatches` must be empty. The
   6-hourly cron `reconcileUnreadNotificationCounters` continues the sweep
   after activation.

## Rollback

`npx convex run notificationCounters:deactivateUnreadCounters --prod '{}'`
immediately sets `ready: false`; the header resumes the legacy exact count on
the next reactive read. No data is deleted.

## Safety notes

- No destructive migration. Existing notifications are read and counted, never
  rewritten or deleted.
- New users with no notifications have no counter row; after activation an
  absent row means 0, which is correct.
- Counters for users with only read notifications are explicitly backfilled to 0.
- `backups.ts` includes both counter tables.
- The header query is reactive: counter patches and the state change invalidate
  the Convex subscription.

## Verification record

See the delivery report for the live backfill/reconcile/activation results and
the drift check after production activation.

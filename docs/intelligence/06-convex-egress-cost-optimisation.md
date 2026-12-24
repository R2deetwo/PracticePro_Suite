# PracticePro Intelligence — 06. Convex Egress & Cost Optimisation Report

**Round:** 2026-12-23. Principle from the mandate: correctness, security and freshness are never sacrificed for usage; every material change is measured or bounded-and-documented.

## 1. What was already optimised (verified, left untouched)

- The Item-4 bounding pass: 183 `.collect()` → calibrated `.take(n)` (METADATA_CAPS in `myFunctions.ts`); 1,109 indexed reads vs 609 in-JS filters.
- Binaries in file storage (never base64 in DB rows — `documentsIntegrity.ts` strips dataUrls).
- Denormalized counters that existed: `whatsappMessagesSent` (+monthly reset cron), dispatch-ledger dedup keys.
- Retention crons keeping growth bounded (sessions, error_events 30d, gate logs 30–180d, read notifications, vox audio, archive).
- Founder polling loops (10–30s `setInterval` re-reads in the founder APK): founder-only (1 user), negligible platform cost — registered, not changed.

## 2. Correctness fix that also restores intelligence integrity

**The deploy-time date bug** (`crons.ts` passed `new Date()` evaluated at deploy). Effect: every nightly run stamped the same calendar day — duplicate `usage_snapshots` rows piled onto one date and `firm_health_scores` matter-growth compared against wrong snapshots. Cost impact is secondary; this was an intelligence-correctness defect. Fixed: date computed inside the run (`args.date ?? utcDayFor(Date.now())`), pinned by tests.

## 3. Egress/read reductions implemented this round

| Change | File | Effect |
|---|---|---|
| **Batched telemetry flush** — one `analytics:trackEvents` mutation per flush window instead of one `trackEvent` mutation per event | `src/utils/usageTelemetry.ts` | N module-opens in an 8s window → **1 function execution instead of N**; same rows, idempotent (clientEventId dedupe) |
| **Indexed daily counting** — module-opens counted via the new `by_firm_event` index + window filter instead of whole-firm scans | `convex/analytics.ts` | Nightly job reads per-firm day-window slices, caps 1000/500/1000/500 (documented truncation) |
| **Shortlet listings read bounded** (`take(500)`) | `convex/shortletReports.ts` | Bounded directory read; reservations/payments/nights deliberately left exact — **financial truth must not be truncated** (the file's own contract); period indexes registered (§4) |
| **Weekly table-size data surfaced** | `convex/queryMetrics.ts` | Zero new reads — the weekly recording existed; restoring the reader adds one founder-gated query on 52 tiny rows |

## 4. Registered follow-ups (P1/P2 from the egress audit — not built this round)

| Priority | Finding | Fix category | Why deferred |
|---|---|---|---|
| P1 | `shortletConsole.getTodayBoard` reads 4 whole firm tables unbounded; every task/ticket write re-pushes the board | paginate + per-day indexed reads | Needs new date indexes; touches the busiest shortlet surface — deserves its own tested change |
| P1 | `portals.getClient*` family: firm-wide 2000–5000-row scans filtered in JS by client | add `by_clientId`-family indexes + indexed reads | Schema index additions + portal hook rewrites; must be validated against every portal surface |
| P1 — **DELIVERED 2026-12-24 (Delivery 3)** | `getUnreadNotificationCount`: indexed collect of full unread docs to return `.length`, subscribed by every signed-in user (Header badge) | Denormalised per-user counter (`app_notification_unread_counters`), gated by `app_notification_counter_state.ready`; legacy exact count remains until a complete backfill + zero-drift reconcile pass | Six write paths found and wired (3 creators, 2 app-specific read paths, 1 generic `markNotificationsAsRead` route); bounded restartable backfill and 6-hourly drift sweep. See `convex/notificationCounters.ts` |
| P2 | `getFirmActivityFeed`: `take(500)` + JS sort + slice | keyset pagination on `(firmId, timestamp)` | `firmActivity.timestamp` is a nullable string (mixed formats) — an index rewrite risks ordering regressions; needs a timestamp-normalization pass first |
| P2 | `shortletReports` period queries unbounded collects | period compound indexes | Financial exactness — indexes first (see §3) |
| P2 | `legal/queue` + `legal/engine` stats reads `.take(10000)` | aggregate counters | Admin-only, low frequency |
| P3 | Founder APK polling intervals (10–30s) | lengthen or make reactive | Single-user cost, negligible |

## 5. Cost posture of the NEW telemetry

- Ingestion: 1 mutation/8s idle window per active staff session (≤25 events) — bounded and small; pagehide flush adds at most 1 more per session.
- Nightly aggregation: per firm ~8 bounded reads (caps documented) × ≤500 firms, once daily — the same order as the pre-existing job.
- Retention jobs: telescoping deletes (20×300 rows/day each) — can never become a load event.
- Client error capture: ≤20 reports/session, throttled + deduped, 30-day purge — bounded by construction.
- No new realtime subscriptions were introduced anywhere.

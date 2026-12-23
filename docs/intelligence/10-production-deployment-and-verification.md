# PracticePro Intelligence — 10. Production Deployment & Verification Report

**Round:** 2026-12-23. Status: **development-verified, production-push pending credentials.** The distinction the mandate requires is preserved explicitly: nothing on this branch is claimed as production-verified.

## 1. Deploy package

| Item | Value |
|---|---|
| Branch | `feat/intelligence-telemetry` (one commit on top of production `main` at `29f1262b`) |
| Working tree | `/home/z/my-project/work/repo` (fully verified) |
| Backend impact | Additive only: optional fields + 2 indexes on `analytics_events`, optional fields on `usage_snapshots`/`error_events`, 5 new Convex functions (`analytics:trackEvents`, `analytics:purgeOldAnalyticsEvents`, `communications:purgeOldEmailDeliveries`, `queryMetrics:getTableSizeHistory`, `founderMetrics:getProductActivityDigest`, `observability:reportClientError`), 2 new crons + 1 fixed cron registration. **No data migration required.** |
| Frontend impact | Telemetry client batch upgrade, client error reporter (new), founder APK AnalyticsView/SystemStatus additions, AuthContext/GlobalErrorBoundary/main.tsx wiring |
| Rollback | Revert is safe: all changes additive; disabling = revert commit + redeploy (no data loss — purges only touch rows past their retention windows) |

## 2. Pre-deploy verification (completed — see doc 08)

vitest 7999 passed / 1 skipped · tsc clean · lint + all ratchet guards green · production build healthy.

## 3. Deploy sequence (operator)

1. Push: `git push origin feat/intelligence-telemetry:main` (fast-forward; "Deploy to Production" workflow auto-triggers, as observed for the 2026-12-23 gate fix).
2. Convex functions + schema deploy (per the repo's existing production pipeline).
3. Confirm in the Convex dashboard: crons registered (purgeOldAnalyticsEvents 03:40, purgeOldEmailDeliveries 03:50, aggregateDailyMetrics 00:00 with empty args).

## 4. Production verification checklist (owner, after deploy)

| # | Check | Expected | Where |
|---|---|---|---|
| 1 | Founder APK AnalyticsView renders | KPI cards + NEW "Module Adoption" + "Product Activity" sections load without errors | Founder APK → Analytics |
| 2 | SystemStatus renders | NEW "Data Growth" card ("No weekly recording has landed yet" until first Sunday run is acceptable) | Founder APK → System Status |
| 3 | Client error path | Any staff-side console error appears as scope `client` row on SystemStatus (testable by dev tools in production) | Founder APK → System Status |
| 4 | First nightly run | `usage_snapshots` for the run date carry `telemetry` counters; only ONE row per firm per date (date-fix proof) | Convex dashboard → usage_snapshots |
| 5 | Ingestion | `module_open` events arrive with `product` + `source: 'usageTelemetry'` + `clientEventId` populated; a forced duplicate flush does not double-count | Convex dashboard → analytics_events |
| 6 | Retention | Next 03:40/03:50 runs log zero-to-small deletions (no backlog initially) | Convex logs |
| 7 | Regression spot-check | Ordinary navigation, DraftPro open, theme long-press — no "Verifying your workspace…" flash (the 2026-12-23 gate fix remains intact on this branch) | Staff workspace |

## 5. Verification status matrix

| Layer | Dev-verified | Production-verified |
|---|---|---|
| Audit + architecture (docs 01–02) | Yes | n/a (documentation) |
| Instrumentation (doc 03) | Yes (tests) | Pending checklist §4 |
| Founder intelligence (doc 05) | Yes (tests + build) | Pending §4.1–4.2 |
| Cost changes (doc 06) | Yes (tests + build) | Pending §4.4–4.6 |
| Privacy/retention (doc 07) | Yes (tests) | Pending §4.6 |
| Deployment itself | — | **Blocked: needs GitHub write credentials + deploy trigger** |

# PracticePro Intelligence — 10. Production Deployment & Verification Report

**Round:** 2026-12-23. Status: **pushed to production `main` (two CI rounds — one CI-caught ratchet fix); owner verification checklist §4 remains open.** The distinction the mandate requires is preserved explicitly: deploy-triggered and green ≠ production-verified end-to-end.

## 1. Deploy package

| Item | Value |
|---|---|
| Branch | `feat/intelligence-telemetry` (one commit `4654a716` on top of production `main` at `7343efe9` — main had advanced past `29f1262b` with CI version bumps + the email round before this branch was cut; the branch rides the current tip) |
| Working tree | `/home/z/my-project/work/repo` (fully verified) |
| Backend impact | Additive only: optional fields + 2 indexes on `analytics_events`, optional fields on `usage_snapshots`/`error_events`, 5 new Convex functions (`analytics:trackEvents`, `analytics:purgeOldAnalyticsEvents`, `communications:purgeOldEmailDeliveries`, `queryMetrics:getTableSizeHistory`, `founderMetrics:getProductActivityDigest`, `observability:reportClientError`), 2 new crons + 1 fixed cron registration. **No data migration required.** |
| Frontend impact | Telemetry client batch upgrade, client error reporter (new), founder APK AnalyticsView/SystemStatus additions, AuthContext/GlobalErrorBoundary/main.tsx wiring |
| Rollback | Revert is safe: all changes additive; disabling = revert commit + redeploy (no data loss — purges only touch rows past their retention windows) |

## 2. Pre-deploy verification (completed — see doc 08)

vitest 7999 passed / 1 skipped · tsc clean · lint + all ratchet guards green · production build healthy.

## 3. Deployment record (2026-12-23, executed with an operator-provided credential)

| # | Event | Evidence |
|---|---|---|
| 1 | Pre-push re-verification on the exact tree (`4654a716`, clean): convex tsc 0 · app tsc 0 · new suites (telemetryCatalogParity 20 / telemetryIngestionPins 26 / clientErrorTelemetry 13) · adjacent suites · full suite re-run after the fix | Local vitest run 2026-12-23 |
| 2 | **Push 1** 04:11 UTC: branch + fast-forward `7343efe9 → 4654a716` on `main`; 8 workflows triggered (Deploy to Production, Deploy to Staging, Tests ×2, E2E smoke, CodeQL, Build Admin/Android APK) | `ls-remote` = `4654a716` on both refs; GitHub Actions run list |
| 3 | **CI caught a real miss:** the Tests workflow FAILED at the design-token ratchet — `rounded-xl` grew 74 → 78 (the 4 new AnalyticsView KPI tiles). This gate lives in CI only (`tests.yml`), NOT in local `npm run lint`, so the previous round's "lint ratchets green" claim was true but incomplete. The pre-existing TasksWidget neutral-scale warning also surfaced — verified present at `7343efe9` too (not this round's regression). | CI job log, run 51244632379 |
| 4 | Fix: the 4 tiles moved to `rounded-lg` (tight inner tiles — matches sibling tiles in the same file and STYLE_GUIDE.md). Gate re-run locally: `rounded-xl ratchet held (74/74)`. Full suite re-run on the fixed tree: 423 files / 7,999 passed, 1 pre-existing skip. Identity audit + UI-primitives ratchet re-run green. | Local gate + vitest runs 2026-12-23 |
| 5 | Deploy to Production for `4654a716` **completed success** (superseded by the fix push). E2E smoke, CodeQL, both APK builds, Deploy to Staging: success. | GitHub Actions run 51244632292 |
| 6 | **Push 2** (this commit): ratchet fix + this record; CI re-runs as the authoritative green for `main` | This commit's Actions run |

## 3b. Post-deploy operator steps (unchanged)

1. Convex functions + schema deploy (per the repo's existing production pipeline).
2. Confirm in the Convex dashboard: crons registered (purgeOldAnalyticsEvents 03:40, purgeOldEmailDeliveries 03:50, aggregateDailyMetrics 00:00 with empty args).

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
| Deployment itself | — | **Pushed + workflow green (see §3); runtime checks §4 pending** |

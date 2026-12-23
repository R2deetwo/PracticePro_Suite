# PracticePro Intelligence — 08. Implementation & Test Evidence

**Round:** 2026-12-23. Every completed item below has verifiable evidence: file paths, test names, and suite results executed on this branch (`feat/intelligence-telemetry`) in this working environment.

## 1. Code changes (dev-verified)

| Change | File(s) | Evidence |
|---|---|---|
| Batch ingestion `analytics:trackEvents` (staff-gated ×1/batch, catalog gates, `clientEventId` idempotency, server-derived product) | `convex/analytics.ts` | source pins in `tests/unit/telemetryIngestionPins.test.ts` ("the batch ingestion endpoint") |
| Event catalog + client mirror | `convex/telemetryCatalog.ts`, `src/utils/telemetryCatalog.ts` | `tests/unit/telemetryCatalogParity.test.ts` — mirror identity, gate behaviour, product normalization |
| Cron date fix + daily operational counters | `convex/analytics.ts` (`aggregateDailyMetrics`), `convex/crons.ts` | date-helper unit tests + source pins ("THE CRON DATE FIX") |
| Client error capture (server mutation + client reporter + wiring) | `convex/observability.ts`, `src/utils/clientErrorTelemetry.ts`, `src/main.tsx`, `src/contexts/AuthContext.tsx`, `src/components/GlobalErrorBoundary.tsx` | `tests/unit/clientErrorTelemetry.test.ts` (13 assertions incl. wiring pins) |
| Retention jobs (analytics 180d, email deliveries 365d) | `convex/analytics.ts`, `convex/communications.ts`, `convex/crons.ts` | retention source pins + exported-constant unit tests |
| Additive schema fields/indexes | `convex/schema.ts` (`analytics_events`, `usage_snapshots`, `error_events`) | schema source pins ("schema: additive telemetry fields") |
| Orphan connections: module usage + data growth + product digest surfaced | `convex/founderMetrics.ts` (`getProductActivityDigest`), `convex/queryMetrics.ts` (`getTableSizeHistory` reinstated), `src/admin/views/AnalyticsView.tsx`, `src/admin/views/SystemStatus.tsx` | source pins ("founder surfacing: orphans are connected") + digest read-scope pin (derived layer only) |
| Telemetry client batch flush + per-event ids | `src/utils/usageTelemetry.ts` | existing `tests/unit/usageTelemetry.test.ts` still green (privacy envelope unchanged) + pins |
| Shortlet listings bounding + honest financial-truth policy | `convex/shortletReports.ts` | source pins ("cost: shortletReports bounding policy") |
| D8 sweep reversal record | `tests/unit/roundDWave3b.test.ts`, `convex/queryMetrics.ts` | sweep updated 61→60 with in-test reversal record |

## 2. Test battery results (this working tree, 2026-12-23)

```
npx vitest run
  Test Files  424 passed | 1 skipped (425)      [413 → 424: +11 new/updated files]
  Tests       7999 passed | 1 skipped (8000)    [7864 → 7999: +135 new assertions]
  VITEST_EXIT=0

NODE_OPTIONS=--max-old-space-size=6144 npx tsc --noEmit   → TSC_EXIT=0
npm run lint (eslint + 7 ratchet guards)                  → LINT_EXIT=0
npm run build (vite + css cache bust + mark-healthy)      → BUILD_EXIT=0 (✓ built in 7.57s)
```

New/updated test files:
- `tests/unit/telemetryCatalogParity.test.ts` (new)
- `tests/unit/telemetryIngestionPins.test.ts` (new)
- `tests/unit/clientErrorTelemetry.test.ts` (new)
- `tests/unit/roundDWave3b.test.ts` (updated: D8 reversal)
- `tests/unit/usageTelemetry.test.ts` (unchanged, still green — the privacy envelope contract held through the batch upgrade)

## 3. Security/isolation/correctness test coverage

- **Isolation:** pins that the batch mutation resolves the caller exactly once from the verified session and derives product server-side; anonymous writes remain allow-list-restricted (legacy `trackEvent` pins).
- **Correctness:** date helpers round-trip; cron registration pinned to `{}`; counters pinned to their source indexes and caps; financial-truth reads pinned UNCAPPED.
- **Privacy:** name gate rejects junk/oversize; properties gate rejects content-shaped payloads (long strings, deep nesting, oversize); error envelope truncations pinned at both client and server; digest read-scope pinned to the derived layer.
- **Reliability posture:** reporter/report/install never throw on hostile input; double-install idempotent; telemetry failures swallowed by design.

## 4. Development-completion vs production-verification

Everything above is **development-verified** on this branch. Production verification (deploy → founder APK render → first nightly run producing correctly-dated snapshots → client errors arriving on the SystemStatus board) is a separate gate and is tracked in doc 10.

# PracticePro Intelligence — 02. Unified Architecture & Data-Flow Documentation

**Round:** Intelligence, Unified Telemetry & Operational Data Architecture — 2026-12-23

## 1. The three layers (ownership, retention, access, lineage)

```
┌─────────────────────────────────────────────────────────────────────────┐
│  LAYER A — OPERATIONAL DATA (the business records themselves)           │
│  195 tables: matters, tenancies, ledger_entries, visitor_tokens,        │
│  invoices, service_charges, maintenance_tickets, subscriptionRequests…  │
│  Owner: the product code (session-derived writers only).                │
│  Retention: per-product policies (gate logs 30–180d, sessions, vox…) —  │
│    existing purge crons; NEVER purged by the intelligence layer.        │
│  Access: staff/portal callers scoped to their own firmId; founder only  │
│    via founderMetrics aggregates (never raw cross-firm reads).          │
└──────────────┬──────────────────────────────────────────────────────────┘
               │ nightly scheduled aggregation (aggregateDailyMetrics)
               │ reads bounded index slices, writes COUNTERS ONLY
               ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  LAYER B — PRODUCT TELEMETRY (events ABOUT usage, not copies of data)   │
│  analytics_events  ← trackEvent (legacy, anonymous page_view funnel)    │
│                     ← trackEvents (NEW batch: catalog-gated,            │
│                        clientEventId-idempotent, product-attributed)    │
│  error_events      ← observability.logError (backend scopes)            │
│                     ← reportClientError (NEW scope 'client')            │
│  workflow_events / shortlet_events / securityEvents / audit_logs        │
│  (operational event ledgers that double as telemetry sources)           │
│  Owner: telemetry modules. Retention: analytics_events 180d (NEW),      │
│    error_events 30d, gate logs 30–180d (existing).                      │
│  Access: staff-gated writes (verified session); founder-gated reads.    │
└──────────────┬──────────────────────────────────────────────────────────┘
               │ nightly rollups (usage_snapshots.telemetry), on-demand
               │ founder queries (founderMetrics), weekly size records
               ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  LAYER C — DERIVED INTELLIGENCE (aggregates, commercially useful)       │
│  usage_snapshots(+telemetry) · firm_health_scores · table_size_records  │
│  founderMetrics queries · getProductActivityDigest (NEW)                │
│  Owner: intelligence modules (analytics/founderMetrics/queryMetrics).   │
│  Retention: durable (small aggregates, kept).                           │
│  Access: founder-only (requireFounder) via the founder APK.             │
│  Lineage: every counter traces to its source table in the writer's      │
│    comments + doc 03 instrumentation register.                          │
└─────────────────────────────────────────────────────────────────────────┘
```

**The boundary rule (enforced in code):** intelligence code reads operational
tables only inside *scheduled, bounded, count-only* jobs, and founder queries
read the derived layer or bounded, founder-gated slices — never raw cross-firm
customer records. `getProductActivityDigest` is pinned by test to read ONLY
`usage_snapshots` (no matters/documents/invoices/ledger/tenancies/visitor
tables).

## 2. Data flows

### 2.1 Usage telemetry (adoption signal)

```
UI nav / Settings / Financials / Help click
  → trackModuleOpen(name)                [src/utils/usageTelemetry.ts]
      allowlist + name-shape gate (client optimization)
  → queue (max 25, 8s idle flush, pagehide flush)
  → ONE fetch → analytics:trackEvents    [convex/analytics.ts]
      requireStaffCaller ×1 (verified session; identity = server-resolved)
      per event: catalog name gate + properties gate (convex/telemetryCatalog.ts)
                 clientEventId dedupe (by_client_event, 7-day lookback)
      product = normalizeProduct(firms.product)  [server-derived]
      timestamp = server Date.now()
  → analytics_events row {firmId, userId, event, properties, timestamp,
                          product, source, clientEventId}
  → purge at 180d (purgeOldAnalyticsEvents, daily 03:40 UTC)
```

Legacy single events (`trackEvent`) keep their exact behavior, including the
anonymous `page_view` marketing funnel (`firmId='public'`, `userId='anonymous'`).

### 2.2 Reliability telemetry

```
window.error / unhandledrejection (main.tsx install, prod-only)
GlobalErrorBoundary.componentDidCatch      [React render crashes]
  → clientErrorTelemetry.reportClientError  [src/utils/clientErrorTelemetry.ts]
      session-bound (AuthContext configure/clear), 20/session cap,
      30s per-fingerprint throttle, message 600 / stack 1500 / context 800 chars,
      route pathname only (query/hash stripped)
  → observability:reportClientError          [convex/observability.ts]
      resolveCaller(sessionToken) — verified session required
      re-truncation + fingerprint dedupe (5-min window, by_scope scan)
  → error_events {scope:'client', fingerprint, firmId, userId, …}
  → SAME founder surface as backend errors (getSystemErrors → SystemStatus)
  → 30-day purge (existing purgeOldErrorEvents cron)
```

### 2.3 Nightly operational-activity aggregation (existing records → counters)

```
cron 00:00 UTC → aggregateDailyMetrics      [convex/analytics.ts]
  date = utcDayFor(Date.now())  INSIDE the run (deploy-time bug fixed)
  per firm (cap 500):
    matters/users/invoices snapshots  (existing, by_firm caps 1000/500/500)
    moduleOpens     ← analytics_events by_firm_event + timestamp window (cap 1000)
    workflow.*      ← workflow_events by_firm_created [day window]  (cap 500)
    sentry.*        ← visitor_tokens by_firm (cap 1000) + securityEvents by_firm (cap 500)
  → usage_snapshots {date, firmId, totals…, telemetry:{moduleOpens,workflow,sentry}}
  → firm_health_scores (existing score formula)
```

### 2.4 Founder intelligence surfaces

```
founder APK ─ AnalyticsView ─→ getFounderMetrics (KPIs, MRR, growth)
                             ├→ getModuleUsageSummary   (module adoption, 30d)
                             └→ getProductActivityDigest(7-day ops counters,
                                per-product, per-day)
            ─ SystemStatus ─→ getSystemErrors (24h/7d, ALL scopes incl. client)
                             └→ getTableSizeHistory (weekly data growth)
            — all requireFounder (role 'Founder', session-verified)
```

## 3. Consistency, idempotency, failure handling

- **Event naming:** single catalog (`convex/telemetryCatalog.ts` ↔ `src/utils/telemetryCatalog.ts`, parity-tested): frozen legacy names, strict snake_case for new events, ADMIN ACTION prefix rule.
- **Timestamps:** server-authoritative at ingestion (client clock never trusted).
- **Product/env identification:** product derived from the firms record server-side; environment gating is build-time (`import.meta.env.PROD`) — dev/test sessions never emit.
- **Tenant attribution:** `firmId` always the verified caller's own firm (`requireStaffCaller`/`assertSameFirm`); anonymous rows restricted to the `page_view` allow-list with public markers.
- **Deduplication/idempotency:** `clientEventId` unique-path lookup before insert (7-day replay window); client caps queues (25) and reports (20/session, 30s fingerprint throttle); server-side 5-min identical-fingerprint suppression for client errors.
- **Reliable ingestion:** batched (1 mutation per flush) with per-event isolation — one malformed event is skipped and counted, never fatal to its batch; fire-and-forget client posture (analytics can never break the app).
- **Failure handling:** all telemetry sends swallow errors by design; backend aggregation failures surface through `withCronReporting` → `error_events`.

## 4. What was deliberately NOT built

- **No new telemetry table.** `analytics_events` was extended (additive optional fields + two indexes) — a second ledger would duplicate infrastructure the mandate forbids.
- **No realtime intelligence subscriptions.** All intelligence is scheduled or on-demand founder queries.
- **No new standalone analytics product.** The founder APK's existing views gained sections.
- **No cross-firm raw-record access for the founder** beyond what already existed founder-gated.

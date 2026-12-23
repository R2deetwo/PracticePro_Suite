# PracticePro Intelligence — 03. Product-by-Product Instrumentation Register

**Round:** 2026-12-23. "Implemented" = code merged on this branch, dev-verified (see doc 08). Production verification pending deploy (doc 10).

## SENTRY — security & physical-access intelligence

| Instrument | Source records | Implementation | Status |
|---|---|---|---|
| Gate check-ins / check-outs (daily, per firm) | `visitor_tokens.checkedInAt/checkedOutAt` | `aggregateDailyMetrics` → `usage_snapshots.telemetry.sentry.{gateCheckIns,gateCheckOuts}` (by_firm cap 1000, day-window filter) | **Implemented (dev)** |
| Denied entries / rejected passes (daily) | `securityEvents` (`sentry_denied_entry`, `sentry_pass_attempt_rejected`) | same snapshot path | **Implemented (dev)** |
| Founder digest (7-day, per product) | `usage_snapshots` | `getProductActivityDigest` → AnalyticsView "Sentry — gate movement" | **Implemented (dev)** |
| Daily gate report (on-site, expected, completed) | `visitor_tokens` | existing `getSentryDailyReport` (`visitorManagement.ts:2642`) | Pre-existing, verified |
| Security report (denied/rejected/throttled) | `visitor_tokens` + `securityEvents` | existing `getSentrySecurityReport` (`:2744`) | Pre-existing, verified |
| Staff attendance (duration derivation) | `visitor_tokens` staff passes | existing `getStaffAttendance` (`:2955`) | Pre-existing, verified |
| Estate alerts (7-day) | `securityEvents` | existing `getEstateSecurityAlerts` (`sentryPortal.ts:1290`) | Pre-existing, verified |
| Footfall/occupancy patterns (hourly curves, repeat-visitor frequency) | derived | **NOT implemented this round** — needs a `by_firm_date` compound index on `visitor_tokens` first; measured-vs-estimated distinction registered in doc 09 | Registered |

**Measured vs inferred (Sentry):** every counter above is a MEASURED fact from recorded gate events. Nothing in this round infers presence, identity or movement patterns; future footfall curves must be labelled as measured (gate events) vs inferred (occupancy estimates) in their UI.

## ATRIUM — estate & property intelligence

| Instrument | Source records | Implementation | Status |
|---|---|---|---|
| Tenancy flow (allocations/renewals/endings, daily) | `workflow_events` (typed ledger) | `usage_snapshots.telemetry.workflow.{tenancyAllocated,tenancyRenewed,tenancyEnded}` → digest | **Implemented (dev)** |
| Financial overview (6-month income/risk buckets, defaulters, outstanding) | `ledger_entries`, `service_charges`, `payment_proofs` | existing `financialReporting.getFinancialOverview` | Pre-existing, verified |
| Rent roll / per-unit reports | `ledger_entries`, `tenancies` | existing `getFinancialReports` | Pre-existing, verified |
| Estate ops overview (tickets, bookings, notices, visitors on site) | tickets/bookings/notices | existing `estateOperations.getEstateOpsOverview` | Pre-existing, verified |
| Shortlet performance (occupancy, ADR, RevPAU, cancellations) | shortlet tables | existing `shortletReports` — listings read bounded this round; financial reads deliberately uncapped (doc 06 §3) | Pre-existing + bounded |
| Aggregate resident reporting (no individual exposure) | derived | digest-level counters only; resident-level data stays behind existing portal scoping | Enforced by design |
| Maintenance resolution-time patterns | `maintenance_tickets` | **NOT implemented this round** — needs ticket lifecycle timestamps audit; registered (doc 09) | Registered |

## VEGA — conservative product telemetry

| Instrument | Source records | Implementation | Status |
|---|---|---|---|
| Module adoption (nav/Settings/Financials/Help opens) | `analytics_events` (`module_open`) | existing D15 emitter → **NEW batched ingestion** + AnalyticsView adoption panel | Implemented + connected (dev) |
| Workflow volume (matters created, invoices issued, documents uploaded, tasks completed, daily) | `workflow_events` | `usage_snapshots.telemetry.workflow.*` → digest | **Implemented (dev)** |
| Client error visibility (app reliability) | `error_events` scope `client` | **NEW** client capture → SystemStatus | **Implemented (dev)** |
| Subscription & usage behaviour | `firms`, `subscriptionRequests`, `usage_snapshots` | existing `getFounderMetrics` MRR/trial metrics + health scores | Pre-existing, verified |
| Platform reliability (backend errors) | `error_events` | existing `observability` pipeline | Pre-existing, verified |

**Privacy envelope (VEGA, enforced in code):** telemetry carries module NAMES and counts only — no document content, no matter substance, no client communications, no legal research content, no record ids in the adoption stream. The properties gate (1KB / ≤128-char strings / one nesting level) plus the catalog name gate make content leakage a hard server-side reject. Firm/workspace isolation rides `requireStaffCaller` (same-firm assertion).

## KOMPLETE — internal identity (not a public product)

Komplete firms flow through the same backend counters (product `komplete`); the mandate's rule that Komplete stays an internal identity is preserved — nothing new exposes Komplete as a public product surface.

## Cross-product

| Instrument | Status |
|---|---|
| Batch ingestion with idempotency + catalog gates | **Implemented (dev)** |
| Event catalog (naming contract, mirror parity) | **Implemented (dev)** |
| Retention jobs (analytics 180d, email deliveries 365d) | **Implemented (dev)** |
| Data-growth visibility (weekly table sizes) | **Implemented (dev)** — reader restored + surfaced |
| Client error capture | **Implemented (dev)** |

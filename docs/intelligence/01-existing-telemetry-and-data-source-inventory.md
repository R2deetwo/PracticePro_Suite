# PracticePro Intelligence — 01. Existing Telemetry & Data-Source Inventory

**Round:** Intelligence, Unified Telemetry & Operational Data Architecture — 2026-12-23
**Method:** full-repo audit (schema, Convex modules, frontend consumers, crons, CI workflows) before any implementation. Evidence is file-anchored; statuses follow the six-value register required by the mandate.

## 0. Register legend

| Status | Meaning |
|---|---|
| Implemented + verified | Live, has a real writer AND reader, and is exercised in production surfaces |
| Implemented but not connected | Function/table exists with a writer or a reader but not both (orphan) |
| Implemented but not functioning | Wired but provably broken or inert in production |
| Partially implemented | One leg of the loop missing or bounded/documented truncation |
| Not implemented | Mandate-relevant capability with no code |
| Not necessary | Deliberately absent; the mandate's answer is already covered elsewhere |

## 1. Layer map (what already exists)

PracticePro runs **one Convex backend** (`convex/`, 177 modules, **195 tables** in `convex/schema.ts`) behind **one React SPA** (VEGA + Atrium + Komplete in one shell) plus a separate **founder APK** (`src/admin/`, own auth). The three-layer separation the mandate requires is already *implicit* in the codebase — this round makes it explicit and closes the gaps:

- **Layer A — Operational data:** the 195 business tables (`matters`, `tenancies`, `ledger_entries`, `visitor_tokens`, `invoices`, `service_charges`, `maintenance_tickets`, …). Writers are session-derived (`requireFirmUser` / `requireStaffCaller` / `requireShortletStaff`); client-supplied `firmId` is never trusted.
- **Layer B — Product telemetry:** `analytics_events`, `error_events`, `workflow_events`, `shortlet_events`, `securityEvents`, `audit_logs`, `ai_output_logs`, `email_deliveries`, `founder_login_events`.
- **Layer C — Derived intelligence:** `usage_snapshots`, `firm_health_scores`, `table_size_records`, `proactive_insights`, plus the ~30 founderMetric queries that aggregate layers A+B on demand.

## 2. Event collection (existing)

| Mechanism | Evidence | Writers | Readers | Status |
|---|---|---|---|---|
| `analytics:trackEvent` → `analytics_events` | `convex/analytics.ts:21`; staff-gated since the Round-8 retrofit; anonymous allow-list for `page_view` only (`:41–57`) | `AuthContext.tsx` (User Logout), `src/utils/usageTelemetry.ts` (`module_open`), `App.tsx:1303` (anonymous `page_view`) | `getFounderMetrics`, `getModuleUsageSummary`, `getAdminActionLog` | **Implemented + verified** |
| Batch ingestion `analytics:trackEvents` | NEW this round (`convex/analytics.ts`) — one caller resolution per batch, catalog gates, `clientEventId` idempotency, server-derived product attribution | `usageTelemetry.ts` flush | (rows consumed by founder queries) | **Implemented this round** (dev-verified) |
| Workflow event backbone | `convex/workflowEvents.ts` — 15 typed lifecycle events, dedup keys, 1:1 automation trigger map | 6 writer modules (matters, invoices, docs, tenancies, leads, proceedings) | Automation Studio timeline, ALOA workflow-history tool | **Implemented + verified** |
| Shortlet event outbox | `convex/shortletEvents.ts`, 26 call sites | shortlet* modules | reservation timeline in console | **Implemented + verified** (backend consumers only) |
| AI output audit | `convex/aiAudit.ts:29` → `ai_output_logs` | ALOA post-render hook | **none** (viewer deleted, never shipped) | **Implemented but not connected** (write-only) |
| Security events | `securityEvents` table | authHelpers, portals, visitorManagement (`recordDeniedEntry`), payments | `getSecurityEventsForAdmin` | **Implemented + verified** (only 3 of the recorded types surfaced) |
| `module_usage_logs` | `schema.ts:2669` | **none** | legalRepo.ts:204 | **Implemented but not connected** (orphan; superseded by `module_open` events — no new writer built on purpose) |
| PostHog | `src/utils/analytics.ts` (consent-gated, hashed identify, autocapture off) | wired | — | **Implemented but not functioning** (no `VITE_POSTHOG_KEY`; deliberate vendor-free posture) |
| Sentry.io | `src/utils/sentry.ts` (gated on `VITE_SENTRY_DSN`) | wired | — | **Implemented but not functioning** (no DSN; note: "Sentry" the estate-security product is separate) |
| Client error capture → `error_events` scope `client` | NEW this round (`convex/observability.ts:reportClientError`, `src/utils/clientErrorTelemetry.ts`, wired in `main.tsx` + `AuthContext` + `GlobalErrorBoundary`) | window error / unhandledrejection / boundary | `getSystemErrors` (SystemStatus) | **Not implemented → implemented this round** |

## 3. Derived intelligence (existing)

| Mechanism | Evidence | Status |
|---|---|---|
| `aggregateDailyMetrics` → `usage_snapshots` + `firm_health_scores` | `convex/analytics.ts:77`, cron `crons.ts:6` | **Was implemented but NOT functioning — now fixed:** the cron passed a deploy-time date, stamping every nightly run onto one calendar day (growth/health history corrupted). Also extended this round with per-firm daily operational counters (`telemetry` field). |
| `getFounderMetrics` family (~30 exports, `convex/founderMetrics.ts`, 2636 lines) | platform KPIs, per-product MRR, health, alerts, trial metrics, admin action log, security events, ALOA usage stats | **Implemented + verified** (founder APK consumes across 19 views) |
| `getModuleUsageSummary` | `founderMetrics.ts:2577` | **Implemented but not connected → connected this round** (surfaced in AnalyticsView) |
| `queryMetrics.recordTableSizes` weekly | `convex/queryMetrics.ts`, cron Sundays 03:20 | **Partial — completed this round:** reader restored (`getTableSizeHistory`) + surfaced (SystemStatus data-growth card) |
| `proactive_insights` (deadlines, anomalies, briefings) | `convex/proactive.ts` family + crons | **Implemented + verified** |
| `founderNotifications.notifyFounders` | `convex/founderNotifications.ts:60` | **Implemented + verified** |
| `getProductActivityDigest` | NEW this round (`founderMetrics.ts`) | Implemented this round (dev-verified) |

## 4. Operational records that can support intelligence (per product)

- **Sentry (estate security):** `visitor_tokens` (pass lifecycle with embedded gate activity: `checkedInAt`/`checkedOutAt` epoch-ms), `sentry_arrival_requests`, `sentry_shifts`, `gatehouse_accounts`, `securityEvents`, `estate_operations_settings` (30–180d gate-log retention). Existing aggregates: `getSentryDailyReport`, `getSentrySecurityReport`, `getStaffAttendance` (`visitorManagement.ts`) — all **mutations** that scan `by_firm` and filter in JS (no date compound index — registered as follow-up in doc 06). **NEW:** nightly per-firm gate counters (`usage_snapshots.telemetry.sentry`).
- **Atrium (estate management):** `tenancies` (chained occupancy), `ledger_entries` (append-only rent ledger), `service_charges` + plans/addons, `maintenance_tickets`, `estate_amenity_bookings`, `wallet_transactions`, `payment_proofs`. Existing aggregates: `financialReporting.getFinancialOverview/Reports`, `getEstateOpsOverview`, shortlet reports/statements. **NEW:** tenancy-flow counters in the nightly snapshot.
- **VEGA (legal):** `matters` (+ `matterStageHistory` — cycle-time source), `documents`, `timeEntries`, `invoices`, `fee_entries`, `proceedings`, `court_orders`, `tasks`. **No server-side rollups existed** — reports were client-side over `getFirmData`. **NEW:** workflow counters (matters created, invoices issued, documents uploaded, tasks completed) land in the nightly snapshot; deeper stage-duration rollups registered as follow-up in doc 04.

## 5. Billing / subscription records

`firms` (plan, addons, trial fields, dunning, `adminStatus`), `subscriptionRequests` (founder-review trail), `paystackEvents` (every webhook, HMAC-verified, deduped by eventId, raw payload), `subscriptionAddons`, `refundRequests` (+statusTrail), `organization_payout_details`. Price truth: `convex/planCatalog.ts` mirroring `src/constants/tiers.ts` (parity-tested). Free→paid conversion trail exists (firms born Core → subscriptionRequests → approval). **Gaps registered (doc 09):** no TTL on several billing tables; plan-trial machinery exists but no writer sets `trialPlan`.

## 6. Audit / security trails

`audit_logs` (firm CRUD, NDPA erasure/portability writers), `financial_audit_log`, `tax_audit_log`, `founder_login_events` (90d retention), `impersonation_tokens` (5-min single-use), `rateLimits`/`blockedIps`/`suspendedUsers`, `securityEvents`. Founder/admin authorization: `requireFounder` (`founderMetrics.ts:202`, session-token-resolved, role must be exactly 'Founder') + `requireFounderCaller`.

## 7. Performance & error monitoring

Backend: `observability.ts` → `error_events` (30-day purge, cron'd) — **Implemented + verified**. Frontend: was effectively OFF (Sentry DSN absent; no Convex path) — **closed this round** via client error capture. Health: `version.json` + `mark-healthy.cjs` + `useVersionCheck`; ALOA X watchdog (15-min cron, founder push alerts).

## 8. External integrations & data flows

Paystack webhooks (`/paystack/webhook`), Chakra webhooks (`/chakra/webhook` → sentryWebhook HMAC), `/sentry/sync` external PMS push → `sentry_sync_events`, ATRS fiscalization drain (2-min), WhatsApp (Chakra), email (`sendEmailCore` → Brevo/Woosh with `email_deliveries` audit), nightly R2 backup, push dispatch. All webhook failures land in `error_events` via `captureWebhookError`.

## 9. Fragmentation / redundancy verdict

- **No duplicate event ledgers found** — `analytics_events` is the single product-telemetry ledger; this round extends it (batch endpoint + attribution fields) rather than adding a second stream. `module_usage_logs` remains an orphan reader-only table, formally marked superseded.
- **Two dead third-party SDKs** (PostHog, Sentry.io) remain wired-but-inert by design (zero-budget, vendor-free posture). Registered, not removed (removal is a separate owner decision).
- The founder APK is the existing internal administration surface — the mandate's Founder Intelligence is built ON it, not beside it.

## 10. Missing instrumentation closed this round

1. Batch ingestion with idempotency (`analytics:trackEvents`).
2. Product attribution + ingestion lineage on events (`product`, `source`, `clientEventId`).
3. Nightly per-firm product-activity counters from EXISTING operational records.
4. Client error capture into the existing founder error board.
5. Retention enforcement (analytics 180d, email deliveries 365d) — NDPA storage limitation.
6. Surface for module adoption + data growth (founder APK AnalyticsView/SystemStatus).

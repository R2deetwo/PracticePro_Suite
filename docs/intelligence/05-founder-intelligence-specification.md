# PracticePro Intelligence — 05. Founder Intelligence Specification

**Round:** 2026-12-23. The consolidated internal intelligence capability, mapped question-by-question from the mandate to its measured answer source. All founder access flows through `requireFounder` (session-token-resolved user with role exactly 'Founder' — `convex/founderMetrics.ts:202`) in the founder APK (`src/admin/`). Founder Intelligence is NOT a route into customer records: founder queries consume the derived layer or bounded, founder-gated slices.

## 1. The mandate's questions → answer sources

| Question | Answer source | Measured/Estimated | Surface |
|---|---|---|---|
| How many organisations are registered? | `getFounderMetrics.totalFirms` (firms count) | Measured | AnalyticsView KPI |
| How many are active? | presence-derived active users; `firms.lastActive`; `activeFirmsWithTelemetry` (NEW digest) | Measured | AnalyticsView + digest card |
| How many users are active per organisation? | `getFirmHealthDetails`, presence snapshots (`usage_snapshots.activeUsers`) | Measured | OrganizationsHub |
| Which products/features are used? | `getModuleUsageSummary` (NEW surface), `getProductActivityDigest` per-product counters (NEW), `getAloaUsageStats` | Measured | AnalyticsView |
| Which customers approach usage limits? | `tierLimits`/`capacity` gates + `table_size_records` growth trendline (NEW surface) + `overageUnits` on firms | Measured (cap distances) | SystemStatus data-growth + OrganizationsHub |
| Which customers likely need support? | `getFounderAlerts` (health scores, dunning stage, failed payments) | Measured signals; "likely need support" is an inference — alerts state their trigger facts | FounderDashboard |
| Subscription & revenue position | `getFounderMetrics` MRR/ARR per product from plan price maps (deliberately invoice-free — privacy note in source) | Measured | AnalyticsView |
| Free→paid conversion | `getTrialMetrics` + subscriptionRequests stats; NOTE plan-trial writer gap (doc 04 A5) | Measured where trials exist | SubscriptionRequestsCenter |
| Retention & churn | `adminStatus` transitions (suspended/past_due/downgraded), dunning stages, health score history | Measured; churn *prediction* is NOT built (no fabricated metric) | OrganizationsHub |
| Which features contribute to retention? | module adoption vs health-score correlation — NOT built this round (registered doc 04); adoption counts now exist to enable it | Future | — |
| Where do onboarding journeys fail? | signup/funnel events (`page_view` anonymous funnel), pending-approval states | Partial (landing measured; in-app onboarding funnel events not instrumented — doc 04 A4) | AnalyticsView growth chart |
| Which products have technical problems? | `getSystemErrors` (24h/7d, ALL scopes — now including `client`), ALOA X watchdog alerts, backup diagnostics | Measured | SystemStatus + AloaX |
| Cost of serving each product/customer segment | Convex exposes no per-function cost API (documented in `queryMetrics.ts:22-25`); honest proxy = activity × data growth | Estimate only, clearly labelled | doc 04 A6 |

## 2. Surfaces added this round

1. **AnalyticsView — "Module Adoption (staff navigation, 30 days)"**: top modules bar list, total opens, distinct firms, sampled/truncated flag. First consumer of the previously orphaned `getModuleUsageSummary`.
2. **AnalyticsView — "Product Activity (7-day operational rollups)"**: four measured cards (VEGA matters created/invoices/docs; Atrium tenancy flow; Sentry gate movement incl. denied/rejected; adoption module opens) + firms-with-activity count.
3. **SystemStatus — "Data Growth (weekly table sizes)"**: last 4 weekly recordings, total rows, largest tables with capped markers — the Item-4 bounding caps made visible.

## 3. Rules the founder intelligence layer follows

1. **Aggregation boundary:** founder queries read the derived layer or bounded founder-gated slices — `getProductActivityDigest` is test-pinned to read ONLY `usage_snapshots` (never matters/documents/invoices/ledger/tenancies/visitor_tokens).
2. **No fabricated commercial metrics:** every number traces to a recorded row; anything derived (predictions, cost estimates) is labelled as such. Churn prediction and per-customer cost are NOT shipped as numbers.
3. **Exports audited:** `exportFounderData` is a mutation that writes an `audit_logs` witness in the same transaction (pre-existing ADM-05).
4. **No unrestricted customer-record access:** founder cross-firm views remain the pre-existing, individually founder-gated admin surfaces; nothing in this round widens them.

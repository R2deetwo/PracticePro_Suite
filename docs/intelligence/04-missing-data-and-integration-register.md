# PracticePro Intelligence — 04. Missing-Data & Integration Register

**Round:** 2026-12-23. Everything here is NOT implemented; each item states the data source it needs, why it was deferred (scope, risk, or a prerequisite), and the shape of the work.

## A. Instrumentation gaps (registered, not built this round)

| # | Gap | Data source needed | Why deferred | Proposed shape |
|---|---|---|---|---|
| A1 | Sentry footfall/occupancy curves (hourly) + repeat-visitor frequency | `visitor_tokens` | Needs `by_firm_date` compound index on `visitor_tokens` first (existing report mutations scan `by_firm` and filter in JS); pattern classification must be labelled inferred vs measured | Additive schema index + indexed historical query + a scheduled daily occupancy rollup; UI labels measured (gate events) vs inferred (occupancy estimate) |
| A2 | Atrium maintenance resolution-time patterns | `maintenance_tickets` lifecycle timestamps | Need an audit of which status transitions are timestamped today; some transitions may lack timestamps (data-quality prerequisite) | Fill missing timestamps at write sites (additive), then nightly resolution-time rollup |
| A3 | VEGA matter cycle-time & stage-duration rollups | `matterStageHistory` | Valuable but a bigger statistical surface (per-stage, per-practice-area); the nightly counters (matters created/closed) cover the headline need this round | Scheduled per-firm rollup reusing the existing pure `stageDurationStats` helper (`matterLifecycle.ts:664`) |
| A4 | Feature-level adoption beyond nav opens (DraftPro editor sessions, ALOA conversations are partially covered by `getAloaUsageStats`) | `analytics_events` (new canonical names) | The catalog now supports `session_start`-style canonical names; instrumentation sites are product decisions, not infrastructure gaps | Emit canonical events through the existing batch endpoint |
| A5 | Plan-trial conversion tracking (trial → paid) | `firms.trialPlan` machinery exists (`expireTrials` cron, `getTrialMetrics`) but **no writer ever sets a plan trial** | CRO decision (owner-facing commercial choice), not an engineering gap | Writer on signup/upgrade flows once the trial policy is chosen |
| A6 | Per-customer cost-of-serving | Convex usage stats (dashboard-only, no API) + table_size_records | Convex exposes no per-function cost API (documented in queryMetrics.ts); honest per-customer cost needs provider-side data | Approximation: usage_snapshots activity × table sizes; clearly labelled estimate, never presented as measured cost |
| A7 | Retention/TTL for `subscriptionRequests`, `paystackEvents.raw`, `refundRequests`, `securityEvents`, `audit_logs` | existing tables | These are audit/compliance evidence — retention windows are a governance decision (financial records in Nigeria commonly kept ≥6 years), NOT an engineering purge | Owner decision on windows → then reuse the telescoping-purge pattern shipped this round |

## B. Integration gaps (registered)

| # | Gap | Why deferred |
|---|---|---|
| B1 | PostHog activation | Deliberately inert (no `VITE_POSTHOG_KEY`): zero-budget vendor-free posture. First-party telemetry now covers the mandate's needs; activating a third-party processor is an NDPA processor-agreement decision |
| B2 | Sentry.io crash reporting | Same posture; client errors now reach the founder board vendor-free |
| B3 | WhatsApp/CRM funnel events (leads → subscription) | `leads_pipeline` exists; a funnel rollup was judged lower value than the operational digests this round |

## C. Data-quality fixes included in this round (were missing, now implemented)

1. **Nightly date stamping** — `aggregateDailyMetrics` now stamps the run-day computed inside the job (was deploy-time). Historic `usage_snapshots` rows written under the bug remain mis-dated: they are superseded by correct rows from tonight's run onward; a one-off backfill is possible but unnecessary (the derived layer self-corrects going forward, and health scores recompute nightly).
2. **Product attribution on new events** — rows from before this round have `product === undefined`; readers treat missing as 'unknown' (additive pattern).
3. **Email delivery growth** — now bounded at 365 days.

## D. Explicitly NOT necessary (mandate items already covered)

- A separate analytics database/warehouse — rejected: the derived layer (`usage_snapshots`, founderMetrics) answers the mandate's questions at current scale; a warehouse would duplicate infrastructure and add cost.
- A new standalone analytics product/UI — rejected: founder APK is the internal administration surface.
- Telemetry opt-out cookie flows for staff telemetry — the lawful basis is legitimate interest for service-improvement counters (doc 07 §3); no third-party processing occurs, so no consent gate is required for the first-party counter stream (the consent-gated PostHog path remains the route for any future third-party analytics).

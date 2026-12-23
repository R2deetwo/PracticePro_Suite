# PracticePro Intelligence — 09. Outstanding Work & Blocker Register

**Round:** 2026-12-23. Anything not completed lives here with its blocker class. No item below blocks the shipped foundation.

## 1. Production deployment (the only hard blocker)

| Item | Class | Detail |
|---|---|---|
| Push `feat/intelligence-telemetry` → production `main` | **External blocker: requires GitHub write credentials** | The branch is committed and fully verified (doc 08). This sandbox holds no GitHub token; push must be done by an authorized operator or with a provided credential. |
| Convex backend deploy of the new/changed functions + schema | **Rides the production deploy** | `npx convex deploy` regenerates the committed `_generated` files and applies the additive schema fields/indexes — no data migration needed (all changes additive/optional). Crons (`purgeOldAnalyticsEvents`, `purgeOldEmailDeliveries`, fixed `aggregateDailyMetrics` args) register at deploy. |
| Production verification pass (doc 10 checklist) | Owner/operator step | Founder APK render checks + first-nightly-snapshot check + client-error arrival check. |

## 2. Engineering follow-ups (registered, unblocked, priority-ordered)

| # | Item | Priority | Prerequisite |
|---|---|---|---|
| 1 | `shortletConsole.getTodayBoard` paginate + per-day indexed reads | P1 | date/compound indexes on shortlet tables |
| 2 | `portals.getClient*` index-by-client rewrite | P1 | additive `by_clientId`-family indexes |
| 3 | Denormalized unread-notification counter (Header badge) | P1 | correctness-first change across 4 write paths |
| 4 | `getFirmActivityFeed` keyset pagination | P2 | timestamp normalization on `firmActivity` (nullable mixed-format strings) |
| 5 | Sentry `visitor_tokens` `by_firm_date` index + footfall rollups (doc 03/04 A1) | P2 | schema index; measured-vs-inferred UI labelling |
| 6 | VEGA stage-duration rollups (doc 04 A3) | P2 | none (pure helper exists) |
| 7 | Maintenance resolution-time rollup (doc 04 A2) | P2 | timestamp audit on ticket transitions |
| 8 | Canonical adoption events beyond `module_open` (doc 04 A4) | P3 | product decisions on which surfaces matter |
| 9 | Founder APK polling intervals → reactive/longer (doc 06 §4) | P3 | negligible cost; cosmetic |

## 3. Governance decisions (owner, not engineering)

| # | Decision needed | Context |
|---|---|---|
| 1 | Retention windows for audit-evidence tables (`paystackEvents.raw`, `securityEvents`, `audit_logs`, `refundRequests`, `subscriptionRequests`) | Financial/audit retention in Nigeria commonly ≥6 years — an owner/compliance decision; the telescoping-purge pattern shipped this round is reusable |
| 2 | Plan-trial policy (CRO) | Trial machinery exists; a writer is needed only once the commercial trial is chosen (doc 04 A5) |
| 3 | Third-party analytics (PostHog/Sentry.io DSNs) | Inert seams exist; activation requires an NDPA processor agreement + consent review |
| 4 | Feature-retention correlation study | Now possible (adoption counts + health history both exist); analytic project, not infrastructure |

## 4. Known limitations (honest, not defects)

1. Historic `usage_snapshots` rows written before the date fix stay mis-dated; correctness resumes from the first post-deploy nightly run (no backfill built — the derived layer self-corrects; a backfill is possible if the owner wants clean history).
2. `analytics_events` rows written before this round have `product === undefined` (additive pattern; readers treat as unknown).
3. Nightly counters are capped reads (moduleOpens 1000, workflow 500, tokens 1000, securityEvents 500 per firm/day) — documented truncation per the Item-4 policy; the weekly table-size trendline (now surfaced) makes any cap pressure visible.

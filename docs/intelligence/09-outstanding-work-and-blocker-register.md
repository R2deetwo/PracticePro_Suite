# PracticePro Intelligence — 09. Outstanding Work & Blocker Register

**Round:** 2026-12-23. Anything not completed lives here with its blocker class. No item below blocks the shipped foundation.

## 1. Production deployment (the only hard blocker) — RESOLVED 2026-12-23

| Item | Class | Detail |
|---|---|---|
| ~~Push `feat/intelligence-telemetry` → production `main`~~ **DONE** | Resolved | Executed 2026-12-23 with an operator-provided credential: branch + fast-forward to `main` at `4654a716`, then a CI-caught design-token ratchet fix pushed on top (deploy record + evidence: doc 10 §3). The credential was used transiently (credential-helper file, deleted after use) and never entered the repo, git config, or any tracked file. |
| Convex backend deploy of the new/changed functions + schema | **DONE — deployed by the production pipeline** | The production workflow's "Deploy Convex production backend (grand-starfish-982)" step succeeded for `29f8fd70` (run 51246608072) with the live-backend probe passing; additive schema fields/indexes and the new crons are live. Remaining owner-side confirmation: crons visible in the Convex dashboard (03:40 / 03:50 / 00:00). |
| Production verification pass (doc 10 §4 checklist) | Owner/operator step | Founder APK render checks + first-nightly-snapshot check + client-error arrival check + Convex dashboard cron confirmation. |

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

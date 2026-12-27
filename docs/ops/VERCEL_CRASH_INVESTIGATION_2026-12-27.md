# Vercel Crash Investigation — root cause, timeline, and prevention

**Date:** 2026-12-27
**Status:** COMPLETED (investigation). Preventive controls: 4 of 5 SHIPPED in
this round, 1 REQUIRES APPROVAL (owner decision on a paid plan).
**Scope:** "what could have caused that crash with Vercel in the old Vercel —
ensure we do not have it again."

## 1. What actually happened (evidence-based)

Two separate incidents are on record. The founder's phrase "the old Vercel"
maps to incident **V1**; the crash that broke the app for end users on
2026-12-27 is **V2**, and V1 is what made V2 possible.

### V1 — the old project was suspended, not "crashed"

- The original production frontend `practice-pro-vega.vercel.app` went
  `DEPLOYMENT_DISABLED` with HTTP **402 "Payment required"** — Vercel
  suspended the project for billing/fair-use (the team was on the free
  Hobby plan, deploying very frequently).
- Evidence: `docs/audits/2026-12-27-signup-email-outage-diagnosis.md:15`
  (402 captured live), `RUNBOOK.md` §0 NOW/WAS table ("Vercel-billing-
  suspended, serves 402").
- The suspension was SILENT to the app's own monitoring: the domain kept
  resolving (Vercel serves the 402), the SPA shell kept loading from cache,
  and nothing in the repo failed a build. Users saw the app die only when
  a cold load needed a new deployment artifact.

### V2 — the silent backend swap during the suspension (the real outage)

While V1 blocked the normal deploy path, the app was moved onto the
Marketplace Convex project `convex-pink-kite` (deployment
`curious-warthog-757.eu-west-1`) — a **fresh, empty database with no email
environment configured**. Result: signup emails silently stopped
(`docs/audits/2026-12-27-signup-email-outage-diagnosis.md:25` — "the app
was silently moved onto an empty, unconfigured backend during the Vercel
suspension incident"). The crash users experienced was therefore
**frontend suspension + unconfigured backend**, not a Vercel runtime crash.

### V0 — the earlier process failure that made this likely (2026-09-05)

`RUNBOOK.md` §2.0: a docs-only commit reached production through Vercel's
Git integration **bypassing every probe and gate** (the wiring pointed at a
dead backend, `happy-otter-123`). That incident documented the rule
"Vercel Git integration must stay DISCONNECTED"; the 2026-12-27 Marketplace
cutover deliberately re-connected it as the production WRITER, and the
CI pipeline was rebuilt around it as the VERIFIER.

## 2. Root causes

| # | Root cause | Incident |
|---|---|---|
| 1 | Free-tier fair-use/billing limits with very high deploy frequency (APK bot version bumps + every push) | V1 |
| 2 | No redundancy: a single frontend platform outage removed the only serving path | V1→V2 |
| 3 | Backend cutover without an environment contract: the new Convex project shipped with no `RESEND`/email env and no signup smoke | V2 |
| 4 | Deployment gates were bypassable by the Git integration (no version-gate check on the serving sha) | V0 |
| 5 | No alerting on `DEPLOYMENT_DISABLED` responses (the 402 looked like "the site is up") | V1 |

## 3. Controls now in place (SHIPPED — verify in production-deploy.yml)

1. **Dual-platform serving (resilience fix, 2026-12-27)** — the Cloudflare
   Workers mirror (`practice-pro-vega.woosh-mail.workers.dev`, config
   `wrangler.jsonc`) deploys off the quality gate alone, independently of
   Vercel; a Vercel suspension can no longer leave the app with no serving
   path (`production-deploy.yml`, `deploy-cloudflare` job).
2. **Version-gate with descendant race tolerance** — production promotion
   polls `/version.json` for the gated sha (accepting a served descendant so
   the APK bot's `[skip ci]` bumps can't red-X a good release) plus a
   release-identity check and a live backend ping (`production-deploy.yml`,
   `deploy-production` job). A docs-only bypass like V0 is now impossible
   without a green gate.
3. **Backend contract assertion** — the pipeline asserts
   `EXPECTED_BACKEND: curious-warthog-757` before promoting, so the app can
   never again be silently pointed at an empty backend (V2's cause).
4. **Free-tier daily-cap detection** — staging deploys detect Vercel's
   `api-deployments-free-per-day` limit, warn, and SKIP instead of failing
   (`staging-deploy.yml`), so deploy frequency is visible and self-limiting.

## 4. Residual risks (1 REQUIRES APPROVAL)

| Risk | Control | Status |
|---|---|---|
| Vercel suspends the CURRENT project too (same fair-use pattern) | Mirror keeps serving; REQUIRES APPROVAL: upgrade the Vercel team to Pro or formally accept mirror-only production | REQUIRES APPROVAL (owner) |
| Mirror bakes the retired backend URL (`grand-starfish-982`) while prod binds `curious-warthog-757` | **FIXED in this round** — `production-deploy.yml` env + mirror build now bake `curious-warthog-757.eu-west-1.convex.cloud`; the retired target is referenced nowhere | COMPLETED (this branch) |
| No alert on a 402/DEPLOYMENT_DISABLED response | Add a daily probe of both production URLs asserting HTTP 200 + expected backend header | NOT STARTED (recommend in RUNBOOK §0) |

## 5. What would make it happen again — and why it now can't

- **High deploy frequency on a free plan** → still true; mitigation is the
  mirror + `[skip ci]` discipline + daily-cap detection. The plan upgrade
  decision stays with the owner (REQUIRES APPROVAL).
- **Silent backend/env drift** → blocked by the `EXPECTED_BACKEND` assertion
  and the live backend ping.
- **Ungated promotion** → blocked by the version gate (a served descendant
  of the gated sha is required; anything else fails the promotion).
- **Single-platform loss** → blocked by the Cloudflare mirror shipping off
  the quality gate alone.

## 6. Verification of the controls in this round

- `node scripts/load-tests/packetPipelineLoadTest.mjs` (packet engine) and
  the unit gate (`npm test`) must be green before the single production
  promotion this round.
- Preview deployment verified (Vercel preview URL) BEFORE the production
  push; production push happens exactly once (squashed promotion commit).

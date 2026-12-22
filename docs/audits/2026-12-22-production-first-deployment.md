# 2026-12-22 — Production-first deployment policy: audit, architecture, register

**Owner directive, 2026-12-22 (permanent):** "ALL completed, verified and
approved changes must be deployed to PRODUCTION by default... Commit →
Quality Gates → Main → Production Deployment → Production Verification."
Staging is no longer the terminal destination; a green merge to `main` is
not completion until production serves the change and the deployment is
verified. This document is the audit, the architecture change record and
the delivery register snapshot for the policy's first execution round.

---

## 1. Deployment topology — BEFORE (audited 2026-12-22, evidence-based)

| Surface | Before | Evidence |
| --- | --- | --- |
| Production frontend | Vercel project `practice-pro-vega` → https://practice-pro-vega.vercel.app, serving `a0fcf2fc` (build 2026-12-22T02:05Z), `backend: grand-starfish-982`, healthy | live `version.json` probe + Actions run `vercel-production-deploy.yml` #130 (dispatch, a0fcf2fc, success, 02:02Z) |
| Production backend | Convex `grand-starfish-982` (project `convex-pink-jacket-30ba5`) — authoritative since the owner-approved cutover earlier the same day. `gregarious-malamute-537` free-plan-DISABLED (data plane dead) | `docs/ops/CONVEX_TEMPORARY_SWITCH.md` §6, `docs/ops/ENVIRONMENTS.md`, live ping probes |
| Cloudflare mirror | `practice-pro-vega.prototypechigo.workers.dev` — best-effort target, secrets present | `production-deploy.yml` Round 14/20 records |
| Staging | Vercel preview alias `staging-practice-pro-vega.vercel.app` → Convex `shiny-echidna-432` (DATA-PLANE DISABLED — deploys complete, queries cannot serve) | `ENVIRONMENTS.md` ground truth |
| Trunk | `main` @ `15009e7a`, clean, synced; ruleset `main-history-integrity` ACTIVE (no force-push / no delete) | git + rulesets API |
| Production deploy paths | **THREE manual `workflow_dispatch` paths**: `production-deploy.yml` (full promote — Convex steps still targeted the DISABLED deployment + a blocking staging-health gate), `vercel-production-deploy.yml` (frontend-only), `convex-production-deploy.yml` (backend-only, disabled target) | workflow files + run history |
| Auto pipelines on push to main | Tests, CodeQL, E2E smoke, Deploy to Staging (preview), Build Android APK (auto version bump, `[skip ci]` bump commits — no loop) | Actions run history |
| Known hole | Vercel Git integration auto-deploying main (2026-09-05 evidence); Vercel project env `VITE_CONVEX_URL` still names the nonexistent `happy-otter-123` | `RUNBOOK.md` §2.0, `CONVEX_TEMPORARY_SWITCH.md` §1 |
| CI → production backend | **NO PATH.** The only Convex CI secret (`CONVEX_DEPLOY_KEY`) names the disabled `gregarious-malamute-537`; the `grand-starfish-982` deploy key lived only in a build-agent custody store that did not survive the sandbox recycle (`/home/z/my-project/.secrets/creds.json` holds the GitHub PAT only) | secrets list API + filesystem audit |

## 2. Deployment topology — AFTER (this round)

**One authoritative production path:** `.github/workflows/production-deploy.yml`

```
push to main ──► quality gate ──► deploy ──► verify ──► record
(workflow_dispatch retained for rollback: `sha` = older main commit)
```

1. **Quality gate (on the exact gated commit):** Convex tsc = 0 → root
   tsc = 0 → identity audit (R16) → ADR-0004 UI-primitives ratchet → full
   unit suite (7,600+ tests, incl. the Westsyde ₦2.8M rent-integrity pins).
   The commit must be an ancestor of `main` (non-main shas are refused).
2. **Convex production backend** (`grand-starfish-982`): `npx convex deploy`
   pushes CODE only (functions + schema — additive; never data), then the
   env-var rotation steps (FIREBASE, GEMINI_DEMO, GEMINI_API, META_WA_×2,
   SITE_URL) run with the same continue-on-error semantics; unset secrets
   never clear deployment values. Requires the NEW GitHub secret
   `CONVEX_CONTINUATION_DEPLOY_KEY` — owner-minted (§5).
3. **Vercel production frontend:** pinned CLI 68.0.0, `pull → build --prod →
   deploy --prebuilt --prod`, fail-closed bundle guard (refuses to ship a
   bundle without the `grand-starfish-982` wiring), free-tier-cap tolerance
   with a loud warning.
4. **Live verification (never trust the deploy step):** `version.json` must
   report `status: healthy` + the gated sha + `backend: grand-starfish-982`;
   direct backend `myFunctions:ping`; landing-AI smoke (`source: ai`).
5. **Cloudflare mirror:** same commit, best-effort (skips loudly when
   secrets/token unusable — never blocks production truth).
6. **Recording:** the run summary carries sha, targets, backend status,
   rollback command; the delivery register (worklog + this doc) is updated
   per deployment.

**Removed / changed:**

- `vercel-production-deploy.yml`, `convex-production-deploy.yml` — RETIRED
  (duplicate production paths; directive §8 "a single authoritative
  production deployment path"; both files' own headers said to retire them
  once the full path was unblocked). Their unique value (the landing-AI
  smoke probe) moved into the authoritative pipeline. Rollback is now
  all-targets-at-one-sha (consistent-state rollback).
- The blocking staging-health gate — REPLACED by a non-blocking staging
  advisory. Rationale: staging's Convex deployment is data-plane disabled
  by the hosting plan; requiring its health to promote production was a
  permanent manual-promotion bottleneck (the exact thing the directive
  abolishes). Staging remains a preview surface.
- The Convex deploy/probe target — moved from the DISABLED
  `gregarious-malamute-537` to the authoritative `grand-starfish-982`
  (aligning CI with the owner-approved cutover already executed and
  verified earlier today; this is NOT a new cutover decision).
- `staging-deploy.yml`, `tests.yml`, `build-apk.yml`, `codeql.yml`,
  `e2e-smoke.yml`, `health-watchdog.yml` — UNCHANGED (watchdog already
  probes `grand-starfish-982`).

**Race-condition controls:** single `concurrency.group: production-deploy`
(`cancel-in-progress: false` — a production deploy is never killed
mid-flight; later runs queue). The APK bot's bump commits carry `[skip ci]`
(no deploy loop). No GitHub `environment` with manual reviewers was added —
the directive forbids re-creating a routine approval bottleneck; trunk
protection (`main-history-integrity`) stays ACTIVE and untouched.

## 3. Existing-work reconciliation (Phase C)

`main` HEAD `15009e7a`; production served `a0fcf2fc` before this round.

| Range | Content | Eligibility | Disposition |
| --- | --- | --- | --- |
| `a0fcf2fc..main` — 8 commits | legacy migration import executor (code, §29-gated — inert by design), ops docs, ATRIUM commercial reset follow-through, **central email architecture** (`5e512651`), version metadata bumps, **Westsyde rent-integrity test pin** (`15009e7a`) | All merged, CI-green (Tests/E2E/CodeQL/Staging/APK #1606 on `15009e7a`, 12:03Z), locally re-verified this round | DEPLOYED this round via the new pipeline (frontend + mirror); backend part ships when the secret lands (§5) |
| convex/ drift `a0fcf2fc..main` | `865f5888` (planCatalog/tierLimits/founderMetrics — ALREADY deployed to 982 with the migration-engine push), `57959c38` (migrations module — ALREADY deployed, ledger verified live), `5e512651` (email architecture: `emailRegistry.ts`, `wooshMailAdapter.ts`, `email_deliveries` additive schema, `sendEmailCore` consolidation) | Backend deploy of `5e512651` pending ONE secret | BLOCKED on `CONVEX_CONTINUATION_DEPLOY_KEY` (§5) — frontend part is fully decoupled (client mirror is env-driven; zero `api.emailRegistry` imports) so shipping the frontend now is safe |
| `feat/central-email-architecture` (local branch) | STALE — fully contained in `main` (`git log feat/.. --oneline` empty) | None | Safe to delete locally; no unique work |
| Other branches | `feature/atrium-shortlet-stage1` (Tests red ×5 — WIP from a concurrent session), `ops/woosh-recovery` (probe workflow red ×3), dependabot branches, older feature branches | Not production work | LEFT UNTOUCHED (other sessions' property); red CI on non-main branches documented here per the no-unexplained-red rule |
| Uncommitted work | none (`git status` clean) | — | — |

Money-integrity re-verification before deploy (read-only, in-memory):
`tests/unit/rentWestsydeVerification.test.ts` 16/16 + `rentManagementScope`
30/30 green; email registry drift pin 25/25 green; `convex tsc` 0 errors.

## 4. Execution record (this round)

Three automated production deployments ran on push within the first hour of
the policy being live — including one triggered purely by ANOTHER
session's docs push, which is the enforcement proof (no session can merge
to main without shipping production through the gate):

| Run | Trigger sha | Result | Evidence |
| --- | --- | --- | --- |
| #269 (51060714153) | `b779ca83` | production deployed + verified; mirror verify red on the chronic freeze (pre-fix logic) | Vercel verified `b779ca83`/`grand-starfish-982` healthy 12:49Z; backend ping ok |
| #270 (51062893074) | `d61919bb` (concurrent session's docs push — auto-triggered, no special action) | production deployed + verified; mirror verify red (pre-fix logic) | Vercel verified `d61919bb` healthy |
| #271 (51063028559) | `6a4362cb` (mirror stale-vs-regression fix) | **FULLY GREEN**: gate → deploy → verify → mirror (loud stale warning, run continues) | Vercel verified `6a4362cb` healthy 13:07Z; ping ok; landing AI `source: ai` |
| #273 (51105809864) | `a1266653` (Woosh→Brevo provider-migration audit + registry deliverability completion — auto-triggered on push, plus a redundant same-sha dispatch #274 cancelled by the operator) | production deployed + verified (frontend + mirror); backend step still skips on the absent `CONVEX_CONTINUATION_DEPLOY_KEY` (checked the secrets API 16:2xZ — absent) | gate success (7,764 tests); Vercel verified `a1266653`/`grand-starfish-982` healthy 16:15Z, homepage 200; mirror serves the frozen `04d798b3` edge build (chronic freeze, RUNBOOK §9); Tests #913, CodeQL #478, E2E #473, Health Watchdog #490, Staging #706, APK #1612 all green on the same sha |

Live verification at close (13:08Z): production `version.json` → sha
`6a4362cb`, `backend: grand-starfish-982`, `status: healthy`; direct
`myFunctions:ping` → success/ok; landing-AI probe → `source: ai`;
mirror still serves the frozen 2026-09-18 build (04d798b3) — documented
chronic edge freeze (RUNBOOK §9), isolated from production truth, restore
path recorded for the owner.

Deployed to production in this round (frontend + mirror targets): the full
`a0fcf2fc..main` range — central email architecture (frontend), legacy
migration executor, ATRIUM commercial reset, **ATRIUM Shortlet Slice 1+2**
(integrated by the concurrent session, flag-gated, flags default OFF),
Westsyde rent-integrity test pins, the production-first policy itself, and
the design-token ratchet repair (97 gray-* → slate/zinc + 6 text-[Npx] →
text-2xs) that cleared the red gate the shortlet merge left on main.

- Backend deploy of the `5e512651` email architecture: **pending the
  `CONVEX_CONTINUATION_DEPLOY_KEY` secret** — the pipeline skips it loudly,
  ships the rest, and the next push deploys the backend automatically.

## 5. Owner decisions / actions (consequential only)

1. **Add `CONVEX_CONTINUATION_DEPLOY_KEY`** (GitHub repo secret) — the
   `grand-starfish-982` deploy key from Convex dashboard → project
   `convex-pink-jacket-30ba5` → Settings → Deploy keys. ~2 minutes; this is
   the ONLY gap between "everything merged deploys" and "everything merged
   is live". The custody-store copy was lost with a recycled sandbox; the
   device-auth path (`scripts/convex-auth/initiate.mjs` → click →
   `exchange.mjs`) remains the alternative.
2. **Vercel dashboard (one-time, ~1 min):** confirm the Git integration for
   project `practice-pro-vega` is disconnected (single production writer =
   the workflow), and correct the project env `VITE_CONVEX_URL` to
   `https://grand-starfish-982.convex.cloud` (kill the dead
   `happy-otter-123` wiring permanently).
3. **Staging revival (optional):** staging's Convex deployment
   (`shiny-echidna-432`) is data-plane disabled (same disabled account).
   New staging deploy keys are owner-minted; swap
   `CONVEX_STAGING_DEPLOY_KEY`/`CONVEX_STAGING_URL` to restore a working
   preview backend. Not required for production under this policy.

## 6. Delivery register conventions (directive §9)

Every workstream entry now carries ONE of: `local-only`, `committed`,
`merged`, `staging`, `production-deployed`, `production-verified`,
`production-verification-failed`, `blocked-by-owner-decision:<what>` —
plus commit sha, deployment run id, verification evidence and the exact
blocker where applicable. "Implemented" alone is never "complete": a
workstream is complete when PRODUCTION serves it and the probes pass.
Staging-verified ≠ production-verified; they are recorded separately.

## 7. Woosh→Brevo provider-migration round (2026-12-22, brief: "BREVO PRODUCTION EMAIL PROVIDER MIGRATION")

Register entries (conventions §6):

| Workstream | State | Evidence |
| --- | --- | --- |
| Phase 1 audit — what `cf` is | `production-verified` (as DOCUMENTATION of the live platform) | `docs/audits/2026-12-22-woosh-brevo-provider-migration.md` §1: `cf` = the Woosh Workspaces per-domain Cloudflare outbound provider (`outboundProvider` enum, workspaces-v1 OpenAPI + console app); platform domain sends via Cloudflare today; DNS (MX/cf2024-1/brevo1/brevo2/DMARC/brevo-code) verified live |
| PracticePro registry completion (this round's delta `a1266653`) | `production-verified` (frontend) / `blocked-by-owner-decision:CONVEX_CONTINUATION_DEPLOY_KEY` (backend half) | Run #273 deployed + verified the frontend (sha probe 16:15Z); backend pieces (`renderableAddress` call sites in `myFunctions.ts`/`legal/worker.ts`, plus the whole pending `5e512651` backend) ship with the next push once the owner adds the deploy-key secret |
| SPF/DKIM/DMARC verdict | `production-verified` (DNS evidence) | §4 of the migration doc: no SPF change required — Brevo Return-Path on own domain, DKIM carries DMARC alignment; Cloudflare-only SPF preserved |
| Woosh platform provider switch (cf→brevo on `woosh.dpdns.org`) | `blocked-by-owner-decision:brevo-api-key + platform-owner access` | The platform domain is `shared:true` (read-only for orgs; verified in the console app source); the switch + Brevo API key are owner-side actions — exact procedure in the migration doc §3/§8 |
| Live delivery test (Phase 6) | `blocked-by-owner-decision` (same two inputs) | Console self-test + header checklist prepared in migration doc §6 |

Note for the owner decision (§8.1 of the central-email audit): the
registry's display fallback now renders the REAL operational mailboxes —
`practicepro.ng` is NXDOMAIN (verified twice on 2026-12-22), so unprovisioned
domain-defaults may never appear on a public surface. Provisioning the
aliases + setting the `EMAIL_*`/`VITE_EMAIL_*` env overrides moves every
surface off the legacy bridge with no code change.

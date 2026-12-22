# CONVEX TEMPORARY SWITCH — development continuity & controlled return

**Owner brief, 2026-12-21.** Temporary backend transition: continue development
against the OLD Convex project (`practicepro-s-projects`) while the current
deployment is disabled; preserve the disabled deployment (`gregarious-malamute-537`)
as the return destination; design the return path NOW, not at the end of the month.

Status: **✅ EXECUTED 2026-12-22 — continuation backend is `grand-starfish-982`**
(owner-provided credential + owner label "newdb4continuedtesting"). The
owner also supplied the old deployment's dev deploy key with the label
"current but off till 2027". Execution record in §6. The return path (§4)
remains in force; the production boundary (§3) was superseded the same day
by an explicit owner directive ("push to production") — the PRODUCTION
CUTOVER is executed and verified, see §6.

---

## 1. Ground truth (probed 2026-12-21, UTC)

| Surface | URL | Live probe result | Verdict |
| --- | --- | --- | --- |
| Production deployment | `https://gregarious-malamute-537.convex.cloud` | `POST /api/query` → *"You have exceeded the free plan limits, so your deployments have been disabled. Please upgrade to a Pro plan…"* | **DISABLED** (free-plan limit, account-wide) |
| Staging deployment | `https://shiny-echidna-432.convex.cloud` | Same free-plan disablement message | **DISABLED** (same account) |
| Baked frontend URL | `https://happy-otter-123.convex.cloud` | `POST /api/query` → **HTTP 404** | **NONEXISTENT** |
| Production frontend | `https://practice-pro-vega.vercel.app` | healthy; serves bundle; `version.json` shows the served sha | up; its backend is down |

Deployment map (who points where — verified from the SERVED bundles and
`/version.json`, not assumed from source; staging half updated after the
16:38 UTC staging deploy):

- **Production bundle** bakes `happy-otter-123` (the `VITE_CONVEX_URL` env on
  the Vercel project) + carries `gregarious-malamute-537` as retired source
  literals. `happy-otter-123` does not exist (404) — production's main client
  cannot connect at all. Confirmed again at 16:40 UTC: production serves
  `ac299827` whose `version.json` predates the `backend` marker; the dead
  URL is baked in the served bundle.
- **Staging bundle** (fixed by the concurrent session, verified 16:38 UTC):
  `version.json` on `staging-practice-pro-vega.vercel.app` reports
  `backend: shiny-echidna-432` — staging now self-identifies and points at
  its own deployment (`shiny-echidna-432`, disabled with the account but
  correctly wired). The earlier mismatch (baking nonexistent
  `happy-otter-123` while deploying functions to `shiny-echidna-432`) is
  resolved on staging; production still carries it.

**Config defects this round surfaced (owner decisions required):**

1. PRODUCTION's Vercel env `VITE_CONVEX_URL` still points at the nonexistent
   deployment (`happy-otter-123`). Even after the account is re-enabled,
   production stays broken until it is corrected to the deployment the owner
   decides on (`gregarious-malamute-537` after re-enablement, or the
   temporary deployment after an approved cutover). Staging's URL was
   already corrected (see the map above).
2. The whole account (both deployments) was disabled for free-plan limits.
   Re-enabling `gregarious-malamute-537` requires the owner to upgrade that
   team or resolve the support ticket — see
   `docs/audits/2026-12-21-convex-recovery-and-stabilisation.md` §Phase 1
   checkpoint. The resource stabilisation shipped in that round (heartbeat
   20→60 s, health poll 15→60 s visible-only, N+1 peers removed, cron
   idle-cost cuts, PBKDF2 dedup) is merged and deploys with the first Convex
   deploy after re-enablement; it directly lowers the recurring consumption
   that caused the disablement.

## 2. The blocker (exact, per the execution rules)

The switch cannot be executed from any environment this repo's automation can
reach, because **no credential for `practicepro-s-projects` is reachable**:

- The build sandbox has no Convex CLI credentials (no `~/.convex`, no env
  files — verified again this round; the only local env file holds an
  unrelated `DATABASE_URL` key).
- GitHub repo secrets hold deploy keys ONLY for the current account's
  deployments (`CONVEX_DEPLOY_KEY`, `CONVEX_STAGING_DEPLOY_KEY`,
  `CONVEX_ALOAX_DEPLOY_KEY`); no secret names the old project, and no
  environment-scoped secrets exist.
- The worklog redacts the staging deploy key deliberately
  ("custody store outside the repo only") — the old project's token lives in
  the same custody store, which this automation cannot open.

**Precise unblock action (owner, ~2 minutes):** add TWO GitHub secrets —
`CONVEX_OLD_DEPLOY_KEY` (the old project's deploy key — Convex dashboard →
old project → Settings → Deploy key) and `CONVEX_OLD_URL`
(`https://<old-deployment>.convex.cloud`). Do NOT paste it in chat, commits,
issues or logs. Once present, the switch below executes without any further
owner input.

> Do not confuse the Vercel org slug (`practicepro-s-projects`, visible in
> Vercel deploy logs as `practicepros-projects/practice-pro-vega`) with the
> Convex project — the Convex deployment URL is discoverable from the deploy
> key itself (`CONVEX_OLD_URL`), which is why both secrets are required.

## 3. The switch runbook (executes the moment the secrets exist)

All backend changes from the recovery round are merged on main and ship with
any deploy. The switch is three steps, all reversible:

1. **Compatibility sweep (automated).** The old project must be able to serve
   the current `convex/` functions. `npx convex deploy` with
   `CONVEX_DEPLOY_KEY=$CONVEX_OLD_DEPLOY_KEY` performs a dry validation
   (schema + indexes) BEFORE writing; a failed validation is a report, not a
   corruption. Existing records in the old project are preserved — deploy
   only pushes code, it does not touch data.
2. **Repoint dev/preview (one command).** Local `.env.local` and the staging
   workflow env swap `VITE_CONVEX_URL`/`CONVEX_STAGING_URL` to
   `$CONVEX_OLD_URL`, then re-run `staging-deploy.yml`. The
   `checkConvexFallbacks` gate (eighth lint gate) guarantees no hardcoded URL
   undermines the env — there is exactly one resolver (`src/utils/convexEnv.ts`).
3. **Verify the marker.** `/version.json` on the staging surface reports
   `backend: <old-deployment-name>` (added this round) — the active backend is
   identifiable from diagnostics alone, no repo knowledge required.

**Production boundary (unchanged, per the brief):** public production traffic
is NOT redirected as part of this switch. Production stays where its owner
decides to point it (upgrade-and-re-enable `gregarious-malamute-537`, or an
explicitly approved cutover later). Any production cutover is a separate,
owner-approved action.

## 4. The return path (designed now, per Phase 4)

When `gregarious-malamute-537` is re-enabled (or a replacement approved):

1. **Health check** the original deployment (`myFunctions:ping` — the same
   public liveness probe the CI verify steps use). Do not assume; probe.
2. **Diff schema + functions** between the temporary project and the original
   (`npx convex env`/dashboard schema view + the git history of `convex/`
   between the switch commit and the return commit — the interim commits are
   exactly the ones that touched `convex/` on main).
3. **Back up BOTH databases** (dashboard export or `npx convex export`) before
   any data movement. No destructive step runs without a fresh backup.
4. **Identify interim data**: records created in the temporary project during
   the switch window. Candidate tables: any the interim team wrote to —
   the worklog + the switch commit range name them; when in doubt, diff
   document counts per table between the backups.
5. **Reconcile carefully** — dedupe by existing IDs, preserve relationships
   and ownership; tenant isolation boundaries (firmId) are never rewritten.
6. **Dry-run the import and report expected effects** — counts in/out per
   table, conflicts detected, records skipped.
7. **Owner approval gate** — no import, overwrite or deletion without it.
8. **Deploy the compatible backend code** to the original project (same
   `convex/` tree, `CONVEX_DEPLOY_KEY`), then repoint config (step 2 in
   reverse), then verify authentication, core workflows, scheduled jobs
   (`convex/crons.ts` — 13 jobs), storage and billing rules on the live
   surface.
9. **Retire the temporary project only after** the return migration is
   verified AND the owner approves retirement. Until then the temporary
   database stays intact as the rollback target.

## 5. What this round already shipped (backend-independent)

- `docs/ERROR_CODES.md` + `src/utils/backendErrors.ts` — the Phase-5
  sanitisation registry (ERR-AUTH-401 / ERR-NET-001 / ERR-SVC-503 /
  ERR-SYS-500), wired into the sign-in and sign-up catches (the raw
  free-plan message no longer reaches the login form) and the connectivity
  banners.
- Connectivity banners are AUTHENTICATED-ONLY (owner brief: anonymous
  visitors on the marketing pages must never see an outage banner) — gating
  is a pure, unit-tested helper (`shouldShowConnectivityBanners`).
- `version.json` carries `backend` — the active deployment name, so any
  surface's wiring is diagnosable from its own `/version.json`.

## 6. Execution record (2026-12-22)

The owner unblocked the switch by supplying deploy keys directly (custody:
build-agent store outside the repo, per `ENVIRONMENTS.md` custody rules).
The owner designated the **fresh** deployment `grand-starfish-982`
(project `convex-pink-jacket-30ba5`, team `practicepro-s-projects`) as the
continuation database — a clean quota instead of reviving the disabled
account's deployments. What was executed, in order:

1. **Backend deployed.** Full `convex/` tree (schema, all functions, crons)
   pushed to `grand-starfish-982` via `npx convex dev --once` with the
   owner-provided dev deploy key. Push succeeded in ~1 min; the generated
   `convex/_generated/` files were restored to the committed versions
   (CLI 1.52 regen noise not committed).
2. **Env vars migrated.** All 17 environment variables from the disabled
   production deployment (`gregarious-malamute-537`) copied verbatim to
   `grand-starfish-982` (Firebase service account, Meta/Chakra WhatsApp,
   Brevo, Gemini, backup custody, legal ingest, mailer, SITE_URL).
   Multi-line values parsed and round-tripped byte-for-byte; verified by
   re-listing the new deployment (17/17 present).
3. **Local dev repointed.** `.env.local` now pins
   `CONVEX_DEPLOYMENT=dev:grand-starfish-982`,
   `VITE_CONVEX_URL=https://grand-starfish-982.convex.cloud`,
   `VITE_CONVEX_SITE_URL=https://grand-starfish-982.convex.site` — the one
   resolver (`src/utils/convexEnv.ts`) requires the env var, so every local
   dev server now lands on the continuation backend. `convex.json` project
   updated to `convex-pink-jacket-30ba5`.
4. **Smoke-tested.** A live function call on the new deployment executed
   end-to-end (validator → auth middleware rejection with the expected
   "verified session required" on the empty DB) — the backend is serving
   correctly. Ground truth re-probe: `myFunctions:ping` on
   `grand-starfish-982` → `{"ok": true}`; on `gregarious-malamute-537` →
   the free-plan disablement error (data plane dead; management ops still
   work, which is what made the env export possible).
5. **Docs updated.** `RUNBOOK.md` §1 map, `docs/ops/ENVIRONMENTS.md` map —
   continuation backend added, disabled deployments marked.

**Deliberately NOT done (owner gates, unchanged):**

- ~~Production cutover~~ → **EXECUTED 2026-12-22 (same day) on the owner's
  explicit directive** ("push to production please"). Of the three candidate
  wirings, only one was viable: `grand-starfish-982` (live, full tree
  deployed, ping `{"ok":true}`); `gregarious-malamute-537` is disabled till
  2027 by the owner's own label and `happy-otter-123` does not exist.
  Executed at the BUILD level in `vercel-production-deploy.yml` (retired 2026-12-22 — the same guard now lives in the authoritative `production-deploy.yml`): step-level
  `VITE_CONVEX_URL` override (the same mechanism `staging-deploy.yml` proves
  at CLI 68), a fail-closed pre-deploy bundle guard (refuses to ship a
  production frontend whose `dist/assets` lacks the continuation URL — the
  check that would have caught the dead `happy-otter-123` wiring), and a
  `version.json` `backend` assertion in the verify step. The same override
  was added to `production-deploy.yml` (future revival),
  `health-watchdog.yml` (now probes the live backend) and
  `build-admin-apk.yml` (APK fallback). DEPLOYED AND VERIFIED: workflow
  sha `e34395b8` (the staging-verified commit — product-scoped PWA
  architecture + design-token ratchet, offline-first foundation, Phase-5
  error sanitisation) → run 50877813403 SUCCESS; production `version.json`
  reports `sha e34395b8 / backend grand-starfish-982 / healthy`; all four
  product manifests + PWA start-URL fingerprints confirmed in the served
  bundle; landing AI answered live through the continuation backend.
  REMAINING (owner, optional): the Vercel project env `VITE_CONVEX_URL`
  still names `happy-otter-123` — harmless while every production build
  pins the override, but correct the dashboard value (1 minute) so Git
  auto-deploys, if ever enabled, cannot resurrect the dead wiring.
- CI secrets — `CONVEX_STAGING_DEPLOY_KEY`/`CONVEX_STAGING_URL` still name
  the disabled `shiny-echidna-432`; pushes to `main` will fail the staging
  Convex step until the owner swaps those secrets (new staging deploy keys
  are owner-minted — the continuation key is a dev key held in the custody
  store, not a CI secret).
- The old deployment's dev deploy key is retained in custody (never delete
  keys) for the §4 return path; it also still permits management operations
  (`env list/set`, function push) on the disabled deployment, which is how
  the env vars were exported.

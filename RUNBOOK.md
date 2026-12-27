# RUNBOOK — PracticePro (Vega / Atrium / Komplete)

**Audience:** whoever is on call (today that's the founder; tomorrow it
should be anyone with repo access). Written 2026-09-05 during Round 17 of
the SaaS hardening program. Assumes access to: this GitHub repo, the
Vercel project, the Convex dashboard, and the
Play/Android signing keystore for APK builds.

**Sister docs:** `ARCHITECTURE.md` (system map), `worklog.md` (round-by-round
decisions + evidence).

---

## 0. ⚠ 2026-12-27 MARKETPLACE CUTOVER — read this first

The infrastructure moved on 2026-12-27. Later sections still carry
pre-cutover wording (grand-starfish-982, practice-pro-vega) — treat those
surfaces as RETIRED unless explicitly labelled otherwise:

| Thing | NOW (post-cutover) | WAS (pre-cutover) |
|---|---|---|
| Source of truth | `practiceprosystems-ubah/PracticePro_Suite` (org repo) | `R2deetwo/PracticePro_Suite` (kept for CI custody + PR #54; synced mirror) |
| Production frontend | https://practice-pro-suite.vercel.app | https://practice-pro-vega.vercel.app (Vercel-billing-suspended, serves 402) |
| Production backend | Convex `curious-warthog-757.eu-west-1.convex.cloud` (project `convex-pink-kite` 3729213, aws-eu-west-1, Convex 1.52.0) | Convex `grand-starfish-982.convex.cloud` (still UP — data-migration source, retires after Path B) |
| Deploy writer | Vercel Git integration (marketplace): `vercel.json` buildCommand = `npx convex deploy --cmd 'npm run build'` — backend + frontend ship together on every push to org main | `production-deploy.yml` CLI deploys (VERCEL_TOKEN + Convex deploy key) |
| Production gate | quality-gate → **verify** the marketplace deployment (release identity, backend ping, landing AI) | quality-gate → CLI deploy → verify |
| Rollback | revert commit on main (the marketplace ships the revert through the same gate) | dispatch workflow with older sha |
| Env custody | Convex env set on pink-kite by the `pink-kite-path-b.yml` workflow — owner-approved overrides: `PracticePro_Vega_Mailer` ← NEW Brevo account (2026-12-27), `SITE_URL` ← practice-pro-suite | 17 env vars migrated to grand-starfish-982 on 2026-12-22 |

Path B completion order (owner-approved 2026-12-27): env carry → data
migration (grand-starfish-982 → curious-warthog-757; pre-import backup;
per-table count verification) → E2E signup-verification email through the
NEW Brevo account → retirement checklist for the old surfaces.
**Owner prerequisite (one-time):** mint a deploy key on convex-pink-kite
(Settings → Deploy keys → "Deploy to production") and add it as the repo
secret `CONVEX_PINK_KITE_DEPLOY_KEY` — every Path B stage fail-closes
without it.

---

## 1. The 60-second orientation

| Thing | Where |
|---|---|
| Production frontend | https://practice-pro-suite.vercel.app (Vercel project `practice-pro-suite`, org account) — wired to the marketplace backend (2026-12-27 cutover) |
| Production backend | Convex `curious-warthog-757.eu-west-1.convex.cloud` (project `convex-pink-kite` 3729213) — THE serving production backend since 2026-12-27. `grand-starfish-982` stays UP as the data-migration source until Path B completes, then retires. `gregarious-malamute-537` is free-plan-DISABLED and is NOT anything |
| Backend deploy | Marketplace build only (`npx convex deploy` inside `vercel.json` buildCommand) — there is NO separate backend deploy step any more |
| Production CI secret | none required for the verify gate; `CONVEX_PINK_KITE_DEPLOY_KEY` (owner-minted) powers the Path B migration/E2E workflow; `CONVEX_CONTINUATION_DEPLOY_KEY` remains for grand-starfish-982 probes until retirement |
| Staging | https://staging-practice-pro-vega.vercel.app → Convex `shiny-echidna-432` — **DATA-PLANE DISABLED** (free-plan limits, old account): deploys to it still complete (management ops) but the backend cannot serve any query (see §8) |
| Cloudflare mirror | https://practice-pro-vega.woosh-mail.workers.dev — **still pins the retired backend** (its CI build bakes grand-starfish-982); report-only in the watchdog until repointed or retired |
| Android APK | GitHub Releases (`build-apk.yml` workflow) |
| Health check | `version.json` on any frontend target (sha + status + backend pin) |
| Automated watchdog | `.github/workflows/health-watchdog.yml` (every 15 min; probes practice-pro-suite + curious-warthog-757) |
| Backend error log | `error_events` table (`observability:getErrorEventCounts`; founder panel in-app) |
| Deploy pipeline | **PRODUCTION-FIRST (2026-12-22, permanent owner directive): push to `main` → full quality gate → the marketplace deploys backend+frontend → the workflow VERIFIES live (release identity + backend ping + landing AI).** Staging (preview surface) deploys in parallel, advisorially — it never gates production. Rollback = revert commit on main |

**Invariants that must never be violated** (each has a CI gate):
1. Backend identity is **session-bearer only** (Round 15/16). No public
   function may trust caller-supplied email — CI fails the build via the
   identity audit if one appears.
2. `convex/` typecheck must be 0 errors; root tsc must stay ≤ baseline
   (currently 131 — trend it DOWN, never up).
3. Production deploys ONLY via `production-deploy.yml` (quality gate →
   deploy → live probes). It auto-triggers on every push to `main`
   (production-first policy, 2026-12-22) and stays dispatch-available for
   rollbacks. No other workflow may write production.
4. Every deployment is sha-pinned. Rollback = re-run the workflow with an
   older main sha.
5. Never report a deployment as successful without the live probe: the
   pipeline itself asserts `version.json` → `status: healthy`, the served
   sha, and `backend: grand-starfish-982`.

---

## 2. Deploy procedure

### 2.0 ⚠️ Vercel Git integration must stay DISCONNECTED (single production writer)

2026-09-05 evidence: a docs/workflows-only commit (fe58506b) reached
production minutes after its push via Vercel's Git integration, bypassing
every probe. Under the production-first policy (2026-12-22),
`production-deploy.yml` is the ONLY production writer: it deploys WITH the
correct backend wiring (step-level `VITE_CONVEX_URL` override) and VERIFIES
the served sha. A Git-integration build would use the Vercel project env,
which still names the nonexistent `happy-otter-123` — a broken bundle.
**Owner dashboard action (one-time):** Vercel → Project `practice-pro-vega`
→ Settings → Git → confirm the repo integration is disconnected (or point
its production branch away from `main`), AND correct the project env
`VITE_CONVEX_URL` to `https://grand-starfish-982.convex.cloud` so no future
build can resurrect the dead wiring (see `CONVEX_TEMPORARY_SWITCH.md` §6).
The pipeline's verify step fails loudly if a racing build overwrites the
gated sha, but prevention beats detection.

### 2.1 Everyday change (gated, production-shipping)

```bash
git checkout main && git pull
# ...make changes...
npm test                    # vitest — must be green
cd convex && npx tsc --noEmit && cd ..   # must be 0 errors
npm run build               # must succeed
git commit -am "..." && git push origin main
```

Push to `main` triggers `production-deploy.yml` automatically: the full
quality gate (convex tsc, root tsc, identity audit, ADR-0004 ratchet, unit
tests) → Convex `grand-starfish-982` (when `CONVEX_CONTINUATION_DEPLOY_KEY`
is set) → Vercel production → live probes (version.json sha + backend
wiring, direct backend ping, landing AI) → Cloudflare mirror.
`staging-deploy.yml` runs in parallel as a preview surface (advisorial —
never gates production).

**A push to `main` IS a production deploy.** Gate it locally exactly as
above; a red main now means degraded production within minutes.

### 2.2 Production deployment (automatic) + manual dispatch (rollback/override)

1. Normal path: merge/push to `main` — the pipeline fires by itself.
2. Manual path: **Actions → Deploy to Production → Run workflow**; set
   `sha` to the **full 40-character** commit sha (blank = latest main; an
   older main sha = rollback). Short shas fail checkout — use the full
   form.
3. The pipeline runs:
   - Quality gate: convex tsc = 0, root tsc = 0, identity audit,
     UI-primitives ratchet, vitest green, commit must be an ancestor of
     `main`.
   - Convex production deploy to `grand-starfish-982` + env-var rotations
     (FIREBASE/GEMINI/META/SITE_URL) — requires
     `CONVEX_CONTINUATION_DEPLOY_KEY`; without it the backend step SKIPS
     LOUDLY (isolated gap) while frontend + mirror still ship.
   - Vercel production build + deploy (fail-closed bundle guard).
   - Live probes (never trust the deploy step's own claim): version.json
     sha + backend wiring, direct backend ping, landing-AI smoke.
   - Cloudflare mirror deploy — best-effort (Round 20): skips with a loud
     warning when the token is missing/unusable. It never blocks the
     deploy; Vercel + Convex are the production truth.
4. Verify manually: `curl https://practice-pro-vega.vercel.app/version.json`
   → `status: "healthy"`, the deployed sha, `backend: grand-starfish-982`.
5. Record the deployment in the delivery register (`worklog.md` + the
   round's audit doc).

### 2.3 Rollback

**Frontend + backend together (the normal path):**
re-run `production-deploy.yml` (dispatch) with the last-known-good FULL
sha. The pipeline redeploys Convex `grand-starfish-982` + Vercel + the
mirror at that commit. (~5–8 min.)

**Convex function-level emergency rollback** (dashboard):
Convex dashboard → Functions → deploy a previous function bundle. Use
only when a single function regressed and a full re-promote is too slow.
Note: the dashboard rollback does NOT change the frontend — keep them in
sync afterwards by re-promoting the matching sha.

**Frontend-only instant rollback** (Vercel):
Vercel dashboard → Deployments → promote the previous one to Production.
(~1 min.) Then re-run the full promotion to align Convex.

**Known-bad shas:** see `worklog.md` (each round documents what shipped
and what it fixed).

---

## 3. Incident: site down / death loop / auth errors

Worked example: the 2026-09-05 "death loop" (splash ↔ "connection
interrupted" cycle, "attempt 22 of 3"). Full post-mortem in `worklog.md`
Round 17 (session). Compressed procedure:

1. **Confirm the blast radius.** Check the watchdog issue (or
   `curl <prod>/version.json`). One user vs all users? Console tab open?
2. **Freeze, don't thrash.** If a deploy minutes ago caused it → roll
   back FIRST (§2.3), diagnose second. Users > curiosity.
3. **Find the failure class.**
   - Frontend crash loop → `ConvexErrorBoundary`/`GlobalErrorBoundary`
     are the catch surfaces; client auth state lives in localStorage
     keys `practicepro_user_session` / `practicepro_session_bearer`.
   - Query storms / `Unauthenticated` errors → session validity gate
     (AuthContext) + strict-mode server guards (authHelpers.ts).
   - Silent backend breakage → check `error_events`
     (`observability:getRecentErrorEvents`) + Convex dashboard →
     Functions → Logs (crons show per-run failures).
4. **Fix forward with tests.** Every incident fix in this repo shipped
   with a regression test (`tests/unit/…`) + a browser smoke
   (`scripts/smoke-*.mjs`). Keep that bar.
5. **Post-incident:** append the post-mortem to `worklog.md` with the
   user-visible symptom, root cause chain, fix, and the probe/smoke that
   proves it.

**Session death-loop quick facts** (the class is now structurally
prevented, know it anyway): client sessions without a VALID server-issued
bearer are retired at boot by the AuthContext validity gate; the error
boundary caps retries per category (auth 2, connection 5 with backoff)
and its pill label tells the truth. If a similar loop EVER reappears, the
first place to look is `src/utils/errorRecovery.ts` policies and the
AuthContext `sessionValidation` query wiring.

---

## 4. Observability surfaces (R17)

| Surface | Where | Notes |
|---|---|---|
| Frontend crashes | Sentry (`VITE_SENTRY_DSN` on Vercel) | React errors + boundary catches |
| Backend errors | `error_events` table | crons (8 money-path jobs wrapped), Paystack webhook, drill route |
| Backend errors (unified) | `SENTRY_BACKEND_DSN` Convex env var | OPTIONAL — envelope POST from actions; table works without it |
| Uptime | `health-watchdog.yml` every 15 min | email on failed run + deduped `[WATCHDOG]` issue |
| Cron run status | Convex dashboard → Functions → Logs | authority on run success; `error_events` makes failures loud |
| Webhook audit | `paystackEvents` table | every signature-verified event, deduped |
| Backups | `backup_log` table + GitHub/Telegram targets | nightly 02:00 UTC (`nightlyR2Backup` cron → `backups.ts`) |

**Alert-path drill (how to prove alerting works):** run
`health-watchdog.yml` manually with `simulate=true` — it must open a
`[WATCHDOG][DRILL]` issue and close it cleanly. For the error-table
drill, POST the `/api/observability/drill` route (secret-gated) and read
back the counts.

---

## 5. Backup & restore (RPO/RTO)

**What's backed up, how often:**
- Nightly app-level export of ALL tables → GitHub private repo + Telegram
  (free, no card) at 02:00 UTC. Config lives in Convex env vars
  (`GITHUB_BACKUP_*`, `TELEGRAM_*`). Status queryable via `backups.ts`.
- Weekly independent verification + restore drill:
  `backup-restore-drill.yml` (Sundays 03:30 UTC) exports via the Convex
  CLI, verifies core tables parse, and (once staging exists) restores
  into staging.
- On-demand export any time: run the drill workflow manually.

**RPO: 24 hours** (nightly cadence — acceptable today; tighten by adding
a second daily run if payment volume justifies it).
**RTO: ~30 minutes** (measured by the drill's import+verify steps; the
nightly GitHub/Telegram copies need manual download + `npx convex import`).

**Manual restore (the real emergency):**
```bash
# 1. Get the snapshot (GitHub backup repo or the drill workflow artifact)
unzip practicepro-backup.zip -d snapshot/
# 2. Import into the deployment you're restoring
npx convex import snapshot/ --replace      # ⚠ replaces table data — drill first!
# 3. Verify: version.json, then spot-check users/firms counts in the dashboard
```
`--replace` wipes current rows in each table before inserting. ALWAYS
run the drill workflow against staging before ever doing this against
production. If the incident is data-corruption-not-outage, export the
CURRENT prod state first (evidence + diff), then restore.

---

## 6. Environment variables & secrets inventory

**Convex (dashboard → Settings → Environment Variables):**

| Var | Purpose | Status |
|---|---|---|
| `SITE_URL` | Deep links / emails | set by deploy pipeline |
| `PAYSTACK_ENABLED`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY` | Payments | ⏸ dormant until LIVE keys + webhook URL registered |
| `GEMINI_API_KEY` / `GEMINI_DEMO_KEY` | AI features server-side | optional (users can supply own key) |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` | Transactional email | required for MFA/invite emails |
| `CHAKRA_*` (5 vars) | WhatsApp gateway | optional |
| `FCM_SERVER_KEY`, `FIREBASE_SERVICE_ACCOUNT_JSON` | Push notifications | optional |
| `GITHUB_BACKUP_TOKEN` / `_OWNER` / `_REPO` | Nightly backup target | required for GitHub backup leg |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BACKUP_CHAT_ID` | Nightly backup target | optional (second leg) |
| `FOUNDER_NOTIFICATION_EMAILS` | Founder alerts | optional |
| `AGENT_INSPECT_SECRET` | Gates `/api/agent/inspect` + `/api/observability/drill` | set (also used by watchdog drills) |
| `SENTRY_BACKEND_DSN` | Backend → Sentry relay | optional, unset = table-only |

**Vercel (project env):** `VITE_CONVEX_URL` (production Convex URL),
`VITE_SENTRY_DSN` (frontend Sentry).

**GitHub secrets:** `VERCEL_TOKEN`, `VERCEL_ORG_ID`,
`VERCEL_PROJECT_ID`, `CONVEX_DEPLOY_KEY` (production deploy key),
`CONVEX_STAGING_DEPLOY_KEY` + `CONVEX_STAGING_URL` (⏸ not yet created),
`CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` (❌ token expired —
§9), `RELEASE_STORE_PASSWORD` / `RELEASE_KEY_PASSWORD` (APK signing).

**Rotation cadence:** GitHub PAT and Cloudflare tokens carry expiry dates
— the 2026-08-12→09-02 Cloudflare lapse froze the mirror for days
because nobody owned rotation. Calendar a quarterly check: PATs, CF
token, Paystack keys, backup targets' write access.

---

## 7. Android APK

- Built by `.github/workflows/build-apk.yml` (and `build-admin-apk.yml`
  for the founder app), signed with the keystore referenced by the
  `RELEASE_*` secrets; artifacts land in GitHub Releases.
- The APK talks to the SAME Convex deployment; auth state persists in
  the WebView's localStorage (`practicepro_session_bearer`). The R17
  death-loop fix applies to the APK identically — stale sessions are
  retired at boot.
- Version bumps: `apkVersion` in `version.json` via the build workflow.
  Current: 1.0.1 (10001).

---

## 8. Staging backend (LIVE since 2026-11-20)

The staging backend is Convex `shiny-echidna-432`, wired via GitHub
secrets `CONVEX_STAGING_DEPLOY_KEY` + `CONVEX_STAGING_URL`. Every push to
`main` auto-deploys it (backend + Vercel preview alias
`staging-practice-pro-vega.vercel.app`), and the production promote gate
now passes its staging precondition. Run `Seed Staging Data`
(`staging-seed.yml`) once for demo/test data, and `backup-restore-drill.yml`
for the restore drill against staging.

The full four-environment map — production, staging, the reserved Aloa X
deployment (`groovy-mandrill-732`), and local dev (`keen-jaguar-204`) —
lives in `docs/ops/ENVIRONMENTS.md`. **Owner instruction: never delete
the deploy keys.**

---

## 9. Cloudflare mirror (RESTORED 2026-12-23 — root cause: account/hostname mismatch)

The mirror now lives at **`https://practice-pro-vega.woosh-mail.workers.dev`** — the
`Practiceprosystems@gmail.com` Cloudflare account (workers.dev subdomain
`woosh-mail`) — deployed and verified at the same promoted commit as Vercel.

**True root cause of the three-month "freeze" (established 2026-12-23):** the
mirror never froze at the edge. The canonical mirror URL belonged to the OLD
`prototypechigo` Cloudflare account while `CLOUDFLARE_API_TOKEN` +
`CLOUDFLARE_ACCOUNT_ID` pointed at the NEW `woosh-mail` account (the 2026-08
token expired; the 2026-12-22 rotation armed a token for the new account).
`wrangler deploy` therefore exited 0 — against `woosh-mail` — while every
verify probe and every human probe targeted `prototypechigo`, which kept
serving its last 2026-09-18 build (04d798b, 1.0.635). Two accounts, two
workers.dev subdomains, two different workers named the same thing. Earlier
history (frozen 2026-09-02, Round 20 best-effort semantics, the 2026-12-22
"active token but stale sha" warning) was all this same mismatch reading
differently.

Resolution (2026-12-23, owner-supplied API token for the woosh-mail account):
- `practice-pro-vega` deployed from the promoted commit (`d1a09c0`) with the
  repo's own build + `npx wrangler deploy --config wrangler.jsonc`; live
  probe of `/version.json` returned the promoted sha, branch main, healthy.
- `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` repo secrets re-armed with
  the same credential + account id (verified: token verify `active`, account
  probe success, secret updated_at 2026-12-23).
- Every canonical reference migrated to the woosh-mail host: this RUNBOOK
  (§1 table), README live surfaces, `production-deploy.yml` (pre-deploy
  probe, `MIRROR_URL`, job summaries), and the portal-origin allowlists
  (`convex/portals.ts`, `convex/landingChat.ts`,
  `src/utils/portalOrigins.ts`) with their tests.
- The OLD `practice-pro-vega.prototypechigo.workers.dev` host stays
  allowlisted as a CORS/portal origin (harmless; the stale worker still
  exists on the old account and may still be bookmarked) but is no longer
  the mirror. It cannot be updated without the old account's credentials;
  if the owner wants it gone, delete the worker in that account's dashboard.
- The best-effort semantics (Round 20) and the stale-sha LOUD WARNING safety
  net remain in the pipeline unchanged — with deploy and probe now targeting
  the same host/account, a stale result would be a genuine new regression.

---

## 10. Paystack go-live (open item)

Payments are dormant: `PAYSTACK_ENABLED` is unset and the webhook URL is
not registered with Paystack. To go live:
1. Set `PAYSTACK_ENABLED=true` + LIVE keys in Convex env (swap the test
   keys first used on staging).
2. Register the webhook in the Paystack dashboard:
   `https://gregarious-malamute-537.convex.site/paystack/webhook`
   (HTTP actions live on the `.convex.site` URL — `.convex.cloud` 404s.
   signature-verified, deduped, audited — see paystack.ts).
3. Watch the first live `charge.success` events in the `paystackEvents`
   table; failures now land in `error_events` + Sentry.

# RUNBOOK — PracticePro Suite Operations & Release Guide

**Authoritative Production Targets (verified 2026-12-29):**
- **Frontend:** `https://practice-pro-suite.vercel.app` (Vercel project `practice-pro-suite`)
- **Backend:** Convex `curious-warthog-757.eu-west-1.convex.cloud` (project `convex-pink-kite`)
- **Joint Build Command (`vercel.json`):** `node scripts/generate-bundle-sha.cjs && npx convex deploy --cmd 'npm run build'`
- **Authoritative Branch:** `main` on `R2deetwo/PracticePro_Suite`
- **Sole Production Writer:** `.github/workflows/deploy-production-frontend.yml` ("Deploy to Production (CI writer)") — every push to `main`; rollback = dispatch with `sha` = an older `main` commit. It refuses to run outside `R2deetwo/PracticePro_Suite`.
- **Competing Writer (must stay disconnected):** the Vercel Git/marketplace integration on `practiceprosystems-ubah/PracticePro_Suite` deploys to the same Vercel project `practice-pro-suite`. It overwrote this repository's release on 2026-12-30 14:28 UTC (`f6eb8bc` over `cf044f9`). Never deploy production from that repository.

**Retired / Non-Authoritative Surfaces (never deploy production traffic here):**
- `https://practice-pro-vega.vercel.app` — retired (Vercel-suspended 402)
- `gregarious-malamute-537` — retired (free-plan disabled)
- `grand-starfish-982` — retired pre-cutover backend
- `shiny-echidna-432` — staging (data-plane disabled on old plan)
- `https://practice-pro-vega.woosh-mail.workers.dev` — Cloudflare Workers mirror, **availability-only**. Its out-of-band build still pins the retired `grand-starfish-982` backend, so it CANNOT serve current production data — it is not application failover and users must not be directed to it. (Owner action to repoint or retire: the mirror build lives OUTSIDE this repo — in the Cloudflare Workers build config for `practiceprovega`; set its `VITE_CONVEX_URL` to `https://curious-warthog-757.eu-west-1.convex.cloud` and redeploy, or delete the worker.)

---

## A. Routine Development

1. **Branching:** Create a feature branch from updated `main` (`git checkout main && git pull && git checkout -b feat/...`).
2. **Local Setup:** Run `npm ci`, copy `.env.example` to `.env.local`, and point `VITE_CONVEX_URL` at your personal dev Convex deployment (`npx convex dev`). Never point local dev at `curious-warthog-757`.
3. **Pre-Push Verification:**
   ```bash
   npx tsc -p convex --noEmit
   npx tsc --noEmit
   npm run lint
   python3 scripts/audit-identity.py
   node scripts/check-design-tokens.mjs
   node scripts/check-dark-contrast.mjs
   node scripts/check-docs-consistency.mjs
   npx vitest run
   npm run build
   ```
4. **PR & Merge:** Open a PR targeting `main`. The CI writer's quality gate (typecheck, identity audit, UI-primitives ratchet, unit suite) is the release gate; the standalone `tests.yml` and `e2e-smoke.yml` workflows are disabled at the repository level.

---

## B. Production Deployment & Verification

1. **How Production Deploys:** GitHub Actions `deploy-production-frontend.yml` is the single writer (every push to `main`; rollback = dispatch with `sha` = an older main commit). It gates the commit, pushes the Convex backend to `curious-warthog-757` and verifies the freshness marker from outside, then builds and deploys the frontend with the Vercel CLI to `https://practice-pro-suite.vercel.app`. The build sets `CONVEX_DEPLOYED_BY_CI=1` so `vercel.json`'s joint build skips its own backend push — a second push stamped Vercel's synthetic sha over the marker on 2026-12-30 and broke the release identity. Manual Vercel deployments (dashboard or CLI without the writer) still run the joint build unchanged.
2. **Verify Frontend Release Identity:**
   ```bash
   curl -fsSL "https://practice-pro-suite.vercel.app/version.json"
   ```
   Confirm: `status: "healthy"`, `backend: "curious-warthog-757"`, and `sha` matches the intended commit.
3. **Verify Backend Release Identity:**
   ```bash
   curl -fsSL -X POST "https://curious-warthog-757.eu-west-1.convex.cloud/api/query" \
     -H "Content-Type: application/json" \
     -d '{"path":"bundleMeta:getDeployedBundle","args":{},"format":"json"}'
   ```
   Confirm `value.sha` matches the frontend `version.json` `sha`.
4. **Verify the Release Source (the watchdog's check, runnable by hand):**
   ```bash
   # The served sha must be the head sha of a successful run of THIS repository's writer.
   curl -fsSL "https://practice-pro-suite.vercel.app/version.json" | jq -r '.sha, .branch, .environment, .backend, .builtAt'
   # The same sha must exist in this repository:
   git fetch origin main
   git cat-file -e "$(curl -fsSL https://practice-pro-suite.vercel.app/version.json | jq -r .sha)^{commit}"
   ```
   `health-watchdog.yml` performs this every 15 minutes. It fails on: a foreign sha, a commit absent from this repository, an older release replacing a newer approved deployment, a frontend/backend mismatch, or missing/inconsistent release metadata.
5. **Detecting Mismatch or Incomplete Deploy:**
   - If `version.json` `sha` != `bundleMeta:getDeployedBundle` `value.sha`, the frontend and backend run different commits. Redeploy through the writer: push a commit authored with the Vercel team-owner identity (`deploy-production-frontend.yml` runs on every push to `main`) or dispatch it with `sha` = the last known-good main commit. The build skips its own backend push (`CONVEX_DEPLOYED_BY_CI=1`) so one release has exactly one backend push and the identities match — verified live on 2026-12-30 (`dbe0d668` frontend = backend bundle).
   - Never merge a pull request from the GitHub web UI while the account's email privacy is on: the merge commit carries the `…@users.noreply.github.com` address and the writer's author gate refuses it (the one-time fix is named in the gate's own message).
6. **Offline cold boot (PWA):** against a PRODUCTION build served locally —
   ```bash
   VITE_CONVEX_URL=https://offline-probe.invalid.convex.cloud npx vite build --outDir dist-offline-probe
   npx vite preview --outDir dist-offline-probe --port 5199 --strictPort --host 127.0.0.1 &
   OFFLINE_PROBE_BASE_URL=http://127.0.0.1:5199 PLAYWRIGHT_CHROMIUM_PATH=<chromium> npx playwright test offline-cold-boot
   ```
   Passes when a brand-new browser process with the network dead before its first navigation gets the document from the service worker and renders the provisioned workspace from IndexedDB; an installed but never-provisioned shell must show its signed-out state. A deploy that changes `public/sw.js`, `vite.plugins.ts` or the IndexedDB schema must re-run it. Details and honest limits: `docs/offline-architecture.md` → Verification.

---

## C. Rollback and Recovery

1. **Standard Rollback (Frontend + Backend Together):**
   - Revert the offending commit on `main` (`git revert <sha>`) after verifying local tests pass, then deploy from `practice-pro-suite` in Vercel (or promote the previous good deployment in the Vercel dashboard).
2. **Schema & Data Safety:**
   - **Never** run destructive Convex table drops, bulk deletes, or schema-breaking removals during an incident.
   - Keep schema changes additive (`v.optional(...)`) when rolling back application code so older function versions remain compatible with existing documents.
3. **Partial Release / Failed Build Recovery:**
   - If `npx convex deploy` fails on TypeScript errors, the Vercel build aborts before publishing the frontend. Fix `convex/` type errors (`npx tsc -p convex --noEmit`) and redeploy.
   - If `VITE_CONVEX_URL` is misconfigured in Vercel env vars, restore `https://curious-warthog-757.eu-west-1.convex.cloud` in the `practice-pro-suite` Vercel project settings and trigger a rebuild.
4. **Second-Writer Overwrite (production serves a commit that is not this repository's writer output):**
   1. Confirm: `curl -fsSL https://practice-pro-suite.vercel.app/version.json` → note `sha`, `builtAt`, `version`. Run `git fetch origin main && git cat-file -e <sha>^{commit}`; a missing object means a foreign release.
   2. Do NOT deploy from the other repository and do NOT promote its Vercel deployment.
   3. Make `main` green: run the writer's gates locally (`npx tsc --noEmit`, `npx tsc -p convex --noEmit`, `npx vitest run`, `node scripts/check-ui-primitives.mjs`). Commit any fix with the Vercel team-owner identity (`practiceprosystems@gmail.com`) so the author gate passes.
   4. Push to `main` (or dispatch the writer with `sha` = the intended `main` commit) and wait for a successful "Deploy to Production (CI writer)" run.
   5. Verify live: `version.json` `sha` == the intended commit, `backend` == `curious-warthog-757`, `status` == `healthy`; `bundleMeta:getDeployedBundle` `value.sha` == the same sha.
   6. Disable the competing writer (owner action in Vercel): project `practice-pro-suite` → Settings → Git → disconnect `practiceprosystems-ubah/PracticePro_Suite`; or disable that repository's deploy workflow and remove its Vercel deployment credentials. Do not delete the Vercel project or the GitHub repository.
   7. Watch the next two watchdog cycles (30 minutes) and confirm the served sha remains the writer's release.

---

## D. Incident Response

- **Competing Writer Detected (watchdog: RELEASE-SOURCE MISMATCH / RELEASE REGRESSION):** production is serving a commit that is not this repository's latest writer output. Note the served and expected shas from the failing step, then follow C.4 "Second-Writer Overwrite". Do not promote the foreign deployment and do not deploy from the other repository.
- **Production Unavailable:** Check `https://practice-pro-suite.vercel.app/version.json`, Vercel deployment status, and `health-watchdog.yml`. Do NOT fail over to the Cloudflare mirror: it pins the retired backend and would serve stale data — its only use is proving whether the problem is Vercel-specific (mirror up + prod down) while Vercel recovers.
- **Authentication Failure:** Verify `bundleMeta:getDeployedBundle` and `curious-warthog-757` query health; check `error_events` in the Founder console for session/token errors; confirm `SITE_URL` on Convex matches `https://practice-pro-suite.vercel.app`.
- **Convex Connectivity Failure:** Inspect `VITE_CONVEX_URL` in the built bundle and `https://curious-warthog-757.eu-west-1.convex.cloud` status.
- **Failed Scheduled Jobs:** Check Convex Dashboard → Logs / Cron Jobs and `error_events` (`withCronReporting`). Re-run idempotent crons manually only after fixing the root error.
- **Document-Generation Regressions:** Run `npx vitest run tests/unit/bundleWorkflow.test.ts tests/unit/lagosCivilProcedure.test.ts` and `npm run test:agent-system` locally to isolate AST/template vs prose-slot failures.
- **Data Integrity Concerns:** Never mutate live financial/matter records ad hoc. Run read-only audit/reconciliation scripts first (e.g. dry-run workflows) and require explicit owner approval before any data fix.

---

## E. Operational Security

- **Accounts (names only):** `R2deetwo` owns the authoritative repository and retains development access. `practiceprosystems-ubah` is the organisation repository: it may retain code access but must NOT hold production deployment authority. `PracticePro-Systems-Nigeria-Limited` is the Vercel/Convex organisation that owns the production project and backend.
- **Required credentials (names only — never values):** `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` (Vercel CLI) and `CONVEX_CONTINUATION_DEPLOY_KEY` (must bind `prod:curious-warthog-757`), stored as GitHub Actions secrets. The watchdog needs `contents: read`, `actions: read` and `issues: write`.
- **Secrets:** Never commit `.env*`, API keys, PATs, or Convex deploy keys to Git or documentation. Keep deploy keys in GitHub Secrets / Vercel Env / Convex Env (`npx convex env set`).
- **Token Rotation:** If a GitHub PAT, Vercel token, Brevo key, or Convex deploy key is exposed, create the replacement credential first, update GitHub/Vercel/Convex secrets, verify health, and then revoke the old credential.
- **Access Control:** Platform-wide legal authorities (`lagos_legal_sources`, system `knowledgeItems`) are writable only by platform admins (`requireAdmin`); firm workspaces are strictly `firmId`-isolated via verified session tokens.
- **Customer Data:** Never use real client/resident data in Playwright E2E tests, local fixtures, or workflow logs.

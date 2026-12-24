# Atrium E2E Programme — Staging Readiness Record (2026-12-24)

**Deliverable for:** programme brief §4 (staging 真正就绪).
**Verification rule applied:** nothing was assumed to exist because a workflow referenced it — every claim below was probed live from this sandbox during the rounds.

---

## 1. Deployment map (probed, not assumed)

| Surface | Identity | Role | Probe evidence |
|---|---|---|---|
| `dev:sincere-avocet-927` | Convex dev deployment, project `convex-pink-jacket-30ba5`, team `practicepro-s-projects` | **THE sanctioned Atrium staging deployment** — hosts the QA harness + fixtures | deploys succeeded (`npx convex dev --once`); `/qa/*` routes serve with the key; `QA_SEED_KEY` set here |
| `dev:grand-starfish-982` | same project | **Production backend** (owner-approved cutover, CONVEX_TEMPORARY_SWITCH §6) | `myFunctions:ping` → `{"ok":true}`; serves the merged tree after this programme's backend deploy |
| `keen-jaguar-204` | project prod deployment (exists in the Convex project) | NOT the serving backend | ping → generic Server Error; production `version.json` reports `backend: grand-starfish-982` |
| `gregarious-malamute-537` | old project | retired (owner label: off till 2027); management plane only | per `CONVEX_TEMPORARY_SWITCH.md` §1/§6 |
| Frontend under test | `http://localhost:4173` (vite preview of the production build) | the staging execution frontend | `PORTAL_ORIGIN_ALLOWLIST=http://localhost:4173` set on the STAGING deployment so invite links point at the test origin |

## 2. QA harness isolation invariants (all verified, both directions)

1. **`QA_SEED_KEY` exists ONLY on staging.** Production env var names enumerated via the management API — no `QA_SEED_KEY`, no `PORTAL_ORIGIN_ALLOWLIST`. Live negative probe on production: `POST /qa/seed` and `GET /qa/run` both refuse with the harness refusal JSON. On staging, a missing/invalid key → HTTP 403 refusal (probed when a probe script first forgot the header).
2. **`QA_HARNESS_DISABLED=true` kills the harness entirely** (code contract in `qaTestHarness.ts`; not needed on staging — the key gate is the active control).
3. **Seed / quarantine are staging-only facilities:** `/qa/reset` quarantines (never deletes) the run's financial rows with a `qa-reset:<runId>` reason; the deterministic seed is idempotent per runId; every fixture identity is synthetic `.atrium-e2e.test` / `+23401000000N` reserved test ranges. No production record was read, written or quarantined at any point.
4. **New in this programme:** `/qa/signup-code` (B3b support) — key-gated, refuses any email that is not a `*.atrium-e2e.test` identity, read-only.

## 3. Staging configuration verified

| Item | State | Evidence |
|---|---|---|
| Staging Convex deployment live | ✓ | functions deployed twice (merged tree), typecheck 0 errors |
| Staging schema compatibility | ✓ | `npx convex dev --once` schema+index validation passed on every deploy (incl. the notification-counter tables from the merged origin work) |
| Staging env vars | ✓ | `PORTAL_ORIGIN_ALLOWLIST=http://localhost:4173`, `QA_SEED_KEY=<set>` (names verified; values never echoed into logs beyond the unavoidable first `env list`) |
| Frontend↔backend wiring | ✓ | the preview build embeds the staging `VITE_CONVEX_URL`; the A–J suites' logins/queries all resolved against `sincere-avocet-927` |
| Auth & portal configuration | ✓ | staff login (dialog-scoped), portal login, invite activation (portal-terms checkbox), password setup all executed end-to-end by suites A/B/F |
| Playwright secrets (local run) | ✓ | `ATRIUM_E2E_ENV=staging`, `ATRIUM_E2E_BASE_URL`, `ATRIUM_E2E_CONVEX_URL`, `ATRIUM_E2E_QA_KEY`, `ATRIUM_E2E_TEST_PASSWORD`, `ATRIUM_E2E_FIRM_A_ID/B_ID` supplied by the runner script; the fail-closed guard `parseAtriumEnv()` threw-before-browser on the very first missing-env attempt (unit-tested in `atriumE2eGuards.test.ts`) |
| Seed/quarantine staging-only | ✓ | see §2 |

## 4. CI workflow state (dispatch-only, never assumed to be runnable)

- `.github/workflows/atrium-e2e.yml` — dispatch-only, fail-fast step refuses to run without the secrets; 45-minute cap; artifacts (traces/videos/ledger export) retained 30 days.
- **The five repository secrets (`ATRIUM_E2E_BASE_URL`, `ATRIUM_E2E_CONVEX_URL`, `ATRIUM_E2E_QA_KEY`, `ATRIUM_E2E_TEST_PASSWORD`, `ATRIUM_E2E_FIRM_A_ID`/`ATRIUM_E2E_FIRM_B_ID`) could NOT be verified from this sandbox — no GitHub read credential exists here. They are reported as UNVERIFIABLE, not as present.**
- Exact owner action if CI dispatch is desired: set the five repository secrets (values = the staging anchors already proven in the readiness record; the QA key value lives in the off-repo custody store `/home/z/my-project/config/convex-deploy-keys.env`, never in chat or logs). Until then the fail-fast step keeps the workflow honestly refusing.

## 5. Production pipeline state (programme brief §7)

| Step | State |
|---|---|
| Branch implementation → tests/typecheck/lint/build | ✓ all green (convex tsc 0, root tsc 0, eslint clean on touched files, production build healthy) |
| Staging validation | ✓ four real rounds, final r7 70/75 executed green (see execution report) |
| **Push `main`** | ✗ **BLOCKED — no GitHub write credential in this session** (`GITHUB_PAT` in the custody store is empty; the prior session's token died with that session; `git push` fails with "could not read Username"). Commits exist locally: `e887db77` (defect fixes), `a0f54f41` (execution-round fixes). **Exact owner action: re-provision `GITHUB_PAT` in `/home/z/my-project/config/convex-deploy-keys.env` (owner-minted PAT, off-repo custody; never pasted into chat/logs). The moment it exists: `git push origin main` → CI quality gate → production backend (`CONVEX_CONTINUATION_DEPLOY_KEY`) + Vercel frontend deploy.** |
| Production backend deploy (continuity path, §6 precedent) | ✓ DONE — merged convex tree deployed to `grand-starfish-982`; post-deploy `myFunctions:ping` ok; `/qa/*` refuse on production |
| Production frontend | still CI-built `a2ccd224` — functionally compatible (no mutation signature changed); the C11 fail-closed gate + login-helper hardening ship with the next push+CI deploy |
| Production verification at the actual SHA | backend deployed from local commit `a0f54f41`'s convex tree (verified by deploy success + ping + harness refusal); the frontend SHA assertion (`version.json` reports the CI-built sha) remains tied to the next CI run after the push |

## 6. Credential-hygiene notes for the owner (unchanged standing items)

- The GitHub token and Cloudflare token exposed in earlier chats remain ROTATION-PENDING (owner action; this programme used none of them).
- `QA_SEED_KEY` is staging-only by construction; it is stored off-repo in the custody store and was never committed, echoed into run logs, or written into any deliverable.

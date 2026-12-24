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

## 4. CI workflow state (dispatch-only — NOW EXECUTED, not just inspectable)

- `.github/workflows/atrium-e2e.yml` — dispatch-only, fail-fast step refuses to run without the secrets; 45-minute cap; artifacts (traces/videos/ledger export) retained 30 days.
- **The five repository secrets WERE absent (verified absent 2026-12-24 via the owner-supplied PAT — the previous "UNVERIFIABLE" state is resolved) and are NOW SET at repository level** (`ATRIUM_E2E_CONVEX_URL`, `ATRIUM_E2E_QA_KEY`, `ATRIUM_E2E_TEST_PASSWORD`, `ATRIUM_E2E_FIRM_A_ID`, `ATRIUM_E2E_FIRM_B_ID`) with the exact staging values used by the sandbox rounds (sourced from the off-repo custody store; never echoed into logs).
- **The workflow is now self-contained (commit `85a072f1`):** it builds the same production frontend pipeline on the runner (convex URL pinned to the STAGING deployment from secrets) and serves it with `vite preview` on the runner-local origin `http://localhost:4173` — the same origin class the sanctioned sandbox rounds used, and explicitly permitted by the fail-closed guard for local runs. `ATRIUM_E2E_BASE_URL` became a runner-internal constant, NOT a secret; no external staging origin has to exist for the suite to execute. Production/Vega origins remain forbidden by the unchanged guards.
- **Executed evidence:** dispatch #1 (`atrium-20261224-ci1`) failed fail-closed at the config guard — the first secret upload had copied a shell INDIRECTION (`"$ATRIUM_STAGING_CONVEX_URL"`) instead of the resolved URL; the guard refused before any browser launched, exactly as designed. After the secrets were re-set with resolved values, dispatch #2 (`atrium-20261224-ci2`) ran GREEN end-to-end: guard → checkout → npm ci → Playwright install → build → preview → **A–J: 70 passed / 0 failed / 5 gated (skipped)** → finalize → ledger export → artifacts (254 KB, retained to 2027-01-23). Two independent execution environments (sandbox preview + CI runner) now agree on the same honest result. The ci1 refusal is itself evidence that the fail-closed contract holds in CI.

## 5. Production pipeline state (programme brief §7)

| Step | State |
|---|---|
| Branch implementation → tests/typecheck/lint/build | ✓ all green (convex tsc 0, root tsc 0, eslint clean, production build healthy) — and this round's merge-tree full vitest run (8384 passed / 2 caught-and-fixed / 1 skipped, see defect register T8) is the FIRST full-suite vitest evidence on the programme tree |
| Staging validation | ✓ four real rounds, final r7 70/75 executed green (see execution report) |
| **Push `main`** | ✓ **DONE 2026-12-24.** The owner supplied a GitHub PAT; the documented merge-then-push sequence ran exactly as recorded: `git fetch origin` → merge `origin/main` (`5161ff0b`, version.json conflict resolved to origin's newer build metadata, convex codegen re-run + staging deploy of the merged tree) → gates (convex tsc 0 / root tsc 0 / lint 0 / build 0 / full vitest with T8 caught-and-fixed) → `git push origin main` succeeded (`cf17eb73..27661a71`). The URGENCY note above is closed: production's pipeline deploys now ALWAYS carry the D7/D9/F3/C11 backend fixes. |
| Production backend deploy (continuity path, §6 precedent) | ✓ superseded by the NORMAL PIPELINE: `production-deploy.yml` ran green on `27661a71` — Convex backend (`grand-starfish-982`) ✓, Vercel frontend ✓, Cloudflare mirror ✓, ping probe ✓, live-frontend-sha assertion ✓; `version.json` on production reports `27661a71` + `backend: grand-starfish-982`; `/qa/*` refuse on production |
| Production frontend | ✓ CI-built from the pushed commit — `https://practice-pro-vega.vercel.app/version.json` reports sha `27661a71` (independently probed from this sandbox) |

## 6. Credential-hygiene notes for the owner (unchanged standing items)

- The GitHub token and Cloudflare token exposed in earlier chats remain ROTATION-PENDING (owner action). This programme DID use the owner-supplied GitHub PAT for: push `main`, setting the five Atrium repository secrets, and CI dispatch/verification. It was provisioned into the off-repo custody store (`GITHUB_PAT` in `convex-deploy-keys.env`) per the documented custody pattern. **It transited chat in plaintext, so rotation is MORE urgent now, not less — rotate it as soon as this programme's push window closes.** The Cloudflare token remains rotation-pending and untouched by this programme.
- `QA_SEED_KEY` is staging-only by construction; it is stored off-repo in the custody store, was committed to GitHub ONLY as an Actions secret (encrypted at rest, never printable in logs), and was never committed to the repository, echoed into run logs, or written into any deliverable.

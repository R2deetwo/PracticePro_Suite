# CONVEX RECOVERY & PRODUCTION STABILISATION (2026-12-21)
## Phase 1 findings (evidence, not assumptions) + Phase 2 engineering shipped

---

## PHASE 1 — what was actually inspected, and the one blocker

### The live diagnosis (probed directly this round)

```
POST https://gregarious-malamute-537.convex.cloud/api/query  (myFunctions:ping)
→ {"status":"error","errorMessage":"... You have exceeded the free plan limits,
   so your deployments have been disabled. Please upgrade to a Pro plan or
   reach out to us at support@convex.dev for help."}
```

- **The production deployment (`gregarious-malamute-537`) is DISABLED by Convex for
  exceeding free-plan limits.** This is the exact cause of the outage the owner reported;
  the message itself names the resource regime (plan limit, not a single runaway job —
  see Phase 2 for the consumption sources we found and fixed).
- Vercel production frontend: HEALTHY, serving a recent main sha (`55b0f876…`,
  status healthy). The outage is backend-only.
- Last successful Convex production deploy: **2026-12-20 05:46 UTC** (workflow run on
  `3f9ef02f`). The suspension happened after that.

### Account / team / project / deployment — the distinctions, with evidence

| Layer | Finding | Source |
|---|---|---|
| Deployment (production) | `gregarious-malamute-537` — DISABLED (free-plan limit) | live probe above |
| Project | `gregarious-malamute-537` | `convex.json` `"project"` field |
| Deployment (dev) | a `dev:gregarious-malamute-537` dev deployment is referenced in the worklog (dev prefix shared with the project name) | worklog.md history |
| Credentials in CI | `CONVEX_DEPLOY_KEY` (GitHub secret, rotated 2026-11-16) — deploys worked until 2026-12-20 | workflow runs (all `success` through 2026-12-20) |
| Vercel | `VERCEL_TOKEN` / `VERCEL_ORG_ID` / `VERCEL_PROJECT_ID` secrets wired in `vercel-production-deploy.yml` | workflow source |

### The older Convex account — what this environment CAN and CANNOT verify

- The build sandbox has **no Convex CLI credentials** (no `~/.convex`, no `.env` files,
  no deploy key material) and **no dashboard access**. It cannot sign into, inspect or
  recover any account. Anything about the OLD account must come from the owner's
  dashboard (see the checkpoint below).
- Nothing in the repo names a second team/account; `convex.json` pins exactly one
  project. If the older account exists, it is discoverable only from the owner's
  convex.dev dashboard (Teams switcher, then Projects).

### What re-enabling requires (owner action — cannot be done from the repo)

1. Sign in at dashboard.convex.dev with the CURRENT account (the one that owns
   `gregarious-malamute-537`).
2. Check **Settings → Teams/Plan** and the usage page: it shows WHICH limit was hit
   (function calls, database reads/writes, storage, action compute) and the billing
   month. Phase 2's fixes reduce the biggest recurring consumers BEFORE the plan is
   upgraded — do the upgrade decision after reading §B below.
3. EITHER upgrade that team to Pro (immediate re-enable of the same deployment —
   data, history, env vars and webhooks all preserved), OR contact
   support@convex.dev citing the disabled deployment name if the usage looks wrong.
4. The OLD account route: if a second (older) account/team also holds a PracticePro
   project, do NOT migrate to it merely for free quota — a migration means re-deploying
   functions, re-seeding/re-importing data, re-creating env vars, webhooks, scheduled
   jobs and re-pointing Vercel. That is days of risk for a temporary quota problem.
   The legitimate boundary is ONE team on the right plan. (Owner brief, rule 8.)

### PHASE 1 CHECKPOINT — precise answers required from the owner

1. Which email owns the CURRENT Convex account (the one with `gregarious-malamute-537`)?
   Can you sign in?
2. On the usage page for that team: WHICH resource shows over limit, and what numbers?
3. Does the older account exist, and which email? What teams/projects does it show?
   (A screenshot of the Teams/Projects list is enough — do NOT paste any secret.)
4. Decide: upgrade the current team to Pro, or first reply on the support ticket?
   (Convex re-enables the SAME deployment on upgrade — no reconnection work needed.)

Until one of (4) happens, the backend stays down and `convex-production-deploy.yml`
will fail its deploy step — this round therefore did NOT dispatch it (dispatching
would only produce a red run). The backend changes below are merged and deploy the
moment the deployment is re-enabled: re-run
`Deploy Convex production backend (targeted)` with the promoted sha.

---

## PHASE 2 — engineering shipped this round (all backend-independent, tested)

### §9 Heartbeat and presence (the biggest recurring consumers)

Measured problems found:
- Client heartbeat every **20 s** in EVERY tab → up to ~4,320 mutations/tab/day, and
  every write recomputed every peer's `getActivePeers` subscription.
- `getActivePeers` resolved users with an **N+1 point-read loop** (up to 500 sequential
  reads per recomputation per active client).
- A **15-second backend health poll** (real `ping` query) per client → ~5,760 function
  calls/client/day on top of presence.

Shipped:
- `src/utils/presenceHeartbeat.ts` — one scheduler: **60 s cadence**, hidden tabs never
  pulse, visibility kick on return, BroadcastChannel cross-tab dedupe, full cleanup.
  7 unit tests (cadence, hidden-tab rule, kick, dedupe, cleanup, no-BroadcastChannel).
- `convex/myFunctions.ts:sendHeartbeat` — **write-skip guard**: a pulse inside the
  skip margin with unchanged name/firm becomes a read-only no-op (duplicate tabs and
  timer retries stop writing; single-tab pulses still refresh).
- `getActivePeers` — ONE indexed `users.by_firm` query replaces the N+1 (map keyed by
  document id AND legacy custom id; point-read fallback preserved for legacy rows).
  Tenant/hidden-user filtering now resolves through the same map (closes an old
  key-mismatch latent bug). Active threshold **60 s → 150 s**, one shared constant
  (`PRESENCE_ACTIVE_THRESHOLD_MS`) with the client cadence.
- UIContext health poll **15 s → 60 s, visible tabs only**.
- Net effect: presence writes per active client drop ~3× (cadence) + duplicate-tab
  writes to zero; presence reads per recomputation drop from N to ~2 indexed queries;
  health-poll calls drop ~4× and stop entirely for background tabs.

### §10 Silent production fallbacks — RETIRED repo-wide

21 fallback sites across `src/` + `vite.admin.config.ts` pointed at
`https://gregarious-malamute-537.convex.cloud` when `VITE_CONVEX_URL` was missing —
dev servers, previews and misconfigured builds silently connected to PRODUCTION.

Shipped:
- `src/utils/convexEnv.ts` — the ONE resolver: validates the URL shape, throws an
  actionable error when missing (dev, preview AND production; no environment where
  silence produces a URL). Test-mode sentinel keeps unit tests importable.
- All consumers (main.tsx, admin/main.tsx, AuthContext, App, AloaChat, useResearch,
  aiTransport, geminiService, voice/vox services, AloaAssistantFab, draftProBlueprint,
  usageTelemetry, convexUpload, AI utils) now import `convexUrlFromEnv()`.
- `vite.admin.config.ts` passes the env through UNCHANGED (no default).
- **Regression guard**: `scripts/checkConvexFallbacks.mjs` (wired into `npm run lint`
  as the EIGHTH gate) fails the build on any hardcoded deployment name, any
  `|| 'https://….convex.cloud'` pattern, or any direct `import.meta.env.VITE_CONVEX_URL`
  read outside the resolver. Four guard-chain tests updated to pin the extended chain.

### §11 Cron audit (13+ jobs inspected; the highest-frequency ones hardened)

Every cron in `convex/crons.ts` reviewed for cost-when-idle. Changes:
- `atrsDrainQueue` (every 2 min — the most frequent job, 720 runs/day): the dormancy
  check now runs BEFORE the queue query, so each dormant tick no longer pays a
  database read. Offline-tolerance semantics unchanged.
- Jobs verified to exit cheaply when idle (single indexed/take-bounded query, no
  overlap risk from their own writes): processScheduledMessages (5 min, takes due
  messages with limits), legalKbIngestionWorker (disabled state = immediate no-op),
  cleanupExpiredVisitorTokens / expireStaleArrivalRequests / cleanupExpiredBroadcasts
  (15 min, bounded expiries), retainer scans (30/15 min, staged → queued with ledger
  dedup), aloxWatchdog (15 min, health read + re-notify cadence).
- No job was removed or disabled; frequencies preserved (they carry product
  commitments — reminders, statutory tolerance, watchdog pushes). The idle-cost fixes
  are where the recurring waste was.

### §12 Authentication efficiency (security unchanged)

`verifyLogin`'s ambiguous-account disambiguation ran **two** 600k-iteration PBKDF2
verifications per login. Shipped (semantics identical — outcome table preserved):
- **Portal-first ordering**: the portal hash is verified first; the staff hash is
  verified ONLY when the portal check fails (the old code needed both results to
  decide; the new order needs the second only when the first fails).
- **Equal-hash dedup**: the known setupPortalPassword corruption (both records sharing
  one stored hash) now verifies ONCE — one run decides both records.
- PBKDF2 parameters, the 5-attempt lockout, MFA, staff/portal separation and the
  projection rules are untouched. Ambiguous logins in the common case do HALF the
  action compute.

### §13 Connectivity and error reporting (the "You're offline" lie)

- The app CONFLATED network-offline with backend-down: a disabled deployment produced
  "You're offline" (or nothing at all while every query hung). Shipped:
  - new `backend-unreachable` banner type (amber) with an accurate message —
    "can't reach its backend service (your internet connection looks fine)… service
    outage — changes can't be saved right now, you'll be reconnected automatically";
  - the health poll sets `backendUnreachable` when the device still reports
    connectivity; the offline banner is reserved for the device actually reporting
    no network;
  - three consecutive failed heartbeats (while online) also raise it; ANY successful
    heartbeat/poll clears it;
  - **no session clearing**: backend failures never log the user out (verified —
    the banner path only sets UI state; the existing sign-out paths are unchanged);
  - no retry storms: the next scheduled heartbeat/poll IS the retry.

### §14 Resource monitoring — no parallel system built

The repo already carries the complementary monitoring: `error_events` (30-day
retention cron), weekly `recordTableSizes` growth snapshot, ALOA X watchdog pushes,
and Convex's own dashboard as the source of truth. This round ADDS no duplicate
system — the correct first monitoring action is reading the Convex usage page
(owner, §Phase 1) and, after re-enable, watching function-call volume drop ~75%+
for an always-open client tab (heartbeat 20→60s ×3 factors, poll 15→60s ×4,
hidden-tab suppression).

### §15 Repo-wide targeted review — top fix already in §9/§10/§13

The review's largest measured items (heartbeat, N+1 peers, 15 s poll, fallback
targets, double PBKDF2) are all fixed above. Other candidates (subscription re-scan
every 30 min, notification pruning bounds) already have bounds/idempotency and were
left untouched per the brief's "do not optimise theory".

---

## Verification

- tsc (app) 0 · tsc (convex) 0
- eslint 0 errors · ui-primitives ratchet 2121/2121 held · all five writer guards green
- **new gate green**: `checkConvexFallbacks` wired into `npm run lint` (chain is EIGHT)
- vitest: **386 files / 7,322 passed / 0 failed** (baseline 7,289 → +33: presence
  heartbeat 7, lifecycle 17, guard-chain updates, jurisdiction round-2)
- production build OK
- NOT run: live backend verification — impossible while the deployment is disabled.
  The Convex function changes are merged but UNDEPLOYED by necessity; they ship on the
  first `convex-production-deploy.yml` run after re-enablement.

---

## ADDENDUM (2026-12-21, later round) — fresh probes, banner gating, Phase-5 codes

**Live probes re-run this round (UTC):**

- `gregarious-malamute-537` → still the free-plan disablement message.
- `shiny-echidna-432` (staging) → the SAME disablement message: the limit is
  ACCOUNT-WIDE, not per-deployment. The 14:49 staging deploy that succeeded
  did so minutes before the disablement landed.
- `happy-otter-123` → HTTP 404 (deployment does not exist). The SERVED
  production AND staging bundles bake `happy-otter-123` as `VITE_CONVEX_URL`
  — both frontends are wired to a nonexistent deployment. This is the config
  defect behind the outage banner on every surface; it needs owner action on
  the Vercel/secret env (see `docs/ops/CONVEX_TEMPORARY_SWITCH.md` §1).
- The old-project switch remains BLOCKED on the credential: no Convex token
  for `practicepro-s-projects` exists in the sandbox, repo secrets or
  environment secrets. The exact unblock action (two GitHub secrets) and the
  full switch + return-path runbook are in
  `docs/ops/CONVEX_TEMPORARY_SWITCH.md` — the switch itself was NOT executed,
  per the execution rules on genuine access blockers.

**Owner brief executed this round (Phase 5 + banner trust fix):**

- `src/utils/backendErrors.ts` — centralised sanitisation with diagnostic
  codes `ERR-AUTH-401` / `ERR-NET-001` / `ERR-SVC-503` / `ERR-SYS-500`
  (registry: `docs/ERROR_CODES.md`). 16 unit tests pin classification, the
  no-leak contract (the Convex free-plan text can never reach a user string)
  and enumeration-safe auth copy.
- The sign-in catch previously returned `Login error: <raw Convex message>` —
  while the deployment was disabled that put the billing/plan text on the
  login form. Now sanitised: safe copy + code; raw detail console-only. The
  signup catch's `msg = e.message` fall-through (same leak) closed the same
  way.
- **Connectivity banners are AUTHENTICATED-ONLY** (owner brief: "people who
  just enter the site should not see this"): the offline and
  backend-unreachable banners render via `shouldShowConnectivityBanners` —
  anonymous visitors on the marketing/landing surfaces see NOTHING; signed-in
  users keep the honest banners, now carrying `ERR-NET-001`/`ERR-SVC-503`.
- `version.json` gains `backend` (the deployment name baked at build time) —
  the active backend is identifiable from `/version.json` alone.
- `GlobalErrorBoundary` shows `ERR-SYS-500`.

**Deploy note:** the frontend fixes are merged on main; shipping them to the
public surface requires a promote whose Convex deploy step will fail while the
account is disabled — the fixes go live on the first promote after
re-enablement (or after the owner-approved temporary switch), together with
the undeployed function changes above.

# Release identity — source of truth, fields and verification

> Established 2026-12-25 (release-integrity round). Answers one question
> without hunting: **what exactly is running, from which commit, against
> which backend?**

## 1. The actual state observed on 2026-12-25 (UTC)

| Surface | Observed value | How it was observed |
|---|---|---|
| `main` HEAD | `533abe65` (branch `delivery/android-release-identity` carries this work on top) | `git rev-parse HEAD` / `git fetch` |
| Production frontend | `https://practice-pro-vega.vercel.app` serving `3186dbba`, built 2026-12-24 17:51 UTC, `status: healthy` | live `GET /version.json` |
| Production backend | `grand-starfish-982` — live (`myFunctions:ping` → `{"ok":true}`) | live `POST /api/query` |
| Production frontend bundle | bakes `https://grand-starfish-982.convex.cloud` | served `convexEnv-*.js` asset |
| Staging frontend | `https://staging-practice-pro-vega.vercel.app` serving `3186dbba`, backend `shiny-echidna-432` | live `GET /version.json` |
| Staging backend | `shiny-echidna-432` — **disabled** (free-plan limits) | live `POST /api/query` |
| Old production backend | `gregarious-malamute-537` — **disabled** (free-plan limits) | live `POST /api/query` |
| Android (checked-in manifest) | `v1.0.1208` / versionCode `11208`, release asset `build-1678` | `public/version.json` |
| Android version source | `android/app/version.properties` → `PATCH=1208` | file read |

Production is behind `main` (the remediation commits after `3186dbba` have
not been promoted yet). That is a promotion lag, not a version-metadata
defect: the served manifest correctly names the served commit.

## 2. Root cause of the historical SHA mismatch

The release review recorded three different SHAs in circulation (a worklog
claim, the checked-in `public/version.json`, and `main` HEAD). All three
were true at different times for different artefacts:

1. **`public/version.json` is a build artefact, not source.** It is written
   by `scripts/generate-version-manifest.cjs` during `prebuild`. The APK
   workflow then commits it back to `main` so the web manifest can advertise
   the latest APK. The committed copy therefore describes the *last APK
   build*, not the deployed frontend and not necessarily `main` HEAD.
2. **The APK workflow used to run a bare `npx vite build`.** That skips the
   `prebuild` script, so the APK bundled the stale checked-in manifest. Its
   own identity was wrong even when the app itself worked. The workflow now
   runs `npm run prebuild && npx vite build`.
3. **`backend: "unconfigured"` was a string, not a state.** A build with no
   `VITE_CONVEX_URL` wrote the literal string `unconfigured` with no boolean.
   The manifest now carries `backendConfigured` (boolean) and
   `backendHost`/`backendUrl` (public host only).
4. **Vercel's project environment can differ from the repository.** The
   production project's `VITE_CONVEX_URL` is set in the Vercel dashboard;
   the repository cannot prove it from source. The post-deploy verifier
   reads the *served* manifest instead of trusting the build log.

The fix is not a redeploy to make numbers match. It is (a) a single pure
identity module, (b) a fail-closed build gate, and (c) an independent
post-deploy check of the served artefact.

## 3. Where the identity comes from

`scripts/lib/release-identity.cjs` is the single implementation. It is pure:
no filesystem, no network, no `process.env` reads inside the functions.

| Field | Meaning | Example |
|---|---|---|
| `app` | Application identifier | `practice-pro-suite` |
| `product` | Product surface (`universal`, `admin`) | `universal` |
| `version` | Semantic version (Android `version.properties` when present) | `1.0.1208` |
| `buildNumber` | CI run number, or `local` for a local build | `1678` |
| `releaseId` | Stable composite for logs and support | `practice-pro-suite:universal:1.0.1208+1678` |
| `environment` | `production` / `staging` / `preview` / `apk` / `development` / `test` | `production` |
| `sha` | Full commit SHA baked into the build | `533abe65…` |
| `branch` | Build branch | `main` |
| `builtAt` / `buildTimestamp` | Build time (ISO and Unix ms) | — |
| `status` | **Build-pipeline** status only: `building` / `healthy` / `broken` | `healthy` |
| `statusScope` | Always `build` — prevents reading `status` as backend health | `build` |
| `backend` | Convex deployment name (legacy-compatible string) | `grand-starfish-982` |
| `backendHost` / `backendUrl` | Public client host, never a credential | `https://grand-starfish-982.convex.cloud` |
| `backendConfigured` | Boolean: was a valid backend URL present at build time? | `true` |
| `apk*` | Android update fields preserved across web builds | — |

No field may contain a token, key, password, deploy key or internal endpoint.
The backend value is the same public URL every shipped bundle already
contains.

## 4. Fail-closed build gate

`scripts/assert-release-config.mjs` runs before an APK build:

1. builds the identity from the same `VITE_CONVEX_URL` the build will use;
2. rejects an unconfigured or malformed backend for `production`, `staging`
   and `apk` environments;
3. rejects the known-disabled deployments (`gregarious-malamute-537`,
   `shiny-echidna-432`) for release environments;
4. pings the backend's `myFunctions:ping` and refuses a dead deployment.

Local and test builds may omit the backend; the summary records
`backendConfigured: false` so a skipped check cannot be mistaken for a pass.
`SKIP_BACKEND_PROBE=1` exists for offline local runs only and is printed as
`skipped`, never as `ok`.

```bash
RELEASE_ENV=apk \
VITE_CONVEX_URL=https://grand-starfish-982.convex.cloud \
npm run assert:release
```

## 5. Post-deploy verification

`scripts/verify-release-identity.mjs` reads the **served** manifest and
proves the commit, environment and backend wiring, optionally with a live
backend ping:

```bash
npm run verify:release -- \
  --url https://practice-pro-vega.vercel.app \
  --expect-sha "$(git rev-parse HEAD)" \
  --expect-environment production \
  --probe-backend
```

It fails on: a missing/invalid manifest, a SHA mismatch, an environment
mismatch, `backendConfigured: false`, a known-disabled backend, or a failed
live ping. `status: healthy` is never treated as backend health.

## 6. Workflow wiring

| Workflow | Gate |
|---|---|
| `build-apk.yml` | `assert-release-config.mjs` before the web build; `prebuild` runs so the APK carries its own manifest |
| `build-product-apks.yml` | same gate + `prebuild` |
| `build-admin-apk.yml` | same gate (product `admin`) |
| `production-deploy.yml` | served-manifest verification with expected SHA + production environment + live backend ping |
| `staging-deploy.yml` | served-manifest SHA/environment verification (no live ping while staging is plan-disabled) |

## 7. Known state and remaining owner decisions

- **Production Convex `gregarious-malamute-537` is disabled** for free-plan
  limits. The owner has stated it stays off until 2027. The production
  frontend currently serves `grand-starfish-982` (the continuation
  deployment) and that backend is live.
- **Staging `shiny-echidna-432` is disabled** by the same account limit.
  Staging deploys complete as management operations but cannot serve data.
- **APK backend:** the APK workflows fall back to `grand-starfish-982`
  because the old fallback (`gregarious-malamute-537`) is dead. Override
  with the `VITE_CONVEX_URL` secret when an owner-approved production
  backend returns.
- The checked-in `public/version.json` remains a generated artefact. Do not
  treat it as proof of the deployed state; verify the served URL.

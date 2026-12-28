# Environments — the Convex deployment map

> One page, no hunting: which Convex deployment is which, where its key
> lives, and what is allowed to touch it. Established 2026-11-20 when the
> owner assigned the staging and Aloa X roles
> (**owner instruction: NEVER DELETE THE DEPLOY KEYS**).
>
> **2026-12-22 update:** the old account's deployments (`gregarious-malamute-537`,
> `shiny-echidna-432`) are DISABLED for free-plan limits (owner: "off till 2027").
> Continued development and testing run against `grand-starfish-982`
> (owner-designated "new db for continued testing") — full backend deployed
> there 2026-12-22, env vars migrated, local `.env.local` repointed. On the
> owner's explicit directive ("push to production"), the PRODUCTION FRONTEND
> was cut over to `grand-starfish-982` the same day (build-level
> `VITE_CONVEX_URL` override + fail-closed guard (executed in `vercel-production-deploy.yml` at the time; that workflow was RETIRED 2026-12-22 — the guard now lives in the authoritative `production-deploy.yml`);
> production verified serving `e34395b8` with `backend: grand-starfish-982`).
> See `docs/ops/CONVEX_TEMPORARY_SWITCH.md` for the switch record, the cutover
> record and the return path.

| Role | Deployment | URL | Deploy key lives in | Who deploys |
|---|---|---|---|---|
| **Continuation deployment (local/dev ops)** | `grand-starfish-982` (project `convex-pink-jacket-30ba5`) | https://grand-starfish-982.convex.cloud | build-agent custody store `/home/z/my-project/config/convex-deploy-keys.env` (owner-provided 2026-12-22, outside repo; RE-CREATE from the dashboard if the sandbox was recycled — see the production row for the CI secret) | `npx convex dev --once` with the custody key; local `.env.local` points here |
| **Production backend (authoritative since the 2026-12-22 cutover)** | `grand-starfish-982` (project `convex-pink-jacket-30ba5`) | https://grand-starfish-982.convex.cloud | GitHub secret `CONVEX_CONTINUATION_DEPLOY_KEY` (owner-minted — **add it if absent**) | `production-deploy.yml` on every push to `main` (auto) + dispatch (rollback) |
| **Production frontend** | Vercel project `practice-pro-vega` | https://practice-pro-vega.vercel.app | GitHub secrets `VERCEL_TOKEN`/`VERCEL_ORG_ID`/`VERCEL_PROJECT_ID` | Same `production-deploy.yml` run (bundle guard asserts the grand-starfish-982 wiring) |
| **Production backend — RETIRED** | `gregarious-malamute-537` | https://gregarious-malamute-537.convex.cloud | GitHub secret `CONVEX_DEPLOY_KEY` (legacy name, retained — never delete keys) | **Nothing** — disabled for free-plan limits; owner: off till 2027; NOT a deploy target |
| **Staging** (⚠ DATA-PLANE DISABLED) | `shiny-echidna-432` | https://shiny-echidna-432.convex.cloud | GitHub secret `CONVEX_STAGING_DEPLOY_KEY` (+ `CONVEX_STAGING_URL`) | `staging-deploy.yml` — every push to `main`, auto (deploy completes — management op — but the deployment cannot serve data while the plan disablement stands) |
| **Aloa X** (reserved) | `groovy-mandrill-732` | https://groovy-mandrill-732.convex.cloud | GitHub secret `CONVEX_ALOAX_DEPLOY_KEY` (+ `CONVEX_ALOAX_URL`) | Nothing yet — reserved for the Aloa X supervisor backend (below) |
| **Dev** (local) | `keen-jaguar-204` | https://keen-jaguar-204.convex.cloud | local `.env.local` only (not in CI) | `npx convex dev` from a developer machine |
| **Pink-kite prod (Path B cutover target)** | `curious-warthog-757` (project `convex-pink-kite`, org `practicepro-systems-nigeria-limited`, region eu-west-1) | https://curious-warthog-757.eu-west-1.convex.cloud | build-agent custody store `/home/z/my-project/config/convex-deploy-keys.env` (`CONVEX_DEPLOY_KEY_PINK_KITE_PROD`, owner-provided 2026-12-28; `prod:`-prefixed) | Manual ops rounds until cutover. 2026-12-28: full env set (26/26), new Brevo `breVosend` key live as `PracticePro_Vega_Mailer`, functions deployed at `314b3ff`, REAL signup-verification send verified — see `docs/audits/2026-12-28-pink-kite-brevo-env-and-live-send.md`. The old deployment `grand-starfish-982` stays byte-untouched until cutover |

All five original deployments are in the same Convex account; pink-kite lives in the owner's NEW organisation (`practicepro-systems-nigeria-limited`). The three CI-visible keys are
"dev"-prefixed deploy keys (`dev:<deployment>|<token>`): each can push
functions and set env vars on its own deployment, and nothing else —
they cannot delete deployments or touch each other.

> **Ground truth re-probed 2026-12-22:** `myFunctions:ping` on
> `gregarious-malamute-537` → free-plan disablement error (data plane dead;
> management ops like env list/set and function push still work via deploy
> key — this is how the env vars were exported); on `grand-starfish-982` →
> `{"ok": true}`. The continuation deployment serves normally.
>
> **PRODUCTION-FIRST POLICY (2026-12-22, permanent owner directive):** every
> push to `main` deploys production (quality gate → Convex
> `grand-starfish-982` → Vercel prod → Cloudflare mirror → live
> verification) via `production-deploy.yml`. Staging is a preview surface
> and never gates production. The backend deploy authenticates with the
> GitHub secret `CONVEX_CONTINUATION_DEPLOY_KEY` (owner-minted from the
> `grand-starfish-982` deployment); until that secret exists, the pipeline
> ships frontend + mirror and skips the backend LOUDLY (isolated gap, exact
> restore steps in the run summary).

## Aloa X — what the reserved deployment is for

Aloa X ("in charge of all the other apps and ensures that there are no
problems") currently exists as the **platform watchdog inside the main
backend** (`convex/alox.ts`, cron every 15 min, 11 health checks, founder
push alerts — shipped 2026-11-19, see the worklog). That watchdog must
stay on the production deployment it monitors: it reads production tables
(`error_events`, ingestion runs, financial reports, sessions), so it
cannot live on a separate database.

`groovy-mandrill-732` is reserved for the **standalone Aloa X surface**
when it grows one — the supervisor's own app/data (cross-app dashboards,
alert routing rules, incident history beyond what `alox_alerts` keeps
today). It is intentionally EMPTY right now: no functions deployed, no
env vars set (verified 2026-11-20). When the first Aloa X functions are
written, deploy with:

```bash
CONVEX_DEPLOY_KEY="$(gh secret? no — from the owner/key store)" \
  npx convex deploy
```

i.e. point `CONVEX_DEPLOY_KEY` at the `CONVEX_ALOAX_DEPLOY_KEY` value and
run `npx convex deploy` from the repo root. The secret pair
(`CONVEX_ALOAX_DEPLOY_KEY` / `CONVEX_ALOAX_URL`) is already in GitHub so a
future `aloax-deploy.yml` needs no further setup.

## Key custody rules

1. **Never delete a deploy key.** If a key must be rotated (suspected
   leak), create the replacement FIRST, swap the GitHub secret and the
   build agent's copy (`/home/z/my-project/config/convex-deploy-keys.env`,
   outside the repo), and only then retire the old one.
2. Keys are never committed to this repository (`.gitignore` covers
   `.env*`; the key store lives outside the repo).
3. A key's deployment is its whole world — there is no "master" key in
   CI. Production's key is used ONLY by the two promote workflows.
4. **2026-12-28:** the pink-kite prod key (`prod:curious-warthog-757|…`)
   follows the same custody rules — off-repo store, never echoed, never
   committed. Under deploy-key auth the CLI targets the key's own project
   (`convex-pink-kite`); the stale `project` field in `convex.json` is
   ignored for these ops and must NOT be edited for them.

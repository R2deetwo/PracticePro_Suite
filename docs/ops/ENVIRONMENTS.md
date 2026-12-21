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
> `VITE_CONVEX_URL` override + fail-closed guard in `vercel-production-deploy.yml`;
> production verified serving `e34395b8` with `backend: grand-starfish-982`).
> See `docs/ops/CONVEX_TEMPORARY_SWITCH.md` for the switch record, the cutover
> record and the return path.

| Role | Deployment | URL | Deploy key lives in | Who deploys |
|---|---|---|---|---|
| **Continuation / testing — also serves the production frontend** (cutover 2026-12-22) | `grand-starfish-982` (project `convex-pink-jacket-30ba5`) | https://grand-starfish-982.convex.cloud | build-agent custody store `/home/z/my-project/config/convex-deploy-keys.env` (owner-provided 2026-12-22, outside repo) | `npx convex dev --once` with the custody key; local `.env.local` points here |
| **Production** (⚠ DISABLED — original production DB; the frontend no longer points here) | `gregarious-malamute-537` | https://gregarious-malamute-537.convex.cloud | GitHub secret `CONVEX_DEPLOY_KEY` | `production-deploy.yml` / `convex-production-deploy.yml` (manual promote only) — **disabled for free-plan limits; owner: off till 2027; see `CONVEX_TEMPORARY_SWITCH.md`** |
| **Staging** (⚠ DATA-PLANE DISABLED) | `shiny-echidna-432` | https://shiny-echidna-432.convex.cloud | GitHub secret `CONVEX_STAGING_DEPLOY_KEY` (+ `CONVEX_STAGING_URL`) | `staging-deploy.yml` — every push to `main`, auto (deploy completes — management op — but the deployment cannot serve data while the plan disablement stands) |
| **Aloa X** (reserved) | `groovy-mandrill-732` | https://groovy-mandrill-732.convex.cloud | GitHub secret `CONVEX_ALOAX_DEPLOY_KEY` (+ `CONVEX_ALOAX_URL`) | Nothing yet — reserved for the Aloa X supervisor backend (below) |
| **Dev** (local) | `keen-jaguar-204` | https://keen-jaguar-204.convex.cloud | local `.env.local` only (not in CI) | `npx convex dev` from a developer machine |

All five are in the same Convex account. The three CI-visible keys are
"dev"-prefixed deploy keys (`dev:<deployment>|<token>`): each can push
functions and set env vars on its own deployment, and nothing else —
they cannot delete deployments or touch each other.

> **Ground truth re-probed 2026-12-22:** `myFunctions:ping` on
> `gregarious-malamute-537` → free-plan disablement error (data plane dead;
> management ops like env list/set and function push still work via deploy
> key — this is how the env vars were exported); on `grand-starfish-982` →
> `{"ok": true}`. The continuation deployment serves normally.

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

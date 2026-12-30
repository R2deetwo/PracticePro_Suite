# Environments — PracticePro Deployment Inventory

> Single source of truth for which Convex and Vercel deployments are active, mirror, staging, or retired. Never store actual secret values or deploy keys in this file.

## Active & Retired Deployments

| Role | Target | URL | Deploy Mechanism | Status |
| --- | --- | --- | --- | --- |
| **Production Frontend** | Vercel project `practice-pro-suite` | `https://practice-pro-suite.vercel.app` | **`deploy-production-frontend.yml` (CI writer — the single production writer)** | **Active** |
| **Production Backend** | Convex `curious-warthog-757` (`convex-pink-kite`, `aws-eu-west-1`) | `https://curious-warthog-757.eu-west-1.convex.cloud` | **Same CI writer (Convex push, deploy key `CONVEX_CONTINUATION_DEPLOY_KEY`)** | **Active** |
| **Cloudflare Mirror** | Cloudflare Workers (`practiceprovega`) | `https://practice-pro-vega.woosh-mail.workers.dev` | Out-of-band Cloudflare build (NOT in this repo) | **Availability-only — NOT application failover: its build pins the retired `grand-starfish-982` backend, so it cannot serve current data. Do not direct users to it.** |
| **Local Development** | Developer's own Convex dev deployment | Per-developer `.env.local` (`VITE_CONVEX_URL`) | `npx convex dev` | **Dev only** |
| **Staging** | `staging-practice-pro-vega` / Convex `shiny-echidna-432` | `https://staging-practice-pro-vega.vercel.app` | `staging-deploy.yml` | **Degraded (data-plane disabled on old plan)** |
| **Pre-Cutover Continuation** | Convex `grand-starfish-982` | `https://grand-starfish-982.convex.cloud` | Retired | **Retired (migration source only)** |
| **Legacy Production** | `practice-pro-vega.vercel.app` / Convex `gregarious-malamute-537` | — | Retired | **Retired (402 suspended / disabled)** |
| **Aloa X Reserved** | Convex `groovy-mandrill-732` | `https://groovy-mandrill-732.convex.cloud` | Reserved | **Empty / Reserved** |

## Production Writer (single, authoritative — 2026-12-30)

- **Writer:** `.github/workflows/deploy-production-frontend.yml` ("Deploy to Production (CI writer)"). It gates the commit, pushes the Convex bundle to `curious-warthog-757`, verifies the backend freshness marker from outside, builds the frontend with the Vercel CLI (with the `VITE_CONVEX_URL` sensitive-env override), deploys, and verifies the live release identity.
- **Quality gate:** the same workflow's `quality-gate` job (typecheck + identity audit + unit tests on the gated commit).
- **Verifier:** the workflow's post-deploy steps (live `version.json` must equal `sha|backend|production|healthy`, plus `scripts/verify-release-identity.mjs`), and the `health-watchdog.yml` release-identity check every 15 minutes (frontend sha == backend bundle marker sha).
- **Rollback:** dispatch the CI writer with `sha` = an older main commit.
- **RETIRED:** `production-deploy.yml` is disabled and neutered in-file; the Vercel Git/marketplace integration has created no deployments for this repository since September 2026 and is NOT a writer.
- **Commit-author rule (Vercel Hobby team):** only commits authored by the Vercel team owner (`practiceprosystems@gmail.com`) can deploy. The CI writer fails fast on any other author.

## Key Custody Rules

1. **Never delete deploy keys** without first creating and verifying a replacement.
2. **Never commit secrets** (`.env*`, PATs, `prod:`/`dev:` deploy keys, API keys) to the repository or documentation.
3. **Never point local dev or E2E smoke tests** that create data at `curious-warthog-757`.

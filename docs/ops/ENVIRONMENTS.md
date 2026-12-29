# Environments — PracticePro Deployment Inventory

> Single source of truth for which Convex and Vercel deployments are active, mirror, staging, or retired. Never store actual secret values or deploy keys in this file.

## Active & Retired Deployments

| Role | Target | URL | Deploy Mechanism | Status |
| --- | --- | --- | --- | --- |
| **Production Frontend** | Vercel project `practice-pro-suite` | `https://practice-pro-suite.vercel.app` | `vercel.json` (`npm run build`) | **Active** |
| **Production Backend** | Convex `curious-warthog-757` (`convex-pink-kite`, `aws-eu-west-1`) | `https://curious-warthog-757.eu-west-1.convex.cloud` | `vercel.json` (`npx convex deploy --cmd 'npm run build'`) | **Active** |
| **Cloudflare Mirror** | Cloudflare Workers (`practiceprovega`) | `https://practice-pro-vega.woosh-mail.workers.dev` | Cloudflare Workers build | **Mirror (best-effort)** |
| **Local Development** | Developer's own Convex dev deployment | Per-developer `.env.local` (`VITE_CONVEX_URL`) | `npx convex dev` | **Dev only** |
| **Staging** | `staging-practice-pro-vega` / Convex `shiny-echidna-432` | `https://staging-practice-pro-vega.vercel.app` | `staging-deploy.yml` | **Degraded (data-plane disabled on old plan)** |
| **Pre-Cutover Continuation** | Convex `grand-starfish-982` | `https://grand-starfish-982.convex.cloud` | Retired | **Retired (migration source only)** |
| **Legacy Production** | `practice-pro-vega.vercel.app` / Convex `gregarious-malamute-537` | — | Retired | **Retired (402 suspended / disabled)** |
| **Aloa X Reserved** | Convex `groovy-mandrill-732` | `https://groovy-mandrill-732.convex.cloud` | Reserved | **Empty / Reserved** |

## Key Custody Rules

1. **Never delete deploy keys** without first creating and verifying a replacement.
2. **Never commit secrets** (`.env*`, PATs, `prod:`/`dev:` deploy keys, API keys) to the repository or documentation.
3. **Never point local dev or E2E smoke tests** that create data at `curious-warthog-757`.

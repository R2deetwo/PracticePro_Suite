# PracticePro Suite

**PracticePro Systems Limited is the company; Vega, Atrium, Komplete, and Sentry are its product surfaces.** This monorepo (`PracticePro_Suite`) contains the unified React + Convex platform serving legal practice management, property/estate operations, visitor access control, customer portals, marketing sites, and Android APKs for the Nigerian market.

| Product | Domain | AI Assistant |
| --- | --- | --- |
| **PracticePro Vega** | Legal practice management — matters, Lagos civil procedure, DraftPro AST drafting, retainer billing, trust ledger | ALOA / ALOA X |
| **PracticePro Atrium** | Property & estate operations — rent roll, tenancies, service charges, maintenance, visitor management (Sentry Pass) | ARIA |
| **Komplete** | Unified Vega + Atrium workspace for firms operating both legal and property practices | ALOA + ARIA |
| **Sentry** | Standalone visitor-management & gatehouse product (`sentry.html` / `/visitormanagement`) | — |
| **Hub** (`src/sites/hub/`) | Corporate marketing site | — |

Contributor orientation: [`AGENTS.md`](AGENTS.md) → [`CONTEXT.md`](CONTEXT.md) → [`ARCHITECTURE.md`](ARCHITECTURE.md) → [`RUNBOOK.md`](RUNBOOK.md).

---

## Tech Stack

- **Frontend:** React 18, Vite 8, TypeScript, Tailwind CSS (single SPA with product-scoped entry shells)
- **Backend:** Convex (`convex/` — queries, mutations, actions, HTTP router, scheduled crons)
- **AI:** Google Gemini (`@google/genai`) + deterministic legal/property engines (`src/legal/`, `src/agent-system/`)
- **Mobile:** Capacitor 8 → Android APKs (`android/`)
- **Integrations:** Paystack (payments), Brevo (transactional email), Chakra (WhatsApp), Firebase Cloud Messaging (push)
- **Hosting:**
  - **Production Frontend:** `https://practice-pro-suite.vercel.app` (Vercel project `practice-pro-suite`)
  - **Production Backend:** Convex `curious-warthog-757.eu-west-1.convex.cloud` (pushed by the CI writer on every deploy to main)
  - **Best-Effort Mirror:** Cloudflare Workers (`https://practice-pro-vega.woosh-mail.workers.dev`)

---

## Local Development

### Prerequisites

- Node.js 22+ (`engines.node >= 22` in `package.json`) and npm
- A Convex account for a personal dev deployment
- A Google Gemini API key (optional — non-AI workflows operate independently)

### Setup

```bash
git clone https://github.com/R2deetwo/PracticePro_Suite.git
cd PracticePro_Suite
npm ci
cp .env.example .env.local   # set VITE_CONVEX_URL to your dev Convex deployment
npx convex dev               # starts dev Convex deployment and generates convex/_generated/
npm run dev                  # starts Vite dev server on http://localhost:5173
```

> **Always set `VITE_CONVEX_URL` to a dev Convex deployment locally.** Never run local mutations or test data against production (`curious-warthog-757`).

### Everyday Commands

```bash
npm run dev               # Vite dev server (http://localhost:5173)
npm test                  # Vitest unit & integration suite
npm run lint              # ESLint + UI-primitives / writer-allowlist / Convex fallback guards
npm run build             # Production bundle → dist/ + version.json
npx playwright test       # Public E2E smoke suite (tests/e2e/public-smoke.spec.ts)
```

### CI Quality Gates (Required Before Release)

```bash
npx tsc -p convex --noEmit        # 0 errors required (Convex deploy gate)
npx tsc --noEmit                  # 0 errors required
npm run lint                      # ESLint + static guardrails
python3 scripts/audit-identity.py # No public function may trust caller-supplied identity
node scripts/check-design-tokens.mjs
node scripts/check-dark-contrast.mjs
node scripts/check-docs-consistency.mjs
npx vitest run
```

### Android APKs

```bash
npm run apk:release          # universal user APK
npm run apk:admin:release    # founder/admin APK
npm run apk:vega:release     # product-specific wrappers (:vega, :atrium, :komplete)
```

---

## Build, Release & Deployment

- **Authoritative repository:** `R2deetwo/PracticePro_Suite` — the repository that owns the release, the production writer and the verification chain. A second repository, `practiceprosystems-ubah/PracticePro_Suite`, is connected to the same Vercel project through a Vercel Git/marketplace integration and is a **competing production writer**: on 2026-12-30 14:28 UTC it deployed `f6eb8bc` (1.0.1265) over this repository's `cf044f9` (1.0.1262). Never deploy production from it; see [RUNBOOK.md](RUNBOOK.md) → "Second-Writer Overwrite".
- **Authoritative branch:** `main`.
- **Sole production writer:** `.github/workflows/deploy-production-frontend.yml` — "Deploy to Production (CI writer)". Every push to `main` runs the full quality gate, pushes the Convex backend, builds and deploys the frontend with the Vercel CLI, and verifies the live release. Rollback = dispatch the same workflow with `sha` = an older `main` commit. The writer refuses to run outside `R2deetwo/PracticePro_Suite`, so a copy of it cannot become a second writer.
- **Vercel project:** `practice-pro-suite` → production alias `https://practice-pro-suite.vercel.app`; production backend Convex `curious-warthog-757.eu-west-1.convex.cloud` (project `convex-pink-kite`).
- **Joint build (`vercel.json`):** `node scripts/generate-bundle-sha.cjs && npx convex deploy --cmd 'npm run build'`. The CI writer sets `CONVEX_DEPLOYED_BY_CI=1` so the build-time backend push is skipped — one release, one backend push. Manual Vercel deployments still run the joint build unchanged.
- **Release identity:** every build writes `version.json` (served at `/version.json` with `no-store` caching) and stamps `convex/bundle_sha.ts` (read live via `bundleMeta:getDeployedBundle`).
- **Deployment-source verification:** `health-watchdog.yml` (every 15 minutes) proves the release chain — repository identity, served metadata (app, branch, environment, backend, status, build time), commit membership in this repository, successful-writer provenance, and newest-approved ordering. A foreign sha, a commit absent from this repository, an older release replacing a newer approved deployment, or missing metadata fails the watchdog and names the expected and actual commit identifiers.
- **Quality gates:** the writer runs the release gate (root and Convex typecheck, identity audit, UI-primitives ratchet, unit suite). The standalone `tests.yml` and `e2e-smoke.yml` workflows are disabled at the repository level so they cannot form a second deployment path.
- **Operations & recovery:** see [RUNBOOK.md](RUNBOOK.md) for deployment verification, release-source verification, second-writer detection and recovery.

---

## Documentation Map

- [ARCHITECTURE.md](ARCHITECTURE.md) — System topology, Vega/Atrium boundaries, auth, tenancy, AI/DraftPro, crons, and release architecture.
- [RUNBOOK.md](RUNBOOK.md) — Routine development, production deployment, rollback, incident response, and operational security.
- [docs/ops/ENVIRONMENTS.md](docs/ops/ENVIRONMENTS.md) — Deployment inventory (active production, mirror, staging, retired deployments).

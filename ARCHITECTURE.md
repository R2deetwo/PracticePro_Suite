# ARCHITECTURE — PracticePro Suite (Vega / Atrium / Komplete / Sentry)

**Purpose:** Technical architecture of the running PracticePro system across frontend, Convex backend, AI/ALOA X, DraftPro, and deployment topology.

---

## 1. Application Entry Points

One Vite + React SPA (`src/main.tsx`, `src/App.tsx`) serves multiple product-scoped HTML shells configured in `vercel.json`:

| Entry / Route | Surface | Purpose |
| --- | --- | --- |
| `index.html` (`/`) | Hub + Universal App | Corporate landing + authenticated Vega/Atrium/Komplete workspace |
| `vega.html` (`/vega`) | PracticePro Vega | Legal practice product landing & workspace entry |
| `atrium.html` (`/atrium`) | PracticePro Atrium | Property & estate management product landing & workspace entry |
| `sentry.html` (`/sentry/app`) | Sentry Standalone | Standalone gatehouse / visitor management app |
| `visitormanagement.html` (`/visitormanagement`) | Visitor Management | Public / portal visitor verification surface |

---

## 2. Frontend Structure (`src/`)

- `src/contexts/` — `AuthContext` (session-bearer verification + boot gate), `ProductContext` (Vega / Atrium / Komplete surface switching), `DataContext` / `DataProvider`, `UIContext` (toasts/overlays).
- `src/components/` — Workspace views (`MattersView`, `MatterDetailView`, `DocumentsView`, `MessagesView`, `SettingsView`, `AgentSystemPanel`), `aloa/` (`AloaChat`), `documents/` (`DraftProEditor`), `portals/` (Client/Resident/Gatehouse), `admin/` (Founder console).
- `src/legal/` — Deterministic legal engines (`jurisdictionMatrix.ts`, `limitationEngine.ts`, `cprWindows.ts`, `enforcement.ts`, `complianceGate.ts`, `proceduralBundle.ts`, `bundleWorkflow.ts`), `src/legal/drafting/` (DraftPro AST engine), and `src/legal/lagos/` (Lagos Civil Procedure source registry, rule model, and 6 deterministic engines).
- `src/agent-system/` — Folder taxonomy (`folders.ts`), authority hierarchy (`authority.ts`), knowledge retrieval/sanitisation (`knowledgeContext.ts`), QC profiles (`qcProfiles.ts`), and skill catalogue (`skillCatalogue.ts`).
- `src/utils/` — Court deadline calculator (`courtCalculator.ts`), DOCX export, error recovery, and session invalidation.

---

## 3. VEGA and ATRIUM Application Boundaries

- **Product Switching:** `ProductContext` resolves `vega`, `atrium`, or `komplete` per user/firm without duplicating the codebase.
- **Assistant & Engine Isolation:** `ASSISTANT_ENGINE_ACCESS` in `src/constants/loadPrompts.ts` enforces strict separation:
  - **ALOA (Vega):** Accesses legal engines (`taxEngine.ts`, `affidavits.ts`, `courtRules.ts`, `frep.ts`, `enforcement.ts`, `ethics.ts`, `src/legal/lagos/engines.ts`, `moneyMath.ts`); forbidden from property tax and tenancy notice engines.
  - **ARIA (Atrium):** Accesses property engines (`propertyTax.ts`, `tenancyNoticePeriods.ts`, `moneyMath.ts`); forbidden from litigation/legal engines.

---

## 4. Convex Backend Structure (`convex/`)

- `convex/schema.ts` — Core tables for identity, Vega matters/documents/tasks/billing, Atrium properties/tenancies/wallets/VMS, AI/knowledge (`knowledgeFolders`, `knowledgeItems`, `agentDirectory`, `agentExecutions`), legal KB (`legal_instruments`, `legal_chunks`, `lagos_legal_sources`, `lagos_source_monitor_runs`), and observability (`error_events`, `system_audit_logs`).
- `convex/http.ts` — HTTP endpoints for Paystack webhooks, Chakra WhatsApp webhooks, AI streaming, and health/observability probes.
- `convex/crons.ts` — Scheduled jobs (analytics aggregation, retention purges, overdue service charge checks, wallet auto-deduct, automation engine, deadline scanner, anomaly detector, morning briefing, Lagos legal source weekly watch & monthly reconciliation, hold expiry, stuck packet sweeper).

---

## 5. Authentication, Authorisation & Tenancy Isolation

1. **Session-Bearer Auth:** `verifyLogin` mints an opaque 256-bit session token whose SHA-256 hash is stored in `sessions` (30-day TTL, revocable). Client stores the bearer and sends it on guarded calls.
2. **Server-Side Identity Derivation:** `authHelpers.requireFirmUser` and `callerAuth.resolveCaller` derive `firmId` and user identity exclusively from the verified session token—never from caller-supplied email/firm arguments. Enforced in CI by `scripts/audit-identity.py`.
3. **Global vs Firm Knowledge:** Platform-level legal authorities (`firmId: "system"` or global `lagos_legal_sources`) are read-only to firms and writable only by platform admins (`requireAdmin`). Firm precedents and matter records are strictly `firmId`-scoped.

---

## 6. AI / ALOA X & DraftPro Architecture

- **Deterministic Control Plane First:** Jurisdiction routing, limitation checks, CPR windows, SCPA enforcement chains, frontloading, and Lagos procedural compliance run in pure TypeScript (`src/legal/`, `src/legal/lagos/engines.ts`) with explicit statutory/rule citations—never delegated to LLM arithmetic.
- **DraftPro AST Pipeline (`src/legal/drafting/`):** `blueprint.ts` → `hydrate.ts` → `templates/registry.ts` → `assemble.ts` → `astToHtml.ts`. Templates enforce structural legal requirements; the LLM fills bounded prose slots; `validateProseFill` scrubs unverified citations; firm style preferences cannot override statutory rules.

---

### Offline & Local-First (IndexedDB + PWA shell)

- **Durable local workspace:** `practicepro_local` (IndexedDB, schema version 1, additive version-keyed migrations) holds firm-scoped workspace snapshots, the durable mutation queue, conflict records, offline documents and meta. `DataProvider` renders the durable snapshot immediately on every boot and merges Convex data over it; the boot grace serves the cached user (role demoted) when the server cannot answer, and the product surface gate applies the same offline rules on a "connected but dead" network.
- **PWA shell:** `vite.plugins.ts` emits `dist/precachemanifest.js` (every build asset incl. lazy chunks); `public/sw.js` primes the whole shell at install, serves static assets shell-first, navigations network-first with a cached-shell fallback, and never touches cross-origin traffic or IndexedDB. The APK packages the same `dist/` and registers no worker.
- **Android:** packaged shell, same boot-grace path; no device test has been run (see `docs/offline-architecture.md` → Android APK).
- Full contract, verification commands and the mutation-coverage boundary: `docs/offline-architecture.md`.

## 7. Deployment Topology & Release Architecture

```mermaid
flowchart LR
  GH["GitHub: R2deetwo/PracticePro_Suite (main) — AUTHORITATIVE"] -->|"push to main: THE production writer"| WRITER["deploy-production-frontend.yml (CI writer)"]
  WRITER -->|"Convex push (deploy key)"| CVX["Convex Production: curious-warthog-757 (eu-west-1)"]
  WRITER -->|"Vercel CLI build + deploy"| FE["Production Frontend: https://practice-pro-suite.vercel.app"]
  FE <-->|"HTTPS / WebSocket + bundleMeta:getDeployedBundle"| CVX
  WRITER -.->|"release identity + release SOURCE verify"| WATCH["health-watchdog.yml (every 15 min)"]
  UBAH["practiceprosystems-ubah/PracticePro_Suite (private)"] -.->|"Vercel Git/marketplace integration — COMPETING WRITER, must be disconnected"| FE
  CF["Cloudflare Workers mirror: pins RETIRED backend — availability-only, not failover"]
  GH -.->|"APK builds"| APK["GitHub Releases (Capacitor Android APK)"]
```

> The Vercel Git/marketplace integration is NOT a writer for this repository (it
> has created no deployments here since September 2026). It IS a competing
> writer through the second repository `practiceprosystems-ubah/PracticePro_Suite`,
> whose integration deploys to the same Vercel project `practice-pro-suite` — on
> 2026-12-30 14:28 UTC it replaced this repository's `cf044f9` release with
> `f6eb8bc`. The watchdog's release-source check exists to catch exactly that.

### Deployment Paths Classification

| Path | Role | Status |
| --- | --- | --- |
| **`.github/workflows/deploy-production-frontend.yml` ("CI writer")** | **Authoritative production writer — the ONLY writer** (2026-12-30, per deployment evidence: it runs on every push to main, pushes the Convex bundle, builds and deploys the frontend, verifies release identity) | Active |
| **`practiceprosystems-ubah/PracticePro_Suite` (private) + Vercel Git/marketplace integration** | **Competing production writer** — same Vercel project `practice-pro-suite`; deployed `f6eb8bc` over this repository's `cf044f9` on 2026-12-30 14:28 UTC. Must be disconnected; never a deployment source. | Unauthorized — disable |
| **`health-watchdog.yml` (release-source check)** | Proves the served release is this repository's writer output at the expected revision: repository identity → served metadata → commit membership → successful-writer provenance → newest-approved ordering. Fails closed and names the expected/actual commits. | Active |
| **`.github/workflows/tests.yml` & `e2e-smoke.yml`** | Standalone quality-gate workflows — disabled at the repository level; the release gate runs inside the CI writer | Disabled |
| **Cloudflare Workers (`practice-pro-vega.woosh-mail.workers.dev`)** | Availability-only mirror. Its out-of-band build pins the retired `grand-starfish-982` backend, so it CANNOT serve current data — not application failover | Secondary / Availability-only |
| **Vercel Git / marketplace integration (`vercel.json`)** | NOT a writer for THIS repository — no deployments here since September 2026 (no GitHub webhook). The same integration is a competing writer through `practiceprosystems-ubah/PracticePro_Suite` (row above); any doc claiming it is this repository's writer is superseded. | Inactive here / unauthorized via the other repo |
| **`practice-pro-vega.vercel.app` & `gregarious-malamute-537`** | Pre-cutover frontend & Convex deployment | Retired |
| **`grand-starfish-982`** | Pre-cutover continuation deployment | Retired / Migration source |
| **`shiny-echidna-432` (`staging-deploy.yml`)** | Staging deployment | Degraded (data-plane disabled on free plan) |
| **`feature/atrium-shortlet-stage1`** | Shortlet stage 1 implementation | Unmerged feature branch (gated behind commercial/legal approvals G1–G6) |

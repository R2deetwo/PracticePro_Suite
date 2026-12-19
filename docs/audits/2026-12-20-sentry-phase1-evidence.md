# Sentry Standalone Productisation — Phase 1 Evidence Report (STOP gate)

**Date:** 2026-12-20 · **Status:** Phase 1 complete per the founder sign-off (S-DEC-1: *"APPROVED FOR PHASE 1 (STOP AFTER PHASE 1 EVIDENCE REPORT)"*). **Phase 2 does not start until the founder reviews this evidence.**

**Scope executed** (exactly the four S-DEC-1 items — standalone identity/vocabulary, signup/onboarding, admin extraction, Sentry brand record/assets): commit **`3e1a70bd`** on top of Skills Upgrade Phase 3 **`ce95803b`**, based on the pushed audit baseline **`7cadea33`**. Baseline lineage: `origin/main` fast-forwarded `10ca0f4d → 7cadea33` before any Phase 1 work began (the rebase touched nothing Sentry-related).

**Acceptance criterion** (audit §14-PH1): *a new customer completes organisation + facility creation without an Atrium workspace or Atrium surfaces.* The journey now is: hub "Get Started" → chooser **Sentry · Security & Access** card → Gatehouse-themed signup ("Create your Sentry organisation") → email verification → **SentryOnboarding** (organisation via the shared `createFirm`, product `sentry`, Core + 30-day trial) → **facility** via the real `createSentryEstate` → **`/sentry/admin`** (standalone admin, no workspace shell). The generic Vega/Atrium wizard and every Atrium surface are skipped, not hidden.

---

## 1. What shipped (commit `3e1a70bd`, 24 files)

| Item | Where |
|---|---|
| `sentry` product value end-to-end; both `sentry→atrium` aliases removed | `src/utils/entitlements.ts`, `src/contexts/ProductContext.tsx` (legacy `sentry` rows stay property-capable via `isPropertyFirm`/`hasPropertyFeatures` ∋ sentry; never legal-capable) |
| Server vocabulary | `convex/myFunctions.ts`: signup normalization ∋ `sentry`, `createFirm` validator `v.literal("sentry")`, mismatch-guard naming, verification-email Gatehouse identity |
| Standalone entitlement (S-DEC-4) | `createFirm('sentry')` inserts `vmsEnabled: true` + `subscriptionAddons.vms` = the exact 30-day trial blob `startVmsAddonTrial` writes (`source: 'standalone-signup'`). `assertVmsEntitlementCore` **untouched** — expiry rides the existing `VMS_TRIAL_EXPIRED` machinery. `fixProductMode` valid targets **no longer contain 'sentry'** (the only user-reachable product setter can no longer mint the standalone entitlement). Stored caps + WhatsApp depth follow the property table (estates are `properties` rows). No schema change. |
| Signup UI | Hub chooser third card (`Signup.tsx`); auth theme `'sentry'` with `orgNoun: 'organisation'` (`authTheme.tsx`); `useSignupOpener` productTheme mapping; LockScreen / PwaInstallPrompt name Sentry |
| Journey | NEW `src/components/sentry/SentryOnboarding.tsx`; App.tsx routes firm-less sentry-product users to it (shares the wizard-in-progress guard), completes to `/sentry/admin` |
| Admin extraction | NEW `src/components/sentry/SentryAdminSurface.tsx` at `/sentry/admin` — Gatehouse chrome + org name + the four REUSED panels (`SentryCsoPanel`, `GatehouseAccountsPanel`, `StaffPassesPanel`, `SentryReportsPanel`) behind the exported `VmsAccessGate` (reuse, not copy). Firm-only route — absent from BOTH `publicPaths` lists |
| Brand record/assets | `PRODUCT_BRANDS.sentry`; `SentryMark` mirrors `public/brand/sentry/favicon.svg` hex-for-hex; assets generated from ONE 48-unit geometry by `scripts/generate-sentry-brand-assets.py`; `/visitormanagement` shell regenerated via `scripts/generate-product-pages.cjs` — **copy byte-unchanged** (QR-claim defect remains the Phase 4 fix per the sign-off guardrail); `useSiteChrome` passthrough retired |

**Deliberately NOT done in Phase 1** (rulings honoured): no published prices or `SENTRY_TIERS` (S-DEC-2, Phase 3), no amount-vs-plan validation scope (S-DEC-6, Phase 3 gate), no NDPA claims (S-DEC-7), no landing redesign or copy fixes (Phase 4), no annual/discount claims (S-DEC-5), no offline changes (S-DEC-8), legacy webhook paths untouched (S-DEC-6).

---

## 2. Exact commands and outputs

All commands run from the repo root at HEAD `3e1a70bd` (2026-12-20, sandbox).

| Gate (Atrium regression set) | Command | Result |
|---|---|---|
| Types (app) | `npx tsc --noEmit` | **exit 0** (no output) |
| Types (backend) | `npx tsc --noEmit -p convex` | **exit 0** (no output) |
| Lint (all 17 touched files) | `npx eslint <files>` | **exit 0** (no output) |
| Unit/component suite | `npx vitest run` | **359 files passed · 1 skipped · 6,896 passed / 1 skipped / 0 failed** (baseline 6,870 + 26 new pins; every pre-existing test still green) |
| Agent-system unit gate | `npm run test:agent-system` | **109 pass / 0 fail** (unchanged) |
| Agent-system static gate | `npm run check:agent-system` | **75 passed, 0 failed — Agent system check passed** |
| Skill eval harness | `npm run eval:skills` | **passed** (8/8 specs; DEF-004 the only open deferral) |
| Design tokens | `node scripts/check-design-tokens.mjs` | **green** — gray=0 slate=13258 zinc=9638 dim=395 roundedXl=74/74 textPx=72/72 zIndex=0 animatePulse=85 |
| Writer allowlists (×5) | `checkApplicationWriters / checkCourtOrderWriters / checkFeeWriters / checkPartiesWriters / checkMatterVisibilityAllowlist` | **all green** (sole-writer guards + 21 registered matter readers) |
| Production build | `npm run build` | **success** — `✓ built in 31.00s`, cache-bust + version.json marked healthy (build artifact `public/version.json` restored; the deploy pipeline owns that file) |

New/updated test pins (26 total): `tests/preview/sentryStandaloneRender.test.tsx` (5 — both new surfaces render with the REAL `VmsAccessGate`; panels stubbed at the composition boundary), `tests/unit/sentryProductisation.test.ts` (16 — vocabulary end-to-end, trial-blob shapes, the shut `fixProductMode` door, untouched VMS gates, route guards, panel reuse, brand-record asset paths + hex parity), plus evolved pins in `signupProduct.test.ts`, `entitlements.test.ts`, `vegaSignupFlow.test.ts`.

## 3. Git state at STOP

- Commits this round: **`ce95803b`** (skills Phase 3 — trigger upgrades G18/G19/G20 + structural N13 boundary + document_qa evals) and **`3e1a70bd`** (Sentry Phase 1).
- Pushed to `origin/main` immediately after the evidence commit (see §4); working tree **clean** at push time (`git status --porcelain` empty apart from the pipeline-owned `public/version.json`, which was restored before commit).
- No credentials stored anywhere in the repo; the session PAT was used transiently for `git push` only and should be revoked/rotated by the owner.

## 4. Pushed state (post-evidence addendum)

`git push origin HEAD:main` after fetch + rebase onto the incoming CI version commits (twice interrupted by `[skip ci]` version bumps — content-neutral, zero overlap with the round's files; each replay is the same tree):

- `origin/main` carries, in order: `7cadea33` (Phase 0 audit) ← **`ce95803b`** (skills Phase 3) ← **`3e1a70bd`** (Sentry Phase 1) ← **this evidence report** (its own commit hash is intentionally not self-cited — amending to cite it would change it).
- Post-push `git status`: `## main...origin/main` — **in sync, clean tree** (`git log origin/main..HEAD` empty).
- GitHub Dependabot's standing 10 alerts (1 critical, 1 high) remain open on the default branch — a separate remediation round, unchanged by this one.

## 5. What the founder should review at this STOP

1. **The journey** — signup chooser → Gatehouse signup → organisation → facility → `/sentry/admin` (acceptance criterion).
2. **The entitlement stance** — 30-day trial active at creation via the EXISTING add-on machinery; no gate code touched; the `fixProductMode` door shut. Is this the right Phase 1 posture before the Phase 3 plan layer (S-ARCH-2/3) replaces it?
3. **The Gatehouse identity** — mark, favicon, OG card, auth theme, admin chrome.
4. **Admin extraction boundary** — `/sentry/admin` renders the four workspace panels outside the Atrium shell; server enforcement unchanged (every panel mutation still gated by `assertVmsEntitlementCore`).
5. **Phase 2 scope** (functional completion: standalone host directory, admin-authored authorisation + walk-in flow, gates-as-objects, component tests for touched UIs) — starts only on your word.

**STOP — Phase 2 awaits founder approval of this evidence.**

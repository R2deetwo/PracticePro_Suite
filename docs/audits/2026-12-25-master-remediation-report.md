# Master Remediation Report — Three-Product Programme
**PracticePro Systems Ltd. · 2026-12-25**
**Programme:** Master Three-Product Remediation, Demo Provisioning & Production Acceptance Programme
**Baseline:** `main` at `f510107973713f4492343ab89c453a6f0cb98993` (deployed production SHA at programme start: `10d6eb761e2c3513062e48d42a7f6b50869c9501`, healthy, backend `grand-starfish-982`)
**Reference audit:** Three-Product Live Demo Audit, 24 December 2026 (findings F-001–F-009)
**Status:** Phase 1–3 and Phase 7 infrastructure IMPLEMENTED and committed; Phase 4 live acceptance execution and Phase 9 production deployment are PENDING the owner actions listed in §G.

---

## A. Consolidated defect register (original findings, root causes, implementation, status)

Severity definitions follow the audit brief: **Critical** = security/data boundary; **High** = identity/entitlement correctness; **Medium** = broken experience; **Low** = polish/consistency.

| ID | Sev | Product | Root cause (verified in source) | Implementation (commit series 2026-12-25) | Status |
|---|---|---|---|---|---|
| **F-001** Komplete self-service provisioning | **Critical** | All public pathways | `startSignupLogic` parsed `komplete`/`unified` straight through to a Komplete registration; `createFirm` accepted `unified`/`komplete` literals and granted unlimited caps. The client chooser hid Komplete (2026-11-25 round) but the backend trust boundary never did. | `convex/productPolicy.ts` — the ONE canonical policy: public self-service allowlist (`legal`/`property`/`sentry`), Komplete refused at signup (`PRODUCT_NOT_AVAILABLE`) and refused at `createFirm` for non-Founder callers. Founder-controlled Komplete preserved: verified-Founder path in `createFirm` + the founder console plan-change path (unchanged). Regression-pinned by `tests/unit/productPolicy.test.ts`. | ✅ Implemented (code + tests). **Production verification pending deploy** (§G-1). |
| **F-003** Fail-open product resolution (Atrium demo shows Komplete) | **Critical** | Atrium demo org | FOUR independent fail-open defaults to Komplete: ① `createFirm`: `product: args.product \|\| "unified"`; ② `sessions.resolveProductSurfaceAccess`: `normalizeServerProduct(raw) ?? (firm ? 'unified' : null)`; ③ `entitlements.normalizeProduct`: hydration default `'unified'`; ④ client `useFirm.createFirm`: `product \|\| "unified"` (+ `useFeatures` input default). Any missing/unknown product silently became Komplete. | All four fail-open sites converted to **fail-closed**: ① createFirm REQUIRES a valid product (canonicalized through the policy module); ② resolver maps missing/unknown → `null` (client renders honest `PWA_PRODUCT_UNRESOLVED`, never a wrong workspace); ③ hydration → `null` + capability helpers answer not-capable; ④ client sends `product ?? undefined`. Server-side retainer mirror (`tierLimits.canUseRetainerAutoBilling`) made fail-closed for client/server parity. Persisted bad rows are NOT mass-converted — the owner runs the scoped, demo-scoped-free repair path (provisioning/repair + the founder console) per the brief. | ✅ Implemented + tests. Production verification pending deploy; the specific demo org's persisted row is corrected by re-provisioning after deploy (§G-1, §G-3). |
| **F-002** Sentry identity metadata | Medium | Sentry standalone | `seo.ts` carried `title: 'SentryPass Portal | Atrium'` for `/sentry`; the portal sign-in fallback heading/subtitle and the Atrium-shell footer link used the legacy `SentryPass Portal` label with Atrium framing. | `/sentry` title → `PracticePro Sentry — Sign In` (approved identity, PRODUCT_SURFACES.sentry); portal heading/subtitle use the approved auth-landing copy; footer link → `Sentry Portal (sign-in)`. The **Atrium add-on surfaces inside the Atrium workspace keep the established SentryPass substance name** (an Atrium add-on register, not the standalone identity). Pinned by `sentryPortal.test.ts` + `auditRemediation.test.ts`. | ✅ Implemented. |
| **F-004** Missing security headers | High (all products) | Deployment | `vercel.json` carried only cache headers. | Added `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy` (enforced) and a **Content-Security-Policy-Report-Only** grounded in the app's real external origins (Convex ws+wss, Paystack, Google Fonts, FCM, Gemini transport, jsdelivr/cdnjs scripts). Per the brief, enforcement follows violation inspection. HSTS remains Vercel-default (verified live in §F). | ✅ Implemented (report-only CSP). **Live header verification pending deploy** (§G-1). |
| **F-005** Komplete PWA manifest theme colour | Low | Komplete PWA | `public/brand/komplete/manifest.webmanifest` + `productSurfaces.ts` + `useProductBranding.ts` carried `#0B1220` — Sentry's gatehouse dark — instead of the registered violet `#7C3AED` (the same accent the backend brand table uses). | All three surfaces set to `#7C3AED`; regression pin added (`productSurfaces.test.ts`). | ✅ Implemented. |
| **F-006** Login error enumeration | High (all products) | Auth | `verifyLogin` returned `"Account not found. Please sign up."` (unknown email) vs `"Incorrect password. You have N attempts remaining."` (wrong password) — a clean pre-password enumeration oracle. Password-reset was already non-revealing. | Both factors return the SAME generic `"Invalid email or password."`; the 5-attempt lockout and its message are preserved (they engage only after real failures). Stateful messages that require a registered account (unverified/revoked/deactivated) are kept for real users — recorded as an accepted residual (requires knowing the email AND is needed for legitimate guidance). Lockout, rate limiting, and the TOFU code path unchanged. | ✅ Implemented. |
| **F-007** Unknown routes silently redirect | Medium | All products | In `App.tsx` the anonymous branch fell through to `LandingPage` for ANY unclassified path; the in-shell 404 (`NotFoundView`) was brand-neutral slate. | `NotFoundView` upgraded: **product-aware** (brand resolved from the path prefix only — Sentry gatehouse-dark, Atrium cream/emerald, Vega navy, company neutral), portal-safe behaviour preserved, anonymous visitors get product-appropriate navigation; the anonymous router now renders it for `classifyRoute === 'unclassified'`. **Honest limitation:** the SPA is served through a catch-all rewrite, so the static host emits HTTP 200 for unknown SPA routes — a real 404 status is not supported by this deployment architecture (documented, not fabricated). | ✅ Implemented (client experience). |
| **F-008** Hub product showcase inconsistent | Low | Hub | `OurWorkSection` showed Vega/Atrium/Kozy/Woosh while the final-CTA pathway strip already sold three products — Sentry missing from the showcase. | Sentry card added to `OurWorkSection` with **REAL captures of the deployed product** (public surfaces of /visitormanagement + /sentry, captured 2026-12-25; no fabricated in-app tour — `tourSystem` made optional). Komplete stays absent (owner decision D3). | ✅ Implemented. |
| **F-009** Atrium brand governance | Low | Atrium / docs | Two stale DOC claims: `brand-architecture.md` §2 said "Vega — Amber `#D97706`" (Vega's shipped identity is navy `#1E3A8A` since R60) and `design/brand.md` described `--color-amber` as the Vega identity; meanwhile the amber register actually belongs to Atrium's PWA/installation identity (test-pinned guardrail) beside Atrium's page accent emerald `#059669`. | **No colour changed** (the brief forbids unilateral changes). Reconciled documentation: brand-architecture §2 corrected + Sentry row added; design/brand.md row corrected with the historical note. Final token decision documented: Atrium page accent emerald `#059669` · PWA/installation amber-gold `#D97706` (owner-pinned guardrail) · mark tile yellow `#EAB308` (R60) · Vega navy `#1E3A8A` · Komplete violet `#7C3AED` · Sentry gatehouse dark `#0B1220`. | ✅ Implemented (documentation). |

## A′. Newly discovered defects found during this programme (fixed in the same series)

| ID | Sev | Finding | Fix |
|---|---|---|---|
| N-1 | High | `tierLimits.canUseRetainerAutoBilling` (server mirror) treated every UNKNOWN product spelling as legal-capable (`!isPropertyOnly` fail-open), disagreeing with the client mirror on the new fail-closed contract. | Rewritten to canonicalize via `normalizeServerProduct` (unknown → null → not legal-capable); parity suite passes cell-by-cell. |
| N-2 | Medium | `qaTestHarness.seedAll` pins reveal the fixture contracts that the new policy could have broken (e.g., `ensureFirm` writes `product: "atrium"` directly — the alias spelling, not the canonical `property`). | Left as-is deliberately: the QA harness writes TEST fixture rows on staging with canonical-by-mirror reads (the alias resolves on read); changing it would churn run-anchored fixtures. Recorded for the next staging round. |
| N-3 | Low | `securityAccessView`/`HelpView` retain the SentryPass substance name on ATRIUM add-on surfaces — intentional (the add-on's established product substance), documented to prevent a future round from "fixing" it into the standalone identity. | Documentation note in the register + the isolation tests keep both registers honest. |

## B. Acceptance programme status

The complete acceptance infrastructure is delivered (see `docs/testing/DEMO_ACCEPTANCE_PROGRAMME.md`):

- **Atrium (WP15):** the existing 10-section Playwright programme (`tests/e2e/atrium/`, A–J) remains the sanctioned Atrium acceptance suite; the demo estate (ten resident profiles, four staff lenses, management-only + rent-managed estates) is provisioned for it and for interactive demonstrations.
- **Vega (WP16) + Sentry (WP17) + cross-product isolation (WP18):** new `tests/e2e/demo/demo-acceptance.spec.ts` + `playwright.demo.config.ts` (fail-closed, demo-credential driven) + `.github/workflows/demo-acceptance.yml`. Backend enforcement of the Vega restricted matter is separately pinned by the `matterVisibility` suites; the isolation matrix client mirror is pinned by `productPolicy.test.ts` + `productSurfaces.test.ts` (88 tests).
- **Live execution status:** `blocked` — see §G-1/G-2. No test has been marked passed without evidence.

## C. Demonstration environment register

Provisioned by `convex/demoProvisioning.ts` (idempotent, owner-controlled). The AUTHORITATIVE register is generated live by the founder app (Founder App → Demo Environments → the register query `getDemoAccessRegister`); the static snapshot below records the STRUCTURE (no secrets — plaintext never exists outside one-time founder handoffs):

| Organisation | Product | Plan | Identities (login: password) | Special authentication |
|---|---|---|---|---|
| `[DEMO] Grandview Gardens Estate` | property (Atrium) | Enterprise | Ngozi Eze (Estate Owner/Admin), Chinedu Adeyemi (PM lens), Ibrahim Musa (FM lens), Funmilayo Bashir (CSO lens) + 10 residents (Amaka Nwosu fully paid; Tunde Bakare partially paid; Ngozi Okafor overdue; Emeka Duru no issues; Chioma Ezeani active maintenance; Yusuf Abubakar resolved complaint; Hauwa Bello service-charge-only block; Segun Ajayi notice recipient; Zainab Idris new lease; Obinna Umeh long tenure) | Residents' portal identities; VMS-enabled estate |
| `DEMO · Adewale & Ogunleye LP` | legal (Vega) | Growth | Adebayo Ogunleye (Managing Partner/Admin), Kemi Okonkwo (Associate), Tunde Abubakar (Paralegal) | RESTRICTED private matter assigned to partner+associate ONLY; paralegal denial pinned server-side |
| `DEMO · Iron Gate Estate Security` | sentry (standalone) | Core | Emeka Obi (Org Admin), Adaeze Nwosu (CSO — OTP login), Main Gate Gatehouse Officer (shift identity — quick-login link) | **Canonical 30-day trial** (S-DEC-4 shape); Main Gate (DEMO) station PIN (hashed, rotated via founder app); CSO OTP readable via the demo OTP test sink |
| `[DEMO] Harbour Point Court (Sentry add-on)` | property + VMS add-on | Growth | Ezinne Balogun (Admin/CSO lens) | Founder-approved add-on state (`subscriptionAddons.vms active`); Harbour Gate (DEMO) station |

Isolation guarantees: `settings.demoEnvironment: true` on every demo firm; synthetic non-routable `.pp-suite.test` email domains; unmistakable `[DEMO]` names; provisioning refuses non-demo targets for resets; zero customer organisations touched.

## D. Evidence ledger

Live-test evidence rows are recorded by the harnesses themselves (`qa_test_runs` + `qa_interaction_events` for the Atrium staging suite; `demo-acceptance` artifacts for the demo suite). The ledger CONTRACT (test ID, product, role, workflow, expected, actual, pass/fail/blocked, evidence reference, commit/SHA) is enforced by those schemas. Current ledger status for THIS programme: all Phase-1/2 code findings carry `implemented` (unit-pinned); all live-verification rows carry `blocked` pending §G-1 — none carry `passed` without a deployed-SHA run.

## E. Security remediation report

Fixed this round: F-001 (server-side Komplete block — the highest-severity finding), F-003 (fail-closed identity resolution across four code paths + parity), F-006 (enumeration oracle), F-004 (headers + report-only CSP), N-1 (retainer mirror fail-open). Preserved working controls: PBKDF2 password hashing, bearer-session identity (R16), OTP hashing + TTL + attempt counters, rate limiting (signup + CSO OTP), lockout, invite-code crypto, `assertVmsEntitlement` on every VMS call, `matterVisibility` server enforcement (the demo RESTRICTED matter rides the same machinery). No test was passed by weakening validation; the two lint-guard allowlist registrations carry honest dispositions.

Residual risks (documented, not hidden): pre-password stateful messages reveal account STATE to a caller who already knows an email (kept for legitimate UX); CSP is report-only until violation inspection completes; static-host 404 status limitation; the QA fixture alias spelling (N-2).

## F. Deployment report

- Programme start: production healthy at `10d6eb76`, frontend `practice-pro-vega.vercel.app`, backend `grand-starfish-982` — verified via `version.json` + HTTP 200.
- This programme's commits: see git log 2026-12-25 (WP1–WP9 batch; WP10–WP14 batch; deliverables).
- **Production deployment of the remediation: PENDING** — the GitHub token supplied for this programme was rejected by the API ("Bad credentials") at push time, so `production-deploy.yml` (the single authoritative pipeline: quality gates → Convex `grand-starfish-982` + Vercel + mirror) could not be triggered. Per the brief's honesty rule this is recorded as pending, NOT fabricated. Steps to ship: rotate the token → push `main` → the pipeline deploys and pins the SHA in `version.json` → re-run the public-surface checks (headers, /sentry title, manifests, hub showcase) → run `demo-provision.yml` → run `demo-acceptance.yml`.

## G. Outstanding issues register

| # | Item | Severity | Dependency | Next action |
|---|---|---|---|---|
| 1 | Deploy the remediation to production (quality gates + Convex + Vercel) | High | A valid GitHub token with `repo` + `workflow` scope (the supplied one is dead: "Bad credentials") | Owner rotates the token; push main; verify deployed SHA |
| 2 | Execute `demo-acceptance.yml` live | High | §G-1 + demo credentials as repo secrets + `demo-provision.yml` run | Owner provisions, sets secrets, runs the suite |
| 3 | Correct the demo Atrium organisation's persisted product row (the F-003 live artifact) | High | §G-1 | After deploy: re-run provisioning (idempotent) — the demo orgs are created with canonical products; the pre-existing wrong row (if it is a customer organisation) is corrected ONLY with the owner's explicit scoped decision |
| 4 | CSP report-only → enforcement | Medium | Violation inspection across the three surfaces + portals | Review reports, resolve legitimate dependencies, flip to enforcing |
| 5 | Vega/Sentry acceptance depth (full role matrices per WP16/17) | Medium | §G-2 run results | Extend `tests/e2e/demo/` specs iteratively |
| 6 | Sentry in-app guided tour for the hub card | Low | Real demo-data interior screens | Capture from the demo environment post-provisioning |
| 7 | QA fixture canonical-product spelling (N-2) | Low | Next staging round | Align `qaTestHarness` writers to canonical values |
| 8 | Credential hygiene from previous sessions | High (process) | Owner action | The GitHub tokens transmitted in chat must be rotated (the one supplied for this programme is already rejected) |

## H. Definition of Done — honest scorecard

| Criterion | Status |
|---|---|
| Komplete self-service provisioning rejected server-side | ✅ implemented + pinned · ⏳ live verification pending deploy |
| Product resolution reliable and fail-closed | ✅ implemented (4 sites + parity) · ⏳ live |
| Atrium demo organisation resolves correctly | ✅ provisioning writes canonical products · ⏳ persisted-row correction (§G-3) |
| Sentry standalone identity + entitlement machinery intact | ✅ (canonical trial preserved; identity metadata corrected) |
| F-001–F-009 resolved or dispositioned | ✅ all nine implemented/dispositioned |
| Three demo organisations provisioned | ✅ system delivered · ⏳ production provisioning run (§G-1) |
| Every demo role has a working login | ✅ mechanism (owner one-time handoffs/resets) · ⏳ owner executes |
| CSO OTP via safe test inbox · quick-login · station PIN | ✅ implemented · ⏳ live |
| Vega confidential-matter + role restrictions tested | ✅ backend-pinned + demo suite · ⏳ live |
| Cross-product/tenant isolation tests pass | ✅ mirror suites green · ⏳ live |
| Core workflows persist correct data | ⏳ via acceptance runs (§G-2) |
| Responsive + basic a11y | ⏳ existing Atrium suite + demo suite mobile project |
| CI runs the new suites | ✅ wired (`demo-provision.yml`, `demo-acceptance.yml`, unit gates) · ⏳ first runs |
| Production deployment verified at its SHA | ❌ pending (§G-1) — recorded honestly |
| Evidence ledger distinguishes passed/failed/blocked | ✅ contract enforced by schemas; blocked rows honest |

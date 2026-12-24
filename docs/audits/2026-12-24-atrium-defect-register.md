# Atrium E2E Programme — Defect Register (2026-12-24)

**Deliverable for:** the owner defect-register requirement (programme brief §2.2 + §6 "智能修复失败").
**Discipline applied:** every failure from the four staging rounds (r4→r7) classified as REAL PRODUCT DEFECT (fixed in the product layer) / TEST-ASSUMPTION DEFECT (fixed only because the test violated a documented contract) / ENVIRONMENT ISSUE / OWNER-GATED. No assertion was weakened to go green; negative-authorization tests were preserved and extended.

---

## A. Product defects found by the programme and FIXED

### D7 — cross-firm maintenance assignment accepted at the backend (REAL, security)
- **Found:** programme defect-surfacing round (asserted-intended before first staging run); exercised for real in r4–r7.
- **Product fix (commit `e887db77`, `convex/portals.ts`):** shared `assertValidAssignee()` — the assignee must resolve to a real users row, must be a STAFF identity (portal Tenant/Client accounts rejected), and must belong to the RECORD's firm (not merely the caller's primary firm; joined-firm callers cannot pull an assignee from their other firm). Applied to `updateMaintenanceTicketStatus`, `updateClientServiceRequestStatus` AND `assignTicketToTeamMember` (the old check compared against the CALLER's firm and silently passed unresolvable ids). Cross-firm attempts are recorded as `securityEvents`.
- **Regression coverage:** D7/D7b/D7c in `D-fm-lens.spec.ts` — valid same-firm assignment succeeds; cross-firm and portal-account assignments rejected; assignment recorded in ticket history. **r7: PASS.**

### D9 — tickets could be resolved with no resolution note at the backend (REAL, data integrity)
- **Product fix (commit `e887db77`, `convex/portals.ts`):** `assertResolutionNotePresent()` enforced server-side on BOTH `updateMaintenanceTicketStatus` and `updateClientServiceRequestStatus` for `resolved`/`closed`; the note persists and renders in ticket history. The staff UIs already required the note — the backend previously accepted bare transitions.
- **Regression coverage:** D9 in `D-fm-lens.spec.ts` — bare `resolved` rejected with a structured, actionable error; resolved-with-note succeeds and the note is visible in the history. **r7: PASS.**

### F3/D8 — estate directory denied to unit-level residents of the SAME estate (REAL, access correctness)
- **Product fix (commit `e887db77`, `convex/portals.ts` `getResidentEstateDirectory`):** residency now matches ANY of the product's three residency representations, scoped to the requested property: (a) property-level tenant id/`rentalDetails.tenantEmail` (legacy), (b) embedded unit rows naming the caller (`units[].currentTenantId`/`tenantEmail`), (c) an ACTIVE tenancy row for this caller on this property (`tenancies.tenantUserId`/`tenantEmail`). Ended tenancies grant nothing; other estates and other firms match nothing.
- **Regression coverage:** F-suite — same-property different-unit resident reads the directory; different-property resident denied; expired/ended residency denied; cross-estate denied; unpublished gatehouse contact absent; no notes/KYC leakage. **r7: PASS.**

### C11-flash — management-only residents were offered a transient "Pay Rent" affordance during hydration (REAL, fail-closed correctness)
- **Found:** r4 — C11 read the dashboard body BEFORE `getTenantInfo` resolved; `primaryRentCollectionMode` was undefined and both DashboardTab gates default-opened ("unknown ⇒ show rent UI"). Backend ground truth was correct (probe: estate A2 returns `Management Only (No Rent)`).
- **Product fix (commit `a0f54f41`, `src/components/tenant/TenantPortal/DashboardTab.tsx` + `PaymentsTab.tsx`):** while `tenantInfo` is undefined the rent-collection state is UNKNOWN ⇒ treat as management-only. A rent-managed resident sees the affordances moments later; a management-only resident NEVER sees a false offer.
- **Regression coverage:** C11 waits for the runId-stamped estate address (rendered ONLY once tenantInfo has loaded) and then asserts `pay rent` is absent for A2 and present for A1. **r7: PASS.**

### Broken storage-backed downloads (REAL, found by code audit during the programme)
- `getSecureFileLink` returned a RELATIVE `/api/file/<token>` — the SPA's vercel.json catch-all served index.html instead of the file. **Fixed (commit `e887db77`):** absolute URL from the Convex runtime `CONVEX_SITE_URL`; and the `/api/file/:token` route was a dead literal (Convex httpRouter has no `:param` segments) — replaced with a `pathPrefix` route that extracts the token in the handler.

### D10 — signup rate limiting was vacuous on the signup action (REAL, security; found by the CI execution round)
- **Found:** first-ever CI dispatch of `atrium-e2e.yml` (run `atrium-20261224-ci2`, 2026-12-24) logged `[startSignup] Rate limit check failed (non-blocking): TypeError: cannot read property 'query' of undefined` on the real `startSignup` chain. `startRegistration` is an **action** — `ctx.db` is undefined there, so the direct `checkRateLimit(ctx, …)` call threw on EVERY request and the existing catch silently allowed it: the documented 5-attempts-per-email cap never ran. The previous authors had documented the ctx.db limitation in a comment and chose to swallow it instead of using the purpose-built helper that already existed.
- **Product fix:** the action now rate-limits through `internal.securityHelpers.consumeRateLimit` (the internalMutation written for exactly this), preserving the documented cap and the `RATE_LIMITED` contract; the fail-open catch remains (an infrastructure outage must still not block user acquisition) — but the check itself now actually executes.
- **Regression coverage:** `tests/unit/signupRateLimitAction.test.ts` (3 assertions: consumeRateLimit wiring, cap + RATE_LIMITED contract, fail-open catch preserved). Limiter semantics already covered by the roundQASecurity simulation.

## B. Test-assumption defects fixed (tests corrected to the documented contract — never weakened to pass)

| # | Test defect | Documented contract it violated | Fix |
|---|---|---|---|
| T1 | A4 expected the UI logout to revoke a DIFFERENT session (the fixture token minted by `verifyLogin`) | R13 `AuthContext.logout`: the UI revokes THE session the browser presents; wholesale revocation is the separate `revokeAllUserSessions` mutation | A4 now reads the browser's own bearer, proves it resolves BEFORE logout, then proves it stops resolving AFTER logout server-side |
| T2 | C5/C6, D1/D3, E1/E2, J1, A12 deep-linked via `/?view=…` | UIContext derives the view from `location.pathname` — a `?view=` query param has never been a routing contract (r4's J1 crawled the dashboard four times under four labels) | all navigation moved to PATH routes (`/operations`, `/properties`, `/residents`, `/`); J1 records the honest route per inventory |
| T3 | Cadence tests assumed the Inspections pane survived `page.reload()` | the Command Centre's work-area selection is component state, not part of the URL | each reload re-enters the Inspections pane before asserting checkbox state |
| T4 | `logoutIfPossible` probed `isVisible()` at 0 ms and silently skipped logout while the portal was hydrating; `portalLogin` treated ANY active session as "already authenticated" — so H1's R2 isolation leg actually read R1's session (shared-context identity masquerade) | the portal exposes `Sign out` in the header; a shared browser context must never be mistaken for a different resident's session | `logoutIfPossible` WAITS for the affordance (staff `User menu` / portal `Sign out`) and FAILS LOUD when absent; `portalLogin` verifies the stored portal-session identity matches the requested email and signs out first on mismatch |
| T5 | A4/C11 used `page.waitForFunction(() => !bearerPresentInBrowser())` — a module identifier does not exist inside the browser predicate (ReferenceError) | Playwright evaluates the predicate source in the page | self-contained browser-side predicate (`bearerAbsentInBrowser`) passed directly |
| T6 | `finalize-atrium-run.mjs` counted `test.fixme` specs as PASSED (`ok`-before-`skipped` ternary) | owner contract: unexecuted cases are never counted as passes | skipped check first; r6 re-finalized honestly to 68/0/7 |
| T7 | The runner passed `--reporter=list,json`, REPLACING the config's reporter list — the bare json reporter printed to stdout and `run.json` never existed (why r3/r4 finalize had nothing to parse) | the config owns the evidence contract (list + html + json→`test-results/atrium/run.json`) | runner no longer overrides reporters |
| T8 | `roundQAEstateOps.test.ts` closed tickets WITHOUT a note (pre-D9 contract); caught by the merge-tree full vitest run (the previous session's gate list — convex tsc/root tsc/lint/build, no vitest — could not) | D9: the SERVER rejects bare resolved/closed transitions | both lifecycle tests now assert the NEGATIVE (bare close rejected, ticket untouched) AND the compliant close-with-note path — strengthened, not weakened. Commit `27661a71` |

## C. Environment / infrastructure issues (fixed in the harness, product untouched)

- **Seed login contract:** seeded accounts need `tokenIdentifier` = LOWERCASED email (the product's own login resolver) — without it every seeded account failed login on the first staging run. Also `emailVerified`→`isVerified` column correction. (Commit `e887db77`.)
- **QA harness routes:** `:param` route shapes never matched on Convex httpRouter → flat routes (`/qa/runs/finalize` with runId in the body, `/qa/run?runId=`) + `pathPrefix` file route; finalize/export/QaClient normalize `.convex.cloud`↔`.convex.site`.
- **Harness reseed clears lockout state** (`lockedUntil`/`failedLoginAttempts`) so I12's bounded burn can never poison a rerun. (Commit `a0f54f41`.)
- **Schema drift on production (NO data loss, recorded for the record):** `grand-starfish-982` carried `procedural_bundles` / `procedural_bundle_documents` indexes from an OUT-OF-REPO deploy (the names appear nowhere in this repository's git history). The programme's production backend deploy reconciled the schema to the committed tree; the four orphaned indexes were dropped, the tables themselves survive and are EMPTY (probe: `take(2)` → `[]` on both). The committed Vega bundle feature is frontend-only (`src/legal/proceduralBundle.ts` + registry) and never used those tables.

## D. Owner-gated (not defects — decisions; full detail in the execution report §4)

`C-NEEDS-DECISION` (PM/FM/CSO server-side RBAC) · `D12` (inspections persistence NOT_IMPLEMENTED) · `D13` (vendor handoff) · `G-REPORT` (vendor portal scope — brief §4.G report) · `I10` (server-side upload MIME/size enforcement — sharpened with code evidence: none exists today; 10MB cap is client UX only).

## E. Production deployment state of these fixes

- **2026-12-24 UPDATE — the normal pipeline took over.** The push blocker (missing `GITHUB_PAT`) was cleared; commit `27661a71` (merge of origin/main + the CI-workflow amendment + the T8 test fix) is PUSHED and the `production-deploy.yml` pipeline ran GREEN on it: Convex production backend (`grand-starfish-982`) deploy ✓, Vercel frontend deploy ✓, Cloudflare mirror ✓, backend `myFunctions:ping` probe ✓, "frontend serves the deployed commit" assertion ✓. `version.json` on the live production frontend reports sha `27661a71` + `backend: grand-starfish-982`. Every `/qa/*` route refuses on production (no `QA_SEED_KEY` there) — the staging-only harness boundary holds on the pipeline-deployed tree. The D7/D9/F3/C11 fixes and the D10 fix (which landed in the same push window, see the commit history) are now live on production VIA THE NORMAL PIPELINE, not the continuity path.
- (Historical, superseded:) the continuity-path deploy had put the merged defect-fix tree on `grand-starfish-982` before the push existed; the pipeline deploy at `27661a71` supersedes it and reconciles the schema to the committed tree.

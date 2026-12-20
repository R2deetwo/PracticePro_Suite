# Sentry Standalone Productisation — Phase 2 Evidence Report (STOP gate)

**Date:** 2026-12-20 · **Status:** Phase 2 (functional completion) complete. **Phase 3 does not start until the founder reviews this evidence.**

**Scope executed** (audit §14-PH2): standalone host/resident/authorised-person directory, admin-authored visitor authorisation + walk-in gate flow, gates as first-class objects (S-DEC-3 station-count semantics), component tests for touched UIs.

**Acceptance criterion** (audit §14-PH2): *a new standalone customer completes a real visitor journey end-to-end (authorise → verify → record).* The path now is: `/sentry/admin` → "Hosts — residents & authorised persons" (`SentryHostDirectoryPanel` → `listSentryHosts` / `upsertSentryHost` / `setSentryHostStatus`) → "Visitor authorisation & walk-ins" (`SentryVisitorAuthorisationPanel` → `issueVisitorPass`; estate walk-in policy via `setSentryWalkInPolicy`) → gate operator walk-in (`SentryWalkInPanel` on `/sentry` or `/gatehouse`, station session only → `recordWalkInVisitor`) → the UNCHANGED state machine `verifyToken` → `checkInVisitor` → `checkOutVisitor` → `getGatehouseLogs`. `SentryVerifier` auto-verifies the freshly minted walk-in code via `prefillCode`.

---

## 1. What shipped

| Item | Where |
|---|---|
| Standalone host directory | NEW `convex/sentryDirectory.ts` — `listSentryHosts` (firm-scoped, status + q filters), `upsertSentryHost` (create/update/exists, roster import counts), `setSentryHostStatus` (activate/reactivate), pure helpers `directoryStatusOf` / `filterDirectoryRows`; decoupled from `TenantPortal`/Atrium, reusing the tenancy roster (`ROSTER_SOURCE`). UI: NEW `SentryHostDirectoryPanel.tsx`, mounted on `/sentry/admin`. |
| Admin-authored authorisation + walk-in | `convex/visitorManagement.ts`: `issueVisitorPass` (admin path; H-1 estate binding, active-host + suspended-unit guards, phone validation, mint throttle) and `recordWalkInVisitor` (station/portal session only; never anonymous; `WALK_IN_DISABLED` when the estate policy is off) — both feed the ONE shared mint (`mintVisitorPass`, module-private) and the existing verify/record path. `getEstateWalkInPolicy`, `listEstateHostsForGate`, `walkInAllowed`, `WALK_IN_WINDOW_HOURS = 4`. `convex/sentryPortal.ts`: `setSentryWalkInPolicy`. `convex/schema.ts`: `sentry_estate_settings.walkInPolicy`; `visitor_tokens.passCategory` ∋ `'walk_in'`. UI: `SentryVisitorAuthorisationPanel`, `SentryWalkInPanel`, `SentryPassCard`; `GatekeeperInterface` gained the walk-in recorder; `SentryPortal`/`SentryVerifier` hand off `prefillCode`. |
| Gates as objects (S-DEC-3) | No new table: a `gatehouse_accounts` row **is** the gate/access point. `convex/tierLimits.ts`: `SENTRY_LIMITS` + `sentryCapacityForPlan` + `SENTRY_ADDON_UNIT_CAP`. `convex/capacity.ts`: `assertCreationAllowed(ctx, firmId, table, data, additional = 1)` now branches to `assertSentryCreationAllowed` for `firms.product === 'sentry'` with codes **ESTATES** (`createSentryEstate`), **GATES** (counts ACTIVE stations on `provisionGatehouseAccount` / `provisionGatehouseStationViaWoosh`; a revoked station frees the slot), **STAFF_ACCOUNTS** (non-portal users), **UNITS** (active roster tenancies; `additional` = NEW rows on import/quick-add/upsert). Creation-only — existing records untouched; Atrium/Vega/Komplete branches unchanged. |
| Component tests for touched UIs | NEW `tests/preview/sentryPhase2Render.test.tsx` (21 component tests over the four panels with `useMutation` mocked at the composition boundary) + `tests/unit/sentryPhase2{Directory,VisitorFlow,Capacity}.test.ts` (32 + 23 + 22). `sentryStandaloneRender.test.tsx` extended for the new admin surface. |
| Defects fixed in review | (1) `additional = 0` (a pure roster re-import) was rounded up to 1 and refused at the UNITS cap — `0` now gates nothing; (2) phone search now strips non-digits on both sides. |

**Deliberately NOT done** (phase rulings honoured): no published prices/tiers (S-DEC-2, Phase 3), no amount-vs-plan validation (S-DEC-6, Phase 3 gate), no NDPA claims (S-DEC-7), no landing redesign or copy fixes (Phase 4), no annual/discount claims (S-DEC-5), no offline sync-back (S-DEC-8), legacy webhook fallbacks untouched (S-DEC-6).

---

## 2. Exact commands and outputs (all at the final working tree, 2026-12-20)

| Gate | Command | Result |
|---|---|---|
| Types (app) | `npx tsc --noEmit` | **exit 0** (no output) |
| Types (backend) | `npx tsc --noEmit -p convex` | **exit 0** (no output) |
| Lint (every changed file) | `npx eslint <all changed .ts/.tsx>` | **exit 0** — 0 errors, 1 warning (the generated `api.d.ts` ignore pattern) |
| Full unit/component suite | `npx vitest run` | **364 files passed · 1 skipped — 7,006 passed / 1 skipped / 0 failed** (92.17 s) |
| Agent-system unit gate | `npm run test:agent-system` | **109 pass / 0 fail** |
| Agent-system static gate | `npm run check:agent-system` | **75 passed, 0 failed — Agent system check passed** |
| Design tokens | `node scripts/check-design-tokens.mjs` | **green** — gray=0 slate=13315 zinc=9648 dim=395 · roundedXl 74/74 · textPx 72/72 · zIndex=0 · animatePulse 85/88 |
| UI-primitive ratchet | `node scripts/check-ui-primitives.mjs` (inside `npm run lint`) | **Ratchet held — total=2121 (baseline 2121)** |
| Writer allowlists | `npm run lint` | **all green** — matterVisibility 21 readers registered (9 enforced); proceedings/courtOrder/application/fee/parties guards green |
| Production build | `npm run build` | **success** — `✓ built in 28.99s` (cache-bust + `version.json` healthy) |

Sentry-specific suites: `npx vitest run tests/unit/sentryProductisation.test.ts tests/unit/sentryPhase2*.test.ts tests/preview/sentry*.test.tsx` → **6 files, 125 tests passed**; the related Sentry battery (onboarding/roundSentry/portal/standalone/access*/externalSync/gatehouseAccounts/staffPasses/capacityGate/capacityTruthFixes/vms*/roundASecurity) → **33 files, 746 passed**.

---

## 3. Git state at STOP

- Commit(s) this round are recorded in the worklog; the report cites the pushed state below rather than self-citing its own hash.
- `public/version.json` and `public/sitemap.xml` were restored after the build (pipeline-owned).
- No credentials stored anywhere in the repo.

## 4. What the founder should review

1. **The visitor journey** — admin pre-authorisation and walk-in both land in the existing verify → check-in → check-out machinery (no forked pass pipeline).
2. **Gates-as-objects semantics** — station-count model with backend capacity codes ESTATES/GATES/STAFF_ACCOUNTS/UNITS; nothing published as pricing.
3. **Host directory** — standalone CRUD/import/status/search without the Atrium tenant portal.
4. **Phase 3 scope** (S-ARCH-2/3/4/6, trial lifecycle, entitlement precedence) — starts only on your word.

**STOP — Phase 3 awaits founder approval of this evidence.**

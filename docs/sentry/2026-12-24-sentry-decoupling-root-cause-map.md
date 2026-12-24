# Sentry product decoupling — root-cause map (Phase 1)

Date: 2026-12-24 · Base commit: `26aab786` (origin/main, build-1670, v1.0.1200)
Assignment: "SENTRY PRODUCT DECOUPLING & ACTION CENTRE DELIVERY" (owner brief pasted 2026-12-24)
Evidence: live code at `26aab786`, production https://practice-pro-vega.vercel.app (version.json sha `26aab786…`, healthy), the owner's three screenshots (404 at `/visitormanagement?app=vega` inside the VEGA OS shell; VEGA home with legal-practice onboarding; app launcher without Sentry).

## The user journey that produced the screenshots

1. An authenticated firm user (Gregory Estate admin) opens `/visitormanagement?app=vega`.
2. Vercel rewrites `/visitormanagement` → `/visitormanagement.html` — which is the SPA `index.html` with Sentry head metadata (`scripts/generate-product-pages.cjs`). The SPA boots.
3. `App.tsx` → `renderAppContent()`: the user is authenticated and NOT a portal user, and **no intercept exists for `/visitormanagement`** for authenticated users. The Task-15 redirect (`landingRoutes = ['/vega', '/atrium', '/komplet']`, App.tsx ~1625) covers only those three marketing routes.
4. The render falls through to the workspace shell (`MainContent` → `renderView()`).
5. `UIContext.tsx` `view` memo (~817): `view = pathParts[0] = 'visitormanagement'` — not a workspace view; no mapping.
6. `renderView()` switch: no case matches → `default: return <NotFoundView />` — the "Page Not Found / Go to Dashboard" screen **inside the VEGA OS shell**, with the legal-practice Getting Started checklist around it. Exactly the owner's screenshot.
7. The `?app=vega` on the URL comes from App.tsx TASK 16 (~1827): for **every** authenticated user on **every** path it appends `?app=<workspace-product>` via `history.replaceState`. Once the 404 state rendered, the URL was rewritten to `/visitormanagement?app=vega` — a bookmark or the browser's restore then re-enters this exact broken state. The tab title picked up Sentry branding from the static HTML head before the SPA replaced it.

## Root-cause map (defect → file → mechanism → fix)

| # | Defect | Location | Mechanism | Fix |
|---|--------|----------|-----------|-----|
| RC-1 | Authenticated users at `/visitormanagement` get NotFoundView inside the VEGA shell | `src/components/App.tsx` `renderAppContent` (no intercept) + `src/contexts/UIContext.tsx` view memo + `renderView()` default | `/visitormanagement` is a public marketing route for anonymous users only; authenticated users fall through to the workspace view resolver where it is an unknown view | Intercept in `renderAppContent`: authenticated **firm** users resolve INTO Sentry — redirect to `/sentry/admin` (replace, stale params dropped). Portal users and anonymous visitors keep the marketing page. Shared pure helper `src/utils/sentryEntry.ts` so both call sites use ONE mechanism |
| RC-2 | Sentry surfaces inherit `?app=vega` (workspace product param) | `src/components/App.tsx` TASK 16 effect (~1827) | Runs for every authenticated user on every path; appends the workspace product verdict to the URL — including `/sentry/admin` and `/visitormanagement` | Sentry-owned routes (`/sentry`, `/sentry/*`, `/visitormanagement`) are excluded: no workspace param is written; a stale `?app=` is stripped instead |
| RC-3 | Wrong tab title on `/sentry/admin` ("Vega — Sentry \| PracticePro") | TASK 16 effect + `SentryAdminSurface.tsx` | SentryAdminSurface never sets `document.title`, so the workspace title logic brands the Sentry console with the firm's workspace product | SentryAdminSurface owns its title (same restore-on-unmount pattern as `SentryPortal.tsx`, `PRODUCT_SURFACES.sentry.displayName`) |
| RC-4 | Launcher does not display Sentry | `src/workspace/appRegistry.ts` + `src/components/App.tsx` | **Already fixed on origin/main** by the parallel 2026-12-24 round: a `sentry` launcher card (href handoff `/sentry/admin`, locked funnel `securityAccess`, hidden on pure Vega + unresolved verdict, entitlement = the same verdict SentryAdminGate enforces) with `tests/unit/sentryLauncherCard.test.ts` | Do NOT duplicate. Verify present in the deployed bundle; keep tests green |
| RC-5 | No incident capability (brief Phase 5F) | `convex/` (no incident module), `SentryAdminSurface.tsx` (group deliberately absent — nothing was faked) | Incidents simply did not exist | New `sentry_incidents` table + `convex/sentryIncidents.ts` (create by firm user or gatehouse operator; investigate/escalate/resolve/reopen + assignment Admin-only server-side; audit history) + `SentryIncidentsPanel` in the admin surface Operations group |
| RC-6 | Deep-link `/sentry/admin` while signed out loses Sentry context (lands on marketing, then dashboard) | `src/utils/emailActions.ts` allowlist + App.tsx pending-redirect flow | `/sentry/admin` is not a safe pending-redirect target, so the post-login handoff can never deliver it | Add exact `/sentry/admin` to `SAFE_ACTION_REDIRECTS` (no query params accepted — a stale `?app=vega` is still rejected) |

## What already works (verified — do not duplicate)

- `/visitormanagement` **anonymous**: 200, serves "Sentry — Visitor Management & Access Control" (static product shell + SPA LandingPage `initialProduct='sentry'`).
- `/sentry`: the CSO/gatehouse portal (own sign-in, own identity, untouched by this round).
- `/sentry/admin`: the standalone Sentry admin (gatehouse chrome, no workspace nav) behind `SentryAdminGate`/`VmsAccessGate`; sections Live Operations / authorisation & walk-ins / gatehouse stations / hosts / staff passes / reports / facilities / plans / usage / privacy.
- Backend: `issueVisitorPass`, `recordWalkInVisitor`, `verifyToken`, `checkInVisitor`, `checkOutVisitor`, `revokeVisitorToken`, `getGatehouseLogs`, `recordDeniedEntry`, `searchExpectedVisitors`, `getSentryDailyReport/OnSite/Historical/SecurityReport`, `issueStaffPass`, `getStaffAttendance` — all entitlement-gated (`assertVmsEntitlement`), session-proven (`requireFirmUser` / `requireGatehouseOperator`), tenant-isolated, audit-logged.
- Launcher card (RC-4) landed on origin/main and is live in build-1670.

## Boundary rules honoured

- Sentry is standalone; Atrium integration remains the `securityAccess` workspace area for entitled property firms — no new coupling.
- No Sentry↔VEGA integration: the launcher card stays hidden on pure Vega workspaces; the entry redirect targets Sentry, never the VEGA home.
- No invented hardware/cameras/CCTV; incidents are human-created operational records only.
- No second product-resolution mechanism: one shared helper feeds both the render intercept and the URL-identity effect.

# Sentry — Discoverability Increment 2 (the launcher card, owner-authorized)

**Date:** 2026-12-24 · **Programme:** the owner's Sentry programme brief (standing reference:
`docs/sentry/2026-12-24-sentry-product-strategy-brief.md`). This round executes the
**discoverability wiring the owner explicitly authorized** ("please proceed with it" in reply
to "a launcher card on entitled workspaces … say the word and I'll wire it as the next
increment"). Software-only per the standing instruction — no HW work of any kind.
Base: `8673cf28` = `2cd1366a` (increment 1) rebased over `f2df0c98` (an unrelated VEGA
procedural-bundle commit that landed meanwhile; no conflicts, no VEGA behaviour touched).

## Why this increment exists

Increment 1 shipped and was verified live (deploy sha `48bd5641`, built 06:58 UTC, the
served `SentryAdminSurface` chunk carries the new Action Centre code) — but the owner
opened the app they use daily and asked "how come sentry still looks like this". The
honest answer was: the work lives on `/sentry/admin` behind an entitlement gate, and the
Modern launcher had **no Sentry entry point at all** — Sentry was unreachable from the
primary navigation of the very workspace it is entitled to serve. This round fixes exactly
that, without touching the boundary.

## What shipped (this round)

1. **`sentry` is a first-class launcher app** (`src/workspace/appRegistry.ts`):
   `label "Sentry"`, description "Gatehouse, visitor passes and security operations",
   ShieldCheck glyph (the same glyph the Sentry surfaces already wear), searchable by
   sentry/gatehouse/security/visitor/passes/access. It sits in the operations group before
   Archive. **Navigation metadata only** — no routes, no APIs, no workflows, no data
   models, no dependencies were added.
2. **Open path = external surface handoff.** The app carries `href: '/sentry/admin'` and
   NO `view`; `handleOpenApp` (ModernWorkspaceShell) does `window.location.assign` —
   a full handoff to the standalone console, whose `SentryAdminGate` re-asserts admission
   server-side. A viewless app can never become a workspace tab (`buildTabDescriptor`
   returns null for it — pinned by test).
3. **Locked path = the honest funnel.** Non-entitled firms see the card LOCKED (the
   classic lock affordance) and clicking it navigates to the in-workspace
   `SecurityAccessView` via the new `lockedView` field — the surface that states the true
   add-on status itself (request/trial), NOT the generic upgrade-plan modal, which would
   have been the wrong message (the vms capability is an add-on trial, not a plan tier).
4. **The visibility rules mirror SentryAdminGate exactly — nothing is decided client-side:**
   the card inputs come from the authoritative `resolveProductSurfaceAccess` verdict via
   the existing `useProductSurfaceAccess` hook, computed in App.tsx and passed into
   `resolveWorkspaceApps` as `firmProduct` + `sentryEntitled`. Rules:
   - verdict **unresolved** (pending / legacy / bearer-less) → card **hidden** — never shown
     half-decided, never granted on a guess;
   - firm product **`vega`** → card **hidden** — the owner's non-negotiable
     no-Sentry↔VEGA boundary holds AT THE LETTER (the card is navigation metadata, but
     the boundary is honoured, not argued with);
   - **entitled** (`product === 'sentry'` OR `verdict.sentry.entitled`) → card open;
   - otherwise (atrium/unified/sentry-product firms without the entitlement) → card
     visible-locked, funnel to SecurityAccessView.
5. **Offline-continuity fix the wiring exposed:** the verdict hook's localStorage cache was
   a SINGLE slot (`practicepro_surface_verdict`) shared by every attempted surface, while
   its read path was already surface-filtered and its docs claimed surface scoping. A
   shell-level `sentry` resolution would have constantly evicted the workspace surface's
   cached verdict and degraded offline boot. The cache key is now surface-scoped
   (`practicepro_surface_verdict_<surface>`) and `clearCachedSurfaceVerdict` clears every
   slot. Old-format entries are simply ignored (key rename) — no migration needed.
6. **Tests (append-only; no pin weakened or removed):**
   - NEW `tests/unit/sentryLauncherCard.test.ts` — 9 assertions: registry integrity (one
     entry, href/lockedView/no view, keywords), viewless ⇒ no tab, unresolved ⇒ hidden,
     Vega ⇒ hidden **even when entitled**, atrium ⇒ locked without / open with the
     entitlement, sentry-product ⇒ open, unified ⇒ locked, and neighbouring apps
     (archive) untouched with the same inputs.
   - `tests/unit/appRegistry.test.ts` — the two "full entitlements ⇒ every app except
     shortlet" count pins now resolve a resolved+entitled verdict (a Komplete firm with
     full entitlements sees the card too) and additionally pin that an UNRESOLVED verdict
     keeps the card out. The pins' intent is intact; coverage grew.
   - `tests/preview/modernWorkspaceRender.test.tsx` — the real AppLauncher renders the
     card "Sentry — upgrade required" when locked, "Open Sentry" when entitled, and
     nothing on pure Vega or unresolved verdicts.

## Gates run (all green, this working tree)

- `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit` — **0 errors**
- `npx tsc -p convex --noEmit` — **0 errors** (no convex files touched)
- `npx vitest run` — **443 files / 8,348 tests passed** (1 skipped by design)
- `npm run lint` (eslint + ui-primitives ratchet + writer guards) — **exit 0**, ratchet
  baseline unchanged (2081)
- `npm run build` (production) — **exit 0**

## Deployment

Committed as `8673cf28` and pushed to `main`; the standing production-first policy
(`production-deploy.yml`) picks it up automatically (quality gate → Convex
`grand-starfish-982` → Vercel prod → Cloudflare mirror → live verification). Live
verification is recorded in the delivery reply; the deployment was queued behind the
in-flight `f2df0c98` production run at push time.

## Explicitly NOT done here (honest ledger)

- **No dedicated standalone Sentry deployment yet** — the `VITE_SENTRY_STANDALONE=1`
  build (`/` routing to the gatehouse portal) still is not wired to any Vercel project;
  production serves the default build, so the card hands off to `/sentry/admin` rather
  than to a dedicated Sentry domain. Wiring that needs a second Vercel project + env —
  a separate infra decision for the owner.
- **No hardware work of any kind** (standing owner instruction). Part C of the brief
  stays design-stage.
- **No VEGA business surface touched** — the boundary holds; the launcher card is
  navigation metadata gated by the same verdict, and pure Vega never sees it.
- The deeper locked-card funnel (deep-linking Settings → Subscription → Add-ons to start
  the vms trial directly from the card) is future polish; SecurityAccessView already
  states the true status and offers the request/trial paths.
- **Part D §4 (gatehouse-terminal UX), Part E (footfall/occupancy rollups), Part F
  (mustering), Part G (NDPA intake)** — next SW-only increments, in that order.

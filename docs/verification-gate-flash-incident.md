# ROOT-CAUSE REPORT — the repeated "Verifying your workspace…" flash

**Incident:** the workspace repeatedly flashes to a full-screen branded
loading screen ("Verifying your workspace…"), reproducible from multiple
interactions — long-pressing the header theme control, opening DraftPro,
clicking an already-open DraftPro tab, ordinary Home⇄module navigation.
Sometimes the application "returns to the home page" afterwards.

**Status:** root cause CONFIRMED from source + dependency source (Convex
client), fix implemented, regression-pinned. Branch:
`fix/verification-gate-flash`.

---

## 1. Which component renders the repeated screen?

`GateHoldState` inside `src/components/ProductSurfaceGate.tsx` (the
`aria-label="Verifying your workspace"` div). It is rendered when
`useProductSurfaceAccess()` (src/hooks/useProductSurfaceAccess.ts)
returns `{ state: 'pending' }` — which happens whenever the Convex
subscription to `api.sessions.resolveProductSurfaceAccess` has no local
result (`access === undefined`).

## 2. What event puts it into pending — and why REPEATEDLY?

**The confirmed primary root cause is a gate-lifecycle defect, not an
auth/session defect.**

Chain of facts, each verified in source:

1. **The dashboard lives at `/`.** `src/contexts/UIContext.tsx`
   (`navigateTo`, ~line 958): `if (newView === 'dashboard') path = '/'`,
   and the reverse mapping (`~line 823`):
   `if (location.pathname === '/') mappedView = 'dashboard'`.
2. **`classifyRoute('/')` is `'public-marketing'`**
   (`src/config/productSurfaces.ts`, ~line 322), and
   `routeClassBehindWorkspaceGate('public-marketing')` is `false`.
3. **The old wiring gated by route class** (App.tsx, final return):
   `{routeBehindGate ? gatedWorkspace : <MainContent/>}`. Because of 1+2,
   a signed-in user at the dashboard rendered the shell UNGATED, and every
   dashboard⇄module navigation flipped `routeBehindGate`
   false↔true.
4. **Flipping that flag unmounted/remounted the gate AND the whole
   `MainContent` subtree** (two different React tree positions). Every
   "Home" click, every module click afterwards, the theme long-press
   (which is a `navigateTo('settings')` — `src/components/Header.tsx`
   ~line 354), and opening/re-activating a DraftPro tab (Modern workspace
   tab activation = `navigateTo(tab.view)` — `ModernWorkspaceShell.tsx`
   `activateTab`/`navigateToTab`) crossed the boundary.
5. **A gate remount re-subscribes the verdict query from scratch.**
   Verified in the installed Convex client (convex 1.51.2,
   `esm/browser/sync/local_state.js` → `removeSubscriber`): when the last
   subscriber unsubscribes, the query is deleted from the client's local
   set (`querySet.delete(queryToken)`); a later remount finds
   `localQueryResult() === undefined` until the server answers. The hook's
   localStorage verdict cache is deliberately NOT read while online ("the
   live server verdict always wins"), so nothing shortens this window.
6. **During that round trip the hook returns `pending`** → the workspace
   (with DraftPro, tabs, scroll state) is replaced by `GateHoldState`.
   Slow networks push past `VERDICT_PENDING_GRACE_MS` (8s) into the
   `unavailable` screen whose primary action is `window.location.reload()`
   — a reboot that lands on `/` (the home page), matching the "eventually
   returns to the home page" report.

**Answer to the report's question 3:** the gate REMOUNTED (and its query
re-created); the bearer did not change.

## 3. Findings matrix (required format)

| # | Question | Finding | Evidence (file → function) | Status |
|---|----------|---------|---------------------------|--------|
| 1 | Renderer of the screen | `GateHoldState` via `ProductSurfaceGate` `pending` branch | ProductSurfaceGate.tsx:71-75,197-202 | **Confirmed** |
| 2 | Pending trigger | `useQuery` re-subscribe with no local cache after gate remount | useProductSurfaceAccess.ts:142-145; convex local_state.removeSubscriber | **Confirmed** |
| 3 | Gate remount vs query pending | BOTH — remount per dashboard⇄module toggle; pending until server answers | App.tsx old wiring (`routeBehindGate ?…`); UIContext dashboard⇄`/` mapping; classifyRoute('/') | **Confirmed (primary root cause)** |
| 4 | Bearer token stability | Stable: React state seeded once from storage; changed only by login/logout/impersonation/adopt | AuthContext.tsx:181-188, 413-431 | **Confirmed — ruled out** |
| 5 | Active surface change | Surface prop can flip (`/` has no route signal) but did NOT re-subscribe the query (surface is not a query arg); contributed zero flashing once the gate stayed mounted | useProductSurfaceAccess.ts:142-145; pwaInstall.resolvePwaSurfaceLive | **Confirmed — ruled out as cause** |
| 6 | DraftPro parent lifecycle | DraftPro open/tab-activate is a plain `navigateTo('editor')`; it flashed only when it crossed `/` (leaving Home) — same shared cause | ModernWorkspaceShell.activateTab→navigateToTab; tabNavigation.openDraftProNewTab (Modern: no window.open) | **Confirmed (downstream of #3)** |
| 7 | VEGA/Atrium/Komplete interference | None in the flash. The resolver order (marker→persisted→route→cached→neutral) is stable per window. Side-finding: `/` was UNGATED (incl. Komplete start_url `/?shell=komplete`) — closed by the fix | productSurfaces.ts classifyRoute; App.tsx old wiring | **Ruled out as cause; bypass CONFIRMED & closed** |
| 8 | Convex auth re-establish | `setAuth`/`clearAuth` are never called; single module-level client | main.tsx:90; grep across src | **Ruled out** |
| 9 | Stale chunk / SW | `lazyWithReload` reloads only on real chunk-load failure; SW caches the static shell only; version check shows a toast, reload is user-initiated | App.tsx:44-57; main.tsx registerServiceWorker; useVersionCheck.ts | **Ruled out** |
| 10 | Primary root cause | Route-conditional gate lifecycle vs the dashboard-at-`/` mapping | see §2 | **Confirmed** |
| 11 | Contributing causes | (a) `key={product}` on the workspace div remounts the subtree once during product hydration ('unified' → firm product) — monotonic, no repeated flap found (DataProvider `isDataLoaded` never resets in normal flow); (b) 8s grace → `unavailable` → reload turns a slow verdict into a reboot; (c) idle LockScreen swap unmounts the gate (one re-verification on unlock — deliberate session boundary, unchanged) | App.tsx:1043; ProductContext.tsx:93-273; DataProvider.tsx:1080+ | **Confirmed (minor)** |
| 12 | Safeguards untouched | Gate semantics, server entitlement resolution, offline continuity cache, mismatch/invalid screens, exemptions (portals, /sentry, /gatehouse, recovery, public application, marketing-for-visitors), auth retirement, session lock — all unchanged | diff: App.tsx only (render wiring) | **Confirmed** |

## 4. The fix (minimum coherent correction)

`src/components/App.tsx` — the staff shell now renders in **exactly one
tree position**, always inside `ProductSurfaceGate`:

```jsx
const gatedWorkspace = (
    <ProductSurfaceGate surface={attemptedSurface}>
        <MainContent … />
    </ProductSurfaceGate>
);
… {gatedWorkspace} …
```

- The gate mounts once per staff session (splash included) and is never
  toggled by the route → the flash loop is structurally impossible.
- The `/` gate bypass is closed: the dashboard (and the Komplete start
  route) now sit behind the same server-verified verdict as every other
  workspace route. This STRENGTHENS enforcement; nothing is weakened.
- All Phase-6 exemptions are untouched — every exempt class returns
  earlier in `renderAppContent` and never reaches this return.
- The transient hold still guards the very first verdict fetch; a live
  rejection still wins; the offline cache semantics are untouched.

Deliberately NOT changed: `classifyRoute`/`routeClassBehindWorkspaceGate`
(still exported + tested; the classifier remains the documentation of
exemptions), `key={product}` (no repeated flap found; the one-time
hydration remount is the mechanism that resets per-product view state on
a genuine product change), the 8s grace, the LockScreen swap.

## 5. Regression tests

- `tests/unit/productSurfaceGateLifecycle.test.ts` — pins the wiring:
  exactly ONE `<MainContent` render site, inside the gate; no
  route-conditional toggling; the dashboard⇄`/` and classifier facts are
  documented so the bug cannot be reintroduced silently; the Komplete
  `/` bypass closure.
- `tests/unit/productSurfaceGateComponent.test.tsx` — runs the REAL gate
  + hook with a mocked Convex subscription: hold→resolved mounts the
  workspace exactly once; reactive re-emissions and surface flips never
  remount or re-hold; genuine mismatch/invalid still block; legacy
  sessions pass through; the 8s grace escalates and is cancelled by a
  landing verdict.
- `tests/unit/productSurfaces.test.ts` — the stale source pin (which
  asserted the OLD route-conditional wiring) updated to the corrected
  invariant.

## 6. Results

- `vitest run`: 413 files / 7864 tests — all green (1 pre-existing skip).
- `tsc --noEmit`: clean.
- `npm run lint` (eslint + all ratchet gates): green, ratchets held.
- `npm run build`: healthy.

## 7. Remaining reproduction step (runtime)

Static + unit-level evidence is complete; one manual confirmation step
remains for the owner device: sign in, then alternate Home ⇄ DraftPro ⇄
Settings — the hold screen must appear ONLY on a cold boot/refresh, never
on navigation. If a flash is still observed on a specific device, capture
the console with the DevTest toolkit open (dev builds) — but per the
wiring change there is no remaining code path that unmounts the gate on
in-shell navigation.

# Product-Scoped PWA Architecture — Installation Identity, Authentication Isolation & Entitlement Enforcement

**Date:** 2026-12-22 · **Round:** product-scoped PWA architecture (Phases 0–11)
**Status:** Implemented · Enforced by `tests/unit/productSurfaces.test.ts` + `tests/unit/authStorageSurface.test.ts`

PracticePro Systems Ltd. ships FOUR installable applications from ONE codebase,
ONE Convex backend and ONE authentication system:

| PWA | Manifest id | Start URL | Scope | Kind |
|---|---|---|---|---|
| **PracticePro Vega** | `/vega` | `/vega?shell=vega` | `/` | staff workspace |
| **PracticePro Atrium** | `/atrium` | `/atrium?shell=atrium` | `/` | staff workspace |
| **PracticePro Komplete** | `/komplete` | `/?shell=komplete` | `/` | staff workspace (combined) |
| **PracticePro Sentry** | `/sentry-app` | `/sentry?app=sentry` | `/` | security / gatehouse operations |
| Residents' Portal | `/portal/tenant/` | `/portal/tenant/login` | `/portal/tenant` | portal (separate identity) |
| Clients' Portal | `/portal/client/` | `/portal/client/login` | `/portal/client` | portal (separate identity) |

The workspace scopes stay `/` deliberately: the authenticated routes live at
root level (`/dashboard`, `/matters`, `/units`, …), so narrowing a scope would
eject legitimate navigation out of the installed app. The installations are
distinguished by their **manifest ids** and **start-URL markers**
(`?shell=…` / `?app=sentry`), not by scope.

## 1. How product identity is resolved

`src/utils/pwaInstall.ts` → `resolvePwaSurfaceLive(pathname, search, cachedProduct)`:

1. **The start-URL marker** (`?shell=vega|atrium|komplete`, `?app=sentry`) —
   the manifest's own identity signal. When present it is persisted per
   window.
2. **The persisted marker** (`sessionStorage['practicepro_pwa_surface']`) —
   survives ordinary client-side navigation (Komplete loses its
   `?shell=komplete` query on the first in-app navigation) and survives the
   logout redirect (sessionStorage survives `location.replace` in the same
   tab). Written ONLY from a strong start-URL marker — never from a heuristic.
3. **The route** (`/atrium`, `/vega`) — pre-install product links.
4. **The cached user's product** (surface-scoped auth storage) — an expired
   session still knows which workspace its shell is for (D3: a cached
   unified tenant keeps its Komplete identity).
5. **The neutral `practicepro` surface** — no-signal shells advertise the
   suite, not the internal-only Komplete brand (SIMPLIFY S1).

The marker is a **display-identity signal, never authorisation**: it selects
the experience and the storage namespace; the backend independently verifies
what the session may access.

## 2. Local-storage isolation (Phase 3)

`src/utils/authStorage.ts` namespaced every auth key by display mode
(`:pwa` / `:web`) in the 2026-12-15 pass. This round adds the PRODUCT
surface to the installed-shell namespace:

```
practicepro_user_session:pwa:vega      ← the installed Vega PWA
practicepro_user_session:pwa:atrium    ← the installed Atrium PWA
practicepro_user_session:pwa:komplete  ← the installed Komplete PWA
practicepro_session_bearer:pwa:sentry  ← the Sentry workflows
practicepro_portal_session:pwa         ← the PORTAL PWAs (surfaceless by design)
practicepro_user_session:web           ← every regular browser tab (shared)
```

- The surface is resolved **before any auth state restores** (module-load
  time, before AuthContext's key constants exist).
- **Migration safety:** legacy surfaceless `:pwa` keys are adopted into a
  surface namespace only when the payload is CONSISTENT with that surface
  (the cached user's product must map to it). Adoption is a MOVE (copy +
  remove) — a bearer token is never duplicated into several namespaces. An
  inconsistent legacy key stays for its own product's shell. Ambiguous
  sessions (no product field, unparseable) go through normal server-side
  session validation and product resolution — the gate owns the verdict.
- **Logout** clears exactly the ACTIVE namespace's keys (the scoped helpers)
  — a Vega sign-out cannot delete an Atrium session on the same device, and
  no `localStorage.clear()` wildcard exists anywhere in the auth path.
- **Firm switching** revalidates entitlement automatically: the access
  resolver is a reactive Convex query reading the session's user + firm
  rows, so a firm change re-runs it (no extra wiring).
- The portal PWAs keep the surfaceless `:pwa` namespace — their identity is
  the portal-type marker, exactly as before. A known, accepted consequence:
  an existing **gatehouse/CSO station session** (`practicepro_sentry_portal_session`)
  is not in the migration list (its payload carries no product, so adopting
  it into whichever product's shell opens first would leak it across
  surfaces). Station sessions expire within their shift; after the upgrade a
  gatehouse tablet re-enters its rotating shift credentials once.

## 3. The authoritative product-access resolver (Phase 5)

**Server:** `convex/sessions.ts → resolveProductSurfaceAccess(token)` — a
public query with a bearer-only argument contract. It resolves the
SHA-256-verified session → user row → firm row → canonical product
(`normalizeServerProduct`, the same alias vocabulary as the client mirrors)
→ trial-aware plan → **Sentry entitlement snapshot**
(`convex/visitorManagement.ts → vmsEntitlementSnapshotOf`, a read-only
mirror of `assertVmsEntitlementCore`'s arms: product scope → vmsEnabled
capability → standalone-plan arm → add-on arm). No client-supplied firm id,
product string or plan name is ever accepted.

It is a **resolution, not an enforcement replacement**: every protected
query/mutation keeps its `requireStaffCaller` / `assertSameFirm` /
tierLimits gates; every VMS call still runs `assertVmsEntitlement`.

**Client:** `src/hooks/useProductSurfaceAccess.ts` classifies the verdict
(pending / invalid / not_admissible / resolved / unavailable) and keeps the
LAST RESOLVED verdict per bearer+surface in the surface-scoped auth storage
for offline continuity — the cache never grants more than the last server
verdict granted, is ignored while online, and falls back to the offline
cached user's product only when no verdict was ever resolved.

**Enforcement points:** after authentication (the gate is mounted with the
workspace), before a session restores into the workspace, after firm
switching (reactive), and on every protected server call (the existing
gates). A stale cached entitlement can never override the server while the
server is reachable; if the backend cannot verify, the workspace shows a
safe retry state — never a silent grant (offline is the one sanctioned
exception, governed by the existing offline-access rules).

**Admission matrix** (`src/config/productSurfaces.ts → surfacePermitsFirmProduct`,
the tested client mirror):

| Installation | Server-verified firm products admitted |
|---|---|
| Vega PWA | Vega, Komplete (unified) |
| Atrium PWA | Atrium, Komplete (unified) |
| Komplete PWA | Komplete ONLY |
| Sentry surfaces | standalone Sentry organisations + vms-entitled firms (server snapshot) |

A Komplete SUBSCRIPTION is never treated as proof that Sentry is included —
Sentry is the `vms` add-on (owner rule 2026-11-22) and/or the standalone
plan, never bundled into any plan.

## 4. Mismatch handling

`src/components/ProductSurfaceGate.tsx` wraps the staff workspace shell in
`App.tsx`. On a mismatch the unauthorised workspace NEVER mounts, no
product-specific data loads into the wrong shell, nothing silently switches,
and no firm is created or changed. The screen shows the attempted product,
the firm's authorised product, a clear explanation, `Open correct workspace`
(the EXTERNAL browser at the firm's own product page — in-shell navigation
would keep this shell's identity), `Sign out` (which clears this surface's
namespace and revokes the presented session server-side), and a plain
website link as the upgrade trail (never implying payment changed
entitlement).

The `/sentry/admin` surface sits behind its own `SentryAdminGate`
(standalone org OR vms-entitled firm; Atrium membership alone is never
access). The `/sentry` portal and `/gatehouse` terminal keep their own
station-session authentication, untouched.

## 5. Error codes

The `PWA_*` surface codes extend `docs/ERROR_CODES.md` (copy in
`src/utils/productSurfaceErrors.ts`): `PWA_PRODUCT_MISMATCH`,
`PWA_PRODUCT_UNRESOLVED`, `PWA_ENTITLEMENT_UNAVAILABLE`, `PWA_SESSION_INVALID`,
`PWA_ROLE_NOT_ALLOWED`, `PWA_SENTRY_ACCESS_REQUIRED`. Messages never expose
raw Convex errors, internal function names, deployment URLs or database ids.
Transport/auth failures keep the existing `ERR-*` sanitiser
(`src/utils/backendErrors.ts`) — the two registries complement, not compete.

## 6. Route classes and exemptions (Phase 6)

`classifyRoute()` distinguishes public marketing, workspace, resident
portal, client portal, Sentry portal, Sentry admin, gatehouse, auth
recovery, public application and legal-doc routes. ONLY workspace-class
(and unclassified staff paths) sit behind the product gate. Exempt classes
keep their independent authentication: a portal identity is not staff
entitlement and may legitimately be reached through its own portal URL
regardless of the firm's product. Notification deep links, email action
URLs, portal invite links, password reset and email verification flows are
untouched.

## 7. Service-worker policy (Phase 7)

The offline-first round's `public/sw.js` IS the production service worker
(registered prod-only, web-only, scope `/`). One worker per origin — shared
by all four PWAs by design. Its policy is unchanged in substance and now
hardened in one respect:

- ONLY same-origin GETs for static shell assets are cached; navigations are
  network-first with a cached-shell fallback; `version.json` is
  network-first; cross-origin traffic (Convex, Paystack, Sentry, Gemini) is
  never intercepted; **no authenticated API response, document or portal
  record is ever written to a cache**.
- Cache names carry the `practicepro-` prefix; `activate` deletes only
  obsolete `practicepro-*` caches (it previously deleted ANY unrecognised
  same-origin cache — origin-shared storage must never be destroyed by an
  unrelated activate).
- Product-shell divergence is DATA-level (manifest link + start marker +
  storage namespace), not cache-level: a Vega PWA booting from the shared
  cached shell still resolves ITS OWN surface from its start URL /
  persisted marker / namespace, so a stale Komplete shell can never boot a
  Vega identity. Build-versioned cache names would never rotate without a
  worker-file change (the worker is static), so freshness comes from
  network-first navigations + the hashed-asset runtime cache + the
  self-healing precache — the update model (no skipWaiting; a waiting
  worker activates on the next natural reload) keeps pending offline work
  intact.
- Per-product worker scopes are NOT achievable without domain/route changes
  (one worker owns `/`); manifest identity + storage isolation are the
  enforcement layers, which is the accepted Phase-1 position.

## 8. Install prompts

ONE installation-prompt implementation (`usePwaInstallPrompt` +
`InstallPromptCard` + `pwaInstall.ts` copy table). Product-scoped variants:
workspace users get their verified product's card (now including the
dedicated Sentry card for standalone Sentry organisations); residents and
clients get their own portal cards; pending/unresolved accounts get none;
the platform gates and per-variant dismissal cooldowns are unchanged. The
in-shell manifest swap stays frozen (the logo-swap-loop fix).

## 9. Future client-portal embedding boundary (Phase 9 — design note only)

Client-portal embedding (white-labelled widgets inside third-party sites)
must be a SEPARATE PRESENTATION LAYER over the existing portal
authentication and API boundaries — never an iframe of the workspace:

- Explicit, short-lived, SCOPED access tokens minted per embed (never staff
  workspace tokens; never the portal long-lived token).
- Server-side validation of the firm + portal identity on every embedded
  call (the embed is a new public surface with its own Convex boundary, not
  a client-side view switch).
- Origin allowlisting per embed; arbitrary parent-page messages are never
  trusted (`postMessage` handlers validate `event.origin` against the
  allowlist and carry no authorisation).
- A dedicated embed entry point (a thin route family like `/embed/*`) that
  mounts only portal-safe components — never `MainContent`, never the staff
  shell, never staff routes.
- White-label branding as a presentation token set, not a separate product.

NOT implemented in this round (deliberately): no iframe framework, no widget
SDK, no external website builder, no separate portal backend. The boundary
recorded here is the Phase-1 deliverable.

## 10. Honest limitations

- **One service worker for one origin** — per-product offline shell
  isolation is not achievable without a domain change; accepted (see §7).
- **Sentry station sessions re-auth once** after this deploy (§2).
- **The offline verdict cache** extends offline continuity to surface
  admission; while the device is offline the LAST server verdict governs,
  and a legacy session with no verdict at all falls back to the offline
  cached user's product — degraded-mode semantics, re-asserted by the
  server on reconnect.
- **The mismatch screen's `Open correct workspace`** opens the EXTERNAL
  browser (in-shell navigation cannot escape the shell's own identity); if
  the firm's browser tab holds no session, they sign in there once.
- Device-level storage encryption remains the platform's (iOS/Android) —
  unchanged by this round.

# ERROR CODES — PracticePro diagnostic registry

Stable, user-visible diagnostic codes for every failure class the product
surface can produce. The code is SHOWN to the user (banner, sign-in form,
error boundary) so a report like *"sign-in fails with ERR-SVC-503"* pinpoints
the failure class immediately — no screenshots of raw server text needed.

Owner brief (2026-12-21): raw backend failures must never reach a
user-facing string. While the Convex deployment was disabled, visitors saw
Convex's internal free-plan/billing message on the sign-in form and on the
public landing page. Sanitisation is now centralised; this document is the
single registry of the codes it emits.

## The codes

| Code | Kind | What it means | User-facing copy | Rendered by |
| --- | --- | --- | --- | --- |
| `ERR-AUTH-401` | auth | Authentication failure: bad credentials, unknown user, lockout (enumeration-safe uniform copy). | *"Sign-in failed. Please check your email and password, then try again."* (sign-in/up) / *"Authentication failed. Please sign in again and try once more."* (general) | `AuthContext.login` / `signup` failures thrown as transport errors |
| `ERR-AUTH-403` | permission | Authenticated but not permitted: cross-firm guards, portal-role restrictions, admin-only actions. | *"You don't have permission to perform this action. If you believe this is a mistake, contact your administrator."* | sanitiser classification (`PERMISSION_SIGNALS`); surfaces via the toast choke point and any wired caller |
| `ERR-AUTH-SESSION` | session | The session expired, ended or is no longer valid — the resolution is a fresh sign-in, not a password fix. Distinct from `ERR-AUTH-401` so a dead session is never shown as "wrong password". | *"Your session has expired or is no longer valid. Please sign in again to continue."* | sanitiser classification (`SESSION_SIGNALS`); boundaries route session-category failures to a clean sign-in |
| `ERR-NET-001` | network | The DEVICE has no network (`navigator.onLine === false`). | *"You appear to be offline. Check your internet connection and try again — anything unsaved stays on this device."* / offline banner | UIContext offline banner (authenticated users only) |
| `ERR-SVC-503` | service | The backend service is unavailable: outage, disabled/suspended deployment, rate limit, quota exhaustion. | *"The PracticePro service is temporarily unavailable… Your account/data is unaffected — please try again in a few minutes."* / backend-unreachable banner | UIContext backend banner (authenticated only); sign-in/sign-up transport failures; signup timeout (15 s) |
| `ERR-SYS-500` | system | Unexpected client/system failure — nothing more specific could be classified. | *"Something went wrong on our side. Please try again in a moment."* | `GlobalErrorBoundary`; sanitiser fall-through |

## The rules

1. **Never leak raw server text.** The sanitiser (`src/utils/backendErrors.ts`)
   keeps the raw message in `diagnosticHint` (console.error / Sentry only).
   User-facing strings are the fixed copy above plus the code suffix
   `(ERR-XXX-000)`.
2. **Never say "offline" when the backend is what's down.** Device-offline
   (`navigator.onLine === false`) is `ERR-NET-001`; a fetch failure while the
   device reports connectivity is `ERR-SVC-503` — matching the 2026-12-21
   recovery round's banner semantics.
3. **Enumeration-safe authentication copy.** Every auth failure produces the
   SAME message — the error never reveals whether the email or the password
   was wrong, and never echoes server wording that could distinguish.
4. **Landing pages stay clean.** Connectivity banners render for
   AUTHENTICATED users only (`shouldShowConnectivityBanners`); anonymous
   visitors on the marketing surfaces never see an outage banner, no matter
   how loud the backend failure is. Outage honesty is owed to people *using*
   the workspace, not to prospects who haven't signed in.
5. **Codes are appended, never translated away.** `withErrorCode()` appends
   the code idempotently; the support workflow is: ask for the code → look it
   up here → follow "Rendered by" to the emitting surface.
6. **Reference IDs correlate without request IDs.** Every sanitised error
   carries a deterministic `referenceId` (`EP-` + 8 hex, FNV-1a over
   `code|raw text`). The SAME recurring failure yields the SAME reference
   across users and time — groupable in protected internal logs
   (`diagnosticHint` console lines, Sentry) WITHOUT exposing Convex request
   IDs, stacks or deployment identifiers. Crash/recovery screens show
   `code + reference` in production; development consoles keep the raw log.
7. **No upgrade pressure in error copy.** Platform plan/billing failures
   (e.g. a disabled deployment) classify as `ERR-SVC-503` with calm service
   copy — never as an upgrade prompt (owner directive, 2026-12-21).

## Where it is implemented

| Surface | File | Codes |
| --- | --- | --- |
| Sanitiser (pure) | `src/utils/backendErrors.ts` | all four |
| Banner gating + banner codes | `src/contexts/UIContext.tsx` | `ERR-NET-001`, `ERR-SVC-503` |
| Sign-in transport failures | `src/contexts/AuthContext.tsx` (`login` catch) | `ERR-AUTH-401`, `ERR-NET-001`, `ERR-SVC-503`, `ERR-SYS-500` |
| Sign-up transport failures | `src/contexts/AuthContext.tsx` (`signup` catch) | same |
| Global error boundary | `src/components/GlobalErrorBoundary.tsx` | production diagnostics show `code + reference` only; raw log in dev |
| Convex error boundary | `src/components/ConvexErrorBoundary.tsx` | production diagnostics + Copy button carry `code + reference` only |
| Toast choke point | `src/contexts/UIContext.tsx` (`addToast`) | rewrites interpolated-error strings via `sanitiseUserText` |
| Portal logins / gatehouse station login | `src/components/portal/{Client,Tenant}PortalLogin.tsx`, `src/components/portal/GatekeeperInterface.tsx` | `sanitiseUserText` on caught errors |
| Sign-in styling | `src/components/auth/Login.tsx` | service-class codes (`ERR-SVC-503`/`ERR-NET-001`) render amber, never red invalid-credentials |
| Legacy error translation | `src/utils/errorTranslator.ts` | delegates to the sanitiser (API kept; upgrade-prompt mapping removed) |
| Tests | `tests/unit/backendErrors.test.ts` + `tests/unit/backendErrorsExtension.test.ts` + `tests/preview/errorSanitizerRender.test.tsx` | classification + no-leak + gating + DOM-safety matrix |

## Version.json backend marker

`/version.json` now also carries `"backend": "<deployment-name>"` (host of
`VITE_CONVEX_URL` at build time, or `"unconfigured"`) — so a support report
or a probe can tell WHICH Convex deployment a given build talks to. See
`scripts/generate-version-manifest.cjs` and
`docs/ops/CONVEX_TEMPORARY_SWITCH.md`.

## PWA surface codes (product-scoped PWA round, 2026-12-22)

Surface-admission codes — which installed application may open which
workspace. Copy lives in `src/utils/productSurfaceErrors.ts`; the screens
rendering them are `ProductSurfaceGate` / `SentryAdminGate`
(`src/components/ProductSurfaceGate.tsx`). Architecture:
`docs/pwa/product-surface-architecture.md`. These codes complement the
`ERR-*` transport/auth registry above — they never carry raw backend text.

| Code | What it means | User-facing copy | Rendered by |
| --- | --- | --- | --- |
| `PWA_PRODUCT_MISMATCH` | The account's server-verified firm product does not admit the attempted installation (e.g. an Atrium-only firm opening the Vega PWA). | *"Your account belongs to a different PracticePro workspace. Open the correct workspace or switch accounts."* | `ProductMismatchScreen` |
| `PWA_PRODUCT_UNRESOLVED` | A verified session with no resolvable workspace identity (no firm row). | *"We couldn't confirm which workspace this account belongs to. Sign in again to continue."* | `ProductSurfaceGate` |
| `PWA_ENTITLEMENT_UNAVAILABLE` | The access verdict could not be fetched while online (service unreachable past the grace window). Never a silent grant. | *"We couldn't verify access to this workspace. Please reconnect and try again."* | `ProductSurfaceGate` / `SentryAdminGate` |
| `PWA_SESSION_INVALID` | The presented session is invalid, expired or revoked. | *"Your session has expired. Please sign in again."* | `ProductSurfaceGate` / `SentryAdminGate` |
| `PWA_ROLE_NOT_ALLOWED` | The account type cannot enter any workspace surface (pending/unverified reaching the gate). | *"This application is not available for your account type. Please use your own workspace."* | `ProductSurfaceGate` / `SentryAdminGate` |
| `PWA_SENTRY_ACCESS_REQUIRED` | The organisation does not hold Sentry (neither a standalone organisation nor the vms add-on). | *"This organisation does not currently have Sentry access enabled. Contact your organisation administrator."* | `SentryAdminGate` / `ProductSurfaceGate` (sentry surface) |

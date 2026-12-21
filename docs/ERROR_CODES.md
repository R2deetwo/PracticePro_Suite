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
| `ERR-AUTH-401` | auth | Authentication failure: bad credentials, unknown user, lockout, expired/invalid session. | *"Sign-in failed. Please check your email and password, then try again."* (sign-in/up) / *"Authentication failed. Please sign in again and try once more."* (general) | `AuthContext.login` / `signup` failures thrown as transport errors |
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

## Where it is implemented

| Surface | File | Codes |
| --- | --- | --- |
| Sanitiser (pure) | `src/utils/backendErrors.ts` | all four |
| Banner gating + banner codes | `src/contexts/UIContext.tsx` | `ERR-NET-001`, `ERR-SVC-503` |
| Sign-in transport failures | `src/contexts/AuthContext.tsx` (`login` catch) | `ERR-AUTH-401`, `ERR-NET-001`, `ERR-SVC-503`, `ERR-SYS-500` |
| Sign-up transport failures | `src/contexts/AuthContext.tsx` (`signup` catch) | same |
| Global error boundary | `src/components/GlobalErrorBoundary.tsx` | `ERR-SYS-500` |
| Tests | `tests/unit/backendErrors.test.ts` | classification + no-leak + gating matrix |

## Version.json backend marker

`/version.json` now also carries `"backend": "<deployment-name>"` (host of
`VITE_CONVEX_URL` at build time, or `"unconfigured"`) — so a support report
or a probe can tell WHICH Convex deployment a given build talks to. See
`scripts/generate-version-manifest.cjs` and
`docs/ops/CONVEX_TEMPORARY_SWITCH.md`.

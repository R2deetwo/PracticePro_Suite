# SENTRY ACCESS — Product-Independence Audit & Implementation Sequence

**Date:** 2026-12-20 · **Scope:** full-repo audit of the Sentry (SentryPass/VMS/gatehouse) domain, source of truth = existing code.
**Owner decision:** "GO AHEAD WITH ALL THAT IS NECESSARY TO GET SENTRY ACCESS WORKING AS AN INDEPENDENT PRODUCT RIGHT AWAY" — this document is the audit matrix + sequence the prior instruction asked to see first; implementation proceeds in the same round under that authorization.

## 0. Product shape (shared engine, two modes)

One access-management engine (estates = `properties` rows; roster = `tenancies`/`contacts`; passes = `visitor_tokens`; gatehouse ops = `/sentry` portal + stations). Two deployment modes:

1. **Standalone Sentry Access** — a customer who has never touched Atrium: self-serve signup, estate creation, roster import, CSO/gatehouse ops, self-serve trial/billing. `VITE_SENTRY_STANDALONE=1` build routes `/` → `/sentry`.
2. **Atrium-integrated Sentry** — today's shape: the add-on inside Atrium Settings → Security & Access (₦7,500/mo, 30-day trial, never bundled — owner rule 2026-11-22, unchanged).

No second product codebase, no duplicated schema. Standalone uses the same tables through Sentry-owned entry points that never require an Atrium record, firm page, rent field, or lease workflow.

## 1. Implementation matrix (five categories, code as source of truth)

### 1.1 ALREADY WORKING (verified by code + tests)
- Pass lifecycle: resident-minted 6-digit code + 12-char `passRef` (crypto-secure, `convex/secureRandom.ts`), expiry anchored `max(visitDate 00:00, NOW) + window` (`visitorManagement.ts:473-504`), duplicate-pass guard, revoke by creator, 15-min expiry cron.
- Verification state machine incl. grace, `already_inside`, `used`, `not_yet_valid`; check-in/out with shift attribution stamped server-side from the portal session (`admittedByShiftId/Label`).
- `/sentry` portal: 3 sign-in doors (rotating `gatehouse.<estate>.<rand>@woosh.dpdns.org` shift identities, 12h quick-login links, CSO e-mail OTP), 12h sha256-hashed sessions, instant rotation revoking ALL estate sessions, hourly rotation sweep.
- Gatehouse stations: sha256(salt:PIN) accounts, 30-day sessions, the lock-flip (anonymous access dies the moment a station exists), cross-property refusals.
- CSV roster onboarding + quick add (`sentryOnboarding.ts`): header aliases, quoted values, bad-row skip + per-line errors, idempotent re-import, no rent/lease/fee fields ever written.
- External sync core: inbound status flip (`accessStatus` on tenancies + contacts, never creates rows), outbound signed gate-event webhook (best-effort), `enforceActiveUnitStatus` blocks NEW passes only.
- Entitlement: 3-layer server gate (product scope → capability → paid add-on), 30-day self-serve trial, founder activation, per-resident mint rate limits (5/h, 20/d), per-estate gate throttles, invalid-attempt budget with CSO alert, retention purge cron (30–180d per estate), audit rows.
- Standalone routing: `VITE_SENTRY_STANDALONE` flag → `/` redirects to `/sentry`; Sentry public site (3rd product) at `/visitormanagement`.
- Test floor: roundSentry, sentryPortal, gatehouseAccounts, staffPasses, sentryOnboarding, sentryExternalSync, vmsEntitlement, vmsAccessRequests, sentryStandalone.

### 1.2 INCOMPLETE (exists but does not satisfy "independent product")
- Standalone provisioning: no Sentry-owned estate creation (estate rows come only from the Atrium PropertyForm pipeline / seeds) → **`createSentryEstate`** added this round.
- Self-serve billing: `vms` is NOT in `ADDON_CATALOG` — paid activation is founder-only; the catalog+Paystack machinery otherwise fits without new billing code → **catalog entry + activation wiring** added.
- Capability self-provisioning: `firms.vmsEnabled` is founder-granted only → trial start and self-serve purchase now grant it (gate unchanged).
- Subscription period: paid `active` had no expiry handling (founder-revoked only) → `periodEndsAt` + 7-day grace added (back-compat: rows without it stay founder-managed).
- Reusable passes: single-use only; the brief requires single-use AND multi-entry → `reusable` flag added (check-out returns the pass to `active` until expiry).
- Docs/copy honesty: QR claims (feature removed), "offline syncs back" claims (false), stale SOPS (14-day trial, ₦15,000, Math.random, "never deleted") → corrected this round; product name **Sentry Access** adopted on the standalone surfaces.

### 1.3 NEEDS SECURITY-RELIABILITY IMPROVEMENTS (all fixed THIS round — security was prioritized first, not last)
| # | Finding | Location | Fix |
|---|---|---|---|
| H-1 | Pass mintable at ANOTHER firm's estate — property fetched, never firm-bound | `visitorManagement.ts:420-421` | `property.firmId === args.firmId` + strict caller-firm binding + unit binding when tenancies exist |
| H-2 | Admin sync door writes any estate's tenancies — property↔firm unchecked | `sentryExternalSync.ts:220-227` | mirror the roster-import estate check |
| H-3 | Security report sweeps ALL firms' events (attempted codes leak); denials/throttles written `firmId: undefined` | `visitorManagement.ts:991,1641,1916-1957` | stamp firmId at write; require `firmId` match on swept rows |
| H-4 | One global webhook secret authorizes ANY estate; no replay window; no idempotency; no rate limit | `sentryExternalSync.ts:345-403` | per-estate `inboundSyncSecret` (global retained as legacy fallback only), `X-Sentry-Estate` header, ±5-min timestamp window, optional `eventId` dedupe table `sentry_sync_events`, per-estate rate limit |
| H-5 | Roster contact dedupe by phone across firms — cross-tenant PII linking | `sentryOnboarding.ts:170-173` | firm-scoped contact match |
| H-6 | Any staff session exfiltrates ANY estate's gate credentials (admin branch unbound) | `sentryPortal.ts:1149-1151` | property↔firm check on the admin branch |
| H-7 | CSO alerts show unattributed events from every estate | `sentryPortal.ts:1303` | require propertyId match (unattributed rows dropped) |
| H-8 | Entitlement bypass via user-chosen firm name (`name.includes('practicepro')`) | `visitorManagement.ts:149-155` | name heuristic removed (email/id remain) |
| S-1 | SSRF: outbound webhook URL regex-only, private hosts allowed | `sentryPortal.ts:1449-1452`, dispatch | `assertSafeOutboundWebhookUrl` (localhost/private/metadata hosts blocked) at save AND dispatch |
| S-2 | Outbound signing silently unsigned when global secret unset | `sentryExternalSync.ts:269-285` | per-estate `outboundWebhookSecret`; unsigned only if neither set (flagged in audit row) |

### 1.4 NOT IMPLEMENTED (documented as such; not claimed anywhere)
- Offline check-in/out queue/sync-back on `/sentry` (gate terminal keeps its honest cache-read fallback, fails closed on unknown codes offline).
- QR generation/scanning (deliberately removed for privacy; landing copy fixed to match).
- Sub-unit delivery/service-provider authorization beyond the `personal|business` visit-type split (business = tight-window delivery/vendor passes; staff passes cover workers).
- Native Sentry-brand PWA manifest for `/sentry` (portal inherits the app shell; no service worker anywhere in the repo).
- Nigeria NDPA data-subject erasure endpoint beyond the retention cron (retention purge IS the deletion path; documented).

### 1.5 N/A (red lines honored)
- Rent collection / service-charge accounting / maintenance / tenancy admin / CRM — never enters Sentry modules (boundary pinned by `sentryPortal.test.ts` source scans; roster writes carry null money fields).
- New payment provider — Paystack machinery reused; nothing new invented.

## 2. Implementation sequence (executed this round)

1. **Security & tenant isolation** (H-1…H-8, S-1, S-2) + regression tests — FIRST, per owner instruction.
2. **Standalone foundation** — `createSentryEstate`, self-serve catalog/trial/capability/period, per-estate integration credentials with admin rotate/reveal.
3. **Resident & gatehouse completion** — reusable passes, integration-credentials UI, estate-creation UI.
4. **Docs & naming** — Sentry Access standalone docs, honest landing copy, SOPS refresh, env docs.
5. **Final verification** — full vitest suite, `tsc` (convex + root), lint, production build; pre-existing failures reported separately.

**Deferred (explicitly):** offline sync-back queue, QR, Sentry PWA manifest, automated monthly renewal charge (period expiry + repurchase is the honest v1), erasure endpoint.

# Sentry Access — the standalone product and the Atrium add-on

**Date:** 2026-12-20 · **Owner authorization:** "GO AHEAD WITH ALL THAT IS NECESSARY TO GET SENTRY ACCESS WORKING AS AN INDEPENDENT PRODUCT RIGHT AWAY".

Sentry Access is the customer-facing name of the access-control product line
(visitor passes, gatehouse verification, the `/sentry` CSO portal, gate logs).
It ships from ONE engine in TWO modes — never two codebases:

| | **Standalone Sentry Access** | **Atrium add-on** |
|---|---|---|
| Who it is for | Estates / offices that want gate management only | Atrium estates adding gate management |
| Signup | Self-serve workspace signup → start the 30-day trial → create the estate in Settings → Security & Access | Inside the Atrium workspace (Settings → Security & Access) |
| Billing | Self-serve add-on purchase (catalog id `vms`, ₦7,500/mo, Paystack) or enquiry-led; the trial grants the capability | Same add-on; trial then purchase — never bundled into any plan (owner rule 2026-11-22) |
| Estate creation | Sentry-owned: Security & Access → "Create estate" (`createSentryEstate`) — no Atrium property form, no rent/lease fields | The Atrium property pipeline (estates are the same `properties` rows) |
| Deployment flag | `VITE_SENTRY_STANDALONE=1` build: `/` routes to `/sentry` (the gatehouse/CSO portal) | Default build: Atrium surfaces stay primary |
| Red lines | No rent collection, no service-charge accounting, no maintenance, no tenancy admin — ever | Same |

## The standalone journey (all steps live, backend-tested)

1. **Workspace** — sign up (the standard PracticePro account; product `atrium`).
2. **Trial** — Settings → Subscription → Add-ons → **Start 30-Day Free Trial**. The
   trial grants the workspace capability (`vmsEnabled`) itself — no founder
   round-trip.
3. **Estate** — Settings → Security & Access → **Create estate** (name + address).
4. **Roster** — CSV import or quick add (unit, residentName, phone; optional
   externalUnitId). Re-imports never duplicate; errors are skipped per-line.
5. **CSO + rotation** — assign the CSO, set the rotation schedule, provision the
   first gatehouse shift (rotating identity + password + quick-login link).
6. **Residents** — mobile-first: the tenant portal creates single-use or
   multi-entry passes, shares by WhatsApp, revokes at any time.
7. **Gate** — `/sentry` portal for gatehouse/CSO; `/gatehouse` terminal with the
   station lock; gate logs, reports, denied-entry records.
8. **Buy** — when the trial converts: purchase the `vms` add-on (Paystack,
   verified server-side). Activation is automatic; the period is 30 days with a
   7-day grace before auto-expiry.
9. **Integrate (optional)** — external PMS/FM sync (below).

## External PMS/FM integration (inbound + outbound)

**Inbound** — `POST /sentry/sync` (registered in `convex/http.ts`):

- Headers: `X-Sentry-Estate: <propertyId>`, `X-Sentry-Sync-Signature-256:
  sha256=<hex>` (HMAC-SHA256 of the RAW body with the ESTATE's secret),
  `X-Sentry-Sync-Timestamp: <epoch ms>` (±5-minute window; replays rejected).
- Body: `{ estateId, eventId?, externalUnitId? | unitId?, externalResidentId?,
  accessStatus: "active" | "suspended" }` — `estateId` must match the header.
- `eventId` is an idempotency key: a replay of the same (estate, eventId)
  answers `200 {duplicate:true}` and re-applies nothing (`sentry_sync_events`
  ledger). Rate limit: 30/min per estate.
- Credentials are PER ESTATE: Settings → Security & Access → External system
  integration → Generate/Rotate/Reveal/Revoke (each audited; rotation kills the
  old secret instantly). The global `SENTRY_SYNC_WEBHOOK_SECRET` env var
  remains ONLY as a legacy fallback for integrations provisioned before
  2026-12-20 — new integrations get estate secrets.
- The sync never creates rows; it only flips `accessStatus` on existing
  tenancies/contacts. With `enforceActiveUnitStatus` on, a suspended unit
  blocks NEW pass minting (existing passes verify unaffected).

**Outbound** — on every check-in/check-out, when the estate has an outbound
webhook URL set, the gate event (`check_in`/`check_out` with unit, resident,
visitor, external ids where present) is POSTed, signed with the estate's
outbound secret (else the legacy global secret; flagged in the audit row when
unsigned). Best-effort — never blocks the gate. Local/private/metadata targets
are refused (SSRF guard at save AND dispatch).

## Honesty ledger (what Sentry Access does NOT do — as of this round)

- **Offline** is an explicit LOOKUP fallback: the `/gatehouse` terminal caches
  the last 100 verifications and serves them read-only while offline; anything
  outside the cache fails safely; check-in/out stamps always need a connection;
  there is NO automatic offline sync-back (none is claimed anywhere).
- **No QR passes** — the third-party QR renderer was removed deliberately (it
  leaked codes to an external service). The 6-digit code + 12-character pass ID
  are the credentials.
- **No hardware integrations yet** — gates run on web terminals (tablets/PCs).
- **No automated monthly re-charge** — a lapsed period expires after grace and
  the workspace re-purchases to continue (renewal automation is deferred).
- **Retention, not erasure requests** — gate-log records purge on the estate's
  30–180-day window (default 90, NDPA posture). A per-subject erasure endpoint
  is deferred and not claimed.

## Key code map

- Engine: `convex/visitorManagement.ts` (passes, verification, entitlement gate)
- Portal: `convex/sentryPortal.ts` (sessions, rotation, estate settings, sync
  secrets), `src/components/sentry/*`
- Onboarding: `convex/sentryOnboarding.ts` (createSentryEstate, CSV roster)
- Integrations: `convex/sentryExternalSync.ts` (+ `convex/sentrySyncSecurity.ts`
  for the SSRF/secret/replay helpers), `convex/http.ts` route `/sentry/sync`
- Billing: `convex/addonCatalog.ts` (`vms`), `convex/myFunctions.ts`
  (insertPaidAddonActivation / startVmsAddonTrial grant capability + period)
- Audit matrix + implementation sequence: `docs/audits/2026-12-20-sentry-access-independence-audit.md`
